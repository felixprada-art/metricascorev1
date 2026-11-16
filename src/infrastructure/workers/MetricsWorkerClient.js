/**
 * ============================================================================
 * Cliente RPC de Web Worker: MetricsWorkerClient.js
 * Capa: Infrastructure / Workers
 * Descripción:
 *   Gestiona el ciclo de vida Singleton del hilo secundario `MetricsEngine.worker.js`
 *   envolviéndolo mediante `wrap` de `comlink` para ofrecer una API asíncrona
 *   basada en Promesas (`getMetricsWorker()`) hacia los Stores de Pinia (`shallowRef`)
 *   y Casos de Uso sin bloquear jamás el hilo principal de renderizado de Vue 3.
 *
 *   Operaciones RPC Expuestas:
 *   - `processRawCsvFullPipeline(csvText, config, activeCustomRecipes = [])`
 *   - `reconcileWeeklyCsvUpdate(previousRows, newCsvText, config, activeCustomRecipes = [])`
 *   - `evaluateCustomRecipe(prunedRows, recipe, options = {})`
 *   - `computeMultiSprintComparison(sprintsPacketsArray, config = {})`
 *   - `askLocalMetricAdvisor(queryText, schemaCatalog, prunedRows, options = {})`
 *
 *   Características Arquitectónicas:
 *   1. Instanciación perezosa (Lazy Singleton): El Web Worker solo se levanta en
 *      memoria cuando se invoca por primera vez `getMetricsWorker()`.
 *   2. Sanitización automática para `structuredClone` (`postMessage`): Desenvuelve
 *      preventivamente cualquier `Proxy` reactivo de Vue en objetos de configuración,
 *      catálogos o recetas (preservando intactos `File`, `Blob` y cadenas CSV) para
 *      evitar excepciones `DataCloneError` al cruzar la frontera del Worker.
 *   3. Resiliencia isomórfica: Si se ejecuta en un entorno de pruebas sin API global
 *      `Worker` (ej. Node.js CLI), delega de forma asíncrona transparente al contrato
 *      del módulo sin romper la firma de `getMetricsWorker()`.
 * ============================================================================
 */

import { releaseProxy, wrap } from 'comlink'

/**
 * Instancia nativa activa del Web Worker dedicado (Singleton).
 * @type {Worker|null}
 */
let activeWorkerInstance = null

/**
 * Proxy RPC crudo generado por `comlink.wrap(activeWorkerInstance)`.
 * @type {import('comlink').Remote<any>|null}
 */
let activeComlinkRemote = null

/**
 * Cliente seguro envuelto que protege el paso de argumentos por `postMessage`.
 * @type {Object|null}
 */
let safeMetricsWorkerFacade = null

/**
 * Promesa cacheada del fallback asíncrono para entornos de test sin `window.Worker`.
 * @type {Promise<Object>|null}
 */
let nodeFallbackModulePromise = null

/**
 * Desenvuelve recursivamente posibles Proxies reactivos de Vue 3 convirtiéndolos
 * en estructuras planas clonables por `postMessage`, conservando intactas las
 * instancias binarias nativas (`Blob`, `File`, `Date`, `ArrayBuffer`).
 *
 * @param {any} value - Argumento a transferir hacia el Web Worker
 * @returns {any} Valor 100% compatible con el algoritmo Structured Clone
 */
export function sanitizeForWorkerClone(value) {
  if (value === null || value === undefined) return value
  if (typeof value !== 'object') return value

  if (typeof Blob !== 'undefined' && value instanceof Blob) return value
  if (value instanceof Date) return new Date(value.getTime())
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value

  // Si es un objeto reactivo de Vue (contiene bandera interna __v_raw), extraer su valor crudo
  const rawCandidate = value.__v_raw ? value.__v_raw : value

  if (Array.isArray(rawCandidate)) {
    return rawCandidate.map((item) => sanitizeForWorkerClone(item))
  }

  const plainCopy = {}
  for (const [key, propVal] of Object.entries(rawCandidate)) {
    if (typeof propVal !== 'function' && typeof propVal !== 'symbol') {
      plainCopy[key] = sanitizeForWorkerClone(propVal)
    }
  }
  return plainCopy
}

/**
 * Crea un envoltorio inmutable sobre el proxy `comlink.wrap` que sanitiza
 * automáticamente los argumentos antes de cruzar el canal RPC hacia `MetricsEngine.worker.js`.
 *
 * @param {import('comlink').Remote<any>} remoteProxy - Proxy RPC devuelto por `wrap`
 * @returns {Object} Cliente RPC con las 5 operaciones expuestas por el Worker
 */
