/**
 * Helper Puro: Formateador y Sanitizador de Títulos de Sprint y Metadatos CSV
 * Capa: Application / Utils
 *
 * Funcionalidad:
 *   1. Limpieza de sufijos redundantes de modo de exportación CSV ('— SOLO COLUMNAS VISIBLES', '- TODAS LAS COLUMNAS').
 *   2. Limpieza de rangos de fechas duplicados en paréntesis cuando la vista ya renderiza el badge oficial de fechas.
 *   3. Resolución segura universal del badge de esquema CSV (Todas las Columnas vs Solo Columnas Visibles).
 *   4. Agrupación de paridad estrictamente entre cargas que pertenezcan al MISMO Sprint (jamás uniendo sprints sueltos de distinto número).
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
  COMPLETE_EXPORT: 'CSV Completo',
})

const SPANISH_MONTHS =
  '(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic|jan|apr|aug|dec)'

const DATE_RANGE_PAREN_PATTERN =
  '\\(\\s*\\d{1,2}(?:\\s+' +
  SPANISH_MONTHS +
  '[a-z]*|[\\/.-]\\d{1,2}(?:[\\/.-]\\d{2,4})?)\\s*[-–—~ al]+\\s*\\d{1,2}(?:\\s+' +
  SPANISH_MONTHS +
  '[a-z]*|[\\/.-]\\d{1,2})?(?:[\\/.-]\\d{2,4})?\\s*\\)'

export const DATE_RANGE_PAREN_REGEX = new RegExp(DATE_RANGE_PAREN_PATTERN, 'i')

export function stripCsvExportModeSuffix(rawTitle) {
  if (!rawTitle) return ''
  return String(rawTitle)
    .replace(CSV_MODE_SUFFIX_REGEX, '')
    .replace(TRAILING_IDENTIFIER_BRACKET_REGEX, '')
    .replace(TRAILING_NUMERIC_DISAMBIGUATOR_REGEX, '')
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .trim()
}
l
export function stripDateRangeParentheses(rawTitle) {
  if (!rawTitle) return ''
  return String(rawTitle)
    .replace(new RegExp(DATE_RANGE_PAREN_PATTERN, 'gi'), '')
    .replace(TRAILING_IDENTIFIER_BRACKET_REGEX, '')
    .replace(TRAILING_NUMERIC_DISAMBIGUATOR_REGEX, '')
    .replace(/\s*([—–\-_])\s*([—–\-_])\s*/g, ' $1 ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .trim()
}

export function formatCleanSprintTitle(rawTitle, hasDateRangeBadge = true) {
  if (!rawTitle) return ''
  let clean = String(rawTitle).trim()

  clean = clean
    .replace(CSV_MODE_SUFFIX_REGEX, '')
    .replace(TRAILING_IDENTIFIER_BRACKET_REGEX, '')
    .replace(TRAILING_NUMERIC_DISAMBIGUATOR_REGEX, '')
    .trim()

  if (hasDateRangeBadge) {
    clean = clean.replace(new RegExp(DATE_RANGE_PAREN_PATTERN, 'gi'), '').trim()
  }

  clean = clean
    .replace(TRAILING_IDENTIFIER_BRACKET_REGEX, '')
    .replace(TRAILING_NUMERIC_DISAMBIGUATOR_REGEX, '')
    .trim()

  clean = clean
    .replace(/\s*([—–\-_])\s*([—–\-_])\s*/g, ' $1 ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s—–\-_:|·•]+|[\s—–\-_:|·•]+$/g, '')
    .trim()

  return clean
}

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

  const afterDashMatch = source.match(/\bsprint\s*#?\d*\s*[—–-]+\s*([^(—–\-\[\]]+)/i)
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

  if (key0 === key1) {
    return {
      baseGroupKey: key0,
      baseTitle: title0,
      sprints: [first, second]
    }
  }

  return {
    baseGroupKey: `${key0}||${key1}`,
    baseTitle: title0,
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

  // Sprints distintos con un solo archivo jamás se unen en bloque paridad
  return [...pairedSpecs, ...singletonSpecs]
}

function appendSameSprintSortedEntries(manualEntries, targetSpecs) {
  let idx = 0
  while (idx < manualEntries.length) {
    const firstSprint = manualEntries[idx].sprint
    const nextEntry = manualEntries[idx + 1]
    if (
      nextEntry &&
      buildSprintParityGroupKey(firstSprint) === buildSprintParityGroupKey(nextEntry.sprint)
    ) {
      targetSpecs.push(resolveBlockDescriptor([firstSprint, nextEntry.sprint], idx))
      idx += 2
    } else {
      targetSpecs.push(resolveBlockDescriptor([firstSprint], idx))
      idx += 1
    }
  }
}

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

    if (manualEntries.length > 0) {
      appendSameSprintSortedEntries(manualEntries, rawGroupSpecs)
    }

    if (autoEntries.length > 0) {
      rawGroupSpecs.push(...buildAutoPairedSpecs(autoEntries, resolveAudit))
    }
  }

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
