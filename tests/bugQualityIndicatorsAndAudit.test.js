import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CSV_EXPORT_PROFILE_MODES,
  QUALITY_ORIGIN_FIELD_STATUS,
  buildCsvExportProfile,
  buildQualityKpiFieldsAudit,
  matchBugQualityFieldDescriptor,
} from '../src/domain/schema/bugQualityFieldsDictionary.js'
import { parseAndPruneCsv } from '../src/infrastructure/csv/CsvIngestionAdapter.js'
import { runAllSprintKpis } from '../src/application/metrics/MetricsEngineOrchestrator.js'
import {
  loadSprintParitySnapshotReadOnly,
  compareSprintsSplitParity,
} from '../src/utils/sprintParityComparator.js'

/**
 * Construye dos exportaciones CSV realistas de Backend desde ClickUp para el mismo Sprint:
 *   - `VISIBLE_ONLY` (14 columnas operativas visibles, sin las 6 columnas nuevas QA)
 *   - `ALL_COLUMNS` (32 columnas con metadatos nativos de ClickUp, sin las 6 columnas nuevas QA)
 */
function buildBackendPilotCsvPairWithoutQaFields() {
  const visibleHeaders = [
    'Task ID',
    'Task Name',
    'Assignee',
    'Start Date',
    'Fecha de Fin (DES) (date)',
    'Due Date',
    'Complejidad (drop down)',
    'Aprobador MR (users)',
    'Priority',
    'Sprints',
    'Status',
    'Task Type',
    'Parent ID',
    'Parent Name',
  ]

  const extraSystemHeaders = [
    'tags',
    'Date Created',
    'Date Created Text',
    'Date Updated',
    'Date Updated Text',
    'Date Closed',
    'Date Closed Text',
    'Date Done',
    'Date Started',
    'Created By',
    'Space',
    'Folder',
    'List',
    'Task Description',
    'Time Estimated',
    'Time Spent',
    'Status Type',
    'Archived',
  ]

  const allHeaders = [...visibleHeaders, ...extraSystemHeaders]

  const baseTasks = [
    {
      'Task ID': '86a1hu01',
      'Task Name': 'HU-101 - Conciliación de pagos Backend Core',
      Assignee: '[Carlos Ruiz]',
      'Start Date': '2026-11-02',
      'Fecha de Fin (DES) (date)': '2026-11-05',
      'Due Date': '2026-11-10',
      'Complejidad (drop down)': 'Alta',
      'Aprobador MR (users)': '[Ana Torres]',
      Priority: 'High',
      Sprints: '[Sprint 12 (02/11 - 13/11)]',
      Status: 'aprobado',
      'Task Type': 'Historia de usua',
      'Parent ID': '',
      'Parent Name': '',
    },
    {
      'Task ID': '86a1bug1',
      'Task Name': 'Pagos - Error 500 al validar webhook de transferencia',
      Assignee: '[Carlos Ruiz]',
      'Start Date': '2026-11-03',
      'Fecha de Fin (DES) (date)': '2026-11-05',
      'Due Date': '2026-11-20',
      'Complejidad (drop down)': 'Alta',
      'Aprobador MR (users)': '[Ana Torres]',
      Priority: 'Urgent',
      Sprints: '[Sprint 12 (02/11 - 13/11)]',
      Status: 'aprobado',
      'Task Type': 'Error',
      'Parent ID': '86a1hu01',
      'Parent Name': 'HU-101 - Conciliación de pagos Backend Core',
    },
    {
      'Task ID': '86a1bug2',
      'Task Name': 'Pagos - Timeout intermitente en consulta de saldo',
      Assignee: '[Luis Gómez]',
      'Start Date': '2026-11-04',
      'Fecha de Fin (DES) (date)': '2026-11-05',
      'Due Date': '2026-11-22',
      'Complejidad (drop down)': 'Media',
      'Aprobador MR (users)': '[Ana Torres]',
      Priority: 'High',
      Sprints: '[Sprint 12 (02/11 - 13/11)]',
      Status: 'listo para qa',
      'Task Type': 'Error',
      'Parent ID': '86a1hu01',
      'Parent Name': 'HU-101 - Conciliación de pagos Backend Core',
    },
    {
      'Task ID': '86a1bug3',
      'Task Name': 'Auth - Mensaje de validación con texto desactualizado',
      Assignee: '[Luis Gómez]',
      'Start Date': '2026-11-06',
      'Fecha de Fin (DES) (date)': '',
      'Due Date': '2026-11-25',
      'Complejidad (drop down)': 'Baja',
      'Aprobador MR (users)': '',
      Priority: 'Low',
      Sprints: '[Sprint 12 (02/11 - 13/11)]',
      Status: 'en progreso',
      'Task Type': 'Error',
      'Parent ID': '',
      'Parent Name': '',
    },
  ]

  const toCsvString = (headers, rows) => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const headerRow = headers.map(esc).join(',')
    const body = rows.map((r) =>
      headers
        .map((h) => {
          if (h in r) return esc(r[h])
          if (h === 'Date Created') return esc('2026-11-01')
          if (h === 'Date Closed') return r.Status === 'aprobado' ? esc('2026-11-05') : esc('')
          if (h === 'Space') return esc('Backend Core')
          if (h === 'List') return esc('Sprint 12 (02/11 - 13/11)')
          if (h === 'Archived') return esc('false')
          return esc('')
        })
        .join(',')
    )
    return [headerRow, ...body].join('\n')
  }

  return {
    visibleOnlyCsv: toCsvString(visibleHeaders, baseTasks),
    allColumnsCsv: toCsvString(allHeaders, baseTasks),
    visibleHeadersCount: visibleHeaders.length,
    allHeadersCount: allHeaders.length,
  }
}

