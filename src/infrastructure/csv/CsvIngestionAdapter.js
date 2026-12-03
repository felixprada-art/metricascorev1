/**
 * ============================================================================
 * Adaptador de Infraestructura: CsvIngestionAdapter.js
 * Capa: Infrastructure / CSV
 * Descripción:
 *   Motor homologado de ingesta tipada con `PapaParse`, poda administrativa de
 *   `'Due Date'`, clasificación de formato dual (`'TODAS_LAS_COLUMNAS'` vs
 *   `'SOLO_VISIBLES'`), normalización de estado y Nomenclatura Agile Estándar,
 *   desagregación no duplicante de co-asignados (`primaryAssignee`, `coAssigneesCount`,
 *   `allAssignees`), resolución jerárquica Padre/Hija (`hasSubtasksInCsv`, módulo
 *   inferido), consolidación horaria exclusiva de `'App Web'` sin pérdida ni doble
 *   conteo, detección de Incongruencias (`incongruentTasks`) y conciliación semanal
 *   NO destructiva "Viernes a Viernes" indexada por `'Task ID'`.
 *
 *   Reglas de Negocio Garantizadas:
 *   1. Exclusión estricta de `'Due Date'` (`EXCLUDED_DOMAIN_COLUMNS`).
 *   2. Normalización de `'Status'` (`lowercase` + `trim`) y resolución de
 *      `'Task Type'` mediante `resolveAgileTaskType(rawType, taskName)`.
 *   3. Capitalización de nombres en `'Assignee'` separando co-asignados con badge
 *      `+N` (`coAssigneesCount`) o `'Sin responsable'` si viene `[]`/vacío, jamás
 *      duplicando la fila en el conteo global del Sprint (`1 fila CSV = 1 tarea`).
 *   4. Enlace directo homologado: `https://app.clickup.com/t/${taskId}`.
 *   5. En `'App Web'`, procesa `'Time Logged'` y `'Time Logged Rolled Up'` evitando
 *      doble conteo entre padres e hijas: si una Épica/Padre registra `31h 34m` y
 *      sus subtareas tienen `0h`, preserva las `31h 34m` íntegras como horas activas
 *      del responsable sin deshabilitarlas. Fuera de `'App Web'`, bloquea las horas.
 *   6. Conciliación Viernes a Viernes NO destructiva (`reconcileAndMergeWeeklyCsvRows`):
 *      actualiza únicamente las columnas presentes en `newHeaders`, preservando
 *      intactos `tags`, `Parent ID`, `Date Created` y metadatos previos cuando un
 *      viernes posterior se sube un corte `SOLO_VISIBLES`.
 * ============================================================================
 */

import Papa from 'papaparse'
import { omit } from 'lodash-es'
import {
  CLICKUP_EXPORT_VARIANTS,
  CSV_CORRUPTION_CODES,
  EXCLUDED_DOMAIN_COLUMNS,
  DUE_DATE_HEADER_ALIASES,
  stripClickUpHeaderTypeSuffix,
  EXTENDED_CANONICAL_COLUMNS,
  FIELD_UI_GROUPS,
  WEB_EXCLUSIVE_TIME_COLUMNS,
  extractSprintNameAndRange,
  extractSprintNameFromClickUpRows,
  isAppWebSquad,
  isBugQualityDateColumnHeader,
  isEpicMilestoneTask,
  isRequirementDateColumnHeader,
  isRequirementEndDateHeader,
  isRequirementStartDateHeader,
  resolveAgileTaskType,
  validateCsvIntegrity,
} from '../../domain/schema/clickupSchemaConstants.js'
import {
  parseClickUpDate,
  parseClickUpDurationToMinutes,
  stripOrdinalDateSuffixes,
} from '../../domain/schema/dateResolutionPolicy.js'
import {
  enrichRowsWithHierarchy,
  extractSprintsListPreservingOrder,
  normalizeTaskId,
  resolveDatasetDominantSquadFamily,
  resolveSquadFamilyFromText,
  splitNormalizedIds,
} from '../../domain/schema/taskHierarchy.js'
import {
  analyzeCsvPreIngestion,
  buildIngestionAuditFromRows,
  formatSprintCsvBadgeText,
  detectNestedMultiListLevel,
  detectCsvOriginSquad,
  detectUnclosedMultilineQuotes,
  evaluateRowStructuralCorruption,
  mergeDuplicateTaskRowInMemory,
} from './csvIngestionValidator.js'

export {
  analyzeCsvPreIngestion,
  buildIngestionAuditFromRows,
  formatSprintCsvBadgeText,
  detectNestedMultiListLevel,
  detectCsvOriginSquad,
  detectUnclosedMultilineQuotes,
  evaluateRowStructuralCorruption,
  mergeDuplicateTaskRowInMemory,
  CSV_CORRUPTION_CODES,
}

/**
 * Workspace ID corporativo de referencia en ClickUp (preservado por compatibilidad).
 */
export const CLICKUP_DEFAULT_WORKSPACE_ID = '90131576816'

/**
 * URL base directa homologada hacia cada tarea de ClickUp (`https://app.clickup.com/t/{Task ID}`).
 */
export const CLICKUP_TASK_BASE_URL = 'https://app.clickup.com/t/'

// ============================================================================
// 1. GESTIÓN DE CACHÉS Y AISLAMIENTO DE ESTADO EN MEMORIA ENTRE INGESTAS
// ============================================================================

const globalResetHooks = new Set()
const globalUserDictionary = new Map()
const globalTaskIdCache = new Map()
const globalSprintMetadataCache = new Map()
const globalTagDictionary = new Set()
const globalIngestionCache = new Map()

/**
 * Registra un hook síncrono que se invocará automáticamente al reiniciar la ingesta.
 *
 * @param {Function} hook - Callback de limpieza
 */
export function registerIngestionResetHook(hook) {
  if (typeof hook === 'function') {
    globalResetHooks.add(hook)
  }
}

/**
 * Elimina un hook de limpieza previamente registrado.
 *
 * @param {Function} hook - Callback a remover
 */
export function unregisterIngestionResetHook(hook) {
  globalResetHooks.delete(hook)
}

/**
 * Reinicia todos los diccionarios y cachés temporales antes de ingerir un nuevo CSV
 * para impedir contaminación cruzada entre Sprints o Squads.
 */
export function resetGlobalIngestionState() {
  globalUserDictionary.clear()
  globalTaskIdCache.clear()
  globalSprintMetadataCache.clear()
  globalTagDictionary.clear()
  globalIngestionCache.clear()

  for (const hook of globalResetHooks) {
    try {
      hook()
    } catch (err) {
      console.warn('Error ejecutando hook de reset de ingesta CSV:', err)
    }
  }
}

/**
 * Alias semántico de reinicio de cachés de ingesta.
 */
export function clearIngestionCaches() {
  resetGlobalIngestionState()
}

/**
 * Retorna una copia aislada del diccionario de usuarios detectados en el corte activo.
 *
 * @returns {Map<string, Object>}
 */
export function getUserDictionary() {
  return new Map(globalUserDictionary)
}

/**
 * Retorna la lista de usuarios normalizados descubiertos durante la ingesta activa.
 *
 * @returns {Array<Object>}
 */
export function getUserDictionaryList() {
  return Array.from(globalUserDictionary.values())
}

/**
 * Retorna métricas diagnósticas de ocupación de las cachés de ingesta.
 *
 * @returns {{
 *   userDictionarySize: number,
 *   taskIdCacheSize: number,
 *   sprintMetadataCacheSize: number,
 *   tagDictionarySize: number,
 *   ingestionCacheSize: number
 * }}
 */
export function getIngestionCacheStats() {
  return {
    userDictionarySize: globalUserDictionary.size,
    taskIdCacheSize: globalTaskIdCache.size,
    sprintMetadataCacheSize: globalSprintMetadataCache.size,
    tagDictionarySize: globalTagDictionary.size,
    ingestionCacheSize: globalIngestionCache.size,
  }
}

/**
 * Lista exhaustiva de banderas y propiedades sintéticas inyectadas por el adaptador.
 * El perfilador dinámico (`DynamicSchemaProfiler`) omite estas claves para no
 * confundirlas con columnas personalizadas nuevas provenientes de ClickUp.
 */
export const INTERNAL_SYNTHETIC_ROW_FIELDS = Object.freeze([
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
  'requirementStartDate',
  'requirementEndDate',
  'requirementDurationDays',
  'hasInvertedQaDates',
  'isOfficialSprintTask',
  'isIncongruent',
  'incongruenceType',
  'incongruenceLabel',
  'clickupPath',
  'webHuContext',
  'webLatestComment',
  'webCommentCount',
])

/**
 * Tope calibrado de caracteres por campo documental exclusivo de App Web
 * para preservar contexto y comentarios completos sin comprometer la compresión LZW.
 */
const MAX_WEB_AUDIT_TEXT_CHARS = 4000

/**
 * Limpia y acota un texto libre de ClickUp (`Task Content` / `Latest Comment`)
 * devolviendo `''` si está vacío o es un marcador nulo (`[]`, `{}`, `null`, `0`).
 *
 * @param {unknown} rawVal
 * @param {'context'|'comment'} [kind='context']
 * @returns {string}
 */
