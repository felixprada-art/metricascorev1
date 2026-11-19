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
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .trim()
}

/**
 * Remueve paréntesis de rangos de fechas si el componente ya muestra el rango oficial.
 * Conserva números de desambiguación como (2), (Corte 2), etc.
 * Ej: 'Sprint 6 (09 Nov – 20 Nov) – App Web' -> 'Sprint 6 – App Web'
 *
 * @param {string} rawTitle
 * @returns {string}
 */
export function stripDateRangeParentheses(rawTitle) {
  if (!rawTitle) return ''
  return String(rawTitle)
    .replace(DATE_RANGE_PAREN_REGEX, '')
    .replace(/\s*([—–\-_])\s*([—–\-_])\s*/g, ' $1 ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .trim()
}

/**
 * Normaliza y limpia el título de un Sprint para presentación o guardado.
 *
 * @param {string} rawTitle - Nombre crudo del Sprint
 * @param {boolean} [hasDateRangeBadge=true] - Si es true, remueve el paréntesis redundante de fechas
 * @returns {string} Título limpio y canónico
 */
export function formatCleanSprintTitle(rawTitle, hasDateRangeBadge = true) {
  if (!rawTitle) return ''
  let clean = String(rawTitle).trim()

  // 1. Quitar sufijo de tipo de CSV del título
  clean = clean.replace(CSV_MODE_SUFFIX_REGEX, '').trim()

  // 2. Quitar fecha duplicada en el título si el componente ya renderiza el rango oficial
  if (hasDateRangeBadge) {
    clean = clean.replace(DATE_RANGE_PAREN_REGEX, '').trim()
  }

  // 3. Normalizar separadores y eliminar guiones colgantes
  clean = clean
    .replace(/\s*([—–\-_])\s*([—–\-_])\s*/g, ' $1 ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .trim()

  return clean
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
