/**
 * ============================================================================
 * Adaptador de Infraestructura: CsvIngestionAdapter.js
 * Capa: Infrastructure / CSV
 * Descripción:
 *   Motor de ingesta tipada, poda temprana de memoria, sanitización de formatos
 *   nativos de ClickUp y conciliación incremental ("Viernes a Viernes") de Sprints.
 *
 *   Responsabilidades Arquitectónicas:
 *   1. Parsear cadenas o archivos CSV mediante PapaParse con tolerancia a saltos
 *      de línea y espacios redundantes.
 *   2. Auditar la integridad estructural usando la política pura de Dominio.
 *   3. Podar administrativamente columnas prohibidas ('Due Date' #11).
 *   4. Normalizar 'tags' (#24) en arreglos limpios de tokens y eliminar corchetes
 *      residuales en campos de usuarios ('Assignee', 'Aprobador MR (users)',
 *      'Created By') y 'Sprints' (#26).
 *   5. Generar enlaces directos de trazabilidad hacia ClickUp mediante 'Task ID' (#13).
 *   6. Ejecutar la fusión y reconciliación semanal por 'Task ID' preservando
 *      trazabilidad de cambios de estado (previousStatus, statusChangedOnUpdate).
 * ============================================================================
 */

import Papa from 'papaparse'
import { omit } from 'lodash-es'
import {
  EXCLUDED_DOMAIN_COLUMNS,
  FIELD_UI_GROUPS,
  extractSprintNameFromClickUpRows,
  validateCsvIntegrity,
  isEpicMilestoneTask,
} from '../../domain/schema/clickupSchemaConstants.js'
import {
  enrichRowsWithHierarchy,
  normalizeTaskId,
  splitNormalizedIds,
} from '../../domain/schema/taskHierarchy.js'
import {
  analyzeCsvPreIngestion,
  buildIngestionAuditFromRows,
  formatSprintCsvBadgeText,
} from './csvIngestionValidator.js'

export {
  analyzeCsvPreIngestion,
  buildIngestionAuditFromRows,
  formatSprintCsvBadgeText,
}

/**
 * Workspace ID oficial del equipo Epic Technology en ClickUp.
 * Permite que los enlaces directos abran inmediatamente la tarea dentro
 * del workspace corporativo correcto sin errores de resolución.
 */
export const CLICKUP_DEFAULT_WORKSPACE_ID = '90131576816'

/**
 * URL base oficial de ClickUp para construir enlaces directos hacia cada tarea.
 */
export const CLICKUP_TASK_BASE_URL = `https://app.clickup.com/t/${CLICKUP_DEFAULT_WORKSPACE_ID}/`

/**
 * Conjunto de funciones hook registradas para ejecutar la limpieza de estado,
 * Maps, diccionarios de usuarios y cachés globales en memoria antes de cualquier nueva ingesta de CSV.
 */
const globalResetHooks = new Set()

/**
 * Diccionario global en memoria de usuarios/asignados detectados en la ingesta activa.
 * Clave: nombre normalizado -> Valor: metadata del usuario.
 */
const globalUserDictionary = new Map()

/**
 * Índice global en memoria de identificadores de tareas (Task ID) del corte activo.
 */
const globalTaskIdCache = new Map()

/**
 * Caché de metadatos del Sprint detectado en la ingesta actual.
 */
const globalSprintMetadataCache = new Map()

/**
 * Diccionario global de tags/etiquetas únicas presentes en el corte activo.
 */
const globalTagDictionary = new Set()

/**
 * Estructura de caché general para memoización y optimización de ingesta.
 */
const globalIngestionCache = new Map()

/**
 * Registra un hook de limpieza que se ejecutará de forma obligatoria y automatizada
 * cada vez que se inicie el parseo o ingesta de un nuevo archivo CSV.
 *
 * @param {Function} hook - Callback de limpieza síncrono
 */
export function registerIngestionResetHook(hook) {
  if (typeof hook === 'function') {
    globalResetHooks.add(hook)
  }
}

/**
 * Desregistra un hook de limpieza previamente registrado.
 *
 * @param {Function} hook - Callback a eliminar
 */
export function unregisterIngestionResetHook(hook) {
  globalResetHooks.delete(hook)
}

/**
 * Limpia y reinicia por completo cualquier caché, Map, diccionario de usuarios o
 * estructura global previa en memoria antes de procesar las filas de un nuevo CSV,
 * garantizando un aislamiento total entre cargas de sprints.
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
 * Alias semántico de limpieza de caché para conveniencia de integración.
 */
export function clearIngestionCaches() {
  resetGlobalIngestionState()
}

/**
 * Retorna una copia limpia del diccionario de usuarios del Sprint activo.
 *
 * @returns {Map<string, Object>} Copia aislada del diccionario de usuarios
 */
export function getUserDictionary() {
  return new Map(globalUserDictionary)
}

/**
 * Retorna la lista de usuarios únicos descubiertos en la carga activa.
 *
 * @returns {Array<Object>} Lista de usuarios normalizados
 */
export function getUserDictionaryList() {
  return Array.from(globalUserDictionary.values())
}

/**
 * Retorna métricas de telemetría de las estructuras de caché de ingesta.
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
 * Propiedades sintéticas inyectadas por el motor de ingesta y conciliación.
 * Se exportan para que el perfilador dinámico de esquemas no las confunda
 * con columnas personalizadas nuevas provenientes de ClickUp.
 */
export const INTERNAL_SYNTHETIC_ROW_FIELDS = Object.freeze([
  'clickupUrl',
  'previousStatus',
  'statusChangedOnUpdate',
  'lastReconciledAt',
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
  'incongruenceType',
  'incongruenceLabel',
  'clickupPath'
])

/**
 * Construye el enlace directo a la tarea en ClickUp a partir de su 'Task ID' (#13).
 *
 * @param {string|number|null|undefined} taskId - Identificador único de la tarea en ClickUp
 * @param {string} [workspaceId=CLICKUP_DEFAULT_WORKSPACE_ID] - ID del workspace
 * @returns {string} URL directa hacia ClickUp o cadena vacía si no existe ID válido
 */