test('Escenario 1: CSVs de Backend sin las 6 columnas QA mantienen Paridad Positiva 100%, detectan ALL_COLUMNS vs VISIBLE_ONLY y recomiendan los 6 campos exactos', () => {
  const {
    visibleOnlyCsv,
    allColumnsCsv,
    visibleHeadersCount,
    allHeadersCount,
  } = buildBackendPilotCsvPairWithoutQaFields()

  const parsedVisible = parseAndPruneCsv(visibleOnlyCsv, {
    squadId: 'squad-backend-core',
    squadName: 'Backend Core',
    fileName: 'backend_sprint12_visibles.csv',
  })
  const parsedAll = parseAndPruneCsv(allColumnsCsv, {
    squadId: 'squad-backend-core',
    squadName: 'Backend Core',
    fileName: 'backend_sprint12_todas.csv',
  })

  // 1. Perfil de exportación CSV detectado con exactitud
  assert.equal(parsedVisible.csvExportProfile.mode, CSV_EXPORT_PROFILE_MODES.VISIBLE_ONLY)
  assert.equal(
    parsedVisible.csvExportProfile.label,
    'Exportación ClickUp: Solo columnas visibles'
  )
  assert.equal(
    parsedVisible.csvExportProfile.badgeText,
    `CSV: Solo columnas visibles (${visibleHeadersCount} columnas)`
  )

  assert.equal(parsedAll.csvExportProfile.mode, CSV_EXPORT_PROFILE_MODES.ALL_COLUMNS)
  assert.equal(
    parsedAll.csvExportProfile.label,
    'Exportación ClickUp: Todas las columnas'
  )
  assert.equal(
    parsedAll.csvExportProfile.badgeText,
    `CSV: Todas las columnas (${allHeadersCount} columnas)`
  )

  // 2. Paridad Positiva 100% intacta entre Todas las columnas y Solo columnas visibles
  const snapVisible = loadSprintParitySnapshotReadOnly(
    {
      id: 'sp-12-vis',
      name: 'Sprint 12 (Visibles)',
      productId: 'squad-backend-core',
      csvExportType: parsedVisible.ingestionAudit.exportType,
      csvColumnCount: parsedVisible.ingestionAudit.rawColumnCount,
      ingestionAuditSummary: parsedVisible.ingestionAudit,
    },
    {
      portfolioName: 'Backend Core',
      productId: 'squad-backend-core',
      fallbackRows: parsedVisible.prunedRows,
      fallbackAudit: parsedVisible.ingestionAudit,
    }
  )

  const snapAll = loadSprintParitySnapshotReadOnly(
    {
      id: 'sp-12-all',
      name: 'Sprint 12 (Todas)',
      productId: 'squad-backend-core',
      csvExportType: parsedAll.ingestionAudit.exportType,
      csvColumnCount: parsedAll.ingestionAudit.rawColumnCount,
      ingestionAuditSummary: parsedAll.ingestionAudit,
    },
    {
      portfolioName: 'Backend Core',
      productId: 'squad-backend-core',
      fallbackRows: parsedAll.prunedRows,
      fallbackAudit: parsedAll.ingestionAudit,
    }
  )

  const parityComparison = compareSprintsSplitParity(snapVisible, snapAll)
  assert.equal(parityComparison.verdictSummary.isParityOk, true)
  assert.equal(parityComparison.verdictSummary.statusCode, 'PARITY_OK')
  assert.equal(parityComparison.verdictSummary.qualityKpiFieldsAudit.pendingCount, 6)

  // 3. Recomendación exacta de los 6 campos oficiales para ClickUp
  const audit = parsedAll.qualityKpiFieldsAudit
  assert.equal(audit.missingCount, 6)
  assert.equal(audit.emptyCount, 0)
  assert.equal(audit.readyCount, 0)
  assert.deepEqual(
    audit.recommendedClickUpFields.map((f) => f.recommendedClickUpName),
    [
      'ID de Corrección',
      'N° de Intervención',
      'Fecha de inicio de QA',
      'Fecha fin de cierre del bug de QA',
      '¿Bug repetitivo?',
      'Impacto de bloqueo para salida',
    ]
  )
  assert.ok(
    audit.recommendedClickUpFields.every(
      (f) => f.statusReasonLabel === 'No existe en el CSV'
    )
  )

  // 4. Comportamiento de los 3 indicadores en SECCIÓN 2 (datos vivos + candados NAD sin falsos 0 días)
  const packet = runAllSprintKpis(parsedAll.prunedRows, {}, {
    squadId: 'squad-backend-core',
    squadName: 'Backend Core',
    ingestionAudit: parsedAll.ingestionAudit,
  })
  const bq = packet.coreKpis.bugQualityIndicators

  // Indicador 1: Conteo real Resueltos/Reportados (2/3 = 66.7%) + NAD en ratio/intervención
  assert.equal(bq.indicator1.status, 'PENDIENTE DATO ORIGEN')
  assert.equal(bq.indicator1.totalBugs, 3)
  assert.equal(bq.indicator1.resolvedBugsCount, 2)
  assert.equal(bq.indicator1.effectivenessPercent, 66.7)
  assert.equal(bq.indicator1.avgBugsResolvedPerFix, null)
  assert.equal(bq.indicator1.fixRatioDisplay, 'NAD · Sin campo en ClickUp')
  assert.equal(bq.indicator1.interventionDisplay, 'NAD · Sin campo en ClickUp')
  assert.deepEqual(bq.indicator1.missingRecommendedFields, [
    'ID de Corrección',
    'N° de Intervención',
  ])

  // Indicador 2: EVIDENCIA VIVA de Complejidad real (Alta: 1, Media: 1, Baja: 1) + Dev leído + NAD en QA (jamás falso 0 días)
  assert.equal(bq.indicator2.status, 'PENDIENTE DATO ORIGEN')
  assert.equal(bq.indicator2.hasPilotComplexityData, true)
  assert.equal(bq.indicator2.bugsWithExplicitComplexityCount, 3)
  assert.equal(bq.indicator2.avgEndToEndDays, null)
  assert.equal(bq.indicator2.primaryTimeDisplay, 'NAD · Faltan fechas QA en ClickUp')
  assert.equal(bq.indicator2.avgDevBuildDays, 1.5) // (2 días + 1 día) / 2 bugs con fechas Dev
  const compByLevel = Object.fromEntries(
    bq.indicator2.complexityBreakdown.map((c) => [c.level, c])
  )
  assert.equal(compByLevel.Alta.count, 1)
  assert.equal(compByLevel.Media.count, 1)
  assert.equal(compByLevel.Baja.count, 1)

  // Indicador 3: Conteo auditado real + NAD en reiterativos y bloqueos
  assert.equal(bq.indicator3.status, 'PENDIENTE DATO ORIGEN')
  assert.equal(bq.indicator3.totalAuditedBugs, 3)
  assert.equal(bq.indicator3.bugsLinkedToStoryCount, 2)
  assert.equal(bq.indicator3.recurringBugsCount, null)
  assert.equal(bq.indicator3.totalBlockersCount, null)
  assert.equal(bq.indicator3.recurringDisplay, 'NAD · Sin campo en ClickUp')
  assert.equal(bq.indicator3.blockerDisplay, 'NAD · Sin campo en ClickUp')
})

