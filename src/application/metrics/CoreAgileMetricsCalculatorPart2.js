/**
 * ============================================================================
 * Calculadora de Aplicación: CoreAgileMetricsCalculatorPart2.js
 * Capa: Application / Metrics
 * Descripción:
 *   Implementa la Parte 2 del motor vectorial de métricas ágiles avanzadas (KPIs 05 al 08)
 *   y el generador multigráfico reactivo para `Chart.js` (`vue-chartjs`) en sus 3 modalidades
 *   oficiales: Burndown (Línea), Torta (Doughnut) y Barras.
 *
 *   Propósito Arquitectónico:
 *   - Completar la batería de 8 indicadores ejecutivos de ingeniería de EPIC operando
 *     en tiempo lineal O(N) con `lodash-es` y preservando inmutabilidad total.
 *   - Aplicar de forma estricta `dateResolutionPolicy.js` del Dominio, garantizando
 *     que `Due Date` (#11) permanezca 100% excluida de cualquier cálculo temporal.
 *   - Estandarizar paletas cromáticas corporativas EPIC libres de tonos morados
 *     (Cian `#00E5FF`, Lima `#BBF900`, Esmeralda `#34D399`, Ámbar `#FBBF24`, Rosa `#F43F5E`).
 *
 *   Funciones exportadas:
 *   1. `calculateAdv05CrossSquadDependencies(rows)`
 *   2. `calculateAdv06ReworkIndexByComplexity(rows)`
 *   3. `calculateAdv07PostDevValidationGap(rows)`
 *   4. `calculateAdv08QueueTimeAndOriginMatrix(rows)`
 *   5. `buildSprintMultiChartDatasets(rows, options)`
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
  hasExitedDevelopmentStatus,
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
import {
  CANONICAL_COMPLEXITY_LEVELS,
  extractIndividualActors,
  isBugTaskRow,
  normalizeComplexityLevel,
} from './CoreAgileMetricsCalculatorPart1.js'

/**
 * Etiquetas oficiales de plataformas y células técnicas monitoreadas en ClickUp (#24 `tags`).
 */
export const OFFICIAL_PLATFORM_TAGS = Object.freeze(['ios', 'android', 'qa', 'sae'])

/**
 * Paleta cromática oficial EPIC para Chart.js (estrictamente libre de morados).
 */
export const EPIC_CHART_PALETTE = Object.freeze({
  cyan: '#00E5FF',
  cyanSoft: 'rgba(0, 229, 255, 0.18)',
  lime: '#BBF900',
  limeSoft: 'rgba(187, 249, 0, 0.22)',
  emerald: '#34D399',
  emeraldSoft: 'rgba(52, 211, 153, 0.22)',
  amber: '#FBBF24',
  amberSoft: 'rgba(251, 191, 36, 0.22)',
  rose: '#F43F5E',
  roseSoft: 'rgba(244, 63, 94, 0.22)',
  slate: '#64748B',
  slateSoft: 'rgba(100, 116, 139, 0.22)',
  darkBorder: '#0e1218',
})

/**
 * Constantes temporales internas.
 */
const MS_PER_HOUR = 1000 * 60 * 60
const MS_PER_DAY = MS_PER_HOUR * 24

/**
 * Extrae y normaliza los tokens de la columna `'tags'` (#24) en minúsculas sin `'#'`,
 * tolerando tanto arreglos ya sanitizados por `CsvIngestionAdapter` como cadenas crudas.
 *
 * @param {unknown} rawTags - Valor de la columna 'tags' (#24)
 * @returns {Array<string>} Arreglo deduplicado de etiquetas en minúsculas
 */
