<script setup>
/**
 * ============================================================================
 * Componente: AreaModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Modal de configuración para Células / Áreas técnicas en Cloud Firestore.
 *   Consume la paleta de colores y el catálogo de íconos técnicos centralizados.
 * ============================================================================
 */

import { computed, watch, onMounted, onUnmounted } from 'vue'
import { Check, X } from 'lucide-vue-next'
import {
  ACCENT_PALETTE,
  COLOR_OPTIONS,
  ICON_MAP,
  ICON_OPTIONS,
  resolveAccentConfig
} from '../../constants/accentConstants.js'

const props = defineProps({
  open: {
    type: Boolean,
    default: false
  },
  modelValue: {
    type: Object,
    required: true
  },
  isSaving: {
    type: Boolean,
    default: false
  },
  isNew: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['update:open', 'update:modelValue', 'save', 'delete'])

// Nombre del color de acento seleccionado en tiempo real
const selectedColorName = computed(() => {
  return resolveAccentConfig(props.modelValue?.accent).name
})

// Estilo del switch toggle según el color activo en tiempo real
const toggleTrackStyle = computed(() => {
  const accentCfg = resolveAccentConfig(props.modelValue?.accent)
  return props.modelValue?.active
    ? {
        backgroundColor: accentCfg.badgeBg || `${accentCfg.hex}25`,
        borderColor: accentCfg.border || `${accentCfg.hex}66`,
        borderWidth: '1px',
        borderStyle: 'solid',
        boxShadow: `0 0 12px ${accentCfg.hex}30`
      }
    : {
        backgroundColor: 'rgba(255, 255, 255, 0.04)',
        borderColor: 'rgba(255, 255, 255, 0.12)',
        borderWidth: '1px',
        borderStyle: 'solid',
        boxShadow: 'none'
      }
})

const toggleThumbStyle = computed(() => {
  const accentCfg = resolveAccentConfig(props.modelValue?.accent)
  return props.modelValue?.active
    ? {
        backgroundColor: accentCfg.hex,
        boxShadow: `0 0 10px ${accentCfg.hex}`
      }
    : {
        backgroundColor: '#64748b',
        boxShadow: 'none'
      }
})

// Estilo del ícono seleccionado en la cuadrícula
function getIconButtonStyle(iconId) {
  const isSelected = props.modelValue?.icon === iconId
  const accentCfg = resolveAccentConfig(props.modelValue?.accent)

  if (isSelected) {
    return {
      borderColor: accentCfg.hex,
      backgroundColor: accentCfg.badgeBg,
      color: accentCfg.hex,
      boxShadow: `0 0 16px ${accentCfg.glow}`
    }
  }

  return {}
}

function handleClose() {
  emit('update:open', false)
}

function handleSave() {
  if (props.isSaving) return
  emit('save', { ...props.modelValue })
}

function handleDelete() {
  emit('delete', { ...props.modelValue })
}

function handleKeydown(e) {
  if (props.open && e.key === 'Escape') {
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
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-md overflow-y-auto"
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
            role="dialog"
            aria-modal="true"
            aria-labelledby="area-modal-title"
            class="relative w-full max-w-xl rounded-2xl border border-white/10 bg-[#0e1217]/95 p-5 sm:p-6 shadow-2xl backdrop-blur-xl my-8 max-h-[90vh] overflow-y-auto"
          >
            <!-- Cabecera del Modal -->
            <div class="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
              <div class="min-w-0 flex-1">
                <h2
                  id="area-modal-title"
                  class="text-base sm:text-lg font-bold tracking-tight text-white"
                >
                  {{ isNew ? 'Crear Nueva Célula' : 'Configurar Área' }}
                </h2>
                <p class="mt-0.5 text-xs text-slate-400">
                  {{ isNew ? 'Completa los datos para dar de alta una célula técnica.' : 'Define la identidad visual, acento y categoría en Cloud Firestore.' }}
                </p>
              </div>

              <!-- Ícono de Previsualización Activo -->
              <div
                class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-all duration-300"
                :style="getIconButtonStyle(modelValue.icon)"
              >
                <component
                  :is="ICON_MAP[modelValue.icon] || ICON_MAP.server"
                  class="h-5 w-5"
                />
              </div>
            </div>

            <!-- Formulario de Configuración -->
            <form novalidate class="mt-4 space-y-4" @submit.prevent="handleSave">
              <!-- Nombre y Código -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    for="area-modal-name"
                    class="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Nombre del Área <span class="text-lime-300">*</span>
                  </label>
                  <input
                    id="area-modal-name"
                    v-model="modelValue.name"
                    type="text"
                    placeholder="Ej. Backend Core"
                    class="w-full rounded-xl border border-white/10 bg-[#07090c] px-3.5 py-2 text-xs text-white placeholder-slate-500 transition focus:border-lime-400/40 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    for="area-modal-code"
                    class="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Código / Tag
                  </label>
                  <input
                    id="area-modal-code"
                    v-model="modelValue.tag"
                    type="text"
                    placeholder="Ej. BACKEND CORE"
                    class="w-full rounded-xl border border-white/10 bg-[#07090c] px-3.5 py-2 text-xs text-white placeholder-slate-500 transition focus:border-lime-400/40 focus:outline-none"
                  />
                </div>
              </div>

              <!-- Subtítulo / Misión y Categoría -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    for="area-modal-desc"
                    class="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Subtítulo / Misión
                  </label>
                  <input
                    id="area-modal-desc"
                    v-model="modelValue.description"
                    type="text"
                    placeholder="Ej. APIs REST, Microservicios y DB"
                    class="w-full rounded-xl border border-white/10 bg-[#07090c] px-3.5 py-2 text-xs text-white placeholder-slate-500 transition focus:border-lime-400/40 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    for="area-modal-category"
                    class="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Categoría / Dominio
                  </label>
                  <select
                    id="area-modal-category"
                    v-model="modelValue.category"
                    class="w-full rounded-xl border border-white/10 bg-[#07090c] px-3.5 py-2 text-xs text-white transition focus:border-lime-400/40 focus:outline-none"
                  >
                    <option value="backend">Backend Core</option>
                    <option value="web">Web App</option>
                    <option value="mobile">Mobile App</option>
                    <option value="blockchain">Blockchain</option>
                    <option value="qa">QA</option>
                    <option value="devops">Infraestructura & DevOps</option>
                  </select>
                </div>
              </div>

              <!-- Líder / Coordinador de Área -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    for="area-modal-techlead"
                    class="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Líder / Coordinador de Área
                  </label>
                  <input
                    id="area-modal-techlead"
                    v-model="modelValue.techLead"
                    type="text"
                    placeholder="Ej. Lucas Aranda"
                    class="w-full rounded-xl border border-white/10 bg-[#07090c] px-3.5 py-2 text-xs text-white placeholder-slate-500 transition focus:border-lime-400/40 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    for="area-modal-techlead-role"
                    class="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Rol del Líder (Opcional)
                  </label>
                  <input
                    id="area-modal-techlead-role"
                    v-model="modelValue.techLeadRole"
                    type="text"
                    placeholder="Ej. Principal Architect / Tech Lead"
                    class="w-full rounded-xl border border-white/10 bg-[#07090c] px-3.5 py-2 text-xs text-white placeholder-slate-500 transition focus:border-lime-400/40 focus:outline-none"
                  />
                </div>
              </div>

              <!-- Switch: Área Habilitada / Operativa -->
              <div class="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] p-3 backdrop-blur-xs">
                <div class="min-w-0 pr-3">
                  <p class="text-xs font-medium text-slate-200">
                    Área Habilitada / Operativa
                  </p>
                  <p class="text-[11px] text-slate-400">
                    Determina si la célula se computa como activa en el panel superior.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  :aria-checked="modelValue.active"
                  class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors duration-200 ease-in-out focus:outline-none"
                  :style="toggleTrackStyle"
                  @click="modelValue.active = !modelValue.active"
                >
                  <span
                    class="pointer-events-none inline-block h-5 w-5 transform rounded-full shadow-md transition duration-200 ease-in-out"
                    :class="modelValue.active ? 'translate-x-5' : 'translate-x-0.5'"
                    :style="toggleThumbStyle"
                    style="margin-top: 2px;"
                  />
                </button>
              </div>

              <!-- Cuadrícula de Íconos Técnicos (6-8 Columnas) -->
              <div>
                <label class="mb-2 block text-xs font-medium text-slate-300">
                  Ícono Representativo
                </label>

                <div class="grid grid-cols-6 sm:grid-cols-8 gap-2 rounded-xl border border-white/10 bg-[#07090c]/70 p-3 max-h-48 overflow-y-auto">
                  <button
                    v-for="iconOpt in ICON_OPTIONS"
                    :key="iconOpt.id"
                    type="button"
                    :title="iconOpt.label"
                    class="flex h-9 w-full cursor-pointer items-center justify-center rounded-lg border text-slate-400 transition-all duration-150 hover:bg-white/10 hover:text-white"
                    :class="[
                      modelValue.icon === iconOpt.id
                        ? 'border-transparent font-bold'
                        : 'border-white/[0.04] bg-white/[0.02]'
                    ]"
                    :style="getIconButtonStyle(iconOpt.id)"
                    @click="modelValue.icon = iconOpt.id"
                  >
                    <component
                      :is="ICON_MAP[iconOpt.id] || ICON_MAP.server"
                      class="h-4 w-4"
                    />
                  </button>
                </div>
              </div>

              <!-- Paleta de Colores de Acento (Fila Ergonómica Limpia) -->
              <div>
                <div class="mb-2 flex items-center justify-between">
                  <label class="text-xs font-medium text-slate-300">
                    Color de Acento
                  </label>
                  <span class="text-[11px] font-semibold text-slate-400">
                    {{ selectedColorName }}
                  </span>
                </div>

                <div class="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#07090c]/70 p-3">
                  <button
                    v-for="colorOpt in COLOR_OPTIONS"
                    :key="colorOpt.id"
                    type="button"
                    :title="colorOpt.label"
                    class="relative flex h-7 w-7 sm:h-8 sm:w-8 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 hover:scale-110 focus:outline-none"
                    :class="[
                      colorOpt.swatch,
                      modelValue.accent === colorOpt.id
                        ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0e1217] scale-110 shadow-lg'
                        : 'opacity-70 hover:opacity-100'
                    ]"
                    @click="modelValue.accent = colorOpt.id"
                  >
                    <Check
                      v-if="modelValue.accent === colorOpt.id"
                      class="h-3.5 w-3.5 stroke-[2.8]"
                      :class="colorOpt.checkColor"
                    />
                  </button>
                </div>
              </div>

              <!-- Pie del Modal: Eliminar / Cancelar / Guardar -->
              <div class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/10">
                <button
                  v-if="!isNew"
                  type="button"
                  class="cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-400 transition hover:bg-rose-500/20 hover:text-rose-300"
                  @click="handleDelete"
                >
                  Eliminar Célula
                </button>
                <div v-else></div>

                <div class="flex items-center gap-2.5 ml-auto">
                  <button
                    type="button"
                    :disabled="isSaving"
                    class="cursor-pointer rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
                    @click="handleClose"
                  >
                    Cancelar
                  </button>

                  <button
                    type="submit"
                    :disabled="isSaving"
                    class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
                    :style="{
                      backgroundColor: resolveAccentConfig(modelValue?.accent).hex,
                      boxShadow: `0 0 14px ${resolveAccentConfig(modelValue?.accent).glow}`
                    }"
                  >
                    {{ isSaving ? 'Guardando...' : isNew ? 'Crear Célula' : 'Guardar Cambios' }}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>
