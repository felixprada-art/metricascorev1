<script setup>
/**
 * ============================================================================
 * Componente Raíz: App.vue
 * Descripción:
 *   Punto de montaje limpio para las vistas gestionadas por Vue Router. Fija el
 *   fondo base ejecutivo `#070A0F` para que no exista ningún destello de otro tono
 *   (azul pizarra) durante la navegación entre Portafolios, Áreas, Sprints y Usuarios.
 * ============================================================================
 */

import { RouterView } from 'vue-router'
</script>

<template>
  <div class="app-root min-h-screen w-full bg-[#070A0F] text-slate-100">
    <RouterView />
  </div>
</template>
