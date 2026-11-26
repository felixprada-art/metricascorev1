import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'

import {
  createSprint,
  sprintFromFirestore,
  sprintToFirestore,
} from '../src/domain/entities/Sprint.js'
import { groupSprintsByParity } from '../src/application/utils/sprintTitleFormatter.js'
import {
  COMPARISON_INFORMATIVE_NOTE,
  EXECUTIVE_SUMMARY_VERSION,
  PENDING_QA_FIELD_BADGE,
  WEEKLY_COMPARISON_MODES,
  buildExecutiveComparisonInsight,
  buildPortfolioWeeklyExecutiveReport,
  computeBoardIncompleteFieldsSummary,
  computeSprintExecutiveWeeklySummary,
  deduplicateAndSortSquadSprints,
} from '../src/application/services/PortfolioWeeklyExecutiveService.js'
import {
  calculateAdv01LeadTimeByComplexity,
  calculateKpi01GeneralProgress,
  calculateKpi03WaitTimesAndComplexity,
  resolveDeliverableCountingUniverse,
} from '../src/application/metrics/CoreAgileMetricsCalculatorPart1.js'
import {
  calculateAdv07PostDevValidationGap,
  calculateAdv08QueueTimeAndOriginMatrix,
  calculateKpi07BugTraceabilityAndResolution,
} from '../src/application/metrics/CoreAgileMetricsCalculatorPart2.js'
import { buildDeveloperWorkloadSummary } from '../src/application/metrics/developerWorkload.js'
import { syncSprintExecutiveSummaryUseCase } from '../src/application/useCases/metricUseCases.js'
import { compressForFirestore } from '../src/infrastructure/compression/PayloadCompressionService.js'
import {
  reconcileAndMergeWeeklyCsvRows,
  reprocessStoredSprintRows,
  sanitizeAndPruneClickUpRow,
} from '../src/infrastructure/csv/CsvIngestionAdapter.js'
import { distributeRowsToDevelopers, resolveEffectiveDeliverables } from '../src/application/metrics/developerWorkload.js'
import { useSprintsStore } from '../src/presentation/stores/sprintsStore.js'

test('Hito #26.2 · 1: Cascada estricta por fechas reales (endDate -> startDate -> número secuencial): un sprint de diciembre supera a uno de noviembre aunque tenga número menor', () => {
  // Caso A: Sprint llamado "Sprint 4" con fechas de diciembre (30/11/2026 - 11/12/2026)
  // DEBE superar a "Sprint 10" con fechas de noviembre (09/11/2026 - 20/11/2026),
  // incluso si Sprint 10 tiene status 'active' y fue subido hoy
  const renumberedSprints = [
    {
      id: 's10-nov',
      productId: '004',
      name: 'Sprint 10 - App Web',
      status: 'active',
      startDate: '09/11/2026',
      endDate: '20/11/2026',
      lastCsvUpdatedAt: '2026-11-25T16:00:00Z',
      hasCsvDataset: true,
      rowCount: 10,
    },
    {
      id: 's4-dic',
      productId: '004',
      name: 'Sprint 4 (30/11/2026 - 11/12/2026) - App Web',
      status: 'planned',
      startDate: '', // Extraído desde el rango escrito en el título del sprint
      endDate: '',
      lastCsvUpdatedAt: '2026-11-20T09:00:00Z',
      hasCsvDataset: true,
      rowCount: 12,
    },
  ]

  const orderedA = deduplicateAndSortSquadSprints(renumberedSprints)
  assert.equal(orderedA[0].id, 's4-dic', 'El sprint de diciembre (30/11 - 11/12) debe quedar primero por effectiveEndDate')
  assert.equal(orderedA[1].id, 's10-nov')

  // Caso B: Sprint 11 (16/11 – 27/11) supera a Sprint 10 (16/11 – 20/11) por endDate más reciente;
  // y en empate exacto de fechas entre Sprint 7 y Sprint 8, desempata el número secuencial (8 > 7)
  const tieBreakSprints = [
    {
      id: 'sp-7-same',
      productId: '002',
      name: 'Sprint 7 - Blockchain',
      startDate: '02/11/2026',
      endDate: '13/11/2026',
      hasCsvDataset: true,
      rowCount: 8,
    },
    {
      id: 'sp-8-same',
      productId: '002',
      name: 'Sprint 8 - Blockchain',
      startDate: '02/11/2026',
      endDate: '13/11/2026',
      hasCsvDataset: true,
      rowCount: 8,
    },
    {
      id: 'sp-10-mid',
      productId: '002',
      name: 'Sprint 10 - Blockchain',
      startDate: '16/11/2026',
      endDate: '20/11/2026',
      hasCsvDataset: true,
      rowCount: 10,
    },
    {
      id: 'sp-11-late',
      productId: '002',
      name: 'Sprint 11 - Blockchain',
      startDate: '16/11/2026',
      endDate: '27/11/2026',
      hasCsvDataset: true,
      rowCount: 12,
    },
  ]

  const orderedB = deduplicateAndSortSquadSprints(tieBreakSprints)
  assert.deepEqual(
    orderedB.map((s) => s.id),
    ['sp-11-late', 'sp-10-mid', 'sp-8-same', 'sp-7-same']
  )
})

