/**
 * ============================================================================
 * Web Worker Dedicado: MetricsEngine.worker.js
 * Capa: Infrastructure / Workers
 * Descripción:
 *   Hilo secundario de procesamiento analítico intensivo expuesto mediante RPC
 *   asíncrono con `comlink` (`expose`) para aislar completamente el hilo principal
 *   de renderizado de Vue 3 (60fps) durante operaciones pesadas sobre archivos
 *   CSV exportados desde ClickUp (`SOLO_VISIBLES` y `TODAS_LAS_COLUMNAS`).
 *
 *   Contrato RPC Expuesto vía `comlink`:
 *   1. `processRawCsvFullPipeline(csvText, config, activeCustomRecipes = [])`:
 *      Ingesta inicial en la creación de un Sprint: parseo PapaParse, exclusión
 *      administrativa de `'Due Date'`, resolución jerárquica Padre/Hija, detección
 *      de incongruencias, perfilado dinámico de esquema (`schemaCatalog`,
 *      `groupedFieldsForUi`, `columnAvailability`), cálculo de los **7 KPIs Core**
 *      (`kpi01..kpi07`) + métricas avanzadas de compatibilidad (`adv01..adv09`),
 *      evaluación de recetas personalizadas y compresión LZW (`PayloadCompressionService`).
 *   2. `reconcileWeeklyCsvUpdate(previousRows, newCsvText, config, activeCustomRecipes = [])`:
 *      Conciliación incremental NO destructiva "Viernes a Viernes" indexada por
 *      `'Task ID'`, preservando columnas históricas cuando el nuevo corte viene en
 *      `'SOLO_VISIBLES'`, auditando `previousStatus` / `statusChangedOnUpdate` y
 *      recalculando los 7 KPIs, gráficas y recetas activas.
 *   3. `evaluateCustomRecipe(prunedRows, recipe, options = {})`:
 *      Ejecución aislada del pipeline dinámico de 4 etapas (`DynamicMetricPipeline`).
 *   4. `computeMultiSprintComparison(sprintsPacketsArray, config = {})`:
 *      Generación del Resumen Ejecutivo Comparativo para 2 o más Sprints seleccionados
 *      (omitiendo al 100% cualquier listado crudo de tareas de ClickUp).
 *   5. `askLocalMetricAdvisor(queryText, schemaCatalog, prunedRows, options = {})`:
 *      Diagnóstico heurístico conversacional en segundo plano mediante
 *      `LocalMetricRecommendationEngine.askAdvisor` (listo para Fase 2 LLM).
 * ============================================================================
 */

import { expose } from 'comlink'
import { executeCustomMetricRecipe } from '../../application/dynamic-builder/DynamicMetricPipeline.js'
import {
  askAdvisor,
  generateDataDrivenRecommendation,
} from '../../application/dynamic-builder/LocalMetricRecommendationEngine.js'
import {
  buildMultiSprintComparisonSummary,
  runAllAdvancedMetrics,
} from '../../application/metrics/MetricsEngineOrchestrator.js'
import {
  compressForFirestore,
  compressForLocalCache,
} from '../compression/PayloadCompressionService.js'
import {
  buildIngestionAuditFromRows,
  parseAndPruneCsv,
  reconcileAndMergeWeeklyCsvRows,
  resetGlobalIngestionState,
} from '../csv/CsvIngestionAdapter.js'
import { profileDynamicSchema } from '../csv/DynamicSchemaProfiler.js'

/**
 * Evalúa un lote de recetas personalizadas (`CustomMetricRecipe[]`) sobre las filas
 * sanitizadas del Sprint reutilizando el pipeline dinámico de 4 etapas (`lodash-es`).
 *
 * @param {Array<Object>} prunedRows - Filas sanitizadas del Sprint
 * @param {Array<Object>} [activeCustomRecipes=[]] - Recetas activas configuradas por el usuario
 * @param {Object} [config={}] - Configuración contextual (`complexityWeights`, `isWebSquad`, `squadId`)
 * @returns {Array<Object>} Resultados calculados por cada receta activa
 */
