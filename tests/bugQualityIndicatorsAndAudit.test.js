import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ORIGIN_FIELD_MISSING_LABEL,
  calculateDeveloperQaAttribution,
} from '../src/application/metrics/BugQualityDeepIndicatorsCalculator.js'
import { calculateKpi06DeveloperRhythmAndLoad } from '../src/application/metrics/CoreAgileMetricsCalculatorPart2.js'
import {
  CSV_EXPORT_PROFILE_MODES,
  QUALITY_ORIGIN_FIELD_STATUS,
  matchBugQualityFieldDescriptor,
} from '../src/domain/schema/bugQualityFieldsDictionary.js'
import { parseAndPruneCsv } from '../src/infrastructure/csv/CsvIngestionAdapter.js'
import { buildIngestionAuditFromRows } from '../src/infrastructure/csv/csvIngestionValidator.js'
import { runAllSprintKpis } from '../src/application/metrics/MetricsEngineOrchestrator.js'
import {
  buildDeveloperWorkloadSummary,
  computeDeveloperActiveProgress,
} from '../src/application/metrics/developerWorkload.js'
import {
  loadSprintParitySnapshotReadOnly,
  compareSprintsSplitParity,
} from '../src/utils/sprintParityComparator.js'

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

test('Hito #26.9-C · 1: CSVs sin las 6 columnas QA mantienen Paridad Positiva 100%, recomiendan los 6 campos reales de ClickUp y homologan Bugs Aprobados (100%) + En QA aparte', () => {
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

  assert.equal(parsedVisible.csvExportProfile.mode, CSV_EXPORT_PROFILE_MODES.VISIBLE_ONLY)
  assert.equal(
    parsedVisible.csvExportProfile.badgeText,
    `CSV: Solo columnas visibles (${visibleHeadersCount} columnas)`
  )
  assert.equal(parsedAll.csvExportProfile.mode, CSV_EXPORT_PROFILE_MODES.ALL_COLUMNS)
  assert.equal(
    parsedAll.csvExportProfile.badgeText,
    `CSV: Todas las columnas (${allHeadersCount} columnas)`
  )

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

  // Recomendación exacta de los 6 campos reales de ClickUp (cero campos legacy)
  const audit = parsedAll.qualityKpiFieldsAudit
  assert.equal(audit.missingCount, 6)
  assert.equal(audit.readyCount, 0)
  assert.deepEqual(
    audit.recommendedClickUpFields.map((f) => f.recommendedClickUpName),
    [
      'Fecha Inicio QA',
      'Fecha Fin QA',
      'Reincidencia Bug QA',
      'Impacto QA',
      'Version',
      'Plataforma',
    ]
  )

  const packet = runAllSprintKpis(parsedAll.prunedRows, {}, {
    squadId: 'squad-backend-core',
    squadName: 'Backend Core',
    ingestionAudit: parsedAll.ingestionAudit,
  })
  const bq = packet.coreKpis.bugQualityIndicators

  // Indicador 1: titular homologado 1:1 con KPI 07 y Resumen Ejecutivo -> 1 Aprobado / 3 total (33.3%) + 1 en QA
  assert.equal(bq.indicator1.status, 'PENDIENTE DATO ORIGEN')
  assert.equal(bq.indicator1.totalBugs, 3)
  assert.equal(bq.indicator1.bugsApprovedCount, 1)
  assert.equal(bq.indicator1.bugsInQaCount, 1)
  assert.equal(bq.indicator1.effectivenessPercent, 33.3)
  assert.equal(bq.indicator1.inQaBadgeText, '+ 1 en QA')
  assert.equal(bq.indicator1.reincidenceStatusDisplay, ORIGIN_FIELD_MISSING_LABEL)
  assert.equal(bq.indicator1.reincidenceStatsDisplay, ORIGIN_FIELD_MISSING_LABEL)

  // Indicador 2 e Indicador 3 marcan Falta campo en origen únicamente cuando las columnas no existen
  assert.equal(bq.indicator2.primaryTimeDisplay, ORIGIN_FIELD_MISSING_LABEL)
  assert.equal(bq.indicator3.recurringDisplay, ORIGIN_FIELD_MISSING_LABEL)
  assert.equal(bq.indicator3.blockerDisplay, ORIGIN_FIELD_MISSING_LABEL)
})

