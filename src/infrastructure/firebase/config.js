/**
 * ============================================================================
 * Configuración e Inicialización de Firebase (`src/infrastructure/firebase/config.js`)
 * Capa: Infrastructure / Firebase
 * Descripción:
 *   Re-exporta la instancia única e inmutable inicializada en `src/firebase.js`
 *   sin credenciales hardcoded ni proveedores duplicados.
 * ============================================================================
 */

import {
  app,
  analytics,
  auth as firebaseAuth,
  db as firestoreDb,
  firebaseConfig as canonicalConfig,
  googleAuthProvider,
  appEnv,
  isProductionEnv,
  isFirebaseConfigured,
} from '../../firebase.js'

export const firebaseConfig = canonicalConfig
export const firebaseApp = app
export const db = firestoreDb
export const auth = firebaseAuth

export {
  analytics,
  googleAuthProvider,
  appEnv,
  isProductionEnv,
  isFirebaseConfigured,
}