function evaluateRecipeBatch(prunedRows, activeCustomRecipes = [], config = {}) {
  const safeRecipes = Array.isArray(activeCustomRecipes) ? activeCustomRecipes : []
  if (safeRecipes.length === 0) return []

  return safeRecipes
    .filter((recipe) => recipe && typeof recipe === 'object')
    .map((recipe) =>
      executeCustomMetricRecipe(prunedRows, recipe, {
        complexityWeights: config?.complexityWeights,
        isWebSquad: config?.isWebSquad,
        squadId: config?.squadId || config?.squadName || config?.productId,
      })
    )
}

/**
 * Construye los paquetes comprimidos LZW (Base64 para Cloud Firestore al ~88% de ahorro
 * y UTF-16 para caché instantáneo en `localStorage`) directamente dentro del Web Worker
 * para evitar cualquier bloqueo de serialización en el hilo principal.
 *
 * @param {Object} persistableData - Datos esenciales del Sprint a comprimir
 * @param {Object} [config={}] - Opciones (`skipCompression`)
 * @returns {Object|null} Artefactos comprimidos y telemetría de ahorro
 */
function buildWorkerCompressedArtifacts(persistableData, config = {}) {
  if (config?.skipCompression === true) {
    return null
  }

  // Evitar serializar por duplicado `incongruentTasks` dentro del paquete comprimido:
  // `useSchemaCatalogStore` lo reconstruye al 100% desde `prunedRows` (`resolveIncongruentTasksFromBundle`).
  const { incongruentTasks: _omittedDuplicateIncongruent, ...dedupedData } =
    persistableData && typeof persistableData === 'object' ? persistableData : {}

  const firestorePacket = compressForFirestore(dedupedData)
  const localCacheUtf16 = compressForLocalCache(dedupedData)

  return {
    firestorePayloadBase64: firestorePacket.payloadBase64,
    firestoreTelemetry: firestorePacket.telemetry,
    localCacheUtf16,
  }
}

/**
 * ============================================================================
 * 1. Pipeline Completo de Ingesta Inicial (`processRawCsvFullPipeline`)
 * ============================================================================
 * Procesa desde cero el CSV cargado al crear un Sprint:
 *   - Parsea y poda `'Due Date'` + normaliza `Status`, `Task Type`, `Assignee` y `tags`.
 *   - Resuelve jerarquía Padre/Hija, aísla tareas incongruentes y perfila `schemaCatalog`,
 *     `groupedFieldsForUi`, `columnAvailability` y `newlyDetectedColumns`.
 *   - Calcula los **7 KPIs Core** (`kpi01..kpi07`) + indicadores de compatibilidad
 *     (`adv01..adv09`) + series `Chart.js` (`burndown`, `doughnut`, `bar`).
 *   - Evalúa todas las recetas personalizadas activas y las fijadas (`isPinnedGlobal`).
 *   - Genera artefactos comprimidos listos para Cloud Firestore y LocalCache UTF-16.
 *
 * @param {string|Blob|File} csvText - Contenido CSV crudo o archivo seleccionado
 * @param {Object} [config={}] - Configuración del Sprint (`sprintId`, `sprintName`, `squadId`, `isWebSquad`, `complexityWeights`)
 * @param {Array<Object>} [activeCustomRecipes=[]] - Recetas personalizadas a evaluar
 * @returns {Promise<Object>} Resultado integral del Sprint listo para hidratar los Stores de Pinia
 */
