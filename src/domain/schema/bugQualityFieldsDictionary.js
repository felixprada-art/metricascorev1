/**
 * ============================================================================
 * Diccionario de Homologación y Auditor de Campos de Origen QA / Bugs:
 * bugQualityFieldsDictionary.js
 * Capa: Domain / Schema
 * Descripción:
 *   Fuente Única de Verdad (JavaScript puro, cero dependencias externas) para:
 *     1. Homologación flexible (insensible a mayúsculas, acentos, sufijos de
 *        tipo de ClickUp y espacios extra) de los 6 campos oficiales de ClickUp
 *        mapeados por `CsvIngestionAdapter`:
 *          - `qaStartDate` (`Fecha Inicio QA`)
 *          - `qaEndDate` (`Fecha Fin QA`)
 *          - `qaReincidenceCount` (`Reincidencia Bug QA`)
 *          - `qaImpact` (`Impacto QA`)
 *          - `releaseVersion` (`Version` / `Versión`)
 *          - `platform` (`Plataforma`)
 *     2. Clasificación determinista del perfil de exportación CSV
 *        (`csvExportProfile`: `ALL_COLUMNS` vs `VISIBLE_ONLY`).
 *     3. Auditoría no bloqueante de higiene de campos de origen en CSV
 *        (`qualityKpiFieldsAudit`: si la columna existe en el CSV, queda ACTIVA
 *        `READY` aunque tenga celdas en blanco; en `qaReincidenceCount` celda
 *        vacía equivale a `0`).
 * ============================================================================
 */

import { parseClickUpDate, stripOrdinalDateSuffixes } from './dateResolutionPolicy.js'
import { classifyClickUpTaskType } from './clickupStatusVocabulary.js'

export const QUALITY_ORIGIN_FIELD_STATUS = Object.freeze({
  READY: 'READY',
  EMPTY_IN_CLICKUP: 'EMPTY_IN_CLICKUP',
  MISSING_IN_CLICKUP: 'MISSING_IN_CLICKUP',
})

export const CSV_EXPORT_PROFILE_MODES = Object.freeze({
  ALL_COLUMNS: 'ALL_COLUMNS',
  VISIBLE_ONLY: 'VISIBLE_ONLY',
})

const CLICKUP_HEADER_TYPE_SUFFIX_RE =
  /\s*\((?:drop\s*down|dropdown|short\s*text|long\s*text|text|number|numeric|date|checkbox|labels?|custom|formula|users?|url|emoji|rating)\)\s*$/i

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
  'qaStartDate',
  'qaEndDate',
  'qaReincidenceCount',
  'qaImpact',
  'releaseVersion',
  'dueDate',
  'requirementStartDate',
  'requirementEndDate',
  'requirementDurationDays',
  'hasInvertedQaDates',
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

function stripChainedHeaderSuffixes(text) {
  let current = text
  for (let pass = 0; pass < 3; pass += 1) {
    const next = current.replace(CLICKUP_HEADER_TYPE_SUFFIX_RE, '').trim()
    if (next === current) break
    current = next
  }
  return current
}

/**
 * Normaliza un encabezado de columna de ClickUp eliminando BOM, comillas, signos,
 * tildes (NFD) y sufijos automáticos de tipo (`(date)`, `(number)`, `(drop down)`, etc.).
 *
 * @param {unknown} rawHeader
 * @returns {string}
 */