test('Hito #26.4 · 2: Libertad manual total en selectores (>= 2 sprints), comparativa explícita Sprint A vs. Sprint B con Subida/Bajada y tooltip del porqué', () => {
  const projects = [{ id: '002', name: 'Blockchain', active: true }]

  // Sprint 11 recién arrancando (15.6% de avance) frente a Sprint 10 cerrado en 86.4% y Sprint 9 en 75.0%
  const s11Rows = [
    { 'Task ID': 'n1', Status: 'Aprobado', Assignee: '[Dev A]' },       // 100
    { 'Task ID': 'n2', Status: 'En Progreso', Assignee: '[Dev A]' },    // 25
    ...Array.from({ length: 6 }, (_, idx) => ({
      'Task ID': `todo-${idx}`,
      Status: 'Por Hacer',
      Assignee: '[Dev B]',
    })), // 6 * 0 -> (100 + 25) / 8 = 15.6%
  ]

  const s10Rows = [
    ...Array.from({ length: 9 }, (_, idx) => ({
      'Task ID': `done-${idx}`,
      Status: 'Aprobado',
      Assignee: '[Dev A]',
    })), // 900
    { 'Task ID': 'qa-1', Status: 'En Revisión', Assignee: '[Dev B]' }, // 50
    { 'Task ID': 'todo-old', Status: 'Por Hacer', Assignee: '[Dev B]' }, // 0 -> 950 / 11 = 86.4%
  ]

  const s9Rows = [
    ...Array.from({ length: 3 }, (_, idx) => ({
      'Task ID': `s9-done-${idx}`,
      Status: 'Aprobado',
      Assignee: '[Dev A]',
    })), // 300
    { 'Task ID': 's9-todo', Status: 'Por Hacer', Assignee: '[Dev B]' }, // 0 -> 300 / 4 = 75.0%
  ]

  const sprints = [
    {
      id: 'bk-s9',
      productId: '002',
      name: 'Sprint 9 - Blockchain',
      status: 'closed',
      startDate: '02/11/2026',
      endDate: '13/11/2026',
      hasCsvDataset: true,
    },
    {
      id: 'bk-s10',
      productId: '002',
      name: 'Sprint 10 - Blockchain',
      status: 'closed',
      startDate: '16/11/2026',
      endDate: '20/11/2026',
      hasCsvDataset: true,
    },
    {
      id: 'bk-s11',
      productId: '002',
      name: 'Sprint 11 - Blockchain',
      status: 'active',
      startDate: '16/11/2026',
      endDate: '27/11/2026',
      hasCsvDataset: true,
    },
  ]

  const resolveRows = (sp) => {
    if (sp.id === 'bk-s11') return { prunedRows: s11Rows }
    if (sp.id === 'bk-s10') return { prunedRows: s10Rows }
    return { prunedRows: s9Rows }
  }

  const referenceDate = new Date('2026-11-25T12:00:00')

  // 1) Por defecto en modo automático selecciona uniqueSprints[0] (Sprint 11) vs uniqueSprints[1] (Sprint 10)
  const autoReport = buildPortfolioWeeklyExecutiveReport({
    projects,
    sprints,
    comparisonMode: WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT,
    resolveDataset: resolveRows,
    referenceDate,
  })

  const cardAuto = autoReport.squadCards[0]
  assert.equal(cardAuto.currentSprint.id, 'bk-s11')
  assert.equal(cardAuto.uniqueSprints[0].selectorOptionLabel.endsWith('(Actual)'), true)
  // Las opciones del selector están ordenadas cronológicamente de menor a mayor (Sprint 9 -> Sprint 10 -> Sprint 11)
  assert.deepEqual(
    cardAuto.chronologicalSprintsAsc.map((s) => s.id),
    ['bk-s9', 'bk-s10', 'bk-s11']
  )
  assert.deepEqual(
    cardAuto.baselineOptions.map((o) => o.sprintId),
    ['bk-s9', 'bk-s10']
  )
  assert.equal(cardAuto.baselineLabel, 'Sprint 10')
  assert.equal(cardAuto.currentSummary.progress, 15.6)
  assert.equal(cardAuto.baselineSummary.progress, 86.4)

  // Hito #26.8: Conector neutro (→) y radiografía libre de variación +/- y de flechas verde/rojo
  assert.equal(cardAuto.comparisonInsight.hasBaseline, true)
  assert.equal(cardAuto.comparisonInsight.tone, 'neutral')
  assert.equal(cardAuto.comparisonInsight.connectorSymbol, '→')
  assert.equal(cardAuto.comparisonInsight.pillText, '→')
  assert.equal(cardAuto.comparisonInsight.versusText, 'Sprint 10: 86.4% → Sprint 11: 15.6%')
  assert.equal(
    cardAuto.comparisonInsight.volumeComparisonText,
    'Corte anterior: 11 entregables → Corte actual: 8 entregables'
  )
  assert.equal(cardAuto.comparisonInsight.informativeNote, COMPARISON_INFORMATIVE_NOTE)
  assert.equal(/[▲▼]/.test(cardAuto.comparisonInsight.pillText), false)
  assert.equal(/[+-]\d/.test(cardAuto.comparisonInsight.trendLabel), false)
  assert.deepEqual(
    cardAuto.comparisonInsight.radiographyBuckets.map((b) => [b.label, b.count]),
    [
      ['Aprobadas (100%)', 1],
      ['En QA / PR Aprob. (70%-90%)', 0],
      ['En Progreso / Revisión (25%-50%)', 1],
      ['Por Hacer / Pausadas / Bloqueadas (0%)', 6],
    ]
  )

  // También entre dos sprints cerrados mantiene radiografía 100% neutra sin Subida/Bajada +/-
  const bothClosedInsight = buildExecutiveComparisonInsight({
    comparisonMode: WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT,
    currentSummary: { progress: 34.6, totalTasks: 13, approvedTasks: 4, todoTasks: 9 },
    baselineSummary: { progress: 65.6, totalTasks: 16, approvedTasks: 10, todoTasks: 6 },
    currentSprint: { startDate: '09/11/2026', endDate: '20/11/2026', shortCodeLabel: 'Sprint 6' },
    baselineSprint: { startDate: '21/09/2026', endDate: '23/10/2026', shortCodeLabel: 'Sprint 4' },
    referenceDate,
  })
  assert.equal(bothClosedInsight.tone, 'neutral')
  assert.equal(bothClosedInsight.pillText, '→')
  assert.equal(
    bothClosedInsight.volumeComparisonText,
    'Corte anterior: 16 entregables → Corte actual: 13 entregables'
  )
  assert.equal(bothClosedInsight.informativeNote, COMPARISON_INFORMATIVE_NOTE)

  // 2) Libertad manual: si se elige otro sprint principal sin fijar baselineKey, auto-selecciona el más cercano
  const oldestSelectedReport = buildPortfolioWeeklyExecutiveReport({
    projects,
    sprints,
    comparisonMode: WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT,
    manualOverrides: {
      '002': { currentSprintId: 'bk-s9' },
    },
    resolveDataset: resolveRows,
    referenceDate,
  })

  const cardOldest = oldestSelectedReport.squadCards[0]
  assert.equal(cardOldest.currentSprint.id, 'bk-s9')
  assert.equal(cardOldest.hasPriorCandidates, true)
  assert.deepEqual(
    cardOldest.baselineOptions.map((o) => o.sprintId),
    ['bk-s10', 'bk-s11']
  )
  assert.equal(cardOldest.baselineOptions.every((opt) => opt.label.includes('(Posterior)')), true)
  assert.equal(cardOldest.selectedBaselineKey, 'sprint:bk-s10')
  assert.equal(cardOldest.comparisonInsight.versusText, 'Sprint 10: 86.4% → Sprint 9: 75.0%')
  assert.equal(cardOldest.comparisonInsight.tone, 'neutral')

  // 3) Modo "Sin comparar" ('' o '__NONE__' o '__none__') con múltiples sprints disponibles deja previousSprint en null
  for (const noCompareValue of ['', '__NONE__', '__none__']) {
    const noCompareReport = buildPortfolioWeeklyExecutiveReport({
      projects,
      sprints,
      comparisonMode: WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT,
      manualOverrides: {
        '002': { currentSprintId: 'bk-s11', baselineKey: noCompareValue },
      },
      resolveDataset: resolveRows,
    })
    const cardNoCompare = noCompareReport.squadCards[0]
    assert.equal(cardNoCompare.previousSprint, null)
    assert.equal(cardNoCompare.hasBaseline, false)
    assert.equal(cardNoCompare.baselineSummary, null)
    assert.equal(cardNoCompare.selectedBaselineKey, '')
    assert.equal(cardNoCompare.comparisonInsight.versusText, 'Sin corte de comparación')
    assert.equal(cardNoCompare.comparisonInsight.volumeComparisonText, '')
  }
})

