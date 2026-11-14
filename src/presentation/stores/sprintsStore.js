/**
 * ============================================================================
 * Store de Pinia: sprintsStore.js
 * Capa: Presentation / Stores
 * Descripción:
 *   Gestiona el estado reactivo de Sprints por producto del Portafolio.
 *   - Sincronización con Cloud Firestore (colección `sprints`).
 *   - Persistencia local en LocalStorage (`epic_sprints_v1`).
 *   - Cero datos cableados: solo se muestran los sprints creados por el usuario.
 *   - Creación, actualización y eliminación dinámica de Sprints.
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
import { useUsersStore } from './usersStore.js'

const LOCAL_STORAGE_SPRINTS_KEY = 'epic_sprints_v1'
const LOCAL_CACHE_SPRINT_KEY_PREFIX = 'epic_v1_sprint_utf16:'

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
      previousAudit: savedAudit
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
      } catch {}
    }

    const advanced = runAllAdvancedMetrics(freshRows, {
      sprintId: sprint.id,
      sprintName: sprintLabel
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
    return changed
  } catch (err) {
    console.warn('Error re-hidratando métricas de sprint en caliente:', err)
    return false
  }
}

function readLocalSprints() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_SPRINTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      // Purgar cualquier dato residual marcado como demo o generado automáticamente
      // pero NUNCA purgar sprints que posean dataset CSV real cargado (hasCsvDataset = true)
      let wasModified = false
      const clean = parsed
        .filter(
          (s) =>
            s &&
            s.id &&
            !s.isDefaultDemo &&
            !String(s.id).startsWith('demo-') &&
            (!String(s.id).startsWith('epic-sprint-') || Boolean(s.hasCsvDataset))
        )
        .map((s) => {
          // Si el Sprint posee un dataset CSV real hidratado, preservar sus métricas calculadas intactas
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
    localStorage.setItem(LOCAL_STORAGE_SPRINTS_KEY, JSON.stringify(list))
  } catch (e) {
    console.warn('Error guardando sprints en localStorage:', e)
  }
}

export const useSprintsStore = defineStore('sprints', () => {
  const repository = new FirestorePortfolioRepository()
  const sprints = ref(readLocalSprints())
  const isLoading = ref(false)
  let unsubscribeSprints = null

  function persistLocally() {
    writeLocalSprints(sprints.value)
  }

  /**
   * Inicializa la suscripción en tiempo real a Firestore para sprints
   */
  function initRealtimeSubscription() {
    if (unsubscribeSprints) return

    try {
      unsubscribeSprints = repository.subscribeToSprints(
        (remoteSprints) => {
          if (Array.isArray(remoteSprints)) {
            // Filtrar cualquier residuo de demo (preservando siempre sprints con dataset CSV real)
            const cleanRemote = remoteSprints
              .filter(
                (s) =>
                  s &&
                  s.id &&
                  !s.isDefaultDemo &&
                  !String(s.id).startsWith('demo-') &&
                  (!String(s.id).startsWith('epic-sprint-') || Boolean(s.hasCsvDataset))
              )
              .map((s) => {
                // Solo limpiar valores legacy cableados cuando el Sprint NO tiene CSV real cargado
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
    // Fallback de resiliencia: búsqueda global por sprintId en todos los sprints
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

    // Validación anti-duplicados por nombre (case-insensitive) dentro del mismo proyecto
    const isDuplicate = sprints.value.some(
      (s) =>
        s.productId === cleanProductId &&
        s.name &&
        s.name.trim().toLowerCase() === cleanName.toLowerCase()
    )
    if (isDuplicate) {
      throw new Error(`Ya existe un sprint con el nombre «${cleanName}» en este proyecto. No se permiten nombres duplicados.`)
    }

    const sprintId = rawSprint.id || `sprint-${Date.now().toString(36)}`
    const durationDays = Number(rawSprint.durationDays) || 14
    const durationText = rawSprint.durationText || `${durationDays} días`
    const hasCsvDataset = Boolean(rawSprint.hasCsvDataset)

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
      // Metadatos e hidratación comprimida LZW Base64 provenientes del Dropzone CSV de ClickUp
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
      createdAt: new Date().toISOString()
    }

    // Agregar al estado local (al principio de la lista)
    sprints.value = [payload, ...sprints.value.filter((s) => s.id !== sprintId)]
    persistLocally()

    // Persistir en Firestore
    try {
      await repository.createSprint(payload)
    } catch (e) {
      console.warn('Sprint guardado localmente (Firestore no disponible):', e)
    }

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

    // Validación anti-duplicados al actualizar nombre dentro del mismo proyecto
    if (updates.name && updates.productId) {
      const cleanName = String(updates.name).trim()
      const cleanProductId = String(updates.productId).trim()
      const isDuplicate = sprints.value.some(
        (s) =>
          s.id !== sprintId &&
          s.productId === cleanProductId &&
          s.name &&
          s.name.trim().toLowerCase() === cleanName.toLowerCase()
      )
      if (isDuplicate) {
        throw new Error(`Ya existe otro sprint con el nombre «${cleanName}» en este proyecto. No se permiten nombres duplicados.`)
      }
    }

    const explicitName = updates.name ? String(updates.name).trim() : ''
    const detectedName = updates.detectedSprintName ? String(updates.detectedSprintName).trim() : ''
    const finalUpdates = {
      ...updates,
      ...(explicitName ? { name: explicitName } : detectedName ? { name: detectedName } : {})
    }

    const idx = sprints.value.findIndex((s) => s.id === sprintId)
    if (idx !== -1) {
      sprints.value[idx] = {
        ...sprints.value[idx],
        ...finalUpdates,
        updatedAt: new Date().toISOString()
      }
      persistLocally()
    }

    try {
      await repository.updateSprint(sprintId, finalUpdates)
    } catch (e) {
      console.warn('Error actualizando sprint en Firestore:', e)
    }

    return sprints.value[idx] || null
  }

  /**
   * Elimina un sprint por ID y desvincula inmediatamente a todos los usuarios.
   *
   * @param {string} sprintId
   * @returns {Promise<boolean>}
   */
  async function deleteSprint(sprintId) {
    if (!sprintId) return false
    const sprintToDelete = sprints.value.find((s) => s.id === sprintId)
    const sprintName = sprintToDelete?.name || ''

    sprints.value = sprints.value.filter((s) => s.id !== sprintId)
    persistLocally()

    try {
      const usersStore = useUsersStore()
      await usersStore.unassignSprintFromAllUsers(sprintId, sprintName)
    } catch (e) {
      console.warn('Error desvinculando usuarios del sprint eliminado:', e)
    }

    try {
      await repository.deleteSprint(sprintId)
    } catch (e) {
      console.warn('Error eliminando sprint en Firestore:', e)
    }
    return true
  }

  /**
   * Purga en desarrollo todos los sprints registrados, tanto de Firestore como de LocalStorage.
   */
  async function flushAllSprints() {
    const ids = sprints.value.map((s) => s.id)
    sprints.value = []
    try {
      localStorage.removeItem(LOCAL_STORAGE_SPRINTS_KEY)
    } catch {}

    try {
      if (typeof repository.purgeAllSprintsCollection === 'function') {
        await repository.purgeAllSprintsCollection()
      } else {
        for (const id of ids) {
          await repository.deleteSprint(id)
        }
      }
    } catch (e) {
      console.warn('Error purgando sprints en Firestore durante flush:', e)
    }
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

    try {
      for (const sprint of updatedWithIndex) {
        await repository.updateSprint(sprint.id, { sortIndex: sprint.sortIndex })
      }
    } catch (e) {
      console.warn('Reordenamiento guardado en localStorage (Firestore diferido):', e)
    }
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

  return {
    sprints,
    isLoading,
    initRealtimeSubscription,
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
