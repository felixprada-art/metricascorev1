/**
 * ============================================================================
 * Calculadora de Aplicación: CoreAgileMetricsCalculatorPart1.js
 * Capa: Application / Metrics
 * Descripción:
 *   Implementa la Parte 1 del motor vectorial de métricas ágiles avanzadas (KPIs 01 al 04)
 *   del sistema EPIC para datos provenientes de exportaciones CSV de ClickUp.
 *
 *   Propósito Arquitectónico:
 *   - Orquestar cálculos estadísticos O(N) apoyándose en `lodash-es` sin mutar
 *     los arreglos de entrada (compatibilidad estricta con `shallowRef` y Web Workers).
 *   - Delegar toda interpretación cronológica a `dateResolutionPolicy.js` de la
 *     capa de Dominio, garantizando que `Due Date` (#11) jamás intervenga en ningún
 *     cálculo de Lead Time, MTTR o retención de revisiones.
 *
 *   Métricas incluidas en este módulo:
 *   1. ADV-01 (`calculateAdv01LeadTimeByComplexity`):
 *      Lead Time Real (`Fecha_Fin_Efectiva - Start Date #12`) particionado por
 *      nivel de Complejidad (`Alta`, `Media`, `Baja`, `Crítica`, `Sin especificar`).
 *   2. ADV-02 (`calculateAdv02IntegralBugMetrics`):
 *      Volumen integral de Bugs (`Task Type === 'Error'`), carga de Bugs por
 *      Desarrollador (`Assignee` #6) y tiempo de resolución individual (MTTR).
 *   3. ADV-03 (`calculateAdv03WeightedDeveloperImpact`):
 *      Balance de Historias `APROBADO` frente a Bugs ponderados estrictamente por
 *      Complejidad (`Alta=3, Media=2, Baja=1`) por cada desarrollador.
 *   4. ADV-04 (`calculateAdv04MrBottlenecks`):
 *      Tiempo de retención (días y horas) y tasa de rechazo por `Aprobador MR (users)` (#38).
 * ============================================================================
 */

import {
  groupBy,
  maxBy,
  meanBy,
  minBy,
  orderBy,
  round,
  sumBy,
} from 'lodash-es'
import { DEFAULT_COMPLEXITY_WEIGHTS } from '../../domain/schema/clickupSchemaConstants.js'
import { moveUnassignedLast } from '../../domain/schema/developerOrdering.js'
import {
  FLOW_STAGE_KEYS,
  hasExitedDevelopmentStatus,
  isBugTask,
  isEpicMilestoneTask,
  isProductionDeliveredStatus,
  isRejectedStatus,
  resolveClickUpStatusDescriptor,
} from '../../domain/schema/clickupStatusVocabulary.js'
import {
  calculateDiffInDays,
  calculateExactDiffInDays,
  parseClickUpDate,
  resolveEffectiveEndDate,
  resolveStartDate,
} from '../../domain/schema/dateResolutionPolicy.js'

/**
 * Niveles canónicos de complejidad soportados en el tablero ClickUp de EPIC.
 */
export const CANONICAL_COMPLEXITY_LEVELS = Object.freeze([
  'Baja',
  'Media',
  'Alta',
  'Crítica',
  'Sin especificar',
])

/**
 * Milisegundos por hora y por día para métricas de precisión horaria en SLA de MRs.
 */
const MS_PER_HOUR = 1000 * 60 * 60
const MS_PER_DAY = MS_PER_HOUR * 24

/**
 * Normaliza el valor del campo 'Complejidad (drop down)' (#39) hacia una de las
 * categorías oficiales (`Alta`, `Media`, `Baja`, `Crítica`, `Sin especificar`).
 *
 * @param {unknown} rawComplexity - Valor crudo del dropdown de complejidad
 * @returns {string} Nivel de complejidad canónico
 */
export function normalizeComplexityLevel(rawComplexity) {
  if (rawComplexity === null || rawComplexity === undefined) {
    return 'Sin especificar'
  }

  const cleaned = String(rawComplexity).trim().toLowerCase()
  if (!cleaned || cleaned === 'none' || cleaned === 'null' || cleaned === '-') {
    return 'Sin especificar'
  }

  if (cleaned.includes('alta') || cleaned === 'high') return 'Alta'
  if (cleaned.includes('media') || cleaned.includes('medio') || cleaned === 'medium') {
    return 'Media'
  }
  if (cleaned.includes('baja') || cleaned.includes('bajo') || cleaned === 'low') {
    return 'Baja'
  }
  if (cleaned.includes('crítica') || cleaned.includes('critica') || cleaned === 'critical') {
    return 'Crítica'
  }

  return 'Sin especificar'
}

/**
 * Extrae una lista deduplicada de nombres individuales desde campos multi-usuario
 * de ClickUp (`Assignee` #6 o `Aprobador MR (users)` #38), limpiando corchetes
 * residuales en caso de recibir filas crudas sin sanitizar previamente.
 *
 * @param {unknown} rawUsersValue - Cadena o arreglo con uno o múltiples usuarios
 * @param {string|null} [emptyFallback='Sin asignar'] - Etiqueta cuando el campo viene vacío (o null para omitir)
 * @returns {Array<string>} Arreglo de nombres de actores individuales
 */
