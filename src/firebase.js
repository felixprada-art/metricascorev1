/**
 * ============================================================================
 * Inicialización Canónica de Firebase SDK (`src/firebase.js`)
 * Descripción:
 *   Configuración 100% dinámica por ambiente mediante variables de entorno Vite
 *   (`import.meta.env.VITE_FIREBASE_*` y `VITE_APP_ENV`), sin credenciales
 *   hardcoded en código fuente.
 *
 *   Incluye:
 *   - Detección explícita de ambiente (`development` / `staging` vs `production`).
 *   - Persistencia explícita `browserLocalPersistence` en Firebase Auth.
 * ============================================================================
 */

import { initializeApp, getApps, getApp } from 'firebase/app'
import { getAnalytics } from 'firebase/analytics'
import {
  browserLocalPersistence,
  getAuth,
  setPersistence,
} from 'firebase/auth'
import { getFirestore, initializeFirestore } from 'firebase/firestore'

/**
 * Normaliza una variable de entorno eliminando espacios residuales.
 *
 * @param {unknown} rawValue
 * @returns {string}
 */
function readEnvString(rawValue) {
  return String(rawValue ?? '').trim()
}

/**
 * Detecta si un valor proviene de una plantilla sin configurar (`REPLACE_WITH_*`, `tu_*`, etc.).
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isPlaceholderEnvValue(value) {
  if (!value) return true
  const normalized = value.trim()
  if (!normalized) return true
  return (
    /^replace_with_/i.test(normalized) ||
    /^tu_[a-z0-9_]+/i.test(normalized) ||
    /^your_[a-z0-9_]+/i.test(normalized) ||
    /^<[^>]+>$/.test(normalized)
  )
}

const hasViteEnv = typeof import.meta !== 'undefined' && Boolean(import.meta.env)

/**
 * Ambiente activo de la aplicación (`development`, `staging` o `production`).
 */
export const appEnv =
  readEnvString(hasViteEnv ? import.meta.env.VITE_APP_ENV : '') ||
  readEnvString(hasViteEnv ? import.meta.env.MODE : '') ||
  'development'

/**
 * Bandera booleana estricta: `true` únicamente cuando `VITE_APP_ENV === 'production'`.
 */
export const isProductionEnv = appEnv === 'production'

/**
 * Normaliza el prefijo de colecciones operativas de Firestore (`dev_` en desarrollo, `""` en producción).
 *
 * @param {unknown} rawValue
 * @returns {string}
 */
function sanitizeCollectionPrefix(rawValue) {
  const cleaned = readEnvString(rawValue).replace(/^['"]+|['"]+$/g, '').trim()
  if (!cleaned || isPlaceholderEnvValue(cleaned)) return ''
  return cleaned.replace(/[^a-zA-Z0-9_-]/g, '')
}

const rawFirestorePrefix = hasViteEnv
  ? import.meta.env.VITE_FIRESTORE_COLLECTION_PREFIX
  : typeof process !== 'undefined' && process?.env
    ? process.env.VITE_FIRESTORE_COLLECTION_PREFIX
    : undefined

/**
 * Prefijo activo para aislar colecciones operativas en Firestore según el entorno.
 * En `production` se fuerza siempre a `""` para proteger los datos reales.
 */
export const firestoreCollectionPrefix = isProductionEnv
  ? ''
  : rawFirestorePrefix !== undefined
    ? sanitizeCollectionPrefix(rawFirestorePrefix)
    : hasViteEnv
      ? 'dev_'
      : ''

const UNPREFIXED_IDENTITY_COLLECTIONS = Object.freeze(
  new Set(['epic_users_registry', 'registered_users', 'auth_users'])
)

/**
 * Resuelve el nombre efectivo de una colección de Firestore aplicando el prefijo de entorno
 * únicamente a colecciones operativas y preservando intacto el padrón de acceso (`epic_users_registry`).
 *
 * @param {string} baseCollectionName
 * @returns {string}
 */
export function resolveFirestoreCollectionName(baseCollectionName) {
  const cleanName = readEnvString(baseCollectionName)
  if (!cleanName) return ''
  if (UNPREFIXED_IDENTITY_COLLECTIONS.has(cleanName)) {
    return cleanName
  }
  if (!firestoreCollectionPrefix || cleanName.startsWith(firestoreCollectionPrefix)) {
    return cleanName
  }
  return `${firestoreCollectionPrefix}${cleanName}`
}

/**
 * Configuración del cliente Firebase leída exclusivamente desde `import.meta.env`.
 */
export const firebaseConfig = Object.freeze({
  apiKey: readEnvString(hasViteEnv ? import.meta.env.VITE_FIREBASE_API_KEY : ''),
  authDomain: readEnvString(
    hasViteEnv ? import.meta.env.VITE_FIREBASE_AUTH_DOMAIN : ''
  ),
  projectId: readEnvString(
    hasViteEnv ? import.meta.env.VITE_FIREBASE_PROJECT_ID : ''
  ),
  storageBucket: readEnvString(
    hasViteEnv ? import.meta.env.VITE_FIREBASE_STORAGE_BUCKET : ''
  ),
  messagingSenderId: readEnvString(
    hasViteEnv ? import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID : ''
  ),
  appId: readEnvString(hasViteEnv ? import.meta.env.VITE_FIREBASE_APP_ID : ''),
  measurementId: readEnvString(
    hasViteEnv ? import.meta.env.VITE_FIREBASE_MEASUREMENT_ID : ''
  ),
})

const isLocalhost =
  typeof window !== 'undefined' &&
  ['localhost', '127.0.0.1'].includes(window.location.hostname)

/**
 * Indica si las credenciales mínimas de Firebase están configuradas con valores reales.
 * Se fuerza a false en localhost (127.0.0.1) para garantizar que en desarrollo local
 * se use exclusivamente localStorage y jamás se interactúe con Firebase.
 */
export const isFirebaseConfigured = Boolean(
  !isLocalhost &&
  !isPlaceholderEnvValue(firebaseConfig.apiKey) &&
  !isPlaceholderEnvValue(firebaseConfig.authDomain) &&
  !isPlaceholderEnvValue(firebaseConfig.projectId) &&
  !isPlaceholderEnvValue(firebaseConfig.appId)
)

const app = isFirebaseConfigured
  ? getApps().length > 0
    ? getApp()
    : initializeApp(firebaseConfig)
  : null

let analytics = null
if (
  app &&
  typeof window !== 'undefined' &&
  !isPlaceholderEnvValue(firebaseConfig.measurementId)
) {
  try {
    analytics = getAnalytics(app)
  } catch {
    analytics = null
  }
}

const auth = app ? getAuth(app) : null
const authPersistenceReady =
  auth && typeof window !== 'undefined'
    ? setPersistence(auth, browserLocalPersistence).catch((err) => {
        console.warn('[Firebase Auth] No se pudo fijar browserLocalPersistence:', err)
      })
    : Promise.resolve()

let db = null
if (app) {
  try {
    db = initializeFirestore(app, {
      ignoreUndefinedProperties: true,
      experimentalAutoDetectLongPolling: true,
    })
  } catch {
    db = getFirestore(app)
  }
}

export { app, analytics, auth, authPersistenceReady, db }
export default app
