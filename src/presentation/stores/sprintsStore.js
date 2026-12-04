/**
 * ============================================================================
 * Store de Pinia: sprintsStore.js
 * Capa: Presentation / Stores
 * Descripción:
 *   Gestiona el estado reactivo de Sprints por producto del Portafolio.
 *   - Sincronización con Cloud Firestore (colección `sprints`).
 *   - Persistencia local en LocalStorage (`epic_sprints_v1`).
 *   - Cero datos cableados ni semilla: solo existen los sprints creados por el usuario.
 *   - Creación, actualización, purga total DEV (`0 Sprints`) y eliminación dinámica.
 * ============================================================================
 */

import { ref, toRaw, watch } from 'vue'
import { defineStore } from 'pinia'
import { FirestorePortfolioRepository } from '../../infrastructure/firebase/FirestorePortfolioRepository.js'
import {
  compressForLocalCache,
  decompressFromFirestore,
  decompressFromLocalCache
} from '../../infrastructure/compression/PayloadCompressionService.js'
import { reprocessStoredSprintRows } from '../../infrastructure/csv/CsvIngestionAdapter.js'
import { runAllAdvancedMetrics } from '../../application/metrics/MetricsEngineOrchestrator.js'
import { normalizePersonName, splitAssignees } from '../../domain/entities/User.js'
import { useUsersStore } from './usersStore.js'
import { buildSprintIdentitySignature } from '../../application/utils/sprintTitleFormatter.js'
import { sprintFromFirestore } from '../../domain/entities/Sprint.js'
import {
  appendSprintWeeklySnapshot,
  buildCompactWeeklySnapshot,
  computeSprintExecutiveWeeklySummary,
  isUpToDateExecutiveSummary,
  validateClickUpAuditUrl
} from '../../application/services/PortfolioWeeklyExecutiveService.js'

const backfilledExecutiveSummaryIds = new Set()
const remoteOutdatedSummaryIds = new Set()

/**
 * Extrae los desarrolladores de un Sprint desde todas las variantes de la columna
 * `Assignee` de las filas del CSV de ese Sprint, garantizando `totalTasks > 0`.
 *
 * @param {Array<Object>} rows - Filas del CSV del Sprint
 * @returns {Array<{ name: string, totalTasks: number }>}
 */
export function extractSprintDevelopersFromCsvRows(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return []
  const validRows = rows.filter((r) => r && typeof r === 'object')
  const officialRows = validRows.filter(
    (r) =>
      r.isForeignSquadTask !== true &&
      r.isOfficialSprintTask !== false &&
      r.incongruenceType !== 'INFILTRACION_SQUAD_EXTERNO' &&
      r.incongruenceType !== 'TAREA_ARCHIVADA'
  )
  const effectiveRows = officialRows

  const datasetApproverNorms = new Set()
  const soloAssignedNorms = new Set()

  for (const row of effectiveRows) {
    const rawApproverCell =
      row['Aprobador MR (users)'] ??
      row['Aprobador MR'] ??
      row['Aprobador'] ??
      row.approver ??
      ''
    for (const ap of splitAssignees(rawApproverCell)) {
      const normAp = normalizePersonName(ap)
      if (normAp && normAp !== 'sin asignar' && normAp !== 'sin responsable') {
        datasetApproverNorms.add(normAp)
      }
    }

    const isContainerEpic =
      Boolean(row.hasSubtasksInCsv) &&
      (row.isEpic === true || row.agileTaskType === 'Épica / Hito')
    if (isContainerEpic) continue

    const rawAssignee =
      row.assigneeInherited === true
        ? ''
        : row['Assignee'] ??
        row['Assignees'] ??
        row.assignee ??
        row.assignees ??
        row.developer ??
        row.assignedTo ??
        (Array.isArray(row.allAssignees) && row.allAssignees.length > 0 ? row.allAssignees : null) ??
        row.primaryAssignee ??
        row['Personas asignadas'] ??
        ''
    const named = splitAssignees(rawAssignee).filter(
      (a) => a && a !== 'Sin asignar' && a !== 'Sin responsable'
    )
    if (named.length === 1) {
      const normSolo = normalizePersonName(named[0])
      if (normSolo) soloAssignedNorms.add(normSolo)
    }
  }

  const counterByNorm = new Map()

  for (const row of effectiveRows) {
    const isContainerEpic =
      Boolean(row.hasSubtasksInCsv) &&
      (row.isEpic === true || row.agileTaskType === 'Épica / Hito')
    const hasOwnMinutes =
      Number(row.effectiveTimeLoggedMinutes ?? row.timeLoggedMinutes ?? 0) > 0
    if (isContainerEpic && !hasOwnMinutes) continue

    const rawAssignee =
      row.assigneeInherited === true
        ? ''
        : row['Assignee'] ??
        row['Assignees'] ??
        row.assignee ??
        row.assignees ??
        row.developer ??
        row.assignedTo ??
        (Array.isArray(row.allAssignees) && row.allAssignees.length > 0 ? row.allAssignees : null) ??
        row.primaryAssignee ??
        row['Personas asignadas'] ??
        ''
    const assignees = splitAssignees(rawAssignee).filter(
      (a) => a && a !== 'Sin asignar' && a !== 'Sin responsable'
    )

    const rawApproverCell =
      row['Aprobador MR (users)'] ??
      row['Aprobador MR'] ??
      row['Aprobador'] ??
      row.approver ??
      ''
    const rowApprovers = splitAssignees(rawApproverCell)
      .map((a) => normalizePersonName(a))
      .filter((a) => a && a !== 'sin asignar' && a !== 'sin responsable')

    for (const devName of assignees) {
      const clean = String(devName || '').trim()
      if (!clean || clean === 'Sin asignar' || clean === 'Sin responsable') continue
      const norm = normalizePersonName(clean)
      if (!norm || norm === 'sin asignar' || norm === 'sin responsable') continue
      if (assignees.length > 1 && rowApprovers.includes(norm)) continue
      if (
        assignees.length > 1 &&
        rowApprovers.length === 0 &&
        datasetApproverNorms.has(norm) &&
        !soloAssignedNorms.has(norm)
      ) {
        continue
      }

      if (!counterByNorm.has(norm)) {
        counterByNorm.set(norm, { name: clean, totalTasks: 1 })
      } else {
        counterByNorm.get(norm).totalTasks += 1
      }
    }
  }

  return Array.from(counterByNorm.values()).filter((dev) => dev.totalTasks > 0)
}

