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

import { ref } from 'vue'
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

/**
 * Re-evalúa en caliente las filas CSV almacenadas de un Sprint y sobreescribe
 * cualquier resumen congelado (`metrics`, `progress`, `rowCount`) con las reglas vigentes.
 *
 * @param {Object} sprint - Entidad Sprint
 * @returns {boolean} `true` si las métricas fueron actualizadas
 */
function rehydrateSprintSummaryMetricsInPlace(sprint) {
  if (!sprint || !sprint.id || !sprint.hasCsvDataset) return false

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
        exportType: resolvedAudit.exportType,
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
    sprint.csvColumnCount = nextColumnCount
    sprint.ingestionAuditSummary = nextAuditSummary
    sprint.metrics = nextMetrics

    // Sincronizar en segundo plano los desarrolladores reales del CSV hacia usersStore y areas[].developers
    Promise.resolve().then(() => {
      try {
        const usersStore = useUsersStore()
        usersStore
          .syncDevelopersFromCsv(
            freshRows,
            sprint.name || sprintLabel || sprint.id,
            sprint.productId || '',
            { sprintId: sprint.id, forceRegisterFromCsv: true }
          )
          .catch(() => { })
      } catch { }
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
          if (s.hasCsvDataset) {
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

function writeLocalSprints(list = []) {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(LOCAL_STORAGE_SPRINTS_KEY, JSON.stringify(list))
  } catch (e) {
    console.warn('Error guardando sprints en localStorage:', e)
  }
}

export const useSprintsStore = defineStore('sprints', () => {
  const repository = new FirestorePortfolioRepository()
  const sprints = ref(readLocalSprints())
  const isLoading = ref(false)
  const pendingDeletedSprintIds = new Set()
  let unsubscribeSprints = null

  function persistLocally() {
    writeLocalSprints(sprints.value)
  }

  /**
   * Inicializa la suscripción en tiempo real a Firestore para sprints.
   * Garantiza cero re-inyección de sprints demo, semilla o previos a un flush DEV.
   */
  function initRealtimeSubscription() {
    if (unsubscribeSprints) return

    try {
      unsubscribeSprints = repository.subscribeToSprints(
        (remoteSprints) => {
          if (Array.isArray(remoteSprints)) {
            const flushedAtMs = readLastSprintsFlushTimestampMs()
            const staleRemoteIds = []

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
              .map((s) => {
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
                  rehydrateSprintSummaryMetricsInPlace(s)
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

            sprints.value = cleanRemote
            persistLocally()
          }
        },
        (err) => {
          console.warn('Firestore sprints fallback to local:', err)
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
   * @returns {Promise<Object>} La entidad Sprint creada
   */
  async function createNewSprint(rawSprint) {
    const cleanProductId = String(rawSprint.productId || '').trim()
    const cleanName = String(rawSprint.name || '').trim()

    if (!cleanName) {
      throw new Error('El nombre del Sprint es obligatorio.')
    }
    if (!cleanProductId) {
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
        throw new Error(`Ya existe un sprint manual con el nombre «${cleanName}» en este proyecto.`)
      }
    }

    const sprintId = rawSprint.id || `sprint-${Date.now().toString(36)}`
    const durationDays = Number(rawSprint.durationDays) || 14
    const durationText = rawSprint.durationText || `${durationDays} días`
    const minValidTimestamp = readLastSprintsFlushTimestampMs() + 1
    const createdAtIso = new Date(Math.max(Date.now(), minValidTimestamp)).toISOString()

    const finalSprintName = (cleanName || rawSprint.detectedSprintName || '').trim()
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
      csvExportType: hasCsvDataset ? (rawSprint.csvExportType || '') : '',
      csvColumnCount: hasCsvDataset ? Number(rawSprint.csvColumnCount || 0) : 0,
      ingestionAuditSummary: hasCsvDataset ? (rawSprint.ingestionAuditSummary || null) : null,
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
      createdAt: createdAtIso
    }

    sprints.value = [payload, ...sprints.value.filter((s) => s.id !== sprintId)]
    persistLocally()

    // Persistencia asíncrona no bloqueante en Cloud Firestore y sincronización automática de desarrolladores del CSV en background (Optimistic UI)
    Promise.resolve().then(async () => {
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

      try {
        await repository.createSprint(payload)
      } catch (e) {
        console.warn('Sprint guardado localmente (Firestore background):', e)
      }
    })

    return payload
  }

  /**
   * Actualiza un sprint existente.
   *
   * @param {string} sprintId
   * @param {Object} updates
   * @returns {Promise<Object>}
   */
  async function updateSprint(sprintId, updates) {
    if (!sprintId) return null

    const { prunedRows: incomingRows, ...cleanUpdates } = updates || {}

    if (cleanUpdates.name && cleanUpdates.productId) {
      const cleanName = String(cleanUpdates.name).trim()
      const cleanProductId = String(cleanUpdates.productId).trim()
      const currentExisting = sprints.value.find((s) => s.id === sprintId) || {}
      const mergedForSig = { ...currentExisting, ...cleanUpdates }
      const isCsvBacked = Boolean(mergedForSig.hasCsvDataset)
      if (!isCsvBacked) {
        const candidateSig = buildSprintIdentitySignature({
          sprint: mergedForSig,
          name: cleanName
        })
        const isDuplicate = sprints.value.some(
          (s) =>
            s.id !== sprintId &&
            s.productId === cleanProductId &&
            !s.hasCsvDataset &&
            s.name &&
            buildSprintIdentitySignature({ sprint: s }) === candidateSig
        )
        if (isDuplicate) {
          throw new Error(`Ya existe otro sprint manual con el nombre «${cleanName}» en este proyecto.`)
        }
      }
    }

    const explicitName = cleanUpdates.name ? String(cleanUpdates.name).trim() : ''
    const detectedName = cleanUpdates.detectedSprintName ? String(cleanUpdates.detectedSprintName).trim() : ''
    const finalUpdates = {
      ...cleanUpdates,
      ...(explicitName ? { name: explicitName } : detectedName ? { name: detectedName } : {})
    }

    const idx = sprints.value.findIndex((s) => s.id === sprintId)
    const previousSprint = idx !== -1 ? sprints.value[idx] : null
    const previousName = previousSprint?.name || ''

    if (idx !== -1) {
      sprints.value[idx] = {
        ...sprints.value[idx],
        ...finalUpdates,
        updatedAt: new Date().toISOString()
      }
      persistLocally()
    }

    const updatedSprint = idx !== -1 ? sprints.value[idx] : null
    const effectiveName = updatedSprint?.name || explicitName || detectedName || sprintId
    const effectiveProductId = updatedSprint?.productId || cleanUpdates.productId || ''

    // Persistencia asíncrona no bloqueante en Cloud Firestore y sincronización automática de desarrolladores del CSV en background (Optimistic UI)
    Promise.resolve().then(async () => {
      try {
        const usersStore = useUsersStore()
        if (previousName && effectiveName && previousName !== effectiveName && typeof usersStore.renameSprintAcrossUsers === 'function') {
          await usersStore.renameSprintAcrossUsers(previousName, effectiveName, sprintId)
        }
        const rowsToSync = resolveCsvRowsForSprintSync(
          sprintId,
          incomingRows || updates?.rows,
          finalUpdates.compressedDatasetBase64 || updatedSprint?.compressedDatasetBase64
        )
        if (rowsToSync.length > 0) {
          await usersStore.syncDevelopersFromCsv(
            rowsToSync,
            effectiveName,
            effectiveProductId,
            { sprintId, forceRegisterFromCsv: true }
          )
        }
      } catch (e) {
        console.warn('Error sincronizando desarrolladores al actualizar sprint (background):', e)
      }

      try {
        await repository.updateSprint(sprintId, finalUpdates)
      } catch (e) {
        console.warn('Error actualizando sprint en Firestore (background):', e)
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
    idsToDelete.forEach((id) => pendingDeletedSprintIds.add(id))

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
    sprints.value = []

    const flushTimestamp = Date.now()
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LOCAL_STORAGE_SPRINTS_FLUSHED_AT_KEY, String(flushTimestamp))
        localStorage.removeItem(LOCAL_STORAGE_SPRINTS_KEY)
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

    sprints.value[idx] = {
      ...current,
      rowCount: totalRows,
      progress: nextProgress,
      metrics: nextMetrics
    }
    persistLocally()
  }

  /**
   * Rehidrata los sprints directamente desde Cloud Firestore tras limpiar caché local
   * sin eliminar ningún documento de la base de datos.
   */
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
    syncSprintLiveExecutiveSummary
  }
})
