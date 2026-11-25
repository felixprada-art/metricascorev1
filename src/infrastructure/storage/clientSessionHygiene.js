/**
 * ============================================================================
 * Servicio de Infraestructura: clientSessionHygiene.js
 * Capa: Infrastructure / Storage & Environment Hygiene
 * Descripción:
 *   Garantiza higiene estricta de sesión y separación de ambientes (`development` /
 *   `staging` vs `production`):
 *     1. En el arranque (`enforceEnvironmentHygieneOnBoot`): si cambia `VITE_APP_ENV`,
 *        el `projectId` de Firebase, el origen HTTP o `PROD_RELEASE_EPOCH`, purga
 *        cachés heredadas para impedir contaminación entre ambientes.
 *     2. En cierre de sesión ordinario (`purgeAuthSessionResidualsOnLogout`):
 *        limpia únicamente tokens/estados residuales de sesión y OAuth en
 *        `sessionStorage` y `localStorage`, preservando configuraciones globales
 *        y sprints válidos almacenados.
 *     3. En invalidación forzada (`purgeClientSessionAndTransactionalCache`):
 *        ejecuta barrido completo cuando una cuenta es bloqueada o revocada.
 * ============================================================================
 */

/**
 * Clave en `localStorage` donde se registra la huella del entorno activo.
 */
export const ENV_FINGERPRINT_STORAGE_KEY = 'epic_v1_env_fingerprint'

/**
 * Época de lanzamiento productivo inicial. Incrementar este identificador fuerza
 * una limpieza automática de cachés heredadas en todos los clientes al actualizar.
 */
export const PROD_RELEASE_EPOCH =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_APP_RELEASE_EPOCH) ||
  'epic-prod-release-v1'

/**
 * Clave de `sessionStorage` empleada por `useAuthStore` para la sesión activa.
 */
export const ACTIVE_CORPORATE_SESSION_KEY = 'epic_v1_active_corporate_session'

/**
 * Prefijos completos de almacenamiento de EPIC y Firebase (usados solo al cambiar de ambiente
 * o invalidar forzosamente una cuenta bloqueada/revocada).
 */
const EPIC_STORAGE_PREFIXES = Object.freeze([
  'epic_',
  'firebase:authUser:',
  'firebase:host:',
  'firebase:pendingRedirect:',
  'firebase:redirectUser:',
  'firebase:persistence:',
])

/**
 * Prefijos exclusivos de tokens/sesión de Firebase Auth y OAuth que deben limpiarse
 * en un `logout` limpio sin corromper configuraciones globales ni sprints válidos.
 */
const AUTH_RESIDUAL_STORAGE_PREFIXES = Object.freeze([
  'firebase:authUser:',
  'firebase:pendingRedirect:',
  'firebase:redirectUser:',
  'firebase:persistence:',
  'firebase:previous_websocket_failure',
  'epic_auth_',
  'oauth_',
])

/**
 * Claves de preferencias puramente visuales de interfaz que se preservan.
 */
const UI_PREFERENCE_KEYS = new Set(['epic_sidebar_collapsed_v1'])

/**
 * Construye la huella determinista del entorno activo combinando `VITE_APP_ENV`
 * (con fallback a `import.meta.env.MODE`), `projectId` de Firebase, origen HTTP y época.
 *
 * @returns {string} Huella única del entorno actual
 */
export function computeEnvironmentFingerprint() {
  const envObj = (typeof import.meta !== 'undefined' && import.meta.env) || {}
  const mode = String(
    envObj.VITE_APP_ENV || envObj.MODE || 'production'
  ).trim()
  const projectId = String(
    envObj.VITE_FIREBASE_PROJECT_ID || 'metricas-default'
  ).trim()
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'non-browser'

  return `${mode}::${projectId}::${origin}::${PROD_RELEASE_EPOCH}`
}

/**
 * Elimina de un objeto `Storage` entradas que coincidan con una lista de prefijos.
 *
 * @param {Storage|undefined} storage
 * @param {ReadonlyArray<string>} prefixes
 * @param {Object} [options={}]
 * @returns {number}
 */