async function processRawCsvFullPipeline(
  csvText,
  config = {},
  activeCustomRecipes = []
) {
  // Aislamiento total: reiniciar obligatoriamente cualquier caché, Map o diccionario previo en el Worker
  resetGlobalIngestionState()

  const safeConfig = config && typeof config === 'object' ? config : {}
  const safeRecipes = Array.isArray(activeCustomRecipes) ? activeCustomRecipes : []

  // 1. Ingesta tipada, poda administrativa de 'Due Date' y detección de formato dual CSV
  const ingestedPayload = await parseAndPruneCsv(csvText, {
    squadId: safeConfig.squadId,
    squadName: safeConfig.squadName,
    productId: safeConfig.productId,
    activeSprintHint: safeConfig.activeSprintHint || safeConfig.sprintName,
    targetSprintName: safeConfig.activeSprintHint || safeConfig.sprintName,
    previousRows: safeConfig.previousRows,
    fileName: safeConfig.fileName,
  })
  const ingestionAudit = ingestedPayload.ingestionAudit || null

  // 2. Perfilado dinámico O(N * M) del catálogo semántico y candados SIN_DATOS_CSV
  const profiled = profileDynamicSchema(ingestedPayload, {
    squadId: safeConfig.squadId,
    squadName: safeConfig.squadName,
    productId: safeConfig.productId,
  })

  const {
    prunedRows,
    detectedSprintName,
    exportFormat,
    schemaCatalog,
    groupedFieldsForUi,
    columnAvailability,
    newlyDetectedColumns,
  } = profiled

  // 3. Separar recetas fijadas globalmente para el resumen ejecutivo del orquestador
  const pinnedRecipes = safeRecipes.filter((r) => r && r.isPinnedGlobal === true)

  const metricsReport = runAllAdvancedMetrics(prunedRows, {
    sprintId: safeConfig.sprintId,
    sprintName: safeConfig.sprintName || detectedSprintName,
    squadId: safeConfig.squadId,
    squadName: safeConfig.squadName,
    productId: safeConfig.productId,
    isWebSquad: safeConfig.isWebSquad,
    referenceCorteDate: safeConfig.referenceCorteDate,
    schemaCatalog: profiled,
    columnAvailability,
    incongruentTasks: ingestedPayload.incongruentTasks,
    complexityWeights: safeConfig.complexityWeights,
    pinnedRecipes,
    customRecipeExecutor: (rows, recipe) =>
      executeCustomMetricRecipe(rows, recipe, {
        complexityWeights: safeConfig.complexityWeights,
        isWebSquad: safeConfig.isWebSquad,
        squadId: safeConfig.squadId || safeConfig.squadName || safeConfig.productId,
      }),
  })

  // 4. Evaluar la totalidad de recetas personalizadas activas (fijadas y locales del Sprint)
  const customMetricsResults = evaluateRecipeBatch(prunedRows, safeRecipes, {
    ...safeConfig,
    isWebSquad: metricsReport.isWebSquad,
  })

  // 5. Compresión LZW en segundo plano para persistencia remota y caché local 0ms
  const compression = buildWorkerCompressedArtifacts(
    {
      sprintId: metricsReport.sprintId,
      sprintName: metricsReport.sprintName,
      exportFormat,
      prunedRows,
      columnAvailability: metricsReport.columnAvailability,
      newlyDetectedColumns,
      ingestionAudit,
    },
    safeConfig
  )

  return {
    sprintId: metricsReport.sprintId,
    sprintName: metricsReport.sprintName,
    detectedSprintName,
    exportFormat,
    isWebSquad: metricsReport.isWebSquad,
    hasTagsColumn: Boolean(ingestedPayload.hasTagsColumn),
    ingestionAudit,
    rowCount: prunedRows.length,
    prunedRows,
    rows: prunedRows,
    incongruentTasks: metricsReport.incongruentTasks,
    incongruenceSummary: metricsReport.kpis?.adv09Incongruences || null,
    schemaCatalog,
    groupedFieldsForUi,
    columnAvailability: metricsReport.columnAvailability,
    newlyDetectedColumns,
    kpis: metricsReport.kpis,
    coreKpis: metricsReport.coreKpis,
    coreSummary: metricsReport.coreSummary,
    charts: metricsReport.charts,
    executiveSummary: metricsReport.executiveSummary,
    pinnedMetrics: metricsReport.pinnedMetrics,
    customMetricsResults,
    compression,
    processedAt: new Date().toISOString(),
  }
}