function cleanBoundedWebAuditText(rawVal, kind = 'context') {
  if (rawVal === null || rawVal === undefined) return ''

  if (Array.isArray(rawVal)) {
    const parts = rawVal
      .map((entry) => {
        if (!entry) return ''
        if (typeof entry === 'object') {
          const txt =
            entry.comment_text ??
            entry.text ??
            entry.content ??
            entry.comment ??
            entry.body ??
            ''
          const usr =
            entry.user?.username ??
            entry.user?.name ??
            entry.author ??
            ''
          const cleanTxt = String(txt ?? '').trim()
          if (!cleanTxt) return ''
          return usr ? `[${usr}]: ${cleanTxt}` : cleanTxt
        }
        return String(entry).trim()
      })
      .filter((s) => s && !/^(?:\[\]|\{\}|null|undefined|n\/a|-|—)$/i.test(s))
    if (parts.length === 0) return ''
    const joined = parts.map((p) => (parts.length > 1 ? `• ${p}` : p)).join('\n')
    return joined.length > MAX_WEB_AUDIT_TEXT_CHARS
      ? `${joined.slice(0, MAX_WEB_AUDIT_TEXT_CHARS).trim()}\n[...continúa en ClickUp]`
      : joined
  }

  let str = String(rawVal).trim()
  if (!str) return ''

  // En columnas de comentarios, un entero aislado ('0', '2', '5') es conteo, no texto
  if (kind === 'comment' && /^\d+$/.test(str)) {
    return ''
  }

  const compactToken = str.replace(/[\[\]{}"'\s]/g, '').toLowerCase()
  if (
    !compactToken ||
    compactToken === 'null' ||
    compactToken === 'undefined' ||
    compactToken === 'n/a' ||
    compactToken === 'na' ||
    compactToken === 'none'
  ) {
    return ''
  }

  if ((str.startsWith('[') && str.endsWith(']')) || (str.startsWith('{') && str.endsWith('}'))) {
    try {
      const parsed = JSON.parse(str)
      if (Array.isArray(parsed)) return cleanBoundedWebAuditText(parsed, kind)
      if (parsed && typeof parsed === 'object') return cleanBoundedWebAuditText([parsed], kind)
    } catch {
      str = str.replace(/^\[+|\]+$/g, '').trim()
    }
  }

  const normalized = str
    .replace(/\r\n|\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .trim()

  if (!normalized || /^(?:\[\]|\{\}|null|undefined|n\/a|-|—)$/i.test(normalized)) {
    return ''
  }

  return normalized.length > MAX_WEB_AUDIT_TEXT_CHARS
    ? `${normalized.slice(0, MAX_WEB_AUDIT_TEXT_CHARS).trim()}\n[...continúa en ClickUp]`
    : normalized
}

// ============================================================================
// 2. UTILIDADES DE SANITIZACIÓN DE TEXTO, ENLACES, RESPONSABLES Y MÓDULOS
// ============================================================================

const LOWERCASE_NAME_CONNECTORS = new Set(['de', 'del', 'la', 'las', 'los', 'y'])

const TASK_TYPE_HEADER_ALIASES = new Set([
  'task type',
  'task_type',
  'tasktype',
  'type',
  'tipo',
  'tipo de tarea',
  'tipo tarea',
  'tipo de entregable',
  'custom task type',
])

const EXPLICIT_BUG_TYPE_ALIASES = new Set([
  'error',
  'errores',
  'bug',
  'bugs',
  'defecto',
  'defectos',
  'defect',
  'defects',
])

function normalizeExplicitBugTaskTypeAlias(rawType) {
  const clean = String(rawType ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\[\]{}"']/g, '')
    .trim()
    .toLowerCase()
  if (EXPLICIT_BUG_TYPE_ALIASES.has(clean)) {
    return 'Bug'
  }
  return rawType
}

// Hito #26.9-A: encabezados visibles de QA en `Vista Activa` -> campos canónicos
const QA_VISIBLE_FIELD_ALIASES = Object.freeze({
  qaStartDate: [
    'inicio qa',
    'inicio de qa',
    'fecha inicio qa',
    'fecha de inicio qa',
    'fecha de inicio de qa',
    'qa start date',
  ],
  qaEndDate: [
    'fin qa',
    'fin de qa',
    'fecha fin qa',
    'fecha de fin qa',
    'fecha de fin de qa',
    'qa end date',
  ],
  qaReincidenceCount: [
    'reincidencia qa',
    'reincidencias qa',
    'reincidencia bug qa',
    'reincidencia bugs qa',
    'reincidencias bug qa',
    'reincidencias bugs qa',
    'qa reincidence',
  ],
  qaImpact: ['impacto qa', 'qa impact'],
  releaseVersion: ['version', 'version de release', 'release version'],
  platform: ['plataforma', 'platform'],
})

const QA_CANONICAL_KEY_BY_ALIAS = new Map(
  Object.entries(QA_VISIBLE_FIELD_ALIASES).flatMap(([canonicalKey, aliases]) =>
    aliases.map((alias) => [alias, canonicalKey])
  )
)

/**
 * Resuelve el campo canónico QA (`qaStartDate`, `qaEndDate`, `qaReincidenceCount`,
 * `qaImpact`, `releaseVersion`, `platform`) para un encabezado visible de ClickUp.
 *
 * @param {unknown} rawHeader - Encabezado crudo (ej. `'Inicio QA'`, `'Versión'`)
 * @returns {string} Clave canónica o `''` si no corresponde a un campo QA
 */
export function resolveQaVisibleFieldKey(rawHeader) {
  const norm = stripClickUpHeaderTypeSuffix(normalizeHeaderKeyNoAccents(rawHeader))
  return QA_CANONICAL_KEY_BY_ALIAS.get(norm) || ''
}

/**
 * Indica si una cabecera corresponde a la fecha límite (`Due Date`, `Fecha límite`,
 * `Fecha de vencimiento`) ignorando sufijos de tipo y tildes.
 *
 * @param {unknown} rawHeader
 * @returns {boolean}
 */
export function isDueDateHeader(rawHeader) {
  const norm = stripClickUpHeaderTypeSuffix(normalizeHeaderKeyNoAccents(rawHeader))
  return DUE_DATE_HEADER_ALIASES.includes(norm)
}

function extractRowDueDate(rawRow) {
  const stored = String(rawRow?.dueDate ?? '').trim()
  if (stored) return stored
  for (const [headerKey, headerValue] of Object.entries(rawRow || {})) {
    if (!isDueDateHeader(headerKey)) continue
    const text = stripOrdinalDateSuffixes(String(headerValue ?? '')).trim()
    if (text) return text
  }
  return ''
}

function parseQaReincidenceValue(text) {
  const parsed = Number.parseInt(String(text).replace(/[^\d-]/g, ''), 10)
  return Number.isFinite(parsed) ? parsed : ''
}

function applyQaVisibleField(sanitizedRow, canonicalKey, originalKey, value) {
  const text = String(value ?? '')
    .replace(/[[\]{}"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  let normalizedValue = text
  if (canonicalKey === 'qaStartDate' || canonicalKey === 'qaEndDate') {
    normalizedValue = stripOrdinalDateSuffixes(text).replace(/\s+/g, ' ').trim()
  } else if (canonicalKey === 'qaReincidenceCount') {
    normalizedValue = parseQaReincidenceValue(text)
  }
  if (canonicalKey !== 'platform' && (normalizedValue !== '' || !(canonicalKey in sanitizedRow))) {
    sanitizedRow[canonicalKey] = normalizedValue
  }
  sanitizedRow[originalKey] =
    typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value
  return normalizedValue
}

/**
 * Construye el enlace directo homologado hacia ClickUp: `https://app.clickup.com/t/${taskId}`.
 *
 * @param {string|number|null|undefined} taskId - Identificador único de la tarea (`Task ID`)
 * @returns {string} URL directa hacia ClickUp o cadena vacía si no existe ID válido
 */
export function buildClickUpTaskUrl(taskId) {
  if (taskId === null || taskId === undefined) return ''
  const cleanId = String(taskId).trim().replace(/^#+/, '')
  if (!cleanId) return ''
  return `${CLICKUP_TASK_BASE_URL}${encodeURIComponent(cleanId)}`
}

/**
 * Limpia corchetes (`[`, `]`), llaves (`{`, `}`) y comillas envolventes que ClickUp
 * exporta en listas de usuarios y Sprints, conservando paréntesis internos de fechas.
 *
 * @param {unknown} rawValue - Valor crudo exportado por ClickUp
 * @returns {string} Cadena limpia
 */
export function cleanBracketedClickUpText(rawValue) {
  if (rawValue === null || rawValue === undefined) return ''
  if (Array.isArray(rawValue)) {
    return rawValue
      .map((item) => String(item ?? '').trim())
      .filter(Boolean)
      .join(', ')
  }

  const withoutBrackets = String(rawValue).replace(/[\[\]{}]/g, '').trim()
  if (!withoutBrackets) return ''

  return withoutBrackets
    .split(',')
    .map((segment) => segment.trim().replace(/^["']+|["']+$/g, '').trim())
    .filter(Boolean)
    .join(', ')
}

/**
 * Capitaliza correctamente nombres propios de integrantes (`"darwin castillo"` -> `"Darwin Castillo"`).
 * Descarta marcadores vacíos o de ausencia (`"unassigned"`, `"sin asignar"`, `"[]"`).
 *
 * @param {unknown} rawName - Nombre individual crudo
 * @returns {string} Nombre capitalizado o cadena vacía si no es un nombre válido
 */
export function capitalizeAssigneeName(rawName) {
  if (rawName === null || rawName === undefined) return ''
  const clean = String(rawName)
    .replace(/[\[\]{}"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (!clean) return ''
  const low = clean.toLowerCase()
  if (
    low === 'unassigned' ||
    low === 'sin asignar' ||
    low === 'sin responsable' ||
    low === 'none' ||
    low === 'null' ||
    low === 'n/a' ||
    clean.replace(/[-—–_.\s]/g, '') === ''
  ) {
    return ''
  }

  return clean
    .split(' ')
    .map((word, idx) => {
      const wLow = word.toLowerCase()
      if (idx > 0 && LOWERCASE_NAME_CONNECTORS.has(wLow)) {
        return wLow
      }
      return wLow.charAt(0).toUpperCase() + wLow.slice(1)
    })
    .join(' ')
}

/**
 * Desagrega y capitaliza la columna `'Assignee'` separando co-asignados sin duplicar
 * jamás la tarea en el conteo global del Sprint:
 *   - `primaryAssignee`: Primer responsable capitalizado, o `'Sin responsable'` si viene vacío/`[]`.
 *   - `coAssigneesCount`: Cantidad adicional para el badge `+N` (`allAssignees.length - 1`).
 *   - `allAssignees`: Lista única capitalizada de responsables reales.
 *   - `normalizedFieldText`: Cadena limpia capitalizada para `'Assignee'` (`""` cuando no hay asignado).
 *
 * @param {unknown} rawAssignees - Valor crudo de `'Assignee'`
 * @returns {{
 *   primaryAssignee: string,
 *   coAssigneesCount: number,
 *   allAssignees: Array<string>,
 *   normalizedFieldText: string
 * }}
 */
export function parseAndCapitalizeAssignees(rawAssignees, rawApprovers = '') {
  const segments = Array.isArray(rawAssignees)
    ? rawAssignees
    : String(rawAssignees ?? '')
      .replace(/[\[\]{}]/g, '')
      .split(/[,;|]/)

  const seenNormalized = new Set()
  const allAssignees = []

  for (const segment of segments) {
    const capitalized = capitalizeAssigneeName(segment)
    if (!capitalized) continue
    const dedupKey = capitalized
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
    if (!seenNormalized.has(dedupKey)) {
      seenNormalized.add(dedupKey)
      allAssignees.push(capitalized)
    }
  }

  let effectiveAssignees = allAssignees
  if (allAssignees.length > 1 && rawApprovers !== null && rawApprovers !== undefined && rawApprovers !== '') {
    const approverSegments = Array.isArray(rawApprovers)
      ? rawApprovers
      : String(rawApprovers)
        .replace(/[\[\]{}]/g, '')
        .split(/[,;|]/)
    const approverNorms = new Set()
    for (const ap of approverSegments) {
      const capAp = capitalizeAssigneeName(ap)
      if (!capAp) continue
      approverNorms.add(
        capAp
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
      )
    }
    if (approverNorms.size > 0) {
      const nonApprovers = allAssignees.filter((name) => {
        const norm = name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
        return !approverNorms.has(norm)
      })
      if (nonApprovers.length > 0) {
        effectiveAssignees = nonApprovers
      }
    }
  }

  if (effectiveAssignees.length === 0) {
    return {
      primaryAssignee: 'Sin responsable',
      coAssigneesCount: 0,
      allAssignees: [],
      normalizedFieldText: '',
    }
  }

  return {
    primaryAssignee: effectiveAssignees[0],
    coAssigneesCount: Math.max(0, effectiveAssignees.length - 1),
    allAssignees: effectiveAssignees,
    normalizedFieldText: effectiveAssignees.join(', '),
  }
}

/**
 * Extrae el nombre del Módulo funcional desde el prefijo de `'Task Name'` (texto
 * previo a `' - '`, `' – '`, `' — '` o `':'`) cuando la tarea carece de `'Parent ID'`.
 *
 * @param {unknown} rawTaskName - Título de la tarea
 * @returns {string} Nombre del módulo inferido o `'General'`
 */
export function extractModuleFromTaskName(rawTaskName) {
  const cleanTitle = String(rawTaskName ?? '').trim()
  if (!cleanTitle) return 'General'

  const strippedPrefix = cleanTitle
    .replace(/^\[?(?:bug|error|fix|hotfix|hu|task)\]?\s*[-–—:]\s*/i, '')
    .trim()
  const target = strippedPrefix || cleanTitle

  const dashParts = target.split(/\s+[-–—]\s+/)
  if (dashParts.length > 1) {
    const candidate = dashParts[0].trim()
    if (candidate.length >= 2 && candidate.length <= 45) {
      return capitalizeAssigneeName(candidate) || candidate
    }
  }

  const colonIdx = target.indexOf(':')
  if (colonIdx >= 2 && colonIdx <= 45) {
    const candidate = target.slice(0, colonIdx).trim()
    if (candidate) {
      return capitalizeAssigneeName(candidate) || candidate
    }
  }

  return 'General'
}

/**
 * Normaliza la columna `'tags'` convirtiendo cadenas con o sin corchetes en un
 * arreglo deduplicado de etiquetas limpias.
 *
 * @param {unknown} rawTags - Valor crudo de `'tags'`
 * @returns {Array<string>}
 */
export function normalizeTagsToTokenArray(rawTags) {
  if (rawTags === null || rawTags === undefined || rawTags === '') {
    return []
  }

  if (Array.isArray(rawTags)) {
    const cleanArray = rawTags
      .map((tag) =>
        String(tag ?? '')
          .replace(/[\[\]{}]/g, '')
          .replace(/^["']+|["']+$/g, '')
          .trim()
      )
      .filter(Boolean)
    return Array.from(new Set(cleanArray))
  }

  const cleanText = String(rawTags).replace(/[\[\]{}]/g, '').trim()
  if (!cleanText) return []

  const tokens = cleanText
    .split(/[,;|]/)
    .map((token) => token.trim().replace(/^["']+|["']+$/g, '').trim())
    .filter(Boolean)

  return Array.from(new Set(tokens))
}

/**
 * Sanitiza el nombre de una cabecera CSV removiendo BOM UTF-8, caracteres invisibles
 * y comillas envolventes.
 *
 * @param {unknown} rawHeader
 * @returns {string}
 */
function sanitizeCsvHeaderName(rawHeader) {
  return String(rawHeader ?? '')
    .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
    .trim()
}

function normalizeHeaderKeyNoAccents(rawHeader) {
  return sanitizeCsvHeaderName(rawHeader)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Determina si una cabecera del CSV representa la columna de Tipo de Tarea (`'Task Type'` / `'Type'`).
 *
 * @param {unknown} rawKey
 * @returns {boolean}
 */
export function isTaskTypeColumnHeader(rawKey) {
  const clean = sanitizeCsvHeaderName(rawKey)
  if (!clean) return false

  const normalized = clean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*\((?:drop\s*down|dropdown|custom|short\s*text|text|labels?)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()

  return TASK_TYPE_HEADER_ALIASES.has(normalized)
}

/**
 * Detecta y etiqueta el formato de exportación del CSV de ClickUp:
 *   - `'TODAS_LAS_COLUMNAS'`: exige `totalColumns >= 28` (o presencia simultánea de `'Date Created'` + `'Date Closed'`).
 *   - `'SOLO_VISIBLES'`: cualquier exportación con menos de 28 columnas sin ambos campos (ej. 15 columnas).
 *
 * @param {Array<string>} rawColumns - Cabeceras crudas del CSV
 * @returns {'TODAS_LAS_COLUMNAS'|'SOLO_VISIBLES'}
 */
export function detectCsvExportFormat(rawColumns = []) {
  const safeCols = Array.isArray(rawColumns)
    ? rawColumns
      .map((c) => sanitizeCsvHeaderName(c))
      .filter((c) => c && !INTERNAL_SYNTHETIC_ROW_FIELDS.includes(c))
    : []

  const lowerHeaders = new Set(safeCols.map((c) => c.toLowerCase()))
  const totalColumns = lowerHeaders.size

  const hasDateCreated =
    lowerHeaders.has('date created') || lowerHeaders.has('date created text')
  const hasDateClosed =
    lowerHeaders.has('date closed') || lowerHeaders.has('date closed text')

  if (totalColumns >= 28 || (hasDateCreated && hasDateClosed)) {
    return CLICKUP_EXPORT_VARIANTS.TODAS_LAS_COLUMNAS
  }

  return CLICKUP_EXPORT_VARIANTS.SOLO_VISIBLES
}

/**
 * Verifica si una columna requiere limpieza de corchetes/llaves y capitalización de nombres.
 *
 * @param {string} columnName
 * @returns {boolean}
 */
function isUserFieldColumn(columnName) {
  if (!columnName) return false
  const low = normalizeHeaderKeyNoAccents(columnName)
  if (
    low === 'assignee' ||
    low === 'assignees' ||
    low === 'persona asignada' ||
    low === 'personas asignadas' ||
    low === 'responsable'
  ) {
    return true
  }
  if (low === 'creado por' || low === 'created by') return true
  if (FIELD_UI_GROUPS.USER_FIELDS.fields.includes(columnName)) return true
  return /\(users\)$/i.test(columnName)
}

/**
 * Verifica si una columna es de fecha y requiere limpieza de ordinales en inglés (`st`, `nd`, `rd`, `th`).
 *
 * @param {string} columnName
 * @returns {boolean}
 */
function isDateColumnRequiringOrdinalClean(columnName) {
  if (!columnName) return false
  if (FIELD_UI_GROUPS.DATE_FIELDS.fields.includes(columnName)) return true
  if (isBugQualityDateColumnHeader(columnName)) return true
  if (isRequirementDateColumnHeader(columnName)) return true
  const low = normalizeHeaderKeyNoAccents(columnName)
  return (
    low === 'start date' ||
    low === 'fecha de inicio' ||
    low === 'fecha inicio' ||
    low === 'fecha de fin (des) (date)' ||
    low === 'fecha de fin (des)' ||
    low.startsWith('fecha de fin (des)') ||
    low === 'date created' ||
    low === 'date updated' ||
    low === 'date closed' ||
    low === 'date done' ||
    low === 'date started'
  )
}

/**
 * Verifica si una cabecera corresponde a una columna administrativamente excluida
 * (`'Due Date'` y su auxiliar `'Due Date Text'`).
 *
 * @param {string} columnName
 * @returns {boolean}
 */
function isAdministrativelyExcludedHeader(columnName) {
  if (!columnName) return true
  const clean = sanitizeCsvHeaderName(columnName)
  if (!clean) return true
  const low = clean.toLowerCase()
  if (low === 'due date' || low === 'due date text') return true
  return EXCLUDED_DOMAIN_COLUMNS.some((excluded) => excluded.toLowerCase() === low)
}

// ============================================================================
// 3. PODA Y SANITIZACIÓN DE FILA INDIVIDUAL (`sanitizeAndPruneClickUpRow`)
// ============================================================================

/**
 * Poda, limpia y enriquece una fila individual proveniente del CSV de ClickUp.
 * Operación idempotente compatible tanto con ingesta inicial como con reconciliación semanal.
 *
 * @param {Object} rawRow - Fila cruda o previamente procesada
 * @param {Object} [options={}] - Contexto opcional (`squadId`, `squadName`, `exportFormat`)
 * @returns {Object} Fila sanitizada libre de `'Due Date'` y textos pesados
 */
export function sanitizeAndPruneClickUpRow(rawRow, options = {}) {
  if (!rawRow || typeof rawRow !== 'object') {
    return {}
  }

  const prunedSource = omit(rawRow, [...EXCLUDED_DOMAIN_COLUMNS, 'Due Date', 'Due Date Text'])
  const sanitizedRow = {}
  let explicitTaskTypeValue = ''
  let explicitPlatformValue = ''

  const hasExplicitSquadOption = Boolean(
    options && (options.squadId || options.productId || options.squadName || options.squad)
  )
  const allowWebHours = !hasExplicitSquadOption || isAppWebSquad({
    squadName: options?.squadName || options?.squad,
    productId: options?.squadId || options?.productId,
  })

  for (const [rawKey, value] of Object.entries(prunedSource)) {
    const key = sanitizeCsvHeaderName(rawKey)
    if (!key || isAdministrativelyExcludedHeader(key)) {
      continue
    }

    const lowerKey = key.toLowerCase()
    const normKey = normalizeHeaderKeyNoAccents(key)

    // Fechas propias de Requerimiento / Definición (separadas estrictamente de Start Date y Fecha de Fin DES)
    if (key === 'requirementStartDate' || isRequirementStartDateHeader(key)) {
      const cleanReqStart = stripOrdinalDateSuffixes(String(value ?? '')).trim()
      if (cleanReqStart || !('requirementStartDate' in sanitizedRow)) {
        sanitizedRow.requirementStartDate = cleanReqStart
      }
      if (key !== 'requirementStartDate') {
        sanitizedRow[key] = cleanReqStart
      }
      continue
    }

    if (key === 'requirementEndDate' || isRequirementEndDateHeader(key)) {
      const cleanReqEnd = stripOrdinalDateSuffixes(String(value ?? '')).trim()
      if (cleanReqEnd || !('requirementEndDate' in sanitizedRow)) {
        sanitizedRow.requirementEndDate = cleanReqEnd
      }
      if (key !== 'requirementEndDate') {
        sanitizedRow[key] = cleanReqEnd
      }
      continue
    }

    // Hito #26.9-A: campos QA visibles (`Inicio QA`, `Fin QA`, `Reincidencia QA`, `Impacto QA`, `Versión`, `Plataforma`)
    const qaFieldKey = key === 'platform' ? '' : resolveQaVisibleFieldKey(key)
    if (qaFieldKey) {
      const appliedQaValue = applyQaVisibleField(sanitizedRow, qaFieldKey, key, value)
      if (qaFieldKey === 'platform' && appliedQaValue) {
        explicitPlatformValue = String(appliedQaValue)
      }
      continue
    }

    if (lowerKey === 'tags') {
      sanitizedRow['tags'] = normalizeTagsToTokenArray(value)
    } else if (normKey === 'status' || normKey === 'estado') {
      const normalizedStatus = String(value ?? '')
        .replace(/[\[\]{}"']/g, '')
        .trim()
        .toLowerCase()
      if (normalizedStatus || !sanitizedRow['Status']) {
        sanitizedRow['Status'] = normalizedStatus
      }
    } else if (normKey === 'priority' || normKey === 'prioridad') {
      const cleanPriority = String(value ?? '').replace(/[\[\]{}"']/g, '').trim()
      if (cleanPriority || !('Priority' in sanitizedRow)) {
        sanitizedRow['Priority'] = cleanPriority
      }
      if (key !== 'Priority') {
        sanitizedRow[key] = cleanPriority
      }
    } else if (
      normKey === 'task name' ||
      normKey === 'name' ||
      normKey === 'nombre' ||
      normKey === 'nombre de tarea' ||
      normKey === 'nombre de la tarea'
    ) {
      const cleanName = String(value ?? '').trim()
      if (cleanName || !('Task Name' in sanitizedRow)) {
        sanitizedRow['Task Name'] = cleanName
      }
      if (key !== 'Task Name') {
        sanitizedRow[key] = cleanName
      }
    } else if (normKey === 'task id' || normKey === 'id de tarea') {
      const cleanId = String(value ?? '').trim()
      if (cleanId || !('Task ID' in sanitizedRow)) {
        sanitizedRow['Task ID'] = cleanId
      }
    } else if (isTaskTypeColumnHeader(key)) {
      const cleanRawType = cleanBracketedClickUpText(value)
      if (cleanRawType && !explicitTaskTypeValue) {
        explicitTaskTypeValue = cleanRawType
      }
      if (key !== 'Task Type') {
        sanitizedRow[key] = cleanRawType
      }
      if (cleanRawType || !('Task Type' in sanitizedRow)) {
        sanitizedRow['Task Type'] = cleanRawType
      }
    } else if (
      normKey === 'assignee' ||
      normKey === 'assignees' ||
      normKey === 'persona asignada' ||
      normKey === 'personas asignadas' ||
      normKey === 'responsable'
    ) {
      const parsedAssignees = parseAndCapitalizeAssignees(value)
      sanitizedRow['Assignee'] = parsedAssignees.normalizedFieldText
      sanitizedRow.primaryAssignee = parsedAssignees.primaryAssignee
      sanitizedRow.coAssigneesCount = parsedAssignees.coAssigneesCount
      sanitizedRow.allAssignees = parsedAssignees.allAssignees
    } else if (normKey === 'start date' || normKey === 'fecha de inicio' || normKey === 'fecha inicio') {
      const cleanStart = stripOrdinalDateSuffixes(String(value ?? '')).trim()
      if (cleanStart || !('Start Date' in sanitizedRow)) {
        sanitizedRow['Start Date'] = cleanStart
      }
      if (key !== 'Start Date') {
        sanitizedRow[key] = cleanStart
      }
    } else if (
      normKey === 'fecha de fin (des) (date)' ||
      normKey === 'fecha de fin (des)' ||
      normKey.startsWith('fecha de fin (des)')
    ) {
      const cleanDevEnd = stripOrdinalDateSuffixes(String(value ?? '')).trim()
      if (cleanDevEnd || !('Fecha de Fin (DES) (date)' in sanitizedRow)) {
        sanitizedRow['Fecha de Fin (DES) (date)'] = cleanDevEnd
      }
      if (cleanDevEnd || !('Fecha de Fin (DES)' in sanitizedRow)) {
        sanitizedRow['Fecha de Fin (DES)'] = cleanDevEnd
      }
    } else if (
      normKey === 'complejidad (drop down)' ||
      normKey === 'complejidad (dropdown)' ||
      normKey === 'complejidad' ||
      normKey === 'complexity'
    ) {
      const cleanComp = String(value ?? '').replace(/[\[\]{}"']/g, '').trim()
      if (cleanComp || !('Complejidad (drop down)' in sanitizedRow)) {
        sanitizedRow['Complejidad (drop down)'] = cleanComp
      }
      if (cleanComp || !('Complejidad' in sanitizedRow)) {
        sanitizedRow['Complejidad'] = cleanComp
      }
    } else if (
      normKey === 'aprobador mr (users)' ||
      normKey === 'aprobador mr' ||
      normKey === 'aprobador'
    ) {
      const parsedApprovers = parseAndCapitalizeAssignees(value)
      const approverText = parsedApprovers.normalizedFieldText
      if (approverText || !('Aprobador MR (users)' in sanitizedRow)) {
        sanitizedRow['Aprobador MR (users)'] = approverText
      }
      if (approverText || !('Aprobador MR' in sanitizedRow)) {
        sanitizedRow['Aprobador MR'] = approverText
      }
    } else if (normKey === 'creado por' || normKey === 'created by') {
      const parsedCreator = parseAndCapitalizeAssignees(value)
      const creatorText = parsedCreator.normalizedFieldText
      sanitizedRow[key] = creatorText
      if (creatorText || !('Created By' in sanitizedRow)) {
        sanitizedRow['Created By'] = creatorText
      }
    } else if (isUserFieldColumn(key)) {
      const parsedUsers = parseAndCapitalizeAssignees(value)
      sanitizedRow[key] = parsedUsers.normalizedFieldText
    } else if (key === 'Sprints' || key === 'Sprint' || normKey === 'sprints' || normKey === 'sprint') {
      if (rawRow.rawSprintsCell !== undefined && !rawRow.sprintInherited) {
        sanitizedRow.rawSprintsCell = String(rawRow.rawSprintsCell ?? '').trim()
      } else if (sanitizedRow.rawSprintsCell === undefined && !rawRow.sprintInherited) {
        sanitizedRow.rawSprintsCell = String(value ?? '').trim()
      }
      sanitizedRow['Sprints'] = cleanBracketedClickUpText(value)
      sanitizedRow.sprintsList = extractSprintsListPreservingOrder(
        sanitizedRow.rawSprintsCell !== undefined ? sanitizedRow.rawSprintsCell : value
      )
    } else if (typeof value === 'string') {
      sanitizedRow[key] = isDateColumnRequiringOrdinalClean(key)
        ? stripOrdinalDateSuffixes(value)
        : value.trim()
    } else {
      sanitizedRow[key] = value
    }
  }

  // Garantizar estructura consistente de responsables descontando Aprobador MR en co-asignaciones
  const resolvedAssignees = parseAndCapitalizeAssignees(
    sanitizedRow['Assignee'] ?? '',
    sanitizedRow['Aprobador MR (users)'] ??
    sanitizedRow['Aprobador MR'] ??
    sanitizedRow['Aprobador'] ??
    rawRow['Aprobador MR (users)'] ??
    rawRow['Aprobador MR'] ??
    ''
  )
  sanitizedRow['Assignee'] = resolvedAssignees.normalizedFieldText
  sanitizedRow.primaryAssignee = resolvedAssignees.primaryAssignee
  sanitizedRow.coAssigneesCount = resolvedAssignees.coAssigneesCount
  sanitizedRow.allAssignees = resolvedAssignees.allAssignees

  // Hito #26.9-B: `Due Date` / `Fecha límite` / `Fecha de vencimiento` -> `dueDate` (solo para bloqueos vencidos)
  const resolvedDueDate = extractRowDueDate(rawRow)
  if (resolvedDueDate) {
    sanitizedRow.dueDate = resolvedDueDate
  }

  // Cálculo propio de etapa de Definición (`requirementDurationDays`, saneando deltas negativos a 0)
  if ('requirementStartDate' in sanitizedRow || 'requirementEndDate' in sanitizedRow) {
    const reqStart = parseClickUpDate(sanitizedRow.requirementStartDate)
    const reqEnd = parseClickUpDate(sanitizedRow.requirementEndDate)
    if (reqStart && reqEnd) {
      const rawReqDays = (reqEnd.getTime() - reqStart.getTime()) / 86400000
      sanitizedRow.requirementDurationDays =
        rawReqDays < 0 ? 0 : Math.round(rawReqDays * 100) / 100
    } else {
      sanitizedRow.requirementDurationDays = null
    }
  }

  // Bandera de fechas QA invertidas (`Fecha Fin QA < Fecha Inicio QA`)
  if (sanitizedRow.qaStartDate && sanitizedRow.qaEndDate) {
    const parsedQaS = parseClickUpDate(sanitizedRow.qaStartDate)
    const parsedQaE = parseClickUpDate(sanitizedRow.qaEndDate)
    if (parsedQaS && parsedQaE && parsedQaE.getTime() < parsedQaS.getTime()) {
      sanitizedRow.hasInvertedQaDates = true
    }
  }

  // Asegurar arreglo de tags para compatibilidad con calculadoras existentes
  if (!Array.isArray(sanitizedRow['tags'])) {
    sanitizedRow['tags'] = []
  }

  // Resolver Tipo de Tarea con Nomenclatura Agile Estándar (Task Type -> Type -> Heurística limpia)
  const taskName = sanitizedRow['Task Name'] || sanitizedRow['task_name'] || ''
  const rawTypeCandidate = explicitTaskTypeValue || rawRow.rawTaskType || sanitizedRow['Task Type'] || ''
  const resolvedAgileType = resolveAgileTaskType(
    normalizeExplicitBugTaskTypeAlias(rawTypeCandidate),
    taskName
  )
  sanitizedRow.rawTaskType = rawTypeCandidate
  sanitizedRow.agileTaskType = resolvedAgileType
  sanitizedRow['Task Type'] = resolvedAgileType

  // Enlace directo homologado https://app.clickup.com/t/${taskId}
  const taskId = normalizeTaskId(sanitizedRow['Task ID'] ?? sanitizedRow['task_id'] ?? '')
  if (taskId) {
    sanitizedRow['Task ID'] = taskId
  }
  sanitizedRow.clickupUrl = buildClickUpTaskUrl(taskId)

  // Normalizar enlace directo de Parent URL si viene Parent ID
  const parentId = normalizeTaskId(sanitizedRow['Parent ID'] ?? sanitizedRow['parent_id'] ?? '')
  if (parentId) {
    sanitizedRow['Parent ID'] = parentId
    if (!sanitizedRow['Parent URL'] || !/^https?:\/\//i.test(String(sanitizedRow['Parent URL']))) {
      sanitizedRow['Parent URL'] = buildClickUpTaskUrl(parentId)
    }
  }

  // Inferir módulo base desde el prefijo de Task Name cuando no exista Parent ID
  const inferredModule = extractModuleFromTaskName(taskName)
  sanitizedRow.inferredModule = inferredModule
  sanitizedRow.moduleName =
    sanitizedRow['Parent Name'] && String(sanitizedRow['Parent Name']).trim()
      ? String(sanitizedRow['Parent Name']).trim()
      : inferredModule

  if (options?.exportFormat || rawRow.exportFormat) {
    sanitizedRow.exportFormat = options?.exportFormat || rawRow.exportFormat
  }

  // Extraer Versión y Plataforma antes de eliminar descripciones/comentarios extensos
  const versionInfo = extractAppVersions(sanitizedRow)
  const preservedVersions = Array.isArray(rawRow.appVersions)
    ? rawRow.appVersions
        .map((v) => String(v ?? '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    : []
  sanitizedRow.appVersions =
    versionInfo.appVersions.length > 0 ? versionInfo.appVersions : preservedVersions
  const rawVersionLabel =
    versionInfo.versionLabel || rawRow.versionLabel || sanitizedRow.appVersions[0] || null
  sanitizedRow.versionLabel = rawVersionLabel
    ? String(rawVersionLabel).replace(/\s+/g, ' ').trim()
    : null
  const rawPlatform =
    explicitPlatformValue || extractTaskPlatform(sanitizedRow) || rawRow.platform || null
  sanitizedRow.platform = rawPlatform
    ? String(rawPlatform).replace(/\s+/g, ' ').trim()
    : null

  // EXCLUSIVO APP WEB: Preservar resumen limpio y acotado (<= 4000 chars) de Contexto HU y Comentarios
  // únicamente para el exportador Excel de App Web, antes de podar las columnas crudas pesadas.
  const inferredRowSquadFamily = !hasExplicitSquadOption
    ? resolveSquadFamilyFromText(
      sanitizedRow['Sprints'] ||
      sanitizedRow['List'] ||
      sanitizedRow['Folder'] ||
      sanitizedRow['Space'] ||
      ''
    )
    : ''
  const shouldPreserveWebAuditFields = hasExplicitSquadOption
    ? allowWebHours
    : Boolean(
      rawRow.webHuContext ||
      rawRow.webLatestComment ||
      rawRow.webCommentCount ||
      inferredRowSquadFamily === 'web' ||
      (sanitizedRow['Time Logged'] !== undefined &&
        String(sanitizedRow['Time Logged'] ?? '').trim() !== '')
    )

  if (shouldPreserveWebAuditFields) {
    let rawContextVal = ''
    let rawLatestCommentVal = ''
    let detectedCommentCount = Number(rawRow.webCommentCount) > 0 ? Number(rawRow.webCommentCount) : 0

    for (const [k, v] of Object.entries(sanitizedRow)) {
      if (v === undefined || v === null || v === '') continue
      const lk = k.trim().toLowerCase()
      if (
        !rawContextVal &&
        (lk === 'task content' ||
          lk === 'task description' ||
          lk === 'content' ||
          lk === 'description')
      ) {
        rawContextVal = v
      } else if (lk === 'latest comment' || lk === 'comment') {
        if (!rawLatestCommentVal) rawLatestCommentVal = v
      } else if (lk === 'comments' || lk === 'comment count' || lk === 'comments count') {
        const strV = String(v).replace(/[\[\]"'\s]/g, '')
        if (/^\d+$/.test(strV)) {
          const parsedCount = Number.parseInt(strV, 10)
          if (parsedCount > detectedCommentCount) detectedCommentCount = parsedCount
        } else if (!rawLatestCommentVal) {
          rawLatestCommentVal = v
        }
      }
    }

    const cleanWebContext =
      cleanBoundedWebAuditText(rawContextVal, 'context') ||
      cleanBoundedWebAuditText(rawRow.webHuContext, 'context')
    const cleanWebComment =
      cleanBoundedWebAuditText(rawLatestCommentVal, 'comment') ||
      cleanBoundedWebAuditText(rawRow.webLatestComment, 'comment')

    if (cleanWebContext) {
      sanitizedRow.webHuContext = cleanWebContext
    } else {
      delete sanitizedRow.webHuContext
    }

    if (cleanWebComment) {
      sanitizedRow.webLatestComment = cleanWebComment
    } else {
      delete sanitizedRow.webLatestComment
    }

    if (detectedCommentCount > 0) {
      sanitizedRow.webCommentCount = detectedCommentCount
    } else {
      delete sanitizedRow.webCommentCount
    }
  } else {
    delete sanitizedRow.webHuContext
    delete sanitizedRow.webLatestComment
    delete sanitizedRow.webCommentCount
  }

  // Podar campos libres pesados para optimizar compresión LZW en Firestore y localStorage
  for (const existingKey of Object.keys(sanitizedRow)) {
    const lowerKey = existingKey.toLowerCase()
    if (
      lowerKey === 'task content' ||
      lowerKey === 'content' ||
      lowerKey === 'latest comment' ||
      lowerKey === 'comment'
    ) {
      delete sanitizedRow[existingKey]
    }
  }

  return sanitizedRow
}

/**
 * Extrae la plataforma tecnológica (`Android`, `iOS`, `Android & iOS` o `SAE`)
 * detectada en etiquetas, título, lista o contenido.
 *
 * @param {Object} row
 * @returns {'Android'|'iOS'|'Android & iOS'|'SAE'|null}
 */
export function extractTaskPlatform(row) {
  if (!row || typeof row !== 'object') return null
  const rawTags = row['tags'] || row.tags || []
  const tags = Array.isArray(rawTags)
    ? rawTags
    : typeof rawTags === 'string'
      ? rawTags.split(',')
      : []
  const name = String(row['Task Name'] || row.task_name || row.name || '')
  const list = String(row['List'] || row.list || '')
  const content = String(row['Task Content'] || row.content || '')

  const hasTag = (pat) => tags.some((t) => pat.test(String(t).trim()))

  const isAndroid =
    hasTag(/android/i) ||
    /\bandroid\b/i.test(name) ||
    /\bandroid\b/i.test(list) ||
    /\bandroid\b/i.test(content)
  const isIos =
    hasTag(/\bios\b/i) ||
    /\bios\b/i.test(name) ||
    /\bios\b/i.test(list) ||
    /\bios\b/i.test(content)
  const isSae =
    hasTag(/\bsae\b/i) ||
    /\bsae\b/i.test(name) ||
    /\bsae\b/i.test(list) ||
    /\bbackoffice\b/i.test(list)

  if (isAndroid && isIos) return 'Android & iOS'
  if (isAndroid) return 'Android'
  if (isIos) return 'iOS'
  if (isSae) return 'SAE'
  return null
}

/**
 * Extrae las versiones de aplicación registradas en `'tags'`, `'Task Content'` o `'Latest Comment'`.
 *
 * @param {Object} row
 * @returns {{ appVersions: Array<string>, versionLabel: string|null }}
 */
export function extractAppVersions(row) {
  if (!row || typeof row !== 'object') return { appVersions: [], versionLabel: null }

  const versionRegex = /\bv?\d+\.\d+(?:\.\d+)?(?:\s*\(\d+\))?/gi
  const tags = Array.isArray(row['tags'])
    ? row['tags']
    : typeof row['tags'] === 'string'
      ? [row['tags']]
      : []
  const content = String(row['Task Content'] || row['content'] || '')
  const comment = String(row['Latest Comment'] || row['comment'] || '')
  const list = String(row['List'] || row['list'] || '')

  const found = []

  tags.forEach((t) => {
    const matches = String(t).match(versionRegex)
    if (matches) {
      matches.forEach((m) => {
        const trimmed = m.replace(/\s+/g, ' ').trim()
        if (trimmed && !found.includes(trimmed)) found.push(trimmed)
      })
    }
  })

  if (found.length === 0) {
    const cm = content.match(/Versi[oó]n(?: de la App)?:\s*([^\n\r]+)/i)
    if (cm && cm[1]) {
      const vText = cm[1].replace(/\s+/g, ' ').trim()
      const matches = vText.match(versionRegex)
      if (matches) {
        matches.forEach((m) => {
          const trimmed = m.replace(/\s+/g, ' ').trim()
          if (trimmed && !found.includes(trimmed)) found.push(trimmed)
        })
      } else if (vText.length > 0 && vText.length < 35) {
        found.push(vText)
      }
    }
  }

  if (found.length === 0) {
    const cmm = comment.match(versionRegex)
    if (cmm) {
      cmm.forEach((m) => {
        const trimmed = m.replace(/\s+/g, ' ').trim()
        if (trimmed && !found.includes(trimmed)) found.push(trimmed)
      })
    }
  }

  if (found.length === 0) {
    const hasSae =
      tags.some((t) => String(t).toLowerCase().includes('sae')) ||
      list.toLowerCase().includes('sae')
    if (hasSae) {
      found.push('SAE (Backoffice)')
    }
  }

  if (found.length === 0) {
    return { appVersions: [], versionLabel: null }
  }

  const normalized = found.map((v) => {
    if (v.startsWith('v') || v.startsWith('V') || v.startsWith('SAE')) return v
    return `v${v}`
  })

  return {
    appVersions: normalized,
    versionLabel: normalized[0] || null,
  }
}

// ============================================================================
// 4. DETECCIÓN DE SPRINT, JERARQUÍA PADRE/HIJA, HORAS APP WEB E INCONGRUENCIAS
// ============================================================================

/**
 * Evalúa si el campo `'Sprints'` carece de un valor significativo.
 *
 * @param {unknown} rawVal
 * @returns {boolean}
 */
export function isSprintValueEmpty(rawVal) {
  if (rawVal === null || rawVal === undefined) return true
  if (Array.isArray(rawVal)) {
    return rawVal.length === 0 || rawVal.every(isSprintValueEmpty)
  }
  const clean = String(rawVal).replace(/[\[\]{}"']/g, '').trim()
  if (!clean) return true
  const lower = clean.toLowerCase()
  if (
    lower === 'unassigned' ||
    lower === 'sin asignar' ||
    lower === 'n/a' ||
    lower === 'none' ||
    lower === 'null'
  ) {
    return true
  }
  return clean.replace(/[-—–_.\s]/g, '') === ''
}

/**
 * Detecta el Sprint dominante activo en el archivo CSV soportando `activeSprintHint`,
 * `targetSprintName`, rollovers separados por coma y formato `'DD Mes - DD Mes'`.
 *
 * @param {Array<Object>} rows
 * @param {Object} [options={}]
 * @returns {string}
 */
export function detectDominantSprint(rows, options = {}) {
  const explicitTarget =
    options?.activeSprintHint || options?.targetSprintName || options?.sprintName
  if (explicitTarget && !isSprintValueEmpty(explicitTarget)) {
    return cleanBracketedClickUpText(explicitTarget)
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    return ''
  }

  const sprintAndRange = extractSprintNameAndRange(rows, {
    activeSprintHint: explicitTarget || '',
  })
  if (sprintAndRange.sprintName && !isSprintValueEmpty(sprintAndRange.sprintName)) {
    return cleanBracketedClickUpText(sprintAndRange.sprintName)
  }

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    if (isEpicMilestoneTask(row)) {
      const rawSprint = row['Sprints'] || row['sprints'] || row['Sprint']
      if (!isSprintValueEmpty(rawSprint)) {
        const cleaned = cleanBracketedClickUpText(rawSprint)
        if (!isSprintValueEmpty(cleaned)) return cleaned
      }
    }
  }

  const fallback = extractSprintNameFromClickUpRows(rows)
  return !isSprintValueEmpty(fallback) ? cleanBracketedClickUpText(fallback) : ''
}

/**
 * Hereda el Sprint desde ancestros (`Parent ID` / `Subtask ID's`) o desde el Sprint
 * dominante cuando las tareas válidas del tablero vienen sin celda `'Sprints'`,
 * preservando sin alterar aquellas filas coladas desde listas externas (ej. `'Backlog'`).
 *
 * @param {Array<Object>} rows
 * @param {Object} [options={}]
 * @returns {{ rows: Array<Object>, dominantSprintName: string, injectedCount: number }}
 */
export function injectSprintIntoEmptyRows(rows, options = {}) {
  const source = Array.isArray(rows) ? rows : []
  if (source.length === 0) {
    return { rows: source, dominantSprintName: '', injectedCount: 0 }
  }

  const dominantSprintName = detectDominantSprint(source, options)
  const activeSquadFamily =
    resolveSquadFamilyFromText(options?.squadId) ||
    resolveSquadFamilyFromText(options?.productId) ||
    resolveSquadFamilyFromText(options?.squadName || options?.squad) ||
    resolveSquadFamilyFromText(dominantSprintName) ||
    resolveDatasetDominantSquadFamily(source) ||
    ''
  const taskIdToRowMap = new Map()
  const parentSprintMap = new Map()
  const childToParentSprintMap = new Map()
  let explicitSprintRowsCount = 0

  for (const row of source) {
    if (!row || typeof row !== 'object') continue
    const tid = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    if (tid) {
      taskIdToRowMap.set(tid, row)
    }

    const rawSprint = row['Sprints'] ?? row.sprints ?? row['Sprint']
    if (!isSprintValueEmpty(rawSprint)) {
      explicitSprintRowsCount++
      const cleanSprint = cleanBracketedClickUpText(rawSprint)
      if (!isSprintValueEmpty(cleanSprint) && tid) {
        parentSprintMap.set(tid, cleanSprint)
      }
    }
  }

  for (const row of source) {
    if (!row || typeof row !== 'object') continue
    const tid = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    const rawSprint = row['Sprints'] ?? row.sprints ?? row['Sprint']
    const effectiveParentSprint =
      (!isSprintValueEmpty(rawSprint) ? cleanBracketedClickUpText(rawSprint) : null) ||
      (tid ? parentSprintMap.get(tid) : null)

    if (effectiveParentSprint) {
      const subtaskIds = splitNormalizedIds(
        row["Subtask ID's"] ?? row.subtask_ids ?? row['Subtasks']
      )
      for (const childId of subtaskIds) {
        if (childId && !childToParentSprintMap.has(childId)) {
          childToParentSprintMap.set(childId, effectiveParentSprint)
        }
      }
    }
  }

  function resolveAncestorSprint(startPid, visited = new Set()) {
    let currPid = startPid
    while (currPid && !visited.has(currPid)) {
      visited.add(currPid)
      if (parentSprintMap.has(currPid)) return parentSprintMap.get(currPid)
      if (childToParentSprintMap.has(currPid)) return childToParentSprintMap.get(currPid)
      const parentRow = taskIdToRowMap.get(currPid)
      if (!parentRow) break

      const parentRawSprint = parentRow['Sprints'] ?? parentRow.sprints ?? parentRow['Sprint']
      if (!isSprintValueEmpty(parentRawSprint)) {
        const cleanSprint = cleanBracketedClickUpText(parentRawSprint)
        if (!isSprintValueEmpty(cleanSprint)) return cleanSprint
      }
      currPid = normalizeTaskId(
        parentRow['Parent ID'] ?? parentRow.parent_id ?? parentRow.parentTaskId
      )
    }
    return null
  }

  let injectedCount = 0

  for (const row of source) {
    if (!row || typeof row !== 'object') continue
    const currentSprint = row['Sprints'] ?? row.sprints ?? row['Sprint']
    if (!isSprintValueEmpty(currentSprint)) continue

    const tid = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    let resolvedSprint = null

    if (tid && childToParentSprintMap.has(tid)) {
      resolvedSprint = childToParentSprintMap.get(tid)
    }

    if (!resolvedSprint) {
      const pid = normalizeTaskId(row['Parent ID'] ?? row.parent_id ?? row.parentTaskId)
      if (pid) {
        resolvedSprint = resolveAncestorSprint(pid)
      }
    }

    if (!resolvedSprint && row.parentEpicId) {
      const epicPid = normalizeTaskId(row.parentEpicId)
      if (epicPid) {
        resolvedSprint = resolveAncestorSprint(epicPid)
      }
    }

    // Evitar inyectar Sprint dominante si la fila viene explícitamente de una Lista externa tipo "Backlog"
    // o si su Épica / Carpeta / Lista pertenece explícitamente a otro Squad diferente al activo.
    const rawListName = String(row['List'] ?? row.list ?? '').trim().toLowerCase()
    const isExplicitExternalBacklogList =
      explicitSprintRowsCount > 0 &&
      rawListName !== '' &&
      /\b(?:backlog|icebox|fuera\s+de\s+sprint|ideas)\b/i.test(rawListName)

    const parentFam = resolveSquadFamilyFromText(
      row['Parent Name'] ?? row.parent_name ?? row.parentName ?? '',
      { strictParentMode: true }
    )
    const folderFam = resolveSquadFamilyFromText(row['Folder'] ?? row.folder ?? '')
    const listFam = resolveSquadFamilyFromText(row['List'] ?? row.list ?? '')
    const hasForeignContainer =
      Boolean(activeSquadFamily) &&
      ((parentFam && parentFam !== activeSquadFamily) ||
        (folderFam && folderFam !== activeSquadFamily && !/\bqa\b/i.test(String(row['Folder'] ?? ''))) ||
        (listFam && listFam !== activeSquadFamily && !/\bqa\b/i.test(String(row['List'] ?? ''))))

    if (
      !resolvedSprint &&
      !isExplicitExternalBacklogList &&
      !hasForeignContainer &&
      dominantSprintName &&
      !isSprintValueEmpty(dominantSprintName)
    ) {
      resolvedSprint = dominantSprintName
    }

    if (resolvedSprint && !isSprintValueEmpty(resolvedSprint)) {
      row['Sprints'] = resolvedSprint
      row.sprintInherited = true
      if ('Sprint' in row) row['Sprint'] = resolvedSprint
      if ('sprints' in row) row['sprints'] = resolvedSprint
      injectedCount++
      if (tid) parentSprintMap.set(tid, resolvedSprint)
    }
  }

  return {
    rows: source,
    dominantSprintName,
    injectedCount,
  }
}

/**
 * Consolida en `O(N)` la jerarquía Padre/Hija (`hasSubtasksInCsv`, `Parent Name`,
 * `Parent URL`, `moduleName`), las horas invertidas exclusivas de `'App Web'` sin
 * pérdida ni doble conteo (`effectiveTimeLoggedMinutes`) y clasifica las
 * Incongruencias / Data Inconclusa (`incongruentTasks`).
 *
 * Regla de Consolidación Horaria en `'App Web'`:
 *   - Si un Padre / Milestone registra `31h 34m` (`1894` min) en `'Time Logged'` (o
 *     `'Time Logged Rolled Up'`) y sus subtareas presentes en el CSV suman `0h`,
 *     conserva íntegramente los `1894` min en `effectiveTimeLoggedMinutes` sin
 *     deshabilitarlos.
 *   - Si las subtareas del CSV sí traen horas propias (`childrenSum > 0`) y el Padre
 *     reporta un acumulado (`Rolled Up` o `'Time Logged'` igual al `Rolled Up`), se
 *     descuenta `childrenSum` del Padre para eliminar cualquier doble conteo en el
 *     total del Sprint y del desarrollador.
 *
 * @param {Array<Object>} enrichedRows - Filas ya pasadas por `enrichRowsWithHierarchy`
 * @param {Object} [options={}] - Contexto (`squadId`, `squadName`, `productId`)
 * @returns {{ allRows: Array<Object>, officialSprintRows: Array<Object>, incongruentTasks: Array<Object> }}
 */
export function consolidateHierarchyAndAppWebHours(enrichedRows = [], options = {}) {
  const rows = Array.isArray(enrichedRows) ? enrichedRows : []
  if (rows.length === 0) {
    return { allRows: [], officialSprintRows: [], incongruentTasks: [] }
  }

  const hasAnyTimeColumnInRows = rows.some(
    (r) =>
      r &&
      (r['Time Logged'] !== undefined ||
        r['Time Logged Text'] !== undefined ||
        r['Time Logged Rolled Up'] !== undefined ||
        r['Time Logged Rolled Up Text'] !== undefined ||
        r['Time Spent'] !== undefined ||
        (typeof r.timeLoggedMinutes === 'number' && r.timeLoggedMinutes > 0) ||
        (typeof r.timeLoggedRolledUpMinutes === 'number' && r.timeLoggedRolledUpMinutes > 0))
  )

  // 1. Indexar tareas por ID y contar subtareas presentes en el mismo CSV
  const rowById = new Map()
  const childrenByParentId = new Map()

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const tid = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    if (tid) rowById.set(tid, row)
  }

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const tid = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    const pid = normalizeTaskId(row['Parent ID'] ?? row.parent_id ?? row.parentTaskId)
    if (pid && pid !== tid && rowById.has(pid)) {
      if (!childrenByParentId.has(pid)) {
        childrenByParentId.set(pid, [])
      }
      childrenByParentId.get(pid).push(row)
    }
  }

  // 2. Pre-calcular minutos directos y acumulados por padre para todas las escuadras sin doble conteo
  const directMinutesByRow = new WeakMap()
  const rolledMinutesByRow = new WeakMap()
  const childrenDirectSumByParentId = new Map()

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    if (!hasAnyTimeColumnInRows) {
      directMinutesByRow.set(row, 0)
      rolledMinutesByRow.set(row, 0)
      continue
    }
    const parsedDirect = parseClickUpDurationToMinutes(
      row['Time Logged'] ?? row['Time Logged Text'] ?? row['Time Spent']
    )
    const directMin =
      parsedDirect > 0
        ? parsedDirect
        : typeof row.timeLoggedMinutes === 'number' && row.timeLoggedMinutes > 0
          ? row.timeLoggedMinutes
          : 0
    const parsedRolled = parseClickUpDurationToMinutes(
      row['Time Logged Rolled Up'] ?? row['Time Logged Rolled Up Text']
    )
    const rolledMin =
      parsedRolled > 0
        ? parsedRolled
        : typeof row.timeLoggedRolledUpMinutes === 'number' && row.timeLoggedRolledUpMinutes > 0
          ? row.timeLoggedRolledUpMinutes
          : 0
    directMinutesByRow.set(row, directMin)
    rolledMinutesByRow.set(row, rolledMin)

    const tid = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    const pid = normalizeTaskId(row['Parent ID'] ?? row.parent_id ?? row.parentTaskId)
    if (pid && pid !== tid && rowById.has(pid)) {
      childrenDirectSumByParentId.set(
        pid,
        (childrenDirectSumByParentId.get(pid) || 0) + directMin
      )
    }
  }

  const officialSprintRows = []
  const incongruentTasks = []

  // 3. Enriquecer cada fila con flags de subtareas, módulo, horas efectivas e incongruencias
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue

    // Re-sincronizar metadatos de Assignee descontando Aprobador MR en co-asignaciones
    const syncedAssignees = parseAndCapitalizeAssignees(
      row['Assignee'],
      row['Aprobador MR (users)'] ?? row['Aprobador MR'] ?? row['Aprobador'] ?? row.approver ?? ''
    )
    row['Assignee'] = syncedAssignees.normalizedFieldText
    row.primaryAssignee = syncedAssignees.primaryAssignee
    row.coAssigneesCount = syncedAssignees.coAssigneesCount
    row.allAssignees = syncedAssignees.allAssignees

    const tid = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    const pid = normalizeTaskId(row['Parent ID'] ?? row.parent_id ?? row.parentTaskId)
    const childRows = tid ? childrenByParentId.get(tid) || [] : []

    row.hasSubtasksInCsv = childRows.length > 0
    row.subtasksInCsvCount = childRows.length

    // Completar Parent Name y Parent URL si el padre existe dentro del mismo CSV
    if (pid) {
      const parentRow = rowById.get(pid)
      if (parentRow && (!row['Parent Name'] || !String(row['Parent Name']).trim())) {
        row['Parent Name'] = String(
          parentRow['Task Name'] ?? parentRow.task_name ?? ''
        ).trim()
      }
      if (!row['Parent URL'] || !/^https?:\/\//i.test(String(row['Parent URL']))) {
        row['Parent URL'] = buildClickUpTaskUrl(pid)
      }
    }

    const parentNameClean = String(row['Parent Name'] ?? row.parentEpicName ?? '').trim()
    const inferredMod = extractModuleFromTaskName(row['Task Name'] ?? row.task_name ?? '')
    row.inferredModule = inferredMod
    row.moduleName = pid && parentNameClean ? parentNameClean : inferredMod

    // Consolidación horaria neta padre-hijo + Rolled Up sin doble conteo para todas las escuadras
    if (hasAnyTimeColumnInRows) {
      const directMin = directMinutesByRow.get(row) || 0
      const rolledMin = rolledMinutesByRow.get(row) || 0
      const hasChildren = childRows.length > 0
      let effectiveMin = 0

      if (!hasChildren) {
        effectiveMin = directMin > 0 ? directMin : rolledMin
      } else {
        const childrenSum = childrenDirectSumByParentId.get(tid) || 0
        if (childrenSum === 0) {
          effectiveMin = directMin > 0 ? directMin : rolledMin
        } else if (directMin === 0) {
          effectiveMin =
            rolledMin > childrenSum + 2 ? Math.max(0, rolledMin - childrenSum) : 0
        } else if (
          rolledMin > directMin &&
          Math.abs(rolledMin - (directMin + childrenSum)) <= 2
        ) {
          effectiveMin = directMin
        } else if (directMin >= childrenSum) {
          effectiveMin = Math.max(0, directMin - childrenSum)
        } else {
          effectiveMin = directMin
        }
      }

      row.timeLoggedMinutes = Math.round(directMin * 100) / 100
      row.timeLoggedRolledUpMinutes = Math.round(rolledMin * 100) / 100
      row.effectiveTimeLoggedMinutes = Math.round(effectiveMin * 100) / 100
    } else {
      row.timeLoggedMinutes = 0
      row.timeLoggedRolledUpMinutes = 0
      row.effectiveTimeLoggedMinutes = 0
    }

    // Diagnóstico adicional de Data Inconclusa (sin Task ID o sin Task Name ni Status)
    const missingIdentityOrStatus =
      !tid ||
      !String(row['Task Name'] ?? '').trim() ||
      !String(row['Status'] ?? '').trim()

    if (missingIdentityOrStatus && row.isOfficialSprintTask !== false) {
      row.isOfficialSprintTask = false
      row.incongruenceType = 'DATA_INCONCLUSA'
      row.incongruenceLabel = 'Data Inconclusa en CSV'
    }

    row.isIncongruent = row.isOfficialSprintTask === false

    if (row.isIncongruent) {
      incongruentTasks.push(row)
    } else {
      officialSprintRows.push(row)
    }
  }

  return {
    allRows: rows,
    officialSprintRows,
    incongruentTasks,
  }
}

// ============================================================================
// 5. FLUJO PRINCIPAL DE PARSEO E INGESTA (`parseAndPruneCsv`)
// ============================================================================

/**
 * Procesa internamente la salida de `Papa.parse` aplicando todas las políticas de
 * Dominio e Infraestructura en `O(N)`.
 *
 * @param {Object} parsedResult - Salida cruda de `Papa.parse`
 * @param {Object} [options={}] - `{ squadId, activeSprintHint, targetSprintName, sprintName, previousRows, fileName }`
 * @returns {Object} Paquete completo de ingesta homologada
 */
function processParsedCsvResult(parsedResult, options = {}) {
  resetGlobalIngestionState()

  const effectiveParsedResult = parsedResult
  const integrity = validateCsvIntegrity(effectiveParsedResult)

  if (typeof options?.rawCsvText === 'string') {
    const quoteScan = detectUnclosedMultilineQuotes(options.rawCsvText)
    if (quoteScan.hasUnclosedQuote) {
      throw new Error(
        `Descarga incompleta o estructura CSV rota cerca de la línea #${quoteScan.openedAtLine || 1} (comillas multilínea sin cerrar por posible corte de internet o edición manual truncada).`
      )
    }
  }

  if (!integrity.isValid) {
    throw new Error(
      integrity.error || 'El archivo CSV proporcionado es inválido o corrupto.'
    )
  }

  const rawHeaders = integrity.columns
  const exportFormat = detectCsvExportFormat(rawHeaders)

  const errorsByRowIndex = new Map()
  if (Array.isArray(effectiveParsedResult.errors)) {
    for (const err of effectiveParsedResult.errors) {
      if (typeof err?.row === 'number') {
        if (!errorsByRowIndex.has(err.row)) {
          errorsByRowIndex.set(err.row, [])
        }
        errorsByRowIndex.get(err.row).push(err)
      }
    }
  }

  // 1. Poda temprana, purga quirúrgica (Regla 5) y deduplicación por Task ID (Regla 6) fila a fila O(N)
  const prunedRows = []
  const corruptShiftedItems = []
  const duplicateTaskItems = []
  const seenTaskIdEntryMap = new Map()

  for (let i = 0; i < effectiveParsedResult.data.length; i++) {
    const rawRow = effectiveParsedResult.data[i]
    if (!rawRow || typeof rawRow !== 'object') continue

    const cleanRow = sanitizeAndPruneClickUpRow(rawRow, {
      ...options,
      exportFormat,
    })

    const hasMeaningfulContent = Object.entries(cleanRow).some(
      ([key, val]) =>
        !INTERNAL_SYNTHETIC_ROW_FIELDS.includes(key) &&
        (Array.isArray(val)
          ? val.length > 0
          : val !== '' && val !== null && val !== undefined)
    )

    if (!hasMeaningfulContent) continue

    const approxLineNumber = i + 2
    const rowEval = evaluateRowStructuralCorruption(
      rawRow,
      cleanRow,
      approxLineNumber,
      errorsByRowIndex.get(i) || []
    )

    // REGLA 5: Excluir al 100% filas con columnas desplazadas o sin Task ID / Task Name / Status válidos
    if (rowEval.isCorruptRow) {
      corruptShiftedItems.push({
        lineNumber: approxLineNumber,
        rawTaskIdPreview: rowEval.rawTaskIdPreview,
        rawTaskNamePreview: rowEval.rawTaskNamePreview,
        rawStatusPreview: rowEval.rawStatusPreview,
        reason: rowEval.reason,
      })
      continue
    }

    const taskId = String(cleanRow['Task ID'] || '').trim()
    if (taskId) {
      const lowTid = taskId.toLowerCase()
      // REGLA 6: Consolidar en memoria filas repetidas con el mismo Task ID dentro del mismo CSV
      if (seenTaskIdEntryMap.has(lowTid)) {
        const existingEntry = seenTaskIdEntryMap.get(lowTid)
        mergeDuplicateTaskRowInMemory(existingEntry.row, cleanRow)
        duplicateTaskItems.push({
          taskId,
          taskName: String(cleanRow['Task Name'] || existingEntry.row['Task Name'] || '').trim(),
          firstLineNumber: existingEntry.lineNumber,
          duplicateLineNumber: approxLineNumber,
        })
        continue
      }
      seenTaskIdEntryMap.set(lowTid, { row: cleanRow, lineNumber: approxLineNumber })
      globalTaskIdCache.set(taskId, cleanRow)
    }

    prunedRows.push(cleanRow)

    if (Array.isArray(cleanRow.tags)) {
      for (const tag of cleanRow.tags) {
        if (tag) globalTagDictionary.add(String(tag).trim())
      }
    }

    if (Array.isArray(cleanRow.allAssignees)) {
      for (const personName of cleanRow.allAssignees) {
        const normUser = personName.toLowerCase()
        if (!globalUserDictionary.has(normUser)) {
          globalUserDictionary.set(normUser, {
            name: personName,
            normalizedName: normUser,
            occurrences: 1,
            columnOccurrences: { Assignee: 1 },
          })
        } else {
          const entry = globalUserDictionary.get(normUser)
          entry.occurrences += 1
          entry.columnOccurrences.Assignee =
            (entry.columnOccurrences.Assignee || 0) + 1
        }
      }
    }
  }

  // REGLA 1.B / REGLA 5: Bloquear si existe corrimiento horizontal masivo de columnas (ej. guardado dañado en Excel post-Task Content)
  const totalEvaluatedRows = prunedRows.length + corruptShiftedItems.length
  const corruptRowRatio =
    totalEvaluatedRows > 0 ? corruptShiftedItems.length / totalEvaluatedRows : 0

  if (
    corruptShiftedItems.length > 0 &&
    (corruptRowRatio >= 0.2 ||
      (totalEvaluatedRows <= 10 && corruptShiftedItems.length >= 2))
  ) {
    const firstShifted = corruptShiftedItems[0]
    throw new Error(
      `Se detectó desplazamiento horizontal de columnas en ${corruptShiftedItems.length} de ${totalEvaluatedRows} filas (ej. línea #${firstShifted?.lineNumber || 2}: ${firstShifted?.reason || 'columnas corridas después de Task Content'}). Exporta el CSV original desde ClickUp sin guardarlo en Excel.`
    )
  }

  // REGLA 4: Bloquear Sprint Fantasma (0 tareas válidas tras sanitización y purga quirúrgica)
  if (prunedRows.length === 0) {
    throw new Error(
      'El archivo CSV no contiene tareas válidas utilizables tras descartar filas vacías o corruptas (Sprint Fantasma / 0 tareas válidas).'
    )
  }

  // 2. Resolución de Sprint activo + herencia para filas sin Sprint explícito
  const sprintHint =
    options?.activeSprintHint ||
    options?.targetSprintName ||
    options?.sprintName ||
    ''

  const injectionResult = injectSprintIntoEmptyRows(prunedRows, {
    ...options,
    activeSprintHint: sprintHint,
  })

  const sprintMeta = extractSprintNameAndRange(prunedRows, {
    activeSprintHint: sprintHint,
  })

  const detectedSprintName =
    sprintHint ||
    injectionResult.dominantSprintName ||
    sprintMeta.sprintName ||
    extractSprintNameFromClickUpRows(prunedRows)

  globalSprintMetadataCache.set('detectedSprintName', detectedSprintName)
  globalSprintMetadataCache.set('exportFormat', exportFormat)
  globalSprintMetadataCache.set('rowCount', prunedRows.length)
  globalSprintMetadataCache.set('injectedSprintCount', injectionResult.injectedCount)

  // 3. Árbol jerárquico de 2 fases + aislamiento por Squad de origen + consolidación de subtareas, horas App Web e Incongruencias
  const hierarchyRows = enrichRowsWithHierarchy(prunedRows, {
    targetSprintName: detectedSprintName,
    squadId: options?.squadId || options?.productId || '',
    productId: options?.productId || options?.squadId || '',
    squadName: options?.squadName || options?.squad || '',
  })
  const consolidated = consolidateHierarchyAndAppWebHours(hierarchyRows, options)

  // REGLA 4: Exigir al menos 1 tarea oficial válida para el Sprint
  if (consolidated.officialSprintRows.length === 0) {
    throw new Error(
      'El 100% de las filas del archivo quedó descartado por identidad incompleta o incongruencia estructural (0 tareas oficiales válidas).'
    )
  }

  prunedRows.splice(0, prunedRows.length, ...consolidated.allRows)

  // 4. Construir listado limpio de columnas activas (excluyendo 'Due Date' y textos pesados)
  const hasTagsColumn = rawHeaders.some(
    (col) => col && sanitizeCsvHeaderName(col).toLowerCase() === 'tags'
  )

  const cleanColumns = rawHeaders.filter((col) => {
    if (!col || isAdministrativelyExcludedHeader(col)) return false
    const lower = sanitizeCsvHeaderName(col).toLowerCase()
    return (
      lower !== 'task content' &&
      lower !== 'content' &&
      lower !== 'latest comment' &&
      lower !== 'comment'
    )
  })

  const normalizedColumns = Array.from(
    new Set(
      cleanColumns.map((col) => {
        if (col.toLowerCase() === 'tags') return 'tags'
        if (isTaskTypeColumnHeader(col)) return 'Task Type'
        if (col.toLowerCase() === 'creado por') return 'Created By'
        return col
      })
    )
  )

  // Adjuntar metadatos no enumerables al arreglo prunedRows para conciliación semanal automática
  Object.defineProperty(prunedRows, '__csvRawHeaders', {
    value: Object.freeze([...rawHeaders]),
    enumerable: false,
    configurable: true,
  })
  Object.defineProperty(prunedRows, '__exportFormat', {
    value: exportFormat,
    enumerable: false,
    configurable: true,
  })
  Object.defineProperty(prunedRows, 'incongruentTasks', {
    value: consolidated.incongruentTasks,
    enumerable: false,
    configurable: true,
  })

  // 5. Generar auditoría ligera de ingesta para el banner superior intacto
  const ingestionAudit = buildIngestionAuditFromRows(prunedRows, {
    rawColumns: rawHeaders,
    rawRowCount: Array.isArray(effectiveParsedResult.data)
      ? effectiveParsedResult.data.length
      : prunedRows.length,
    previousRows: options?.previousRows,
    fileName: options?.fileName,
    detectedSprintName,
    corruptRowsPurged: {
      count: corruptShiftedItems.length,
      lineNumbers: corruptShiftedItems.map((item) => item.lineNumber),
      items: corruptShiftedItems.slice(0, 60),
    },
    duplicateTaskIdsConsolidated: {
      count: duplicateTaskItems.length,
      taskIds: Array.from(new Set(duplicateTaskItems.map((item) => item.taskId))),
      items: duplicateTaskItems.slice(0, 60),
    },
  })

  Object.defineProperty(prunedRows, 'ingestionAudit', {
    value: ingestionAudit,
    enumerable: false,
    configurable: true,
  })
  Object.defineProperty(prunedRows, 'hasRequirementDates', {
    value: Boolean(ingestionAudit.hasRequirementDates),
    enumerable: false,
    configurable: true,
  })
  Object.defineProperty(prunedRows, 'hasTimeLoggedData', {
    value: Boolean(ingestionAudit.hasTimeLoggedData),
    enumerable: false,
    configurable: true,
  })
  Object.defineProperty(prunedRows, 'hasQaColumns', {
    value: Boolean(ingestionAudit.hasQaColumns),
    enumerable: false,
    configurable: true,
  })

  return {
    prunedRows,
    officialSprintRows: consolidated.officialSprintRows,
    incongruentTasks: consolidated.incongruentTasks,
    exportFormat,
    detectedSprintName,
    sprintMeta,
    columns: normalizedColumns,
    rawHeaders,
    hasTagsColumn,
    hasRequirementDates: Boolean(ingestionAudit.hasRequirementDates),
    hasTimeLoggedData: Boolean(ingestionAudit.hasTimeLoggedData),
    hasQaColumns: Boolean(ingestionAudit.hasQaColumns),
    ingestionAudit,
    csvExportProfile: ingestionAudit.csvExportProfile,
    qualityKpiFieldsAudit: ingestionAudit.qualityKpiFieldsAudit,
    rowCount: prunedRows.length,
  }
}

/**
 * Re-procesa en caliente las filas de un Sprint previamente guardado en `localStorage`
 * o Cloud Firestore aplicando las reglas vigentes de jerarquía, Nomenclatura Agile
 * Estándar, enlaces directos y consolidación horaria de `'App Web'`.
 *
 * @param {Array<Object>} [storedRows=[]] - Filas almacenadas del Sprint
 * @param {Object} [options={}] - Opciones (`squadId`, `activeSprintHint`, `targetSprintName`, `sprintName`)
 * @returns {Array<Object>} Filas re-evaluadas al 100%
 */
export function reprocessStoredSprintRows(storedRows = [], options = {}) {
  if (!Array.isArray(storedRows) || storedRows.length === 0) return []

  const cleanedRows = []
  for (let i = 0; i < storedRows.length; i++) {
    const raw = storedRows[i]
    if (!raw || typeof raw !== 'object') continue

    const clone = { ...raw }
    if (!clone['Status'] && (clone['Estado'] || clone.estado || clone.status)) {
      clone['Status'] = clone['Estado'] ?? clone.estado ?? clone.status
    }
    if (clone.assigneeInherited) {
      clone['Assignee'] = ''
      delete clone.primaryAssignee
      delete clone.coAssigneesCount
      delete clone.allAssignees
      delete clone.assigneeInherited
    }
    if (clone.sprintInherited) {
      clone['Sprints'] = ''
      if ('Sprint' in clone) clone['Sprint'] = ''
      if ('sprints' in clone) clone['sprints'] = ''
      delete clone.sprintInherited
    }

    for (const synthKey of [
      'isEpic',
      'parentEpicId',
      'parentEpicName',
      'parentTaskId',
      'hierarchyDepth',
      'descendantIds',
      'descendantCount',
      'isOfficialSprintTask',
      'isForeignSquadTask',
      'foreignSquadFamily',
      'foreignSquadLabel',
      'foreignOriginReason',
      'isIncongruent',
      'incongruenceType',
      'incongruenceLabel',
      'clickupPath',
      'hasSubtasksInCsv',
      'subtasksInCsvCount',
      'effectiveTimeLoggedMinutes',
      'requirementDurationDays',
      'hasInvertedQaDates',
    ]) {
      delete clone[synthKey]
    }

    const sanitized = sanitizeAndPruneClickUpRow(clone, options)
    if (
      Object.prototype.hasOwnProperty.call(raw, 'rawTaskType') &&
      !String(raw.rawTaskType ?? '').trim()
    ) {
      sanitized.rawTaskType = ''
    }

    if (
      (!Array.isArray(sanitized.appVersions) || sanitized.appVersions.length === 0) &&
      Array.isArray(raw.appVersions) &&
      raw.appVersions.length > 0
    ) {
      sanitized.appVersions = [...raw.appVersions]
    }
    if (!sanitized.versionLabel && raw.versionLabel) {
      sanitized.versionLabel = raw.versionLabel
    }
    if (!sanitized.platform && raw.platform) {
      sanitized.platform = raw.platform
    }

    cleanedRows.push(sanitized)
  }

  if (cleanedRows.length === 0) return []

  const hasExplicitSprintValues = cleanedRows.some(
    (r) => !isSprintValueEmpty(r['Sprints'] ?? r['Sprint'] ?? r['sprints'])
  )
  const sprintOptions = hasExplicitSprintValues ? options : {}
  const injectionResult = injectSprintIntoEmptyRows(cleanedRows, sprintOptions)
  const detectedSprintName = hasExplicitSprintValues
    ? options?.activeSprintHint ||
    options?.targetSprintName ||
    options?.sprintName ||
    injectionResult.dominantSprintName ||
    extractSprintNameFromClickUpRows(cleanedRows)
    : extractSprintNameFromClickUpRows(cleanedRows)

  const hierarchyRows = enrichRowsWithHierarchy(cleanedRows, {
    targetSprintName: detectedSprintName,
    squadId: options?.squadId || options?.productId || '',
    productId: options?.productId || options?.squadId || '',
    squadName: options?.squadName || options?.squad || '',
  })
  const consolidated = consolidateHierarchyAndAppWebHours(hierarchyRows, options)
  const enrichedRows = consolidated.allRows

  const priorAudit =
    options?.previousAudit ||
    options?.existingAudit ||
    storedRows?.ingestionAudit ||
    null
  const preservedRawHeaders =
    Array.isArray(priorAudit?.detectedHeaders) && priorAudit.detectedHeaders.length > 0
      ? priorAudit.detectedHeaders
      : Array.isArray(storedRows?.__csvRawHeaders) && storedRows.__csvRawHeaders.length > 0
        ? storedRows.__csvRawHeaders
        : undefined
  const autoIngestionAudit = buildIngestionAuditFromRows(enrichedRows, {
    rawColumns: preservedRawHeaders,
    savedHeaderMeta: options?.savedHeaderMeta || priorAudit?.headerMeta || null,
    fileName: options?.fileName || priorAudit?.fileName || '',
    detectedSprintName,
    preservedAvailabilityFlags: priorAudit
      ? {
          hasRequirementDates: priorAudit.hasRequirementDates,
          hasTimeLoggedData: priorAudit.hasTimeLoggedData,
          hasQaColumns: priorAudit.hasQaColumns,
        }
      : null,
  })

  if (Array.isArray(preservedRawHeaders) && preservedRawHeaders.length > 0) {
    Object.defineProperty(enrichedRows, '__csvRawHeaders', {
      value: Object.freeze([...preservedRawHeaders]),
      enumerable: false,
      configurable: true,
    })
  }
  Object.defineProperty(enrichedRows, 'ingestionAudit', {
    value: autoIngestionAudit,
    enumerable: false,
    configurable: true,
  })
  Object.defineProperty(enrichedRows, 'hasRequirementDates', {
    value: Boolean(autoIngestionAudit.hasRequirementDates),
    enumerable: false,
    configurable: true,
  })
  Object.defineProperty(enrichedRows, 'hasTimeLoggedData', {
    value: Boolean(autoIngestionAudit.hasTimeLoggedData),
    enumerable: false,
    configurable: true,
  })
  Object.defineProperty(enrichedRows, 'hasQaColumns', {
    value: Boolean(autoIngestionAudit.hasQaColumns),
    enumerable: false,
    configurable: true,
  })
  Object.defineProperty(enrichedRows, 'incongruentTasks', {
    value: consolidated.incongruentTasks,
    enumerable: false,
    configurable: true,
  })

  return enrichedRows
}

/**
 * Parsea, valida, poda `'Due Date'` y normaliza un CSV de ClickUp empleando `PapaParse`
 * (`header: true`, `skipEmptyLines: 'greedy'`).
 *
 * Soporta tanto cadenas CSV en memoria (síncrono, ideal para Web Workers) como
 * instancias `File` / `Blob` del navegador (Promesa asíncrona).
 *
 * @param {string|File|Blob} csvInput - Texto CSV crudo o archivo seleccionado
 * @param {Object} [options={}] - `{ squadId, activeSprintHint, targetSprintName, sprintName, previousRows, fileName }`
 * @returns {Object|Promise<Object>} Payload homologado `{ prunedRows, incongruentTasks, exportFormat, detectedSprintName, columns, rowCount }`
 */
export function parseAndPruneCsv(csvInput, options = {}) {
  if (csvInput === null || csvInput === undefined) {
    throw new Error('No se recibió ningún contenido CSV para procesar.')
  }

  const papaConfig = {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => sanitizeCsvHeaderName(header),
  }

  if (typeof csvInput === 'string') {
    const trimmedInput = csvInput.replace(/^\uFEFF/, '').trim()
    if (!trimmedInput) {
      throw new Error('El archivo CSV está vacío o no contiene registros válidos.')
    }
    const parsedResult = Papa.parse(trimmedInput, papaConfig)
    return processParsedCsvResult(parsedResult, {
      ...options,
      rawCsvText: trimmedInput,
    })
  }

  if (typeof Blob !== 'undefined' && csvInput instanceof Blob) {
    return new Promise((resolve, reject) => {
      Papa.parse(csvInput, {
        ...papaConfig,
        complete: (results) => {
          try {
            resolve(processParsedCsvResult(results, options))
          } catch (validationError) {
            reject(validationError)
          }
        },
        error: (parseError) => {
          reject(
            new Error(
              `Error al leer el archivo CSV: ${parseError?.message || 'Formato irreconocible'}`
            )
          )
        },
      })
    })
  }

  throw new Error(
    'Formato de entrada CSV no soportado. Proporcione una cadena de texto o un archivo CSV válido.'
  )
}

// ============================================================================
// 6. CONCILIACIÓN VIERNES A VIERNES NO DESTRUCTIVA (`reconcileAndMergeWeeklyCsvRows`)
// ============================================================================

/**
 * Extrae la clave única determinista de indexación priorizando estrictamente `'Task ID'`.
 *
 * @param {Object} row - Fila de ClickUp
 * @param {number} fallbackIndex - Índice de respaldo
 * @returns {string}
 */
function resolveTaskIndexKey(row, fallbackIndex) {
  const taskId = normalizeTaskId(row?.['Task ID'] ?? row?.['task_id'] ?? row?.id ?? '')
  if (taskId) return `id:${taskId}`

  const customId = String(row?.['Custom ID'] ?? '').trim()
  if (customId) return `custom:${customId}`

  const taskName = String(row?.['Task Name'] ?? '').trim()
  if (taskName) return `name:${taskName.toLowerCase()}`

  return `row:${fallbackIndex}`
}

/**
 * Construye el conjunto normalizado de columnas efectivamente presentes en el corte
 * entrante del viernes para ejecutar actualizaciones parciales NO destructivas.
 *
 * @param {Array<string>|null} rawHeaderList - Lista de cabeceras del nuevo CSV
 * @param {Array<Object>} incomingRows - Filas entrantes de respaldo
 * @returns {Set<string>|null} Conjunto en minúsculas de claves autorizadas para sobreescribir
 */
function registerBilingualHeaderAliases(normalizedSet, rawHeader) {
  const clean = sanitizeCsvHeaderName(rawHeader)
  if (clean && isDueDateHeader(clean)) {
    normalizedSet.add('duedate')
  }
  if (!clean || isAdministrativelyExcludedHeader(clean)) return
  const low = clean.toLowerCase()
  const norm = normalizeHeaderKeyNoAccents(clean)
  normalizedSet.add(low)
  normalizedSet.add(norm)

  if (isTaskTypeColumnHeader(clean)) {
    normalizedSet.add('task type')
  }
  if (norm === 'status' || norm === 'estado') {
    normalizedSet.add('status')
    normalizedSet.add('estado')
  }
  if (norm === 'priority' || norm === 'prioridad') {
    normalizedSet.add('priority')
    normalizedSet.add('prioridad')
  }
  if (
    norm === 'task name' ||
    norm === 'name' ||
    norm === 'nombre' ||
    norm === 'nombre de tarea' ||
    norm === 'nombre de la tarea'
  ) {
    normalizedSet.add('task name')
  }
  if (norm === 'task id' || norm === 'id de tarea') {
    normalizedSet.add('task id')
  }
  if (
    norm === 'assignee' ||
    norm === 'assignees' ||
    norm === 'persona asignada' ||
    norm === 'personas asignadas' ||
    norm === 'responsable'
  ) {
    normalizedSet.add('assignee')
  }
  if (norm === 'start date' || norm === 'fecha de inicio' || norm === 'fecha inicio') {
    normalizedSet.add('start date')
    normalizedSet.add('fecha de inicio')
  }
  if (
    norm === 'fecha de fin (des) (date)' ||
    norm === 'fecha de fin (des)' ||
    norm.startsWith('fecha de fin (des)')
  ) {
    normalizedSet.add('fecha de fin (des) (date)')
    normalizedSet.add('fecha de fin (des)')
  }
  if (
    norm === 'complejidad (drop down)' ||
    norm === 'complejidad (dropdown)' ||
    norm === 'complejidad' ||
    norm === 'complexity'
  ) {
    normalizedSet.add('complejidad (drop down)')
    normalizedSet.add('complejidad')
  }
  if (
    norm === 'aprobador mr (users)' ||
    norm === 'aprobador mr' ||
    norm === 'aprobador'
  ) {
    normalizedSet.add('aprobador mr (users)')
    normalizedSet.add('aprobador mr')
  }
  if (norm === 'creado por' || norm === 'created by') {
    normalizedSet.add('created by')
    normalizedSet.add('creado por')
  }
  if (norm === 'sprint' || norm === 'sprints') {
    normalizedSet.add('sprints')
    normalizedSet.add('sprint')
  }
  if (isRequirementStartDateHeader(clean)) {
    normalizedSet.add('requirementstartdate')
  }
  if (isRequirementEndDateHeader(clean)) {
    normalizedSet.add('requirementenddate')
  }
  const qaCanonicalKey = resolveQaVisibleFieldKey(clean)
  if (qaCanonicalKey) {
    normalizedSet.add(qaCanonicalKey.toLowerCase())
  }
}

function buildPresentIncomingHeadersSet(rawHeaderList, incomingRows) {
  const sourceHeaders = Array.isArray(rawHeaderList) && rawHeaderList.length > 0
    ? rawHeaderList
    : Array.isArray(incomingRows?.__csvRawHeaders) && incomingRows.__csvRawHeaders.length > 0
      ? incomingRows.__csvRawHeaders
      : null

  if (!sourceHeaders) {
    return null
  }

  const normalizedSet = new Set()
  for (const rawHeader of sourceHeaders) {
    registerBilingualHeaderAliases(normalizedSet, rawHeader)
  }

  return normalizedSet
}

/**
 * Concilia y fusiona de manera NO destructiva el corte anterior del Sprint con el
 * nuevo CSV cargado el viernes siguiente, indexando en `O(N)` por `'Task ID'`:
 *
 *   1. Indexa `previousRows` por `'Task ID'`.
 *   2. Si la tarea ya existía el viernes anterior, actualiza **ÚNICAMENTE** las
 *      columnas presentes en `newHeaders` (o presentes explícitamente en la fila
 *      entrante). Así, si el Viernes 1 se subió `'TODAS_LAS_COLUMNAS'` (con `tags`,
 *      `Parent ID`, `Date Created`, `Space`, `List`) y el Viernes 2 se sube
 *      `'SOLO_VISIBLES'`, **jamás se borran** los `tags`, el `Parent ID` ni el
 *      `Date Created` históricos de esa tarea.
 *   3. Registra trazabilidad de auditoría: `previousStatus`, `statusChangedOnUpdate: boolean`
 *      y `updatedAtCorte` (junto con `lastReconciledAt` por retrocompatibilidad).
 *   4. Anexa las tareas nuevas incorporadas en el corte del viernes (`newTasksAddedCount`)
 *      y conserva las tareas previas que no vengan en un corte parcial.
 *   5. Retorna `{ mergedRows, updatedTasksCount, statusChangedCount, newTasksAddedCount }`.
 *
 * @param {Array<Object>} [previousRows=[]] - Filas almacenadas del corte previo del Sprint
 * @param {Array<Object>} [newFridayRows=[]] - Filas entrantes del nuevo corte semanal
 * @param {Array<string>|Object} [newHeaders=null] - Cabeceras presentes en el nuevo CSV (o `options` por compatibilidad)
 * @param {Object} [maybeOptions={}] - Opciones adicionales (`targetSprintName`, `activeSprintHint`, `squadId`)
 * @returns {{
 *   mergedRows: Array<Object>,
 *   updatedTasksCount: number,
 *   statusChangedCount: number,
 *   newTasksAddedCount: number
 * }}
 */
export function reconcileAndMergeWeeklyCsvRows(
  previousRows = [],
  newFridayRows = [],
  newHeaders = null,
  maybeOptions = {}
) {
  const safePrevious = Array.isArray(previousRows) ? previousRows : []
  const safeIncoming = Array.isArray(newFridayRows) ? newFridayRows : []
  const reconciliationIso = new Date().toISOString()

  const explicitHeadersArg = Array.isArray(newHeaders) ? newHeaders : null
  const options =
    newHeaders && typeof newHeaders === 'object' && !Array.isArray(newHeaders)
      ? newHeaders
      : maybeOptions || {}

  const targetSprintName =
    options.activeSprintHint || options.targetSprintName || options.sprintName || ''

  const globalIncomingHeaderSet = buildPresentIncomingHeadersSet(
    explicitHeadersArg || options.newHeaders || options.headers || null,
    safeIncoming
  )

  // 1. Indexar tareas del corte anterior por 'Task ID' preservando todas sus columnas
  const previousMap = new Map()
  const orderedPreviousKeys = []

  for (let i = 0; i < safePrevious.length; i++) {
    const rawPrev = safePrevious[i]
    if (!rawPrev || typeof rawPrev !== 'object') continue
    const hadExplicitTagsInPrev = Array.isArray(rawPrev.tags) && rawPrev.tags.length > 0
    const cleanPrev = sanitizeAndPruneClickUpRow(rawPrev, options)
    if (hadExplicitTagsInPrev && cleanPrev.tags.length === 0) {
      cleanPrev.tags = [...rawPrev.tags]
    }
    const key = resolveTaskIndexKey(cleanPrev, i)
    if (!previousMap.has(key)) {
      orderedPreviousKeys.push(key)
    }
    previousMap.set(key, cleanPrev)
  }

  let updatedTasksCount = 0
  let statusChangedCount = 0
  let newTasksAddedCount = 0

  const resultMap = new Map()
  const matchedPreviousKeys = new Set()
  const processedIncomingKeys = new Set()

  // 2. Conciliar filas entrantes contra el índice previo de forma NO destructiva
  for (let j = 0; j < safeIncoming.length; j++) {
    const rawIncoming = safeIncoming[j]
    if (!rawIncoming || typeof rawIncoming !== 'object') continue

    // Capturar qué columnas venían realmente en el objeto crudo antes de valores por defecto
    const rawRowOwnLowerKeys = new Set()
    for (const k of Object.keys(rawIncoming)) {
      if (INTERNAL_SYNTHETIC_ROW_FIELDS.includes(k)) continue
      registerBilingualHeaderAliases(rawRowOwnLowerKeys, k)
    }

    const cleanIncoming = sanitizeAndPruneClickUpRow(rawIncoming, options)
    const key = resolveTaskIndexKey(cleanIncoming, safePrevious.length + j)
    if (processedIncomingKeys.has(key)) continue
    processedIncomingKeys.add(key)

    if (previousMap.has(key)) {
      const existingTask = previousMap.get(key)
      matchedPreviousKeys.add(key)

      const allowedLowerCols = globalIncomingHeaderSet || rawRowOwnLowerKeys
      const baselineStatus = String(existingTask['Status'] ?? '').trim().toLowerCase()
      const incomingHasStatus = allowedLowerCols.has('status')
      const latestStatus = incomingHasStatus
        ? String(cleanIncoming['Status'] ?? '').trim().toLowerCase()
        : baselineStatus

      const hasStatusChanged =
        Boolean(baselineStatus || latestStatus) && baselineStatus !== latestStatus

      // Partir de una copia íntegra de la tarea previa para NO borrar columnas ausentes en newHeaders
      const mergedTask = { ...existingTask }

      for (const [incKey, incVal] of Object.entries(cleanIncoming)) {
        if (INTERNAL_SYNTHETIC_ROW_FIELDS.includes(incKey)) continue
        const lowKey = incKey.toLowerCase()
        if (!allowedLowerCols.has(lowKey)) {
          continue
        }

        // Si Sprints fue heredado sintéticamente en el nuevo corte pero el previo ya tenía Sprint explícito, preservar el explícito
        if (
          lowKey === 'sprints' &&
          rawIncoming.sprintInherited === true &&
          !isSprintValueEmpty(existingTask['Sprints']) &&
          existingTask.sprintInherited !== true
        ) {
          continue
        }

        mergedTask[incKey] = incVal
      }

      if (allowedLowerCols.has('requirementstartdate')) {
        mergedTask.requirementStartDate = cleanIncoming.requirementStartDate ?? ''
      }
      if (allowedLowerCols.has('requirementenddate')) {
        mergedTask.requirementEndDate = cleanIncoming.requirementEndDate ?? ''
      }
      if (
        'requirementStartDate' in mergedTask ||
        'requirementEndDate' in mergedTask
      ) {
        const reqS = parseClickUpDate(mergedTask.requirementStartDate)
        const reqE = parseClickUpDate(mergedTask.requirementEndDate)
        if (reqS && reqE) {
          const reqDiff = (reqE.getTime() - reqS.getTime()) / 86400000
          mergedTask.requirementDurationDays =
            reqDiff < 0 ? 0 : Math.round(reqDiff * 100) / 100
        } else {
          mergedTask.requirementDurationDays = null
        }
      }

      // Actualizar metadatos derivados únicamente cuando su columna fuente vino en newHeaders
      if (allowedLowerCols.has('assignee')) {
        mergedTask.primaryAssignee = cleanIncoming.primaryAssignee
        mergedTask.coAssigneesCount = cleanIncoming.coAssigneesCount
        mergedTask.allAssignees = cleanIncoming.allAssignees
      }

      if (allowedLowerCols.has('task type')) {
        const incomingHadRawType = Boolean(
          String(cleanIncoming.rawTaskType ?? '').trim()
        )
        if (incomingHadRawType || !existingTask['Task Type']) {
          mergedTask['Task Type'] = cleanIncoming['Task Type']
          mergedTask.agileTaskType = cleanIncoming.agileTaskType
          mergedTask.rawTaskType = cleanIncoming.rawTaskType || existingTask.rawTaskType || ''
        }
      }

      // Preservar metadatos de versión y plataforma si el corte nuevo es SOLO_VISIBLES sin tags
      mergedTask.appVersions =
        allowedLowerCols.has('tags') &&
          Array.isArray(cleanIncoming.appVersions) &&
          cleanIncoming.appVersions.length > 0
          ? cleanIncoming.appVersions
          : existingTask.appVersions || []
      mergedTask.versionLabel =
        (allowedLowerCols.has('tags') && cleanIncoming.versionLabel) ||
        existingTask.versionLabel ||
        null
      mergedTask.platform =
        ((allowedLowerCols.has('tags') ||
          allowedLowerCols.has('plataforma') ||
          allowedLowerCols.has('platform')) &&
          cleanIncoming.platform) ||
        existingTask.platform ||
        null

      // Preservar / actualizar campos documentales ligeros exclusivos de App Web
      if (cleanIncoming.webHuContext) {
        mergedTask.webHuContext = cleanIncoming.webHuContext
      } else if (allowedLowerCols.has('task content') && !cleanIncoming.webHuContext) {
        delete mergedTask.webHuContext
      }
      if (cleanIncoming.webLatestComment) {
        mergedTask.webLatestComment = cleanIncoming.webLatestComment
      } else if (allowedLowerCols.has('latest comment') && !cleanIncoming.webLatestComment) {
        delete mergedTask.webLatestComment
      }
      if (Number(cleanIncoming.webCommentCount) > 0) {
        mergedTask.webCommentCount = cleanIncoming.webCommentCount
      } else if (allowedLowerCols.has('comments') && !cleanIncoming.webCommentCount) {
        delete mergedTask.webCommentCount
      }

      mergedTask.clickupUrl =
        cleanIncoming.clickupUrl ||
        existingTask.clickupUrl ||
        buildClickUpTaskUrl(mergedTask['Task ID'])

      mergedTask.previousStatus = baselineStatus || null
      mergedTask.statusChangedOnUpdate = hasStatusChanged
      mergedTask.updatedAtCorte = reconciliationIso
      mergedTask.lastReconciledAt = reconciliationIso

      resultMap.set(key, mergedTask)
      updatedTasksCount++
      if (hasStatusChanged) statusChangedCount++
    } else {
      const newTask = {
        ...cleanIncoming,
        previousStatus: null,
        statusChangedOnUpdate: false,
        addedOnWeeklyUpdate: true,
        updatedAtCorte: reconciliationIso,
        lastReconciledAt: reconciliationIso,
      }
      resultMap.set(key, newTask)
      newTasksAddedCount++
    }
  }

  // 3. Conservar intactas tareas previas cuando el corte sea parcial, o eliminarlas si se solicitó explícitamente (Regla 7)
  const shouldRemoveMissingPrevious = Boolean(
    options.removeMissingPreviousTasks === true ||
    options.reconciliationMode === 'replace_missing'
  )
  let removedTasksCount = 0

  for (const prevKey of orderedPreviousKeys) {
    if (!matchedPreviousKeys.has(prevKey)) {
      if (shouldRemoveMissingPrevious) {
        removedTasksCount++
        continue
      }
      const untouchedPrev = previousMap.get(prevKey)
      resultMap.set(prevKey, {
        ...untouchedPrev,
        statusChangedOnUpdate: false,
      })
    }
  }

  // 4. Re-ejecutar herencia de Sprint, árbol jerárquico y consolidación de horas sobre el lote fusionado
  const mergedArray = Array.from(resultMap.values())
  const sprintInjected = injectSprintIntoEmptyRows(mergedArray, {
    ...options,
    activeSprintHint: targetSprintName,
  })
  const effectiveSprint = targetSprintName || sprintInjected.dominantSprintName
  const hierarchyMerged = enrichRowsWithHierarchy(mergedArray, {
    targetSprintName: effectiveSprint,
    squadId: options?.squadId || options?.productId || '',
    productId: options?.productId || options?.squadId || '',
    squadName: options?.squadName || options?.squad || '',
  })
  const consolidated = consolidateHierarchyAndAppWebHours(hierarchyMerged, options)

  return {
    mergedRows: consolidated.allRows,
    updatedTasksCount,
    statusChangedCount,
    newTasksAddedCount,
    removedTasksCount,
  }
}

export const CsvIngestionAdapter = Object.freeze({
  parseAndPruneCsv,
  analyzeCsvPreIngestion,
  buildIngestionAuditFromRows,
  detectNestedMultiListLevel,
  detectCsvOriginSquad,
  reprocessStoredSprintRows,
  reconcileAndMergeWeeklyCsvRows,
  sanitizeAndPruneClickUpRow,
  consolidateHierarchyAndAppWebHours,
  detectCsvExportFormat,
  parseAndCapitalizeAssignees,
  capitalizeAssigneeName,
  extractModuleFromTaskName,
  extractAppVersions,
  extractTaskPlatform,
  normalizeTagsToTokenArray,
  cleanBracketedClickUpText,
  buildClickUpTaskUrl,
  isSprintValueEmpty,
  detectDominantSprint,
  injectSprintIntoEmptyRows,
  resetGlobalIngestionState,
  clearIngestionCaches,
  getUserDictionary,
  getUserDictionaryList,
  getIngestionCacheStats,
  registerIngestionResetHook,
  unregisterIngestionResetHook,
})
