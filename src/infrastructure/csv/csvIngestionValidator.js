/**
 * ============================================================================
 * Motor de Auditoría y Validación Pre-Ingesta CSV: csvIngestionValidator.js
 * Capa: Infrastructure / CSV
 * Descripción:
 *   Reutiliza directamente el diccionario oficial de Dominio (`clickupSchemaConstants.js`
 *   y `clickupStatusVocabulary.js`) y las rutinas de sanitización de `CsvIngestionAdapter.js`
 *   sin duplicar reglas para:
 *     1. Identificar automáticamente el modo de exportación del CSV de ClickUp:
 *        - `"TODAS LAS COLUMNAS"` vs. `"SOLO COLUMNAS VISIBLES"`.
 *     2. Generar el inventario completo de cabeceras (`detectedHeaders` vs
 *        `missingCanonicalHeaders` sobre las 42 columnas canónicas de `CLICKUP_BASE_COLUMNS`)
 *        y la Matriz Completa de Campos Clave y Ocupación (`X/Total filas con dato`),
 *        persistidos en cada Sprint para comparaciones A/B campo por campo.
 *     3. Comparar contra un dataset previamente hidratado del Sprint para alertar
 *        regresiones de columnas críticas y deltas de volumen/bugs antes de guardar.
 *     4. Construir un registro compacto y liviano de inconsistencias por tarea
 *        (`ingestionAudit`) apto para caché local y Firestore sin inflar memoria.
 * ============================================================================
 */

import Papa from 'papaparse'
import {
  CLICKUP_ACTIVE_COLUMNS,
  CLICKUP_BASE_COLUMNS,
  EXCLUDED_DOMAIN_COLUMNS,
  validateCsvIntegrity,
  extractSprintNameFromClickUpRows,
  normalizeClickUpVocabularyKey,
  extractRawTaskType,
  resolveClickUpStatusDescriptor,
  classifyClickUpTaskType,
  isContainerEpicTask,
  summarizeRowsByTaskType,
} from '../../domain/schema/clickupSchemaConstants.js'
import {
  enrichRowsWithHierarchy,
  extractRowTaskId,
  splitNormalizedIds,
} from '../../domain/schema/taskHierarchy.js'
import {
  INTERNAL_SYNTHETIC_ROW_FIELDS,
  sanitizeAndPruneClickUpRow,
  isTaskTypeColumnHeader,
  isSprintValueEmpty,
  injectSprintIntoEmptyRows,
  buildClickUpTaskUrl,
} from './CsvIngestionAdapter.js'

/**
 * Modos de exportación reconocidos en archivos CSV provenientes de ClickUp.
 */
export const CSV_EXPORT_MODES = Object.freeze({
  ALL_COLUMNS: 'TODAS LAS COLUMNAS',
  VISIBLE_COLUMNS: 'SOLO COLUMNAS VISIBLES',
})

/**
 * Estados canónicos de auditoría por columna clave.
 */
export const COLUMN_AUDIT_STATES = Object.freeze({
  WITH_DATA: 'WITH_DATA',
  EMPTY: 'EMPTY',
  MISSING: 'MISSING',
})

export const COLUMN_AUDIT_STATE_LABELS = Object.freeze({
  [COLUMN_AUDIT_STATES.WITH_DATA]: 'Presente con datos',
  [COLUMN_AUDIT_STATES.EMPTY]: 'Presente pero 100% vacía',
  [COLUMN_AUDIT_STATES.MISSING]: 'Ausente en el CSV',
})

/**
 * Estados del semáforo de salud en la Revisión Pre-Ingesta.
 */
export const INGESTION_HEALTH_STATUS = Object.freeze({
  OPTIMAL: 'OPTIMAL',
  WARNING: 'WARNING',
  RISK: 'RISK',
})

export const INGESTION_HEALTH_LABELS = Object.freeze({
  [INGESTION_HEALTH_STATUS.OPTIMAL]: 'Óptimo',
  [INGESTION_HEALTH_STATUS.WARNING]: 'Con Advertencias de Proyección',
  [INGESTION_HEALTH_STATUS.RISK]: 'Riesgo de Pérdida de Campos',
})

/**
 * Códigos canónicos de anomalías individuales por tarea para filtrado rápido en UI.
 */
export const TASK_ANOMALY_CODES = Object.freeze({
  FOREIGN_SQUAD_INFILTRATION: 'FOREIGN_SQUAD_INFILTRATION',
  HEURISTIC_TYPE: 'HEURISTIC_TYPE',
  UNASSIGNED: 'UNASSIGNED',
  UNMAPPED_STATUS: 'UNMAPPED_STATUS',
  MISSING_VERSION: 'MISSING_VERSION',
  MISSING_CYCLE_DATES: 'MISSING_CYCLE_DATES',
  IDENTITY_MISSING: 'IDENTITY_MISSING',
})

/**
 * Límite defensivo de anomalías individuales serializadas para mantener persistencia ligera.
 */
const MAX_PERSISTED_TASK_ANOMALIES = 250

/**
 * Sanitiza el nombre de una cabecera CSV removiendo BOM UTF-8 y comillas envolventes.
 *
 * @param {unknown} rawHeader
 * @returns {string}
 */
function cleanHeaderName(rawHeader) {
  return String(rawHeader ?? '')
    .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
    .trim()
}

/**
 * Normaliza un nombre de cabecera a minúsculas sin tildes para comparaciones flexibles.
 *
 * @param {unknown} rawHeader
 * @returns {string}
 */
