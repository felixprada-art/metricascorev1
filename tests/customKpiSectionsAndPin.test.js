import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'

import {
  AGGREGATION_TYPES,
  ALL_SELECTABLE_CHART_TYPES,
  CHART_TYPES,
  FILTER_OPERATORS,
  KPI_ADMIN_DELETE_PIN,
  KPI_DASHBOARD_SECTION_KEYS,
  UNIT_TYPES,
  createCustomMetricRecipe,
} from '../src/domain/recipes/CustomMetricRecipe.js'
import { executeCustomMetricRecipe } from '../src/application/dynamic-builder/DynamicMetricPipeline.js'
import {
  CLICKUP_CSV_SCHEMA_MODES,
  FIELD_ORIGIN_STATUS,
  NATIVE_DASHBOARD_KPIS_CATALOG,
  OFFICIAL_ALL_RAW_COLUMNS,
  OFFICIAL_VISIBLE_RAW_COLUMNS,
  STUDIO_CSV_FIELDS_CATALOG,
  STUDIO_DEMO_ROWS,
  buildDemoRowsForStudio,
  formatSpanishFieldLabel,
  getStudioFieldsBySchemaMode,
  inspectFieldOriginStatus,
} from '../src/application/dynamic-builder/kpiStudioCatalogAndDemo.js'
import { parseAndPruneCsv } from '../src/infrastructure/csv/CsvIngestionAdapter.js'
import { useDynamicMetricsStore } from '../src/state/useDynamicMetricsStore.js'
import {
  loadSprintParitySnapshotReadOnly,
  compareSprintsSplitParity,
} from '../src/utils/sprintParityComparator.js'

/**
 * Construye un par equivalente de CSVs de ClickUp ("Solo columnas visibles" vs
 * "Todas las columnas") con tareas e incidencias reales para verificar paridad 1:1.
 */
