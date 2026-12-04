/**
 * ============================================================================
 * Calculadora de Aplicación: CoreAgileMetricsCalculatorPart2.js
 * Capa: Application / Metrics
 * Descripción:
 *   Implementa la Parte 2 del motor matemático de métricas ágiles de EPIC
 *   (KPIs Core V1 05 al 07, más las calculadoras avanzadas ADV-05 a ADV-08 y el
 *   constructor multigráfico para `Chart.js`).
 *
 *   Propósito Arquitectónico y Reglas de Negocio:
 *   1. Ejecución lineal `O(N)` e inmutabilidad estricta apoyada en `lodash-es`,
 *      apta para `shallowRef` (Pinia) y Web Workers (`comlink`).
 *   2. Cumplimiento estricto de las políticas de `src/domain/`:
 *      - Escala oficial de avance (`OFFICIAL_STATUS_PROGRESS_SCALE`, donde
 *        `PR Aprobado = 70%`, jamás `100%`).
 *      - Nomenclatura Agile Estándar (`Historia de Usuario`, `Épica / Hito`,
 *        `Tarea Técnica`, `Bug / Error`).
 *      - Cascada de cierre efectivo `resolveEffectiveEndDate(row)` excluyendo al
 *        100% `'Due Date'`.
 *      - Horas invertidas (`Time Logged` / `Time Logged Rolled Up`) habilitadas
 *        EXCLUSIVAMENTE cuando `isWebSquad === true` (`App Web`), consolidando
 *        horas de Épicas padre cuyas hijas tengan `0h` sin pérdida ni doble conteo.
 *
 *   Calculadoras Core V1 exportadas en este módulo:
 *   - `calculateKpi05WorkTypeDistribution(rows)`
 *   - `calculateKpi06DeveloperRhythmAndLoad(rows, options)`
 *   - `calculateKpi07BugTraceabilityAndResolution(rows, options)`
 *
 *   Calculadoras Avanzadas preservadas por retrocompatibilidad integral:
 *   - `calculateAdv05CrossSquadDependencies(rows)`
 *   - `calculateAdv06ReworkIndexByComplexity(rows)`
 *   - `calculateAdv07PostDevValidationGap(rows)`
 *   - `calculateAdv08QueueTimeAndOriginMatrix(rows)`
 *   - `buildSprintMultiChartDatasets(rows, options)`
 * ============================================================================
 */

import {
  groupBy,
  maxBy,
  meanBy,
  minBy,
  orderBy,
  round,
} from 'lodash-es'
import {
  DEFAULT_COMPLEXITY_WEIGHTS,
  extractBugQualityRawCell,
  isAppWebSquad,
  isRequirementEndDateHeader,
  isRequirementStartDateHeader,
  resolveAgileTaskType,
  resolveBugQualityHeaderMap,
  resolveEffectiveCsvHeaders,
  resolveOfficialStatusProgress,
} from '../../domain/schema/clickupSchemaConstants.js'
import { moveUnassignedLast } from '../../domain/schema/developerOrdering.js'
import {
  calculateDeepBugQualityIndicators,
  calculateDeveloperQaAttribution,
  BUG_COMPLEXITY_TIERS,
} from './BugQualityDeepIndicatorsCalculator.js'
import {
  hasExitedDevelopmentStatus,
  isProductionDeliveredStatus,
  isRejectedStatus,
  resolveClickUpStatusDescriptor,
} from '../../domain/schema/clickupStatusVocabulary.js'
import {
  calculateDiffInDays,
  calculateExactDiffInDays,
  parseClickUpDate,
  parseClickUpDurationToMinutes,
  resolveEffectiveEndDate,
  resolveStartDate,
} from '../../domain/schema/dateResolutionPolicy.js'
import {
  CANONICAL_COMPLEXITY_LEVELS,
  extractIndividualActors,
  isBugTaskRow,
  normalizeComplexityLevel,
  normalizeHomologatedComplexityLabel,
  resolveCanonicalNineStatus,
  resolveDeliverableCountingUniverse,
} from './CoreAgileMetricsCalculatorPart1.js'

/**
 * Etiquetas oficiales de plataformas y células técnicas monitoreadas en ClickUp (`tags`).
 */
export const OFFICIAL_PLATFORM_TAGS = Object.freeze(['ios', 'android', 'qa', 'sae'])

/**
 * Las 4 categorías oficiales de Nomenclatura Agile Estándar para el KPI 05.
 */
export const OFFICIAL_AGILE_WORK_TYPES = Object.freeze([
  Object.freeze({
    key: 'userStory',
    legacyKey: 'features',
    label: 'Historia de Usuario',
    colorHex: '#84CC16',
  }),
  Object.freeze({
    key: 'epicMilestone',
    legacyKey: 'milestones',
    label: 'Épica / Hito',
    colorHex: '#0EA5E9',
  }),
  Object.freeze({
    key: 'technicalTask',
    legacyKey: 'tasks',
    label: 'Tarea Técnica',
    colorHex: '#F59E0B',
  }),
  Object.freeze({
    key: 'bugError',
    legacyKey: 'bugs',
    label: 'Bug / Error',
    colorHex: '#F43F5E',
  }),
])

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
  sky: '#38BDF8',
  skySoft: 'rgba(56, 189, 248, 0.22)',
  slate: '#64748B',
  slateSoft: 'rgba(100, 116, 139, 0.22)',
  darkBorder: '#0e1218',
})

const MS_PER_HOUR = 1000 * 60 * 60
const MS_PER_DAY = MS_PER_HOUR * 24

const LOWERCASE_NAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y'])

// ============================================================================
// UTILIDADES INTERNAS HOMOLOGADAS (NOMBRES, JERARQUÍA, MÓDULOS Y HORAS WEB)
// ============================================================================

/**
 * Normaliza un identificador de tarea de ClickUp (`Task ID`, `Parent ID`) en minúsculas.
 *
 * @param {unknown} rawId - Valor crudo del ID
 * @returns {string} ID limpio o `''`
 */
