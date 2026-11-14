<script setup>
/**
 * ============================================================================
 * Componente Raíz: App.vue
 * Descripción:
 *   Punto de montaje limpio para las vistas gestionadas por Vue Router.
 *   Cada vista principal (CorporateAuthView, DashboardView) controla su propio
 *   layout a pantalla completa manteniendo una transición fluida y minimalista.
 * ============================================================================
 */

import { RouterView } from 'vue-router'
</script>

<template>
  <RouterView />
</template>
