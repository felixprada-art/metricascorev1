/**
 * ============================================================================
 * Orquestador de Aplicación: MetricsEngineOrchestrator.js
 * Capa: Application / Metrics
 * Descripción:
 *   Fachada central de coordinación del motor analítico de EPIC en Clean Architecture.
 *   Unifica la ejecución de:
 *     1. `runAllSprintKpis(prunedRows, schemaCatalog, config)`:
 *        Empaqueta en una sola corrida los 7 KPIs Core V1 (`kpi01` a `kpi07`),
 *        las tareas incongruentes (`incongruentTasks`), los metadatos de
 *        disponibilidad de columnas (`columnAvailability`), las métricas fijadas
 *        globales (`pinnedMetrics`) y las series multigráficas de `Chart.js`.
 *     2. `runAllAdvancedMetrics(prunedRows, config)`:
 *        Fachada sincronizada y retrocompatible con el Web Worker, Pinia y el
 *        Comparador de Paridad CSV (`sprintParityComparator.js`), exponiendo
 *        simultáneamente `adv01..adv09` y `kpi01..kpi07`.
 *     3. `buildMultiSprintComparisonSummary(sprintsPacketsArray, config)`:
 *        Recibe 2 o más Sprints seleccionados y devuelve EXCLUSIVAMENTE el
 *        resumen ejecutivo comparativo de los 7 KPIs Core + Métricas Fijadas
 *        Globales (promedios, deltas $\Delta\%$ de mejora o deterioro entre Sprints)
 *        y las series comparativas (`Barras | Área | Torta`), omitiendo al 100%
 *        cualquier listado crudo o detallado de tareas de ClickUp.
 * ============================================================================
 */

import { groupBy, meanBy, round, sumBy } from 'lodash-es'
import {
  AGGREGATION_TYPES,
  FILTER_OPERATORS,
} from '../../domain/recipes/CustomMetricRecipe.js'
import {
  DEFAULT_COMPLEXITY_WEIGHTS,
  OFFICIAL_STATUS_PROGRESS_SCALE,
  extractSprintNameFromClickUpRows,
  isAppWebSquad,
} from '../../domain/schema/clickupSchemaConstants.js'
import {
  isExcludedDomainColumn,
  parseClickUpDurationToMinutes,
} from '../../domain/schema/dateResolutionPolicy.js'
import {
  OFFICIAL_CLICKUP_STATUS_DESCRIPTORS,
  calculateAdv01LeadTimeByComplexity,
  calculateAdv02IntegralBugMetrics,
  calculateAdv03WeightedDeveloperImpact,
  calculateAdv04MrBottlenecks,
  calculateAdv09IncongruenceMetrics,
  calculateKpi01GeneralProgress,
  calculateKpi02ReadyToDeliverAndWorkState,
  calculateKpi03WaitTimesAndComplexity,
  calculateKpi04ImpedimentsOrWebHours,
  resolveDeliverableCountingUniverse,
} from './CoreAgileMetricsCalculatorPart1.js'
import {
  EPIC_CHART_PALETTE,
  OFFICIAL_AGILE_WORK_TYPES,
  buildSprintMultiChartDatasets,
  calculateAdv05CrossSquadDependencies,
  calculateAdv06ReworkIndexByComplexity,
  calculateAdv07PostDevValidationGap,
  calculateAdv08QueueTimeAndOriginMatrix,
  calculateKpi05WorkTypeDistribution,
  calculateKpi06DeveloperRhythmAndLoad,
  calculateKpi07BugTraceabilityAndResolution,
  calculateDeepBugQualityIndicators,
  calculateStandard25FieldCards,
} from './CoreAgileMetricsCalculatorPart2.js'

/**
 * Paleta secuencial libre de tonos morados para diferenciar múltiples Sprints
 * superpuestos en curvas comparativas.
 */
const MULTI_SPRINT_SERIES_COLORS = Object.freeze([
  '#00E5FF', // Cian Neón
  '#BBF900', // Lima Corporativo
  '#34D399', // Esmeralda
  '#FBBF24', // Ámbar
  '#F43F5E', // Rosa Coral
  '#38BDF8', // Celeste Técnico
  '#A3E635', // Verde Ácido
  '#FB923C', // Naranja Suave
])

/**
 * Hitos normalizados del eje X para superponer curvas Burndown de Sprints con
 * distintas fechas calendario en un mismo lienzo comparativo de Chart.js.
 */
const NORMALIZED_BURNDOWN_MILESTONES = Object.freeze([
  'Inicio (0%)',
  '20% Sprint',
  '40% Sprint',
  '60% Sprint',
  '80% Sprint',
  'Cierre (100%)',
])

/**
 * Columnas operativas auditadas de forma obligatoria en `columnAvailability`
 * cuando no se recibe un perfil precomputado desde `DynamicSchemaProfiler`.
 */
const GUARDED_OPERATIONAL_COLUMNS = Object.freeze([
  'Complejidad (drop down)',
  'Aprobador MR (users)',
  'Fecha de Fin (DES) (date)',
  'tags',
  'Parent ID',
  'Created By',
  'Time Logged',
  'Time Logged Rolled Up',
  'Start Date',
  'Priority',
  'Sprints',
  'Task Type',
])

/**
 * Catálogo declarativo de los 7 KPIs Core V1 para el consolidador comparativo Multi-Sprint.
 */
export const CORE_KPI_COMPARISON_DESCRIPTORS = Object.freeze([
  Object.freeze({
    key: 'kpi01GeneralProgress',
    kpiId: 'kpi-01',
    label: 'Avance General Oficial',
    unit: '%',
    lowerIsBetter: false,
    extractValue: (packet) =>
      Number(
        packet?.coreSummary?.kpi01GeneralProgressPercent ??
          packet?.kpis?.kpi01?.weightedProgressPercent ??
          0
      ),
  }),
  Object.freeze({
    key: 'kpi02ReadyToDeliver',
    kpiId: 'kpi-02',
    label: 'Listo para Entregar (Recta Final)',
    unit: '%',
    lowerIsBetter: false,
    extractValue: (packet) =>
      Number(
        packet?.coreSummary?.kpi02ReadyToDeliverPercent ??
          packet?.kpis?.kpi02?.readyToDeliverPercent ??
          0
      ),
  }),
  Object.freeze({
    key: 'kpi03PostDevWaitDays',
    kpiId: 'kpi-03',
    label: 'Espera Post-Desarrollo (Revisión / PR / QA)',
    unit: 'días',
    lowerIsBetter: true,
    nullableMetric: true,
    extractValue: (packet) => {
      const raw =
        packet?.coreSummary?.kpi03AverageWaitDays ??
        packet?.kpis?.kpi03?.averageWaitDays ??
        null
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
    },
  }),
  Object.freeze({
    key: 'kpi04StoppedImpediments',
    kpiId: 'kpi-04',
    label: 'Tareas Frenadas / Impedimentos',
    unit: '%',
    lowerIsBetter: true,
    extractValue: (packet) =>
      Number(
        packet?.coreSummary?.kpi04StoppedPercent ??
          packet?.kpis?.kpi04?.stoppedPercent ??
          0
      ),
  }),
  Object.freeze({
    key: 'kpi05UserStoryFocus',
    kpiId: 'kpi-05',
    label: 'Proporción en Historias de Usuario',
    unit: '%',
    lowerIsBetter: false,
    extractValue: (packet) =>
      Number(
        packet?.coreSummary?.kpi05UserStoryPercent ??
          packet?.kpis?.kpi05?.byCategory?.['Historia de Usuario']?.percentage ??
          0
      ),
  }),
  Object.freeze({
    key: 'kpi06DeveloperRhythm',
    kpiId: 'kpi-06',
    label: 'Ritmo Promedio por Desarrollador',
    unit: '%',
    lowerIsBetter: false,
    extractValue: (packet) =>
      Number(
        packet?.coreSummary?.kpi06AverageTeamProgressPercent ??
          packet?.kpis?.kpi06?.averageTeamProgressPercent ??
          0
      ),
  }),
  Object.freeze({
    key: 'kpi07BugResolutionRate',
    kpiId: 'kpi-07',
    label: 'Tasa de Resolución de Bugs',
    unit: '%',
    lowerIsBetter: false,
    extractValue: (packet) =>
      Number(
        packet?.coreSummary?.kpi07BugResolutionPercent ??
          packet?.kpis?.kpi07?.resolvedPercent ??
          0
      ),
  }),
])

/**
 * Catálogo declarativo de los KPIs avanzados históricos (`adv01` a `adv09`)
 * preservado para compatibilidad integral con vistas y pruebas existentes.
 */
const LEGACY_ADV_COMPARISON_DESCRIPTORS = Object.freeze([
  {
    key: 'adv01LeadTime',
    kpiId: 'kpi-01',
    label: 'Lead Time Real Promedio',
    unit: 'días',
    lowerIsBetter: true,
    extractValue: (kpis) =>
      Number(
        kpis?.adv01LeadTime?.globalMedianDays ??
          kpis?.adv01LeadTime?.globalAverageDays ??
          0
      ),
  },
  {
    key: 'adv02BugVolume',
    kpiId: 'kpi-02',
    label: 'Volumen de Bugs Reportados',
    unit: 'bugs',
    lowerIsBetter: true,
    extractValue: (kpis) =>
      Number(
        kpis?.adv02Bugs?.totalBugs ??
          kpis?.kpi07?.totalReportedBugs ??
          0
      ),
  },
  {
    key: 'adv03WeightedEffectiveness',
    kpiId: 'kpi-03',
    label: 'Efectividad Ponderada de Entrega',
    unit: '%',
    lowerIsBetter: false,
    extractValue: (kpis) =>
      Number(kpis?.adv03WeightedImpact?.globalEffectivenessPercent ?? 0),
  },
  {
    key: 'adv04MrRetention',
    kpiId: 'kpi-04',
    label: 'Tiempo Medio de Retención MR',
    unit: 'horas',
    lowerIsBetter: true,
    extractValue: (kpis) =>
      Number(
        kpis?.adv04MrBottlenecks?.globalMedianRetentionHours ??
          kpis?.adv04MrBottlenecks?.globalAverageRetentionHours ??
          0
      ),
  },
  {
    key: 'adv05CrossDependencies',
    kpiId: 'kpi-05',
    label: 'Esfuerzo por Dependencias de Plataforma',
    unit: '%',
    lowerIsBetter: true,
    extractValue: (kpis) =>
      Number(kpis?.adv05Dependencies?.transversalEffortPercent ?? 0),
  },
  {
    key: 'adv06QaRework',
    kpiId: 'kpi-06',
    label: 'Tasa Global de Retrabajo QA',
    unit: '%',
    lowerIsBetter: true,
    extractValue: (kpis) => Number(kpis?.adv06Rework?.globalReworkRatePercent ?? 0),
  },
  {
    key: 'adv07PostDevGap',
    kpiId: 'kpi-07',
    label: 'Brecha Post-Desarrollo (Validación)',
    unit: 'días',
    lowerIsBetter: true,
    extractValue: (kpis) =>
      Number(
        kpis?.adv07ValidationGap?.medianGapDays ??
          kpis?.adv07ValidationGap?.averageGapDays ??
          0
      ),
  },
  {
    key: 'adv08BacklogQueue',
    kpiId: 'kpi-08',
    label: 'Tiempo de Espera en Cola (Backlog)',
    unit: 'días',
    lowerIsBetter: true,
    extractValue: (kpis) =>
      Number(
        kpis?.adv08QueueAndOrigin?.medianQueueDays ??
          kpis?.adv08QueueAndOrigin?.averageQueueDays ??
          0
      ),
  },
  {
    key: 'adv09Incongruences',
    kpiId: 'kpi-09',
    label: 'Data Inconclusa / Incongruencias ClickUp',
    unit: 'tareas',
    lowerIsBetter: true,
    extractValue: (kpis) => Number(kpis?.adv09Incongruences?.totalIncongruent ?? 0),
  },
])

