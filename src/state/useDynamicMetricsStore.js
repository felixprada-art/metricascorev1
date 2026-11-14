/**
 * ============================================================================
 * Store de Estado Analítico y Multi-Sprint: useDynamicMetricsStore.js
 * Capa: State / Dynamic Metrics, Multi-Sprint & Advisor Chat
 * Descripción:
 *   Orquesta en Pinia los resultados calculados de los 8 KPIs maestros y series
 *   multigráficas (`advancedMetricsResult`), el ciclo de vida de recetas dinámicas
 *   por Sprint (`sprintCustomRecipes`) y fijadas globales (`pinnedGlobalRecipes`),
 *   el comparador ejecutivo de 2 o más Sprints (`selectedSprintIdsForComparison` y
 *   `multiSprintComparisonSummary`), y el estado conversacional del Asistente de
 *   Recomendación de Métricas (`advisorChatMessages`).
 *
 *   Reglas Arquitectónicas Aplicadas:
 *   1. Prioridad Absoluta de Datos Reales CSV:
 *      `advancedMetricsResult` conserva siempre la verdad matemática calculada
 *      sobre las tareas reales cargadas en el CSV (`hasRealCsvMetrics`), desactivando
 *      automáticamente cualquier dato demostrativo cuando existe ingesta activa.
 *   2. Blindaje Reactivo (`shallowRef` + `LRUCache(50)`):
 *      Impide la observación profunda de datasets `Chart.js` y memoriza cruces
 *      dinámicos y comparativas Multi-Sprint para respuestas en `0ms`.
 *   3. Modal Comparativo Multi-Sprint Limpio:
 *      `generateMultiSprintSummaryModal(sprintIds)` calcula en el Web Worker y expone
 *      únicamente métricas ejecutivas, variaciones porcentuales y `multiSprintCharts`,
 *      omitiendo por completo los listados crudos de tareas de ClickUp.
 * ============================================================================
 */

import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'
import { DEFAULT_ADVISOR_QUICK_PROMPTS } from '../application/dynamic-builder/LocalMetricRecommendationEngine.js'
import { runAllAdvancedMetrics } from '../application/metrics/MetricsEngineOrchestrator.js'
import {
  CHART_TYPES,
  createCustomMetricRecipe,
} from '../domain/recipes/CustomMetricRecipe.js'
import { DEFAULT_COMPLEXITY_WEIGHTS } from '../domain/schema/clickupSchemaConstants.js'
import {
  compressForLocalCache,
  decompressFromLocalCache,
} from '../infrastructure/compression/PayloadCompressionService.js'
import { registerIngestionResetHook } from '../infrastructure/csv/CsvIngestionAdapter.js'
import { getMetricsWorker } from '../infrastructure/workers/MetricsWorkerClient.js'
import { LRUCache } from './lruCacheHelper.js'
import { useSchemaCatalogStore } from './useSchemaCatalogStore.js'

/**
 * Claves de persistencia local comprimida en UTF-16 para recetas personalizadas.
 */
const PINNED_GLOBAL_RECIPES_STORAGE_KEY = 'epic_v1_pinned_global_recipes_utf16'
const SPRINT_CUSTOM_RECIPES_STORAGE_KEY = 'epic_v1_sprint_custom_recipes_utf16'
const LOCAL_METRICS_KEY_PREFIX = 'epic_v1_metrics_utf16:'

/**
 * Carga una estructura comprimida en UTF-16 desde `localStorage` con tolerancia a fallos.
 *
 * @param {string} key - Clave de almacenamiento
 * @param {any} fallbackValue - Valor por defecto cuando no existe o está vacío
 * @returns {any} Estructura descomprimida o `fallbackValue`
 */
function readCompressedLocalState(key, fallbackValue) {
  try {
    if (typeof localStorage === 'undefined') return fallbackValue
    const raw = localStorage.getItem(key)
    if (!raw) return fallbackValue
    const parsed = decompressFromLocalCache(raw)
    return parsed ?? fallbackValue
  } catch {
    return fallbackValue
  }
}

/**
 * Guarda una estructura comprimida en UTF-16 dentro de `localStorage`.
 *
 * @param {string} key - Clave de almacenamiento
 * @param {any} value - Objeto o arreglo serializable
 */
function writeCompressedLocalState(key, value) {
  try {
    if (typeof localStorage === 'undefined') return
    const utf16 = compressForLocalCache(value)
    localStorage.setItem(key, utf16)
  } catch {
    // Continuar en memoria si la cuota local está llena
  }
}

