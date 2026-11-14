/**
 * ============================================================================
 * Servicio de Infraestructura: cacheVersion.js
 * Capa: Infrastructure / Storage
 * Descripción:
 *   Invalidación automática de cachés DERIVADAS (métricas calculadas, órdenes
 *   guardados, filtros residuales) cuando cambia una regla de código.
 *
 *   Regla de oro: lo derivado SIEMPRE se recalcula; lo crudo SIEMPRE se conserva.
 *     - SE CONSERVAN: portafolios, sprints, usuarios, recetas y las tareas crudas
 *       de cada sprint (`epic_v1_sprint_utf16:*`), sesión de usuario, tema, etc.
 *     - SE PURGAN: métricas pre-calculadas (`epic_v1_metrics_utf16:*`) y claves
 *       viejas de orden/filtros de tarjetas de desarrolladores.
 *
 *   Para forzar un flush en todos los navegadores tras cambiar heurísticas de
 *   bugs, ordenamiento o cálculos, basta con incrementar `CACHE_VERSION`.
 * ============================================================================
 */

/**
 * Versión de las cachés derivadas. INCREMENTAR al modificar reglas de clasificación,
 * KPIs, ordenamiento de desarrolladores o cualquier cálculo derivado.
 */
export const CACHE_VERSION = '2026-11-14.11'

/**
 * Clave en `localStorage` con la última versión de caché aplicada en este navegador.
 */
export const CACHE_VERSION_STORAGE_KEY = 'epic_v1_derived_cache_version'

/**
 * Prefijos de claves DERIVADAS que se purgan al cambiar `CACHE_VERSION`.
 * (Nunca incluir aquí datos crudos de sprints, portafolios, usuarios ni sesión.)
 */
export const DERIVED_CACHE_KEY_PREFIXES = Object.freeze([
  'epic_v1_metrics_utf16:', // KPIs/gráficas pre-calculadas por sprint
  'epic_workload_cards_order_v', // orden guardado de tarjetas (v1 global, v2 por sprint)
  'epic_dev_order', // órdenes de desarrolladores heredados
  'epic_sprint_filters', // filtros residuales de sprint
  'epic_derived_', // cualquier derivado futuro
])

/**
 * Elimina de un `Storage` todas las claves derivadas.
 *
 * @param {Storage|undefined} storage - `localStorage` o `sessionStorage`
 * @returns {number} Claves eliminadas
 */
function flushDerivedKeys(storage) {
  if (!storage) return 0
  const keysToRemove = []
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (key && DERIVED_CACHE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      keysToRemove.push(key)
    }
  }
  keysToRemove.forEach((key) => storage.removeItem(key))
  return keysToRemove.length
}

/**
 * Limpia inmediatamente todas las cachés derivadas en `localStorage` y `sessionStorage`
 * sin tocar jamás portafolios, sprints, usuarios ni CSVs crudos.
 *
 * @returns {number} Total de claves derivadas eliminadas
 */
export function flushDerivedCachesNow() {
  try {
    let removed = 0
    if (typeof localStorage !== 'undefined') {
      removed += flushDerivedKeys(localStorage)
      localStorage.setItem(CACHE_VERSION_STORAGE_KEY, CACHE_VERSION)
    }
    if (typeof sessionStorage !== 'undefined') {
      removed += flushDerivedKeys(sessionStorage)
    }
    return removed
  } catch {
    return 0
  }
}

/**
 * Compara la versión de caché guardada contra `CACHE_VERSION` y, si difiere (o no
 * existe), purga las claves derivadas en `localStorage` y `sessionStorage`.
 * Debe invocarse al arrancar la app, antes de crear Pinia.
 *
 * @returns {{ flushed: boolean, removed: number, previousVersion: string|null, currentVersion: string }}
 */
export function flushStaleDerivedCachesOnBoot() {
  const result = {
    flushed: false,
    removed: 0,
    previousVersion: null,
    currentVersion: CACHE_VERSION,
  }

  try {
    if (typeof localStorage === 'undefined') return result

    result.previousVersion = localStorage.getItem(CACHE_VERSION_STORAGE_KEY)
    if (result.previousVersion === CACHE_VERSION) return result

    result.removed =
      flushDerivedKeys(localStorage) +
      (typeof sessionStorage !== 'undefined' ? flushDerivedKeys(sessionStorage) : 0)
    result.flushed = true

    localStorage.setItem(CACHE_VERSION_STORAGE_KEY, CACHE_VERSION)
  } catch {
    // Tolerar navegadores con almacenamiento bloqueado
  }

  return result
}
