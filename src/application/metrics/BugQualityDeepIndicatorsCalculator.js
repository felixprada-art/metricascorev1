/**
 * ============================================================================
 * Calculadora de Aplicación / Dominio: BugQualityDeepIndicatorsCalculator.js
 * Capa: Application / Metrics
 * Descripción:
 *   Motor determinista para los 3 Indicadores Ejecutivos de Análisis Profundo
 *   de Resolución y Calidad de Bugs integrados en:
 *     `SECCIÓN 2 · CALIDAD, INCIDENCIAS Y BALANCE DE CONSTRUCCIÓN`
 *
 *   Conectado 1:1 a los 6 campos oficiales de ClickUp (Hito #26.9-C):
 *     - `qaStartDate` (`Fecha Inicio QA`)
 *     - `qaEndDate` (`Fecha Fin QA`)
 *     - `qaReincidenceCount` (`Reincidencia Bug QA`, celda vacía = `0`)
 *     - `qaImpact` (`Impacto QA`: Funcionalidad, Flujo, Regla de Negocio)
 *     - `releaseVersion` (`Version` / `Versión`)
 *     - `platform` (`Plataforma`)
 * ============================================================================
 */

import { meanBy, round } from 'lodash-es'
import {
  QUALITY_ORIGIN_FIELD_STATUS,
  buildCsvExportProfile,
  buildQualityKpiFieldsAudit,
  extractBugQualityRawCell,
  isOfficialSprintBugRow,
  parseCleanQualityTextValue,
  parseQaDateValue,
  parseQaImpactValue,
  parseQaReincidenceCountValue,
  resolveBugQualityHeaderMap,
  resolveEffectiveCsvHeaders,
} from '../../domain/schema/bugQualityFieldsDictionary.js'
import { resolveOfficialStatusProgress } from '../../domain/schema/clickupSchemaConstants.js'
import {
  isEpicMilestoneTask,
  isRejectedStatus,
  resolveClickUpStatusDescriptor,
} from '../../domain/schema/clickupStatusVocabulary.js'
import {
  calculateConstructionDays,
  parseClickUpDate,
  resolveExplicitDevEndDate,
  resolveExplicitStartDate,
} from '../../domain/schema/dateResolutionPolicy.js'
import { normalizeTaskId } from '../../domain/schema/taskHierarchy.js'

const MS_PER_DAY = 86_400_000

export const BUG_COMPLEXITY_TIERS = Object.freeze([
  'Alta',
  'Media',
  'Baja',
  'Sin estimar',
])

export const ORIGIN_FIELD_MISSING_LABEL = 'Falta campo en origen'
export const EXISTING_FIELD_UNASSIGNED_LABEL = 'Sin dato'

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