function normalizeHeaderLower(rawHeader) {
  return cleanHeaderName(rawHeader)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Verifica si un valor de celda representa contenido real no vacío en ClickUp
 * (descartando marcadores vacíos como `""`, `"[]"`, `"-"`, `"—"`, `"n/a"`, `"null"`).
 *
 * @param {unknown} val
 * @returns {boolean}
 */
function hasCellData(val) {
  if (val === null || val === undefined) return false
  if (Array.isArray(val)) {
    return val.some((item) => hasCellData(item))
  }
  const clean = String(val).replace(/[\[\]"']/g, '').trim()
  if (!clean) return false
  const lower = clean.toLowerCase()
  if (lower === 'n/a' || lower === 'none' || lower === 'null') return false
  return clean.replace(/[-—–_.\s]/g, '') !== ''
}

/**
 * Extrae el valor efectivo de Complejidad de una fila sanitizada.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowComplexity(row) {
  if (!row || typeof row !== 'object') return ''
  const raw =
    row['Complejidad (drop down)'] ??
    row['Complejidad'] ??
    row.complexity ??
    ''
  return hasCellData(raw) ? String(raw).trim() : ''
}

/**
 * Extrae el valor efectivo de Priority de una fila sanitizada.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowPriority(row) {
  if (!row || typeof row !== 'object') return ''
  const raw = row['Priority'] ?? row['Prioridad'] ?? row.priority ?? ''
  return hasCellData(raw) ? String(raw).trim() : ''
}

/**
 * Extrae el valor efectivo de Fecha de Inicio (`Start Date`) de una fila sanitizada.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowStartDate(row) {
  if (!row || typeof row !== 'object') return ''
  const raw =
    row['Start Date'] ??
    row['Start Date Text'] ??
    row['Date Started'] ??
    row['Date Started Text'] ??
    ''
  return hasCellData(raw) ? String(raw).trim() : ''
}

/**
 * Extrae el valor efectivo de Fecha de Fin de Desarrollo (`Fecha de Fin (DES) (date)`).
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowDevEndDate(row) {
  if (!row || typeof row !== 'object') return ''
  for (const [k, v] of Object.entries(row)) {
    const norm = normalizeHeaderLower(k)
    if (
      norm === 'fecha de fin (des) (date)' ||
      norm === 'fecha de fin (des)' ||
      norm.startsWith('fecha de fin (des)')
    ) {
      return hasCellData(v) ? String(v).trim() : ''
    }
  }
  return ''
}

/**
 * Extrae el valor de `Date Created` de una fila sanitizada.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowDateCreated(row) {
  if (!row || typeof row !== 'object') return ''
  const raw =
    row['Date Created'] ??
    row['Date Created Text'] ??
    row['Fecha de creación'] ??
    ''
  return hasCellData(raw) ? String(raw).trim() : ''
}

/**
 * Extrae el valor de cierre general (`Date Closed` / `Date Done`) cuando existe.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowFallbackCloseDate(row) {
  if (!row || typeof row !== 'object') return ''
  const raw =
    row['Date Closed'] ??
    row['Date Closed Text'] ??
    row['Date Done'] ??
    row['Date Done Text'] ??
    ''
  return hasCellData(raw) ? String(raw).trim() : ''
}

/**
 * Extrae el valor crudo de `Parent ID` en una fila sanitizada.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowRawParentId(row) {
  if (!row || typeof row !== 'object') return ''
  const raw = row['Parent ID'] ?? row.parent_id ?? row.parentTaskId ?? ''
  return hasCellData(raw) ? String(raw).replace(/[\[\]"'#]/g, '').trim() : ''
}

/**
 * Extrae el Assignee directo o efectivo de ClickUp.
 *
 * @param {Object} row
 * @param {boolean} [ignoreInherited=false]
 * @returns {string}
 */
function extractRowAssignee(row, ignoreInherited = false) {
  if (!row || typeof row !== 'object') return ''
  if (ignoreInherited && row.assigneeInherited === true) return ''
  const raw =
    row['Assignee'] ??
    row['Assignees'] ??
    row['Personas asignadas'] ??
    row.assignee ??
    ''
  if (isSprintValueEmpty(raw)) return ''
  return String(raw).trim()
}

/**
 * Divide una cadena de usuarios asignados en nombres limpios individuales.
 *
 * @param {string} rawAssigneeStr
 * @returns {Array<string>}
 */
function splitAssigneeNames(rawAssigneeStr) {
  if (!rawAssigneeStr || isSprintValueEmpty(rawAssigneeStr)) return []
  return String(rawAssigneeStr)
    .replace(/[\[\]]/g, '')
    .split(',')
    .map((part) => part.trim().replace(/^["']+|["']+$/g, '').trim())
    .filter((name) => name && !isSprintValueEmpty(name))
}

/**
 * Extrae el Aprobador MR de una fila sanitizada.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowMrApprover(row) {
  if (!row || typeof row !== 'object') return ''
  const raw = row['Aprobador MR (users)'] ?? row['Aprobador MR'] ?? ''
  return isSprintValueEmpty(raw) ? '' : String(raw).trim()
}

/**
 * Evalúa si una columna canónica de `CLICKUP_BASE_COLUMNS` (42 columnas) se encuentra
 * cubierta por las cabeceras detectadas en el archivo CSV (soportando alias nativos de ClickUp).
 *
 * @param {string} canonicalCol
 * @param {Array<string>} detectedHeaders
 * @param {Set<string>} normalizedSet
 * @returns {boolean}
 */
function isCanonicalColumnMatched(canonicalCol, detectedHeaders, normalizedSet) {
  const normCanon = normalizeHeaderLower(canonicalCol)
  if (normalizedSet.has(normCanon)) return true

  if (canonicalCol === 'Task Type') {
    return detectedHeaders.some((h) => isTaskTypeColumnHeader(h))
  }
  if (canonicalCol === 'Task Description') {
    return (
      normalizedSet.has('task content') ||
      normalizedSet.has('content') ||
      normalizedSet.has('description')
    )
  }
  if (canonicalCol === 'Assignee') {
    return (
      normalizedSet.has('assignees') ||
      normalizedSet.has('personas asignadas')
    )
  }
  if (canonicalCol === 'Status') {
    return normalizedSet.has('estado')
  }
  if (canonicalCol === 'Sprints') {
    return normalizedSet.has('sprint')
  }
  if (canonicalCol === 'Complejidad (drop down)') {
    return detectedHeaders.some((h) =>
      normalizeHeaderLower(h).startsWith('complejidad')
    )
  }
  if (canonicalCol === 'Fecha de Fin (DES) (date)') {
    return detectedHeaders.some((h) =>
      normalizeHeaderLower(h).startsWith('fecha de fin (des)')
    )
  }
  if (canonicalCol === 'Aprobador MR (users)') {
    return normalizedSet.has('aprobador mr')
  }
  if (canonicalCol === 'Priority') {
    return normalizedSet.has('prioridad')
  }

  return false
}

/**
 * Calcula las listas exactas de cabeceras detectadas vs columnas canónicas faltantes
 * sobre el diccionario oficial de 42 columnas (`CLICKUP_BASE_COLUMNS`).
 *
 * @param {Array<string>} cleanedHeaders
 * @returns {{
 *   detectedHeaders: Array<string>,
 *   missingCanonicalHeaders: Array<string>,
 *   canonicalTotalCount: number,
 *   canonicalMatchedCount: number
 * }}
 */
function computeCanonicalHeaderDiff(cleanedHeaders = []) {
  const uniqueDetected = []
  const seenLower = new Set()
  for (const raw of cleanedHeaders) {
    const clean = cleanHeaderName(raw)
    if (!clean || INTERNAL_SYNTHETIC_ROW_FIELDS.includes(clean)) continue
    const low = clean.toLowerCase()
    if (!seenLower.has(low)) {
      seenLower.add(low)
      uniqueDetected.push(clean)
    }
  }

  const normalizedSet = new Set(uniqueDetected.map(normalizeHeaderLower))
  const missingCanonicalHeaders = CLICKUP_BASE_COLUMNS.filter(
    (canonCol) => !isCanonicalColumnMatched(canonCol, uniqueDetected, normalizedSet)
  )

  return {
    detectedHeaders: uniqueDetected,
    missingCanonicalHeaders,
    canonicalTotalCount: CLICKUP_BASE_COLUMNS.length,
    canonicalMatchedCount:
      CLICKUP_BASE_COLUMNS.length - missingCanonicalHeaders.length,
  }
}

/**
 * Construye el mapa booleano `presentKeys` para los 15 campos clave de la matriz.
 *
 * @param {Array<string>} cleanedHeaders
 * @returns {Object}
 */
function computePresentKeysFromHeaders(cleanedHeaders = []) {
  const normalizedSet = new Set(cleanedHeaders.map(normalizeHeaderLower))
  return {
    taskId:
      normalizedSet.has('task id') ||
      normalizedSet.has('task_id') ||
      normalizedSet.has('custom id'),
    taskName:
      normalizedSet.has('task name') ||
      normalizedSet.has('task_name') ||
      normalizedSet.has('name'),
    taskType: cleanedHeaders.some((h) => isTaskTypeColumnHeader(h)),
    status: normalizedSet.has('status') || normalizedSet.has('estado'),
    assignee:
      normalizedSet.has('assignee') ||
      normalizedSet.has('assignees') ||
      normalizedSet.has('personas asignadas'),
    tags: normalizedSet.has('tags'),
    sprints: normalizedSet.has('sprints') || normalizedSet.has('sprint'),
    parentId: normalizedSet.has('parent id') || normalizedSet.has('parent_id'),
    complexity: cleanedHeaders.some((h) => {
      const n = normalizeHeaderLower(h)
      return n === 'complejidad (drop down)' || n.startsWith('complejidad')
    }),
    priority: normalizedSet.has('priority') || normalizedSet.has('prioridad'),
    mrApprover:
      normalizedSet.has('aprobador mr (users)') ||
      normalizedSet.has('aprobador mr'),
    startDate:
      normalizedSet.has('start date') ||
      normalizedSet.has('start date text') ||
      normalizedSet.has('date started'),
    devEndDate: cleanedHeaders.some((h) => {
      const n = normalizeHeaderLower(h)
      return n === 'fecha de fin (des) (date)' || n.startsWith('fecha de fin (des)')
    }),
    dateCreated:
      normalizedSet.has('date created') ||
      normalizedSet.has('date created text'),
    dateClosed:
      normalizedSet.has('date closed') ||
      normalizedSet.has('date closed text') ||
      normalizedSet.has('date done') ||
      normalizedSet.has('date done text'),
  }
}

/**
 * Clasificador estricto y determinista del modo de exportación CSV de ClickUp:
 *   - Exige `totalColumns >= 28` (o presencia simultánea de `Date Created` + `Date Closed`)
 *     para clasificar como `"TODAS LAS COLUMNAS"`.
 *   - Si trae menos (ej. 15 columnas sin ambos metadatos), clasifica SIEMPRE como
 *     `"SOLO COLUMNAS VISIBLES"`.
 *
 * @param {number} totalColumns
 * @param {Set<string>} [normalizedSet=new Set()]
 * @param {Object|null} [savedPresentKeys=null]
 * @returns {string}
 */
export function resolveStrictCsvExportMode(
  totalColumns,
  normalizedSet = new Set(),
  savedPresentKeys = null
) {
  const cols = Number(totalColumns || 0)
  const hasHeaders = normalizedSet && normalizedSet.size > 0
  const hasDateCreated = hasHeaders
    ? normalizedSet.has('date created') || normalizedSet.has('date created text')
    : Boolean(savedPresentKeys?.dateCreated)
  const hasDateClosed = hasHeaders
    ? normalizedSet.has('date closed') || normalizedSet.has('date closed text')
    : Boolean(savedPresentKeys?.strictDateClosed)

  if (cols >= 28 || (hasDateCreated && hasDateClosed)) {
    return CSV_EXPORT_MODES.ALL_COLUMNS
  }
  return CSV_EXPORT_MODES.VISIBLE_COLUMNS
}

/**
 * Detecta la presencia de cabeceras clave y clasifica el tipo de exportación del CSV:
 *   - `"TODAS LAS COLUMNAS"`: `totalColumns >= 28` o presencia simultánea de `Date Created` + `Date Closed`.
 *   - `"SOLO COLUMNAS VISIBLES"`: cualquier exportación con `< 28` columnas sin `Date Created` + `Date Closed` (ej. 15 columnas).
 *
 * Soporta tanto cabeceras crudas de PapaParse como reconstrucción desde filas almacenadas.
 *
 * @param {Array<string>} rawHeaders - Lista de cabeceras crudas o inferidas
 * @param {Object} [savedHeaderMeta=null] - Metadatos previos persistidos si existen
 * @returns {Object}
 */
export function inspectCsvHeaderMetadata(rawHeaders = [], savedHeaderMeta = null) {
  const fallbackCleaned = (Array.isArray(rawHeaders) ? rawHeaders : [])
    .map(cleanHeaderName)
    .filter((h) => h && !INTERNAL_SYNTHETIC_ROW_FIELDS.includes(h))

  if (
    savedHeaderMeta &&
    typeof savedHeaderMeta === 'object' &&
    savedHeaderMeta.presentKeys
  ) {
    const baseHeaders =
      Array.isArray(savedHeaderMeta.detectedHeaders) &&
      savedHeaderMeta.detectedHeaders.length > 0
        ? savedHeaderMeta.detectedHeaders
        : fallbackCleaned
    const diff = computeCanonicalHeaderDiff(baseHeaders)
    const normalizedSavedSet = new Set(diff.detectedHeaders.map(normalizeHeaderLower))
    const fallbackPresent = computePresentKeysFromHeaders(diff.detectedHeaders)
    const mergedPresentKeys = {
      ...fallbackPresent,
      ...savedHeaderMeta.presentKeys,
      strictDateClosed:
        normalizedSavedSet.has('date closed') || normalizedSavedSet.has('date closed text'),
    }
    const resolvedColCount = Number(
      savedHeaderMeta.rawColumnCount || diff.detectedHeaders.length || 0
    )
    const exportType = resolveStrictCsvExportMode(
      resolvedColCount,
      normalizedSavedSet,
      mergedPresentKeys
    )

    return {
      exportType,
      rawColumnCount: resolvedColCount,
      canonicalTotalCount: diff.canonicalTotalCount,
      canonicalMatchedCount: Number(
        savedHeaderMeta.canonicalMatchedCount ?? diff.canonicalMatchedCount
      ),
      detectedHeaders: diff.detectedHeaders,
      missingCanonicalHeaders:
        Array.isArray(savedHeaderMeta.missingCanonicalHeaders) &&
        savedHeaderMeta.detectedHeaders
          ? savedHeaderMeta.missingCanonicalHeaders
          : diff.missingCanonicalHeaders,
      presentKeys: mergedPresentKeys,
    }
  }

  const diff = computeCanonicalHeaderDiff(fallbackCleaned)
  const normalizedSet = new Set(diff.detectedHeaders.map(normalizeHeaderLower))
  const presentKeys = {
    ...computePresentKeysFromHeaders(diff.detectedHeaders),
    strictDateClosed:
      normalizedSet.has('date closed') || normalizedSet.has('date closed text'),
  }
  const exportType = resolveStrictCsvExportMode(
    diff.detectedHeaders.length,
    normalizedSet,
    presentKeys
  )

  return {
    exportType,
    rawColumnCount: diff.detectedHeaders.length,
    canonicalTotalCount: diff.canonicalTotalCount,
    canonicalMatchedCount: diff.canonicalMatchedCount,
    detectedHeaders: diff.detectedHeaders,
    missingCanonicalHeaders: diff.missingCanonicalHeaders,
    presentKeys,
  }
}

/**
 * Construye el texto oficial del badge de tarjeta de Sprint para distinguir Sprints A/B:
 *   - `TODAS LAS COLUMNAS • 42 campos`
 *   - `SOLO COLUMNAS VISIBLES • 15 campos`
 *
 * @param {string} exportType
 * @param {number} columnCount
 * @returns {string}
 */
export function formatSprintCsvBadgeText(exportType, columnCount = 0) {
  const cols = Number(columnCount || 0)
  const isAll = exportType === CSV_EXPORT_MODES.ALL_COLUMNS
  const prefix = isAll ? 'TODAS LAS COLUMNAS' : 'SOLO COLUMNAS VISIBLES'
  return cols > 0 ? `${prefix} • ${cols} campos` : prefix
}

const SPANISH_SHORT_MONTHS = Object.freeze([
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
])

const SPANISH_MONTH_INDEX_BY_TOKEN = Object.freeze({
  ene: 0,
  enero: 0,
  jan: 0,
  feb: 1,
  febrero: 1,
  mar: 2,
  marzo: 2,
  abr: 3,
  abril: 3,
  apr: 3,
  may: 4,
  mayo: 4,
  jun: 5,
  junio: 5,
  jul: 6,
  julio: 6,
  ago: 7,
  agosto: 7,
  aug: 7,
  sep: 8,
  sept: 8,
  septiembre: 8,
  oct: 9,
  octubre: 9,
  nov: 10,
  noviembre: 10,
  dic: 11,
  diciembre: 11,
  dec: 11,
})

const CANONICAL_SQUAD_SPECS = Object.freeze([
  {
    key: 'blockchain',
    defaultName: 'Blockchain',
    defaultId: 'squad-blockchain',
    patterns: [
      /\bblockchain\b/i,
      /\bsmart\s*contracts?\b/i,
      /\bsolidity\b/i,
      /\bweb3\b/i,
    ],
  },
  {
    key: 'backend',
    defaultName: 'Backend Core',
    defaultId: 'squad-backend-core',
    patterns: [
      /\bbackend(?:\s*core)?\b/i,
      /\bback\s*end\b/i,
      /\bapi\s*core\b/i,
    ],
  },
  {
    key: 'web',
    defaultName: 'App Web',
    defaultId: 'squad-app-web',
    patterns: [
      /\bapp\s*web\b/i,
      /\bweb\s*app\b/i,
      /\bfrontend(?:\s*web)?\b/i,
      /\bportal\s*web\b/i,
      /\bweb\b(?!\s*3)/i,
    ],
  },
  {
    key: 'mobile',
    defaultName: 'App Mobile',
    defaultId: 'squad-app-mobile',
    patterns: [
      /\bapp\s*mobile\b/i,
      /\bmobile\s*app\b/i,
      /\bapp\s*movil\b/i,
      /\bmobile\b/i,
      /\bmovil\b/i,
    ],
  },
  {
    key: 'dinacode',
    defaultName: 'Dinacode',
    defaultId: 'squad-dinacode',
    patterns: [/\bdinacode\b/i, /\bdina\s*code\b/i],
  },
  {
    key: 'sae',
    defaultName: 'SAE',
    defaultId: 'squad-sae',
    patterns: [/\bsae\b/i],
  },
  {
    key: 'qa',
    defaultName: 'QA',
    defaultId: 'area-qa',
    patterns: [/\bqa(?:\s*&\s*testing|\s*testing)?\b/i],
  },
  {
    key: 'devops',
    defaultName: 'Infraestructura & DevOps',
    defaultId: 'area-infra-devops',
    patterns: [/\bdevops\b/i, /\binfraestructura\b/i],
  },
])

function normalizeLooseText(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_./\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizePersonLookupKey(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\[\]{}"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function buildResolvedSquadRegistry(knownSquads = []) {
  const map = new Map()
  for (const spec of CANONICAL_SQUAD_SPECS) {
    map.set(spec.key, {
      key: spec.key,
      name: spec.defaultName,
      id: spec.defaultId,
      patterns: spec.patterns,
    })
  }

  if (Array.isArray(knownSquads)) {
    for (const item of knownSquads) {
      if (!item || typeof item !== 'object') continue
      const cleanName = String(item.name || '').trim()
      const cleanId = String(item.id || '').trim()
      if (!cleanName || cleanId === 'area-general') continue

      const normName = normalizeLooseText(cleanName)
      let matchedKey = ''
      for (const spec of CANONICAL_SQUAD_SPECS) {
        if (spec.patterns.some((rx) => rx.test(normName))) {
          matchedKey = spec.key
          break
        }
      }
      if (!matchedKey && cleanId) {
        const normId = normalizeLooseText(cleanId)
        for (const spec of CANONICAL_SQUAD_SPECS) {
          if (spec.patterns.some((rx) => rx.test(normId))) {
            matchedKey = spec.key
            break
          }
        }
      }

      if (matchedKey && map.has(matchedKey)) {
        const existing = map.get(matchedKey)
        // Preferir nombres e IDs de Portafolio (`squad-*`) cuando estén presentes
        if (cleanId.startsWith('squad-') || !existing.fromPortfolio) {
          map.set(matchedKey, {
            ...existing,
            name: cleanName,
            id: cleanId || existing.id,
            fromPortfolio: cleanId.startsWith('squad-'),
          })
        }
      } else if (normName.length >= 3) {
        const customKey = normName.toLowerCase()
        const escaped = customKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        map.set(customKey, {
          key: customKey,
          name: cleanName,
          id: cleanId,
          patterns: [new RegExp(`\\b${escaped}\\b`, 'i')],
          fromPortfolio: cleanId.startsWith('squad-'),
        })
      }
    }
  }

  return map
}

function matchSquadKeyFromText(rawText, registry) {
  const norm = normalizeLooseText(rawText)
  if (!norm) return ''
  for (const [key, entry] of registry.entries()) {
    if (entry.patterns.some((rx) => rx.test(norm))) {
      return key
    }
  }
  return ''
}

const PRODUCT_SQUAD_KEYS = Object.freeze([
  'web',
  'mobile',
  'backend',
  'blockchain',
  'dinacode',
  'sae',
])

/**
 * Busca coincidencias exclusivas de Productos (App Web, App Mobile, Backend Core,
 * Blockchain, Dinacode, SAE) priorizándolos por encima de etiquetas o prefijos de QA.
 *
 * @param {string} rawText
 * @param {Map<string, Object>} registry
 * @returns {string} Clave del producto o ''
 */
function matchProductSquadKeyFromText(rawText, registry) {
  const norm = normalizeLooseText(rawText)
  if (!norm) return ''
  for (const key of PRODUCT_SQUAD_KEYS) {
    const entry = registry.get(key)
    if (entry && entry.patterns.some((rx) => rx.test(norm))) {
      return key
    }
  }
  for (const [key, entry] of registry.entries()) {
    if (key === 'qa' || key === 'devops') continue
    if (entry && entry.patterns.some((rx) => rx.test(norm))) {
      return key
    }
  }
  return ''
}

/**
 * Detecta si el archivo CSV contiene tareas cuya ubicación nativa en ClickUp proviene
 * de otro espacio o lista ajeno a la carpeta del Sprint (ClickUp Multi-Lista).
 *
 * Criterios de anidado de otro nivel:
 *   1. `Space` sea distinto de `Desarrollo de Software` (ej. `Testig QA`, `Shared with me`).
 *   2. `Folder` sea `hidden`.
 *   3. `List` empiece por `QA -` o `Shared with me`.
 *
 * @param {Array<Object>} rows
 * @returns {Object}
 */
export function detectNestedMultiListLevel(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const totalRows = safeRows.length
  if (totalRows === 0) {
    return {
      hasNestedRows: false,
      nestedRowsCount: 0,
      totalRows: 0,
      sourceBreakdown: [],
      badgeLabel: '',
      detailLabel: '',
    }
  }

  let nestedRowsCount = 0
  const originCounts = new Map()

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue

    const spaceRaw = String(row['Space'] ?? row['Space Name'] ?? row['space'] ?? '').trim()
    const folderRaw = String(row['Folder'] ?? row['Folder Name'] ?? row['folder'] ?? '').trim()
    let listRaw = String(row['List'] ?? row['List Name'] ?? row['list'] ?? '').trim()
    if (!listRaw && row['Lists']) {
      const listsCol = String(row['Lists'] ?? '').replace(/[\[\]]/g, '').trim()
      const listsNorm = normalizeLooseText(listsCol).toLowerCase()
      if (listsNorm.startsWith('qa -') || listsNorm.startsWith('qa-') || listsNorm.startsWith('shared with me')) {
        listRaw = listsCol
      }
    }

    const spaceNorm = normalizeLooseText(spaceRaw).toLowerCase()
    const folderNorm = normalizeLooseText(folderRaw).toLowerCase()
    const listNorm = normalizeLooseText(listRaw).toLowerCase()

    const isDifferentSpace = Boolean(spaceNorm && spaceNorm !== 'desarrollo de software')
    const isHiddenFolder = folderNorm === 'hidden'
    const isQaOrSharedList =
      listNorm.startsWith('qa -') ||
      listNorm.startsWith('qa-') ||
      listNorm.startsWith('shared with me')

    const isNested = isDifferentSpace || isHiddenFolder || isQaOrSharedList

    if (isNested) {
      nestedRowsCount++

      let originLabel = ''
      if (listRaw && spaceRaw && isDifferentSpace && listRaw.toLowerCase() !== spaceRaw.toLowerCase()) {
        originLabel = `${listRaw} (${spaceRaw})`
      } else if (spaceRaw && (isDifferentSpace || spaceNorm === 'shared with me')) {
        originLabel = spaceRaw
      } else if (listRaw) {
        originLabel = listRaw
      } else if (folderRaw && folderNorm !== 'hidden') {
        originLabel = folderRaw
      } else {
        originLabel = 'Otro nivel / Lista externa'
      }

      const routeSegments = []
      if (spaceRaw) routeSegments.push(spaceRaw)
      if (folderRaw && folderNorm !== 'hidden') {
        if (
          routeSegments.length === 0 ||
          routeSegments[routeSegments.length - 1].toLowerCase() !== folderRaw.toLowerCase()
        ) {
          routeSegments.push(folderRaw)
        }
      }
      if (listRaw) {
        if (
          routeSegments.length === 0 ||
          routeSegments[routeSegments.length - 1].toLowerCase() !== listRaw.toLowerCase()
        ) {
          routeSegments.push(listRaw)
        }
      }
      const routePath = routeSegments.length >= 2 ? routeSegments.join(' › ') : originLabel

      const existingOrigin = originCounts.get(routePath)
      if (existingOrigin) {
        existingOrigin.count += 1
      } else {
        originCounts.set(routePath, {
          origin: originLabel,
          routePath,
          space: spaceRaw,
          folder: folderRaw,
          list: listRaw,
          count: 1
        })
      }
    }
  }

  const sourceBreakdown = Array.from(originCounts.values())
    .map((item) => ({
      ...item,
      percent: nestedRowsCount > 0 ? Math.round((item.count / nestedRowsCount) * 100) : 0
    }))
    .sort((a, b) => b.count - a.count)

  const hasNestedRows = nestedRowsCount > 0
  const badgeLabel = hasNestedRows
    ? `⚠ Anidado de otro nivel: ${nestedRowsCount}/${totalRows} filas`
    : ''

  let detailLabel = ''
  if (hasNestedRows) {
    const parts = sourceBreakdown.map((item) => `${item.count} en ${item.origin}`)
    detailLabel = `Tareas vinculadas al Sprint desde otras listas en ClickUp: ${parts.join(' · ')}.`
  }

  return {
    hasNestedRows,
    nestedRowsCount,
    totalRows,
    sourceBreakdown,
    badgeLabel,
    detailLabel,
  }
}

/**
 * Detecta el Squad de origen probable de un archivo CSV evaluando en este orden estricto:
 *   1. Prioridad 1 — Nombre del archivo CSV: Si `fileName` contiene explícitamente un squad
 *      (App Web, App Mobile/Móvil, Backend Core/Backend, Blockchain, SAE/Dinacode), ese squad
 *      gana automáticamente sin degradarse jamás a QA.
 *   2. Prioridad 2 — Producto por encima de QA en `Folder`, `List`, `Space` y `Lists`:
 *      Mapea `QA - App Web` -> `App Web`, `QA - App Móvil` -> `App Mobile`,
 *      `QA - Backend` -> `Backend Core`, `QA - Blockchain` -> `Blockchain`,
 *      ignorando terminantemente `Shared with me` y `hidden`.
 *   3. Prioridad 2.5 — Mayoría (`>= 60%`) de `Assignee`s del CSV en `usersStore`.
 *   4. Prioridad 3 — `QA` solo como último recurso si ningún producto aparece en ningún lado.
 *   5. Candado real intacto: `hasMismatch` solo aparece si difiere del squad activo.
 *
 * @param {Object} params
 * @returns {Object}
 */
export function detectCsvOriginSquad({
  fileName = '',
  locationSamples = [],
  csvAssigneeNames = [],
  existingUsers = [],
  knownSquads = [],
  currentSquadId = '',
  currentSquadName = '',
} = {}) {
  const registry = buildResolvedSquadRegistry(knownSquads)

  const currentSquadKey =
    matchProductSquadKeyFromText(currentSquadName, registry) ||
    matchProductSquadKeyFromText(currentSquadId, registry) ||
    matchSquadKeyFromText(currentSquadName, registry) ||
    matchSquadKeyFromText(currentSquadId, registry) ||
    normalizeLooseText(currentSquadName).toLowerCase()

  let detectedKey = ''
  let detectedSource = ''
  let matchedAssigneesCount = 0
  const cleanCsvAssignees = Array.from(
    new Set(
      (Array.isArray(csvAssigneeNames) ? csvAssigneeNames : [])
        .map(normalizePersonLookupKey)
        .filter((n) => n && n !== 'sin asignar' && n !== 'sin responsable')
    )
  )

  // --------------------------------------------------------------------------
  // PRIORIDAD 1: Nombre del archivo CSV
  // Si file.name contiene explícitamente un producto, gana automáticamente.
  // --------------------------------------------------------------------------
  if (fileName) {
    const fileWithoutExt = String(fileName).replace(/\.csv$/i, '')
    const fromFileProduct = matchProductSquadKeyFromText(fileWithoutExt, registry)
    if (fromFileProduct) {
      detectedKey = fromFileProduct
      detectedSource = 'FILE_NAME'
    }
  }

  // --------------------------------------------------------------------------
  // PRIORIDAD 2: Producto por encima de QA en Folder, List, Space y Lists
  // Mapea 'QA - App Web' -> 'App Web', 'QA - Backend' -> 'Backend Core', etc.
  // Ignora terminantemente 'Shared with me' y 'hidden'.
  // --------------------------------------------------------------------------
  if (!detectedKey && Array.isArray(locationSamples) && locationSamples.length > 0) {
    const freqByProductKey = new Map()
    for (const sample of locationSamples) {
      if (!sample) continue
      const normSample = normalizeLooseText(sample).toLowerCase()
      if (normSample === 'shared with me' || normSample === 'hidden') continue

      const matchedProd = matchProductSquadKeyFromText(sample, registry)
      if (matchedProd) {
        freqByProductKey.set(matchedProd, (freqByProductKey.get(matchedProd) || 0) + 1)
      }
    }
    if (freqByProductKey.size > 0) {
      const topProd = Array.from(freqByProductKey.entries()).sort((a, b) => b[1] - a[1])[0]
      if (topProd?.[0]) {
        detectedKey = topProd[0]
        detectedSource = 'LOCATION_COLUMNS'
      }
    }
  }

  // --------------------------------------------------------------------------
  // PRIORIDAD 2.5: Evaluar mayoría (>= 60%) de Assignees en otra Área
  // --------------------------------------------------------------------------
  if (
    !detectedKey &&
    cleanCsvAssignees.length > 0 &&
    Array.isArray(existingUsers) &&
    existingUsers.length > 0
  ) {
    const userSquadByNormName = new Map()
    for (const u of existingUsers) {
      if (!u || !u.name) continue
      const areaIdStr = String(u.areaId || '').trim()
      if (!areaIdStr || areaIdStr === 'area-general') continue
      const uNorm = normalizePersonLookupKey(u.name)
      if (!uNorm) continue
      const uKey =
        matchProductSquadKeyFromText(u.areaName, registry) ||
        matchProductSquadKeyFromText(areaIdStr, registry) ||
        matchSquadKeyFromText(u.areaName, registry) ||
        matchSquadKeyFromText(areaIdStr, registry) ||
        normalizeLooseText(u.areaName || areaIdStr).toLowerCase()
      if (uKey && uKey !== 'qa' && uKey !== 'devops') {
        userSquadByNormName.set(uNorm, uKey)
      }
    }

    const countsBySquad = new Map()
    for (const csvNorm of cleanCsvAssignees) {
      const mappedKey = userSquadByNormName.get(csvNorm)
      if (mappedKey) {
        countsBySquad.set(mappedKey, (countsBySquad.get(mappedKey) || 0) + 1)
      }
    }

    for (const [candKey, count] of Array.from(countsBySquad.entries()).sort(
      (a, b) => b[1] - a[1]
    )) {
      const ratio = count / cleanCsvAssignees.length
      if (ratio >= 0.6) {
        detectedKey = candKey
        detectedSource = 'ASSIGNEES_MAJORITY'
        matchedAssigneesCount = count
        break
      }
    }
  }

  // --------------------------------------------------------------------------
  // PRIORIDAD 3: QA solo como último recurso
  // Solo clasifica como QA si ningún producto apareció ni en el nombre del archivo,
  // ni en Folder/List/Lists, ni en Assignees.
  // --------------------------------------------------------------------------
  if (!detectedKey) {
    if (fileName && matchSquadKeyFromText(fileName, registry) === 'qa') {
      detectedKey = 'qa'
      detectedSource = 'FILE_NAME_QA_FALLBACK'
    } else if (Array.isArray(locationSamples) && locationSamples.length > 0) {
      const hasQaLocation = locationSamples.some((s) => {
        const norm = normalizeLooseText(s).toLowerCase()
        if (norm === 'shared with me' || norm === 'hidden') return false
        return matchSquadKeyFromText(s, registry) === 'qa'
      })
      if (hasQaLocation) {
        detectedKey = 'qa'
        detectedSource = 'LOCATION_QA_FALLBACK'
      }
    }
  }

  const detectedEntry = detectedKey ? registry.get(detectedKey) : null
  const currentEntry = currentSquadKey ? registry.get(currentSquadKey) : null

  const detectedSquadName = detectedEntry?.name || ''
  const detectedSquadId = detectedEntry?.id || ''
  const resolvedCurrentName =
    String(currentSquadName || '').trim() || currentEntry?.name || 'Portafolio Actual'

  const hasMismatch = Boolean(
    detectedKey &&
      currentSquadKey &&
      detectedKey !== currentSquadKey &&
      detectedSquadName
  )

  return {
    detectedSquadKey: detectedKey,
    detectedSquadName,
    detectedSquadId,
    detectedSource,
    currentSquadKey,
    currentSquadName: resolvedCurrentName,
    hasMismatch,
    matchedAssigneesCount,
    totalAssigneesCount: cleanCsvAssignees.length,
  }
}

function formatDayMonthSpanish(dateOrIso) {
  if (!dateOrIso) return ''
  let dt = null
  if (dateOrIso instanceof Date) {
    dt = dateOrIso
  } else {
    const str = String(dateOrIso).trim()
    const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/)
    if (isoMatch) {
      dt = new Date(
        Number.parseInt(isoMatch[1], 10),
        Number.parseInt(isoMatch[2], 10) - 1,
        Number.parseInt(isoMatch[3], 10)
      )
    }
  }
  if (!dt || Number.isNaN(dt.getTime())) return ''
  const dd = String(dt.getDate()).padStart(2, '0')
  const mes = SPANISH_SHORT_MONTHS[dt.getMonth()] || ''
  return mes ? `${dd} ${mes}` : ''
}

function parseShortDateRangeTokens(rawRangeText, referenceYear = new Date().getFullYear()) {
  const clean = String(rawRangeText || '').trim()
  if (!clean) return { startLabel: '', endLabel: '' }

  // Caso 1: Ya viene con meses en texto (ej. "09 Nov - 20 Nov" o "9 Nov al 20 Nov")
  const textMonthMatch = clean.match(
    /^(\d{1,2})\s+([a-záéíóú]+)\s*(?:[-–—]|al?)\s*(\d{1,2})\s+([a-záéíóú]+)$/i
  )
  if (textMonthMatch) {
    const d1 = String(Number.parseInt(textMonthMatch[1], 10)).padStart(2, '0')
    const m1Idx = SPANISH_MONTH_INDEX_BY_TOKEN[textMonthMatch[2].toLowerCase()]
    const d2 = String(Number.parseInt(textMonthMatch[3], 10)).padStart(2, '0')
    const m2Idx = SPANISH_MONTH_INDEX_BY_TOKEN[textMonthMatch[4].toLowerCase()]
    if (m1Idx !== undefined && m2Idx !== undefined) {
      return {
        startLabel: `${d1} ${SPANISH_SHORT_MONTHS[m1Idx]}`,
        endLabel: `${d2} ${SPANISH_SHORT_MONTHS[m2Idx]}`,
      }
    }
  }

  // Caso 2: Fechas numéricas de ClickUp (ej. "11/9 - 11/20" o "2/3 - 15/3")
  const numMatch = clean.match(
    /^(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?)\s*(?:[-–—]|al?)\s*(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?)$/i
  )
  if (!numMatch) {
    // Caso 3: Cuatro tokens numéricos separados por espacios (ej. "9 21 10 23" de exportaciones ClickUp)
    const textWithoutSprint = clean.replace(/\bsprint[\s_-]*#?\d+\b/gi, '')
    const spaceFourMatch = textWithoutSprint.match(
      /\b(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\b/
    )
    if (spaceFourMatch) {
      const p1 = Number.parseInt(spaceFourMatch[1], 10)
      const p2 = Number.parseInt(spaceFourMatch[2], 10)
      const p3 = Number.parseInt(spaceFourMatch[3], 10)
      const p4 = Number.parseInt(spaceFourMatch[4], 10)
      let isAmerican = true
      if (p1 > 12 || p3 > 12) {
        isAmerican = false
      } else if (p2 > 12 || p4 > 12) {
        isAmerican = true
      }
      const day1 = isAmerican ? p2 : p1
      const mon1 = isAmerican ? p1 : p2
      const day2 = isAmerican ? p4 : p3
      const mon2 = isAmerican ? p3 : p4
      if (
        mon1 >= 1 &&
        mon1 <= 12 &&
        mon2 >= 1 &&
        mon2 <= 12 &&
        day1 >= 1 &&
        day1 <= 31 &&
        day2 >= 1 &&
        day2 <= 31
      ) {
        const d1Str = String(day1).padStart(2, '0')
        const d2Str = String(day2).padStart(2, '0')
        return {
          startLabel: `${d1Str} ${SPANISH_SHORT_MONTHS[mon1 - 1]}`,
          endLabel: `${d2Str} ${SPANISH_SHORT_MONTHS[mon2 - 1]}`,
          startIso: `${referenceYear}-${String(mon1).padStart(2, '0')}-${d1Str}`,
          endIso: `${referenceYear}-${String(mon2).padStart(2, '0')}-${d2Str}`,
        }
      }
    }

    return { startLabel: '', endLabel: '' }
  }

  const parsePair = (raw) => {
    const parts = raw.split(/[/.-]/)
    const p0 = Number.parseInt(parts[0], 10)
    const p1 = Number.parseInt(parts[1], 10)
    const yr =
      parts[2] !== undefined && parts[2] !== ''
        ? parts[2].length === 2
          ? 2000 + Number.parseInt(parts[2], 10)
          : Number.parseInt(parts[2], 10)
        : referenceYear
    return { p0, p1, yr }
  }

  const s = parsePair(numMatch[1])
  const e = parsePair(numMatch[2])
  let isAmerican = false
  if (s.p1 > 12 || e.p1 > 12) {
    isAmerican = true
  } else if (s.p0 > 12 || e.p0 > 12) {
    isAmerican = false
  } else if (s.p0 === e.p0 && s.p1 !== e.p1) {
    isAmerican = true
  } else {
    // Ambos <= 12 y meses distintos: verificar cuál interpretación produce un ciclo coherente (1..45 días)
    const dmyStart = new Date(s.yr, s.p1 - 1, s.p0)
    const dmyEnd = new Date(e.yr, e.p1 - 1, e.p0)
    const mdyStart = new Date(s.yr, s.p0 - 1, s.p1)
    const mdyEnd = new Date(e.yr, e.p0 - 1, e.p1)
    const dmyDays = (dmyEnd.getTime() - dmyStart.getTime()) / 86400000
    const mdyDays = (mdyEnd.getTime() - mdyStart.getTime()) / 86400000
    if ((dmyDays < 0 || dmyDays > 45) && mdyDays >= 0 && mdyDays <= 45) {
      isAmerican = true
    }
  }

  const buildDt = (pair) => {
    const day = isAmerican ? pair.p1 : pair.p0
    const month = isAmerican ? pair.p0 : pair.p1
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    return new Date(pair.yr, month - 1, day)
  }

  const startDt = buildDt(s)
  const endDt = buildDt(e)
  return {
    startLabel: formatDayMonthSpanish(startDt),
    endLabel: formatDayMonthSpanish(endDt),
  }
}

/**
 * Construye el nombre sugerido homologado de un Sprint bajo el estándar obligatorio:
 *   `Sprint {N} - {Nombre del Área} ({DD Mes} - {DD Mes})`
 *   (agregando ` — SOLO COLUMNAS VISIBLES` cuando el formato sea vista corta).
 *
 * Limpia cualquier alias parcial de equipo presente en ClickUp (`- Backend`, `- Web`,
 * `- Mobile`, `- Blockchain`, `- Dinacode`, etc.) para que jamás se duplique.
 *
 * @param {Object} params
 * @returns {string}
 */
export function buildCanonicalHomologatedSprintName({
  rawSprintText = '',
  fileName = '',
  areaName = '',
  startIso = '',
  endIso = '',
  exportType = '',
} = {}) {
  const cleanArea = String(areaName || '').trim() || 'Portafolio'
  const isVisibleOnly = exportType === CSV_EXPORT_MODES.VISIBLE_COLUMNS
  const modeSuffix = isVisibleOnly ? ' — SOLO COLUMNAS VISIBLES' : ''

  const cleanedRaw = String(rawSprintText || '')
    .replace(/[\[\]]/g, '')
    .replace(/\s*[—–-]+\s*(?:solo\s+columnas\s+visibles|todas\s+las\s+columnas|solo\s+visibles).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()

  const cleanedFile = String(fileName || '')
    .replace(/\.csv$/i, '')
    .replace(
      /^\d{4}[-_]\d{2}[-_]\d{2}(?:[T\s_-]\d{2}[:_-]\d{2}(?:[:_-]\d{2}(?:[._]\d+)?)?Z?)?[\s_-]*/i,
      ''
    )
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // 1. Extraer paréntesis de fechas si vienen en el string crudo o nombre de archivo
  let rawParenRange = ''
  let headWithoutDates = cleanedRaw
  const parenMatch = cleanedRaw.match(/^(.*?)\s*[({]\s*([^(){}]+?)\s*[)}]\s*$/)
  if (parenMatch) {
    headWithoutDates = parenMatch[1].trim()
    rawParenRange = parenMatch[2].trim()
  } else if (!cleanedRaw && cleanedFile) {
    const fileParen = cleanedFile.match(/^(.*?)\s*[({]\s*([^(){}]+?)\s*[)}]\s*$/)
    if (fileParen) {
      headWithoutDates = fileParen[1].trim()
      rawParenRange = fileParen[2].trim()
    } else {
      headWithoutDates = cleanedFile
    }
  }

  // 2. Resolver etiquetas {DD Mes} – {DD Mes}
  let startLabel = formatDayMonthSpanish(startIso)
  let endLabel = formatDayMonthSpanish(endIso)
  if ((!startLabel || !endLabel) && rawParenRange) {
    const parsedRange = parseShortDateRangeTokens(rawParenRange)
    startLabel = startLabel || parsedRange.startLabel
    endLabel = endLabel || parsedRange.endLabel
  }
  if ((!startLabel || !endLabel) && cleanedFile) {
    const parsedFileRange = parseShortDateRangeTokens(cleanedFile)
    startLabel = startLabel || parsedFileRange.startLabel
    endLabel = endLabel || parsedFileRange.endLabel
  }
  const dateSegment =
    startLabel && endLabel ? ` (${startLabel} – ${endLabel})` : ''

  // 3. Extraer número de Sprint `Sprint {N}` y limpiar cualquier alias parcial de equipo
  const sprintNumMatch =
    headWithoutDates.match(/\bsprint\s*#?0*(\d+)\b/i) ||
    cleanedFile.match(/\bsprint[\s_-]*#?0*(\d+)\b/i)

  if (sprintNumMatch) {
    const sprintNumber = Number.parseInt(sprintNumMatch[1], 10)
    return `Sprint ${sprintNumber} – ${cleanArea}${dateSegment}${modeSuffix}`
  }

  // Respaldo cuando el ciclo no contiene número explícito de Sprint: limpiar alias parciales del equipo
  let cleanBaseTitle = headWithoutDates
    .replace(
      /\b(?:backend(?:\s*core)?|back\s*end|app\s*web|web\s*app|frontend(?:\s*web)?|web|app\s*mobile|mobile\s*app|app\s*movil|mobile|movil|blockchain|dinacode|dina\s*code|sae|qa(?:\s*&\s*testing)?|devops|infraestructura|solo\s+columnas\s+visibles|todas\s+las\s+columnas|solo\s+visibles|visibles|todas)\b/gi,
      ' '
    )
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()

  if (!cleanBaseTitle || /^sprint$/i.test(cleanBaseTitle)) {
    return `Sprint - ${cleanArea}${dateSegment}${modeSuffix}`
  }

  return `${cleanBaseTitle} - ${cleanArea}${dateSegment}${modeSuffix}`
}

/**
 * Resume las capacidades y conteos de un conjunto de filas ya hidratadas de un Sprint
 * para contrastar regresiones contra un nuevo archivo CSV.
 *
 * @param {Array<Object>} previousRows
 * @returns {Object|null}
 */
function summarizePreviousSprintRows(previousRows = []) {
  if (!Array.isArray(previousRows) || previousRows.length === 0) return null

  const typeSummary = summarizeRowsByTaskType(previousRows)

  let explicitTypeCount = 0
  let explicitSprintCount = 0
  let tagsDataCount = 0
  let appVersionsCount = 0
  let complexityCount = 0
  let startDateCount = 0
  let devEndDateCount = 0
  let mrApproverCount = 0

  for (const row of previousRows) {
    if (!row || typeof row !== 'object') continue
    if (normalizeClickUpVocabularyKey(extractRawTaskType(row))) {
      explicitTypeCount += 1
    }
    const rawSprint = row['Sprints'] ?? row['Sprint'] ?? row['sprints']
    if (!row.sprintInherited && !isSprintValueEmpty(rawSprint)) {
      explicitSprintCount += 1
    }
    if (Array.isArray(row.tags) && row.tags.length > 0) {
      tagsDataCount += 1
    }
    if (
      row.versionLabel ||
      (Array.isArray(row.appVersions) && row.appVersions.length > 0)
    ) {
      appVersionsCount += 1
    }
    if (extractRowComplexity(row)) complexityCount += 1
    if (extractRowStartDate(row)) startDateCount += 1
    if (extractRowDevEndDate(row)) devEndDateCount += 1
    if (extractRowMrApprover(row)) mrApproverCount += 1
  }

  return {
    tasksCount: previousRows.length,
    bugsCount: typeSummary.bugsCount,
    husAndTasksCount: typeSummary.userStoriesCount + typeSummary.tasksCount,
    epicsCount: typeSummary.epicsCount,
    explicitTypeCount,
    explicitSprintCount,
    tagsDataCount,
    appVersionsCount,
    complexityCount,
    startDateCount,
    devEndDateCount,
    mrApproverCount,
  }
}

/**
 * Construye el objeto completo y ligero `ingestionAudit` a partir de un arreglo de filas
 * sanitizadas y enriquecidas con jerarquía (`prunedRows`).
 *
 * Se utiliza tanto en la pre-ingesta / carga fresca como en `reprocessStoredSprintRows`
 * al rehidratar Sprints previamente almacenados en `localStorage` o Firestore.
 *
 * @param {Array<Object>} rows - Filas sanitizadas y con jerarquía resuelta
 * @param {Object} [options={}]
 * @returns {Object} Objeto serializable `ingestionAudit`
 */
export function buildIngestionAuditFromRows(rows = [], options = {}) {
  const safeRows = Array.isArray(rows) ? rows : []
  const validRowCount = safeRows.length
  const rawRowCount =
    typeof options.rawRowCount === 'number' && options.rawRowCount >= validRowCount
      ? options.rawRowCount
      : validRowCount
  const discardedRowCount = Math.max(0, rawRowCount - validRowCount)

  // Inferir cabeceras si venimos desde filas almacenadas sin `rawColumns`
  let inferredHeaders = Array.isArray(options.rawColumns) ? options.rawColumns : null
  let isInferredFromStoredRows = false

  if (!inferredHeaders) {
    isInferredFromStoredRows = true
    const keySet = new Set()
    for (const r of safeRows) {
      if (!r || typeof r !== 'object') continue
      for (const k of Object.keys(r)) {
        if (!INTERNAL_SYNTHETIC_ROW_FIELDS.includes(k)) {
          keySet.add(k)
        }
      }
    }
    inferredHeaders = Array.from(keySet)
  }

  let headerMeta = inspectCsvHeaderMetadata(
    inferredHeaders,
    options.savedHeaderMeta || null
  )

  // Si inferimos desde filas ya guardadas sin `savedHeaderMeta` donde `sanitizeAndPruneClickUpRow`
  // inyecta `tags: []`, `'Task Type'` y `'Sprints'` heredado, depurar presencia real para Sprints previos
  if (isInferredFromStoredRows && !options.savedHeaderMeta) {
    let cleanedStoredHeaders = [...headerMeta.detectedHeaders]
    const anyTags = safeRows.some((r) => Array.isArray(r?.tags) && r.tags.length > 0)
    const anyExplicitSprint = safeRows.some(
      (r) => !r?.sprintInherited && !isSprintValueEmpty(r?.['Sprints'] ?? r?.['Sprint'] ?? r?.['sprints'])
    )

    if (headerMeta.exportType === CSV_EXPORT_MODES.VISIBLE_COLUMNS) {
      if (!anyTags) {
        cleanedStoredHeaders = cleanedStoredHeaders.filter(
          (h) => h.toLowerCase() !== 'tags'
        )
      }
      if (!anyExplicitSprint) {
        cleanedStoredHeaders = cleanedStoredHeaders.filter(
          (h) => !/^sprints?$/i.test(h)
        )
      }
      const hasShortTypeHeader = cleanedStoredHeaders.some(
        (h) => h.toLowerCase() === 'type' || h.toLowerCase() === 'tipo'
      )
      if (hasShortTypeHeader) {
        cleanedStoredHeaders = cleanedStoredHeaders.filter(
          (h) => h !== 'Task Type'
        )
      }
      headerMeta = inspectCsvHeaderMetadata(cleanedStoredHeaders, null)
    }
  }

  // Conteos de tipos y campos por fila usando el diccionario oficial de Dominio
  const typeSummary = summarizeRowsByTaskType(safeRows)
  const deliverableRowsCount = Math.max(0, typeSummary.nonEpicRowsCount)

  let missingTaskIdCount = 0
  let missingTaskNameCount = 0
  let explicitTypeCount = 0
  let heuristicTypeCount = 0
  let explicitSprintCount = 0
  let rowsWithTagsCount = 0
  let bugsWithVersionCount = 0
  let rowsWithParentIdCount = 0
  let rowsWithComplexityCount = 0
  let rowsWithPriorityCount = 0
  let rowsWithStartDateCount = 0
  let rowsWithDevEndDateCount = 0
  let rowsWithDateCreatedCount = 0
  let rowsWithDateClosedCount = 0
  let rowsWithMrApproverCount = 0
  let rowsWithDirectAssigneeCount = 0
  let assignedDeliverableCount = 0
  let unassignedDeliverableCount = 0
  let rowsWithStatusCount = 0
  let mappedStatusCount = 0
  let unmappedStatusCount = 0

  const uniqueDevelopersMap = new Map()
  const uniqueApproversSet = new Set()
  const versionCountsMap = new Map()
  const platformsSet = new Set()
  const priorityValuesMap = new Map()
  const uniqueStatusesSet = new Set()
  const referencedParentIds = new Set()
  const sprintLabelsFreq = new Map()

  const anomalyCounts = {
    totalTasksWithAnomalies: 0,
    [TASK_ANOMALY_CODES.FOREIGN_SQUAD_INFILTRATION]: 0,
    [TASK_ANOMALY_CODES.HEURISTIC_TYPE]: 0,
    [TASK_ANOMALY_CODES.UNASSIGNED]: 0,
    [TASK_ANOMALY_CODES.UNMAPPED_STATUS]: 0,
    [TASK_ANOMALY_CODES.MISSING_VERSION]: 0,
    [TASK_ANOMALY_CODES.MISSING_CYCLE_DATES]: 0,
    [TASK_ANOMALY_CODES.IDENTITY_MISSING]: 0,
  }

  const taskAnomalies = []

  for (let idx = 0; idx < safeRows.length; idx++) {
    const row = safeRows[idx]
    if (!row || typeof row !== 'object') continue

    const taskId = String(
      row['Task ID'] ?? row.task_id ?? row['Custom ID'] ?? ''
    ).trim()
    const taskName = String(
      row['Task Name'] ?? row.task_name ?? row.name ?? ''
    ).trim()

    const lacksId = !taskId
    const lacksName = !taskName
    if (lacksId) missingTaskIdCount += 1
    if (lacksName) missingTaskNameCount += 1

    const typeDesc = classifyClickUpTaskType(row)
    const isContainerEpic = isContainerEpicTask(row)
    const rawType = extractRawTaskType(row)
    const hasExplicitType = Boolean(normalizeClickUpVocabularyKey(rawType))

    if (hasExplicitType) {
      explicitTypeCount += 1
    } else {
      heuristicTypeCount += 1
    }

    const rawSprint = row['Sprints'] ?? row['Sprint'] ?? row['sprints']
    if (!row.sprintInherited && !isSprintValueEmpty(rawSprint)) {
      explicitSprintCount += 1
      const cleanSprintStr = String(rawSprint).replace(/[\[\]]/g, '').trim()
      if (cleanSprintStr) {
        sprintLabelsFreq.set(
          cleanSprintStr,
          (sprintLabelsFreq.get(cleanSprintStr) || 0) + 1
        )
      }
    }

    const hasTags = Array.isArray(row.tags)
      ? row.tags.length > 0
      : hasCellData(row.tags)
    if (hasTags) rowsWithTagsCount += 1

    // Recolección de versiones y plataformas para chips de inventario
    const rowVersions =
      Array.isArray(row.appVersions) && row.appVersions.length > 0
        ? row.appVersions
        : row.versionLabel
          ? [row.versionLabel]
          : []
    for (const ver of rowVersions) {
      const cleanVer = String(ver || '').trim()
      if (cleanVer) {
        versionCountsMap.set(cleanVer, (versionCountsMap.get(cleanVer) || 0) + 1)
      }
    }

    if (row.platform) {
      if (row.platform === 'Android & iOS') {
        platformsSet.add('Android')
        platformsSet.add('iOS')
      } else {
        platformsSet.add(String(row.platform).trim())
      }
    }

    const hasVersion = rowVersions.length > 0
    if (typeDesc.isBug && hasVersion) {
      bugsWithVersionCount += 1
    }

    const rawParentId = extractRowRawParentId(row)
    if (rawParentId) {
      rowsWithParentIdCount += 1
      referencedParentIds.add(rawParentId)
    }
    const subtaskChildIds = splitNormalizedIds(
      row["Subtask ID's"] ?? row.subtask_ids ?? row['Subtasks']
    )
    if (subtaskChildIds.length > 0 && taskId) {
      referencedParentIds.add(extractRowTaskId(row))
    }

    const complexityVal = extractRowComplexity(row)
    if (complexityVal) rowsWithComplexityCount += 1

    const priorityVal = extractRowPriority(row)
    if (priorityVal) {
      rowsWithPriorityCount += 1
      priorityValuesMap.set(
        priorityVal,
        (priorityValuesMap.get(priorityVal) || 0) + 1
      )
    }

    const startDateVal = extractRowStartDate(row)
    if (startDateVal) rowsWithStartDateCount += 1

    const devEndDateVal = extractRowDevEndDate(row)
    if (devEndDateVal) rowsWithDevEndDateCount += 1

    const dateCreatedVal = extractRowDateCreated(row)
    if (dateCreatedVal) rowsWithDateCreatedCount += 1

    const dateClosedVal = extractRowFallbackCloseDate(row)
    if (dateClosedVal) rowsWithDateClosedCount += 1

    const mrApproverVal = extractRowMrApprover(row)
    if (mrApproverVal) {
      rowsWithMrApproverCount += 1
      for (const approver of splitAssigneeNames(mrApproverVal)) {
        uniqueApproversSet.add(approver.toLowerCase())
      }
    }

    // Assignee directo y único por desarrollador (excluyendo tareas infiltradas de otro Squad del padrón oficial)
    const isForeignSquadRow =
      row.isForeignSquadTask === true ||
      row.incongruenceType === 'INFILTRACION_SQUAD_EXTERNO'
    const directAssignee = extractRowAssignee(row, true)
    const effectiveAssignee = extractRowAssignee(row, false)
    if (!isForeignSquadRow) {
      if (directAssignee || effectiveAssignee) {
        rowsWithDirectAssigneeCount += 1
      }
      for (const devName of splitAssigneeNames(effectiveAssignee || directAssignee)) {
        const keyLower = devName.toLowerCase()
        if (!uniqueDevelopersMap.has(keyLower)) {
          uniqueDevelopersMap.set(keyLower, devName)
        }
      }

      if (!isContainerEpic) {
        if (effectiveAssignee) {
          assignedDeliverableCount += 1
        } else {
          unassignedDeliverableCount += 1
        }
      }
    }

    // Estado oficial según clickupStatusVocabulary.js
    const rawStatusStr = String(row['Status'] ?? row.status ?? '').trim()
    if (rawStatusStr) rowsWithStatusCount += 1
    const statusDesc = resolveClickUpStatusDescriptor(row)
    if (rawStatusStr) {
      uniqueStatusesSet.add(
        String(statusDesc?.key || statusDesc?.label || rawStatusStr).toLowerCase()
      )
    }
    if (statusDesc.isUnmapped) {
      unmappedStatusCount += 1
    } else {
      mappedStatusCount += 1
    }

    // Registro compacto de anomalías por tarea para el Modal de Auditoría
    const rowCodes = []
    const rowIssues = []

    if (isForeignSquadRow) {
      rowCodes.push(TASK_ANOMALY_CODES.FOREIGN_SQUAD_INFILTRATION)
      const parentOrigin = String(
        row['Parent Name'] ?? row.parentEpicName ?? row.parentName ?? ''
      ).trim()
      const folderOrigin = String(row['Folder'] ?? row.folder ?? '').trim()
      const listOrigin = String(row['List'] ?? row.list ?? '').trim()
      const sprintsOrigin = Array.isArray(row.sprintsList) && row.sprintsList.length > 0
        ? `[${row.sprintsList.join(', ')}]`
        : String(row.rawSprintsCell ?? row['Sprints'] ?? row.sprints ?? '').trim()
      const assigneeDisplay =
        row.primaryAssignee && row.primaryAssignee !== 'Sin responsable'
          ? row.primaryAssignee
          : effectiveAssignee || directAssignee || 'Sin responsable'

      const originPieces = [
        `Responsable: ${assigneeDisplay}`,
        parentOrigin ? `Padre: «${parentOrigin}»` : '',
        folderOrigin || listOrigin
          ? `Carpeta/Lista: «${[folderOrigin, listOrigin].filter(Boolean).join(' / ')}»`
          : '',
        sprintsOrigin ? `Sprints: ${sprintsOrigin}` : '',
      ].filter(Boolean)

      rowIssues.push(
        `Infiltrada desde ${row.foreignSquadLabel || 'otro Squad / Épica externa'} (${originPieces.join(' · ')}) — Aislada de los KPIs del Sprint`
      )
      anomalyCounts[TASK_ANOMALY_CODES.FOREIGN_SQUAD_INFILTRATION] += 1
    }

    if (lacksId || lacksName) {
      rowCodes.push(TASK_ANOMALY_CODES.IDENTITY_MISSING)
      rowIssues.push(
        lacksId && lacksName
          ? 'Sin Task ID ni Task Name'
          : lacksId
            ? 'Sin Task ID'
            : 'Sin Task Name'
      )
      anomalyCounts[TASK_ANOMALY_CODES.IDENTITY_MISSING] += 1
    }

    if (!hasExplicitType) {
      rowCodes.push(TASK_ANOMALY_CODES.HEURISTIC_TYPE)
      rowIssues.push(`Tipo vacío resuelto por heurística (${typeDesc.shortLabel})`)
      anomalyCounts[TASK_ANOMALY_CODES.HEURISTIC_TYPE] += 1
    }

    if (!isContainerEpic && !effectiveAssignee) {
      rowCodes.push(TASK_ANOMALY_CODES.UNASSIGNED)
      rowIssues.push('Sin Assignee')
      anomalyCounts[TASK_ANOMALY_CODES.UNASSIGNED] += 1
    }

    if (statusDesc.isUnmapped) {
      rowCodes.push(TASK_ANOMALY_CODES.UNMAPPED_STATUS)
      rowIssues.push(
        rawStatusStr
          ? `Estado no estándar ("${rawStatusStr}")`
          : 'Estado vacío'
      )
      anomalyCounts[TASK_ANOMALY_CODES.UNMAPPED_STATUS] += 1
    }

    if (typeDesc.isBug && !hasVersion) {
      rowCodes.push(TASK_ANOMALY_CODES.MISSING_VERSION)
      rowIssues.push('Sin etiquetas de versión')
      anomalyCounts[TASK_ANOMALY_CODES.MISSING_VERSION] += 1
    }

    // Fechas de ciclo: exigibles cuando el entregable ya inició o salió de desarrollo
    if (!isContainerEpic && !statusDesc.isBacklog && !statusDesc.isUnmapped) {
      const missingStart = !startDateVal
      const missingEnd =
        statusDesc.hasExitedDevelopment &&
        !devEndDateVal &&
        !dateClosedVal

      if (missingStart || missingEnd) {
        rowCodes.push(TASK_ANOMALY_CODES.MISSING_CYCLE_DATES)
        if (missingStart && missingEnd) {
          rowIssues.push('Sin fechas de ciclo (Start Date y Fin DES)')
        } else if (missingStart) {
          rowIssues.push('Sin fechas de ciclo (falta Start Date)')
        } else {
          rowIssues.push('Sin fechas de ciclo (falta Fecha de Fin DES)')
        }
        anomalyCounts[TASK_ANOMALY_CODES.MISSING_CYCLE_DATES] += 1
      }
    }

    if (rowCodes.length > 0) {
      anomalyCounts.totalTasksWithAnomalies += 1
      if (taskAnomalies.length < MAX_PERSISTED_TASK_ANOMALIES) {
        taskAnomalies.push({
          id: taskId || `fila-${idx + 1}`,
          title: (taskName || 'Tarea sin título').slice(0, 140),
          assignee:
            row.primaryAssignee && row.primaryAssignee !== 'Sin responsable'
              ? row.primaryAssignee
              : effectiveAssignee || directAssignee || 'Sin responsable',
          parentName: String(row['Parent Name'] ?? row.parentEpicName ?? '').trim() || '',
          folderList: [String(row['Folder'] ?? '').trim(), String(row['List'] ?? '').trim()]
            .filter(Boolean)
            .join(' / '),
          sprintsText:
            Array.isArray(row.sprintsList) && row.sprintsList.length > 0
              ? `[${row.sprintsList.join(', ')}]`
              : String(row.rawSprintsCell ?? row['Sprints'] ?? '').trim(),
          isForeignSquadTask: isForeignSquadRow,
          status: rawStatusStr || 'Sin estado',
          statusLabel: statusDesc.displayLabel || rawStatusStr || 'Sin clasificar',
          statusHex: statusDesc.colorHex || '#94A3B8',
          url: row.clickupUrl || buildClickUpTaskUrl(taskId),
          codes: rowCodes,
          issues: rowIssues,
        })
      }
    }
  }

  // Calcular jerarquía: Épicas, Tareas Padre (no épicas con descendientes) y Subtareas vinculadas
  let parentTasksCount = 0
  let linkedSubtasksCount = 0
  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue
    const rowId = extractRowTaskId(row)
    const isEpic = isContainerEpicTask(row)
    if (
      !isEpic &&
      (Number(row.descendantCount || 0) > 0 ||
        (rowId && referencedParentIds.has(rowId)))
    ) {
      parentTasksCount += 1
    }
    if (
      extractRowRawParentId(row) ||
      Number(row.hierarchyDepth || 0) > 0 ||
      Boolean(row.parentEpicId)
    ) {
      linkedSubtasksCount += 1
    }
  }

  // Sobrescribir conteos de identidad si se detectaron antes de descartar filas
  if (
    typeof options.missingTaskIdCount === 'number' &&
    options.missingTaskIdCount > missingTaskIdCount
  ) {
    missingTaskIdCount = options.missingTaskIdCount
  }
  if (
    typeof options.missingTaskNameCount === 'number' &&
    options.missingTaskNameCount > missingTaskNameCount
  ) {
    missingTaskNameCount = options.missingTaskNameCount
  }

  // Evaluador uniforme del estado de cada columna clave contra el diccionario del sistema
  const resolveColState = (isPresentInCsv, filledCount) => {
    if (!isPresentInCsv) return COLUMN_AUDIT_STATES.MISSING
    if (filledCount <= 0) return COLUMN_AUDIT_STATES.EMPTY
    return COLUMN_AUDIT_STATES.WITH_DATA
  }

  const formatFieldBadge = (state, totalRows) => {
    if (state === COLUMN_AUDIT_STATES.WITH_DATA) return '🟢 Con datos'
    if (state === COLUMN_AUDIT_STATES.EMPTY) {
      return `🟡 Columna presente pero vacía 0/${totalRows}`
    }
    return '🔴 Columna no incluida en este CSV'
  }

  const buildFieldEntry = ({
    key,
    label,
    canonicalHeader,
    isPresent,
    filledCount,
    totalRows = validRowCount,
    metaNote = '',
    chips = [],
  }) => {
    const safeFilled = Math.max(0, Math.min(totalRows, Number(filledCount || 0)))
    const state = resolveColState(isPresent, safeFilled)
    return {
      key,
      label,
      canonicalHeader,
      state,
      statusBadge: formatFieldBadge(state, totalRows),
      filledCount: isPresent ? safeFilled : 0,
      totalRows,
      occupancyLabel: `${isPresent ? safeFilled : 0}/${totalRows} filas con dato`,
      occupancyPct:
        isPresent && totalRows > 0
          ? Math.round((safeFilled / totalRows) * 100)
          : 0,
      metaNote,
      chips,
    }
  }

  // Resúmenes estructurados de versiones, plataformas, desarrolladores y jerarquía
  const sortedVersions = Array.from(versionCountsMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([ver]) => ver)
  const detectedPlatforms = ['Android', 'iOS', 'SAE'].filter((p) =>
    platformsSet.has(p)
  )
  const uniqueDeveloperNames = Array.from(uniqueDevelopersMap.values())
  const dominantDetectedSprint =
    options.detectedSprintName ||
    Array.from(sprintLabelsFreq.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
    ''

  const extractedTagsSummary = {
    versions: sortedVersions,
    platforms: detectedPlatforms,
    rowsWithTagsCount,
    bugsWithVersionCount,
  }

  const developersSummary = {
    uniqueCount: uniqueDeveloperNames.length,
    names: uniqueDeveloperNames,
    unassignedDeliverableCount,
  }

  const hierarchySummary = {
    epicsCount: typeSummary.epicsCount,
    parentTasksCount,
    subtasksCount: Math.max(rowsWithParentIdCount, linkedSubtasksCount),
    rowsWithParentIdCount,
  }

  // ==========================================================================
  // MATRIZ COMPLETA DE 15 CAMPOS CLAVE Y OCUPACIÓN (X/Total filas con dato)
  // ==========================================================================
  const tagChips = [
    ...sortedVersions.map((ver) => ({ label: ver, tone: 'lime' })),
    ...detectedPlatforms.map((plat) => ({ label: plat, tone: 'cyan' })),
  ]

  const devChips = [
    {
      label: `${uniqueDeveloperNames.length} ${uniqueDeveloperNames.length === 1 ? 'desarrollador único' : 'desarrolladores únicos'}`,
      tone: uniqueDeveloperNames.length > 0 ? 'cyan' : 'amber',
    },
    ...(unassignedDeliverableCount > 0
      ? [{ label: `${unassignedDeliverableCount} sin asignar`, tone: 'amber' }]
      : []),
    ...uniqueDeveloperNames.slice(0, 4).map((name) => ({
      label: name,
      tone: 'neutral',
    })),
    ...(uniqueDeveloperNames.length > 4
      ? [{ label: `+${uniqueDeveloperNames.length - 4} más`, tone: 'neutral' }]
      : []),
  ]

  const priorityChips = Array.from(priorityValuesMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([prio, cnt]) => ({
      label: `${prio} (${cnt})`,
      tone: /urgent|urgente|high|alta/i.test(prio) ? 'coral' : 'cyan',
    }))

  const fieldInventory = [
    buildFieldEntry({
      key: 'taskId',
      label: 'Task ID',
      canonicalHeader: 'Task ID',
      isPresent: headerMeta.presentKeys.taskId || validRowCount - missingTaskIdCount > 0,
      filledCount: Math.max(0, validRowCount - missingTaskIdCount),
      metaNote:
        missingTaskIdCount === 0
          ? 'Identificador único 1:1 para enlaces directos a ClickUp'
          : `${missingTaskIdCount} fila(s) sin Task ID`,
    }),
    buildFieldEntry({
      key: 'taskName',
      label: 'Task Name',
      canonicalHeader: 'Task Name',
      isPresent: headerMeta.presentKeys.taskName || validRowCount - missingTaskNameCount > 0,
      filledCount: Math.max(0, validRowCount - missingTaskNameCount),
      metaNote:
        missingTaskNameCount === 0
          ? '100% de filas con nombre de tarea legible'
          : `${missingTaskNameCount} fila(s) sin nombre`,
    }),
    buildFieldEntry({
      key: 'taskType',
      label: 'Task Type / Type',
      canonicalHeader: 'Task Type',
      isPresent: headerMeta.presentKeys.taskType,
      filledCount: explicitTypeCount,
      chips: [
        {
          label: `${explicitTypeCount} explícito${explicitTypeCount === 1 ? '' : 's'}`,
          tone: explicitTypeCount > 0 ? 'lime' : 'neutral',
        },
        {
          label: `${heuristicTypeCount} por heurística`,
          tone: heuristicTypeCount > 0 ? 'cyan' : 'neutral',
        },
      ],
      metaNote: `Detectados: ${typeSummary.bugsCount} Bugs · ${typeSummary.userStoriesCount + typeSummary.tasksCount} HUs/Tareas · ${typeSummary.epicsCount} Épicas`,
    }),
    buildFieldEntry({
      key: 'status',
      label: 'Status',
      canonicalHeader: 'Status',
      isPresent: headerMeta.presentKeys.status,
      filledCount: rowsWithStatusCount,
      chips: [
        { label: `${mappedStatusCount} vocabulario oficial`, tone: 'lime' },
        ...(unmappedStatusCount > 0
          ? [{ label: `${unmappedStatusCount} no estándar`, tone: 'coral' }]
          : []),
      ],
      metaNote: 'Estados de flujo para KPI 02, KPI 03 y tarjetas de equipo',
    }),
    buildFieldEntry({
      key: 'assignee',
      label: 'Assignee',
      canonicalHeader: 'Assignee',
      isPresent: headerMeta.presentKeys.assignee,
      filledCount: rowsWithDirectAssigneeCount,
      chips: devChips,
      metaNote: 'Distribución de carga y autoría por desarrollador',
    }),
    buildFieldEntry({
      key: 'tags',
      label: 'Tags / Etiquetas',
      canonicalHeader: 'tags',
      isPresent: headerMeta.presentKeys.tags,
      filledCount: rowsWithTagsCount,
      chips: tagChips,
      metaNote:
        sortedVersions.length > 0 || detectedPlatforms.length > 0
          ? `${sortedVersions.length} versión(es) extraída(s) · ${bugsWithVersionCount}/${typeSummary.bugsCount} Bugs con versión`
          : 'Sin etiquetas de versión ni plataforma Android/iOS en el archivo',
    }),
    buildFieldEntry({
      key: 'sprints',
      label: 'Sprints',
      canonicalHeader: 'Sprints',
      isPresent: headerMeta.presentKeys.sprints,
      filledCount: explicitSprintCount,
      chips:
        explicitSprintCount > 0 && dominantDetectedSprint
          ? [{ label: dominantDetectedSprint, tone: 'cyan' }]
          : [{ label: 'Nombre por respaldo / archivo', tone: 'amber' }],
      metaNote:
        explicitSprintCount > 0
          ? `${explicitSprintCount} explícitas · ${Math.max(0, validRowCount - explicitSprintCount)} heredadas`
          : 'Sin Sprints explícito en filas (usa respaldo editable)',
    }),
    buildFieldEntry({
      key: 'parentId',
      label: 'Parent ID',
      canonicalHeader: 'Parent ID',
      isPresent: headerMeta.presentKeys.parentId,
      filledCount: rowsWithParentIdCount,
      chips: [
        {
          label: `${hierarchySummary.epicsCount} Épicas`,
          tone: hierarchySummary.epicsCount > 0 ? 'lime' : 'neutral',
        },
        {
          label: `${hierarchySummary.parentTasksCount} Tareas Padre`,
          tone: hierarchySummary.parentTasksCount > 0 ? 'cyan' : 'neutral',
        },
        {
          label: `${hierarchySummary.subtasksCount} Subtareas vinculadas`,
          tone: hierarchySummary.subtasksCount > 0 ? 'cyan' : 'neutral',
        },
      ],
      metaNote: 'Árbol jerárquico de Épicas, historias padre y subtareas',
    }),
    buildFieldEntry({
      key: 'complexity',
      label: 'Complejidad',
      canonicalHeader: 'Complejidad (drop down)',
      isPresent: headerMeta.presentKeys.complexity,
      filledCount: rowsWithComplexityCount,
      metaNote:
        rowsWithComplexityCount > 0
          ? 'Ponderación activa para Valor Limpio (pts) y KPI 01'
          : 'Sin complejidad registrada (Valor Limpio proyectará 0 pts)',
    }),
    buildFieldEntry({
      key: 'priority',
      label: 'Priority',
      canonicalHeader: 'Priority',
      isPresent: headerMeta.presentKeys.priority,
      filledCount: rowsWithPriorityCount,
      chips: priorityChips,
      metaNote: 'Nivel de prioridad y criticidad de incidencias en KPI 02',
    }),
    buildFieldEntry({
      key: 'mrApprover',
      label: 'Aprobador MR',
      canonicalHeader: 'Aprobador MR (users)',
      isPresent: headerMeta.presentKeys.mrApprover,
      filledCount: rowsWithMrApproverCount,
      chips:
        uniqueApproversSet.size > 0
          ? [{ label: `${uniqueApproversSet.size} revisor(es) MR`, tone: 'cyan' }]
          : [],
      metaNote: 'Revisión de código y gobernanza de Pull Requests',
    }),
    buildFieldEntry({
      key: 'startDate',
      label: 'Start Date',
      canonicalHeader: 'Start Date',
      isPresent: headerMeta.presentKeys.startDate,
      filledCount: rowsWithStartDateCount,
      metaNote: 'Inicio técnico para Tiempo de Construcción (KPI 01) y MTTR (KPI 02)',
    }),
    buildFieldEntry({
      key: 'devEndDate',
      label: 'Fecha de Fin (DES)',
      canonicalHeader: 'Fecha de Fin (DES) (date)',
      isPresent: headerMeta.presentKeys.devEndDate,
      filledCount: rowsWithDevEndDateCount,
      metaNote: 'Cierre técnico de desarrollo en KPI 01 y Velocidad KPI 02',
    }),
    buildFieldEntry({
      key: 'dateCreated',
      label: 'Date Created',
      canonicalHeader: 'Date Created',
      isPresent: headerMeta.presentKeys.dateCreated,
      filledCount: rowsWithDateCreatedCount,
      metaNote: 'Fecha de creación y trazabilidad histórica del ticket',
    }),
    buildFieldEntry({
      key: 'dateClosed',
      label: 'Date Closed',
      canonicalHeader: 'Date Closed',
      isPresent: headerMeta.presentKeys.dateClosed,
      filledCount: rowsWithDateClosedCount,
      metaNote: 'Fecha de cierre final y respaldo de ciclo completado',
    }),
  ]

  // Evaluaciones de impacto en KPIs para alertas concisas
  const usedFallbackSprintName = explicitSprintCount === 0
  const effectiveDeliverableDenom = deliverableRowsCount || validRowCount

  const taskTypeState = resolveColState(
    headerMeta.presentKeys.taskType,
    explicitTypeCount
  )
  const sprintsState = resolveColState(
    headerMeta.presentKeys.sprints,
    explicitSprintCount
  )
  const tagsState = resolveColState(headerMeta.presentKeys.tags, rowsWithTagsCount)
  const complexityState = resolveColState(
    headerMeta.presentKeys.complexity,
    rowsWithComplexityCount
  )
  const startDateState = resolveColState(
    headerMeta.presentKeys.startDate,
    rowsWithStartDateCount
  )
  const devEndDateState = resolveColState(
    headerMeta.presentKeys.devEndDate,
    rowsWithDevEndDateCount
  )
  const assigneeState = resolveColState(
    headerMeta.presentKeys.assignee,
    assignedDeliverableCount || (validRowCount > 0 && deliverableRowsCount === 0 ? 1 : 0)
  )
  const statusState = resolveColState(
    headerMeta.presentKeys.status,
    mappedStatusCount + unmappedStatusCount
  )

  const columnChecks = [
    {
      key: 'taskType',
      columnName: `${CLICKUP_ACTIVE_COLUMNS[0]} / Type`,
      state: taskTypeState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[taskTypeState],
      filledCount: explicitTypeCount,
      targetCount: validRowCount,
      explicitTypeCount,
      heuristicTypeCount,
      detailText:
        taskTypeState === COLUMN_AUDIT_STATES.MISSING
          ? `Ausente · ${heuristicTypeCount} resueltas por heurística`
          : `${explicitTypeCount} explícitas · ${heuristicTypeCount} por heurística`,
      kpiImpact: 'Clasificación oficial de Bugs, HUs y Épicas en KPI 02 y KPI 03',
      bulletAlert:
        taskTypeState === COLUMN_AUDIT_STATES.MISSING
          ? `Task Type / Type ausente en CSV → ${validRowCount}/${validRowCount} tareas clasificadas por heurística de respaldo (KPI 02 y KPI 03)`
          : taskTypeState === COLUMN_AUDIT_STATES.EMPTY
            ? `Task Type / Type vacía en ${validRowCount}/${validRowCount} filas → Clasificación resuelta por heurística de respaldo (KPI 02 y KPI 03)`
            : null,
    },
    {
      key: 'sprints',
      columnName: CLICKUP_ACTIVE_COLUMNS[6],
      state: sprintsState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[sprintsState],
      filledCount: explicitSprintCount,
      targetCount: validRowCount,
      usedFallbackSprintName,
      detailText:
        sprintsState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `Explícita en ${explicitSprintCount}/${validRowCount} filas`
          : 'Usó nombre de respaldo (sin Sprints explícito)',
      kpiImpact: 'Detección oficial del ciclo y validación de alcance en KPI 09',
      bulletAlert:
        sprintsState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Sprints ausente (usará nombre de respaldo) → Impacta validación de alcance oficial en KPI 09'
          : sprintsState === COLUMN_AUDIT_STATES.EMPTY
            ? `Columna Sprints vacía en ${validRowCount}/${validRowCount} filas (usará nombre de respaldo) → Impacta alcance en KPI 09`
            : null,
    },
    {
      key: 'tags',
      columnName: `${CLICKUP_ACTIVE_COLUMNS[5]} / Tags`,
      state: tagsState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[tagsState],
      filledCount: rowsWithTagsCount,
      targetCount: validRowCount,
      bugsWithVersionCount,
      detailText:
        tagsState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `${rowsWithTagsCount}/${validRowCount} tareas con tags (${bugsWithVersionCount}/${typeSummary.bugsCount} Bugs con versión)`
          : 'Sin etiquetas de versión ni plataforma',
      kpiImpact: 'Desglose de versiones de App y plataforma Android/iOS en KPI 02 y KPI 05',
      bulletAlert:
        tagsState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna tags ausente en el CSV → Sin versiones de App ni plataforma Android/iOS en KPI 02 y KPI 05'
          : tagsState === COLUMN_AUDIT_STATES.EMPTY
            ? `Columna tags vacía en ${validRowCount}/${validRowCount} filas → KPI 02 y KPI 05 sin versiones ni Android/iOS`
            : null,
    },
    {
      key: 'complexity',
      columnName: CLICKUP_ACTIVE_COLUMNS[8],
      state: complexityState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[complexityState],
      filledCount: rowsWithComplexityCount,
      targetCount: effectiveDeliverableDenom,
      detailText:
        complexityState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `${rowsWithComplexityCount}/${effectiveDeliverableDenom} entregables con complejidad`
          : `Vacía en ${validRowCount}/${validRowCount} filas`,
      kpiImpact: 'Valor Limpio (pts) y Tiempo de Ciclo por Complejidad en KPI 01 / KPI 03',
      bulletAlert:
        complexityState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Complejidad (drop down) ausente → Valor Limpio proyectará 0 pts y KPI 01 sin dificultad'
          : complexityState === COLUMN_AUDIT_STATES.EMPTY
            ? `Complejidad vacía en ${validRowCount}/${validRowCount} filas → Valor Limpio proyectará 0 pts`
            : null,
    },
    {
      key: 'startDate',
      columnName: CLICKUP_ACTIVE_COLUMNS[4],
      state: startDateState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[startDateState],
      filledCount: rowsWithStartDateCount,
      targetCount: effectiveDeliverableDenom,
      detailText:
        startDateState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `${rowsWithStartDateCount}/${effectiveDeliverableDenom} entregables con inicio`
          : `Sin fecha de inicio en ${validRowCount}/${validRowCount} filas`,
      kpiImpact: 'Tiempo Real de Construcción (KPI 01), Velocidad MTTR (KPI 02) y Espera (KPI 08)',
      bulletAlert:
        startDateState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Start Date ausente → Tiempo Real de Construcción (KPI 01) y Velocidad de Resolución (KPI 02) en 0h'
          : startDateState === COLUMN_AUDIT_STATES.EMPTY
            ? `Start Date vacía en ${validRowCount}/${validRowCount} filas → Tiempo de Construcción (KPI 01) y Velocidad (KPI 02) en 0h`
            : null,
    },
    {
      key: 'devEndDate',
      columnName: CLICKUP_ACTIVE_COLUMNS[9],
      state: devEndDateState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[devEndDateState],
      filledCount: rowsWithDevEndDateCount,
      targetCount: effectiveDeliverableDenom,
      detailText:
        devEndDateState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `${rowsWithDevEndDateCount}/${effectiveDeliverableDenom} entregables con fin DES`
          : `Sin Fecha de Fin (DES) en ${validRowCount}/${validRowCount} filas`,
      kpiImpact: 'Marca exacta de cierre técnico en Tiempo Real de Construcción (KPI 01) y Velocidad (KPI 02)',
      bulletAlert:
        devEndDateState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Fecha de Fin (DES) ausente → KPI 01 y KPI 02 dependerán de Date Done / Date Closed si existen'
          : devEndDateState === COLUMN_AUDIT_STATES.EMPTY
            ? `Fecha de Fin (DES) vacía en ${validRowCount}/${validRowCount} filas → Sin marca de fin técnico en KPI 01`
            : null,
    },
    {
      key: 'assignee',
      columnName: CLICKUP_ACTIVE_COLUMNS[3],
      state: assigneeState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[assigneeState],
      filledCount: assignedDeliverableCount,
      targetCount: effectiveDeliverableDenom,
      unassignedCount: unassignedDeliverableCount,
      detailText:
        assigneeState === COLUMN_AUDIT_STATES.WITH_DATA
          ? unassignedDeliverableCount > 0
            ? `${assignedDeliverableCount} asignadas · ${unassignedDeliverableCount} Sin asignar`
            : `${assignedDeliverableCount}/${effectiveDeliverableDenom} entregables asignados`
          : '100% Sin asignar',
      kpiImpact: 'Tarjetas de Carga por Desarrollador y distribución en KPI 02 / KPI 07',
      bulletAlert:
        assigneeState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Assignee ausente → Todas las tareas quedarán agrupadas como "Sin asignar"'
          : assigneeState === COLUMN_AUDIT_STATES.EMPTY
            ? `Assignee vacía en ${validRowCount}/${validRowCount} filas → Todas las tareas quedarán "Sin asignar"`
            : null,
    },
    {
      key: 'status',
      columnName: CLICKUP_ACTIVE_COLUMNS[2],
      state: statusState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[statusState],
      filledCount: mappedStatusCount,
      targetCount: validRowCount,
      unmappedStatusCount,
      detailText:
        unmappedStatusCount > 0
          ? `${mappedStatusCount} oficiales · ${unmappedStatusCount} fuera del vocabulario`
          : `${mappedStatusCount}/${validRowCount} en vocabulario oficial`,
      kpiImpact: 'Pipeline de estados en KPI 02, KPI 03, KPI 04 y tarjetas de desarrollador',
      bulletAlert:
        statusState === COLUMN_AUDIT_STATES.MISSING ||
        statusState === COLUMN_AUDIT_STATES.EMPTY
          ? 'Columna Status ausente o vacía → No es posible proyectar estados del Sprint'
          : null,
    },
  ]

  const missingOrEmptyColumns = columnChecks
    .filter(
      (col) =>
        col.state === COLUMN_AUDIT_STATES.MISSING ||
        col.state === COLUMN_AUDIT_STATES.EMPTY
    )
    .map((col) => ({
      key: col.key,
      columnName: col.columnName,
      state: col.state,
      stateLabel: col.stateLabel,
      detailText: col.detailText,
      kpiImpact: col.kpiImpact,
      bulletAlert: col.bulletAlert,
    }))

  // Comparación contra el estado YA EXISTENTE del Sprint (si aplica)
  const prevSummary = summarizePreviousSprintRows(options.previousRows)
  let previousComparison = null
  const regressionAlerts = []

  if (prevSummary) {
    if (
      (prevSummary.appVersionsCount > 0 || prevSummary.tagsDataCount > 0) &&
      tagsState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        prevSummary.appVersionsCount > 0
          ? '⚠️ El Sprint actual tiene columna tags con versiones de App y el nuevo CSV no la incluye o viene vacía'
          : '⚠️ El Sprint actual tiene etiquetas en tags y el nuevo CSV no las incluye'
      )
    }

    if (
      prevSummary.complexityCount > 0 &&
      complexityState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene Complejidad estimada y el nuevo CSV la perdería (Valor Limpio caería a 0 pts)'
      )
    }

    if (
      prevSummary.explicitTypeCount > 0 &&
      taskTypeState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene Task Type oficial explícito y el nuevo CSV pasaría a heurística de respaldo'
      )
    }

    if (
      prevSummary.explicitSprintCount > 0 &&
      sprintsState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene columna Sprints explícita y el nuevo CSV no la incluye'
      )
    }

    if (
      prevSummary.startDateCount > 0 &&
      startDateState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene fechas de inicio (Start Date) y el nuevo CSV no las incluye'
      )
    }

    if (
      prevSummary.devEndDateCount > 0 &&
      devEndDateState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene Fecha de Fin (DES) registrada y el nuevo CSV no la incluye'
      )
    }

    if (prevSummary.mrApproverCount > 0 && rowsWithMrApproverCount === 0) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene Aprobador MR registrado y el nuevo CSV viene sin aprobadores'
      )
    }

    previousComparison = {
      hasPrevious: true,
      prevTasksCount: prevSummary.tasksCount,
      prevBugsCount: prevSummary.bugsCount,
      prevHusAndTasksCount: prevSummary.husAndTasksCount,
      prevEpicsCount: prevSummary.epicsCount,
      newTasksCount: validRowCount,
      newBugsCount: typeSummary.bugsCount,
      tasksDelta: validRowCount - prevSummary.tasksCount,
      bugsDelta: typeSummary.bugsCount - prevSummary.bugsCount,
      summaryText: `Antes: ${prevSummary.tasksCount} tareas (${prevSummary.bugsCount} Bugs) → Nuevo CSV: ${validRowCount} tareas (${typeSummary.bugsCount} Bugs)`,
      regressionAlerts,
    }
  }

  // Construir lista concisa de viñetas de proyección de KPIs
  const preIngestionBullets = []

  if (discardedRowCount > 0) {
    preIngestionBullets.push(
      `${discardedRowCount} fila(s) en blanco o sin datos útiles fueron descartadas (${validRowCount}/${rawRowCount} válidas)`
    )
  }
  if (missingTaskIdCount > 0 || missingTaskNameCount > 0) {
    preIngestionBullets.push(
      `Identidad incompleta: ${missingTaskIdCount} sin Task ID y ${missingTaskNameCount} sin Task Name`
    )
  }

  for (const regAlert of regressionAlerts) {
    preIngestionBullets.push(regAlert)
  }

  for (const col of missingOrEmptyColumns) {
    if (col.bulletAlert) {
      preIngestionBullets.push(col.bulletAlert)
    }
  }

  if (
    taskTypeState === COLUMN_AUDIT_STATES.WITH_DATA &&
    heuristicTypeCount > 0
  ) {
    preIngestionBullets.push(
      `Task Type vacío en ${heuristicTypeCount}/${validRowCount} filas → Resueltas por heurística de respaldo (${explicitTypeCount} explícitas)`
    )
  }
  if (
    assigneeState === COLUMN_AUDIT_STATES.WITH_DATA &&
    unassignedDeliverableCount > 0
  ) {
    preIngestionBullets.push(
      `${unassignedDeliverableCount} entregable(s) en estado "Sin asignar" → Agrupados fuera de desarrolladores individuales`
    )
  }
  if (anomalyCounts[TASK_ANOMALY_CODES.FOREIGN_SQUAD_INFILTRATION] > 0) {
    preIngestionBullets.push(
      `${anomalyCounts[TASK_ANOMALY_CODES.FOREIGN_SQUAD_INFILTRATION]} tarea(s) infiltrada(s) / cruzada(s) desde otro Squad o Épica externa → Aisladas automáticamente de los KPIs del Sprint`
    )
  }
  if (unmappedStatusCount > 0) {
    preIngestionBullets.push(
      `${unmappedStatusCount} tarea(s) con Status fuera del vocabulario oficial de ClickUp`
    )
  }

  // Determinación del Semáforo de Salud
  let healthStatus = INGESTION_HEALTH_STATUS.OPTIMAL
  if (
    regressionAlerts.length > 0 ||
    discardedRowCount > 0 ||
    missingTaskIdCount > 0 ||
    missingTaskNameCount > 0 ||
    statusState !== COLUMN_AUDIT_STATES.WITH_DATA
  ) {
    healthStatus = INGESTION_HEALTH_STATUS.RISK
  } else if (
    missingOrEmptyColumns.length > 0 ||
    heuristicTypeCount > 0 ||
    unmappedStatusCount > 0 ||
    unassignedDeliverableCount > 0
  ) {
    healthStatus = INGESTION_HEALTH_STATUS.WARNING
  }

  const fallbackLocationSamples = Array.isArray(options.locationSamples)
    ? [...options.locationSamples]
    : []
  if (dominantDetectedSprint) {
    fallbackLocationSamples.push(dominantDetectedSprint)
  }
  for (const r of safeRows) {
    if (!r || typeof r !== 'object') continue
    for (const colKey of ['List', 'List Name', 'Folder', 'Folder Name', 'Space', 'Space Name', 'Sprints', 'Sprint']) {
      if (hasCellData(r[colKey])) {
        fallbackLocationSamples.push(String(r[colKey]).trim())
      }
    }
  }

  const squadDetection = detectCsvOriginSquad({
    fileName: options.fileName || '',
    locationSamples: fallbackLocationSamples,
    csvAssigneeNames: uniqueDeveloperNames,
    existingUsers: options.existingUsers || [],
    knownSquads: options.knownSquads || [],
    currentSquadId: options.currentSquadId || '',
    currentSquadName: options.currentSquadName || '',
  })

  const nestedLevelAudit = detectNestedMultiListLevel(safeRows)

  return {
    auditedAt: options.auditedAt || new Date().toISOString(),
    fileName: String(options.fileName || '').trim(),
    detectedSprintName: dominantDetectedSprint,
    squadDetection,
    nestedLevelAudit,
    exportType: headerMeta.exportType,
    exportBadgeLabel:
      headerMeta.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
        ? 'TODAS LAS COLUMNAS'
        : 'SOLO COLUMNAS VISIBLES',
    sprintCardBadgeText: formatSprintCsvBadgeText(
      headerMeta.exportType,
      headerMeta.rawColumnCount
    ),
    rawColumnCount: headerMeta.rawColumnCount,
    canonicalTotalCount: headerMeta.canonicalTotalCount,
    canonicalMatchedCount: headerMeta.canonicalMatchedCount,
    detectedHeaders: headerMeta.detectedHeaders,
    missingCanonicalHeaders: headerMeta.missingCanonicalHeaders,
    rawRowCount,
    validRowCount,
    discardedRowCount,
    missingTaskIdCount,
    missingTaskNameCount,
    healthStatus,
    healthLabel: INGESTION_HEALTH_LABELS[healthStatus],
    headerMeta,
    extractedTagsSummary,
    developersSummary,
    hierarchySummary,
    statusSummary: {
      uniqueCount: uniqueStatusesSet.size,
      mappedCount: mappedStatusCount,
      unmappedCount: unmappedStatusCount,
    },
    prioritySummary: Array.from(priorityValuesMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([prio, count]) => ({
        code: String(prio || '').trim().toUpperCase(),
        count,
      })),
    fieldInventory,
    breakdown: {
      totalRows: validRowCount,
      bugsCount: typeSummary.bugsCount,
      husAndTasksCount: typeSummary.userStoriesCount + typeSummary.tasksCount,
      userStoriesCount: typeSummary.userStoriesCount,
      tasksCount: typeSummary.tasksCount,
      epicsCount: typeSummary.epicsCount,
      explicitTypeCount,
      heuristicTypeCount,
    },
    columnChecks,
    missingOrEmptyColumns,
    columnAlertsCount: missingOrEmptyColumns.length + regressionAlerts.length,
    previousComparison,
    preIngestionBullets,
    anomalyCounts,
    taskAnomalies,
  }
}

/**
 * Ejecuta la auditoría pre-ingesta en memoria temporal sobre el texto crudo de un CSV
 * ANTES de confirmar su hidratación en `useSchemaCatalogStore` o guardar el Sprint.
 * No muta ningún store, caché global ni estado persistido.
 *
 * @param {string} rawCsvText - Contenido de texto crudo del archivo CSV
 * @param {Object} [options={}]
 * @returns {Object} Objeto `ingestionAudit` completo listo para renderizar en el Modal
 * @throws {Error} Si el archivo CSV está vacío o corrupto según `validateCsvIntegrity`
 */
export function analyzeCsvPreIngestion(rawCsvText, options = {}) {
  const trimmedInput = String(rawCsvText ?? '').replace(/^\uFEFF/, '').trim()
  if (!trimmedInput) {
    throw new Error('El archivo CSV está vacío o no contiene registros válidos.')
  }

  const parsedResult = Papa.parse(trimmedInput, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => cleanHeaderName(header),
  })

  const integrity = validateCsvIntegrity(parsedResult)
  if (!integrity.isValid) {
    throw new Error(
      integrity.error || 'El archivo CSV proporcionado es inválido o corrupto.'
    )
  }

  const rawData = Array.isArray(parsedResult.data) ? parsedResult.data : []
  const tempRows = []
  const rawLocationSamples = []
  const locationHeaderRegex = /^(list(\s*name)?|lista|folder(\s*name)?|carpeta|space(\s*name)?|espacio|sprints?)$/i

  for (let i = 0; i < rawData.length; i++) {
    const rawRow = rawData[i]
    if (!rawRow || typeof rawRow !== 'object') continue

    for (const [rawKey, rawVal] of Object.entries(rawRow)) {
      if (locationHeaderRegex.test(cleanHeaderName(rawKey)) && hasCellData(rawVal)) {
        rawLocationSamples.push(String(rawVal).replace(/[\[\]]/g, '').trim())
      }
    }

    const cleanRow = sanitizeAndPruneClickUpRow(rawRow)
    const hasMeaningfulContent = Object.entries(cleanRow).some(
      ([key, val]) =>
        !INTERNAL_SYNTHETIC_ROW_FIELDS.includes(key) &&
        !EXCLUDED_DOMAIN_COLUMNS.includes(key) &&
        (Array.isArray(val)
          ? val.length > 0
          : val !== '' && val !== null && val !== undefined)
    )

    if (hasMeaningfulContent) {
      tempRows.push(cleanRow)
    }
  }

  if (tempRows.length === 0) {
    throw new Error(
      'El archivo CSV no contiene tareas con datos legibles tras la sanitización.'
    )
  }

  const injectionResult = injectSprintIntoEmptyRows(tempRows, {
    targetSprintName: options.targetSprintName || options.sprintName,
  })
  const detectedSprintName =
    options.targetSprintName ||
    options.sprintName ||
    injectionResult.dominantSprintName ||
    extractSprintNameFromClickUpRows(tempRows)

  const hierarchyRows = enrichRowsWithHierarchy(tempRows, {
    targetSprintName: detectedSprintName,
    squadId: options.currentSquadId || options.squadId || options.productId || '',
    productId: options.productId || options.currentSquadId || options.squadId || '',
    squadName: options.currentSquadName || options.squadName || '',
  })

  return buildIngestionAuditFromRows(hierarchyRows, {
    rawColumns: integrity.columns,
    rawRowCount: rawData.length,
    previousRows: options.previousRows,
    fileName: options.fileName,
    detectedSprintName,
    locationSamples: rawLocationSamples,
    existingUsers: options.existingUsers,
    knownSquads: options.knownSquads,
    currentSquadId: options.currentSquadId,
    currentSquadName: options.currentSquadName,
  })
}
