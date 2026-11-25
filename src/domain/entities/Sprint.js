/**
 * ============================================================================
 * Entidad de Dominio: Sprint.js
 * Capa: Domain / Entities
 * Descripción:
 *   Modela la entidad pura de Sprint perteneciente a un producto del portafolio,
 *   incluyendo metadatos de persistencia e hidratación para Cloud Firestore
 *   (`clickupUrl`, `executiveWeeklySummary`, `weeklySnapshots` y dataset comprimido).
 *   Cumple con estándares SonarQube (complejidad cognitiva < 15, cero dependencias UI).
 * ============================================================================
 */

import { SPRINT_STATUS } from '../constants/sprintConstants.js'

export { SPRINT_STATUS }

const FORBIDDEN_SPRINT_FIRESTORE_ROOT_KEYS = new Set([
  'prunedRows',
  'rows',
  'rawRows',
  'rawCsv',
  'csvRaw',
  'rawCsvText',
  'Task Content',
  'Latest Comment',
  'openAfterSave',
  'skipDeveloperSync',
  'compressedDatasetLength',
  'syncError',
  'syncErrorCode',
  'isCrossSquadOverride',
  'detectedOriginSquadName',
  'detectedOriginSquadId',
  'previousRowsSnapshot',
])

/**
 * Valida si una cadena corresponde a un estado de sprint reconocido.
 * @param {string} status - Cadena con el estado
 * @returns {boolean} Verdadero si es un estado válido
 */
export function isValidSprintStatus(status) {
  if (!status || typeof status !== 'string') return false
  const lower = status.toLowerCase()
  return Object.values(SPRINT_STATUS).includes(lower)
}

/**
 * Normaliza y acota el porcentaje de progreso entre 0 y 100.
 * @param {number|string} value - Valor numérico o convertible
 * @returns {number} Entero entre 0 y 100
 */
export function sanitizeProgress(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 0
  return Math.max(0, Math.min(100, Math.round(parsed)))
}

function normalizeExecutiveSummaryField(rawSummary) {
  if (!rawSummary || typeof rawSummary !== 'object' || Array.isArray(rawSummary)) {
    return null
  }
  return { ...rawSummary }
}

function normalizeWeeklySnapshotsField(rawSnapshots) {
  if (!Array.isArray(rawSnapshots)) return []
  return rawSnapshots
    .filter((snap) => snap && typeof snap === 'object')
    .map((snap) => ({ ...snap }))
}

function resolveOptionalMetadataFields(raw) {
  const resolvedExportType = String(
    raw.csvExportType ?? raw.exportType ?? raw.ingestionAuditSummary?.exportType ?? ''
  )
  const optional = {
    clickupUrl: String(raw.clickupUrl ?? '').trim(),
    executiveWeeklySummary: normalizeExecutiveSummaryField(raw.executiveWeeklySummary),
    weeklySnapshots: normalizeWeeklySnapshotsField(raw.weeklySnapshots),
    hasCsvDataset: Boolean(raw.hasCsvDataset),
    detectedSprintName: String(raw.detectedSprintName ?? ''),
    csvExportType: resolvedExportType,
    exportType: resolvedExportType,
    csvColumnCount: Number.isFinite(Number(raw.csvColumnCount)) ? Number(raw.csvColumnCount) : 0,
    ingestionAuditSummary:
      raw.ingestionAuditSummary && typeof raw.ingestionAuditSummary === 'object'
        ? { ...raw.ingestionAuditSummary }
        : null,
    rowCount: Number.isFinite(Number(raw.rowCount)) ? Number(raw.rowCount) : 0,
    compressedDatasetBase64:
      typeof raw.compressedDatasetBase64 === 'string' && raw.compressedDatasetBase64.length > 0
        ? raw.compressedDatasetBase64
        : null,
    csvTelemetry:
      raw.csvTelemetry && typeof raw.csvTelemetry === 'object' ? { ...raw.csvTelemetry } : null,
    lastCsvUpdatedAt: raw.lastCsvUpdatedAt ? String(raw.lastCsvUpdatedAt) : null,
    lastReconciliationSummary: raw.lastReconciliationSummary
      ? String(raw.lastReconciliationSummary)
      : null,
  }

  if (typeof raw.sortIndex === 'number' && Number.isFinite(raw.sortIndex)) {
    optional.sortIndex = raw.sortIndex
  }
  if (raw.updatedAt) {
    optional.updatedAt = String(raw.updatedAt)
  }
  return optional
}