test('Hito #26.1 + #26.2 · 3: Exclusión de equipos con 0 sprints (SAE), assigneesSummary + Sin asignar (< 4 KB, summaryVersion: 2) y rehidratación automática', async () => {
  const rows = [
    { 'Task ID': '1', 'Task Name': 'Pago QR', Status: 'Aprobado', Assignee: '[Manuel Cabrera]', Priority: 'High', Complejidad: 'Media', 'Start Date': '2026-11-16', 'Fecha de Fin (DES)': '2026-11-19' },
    { 'Task ID': '2', 'Task Name': 'Conciliador', Status: 'En Revisión', Assignee: '[Manuel Cabrera, Carla Díaz]', Priority: 'Normal', Complejidad: 'Alta', 'Start Date': '2026-11-17' },
    { 'Task ID': '3', 'Task Name': 'Notificaciones', Status: 'Bloqueado', Assignee: '[Carla Díaz]', Priority: 'High', Complejidad: 'Baja', 'Start Date': '2026-11-18' },
    { 'Task ID': '4', 'Task Name': 'Documentación', Status: 'Por Hacer', Assignee: '', Priority: 'Low', Complejidad: 'Baja' },
  ]

  const summaryV2 = computeSprintExecutiveWeeklySummary({
    sprint: { id: 'sp-v2', name: 'Sprint 11', hasCsvDataset: true },
    rows,
    audit: { exportType: 'SOLO_VISIBLES', rawColumnCount: 15, detectedHeaders: ['Task ID', 'Task Name', 'Status', 'Assignee', 'Priority', 'Complejidad', 'Start Date', 'Fecha de Fin (DES)'] },
  })

  assert.equal(summaryV2.summaryVersion, EXECUTIVE_SUMMARY_VERSION)
  assert.equal(summaryV2.unassignedCount, 1)
  assert.equal(summaryV2.assigneesSummary.length, 2)

  const manuel = summaryV2.assigneesSummary.find((a) => a.name === 'Manuel Cabrera')
  assert.equal(manuel.count, 2)
  assert.equal(manuel.progressPct, 75)

  const serializedBytes = Buffer.byteLength(JSON.stringify(sprintToFirestore(summaryV2, false)), 'utf8')
  assert.equal(serializedBytes < 4096, true, `Resumen v2 serializado < 4 KB (${serializedBytes} bytes)`)

  const compressed = compressForFirestore({
    sprintId: 'sp-legacy-v1',
    sprintName: 'Sprint 11 - Backend Core',
    exportFormat: 'SOLO_VISIBLES',
    prunedRows: rows,
    ingestionAudit: { exportType: 'SOLO_VISIBLES', rawColumnCount: 15, detectedHeaders: ['Task ID', 'Task Name', 'Status', 'Assignee', 'Priority', 'Complejidad', 'Start Date'] },
  })

  setActivePinia(createPinia())
  const store = useSprintsStore()
  const remoteFirestoreDocs = new Map([
    [
      'sp-legacy-v1',
      {
        id: 'sp-legacy-v1',
        productId: '001',
        name: 'Sprint 11 - Backend Core',
        status: 'active',
        startDate: '16/11/2026',
        endDate: '27/11/2026',
        hasCsvDataset: true,
        rowCount: 4,
        compressedDatasetBase64: compressed.payloadBase64,
        executiveWeeklySummary: {
          summaryVersion: 1,
          hasHydratedRows: true,
          progress: 43.8,
          totalTasks: 4,
        },
        createdAt: new Date().toISOString(),
      },
    ],
  ])

  const mockRepo = {
    async updateSprint(id, updates) {
      const prev = remoteFirestoreDocs.get(id) || { id }
      remoteFirestoreDocs.set(id, structuredClone({ ...prev, ...updates }))
    },
    async getSprintsFromFirestore() {
      return Array.from(remoteFirestoreDocs.values()).map((d) => sprintFromFirestore(d.id, d))
    },
    subscribeToSprints(onNext) {
      onNext(Array.from(remoteFirestoreDocs.values()).map((d) => sprintFromFirestore(d.id, d)))
      return () => { }
    },
  }

  store.setRepository(mockRepo)
  await store.ensureExecutiveSummariesHydrated()

  const upgradedDoc = remoteFirestoreDocs.get('sp-legacy-v1')
  assert.equal(upgradedDoc.executiveWeeklySummary.summaryVersion, EXECUTIVE_SUMMARY_VERSION)
  assert.equal(upgradedDoc.executiveWeeklySummary.assigneesSummary.length, 2)

  // SAE con 0 sprints queda excluido
  const report = buildPortfolioWeeklyExecutiveReport({
    projects: [
      { id: '001', name: 'Backend Core', active: true },
      { id: '006', name: 'SAE', active: true },
    ],
    sprints: store.sprints,
    comparisonMode: WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT,
    resolveDataset: () => null,
  })
  assert.equal(report.squadCards.length, 1)
  assert.equal(report.squadCards[0].project.name, 'Backend Core')
})

