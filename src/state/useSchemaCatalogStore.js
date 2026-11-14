/**
 * ============================================================================
 * Store de Estado Reactivo Blindado: useSchemaCatalogStore.js
 * Capa: State / Schema & CSV Datasets
 * Descripción:
 *   Gestiona en Pinia los conjuntos de tareas sanitizadas (`prunedRows`), el
 *   catálogo semántico de columnas (`schemaCatalog`), los grupos visuales listos
 *   para selectores (`groupedFieldsForUi`: Fecha, Estado, Numérico, Usuario, Tags
 *   y Campos Nuevos), el nombre detectado del Sprint (`detectedSprintName`) y el
 *   mapa indexado de Sprints cargados (`sprintsDatasetMap`).
 *
 *   Blindaje de Rendimiento y Memoria:
 *   - Utiliza `shallowRef()` en todas las colecciones masivas para impedir que
 *     Vue 3 envuelva en Proxies profundos miles de celdas CSV de ClickUp.
 *   - Incorpora una `LRUCache(50)` en memoria combinada con persistencia local
 *     comprimida en UTF-16 (`PayloadCompressionService`) para alternar entre Sprints
 *     en `0ms` sin bloquear el hilo principal.
 *   - Delega el parseo inicial (`ingestCsvForSprintCreation`) y la conciliación
 *     semanal viernes a viernes (`updateActiveSprintCsvMidSprint`) al Web Worker
 *     mediante `getMetricsWorker()`.
 * ============================================================================
 */

import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'
import {
  compressForLocalCache,
  decompressFromFirestore,
  decompressFromLocalCache,
} from '../infrastructure/compression/PayloadCompressionService.js'
import {
  buildIngestionAuditFromRows,
  registerIngestionResetHook,
  reprocessStoredSprintRows,
  resetGlobalIngestionState,
} from '../infrastructure/csv/CsvIngestionAdapter.js'
import {
  UI_FIELD_GROUPS,
  profileDynamicSchema,
} from '../infrastructure/csv/DynamicSchemaProfiler.js'
import { getMetricsWorker } from '../infrastructure/workers/MetricsWorkerClient.js'
import { LRUCache } from './lruCacheHelper.js'
import { useDynamicMetricsStore } from './useDynamicMetricsStore.js'

/**
 * Prefijo utilizado para persistir en `localStorage` los datasets comprimidos en UTF-16.
 */
const LOCAL_CACHE_SPRINT_KEY_PREFIX = 'epic_v1_sprint_utf16:'

/**
 * Estructura inicial vacía para las 6 categorías visuales de campos en la UI.
 *
 * @returns {Object} Grupos vacíos por tipo semántico
 */
function createEmptyGroupedFieldsForUi() {
  return {
    [UI_FIELD_GROUPS.DATE]: [],
    [UI_FIELD_GROUPS.STATUS_AND_CATEGORY]: [],
    [UI_FIELD_GROUPS.NUMERIC]: [],
    [UI_FIELD_GROUPS.USER]: [],
    [UI_FIELD_GROUPS.TAGS]: [],
    [UI_FIELD_GROUPS.NEW_CUSTOM]: [],
  }
}

/**
 * Lee de manera segura desde `localStorage` tolerando entornos sin DOM (tests Node.js)
 * o cuotas agotadas del navegador.
 *
 * @param {string} storageKey - Clave en `localStorage`
 * @returns {string|null} Cadena UTF-16 almacenada o `null`
 */
function safeReadLocalStorage(storageKey) {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(storageKey)
  } catch {
    return null
  }
}

/**
 * Escribe de manera segura en `localStorage` sin interrumpir el flujo en caso de cuota llena.
 *
 * @param {string} storageKey - Clave en `localStorage`
 * @param {string} utf16Payload - Cadena comprimida en UTF-16
 */
function safeWriteLocalStorage(storageKey, utf16Payload) {
  try {
    if (typeof localStorage === 'undefined' || !utf16Payload) return
    localStorage.setItem(storageKey, utf16Payload)
  } catch {
    // Si el almacenamiento del navegador está lleno, continuar operando en RAM + LRUCache
  }
}

