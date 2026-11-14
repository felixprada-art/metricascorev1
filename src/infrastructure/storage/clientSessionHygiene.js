/**
 * ============================================================================
 * Servicio de Infraestructura: clientSessionHygiene.js
 * Capa: Infrastructure / Storage & Environment Hygiene
 * Descripción:
 *   Garantiza que ningún navegador herede sesiones de desarrollo, tokens
 *   caducados ni datos transaccionales residuales (`localStorage` /
 *   `sessionStorage`) cuando:
 *     1. Cambia el entorno de ejecución (`development` <-> `production`), el
 *        origen (`localhost` <-> Firebase Hosting), el `projectId` de Firebase
 *        o la época de despliegue (`PROD_RELEASE_EPOCH`).
 *     2. Ocurre un cierre de sesión manual o un cierre de sesión forzado
 *        (cuenta bloqueada, eliminada de `epic_users_registry` o sesión inválida).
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
  import.meta.env.VITE_APP_RELEASE_EPOCH || 'epic-prod-release-v1'

/**
 * Clave de `sessionStorage` empleada por `useAuthStore` para la sesión activa.
 */
export const ACTIVE_CORPORATE_SESSION_KEY = 'epic_v1_active_corporate_session'

/**
 * Prefijos de claves de la aplicación y de Firebase Auth en almacenamiento web.
 */
const EPIC_STORAGE_PREFIXES = Object.freeze([
  'epic_',
  'firebase:authUser:',
  'firebase:host:',
])

/**
 * Claves de preferencias puramente visuales de interfaz que pueden preservarse
 * durante un cierre de sesión ordinario (ej. ancho colapsado del sidebar), pero
 * que SÍ se purgan ante un cambio completo de entorno.
 */
const UI_PREFERENCE_KEYS = new Set(['epic_sidebar_collapsed_v1'])

/**
 * Construye la huella determinista del entorno activo combinando modo de Vite,
 * proyecto de Firebase, origen HTTP y época de release.
 *
 * @returns {string} Huella única del entorno actual
 */
export function computeEnvironmentFingerprint() {
  const mode = String(import.meta.env.MODE || 'production').trim()
  const projectId = String(
    import.meta.env.VITE_FIREBASE_PROJECT_ID || 'metricas-default'
  ).trim()
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'non-browser'

  return `${mode}::${projectId}::${origin}::${PROD_RELEASE_EPOCH}`
}

/**
 * Elimina de un objeto `Storage` (`localStorage` o `sessionStorage`) todas las
 * entradas pertenecientes a EPIC o credenciales locales de Firebase.
 *
 * @param {Storage|undefined} storage - Almacenamiento objetivo
 * @param {Object} [options={}] - Opciones de filtrado
 * @param {boolean} [options.keepUiPreferences=false] - Conservar colapso del sidebar
 * @param {boolean} [options.keepEnvFingerprint=false] - Conservar huella de entorno
 * @returns {number} Cantidad de claves eliminadas
 */
function sweepEpicKeysFromStorage(
  storage,
  { keepUiPreferences = false, keepEnvFingerprint = false } = {}
) {
  if (!storage) return 0

  const keysToRemove = []
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (!key) continue

    if (keepEnvFingerprint && key === ENV_FINGERPRINT_STORAGE_KEY) continue
    if (keepUiPreferences && UI_PREFERENCE_KEYS.has(key)) continue

    const matchesPrefix = EPIC_STORAGE_PREFIXES.some((prefix) =>
      key.startsWith(prefix)
    )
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
 * origen o versión productiva cambió respecto a la última sesión del navegador.
 * Si detecta discrepancia (p. ej. paso de desarrollo a producción), purga
 * `localStorage` y `sessionStorage` para evitar heredar sesiones o cachés fake.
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

    // Cambio de entorno detectado (o primer arranque productivo limpio):
    // barrer absolutamente todas las claves locales y de sesión de desarrollo.
    sweepEpicKeysFromStorage(localStorage, {
      keepUiPreferences: false,
      keepEnvFingerprint: false,
    })

    if (typeof sessionStorage !== 'undefined') {
      sweepEpicKeysFromStorage(sessionStorage, {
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
 * Purga de forma inmediata la sesión corporativa activa y todas las cachés
 * transaccionales en `sessionStorage` y `localStorage` durante un cierre de
 * sesión manual o forzado.
 *
 * @param {Object} [options={}] - Configuración de limpieza
 * @param {boolean} [options.keepUiPreferences=true] - Conservar estado visual del sidebar
 */
export function purgeClientSessionAndTransactionalCache({
  keepUiPreferences = true,
} = {}) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(ACTIVE_CORPORATE_SESSION_KEY)
      sweepEpicKeysFromStorage(sessionStorage, {
        keepUiPreferences: false,
        keepEnvFingerprint: false,
      })
    }

    if (typeof localStorage !== 'undefined') {
      sweepEpicKeysFromStorage(localStorage, {
        keepUiPreferences,
        keepEnvFingerprint: true,
      })
    }
  } catch {
    // Tolerar navegadores con almacenamiento bloqueado
  }
}