/**
 * Construye un identificador único ligero para los mensajes del Chat Recomendador.
 *
 * @returns {string} ID único de mensaje
 */
function createChatMessageId() {
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export const useDynamicMetricsStore = defineStore('epicDynamicMetrics', () => {
  // Cachés LRU acotadas (50 entradas máx. cada una)
  const sprintMetricsLruCache = new LRUCache(50)
  const recipeEvaluationLruCache = new LRUCache(50)
  const multiSprintComparisonLruCache = new LRUCache(50)

  // ==========================================================================
  // 1. ESTADO DE MÉTRICAS AVANZADAS Y RECETAS DINÁMICAS (`shallowRef`)
  // ==========================================================================
  const advancedMetricsResult = shallowRef(null)
  const sprintMetricsMap = shallowRef({})
  const complexityWeights = shallowRef({ ...DEFAULT_COMPLEXITY_WEIGHTS })

  /**
   * Modalidad gráfica principal activa en la vista del Sprint (`'burndown' | 'doughnut' | 'bar'`).
   */
  const activeChartModality = shallowRef('burndown')

  /**
   * Recetas personalizadas locales indexadas por `sprintId`: `{ [sprintId]: CustomMetricRecipe[] }`.
   */
  const sprintCustomRecipes = shallowRef(
    readCompressedLocalState(SPRINT_CUSTOM_RECIPES_STORAGE_KEY, {})
  )

  /**
   * Recetas personalizadas fijadas globalmente (`isPinnedGlobal: true`), aplicadas a todos los Sprints.
   */
  const pinnedGlobalRecipes = shallowRef(
    readCompressedLocalState(PINNED_GLOBAL_RECIPES_STORAGE_KEY, [])
  )

  /**
   * Resultados calculados de las recetas personalizadas activas sobre el Sprint actual.
   */
  const evaluatedCustomMetrics = shallowRef([])

  /**
   * Previsualización en vivo de la receta que el usuario está editando en el Constructor.
   */
  const livePreviewMetricResult = shallowRef(null)

  const isCalculatingMetrics = shallowRef(false)
  const metricsError = shallowRef(null)

  // ==========================================================================
  // 2. ESTADO DE SELECCIÓN Y COMPARACIÓN MULTI-SPRINT (`shallowRef`)
  // ==========================================================================
  const selectedSprintIdsForComparison = shallowRef([])
  const multiSprintComparisonSummary = shallowRef(null)
  const isMultiSprintModalOpen = shallowRef(false)
  const activeMultiSprintChartTab = shallowRef('burndownComparison')
  const isComputingMultiSprint = shallowRef(false)

  // ==========================================================================
  // 3. ESTADO DEL CHAT RECOMENDADOR INTELIGENTE (`shallowRef`)
  // ==========================================================================
  const advisorChatMessages = shallowRef([])
  const isAdvisorModalOpen = shallowRef(false)
  const isAdvisorThinking = shallowRef(false)

  // ==========================================================================
  // PROPIEDADES COMPUTADAS
  // ==========================================================================

  /**
   * Determina si existen métricas calculadas sobre tareas reales provenientes de un CSV.
   * Garantiza que la interfaz priorice SIEMPRE los datos reales sobre cualquier demo.
   */
  const hasRealCsvMetrics = computed(() =>
    Boolean(
      advancedMetricsResult.value &&
        Number(advancedMetricsResult.value.totalTasks) > 0
    )
  )

  /**
   * Dataset `Chart.js` correspondiente a la modalidad seleccionada actualmente (`burndown`, `doughnut`, `bar`).
   */
  const activeSprintPrimaryChart = computed(() => {
    const charts = advancedMetricsResult.value?.charts
    if (!charts) return null
    return charts[activeChartModality.value] || charts.burndown || null
  })

  /**
   * Indica si el usuario ya seleccionó los 2 o más Sprints requeridos para comparar.
   */
  const canCompareSelectedSprints = computed(
    () => selectedSprintIdsForComparison.value.length >= 2
  )

  // ==========================================================================
  // GESTIÓN DE RECETAS Y SINCRONIZACIÓN CON EL WEB WORKER
  // ==========================================================================

  /**
   * Combina sin duplicados las métricas fijas globales (`pinnedGlobalRecipes`) con
   * las recetas específicas creadas para un `sprintId` determinado.
   *
   * @param {string} sprintId - Identificador del Sprint
   * @returns {Array<Object>} Lista unificada de recetas aplicables al Sprint
   */
  function getEffectiveRecipesForSprint(sprintId = '') {
    const cleanId = String(sprintId || '').trim()
    const localList =
      cleanId && Array.isArray(sprintCustomRecipes.value[cleanId])
        ? sprintCustomRecipes.value[cleanId]
        : []

    const combinedMap = new Map()
    for (const pinned of pinnedGlobalRecipes.value) {
      if (pinned?.id) combinedMap.set(pinned.id, pinned)
    }
    for (const localRecipe of localList) {
      if (localRecipe?.id && !combinedMap.has(localRecipe.id)) {
        combinedMap.set(localRecipe.id, localRecipe)
      }
    }

    return Array.from(combinedMap.values())
  }

  /**
   * Hidrata el estado reactivo a partir del paquete integral devuelto por `MetricsEngine.worker.js`
   * durante la creación o conciliación viernes a viernes de un Sprint.
   *
   * @param {Object} workerBundle - Paquete procesado por el Web Worker
   */
  function applyWorkerMetricsBundle(workerBundle) {
    if (!workerBundle || typeof workerBundle !== 'object') return

    const sprintId = String(workerBundle.sprintId || 'sprint-default').trim()

    const normalizedMetricsPacket = Object.freeze({
      sprintId,
      sprintName: workerBundle.sprintName || workerBundle.detectedSprintName || sprintId,
      computedAt: workerBundle.processedAt || new Date().toISOString(),
      totalTasks: Number(workerBundle.rowCount ?? workerBundle.prunedRows?.length ?? 0),
      kpis: workerBundle.kpis,
      charts: workerBundle.charts,
      pinnedMetrics: workerBundle.pinnedMetrics || [],
      executiveSummary: workerBundle.executiveSummary,
    })

    advancedMetricsResult.value = normalizedMetricsPacket
    evaluatedCustomMetrics.value = Array.isArray(workerBundle.customMetricsResults)
      ? workerBundle.customMetricsResults
      : []

    sprintMetricsMap.value = {
      ...sprintMetricsMap.value,
      [sprintId]: normalizedMetricsPacket,
    }

    sprintMetricsLruCache.set(sprintId, {
      metricsPacket: normalizedMetricsPacket,
      evaluatedCustomMetrics: evaluatedCustomMetrics.value,
    })

    // Persistir métricas procesadas en caché local UTF-16 para hidratación 0ms en recarga (F5)
    writeCompressedLocalState(`${LOCAL_METRICS_KEY_PREFIX}${sprintId}`, {
      metricsPacket: normalizedMetricsPacket,
      evaluatedCustomMetrics: evaluatedCustomMetrics.value,
    })
  }

  /**
   * Restaura en `0ms` las métricas previamente calculadas de un Sprint al cambiar de vista.
   *
   * @param {string} sprintId - Identificador del Sprint
   * @returns {boolean} `true` si existía en caché y fue restaurado
   */
  function restoreCachedSprintMetricsIfAvailable(sprintId) {
    const cleanId = String(sprintId || '').trim()
    if (!cleanId) return false

    const cached = sprintMetricsLruCache.get(cleanId)
    if (cached) {
      advancedMetricsResult.value = cached.metricsPacket
      evaluatedCustomMetrics.value = cached.evaluatedCustomMetrics || []
      return true
    }

    const fromMap = sprintMetricsMap.value[cleanId]
    if (fromMap) {
      advancedMetricsResult.value = fromMap
      return true
    }

    // Restaurar desde localStorage UTF-16 en 0ms
    const cachedLocal = readCompressedLocalState(
      `${LOCAL_METRICS_KEY_PREFIX}${cleanId}`,
      null
    )
    if (cachedLocal && cachedLocal.metricsPacket) {
      advancedMetricsResult.value = cachedLocal.metricsPacket
      evaluatedCustomMetrics.value = cachedLocal.evaluatedCustomMetrics || []
      sprintMetricsLruCache.set(cleanId, cachedLocal)
      sprintMetricsMap.value = {
        ...sprintMetricsMap.value,
        [cleanId]: cachedLocal.metricsPacket,
      }
      return true
    }

    return false
  }

  /**
   * Invalida las cachés LRU y locales asociadas a un Sprint cuando recibe actualización semanal CSV.
   *
   * @param {string} sprintId - Identificador del Sprint actualizado
   */
  function invalidateSprintCaches(sprintId) {
    const cleanId = String(sprintId || '').trim()
    if (!cleanId) return
    sprintMetricsLruCache.delete(cleanId)
    recipeEvaluationLruCache.invalidateByPrefix(`${cleanId}:`)
    multiSprintComparisonLruCache.clear()
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${LOCAL_METRICS_KEY_PREFIX}${cleanId}`)
      }
    } catch {}
  }

  /**
   * Recalcula todos los KPIs y recetas activas a partir de un arreglo de filas sanitizadas
   * (útil al hidratar desde Firestore o cambiar pesos de Complejidad).
   *
   * @param {Array<Object>} prunedRows - Filas sanitizadas del Sprint
   * @param {Object} [config={}] - Configuración (`sprintId`, `sprintName`, `complexityWeights`)
   * @returns {Promise<Object>} Resultado analítico recalculado
   */
  async function recalculateMetricsFromRows(prunedRows = [], config = {}) {
    isCalculatingMetrics.value = true
    metricsError.value = null

    try {
      const sprintId = String(config?.sprintId || 'sprint-default').trim()
      const weights = config?.complexityWeights || complexityWeights.value
      const effectiveRecipes = getEffectiveRecipesForSprint(sprintId)
      const pinnedOnly = effectiveRecipes.filter((r) => r.isPinnedGlobal)

      const worker = getMetricsWorker()
      const evaluatedList = await Promise.all(
        effectiveRecipes.map((recipe) =>
          worker.evaluateCustomRecipe(prunedRows, recipe, {
            complexityWeights: weights,
          })
        )
      )

      const report = runAllAdvancedMetrics(prunedRows, {
        sprintId,
        sprintName: config?.sprintName,
        complexityWeights: weights,
        pinnedRecipes: pinnedOnly,
      })

      const bundle = {
        sprintId: report.sprintId,
        sprintName: report.sprintName,
        rowCount: prunedRows.length,
        kpis: report.kpis,
        charts: report.charts,
        pinnedMetrics: evaluatedList.filter((item) => item.isPinnedGlobal),
        executiveSummary: report.executiveSummary,
        customMetricsResults: evaluatedList,
        processedAt: report.computedAt,
      }

      applyWorkerMetricsBundle(bundle)
      return bundle
    } catch (error) {
      metricsError.value =
        error?.message || 'No fue posible recalcular las métricas del Sprint.'
      throw error
    } finally {
      isCalculatingMetrics.value = false
    }
  }

  /**
   * Evalúa en el Web Worker (con memoización `LRUCache`) una receta personalizada
   * para previsualización en vivo en el Constructor Dinámico.
   *
   * @param {Object} recipeSpec - Receta candidata a evaluar
   * @returns {Promise<Object>} `{ summaryValue, comparisonBreakdown, chartSeries, matchedClickUpTasks }`
   */
  async function previewCustomRecipeOnActiveSprint(recipeSpec) {
    const schemaStore = useSchemaCatalogStore()
    const rows = schemaStore.prunedRows
    const sprintId = schemaStore.activeSprintId || 'active'

    const signatureKey = `${sprintId}:${rows.length}:${JSON.stringify(recipeSpec)}`
    const cachedEval = recipeEvaluationLruCache.get(signatureKey)
    if (cachedEval) {
      livePreviewMetricResult.value = cachedEval
      return cachedEval
    }

    const worker = getMetricsWorker()
    const evaluated = await worker.evaluateCustomRecipe(rows, recipeSpec, {
      complexityWeights: complexityWeights.value,
    })

    recipeEvaluationLruCache.set(signatureKey, evaluated)
    livePreviewMetricResult.value = evaluated
    return evaluated
  }

  /**
   * Guarda una receta personalizada (como métrica local del Sprint o como métrica fija
   * global cuando `recipeInput.isPinnedGlobal === true`) y la evalúa inmediatamente.
   *
   * @param {Object} recipeInput - Parámetros de la receta
   * @param {string} [targetSprintId=''] - Sprint destino si no es global
   * @returns {Promise<Object>} Resultado evaluado de la receta recién guardada
   */
  async function saveAndEvaluateCustomRecipe(recipeInput, targetSprintId = '') {
    const schemaStore = useSchemaCatalogStore()
    const sprintId = String(
      targetSprintId || schemaStore.activeSprintId || 'sprint-default'
    ).trim()

    const baseEntity = createCustomMetricRecipe({
      id: recipeInput.id,
      name: recipeInput.name,
      description: recipeInput.description || '',
      dimensionField: recipeInput.dimensionField,
      aggregationType: recipeInput.aggregationType || 'count',
      metricTargetField: recipeInput.metricTargetField || '',
      filterCriteria: recipeInput.filterCriteria || [],
      preferredChartType: recipeInput.preferredChartType || CHART_TYPES.BAR,
      isPinnedGlobal: Boolean(recipeInput.isPinnedGlobal),
    })

    const enrichedRecipe = Object.freeze({
      ...baseEntity,
      secondaryDimensionField: recipeInput.secondaryDimensionField || '',
      compareValues: Array.isArray(recipeInput.compareValues)
        ? Object.freeze([...recipeInput.compareValues])
        : Object.freeze([]),
      startDateField: recipeInput.startDateField || '',
      endDateField: recipeInput.endDateField || '',
    })

    if (enrichedRecipe.isPinnedGlobal) {
      const nextPinned = [
        ...pinnedGlobalRecipes.value.filter((r) => r.id !== enrichedRecipe.id),
        enrichedRecipe,
      ]
      pinnedGlobalRecipes.value = nextPinned
      writeCompressedLocalState(PINNED_GLOBAL_RECIPES_STORAGE_KEY, nextPinned)
    } else {
      const existingSprintList = sprintCustomRecipes.value[sprintId] || []
      const nextSprintList = [
        ...existingSprintList.filter((r) => r.id !== enrichedRecipe.id),
        enrichedRecipe,
      ]
      const nextMap = {
        ...sprintCustomRecipes.value,
        [sprintId]: nextSprintList,
      }
      sprintCustomRecipes.value = nextMap
      writeCompressedLocalState(SPRINT_CUSTOM_RECIPES_STORAGE_KEY, nextMap)
    }

    const worker = getMetricsWorker()
    const result = await worker.evaluateCustomRecipe(
      schemaStore.prunedRows,
      enrichedRecipe,
      { complexityWeights: complexityWeights.value }
    )

    evaluatedCustomMetrics.value = [
      ...evaluatedCustomMetrics.value.filter(
        (item) => item.recipeId !== enrichedRecipe.id
      ),
      result,
    ]

    return result
  }

  /**
   * Conmuta una receta personalizada entre métrica local del Sprint y métrica fija global (`isPinnedGlobal`).
   *
   * @param {string} recipeId - Identificador de la receta
   * @param {string} [sprintId=''] - Identificador del Sprint actual
   */
  function togglePinGlobalRecipe(recipeId, sprintId = '') {
    const schemaStore = useSchemaCatalogStore()
    const cleanSprintId = String(
      sprintId || schemaStore.activeSprintId || ''
    ).trim()

    const alreadyGlobal = pinnedGlobalRecipes.value.find((r) => r.id === recipeId)
    if (alreadyGlobal) {
      // Desanclar de global y pasar a receta local del Sprint activo
      const unpinned = Object.freeze({ ...alreadyGlobal, isPinnedGlobal: false })
      pinnedGlobalRecipes.value = pinnedGlobalRecipes.value.filter(
        (r) => r.id !== recipeId
      )
      writeCompressedLocalState(
        PINNED_GLOBAL_RECIPES_STORAGE_KEY,
        pinnedGlobalRecipes.value
      )

      if (cleanSprintId) {
        const currentLocal = sprintCustomRecipes.value[cleanSprintId] || []
        sprintCustomRecipes.value = {
          ...sprintCustomRecipes.value,
          [cleanSprintId]: [...currentLocal, unpinned],
        }
        writeCompressedLocalState(
          SPRINT_CUSTOM_RECIPES_STORAGE_KEY,
          sprintCustomRecipes.value
        )
      }
      return
    }

    // Buscar en recetas locales del Sprint y promover a global
    const localList = sprintCustomRecipes.value[cleanSprintId] || []
    const foundLocal = localList.find((r) => r.id === recipeId)
    if (foundLocal) {
      const pinned = Object.freeze({ ...foundLocal, isPinnedGlobal: true })
      sprintCustomRecipes.value = {
        ...sprintCustomRecipes.value,
        [cleanSprintId]: localList.filter((r) => r.id !== recipeId),
      }
      pinnedGlobalRecipes.value = [...pinnedGlobalRecipes.value, pinned]

      writeCompressedLocalState(
        SPRINT_CUSTOM_RECIPES_STORAGE_KEY,
        sprintCustomRecipes.value
      )
      writeCompressedLocalState(
        PINNED_GLOBAL_RECIPES_STORAGE_KEY,
        pinnedGlobalRecipes.value
      )
    }
  }

  /**
   * Elimina una receta personalizada (tanto si estaba fijada globalmente como si era local del Sprint).
   *
   * @param {string} recipeId - Identificador de la receta a eliminar
   * @param {string} [sprintId=''] - Identificador del Sprint
   */
  function removeCustomRecipe(recipeId, sprintId = '') {
    const schemaStore = useSchemaCatalogStore()
    const cleanSprintId = String(
      sprintId || schemaStore.activeSprintId || ''
    ).trim()

    pinnedGlobalRecipes.value = pinnedGlobalRecipes.value.filter(
      (r) => r.id !== recipeId
    )
    writeCompressedLocalState(
      PINNED_GLOBAL_RECIPES_STORAGE_KEY,
      pinnedGlobalRecipes.value
    )

    if (cleanSprintId && sprintCustomRecipes.value[cleanSprintId]) {
      sprintCustomRecipes.value = {
        ...sprintCustomRecipes.value,
        [cleanSprintId]: sprintCustomRecipes.value[cleanSprintId].filter(
          (r) => r.id !== recipeId
        ),
      }
      writeCompressedLocalState(
        SPRINT_CUSTOM_RECIPES_STORAGE_KEY,
        sprintCustomRecipes.value
      )
    }

    evaluatedCustomMetrics.value = evaluatedCustomMetrics.value.filter(
      (item) => item.recipeId !== recipeId
    )
  }

  // ==========================================================================
  // ACCIONES DE SELECCIÓN Y MODAL COMPARATIVO MULTI-SPRINT (2+ SPRINTS)
  // ==========================================================================

  /**
   * Marca o desmarca un Sprint dentro de `selectedSprintIdsForComparison` en la vista de Sprints.
   *
   * @param {string} sprintId - Identificador del Sprint a alternar
   */
  function toggleSprintSelectionForComparison(sprintId) {
    const cleanId = String(sprintId || '').trim()
    if (!cleanId) return

    const exists = selectedSprintIdsForComparison.value.includes(cleanId)
    selectedSprintIdsForComparison.value = exists
      ? selectedSprintIdsForComparison.value.filter((id) => id !== cleanId)
      : [...selectedSprintIdsForComparison.value, cleanId]
  }

  /**
   * Limpia la selección de Sprints para comparación y cierra el modal ejecutivo.
   */
  function clearMultiSprintComparisonSelection() {
    selectedSprintIdsForComparison.value = []
    multiSprintComparisonSummary.value = null
    isMultiSprintModalOpen.value = false
  }

  /**
   * Acción Principal Multi-Sprint (`generateMultiSprintSummaryModal`):
   * Recibe los IDs de **2 o más Sprints seleccionados** (o usa `selectedSprintIdsForComparison`),
   * reúne sus paquetes analíticos / datasets, invoca `computeMultiSprintComparison` en
   * el Web Worker (con caché `LRUCache`) y abre el modal con el Resumen Ejecutivo Comparativo
   * y `multiSprintCharts` (omitiendo al 100% cualquier listado detallado de tareas de ClickUp).
   *
   * @param {Array<string>} [sprintIds] - Arreglo opcional de IDs de Sprints a comparar
   * @returns {Promise<Object>} Resumen ejecutivo comparativo generado
   */
  async function generateMultiSprintSummaryModal(sprintIds) {
    const targetIds = Array.isArray(sprintIds) && sprintIds.length > 0
      ? sprintIds.map((id) => String(id).trim()).filter(Boolean)
      : selectedSprintIdsForComparison.value

    if (Array.isArray(sprintIds) && sprintIds.length > 0) {
      selectedSprintIdsForComparison.value = [...targetIds]
    }

    if (targetIds.length < 2) {
      throw new Error(
        'Seleccione al menos 2 Sprints para generar el Resumen Ejecutivo Comparativo.'
      )
    }

    isComputingMultiSprint.value = true
    metricsError.value = null

    try {
      const cacheKey = `cmp:${targetIds.join('|')}:pins:${pinnedGlobalRecipes.value.length}`
      const cachedSummary = multiSprintComparisonLruCache.get(cacheKey)
      if (cachedSummary) {
        multiSprintComparisonSummary.value = cachedSummary
        isMultiSprintModalOpen.value = true
        return cachedSummary
      }

      const schemaStore = useSchemaCatalogStore()
      const packetsToCompare = []

      for (const id of targetIds) {
        const precomputedPacket = sprintMetricsMap.value[id]
        if (precomputedPacket) {
          packetsToCompare.push(precomputedPacket)
          continue
        }

        const storedDataset = schemaStore.getSprintDatasetById(id)
        if (storedDataset) {
          packetsToCompare.push({
            sprintId: storedDataset.sprintId,
            sprintName: storedDataset.sprintName,
            prunedRows: storedDataset.prunedRows,
          })
        }
      }

      const worker = getMetricsWorker()
      const summary = await worker.computeMultiSprintComparison(packetsToCompare, {
        complexityWeights: complexityWeights.value,
        pinnedRecipes: pinnedGlobalRecipes.value,
      })

      if (summary?.isValidComparison) {
        multiSprintComparisonLruCache.set(cacheKey, summary)
      }

      multiSprintComparisonSummary.value = summary
      isMultiSprintModalOpen.value = true
      return summary
    } catch (error) {
      metricsError.value =
        error?.message ||
        'No se pudo generar el Resumen Ejecutivo Comparativo Multi-Sprint.'
      throw error
    } finally {
      isComputingMultiSprint.value = false
    }
  }

  /**
   * Cierra el modal comparativo Multi-Sprint conservando la selección activa.
   */
  function closeMultiSprintSummaryModal() {
    isMultiSprintModalOpen.value = false
  }

  // ==========================================================================
  // ACCIONES DEL CHAT RECOMENDADOR INTELIGENTE DE MÉTRICAS
  // ==========================================================================

  /**
   * Inicializa el mensaje de bienvenida del Chat Recomendador si el historial está vacío.
   */
  function ensureAdvisorWelcomeGreeting() {
    if (advisorChatMessages.value.length > 0) return

    advisorChatMessages.value = [
      Object.freeze({
        id: createChatMessageId(),
        role: 'assistant',
        content:
          'Hola, soy tu Asistente Analítico EPIC. Puedo inspeccionar las columnas, estados, fechas y campos nuevos de tu CSV actual para recomendarte qué métricas construir. Pulsa **"Recomiéndame qué métricas puedo utilizar"** o escríbeme tu consulta.',
        highlights: [],
        suggestedRecipes: [],
        quickPrompts: [...DEFAULT_ADVISOR_QUICK_PROMPTS],
        createdAt: new Date().toISOString(),
      }),
    ]
  }

  /**
   * Envía la pregunta o instrucción del usuario al motor `LocalMetricRecommendationEngine`
   * ejecutado en segundo plano por el Web Worker, anexando la respuesta conversacional
   * y las recetas accionables (`suggestedRecipes`) a `advisorChatMessages`.
   *
   * @param {string} [userPrompt='Recomiéndame qué métricas puedo utilizar'] - Texto enviado por el usuario
   * @returns {Promise<Object>} Mensaje de respuesta generado por el asistente
   */
  async function sendPromptToMetricAdvisor(
    userPrompt = 'Recomiéndame qué métricas puedo utilizar'
  ) {
    const cleanPrompt =
      String(userPrompt || '').trim() ||
      'Recomiéndame qué métricas puedo utilizar'

    const userMsg = Object.freeze({
      id: createChatMessageId(),
      role: 'user',
      content: cleanPrompt,
      createdAt: new Date().toISOString(),
    })

    advisorChatMessages.value = [...advisorChatMessages.value, userMsg]
    isAdvisorThinking.value = true

    try {
      const schemaStore = useSchemaCatalogStore()
      const worker = getMetricsWorker()

      const advisorReply = await worker.askLocalMetricAdvisor(
        cleanPrompt,
        schemaStore.schemaCatalog,
        schemaStore.prunedRows
      )

      const assistantMsg = Object.freeze({
        id: createChatMessageId(),
        role: 'assistant',
        content: advisorReply.message,
        intent: advisorReply.intent,
        highlights: advisorReply.highlights || [],
        suggestedRecipes: advisorReply.suggestedRecipes || [],
        quickPrompts:
          advisorReply.quickFollowUpPrompts || [...DEFAULT_ADVISOR_QUICK_PROMPTS],
        engineMode: advisorReply.engineMode,
        createdAt: advisorReply.respondedAt || new Date().toISOString(),
      })

      advisorChatMessages.value = [...advisorChatMessages.value, assistantMsg]
      return assistantMsg
    } finally {
      isAdvisorThinking.value = false
    }
  }

  /**
   * Limpia la conversación del Chat Recomendador y restablece el saludo inicial.
   */
  function clearAdvisorChat() {
    advisorChatMessages.value = []
    ensureAdvisorWelcomeGreeting()
  }

  /**
   * Restablece íntegramente el estado analítico en memoria y las cachés LRU
   * ante cierres de sesión manuales o forzados.
   */
  function resetAllDynamicMetricsState() {
    sprintMetricsLruCache.clear()
    recipeEvaluationLruCache.clear()
    multiSprintComparisonLruCache.clear()
    advancedMetricsResult.value = null
    sprintMetricsMap.value = {}
    sprintCustomRecipes.value = {}
    pinnedGlobalRecipes.value = []
    evaluatedCustomMetrics.value = []
    livePreviewMetricResult.value = null
    selectedSprintIdsForComparison.value = []
    multiSprintComparisonSummary.value = null
    isMultiSprintModalOpen.value = false
    advisorChatMessages.value = []
    isAdvisorModalOpen.value = false
    metricsError.value = null
  }

  /**
   * Limpia y reinicia por completo las cachés LRU y métricas activas en memoria
   * sin alterar las recetas guardadas, aislando totalmente la carga de un nuevo CSV.
   */
  function resetAllDynamicMetricsCaches() {
    sprintMetricsLruCache.clear()
    recipeEvaluationLruCache.clear()
    multiSprintComparisonLruCache.clear()
    advancedMetricsResult.value = null
    evaluatedCustomMetrics.value = []
    livePreviewMetricResult.value = null
    sprintMetricsMap.value = {}
  }

  // Registrar hook de limpieza en el adaptador de ingesta para desacoplar y automatizar la purga
  registerIngestionResetHook(() => {
    resetAllDynamicMetricsCaches()
  })

  /**
   * Cambia la modalidad activa del gráfico principal del Sprint (`'burndown' | 'doughnut' | 'bar'`).
   *
   * @param {'burndown'|'doughnut'|'bar'} modality - Modalidad seleccionada
   */
  function setActiveChartModality(modality) {
    if (['burndown', 'doughnut', 'bar', 'line', 'pie'].includes(modality)) {
      activeChartModality.value =
        modality === 'line'
          ? 'burndown'
          : modality === 'pie'
            ? 'doughnut'
            : modality
    }
  }

  return {
    // Estado de métricas y recetas (shallowRef)
    advancedMetricsResult,
    sprintMetricsMap,
    complexityWeights,
    activeChartModality,
    sprintCustomRecipes,
    pinnedGlobalRecipes,
    evaluatedCustomMetrics,
    livePreviewMetricResult,
    isCalculatingMetrics,
    metricsError,

    // Estado Multi-Sprint (shallowRef)
    selectedSprintIdsForComparison,
    multiSprintComparisonSummary,
    isMultiSprintModalOpen,
    activeMultiSprintChartTab,
    isComputingMultiSprint,

    // Estado Chat Recomendador (shallowRef)
    advisorChatMessages,
    isAdvisorModalOpen,
    isAdvisorThinking,

    // Computadas
    hasRealCsvMetrics,
    activeSprintPrimaryChart,
    canCompareSelectedSprints,

    // Acciones de métricas y recetas
    getEffectiveRecipesForSprint,
    applyWorkerMetricsBundle,
    restoreCachedSprintMetricsIfAvailable,
    invalidateSprintCaches,
    recalculateMetricsFromRows,
    previewCustomRecipeOnActiveSprint,
    saveAndEvaluateCustomRecipe,
    togglePinGlobalRecipe,
    removeCustomRecipe,
    setActiveChartModality,

    // Acciones Multi-Sprint
    toggleSprintSelectionForComparison,
    clearMultiSprintComparisonSelection,
    generateMultiSprintSummaryModal,
    closeMultiSprintSummaryModal,

    // Acciones del Chat Recomendador y limpieza integral
    ensureAdvisorWelcomeGreeting,
    sendPromptToMetricAdvisor,
    clearAdvisorChat,
    resetAllDynamicMetricsCaches,
    resetAllDynamicMetricsState,
  }
})

export default useDynamicMetricsStore

