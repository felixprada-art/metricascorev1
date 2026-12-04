/**
 * ============================================================================
 * Store de Estado Reactivo Blindado: useSchemaCatalogStore.js
 * Capa: State / Schema & CSV Datasets
 * Descripción:
 *   Gestiona en Pinia (`shallowRef`) los conjuntos de tareas sanitizadas (`prunedRows`),
 *   el catálogo semántico de columnas (`schemaCatalog`), los grupos visuales listos
 *   para selectores (`groupedFieldsForUi`: Fecha, Estado, Numérico, Usuario, Tags
 *   y Campos Nuevos), la matriz de disponibilidad real de datos (`columnAvailability`
 *   con candados `'SIN_DATOS_CSV'`), las tareas incongruentes aisladas (`incongruentTasks`),
 *   el formato detectado (`exportFormat`), el nombre detectado del Sprint
 *   (`detectedSprintName`) y el mapa indexado de Sprints cargados (`sprintsDatasetMap`).
 *
 *   Blindaje de Rendimiento y Memoria:
 *   - Utiliza `shallowRef()` en todas las colecciones masivas para impedir que
 *     Vue 3 envuelva en Proxies profundos miles de celdas CSV de ClickUp.
 *   - Incorpora una `LRUCache(50)` en memoria combinada con persistencia local
 *     comprimida en UTF-16 (`PayloadCompressionService`) para alternar entre Sprints
 *     en `0ms` sin bloquear el hilo principal.
 *   - Delega el parseo inicial (`ingestCsvForSprintCreation`) y la conciliación
 *     semanal no destructiva viernes a viernes (`updateActiveSprintCsvMidSprint`)
 *     al Web Worker mediante `getMetricsWorker()`.
 * ============================================================================
 */

import { defineStore } from 'pinia'
import { computed, shallowRef, toRaw } from 'vue'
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
 * Extrae la colección de tareas incongruentes desde el paquete o filtrando las filas.
 *
 * @param {Array<Object>} rows - Filas sanitizadas del Sprint
 * @param {Array<Object>} [explicitIncongruent] - Lista explícita provista por el Worker
 * @returns {Array<Object>} Tareas marcadas fuera del alcance oficial del Sprint
 */
export function resolveIncongruentTasksFromBundle(rows = [], explicitIncongruent) {
  const rawExplicit = toRaw(explicitIncongruent)
  if (Array.isArray(rawExplicit) && rawExplicit.length > 0) {
    return rawExplicit
  }
  const rawRows = toRaw(rows)
  if (Array.isArray(rawRows?.incongruentTasks) && rawRows.incongruentTasks.length > 0) {
    return rawRows.incongruentTasks
  }
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    return Array.isArray(rawExplicit) ? rawExplicit : []
  }
  return rawRows.filter(
    (row) =>
      row &&
      (row.isIncongruent === true ||
        row.isOfficialSprintTask === false ||
        row.isForeignSquadTask === true ||
        Boolean(row.incongruenceType))
  )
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
 * Escribe de manera segura en `localStorage`. Si se alcanza `QuotaExceededError`,
 * desaloja únicamente las entradas más antiguas `epic_v1_sprint_utf16:*` sin tocar
 * `epic_sprints_v1` ni abortar el flujo.
 *
 * @param {string} storageKey - Clave en `localStorage`
 * @param {string} utf16Payload - Cadena comprimida en UTF-16
 */