/**
 * ============================================================================
 * 2. Conciliación Incremental "Viernes a Viernes" (`reconcileWeeklyCsvUpdate`)
 * ============================================================================
 * Actualiza de forma NO destructiva un Sprint existente con el corte CSV semanal:
 *   - Indexa tareas previas y nuevas por `'Task ID'` usando `reconcileAndMergeWeeklyCsvRows`.
 *   - Preserva columnas históricas (`tags`, `Parent ID`, `Date Created`, etc.) si el
 *     nuevo corte viene en formato `'SOLO_VISIBLES'`.
 *   - Audita `previousStatus` y `statusChangedOnUpdate`, anexa nuevas tareas y fusiona
 *     cualquier Campo Nuevo añadido en la semana.
 *   - Re-perfila `schemaCatalog`, `groupedFieldsForUi` y `columnAvailability`.
 *   - Recalcula los **7 KPIs Core**, las gráficas y todas las recetas personalizadas.
 *
 * @param {Array<Object>} [previousRows=[]] - Filas almacenadas del corte anterior del Sprint
 * @param {string|Blob|File} newCsvText - Nuevo corte CSV semanal cargado por el usuario
 * @param {Object} [config={}] - Configuración del Sprint (`sprintId`, `sprintName`, `squadId`, `isWebSquad`, `complexityWeights`)
 * @param {Array<Object>} [activeCustomRecipes=[]] - Recetas personalizadas a recalcular
 * @returns {Promise<Object>} Paquete conciliado con auditoría de cambios y métricas recalculadas
 */
async function reconcileWeeklyCsvUpdate(
  previousRows = [],
  newCsvText,
  config = {},
  activeCustomRecipes = []
) {
  // Aislamiento total: reiniciar estado global previo de ingesta
  resetGlobalIngestionState()

  const safePreviousRows = Array.isArray(previousRows) ? previousRows : []
  const safeConfig = config && typeof config === 'object' ? config : {}
  const safeRecipes = Array.isArray(activeCustomRecipes) ? activeCustomRecipes : []

  // 1. Parsear y sanitizar el nuevo CSV semanal entrante respetando targetSprintName y squad
  const initialTargetSprintName = safeConfig.sprintName || ''
  const incomingParsed = await parseAndPruneCsv(newCsvText, {
    squadId: safeConfig.squadId,
    squadName: safeConfig.squadName,
    productId: safeConfig.productId,
    activeSprintHint: safeConfig.activeSprintHint || initialTargetSprintName,
    targetSprintName: initialTargetSprintName,
    previousRows: safePreviousRows,
    fileName: safeConfig.fileName,
  })

  // 2. Conciliar viernes a viernes por 'Task ID' de manera NO destructiva pasando las cabeceras entrantes
  const targetSprintName =
    safeConfig.sprintName || incomingParsed.detectedSprintName
  const reconciliation = reconcileAndMergeWeeklyCsvRows(
    safePreviousRows,
    incomingParsed.prunedRows,
    incomingParsed.rawHeaders || incomingParsed.columns || null,
    {
      targetSprintName,
      activeSprintHint: safeConfig.activeSprintHint || targetSprintName,
      squadId: safeConfig.squadId,
      squadName: safeConfig.squadName,
      productId: safeConfig.productId,
    }
  )

  // 3. Re-perfilar el catálogo de esquema y disponibilidad sobre las filas fusionadas
  const profiled = profileDynamicSchema(
    {
      prunedRows: reconciliation.mergedRows,
      detectedSprintName: targetSprintName,
      exportFormat: incomingParsed.exportFormat,
    },
    {
      squadId: safeConfig.squadId,
      squadName: safeConfig.squadName,
      productId: safeConfig.productId,
    }
  )

  const {
    prunedRows: mergedRows,
    detectedSprintName,
    exportFormat,
    schemaCatalog,
    groupedFieldsForUi,
    columnAvailability,
    newlyDetectedColumns,
  } = profiled

  // 4. Recalcular los 7 KPIs Core + indicadores avanzados y series multigráficas Chart.js
  const pinnedRecipes = safeRecipes.filter((r) => r && r.isPinnedGlobal === true)

  const metricsReport = runAllAdvancedMetrics(mergedRows, {
    sprintId: safeConfig.sprintId,
    sprintName: safeConfig.sprintName || detectedSprintName,
    squadId: safeConfig.squadId,
    squadName: safeConfig.squadName,
    productId: safeConfig.productId,
    isWebSquad: safeConfig.isWebSquad,
    referenceCorteDate: safeConfig.referenceCorteDate,
    schemaCatalog: profiled,
    columnAvailability,
    complexityWeights: safeConfig.complexityWeights,
    pinnedRecipes,
    customRecipeExecutor: (rows, recipe) =>
      executeCustomMetricRecipe(rows, recipe, {
        complexityWeights: safeConfig.complexityWeights,
        isWebSquad: safeConfig.isWebSquad,
        squadId: safeConfig.squadId || safeConfig.squadName || safeConfig.productId,
      }),
  })

  // 5. Recalcular todas las recetas personalizadas activas sobre la data conciliada
  const customMetricsResults = evaluateRecipeBatch(mergedRows, safeRecipes, {
    ...safeConfig,
    isWebSquad: metricsReport.isWebSquad,
  })

  // 6. Construir auditoría ligera de ingesta sobre el estado conciliado y re-comprimir
  const ingestionAudit = buildIngestionAuditFromRows(mergedRows, {
    savedHeaderMeta: incomingParsed.ingestionAudit?.headerMeta || null,
    rawRowCount: incomingParsed.ingestionAudit?.rawRowCount ?? mergedRows.length,
    previousRows: safePreviousRows,
    fileName: safeConfig.fileName,
  })

  const compression = buildWorkerCompressedArtifacts(
    {
      sprintId: metricsReport.sprintId,
      sprintName: metricsReport.sprintName,
      exportFormat,
      prunedRows: mergedRows,
      columnAvailability: metricsReport.columnAvailability,
      newlyDetectedColumns,
      ingestionAudit,
    },
    safeConfig
  )

  const reconciliationAudit = {
    previousRowCount: safePreviousRows.length,
    incomingFridayRowCount: incomingParsed.prunedRows.length,
    mergedRowCount: mergedRows.length,
    updatedTasksCount: reconciliation.updatedTasksCount,
    newTasksAddedCount: reconciliation.newTasksAddedCount,
    statusChangedCount: reconciliation.statusChangedCount,
    newlyDetectedColumns,
    reconciledAt: new Date().toISOString(),
  }

  return {
    sprintId: metricsReport.sprintId,
    sprintName: metricsReport.sprintName,
    detectedSprintName,
    exportFormat,
    isWebSquad: metricsReport.isWebSquad,
    hasTagsColumn:
      Boolean(incomingParsed.hasTagsColumn) ||
      !Boolean(columnAvailability?.tags?.isEmptyInCsv),
    rowCount: mergedRows.length,
    prunedRows: mergedRows,
    rows: mergedRows,
    incongruentTasks: metricsReport.incongruentTasks,
    incongruenceSummary: metricsReport.kpis?.adv09Incongruences || null,
    schemaCatalog,
    groupedFieldsForUi,
    columnAvailability: metricsReport.columnAvailability,
    newlyDetectedColumns,
    ingestionAudit,
    reconciliationAudit,
    kpis: metricsReport.kpis,
    coreKpis: metricsReport.coreKpis,
    coreSummary: metricsReport.coreSummary,
    charts: metricsReport.charts,
    executiveSummary: metricsReport.executiveSummary,
    pinnedMetrics: metricsReport.pinnedMetrics,
    customMetricsResults,
    compression,
    processedAt: reconciliationAudit.reconciledAt,
  }
}