function formatAuditShortDate(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return null
  const dd = String(dateObj.getDate()).padStart(2, '0')
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0')
  const yyyy = dateObj.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

function computeMedianOrNull(values) {
  if (!Array.isArray(values) || values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 0) {
    return round((sorted[mid - 1] + sorted[mid]) / 2, 2)
  }
  return round(sorted[mid], 2)
}

function resolveExplicitHeadersList(safeRows, options) {
  if (Array.isArray(options?.rawHeaders) && options.rawHeaders.length > 0) {
    return options.rawHeaders
  }
  if (
    Array.isArray(options?.ingestionAudit?.detectedHeaders) &&
    options.ingestionAudit.detectedHeaders.length > 0
  ) {
    return options.ingestionAudit.detectedHeaders
  }
  if (Array.isArray(safeRows.__csvRawHeaders) && safeRows.__csvRawHeaders.length > 0) {
    return safeRows.__csvRawHeaders
  }
  return []
}

function resolveEarliestStartDate(devStartDate, qaStartDate) {
  if (devStartDate && qaStartDate) {
    return devStartDate.getTime() <= qaStartDate.getTime() ? devStartDate : qaStartDate
  }
  return devStartDate || qaStartDate || null
}

function measureDiffDays(startObj, endObj) {
  if (!startObj || !endObj || endObj.getTime() < startObj.getTime()) return null
  return round((endObj.getTime() - startObj.getTime()) / MS_PER_DAY, 2)
}

function resolveStoryContext(bugRow, taskName, taskByIdMap) {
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
  const storyKey = hasParentStory
    ? (rawParentId || parentName).toLowerCase()
    : `mod:${moduleName.toLowerCase()}`
  const storyDisplayName = hasParentStory
    ? parentName || `Historia #${rawParentId}`
    : `Módulo: ${moduleName}`
  const storyUrl = rawParentId ? `https://app.clickup.com/t/${rawParentId}` : null

  return { rawParentId, hasParentStory, storyKey, storyDisplayName, storyUrl }
}

function resolveTraceabilityStatusMeta({
  isStrictlyApproved,
  isInQaStage,
  isRejected,
  isReopened,
}) {
  if (isStrictlyApproved) {
    return isReopened
      ? { statusCategoryKey: 'rework', statusCategoryLabel: 'Con retrabajo' }
      : { statusCategoryKey: 'clean', statusCategoryLabel: 'Aprobado 1ª vez' }
  }
  if (isInQaStage) {
    return { statusCategoryKey: 'qa', statusCategoryLabel: 'En QA' }
  }
  if (isRejected) {
    return { statusCategoryKey: 'rejected', statusCategoryLabel: 'Rechazados' }
  }
  return { statusCategoryKey: 'pending', statusCategoryLabel: 'Pendientes' }
}

function resolveTraceabilityReincidenceMeta(parsedReincidence, isReincidenceColumnInCsv) {
  if (!isReincidenceColumnInCsv || !parsedReincidence) {
    return { reincidenceCycles: null, reincidenceTier: 'none', reincidenceBadge: '—' }
  }
  const count = parsedReincidence.count
  if (count >= 3) {
    return { reincidenceCycles: count, reincidenceTier: 'critical', reincidenceBadge: `${count} (Crítico)` }
  }
  if (count === 2) {
    return { reincidenceCycles: 2, reincidenceTier: 'reopened', reincidenceBadge: '2 (Reabierto)' }
  }
  return { reincidenceCycles: 1, reincidenceTier: 'clean', reincidenceBadge: '1 (Limpio)' }
}

const TRACEABILITY_IMPACT_LABELS = Object.freeze({
  funcionalidad: 'Funcionalidad',
  flujo: 'Flujo',
  regla_negocio: 'Regla de Negocio',
  visual_ui: 'Visual / UI',
})

function resolveTraceabilityImpactMeta(parsedImpact, isImpactColumnInCsv) {
  if (!isImpactColumnInCsv) {
    return { impactKey: 'missing', impactLabel: '—' }
  }
  const catKey = parsedImpact?.categoryKey || ''
  const mappedLabel = TRACEABILITY_IMPACT_LABELS[catKey]
  if (mappedLabel) {
    return { impactKey: catKey, impactLabel: mappedLabel }
  }
  return { impactKey: 'unclassified', impactLabel: 'Sin clasificar' }
}

function buildBugTraceabilityRow(params) {
  const {
    index,
    rawId,
    taskName,
    clickupUrl,
    rawStatusLabel,
    isStrictlyApproved,
    isInQaStage,
    isRejected,
    complexityTier,
    devBuildDays,
    qaCycleDays,
    hasInvertedQaDates,
    areBothQaDateColumnsInCsv,
    parsedReincidence,
    isReincidenceColumnInCsv,
    parsedImpact,
    isImpactColumnInCsv,
  } = params

  const isReopened = Boolean(parsedReincidence?.isReopened)
  const statusMeta = resolveTraceabilityStatusMeta({
    isStrictlyApproved,
    isInQaStage,
    isRejected,
    isReopened,
  })
  const reincidenceMeta = resolveTraceabilityReincidenceMeta(
    parsedReincidence,
    isReincidenceColumnInCsv
  )
  const impactMeta = resolveTraceabilityImpactMeta(parsedImpact, isImpactColumnInCsv)
  const code = rawId || `BUG-${String(index + 1).padStart(2, '0')}`

  return {
    uid: `${rawId || 'bug'}-${index}`,
    code: rawId ? `#${rawId}` : code,
    taskId: rawId || '—',
    taskName,
    fullTitle: rawId ? `#${rawId} · ${taskName}` : taskName,
    clickupUrl,
    rawStatusLabel,
    statusCategoryKey: statusMeta.statusCategoryKey,
    statusCategoryLabel: statusMeta.statusCategoryLabel,
    complexity: complexityTier,
    devDays: devBuildDays,
    qaDays: areBothQaDateColumnsInCsv ? qaCycleDays : null,
    hasInvertedQaDates: Boolean(hasInvertedQaDates),
    reincidenceCount: parsedReincidence ? parsedReincidence.count : null,
    reincidenceCycles: reincidenceMeta.reincidenceCycles,
    reincidenceTier: reincidenceMeta.reincidenceTier,
    reincidenceBadge: reincidenceMeta.reincidenceBadge,
    impactKey: impactMeta.impactKey,
    impactLabel: impactMeta.impactLabel,
  }
}

function buildIndicator1Payload(ctx) {
  const {
    fieldsByKey,
    totalBugs,
    bugsApprovedCount,
    approvedFirstTimeCount,
    approvedReworkCount,
    bugsInQaCount,
    resolvedBugsCount,
    openBugsCount,
    pendingBugsCount,
    rejectedBugsCount,
    isReincidenceColumnInCsv,
    isVersionColumnInCsv,
    reincidenceSamples,
    zeroReincidenceBugsCount,
    firstPassBugsCount,
    reopenedBugsCount,
    bugsWithVersionCount,
  } = ctx

  const ind1Fields = [fieldsByKey.qaReincidenceCount, fieldsByKey.releaseVersion]
  const ind1MissingFields = ind1Fields
    .filter((f) => f.status !== QUALITY_ORIGIN_FIELD_STATUS.READY)
    .map((f) => f.recommendedClickUpName)
  const isInd1Active = ind1MissingFields.length === 0
  const hasQaColumns = Boolean(isReincidenceColumnInCsv)

  const effectivenessPercent =
    totalBugs > 0 ? round((bugsApprovedCount / totalBugs) * 100, 1) : 0
  const resolvedPercent =
    totalBugs > 0 ? round((resolvedBugsCount / totalBugs) * 100, 1) : 0
  const firstTimeEffectivenessPercent =
    hasQaColumns && totalBugs > 0
      ? round((approvedFirstTimeCount / totalBugs) * 100, 1)
      : 0

  const hasReincidenceData = isReincidenceColumnInCsv
  const firstPassPercent =
    hasReincidenceData && totalBugs > 0
      ? round((firstPassBugsCount / totalBugs) * 100, 1)
      : hasReincidenceData
        ? 0
        : null
  const reopenedPercent =
    hasReincidenceData && totalBugs > 0
      ? round((reopenedBugsCount / totalBugs) * 100, 1)
      : hasReincidenceData
        ? 0
        : null
  const avgReincidenceCount =
    hasReincidenceData && reincidenceSamples.length > 0
      ? round(meanBy(reincidenceSamples), 2)
      : hasReincidenceData
        ? 0
        : null
  const maxReincidenceCount =
    hasReincidenceData && reincidenceSamples.length > 0
      ? Math.max(...reincidenceSamples)
      : hasReincidenceData
        ? 0
        : null

  return {
    id: 'bug_kpi_1',
    title: 'Efectividad de Corrección y Ciclos QA',
    whatItMeasures:
      'La proporción de bugs certificados en Aprobado (100%) sobre el total reportado en el Sprint (separando los que siguen en QA) y la precisión de entrega medida con Reincidencia Bug QA (limpios en 1ra pasada vs. reabiertos ≥ 2).',
    directiveReading:
      'Homologa 1:1 los Bugs Aprobados con KPI 07 y el Resumen Ejecutivo, exponiendo cuántos defectos pasan limpios sin reapertura frente al promedio y máximo de reincidencias en QA.',
    businessQuestion:
      'Evalúa cuántos bugs quedaron 100% Aprobados, cuántos están en validación QA y qué porcentaje superó QA sin reaperturas.',
    formulaText:
      'Efectividad = (Bugs Aprobados 100% / Total Bugs) × 100 (+ En QA aparte) · Limpios 1ra = Reincidencia ≤ 1 (vacío = 0) · Reabiertos = Reincidencia ≥ 2',
    status: isInd1Active ? 'ACTIVO' : 'PENDIENTE DATO ORIGEN',
    isFullyActive: isInd1Active,
    hasQaColumns,
    totalBugs,
    bugsApprovedCount,
    strictlyApprovedBugsCount: bugsApprovedCount,
    approvedFirstTimeCount,
    approvedReworkCount,
    bugsInQaCount,
    resolvedBugsCount,
    resolvedPercent,
    openBugsCount,
    pendingBugsCount,
    rejectedBugsCount,
    effectivenessPercent,
    firstTimeEffectivenessPercent,
    liveResolutionSummary: `${bugsApprovedCount} / ${totalBugs}`,
    inQaBadgeText: bugsInQaCount > 0 ? `+ ${bugsInQaCount} en QA` : '',
    hasReincidenceData,
    isReincidenceColumnInCsv,
    isVersionColumnInCsv,
    bugsWithVersionCount,
    zeroReincidenceBugsCount: hasReincidenceData ? zeroReincidenceBugsCount : null,
    firstPassBugsCount: hasReincidenceData ? firstPassBugsCount : null,
    reopenedBugsCount: hasReincidenceData ? reopenedBugsCount : null,
    firstPassPercent,
    reopenedPercent,
    avgReincidenceCount,
    maxReincidenceCount,
    reincidenceBreakdown: {
      cleanFirstPass: hasReincidenceData ? firstPassBugsCount : null,
      zeroReincidence: hasReincidenceData ? zeroReincidenceBugsCount : null,
      reopened: hasReincidenceData ? reopenedBugsCount : null,
      firstPassPercent,
      reopenedPercent,
      avgReincidence: avgReincidenceCount,
      maxReincidence: maxReincidenceCount,
    },
    reincidenceStatusDisplay: hasReincidenceData
      ? totalBugs > 0
        ? `Limpios: ${firstPassBugsCount} (${firstPassPercent}%) · Reabiertos: ${reopenedBugsCount}`
        : '0 bugs en Sprint'
      : ORIGIN_FIELD_MISSING_LABEL,
    reincidenceStatsDisplay: hasReincidenceData
      ? `Prom.: ${avgReincidenceCount} · Máx.: ${maxReincidenceCount}`
      : ORIGIN_FIELD_MISSING_LABEL,
    requiredFieldsChecklist: ind1Fields,
    missingRecommendedFields: ind1MissingFields,
    recommendationNote:
      ind1MissingFields.length > 0
        ? `Recomendación ClickUp: agregar ${ind1MissingFields.join(', ')}`
        : '',
  }
}

function buildIndicator2Payload(ctx) {
  const {
    fieldsByKey,
    totalBugs,
    hasComplexityColumnInCsv,
    hasDevDatesColumnsInCsv,
    isQaStartColumnInCsv,
    isQaEndColumnInCsv,
    areBothQaDateColumnsInCsv,
    complexityStatsMap,
    allDevBuildDaysSamples,
    allEndToEndDaysSamples,
    allQaCycleDaysSamples,
    invertedQaDatesCount = 0,
  } = ctx

  const ind2Fields = [fieldsByKey.qaStartDate, fieldsByKey.qaEndDate]
  const ind2MissingFields = ind2Fields
    .filter((f) => f.status !== QUALITY_ORIGIN_FIELD_STATUS.READY)
    .map((f) => f.recommendedClickUpName)
  const isInd2Active = ind2MissingFields.length === 0
  const hasQaColumns = Boolean(areBothQaDateColumnsInCsv)

  const hasQaResolutionDates =
    areBothQaDateColumnsInCsv && allEndToEndDaysSamples.length > 0
  const avgEndToEndDays = hasQaResolutionDates
    ? round(meanBy(allEndToEndDaysSamples), 2)
    : null
  const medianEndToEndDays = hasQaResolutionDates
    ? computeMedianOrNull(allEndToEndDaysSamples)
    : null
  const avgQaCycleDays =
    areBothQaDateColumnsInCsv && allQaCycleDaysSamples.length > 0
      ? round(meanBy(allQaCycleDaysSamples), 2)
      : null
  const avgDevBuildDays =
    allDevBuildDaysSamples.length > 0
      ? round(meanBy(allDevBuildDaysSamples), 2)
      : null

  const complexityBreakdown = BUG_COMPLEXITY_TIERS.map((tier) => {
    const bucket = complexityStatsMap.get(tier)
    const count = bucket.count
    return {
      level: tier,
      count,
      resolvedCount: bucket.resolvedCount,
      percent: totalBugs > 0 ? round((count / totalBugs) * 100, 1) : 0,
      devAvgDays:
        bucket.devDaysSamples.length > 0 ? round(meanBy(bucket.devDaysSamples), 2) : null,
      qaCycleAvgDays:
        areBothQaDateColumnsInCsv && bucket.qaCycleDaysSamples.length > 0
          ? round(meanBy(bucket.qaCycleDaysSamples), 2)
          : null,
      qaEndToEndAvgDays:
        hasQaResolutionDates && bucket.endToEndDaysSamples.length > 0
          ? round(meanBy(bucket.endToEndDaysSamples), 2)
          : null,
    }
  })

  const bugsWithExplicitComplexityCount = complexityBreakdown
    .filter((item) => item.level !== 'Sin estimar')
    .reduce((acc, item) => acc + item.count, 0)
  const unestimatedBugsCount = complexityStatsMap.get('Sin estimar')?.count ?? 0

  const primaryTimeDisplay = hasQaResolutionDates
    ? `${avgEndToEndDays} días`
    : !areBothQaDateColumnsInCsv
      ? ORIGIN_FIELD_MISSING_LABEL
      : totalBugs === 0
        ? '0 bugs en Sprint'
        : 'Sin cierres QA aún'

  return {
    id: 'bug_kpi_2',
    title: 'Tiempos de Saneamiento por Dificultad',
    whatItMeasures:
      'La duración integral de atención de una incidencia (desde inicio en desarrollo o Fecha Inicio QA hasta Fecha Fin QA) cruzada contra el nivel de Complejidad (Alta, Media o Baja).',
    directiveReading:
      'Contrasta la velocidad real de cierre frente al peso técnico del defecto para distinguir demoras por alta dificultad de cuellos de botella en validación.',
    businessQuestion:
      'Cruza los días reales de construcción y cierre en QA frente a la distribución de Complejidad (Alta, Media, Baja) de las incidencias del Sprint.',
    formulaText:
      'Ciclo Integral = Fecha Fin QA − mín(Start Date Dev, Fecha Inicio QA) [días], segmentado por nivel de Complejidad homologada',
    status: isInd2Active ? 'ACTIVO' : 'PENDIENTE DATO ORIGEN',
    isFullyActive: isInd2Active,
    hasQaColumns,
    totalBugs,
    hasPilotComplexityData: bugsWithExplicitComplexityCount > 0,
    hasComplexityColumnInCsv,
    bugsWithExplicitComplexityCount,
    unestimatedBugsCount,
    hasPilotDevDatesData: allDevBuildDaysSamples.length > 0,
    hasDevDatesColumnsInCsv,
    measuredDevBugsCount: allDevBuildDaysSamples.length,
    avgDevBuildDays,
    devCycleEmptyDisplay: !hasDevDatesColumnsInCsv
      ? ORIGIN_FIELD_MISSING_LABEL
      : 'Sin cierre Dev',
    hasQaResolutionDates,
    isQaStartColumnInCsv,
    isQaEndColumnInCsv,
    isQaCloseColumnInCsv: isQaEndColumnInCsv,
    areBothQaDateColumnsInCsv,
    measuredQaEndToEndBugsCount: allEndToEndDaysSamples.length,
    avgEndToEndDays,
    medianEndToEndDays,
    avgQaCycleDays,
    invertedQaDatesCount,
    hasInvertedQaDates: invertedQaDatesCount > 0,
    qaTierFallbackDisplay: !areBothQaDateColumnsInCsv
      ? ORIGIN_FIELD_MISSING_LABEL
      : 'Sin cierre QA',
    primaryTimeDisplay,
    complexityBreakdown,
    requiredFieldsChecklist: ind2Fields,
    missingRecommendedFields: ind2MissingFields,
    recommendationNote:
      ind2MissingFields.length > 0
        ? `Recomendación ClickUp: agregar ${ind2MissingFields.join(', ')}`
        : '',
  }
}

function buildIndicator3Payload(ctx) {
  const {
    fieldsByKey,
    totalBugs,
    bugsLinkedToStoryCount,
    distinctStoriesCount,
    isReincidenceColumnInCsv,
    isImpactColumnInCsv,
    isPlatformColumnInCsv,
    firstPassBugsCount,
    reopenedBugsCount,
    reopenedExactTwoCount,
    criticalThreePlusCount,
    reincidenceSamples,
    rejectedBugsCount,
    impactCategoryCounts,
    storyRecurringMap,
  } = ctx

  const ind3Fields = [
    fieldsByKey.qaReincidenceCount,
    fieldsByKey.qaImpact,
    fieldsByKey.platform,
  ]
  const ind3MissingFields = ind3Fields
    .filter((f) => f.status !== QUALITY_ORIGIN_FIELD_STATUS.READY)
    .map((f) => f.recommendedClickUpName)
  const isInd3Active = ind3MissingFields.length === 0
  const hasQaColumns = Boolean(isReincidenceColumnInCsv || isImpactColumnInCsv)

  const hasRecurringData = isReincidenceColumnInCsv
  const hasBlockerData = isImpactColumnInCsv

  const recurringPercent =
    hasRecurringData && totalBugs > 0
      ? round((reopenedBugsCount / totalBugs) * 100, 1)
      : hasRecurringData
        ? 0
        : null

  const avgReincidenceCount =
    hasRecurringData && reincidenceSamples.length > 0
      ? round(meanBy(reincidenceSamples), 2)
      : hasRecurringData
        ? 0
        : null
  const maxReincidenceCount =
    hasRecurringData && reincidenceSamples.length > 0
      ? Math.max(...reincidenceSamples)
      : hasRecurringData
        ? 0
        : null

  const totalBlockersCount = hasBlockerData
    ? impactCategoryCounts.funcionalidad +
      impactCategoryCounts.flujo +
      impactCategoryCounts.regla_negocio +
      impactCategoryCounts.visual_ui
    : null
  const unclassifiedImpactCount = hasBlockerData
    ? Math.max(0, totalBugs - totalBlockersCount)
    : null
  const blockersPercent =
    hasBlockerData && totalBugs > 0
      ? round((totalBlockersCount / totalBugs) * 100, 1)
      : hasBlockerData
        ? 0
        : null

  const byUserStory = Array.from(storyRecurringMap.values()).sort(
    (a, b) =>
      b.recurringCount - a.recurringCount ||
      b.blockerCount - a.blockerCount ||
      b.totalBugsInStory - a.totalBugsInStory
  )

  return {
    id: 'bug_kpi_3',
    title: 'Reincidencia e Impacto para Salida',
    whatItMeasures:
      'El volumen de defectos reabiertos en QA (Reincidencia Bug QA ≥ 2) y su distribución de criticidad según Impacto QA sobre Funcionalidad, Flujo, Regla de Negocio o Visual / UI.',
    directiveReading:
      'Actúa como semáforo preventivo de pase a producción: visibiliza reaperturas recurrentes y desglosa el impacto operativo real reportado por QA.',
    businessQuestion:
      'Identifica incidencias reabiertas (≥ 2 ciclos QA) y cuantifica su impacto directo en Funcionalidad, Flujo, Regla de Negocio y Visual / UI.',
    formulaText:
      'Reabiertos = Bugs con Reincidencia Bug QA ≥ 2 · Impacto QA = Desglose directo en Funcionalidad + Flujo + Regla de Negocio + Visual / UI',
    status: isInd3Active ? 'ACTIVO' : 'PENDIENTE DATO ORIGEN',
    isFullyActive: isInd3Active,
    hasQaColumns,
    totalAuditedBugs: totalBugs,
    bugsLinkedToStoryCount,
    distinctStoriesWithBugsCount: distinctStoriesCount,
    hasRecurringData,
    isRecurringColumnInCsv: isReincidenceColumnInCsv,
    recurringBugsCount: hasRecurringData ? reopenedBugsCount : null,
    nonRecurringBugsCount: hasRecurringData ? firstPassBugsCount : null,
    cleanLe1BugsCount: hasRecurringData ? firstPassBugsCount : null,
    reopened2BugsCount: hasRecurringData ? reopenedExactTwoCount : null,
    critical3PlusBugsCount: hasRecurringData ? criticalThreePlusCount : null,
    avgReincidenceCount,
    maxReincidenceCount,
    rejectedBugsCount,
    recurringPercent,
    recurringDisplay: hasRecurringData
      ? `${reopenedBugsCount} reabiertos (${recurringPercent}%)`
      : ORIGIN_FIELD_MISSING_LABEL,
    hasBlockerData,
    hasImpactData: hasBlockerData,
    isBlockerColumnInCsv: isImpactColumnInCsv,
    isImpactColumnInCsv,
    isPlatformColumnInCsv,
    totalBlockersCount,
    unclassifiedImpactCount,
    blockersPercent,
    blockerDisplay: hasBlockerData
      ? `${totalBlockersCount} con impacto (${blockersPercent}%)`
      : ORIGIN_FIELD_MISSING_LABEL,
    primaryCombinedEmptyDisplay: ORIGIN_FIELD_MISSING_LABEL,
    blockerBreakdown: {
      funcionalidad: hasBlockerData ? impactCategoryCounts.funcionalidad : null,
      flujo: hasBlockerData ? impactCategoryCounts.flujo : null,
      reglaNegocio: hasBlockerData ? impactCategoryCounts.regla_negocio : null,
      visualUi: hasBlockerData ? impactCategoryCounts.visual_ui : null,
      noBloqueante: hasBlockerData ? impactCategoryCounts.no_bloqueante : null,
    },
    byUserStory,
    requiredFieldsChecklist: ind3Fields,
    missingRecommendedFields: ind3MissingFields,
    recommendationNote:
      ind3MissingFields.length > 0
        ? `Recomendación ClickUp: agregar ${ind3MissingFields.join(', ')}`
        : '',
  }
}

export function calculateDeepBugQualityIndicators(rows = [], options = {}) {
  const safeRows = (Array.isArray(rows) ? rows : []).filter(
    (r) => r && typeof r === 'object'
  )
  const lookupUniverse =
    Array.isArray(options?.allSprintRows) && options.allSprintRows.length > 0
      ? options.allSprintRows.filter((r) => r && typeof r === 'object')
      : safeRows

  const explicitHeaders = resolveExplicitHeadersList(safeRows, options)
  const effectiveHeaders = resolveEffectiveCsvHeaders(explicitHeaders, lookupUniverse)
  const headerMap = resolveBugQualityHeaderMap(effectiveHeaders, lookupUniverse)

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

  const isQaStartColumnInCsv =
    fieldsByKey.qaStartDate.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const isQaEndColumnInCsv =
    fieldsByKey.qaEndDate.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const areBothQaDateColumnsInCsv = isQaStartColumnInCsv && isQaEndColumnInCsv
  const isReincidenceColumnInCsv =
    fieldsByKey.qaReincidenceCount.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const isImpactColumnInCsv =
    fieldsByKey.qaImpact.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const isVersionColumnInCsv =
    fieldsByKey.releaseVersion.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const isPlatformColumnInCsv =
    fieldsByKey.platform.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const hasQaColumns = Boolean(
    isReincidenceColumnInCsv || areBothQaDateColumnsInCsv || isImpactColumnInCsv
  )

  const taskByIdMap = new Map()
  for (const r of lookupUniverse) {
    const tid = normalizeTaskId(r['Task ID'] ?? r.taskId ?? r.id)
    if (tid) taskByIdMap.set(tid.toLowerCase(), r)
  }

  const bugRows = safeRows.filter(isOfficialSprintBugRow)
  const totalBugs = bugRows.length

  let bugsApprovedCount = 0
  let approvedFirstTimeCount = 0
  let approvedReworkCount = 0
  let bugsInQaCount = 0
  let resolvedBugsCount = 0
  let openBugsCount = 0
  let pendingBugsCount = 0
  let rejectedBugsCount = 0

  const reincidenceSamples = []
  let zeroReincidenceBugsCount = 0
  let firstPassBugsCount = 0
  let reopenedBugsCount = 0
  let reopenedExactTwoCount = 0
  let criticalThreePlusCount = 0
  let bugsWithVersionCount = 0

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

  const storyRecurringMap = new Map()
  let bugsLinkedToStoryCount = 0
  let invertedQaDatesCount = 0
  const distinctStoryKeys = new Set()
  const impactCategoryCounts = {
    funcionalidad: 0,
    flujo: 0,
    regla_negocio: 0,
    visual_ui: 0,
    no_bloqueante: 0,
  }

  const bugAuditRows = []
  const traceabilityRows = []

  for (const bugRow of bugRows) {
    const rawId = String(bugRow['Task ID'] ?? bugRow.taskId ?? bugRow.id ?? '')
      .replace(/^#+/, '')
      .trim()
    const taskName = String(
      bugRow['Task Name'] ?? bugRow.taskName ?? 'Bug sin título'
    ).trim()
    const rawStatus = bugRow['Status'] ?? bugRow['Estado'] ?? bugRow.status ?? bugRow.estado
    const statusDesc = resolveClickUpStatusDescriptor(rawStatus)
    const progressPct = resolveOfficialStatusProgress(rawStatus)

    const isStrictlyApproved = Boolean(statusDesc.isDeliveredToProduction)
    const isInQaStage = Boolean(statusDesc.isQaStage && !statusDesc.isDeliveredToProduction)
    const isResolved = isStrictlyApproved || isInQaStage
    const isRejected = Boolean(!isResolved && isRejectedStatus(rawStatus))
    const hasExitedDev = Boolean(statusDesc.hasExitedDevelopment || isResolved)

    if (isStrictlyApproved) bugsApprovedCount += 1
    if (isInQaStage) bugsInQaCount += 1
    if (isResolved) resolvedBugsCount += 1
    else {
      openBugsCount += 1
      if (isRejected) rejectedBugsCount += 1
      else pendingBugsCount += 1
    }

    const primaryAssignee =
      String(bugRow.primaryAssignee || bugRow['Assignee'] || '').trim() ||
      'Sin responsable'

    const storyCtx = resolveStoryContext(bugRow, taskName, taskByIdMap)
    if (storyCtx.hasParentStory) bugsLinkedToStoryCount += 1
    distinctStoryKeys.add(storyCtx.storyKey)

    const complexityTier = resolveBugComplexityTier(bugRow)
    const complexityBucket =
      complexityStatsMap.get(complexityTier) || complexityStatsMap.get('Sin estimar')
    complexityBucket.count += 1
    if (isResolved) complexityBucket.resolvedCount += 1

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

    const parsedQaStart = parseQaDateValue(
      extractBugQualityRawCell(bugRow, 'qaStartDate', headerMap)
    )
    const parsedQaEnd = parseQaDateValue(
      extractBugQualityRawCell(bugRow, 'qaEndDate', headerMap)
    )
    const parsedReincidence = parseQaReincidenceCountValue(
      extractBugQualityRawCell(bugRow, 'qaReincidenceCount', headerMap),
      isReincidenceColumnInCsv
    )
    const parsedImpact = parseQaImpactValue(
      extractBugQualityRawCell(bugRow, 'qaImpact', headerMap)
    )
    const parsedVersion =
      parseCleanQualityTextValue(
        extractBugQualityRawCell(bugRow, 'releaseVersion', headerMap)
      ) || parseCleanQualityTextValue(bugRow.versionLabel)
    const parsedPlatform = parseCleanQualityTextValue(
      extractBugQualityRawCell(bugRow, 'platform', headerMap)
    )

    if (parsedVersion) bugsWithVersionCount += 1

    if (parsedReincidence) {
      reincidenceSamples.push(parsedReincidence.count)
      if (parsedReincidence.count === 0) zeroReincidenceBugsCount += 1
      if (parsedReincidence.isReopened) {
        reopenedBugsCount += 1
        if (parsedReincidence.count === 2) reopenedExactTwoCount += 1
        else if (parsedReincidence.count >= 3) criticalThreePlusCount += 1
      } else {
        firstPassBugsCount += 1
      }
    }

    if (isStrictlyApproved) {
      if (parsedReincidence?.isReopened) approvedReworkCount += 1
      else approvedFirstTimeCount += 1
    }

    const hasInvertedQaDates = Boolean(
      parsedQaStart && parsedQaEnd && parsedQaEnd.getTime() < parsedQaStart.getTime()
    )
    if (hasInvertedQaDates) {
      invertedQaDatesCount += 1
    }
    const qaCycleDays = hasInvertedQaDates
      ? 0
      : measureDiffDays(parsedQaStart, parsedQaEnd)
    if (qaCycleDays !== null) {
      allQaCycleDaysSamples.push(qaCycleDays)
      complexityBucket.qaCycleDaysSamples.push(qaCycleDays)
    }

    const earliestStart = resolveEarliestStartDate(devStartDate, parsedQaStart)
    const hasInvertedEndToEnd = Boolean(
      earliestStart && parsedQaEnd && parsedQaEnd.getTime() < earliestStart.getTime()
    )
    const endToEndDays = hasInvertedEndToEnd
      ? 0
      : measureDiffDays(earliestStart, parsedQaEnd)
    if (endToEndDays !== null) {
      allEndToEndDaysSamples.push(endToEndDays)
      complexityBucket.endToEndDaysSamples.push(endToEndDays)
    }

    if (!storyRecurringMap.has(storyCtx.storyKey)) {
      storyRecurringMap.set(storyCtx.storyKey, {
        storyKey: storyCtx.storyKey,
        storyId: storyCtx.rawParentId || null,
        storyName: storyCtx.storyDisplayName,
        storyUrl: storyCtx.storyUrl,
        isExplicitStory: storyCtx.hasParentStory,
        totalBugsInStory: 0,
        recurringCount: 0,
        blockerCount: 0,
      })
    }
    const storyEntry = storyRecurringMap.get(storyCtx.storyKey)
    storyEntry.totalBugsInStory += 1
    if (parsedReincidence?.isReopened) {
      storyEntry.recurringCount += 1
    }

    if (parsedImpact) {
      impactCategoryCounts[parsedImpact.categoryKey] =
        (impactCategoryCounts[parsedImpact.categoryKey] || 0) + 1
      if (parsedImpact.isBlocker) {
        storyEntry.blockerCount += 1
      }
    }

    bugAuditRows.push({
      taskId: rawId || '—',
      taskName,
      clickupUrl:
        bugRow.clickupUrl || (rawId ? `https://app.clickup.com/t/${rawId}` : null),
      statusKey: statusDesc.key,
      statusLabel: statusDesc.displayLabel,
      progressPct,
      isResolved,
      isStrictlyApproved,
      isInQaStage,
      isRejected,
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
      storyId: storyCtx.rawParentId || null,
      storyName: storyCtx.storyDisplayName,
      storyUrl: storyCtx.storyUrl,
      hasParentStory: storyCtx.hasParentStory,
      reincidenceCount: parsedReincidence ? parsedReincidence.count : null,
      reincidenceLabel: parsedReincidence ? parsedReincidence.label : null,
      isReopened: parsedReincidence ? parsedReincidence.isReopened : false,
      isReincidenceOriginMissing: !isReincidenceColumnInCsv,
      reincidenceFallbackLabel: !isReincidenceColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : '0 (Limpio 1ra)',
      releaseVersion: parsedVersion || null,
      isVersionOriginMissing: !isVersionColumnInCsv,
      versionFallbackLabel: !isVersionColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : 'Sin versión',
      qaStartDateFormatted: formatAuditShortDate(parsedQaStart),
      qaEndDateFormatted: formatAuditShortDate(parsedQaEnd),
      qaCloseDateFormatted: formatAuditShortDate(parsedQaEnd),
      qaCycleDays,
      endToEndDays,
      hasInvertedQaDates,
      isQaDatesOriginMissing: !areBothQaDateColumnsInCsv,
      qaStartFallbackLabel: !isQaStartColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : !isResolved
          ? 'En curso'
          : EXISTING_FIELD_UNASSIGNED_LABEL,
      qaCloseFallbackLabel: !isQaEndColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : !isStrictlyApproved
          ? 'En curso'
          : EXISTING_FIELD_UNASSIGNED_LABEL,
      qaTotalFallbackLabel: !areBothQaDateColumnsInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : !isStrictlyApproved
          ? 'En curso'
          : EXISTING_FIELD_UNASSIGNED_LABEL,
      qaImpactLabel: parsedImpact ? parsedImpact.label : null,
      qaImpactCategory: parsedImpact ? parsedImpact.categoryKey : null,
      isImpactBlocker: parsedImpact ? parsedImpact.isBlocker : false,
      isImpactOriginMissing: !isImpactColumnInCsv,
      impactFallbackLabel: !isImpactColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : 'Sin impacto asignado',
      platformLabel: parsedPlatform || null,
      isPlatformOriginMissing: !isPlatformColumnInCsv,
      platformFallbackLabel: !isPlatformColumnInCsv
        ? ORIGIN_FIELD_MISSING_LABEL
        : 'Sin plataforma',
    })

    traceabilityRows.push(
      buildBugTraceabilityRow({
        index: traceabilityRows.length,
        rawId,
        taskName,
        clickupUrl: bugRow.clickupUrl || (rawId ? `https://app.clickup.com/t/${rawId}` : null),
        rawStatusLabel: statusDesc.displayLabel,
        isStrictlyApproved,
        isInQaStage,
        isRejected,
        complexityTier,
        devBuildDays,
        qaCycleDays,
        hasInvertedQaDates,
        areBothQaDateColumnsInCsv,
        parsedReincidence,
        isReincidenceColumnInCsv,
        parsedImpact,
        isImpactColumnInCsv,
      })
    )
  }

  const indicator1 = buildIndicator1Payload({
    fieldsByKey,
    totalBugs,
    bugsApprovedCount,
    approvedFirstTimeCount,
    approvedReworkCount,
    bugsInQaCount,
    resolvedBugsCount,
    openBugsCount,
    pendingBugsCount,
    rejectedBugsCount,
    isReincidenceColumnInCsv,
    isVersionColumnInCsv,
    reincidenceSamples,
    zeroReincidenceBugsCount,
    firstPassBugsCount,
    reopenedBugsCount,
    bugsWithVersionCount,
  })

  const indicator2 = buildIndicator2Payload({
    fieldsByKey,
    totalBugs,
    hasComplexityColumnInCsv,
    hasDevDatesColumnsInCsv,
    isQaStartColumnInCsv,
    isQaEndColumnInCsv,
    areBothQaDateColumnsInCsv,
    complexityStatsMap,
    allDevBuildDaysSamples,
    allEndToEndDaysSamples,
    allQaCycleDaysSamples,
    invertedQaDatesCount,
  })

  const indicator3 = buildIndicator3Payload({
    fieldsByKey,
    totalBugs,
    bugsLinkedToStoryCount,
    distinctStoriesCount: distinctStoryKeys.size,
    isReincidenceColumnInCsv,
    isImpactColumnInCsv,
    isPlatformColumnInCsv,
    firstPassBugsCount,
    reopenedBugsCount,
    reopenedExactTwoCount,
    criticalThreePlusCount,
    reincidenceSamples,
    rejectedBugsCount,
    impactCategoryCounts,
    storyRecurringMap,
  })

  const developerQaAttribution = calculateDeveloperQaAttribution(rows, {
    ...options,
    rawHeaders: effectiveHeaders,
  })

  return {
    kpiGroupId: 'section-2-deep-bug-quality-indicators',
    hasQaColumns,
    totalSprintBugs: totalBugs,
    approvedSprintBugs: bugsApprovedCount,
    inQaSprintBugs: bugsInQaCount,
    resolvedSprintBugs: resolvedBugsCount,
    openSprintBugs: openBugsCount,
    rejectedSprintBugs: rejectedBugsCount,
    pendingSprintBugs: pendingBugsCount,
    csvExportProfile,
    qualityKpiFieldsAudit,
    indicator1,
    indicator2,
    indicator3,
    indicatorsList: [indicator1, indicator2, indicator3],
    bugAuditRows,
    traceabilityRows,
    byDeveloperQa: developerQaAttribution.byAssignee,
    byDeveloperQaMap: developerQaAttribution.byAssigneeMap,
  }
}

export default calculateDeepBugQualityIndicators

const UNASSIGNED_TOKENS = new Set([
  '',
  'unassigned',
  'sin asignar',
  'sin responsable',
  'nad',
  'none',
  'null',
  'n/a',
  '-',
  '—',
])

function normalizeQaAssigneeKey(rawName) {
  const cleaned = String(rawName ?? '')
    .replace(/[\[\]{}"']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  return UNASSIGNED_TOKENS.has(cleaned) ? '' : cleaned
}

function splitQaNamesList(rawCell) {
  if (rawCell === null || rawCell === undefined || rawCell === '') return []
  const tokens = Array.isArray(rawCell)
    ? rawCell
    : String(rawCell).replace(/[\[\]{}]/g, '').split(',')
  const seen = new Set()
  const out = []
  for (const token of tokens) {
    const cleanName = String(token ?? '').replace(/[\[\]{}"']/g, '').replace(/\s+/g, ' ').trim()
    const normKey = normalizeQaAssigneeKey(cleanName)
    if (!normKey || seen.has(normKey)) continue
    seen.add(normKey)
    out.push({ key: normKey, name: cleanName })
  }
  return out
}

function collectQaApproverContext(deliverableRows) {
  const globalApproverKeys = new Set()
  const soloAssignedKeys = new Set()
  for (const row of deliverableRows) {
    const rawApprover =
      row['Aprobador MR (users)'] ?? row['Aprobador MR'] ?? row['Aprobador'] ?? row.approver ?? ''
    for (const ap of splitQaNamesList(rawApprover)) {
      globalApproverKeys.add(ap.key)
    }
    const assignees = splitQaNamesList(row['Assignee'] ?? row['Assignees'] ?? row.assignee)
    if (assignees.length === 1) soloAssignedKeys.add(assignees[0].key)
  }
  return { globalApproverKeys, soloAssignedKeys }
}

function resolveQaRowExecutors(row, approverCtx) {
  const assignees = splitQaNamesList(row['Assignee'] ?? row['Assignees'] ?? row.assignee)
  if (assignees.length === 0) {
    return [{ key: '__unassigned__', name: 'Sin asignar', isUnassigned: true }]
  }
  if (assignees.length === 1) {
    return [{ ...assignees[0], isUnassigned: false }]
  }
  const rawApprover =
    row['Aprobador MR (users)'] ?? row['Aprobador MR'] ?? row['Aprobador'] ?? row.approver ?? ''
  const rowApprovers = new Set(splitQaNamesList(rawApprover).map((a) => a.key))
  const filtered = assignees.filter((a) =>
    rowApprovers.size > 0
      ? !rowApprovers.has(a.key)
      : !(approverCtx.globalApproverKeys.has(a.key) && !approverCtx.soloAssignedKeys.has(a.key))
  )
  const effective = filtered.length > 0 ? filtered : assignees
  return effective.map((a) => ({ ...a, isUnassigned: false }))
}

function buildDateReadyQaRow(row) {
  if (row['Start Date'] && (row['Fecha de Fin (DES) (date)'] || row['Fecha de Fin (DES)'])) {
    return row
  }
  return {
    ...row,
    'Start Date': row['Start Date'] ?? row['Fecha de inicio'] ?? row['Fecha inicio'] ?? row.startDate ?? '',
    'Fecha de Fin (DES)':
      row['Fecha de Fin (DES) (date)'] ??
      row['Fecha de Fin (DES)'] ??
      row['Fecha de fin (DES)'] ??
      row['Fecha Fin (DES)'] ??
      '',
  }
}

function ensureAssigneeQaBucket(map, exec) {
  if (!map.has(exec.key)) {
    map.set(exec.key, {
      assigneeKey: exec.key,
      assignee: exec.name,
      isUnassigned: Boolean(exec.isUnassigned),
      reopenedCount: 0,
      rejectedCount: 0,
      devCycleSamples: [],
      qaCycleSamples: [],
    })
  }
  return map.get(exec.key)
}

function finalizeAssigneeQaEntry(bucket) {
  return {
    assigneeKey: bucket.assigneeKey,
    assignee: bucket.assignee,
    isUnassigned: bucket.isUnassigned,
    reopenedCount: bucket.reopenedCount,
    rejectedCount: bucket.rejectedCount,
    avgDevCycleDays:
      bucket.devCycleSamples.length > 0 ? round(meanBy(bucket.devCycleSamples), 2) : null,
    avgQaCycleDays:
      bucket.qaCycleSamples.length > 0 ? round(meanBy(bucket.qaCycleSamples), 2) : null,
  }
}

export function calculateDeveloperQaAttribution(rows = [], options = {}) {
  const safeRows = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === 'object')
  const lookupUniverse =
    Array.isArray(options?.allSprintRows) && options.allSprintRows.length > 0
      ? options.allSprintRows.filter((r) => r && typeof r === 'object')
      : safeRows

  const explicitHeaders = resolveExplicitHeadersList(rows, options)
  const effectiveHeaders = resolveEffectiveCsvHeaders(explicitHeaders, lookupUniverse)
  const headerMap = resolveBugQualityHeaderMap(effectiveHeaders, lookupUniverse)
  const qualityAudit = buildQualityKpiFieldsAudit(safeRows, effectiveHeaders)
  const fieldsByKey = qualityAudit.fieldsByKey

  const isQaStartColumnInCsv = fieldsByKey.qaStartDate.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const isQaEndColumnInCsv = fieldsByKey.qaEndDate.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const areBothQaDateColumnsInCsv = isQaStartColumnInCsv && isQaEndColumnInCsv
  const isReincidenceColumnInCsv =
    fieldsByKey.qaReincidenceCount.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const isImpactColumnInCsv = fieldsByKey.qaImpact.status === QUALITY_ORIGIN_FIELD_STATUS.READY
  const hasQaColumns = Boolean(
    isReincidenceColumnInCsv || areBothQaDateColumnsInCsv || isImpactColumnInCsv
  )

  const hasOfficialRows = safeRows.some(
    (r) => r.isOfficialSprintTask !== false && r.incongruenceType !== 'TAREA_ARCHIVADA'
  )
  const deliverableRows = safeRows.filter(
    (r) =>
      !isEpicMilestoneTask(r) &&
      r.incongruenceType !== 'TAREA_ARCHIVADA' &&
      (!hasOfficialRows || r.isOfficialSprintTask !== false)
  )

  const approverCtx = collectQaApproverContext(deliverableRows)
  const bucketMap = new Map()

  for (const row of deliverableRows) {
    const rawStatus = row['Status'] ?? row['Estado'] ?? row.status ?? row.estado
    const rejected = isRejectedStatus(rawStatus)
    const parsedReinc = parseQaReincidenceCountValue(
      extractBugQualityRawCell(row, 'qaReincidenceCount', headerMap),
      isReincidenceColumnInCsv
    )
    const isReopened = Boolean(parsedReinc?.isReopened)
    const rawDevDays = calculateConstructionDays(buildDateReadyQaRow(row))
    const devDays =
      typeof rawDevDays === 'number' && Number.isFinite(rawDevDays) && rawDevDays >= 0
        ? round(rawDevDays, 2)
        : null
    const qaStart = parseQaDateValue(extractBugQualityRawCell(row, 'qaStartDate', headerMap))
    const qaEnd = parseQaDateValue(extractBugQualityRawCell(row, 'qaEndDate', headerMap))
    const qaDays =
      qaStart && qaEnd && qaEnd.getTime() < qaStart.getTime()
        ? 0
        : measureDiffDays(qaStart, qaEnd)

    for (const exec of resolveQaRowExecutors(row, approverCtx)) {
      const bucket = ensureAssigneeQaBucket(bucketMap, exec)
      if (isReopened) bucket.reopenedCount += 1
      if (rejected) bucket.rejectedCount += 1
      if (devDays !== null) bucket.devCycleSamples.push(devDays)
      if (qaDays !== null) bucket.qaCycleSamples.push(qaDays)
    }
  }

  const emptyUnassigned = {
    assigneeKey: '__unassigned__',
    assignee: 'Sin asignar',
    isUnassigned: true,
    reopenedCount: 0,
    rejectedCount: 0,
    avgDevCycleDays: null,
    avgQaCycleDays: null,
  }

  const byAssignee = []
  const byAssigneeMap = new Map()
  let unassigned = emptyUnassigned

  for (const bucket of bucketMap.values()) {
    const entry = finalizeAssigneeQaEntry(bucket)
    if (entry.isUnassigned) {
      unassigned = entry
    } else {
      byAssignee.push(entry)
      byAssigneeMap.set(entry.assigneeKey, entry)
    }
  }

  byAssigneeMap.set('__unassigned__', unassigned)
  byAssigneeMap.set('sin asignar', unassigned)
  byAssigneeMap.set('sin-responsable', unassigned)

  return {
    hasQaColumns,
    isReincidenceColumnInCsv,
    areBothQaDateColumnsInCsv,
    isImpactColumnInCsv,
    byAssignee,
    byAssigneeMap,
    unassigned,
  }
}

const VISIBLE_QA_START_KEYS = Object.freeze([
  'qaStartDate',
  'Fecha Inicio QA',
  'Inicio QA',
  'Fecha de inicio de QA',
  'Fecha de Inicio QA',
  'Fecha inicio QA',
])
const VISIBLE_QA_END_KEYS = Object.freeze([
  'qaEndDate',
  'Fecha Fin QA',
  'Fin QA',
  'Fecha de fin de QA',
  'Fecha de Fin QA',
  'Fecha fin QA',
])
const VISIBLE_QA_REINCIDENCE_KEYS = Object.freeze([
  'qaReincidenceCount',
  'Reincidencia Bug QA',
  'Reincidencia Bugs QA',
  'Reincidencia QA',
  'Reincidencias QA',
])

function readFirstPopulatedKey(row, candidateKeys) {
  for (const key of candidateKeys) {
    const value = row?.[key]
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return value
    }
  }
  return null
}

function measureQaTimingDays(bugRow) {
  const startDate = parseClickUpDate(readFirstPopulatedKey(bugRow, VISIBLE_QA_START_KEYS))
  const endDate = parseClickUpDate(readFirstPopulatedKey(bugRow, VISIBLE_QA_END_KEYS))
  if (!startDate || !endDate) return null
  if (endDate.getTime() < startDate.getTime()) return 0
  return round((endDate.getTime() - startDate.getTime()) / MS_PER_DAY, 1)
}

function readReincidenceCount(bugRow) {
  const raw = readFirstPopulatedKey(bugRow, VISIBLE_QA_REINCIDENCE_KEYS)
  if (raw === null) {
    return bugRow && Object.prototype.hasOwnProperty.call(bugRow, 'qaReincidenceCount')
      ? 0
      : null
  }
  const parsed = Number.parseInt(String(raw).replace(/[^\d-]/g, ''), 10)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null
}

export function calculateVisibleQaIndicators(bugRows = []) {
  const safeRows = Array.isArray(bugRows) ? bugRows : []
  const timingSamples = []
  let reincidenceEvaluated = 0
  let reopenedCount = 0

  for (const bugRow of safeRows) {
    const days = measureQaTimingDays(bugRow)
    if (days !== null) timingSamples.push(days)

    const reincidence = readReincidenceCount(bugRow)
    if (reincidence === null) continue
    reincidenceEvaluated += 1
    if (reincidence >= 2) reopenedCount += 1
  }

  return {
    timing: {
      hasSourceData: timingSamples.length > 0,
      evaluatedCount: timingSamples.length,
      averageDays: timingSamples.length > 0 ? round(meanBy(timingSamples), 1) : 0,
    },
    reopened: {
      hasSourceData: reincidenceEvaluated > 0,
      evaluatedCount: reincidenceEvaluated,
      reopenedCount,
    },
  }
}