export function extractNormalizedRowTags(rawTags) {
  if (rawTags === null || rawTags === undefined || rawTags === '') {
    return []
  }

  const rawArray = Array.isArray(rawTags)
    ? rawTags
    : String(rawTags)
        .replace(/[\[\]]/g, '')
        .split(',')

  const cleaned = rawArray
    .map((token) =>
      String(token ?? '')
        .replace(/[\[\]"']/g, '')
        .trim()
        .replace(/^#+/, '')
        .toLowerCase()
    )
    .filter(Boolean)

  return Array.from(new Set(cleaned))
}

/**
 * Calcula la mediana estadística sin mutar la colección de entrada.
 *
 * @param {Array<number>} values - Lista de valores numéricos
 * @returns {number} Mediana redondeada a 2 decimales
 */
function computeMedian(values) {
  if (!Array.isArray(values) || values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 0) {
    return round((sorted[mid - 1] + sorted[mid]) / 2, 2)
  }
  return round(sorted[mid], 2)
}

/**
 * Formatea un objeto `Date` a clave corta `YYYY-MM-DD` en UTC para agrupar series temporales.
 *
 * @param {Date} dateObj - Objeto Date válido
 * @returns {string} Clave ISO de calendario `YYYY-MM-DD`
 */
function formatIsoDayKey(dateObj) {
  const year = dateObj.getUTCFullYear()
  const month = String(dateObj.getUTCMonth() + 1).padStart(2, '0')
  const day = String(dateObj.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * ============================================================================
 * 1. KPI ADV-05: Dependencias entre Plataformas por Tags (#24)
 * ============================================================================
 * Evalúa el acoplamiento técnico y el esfuerzo transversal entre las plataformas
 * oficiales (`ios`, `android`, `qa`, `sae`) a partir de la columna `'tags'` (#24).
 *
 * Reglas de Negocio:
 *   - Contabiliza la presencia individual de cada plataforma oficial (`#ios`, `#android`,
 *     `#qa`, `#sae`) y su peso porcentual sobre el total de tareas del Sprint.
 *   - Identifica tareas con dependencia cruzada multi-plataforma (2 o más tags oficiales
 *     coexistiendo en el mismo ticket) y genera la matriz de pares acoplados (`ios <-> sae`).
 *   - Determina la proporción entre `Esfuerzo Transversal` vs. `Foco Core` (Meta `< 30%`).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Resumen ejecutivo de dependencias por plataforma y pares acoplados
 */
export function calculateAdv05CrossSquadDependencies(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = safeRows.filter(
    (row) => row && typeof row === 'object' && !isEpicMilestoneTask(row)
  )
  const totalTasks = nonEpicRows.length

  const platformCounts = {
    ios: 0,
    android: 0,
    qa: 0,
    sae: 0,
  }

  const pairCouplingCounts = {}
  const otherTagsCounter = {}
  let tasksWithPlatformDependencyCount = 0
  let multiPlatformCoupledTasksCount = 0

  for (const row of nonEpicRows) {
    if (!row || typeof row !== 'object') continue

    const tags = extractNormalizedRowTags(row['tags'])
    if (tags.length === 0) continue

    const matchedPlatforms = []

    for (const tag of tags) {
      if (OFFICIAL_PLATFORM_TAGS.includes(tag)) {
        platformCounts[tag] += 1
        matchedPlatforms.push(tag)
      } else {
        otherTagsCounter[tag] = (otherTagsCounter[tag] || 0) + 1
      }
    }

    if (matchedPlatforms.length > 0) {
      tasksWithPlatformDependencyCount += 1
    }

    if (matchedPlatforms.length >= 2) {
      multiPlatformCoupledTasksCount += 1
      const sortedPlatforms = [...matchedPlatforms].sort()
      for (let i = 0; i < sortedPlatforms.length; i += 1) {
        for (let j = i + 1; j < sortedPlatforms.length; j += 1) {
          const pairKey = `${sortedPlatforms[i]} <-> ${sortedPlatforms[j]}`
          pairCouplingCounts[pairKey] = (pairCouplingCounts[pairKey] || 0) + 1
        }
      }
    }
  }

  const totalPlatformTagMentions =
    platformCounts.ios +
    platformCounts.android +
    platformCounts.qa +
    platformCounts.sae

  const byPlatform = {}
  const platformBreakdown = []

  for (const platform of OFFICIAL_PLATFORM_TAGS) {
    const count = platformCounts[platform]
    const percentageOfSprint =
      totalTasks > 0 ? round((count / totalTasks) * 100, 1) : 0
    const shareOfDependencies =
      totalPlatformTagMentions > 0
        ? round((count / totalPlatformTagMentions) * 100, 1)
        : 0

    const entry = {
      platform,
      hashtag: `#${platform}`,
      dependencyCount: count,
      percentageOfSprint,
      shareOfDependencies,
    }

    byPlatform[platform] = entry
    platformBreakdown.push(entry)
  }

  const crossPlatformPairs = orderBy(
    Object.entries(pairCouplingCounts).map(([pair, count]) => ({
      pair,
      coupledTasksCount: count,
      percentageOfSprint: totalTasks > 0 ? round((count / totalTasks) * 100, 1) : 0,
    })),
    ['coupledTasksCount', 'pair'],
    ['desc', 'asc']
  )

  const otherTagsBreakdown = orderBy(
    Object.entries(otherTagsCounter).map(([tag, count]) => ({ tag, count })),
    ['count', 'tag'],
    ['desc', 'asc']
  )

  const transversalEffortPercent =
    totalTasks > 0
      ? round((tasksWithPlatformDependencyCount / totalTasks) * 100, 1)
      : 0
  const coreFocusPercent =
    totalTasks > 0 ? round(Math.max(0, 100 - transversalEffortPercent), 1) : 0

  let semaphoreStatus = 'NO_DATA'
  if (totalTasks > 0) {
    if (transversalEffortPercent < 30) {
      semaphoreStatus = 'CONTROLLED'
    } else if (transversalEffortPercent <= 45) {
      semaphoreStatus = 'WARNING'
    } else {
      semaphoreStatus = 'CRITICAL'
    }
  }

  return {
    kpiId: 'kpi-05',
    totalSprintTasks: totalTasks,
    tasksWithPlatformDependencyCount,
    multiPlatformCoupledTasksCount,
    totalPlatformTagMentions,
    transversalEffortPercent,
    coreFocusPercent,
    semaphoreStatus,
    byPlatform,
    platformBreakdown,
    crossPlatformPairs,
    otherTagsBreakdown,
  }
}

/**
 * ============================================================================
 * 2. KPI ADV-06: Índice de Retrabajo en QA por Complejidad
 * ============================================================================
 * Calcula la proporción de tickets rechazados (`RECHAZADO` actual o auditado en
 * conciliaciones semanales vía `previousStatus`) respecto del universo total de
 * tareas que ingresaron o completaron validación QA, particionado por nivel de
 * `'Complejidad (drop down)'` (#39).
 *
 * Distinción Analítica de Deuda:
 *   - Rechazos en complejidad `Alta` / `Crítica`: Deuda de definición funcional o arquitectura.
 *   - Rechazos en complejidad `Baja` / `Media` / `Sin especificar`: Defectos de codificación base.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Tasa global de retrabajo QA y desglose por nivel de complejidad
 */
export function calculateAdv06ReworkIndexByComplexity(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = safeRows.filter(
    (row) => row && typeof row === 'object' && !isEpicMilestoneTask(row)
  )
  const qaEvaluatedItems = []

  for (const row of nonEpicRows) {
    if (!row || typeof row !== 'object') continue

    const tags = extractNormalizedRowTags(row['tags'])

    const hasPostDevDates = Boolean(
      parseClickUpDate(
        row['Fecha de Fin (DES) (date)'] ||
          row['Fecha de Fin (DES)'] ||
          row['Date Done'] ||
          row['Date Closed']
      )
    )

    const isCurrentlyRejected = isRejectedStatus(row['Status'])
    const isRejected =
      isCurrentlyRejected || isRejectedStatus(row.previousStatus)

    const enteredQaPipeline =
      isRejected ||
      hasExitedDevelopmentStatus(row['Status']) ||
      hasExitedDevelopmentStatus(row.previousStatus) ||
      hasPostDevDates ||
      tags.includes('qa')

    if (!enteredQaPipeline) {
      continue
    }

    const complexity = normalizeComplexityLevel(row['Complejidad (drop down)'])
    qaEvaluatedItems.push({
      taskId: row['Task ID'] ?? null,
      complexity,
      isRejected,
      isCurrentlyRejected,
    })
  }

  const totalQaEvaluatedTasks = qaEvaluatedItems.length
  const totalRejectedCount = qaEvaluatedItems.filter((item) => item.isRejected).length
  const groupedByComplexity = groupBy(qaEvaluatedItems, 'complexity')

  const byComplexity = {}
  const complexityBreakdown = []

  for (const level of CANONICAL_COMPLEXITY_LEVELS) {
    const bucket = groupedByComplexity[level] || []
    const qaTotalCount = bucket.length
    const rejectedCount = bucket.filter((item) => item.isRejected).length
    const reworkRatePercent =
      qaTotalCount > 0 ? round((rejectedCount / qaTotalCount) * 100, 1) : 0
    const shareOfRejectionsPercent =
      totalRejectedCount > 0
        ? round((rejectedCount / totalRejectedCount) * 100, 1)
        : 0

    const summary = {
      complexity: level,
      qaTotalCount,
      rejectedCount,
      reworkRatePercent,
      shareOfRejectionsPercent,
    }

    byComplexity[level] = summary
    complexityBreakdown.push(summary)
  }

  const functionalDefinitionRejections =
    byComplexity.Alta.rejectedCount + byComplexity.Crítica.rejectedCount
  const baseCodingRejections =
    byComplexity.Baja.rejectedCount +
    byComplexity.Media.rejectedCount +
    byComplexity['Sin especificar'].rejectedCount

  const globalReworkRatePercent =
    totalQaEvaluatedTasks > 0
      ? round((totalRejectedCount / totalQaEvaluatedTasks) * 100, 1)
      : 0

  const coveragePercent =
    nonEpicRows.length > 0
      ? round((totalQaEvaluatedTasks / nonEpicRows.length) * 100, 1)
      : 0
  const isReliableSample =
    totalQaEvaluatedTasks >= 5 && coveragePercent >= 20
  const dataReliability =
    totalQaEvaluatedTasks === 0
      ? 'NO_DATA'
      : isReliableSample
        ? 'RELIABLE'
        : 'LOW_CONFIDENCE'
  const reliabilityLabel =
    totalQaEvaluatedTasks === 0
      ? 'Sin tareas en validación QA'
      : isReliableSample
        ? 'Muestra representativa'
        : 'Muestra no fidedigna / datos insuficientes'

  let semaphoreStatus = 'NO_DATA'
  if (totalQaEvaluatedTasks > 0) {
    if (globalReworkRatePercent < 15) {
      semaphoreStatus = 'OPTIMAL'
    } else if (globalReworkRatePercent <= 25) {
      semaphoreStatus = 'WARNING'
    } else {
      semaphoreStatus = 'CRITICAL'
    }
  }

  return {
    kpiId: 'kpi-06',
    totalSprintTasks: safeRows.length,
    totalNonEpicTasks: nonEpicRows.length,
    totalQaEvaluatedTasks,
    rejectedInQaCount: totalRejectedCount,
    globalReworkRatePercent,
    coveragePercent,
    isReliableSample,
    dataReliability,
    reliabilityLabel,
    semaphoreStatus,
    rejectionCausesSummary: {
      functionalDefinitionCount: functionalDefinitionRejections,
      baseCodingCount: baseCodingRejections,
    },
    byComplexity,
    complexityBreakdown,
  }
}

/**
 * ============================================================================
 * 3. KPI ADV-07: Brecha de Tiempo Post-Desarrollo (Validación / Certificación)
 * ============================================================================
 * Mide el tiempo muerto o de espera transcurrido entre el hito oficial de fin
 * técnico de desarrollo (`'Fecha de Fin (DES) (date)'` #40) y la certificación
 * final del ticket (`'Date Done'` #17 o `'Date Closed'` #16).
 *
 * Reglas de Negocio Inquebrantables:
 *   - Excluye Épicas (`Milestone`) de los cálculos de tiempos unitarios.
 *   - Si `'Fecha de Fin (DES)'` no está cargada en ninguna fila del CSV (0 registros),
 *     el sistema reporta `averageGapDays: null`, `medianGapDays: null`, `averageGapHours: null`
 *     y `dataReliability: 'NO_DATA'`, evitando inventar brechas artificiales de 0 días.
 *   - Contabiliza de forma rigurosa la cola real de tareas que salieron de desarrollo
 *     y aguardan validación/QA (`waitingValidationQueueCount`).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Desfase en días/horas, cola activa y distribución por complejidad
 */
export function calculateAdv07PostDevValidationGap(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = safeRows.filter(
    (row) => row && typeof row === 'object' && !isEpicMilestoneTask(row)
  )
  const completedValidationItems = []
  let activeInValidationCount = 0

  // Conteo de tareas en cola activa de validación (salieron de desarrollo pero no están en producción)
  let waitingValidationQueueCount = 0
  for (const row of nonEpicRows) {
    if (
      hasExitedDevelopmentStatus(row['Status']) &&
      !isProductionDeliveredStatus(row['Status'])
    ) {
      waitingValidationQueueCount += 1
    }
  }

  for (const row of nonEpicRows) {
    if (!row || typeof row !== 'object') continue

    const desFinishDate = parseClickUpDate(
      row['Fecha de Fin (DES) (date)'] ||
        row['Fecha de Fin (DES)'] ||
        row['fecha_de_fin_des']
    )

    if (!desFinishDate) {
      continue
    }

    const isCompleted = isProductionDeliveredStatus(row['Status'])
    const dateDone = parseClickUpDate(
      row['Date Done'] || row['date_done'] || row['Date Done Text']
    )
    const dateClosed = parseClickUpDate(
      row['Date Closed'] || row['date_closed'] || row['Date Closed Text']
    )

    const certificationDate = dateDone || dateClosed

    if (!certificationDate) {
      if (!isCompleted) {
        activeInValidationCount += 1
      }
      continue
    }

    if (!isCompleted && !dateDone && !dateClosed) {
      activeInValidationCount += 1
      continue
    }

    const gapDaysExact = calculateExactDiffInDays(desFinishDate, certificationDate, 2)
    const gapCalendarDays = calculateDiffInDays(desFinishDate, certificationDate)
    if (gapDaysExact === null || gapCalendarDays === null) {
      continue
    }

    const diffMs = certificationDate.getTime() - desFinishDate.getTime()
    const gapHours = round(diffMs / MS_PER_HOUR, 1)
    const complexity = normalizeComplexityLevel(row['Complejidad (drop down)'])

    // Tramo intermedio opcional: Date Done -> Date Closed (Pase a Producción)
    const releaseLagDays =
      dateDone && dateClosed && dateClosed.getTime() >= dateDone.getTime()
        ? round((dateClosed.getTime() - dateDone.getTime()) / MS_PER_DAY, 2)
        : 0

    completedValidationItems.push({
      taskId: row['Task ID'] ?? null,
      complexity,
      gapDays: gapDaysExact,
      gapCalendarDays,
      gapHours,
      validationDaysBeforeRelease: Math.max(0, round(gapDaysExact - releaseLagDays, 2)),
      releaseLagDays,
    })
  }

  const evaluatedCount = completedValidationItems.length
  const averageGapDays =
    evaluatedCount > 0 ? round(meanBy(completedValidationItems, 'gapDays'), 2) : null
  const averageGapHours =
    evaluatedCount > 0 ? round(meanBy(completedValidationItems, 'gapHours'), 1) : null
  const medianGapDays =
    evaluatedCount > 0
      ? computeMedian(completedValidationItems.map((item) => item.gapDays))
      : null

  const groupedByComplexity = groupBy(completedValidationItems, 'complexity')
  const byComplexity = {}
  for (const level of CANONICAL_COMPLEXITY_LEVELS) {
    const bucket = groupedByComplexity[level] || []
    byComplexity[level] = {
      complexity: level,
      taskCount: bucket.length,
      averageGapDays: bucket.length > 0 ? round(meanBy(bucket, 'gapDays'), 2) : null,
      medianGapDays:
        bucket.length > 0
          ? computeMedian(bucket.map((item) => item.gapDays))
          : null,
      averageGapHours: bucket.length > 0 ? round(meanBy(bucket, 'gapHours'), 1) : null,
    }
  }

  const avgReleaseLagDays =
    evaluatedCount > 0
      ? round(meanBy(completedValidationItems, 'releaseLagDays'), 2)
      : 0
  const avgPreReleaseGapDays =
    averageGapDays !== null ? Math.max(0, round(averageGapDays - avgReleaseLagDays, 2)) : 0

  const dataReliability =
    evaluatedCount === 0
      ? 'NO_DATA'
      : evaluatedCount >= 5
        ? 'RELIABLE'
        : 'LOW_CONFIDENCE'
  const reliabilityLabel =
    evaluatedCount === 0
      ? 'Sin fecha de fin de desarrollo (DES)'
      : evaluatedCount >= 5
        ? 'Muestra representativa'
        : 'Muestra no fidedigna / datos insuficientes'

  let semaphoreStatus = 'NO_DATA'
  if (evaluatedCount > 0) {
    if (averageGapDays < 3.0) {
      semaphoreStatus = 'OPTIMAL'
    } else if (averageGapDays <= 4.5) {
      semaphoreStatus = 'WARNING'
    } else {
      semaphoreStatus = 'CRITICAL'
    }
  }

  return {
    kpiId: 'kpi-07',
    totalSprintTasks: safeRows.length,
    totalNonEpicTasks: nonEpicRows.length,
    evaluatedCertifiedTasksCount: evaluatedCount,
    activeInValidationCount,
    waitingValidationQueueCount,
    averageGapDays,
    medianGapDays,
    averageGapHours,
    dataReliability,
    reliabilityLabel,
    minGapDays:
      evaluatedCount > 0 ? minBy(completedValidationItems, 'gapDays').gapDays : 0,
    maxGapDays:
      evaluatedCount > 0 ? maxBy(completedValidationItems, 'gapDays').gapDays : 0,
    semaphoreStatus,
    stageBreakdown: {
      qaAndApprovalDays: avgPreReleaseGapDays,
      productionReleaseDays: avgReleaseLagDays,
    },
    byComplexity,
  }
}

/**
 * ============================================================================
 * 4. KPI ADV-08: Tiempo de Espera en Cola y Matriz Originador vs. Ejecutor
 * ============================================================================
 * Evalúa la latencia de backlog (`'Start Date'` #12 menos `'Date Created'` #14) y
 * construye la matriz relacional entre quien origina la demanda (`'Created By'` #18)
 * y quien la ejecuta técnicamente (`'Assignee'` #6).
 *
 * Reglas de Negocio:
 *   - Excluye Épicas (`Milestone`) para medir con precisión las historias y tareas unitarias.
 *   - Aplica medianas estrictas (`medianQueueDays`) como indicador central.
 *   - Si la muestra de tareas con `'Start Date'` válida es insuficiente (< 5 o < 20% cobertura),
 *     clasifica el indicador como 'LOW_CONFIDENCE' ("Muestra no fidedigna / fechas parciales").
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Estadísticas de espera en cola, medianas y matriz Originador -> Ejecutor
 */
export function calculateAdv08QueueTimeAndOriginMatrix(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = safeRows.filter(
    (row) => row && typeof row === 'object' && !isEpicMilestoneTask(row)
  )
  const timedQueueItems = []
  const matrixRecords = []

  let unstartedBacklogCount = 0
  let plannedDemandCount = 0
  let supportCrossDemandCount = 0
  let urgentDemandCount = 0

  for (const row of nonEpicRows) {
    if (!row || typeof row !== 'object') continue

    const dateCreated = parseClickUpDate(
      row['Date Created'] || row['date_created'] || row['Date Created Text']
    )
    const explicitStartDate = parseClickUpDate(
      row['Start Date'] ||
        row['start_date'] ||
        row['Start Date Text'] ||
        row['Date Started'] ||
        row['date_started']
    )

    let queueDays = null
    if (dateCreated && explicitStartDate) {
      // Excluir anomalías cronológicas (Start Date < Date Created) mediante calculateExactDiffInDays -> null
      const exactQueueDays = calculateExactDiffInDays(dateCreated, explicitStartDate, 2)
      const queueCalendarDays = calculateDiffInDays(dateCreated, explicitStartDate)
      if (exactQueueDays !== null && queueCalendarDays !== null) {
        queueDays = exactQueueDays
        timedQueueItems.push({
          taskId: row['Task ID'] ?? null,
          queueDays,
          queueCalendarDays,
        })
      }
    } else if (dateCreated && !explicitStartDate) {
      unstartedBacklogCount += 1
    }

    const originators = extractIndividualActors(row['Created By'], 'Sin originador')
    const originator = originators[0] || 'Sin originador'
    const executors = extractIndividualActors(row['Assignee'], 'Sin asignar')
    const isBug = isBugTaskRow(row)
    const tags = extractNormalizedRowTags(row['tags'])
    const priorityLower = String(row['Priority'] ?? '').trim().toLowerCase()
    const complexity = normalizeComplexityLevel(row['Complejidad (drop down)'])

    // Clasificación ejecutiva del origen de la demanda (Planificada, Soporte, Urgente)
    const isUrgent =
      priorityLower === 'urgent' ||
      priorityLower === 'urgente' ||
      priorityLower === '1' ||
      tags.includes('urgente') ||
      tags.includes('hotfix') ||
      (isBug && (complexity === 'Alta' || complexity === 'Crítica'))

    const isSupportCross =
      !isUrgent &&
      (isBug ||
        tags.includes('soporte') ||
        (originator !== 'Sin originador' &&
          !executors.includes(originator) &&
          tags.some((t) => OFFICIAL_PLATFORM_TAGS.includes(t))))

    if (isUrgent) {
      urgentDemandCount += 1
    } else if (isSupportCross) {
      supportCrossDemandCount += 1
    } else {
      plannedDemandCount += 1
    }

    for (const executor of executors) {
      matrixRecords.push({
        originator,
        executor,
        pairKey: `${originator} -> ${executor}`,
        isBug,
        queueDays,
      })
    }
  }

  const evaluatedCount = timedQueueItems.length
  const averageQueueDays =
    evaluatedCount > 0 ? round(meanBy(timedQueueItems, 'queueDays'), 2) : null
  const medianQueueDays =
    evaluatedCount > 0
      ? computeMedian(timedQueueItems.map((item) => item.queueDays))
      : null

  // Porcentaje de agilidad: tareas que iniciaron dentro del SLA (< 4.0 días en cola)
  const withinSlaCount = timedQueueItems.filter((item) => item.queueDays < 4.0).length
  const agilityCompliancePercent =
    evaluatedCount > 0 ? round((withinSlaCount / evaluatedCount) * 100, 1) : 0

  const groupedPairs = groupBy(matrixRecords, 'pairKey')
  const totalPairRecords = matrixRecords.length
  const matrixMap = {}

  const originExecutorMatrixUnsorted = Object.values(groupedPairs).map((items) => {
    const { originator, executor } = items[0]
    const timedPairItems = items.filter((item) => typeof item.queueDays === 'number')
    const avgPairQueueDays =
      timedPairItems.length > 0 ? round(meanBy(timedPairItems, 'queueDays'), 2) : null
    const bugCount = items.filter((item) => item.isBug).length

    if (!matrixMap[originator]) {
      matrixMap[originator] = {}
    }

    const cellSummary = {
      originator,
      executor,
      taskCount: items.length,
      bugCount,
      averageQueueDays: avgPairQueueDays,
      percentageShare:
        totalPairRecords > 0 ? round((items.length / totalPairRecords) * 100, 1) : 0,
    }

    matrixMap[originator][executor] = cellSummary
    return cellSummary
  })

  const originExecutorMatrix = orderBy(
    originExecutorMatrixUnsorted,
    ['taskCount', 'averageQueueDays'],
    ['desc', 'desc']
  )

  const totalTasks = safeRows.length
  const coveragePercent =
    nonEpicRows.length > 0
      ? round((evaluatedCount / nonEpicRows.length) * 100, 1)
      : 0
  const isReliableSample = evaluatedCount >= 5 && coveragePercent >= 20
  const dataReliability =
    evaluatedCount === 0
      ? 'NO_DATA'
      : isReliableSample
        ? 'RELIABLE'
        : 'LOW_CONFIDENCE'
  const reliabilityLabel =
    evaluatedCount === 0
      ? 'Sin fechas de inicio explícitas'
      : isReliableSample
        ? 'Muestra representativa'
        : 'Muestra no fidedigna / fechas parciales'

  let semaphoreStatus = 'NO_DATA'
  if (evaluatedCount > 0) {
    if (dataReliability === 'LOW_CONFIDENCE') {
      semaphoreStatus = 'LOW_CONFIDENCE'
    } else if (medianQueueDays !== null && medianQueueDays < 4.0) {
      semaphoreStatus = 'OPTIMAL'
    } else if (medianQueueDays !== null && medianQueueDays <= 6.0) {
      semaphoreStatus = 'WARNING'
    } else {
      semaphoreStatus = 'CRITICAL'
    }
  }

  return {
    kpiId: 'kpi-08',
    totalSprintTasks: totalTasks,
    totalNonEpicTasks: nonEpicRows.length,
    evaluatedQueueTasksCount: evaluatedCount,
    unstartedBacklogCount,
    averageQueueDays,
    medianQueueDays,
    coveragePercent,
    isReliableSample,
    dataReliability,
    reliabilityLabel,
    minQueueDays:
      evaluatedCount > 0 ? minBy(timedQueueItems, 'queueDays').queueDays : 0,
    maxQueueDays:
      evaluatedCount > 0 ? maxBy(timedQueueItems, 'queueDays').queueDays : 0,
    agilityCompliancePercent,
    semaphoreStatus,
    demandOriginSummary: {
      plannedCount: plannedDemandCount,
      plannedPercent: totalTasks > 0 ? round((plannedDemandCount / totalTasks) * 100, 1) : 0,
      supportCount: supportCrossDemandCount,
      supportPercent:
        totalTasks > 0 ? round((supportCrossDemandCount / totalTasks) * 100, 1) : 0,
      urgentCount: urgentDemandCount,
      urgentPercent: totalTasks > 0 ? round((urgentDemandCount / totalTasks) * 100, 1) : 0,
    },
    originExecutorMatrix,
    matrixMap,
  }
}

/**
 * ============================================================================
 * 5. Constructor Multigráfico para Chart.js (`buildSprintMultiChartDatasets`)
 * ============================================================================
 * Genera las estructuras reactivas `{ labels, datasets }` listas para inyectar
 * directamente en `vue-chartjs` (`<Line />`, `<Doughnut />`, `<Bar />`) para un Sprint:
 *   1. **Burndown (Línea)**: Evolución diaria de puntos ponderados restantes vs. curva ideal.
 *   2. **Torta (Doughnut)**: Distribución semántica de estados del Sprint (y variante por Complejidad).
 *   3. **Barras (Bar)**: Puntos aprobados, en curso y en bugs por Desarrollador (`Assignee` #6).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @param {Object} [options={}] - Configuración opcional (`complexityWeights`)
 * @returns {Object} Series listas para Chart.js (`burndown`, `doughnut`, `bar` + alias `line`, `pie`)
 */
export function buildSprintMultiChartDatasets(rows = [], options = {}) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = safeRows.filter(
    (row) => row && typeof row === 'object' && !isEpicMilestoneTask(row)
  )
  const weightsMap = {
    ...DEFAULT_COMPLEXITY_WEIGHTS,
    ...(options?.complexityWeights || {}),
  }

  let totalScopePoints = 0
  const completionPointsByDay = {}
  const observedTimestamps = []

  const statusBuckets = {
    completed: 0,
    inProgress: 0,
    inReviewQa: 0,
    rejected: 0,
    pending: 0,
  }

  const complexityCounts = {
    Baja: 0,
    Media: 0,
    Alta: 0,
    Crítica: 0,
    'Sin especificar': 0,
  }

  const devMap = {}

  for (const row of nonEpicRows) {
    if (!row || typeof row !== 'object') continue

    const complexity = normalizeComplexityLevel(row['Complejidad (drop down)'])
    complexityCounts[complexity] = (complexityCounts[complexity] || 0) + 1

    const weight = Number(
      weightsMap[complexity] ??
        (complexity === 'Crítica' ? weightsMap.Alta : null) ??
        DEFAULT_COMPLEXITY_WEIGHTS['Sin especificar'] ??
        1
    )
    totalScopePoints += weight

    const stage = resolveClickUpStatusDescriptor(row['Status'])
    const isCompleted = stage.isDeliveredToProduction
    const isRejected = stage.isRejected
    const isReviewQa = !isCompleted && !isRejected && stage.macroBucket === 'inReviewOrQa'
    const isInProgress =
      !isCompleted &&
      !isRejected &&
      !isReviewQa &&
      (stage.isInDevelopment || stage.isPaused)

    if (isCompleted) {
      statusBuckets.completed += 1
    } else if (isRejected) {
      statusBuckets.rejected += 1
    } else if (isReviewQa) {
      statusBuckets.inReviewQa += 1
    } else if (isInProgress) {
      statusBuckets.inProgress += 1
    } else {
      statusBuckets.pending += 1
    }

    const startDate = resolveStartDate(row)
    const effectiveEnd = resolveEffectiveEndDate(row)

    if (startDate) {
      observedTimestamps.push(startDate.getTime())
    }
    if (effectiveEnd) {
      observedTimestamps.push(effectiveEnd.getTime())
      if (isCompleted) {
        const dayKey = formatIsoDayKey(effectiveEnd)
        completionPointsByDay[dayKey] = (completionPointsByDay[dayKey] || 0) + weight
      }
    }

    const isBug = isBugTaskRow(row)
    const assignees = extractIndividualActors(row['Assignee'], 'Sin asignar')
    for (const dev of assignees) {
      if (!devMap[dev]) {
        devMap[dev] = {
          developer: dev,
          approvedPoints: 0,
          activePoints: 0,
          bugPoints: 0,
        }
      }
      if (isBug) {
        devMap[dev].bugPoints += weight
      } else if (isCompleted) {
        devMap[dev].approvedPoints += weight
      } else {
        devMap[dev].activePoints += weight
      }
    }
  }

  // --------------------------------------------------------------------------
  // Modalidad 1: BURNDOWN (Línea)
  // --------------------------------------------------------------------------
  const burndownLabels = []
  const idealRemainingSeries = []
  const actualRemainingSeries = []

  if (observedTimestamps.length > 0 && totalScopePoints > 0) {
    const minMs = Math.min(...observedTimestamps)
    const maxMs = Math.max(...observedTimestamps)

    const startDayUtc = new Date(
      Date.UTC(
        new Date(minMs).getUTCFullYear(),
        new Date(minMs).getUTCMonth(),
        new Date(minMs).getUTCDate()
      )
    )
    const endDayUtc = new Date(
      Date.UTC(
        new Date(maxMs).getUTCFullYear(),
        new Date(maxMs).getUTCMonth(),
        new Date(maxMs).getUTCDate()
      )
    )

    // Limitar ventana máxima a 30 puntos para legibilidad óptima en Chart.js
    const rawSpanDays = Math.max(
      1,
      Math.round((endDayUtc.getTime() - startDayUtc.getTime()) / MS_PER_DAY)
    )
    const stepDays = rawSpanDays > 30 ? Math.ceil(rawSpanDays / 15) : 1

    const timelineDays = []
    for (
      let cursorMs = startDayUtc.getTime();
      cursorMs <= endDayUtc.getTime();
      cursorMs += stepDays * MS_PER_DAY
    ) {
      timelineDays.push(formatIsoDayKey(new Date(cursorMs)))
    }
    const lastKey = formatIsoDayKey(endDayUtc)
    if (timelineDays[timelineDays.length - 1] !== lastKey) {
      timelineDays.push(lastKey)
    }

    const allCompletionDaysSorted = Object.keys(completionPointsByDay).sort()
    const totalSteps = Math.max(1, timelineDays.length - 1)

    timelineDays.forEach((dayKey, index) => {
      burndownLabels.push(dayKey)

      const idealVal = round(
        Math.max(0, totalScopePoints - (totalScopePoints * index) / totalSteps),
        2
      )
      idealRemainingSeries.push(idealVal)

      let burnedUpToDay = 0
      for (const completedDay of allCompletionDaysSorted) {
        if (completedDay <= dayKey) {
          burnedUpToDay += completionPointsByDay[completedDay]
        }
      }
      actualRemainingSeries.push(round(Math.max(0, totalScopePoints - burnedUpToDay), 2))
    })
  }

  const burndown = {
    chartType: 'line',
    totalScopePoints,
    labels: burndownLabels,
    datasets: [
      {
        label: 'Burndown Ideal (Puntos)',
        data: idealRemainingSeries,
        borderColor: EPIC_CHART_PALETTE.slate,
        backgroundColor: 'transparent',
        borderDash: [6, 4],
        borderWidth: 2,
        pointRadius: 2,
        tension: 0,
      },
      {
        label: 'Trabajo Restante Real (Puntos)',
        data: actualRemainingSeries,
        borderColor: EPIC_CHART_PALETTE.cyan,
        backgroundColor: EPIC_CHART_PALETTE.cyanSoft,
        borderWidth: 2.5,
        pointRadius: 3,
        fill: true,
        tension: 0.3,
      },
    ],
  }

  // --------------------------------------------------------------------------
  // Modalidad 2: TORTA / DOUGHNUT
  // --------------------------------------------------------------------------
  const doughnut = {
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
        label: 'Tareas por Estado',
        data: [
          statusBuckets.completed,
          statusBuckets.inProgress,
          statusBuckets.inReviewQa,
          statusBuckets.rejected,
          statusBuckets.pending,
        ],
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
    variants: {
      byComplexity: {
        labels: [...CANONICAL_COMPLEXITY_LEVELS],
        data: CANONICAL_COMPLEXITY_LEVELS.map((lvl) => complexityCounts[lvl] || 0),
        backgroundColor: [
          EPIC_CHART_PALETTE.emerald,
          EPIC_CHART_PALETTE.cyan,
          EPIC_CHART_PALETTE.amber,
          EPIC_CHART_PALETTE.rose,
          EPIC_CHART_PALETTE.slate,
        ],
      },
    },
  }

  // --------------------------------------------------------------------------
  // Modalidad 3: BARRAS (Desempeño por Desarrollador)
  // --------------------------------------------------------------------------
  const sortedDevs = moveUnassignedLast(
    orderBy(
      Object.values(devMap),
      [(d) => d.approvedPoints + d.activePoints + d.bugPoints, 'approvedPoints'],
      ['desc', 'desc']
    )
  )

  const bar = {
    chartType: 'bar',
    labels: sortedDevs.map((item) => item.developer),
    datasets: [
      {
        label: 'Puntos Aprobados',
        data: sortedDevs.map((item) => item.approvedPoints),
        backgroundColor: EPIC_CHART_PALETTE.lime,
        borderRadius: 6,
      },
      {
        label: 'Puntos en Flujo / QA',
        data: sortedDevs.map((item) => item.activePoints),
        backgroundColor: EPIC_CHART_PALETTE.cyan,
        borderRadius: 6,
      },
      {
        label: 'Puntos en Bugs',
        data: sortedDevs.map((item) => item.bugPoints),
        backgroundColor: EPIC_CHART_PALETTE.rose,
        borderRadius: 6,
      },
    ],
  }

  return {
    burndown,
    doughnut,
    bar,
    // Alias directos compatibles con CHART_TYPES de CustomMetricRecipe ('line', 'doughnut', 'bar')
    line: burndown,
    pie: doughnut,
  }
}

/**
 * Fachada inmutable de la Parte 2 de calculadoras ágiles de aplicación.
 */
export const CoreAgileMetricsCalculatorPart2 = Object.freeze({
  calculateAdv05CrossSquadDependencies,
  calculateAdv06ReworkIndexByComplexity,
  calculateAdv07PostDevValidationGap,
  calculateAdv08QueueTimeAndOriginMatrix,
  buildSprintMultiChartDatasets,
  extractNormalizedRowTags,
  OFFICIAL_PLATFORM_TAGS,
  EPIC_CHART_PALETTE,
})

export default CoreAgileMetricsCalculatorPart2