/**
 * Crea una entidad inmutable de Sprint validando reglas de negocio y preservando
 * íntegramente `clickupUrl`, `executiveWeeklySummary` y `weeklySnapshots`.
 *
 * @param {Object} raw - Datos crudos del Sprint
 * @returns {Readonly<Object>} Entidad Sprint inmutable
 */
export function createSprint(raw = {}) {
  const cleanName = String(raw.name ?? raw.detectedSprintName ?? '').trim()
  if (!cleanName) {
    throw new Error('El nombre del sprint es obligatorio.')
  }

  const cleanProductId = String(raw.productId ?? '').trim()
  if (!cleanProductId) {
    throw new Error('El identificador del proyecto (productId) es obligatorio.')
  }

  const rawStatus = String(raw.status ?? '').trim().toLowerCase()
  const status = isValidSprintStatus(rawStatus) ? rawStatus : SPRINT_STATUS.PLANNED
  const optionalMeta = resolveOptionalMetadataFields(raw)

  return Object.freeze({
    id: String(raw.id ?? `sprint-${Date.now()}`),
    productId: cleanProductId,
    name: cleanName,
    status,
    startDate: String(raw.startDate ?? ''),
    endDate: String(raw.endDate ?? ''),
    durationDays: Number.isFinite(Number(raw.durationDays)) ? Number(raw.durationDays) : 14,
    durationText: String(raw.durationText ?? ''),
    dayText: String(raw.dayText ?? ''),
    goal: String(raw.goal ?? raw.description ?? ''),
    description: String(raw.description ?? raw.goal ?? ''),
    progress: sanitizeProgress(raw.progress),
    metrics: Object.freeze(raw.metrics ? { ...raw.metrics } : {}),
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
    ...optionalMeta,
  })
}

/**
 * Serializa de forma limpia un objeto Sprint o actualización parcial hacia Cloud Firestore,
 * eliminando filas crudas y valores `undefined` pero garantizando la conservación de
 * `clickupUrl`, `executiveWeeklySummary` y `weeklySnapshots`.
 *
 * @param {Object} input
 * @param {boolean} [isRoot=true]
 * @returns {Object}
 */
export function sprintToFirestore(input, isRoot = true) {
  if (Array.isArray(input)) {
    return input
      .filter((item) => item !== undefined)
      .map((item) =>
        item && typeof item === 'object' ? sprintToFirestore(item, false) : item
      )
  }

  if (!input || typeof input !== 'object' || input instanceof Date) {
    return input
  }

  const sanitized = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue
    if (isRoot && FORBIDDEN_SPRINT_FIRESTORE_ROOT_KEYS.has(key)) continue
    if (key === 'exportType' && value === null) {
      sanitized[key] = ''
      continue
    }
    sanitized[key] =
      value && typeof value === 'object' ? sprintToFirestore(value, false) : value
  }
  return sanitized
}

/**
 * Hidrata un documento proveniente de Cloud Firestore (`sprints/{docId}`) hacia un
 * registro plano de Sprint sin descartar jamás `executiveWeeklySummary`, `weeklySnapshots`,
 * `clickupUrl`, `metrics` ni `compressedDatasetBase64`.
 *
 * @param {string} docId
 * @param {Object} [data={}]
 * @returns {Object}
 */
export function sprintFromFirestore(docId, data = {}) {
  const safeData = data && typeof data === 'object' ? data : {}
  const resolvedId = String(docId || safeData.id || '').trim()
  const optionalMeta = resolveOptionalMetadataFields(safeData)

  return {
    ...safeData,
    id: resolvedId,
    productId: String(safeData.productId ?? '').trim(),
    name: String(safeData.name ?? safeData.detectedSprintName ?? '').trim(),
    status: isValidSprintStatus(safeData.status)
      ? String(safeData.status).toLowerCase()
      : SPRINT_STATUS.PLANNED,
    startDate: String(safeData.startDate ?? ''),
    endDate: String(safeData.endDate ?? ''),
    progress: sanitizeProgress(safeData.progress),
    metrics: safeData.metrics && typeof safeData.metrics === 'object' ? { ...safeData.metrics } : {},
    ...optionalMeta,
  }
}
