/**
 * ============================================================================
 * Calculadora de Aplicación / Dominio: BugQualityDeepIndicatorsCalculator.js
 * Capa: Application / Metrics
 * Descripción:
 *   Motor determinista para los 3 Indicadores Ejecutivos de Análisis Profundo
 *   de Resolución y Calidad de Bugs integrados en:
 *     `SECCIÓN 2 · CALIDAD, INCIDENCIAS Y BALANCE DE CONSTRUCCIÓN`
 *
 *   Indicadores calculados:
 *     1. `indicator1`: Bugs Resueltos por Corrección e Intervención del Equipo
 *     2. `indicator2`: Tiempo de Resolución vs. Complejidad del Bug Reportado
 *     3. `indicator3`: Bugs Reiterativos y Bloqueos de Salida a Producción
 *
 *   Garantías de Gobernanza:
 *     - Cero alteración de Paridad Matemática, Horas-Hombre o KPIs 01–07.
 *     - Exclusión total de `'Due Date'` en cualquier cómputo cronológico.
 *     - Cero falsos `0 días` o `0%` cuando las columnas QA no existen o están
 *       vacías en ClickUp (`NAD · Sin campo en ClickUp` / `NAD · Faltan fechas QA en ClickUp`).
 *     - Exposición en vivo de los datos piloto que SÍ vienen homologados hoy
 *       (conteo real Resueltos/Reportados, distribución real de Complejidad
 *       Alta/Media/Baja, tiempos Dev e Historias de Usuario asociadas).
 * ============================================================================
 */

import { meanBy, round } from 'lodash-es'
import {
  QUALITY_ORIGIN_FIELD_STATUS,
  buildCsvExportProfile,
  buildQualityKpiFieldsAudit,
  extractBugQualityRawCell,
  isOfficialSprintBugRow,
  parseFixIdValue,
  parseInterventionCountValue,
  parseQaDateValue,
  parseRecurringBugValue,
  parseReleaseBlockerValue,
  resolveBugQualityHeaderMap,
  resolveEffectiveCsvHeaders,
} from '../../domain/schema/bugQualityFieldsDictionary.js'
import { resolveOfficialStatusProgress } from '../../domain/schema/clickupSchemaConstants.js'
import { resolveClickUpStatusDescriptor } from '../../domain/schema/clickupStatusVocabulary.js'
import {
  calculateConstructionDays,
  resolveExplicitDevEndDate,
  resolveExplicitStartDate,
} from '../../domain/schema/dateResolutionPolicy.js'
import { normalizeTaskId } from '../../domain/schema/taskHierarchy.js'

const MS_PER_DAY = 86_400_000

/**
 * Niveles de complejidad ejecutivos mostrados en el desglose del Indicador 2.
 */
export const BUG_COMPLEXITY_TIERS = Object.freeze([
  'Alta',
  'Media',
  'Baja',
  'Sin estimar',
])

/**
 * Etiquetas canónicas de gobernanza para distinguir:
 *   - `ORIGIN_FIELD_MISSING_LABEL`: Columna inexistente en el tablero/CSV de ClickUp.
 *   - `EXISTING_FIELD_UNASSIGNED_LABEL`: Columna existente en ClickUp pero dejada vacía (`NAD`).
 */
export const ORIGIN_FIELD_MISSING_LABEL = 'Falta campo en origen'
export const EXISTING_FIELD_UNASSIGNED_LABEL = 'NAD'

/**
 * Normaliza el campo `Complejidad (drop down)` / `Complejidad` hacia los niveles
 * ejecutivos (`Alta`, `Media`, `Baja`, `Sin estimar`).
 *
 * @param {Object} row
 * @returns {'Alta'|'Media'|'Baja'|'Sin estimar'}
 */
