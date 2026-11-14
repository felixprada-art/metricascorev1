/**
 * ============================================================================
 * Repositorio de Métricas: metricRepository.js
 * Capa: Infrastructure / Repositories
 * Descripción:
 *   Persistencia estricta y exclusiva en Cloud Firestore sin datos en memoria
 *   ni respaldos quemados. Si la colección está vacía, retorna `[]`.
 * ============================================================================
 */

import {
  collection,
  getDocs,
  addDoc,
  writeBatch,
  doc,
  query,
  orderBy
} from 'firebase/firestore'
import { db } from '../firebase/config.js'

const COLLECTION_NAME = 'metrics'

export const metricRepository = {
  async getAll() {
    const q = query(collection(db, COLLECTION_NAME), orderBy('recordedAt', 'desc'))
    const snapshot = await getDocs(q)
    if (snapshot.empty) return []

    return snapshot.docs.map((item) => ({
      id: item.id,
      ...item.data()
    }))
  },

  async save(metric) {
    const { id: _ignoredId, ...payload } = metric
    const docRef = await addDoc(collection(db, COLLECTION_NAME), payload)
    return { ...metric, id: docRef.id }
  },

  async saveBatch(metrics = []) {
    if (metrics.length === 0) return []

    const batch = writeBatch(db)
    const colRef = collection(db, COLLECTION_NAME)

    metrics.forEach((metric) => {
      const { id: _ignoredId, ...payload } = metric
      const newDocRef = doc(colRef)
      batch.set(newDocRef, payload)
    })

    await batch.commit()
    return metrics
  }
}
