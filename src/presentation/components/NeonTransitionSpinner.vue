<script setup>
/**
 * ============================================================================
 * Componente: NeonTransitionSpinner.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Spinner corporativo Dark Mode de 2 anillos concéntricos limpios bicolor
 *   (verde neón #BBF900 horario a 0.85s y azul cian #00E5FF antihorario a 1.1s)
 *   con resplandor neón y marca de agua única de EPIC centrada.
 * ============================================================================
 */

import epicLogo from '@/assets/epic-logo.png'

defineProps({
  text: {
    type: String,
    default: 'Cargando información...'
  }
})
</script>

<template>
  <div class="fixed inset-0 z-[9999] w-screen h-screen min-h-screen bg-[#111319] flex flex-col items-center justify-center p-6 text-center select-none overflow-hidden">
    <!-- Marca de agua única de fondo EPIC ampliada para máximo impacto corporativo -->
    <img
      :src="epicLogo"
      alt=""
      class="pointer-events-none select-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] sm:w-[620px] md:w-[720px] max-w-[88vw] opacity-[0.09] z-0 filter contrast-125"
      aria-hidden="true"
    />

    <!-- Contenedor del Doble Spinner Bicolor Limpio (Únicamente 2 Anillos Concéntricos) -->
    <div class="relative z-10 flex h-28 w-28 items-center justify-center">
      <!-- Anillo Exterior: Verde Neón (#BBF900) con giro horario rápido (0.85s) -->
      <div
        class="absolute inset-0 rounded-full border-[3px] border-[#BBF900]/15 border-t-[#BBF900] border-r-[#BBF900]/40 spinner-outer shadow-[0_0_30px_rgba(187,249,0,0.4)]"
      />

      <!-- Anillo Interior: Azul Cian (#00E5FF) con giro antihorario inverso (1.1s) -->
      <div
        class="h-20 w-20 rounded-full border-[3px] border-[#00E5FF]/15 border-b-[#00E5FF] border-l-[#00E5FF]/40 spinner-inner shadow-[0_0_25px_rgba(0,229,255,0.35)]"
      />
    </div>

    <!-- Textos Descriptivos Dinámicos -->
    <div class="relative z-10 mt-8 space-y-1.5 max-w-md">
      <h3 class="text-base sm:text-lg font-bold text-white tracking-tight">
        {{ text }}
      </h3>
      <p class="text-xs font-mono font-medium text-slate-400 tracking-wider uppercase">
        EPIC WALLET • INICIALIZANDO ENTORNO
      </p>
    </div>
  </div>
</template>

<style scoped>
.spinner-outer {
  animation: spin 0.85s linear infinite;
}

.spinner-inner {
  animation: spin-reverse 1.1s linear infinite;
}

@keyframes spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@keyframes spin-reverse {
  from {
    transform: rotate(360deg);
  }
  to {
    transform: rotate(0deg);
  }
}
</style>