function safeWriteLocalStorage(storageKey, utf16Payload) {
  if (typeof localStorage === 'undefined' || !utf16Payload) return
  try {
    localStorage.setItem(storageKey, utf16Payload)
  } catch (err) {
    const isQuotaErr =
      err?.name === 'QuotaExceededError' ||
      err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err?.code === 22 ||
      err?.code === 1014 ||
      /quota/i.test(String(err?.message || err?.name || ''))

    if (!isQuotaErr) return

    try {
      const candidateKeys = []
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i)
        if (
          key &&
          key !== storageKey &&
          key.startsWith(LOCAL_CACHE_SPRINT_KEY_PREFIX)
        ) {
          candidateKeys.push(key)
        }
      }
      for (const oldKey of candidateKeys) {
        localStorage.removeItem(oldKey)
        try {
          localStorage.setItem(storageKey, utf16Payload)
          return
        } catch {
          // Seguir liberando la siguiente entrada UTF-16 más antigua
        }
      }
    } catch {
      // Si el almacenamiento sigue lleno, continuar operando en RAM + LRUCache
    }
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
  const exportFormat = shallowRef('SOLO_VISIBLES')
  const prunedRows = shallowRef([])
  const schemaCatalog = shallowRef({})
  const groupedFieldsForUi = shallowRef(createEmptyGroupedFieldsForUi())
  const columnAvailability = shallowRef({})
  const incongruentTasks = shallowRef([])
  const newlyDetectedColumns = shallowRef([])

  /**
   * Mapa inmutable indexado por `sprintId` con los paquetes de datos cargados en sesión:
   * `{ [sprintId]: { sprintId, sprintName, detectedSprintName, exportFormat, prunedRows, incongruentTasks, schemaCatalog, groupedFieldsForUi, columnAvailability, newlyDetectedColumns, rowCount, ingestionAudit, reconciliationAudit, compression, updatedAt } }`
   */
  const sprintsDatasetMap = shallowRef({})

  const ingestionAudit = shallowRef(null)
  const lastReconciliationAudit = shallowRef(null)
  const isIngesting = shallowRef(false)
  const ingestionError = shallowRef(null)

  /**
   * Reinicia las referencias superficiales activas del Sprint en curso.
   */
  function clearActiveShallowRefs() {
    activeSprintId.value = ''
    detectedSprintName.value = ''
    exportFormat.value = 'SOLO_VISIBLES'
    prunedRows.value = []
    schemaCatalog.value = {}
    groupedFieldsForUi.value = createEmptyGroupedFieldsForUi()
    columnAvailability.value = {}
    incongruentTasks.value = []
    newlyDetectedColumns.value = []
    ingestionAudit.value = null
    lastReconciliationAudit.value = null
    ingestionError.value = null
  }

  /**
   * Elimina de un `Storage` (`localStorage` o `sessionStorage`) todos los payloads
   * CSV comprimidos (`lz-string` UTF-16) asociados a Sprints.
   *
   * @param {Storage|undefined} storage
   */
  function purgePersistedSprintUtf16Keys(storage) {
    try {
      if (!storage) return
      const keysToDelete = []
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i)
        if (key && key.startsWith(LOCAL_CACHE_SPRINT_KEY_PREFIX)) {
          keysToDelete.push(key)
        }
      }
      keysToDelete.forEach((key) => storage.removeItem(key))
    } catch {
      // Tolerar entornos sin DOM o con almacenamiento restringido
    }
  }

  /**
   * Limpia y reinicia por completo cualquier caché LRU, mapa de datasets y
   * estructuras en memoria para aislar totalmente la carga de un nuevo sprint.
   */
  function resetAllIngestionCaches() {
    datasetLruCache.clear()
    sprintsDatasetMap.value = {}
    clearActiveShallowRefs()
  }

  /**
   * Purga al 100% todos los datasets CSV en memoria (`LRUCache`, `sprintsDatasetMap`,
   * `shallowRef` activos) y todos los payloads comprimidos `lz-string` en `localStorage`
   * y `sessionStorage` (`epic_v1_sprint_utf16:*`).
   */
  function purgeAllPersistedSprintDatasets() {
    resetAllIngestionCaches()
    isIngesting.value = false
    if (typeof localStorage !== 'undefined') {
      purgePersistedSprintUtf16Keys(localStorage)
    }
    if (typeof sessionStorage !== 'undefined') {
      purgePersistedSprintUtf16Keys(sessionStorage)
    }
  }

  // Registrar hook de limpieza en el adaptador de ingesta para desacoplar y automatizar la purga
  registerIngestionResetHook(() => {
    datasetLruCache.clear()
    prunedRows.value = []
    schemaCatalog.value = {}
    groupedFieldsForUi.value = createEmptyGroupedFieldsForUi()
    columnAvailability.value = {}
    incongruentTasks.value = []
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

  const totalIncongruentTasksCount = computed(() =>
    Array.isArray(incongruentTasks.value) ? incongruentTasks.value.length : 0
  )

  const availableSprintIds = computed(() => Object.keys(sprintsDatasetMap.value))

  // ==========================================================================
  // MÉTODOS INTERNOS DE SINCRONIZACIÓN E HIDRATACIÓN
  // ==========================================================================

  /**
   * Aplica un paquete procesado como contexto activo del Store reemplazando las
   * referencias superficiales (`shallowRef`) en `O(1)`, actualizando `sprintsDatasetMap`
   * y persistiendo comprimido en UTF-16 vía `PayloadCompressionService`.
   *
   * @param {Object} bundle - Paquete emitido por el Web Worker o reconstruido de caché
   * @returns {Object} Registro inmutable almacenado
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

    const resolvedFormat =
      bundle.exportFormat ||
      resolvedAudit?.exportType ||
      bundle.prunedRows?.__exportFormat ||
      'SOLO_VISIBLES'

    const resolvedIncongruent = resolveIncongruentTasksFromBundle(
      safeRows,
      bundle.incongruentTasks
    )

    const datasetRecord = Object.freeze({
      sprintId: resolvedId,
      sprintName: resolvedName,
      detectedSprintName: bundle.detectedSprintName || resolvedName,
      exportFormat: resolvedFormat,
      rowCount: safeRows.length,
      prunedRows: safeRows,
      incongruentTasks: resolvedIncongruent,
      schemaCatalog: bundle.schemaCatalog || {},
      groupedFieldsForUi:
        bundle.groupedFieldsForUi || createEmptyGroupedFieldsForUi(),
      columnAvailability: bundle.columnAvailability || {},
      newlyDetectedColumns: bundle.newlyDetectedColumns || [],
      ingestionAudit: resolvedAudit,
      reconciliationAudit: bundle.reconciliationAudit || null,
      compression: bundle.compression || null,
      updatedAt: bundle.processedAt || new Date().toISOString(),
    })

    activeSprintId.value = resolvedId
    detectedSprintName.value = datasetRecord.detectedSprintName
    exportFormat.value = datasetRecord.exportFormat
    prunedRows.value = datasetRecord.prunedRows
    schemaCatalog.value = datasetRecord.schemaCatalog
    groupedFieldsForUi.value = datasetRecord.groupedFieldsForUi
    columnAvailability.value = datasetRecord.columnAvailability
    incongruentTasks.value = datasetRecord.incongruentTasks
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
        exportFormat: datasetRecord.exportFormat,
        prunedRows: datasetRecord.prunedRows,
        columnAvailability: datasetRecord.columnAvailability,
        newlyDetectedColumns: datasetRecord.newlyDetectedColumns,
        ingestionAudit: datasetRecord.ingestionAudit,
      })

    safeWriteLocalStorage(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${resolvedId}`, utf16)

    return datasetRecord
  }

  /**
   * Consulta pura en memoria (O(1), sin descompresión LZW ni escrituras a localStorage)
   * ideal para usarse dentro de `computed` y ciclos de render de vistas.
   *
   * @param {string} sprintId - Identificador del Sprint
   * @returns {Object|null} Registro en memoria del Sprint o `null`
   */
  function peekSprintDatasetById(sprintId) {
    const cleanId = String(sprintId ?? '').trim()
    if (!cleanId) return null
    return datasetLruCache.get(cleanId) || sprintsDatasetMap.value[cleanId] || null
  }

  /**
   * Recupera el paquete de datos de un Sprint buscando primero en `LRUCache`, luego
   * en `sprintsDatasetMap` y finalmente descomprimiendo desde `localStorage` UTF-16.
   *
   * @param {string} sprintId - Identificador del Sprint
   * @param {Object} [options={}] - Opciones opcionales de Squad/Producto
   * @returns {Object|null} Registro del Sprint o `null` si no existe
   */
  function getSprintDatasetById(sprintId, options = {}) {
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
          const reprocessedRows = reprocessStoredSprintRows(
            decompressed.prunedRows,
            {
              targetSprintName:
                decompressed.ingestionAudit?.detectedSprintName ||
                decompressed.detectedSprintName ||
                decompressed.sprintName,
              previousAudit: decompressed.ingestionAudit || null,
              squadId: options?.squadId,
              squadName: options?.squadName,
              productId: options?.productId,
            }
          )
          const resolvedAudit =
            reprocessedRows.ingestionAudit ||
            buildIngestionAuditFromRows(reprocessedRows, {
              savedHeaderMeta: decompressed.ingestionAudit?.headerMeta || null,
              fileName: decompressed.ingestionAudit?.fileName || '',
            })
          const reprofiled = profileDynamicSchema(
            {
              prunedRows: reprocessedRows,
              detectedSprintName: decompressed.sprintName,
              exportFormat:
                decompressed.exportFormat || resolvedAudit?.exportType,
            },
            options
          )
          const resolvedIncongruent = resolveIncongruentTasksFromBundle(
            reprofiled.prunedRows,
            reprocessedRows.incongruentTasks || decompressed.incongruentTasks
          )

          const refreshedUtf16 =
            compressForLocalCache({
              sprintId: cleanId,
              sprintName:
                decompressed.sprintName || reprofiled.detectedSprintName || cleanId,
              exportFormat: reprofiled.exportFormat,
              prunedRows: reprofiled.prunedRows,
              columnAvailability: reprofiled.columnAvailability,
              newlyDetectedColumns: reprofiled.newlyDetectedColumns,
              ingestionAudit: resolvedAudit,
            }) || cachedUtf16
          safeWriteLocalStorage(
            `${LOCAL_CACHE_SPRINT_KEY_PREFIX}${cleanId}`,
            refreshedUtf16
          )

          const hydratedRecord = Object.freeze({
            sprintId: cleanId,
            sprintName:
              decompressed.sprintName || reprofiled.detectedSprintName || cleanId,
            detectedSprintName: reprofiled.detectedSprintName,
            exportFormat: reprofiled.exportFormat,
            rowCount: reprofiled.prunedRows.length,
            prunedRows: reprofiled.prunedRows,
            incongruentTasks: resolvedIncongruent,
            schemaCatalog: reprofiled.schemaCatalog,
            groupedFieldsForUi: reprofiled.groupedFieldsForUi,
            columnAvailability: reprofiled.columnAvailability,
            newlyDetectedColumns: reprofiled.newlyDetectedColumns,
            ingestionAudit: resolvedAudit,
            reconciliationAudit: null,
            compression: { localCacheUtf16: refreshedUtf16 },
            updatedAt: new Date().toISOString(),
          })

          // No mutar sprintsDatasetMap.value dentro de un getter de consulta (puede invocarse desde computed);
          // se cachea en LRUCache en O(1) y solo se publica en sprintsDatasetMap dentro de acciones explícitas.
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
   *    `'Due Date'`, perfilado de `schemaCatalog`, `groupedFieldsForUi` y
   *    `columnAvailability`, detección de `incongruentTasks`, cálculo de los **7 KPIs**,
   *    evaluación de recetas activas y compresión LZW (`PayloadCompressionService`),
   *    hidratando automáticamente este Store y `useDynamicMetricsStore`.
   *
   * @param {string|Blob|File} csvText - Contenido o archivo CSV exportado desde ClickUp
   * @param {Object} [config={}] - Configuración (`sprintId`, `sprintName`, `squadId`, `isWebSquad`, `complexityWeights`)
   * @returns {Promise<Object>} Paquete completo procesado por el Web Worker
   */
  async function ingestCsvForSprintCreation(csvText, config = {}) {
    isIngesting.value = true
    ingestionError.value = null

    try {
      // Conservar referencias de otros Sprints previos en sesión para comparativas Multi-Sprint
      const preservedOtherSprints = { ...sprintsDatasetMap.value }

      // OBLIGATORIO Y AUTOMATIZADO: Limpiar estado activo y cachés globales de ingesta
      resetGlobalIngestionState()
      clearActiveShallowRefs()

      const metricsStore = useDynamicMetricsStore()
      const targetSprintId = String(config?.sprintId || '').trim()

      if (targetSprintId) {
        delete preservedOtherSprints[targetSprintId]
        datasetLruCache.delete(targetSprintId)
        metricsStore.invalidateSprintCaches(targetSprintId)
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(
              `${LOCAL_CACHE_SPRINT_KEY_PREFIX}${targetSprintId}`
            )
          }
        } catch { }
      }

      sprintsDatasetMap.value = preservedOtherSprints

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
   *    Toma las filas previas del `sprintId` indicado y las concilia de forma NO
   *    destructiva contra el nuevo corte CSV semanal (`newFridayCsvText`) indexando
   *    por `'Task ID'`:
   *      - Actualiza estados existentes auditando `previousStatus` y `statusChangedOnUpdate`.
   *      - Preserva columnas históricas (`tags`, `Parent ID`, `Date Created`, etc.) si el
   *        corte del viernes viene en `'SOLO_VISIBLES'`.
   *      - Anexa nuevas tareas e incorpora automáticamente cualquier Campo Nuevo.
   *      - Invalida cachés obsoletas de ese Sprint, recalcula los **7 KPIs** + recetas
   *        dinámicas y persiste comprimido vía `PayloadCompressionService`.
   *
   * @param {string} sprintId - Identificador del Sprint existente a actualizar
   * @param {string|Blob|File} newFridayCsvText - Nuevo archivo o cadena CSV del viernes actual
   * @param {Object} [config={}] - Parámetros adicionales opcionales (`sprintName`, `squadId`, `complexityWeights`)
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
      const existingDataset = getSprintDatasetById(cleanSprintId, config)
      const previousRows =
        Array.isArray(config?.previousRows) && config.previousRows.length > 0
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
   * @param {Object} [options={}] - Opciones contextuales (`squadId`, `productId`)
   * @returns {boolean} `true` si el Sprint fue hallado y activado
   */
  function activateSprintDataset(sprintId, options = {}) {
    const dataset = getSprintDatasetById(sprintId, options)
    if (!dataset) return false

    if (sprintsDatasetMap.value[dataset.sprintId] !== dataset) {
      sprintsDatasetMap.value = {
        ...sprintsDatasetMap.value,
        [dataset.sprintId]: dataset,
      }
    }

    activeSprintId.value = dataset.sprintId
    detectedSprintName.value = dataset.detectedSprintName
    exportFormat.value = dataset.exportFormat || 'SOLO_VISIBLES'
    prunedRows.value = dataset.prunedRows
    schemaCatalog.value = dataset.schemaCatalog
    groupedFieldsForUi.value = dataset.groupedFieldsForUi
    columnAvailability.value = dataset.columnAvailability || {}
    incongruentTasks.value = dataset.incongruentTasks || []
    newlyDetectedColumns.value = dataset.newlyDetectedColumns
    ingestionAudit.value =
      dataset.ingestionAudit ||
      (Array.isArray(dataset.prunedRows) && dataset.prunedRows.length > 0
        ? buildIngestionAuditFromRows(dataset.prunedRows)
        : null)
    lastReconciliationAudit.value = dataset.reconciliationAudit

    const metricsStore = useDynamicMetricsStore()
    const restored = metricsStore.restoreCachedSprintMetricsIfAvailable(
      dataset.sprintId
    )
    if (
      !options?.skipAutoRecalculate &&
      !restored &&
      Array.isArray(dataset.prunedRows) &&
      dataset.prunedRows.length > 0
    ) {
      metricsStore
        .recalculateMetricsFromRows(dataset.prunedRows, {
          sprintId: dataset.sprintId,
          sprintName: dataset.sprintName,
          schemaCatalog: dataset.schemaCatalog,
          columnAvailability: dataset.columnAvailability,
          incongruentTasks: dataset.incongruentTasks,
          squadId: options?.squadId,
          productId: options?.productId,
        })
        .catch(() => { })
    }

    return true
  }

  /**
   * Hidrata un Sprint comprimido proveniente de Cloud Firestore (`compressForFirestore` /
   * `decompressFromFirestore`).
   *
   * @param {string} sprintId - Identificador del Sprint
   * @param {string|Object} firestoreBase64Payload - Cadena Base64 o sobre comprimido
   * @param {Object} [config={}] - Configuración adicional (`sprintName`, `squadId`, `complexityWeights`)
   * @returns {Promise<Object|null>} Dataset hidratado y métricas calculadas
   */
  async function hydrateSprintFromFirestorePayload(
    sprintId,
    firestoreBase64Payload,
    config = {}
  ) {
    const unpacked = decompressFromFirestore(firestoreBase64Payload)
    if (!unpacked || !Array.isArray(unpacked.prunedRows)) return null

    const targetSprintName =
      unpacked.ingestionAudit?.detectedSprintName ||
      unpacked.detectedSprintName ||
      config?.sprintName ||
      unpacked.sprintName
    const reprocessedRows = reprocessStoredSprintRows(unpacked.prunedRows, {
      targetSprintName,
      previousAudit: unpacked.ingestionAudit || null,
      squadId: config?.squadId,
      squadName: config?.squadName,
      productId: config?.productId,
    })

    const profiled = profileDynamicSchema(
      {
        prunedRows: reprocessedRows,
        detectedSprintName: targetSprintName,
        exportFormat: unpacked.exportFormat,
      },
      config
    )

    const resolvedIncongruent = resolveIncongruentTasksFromBundle(
      profiled.prunedRows,
      reprocessedRows.incongruentTasks || unpacked.incongruentTasks
    )

    const record = commitDatasetBundleToState({
      sprintId: sprintId || unpacked.sprintId,
      sprintName:
        config?.sprintName || unpacked.sprintName || profiled.detectedSprintName,
      ingestionAudit:
        reprocessedRows.ingestionAudit || unpacked.ingestionAudit || null,
      incongruentTasks: resolvedIncongruent,
      ...profiled,
    })

    const metricsStore = useDynamicMetricsStore()
    await metricsStore.recalculateMetricsFromRows(record.prunedRows, {
      sprintId: record.sprintId,
      sprintName: record.sprintName,
      schemaCatalog: record.schemaCatalog,
      columnAvailability: record.columnAvailability,
      incongruentTasks: record.incongruentTasks,
      squadId: config?.squadId,
      squadName: config?.squadName,
      productId: config?.productId,
      isWebSquad: config?.isWebSquad,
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

      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(
            `${LOCAL_CACHE_SPRINT_KEY_PREFIX}${sprintIdToRemove}`
          )
        }
      } catch { }

      if (activeSprintId.value === sprintIdToRemove) {
        clearActiveShallowRefs()
      }
      return
    }

    resetAllIngestionCaches()
  }

  return {
    // Estado shallowRef
    activeSprintId,
    detectedSprintName,
    exportFormat,
    prunedRows,
    schemaCatalog,
    groupedFieldsForUi,
    columnAvailability,
    incongruentTasks,
    newlyDetectedColumns,
    sprintsDatasetMap,
    ingestionAudit,
    lastReconciliationAudit,
    isIngesting,
    ingestionError,

    // Computadas
    hasRealCsvData,
    totalActiveRowsCount,
    totalIncongruentTasksCount,
    availableSprintIds,

    // Acciones
    deactivateActiveSprintContext: clearActiveShallowRefs,
    resetAllIngestionCaches,
    purgeAllPersistedSprintDatasets,
    ingestCsvForSprintCreation,
    updateActiveSprintCsvMidSprint,
    activateSprintDataset,
    peekSprintDatasetById,
    getSprintDatasetById,
    hydrateSprintFromFirestorePayload,
    clearSchemaContext,
    getCacheStats: () => datasetLruCache.getStats(),
  }
})

export default useSchemaCatalogStore
