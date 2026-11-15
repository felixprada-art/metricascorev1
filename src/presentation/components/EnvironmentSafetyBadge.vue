<script setup>
/**
 * ============================================================================
 * Componente: EnvironmentSafetyBadge.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Indicador visual discreto en la barra superior que se muestra ÚNICAMENTE
 *   cuando `VITE_APP_ENV !== 'production'` (ej. `ENTORNO: DEV / STAGING`),
 *   previniendo la carga accidental de datos de prueba en producción.
 * ============================================================================
 */

import { computed } from 'vue'
import { appEnv, firebaseConfig, isFirebaseConfigured, isProductionEnv } from '../../infrastructure/firebase/config.js'

const shouldRenderBadge = computed(() => !isProductionEnv)

const envLabel = computed(() => {
  const normalized = String(appEnv || 'development').trim().toUpperCase()
  if (normalized === 'DEVELOPMENT' || normalized === 'DEV') {
    return 'ENTORNO: DEV / STAGING'
  }
  return `ENTORNO: ${normalized}`
})

const projectLabel = computed(() => {
  if (!isFirebaseConfigured) return 'LOCAL · SIN CREDENCIALES DEV'
  return firebaseConfig.projectId || 'DEV'
})
</script>

<template>
  <div
    v-if="shouldRenderBadge"
    role="status"
    aria-live="polite"
    class="pointer-events-none fixed top-7 sm:top-9 lg:top-[42px] right-14 sm:right-24 lg:right-36 z-[95] select-none"
  >
    <div
      class="inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-[#0e1217]/92 px-3.5 py-1.5 text-[11px] font-medium tracking-wide text-amber-200 shadow-[0_6px_24px_rgba(0,0,0,0.65),0_0_16px_rgba(251,191,36,0.18)] backdrop-blur-md"
    >
      <span class="relative flex h-2 w-2">
        <span
          class="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75"
        />
        <span class="relative inline-flex h-2 w-2 rounded-full bg-amber-400" />
      </span>
      <span class="font-semibold text-amber-300">{{ envLabel }}</span>
      <span class="text-slate-500">·</span>
      <span class="font-mono text-slate-300">{{ projectLabel }}</span>
    </div>
  </div>
</template>