export function extractIndividualActors(rawUsersValue, emptyFallback = 'Sin asignar') {
  if (rawUsersValue === null || rawUsersValue === undefined) {
    return emptyFallback ? [emptyFallback] : []
  }

  const rawList = Array.isArray(rawUsersValue)
    ? rawUsersValue
    : String(rawUsersValue)
        .replace(/[\[\]]/g, '')
        .split(',')

  const actors = rawList
    .map((entry) => String(entry ?? '').trim().replace(/^["']+|["']+$/g, '').trim())
    .filter(Boolean)

  if (actors.length === 0) {
    return emptyFallback ? [emptyFallback] : []
  }

  return Array.from(new Set(actors))
}

/**
 * Determina si una fila corresponde a un Bug según la convención oficial de ClickUp en EPIC.
 * Regla de Negocio: `Task Type === 'Error'` (aceptando insensibilidad a mayúsculas
 * y alias directo `'Bug'` para resiliencia ante variaciones de plantillas).
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {boolean} `true` si la tarea es un registro de Bug/Error
 */
export function isBugTaskRow(row) {
  return isBugTask(row)
}

/**
 * Determina si el estado de una tarea acredita entrega resuelta o cerrada
 * (con soporte opcional a alias externos cuando el CSV no usa 'aprobado').
 *
 * @param {unknown} rawStatus - Valor de la columna 'Status' (#4)
 * @returns {boolean} `true` si está en estado resuelto/cerrado/aprobado
 */
function isResolvedTaskStatus(rawStatus) {
  return isProductionDeliveredStatus(rawStatus, { allowLegacyClosedAliases: true })
}

/**
 * Determina si una tarea cuenta con el único estado oficial ratificado de entrega
 * final a producción en EPIC (`aprobado`). Excluye estrictamente `'pr aprobado'`.
 *
 * @param {unknown} rawStatus - Valor de la columna 'Status' (#4)
 * @returns {boolean} `true` exclusivamente si el estado corresponde a `aprobado`
 */
function isStrictApprovedStatus(rawStatus) {
  return isProductionDeliveredStatus(rawStatus)
}

/**
 * Determina si una tarea registra rechazo actual o histórico (conciliación viernes a viernes)
 * durante el flujo de revisión de código / validación.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {{ isCurrentlyRejected: boolean, wasPreviouslyRejected: boolean, hasRejection: boolean }}
 */
function evaluateTaskRejectionState(row) {
  const isCurrentlyRejected = isRejectedStatus(row?.['Status'])
  const wasPreviouslyRejected = isRejectedStatus(row?.previousStatus)

  return {
    isCurrentlyRejected,
    wasPreviouslyRejected,
    hasRejection: isCurrentlyRejected || wasPreviouslyRejected,
  }
}

/**
 * Calcula la mediana estadística de un arreglo numérico sin mutar el original.
 *
 * @param {Array<number>} values - Valores numéricos
 * @returns {number} Mediana redondeada a 2 decimales (0 si está vacío)
 */
function computeMedian(values) {
  if (!Array.isArray(values) || values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)

  if (sorted.length % 2 === 0) {
    return round((sorted[middle - 1] + sorted[middle]) / 2, 2)
  }
  return round(sorted[middle], 2)
}

/**
 * Resuelve el peso numérico asignado a un nivel de complejidad combinando la
 * configuración personalizada del usuario con `DEFAULT_COMPLEXITY_WEIGHTS`.
 *
 * @param {string} complexityLevel - Nivel normalizado (`Alta`, `Media`, `Baja`, etc.)
 * @param {Object} weightsMap - Mapa de pesos activos
 * @returns {number} Peso positivo (>= 1)
 */
function resolveWeightForComplexity(complexityLevel, weightsMap) {
  const candidate = weightsMap?.[complexityLevel]
  if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
    return candidate
  }

  // Si es 'Crítica' y no se especificó explícitamente, hereda el peso máximo ('Alta')
  if (complexityLevel === 'Crítica') {
    return Number(weightsMap?.Alta ?? DEFAULT_COMPLEXITY_WEIGHTS.Alta ?? 3)
  }

  return Number(
    DEFAULT_COMPLEXITY_WEIGHTS[complexityLevel] ??
      DEFAULT_COMPLEXITY_WEIGHTS['Sin especificar'] ??
      1
  )
}

/**
 * ============================================================================
 * 1. KPI ADV-01: Lead Time Real por Nivel de Complejidad
 * ============================================================================
 * Calcula el tiempo real de ciclo (`Fecha_Fin_Efectiva - Start Date #12`) en días
 * calendario para cada tarea elegible y particiona los resultados según la columna
 * `'Complejidad (drop down)'` (#39) (`Alta`, `Media`, `Baja`, `Crítica`, `Sin especificar`).
 *
 * Reglas de Negocio Inquebrantables:
 *   - La fecha de inicio se obtiene con `resolveStartDate(row)` priorizando `'Start Date'` (#12).
 *   - La fecha de fin efectiva se obtiene con `resolveEffectiveEndDate(row)` priorizando
 *     `'Fecha de Fin (DES) (date)'` (#40) -> `'Date Done'` (#17) -> `'Date Updated'` (#15).
 *   - `'Due Date'` (#11) jamás interviene en el cálculo.
 *   - Si una tarea está explícitamente en estado abierto (`PENDIENTE`, `EN CURSO`, etc.)
 *     y carece tanto de `'Fecha de Fin (DES) (date)'` como de `'Date Done'`, no se asume
 *     `'Date Updated'` como cierre artificial para no sesgar el Lead Time de entregas reales.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Estadísticas globales y partición detallada por Complejidad
 */
export function calculateAdv01LeadTimeByComplexity(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  // Separar Épicas (Milestone) para no distorsionar el Lead Time de tareas de entrega
  const nonEpicRows = safeRows.filter(
    (row) => row && typeof row === 'object' && !isEpicMilestoneTask(row)
  )
  const evaluatedTasks = []

  for (const row of nonEpicRows) {
    const startDate = resolveStartDate(row)
    const effectiveEndDate = resolveEffectiveEndDate(row)
    if (!startDate || !effectiveEndDate) continue

    const hasExplicitCompletionTimestamp = Boolean(
      parseClickUpDate(
        row['Fecha de Fin (DES) (date)'] ||
          row['Fecha de Fin (DES)'] ||
          row['fecha_de_fin_des']
      ) ||
        parseClickUpDate(row['Date Done'] || row['date_done'] || row['Date Closed'])
    )

    const isExplicitlyStillOpen =
      !hasExitedDevelopmentStatus(row['Status']) && !hasExplicitCompletionTimestamp

    if (isExplicitlyStillOpen) {
      continue
    }

    const leadTimeDays = calculateExactDiffInDays(startDate, effectiveEndDate, 2)
    if (leadTimeDays === null) {
      continue
    }

    const complexity = normalizeComplexityLevel(row['Complejidad (drop down)'])

    evaluatedTasks.push({
      taskId: row['Task ID'] ?? null,
      taskName: row['Task Name'] ?? '',
      complexity,
      leadTimeDays,
    })
  }

  const totalEvaluated = evaluatedTasks.length
  const groupedByComplexity = groupBy(evaluatedTasks, 'complexity')

  const byComplexity = {}
  const complexityBreakdown = []

  for (const level of CANONICAL_COMPLEXITY_LEVELS) {
    const bucket = groupedByComplexity[level] || []
    const count = bucket.length
    const avgDays = count > 0 ? round(meanBy(bucket, 'leadTimeDays'), 2) : 0
    const minDays = count > 0 ? minBy(bucket, 'leadTimeDays').leadTimeDays : 0
    const maxDays = count > 0 ? maxBy(bucket, 'leadTimeDays').leadTimeDays : 0
    const percentageShare =
      totalEvaluated > 0 ? round((count / totalEvaluated) * 100, 1) : 0

    const partitionSummary = {
      complexity: level,
      taskCount: count,
      averageDays: avgDays,
      medianDays: computeMedian(bucket.map((item) => item.leadTimeDays)),
      minDays,
      maxDays,
      percentageShare,
    }

    byComplexity[level] = partitionSummary
    complexityBreakdown.push(partitionSummary)
  }

  const globalAverageDays =
    totalEvaluated > 0 ? round(meanBy(evaluatedTasks, 'leadTimeDays'), 2) : 0
  const globalLeadTimes = evaluatedTasks.map((item) => item.leadTimeDays)
  const globalMedianDays = computeMedian(globalLeadTimes)

  const coveragePercent =
    nonEpicRows.length > 0 ? round((totalEvaluated / nonEpicRows.length) * 100, 1) : 0
  const isReliableSample = totalEvaluated >= 5 && coveragePercent >= 30
  const dataReliability =
    totalEvaluated === 0
      ? 'NO_DATA'
      : isReliableSample
        ? 'RELIABLE'
        : 'LOW_CONFIDENCE'

  const reliabilityLabel =
    totalEvaluated === 0
      ? 'Sin fechas registradas'
      : isReliableSample
        ? 'Muestra representativa'
        : 'Muestra no fidedigna / fechas incompletas'

  const reliabilityDescription =
    totalEvaluated === 0
      ? 'No hay tareas con fechas de entrega medibles.'
      : `Evaluadas ${totalEvaluated} de ${nonEpicRows.length} tareas (${coveragePercent}% de cobertura).`

  let semaphoreStatus = 'NO_DATA'
  if (totalEvaluated > 0) {
    if (dataReliability === 'LOW_CONFIDENCE') {
      semaphoreStatus = 'LOW_CONFIDENCE'
    } else if (globalMedianDays <= 4.5) {
      semaphoreStatus = 'OPTIMAL'
    } else if (globalMedianDays <= 6.0) {
      semaphoreStatus = 'WARNING'
    } else {
      semaphoreStatus = 'CRITICAL'
    }
  }

  return {
    kpiId: 'kpi-01',
    totalSprintTasks: safeRows.length,
    totalNonEpicTasks: nonEpicRows.length,
    evaluatedTasksCount: totalEvaluated,
    coveragePercent,
    isReliableSample,
    dataReliability,
    reliabilityLabel,
    reliabilityDescription,
    globalAverageDays,
    medianDays: globalMedianDays,
    globalMedianDays,
    minDays: totalEvaluated > 0 ? minBy(evaluatedTasks, 'leadTimeDays').leadTimeDays : 0,
    maxDays: totalEvaluated > 0 ? maxBy(evaluatedTasks, 'leadTimeDays').leadTimeDays : 0,
    semaphoreStatus,
    byComplexity,
    complexityBreakdown,
  }
}

/**
 * ============================================================================
 * 2. KPI ADV-02: Métricas Integrales de Bugs (Volumen, Por Dev y Resolución)
 * ============================================================================
 * Analiza todas las incidencias cuyo `'Task Type'` sea `'Error'` (o `'Bug'`) en tres ejes:
 *   1. Volumen global del Sprint (reportados, resueltos, abiertos, densidad y críticos).
 *   2. Carga de Bugs asignados por Desarrollador (`'Assignee'` #6).
 *   3. Velocidad de resolución global e individual (MTTR en días calendario) usando
 *      `resolveStartDate` y `resolveEffectiveEndDate`.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Resumen integral de Bugs y desglose por desarrollador
 */
export function calculateAdv02IntegralBugMetrics(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const bugRows = safeRows.filter((row) => isBugTaskRow(row))

  // Detectar universo total de desarrolladores activos en el Sprint para calcular tasa bugs/dev
  const sprintDeveloperSet = new Set()
  for (const row of safeRows) {
    const actors = extractIndividualActors(row?.['Assignee'], null)
    for (const actor of actors) {
      sprintDeveloperSet.add(actor)
    }
  }

  let resolvedBugsCount = 0
  let openBugsCount = 0
  let criticalBugsCount = 0
  const resolvedBugDurations = []
  const developerBugAssignments = []

  // Listados de trazabilidad y desglose de bugs por estado ClickUp
  const approvedBugs = []
  const prApprovedBugs = []
  const codeReviewBugs = []
  const readyForQaBugs = []
  const inQaBugs = []
  const qaQueueBugs = []
  const rejectedBugs = []
  const inProgressBugs = []
  const pausedBugs = []
  const blockedBugs = []
  const backlogBugs = []
  const criticalBugs = []

  for (const bugRow of bugRows) {
    const complexity = normalizeComplexityLevel(bugRow['Complejidad (drop down)'])
    const priorityLower = String(bugRow['Priority'] ?? '').trim().toLowerCase()
    const isCritical =
      complexity === 'Alta' ||
      complexity === 'Crítica' ||
      priorityLower === 'urgent' ||
      priorityLower === 'urgente' ||
      priorityLower === '1'

    if (isCritical) {
      criticalBugsCount += 1
      criticalBugs.push(bugRow)
    }

    // Regla Ratificada: 'Date Done' marca salida de desarrollo, NO aprobación final.
    // Solo 'aprobado' acredita un Bug certificado por QA.
    const isResolved = isStrictApprovedStatus(bugRow['Status'])
    const statusDesc = resolveClickUpStatusDescriptor(bugRow['Status'])

    if (isResolved || statusDesc.key === FLOW_STAGE_KEYS.APPROVED) {
      approvedBugs.push(bugRow)
    } else if (statusDesc.key === FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA) {
      prApprovedBugs.push(bugRow)
    } else if (statusDesc.key === FLOW_STAGE_KEYS.CODE_REVIEW) {
      codeReviewBugs.push(bugRow)
    } else if (statusDesc.key === FLOW_STAGE_KEYS.READY_FOR_QA) {
      readyForQaBugs.push(bugRow)
      qaQueueBugs.push(bugRow)
    } else if (statusDesc.key === FLOW_STAGE_KEYS.IN_QA) {
      inQaBugs.push(bugRow)
      qaQueueBugs.push(bugRow)
    } else if (statusDesc.key === FLOW_STAGE_KEYS.REJECTED) {
      rejectedBugs.push(bugRow)
    } else if (statusDesc.key === FLOW_STAGE_KEYS.IN_DEVELOPMENT) {
      inProgressBugs.push(bugRow)
    } else if (statusDesc.key === FLOW_STAGE_KEYS.PAUSED) {
      pausedBugs.push(bugRow)
    } else if (statusDesc.key === FLOW_STAGE_KEYS.BLOCKED) {
      blockedBugs.push(bugRow)
    } else {
      backlogBugs.push(bugRow)
    }

    let resolutionDays = null
    if (isResolved) {
      resolvedBugsCount += 1
      const start = resolveStartDate(bugRow)
      const end = resolveEffectiveEndDate(bugRow)
      if (start && end) {
        resolutionDays = calculateExactDiffInDays(start, end, 2)
        if (resolutionDays !== null) {
          resolvedBugDurations.push({ resolutionDays })
        }
      }
    } else {
      openBugsCount += 1
    }

    const assignees = extractIndividualActors(bugRow['Assignee'], 'Sin asignar')
    for (const developer of assignees) {
      developerBugAssignments.push({
        developer,
        taskId: bugRow['Task ID'] ?? null,
        taskName: bugRow['Task Name'] ?? '',
        complexity,
        isResolved,
        resolutionDays,
      })
    }
  }

  const groupedByDev = groupBy(developerBugAssignments, 'developer')
  const byDeveloperUnsorted = Object.entries(groupedByDev).map(([developer, items]) => {
    const totalAssigned = items.length
    const resolvedItems = items.filter((item) => item.isResolved)
    const timedItems = resolvedItems.filter(
      (item) => typeof item.resolutionDays === 'number'
    )

    const resolvedCount = resolvedItems.length
    const openCount = totalAssigned - resolvedCount

    return {
      developer,
      totalBugs: totalAssigned,
      resolvedBugs: resolvedCount,
      openBugs: openCount,
      resolutionRatePercent:
        totalAssigned > 0 ? round((resolvedCount / totalAssigned) * 100, 1) : 0,
      averageResolutionDays:
        timedItems.length > 0 ? round(meanBy(timedItems, 'resolutionDays'), 2) : 0,
      medianResolutionDays: computeMedian(timedItems.map((item) => item.resolutionDays)),
      minResolutionDays:
        timedItems.length > 0 ? minBy(timedItems, 'resolutionDays').resolutionDays : 0,
      maxResolutionDays:
        timedItems.length > 0 ? maxBy(timedItems, 'resolutionDays').resolutionDays : 0,
    }
  })

  const byDeveloper = moveUnassignedLast(
    orderBy(
      byDeveloperUnsorted,
      ['totalBugs', 'openBugs', 'developer'],
      ['desc', 'desc', 'asc']
    )
  )

  const developerMap = {}
  for (const devSummary of byDeveloper) {
    developerMap[devSummary.developer] = devSummary
  }

  const totalBugs = bugRows.length
  const totalTasks = safeRows.length
  const activeDevelopersCount =
    sprintDeveloperSet.size > 0
      ? sprintDeveloperSet.size
      : byDeveloper.filter((d) => d.developer !== 'Sin asignar').length

  const timedBugsCount = resolvedBugDurations.length
  const globalAverageResolutionDays =
    timedBugsCount > 0 ? round(meanBy(resolvedBugDurations, 'resolutionDays'), 2) : 0
  const globalMedianResolutionDays = computeMedian(
    resolvedBugDurations.map((item) => item.resolutionDays)
  )

  const resolutionCoveragePercent =
    resolvedBugsCount > 0 ? round((timedBugsCount / resolvedBugsCount) * 100, 1) : 0
  const isReliableResolutionSample =
    timedBugsCount >= 5 && resolutionCoveragePercent >= 40
  const resolutionDataReliability =
    timedBugsCount === 0
      ? 'NO_DATA'
      : isReliableResolutionSample
        ? 'RELIABLE'
        : 'LOW_CONFIDENCE'

  const resolutionReliabilityLabel =
    timedBugsCount === 0
      ? 'Sin fechas de resolución'
      : isReliableResolutionSample
        ? 'Muestra representativa'
        : 'Muestra no fidedigna / fechas de resolución incompletas'

  // Agrupación ejecutiva de bugs por versión de aplicación (App Version)
  const bugsByVersionMap = new Map()
  for (const bugRow of bugRows) {
    const vLabel = bugRow.versionLabel || 'Sin versión'
    if (!bugsByVersionMap.has(vLabel)) {
      bugsByVersionMap.set(vLabel, {
        version: vLabel,
        total: 0,
        approved: 0,
        qaQueue: 0,
        rejected: 0,
        backlog: 0,
        platforms: new Set(),
        tasks: []
      })
    }
    const entry = bugsByVersionMap.get(vLabel)
    entry.total++
    if (bugRow.platform) {
      entry.platforms.add(bugRow.platform)
    }
    if (isStrictApprovedStatus(bugRow['Status'])) {
      entry.approved++
    } else if (isRejectedStatus(bugRow['Status'])) {
      entry.rejected++
    } else {
      const desc = resolveClickUpStatusDescriptor(bugRow['Status'])
      if (desc.key === FLOW_STAGE_KEYS.READY_FOR_QA || desc.key === FLOW_STAGE_KEYS.IN_QA) {
        entry.qaQueue++
      } else {
        entry.backlog++
      }
    }
    entry.tasks.push(bugRow)
  }
  const bugsByVersion = Array.from(bugsByVersionMap.values()).map((entry) => {
    let platform = null
    if (entry.platforms.has('Android & iOS') || (entry.platforms.has('Android') && entry.platforms.has('iOS'))) {
      platform = 'Android & iOS'
    } else if (entry.platforms.has('Android')) {
      platform = 'Android'
    } else if (entry.platforms.has('iOS')) {
      platform = 'iOS'
    } else if (entry.platforms.has('SAE')) {
      platform = 'SAE'
    }
    return {
      version: entry.version,
      total: entry.total,
      approved: entry.approved,
      qaQueue: entry.qaQueue,
      rejected: entry.rejected,
      backlog: entry.backlog,
      platform,
      tasks: entry.tasks
    }
  }).sort((a, b) => b.total - a.total)

  const bugsPipeline = {
    totalBugs,
    approvedCount: approvedBugs.length,
    prApprovedCount: prApprovedBugs.length,
    codeReviewCount: codeReviewBugs.length,
    qaQueueCount: qaQueueBugs.length,
    readyForQaCount: readyForQaBugs.length,
    inQaCount: inQaBugs.length,
    rejectedCount: rejectedBugs.length,
    inProgressCount: inProgressBugs.length,
    backlogCount: backlogBugs.length,
    pausedCount: pausedBugs.length,
    blockedCount: blockedBugs.length,
    criticalCount: criticalBugs.length,
    byVersion: bugsByVersion,
    tasks: {
      approved: approvedBugs,
      prApproved: prApprovedBugs,
      codeReview: codeReviewBugs,
      qaQueue: qaQueueBugs,
      readyForQa: readyForQaBugs,
      inQa: inQaBugs,
      rejected: rejectedBugs,
      inProgress: inProgressBugs,
      backlog: backlogBugs,
      paused: pausedBugs,
      blocked: blockedBugs,
      critical: criticalBugs,
      all: bugRows
    }
  }

  return {
    kpiId: 'kpi-02',
    totalSprintTasks: totalTasks,
    totalBugs,
    resolvedBugsCount,
    openBugsCount,
    criticalBugsCount,
    bugsPipeline,
    resolutionRatePercent:
      totalBugs > 0 ? round((resolvedBugsCount / totalBugs) * 100, 1) : 0,
    openRatePercent: totalBugs > 0 ? round((openBugsCount / totalBugs) * 100, 1) : 0,
    bugDensityPercent: totalTasks > 0 ? round((totalBugs / totalTasks) * 100, 1) : 0,
    bugsPerDeveloperRate:
      activeDevelopersCount > 0 ? round(totalBugs / activeDevelopersCount, 2) : 0,
    globalAverageResolutionDays,
    globalMedianResolutionDays,
    medianResolutionDays: globalMedianResolutionDays,
    timedBugsCount,
    resolutionCoveragePercent,
    isReliableResolutionSample,
    resolutionDataReliability,
    resolutionReliabilityLabel,
    byDeveloper,
    developerMap,
  }
}

/**
 * ============================================================================
 * 3. KPI ADV-03: Impacto Ponderado por Desarrollador (Historias APROBADO vs. Bugs)
 * ============================================================================
 * Contrasta el valor entregado en Historias / Tareas con estado `'APROBADO'` frente
 * a la penalización técnica de los Bugs (`Task Type === 'Error'`) asignados a cada
 * desarrollador (`'Assignee'` #6), ponderando ambos conjuntos según su nivel en
 * `'Complejidad (drop down)'` (#39) (`Alta = 3`, `Media = 2`, `Baja = 1`, `Sin especificar = 1`).
 *
 * Nota de Resiliencia:
 *   Prioriza estrictamente el estado canónico `'APROBADO'` definido en el tablero
 *   EPIC. Si un CSV externo carece por completo de filas con la etiqueta literal
 *   `'APROBADO'` pero contiene tareas resueltas (`'COMPLETADO'`, `'DONE'`, `'CERRADO'`),
 *   habilita un fallback controlado e informa mediante `usedResolvedFallback: true`.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @param {Object} [complexityWeights=DEFAULT_COMPLEXITY_WEIGHTS] - Pesos configurables por nivel
 * @returns {Object} Efectividad global ponderada, puntos por nivel y ranking por desarrollador
 */
export function calculateAdv03WeightedDeveloperImpact(
  rows = [],
  complexityWeights = DEFAULT_COMPLEXITY_WEIGHTS
) {
  const safeRows = Array.isArray(rows) ? rows : []
  const mergedWeights = {
    ...DEFAULT_COMPLEXITY_WEIGHTS,
    ...(complexityWeights && typeof complexityWeights === 'object' ? complexityWeights : {}),
  }

  const nonBugDeliverableRows = safeRows.filter(
    (row) =>
      row &&
      typeof row === 'object' &&
      !isBugTaskRow(row) &&
      !isEpicMilestoneTask(row)
  )
  const hasAnyStrictApproved = nonBugDeliverableRows.some((row) =>
    isStrictApprovedStatus(row['Status'])
  )
  const usedResolvedFallback =
    !hasAnyStrictApproved &&
    nonBugDeliverableRows.some((row) => isResolvedTaskStatus(row['Status']))

  const developerRecords = []
  const pointsByLevel = {
    Baja: 0,
    Media: 0,
    Alta: 0,
    Crítica: 0,
    'Sin especificar': 0,
  }

  let totalApprovedStoriesCount = 0
  let totalApprovedWeightedPoints = 0
  let totalBugsCount = 0
  let totalBugsWeightedPoints = 0

  // Pipeline del ciclo constructivo de Historias / Tareas entregables (excluyendo épicas y bugs)
  let totalDeliverableStoriesCount = 0
  let builtStoriesCount = 0
  let codeReviewStoriesCount = 0
  let prApprovedStoriesCount = 0
  let qaQueueStoriesCount = 0
  let readyForQaStoriesCount = 0
  let inQaStoriesCount = 0
  let inProgressStoriesCount = 0
  let pausedStoriesCount = 0
  let blockedStoriesCount = 0
  let rejectedStoriesCount = 0
  let backlogStoriesCount = 0
  let epicsCount = 0

  // Colecciones de tareas para popover/modal de auditoría directa hacia ClickUp
  const codeReviewTasks = []
  const prApprovedTasks = []
  const readyForQaTasks = []
  const inQaTasks = []
  const qaQueueTasks = []
  const approvedTasks = []
  const inProgressTasks = []
  const pausedTasks = []
  const blockedTasks = []
  const rejectedTasks = []
  const backlogTasks = []
  const deliverableStories = []
  const epicTasks = []

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue

    const complexity = normalizeComplexityLevel(row['Complejidad (drop down)'])
    const weight = resolveWeightForComplexity(complexity, mergedWeights)
    const isBug = isBugTaskRow(row)
    const isEpic = isEpicMilestoneTask(row)
    const isDeliverableStoryOrTask = !isBug && !isEpic
    const isApprovedStory =
      isDeliverableStoryOrTask &&
      (isStrictApprovedStatus(row['Status']) ||
        (usedResolvedFallback && isResolvedTaskStatus(row['Status'])))

    if (isEpic) {
      epicsCount += 1
      epicTasks.push(row)
    }

    if (isDeliverableStoryOrTask) {
      totalDeliverableStoriesCount += 1
      deliverableStories.push(row)
      const statusDesc = resolveClickUpStatusDescriptor(row['Status'])

      if (isApprovedStory || statusDesc.key === FLOW_STAGE_KEYS.APPROVED) {
        builtStoriesCount += 1
        approvedTasks.push(row)
      } else if (statusDesc.key === FLOW_STAGE_KEYS.CODE_REVIEW) {
        codeReviewStoriesCount += 1
        builtStoriesCount += 1
        codeReviewTasks.push(row)
      } else if (statusDesc.key === FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA) {
        prApprovedStoriesCount += 1
        builtStoriesCount += 1
        prApprovedTasks.push(row)
      } else if (statusDesc.key === FLOW_STAGE_KEYS.READY_FOR_QA) {
        readyForQaStoriesCount += 1
        qaQueueStoriesCount += 1
        builtStoriesCount += 1
        readyForQaTasks.push(row)
        qaQueueTasks.push(row)
      } else if (statusDesc.key === FLOW_STAGE_KEYS.IN_QA) {
        inQaStoriesCount += 1
        qaQueueStoriesCount += 1
        builtStoriesCount += 1
        inQaTasks.push(row)
        qaQueueTasks.push(row)
      } else if (statusDesc.key === FLOW_STAGE_KEYS.IN_DEVELOPMENT) {
        inProgressStoriesCount += 1
        inProgressTasks.push(row)
      } else if (statusDesc.key === FLOW_STAGE_KEYS.PAUSED) {
        pausedStoriesCount += 1
        pausedTasks.push(row)
      } else if (statusDesc.key === FLOW_STAGE_KEYS.BLOCKED) {
        blockedStoriesCount += 1
        blockedTasks.push(row)
      } else if (statusDesc.key === FLOW_STAGE_KEYS.REJECTED) {
        rejectedStoriesCount += 1
        rejectedTasks.push(row)
      } else {
        backlogStoriesCount += 1
        backlogTasks.push(row)
      }
    }

    if (isApprovedStory) {
      totalApprovedStoriesCount += 1
      totalApprovedWeightedPoints += weight
      pointsByLevel[complexity] = (pointsByLevel[complexity] || 0) + weight
    } else if (isBug) {
      totalBugsCount += 1
      totalBugsWeightedPoints += weight
    }

    const assignees = extractIndividualActors(row['Assignee'], 'Sin asignar')
    for (const developer of assignees) {
      developerRecords.push({
        developer,
        complexity,
        weight,
        isBug,
        isApprovedStory,
        isAssignedStory: isDeliverableStoryOrTask,
      })
    }
  }

  const groupedByDev = groupBy(developerRecords, 'developer')
  const byDeveloperUnsorted = Object.entries(groupedByDev).map(([developer, items]) => {
    const approvedItems = items.filter((item) => item.isApprovedStory)
    const bugItems = items.filter((item) => item.isBug)
    const allStoryItems = items.filter((item) => item.isAssignedStory)

    const approvedStoriesCount = approvedItems.length
    const approvedWeightedPoints = sumBy(approvedItems, 'weight')
    const bugsCount = bugItems.length
    const bugsWeightedPoints = sumBy(bugItems, 'weight')

    const totalEvaluatedPoints = approvedWeightedPoints + bugsWeightedPoints
    const effectivenessPercent =
      totalEvaluatedPoints > 0
        ? round((approvedWeightedPoints / totalEvaluatedPoints) * 100, 1)
        : 0

    const rawNetBalance = approvedWeightedPoints - bugsWeightedPoints
    const netCleanPoints = Math.max(0, rawNetBalance)

    return {
      developer,
      totalAssignedStoriesCount: allStoryItems.length,
      approvedStoriesCount,
      approvedWeightedPoints,
      bugsCount,
      bugsWeightedPoints,
      netCleanPoints,
      rawNetBalance,
      effectivenessPercent,
    }
  })

  const byDeveloper = moveUnassignedLast(
    orderBy(
      byDeveloperUnsorted,
      ['netCleanPoints', 'approvedWeightedPoints', 'effectivenessPercent'],
      ['desc', 'desc', 'desc']
    )
  )

  const totalCombinedWeighted = totalApprovedWeightedPoints + totalBugsWeightedPoints
  const globalEffectivenessPercent =
    totalCombinedWeighted > 0
      ? round((totalApprovedWeightedPoints / totalCombinedWeighted) * 100, 1)
      : 0

  const netCleanWeightedPoints = Math.max(
    0,
    totalApprovedWeightedPoints - totalBugsWeightedPoints
  )

  // Evaluación de cobertura de la columna 'Complejidad (drop down)' (#39)
  const nonEpicRows = safeRows.filter(
    (row) => row && typeof row === 'object' && !isEpicMilestoneTask(row)
  )
  const totalNonEpicTasks = nonEpicRows.length
  const classifiedTasksCount = nonEpicRows.filter(
    (row) => normalizeComplexityLevel(row['Complejidad (drop down)']) !== 'Sin especificar'
  ).length
  const unclassifiedTasksCount = totalNonEpicTasks - classifiedTasksCount
  const complexityCoveragePercent =
    totalNonEpicTasks > 0
      ? round((classifiedTasksCount / totalNonEpicTasks) * 100, 1)
      : 0
  const isReliableComplexitySample =
    classifiedTasksCount >= 5 && complexityCoveragePercent >= 40
  const complexityDataReliability =
    totalNonEpicTasks === 0
      ? 'NO_DATA'
      : isReliableComplexitySample
        ? 'RELIABLE'
        : 'LOW_CONFIDENCE'
  const complexityReliabilityLabel =
    totalNonEpicTasks === 0
      ? 'Sin tareas para evaluar'
      : isReliableComplexitySample
        ? 'Muestra representativa'
        : 'Muestra no fidedigna / complejidad incompleta'
  const complexityReliabilityDescription =
    totalNonEpicTasks === 0
      ? 'No hay tareas elegibles en el Sprint.'
      : `Complejidad especificada en ${classifiedTasksCount} de ${totalNonEpicTasks} tareas (${complexityCoveragePercent}% de cobertura).`

  const constructionProgressPercent =
    totalDeliverableStoriesCount > 0
      ? round((builtStoriesCount / totalDeliverableStoriesCount) * 100, 1)
      : 0
  const productionDeliveryPercent =
    totalDeliverableStoriesCount > 0
      ? round((totalApprovedStoriesCount / totalDeliverableStoriesCount) * 100, 1)
      : 0

  const storyPipeline = {
    totalStories: totalDeliverableStoriesCount,
    totalHUs: totalDeliverableStoriesCount,
    epicsCount,
    builtStoriesCount,
    codeReviewStoriesCount,
    prApprovedStoriesCount,
    qaQueueStoriesCount,
    readyForQaStoriesCount,
    inQaStoriesCount,
    approvedStoriesCount: totalApprovedStoriesCount,
    approvedInProdStoriesCount: totalApprovedStoriesCount,
    inProgressStoriesCount,
    pausedStoriesCount,
    blockedStoriesCount,
    rejectedStoriesCount,
    backlogStoriesCount,
    constructionProgressPercent,
    productionDeliveryPercent,
    deliveryPercent: productionDeliveryPercent,
    tasks: {
      codeReview: codeReviewTasks,
      prApproved: prApprovedTasks,
      qaQueue: qaQueueTasks,
      readyForQa: readyForQaTasks,
      inQa: inQaTasks,
      approved: approvedTasks,
      inProgress: inProgressTasks,
      paused: pausedTasks,
      blocked: blockedTasks,
      rejected: rejectedTasks,
      backlog: backlogTasks,
      epics: epicTasks,
      deliverable: deliverableStories,
      all: deliverableStories
    }
  }

  return {
    kpiId: 'kpi-03',
    weightsApplied: mergedWeights,
    usedResolvedFallback,
    totalSprintTasks: safeRows.length,
    totalNonEpicTasks,
    classifiedTasksCount,
    unclassifiedTasksCount,
    complexityCoveragePercent,
    isReliableComplexitySample,
    complexityDataReliability,
    complexityReliabilityLabel,
    complexityReliabilityDescription,
    storyPipeline,
    totalApprovedStoriesCount,
    totalApprovedWeightedPoints,
    totalBugsCount,
    totalBugsWeightedPoints,
    netCleanWeightedPoints,
    globalEffectivenessPercent,
    pointsByComplexity: {
      lowMediumPoints:
        (pointsByLevel.Baja || 0) +
        (pointsByLevel.Media || 0) +
        (pointsByLevel['Sin especificar'] || 0),
      highPoints: (pointsByLevel.Alta || 0) + (pointsByLevel.Crítica || 0),
      byLevel: pointsByLevel,
    },
    byDeveloper,
  }
}

/**
 * ============================================================================
 * 4. KPI ADV-04: Cuellos de Botella en Merge Requests por Aprobador MR
 * ============================================================================
 * Evalúa el tiempo de retención en revisión de código (en días y en horas frente
 * al SLA ejecutivo de 24h) y la tasa de rechazo agrupando por cada responsable en
 * `'Aprobador MR (users)'` (#38).
 *
 * Decisiones Operativas y Estadísticas Ratificadas:
 *   - Excluye estrictamente Épicas (`Task Type === 'Milestone'`) de los ciclos de
 *     revisión individual para evitar sesgos macro.
 *   - El tiempo de retención de MR mide exclusivamente la ventana post-desarrollo
 *     (`'Date Done'` o `'Date Closed'` - `'Fecha de Fin (DES)'`). Si `'Fecha de Fin (DES)'`
 *     está vacía o no existe, la retención no se puede determinar (`null`) y NUNCA se
 *     sustituye por el tiempo total de vida de la tarea (`Start Date -> Date Done`)
 *     para no inventar falsas retenciones ni alarmas desproporcionadas.
 *   - Mapea de forma unificada el flujo de PRs en curso según los estados reales de ClickUp:
 *     `'en revision'` (CODE_REVIEW) y `'pr aprobado'` (PR_APPROVED_WAITING_QA).
 *   - Si la columna `'Aprobador MR (users)'` carece de registros suficientes (< 5 items
 *     o < 20% de cobertura), cataloga la muestra como 'LOW_CONFIDENCE'
 *     ("Muestra no fidedigna / datos incompletos"), evitando falsas alarmas de SLA.
 *   - Aplica medianas estrictas como indicador estadístico central.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Métricas de fricción en MR, medianas y estado del flujo de PR
 */
export function calculateAdv04MrBottlenecks(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  // Excluir Épicas/Milestones para no distorsionar las métricas de revisión de tickets
  const nonEpicRows = safeRows.filter(
    (row) => row && typeof row === 'object' && !isEpicMilestoneTask(row)
  )

  let totalMrsEvaluated = 0
  let tasksWithoutApproverCount = 0
  let approvedMrsCount = 0
  let rejectedMrsCount = 0
  let pendingReviewMrsCount = 0

  const approverAssignments = []
  const globalTimedMrs = []

  // Conteo transversal del flujo de PR según los estados reales de ClickUp
  let inReviewCount = 0
  let prApprovedWaitingQaCount = 0
  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue
    const desc = resolveClickUpStatusDescriptor(row['Status'])
    if (desc.key === FLOW_STAGE_KEYS.CODE_REVIEW) {
      inReviewCount += 1
    } else if (desc.key === FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA) {
      prApprovedWaitingQaCount += 1
    }
  }
  const totalInPrPipelineCount = inReviewCount + prApprovedWaitingQaCount
  const prPipelineSummary = {
    inReviewCount,
    prApprovedWaitingQaCount,
    totalInPrPipelineCount,
    statusDescription: `${totalInPrPipelineCount} tickets en flujo de PR (${prApprovedWaitingQaCount} PR aprobado · ${inReviewCount} en revisión)`,
  }

  for (const row of nonEpicRows) {
    const approvers = extractIndividualActors(row['Aprobador MR (users)'], null)
    if (approvers.length === 0) {
      tasksWithoutApproverCount += 1
      continue
    }

    totalMrsEvaluated += 1

    const rejectionState = evaluateTaskRejectionState(row)
    const isApproved =
      !rejectionState.isCurrentlyRejected && isResolvedTaskStatus(row['Status'])
    const isPendingReview = !rejectionState.isCurrentlyRejected && !isApproved

    if (rejectionState.hasRejection) {
      rejectedMrsCount += 1
    }
    if (isApproved) {
      approvedMrsCount += 1
    } else if (isPendingReview) {
      pendingReviewMrsCount += 1
    }

    // Medición rigurosa de ventana de retención en MR:
    // Requiere fecha de fin técnico de desarrollo y fecha de salida de revisión.
    const desFinishDate = parseClickUpDate(
      row['Fecha de Fin (DES) (date)'] ||
        row['Fecha de Fin (DES)'] ||
        row['fecha_de_fin_des']
    )
    const postReviewDate =
      parseClickUpDate(row['Date Done'] || row['date_done']) ||
      parseClickUpDate(row['Date Closed'] || row['date_closed'])

    let retentionDays = null
    let retentionHours = null

    if (
      desFinishDate &&
      postReviewDate &&
      postReviewDate.getTime() >= desFinishDate.getTime()
    ) {
      const diffMs = postReviewDate.getTime() - desFinishDate.getTime()
      retentionHours = round(diffMs / MS_PER_HOUR, 1)
      retentionDays = round(diffMs / MS_PER_DAY, 2)
      globalTimedMrs.push({ retentionDays, retentionHours })
    }

    for (const approver of approvers) {
      approverAssignments.push({
        approver,
        taskId: row['Task ID'] ?? null,
        taskName: row['Task Name'] ?? '',
        hasRejection: rejectionState.hasRejection,
        isCurrentlyRejected: rejectionState.isCurrentlyRejected,
        isApproved,
        isPendingReview,
        retentionDays,
        retentionHours,
      })
    }
  }

  const groupedByApprover = groupBy(approverAssignments, 'approver')
  const byApproverUnsorted = Object.entries(groupedByApprover).map(
    ([approver, items]) => {
      const totalAssignedMrs = items.length
      const rejectedCount = items.filter((item) => item.hasRejection).length
      const approvedCount = items.filter((item) => item.isApproved).length
      const pendingCount = items.filter((item) => item.isPendingReview).length

      const timedItems = items.filter(
        (item) =>
          typeof item.retentionHours === 'number' &&
          typeof item.retentionDays === 'number'
      )

      const averageRetentionHours =
        timedItems.length > 0 ? round(meanBy(timedItems, 'retentionHours'), 1) : null
      const medianRetentionHours =
        timedItems.length > 0
          ? computeMedian(timedItems.map((i) => i.retentionHours))
          : null
      const averageRetentionDays =
        timedItems.length > 0 ? round(meanBy(timedItems, 'retentionDays'), 2) : null
      const medianRetentionDays =
        timedItems.length > 0
          ? computeMedian(timedItems.map((i) => i.retentionDays))
          : null
      const maxRetentionHours =
        timedItems.length > 0
          ? maxBy(timedItems, 'retentionHours').retentionHours
          : null
      const rejectionRatePercent =
        totalAssignedMrs > 0 ? round((rejectedCount / totalAssignedMrs) * 100, 1) : 0

      // Cuello de botella individual requiere al menos 2 mediciones válidas y superar el SLA
      const isBottleneck =
        timedItems.length >= 2 &&
        ((averageRetentionHours !== null && averageRetentionHours > 24) ||
          rejectionRatePercent >= 25)

      return {
        approver,
        totalAssignedMrs,
        approvedCount,
        rejectedCount,
        pendingReviewCount: pendingCount,
        timedItemsCount: timedItems.length,
        rejectionRatePercent,
        averageRetentionHours,
        medianRetentionHours,
        averageRetentionDays,
        medianRetentionDays,
        maxRetentionHours,
        isBottleneck,
      }
    }
  )

  const byApprover = orderBy(
    byApproverUnsorted,
    ['averageRetentionHours', 'rejectionRatePercent', 'totalAssignedMrs'],
    ['desc', 'desc', 'desc']
  )

  const timedMrsCount = globalTimedMrs.length
  const globalAverageRetentionHours =
    timedMrsCount > 0 ? round(meanBy(globalTimedMrs, 'retentionHours'), 1) : null
  const globalMedianRetentionHours =
    timedMrsCount > 0
      ? computeMedian(globalTimedMrs.map((item) => item.retentionHours))
      : null
  const globalAverageRetentionDays =
    timedMrsCount > 0 ? round(meanBy(globalTimedMrs, 'retentionDays'), 2) : null
  const globalMedianRetentionDays =
    timedMrsCount > 0
      ? computeMedian(globalTimedMrs.map((item) => item.retentionDays))
      : null
  const globalRejectionRatePercent =
    totalMrsEvaluated > 0
      ? round((rejectedMrsCount / totalMrsEvaluated) * 100, 1)
      : 0

  const approverCoveragePercent =
    nonEpicRows.length > 0
      ? round((totalMrsEvaluated / nonEpicRows.length) * 100, 1)
      : 0

  // Criterio de representatividad estadística:
  // Se requieren al menos 5 tareas evaluadas con aprobador, 20% de cobertura y al menos 3 tiempos medidos
  const isReliableSample =
    totalMrsEvaluated >= 5 && approverCoveragePercent >= 20 && timedMrsCount >= 3
  const isUnreliableSample = !isReliableSample

  let dataReliability = 'RELIABLE'
  let reliabilityLabel = 'Muestra representativa'
  let reliabilityDescription = `Evaluadas ${totalMrsEvaluated} de ${nonEpicRows.length} tareas (${approverCoveragePercent}% de cobertura).`

  if (totalMrsEvaluated === 0) {
    dataReliability = 'NO_DATA'
    reliabilityLabel = 'Sin apoderado MR'
    reliabilityDescription =
      'Ninguna tarea registra aprobador en la columna Aprobador MR (users).'
  } else if (!isReliableSample) {
    dataReliability = 'LOW_CONFIDENCE'
    reliabilityLabel = 'Muestra no fidedigna / datos incompletos'
    reliabilityDescription = `Muestra insuficiente: ${totalMrsEvaluated} tareas con aprobador (${approverCoveragePercent}% de cobertura) y ${timedMrsCount} mediciones temporales válidas.`
  }

  let semaphoreStatus = 'NO_DATA'
  if (totalMrsEvaluated > 0) {
    if (dataReliability === 'LOW_CONFIDENCE') {
      semaphoreStatus = 'LOW_CONFIDENCE'
    } else if (
      globalMedianRetentionHours !== null &&
      globalMedianRetentionHours <= 24 &&
      globalRejectionRatePercent < 20
    ) {
      semaphoreStatus = 'OPTIMAL'
    } else if (
      globalMedianRetentionHours !== null &&
      globalMedianRetentionHours <= 36
    ) {
      semaphoreStatus = 'WARNING'
    } else {
      semaphoreStatus = 'CRITICAL'
    }
  }

  return {
    kpiId: 'kpi-04',
    totalSprintTasks: safeRows.length,
    totalNonEpicTasks: nonEpicRows.length,
    totalMrsEvaluated,
    tasksWithoutApproverCount,
    approvedMrsCount,
    rejectedMrsCount,
    pendingReviewMrsCount,
    approverCoveragePercent,
    timedMrsCount,
    isReliableSample,
    isUnreliableSample,
    dataReliability,
    reliabilityLabel,
    reliabilityDescription,
    semaphoreStatus,
    globalRejectionRatePercent,
    globalAverageRetentionHours,
    globalMedianRetentionHours,
    medianRetentionHours: globalMedianRetentionHours,
    globalAverageRetentionDays,
    globalMedianRetentionDays,
    medianRetentionDays: globalMedianRetentionDays,
    bottleneckApproversCount: byApprover.filter((item) => item.isBottleneck).length,
    prPipelineSummary,
    byApprover,
  }
}