test('Hito #26.9-C · 2: Columnas QA existentes en cabeceras CSV quedan ACTIVAS (6/6 READY) aunque sus celdas vengan en blanco y celda vacía en Reincidencia Bug QA equivale a 0', () => {
  const csvWithBlankQaColumns = [
    '"Task ID","Task Name","Status","Task Type","Sprints","Fecha Inicio QA (date)","Fecha Fin QA (date)","Reincidencia Bug QA (number)","Impacto QA (drop down)","Version (short text)","Plataforma (drop down)"',
    '"b-01","Login - Error al refrescar token","aprobado","Error","[Sprint 14]","","","","","",""',
    '"b-02","Login - Error en validación OTP","listo para qa","Error","[Sprint 14]","","","","","",""',
  ].join('\n')

  const parsed = parseAndPruneCsv(csvWithBlankQaColumns, {
    squadId: 'squad-backend-core',
    fileName: 'backend_blank_qa_cols.csv',
  })

  const audit = parsed.qualityKpiFieldsAudit
  assert.equal(audit.isAllReady, true)
  assert.equal(audit.readyCount, 6)
  assert.equal(audit.emptyCount, 0)
  assert.equal(audit.missingCount, 0)
  assert.equal(audit.pendingCount, 0)
  for (const key of [
    'qaStartDate',
    'qaEndDate',
    'qaReincidenceCount',
    'qaImpact',
    'releaseVersion',
    'platform',
  ]) {
    assert.equal(audit.fieldsByKey[key].status, QUALITY_ORIGIN_FIELD_STATUS.READY)
  }

  const packet = runAllSprintKpis(parsed.prunedRows, {}, {
    squadId: 'squad-backend-core',
    ingestionAudit: parsed.ingestionAudit,
  })
  const bq = packet.coreKpis.bugQualityIndicators

  // Cero carteles de "Falta campo en origen" cuando las 6 columnas existen en el CSV
  assert.equal(bq.indicator1.isFullyActive, true)
  assert.equal(bq.indicator2.isFullyActive, true)
  assert.equal(bq.indicator3.isFullyActive, true)
  assert.notEqual(bq.indicator1.reincidenceStatusDisplay, ORIGIN_FIELD_MISSING_LABEL)
  assert.notEqual(bq.indicator2.primaryTimeDisplay, ORIGIN_FIELD_MISSING_LABEL)
  assert.notEqual(bq.indicator3.recurringDisplay, ORIGIN_FIELD_MISSING_LABEL)
  assert.notEqual(bq.indicator3.blockerDisplay, ORIGIN_FIELD_MISSING_LABEL)

  // Celda vacía en Reincidencia Bug QA = 0 (2 bugs limpios a la primera, 0 reabiertos, promedio 0, máx 0)
  assert.equal(bq.indicator1.bugsApprovedCount, 1)
  assert.equal(bq.indicator1.bugsInQaCount, 1)
  assert.equal(bq.indicator1.zeroReincidenceBugsCount, 2)
  assert.equal(bq.indicator1.firstPassBugsCount, 2)
  assert.equal(bq.indicator1.reopenedBugsCount, 0)
  assert.equal(bq.indicator1.avgReincidenceCount, 0)
  assert.equal(bq.indicator1.maxReincidenceCount, 0)
  assert.equal(bq.indicator3.recurringBugsCount, 0)
  assert.deepEqual(bq.indicator3.blockerBreakdown, {
    funcionalidad: 0,
    flujo: 0,
    reglaNegocio: 0,
    noBloqueante: 0,
  })
})

