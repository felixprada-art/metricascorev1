<script setup>
/**
 * ============================================================================
 * Subcomponente: SprintIngestionAuditSection.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Barra ejecutiva de alto contraste al final de `SprintMetricsView.vue` con
 *   botón directo `🔍 Ver Auditoría de Campos e Inconsistencias (Modal)` que abre
 *   un Modal independiente amplio (`max-w-5xl`, alto contraste) mostrando:
 *     1. La Matriz Completa de 15 Campos Clave + Ocupación (`X/Total filas con dato`)
 *        y el listado completo de columnas detectadas vs. 42 canónicas faltantes
 *        (`CsvAuditMatrixView.vue`).
 *     2. La tabla filtrable y buscable de inconsistencias por tarea con contraste
 *        perfecto (`#FFFFFF`, `text-slate-200`, `#A3E635`, `#22D3EE`, `#FBBF24`, `#FF2E54`).
 * ============================================================================
 */

import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Search,
  Info,
  X
} from 'lucide-vue-next'
import {
  buildIngestionAuditFromRows,
  formatSprintCsvBadgeText
} from '../../../infrastructure/csv/CsvIngestionAdapter.js'
import {
  CSV_EXPORT_MODES,
  TASK_ANOMALY_CODES
} from '../../../infrastructure/csv/csvIngestionValidator.js'
import CsvAuditMatrixView from './CsvAuditMatrixView.vue'

const props = defineProps({
  isOpen: {
    type: Boolean,
    default: false
  },
  audit: {
    type: Object,
    default: null
  },
  rows: {
    type: Array,
    default: () => []
  },
  hasRealData: {
    type: Boolean,
    default: false
  },
  isDemoActive: {
    type: Boolean,
    default: false
  },
  lastUpdatedAt: {
    type: String,
    default: ''
  },
  sprintName: {
    type: String,
    default: ''
  }
})

const emit = defineEmits(['update:isOpen'])

const isModalOpen = ref(Boolean(props.isOpen))
const activeModalViewTab = ref('ALL') // 'ALL' | 'MATRIX' | 'ANOMALIES'
const activeAnomalyFilter = ref('ALL')
const searchQuery = ref('')
const isAuditTipHovered = ref(false)
const isAuditTipPinned = ref(false)
const auditTipContainerRef = ref(null)
const isAuditTipOpen = computed(() => Boolean(isAuditTipHovered.value || isAuditTipPinned.value))

function toggleAuditTipPin() {
  isAuditTipPinned.value = !isAuditTipPinned.value
  if (!isAuditTipPinned.value) isAuditTipHovered.value = false
}

function closeAuditTip() {
  isAuditTipPinned.value = false
  isAuditTipHovered.value = false
}

function onDocClickForAuditTip(e) {
  if (isAuditTipPinned.value && auditTipContainerRef.value && !auditTipContainerRef.value.contains(e.target)) {
    closeAuditTip()
  }
}

watch(
  () => props.isOpen,
  (val) => {
    isModalOpen.value = Boolean(val)
  }
)

function openAuditModal() {
  if (!effectiveAudit.value) return
  isModalOpen.value = true
  emit('update:isOpen', true)
}

function closeAuditModal() {
  isModalOpen.value = false
  emit('update:isOpen', false)
}

