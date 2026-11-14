/**
 * ============================================================================
 * Orquestador de Aplicación: MetricsEngineOrchestrator.js
 * Capa: Application / Metrics
 * Descripción:
 *   Fachada central de coordinación del motor analítico de EPIC.
 *   Unifica la ejecución de los 8 KPIs avanzados (Parte 1 y Parte 2), las recetas
 *   personalizadas fijadas (`isPinnedGlobal`) y los datasets multigráficos de `Chart.js`.
 *
 *    Capacidades Principales:
 *   1. `runAllAdvancedMetrics(prunedRows, config)`:
 *      Procesa integralmente un Sprint individual produciendo sus 8 KPIs, series
 *      multigráficas (`burndown`, `doughnut`, `bar`), métricas fijadas y resumen ejecutivo.
 *
 *   2. `buildMultiSprintComparisonSummary(sprintsPacketsArray, config)`:
 *      Recibe 2 o más paquetes de Sprints seleccionados por el usuario y construye
 *      EXCLUSIVAMENTE el Resumen Ejecutivo Comparativo (promedios consolidados,
 *      variaciones porcentuales Sprint vs. Sprint, evolución histórica de los 8 KPIs
 *      y métricas fijadas) junto con `multiSprintCharts: { burndownComparison,
 *      pieConsolidated, barComparisonBySprint }`.
 *
 *   REGLA ARQUITECTÓNICA INQUEBRANTABLE:
 *      `buildMultiSprintComparisonSummary` OMITE AL 100% cualquier listado detallado
 *      de tareas crudas de ClickUp (`rows`, `tasks`, descripciones o links individuales)
 *      para mantener el modal comparativo ultrarrápido, liviano en memoria y listo
 *      para inyectarse al Agente de IA Ejecutivo en la Fase 2.
 * ============================================================================
 */

import { groupBy, meanBy, round, sumBy } from 'lodash-es'
import {
  AGGREGATION_TYPES,
  FILTER_OPERATORS,
} from '../../domain/recipes/CustomMetricRecipe.js'
import {
  DEFAULT_COMPLEXITY_WEIGHTS,
  extractSprintNameFromClickUpRows,
} from '../../domain/schema/clickupSchemaConstants.js'
import { isEpicMilestoneTask } from '../../domain/schema/clickupStatusVocabulary.js'
import { isExcludedDomainColumn } from '../../domain/schema/dateResolutionPolicy.js'
import {
  calculateAdv01LeadTimeByComplexity,
  calculateAdv02IntegralBugMetrics,
  calculateAdv03WeightedDeveloperImpact,
  calculateAdv04MrBottlenecks,
  calculateAdv09IncongruenceMetrics,
} from './CoreAgileMetricsCalculatorPart1.js'
import {
  EPIC_CHART_PALETTE,
  buildSprintMultiChartDatasets,
  calculateAdv05CrossSquadDependencies,
  calculateAdv06ReworkIndexByComplexity,
  calculateAdv07PostDevValidationGap,
  calculateAdv08QueueTimeAndOriginMatrix,
} from './CoreAgileMetricsCalculatorPart2.js'

/**
 * Paleta secuencial libre de tonos morados para diferenciar múltiples Sprints
 * superpuestos en `burndownComparison`.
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
 * Catálogo declarativo de los 8 KPIs maestros para automatizar el cálculo de
 * promedios, evolución temporal y polaridad semántica de variaciones (%).
 */