test('Hito #26.9-C · 3: CSV con los 6 campos reales de ClickUp poblados alimenta Efectividad/Ciclos QA, Saneamiento e Impacto QA (Funcionalidad, Flujo, Regla de Negocio)', () => {
  assert.equal(matchBugQualityFieldDescriptor('Fecha Inicio QA (date)')?.key, 'qaStartDate')
  assert.equal(matchBugQualityFieldDescriptor('Inicio QA')?.key, 'qaStartDate')
  assert.equal(matchBugQualityFieldDescriptor('Fecha Fin QA (date)')?.key, 'qaEndDate')
  assert.equal(matchBugQualityFieldDescriptor('Fin QA')?.key, 'qaEndDate')
  assert.equal(matchBugQualityFieldDescriptor('Reincidencia Bug QA (number)')?.key, 'qaReincidenceCount')
  assert.equal(matchBugQualityFieldDescriptor('Reincidencia QA')?.key, 'qaReincidenceCount')
  assert.equal(matchBugQualityFieldDescriptor('Impacto QA (drop down)')?.key, 'qaImpact')
  assert.equal(matchBugQualityFieldDescriptor('Versión (short text)')?.key, 'releaseVersion')
  assert.equal(matchBugQualityFieldDescriptor('Plataforma (drop down)')?.key, 'platform')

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
      'Fecha de Inicio QA (date)',
      'Fecha de Fin QA (date)',
      'Reincidencia Bug QA (number)',
      'Impacto QA (drop down)',
      'Versión (short text)',
      'Plataforma (drop down)',
    ]
      .map((h) => `"${h}"`)
      .join(','),
    // Bug 1: aprobado, reincidencia vacía (= 0 limpio), 3d punta a punta, Funcionalidad
    '"9001","Pagos - Doble cobro en reintento","[Carlos Ruiz]","2026-11-01","2026-11-02","2026-12-31","Alta","[Sprint 15]","aprobado","Error","hu-50","HU-50 - Checkout","2026-11-02","2026-11-04","","Funcionalidad","v2.4.0","Android"',
    // Bug 2: aprobado, reincidencia 1 (<=1 limpio), 2d punta a punta, sin impacto bloqueante
    '"9002","Pagos - Webhook duplicado en cola","[Carlos Ruiz]","2026-11-02","2026-11-03","2026-12-31","Media","[Sprint 15]","aprobado","Error","hu-50","HU-50 - Checkout","2026-11-03","2026-11-04","1","Ninguno","v2.4.0","iOS"',
    // Bug 3: listo para qa (+1 en QA), reincidencia 2 (reabierto), 1d punta a punta, Regla de negocio
    '"9003","KYC - Regla de validación falla","[Luis Gómez]","2026-11-05","2026-11-05","2026-12-31","Baja","[Sprint 15]","listo para qa","Error","hu-60","HU-60 - Registro KYC","2026-11-05","2026-11-06","2","Regla de negocio","v2.4.1","Android"',
    // Bug 4: en progreso, reincidencia 3 (reabierto), Flujo
    '"9004","Transferencias - Flujo interrumpido","[Luis Gómez]","2026-11-06","","2026-12-31","Alta","[Sprint 15]","en progreso","Error","hu-70","HU-70 - Transferencias","2026-11-07","","3","FLUJO","v2.4.1","iOS"',
  ].join('\n')

  const parsed = parseAndPruneCsv(enrichedCsv, {
    squadId: 'squad-mobile',
    squadName: 'App Mobile',
    fileName: 'mobile_sprint15_enriched.csv',
  })

  assert.equal(parsed.qualityKpiFieldsAudit.isAllReady, true)
  assert.equal(parsed.qualityKpiFieldsAudit.readyCount, 6)

  const packet = runAllSprintKpis(parsed.prunedRows, {}, {
    squadId: 'squad-mobile',
    squadName: 'App Mobile',
    ingestionAudit: parsed.ingestionAudit,
  })
  const bq = packet.coreKpis.bugQualityIndicators

  // Indicador 1: 2 aprobados / 4 total (50%) + 1 en QA; reincidencias [0, 1, 2, 3] -> 2 limpios (50%), 2 reabiertos (50%), prom 1.5, máx 3
  assert.equal(bq.indicator1.status, 'ACTIVO')
  assert.equal(bq.indicator1.bugsApprovedCount, 2)
  assert.equal(bq.indicator1.bugsInQaCount, 1)
  assert.equal(bq.indicator1.totalBugs, 4)
  assert.equal(bq.indicator1.effectivenessPercent, 50)
  assert.equal(bq.indicator1.inQaBadgeText, '+ 1 en QA')
  assert.equal(bq.indicator1.firstPassBugsCount, 2)
  assert.equal(bq.indicator1.zeroReincidenceBugsCount, 1)
  assert.equal(bq.indicator1.reopenedBugsCount, 2)
  assert.equal(bq.indicator1.avgReincidenceCount, 1.5)
  assert.equal(bq.indicator1.maxReincidenceCount, 3)

  // Indicador 2: tiempos reales desde Fecha Inicio QA / Fecha Fin QA
  assert.equal(bq.indicator2.status, 'ACTIVO')
  assert.equal(bq.indicator2.avgEndToEndDays, 2)
  assert.equal(bq.indicator2.medianEndToEndDays, 2)

  // Indicador 3: 2 reabiertos (>= 2) + desglose directo de Impacto QA (Funcionalidad: 1, Flujo: 1, Regla de Negocio: 1)
  assert.equal(bq.indicator3.status, 'ACTIVO')
  assert.equal(bq.indicator3.recurringBugsCount, 2)
  assert.equal(bq.indicator3.recurringPercent, 50)
  assert.equal(bq.indicator3.totalBlockersCount, 3)
  assert.deepEqual(bq.indicator3.blockerBreakdown, {
    funcionalidad: 1,
    flujo: 1,
    reglaNegocio: 1,
    noBloqueante: 1,
  })
})

