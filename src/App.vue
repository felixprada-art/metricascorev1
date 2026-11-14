<script setup>
/**
 * ============================================================================
 * Componente Raíz: App.vue
 * Descripción:
 *   Punto de montaje limpio para las vistas gestionadas por Vue Router, junto
 *   con el indicador de seguridad de entorno (`EnvironmentSafetyBadge`), el cual
 *   solo se renderiza cuando `VITE_APP_ENV !== 'production'`.
 * ============================================================================
 */

import { RouterView } from 'vue-router'
import EnvironmentSafetyBadge from './presentation/components/EnvironmentSafetyBadge.vue'
</script>

<template>
  <EnvironmentSafetyBadge />
  <RouterView />
</template>
