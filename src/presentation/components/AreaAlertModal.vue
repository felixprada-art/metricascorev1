<script setup>
/**
 * ============================================================================
 * Componente: AreaAlertModal.vue / AppFeedbackModal
 * Capa: Presentation / Components
 * Descripción:
 *   Modal emergente de alta gama con estética Dark Glassmorphism para alertas,
 *   validaciones y confirmaciones de éxito en verde (#BBF900 / #10B981).
 *   Soporta tipos: 'warning', 'error', 'success'.
 * ============================================================================
 */

import { onMounted, onUnmounted } from 'vue'
import { TriangleAlert, ShieldAlert, CheckCircle2, X } from 'lucide-vue-next'

const props = defineProps({
  open: {
    type: Boolean,
    default: false
  },
  title: {
    type: String,
    default: 'Aviso del Sistema'
  },
  message: {
    type: String,
    default: ''
  },
  type: {
    type: String,
    default: 'warning' // 'warning' | 'error' | 'success'
  }
})

const emit = defineEmits(['update:open', 'close'])

function handleClose() {
  emit('update:open', false)
  emit('close')
}

function handleKeydown(event) {
  if (props.open && event.key === 'Escape') {
    handleClose()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition duration-200 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="open"
        class="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
        @mousedown.self="handleClose"
      >
        <Transition
          enter-active-class="transition duration-300 ease-out"
          enter-from-class="opacity-0 scale-95 translate-y-3"
          enter-to-class="opacity-100 scale-100 translate-y-0"
          leave-active-class="transition duration-200 ease-in"
          leave-from-class="opacity-100 scale-100 translate-y-0"
          leave-to-class="opacity-0 scale-95 translate-y-3"
        >
          <div
            v-if="open"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="feedback-alert-title"
            aria-describedby="feedback-alert-desc"
            class="relative w-full max-w-md rounded-2xl border bg-[#0e1217]/95 p-6 sm:p-7 shadow-2xl backdrop-blur-xl text-center"
            :class="[
              type === 'success'
                ? 'border-lime-400/40 shadow-[0_0_50px_-10px_rgba(187,249,0,0.3)]'
                : type === 'error'
                  ? 'border-rose-500/30 shadow-[0_0_50px_-10px_rgba(244,63,94,0.3)]'
                  : 'border-amber-400/30 shadow-[0_0_50px_-10px_rgba(251,191,36,0.3)]'
            ]"
          >
            <!-- Botón cerrar (X) -->
            <button
              type="button"
              aria-label="Cerrar aviso"
              class="absolute top-4 right-4 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
              @click="handleClose"
            >
              <X class="h-4 w-4" />
            </button>

            <!-- Ícono con Halo Tonal -->
            <div
              class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border transition-transform duration-300 hover:scale-105"
              :class="[
                type === 'success'
                  ? 'border-lime-400/40 bg-lime-400/10 text-lime-300 shadow-[0_0_30px_rgba(187,249,0,0.35)]'
                  : type === 'error'
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-400 shadow-[0_0_30px_rgba(244,63,94,0.35)]'
                    : 'border-amber-400/30 bg-amber-400/10 text-amber-300 shadow-[0_0_30px_rgba(251,191,36,0.35)]'
              ]"
            >
              <CheckCircle2 v-if="type === 'success'" class="h-8 w-8 stroke-[2.2]" />
              <ShieldAlert v-else-if="type === 'error'" class="h-8 w-8 stroke-[2.2]" />
              <TriangleAlert v-else class="h-8 w-8 stroke-[2.2]" />
            </div>

            <!-- Título -->
            <h2
              id="feedback-alert-title"
              class="text-lg sm:text-xl font-bold tracking-tight text-white"
            >
              {{ title }}
            </h2>

            <!-- Mensaje -->
            <p
              id="feedback-alert-desc"
              class="mt-2.5 text-xs sm:text-sm leading-relaxed text-slate-300"
            >
              {{ message }}
            </p>

            <!-- Botón de Acción -->
            <div class="mt-6 flex justify-center">
              <button
                type="button"
                class="inline-flex min-w-[130px] cursor-pointer items-center justify-center rounded-xl px-6 py-2.5 text-xs sm:text-sm font-semibold tracking-wide transition active:scale-[0.98]"
                :class="[
                  type === 'success'
                    ? 'bg-lime-400 text-black shadow-lg shadow-lime-400/25 hover:bg-lime-300'
                    : type === 'error'
                      ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/25 hover:bg-rose-600'
                      : 'bg-amber-400 text-black shadow-lg shadow-amber-400/25 hover:bg-amber-300'
                ]"
                @click="handleClose"
              >
                Entendido
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>
