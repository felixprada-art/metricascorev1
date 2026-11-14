/**
 * ============================================================================
 * Configuración e Inicialización de Firebase
 * Capa: Infrastructure / Firebase
 * Descripción:
 *   Conecta la infraestructura al SDK canónico oficial de Firebase (`src/firebase.js`).
 *   Exporta la instancia activa de la aplicación (`firebaseApp`), Cloud Firestore (`db`),
 *   Firebase Auth (`auth`) y la bandera de disponibilidad del entorno.
 * ============================================================================
 */

import { app, auth as firebaseAuth, db as firestoreDb, firebaseConfig as canonicalConfig } from '../../firebase.js'

export const firebaseConfig = {
  apiKey: canonicalConfig.apiKey || import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyDpIobSilYVvlVYvZ4bG9yyIlY_xpCjy8M',
  authDomain: canonicalConfig.authDomain || import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'metricasv2.firebaseapp.com',
  projectId: canonicalConfig.projectId || import.meta.env.VITE_FIREBASE_PROJECT_ID || 'metricasv2',
  storageBucket: canonicalConfig.storageBucket || import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'metricasv2.firebasestorage.app',
  messagingSenderId: canonicalConfig.messagingSenderId || import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '307909653801',
  appId: canonicalConfig.appId || import.meta.env.VITE_FIREBASE_APP_ID || '1:307909653801:web:4b436ca5db3bfd9f217338',
  measurementId: canonicalConfig.measurementId || import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-Z54L4JZ2CP'
}

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
  firebaseConfig.projectId &&
  String(firebaseConfig.apiKey).trim() !== '' &&
  String(firebaseConfig.projectId).trim() !== ''
)

export const firebaseApp = app
export const db = firestoreDb
export const auth = firebaseAuth
