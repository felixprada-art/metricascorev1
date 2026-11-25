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
  /\s*[—–-]+\s*(?:solo\s+columnas\s+visibles|todas\s+las\s+columnas|solo\s+visibles|todas\s+columnas|exportaci[oó]n\s+resumida\s*\(clickup\)|vista\s+de\s+tablero\s*\(resumido\)|exportaci[oó]n\s+completa\s*\(clickup\)|csv\s+vista\s+activa|csv\s+completo).*$/i

export const TRAILING_NUMERIC_DISAMBIGUATOR_REGEX = /\s*\(\s*\d+\s*\)\s*$/

export const TRAILING_IDENTIFIER_BRACKET_REGEX =
  /\s*(?:[·•—–-]\s*)?\[\s*[A-Z0-9]{1,10}(?:\s*[·•—–-]\s*[A-Z0-9]+)*\s*\]\s*$/i

export const EXECUTIVE_CUT_LABELS = Object.freeze({
  SUMMARY_VIEW: 'Exportación Resumida (ClickUp)',
  COMPLETE_EXPORT: 'Exportación Completa (ClickUp)'
})

export const CSV_SCHEMA_PILL_PREFIXES = Object.freeze({
  SUMMARY_VIEW: 'CSV Vista Activa',
  COMPLETE_EXPORT: 'CSV Completo'
})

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
 * Construye el descriptor del Badge Ejecutivo legible para un corte CSV de Sprint:
 *   - Corte parcial (`VISTA` / `solo_visibles`): `Exportación Resumida (ClickUp)`
 *   - Corte completo (`BASE` / `todas_las_columnas`): `Exportación Completa (ClickUp)`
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
 *   variant: 'complete' | 'summary',
 *   sprintCode: string,
 *   squadCode: string,
 *   schemaCode: string,
 *   modeTag: string,
 *   shortCode: string,
 *   label: string
 * }|null}
 */