const KPI_COMPARISON_DESCRIPTORS = Object.freeze([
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
    extractValue: (kpis) => Number(kpis?.adv02Bugs?.totalBugs ?? 0),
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

/**
 * Calcula la variación porcentual y absoluta entre un valor base (`previous`) y uno
 * actual (`current`), asignando significado semántico según si reducir la métrica es positivo.
 *
 * @param {number} previousValue - Valor del Sprint anterior
 * @param {number} currentValue - Valor del Sprint actual
 * @param {boolean} [lowerIsBetter=true] - `true` cuando disminuir el indicador representa mejora
 * @returns {{ previousValue: number, currentValue: number, absoluteDelta: number, percentageVariation: number, trendSemantic: 'POSITIVE'|'NEGATIVE'|'NEUTRAL' }}
 */
export function computeMetricVariation(
  previousValue,
  currentValue,
  lowerIsBetter = true
) {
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

  return {
    previousValue: round(prev, 2),
    currentValue: round(curr, 2),
    absoluteDelta,
    percentageVariation,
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
 * @returns {Object} Resumen numérico escalar y distribución agregada de la receta
 */
function evaluatePinnedRecipeSummary(rows, recipe) {
  const safeRows = Array.isArray(rows) ? rows : []
  const filters = Array.isArray(recipe?.filterCriteria) ? recipe.filterCriteria : []
  const filteredRows = safeRows.filter((row) =>
    filters.every((criterion) => matchesFilterCriterion(row, criterion))
  )

  const dimensionField = String(recipe?.dimensionField || 'Status').trim()
  const targetField = String(recipe?.metricTargetField || '').trim()
  const aggregationType = recipe?.aggregationType || AGGREGATION_TYPES.COUNT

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
    preferredChartType: recipe.preferredChartType || 'bar',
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
 * ============================================================================
 * 1. Ejecución Integral de Métricas para un Sprint Individual
 * ============================================================================
 * Orquesta los 8 KPIs avanzados, construye las 3 modalidades gráficas de `Chart.js`
 * (`burndown`, `doughnut`, `bar`), evalúa métricas fijadas (`pinnedRecipes`) y
 * sintetiza el resumen ejecutivo del Sprint.
 *
 * @param {Array<Object>} prunedRows - Filas sanitizadas y podadas del Sprint
 * @param {Object} [config={}] - Parámetros opcionales de cálculo
 * @param {string} [config.sprintId] - Identificador único del Sprint
 * @param {string} [config.sprintName] - Nombre descriptivo del Sprint
 * @param {Object} [config.complexityWeights] - Pesos personalizados de Complejidad
 * @param {Array<Object>} [config.pinnedRecipes] - Recetas personalizadas fijadas globalmente
 * @param {Function} [config.customRecipeExecutor] - Función externa opcional para evaluar recetas
 * @returns {Object} Paquete analítico completo del Sprint
 */
export function runAllAdvancedMetrics(prunedRows = [], config = {}) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []
  const complexityWeights = {
    ...DEFAULT_COMPLEXITY_WEIGHTS,
    ...(config?.complexityWeights || {}),
  }

  const resolvedSprintName =
    (config?.sprintName && String(config.sprintName).trim()) ||
    extractSprintNameFromClickUpRows(safeRows) ||
    'Sprint Sin Nombre'

  const resolvedSprintId =
    (config?.sprintId && String(config.sprintId).trim()) ||
    `sprint-${resolvedSprintName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

  // Separar tareas oficiales del Sprint de aquellas con inconsistencias de alcance
  const officialRows = safeRows.filter((r) => r && r.isOfficialSprintTask !== false)
  const effectiveRowsForKpis = officialRows.length > 0 ? officialRows : safeRows

  // Ejecución de los 8 KPIs maestros (Parte 1 + Parte 2) sobre tareas válidas/oficiales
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

  // KPI 09: Auditoría e Incongruencias de ClickUp sobre la totalidad del insumo CSV
  const adv09Incongruences = calculateAdv09IncongruenceMetrics(safeRows)

  // Generación de datasets reactivos para Chart.js (Burndown, Doughnut, Barras)
  const charts = buildSprintMultiChartDatasets(effectiveRowsForKpis, { complexityWeights })

  // Evaluación de métricas personalizadas fijadas (isPinnedGlobal)
  const candidateRecipes = Array.isArray(config?.pinnedRecipes)
    ? config.pinnedRecipes.filter((r) => r && r.isPinnedGlobal !== false)
    : []

  const pinnedMetrics = candidateRecipes.map((recipe) => {
    if (typeof config?.customRecipeExecutor === 'function') {
      return config.customRecipeExecutor(safeRows, recipe)
    }
    return evaluatePinnedRecipeSummary(safeRows, recipe)
  })

  // Filtrar contenedores macro (Épicas/Milestones con subtareas) para cómputos de entregables
  const nonEpicRows = effectiveRowsForKpis.filter((row) => {
    if (!row || typeof row !== 'object') return false
    if (!isEpicMilestoneTask(row)) return true
    // Si es una épica sin subtareas en el CSV (huérfana), se incluye como entregable ejecutor directo
    const hasDescendants = Number.isFinite(row.descendantCount) && row.descendantCount > 0
    return !hasDescendants
  })

  // Extracción de distribución de estados desde la dona generada (exclusiva de tareas no épicas)
  const doughnutData = charts.doughnut?.datasets?.[0]?.data || [0, 0, 0, 0, 0]
  const completedTasksCount = Number(doughnutData[0] || 0)
  const completionRatePercent =
    nonEpicRows.length > 0 ? round((completedTasksCount / nonEpicRows.length) * 100, 1) : 0

  const executiveSummary = {
    sprintId: resolvedSprintId,
    sprintName: resolvedSprintName,
    totalTasksCount: nonEpicRows.length,
    completedTasksCount,
    completionRatePercent,
    totalScopePoints: charts.burndown?.totalScopePoints || 0,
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
    sprintId: resolvedSprintId,
    sprintName: resolvedSprintName,
    computedAt: new Date().toISOString(),
    totalTasks: nonEpicRows.length,
    kpis: {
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
    charts,
    pinnedMetrics,
    executiveSummary,
  }
}

/**
 * Normaliza un paquete de entrada de Sprint (ya sea que venga pre-calculado desde
 * caché o contenga filas sanitizadas para evaluar al vuelo), descartando de inmediato
 * cualquier referencia al listado crudo de tareas.
 *
 * @param {Object} rawPacket - Paquete de datos de un Sprint seleccionado
 * @param {number} index - Posición dentro de la selección
 * @param {Object} globalConfig - Configuración compartida opcional
 * @returns {Object|null} Paquete purificado exclusivamente con métricas y series gráficas
 */
function normalizeSprintComparisonPacket(rawPacket, index, globalConfig = {}) {
  if (!rawPacket || typeof rawPacket !== 'object') return null

  // Si ya contiene el objeto kpis y charts pre-computados, reutilizar sin recalcular filas
  if (rawPacket.kpis && rawPacket.charts && rawPacket.executiveSummary) {
    return {
      sprintId: rawPacket.sprintId || rawPacket.id || `sprint-${index + 1}`,
      sprintName:
        rawPacket.sprintName || rawPacket.name || `Sprint ${index + 1}`,
      startDate: rawPacket.startDate || null,
      kpis: rawPacket.kpis,
      charts: rawPacket.charts,
      pinnedMetrics: Array.isArray(rawPacket.pinnedMetrics)
        ? rawPacket.pinnedMetrics
        : [],
      executiveSummary: rawPacket.executiveSummary,
    }
  }

  // Si recibe un paquete con filas crudas/podadas, calcular métricas y desechar las filas
  const candidateRows =
    rawPacket.prunedRows || rawPacket.rows || rawPacket.tasks || []
  const computed = runAllAdvancedMetrics(candidateRows, {
    sprintId: rawPacket.sprintId || rawPacket.id || `sprint-${index + 1}`,
    sprintName: rawPacket.sprintName || rawPacket.name,
    complexityWeights:
      rawPacket.complexityWeights || globalConfig?.complexityWeights,
    pinnedRecipes: rawPacket.pinnedRecipes || globalConfig?.pinnedRecipes,
    customRecipeExecutor: globalConfig?.customRecipeExecutor,
  })

  return {
    sprintId: computed.sprintId,
    sprintName: computed.sprintName,
    startDate: rawPacket.startDate || null,
    kpis: computed.kpis,
    charts: computed.charts,
    pinnedMetrics: computed.pinnedMetrics,
    executiveSummary: computed.executiveSummary,
  }
}

/**
 * ============================================================================
 * 2. Resumen Ejecutivo Comparativo Multi-Sprint (`buildMultiSprintComparisonSummary`)
 * ============================================================================
 * Procesa un arreglo con 2 o más paquetes de Sprints seleccionados por el usuario y
 * devuelve EXCLUSIVAMENTE:
 *   - El **Resumen Ejecutivo Comparativo de Métricas**: promedios consolidados,
 *     variaciones porcentuales Sprint vs. Sprint, evolución histórica de los 8 KPIs
 *     y evolución de las métricas personalizadas fijadas (`isPinnedGlobal`).
 *   - Las **Series Gráficas Comparativas** bajo la estructura exacta:
 *     `multiSprintCharts: { burndownComparison, pieConsolidated, barComparisonBySprint }`.
 *   - Contexto compacto `aiAgentContextPhase2` preparado para conectar el Agente de IA
 *     en la Fase 2.
 *
 * REGLA ESTRICTA DE NEGOCIO Y ARQUITECTURA:
 *   Omite al 100% cualquier listado detallado de tareas de ClickUp (`rows`, `tasks`,
 *   nombres individuales de tickets o enlaces) para preservar máxima fluidez en el
 *   modal comparativo.
 *
 * @param {Array<Object>} sprintsPacketsArray - Arreglo con 2 o más paquetes de Sprints
 * @param {Object} [config={}] - Opciones de ponderación o recetas fijadas globales
 * @returns {Object} Resumen ejecutivo comparativo libre de listados de tareas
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

  // Ordenar cronológicamente si todos los paquetes incluyen fecha de inicio explícita
  const allHaveValidStartDate =
    normalizedPackets.length >= 2 &&
    normalizedPackets.every(
      (pkt) => pkt.startDate && !isNaN(new Date(pkt.startDate).getTime())
    )

  const orderedPackets = allHaveValidStartDate
    ? [...normalizedPackets].sort(
        (a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime()
      )
    : normalizedPackets

  // Salvaguarda cuando se envían menos de 2 Sprints
  if (orderedPackets.length < 2) {
    return {
      isValidComparison: false,
      minimumRequiredSprints: 2,
      selectedSprintsCount: orderedPackets.length,
      message:
        'Seleccione al menos 2 Sprints para construir el Resumen Ejecutivo Comparativo.',
      sprintsMetadata: orderedPackets.map((pkt, idx) => ({
        orderIndex: idx + 1,
        sprintId: pkt.sprintId,
        sprintName: pkt.sprintName,
        totalTasksCount: pkt.executiveSummary.totalTasksCount,
      })),
      executiveSummary: null,
      kpiEvolution: {},
      sprintOverSprintVariations: [],
      pinnedMetricsEvolution: [],
      multiSprintCharts: {
        burndownComparison: { labels: [...NORMALIZED_BURNDOWN_MILESTONES], datasets: [] },
        pieConsolidated: { labels: [], datasets: [] },
        barComparisonBySprint: { labels: [], datasets: [] },
      },
      aiAgentContextPhase2: {
        schemaVersion: '1.0-phase2-ready',
        includesRawClickUpTasks: false,
        ready: false,
      },
    }
  }

  // 1. Metadatos compactos de los Sprints comparados (CERO tareas individuales)
  const sprintsMetadata = orderedPackets.map((pkt, idx) => ({
    orderIndex: idx + 1,
    sprintId: pkt.sprintId,
    sprintName: pkt.sprintName,
    totalTasksCount: pkt.executiveSummary.totalTasksCount,
    completedTasksCount: pkt.executiveSummary.completedTasksCount,
    completionRatePercent: pkt.executiveSummary.completionRatePercent,
    approvedWeightedPoints: pkt.executiveSummary.approvedWeightedPoints,
    bugsWeightedPoints: pkt.executiveSummary.bugsWeightedPoints,
    netCleanWeightedPoints: pkt.executiveSummary.netCleanWeightedPoints,
  }))

  // 2. Evolución histórica y promedios de los 8 KPIs maestros
  const kpiEvolution = {}
  const consolidatedAverages = {}
  const firstToLastVariations = {}

  let positiveTrendsCount = 0
  let negativeTrendsCount = 0

  for (const descriptor of KPI_COMPARISON_DESCRIPTORS) {
    const valuesBySprint = orderedPackets.map((pkt) => ({
      sprintId: pkt.sprintId,
      sprintName: pkt.sprintName,
      value: round(descriptor.extractValue(pkt.kpis), 2),
    }))

    const numericValues = valuesBySprint.map((item) => item.value)
    const averageVal = round(meanBy(valuesBySprint, 'value'), 2)
    const minVal = Math.min(...numericValues)
    const maxVal = Math.max(...numericValues)

    const firstVal = numericValues[0]
    const lastVal = numericValues[numericValues.length - 1]
    const netVariation = computeMetricVariation(
      firstVal,
      lastVal,
      descriptor.lowerIsBetter
    )

    if (netVariation.trendSemantic === 'POSITIVE') positiveTrendsCount += 1
    if (netVariation.trendSemantic === 'NEGATIVE') negativeTrendsCount += 1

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

  // Promedios ejecutivos adicionales de velocidad y completitud
  consolidatedAverages.approvedWeightedPoints = round(
    meanBy(sprintsMetadata, 'approvedWeightedPoints'),
    2
  )
  consolidatedAverages.completionRatePercent = round(
    meanBy(sprintsMetadata, 'completionRatePercent'),
    1
  )

  // 3. Variaciones porcentuales paso a paso (Sprint N-1 vs. Sprint N)
  const sprintOverSprintVariations = []
  for (let i = 1; i < orderedPackets.length; i += 1) {
    const prevSprint = orderedPackets[i - 1]
    const currSprint = orderedPackets[i]

    const kpiDeltas = {}
    for (const descriptor of KPI_COMPARISON_DESCRIPTORS) {
      kpiDeltas[descriptor.key] = computeMetricVariation(
        descriptor.extractValue(prevSprint.kpis),
        descriptor.extractValue(currSprint.kpis),
        descriptor.lowerIsBetter
      )
    }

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
      velocityVariation,
      kpiDeltas,
    })
  }

  // 4. Evolución comparativa de Métricas Personalizadas Fijadas (isPinnedGlobal)
  const pinnedIdsMap = new Map()
  for (const pkt of orderedPackets) {
    for (const pinned of pkt.pinnedMetrics || []) {
      const key = pinned.recipeId || pinned.name
      if (!key) continue
      if (!pinnedIdsMap.has(key)) {
        pinnedIdsMap.set(key, {
          recipeId: pinned.recipeId || key,
          name: pinned.name || key,
          aggregationType: pinned.aggregationType || 'count',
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

    const firstVal = entry.valuesBySprint[0]?.value ?? 0
    const lastVal =
      entry.valuesBySprint[entry.valuesBySprint.length - 1]?.value ?? 0

    pinnedMetricsEvolution.push({
      ...entry,
      averageValue: round(meanBy(entry.valuesBySprint, 'value'), 2),
      netVariation: computeMetricVariation(firstVal, lastVal, false),
    })
  }

  // --------------------------------------------------------------------------
  // 5. Series Gráficas Comparativas (`multiSprintCharts`) listas para Chart.js
  // --------------------------------------------------------------------------

  // 5.A. `burndownComparison`: Curvas restantes alineadas por hito porcentual del Sprint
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
    const color = MULTI_SPRINT_SERIES_COLORS[idx % MULTI_SPRINT_SERIES_COLORS.length]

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

  // 5.B. `pieConsolidated`: Distribución consolidada de estados sumando todos los Sprints seleccionados
  const consolidatedStatusTotals = [0, 0, 0, 0, 0]
  for (const pkt of orderedPackets) {
    const sliceValues = pkt.charts?.doughnut?.datasets?.[0]?.data || []
    for (let i = 0; i < 5; i += 1) {
      consolidatedStatusTotals[i] += Number(sliceValues[i] || 0)
    }
  }

  const pieConsolidated = {
    chartType: 'doughnut',
    labels: [
      'Aprobado / Cerrado',
      'En Desarrollo',
      'En Revisión / QA',
      'Rechazado',
      'Pendiente / Backlog',
    ],
    datasets: [
      {
        label: 'Consolidado Multi-Sprint por Estado',
        data: consolidatedStatusTotals,
        backgroundColor: [
          EPIC_CHART_PALETTE.emerald,
          EPIC_CHART_PALETTE.cyan,
          EPIC_CHART_PALETTE.amber,
          EPIC_CHART_PALETTE.rose,
          EPIC_CHART_PALETTE.slate,
        ],
        borderColor: EPIC_CHART_PALETTE.darkBorder,
        borderWidth: 2,
      },
    ],
  }

  // 5.C. `barComparisonBySprint`: Comparación lado a lado entre cada Sprint seleccionado
  const sprintLabels = orderedPackets.map((pkt) => pkt.sprintName)
  const barComparisonBySprint = {
    chartType: 'bar',
    labels: sprintLabels,
    datasets: [
      {
        label: 'Puntos Aprobados',
        data: orderedPackets.map(
          (pkt) => pkt.executiveSummary.approvedWeightedPoints
        ),
        backgroundColor: EPIC_CHART_PALETTE.lime,
        borderRadius: 6,
      },
      {
        label: 'Puntos en Bugs',
        data: orderedPackets.map((pkt) => pkt.executiveSummary.bugsWeightedPoints),
        backgroundColor: EPIC_CHART_PALETTE.rose,
        borderRadius: 6,
      },
      {
        label: 'Lead Time Prom. (días)',
        data: orderedPackets.map((pkt) => pkt.executiveSummary.leadTimeAverageDays),
        backgroundColor: EPIC_CHART_PALETTE.cyan,
        borderRadius: 6,
      },
      {
        label: 'Retrabajo QA (%)',
        data: orderedPackets.map((pkt) => pkt.executiveSummary.qaReworkRatePercent),
        backgroundColor: EPIC_CHART_PALETTE.amber,
        borderRadius: 6,
      },
    ],
  }

  // Evaluación global de tendencia de salud ejecutiva
  let overallHealthTrend = 'STABLE'
  if (positiveTrendsCount > negativeTrendsCount + 1) {
    overallHealthTrend = 'IMPROVING'
  } else if (negativeTrendsCount > positiveTrendsCount + 1) {
    overallHealthTrend = 'DEGRADING'
  }

  const executiveTotals = {
    totalSprintsCompared: orderedPackets.length,
    totalTasksEvaluated: sumBy(sprintsMetadata, 'totalTasksCount'),
    totalCompletedTasks: sumBy(sprintsMetadata, 'completedTasksCount'),
    totalApprovedWeightedPoints: sumBy(sprintsMetadata, 'approvedWeightedPoints'),
    totalBugsReported: sumBy(
      orderedPackets,
      (pkt) => pkt.executiveSummary.totalBugsCount
    ),
    totalNetCleanWeightedPoints: sumBy(sprintsMetadata, 'netCleanWeightedPoints'),
  }

  const executiveSummary = {
    overallHealthTrend,
    positiveKpiTrendsCount: positiveTrendsCount,
    negativeKpiTrendsCount: negativeTrendsCount,
    totals: executiveTotals,
    averages: consolidatedAverages,
    firstToLastVariations,
  }

  // 6. Estructura limpia preparada para el Agente de IA Ejecutivo en Fase 2
  const detectedAlerts = KPI_COMPARISON_DESCRIPTORS.filter(
    (desc) => firstToLastVariations[desc.key]?.trendSemantic === 'NEGATIVE'
  ).map((desc) => ({
    kpiId: desc.kpiId,
    label: desc.label,
    percentageVariation: firstToLastVariations[desc.key].percentageVariation,
    latestValue: firstToLastVariations[desc.key].currentValue,
    unit: desc.unit,
  }))

  const aiAgentContextPhase2 = {
    schemaVersion: '1.0-phase2-ready',
    includesRawClickUpTasks: false,
    ready: true,
    sprintsCompared: sprintLabels,
    overallHealthTrend,
    consolidatedAverages,
    netPercentageVariations: Object.fromEntries(
      Object.entries(firstToLastVariations).map(([key, val]) => [
        key,
        val.percentageVariation,
      ])
    ),
    detectedAlerts,
  }

  return {
    isValidComparison: true,
    selectedSprintsCount: orderedPackets.length,
    computedAt: new Date().toISOString(),
    sprintsMetadata,
    executiveSummary,
    kpiEvolution,
    sprintOverSprintVariations,
    pinnedMetricsEvolution,
    multiSprintCharts: {
      burndownComparison,
      pieConsolidated,
      barComparisonBySprint,
    },
    aiAgentContextPhase2,
  }
}

/**
 * Fachada inmutable del Orquestador del Motor de Métricas EPIC.
 */
export const MetricsEngineOrchestrator = Object.freeze({
  runAllAdvancedMetrics,
  buildMultiSprintComparisonSummary,
  computeMetricVariation,
})

export default MetricsEngineOrchestrator

