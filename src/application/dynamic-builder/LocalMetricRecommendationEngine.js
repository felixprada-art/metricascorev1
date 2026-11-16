/**
 * ============================================================================
 * Motor Heurístico del Chat Recomendador Local: LocalMetricRecommendationEngine.js
 * Capa: Application / Dynamic Builder (Pre-IA Fase 1 -> Listo para LLM Fase 2)
 * Descripción:
 *   Asistente analítico determinista basado en los datos reales del CSV activo que
 *   inspecciona en tiempo real:
 *     1. Densidad y disponibilidad de columnas (`columnAvailability` con candados
 *        `'SIN_DATOS_CSV'` vs `'DISPONIBLE'`).
 *     2. Concentración de estados reales de ClickUp y escala oficial de avance
 *        (`PR Aprobado = 70%`, `Listo para QA = 90%`, `Aprobado = 100%`, WIP e
 *        impedimentos `Pausado / Bloqueado / Rechazado`).
 *     3. Cuellos de botella post-desarrollo en `En Revisión`, `PR Aprobado` y
 *        `Listo para QA` (días de espera desde `Fecha_Fin_Efectiva` y cobertura MR).
 *     4. Distribución de `Bug / Error` (resueltos vs abiertos, carga por responsable,
 *        módulos afectados y `Apoyo cruzado` vía `Parent ID`).
 *     5. Columnas personalizadas nuevas detectadas en el CSV (`isNewCustomColumn: true`),
 *        respetando el bloqueo de `'Due Date'` y el aislamiento horario de `'App Web'`.
 *
 *   Contrato Arquitectónico Fase 1 / Fase 2 (Open/Closed Principle):
 *   - Expone la interfaz asíncrona `askAdvisor(queryText, sprintContext)` para que
 *     en Fase 2 se inyecte un proveedor LLM (`sprintContext.externalAiProvider`)
 *     sin tocar ni una sola línea de las vistas o componentes Vue del Chat.
 *   - Retorna respuestas conversacionales claras como Analista Ágil Senior junto con
 *     `suggestedRecipes` accionables con 1 clic (para cargarlas en el Constructor
 *     Dinámico o fijarlas directamente en el Sprint / Portafolio).
 * ============================================================================
 */

import { countBy, meanBy, orderBy, round } from 'lodash-es'
import {
  AGGREGATION_TYPES,
  CHART_TYPES,
  FILTER_OPERATORS,
  UNIT_TYPES,
  createCustomMetricRecipe,
} from '../../domain/recipes/CustomMetricRecipe.js'
import {
  CLICKUP_ACTIVE_COLUMNS,
  CLICKUP_BASE_COLUMNS,
  EXCLUDED_DOMAIN_COLUMNS,
  WEB_EXCLUSIVE_TIME_COLUMNS,
  isAppWebSquad,
  resolveAgileTaskType,
  resolveOfficialStatusProgress,
} from '../../domain/schema/clickupSchemaConstants.js'
import { resolveClickUpStatusDescriptor } from '../../domain/schema/clickupStatusVocabulary.js'
import {
  calculateExactDiffInDays,
  isExcludedDomainColumn,
  parseClickUpDate,
  parseClickUpDurationToMinutes,
  resolveDatasetExportAnchorDate,
  resolveEffectiveEndDate,
} from '../../domain/schema/dateResolutionPolicy.js'

/**
 * Propiedades sintéticas internas generadas por el adaptador de ingesta y jerarquía.
 * Jamás deben reportarse como "Campos Nuevos" personalizados del usuario en ClickUp.
 */
const SYNTHETIC_INTERNAL_KEYS = new Set([
  'clickupUrl',
  'previousStatus',
  'statusChangedOnUpdate',
  'updatedAtCorte',
  'lastReconciledAt',
  'addedOnWeeklyUpdate',
  'exportFormat',
  'agileTaskType',
  'rawTaskType',
  'primaryAssignee',
  'coAssigneesCount',
  'allAssignees',
  'hasSubtasksInCsv',
  'subtasksInCsvCount',
  'moduleName',
  'inferredModule',
  'timeLoggedMinutes',
  'timeLoggedRolledUpMinutes',
  'effectiveTimeLoggedMinutes',
  'isEpic',
  'parentEpicId',
  'parentEpicName',
  'parentTaskId',
  'hierarchyDepth',
  'assigneeInherited',
  'sprintInherited',
  'descendantIds',
  'descendantCount',
  'appVersions',
  'versionLabel',
  'platform',
  'isOfficialSprintTask',
  'isIncongruent',
  'incongruenceType',
  'incongruenceLabel',
  'clickupPath',
])

/**
 * Columnas operativas críticas auditadas por `columnAvailability` para aplicar candados
 * contra recomendaciones vacías o falsos porcentajes.
 */
const GUARDED_AVAILABILITY_COLUMNS = Object.freeze([
  'Complejidad (drop down)',
  'Aprobador MR (users)',
  'Fecha de Fin (DES) (date)',
  'Start Date',
  'tags',
  'Parent ID',
  'Created By',
  'Time Logged',
  'Time Logged Rolled Up',
  'Priority',
  'Sprints',
  'Task Type',
])

/**
 * Conjuntos en minúsculas del esquema canónico de ClickUp.
 */
const BASE_COLUMNS_LOWER = new Set(
  CLICKUP_BASE_COLUMNS.map((col) => col.toLowerCase())
)
const ACTIVE_COLUMNS_LOWER = new Set(
  CLICKUP_ACTIVE_COLUMNS.map((col) => col.toLowerCase())
)
const WEB_HOURS_COLUMNS_LOWER = new Set(
  WEB_EXCLUSIVE_TIME_COLUMNS.map((col) => col.toLowerCase())
)

/**
 * Categorías semánticas de intención detectadas en la consulta del usuario dentro del Chat.
 */
export const ADVISOR_INTENTS = Object.freeze({
  GENERAL: 'GENERAL',
  STATUS_FLOW: 'STATUS_FLOW',
  DATES_AND_SPEED: 'DATES_AND_SPEED',
  DEVELOPERS_AND_BOTTLENECKS: 'DEVELOPERS_AND_BOTTLENECKS',
  BUGS_AND_QUALITY: 'BUGS_AND_QUALITY',
  NEW_CUSTOM_FIELDS: 'NEW_CUSTOM_FIELDS',
})

/**
 * Sugerencias rápidas iniciales (chips de consulta) recomendadas para el Chat Modal.
 */
export const DEFAULT_ADVISOR_QUICK_PROMPTS = Object.freeze([
  'Recomiéndame qué métricas puedo utilizar',
  '¿Cómo está el flujo de estados y los cuellos de botella en revisión/QA?',
  '¿Cómo se distribuyen los bugs y el apoyo cruzado en el Sprint?',
  '¿Detectaste campos nuevos o qué cruces de fechas me sugieres?',
])

/**
 * Limpia tildes y signos para comparaciones textuales case-insensitive.
 *
 * @param {unknown} value - Texto de entrada
 * @returns {string} Texto limpio en minúsculas sin acentos
 */
