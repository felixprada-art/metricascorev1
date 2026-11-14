/**
 * ============================================================================
 * Web Worker Dedicado: MetricsEngine.worker.js
 * Capa: Infrastructure / Workers
 * Descripción:
 *   Hilo secundario de procesamiento intensivo expuesto mediante RPC asíncrono
 *   con `comlink` (`expose`) para aislar completamente el hilo principal de UI (60fps)
 *   durante operaciones pesadas sobre exportaciones CSV de ClickUp.
 *
 *   Responsabilidades Ejecutadas Fuera del Hilo Principal:
 *   1. `processRawCsvFullPipeline(csvText, config, activeCustomRecipes)`:
 *      Ingesta inicial en la creación de un Sprint (parseo PapaParse, poda de
 *      `Due Date` #11, perfilado dinámico de esquema, cálculo de los 8 KPIs,
 *      evaluación de recetas personalizadas y compresión LZ-String).
 *   2. `reconcileWeeklyCsvUpdate(previousRows, newCsvText, config, activeCustomRecipes)`:
 *      Conciliación incremental "Viernes a Viernes" indexada por `Task ID` (#13),
 *      actualizando estados, incorporando tareas y Campos Nuevos, y recalculando
 *      íntegramente los 8 KPIs y las métricas personalizadas.
 *   3. `evaluateCustomRecipe(prunedRows, recipe, options)`:
 *      Ejecución aislada de cruces dinámicos y comparativas directas de estados.
 *   4. `computeMultiSprintComparison(sprintsPacketsArray, config)`:
 *      Generación del Resumen Ejecutivo Comparativo para 2 o más Sprints seleccionados
 *      (omitiendo al 100% los listados crudos de tareas).
 *   5. `askLocalMetricAdvisor(queryText, schemaCatalog, prunedRows)`:
 *      Diagnóstico conversacional en segundo plano mediante `LocalMetricRecommendationEngine`.
 * ============================================================================
 */

import { expose } from 'comlink'
import { executeCustomMetricRecipe } from '../../application/dynamic-builder/DynamicMetricPipeline.js'
import { generateDataDrivenRecommendation } from '../../application/dynamic-builder/LocalMetricRecommendationEngine.js'
import {
  buildMultiSprintComparisonSummary,
  runAllAdvancedMetrics,
} from '../../application/metrics/MetricsEngineOrchestrator.js'
import {
  compressForFirestore,
  compressForLocalCache,
} from '../compression/PayloadCompressionService.js'
import {
  parseAndPruneCsv,
  reconcileAndMergeWeeklyCsvRows,
  resetGlobalIngestionState,
  buildIngestionAuditFromRows,
} from '../csv/CsvIngestionAdapter.js'
import { profileDynamicSchema } from '../csv/DynamicSchemaProfiler.js'

/**
 * Evalúa un lote de recetas personalizadas (`CustomMetricRecipe[]`) sobre las filas
 * sanitizadas del Sprint reutilizando el pipeline dinámico de 4 etapas.
 *
 * @param {Array<Object>} prunedRows - Filas sanitizadas del Sprint
 * @param {Array<Object>} [activeCustomRecipes=[]] - Recetas activas configuradas por el usuario
 * @param {Object} [config={}] - Configuración opcional (`complexityWeights`)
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
      })
    )
}

/**
 * Construye los paquetes comprimidos LZW (Base64 para Cloud Firestore y UTF-16 para
 * caché instantáneo en `localStorage`) directamente dentro del Web Worker para evitar
 * cualquier bloqueo de serialización en el hilo principal.
 *
 * @param {Object} persistableData - Datos esenciales del Sprint a comprimir
 * @param {Object} [config={}] - Opciones (`skipCompression`)
 * @returns {Object|null} Artefactos comprimidos y telemetría de ahorro
 */
