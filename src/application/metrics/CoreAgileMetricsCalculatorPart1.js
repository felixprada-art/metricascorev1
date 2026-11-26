/**
 * ============================================================================
 * Calculadora de Aplicación: CoreAgileMetricsCalculatorPart1.js
 * Capa: Application / Metrics
 * Descripción:
 *   Implementa la Parte 1 del motor analítico de métricas ágiles de EPIC
 *   en Clean Architecture para exportaciones CSV de ClickUp (`SOLO_VISIBLES`
 *   y `TODAS_LAS_COLUMNAS`).
 *
 *   Propósito Arquitectónico y Reglas Inquebrantables de Negocio:
 *   1. Complejidad Algorítmica e Inmutabilidad:
 *      - Cálculos estadísticos en tiempo lineal `O(N)` apoyados en `lodash-es`,
 *        sin mutar jamás los arreglos de entrada (100% seguro para `shallowRef`
 *        en Pinia y transferencia vía `comlink` en Web Workers).
 *   2. Regla Universal de Unidad de Conteo (`resolveDeliverableCountingUniverse`):
 *      - Si una `Épica / Hito` (`Milestone`) tiene subtareas hijas presentes en el
 *        mismo CSV (`hasSubtasksInCsv === true`), el avance operativo se mide sobre
 *        sus subtareas entregables para NO duplicar peso.
 *      - Si una `Épica / Hito` NO tiene subtareas en el CSV (`hasSubtasksInCsv === false`),
 *        se mide como entregable directo dentro del universo operativo.
 *      - Exactamente el mismo universo (`deliverableRows`) gobierna tarjetas KPI,
 *        gráficas y modales de auditoría.
 *   3. Paridad Dual CSV 1:1 (`SOLO_VISIBLES` vs `TODAS_LAS_COLUMNAS`):
 *      - Jamás se altera el denominador de ninguna métrica por la presencia o ausencia
 *        de columnas secundarias (`Date Created`, `tags`, `Comments`, etc.).
 *      - Prohibido duplicar el conteo de tareas por co-asignación (`1 fila entregable = 1 tarea`).
 *      - Prohibido consultar `'Due Date'` en cualquier cálculo de tiempos (`dateResolutionPolicy`).
 *
 *   Calculadoras Core V1 exportadas:
 *   - `calculateKpi01GeneralProgress(rows)`
 *   - `calculateKpi02ReadyToDeliverAndWorkState(rows)`
 *   - `calculateKpi03WaitTimesAndComplexity(rows, columnAvailability, referenceCorteDate)`
 *   - `calculateKpi04ImpedimentsOrWebHours(rows, options)`
 *
 *   Calculadoras Avanzadas preservadas por retrocompatibilidad integral:
 *   - `calculateAdv01LeadTimeByComplexity(rows)`
 *   - `calculateAdv02IntegralBugMetrics(rows)`
 *   - `calculateAdv03WeightedDeveloperImpact(rows, complexityWeights)`
 *   - `calculateAdv04MrBottlenecks(rows)`
 *   - `calculateAdv09IncongruenceMetrics(rows)`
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
import {
  DEFAULT_COMPLEXITY_WEIGHTS,
  OFFICIAL_STATUS_PROGRESS_SCALE,
  isAppWebSquad,
  resolveAgileTaskType,
  resolveOfficialStatusProgress,
} from '../../domain/schema/clickupSchemaConstants.js'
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
  calculateConstructionDays,
  calculateExactDiffInDays,
  parseClickUpDate,
  parseClickUpDurationToMinutes,
  resolveEffectiveEndDate,
  resolveStartDate,
} from '../../domain/schema/dateResolutionPolicy.js'

/**
 * Niveles canónicos de complejidad soportados históricamente en el tablero ClickUp de EPIC.
 */
export const CANONICAL_COMPLEXITY_LEVELS = Object.freeze([
  'Baja',
  'Media',
  'Alta',
  'Crítica',
  'Sin especificar',
])

/**
 * Categorías homologadas de Complejidad para KPIs Ejecutivos V1 y sus candados de cobertura.
 */
export const HOMOLOGATED_COMPLEXITY_LEVELS = Object.freeze([
  'Alta',
  'Media',
  'Baja',
  'Sin estimar',
])

/**
 * Catálogo ordenado de los 9 estados reales de ClickUp en EPIC con su peso en
 * `OFFICIAL_STATUS_PROGRESS_SCALE` y pertenencia a la recta final de entrega.
 */
export const OFFICIAL_CLICKUP_STATUS_DESCRIPTORS = Object.freeze([
  Object.freeze({
    key: 'aprobado',
    label: 'Aprobado',
    progressWeight: OFFICIAL_STATUS_PROGRESS_SCALE.aprobado,
    isReadyToDeliver: true,
    isPostDevWaitStage: false,
    isStoppedImpediment: false,
  }),
  Object.freeze({
    key: 'listo para qa',
    label: 'Listo para QA',
    progressWeight: OFFICIAL_STATUS_PROGRESS_SCALE['listo para qa'],
    isReadyToDeliver: true,
    isPostDevWaitStage: true,
    isStoppedImpediment: false,
  }),
  Object.freeze({
    key: 'pr aprobado',
    label: 'PR Aprobado',
    progressWeight: OFFICIAL_STATUS_PROGRESS_SCALE['pr aprobado'],
    isReadyToDeliver: false,
    isPostDevWaitStage: true,
    isStoppedImpediment: false,
  }),
  Object.freeze({
    key: 'en revision',
    label: 'En Revisión',
    progressWeight: OFFICIAL_STATUS_PROGRESS_SCALE['en revision'],
    isReadyToDeliver: false,
    isPostDevWaitStage: true,
    isStoppedImpediment: false,
  }),
  Object.freeze({
    key: 'en progreso',
    label: 'En Progreso',
    progressWeight: OFFICIAL_STATUS_PROGRESS_SCALE['en progreso'],
    isReadyToDeliver: false,
    isPostDevWaitStage: false,
    isStoppedImpediment: false,
  }),
  Object.freeze({
    key: 'por hacer',
    label: 'Por Hacer',
    progressWeight: OFFICIAL_STATUS_PROGRESS_SCALE['por hacer'],
    isReadyToDeliver: false,
    isPostDevWaitStage: false,
    isStoppedImpediment: false,
  }),
  Object.freeze({
    key: 'pausado',
    label: 'Pausado',
    progressWeight: OFFICIAL_STATUS_PROGRESS_SCALE.pausado,
    isReadyToDeliver: false,
    isPostDevWaitStage: false,
    isStoppedImpediment: true,
  }),
  Object.freeze({
    key: 'bloqueado',
    label: 'Bloqueado',
    progressWeight: OFFICIAL_STATUS_PROGRESS_SCALE.bloqueado,
    isReadyToDeliver: false,
    isPostDevWaitStage: false,
    isStoppedImpediment: true,
  }),
  Object.freeze({
    key: 'rechazado',
    label: 'Rechazado',
    progressWeight: OFFICIAL_STATUS_PROGRESS_SCALE.rechazado,
    isReadyToDeliver: false,
    isPostDevWaitStage: false,
    isStoppedImpediment: true,
  }),
])

/**
 * Los 3 tramos oficiales post-desarrollo auditados por el KPI 03 de Tiempos de Espera.
 */
export const POST_DEV_WAIT_STAGES = Object.freeze([
  Object.freeze({ key: 'en revision', label: 'En Revisión' }),
  Object.freeze({ key: 'pr aprobado', label: 'PR Aprobado' }),
  Object.freeze({ key: 'listo para qa', label: 'Listo para QA' }),
])

/**
 * Milisegundos por hora y por día para métricas de precisión horaria en SLA de MRs.
 */
const MS_PER_HOUR = 1000 * 60 * 60
const MS_PER_DAY = MS_PER_HOUR * 24

const STATUS_DESCRIPTOR_BY_KEY = new Map(
  OFFICIAL_CLICKUP_STATUS_DESCRIPTORS.map((descriptor) => [descriptor.key, descriptor])
)

// ============================================================================
// UTILIDADES INTERNAS Y RESOLUCIÓN DE UNIVERSO DE CONTEO
// ============================================================================

/**
 * Normaliza un identificador de tarea de ClickUp (`Task ID`, `Parent ID`) eliminando
 * prefijos `#`, espacios y artefactos nulos.
 *
 * @param {unknown} rawId - Valor crudo del ID
 * @returns {string} ID normalizado en minúsculas o `''`
 */