test('Hito #26.1 + #26.2 · 4: Persistencia atómica de clickupUrl, GRUPO PARIDAD separado, 3 QA en 0 y auditoría "0 técnico / 0 SprintModal"', async () => {
  setActivePinia(createPinia())
  const store = useSprintsStore()

  const entity = createSprint({
    id: 'bk-s9-vis',
    productId: '002',
    name: 'Sprint 9 - Blockchain [VISTA]',
    status: 'active',
    startDate: '16/11/2026',
    endDate: '27/11/2026',
    progress: 100,
    hasCsvDataset: true,
    metrics: { total: 1, totalSubtitle: '1 completadas', qa: 0, gitFlow: '3 pts', velocity: 3 },
    executiveWeeklySummary: computeSprintExecutiveWeeklySummary({
      sprint: { id: 'bk-s9-vis', name: 'Sprint 9 - Blockchain', hasCsvDataset: true },
      rows: [{ 'Task ID': 'b1', 'Task Name': 'Wallet', Status: 'Aprobado', Assignee: '[Elena]' }],
    }),
    weeklySnapshots: [{ capturedAt: '2026-11-18T10:00:00Z', cutLabel: '18/11', progress: 50, rowCount: 1 }],
  })

  const remoteDocs = new Map([['bk-s9-vis', sprintToFirestore(entity)]])
  const mockRepo = {
    async updateSprint(id, updates) {
      const prev = remoteDocs.get(id) || { id }
      remoteDocs.set(id, structuredClone({ ...prev, ...updates }))
    },
    subscribeToSprints() {
      return () => { }
    },
  }

  store.setRepository(mockRepo)
  store.sprints = Array.from(remoteDocs.values())

  const savedUrl = await store.updateSprintClickUpUrl('bk-s9-vis', 'app.clickup.com/9015/v/b/s9')
  assert.equal(savedUrl, 'https://app.clickup.com/9015/v/b/s9')
  assert.equal(remoteDocs.get('bk-s9-vis').weeklySnapshots.length, 1)

  const synced = await syncSprintExecutiveSummaryUseCase({
    sprint: remoteDocs.get('bk-s9-vis'),
    rows: [{ 'Task ID': 'b1', 'Task Name': 'Wallet', Status: 'Aprobado', Assignee: '[Elena]' }],
    sprintRepository: mockRepo,
  })
  assert.equal(synced.executiveWeeklySummary.qaIndicators.indicator1.missingOriginField, false)
  assert.equal(synced.executiveWeeklySummary.qaIndicators.indicator1.displayValue, '0 / 0 · Sin bugs')
  assert.equal(synced.executiveWeeklySummary.qaIndicators.indicator2.badgeLabel, PENDING_QA_FIELD_BADGE)
  assert.equal(synced.executiveWeeklySummary.qaIndicators.indicator3.badgeLabel, PENDING_QA_FIELD_BADGE)

  const grouped = groupSprintsByParity([
    { id: 's10', productId: '002', name: 'Sprint 10 – Blockchain', sortIndex: 0, hasCsvDataset: true, csvExportType: 'SOLO_VISIBLES', csvColumnCount: 15 },
    { id: 's11', productId: '002', name: 'Sprint 11 – Blockchain', sortIndex: 1, hasCsvDataset: true, csvExportType: 'TODAS_LAS_COLUMNAS', csvColumnCount: 46 },
  ])
  assert.equal(grouped.length, 2)
  assert.equal(grouped[0].isParityGroup, false)

  const modalSource = fs.readFileSync(
    new URL('../src/presentation/components/PortfolioWeeklySummaryModal.vue', import.meta.url),
    'utf8'
  )
  assert.equal(modalSource.includes('SprintModal'), false)

  const templateHtml = modalSource.match(/<template>([\s\S]*)<\/template>/)[1]
  assert.equal(/\btitle\s*=/.test(templateHtml), false, 'Cero atributos nativos title="..." en PortfolioWeeklySummaryModal.vue')
  assert.equal(templateHtml.includes('Falta campo en origen'), false)
  for (const forbidden of [
    'Firestore',
    'CSV',
    '15 col',
    '46 col',
    'Columnas Visibles',
    'Contrato',
    'Schema',
    'Snapshot',
    'Parent ID',
    'Eliminar Sprint',
  ]) {
    assert.equal(templateHtml.includes(forbidden), false, `El template no debe contener "${forbidden}"`)
  }
})

test('Hito #26.7 · 5: Homologación bilingüe de CSV en español (Vista Activa), reconciliación de Estado y exclusión de Épicas en carga del desarrollador', () => {
  // 1) Normalización canónica bilingüe desde cabeceras de Vista Activa en español
  const spanishRow = sanitizeAndPruneClickUpRow({
    'Task ID': '86a123',
    Nombre: 'HU01.01 - Consulta de Tasas en Tiempo Real',
    'Persona asignada': '[santiago recuero]',
    'Fecha de inicio': '16/11/2026',
    'Fecha de Fin (DES)': '19/11/2026',
    Complejidad: 'Alta',
    'Aprobador MR': '[Carlos Ruiz]',
    Prioridad: 'Alta',
    Sprints: 'Sprint 10 - Backend Core',
    Estado: 'EN PROGRESO',
    'Tipo de tarea': 'Historia de usuario',
  })

  assert.equal(spanishRow['Status'], 'en progreso')
  assert.equal(spanishRow['Priority'], 'Alta')
  assert.equal(spanishRow['Task Name'], 'HU01.01 - Consulta de Tasas en Tiempo Real')
  assert.equal(spanishRow.primaryAssignee, 'Santiago Recuero')
  assert.equal(spanishRow['Start Date'], '16/11/2026')
  assert.equal(spanishRow['Fecha de Fin (DES) (date)'], '19/11/2026')
  assert.equal(spanishRow['Complejidad (drop down)'], 'Alta')
  assert.equal(spanishRow['Aprobador MR (users)'], 'Carlos Ruiz')

  // 2) Reconciliación semanal con CSV en español desbloquea Status ('pausado' -> 'en progreso')
  const reconciled = reconcileAndMergeWeeklyCsvRows(
    [
      {
        'Task ID': '86a123',
        'Task Name': 'HU01.01 - Consulta de Tasas en Tiempo Real',
        Assignee: 'Santiago Recuero',
        Status: 'pausado',
        Sprints: 'Sprint 10 - Backend Core',
      },
    ],
    [
      {
        'Task ID': '86a123',
        Nombre: 'HU01.01 - Consulta de Tasas en Tiempo Real',
        'Persona asignada': 'Santiago Recuero',
        Estado: 'EN PROGRESO',
        Prioridad: 'Alta',
        Complejidad: 'Media',
      },
    ],
    ['Task ID', 'Nombre', 'Persona asignada', 'Estado', 'Prioridad', 'Complejidad']
  )

  assert.equal(reconciled.statusChangedCount, 1)
  assert.equal(reconciled.mergedRows[0]['Status'], 'en progreso')
  assert.equal(reconciled.mergedRows[0]['Priority'], 'Alta')
  assert.equal(reconciled.mergedRows[0]['Complejidad (drop down)'], 'Media')

  // 3) Reprocesamiento recupera Estado si Status venía vacío y distributeRowsToDevelopers excluye Épicas de deliverableRows
  const reprocessed = reprocessStoredSprintRows([
    {
      'Task ID': 'ep-01',
      'Task Name': 'Épica E01 - Cotizaciones de Activos Digitales',
      Assignee: 'Santiago Recuero',
      Estado: 'PAUSADO',
      'Task Type': 'Milestone',
      Sprints: 'Sprint 10 - Backend Core',
    },
    reconciled.mergedRows[0],
  ])

  const buckets = new Map()
  distributeRowsToDevelopers(reprocessed, {
    getOrCreateBucket: (name) => {
      if (!buckets.has(name)) {
        buckets.set(name, { name, deliverableRows: [], epicRows: [] })
      }
      return buckets.get(name)
    },
  })

  const santiagoBucket = buckets.get('Santiago Recuero')
  const deliverables = resolveEffectiveDeliverables(santiagoBucket)
  assert.equal(deliverables.length, 1, 'Solo la HU ejecutable entra a deliverableRows; la Épica queda excluida')
  assert.equal(deliverables[0]['Task ID'], '86a123')
  assert.equal(deliverables[0]['Status'], 'en progreso')
})

