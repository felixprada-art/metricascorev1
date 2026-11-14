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
 *   - Proveedor OAuth único y determinista `GoogleAuthProvider` con
 *     `prompt: 'select_account'` para evitar sesiones pegadas.
 * ============================================================================
 */

import { initializeApp, getApps, getApp } from 'firebase/app'
import { getAnalytics } from 'firebase/analytics'
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  getAuth,
  setPersistence,
} from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'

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

/**
 * Indica si las credenciales mínimas de Firebase están configuradas con valores reales.
 */
export const isFirebaseConfigured = Boolean(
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
if (auth && typeof window !== 'undefined') {
  setPersistence(auth, browserLocalPersistence).catch((err) => {
    console.warn('[Firebase Auth] No se pudo fijar browserLocalPersistence:', err)
  })
}

/**
 * Proveedor único de Google OAuth configurado con `prompt: 'select_account'`
 * para impedir sesiones pegadas y sugerir el dominio corporativo `epicapp.io`.
 */
export const googleAuthProvider = new GoogleAuthProvider()
googleAuthProvider.addScope('email')
googleAuthProvider.addScope('profile')
googleAuthProvider.setCustomParameters({
  prompt: 'select_account',
  hd: 'epicapp.io',
})

const db = app ? getFirestore(app) : null

export { app, analytics, auth, db }
export default app