test('Escenario 2: Clasifica correctamente EMPTY_IN_CLICKUP cuando la columna existe en el CSV pero viene vacía en los Bugs', () => {
  const csvWithEmptyQaCols = [
    '"Task ID","Task Name","Status","Task Type","Sprints","ID de Corrección (short text)","¿Bug repetitivo? (drop down)"',
    '"b-01","Login - Error al refrescar token","aprobado","Error","[Sprint 14]","",""',
  ].join('\n')

  const parsed = parseAndPruneCsv(csvWithEmptyQaCols, {
    squadId: 'squad-backend-core',
    fileName: 'backend_empty_qa_cols.csv',
  })

  const audit = parsed.qualityKpiFieldsAudit
  assert.equal(audit.emptyCount, 2)
  assert.equal(audit.missingCount, 4)
  assert.equal(
    audit.fieldsByKey.fixId.status,
    QUALITY_ORIGIN_FIELD_STATUS.EMPTY_IN_CLICKUP
  )
  assert.equal(audit.fieldsByKey.fixId.statusReasonLabel, 'Existe pero está vacía')
  assert.equal(audit.fieldsByKey.fixId.checklistBadge, '⚠ Columna vacía')
  assert.equal(
    audit.fieldsByKey.qaStartDate.status,
    QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP
  )
  assert.equal(audit.fieldsByKey.qaStartDate.statusReasonLabel, 'No existe en el CSV')
})

