<script setup>
/**
 * ============================================================================
 * Componente: ProjectStatusConfirmModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Modal de confirmación y seguridad con estética Dark Glassmorphism para
 *   gestionar la activación o pausa de proyectos en el portafolio.
 *   Exige PIN de Administrador ('123456') al pausar un Proyecto Base Oficial.
 * ============================================================================
 */

import { ref, watch, onMounted, onUnmounted } from 'vue'
import {
  ShieldAlert,
  PauseCircle,
  PlayCircle,
  Lock,
  Eye,
  EyeOff,
  X,
  KeyRound,
  Check
} from 'lucide-vue-next'

const ADMIN_MASTER_KEY = '123456'

const props = defineProps({
  open: {
    type: Boolean,
    default: false
  },
  isPausing: {
    type: Boolean,
    default: true
  },
  isBaseProject: {
    type: Boolean,
    default: false
  },
  projectName: {
    type: String,
    default: 'este proyecto'
  }
})

const emit = defineEmits(['update:open', 'confirm', 'cancel'])

const adminKey = ref('')
const showKey = ref(false)
const errorText = ref('')
const keyInputRef = ref(null)

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      adminKey.value = ''
      showKey.value = false
      errorText.value = ''
      if (props.isPausing && props.isBaseProject) {
        setTimeout(() => {
          keyInputRef.value?.focus()
        }, 120)
      }
    }
  }
)

function handleClose() {
  adminKey.value = ''
  showKey.value = false
  errorText.value = ''
  emit('update:open', false)
  emit('cancel')
}

