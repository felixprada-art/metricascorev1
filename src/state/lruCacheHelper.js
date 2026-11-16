/**
 * ============================================================================
 * Utilidad de Estado y Memoización: lruCacheHelper.js
 * Capa: State / Cache
 * Descripción:
 *   Implementación ligera en JavaScript puro de una caché de reemplazo por menor
 *   uso reciente (`LRUCache` - Least Recently Used) con complejidad `O(1)` en
 *   lectura, escritura y desalojo, respaldada por el orden nativo de inserción de `Map`.
 *
 *   Propósito Arquitectónico:
 *   - Evitar recálculos redundantes en el Web Worker cuando el usuario alterna
 *     rápidamente entre Sprints visitados, cambia de pestaña gráfica o re-ejecuta
 *     recetas personalizadas idénticas en el Constructor Dinámico.
 *   - Acotar estrictamente el consumo máximo de memoria RAM en sesiones prolongadas
 *     (`maxEntries = 50` por defecto), desalojando automáticamente la entrada menos
 *     recientemente utilizada al alcanzar la capacidad configurada.
 * ============================================================================
 */

export class LRUCache {
  /**
   * Inicializa una instancia acotada de caché LRU.
   *
   * @param {number} [maxEntries=50] - Número máximo de entradas retenidas en memoria
   */
  constructor(maxEntries = 50) {
    const parsedMax = Number(maxEntries)
    this.maxEntries =
      Number.isInteger(parsedMax) && parsedMax > 0 ? parsedMax : 50
    this.store = new Map()
    this.hits = 0
    this.misses = 0
  }

  /**
   * Cantidad actual de elementos almacenados en la caché.
   *
   * @returns {number} Elementos activos
   */
  get size() {
    return this.store.size
  }

  /**
   * Comprueba si una clave existe en la caché sin alterar su prioridad de uso reciente.
   *
   * @param {string} key - Clave a consultar
   * @returns {boolean} `true` si la clave está presente
   */
  has(key) {
    return this.store.has(key)
  }

  /**
   * Inspecciona el valor asociado a `key` sin promover su orden de recencia ni alterar contadores.
   *
   * @param {string} key - Clave a consultar
   * @returns {any|undefined} Valor almacenado o `undefined`
   */
  peek(key) {
    return this.store.get(key)
  }

  /**
   * Recupera el valor asociado a `key` en `O(1)` y promueve la entrada al final
   * del `Map` (marcándola como la más recientemente utilizada).
   *
   * @param {string} key - Clave de búsqueda
   * @returns {any|undefined} Valor cacheado o `undefined` si no existe
   */
  get(key) {
    if (!this.store.has(key)) {
      this.misses += 1
      return undefined
    }

    const value = this.store.get(key)
    // Re-insertar al final para actualizar orden de recencia en O(1)
    this.store.delete(key)
    this.store.set(key, value)
    this.hits += 1
    return value
  }

  /**
   * Almacena o actualiza un par `(key, value)` en `O(1)`.
   * Si se alcanza `maxEntries`, desaloja la entrada menos recientemente utilizada
   * ubicada en la cabeza del iterador del `Map`.
   *
   * @param {string} key - Clave única de la entrada
   * @param {any} value - Payload inmutable a cachear
   * @returns {LRUCache} Instancia actual para encadenamiento fluido
   */
  set(key, value) {
    if (this.store.has(key)) {
      this.store.delete(key)
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey)
      }
    }

    this.store.set(key, value)
    return this
  }

  /**
   * Elimina explícitamente una entrada puntual de la caché.
   *
   * @param {string} key - Clave a descartar
   * @returns {boolean} `true` si existía y fue eliminada
   */
  delete(key) {
    return this.store.delete(key)
  }

  /**
   * Devuelve un arreglo con las claves actualmente almacenadas (de la más antigua a la más reciente).
   *
   * @returns {Array<string>} Claves activas
   */
  keys() {
    return Array.from(this.store.keys())
  }

  /**
   * Invalida todas las entradas cuyas claves comiencen con `prefix`.
   * Resulta esencial al actualizar un Sprint un viernes (`updateActiveSprintCsvMidSprint`)
   * para purgar cálculos previos de ese `sprintId` conservando intactos los demás Sprints.
   *
   * @param {string} prefix - Prefijo de clave a invalidar (ej. `'sprint-14:'`)
   * @returns {number} Cantidad de claves invalidadas
   */
  invalidateByPrefix(prefix) {
    if (!prefix || typeof prefix !== 'string') return 0
    let removedCount = 0

    for (const key of Array.from(this.store.keys())) {
      if (String(key).startsWith(prefix)) {
        this.store.delete(key)
        removedCount += 1
      }
    }

    return removedCount
  }

  /**
   * Vacía por completo la caché y reinicia las métricas de telemetría.
   */
  clear() {
    this.store.clear()
    this.hits = 0
    this.misses = 0
  }

  /**
   * Devuelve estadísticas de eficiencia de la caché para diagnóstico de rendimiento.
   *
   * @returns {{ size: number, maxEntries: number, hits: number, misses: number, hitRatePercent: number }}
   */
  getStats() {
    const totalLookups = this.hits + this.misses
    const hitRatePercent =
      totalLookups > 0
        ? Number(((this.hits / totalLookups) * 100).toFixed(1))
        : 0

    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      hitRatePercent,
    }
  }
}

/**
 * Fábrica funcional conveniente para instanciar `LRUCache(maxEntries = 50)`.
 *
 * @param {number} [maxEntries=50] - Capacidad máxima de entradas
 * @returns {LRUCache} Instancia de caché LRU
 */
export function createLRUCache(maxEntries = 50) {
  return new LRUCache(maxEntries)
}

export default LRUCache
