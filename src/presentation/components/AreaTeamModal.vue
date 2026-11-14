<script setup>
/**
 * ============================================================================
 * Componente: AreaTeamModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Modal de alta fidelidad visual en Dark Glassmorphism para inspeccionar en
 *   detalle el equipo de célula e ingenieros asignados a un Área Técnica.
 *   - Visualización de avatares grandes, nombres completos, roles técnicos y correos.
 *   - Distinción de Líder de Célula (👑), Aprobadores PR/MR (★) y QA (◆).
 *   - Buscador en tiempo real por nombre, especialidad o correo corporativo.
 *   - Acceso directo a Gestión de Personal (/users).
 * ============================================================================
 */

import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import {
  X,
  Search,
  Users,
  Crown,
  ShieldCheck,
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  Mail,
  UserPlus,
  Layers,
  Blocks
} from 'lucide-vue-next'
import { ACCENT_PALETTE, ICON_MAP } from '../../constants/accentConstants.js'

const props = defineProps({
  open: {
    type: Boolean,
    default: false
  },
  area: {
    type: Object,
    default: () => ({})
  },
  developers: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['update:open', 'close'])
const router = useRouter()

const searchQuery = ref('')
const copiedUserId = ref(null)
const searchInputRef = ref(null)

// Resuelve la configuración de color del área según su acento
const accentConfig = computed(() => {
  const accentKey = props.area?.accent || 'lime'
  return ACCENT_PALETTE[accentKey] || ACCENT_PALETTE.lime
})

// Resuelve el componente de ícono dinámico del área
const resolvedAreaIcon = computed(() => {
  const iconKey = props.area?.icon
  if (iconKey && ICON_MAP[iconKey]) {
    return ICON_MAP[iconKey]
  }
  return Blocks
})

// Resuelve el nombre del líder de célula
const techLeadName = computed(() => {
  return String(props.area?.techLead || '').trim()
})

// Lista de desarrolladores filtrada por la búsqueda en vivo
const filteredDevelopers = computed(() => {
  const list = props.developers || []
  const query = searchQuery.value.trim().toLowerCase()
  if (!query) return list

  return list.filter((dev) => {
    const name = String(dev.name || '').toLowerCase()
    const role = String(dev.role || '').toLowerCase()
    const email = String(dev.email || '').toLowerCase()
    return name.includes(query) || role.includes(query) || email.includes(query)
  })
})

// Métricas de la célula
const metrics = computed(() => {
  const all = props.developers || []
  return {
    total: all.length,
    approvers: all.filter((d) => d.isApprover).length,
    qaCertifiers: all.filter((d) => d.isQaCertifier).length
  }
})

// Copiar correo al portapapeles con feedback temporal
async function copyEmail(dev) {
  if (!dev?.email) return
  try {
    await navigator.clipboard.writeText(dev.email)
    copiedUserId.value = dev.id
    setTimeout(() => {
      if (copiedUserId.value === dev.id) {
        copiedUserId.value = null
      }
    }, 2000)
  } catch (err) {
    console.warn('No se pudo copiar el correo:', err)
  }
}

// Navegar a Gestión de Personal
function goToUsersManagement() {
  emit('update:open', false)
  emit('close')
  router.push('/users')
}

function handleClose() {
  searchQuery.value = ''
  copiedUserId.value = null
  emit('update:open', false)
  emit('close')
}

function handleKeyDown(e) {
  if (props.open && e.key === 'Escape') {
    handleClose()
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      searchQuery.value = ''
      copiedUserId.value = null
    }
  }
)

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto bg-black/85 backdrop-blur-md animate-fade-in"
      @mousedown.self="handleClose"
    >
      <div
        class="relative w-full max-w-3xl rounded-2xl border border-white/10 bg-[#12151c]/95 p-6 sm:p-7 shadow-[0_0_60px_rgba(0,0,0,0.85)] backdrop-blur-2xl text-slate-100 transition-all my-8 flex flex-col max-h-[90vh]"
        role="dialog"
        aria-modal="true"
      >
        <!-- Línea superior dinámica adaptada al color de acento de la célula -->
        <div
          aria-hidden="true"
          class="pointer-events-none absolute inset-x-0 top-0 h-[2.5px] rounded-t-2xl bg-gradient-to-r"
          :class="accentConfig.topLine"
        />

        <!-- Botón Cerrar Superior -->
        <button
          type="button"
          title="Cerrar modal (Esc)"
          class="absolute top-5 right-5 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-400 transition hover:bg-white/10 hover:text-white"
          @click="handleClose"
        >
          <X class="h-4 w-4" />
        </button>

        <!-- Cabecera de la Célula -->
        <div class="flex items-start gap-3.5 border-b border-white/10 pb-5 shrink-0">
          <div
            class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border transition-all duration-200 shadow-lg"
            :class="accentConfig.badgeClass"
            :style="{
              borderColor: accentConfig.border,
              boxShadow: `0 0 20px ${accentConfig.glow}`
            }"
          >
            <component :is="resolvedAreaIcon" class="h-6 w-6" />
          </div>

          <div class="min-w-0 flex-1 pr-8">
            <div class="flex flex-wrap items-center gap-2.5">
              <h2 class="text-xl sm:text-2xl font-black tracking-tight text-white">
                {{ area?.name || 'Célula Técnica' }}
              </h2>

              <span
                class="inline-flex shrink-0 items-center rounded-md border px-2.5 py-0.5 text-[10px] font-bold tracking-wider uppercase"
                :class="accentConfig.badgeClass"
                :style="{
                  backgroundColor: accentConfig.badgeBg,
                  borderColor: accentConfig.badgeBorder,
                  color: accentConfig.badgeText
                }"
              >
                {{ area?.category ? area.category.toUpperCase() : 'ÁREA TÉCNICA' }}
              </span>

              <span
                v-if="area?.active !== false"
                class="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-400"
              >
                <span class="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Activa
              </span>
              <span
                v-else
                class="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] font-semibold text-slate-400"
              >
                Pausada
              </span>
            </div>

            <!-- Líder de Célula -->
            <div class="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <span class="inline-flex items-center gap-1.5 font-medium text-slate-400">
                <Crown class="h-3.5 w-3.5 text-amber-400" />
                Líder de Área:
              </span>
              <span
                v-if="techLeadName && techLeadName !== 'Sin asignar'"
                class="font-bold text-white bg-amber-400/10 border border-amber-400/30 px-2 py-0.5 rounded-md text-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.15)]"
              >
                {{ techLeadName }}
                <span v-if="area?.techLeadRole" class="font-normal text-slate-300 text-[11px]">
                  · {{ area.techLeadRole }}
                </span>
              </span>
              <span v-else class="text-slate-500 italic">
                Sin asignar
              </span>
            </div>
          </div>
        </div>

        <!-- Barra de Búsqueda y Métricas Rápidas -->
        <div class="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 pb-1">
          <!-- Buscador en tiempo real -->
          <div class="relative flex-1 max-w-sm">
            <Search class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="text"
              placeholder="Buscar por nombre, rol o email..."
              class="w-full rounded-xl border border-white/10 bg-[#090b10] pl-8.5 pr-8 py-2 text-xs text-white placeholder-slate-500 transition focus:border-white/30 focus:outline-none focus:ring-1 focus:ring-white/20"
            />
            <button
              v-if="searchQuery"
              type="button"
              title="Borrar búsqueda"
              class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white transition p-0.5 cursor-pointer"
              @click="searchQuery = ''"
            >
              <X class="h-3 w-3" />
            </button>
          </div>

          <!-- Píldoras de Conteo / Métricas -->
          <div class="flex items-center gap-2 flex-wrap">
            <span class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-slate-300">
              <Users class="h-3.5 w-3.5 text-slate-400" />
              <span>Total: <strong class="text-white">{{ metrics.total }}</strong></span>
            </span>

            <span
              v-if="metrics.approvers > 0"
              title="Aprobadores de PR/MR en esta célula"
              class="inline-flex items-center gap-1 rounded-lg border border-amber-400/20 bg-amber-400/10 px-2 py-1 text-[11px] font-semibold text-amber-300"
            >
              ★ {{ metrics.approvers }} Aprobador{{ metrics.approvers > 1 ? 'es' : '' }}
            </span>

            <span
              v-if="metrics.qaCertifiers > 0"
              title="Certificadores QA en esta célula"
              class="inline-flex items-center gap-1 rounded-lg border border-sky-400/20 bg-sky-400/10 px-2 py-1 text-[11px] font-semibold text-sky-300"
            >
              ◆ {{ metrics.qaCertifiers }} QA
            </span>
          </div>
        </div>

        <!-- Contenido Central: Personal Asignado / Desarrolladores con Scroll -->
        <div class="mt-3 overflow-y-auto flex-1 pr-1 space-y-2.5 min-h-[160px]">
          <!-- Caso 1: Hay desarrolladores y coinciden con la búsqueda -->
          <div
            v-if="filteredDevelopers.length > 0"
            class="grid grid-cols-1 md:grid-cols-2 gap-3"
          >
            <div
              v-for="dev in filteredDevelopers"
              :key="dev.id"
              class="relative flex items-start gap-3 rounded-xl border border-white/10 bg-[#090b10]/80 p-3.5 transition-all duration-200 hover:border-white/20 hover:bg-[#0c0e15] group shadow-sm"
              :class="{
                'ring-1 ring-amber-400/30 border-amber-400/40 bg-amber-400/[0.03]':
                  techLeadName && dev.name && dev.name.trim().toLowerCase() === techLeadName.toLowerCase()
              }"
            >
              <!-- Avatar Grande -->
              <div class="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-slate-800 shadow-md">
                <span
                  class="font-mono text-xs font-black select-none"
                  :style="{ color: accentConfig.hex }"
                >
                  {{ dev.initials || 'DEV' }}
                </span>
                <img
                  v-if="dev.avatarUrl"
                  :src="dev.avatarUrl"
                  :alt="dev.name"
                  class="absolute inset-0 h-full w-full object-cover"
                  loading="lazy"
                  @error="$event.target.style.display = 'none'"
                />
              </div>

              <!-- Información del Miembro -->
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <h4 class="text-sm font-bold text-white tracking-tight leading-snug">
                    {{ dev.name }}
                  </h4>

                  <!-- Badge de Líder Técnico -->
                  <span
                    v-if="techLeadName && dev.name && dev.name.trim().toLowerCase() === techLeadName.toLowerCase()"
                    title="Líder Técnico de esta Célula"
                    class="inline-flex items-center gap-0.5 rounded border border-amber-400/40 bg-amber-400/15 px-1.5 py-0.2 text-[9px] font-bold text-amber-300"
                  >
                    <Crown class="h-2.5 w-2.5" />
                    Líder
                  </span>

                  <!-- Badge Aprobador PR/MR -->
                  <span
                    v-if="dev.isApprover"
                    title="Aprobador Oficial de Código PR/MR"
                    class="inline-flex items-center rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.2 text-[9px] font-semibold text-amber-300"
                  >
                    ★ Aprobador
                  </span>

                  <!-- Badge QA Certifier -->
                  <span
                    v-if="dev.isQaCertifier"
                    title="Certificador de Calidad QA"
                    class="inline-flex items-center rounded border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.2 text-[9px] font-semibold text-sky-300"
                  >
                    ◆ QA
                  </span>
                </div>

                <!-- Rol / Cargo Técnico -->
                <p class="mt-0.5 text-xs text-slate-300 font-medium truncate">
                  {{ dev.role || 'Especialista de Ingeniería' }}
                </p>

                <!-- Correo Corporativo con Copiado Rápido -->
                <div class="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-1.5">
                  <span
                    class="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400 truncate hover:text-slate-200 transition select-all"
                    :title="dev.email"
                  >
                    <Mail class="h-3 w-3 shrink-0 text-slate-500" />
                    {{ dev.email || 'Sin correo registrado' }}
                  </span>

                  <button
                    v-if="dev.email"
                    type="button"
                    :title="copiedUserId === dev.id ? '¡Copiado!' : 'Copiar correo corporativo'"
                    class="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[10px] font-mono transition cursor-pointer shrink-0"
                    :class="
                      copiedUserId === dev.id
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-white/[0.04] text-slate-400 hover:bg-white/10 hover:text-white border border-white/10'
                    "
                    @click="copyEmail(dev)"
                  >
                    <Check v-if="copiedUserId === dev.id" class="h-3 w-3 text-emerald-400" />
                    <Copy v-else class="h-3 w-3" />
                    <span>{{ copiedUserId === dev.id ? 'Copiado' : 'Copiar' }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Caso 2: La búsqueda no arrojó resultados -->
          <div
            v-else-if="searchQuery"
            class="flex flex-col items-center justify-center p-8 text-center rounded-xl border border-dashed border-white/10 bg-white/[0.01]"
          >
            <Search class="h-8 w-8 text-slate-500 stroke-[1.5]" />
            <p class="mt-2 text-sm font-semibold text-slate-300">
              Sin coincidencias para «{{ searchQuery }}»
            </p>
            <p class="mt-0.5 text-xs text-slate-500">
              Intenta buscar por otro término o limpia la barra de búsqueda.
            </p>
            <button
              type="button"
              class="mt-3 inline-flex items-center gap-1 text-xs text-[#00E5FF] hover:underline cursor-pointer"
              @click="searchQuery = ''"
            >
              Limpiar filtro
            </button>
          </div>

          <!-- Caso 3: La célula está totalmente vacía -->
          <div
            v-else
            class="flex flex-col items-center justify-center p-8 text-center rounded-xl border border-dashed border-white/10 bg-white/[0.01]"
          >
            <div class="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.04] text-slate-400 mb-2">
              <Users class="h-6 w-6 stroke-[1.5]" />
            </div>
            <h4 class="text-sm font-bold text-white">
              Célula sin personal asignado
            </h4>
            <p class="mt-1 text-xs text-slate-400 max-w-sm">
              Actualmente no hay ingenieros ni personal de QA vinculados a <strong>«{{ area?.name }}»</strong>.
            </p>
            <button
              type="button"
              class="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#BBF900]/40 bg-[#BBF900]/10 px-4 py-2 text-xs font-bold text-[#BBF900] shadow-[0_0_15px_rgba(187,249,0,0.15)] transition hover:bg-[#BBF900]/20"
              @click="goToUsersManagement"
            >
              <UserPlus class="h-3.5 w-3.5" />
              <span>Asignar Miembros en Gestión de Personal</span>
            </button>
          </div>
        </div>

        <!-- Pie del Modal: Acciones y Navegación -->
        <div class="mt-5 flex items-center justify-between gap-3 border-t border-white/10 pt-4 shrink-0">
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-300 transition hover:border-[#00E5FF]/40 hover:text-[#00E5FF] hover:bg-white/[0.08]"
            @click="goToUsersManagement"
          >
            <ExternalLink class="h-3.5 w-3.5" />
            <span>Ir a Gestión de Personal</span>
          </button>

          <button
            type="button"
            class="cursor-pointer rounded-xl border border-white/10 bg-white/[0.06] px-5 py-2 text-xs font-bold text-white shadow-md transition hover:bg-white/10"
            @click="handleClose"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