export function normalizeFlexibleQualityHeader(rawHeader) {
  if (rawHeader === null || rawHeader === undefined) return ''
  const trimmed = String(rawHeader)
    .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
    .trim()
  return stripChainedHeaderSuffixes(trimmed)
    .replace(/[¿?¡!]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Catálogo Oficial de los 6 Campos Reales de ClickUp (Hito #26.9-C).
 */
export const BUG_QUALITY_CLICKUP_FIELDS = Object.freeze([
  Object.freeze({
    key: 'qaStartDate',
    recommendedClickUpName: 'Fecha Inicio QA',
    enablesIndicatorId: 'bug_kpi_2',
    enablesIndicatorNumber: 2,
    enablesIndicatorTitle: 'Tiempo de Resolución y Complejidad',
    fieldType: 'date',
    acceptedVariants: Object.freeze([
      'fecha inicio qa',
      'inicio qa',
      'inicio de qa',
      'fecha de inicio qa',
      'fecha de inicio de qa',
      'fecha inicio (qa)',
      'fecha de inicio (qa)',
      'qa start date',
      'start date qa',
      'qastartdate',
    ]),
  }),
  Object.freeze({
    key: 'qaEndDate',
    recommendedClickUpName: 'Fecha Fin QA',
    enablesIndicatorId: 'bug_kpi_2',
    enablesIndicatorNumber: 2,
    enablesIndicatorTitle: 'Tiempo de Resolución y Complejidad',
    fieldType: 'date',
    acceptedVariants: Object.freeze([
      'fecha fin qa',
      'fin qa',
      'fin de qa',
      'fecha de fin qa',
      'fecha de fin de qa',
      'fecha fin (qa)',
      'fecha de fin (qa)',
      'fecha fin de cierre del bug de qa',
      'fecha de fin de cierre del bug de qa',
      'fecha cierre bug qa',
      'cierre qa',
      'cierre de qa',
      'qa end date',
      'qa close date',
      'qaenddate',
    ]),
  }),
  Object.freeze({
    key: 'qaReincidenceCount',
    recommendedClickUpName: 'Reincidencia Bug QA',
    enablesIndicatorId: 'bug_kpi_1',
    enablesIndicatorNumber: 1,
    enablesIndicatorTitle: 'Bugs Resueltos',
    fieldType: 'reincidence',
    acceptedVariants: Object.freeze([
      'reincidencia bug qa',
      'reincidencia bugs qa',
      'reincidencia qa',
      'reincidencias qa',
      'reincidencias bug qa',
      'reincidencias bugs qa',
      'qa reincidence',
      'reincidencia',
      'qareincidencecount',
    ]),
  }),
  Object.freeze({
    key: 'qaImpact',
    recommendedClickUpName: 'Impacto QA',
    enablesIndicatorId: 'bug_kpi_3',
    enablesIndicatorNumber: 3,
    enablesIndicatorTitle: 'Reincidencia e Impacto QA',
    fieldType: 'impact',
    acceptedVariants: Object.freeze([
      'impacto qa',
      'impacto de qa',
      'qa impact',
      'qaimpact',
    ]),
  }),
  Object.freeze({
    key: 'releaseVersion',
    recommendedClickUpName: 'Version',
    enablesIndicatorId: 'bug_kpi_1',
    enablesIndicatorNumber: 1,
    enablesIndicatorTitle: 'Bugs Resueltos',
    fieldType: 'version',
    acceptedVariants: Object.freeze([
      'version',
      'version de release',
      'release version',
      'version app',
      'releaseversion',
    ]),
  }),
  Object.freeze({
    key: 'platform',
    recommendedClickUpName: 'Plataforma',
    enablesIndicatorId: 'bug_kpi_3',
    enablesIndicatorNumber: 3,
    enablesIndicatorTitle: 'Reincidencia e Impacto QA',
    fieldType: 'platform',
    acceptedVariants: Object.freeze([
      'plataforma',
      'platform',
    ]),
  }),
])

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

export const BUG_QUALITY_FIELD_BY_KEY = Object.freeze(
  Object.fromEntries(BUG_QUALITY_CLICKUP_FIELDS.map((f) => [f.key, f]))
)

export function matchBugQualityFieldDescriptor(rawHeader) {
  const norm = normalizeFlexibleQualityHeader(rawHeader)
  if (!norm) return null
  return NORMALIZED_VARIANT_TO_FIELD_MAP.get(norm) || null
}

export function isBugQualityDateColumnHeader(rawHeader) {
  const matched = matchBugQualityFieldDescriptor(rawHeader)
  return Boolean(matched && matched.fieldType === 'date')
}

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

const CANONICAL_NON_SYNTHETIC_FALLBACK_KEYS = Object.freeze([
  'qaStartDate',
  'qaEndDate',
  'qaReincidenceCount',
  'qaImpact',
  'releaseVersion',
])

export function resolveBugQualityHeaderMap(headers = [], rows = []) {
  const resolved = {}
  for (const field of BUG_QUALITY_CLICKUP_FIELDS) {
    resolved[field.key] = null
  }

  if (Array.isArray(headers)) {
    for (const rawHeader of headers) {
      if (!rawHeader) continue
      const cleanName = String(rawHeader)
        .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
        .trim()
      if (!cleanName) continue
      const descriptor = matchBugQualityFieldDescriptor(cleanName)
      if (descriptor && !resolved[descriptor.key]) {
        resolved[descriptor.key] = cleanName
      }
    }
  }

  if (Array.isArray(rows) && rows.length > 0) {
    for (const canonicalKey of CANONICAL_NON_SYNTHETIC_FALLBACK_KEYS) {
      if (resolved[canonicalKey]) continue
      const existsOnRow = rows.some(
        (r) => r && typeof r === 'object' && Object.prototype.hasOwnProperty.call(r, canonicalKey)
      )
      if (existsOnRow) {
        resolved[canonicalKey] = BUG_QUALITY_FIELD_BY_KEY[canonicalKey].recommendedClickUpName
      }
    }
  }

  return resolved
}

export function extractBugQualityRawCell(row, fieldKey, headerMap = null) {
  if (!row || typeof row !== 'object') return undefined

  const directCol = headerMap?.[fieldKey]
  if (directCol && Object.prototype.hasOwnProperty.call(row, directCol)) {
    const directVal = row[directCol]
    if (hasNonEmptyQualityCellValue(directVal)) return directVal
  }
  if (Object.prototype.hasOwnProperty.call(row, fieldKey)) {
    return row[fieldKey]
  }
  if (directCol && Object.prototype.hasOwnProperty.call(row, directCol)) {
    return row[directCol]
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
// PARSERS DE VALORES HOMOLOGADOS PARA LOS 6 CAMPOS OFICIALES DE CLICKUP
// ============================================================================

export function parseQaDateValue(rawValue) {
  if (!hasNonEmptyQualityCellValue(rawValue)) return null
  const cleaned =
    typeof rawValue === 'string' ? stripOrdinalDateSuffixes(rawValue) : rawValue
  return parseClickUpDate(cleaned)
}

/**
 * Parser de `qaReincidenceCount` (`Reincidencia Bug QA`).
 * Si la columna existe en el CSV (`columnExistsInCsv === true`), una celda en blanco
 * equivale explícitamente a `0` (sin reincidencia).
 */
export function parseQaReincidenceCountValue(rawValue, columnExistsInCsv = false) {
  if (!hasNonEmptyQualityCellValue(rawValue)) {
    if (!columnExistsInCsv) return null
    return {
      count: 0,
      isCleanFirstPass: true,
      isReopened: false,
      label: '0 (Limpio 1ra)',
    }
  }

  const rawText = String(Array.isArray(rawValue) ? rawValue[0] ?? '' : rawValue)
    .replace(/^[\[\]"]+|[\[\]"]+$/g, '')
    .trim()
  const numericMatch = rawText.match(/-?\d+(?:\.\d+)?/)
  if (!numericMatch) {
    return columnExistsInCsv
      ? { count: 0, isCleanFirstPass: true, isReopened: false, label: '0 (Limpio 1ra)' }
      : null
  }

  const parsedNum = Math.max(0, Math.round(Number(numericMatch[0])))
  const isReopened = parsedNum >= 2
  const label =
    parsedNum === 0
      ? '0 (Limpio 1ra)'
      : parsedNum === 1
        ? '1 (1er ciclo)'
        : `${parsedNum} (Reabierto)`

  return {
    count: parsedNum,
    isCleanFirstPass: !isReopened,
    isReopened,
    label,
  }
}

/**
 * Parser de `qaImpact` (`Impacto QA`), normalizando tildes y mayúsculas hacia:
 *   - `funcionalidad` (`Funcionalidad`)
 *   - `flujo` (`Flujo`)
 *   - `regla_negocio` (`Regla de Negocio`)
 *   - `no_bloqueante` (`Menor / No bloqueante`)
 */
export function parseQaImpactValue(rawValue) {
  if (!hasNonEmptyQualityCellValue(rawValue)) return null
  const rawText = String(Array.isArray(rawValue) ? rawValue[0] ?? '' : rawValue)
    .replace(/^[\[\]"]+|[\[\]"]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!rawText) return null

  const norm = rawText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

  if (!norm || EMPTY_CELL_PLACEHOLDERS.has(norm)) return null

  if (
    norm === 'no' ||
    norm === 'false' ||
    norm === '0' ||
    norm === 'ninguno' ||
    norm === 'ninguna' ||
    norm === 'sin impacto' ||
    norm === 'sin bloqueo' ||
    norm.startsWith('no bloquea') ||
    norm.includes('no bloqueante')
  ) {
    return {
      isBlocker: false,
      categoryKey: 'no_bloqueante',
      label: 'Sin impacto crítico',
    }
  }

  if (norm.includes('regla') || norm.includes('negocio')) {
    return {
      isBlocker: true,
      categoryKey: 'regla_negocio',
      label: 'Regla de Negocio',
    }
  }

  if (norm.includes('flujo') || norm.includes('proceso') || norm.includes('journey')) {
    return {
      isBlocker: true,
      categoryKey: 'flujo',
      label: 'Flujo',
    }
  }

  if (
    norm === 'ui' ||
    /\b(?:ui|ux|interfaz)\b/.test(norm) ||
    norm.includes('visual') ||
    norm.includes('erro visual') ||
    norm.includes('error visual') ||
    norm.includes('estetic') ||
    norm.includes('maquet')
  ) {
    return {
      isBlocker: true,
      categoryKey: 'visual_ui',
      label: 'Visual / UI',
    }
  }

  if (
    norm.includes('funcionalidad') ||
    norm.includes('funcion') ||
    norm.includes('modulo') ||
    norm.includes('feature') ||
    norm.includes('critico') ||
    norm.includes('critica') ||
    norm.includes('alto') ||
    norm.includes('alta') ||
    norm.includes('bloqueant') ||
    norm.includes('bloqueo')
  ) {
    return {
      isBlocker: true,
      categoryKey: 'funcionalidad',
      label: 'Funcionalidad',
    }
  }

  return {
    isBlocker: false,
    categoryKey: 'no_bloqueante',
    label: rawText,
  }
}

export function parseCleanQualityTextValue(rawValue) {
  if (!hasNonEmptyQualityCellValue(rawValue)) return null
  const text = Array.isArray(rawValue)
    ? rawValue
        .map((x) => String(x ?? '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join(', ')
    : String(rawValue)
        .replace(/^[\[\]"]+|[\[\]"]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
  if (!text || EMPTY_CELL_PLACEHOLDERS.has(text.toLowerCase())) return null
  return text
}

// Alias de compatibilidad de exportaciones
export const parseReleaseBlockerValue = parseQaImpactValue

// ============================================================================
// DETECTOR DE PERFIL DE EXPORTACIÓN CSV Y AUDITOR DE CAMPOS DE ORIGEN QA
// ============================================================================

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

function deduplicateCleanHeaders(headerList, skipSynthetic) {
  const seen = new Set()
  const cleanList = []
  for (const h of headerList) {
    const clean = String(h ?? '')
      .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
      .trim()
    if (!clean) continue
    if (skipSynthetic && SYNTHETIC_ROW_KEYS_SET.has(clean)) continue
    const low = clean.toLowerCase()
    if (!seen.has(low)) {
      seen.add(low)
      cleanList.push(clean)
    }
  }
  return cleanList
}

export function resolveEffectiveCsvHeaders(rawHeaders = [], rows = []) {
  const explicit =
    Array.isArray(rawHeaders) && rawHeaders.length > 0
      ? rawHeaders
      : Array.isArray(rows?.__csvRawHeaders) && rows.__csvRawHeaders.length > 0
        ? rows.__csvRawHeaders
        : []

  if (explicit.length > 0) {
    const explicitCleaned = deduplicateCleanHeaders(explicit, false)
    if (explicitCleaned.length > 0) return explicitCleaned
  }

  const rowKeys = []
  if (Array.isArray(rows)) {
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue
      rowKeys.push(...Object.keys(r))
    }
  }
  return deduplicateCleanHeaders(rowKeys, true)
}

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

function isFieldPopulatedOnBugRow(bugRow, descriptor, headerMap) {
  if (descriptor.fieldType === 'reincidence') {
    return true
  }
  const rawCell = extractBugQualityRawCell(bugRow, descriptor.key, headerMap)
  if (descriptor.fieldType === 'date') {
    return Boolean(parseQaDateValue(rawCell))
  }
  if (descriptor.fieldType === 'impact') {
    return Boolean(parseQaImpactValue(rawCell))
  }
  return Boolean(parseCleanQualityTextValue(rawCell))
}

function buildSingleFieldAuditEntry(descriptor, matchedCsvHeader, bugRows, headerMap) {
  const columnExistsInCsv = Boolean(matchedCsvHeader)
  const totalBugCount = bugRows.length
  let filledBugCount = 0

  if (columnExistsInCsv && totalBugCount > 0) {
    for (const bugRow of bugRows) {
      if (isFieldPopulatedOnBugRow(bugRow, descriptor, headerMap)) {
        filledBugCount += 1
      }
    }
  }

  // Hito #26.9-C: Si la columna existe en el CSV, queda ACTIVA (`READY`) aunque tenga celdas en blanco
  const status = columnExistsInCsv
    ? QUALITY_ORIGIN_FIELD_STATUS.READY
    : QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP

  const statusReasonLabel = columnExistsInCsv
    ? totalBugCount > 0 && filledBugCount > 0
      ? `Con datos (${filledBugCount}/${totalBugCount} bugs)`
      : 'Columna activa en CSV'
    : 'No existe en el CSV'

  const checklistBadge = columnExistsInCsv
    ? filledBugCount > 0
      ? '✔ Activo con datos'
      : '✔ Columna activa en CSV'
    : '✖ No existe en tablero ClickUp'

  return {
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
}

export function buildQualityKpiFieldsAudit(rows = [], rawHeaders = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const effectiveHeaders = resolveEffectiveCsvHeaders(rawHeaders, safeRows)
  const headerMap = resolveBugQualityHeaderMap(effectiveHeaders, safeRows)
  const bugRows = safeRows.filter(isOfficialSprintBugRow)
  const totalBugCount = bugRows.length

  const fields = []
  const fieldsByKey = {}

  for (const descriptor of BUG_QUALITY_CLICKUP_FIELDS) {
    const entry = buildSingleFieldAuditEntry(
      descriptor,
      headerMap[descriptor.key] || null,
      bugRows,
      headerMap
    )
    fields.push(entry)
    fieldsByKey[descriptor.key] = entry
  }

  const readyCount = fields.filter(
    (f) => f.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  ).length
  const emptyCount = 0
  const missingCount = fields.length - readyCount
  const pendingCount = missingCount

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

  const hasQaColumns = Boolean(
    fieldsByKey.qaReincidenceCount?.status === QUALITY_ORIGIN_FIELD_STATUS.READY ||
      (fieldsByKey.qaStartDate?.status === QUALITY_ORIGIN_FIELD_STATUS.READY &&
        fieldsByKey.qaEndDate?.status === QUALITY_ORIGIN_FIELD_STATUS.READY) ||
      fieldsByKey.qaImpact?.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  )

  return {
    totalFields: BUG_QUALITY_CLICKUP_FIELDS.length,
    totalBugCount,
    readyCount,
    emptyCount,
    missingCount,
    pendingCount,
    isAllReady: pendingCount === 0,
    hasQaColumns,
    headerMap,
    fields,
    fieldsByKey,
    recommendedClickUpFields,
    alertTitle:
      pendingCount > 0
        ? `Paridad Positiva Confirmada · Faltan ${pendingCount} ${pendingCount === 1 ? 'campo' : 'campos'} en ClickUp para completar métricas de Calidad/QA`
        : 'Paridad Positiva Confirmada · 6/6 campos de Calidad/QA activos en ClickUp',
    recommendationLead:
      'Recomendación: Incluir en la vista/exportación de ClickUp los siguientes campos oficiales de Calidad/QA:',
  }
}