test('Hito #26.8 · 6: Escala completa 0/25/50/70/90/100 en Vista Activa y conteo real de Bugs Resueltos con Tipo de tarea = "Error" / "Bug" / "Defecto"', () => {
  const vistaActivaRawRows = [
    { 'Task ID': 't-todo', Nombre: 'HU01 - Pendiente inicio', Estado: 'PENDIENTE', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Ana' },
    { 'Task ID': 't-pause', Nombre: 'HU02 - En espera negocio', Estado: 'PAUSADO', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Ana' },
    { 'Task ID': 't-block', Nombre: 'HU03 - Credencial externa', Estado: 'BLOQUEADO', 'Tipo de tarea': 'Tarea', 'Persona asignada': 'Luis' },
    { 'Task ID': 't-prog', Nombre: 'HU04 - Servicio pagos', Estado: 'EN PROGRESO', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Luis' },
    { 'Task ID': 't-rev', Nombre: 'HU05 - Ajuste validaciones', Estado: 'EN REVISIÓN', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Ana' },
    { 'Task ID': 't-pr', Nombre: 'HU06 - Endpoint tasas', Estado: 'PR APROBADO', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Luis' },
    { 'Task ID': 'b-qa', Nombre: 'Error redondeo decimal', Estado: 'EN QA', 'Tipo de tarea': 'Error', 'Persona asignada': 'Ana' },
    { 'Task ID': 'b-ok-1', Nombre: 'Error sesión expirada', Estado: 'APROBADO', 'Tipo de tarea': 'Error', 'Persona asignada': 'Ana' },
    { 'Task ID': 'b-ok-2', Nombre: 'Defecto alineación modal', Estado: 'APROBADO', 'Tipo de tarea': 'Defecto', 'Persona asignada': 'Luis' },
    { 'Task ID': 'b-open', Nombre: 'Bug caché inicial', Estado: 'POR HACER', 'Tipo de tarea': 'Bug', 'Persona asignada': 'Luis' },
  ].map((r) => sanitizeAndPruneClickUpRow(r))

  assert.equal(vistaActivaRawRows.find((r) => r['Task ID'] === 'b-ok-1')['Task Type'], 'Bug / Error')
  assert.equal(vistaActivaRawRows.find((r) => r['Task ID'] === 'b-ok-2')['Task Type'], 'Bug / Error')

  const projects = [
    { id: '001', name: 'Backend Core', active: true },
    { id: '002', name: 'App Mobile', active: true },
  ]
  const sprints = [
    {
      id: 'be-s10',
      productId: '001',
      name: 'Sprint 10 - Backend Core',
      startDate: '02/11/2026',
      endDate: '13/11/2026',
      hasCsvDataset: true,
    },
    {
      id: 'be-s11',
      productId: '001',
      name: 'Sprint 11 - Backend Core',
      startDate: '16/11/2026',
      endDate: '27/11/2026',
      hasCsvDataset: true,
    },
    {
      id: 'mob-s5',
      productId: '002',
      name: 'Sprint 5 - App Mobile',
      startDate: '16/11/2026',
      endDate: '27/11/2026',
      hasCsvDataset: true,
    },
  ]

  const zeroBugRows = [
    sanitizeAndPruneClickUpRow({
      'Task ID': 'm-1',
      Nombre: 'HU Mobile Biometría',
      Estado: 'APROBADO',
      'Tipo de tarea': 'Historia de usuario',
      'Persona asignada': 'Elena',
    }),
  ]

  const report = buildPortfolioWeeklyExecutiveReport({
    projects,
    sprints,
    comparisonMode: WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT,
    manualOverrides: {
      '001': { currentSprintId: 'be-s11', baselineKey: '' },
    },
    resolveDataset: (sp) => {
      if (sp.id === 'be-s11') return { prunedRows: vistaActivaRawRows }
      return { prunedRows: zeroBugRows }
    },
  })

  const beCard = report.squadCards.find((c) => c.project.id === '001')
  const mobCard = report.squadCards.find((c) => c.project.id === '002')

  // Backend Core eligió "Sin comparar" pese a tener 2 sprints cargados
  assert.equal(beCard.uniqueSprints.length, 2)
  assert.equal(beCard.previousSprint, null)
  assert.equal(beCard.hasBaseline, false)

  // Hito #26.9-A: avance neto sobre flujo activo (Pausado/Bloqueado fuera del denominador)
  // (2*100 + 1*90 + 1*70 + 1*50 + 1*25 + 2*0) / 8 activos = 435 / 8 = 54.4%
  assert.equal(beCard.currentSummary.progress, 54.4)
  assert.equal(beCard.currentSummary.totalDeliverablesCount, 10)
  assert.equal(beCard.currentSummary.activeDeliverablesCount, 8)
  assert.equal(beCard.currentSummary.operationalBrakeCount, 2)
  assert.equal(beCard.currentSummary.overdueBlockedCount, 0)
  assert.equal(beCard.currentSummary.readyForQaTasks, 1)
  assert.equal(beCard.currentSummary.prApprovedTasks, 1)
  assert.equal(beCard.currentSummary.inReviewWithoutPrTasks, 1)
  assert.equal(beCard.currentSummary.inProgressOnlyTasks, 1)
  assert.equal(beCard.currentSummary.todoTasks, 2)
  assert.equal(beCard.currentSummary.pausedTasks, 1)
  assert.equal(beCard.currentSummary.blockedTasks, 1)
  assert.equal(beCard.currentSummary.approvedTasks, 2)

  // Bugs Resueltos encendido: 4 bugs ('Error' x2, 'Defecto' x1, 'Bug' x1), 2 en 100% APROBADO -> "2 / 4" (50% Aprobado)
  const beQa = beCard.currentSummary.qaIndicators
  assert.equal(beQa.indicator1.missingOriginField, false)
  assert.equal(beQa.indicator1.resolvedBugs, 2)
  assert.equal(beQa.indicator1.totalBugs, 4)
  assert.equal(beQa.indicator1.displayValue, '2 / 4')
  assert.equal(beQa.indicator1.badgeLabel, '50% Aprobado')
  assert.equal(beQa.indicator2.missingOriginField, true)
  assert.equal(beQa.indicator2.badgeLabel, PENDING_QA_FIELD_BADGE)
  assert.equal(beQa.indicator3.missingOriginField, true)
  assert.equal(beQa.indicator3.badgeLabel, PENDING_QA_FIELD_BADGE)

  // App Mobile sin bugs muestra "0 / 0 · Sin bugs" limpio
  assert.equal(mobCard.currentSummary.qaIndicators.indicator1.displayValue, '0 / 0 · Sin bugs')
  assert.equal(mobCard.currentSummary.qaIndicators.indicator1.missingOriginField, false)

  // Píldora superior Calidad QA consolida 2 / 4 sin "Falta campo en origen"
  assert.equal(report.globalKpis.allQaMissing, false)
  assert.equal(report.globalKpis.globalQaSummary.indicator1.displayValue, '2 / 4')
  assert.equal(
    report.globalKpis.globalQaSummary.indicator1.pillText,
    'Calidad QA: 2 / 4 (50% Aprobado)'
  )
})

test('Hito #26.9-A · 7: Universo único sin Épicas en ambos formatos CSV, avance neto activo y freno operativo (Pausado/Bloqueado/vencidos)', () => {
  const visibleRows = [
    sanitizeAndPruneClickUpRow({ 'Task ID': 'e1', Nombre: 'Épica E01 - Pagos', Estado: 'EN PROGRESO', 'Tipo de tarea': 'Milestone' }),
    sanitizeAndPruneClickUpRow({ 'Task ID': 's1', Nombre: 'HU01 - Cobro', Estado: 'APROBADO', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Ana' }),
    sanitizeAndPruneClickUpRow({ 'Task ID': 's2', Nombre: 'HU02 - Reembolso', Estado: 'EN PROGRESO', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Ana' }),
    sanitizeAndPruneClickUpRow({ 'Task ID': 's3', Nombre: 'HU03 - Aduana', Estado: 'PAUSADO', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Luis' }),
    sanitizeAndPruneClickUpRow({ 'Task ID': 's4', Nombre: 'HU04 - Pasarela', Estado: 'BLOQUEADO', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Luis', 'Fecha límite': '2020-01-01' }),
    sanitizeAndPruneClickUpRow({ 'Task ID': 's5', Nombre: 'HU05 - Conciliación', Estado: 'BLOQUEADO', 'Tipo de tarea': 'Historia de usuario', 'Persona asignada': 'Luis' }),
  ]

  // "Todas las Columnas": mismas filas, pero con Parent ID y Date Created
  const fullRows = visibleRows.map((row) =>
    sanitizeAndPruneClickUpRow({
      ...row,
      'Parent ID': row['Task ID'] === 'e1' ? '' : 'e1',
      'Date Created': '2026-11-01',
    })
  )

  for (const rows of [visibleRows, fullRows]) {
    const universe = resolveDeliverableCountingUniverse(rows)
    assert.equal(universe.deliverableRows.length, 5, 'La Épica jamás entra al universo de entregables')
    assert.equal(universe.deliverableRows.some((r) => r['Task ID'] === 'e1'), false)

    const kpi01 = calculateKpi01GeneralProgress(rows)
    assert.equal(kpi01.totalDeliverablesCount, 5)
    assert.equal(kpi01.activeDeliverablesCount, 2)
    assert.equal(kpi01.weightedProgressPercent, 62.5, '(100 + 25) / 2 activos')
    assert.equal(kpi01.pausedCount, 1)
    assert.equal(kpi01.blockedCount, 2)
    assert.equal(kpi01.operationalBrakeCount, 3)
    assert.equal(kpi01.overdueBlockedCount, 1)
  }

  // Sin entregables activos devuelve 0% (no NaN ni 100%)
  const onlyBrake = calculateKpi01GeneralProgress([visibleRows[3], visibleRows[5]])
  assert.equal(onlyBrake.activeDeliverablesCount, 0)
  assert.equal(onlyBrake.weightedProgressPercent, 0)

  // Resumen Ejecutivo y desarrolladores consumen el mismo motor
  const summary = computeSprintExecutiveWeeklySummary({
    sprint: { id: 'sp-9a', name: 'Sprint 9A', hasCsvDataset: true },
    rows: visibleRows,
  })
  assert.equal(summary.totalDeliverablesCount, 5)
  assert.equal(summary.activeDeliverablesCount, 2)
  assert.equal(summary.progress, 62.5)
  assert.equal(summary.pausedTasks, 1)
  assert.equal(summary.blockedTasks, 2)
  assert.equal(summary.operationalBrakeCount, 3)
  assert.equal(summary.overdueBlockedCount, 1)

  const workload = buildDeveloperWorkloadSummary(visibleRows)
  const ana = workload.developers.find((d) => d.name === 'Ana')
  const luis = workload.developers.find((d) => d.name === 'Luis')
  assert.equal(ana.count, 2)
  assert.equal(ana.progressPct, 62.5)
  assert.equal(luis.activeDeliverablesCount, 0)
  assert.equal(luis.progressPct, 0)
  assert.equal(luis.pausedCount, 1)
  assert.equal(luis.blockedCount, 2)
  assert.equal(luis.operationalBrakeCount, 3)
  assert.equal(luis.overdueBlockedCount, 1)
  assert.deepEqual(
    summary.assigneesSummary.map((a) => [a.name, a.count, a.progressPct]),
    workload.developers.map((d) => [d.name, d.count, d.progressPct])
  )
})

test('Hito #26.9-A · 8: Bugs fuera de "Sin estimar", criterio único KPI07, campos QA visibles y banderas missingSourceColumns', () => {
  const baseDates = { 'Fecha de inicio': '2026-11-02', 'Fecha de Fin (DES)': '2026-11-06' }
  const rows = [
    sanitizeAndPruneClickUpRow({ 'Task ID': 'h1', Nombre: 'HU01', Estado: 'APROBADO', 'Tipo de tarea': 'Historia de usuario', Complejidad: 'Alta', ...baseDates }),
    sanitizeAndPruneClickUpRow({ 'Task ID': 'h2', Nombre: 'HU02', Estado: 'EN PROGRESO', 'Tipo de tarea': 'Historia de usuario', ...baseDates }),
    sanitizeAndPruneClickUpRow({
      'Task ID': 'b1', Nombre: 'Error caja', Estado: 'APROBADO', 'Tipo de tarea': 'Error', ...baseDates,
      'Inicio QA': '2026-11-10', 'Fin QA': '2026-11-14', 'Reincidencia QA': '2', 'Impacto QA': 'Alto', Versión: '1.4.2', Plataforma: 'Android',
    }),
    sanitizeAndPruneClickUpRow({
      'Task ID': 'b2', Nombre: 'Error menú', Estado: 'EN QA', 'Tipo de tarea': 'Bug', ...baseDates,
      'Inicio QA': '2026-11-10', 'Fin QA': '2026-11-12', 'Reincidencia QA': '1',
    }),
  ]

  // Mapeo de los 6 campos QA visibles
  const bugRow = rows.find((r) => r['Task ID'] === 'b1')
  assert.equal(bugRow.qaStartDate, '2026-11-10')
  assert.equal(bugRow.qaEndDate, '2026-11-14')
  assert.equal(bugRow.qaReincidenceCount, 2)
  assert.equal(bugRow.qaImpact, 'Alto')
  assert.equal(bugRow.releaseVersion, '1.4.2')
  assert.equal(bugRow.platform, 'Android')

  // KPI03: los Bugs viven en su propia categoría y no inflan "Sin estimar"
  const kpi03 = calculateKpi03WaitTimesAndComplexity(rows)
  assert.equal(kpi03.byComplexity['Sin estimar'].count, 1, 'Solo la HU sin Complejidad')
  assert.equal(kpi03.bugComplexityGroup.count, 2)
  assert.equal(kpi03.unestimatedComplexityCount, 1)

  // ADV01: los Bugs no entran a la partición por Complejidad
  const adv01 = calculateAdv01LeadTimeByComplexity(rows)
  assert.equal(adv01.evaluatedTasksCount, 2, 'Solo historias con fechas')
  assert.equal(adv01.bugLeadTime.bugItemsCount, 2)
  assert.equal(adv01.bugLeadTime.evaluatedCount, 2)

  // Criterio único Bug: aprobados (100%) vs. en QA (90%) en KPI07 y Resumen Ejecutivo
  const kpi07 = calculateKpi07BugTraceabilityAndResolution(rows)
  assert.equal(kpi07.bugsApprovedCount, 1)
  assert.equal(kpi07.bugsInQaCount, 1)

  const summary = computeSprintExecutiveWeeklySummary({
    sprint: { id: 'sp-9b', name: 'Sprint 9B', hasCsvDataset: true },
    rows,
  })
  const qa = summary.qaIndicators
  assert.equal(qa.indicator1.displayValue, '1 / 2')
  assert.equal(qa.indicator1.bugsApprovedCount, kpi07.bugsApprovedCount)
  assert.equal(qa.indicator1.bugsInQaCount, kpi07.bugsInQaCount)
  assert.equal(qa.indicator2.missingOriginField, false)
  assert.equal(qa.indicator2.displayValue, '3d', '(4d + 2d) / 2 bugs con Inicio y Fin QA')
  assert.equal(qa.indicator3.missingOriginField, false)
  assert.equal(qa.indicator3.value, 1, 'Solo Reincidencia QA >= 2')

  // Carga diferida sin filas: jamás pinta un falso "0 / 0"
  const deferred = computeSprintExecutiveWeeklySummary({ sprint: { id: 'sp-vacio', name: 'Sprint X' } })
  assert.equal(deferred.qaIndicators.indicator1.isPendingHydration, true)
  assert.notEqual(deferred.qaIndicators.indicator1.displayValue, '0 / 0 · Sin bugs')

  // ADV07 / ADV08: bandera de columnas fuente ausentes en Vista Activa
  assert.equal(calculateAdv08QueueTimeAndOriginMatrix(rows).missingSourceColumns, true)
  assert.equal(
    calculateAdv08QueueTimeAndOriginMatrix(
      rows.map((r) => ({ ...r, 'Date Created': '2026-10-28' }))
    ).missingSourceColumns,
    false
  )
  assert.equal(
    calculateAdv07PostDevValidationGap(
      rows.map((r) => ({ ...r, qaEndDate: '', 'Fin QA': '' }))
    ).missingSourceColumns,
    true
  )
  assert.equal(calculateAdv07PostDevValidationGap(rows).missingSourceColumns, false, 'Fin QA habilita ADV07')
})

test('Hito #26.9-A · 9: Higiene cuenta tareas activas con faltantes y desarrolladores respetan Aprobador MR y Épicas', () => {
  const headers = ['Task ID', 'Task Name', 'Status', 'Assignee', 'Priority', 'Complejidad (drop down)', 'Start Date', 'Fecha de Fin (DES)', 'Aprobador MR']
  const full = {
    Assignee: '[Ana]', Priority: 'High', 'Complejidad (drop down)': 'Alta', 'Start Date': '2026-11-02',
    'Fecha de Fin (DES)': '2026-11-06', 'Aprobador MR': '[Carlos]',
  }
  const rows = [
    { 'Task ID': 'a', 'Task Name': 'Activa sin complejidad', Status: 'en progreso', ...full, 'Complejidad (drop down)': '' },
    { 'Task ID': 'b', 'Task Name': 'Bug sin complejidad', Status: 'en progreso', 'Task Type': 'Bug / Error', ...full, 'Complejidad (drop down)': '' },
    { 'Task ID': 'c', 'Task Name': 'Por hacer vacía', Status: 'por hacer', Assignee: '', Priority: '' },
    { 'Task ID': 'd', 'Task Name': 'Pausada vacía', Status: 'pausado', Assignee: '', Priority: '' },
    { 'Task ID': 'e', 'Task Name': 'Revisión sin fin ni aprobador', Status: 'en revision', ...full, 'Fecha de Fin (DES)': '', 'Aprobador MR': '' },
    { 'Task ID': 'f', 'Task Name': 'PR sin fecha fin ni aprobador', Status: 'pr aprobado', ...full, 'Fecha de Fin (DES)': '', 'Aprobador MR': '' },
    { 'Task ID': 'g', 'Task Name': 'Completa', Status: 'aprobado', ...full },
  ]
  const hygiene = computeBoardIncompleteFieldsSummary(rows, headers)
  assert.equal(hygiene.incompleteTasksCount, 2, 'Solo tareas activas con faltantes: a y f')
  assert.equal(hygiene.incompleteFieldsCount, 2, 'Cuenta tareas, no celdas')
  assert.deepEqual(hygiene.incompleteTasks.map((t) => t.taskId).sort(), ['a', 'f'])
  assert.equal(hygiene.incompleteTasks.find((t) => t.taskId === 'f').missingFields.length, 2)

  // Desarrolladores: sin Épicas, sin Aprobador MR co-asignado y con freno operativo por dev
  const devRows = [
    { 'Task ID': 't1', Status: 'Aprobado', Assignee: '[Ana]' },
    { 'Task ID': 't2', Status: 'En Progreso', Assignee: '[Ana]' },
    { 'Task ID': 't3', Status: 'Pausado', Assignee: '[Ana]' },
    { 'Task ID': 'e1', Status: 'En Progreso', Assignee: '[Ana]', 'Task Type': 'Milestone' },
    { 'Task ID': 't4', Status: 'En Revisión', Assignee: '[Luis, Carlos]', 'Aprobador MR': '[Carlos]' },
    { 'Task ID': 't5', Status: 'Por Hacer', Assignee: '' },
  ]
  const summary = computeSprintExecutiveWeeklySummary({
    sprint: { id: 'sp-9c', name: 'Sprint 9C', hasCsvDataset: true },
    rows: devRows,
  })
  assert.equal(summary.totalDeliverablesCount, 5, 'La Épica no cuenta')
  assert.equal(summary.activeDeliverablesCount, 4, 'Pausado fuera del denominador')
  assert.equal(summary.progress, 43.8, '(100 + 25 + 50 + 0) / 4')
  const ana = summary.assigneesSummary.find((a) => a.name === 'Ana')
  assert.equal(ana.count, 3)
  assert.equal(ana.activeCount, 2)
  assert.equal(ana.progressPct, 62.5)
  assert.equal(ana.pausedCount, 1)
  assert.equal(summary.assigneesSummary.some((a) => a.name === 'Carlos'), false, 'El aprobador co-asignado no es ejecutor')
  assert.equal(summary.unassignedCount, 1)
})

test('Hito #26.9-B · 10: Alias reales ClickUp QA con sufijos de tipo, Due Date -> dueDate, selectores sin auto-swap y presentación flujo/freno', () => {
  const sanitizeWith = (header, value) => sanitizeAndPruneClickUpRow({ 'Task ID': 'x1', Nombre: 'Error X', [header]: value })

  for (const header of ['Inicio QA', 'Fecha Inicio QA', 'Fecha de Inicio QA', 'Inicio QA (date)', 'Fecha de Inicio QA (date)']) {
    assert.equal(sanitizeWith(header, '2026-11-10').qaStartDate, '2026-11-10', header)
  }
  for (const header of ['Fin QA', 'Fecha Fin QA', 'Fecha de Fin QA', 'Fin QA (date)', 'Fecha de Fin QA (date)']) {
    assert.equal(sanitizeWith(header, '2026-11-14').qaEndDate, '2026-11-14', header)
  }
  for (const header of ['Reincidencia QA', 'Reincidencia Bug QA', 'Reincidencia Bugs QA', 'Reincidencia QA (number)', 'Reincidencia Bug QA (number)']) {
    assert.equal(sanitizeWith(header, '3').qaReincidenceCount, 3, header)
  }
  assert.equal(sanitizeWith('Impacto QA (drop down)', 'Alto').qaImpact, 'Alto')
  assert.equal(sanitizeWith('Versión (short text)', '2.1.0').releaseVersion, '2.1.0')
  assert.equal(sanitizeWith('Version', '2.1.0').releaseVersion, '2.1.0')
  assert.equal(sanitizeWith('Plataforma (drop down)', 'iOS').platform, 'iOS')

  // Due Date / Fecha límite / Fecha de vencimiento alimentan dueDate (Due Date crudo sigue podado)
  for (const header of ['Due Date', 'Due Date Text', 'Fecha límite', 'Fecha de vencimiento (date)']) {
    assert.equal(sanitizeWith(header, '2020-01-01').dueDate, '2020-01-01', header)
  }
  assert.equal('Due Date' in sanitizeWith('Due Date', '2020-01-01'), false)

  const englishBlocked = calculateKpi01GeneralProgress([
    sanitizeAndPruneClickUpRow({ 'Task ID': 'q1', 'Task Name': 'HU', Status: 'En Progreso', 'Task Type': 'User Story' }),
    sanitizeAndPruneClickUpRow({ 'Task ID': 'q2', 'Task Name': 'HU bloqueada', Status: 'Bloqueado', 'Task Type': 'User Story', 'Due Date': '2020-01-01' }),
    sanitizeAndPruneClickUpRow({ 'Task ID': 'q3', 'Task Name': 'HU bloqueada sin fecha', Status: 'Bloqueado', 'Task Type': 'User Story' }),
  ])
  assert.equal(englishBlocked.overdueBlockedCount, 1, 'Due Date en inglés habilita bloqueos vencidos')

  // Selección manual respetada por el motor: Sprint Actual antiguo con baseline posterior fijado por el usuario
  const projects = [{ id: '002', name: 'Blockchain', active: true }]
  const mkSprint = (id, num, start, end) => ({
    id, productId: '002', name: `Sprint ${num} - Blockchain`, startDate: start, endDate: end, hasCsvDataset: true,
  })
  const sprints = [
    mkSprint('s8', 8, '02/11/2026', '13/11/2026'),
    mkSprint('s9', 9, '16/11/2026', '20/11/2026'),
    mkSprint('s10', 10, '23/11/2026', '27/11/2026'),
  ]
  const resolveDataset = () => ({ prunedRows: [{ 'Task ID': 'z1', Status: 'Aprobado', Assignee: '[Ana]' }] })

  const defaultCard = buildPortfolioWeeklyExecutiveReport({
    projects, sprints, resolveDataset, referenceDate: new Date('2026-11-25T12:00:00'),
  }).squadCards[0]
  assert.equal(defaultCard.currentSprint.id, 's10', 'Default: Sprint más reciente (N)')
  assert.equal(defaultCard.selectedBaselineKey, 'sprint:s9', 'Default: Sprint anterior (N-1)')

  const manualCard = buildPortfolioWeeklyExecutiveReport({
    projects, sprints, resolveDataset,
    manualOverrides: { '002': { currentSprintId: 's8', baselineKey: 'sprint:s10' } },
  }).squadCards[0]
  assert.equal(manualCard.currentSprint.id, 's8')
  assert.equal(manualCard.selectedBaselineKey, 'sprint:s10', 'El comparado elegido por el usuario no se reasigna')

  const noCompareCard = buildPortfolioWeeklyExecutiveReport({
    projects, sprints, resolveDataset,
    manualOverrides: { '002': { currentSprintId: 's8', baselineKey: '' } },
  }).squadCards[0]
  assert.equal(noCompareCard.selectedBaselineKey, '')
  assert.equal(noCompareCard.previousSprint, null)

  const singleCard = buildPortfolioWeeklyExecutiveReport({
    projects, sprints: [sprints[2]], resolveDataset,
  }).squadCards[0]
  assert.equal(singleCard.hasBaseline, false, '1 sprint: inicia en Sin comparar')

  // Presentación: torta de flujo activo separada del freno operativo y etiquetas por responsable
  const modalSource = fs.readFileSync(
    new URL('../src/presentation/components/PortfolioWeeklySummaryModal.vue', import.meta.url),
    'utf8'
  )
  const modalTemplate = modalSource.match(/<template>([\s\S]*)<\/template>/)[1]
  assert.equal(modalTemplate.includes('<PortfolioFlowDonut'), true)
  assert.equal(modalTemplate.includes('Freno operativo'), true)
  assert.equal(modalTemplate.includes('pausadas'), true)
  assert.equal(modalTemplate.includes('bloqueadas'), true)
  assert.equal(modalTemplate.includes('En revisión sin PR'), false)
  assert.equal(modalSource.includes('keptBaselineKey'), true, 'Sin auto-swap al cambiar Sprint Actual')
  assert.equal(fs.existsSync(new URL('../src/presentation/components/PortfolioFlowDonut.vue', import.meta.url)), true)
})
