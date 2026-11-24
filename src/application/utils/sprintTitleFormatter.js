/**
 * Helper Puro: Formateador y Sanitizador de Títulos de Sprint y Metadatos CSV
 * Capa: Application / Utils
 *
 * Funcionalidad:
 *   1. Limpieza de sufijos redundantes de modo de exportación CSV ('— SOLO COLUMNAS VISIBLES', '- TODAS LAS COLUMNAS').
 *   2. Limpieza de rangos de fechas duplicados en paréntesis cuando la vista ya renderiza el badge oficial de fechas.
 *   3. Resolución segura universal del badge de esquema CSV (Todas las Columnas vs Solo Columnas Visibles).
 */

export const CSV_MODE_SUFFIX_REGEX =
  /\s*[—–-]+\s*(?:solo\s+columnas\s+visibles|todas\s+las\s+columnas|solo\s+visibles|todas\s+columnas).*$/i

export const TRAILING_NUMERIC_DISAMBIGUATOR_REGEX = /\s*\(\s*\d+\s*\)\s*$/

export const TRAILING_IDENTIFIER_BRACKET_REGEX =
  /\s*(?:[·•—–-]\s*)?\[\s*[A-Z0-9]{2,8}(?:\s*[·•-]\s*[A-Z0-9]+)*\s*\]\s*$/i

const SPANISH_MONTHS =
  '(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic|jan|apr|aug|dec)'

export const DATE_RANGE_PAREN_REGEX = new RegExp(
  '\\(\\s*\\d{1,2}(?:\\s+' +
    SPANISH_MONTHS +
    '[a-z]*|[\\/.-]\\d{1,2}(?:[\\/.-]\\d{2,4})?)\\s*[-–—~ al]+\\s*\\d{1,2}(?:\\s+' +
    SPANISH_MONTHS +
    '[a-z]*|[\\/.-]\\d{1,2})?(?:[\\/.-]\\d{2,4})?\\s*\\)',
  'gi'
)

/**
 * Remueve sufijos automáticos de modo de exportación CSV del título de un sprint.
 * Ej: 'Sprint 6 – App Web — SOLO COLUMNAS VISIBLES' -> 'Sprint 6 – App Web'
 *
 * @param {string} rawTitle
 * @returns {string}
 */
export function stripCsvExportModeSuffix(rawTitle) {
  if (!rawTitle) return ''
  return String(rawTitle)
    .replace(CSV_MODE_SUFFIX_REGEX, '')
    .replace(TRAILING_IDENTIFIER_BRACKET_REGEX, '')
    .replace(TRAILING_NUMERIC_DISAMBIGUATOR_REGEX, '')
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .trim()
}

/**
 * Remueve paréntesis de rangos de fechas si el componente ya muestra el rango oficial.
 * Ej: 'Sprint 6 (09 Nov – 20 Nov) – App Web' -> 'Sprint 6 – App Web'
 *
 * @param {string} rawTitle
 * @returns {string}
 */