// ============================================================================
// UTILIDADES INTERNAS DE DISPONIBILIDAD DE COLUMNAS Y VARIACIÓN PORCENTUAL
// ============================================================================

/**
 * Evalúa si un valor de celda contiene información operativa real (descartando
 * placeholders vacíos como `''`, `'[]'`, `'none'`, `'null'`, `'-'` o `'0h 0m'`).
 *
 * @param {string} colName - Nombre de la columna
 * @param {unknown} rawValue - Valor de la celda
 * @returns {boolean} `true` si la celda contiene un dato válido
 */
function hasOperationalValue(colName, rawValue) {
  if (rawValue === null || rawValue === undefined) return false
  if (Array.isArray(rawValue)) {
    return rawValue.some((item) => hasOperationalValue(colName, item))
  }

  if (colName === 'Time Logged' || colName === 'Time Logged Rolled Up') {
    return parseClickUpDurationToMinutes(rawValue) > 0
  }

  const cleaned = String(rawValue).replace(/[\[\]{}"']/g, '').trim()
  if (!cleaned) return false
  const lower = cleaned.toLowerCase()
  if (
    lower === 'null' ||
    lower === 'none' ||
    lower === 'undefined' ||
    lower === 'n/a' ||
    lower === '-' ||
    lower === '—' ||
    lower === 'sin estimar' ||
    lower === 'sin especificar' ||
    lower === 'sin aprobador' ||
    lower === 'sin responsable'
  ) {
    return false
  }
  return true
}

/**
 * Resuelve de forma resiliente el mapa `columnAvailability` a partir de `schemaCatalog`
 * (aceptando la salida completa de `profileDynamicSchema`, un diccionario `schemaCatalog`,
 * un objeto `columnAvailability` directo o calculándolo en `O(N)` sobre `rows` si se omite).
 *
 * @param {Array<Object>} rows - Filas del Sprint
 * @param {Object} [schemaCatalogInput={}] - Catálogo o perfil de esquema
 * @returns {Object} Mapa `columnAvailability` normalizado con candados `SIN_DATOS_CSV`
 */
export function resolveColumnAvailabilityMetadata(rows = [], schemaCatalogInput = {}) {
  const safeRows = Array.isArray(rows) ? rows : []
  const totalRows = safeRows.length

  if (
    schemaCatalogInput &&
    typeof schemaCatalogInput === 'object' &&
    schemaCatalogInput.columnAvailability &&
    typeof schemaCatalogInput.columnAvailability === 'object'
  ) {
    return schemaCatalogInput.columnAvailability
  }

  const sourceCatalog =
    schemaCatalogInput &&
    typeof schemaCatalogInput === 'object' &&
    schemaCatalogInput.schemaCatalog &&
    typeof schemaCatalogInput.schemaCatalog === 'object'
      ? schemaCatalogInput.schemaCatalog
      : schemaCatalogInput && typeof schemaCatalogInput === 'object'
        ? schemaCatalogInput
        : {}

  const availability = {}

  for (const colName of GUARDED_OPERATIONAL_COLUMNS) {
    const existingEntry = sourceCatalog[colName]
    if (
      existingEntry &&
      typeof existingEntry === 'object' &&
      typeof existingEntry.isEmptyInCsv === 'boolean'
    ) {
      availability[colName] = {
        columnName: colName,
        presentInHeader: Boolean(existingEntry.presentInHeader ?? true),
        populatedCount: Number(existingEntry.populatedCount ?? 0),
        totalRows: Number(existingEntry.totalRows ?? totalRows),
        fillRatePercent: Number(existingEntry.fillRatePercent ?? 0),
        isEmptyInCsv: existingEntry.isEmptyInCsv,
        availabilityStatus:
          existingEntry.availabilityStatus ||
          (existingEntry.isEmptyInCsv ? 'SIN_DATOS_CSV' : 'DISPONIBLE'),
      }
      continue
    }

    let presentInHeader = false
    let populatedCount = 0

    for (const row of safeRows) {
      if (!row || typeof row !== 'object') continue
      if (
        Object.prototype.hasOwnProperty.call(row, colName) ||
        (colName === 'Task Type' && Object.prototype.hasOwnProperty.call(row, 'Type'))
      ) {
        presentInHeader = true
      }
      const cellVal =
        colName === 'Task Type'
          ? row['Task Type'] ?? row['Type']
          : row[colName]
      if (hasOperationalValue(colName, cellVal)) {
        populatedCount += 1
      }
    }

    const isEmptyInCsv = populatedCount === 0
    availability[colName] = {
      columnName: colName,
      presentInHeader,
      populatedCount,
      totalRows,
      fillRatePercent: totalRows > 0 ? round((populatedCount / totalRows) * 100, 1) : 0,
      isEmptyInCsv,
      availabilityStatus: isEmptyInCsv ? 'SIN_DATOS_CSV' : 'DISPONIBLE',
    }
  }

  // Conservar también cualquier columna adicional reportada en sourceCatalog
  for (const [colName, entry] of Object.entries(sourceCatalog)) {
    if (availability[colName] || !entry || typeof entry !== 'object') continue
    if (typeof entry.isEmptyInCsv === 'boolean') {
      availability[colName] = {
        columnName: colName,
        presentInHeader: Boolean(entry.presentInHeader ?? true),
        populatedCount: Number(entry.populatedCount ?? 0),
        totalRows: Number(entry.totalRows ?? totalRows),
        fillRatePercent: Number(entry.fillRatePercent ?? 0),
        isEmptyInCsv: entry.isEmptyInCsv,
        availabilityStatus:
          entry.availabilityStatus ||
          (entry.isEmptyInCsv ? 'SIN_DATOS_CSV' : 'DISPONIBLE'),
      }
    }
  }

  const hasRequirementDates = safeRows.some(
    (r) =>
      r &&
      typeof r === 'object' &&
      (hasOperationalValue('requirementStartDate', r.requirementStartDate) ||
        hasOperationalValue('requirementEndDate', r.requirementEndDate))
  )
  const hasTimeLoggedData = safeRows.some(
    (r) =>
      r &&
      typeof r === 'object' &&
      ((typeof r.effectiveTimeLoggedMinutes === 'number' && r.effectiveTimeLoggedMinutes > 0) ||
        hasOperationalValue('Time Logged', r['Time Logged']) ||
        hasOperationalValue('Time Logged Rolled Up', r['Time Logged Rolled Up']))
  )
  const hasQaColumns = Boolean(
    safeRows.hasQaColumns ||
      safeRows.ingestionAudit?.hasQaColumns ||
      safeRows.some(
        (r) =>
          r &&
          typeof r === 'object' &&
          (Object.prototype.hasOwnProperty.call(r, 'qaReincidenceCount') ||
            Object.prototype.hasOwnProperty.call(r, 'qaImpact') ||
            (Object.prototype.hasOwnProperty.call(r, 'qaStartDate') &&
              Object.prototype.hasOwnProperty.call(r, 'qaEndDate')))
      )
  )

  availability.hasRequirementDates = hasRequirementDates
  availability.hasTimeLoggedData = hasTimeLoggedData
  availability.hasQaColumns = hasQaColumns

  return availability
}

/**
 * Calcula la variación porcentual ($\Delta\%$) y absoluta entre un valor base (`previousValue`)
 * y uno actual (`currentValue`), determinando si representa mejora (`POSITIVE`), deterioro
 * (`NEGATIVE`) o estabilidad (`NEUTRAL`) según la polaridad del KPI.
 *
 * Si alguno de los dos valores es `null` (ej. un Sprint sin tareas en espera post-dev),
 * preserva la honestidad estadística devolviendo `trendSemantic: 'NO_COMPARABLE_DATA'`
 * o `'NEUTRAL'` sin fabricar falsos deterioros del `100%`.
 *
 * @param {number|null} previousValue - Valor del Sprint anterior
 * @param {number|null} currentValue - Valor del Sprint actual
 * @param {boolean} [lowerIsBetter=true] - `true` cuando disminuir el indicador es positivo
 * @returns {{
 *   previousValue: number|null,
 *   currentValue: number|null,
 *   absoluteDelta: number|null,
 *   percentageVariation: number|null,
 *   deltaLabel: string,
 *   trendSemantic: 'POSITIVE'|'NEGATIVE'|'NEUTRAL'
 * }}
 */
export function computeMetricVariation(
  previousValue,
  currentValue,
  lowerIsBetter = true
) {
  if (previousValue === null || currentValue === null) {
    return {
      previousValue:
        typeof previousValue === 'number' && Number.isFinite(previousValue)
          ? round(previousValue, 2)
          : null,
      currentValue:
        typeof currentValue === 'number' && Number.isFinite(currentValue)
          ? round(currentValue, 2)
          : null,
      absoluteDelta: null,
      percentageVariation: null,
      deltaLabel: 'Sin muestra comparable',
      trendSemantic: 'NEUTRAL',
    }
  }

  const prev = Number.isFinite(Number(previousValue)) ? Number(previousValue) : 0
  const curr = Number.isFinite(Number(currentValue)) ? Number(currentValue) : 0
  const absoluteDelta = round(curr - prev, 2)

  let percentageVariation = 0
  if (prev !== 0) {
    percentageVariation = round(((curr - prev) / Math.abs(prev)) * 100, 1)
  } else if (curr > 0) {
    percentageVariation = 100
  } else if (curr < 0) {
    percentageVariation = -100
  }

  let trendSemantic = 'NEUTRAL'
  if (absoluteDelta !== 0) {
    if (lowerIsBetter) {
      trendSemantic = absoluteDelta < 0 ? 'POSITIVE' : 'NEGATIVE'
    } else {
      trendSemantic = absoluteDelta > 0 ? 'POSITIVE' : 'NEGATIVE'
    }
  }

  const signPrefix = percentageVariation > 0 ? '+' : ''
  return {
    previousValue: round(prev, 2),
    currentValue: round(curr, 2),
    absoluteDelta,
    percentageVariation,
    deltaLabel: `${signPrefix}${percentageVariation}%`,
    trendSemantic,
  }
}

/**
 * Evalúa una regla individual de filtrado perteneciente a una `CustomMetricRecipe`.
 *
 * @param {Object} row - Fila de ClickUp
 * @param {Object} criterion - Regla `{ field, operator, value }`
 * @returns {boolean} `true` si la fila satisface el filtro
 */
function matchesFilterCriterion(row, criterion) {
  if (!criterion || !criterion.field || isExcludedDomainColumn(criterion.field)) {
    return true
  }

  const rawCell = row?.[criterion.field]
  const cellStr = Array.isArray(rawCell)
    ? rawCell.join(', ').toLowerCase()
    : String(rawCell ?? '').trim().toLowerCase()

  const targetVal = criterion.value
  const targetStr = String(targetVal ?? '').trim().toLowerCase()

  switch (criterion.operator) {
    case FILTER_OPERATORS.EQUALS:
      return cellStr === targetStr
    case FILTER_OPERATORS.NOT_EQUALS:
      return cellStr !== targetStr
    case FILTER_OPERATORS.CONTAINS:
      return cellStr.includes(targetStr)
    case FILTER_OPERATORS.GREATER_THAN:
      return Number(rawCell) > Number(targetVal)
    case FILTER_OPERATORS.LESS_THAN:
      return Number(rawCell) < Number(targetVal)
    case FILTER_OPERATORS.IN: {
      const list = Array.isArray(targetVal)
        ? targetVal.map((v) => String(v).trim().toLowerCase())
        : targetStr.split(',').map((v) => v.trim())
      return list.includes(cellStr)
    }
    case FILTER_OPERATORS.NOT_IN: {
      const list = Array.isArray(targetVal)
        ? targetVal.map((v) => String(v).trim().toLowerCase())
        : targetStr.split(',').map((v) => v.trim())
      return !list.includes(cellStr)
    }
    default:
      return true
  }
}

/**
 * Ejecutor ligero de respaldo para evaluar recetas personalizadas fijadas (`isPinnedGlobal`)
 * cuando no se inyecta un motor dinámico externo en `config.customRecipeExecutor`.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @param {Object} recipe - Entidad `CustomMetricRecipe`
 * @returns {Object} Resumen numérico escalar y distribución agregada de la receta (sin tareas crudas)
 */
function evaluatePinnedRecipeSummary(rows, recipe) {
  const safeRows = Array.isArray(rows) ? rows : []
  const filters = Array.isArray(recipe?.filterCriteria)
    ? recipe.filterCriteria
    : Array.isArray(recipe?.filters)
      ? recipe.filters
      : []

  const filteredRows = safeRows.filter((row) =>
    filters.every((criterion) => matchesFilterCriterion(row, criterion))
  )

  const dimensionField = String(
    recipe?.dimensionField || recipe?.groupByField || 'Status'
  ).trim()
  const targetField = String(
    recipe?.metricTargetField || recipe?.valueField || ''
  ).trim()
  const aggregationType =
    recipe?.aggregationType || recipe?.operation || AGGREGATION_TYPES.COUNT

  const grouped = groupBy(filteredRows, (row) => {
    if (isExcludedDomainColumn(dimensionField)) return 'Excluido'
    const val = row?.[dimensionField]
    if (Array.isArray(val)) return val.length > 0 ? val.join(', ') : 'Sin etiqueta'
    const clean = String(val ?? '').trim()
    return clean || 'Sin especificar'
  })

  const buckets = Object.entries(grouped).map(([label, bucketRows]) => {
    let value = bucketRows.length
    if (aggregationType === AGGREGATION_TYPES.SUM && targetField) {
      value = round(
        sumBy(bucketRows, (r) => Number(r?.[targetField]) || 0),
        2
      )
    } else if (aggregationType === AGGREGATION_TYPES.AVERAGE && targetField) {
      value =
        bucketRows.length > 0
          ? round(meanBy(bucketRows, (r) => Number(r?.[targetField]) || 0), 2)
          : 0
    } else if (aggregationType === AGGREGATION_TYPES.PERCENTAGE) {
      value =
        safeRows.length > 0
          ? round((bucketRows.length / safeRows.length) * 100, 1)
          : 0
    }
    return { label, value }
  })

  let headlineValue = filteredRows.length
  if (aggregationType === AGGREGATION_TYPES.SUM && targetField) {
    headlineValue = round(sumBy(buckets, 'value'), 2)
  } else if (aggregationType === AGGREGATION_TYPES.AVERAGE && targetField) {
    headlineValue = buckets.length > 0 ? round(meanBy(buckets, 'value'), 2) : 0
  } else if (aggregationType === AGGREGATION_TYPES.PERCENTAGE) {
    headlineValue =
      safeRows.length > 0
        ? round((filteredRows.length / safeRows.length) * 100, 1)
        : 0
  }

  return {
    recipeId: recipe.id,
    name: recipe.name,
    dimensionField,
    aggregationType,
    unitType: recipe.unitType || 'count',
    preferredChartType: recipe.preferredChartType || recipe.chartType || 'bar',
    isPinnedGlobal: Boolean(recipe.isPinnedGlobal),
    headlineValue,
    matchedCount: filteredRows.length,
    buckets,
  }
}

/**
 * Interpola una serie numérica de longitud arbitraria hacia `targetLength` puntos
 * equidistantes para alinear curvas Burndown de distinta duración calendario.
 *
 * @param {Array<number>} series - Serie original de puntos restantes
 * @param {number} targetLength - Cantidad fija de hitos (ej. 6)
 * @param {number} fallbackScope - Alcance inicial cuando la serie viene vacía
 * @returns {Array<number>} Serie proyectada de longitud exacta `targetLength`
 */
function interpolateSeriesToMilestones(series, targetLength, fallbackScope = 0) {
  if (!Array.isArray(series) || series.length === 0) {
    return Array.from({ length: targetLength }, () => round(fallbackScope, 2))
  }
  if (series.length === 1) {
    return Array.from({ length: targetLength }, () => round(series[0], 2))
  }

  const result = []
  const maxSourceIndex = series.length - 1

  for (let i = 0; i < targetLength; i += 1) {
    const virtualPos = (i / (targetLength - 1)) * maxSourceIndex
    const lowerIdx = Math.floor(virtualPos)
    const upperIdx = Math.min(maxSourceIndex, Math.ceil(virtualPos))
    const weight = virtualPos - lowerIdx
    const interpolated =
      series[lowerIdx] * (1 - weight) + series[upperIdx] * weight
    result.push(round(interpolated, 2))
  }

  return result
}

/**
 * Deduplica y unifica las tareas incongruentes provenientes de filas marcadas con
 * `isOfficialSprintTask === false` y de cualquier colección `config.incongruentTasks`
 * emitida previamente por `CsvIngestionAdapter.parseAndPruneCsv`.
 *
 * @param {Array<Object>} safeRows - Filas recibidas
 * @param {Array<Object>} [explicitIncongruentTasks=[]] - Arreglo opcional de incongruencias
 * @returns {Array<Object>} Arreglo deduplicado de tareas incongruentes
 */
function collectSprintIncongruentTasks(safeRows, explicitIncongruentTasks = []) {
  const fromRows = safeRows.filter((r) => r && r.isOfficialSprintTask === false)
  const extra = Array.isArray(explicitIncongruentTasks)
    ? explicitIncongruentTasks.filter((r) => r && typeof r === 'object')
    : []

  if (extra.length === 0) return fromRows

  const merged = []
  const seenKeys = new Set()

  for (const item of [...fromRows, ...extra]) {
    const idKey = String(item['Task ID'] ?? item.taskId ?? item.id ?? '')
      .replace(/^#+/, '')
      .trim()
      .toLowerCase()
    const dedupKey =
      idKey ||
      `${String(item['Task Name'] ?? item.taskName ?? '').trim().toLowerCase()}|${item.incongruenceReason || item.incongruenceType || ''}`
    if (!seenKeys.has(dedupKey)) {
      seenKeys.add(dedupKey)
      merged.push(item)
    }
  }

  return merged
}

/**
 * Construye un resumen numérico escalar de los 7 KPIs Core V1 libre al 100% de
 * colecciones de tareas (`tasks`, `rows`) para ser transportado al comparador Multi-Sprint.
 *
 * @param {Object} coreKpis - Objeto `{ kpi01..kpi07 }`
 * @returns {Object} Resumen escalar puro de los 7 KPIs Core V1
 */
function buildScalarCoreKpisSummary(coreKpis) {
  const { kpi01, kpi02, kpi03, kpi04, kpi05, kpi06, kpi07 } = coreKpis

  const statusCountsByKey = {}
  for (const descriptor of OFFICIAL_CLICKUP_STATUS_DESCRIPTORS) {
    statusCountsByKey[descriptor.key] = Number(
      kpi02?.byStatus?.[descriptor.key]?.count ?? 0
    )
  }

  const workTypeCountsByLabel = {}
  const workTypePercentsByLabel = {}
  for (const workType of OFFICIAL_AGILE_WORK_TYPES) {
    workTypeCountsByLabel[workType.label] = Number(
      kpi05?.byCategory?.[workType.label]?.count ?? 0
    )
    workTypePercentsByLabel[workType.label] = Number(
      kpi05?.byCategory?.[workType.label]?.percentage ?? 0
    )
  }

  return {
    totalDeliverableTasks: Number(kpi01?.totalTasksCount ?? 0),
    rawCsvRowCount: Number(kpi01?.rawCsvRowCount ?? 0),
    containerEpicsExcludedCount: Number(kpi01?.containerEpicsExcludedCount ?? 0),
    // KPI 01
    kpi01GeneralProgressPercent: Number(kpi01?.weightedProgressPercent ?? 0),
    kpi01ComplexityWeightedPercent: Number(
      kpi01?.complexityWeightedProgressPercent ?? 0
    ),
    kpi01MedianProgressPercent: Number(kpi01?.medianProgressPercent ?? 0),
    kpi01StdDevProgressPercent: Number(kpi01?.stdDevProgressPercent ?? 0),
    kpi01ActiveTasksCount: Number(kpi01?.activeTasksCount ?? 0),
    kpi01CompletedTasksCount: Number(kpi01?.completedTasksCount ?? 0),
    kpi01ActiveDeliverablesCount: Number(kpi01?.activeDeliverablesCount ?? 0),
    kpi01TotalDeliverablesCount: Number(kpi01?.totalDeliverablesCount ?? 0),
    kpi01PausedCount: Number(kpi01?.pausedCount ?? 0),
    kpi01BlockedCount: Number(kpi01?.blockedCount ?? 0),
    kpi01OperationalBrakeCount: Number(kpi01?.operationalBrakeCount ?? 0),
    kpi01OverdueBlockedCount: Number(kpi01?.overdueBlockedCount ?? 0),
    // KPI 02
    kpi02ReadyToDeliverCount: Number(kpi02?.readyToDeliverCount ?? 0),
    kpi02ReadyToDeliverPercent: Number(kpi02?.readyToDeliverPercent ?? 0),
    kpi02ApprovedCount: Number(kpi02?.approvedCount ?? 0),
    kpi02ReadyForQaCount: Number(kpi02?.readyForQaCount ?? 0),
    kpi02PrApprovedCount: Number(kpi02?.prApprovedCount ?? 0),
    kpi02StatusCountsByKey: statusCountsByKey,
    // KPI 03
    kpi03TotalInPostDevQueue: Number(kpi03?.totalInPostDevQueue ?? 0),
    kpi03AverageWaitDays:
      typeof kpi03?.averageWaitDays === 'number' ? kpi03.averageWaitDays : null,
    kpi03MedianWaitDays:
      typeof kpi03?.medianWaitDays === 'number' ? kpi03.medianWaitDays : null,
    kpi03MrCoverageStatus: kpi03?.mrCoverageStatus || 'SIN_DATOS_CSV',
    kpi03MrCoveragePercent:
      typeof kpi03?.mrCoveragePercent === 'number' ? kpi03.mrCoveragePercent : null,
    kpi03ComplexityDataMissing: Boolean(kpi03?.complexityDataMissing),
    // KPI 04
    kpi04IsHoursEnabled: Boolean(kpi04?.isHoursEnabled),
    kpi04StoppedTasksCount: Number(kpi04?.stoppedTasksCount ?? 0),
    kpi04StoppedPercent: Number(kpi04?.stoppedPercent ?? 0),
    kpi04CriticalTasksCount: Number(kpi04?.criticalTasksCount ?? 0),
    kpi04CriticalPercent: Number(kpi04?.criticalPercent ?? 0),
    kpi04TotalHoursDecimal:
      typeof kpi04?.totalHoursDecimal === 'number' ? kpi04.totalHoursDecimal : null,
    kpi04TotalHoursFormatted: kpi04?.totalHoursFormatted ?? null,
    kpi04ReadyHoursPercent:
      typeof kpi04?.readyHoursPercent === 'number' ? kpi04.readyHoursPercent : null,
    // KPI 05
    kpi05UserStoryPercent: Number(workTypePercentsByLabel['Historia de Usuario'] ?? 0),
    kpi05EpicMilestonePercent: Number(workTypePercentsByLabel['Épica / Hito'] ?? 0),
    kpi05TechnicalTaskPercent: Number(workTypePercentsByLabel['Tarea Técnica'] ?? 0),
    kpi05BugErrorPercent: Number(workTypePercentsByLabel['Bug / Error'] ?? 0),
    kpi05WorkTypeCounts: workTypeCountsByLabel,
    kpi05WorkTypePercents: workTypePercentsByLabel,
    // KPI 06
    kpi06ActiveDevelopersCount: Number(kpi06?.activeDevelopersCount ?? 0),
    kpi06AverageTeamProgressPercent: Number(kpi06?.averageTeamProgressPercent ?? 0),
    kpi06AverageTeamBuildDays:
      typeof kpi06?.averageTeamBuildDays === 'number'
        ? kpi06.averageTeamBuildDays
        : null,
    kpi06UnassignedCount: Number(kpi06?.unassignedCount ?? 0),
    kpi06UnassignedPercent: Number(kpi06?.unassignedPercentOfSprint ?? 0),
    // KPI 07
    kpi07TotalReportedBugs: Number(kpi07?.totalReportedBugs ?? 0),
    kpi07ResolvedBugsCount: Number(kpi07?.resolvedBugsCount ?? 0),
    kpi07BugResolutionPercent: Number(kpi07?.resolvedPercent ?? 0),
    kpi07OpenBugsCount: Number(kpi07?.openBugsCount ?? 0),
    kpi07CrossSupportCount: Number(kpi07?.crossSupportCount ?? 0),
  }
}

// ============================================================================
// 1. EJECUCIÓN INTEGRAL DE LOS 7 KPIs CORE V1 (`runAllSprintKpis`)
// ============================================================================

/**
 * Ejecuta y empaqueta de forma determinista los **7 KPIs Core V1** (`kpi01` a `kpi07`),
 * las tareas incongruentes (`incongruentTasks`), los metadatos de disponibilidad de
 * columnas (`columnAvailability`), las recetas fijadas globales (`pinnedMetrics`) y
 * las series gráficas base del Sprint.
 *
 * @param {Array<Object>} prunedRows - Filas sanitizadas del Sprint (`SOLO_VISIBLES` o `TODAS_LAS_COLUMNAS`)
 * @param {Object} [schemaCatalog={}] - Catálogo de columnas o salida de `DynamicSchemaProfiler`
 * @param {Object} [config={}] - Configuración contextual (`sprintId`, `sprintName`, `squadId`, `isWebSquad`, `referenceCorteDate`, `pinnedRecipes`, `incongruentTasks`)
 * @returns {Object} Paquete integral del Sprint con `kpi01..kpi07`, `incongruentTasks` y `columnAvailability`
 */
export function runAllSprintKpis(
  prunedRows = [],
  schemaCatalog = {},
  config = {}
) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []
  const safeConfig = config && typeof config === 'object' ? config : {}

  const isWebSquad =
    typeof safeConfig.isWebSquad === 'boolean'
      ? safeConfig.isWebSquad
      : isAppWebSquad(
          safeConfig.squadId || safeConfig.squadName || safeConfig.productId || ''
        )

  const complexityWeights = {
    ...DEFAULT_COMPLEXITY_WEIGHTS,
    ...(safeConfig.complexityWeights || {}),
  }

  const resolvedSprintName =
    (safeConfig.sprintName && String(safeConfig.sprintName).trim()) ||
    extractSprintNameFromClickUpRows(safeRows) ||
    'Sprint Sin Nombre'

  const resolvedSprintId =
    (safeConfig.sprintId && String(safeConfig.sprintId).trim()) ||
    `sprint-${resolvedSprintName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

  // Separar tareas oficiales del Sprint frente a incongruencias detectadas
  const officialRows = safeRows.filter((r) => r && r.isOfficialSprintTask !== false)
  const effectiveRowsForKpis = officialRows.length > 0 ? officialRows : safeRows

  const incongruentTasks = collectSprintIncongruentTasks(
    safeRows,
    safeConfig.incongruentTasks
  )
  const incongruenceAudit = calculateAdv09IncongruenceMetrics(safeRows)

  const columnAvailability = resolveColumnAvailabilityMetadata(
    effectiveRowsForKpis,
    schemaCatalog
  )

  // Ejecución de los 7 KPIs Core V1 sobre el mismo universo operativo
  const kpi01 = calculateKpi01GeneralProgress(effectiveRowsForKpis)
  const kpi02 = calculateKpi02ReadyToDeliverAndWorkState(effectiveRowsForKpis)
  const kpi03 = calculateKpi03WaitTimesAndComplexity(
    effectiveRowsForKpis,
    columnAvailability,
    safeConfig.referenceCorteDate ?? null
  )
  const kpi04 = calculateKpi04ImpedimentsOrWebHours(effectiveRowsForKpis, {
    isWebSquad,
    squadId: safeConfig.squadId || safeConfig.squadName || safeConfig.productId,
  })
  const kpi05 = calculateKpi05WorkTypeDistribution(effectiveRowsForKpis)
  const kpi06 = calculateKpi06DeveloperRhythmAndLoad(effectiveRowsForKpis, {
    isWebSquad,
    squadId: safeConfig.squadId || safeConfig.squadName || safeConfig.productId,
  })
  const kpi07 = calculateKpi07BugTraceabilityAndResolution(effectiveRowsForKpis, {
    allSprintRows: safeRows,
  })
  const bugQualityIndicators = calculateDeepBugQualityIndicators(effectiveRowsForKpis, {
    allSprintRows: safeRows,
    rawHeaders: safeConfig.rawHeaders || safeConfig.ingestionAudit?.detectedHeaders,
    ingestionAudit: safeConfig.ingestionAudit || null,
    exportFormat: safeConfig.exportFormat || '',
  })
  const standard25Cards = calculateStandard25FieldCards(effectiveRowsForKpis, {
    allSprintRows: safeRows,
    rawHeaders: safeConfig.rawHeaders || safeConfig.ingestionAudit?.detectedHeaders,
  })

  const coreKpis = {
    kpi01,
    kpi02,
    kpi03,
    kpi04,
    kpi05,
    kpi06,
    kpi07,
    bugQualityIndicators,
    standard25Cards,
  }

  const coreSummary = buildScalarCoreKpisSummary(coreKpis)
  const charts = buildSprintMultiChartDatasets(effectiveRowsForKpis, {
    complexityWeights,
  })

  // Evaluar recetas personalizadas fijadas globalmente (`isPinnedGlobal`)
  const candidateRecipes = Array.isArray(safeConfig.pinnedRecipes)
    ? safeConfig.pinnedRecipes.filter((r) => r && r.isPinnedGlobal !== false)
    : []

  const pinnedMetrics = candidateRecipes.map((recipe) => {
    if (typeof safeConfig.customRecipeExecutor === 'function') {
      const executed = safeConfig.customRecipeExecutor(effectiveRowsForKpis, recipe)
      // Desacoplar cualquier referencia a filas crudas en el resumen fijado
      if (executed && typeof executed === 'object') {
        const { rows: _r, tasks: _t, matchedRows: _m, ...cleanRest } = executed
        return cleanRest
      }
      return executed
    }
    return evaluatePinnedRecipeSummary(effectiveRowsForKpis, recipe)
  })

  return {
    sprintId: resolvedSprintId,
    sprintName: resolvedSprintName,
    isWebSquad,
    computedAt: new Date().toISOString(),
    totalTasks: kpi01.totalTasksCount,
    rawCsvRowCount: safeRows.length,
    scaleApplied: OFFICIAL_STATUS_PROGRESS_SCALE,
    columnAvailability,
    incongruentTasks,
    incongruenceSummary: incongruenceAudit,
    kpis: coreKpis,
    coreKpis,
    coreSummary,
    charts,
    pinnedMetrics,
  }
}

// ============================================================================
// 2. ORQUESTADOR AVANZADO SINCRONIZADO (`runAllAdvancedMetrics` — COMPATIBILIDAD)
// ============================================================================

/**
 * Ejecuta en paralelo lógico tanto los 8+1 indicadores avanzados históricos
 * (`adv01..adv09`) como los **7 KPIs Core V1** (`kpi01..kpi07`), garantizando
 * compatibilidad del 100% con `MetricsEngine.worker.js`, `useDynamicMetricsStore.js`
 * y `sprintParityComparator.js`.
 *
 * @param {Array<Object>} prunedRows - Filas sanitizadas y podadas del Sprint
 * @param {Object} [config={}] - Parámetros opcionales de cálculo
 * @returns {Object} Paquete analítico completo del Sprint (Core V1 + Avanzados)
 */
export function runAllAdvancedMetrics(prunedRows = [], config = {}) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []
  const safeConfig = config && typeof config === 'object' ? config : {}
  const complexityWeights = {
    ...DEFAULT_COMPLEXITY_WEIGHTS,
    ...(safeConfig.complexityWeights || {}),
  }

  // Ejecutar paquete Core V1 completo (kpi01 a kpi07 + columnAvailability + incongruentTasks)
  const corePacket = runAllSprintKpis(
    safeRows,
    safeConfig.schemaCatalog || safeConfig.columnAvailability || {},
    safeConfig
  )

  const officialRows = safeRows.filter((r) => r && r.isOfficialSprintTask !== false)
  const effectiveRowsForKpis = officialRows.length > 0 ? officialRows : safeRows

  // Ejecutar los indicadores avanzados históricos preservando sus claves exactas
  const adv01LeadTime = calculateAdv01LeadTimeByComplexity(effectiveRowsForKpis)
  const adv02Bugs = calculateAdv02IntegralBugMetrics(effectiveRowsForKpis)
  const adv03WeightedImpact = calculateAdv03WeightedDeveloperImpact(
    effectiveRowsForKpis,
    complexityWeights
  )
  const adv04MrBottlenecks = calculateAdv04MrBottlenecks(effectiveRowsForKpis)
  const adv05Dependencies = calculateAdv05CrossSquadDependencies(effectiveRowsForKpis)
  const adv06Rework = calculateAdv06ReworkIndexByComplexity(effectiveRowsForKpis)
  const adv07ValidationGap = calculateAdv07PostDevValidationGap(effectiveRowsForKpis)
  const adv08QueueAndOrigin = calculateAdv08QueueTimeAndOriginMatrix(effectiveRowsForKpis)
  const adv09Incongruences = corePacket.incongruenceSummary

  const { deliverableRows } = resolveDeliverableCountingUniverse(effectiveRowsForKpis)
  const doughnutData = corePacket.charts.doughnut?.datasets?.[0]?.data || [0, 0, 0, 0, 0]
  const completedTasksCount = Number(doughnutData[0] || 0)
  const activeDeliverablesForRate =
    Number(corePacket.coreSummary.kpi01ActiveDeliverablesCount ?? 0) || 0
  const completionRatePercent =
    activeDeliverablesForRate > 0
      ? round((completedTasksCount / activeDeliverablesForRate) * 100, 1)
      : 0

  const executiveSummary = {
    sprintId: corePacket.sprintId,
    sprintName: corePacket.sprintName,
    totalTasksCount: deliverableRows.length,
    completedTasksCount,
    completionRatePercent,
    generalProgressPercent: corePacket.coreSummary.kpi01GeneralProgressPercent,
    readyToDeliverPercent: corePacket.coreSummary.kpi02ReadyToDeliverPercent,
    postDevAverageWaitDays: corePacket.coreSummary.kpi03AverageWaitDays,
    stoppedImpedimentsPercent: corePacket.coreSummary.kpi04StoppedPercent,
    developerAverageProgressPercent:
      corePacket.coreSummary.kpi06AverageTeamProgressPercent,
    bugResolutionPercent: corePacket.coreSummary.kpi07BugResolutionPercent,
    totalScopePoints: corePacket.charts.burndown?.totalScopePoints || 0,
    approvedWeightedPoints: adv03WeightedImpact.totalApprovedWeightedPoints,
    bugsWeightedPoints: adv03WeightedImpact.totalBugsWeightedPoints,
    netCleanWeightedPoints: adv03WeightedImpact.netCleanWeightedPoints,
    leadTimeAverageDays: adv01LeadTime.globalAverageDays,
    leadTimeMedianDays: adv01LeadTime.globalMedianDays,
    leadTimeDataReliability: adv01LeadTime.dataReliability,
    totalBugsCount: adv02Bugs.totalBugs,
    bugResolutionAverageDays: adv02Bugs.globalAverageResolutionDays,
    bugResolutionMedianDays: adv02Bugs.globalMedianResolutionDays,
    bugResolutionDataReliability: adv02Bugs.resolutionDataReliability,
    weightedEffectivenessPercent: adv03WeightedImpact.globalEffectivenessPercent,
    complexityDataReliability: adv03WeightedImpact.complexityDataReliability,
    mrAverageRetentionHours: adv04MrBottlenecks.globalAverageRetentionHours,
    mrMedianRetentionHours: adv04MrBottlenecks.globalMedianRetentionHours,
    mrDataReliability: adv04MrBottlenecks.dataReliability,
    isMrSampleReliable: adv04MrBottlenecks.isReliableSample,
    mrRejectionRatePercent: adv04MrBottlenecks.globalRejectionRatePercent,
    prPipelineCount: adv04MrBottlenecks.prPipelineSummary?.totalInPrPipelineCount || 0,
    crossDependencyEffortPercent: adv05Dependencies.transversalEffortPercent,
    qaReworkRatePercent: adv06Rework.globalReworkRatePercent,
    qaReworkDataReliability: adv06Rework.dataReliability,
    postDevValidationGapDays: adv07ValidationGap.averageGapDays,
    postDevValidationGapMedianDays: adv07ValidationGap.medianGapDays,
    postDevValidationDataReliability: adv07ValidationGap.dataReliability,
    waitingValidationQueueCount: adv07ValidationGap.waitingValidationQueueCount || 0,
    backlogQueueAverageDays: adv08QueueAndOrigin.averageQueueDays,
    backlogQueueMedianDays: adv08QueueAndOrigin.medianQueueDays,
    backlogQueueDataReliability: adv08QueueAndOrigin.dataReliability,
    incongruentTasksCount: adv09Incongruences.totalIncongruent,
    incongruenceRatePercent: adv09Incongruences.incongruencePercent,
    officialTasksCount: adv09Incongruences.officialCount,
  }

  return {
    sprintId: corePacket.sprintId,
    sprintName: corePacket.sprintName,
    isWebSquad: corePacket.isWebSquad,
    computedAt: corePacket.computedAt,
    totalTasks: deliverableRows.length,
    columnAvailability: corePacket.columnAvailability,
    incongruentTasks: corePacket.incongruentTasks,
    coreKpis: corePacket.coreKpis,
    coreSummary: corePacket.coreSummary,
    kpis: {
      // 7 KPIs Core V1
      ...corePacket.coreKpis,
      // 9 KPIs Avanzados de compatibilidad
      adv01LeadTime,
      adv02Bugs,
      adv03WeightedImpact,
      adv04MrBottlenecks,
      adv05Dependencies,
      adv06Rework,
      adv07ValidationGap,
      adv08QueueAndOrigin,
      adv09Incongruences,
    },
    charts: corePacket.charts,
    pinnedMetrics: corePacket.pinnedMetrics,
    executiveSummary,
  }
}

// ============================================================================
// 3. COMPARADOR EJECUTIVO MULTI-SPRINT (`buildMultiSprintComparisonSummary`)
// ============================================================================

/**
 * Purifica cualquier métrica fijada eliminando referencias eventuales a listas de
 * tareas para garantizar el contrato de 0% tareas crudas en el comparador Multi-Sprint.
 *
 * @param {Object} pinned - Resultado de una receta personalizada fijada
 * @returns {Object} Resumen numérico puro
 */
function sanitizePinnedMetricForComparison(pinned) {
  if (!pinned || typeof pinned !== 'object') return null
  return {
    recipeId: pinned.recipeId || pinned.id || pinned.name || 'custom-recipe',
    name: pinned.name || pinned.recipeId || 'Métrica Fijada',
    dimensionField: pinned.dimensionField || pinned.groupByField || 'Status',
    aggregationType: pinned.aggregationType || pinned.operation || 'count',
    unitType: pinned.unitType || 'count',
    preferredChartType: pinned.preferredChartType || pinned.chartType || 'bar',
    headlineValue: Number(pinned.headlineValue ?? pinned.totalValue ?? 0),
    matchedCount: Number(pinned.matchedCount ?? 0),
    buckets: Array.isArray(pinned.buckets)
      ? pinned.buckets.map((b) => ({
          label: String(b.label ?? ''),
          value: Number(b.value ?? 0),
        }))
      : [],
  }
}

/**
 * Normaliza un paquete de entrada de Sprint (venga de `runAllSprintKpis`, de
 * `runAllAdvancedMetrics` o con filas crudas para evaluar al vuelo) y descarta
 * de inmediato al 100% cualquier colección de tareas (`rows`, `tasks`, `incongruentTasks`).
 *
 * @param {Object} rawPacket - Paquete de entrada de un Sprint seleccionado
 * @param {number} index - Índice posicional
 * @param {Object} globalConfig - Configuración compartida opcional
 * @returns {Object|null} Paquete escalar purificado (CERO tareas individuales)
 */
function normalizeSprintComparisonPacket(rawPacket, index, globalConfig = {}) {
  if (!rawPacket || typeof rawPacket !== 'object') return null

  const fallbackId = rawPacket.sprintId || rawPacket.id || `sprint-${index + 1}`
  const fallbackName = rawPacket.sprintName || rawPacket.name || `Sprint ${index + 1}`

  // Caso A: Viene de `runAllAdvancedMetrics` o `runAllSprintKpis` con `coreSummary` ya disponible
  if (rawPacket.coreSummary && rawPacket.charts) {
    const baseExec = rawPacket.executiveSummary || {
      sprintId: fallbackId,
      sprintName: fallbackName,
      totalTasksCount: rawPacket.coreSummary.totalDeliverableTasks,
      completedTasksCount: rawPacket.coreSummary.kpi01CompletedTasksCount,
      completionRatePercent:
        rawPacket.coreSummary.totalDeliverableTasks > 0
          ? round(
              (rawPacket.coreSummary.kpi01CompletedTasksCount /
                rawPacket.coreSummary.totalDeliverableTasks) *
                100,
              1
            )
          : 0,
      totalScopePoints: rawPacket.charts?.burndown?.totalScopePoints || 0,
      approvedWeightedPoints: 0,
      bugsWeightedPoints: 0,
      netCleanWeightedPoints: 0,
      leadTimeAverageDays: 0,
      totalBugsCount: rawPacket.coreSummary.kpi07TotalReportedBugs,
      qaReworkRatePercent: 0,
    }

    return {
      sprintId: fallbackId,
      sprintName: fallbackName,
      startDate: rawPacket.startDate || null,
      isWebSquad: Boolean(rawPacket.isWebSquad),
      coreSummary: rawPacket.coreSummary,
      legacyScalarKpis: extractLegacyScalarKpis(rawPacket.kpis),
      charts: stripTasksFromChartObject(rawPacket.charts),
      pinnedMetrics: (Array.isArray(rawPacket.pinnedMetrics)
        ? rawPacket.pinnedMetrics
        : []
      )
        .map((m) => sanitizePinnedMetricForComparison(m))
        .filter(Boolean),
      executiveSummary: { ...baseExec },
    }
  }

  // Caso B: Paquete antiguo que solo trae `kpis` (`adv01..09`) + `charts` + `executiveSummary` sin `coreSummary`
  if (
    rawPacket.kpis &&
    rawPacket.charts &&
    rawPacket.executiveSummary &&
    !Array.isArray(rawPacket.prunedRows) &&
    !Array.isArray(rawPacket.rows)
  ) {
    const synthesizedCore = rawPacket.kpis.kpi01
      ? buildScalarCoreKpisSummary(rawPacket.kpis)
      : synthesizeCoreSummaryFromLegacyPacket(rawPacket)

    return {
      sprintId: fallbackId,
      sprintName: fallbackName,
      startDate: rawPacket.startDate || null,
      isWebSquad: Boolean(rawPacket.isWebSquad),
      coreSummary: synthesizedCore,
      legacyScalarKpis: extractLegacyScalarKpis(rawPacket.kpis),
      charts: stripTasksFromChartObject(rawPacket.charts),
      pinnedMetrics: (Array.isArray(rawPacket.pinnedMetrics)
        ? rawPacket.pinnedMetrics
        : []
      )
        .map((m) => sanitizePinnedMetricForComparison(m))
        .filter(Boolean),
      executiveSummary: { ...rawPacket.executiveSummary },
    }
  }

  // Caso C: Paquete con filas crudas/podadas -> ejecutar `runAllAdvancedMetrics` y desechar filas al 100%
  const candidateRows =
    rawPacket.prunedRows || rawPacket.rows || rawPacket.tasks || []
  const computed = runAllAdvancedMetrics(candidateRows, {
    sprintId: fallbackId,
    sprintName: rawPacket.sprintName || rawPacket.name,
    squadId: rawPacket.squadId || globalConfig?.squadId,
    isWebSquad:
      typeof rawPacket.isWebSquad === 'boolean'
        ? rawPacket.isWebSquad
        : globalConfig?.isWebSquad,
    schemaCatalog: rawPacket.schemaCatalog || rawPacket.columnAvailability,
    complexityWeights:
      rawPacket.complexityWeights || globalConfig?.complexityWeights,
    pinnedRecipes: rawPacket.pinnedRecipes || globalConfig?.pinnedRecipes,
    customRecipeExecutor: globalConfig?.customRecipeExecutor,
  })

  return {
    sprintId: computed.sprintId,
    sprintName: computed.sprintName,
    startDate: rawPacket.startDate || null,
    isWebSquad: computed.isWebSquad,
    coreSummary: computed.coreSummary,
    legacyScalarKpis: extractLegacyScalarKpis(computed.kpis),
    charts: stripTasksFromChartObject(computed.charts),
    pinnedMetrics: computed.pinnedMetrics
      .map((m) => sanitizePinnedMetricForComparison(m))
      .filter(Boolean),
    executiveSummary: computed.executiveSummary,
  }
}

/**
 * Extrae únicamente escalares numéricos de los KPIs avanzados `adv01..adv09`,
 * descartando cualquier arreglo interno `tasks` de `bugsPipeline` o `storyPipeline`.
 *
 * @param {Object} kpis - Objeto `kpis`
 * @returns {Object} Escalares limpios para descriptores históricos
 */
function extractLegacyScalarKpis(kpis = {}) {
  return {
    adv01LeadTime: {
      globalMedianDays: Number(kpis?.adv01LeadTime?.globalMedianDays ?? 0),
      globalAverageDays: Number(kpis?.adv01LeadTime?.globalAverageDays ?? 0),
    },
    adv02Bugs: {
      totalBugs: Number(
        kpis?.adv02Bugs?.totalBugs ?? kpis?.kpi07?.totalReportedBugs ?? 0
      ),
    },
    adv03WeightedImpact: {
      globalEffectivenessPercent: Number(
        kpis?.adv03WeightedImpact?.globalEffectivenessPercent ?? 0
      ),
    },
    adv04MrBottlenecks: {
      globalMedianRetentionHours:
        kpis?.adv04MrBottlenecks?.globalMedianRetentionHours ?? null,
      globalAverageRetentionHours:
        kpis?.adv04MrBottlenecks?.globalAverageRetentionHours ?? null,
    },
    adv05Dependencies: {
      transversalEffortPercent: Number(
        kpis?.adv05Dependencies?.transversalEffortPercent ?? 0
      ),
    },
    adv06Rework: {
      globalReworkRatePercent: Number(
        kpis?.adv06Rework?.globalReworkRatePercent ?? 0
      ),
    },
    adv07ValidationGap: {
      medianGapDays: kpis?.adv07ValidationGap?.medianGapDays ?? null,
      averageGapDays: kpis?.adv07ValidationGap?.averageGapDays ?? null,
    },
    adv08QueueAndOrigin: {
      medianQueueDays: kpis?.adv08QueueAndOrigin?.medianQueueDays ?? null,
      averageQueueDays: kpis?.adv08QueueAndOrigin?.averageQueueDays ?? null,
    },
    adv09Incongruences: {
      totalIncongruent: Number(kpis?.adv09Incongruences?.totalIncongruent ?? 0),
    },
  }
}

/**
 * Sintetiza un `coreSummary` escalar de respaldo cuando se recibe un paquete cacheado
 * anterior a la incorporación de `kpi01..kpi07`.
 *
 * @param {Object} legacyPacket - Paquete previo sin `coreSummary`
 * @returns {Object} Resumen escalar compatible con `CORE_KPI_COMPARISON_DESCRIPTORS`
 */
function synthesizeCoreSummaryFromLegacyPacket(legacyPacket) {
  const exec = legacyPacket?.executiveSummary || {}
  const kpis = legacyPacket?.kpis || {}
  const totalTasks = Number(exec.totalTasksCount ?? 0)
  const completed = Number(exec.completedTasksCount ?? 0)
  const completionPct = Number(exec.completionRatePercent ?? 0)
  const totalBugs = Number(kpis?.adv02Bugs?.totalBugs ?? exec.totalBugsCount ?? 0)
  const resolvedBugs = Number(kpis?.adv02Bugs?.resolvedBugsCount ?? 0)

  return {
    totalDeliverableTasks: totalTasks,
    rawCsvRowCount: totalTasks,
    containerEpicsExcludedCount: 0,
    kpi01GeneralProgressPercent: Number(
      exec.generalProgressPercent ?? completionPct
    ),
    kpi01ComplexityWeightedPercent: Number(
      exec.weightedEffectivenessPercent ?? completionPct
    ),
    kpi01MedianProgressPercent: completionPct,
    kpi01StdDevProgressPercent: 0,
    kpi01ActiveTasksCount: completed,
    kpi01CompletedTasksCount: completed,
    kpi02ReadyToDeliverCount: completed,
    kpi02ReadyToDeliverPercent: Number(
      exec.readyToDeliverPercent ?? completionPct
    ),
    kpi02ApprovedCount: completed,
    kpi02ReadyForQaCount: 0,
    kpi02PrApprovedCount: 0,
    kpi02StatusCountsByKey: {},
    kpi03TotalInPostDevQueue: Number(exec.waitingValidationQueueCount ?? 0),
    kpi03AverageWaitDays:
      typeof exec.postDevValidationGapDays === 'number'
        ? exec.postDevValidationGapDays
        : null,
    kpi03MedianWaitDays:
      typeof exec.postDevValidationGapMedianDays === 'number'
        ? exec.postDevValidationGapMedianDays
        : null,
    kpi03MrCoverageStatus: 'SIN_DATOS_CSV',
    kpi03MrCoveragePercent: null,
    kpi03ComplexityDataMissing: false,
    kpi04IsHoursEnabled: false,
    kpi04StoppedTasksCount: 0,
    kpi04StoppedPercent: Number(exec.stoppedImpedimentsPercent ?? 0),
    kpi04CriticalTasksCount: 0,
    kpi04CriticalPercent: 0,
    kpi04TotalHoursDecimal: null,
    kpi04TotalHoursFormatted: null,
    kpi04ReadyHoursPercent: null,
    kpi05UserStoryPercent: 0,
    kpi05EpicMilestonePercent: 0,
    kpi05TechnicalTaskPercent: 0,
    kpi05BugErrorPercent:
      totalTasks > 0 ? round((totalBugs / totalTasks) * 100, 1) : 0,
    kpi05WorkTypeCounts: {},
    kpi05WorkTypePercents: {},
    kpi06ActiveDevelopersCount: Array.isArray(kpis?.adv03WeightedImpact?.byDeveloper)
      ? kpis.adv03WeightedImpact.byDeveloper.length
      : 0,
    kpi06AverageTeamProgressPercent: Number(
      exec.developerAverageProgressPercent ?? completionPct
    ),
    kpi06AverageTeamBuildDays:
      typeof exec.leadTimeAverageDays === 'number'
        ? exec.leadTimeAverageDays
        : null,
    kpi06UnassignedCount: 0,
    kpi06UnassignedPercent: 0,
    kpi07TotalReportedBugs: totalBugs,
    kpi07ResolvedBugsCount: resolvedBugs,
    kpi07BugResolutionPercent: Number(
      kpis?.adv02Bugs?.resolutionRatePercent ?? 0
    ),
    kpi07OpenBugsCount: Math.max(0, totalBugs - resolvedBugs),
    kpi07CrossSupportCount: 0,
  }
}

/**
 * Clona únicamente las series numéricas (`labels`, `datasets`, `variants`) de un objeto
 * de gráficas para impedir cualquier arrastre accidental de referencias a tareas.
 *
 * @param {Object} charts - Objeto `charts` de un Sprint
 * @returns {Object} Copia limpia de series numéricas
 */
function stripTasksFromChartObject(charts = {}) {
  const cloneDatasetList = (datasets) =>
    Array.isArray(datasets)
      ? datasets.map((ds) => ({
          label: ds.label,
          data: Array.isArray(ds.data) ? ds.data.map((n) => Number(n ?? 0)) : [],
        }))
      : []

  return {
    burndown: {
      totalScopePoints: Number(charts?.burndown?.totalScopePoints ?? 0),
      labels: Array.isArray(charts?.burndown?.labels)
        ? [...charts.burndown.labels]
        : [],
      datasets: cloneDatasetList(charts?.burndown?.datasets),
    },
    doughnut: {
      labels: Array.isArray(charts?.doughnut?.labels)
        ? [...charts.doughnut.labels]
        : [],
      datasets: cloneDatasetList(charts?.doughnut?.datasets),
      variants: charts?.doughnut?.variants
        ? {
            byAgileWorkType: charts.doughnut.variants.byAgileWorkType
              ? {
                  labels: [...(charts.doughnut.variants.byAgileWorkType.labels || [])],
                  data: (charts.doughnut.variants.byAgileWorkType.data || []).map(
                    (n) => Number(n ?? 0)
                  ),
                }
              : null,
          }
        : {},
    },
  }
}

/**
 * ============================================================================
 * Consolidador Comparativo Multi-Sprint (`buildMultiSprintComparisonSummary`)
 * ============================================================================
 * Recibe un arreglo con **2 o más Sprints seleccionados** y devuelve EXCLUSIVAMENTE:
 *   1. Resumen comparativo de los **7 KPIs Core V1** (`coreKpiEvolution`, `coreSummaryBySprint`,
 *      promedios consolidados y deltas $\Delta\%$ de mejora o deterioro entre Sprints).
 *   2. Evolución de **Métricas Fijadas Globales** (`pinnedMetricsEvolution` con promedios y $\Delta\%$).
 *   3. Evolución de KPIs avanzados (`kpiEvolution`, `sprintOverSprintVariations`) por compatibilidad.
 *   4. **Series Comparativas (`Barras | Área | Torta`)** tanto en `comparativeCharts`
 *      (`{ bars, area, doughnut }`) como en `multiSprintCharts`
 *      (`{ barComparisonBySprint, areaComparison, burndownComparison, pieConsolidated }`).
 *
 * REGLA INQUEBRANTABLE:
 *   Omite al 100% cualquier listado detallado o crudo de tareas de ClickUp (`rows`, `tasks`,
 *   nombres de tickets individuales o URLs de ClickUp).
 *
 * @param {Array<Object>} sprintsPacketsArray - Arreglo con 2 o más paquetes de Sprints
 * @param {Object} [config={}] - Opciones de ponderación o recetas fijadas globales
 * @returns {Object} Resumen ejecutivo comparativo 100% libre de listados de tareas
 */
export function buildMultiSprintComparisonSummary(
  sprintsPacketsArray = [],
  config = {}
) {
  const safeInputArray = Array.isArray(sprintsPacketsArray)
    ? sprintsPacketsArray
    : []

  const normalizedPackets = safeInputArray
    .map((pkt, idx) => normalizeSprintComparisonPacket(pkt, idx, config))
    .filter(Boolean)

  const allHaveValidStartDate =
    normalizedPackets.length >= 2 &&
    normalizedPackets.every(
      (pkt) => pkt.startDate && !Number.isNaN(new Date(pkt.startDate).getTime())
    )

  const orderedPackets = allHaveValidStartDate
    ? [...normalizedPackets].sort(
        (a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime()
      )
    : normalizedPackets

  // Salvaguarda cuando se seleccionan menos de 2 Sprints
  if (orderedPackets.length < 2) {
    const emptyCharts = {
      bars: { chartType: 'bar', labels: [], datasets: [] },
      area: { chartType: 'line', labels: [], datasets: [] },
      doughnut: { chartType: 'doughnut', labels: [], datasets: [] },
    }
    return {
      isValidComparison: false,
      includesRawClickUpTasks: false,
      minimumRequiredSprints: 2,
      selectedSprintsCount: orderedPackets.length,
      message:
        'Seleccione al menos 2 Sprints para construir el Resumen Ejecutivo Comparativo.',
      sprintsMetadata: orderedPackets.map((pkt, idx) => ({
        orderIndex: idx + 1,
        sprintId: pkt.sprintId,
        sprintName: pkt.sprintName,
        totalTasksCount: pkt.coreSummary.totalDeliverableTasks,
      })),
      executiveSummary: null,
      coreKpiEvolution: {},
      kpiEvolution: {},
      sprintOverSprintVariations: [],
      pinnedMetricsEvolution: [],
      comparativeCharts: emptyCharts,
      multiSprintCharts: {
        burndownComparison: {
          labels: [...NORMALIZED_BURNDOWN_MILESTONES],
          datasets: [],
        },
        areaComparison: emptyCharts.area,
        pieConsolidated: emptyCharts.doughnut,
        barComparisonBySprint: emptyCharts.bars,
      },
      aiAgentContextPhase2: {
        schemaVersion: '1.0-phase2-ready',
        includesRawClickUpTasks: false,
        ready: false,
      },
    }
  }

  // 1. Metadatos escalares compactos por Sprint (CERO tareas individuales)
  const sprintsMetadata = orderedPackets.map((pkt, idx) => ({
    orderIndex: idx + 1,
    sprintId: pkt.sprintId,
    sprintName: pkt.sprintName,
    isWebSquad: pkt.isWebSquad,
    totalTasksCount: pkt.coreSummary.totalDeliverableTasks,
    completedTasksCount: pkt.coreSummary.kpi01CompletedTasksCount,
    completionRatePercent: pkt.executiveSummary.completionRatePercent,
    generalProgressPercent: pkt.coreSummary.kpi01GeneralProgressPercent,
    readyToDeliverPercent: pkt.coreSummary.kpi02ReadyToDeliverPercent,
    postDevAverageWaitDays: pkt.coreSummary.kpi03AverageWaitDays,
    stoppedImpedimentsPercent: pkt.coreSummary.kpi04StoppedPercent,
    criticalTasksCount: pkt.coreSummary.kpi04CriticalTasksCount,
    webTotalHoursDecimal: pkt.coreSummary.kpi04TotalHoursDecimal,
    webTotalHoursFormatted: pkt.coreSummary.kpi04TotalHoursFormatted,
    webReadyHoursPercent: pkt.coreSummary.kpi04ReadyHoursPercent,
    userStorySharePercent: pkt.coreSummary.kpi05UserStoryPercent,
    developerAverageProgressPercent:
      pkt.coreSummary.kpi06AverageTeamProgressPercent,
    developerAverageBuildDays: pkt.coreSummary.kpi06AverageTeamBuildDays,
    totalReportedBugs: pkt.coreSummary.kpi07TotalReportedBugs,
    bugResolutionPercent: pkt.coreSummary.kpi07BugResolutionPercent,
    crossSupportBugsCount: pkt.coreSummary.kpi07CrossSupportCount,
    approvedWeightedPoints: pkt.executiveSummary.approvedWeightedPoints,
    bugsWeightedPoints: pkt.executiveSummary.bugsWeightedPoints,
    netCleanWeightedPoints: pkt.executiveSummary.netCleanWeightedPoints,
  }))

  // 2. Evolución comparativa, promedios y deltas Δ % de los 7 KPIs Core V1
  const coreKpiEvolution = {}
  const coreConsolidatedAverages = {}
  const coreFirstToLastVariations = {}
  let corePositiveTrendsCount = 0
  let coreNegativeTrendsCount = 0

  for (const descriptor of CORE_KPI_COMPARISON_DESCRIPTORS) {
    const valuesBySprint = orderedPackets.map((pkt) => {
      const extracted = descriptor.extractValue(pkt)
      return {
        sprintId: pkt.sprintId,
        sprintName: pkt.sprintName,
        value: typeof extracted === 'number' ? round(extracted, 2) : null,
      }
    })

    const validNumbers = valuesBySprint
      .map((item) => item.value)
      .filter((val) => typeof val === 'number' && Number.isFinite(val))

    const averageVal =
      validNumbers.length > 0 ? round(meanBy(validNumbers), 2) : null
    const minVal = validNumbers.length > 0 ? Math.min(...validNumbers) : null
    const maxVal = validNumbers.length > 0 ? Math.max(...validNumbers) : null

    const firstVal = valuesBySprint[0]?.value ?? null
    const lastVal = valuesBySprint[valuesBySprint.length - 1]?.value ?? null
    const netVariation = computeMetricVariation(
      firstVal,
      lastVal,
      descriptor.lowerIsBetter
    )

    if (netVariation.trendSemantic === 'POSITIVE') corePositiveTrendsCount += 1
    if (netVariation.trendSemantic === 'NEGATIVE') coreNegativeTrendsCount += 1

    coreKpiEvolution[descriptor.key] = {
      kpiId: descriptor.kpiId,
      label: descriptor.label,
      unit: descriptor.unit,
      lowerIsBetter: descriptor.lowerIsBetter,
      average: averageVal,
      min: minVal,
      max: maxVal,
      netVariation,
      valuesBySprint,
    }

    coreConsolidatedAverages[descriptor.key] = averageVal
    coreFirstToLastVariations[descriptor.key] = netVariation
  }

  // Mezcla consolidada de las 4 categorías Agile (KPI 05) sin listas de tareas
  const consolidatedWorkTypeTotals = {}
  for (const workType of OFFICIAL_AGILE_WORK_TYPES) {
    consolidatedWorkTypeTotals[workType.label] = sumBy(
      orderedPackets,
      (pkt) => Number(pkt.coreSummary.kpi05WorkTypeCounts?.[workType.label] ?? 0)
    )
  }

  // 3. Evolución de descriptores históricos (`adv01..adv09`) fusionada en `kpiEvolution`
  const kpiEvolution = { ...coreKpiEvolution }
  const consolidatedAverages = { ...coreConsolidatedAverages }
  const firstToLastVariations = { ...coreFirstToLastVariations }

  for (const descriptor of LEGACY_ADV_COMPARISON_DESCRIPTORS) {
    const valuesBySprint = orderedPackets.map((pkt) => ({
      sprintId: pkt.sprintId,
      sprintName: pkt.sprintName,
      value: round(descriptor.extractValue(pkt.legacyScalarKpis), 2),
    }))

    const numericValues = valuesBySprint.map((item) => item.value)
    const averageVal = round(meanBy(valuesBySprint, 'value'), 2)
    const minVal = Math.min(...numericValues)
    const maxVal = Math.max(...numericValues)
    const netVariation = computeMetricVariation(
      numericValues[0],
      numericValues[numericValues.length - 1],
      descriptor.lowerIsBetter
    )

    kpiEvolution[descriptor.key] = {
      kpiId: descriptor.kpiId,
      label: descriptor.label,
      unit: descriptor.unit,
      lowerIsBetter: descriptor.lowerIsBetter,
      average: averageVal,
      min: minVal,
      max: maxVal,
      netVariation,
      valuesBySprint,
    }

    consolidatedAverages[descriptor.key] = averageVal
    firstToLastVariations[descriptor.key] = netVariation
  }

  consolidatedAverages.approvedWeightedPoints = round(
    meanBy(sprintsMetadata, 'approvedWeightedPoints'),
    2
  )
  consolidatedAverages.completionRatePercent = round(
    meanBy(sprintsMetadata, 'completionRatePercent'),
    1
  )

  // 4. Deltas paso a paso entre Sprints consecutivos (`Sprint N-1 -> Sprint N`)
  const sprintOverSprintVariations = []
  for (let i = 1; i < orderedPackets.length; i += 1) {
    const prevSprint = orderedPackets[i - 1]
    const currSprint = orderedPackets[i]

    const coreKpiDeltas = {}
    for (const descriptor of CORE_KPI_COMPARISON_DESCRIPTORS) {
      coreKpiDeltas[descriptor.key] = computeMetricVariation(
        descriptor.extractValue(prevSprint),
        descriptor.extractValue(currSprint),
        descriptor.lowerIsBetter
      )
    }

    const kpiDeltas = { ...coreKpiDeltas }
    for (const descriptor of LEGACY_ADV_COMPARISON_DESCRIPTORS) {
      kpiDeltas[descriptor.key] = computeMetricVariation(
        descriptor.extractValue(prevSprint.legacyScalarKpis),
        descriptor.extractValue(currSprint.legacyScalarKpis),
        descriptor.lowerIsBetter
      )
    }

    const progressVariation = coreKpiDeltas.kpi01GeneralProgress
    const velocityVariation = computeMetricVariation(
      prevSprint.executiveSummary.approvedWeightedPoints,
      currSprint.executiveSummary.approvedWeightedPoints,
      false
    )

    sprintOverSprintVariations.push({
      pairLabel: `${prevSprint.sprintName} -> ${currSprint.sprintName}`,
      fromSprintId: prevSprint.sprintId,
      fromSprintName: prevSprint.sprintName,
      toSprintId: currSprint.sprintId,
      toSprintName: currSprint.sprintName,
      progressVariation,
      velocityVariation,
      coreKpiDeltas,
      kpiDeltas,
    })
  }

  // 5. Evolución comparativa de Métricas Fijadas Globales (`isPinnedGlobal`)
  const pinnedIdsMap = new Map()
  for (const pkt of orderedPackets) {
    for (const pinned of pkt.pinnedMetrics || []) {
      const key = pinned.recipeId || pinned.name
      if (!key) continue
      if (!pinnedIdsMap.has(key)) {
        pinnedIdsMap.set(key, {
          recipeId: pinned.recipeId || key,
          name: pinned.name || key,
          dimensionField: pinned.dimensionField || 'Status',
          aggregationType: pinned.aggregationType || 'count',
          unitType: pinned.unitType || 'count',
          preferredChartType: pinned.preferredChartType || 'bar',
          valuesBySprint: [],
        })
      }
    }
  }

  const pinnedMetricsEvolution = []
  for (const [key, entry] of pinnedIdsMap.entries()) {
    for (const pkt of orderedPackets) {
      const matched = (pkt.pinnedMetrics || []).find(
        (m) => (m.recipeId || m.name) === key
      )
      entry.valuesBySprint.push({
        sprintId: pkt.sprintId,
        sprintName: pkt.sprintName,
        value: Number(matched?.headlineValue ?? 0),
      })
    }

    const stepVariations = []
    for (let i = 1; i < entry.valuesBySprint.length; i += 1) {
      stepVariations.push({
        fromSprintId: entry.valuesBySprint[i - 1].sprintId,
        toSprintId: entry.valuesBySprint[i].sprintId,
        ...computeMetricVariation(
          entry.valuesBySprint[i - 1].value,
          entry.valuesBySprint[i].value,
          false
        ),
      })
    }

    const firstVal = entry.valuesBySprint[0]?.value ?? 0
    const lastVal =
      entry.valuesBySprint[entry.valuesBySprint.length - 1]?.value ?? 0

    pinnedMetricsEvolution.push({
      ...entry,
      averageValue: round(meanBy(entry.valuesBySprint, 'value'), 2),
      netVariation: computeMetricVariation(firstVal, lastVal, false),
      stepVariations,
    })
  }

  // ==========================================================================
  // 6. SERIES GRÁFICAS COMPARATIVAS (`Barras | Área | Torta`) — CERO TAREAS
  // ==========================================================================
  const sprintLabels = orderedPackets.map((pkt) => pkt.sprintName)

  // 6.A. Modalidad BARRAS: Comparativa directa de los KPIs Core por Sprint
  const barsSeries = {
    chartType: 'bar',
    labels: sprintLabels,
    datasets: [
      {
        label: 'Avance General (%)',
        data: orderedPackets.map(
          (pkt) => pkt.coreSummary.kpi01GeneralProgressPercent
        ),
        backgroundColor: EPIC_CHART_PALETTE.lime,
        borderRadius: 6,
      },
      {
        label: 'Listo para Entregar (%)',
        data: orderedPackets.map(
          (pkt) => pkt.coreSummary.kpi02ReadyToDeliverPercent
        ),
        backgroundColor: EPIC_CHART_PALETTE.cyan,
        borderRadius: 6,
      },
      {
        label: 'Tareas Frenadas (%)',
        data: orderedPackets.map((pkt) => pkt.coreSummary.kpi04StoppedPercent),
        backgroundColor: EPIC_CHART_PALETTE.rose,
        borderRadius: 6,
      },
      {
        label: 'Resolución de Bugs (%)',
        data: orderedPackets.map(
          (pkt) => pkt.coreSummary.kpi07BugResolutionPercent
        ),
        backgroundColor: EPIC_CHART_PALETTE.emerald,
        borderRadius: 6,
      },
    ],
  }

  // Variante de barras compatible con `multiSprintCharts.barComparisonBySprint`
  const barComparisonBySprint = {
    chartType: 'bar',
    labels: sprintLabels,
    datasets: [
      ...barsSeries.datasets,
      {
        label: 'Puntos Aprobados',
        data: orderedPackets.map(
          (pkt) => pkt.executiveSummary.approvedWeightedPoints
        ),
        backgroundColor: EPIC_CHART_PALETTE.sky,
        borderRadius: 6,
      },
    ],
  }

  // 6.B. Modalidad ÁREA: Evolución suavizada con relleno entre los Sprints seleccionados
  const areaComparison = {
    chartType: 'line',
    labels: sprintLabels,
    datasets: [
      {
        label: 'Evolución Avance General (%)',
        data: orderedPackets.map(
          (pkt) => pkt.coreSummary.kpi01GeneralProgressPercent
        ),
        borderColor: EPIC_CHART_PALETTE.cyan,
        backgroundColor: EPIC_CHART_PALETTE.cyanSoft,
        borderWidth: 2.5,
        pointRadius: 3.5,
        fill: true,
        tension: 0.35,
      },
      {
        label: 'Evolución Listo para Entregar (%)',
        data: orderedPackets.map(
          (pkt) => pkt.coreSummary.kpi02ReadyToDeliverPercent
        ),
        borderColor: EPIC_CHART_PALETTE.lime,
        backgroundColor: EPIC_CHART_PALETTE.limeSoft,
        borderWidth: 2.5,
        pointRadius: 3.5,
        fill: true,
        tension: 0.35,
      },
      {
        label: 'Evolución Ritmo por Desarrollador (%)',
        data: orderedPackets.map(
          (pkt) => pkt.coreSummary.kpi06AverageTeamProgressPercent
        ),
        borderColor: EPIC_CHART_PALETTE.emerald,
        backgroundColor: EPIC_CHART_PALETTE.emeraldSoft,
        borderWidth: 2,
        pointRadius: 3,
        fill: true,
        tension: 0.35,
      },
    ],
  }

  // Curvas Burndown superpuestas preservadas para pestañas históricas
  const maxInitialScope = Math.max(
    ...orderedPackets.map((pkt) => Number(pkt.executiveSummary.totalScopePoints || 0)),
    0
  )
  const idealReferenceDataset = {
    label: 'Referencia Ideal Promedio',
    data: NORMALIZED_BURNDOWN_MILESTONES.map((_, idx) =>
      round(
        Math.max(
          0,
          maxInitialScope -
            (maxInitialScope * idx) / (NORMALIZED_BURNDOWN_MILESTONES.length - 1)
        ),
        2
      )
    ),
    borderColor: EPIC_CHART_PALETTE.slate,
    backgroundColor: 'transparent',
    borderDash: [6, 4],
    borderWidth: 1.8,
    pointRadius: 2,
    tension: 0,
  }

  const sprintBurndownDatasets = orderedPackets.map((pkt, idx) => {
    const rawActualSeries = pkt.charts?.burndown?.datasets?.[1]?.data || []
    const alignedData = interpolateSeriesToMilestones(
      rawActualSeries,
      NORMALIZED_BURNDOWN_MILESTONES.length,
      pkt.executiveSummary.totalScopePoints || 0
    )
    const color =
      MULTI_SPRINT_SERIES_COLORS[idx % MULTI_SPRINT_SERIES_COLORS.length]

    return {
      label: pkt.sprintName,
      data: alignedData,
      borderColor: color,
      backgroundColor: 'transparent',
      borderWidth: 2.5,
      pointRadius: 3,
      tension: 0.3,
    }
  })

  const burndownComparison = {
    chartType: 'line',
    labels: [...NORMALIZED_BURNDOWN_MILESTONES],
    datasets: [idealReferenceDataset, ...sprintBurndownDatasets],
  }

  // 6.C. Modalidad TORTA: Consolidado Multi-Sprint por Estado (QA separado de Revisión/PR Aprobado) y por Categoría Agile
  const consolidatedStatusTotals = [0, 0, 0, 0, 0, 0]
  for (const pkt of orderedPackets) {
    const sliceValues = pkt.charts?.doughnut?.datasets?.[0]?.data || []
    if (sliceValues.length >= 6) {
      for (let i = 0; i < 6; i += 1) {
        consolidatedStatusTotals[i] += Number(sliceValues[i] || 0)
      }
    } else if (sliceValues.length === 5) {
      // Compatibilidad con snapshots previos de 5 segmentos
      consolidatedStatusTotals[0] += Number(sliceValues[0] || 0)
      consolidatedStatusTotals[3] += Number(sliceValues[1] || 0)
      consolidatedStatusTotals[2] += Number(sliceValues[2] || 0)
      consolidatedStatusTotals[4] += Number(sliceValues[3] || 0)
      consolidatedStatusTotals[5] += Number(sliceValues[4] || 0)
    }
  }

  const pieConsolidated = {
    chartType: 'doughnut',
    labels: [
      'Aprobado / Cerrado',
      'Listo QA / En QA',
      'En Revisión / PR Aprob.',
      'En Desarrollo',
      'Rechazado',
      'Pendiente / Backlog',
    ],
    datasets: [
      {
        label: 'Consolidado Multi-Sprint por Estado',
        data: consolidatedStatusTotals,
        backgroundColor: [
          EPIC_CHART_PALETTE.emerald,
          '#14B8A6',
          EPIC_CHART_PALETTE.amber,
          EPIC_CHART_PALETTE.cyan,
          EPIC_CHART_PALETTE.rose,
          EPIC_CHART_PALETTE.slate,
        ],
        borderColor: EPIC_CHART_PALETTE.darkBorder,
        borderWidth: 2,
      },
    ],
    variants: {
      byAgileWorkType: {
        labels: OFFICIAL_AGILE_WORK_TYPES.map((t) => t.label),
        data: OFFICIAL_AGILE_WORK_TYPES.map(
          (t) => consolidatedWorkTypeTotals[t.label] || 0
        ),
        backgroundColor: OFFICIAL_AGILE_WORK_TYPES.map((t) => t.colorHex),
      },
    },
  }

  // Tendencia global de salud ejecutiva basada en los 7 KPIs Core V1
  let overallHealthTrend = 'STABLE'
  if (corePositiveTrendsCount > coreNegativeTrendsCount) {
    overallHealthTrend = 'IMPROVING'
  } else if (coreNegativeTrendsCount > corePositiveTrendsCount) {
    overallHealthTrend = 'DEGRADING'
  }

  const executiveTotals = {
    totalSprintsCompared: orderedPackets.length,
    totalTasksEvaluated: sumBy(sprintsMetadata, 'totalTasksCount'),
    totalCompletedTasks: sumBy(sprintsMetadata, 'completedTasksCount'),
    totalApprovedWeightedPoints: sumBy(sprintsMetadata, 'approvedWeightedPoints'),
    totalBugsReported: sumBy(sprintsMetadata, 'totalReportedBugs'),
    totalCrossSupportBugs: sumBy(sprintsMetadata, 'crossSupportBugsCount'),
    totalNetCleanWeightedPoints: sumBy(sprintsMetadata, 'netCleanWeightedPoints'),
    consolidatedAgileWorkTypes: consolidatedWorkTypeTotals,
  }

  const executiveSummary = {
    overallHealthTrend,
    positiveKpiTrendsCount: corePositiveTrendsCount,
    negativeKpiTrendsCount: coreNegativeTrendsCount,
    totals: executiveTotals,
    coreAverages: coreConsolidatedAverages,
    averages: consolidatedAverages,
    coreFirstToLastVariations,
    firstToLastVariations,
  }

  const detectedAlerts = CORE_KPI_COMPARISON_DESCRIPTORS.filter(
    (desc) => coreFirstToLastVariations[desc.key]?.trendSemantic === 'NEGATIVE'
  ).map((desc) => ({
    kpiId: desc.kpiId,
    label: desc.label,
    percentageVariation: coreFirstToLastVariations[desc.key].percentageVariation,
    latestValue: coreFirstToLastVariations[desc.key].currentValue,
    unit: desc.unit,
  }))

  const aiAgentContextPhase2 = {
    schemaVersion: '1.1-core7-phase2-ready',
    includesRawClickUpTasks: false,
    ready: true,
    sprintsCompared: sprintLabels,
    overallHealthTrend,
    consolidatedAverages: coreConsolidatedAverages,
    netPercentageVariations: Object.fromEntries(
      Object.entries(coreFirstToLastVariations).map(([key, val]) => [
        key,
        val.percentageVariation,
      ])
    ),
    detectedAlerts,
  }

  return {
    isValidComparison: true,
    includesRawClickUpTasks: false,
    selectedSprintsCount: orderedPackets.length,
    computedAt: new Date().toISOString(),
    sprintsMetadata,
    executiveSummary,
    coreKpiEvolution,
    kpiEvolution,
    sprintOverSprintVariations,
    pinnedMetricsEvolution,
    comparativeCharts: {
      bars: barsSeries,
      area: areaComparison,
      doughnut: pieConsolidated,
    },
    multiSprintCharts: {
      barComparisonBySprint,
      areaComparison,
      burndownComparison,
      pieConsolidated,
    },
    aiAgentContextPhase2,
  }
}

/**
 * Fachada inmutable del Orquestador del Motor de Métricas EPIC (Core V1 + Avanzadas).
 */
export const MetricsEngineOrchestrator = Object.freeze({
  runAllSprintKpis,
  runAllAdvancedMetrics,
  buildMultiSprintComparisonSummary,
  resolveColumnAvailabilityMetadata,
  computeMetricVariation,
  CORE_KPI_COMPARISON_DESCRIPTORS,
})

export default MetricsEngineOrchestrator