/**
 * ============================================================================
 * 3. Evaluación Dinámica de Receta Individual (`evaluateCustomRecipe`)
 * ============================================================================
 * Ejecuta en segundo plano las 4 etapas de `DynamicMetricPipeline` para previsualizar
 * o fijar cualquier cruce multidimensional o comparativa de estados sin congelar la UI.
 *
 * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint
 * @param {Object} [recipe={}] - Receta personalizada a evaluar
 * @param {Object} [options={}] - Pesos opcionales de complejidad y contexto de Squad
 * @returns {Promise<Object>} `{ summaryValue, unit, comparisonBreakdown, chartSeries, matchedClickUpTasks }`
 */
async function evaluateCustomRecipe(prunedRows = [], recipe = {}, options = {}) {
  return executeCustomMetricRecipe(prunedRows, recipe, options)
}

/**
 * ============================================================================
 * 4. Comparador Ejecutivo Multi-Sprint (`computeMultiSprintComparison`)
 * ============================================================================
 * Calcula en segundo plano el Resumen Ejecutivo Comparativo de los **7 KPIs Core**
 * + Métricas Fijadas Globales y las series gráficas (`Barras | Área | Torta`) cuando
 * el usuario selecciona 2 o más Sprints, omitiendo al 100% cualquier listado crudo
 * o detallado de tareas de ClickUp.
 *
 * @param {Array<Object>} [sprintsPacketsArray=[]] - Paquetes de los 2+ Sprints seleccionados
 * @param {Object} [config={}] - Configuración compartida opcional
 * @returns {Promise<Object>} Resumen comparativo libre de listados detallados de ClickUp
 */
