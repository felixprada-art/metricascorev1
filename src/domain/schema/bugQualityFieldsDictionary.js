/**
 * ============================================================================
 * Diccionario de Homologación y Auditor de Campos de Origen QA / Bugs:
 * bugQualityFieldsDictionary.js
 * Capa: Domain / Schema
 * Descripción:
 *   Fuente Única de Verdad (JavaScript puro, cero dependencias externas) para:
 *     1. Homologación flexible (insensible a mayúsculas, acentos, signos ¿?,
 *        sufijos de tipo de ClickUp y espacios extra) de los 6 campos de
 *        ClickUp que completan los 3 Indicadores Ejecutivos de Calidad/Bugs
 *        en la SECCIÓN 2 del Dashboard Bento.
 *     2. Clasificación determinista del perfil de exportación CSV
 *        (`csvExportProfile`: `ALL_COLUMNS` vs `VISIBLE_ONLY`).
 *     3. Auditoría no bloqueante de higiene de campos de origen en CSV
 *        (`qualityKpiFieldsAudit`: `READY`, `EMPTY_IN_CLICKUP`, `MISSING_IN_CLICKUP`)
 *        totalmente desacoplada de la Paridad Matemática Positiva.
 * ============================================================================
 */

import { parseClickUpDate, stripOrdinalDateSuffixes } from './dateResolutionPolicy.js'
import { classifyClickUpTaskType } from './clickupStatusVocabulary.js'

/**
 * Estados oficiales de auditoría por columna de origen para los KPIs de Calidad/QA.
 */
export const QUALITY_ORIGIN_FIELD_STATUS = Object.freeze({
  READY: 'READY',
  EMPTY_IN_CLICKUP: 'EMPTY_IN_CLICKUP',
  MISSING_IN_CLICKUP: 'MISSING_IN_CLICKUP',
})

/**
 * Modos canónicos del perfil de exportación CSV (`csvExportProfile`).
 */
export const CSV_EXPORT_PROFILE_MODES = Object.freeze({
  ALL_COLUMNS: 'ALL_COLUMNS',
  VISIBLE_ONLY: 'VISIBLE_ONLY',
})

/**
 * Sufijos automáticos de tipo de columna que ClickUp agrega al exportar Custom Fields a CSV.
 */
const CLICKUP_HEADER_TYPE_SUFFIX_RE =
  /\s*\((?:drop\s*down|dropdown|short\s*text|long\s*text|text|number|numeric|date|checkbox|labels?|custom|formula|users?|url|emoji|rating)\)\s*$/i

/**
 * Marcadores vacíos o nulos habituales en celdas exportadas desde ClickUp.
 */
const EMPTY_CELL_PLACEHOLDERS = new Set([
  '',
  '-',
  '—',
  '–',
  'null',
  'none',
  'undefined',
  'n/a',
  'na',
  '[]',
  '{}',
  'sin dato',
  'sin asignar',
])

/**
 * Propiedades sintéticas internas que jamás deben contarse como columnas crudas de ClickUp
 * cuando se infieren cabeceras a partir de objetos fila hidratados.
 */
const SYNTHETIC_ROW_KEYS_SET = new Set([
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
  'isForeignSquadTask',
  'foreignSquadFamily',
  'foreignSquadLabel',
  'foreignOriginReason',
  'isIncongruent',
  'incongruenceType',
  'incongruenceLabel',
  'clickupPath',
  'webHuContext',
  'webLatestComment',
  'webCommentCount',
  'rawSprintsCell',
  'sprintsList',
])

/**
 * Normaliza un encabezado de columna de ClickUp eliminando BOM, comillas, signos
 * de interrogación/exclamación, tildes (NFD), sufijos de tipo `(drop down)`/`(date)`
 * y homologando `n°`/`nº` para un emparejamiento 100% flexible.
 *
 * @param {unknown} rawHeader - Nombre crudo de la cabecera en el CSV
 * @returns {string} Clave normalizada en minúsculas
 */
