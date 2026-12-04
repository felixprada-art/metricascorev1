/**
 * ============================================================================
 * Store de Estado Analítico y Multi-Sprint: useDynamicMetricsStore.js
 * Capa: State / Dynamic Metrics, Multi-Sprint & Advisor Chat
 * Descripción:
 *   Orquesta en Pinia (`shallowRef` + `LRUCache(50)`) los resultados calculados
 *   de los **7 KPIs Core V1** (`coreKpisResult` / `kpi01..kpi07`) sincronizados con
 *   el paquete avanzado (`advancedMetricsResult`), las series multigráficas de
 *   `Chart.js`, el ciclo de vida de recetas dinámicas por Sprint (`sprintCustomRecipes`)
 *   y fijadas globales (`pinnedGlobalRecipes`), la selección y resumen comparativo
 *   de 2 o más Sprints (`selectedSprintIdsForComparison` y `multiSprintComparisonSummary`),
 *   y el historial conversacional del Asistente Recomendador (`advisorChatMessages`).
 *
 *   Reglas Arquitectónicas Aplicadas:
 *   1. Prioridad Absoluta de Datos Reales CSV:
 *      `advancedMetricsResult` y `coreKpisResult` conservan siempre la verdad
 *      matemática calculada sobre las tareas reales del CSV (`hasRealCsvMetrics`),
 *      desactivando cualquier dato demostrativo cuando existe ingesta activa.
 *   2. Blindaje Reactivo (`shallowRef` + `LRUCache(50)`):
 *      Impide la observación profunda de datasets `Chart.js` y memoriza cruces
 *      dinámicos y comparativas Multi-Sprint para respuestas en `0ms`.
 *   3. Modal Comparativo Multi-Sprint Limpio:
 *      `generateMultiSprintSummaryModal(sprintIds)` calcula en el Web Worker y expone
 *      únicamente métricas ejecutivas, variaciones porcentuales $\Delta\%$ y
 *      `multiSprintCharts` (`Barras | Área | Torta`), omitiendo al 100% cualquier
 *      listado crudo o detallado de tareas de ClickUp.
 * ============================================================================
 */