function normalizeTaskIdKey(rawId) {
  if (rawId === null || rawId === undefined) return ''
  const clean = String(rawId)
    .replace(/[\[\]{}"']/g, '')
    .replace(/^#+/, '')
    .trim()
    .toLowerCase()
  if (!clean || clean === 'null' || clean === 'none' || clean === 'undefined' || clean === '-') {
    return ''
  }
  return clean
}

/**
 * Capitaliza nombres propios de personas de forma consistente (`"darwin castillo"` -> `"Darwin Castillo"`),
 * devolviendo `''` ante valores vacíos o placeholders nulos (`[]`, `unassigned`, `sin asignar`).
 *
 * @param {unknown} rawName - Nombre crudo
 * @returns {string} Nombre capitalizado o `''`
 */
function capitalizeActorName(rawName) {
  if (rawName === null || rawName === undefined) return ''
  const cleaned = String(rawName)
    .replace(/[\[\]{}"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''

  const lower = cleaned.toLowerCase()
  if (
    lower === 'unassigned' ||
    lower === 'sin asignar' ||
    lower === 'sin responsable' ||
    lower === 'none' ||
    lower === 'null' ||
    lower === 'n/a' ||
    cleaned.replace(/[-—–_.\s]/g, '') === ''
  ) {
    return ''
  }

  return cleaned
    .split(' ')
    .map((word, idx) => {
      const wLow = word.toLowerCase()
      if (idx > 0 && LOWERCASE_NAME_PARTICLES.has(wLow)) return wLow
      return wLow.charAt(0).toUpperCase() + wLow.slice(1)
    })
    .join(' ')
}

/**
 * Extrae responsables capitalizados y deduplicados desde `'Assignee'` sin duplicar la fila.
 *
 * @param {Object} row - Fila de ClickUp
 * @returns {{
 *   isUnassigned: boolean,
 *   primaryAssignee: string,
 *   coAssigneesCount: number,
 *   allAssignees: Array<string>
 * }}
 */
function resolveCapitalizedAssignees(row) {
  const rawApprovers =
    row?.['Aprobador MR (users)'] ??
    row?.['Aprobador MR'] ??
    row?.['Aprobador'] ??
    row?.approver ??
    ''
  const approverTokens = Array.isArray(rawApprovers)
    ? rawApprovers
    : String(rawApprovers)
      .replace(/[\[\]{}]/g, '')
      .split(',')
  const approverNorms = new Set()
  for (const ap of approverTokens) {
    const capAp = capitalizeActorName(ap)
    if (!capAp) continue
    approverNorms.add(
      capAp
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
    )
  }

  if (
    Array.isArray(row?.allAssignees) &&
    row.allAssignees.length > 0 &&
    !(row.allAssignees.length === 1 && row.allAssignees[0] === 'Sin responsable')
  ) {
    let cleanPrecomputed = row.allAssignees
      .map((a) => capitalizeActorName(a))
      .filter(Boolean)
    if (cleanPrecomputed.length > 1 && approverNorms.size > 0) {
      const nonApprovers = cleanPrecomputed.filter((name) => {
        const nk = name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
        return !approverNorms.has(nk)
      })
      if (nonApprovers.length > 0) {
        cleanPrecomputed = nonApprovers
      }
    }
    if (cleanPrecomputed.length > 0) {
      return {
        isUnassigned: false,
        primaryAssignee: cleanPrecomputed[0],
        coAssigneesCount: Math.max(0, cleanPrecomputed.length - 1),
        allAssignees: cleanPrecomputed,
      }
    }
  }

  const rawValue =
    row?.['Assignee'] ?? row?.['Assignees'] ?? row?.assignee ?? ''
  const rawTokens = Array.isArray(rawValue)
    ? rawValue
    : String(rawValue)
      .replace(/[\[\]{}]/g, '')
      .split(',')

  const seenNormalized = new Set()
  let uniqueNames = []

  for (const token of rawTokens) {
    const capitalized = capitalizeActorName(token)
    if (!capitalized) continue
    const dedupKey = capitalized
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
    if (!seenNormalized.has(dedupKey)) {
      seenNormalized.add(dedupKey)
      uniqueNames.push(capitalized)
    }
  }

  if (uniqueNames.length > 1 && approverNorms.size > 0) {
    const nonApprovers = uniqueNames.filter((name) => {
      const nk = name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
      return !approverNorms.has(nk)
    })
    if (nonApprovers.length > 0) {
      uniqueNames = nonApprovers
    }
  }

  if (uniqueNames.length === 0) {
    return {
      isUnassigned: true,
      primaryAssignee: 'Sin responsable',
      coAssigneesCount: 0,
      allAssignees: [],
    }
  }

  return {
    isUnassigned: false,
    primaryAssignee: uniqueNames[0],
    coAssigneesCount: Math.max(0, uniqueNames.length - 1),
    allAssignees: uniqueNames,
  }
}

/**
 * Extrae el nombre capitalizado del autor/reportador desde `'Created By'` si existe en el CSV.
 *
 * @param {Object} row - Fila de ClickUp
 * @returns {{ hasReporter: boolean, reporterName: string|null, allReporters: Array<string> }}
 */
function resolveCreatedByReporter(row) {
  const rawCreatedBy =
    row?.['Created By'] ?? row?.createdBy ?? row?.created_by ?? null
  if (rawCreatedBy === null || rawCreatedBy === undefined || rawCreatedBy === '') {
    return { hasReporter: false, reporterName: null, allReporters: [] }
  }

  const rawTokens = Array.isArray(rawCreatedBy)
    ? rawCreatedBy
    : String(rawCreatedBy)
      .replace(/[\[\]{}]/g, '')
      .split(',')

  const reporters = rawTokens.map((t) => capitalizeActorName(t)).filter(Boolean)
  if (reporters.length === 0) {
    return { hasReporter: false, reporterName: null, allReporters: [] }
  }

  return {
    hasReporter: true,
    reporterName: reporters[0],
    allReporters: Array.from(new Set(reporters)),
  }
}

/**
 * Extrae el módulo funcional desde el prefijo de `Task Name` (antes de `' - '` o `':'`).
 *
 * @param {unknown} rawTaskName - Nombre de la tarea
 * @returns {string} Nombre del módulo o `'General'`
 */
export function extractModulePrefixFromTaskName(rawTaskName) {
  const clean = String(rawTaskName ?? '').trim()
  if (!clean) return 'General'

  const withoutBugPrefix = clean
    .replace(/^\[?(?:bug|error|fix|hotfix)\]?\s*[-–—:]\s*/i, '')
    .trim()
  const target = withoutBugPrefix || clean

  const dashParts = target.split(/\s+[-–—]\s+/)
  if (
    dashParts.length > 1 &&
    dashParts[0].trim().length >= 2 &&
    dashParts[0].trim().length <= 45
  ) {
    return capitalizeActorName(dashParts[0].trim()) || dashParts[0].trim()
  }

  const colonIndex = target.indexOf(':')
  if (colonIndex >= 2 && colonIndex <= 45) {
    const prefix = target.slice(0, colonIndex).trim()
    if (prefix) {
      return capitalizeActorName(prefix) || prefix
    }
  }

  return 'General'
}

/**
 * Construye iniciales de 2 letras a partir de un nombre propio para avatares ejecutivos.
 *
 * @param {string} fullName - Nombre capitalizado
 * @returns {string} Iniciales en mayúsculas
 */
function buildPersonInitials(fullName) {
  const words = String(fullName ?? '')
    .trim()
    .split(/\s+/)
    .filter((w) => w && !LOWERCASE_NAME_PARTICLES.has(w.toLowerCase()))
  if (words.length === 0) return 'SR'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return `${words[0][0]}${words[1][0]}`.toUpperCase()
}

/**
 * Formatea minutos en notación horaria legible de ClickUp (`'Xh Ym'`).
 *
 * @param {number} minutes - Total de minutos (`>= 0`)
 * @returns {string} Cadena formateada (ej. `'31h 34m'`, `'0h 0m'`)
 */
function formatMinutesToHoursLabel(minutes) {
  const safe =
    typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0
      ? Math.round(minutes)
      : 0
  const hours = Math.floor(safe / 60)
  const mins = safe % 60
  return `${hours}h ${mins}m`
}

/**
 * Calcula los minutos efectivos sin doble conteo de cada fila del lote en `'App Web'`,
 * preservando las horas registradas en Épicas padre cuando sus subtareas tienen `0h`.
 *
 * @param {Array<Object>} allRows - Todas las filas del Sprint
 * @param {Map<string, Array<Object>>} childrenByParentId - Subtareas presentes por `Parent ID`
 * @returns {Map<Object, number>} Mapa inmutable `row -> effectiveMinutes`
 */
export function computeEffectiveMinutesMapForWeb(allRows, childrenByParentId) {
  const directByRow = new Map()
  const childrenDirectSumByParent = new Map()

  for (const row of allRows) {
    const directMin =
      typeof row.directTimeLoggedMinutes === 'number'
        ? row.directTimeLoggedMinutes
        : parseClickUpDurationToMinutes(row['Time Logged'] ?? row['Time Spent'])
    directByRow.set(row, directMin)

    const parentId = normalizeTaskIdKey(row['Parent ID'] ?? row.parentId)
    if (parentId && childrenByParentId.has(parentId)) {
      childrenDirectSumByParent.set(
        parentId,
        (childrenDirectSumByParent.get(parentId) || 0) + directMin
      )
    }
  }

  const effectiveMap = new Map()

  for (const row of allRows) {
    if (typeof row.effectiveTimeLoggedMinutes === 'number') {
      effectiveMap.set(row, Math.max(0, row.effectiveTimeLoggedMinutes))
      continue
    }

    const taskId = normalizeTaskIdKey(row['Task ID'] ?? row.taskId ?? row.id)
    const hasChildren = Boolean(taskId && (childrenByParentId.get(taskId)?.length || 0) > 0)
    const directMin = directByRow.get(row) || 0
    const rolledUpMin =
      typeof row.rolledUpTimeLoggedMinutes === 'number'
        ? row.rolledUpTimeLoggedMinutes
        : parseClickUpDurationToMinutes(row['Time Logged Rolled Up'])

    let effective = 0
    if (!hasChildren) {
      effective = directMin > 0 ? directMin : rolledUpMin
    } else {
      const childrenSum = childrenDirectSumByParent.get(taskId) || 0
      if (childrenSum === 0) {
        effective = directMin > 0 ? directMin : rolledUpMin
      } else if (directMin === 0) {
        effective =
          rolledUpMin > childrenSum + 2 ? Math.max(0, rolledUpMin - childrenSum) : 0
      } else if (
        rolledUpMin > directMin &&
        Math.abs(rolledUpMin - (directMin + childrenSum)) <= 2
      ) {
        effective = directMin
      } else if (directMin >= childrenSum) {
        effective = Math.max(0, directMin - childrenSum)
      } else {
        effective = directMin
      }
    }

    effectiveMap.set(row, effective)
  }

  return effectiveMap
}

/**
 * Calcula los días reales de construcción (`Start Date` -> `Fecha_Fin_Efectiva`)
 * respetando `dateResolutionPolicy` (prohibido usar `'Due Date'`).
 * Para tareas aún abiertas que no han salido de desarrollo ni poseen fecha explícita
 * de cierre técnico (`Fecha de Fin (DES)` / `Date Done`), devuelve `null` para no
 * confundir una edición intermedia (`Date Updated`) con cierre de construcción.
 *
 * @param {Object} row - Fila de ClickUp
 * @returns {number|null} Días de construcción o `null`
 */
function computeTaskBuildDays(row) {
  const startDate = resolveStartDate(row)
  const effectiveEndDate = resolveEffectiveEndDate(row)
  if (!startDate || !effectiveEndDate) return null

  const hasExplicitCompletionTimestamp = Boolean(
    parseClickUpDate(
      row['Fecha de Fin (DES) (date)'] ||
      row['Fecha de Fin (DES)'] ||
      row['fecha_de_fin_des']
    ) || parseClickUpDate(row['Date Done'] || row['date_done'] || row['Date Closed'])
  )

  if (!hasExitedDevelopmentStatus(row['Status']) && !hasExplicitCompletionTimestamp) {
    return null
  }

  return calculateExactDiffInDays(startDate, effectiveEndDate, 2)
}

/**
 * Extrae y normaliza los tokens de la columna `'tags'` (#24) en minúsculas sin `'#'`,
 * tolerando tanto arreglos ya sanitizados por `CsvIngestionAdapter` como cadenas crudas.
 *
 * @param {unknown} rawTags - Valor de la columna `'tags'` (#24)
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

// ============================================================================
// CALCULADORAS CORE V1 (KPIs 05 AL 07 — PARIDAD DUAL CSV 1:1)
// ============================================================================

/**
 * ============================================================================
 * KPI 05 V1: ¿En qué se trabaja? (`calculateKpi05WorkTypeDistribution`)
 * ============================================================================
 * Clasifica el 100% de las filas válidas del Sprint bajo las 4 categorías oficiales
 * de la Nomenclatura Agile Estándar (sin duplicar co-asignaciones y soportando
 * fallback de `'Task Type'` a `'Type'`):
 *   1. `'Historia de Usuario'` (`Historia de usua`)
 *   2. `'Épica / Hito'` (`Milestone`)
 *   3. `'Tarea Técnica'` (`Task`)
 *   4. `'Bug / Error'` (`Error`)
 *
 * Incluye además el desglose operativo de cuántas `'Épica / Hito'` actúan como
 * contenedoras con subtareas en el CSV (`containerEpicsWithSubtasksCount`) frente a
 * entregables directos (`directDeliverableEpicsCount`).
 *
 * @param {Array<Object>} rows - Filas del Sprint (`SOLO_VISIBLES` o `TODAS_LAS_COLUMNAS`)
 * @returns {Object} Conteo exacto, porcentajes y tareas asociadas por las 4 categorías Agile
 */
export function calculateKpi05WorkTypeDistribution(rows = []) {
  const {
    allRows,
    deliverableRows,
    containerEpicsWithSubtasks,
    parentIdsWithChildrenInCsv,
  } = resolveDeliverableCountingUniverse(rows)

  const bucketsByLabel = new Map(
    OFFICIAL_AGILE_WORK_TYPES.map((typeDef) => [typeDef.label, []])
  )

  const rowMapById = new Map()
  for (const row of allRows) {
    const tid = normalizeTaskIdKey(row['Task ID'] ?? row.taskId ?? row.id)
    if (tid) rowMapById.set(tid, row)
  }

  for (const row of deliverableRows) {
    const rawId = String(row['Task ID'] ?? row.taskId ?? row.id ?? '')
      .replace(/^#+/, '')
      .trim()
    const normId = normalizeTaskIdKey(rawId)
    const agileLabel =
      row.agileTaskType || resolveAgileTaskType(row['Task Type'] ?? row['Type'])
    const statusDesc = resolveCanonicalNineStatus(row['Status'] ?? row.status)
    const progressPercent = resolveOfficialStatusProgress(row['Status'] ?? row.status)
    const assigneeInfo = resolveCapitalizedAssignees(row)
    const parentNormId = normalizeTaskIdKey(row['Parent ID'] ?? row.parentId)
    const parentRow = parentNormId ? rowMapById.get(parentNormId) || null : null
    const parentName =
      String(
        row['Parent Name'] ??
        row.parentName ??
        parentRow?.['Task Name'] ??
        parentRow?.taskName ??
        ''
      ).trim() || null

    const taskName = String(row['Task Name'] ?? row.taskName ?? '').trim()
    const hasSubtasksInCsv =
      row.hasSubtasksInCsv === true ||
      (Boolean(normId) && parentIdsWithChildrenInCsv.has(normId))

    const itemSummary = {
      taskId: rawId || null,
      taskName,
      agileTaskType: agileLabel,
      statusKey: statusDesc.key,
      statusLabel: statusDesc.label,
      progressPercent,
      isReadyToDeliver: statusDesc.isReadyToDeliver,
      primaryAssignee: assigneeInfo.primaryAssignee,
      coAssigneesCount: assigneeInfo.coAssigneesCount,
      allAssignees: assigneeInfo.isUnassigned
        ? ['Sin responsable']
        : assigneeInfo.allAssignees,
      complexity: normalizeHomologatedComplexityLabel(row['Complejidad (drop down)']),
      priority: String(row['Priority'] ?? row.priority ?? '').trim() || null,
      parentId: parentNormId || null,
      parentName,
      moduleName:
        row.moduleName || parentName || extractModulePrefixFromTaskName(taskName),
      hasSubtasksInCsv,
      clickupUrl:
        row.clickupUrl || (rawId ? `https://app.clickup.com/t/${rawId}` : null),
      rawRow: row,
    }

    const bucket =
      bucketsByLabel.get(agileLabel) || bucketsByLabel.get('Tarea Técnica')
    bucket.push(itemSummary)
  }

  const totalTasksCount = deliverableRows.length
  const categories = []
  const byCategory = {}

  for (const typeDef of OFFICIAL_AGILE_WORK_TYPES) {
    const items = bucketsByLabel.get(typeDef.label) || []
    const count = items.length
    const percentage =
      totalTasksCount > 0 ? round((count / totalTasksCount) * 100, 1) : 0
    const approvedCount = items.filter((t) => t.statusKey === 'aprobado').length
    const readyCount = items.filter((t) => t.isReadyToDeliver).length
    const averageProgressPercent =
      count > 0 ? round(meanBy(items, 'progressPercent'), 1) : 0

    const categorySummary = {
      key: typeDef.key,
      legacyKey: typeDef.legacyKey,
      label: typeDef.label,
      colorHex: typeDef.colorHex,
      count,
      percentage,
      approvedCount,
      readyCount,
      averageProgressPercent,
      tasks: items,
    }

    categories.push(categorySummary)
    byCategory[typeDef.label] = categorySummary
    byCategory[typeDef.key] = categorySummary
  }

  const epicItems = byCategory['Épica / Hito']?.tasks || []
  const containerEpicsCount = epicItems.filter((item) => item.hasSubtasksInCsv).length
  const directDeliverableEpicsCount = epicItems.length - containerEpicsCount

  return {
    kpiId: 'kpi-05-work-type-distribution',
    totalTasksCount,
    deliverableTasksCount: deliverableRows.length,
    containerEpicsWithSubtasksCount: containerEpicsWithSubtasks.length,
    directDeliverableEpicsCount,
    categories,
    byCategory,
  }
}

/**
 * ============================================================================
 * KPI 06 V1: Ritmo y Carga de Trabajo por Persona (`calculateKpi06DeveloperRhythmAndLoad`)
 * ============================================================================
 * Calcula para cada desarrollador activo (y en un bloque separado `unassignedBlock`
 * para `'Sin responsable'` cuando `'Assignee'` está vacío):
 *   - `%` de avance oficial (`OFFICIAL_STATUS_PROGRESS_SCALE`: `PR Aprobado = 70%`,
 *     jamás `100%`; `Listo para QA = 90%`; `Aprobado = 100%`), respetando la regla
 *     anti-doble peso cuando una Épica padre y sus subtareas coexisten en el CSV.
 *   - Total asignadas, aprobadas vs. en curso / cola, y recta final (`readyCount`).
 *   - Días promedio y mediana de construcción (`Start Date` a `Fecha_Fin_Efectiva`).
 *   - Totalidad de sus ítems asignados (`subtareas con su Parent Name + tareas directas
 *     + Épicas sin ocultar estados`).
 *   - Exclusivamente cuando `options.isWebSquad === true` (`App Web`): Horas invertidas
 *     activas (`Time Logged` / `Time Logged Rolled Up`), incluyendo las horas de Épicas
 *     padre cuyas subtareas tengan `0h` sin pérdida ni duplicación.
 *
 * @param {Array<Object>} rows - Filas del Sprint (`SOLO_VISIBLES` o `TODAS_LAS_COLUMNAS`)
 * @param {Object} [options={ isWebSquad: false }] - Contexto del Squad
 * @param {boolean} [options.isWebSquad=false] - Activa cálculo horario exclusivo de `'App Web'`
 * @param {string} [options.squadId] - Identificador alternativo del Squad
 * @returns {Object} Ranking de desarrolladores activos y bloque separado `'Sin responsable'`
 */
export function calculateKpi06DeveloperRhythmAndLoad(
  rows = [],
  options = { isWebSquad: false }
) {
  const {
    allRows,
    deliverableRows,
    parentIdsWithChildrenInCsv,
    childrenByParentId,
  } = resolveDeliverableCountingUniverse(rows)

  const webHoursAllowed =
    options?.isWebSquad === true ||
    (options?.isWebSquad === undefined && isAppWebSquad(options?.squadId))

  const rowByIdMap = new Map()
  for (const row of allRows) {
    const tid = normalizeTaskIdKey(row['Task ID'] ?? row.taskId ?? row.id)
    if (tid) rowByIdMap.set(tid, row)
  }

  const effectiveWebMinutesMap = webHoursAllowed
    ? computeEffectiveMinutesMapForWeb(allRows, childrenByParentId)
    : null

  const devAccumulators = new Map()
  const unassignedTaskItems = []
  let unassignedTotalMinutes = 0

  const datasetApproverKeys = new Set()
  const soloAssignedDevKeys = new Set()

  for (const row of allRows) {
    const rawApproverCell =
      row['Aprobador MR (users)'] ?? row['Aprobador MR'] ?? row['Aprobador'] ?? row.approver ?? ''
    for (const apName of extractIndividualActors(rawApproverCell, null)) {
      const normAp = apName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()
      if (normAp && normAp !== 'sin asignar' && normAp !== 'sin responsable') {
        datasetApproverKeys.add(normAp)
      }
    }

    const rawTaskId = String(row['Task ID'] ?? row.taskId ?? row.id ?? '')
      .replace(/^#+/, '')
      .trim()
    const normTaskId = normalizeTaskIdKey(rawTaskId)
    const agileTaskType =
      row.agileTaskType || resolveAgileTaskType(row['Task Type'] ?? row['Type'])
    const hasSubtasksInCsv =
      row.hasSubtasksInCsv === true ||
      (Boolean(normTaskId) && parentIdsWithChildrenInCsv.has(normTaskId))
    const isContainerEpicWithSubtasks =
      agileTaskType === 'Épica / Hito' && hasSubtasksInCsv
    if (isContainerEpicWithSubtasks) continue

    const assigneeInfo = resolveCapitalizedAssignees(row)
    if (!assigneeInfo.isUnassigned && assigneeInfo.allAssignees.length === 1) {
      const normSolo = assigneeInfo.allAssignees[0]
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()
      if (normSolo) soloAssignedDevKeys.add(normSolo)
    }
  }

  /**
   * Obtiene o inicializa el acumulador de un desarrollador activo.
   *
   * @param {string} capitalizedName - Nombre capitalizado del desarrollador
   * @returns {Object} Acumulador mutable interno
   */
  const ensureDeveloperBucket = (capitalizedName) => {
    const normKey = capitalizedName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
    if (!devAccumulators.has(normKey)) {
      devAccumulators.set(normKey, {
        key: normKey,
        developer: capitalizedName,
        initials: buildPersonInitials(capitalizedName),
        assignedItems: [],
        buildDaysSamples: [],
        totalMinutes: 0,
      })
    }
    return devAccumulators.get(normKey)
  }

  for (const row of allRows) {
    const rawTaskId = String(row['Task ID'] ?? row.taskId ?? row.id ?? '')
      .replace(/^#+/, '')
      .trim()
    const normTaskId = normalizeTaskIdKey(rawTaskId)
    const taskName = String(row['Task Name'] ?? row.taskName ?? '').trim()
    const agileTaskType =
      row.agileTaskType || resolveAgileTaskType(row['Task Type'] ?? row['Type'])
    const statusDesc = resolveCanonicalNineStatus(row['Status'] ?? row.status)
    const progressPercent = resolveOfficialStatusProgress(row['Status'] ?? row.status)
    const assigneeInfo = resolveCapitalizedAssignees(row)
    const buildDays = computeTaskBuildDays(row)

    const parentNormId = normalizeTaskIdKey(row['Parent ID'] ?? row.parentId)
    const parentRow = parentNormId ? rowByIdMap.get(parentNormId) || null : null
    const parentName =
      String(
        row['Parent Name'] ??
        row.parentName ??
        parentRow?.['Task Name'] ??
        parentRow?.taskName ??
        ''
      ).trim() || null
    const parentUrl =
      String(row['Parent URL'] ?? row.parentUrl ?? '').trim() ||
      (parentNormId ? `https://app.clickup.com/t/${parentNormId}` : null)

    const hasSubtasksInCsv =
      row.hasSubtasksInCsv === true ||
      (Boolean(normTaskId) && parentIdsWithChildrenInCsv.has(normTaskId))
    const isContainerEpicWithSubtasks =
      agileTaskType === 'Épica / Hito' && hasSubtasksInCsv

    const rowEffectiveMinutes = webHoursAllowed
      ? effectiveWebMinutesMap.get(row) || 0
      : null

    const itemRecord = {
      taskId: rawTaskId || null,
      taskName,
      agileTaskType,
      isSubtask: Boolean(parentNormId),
      isEpic: agileTaskType === 'Épica / Hito',
      hasSubtasksInCsv,
      isContainerEpicWithSubtasks,
      statusKey: statusDesc.key,
      statusLabel: statusDesc.label,
      progressPercent,
      isApproved: statusDesc.key === 'aprobado',
      isReadyToDeliver: statusDesc.isReadyToDeliver,
      primaryAssignee: assigneeInfo.primaryAssignee,
      coAssigneesCount: assigneeInfo.coAssigneesCount,
      allAssignees: assigneeInfo.isUnassigned
        ? ['Sin responsable']
        : assigneeInfo.allAssignees,
      isCoAssigned: assigneeInfo.coAssigneesCount > 0,
      complexity: normalizeHomologatedComplexityLabel(row['Complejidad (drop down)']),
      priority: String(row['Priority'] ?? row.priority ?? '').trim() || null,
      buildDays,
      parentId: parentNormId || null,
      parentName,
      parentUrl,
      moduleName:
        row.moduleName || parentName || extractModulePrefixFromTaskName(taskName),
      timeLoggedMinutes: webHoursAllowed ? round(rowEffectiveMinutes, 2) : null,
      timeLoggedFormatted: webHoursAllowed
        ? formatMinutesToHoursLabel(rowEffectiveMinutes)
        : null,
      clickupUrl:
        row.clickupUrl || (rawTaskId ? `https://app.clickup.com/t/${rawTaskId}` : null),
      rawRow: row,
    }

    if (assigneeInfo.isUnassigned) {
      unassignedTaskItems.push(itemRecord)

      // Si en App Web una Épica padre sin responsable directo registra horas (ej. 31h 34m)
      // y sus subtareas asignadas tienen 0h, consolidar las horas hacia los responsables
      // de sus subtareas para no perder tiempo real trabajado.
      if (webHoursAllowed && rowEffectiveMinutes > 0 && normTaskId) {
        const childRows = childrenByParentId.get(normTaskId) || []
        const assignedChildren = childRows
          .map((child) => ({
            child,
            assignees: resolveCapitalizedAssignees(child),
            ownMinutes: effectiveWebMinutesMap.get(child) || 0,
          }))
          .filter((entry) => !entry.assignees.isUnassigned)

        const sumAssignedChildrenMinutes = assignedChildren.reduce(
          (acc, c) => acc + c.ownMinutes,
          0
        )

        if (assignedChildren.length > 0 && sumAssignedChildrenMinutes === 0) {
          const sharePerChild = rowEffectiveMinutes / assignedChildren.length
          for (const childEntry of assignedChildren) {
            const coDivisor = Math.max(1, childEntry.assignees.allAssignees.length)
            for (const devName of childEntry.assignees.allAssignees) {
              const devBucket = ensureDeveloperBucket(devName)
              devBucket.totalMinutes += sharePerChild / coDivisor
            }
          }
        } else {
          unassignedTotalMinutes += rowEffectiveMinutes
        }
      }
      continue
    }

    // En tareas co-asignadas (>1 persona), el Aprobador MR oficial de la fila no cuenta como ejecutor
    const rawApproverCell =
      row['Aprobador MR (users)'] ?? row['Aprobador MR'] ?? row['Aprobador'] ?? row.approver ?? ''
    const rowApproverKeys = new Set(
      extractIndividualActors(rawApproverCell, null).map((name) =>
        name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim()
      )
    )
    const filteredExecutors =
      assigneeInfo.allAssignees.length > 1
        ? assigneeInfo.allAssignees.filter((devName) => {
          const normDev = devName
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim()
          if (rowApproverKeys.size > 0) {
            return !rowApproverKeys.has(normDev)
          }
          if (datasetApproverKeys.has(normDev) && !soloAssignedDevKeys.has(normDev)) {
            return false
          }
          return true
        })
        : assigneeInfo.allAssignees
    const effectiveExecutors =
      filteredExecutors.length > 0 ? filteredExecutors : assigneeInfo.allAssignees

    itemRecord.allAssignees = effectiveExecutors
    itemRecord.primaryAssignee = effectiveExecutors[0] || assigneeInfo.primaryAssignee
    itemRecord.coAssigneesCount = Math.max(0, effectiveExecutors.length - 1)
    itemRecord.isCoAssigned = itemRecord.coAssigneesCount > 0

    const shareDivisor = Math.max(1, effectiveExecutors.length)
    for (const devName of effectiveExecutors) {
      const bucket = ensureDeveloperBucket(devName)
      bucket.assignedItems.push(itemRecord)
      if (typeof buildDays === 'number' && !isContainerEpicWithSubtasks) {
        bucket.buildDaysSamples.push(buildDays)
      }
      if (webHoursAllowed && rowEffectiveMinutes > 0) {
        bucket.totalMinutes += rowEffectiveMinutes / shareDivisor
      }
    }
  }

  /**
   * Sintetiza las métricas operativas de una colección de ítems asignados
   * evaluando el mismo universo visible y contabilizado en `totalAssignedCount` / `statusCounts`
   * para garantizar coherencia 1:1 entre estados mostrados y % ponderado.
   *
   * @param {Array<Object>} items - Todos los ítems asignados (subtareas + tareas + épicas)
   * @param {Array<number>} buildSamples - Muestras válidas de días de construcción
   * @param {number} accumulatedMinutes - Minutos acumulados (solo App Web)
   * @returns {Object} Resumen estadístico del bloque
   */
  const summarizePersonItems = (items, buildSamples, accumulatedMinutes) => {
    const scoringUniverse = items

    const totalAssignedCount = items.length
    const deliverableAssignedCount = scoringUniverse.length
    const activeItems = scoringUniverse.filter(
      (i) => i.statusKey !== 'pausado' && i.statusKey !== 'bloqueado'
    )
    const progressPercent =
      activeItems.length > 0
        ? round(meanBy(activeItems, 'progressPercent'), 1)
        : 0

    const approvedCount = scoringUniverse.filter((i) => i.isApproved).length
    const readyCount = scoringUniverse.filter((i) => i.isReadyToDeliver).length
    const inCourseCount = Math.max(0, deliverableAssignedCount - approvedCount)

    const subtasksCount = items.filter((i) => i.isSubtask).length
    const epicsCount = items.filter((i) => i.isEpic).length
    const directTasksCount = Math.max(0, totalAssignedCount - subtasksCount - epicsCount)

    const averageBuildDays =
      buildSamples.length > 0 ? round(meanBy(buildSamples), 2) : null
    const medianBuildDays =
      buildSamples.length > 0 ? computeMedian(buildSamples) : null

    const statusCounts = {}
    for (const item of items) {
      statusCounts[item.statusLabel] = (statusCounts[item.statusLabel] || 0) + 1
    }

    return {
      totalAssignedCount,
      totalTasks: totalAssignedCount,
      deliverableAssignedCount,
      progressPercent,
      approvedCount,
      readyCount,
      inCourseCount,
      subtasksCount,
      directTasksCount,
      epicsCount,
      averageBuildDays,
      avgBuildDays: averageBuildDays,
      medianBuildDays,
      measuredBuildTasksCount: buildSamples.length,
      statusCounts,
      totalMinutes: webHoursAllowed ? round(accumulatedMinutes, 2) : null,
      totalHoursDecimal: webHoursAllowed
        ? round(accumulatedMinutes / 60, 2)
        : null,
      formattedHours: webHoursAllowed
        ? formatMinutesToHoursLabel(accumulatedMinutes)
        : null,
      tasks: items,
      assignedItems: items,
    }
  }

  const qaDevAttribution = calculateDeveloperQaAttribution(rows, options)

  const developers = Array.from(devAccumulators.values())
    .filter((bucket) => {
      if (!Array.isArray(bucket.assignedItems) || bucket.assignedItems.length === 0) return false
      const hasNonContainerDeliverable = bucket.assignedItems.some(
        (item) => !item.isContainerEpicWithSubtasks
      )
      const hasOwnWebHours = webHoursAllowed && Number(bucket.totalMinutes || 0) > 0
      return hasNonContainerDeliverable || hasOwnWebHours
    })
    .map((bucket) => {
      const qaStats = qaDevAttribution.byAssigneeMap.get(bucket.key)
      return {
        key: bucket.key,
        developer: bucket.developer,
        name: bucket.developer,
        initials: bucket.initials,
        isUnassigned: false,
        ...summarizePersonItems(
          bucket.assignedItems,
          bucket.buildDaysSamples,
          bucket.totalMinutes
        ),
        reopenedCount: qaStats?.reopenedCount ?? 0,
        rejectedCount: qaStats?.rejectedCount ?? 0,
        avgDevCycleDays: qaStats?.avgDevCycleDays ?? null,
        avgQaCycleDays: qaStats?.avgQaCycleDays ?? null,
      }
    })
    .sort(
      (a, b) =>
        b.deliverableAssignedCount - a.deliverableAssignedCount ||
        b.progressPercent - a.progressPercent ||
        a.developer.localeCompare(b.developer, 'es')
    )

  const unassignedBuildSamples = unassignedTaskItems
    .filter((i) => !i.isContainerEpicWithSubtasks && typeof i.buildDays === 'number')
    .map((i) => i.buildDays)

  const unassignedBlock = {
    key: 'sin-responsable',
    developer: 'Sin responsable',
    name: 'Sin responsable',
    initials: 'SR',
    isUnassigned: true,
    ...summarizePersonItems(
      unassignedTaskItems,
      unassignedBuildSamples,
      unassignedTotalMinutes
    ),
    reopenedCount: qaDevAttribution.unassigned.reopenedCount,
    rejectedCount: qaDevAttribution.unassigned.rejectedCount,
    avgDevCycleDays: qaDevAttribution.unassigned.avgDevCycleDays,
    avgQaCycleDays: qaDevAttribution.unassigned.avgQaCycleDays,
  }

  const averageTeamProgressPercent =
    developers.length > 0 ? round(meanBy(developers, 'progressPercent'), 1) : 0
  const developersWithBuildDays = developers.filter(
    (d) => typeof d.averageBuildDays === 'number'
  )
  const averageTeamBuildDays =
    developersWithBuildDays.length > 0
      ? round(meanBy(developersWithBuildDays, 'averageBuildDays'), 2)
      : null

  return {
    kpiId: 'kpi-06-developer-rhythm-and-load',
    hasQaColumns: qaDevAttribution.hasQaColumns,
    isHoursEnabled: webHoursAllowed,
    totalSprintRowsCount: allRows.length,
    totalDeliverableSprintCount: deliverableRows.length,
    activeDevelopersCount: developers.length,
    averageTeamProgressPercent,
    averageTeamBuildDays,
    developers,
    unassignedCount: unassignedTaskItems.length,
    unassignedPercentOfSprint:
      allRows.length > 0
        ? round((unassignedTaskItems.length / allRows.length) * 100, 1)
        : 0,
    unassignedBlock,
    unassignedTasks: unassignedTaskItems,
  }
}

/**
 * ============================================================================
 * KPI 07 V1: Errores y Quién los Resuelve (`calculateKpi07BugTraceabilityAndResolution`)
 * ============================================================================
 * Audita de punta a punta las incidencias de tipo `'Bug / Error'` (`Task Type === 'Error'`):
 *   1. Volumen global: total reportados, resueltos (`aprobado` / `listo para qa` /
 *      `pr aprobado`) vs. abiertos, más el conteo estrictamente certificado (`aprobado`).
 *   2. Carga por desarrollador que tomó el bug (`Assignee`) y bloque `'Sin responsable'`.
 *   3. Autor del reporte (`Created By` si existe en el CSV; candado `'SIN_DATOS_CSV'` si no).
 *   4. Trazabilidad de origen y Apoyo Cruzado:
 *      - Si tiene `Parent ID`: cruza contra el mapa completo del Sprint para obtener el
 *        nombre de la tarea origen y su autor original (`Assignee` del padre). Si quien
 *        resuelve el bug es distinto al autor original del padre, activa
 *        `isCrossSupport: true` (`badge: 'Apoyo cruzado'`).
 *      - Si NO tiene `Parent ID`: agrupa por el módulo funcional extraído del prefijo
 *        de `Task Name` (antes de `' - '` o `':'`).
 *
 * @param {Array<Object>} rows - Filas activas del Sprint (`SOLO_VISIBLES` o `TODAS_LAS_COLUMNAS`)
 * @param {Object} [options={}] - Opciones adicionales
 * @param {Array<Object>} [options.allSprintRows] - Universo completo opcional para cruce de `Parent ID`
 * @returns {Object} Resumen de bugs, apoyo cruzado, carga por dev, reportadores y módulos
 */
export function calculateKpi07BugTraceabilityAndResolution(rows = [], options = {}) {
  const safeRows = (Array.isArray(rows) ? rows : []).filter(
    (r) => r !== null && typeof r === 'object'
  )
  const lookupRows =
    Array.isArray(options?.allSprintRows) && options.allSprintRows.length > 0
      ? options.allSprintRows.filter((r) => r !== null && typeof r === 'object')
      : safeRows

  // 1. Mapa completo del Sprint por Task ID para cruzar Parent ID de cada Bug
  const sprintTaskMapById = new Map()
  for (const row of lookupRows) {
    const tid = normalizeTaskIdKey(row['Task ID'] ?? row.taskId ?? row.id)
    if (tid) {
      sprintTaskMapById.set(tid, row)
    }
  }

  const officialUniverseRows = resolveDeliverableCountingUniverse(safeRows).deliverableRows
  const bugRows = officialUniverseRows.filter(
    (row) =>
      isBugTaskRow(row) ||
      row.agileTaskType === 'Bug / Error' ||
      resolveAgileTaskType(row['Task Type'] ?? row['Type']) === 'Bug / Error'
  )

  const tracedBugs = []
  const resolvedBugs = []
  const openBugs = []
  const prApprovedBugs = []
  const strictlyApprovedBugs = []
  const inQaBugs = []
  const crossSupportBugs = []

  const byDeveloperMap = new Map()
  const byReporterMap = new Map()
  const byModuleAllBugsMap = new Map()
  const byModuleWithoutParentMap = new Map()

  let bugsWithParentCount = 0
  let bugsWithoutParentCount = 0
  let populatedReporterCount = 0

  for (const bugRow of bugRows) {
    const rawBugId = String(bugRow['Task ID'] ?? bugRow.taskId ?? bugRow.id ?? '')
      .replace(/^#+/, '')
      .trim()
    const bugName = String(bugRow['Task Name'] ?? bugRow.taskName ?? '').trim()
    const statusDesc = resolveCanonicalNineStatus(bugRow['Status'] ?? bugRow.status)
    const progressPercent = resolveOfficialStatusProgress(
      bugRow['Status'] ?? bugRow.status
    )

    // Gobernanza 06C: resueltos (aprobado / listo para qa / en qa) vs abiertos (PR Aprobado pendiente de pasar a QA)
    const isResolved = statusDesc.isReadyToDeliver
    const isStrictlyApproved = statusDesc.key === 'aprobado'
    const isInQaBug = statusDesc.key === 'listo para qa'
    const isPrApprovedBug = statusDesc.key === 'pr aprobado'

    const solverAssignees = resolveCapitalizedAssignees(bugRow)
    const reporterInfo = resolveCreatedByReporter(bugRow)
    if (reporterInfo.hasReporter) {
      populatedReporterCount += 1
    }

    const parentNormId = normalizeTaskIdKey(bugRow['Parent ID'] ?? bugRow.parentId)
    const parentRow = parentNormId ? sprintTaskMapById.get(parentNormId) || null : null

    let originType = 'MODULO_PREFIJO'
    let originTaskId = null
    let originTaskName = null
    let originTaskUrl = null
    let originAuthorPrimary = null
    let originAllAuthors = []
    let isCrossSupport = false
    let supportBadge = null
    let moduleName = extractModulePrefixFromTaskName(bugName)

    if (parentNormId) {
      bugsWithParentCount += 1
      originType = 'TAREA_PADRE'
      originTaskId = String(bugRow['Parent ID'] ?? bugRow.parentId ?? '')
        .replace(/^#+/, '')
        .trim()
      originTaskName =
        String(
          parentRow?.['Task Name'] ??
          parentRow?.taskName ??
          bugRow['Parent Name'] ??
          bugRow.parentName ??
          `Tarea Padre #${originTaskId}`
        ).trim()
      originTaskUrl =
        String(bugRow['Parent URL'] ?? bugRow.parentUrl ?? '').trim() ||
        `https://app.clickup.com/t/${originTaskId}`

      moduleName = extractModulePrefixFromTaskName(originTaskName) || moduleName

      if (parentRow) {
        const parentAssignees = resolveCapitalizedAssignees(parentRow)
        if (!parentAssignees.isUnassigned) {
          originAuthorPrimary = parentAssignees.primaryAssignee
          originAllAuthors = parentAssignees.allAssignees

          if (!solverAssignees.isUnassigned) {
            const parentAuthorsLower = new Set(
              parentAssignees.allAssignees.map((name) => name.toLowerCase())
            )
            // Si quien resuelve el bug no es el autor original de la tarea padre -> Apoyo cruzado
            const solverDiffersFromOrigin = solverAssignees.allAssignees.some(
              (solver) => !parentAuthorsLower.has(solver.toLowerCase())
            )
            if (solverDiffersFromOrigin) {
              isCrossSupport = true
              supportBadge = 'Apoyo cruzado'
            }
          }
        }
      }
    } else {
      bugsWithoutParentCount += 1
    }

    const resolutionDays = isResolved ? computeTaskBuildDays(bugRow) : null

    const tracedBug = {
      taskId: rawBugId || null,
      taskName: bugName,
      agileTaskType: 'Bug / Error',
      statusKey: statusDesc.key,
      statusLabel: statusDesc.label,
      progressPercent,
      isResolved,
      isStrictlyApproved,
      primaryAssignee: solverAssignees.primaryAssignee,
      coAssigneesCount: solverAssignees.coAssigneesCount,
      allAssignees: solverAssignees.isUnassigned
        ? ['Sin responsable']
        : solverAssignees.allAssignees,
      isUnassigned: solverAssignees.isUnassigned,
      reportedBy: reporterInfo.reporterName,
      hasReporterInCsv: reporterInfo.hasReporter,
      complexity: normalizeHomologatedComplexityLabel(
        bugRow['Complejidad (drop down)']
      ),
      priority: String(bugRow['Priority'] ?? bugRow.priority ?? '').trim() || null,
      resolutionDays,
      originType,
      parentId: originTaskId,
      originTaskId,
      originTaskName,
      originTaskUrl,
      originAuthorPrimary,
      originAllAuthors,
      isCrossSupport,
      supportBadge,
      moduleName,
      originSummaryLabel: originTaskId
        ? `${originTaskName}${originAuthorPrimary ? ` (Autor: ${originAuthorPrimary})` : ''}`
        : `Módulo: ${moduleName}`,
      clickupUrl:
        bugRow.clickupUrl ||
        (rawBugId ? `https://app.clickup.com/t/${rawBugId}` : null),
      rawRow: bugRow,
    }

    tracedBugs.push(tracedBug)
    if (isResolved) resolvedBugs.push(tracedBug)
    else openBugs.push(tracedBug)
    if (isStrictlyApproved) strictlyApprovedBugs.push(tracedBug)
    if (isInQaBug) inQaBugs.push(tracedBug)
    if (isPrApprovedBug) prApprovedBugs.push(tracedBug)
    if (isCrossSupport) crossSupportBugs.push(tracedBug)

    // Agrupar carga por desarrollador que tomó el bug
    const solverNames = solverAssignees.isUnassigned
      ? ['Sin responsable']
      : solverAssignees.allAssignees

    for (const solverName of solverNames) {
      if (!byDeveloperMap.has(solverName)) {
        byDeveloperMap.set(solverName, {
          developer: solverName,
          name: solverName,
          isUnassigned: solverAssignees.isUnassigned,
          totalBugs: 0,
          resolvedCount: 0,
          openCount: 0,
          strictlyApprovedCount: 0,
          crossSupportCount: 0,
          resolutionDaysSamples: [],
          tasks: [],
        })
      }
      const devEntry = byDeveloperMap.get(solverName)
      devEntry.totalBugs += 1
      if (isResolved) devEntry.resolvedCount += 1
      else devEntry.openCount += 1
      if (isStrictlyApproved) devEntry.strictlyApprovedCount += 1
      if (isCrossSupport) devEntry.crossSupportCount += 1
      if (typeof resolutionDays === 'number') {
        devEntry.resolutionDaysSamples.push(resolutionDays)
      }
      devEntry.tasks.push(tracedBug)
    }

    // Agrupar por autor del reporte ('Created By')
    if (reporterInfo.hasReporter && reporterInfo.reporterName) {
      if (!byReporterMap.has(reporterInfo.reporterName)) {
        byReporterMap.set(reporterInfo.reporterName, {
          reporter: reporterInfo.reporterName,
          count: 0,
          resolvedCount: 0,
          openCount: 0,
          tasks: [],
        })
      }
      const repEntry = byReporterMap.get(reporterInfo.reporterName)
      repEntry.count += 1
      if (isResolved) repEntry.resolvedCount += 1
      else repEntry.openCount += 1
      repEntry.tasks.push(tracedBug)
    }

    // Agrupar por módulo (tanto universo completo de bugs como los sin Parent ID)
    const registerInModuleMap = (targetMap) => {
      if (!targetMap.has(moduleName)) {
        targetMap.set(moduleName, {
          moduleName,
          module: moduleName,
          count: 0,
          resolvedCount: 0,
          openCount: 0,
          tasks: [],
        })
      }
      const modEntry = targetMap.get(moduleName)
      modEntry.count += 1
      if (isResolved) modEntry.resolvedCount += 1
      else modEntry.openCount += 1
      modEntry.tasks.push(tracedBug)
    }

    registerInModuleMap(byModuleAllBugsMap)
    if (!parentNormId) {
      registerInModuleMap(byModuleWithoutParentMap)
    }
  }

  const totalReportedBugs = tracedBugs.length

  const byDeveloper = moveUnassignedLast(
    Array.from(byDeveloperMap.values())
      .map((entry) => ({
        developer: entry.developer,
        name: entry.name,
        isUnassigned: entry.isUnassigned,
        totalBugs: entry.totalBugs,
        shareOfBugsPercent:
          totalReportedBugs > 0
            ? round((entry.totalBugs / totalReportedBugs) * 100, 1)
            : 0,
        resolvedCount: entry.resolvedCount,
        openCount: entry.openCount,
        strictlyApprovedCount: entry.strictlyApprovedCount,
        crossSupportCount: entry.crossSupportCount,
        resolutionRatePercent:
          entry.totalBugs > 0
            ? round((entry.resolvedCount / entry.totalBugs) * 100, 1)
            : 0,
        averageResolutionDays:
          entry.resolutionDaysSamples.length > 0
            ? round(meanBy(entry.resolutionDaysSamples), 2)
            : null,
        tasks: entry.tasks,
      }))
      .sort(
        (a, b) =>
          b.totalBugs - a.totalBugs ||
          b.crossSupportCount - a.crossSupportCount ||
          a.developer.localeCompare(b.developer, 'es')
      )
  )

  const byReporter = Array.from(byReporterMap.values())
    .map((entry) => ({
      ...entry,
      percentage:
        totalReportedBugs > 0
          ? round((entry.count / totalReportedBugs) * 100, 1)
          : 0,
    }))
    .sort(
      (a, b) =>
        b.count - a.count || a.reporter.localeCompare(b.reporter, 'es')
    )

  const formatModuleList = (sourceMap, denominator) =>
    Array.from(sourceMap.values())
      .map((entry) => ({
        ...entry,
        percentage:
          denominator > 0 ? round((entry.count / denominator) * 100, 1) : 0,
      }))
      .sort(
        (a, b) =>
          b.count - a.count || a.moduleName.localeCompare(b.moduleName, 'es')
      )

  const byModule = formatModuleList(byModuleAllBugsMap, totalReportedBugs)
  const byModuleWithoutParent = formatModuleList(
    byModuleWithoutParentMap,
    bugsWithoutParentCount
  )

  return {
    kpiId: 'kpi-07-bug-traceability-and-resolution',
    totalSprintRowsCount: safeRows.length,
    totalReportedBugs,
    totalBugs: totalReportedBugs,
    bugsPercentOfSprint:
      safeRows.length > 0
        ? round((totalReportedBugs / safeRows.length) * 100, 1)
        : 0,
    resolvedBugsCount: resolvedBugs.length,
    resolvedPercent:
      totalReportedBugs > 0
        ? round((resolvedBugs.length / totalReportedBugs) * 100, 1)
        : 0,
    openBugsCount: openBugs.length,
    openPercent:
      totalReportedBugs > 0
        ? round((openBugs.length / totalReportedBugs) * 100, 1)
        : 0,
    strictlyApprovedBugsCount: strictlyApprovedBugs.length,
    bugsApprovedCount: strictlyApprovedBugs.length,
    bugsInQaCount: inQaBugs.length,
    prApprovedBugsCount: prApprovedBugs.length,
    crossSupportCount: crossSupportBugs.length,
    crossSupportPercent:
      totalReportedBugs > 0
        ? round((crossSupportBugs.length / totalReportedBugs) * 100, 1)
        : 0,
    bugsWithParentCount,
    bugsWithoutParentCount,
    reporterDataAvailable: populatedReporterCount > 0,
    reporterCoverageStatus:
      populatedReporterCount > 0 ? 'DISPONIBLE' : 'SIN_DATOS_CSV',
    byDeveloper,
    byReporter,
    byModule,
    byModuleWithoutParent,
    crossSupportTasks: crossSupportBugs,
    prApprovedTasks: prApprovedBugs,
    resolvedTasks: resolvedBugs,
    openTasks: openBugs,
    tasks: tracedBugs,
  }
}

// ============================================================================
// CALCULADORAS AVANZADAS EXISTENTES (RETROCOMPATIBILIDAD 100% CON ORQUESTADOR)
// ============================================================================

/**
 * ============================================================================
 * ADV-05: Dependencias entre Plataformas por Tags (#24)
 * ============================================================================
 * Evalúa el acoplamiento técnico y el esfuerzo transversal entre las plataformas
 * oficiales (`ios`, `android`, `qa`, `sae`) a partir de la columna `'tags'` (#24).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Resumen ejecutivo de dependencias por plataforma y pares acoplados
 */
export function calculateAdv05CrossSquadDependencies(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = resolveDeliverableCountingUniverse(safeRows).deliverableRows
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

    let tags = extractNormalizedRowTags(row['tags'])
    if (tags.length === 0 && row.platform) {
      const normPlat = String(row.platform)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
      const derived = []
      if (normPlat.includes('android')) derived.push('android')
      if (normPlat.includes('ios')) derived.push('ios')
      if (normPlat.includes('sae')) derived.push('sae')
      if (normPlat.includes('qa')) derived.push('qa')
      tags = derived
    }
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
 * ADV-06: Índice de Retrabajo en QA por Complejidad
 * ============================================================================
 * Calcula la proporción de tickets rechazados respecto del universo de tareas que
 * ingresaron o completaron validación QA, particionado por `'Complejidad (drop down)'`.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Tasa global de retrabajo QA y desglose por nivel de complejidad
 */
export function calculateAdv06ReworkIndexByComplexity(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = resolveDeliverableCountingUniverse(safeRows).deliverableRows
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
 * ADV-07: Brecha de Tiempo Post-Desarrollo (Validación / Certificación)
 * ============================================================================
 * Mide el tiempo transcurrido entre `'Fecha de Fin (DES) (date)'` (#40) y la
 * certificación final (`'Date Done'` #17 o `'Date Closed'` #16).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Desfase en días/horas, cola activa y distribución por complejidad
 */
export function calculateAdv07PostDevValidationGap(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = resolveDeliverableCountingUniverse(safeRows).deliverableRows
  const completedValidationItems = []
  let activeInValidationCount = 0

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
    const qaEndDate = parseClickUpDate(row.qaEndDate || row['Fin QA'])

    const certificationDate = dateDone || dateClosed || qaEndDate

    if (!certificationDate) {
      if (!isCompleted) {
        activeInValidationCount += 1
      }
      continue
    }

    if (!isCompleted && !dateDone && !dateClosed && !qaEndDate) {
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
    missingSourceColumns: !hasPopulatedSourceColumn(nonEpicRows, ADV07_CERTIFICATION_SOURCE_KEYS),
    missingSourceColumnNames: hasPopulatedSourceColumn(nonEpicRows, ADV07_CERTIFICATION_SOURCE_KEYS)
      ? []
      : ['Date Closed', 'Fin QA'],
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
 * ADV-08: Tiempo de Espera en Cola y Matriz Originador vs. Ejecutor
 * ============================================================================
 * Evalúa la latencia de backlog (`Start Date` menos `Date Created`) y construye la
 * matriz relacional entre `'Created By'` (#18) y `'Assignee'` (#6).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @returns {Object} Estadísticas de espera en cola, medianas y matriz Originador -> Ejecutor
 */
export function calculateAdv08QueueTimeAndOriginMatrix(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const nonEpicRows = resolveDeliverableCountingUniverse(safeRows).deliverableRows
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
    missingSourceColumns: !hasPopulatedSourceColumn(nonEpicRows, ADV08_QUEUE_SOURCE_KEYS),
    missingSourceColumnNames: hasPopulatedSourceColumn(nonEpicRows, ADV08_QUEUE_SOURCE_KEYS)
      ? []
      : ['Date Created'],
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
 * Constructor Multigráfico para Chart.js (`buildSprintMultiChartDatasets`)
 * ============================================================================
 * Genera las estructuras reactivas `{ labels, datasets }` listas para inyectar
 * directamente en `vue-chartjs` (`<Line />`, `<Doughnut />`, `<Bar />`) para un Sprint:
 *   1. **Burndown / Área**: Evolución diaria de puntos ponderados restantes vs. curva ideal.
 *   2. **Torta (Doughnut)**: Distribución semántica de estados y variantes por Complejidad y Tipo Agile.
 *   3. **Barras (Bar)**: Puntos aprobados, en curso y en bugs por Desarrollador (`Assignee`).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @param {Object} [options={}] - Configuración opcional (`complexityWeights`)
 * @returns {Object} Series listas para Chart.js (`burndown`, `area`, `doughnut`, `bar`, `line`, `pie`)
 */
export function buildSprintMultiChartDatasets(rows = [], options = {}) {
  const { deliverableRows } = resolveDeliverableCountingUniverse(rows)
  const weightsMap = {
    ...DEFAULT_COMPLEXITY_WEIGHTS,
    ...(options?.complexityWeights || {}),
  }

  let totalScopePoints = 0
  const completionPointsByDay = {}
  const observedTimestamps = []

  const statusBuckets = {
    completed: 0,
    inQa: 0,
    inReviewPr: 0,
    inProgress: 0,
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

  const agileTypeCounts = {
    'Historia de Usuario': 0,
    'Épica / Hito': 0,
    'Tarea Técnica': 0,
    'Bug / Error': 0,
  }

  const devMap = {}

  for (const row of deliverableRows) {
    if (!row || typeof row !== 'object') continue

    const complexity = normalizeComplexityLevel(row['Complejidad (drop down)'])
    complexityCounts[complexity] = (complexityCounts[complexity] || 0) + 1

    const agileType =
      row.agileTaskType || resolveAgileTaskType(row['Task Type'] ?? row['Type'])
    agileTypeCounts[agileType] = (agileTypeCounts[agileType] || 0) + 1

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
    const isQaStage = !isCompleted && !isRejected && Boolean(stage.isQaStage)
    const isReviewPr = !isCompleted && !isRejected && !isQaStage && Boolean(stage.isInPrPipeline)
    const isInProgress =
      !isCompleted &&
      !isRejected &&
      !isQaStage &&
      !isReviewPr &&
      (stage.isInDevelopment || stage.isPaused)

    if (isCompleted) {
      statusBuckets.completed += 1
    } else if (isRejected) {
      statusBuckets.rejected += 1
    } else if (isQaStage) {
      statusBuckets.inQa += 1
    } else if (isReviewPr) {
      statusBuckets.inReviewPr += 1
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

  // Modalidad 1: BURNDOWN / ÁREA (Línea rellena)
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

  // Modalidad 2: TORTA / DOUGHNUT (Separación estricta QA vs Revisión/PR Aprobado)
  const doughnut = {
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
        label: 'Tareas por Estado',
        data: [
          statusBuckets.completed,
          statusBuckets.inQa,
          statusBuckets.inReviewPr,
          statusBuckets.inProgress,
          statusBuckets.rejected,
          statusBuckets.pending,
        ],
        backgroundColor: [
          '#10B981',
          '#14B8A6',
          '#22C55E',
          '#EAB308',
          '#F97316',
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
          '#10B981',
          '#EAB308',
          '#F97316',
          '#D97706',
          EPIC_CHART_PALETTE.slate,
        ],
      },
      byAgileWorkType: {
        labels: OFFICIAL_AGILE_WORK_TYPES.map((t) => t.label),
        data: OFFICIAL_AGILE_WORK_TYPES.map((t) => agileTypeCounts[t.label] || 0),
        backgroundColor: OFFICIAL_AGILE_WORK_TYPES.map((t) => t.colorHex),
      },
    },
  }

  // Modalidad 3: BARRAS (Desempeño por Desarrollador)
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
        label: 'Puntos en Flujo Activo',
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
    area: burndown,
    doughnut,
    bar,
    line: burndown,
    pie: doughnut,
  }
}

/**
 * Fachada inmutable de la Parte 2 de calculadoras ágiles de aplicación (Core V1 + Avanzadas).
 */
export const CoreAgileMetricsCalculatorPart2 = Object.freeze({
  calculateKpi05WorkTypeDistribution,
  calculateKpi06DeveloperRhythmAndLoad,
  calculateKpi07BugTraceabilityAndResolution,
  calculateDeepBugQualityIndicators,
  calculateDeveloperQaAttribution,
  BUG_COMPLEXITY_TIERS,
  extractModulePrefixFromTaskName,
  OFFICIAL_AGILE_WORK_TYPES,
  calculateAdv05CrossSquadDependencies,
  calculateAdv06ReworkIndexByComplexity,
  calculateAdv07PostDevValidationGap,
  calculateAdv08QueueTimeAndOriginMatrix,
  buildSprintMultiChartDatasets,
  extractNormalizedRowTags,
  OFFICIAL_PLATFORM_TAGS,
  EPIC_CHART_PALETTE,
})

export {
  calculateDeepBugQualityIndicators,
  calculateDeveloperQaAttribution,
  BUG_COMPLEXITY_TIERS,
}
export default CoreAgileMetricsCalculatorPart2

// ============================================================================
// COLUMNAS FUENTE OPCIONALES (Vista Activa vs. Todas las Columnas)
// ============================================================================

const ADV07_CERTIFICATION_SOURCE_KEYS = Object.freeze([
  'Date Closed',
  'date_closed',
  'Date Closed Text',
  'Date Done',
  'date_done',
  'Date Done Text',
  'Fin QA',
  'qaEndDate',
])

const ADV08_QUEUE_SOURCE_KEYS = Object.freeze([
  'Date Created',
  'date_created',
  'Date Created Text',
])

/**
 * Indica si alguna fila trae poblada al menos una de las columnas fuente indicadas.
 * Permite exponer `missingSourceColumns: true` en lugar de ceros engañosos en `Vista Activa`.
 *
 * @param {Array<Object>} rows - Filas evaluadas
 * @param {ReadonlyArray<string>} candidateKeys - Claves de columna aceptadas
 * @returns {boolean}
 */
function hasPopulatedSourceColumn(rows, candidateKeys) {
  const safeRows = Array.isArray(rows) ? rows : []
  return safeRows.some((row) =>
    candidateKeys.some((key) => {
      const value = row?.[key]
      return value !== undefined && value !== null && String(value).trim() !== ''
    })
  )
}

const MS_PER_CALENDAR_DAY = 24 * 60 * 60 * 1000

function extractRequirementDateFromRow(row, kind) {
  if (!row || typeof row !== 'object') return ''
  const canonicalKey = kind === 'start' ? 'requirementStartDate' : 'requirementEndDate'
  if (row[canonicalKey] !== undefined && row[canonicalKey] !== null) {
    const clean = String(row[canonicalKey]).trim()
    if (clean) return clean
  }
  const matcher =
    kind === 'start' ? isRequirementStartDateHeader : isRequirementEndDateHeader
  for (const [k, v] of Object.entries(row)) {
    if (!matcher(k)) continue
    const clean = String(v ?? '').trim()
    if (clean) return clean
  }
  return ''
}

function extractExplicitDevStartFromRow(row) {
  if (!row || typeof row !== 'object') return ''
  const raw =
    row['Start Date'] ??
    row['Start Date Text'] ??
    row['Date Started'] ??
    row['Date Started Text'] ??
    ''
  return String(raw ?? '').trim()
}

function extractExplicitDevEndFromRow(row) {
  if (!row || typeof row !== 'object') return ''
  if (row['Fecha de Fin (DES) (date)'] || row['Fecha de Fin (DES)']) {
    return String(row['Fecha de Fin (DES) (date)'] ?? row['Fecha de Fin (DES)'] ?? '').trim()
  }
  for (const [k, v] of Object.entries(row)) {
    const norm = String(k ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
    if (norm.startsWith('fecha de fin (des)') || norm === 'fin des') {
      const clean = String(v ?? '').trim()
      if (clean) return clean
    }
  }
  return ''
}

function formatPaddedClickUpHours(totalMinutes) {
  const safeMin =
    typeof totalMinutes === 'number' && Number.isFinite(totalMinutes) && totalMinutes > 0
      ? Math.round(totalMinutes)
      : 0
  const hours = Math.floor(safeMin / 60)
  const mins = safeMin % 60
  return `${hours}h ${String(mins).padStart(2, '0')}m`
}

/**
 * Calcula las 3 tarjetas ejecutivas iniciales del CSV estándar de 25 columnas
 * sobre el universo oficial de entregables (excluyendo `Milestone` / Épicas):
 *   1. `Días en Definición` (`requirementStartDate` -> `requirementEndDate`)
 *   2. `Horas Anotadas en Desarrollo` (`Time Logged` / `Time Logged Rolled Up` neto padre-hijo)
 *   3. `Días por Etapa del Trabajo` (`Definición` · `Desarrollo` · `Pruebas QA` independientes)
 *
 * @param {Array<Object>} [rows=[]]
 * @param {Object} [options={}]
 * @returns {Object}
 */
export function calculateStandard25FieldCards(rows = [], options = {}) {
  const { allRows, deliverableRows } = resolveDeliverableCountingUniverse(rows)
  const lookupRows =
    Array.isArray(options?.allSprintRows) && options.allSprintRows.length > 0
      ? options.allSprintRows.filter((r) => r && typeof r === 'object')
      : allRows

  const effectiveHeaders = resolveEffectiveCsvHeaders(
    options?.rawHeaders || rows?.__csvRawHeaders || [],
    lookupRows
  )
  const qaHeaderMap = resolveBugQualityHeaderMap(effectiveHeaders, lookupRows)

  const reqClosedSamples = []
  let reqOpenCount = 0
  const devClosedSamples = []
  const qaClosedSamples = []

  // Índice padre-hijo sobre el universo válido para evitar doble conteo de Time Logged Rolled Up
  const rowById = new Map()
  const childrenByParentId = new Map()
  for (const r of allRows) {
    if (!r || typeof r !== 'object') continue
    const tid = normalizeTaskIdKey(r['Task ID'] ?? r.taskId ?? r.id)
    if (tid) rowById.set(tid, r)
  }
  for (const r of allRows) {
    if (!r || typeof r !== 'object') continue
    const tid = normalizeTaskIdKey(r['Task ID'] ?? r.taskId ?? r.id)
    const pid = normalizeTaskIdKey(r['Parent ID'] ?? r.parentId ?? r.parentTaskId)
    if (pid && pid !== tid && rowById.has(pid)) {
      if (!childrenByParentId.has(pid)) {
        childrenByParentId.set(pid, [])
      }
      childrenByParentId.get(pid).push(r)
    }
  }

  const directMinByRow = new Map()
  const rolledMinByRow = new Map()
  const childrenDirectSumByParent = new Map()

  for (const r of allRows) {
    if (!r || typeof r !== 'object') continue
    const parsedDirect = parseClickUpDurationToMinutes(
      r['Time Logged'] ?? r['Time Logged Text'] ?? r['Time Spent']
    )
    const directMin =
      parsedDirect > 0
        ? parsedDirect
        : typeof r.timeLoggedMinutes === 'number' && r.timeLoggedMinutes > 0
          ? r.timeLoggedMinutes
          : 0
    const parsedRolled = parseClickUpDurationToMinutes(
      r['Time Logged Rolled Up'] ?? r['Time Logged Rolled Up Text']
    )
    const rolledMin =
      parsedRolled > 0
        ? parsedRolled
        : typeof r.timeLoggedRolledUpMinutes === 'number' && r.timeLoggedRolledUpMinutes > 0
          ? r.timeLoggedRolledUpMinutes
          : 0
    directMinByRow.set(r, directMin)
    rolledMinByRow.set(r, rolledMin)

    const tid = normalizeTaskIdKey(r['Task ID'] ?? r.taskId ?? r.id)
    const pid = normalizeTaskIdKey(r['Parent ID'] ?? r.parentId ?? r.parentTaskId)
    if (pid && pid !== tid && rowById.has(pid)) {
      childrenDirectSumByParent.set(
        pid,
        (childrenDirectSumByParent.get(pid) || 0) + directMin
      )
    }
  }

  let totalNetMinutes = 0
  let tasksWithLoggedHoursCount = 0

  for (const row of deliverableRows) {
    // 1. Etapa de Definición / Requerimiento
    const reqStart = parseClickUpDate(extractRequirementDateFromRow(row, 'start'))
    const reqEnd = parseClickUpDate(extractRequirementDateFromRow(row, 'end'))
    if (reqStart && reqEnd) {
      const rawReqDays = (reqEnd.getTime() - reqStart.getTime()) / MS_PER_CALENDAR_DAY
      reqClosedSamples.push(rawReqDays < 0 ? 0 : round(rawReqDays, 2))
    } else if (reqStart && !reqEnd) {
      reqOpenCount += 1
    }

    // 2. Etapa de Desarrollo (Start Date -> Fecha de Fin DES, saneando negativos a 0)
    const devStart = parseClickUpDate(extractExplicitDevStartFromRow(row))
    const devEnd = parseClickUpDate(extractExplicitDevEndFromRow(row))
    if (devStart && devEnd) {
      const rawDevDays = (devEnd.getTime() - devStart.getTime()) / MS_PER_CALENDAR_DAY
      devClosedSamples.push(rawDevDays < 0 ? 0 : round(rawDevDays, 2))
    }

    // 3. Etapa de Pruebas QA (Fecha Inicio QA -> Fecha Fin QA, saneando negativos a 0)
    const qaStartRaw =
      row.qaStartDate ?? extractBugQualityRawCell(row, 'qaStartDate', qaHeaderMap)
    const qaEndRaw =
      row.qaEndDate ?? extractBugQualityRawCell(row, 'qaEndDate', qaHeaderMap)
    const qaStart = parseClickUpDate(qaStartRaw)
    const qaEnd = parseClickUpDate(qaEndRaw)
    if (qaStart && qaEnd) {
      const rawQaDays = (qaEnd.getTime() - qaStart.getTime()) / MS_PER_CALENDAR_DAY
      qaClosedSamples.push(rawQaDays < 0 ? 0 : round(rawQaDays, 2))
    }

    // 4. Horas netas en Desarrollo sin doble conteo padre-hijo
    const tid = normalizeTaskIdKey(row['Task ID'] ?? row.taskId ?? row.id)
    const hasChildren = Boolean(tid && (childrenByParentId.get(tid)?.length || 0) > 0)
    const directMin = directMinByRow.get(row) || 0
    const rolledMin = rolledMinByRow.get(row) || 0
    let netMin = 0

    if (!hasChildren) {
      netMin = directMin > 0 ? directMin : rolledMin
    } else {
      const childrenSum = childrenDirectSumByParent.get(tid) || 0
      if (childrenSum === 0) {
        netMin = directMin > 0 ? directMin : rolledMin
      } else if (directMin === 0) {
        netMin = rolledMin > childrenSum + 2 ? Math.max(0, rolledMin - childrenSum) : 0
      } else if (
        rolledMin > directMin &&
        Math.abs(rolledMin - (directMin + childrenSum)) <= 2
      ) {
        netMin = directMin
      } else if (directMin >= childrenSum) {
        netMin = Math.max(0, directMin - childrenSum)
      } else {
        netMin = directMin
      }
    }

    if (netMin > 0) {
      totalNetMinutes += netMin
      tasksWithLoggedHoursCount += 1
    }
  }

  const totalDeliverablesCount = deliverableRows.length
  const hasDefinitionData = reqClosedSamples.length > 0
  const avgDefinitionDays = hasDefinitionData ? round(meanBy(reqClosedSamples), 1) : null
  const avgDevStageDays =
    devClosedSamples.length > 0 ? round(meanBy(devClosedSamples), 1) : null
  const avgQaStageDays =
    qaClosedSamples.length > 0 ? round(meanBy(qaClosedSamples), 1) : null

  const hasLoggedHoursData = totalNetMinutes > 0
  const hasAnyStageData =
    hasDefinitionData || devClosedSamples.length > 0 || qaClosedSamples.length > 0

  return {
    totalDeliverablesCount,
    definitionCard: {
      id: 'std25_definition_days',
      title: 'Días en Definición',
      subtitle: 'Cuántos días tarda en quedar listo el requerimiento antes de programar.',
      originPill:
        'Campos ClickUp: Fecha Inicio Requerimiento + Fecha Fin Requerimiento',
      hasData: hasDefinitionData,
      averageDays: avgDefinitionDays,
      closedCount: reqClosedSamples.length,
      openCount: reqOpenCount,
      emptyMessage: 'Sin fechas de requerimiento en este CSV',
    },
    loggedHoursCard: {
      id: 'std25_dev_logged_hours',
      title: 'Horas Anotadas en Desarrollo',
      subtitle: 'Tiempo real de trabajo registrado por los desarrolladores en ClickUp.',
      originPill: 'Campos ClickUp: Time Logged / Time Logged Rolled Up',
      hasData: hasLoggedHoursData,
      totalMinutes: round(totalNetMinutes, 2),
      formattedHours: formatPaddedClickUpHours(totalNetMinutes),
      tasksWithHoursCount: tasksWithLoggedHoursCount,
      totalDeliverablesCount,
      emptyMessage: 'Sin horas registradas en este CSV',
    },
    stageComparisonCard: {
      id: 'std25_stage_days',
      title: 'Días por Etapa del Trabajo',
      subtitle: 'Comparación simple de días promedio en cada fase del sprint.',
      originPill: 'Campos ClickUp: Fechas Requerimiento · Desarrollo · QA',
      hasData: hasAnyStageData,
      stages: [
        {
          key: 'definition',
          label: 'Definición',
          routeHint: 'Inicio Req → Fin Req',
          hasData: hasDefinitionData,
          averageDays: avgDefinitionDays,
          closedCount: reqClosedSamples.length,
        },
        {
          key: 'development',
          label: 'Desarrollo',
          routeHint: 'Start Date → Fecha de Fin (DES)',
          hasData: devClosedSamples.length > 0,
          averageDays: avgDevStageDays,
          closedCount: devClosedSamples.length,
        },
        {
          key: 'qa',
          label: 'Pruebas QA',
          routeHint: 'Fecha Inicio QA → Fecha Fin QA',
          hasData: qaClosedSamples.length > 0,
          averageDays: avgQaStageDays,
          closedCount: qaClosedSamples.length,
        },
      ],
      emptyMessage: 'Sin pares de fechas cerrados en este CSV',
    },
  }
}