export function normalizeFlexibleQualityHeader(rawHeader) {
  if (rawHeader === null || rawHeader === undefined) return ''
  return String(rawHeader)
    .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
    .trim()
    .replace(CLICKUP_HEADER_TYPE_SUFFIX_RE, '')
    .replace(/[¿?¡!]/g, '')
    .replace(/\bn\s*[°º]\b/gi, 'n°')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Catálogo Oficial de los 6 Campos de ClickUp requeridos por los 3 Indicadores
 * Ejecutivos de Calidad/Resolución de Bugs en la SECCIÓN 2.
 */
export const BUG_QUALITY_CLICKUP_FIELDS = Object.freeze([
  Object.freeze({
    key: 'fixId',
    recommendedClickUpName: 'ID de Corrección',
    enablesIndicatorId: 'bug_kpi_1',
    enablesIndicatorNumber: 1,
    enablesIndicatorTitle: 'Efectividad de Corrección y Ciclos QA',
    fieldType: 'text',
    acceptedVariants: Object.freeze([
      'id de correccion',
      'id correccion',
      'fix id',
      'fix',
      'correccion asociada',
      'pr fix',
      'id de fix',
      'mr fix',
    ]),
  }),
  Object.freeze({
    key: 'interventionCount',
    recommendedClickUpName: 'N° de Intervención',
    enablesIndicatorId: 'bug_kpi_1',
    enablesIndicatorNumber: 1,
    enablesIndicatorTitle: 'Efectividad de Corrección y Ciclos QA',
    fieldType: 'cycle',
    acceptedVariants: Object.freeze([
      'n° de intervencion',
      'n de intervencion',
      'nro de intervencion',
      'numero de intervenciones',
      'numero de intervencion',
      'intervenciones',
      'intervencion',
      'ciclo de intervencion',
      'correcciones',
      'retrabajo',
      'retrabajos',
      'devoluciones qa',
      'devolucion qa',
    ]),
  }),
  Object.freeze({
    key: 'qaStartDate',
    recommendedClickUpName: 'Fecha de inicio de QA',
    enablesIndicatorId: 'bug_kpi_2',
    enablesIndicatorNumber: 2,
    enablesIndicatorTitle: 'Tiempos de Saneamiento por Dificultad',
    fieldType: 'date',
    acceptedVariants: Object.freeze([
      'fecha de inicio de qa',
      'fecha inicio qa',
      'fecha de inicio qa',
      'fecha inicio (qa)',
      'fecha de inicio (qa)',
      'inicio qa',
      'inicio de qa',
      'qa start date',
      'start date qa',
    ]),
  }),
  Object.freeze({
    key: 'qaCloseDate',
    recommendedClickUpName: 'Fecha fin de cierre del bug de QA',
    enablesIndicatorId: 'bug_kpi_2',
    enablesIndicatorNumber: 2,
    enablesIndicatorTitle: 'Tiempos de Saneamiento por Dificultad',
    fieldType: 'date',
    acceptedVariants: Object.freeze([
      'fecha fin de cierre del bug de qa',
      'fecha de fin de cierre del bug de qa',
      'fecha cierre bug qa',
      'fecha de cierre bug qa',
      'fecha de cierre del bug de qa',
      'fecha fin qa',
      'fecha de fin qa',
      'fecha de fin (qa)',
      'cierre qa',
      'cierre de qa',
      'qa close date',
      'qa end date',
    ]),
  }),
  Object.freeze({
    key: 'isRecurringBug',
    recommendedClickUpName: '¿Bug repetitivo?',
    enablesIndicatorId: 'bug_kpi_3',
    enablesIndicatorNumber: 3,
    enablesIndicatorTitle: 'Reincidencia e Impacto para Salida',
    fieldType: 'boolean',
    acceptedVariants: Object.freeze([
      'bug repetitivo',
      'bug reiterativo',
      'reiterativo',
      'repetitivo',
      'regresion',
      'es regresion',
      'reincidencia',
      'bug reincidente',
      'recurring bug',
    ]),
  }),
  Object.freeze({
    key: 'releaseBlockerType',
    recommendedClickUpName: 'Impacto de bloqueo para salida',
    enablesIndicatorId: 'bug_kpi_3',
    enablesIndicatorNumber: 3,
    enablesIndicatorTitle: 'Reincidencia e Impacto para Salida',
    fieldType: 'blocker',
    acceptedVariants: Object.freeze([
      'impacto de bloqueo para salida',
      'impacto bloqueo para salida',
      'bloqueo para salida',
      'bloqueo de salida',
      'bloqueante de salida',
      'bloqueante para salida',
      'impacto bloqueante',
      'release blocker',
      'release blocker type',
    ]),
  }),
])

/**
 * Índice O(1) de variantes normalizadas -> descriptor oficial de campo.
 */
const NORMALIZED_VARIANT_TO_FIELD_MAP = (() => {
  const map = new Map()
  for (const descriptor of BUG_QUALITY_CLICKUP_FIELDS) {
    map.set(normalizeFlexibleQualityHeader(descriptor.recommendedClickUpName), descriptor)
    for (const alias of descriptor.acceptedVariants) {
      map.set(normalizeFlexibleQualityHeader(alias), descriptor)
    }
  }
  return map
})()

/**
 * Mapa O(1) por `key` canónico (`fixId`, `interventionCount`, etc.).
 */
export const BUG_QUALITY_FIELD_BY_KEY = Object.freeze(
  Object.fromEntries(BUG_QUALITY_CLICKUP_FIELDS.map((f) => [f.key, f]))
)

/**
 * Identifica si una cabecera cruda del CSV corresponde a alguno de los 6 campos
 * homologados de Calidad/QA.
 *
 * @param {unknown} rawHeader - Nombre de columna en el CSV
 * @returns {Object|null} Descriptor en `BUG_QUALITY_CLICKUP_FIELDS` o `null`
 */
export function matchBugQualityFieldDescriptor(rawHeader) {
  const norm = normalizeFlexibleQualityHeader(rawHeader)
  if (!norm) return null
  return NORMALIZED_VARIANT_TO_FIELD_MAP.get(norm) || null
}

/**
 * Determina si una cabecera del CSV corresponde a un campo de fecha de QA (`qaStartDate` o `qaCloseDate`)
 * para aplicar limpieza de sufijos ordinales (`st`, `nd`, `rd`, `th`) en la ingesta.
 *
 * @param {unknown} rawHeader
 * @returns {boolean}
 */
export function isBugQualityDateColumnHeader(rawHeader) {
  const matched = matchBugQualityFieldDescriptor(rawHeader)
  return Boolean(matched && matched.fieldType === 'date')
}

/**
 * Verifica si una celda tiene un valor significativo (no vacío ni placeholder nulo).
 *
 * @param {unknown} rawVal
 * @returns {boolean}
 */
export function hasNonEmptyQualityCellValue(rawVal) {
  if (rawVal === null || rawVal === undefined) return false
  if (typeof rawVal === 'boolean') return true
  if (typeof rawVal === 'number') return Number.isFinite(rawVal)
  if (Array.isArray(rawVal)) {
    return rawVal.some((entry) => hasNonEmptyQualityCellValue(entry))
  }
  const cleaned = String(rawVal)
    .replace(/^[\[\]{}"']+|[\[\]{}"']+$/g, '')
    .trim()
  if (!cleaned) return false
  return !EMPTY_CELL_PLACEHOLDERS.has(cleaned.toLowerCase())
}

/**
 * Resuelve el mapa `{ [fieldKey]: matchedRawHeaderName | null }` contra un listado de cabeceras.
 *
 * @param {Array<string>} headers
 * @returns {Record<string, string|null>}
 */
export function resolveBugQualityHeaderMap(headers = []) {
  const resolved = {}
  for (const field of BUG_QUALITY_CLICKUP_FIELDS) {
    resolved[field.key] = null
  }
  if (!Array.isArray(headers)) return resolved

  for (const rawHeader of headers) {
    if (!rawHeader) continue
    const cleanName = String(rawHeader)
      .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
      .trim()
    if (!cleanName || SYNTHETIC_ROW_KEYS_SET.has(cleanName)) continue
    const descriptor = matchBugQualityFieldDescriptor(cleanName)
    if (descriptor && !resolved[descriptor.key]) {
      resolved[descriptor.key] = cleanName
    }
  }
  return resolved
}

/**
 * Extrae el valor crudo de uno de los 6 campos homologados en una fila de ClickUp,
 * usando primero la cabecera detectada (si existe) y como respaldo búsqueda flexible
 * en las propiedades de la fila.
 *
 * @param {Object} row - Fila sanitizada de ClickUp
 * @param {string} fieldKey - Clave canónica (`fixId`, `interventionCount`, etc.)
 * @param {Record<string, string|null>} [headerMap=null] - Mapa precalculado opcional
 * @returns {unknown}
 */
export function extractBugQualityRawCell(row, fieldKey, headerMap = null) {
  if (!row || typeof row !== 'object') return undefined

  const directCol = headerMap?.[fieldKey]
  if (directCol && Object.prototype.hasOwnProperty.call(row, directCol)) {
    return row[directCol]
  }
  if (Object.prototype.hasOwnProperty.call(row, fieldKey)) {
    return row[fieldKey]
  }

  for (const [k, v] of Object.entries(row)) {
    if (SYNTHETIC_ROW_KEYS_SET.has(k)) continue
    const matched = matchBugQualityFieldDescriptor(k)
    if (matched && matched.key === fieldKey) {
      return v
    }
  }
  return undefined
}

// ============================================================================
// PARSERS DE VALORES HOMOLOGADOS PARA LOS 6 CAMPOS DE CALIDAD / BUGS
// ============================================================================

/**
 * 1. Parser de `fixId` (`ID de Corrección`).
 * Normaliza identificadores de PR/MR/Fix (`PR-142`, `#890`, `FIX-12`, etc.).
 *
 * @param {unknown} rawValue
 * @returns {{ id: string, normalizedKey: string } | null}
 */
export function parseFixIdValue(rawValue) {
  if (!hasNonEmptyQualityCellValue(rawValue)) return null
  const text = Array.isArray(rawValue)
    ? rawValue.map((x) => String(x ?? '').trim()).filter(Boolean).join(', ')
    : String(rawValue)
        .replace(/^[\[\]"]+|[\[\]"]+$/g, '')
        .trim()
  if (!text || EMPTY_CELL_PLACEHOLDERS.has(text.toLowerCase())) return null
  return {
    id: text,
    normalizedKey: text.toLowerCase().replace(/\s+/g, ' '),
  }
}

/**
 * 2. Parser de `interventionCount` (`N° de Intervención`).
 * Soporta etiquetas ordinales (`1ra`, `2da`, `3ra+`) o numéricas (`1`, `2`, `3`, `4+`).
 *
 * @param {unknown} rawValue
 * @returns {{ cycle: number, bucket: '1ra'|'2da'|'3ra+'|'0', label: string, isRework: boolean } | null}
 */
export function parseInterventionCountValue(rawValue) {
  if (!hasNonEmptyQualityCellValue(rawValue)) return null
  const rawText = String(Array.isArray(rawValue) ? rawValue[0] : rawValue)
    .replace(/^[\[\]"]+|[\[\]"]+$/g, '')
    .trim()
  if (!rawText) return null

  const norm = rawText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

  if (EMPTY_CELL_PLACEHOLDERS.has(norm)) return null

  // Coincidencia explícita textual / ordinal
  if (/^(?:1\s*(?:ra|era|a|ro|er)?|primera|primer\s*ciclo)(?:\s+intervencion|\s+ciclo|\s+correccion)?$/.test(norm)) {
    return { cycle: 1, bucket: '1ra', label: '1ra intervención', isRework: false }
  }
  if (/^(?:2\s*(?:da|a|do)?|segunda|segundo\s*ciclo)(?:\s+intervencion|\s+ciclo|\s+correccion)?$/.test(norm)) {
    return { cycle: 2, bucket: '2da', label: '2da intervención', isRework: true }
  }
  if (/^(?:[3-9]\d*\s*(?:ra|era|ta|to|va|a|\+)?|tercera|cuarta|3ra\+|mas\s+de\s+2)/.test(norm)) {
    const numMatch = norm.match(/\d+/)
    const parsedNum = numMatch ? Math.max(3, Number(numMatch[0])) : 3
    return { cycle: parsedNum, bucket: '3ra+', label: '3ra+ intervención', isRework: true }
  }

  // Extracción numérica directa (1, 2, 3...)
  const numericMatch = norm.match(/-?\d+(?:\.\d+)?/)
  if (numericMatch) {
    const n = Math.round(Number(numericMatch[0]))
    if (Number.isFinite(n)) {
      if (n <= 0) {
        return { cycle: 0, bucket: '0', label: 'Sin intervención (0)', isRework: false }
      }
      if (n === 1) {
        return { cycle: 1, bucket: '1ra', label: '1ra intervención', isRework: false }
      }
      if (n === 2) {
        return { cycle: 2, bucket: '2da', label: '2da intervención', isRework: true }
      }
      return { cycle: n, bucket: '3ra+', label: '3ra+ intervención', isRework: true }
    }
  }

  return null
}

/**
 * 3 y 4. Parser de fechas de QA (`qaStartDate` / `qaCloseDate`).
 * Limpia sufijos ordinales y delega en `parseClickUpDate` sin tocar jamás `'Due Date'`.
 *
 * @param {unknown} rawValue
 * @returns {Date|null}
 */
export function parseQaDateValue(rawValue) {
  if (!hasNonEmptyQualityCellValue(rawValue)) return null
  const cleaned =
    typeof rawValue === 'string' ? stripOrdinalDateSuffixes(rawValue) : rawValue
  return parseClickUpDate(cleaned)
}

/**
 * 5. Parser de `isRecurringBug` (`¿Bug repetitivo?`).
 * Soporta `Sí/No`, `Si/No`, `True/False`, `Yes/No`, `1/0`, `Reiterativo`, `Regresión`.
 *
 * @param {unknown} rawValue
 * @returns {{ isRecurring: boolean, label: 'Sí'|'No' } | null}
 */
export function parseRecurringBugValue(rawValue) {
  if (rawValue === null || rawValue === undefined) return null
  if (typeof rawValue === 'boolean') {
    return { isRecurring: rawValue, label: rawValue ? 'Sí' : 'No' }
  }
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    return { isRecurring: rawValue > 0, label: rawValue > 0 ? 'Sí' : 'No' }
  }

  const rawText = String(Array.isArray(rawValue) ? rawValue[0] ?? '' : rawValue)
    .replace(/^[\[\]"]+|[\[\]"]+$/g, '')
    .trim()
  if (!rawText) return null

  const norm = rawText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

  if (!norm || EMPTY_CELL_PLACEHOLDERS.has(norm)) return null

  if (
    norm === 'no' ||
    norm === 'false' ||
    norm === '0' ||
    norm === 'no repetitivo' ||
    norm === 'no reiterativo' ||
    norm === 'nuevo' ||
    norm === 'unico'
  ) {
    return { isRecurring: false, label: 'No' }
  }

  if (
    norm === 'si' ||
    norm === 'yes' ||
    norm === 'true' ||
    norm === '1' ||
    norm.includes('repetitiv') ||
    norm.includes('reiterativ') ||
    norm.includes('regresion') ||
    norm.includes('reinciden')
  ) {
    return { isRecurring: true, label: 'Sí' }
  }

  return null
}

/**
 * 6. Parser de `releaseBlockerType` (`Impacto de bloqueo para salida`).
 * Clasifica en:
 *   - `Funcionalidad bloqueante`
 *   - `Flujo bloqueante`
 *   - `Regla de negocio bloqueante`
 *   - `No bloqueante`
 *
 * @param {unknown} rawValue
 * @returns {{
 *   isBlocker: boolean,
 *   categoryKey: 'funcionalidad'|'flujo'|'regla_negocio'|'no_bloqueante',
 *   label: string
 * } | null}
 */
export function parseReleaseBlockerValue(rawValue) {
  if (!hasNonEmptyQualityCellValue(rawValue)) return null
  const rawText = String(Array.isArray(rawValue) ? rawValue[0] ?? '' : rawValue)
    .replace(/^[\[\]"]+|[\[\]"]+$/g, '')
    .trim()
  if (!rawText) return null

  const norm = rawText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

  if (!norm || EMPTY_CELL_PLACEHOLDERS.has(norm)) return null

  if (
    norm === 'no' ||
    norm === 'false' ||
    norm === '0' ||
    norm === 'ninguno' ||
    norm === 'ninguna' ||
    norm === 'sin bloqueo' ||
    norm.startsWith('no bloquea') ||
    norm.includes('no bloqueante')
  ) {
    return {
      isBlocker: false,
      categoryKey: 'no_bloqueante',
      label: 'No bloqueante',
    }
  }

  if (norm.includes('regla') || norm.includes('negocio')) {
    return {
      isBlocker: true,
      categoryKey: 'regla_negocio',
      label: 'Regla de negocio bloqueante',
    }
  }

  if (norm.includes('flujo') || norm.includes('proceso') || norm.includes('journey')) {
    return {
      isBlocker: true,
      categoryKey: 'flujo',
      label: 'Flujo bloqueante',
    }
  }

  if (
    norm.includes('funcionalidad') ||
    norm.includes('funcion') ||
    norm.includes('modulo') ||
    norm.includes('feature') ||
    norm.includes('bloqueant') ||
    norm.includes('bloqueo') ||
    norm === 'si' ||
    norm === 'true' ||
    norm === 'critico' ||
    norm === 'critica'
  ) {
    return {
      isBlocker: true,
      categoryKey: 'funcionalidad',
      label: 'Funcionalidad bloqueante',
    }
  }

  return {
    isBlocker: false,
    categoryKey: 'no_bloqueante',
    label: rawText,
  }
}

// ============================================================================
// 3.2 DETECTOR DE PERFIL DE EXPORTACIÓN CSV Y AUDITOR DE CAMPOS DE ORIGEN
// ============================================================================

/**
 * Metadatos nativos del sistema ClickUp evaluados para distinguir entre una
 * exportación completa (`ALL_COLUMNS`) y una de vista filtrada (`VISIBLE_ONLY`).
 */
const NATIVE_CLICKUP_SYSTEM_METADATA_HEADERS = Object.freeze([
  'Task ID',
  'Parent ID',
  'Date Created',
  'Date Closed',
  'Date Updated',
  'Time Estimated',
  'Space',
  'Folder',
  'List',
])

/**
 * Extrae las cabeceras efectivas de ClickUp desde un arreglo explícito de columnas
 * o, como respaldo, desde las claves no sintéticas de las filas hidratadas.
 *
 * @param {Array<string>} [rawHeaders=[]]
 * @param {Array<Object>} [rows=[]]
 * @returns {Array<string>}
 */
export function resolveEffectiveCsvHeaders(rawHeaders = [], rows = []) {
  const explicit = Array.isArray(rawHeaders) && rawHeaders.length > 0
    ? rawHeaders
    : Array.isArray(rows?.__csvRawHeaders) && rows.__csvRawHeaders.length > 0
      ? rows.__csvRawHeaders
      : []

  if (explicit.length > 0) {
    const seen = new Set()
    const cleanList = []
    for (const h of explicit) {
      const clean = String(h ?? '')
        .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
        .trim()
      if (!clean || SYNTHETIC_ROW_KEYS_SET.has(clean)) continue
      const low = clean.toLowerCase()
      if (!seen.has(low)) {
        seen.add(low)
        cleanList.push(clean)
      }
    }
    if (cleanList.length > 0) return cleanList
  }

  const inferredSeen = new Set()
  const inferred = []
  if (Array.isArray(rows)) {
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue
      for (const key of Object.keys(r)) {
        if (!key || SYNTHETIC_ROW_KEYS_SET.has(key)) continue
        const low = key.toLowerCase()
        if (!inferredSeen.has(low)) {
          inferredSeen.add(low)
          inferred.push(key)
        }
      }
    }
  }
  return inferred
}

/**
 * Clasifica el perfil de exportación de un archivo CSV de ClickUp (`csvExportProfile`):
 *   - `ALL_COLUMNS`: `"Exportación ClickUp: Todas las columnas"`
 *   - `VISIBLE_ONLY`: `"Exportación ClickUp: Solo columnas visibles"`
 *
 * Totalmente alineado con `resolveStrictCsvExportMode` (`totalHeadersCount >= 28` o
 * presencia simultánea de `Date Created` + `Date Closed`) para garantizar coherencia 1:1
 * en todos los badges del sistema.
 *
 * @param {Array<string>} [rawHeaders=[]]
 * @param {Object} [options={}] - `{ rows, fallbackColumnCount, explicitExportType }`
 * @returns {Object} `csvExportProfile`
 */
export function buildCsvExportProfile(rawHeaders = [], options = {}) {
  const effectiveHeaders = resolveEffectiveCsvHeaders(rawHeaders, options?.rows)
  const lowerSet = new Set(effectiveHeaders.map((h) => h.toLowerCase()))

  const totalHeadersCount =
    effectiveHeaders.length > 0
      ? effectiveHeaders.length
      : Math.max(0, Number(options?.fallbackColumnCount || 0))

  const detectedSystemMetadata = NATIVE_CLICKUP_SYSTEM_METADATA_HEADERS.filter(
    (sysCol) => lowerSet.has(sysCol.toLowerCase())
  )

  const hasDateCreated =
    lowerSet.has('date created') || lowerSet.has('date created text')
  const hasDateClosed =
    lowerSet.has('date closed') || lowerSet.has('date closed text')

  const explicitType = String(options?.explicitExportType || '').toUpperCase()
  const isAllColumns =
    totalHeadersCount >= 28 ||
    (hasDateCreated && hasDateClosed) ||
    (totalHeadersCount === 0 &&
      (explicitType.includes('TODAS') || explicitType === 'ALL_COLUMNS'))

  const mode = isAllColumns
    ? CSV_EXPORT_PROFILE_MODES.ALL_COLUMNS
    : CSV_EXPORT_PROFILE_MODES.VISIBLE_ONLY

  const label = isAllColumns
    ? 'Exportación ClickUp: Todas las columnas'
    : 'Exportación ClickUp: Solo columnas visibles'

  const shortPrefix = isAllColumns
    ? 'CSV: Todas las columnas'
    : 'CSV: Solo columnas visibles'

  const badgeText =
    totalHeadersCount > 0
      ? `${shortPrefix} (${totalHeadersCount} columnas)`
      : shortPrefix

  return {
    mode,
    totalHeadersCount,
    label,
    shortPrefix,
    badgeText,
    detectedSystemMetadata,
    hasSystemMetadata: detectedSystemMetadata.length >= 4,
  }
}

/**
 * Determina si una fila pertenece al universo auditable de Bugs del Sprint activo.
 *
 * @param {Object} row
 * @returns {boolean}
 */
export function isOfficialSprintBugRow(row) {
  if (!row || typeof row !== 'object') return false
  if (row.isOfficialSprintTask === false) return false
  if (row.isForeignSquadTask === true) return false
  if (String(row['Archived'] ?? '').trim().toLowerCase() === 'true') return false

  const explicitAgile = String(row.agileTaskType || '').trim()
  if (explicitAgile === 'Bug / Error') return true
  if (
    explicitAgile === 'Historia de Usuario' ||
    explicitAgile === 'Tarea Técnica' ||
    explicitAgile === 'Épica / Hito'
  ) {
    return false
  }

  return classifyClickUpTaskType(row).isBug
}

/**
 * Construye el objeto `qualityKpiFieldsAudit` evaluando los 6 campos requeridos
 * para las 3 métricas ejecutivas de Calidad/Bugs sin degradar ni tocar la Paridad Positiva.
 *
 * Clasificación estricta por campo:
 *   - `READY`: Columna presente en el CSV y con datos cargados en los bugs
 *              (o sin bugs en el sprint pero columna existente en el CSV).
 *   - `EMPTY_IN_CLICKUP`: La columna existe en el CSV exportado, pero viene 100% vacía
 *                         en los registros de tipo Bug del Sprint.
 *   - `MISSING_IN_CLICKUP`: La columna NO existe en el tablero/exportación de ClickUp.
 *
 * @param {Array<Object>} [rows=[]] - Filas del Sprint
 * @param {Array<string>} [rawHeaders=[]] - Cabeceras crudas del CSV (opcional)
 * @returns {Object} `qualityKpiFieldsAudit`
 */
export function buildQualityKpiFieldsAudit(rows = [], rawHeaders = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const effectiveHeaders = resolveEffectiveCsvHeaders(rawHeaders, safeRows)
  const headerMap = resolveBugQualityHeaderMap(effectiveHeaders)
  const bugRows = safeRows.filter(isOfficialSprintBugRow)
  const totalBugCount = bugRows.length

  const fields = []
  const fieldsByKey = {}

  for (const descriptor of BUG_QUALITY_CLICKUP_FIELDS) {
    const matchedCsvHeader = headerMap[descriptor.key] || null
    const columnExistsInCsv = Boolean(matchedCsvHeader)

    let filledBugCount = 0
    if (columnExistsInCsv && totalBugCount > 0) {
      for (const bugRow of bugRows) {
        const rawCell = extractBugQualityRawCell(bugRow, descriptor.key, headerMap)
        let isValidCell = false
        if (descriptor.fieldType === 'text') {
          isValidCell = Boolean(parseFixIdValue(rawCell))
        } else if (descriptor.fieldType === 'cycle') {
          isValidCell = Boolean(parseInterventionCountValue(rawCell))
        } else if (descriptor.fieldType === 'date') {
          isValidCell = Boolean(parseQaDateValue(rawCell))
        } else if (descriptor.fieldType === 'boolean') {
          isValidCell = Boolean(parseRecurringBugValue(rawCell))
        } else if (descriptor.fieldType === 'blocker') {
          isValidCell = Boolean(parseReleaseBlockerValue(rawCell))
        } else {
          isValidCell = hasNonEmptyQualityCellValue(rawCell)
        }
        if (isValidCell) {
          filledBugCount += 1
        }
      }
    }

    let status = QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP
    if (columnExistsInCsv) {
      if (totalBugCount === 0 || filledBugCount > 0) {
        status = QUALITY_ORIGIN_FIELD_STATUS.READY
      } else {
        status = QUALITY_ORIGIN_FIELD_STATUS.EMPTY_IN_CLICKUP
      }
    }

    const statusReasonLabel =
      status === QUALITY_ORIGIN_FIELD_STATUS.READY
        ? totalBugCount > 0
          ? `Con datos (${filledBugCount}/${totalBugCount} bugs)`
          : 'Columna presente en CSV'
        : status === QUALITY_ORIGIN_FIELD_STATUS.EMPTY_IN_CLICKUP
          ? 'Existe pero está vacía'
          : 'No existe en el CSV'

    const checklistBadge =
      status === QUALITY_ORIGIN_FIELD_STATUS.READY
        ? '✔ Detectado con datos'
        : status === QUALITY_ORIGIN_FIELD_STATUS.EMPTY_IN_CLICKUP
          ? '⚠ Columna vacía'
          : '✖ No existe en tablero ClickUp'

    const entry = {
      fieldKey: descriptor.key,
      recommendedClickUpName: descriptor.recommendedClickUpName,
      acceptedVariants: descriptor.acceptedVariants,
      matchedCsvHeader,
      status,
      statusReasonLabel,
      checklistBadge,
      filledBugCount,
      totalBugCount,
      enablesIndicatorId: descriptor.enablesIndicatorId,
      enablesIndicatorNumber: descriptor.enablesIndicatorNumber,
      enablesIndicatorTitle: descriptor.enablesIndicatorTitle,
    }

    fields.push(entry)
    fieldsByKey[descriptor.key] = entry
  }

  const readyCount = fields.filter(
    (f) => f.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  ).length
  const emptyCount = fields.filter(
    (f) => f.status === QUALITY_ORIGIN_FIELD_STATUS.EMPTY_IN_CLICKUP
  ).length
  const missingCount = fields.filter(
    (f) => f.status === QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP
  ).length
  const pendingCount = emptyCount + missingCount

  const recommendedClickUpFields = fields
    .filter((f) => f.status !== QUALITY_ORIGIN_FIELD_STATUS.READY)
    .map((f) => ({
      fieldKey: f.fieldKey,
      recommendedClickUpName: f.recommendedClickUpName,
      status: f.status,
      statusReasonLabel: f.statusReasonLabel,
      pillText: `${f.recommendedClickUpName} (${f.statusReasonLabel})`,
      enablesIndicatorId: f.enablesIndicatorId,
      enablesIndicatorNumber: f.enablesIndicatorNumber,
      enablesIndicatorTitle: f.enablesIndicatorTitle,
    }))

  return {
    totalFields: BUG_QUALITY_CLICKUP_FIELDS.length,
    totalBugCount,
    readyCount,
    emptyCount,
    missingCount,
    pendingCount,
    isAllReady: pendingCount === 0,
    headerMap,
    fields,
    fieldsByKey,
    recommendedClickUpFields,
    alertTitle:
      pendingCount > 0
        ? `Paridad Positiva Confirmada · Faltan ${pendingCount} ${pendingCount === 1 ? 'campo' : 'campos'} en ClickUp para completar métricas de Calidad/QA`
        : 'Paridad Positiva Confirmada · 6/6 campos de Calidad/QA activos en ClickUp',
    recommendationLead:
      'Recomendación: Agregar en el tablero de ClickUp los siguientes campos con sus nombres correspondientes:',
  }
}