export function resolveSprintExecutiveCutBadge({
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

  if (!csvBadge) return null

  const rawTitle = String(
    sprintName ||
      sprint?.name ||
      sprint?.detectedSprintName ||
      audit?.detectedSprintName ||
      ''
  ).trim()

  const numMatch = rawTitle.match(/\bsprint\s*#?0*(\d+)\b/i)
  const sprintCode = numMatch ? `S${Number.parseInt(numMatch[1], 10)}` : 'SP'
  const squadCode = resolveSquadAcronym(areaName, rawTitle)
  const colCount = Number(csvBadge.columnCount || 0)
  const isAllColumns = Boolean(csvBadge.isAllColumns)
  const modeTag = isAllColumns ? 'BASE' : 'VISTA'
  const schemaCode = colCount > 0 ? `${colCount}C` : modeTag
  const shortCode = `${sprintCode}-${squadCode} · ${schemaCode}`
  const label = isAllColumns
    ? EXECUTIVE_CUT_LABELS.COMPLETE_EXPORT
    : EXECUTIVE_CUT_LABELS.SUMMARY_VIEW

  return {
    isAllColumns,
    variant: isAllColumns ? 'complete' : 'summary',
    sprintCode,
    squadCode,
    schemaCode,
    modeTag,
    shortCode,
    label
  }
}

export function resolveSprintIdentifierBadgeData(options = {}) {
  return resolveSprintExecutiveCutBadge(options)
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

function isCompleteCsvExportMode(rawMode = '', rawLabel = '') {
  const mode = String(rawMode || '').trim()
  const lbl = String(rawLabel || '').trim()
  if (/^(?:base|all_columns|todas_las_columnas)$/i.test(mode)) return true
  if (/\b(?:all|todas|base|completo|completa)\b/i.test(mode.replace(/_/g, ' '))) {
    return true
  }
  if (/todas\s+las\s+columnas|csv\s+completo|exportaci[oó]n\s+completa/i.test(lbl)) {
    return true
  }
  return false
}

/**
 * Resuelve de forma unificada la información visual de la píldora superior de esquema CSV
 * (`CSV Vista Activa · X columnas` vs `CSV Completo · X columnas`).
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
  if (
    sprint &&
    sprint.hasCsvDataset === false &&
    !exportType &&
    !Number(columnCount) &&
    !audit &&
    !label &&
    !sprint.csvExportType &&
    !Number(sprint.csvColumnCount)
  ) {
    return null
  }

  let resolvedColCount = Number(columnCount || 0)
  let resolvedExportType = String(exportType || '').trim()

  if (sprint) {
    resolvedColCount =
      resolvedColCount ||
      Number(sprint.csvColumnCount || sprint.ingestionAuditSummary?.rawColumnCount || 0)
    resolvedExportType =
      resolvedExportType ||
      sprint.csvExportType ||
      sprint.exportType ||
      sprint.ingestionAuditSummary?.exportType ||
      ''

    if (!resolvedExportType && sprint.name) {
      if (/todas\s+las\s+columnas|\bbase\s*\]/i.test(sprint.name)) {
        resolvedExportType = 'all_columns'
      } else if (/solo\s+columnas\s+visibles|solo\s+visibles|\bvista\s*\]/i.test(sprint.name)) {
        resolvedExportType = 'visible_columns'
      }
    }
  }

  if (audit) {
    resolvedColCount = resolvedColCount || Number(audit.rawColumnCount || 0)
    resolvedExportType = resolvedExportType || audit.exportType || ''
  }

  if (label && !resolvedExportType) {
    if (/todas\s+las\s+columnas|csv\s+completo|exportaci[oó]n\s+completa/i.test(label)) {
      resolvedExportType = 'all_columns'
    } else if (
      /solo\s+columnas\s+visibles|solo\s+visibles|csv\s+vista\s+activa|exportaci[oó]n\s+resumida|vista\s+de\s+tablero/i.test(
        label
      )
    ) {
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

  const isAllColumns = isCompleteCsvExportMode(resolvedExportType, label)
  const prefix = isAllColumns
    ? CSV_SCHEMA_PILL_PREFIXES.COMPLETE_EXPORT
    : CSV_SCHEMA_PILL_PREFIXES.SUMMARY_VIEW
  const displayLabel =
    resolvedColCount > 0 ? `${prefix} · ${resolvedColCount} columnas` : prefix

  return {
    isAllColumns,
    columnCount: resolvedColCount,
    label: displayLabel
  }
}

/**
 * Construye la clave canónica de identidad base de un Sprint (título limpio normalizado
 * dentro del producto) exclusivamente para agrupación visual de paridad en presentación.
 *
 * @param {Object} sprint
 * @returns {string}
 */
export function buildSprintParityGroupKey(sprint) {
  if (!sprint || typeof sprint !== 'object') return ''
  const prodKey = String(sprint.productId || '').trim().toLowerCase()
  const cleanTitle = formatCleanSprintTitle(
    sprint.name || sprint.detectedSprintName || '',
    true
  )
  if (!cleanTitle) {
    return `${prodKey}::id:${String(sprint.id || '')}`
  }

  const normTitle = cleanTitle
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*[—–-]+\s*/g, ' - ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .toLowerCase()

  return `${prodKey}::${normTitle}`
}

function getSprintBaseTitleDisplay(sprint) {
  const cleanBaseTitle = formatCleanSprintTitle(
    sprint?.name || sprint?.detectedSprintName || 'Sprint',
    true
  )
  return cleanBaseTitle.replace(/\s+-\s+/g, ' – ')
}

function hasValidSortIndex(sprint) {
  return typeof sprint?.sortIndex === 'number' && Number.isFinite(sprint.sortIndex)
}

function resolveBlockDescriptor(blockSprints, fallbackIndex = 0) {
  if (!Array.isArray(blockSprints) || blockSprints.length === 0) {
    return {
      baseGroupKey: `empty-${fallbackIndex}`,
      baseTitle: 'Sprint',
      sprints: []
    }
  }
  const first = blockSprints[0]
  const key0 = buildSprintParityGroupKey(first) || `idx-${fallbackIndex}`
  const title0 = getSprintBaseTitleDisplay(first)

  if (blockSprints.length === 1) {
    return {
      baseGroupKey: key0,
      baseTitle: title0,
      sprints: [first]
    }
  }

  const second = blockSprints[1]
  const key1 = buildSprintParityGroupKey(second) || `idx-${fallbackIndex}-b`
  const title1 = getSprintBaseTitleDisplay(second)

  if (key0 === key1) {
    return {
      baseGroupKey: key0,
      baseTitle: title0,
      sprints: [first, second]
    }
  }

  return {
    baseGroupKey: `${key0}||${key1}`,
    baseTitle: `${title0} / ${title1}`,
    sprints: [first, second]
  }
}

function buildAutoPairedSpecs(entries, resolveAudit) {
  const groupsMap = new Map()
  const orderedKeys = []

  for (const { sprint, originalIndex } of entries) {
    const key = buildSprintParityGroupKey(sprint) || `idx-${originalIndex}`
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        baseGroupKey: key,
        baseTitle: getSprintBaseTitleDisplay(sprint),
        entries: []
      })
      orderedKeys.push(key)
    }
    groupsMap.get(key).entries.push(sprint)
  }

  const pairedSpecs = []
  const singletonSpecs = []

  for (const key of orderedKeys) {
    const bucket = groupsMap.get(key)
    const summaryCuts = []
    const completeCuts = []

    for (const sprint of bucket.entries) {
      const audit = resolveAudit ? resolveAudit(sprint) : null
      const badge = resolveSprintCsvBadgeData({ sprint, audit })
      if (badge?.isAllColumns === true) {
        completeCuts.push(sprint)
      } else {
        summaryCuts.push(sprint)
      }
    }

    const pairedCount = Math.min(summaryCuts.length, completeCuts.length)
    for (let i = 0; i < pairedCount; i += 1) {
      pairedSpecs.push({
        baseGroupKey: key,
        baseTitle: bucket.baseTitle,
        sprints: [summaryCuts[i], completeCuts[i]]
      })
    }

    const unmatched = [
      ...summaryCuts.slice(pairedCount),
      ...completeCuts.slice(pairedCount)
    ]
    for (let i = 0; i < unmatched.length; i += 2) {
      const chunk = unmatched.slice(i, i + 2)
      const spec = {
        baseGroupKey: key,
        baseTitle: bucket.baseTitle,
        sprints: chunk
      }
      if (chunk.length >= 2) {
        pairedSpecs.push(spec)
      } else {
        singletonSpecs.push(spec)
      }
    }
  }

  // Si quedan 2 o más cortes sueltos con distinto nombre, también se agrupan de 2 en 2
  // para que jamás queden listados de 1 en 1 (solo puede quedar 1 suelto si el total es impar).
  const leftoverSprints = singletonSpecs.flatMap((spec) => spec.sprints)
  const coalescedTailSpecs = []
  for (let i = 0; i < leftoverSprints.length; i += 2) {
    const chunk = leftoverSprints.slice(i, i + 2)
    coalescedTailSpecs.push(resolveBlockDescriptor(chunk, pairedSpecs.length + i))
  }

  return [...pairedSpecs, ...coalescedTailSpecs]
}