function resolveBugComplexityTier(row) {
  if (!row || typeof row !== 'object') return 'Sin estimar'
  const raw =
    row['Complejidad (drop down)'] ??
    row['Complejidad'] ??
    row.complejidad ??
    row.complexity ??
    ''
  const norm = String(raw ?? '')
    .replace(/[\[\]"]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()

  if (!norm || norm === '-' || norm === 'null' || norm === 'none' || norm === 'n/a') {
    return 'Sin estimar'
  }
  if (norm.includes('crit') || norm.includes('alta') || norm === 'high' || norm === 'urgent') {
    return 'Alta'
  }
  if (norm.includes('med') || norm === 'normal' || norm === 'medium') {
    return 'Media'
  }
  if (norm.includes('baj') || norm === 'low') {
    return 'Baja'
  }
  return 'Sin estimar'
}

/**
 * Extrae un prefijo modular limpio desde `Task Name` cuando el Bug no tiene `Parent ID`.
 *
 * @param {string} taskName
 * @returns {string}
 */
function inferModuleFromBugTitle(taskName) {
  const clean = String(taskName ?? '').trim()
  if (!clean) return 'General'
  const stripped = clean
    .replace(/^\[?(?:bug|error|fix|hotfix|incidencia)\]?\s*[-–—:]\s*/i, '')
    .trim()
  const target = stripped || clean
  const dashSplit = target.split(/\s+[-–—]\s+/)
  if (dashSplit.length > 1 && dashSplit[0].trim().length >= 2 && dashSplit[0].trim().length <= 45) {
    return dashSplit[0].trim()
  }
  const colonIdx = target.indexOf(':')
  if (colonIdx >= 2 && colonIdx <= 45) {
    return target.slice(0, colonIdx).trim()
  }
  return 'General'
}

/**
 * Formatea una fecha válida a `DD/MM/YYYY` en UTC/local estable para tablas de auditoría.
 *
 * @param {Date|null} dateObj
 * @returns {string|null}
 */
function formatAuditShortDate(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return null
  const dd = String(dateObj.getDate()).padStart(2, '0')
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0')
  const yyyy = dateObj.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

/**
 * Calcula la mediana redondeada a 2 decimales.
 *
 * @param {Array<number>} values
 * @returns {number|null}
 */
function computeMedianOrNull(values) {
  if (!Array.isArray(values) || values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 0) {
    return round((sorted[mid - 1] + sorted[mid]) / 2, 2)
  }
  return round(sorted[mid], 2)
}

/**
 * Calcula de forma íntegra y determinista los 3 Indicadores Ejecutivos de Bugs/Calidad
 * para la `SECCIÓN 2 · CALIDAD, INCIDENCIAS Y BALANCE DE CONSTRUCCIÓN`, junto con el
 * perfil de exportación CSV y la auditoría de campos de origen.
 *
 * @param {Array<Object>} [rows=[]] - Filas activas del Sprint
 * @param {Object} [options={}] - `{ allSprintRows, rawHeaders, ingestionAudit, exportFormat }`
 * @returns {Object} Paquete completo `bugQualityIndicators`
 */
export function calculateDeepBugQualityIndicators(rows = [], options = {}) {
  const safeRows = (Array.isArray(rows) ? rows : []).filter(
    (r) => r && typeof r === 'object'
  )
  const lookupUniverse =
    Array.isArray(options?.allSprintRows) && options.allSprintRows.length > 0
      ? options.allSprintRows.filter((r) => r && typeof r === 'object')
      : safeRows

  const explicitHeaders =
    (Array.isArray(options?.rawHeaders) && options.rawHeaders.length > 0
      ? options.rawHeaders
      : null) ||
    (Array.isArray(options?.ingestionAudit?.detectedHeaders) &&
    options.ingestionAudit.detectedHeaders.length > 0
      ? options.ingestionAudit.detectedHeaders
      : null) ||
    (Array.isArray(safeRows.__csvRawHeaders) && safeRows.__csvRawHeaders.length > 0
      ? safeRows.__csvRawHeaders
      : [])

  const effectiveHeaders = resolveEffectiveCsvHeaders(explicitHeaders, lookupUniverse)
  const headerMap = resolveBugQualityHeaderMap(effectiveHeaders)

  const csvExportProfile =
    options?.ingestionAudit?.csvExportProfile ||
    buildCsvExportProfile(effectiveHeaders, {
      rows: lookupUniverse,
      fallbackColumnCount: Number(options?.ingestionAudit?.rawColumnCount || 0),
      explicitExportType:
        options?.ingestionAudit?.exportType || options?.exportFormat || '',
    })

  const qualityKpiFieldsAudit = buildQualityKpiFieldsAudit(safeRows, effectiveHeaders)
  const fieldsByKey = qualityKpiFieldsAudit.fieldsByKey

  // Detectar existencia física en el CSV de las 6 columnas nuevas y de las columnas piloto base
  const lowerHeadersSet = new Set(effectiveHeaders.map((h) => h.toLowerCase()))
  const hasComplexityColumnInCsv = effectiveHeaders.some((h) =>
    /complejidad|complexity/i.test(h)
  )
  const hasDevStartColumnInCsv =
    lowerHeadersSet.has('start date') ||
    lowerHeadersSet.has('start date text') ||
    effectiveHeaders.some((h) => /^fecha\s*(?:de\s*)?inicio$/i.test(h))
  const hasDevEndColumnInCsv = effectiveHeaders.some((h) =>
    /fecha\s*de\s*fin\s*\(?des\)?|fin\s*des/i.test(h)
  )
  const hasDevDatesColumnsInCsv = hasDevStartColumnInCsv && hasDevEndColumnInCsv

  const isFixColumnInCsv =
    fieldsByKey.fixId.status !== QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP
  const isInterventionColumnInCsv =
    fieldsByKey.interventionCount.status !==
    QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP
  const isQaStartColumnInCsv =
    fieldsByKey.qaStartDate.status !== QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP
  const isQaCloseColumnInCsv =
    fieldsByKey.qaCloseDate.status !== QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP
  const areBothQaDateColumnsInCsv = isQaStartColumnInCsv && isQaCloseColumnInCsv
  const isRecurringColumnInCsv =
    fieldsByKey.isRecurringBug.status !==
    QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP
  const isBlockerColumnInCsv =
    fieldsByKey.releaseBlockerType.status !==
    QUALITY_ORIGIN_FIELD_STATUS.MISSING_IN_CLICKUP

  // Índice O(1) por Task ID sobre todo el Sprint para resolver Historia de Usuario / Padre
  const taskByIdMap = new Map()
  for (const r of lookupUniverse) {
    const tid = normalizeTaskId(r['Task ID'] ?? r.taskId ?? r.id)
    if (tid) taskByIdMap.set(tid.toLowerCase(), r)
  }

  const bugRows = safeRows.filter(isOfficialSprintBugRow)
  const totalBugs = bugRows.length

  let resolvedBugsCount = 0
  let strictlyApprovedBugsCount = 0
  let openBugsCount = 0

  // Acumuladores Indicador 1
  const fixGroupsMap = new Map()
  let bugsWithFixCount = 0
  let resolvedBugsWithFixCount = 0
  const interventionBuckets = {
    '1ra': 0,
    '2da': 0,
    '3ra+': 0,
    '0': 0,
  }
  let bugsWithInterventionCount = 0

  // Acumuladores Indicador 2
  const complexityStatsMap = new Map(
    BUG_COMPLEXITY_TIERS.map((tier) => [
      tier,
      {
        level: tier,
        count: 0,
        resolvedCount: 0,
        devDaysSamples: [],
        endToEndDaysSamples: [],
        qaCycleDaysSamples: [],
      },
    ])
  )
  const allDevBuildDaysSamples = []
  const allEndToEndDaysSamples = []
  const allQaCycleDaysSamples = []

  // Acumuladores Indicador 3
  let bugsWithRecurringFieldCount = 0
  let recurringBugsCount = 0
  let nonRecurringBugsCount = 0
  const storyRecurringMap = new Map()
  let bugsLinkedToStoryCount = 0
  const distinctStoryKeys = new Set()

  let bugsWithBlockerFieldCount = 0
  let totalBlockersCount = 0
  const blockerCategoryCounts = {
    funcionalidad: 0,
    flujo: 0,
    regla_negocio: 0,
    no_bloqueante: 0,
  }

  const bugAuditRows = []

  for (const bugRow of bugRows) {
    const rawId = String(bugRow['Task ID'] ?? bugRow.taskId ?? bugRow.id ?? '')
      .replace(/^#+/, '')
      .trim()
    const taskName = String(
      bugRow['Task Name'] ?? bugRow.taskName ?? 'Bug sin título'
    ).trim()
    const statusDesc = resolveClickUpStatusDescriptor(bugRow['Status'] ?? bugRow.status)
    const progressPct = resolveOfficialStatusProgress(bugRow['Status'] ?? bugRow.status)

    // Paridad exacta con KPI 07: resuelto = Aprobado / Listo para QA / En QA
    const isResolved = Boolean(
      statusDesc.isDeliveredToProduction || statusDesc.isQaStage
    )
    const isStrictlyApproved = Boolean(statusDesc.isDeliveredToProduction)
    const hasExitedDev = Boolean(
      statusDesc.hasExitedDevelopment ||
        statusDesc.isQaStage ||
        statusDesc.isDeliveredToProduction
    )

    if (isResolved) {
      resolvedBugsCount += 1
    } else {
      openBugsCount += 1
    }
    if (isStrictlyApproved) {
      strictlyApprovedBugsCount += 1
    }

    const primaryAssignee =
      String(bugRow.primaryAssignee || bugRow['Assignee'] || '').trim() ||
      'Sin responsable'

    // Resolución de Historia de Usuario / Tarea Padre asociada
    const rawParentId = normalizeTaskId(bugRow['Parent ID'] ?? bugRow.parentId)
    const parentRow = rawParentId
      ? taskByIdMap.get(rawParentId.toLowerCase()) || null
      : null
    const parentName = String(
      parentRow?.['Task Name'] ??
        parentRow?.taskName ??
        bugRow['Parent Name'] ??
        bugRow.parentName ??
        ''
    ).trim()
    const moduleName =
      String(bugRow.moduleName || '').trim() || inferModuleFromBugTitle(taskName)

    const hasParentStory = Boolean(rawParentId || parentName)
    if (hasParentStory) {
      bugsLinkedToStoryCount += 1
    }
    const storyKey = hasParentStory
      ? (rawParentId || parentName).toLowerCase()
      : `mod:${moduleName.toLowerCase()}`
    const storyDisplayName = hasParentStory
      ? parentName || `Historia #${rawParentId}`
      : `Módulo: ${moduleName}`
    const storyUrl = rawParentId ? `https://app.clickup.com/t/${rawParentId}` : null
    distinctStoryKeys.add(storyKey)

    // Complejidad y tiempos de desarrollo (datos piloto)
    const complexityTier = resolveBugComplexityTier(bugRow)
    const complexityBucket =
      complexityStatsMap.get(complexityTier) || complexityStatsMap.get('Sin estimar')
    complexityBucket.count += 1
    if (isResolved) {
      complexityBucket.resolvedCount += 1
    }

    const devStartDate = resolveExplicitStartDate(bugRow)
    const devEndDate = resolveExplicitDevEndDate(bugRow)
    const rawDevBuildDays = calculateConstructionDays(bugRow)
    const devBuildDays =
      typeof rawDevBuildDays === 'number' && Number.isFinite(rawDevBuildDays) && rawDevBuildDays >= 0
        ? round(rawDevBuildDays, 2)
        : null

    if (devBuildDays !== null) {
      allDevBuildDaysSamples.push(devBuildDays)
      complexityBucket.devDaysSamples.push(devBuildDays)
    }

    // Extracción de los 6 campos nuevos de Calidad/QA
    const parsedFix = parseFixIdValue(
      extractBugQualityRawCell(bugRow, 'fixId', headerMap)
    )
    const parsedIntervention = parseInterventionCountValue(
      extractBugQualityRawCell(bugRow, 'interventionCount', headerMap)
    )
    const parsedQaStart = parseQaDateValue(
      extractBugQualityRawCell(bugRow, 'qaStartDate', headerMap)
    )
    const parsedQaClose = parseQaDateValue(
      extractBugQualityRawCell(bugRow, 'qaCloseDate', headerMap)
    )
    const parsedRecurring = parseRecurringBugValue(
      extractBugQualityRawCell(bugRow, 'isRecurringBug', headerMap)
    )
    const parsedBlocker = parseReleaseBlockerValue(
      extractBugQualityRawCell(bugRow, 'releaseBlockerType', headerMap)
    )

    // Indicador 1: Fix ID + N° Intervención
    if (parsedFix) {
      bugsWithFixCount += 1
      if (isResolved) {
        resolvedBugsWithFixCount += 1
      }
      if (!fixGroupsMap.has(parsedFix.normalizedKey)) {
        fixGroupsMap.set(parsedFix.normalizedKey, {
          fixId: parsedFix.id,
          totalBugs: 0,
          resolvedBugs: 0,
          bugIds: [],
        })
      }
      const fixEntry = fixGroupsMap.get(parsedFix.normalizedKey)
      fixEntry.totalBugs += 1
      if (isResolved) fixEntry.resolvedBugs += 1
      if (rawId) fixEntry.bugIds.push(rawId)
    }

    if (parsedIntervention) {
      bugsWithInterventionCount += 1
      const bKey = parsedIntervention.bucket
      interventionBuckets[bKey] = (interventionBuckets[bKey] || 0) + 1
    }

    // Indicador 2: Tiempo punta a punta (Dev + QA -> Cierre QA) y ciclo QA puro
    let endToEndDays = null
    let qaCycleDays = null

    if (parsedQaStart && parsedQaClose && parsedQaClose.getTime() >= parsedQaStart.getTime()) {
      qaCycleDays = round(
        (parsedQaClose.getTime() - parsedQaStart.getTime()) / MS_PER_DAY,
        2
      )
      allQaCycleDaysSamples.push(qaCycleDays)
      complexityBucket.qaCycleDaysSamples.push(qaCycleDays)
    }

    const earliestStart =
      devStartDate && parsedQaStart
        ? devStartDate.getTime() <= parsedQaStart.getTime()
          ? devStartDate
          : parsedQaStart
        : devStartDate || parsedQaStart || null

    if (earliestStart && parsedQaClose && parsedQaClose.getTime() >= earliestStart.getTime()) {
      endToEndDays = round(
        (parsedQaClose.getTime() - earliestStart.getTime()) / MS_PER_DAY,
        2
      )
      allEndToEndDaysSamples.push(endToEndDays)
      complexityBucket.endToEndDaysSamples.push(endToEndDays)
    }

    // Indicador 3: ¿Bug repetitivo? + Impacto de bloqueo para salida
    if (!storyRecurringMap.has(storyKey)) {
      storyRecurringMap.set(storyKey, {
        storyKey,
        storyId: rawParentId || null,
        storyName: storyDisplayName,
        storyUrl,
        isExplicitStory: hasParentStory,
        totalBugsInStory: 0,
        recurringCount: 0,
        blockerCount: 0,
      })
    }
    const storyEntry = storyRecurringMap.get(storyKey)
    storyEntry.totalBugsInStory += 1

    if (parsedRecurring) {
      bugsWithRecurringFieldCount += 1
      if (parsedRecurring.isRecurring) {
        recurringBugsCount += 1
        storyEntry.recurringCount += 1
      } else {
        nonRecurringBugsCount += 1
      }
    }

    if (parsedBlocker) {
      bugsWithBlockerFieldCount += 1
      blockerCategoryCounts[parsedBlocker.categoryKey] =
        (blockerCategoryCounts[parsedBlocker.categoryKey] || 0) + 1
      if (parsedBlocker.isBlocker) {
        totalBlockersCount += 1
        storyEntry.blockerCount += 1
      }
    }

    bugAuditRows.push({
      taskId: rawId || '—',
      taskName,
      clickupUrl:
        bugRow.clickupUrl || (rawId ? `https://app.clickup.com/t/${rawId}` : null),
      statusKey: statusDesc.stageKey,
      statusLabel: statusDesc.displayLabel,
      progressPct,
      isResolved,
      isStrictlyApproved,
      hasExitedDev,
      primaryAssignee,
      complexity: complexityTier,
      hasExplicitComplexity: complexityTier !== 'Sin estimar',
      complexityFallbackLabel: hasComplexityColumnInCsv
        ? EXISTING_FIELD_UNASSIGNED_LABEL
        : ORIGIN_FIELD_MISSING_LABEL,
      devStartDateFormatted: formatAuditShortDate(devStartDate),
      devEndDateFormatted: formatAuditShortDate(devEndDate),
      devBuildDays,
      devCycleFallbackLabel: !hasDevDatesColumnsInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : !hasExitedDev
          ? 'En curso'
          : EXISTING_FIELD_UNASSIGNED_LABEL,
      storyId: rawParentId || null,
      storyName: storyDisplayName,
      storyUrl,
      hasParentStory,
      // 6 Campos de Calidad/QA (distingue columna inexistente «Falta campo en origen» vs celda vacía «NAD» / «En curso»)
      fixId: parsedFix ? parsedFix.id : null,
      isFixOriginMissing: !isFixColumnInCsv,
      fixFallbackLabel: !isFixColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : !hasExitedDev
          ? 'En curso'
          : EXISTING_FIELD_UNASSIGNED_LABEL,
      interventionLabel: parsedIntervention ? parsedIntervention.label : null,
      interventionBucket: parsedIntervention ? parsedIntervention.bucket : null,
      isInterventionRework: parsedIntervention ? parsedIntervention.isRework : null,
      isInterventionOriginMissing: !isInterventionColumnInCsv,
      interventionFallbackLabel: !isInterventionColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : EXISTING_FIELD_UNASSIGNED_LABEL,
      qaStartDateFormatted: formatAuditShortDate(parsedQaStart),
      qaCloseDateFormatted: formatAuditShortDate(parsedQaClose),
      qaCycleDays,
      endToEndDays,
      isQaDatesOriginMissing: !areBothQaDateColumnsInCsv,
      qaStartFallbackLabel: !isQaStartColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : !isResolved
          ? 'En curso'
          : EXISTING_FIELD_UNASSIGNED_LABEL,
      qaCloseFallbackLabel: !isQaCloseColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : !isStrictlyApproved
          ? 'En curso'
          : EXISTING_FIELD_UNASSIGNED_LABEL,
      qaTotalFallbackLabel: !areBothQaDateColumnsInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : !isStrictlyApproved
          ? 'En curso'
          : EXISTING_FIELD_UNASSIGNED_LABEL,
      isRecurring: parsedRecurring ? parsedRecurring.isRecurring : null,
      isRecurringLabel: parsedRecurring ? parsedRecurring.label : null,
      isRecurringOriginMissing: !isRecurringColumnInCsv,
      recurringFallbackLabel: !isRecurringColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : EXISTING_FIELD_UNASSIGNED_LABEL,
      releaseBlockerLabel: parsedBlocker ? parsedBlocker.label : null,
      releaseBlockerCategory: parsedBlocker ? parsedBlocker.categoryKey : null,
      isReleaseBlocker: parsedBlocker ? parsedBlocker.isBlocker : null,
      isBlockerOriginMissing: !isBlockerColumnInCsv,
      blockerFallbackLabel: !isBlockerColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : EXISTING_FIELD_UNASSIGNED_LABEL,
    })
  }

  // ==========================================================================
  // CONSTRUCCIÓN DEL INDICADOR 1
  // ==========================================================================
  const fixAudit = fieldsByKey.fixId
  const interventionAudit = fieldsByKey.interventionCount
  const ind1Fields = [fixAudit, interventionAudit]
  const ind1MissingFields = ind1Fields
    .filter((f) => f.status !== QUALITY_ORIGIN_FIELD_STATUS.READY)
    .map((f) => f.recommendedClickUpName)
  const isInd1Active = ind1MissingFields.length === 0

  const effectivenessPercent =
    totalBugs > 0 ? round((resolvedBugsCount / totalBugs) * 100, 1) : 0

  const uniqueFixesCount = fixGroupsMap.size
  const hasFixData =
    fixAudit.status === QUALITY_ORIGIN_FIELD_STATUS.READY && uniqueFixesCount > 0
  const avgBugsResolvedPerFix = hasFixData
    ? round(resolvedBugsWithFixCount / uniqueFixesCount, 2)
    : null
  const avgBugsLinkedPerFix = hasFixData
    ? round(bugsWithFixCount / uniqueFixesCount, 2)
    : null
  const multiBugFixesCount = hasFixData
    ? Array.from(fixGroupsMap.values()).filter((g) => g.totalBugs >= 2).length
    : 0

  const activeInterventionsTotal =
    interventionBuckets['1ra'] +
    interventionBuckets['2da'] +
    interventionBuckets['3ra+']
  const hasInterventionData =
    interventionAudit.status === QUALITY_ORIGIN_FIELD_STATUS.READY &&
    bugsWithInterventionCount > 0
  const reworkInterventionsCount =
    interventionBuckets['2da'] + interventionBuckets['3ra+']
  const firstInterventionPercent =
    hasInterventionData && activeInterventionsTotal > 0
      ? round((interventionBuckets['1ra'] / activeInterventionsTotal) * 100, 1)
      : null
  const reworkInterventionPercent =
    hasInterventionData && activeInterventionsTotal > 0
      ? round((reworkInterventionsCount / activeInterventionsTotal) * 100, 1)
      : null

  const indicator1 = {
    id: 'bug_kpi_1',
    title: 'Efectividad de Corrección y Ciclos QA',
    whatItMeasures:
      'La proporción de incidencias saneadas sobre el total detectado en el Sprint, cuántas fallas quedan cubiertas por cada entrega correctiva (ID de Corrección) y cuántas aprueban en 1ra validación frente a ciclos adicionales (2da o 3ra+).',
    directiveReading:
      'Permite evaluar la precisión técnica de los ajustes enviados a QA: un ratio alto en 1ra validación reduce devoluciones y acelera la estabilización del ciclo.',
    businessQuestion:
      'Evalúa la tasa real de defectos cerrados, la cobertura lograda por cada fix entregado y el nivel de aprobación en primera revisión de QA sin retrabajos.',
    formulaText:
      'Efectividad = (Resueltos / Reportados) × 100 · Densidad por Fix = Defectos Cerrados / IDs de Corrección Únicos · Precisión QA = Validados en 1ra vs. Ciclos 2da / 3ra+',
    status: isInd1Active ? 'ACTIVO' : 'PENDIENTE DATO ORIGEN',
    isFullyActive: isInd1Active,
    totalBugs,
    resolvedBugsCount,
    strictlyApprovedBugsCount,
    openBugsCount,
    effectivenessPercent,
    liveResolutionSummary: `${resolvedBugsCount} / ${totalBugs}`,
    hasFixData,
    isFixColumnInCsv,
    uniqueFixesCount: hasFixData ? uniqueFixesCount : null,
    avgBugsResolvedPerFix,
    avgBugsLinkedPerFix,
    multiBugFixesCount: hasFixData ? multiBugFixesCount : null,
    fixRatioDisplay: hasFixData
      ? `${avgBugsResolvedPerFix} bugs / fix`
      : !isFixColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : EXISTING_FIELD_UNASSIGNED_LABEL,
    fixGroups: Array.from(fixGroupsMap.values()).sort(
      (a, b) => b.resolvedBugs - a.resolvedBugs || b.totalBugs - a.totalBugs
    ),
    hasInterventionData,
    isInterventionColumnInCsv,
    bugsWithInterventionCount,
    interventionBreakdown: {
      first: hasInterventionData ? interventionBuckets['1ra'] : null,
      second: hasInterventionData ? interventionBuckets['2da'] : null,
      thirdPlus: hasInterventionData ? interventionBuckets['3ra+'] : null,
      reworkTotal: hasInterventionData ? reworkInterventionsCount : null,
      firstPercent: firstInterventionPercent,
      reworkPercent: reworkInterventionPercent,
    },
    interventionDisplay: hasInterventionData
      ? `1ra: ${interventionBuckets['1ra']} (${firstInterventionPercent ?? 0}%) · Retrabajo: ${reworkInterventionsCount}`
      : !isInterventionColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : EXISTING_FIELD_UNASSIGNED_LABEL,
    requiredFieldsChecklist: ind1Fields,
    missingRecommendedFields: ind1MissingFields,
    recommendationNote:
      ind1MissingFields.length > 0
        ? `Recomendación ClickUp: agregar ${ind1MissingFields.join(', ')}`
        : '',
  }

  // ==========================================================================
  // CONSTRUCCIÓN DEL INDICADOR 2
  // ==========================================================================
  const qaStartAudit = fieldsByKey.qaStartDate
  const qaCloseAudit = fieldsByKey.qaCloseDate
  const ind2Fields = [qaStartAudit, qaCloseAudit]
  const ind2MissingFields = ind2Fields
    .filter((f) => f.status !== QUALITY_ORIGIN_FIELD_STATUS.READY)
    .map((f) => f.recommendedClickUpName)
  const isInd2Active = ind2MissingFields.length === 0

  const hasQaResolutionDates =
    isInd2Active && allEndToEndDaysSamples.length > 0

  const avgEndToEndDays = hasQaResolutionDates
    ? round(meanBy(allEndToEndDaysSamples), 2)
    : null
  const medianEndToEndDays = hasQaResolutionDates
    ? computeMedianOrNull(allEndToEndDaysSamples)
    : null
  const avgQaCycleDays =
    qaStartAudit.status === QUALITY_ORIGIN_FIELD_STATUS.READY &&
    qaCloseAudit.status === QUALITY_ORIGIN_FIELD_STATUS.READY &&
    allQaCycleDaysSamples.length > 0
      ? round(meanBy(allQaCycleDaysSamples), 2)
      : null

  const avgDevBuildDays =
    allDevBuildDaysSamples.length > 0
      ? round(meanBy(allDevBuildDaysSamples), 2)
      : null

  const complexityBreakdown = BUG_COMPLEXITY_TIERS.map((tier) => {
    const bucket = complexityStatsMap.get(tier)
    const count = bucket.count
    const percent = totalBugs > 0 ? round((count / totalBugs) * 100, 1) : 0
    const devAvgDays =
      bucket.devDaysSamples.length > 0
        ? round(meanBy(bucket.devDaysSamples), 2)
        : null
    const qaEndToEndAvgDays =
      hasQaResolutionDates && bucket.endToEndDaysSamples.length > 0
        ? round(meanBy(bucket.endToEndDaysSamples), 2)
        : null
    return {
      level: tier,
      count,
      resolvedCount: bucket.resolvedCount,
      percent,
      devAvgDays,
      qaEndToEndAvgDays,
    }
  })

  const bugsWithExplicitComplexityCount = complexityBreakdown
    .filter((item) => item.level !== 'Sin estimar')
    .reduce((acc, item) => acc + item.count, 0)

  const indicator2 = {
    id: 'bug_kpi_2',
    title: 'Tiempos de Saneamiento por Dificultad',
    whatItMeasures:
      'La duración integral de atención de una incidencia (desde el arranque en desarrollo hasta la certificación final de QA) cruzada contra el nivel de Complejidad asignado (Alta, Media o Baja).',
    directiveReading:
      'Contrasta la velocidad real de cierre frente al peso técnico del defecto para distinguir demoras justificadas por alta dificultad de cuellos de botella en validación.',
    businessQuestion:
      'Cruza los días reales de construcción y cierre en QA frente a la distribución de Complejidad (Alta, Media, Baja) de las incidencias del Sprint.',
    formulaText:
      'Ciclo Integral = Fecha fin cierre QA − mín(Start Date Dev, Fecha inicio QA) [días], segmentado por nivel de Complejidad homologada',
    status: isInd2Active ? 'ACTIVO' : 'PENDIENTE DATO ORIGEN',
    isFullyActive: isInd2Active,
    totalBugs,
    hasPilotComplexityData: bugsWithExplicitComplexityCount > 0,
    hasComplexityColumnInCsv,
    bugsWithExplicitComplexityCount,
    hasPilotDevDatesData: allDevBuildDaysSamples.length > 0,
    hasDevDatesColumnsInCsv,
    measuredDevBugsCount: allDevBuildDaysSamples.length,
    avgDevBuildDays,
    devCycleEmptyDisplay: !hasDevDatesColumnsInCsv
      ? ORIGIN_FIELD_MISSING_LABEL
      : EXISTING_FIELD_UNASSIGNED_LABEL,
    hasQaResolutionDates,
    isQaStartColumnInCsv,
    isQaCloseColumnInCsv,
    areBothQaDateColumnsInCsv,
    measuredQaEndToEndBugsCount: allEndToEndDaysSamples.length,
    avgEndToEndDays,
    medianEndToEndDays,
    avgQaCycleDays,
    qaTierFallbackDisplay: !areBothQaDateColumnsInCsv
      ? ORIGIN_FIELD_MISSING_LABEL
      : EXISTING_FIELD_UNASSIGNED_LABEL,
    primaryTimeDisplay: hasQaResolutionDates
      ? `${avgEndToEndDays} días`
      : totalBugs === 0 && isInd2Active
        ? '0 bugs en Sprint'
        : !areBothQaDateColumnsInCsv
          ? ORIGIN_FIELD_MISSING_LABEL
          : EXISTING_FIELD_UNASSIGNED_LABEL,
    complexityBreakdown,
    requiredFieldsChecklist: ind2Fields,
    missingRecommendedFields: ind2MissingFields,
    recommendationNote:
      ind2MissingFields.length > 0
        ? `Recomendación ClickUp: agregar ${ind2MissingFields.join(', ')}`
        : '',
  }

  // ==========================================================================
  // CONSTRUCCIÓN DEL INDICADOR 3
  // ==========================================================================
  const recurringAudit = fieldsByKey.isRecurringBug
  const blockerAudit = fieldsByKey.releaseBlockerType
  const ind3Fields = [recurringAudit, blockerAudit]
  const ind3MissingFields = ind3Fields
    .filter((f) => f.status !== QUALITY_ORIGIN_FIELD_STATUS.READY)
    .map((f) => f.recommendedClickUpName)
  const isInd3Active = ind3MissingFields.length === 0

  const hasRecurringData =
    recurringAudit.status === QUALITY_ORIGIN_FIELD_STATUS.READY &&
    (bugsWithRecurringFieldCount > 0 || totalBugs === 0)
  const hasBlockerData =
    blockerAudit.status === QUALITY_ORIGIN_FIELD_STATUS.READY &&
    (bugsWithBlockerFieldCount > 0 || totalBugs === 0)

  const recurringPercent =
    hasRecurringData && totalBugs > 0
      ? round((recurringBugsCount / totalBugs) * 100, 1)
      : hasRecurringData && totalBugs === 0
        ? 0
        : null

  const blockersPercent =
    hasBlockerData && totalBugs > 0
      ? round((totalBlockersCount / totalBugs) * 100, 1)
      : hasBlockerData && totalBugs === 0
        ? 0
        : null

  const byUserStory = Array.from(storyRecurringMap.values()).sort(
    (a, b) =>
      b.recurringCount - a.recurringCount ||
      b.blockerCount - a.blockerCount ||
      b.totalBugsInStory - a.totalBugsInStory
  )

  const indicator3 = {
    id: 'bug_kpi_3',
    title: 'Reincidencia e Impacto para Salida',
    whatItMeasures:
      'El volumen de defectos reincidentes asociados a una misma Historia o módulo y cuántos comprometen criterios críticos de liberación (Funcionalidad, Flujo operativo o Regla de negocio).',
    directiveReading:
      'Actúa como semáforo preventivo de pase a producción: visibiliza regresiones recurrentes y separa incidencias menores de aquellas que condicionan la salida comercial.',
    businessQuestion:
      'Identifica incidencias con recurrencia en Historias de Usuario y cuantifica su criticidad operativa sobre Funcionalidades, Flujos o Reglas de negocio antes del despliegue.',
    formulaText:
      '% Reincidencia = (Defectos Repetitivos / Auditados) × 100 por HU · Riesgo de Salida = Σ Bloqueantes (Funcionalidad + Flujo + Regla de Negocio)',
    status: isInd3Active ? 'ACTIVO' : 'PENDIENTE DATO ORIGEN',
    isFullyActive: isInd3Active,
    totalAuditedBugs: totalBugs,
    bugsLinkedToStoryCount,
    distinctStoriesWithBugsCount: distinctStoryKeys.size,
    hasRecurringData,
    isRecurringColumnInCsv,
    recurringBugsCount: hasRecurringData ? recurringBugsCount : null,
    nonRecurringBugsCount: hasRecurringData ? nonRecurringBugsCount : null,
    recurringPercent,
    recurringDisplay: hasRecurringData
      ? `${recurringBugsCount} reiterativos (${recurringPercent}%)`
      : !isRecurringColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : EXISTING_FIELD_UNASSIGNED_LABEL,
    hasBlockerData,
    isBlockerColumnInCsv,
    totalBlockersCount: hasBlockerData ? totalBlockersCount : null,
    blockersPercent,
    blockerDisplay: hasBlockerData
      ? `${totalBlockersCount} bloqueantes (${blockersPercent}%)`
      : !isBlockerColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : EXISTING_FIELD_UNASSIGNED_LABEL,
    primaryCombinedEmptyDisplay:
      !isRecurringColumnInCsv || !isBlockerColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : EXISTING_FIELD_UNASSIGNED_LABEL,
    blockerBreakdown: {
      funcionalidad: hasBlockerData ? blockerCategoryCounts.funcionalidad : null,
      flujo: hasBlockerData ? blockerCategoryCounts.flujo : null,
      reglaNegocio: hasBlockerData ? blockerCategoryCounts.regla_negocio : null,
      noBloqueante: hasBlockerData ? blockerCategoryCounts.no_bloqueante : null,
    },
    byUserStory,
    requiredFieldsChecklist: ind3Fields,
    missingRecommendedFields: ind3MissingFields,
    recommendationNote:
      ind3MissingFields.length > 0
        ? `Recomendación ClickUp: agregar ${ind3MissingFields.join(', ')}`
        : '',
  }

  return {
    kpiGroupId: 'section-2-deep-bug-quality-indicators',
    totalSprintBugs: totalBugs,
    resolvedSprintBugs: resolvedBugsCount,
    openSprintBugs: openBugsCount,
    csvExportProfile,
    qualityKpiFieldsAudit,
    indicator1,
    indicator2,
    indicator3,
    indicatorsList: [indicator1, indicator2, indicator3],
    bugAuditRows,
  }
}

export default calculateDeepBugQualityIndicators