export const useSchemaCatalogStore = defineStore('epicSchemaCatalog', () => {
  // Caché LRU en memoria para cambios instantáneos entre hasta 50 Sprints recientes
  const datasetLruCache = new LRUCache(50)

  // ==========================================================================
  // ESTADO REACTIVO SUPERFICIAL (`shallowRef`)
  // ==========================================================================
  const activeSprintId = shallowRef('')
  const detectedSprintName = shallowRef('')
  const prunedRows = shallowRef([])
  const schemaCatalog = shallowRef({})
  const groupedFieldsForUi = shallowRef(createEmptyGroupedFieldsForUi())
  const newlyDetectedColumns = shallowRef([])

  /**
   * Mapa inmutable indexado por `sprintId` con los paquetes de datos cargados en sesión:
   * `{ [sprintId]: { sprintId, sprintName, detectedSprintName, prunedRows, schemaCatalog, groupedFieldsForUi, newlyDetectedColumns, rowCount, reconciliationAudit, compression, updatedAt } }`
   */
  const sprintsDatasetMap = shallowRef({})

  const ingestionAudit = shallowRef(null)
  const lastReconciliationAudit = shallowRef(null)
  const isIngesting = shallowRef(false)
  const ingestionError = shallowRef(null)

  /**
   * Limpia y reinicia por completo cualquier caché LRU, mapa de datasets y
   * estructuras en memoria para aislar totalmente la carga de un nuevo sprint.
   */
  function resetAllIngestionCaches() {
    datasetLruCache.clear()
    sprintsDatasetMap.value = {}
    activeSprintId.value = ''
    detectedSprintName.value = ''
    prunedRows.value = []
    schemaCatalog.value = {}
    groupedFieldsForUi.value = createEmptyGroupedFieldsForUi()
    newlyDetectedColumns.value = []
    ingestionAudit.value = null
    lastReconciliationAudit.value = null
    ingestionError.value = null
  }

  // Registrar hook de limpieza en el adaptador de ingesta para desacoplar y automatizar la purga
  registerIngestionResetHook(() => {
    datasetLruCache.clear()
    prunedRows.value = []
    schemaCatalog.value = {}
    groupedFieldsForUi.value = createEmptyGroupedFieldsForUi()
    newlyDetectedColumns.value = []
    ingestionAudit.value = null
    lastReconciliationAudit.value = null
    ingestionError.value = null
  })

  // ==========================================================================
  // PROPIEDADES COMPUTADAS
  // ==========================================================================
  const hasRealCsvData = computed(
    () => Array.isArray(prunedRows.value) && prunedRows.value.length > 0
  )

  const totalActiveRowsCount = computed(() =>
    Array.isArray(prunedRows.value) ? prunedRows.value.length : 0
  )

  const availableSprintIds = computed(() => Object.keys(sprintsDatasetMap.value))

  // ==========================================================================
  // MÉTODOS INTERNOS DE SINCRONIZACIÓN E HIDRATACIÓN
  // ==========================================================================

  /**
   * Aplica un paquete procesado como contexto activo del Store reemplazando las
   * referencias superficiales (`shallowRef`) en `O(1)` y actualizando `sprintsDatasetMap`.
   *
   * @param {Object} bundle - Paquete emitido por el Web Worker o reconstruido de caché
   */
  function commitDatasetBundleToState(bundle) {
    const resolvedId = String(bundle.sprintId || 'sprint-default').trim()
    const resolvedName = String(
      bundle.sprintName || bundle.detectedSprintName || 'Sprint Sin Nombre'
    ).trim()

    const safeRows = Array.isArray(bundle.prunedRows) ? bundle.prunedRows : []
    const resolvedAudit =
      bundle.ingestionAudit ||
      bundle.prunedRows?.ingestionAudit ||
      (safeRows.length > 0 ? buildIngestionAuditFromRows(safeRows) : null)

    const datasetRecord = Object.freeze({
      sprintId: resolvedId,
      sprintName: resolvedName,
      detectedSprintName: bundle.detectedSprintName || resolvedName,
      rowCount: safeRows.length,
      prunedRows: safeRows,
      schemaCatalog: bundle.schemaCatalog || {},
      groupedFieldsForUi:
        bundle.groupedFieldsForUi || createEmptyGroupedFieldsForUi(),
      newlyDetectedColumns: bundle.newlyDetectedColumns || [],
      ingestionAudit: resolvedAudit,
      reconciliationAudit: bundle.reconciliationAudit || null,
      compression: bundle.compression || null,
      updatedAt: bundle.processedAt || new Date().toISOString(),
    })

    activeSprintId.value = resolvedId
    detectedSprintName.value = datasetRecord.detectedSprintName
    prunedRows.value = datasetRecord.prunedRows
    schemaCatalog.value = datasetRecord.schemaCatalog
    groupedFieldsForUi.value = datasetRecord.groupedFieldsForUi
    newlyDetectedColumns.value = datasetRecord.newlyDetectedColumns
    ingestionAudit.value = datasetRecord.ingestionAudit
    lastReconciliationAudit.value = datasetRecord.reconciliationAudit

    sprintsDatasetMap.value = {
      ...sprintsDatasetMap.value,
      [resolvedId]: datasetRecord,
    }

    datasetLruCache.set(resolvedId, datasetRecord)

    // Persistir instantánea UTF-16 ultracomprimida en localStorage para rehidratación 0ms
    const utf16 =
      bundle.compression?.localCacheUtf16 ||
      compressForLocalCache({
        sprintId: resolvedId,
        sprintName: resolvedName,
        prunedRows: datasetRecord.prunedRows,
        newlyDetectedColumns: datasetRecord.newlyDetectedColumns,
        ingestionAudit: datasetRecord.ingestionAudit,
      })

    safeWriteLocalStorage(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${resolvedId}`, utf16)

    return datasetRecord
  }

  /**
   * Recupera el paquete de datos de un Sprint buscando primero en `LRUCache`, luego
   * en `sprintsDatasetMap` y finalmente descomprimiendo desde `localStorage` UTF-16.
   *
   * @param {string} sprintId - Identificador del Sprint
   * @returns {Object|null} Registro del Sprint o `null` si no existe
   */
  function getSprintDatasetById(sprintId) {
    const cleanId = String(sprintId ?? '').trim()
    if (!cleanId) return null

    const fromLru = datasetLruCache.get(cleanId)
    if (fromLru) return fromLru

    const fromMap = sprintsDatasetMap.value[cleanId]
    if (fromMap) {
      datasetLruCache.set(cleanId, fromMap)
      return fromMap
    }

    const cachedUtf16 = safeReadLocalStorage(
      `${LOCAL_CACHE_SPRINT_KEY_PREFIX}${cleanId}`
    )
    if (cachedUtf16) {
      try {
        const decompressed = decompressFromLocalCache(cachedUtf16)
        if (decompressed && Array.isArray(decompressed.prunedRows)) {
          const reprocessedRows = reprocessStoredSprintRows(decompressed.prunedRows, {
            targetSprintName: decompressed.sprintName,
            previousAudit: decompressed.ingestionAudit || null,
          })
          const resolvedAudit =
            reprocessedRows.ingestionAudit ||
            buildIngestionAuditFromRows(reprocessedRows, {
              savedHeaderMeta: decompressed.ingestionAudit?.headerMeta || null,
              fileName: decompressed.ingestionAudit?.fileName || '',
            })
          const reprofiled = profileDynamicSchema({
            prunedRows: reprocessedRows,
            detectedSprintName: decompressed.sprintName,
          })
          const refreshedUtf16 =
            compressForLocalCache({
              sprintId: cleanId,
              sprintName: decompressed.sprintName || reprofiled.detectedSprintName || cleanId,
              prunedRows: reprofiled.prunedRows,
              newlyDetectedColumns: reprofiled.newlyDetectedColumns,
              ingestionAudit: resolvedAudit,
            }) || cachedUtf16
          safeWriteLocalStorage(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${cleanId}`, refreshedUtf16)

          const hydratedRecord = Object.freeze({
            sprintId: cleanId,
            sprintName:
              decompressed.sprintName || reprofiled.detectedSprintName || cleanId,
            detectedSprintName: reprofiled.detectedSprintName,
            rowCount: reprofiled.prunedRows.length,
            prunedRows: reprofiled.prunedRows,
            schemaCatalog: reprofiled.schemaCatalog,
            groupedFieldsForUi: reprofiled.groupedFieldsForUi,
            newlyDetectedColumns: reprofiled.newlyDetectedColumns,
            ingestionAudit: resolvedAudit,
            reconciliationAudit: null,
            compression: { localCacheUtf16: refreshedUtf16 },
            updatedAt: new Date().toISOString(),
          })

          sprintsDatasetMap.value = {
            ...sprintsDatasetMap.value,
            [cleanId]: hydratedRecord,
          }
          datasetLruCache.set(cleanId, hydratedRecord)
          return hydratedRecord
        }
      } catch {
        // Ignorar caché corrupta y retornar null
      }
    }

    return null
  }

  // ==========================================================================
  // ACCIONES PRINCIPALES DE INGESTA Y CONCILIACIÓN SEMANAL
  // ==========================================================================

  /**
   * 1. Carga e Ingesta Inicial de CSV en la Creación de un Sprint:
   *    Ejecuta en segundo plano (`MetricsEngine.worker.js`) la validación, poda de
   *    `'Due Date'` (#11), perfilado de `schemaCatalog` / `groupedFieldsForUi`,
   *    cálculo de los 8 KPIs, evaluación de recetas activas y compresión LZW,
   *    hidratando automáticamente este Store y `useDynamicMetricsStore`.
   *
   * @param {string|Blob|File} csvText - Contenido o archivo CSV exportado desde ClickUp
   * @param {Object} [config={}] - Configuración (`sprintId`, `sprintName`, `complexityWeights`)
   * @returns {Promise<Object>} Paquete completo procesado por el Web Worker
   */
  async function ingestCsvForSprintCreation(csvText, config = {}) {
    isIngesting.value = true
    ingestionError.value = null

    try {
      // OBLIGATORIO Y AUTOMATIZADO: Limpiar estado previo y cachés globales para aislamiento total
      resetGlobalIngestionState()
      resetAllIngestionCaches()

      const metricsStore = useDynamicMetricsStore()
      metricsStore.resetAllDynamicMetricsCaches()

      const targetSprintId = String(config?.sprintId || '').trim()
      if (targetSprintId) {
        datasetLruCache.delete(targetSprintId)
        metricsStore.invalidateSprintCaches(targetSprintId)
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${targetSprintId}`)
          }
        } catch {}
      }
      const activeRecipes = metricsStore.getEffectiveRecipesForSprint(targetSprintId)

      const worker = getMetricsWorker()
      const workerResult = await worker.processRawCsvFullPipeline(
        csvText,
        config,
        activeRecipes
      )

      commitDatasetBundleToState(workerResult)
      metricsStore.applyWorkerMetricsBundle(workerResult)

      return workerResult
    } catch (error) {
      const message =
        error?.message || 'Error al procesar el archivo CSV para crear el Sprint.'
      ingestionError.value = message
      throw error
    } finally {
      isIngesting.value = false
    }
  }

  /**
   * 2. Conciliación Incremental "Viernes a Viernes" (`updateActiveSprintCsvMidSprint`):
   *    Toma las filas previas del `sprintId` indicado y las concilia contra el nuevo
   *    corte CSV semanal (`newFridayCsvText`) indexando por `'Task ID'` (#13):
   *      - Actualiza estados existentes (ej. de `'EN CURSO'` a `'EN PROGRESO'` o `'APROBADO'`).
   *      - Anexa nuevas tareas ingresadas durante la semana.
   *      - Incorpora y clasifica automáticamente cualquier Campo Nuevo añadido al CSV.
   *      - Invalida cachés obsoletas de ese Sprint y recalcula los 8 KPIs + recetas dinámicas.
   *
   * @param {string} sprintId - Identificador del Sprint existente a actualizar
   * @param {string|Blob|File} newFridayCsvText - Nuevo archivo o cadena CSV del viernes actual
   * @param {Object} [config={}] - Parámetros adicionales opcionales (`sprintName`, `complexityWeights`)
   * @returns {Promise<Object>} Resultado conciliado con `reconciliationAudit` y métricas al día
   */
  async function updateActiveSprintCsvMidSprint(
    sprintId,
    newFridayCsvText,
    config = {}
  ) {
    const cleanSprintId = String(sprintId || activeSprintId.value || '').trim()
    if (!cleanSprintId) {
      throw new Error(
        'Se requiere especificar el sprintId para conciliar el nuevo corte CSV semanal.'
      )
    }

    isIngesting.value = true
    ingestionError.value = null

    try {
      // Capturar filas previas ANTES de reiniciar cachés en memoria
      const existingDataset = getSprintDatasetById(cleanSprintId)
      const previousRows = Array.isArray(config?.previousRows) && config.previousRows.length > 0
        ? config.previousRows
        : existingDataset
          ? existingDataset.prunedRows
          : activeSprintId.value === cleanSprintId
            ? prunedRows.value
            : []
      const fallbackSprintName =
        config?.sprintName || existingDataset?.sprintName || detectedSprintName.value

      // OBLIGATORIO Y AUTOMATIZADO: Limpiar estado global previo antes de conciliar
      resetGlobalIngestionState()

      const metricsStore = useDynamicMetricsStore()
      const activeRecipes = metricsStore.getEffectiveRecipesForSprint(cleanSprintId)

      const worker = getMetricsWorker()
      const reconciledResult = await worker.reconcileWeeklyCsvUpdate(
        previousRows,
        newFridayCsvText,
        {
          ...config,
          sprintId: cleanSprintId,
          sprintName: fallbackSprintName,
        },
        activeRecipes
      )

      // Purgar entradas previas de este Sprint en las cachés LRU antes de fijar el nuevo estado
      datasetLruCache.delete(cleanSprintId)
      metricsStore.invalidateSprintCaches(cleanSprintId)

      commitDatasetBundleToState(reconciledResult)
      metricsStore.applyWorkerMetricsBundle(reconciledResult)

      return reconciledResult
    } catch (error) {
      const message =
        error?.message ||
        'Error al conciliar la actualización semanal del CSV en el Sprint.'
      ingestionError.value = message
      throw error
    } finally {
      isIngesting.value = false
    }
  }

  /**
   * Activa en memoria (`0ms` desde `LRUCache` o caché local UTF-16) el dataset de
   * un Sprint previamente cargado sin requerir re-subir el CSV.
   *
   * @param {string} sprintId - Identificador del Sprint a activar
   * @returns {boolean} `true` si el Sprint fue hallado y activado
   */
  function activateSprintDataset(sprintId) {
    const dataset = getSprintDatasetById(sprintId)
    if (!dataset) return false

    activeSprintId.value = dataset.sprintId
    detectedSprintName.value = dataset.detectedSprintName
    prunedRows.value = dataset.prunedRows
    schemaCatalog.value = dataset.schemaCatalog
    groupedFieldsForUi.value = dataset.groupedFieldsForUi
    newlyDetectedColumns.value = dataset.newlyDetectedColumns
    ingestionAudit.value =
      dataset.ingestionAudit ||
      (Array.isArray(dataset.prunedRows) && dataset.prunedRows.length > 0
        ? buildIngestionAuditFromRows(dataset.prunedRows)
        : null)
    lastReconciliationAudit.value = dataset.reconciliationAudit

    const metricsStore = useDynamicMetricsStore()
    const restored = metricsStore.restoreCachedSprintMetricsIfAvailable(dataset.sprintId)
    if (!restored && Array.isArray(dataset.prunedRows) && dataset.prunedRows.length > 0) {
      metricsStore
        .recalculateMetricsFromRows(dataset.prunedRows, {
          sprintId: dataset.sprintId,
          sprintName: dataset.sprintName,
        })
        .catch(() => {})
    }

    return true
  }

  /**
   * Hidrata un Sprint comprimido proveniente de Cloud Firestore (`compressForFirestore`).
   *
   * @param {string} sprintId - Identificador del Sprint
   * @param {string|Object} firestoreBase64Payload - Cadena Base64 o sobre comprimido
   * @param {Object} [config={}] - Configuración adicional
   * @returns {Promise<Object|null>} Dataset hidratado y métricas calculadas
   */
  async function hydrateSprintFromFirestorePayload(
    sprintId,
    firestoreBase64Payload,
    config = {}
  ) {
    const unpacked = decompressFromFirestore(firestoreBase64Payload)
    if (!unpacked || !Array.isArray(unpacked.prunedRows)) return null

    const targetSprintName = config?.sprintName || unpacked.sprintName
    const reprocessedRows = reprocessStoredSprintRows(unpacked.prunedRows, {
      targetSprintName,
      previousAudit: unpacked.ingestionAudit || null,
    })

    const profiled = profileDynamicSchema({
      prunedRows: reprocessedRows,
      detectedSprintName: targetSprintName,
    })

    const record = commitDatasetBundleToState({
      sprintId: sprintId || unpacked.sprintId,
      sprintName: config?.sprintName || unpacked.sprintName || profiled.detectedSprintName,
      ingestionAudit:
        reprocessedRows.ingestionAudit || unpacked.ingestionAudit || null,
      ...profiled,
    })

    const metricsStore = useDynamicMetricsStore()
    await metricsStore.recalculateMetricsFromRows(record.prunedRows, {
      sprintId: record.sprintId,
      sprintName: record.sprintName,
      complexityWeights: config?.complexityWeights,
    })

    return record
  }

  /**
   * Limpia el contexto activo de esquema y tareas o elimina un Sprint puntual de la sesión.
   *
   * @param {string} [sprintIdToRemove=''] - Si se indica, elimina únicamente ese Sprint
   */
  function clearSchemaContext(sprintIdToRemove = '') {
    if (sprintIdToRemove) {
      datasetLruCache.delete(sprintIdToRemove)
      const nextMap = { ...sprintsDatasetMap.value }
      delete nextMap[sprintIdToRemove]
      sprintsDatasetMap.value = nextMap

      if (activeSprintId.value === sprintIdToRemove) {
        activeSprintId.value = ''
        detectedSprintName.value = ''
        prunedRows.value = []
        schemaCatalog.value = {}
        groupedFieldsForUi.value = createEmptyGroupedFieldsForUi()
        newlyDetectedColumns.value = []
        ingestionAudit.value = null
        lastReconciliationAudit.value = null
      }
      return
    }

    datasetLruCache.clear()
    activeSprintId.value = ''
    detectedSprintName.value = ''
    prunedRows.value = []
    schemaCatalog.value = {}
    groupedFieldsForUi.value = createEmptyGroupedFieldsForUi()
    newlyDetectedColumns.value = []
    sprintsDatasetMap.value = {}
    ingestionAudit.value = null
    lastReconciliationAudit.value = null
    ingestionError.value = null
  }

  return {
    // Estado shallowRef
    activeSprintId,
    detectedSprintName,
    prunedRows,
    schemaCatalog,
    groupedFieldsForUi,
    newlyDetectedColumns,
    sprintsDatasetMap,
    ingestionAudit,
    lastReconciliationAudit,
    isIngesting,
    ingestionError,

    // Computadas
    hasRealCsvData,
    totalActiveRowsCount,
    availableSprintIds,

    // Acciones
    resetAllIngestionCaches,
    ingestCsvForSprintCreation,
    updateActiveSprintCsvMidSprint,
    activateSprintDataset,
    getSprintDatasetById,
    hydrateSprintFromFirestorePayload,
    clearSchemaContext,
    getCacheStats: () => datasetLruCache.getStats(),
  }
})

export default useSchemaCatalogStore

