<script setup>
/**
 * ============================================================================
 * Componente: RestrictedActionModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Modal de seguridad de alta gama con estética Dark Glassmorphism.
 *   Permite a los administradores desbloquear y eliminar áreas predeterminadas
 *   mediante la clave maestra autorizada ('123456').
 * ============================================================================
 */

import { ref, watch, onMounted, onUnmounted } from 'vue'
import { ShieldAlert, Lock, Eye, EyeOff, X, KeyRound } from 'lucide-vue-next'

const ADMIN_MASTER_KEY = '123456'

const props = defineProps({
  open: {
    type: Boolean,
    default: false
  },
  targetArea: {
    type: Object,
    default: null
  },
  targetType: {
    type: String,
    default: 'area' // 'area' | 'project'
  },
  title: {
    type: String,
    default: 'Acción Restringida (Elemento Predeterminado)'
  },
  message: {
    type: String,
    default:
      'Esta entidad forma parte de la configuración esencial del sistema EPIC.'
  }
})

const emit = defineEmits(['update:open', 'confirm-admin-delete', 'close'])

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
      setTimeout(() => {
        keyInputRef.value?.focus()
      }, 100)
    }
  }
)

function handleClose() {
  adminKey.value = ''
  showKey.value = false
  errorText.value = ''
  emit('update:open', false)
  emit('close')
}

function handleAdminUnlock() {
  errorText.value = ''
  const trimmed = adminKey.value.trim()

  if (!trimmed) {
    errorText.value = 'Por favor, ingresa la clave de administrador.'
    return
  }

  if (trimmed !== ADMIN_MASTER_KEY) {
    errorText.value = 'Clave de administrador incorrecta. Acceso denegado.'
    return
  }

  // Clave correcta: emitir confirmación para eliminar célula predeterminada
  emit('confirm-admin-delete', props.targetArea)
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
        class="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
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
            aria-labelledby="restricted-modal-title"
            aria-describedby="restricted-modal-desc"
            class="relative w-full max-w-md rounded-2xl border border-amber-400/30 bg-[#0e1217]/95 p-6 sm:p-7 shadow-[0_0_50px_-10px_rgba(251,191,36,0.25)] backdrop-blur-xl text-center"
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
            <div class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-300 shadow-[0_0_30px_rgba(251,191,36,0.3)]">
              <ShieldAlert class="h-8 w-8 stroke-[2.2]" />
            </div>

            <!-- Título -->
            <h2
              id="restricted-modal-title"
              class="text-lg sm:text-xl font-bold tracking-tight text-white"
            >
              {{
                targetType === 'sprint'
                  ? 'Acción Restringida (Eliminar Sprint)'
                  : targetType === 'kpi'
                    ? 'Confirmar Eliminación de KPI'
                    : title
              }}
            </h2>

            <!-- Mensaje Descriptivo -->
            <p
              id="restricted-modal-desc"
              class="mt-2 text-xs sm:text-sm leading-relaxed text-slate-300"
            >
              <template v-if="targetType === 'sprint'">
                ¿Estás seguro de que deseas eliminar el sprint
                <span class="font-bold text-white">«{{ targetArea?.name || 'Sprint' }}»</span>?
                Esta acción desvinculará sus métricas y eliminará permanentemente su registro de Cloud Firestore.
              </template>
              <template v-else-if="targetType === 'kpi'">
                ¿Estás seguro de que deseas eliminar el indicador
                <span class="font-bold text-white">«{{ targetArea?.name || 'KPI' }}»</span>?
                Se retirará inmediatamente de la sección asignada en el Dashboard de KPIs.
              </template>
              <template v-else>
                {{ targetType === 'project' || targetArea?.isProject ? 'El proyecto' : 'La célula' }}
                <span class="font-bold text-white">«{{ targetArea?.name || 'Predeterminado' }}»</span>
                forma parte de la configuración base oficial del sistema EPIC.
              </template>
            </p>

            <div class="mt-3 rounded-xl border border-white/10 bg-white/[0.02] p-3 text-left">
              <p class="text-[11px] text-slate-400 leading-relaxed">
                Para {{ targetType === 'sprint' || targetType === 'kpi' ? 'eliminarlo' : 'eliminarla' }} como <strong class="text-amber-300">Administrador</strong>, ingresa la clave PIN de seguridad:
              </p>

              <!-- Input de Clave de Administrador -->
              <form class="mt-2.5 space-y-2" @submit.prevent="handleAdminUnlock">
                <div class="relative">
                  <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">
                    <KeyRound class="h-4 w-4" />
                  </div>

                  <input
                    ref="keyInputRef"
                    v-model="adminKey"
                    :type="showKey ? 'text' : 'password'"
                    placeholder="Clave de Administrador"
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
                type="button"
                :disabled="!adminKey.trim()"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-rose-500/20 transition hover:bg-rose-600 disabled:opacity-50 disabled:cursor-not-allowed"
                @click="handleAdminUnlock"
              >
                <Lock class="h-3.5 w-3.5" />
                <span>{{ targetType === 'sprint' || targetType === 'kpi' ? 'Eliminar' : 'Desbloquear y Eliminar' }}</span>
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>
