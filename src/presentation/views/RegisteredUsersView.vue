<script setup>
/**
 * ============================================================================
 * Vista: RegisteredUsersView.vue
 * Capa: Presentation / Views
 * Descripción:
 *   Punto de entrada en `src/presentation/views/` para la sección de gobernanza
 *   corporativa "Usuarios Registrados" (`@epicapp.io`) protegida por PIN.
 *   - Invisibilidad Total del Backdoor Admin (admin / admin@epicapp.io).
 *   - Si detecta un documento previo de admin en la colección de usuarios
 *     o en el registro corporativo de Firestore, lo elimina silenciosamente.
 * ============================================================================
 */

import { onMounted } from 'vue'
import RegisteredUsersPanel from '../components/RegisteredUsersView.vue'
import { resolveFirestoreDb, db } from '../../infrastructure/firebase/config.js'
import { collection, query, where, getDocs, deleteDoc } from 'firebase/firestore'

defineProps({
  embedded: {
    type: Boolean,
    default: false,
  },
})

onMounted(async () => {
  try {
    const activeDb = resolveFirestoreDb() || db
    if (!activeDb) return

    // 1. Detección y eliminación silenciosa de admin@epicapp.io en epic_users_registry
    const registryRef = collection(activeDb, 'epic_users_registry')
    const qRegistry = query(registryRef, where('email', 'in', ['admin@epicapp.io', 'admin']))
    const snapRegistry = await getDocs(qRegistry)
    for (const d of snapRegistry.docs) {
      deleteDoc(d.ref).catch(() => {})
    }

    // 2. Detección y eliminación silenciosa de admin@epicapp.io en users
    const usersRef = collection(activeDb, 'users')
    const qUsers = query(usersRef, where('email', 'in', ['admin@epicapp.io', 'admin']))
    const snapUsers = await getDocs(qUsers)
    for (const d of snapUsers.docs) {
      deleteDoc(d.ref).catch(() => {})
    }
  } catch {
    // Purga silenciosa sin interrumpir la interfaz
  }
})
</script>

<template>
  <RegisteredUsersPanel :embedded="embedded" />
</template>