function onKeyDown(e) {
  if (e.key === 'Escape') {
    if (isAuditTipOpen.value) {
      closeAuditTip()
    } else if (isModalOpen.value) {
      closeAuditModal()
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  document.addEventListener('click', onDocClickForAuditTip)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  document.removeEventListener('click', onDocClickForAuditTip)
})

/**
 * Resuelve el objeto `ingestionAudit` completo (o lo enriquece en O(N) si provino
 * de una sesión previa sin `fieldInventory`).
 */
const effectiveAudit = computed(() => {
  if (props.hasRealData) {
    if (
      props.audit &&
      typeof props.audit === 'object' &&
      Array.isArray(props.audit.fieldInventory) &&
      props.audit.fieldInventory.length > 0
    ) {
      return props.audit
    }
    if (Array.isArray(props.rows) && props.rows.length > 0) {
      return buildIngestionAuditFromRows(props.rows, {
        savedHeaderMeta: props.audit?.headerMeta || null,
        fileName: props.audit?.fileName || ''
      })
    }
    return props.audit || null
  }

  if (props.isDemoActive && Array.isArray(props.rows) && props.rows.length > 0) {
    return buildIngestionAuditFromRows(props.rows)
  }

  return null
})

const sprintFormatBadgeText = computed(() => {
  if (!effectiveAudit.value) return ''
  return (
    effectiveAudit.value.sprintCardBadgeText ||
    formatSprintCsvBadgeText(
      effectiveAudit.value.exportType,
      effectiveAudit.value.rawColumnCount
    )
  )
})

const formattedAuditDate = computed(() => {
  const rawIso = props.lastUpdatedAt || effectiveAudit.value?.auditedAt || ''
  if (!rawIso) return ''
  try {
    const dt = new Date(rawIso)
    if (Number.isNaN(dt.getTime())) return ''
    return `${dt.toLocaleDateString('es-ES')} ${dt.toLocaleTimeString('es-ES', {
      hour: '2-digit',
      minute: '2-digit'
    })}`
  } catch {
    return ''
  }
})

const missingOrEmptyColumns = computed(() => {
  return effectiveAudit.value?.missingOrEmptyColumns || []
})

const regressionAlerts = computed(() => {
  return effectiveAudit.value?.previousComparison?.regressionAlerts || []
})

const columnAlertsTotal = computed(() => {
  return missingOrEmptyColumns.value.length + regressionAlerts.value.length
})

const taskAnomalies = computed(() => {
  return effectiveAudit.value?.taskAnomalies || []
})

const totalTaskAnomaliesCount = computed(() => {
  return Number(
    effectiveAudit.value?.anomalyCounts?.totalTasksWithAnomalies ??
      taskAnomalies.value.length
  )
})

const filterOptions = computed(() => {
  const counts = effectiveAudit.value?.anomalyCounts || {}
  const base = [
    {
      code: 'ALL',
      label: 'Todas',
      count: taskAnomalies.value.length
    },
    {
      code: TASK_ANOMALY_CODES.FOREIGN_SQUAD_INFILTRATION,
      label: 'Infiltradas de otro Squad / Épica externa',
      count: Number(counts[TASK_ANOMALY_CODES.FOREIGN_SQUAD_INFILTRATION] || 0)
    },
    {
      code: TASK_ANOMALY_CODES.HEURISTIC_TYPE,
      label: 'Tipo por heurística',
      count: Number(counts[TASK_ANOMALY_CODES.HEURISTIC_TYPE] || 0)
    },
    {
      code: TASK_ANOMALY_CODES.UNASSIGNED,
      label: 'Sin Assignee',
      count: Number(counts[TASK_ANOMALY_CODES.UNASSIGNED] || 0)
    },
    {
      code: TASK_ANOMALY_CODES.UNMAPPED_STATUS,
      label: 'Estado no estándar',
      count: Number(counts[TASK_ANOMALY_CODES.UNMAPPED_STATUS] || 0)
    },
    {
      code: TASK_ANOMALY_CODES.MISSING_VERSION,
      label: 'Sin etiquetas de versión',
      count: Number(counts[TASK_ANOMALY_CODES.MISSING_VERSION] || 0)
    },
    {
      code: TASK_ANOMALY_CODES.MISSING_CYCLE_DATES,
      label: 'Sin fechas de ciclo',
      count: Number(counts[TASK_ANOMALY_CODES.MISSING_CYCLE_DATES] || 0)
    },
    {
      code: TASK_ANOMALY_CODES.IDENTITY_MISSING,
      label: 'Sin ID / Título',
      count: Number(counts[TASK_ANOMALY_CODES.IDENTITY_MISSING] || 0)
    }
  ]

  return base.filter((opt) => opt.code === 'ALL' || opt.count > 0)
})

watch(
  () => filterOptions.value,
  (opts) => {
    if (!opts.some((o) => o.code === activeAnomalyFilter.value)) {
      activeAnomalyFilter.value = 'ALL'
    }
  }
)

const filteredAnomalies = computed(() => {
  let list = taskAnomalies.value
  if (activeAnomalyFilter.value !== 'ALL') {
    list = list.filter(
      (item) => Array.isArray(item.codes) && item.codes.includes(activeAnomalyFilter.value)
    )
  }

  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return list

  return list.filter(
    (item) =>
      String(item.id || '').toLowerCase().includes(q) ||
      String(item.title || '').toLowerCase().includes(q) ||
      String(item.statusLabel || '').toLowerCase().includes(q) ||
      (Array.isArray(item.issues) &&
        item.issues.some((iss) => String(iss).toLowerCase().includes(q)))
  )
})

function getIssueBadgeClass(issueText) {
  const lower = String(issueText || '').toLowerCase()
  if (lower.includes('no estándar') || lower.includes('sin task')) {
    return 'border-[#FF2E54]/60 bg-[#FF2E54]/15 text-[#FF2E54]'
  }
  if (lower.includes('sin assignee') || lower.includes('fechas de ciclo')) {
    return 'border-[#FBBF24]/60 bg-[#FBBF24]/15 text-[#FBBF24]'
  }
  return 'border-[#22D3EE]/55 bg-[#22D3EE]/15 text-[#22D3EE]'
}
</script>

<template>
  <!-- ====================================================================== -->
  <!-- BARRA EJECUTIVA COMPACTA DE AUDITORÍA CSV CON SLOT DE ARRASTRE (`⠿`)   -->
  <!-- ====================================================================== -->
  <div
    class="relative h-full rounded-xl border border-[#1c2b48] bg-[#111827] shadow-[0_12px_28px_-8px_rgba(0,0,0,0.65)] py-2.5 px-3.5 flex items-center justify-between gap-3 overflow-visible"
    :class="[
      !effectiveAudit || (columnAlertsTotal === 0 && totalTaskAnomaliesCount === 0)
        ? 'border-l-4 border-l-emerald-400'
        : 'border-l-4 border-l-cyan-400',
      isAuditTipOpen ? 'z-[80]' : 'z-10'
    ]"
  >
    <div class="flex items-center gap-2.5 min-w-0">
      <slot name="drag-handle" />
      <span
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-xs"
        :class="
          !effectiveAudit
            ? 'border-white/20 bg-white/[0.06] text-slate-200'
            : columnAlertsTotal === 0 && totalTaskAnomaliesCount === 0
              ? 'border-[#a3e635]/50 bg-[#a3e635]/15 text-[#a3e635]'
              : 'border-[#06b6d4]/50 bg-[#06b6d4]/15 text-[#06b6d4]'
        "
      >
        <ShieldCheck
          v-if="!effectiveAudit || (columnAlertsTotal === 0 && totalTaskAnomaliesCount === 0)"
          class="h-4 w-4"
        />
        <AlertTriangle v-else class="h-4 w-4 text-amber-400" />
      </span>

      <div class="min-w-0 space-y-0.5">
        <div class="flex items-center gap-2 flex-wrap">
          <div
            ref="auditTipContainerRef"
            class="relative inline-flex items-center gap-1.5"
            @mouseenter="isAuditTipHovered = true"
            @mouseleave="isAuditTipHovered = false"
          >
            <button
              type="button"
              class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/audtip"
              :aria-expanded="isAuditTipOpen ? 'true' : 'false'"
              @click.stop="toggleAuditTipPin"
            >
              <h3 class="text-xs font-bold tracking-normal text-white group-hover/audtip:text-cyan-300">
                Auditoría de Campos e Inconsistencias del CSV
              </h3>
              <span
                class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border transition-all shrink-0"
                :class="
                  isAuditTipPinned
                    ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_8px_rgba(6,182,212,0.45)]'
                    : isAuditTipOpen
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                      : 'bg-[#0d1424] text-slate-400 border-white/15 group-hover/audtip:text-cyan-300'
                "
              >
                <Info class="w-2.5 h-2.5" />
              </span>
            </button>

            <div
              v-show="isAuditTipOpen"
              role="dialog"
              class="absolute left-0 bottom-full mb-2 w-80 sm:w-96 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
              :class="isAuditTipPinned ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
              @click.stop
            >
              <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="text-[10.5px] font-bold font-kpi text-cyan-300 uppercase tracking-wider">Auditoría CSV · Lectura Directiva</span>
                  <span
                    class="rounded px-1.5 py-0.5 text-[9px] font-semibold border whitespace-nowrap"
                    :class="isAuditTipPinned ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45' : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'"
                  >
                    {{ isAuditTipPinned ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                  </span>
                </div>
                <button
                  v-if="isAuditTipPinned"
                  type="button"
                  class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded text-slate-400 hover:text-white hover:bg-white/10"
                  @click.stop="closeAuditTip"
                >
                  <X class="w-3.5 h-3.5" />
                </button>
              </div>
              <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                <p class="text-slate-200">
                  <strong class="text-cyan-300">Qué mide:</strong> Certifica la integridad de los registros exportados de ClickUp (responsables, estados, fechas y estimaciones) en el corte actual.
                </p>
                <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                  <strong class="text-lime-300">Lectura Directiva:</strong> Asegura trazabilidad confiable y detecta vacíos de captura en origen para respaldar decisiones ejecutivas con datos completos.
                </p>
              </div>
            </div>
          </div>

          <span
            v-if="effectiveAudit"
            class="inline-flex items-center gap-1 rounded-full border border-white/25 bg-white/10 px-2 py-0.5 text-[10px] font-mono font-bold text-white uppercase tracking-normal"
          >
            <FileSpreadsheet class="h-2.5 w-2.5 shrink-0 text-cyan-300" />
            <span>{{ sprintFormatBadgeText }}</span>
          </span>
        </div>

        <p v-if="effectiveAudit" class="text-[11px] font-kpi tabular-nums text-slate-300 flex items-center gap-1.5 flex-wrap">
          <span>
            <strong class="text-white">{{ effectiveAudit.validRowCount }}/{{ effectiveAudit.rawRowCount }}</strong> filas
          </span>
          <span class="text-slate-600">•</span>
          <span :class="columnAlertsTotal > 0 ? 'text-amber-300 font-semibold' : 'text-lime-300 font-semibold'">
            {{ columnAlertsTotal }} {{ columnAlertsTotal === 1 ? 'alerta campo' : 'alertas campos' }}
          </span>
          <span class="text-slate-600">•</span>
          <span :class="totalTaskAnomaliesCount > 0 ? 'text-rose-400 font-semibold' : 'text-lime-300 font-semibold'">
            {{
              totalTaskAnomaliesCount > 0
                ? `${totalTaskAnomaliesCount} obs.`
                : '✓ 0 inconsistencias'
            }}
          </span>
        </p>
        <p v-else class="text-[11px] font-kpi text-slate-400 truncate">
          Carga un CSV de ClickUp para habilitar el inventario de campos.
        </p>
      </div>
    </div>

    <div class="flex items-center justify-end shrink-0">
      <button
        type="button"
        :disabled="!effectiveAudit"
        class="cursor-pointer inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/55 bg-cyan-500/15 px-3 py-1.5 text-xs font-bold text-cyan-200 hover:bg-cyan-400 hover:text-slate-950 transition-all shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
        @click="openAuditModal"
      >
        <span>🔍 Ver Auditoría</span>
      </button>
    </div>
  </div>

  <!-- ====================================================================== -->
  <!-- MODAL AMPLIO DE AUDITORÍA DE CAMPOS E INCONSISTENCIAS (`max-w-6xl`)    -->
  <!-- ====================================================================== -->
  <Teleport to="body">
    <div
      v-if="isModalOpen && effectiveAudit"
      class="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md animate-fade-in"
      @mousedown.self="closeAuditModal"
    >
      <div
        class="relative w-[95vw] max-w-6xl max-h-[92vh] flex flex-col rounded-2xl border border-white/25 bg-[#090d16] shadow-[0_0_65px_rgba(0,0,0,0.95)] text-white overflow-hidden"
        role="dialog"
        aria-modal="true"
      >
        <!-- Cabecera Fija del Modal -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/15 bg-[#0e1422] px-5 py-4 shrink-0">
          <div class="min-w-0 space-y-1">
            <div class="flex items-center gap-2.5 flex-wrap">
              <h3 class="text-base sm:text-lg font-extrabold text-white tracking-tight">
                Auditoría de Campos e Inconsistencias de Data
              </h3>
              <span
                class="inline-flex items-center gap-1.5 rounded-full border-2 border-white bg-white/10 px-3 py-0.5 text-[11px] font-mono font-bold text-white uppercase tracking-wide shadow-[0_0_10px_rgba(255,255,255,0.12)]"
              >
                <FileSpreadsheet class="h-3.5 w-3.5 shrink-0 text-white" />
                <span>{{ sprintFormatBadgeText }}</span>
              </span>
            </div>

            <p class="text-xs font-mono text-slate-200 flex items-center gap-2 flex-wrap">
              <span v-if="sprintName || effectiveAudit.detectedSprintName" class="font-bold text-white">
                {{ sprintName || effectiveAudit.detectedSprintName }}
              </span>
              <span v-if="(sprintName || effectiveAudit.detectedSprintName) && effectiveAudit.fileName" class="text-white/40">•</span>
              <span v-if="effectiveAudit.fileName">{{ effectiveAudit.fileName }}</span>
              <span v-if="formattedAuditDate" class="text-white/40">•</span>
              <span v-if="formattedAuditDate">{{ formattedAuditDate }}</span>
            </p>
          </div>

          <div class="flex items-center gap-2 self-end sm:self-center shrink-0">
            <!-- Selector rápido de sección dentro del Modal -->
            <div class="hidden md:flex items-center gap-1 rounded-xl border border-white/15 bg-black/40 p-1">
              <button
                type="button"
                class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-mono font-bold transition"
                :class="activeModalViewTab === 'ALL' ? 'bg-[#22D3EE] text-black' : 'text-slate-200 hover:text-white'"
                @click="activeModalViewTab = 'ALL'"
              >
                Vista Completa
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-mono font-bold transition"
                :class="activeModalViewTab === 'MATRIX' ? 'bg-[#A3E635] text-black' : 'text-slate-200 hover:text-white'"
                @click="activeModalViewTab = 'MATRIX'"
              >
                Matriz de Campos
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-mono font-bold transition"
                :class="activeModalViewTab === 'ANOMALIES' ? 'bg-[#FBBF24] text-black' : 'text-slate-200 hover:text-white'"
                @click="activeModalViewTab = 'ANOMALIES'"
              >
                Inconsistencias ({{ totalTaskAnomaliesCount }})
              </button>
            </div>

            <button
              type="button"
              class="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-white/25 bg-white/[0.08] text-white transition hover:bg-[#FF2E54] hover:border-[#FF2E54]"
              title="Cerrar modal"
              @click="closeAuditModal"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- Cuerpo Desplazable del Modal -->
        <div class="flex-1 overflow-y-auto p-5 space-y-6 bg-[#090d16]">
          <!-- ============================================================== -->
          <!-- SECCIÓN 1: MATRIZ DE CAMPOS E INVENTARIO COMPLETO DE COLUMNAS  -->
          <!-- ============================================================== -->
          <div v-if="activeModalViewTab === 'ALL' || activeModalViewTab === 'MATRIX'">
            <CsvAuditMatrixView
              :audit="effectiveAudit"
              :default-headers-expanded="true"
              :default-alerts-expanded="true"
            />
          </div>

          <!-- ============================================================== -->
          <!-- SECCIÓN 2: TABLA FILTRABLE DE INCONSISTENCIAS POR TAREA        -->
          <!-- ============================================================== -->
          <div
            v-if="activeModalViewTab === 'ALL' || activeModalViewTab === 'ANOMALIES'"
            class="space-y-3 pt-2"
            :class="{ 'border-t border-white/20 pt-5': activeModalViewTab === 'ALL' }"
          >
            <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h4 class="text-sm sm:text-base font-mono font-extrabold uppercase tracking-wider text-white">
                  Log Filtrable de Inconsistencias por Tarea (Validación ClickUp)
                </h4>
                <p class="text-xs text-slate-200 mt-0.5">
                  Revisión individual de tipos heurísticos, tareas sin asignar, estados fuera del vocabulario, versiones y fechas de ciclo.
                </p>
              </div>

              <!-- Buscador rápido en alto contraste -->
              <div v-if="taskAnomalies.length > 0" class="relative w-full lg:w-72 shrink-0">
                <Search class="h-3.5 w-3.5 text-[#22D3EE] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="searchQuery"
                  type="text"
                  placeholder="Filtrar por ID, título o alerta..."
                  class="w-full rounded-xl border border-white/25 bg-[#06090f] pl-8 pr-3 py-2 text-xs text-white placeholder-slate-300 focus:border-[#22D3EE] focus:outline-none"
                />
              </div>
            </div>

            <!-- Píldoras de filtro por categoría de anomalía -->
            <div v-if="taskAnomalies.length > 0" class="flex items-center gap-1.5 flex-wrap">
              <button
                v-for="opt in filterOptions"
                :key="opt.code"
                type="button"
                class="cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-mono font-bold transition"
                :class="
                  activeAnomalyFilter === opt.code
                    ? 'border-[#22D3EE] bg-[#22D3EE]/20 text-[#22D3EE]'
                    : 'border-white/20 bg-[#101521] text-slate-200 hover:border-white/40 hover:text-white'
                "
                @click="activeAnomalyFilter = opt.code"
              >
                {{ opt.label }} ({{ opt.count }})
              </button>
            </div>

            <!-- Estado 100% limpio -->
            <div
              v-if="taskAnomalies.length === 0"
              class="rounded-xl border border-[#A3E635]/50 bg-[#A3E635]/15 px-4 py-3.5 flex items-center gap-2.5 text-xs sm:text-sm font-bold text-[#A3E635]"
            >
              <CheckCircle2 class="h-5 w-5 shrink-0 text-[#A3E635]" />
              <span>
                ✓ Validación ClickUp 100% limpia: ninguna tarea presenta inconsistencias de tipo, asignación, estado, versión o fechas de ciclo.
              </span>
            </div>

            <!-- Sin resultados para la búsqueda actual -->
            <div
              v-else-if="filteredAnomalies.length === 0"
              class="rounded-xl border border-white/20 bg-[#101521] px-4 py-6 text-center text-xs font-mono text-slate-200"
            >
              No se encontraron tareas con el filtro actual.
            </div>

            <!-- Tabla de alto contraste -->
            <div
              v-else
              class="rounded-xl border border-white/20 bg-[#0d121d] overflow-hidden"
            >
              <div class="max-h-[400px] overflow-y-auto overflow-x-auto">
                <table class="w-full text-left border-collapse text-xs">
                  <thead class="sticky top-0 z-10 bg-[#151d2e] text-[11px] font-mono font-extrabold uppercase tracking-wider text-white border-b border-white/20">
                    <tr>
                      <th class="px-3.5 py-3 whitespace-nowrap">Task ID</th>
                      <th class="px-3.5 py-3">Título de la Tarea</th>
                      <th class="px-3.5 py-3 whitespace-nowrap">Estado ClickUp</th>
                      <th class="px-3.5 py-3">Inconsistencia Detectada</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-white/10">
                    <tr
                      v-for="(item, idx) in filteredAnomalies"
                      :key="`${item.id}-${idx}`"
                      class="hover:bg-white/[0.05] transition-colors"
                    >
                      <td class="px-3.5 py-2.5 font-mono whitespace-nowrap">
                        <a
                          v-if="item.url"
                          :href="item.url"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="text-[#22D3EE] hover:underline font-extrabold inline-flex items-center gap-1"
                        >
                          <span>#{{ item.id }}</span>
                          <ExternalLink class="h-3 w-3" />
                        </a>
                        <span v-else class="text-white font-bold">#{{ item.id }}</span>
                      </td>

                      <td class="px-3.5 py-2.5 text-white font-semibold max-w-[360px]" :title="item.title">
                        <span class="line-clamp-2 leading-snug">{{ item.title }}</span>
                      </td>

                      <td class="px-3.5 py-2.5 whitespace-nowrap">
                        <span class="inline-flex items-center gap-1.5 rounded-md border border-white/25 bg-black/50 px-2.5 py-1 text-[11px] font-mono font-bold text-white">
                          <span
                            class="h-2 w-2 rounded-full shrink-0"
                            :style="{ backgroundColor: item.statusHex || '#22D3EE' }"
                          />
                          <span>{{ item.statusLabel }}</span>
                        </span>
                      </td>

                      <td class="px-3.5 py-2.5">
                        <div class="flex flex-wrap gap-1.5">
                          <span
                            v-for="(issue, iIdx) in item.issues"
                            :key="iIdx"
                            class="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-mono font-bold"
                            :class="getIssueBadgeClass(issue)"
                          >
                            {{ issue }}
                          </span>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- Pie Fijo del Modal -->
        <div class="flex items-center justify-between gap-3 border-t border-white/15 bg-[#0e1422] px-5 py-3.5 shrink-0">
          <span class="text-xs font-mono text-slate-200">
            Mostrando {{ filteredAnomalies.length }} de {{ taskAnomalies.length }} tareas con observaciones · {{ effectiveAudit.detectedHeaders?.length || effectiveAudit.rawColumnCount }} columnas inventariadas
          </span>
          <button
            type="button"
            class="cursor-pointer rounded-xl bg-[#22D3EE] px-4 py-2 text-xs font-extrabold text-black hover:bg-[#67e8f9] transition"
            @click="closeAuditModal"
          >
            Cerrar Auditoría
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