export function buildClickUpTaskUrl(taskId, workspaceId = CLICKUP_DEFAULT_WORKSPACE_ID) {
  if (taskId === null || taskId === undefined) return ''
  const cleanId = String(taskId).trim().replace(/^#+/, '')
  if (!cleanId) return ''
  const base = workspaceId ? `https://app.clickup.com/t/${workspaceId}/` : CLICKUP_TASK_BASE_URL
  return `${base}${encodeURIComponent(cleanId)}`
}

/**
 * Limpia corchetes envolventes ('[' y ']') y comillas residuales que ClickUp
 * añade al exportar listas de usuarios o nombres de Sprints en formato CSV.
 * Conserva intactos los paréntesis internos (ej. rangos de fechas en Sprints).
 *
 * Ejemplo:
 *   "[Juan Pérez, Ana Gómez]" -> "Juan Pérez, Ana Gómez"
 *   "[Sprint 14 (01/11 - 15/11)]" -> "Sprint 14 (01/11 - 15/11)"
 *   "[]" -> ""
 *
 * @param {unknown} rawValue - Valor crudo exportado por ClickUp
 * @returns {string} Cadena limpia sin corchetes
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
 * Normaliza el campo 'tags' (#24) convirtiendo cadenas con o sin corchetes
 * en un arreglo inmutable y deduplicado de tokens limpios.
 *
 * Ejemplo:
 *   "[backend, prioridad-alta, qa]" -> ["backend", "prioridad-alta", "qa"]
 *   "[]" o "" -> []
 *
 * @param {unknown} rawTags - Valor crudo de la columna 'tags'
 * @returns {Array<string>} Arreglo de etiquetas normalizadas
 */
export function normalizeTagsToTokenArray(rawTags) {
  if (rawTags === null || rawTags === undefined || rawTags === '') {
    return []
  }

  if (Array.isArray(rawTags)) {
    const cleanArray = rawTags
      .map((tag) =>
        String(tag ?? '')
          .replace(/[\[\]]/g, '')
          .replace(/^["']+|["']+$/g, '')
          .trim()
      )
      .filter(Boolean)
    return Array.from(new Set(cleanArray))
  }

  const cleanText = String(rawTags).replace(/[\[\]]/g, '').trim()
  if (!cleanText) return []

  const tokens = cleanText
    .split(/[,;|]/)
    .map((token) => token.trim().replace(/^["']+|["']+$/g, '').trim())
    .filter(Boolean)

  return Array.from(new Set(tokens))
}

/**
 * Alias normalizados reconocidos para la columna de Tipo de Tarea ('Task Type' #1)
 * en exportaciones CSV de ClickUp (incluyendo vistas de "Columnas Visibles" en inglés/español).
 */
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

/**
 * Limpia marcas UTF-8 BOM (`\uFEFF`), caracteres invisibles de ancho cero (`\u200B-\u200D`)
 * y comillas envolventes de una cabecera CSV antes del recorte de espacios.
 *
 * @param {unknown} rawHeader - Nombre crudo de la cabecera
 * @returns {string} Cabecera limpia
 */
function sanitizeCsvHeaderName(rawHeader) {
  return String(rawHeader ?? '')
    .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
    .trim()
}

/**
 * Detecta de forma flexible si una cabecera del CSV corresponde a la columna de
 * Tipo de Tarea ('Task Type'), normalizando a minúsculas sin tildes e ignorando
 * sufijos de tipo de campo de ClickUp como `(drop down)` o `(custom)`.
 *
 * @param {unknown} rawKey - Nombre crudo o sanitizado de la columna
 * @returns {boolean} Verdadero si la columna representa el Tipo de Tarea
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
 * Determina si una columna contiene nombres de usuarios o Sprints que requieren
 * limpieza de corchetes de exportación ClickUp.
 *
 * @param {string} columnName - Nombre exacto de la cabecera
 * @returns {boolean} Verdadero si requiere limpieza de corchetes
 */
function requiresBracketSanitization(columnName) {
  if (columnName === 'Sprints' || columnName === 'Sprint') return true
  if (columnName === 'Creado por' || columnName === 'Created By') return true
  if (FIELD_UI_GROUPS.USER_FIELDS.fields.includes(columnName)) return true
  return /\(users\)$/i.test(columnName)
}

/**
 * Identifica si una cabecera corresponde a una columna de fecha de ClickUp
 * cuyos sufijos ordinales en inglés ('st', 'nd', 'rd', 'th') deben limpiarse.
 *
 * @param {string} columnName
 * @returns {boolean}
 */
function isDateColumnRequiringOrdinalClean(columnName) {
  if (!columnName) return false
  if (FIELD_UI_GROUPS.DATE_FIELDS.fields.includes(columnName)) return true
  const low = columnName.trim().toLowerCase()
  return (
    low === 'start date' ||
    low === 'due date' ||
    low === 'fecha de fin (des) (date)' ||
    low === 'fecha de fin (des)' ||
    low === 'date created' ||
    low === 'date updated' ||
    low === 'date closed' ||
    low === 'date done'
  )
}

/**
 * Elimina sufijos ordinales en inglés ('1st', '2nd', '3rd', '14th') preservando el resto del texto.
 *
 * @param {string} rawDateText
 * @returns {string}
 */
function cleanEnglishDateOrdinals(rawDateText) {
  return String(rawDateText ?? '')
    .replace(/\b(\d{1,2})(?:st|nd|rd|th|º|°)\b/gi, '$1')
    .trim()
}

/**
 * Poda, limpia y enriquece una fila individual proveniente del CSV de ClickUp.
 * Operación idempotente: puede invocarse tanto en la ingesta inicial como durante
 * la reconciliación semanal sin alterar datos ya normalizados.
 *
 * Reglas aplicadas:
 *   - Respeta EXCLUDED_DOMAIN_COLUMNS y conserva 'Due Date', 'Time Logged' y opcionales.
 *   - Homologa variantes de cabecera de Tipo de Tarea hacia 'Task Type' (#1) y 'Creado por' -> 'Created By'.
 *   - Limpia sufijos ordinales ('st', 'nd', 'rd', 'th') en 'Start Date', 'Fecha de Fin (DES) (date)' y 'Due Date'.
 *   - Normaliza 'tags' (#24) a Array<string>.
 *   - Limpia corchetes y llaves en usuarios y 'Sprints' (#26).
 *   - Inyecta 'clickupUrl' a partir de 'Task ID' (#13).
 *
 * @param {Object} rawRow - Fila cruda o previamente procesada
 * @returns {Object} Fila sanitizada y podada
 */
export function sanitizeAndPruneClickUpRow(rawRow) {
  if (!rawRow || typeof rawRow !== 'object') {
    return {}
  }

  const prunedSource = omit(rawRow, EXCLUDED_DOMAIN_COLUMNS)
  const sanitizedRow = {}

  for (const [rawKey, value] of Object.entries(prunedSource)) {
    const key = sanitizeCsvHeaderName(rawKey)
    if (!key || EXCLUDED_DOMAIN_COLUMNS.includes(key)) {
      continue
    }

    if (key.toLowerCase() === 'tags') {
      // Estandarizamos bajo la clave canónica 'tags' (#24) como arreglo de tokens
      sanitizedRow['tags'] = normalizeTagsToTokenArray(value)
    } else if (isTaskTypeColumnHeader(key)) {
      const cleanTaskType = cleanBracketedClickUpText(value)
      if (key !== 'Task Type') {
        sanitizedRow[key] = cleanTaskType
      }
      if (cleanTaskType || !('Task Type' in sanitizedRow)) {
        sanitizedRow['Task Type'] = cleanTaskType
      }
    } else if (key.toLowerCase() === 'creado por' || key.toLowerCase() === 'created by') {
      const cleanCreator = cleanBracketedClickUpText(value)
      sanitizedRow[key] = cleanCreator
      if (cleanCreator || !('Created By' in sanitizedRow)) {
        sanitizedRow['Created By'] = cleanCreator
      }
    } else if (requiresBracketSanitization(key)) {
      sanitizedRow[key] = cleanBracketedClickUpText(value)
    } else if (typeof value === 'string') {
      sanitizedRow[key] = isDateColumnRequiringOrdinalClean(key)
        ? cleanEnglishDateOrdinals(value)
        : value.trim()
    } else {
      sanitizedRow[key] = value
    }
  }

  // Asegurar que 'tags' siempre exista como arreglo de tokens aunque la columna no venga
  if (!Array.isArray(sanitizedRow['tags'])) {
    sanitizedRow['tags'] = []
  }

  // Construcción del enlace directo a ClickUp mediante 'Task ID' (#13)
  const taskId = sanitizedRow['Task ID'] || sanitizedRow['task_id'] || ''
  sanitizedRow.clickupUrl =
    sanitizedRow.clickupUrl || buildClickUpTaskUrl(taskId)

  // Extracción de Versión de la Aplicación y Plataforma (antes de podar textos pesados)
  const versionInfo = extractAppVersions(sanitizedRow)
  const preservedVersions = Array.isArray(rawRow.appVersions)
    ? rawRow.appVersions.filter(Boolean)
    : []
  sanitizedRow.appVersions =
    versionInfo.appVersions.length > 0 ? versionInfo.appVersions : preservedVersions
  sanitizedRow.versionLabel =
    versionInfo.versionLabel || rawRow.versionLabel || sanitizedRow.appVersions[0] || null
  sanitizedRow.platform = extractTaskPlatform(sanitizedRow) || rawRow.platform || null

  // Eliminar textos pesados ('Task Content' / 'content' y 'Latest Comment' / 'comment')
  // tras extraer versión y plataforma para no inflar localStorage ni Firestore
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
 * Extrae la plataforma tecnológica (Android, iOS o SAE) detectada en tags,
 * nombre de tarea, lista o contenido.
 *
 * @param {Object} row - Fila sanitizada de la tarea
 * @returns {'Android'|'iOS'|'Android & iOS'|'SAE'|null}
 */
export function extractTaskPlatform(row) {
  if (!row || typeof row !== 'object') return null
  const rawTags = row['tags'] || row.tags || []
  const tags = Array.isArray(rawTags)
    ? rawTags
    : (typeof rawTags === 'string' ? rawTags.split(',') : [])
  const name = String(row['Task Name'] || row.task_name || row.name || '')
  const list = String(row['List'] || row.list || '')
  const content = String(row['Task Content'] || row.content || '')

  const hasTag = (pat) => tags.some((t) => pat.test(String(t).trim()))

  const isAndroid = hasTag(/android/i) || /\bandroid\b/i.test(name) || /\bandroid\b/i.test(list) || /\bandroid\b/i.test(content)
  const isIos = hasTag(/\bios\b/i) || /\bios\b/i.test(name) || /\bios\b/i.test(list) || /\bios\b/i.test(content)
  const isSae = hasTag(/\bsae\b/i) || /\bsae\b/i.test(name) || /\bsae\b/i.test(list) || /\bbackoffice\b/i.test(list)

  if (isAndroid && isIos) return 'Android & iOS'
  if (isAndroid) return 'Android'
  if (isIos) return 'iOS'
  if (isSae) return 'SAE'
  return null
}

/**
 * Extrae todas las versiones de aplicación registradas en la columna 'tags',
 * 'Task Content' o 'Latest Comment' de ClickUp, identificando también
 * tickets de Backoffice (SAE).
 *
 * @param {Object} row - Fila sanitizada de la tarea
 * @returns {{ appVersions: Array<string>, versionLabel: string|null }}
 */
export function extractAppVersions(row) {
  if (!row || typeof row !== 'object') return { appVersions: [], versionLabel: null }

  const versionRegex = /\bv?\d+\.\d+(?:\.\d+)?(?:\s*\(\d+\))?/gi
  const tags = Array.isArray(row['tags']) ? row['tags'] : (typeof row['tags'] === 'string' ? [row['tags']] : [])
  const content = String(row['Task Content'] || row['content'] || '')
  const comment = String(row['Latest Comment'] || row['comment'] || '')
  const list = String(row['List'] || row['list'] || '')

  const found = []

  // 1. Tags
  tags.forEach((t) => {
    const matches = String(t).match(versionRegex)
    if (matches) {
      matches.forEach((m) => {
        const trimmed = m.trim()
        if (trimmed && !found.includes(trimmed)) found.push(trimmed)
      })
    }
  })

  // 2. Task Content (Versión de la App: ...)
  if (found.length === 0) {
    const cm = content.match(/Versi[oó]n(?: de la App)?:\s*([^\n\r]+)/i)
    if (cm && cm[1]) {
      const vText = cm[1].trim()
      const matches = vText.match(versionRegex)
      if (matches) {
        matches.forEach((m) => {
          const trimmed = m.trim()
          if (trimmed && !found.includes(trimmed)) found.push(trimmed)
        })
      } else if (vText.length > 0 && vText.length < 35) {
        found.push(vText)
      }
    }
  }

  // 3. Latest Comment
  if (found.length === 0) {
    const cmm = comment.match(versionRegex)
    if (cmm) {
      cmm.forEach((m) => {
        const trimmed = m.trim()
        if (trimmed && !found.includes(trimmed)) found.push(trimmed)
      })
    }
  }

  // 4. Backoffice SAE check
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

  // Normalizar etiquetas (anteponiendo 'v' si es número, respetando 'v' o 'SAE')
  const normalized = found.map((v) => {
    if (v.startsWith('v') || v.startsWith('V') || v.startsWith('SAE')) return v
    return `v${v}`
  })

  return {
    appVersions: normalized,
    versionLabel: normalized[0] || null
  }
}

/**
 * Determina si un valor de la columna 'Sprints' está vacío, nulo o representa
 * un marcador de ausencia de valor en ClickUp (ej. "-", "—", "–", "[]", "{}", "sin asignar").
 *
 * @param {unknown} rawVal - Valor crudo o sanitizado de la columna Sprints
 * @returns {boolean} Verdadero si carece de un valor de Sprint significativo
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
  // Detecta si solo contiene guiones simples, guiones medios/largos, espacios o puntos
  return clean.replace(/[-—–_.\s]/g, '') === ''
}

/**
 * Detecta el nombre oficial del Sprint en curso (Sprint Dominante) en el archivo CSV.
 *
 * Jerarquía de detección:
 *   1. Nombre explícito proporcionado en options (`targetSprintName` o `sprintName`).
 *   2. Valor válido presente en las Épicas / Milestones (`isEpicMilestoneTask`).
 *   3. Moda / Frecuencia de la columna 'Sprints' entre las filas que tienen sprint válido.
 *   4. Fallback contextual en cabeceras de lista o carpeta (`extractSprintNameFromClickUpRows`).
 *
 * @param {Array<Object>} rows - Filas sanitizadas del CSV
 * @param {Object} [options={}] - Opciones de configuración
 * @returns {string} Nombre del Sprint dominante o cadena vacía si no se detecta ninguno
 */
export function detectDominantSprint(rows, options = {}) {
  const explicitTarget = options?.targetSprintName || options?.sprintName
  if (explicitTarget && !isSprintValueEmpty(explicitTarget)) {
    return cleanBracketedClickUpText(explicitTarget)
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    return ''
  }

  // 1. Prioridad: Buscar en Épicas / Milestones del archivo que tengan Sprint válido
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    if (isEpicMilestoneTask(row)) {
      const rawSprint = row['Sprints'] || row['sprints'] || row['Sprint']
      if (!isSprintValueEmpty(rawSprint)) {
        const cleaned = cleanBracketedClickUpText(rawSprint)
        if (!isSprintValueEmpty(cleaned)) {
          return cleaned
        }
      }
    }
  }

  // 2. Prioridad: Modo / Frecuencia de la columna 'Sprints' en las filas principales
  const sprintCounts = new Map()
  const sprintNumbers = new Map()

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const rawVal = row['Sprints'] || row['sprints'] || row['Sprint']
    if (isSprintValueEmpty(rawVal)) continue

    const cleanStr = cleanBracketedClickUpText(rawVal)
    if (isSprintValueEmpty(cleanStr)) continue

    const tokens = cleanStr
      .split(/[,;|]/)
      .map((t) => t.trim().replace(/^["']+|["']+$/g, '').trim())
      .filter((t) => !isSprintValueEmpty(t))

    for (const token of tokens) {
      const match = token.match(/\bsprint[-_\s]*0*(\d+)\b/i)
      const num = match ? parseInt(match[1], 10) : -1

      const count = (sprintCounts.get(token) || 0) + 1
      sprintCounts.set(token, count)
      if (num !== -1 && !sprintNumbers.has(token)) {
        sprintNumbers.set(token, num)
      }
    }
  }

  if (sprintCounts.size > 0) {
    const sorted = Array.from(sprintCounts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) {
        return b[1] - a[1]
      }
      const numA = sprintNumbers.get(a[0]) ?? -1
      const numB = sprintNumbers.get(b[0]) ?? -1
      return numB - numA
    })
    return sorted[0][0]
  }

  // 3. Fallback a extractSprintNameFromClickUpRows (busca en List y Folder)
  const fallback = extractSprintNameFromClickUpRows(rows)
  if (!isSprintValueEmpty(fallback)) {
    return cleanBracketedClickUpText(fallback)
  }

  return ''
}

/**
 * Inyecta el Sprint en aquellas filas (HUs, subtareas, tareas) cuyo campo 'Sprints'
 * venga vacío, nulo o con guion ('-', '—', '–'), asegurando que entren como
 * entregables medibles dentro del Sprint activo del CSV (PASO 1).
 *
 * Prioridades de resolución:
 *   - Prioridad 1 (Herencia de Padre/Épica): Si la fila tiene vínculo con una Épica o
 *     tarea padre en el CSV (a través de 'Parent ID' o 'Subtask ID\'s'), hereda el
 *     Sprint de su padre o ancestro más cercano.
 *   - Prioridad 2 (Inyección del Sprint Dominante del CSV): Si no trae vínculo padre
 *     explícito en el CSV, se le inyecta el Sprint dominante detectado en el archivo.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del CSV
 * @param {Object} [options={}] - Opciones de configuración (targetSprintName, sprintName)
 * @returns {{ rows: Array<Object>, dominantSprintName: string, injectedCount: number }}
 */
export function injectSprintIntoEmptyRows(rows, options = {}) {
  const source = Array.isArray(rows) ? rows : []
  if (source.length === 0) {
    return { rows: source, dominantSprintName: '', injectedCount: 0 }
  }

  // 1. Detectar el Sprint Dominante del CSV
  const dominantSprintName = detectDominantSprint(source, options)

  // 2. Indexación inicial de tareas y mapas de parentesco
  const taskIdToRowMap = new Map()
  const parentSprintMap = new Map()
  const childToParentSprintMap = new Map()

  for (const row of source) {
    if (!row || typeof row !== 'object') continue
    const tid = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    if (tid) {
      taskIdToRowMap.set(tid, row)
    }

    const rawSprint = row['Sprints'] ?? row.sprints ?? row['Sprint']
    if (!isSprintValueEmpty(rawSprint)) {
      const cleanSprint = cleanBracketedClickUpText(rawSprint)
      if (!isSprintValueEmpty(cleanSprint) && tid) {
        parentSprintMap.set(tid, cleanSprint)
      }
    }
  }

  // Mapear hijos referenciados en 'Subtask ID\'s' hacia el Sprint de su padre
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

  // Helper recursivo para buscar el sprint en la cadena de ancestros
  function resolveAncestorSprint(startPid, visited = new Set()) {
    let currPid = startPid
    while (currPid && !visited.has(currPid)) {
      visited.add(currPid)
      if (parentSprintMap.has(currPid)) {
        return parentSprintMap.get(currPid)
      }
      if (childToParentSprintMap.has(currPid)) {
        return childToParentSprintMap.get(currPid)
      }
      const parentRow = taskIdToRowMap.get(currPid)
      if (!parentRow) break

      const parentRawSprint = parentRow['Sprints'] ?? parentRow.sprints ?? parentRow['Sprint']
      if (!isSprintValueEmpty(parentRawSprint)) {
        const cleanSprint = cleanBracketedClickUpText(parentRawSprint)
        if (!isSprintValueEmpty(cleanSprint)) {
          return cleanSprint
        }
      }

      currPid = normalizeTaskId(parentRow['Parent ID'] ?? parentRow.parent_id ?? parentRow.parentTaskId)
    }
    return null
  }

  // 3. Forzar asignación de Sprint en filas con campo vacío o guion
  let injectedCount = 0

  for (const row of source) {
    if (!row || typeof row !== 'object') continue

    const currentSprint = row['Sprints'] ?? row.sprints ?? row['Sprint']
    if (!isSprintValueEmpty(currentSprint)) {
      continue
    }

    const tid = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    let resolvedSprint = null

    // --- PRIORIDAD 1: Herencia de Padre / Épica ---
    // A. ¿Viene en el 'Subtask ID\'s' de un padre con Sprint?
    if (tid && childToParentSprintMap.has(tid)) {
      resolvedSprint = childToParentSprintMap.get(tid)
    }

    // B. ¿Tiene 'Parent ID' directo o ascendente con Sprint?
    if (!resolvedSprint) {
      const pid = normalizeTaskId(row['Parent ID'] ?? row.parent_id ?? row.parentTaskId)
      if (pid) {
        resolvedSprint = resolveAncestorSprint(pid)
      }
    }

    // C. ¿Tiene parentEpicId registrado con Sprint?
    if (!resolvedSprint && row.parentEpicId) {
      const epicPid = normalizeTaskId(row.parentEpicId)
      if (epicPid) {
        resolvedSprint = resolveAncestorSprint(epicPid)
      }
    }

    // --- PRIORIDAD 2: Inyección del Sprint dominante del CSV ---
    if (!resolvedSprint && dominantSprintName && !isSprintValueEmpty(dominantSprintName)) {
      resolvedSprint = dominantSprintName
    }

    // Si logramos resolver un Sprint válido, lo asignamos en la fila
    if (resolvedSprint && !isSprintValueEmpty(resolvedSprint)) {
      row['Sprints'] = resolvedSprint
      row.sprintInherited = true
      if ('Sprint' in row) row['Sprint'] = resolvedSprint
      if ('sprints' in row) row['sprints'] = resolvedSprint
      injectedCount++

      // Si esta fila tiene tid, también puede alimentar a sus propios hijos
      if (tid) {
        parentSprintMap.set(tid, resolvedSprint)
      }
    }
  }

  return {
    rows: source,
    dominantSprintName,
    injectedCount,
  }
}

/**
 * Procesa el resultado crudo de PapaParse aplicando validación de integridad,
 * poda de columnas prohibidas, inyección de Sprint en filas vacías y extracción del nombre del Sprint.
 *
 * @param {Object} parsedResult - Salida generada por Papa.parse
 * @returns {{
 *   prunedRows: Array<Object>,
 *   detectedSprintName: string,
 *   columns: Array<string>,
 *   rowCount: number
 * }} Payload limpio listo para perfilado y cálculo analítico
 * @throws {Error} Si el archivo CSV es nulo, corrupto o carece de filas válidas
 */
function processParsedCsvResult(parsedResult, options = {}) {
  // Limpieza y reinicio obligatorio y automatizado de cachés, Maps y estado global previo
  resetGlobalIngestionState()

  // 1. Validación de integridad estructural según regla de Dominio
  const integrity = validateCsvIntegrity(parsedResult)
  if (!integrity.isValid) {
    throw new Error(
      integrity.error || 'El archivo CSV proporcionado es inválido o corrupto.'
    )
  }

  // [DIAGNÓSTICO TEMPORAL CSV]: Inspección exacta de cabeceras, primeras 3 filas crudas y rastreo de "Error"/"Bug"
  try {
    const rawSample = parsedResult.data.slice(0, 3)
    const errorOrBugMatches = []
    const lowCardinalityPreview = {}

    for (const col of integrity.columns) {
      const uniqVals = new Set()
      for (let rIdx = 0; rIdx < parsedResult.data.length; rIdx++) {
        const cellVal = parsedResult.data[rIdx]?.[col]
        if (cellVal !== undefined && cellVal !== null && String(cellVal).trim() !== '') {
          const strVal = String(cellVal).trim()
          if (uniqVals.size <= 12) uniqVals.add(strVal)
          if (/\b(?:error|errores|bug|bugs|defecto|fallo|incidencia)\b/i.test(strVal) && errorOrBugMatches.length < 15) {
            errorOrBugMatches.push({
              rowIndex: rIdx,
              taskId: parsedResult.data[rIdx]?.['Task ID'] ?? parsedResult.data[rIdx]?.['Custom ID'] ?? '—',
              column: col,
              value: strVal,
            })
          }
        }
      }
      if (uniqVals.size > 0 && uniqVals.size <= 10) {
        lowCardinalityPreview[col] = Array.from(uniqVals)
      }
    }

    console.group('🔍 [DIAGNÓSTICO CSV ClickUp - parseAndPruneCsv]')
    console.log('1️⃣ Cabeceras exactas detectadas (headers):', integrity.columns)
    console.log('2️⃣ Primeras 3 filas crudas (objeto completo):', rawSample)
    console.table(rawSample)
    console.log('3️⃣ Columnas categóricas (≤10 valores únicos en el CSV):', lowCardinalityPreview)
    console.log('4️⃣ Celdas que contienen "Error" / "Bug" en todo el CSV:', errorOrBugMatches)
    console.groupEnd()
  } catch (diagErr) {
    console.warn('[DIAGNÓSTICO CSV] Error imprimiendo log diagnóstico:', diagErr)
  }

  // 2. Poda temprana y sanitización fila a fila O(N)
  const prunedRows = []
  for (let i = 0; i < parsedResult.data.length; i++) {
    const rawRow = parsedResult.data[i]
    if (!rawRow || typeof rawRow !== 'object') continue

    const cleanRow = sanitizeAndPruneClickUpRow(rawRow)
    // Ignorar filas fantasma completamente vacías que solo tenían separadores
    const hasMeaningfulContent = Object.entries(cleanRow).some(
      ([key, val]) =>
        !INTERNAL_SYNTHETIC_ROW_FIELDS.includes(key) &&
        (Array.isArray(val) ? val.length > 0 : val !== '' && val !== null && val !== undefined)
    )

    if (hasMeaningfulContent) {
      prunedRows.push(cleanRow)

      // Indexar identificador en el caché de tareas
      const taskId = cleanRow['Task ID'] || cleanRow['task_id'] || ''
      if (taskId) {
        globalTaskIdCache.set(String(taskId).trim(), cleanRow)
      }

      // Indexar tags en el diccionario de etiquetas
      if (Array.isArray(cleanRow.tags)) {
        for (const tag of cleanRow.tags) {
          if (tag) globalTagDictionary.add(String(tag).trim())
        }
      }

      // Indexar usuarios en el diccionario global limpio del corte actual
      for (const [colKey, colVal] of Object.entries(cleanRow)) {
        if (requiresBracketSanitization(colKey) && colKey !== 'Sprints' && colKey !== 'Sprint') {
          const rawUsers = String(colVal || '').trim()
          if (rawUsers) {
            const userTokens = rawUsers.split(',').map((u) => u.trim()).filter(Boolean)
            for (const userToken of userTokens) {
              const normUser = userToken.toLowerCase()
              if (!globalUserDictionary.has(normUser)) {
                globalUserDictionary.set(normUser, {
                  name: userToken,
                  normalizedName: normUser,
                  occurrences: 1,
                  columnOccurrences: { [colKey]: 1 },
                })
              } else {
                const entry = globalUserDictionary.get(normUser)
                entry.occurrences += 1
                entry.columnOccurrences[colKey] = (entry.columnOccurrences[colKey] || 0) + 1
              }
            }
          }
        }
      }
    }
  }

  if (prunedRows.length === 0) {
    throw new Error(
      'El archivo CSV no contiene tareas con datos legibles tras la sanitización.'
    )
  }

  // 3. Inyección obligatoria de Sprint en tareas con campo vacío o guion (PASO 1)
  const injectionResult = injectSprintIntoEmptyRows(prunedRows, options)
  const detectedSprintName =
    options?.targetSprintName ||
    options?.sprintName ||
    injectionResult.dominantSprintName ||
    extractSprintNameFromClickUpRows(prunedRows)

  globalSprintMetadataCache.set('detectedSprintName', detectedSprintName)
  globalSprintMetadataCache.set('rowCount', prunedRows.length)
  globalSprintMetadataCache.set('injectedSprintCount', injectionResult.injectedCount)

  // 4. Motor jerárquico de 2 fases y diagnóstico de alcance sin descartar datos
  const hierarchyRows = enrichRowsWithHierarchy(prunedRows, { targetSprintName: detectedSprintName })
  prunedRows.splice(0, prunedRows.length, ...hierarchyRows)

  // 5. Filtrar columnas excluidas y textos pesados podados de los metadatos de cabecera
  const hasTagsColumn = integrity.columns.some(
    (col) => col && sanitizeCsvHeaderName(col).toLowerCase() === 'tags'
  )
  const cleanColumns = integrity.columns.filter((col) => {
    if (!col || EXCLUDED_DOMAIN_COLUMNS.includes(col)) return false
    const lower = sanitizeCsvHeaderName(col).toLowerCase()
    return (
      lower !== 'task content' &&
      lower !== 'content' &&
      lower !== 'latest comment' &&
      lower !== 'comment'
    )
  })

  // Ensure canonical 'tags' column name is reflected if present in lowercase/uppercase variant
  const normalizedColumns = Array.from(
    new Set(cleanColumns.map((col) => (col.toLowerCase() === 'tags' ? 'tags' : col)))
  )

  // 6. Generar auditoría ligera de ingesta contrastada contra el diccionario del sistema
  const ingestionAudit = buildIngestionAuditFromRows(prunedRows, {
    rawColumns: integrity.columns,
    rawRowCount: Array.isArray(parsedResult.data) ? parsedResult.data.length : prunedRows.length,
    previousRows: options?.previousRows,
    fileName: options?.fileName,
    detectedSprintName,
  })

  return {
    prunedRows,
    detectedSprintName,
    columns: normalizedColumns,
    hasTagsColumn,
    ingestionAudit,
    rowCount: prunedRows.length,
  }
}

/**
 * Re-procesa en caliente las filas de un Sprint ya existente en localStorage o Firestore,
 * limpiando propiedades sintéticas congeladas y re-ejecutando la sanitización,
 * inyección de Sprint y jerarquía de 2 fases con las reglas vigentes de código.
 * Preserva intactos `appVersions`, `versionLabel`, `platform` y todas las columnas
 * operativas (`Task Type`, `tags`, `Complejidad`, `Aprobador MR`, `Fecha de Fin (DES)`,
 * `Sprints`, `Status`, `Assignee`).
 *
 * @param {Array<Object>} storedRows - Filas previamente almacenadas del Sprint
 * @param {Object} [options={}] - Opciones (`targetSprintName`, `sprintName`)
 * @returns {Array<Object>} Filas frescas re-evaluadas al 100%
 */
export function reprocessStoredSprintRows(storedRows = [], options = {}) {
  if (!Array.isArray(storedRows) || storedRows.length === 0) return []

  const cleanedRows = []
  for (let i = 0; i < storedRows.length; i++) {
    const raw = storedRows[i]
    if (!raw || typeof raw !== 'object') continue

    const clone = { ...raw }
    if (clone.assigneeInherited) {
      clone['Assignee'] = ''
      delete clone.assigneeInherited
    }
    if (clone.sprintInherited) {
      clone['Sprints'] = ''
      if ('Sprint' in clone) clone['Sprint'] = ''
      if ('sprints' in clone) clone['sprints'] = ''
      delete clone.sprintInherited
    }
    delete clone.isEpic
    delete clone.parentEpicId
    delete clone.parentEpicName
    delete clone.parentTaskId
    delete clone.hierarchyDepth
    delete clone.descendantIds
    delete clone.descendantCount
    delete clone.isOfficialSprintTask
    delete clone.incongruenceType
    delete clone.incongruenceLabel
    delete clone.clickupPath

    const sanitized = sanitizeAndPruneClickUpRow(clone)

    // Garantizar preservación explícita de metadatos extraídos si provenían de textos ya podados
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
    ? options?.targetSprintName ||
      options?.sprintName ||
      injectionResult.dominantSprintName ||
      extractSprintNameFromClickUpRows(cleanedRows)
    : extractSprintNameFromClickUpRows(cleanedRows)

  const enrichedRows = enrichRowsWithHierarchy(cleanedRows, {
    targetSprintName: detectedSprintName,
  })

  // Generar automáticamente el ingestionAudit al reprocesar filas de sprints ya guardados
  const priorAudit = options?.previousAudit || options?.existingAudit || null
  const autoIngestionAudit = buildIngestionAuditFromRows(enrichedRows, {
    savedHeaderMeta: options?.savedHeaderMeta || priorAudit?.headerMeta || null,
    fileName: options?.fileName || priorAudit?.fileName || '',
    detectedSprintName,
  })

  Object.defineProperty(enrichedRows, 'ingestionAudit', {
    value: autoIngestionAudit,
    enumerable: false,
    configurable: true,
  })

  return enrichedRows
}

/**
 * Parsea, valida y poda un insumo CSV de ClickUp utilizando PapaParse.
 *
 * Soporta tanto texto CSV plano en memoria (ejecución síncrona inmediata, ideal
 * para Web Workers y tests) como instancias File/Blob del navegador (retornando
 * una Promesa asíncrona).
 *
 * @param {string|File|Blob} csvInput - Texto CSV crudo o archivo seleccionado por el usuario
 * @param {Object} [options={}] - Opciones (`targetSprintName`, `sprintName`)
 * @returns {Object|Promise<Object>} Objeto `{ prunedRows, detectedSprintName, columns, rowCount }`
 * @throws {Error} Si la entrada es nula o el CSV está corrupto / vacío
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

  // Caso 1: Entrada de texto en memoria (String) -> Procesamiento directo
  if (typeof csvInput === 'string') {
    const trimmedInput = csvInput.replace(/^\uFEFF/, '').trim()
    if (!trimmedInput) {
      throw new Error('El archivo CSV está vacío o no contiene registros válidos.')
    }

    const parsedResult = Papa.parse(trimmedInput, papaConfig)
    return processParsedCsvResult(parsedResult, options)
  }

  // Caso 2: Instancia File o Blob en entorno navegador / Worker -> Promesa PapaParse
  if (typeof Blob !== 'undefined' && csvInput instanceof Blob) {
    return new Promise((resolve, reject) => {
      Papa.parse(csvInput, {
        ...papaConfig,
        complete: (results) => {
          try {
            const output = processParsedCsvResult(results, options)
            resolve(output)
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

/**
 * Extrae una clave única determinista para indexar una tarea durante la conciliación.
 * Prioriza estrictamente 'Task ID' (#13); usa 'Custom ID' o 'Task Name' solo como
 * contingencia ante filas atípicas sin Task ID.
 *
 * @param {Object} row - Fila de tarea ClickUp
 * @param {number} fallbackIndex - Índice posicional de respaldo
 * @returns {string} Clave única de indexación
 */
function resolveTaskIndexKey(row, fallbackIndex) {
  const taskId = String(row?.['Task ID'] ?? row?.['task_id'] ?? '').trim()
  if (taskId) return `id:${taskId}`

  const customId = String(row?.['Custom ID'] ?? '').trim()
  if (customId) return `custom:${customId}`

  const taskName = String(row?.['Task Name'] ?? '').trim()
  if (taskName) return `name:${taskName.toLowerCase()}`

  return `row:${fallbackIndex}`
}

/**
 * Concilia y fusiona el corte semanal anterior de un Sprint con el nuevo corte CSV
 * cargado el viernes siguiente ("Regla de Actualización Viernes a Viernes").
 *
 * Reglas de Negocio:
 *   1. Indexa las filas existentes en O(N) utilizando 'Task ID' (#13).
 *   2. Si la tarea ya existía el viernes anterior:
 *      - Actualiza todos sus campos con los valores más recientes del nuevo CSV
 *        (cambios de 'Status' #4 como paso de EN CURSO a EN PROGRESO o APROBADO,
 *        nuevas 'Fecha de Fin (DES) (date)' #40, 'Date Done' #17, nuevos 'Assignee' #6
 *        y valores de cualquier columna nueva agregada durante la semana).
 *      - Registra metadatos de auditoría: `previousStatus` y `statusChangedOnUpdate`.
 *   3. Si el nuevo CSV incorpora tareas nuevas que no existían la semana previa,
 *      las anexa íntegramente al conjunto del Sprint.
 *   4. Las tareas históricas previas que no vengan en un corte parcial se conservan
 *      intactas marcando `statusChangedOnUpdate: false` para no perder trazabilidad.
 *
 * @param {Array<Object>} [previousRows=[]] - Filas almacenadas del corte anterior del Sprint
 * @param {Array<Object>} [newFridayRows=[]] - Filas entrantes del nuevo corte CSV semanal
 * @returns {{
 *   mergedRows: Array<Object>,
 *   updatedTasksCount: number,
 *   newTasksAddedCount: number,
 *   statusChangedCount: number
 * }} Resultado consolidado de la conciliación semanal
 */
export function reconcileAndMergeWeeklyCsvRows(
  previousRows = [],
  newFridayRows = [],
  options = {}
) {
  const safePrevious = Array.isArray(previousRows) ? previousRows : []
  const safeIncoming = Array.isArray(newFridayRows) ? newFridayRows : []
  const reconciliationIso = new Date().toISOString()
  const targetSprintName = options.targetSprintName || options.sprintName || ''

  // 1. Indexar el estado previo del Sprint por clave única
  const previousMap = new Map()
  for (let i = 0; i < safePrevious.length; i++) {
    const rawPrev = safePrevious[i]
    if (!rawPrev || typeof rawPrev !== 'object') continue
    const cleanPrev = sanitizeAndPruneClickUpRow(rawPrev)
    const key = resolveTaskIndexKey(cleanPrev, i)
    previousMap.set(key, cleanPrev)
  }

  let updatedTasksCount = 0
  let newTasksAddedCount = 0
  let statusChangedCount = 0

  // 2. Si safeIncoming tiene filas, asegurar la inyección de Sprint en filas vacías del nuevo corte
  injectSprintIntoEmptyRows(safeIncoming, { targetSprintName })

  const resultMap = new Map()
  const processedKeys = new Set()

  for (let j = 0; j < safeIncoming.length; j++) {
    const rawIncoming = safeIncoming[j]
    if (!rawIncoming || typeof rawIncoming !== 'object') continue

    const cleanIncoming = sanitizeAndPruneClickUpRow(rawIncoming)
    const key = resolveTaskIndexKey(cleanIncoming, safePrevious.length + j)
    if (processedKeys.has(key)) continue
    processedKeys.add(key)

    if (previousMap.has(key)) {
      const existingTask = previousMap.get(key)
      const baselineStatus = String(existingTask['Status'] ?? '').trim()
      const latestStatus = String(cleanIncoming['Status'] ?? '').trim()
      const hasStatusChanged = baselineStatus.toLowerCase() !== latestStatus.toLowerCase()

      const mergedTask = {
        ...existingTask,
        ...cleanIncoming,
        'Task Type': cleanIncoming['Task Type'] || existingTask['Task Type'] || '',
        tags:
          Array.isArray(cleanIncoming.tags) && cleanIncoming.tags.length > 0
            ? cleanIncoming.tags
            : existingTask.tags || [],
        appVersions:
          Array.isArray(cleanIncoming.appVersions) && cleanIncoming.appVersions.length > 0
            ? cleanIncoming.appVersions
            : existingTask.appVersions || [],
        versionLabel: cleanIncoming.versionLabel || existingTask.versionLabel || null,
        platform: cleanIncoming.platform || existingTask.platform || null,
        clickupUrl: cleanIncoming.clickupUrl || existingTask.clickupUrl || buildClickUpTaskUrl(cleanIncoming['Task ID'] || existingTask['Task ID']),
        previousStatus: baselineStatus || null,
        statusChangedOnUpdate: hasStatusChanged,
        lastReconciledAt: reconciliationIso,
      }

      resultMap.set(key, mergedTask)
      updatedTasksCount++
      if (hasStatusChanged) statusChangedCount++
    } else {
      const newTask = {
        ...cleanIncoming,
        previousStatus: null,
        statusChangedOnUpdate: false,
        lastReconciledAt: reconciliationIso,
      }
      resultMap.set(key, newTask)
      newTasksAddedCount++
    }
  }

  // 3. Aplicar motor jerárquico y compuerta de alcance por Sprint sobre las filas reconciliadas
  const mergedArray = Array.from(resultMap.values())
  const scopedMergedRows = enrichRowsWithHierarchy(mergedArray, { targetSprintName })

  return {
    mergedRows: scopedMergedRows,
    updatedTasksCount,
    newTasksAddedCount,
    statusChangedCount,
  }
}

export const CsvIngestionAdapter = Object.freeze({
  parseAndPruneCsv,
  analyzeCsvPreIngestion,
  buildIngestionAuditFromRows,
  reprocessStoredSprintRows,
  reconcileAndMergeWeeklyCsvRows,
  sanitizeAndPruneClickUpRow,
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