function handleConfirm() {
  if (props.isPausing && props.isBaseProject) {
    errorText.value = ''
    const trimmed = adminKey.value.trim()

    if (!trimmed) {
      errorText.value = 'Por favor, ingresa el PIN de administrador.'
      return
    }

    if (trimmed !== ADMIN_MASTER_KEY) {
      errorText.value = 'PIN de administrador incorrecto. Acceso denegado.'
      return
    }
  }

  emit('confirm')
  handleClose()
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
        class="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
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
            aria-labelledby="status-confirm-title"
            aria-describedby="status-confirm-desc"
            class="relative w-full max-w-md rounded-2xl border bg-[#0e1217]/95 p-6 sm:p-7 shadow-2xl backdrop-blur-xl text-center"
            :class="isPausing ? 'border-amber-400/40 shadow-[0_0_50px_-10px_rgba(251,191,36,0.3)]' : 'border-lime-400/40 shadow-[0_0_50px_-10px_rgba(163,230,53,0.3)]'"
          >
            <!-- Botón cerrar superior (X) -->
            <button
              type="button"
              aria-label="Cerrar ventana"
              class="absolute top-4 right-4 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
              @click="handleClose"
            >
              <X class="h-4 w-4" />
            </button>

            <!-- Ícono con Halo Resplandeciente -->
            <div
              v-if="isPausing && isBaseProject"
              class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/40 bg-amber-400/10 text-amber-300 shadow-[0_0_30px_rgba(251,191,36,0.3)]"
            >
              <ShieldAlert class="h-8 w-8 stroke-[2.2]" />
            </div>
            <div
              v-else-if="isPausing"
              class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/40 bg-amber-400/10 text-amber-300 shadow-[0_0_30px_rgba(251,191,36,0.3)]"
            >
              <PauseCircle class="h-8 w-8 stroke-[2.2]" />
            </div>
            <div
              v-else
              class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-lime-400/40 bg-lime-400/10 text-lime-300 shadow-[0_0_30px_rgba(163,230,53,0.3)]"
            >
              <PlayCircle class="h-8 w-8 stroke-[2.2]" />
            </div>

            <!-- Título -->
            <h2
              id="status-confirm-title"
              class="text-lg sm:text-xl font-bold tracking-tight text-white"
            >
              <template v-if="isPausing && isBaseProject">
                Pausar Proyecto Base Oficial
              </template>
              <template v-else-if="isPausing">
                Pausar Proyecto
              </template>
              <template v-else>
                Reactivar Proyecto Operativo
              </template>
            </h2>

            <!-- Mensaje Descriptivo -->
            <p
              id="status-confirm-desc"
              class="mt-2 text-xs sm:text-sm leading-relaxed text-slate-300"
            >
              <template v-if="isPausing && isBaseProject">
                Estás a punto de pausar el proyecto base oficial
                <span class="font-bold text-white">«{{ projectName }}»</span>.
              </template>
              <template v-else-if="isPausing">
                ¿Deseas deshabilitar temporalmente el proyecto
                <span class="font-bold text-white">«{{ projectName }}»</span>?
              </template>
              <template v-else>
                ¿Deseas reactivar el proyecto
                <span class="font-bold text-white">«{{ projectName }}»</span>?
              </template>
            </p>

            <!-- Tarjeta de Advertencia / Explicación -->
            <div class="mt-4 rounded-xl border border-white/10 bg-white/[0.02] p-3.5 text-left">
              <template v-if="isPausing && isBaseProject">
                <p class="text-[11px] text-amber-200/90 leading-relaxed font-medium">
                  ⚠️ Acción Crítica sobre Servicio Base:
                </p>
                <p class="mt-1 text-[11px] text-slate-400 leading-relaxed">
                  Al pausar este proyecto base, pasará a estado inactivo y se mostrará atenuado en el portafolio. Para autorizar la pausa de este servicio oficial, se requiere validación de Administrador.
                </p>

                <!-- Input de PIN para Pausar Base -->
                <form class="mt-3 space-y-2" @submit.prevent="handleConfirm">
                  <label class="block text-[11px] text-slate-400">
                    Ingresa el <strong class="text-white">PIN de Administrador</strong>:
                  </label>
                  <div class="relative">
                    <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">
                      <KeyRound class="h-4 w-4" />
                    </div>

                    <input
                      ref="keyInputRef"
                      v-model="adminKey"
                      :type="showKey ? 'text' : 'password'"
                      placeholder="PIN de Administrador"
                      class="w-full rounded-xl border border-white/10 bg-[#07090c] py-2 pl-9 pr-10 text-xs text-white placeholder-slate-500 transition focus:border-amber-400/50 focus:outline-none"
                      @input="errorText = ''"
                    />

                    <button
                      type="button"
                      class="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-white"
                      @click="showKey = !showKey"
                    >
                      <EyeOff v-if="showKey" class="h-4 w-4" />
                      <Eye v-else class="h-4 w-4" />
                    </button>
                  </div>

                  <p v-if="errorText" class="text-[11px] font-medium text-rose-400">
                    {{ errorText }}
                  </p>
                </form>
              </template>

              <template v-else-if="isPausing">
                <p class="text-[11px] text-amber-200 leading-relaxed font-medium">
                  ⏸️ Estado de Operación:
                </p>
                <p class="mt-1 text-[11px] text-slate-400 leading-relaxed">
                  El proyecto pasará a estado inactivo, se mostrará sombreado y con la etiqueta <span class="text-amber-400 font-semibold">«Pausado»</span> en el panel del portafolio.
                </p>
              </template>

              <template v-else>
                <p class="text-[11px] text-lime-200 leading-relaxed font-medium">
                  ✅ Estado de Operación:
                </p>
                <p class="mt-1 text-[11px] text-slate-300 leading-relaxed">
                  El proyecto volverá a estar 100% operativo, con visibilidad completa y la etiqueta <span class="text-lime-300 font-semibold">«Operativo»</span> en el portafolio.
                </p>
              </template>
            </div>

            <!-- Botones de Acción -->
            <div class="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                class="cursor-pointer rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/5"
                @click="handleClose"
              >
                Cancelar
              </button>

              <button
                v-if="isPausing && isBaseProject"
                type="button"
                :disabled="!adminKey.trim()"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 px-4 py-2 text-xs font-semibold text-black shadow-lg shadow-amber-500/20 transition disabled:opacity-50 disabled:cursor-not-allowed"
                @click="handleConfirm"
              >
                <Lock class="h-3.5 w-3.5" />
                <span>Confirmar Pausa</span>
              </button>

              <button
                v-else-if="isPausing"
                type="button"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 px-4 py-2 text-xs font-semibold text-black shadow-lg shadow-amber-500/20 transition"
                @click="handleConfirm"
              >
                <PauseCircle class="h-3.5 w-3.5" />
                <span>Confirmar Pausa</span>
              </button>

              <button
                v-else
                type="button"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-lime-400 hover:bg-lime-300 px-4 py-2 text-xs font-semibold text-black shadow-lg shadow-lime-400/25 transition"
                @click="handleConfirm"
              >
                <Check class="h-3.5 w-3.5 stroke-[2.5]" />
                <span>Reactivar Proyecto</span>
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>