test('Hito #26.9-C · 4: Validador Pre-Ingesta sustituye Tags con Version/Plataforma sin warning amarillo y Avance Activo por Desarrollador calcula 745 / 11 = 67.7%', () => {
  const csvWithoutTagsWithVersionAndPlatform = [
    '"Task ID","Task Name","Assignee","Status","Task Type","Sprints","Start Date","Fecha de Fin (DES) (date)","Complejidad (drop down)","Version (short text)","Plataforma (drop down)"',
    '"t-01","HU-01 - Login biométrico","[Ana Torres]","aprobado","Historia de usua","[Sprint 18]","2026-11-01","2026-11-04","Media","v3.1.0","Android"',
    '"t-02","Bug - Crash al iniciar cámara","[Ana Torres]","aprobado","Error","[Sprint 18]","2026-11-02","2026-11-03","Alta","v3.1.0","iOS"',
  ].join('\n')

  const parsed = parseAndPruneCsv(csvWithoutTagsWithVersionAndPlatform, {
    squadId: 'squad-mobile',
    squadName: 'App Mobile',
    fileName: 'mobile_sprint18_visibles.csv',
  })

  // Validar contra un sprint previo que sí tenía tags: cero alertas amarillas ni regresiones por ausencia de tags
  const auditWithPrev = buildIngestionAuditFromRows(parsed.prunedRows, {
    rawColumns: parsed.ingestionAudit.detectedHeaders,
    previousRows: [
      {
        'Task ID': 'prev-1',
        'Task Name': 'HU previa',
        Status: 'aprobado',
        'Task Type': 'Historia de Usuario',
        Sprints: 'Sprint 17',
        tags: ['v3.0.0', 'android'],
        appVersions: ['v3.0.0'],
        versionLabel: 'v3.0.0',
        Complejidad: 'Media',
      },
    ],
  })

  const missingColKeys = auditWithPrev.missingOrEmptyColumns.map((c) => c.key)
  assert.equal(missingColKeys.includes('tags'), false)
  assert.equal(
    auditWithPrev.previousComparison.regressionAlerts.some((msg) =>
      msg.toLowerCase().includes('tags')
    ),
    false
  )
  assert.deepEqual(auditWithPrev.extractedTagsSummary.versions, ['v3.1.0'])
  assert.deepEqual(auditWithPrev.extractedTagsSummary.platforms, ['Android', 'iOS'])

  // Avance Activo por Desarrollador: 13 tareas totales = 11 activas (suma = 745) + 1 Pausado + 1 Bloqueado -> 745 / 11 = 67.7% (no 57.3%)
  // 4*100 (400) + 3*90 (270) + 1*50 (50) + 1*25 (25) + 2*0 (0) = 745 puntos en 11 tareas activas
  const devRows = [
    ...Array.from({ length: 4 }, (_, i) => ({
      'Task ID': `ap-${i}`,
      'Task Name': `Tarea aprobada ${i}`,
      Assignee: 'Carlos Ruiz',
      Status: 'aprobado',
      'Task Type': 'Tarea Técnica',
    })),
    ...Array.from({ length: 3 }, (_, i) => ({
      'Task ID': `qa-${i}`,
      'Task Name': `Tarea QA ${i}`,
      Assignee: 'Carlos Ruiz',
      Status: 'listo para qa',
      'Task Type': 'Tarea Técnica',
    })),
    {
      'Task ID': 'rv-1',
      'Task Name': 'Tarea en revisión',
      Assignee: 'Carlos Ruiz',
      Status: 'en revision',
      'Task Type': 'Tarea Técnica',
    },
    {
      'Task ID': 'pg-1',
      'Task Name': 'Tarea en progreso',
      Assignee: 'Carlos Ruiz',
      Status: 'en progreso',
      'Task Type': 'Tarea Técnica',
    },
    ...Array.from({ length: 2 }, (_, i) => ({
      'Task ID': `ph-${i}`,
      'Task Name': `Tarea por hacer ${i}`,
      Assignee: 'Carlos Ruiz',
      Status: 'por hacer',
      'Task Type': 'Tarea Técnica',
    })),
    {
      'Task ID': 'pa-1',
      'Task Name': 'Tarea en pausa',
      Assignee: 'Carlos Ruiz',
      Status: 'pausado',
      'Task Type': 'Tarea Técnica',
    },
    {
      'Task ID': 'bl-1',
      'Task Name': 'Tarea bloqueada',
      Assignee: 'Carlos Ruiz',
      Status: 'bloqueado',
      'Task Type': 'Tarea Técnica',
    },
  ]

  const activeProg = computeDeveloperActiveProgress(devRows)
  const execWorkload = buildDeveloperWorkloadSummary(devRows)

  assert.equal(activeProg.totalDeliverablesCount, 13)
  assert.equal(activeProg.activeDeliverablesCount, 11)
  assert.equal(activeProg.operationalBrakeCount, 2)
  assert.equal(activeProg.pausedCount, 1)
  assert.equal(activeProg.blockedCount, 1)
  assert.equal(activeProg.activePointsSum, 745)
  assert.equal(activeProg.activeProgressPct, 67.7)
  assert.equal(execWorkload.developers[0].progressPct, 67.7)
  assert.equal(calculateDeveloperQaAttribution(parsed.prunedRows).hasQaColumns, false)
})