import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'
import { DEFAULT_ADVISOR_QUICK_PROMPTS } from '../application/dynamic-builder/LocalMetricRecommendationEngine.js'
import { executeCustomMetricRecipe } from '../application/dynamic-builder/DynamicMetricPipeline.js'
import { runAllAdvancedMetrics } from '../application/metrics/MetricsEngineOrchestrator.js'
import {
  CHART_TYPES,
  KPI_ADMIN_DELETE_PIN,
  createCustomMetricRecipe,
  resolveValidTargetSection,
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
  // 1. ESTADO DE LOS 7 KPIs CORE, MÉTRICAS AVANZADAS Y RECETAS (`shallowRef`)
  // ==========================================================================
  const advancedMetricsResult = shallowRef(null)
  const sprintMetricsMap = shallowRef({})
  const complexityWeights = shallowRef({ ...DEFAULT_COMPLEXITY_WEIGHTS })

  /**
   * Modalidad gráfica principal activa en la vista del Sprint (`'burndown' | 'doughnut' | 'bar' | 'area'`).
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
   * Acceso directo reactivo a los **7 KPIs Core V1** (`{ kpi01, kpi02, kpi03, kpi04, kpi05, kpi06, kpi07 }`).
   */
  const coreKpisResult = computed(() => {
    const packet = advancedMetricsResult.value
    if (!packet) return null
    if (packet.coreKpis) return packet.coreKpis
    if (packet.kpis?.kpi01) {
      const { kpi01, kpi02, kpi03, kpi04, kpi05, kpi06, kpi07 } = packet.kpis
      return { kpi01, kpi02, kpi03, kpi04, kpi05, kpi06, kpi07 }
    }
    return null
  })

  /**
   * Resumen escalar plano de los **7 KPIs Core V1** listo para tarjetas e indicadores rápidos.
   */
  const coreKpisSummary = computed(
    () => advancedMetricsResult.value?.coreSummary || null
  )

  /**
   * Dataset `Chart.js` correspondiente a la modalidad seleccionada actualmente (`burndown`, `doughnut`, `bar`, `area`).
   */
  const activeSprintPrimaryChart = computed(() => {
    const charts = advancedMetricsResult.value?.charts
    if (!charts) return null
    if (activeChartModality.value === 'area') {
      return charts.area || charts.burndown || null
    }
    return charts[activeChartModality.value] || charts.burndown || null
  })

  /**
   * Catálogo unificado reactivo de todos los KPIs creados por el usuario
   * (tanto fijados globales como asociados a un Sprint específico).
   */
  const allSavedCustomRecipes = computed(() => {
    const unified = new Map()
    for (const pinned of pinnedGlobalRecipes.value || []) {
      if (!pinned?.id) continue
      unified.set(pinned.id, {
        ...pinned,
        targetSection: resolveValidTargetSection(pinned.targetSection),
        isPinnedGlobal: true,
        scopeSprintId: '',
      })
    }
    const bySprint = sprintCustomRecipes.value || {}
    for (const [spId, recipes] of Object.entries(bySprint)) {
      if (!Array.isArray(recipes)) continue
      for (const r of recipes) {
        if (!r?.id || unified.has(r.id)) continue
        unified.set(r.id, {
          ...r,
          targetSection: resolveValidTargetSection(r.targetSection),
          isPinnedGlobal: false,
          scopeSprintId: spId,
        })
      }
    }
    return Array.from(unified.values()).sort((a, b) =>
      String(b.updatedAt || b.createdAt || '').localeCompare(
        String(a.updatedAt || a.createdAt || '')
      )
    )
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
   * @param {string} [sprintId=''] - Identificador del Sprint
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
      sprintName:
        workerBundle.sprintName || workerBundle.detectedSprintName || sprintId,
      isWebSquad: Boolean(workerBundle.isWebSquad),
      exportFormat: workerBundle.exportFormat || 'SOLO_VISIBLES',
      computedAt: workerBundle.processedAt || new Date().toISOString(),
      totalTasks: Number(
        workerBundle.coreSummary?.totalDeliverableTasks ??
          workerBundle.totalTasks ??
          workerBundle.rowCount ??
          workerBundle.prunedRows?.length ??
          0
      ),
      rawRowCount: Number(
        workerBundle.rowCount ?? workerBundle.prunedRows?.length ?? 0
      ),
      columnAvailability: workerBundle.columnAvailability || {},
      incongruentTasks: workerBundle.incongruentTasks || [],
      incongruenceSummary:
        workerBundle.incongruenceSummary ||
        workerBundle.kpis?.adv09Incongruences ||
        null,
      coreKpis: workerBundle.coreKpis || null,
      coreSummary: workerBundle.coreSummary || null,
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
  }

  /**
   * Restaura desde memoria (solo la sesión actual) las métricas ya calculadas de un Sprint.
   * Nunca lee métricas derivadas desde `localStorage`: la vista siempre las recalcula al montar.
   *
   * @param {string} sprintId - Identificador del Sprint
   * @returns {boolean} `true` si existía en memoria y fue restaurado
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
   * Recalcula los **7 KPIs Core**, los indicadores avanzados y todas las recetas activas
   * a partir de un arreglo de filas sanitizadas (útil al hidratar desde Firestore,
   * filtrar desarrolladores o ajustar pesos de Complejidad).
   *
   * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint
   * @param {Object} [config={}] - Configuración (`sprintId`, `sprintName`, `squadId`, `isWebSquad`, `schemaCatalog`, `columnAvailability`, `complexityWeights`)
   * @returns {Promise<Object>} Resultado analítico recalculado
   */
  async function recalculateMetricsFromRows(prunedRows = [], config = {}) {
    isCalculatingMetrics.value = true
    metricsError.value = null

    try {
      const schemaStore = useSchemaCatalogStore()
      const sprintId = String(
        config?.sprintId || schemaStore.activeSprintId || 'sprint-default'
      ).trim()
      const weights = config?.complexityWeights || complexityWeights.value
      const effectiveRecipes = getEffectiveRecipesForSprint(sprintId)
      const pinnedOnly = effectiveRecipes.filter((r) => r.isPinnedGlobal)

      const worker = getMetricsWorker()
      const evaluatedList = await Promise.all(
        effectiveRecipes.map((recipe) =>
          worker.evaluateCustomRecipe(prunedRows, recipe, {
            complexityWeights: weights,
            isWebSquad: config?.isWebSquad,
            squadId: config?.squadId || config?.squadName || config?.productId,
          })
        )
      )

      const isMatchingActiveSchema = schemaStore.activeSprintId === sprintId
      const resolvedCatalog =
        config?.schemaCatalog ||
        (isMatchingActiveSchema ? schemaStore.schemaCatalog : {})
      const resolvedAvailability =
        config?.columnAvailability ||
        (isMatchingActiveSchema ? schemaStore.columnAvailability : undefined)

      const report = runAllAdvancedMetrics(prunedRows, {
        sprintId,
        sprintName: config?.sprintName,
        squadId: config?.squadId,
        squadName: config?.squadName,
        productId: config?.productId,
        isWebSquad: config?.isWebSquad,
        referenceCorteDate: config?.referenceCorteDate,
        schemaCatalog: resolvedAvailability
          ? {
              schemaCatalog: resolvedCatalog,
              columnAvailability: resolvedAvailability,
            }
          : resolvedCatalog,
        columnAvailability: resolvedAvailability,
        incongruentTasks: config?.incongruentTasks,
        complexityWeights: weights,
        pinnedRecipes: pinnedOnly,
      })

      const bundle = {
        sprintId: report.sprintId,
        sprintName: report.sprintName,
        isWebSquad: report.isWebSquad,
        exportFormat:
          config?.exportFormat ||
          (isMatchingActiveSchema ? schemaStore.exportFormat : 'SOLO_VISIBLES'),
        rowCount: prunedRows.length,
        totalTasks: report.totalTasks,
        columnAvailability: report.columnAvailability,
        incongruentTasks: report.incongruentTasks,
        incongruenceSummary: report.kpis?.adv09Incongruences || null,
        coreKpis: report.coreKpis,
        coreSummary: report.coreSummary,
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
   * @returns {Promise<Object>} `{ summaryValue, unit, comparisonBreakdown, chartSeries, matchedClickUpTasks }`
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
      isWebSquad: advancedMetricsResult.value?.isWebSquad,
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
  async function saveAndEvaluateCustomRecipe(
    recipeInput,
    targetSprintId = '',
    contextOptions = {}
  ) {
    const schemaStore = useSchemaCatalogStore()
    const sprintId = String(
      targetSprintId || schemaStore.activeSprintId || 'sprint-default'
    ).trim()

    const resolvedSection = resolveValidTargetSection(recipeInput.targetSection)

    const baseEntity = createCustomMetricRecipe(
      {
        id: recipeInput.id,
        name: recipeInput.name,
        description: recipeInput.description || '',
        dimensionField: recipeInput.dimensionField,
        aggregationType: recipeInput.aggregationType || 'count',
        metricTargetField: recipeInput.metricTargetField || '',
        unitType: recipeInput.unitType,
        targetSection: resolvedSection,
        enabledChartTypes: recipeInput.enabledChartTypes,
        filterCriteria: recipeInput.filterCriteria || [],
        preferredChartType: recipeInput.preferredChartType || CHART_TYPES.BAR,
        isPinnedGlobal: Boolean(recipeInput.isPinnedGlobal),
      },
      contextOptions
    )

    const enrichedRecipe = Object.freeze({
      ...baseEntity,
      targetSection: resolvedSection,
      secondaryDimensionField: recipeInput.secondaryDimensionField || '',
      compareField: recipeInput.compareField || '',
      compareValues: Array.isArray(recipeInput.compareValues)
        ? Object.freeze([...recipeInput.compareValues])
        : Object.freeze([]),
      startDateField: recipeInput.startDateField || '',
      endDateField: recipeInput.endDateField || '',
    })

    // Limpiar cualquier instancia previa del mismo ID en el otro almacén al editar alcance
    const cleanedPinned = pinnedGlobalRecipes.value.filter(
      (r) => r.id !== enrichedRecipe.id
    )
    const cleanedSprintMap = {}
    for (const [spKey, list] of Object.entries(sprintCustomRecipes.value || {})) {
      cleanedSprintMap[spKey] = Array.isArray(list)
        ? list.filter((r) => r.id !== enrichedRecipe.id)
        : []
    }

    if (enrichedRecipe.isPinnedGlobal) {
      const nextPinned = [...cleanedPinned, enrichedRecipe]
      pinnedGlobalRecipes.value = nextPinned
      sprintCustomRecipes.value = cleanedSprintMap
      writeCompressedLocalState(PINNED_GLOBAL_RECIPES_STORAGE_KEY, nextPinned)
      writeCompressedLocalState(SPRINT_CUSTOM_RECIPES_STORAGE_KEY, cleanedSprintMap)
      sprintMetricsMap.value = {}
      sprintMetricsLruCache.clear()
      recipeEvaluationLruCache.clear()
      multiSprintComparisonLruCache.clear()
    } else {
      const existingSprintList = cleanedSprintMap[sprintId] || []
      const nextMap = {
        ...cleanedSprintMap,
        [sprintId]: [...existingSprintList, enrichedRecipe],
      }
      pinnedGlobalRecipes.value = cleanedPinned
      sprintCustomRecipes.value = nextMap
      writeCompressedLocalState(PINNED_GLOBAL_RECIPES_STORAGE_KEY, cleanedPinned)
      writeCompressedLocalState(SPRINT_CUSTOM_RECIPES_STORAGE_KEY, nextMap)
      invalidateSprintCaches(sprintId)
    }

    const candidateRows = Array.isArray(contextOptions?.rows)
      ? contextOptions.rows
      : schemaStore.prunedRows

    const isWebFlag =
      typeof contextOptions?.isWebSquad === 'boolean'
        ? contextOptions.isWebSquad
        : Boolean(advancedMetricsResult.value?.isWebSquad)

    let result
    if (Array.isArray(candidateRows) && candidateRows.length > 0) {
      try {
        const worker = getMetricsWorker()
        result = await worker.evaluateCustomRecipe(
          candidateRows,
          enrichedRecipe,
          {
            complexityWeights: complexityWeights.value,
            isWebSquad: isWebFlag,
            squadId: contextOptions?.squadId || contextOptions?.productId || '',
          }
        )
      } catch {
        result = executeCustomMetricRecipe(candidateRows, enrichedRecipe, {
          complexityWeights: complexityWeights.value,
          isWebSquad: isWebFlag,
          squadId: contextOptions?.squadId || contextOptions?.productId || '',
        })
      }
    } else {
      result = executeCustomMetricRecipe([], enrichedRecipe, {
        complexityWeights: complexityWeights.value,
        isWebSquad: isWebFlag,
      })
    }

    const normalizedResult = {
      ...result,
      targetSection: resolvedSection,
      description: enrichedRecipe.description,
    }

    if (
      enrichedRecipe.isPinnedGlobal ||
      !schemaStore.activeSprintId ||
      schemaStore.activeSprintId === sprintId
    ) {
      evaluatedCustomMetrics.value = [
        ...evaluatedCustomMetrics.value.filter(
          (item) => item.recipeId !== enrichedRecipe.id
        ),
        normalizedResult,
      ]
    }

    return normalizedResult
  }

  /**
   * Aplica en 1 clic una receta sugerida por el Chat Recomendador (`LocalMetricRecommendationEngine`).
   * Soporta tanto el envoltorio `{ title, rationale, recipe, pinnedRecipe }` como el objeto
   * directo `CustomMetricRecipe`.
   *
   * @param {Object} suggestedRecipe - Receta o tarjeta sugerida por el motor recomendador
   * @param {Object} [options={}] - `{ isPinnedGlobal?: boolean, sprintId?: string }`
   * @returns {Promise<Object>} Resultado evaluado de la receta aplicada
   */
  async function applyAdvisorSuggestedRecipe(suggestedRecipe, options = {}) {
    if (!suggestedRecipe || typeof suggestedRecipe !== 'object') {
      throw new Error('No se recibió una receta válida para aplicar.')
    }

    const wantPinned =
      typeof options.isPinnedGlobal === 'boolean'
        ? options.isPinnedGlobal
        : Boolean(suggestedRecipe.isPinnedGlobal)

    const unwrapped =
      wantPinned && suggestedRecipe.pinnedRecipe
        ? suggestedRecipe.pinnedRecipe
        : suggestedRecipe.recipe || suggestedRecipe

    const mergedInput = {
      ...unwrapped,
      isPinnedGlobal: wantPinned,
    }

    return saveAndEvaluateCustomRecipe(mergedInput, options.sprintId || '')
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
      multiSprintComparisonLruCache.clear()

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

      evaluatedCustomMetrics.value = evaluatedCustomMetrics.value.map((item) =>
        (item.recipeId || item.id) === recipeId
          ? { ...item, isPinnedGlobal: false }
          : item
      )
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
      multiSprintComparisonLruCache.clear()

      evaluatedCustomMetrics.value = evaluatedCustomMetrics.value.map((item) =>
        (item.recipeId || item.id) === recipeId
          ? { ...item, isPinnedGlobal: true }
          : item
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
    const cleanId = String(recipeId || '').trim()
    if (!cleanId) return

    pinnedGlobalRecipes.value = pinnedGlobalRecipes.value.filter(
      (r) => r.id !== cleanId
    )
    writeCompressedLocalState(
      PINNED_GLOBAL_RECIPES_STORAGE_KEY,
      pinnedGlobalRecipes.value
    )

    const nextSprintMap = {}
    for (const [spKey, list] of Object.entries(sprintCustomRecipes.value || {})) {
      if (!Array.isArray(list)) continue
      if (!sprintId || spKey === sprintId) {
        nextSprintMap[spKey] = list.filter((r) => r.id !== cleanId)
      } else {
        nextSprintMap[spKey] = list
      }
    }
    sprintCustomRecipes.value = nextSprintMap
    writeCompressedLocalState(SPRINT_CUSTOM_RECIPES_STORAGE_KEY, nextSprintMap)

    sprintMetricsMap.value = {}
    sprintMetricsLruCache.clear()
    recipeEvaluationLruCache.clear()
    multiSprintComparisonLruCache.clear()

    evaluatedCustomMetrics.value = evaluatedCustomMetrics.value.filter(
      (item) => (item.recipeId || item.id) !== cleanId
    )
  }

  /**
   * Elimina un KPI existente validando estrictamente el PIN de seguridad (`123456`).
   *
   * @param {string} recipeId - ID del KPI a eliminar
   * @param {string} pinInput - PIN ingresado por el usuario
   * @param {string} [sprintId=''] - Sprint opcional
   * @returns {{ ok: boolean, error?: string }}
   */
  function deleteCustomRecipeWithPin(recipeId, pinInput, sprintId = '') {
    const cleanPin = String(pinInput ?? '').trim()
    if (!cleanPin) {
      return { ok: false, error: 'Ingresa el PIN de seguridad para continuar.' }
    }
    if (cleanPin !== KPI_ADMIN_DELETE_PIN) {
      return { ok: false, error: 'Clave PIN incorrecta. Eliminación denegada.' }
    }
    removeCustomRecipe(recipeId, sprintId)
    return { ok: true }
  }

  /**
   * Actualiza rápidamente la sección del Dashboard Bento (`section_1..section_4`)
   * donde se pinta un KPI existente sin perder su configuración.
   *
   * @param {string} recipeId
   * @param {string} targetSection
   */
  function updateCustomRecipeSection(recipeId, targetSection) {
    const cleanId = String(recipeId || '').trim()
    if (!cleanId) return false
    const resolvedSec = resolveValidTargetSection(targetSection)
    const nowIso = new Date().toISOString()

    let updatedGlobal = false
    pinnedGlobalRecipes.value = pinnedGlobalRecipes.value.map((r) => {
      if (r.id !== cleanId) return r
      updatedGlobal = true
      return Object.freeze({ ...r, targetSection: resolvedSec, updatedAt: nowIso })
    })
    if (updatedGlobal) {
      writeCompressedLocalState(
        PINNED_GLOBAL_RECIPES_STORAGE_KEY,
        pinnedGlobalRecipes.value
      )
    }

    const nextSprintMap = {}
    let updatedLocal = false
    for (const [spKey, list] of Object.entries(sprintCustomRecipes.value || {})) {
      if (!Array.isArray(list)) continue
      nextSprintMap[spKey] = list.map((r) => {
        if (r.id !== cleanId) return r
        updatedLocal = true
        return Object.freeze({ ...r, targetSection: resolvedSec, updatedAt: nowIso })
      })
    }
    if (updatedLocal) {
      sprintCustomRecipes.value = nextSprintMap
      writeCompressedLocalState(SPRINT_CUSTOM_RECIPES_STORAGE_KEY, nextSprintMap)
    }

    sprintMetricsMap.value = {}
    sprintMetricsLruCache.clear()
    evaluatedCustomMetrics.value = evaluatedCustomMetrics.value.map((item) =>
      (item.recipeId || item.id) === cleanId
        ? { ...item, targetSection: resolvedSec }
        : item
    )
    return Boolean(updatedGlobal || updatedLocal)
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
    activeMultiSprintChartTab.value = 'burndownComparison'
    isComputingMultiSprint.value = false
  }

  /**
   * Limpia en memoria el contexto activo de métricas del Sprint perteneciente al equipo anterior
   * sin purgar las cachés indexadas ni las recetas guardadas.
   */
  function clearActiveSprintSelectionContext() {
    advancedMetricsResult.value = null
    evaluatedCustomMetrics.value = []
    livePreviewMetricResult.value = null
    metricsError.value = null
  }

  /**
   * Convierte una fecha de visualización (`DD/MM/YYYY` o `YYYY-MM-DD`) a formato ISO
   * estándar para ordenar cronológicamente los Sprints comparados sin ambigüedad.
   *
   * @param {unknown} rawDate - Fecha cruda del Sprint
   * @returns {string|null} Fecha ISO `YYYY-MM-DD` o `null`
   */
  function normalizeSprintStartDateToIso(rawDate) {
    if (!rawDate) return null
    const str = String(rawDate).trim()
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10)
    const slashParts = str.split('/')
    if (slashParts.length === 3) {
      const [d, m, y] = slashParts
      const fullYear = y.length === 2 ? `20${y}` : y
      return `${fullYear}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
    }
    return null
  }

  /**
   * Acción Principal Multi-Sprint (`generateMultiSprintSummaryModal`):
   * Recibe los IDs de **2 o más Sprints seleccionados** (o usa `selectedSprintIdsForComparison`),
   * reúne sus paquetes analíticos / datasets (hidratando automáticamente desde caché UTF-16 o
   * payload LZW Base64 si fuera necesario), invoca `computeMultiSprintComparison` en el Web Worker
   * y abre el modal con el Resumen Ejecutivo Comparativo de los **7 KPIs Core** + Métricas Fijadas
   * + `multiSprintCharts` (omitiendo al 100% cualquier listado detallado de tareas de ClickUp).
   *
   * @param {Array<string>} [sprintIds] - Arreglo opcional de IDs de Sprints a comparar
   * @param {Object} [config={}] - Configuración adicional (`isWebSquad`, `squadId`, `sprintRecords`)
   * @returns {Promise<Object>} Resumen ejecutivo comparativo generado
   */
  async function generateMultiSprintSummaryModal(sprintIds, config = {}) {
    const targetIds =
      Array.isArray(sprintIds) && sprintIds.length > 0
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
      const schemaStore = useSchemaCatalogStore()
      const sprintRecordsList = Array.isArray(config?.sprintRecords)
        ? config.sprintRecords
        : []
      const sprintMetaById = new Map()
      for (const rec of sprintRecordsList) {
        if (rec?.id) {
          sprintMetaById.set(String(rec.id).trim(), rec)
        }
      }

      const cleanSquadConfig = {
        squadId: String(config?.squadId || config?.productId || ''),
        squadName: String(config?.squadName || ''),
        productId: String(config?.productId || ''),
        ...(typeof config?.isWebSquad === 'boolean'
          ? { isWebSquad: config.isWebSquad }
          : {}),
      }

      const packetsToCompare = []
      const timestampsSigParts = []

      for (const id of targetIds) {
        const meta = sprintMetaById.get(id) || null
        let storedDataset = schemaStore.getSprintDatasetById(id, cleanSquadConfig)

        if (!storedDataset && meta?.compressedDatasetBase64) {
          try {
            storedDataset = await schemaStore.hydrateSprintFromFirestorePayload(
              id,
              meta.compressedDatasetBase64,
              {
                ...cleanSquadConfig,
                sprintName: meta.name || meta.detectedSprintName || id,
              }
            )
          } catch {
            storedDataset = null
          }
        }

        const resolvedName = String(
          meta?.name ||
            storedDataset?.sprintName ||
            sprintMetricsMap.value[id]?.sprintName ||
            id
        ).trim()
        const resolvedStartIso = normalizeSprintStartDateToIso(meta?.startDate)

        if (storedDataset && Array.isArray(storedDataset.prunedRows)) {
          timestampsSigParts.push(
            `${id}:${storedDataset.updatedAt || storedDataset.rowCount}`
          )
          packetsToCompare.push({
            sprintId: id,
            sprintName: resolvedName,
            startDate: resolvedStartIso,
            squadId: cleanSquadConfig.squadId || cleanSquadConfig.squadName,
            isWebSquad: cleanSquadConfig.isWebSquad,
            prunedRows: JSON.parse(JSON.stringify(storedDataset.prunedRows)),
            columnAvailability: storedDataset.columnAvailability
              ? JSON.parse(JSON.stringify(storedDataset.columnAvailability))
              : {},
          })
          continue
        }

        const precomputedPacket = sprintMetricsMap.value[id]
        if (precomputedPacket && pinnedGlobalRecipes.value.length === 0) {
          timestampsSigParts.push(`${id}:${precomputedPacket.computedAt || 'pre'}`)
          packetsToCompare.push({
            ...JSON.parse(JSON.stringify(precomputedPacket)),
            sprintName: resolvedName,
            startDate: resolvedStartIso,
          })
          continue
        }

        timestampsSigParts.push(`${id}:empty`)
        packetsToCompare.push({
          sprintId: id,
          sprintName: resolvedName,
          startDate: resolvedStartIso,
          squadId: cleanSquadConfig.squadId || cleanSquadConfig.squadName,
          isWebSquad: cleanSquadConfig.isWebSquad,
          prunedRows: [],
          columnAvailability: {},
        })
      }

      const pinIdsSig = pinnedGlobalRecipes.value.map((r) => r.id).join(',')
      const cacheKey = `cmp:${targetIds.join('|')}:pins:${pinIdsSig}:ts:${timestampsSigParts.join('|')}`

      if (!config?.forceRefresh) {
        const cachedSummary = multiSprintComparisonLruCache.get(cacheKey)
        if (cachedSummary) {
          multiSprintComparisonSummary.value = cachedSummary
          isMultiSprintModalOpen.value = true
          return cachedSummary
        }
      }

      const plainWeights = JSON.parse(JSON.stringify(complexityWeights.value || {}))
      const plainPinned = JSON.parse(JSON.stringify(pinnedGlobalRecipes.value || []))

      const worker = getMetricsWorker()
      const summary = await worker.computeMultiSprintComparison(packetsToCompare, {
        ...cleanSquadConfig,
        complexityWeights: plainWeights,
        pinnedRecipes: plainPinned,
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
   * Acción Fase 1 Pre-IA (`analyzeSelectedSprintsWithAdvisor`):
   * Conecta el botón `'Analizar Sprints Seleccionados'` de `MultiSprintComparisonModal.vue`
   * con el motor recomendador local (`LocalMetricRecommendationEngine.askAdvisor` vía Web Worker),
   * combinando el diagnóstico sobre el universo consolidado de los Sprints seleccionados con las
   * variaciones porcentuales $\Delta\%$ del resumen comparativo.
   *
   * REGLA ESTRICTA: Retorna únicamente narrativa ejecutiva, hallazgos agregados y recetas
   * sugeridas (`suggestedRecipes`), con CERO tablas o listados de tareas de ClickUp.
   *
   * @param {Array<string>} [sprintIds] - IDs de los Sprints seleccionados
   * @param {string} [customPrompt=''] - Consulta específica opcional del usuario
   * @param {Object} [config={}] - Contexto opcional (`squadId`, `squadName`, `isWebSquad`)
   * @returns {Promise<Object>} Diagnóstico ejecutivo Multi-Sprint listo para renderizar
   */
  async function analyzeSelectedSprintsWithAdvisor(
    sprintIds,
    customPrompt = '',
    config = {}
  ) {
    const targetIds =
      Array.isArray(sprintIds) && sprintIds.length > 0
        ? sprintIds.map((id) => String(id).trim()).filter(Boolean)
        : selectedSprintIdsForComparison.value

    const schemaStore = useSchemaCatalogStore()
    const combinedRows = []
    const mergedSchemaCatalog = {}
    const mergedColumnAvailability = {}
    const sprintLabels = []

    for (const id of targetIds) {
      const ds = schemaStore.getSprintDatasetById(id, config)
      if (!ds) continue
      if (ds.sprintName) sprintLabels.push(ds.sprintName)
      if (Array.isArray(ds.prunedRows) && ds.prunedRows.length > 0) {
        combinedRows.push(...ds.prunedRows)
      }
      if (ds.schemaCatalog && typeof ds.schemaCatalog === 'object') {
        Object.assign(mergedSchemaCatalog, ds.schemaCatalog)
      }
      if (ds.columnAvailability && typeof ds.columnAvailability === 'object') {
        for (const [col, avail] of Object.entries(ds.columnAvailability)) {
          if (!mergedColumnAvailability[col] || avail?.availabilityStatus === 'DISPONIBLE') {
            mergedColumnAvailability[col] = avail
          }
        }
      }
    }

    const effectivePrompt =
      String(customPrompt || '').trim() ||
      'Recomiéndame qué métricas puedo utilizar y analiza los cuellos de botella, estados y bugs entre estos Sprints'

    isAdvisorThinking.value = true
    try {
      const worker = getMetricsWorker()
      const plainCatalog = JSON.parse(JSON.stringify(mergedSchemaCatalog))
      const plainRows = JSON.parse(JSON.stringify(combinedRows))
      const plainAvail = JSON.parse(JSON.stringify(mergedColumnAvailability))

      const advisorReply = await worker.askLocalMetricAdvisor(
        effectivePrompt,
        plainCatalog,
        plainRows,
        {
          columnAvailability: plainAvail,
          sprintName: sprintLabels.join(' vs '),
          isWebSquad: Boolean(config?.isWebSquad),
          squadId: String(config?.squadId || config?.squadName || ''),
        }
      )

      const summary = multiSprintComparisonSummary.value
      const deltaHighlights = []
      if (summary?.isValidComparison) {
        const exec = summary.executiveSummary || {}
        const trendText =
          exec.overallHealthTrend === 'IMPROVING'
            ? 'Tendencia general EN MEJORA'
            : exec.overallHealthTrend === 'DEGRADING'
              ? 'Tendencia general CON DETERIORO'
              : 'Tendencia general ESTABLE'
        deltaHighlights.push(
          `Comparativa de ${summary.selectedSprintsCount} Sprints (${sprintLabels.join(' → ') || 'ciclos seleccionados'}): ${trendText} (${exec.positiveKpiTrendsCount || 0} KPIs mejorando vs. ${exec.negativeKpiTrendsCount || 0} con alerta).`
        )

        const alerts = Array.isArray(summary.aiAgentContextPhase2?.detectedAlerts)
          ? summary.aiAgentContextPhase2.detectedAlerts
          : []
        for (const alert of alerts.slice(0, 2)) {
          const sign = Number(alert.percentageVariation) > 0 ? '+' : ''
          deltaHighlights.push(
            `Alerta comparativa en ${alert.label}: variación de ${sign}${alert.percentageVariation}% (cierre actual: ${alert.latestValue} ${alert.unit}).`
          )
        }
      }

      // Sanitizar recetas sugeridas garantizando cero arrastre de listas de tareas crudas
      const cleanSuggestions = (advisorReply.suggestedRecipes || []).map((item) => ({
        id: item.id,
        category: item.category,
        badgeLabel: item.badgeLabel,
        title: item.title,
        rationale: item.rationale,
        pinActionLabel: 'Fijar en Comparativa Multi-Sprint',
        recipe: item.recipe,
        pinnedRecipe: item.pinnedRecipe,
      }))

      return Object.freeze({
        promptUsed: effectivePrompt,
        message: advisorReply.message,
        highlights: [...deltaHighlights, ...(advisorReply.highlights || [])],
        suggestedRecipes: cleanSuggestions,
        quickPrompts:
          advisorReply.quickFollowUpPrompts || [...DEFAULT_ADVISOR_QUICK_PROMPTS],
        engineMode: advisorReply.engineMode || 'PHASE_1_LOCAL_DATA_DRIVEN',
        evaluatedDeliverablesCount: combinedRows.length,
        sprintsAnalyzedCount: targetIds.length,
        respondedAt: advisorReply.respondedAt || new Date().toISOString(),
      })
    } finally {
      isAdvisorThinking.value = false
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
          'Hola, soy tu Asistente Analítico EPIC. Puedo inspeccionar las columnas disponibles, estados reales, bloqueos post-desarrollo, bugs y campos nuevos de tu CSV actual para recomendarte qué métricas construir. Pulsa **"Recomiéndame qué métricas puedo utilizar"** o escríbeme tu consulta.',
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
   * @param {Object} [contextOverrides={}] - Contexto opcional (`isWebSquad`, `squadId`, `sprintName`)
   * @returns {Promise<Object>} Mensaje de respuesta generado por el asistente
   */
  async function sendPromptToMetricAdvisor(
    userPrompt = 'Recomiéndame qué métricas puedo utilizar',
    contextOverrides = {}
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
        schemaStore.prunedRows,
        {
          columnAvailability: schemaStore.columnAvailability,
          sprintName:
            contextOverrides?.sprintName ||
            schemaStore.detectedSprintName ||
            advancedMetricsResult.value?.sprintName ||
            '',
          isWebSquad:
            typeof contextOverrides?.isWebSquad === 'boolean'
              ? contextOverrides.isWebSquad
              : Boolean(advancedMetricsResult.value?.isWebSquad),
          squadId: contextOverrides?.squadId || '',
        }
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
   * Elimina de un `Storage` (`localStorage` o `sessionStorage`) todas las recetas
   * personalizadas y métricas comprimidas en UTF-16.
   *
   * @param {Storage|undefined} storage
   */
  function purgePersistedMetricsAndRecipesStorage(storage) {
    try {
      if (!storage) return
      storage.removeItem(PINNED_GLOBAL_RECIPES_STORAGE_KEY)
      storage.removeItem(SPRINT_CUSTOM_RECIPES_STORAGE_KEY)
      const keysToDelete = []
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i)
        if (key && key.startsWith(LOCAL_METRICS_KEY_PREFIX)) {
          keysToDelete.push(key)
        }
      }
      keysToDelete.forEach((key) => storage.removeItem(key))
    } catch {
      // Tolerar entornos sin almacenamiento web disponible
    }
  }

  /**
   * Restablece íntegramente el estado analítico en memoria, las 3 instancias de
   * `LRUCache` y las claves persistidas de recetas/métricas en `localStorage` y
   * `sessionStorage` ante un Reset Total DEV o cierre de sesión.
   */
  function resetAllDynamicMetricsState() {
    sprintMetricsLruCache.clear()
    recipeEvaluationLruCache.clear()
    multiSprintComparisonLruCache.clear()
    advancedMetricsResult.value = null
    sprintMetricsMap.value = {}
    complexityWeights.value = { ...DEFAULT_COMPLEXITY_WEIGHTS }
    activeChartModality.value = 'burndown'
    sprintCustomRecipes.value = {}
    pinnedGlobalRecipes.value = []
    evaluatedCustomMetrics.value = []
    livePreviewMetricResult.value = null
    selectedSprintIdsForComparison.value = []
    multiSprintComparisonSummary.value = null
    isMultiSprintModalOpen.value = false
    activeMultiSprintChartTab.value = 'burndownComparison'
    isComputingMultiSprint.value = false
    isCalculatingMetrics.value = false
    advisorChatMessages.value = []
    isAdvisorModalOpen.value = false
    isAdvisorThinking.value = false
    metricsError.value = null

    if (typeof localStorage !== 'undefined') {
      purgePersistedMetricsAndRecipesStorage(localStorage)
    }
    if (typeof sessionStorage !== 'undefined') {
      purgePersistedMetricsAndRecipesStorage(sessionStorage)
    }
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
   * Cambia la modalidad activa del gráfico principal del Sprint (`'burndown' | 'doughnut' | 'bar' | 'area'`).
   *
   * @param {'burndown'|'doughnut'|'bar'|'area'|'line'|'pie'} modality - Modalidad seleccionada
   */
  function setActiveChartModality(modality) {
    if (['burndown', 'doughnut', 'bar', 'area', 'line', 'pie'].includes(modality)) {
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

    // Computadas (incluyendo acceso directo a los 7 KPIs Core V1)
    hasRealCsvMetrics,
    coreKpisResult,
    coreKpisSummary,
    activeSprintPrimaryChart,
    allSavedCustomRecipes,
    canCompareSelectedSprints,

    // Acciones de métricas y recetas
    getEffectiveRecipesForSprint,
    applyWorkerMetricsBundle,
    restoreCachedSprintMetricsIfAvailable,
    invalidateSprintCaches,
    recalculateMetricsFromRows,
    previewCustomRecipeOnActiveSprint,
    saveAndEvaluateCustomRecipe,
    applyAdvisorSuggestedRecipe,
    togglePinGlobalRecipe,
    removeCustomRecipe,
    deleteCustomRecipeWithPin,
    updateCustomRecipeSection,
    setActiveChartModality,

    // Acciones Multi-Sprint
    toggleSprintSelectionForComparison,
    clearMultiSprintComparisonSelection,
    clearActiveSprintSelectionContext,
    generateMultiSprintSummaryModal,
    closeMultiSprintSummaryModal,
    analyzeSelectedSprintsWithAdvisor,

    // Acciones del Chat Recomendador y limpieza integral
    ensureAdvisorWelcomeGreeting,
    sendPromptToMetricAdvisor,
    clearAdvisorChat,
    resetAllDynamicMetricsCaches,
    resetAllDynamicMetricsState,
    getCacheStats: () => ({
      sprintMetrics: sprintMetricsLruCache.getStats(),
      recipeEvaluations: recipeEvaluationLruCache.getStats(),
      multiSprintComparisons: multiSprintComparisonLruCache.getStats(),
    }),
  }
})

export default useDynamicMetricsStore
