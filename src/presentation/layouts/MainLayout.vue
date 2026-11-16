<script setup>
/**
 * ============================================================================
 * Layout Principal: MainLayout.vue
 * Capa: Presentation / Layouts
 * Descripción:
 *   Contenedor raíz único para Portafolios, Áreas, Sprints, Métricas, Usuarios y
 *   Usuarios Registrados. Garantiza que el fondo base (`#070A0F`), la barra móvil,
 *   el Sidebar y el área de contenido sean idénticos en todas las rutas, evitando
 *   el salto a "azul pizarra" al navegar entre Portafolios → Usuarios / Áreas / Sprints.
 *
 *   Paleta: `#070A0F` (base) · `#0B0F17` (superficies) · bordes `rgba(255,255,255,0.07)`
 *   · acentos lima `#BEF264` y cian `#22D3EE` (cero tonos morados).
 * ============================================================================
 */
import { RouterLink } from 'vue-router'
import { Menu } from 'lucide-vue-next'
import epicLogo from '@/assets/epic-logo.png'
import Sidebar from '../components/Sidebar.vue'
import { useActiveChartTheme } from '../composables/useActiveChartTheme.js'

// El acento secundario (`--epic-accent`) obedece al tema activo de las gráficas
useActiveChartTheme()

defineProps({
  activeMenu: { type: String, default: 'dashboard' },
  areasCount: { type: Number, default: 0 },
  logoTo: { type: String, default: '/dashboard' },
  bare: { type: Boolean, default: false },
  mainClass: { type: [String, Array, Object], default: '' }
})

const emit = defineEmits(['select:menu'])

// Estado del menú móvil: funciona controlado (`v-model:mobile-open`) o autónomo.
const isMobileOpen = defineModel('mobileOpen', { type: Boolean, default: false, local: true })
</script>

<template>
  <!-- Modo incrustado: solo contenido + overlays, sin Sidebar ni fondo propio -->
  <div v-if="bare" class="w-full font-sans text-slate-100">
    <slot />
    <slot name="overlays" />
  </div>

  <div
    v-else
    class="main-layout-root relative flex min-h-screen w-full flex-col md:flex-row bg-[#070A0F] text-slate-100 overflow-x-hidden font-sans"
  >
    <!-- Overlay móvil del Sidebar -->
    <div
      v-if="isMobileOpen"
      class="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs md:hidden"
      @click="isMobileOpen = false"
    />

    <!-- Barra superior móvil (< 768px) -->
    <header
      class="mobile-top-bar sticky top-0 z-30 flex h-14 w-full items-center justify-between border-b border-white/[0.07] bg-[#0B0F17]/95 px-4 backdrop-blur-md md:hidden"
    >
      <button
        type="button"
        title="Abrir menú"
        class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
        @click="isMobileOpen = true"
      >
        <Menu class="h-5 w-5" />
      </button>

      <RouterLink :to="logoTo" class="flex items-center justify-center">
        <img
          :src="epicLogo"
          alt="EPIC ewallet"
          class="h-6 w-auto object-contain select-none"
          draggable="false"
        />
      </RouterLink>

      <slot name="mobile-action">
        <div class="h-10 w-10 shrink-0" aria-hidden="true" />
      </slot>
    </header>

    <Sidebar
      :active-menu="activeMenu"
      :areas-count="areasCount"
      :is-mobile-open="isMobileOpen"
      @update:is-mobile-open="isMobileOpen = $event"
      @select:menu="emit('select:menu', $event)"
    />

    <main
      class="main-layout-content relative z-10 flex min-w-0 w-full max-w-[1440px] flex-1 flex-col mx-auto overflow-x-hidden box-border px-4 py-5 sm:px-6 lg:px-8"
      :class="mainClass"
    >
      <slot />
    </main>

    <!-- Modales y overlays hermanos del contenido (fuera de <main>) -->
    <slot name="overlays" />
  </div>
</template>