function sweepPrefixesFromStorage(
  storage,
  prefixes,
  { keepUiPreferences = false, keepEnvFingerprint = false } = {}
) {
  if (!storage) return 0

  const keysToRemove = []
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (!key) continue

    if (keepEnvFingerprint && key === ENV_FINGERPRINT_STORAGE_KEY) continue
    if (keepUiPreferences && UI_PREFERENCE_KEYS.has(key)) continue

    const matchesPrefix = prefixes.some((prefix) => key.startsWith(prefix))
    if (matchesPrefix) {
      keysToRemove.push(key)
    }
  }

  for (const key of keysToRemove) {
    storage.removeItem(key)
  }

  return keysToRemove.length
}

/**
 * Verifica al arrancar la SPA (antes de montar Pinia y Vue Router) si el entorno,
 * `projectId`, origen o versión productiva cambió respecto a la última sesión.
 *
 * @returns {{ purged: boolean, previousFingerprint: string|null, currentFingerprint: string }}
 */
export function enforceEnvironmentHygieneOnBoot() {
  const currentFingerprint = computeEnvironmentFingerprint()

  try {
    if (typeof localStorage === 'undefined') {
      return {
        purged: false,
        previousFingerprint: null,
        currentFingerprint,
      }
    }

    const previousFingerprint = localStorage.getItem(ENV_FINGERPRINT_STORAGE_KEY)

    if (previousFingerprint === currentFingerprint) {
      return {
        purged: false,
        previousFingerprint,
        currentFingerprint,
      }
    }

    sweepPrefixesFromStorage(localStorage, EPIC_STORAGE_PREFIXES, {
      keepUiPreferences: false,
      keepEnvFingerprint: false,
    })

    if (typeof sessionStorage !== 'undefined') {
      sweepPrefixesFromStorage(sessionStorage, EPIC_STORAGE_PREFIXES, {
        keepUiPreferences: false,
        keepEnvFingerprint: false,
      })
      sessionStorage.removeItem(ACTIVE_CORPORATE_SESSION_KEY)
    }

    localStorage.setItem(ENV_FINGERPRINT_STORAGE_KEY, currentFingerprint)

    return {
      purged: true,
      previousFingerprint,
      currentFingerprint,
    }
  } catch {
    return {
      purged: false,
      previousFingerprint: null,
      currentFingerprint,
    }
  }
}

/**
 * Limpieza quirúrgica para cierre de sesión (`logout`):
 *   - Elimina `ACTIVE_CORPORATE_SESSION_KEY` y cualquier token residual de Firebase Auth /
 *     OAuth en `sessionStorage` y `localStorage`.
 *   - NO corrompe configuraciones globales (`epic_portfolio_*`, `epic_engineering_areas_*`,
 *     `epic_sidebar_collapsed_v1`, `epic_v1_env_fingerprint`) ni borra sprints válidos.
 */
export function purgeAuthSessionResidualsOnLogout() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(ACTIVE_CORPORATE_SESSION_KEY)
      sweepPrefixesFromStorage(sessionStorage, AUTH_RESIDUAL_STORAGE_PREFIXES, {
        keepUiPreferences: true,
        keepEnvFingerprint: true,
      })
    }

    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(ACTIVE_CORPORATE_SESSION_KEY)
      sweepPrefixesFromStorage(localStorage, AUTH_RESIDUAL_STORAGE_PREFIXES, {
        keepUiPreferences: true,
        keepEnvFingerprint: true,
      })
    }
  } catch {
    // Tolerar navegadores con almacenamiento restringido
  }
}

/**
 * Purga completa de sesión y cachés transaccionales durante una invalidación forzada
 * (cuenta bloqueada o revocada administrativamente).
 *
 * @param {Object} [options={}]
 * @param {boolean} [options.keepUiPreferences=true]
 */
export function purgeClientSessionAndTransactionalCache({
  keepUiPreferences = true,
} = {}) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(ACTIVE_CORPORATE_SESSION_KEY)
      sweepPrefixesFromStorage(sessionStorage, EPIC_STORAGE_PREFIXES, {
        keepUiPreferences: false,
        keepEnvFingerprint: false,
      })
    }

    if (typeof localStorage !== 'undefined') {
      sweepPrefixesFromStorage(localStorage, EPIC_STORAGE_PREFIXES, {
        keepUiPreferences,
        keepEnvFingerprint: true,
      })
    }
  } catch {
    // Tolerar navegadores con almacenamiento bloqueado
  }
}