function createSafeWorkerFacade(remoteProxy) {
  return Object.freeze({
    processRawCsvFullPipeline: (csvText, config = {}, activeCustomRecipes = []) =>
      remoteProxy.processRawCsvFullPipeline(
        sanitizeForWorkerClone(csvText),
        sanitizeForWorkerClone(config),
        sanitizeForWorkerClone(activeCustomRecipes)
      ),

    reconcileWeeklyCsvUpdate: (
      previousRows = [],
      newCsvText,
      config = {},
      activeCustomRecipes = []
    ) =>
      remoteProxy.reconcileWeeklyCsvUpdate(
        sanitizeForWorkerClone(previousRows),
        sanitizeForWorkerClone(newCsvText),
        sanitizeForWorkerClone(config),
        sanitizeForWorkerClone(activeCustomRecipes)
      ),

    evaluateCustomRecipe: (prunedRows = [], recipe = {}, options = {}) =>
      remoteProxy.evaluateCustomRecipe(
        sanitizeForWorkerClone(prunedRows),
        sanitizeForWorkerClone(recipe),
        sanitizeForWorkerClone(options)
      ),

    computeMultiSprintComparison: (sprintsPacketsArray = [], config = {}) =>
      remoteProxy.computeMultiSprintComparison(
        sanitizeForWorkerClone(sprintsPacketsArray),
        sanitizeForWorkerClone(config)
      ),

    askLocalMetricAdvisor: (
      queryText = '',
      schemaCatalog = {},
      prunedRows = [],
      options = {}
    ) =>
      remoteProxy.askLocalMetricAdvisor(
        String(queryText ?? ''),
        sanitizeForWorkerClone(schemaCatalog),
        sanitizeForWorkerClone(prunedRows),
        sanitizeForWorkerClone(options)
      ),
  })
}

/**
 * Construye un cliente asíncrono equivalente cuando `Worker` no existe en el runtime
 * global (únicamente para ejecución de pruebas automatizadas en Node.js).
 *
 * @returns {Object} Fachada asíncrona compatible con el contrato del Worker
 */
function createHeadlessFallbackFacade() {
  const loadApi = async () => {
    if (!nodeFallbackModulePromise) {
      nodeFallbackModulePromise = import('./MetricsEngine.worker.js').then(
        (mod) => mod.metricsWorkerApi || mod.default
      )
    }
    return nodeFallbackModulePromise
  }

  return Object.freeze({
    processRawCsvFullPipeline: async (...args) =>
      (await loadApi()).processRawCsvFullPipeline(
        ...args.map((a) => sanitizeForWorkerClone(a))
      ),
    reconcileWeeklyCsvUpdate: async (...args) =>
      (await loadApi()).reconcileWeeklyCsvUpdate(
        ...args.map((a) => sanitizeForWorkerClone(a))
      ),
    evaluateCustomRecipe: async (...args) =>
      (await loadApi()).evaluateCustomRecipe(
        ...args.map((a) => sanitizeForWorkerClone(a))
      ),
    computeMultiSprintComparison: async (...args) =>
      (await loadApi()).computeMultiSprintComparison(
        ...args.map((a) => sanitizeForWorkerClone(a))
      ),
    askLocalMetricAdvisor: async (...args) =>
      (await loadApi()).askLocalMetricAdvisor(
        ...args.map((a) => sanitizeForWorkerClone(a))
      ),
  })
}

/**
 * Obtiene la instancia Singleton del cliente RPC conectado mediante `comlink.wrap`
 * hacia `MetricsEngine.worker.js`.
 *
 * @returns {{
 *   processRawCsvFullPipeline: (csvText: string|Blob|File, config?: Object, activeCustomRecipes?: Array<Object>) => Promise<Object>,
 *   reconcileWeeklyCsvUpdate: (previousRows: Array<Object>, newCsvText: string|Blob|File, config?: Object, activeCustomRecipes?: Array<Object>) => Promise<Object>,
 *   evaluateCustomRecipe: (prunedRows: Array<Object>, recipe: Object, options?: Object) => Promise<Object>,
 *   computeMultiSprintComparison: (sprintsPacketsArray: Array<Object>, config?: Object) => Promise<Object>,
 *   askLocalMetricAdvisor: (queryText: string, schemaCatalog: Object, prunedRows: Array<Object>, options?: Object) => Promise<Object>
 * }} Proxy RPC asíncrono del Web Worker de métricas EPIC
 */
export function getMetricsWorker() {
  if (safeMetricsWorkerFacade) {
    return safeMetricsWorkerFacade
  }

  // Fallback transparente para entornos CLI / Node.js sin API Web Worker nativa
  if (typeof Worker === 'undefined') {
    safeMetricsWorkerFacade = createHeadlessFallbackFacade()
    return safeMetricsWorkerFacade
  }

  // Instanciación nativa ESM soportada por Vite para empaquetar el chunk del Worker
  activeWorkerInstance = new Worker(
    new URL('./MetricsEngine.worker.js', import.meta.url),
    {
      type: 'module',
      name: 'epic-metrics-engine-worker',
    }
  )

  // En caso de fallo crítico no controlado en el hilo secundario, limpiar referencias para autorrecuperación
  activeWorkerInstance.addEventListener('error', (event) => {
    console.error(
      '[MetricsWorkerClient] Error en el hilo secundario de métricas:',
      event?.message || event
    )
    terminateMetricsWorker()
  })

  activeComlinkRemote = wrap(activeWorkerInstance)
  safeMetricsWorkerFacade = createSafeWorkerFacade(activeComlinkRemote)

  return safeMetricsWorkerFacade
}

/**
 * Libera el proxy de `comlink` y termina explícitamente el hilo del Web Worker
 * para liberar memoria RAM cuando se cierra sesión o se reinicia el motor.
 */
export function terminateMetricsWorker() {
  try {
    if (activeComlinkRemote && activeComlinkRemote[releaseProxy]) {
      activeComlinkRemote[releaseProxy]()
    }
  } catch {
    // Ignorar si el canal ya había sido cerrado
  }

  if (activeWorkerInstance) {
    activeWorkerInstance.terminate()
  }

  activeWorkerInstance = null
  activeComlinkRemote = null
  safeMetricsWorkerFacade = null
}

export default getMetricsWorker