test('Escenario 3: CSV con las 6 columnas nuevas pobladas (usando alias flexibles sin tildes/sufijos) activa los 3 indicadores automáticamente', () => {
  // Verificar homologación flexible de variantes con acentos, signos y sufijos ClickUp
  assert.equal(matchBugQualityFieldDescriptor('PR Fix (short text)')?.key, 'fixId')
  assert.equal(matchBugQualityFieldDescriptor('Devoluciones QA (number)')?.key, 'interventionCount')
  assert.equal(matchBugQualityFieldDescriptor('QA Start Date (date)')?.key, 'qaStartDate')
  assert.equal(matchBugQualityFieldDescriptor('Fecha cierre bug QA')?.key, 'qaCloseDate')
  assert.equal(matchBugQualityFieldDescriptor('¿Bug reiterativo?')?.key, 'isRecurringBug')
  assert.equal(matchBugQualityFieldDescriptor('Bloqueante de salida (drop down)')?.key, 'releaseBlockerType')

  const enrichedCsv = [
    [
      'Task ID',
      'Task Name',
      'Assignee',
      'Start Date',
      'Fecha de Fin (DES) (date)',
      'Due Date',
      'Complejidad (drop down)',
      'Sprints',
      'Status',
      'Task Type',
      'Parent ID',
      'Parent Name',
      'id correccion (short text)',
      'N° de Intervención (drop down)',
      'Fecha inicio QA (date)',
      'Fecha fin de cierre del bug de QA (date)',
      '¿Bug repetitivo? (drop down)',
      'Impacto de bloqueo para salida (drop down)',
    ]
      .map((h) => `"${h}"`)
      .join(','),
    // Bug 1: Alta, resuelto con FIX-900 en 1ra intervención, Dev 2026-11-01 -> Fin QA 2026-11-04 (3 días), repetitivo Sí, Funcionalidad bloqueante
    '"9001","Pagos - Doble cobro en reintento","[Carlos Ruiz]","2026-11-01","2026-11-02","2026-12-31","Alta","[Sprint 15]","aprobado","Error","hu-50","HU-50 - Checkout","FIX-900","1ra","2026-11-02","2026-11-04","Sí","Funcionalidad bloqueante"',
    // Bug 2: Media, resuelto con el MISMO FIX-900 en 1ra intervención, Dev 2026-11-02 -> Fin QA 2026-11-04 (2 días), repetitivo No, No bloqueante
    '"9002","Pagos - Webhook duplicado en cola","[Carlos Ruiz]","2026-11-02","2026-11-03","2026-12-31","Media","[Sprint 15]","aprobado","Error","hu-50","HU-50 - Checkout","FIX-900","1","2026-11-03","2026-11-04","No","No bloqueante"',
    // Bug 3: Baja, resuelto con FIX-901 en 2da intervención (retrabajo), Dev 2026-11-05 -> Fin QA 2026-11-06 (1 día), repetitivo Sí, Regla de negocio bloqueante
    '"9003","KYC - Regla de validación de documento falla","[Luis Gómez]","2026-11-05","2026-11-05","2026-12-31","Baja","[Sprint 15]","listo para qa","Error","hu-60","HU-60 - Registro KYC","FIX-901","2da","2026-11-05","2026-11-06","Si","Regla de negocio bloqueante"',
    // Bug 4: Alta, abierto en 3ra+ intervención, repetitivo No, Flujo bloqueante
    '"9004","Transferencias - Flujo interrumpido en confirmación","[Luis Gómez]","2026-11-06","","2026-12-31","Alta","[Sprint 15]","en progreso","Error","hu-70","HU-70 - Transferencias","","3ra+","2026-11-07","","False","Flujo bloqueante"',
  ].join('\n')

  const parsed = parseAndPruneCsv(enrichedCsv, {
    squadId: 'squad-backend-core',
    squadName: 'Backend Core',
    fileName: 'backend_sprint15_enriched.csv',
  })

  // 1. Auditoría de campos 100% READY (0 pendientes)
  assert.equal(parsed.qualityKpiFieldsAudit.isAllReady, true)
  assert.equal(parsed.qualityKpiFieldsAudit.readyCount, 6)
  assert.equal(parsed.qualityKpiFieldsAudit.pendingCount, 0)
  assert.equal(parsed.qualityKpiFieldsAudit.recommendedClickUpFields.length, 0)

  const packet = runAllSprintKpis(parsed.prunedRows, {}, {
    squadId: 'squad-backend-core',
    squadName: 'Backend Core',
    ingestionAudit: parsed.ingestionAudit,
  })
  const bq = packet.coreKpis.bugQualityIndicators

  // 2. Indicador 1 ACTIVO: 3/4 resueltos (75%), 2 fixes únicos cerrando 3 bugs (ratio 1.5 bugs/fix, 1 fix múltiple), 1ra: 2 (50%) vs retrabajo: 2 (2da: 1, 3ra+: 1)
  assert.equal(bq.indicator1.status, 'ACTIVO')
  assert.equal(bq.indicator1.isFullyActive, true)
  assert.equal(bq.indicator1.resolvedBugsCount, 3)
  assert.equal(bq.indicator1.totalBugs, 4)
  assert.equal(bq.indicator1.effectivenessPercent, 75)
  assert.equal(bq.indicator1.uniqueFixesCount, 2)
  assert.equal(bq.indicator1.avgBugsResolvedPerFix, 1.5)
  assert.equal(bq.indicator1.multiBugFixesCount, 1)
  assert.equal(bq.indicator1.interventionBreakdown.first, 2)
  assert.equal(bq.indicator1.interventionBreakdown.second, 1)
  assert.equal(bq.indicator1.interventionBreakdown.thirdPlus, 1)
  assert.equal(bq.indicator1.interventionBreakdown.reworkTotal, 2)
  assert.equal(bq.indicator1.interventionBreakdown.firstPercent, 50)

  // 3. Indicador 2 ACTIVO: tiempos punta a punta reales (3d + 2d + 1d = promedio 2d) desglosados por Complejidad (ignorando Due Date 2026-12-31)
  assert.equal(bq.indicator2.status, 'ACTIVO')
  assert.equal(bq.indicator2.isFullyActive, true)
  assert.equal(bq.indicator2.hasQaResolutionDates, true)
  assert.equal(bq.indicator2.avgEndToEndDays, 2)
  assert.equal(bq.indicator2.medianEndToEndDays, 2)
  const tiers = Object.fromEntries(
    bq.indicator2.complexityBreakdown.map((t) => [t.level, t])
  )
  assert.equal(tiers.Alta.qaEndToEndAvgDays, 3)
  assert.equal(tiers.Media.qaEndToEndAvgDays, 2)
  assert.equal(tiers.Baja.qaEndToEndAvgDays, 1)

  // 4. Indicador 3 ACTIVO: 2 bugs reiterativos (50%) agrupados por HU y 3 bloqueantes (1 funcionalidad, 1 flujo, 1 regla de negocio, 1 no bloqueante)
  assert.equal(bq.indicator3.status, 'ACTIVO')
  assert.equal(bq.indicator3.isFullyActive, true)
  assert.equal(bq.indicator3.recurringBugsCount, 2)
  assert.equal(bq.indicator3.recurringPercent, 50)
  assert.equal(bq.indicator3.totalBlockersCount, 3)
  assert.equal(bq.indicator3.blockersPercent, 75)
  assert.deepEqual(bq.indicator3.blockerBreakdown, {
    funcionalidad: 1,
    flujo: 1,
    reglaNegocio: 1,
    noBloqueante: 1,
  })
  assert.equal(bq.indicator3.byUserStory.length, 3)
})