async function computeMultiSprintComparison(
  sprintsPacketsArray = [],
  config = {}
) {
  const safeConfig = config && typeof config === 'object' ? config : {}
  return buildMultiSprintComparisonSummary(sprintsPacketsArray, {
    ...safeConfig,
    customRecipeExecutor: (rows, recipe) =>
      executeCustomMetricRecipe(rows, recipe, {
        complexityWeights: safeConfig.complexityWeights,
        isWebSquad: safeConfig.isWebSquad,
        squadId: safeConfig.squadId,
      }),
  })
}

/**
 * ============================================================================
 * 5. Asistente Local de Recomendación de Métricas (`askLocalMetricAdvisor`)
 * ============================================================================
 * Ejecuta de forma asíncrona `LocalMetricRecommendationEngine.askAdvisor` dentro
 * del Web Worker inspeccionando `schemaCatalog`, `columnAvailability`, la concentración
 * real de estados, Bugs y Campos Nuevos detectados en `prunedRows` para devolver
 * respuestas conversacionales concisas y recetas accionables (`suggestedRecipes`).
 *
 * @param {string} [queryText=''] - Pregunta o instrucción del usuario en el Chat Modal
 * @param {Object} [schemaCatalog={}] - Catálogo dinámico de columnas del Sprint
 * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint activo
 * @param {Object} [options={}] - Contexto adicional (`columnAvailability`, `isWebSquad`, `squadId`, `sprintName`)
 * @returns {Promise<Object>} Respuesta conversacional estructurada y recetas listas para aplicar en 1 clic
 */
async function askLocalMetricAdvisor(
  queryText = '',
  schemaCatalog = {},
  prunedRows = [],
  options = {}
) {
  const safeOptions = options && typeof options === 'object' ? options : {}

  try {
    const recommendation = await askAdvisor(queryText, {
      schemaCatalog,
      prunedRows,
      columnAvailability: safeOptions.columnAvailability,
      isWebSquad: safeOptions.isWebSquad,
      squadId: safeOptions.squadId,
      sprintName: safeOptions.sprintName,
    })

    return {
      ...recommendation,
      engineMode: recommendation.engineMode || 'PHASE_1_WORKER_DATA_DRIVEN',
      respondedAt: recommendation.respondedAt || new Date().toISOString(),
    }
  } catch {
    // Respaldo síncrono determinista en caso de excepción inesperada de contexto
    const fallbackRecommendation = generateDataDrivenRecommendation(
      queryText,
      schemaCatalog,
      prunedRows,
      safeOptions
    )

    return {
      ...fallbackRecommendation,
      engineMode: 'PHASE_1_WORKER_DATA_DRIVEN',
      respondedAt: new Date().toISOString(),
    }
  }
}

/**
 * Contrato RPC completo e inmutable expuesto por el Web Worker hacia `MetricsWorkerClient`.
 */
export const metricsWorkerApi = Object.freeze({
  processRawCsvFullPipeline,
  reconcileWeeklyCsvUpdate,
  evaluateCustomRecipe,
  computeMultiSprintComparison,
  askLocalMetricAdvisor,
})

/**
 * Registra el enlace RPC de `comlink` únicamente cuando se ejecuta dentro de un
 * contexto real de Web Worker dedicado (evita efectos secundarios al importar en tests Node.js).
 */
const isDedicatedWorkerScope =
  typeof self !== 'undefined' &&
  typeof self.addEventListener === 'function' &&
  typeof window === 'undefined'

if (isDedicatedWorkerScope) {
  expose(metricsWorkerApi)
}

export default metricsWorkerApi
