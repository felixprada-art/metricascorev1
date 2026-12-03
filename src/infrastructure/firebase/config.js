/**
 * ============================================================================
 * Configuración e Inicialización de Firebase (`src/infrastructure/firebase/config.js`)
 * Capa: Infrastructure / Firebase
 * Descripción:
 *   Re-exporta la instancia única e inmutable inicializada en `src/firebase.js`
 *   sin credenciales hardcoded.
 * ============================================================================
 */

import { getApps, getApp } from 'firebase/app'
import { getFirestore, initializeFirestore } from 'firebase/firestore'
import {
  app,
  analytics,
  auth as firebaseAuth,
  authPersistenceReady,
  db as firestoreDb,
  firebaseConfig as canonicalConfig,
  appEnv,
  isProductionEnv,
  isFirebaseConfigured,
  firestoreCollectionPrefix,
  resolveFirestoreCollectionName,
} from '../../firebase.js'

export const firebaseConfig = canonicalConfig
export const firebaseApp = app
export const db = firestoreDb
export const auth = firebaseAuth
export { authPersistenceReady }

/**
 * Resuelve de forma segura la instancia activa de `FirebaseFirestore` o devuelve `null`
 * cuando el entorno actual opera sin credenciales remotas configuradas, evitando pasar
 * `null` o `undefined` a `collection(db, ...)` / `doc(db, ...)`.
 *
 * @returns {import('firebase/firestore').Firestore | null}
 */
export function resolveFirestoreDb() {
  if (firestoreDb && typeof firestoreDb === 'object') {
    return firestoreDb
  }
  try {
    if (getApps().length > 0) {
      const existingApp = getApp()
      try {
        return initializeFirestore(existingApp, {
          ignoreUndefinedProperties: true,
          experimentalAutoDetectLongPolling: true,
        })
      } catch {
        return getFirestore(existingApp)
      }
    }
  } catch {
    return null
  }
  return null
}

export {
  analytics,
  appEnv,
  isProductionEnv,
  isFirebaseConfigured,
  firestoreCollectionPrefix,
  resolveFirestoreCollectionName,
}