function buildWorkerCompressedArtifacts(persistableData, config = {}) {
  if (config?.skipCompression === true) {
    return null
  }

  const firestorePacket = compressForFirestore(persistableData)
  const localCacheUtf16 = compressForLocalCache(persistableData)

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
 *   - Parsea y poda `Due Date` (#11) + normaliza `tags` y campos multi-usuario.
 *   - Perfila las 42 columnas base y detecta cualquier Campo Nuevo (`newlyDetectedColumns`).
 *   - Calcula los 8 KPIs maestros + series `Chart.js` (`burndown`, `doughnut`, `bar`).
 *   - Evalúa todas las recetas personalizadas activas y las fijadas (`isPinnedGlobal`).
 *   - Genera artefactos comprimidos listos para Firestore y LocalCache.
 *
 * @param {string|Blob|File} csvText - Contenido CSV crudo o archivo seleccionado
 * @param {Object} [config={}] - Configuración del Sprint (`sprintId`, `sprintName`, `complexityWeights`)
 * @param {Array<Object>} [activeCustomRecipes=[]] - Recetas personalizadas a evaluar
 * @returns {Promise<Object>} Resultado integral del Sprint listo para hidratar Pinia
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

  // 1. Ingesta tipada y poda administrativa de 'Due Date' (#11) respetando targetSprintName si viene provisto
  const ingestedPayload = await parseAndPruneCsv(csvText, {
    targetSprintName: safeConfig.sprintName,
    previousRows: safeConfig.previousRows,
    fileName: safeConfig.fileName,
  })
  const ingestionAudit = ingestedPayload.ingestionAudit || null

  // 2. Perfilado dinámico O(N * M) del catálogo de columnas para la UI
  const profiled = profileDynamicSchema(ingestedPayload)
  const {
    prunedRows,
    detectedSprintName,
    schemaCatalog,
    groupedFieldsForUi,
    newlyDetectedColumns,
  } = profiled

  // 3. Separar recetas fijadas globalmente para el resumen ejecutivo del orquestador
  const pinnedRecipes = safeRecipes.filter((r) => r && r.isPinnedGlobal === true)

  const metricsReport = runAllAdvancedMetrics(prunedRows, {
    sprintId: safeConfig.sprintId,
    sprintName: safeConfig.sprintName || detectedSprintName,
    complexityWeights: safeConfig.complexityWeights,
    pinnedRecipes,
    customRecipeExecutor: (rows, recipe) =>
      executeCustomMetricRecipe(rows, recipe, {
        complexityWeights: safeConfig.complexityWeights,
      }),
  })

  // 4. Evaluar la totalidad de recetas personalizadas activas (fijadas y locales del Sprint)
  const customMetricsResults = evaluateRecipeBatch(
    prunedRows,
    safeRecipes,
    safeConfig
  )

  // 5. Compresión LZW en segundo plano para persistencia remota y caché 0ms
  const compression = buildWorkerCompressedArtifacts(
    {
      sprintId: metricsReport.sprintId,
      sprintName: metricsReport.sprintName,
      prunedRows,
      newlyDetectedColumns,
      ingestionAudit,
    },
    safeConfig
  )

  return {
    sprintId: metricsReport.sprintId,
    sprintName: metricsReport.sprintName,
    detectedSprintName,
    hasTagsColumn: Boolean(ingestedPayload.hasTagsColumn),
    ingestionAudit,
    rowCount: prunedRows.length,
    prunedRows,
    schemaCatalog,
    groupedFieldsForUi,
    newlyDetectedColumns,
    kpis: metricsReport.kpis,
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
 * Actualiza un Sprint existente con el corte CSV del viernes siguiente:
 *   - Indexa tareas previas y nuevas por `Task ID` (#13) usando `reconcileAndMergeWeeklyCsvRows`.
 *   - Actualiza estados (auditando `previousStatus` y `statusChangedOnUpdate`), fechas
 *     de entrega, responsables y fusiona cualquier columna nueva añadida en la semana.
 *   - Re-perfila el `schemaCatalog` sobre el conjunto conciliado.
 *   - Recalcula los 8 KPIs maestros, los gráficos y todas las métricas personalizadas.
 *
 * @param {Array<Object>} [previousRows=[]] - Filas almacenadas del corte anterior del Sprint
 * @param {string|Blob|File} newCsvText - Nuevo corte CSV semanal cargado por el usuario
 * @param {Object} [config={}] - Configuración del Sprint (`sprintId`, `sprintName`, `complexityWeights`)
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

  // 1. Parsear y sanitizar el nuevo CSV semanal entrante respetando targetSprintName
  const initialTargetSprintName = safeConfig.sprintName || ''
  const incomingParsed = await parseAndPruneCsv(newCsvText, {
    targetSprintName: initialTargetSprintName,
    previousRows: safePreviousRows,
    fileName: safeConfig.fileName,
  })

  // 2. Conciliar viernes a viernes por 'Task ID' (#13) aplicando compuerta de alcance por Sprint
  const targetSprintName = safeConfig.sprintName || incomingParsed.detectedSprintName
  const reconciliation = reconcileAndMergeWeeklyCsvRows(
    safePreviousRows,
    incomingParsed.prunedRows,
    { targetSprintName }
  )

  // 3. Re-perfilar el catálogo de esquema sobre las filas fusionadas (detecta columnas nuevas añadidas)
  const profiled = profileDynamicSchema({
    prunedRows: reconciliation.mergedRows,
    detectedSprintName:
      safeConfig.sprintName || incomingParsed.detectedSprintName,
  })

  const {
    prunedRows: mergedRows,
    detectedSprintName,
    schemaCatalog,
    groupedFieldsForUi,
    newlyDetectedColumns,
  } = profiled

  // 4. Recalcular los 8 KPIs maestros y series multigráficas Chart.js
  const pinnedRecipes = safeRecipes.filter((r) => r && r.isPinnedGlobal === true)

  const metricsReport = runAllAdvancedMetrics(mergedRows, {
    sprintId: safeConfig.sprintId,
    sprintName: safeConfig.sprintName || detectedSprintName,
    complexityWeights: safeConfig.complexityWeights,
    pinnedRecipes,
    customRecipeExecutor: (rows, recipe) =>
      executeCustomMetricRecipe(rows, recipe, {
        complexityWeights: safeConfig.complexityWeights,
      }),
  })

  // 5. Recalcular todas las recetas personalizadas activas sobre la data conciliada
  const customMetricsResults = evaluateRecipeBatch(
    mergedRows,
    safeRecipes,
    safeConfig
  )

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
      prunedRows: mergedRows,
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
    rowCount: mergedRows.length,
    prunedRows: mergedRows,
    schemaCatalog,
    groupedFieldsForUi,
    newlyDetectedColumns,
    ingestionAudit,
    reconciliationAudit,
    kpis: metricsReport.kpis,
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
 * @param {Array<Object>} prunedRows - Filas sanitizadas del Sprint
 * @param {Object} recipe - Receta personalizada a evaluar
 * @param {Object} [options={}] - Pesos opcionales de complejidad
 * @returns {Promise<Object>} `{ summaryValue, comparisonBreakdown, chartSeries, matchedClickUpTasks }`
 */
async function evaluateCustomRecipe(prunedRows = [], recipe = {}, options = {}) {
  return executeCustomMetricRecipe(prunedRows, recipe, options)
}

/**
 * ============================================================================
 * 4. Comparador Ejecutivo Multi-Sprint (`computeMultiSprintComparison`)
 * ============================================================================
 * Calcula en segundo plano el Resumen Ejecutivo Comparativo y las series gráficas
 * (`burndownComparison`, `pieConsolidated`, `barComparisonBySprint`) cuando el usuario
 * selecciona 2 o más Sprints, omitiendo estrictamente el listado crudo de tareas.
 *
 * @param {Array<Object>} sprintsPacketsArray - Paquetes de los 2+ Sprints seleccionados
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
      }),
  })
}

/**
 * ============================================================================
 * 5. Asistente Local de Recomendación de Métricas (`askLocalMetricAdvisor`)
 * ============================================================================
 * Ejecuta `LocalMetricRecommendationEngine` dentro del Worker analizando el
 * `schemaCatalog`, los estados activos y los Campos Nuevos detectados en `prunedRows`
 * para devolver respuestas conversacionales y recetas accionables (`suggestedRecipes`).
 *
 * @param {string} [queryText=''] - Pregunta o instrucción del usuario en el Chat Modal
 * @param {Object} [schemaCatalog={}] - Catálogo dinámico de columnas del Sprint
 * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint activo
 * @returns {Promise<Object>} Respuesta conversacional estructurada y recetas listas para aplicar
 */
async function askLocalMetricAdvisor(
  queryText = '',
  schemaCatalog = {},
  prunedRows = []
) {
  const recommendation = generateDataDrivenRecommendation(
    queryText,
    schemaCatalog,
    prunedRows
  )

  return {
    ...recommendation,
    engineMode: 'PHASE_1_WORKER_DATA_DRIVEN',
    respondedAt: new Date().toISOString(),
  }
}

/**
 * Contrato RPC completo expuesto por el Web Worker hacia `MetricsWorkerClient`.
 */
export const metricsWorkerApi = Object.freeze({
  processRawCsvFullPipeline,
  reconcileWeeklyCsvUpdate,
  evaluateCustomRecipe,
  computeMultiSprintComparison,
  askLocalMetricAdvisor,
})

/**
 * Registrar el enlace RPC de `comlink` únicamente cuando se ejecuta dentro de un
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