function buildDualExportCsvPair({ includeCustomQaBlockerColumn = false } = {}) {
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

  if (includeCustomQaBlockerColumn) {
    visibleHeaders.push('Impacto de bloqueo para salida')
  }

  const extraSystemHeaders = [
    'tags',
    'Date Created',
    'Date Updated',
    'Date Closed',
    'Created By',
    'Space',
    'Folder',
    'List',
    'Status Type',
  ]

  const allHeaders = [...visibleHeaders, ...extraSystemHeaders]

  const rows = [
    {
      'Task ID': '86k101',
      'Task Name': 'HU-201 - Liquidación de transferencias interbancarias',
      Assignee: '[Carlos Ruiz]',
      'Start Date': '2026-11-02',
      'Fecha de Fin (DES) (date)': '2026-11-06',
      'Due Date': '2026-11-12',
      'Complejidad (drop down)': 'Alta',
      'Aprobador MR (users)': '[Ana Torres]',
      Priority: 'High',
      Sprints: '[Sprint 14 (02/11 - 13/11)]',
      Status: 'aprobado',
      'Task Type': 'Historia de usua',
      'Parent ID': '',
      'Parent Name': 'Módulo Transferencias',
      'Impacto de bloqueo para salida': 'No bloqueante',
      tags: '[pagos, core]',
      'Date Created': '2026-11-01',
      'Date Updated': '2026-11-06',
      'Date Closed': '2026-11-06',
      'Created By': 'PM Core',
      Space: 'EPIC',
      Folder: 'Backend',
      List: 'Sprint 14',
      'Status Type': 'closed',
    },
    {
      'Task ID': '86k102',
      'Task Name': 'Bug - Error de redondeo en comisión ACH',
      Assignee: '[María Gómez]',
      'Start Date': '2026-11-03',
      'Fecha de Fin (DES) (date)': '2026-11-05',
      'Due Date': '2026-11-10',
      'Complejidad (drop down)': 'Media',
      'Aprobador MR (users)': '[Ana Torres]',
      Priority: 'Urgent',
      Sprints: '[Sprint 14 (02/11 - 13/11)]',
      Status: 'listo para qa',
      'Task Type': 'Error / Bug',
      'Parent ID': '86k101',
      'Parent Name': 'HU-201 - Liquidación de transferencias interbancarias',
      'Impacto de bloqueo para salida': 'Regla de negocio bloqueante',
      tags: '[bug-qa, ach]',
      'Date Created': '2026-11-03',
      'Date Updated': '2026-11-05',
      'Date Closed': '',
      'Created By': 'QA Team',
      Space: 'EPIC',
      Folder: 'Backend',
      List: 'Sprint 14',
      'Status Type': 'custom',
    },
    {
      'Task ID': '86k103',
      'Task Name': 'Bug - Timeout al validar cuenta destino',
      Assignee: '[Carlos Ruiz]',
      'Start Date': '2026-11-04',
      'Fecha de Fin (DES) (date)': '',
      'Due Date': '2026-11-11',
      'Complejidad (drop down)': 'Alta',
      'Aprobador MR (users)': '',
      Priority: 'High',
      Sprints: '[Sprint 14 (02/11 - 13/11)]',
      Status: 'en progreso',
      'Task Type': 'Bug',
      'Parent ID': '86k101',
      'Parent Name': 'HU-201 - Liquidación de transferencias interbancarias',
      'Impacto de bloqueo para salida': 'Flujo bloqueante',
      tags: '[bug-qa]',
      'Date Created': '2026-11-04',
      'Date Updated': '2026-11-06',
      'Date Closed': '',
      'Created By': 'QA Team',
      Space: 'EPIC',
      Folder: 'Backend',
      List: 'Sprint 14',
      'Status Type': 'open',
    },
  ]

  const escapeCsv = (val) => {
    const str = String(val ?? '')
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`
    }
    return str
  }

  const toCsvString = (headers) => {
    const headLine = headers.map(escapeCsv).join(',')
    const bodyLines = rows.map((r) => headers.map((h) => escapeCsv(r[h] ?? '')).join(','))
    return [headLine, ...bodyLines].join('\n')
  }

  return {
    visibleCsv: toCsvString(visibleHeaders),
    allColumnsCsv: toCsvString(allHeaders),
  }
}

test('Escenario 1: Creación de KPIs en las 4 secciones del Dashboard con paridad exacta entre Solo Visibles y Todas las Columnas', () => {
  const { visibleCsv, allColumnsCsv } = buildDualExportCsvPair()

  const parsedVisible = parseAndPruneCsv(visibleCsv, {
    squadId: 'backend-core',
    squadName: 'Backend Core',
    sprintName: 'Sprint 14 (02/11 - 13/11)',
  })
  const parsedAll = parseAndPruneCsv(allColumnsCsv, {
    squadId: 'backend-core',
    squadName: 'Backend Core',
    sprintName: 'Sprint 14 (02/11 - 13/11)',
  })

  // Verificar que la paridad matemática base sigue 100% intacta
  const snapVisible = loadSprintParitySnapshotReadOnly(
    {
      id: 'sp-14-vis',
      name: 'Sprint 14 (02/11 - 13/11)',
      productId: 'backend-core',
      csvExportType: parsedVisible.ingestionAudit.exportType,
      csvColumnCount: parsedVisible.ingestionAudit.rawColumnCount,
      ingestionAuditSummary: parsedVisible.ingestionAudit,
    },
    {
      portfolioName: 'Backend Core',
      productId: 'backend-core',
      fallbackRows: parsedVisible.prunedRows,
      fallbackAudit: parsedVisible.ingestionAudit,
    }
  )
  const snapAll = loadSprintParitySnapshotReadOnly(
    {
      id: 'sp-14-all',
      name: 'Sprint 14 (02/11 - 13/11)',
      productId: 'backend-core',
      csvExportType: parsedAll.ingestionAudit.exportType,
      csvColumnCount: parsedAll.ingestionAudit.rawColumnCount,
      ingestionAuditSummary: parsedAll.ingestionAudit,
    },
    {
      portfolioName: 'Backend Core',
      productId: 'backend-core',
      fallbackRows: parsedAll.prunedRows,
      fallbackAudit: parsedAll.ingestionAudit,
    }
  )
  const parityCheck = compareSprintsSplitParity(snapVisible, snapAll)
  assert.equal(parityCheck.verdictSummary.isParityOk, true)

  // Crear 4 recetas asignadas a Sección 1, 2, 3 y 4
  const recipeSec1 = createCustomMetricRecipe({
    name: 'Participación por Estado Ejecutivo',
    description: 'Porcentaje de entregables en cada estado del Sprint',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_1,
    dimensionField: 'Status',
    aggregationType: AGGREGATION_TYPES.PERCENTAGE,
    unitType: UNIT_TYPES.PERCENTAGE,
    preferredChartType: CHART_TYPES.DOUGHNUT,
    isPinnedGlobal: true,
  })

  const recipeSec2Bugs = createCustomMetricRecipe({
    name: 'Bugs por Complejidad y Estado',
    description: 'Cruce de incidencias reportadas según nivel de dificultad y avance',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_2,
    dimensionField: 'Complejidad (drop down)',
    secondaryDimensionField: 'Status',
    aggregationType: AGGREGATION_TYPES.COUNT,
    preferredChartType: CHART_TYPES.BAR,
    filterCriteria: [
      {
        field: 'Task Type',
        operator: FILTER_OPERATORS.EQUALS,
        value: 'Bug / Error',
      },
    ],
    isPinnedGlobal: true,
  })

  const recipeSec3LeadTime = createCustomMetricRecipe({
    name: 'Días de Construcción por Tipo',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_3,
    dimensionField: 'Task Type',
    aggregationType: AGGREGATION_TYPES.AVERAGE,
    metricTargetField: 'Start Date',
    startDateField: 'Start Date',
    endDateField: 'Fecha de Fin (DES) (date)',
    unitType: UNIT_TYPES.DAYS,
    preferredChartType: CHART_TYPES.AREA,
    isPinnedGlobal: true,
  })

  const recipeSec4Devs = createCustomMetricRecipe({
    name: 'Bugs Atendidos por Responsable',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_4,
    dimensionField: 'Assignee',
    aggregationType: AGGREGATION_TYPES.COUNT,
    preferredChartType: CHART_TYPES.BAR,
    filterCriteria: [
      {
        field: 'Task Type',
        operator: FILTER_OPERATORS.EQUALS,
        value: 'Bug / Error',
      },
    ],
    isPinnedGlobal: true,
  })

  for (const recipe of [recipeSec1, recipeSec2Bugs, recipeSec3LeadTime, recipeSec4Devs]) {
    const resVis = executeCustomMetricRecipe(parsedVisible.prunedRows, recipe)
    const resAll = executeCustomMetricRecipe(parsedAll.prunedRows, recipe)

    assert.equal(resVis.targetSection, recipe.targetSection)
    assert.equal(resVis.isEvaluated, true)
    assert.equal(resVis.summaryValue, resAll.summaryValue)
    assert.equal(resVis.matchedCount, resAll.matchedCount)
    assert.deepEqual(resVis.chartSeries.labels, resAll.chartSeries.labels)
    assert.deepEqual(resVis.chartSeries.datasets[0].data, resAll.chartSeries.datasets[0].data)
  }

  // Verificar conteo exacto de los 2 Bugs en Sección 2
  const bugsResult = executeCustomMetricRecipe(parsedVisible.prunedRows, recipeSec2Bugs)
  assert.equal(bugsResult.matchedCount, 2)
  assert.equal(bugsResult.summaryValue, 2)
  assert.equal(bugsResult.targetSection, 'section_2')
})

test('Escenario 2: Detección limpia de "Falta campo en origen" cuando una columna personalizada no existe aún en el CSV', () => {
  const withoutCol = parseAndPruneCsv(
    buildDualExportCsvPair({ includeCustomQaBlockerColumn: false }).visibleCsv,
    { squadId: 'backend-core', squadName: 'Backend Core' }
  )
  const withCol = parseAndPruneCsv(
    buildDualExportCsvPair({ includeCustomQaBlockerColumn: true }).visibleCsv,
    { squadId: 'backend-core', squadName: 'Backend Core' }
  )

  const blockerKpiRecipe = createCustomMetricRecipe({
    name: 'Bugs por Impacto de Bloqueo QA',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_2,
    dimensionField: 'Impacto de bloqueo para salida',
    aggregationType: AGGREGATION_TYPES.COUNT,
    preferredChartType: CHART_TYPES.DOUGHNUT,
    filterCriteria: [
      { field: 'Task Type', operator: FILTER_OPERATORS.EQUALS, value: 'Bug / Error' },
    ],
    isPinnedGlobal: true,
  })

  const evalMissing = executeCustomMetricRecipe(withoutCol.prunedRows, blockerKpiRecipe)
  assert.equal(evalMissing.isEvaluated, false)
  assert.match(evalMissing.missingReason, /Impacto de bloqueo para salida/)

  const evalPresent = executeCustomMetricRecipe(withCol.prunedRows, blockerKpiRecipe)
  assert.equal(evalPresent.isEvaluated, true)
  assert.equal(evalPresent.matchedCount, 2)
  assert.deepEqual(
    evalPresent.chartSeries.labels.sort(),
    ['Flujo bloqueante', 'Regla de negocio bloqueante'].sort()
  )
})

test('Escenario 3: Inventario reactivo, cambio de sección y borrado protegido por clave PIN 123456', async () => {
  globalThis.localStorage = {
    _data: new Map(),
    getItem(k) {
      return this._data.has(k) ? this._data.get(k) : null
    },
    setItem(k, v) {
      this._data.set(k, String(v))
    },
    removeItem(k) {
      this._data.delete(k)
    },
    key(i) {
      return Array.from(this._data.keys())[i] ?? null
    },
    get length() {
      return this._data.size
    },
  }

  setActivePinia(createPinia())
  const metricsStore = useDynamicMetricsStore()

  const { visibleCsv } = buildDualExportCsvPair()
  const parsed = parseAndPruneCsv(visibleCsv, {
    squadId: 'backend-core',
    squadName: 'Backend Core',
  })

  const saved = await metricsStore.saveAndEvaluateCustomRecipe(
    {
      name: 'KPI Bugs Críticos Sección 2',
      description: 'Monitoreo de bugs en curso',
      targetSection: 'section_2',
      dimensionField: 'Status',
      aggregationType: 'count',
      preferredChartType: 'bar',
      filterCriteria: [{ field: 'Task Type', operator: 'equals', value: 'Bug / Error' }],
      isPinnedGlobal: true,
    },
    'sp-test-14',
    {
      rows: parsed.prunedRows,
      squadId: 'backend-core',
      squadName: 'Backend Core',
    }
  )

  const createdId = saved.recipeId
  assert.ok(createdId)
  assert.equal(metricsStore.allSavedCustomRecipes.length, 1)
  assert.equal(metricsStore.allSavedCustomRecipes[0].targetSection, 'section_2')

  // Cambiar sección destino de Sección 2 -> Sección 1
  const moved = metricsStore.updateCustomRecipeSection(createdId, 'section_1')
  assert.equal(moved, true)
  assert.equal(metricsStore.allSavedCustomRecipes[0].targetSection, 'section_1')

  // Intento de borrado sin PIN o con PIN inválido -> DEBE RECHAZAR y conservar el KPI
  const failEmpty = metricsStore.deleteCustomRecipeWithPin(createdId, '', 'sp-test-14')
  assert.equal(failEmpty.ok, false)
  assert.equal(metricsStore.allSavedCustomRecipes.length, 1)

  const failWrong = metricsStore.deleteCustomRecipeWithPin(createdId, '999999', 'sp-test-14')
  assert.equal(failWrong.ok, false)
  assert.equal(metricsStore.allSavedCustomRecipes.length, 1)

  // Borrado con clave PIN maestra correcta (123456) -> DEBE ELIMINAR el KPI
  assert.equal(KPI_ADMIN_DELETE_PIN, '123456')
  const okDelete = metricsStore.deleteCustomRecipeWithPin(
    createdId,
    '123456',
    'sp-test-14'
  )
  assert.equal(okDelete.ok, true)
  assert.equal(metricsStore.allSavedCustomRecipes.length, 0)
})

test('Escenario 4: Sección 1 por defecto, conexión real 15 vs Todas las columnas del motor, campo manual con alerta de origen y catálogo QA', () => {
  // 1. Por defecto SIEMPRE Sección 1 cuando no se especifica sección
  const defaultSectionRecipe = createCustomMetricRecipe({
    name: 'KPI Default Sección 1',
    dimensionField: 'Status',
  })
  assert.equal(defaultSectionRecipe.targetSection, KPI_DASHBOARD_SECTION_KEYS.SECTION_1)

  // 2. Separación real conectada al motor: 15 columnas visibles vs 45+ en Todas las columnas, sin Due Date
  assert.equal(OFFICIAL_VISIBLE_RAW_COLUMNS.length, 15)
  assert.ok(OFFICIAL_ALL_RAW_COLUMNS.length >= 42)
  assert.equal(
    STUDIO_CSV_FIELDS_CATALOG.some((f) => f.key.toLowerCase().includes('due date')),
    false
  )

  const visibleFields = getStudioFieldsBySchemaMode(CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY, {
    includeWebHours: false,
  })
  const allFields = getStudioFieldsBySchemaMode(CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS, {
    includeWebHours: false,
  })
  const allFieldsWithWeb = getStudioFieldsBySchemaMode(CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS, {
    includeWebHours: true,
  })

  for (const extCol of ['tags', 'Created By', 'Space', 'Folder', 'List', 'Sprint Points']) {
    assert.equal(visibleFields.some((f) => f.key === extCol), false, `${extCol} no debe estar en Solo Visibles`)
    assert.equal(allFields.some((f) => f.key === extCol), true, `${extCol} debe estar en Todas las Columnas`)
  }
  assert.equal(allFields.some((f) => f.key === 'Time Logged'), false)
  assert.equal(allFieldsWithWeb.some((f) => f.key === 'Time Logged'), true)

  // 3. Validación EXACTA de campos escritos a mano y homologación a español
  assert.equal(formatSpanishFieldLabel('Parent Name'), 'Historia Padre / Módulo')
  assert.equal(formatSpanishFieldLabel('Time Estimated'), 'Tiempo Estimado')
  assert.equal(formatSpanishFieldLabel('Assigned Comments'), 'Comentarios Asignados')

  // Escribir "Aprobador" a secas NO debe dar verde porque el campo oficial exacto es "Aprobador MR"
  const partialAprobador = inspectFieldOriginStatus('Aprobador')
  assert.equal(partialAprobador.existsInStandardOrigin, false)
  assert.equal(partialAprobador.originStatus, FIELD_ORIGIN_STATUS.CUSTOM_MANUAL_MISSING)
  assert.match(partialAprobador.alertMessage, /Aprobador MR/)

  // Escribir el nombre exacto "aprobador Mr" SÍ debe dar verde
  const mrHomologated = inspectFieldOriginStatus('aprobador Mr')
  assert.equal(mrHomologated.existsInStandardOrigin, true)
  assert.equal(mrHomologated.fieldName, 'Aprobador MR (users)')
  assert.equal(mrHomologated.wasHomologated, true)

  const spanishStatus = inspectFieldOriginStatus('Estado')
  assert.equal(spanishStatus.existsInStandardOrigin, true)
  assert.equal(spanishStatus.fieldName, 'Status')

  const spanishTags = inspectFieldOriginStatus('etiquetas')
  assert.equal(spanishTags.existsInStandardOrigin, true)
  assert.equal(spanishTags.fieldName, 'tags')
  assert.equal(spanishTags.originStatus, FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS)

  const qaAudit = inspectFieldOriginStatus('Reincidencia Bug QA')
  assert.equal(qaAudit.existsInStandardOrigin, false)
  assert.equal(qaAudit.originStatus, FIELD_ORIGIN_STATUS.MISSING_QA_RECOMMENDED)
  assert.equal(qaAudit.badgeText, 'Falta campo en origen')

  const manualAudit = inspectFieldOriginStatus('Causa Raíz Cliente')
  assert.equal(manualAudit.existsInStandardOrigin, false)
  assert.equal(manualAudit.originStatus, FIELD_ORIGIN_STATUS.CUSTOM_MANUAL_MISSING)
  assert.equal(manualAudit.badgeText, 'No existe en origen · Crear en CSV')

  // El campo escrito a mano funciona en Demo interactivo pero marca Falta campo en origen en CSV real sin esa columna
  const manualRecipe = createCustomMetricRecipe({
    name: 'KPI Campo Manual',
    dimensionField: 'Causa Raíz Cliente',
    enabledChartTypes: [CHART_TYPES.DOUGHNUT],
  })
  const manualDemoRows = buildDemoRowsForStudio(['Causa Raíz Cliente'])
  const manualDemoEval = executeCustomMetricRecipe(manualDemoRows, manualRecipe)
  assert.equal(manualDemoEval.isEvaluated, true)
  assert.ok(manualDemoEval.summaryValue > 0)

  const realParsed = parseAndPruneCsv(buildDualExportCsvPair().visibleCsv, {
    squadId: 'backend-core',
    squadName: 'Backend Core',
  })
  const manualRealEval = executeCustomMetricRecipe(realParsed.prunedRows, manualRecipe)
  assert.equal(manualRealEval.isEvaluated, false)
  assert.match(manualRealEval.missingReason, /Causa Raíz Cliente/)

  // 4. Los 3 KPIs QA nativos llevan la etiqueta explícita Falta campo en origen
  const qaNatives = NATIVE_DASHBOARD_KPIS_CATALOG.filter((k) => k.code.startsWith('QA '))
  assert.equal(qaNatives.length, 3)
  assert.equal(
    qaNatives.every(
      (k) => k.hasMissingOriginFields === true && k.originStatusBadge === 'Falta campo en origen'
    ),
    true
  )

  // 5. Combinación de MÁS de 3 campos simultáneos (1° Eje + 2° Cruce + múltiples filtros acumulables 3°, 4° y 5°)
  const multi5FieldsRecipe = createCustomMetricRecipe({
    name: 'KPI Combinación de 5 Campos Simultáneos',
    dimensionField: 'Status',
    secondaryDimensionField: 'Complejidad (drop down)',
    aggregationType: AGGREGATION_TYPES.COUNT,
    preferredChartType: CHART_TYPES.BAR,
    filterCriteria: [
      { field: 'Assignee', operator: FILTER_OPERATORS.EQUALS, value: 'Carlos Ruiz' },
      { field: 'Priority', operator: FILTER_OPERATORS.EQUALS, value: 'High' },
      { field: 'List', operator: FILTER_OPERATORS.EQUALS, value: 'Backend Core' },
    ],
  })
  const multi5Eval = executeCustomMetricRecipe(STUDIO_DEMO_ROWS, multi5FieldsRecipe)
  assert.equal(multi5Eval.isEvaluated, true)
  assert.equal(multi5Eval.filterCriteria.length, 3)
  assert.ok(multi5Eval.summaryValue > 0)
  assert.equal(multi5Eval.matchedCount, multi5Eval.summaryValue)

  // Todos los indicadores fijos producen demostración válida al tocarlos
  for (const nativeItem of NATIVE_DASHBOARD_KPIS_CATALOG) {
    const res = executeCustomMetricRecipe(STUDIO_DEMO_ROWS, nativeItem.demoRecipe, {
      isWebSquad: true,
      squadId: '004',
    })
    assert.equal(res.isEvaluated, true)
    assert.ok(res.summaryValue > 0, `Demo vacío en ${nativeItem.id}`)
  }
})