function normalizeToken(value) {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/[\[\]"']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Capitaliza nombres de personas conservando conectores en español.
 *
 * @param {unknown} rawName - Nombre crudo
 * @returns {string} Nombre capitalizado
 */
function capitalizeActorName(rawName) {
  const clean = String(rawName ?? '')
    .replace(/[\[\]"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return ''
  const connectors = new Set(['de', 'del', 'la', 'las', 'los', 'y'])
  return clean
    .split(' ')
    .map((w, idx) => {
      const low = w.toLowerCase()
      if (idx > 0 && connectors.has(low)) return low
      return low.charAt(0).toUpperCase() + low.slice(1)
    })
    .join(' ')
}

/**
 * Extrae nombres individuales desde un campo de usuario de ClickUp (`Assignee`,
 * `Aprobador MR (users)`, `Created By`).
 *
 * @param {unknown} rawVal - Valor de celda
 * @returns {Array<string>} Nombres limpios capitalizados
 */
function parseActorsList(rawVal) {
  if (!rawVal) return []
  const list = Array.isArray(rawVal)
    ? rawVal
    : String(rawVal).replace(/[\[\]]/g, '').split(/[,;|]+/)

  const seen = new Set()
  const actors = []
  for (const item of list) {
    const clean = capitalizeActorName(item)
    if (!clean || clean === '-' || clean === '—') continue
    const key = clean.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      actors.push(clean)
    }
  }
  return actors
}

/**
 * Extrae el prefijo de módulo desde `Task Name` (antes de `' - '` o `':'`).
 *
 * @param {unknown} taskName - Título de la tarea
 * @returns {string} Módulo inferido o `'General'`
 */
function extractModuleFromTitle(taskName) {
  const clean = String(taskName ?? '')
    .replace(/^\[?(?:bug|error|fix|hotfix)\]?\s*[-–—:]\s*/i, '')
    .trim()
  if (!clean) return 'General'

  const dashParts = clean.split(/\s+[-–—]\s+/)
  if (dashParts.length > 1 && dashParts[0].trim().length >= 2 && dashParts[0].trim().length <= 42) {
    return capitalizeActorName(dashParts[0].trim()) || 'General'
  }

  const colonIdx = clean.indexOf(':')
  if (colonIdx >= 2 && colonIdx <= 42) {
    return capitalizeActorName(clean.slice(0, colonIdx).trim()) || 'General'
  }

  return 'General'
}

/**
 * Determina si una celda contiene un dato operativo real poblado (descartando `'[]'`,
 * `'Sin estimar'`, `'0h'`, `'-'`, `'null'`).
 *
 * @param {unknown} rawVal - Valor de la celda
 * @param {string} colName - Nombre de la columna
 * @returns {boolean} `true` si tiene contenido real utilizable
 */
function isCellOperationallyPopulated(rawVal, colName = '') {
  if (rawVal === null || rawVal === undefined) return false
  if (Array.isArray(rawVal)) {
    return rawVal.some((v) => isCellOperationallyPopulated(v, colName))
  }

  const text = String(rawVal).trim()
  if (!text || text === '[]' || text === '{}' || text === '-' || text === '—') {
    return false
  }

  const lowerText = normalizeToken(text)
  if (
    lowerText === 'null' ||
    lowerText === 'undefined' ||
    lowerText === 'none' ||
    lowerText === 'n/a' ||
    lowerText === 'sin asignar' ||
    lowerText === 'sin responsable' ||
    lowerText === 'sin estimar' ||
    lowerText === 'sin especificar'
  ) {
    return false
  }

  if (WEB_HOURS_COLUMNS_LOWER.has(colName.toLowerCase())) {
    return parseClickUpDurationToMinutes(text) > 0
  }

  return true
}

/**
 * Construye o normaliza el mapa `columnAvailability` garantizando que todas las
 * columnas críticas cuenten con `{ presentInHeader, populatedCount, fillRatePercent,
 * isEmptyInCsv, availabilityStatus }`.
 *
 * @param {Array<Object>} rows - Filas activas del Sprint
 * @param {Object} [schemaCatalog={}] - Catálogo de columnas perfilado
 * @param {Object|null} [explicitColumnAvailability=null] - Mapa pre-calculado opcional
 * @returns {Object} Mapa inmutable de disponibilidad por columna
 */
export function resolveAdvisorColumnAvailability(
  rows = [],
  schemaCatalog = {},
  explicitColumnAvailability = null
) {
  const safeRows = Array.isArray(rows) ? rows : []
  const totalRows = safeRows.length
  const availability = {}

  const sourceMap =
    explicitColumnAvailability && typeof explicitColumnAvailability === 'object'
      ? explicitColumnAvailability
      : schemaCatalog?.columnAvailability &&
          typeof schemaCatalog.columnAvailability === 'object'
        ? schemaCatalog.columnAvailability
        : null

  for (const colName of GUARDED_AVAILABILITY_COLUMNS) {
    const fromSource = sourceMap?.[colName]
    if (fromSource && typeof fromSource === 'object') {
      const populatedCount = Number(fromSource.populatedCount ?? 0)
      const isEmptyInCsv =
        typeof fromSource.isEmptyInCsv === 'boolean'
          ? fromSource.isEmptyInCsv
          : populatedCount === 0
      availability[colName] = Object.freeze({
        columnName: colName,
        presentInHeader: Boolean(fromSource.presentInHeader),
        populatedCount,
        totalRows: Number(fromSource.totalRows ?? totalRows),
        fillRatePercent: Number(
          fromSource.fillRatePercent ??
            (totalRows > 0 ? Math.round((populatedCount / totalRows) * 100) : 0)
        ),
        isEmptyInCsv,
        availabilityStatus: isEmptyInCsv ? 'SIN_DATOS_CSV' : 'DISPONIBLE',
      })
      continue
    }

    const fromCatalog = schemaCatalog?.[colName]
    if (fromCatalog && typeof fromCatalog === 'object') {
      const populatedCount = Number(
        fromCatalog.populatedOperationalCount ?? fromCatalog.nonEmptyCount ?? 0
      )
      const isEmptyInCsv =
        typeof fromCatalog.isEmptyInCsv === 'boolean'
          ? fromCatalog.isEmptyInCsv
          : populatedCount === 0
      availability[colName] = Object.freeze({
        columnName: colName,
        presentInHeader: fromCatalog.presentInHeader !== false,
        populatedCount,
        totalRows,
        fillRatePercent: Number(
          fromCatalog.fillRatePercent ??
            (totalRows > 0 ? Math.round((populatedCount / totalRows) * 100) : 0)
        ),
        isEmptyInCsv,
        availabilityStatus: isEmptyInCsv ? 'SIN_DATOS_CSV' : 'DISPONIBLE',
      })
      continue
    }

    let presentInHeader = false
    let populatedCount = 0
    const lowerTarget = colName.toLowerCase()

    for (const row of safeRows) {
      if (!row || typeof row !== 'object') continue
      let matchedVal = undefined
      if (Object.prototype.hasOwnProperty.call(row, colName)) {
        presentInHeader = true
        matchedVal = row[colName]
      } else if (lowerTarget === 'task type' && Object.prototype.hasOwnProperty.call(row, 'Type')) {
        presentInHeader = true
        matchedVal = row.Type
      } else {
        for (const k of Object.keys(row)) {
          if (k.trim().toLowerCase() === lowerTarget) {
            presentInHeader = true
            matchedVal = row[k]
            break
          }
        }
      }

      if (isCellOperationallyPopulated(matchedVal, colName)) {
        populatedCount += 1
      }
    }

    const isEmptyInCsv = populatedCount === 0
    availability[colName] = Object.freeze({
      columnName: colName,
      presentInHeader,
      populatedCount,
      totalRows,
      fillRatePercent: totalRows > 0 ? Math.round((populatedCount / totalRows) * 100) : 0,
      isEmptyInCsv,
      availabilityStatus: isEmptyInCsv ? 'SIN_DATOS_CSV' : 'DISPONIBLE',
    })
  }

  return Object.freeze(availability)
}

/**
 * Construye un catálogo liviano de columnas al vuelo a partir de `prunedRows` únicamente
 * cuando `schemaCatalog` no fue suministrado o viene vacío, ignorando propiedades sintéticas.
 *
 * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint
 * @param {Object} [options={}] - Contexto opcional (`isWebSquad`)
 * @returns {Object} Catálogo compatible con `DynamicSchemaProfiler`
 */
function buildFallbackSchemaCatalog(prunedRows = [], options = {}) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []
  const totalRows = safeRows.length
  if (totalRows === 0) return {}

  const allowWebHours = Boolean(options?.isWebSquad)
  const columnsMap = new Map()

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue
    for (const key of Object.keys(row)) {
      const cleanKey = key.trim()
      if (
        !cleanKey ||
        isExcludedDomainColumn(cleanKey) ||
        SYNTHETIC_INTERNAL_KEYS.has(cleanKey)
      ) {
        continue
      }
      if (!allowWebHours && WEB_HOURS_COLUMNS_LOWER.has(cleanKey.toLowerCase())) {
        continue
      }
      if (!columnsMap.has(cleanKey)) {
        columnsMap.set(cleanKey, {
          nonEmptyCount: 0,
          numericCount: 0,
          dateCount: 0,
          uniqueSet: new Set(),
        })
      }
    }

    for (const [colName, acc] of columnsMap.entries()) {
      const val = row[colName]
      if (!isCellOperationallyPopulated(val, colName)) continue

      const strVal = Array.isArray(val) ? val.join(', ').trim() : String(val).trim()
      if (!strVal) continue

      acc.nonEmptyCount += 1
      acc.uniqueSet.add(strVal)

      const num = Number(strVal.replace(',', '.'))
      if (Number.isFinite(num)) {
        acc.numericCount += 1
      }
      if ((!Number.isFinite(num) || num >= 946_684_800) && parseClickUpDate(val)) {
        acc.dateCount += 1
      }
    }
  }

  const fallbackCatalog = {}
  for (const [colName, acc] of columnsMap.entries()) {
    const lower = colName.toLowerCase()
    const isBaseColumn = BASE_COLUMNS_LOWER.has(lower) || lower === 'type'
    const isActiveBoardColumn = ACTIVE_COLUMNS_LOWER.has(lower)
    const isNewCustomColumn = !isBaseColumn
    const fillRatePercent = Math.round((acc.nonEmptyCount / totalRows) * 100)

    let analyticalType = 'STATUS_AND_CATEGORY'
    if (acc.dateCount > 0 && acc.dateCount >= acc.nonEmptyCount * 0.6) {
      analyticalType = 'DATE'
    } else if (acc.numericCount > 0 && acc.numericCount >= acc.nonEmptyCount * 0.7) {
      analyticalType = 'NUMERIC'
    }

    fallbackCatalog[colName] = {
      columnName: colName,
      uiFieldGroup: isNewCustomColumn ? 'NEW_CUSTOM' : analyticalType,
      analyticalType,
      isActiveBoardColumn,
      isBaseColumn,
      isNewCustomColumn,
      nonEmptyCount: acc.nonEmptyCount,
      populatedOperationalCount: acc.nonEmptyCount,
      isEmptyInCsv: acc.nonEmptyCount === 0,
      availabilityStatus: acc.nonEmptyCount === 0 ? 'SIN_DATOS_CSV' : 'DISPONIBLE',
      fillRatePercent,
      uniqueValues: Array.from(acc.uniqueSet),
      uniqueCount: acc.uniqueSet.size,
    }
  }

  return fallbackCatalog
}

/**
 * Detecta la intención principal de la consulta escrita por el usuario en el Chat Modal.
 *
 * @param {string} [queryText=''] - Mensaje o pregunta del usuario
 * @returns {string} Una de las constantes `ADVISOR_INTENTS`
 */
export function detectAdvisorQueryIntent(queryText = '') {
  const normalized = normalizeToken(queryText)

  if (
    !normalized ||
    normalized.includes('recomiendame') ||
    normalized.includes('que metricas puedo') ||
    normalized.includes('sugerencia') ||
    normalized.includes('empezar')
  ) {
    return ADVISOR_INTENTS.GENERAL
  }

  if (
    normalized.includes('campo nuevo') ||
    normalized.includes('campos nuevos') ||
    normalized.includes('columna') ||
    normalized.includes('custom') ||
    normalized.includes('personalizad') ||
    normalized.includes('nuevo') ||
    normalized.includes('tag') ||
    normalized.includes('etiqueta')
  ) {
    return ADVISOR_INTENTS.NEW_CUSTOM_FIELDS
  }

  if (
    normalized.includes('bug') ||
    normalized.includes('bugs') ||
    normalized.includes('error') ||
    normalized.includes('errores') ||
    normalized.includes('apoyo cruzado') ||
    normalized.includes('calidad') ||
    normalized.includes('incidencia') ||
    normalized.includes('defecto')
  ) {
    return ADVISOR_INTENTS.BUGS_AND_QUALITY
  }

  if (
    normalized.includes('fecha') ||
    normalized.includes('tiempo') ||
    normalized.includes('velocidad') ||
    normalized.includes('lead time') ||
    normalized.includes('ciclo') ||
    normalized.includes('inicio') ||
    normalized.includes('fin') ||
    normalized.includes('hora') ||
    normalized.includes('retraso')
  ) {
    return ADVISOR_INTENTS.DATES_AND_SPEED
  }

  if (
    normalized.includes('desarrollador') ||
    normalized.includes('dev') ||
    normalized.includes('assignee') ||
    normalized.includes('persona') ||
    normalized.includes('aprobador') ||
    normalized.includes('mr') ||
    normalized.includes('cuello') ||
    normalized.includes('revision') ||
    normalized.includes('equipo') ||
    normalized.includes('carga') ||
    normalized.includes('sin responsable')
  ) {
    return ADVISOR_INTENTS.DEVELOPERS_AND_BOTTLENECKS
  }

  if (
    normalized.includes('estado') ||
    normalized.includes('status') ||
    normalized.includes('en curso') ||
    normalized.includes('en progreso') ||
    normalized.includes('wip') ||
    normalized.includes('qa') ||
    normalized.includes('pr aprobado') ||
    normalized.includes('bloquead') ||
    normalized.includes('pausad') ||
    normalized.includes('rechazad') ||
    normalized.includes('flujo')
  ) {
    return ADVISOR_INTENTS.STATUS_FLOW
  }

  return ADVISOR_INTENTS.GENERAL
}

/**
 * ============================================================================
 * 1. Analizador Heurístico en Tiempo Real del CSV (`analyzeSprintDataDiagnostics`)
 * ============================================================================
 * Examina las filas entregables del Sprint, `schemaCatalog` y `columnAvailability`
 * para cuantificar:
 *   - Densidad real de columnas (`columnAvailability`, detectando candados `'SIN_DATOS_CSV'`).
 *   - Concentración de estados reales y avance ponderado según la escala oficial
 *     (`PR Aprobado = 70%`, `Listo para QA = 90%`, `Aprobado = 100%`).
 *   - Cuellos de botella post-desarrollo en `En Revisión`, `PR Aprobado` y `Listo para QA`
 *     con días medios de espera desde `Fecha_Fin_Efectiva` (jamás `'Due Date'`).
 *   - Distribución de `Bug / Error`, módulos afectados y casos de `Apoyo cruzado`
 *     mediante cruce de `Parent ID`.
 *   - Aparición de Campos Nuevos personalizados (`isNewCustomColumn: true`).
 *
 * @param {Object} [schemaCatalog={}] - Catálogo generado por `DynamicSchemaProfiler`
 * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint activo
 * @param {Object} [options={}] - Opciones contextuales (`columnAvailability`, `isWebSquad`, `squadName`)
 * @returns {Object} Radiografía diagnóstica completa del CSV activo
 */
export function analyzeSprintDataDiagnostics(
  schemaCatalog = {},
  prunedRows = [],
  options = {}
) {
  const allSafeRows = Array.isArray(prunedRows)
    ? prunedRows.filter((r) => r && typeof r === 'object')
    : []

  // Universo operativo entregable (excluye Épicas contenedoras con subtareas en el CSV para no duplicar peso)
  const deliverableRows = allSafeRows.filter((r) => r.hasSubtasksInCsv !== true)
  const totalRows = deliverableRows.length

  const isWebSquad =
    typeof options?.isWebSquad === 'boolean'
      ? options.isWebSquad
      : isAppWebSquad(options)

  const effectiveCatalog =
    schemaCatalog &&
    typeof schemaCatalog === 'object' &&
    Object.keys(schemaCatalog).length > 0
      ? schemaCatalog
      : buildFallbackSchemaCatalog(deliverableRows, { isWebSquad })

  const columnAvailability = resolveAdvisorColumnAvailability(
    deliverableRows,
    effectiveCatalog,
    options?.columnAvailability
  )

  // Índice completo por Task ID sobre todas las filas del CSV para trazabilidad Parent ID de Bugs
  const taskMapById = new Map()
  for (const row of allSafeRows) {
    const tid = String(row?.['Task ID'] ?? row?.taskId ?? '').trim().replace(/^#+/, '')
    if (tid) taskMapById.set(tid, row)
  }

  // 1. Distribución de Estados y Avance Oficial
  const rawStatusCounts = countBy(deliverableRows, (row) => {
    const raw = String(row?.['Status'] ?? row?.status ?? '').trim()
    if (!raw) return 'Por Hacer'
    const desc = resolveClickUpStatusDescriptor(raw)
    if (desc?.canonicalLabel && desc.canonicalKey !== 'unknown') {
      return desc.canonicalLabel
    }
    return capitalizeActorName(raw) || raw
  })

  const statusDistribution = orderBy(
    Object.entries(rawStatusCounts).map(([status, count]) => ({
      status,
      statusNorm: normalizeToken(status),
      progressScaleWeight: resolveOfficialStatusProgress(status),
      count,
      percentage: totalRows > 0 ? round((count / totalRows) * 100, 1) : 0,
    })),
    ['count', 'status'],
    ['desc', 'asc']
  )

  const averageOfficialProgressPct =
    totalRows > 0
      ? round(
          meanBy(deliverableRows, (r) =>
            resolveOfficialStatusProgress(r?.['Status'] ?? r?.status)
          ),
          1
        )
      : 0

  // Identificar estados de trabajo en curso vs revisión para comparativas directas
  const findStatusEntry = (targetNorm) =>
    statusDistribution.find((s) => s.statusNorm === targetNorm)

  const enProgresoEntry =
    findStatusEntry('en progreso') || findStatusEntry('en curso')
  const enRevisionEntry = findStatusEntry('en revision')
  const prAprobadoEntry = findStatusEntry('pr aprobado')
  const listoQaEntry =
    findStatusEntry('listo para qa') || findStatusEntry('en qa')
  const aprobadoEntry = findStatusEntry('aprobado')

  let primaryComparePair = ['En Progreso', 'En Revisión']
  if (enProgresoEntry && enRevisionEntry) {
    primaryComparePair = [enProgresoEntry.status, enRevisionEntry.status]
  } else if (enRevisionEntry && listoQaEntry) {
    primaryComparePair = [enRevisionEntry.status, listoQaEntry.status]
  } else if (prAprobadoEntry && listoQaEntry) {
    primaryComparePair = [prAprobadoEntry.status, listoQaEntry.status]
  } else {
    const openCandidates = statusDistribution.filter(
      (s) => s.progressScaleWeight > 0 && s.progressScaleWeight < 100
    )
    if (openCandidates.length >= 2) {
      primaryComparePair = [openCandidates[0].status, openCandidates[1].status]
    } else if (statusDistribution.length >= 2) {
      primaryComparePair = [statusDistribution[0].status, statusDistribution[1].status]
    }
  }

  // Impedimentos frenados (Pausado + Bloqueado + Rechazado)
  let blockedCount = 0
  let pausedCount = 0
  let rejectedCount = 0
  for (const s of statusDistribution) {
    if (s.statusNorm.includes('bloquead')) blockedCount += s.count
    else if (s.statusNorm.includes('pausad')) pausedCount += s.count
    else if (s.statusNorm.includes('rechazad') || s.statusNorm.includes('devuelt')) {
      rejectedCount += s.count
    }
  }
  const stoppedTasksCount = blockedCount + pausedCount + rejectedCount

  // 2. Cuellos de Botella en Revisión / PR Aprobado / Listo para QA y Espera Post-DEV
  const anchorCorteDate =
    resolveDatasetExportAnchorDate(allSafeRows) || new Date()

  let reviewQueueCount = 0
  let prApprovedQueueCount = 0
  let readyForQaQueueCount = 0
  let reviewMissingMrApproverCount = 0
  const postDevWaitDaysSample = []

  for (const row of deliverableRows) {
    const stNorm = normalizeToken(row?.['Status'] ?? row?.status)
    const isRev = stNorm === 'en revision' || stNorm === 'code review'
    const isPr = stNorm === 'pr aprobado'
    const isQa = stNorm === 'listo para qa' || stNorm === 'en qa'

    if (!isRev && !isPr && !isQa) continue

    if (isRev) {
      reviewQueueCount += 1
      const mrActors = parseActorsList(
        row?.['Aprobador MR (users)'] ?? row?.['Aprobador MR']
      )
      if (mrActors.length === 0) {
        reviewMissingMrApproverCount += 1
      }
    } else if (isPr) {
      prApprovedQueueCount += 1
    } else if (isQa) {
      readyForQaQueueCount += 1
    }

    const effEnd = resolveEffectiveEndDate(row)
    if (effEnd) {
      const waitDays = calculateExactDiffInDays(effEnd, anchorCorteDate, 1)
      if (waitDays !== null && waitDays >= 0) {
        postDevWaitDaysSample.push(waitDays)
      }
    }
  }

  const totalBottleneckQueueCount =
    reviewQueueCount + prApprovedQueueCount + readyForQaQueueCount
  const avgBottleneckWaitDays =
    postDevWaitDaysSample.length > 0
      ? round(meanBy(postDevWaitDaysSample), 1)
      : 0

  // 3. Distribución Agile de Tipos de Trabajo, Bugs y Apoyo Cruzado
  const agileTypeCounts = countBy(deliverableRows, (row) => resolveAgileTaskType(row))
  const storyTasksCount = agileTypeCounts['Historia de Usuario'] || 0
  const techTasksCount = agileTypeCounts['Tarea Técnica'] || 0
  const epicDeliverablesCount = agileTypeCounts['Épica / Hito'] || 0

  const bugRows = deliverableRows.filter(
    (row) => resolveAgileTaskType(row) === 'Bug / Error'
  )
  const bugTasksCount = bugRows.length
  let resolvedBugsCount = 0
  let openBugsCount = 0
  let crossSupportBugsCount = 0
  const bugModuleCounter = {}
  const bugSolverCounter = {}

  for (const bugRow of bugRows) {
    const stNorm = normalizeToken(bugRow?.['Status'] ?? bugRow?.status)
    const isResolved =
      stNorm === 'aprobado' || stNorm === 'listo para qa' || stNorm === 'pr aprobado'
    if (isResolved) resolvedBugsCount += 1
    else openBugsCount += 1

    const solvers = parseActorsList(bugRow?.['Assignee'])
    if (solvers.length === 0) {
      bugSolverCounter['Sin responsable'] =
        (bugSolverCounter['Sin responsable'] || 0) + 1
    } else {
      for (const s of solvers) {
        bugSolverCounter[s] = (bugSolverCounter[s] || 0) + 1
      }
    }

    const parentId = String(
      bugRow?.['Parent ID'] ?? bugRow?.parentTaskId ?? ''
    )
      .trim()
      .replace(/^#+/, '')
    const parentRow = parentId ? taskMapById.get(parentId) || null : null

    if (parentRow) {
      const parentAuthors = parseActorsList(parentRow?.['Assignee']).map((a) =>
        a.toLowerCase()
      )
      if (
        solvers.length > 0 &&
        parentAuthors.length > 0 &&
        !parentAuthors.includes(solvers[0].toLowerCase())
      ) {
        crossSupportBugsCount += 1
      }
      const mod = extractModuleFromTitle(parentRow?.['Task Name'] ?? '')
      bugModuleCounter[mod] = (bugModuleCounter[mod] || 0) + 1
    } else {
      const mod = extractModuleFromTitle(bugRow?.['Task Name'] ?? '')
      bugModuleCounter[mod] = (bugModuleCounter[mod] || 0) + 1
    }
  }

  const topBugModules = orderBy(
    Object.entries(bugModuleCounter).map(([moduleName, count]) => ({
      moduleName,
      count,
    })),
    ['count'],
    ['desc']
  )

  const topBugSolvers = orderBy(
    Object.entries(bugSolverCounter).map(([name, count]) => ({
      name,
      count,
    })),
    ['count'],
    ['desc']
  )

  // 4. Campos Nuevos Personalizados (`isNewCustomColumn: true`) y Densidad de Columnas
  const catalogEntries = Object.values(effectiveCatalog).filter(
    (entry) =>
      entry &&
      entry.columnName &&
      !EXCLUDED_DOMAIN_COLUMNS.includes(entry.columnName) &&
      !isExcludedDomainColumn(entry.columnName) &&
      !SYNTHETIC_INTERNAL_KEYS.has(entry.columnName) &&
      (isWebSquad || !WEB_HOURS_COLUMNS_LOWER.has(entry.columnName.toLowerCase()))
  )

  const newCustomColumns = orderBy(
    catalogEntries.filter(
      (entry) => entry.isNewCustomColumn && (entry.fillRatePercent ?? 0) > 0
    ),
    ['fillRatePercent', 'uniqueCount'],
    ['desc', 'desc']
  )

  const denseComplementaryColumns = orderBy(
    catalogEntries.filter(
      (entry) =>
        entry.isBaseColumn &&
        !entry.isActiveBoardColumn &&
        !entry.isIdentifierOrFreeText &&
        (entry.fillRatePercent ?? 0) >= 30
    ),
    ['fillRatePercent'],
    ['desc']
  )

  const emptyGuardedColumns = Object.values(columnAvailability)
    .filter(
      (col) =>
        col.isEmptyInCsv &&
        (isWebSquad || !WEB_HOURS_COLUMNS_LOWER.has(col.columnName.toLowerCase()))
    )
    .map((col) => col.columnName)

  // 5. Cobertura de Fechas Reales (Start Date, Fecha de Fin (DES), Date Done)
  const startAvail = columnAvailability['Start Date']
  const desEndAvail = columnAvailability['Fecha de Fin (DES) (date)']
  const dateDoneStats = effectiveCatalog['Date Done']
  const dateCreatedStats = effectiveCatalog['Date Created']

  const dateDoneFillPercent = Number(dateDoneStats?.fillRatePercent ?? 0)
  const dateCoverage = {
    startDateFillPercent: Number(startAvail?.fillRatePercent ?? 0),
    desEndDateFillPercent: Number(desEndAvail?.fillRatePercent ?? 0),
    dateDoneFillPercent,
    dateCreatedFillPercent: Number(dateCreatedStats?.fillRatePercent ?? 0),
    hasStrongDeliveryDates:
      Number(startAvail?.fillRatePercent ?? 0) > 0 &&
      (Number(desEndAvail?.fillRatePercent ?? 0) > 0 || dateDoneFillPercent > 0),
  }

  // 6. Carga por Desarrollador, Sin Responsable y Aprobadores MR
  const devCounter = {}
  const mrApproverCounter = {}
  let unassignedTasksCount = 0

  for (const row of deliverableRows) {
    const actors = parseActorsList(row?.['Assignee'])
    if (actors.length === 0) {
      unassignedTasksCount += 1
    } else {
      for (const dev of actors) {
        devCounter[dev] = (devCounter[dev] || 0) + 1
      }
    }

    for (const approver of parseActorsList(
      row?.['Aprobador MR (users)'] ?? row?.['Aprobador MR']
    )) {
      mrApproverCounter[approver] = (mrApproverCounter[approver] || 0) + 1
    }
  }

  const topDevelopers = orderBy(
    Object.entries(devCounter).map(([name, count]) => ({
      name,
      count,
      sharePercent: totalRows > 0 ? round((count / totalRows) * 100, 1) : 0,
    })),
    ['count'],
    ['desc']
  )

  const topMrApprovers = orderBy(
    Object.entries(mrApproverCounter).map(([name, count]) => ({
      name,
      count,
      sharePercent: totalRows > 0 ? round((count / totalRows) * 100, 1) : 0,
    })),
    ['count'],
    ['desc']
  )

  return {
    totalRows,
    rawCsvRowCount: allSafeRows.length,
    containerEpicsExcludedCount: allSafeRows.length - deliverableRows.length,
    isWebSquad,
    averageOfficialProgressPct,
    distinctStatusCount: statusDistribution.length,
    statusDistribution,
    primaryComparePair,
    hasExplicitEnProgresoVsRevision: Boolean(enProgresoEntry && enRevisionEntry),
    hasExplicitEnCursoVsEnProgreso: Boolean(enProgresoEntry && enRevisionEntry),
    stoppedTasksCount,
    blockedCount,
    pausedCount,
    rejectedTasksCount: rejectedCount,
    approvedTasksCount: aprobadoEntry?.count || 0,
    bottleneckQueue: {
      totalInQueue: totalBottleneckQueueCount,
      inReviewCount: reviewQueueCount,
      prApprovedCount: prApprovedQueueCount,
      readyForQaCount: readyForQaQueueCount,
      reviewMissingMrApproverCount,
      avgWaitDays: avgBottleneckWaitDays,
    },
    storyTaskTypeLabel: 'Historia de Usuario',
    storyTasksCount,
    techTasksCount,
    epicDeliverablesCount,
    bugTasksCount,
    resolvedBugsCount,
    openBugsCount,
    crossSupportBugsCount,
    topBugModule: topBugModules[0] || null,
    topBugSolver: topBugSolvers[0] || null,
    unassignedTasksCount,
    columnAvailability,
    emptyGuardedColumns,
    isComplexityAvailable: !columnAvailability['Complejidad (drop down)']?.isEmptyInCsv,
    isMrApproverAvailable: !columnAvailability['Aprobador MR (users)']?.isEmptyInCsv,
    isTagsAvailable: !columnAvailability.tags?.isEmptyInCsv,
    isWebHoursAvailable:
      isWebSquad &&
      (!columnAvailability['Time Logged']?.isEmptyInCsv ||
        !columnAvailability['Time Logged Rolled Up']?.isEmptyInCsv),
    newCustomColumns,
    denseComplementaryColumns,
    dateCoverage,
    topConcentratedDeveloper: topDevelopers[0] || null,
    topConcentratedMrApprover: topMrApprovers[0] || null,
    activeDevelopersCount: topDevelopers.length,
    activeMrApproversCount: topMrApprovers.length,
  }
}

/**
 * Construye de forma inmutable y validada una receta lista para 1 clic en el
 * Constructor Dinámico (`recipe`) y su variante lista para fijar en el Sprint /
 * Portafolio (`pinnedRecipe`).
 *
 * @param {Object} rawSpec - Especificación declarativa de la receta recomendada
 * @returns {{ recipe: Object, pinnedRecipe: Object }} Par de recetas inmutables
 */
function buildActionableRecipePair(rawSpec) {
  const baseValidated = createCustomMetricRecipe({
    id: rawSpec.id,
    name: rawSpec.name,
    description: rawSpec.description || '',
    dimensionField: rawSpec.dimensionField,
    secondaryDimensionField: rawSpec.secondaryDimensionField || '',
    aggregationType: rawSpec.aggregationType || AGGREGATION_TYPES.COUNT,
    metricTargetField: rawSpec.metricTargetField || '',
    endDateField: rawSpec.endDateField || '',
    compareValues: rawSpec.compareValues || [],
    filterCriteria: rawSpec.filterCriteria || [],
    preferredChartType: rawSpec.preferredChartType || CHART_TYPES.BAR,
    unitType: rawSpec.unitType,
    isPinnedGlobal: Boolean(rawSpec.isPinnedGlobal),
  })

  const recipe = Object.freeze({
    ...baseValidated,
    startDateField: rawSpec.startDateField || '',
    compareField: rawSpec.compareField || '',
  })

  const pinnedRecipe = Object.freeze({
    ...recipe,
    isPinnedGlobal: true,
  })

  return { recipe, pinnedRecipe }
}

/**
 * ============================================================================
 * 2. Generador Conversacional Basado en Datos (`generateDataDrivenRecommendation`)
 * ============================================================================
 * Redacta una respuesta clara y ejecutiva como Analista Ágil inspeccionando los
 * hallazgos reales del CSV activo (`columnAvailability`, concentración de estados,
 * cuellos de botella en revisión/QA, bugs con apoyo cruzado y Campos Nuevos) y
 * retorna `suggestedRecipes` accionables con 1 clic.
 *
 * @param {string} [queryText=''] - Consulta escrita o chip pulsado por el usuario
 * @param {Object} [schemaCatalog={}] - Catálogo de columnas perfilado del CSV
 * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint activo
 * @param {Object} [options={}] - Contexto opcional (`columnAvailability`, `isWebSquad`, `squadName`)
 * @returns {{
 *   intent: string,
 *   message: string,
 *   highlights: Array<string>,
 *   diagnostics: Object,
 *   columnAvailability: Object,
 *   suggestedRecipes: Array<Object>,
 *   quickFollowUpPrompts: Array<string>
 * }}
 */
export function generateDataDrivenRecommendation(
  queryText = '',
  schemaCatalog = {},
  prunedRows = [],
  options = {}
) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []

  if (safeRows.length === 0) {
    const emptyDiag = analyzeSprintDataDiagnostics(schemaCatalog, [], options)
    return {
      intent: ADVISOR_INTENTS.GENERAL,
      message:
        'Aún no hay tareas cargadas en el Sprint activo. Sube un corte CSV de ClickUp (en formato Solo Visibles o Todas las Columnas) para auditar su densidad de campos, cuellos de botella en Revisión/QA, distribución de bugs y proponerte métricas listas con 1 clic.',
      highlights: [],
      diagnostics: emptyDiag,
      columnAvailability: emptyDiag.columnAvailability,
      suggestedRecipes: [],
      quickFollowUpPrompts: [...DEFAULT_ADVISOR_QUICK_PROMPTS],
    }
  }

  const intent = detectAdvisorQueryIntent(queryText)
  const diag = analyzeSprintDataDiagnostics(schemaCatalog, safeRows, options)

  const [stateA, stateB] = diag.primaryComparePair
  const statusPreviewList = diag.statusDistribution
    .slice(0, 4)
    .map((s) => `${s.status} (${s.count})`)
    .join(', ')

  const allCandidates = []

  // --------------------------------------------------------------------------
  // A. Concentración de Estados y Flujo WIP (ej. En Progreso vs En Revisión)
  // --------------------------------------------------------------------------
  const wipFilterCriteria =
    diag.storyTasksCount > 0
      ? [
          {
            field: 'Task Type',
            operator: FILTER_OPERATORS.EQUALS,
            value: 'Historia de Usuario',
          },
        ]
      : []

  const wipPair = buildActionableRecipePair({
    id: 'recipe-advisor-wip-status',
    name: `WIP Activo: ${stateA} vs ${stateB}`,
    description: `Comparativa directa entre '${stateA}' y '${stateB}' sin duplicar co-asignados.`,
    dimensionField: 'Status',
    aggregationType: AGGREGATION_TYPES.COUNT,
    unitType: UNIT_TYPES.COUNT,
    filterCriteria: wipFilterCriteria,
    compareValues: [stateA, stateB],
    preferredChartType: CHART_TYPES.BAR,
    isPinnedGlobal: false,
  })

  allCandidates.push({
    id: 'rec-wip-status-comparison',
    category: 'STATUS_FLOW',
    badgeLabel: 'Flujo WIP y Estados',
    title: `Comparar ${stateA} vs. ${stateB}${
      diag.storyTasksCount > 0 ? ' en Historias de Usuario' : ''
    }`,
    rationale: `El Sprint registra **${diag.averageOfficialProgressPct}%** de avance oficial sobre ${diag.totalRows} entregables (${statusPreviewList}). Contrastar \`${stateA}\` frente a \`${stateB}\` revela al instante si el trabajo fluye o se represa antes de QA.`,
    actionLabel: 'Cargar en constructor',
    pinActionLabel: 'Fijar en el Sprint',
    canLoadInBuilder: true,
    canPinDirectly: true,
    recipe: wipPair.recipe,
    pinnedRecipe: wipPair.pinnedRecipe,
  })

  // --------------------------------------------------------------------------
  // B. Cuellos de Botella en Revisión / PR Aprobado / Listo para QA y Tiempos
  // --------------------------------------------------------------------------
  const bestEndDateCol =
    diag.dateCoverage.desEndDateFillPercent > 0 || diag.dateCoverage.dateDoneFillPercent === 0
      ? 'Fecha de Fin (DES) (date)'
      : 'Date Done'

  if (diag.bottleneckQueue.totalInQueue > 0) {
    const bottleneckCrossField = diag.isMrApproverAvailable
      ? 'Aprobador MR (users)'
      : 'Assignee'

    const bottleneckPair = buildActionableRecipePair({
      id: 'recipe-advisor-review-qa-bottleneck',
      name: `Cola Post-DEV (Revisión / PR / QA) por ${
        diag.isMrApproverAvailable ? 'Aprobador MR' : 'Responsable'
      }`,
      description:
        'Concentración de tareas detenidas en En Revisión (50%), PR Aprobado (70%) y Listo para QA (90%).',
      dimensionField: bottleneckCrossField,
      secondaryDimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.COUNT,
      unitType: UNIT_TYPES.COUNT,
      compareValues: ['En Revisión', 'PR Aprobado', 'Listo para QA'],
      compareField: 'Status',
      filterCriteria: [
        {
          field: 'Status',
          operator: FILTER_OPERATORS.IN,
          value: ['En Revisión', 'PR Aprobado', 'Listo para QA'],
        },
      ],
      preferredChartType: CHART_TYPES.BAR,
      isPinnedGlobal: false,
    })

    const mrNote = diag.isMrApproverAvailable
      ? diag.bottleneckQueue.reviewMissingMrApproverCount > 0
        ? ` (${diag.bottleneckQueue.reviewMissingMrApproverCount} en Revisión sin Aprobador MR asignado)`
        : ''
      : ' (`Aprobador MR` viene sin datos en este CSV, por lo que agrupamos por `Assignee`)'

    allCandidates.push({
      id: 'rec-postdev-bottleneck-queue',
      category: 'DEVELOPERS_AND_BOTTLENECKS',
      badgeLabel: 'Cuello de Botella Rev / QA',
      title: `Cola en Revisión, PR Aprobado y QA (${diag.bottleneckQueue.totalInQueue} tareas)`,
      rationale: `Hay **${diag.bottleneckQueue.totalInQueue} entregas** esperando salida final (${diag.bottleneckQueue.inReviewCount} en Revisión, ${diag.bottleneckQueue.prApprovedCount} en PR Aprobado al 70% y ${diag.bottleneckQueue.readyForQaCount} Listas para QA al 90%)${mrNote}.`,
      actionLabel: 'Auditar cola en constructor',
      pinActionLabel: 'Fijar en el Sprint',
      canLoadInBuilder: true,
      canPinDirectly: true,
      recipe: bottleneckPair.recipe,
      pinnedRecipe: bottleneckPair.pinnedRecipe,
    })
  }

  // Velocidad / Ciclo en días respetando candado de Complejidad
  const speedDimension = diag.isComplexityAvailable
    ? 'Complejidad (drop down)'
    : 'Priority'

  const speedPair = buildActionableRecipePair({
    id: 'recipe-advisor-speed-days',
    name: `Días Promedio de Construcción por ${
      diag.isComplexityAvailable ? 'Complejidad' : 'Prioridad'
    }`,
    description: `Promedio de días entre Start Date y ${bestEndDateCol} (excluyendo Due Date).`,
    dimensionField: speedDimension,
    aggregationType: AGGREGATION_TYPES.AVERAGE,
    metricTargetField: '__leadTimeDays',
    startDateField: 'Start Date',
    endDateField: bestEndDateCol,
    unitType: UNIT_TYPES.DAYS,
    preferredChartType: CHART_TYPES.AREA,
    isPinnedGlobal: false,
  })

  allCandidates.push({
    id: 'rec-delivery-speed-dates',
    category: 'TIME_AND_DATES',
    badgeLabel: 'Tiempos de Entrega (Días)',
    title: `Ciclo de construcción (\`Start Date\` → \`${bestEndDateCol}\`) por ${
      diag.isComplexityAvailable ? 'Complejidad' : 'Prioridad'
    }`,
    rationale: diag.dateCoverage.hasStrongDeliveryDates
      ? `Cuentas con cobertura temporal en \`Start Date\` (${diag.dateCoverage.startDateFillPercent}%) y \`${bestEndDateCol}\` (${
          bestEndDateCol === 'Date Done'
            ? diag.dateCoverage.dateDoneFillPercent
            : diag.dateCoverage.desEndDateFillPercent
        }%). ${
          diag.isComplexityAvailable
            ? 'Agrupar por `Complejidad` valida si las tareas Altas consumen proporcionalmente más días.'
            : 'Como `Complejidad` viene sin estimar en este CSV, agrupamos por `Priority` para evitar una cubeta única vacía.'
        }`
      : `Configura la curva de área entre \`Start Date\` y \`${bestEndDateCol}\` para medir los días reales de construcción sin usar \`Due Date\`.`,
    actionLabel: 'Medir días en constructor',
    pinActionLabel: 'Fijar en el Sprint',
    canLoadInBuilder: true,
    canPinDirectly: true,
    recipe: speedPair.recipe,
    pinnedRecipe: speedPair.pinnedRecipe,
  })

  // --------------------------------------------------------------------------
  // C. Horas Invertidas (EXCLUSIVO cuando `isWebSquad === true` y existen datos)
  // --------------------------------------------------------------------------
  if (diag.isWebHoursAvailable) {
    const webHoursPair = buildActionableRecipePair({
      id: 'recipe-advisor-web-hours',
      name: 'Horas Invertidas por Desarrollador (App Web)',
      description:
        'Suma consolidada de Time Logged en horas activas por responsable en el Squad App Web.',
      dimensionField: 'Assignee',
      aggregationType: AGGREGATION_TYPES.SUM,
      metricTargetField: 'Time Logged',
      unitType: UNIT_TYPES.HOURS,
      preferredChartType: CHART_TYPES.BAR,
      isPinnedGlobal: false,
    })

    allCandidates.push({
      id: 'rec-web-hours-rhythm',
      category: 'TIME_AND_DATES',
      badgeLabel: 'Exclusivo App Web · Horas',
      title: 'Distribución de Horas Invertidas (`Time Logged`) por Desarrollador',
      rationale:
        'Al estar en `App Web` con registros activos en `Time Logged`, puedes auditar cuántas horas efectivas invierte cada responsable sin duplicar acumulados entre épicas padre y subtareas.',
      actionLabel: 'Cargar horas en constructor',
      pinActionLabel: 'Fijar en el Sprint',
      canLoadInBuilder: true,
      canPinDirectly: true,
      recipe: webHoursPair.recipe,
      pinnedRecipe: webHoursPair.pinnedRecipe,
    })
  }

  // --------------------------------------------------------------------------
  // D. Distribución de Bugs, Calidad y Apoyo Cruzado
  // --------------------------------------------------------------------------
  if (diag.bugTasksCount > 0 || diag.stoppedTasksCount > 0) {
    const isBugFocused = diag.bugTasksCount > 0
    const bugPair = buildActionableRecipePair({
      id: 'recipe-advisor-bugs-resolution',
      name: isBugFocused
        ? 'Carga y Estado de Bugs por Desarrollador'
        : 'Tareas Frenadas (Bloqueadas / Pausadas / Rechazadas) por Responsable',
      description: isBugFocused
        ? 'Distribución de Bug / Error por desarrollador que lo resuelve y su estado actual.'
        : ' Concentración de impedimentos activos por responsable.',
      dimensionField: 'Assignee',
      secondaryDimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.COUNT,
      unitType: UNIT_TYPES.COUNT,
      filterCriteria: isBugFocused
        ? [{ field: 'Task Type', operator: FILTER_OPERATORS.EQUALS, value: 'Bug / Error' }]
        : [
            {
              field: 'Status',
              operator: FILTER_OPERATORS.IN,
              value: ['Bloqueado', 'Pausado', 'Rechazado'],
            },
          ],
      preferredChartType: isBugFocused ? CHART_TYPES.DOUGHNUT : CHART_TYPES.BAR,
      isPinnedGlobal: false,
    })

    const crossNote =
      diag.crossSupportBugsCount > 0
        ? ` Incluye **${diag.crossSupportBugsCount} caso(s) de Apoyo cruzado** donde el bug lo resuelve un dev distinto al autor de la historia padre.`
        : ''
    const moduleNote = diag.topBugModule
      ? ` Módulo con mayor incidencia: \`${diag.topBugModule.moduleName}\` (${diag.topBugModule.count}).`
      : ''

    allCandidates.push({
      id: 'rec-bugs-and-impediments',
      category: 'BUGS_AND_QUALITY',
      badgeLabel: isBugFocused ? 'Bugs y Apoyo Cruzado' : 'Impedimentos y Frenos',
      title: isBugFocused
        ? `Trazabilidad de Bugs (${diag.openBugsCount} abiertos / ${diag.resolvedBugsCount} en recta final)`
        : `Focos de Impedimento (${diag.stoppedTasksCount} tareas detenidas)`,
      rationale: isBugFocused
        ? `Se reportan **${diag.bugTasksCount} Bug / Error** en el CSV.${crossNote}${moduleNote} Agruparlos por \`Assignee × Status\` muestra quién absorbe la carga correctiva.`
        : `Detecté **${diag.stoppedTasksCount} tareas frenadas** (${diag.blockedCount} bloqueadas, ${diag.pausedCount} pausadas, ${diag.rejectedTasksCount} rechazadas). Cruzarlas por \`Assignee\` permite destrabarlas hoy mismo.`,
      actionLabel: isBugFocused ? 'Ver distribución de Bugs' : 'Ver tareas frenadas',
      pinActionLabel: 'Fijar en el Sprint',
      canLoadInBuilder: true,
      canPinDirectly: true,
      recipe: bugPair.recipe,
      pinnedRecipe: bugPair.pinnedRecipe,
    })
  }

  // --------------------------------------------------------------------------
  // E. Ritmo y Carga por Desarrollador (con candado inteligente de Complejidad)
  // --------------------------------------------------------------------------
  const devWorkloadPair = buildActionableRecipePair({
    id: 'recipe-advisor-dev-rhythm',
    name: diag.isComplexityAvailable
      ? 'Carga Ponderada por Desarrollador y Estado'
      : 'Avance Oficial (%) por Desarrollador',
    description: diag.isComplexityAvailable
      ? 'Suma de pesos de complejidad por Assignee desglosado por Status.'
      : 'Promedio de avance oficial (PR Aprobado = 70%) por desarrollador.',
    dimensionField: 'Assignee',
    secondaryDimensionField: diag.isComplexityAvailable ? 'Status' : '',
    aggregationType: diag.isComplexityAvailable
      ? AGGREGATION_TYPES.SUM
      : AGGREGATION_TYPES.AVERAGE,
    metricTargetField: diag.isComplexityAvailable
      ? 'Complejidad (drop down)'
      : '__statusProgress',
    unitType: diag.isComplexityAvailable ? UNIT_TYPES.COUNT : UNIT_TYPES.PERCENTAGE,
    preferredChartType: CHART_TYPES.BAR,
    isPinnedGlobal: false,
  })

  const devHighlightText = diag.topConcentratedDeveloper
    ? `La mayor carga recae en **${diag.topConcentratedDeveloper.name}** (${diag.topConcentratedDeveloper.count} tareas, ${diag.topConcentratedDeveloper.sharePercent}% del Sprint)${
        diag.unassignedTasksCount > 0
          ? `, además de **${diag.unassignedTasksCount} tarea(s) Sin responsable**`
          : ''
      }.`
    : 'Analiza el ritmo de avance real entre los integrantes del equipo.'

  allCandidates.push({
    id: 'rec-developer-rhythm-load',
    category: 'DEVELOPERS_AND_BOTTLENECKS',
    badgeLabel: 'Ritmo por Persona',
    title: diag.isComplexityAvailable
      ? 'Esfuerzo Ponderado por Desarrollador (`Assignee × Status`)'
      : 'Porcentaje de Avance Oficial por Desarrollador (`PR Aprobado = 70%`)',
    rationale: `${devHighlightText} ${
      diag.isComplexityAvailable
        ? 'Pondera por `Complejidad (drop down)` para equilibrar asignaciones pesadas.'
        : 'Calcula el avance medio por persona respetando la escala oficial (`PR Aprobado = 70%`, nunca `100%`).'
    }`,
    actionLabel: 'Analizar equipo en constructor',
    pinActionLabel: 'Fijar en el Sprint',
    canLoadInBuilder: true,
    canPinDirectly: true,
    recipe: devWorkloadPair.recipe,
    pinnedRecipe: devWorkloadPair.pinnedRecipe,
  })

  // --------------------------------------------------------------------------
  // F. Columnas Personalizadas Nuevas (`isNewCustomColumn: true`)
  // --------------------------------------------------------------------------
  for (const customCol of diag.newCustomColumns.slice(0, 2)) {
    const isNumericCustom = customCol.analyticalType === 'NUMERIC'
    const slug = customCol.columnName.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const customPair = buildActionableRecipePair({
      id: `recipe-advisor-custom-${slug}`,
      name: isNumericCustom
        ? `${customCol.columnName} por Desarrollador`
        : `${customCol.columnName} vs Estado`,
      description: `Cruce dinámico sobre la columna nueva '${customCol.columnName}' detectada en el CSV (${customCol.fillRatePercent}% poblada).`,
      dimensionField: isNumericCustom ? 'Assignee' : customCol.columnName,
      secondaryDimensionField: isNumericCustom ? '' : 'Status',
      aggregationType: isNumericCustom
        ? AGGREGATION_TYPES.SUM
        : AGGREGATION_TYPES.COUNT,
      metricTargetField: isNumericCustom ? customCol.columnName : '',
      unitType: UNIT_TYPES.COUNT,
      preferredChartType: isNumericCustom ? CHART_TYPES.BAR : CHART_TYPES.DOUGHNUT,
      isPinnedGlobal: false,
    })

    allCandidates.push({
      id: `rec-new-custom-${slug}`,
      category: 'NEW_CUSTOM_FIELDS',
      badgeLabel: 'Campo Nuevo Detectado',
      title: isNumericCustom
        ? `Sumar "${customCol.columnName}" por Responsable`
        : `Cruzar "${customCol.columnName}" contra Status`,
      rationale: `Detecté la columna personalizada \`${customCol.columnName}\` con **${customCol.fillRatePercent}%** de densidad (${customCol.uniqueCount} valores únicos). Puedes incorporarla con 1 clic sin configuración adicional.`,
      actionLabel: `Cargar ${customCol.columnName}`,
      pinActionLabel: 'Fijar en el Sprint',
      canLoadInBuilder: true,
      canPinDirectly: true,
      recipe: customPair.recipe,
      pinnedRecipe: customPair.pinnedRecipe,
    })
  }

  // Priorización heurística según la intención de la pregunta del usuario
  const priorityMapByIntent = {
    [ADVISOR_INTENTS.GENERAL]: [
      'STATUS_FLOW',
      'DEVELOPERS_AND_BOTTLENECKS',
      'BUGS_AND_QUALITY',
      'NEW_CUSTOM_FIELDS',
      'TIME_AND_DATES',
    ],
    [ADVISOR_INTENTS.STATUS_FLOW]: [
      'STATUS_FLOW',
      'DEVELOPERS_AND_BOTTLENECKS',
      'BUGS_AND_QUALITY',
      'TIME_AND_DATES',
      'NEW_CUSTOM_FIELDS',
    ],
    [ADVISOR_INTENTS.DATES_AND_SPEED]: [
      'TIME_AND_DATES',
      'DEVELOPERS_AND_BOTTLENECKS',
      'STATUS_FLOW',
      'BUGS_AND_QUALITY',
      'NEW_CUSTOM_FIELDS',
    ],
    [ADVISOR_INTENTS.DEVELOPERS_AND_BOTTLENECKS]: [
      'DEVELOPERS_AND_BOTTLENECKS',
      'STATUS_FLOW',
      'BUGS_AND_QUALITY',
      'TIME_AND_DATES',
      'NEW_CUSTOM_FIELDS',
    ],
    [ADVISOR_INTENTS.BUGS_AND_QUALITY]: [
      'BUGS_AND_QUALITY',
      'DEVELOPERS_AND_BOTTLENECKS',
      'STATUS_FLOW',
      'TIME_AND_DATES',
      'NEW_CUSTOM_FIELDS',
    ],
    [ADVISOR_INTENTS.NEW_CUSTOM_FIELDS]: [
      'NEW_CUSTOM_FIELDS',
      'STATUS_FLOW',
      'DEVELOPERS_AND_BOTTLENECKS',
      'BUGS_AND_QUALITY',
      'TIME_AND_DATES',
    ],
  }

  const priorityOrder =
    priorityMapByIntent[intent] || priorityMapByIntent[ADVISOR_INTENTS.GENERAL]

  const suggestedRecipes = [...allCandidates].sort((a, b) => {
    const idxA = priorityOrder.indexOf(a.category)
    const idxB = priorityOrder.indexOf(b.category)
    return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB)
  })

  // Construir viñetas ejecutivas de hallazgos reales del CSV
  const highlights = [
    `Avance oficial ponderado: ${diag.averageOfficialProgressPct}% sobre ${diag.totalRows} entregables (${statusPreviewList}).`,
  ]

  if (diag.bottleneckQueue.totalInQueue > 0) {
    highlights.push(
      `Cola post-desarrollo activa: ${diag.bottleneckQueue.totalInQueue} tareas entre En Revisión (${diag.bottleneckQueue.inReviewCount}), PR Aprobado (${diag.bottleneckQueue.prApprovedCount}) y Listo para QA (${diag.bottleneckQueue.readyForQaCount})${
        diag.bottleneckQueue.avgWaitDays > 0
          ? ` con espera media de ${diag.bottleneckQueue.avgWaitDays} días`
          : ''
      }.`
    )
  }

  if (diag.bugTasksCount > 0) {
    highlights.push(
      `Calidad / Bugs: ${diag.bugTasksCount} reportados (${diag.openBugsCount} abiertos, ${diag.resolvedBugsCount} en recta final${
        diag.crossSupportBugsCount > 0
          ? `, ${diag.crossSupportBugsCount} con Apoyo cruzado`
          : ''
      }).`
    )
  }

  if (diag.topConcentratedDeveloper) {
    highlights.push(
      `Concentración de carga: \`${diag.topConcentratedDeveloper.name}\` lidera con ${diag.topConcentratedDeveloper.count} tareas (${diag.topConcentratedDeveloper.sharePercent}%)${
        diag.unassignedTasksCount > 0
          ? ` · ${diag.unassignedTasksCount} tarea(s) Sin responsable`
          : ''
      }.`
    )
  }

  if (diag.newCustomColumns.length > 0) {
    const names = diag.newCustomColumns.map((c) => `\`${c.columnName}\``).join(', ')
    highlights.push(
      `Campos Nuevos detectados (${diag.newCustomColumns.length}): ${names}.`
    )
  } else if (diag.emptyGuardedColumns.length > 0) {
    const emptyPreview = diag.emptyGuardedColumns
      .slice(0, 3)
      .map((col) => `\`${col}\``)
      .join(', ')
    highlights.push(
      `Candado de disponibilidad activo (\`SIN_DATOS_CSV\`): ${emptyPreview} sin valores poblados en este corte.`
    )
  }

  // Redacción conversacional como Analista Ágil Senior
  let leadParagraph = ''
  if (intent === ADVISOR_INTENTS.NEW_CUSTOM_FIELDS) {
    leadParagraph =
      diag.newCustomColumns.length > 0
        ? `Inspeccioné el esquema del CSV y detecté ${
            diag.newCustomColumns.length === 1
              ? `la columna nueva \`${diag.newCustomColumns[0].columnName}\` (${diag.newCustomColumns[0].fillRatePercent}% de densidad)`
              : `las columnas nuevas ${diag.newCustomColumns
                  .map((c) => `\`${c.columnName}\` (${c.fillRatePercent}%)`)
                  .join(', ')}`
          }. Ya dejé listos sus cruces contra \`Status\` y \`Assignee\` para explorarlos con 1 clic.`
        : `Este CSV utiliza las columnas estándar de ClickUp sin campos personalizados inéditos. Aun así, tienes alta densidad en ${
            diag.denseComplementaryColumns
              .slice(0, 2)
              .map((c) => `\`${c.columnName}\` (${c.fillRatePercent}%)`)
              .join(' y ') || '`Status` y `Assignee`'
          } para construir cruces multidimensionales.`
  } else if (intent === ADVISOR_INTENTS.BUGS_AND_QUALITY) {
    leadParagraph =
      diag.bugTasksCount > 0
        ? `Audité la calidad del Sprint: existen **${diag.bugTasksCount} Bug / Error** (${diag.openBugsCount} abiertos y ${diag.resolvedBugsCount} en recta final)${
            diag.crossSupportBugsCount > 0
              ? `, destacando **${diag.crossSupportBugsCount} en Apoyo cruzado**`
              : ''
          }${
            diag.topBugModule
              ? ` concentrados principalmente en el módulo \`${diag.topBugModule.moduleName}\``
              : ''
          }.`
        : `¡Buena señal! No se registran tickets de tipo \`Bug / Error\` en los ${diag.totalRows} entregables del CSV${
            diag.stoppedTasksCount > 0
              ? `, aunque conviene vigilar las **${diag.stoppedTasksCount} tareas detenidas** en pausa/bloqueo/rechazo`
              : ''
          }.`
  } else if (intent === ADVISOR_INTENTS.DATES_AND_SPEED) {
    leadParagraph = diag.dateCoverage.hasStrongDeliveryDates
      ? `Analicé las fechas reales del CSV (excluyendo \`Due Date\`): tienes **${diag.dateCoverage.startDateFillPercent}%** de cobertura en \`Start Date\` y datos activos en \`${bestEndDateCol}\`${
          diag.isWebHoursAvailable
            ? ', además de registro horario habilitado en `Time Logged` para `App Web`'
            : ''
        }.`
      : `Revisé la densidad temporal de los ${diag.totalRows} entregables. Te dejo lista la curva de días de construcción entre \`Start Date\` y \`${bestEndDateCol}\` respetando la política de fechas del dominio.`
  } else if (intent === ADVISOR_INTENTS.DEVELOPERS_AND_BOTTLENECKS) {
    leadParagraph = `Revisé la carga operativa y los cuellos de botella: ${devHighlightText} En post-desarrollo hay **${diag.bottleneckQueue.totalInQueue} tareas** esperando cierre entre Revisión, PR Aprobado (70%) y Listo para QA (90%).`
  } else if (intent === ADVISOR_INTENTS.STATUS_FLOW) {
    leadParagraph = `El flujo actual promedia **${diag.averageOfficialProgressPct}%** de avance oficial repartido en ${diag.distinctStatusCount} estados (${statusPreviewList}). Te sugiero contrastar \`${stateA}\` vs. \`${stateB}\` y monitorear la cola hacia QA.`
  } else {
    const bottleneckSnippet =
      diag.bottleneckQueue.totalInQueue > 0
        ? ` Veo **${diag.bottleneckQueue.totalInQueue} entregas** en tramo de Revisión/PR/QA`
        : ''
    const bugSnippet =
      diag.bugTasksCount > 0
        ? ` y **${diag.bugTasksCount} bugs** (${diag.openBugsCount} abiertos)`
        : ''
    leadParagraph = `Como tu analista ágil, audité los **${diag.totalRows} entregables** del CSV activo (**${diag.averageOfficialProgressPct}%** de avance oficial).${bottleneckSnippet}${bugSnippet}. Te preparé las mejores métricas basadas en las columnas con datos reales disponibles:`
  }

  const message = `${leadParagraph}\n\nElige cualquiera de estas recetas accionables con 1 clic para cargarla en el constructor o fijarla directamente en el Sprint:`

  return {
    intent,
    message,
    highlights,
    diagnostics: diag,
    columnAvailability: diag.columnAvailability,
    suggestedRecipes,
    quickFollowUpPrompts: [...DEFAULT_ADVISOR_QUICK_PROMPTS],
  }
}