function resolveCsvRowsForSprintSync(sprintId, directRows, compressedDatasetBase64) {
  if (Array.isArray(directRows) && directRows.length > 0) {
    return directRows
  }
  try {
    if (sprintId && typeof localStorage !== 'undefined') {
      const cachedUtf16 = localStorage.getItem(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${sprintId}`)
      if (cachedUtf16) {
        const decompressed = decompressFromLocalCache(cachedUtf16)
        if (decompressed && Array.isArray(decompressed.prunedRows) && decompressed.prunedRows.length > 0) {
          return decompressed.prunedRows
        }
      }
    }
    if (compressedDatasetBase64) {
      const unpacked = decompressFromFirestore(compressedDatasetBase64)
      if (unpacked && Array.isArray(unpacked.prunedRows) && unpacked.prunedRows.length > 0) {
        return unpacked.prunedRows
      }
    }
  } catch { }
  return []
}

const LOCAL_STORAGE_SPRINTS_KEY = 'epic_sprints_v1'
const LOCAL_CACHE_SPRINT_KEY_PREFIX = 'epic_v1_sprint_utf16:'
const LOCAL_STORAGE_SPRINTS_FLUSHED_AT_KEY = 'epic_v1_sprints_flushed_at'
const LOCAL_STORAGE_CROSS_SQUAD_AUTH_KEY = 'epic_v1_cross_squad_permissions'

function readLastSprintsFlushTimestampMs() {
  try {
    if (typeof localStorage === 'undefined') return 0
    const raw = localStorage.getItem(LOCAL_STORAGE_SPRINTS_FLUSHED_AT_KEY)
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  } catch {
    return 0
  }
}

/**
 * Valida que una entidad Sprint no sea un registro demo, mock, semilla ni un
 * documento residual previo al último `Refrescar Caché DEV`.
 *
 * @param {Object} s - Entidad Sprint candidata
 * @param {number} [flushedAtMs=0] - Marca de tiempo del último flush DEV
 * @returns {boolean}
 */
function isLegitimateUserSprint(s, flushedAtMs = 0) {
  if (!s || !s.id) return false
  const strId = String(s.id)
  if (
    s.isDefaultDemo ||
    s.isSeed ||
    s.isMock ||
    strId.startsWith('demo-') ||
    strId.startsWith('seed-') ||
    strId.startsWith('mock-') ||
    (strId.startsWith('epic-sprint-') && !Boolean(s.hasCsvDataset))
  ) {
    return false
  }

  if (flushedAtMs > 0) {
    const createdMs = s.createdAt ? Date.parse(s.createdAt) : NaN
    if (!Number.isFinite(createdMs) || createdMs <= flushedAtMs) {
      return false
    }
  }

  return true
}

let rehydrateMetricsExecutionCount = 0

export function getRehydrateMetricsExecutionCount() {
  return rehydrateMetricsExecutionCount
}

export function resetRehydrateMetricsExecutionCount() {
  rehydrateMetricsExecutionCount = 0
}

/**
 * Re-evalúa en caliente las filas CSV almacenadas de un Sprint y sobreescribe
 * cualquier resumen congelado (`metrics`, `progress`, `rowCount`) con las reglas vigentes.
 *
 * @param {Object} sprint - Entidad Sprint
 * @returns {boolean} `true` si las métricas fueron actualizadas
 */
export function rehydrateSprintSummaryMetricsInPlace(sprint) {
  if (!sprint || !sprint.id || !sprint.hasCsvDataset) return false
  rehydrateMetricsExecutionCount += 1

  try {
    let rawRows = null
    let savedAudit = null
    let sprintLabel = sprint.detectedSprintName || sprint.name || sprint.id

    if (typeof localStorage !== 'undefined') {
      const cachedUtf16 = localStorage.getItem(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${sprint.id}`)
      if (cachedUtf16) {
        const decompressed = decompressFromLocalCache(cachedUtf16)
        if (decompressed && Array.isArray(decompressed.prunedRows) && decompressed.prunedRows.length > 0) {
          rawRows = decompressed.prunedRows
          savedAudit = decompressed.ingestionAudit || null
          sprintLabel = decompressed.sprintName || sprintLabel
        }
      }
    }

    if (!rawRows && sprint.compressedDatasetBase64) {
      const unpacked = decompressFromFirestore(sprint.compressedDatasetBase64)
      if (unpacked && Array.isArray(unpacked.prunedRows) && unpacked.prunedRows.length > 0) {
        rawRows = unpacked.prunedRows
        savedAudit = unpacked.ingestionAudit || null
        sprintLabel = unpacked.sprintName || sprintLabel
      }
    }

    if (!rawRows || rawRows.length === 0) return false

    const freshRows = reprocessStoredSprintRows(rawRows, {
      targetSprintName: sprintLabel,
      previousAudit: savedAudit,
      squadId: sprint.productId,
      productId: sprint.productId
    })
    if (freshRows.length === 0) return false

    const resolvedAudit = freshRows.ingestionAudit || savedAudit || null

    // Persistir las filas re-hidratadas en el caché local UTF-16 para lectura en 0ms
    if (typeof localStorage !== 'undefined') {
      try {
        const utf16 = compressForLocalCache({
          sprintId: sprint.id,
          sprintName: sprintLabel,
          prunedRows: freshRows,
          ingestionAudit: resolvedAudit
        })
        if (utf16) {
          localStorage.setItem(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${sprint.id}`, utf16)
        }
      } catch { }
    }

    const advanced = runAllAdvancedMetrics(freshRows, {
      sprintId: sprint.id,
      sprintName: sprintLabel,
      squadId: sprint.productId,
      productId: sprint.productId
    })
    const execSummary = advanced?.executiveSummary || {}

    const nextProgress = Math.min(
      100,
      Math.max(0, Math.round(Number(execSummary.completionRatePercent || 0)))
    )
    const nextMetrics = {
      total: freshRows.length,
      totalSubtitle: `${Number(execSummary.completedTasksCount || 0)} completadas`,
      qa: Number(execSummary.totalBugsCount || 0),
      qaSubtitle: 'Bugs detectados',
      gitFlow: `${Number(execSummary.netCleanWeightedPoints || 0)} pts`,
      gitFlowSubtitle: `${Number(execSummary.weightedEffectivenessPercent || 0)}% efectividad`,
      velocity: Number(execSummary.approvedWeightedPoints || 0)
    }

    const nextExportType = resolvedAudit?.exportType || sprint.csvExportType || ''
    const nextColumnCount = Number(
      resolvedAudit?.rawColumnCount || sprint.csvColumnCount || 0
    )
    const nextAuditSummary = resolvedAudit
      ? {
        exportType: resolvedAudit.exportType || '',
        rawColumnCount: Number(resolvedAudit.rawColumnCount || 0),
        canonicalTotalCount: Number(resolvedAudit.canonicalTotalCount || 42),
        canonicalMatchedCount: Number(resolvedAudit.canonicalMatchedCount || 0),
        detectedHeaders: Array.isArray(resolvedAudit.detectedHeaders)
          ? resolvedAudit.detectedHeaders
          : [],
        missingCanonicalHeaders: Array.isArray(resolvedAudit.missingCanonicalHeaders)
          ? resolvedAudit.missingCanonicalHeaders
          : [],
        validRowCount: Number(resolvedAudit.validRowCount || freshRows.length),
        rawRowCount: Number(resolvedAudit.rawRowCount || freshRows.length)
      }
      : sprint.ingestionAuditSummary || null

    const changed =
      sprint.progress !== nextProgress ||
      sprint.rowCount !== freshRows.length ||
      sprint.csvExportType !== nextExportType ||
      sprint.csvColumnCount !== nextColumnCount ||
      (!sprint.ingestionAuditSummary && Boolean(nextAuditSummary)) ||
      sprint.metrics?.total !== nextMetrics.total ||
      sprint.metrics?.totalSubtitle !== nextMetrics.totalSubtitle ||
      sprint.metrics?.qa !== nextMetrics.qa ||
      sprint.metrics?.gitFlow !== nextMetrics.gitFlow ||
      sprint.metrics?.gitFlowSubtitle !== nextMetrics.gitFlowSubtitle ||
      sprint.metrics?.velocity !== nextMetrics.velocity

    sprint.rowCount = freshRows.length
    sprint.progress = nextProgress
    sprint.csvExportType = nextExportType
    sprint.exportType = nextExportType
    sprint.csvColumnCount = nextColumnCount
    sprint.ingestionAuditSummary = nextAuditSummary
    sprint.metrics = nextMetrics
    sprint.executiveWeeklySummary = computeSprintExecutiveWeeklySummary({
      sprint: {
        ...sprint,
        rowCount: freshRows.length,
        progress: nextProgress,
        csvExportType: nextExportType,
        csvColumnCount: nextColumnCount,
        ingestionAuditSummary: nextAuditSummary,
        metrics: nextMetrics
      },
      rows: freshRows,
      audit: resolvedAudit
    })

    return changed
  } catch (err) {
    console.warn('Error re-hidratando métricas de sprint en caliente:', err)
    return false
  }
}

function readLocalSprints() {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(LOCAL_STORAGE_SPRINTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      const flushedAtMs = readLastSprintsFlushTimestampMs()
      let wasModified = false
      const clean = parsed
        .filter((s) => isLegitimateUserSprint(s, flushedAtMs))
        .map((s) => {
          if (!s.metrics) {
            s.metrics = {}
          }
          if (!s.hasCsvDataset) {
            if (s.metrics.total !== 0 || s.metrics.totalSubtitle !== 'Por definir') {
              s.metrics.total = 0
              s.metrics.totalSubtitle = 'Por definir'
              wasModified = true
            }
            if (s.metrics.qa !== 0 || s.metrics.qaSubtitle !== 'Por definir') {
              s.metrics.qa = 0
              s.metrics.qaSubtitle = 'Por definir'
              wasModified = true
            }
            if (
              s.metrics.gitFlow !== '0 pts' ||
              s.metrics.gitFlowSubtitle !== 'Por definir' ||
              s.metrics.velocity !== 0
            ) {
              s.metrics.gitFlow = '0 pts'
              s.metrics.gitFlowSubtitle = 'Por definir'
              s.metrics.velocity = 0
              wasModified = true
            }
          }
          if (
            s.id &&
            s.compressedDatasetBase64 &&
            typeof localStorage !== 'undefined' &&
            !localStorage.getItem(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${s.id}`)
          ) {
            try {
              const unpackedLegacy = decompressFromFirestore(s.compressedDatasetBase64)
              if (unpackedLegacy && Array.isArray(unpackedLegacy.prunedRows)) {
                const migratedUtf16 = compressForLocalCache({
                  sprintId: s.id,
                  sprintName: s.name || s.detectedSprintName || unpackedLegacy.sprintName || s.id,
                  exportFormat:
                    s.csvExportType ||
                    s.exportType ||
                    unpackedLegacy.exportFormat ||
                    unpackedLegacy.ingestionAudit?.exportType ||
                    'SOLO_VISIBLES',
                  prunedRows: unpackedLegacy.prunedRows,
                  columnAvailability: unpackedLegacy.columnAvailability || {},
                  newlyDetectedColumns: unpackedLegacy.newlyDetectedColumns || [],
                  ingestionAudit: unpackedLegacy.ingestionAudit || s.ingestionAuditSummary || null
                })
                if (migratedUtf16) {
                  localStorage.setItem(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${s.id}`, migratedUtf16)
                }
              }
            } catch {
              // Ignorar si el payload legado no es descomprimible
            }
          }
          if (s.hasCsvDataset && !(Number(s.metrics?.total) > 0)) {
            if (rehydrateSprintSummaryMetricsInPlace(s)) {
              wasModified = true
            }
          }
          if (!s.name && s.detectedSprintName && String(s.detectedSprintName).trim()) {
            s.name = String(s.detectedSprintName).trim()
            wasModified = true
          }
          if (!s.createdAt) {
            s.createdAt = new Date().toISOString()
            wasModified = true
          }
          return s
        })
      if (clean.length !== parsed.length || wasModified) {
        writeLocalSprints(clean)
      }
      return clean
    }
    return []
  } catch {
    return []
  }
}

function toLightweightLocalSprintRecord(s) {
  if (!s || typeof s !== 'object') return s
  const {
    compressedDatasetBase64,
    prunedRows: _prunedRows,
    rawRows: _rawRows,
    rows: _rows,
    rawCsv: _rawCsv,
    csvRaw: _csvRaw,
    rawCsvText: _rawCsvText,
    ...lightMeta
  } = s

  const cleanMeta = { ...lightMeta }
  if (typeof compressedDatasetBase64 === 'string' && compressedDatasetBase64.length > 0) {
    cleanMeta.compressedDatasetLength = compressedDatasetBase64.length
  } else if (Number(s.compressedDatasetLength) > 0) {
    cleanMeta.compressedDatasetLength = Number(s.compressedDatasetLength)
  }
  return cleanMeta
}

function isStorageQuotaError(err) {
  if (!err) return false
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014 ||
    /quota/i.test(String(err.message || err.name || ''))
  )
}

function getOldestSprintUtf16KeysForEviction(referenceSprints = []) {
  if (typeof localStorage === 'undefined') return []
  const sprintAgeMap = new Map()
  if (Array.isArray(referenceSprints)) {
    for (const s of referenceSprints) {
      if (!s?.id) continue
      const ts =
        Date.parse(s.lastCsvUpdatedAt || s.updatedAt || s.createdAt || '') || 0
      sprintAgeMap.set(String(s.id), ts)
    }
  }

  const candidates = []
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i)
    if (key && key.startsWith(LOCAL_CACHE_SPRINT_KEY_PREFIX)) {
      const id = key.slice(LOCAL_CACHE_SPRINT_KEY_PREFIX.length)
      const age = sprintAgeMap.has(id) ? sprintAgeMap.get(id) : -1
      candidates.push({ key, age, index: i })
    }
  }

  candidates.sort((a, b) => (a.age !== b.age ? a.age - b.age : a.index - b.index))
  return candidates.map((c) => c.key)
}

export function writeLocalSprints(list = []) {
  if (typeof localStorage === 'undefined') return
  const lightweightList = (Array.isArray(list) ? list : []).map(toLightweightLocalSprintRecord)
  const serialized = JSON.stringify(lightweightList)

  try {
    localStorage.setItem(LOCAL_STORAGE_SPRINTS_KEY, serialized)
  } catch (e) {
    if (isStorageQuotaError(e)) {
      const keysToEvict = getOldestSprintUtf16KeysForEviction(lightweightList)
      for (const oldCacheKey of keysToEvict) {
        try {
          localStorage.removeItem(oldCacheKey)
          localStorage.setItem(LOCAL_STORAGE_SPRINTS_KEY, serialized)
          return
        } catch (retryErr) {
          if (!isStorageQuotaError(retryErr)) {
            console.warn('Error guardando sprints en localStorage tras liberar caché UTF-16:', retryErr)
            return
          }
        }
      }
    }
    console.warn('Error guardando sprints en localStorage:', e)
  }
}

const FORBIDDEN_FIRESTORE_SPRINT_ROOT_KEYS = new Set([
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
  'previousRowsSnapshot'
])

function sanitizeSprintObjectForFirestore(input, isRoot = true) {
  if (Array.isArray(input)) {
    return input
      .filter((item) => item !== undefined)
      .map((item) =>
        item && typeof item === 'object'
          ? sanitizeSprintObjectForFirestore(item, false)
          : item
      )
  }
  if (!input || typeof input !== 'object' || input instanceof Date) {
    return input
  }

  const out = {}
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue
    if (isRoot && FORBIDDEN_FIRESTORE_SPRINT_ROOT_KEYS.has(k)) continue
    if (k === 'exportType' && v === null) {
      out[k] = ''
      continue
    }
    out[k] =
      v && typeof v === 'object' ? sanitizeSprintObjectForFirestore(v, false) : v
  }
  return out
}

function canReuseInMemorySprintMetrics(existingSprint, incomingSprint) {
  if (!existingSprint || !incomingSprint) return false
  if (!(Number(existingSprint.metrics?.total) > 0)) return false

  const prevUpdated = String(existingSprint.lastCsvUpdatedAt || '')
  const nextUpdated = String(incomingSprint.lastCsvUpdatedAt || '')
  if (prevUpdated !== nextUpdated) return false

  const prevB64 = existingSprint.compressedDatasetBase64
  const nextB64 = incomingSprint.compressedDatasetBase64

  if (typeof prevB64 === 'string' && typeof nextB64 === 'string') {
    return prevB64 === nextB64
  }
  if (!prevB64 && !nextB64) {
    return true
  }
  if (
    !prevB64 &&
    Number(existingSprint.compressedDatasetLength) > 0 &&
    typeof nextB64 === 'string'
  ) {
    return (
      Boolean(prevUpdated) &&
      Number(existingSprint.compressedDatasetLength) === nextB64.length
    )
  }
  return false
}

let latestNonReactiveSprintsSnapshot = []

/**
 * Devuelve una instantánea plana NO reactiva de los sprints en memoria (`O(1)`),
 * evitando suscribir propiedades `computed` externas (ej. `usersStore.getAllKeysForSprint`)
 * a mutaciones profundas de `sprintsStore.sprints`.
 *
 * @returns {Array<Object>}
 */
export function getNonReactiveSprintsSnapshot() {
  return latestNonReactiveSprintsSnapshot
}

function buildInitialExecutiveSummaryForSprint(
  rawSprint,
  sprintId,
  finalSprintName,
  hasCsvDataset,
  resolvedExportType,
  sanitizedAuditSummary
) {
  if (isUpToDateExecutiveSummary(rawSprint?.executiveWeeklySummary)) {
    return sanitizeSprintObjectForFirestore(rawSprint.executiveWeeklySummary, false)
  }

  const candidateRows = hasCsvDataset
    ? resolveCsvRowsForSprintSync(
        sprintId,
        rawSprint?.prunedRows || rawSprint?.rows,
        rawSprint?.compressedDatasetBase64
      )
    : []

  const computed = computeSprintExecutiveWeeklySummary({
    sprint: {
      ...rawSprint,
      id: sprintId,
      name: finalSprintName,
      hasCsvDataset,
      csvExportType: resolvedExportType,
      csvColumnCount: hasCsvDataset ? Number(rawSprint?.csvColumnCount || 0) : 0,
      ingestionAuditSummary: sanitizedAuditSummary
    },
    rows: candidateRows.length > 0 ? candidateRows : null,
    audit: sanitizedAuditSummary
  })

  return sanitizeSprintObjectForFirestore(computed, false)
}

function enrichSprintUpdatesWithExecutiveMetadata({
  sprintsList,
  cleanSprintId,
  rawFinalUpdates,
  incomingRows,
  previousRowsSnapshot
}) {
  const existingSprint = Array.isArray(sprintsList)
    ? sprintsList.find((s) => s.id === cleanSprintId) || null
    : null

  if (rawFinalUpdates.clickupUrl !== undefined) {
    rawFinalUpdates.clickupUrl =
      validateClickUpAuditUrl(rawFinalUpdates.clickupUrl).normalizedUrl || ''
  }

  const hasIncomingCsvRefresh = Boolean(
    (Array.isArray(incomingRows) && incomingRows.length > 0) ||
      (rawFinalUpdates.lastCsvUpdatedAt &&
        rawFinalUpdates.lastCsvUpdatedAt !== existingSprint?.lastCsvUpdatedAt) ||
      (rawFinalUpdates.compressedDatasetBase64 &&
        rawFinalUpdates.compressedDatasetBase64 !== existingSprint?.compressedDatasetBase64)
  )

  if (!hasIncomingCsvRefresh) return

  if (existingSprint?.hasCsvDataset) {
    const prevRows =
      Array.isArray(previousRowsSnapshot) && previousRowsSnapshot.length > 0
        ? previousRowsSnapshot
        : null
    const prevSummary = prevRows
      ? computeSprintExecutiveWeeklySummary({
          sprint: existingSprint,
          rows: prevRows,
          audit: existingSprint.ingestionAuditSummary || null
        })
      : existingSprint.executiveWeeklySummary?.hasHydratedRows
        ? existingSprint.executiveWeeklySummary
        : computeSprintExecutiveWeeklySummary({
            sprint: existingSprint,
            rows: resolveCsvRowsForSprintSync(
              cleanSprintId,
              null,
              existingSprint.compressedDatasetBase64
            ),
            audit: existingSprint.ingestionAuditSummary || null
          })

    const snapshot = buildCompactWeeklySnapshot(existingSprint, prevSummary)
    rawFinalUpdates.weeklySnapshots = appendSprintWeeklySnapshot(
      existingSprint.weeklySnapshots,
      snapshot
    )
  }

  const nextRows = resolveCsvRowsForSprintSync(
    cleanSprintId,
    incomingRows,
    rawFinalUpdates.compressedDatasetBase64 || existingSprint?.compressedDatasetBase64
  )
  const mergedSprintMeta = {
    ...(existingSprint || {}),
    ...rawFinalUpdates,
    id: cleanSprintId
  }
  rawFinalUpdates.executiveWeeklySummary = sanitizeSprintObjectForFirestore(
    computeSprintExecutiveWeeklySummary({
      sprint: mergedSprintMeta,
      rows: nextRows.length > 0 ? nextRows : null,
      audit:
        rawFinalUpdates.ingestionAuditSummary ||
        existingSprint?.ingestionAuditSummary ||
        null
    }),
    false
  )
}

export const useSprintsStore = defineStore('sprints', () => {
  let repository = new FirestorePortfolioRepository()
  const sprints = ref(readLocalSprints())
  const isLoading = ref(false)
  const pendingDeletedSprintIds = new Set()
  const pendingWriteSprintIds = new Set()
  let unsubscribeSprints = null

  watch(
    sprints,
    (nextList) => {
      const rawList = toRaw(nextList)
      latestNonReactiveSprintsSnapshot = Array.isArray(rawList)
        ? rawList.map((item) => toRaw(item))
        : []
    },
    { immediate: true, flush: 'sync' }
  )

  function registerPendingWriteSprintIds(ids) {
    const rawList = Array.isArray(ids) ? ids : [ids]
    for (const item of rawList) {
      const cleanId = String(
        typeof item === 'object' && item !== null ? item.id : item || ''
      ).trim()
      if (cleanId) {
        pendingWriteSprintIds.add(cleanId)
      }
    }
  }

  function releasePendingWriteSprintId(id) {
    const cleanId = String(id || '').trim()
    if (cleanId) {
      pendingWriteSprintIds.delete(cleanId)
    }
  }

  function setRepository(customRepo) {
    if (customRepo && typeof customRepo === 'object') {
      repository = customRepo
    }
  }

  function persistLocally() {
    writeLocalSprints(sprints.value)
  }

  /**
   * Inicializa la suscripción en tiempo real a Firestore para sprints.
   * Garantiza fusión NO destructiva (preservando escrituras en vuelo `pendingWriteSprintIds`
   * y sprints con `syncError: true`) y omite re-hidratación síncrona redundante en el hilo principal.
   */
  function initRealtimeSubscription() {
    if (unsubscribeSprints) return

    try {
      unsubscribeSprints = repository.subscribeToSprints(
        (remoteSprints) => {
          if (Array.isArray(remoteSprints)) {
            const flushedAtMs = readLastSprintsFlushTimestampMs()
            const staleRemoteIds = []
            const existingById = new Map()
            for (const localItem of sprints.value) {
              if (localItem?.id) {
                existingById.set(String(localItem.id), localItem)
              }
            }

            const cleanRemote = remoteSprints
              .filter((s) => {
                if (s?.id && pendingDeletedSprintIds.has(String(s.id))) {
                  return false
                }
                const ok = isLegitimateUserSprint(s, flushedAtMs)
                if (!ok && s?.id) {
                  staleRemoteIds.push(String(s.id))
                }
                return ok
              })
              .map((rawRemote) => {
                const sprintId = String(rawRemote.id)
                const existingLocal = existingById.get(sprintId)
                const s =
                  existingLocal && pendingWriteSprintIds.has(sprintId)
                    ? { ...rawRemote, ...existingLocal }
                    : { ...rawRemote }

                if (!s.hasCsvDataset && s.metrics) {
                  if (s.metrics.total === 15 || s.metrics.total === 12 || s.metrics.total === 10) {
                    s.metrics.total = 0
                    s.metrics.totalSubtitle = '0 HUs planificadas'
                  }
                  if (s.metrics.gitFlow === '40 pts' || s.metrics.velocity === 40) {
                    s.metrics.gitFlow = '0 pts'
                    s.metrics.gitFlowSubtitle = 'Capacidad estimada'
                    s.metrics.velocity = 0
                  }
                } else if (s.hasCsvDataset) {
                  if (!isUpToDateExecutiveSummary(rawRemote.executiveWeeklySummary)) {
                    remoteOutdatedSummaryIds.add(sprintId)
                  }
                  if (canReuseInMemorySprintMetrics(existingLocal, s)) {
                    s.metrics = { ...existingLocal.metrics }
                    if (existingLocal.progress !== undefined) {
                      s.progress = existingLocal.progress
                    }
                    if (existingLocal.rowCount) {
                      s.rowCount = existingLocal.rowCount
                    }
                    if (!s.csvExportType && existingLocal.csvExportType) {
                      s.csvExportType = existingLocal.csvExportType
                    }
                    if (!s.csvColumnCount && existingLocal.csvColumnCount) {
                      s.csvColumnCount = existingLocal.csvColumnCount
                    }
                    if (!s.ingestionAuditSummary && existingLocal.ingestionAuditSummary) {
                      s.ingestionAuditSummary = existingLocal.ingestionAuditSummary
                    }
                    if (
                      !isUpToDateExecutiveSummary(s.executiveWeeklySummary) &&
                      existingLocal.executiveWeeklySummary
                    ) {
                      s.executiveWeeklySummary = existingLocal.executiveWeeklySummary
                    }
                    if (
                      (!Array.isArray(s.weeklySnapshots) || s.weeklySnapshots.length === 0) &&
                      Array.isArray(existingLocal.weeklySnapshots) &&
                      existingLocal.weeklySnapshots.length > 0
                    ) {
                      s.weeklySnapshots = existingLocal.weeklySnapshots
                    }
                    if (!s.clickupUrl && existingLocal.clickupUrl) {
                      s.clickupUrl = existingLocal.clickupUrl
                    }
                  } else {
                    rehydrateSprintSummaryMetricsInPlace(s)
                  }
                }
                if (
                  s.crossSquadAuthorized === undefined &&
                  typeof existingLocal?.crossSquadAuthorized === 'boolean'
                ) {
                  s.crossSquadAuthorized = existingLocal.crossSquadAuthorized
                }
                if (!s.name && s.detectedSprintName && String(s.detectedSprintName).trim()) {
                  s.name = String(s.detectedSprintName).trim()
                }
                return s
              })

            // Limpiar silenciosamente en Firestore cualquier documento residual previo al flush
            if (staleRemoteIds.length > 0 && typeof repository.deleteSprint === 'function') {
              for (const staleId of staleRemoteIds) {
                Promise.resolve(repository.deleteSprint(staleId)).catch(() => { })
              }
            }

            const remoteIdSet = new Set(cleanRemote.map((item) => String(item.id)))
            const preservedLocalSprints = sprints.value.filter((localSprint) => {
              if (!localSprint?.id) return false
              const localId = String(localSprint.id)
              if (remoteIdSet.has(localId)) return false
              if (pendingDeletedSprintIds.has(localId)) return false
              if (!isLegitimateUserSprint(localSprint, flushedAtMs)) return false
              return pendingWriteSprintIds.has(localId) || localSprint.syncError === true
            })

            sprints.value = [...preservedLocalSprints, ...cleanRemote]
            persistLocally()
          }
        },
        (err) => {
          const errCode = err?.code || 'network-or-permission-error'
          console.warn(
            `[sprintsStore] Listener onSnapshot de sprints reportó rechazo (${errCode}). Se conservan los sprints locales sin auto-borrado:`,
            err
          )
          unsubscribeSprints = null
        }
      )
    } catch (e) {
      console.warn('Error iniciando suscripción de sprints:', e)
    }
  }

  /**
   * Obtiene exclusivamente los sprints creados para un producto específico.
   * Si no hay ninguno creado, retorna array vacío [].
   *
   * @param {string} productId - ID canónico del proyecto
   * @returns {Array<Object>} Lista de sprints del producto
   */
  function getSprintsByProduct(productId) {
    if (!productId || typeof productId !== 'string') {
      return []
    }
    const cleanId = productId.trim()
    const list = sprints.value.filter((item) => item.productId === cleanId)
    return [...list].sort((a, b) => {
      const idxA = a.sortIndex ?? 9999
      const idxB = b.sortIndex ?? 9999
      if (idxA !== idxB) return idxA - idxB
      return 0
    })
  }

  /**
   * Busca un sprint específico por su ID y el ID del producto.
   *
   * @param {string} productId - ID del proyecto
   * @param {string} sprintId - ID del sprint
   * @returns {Object|null} El sprint encontrado o null
   */
  function getSprintById(productId, sprintId) {
    const cleanSprintId = String(sprintId || '').trim()
    if (!cleanSprintId) return null
    const cleanProductId = String(productId || '').trim()
    if (cleanProductId) {
      const list = getSprintsByProduct(cleanProductId)
      const found = list.find((item) => item.id === cleanSprintId)
      if (found) return found
    }
    return sprints.value.find((item) => item.id === cleanSprintId) || null
  }

  /**
   * Carga reactiva de sprints de un producto con control de transición.
   *
   * @param {string} productId - ID del proyecto
   * @param {number} [delayMs=200] - Tiempo de transición en milisegundos
   * @returns {Promise<Array<Object>>} Sprints cargados
   */
  async function loadSprintsForProduct(productId, delayMs = 200) {
    isLoading.value = true
    try {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
      return getSprintsByProduct(productId)
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Registra y persiste un nuevo sprint creado por el usuario.
   *
   * @param {Object} rawSprint - Datos del sprint a registrar
   * @param {Object} [options={}] - `{ skipDeveloperSync?: boolean }`
   * @returns {Promise<Object>} La entidad Sprint creada
   */
  async function createNewSprint(rawSprint, options = {}) {
    const sprintId = String(rawSprint.id || `sprint-${Date.now().toString(36)}`).trim()
    const cleanProductId = String(rawSprint.productId || '').trim()
    const cleanName = String(rawSprint.name || '').trim()
    const skipDeveloperSync = Boolean(
      options?.skipDeveloperSync || rawSprint?.skipDeveloperSync
    )

    if (!cleanName) {
      pendingWriteSprintIds.delete(sprintId)
      throw new Error('El nombre del Sprint es obligatorio.')
    }
    if (!cleanProductId) {
      pendingWriteSprintIds.delete(sprintId)
      throw new Error('El ID del proyecto es obligatorio.')
    }

    const hasCsvDataset = Boolean(rawSprint.hasCsvDataset)

    if (!hasCsvDataset) {
      const candidateSig = buildSprintIdentitySignature({
        sprint: rawSprint,
        name: cleanName
      })
      const isDuplicate = sprints.value.some(
        (s) =>
          s.productId === cleanProductId &&
          !s.hasCsvDataset &&
          s.name &&
          buildSprintIdentitySignature({ sprint: s }) === candidateSig
      )
      if (isDuplicate) {
        pendingWriteSprintIds.delete(sprintId)
        throw new Error(`Ya existe un sprint manual con el nombre «${cleanName}» en este proyecto.`)
      }
    }

    const durationDays = Number(rawSprint.durationDays) || 14
    const durationText = rawSprint.durationText || `${durationDays} días`
    const minValidTimestamp = readLastSprintsFlushTimestampMs() + 1
    const createdAtIso = new Date(Math.max(Date.now(), minValidTimestamp)).toISOString()

    const finalSprintName = (cleanName || rawSprint.detectedSprintName || '').trim()
    const sanitizedAuditSummary =
      hasCsvDataset && rawSprint.ingestionAuditSummary && typeof rawSprint.ingestionAuditSummary === 'object'
        ? sanitizeSprintObjectForFirestore(
            {
              ...rawSprint.ingestionAuditSummary,
              exportType: String(
                rawSprint.ingestionAuditSummary.exportType ||
                  rawSprint.csvExportType ||
                  rawSprint.exportType ||
                  ''
              )
            },
            false
          )
        : null
    const resolvedExportType = hasCsvDataset
      ? String(
          rawSprint.csvExportType ||
            rawSprint.exportType ||
            sanitizedAuditSummary?.exportType ||
            ''
        )
      : ''

    const payload = {
      id: sprintId,
      productId: cleanProductId,
      name: finalSprintName,
      status: rawSprint.status || 'planned',
      startDate: rawSprint.startDate || '',
      endDate: rawSprint.endDate || '',
      durationDays,
      durationText,
      dayText: rawSprint.dayText || (rawSprint.status === 'active' ? `Día 1 de ${durationDays}` : ''),
      goal: rawSprint.goal || rawSprint.description || '',
      description: rawSprint.description || rawSprint.goal || '',
      progress: Number(rawSprint.progress) || 0,
      hasCsvDataset,
      detectedSprintName: rawSprint.detectedSprintName || '',
      csvExportType: resolvedExportType,
      exportType: resolvedExportType,
      csvColumnCount: hasCsvDataset ? Number(rawSprint.csvColumnCount || 0) : 0,
      ingestionAuditSummary: sanitizedAuditSummary,
      rowCount: hasCsvDataset ? Number(rawSprint.rowCount) || 0 : 0,
      compressedDatasetBase64: rawSprint.compressedDatasetBase64 || null,
      csvTelemetry: rawSprint.csvTelemetry || null,
      lastCsvUpdatedAt: rawSprint.lastCsvUpdatedAt || null,
      lastReconciliationSummary: rawSprint.lastReconciliationSummary || null,
      metrics: hasCsvDataset
        ? {
          total: Number(rawSprint.metrics?.total) || 0,
          totalSubtitle: rawSprint.metrics?.totalSubtitle || 'Tareas CSV',
          qa: Number(rawSprint.metrics?.qa) || 0,
          qaSubtitle: rawSprint.metrics?.qaSubtitle || 'Bugs QA',
          gitFlow: rawSprint.metrics?.gitFlow || '0 pts',
          gitFlowSubtitle: rawSprint.metrics?.gitFlowSubtitle || 'Puntos Limpios',
          velocity: Number(rawSprint.metrics?.velocity) || 0
        }
        : {
          total: 0,
          totalSubtitle: rawSprint.metrics?.totalSubtitle || 'Por definir',
          qa: 0,
          qaSubtitle: rawSprint.metrics?.qaSubtitle || 'Por definir',
          gitFlow: '0 pts',
          gitFlowSubtitle: rawSprint.metrics?.gitFlowSubtitle || 'Por definir',
          velocity: 0
        },
      createdAt: createdAtIso,
      ...(typeof rawSprint.crossSquadAuthorized === 'boolean'
        ? { crossSquadAuthorized: rawSprint.crossSquadAuthorized }
        : {}),
      clickupUrl: validateClickUpAuditUrl(rawSprint.clickupUrl || '').normalizedUrl || '',
      weeklySnapshots: Array.isArray(rawSprint.weeklySnapshots) ? rawSprint.weeklySnapshots : [],
      executiveWeeklySummary: buildInitialExecutiveSummaryForSprint(
        rawSprint,
        sprintId,
        finalSprintName,
        hasCsvDataset,
        resolvedExportType,
        sanitizedAuditSummary
      )
    }

    // Registrar escritura en vuelo ANTES de insertar optimistamente en sprints.value y de iniciar setDoc
    pendingWriteSprintIds.add(sprintId)

    sprints.value = [payload, ...sprints.value.filter((s) => s.id !== sprintId)]
    persistLocally()

    const firestorePayload = sanitizeSprintObjectForFirestore(payload, true)

    // Prioridad de escritura: persistir en Firestore ANTES de cualquier sincronización de desarrolladores
    Promise.resolve().then(async () => {
      try {
        await repository.createSprint(firestorePayload)
        const idxSynced = sprints.value.findIndex((s) => s.id === sprintId)
        if (idxSynced !== -1 && sprints.value[idxSynced].syncError) {
          sprints.value[idxSynced] = {
            ...sprints.value[idxSynced],
            syncError: false
          }
          persistLocally()
        }
      } catch (e) {
        const errCode = e?.code || 'network-or-permission-error'
        console.warn(
          `[sprintsStore] Rechazo remoto (${errCode}) al guardar sprint «${finalSprintName}» (${sprintId}). Se conserva en pantalla local con syncError=true:`,
          e
        )
        const idxErr = sprints.value.findIndex((s) => s.id === sprintId)
        if (idxErr !== -1) {
          sprints.value[idxErr] = {
            ...sprints.value[idxErr],
            syncError: true,
            syncErrorCode: String(errCode)
          }
          persistLocally()
        }
      } finally {
        pendingWriteSprintIds.delete(sprintId)
      }

      if (!skipDeveloperSync) {
        const rowsToSync = resolveCsvRowsForSprintSync(
          sprintId,
          rawSprint.prunedRows || rawSprint.rows,
          payload.compressedDatasetBase64
        )
        if (rowsToSync.length > 0) {
          try {
            const usersStore = useUsersStore()
            await usersStore.syncDevelopersFromCsv(
              rowsToSync,
              finalSprintName || sprintId,
              cleanProductId,
              { sprintId, forceRegisterFromCsv: true }
            )
          } catch (e) {
            console.warn('Error sincronizando desarrolladores al crear sprint (background):', e)
          }
        }
      }
    })

    return payload
  }

  /**
   * Actualiza un sprint existente.
   *
   * @param {string} sprintId
   * @param {Object} updates
   * @param {Object} [options={}] - `{ skipDeveloperSync?: boolean }`
   * @returns {Promise<Object>}
   */
  async function updateSprint(sprintId, updates, options = {}) {
    const cleanSprintId = String(sprintId || '').trim()
    if (!cleanSprintId) return null

    const skipDeveloperSync = Boolean(
      options?.skipDeveloperSync || updates?.skipDeveloperSync
    )

    const {
      prunedRows: incomingRows,
      rows: incomingAltRows,
      rawRows: _rawRows,
      rawCsv: _rawCsv,
      csvRaw: _csvRaw,
      rawCsvText: _rawCsvText,
      openAfterSave: _openAfterSave,
      skipDeveloperSync: _skipDevSync,
      isCrossSquadOverride: _isCrossSquadOverride,
      detectedOriginSquadName: _detectedOriginSquadName,
      detectedOriginSquadId: _detectedOriginSquadId,
      ...cleanUpdates
    } = updates || {}

    if (cleanUpdates.name && cleanUpdates.productId) {
      const cleanName = String(cleanUpdates.name).trim()
      const cleanProductId = String(cleanUpdates.productId).trim()
      const currentExisting = sprints.value.find((s) => s.id === cleanSprintId) || {}
      const mergedForSig = { ...currentExisting, ...cleanUpdates }
      const isCsvBacked = Boolean(mergedForSig.hasCsvDataset)
      if (!isCsvBacked) {
        const candidateSig = buildSprintIdentitySignature({
          sprint: mergedForSig,
          name: cleanName
        })
        const isDuplicate = sprints.value.some(
          (s) =>
            s.id !== cleanSprintId &&
            s.productId === cleanProductId &&
            !s.hasCsvDataset &&
            s.name &&
            buildSprintIdentitySignature({ sprint: s }) === candidateSig
        )
        if (isDuplicate) {
          pendingWriteSprintIds.delete(cleanSprintId)
          throw new Error(`Ya existe otro sprint manual con el nombre «${cleanName}» en este proyecto.`)
        }
      }
    }

    const explicitName = cleanUpdates.name ? String(cleanUpdates.name).trim() : ''
    const detectedName = cleanUpdates.detectedSprintName ? String(cleanUpdates.detectedSprintName).trim() : ''
    const rawFinalUpdates = {
      ...cleanUpdates,
      ...(explicitName ? { name: explicitName } : detectedName ? { name: detectedName } : {})
    }

    if (
      rawFinalUpdates.ingestionAuditSummary &&
      typeof rawFinalUpdates.ingestionAuditSummary === 'object'
    ) {
      rawFinalUpdates.ingestionAuditSummary = {
        ...rawFinalUpdates.ingestionAuditSummary,
        exportType: String(
          rawFinalUpdates.ingestionAuditSummary.exportType ||
            rawFinalUpdates.csvExportType ||
            rawFinalUpdates.exportType ||
            ''
        )
      }
    }
    if (rawFinalUpdates.csvExportType !== undefined || rawFinalUpdates.exportType !== undefined) {
      const safeExportType = String(
        rawFinalUpdates.csvExportType ||
          rawFinalUpdates.exportType ||
          rawFinalUpdates.ingestionAuditSummary?.exportType ||
          ''
      )
      rawFinalUpdates.csvExportType = safeExportType
      rawFinalUpdates.exportType = safeExportType
    }

    enrichSprintUpdatesWithExecutiveMetadata({
      sprintsList: sprints.value,
      cleanSprintId,
      rawFinalUpdates,
      incomingRows: incomingRows || incomingAltRows,
      previousRowsSnapshot: updates?.previousRowsSnapshot
    })
    const finalUpdates = sanitizeSprintObjectForFirestore(rawFinalUpdates, true)

    const idx = sprints.value.findIndex((s) => s.id === cleanSprintId)
    const previousSprint = idx !== -1 ? sprints.value[idx] : null
    const previousName = previousSprint?.name || ''

    // Registrar escritura en vuelo ANTES de actualizar optimistamente sprints.value y de iniciar setDoc
    pendingWriteSprintIds.add(cleanSprintId)

    if (idx !== -1) {
      sprints.value[idx] = {
        ...sprints.value[idx],
        ...finalUpdates,
        updatedAt: new Date().toISOString()
      }
      persistLocally()
    }

    const updatedSprint = idx !== -1 ? sprints.value[idx] : null
    const effectiveName = updatedSprint?.name || explicitName || detectedName || cleanSprintId
    const effectiveProductId = updatedSprint?.productId || cleanUpdates.productId || ''

    // Prioridad de escritura: actualizar en Firestore ANTES de sincronizar desarrolladores
    Promise.resolve().then(async () => {
      try {
        await repository.updateSprint(cleanSprintId, finalUpdates)
        const idxSynced = sprints.value.findIndex((s) => s.id === cleanSprintId)
        if (idxSynced !== -1 && sprints.value[idxSynced].syncError) {
          sprints.value[idxSynced] = {
            ...sprints.value[idxSynced],
            syncError: false
          }
          persistLocally()
        }
      } catch (e) {
        const errCode = e?.code || 'network-or-permission-error'
        console.warn(
          `[sprintsStore] Rechazo remoto (${errCode}) al actualizar sprint «${effectiveName}» (${cleanSprintId}). Se conserva en pantalla local con syncError=true:`,
          e
        )
        const idxErr = sprints.value.findIndex((s) => s.id === cleanSprintId)
        if (idxErr !== -1) {
          sprints.value[idxErr] = {
            ...sprints.value[idxErr],
            syncError: true,
            syncErrorCode: String(errCode)
          }
          persistLocally()
        }
      } finally {
        pendingWriteSprintIds.delete(cleanSprintId)
      }

      try {
        const usersStore = useUsersStore()
        if (previousName && effectiveName && previousName !== effectiveName && typeof usersStore.renameSprintAcrossUsers === 'function') {
          await usersStore.renameSprintAcrossUsers(previousName, effectiveName, cleanSprintId)
        }
        if (!skipDeveloperSync) {
          const rowsToSync = resolveCsvRowsForSprintSync(
            cleanSprintId,
            incomingRows || incomingAltRows,
            finalUpdates.compressedDatasetBase64 || updatedSprint?.compressedDatasetBase64
          )
          if (rowsToSync.length > 0) {
            await usersStore.syncDevelopersFromCsv(
              rowsToSync,
              effectiveName,
              effectiveProductId,
              { sprintId: cleanSprintId, forceRegisterFromCsv: true }
            )
          }
        }
      } catch (e) {
        console.warn('Error sincronizando desarrolladores al actualizar sprint (background):', e)
      }
    })

    return updatedSprint
  }

  /**
   * Elimina uno o varios sprints de forma instantánea en memoria (Optimistic UI: 0ms)
   * y despacha la desvinculación de usuarios y borrado en Firestore (writeBatch) en segundo plano.
   *
   * @param {string|Array<string>|Object|Array<Object>} sprintId
   * @returns {boolean}
   */
  function deleteSprint(sprintId) {
    if (!sprintId) return false

    const rawList = Array.isArray(sprintId) ? sprintId : [sprintId]
    const idsToDelete = rawList
      .map((item) => (typeof item === 'object' && item !== null ? item.id : item))
      .map((id) => String(id || '').trim())
      .filter(Boolean)

    if (idsToDelete.length === 0) return false

    const idSet = new Set(idsToDelete)
    idsToDelete.forEach((id) => {
      pendingDeletedSprintIds.add(id)
      pendingWriteSprintIds.delete(id)
    })

    const targets = sprints.value.filter((s) => idSet.has(s.id))

    // 1. Remoción visual INMEDIATA en memoria (Optimistic UI: 0ms de retraso)
    sprints.value = sprints.value.filter((s) => !idSet.has(s.id))
    persistLocally()

    // 2. Limpieza de LocalStorage sin bloquear
    try {
      if (typeof localStorage !== 'undefined') {
        for (const id of idsToDelete) {
          localStorage.removeItem(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${id}`)
        }
        const rawAuth = localStorage.getItem(LOCAL_STORAGE_CROSS_SQUAD_AUTH_KEY)
        if (rawAuth) {
          const parsedAuth = JSON.parse(rawAuth)
          if (parsedAuth && typeof parsedAuth === 'object' && !Array.isArray(parsedAuth)) {
            let changedAuth = false
            for (const key of Object.keys(parsedAuth)) {
              if (idsToDelete.some((id) => key.endsWith(`::${id}`))) {
                delete parsedAuth[key]
                changedAuth = true
              }
            }
            if (changedAuth) {
              localStorage.setItem(LOCAL_STORAGE_CROSS_SQUAD_AUTH_KEY, JSON.stringify(parsedAuth))
            }
          }
        }
      }
    } catch { }

    // 3. Desvinculación de usuarios y borrado en Firestore en segundo plano (writeBatch)
    Promise.resolve().then(async () => {
      try {
        const usersStore = useUsersStore()
        if (typeof usersStore.unassignSprintFromAllUsers === 'function') {
          for (const target of targets) {
            const altNames = [target.name, target.detectedSprintName].filter(Boolean)
            await usersStore.unassignSprintFromAllUsers(target.id, altNames).catch(() => { })
          }
        }
      } catch (e) {
        console.warn('Error desvinculando usuarios de sprints eliminados (background):', e)
      }

      try {
        if (idsToDelete.length === 1) {
          await repository.deleteSprint(idsToDelete[0])
        } else if (typeof repository.deleteSprintsBatch === 'function') {
          await repository.deleteSprintsBatch(idsToDelete)
        } else {
          await Promise.allSettled(idsToDelete.map((id) => repository.deleteSprint(id)))
        }
      } catch (e) {
        console.warn('Error eliminando sprint(s) en Firestore (background):', e)
      } finally {
        setTimeout(() => {
          idsToDelete.forEach((id) => pendingDeletedSprintIds.delete(id))
        }, 5000)
      }
    })

    return true
  }

  /**
   * Purga al 100% todos los sprints registrados (RAM, LocalStorage, payloads UTF-16,
   * vínculos residuales en usuarios y colección `sprints` en Firestore), dejando los
   * 5 proyectos del Portafolio en `0 Sprints`.
   */
  async function flushAllSprints() {
    if (unsubscribeSprints) {
      try {
        unsubscribeSprints()
      } catch { }
      unsubscribeSprints = null
    }

    const knownMap = new Map()
    for (const s of sprints.value) {
      if (s?.id) knownMap.set(String(s.id), s.name || s.detectedSprintName || '')
    }
    try {
      if (typeof localStorage !== 'undefined') {
        const rawStored = localStorage.getItem(LOCAL_STORAGE_SPRINTS_KEY)
        if (rawStored) {
          const parsedStored = JSON.parse(rawStored)
          if (Array.isArray(parsedStored)) {
            for (const s of parsedStored) {
              if (s?.id && !knownMap.has(String(s.id))) {
                knownMap.set(String(s.id), s.name || s.detectedSprintName || '')
              }
            }
          }
        }
      }
    } catch { }

    const ids = Array.from(knownMap.keys())
    pendingWriteSprintIds.clear()
    sprints.value = []

    const flushTimestamp = Date.now()
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LOCAL_STORAGE_SPRINTS_FLUSHED_AT_KEY, String(flushTimestamp))
        localStorage.removeItem(LOCAL_STORAGE_SPRINTS_KEY)
        localStorage.removeItem(LOCAL_STORAGE_CROSS_SQUAD_AUTH_KEY)
        const utf16Keys = []
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i)
          if (key && key.startsWith(LOCAL_CACHE_SPRINT_KEY_PREFIX)) {
            utf16Keys.push(key)
          }
        }
        utf16Keys.forEach((key) => localStorage.removeItem(key))
      }
    } catch { }

    // Desvincular usuarios y purgar colección remota en Cloud Firestore en segundo plano (writeBatch)
    Promise.resolve().then(async () => {
      try {
        const usersStore = useUsersStore()
        if (typeof usersStore.unassignSprintFromAllUsers === 'function') {
          for (const [id, name] of knownMap.entries()) {
            await usersStore.unassignSprintFromAllUsers(id, name).catch(() => { })
          }
        }
      } catch (e) {
        console.warn('Error limpiando vínculos de sprints en usuarios durante flush (background):', e)
      }

      try {
        if (typeof repository.purgeAllSprintsCollection === 'function') {
          await repository.purgeAllSprintsCollection()
        } else if (ids.length > 0 && typeof repository.deleteSprintsBatch === 'function') {
          await repository.deleteSprintsBatch(ids)
        } else if (ids.length > 0 && typeof repository.deleteSprint === 'function') {
          await Promise.allSettled(ids.map((id) => repository.deleteSprint(id)))
        }
      } catch (e) {
        console.warn('Error purgando sprints en Firestore durante flush (background):', e)
      }
    })

    return ids.length
  }

  /**
   * Reordena la secuencia de sprints de un producto (Drag & Drop) y persiste la posición.
   *
   * @param {string} productId
   * @param {Array<Object>} reorderedList
   * @returns {Promise<void>}
   */
  async function reorderSprints(productId, reorderedList) {
    if (!productId || !Array.isArray(reorderedList)) return

    const reorderedIds = new Set(reorderedList.map((s) => s.id))
    const otherSprints = sprints.value.filter(
      (s) => s.productId !== productId || !reorderedIds.has(s.id)
    )

    const updatedWithIndex = reorderedList.map((s, idx) => ({
      ...s,
      sortIndex: idx
    }))

    sprints.value = [...updatedWithIndex, ...otherSprints]
    persistLocally()

    // Persistencia asíncrona no bloqueante
    Promise.allSettled(
      updatedWithIndex.map((sprint) =>
        repository.updateSprint(sprint.id, { sortIndex: sprint.sortIndex })
      )
    ).catch((e) => {
      console.warn('Reordenamiento guardado en localStorage (Firestore diferido):', e)
    })
  }

  /**
   * Re-evalúa en memoria todos los sprints existentes que posean CSV cargado
   * sin borrar portafolios ni sprints, sobreescribiendo cualquier métrica congelada.
   */
  function recomputeAllSprintsMetricsInMemory() {
    let updatedCount = 0
    const nextList = sprints.value.map((s) => {
      if (!s || !s.hasCsvDataset) return s
      const clone = { ...s, metrics: { ...(s.metrics || {}) } }
      if (rehydrateSprintSummaryMetricsInPlace(clone)) {
        updatedCount++
      }
      return clone
    })
    sprints.value = nextList
    persistLocally()
    return updatedCount
  }

  /**
   * Sincroniza en caliente el resumen ejecutivo calculado desde la vista de métricas
   * sobre el objeto Sprint en memoria y localStorage.
   */
  function syncSprintLiveExecutiveSummary(sprintId, execSummary, rowCount) {
    if (!sprintId || !execSummary) return
    const idx = sprints.value.findIndex((s) => s.id === sprintId)
    if (idx === -1) return

    const current = sprints.value[idx]
    const totalRows = Number(rowCount || current.rowCount || 0)
    const nextProgress = Math.min(
      100,
      Math.max(0, Math.round(Number(execSummary.completionRatePercent || 0)))
    )
    const nextMetrics = {
      total: totalRows,
      totalSubtitle: `${Number(execSummary.completedTasksCount || 0)} completadas`,
      qa: Number(execSummary.totalBugsCount || 0),
      qaSubtitle: 'Bugs detectados',
      gitFlow: `${Number(execSummary.netCleanWeightedPoints || 0)} pts`,
      gitFlowSubtitle: `${Number(execSummary.weightedEffectivenessPercent || 0)}% efectividad`,
      velocity: Number(execSummary.approvedWeightedPoints || 0)
    }

    const prevMetrics = current.metrics || {}
    const isUnchanged =
      current.rowCount === totalRows &&
      current.progress === nextProgress &&
      prevMetrics.total === nextMetrics.total &&
      prevMetrics.totalSubtitle === nextMetrics.totalSubtitle &&
      prevMetrics.qa === nextMetrics.qa &&
      prevMetrics.qaSubtitle === nextMetrics.qaSubtitle &&
      prevMetrics.gitFlow === nextMetrics.gitFlow &&
      prevMetrics.gitFlowSubtitle === nextMetrics.gitFlowSubtitle &&
      prevMetrics.velocity === nextMetrics.velocity

    if (isUnchanged) return false

    sprints.value[idx] = {
      ...current,
      rowCount: totalRows,
      progress: nextProgress,
      metrics: nextMetrics
    }
    persistLocally()
    return true
  }

  /**
   * Rehidrata los sprints directamente desde Cloud Firestore tras limpiar caché local
   * sin eliminar ningún documento de la base de datos.
   */
  async function backfillSprintExecutiveWeeklySummary(sprintId, summary) {
    const cleanId = String(sprintId || '').trim()
    if (
      !cleanId ||
      backfilledExecutiveSummaryIds.has(cleanId) ||
      !isUpToDateExecutiveSummary(summary)
    ) {
      return false
    }
    backfilledExecutiveSummaryIds.add(cleanId)
    remoteOutdatedSummaryIds.delete(cleanId)
    const cleanSummary = sanitizeSprintObjectForFirestore(summary, false)
    const idx = sprints.value.findIndex((s) => s.id === cleanId)
    if (idx !== -1) {
      sprints.value[idx] = {
        ...sprints.value[idx],
        executiveWeeklySummary: cleanSummary
      }
      persistLocally()
    }
    try {
      await repository.updateSprint(cleanId, { executiveWeeklySummary: cleanSummary })
      return true
    } catch {
      return false
    }
  }

  async function flushPendingSummaryUpgradesToFirestore() {
    let listMutated = false
    const nextList = [...sprints.value]
    const pendingWrites = []

    for (let i = 0; i < nextList.length; i += 1) {
      const sp = nextList[i]
      if (!sp?.id || !sp.hasCsvDataset) continue
      const sid = String(sp.id)
      const hasV2 = isUpToDateExecutiveSummary(sp.executiveWeeklySummary)
      const needsSync = !hasV2 || remoteOutdatedSummaryIds.has(sid)
      if (!needsSync) continue

      let effectiveSummary = hasV2 ? sp.executiveWeeklySummary : null
      if (!effectiveSummary) {
        const rows = resolveCsvRowsForSprintSync(sid, null, sp.compressedDatasetBase64)
        if (rows.length > 0) {
          effectiveSummary = sanitizeSprintObjectForFirestore(
            computeSprintExecutiveWeeklySummary({
              sprint: sp,
              rows,
              audit: sp.ingestionAuditSummary || null
            }),
            false
          )
          nextList[i] = { ...sp, executiveWeeklySummary: effectiveSummary }
          listMutated = true
        }
      }

      if (
        isUpToDateExecutiveSummary(effectiveSummary) &&
        !backfilledExecutiveSummaryIds.has(sid)
      ) {
        backfilledExecutiveSummaryIds.add(sid)
        remoteOutdatedSummaryIds.delete(sid)
        const cleanPayload = sanitizeSprintObjectForFirestore(effectiveSummary, false)
        pendingWrites.push(
          Promise.resolve(
            repository.updateSprint(sid, { executiveWeeklySummary: cleanPayload })
          ).catch(() => {})
        )
      }
    }

    if (listMutated) {
      sprints.value = nextList
      persistLocally()
    }
    if (pendingWrites.length > 0) {
      await Promise.all(pendingWrites)
    }
  }

  async function ensureExecutiveSummariesHydrated() {
    initRealtimeSubscription()
    const needsRemoteFetch = sprints.value.some(
      (s) =>
        s?.hasCsvDataset &&
        !isUpToDateExecutiveSummary(s.executiveWeeklySummary) &&
        !s.compressedDatasetBase64
    )

    if (
      (needsRemoteFetch || sprints.value.length === 0) &&
      typeof repository.getSprintsFromFirestore === 'function'
    ) {
      try {
        const remoteDocs = await repository.getSprintsFromFirestore()
        if (Array.isArray(remoteDocs) && remoteDocs.length > 0) {
          const remoteMap = new Map()
          for (const docItem of remoteDocs) {
            if (docItem?.id) {
              const sid = String(docItem.id)
              const mapped = sprintFromFirestore(sid, docItem)
              if (mapped.hasCsvDataset && !isUpToDateExecutiveSummary(mapped.executiveWeeklySummary)) {
                remoteOutdatedSummaryIds.add(sid)
              }
              remoteMap.set(sid, mapped)
            }
          }

          sprints.value = sprints.value.length > 0
            ? sprints.value.map((localSp) => {
                const rem = remoteMap.get(String(localSp.id))
                if (!rem) return localSp
                const bestSummary = isUpToDateExecutiveSummary(localSp.executiveWeeklySummary)
                  ? localSp.executiveWeeklySummary
                  : rem.executiveWeeklySummary || localSp.executiveWeeklySummary || null
                return {
                  ...rem,
                  ...localSp,
                  compressedDatasetBase64:
                    localSp.compressedDatasetBase64 || rem.compressedDatasetBase64 || null,
                  executiveWeeklySummary: bestSummary,
                  weeklySnapshots:
                    Array.isArray(localSp.weeklySnapshots) && localSp.weeklySnapshots.length > 0
                      ? localSp.weeklySnapshots
                      : rem.weeklySnapshots || [],
                  clickupUrl: localSp.clickupUrl || rem.clickupUrl || ''
                }
              })
            : Array.from(remoteMap.values())
          persistLocally()
        }
      } catch {
        // Operar con estado local e hidratación reactiva
      }
    }

    await flushPendingSummaryUpgradesToFirestore()
  }

  /**
   * Actualiza de forma atómica únicamente `clickupUrl` sobre el sprint y sus cortes gemelos
   * sin alterar métricas, progreso ni instantáneas semanales.
   */
  async function updateSprintClickUpUrl(sprintId, rawUrl, siblingSprintIds = []) {
    const urlCheck = validateClickUpAuditUrl(rawUrl)
    if (!urlCheck.valid) {
      throw new Error(urlCheck.error)
    }

    const targetIds = Array.from(
      new Set(
        [sprintId, ...(Array.isArray(siblingSprintIds) ? siblingSprintIds : [])]
          .map((id) => String(id || '').trim())
          .filter(Boolean)
      )
    )
    if (targetIds.length === 0) return ''

    const normalizedUrl = urlCheck.normalizedUrl || ''
    const nowIso = new Date().toISOString()

    targetIds.forEach((id) => pendingWriteSprintIds.add(id))
    let localTouched = false
    for (const id of targetIds) {
      const idx = sprints.value.findIndex((s) => s.id === id)
      if (idx !== -1) {
        sprints.value[idx] = {
          ...sprints.value[idx],
          clickupUrl: normalizedUrl,
          updatedAt: nowIso
        }
        localTouched = true
      }
    }
    if (localTouched) {
      persistLocally()
    }

    try {
      await Promise.all(
        targetIds.map((id) =>
          repository.updateSprint(id, { clickupUrl: normalizedUrl })
        )
      )
    } finally {
      targetIds.forEach((id) => pendingWriteSprintIds.delete(id))
    }

    return normalizedUrl
  }

  function rehydrateFromFirestore() {
    if (unsubscribeSprints) {
      try {
        unsubscribeSprints()
      } catch { }
      unsubscribeSprints = null
    }
    sprints.value = []
    initRealtimeSubscription()
  }

  return {
    sprints,
    isLoading,
    pendingWriteSprintIds,
    registerPendingWriteSprintIds,
    releasePendingWriteSprintId,
    setRepository,
    persistLocally,
    initRealtimeSubscription,
    rehydrateFromFirestore,
    getSprintsByProduct,
    getSprintById,
    loadSprintsForProduct,
    createNewSprint,
    updateSprint,
    deleteSprint,
    flushAllSprints,
    reorderSprints,
    recomputeAllSprintsMetricsInMemory,
    syncSprintLiveExecutiveSummary,
    backfillSprintExecutiveWeeklySummary,
    ensureExecutiveSummariesHydrated,
    updateSprintClickUpUrl
  }
})