export function stripDateRangeParentheses(rawTitle) {
  if (!rawTitle) return ''
  return String(rawTitle)
    .replace(DATE_RANGE_PAREN_REGEX, '')
    .replace(TRAILING_IDENTIFIER_BRACKET_REGEX, '')
    .replace(TRAILING_NUMERIC_DISAMBIGUATOR_REGEX, '')
    .replace(/\s*([—–\-_])\s*([—–\-_])\s*/g, ' $1 ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .trim()
}

/**
 * Normaliza y limpia el título de un Sprint para presentación o guardado,
 * eliminando sufijos de modo CSV, fechas redundantes en paréntesis y números
 * de desambiguación como "(2)" para que el título luzca limpio junto a su badge identificador.
 *
 * @param {string} rawTitle - Nombre crudo del Sprint
 * @param {boolean} [hasDateRangeBadge=true] - Si es true, remueve el paréntesis redundante de fechas
 * @returns {string} Título limpio y canónico
 */
export function formatCleanSprintTitle(rawTitle, hasDateRangeBadge = true) {
  if (!rawTitle) return ''
  let clean = String(rawTitle).trim()

  // 1. Quitar sufijo de tipo de CSV, brackets de ID y desambiguador numérico final "(2)"
  clean = clean
    .replace(CSV_MODE_SUFFIX_REGEX, '')
    .replace(TRAILING_IDENTIFIER_BRACKET_REGEX, '')
    .replace(TRAILING_NUMERIC_DISAMBIGUATOR_REGEX, '')
    .trim()

  // 2. Quitar fecha duplicada en el título si el componente ya renderiza el rango oficial
  if (hasDateRangeBadge) {
    clean = clean.replace(DATE_RANGE_PAREN_REGEX, '').trim()
  }

  // 3. Segunda pasada por si el número "(2)" venía antes o después de la fecha en paréntesis
  clean = clean
    .replace(TRAILING_IDENTIFIER_BRACKET_REGEX, '')
    .replace(TRAILING_NUMERIC_DISAMBIGUATOR_REGEX, '')
    .trim()

  // 4. Normalizar separadores y eliminar guiones colgantes
  clean = clean
    .replace(/\s*([—–\-_])\s*([—–\-_])\s*/g, ' $1 ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .trim()

  return clean
}

/**
 * Resuelve el acrónimo corto (2-3 letras) del Squad / Portafolio para el identificador del Sprint.
 *
 * @param {string} [areaName='']
 * @param {string} [fallbackTitle='']
 * @returns {string}
 */
export function resolveSquadAcronym(areaName = '', fallbackTitle = '') {
  const source = String(areaName || fallbackTitle || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()

  if (!source) return 'SQ'

  if (/\bbackend\s*core\b/i.test(source)) return 'BC'
  if (/\bbackend\b|\bback\s*end\b/i.test(source)) return 'BC'
  if (/\bapp\s*web\b|\bfrontend\s*web\b|\bweb\s*app\b|\bweb\b/i.test(source)) return 'AW'
  if (/\bapp\s*mobile\b|\bmobile\s*app\b|\bapp\s*movil\b|\bmobile\b|\bmovil\b/i.test(source)) return 'AM'
  if (/\bblockchain\b/i.test(source)) return 'BK'
  if (/\bdina\s*code\b|\bdinacode\b/i.test(source)) return 'DC'
  if (/\bsae\b/i.test(source)) return 'SAE'
  if (/\bqa\b|\bquality\b|\btesting\b/i.test(source)) return 'QA'
  if (/\bdevops\b|\binfraestructura\b/i.test(source)) return 'DO'

  // Si viene de un título como "Sprint 10 – Mi Squad", extraer el segmento después del guion
  const afterDashMatch = source.match(/\bsprint\s*#?\d*\s*[—–-]+\s*([^(—–\-[\]]+)/i)
  const cleanSegment = (afterDashMatch ? afterDashMatch[1] : source)
    .replace(/\bsprint\s*#?\d*\b/gi, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()

  const words = cleanSegment.split(/\s+/).filter(Boolean)
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase()
  }
  if (words.length === 1 && words[0].length >= 2) {
    return words[0].slice(0, 3).toUpperCase()
  }
  return 'SQ'
}

/**
 * Construye el descriptor del Badge Identificador estético para un Sprint
 * (ej. `[S10-BC · 46C · BASE]` y `[S10-BC · 15C · VISTA]`), reemplazando
 * el uso de números `(2)` en todos los Squads.
 *
 * @param {Object} options
 * @param {Object} [options.sprint]
 * @param {Object} [options.audit]
 * @param {string} [options.areaName]
 * @param {string} [options.sprintName]
 * @param {string} [options.exportType]
 * @param {number|string} [options.columnCount]
 * @returns {{
 *   isAllColumns: boolean,
 *   sprintCode: string,
 *   squadCode: string,
 *   schemaCode: string,
 *   modeTag: string,
 *   shortCode: string,
 *   label: string
 * }|null}
 */
export function resolveSprintIdentifierBadgeData({
  sprint = null,
  audit = null,
  areaName = '',
  sprintName = '',
  exportType = '',
  columnCount = 0
} = {}) {
  const csvBadge = resolveSprintCsvBadgeData({
    sprint,
    audit,
    exportType,
    columnCount
  })

  const rawTitle = String(
    sprintName ||
      sprint?.name ||
      sprint?.detectedSprintName ||
      audit?.detectedSprintName ||
      ''
  ).trim()

  if (!csvBadge && !rawTitle) return null

  const numMatch = rawTitle.match(/\bsprint\s*#?0*(\d+)\b/i)
  const sprintCode = numMatch ? `S${Number.parseInt(numMatch[1], 10)}` : 'SP'
  const squadCode = resolveSquadAcronym(areaName, rawTitle)

  if (!csvBadge) {
    const baseCode = `${sprintCode}-${squadCode}`
    return {
      isAllColumns: false,
      sprintCode,
      squadCode,
      schemaCode: 'MANUAL',
      modeTag: 'MANUAL',
      shortCode: baseCode,
      label: baseCode
    }
  }

  const colCount = Number(csvBadge.columnCount || 0)
  const isAllColumns = Boolean(csvBadge.isAllColumns)
  const modeTag = isAllColumns ? 'BASE' : 'VISTA'
  const schemaCode = colCount > 0 ? `${colCount}C` : modeTag
  const shortCode = `${sprintCode}-${squadCode} · ${schemaCode}`
  const label = colCount > 0 ? `${sprintCode}-${squadCode} · ${colCount}C · ${modeTag}` : `${sprintCode}-${squadCode} · ${modeTag}`

  return {
    isAllColumns,
    sprintCode,
    squadCode,
    schemaCode,
    modeTag,
    shortCode,
    label
  }
}

/**
 * Genera una firma canónica de identidad (`titulo_limpio::esquema_csv`) para
 * permitir que convivan en el mismo Squad las dos vistas de un mismo Sprint
 * (`TODAS LAS COLUMNAS` y `SOLO COLUMNAS VISIBLES`) con su título limpio sin "(2)",
 * pero bloqueando duplicados idénticos del mismo esquema y número de campos.
 *
 * @param {Object} options
 * @param {Object} [options.sprint]
 * @param {Object} [options.audit]
 * @param {string} [options.name]
 * @param {string} [options.exportType]
 * @param {number|string} [options.columnCount]
 * @returns {string}
 */
export function buildSprintIdentitySignature({
  sprint = null,
  audit = null,
  name = '',
  exportType = '',
  columnCount = 0
} = {}) {
  const rawName = String(name || sprint?.name || '').trim()
  const cleanTitle = formatCleanSprintTitle(rawName, true).toLowerCase()
  if (!cleanTitle) return ''

  // Si el nombre tiene un sufijo explícito de corte o número desambiguador (ej. "[S10-BC · 15C-B]" o "(2)"), incluirlo en la firma
  const bracketCutMatch = rawName.match(TRAILING_IDENTIFIER_BRACKET_REGEX)
  const numericCutMatch = rawName.match(TRAILING_NUMERIC_DISAMBIGUATOR_REGEX)
  const cutToken = bracketCutMatch
    ? bracketCutMatch[0].trim().toLowerCase()
    : numericCutMatch
      ? numericCutMatch[0].trim().toLowerCase()
      : ''

  const csvBadge = resolveSprintCsvBadgeData({
    sprint,
    audit,
    exportType,
    columnCount
  })

  if (!csvBadge) {
    return `${cleanTitle}::manual${cutToken ? `::${cutToken}` : ''}`
  }

  const modeKey = csvBadge.isAllColumns ? 'all' : 'vis'
  const colKey = Number(csvBadge.columnCount || 0)
  return `${cleanTitle}::${modeKey}:${colKey}${cutToken ? `::${cutToken}` : ''}`
}

/**
 * Resuelve de forma unificada la información visual del badge de esquema CSV
 * para cualquier squad y formato de origen (sprint, audit o props directas).
 *
 * @param {Object} options
 * @param {Object} [options.sprint]
 * @param {Object} [options.audit]
 * @param {string} [options.exportType]
 * @param {number|string} [options.columnCount]
 * @param {string} [options.label]
 * @returns {{ isAllColumns: boolean, columnCount: number, label: string }|null}
 */
export function resolveSprintCsvBadgeData({
  sprint = null,
  audit = null,
  exportType = '',
  columnCount = 0,
  label = ''
} = {}) {
  let resolvedColCount = Number(columnCount || 0)
  let resolvedExportType = String(exportType || '').trim()

  if (sprint) {
    resolvedColCount =
      resolvedColCount ||
      Number(sprint.csvColumnCount || sprint.ingestionAuditSummary?.rawColumnCount || 0)
    resolvedExportType =
      resolvedExportType ||
      sprint.csvExportType ||
      sprint.ingestionAuditSummary?.exportType ||
      ''

    if (!resolvedExportType && sprint.name) {
      if (/todas\s+las\s+columnas/i.test(sprint.name)) {
        resolvedExportType = 'all_columns'
      } else if (/solo\s+columnas\s+visibles|solo\s+visibles/i.test(sprint.name)) {
        resolvedExportType = 'visible_columns'
      }
    }
  }

  if (audit) {
    resolvedColCount = resolvedColCount || Number(audit.rawColumnCount || 0)
    resolvedExportType = resolvedExportType || audit.exportType || ''
  }

  if (label && !resolvedExportType) {
    if (/todas\s+las\s+columnas/i.test(label)) {
      resolvedExportType = 'all_columns'
    } else if (/solo\s+columnas\s+visibles|solo\s+visibles/i.test(label)) {
      resolvedExportType = 'visible_columns'
    }
  }

  if (!resolvedExportType && resolvedColCount > 0) {
    resolvedExportType =
      resolvedColCount >= 35 ? 'all_columns' : 'visible_columns'
  }

  if (!resolvedExportType && !label && resolvedColCount === 0) {
    return null
  }

  const isAllColumns =
    resolvedExportType === 'all_columns' ||
    /all|todas/i.test(resolvedExportType) ||
    /todas\s+las\s+columnas/i.test(label)

  const prefix = isAllColumns ? 'TODAS LAS COLUMNAS' : 'SOLO COLUMNAS VISIBLES'
  const displayLabel =
    resolvedColCount > 0 ? `${prefix} · ${resolvedColCount} campos` : prefix

  return {
    isAllColumns,
    columnCount: resolvedColCount,
    label: displayLabel
  }
}