/**
 * ============================================================================
 * 3. Interfaz Asíncrona Unificada Pre-IA Fase 1 / LLM Fase 2 (`askAdvisor`)
 * ============================================================================
 * Punto de entrada asíncrono desacoplado para que los Stores y Componentes del
 * Chat consulten recomendaciones sin acoplarse al motor subyacente:
 *   - **Fase 1 (Actual)**: Ejecuta instantáneamente el análisis heurístico local
 *     (`generateDataDrivenRecommendation`) sobre `prunedRows`, `schemaCatalog` y
 *     `columnAvailability`.
 *   - **Fase 2 (Preparado para LLM)**: Si `sprintContext.externalAiProvider` está
 *     definido, le transfiere el diagnóstico sanitario y las recetas base para
 *     enriquecer la respuesta conversacional sin modificar ni una sola línea de la UI.
 *
 * @param {string} [queryText=''] - Consulta en lenguaje natural del usuario
 * @param {Object} [sprintContext={}] - Contexto integral del Sprint activo
 * @param {Object} [sprintContext.schemaCatalog] - Catálogo dinámico de columnas
 * @param {Object} [sprintContext.columnAvailability] - Disponibilidad por columna (`SIN_DATOS_CSV` / `DISPONIBLE`)
 * @param {Array<Object>} [sprintContext.prunedRows] - Filas sanitizadas del Sprint
 * @param {string} [sprintContext.sprintName] - Nombre del Sprint activo
 * @param {string} [sprintContext.squadId] - Identificador del Squad/Portafolio
 * @param {string} [sprintContext.squadName] - Nombre del Squad/Portafolio (`'App Web'`, `'Backend'`, etc.)
 * @param {boolean} [sprintContext.isWebSquad] - Indicador explícito de Squad `'App Web'`
 * @param {Function} [sprintContext.externalAiProvider] - Adaptador asíncrono opcional hacia LLM en Fase 2
 * @returns {Promise<Object>} Respuesta conversacional con `suggestedRecipes` accionables con 1 clic
 */