function normalizeTaskIdToken(rawId) {
  if (rawId === null || rawId === undefined) return ''
  const cleaned = String(rawId)
    .replace(/[\[\]{}"']/g, '')
    .replace(/^#+/, '')
    .trim()
    .toLowerCase()
  if (!cleaned || cleaned === 'null' || cleaned === 'none' || cleaned === 'undefined' || cleaned === '-') {
    return ''
  }
  return cleaned
}

/**
 * Normaliza texto libre (sin tildes, minúsculas y espacios simples) para comparaciones
 * case-insensitive deterministas.
 *
 * @param {unknown} rawValue - Cadena de entrada
 * @returns {string} Cadena normalizada
 */
function normalizeToken(rawValue) {
  if (rawValue === null || rawValue === undefined) return ''
  return String(rawValue)
    .replace(/[\[\]{}"']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Extrae una lista de IDs hijos desde la columna opcional `"Subtask ID's"` de ClickUp.
 *
 * @param {unknown} rawSubtaskIds - Valor crudo de `"Subtask ID's"`
 * @returns {Array<string>} Arreglo de Task IDs normalizados
 */
function extractDeclaredSubtaskIds(rawSubtaskIds) {
  if (!rawSubtaskIds) return []
  const list = Array.isArray(rawSubtaskIds)
    ? rawSubtaskIds
    : String(rawSubtaskIds).split(/[,;|]+/)
  return list.map((token) => normalizeTaskIdToken(token)).filter(Boolean)
}

/**
 * Determina si una fila representa una `Épica / Hito` (`Milestone`) bajo la
 * nomenclatura Agile estándar o el vocabulario crudo de ClickUp.
 *
 * @param {Object} row - Fila de tarea
 * @returns {boolean} `true` si es una `Épica / Hito`
 */
function isAgileEpicOrMilestone(row) {
  if (!row || typeof row !== 'object') return false
  if (row.agileTaskType === 'Épica / Hito') return true
  if (isEpicMilestoneTask(row)) return true
  return resolveAgileTaskType(row['Task Type'] ?? row['Type']) === 'Épica / Hito'
}

/**
 * Resuelve en una pasada `O(N)` el Universo Oficial de Conteo Operativo del Sprint,
 * garantizando paridad 1:1 entre `SOLO_VISIBLES` y `TODAS_LAS_COLUMNAS`:
 *   - Si una `Épica / Hito` (`Milestone`) tiene subtareas hijas presentes en el CSV
 *     (`hasSubtasksInCsv === true` o referenciada vía `Parent ID` / `Subtask ID's`
 *     dentro del mismo lote), se separa en `containerEpicsWithSubtasks` para NO
 *     duplicar peso sobre sus subtareas entregables.
 *   - Si una `Épica / Hito` NO tiene subtareas en el CSV (`hasSubtasksInCsv === false`),
 *     se conserva en `deliverableRows` como entregable directo.
 *
 * @param {Array<Object>} rows - Filas del Sprint (crudas o sanitizadas por `CsvIngestionAdapter`)
 * @returns {{
 *   allRows: Array<Object>,
 *   deliverableRows: Array<Object>,
 *   containerEpicsWithSubtasks: Array<Object>,
 *   parentIdsWithChildrenInCsv: Set<string>,
 *   childrenByParentId: Map<string, Array<Object>>
 * }}
 */
export function resolveDeliverableCountingUniverse(rows = []) {
  const allRows = (Array.isArray(rows) ? rows : []).filter(
    (row) =>
      row !== null &&
      typeof row === 'object' &&
      row.isForeignSquadTask !== true &&
      row.isOfficialSprintTask !== false &&
      row.incongruenceType !== 'INFILTRACION_SQUAD_EXTERNO' &&
      row.incongruenceType !== 'TAREA_ARCHIVADA'
  )

  const presentTaskIds = new Set()
  const parentIdsWithChildrenInCsv = new Set()
  const childrenByParentId = new Map()

  for (const row of allRows) {
    const taskId = normalizeTaskIdToken(row['Task ID'] ?? row.taskId ?? row.id)
    if (taskId) {
      presentTaskIds.add(taskId)
    }
  }

  for (const row of allRows) {
    const parentId = normalizeTaskIdToken(row['Parent ID'] ?? row.parentId)
    if (parentId && presentTaskIds.has(parentId)) {
      parentIdsWithChildrenInCsv.add(parentId)
      if (!childrenByParentId.has(parentId)) {
        childrenByParentId.set(parentId, [])
      }
      childrenByParentId.get(parentId).push(row)
    }

    const rowId = normalizeTaskIdToken(row['Task ID'] ?? row.taskId ?? row.id)
    if (rowId) {
      const declaredChildren = extractDeclaredSubtaskIds(row["Subtask ID's"] ?? row.subtaskIds)
      if (declaredChildren.some((childId) => presentTaskIds.has(childId))) {
        parentIdsWithChildrenInCsv.add(rowId)
      }
    }
  }

  // Hito #26.9-A: descarte universal de Épicas/Hitos (con o sin hijas detectadas por
  // `Parent ID`) para que `Vista Activa` y `Todas las Columnas` den el mismo universo.
  const deliverableRows = []
  const containerEpicsWithSubtasks = []

  for (const row of allRows) {
    if (isAgileEpicOrMilestone(row)) {
      containerEpicsWithSubtasks.push(row)
    } else {
      deliverableRows.push(row)
    }
  }

  return {
    allRows,
    deliverableRows,
    containerEpicsWithSubtasks,
    excludedEpicRows: containerEpicsWithSubtasks,
    parentIdsWithChildrenInCsv,
    childrenByParentId,
  }
}

/**
 * Atajo único hacia el universo oficial de entregables (sin Épicas/Hitos, sin tareas
 * foráneas ni archivadas) consumido por KPIs, ADVs, desarrolladores y Resumen Ejecutivo.
 *
 * @param {Array<Object>} rows - Filas del Sprint
 * @returns {Array<Object>} Entregables oficiales
 */
export function resolveOfficialDeliverableRows(rows = []) {
  return resolveDeliverableCountingUniverse(rows).deliverableRows
}

/**
 * Clasifica cualquier cadena de estado de ClickUp hacia uno de los 9 descriptores
 * reales de `OFFICIAL_CLICKUP_STATUS_DESCRIPTORS` sin perder ninguna tarea.
 *
 * @param {unknown} rawStatus - Valor crudo de `'Status'`
 * @returns {Readonly<{
 *   key: string,
 *   label: string,
 *   progressWeight: number,
 *   isReadyToDeliver: boolean,
 *   isPostDevWaitStage: boolean,
 *   isStoppedImpediment: boolean
 * }>}
 */
export function resolveCanonicalNineStatus(rawStatus) {
  const norm = normalizeToken(rawStatus)

  if (STATUS_DESCRIPTOR_BY_KEY.has(norm)) {
    return STATUS_DESCRIPTOR_BY_KEY.get(norm)
  }

  if (norm === 'approved' || norm === 'completado' || norm === 'cerrado' || norm === 'closed' || norm === 'done') {
    return STATUS_DESCRIPTOR_BY_KEY.get('aprobado')
  }
  if (norm === 'ready for qa' || norm === 'en qa' || norm === 'in qa' || norm.includes('listo para qa')) {
    return STATUS_DESCRIPTOR_BY_KEY.get('listo para qa')
  }
  if (norm === 'mr aprobado' || norm === 'pr approved' || norm.includes('pr aprobado')) {
    return STATUS_DESCRIPTOR_BY_KEY.get('pr aprobado')
  }
  if (norm === 'in review' || norm === 'code review' || norm.includes('en revision')) {
    return STATUS_DESCRIPTOR_BY_KEY.get('en revision')
  }
  if (norm === 'en curso' || norm === 'in progress' || norm === 'desarrollo' || norm.includes('en progreso')) {
    return STATUS_DESCRIPTOR_BY_KEY.get('en progreso')
  }
  if (norm === 'paused' || norm === 'en pausa' || norm.includes('pausad')) {
    return STATUS_DESCRIPTOR_BY_KEY.get('pausado')
  }
  if (norm === 'blocked' || norm === 'impedimento' || norm.includes('bloquead')) {
    return STATUS_DESCRIPTOR_BY_KEY.get('bloqueado')
  }
  if (norm === 'rejected' || norm === 'devuelto' || norm.includes('rechazad')) {
    return STATUS_DESCRIPTOR_BY_KEY.get('rechazado')
  }

  // Fallback seguro hacia vocabulario central si hubiese variantes adicionales
  const vocabDesc = resolveClickUpStatusDescriptor(rawStatus)
  if (vocabDesc?.key === FLOW_STAGE_KEYS.APPROVED) return STATUS_DESCRIPTOR_BY_KEY.get('aprobado')
  if (vocabDesc?.key === FLOW_STAGE_KEYS.READY_FOR_QA || vocabDesc?.key === FLOW_STAGE_KEYS.IN_QA) {
    return STATUS_DESCRIPTOR_BY_KEY.get('listo para qa')
  }
  if (vocabDesc?.key === FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA) return STATUS_DESCRIPTOR_BY_KEY.get('pr aprobado')
  if (vocabDesc?.key === FLOW_STAGE_KEYS.CODE_REVIEW) return STATUS_DESCRIPTOR_BY_KEY.get('en revision')
  if (vocabDesc?.key === FLOW_STAGE_KEYS.IN_DEVELOPMENT) return STATUS_DESCRIPTOR_BY_KEY.get('en progreso')
  if (vocabDesc?.key === FLOW_STAGE_KEYS.PAUSED) return STATUS_DESCRIPTOR_BY_KEY.get('pausado')
  if (vocabDesc?.key === FLOW_STAGE_KEYS.BLOCKED) return STATUS_DESCRIPTOR_BY_KEY.get('bloqueado')
  if (vocabDesc?.key === FLOW_STAGE_KEYS.REJECTED) return STATUS_DESCRIPTOR_BY_KEY.get('rechazado')

  return STATUS_DESCRIPTOR_BY_KEY.get('por hacer')
}

/**
 * Estados de freno operativo: se reportan aparte y quedan fuera del denominador del `%` de avance.
 */
export const OPERATIONAL_BRAKE_STATUS_KEYS = Object.freeze(['pausado', 'bloqueado'])
const BRAKE_STATUS_KEY_SET = new Set(OPERATIONAL_BRAKE_STATUS_KEYS)
const DUE_DATE_HEADER_TOKENS = new Set(['fecha limite', 'due date', 'due date text'])

function resolveRowDueDate(row) {
  if (!row || typeof row !== 'object') return null
  for (const key of Object.keys(row)) {
    if (!DUE_DATE_HEADER_TOKENS.has(normalizeToken(key))) continue
    const parsed = parseClickUpDate(row[key])
    if (parsed) return parsed
  }
  return parseClickUpDate(row.dueDate)
}

function isRowDueDateExpired(row, referenceDate) {
  const due = resolveRowDueDate(row)
  if (!due) return false
  const endOfDay = new Date(due.getTime())
  endOfDay.setHours(23, 59, 59, 999)
  return endOfDay.getTime() < referenceDate.getTime()
}

/**
 * Única fuente de verdad del flujo activo vs. freno operativo (Hito #26.9-A).
 * El `%` neto se calcula solo sobre entregables activos (`Por Hacer`, `En Progreso`,
 * `En Revisión`, `PR Aprobado`, `Listo QA`, `Aprobado` y `Rechazado`); `Pausado` y
 * `Bloqueado` no suman ni restan. Si no hay entregables activos retorna `0%`.
 *
 * @param {Array<Object>} deliverableRows - Entregables oficiales (sin Épicas)
 * @param {{ referenceDate?: Date }} [options]
 * @returns {Object} Conteos por estado, avance neto y KPIs de freno operativo
 */
export function summarizeDeliverableFlow(deliverableRows = [], options = {}) {
  const referenceDate = options?.referenceDate instanceof Date ? options.referenceDate : new Date()
  const safeRows = Array.isArray(deliverableRows) ? deliverableRows : []
  const countsByStatusKey = {}
  for (const descriptor of OFFICIAL_CLICKUP_STATUS_DESCRIPTORS) {
    countsByStatusKey[descriptor.key] = 0
  }

  let weightedSum = 0
  let activeDeliverablesCount = 0
  let overdueBlockedCount = 0

  for (const row of safeRows) {
    const descriptor = resolveCanonicalNineStatus(
      row['Status'] ?? row['Estado'] ?? row.status ?? row.estado
    )
    countsByStatusKey[descriptor.key] += 1
    if (BRAKE_STATUS_KEY_SET.has(descriptor.key)) {
      if (descriptor.key === 'bloqueado' && isRowDueDateExpired(row, referenceDate)) {
        overdueBlockedCount += 1
      }
      continue
    }
    activeDeliverablesCount += 1
    weightedSum += descriptor.progressWeight
  }

  const pausedCount = countsByStatusKey.pausado
  const blockedCount = countsByStatusKey.bloqueado

  return {
    totalDeliverablesCount: safeRows.length,
    activeDeliverablesCount,
    weightedSum,
    activeDeliverablesCount,
    netProgressPercent:
      activeDeliverablesCount > 0 ? round(weightedSum / activeDeliverablesCount, 1) : 0,
    countsByStatusKey,
    pausedCount,
    blockedCount,
    rejectedCount: countsByStatusKey.rechazado,
    operationalBrakeCount: pausedCount + blockedCount,
    overdueBlockedCount,
  }
}

/**
 * Normaliza el campo `'Complejidad (drop down)'` hacia las 4 etiquetas homologadas
 * del motor V1: `'Alta'`, `'Media'`, `'Baja'` y `'Sin estimar'`.
 *
 * @param {unknown} rawComplexity - Valor crudo del dropdown de complejidad
 * @returns {'Alta'|'Media'|'Baja'|'Sin estimar'} Etiqueta homologada
 */
export function normalizeHomologatedComplexityLabel(rawComplexity) {
  const legacyLevel = normalizeComplexityLevel(rawComplexity)
  if (legacyLevel === 'Alta' || legacyLevel === 'Crítica') return 'Alta'
  if (legacyLevel === 'Media') return 'Media'
  if (legacyLevel === 'Baja') return 'Baja'
  return 'Sin estimar'
}

/**
 * Normaliza el valor del campo `'Complejidad (drop down)'` (#39) hacia una de las
 * categorías históricas (`Alta`, `Media`, `Baja`, `Crítica`, `Sin especificar`).
 *
 * @param {unknown} rawComplexity - Valor crudo del dropdown de complejidad
 * @returns {string} Nivel de complejidad canónico
 */
export function normalizeComplexityLevel(rawComplexity) {
  if (rawComplexity === null || rawComplexity === undefined) {
    return 'Sin especificar'
  }

  const cleaned = String(rawComplexity).trim().toLowerCase()
  if (
    !cleaned ||
    cleaned === 'none' ||
    cleaned === 'null' ||
    cleaned === '-' ||
    cleaned === 'sin estimar' ||
    cleaned === 'sin especificar'
  ) {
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
    .filter((entry) => {
      if (!entry) return false
      const lower = entry.toLowerCase()
      return lower !== 'null' && lower !== 'none' && lower !== 'undefined' && lower !== '-'
    })

  if (actors.length === 0) {
    return emptyFallback ? [emptyFallback] : []
  }

  return Array.from(new Set(actors))
}

/**
 * Determina si una fila corresponde a un Bug según la convención oficial de ClickUp en EPIC.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {boolean} `true` si la tarea es un registro de `Bug / Error`
 */
export function isBugTaskRow(row) {
  return isBugTask(row)
}

/**
 * Calcula la mediana estadística de un arreglo numérico sin mutar el original.
 *
 * @param {Array<number>} values - Valores numéricos
 * @returns {number} Mediana redondeada a 2 decimales (`0` si está vacío)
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
 * Calcula la desviación estándar poblacional ($\sigma$) de un arreglo numérico
 * sin mutar la colección de entrada.
 *
 * @param {Array<number>} values - Valores numéricos
 * @returns {number} Desviación estándar redondeada a 2 decimales (`0` si está vacío)
 */
function computeStandardDeviation(values) {
  if (!Array.isArray(values) || values.length === 0) return 0
  const mean = meanBy(values)
  const variance =
    values.reduce((acc, val) => acc + (val - mean) ** 2, 0) / values.length
  return round(Math.sqrt(variance), 2)
}

/**
 * Formatea una cantidad de minutos en la notación horaria oficial de ClickUp (`'Xh Ym'`).
 *
 * @param {number} totalMinutes - Minutos totales (`>= 0`)
 * @returns {string} Duración formateada (ej. `'31h 34m'`, `'0h 0m'`)
 */
function formatMinutesToClickUpHours(totalMinutes) {
  const safeMinutes =
    typeof totalMinutes === 'number' && Number.isFinite(totalMinutes) && totalMinutes > 0
      ? Math.round(totalMinutes)
      : 0
  const wholeHours = Math.floor(safeMinutes / 60)
  const remainingMinutes = safeMinutes % 60
  return `${wholeHours}h ${remainingMinutes}m`
}

/**
 * Proyecta una fila cruda o previamente enriquecida hacia un registro trazable y
 * filtrable para tablas, gráficas y modales sin duplicar co-asignados.
 *
 * @param {Object} row - Fila de tarea del CSV
 * @returns {Object} Ítem normalizado de trazabilidad de tarea
 */
function buildFilterableTaskSummary(row) {
  const rawTaskId = String(row['Task ID'] ?? row.taskId ?? row.id ?? '')
    .replace(/^#+/, '')
    .trim()
  const rawStatusValue = row['Status'] ?? row['Estado'] ?? row.status ?? row.estado
  const statusDescriptor = resolveCanonicalNineStatus(rawStatusValue)
  const progressPercent = resolveOfficialStatusProgress(rawStatusValue)
  const agileTaskType =
    row.agileTaskType || resolveAgileTaskType(row['Task Type'] ?? row['Type'])
  const complexity = normalizeHomologatedComplexityLabel(
    row['Complejidad (drop down)'] ??
      row['Complejidad'] ??
      row['Complexity'] ??
      row.complexity
  )

  const rawParsedAssignees = Array.isArray(row.allAssignees) && row.allAssignees.length > 0
    ? row.allAssignees
    : extractIndividualActors(
        row['Assignee'] ??
          row['Assignees'] ??
          row['Persona asignada'] ??
          row['Personas asignadas'] ??
          row.assignee,
        null
      )

  let parsedAssignees = rawParsedAssignees
  if (rawParsedAssignees.length > 1) {
    const rawApprovers =
      row['Aprobador MR (users)'] ?? row['Aprobador MR'] ?? row['Aprobador'] ?? row.approver ?? ''
    const approverNorms = new Set(
      extractIndividualActors(rawApprovers, null)
        .map((ap) =>
          String(ap || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim()
        )
        .filter(Boolean)
    )
    if (approverNorms.size > 0) {
      const filtered = rawParsedAssignees.filter((name) => {
        const norm = String(name || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim()
        return !approverNorms.has(norm)
      })
      if (filtered.length > 0) {
        parsedAssignees = filtered
      }
    }
  }

  const primaryAssignee =
    parsedAssignees.length > 0
      ? parsedAssignees[0]
      : row.primaryAssignee || 'Sin responsable'
  const coAssigneesCount = Math.max(0, parsedAssignees.length - 1)

  const parentId = String(row['Parent ID'] ?? row.parentId ?? '').trim() || null
  const parentName = String(row['Parent Name'] ?? row.parentName ?? '').trim() || null
  const taskName = String(row['Task Name'] ?? row.taskName ?? '').trim()

  let moduleName = row.moduleName || parentName || null
  if (!moduleName && taskName) {
    const dashIndex = taskName.indexOf(' - ')
    const colonIndex = taskName.indexOf(':')
    const splitIdx =
      dashIndex > 0 && colonIndex > 0
        ? Math.min(dashIndex, colonIndex)
        : dashIndex > 0
          ? dashIndex
          : colonIndex
    if (splitIdx > 0 && splitIdx <= 48) {
      moduleName = taskName.slice(0, splitIdx).trim()
    }
  }

  return {
    taskId: rawTaskId || null,
    taskName,
    agileTaskType,
    isBug: isBugTask(row) || agileTaskType === 'Bug / Error',
    rawTaskType: row['Task Type'] ?? row['Type'] ?? null,
    statusKey: statusDescriptor.key,
    statusLabel: statusDescriptor.label,
    progressPercent,
    isReadyToDeliver: statusDescriptor.isReadyToDeliver,
    primaryAssignee,
    coAssigneesCount,
    allAssignees: parsedAssignees.length > 0 ? parsedAssignees : ['Sin responsable'],
    complexity,
    priority:
      String(row['Priority'] ?? row['Prioridad'] ?? row.priority ?? '').trim() || null,
    parentId,
    parentName,
    moduleName,
    hasSubtasksInCsv: Boolean(row.hasSubtasksInCsv),
    clickupUrl:
      row.clickupUrl || (rawTaskId ? `https://app.clickup.com/t/${rawTaskId}` : null),
    rawRow: row,
  }
}

/**
 * Resuelve el peso numérico asignado a un nivel de complejidad combinando la
 * configuración personalizada del usuario con `DEFAULT_COMPLEXITY_WEIGHTS`.
 *
 * @param {string} complexityLevel - Nivel normalizado (`Alta`, `Media`, `Baja`, etc.)
 * @param {Object} weightsMap - Mapa de pesos activos
 * @returns {number} Peso positivo (`>= 1`)
 */
function resolveWeightForComplexity(complexityLevel, weightsMap = DEFAULT_COMPLEXITY_WEIGHTS) {
  const candidate = weightsMap?.[complexityLevel]
  if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
    return candidate
  }

  if (complexityLevel === 'Crítica') {
    return Number(weightsMap?.Alta ?? DEFAULT_COMPLEXITY_WEIGHTS.Alta ?? 3)
  }

  return Number(
    DEFAULT_COMPLEXITY_WEIGHTS[complexityLevel] ??
      DEFAULT_COMPLEXITY_WEIGHTS['Sin estimar'] ??
      DEFAULT_COMPLEXITY_WEIGHTS['Sin especificar'] ??
      1
  )
}

/**
 * Determina la fecha de corte efectiva para medición de días de espera en cola:
 *   1. Si `referenceCorteDate` fue provista y es válida, la utiliza (ajustando a fin
 *      del día local `23:59:59.999` si viene truncada a medianoche `00:00:00.000` para
 *      no invalidar cierres ocurridos ese mismo día).
 *   2. Si no se provee, toma como ancla determinista la máxima marca temporal válida
 *      del propio CSV (`Fecha de Fin (DES)`, `Date Done`, `Date Updated`, `Start Date`,
 *      jamás `Due Date`).
 *   3. Como último recurso en CSV completamente desprovistos de fechas, usa `new Date()`.
 *
 * @param {Array<Object>} allRows - Todas las filas del lote
 * @param {Date|string|number|null|undefined} referenceCorteDate - Fecha de corte opcional
 * @returns {Date} Instancia `Date` válida de corte
 */
function resolveEffectiveCutoffDate(allRows, referenceCorteDate) {
  const parsedExplicit = parseClickUpDate(referenceCorteDate)
  if (parsedExplicit) {
    const isMidnightOnly =
      typeof referenceCorteDate === 'string' &&
      !/\d{1,2}:\d{2}/.test(referenceCorteDate) &&
      parsedExplicit.getHours() === 0 &&
      parsedExplicit.getMinutes() === 0 &&
      parsedExplicit.getSeconds() === 0

    if (isMidnightOnly) {
      const endOfDay = new Date(parsedExplicit.getTime())
      endOfDay.setHours(23, 59, 59, 999)
      return endOfDay
    }
    return parsedExplicit
  }

  let maxEpochMs = null
  for (const row of allRows) {
    const candidateDates = [
      resolveEffectiveEndDate(row),
      parseClickUpDate(row['Start Date'] ?? row.start_date),
    ]
    for (const candidate of candidateDates) {
      if (candidate && (maxEpochMs === null || candidate.getTime() > maxEpochMs)) {
        maxEpochMs = candidate.getTime()
      }
    }
  }

  return maxEpochMs !== null ? new Date(maxEpochMs) : new Date()
}

// ============================================================================
// CALCULADORAS CORE V1 (KPIs 01 AL 04 — PARIDAD DUAL CSV 1:1)
// ============================================================================

/**
 * ============================================================================
 * KPI 01 V1: Avance General del Sprint (`calculateKpi01GeneralProgress`)
 * ============================================================================
 * Calcula sobre el universo único de entregables (`resolveDeliverableCountingUniverse`):
 *   - Media ponderada oficial de avance según `OFFICIAL_STATUS_PROGRESS_SCALE`
 *     (`aprobado=100`, `listo para qa=90`, `pr aprobado=70`, `en revision=50`,
 *     `en progreso=25`, demás estados `0`), acompañada de la media ponderada por
 *     complejidad (`complexityWeightedProgressPercent`).
 *   - Mediana y desviación estándar poblacional de los porcentajes de avance.
 *   - Conteo de tareas activas (con movimiento `> 0%` y en ejecución) frente al
 *     universo total entregable, excluyendo Épicas contenedoras con subtareas en el CSV.
 *   - Lista filtrable de tareas lista para consumo en tarjetas, gráficas y modales.
 *
 * @param {Array<Object>} rows - Filas del Sprint (`SOLO_VISIBLES` o `TODAS_LAS_COLUMNAS`)
 * @returns {Object} Resumen estadístico y trazabilidad filtrable del Avance General
 */
/**
 * Media ponderada por complejidad solo sobre trabajo activo de Historias/Tareas:
 * excluye `Pausado`/`Bloqueado` y los Bugs (categoría propia, sin inflar `Sin estimar`).
 */
function computeComplexityWeightedProgress(filterableTasks) {
  let numerator = 0
  let denominator = 0
  for (const task of filterableTasks) {
    if (task.isBug || BRAKE_STATUS_KEY_SET.has(task.statusKey)) continue
    const weight = resolveWeightForComplexity(task.complexity, DEFAULT_COMPLEXITY_WEIGHTS)
    numerator += task.progressPercent * weight
    denominator += weight
  }
  return denominator > 0 ? round(numerator / denominator, 1) : 0
}

function countProgressBuckets(filterableTasks) {
  const buckets = { active: 0, completed: 0, inFlight: 0, notStartedOrStopped: 0 }
  for (const task of filterableTasks) {
    if (task.progressPercent <= 0) {
      buckets.notStartedOrStopped += 1
      continue
    }
    buckets.active += 1
    if (task.progressPercent >= 100) buckets.completed += 1
    else buckets.inFlight += 1
  }
  return buckets
}

export function calculateKpi01GeneralProgress(rows = []) {
  const {
    allRows,
    deliverableRows,
    containerEpicsWithSubtasks,
  } = resolveDeliverableCountingUniverse(rows)

  const filterableTasks = deliverableRows.map((row) => buildFilterableTaskSummary(row))
  const containerEpicSummaries = containerEpicsWithSubtasks.map((row) =>
    buildFilterableTaskSummary(row)
  )

  const flow = summarizeDeliverableFlow(deliverableRows)
  const totalTasksCount = filterableTasks.length
  const progressScores = filterableTasks
    .filter((task) => !BRAKE_STATUS_KEY_SET.has(task.statusKey))
    .map((task) => task.progressPercent)

  // Avance neto sobre flujo activo (Pausado/Bloqueado fuera del denominador)
  const weightedProgressPercent = flow.netProgressPercent
  const complexityWeightedProgressPercent = computeComplexityWeightedProgress(filterableTasks)
  const progressBuckets = countProgressBuckets(filterableTasks)
  const activeTasksCount = progressBuckets.active
  const completedTasksCount = progressBuckets.completed
  const inFlightTasksCount = progressBuckets.inFlight
  const notStartedOrStoppedCount = progressBuckets.notStartedOrStopped

  const medianProgressPercent = computeMedian(progressScores)
  const stdDevProgressPercent = computeStandardDeviation(progressScores)

  return {
    kpiId: 'kpi-01-general-progress',
    generalProgressPercent: weightedProgressPercent,
    weightedProgressPercent,
    complexityWeightedProgressPercent,
    medianProgressPercent,
    stdDevProgressPercent,
    totalTasksCount,
    totalDeliverablesCount: flow.totalDeliverablesCount,
    activeDeliverablesCount: flow.activeDeliverablesCount,
    pausedCount: flow.pausedCount,
    blockedCount: flow.blockedCount,
    operationalBrakeCount: flow.operationalBrakeCount,
    overdueBlockedCount: flow.overdueBlockedCount,
    bugItemsExcludedFromComplexityCount: filterableTasks.filter((task) => task.isBug).length,
    activeTasksCount,
    completedTasksCount,
    inFlightTasksCount,
    notStartedOrStoppedCount,
    activeVsTotalRatioPercent:
      totalTasksCount > 0 ? round((activeTasksCount / totalTasksCount) * 100, 1) : 0,
    rawCsvRowCount: allRows.length,
    containerEpicsExcludedCount: containerEpicSummaries.length,
    scaleApplied: OFFICIAL_STATUS_PROGRESS_SCALE,
    tasks: filterableTasks,
    containerEpics: containerEpicSummaries,
  }
}

/**
 * ============================================================================
 * KPI 02 V1: Listo para Entregar y Estado del Trabajo (`calculateKpi02ReadyToDeliverAndWorkState`)
 * ============================================================================
 * Evalúa el mismo universo entregable (`deliverableRows`) sin duplicar co-asignaciones:
 *   - Conteo y porcentaje de tareas en recta final (`aprobado` + `listo para qa` + `pr aprobado`).
 *   - Desglose exhaustivo y excluyente por los 9 estados reales de ClickUp
 *     (`Aprobado`, `Listo para QA`, `PR Aprobado`, `En Revisión`, `En Progreso`,
 *     `Por Hacer`, `Pausado`, `Bloqueado`, `Rechazado`), permitiendo encender o apagar
 *     estados en vivo desde la UI manteniendo suma exacta igual a `totalTasksCount`.
 *
 * @param {Array<Object>} rows - Filas del Sprint (`SOLO_VISIBLES` o `TODAS_LAS_COLUMNAS`)
 * @returns {Object} Métricas de recta final y distribución completa en los 9 estados oficiales
 */
export function calculateKpi02ReadyToDeliverAndWorkState(rows = []) {
  const {
    allRows,
    deliverableRows,
    containerEpicsWithSubtasks,
  } = resolveDeliverableCountingUniverse(rows)

  const bucketsByKey = new Map()
  for (const descriptor of OFFICIAL_CLICKUP_STATUS_DESCRIPTORS) {
    bucketsByKey.set(descriptor.key, [])
  }

  const allDeliverableSummaries = []
  const readyToDeliverTasks = []
  const inConstructionOrQueueTasks = []

  for (const row of deliverableRows) {
    const taskSummary = buildFilterableTaskSummary(row)
    allDeliverableSummaries.push(taskSummary)

    const bucket = bucketsByKey.get(taskSummary.statusKey)
    if (bucket) {
      bucket.push(taskSummary)
    } else {
      bucketsByKey.get('por hacer').push(taskSummary)
    }

    if (taskSummary.isReadyToDeliver) {
      readyToDeliverTasks.push(taskSummary)
    } else {
      inConstructionOrQueueTasks.push(taskSummary)
    }
  }

  const flow = summarizeDeliverableFlow(deliverableRows)
  const totalTasksCount = allDeliverableSummaries.length
  const readyToDeliverCount = readyToDeliverTasks.length
  const readyToDeliverPercent =
    flow.activeDeliverablesCount > 0
      ? round((readyToDeliverCount / flow.activeDeliverablesCount) * 100, 1)
      : 0

  const statusBreakdown = []
  const byStatus = {}

  for (const descriptor of OFFICIAL_CLICKUP_STATUS_DESCRIPTORS) {
    const statusTasks = bucketsByKey.get(descriptor.key) || []
    const count = statusTasks.length
    const percentage =
      totalTasksCount > 0 ? round((count / totalTasksCount) * 100, 1) : 0
    const activePercentage = BRAKE_STATUS_KEY_SET.has(descriptor.key)
      ? null
      : flow.activeDeliverablesCount > 0
        ? round((count / flow.activeDeliverablesCount) * 100, 1)
        : 0

    const entry = {
      key: descriptor.key,
      label: descriptor.label,
      progressWeight: descriptor.progressWeight,
      isReadyToDeliver: descriptor.isReadyToDeliver,
      enabledByDefault: true,
      count,
      percentage,
      activePercentage,
      tasks: statusTasks,
    }

    statusBreakdown.push(entry)
    byStatus[descriptor.label] = entry
    byStatus[descriptor.key] = entry
  }

  const approvedCount = bucketsByKey.get('aprobado').length
  const readyForQaCount = bucketsByKey.get('listo para qa').length
  const prApprovedCount = bucketsByKey.get('pr aprobado').length
  const qaTasks = bucketsByKey.get('listo para qa') || []
  const prApprovedTasks = bucketsByKey.get('pr aprobado') || []

  return {
    kpiId: 'kpi-02-ready-and-work-state',
    totalTasksCount,
    totalDeliverablesCount: flow.totalDeliverablesCount,
    activeDeliverablesCount: flow.activeDeliverablesCount,
    pausedCount: flow.pausedCount,
    blockedCount: flow.blockedCount,
    operationalBrakeCount: flow.operationalBrakeCount,
    overdueBlockedCount: flow.overdueBlockedCount,
    rawCsvRowCount: allRows.length,
    containerEpicsExcludedCount: containerEpicsWithSubtasks.length,
    readyToDeliverCount,
    readyToDeliverPercent,
    approvedCount,
    readyForQaCount,
    qaCount: readyForQaCount,
    prApprovedCount,
    qaAndPrCount: readyForQaCount,
    inConstructionOrQueueCount: inConstructionOrQueueTasks.length,
    statusBreakdown,
    byStatus,
    readyToDeliverTasks,
    qaTasks,
    prApprovedTasks,
    inConstructionOrQueueTasks,
    tasks: allDeliverableSummaries,
  }
}

/**
 * ============================================================================
 * KPI 03 V1: Tiempos de Espera Post-Desarrollo, Aprobador MR y Complejidad
 * (`calculateKpi03WaitTimesAndComplexity`)
 * ============================================================================
 * Reglas de Negocio y Candados Anti-Falsos Positivos:
 *   1. Días de espera post-desarrollo:
 *      Calcula días transcurridos desde `resolveEffectiveEndDate(row)` (`Fecha de Fin (DES)`
 *      -> `Date Done` -> `Date Updated`, jamás `Due Date`) hasta `referenceCorteDate` en los
 *      3 tramos post-desarrollo: `'En Revisión'`, `'PR Aprobado'` y `'Listo para QA'`.
 *   2. Candado obligatorio en `'Aprobador MR (users)'`:
 *      Si `columnAvailability?.['Aprobador MR (users)']?.isEmptyInCsv === true` (o si ninguna
 *      fila tiene aprobador asignado), retorna `mrCoverageStatus: 'SIN_DATOS_CSV'`,
 *      `mrCoveragePercent: null` (PROHIBIDO retornar `100%` por `0/0`) y
 *      `missingMrCount: rows.length`.
 *   3. Candado obligatorio en `'Complejidad (drop down)'`:
 *      Desglose en `'Alta'`, `'Media'`, `'Baja'` y `'Sin estimar'`, activando
 *      `complexityDataMissing: true` cuando el 100% viene como `'Sin estimar'`
 *      (o cuando `columnAvailability?.['Complejidad (drop down)']?.isEmptyInCsv === true`).
 *
 * @param {Array<Object>} rows - Filas del Sprint (`SOLO_VISIBLES` o `TODAS_LAS_COLUMNAS`)
 * @param {Object} [columnAvailability={}] - Mapa de disponibilidad emitido por `DynamicSchemaProfiler`
 * @param {Date|string|number|null} [referenceCorteDate=null] - Fecha de corte de referencia
 * @returns {Object} Tiempos de espera por tramo post-dev y cobertura blindada de MR y Complejidad
 */
export function calculateKpi03WaitTimesAndComplexity(
  rows = [],
  columnAvailability = {},
  referenceCorteDate = null
) {
  const safeInputRows = Array.isArray(rows) ? rows : []
  const {
    allRows,
    deliverableRows,
    containerEpicsWithSubtasks,
  } = resolveDeliverableCountingUniverse(safeInputRows)

  const effectiveCorteDate = resolveEffectiveCutoffDate(allRows, referenceCorteDate)

  // 1. Espera en los 3 tramos post-desarrollo: En Revisión, PR Aprobado y Listo para QA
  const stageBuckets = new Map(
    POST_DEV_WAIT_STAGES.map((stage) => [
      stage.key,
      { key: stage.key, label: stage.label, tasks: [], measuredWaitDays: [] },
    ])
  )

  const postDevTasks = []
  const allMeasuredWaitDays = []

  // Contadores para cobertura de Aprobador MR y Complejidad sobre el universo entregable
  let populatedMrDeliverableCount = 0
  const complexityBuckets = new Map(
    HOMOLOGATED_COMPLEXITY_LEVELS.map((level) => [
      level,
      { level, tasks: [], measuredWaitDays: [] },
    ])
  )
  const bugComplexityBucket = { tasks: [], measuredWaitDays: [] }

  for (const row of deliverableRows) {
    const summary = buildFilterableTaskSummary(row)
    const approvers = extractIndividualActors(
      row['Aprobador MR (users)'] ?? row['Aprobador MR'] ?? row['Aprobador'] ?? row.approver,
      null
    )
    const hasApprover = approvers.length > 0
    if (hasApprover) {
      populatedMrDeliverableCount += 1
    }

    let waitDays = null
    let effectiveEndIso = null

    if (stageBuckets.has(summary.statusKey)) {
      const effectiveEnd = resolveEffectiveEndDate(row)
      if (effectiveEnd) {
        effectiveEndIso = effectiveEnd.toISOString()
        const diff = calculateExactDiffInDays(effectiveEnd, effectiveCorteDate, 2)
        if (diff !== null) {
          waitDays = diff
        } else if (
          effectiveEnd.getFullYear() === effectiveCorteDate.getFullYear() &&
          effectiveEnd.getMonth() === effectiveCorteDate.getMonth() &&
          effectiveEnd.getDate() === effectiveCorteDate.getDate()
        ) {
          waitDays = 0
        }
      }

      const enrichedStageTask = {
        ...summary,
        approvers,
        hasApprover,
        effectiveEndDateIso: effectiveEndIso,
        waitDays,
      }

      postDevTasks.push(enrichedStageTask)
      const stageBucket = stageBuckets.get(summary.statusKey)
      stageBucket.tasks.push(enrichedStageTask)

      if (typeof waitDays === 'number') {
        stageBucket.measuredWaitDays.push(waitDays)
        allMeasuredWaitDays.push(waitDays)
      }
    }

    const compBucket = summary.isBug
      ? bugComplexityBucket
      : complexityBuckets.get(summary.complexity) || complexityBuckets.get('Sin estimar')
    compBucket.tasks.push({
      ...summary,
      approvers,
      hasApprover,
      effectiveEndDateIso: effectiveEndIso,
      waitDays,
    })
    if (typeof waitDays === 'number') {
      compBucket.measuredWaitDays.push(waitDays)
    }
  }

  const stageBreakdown = []
  const byStage = {}
  for (const stage of POST_DEV_WAIT_STAGES) {
    const bucket = stageBuckets.get(stage.key)
    const count = bucket.tasks.length
    const measuredCount = bucket.measuredWaitDays.length
    const averageWaitDays =
      measuredCount > 0 ? round(meanBy(bucket.measuredWaitDays), 2) : null
    const medianWaitDays =
      measuredCount > 0 ? computeMedian(bucket.measuredWaitDays) : null
    const maxWaitDays =
      measuredCount > 0 ? round(Math.max(...bucket.measuredWaitDays), 2) : null

    const stageStats = {
      key: stage.key,
      label: stage.label,
      count,
      measuredCount,
      unmeasuredCount: count - measuredCount,
      averageWaitDays,
      medianWaitDays,
      maxWaitDays,
      tasks: bucket.tasks,
    }

    stageBreakdown.push(stageStats)
    byStage[stage.label] = stageStats
    byStage[stage.key] = stageStats
  }

  // 2. Candado obligatorio en Aprobador MR
  const mrAvailabilityMeta = columnAvailability?.['Aprobador MR (users)']
  const isMrEmptyByProfiler = mrAvailabilityMeta?.isEmptyInCsv === true
  const isMrCompletelyEmpty = isMrEmptyByProfiler || populatedMrDeliverableCount === 0

  const mrCoverageStatus = isMrCompletelyEmpty ? 'SIN_DATOS_CSV' : 'DISPONIBLE'
  const mrCoveragePercent =
    isMrCompletelyEmpty || deliverableRows.length === 0
      ? null
      : round((populatedMrDeliverableCount / deliverableRows.length) * 100, 1)

  const missingMrCount = isMrEmptyByProfiler
    ? safeInputRows.length
    : isMrCompletelyEmpty
      ? safeInputRows.length
      : deliverableRows.length - populatedMrDeliverableCount

  // 3. Candado obligatorio en Complejidad (los Bugs viven en su propia categoría `Bug`)
  const totalDeliverables = deliverableRows.length
  const bugItemsCount = bugComplexityBucket.tasks.length
  const storyDeliverables = totalDeliverables - bugItemsCount
  const complexityBreakdown = []
  const byComplexity = {}

  for (const level of HOMOLOGATED_COMPLEXITY_LEVELS) {
    const bucket = complexityBuckets.get(level)
    const count = bucket.tasks.length
    const percentage =
      storyDeliverables > 0 ? round((count / storyDeliverables) * 100, 1) : 0
    const measuredCount = bucket.measuredWaitDays.length

    const levelSummary = {
      level,
      count,
      percentage,
      measuredWaitCount: measuredCount,
      averageWaitDays:
        measuredCount > 0 ? round(meanBy(bucket.measuredWaitDays), 2) : null,
      medianWaitDays:
        measuredCount > 0 ? computeMedian(bucket.measuredWaitDays) : null,
      tasks: bucket.tasks,
    }

    complexityBreakdown.push(levelSummary)
    byComplexity[level] = levelSummary
  }

  const unestimatedCount = byComplexity['Sin estimar']?.count ?? 0
  const estimatedCount = storyDeliverables - unestimatedCount
  const isComplexityEmptyByProfiler =
    columnAvailability?.['Complejidad (drop down)']?.isEmptyInCsv === true
  const complexityDataMissing =
    isComplexityEmptyByProfiler || storyDeliverables === 0 || estimatedCount === 0
  const complexityCoverageStatus = complexityDataMissing ? 'SIN_DATOS_CSV' : 'DISPONIBLE'
  const complexityCoveragePercent = complexityDataMissing
    ? null
    : round((estimatedCount / storyDeliverables) * 100, 1)

  return {
    kpiId: 'kpi-03-wait-times-and-complexity',
    referenceCorteDateIso: effectiveCorteDate.toISOString(),
    totalTasksCount: totalDeliverables,
    rawCsvRowCount: allRows.length,
    containerEpicsExcludedCount: containerEpicsWithSubtasks.length,
    totalInPostDevQueue: postDevTasks.length,
    measuredWaitTasksCount: allMeasuredWaitDays.length,
    unmeasuredWaitTasksCount: postDevTasks.length - allMeasuredWaitDays.length,
    averageWaitDays:
      allMeasuredWaitDays.length > 0 ? round(meanBy(allMeasuredWaitDays), 2) : null,
    medianWaitDays:
      allMeasuredWaitDays.length > 0 ? computeMedian(allMeasuredWaitDays) : null,
    maxWaitDays:
      allMeasuredWaitDays.length > 0 ? round(Math.max(...allMeasuredWaitDays), 2) : null,
    stageBreakdown,
    byStage,
    postDevTasks,
    mrCoverageStatus,
    mrCoveragePercent,
    populatedMrCount: isMrCompletelyEmpty ? 0 : populatedMrDeliverableCount,
    missingMrCount,
    deliverableMissingMrCount: isMrCompletelyEmpty
      ? totalDeliverables
      : totalDeliverables - populatedMrDeliverableCount,
    complexityDataMissing,
    complexityCoverageStatus,
    complexityCoveragePercent,
    estimatedComplexityCount: estimatedCount,
    unestimatedComplexityCount: unestimatedCount,
    complexityBreakdown,
    byComplexity,
    bugComplexityGroup: {
      key: 'bug',
      label: 'Bug',
      count: bugItemsCount,
      tasks: bugComplexityBucket.tasks,
    },
  }
}

/**
 * Consolida en `O(N)` las horas registradas (`Time Logged` y `Time Logged Rolled Up`)
 * en el Squad `'App Web'` evitando tanto el doble conteo entre padres e hijas como
 * la pérdida de horas cuando una Épica registra `'31h 34m'` y sus subtareas `'0h'`.
 *
 * @param {Array<Object>} allRows - Todas las filas del CSV
 * @param {Map<string, Array<Object>>} childrenByParentId - Subtareas presentes indexadas por `Parent ID`
 * @returns {{
 *   totalMinutes: number,
 *   readyMinutes: number,
 *   tasksWithLoggedHoursCount: number,
 *   hoursEntries: Array<Object>
 * }}
 */
function consolidateWebSquadHours(allRows, childrenByParentId) {
  // 1. Precalcular minutos directos declarados por cada fila
  const directMinutesByRow = new Map()
  const childrenDirectSumByParentId = new Map()

  for (const row of allRows) {
    const directMin =
      typeof row.directTimeLoggedMinutes === 'number'
        ? row.directTimeLoggedMinutes
        : parseClickUpDurationToMinutes(row['Time Logged'] ?? row['Time Spent'])
    directMinutesByRow.set(row, directMin)

    const parentId = normalizeTaskIdToken(row['Parent ID'] ?? row.parentId)
    if (parentId && childrenByParentId.has(parentId)) {
      childrenDirectSumByParentId.set(
        parentId,
        (childrenDirectSumByParentId.get(parentId) || 0) + directMin
      )
    }
  }

  let totalMinutes = 0
  let readyMinutes = 0
  let tasksWithLoggedHoursCount = 0
  const hoursEntries = []

  for (const row of allRows) {
    const taskId = normalizeTaskIdToken(row['Task ID'] ?? row.taskId ?? row.id)
    const childRows = taskId ? childrenByParentId.get(taskId) || [] : []
    const hasChildrenInCsv = childRows.length > 0

    let effectiveMinutes = 0

    if (typeof row.effectiveTimeLoggedMinutes === 'number') {
      effectiveMinutes = Math.max(0, row.effectiveTimeLoggedMinutes)
    } else {
      const directMin = directMinutesByRow.get(row) || 0
      const rolledUpMin =
        typeof row.rolledUpTimeLoggedMinutes === 'number'
          ? row.rolledUpTimeLoggedMinutes
          : parseClickUpDurationToMinutes(row['Time Logged Rolled Up'])

      if (!hasChildrenInCsv) {
        effectiveMinutes = directMin > 0 ? directMin : rolledUpMin
      } else {
        const childrenSum = childrenDirectSumByParentId.get(taskId) || 0
        if (childrenSum === 0) {
          // Padre tiene p.ej. 31h 34m y todas sus subtareas tienen 0h -> conservar 100% sin pérdida
          effectiveMinutes = directMin > 0 ? directMin : rolledUpMin
        } else if (rolledUpMin > directMin && Math.abs(rolledUpMin - (directMin + childrenSum)) <= 2) {
          // ClickUp exportó Time Logged propio del padre separado de Time Logged Rolled Up
          effectiveMinutes = directMin
        } else if (directMin >= childrenSum) {
          // Time Logged del padre ya traía el acumulado de las hijas -> descontar hijas para no duplicar
          effectiveMinutes = Math.max(0, directMin - childrenSum)
        } else {
          effectiveMinutes = directMin
        }
      }
    }

    if (effectiveMinutes <= 0) continue

    totalMinutes += effectiveMinutes
    tasksWithLoggedHoursCount += 1

    const rowStatus = resolveCanonicalNineStatus(row['Status'] ?? row.status)
    const rowReadyShareMinutes = rowStatus.isReadyToDeliver ? effectiveMinutes : 0

    readyMinutes += rowReadyShareMinutes

    hoursEntries.push({
      ...buildFilterableTaskSummary(row),
      effectiveMinutes: round(effectiveMinutes, 2),
      effectiveHoursFormatted: formatMinutesToClickUpHours(effectiveMinutes),
      readyMinutes: round(rowReadyShareMinutes, 2),
    })
  }

  return {
    totalMinutes: round(totalMinutes, 2),
    readyMinutes: round(readyMinutes, 2),
    tasksWithLoggedHoursCount,
    hoursEntries,
  }
}

/**
 * Determina si la prioridad de una tarea corresponde al umbral crítico ejecutivo
 * (`URGENT` o `HIGH`).
 *
 * @param {unknown} rawPriority - Valor crudo de `'Priority'`
 * @returns {{ isCritical: boolean, isUrgent: boolean, isHigh: boolean }}
 */
function evaluateCriticalPriority(rawPriority) {
  const norm = normalizeToken(rawPriority)
  const isUrgent = norm === 'urgent' || norm === 'urgente' || norm === '1' || norm === 'critica'
  const isHigh = norm === 'high' || norm === 'alta' || norm === '2'
  return {
    isCritical: isUrgent || isHigh,
    isUrgent,
    isHigh,
  }
}

/**
 * ============================================================================
 * KPI 04 V1: Impedimentos / Tareas Críticas y Horas Invertidas (Exclusivo App Web)
 * (`calculateKpi04ImpedimentsOrWebHours`)
 * ============================================================================
 * Calcula para todos los Squads sobre el universo entregable (`deliverableRows`):
 *   - Tareas frenadas (`bloqueado` + `pausado` + `rechazado`) con desglose individual.
 *   - Tareas críticas (`URGENT` + `HIGH` en `'Priority'`) e intersección crítica-frenada.
 *
 * Y exclusivamente cuando `options.isWebSquad === true` (o `options.squadId` es `'App Web'`):
 *   - Horas totales invertidas formateadas (`'Xh Ym'`), horas decimales y minutos exactos.
 *   - Promedio de horas por tarea entregable (`averageHoursPerTask` y `'Xh Ym'`).
 *   - Porcentaje de horas invertidas en entregas listas (`aprobado` + `listo para qa` +
 *     `pr aprobado`), consolidando jerarquía padre/hijas sin pérdida ni doble conteo.
 *   - En Backend, Blockchain y App Mobile (`isWebSquad === false`), todos los campos de
 *     horas retornan `null` (`isHoursEnabled: false`).
 *
 * @param {Array<Object>} rows - Filas del Sprint (`SOLO_VISIBLES` o `TODAS_LAS_COLUMNAS`)
 * @param {Object} [options={ isWebSquad: false }] - Opciones de contexto del Squad
 * @param {boolean} [options.isWebSquad=false] - Habilita métricas horarias exclusivas de `'App Web'`
 * @param {string} [options.squadId] - Identificador alternativo del Squad para inferir `'App Web'`
 * @returns {Object} Impedimentos, criticidad y (solo en App Web) consolidación horaria
 */
export function calculateKpi04ImpedimentsOrWebHours(
  rows = [],
  options = { isWebSquad: false }
) {
  const {
    allRows,
    deliverableRows,
    containerEpicsWithSubtasks,
    childrenByParentId,
  } = resolveDeliverableCountingUniverse(rows)

  const webHoursAllowed =
    options?.isWebSquad === true ||
    (options?.isWebSquad === undefined && isAppWebSquad(options?.squadId))

  const stoppedTasks = []
  const blockedTasks = []
  const pausedTasks = []
  const rejectedTasks = []
  const criticalTasks = []
  const urgentTasks = []
  const highPriorityTasks = []
  const criticalAndStoppedTasks = []

  for (const row of deliverableRows) {
    const summary = buildFilterableTaskSummary(row)
    const isBlocked = summary.statusKey === 'bloqueado'
    const isPaused = summary.statusKey === 'pausado'
    const isRejected = summary.statusKey === 'rechazado'
    const isStopped = isBlocked || isPaused || isRejected

    if (isStopped) {
      stoppedTasks.push(summary)
      if (isBlocked) blockedTasks.push(summary)
      else if (isPaused) pausedTasks.push(summary)
      else if (isRejected) rejectedTasks.push(summary)
    }

    const priorityEval = evaluateCriticalPriority(
      row['Priority'] ?? row['Prioridad'] ?? row.priority
    )
    if (priorityEval.isCritical) {
      criticalTasks.push(summary)
      if (priorityEval.isUrgent) urgentTasks.push(summary)
      else if (priorityEval.isHigh) highPriorityTasks.push(summary)

      if (isStopped) {
        criticalAndStoppedTasks.push(summary)
      }
    }
  }

  const totalTasksCount = deliverableRows.length
  const stoppedTasksCount = stoppedTasks.length
  const criticalTasksCount = criticalTasks.length
  const brakeFlow = summarizeDeliverableFlow(deliverableRows)
  const operationalBrakeFields = {
    activeDeliverablesCount: brakeFlow.activeDeliverablesCount,
    totalDeliverablesCount: brakeFlow.totalDeliverablesCount,
    operationalBrakeCount: brakeFlow.operationalBrakeCount,
    overdueBlockedCount: brakeFlow.overdueBlockedCount,
  }

  if (!webHoursAllowed) {
    return {
      kpiId: 'kpi-04-impediments-or-web-hours',
      isHoursEnabled: false,
      totalTasksCount,
      ...operationalBrakeFields,
      rawCsvRowCount: allRows.length,
      containerEpicsExcludedCount: containerEpicsWithSubtasks.length,
      stoppedTasksCount,
      stoppedPercent:
        totalTasksCount > 0 ? round((stoppedTasksCount / totalTasksCount) * 100, 1) : 0,
      blockedCount: blockedTasks.length,
      pausedCount: pausedTasks.length,
      rejectedCount: rejectedTasks.length,
      blockedOrRejectedCount: blockedTasks.length + rejectedTasks.length,
      criticalTasksCount,
      criticalPercent:
        totalTasksCount > 0 ? round((criticalTasksCount / totalTasksCount) * 100, 1) : 0,
      urgentCount: urgentTasks.length,
      highPriorityCount: highPriorityTasks.length,
      criticalAndStoppedCount: criticalAndStoppedTasks.length,
      stoppedTasks,
      blockedTasks,
      pausedTasks,
      rejectedTasks,
      criticalTasks,
      urgentTasks,
      highPriorityTasks,
      criticalAndStoppedTasks,
      totalMinutes: null,
      totalHoursDecimal: null,
      totalHoursFormatted: null,
      averageMinutesPerTask: null,
      averageHoursPerTask: null,
      averageHoursFormatted: null,
      readyHoursMinutes: null,
      readyHoursFormatted: null,
      readyHoursPercent: null,
      tasksWithLoggedHoursCount: null,
      hoursEntries: null,
    }
  }

  const webHours = consolidateWebSquadHours(allRows, childrenByParentId)
  const totalHoursDecimal = round(webHours.totalMinutes / 60, 2)
  const averageMinutesPerTask =
    totalTasksCount > 0 ? round(webHours.totalMinutes / totalTasksCount, 2) : 0
  const averageHoursPerTask =
    totalTasksCount > 0 ? round(totalHoursDecimal / totalTasksCount, 2) : 0
  const readyHoursPercent =
    webHours.totalMinutes > 0
      ? round((webHours.readyMinutes / webHours.totalMinutes) * 100, 1)
      : 0

  return {
    kpiId: 'kpi-04-impediments-or-web-hours',
    isHoursEnabled: true,
    totalTasksCount,
    ...operationalBrakeFields,
    rawCsvRowCount: allRows.length,
    containerEpicsExcludedCount: containerEpicsWithSubtasks.length,
    stoppedTasksCount,
    stoppedPercent:
      totalTasksCount > 0 ? round((stoppedTasksCount / totalTasksCount) * 100, 1) : 0,
    blockedCount: blockedTasks.length,
    pausedCount: pausedTasks.length,
    rejectedCount: rejectedTasks.length,
    blockedOrRejectedCount: blockedTasks.length + rejectedTasks.length,
    criticalTasksCount,
    criticalPercent:
      totalTasksCount > 0 ? round((criticalTasksCount / totalTasksCount) * 100, 1) : 0,
    urgentCount: urgentTasks.length,
    highPriorityCount: highPriorityTasks.length,
    criticalAndStoppedCount: criticalAndStoppedTasks.length,
    stoppedTasks,
    blockedTasks,
    pausedTasks,
    rejectedTasks,
    criticalTasks,
    urgentTasks,
    highPriorityTasks,
    criticalAndStoppedTasks,
    totalMinutes: webHours.totalMinutes,
    totalHoursDecimal,
    totalHoursFormatted: formatMinutesToClickUpHours(webHours.totalMinutes),
    averageMinutesPerTask,
    averageHoursPerTask,
    averageHoursFormatted: formatMinutesToClickUpHours(averageMinutesPerTask),
    readyHoursMinutes: webHours.readyMinutes,
    readyHoursFormatted: formatMinutesToClickUpHours(webHours.readyMinutes),
    readyHoursPercent,
    tasksWithLoggedHoursCount: webHours.tasksWithLoggedHoursCount,
    hoursEntries: webHours.hoursEntries,
  }
}

// ============================================================================
// CALCULADORAS AVANZADAS EXISTENTES (RETROCOMPATIBILIDAD 100% CON ORQUESTADOR)
// ============================================================================

/**
 * Determina si el estado de una tarea acredita entrega resuelta o cerrada
 * (con soporte opcional a alias externos cuando el CSV no usa `'aprobado'`).
 *
 * @param {unknown} rawStatus - Valor de la columna `'Status'` (#4)
 * @returns {boolean} `true` si está en estado resuelto/cerrado/aprobado
 */
function isResolvedTaskStatus(rawStatus) {
  return isProductionDeliveredStatus(rawStatus, { allowLegacyClosedAliases: true })
}

/**
 * Determina si una tarea cuenta con el único estado oficial ratificado de entrega
 * final a producción en EPIC (`aprobado`). Excluye estrictamente `'pr aprobado'`.
 *
 * @param {unknown} rawStatus - Valor de la columna `'Status'` (#4)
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
 * ============================================================================
 * ADV-01: Lead Time Real por Nivel de Complejidad
 * ============================================================================
 * Calcula el tiempo real de ciclo (`Fecha_Fin_Efectiva - Start Date #12`) en días
 * calendario para cada tarea elegible y particiona los resultados según la columna
 * `'Complejidad (drop down)'` (#39) (`Alta`, `Media`, `Baja`, `Crítica`, `Sin especificar`).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Estadísticas globales y partición detallada por Complejidad
 */
export function calculateAdv01LeadTimeByComplexity(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const officialRows = resolveOfficialDeliverableRows(safeRows)
  const nonEpicRows = officialRows.filter((row) => !isBugTaskRow(row))
  const bugDeliverableRows = officialRows.filter((row) => isBugTaskRow(row))
  const evaluatedTasks = []
  const evaluatedBugDays = []

  for (const bugRow of bugDeliverableRows) {
    const bugDays = calculateConstructionDays(bugRow)
    if (bugDays !== null) evaluatedBugDays.push(bugDays)
  }

  for (const row of nonEpicRows) {
    // Paridad exacta (Δ 0): calcula días reales de construcción exclusivamente con
    // 'Start Date' explícita + 'Fecha de Fin (DES)' explícita (jamás Date Created ni Date Done).
    const leadTimeDays = calculateConstructionDays(row)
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
    bugLeadTime: {
      bugItemsCount: bugDeliverableRows.length,
      evaluatedCount: evaluatedBugDays.length,
      averageDays:
        evaluatedBugDays.length > 0 ? round(meanBy(evaluatedBugDays), 2) : 0,
    },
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
 * ADV-02: Métricas Integrales de Bugs (Volumen, Por Dev y Resolución)
 * ============================================================================
 * Analiza todas las incidencias cuyo `'Task Type'` sea `'Error'` (`Bug / Error`)
 * en volumen global, carga por desarrollador y velocidad de resolución (MTTR).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Resumen integral de Bugs y desglose por desarrollador
 */
export function calculateAdv02IntegralBugMetrics(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const bugRows = resolveOfficialDeliverableRows(safeRows).filter((row) => isBugTaskRow(row))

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

  const bugsByVersionMap = new Map()
  for (const bugRow of bugRows) {
    const vLabel =
      String(bugRow.versionLabel || bugRow.releaseVersion || '').trim() || 'Sin versión'
    if (!bugsByVersionMap.has(vLabel)) {
      bugsByVersionMap.set(vLabel, {
        version: vLabel,
        total: 0,
        approved: 0,
        qaQueue: 0,
        rejected: 0,
        backlog: 0,
        platforms: new Set(),
        tasks: [],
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

  const bugsByVersion = Array.from(bugsByVersionMap.values())
    .map((entry) => {
      let platform = null
      if (
        entry.platforms.has('Android & iOS') ||
        (entry.platforms.has('Android') && entry.platforms.has('iOS'))
      ) {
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
        tasks: entry.tasks,
      }
    })
    .sort((a, b) => b.total - a.total)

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
      all: bugRows,
    },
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
 * ADV-03: Impacto Ponderado por Desarrollador (Historias APROBADO vs. Bugs)
 * ============================================================================
 * Contrasta el valor entregado en Historias / Tareas con estado `'APROBADO'` frente
 * a la penalización técnica de los Bugs asignados a cada desarrollador, ponderados
 * por nivel en `'Complejidad (drop down)'`.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @param {Object} [complexityWeights=DEFAULT_COMPLEXITY_WEIGHTS] - Pesos configurables por nivel
 * @returns {Object} Efectividad global ponderada, puntos por nivel y ranking por desarrollador
 */
export function calculateAdv03WeightedDeveloperImpact(
  rows = [],
  complexityWeights = DEFAULT_COMPLEXITY_WEIGHTS
) {
  const adv03Universe = resolveDeliverableCountingUniverse(Array.isArray(rows) ? rows : [])
  const safeRows = adv03Universe.deliverableRows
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
  let epicsCount = adv03Universe.excludedEpicRows.length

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
  const epicTasks = [...adv03Universe.excludedEpicRows]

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
      all: deliverableStories,
    },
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
 * ADV-04: Cuellos de Botella en Merge Requests por Aprobador MR
 * ============================================================================
 * Evalúa el tiempo de retención en revisión de código (en días y horas frente al
 * SLA ejecutivo de 24h) y la tasa de rechazo agrupando por `'Aprobador MR (users)'`.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Métricas de fricción en MR, medianas y estado del flujo de PR
 */
export function calculateAdv04MrBottlenecks(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = resolveOfficialDeliverableRows(safeRows)

  let totalMrsEvaluated = 0
  let tasksWithoutApproverCount = 0
  let approvedMrsCount = 0
  let rejectedMrsCount = 0
  let pendingReviewMrsCount = 0

  const approverAssignments = []
  const globalTimedMrs = []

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

  const isReliableSample =
    totalMrsEvaluated >= 5 && approverCoveragePercent >= 20 && timedMrsCount >= 3
  const isUnreliableSample = !isReliableSample

  let dataReliability = 'RELIABLE'
  let reliabilityLabel = 'Muestra representativa'
  let reliabilityDescription = `Evaluadas ${totalMrsEvaluated} de ${nonEpicRows.length} tareas (${approverCoveragePercent}% de cobertura).`

  if (totalMrsEvaluated === 0) {
    dataReliability = 'NO_DATA'
    reliabilityLabel = 'Sin aprobador MR'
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
 * ADV-09: Data Inconclusa / Incongruencias ClickUp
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

  const archivedTasks = incongruentTasks.filter(
    (r) => r.incongruenceType === 'TAREA_ARCHIVADA'
  )
  const otherSprintTasks = incongruentTasks.filter(
    (r) => r.incongruenceType === 'OTRO_SPRINT'
  )
  const orphanSubtasks = incongruentTasks.filter(
    (r) => r.incongruenceType === 'SUBTAREA_HUERFANA'
  )
  const noSprintTasks = incongruentTasks.filter(
    (r) => r.incongruenceType === 'SIN_SPRINT_ASIGNADO'
  )

  const incongruencePercent =
    totalTasks > 0 ? round((totalIncongruent / totalTasks) * 100, 1) : 0
  const officialPercent =
    totalTasks > 0 ? round((officialTasks.length / totalTasks) * 100, 1) : 100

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
 * Fachada inmutable de la Parte 1 de calculadoras ágiles de aplicación (Core V1 + Avanzadas).
 */
export const CoreAgileMetricsCalculatorPart1 = Object.freeze({
  // Calculadoras Core V1 y universo homologado
  resolveDeliverableCountingUniverse,
  resolveCanonicalNineStatus,
  normalizeHomologatedComplexityLabel,
  calculateKpi01GeneralProgress,
  calculateKpi02ReadyToDeliverAndWorkState,
  calculateKpi03WaitTimesAndComplexity,
  calculateKpi04ImpedimentsOrWebHours,
  // Calculadoras Avanzadas y utilitarios de compatibilidad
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