/**
 * Agrupa visualmente los Sprints en secciones estrictas de 2 en 2 sin mutar el arreglo original.
 *
 * - Si se provee `options.manualBlocks` (`string[][]`), respeta exactamente las parejas de 2
 *   definidas por el usuario mediante Drag & Drop (auto-agrupando de 2 en 2 cualquier sprint
 *   recién subido que aún no esté registrado en `manualBlocks`).
 * - Si hay `sortIndex` numérico (y `options.ignoreSortIndex !== true`) o
 *   `options.preserveManualOrder === true`, agrupa estrictamente de 2 en 2 (`slice(i, i + 2)`)
 *   respetando el orden manual sin desarmar nunca los pares en tarjetas de 1 en 1.
 * - En carga automática inicial, empareja 1 a 1 (`Exportación Resumida (ClickUp)` arriba y
 *   `Exportación Completa (ClickUp)` abajo) por título limpio normalizado.
 *
 * @param {Array<Object>} [sprintsList=[]]
 * @param {Object} [options={}]
 * @param {Function} [options.resolveAudit] - Callback opcional `(sprint) => audit`
 * @param {Array<Array<string>>|null} [options.manualBlocks=null] - Bloques explícitos de IDs (2 en 2)
 * @param {boolean} [options.ignoreSortIndex=false] - Si true, ignora `sortIndex` heredado y usa auto-paridad 2 en 2
 * @param {boolean} [options.preserveManualOrder=false] - Si true, particiona de 2 en 2 respetando el orden exacto de entrada
 * @returns {Array<{
 *   groupKey: string,
 *   baseGroupKey: string,
 *   isParityGroup: boolean,
 *   pairNumber: number,
 *   totalPairsInSprint: number,
 *   baseTitle: string,
 *   headerTitleUpper: string,
 *   cutsCount: number,
 *   headerSuffixText: string,
 *   sprints: Array<Object>
 * }>}
 */