export async function askAdvisor(queryText = '', sprintContext = {}) {
  const safeContext =
    sprintContext && typeof sprintContext === 'object' ? sprintContext : {}
  const schemaCatalog = safeContext.schemaCatalog || {}
  const prunedRows = Array.isArray(safeContext.prunedRows)
    ? safeContext.prunedRows
    : Array.isArray(safeContext.rows)
      ? safeContext.rows
      : []

  const isWebSquad =
    typeof safeContext.isWebSquad === 'boolean'
      ? safeContext.isWebSquad
      : isAppWebSquad(safeContext)

  const localResponse = generateDataDrivenRecommendation(
    queryText,
    schemaCatalog,
    prunedRows,
    {
      columnAvailability: safeContext.columnAvailability,
      isWebSquad,
      squadId: safeContext.squadId,
      squadName: safeContext.squadName,
      productId: safeContext.productId,
      sprintName: safeContext.sprintName,
    }
  )

  // Conector limpio para LLM en Fase 2 sin alterar el contrato de retorno hacia Vue
  if (typeof safeContext.externalAiProvider === 'function') {
    const aiPayload = {
      userPrompt: queryText,
      queryText,
      sprintName: safeContext.sprintName || '',
      isWebSquad,
      columnAvailability: localResponse.columnAvailability,
      diagnostics: localResponse.diagnostics,
      baselineSuggestedRecipes: localResponse.suggestedRecipes,
    }

    const externalResult = await safeContext.externalAiProvider(aiPayload)
    if (externalResult && typeof externalResult === 'object') {
      return {
        ...localResponse,
        ...externalResult,
        suggestedRecipes: Array.isArray(externalResult.suggestedRecipes)
          ? externalResult.suggestedRecipes
          : localResponse.suggestedRecipes,
        engineMode: 'PHASE_2_EXTERNAL_AI',
        sprintName: safeContext.sprintName || '',
        respondedAt: new Date().toISOString(),
      }
    }
  }

  return {
    ...localResponse,
    engineMode: 'PHASE_1_LOCAL_DATA_DRIVEN',
    sprintName: safeContext.sprintName || '',
    respondedAt: new Date().toISOString(),
  }
}

/**
 * Fachada inmutable del Motor Heurístico de Recomendación de Métricas EPIC.
 */
export const LocalMetricRecommendationEngine = Object.freeze({
  ADVISOR_INTENTS,
  DEFAULT_ADVISOR_QUICK_PROMPTS,
  resolveAdvisorColumnAvailability,
  detectAdvisorQueryIntent,
  analyzeSprintDataDiagnostics,
  generateDataDrivenRecommendation,
  askAdvisor,
})

export default LocalMetricRecommendationEngine