/**
 * ============================================================================
 * 5. KPI ADV-09: Data Inconclusa / Incongruencias ClickUp
 * ============================================================================
 * Audita y clasifica la totalidad de tareas presentes en el archivo CSV del Sprint,
 * distinguiendo las tareas oficiales de aquellas con inconsistencias estructurales
 * en ClickUp (sin sprint, subtareas huérfanas, de otros sprints o archivadas).
 *
 * @param {Array<Object>} rows - Filas completas del Sprint (sanitizadas y enriquecidas)
 * @returns {Object} Desglose analítico de higiene de datos y tareas para corrección
 */
export function calculateAdv09IncongruenceMetrics(rows = []) {
  const safe = Array.isArray(rows) ? rows : []
  const totalTasks = safe.length
  const officialTasks = safe.filter((r) => r && r.isOfficialSprintTask !== false)
  const incongruentTasks = safe.filter((r) => r && r.isOfficialSprintTask === false)
  const totalIncongruent = incongruentTasks.length

  const archivedTasks = incongruentTasks.filter((r) => r.incongruenceType === 'TAREA_ARCHIVADA')
  const otherSprintTasks = incongruentTasks.filter((r) => r.incongruenceType === 'OTRO_SPRINT')
  const orphanSubtasks = incongruentTasks.filter((r) => r.incongruenceType === 'SUBTAREA_HUERFANA')
  const noSprintTasks = incongruentTasks.filter((r) => r.incongruenceType === 'SIN_SPRINT_ASIGNADO')

  const incongruencePercent = totalTasks > 0 ? round((totalIncongruent / totalTasks) * 100, 1) : 0
  const officialPercent = totalTasks > 0 ? round((officialTasks.length / totalTasks) * 100, 1) : 100

  // Distribución por desarrolladores afectados
  const byDeveloperMap = new Map()
  for (const t of incongruentTasks) {
    const rawDev = t['Assignee'] || t.assignee || 'Sin asignar'
    const actors = extractIndividualActors(rawDev, 'Sin asignar')
    for (const dev of actors) {
      if (!byDeveloperMap.has(dev)) {
        byDeveloperMap.set(dev, { developer: dev, count: 0, tasks: [] })
      }
      const item = byDeveloperMap.get(dev)
      item.count += 1
      item.tasks.push(t)
    }
  }

  const byDeveloper = moveUnassignedLast(
    Array.from(byDeveloperMap.values()).sort((a, b) => b.count - a.count)
  )

  return {
    totalTasks,
    officialCount: officialTasks.length,
    officialPercent,
    totalIncongruent,
    incongruencePercent,
    archivedCount: archivedTasks.length,
    otherSprintCount: otherSprintTasks.length,
    orphanCount: orphanSubtasks.length,
    noSprintCount: noSprintTasks.length,
    archivedTasks,
    otherSprintTasks,
    orphanSubtasks,
    noSprintTasks,
    incongruentTasks,
    officialTasks,
    byDeveloper,
  }
}

/**
 * Fachada inmutable de la Parte 1 de calculadoras ágiles de aplicación.
 */
export const CoreAgileMetricsCalculatorPart1 = Object.freeze({
  calculateAdv01LeadTimeByComplexity,
  calculateAdv02IntegralBugMetrics,
  calculateAdv03WeightedDeveloperImpact,
  calculateAdv04MrBottlenecks,
  calculateAdv09IncongruenceMetrics,
  normalizeComplexityLevel,
  extractIndividualActors,
  isBugTaskRow,
})

export default CoreAgileMetricsCalculatorPart1