export function groupSprintsByParity(sprintsList = [], options = {}) {
  if (!Array.isArray(sprintsList) || sprintsList.length === 0) return []
  const resolveAudit =
    typeof options?.resolveAudit === 'function' ? options.resolveAudit : null
  const preserveManualOrder = options?.preserveManualOrder === true
  const ignoreSortIndex = options?.ignoreSortIndex === true
  const manualBlocks =
    Array.isArray(options?.manualBlocks) && options.manualBlocks.length > 0
      ? options.manualBlocks
      : null

  const validIndexed = []
  sprintsList.forEach((sprint, originalIndex) => {
    if (!sprint || typeof sprint !== 'object') return
    validIndexed.push({ sprint, originalIndex })
  })
  if (validIndexed.length === 0) return []

  const rawGroupSpecs = []

  if (manualBlocks) {
    const byId = new Map()
    for (const { sprint } of validIndexed) {
      if (sprint.id) {
        byId.set(String(sprint.id), sprint)
      }
    }

    const referencedIds = new Set()
    for (const block of manualBlocks) {
      if (!Array.isArray(block)) continue
      for (const rawId of block) {
        if (rawId) referencedIds.add(String(rawId))
      }
    }

    // Sprints nuevos aún no incluidos en manualBlocks se auto-emparejan 2 en 2 arriba
    const unreferencedEntries = validIndexed.filter(
      ({ sprint }) => !sprint.id || !referencedIds.has(String(sprint.id))
    )
    if (unreferencedEntries.length > 0) {
      rawGroupSpecs.push(...buildAutoPairedSpecs(unreferencedEntries, resolveAudit))
    }

    const emittedIds = new Set(
      rawGroupSpecs.flatMap((spec) => spec.sprints.map((s) => String(s.id)))
    )

    manualBlocks.forEach((blockIds, blkIdx) => {
      if (!Array.isArray(blockIds)) return
      const resolvedSprints = []
      for (const rawId of blockIds) {
        const sid = String(rawId || '')
        if (!sid || emittedIds.has(sid)) continue
        const found = byId.get(sid)
        if (found) {
          emittedIds.add(sid)
          resolvedSprints.push(found)
        }
      }
      for (let i = 0; i < resolvedSprints.length; i += 2) {
        const chunk = resolvedSprints.slice(i, i + 2)
        rawGroupSpecs.push(resolveBlockDescriptor(chunk, blkIdx + i))
      }
    })
  } else {
    const manualEntries = preserveManualOrder
      ? validIndexed
      : ignoreSortIndex
        ? []
        : validIndexed
            .filter(({ sprint }) => hasValidSortIndex(sprint))
            .sort((a, b) => {
              const diff = a.sprint.sortIndex - b.sprint.sortIndex
              return diff !== 0 ? diff : a.originalIndex - b.originalIndex
            })

    const autoEntries = preserveManualOrder
      ? []
      : ignoreSortIndex
        ? validIndexed
        : validIndexed.filter(({ sprint }) => !hasValidSortIndex(sprint))

    // 1) Orden manual explícito: partición estricta de 2 en 2 (jamás desarma en 1 en 1)
    for (let i = 0; i < manualEntries.length; i += 2) {
      const chunk = manualEntries.slice(i, i + 2).map((entry) => entry.sprint)
      rawGroupSpecs.push(resolveBlockDescriptor(chunk, i))
    }

    // 2) Carga automática sin orden manual: emparejamiento 1 a 1 Resumida -> Completa (2 en 2)
    if (autoEntries.length > 0) {
      rawGroupSpecs.push(...buildAutoPairedSpecs(autoEntries, resolveAudit))
    }
  }

  // 3) Numeración consistente de PAR 1, PAR 2, ... para bloques de 2 cortes del mismo sprint
  const totalPairsByKey = new Map()
  for (const spec of rawGroupSpecs) {
    if (spec.sprints.length >= 2) {
      totalPairsByKey.set(
        spec.baseGroupKey,
        (totalPairsByKey.get(spec.baseGroupKey) || 0) + 1
      )
    }
  }

  const pairIndexByKey = new Map()
  const blockIndexByKey = new Map()

  return rawGroupSpecs.map((spec) => {
    const key = spec.baseGroupKey
    const blockSeq = (blockIndexByKey.get(key) || 0) + 1
    blockIndexByKey.set(key, blockSeq)

    const isParityGroup = spec.sprints.length >= 2
    const totalPairsInSprint = totalPairsByKey.get(key) || 0
    let pairNumber = 0
    if (isParityGroup) {
      pairNumber = (pairIndexByKey.get(key) || 0) + 1
      pairIndexByKey.set(key, pairNumber)
    }

    const headerTitleUpper = String(spec.baseTitle || 'SPRINT').toUpperCase()
    const headerSuffixText = isParityGroup
      ? totalPairsInSprint > 1
        ? `${headerTitleUpper} (2 CORTES · PAR ${pairNumber})`
        : `${headerTitleUpper} (${spec.sprints.length} CORTES)`
      : `${headerTitleUpper} (1 CORTE)`

    return {
      groupKey: `${key}::blk-${blockSeq}`,
      baseGroupKey: key,
      isParityGroup,
      pairNumber,
      totalPairsInSprint,
      baseTitle: spec.baseTitle,
      headerTitleUpper,
      cutsCount: spec.sprints.length,
      headerSuffixText,
      sprints: [...spec.sprints]
    }
  })
}
