<script setup>
/**
 * ============================================================================
 * Vista: RegisteredUsersView.vue
 * Capa: Presentation / Views
 * Descripción:
 *   Punto de entrada en `src/presentation/views/` para la sección de gobernanza
 *   corporativa "Usuarios Registrados" (`@epicapp.io`) protegida por PIN,
 *   delegando al componente unificado `RegisteredUsersView` para mantener paridad
 *   1:1 tanto en rutas independientes (`/registered-users`) como en vistas incrustadas.
 * ============================================================================
 */

import RegisteredUsersPanel from '../components/RegisteredUsersView.vue'

defineProps({
  embedded: {
    type: Boolean,
    default: false,
  },
})
</script>

<template>
  <RegisteredUsersPanel :embedded="embedded" />
</template>