test('Hito QA + Devs · 5: Detección estricta de columnas QA (hasQaColumns), desglose de Pendientes/Rechazados/Reincidencia y atribución QA aditiva por desarrollador', () => {
  const { allColumnsCsv } = buildBackendPilotCsvPairWithoutQaFields()
  const parsedNoQa = parseAndPruneCsv(allColumnsCsv, {
    squadId: 'squad-backend-core',
    squadName: 'Backend Core',
    fileName: 'backend_no_qa.csv',
  })

  const noQaPack = runAllSprintKpis(parsedNoQa.prunedRows, {}, {
    squadId: 'squad-backend-core',
    ingestionAudit: parsedNoQa.ingestionAudit,
  })
  assert.equal(noQaPack.coreKpis.bugQualityIndicators.hasQaColumns, false)
  assert.equal(noQaPack.coreKpis.bugQualityIndicators.indicator1.hasQaColumns, false)
  assert.equal(noQaPack.coreKpis.bugQualityIndicators.indicator2.hasQaColumns, false)
  assert.equal(noQaPack.coreKpis.bugQualityIndicators.indicator3.hasQaColumns, false)
  assert.equal(noQaPack.coreKpis.kpi06.hasQaColumns, false)

  const saerCsv = [
    [
      'Task ID',
      'Task Name',
      'Assignee',
      'Start Date',
      'Fecha de Fin (DES) (date)',
      'Complejidad (drop down)',
      'Aprobador MR (users)',
      'Sprints',
      'Status',
      'Task Type',
      'Fecha Inicio QA (date)',
      'Fecha Fin QA (date)',
      'Reincidencia Bug QA (number)',
      'Impacto QA (drop down)',
    ]
      .map((h) => `"${h}"`)
      .join(','),
    '"s-1","Bug 1 - Aprobado 1ra vez","[Carlos Ruiz, Ana Torres]","2026-11-01","2026-11-03","Alta","[Ana Torres]","[Sprint 20]","aprobado","Error","2026-11-03","2026-11-04","0","Funcionalidad"',
    '"s-2","Bug 2 - Aprobado con retrabajo","[Carlos Ruiz]","2026-11-02","2026-11-06","Media","","[Sprint 20]","aprobado","Error","2026-11-06","2026-11-09","2","Flujo"',
    '"s-3","Bug 3 - Rechazado crítico","[Luis Gómez]","2026-11-05","2026-11-06","Baja","","[Sprint 20]","rechazado","Error","2026-11-06","2026-11-08","3",""',
    '"s-4","Bug 4 - Pendiente sin estimar","[Luis Gómez]","","","","","[Sprint 20]","en progreso","Error","","","","Regla de negocio"',
    '"s-5","HU sin muestra de cierre Dev","[Marta Díaz]","2026-11-08","","Alta","","[Sprint 20]","en progreso","Historia de usua","","","",""',
  ].join('\n')

  const parsedSaer = parseAndPruneCsv(saerCsv, {
    squadId: 'squad-saer',
    squadName: 'SAER',
    fileName: 'saer_sprint20.csv',
  })
  const kpi06 = calculateKpi06DeveloperRhythmAndLoad(parsedSaer.prunedRows, {
    ingestionAudit: parsedSaer.ingestionAudit,
  })
  const saerPack = runAllSprintKpis(parsedSaer.prunedRows, {}, {
    squadId: 'squad-saer',
    ingestionAudit: parsedSaer.ingestionAudit,
  })
  const bq = saerPack.coreKpis.bugQualityIndicators

  assert.equal(bq.hasQaColumns, true)
  assert.equal(bq.indicator1.hasQaColumns, true)
  assert.equal(bq.indicator2.hasQaColumns, true)
  assert.equal(bq.indicator3.hasQaColumns, true)
  assert.equal(kpi06.hasQaColumns, true)

  assert.equal(bq.indicator1.approvedFirstTimeCount, 1)
  assert.equal(bq.indicator1.approvedReworkCount, 1)
  assert.equal(bq.indicator1.bugsInQaCount, 0)
  assert.equal(bq.indicator1.pendingBugsCount, 1)
  assert.equal(bq.indicator1.rejectedBugsCount, 1)
  assert.equal(bq.indicator1.resolvedBugsCount, 2)
  assert.equal(bq.indicator1.resolvedPercent, 50)
  assert.equal(bq.indicator1.firstTimeEffectivenessPercent, 25)

  const altaTier = bq.indicator2.complexityBreakdown.find((t) => t.level === 'Alta')
  assert.equal(altaTier.devAvgDays, 2)
  assert.equal(altaTier.qaCycleAvgDays, 1)
  assert.equal(bq.indicator2.unestimatedBugsCount, 1)

  assert.equal(bq.indicator3.cleanLe1BugsCount, 2)
  assert.equal(bq.indicator3.reopened2BugsCount, 1)
  assert.equal(bq.indicator3.critical3PlusBugsCount, 1)
  assert.equal(bq.indicator3.unclassifiedImpactCount, 1)
  assert.equal(bq.indicator3.rejectedBugsCount, 1)

  const carlos = kpi06.developers.find((d) => d.key === 'carlos ruiz')
  const luis = kpi06.developers.find((d) => d.key === 'luis gomez')
  const marta = kpi06.developers.find((d) => d.key === 'marta diaz')

  assert.equal(carlos.totalAssignedCount, 2)
  assert.equal(carlos.progressPercent, 100)
  assert.equal(carlos.reopenedCount, 1)
  assert.equal(carlos.rejectedCount, 0)
  assert.equal(carlos.avgDevCycleDays, 3)
  assert.equal(carlos.avgQaCycleDays, 2)

  assert.equal(luis.totalAssignedCount, 2)
  assert.equal(luis.reopenedCount, 1)
  assert.equal(luis.rejectedCount, 1)
  assert.equal(luis.avgDevCycleDays, 1)
  assert.equal(luis.avgQaCycleDays, 2)

  assert.equal(marta.totalAssignedCount, 1)
  assert.equal(marta.reopenedCount, 0)
  assert.equal(marta.rejectedCount, 0)
  assert.equal(marta.avgDevCycleDays, null)
  assert.equal(marta.avgQaCycleDays, null)
})
