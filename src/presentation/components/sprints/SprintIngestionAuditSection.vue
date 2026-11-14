<script setup>
/**
 * ============================================================================
 * Subcomponente: SprintIngestionAuditSection.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Sección colapsable y concisa ubicada al final de `SprintMetricsView.vue`:
 *   "Auditoría de Ingesta y Log de Inconsistencias de Data".
 *
 *   Estructura:
 *     - Barra superior compacta (siempre visible): Tipo de CSV cargado
 *       (`Todas las columnas` vs. `Solo visibles`), fecha y conteo de filas
 *       validadas, píldoras rápidas con alertas de columnas e inconsistencias
 *       por tarea, y botón para desplegar/ocultar el detalle.
 *     - Contenido desplegable conciso (2 bloques limpios):
 *         1. Impacto en Columnas y Proyección de Métricas (solo columnas
 *            ausentes o 100% vacías que afectan KPIs en ese Sprint).
 *         2. Log de Inconsistencias por Tarea (Validación ClickUp) con filtro
 *            rápido por tipo de alerta o check verde limpio si hay 0 anomalías.
 * ============================================================================
 */

import { ref, computed, watch } from 'vue'
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileSpreadsheet
} from 'lucide-vue-next'
import {
  buildIngestionAuditFromRows
} from '../../../infrastructure/csv/CsvIngestionAdapter.js'
import {
  CSV_EXPORT_MODES,
  COLUMN_AUDIT_STATES,
  TASK_ANOMALY_CODES
} from '../../../infrastructure/csv/csvIngestionValidator.js'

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
  }
})

const emit = defineEmits(['update:isOpen'])

const activeAnomalyFilter = ref('ALL')

function toggleSection() {
  emit('update:isOpen', !props.isOpen)
}

/**
 * Resuelve el objeto `ingestionAudit` persistido o lo construye al vuelo en O(N)
 * si el Sprint provino de una sesión previa sin requerir resubir el CSV.
 */
const effectiveAudit = computed(() => {
  if (props.hasRealData) {
    if (props.audit && typeof props.audit === 'object') {
      return props.audit
    }
    if (Array.isArray(props.rows) && props.rows.length > 0) {
      return buildIngestionAuditFromRows(props.rows)
    }
    return null
  }

  if (props.isDemoActive && Array.isArray(props.rows) && props.rows.length > 0) {
    return buildIngestionAuditFromRows(props.rows)
  }

  return null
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
  if (activeAnomalyFilter.value === 'ALL') {
    return taskAnomalies.value
  }
  return taskAnomalies.value.filter(
    (item) => Array.isArray(item.codes) && item.codes.includes(activeAnomalyFilter.value)
  )
})

function getIssueBadgeClass(issueText) {
  const lower = String(issueText || '').toLowerCase()
  if (lower.includes('no estándar') || lower.includes('sin task')) {
    return 'border-[#FF2E54]/45 bg-[#FF2E54]/10 text-rose-300'
  }
  if (lower.includes('sin assignee') || lower.includes('fechas de ciclo')) {
    return 'border-amber-400/40 bg-amber-500/10 text-amber-300'
  }
  return 'border-[#00E5FF]/35 bg-[#00E5FF]/10 text-cyan-200'
}
</script>

<template>
  <div class="rounded-2xl border border-white/10 bg-[#111319]/90 backdrop-blur-xl shadow-2xl transition-all duration-300 overflow-hidden">
    <!-- ==================================================================== -->
    <!-- BARRA SUPERIOR COMPACTA (SIEMPRE VISIBLE)                            -->
    <!-- ==================================================================== -->
    <button
      type="button"
      class="w-full flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-5 py-4 hover:bg-white/[0.02] transition-colors cursor-pointer text-left select-none"
      @click="toggleSection"
    >
      <div class="flex items-center gap-3 min-w-0">
        <span
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
          :class="
            !effectiveAudit
              ? 'border-white/10 bg-slate-800/70 text-slate-400'
              : columnAlertsTotal === 0 && totalTaskAnomaliesCount === 0
                ? 'border-[#BBF900]/35 bg-[#BBF900]/10 text-[#BBF900]'
                : 'border-[#00E5FF]/35 bg-[#00E5FF]/10 text-[#00E5FF]'
          "
        >
          <ShieldCheck
            v-if="!effectiveAudit || (columnAlertsTotal === 0 && totalTaskAnomaliesCount === 0)"
            class="h-4 w-4"
          />
          <AlertTriangle v-else class="h-4 w-4 text-amber-300" />
        </span>

        <div class="min-w-0">
          <h3 class="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
            <span>Auditoría de Ingesta y Log de Inconsistencias de Data</span>
          </h3>
          <p v-if="effectiveAudit" class="text-[11px] font-mono text-slate-400 mt-0.5 flex items-center gap-2 flex-wrap">
            <span>
              {{ effectiveAudit.validRowCount }}/{{ effectiveAudit.rawRowCount }} filas validadas
            </span>
            <span v-if="formattedAuditDate" class="text-slate-500">·</span>
            <span v-if="formattedAuditDate">{{ formattedAuditDate }}</span>
          </p>
          <p v-else class="text-[11px] font-mono text-slate-500 mt-0.5">
            Carga un CSV de ClickUp en el Sprint para habilitar el diagnóstico de ingesta
          </p>
        </div>
      </div>

      <!-- Píldoras rápidas + Botón Desplegar/Ocultar -->
      <div class="flex items-center gap-2 flex-wrap lg:justify-end shrink-0">
        <template v-if="effectiveAudit">
          <!-- Píldora Tipo de CSV -->
          <span
            class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-mono font-bold"
            :class="
              effectiveAudit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
                ? 'border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF]'
                : 'border-[#0090FF]/45 bg-[#0090FF]/15 text-sky-300'
            "
          >
            <FileSpreadsheet class="h-3 w-3" />
            <span>{{ effectiveAudit.exportBadgeLabel }}</span>
          </span>

          <!-- Píldora Alertas de Columnas -->
          <span
            class="inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-mono font-bold"
            :class="
              columnAlertsTotal > 0
                ? 'border-amber-400/40 bg-amber-500/10 text-amber-300'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
            "
          >
            {{ columnAlertsTotal }} {{ columnAlertsTotal === 1 ? 'alerta columna' : 'alertas columnas' }}
          </span>

          <!-- Píldora Inconsistencias por Tarea -->
          <span
            class="inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-mono font-bold"
            :class="
              totalTaskAnomaliesCount > 0
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                : 'border-[#BBF900]/40 bg-[#BBF900]/10 text-[#BBF900]'
            "
          >
            {{
              totalTaskAnomaliesCount > 0
                ? `${totalTaskAnomaliesCount} ${totalTaskAnomaliesCount === 1 ? 'tarea con alerta' : 'tareas con alertas'}`
                : '✓ 0 inconsistencias'
            }}
          </span>
        </template>

        <span
          class="inline-flex items-center gap-1.5 rounded-lg border border-[#0090FF]/40 bg-[#0090FF]/10 px-2.5 py-1 text-[11px] font-mono font-bold text-[#00E5FF] transition-all duration-300"
          :class="{ 'border-[#00E5FF] bg-[#00E5FF]/15 text-white': isOpen }"
        >
          <span>{{ isOpen ? 'Ocultar' : 'Detalle' }}</span>
          <ChevronDown
            class="h-3.5 w-3.5 transition-transform duration-300"
            :class="{ 'rotate-180': isOpen }"
          />
        </span>
      </div>
    </button>

    <!-- ==================================================================== -->
    <!-- CONTENIDO DESPLEGABLE CONCISO (2 BLOQUES LIMPIOS)                    -->
    <!-- ==================================================================== -->
    <div v-show="isOpen" class="border-t border-white/10 p-5 space-y-5 bg-[#0c0f15]/70">
      <div
        v-if="!effectiveAudit"
        class="rounded-xl border border-white/10 bg-black/30 p-4 text-xs text-slate-400 text-center font-mono"
      >
        No hay datos CSV hidratados en este Sprint todavía.
      </div>

      <template v-else>
        <!-- ================================================================ -->
        <!-- BLOQUE 1: IMPACTO EN COLUMNAS Y PROYECCIÓN DE MÉTRICAS           -->
        <!-- ================================================================ -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <h4 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-300">
              1. Impacto en Columnas y Proyección de Métricas
            </h4>
            <span class="text-[11px] font-mono text-slate-400">
              {{ effectiveAudit.rawColumnCount }} cabeceras detectadas · {{ effectiveAudit.breakdown.explicitTypeCount }} tipos explícitos / {{ effectiveAudit.breakdown.heuristicTypeCount }} heurísticos
            </span>
          </div>

          <!-- Alertas de regresión frente a carga previa si existen -->
          <div
            v-if="regressionAlerts.length > 0"
            class="space-y-1.5"
          >
            <div
              v-for="(regMsg, rIdx) in regressionAlerts"
              :key="`reg-${rIdx}`"
              class="rounded-xl border border-[#FF2E54]/45 bg-[#FF2E54]/10 px-3.5 py-2 text-xs text-rose-200 font-medium"
            >
              {{ regMsg }}
            </div>
          </div>

          <!-- Filas/Chips breves SOLO de columnas ausentes o 100% vacías -->
          <div
            v-if="missingOrEmptyColumns.length > 0"
            class="grid grid-cols-1 md:grid-cols-2 gap-2"
          >
            <div
              v-for="col in missingOrEmptyColumns"
              :key="col.key"
              class="rounded-xl border border-white/10 bg-[#121620] px-3.5 py-2.5 flex flex-col gap-1"
            >
              <div class="flex items-center justify-between gap-2">
                <strong class="text-xs font-mono font-bold text-white">
                  {{ col.columnName }}
                </strong>
                <span
                  class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold shrink-0"
                  :class="
                    col.state === COLUMN_AUDIT_STATES.MISSING
                      ? 'border-[#FF2E54]/45 bg-[#FF2E54]/15 text-rose-300'
                      : 'border-amber-400/45 bg-amber-500/15 text-amber-300'
                  "
                >
                  {{ col.stateLabel }}
                </span>
              </div>
              <p class="text-[11px] text-slate-300 leading-snug">
                <span class="text-[#00E5FF] font-mono">→</span> {{ col.kpiImpact }}
              </p>
            </div>
          </div>

          <!-- Estado limpio cuando ninguna columna clave está ausente ni 100% vacía -->
          <div
            v-else-if="regressionAlerts.length === 0"
            class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 flex items-center gap-2 text-xs text-emerald-300"
          >
            <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              Todas las columnas clave del diccionario ClickUp están presentes y contienen datos para la proyección de KPIs.
            </span>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- BLOQUE 2: LOG DE INCONSISTENCIAS POR TAREA (VALIDACIÓN CLICKUP)  -->
        <!-- ================================================================ -->
        <div class="space-y-2.5 pt-2 border-t border-white/10">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h4 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-300">
              2. Log de Inconsistencias por Tarea (Validación ClickUp)
            </h4>

            <!-- Filtro rápido por tipo de alerta -->
            <div
              v-if="taskAnomalies.length > 0"
              class="flex items-center gap-1.5 flex-wrap"
            >
              <button
                v-for="opt in filterOptions"
                :key="opt.code"
                type="button"
                class="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-mono font-semibold transition"
                :class="
                  activeAnomalyFilter === opt.code
                    ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                    : 'border-white/10 bg-black/30 text-slate-400 hover:text-slate-200 hover:border-white/20'
                "
                @click="activeAnomalyFilter = opt.code"
              >
                {{ opt.label }} ({{ opt.count }})
              </button>
            </div>
          </div>

          <!-- Check verde limpio cuando hay 0 anomalías -->
          <div
            v-if="taskAnomalies.length === 0"
            class="rounded-xl border border-[#BBF900]/35 bg-[#BBF900]/[0.08] px-4 py-3 flex items-center gap-2.5 text-xs text-[#BBF900]"
          >
            <CheckCircle2 class="h-4 w-4 shrink-0 text-[#BBF900]" />
            <span class="font-medium">
              ✓ Validación ClickUp 100% limpia: ninguna tarea presenta inconsistencias de tipo, asignación, estado, versión o fechas de ciclo.
            </span>
          </div>

          <!-- Tabla compacta de tareas con anomalías -->
          <div
            v-else
            class="rounded-xl border border-white/10 bg-[#0e121a] overflow-hidden"
          >
            <div class="max-h-[340px] overflow-y-auto overflow-x-auto">
              <table class="w-full text-left border-collapse text-xs">
                <thead class="sticky top-0 z-10 bg-[#151a24] text-[10px] font-mono uppercase tracking-wider text-slate-400 border-b border-white/10">
                  <tr>
                    <th class="px-3 py-2.5 whitespace-nowrap">Task ID</th>
                    <th class="px-3 py-2.5">Título</th>
                    <th class="px-3 py-2.5 whitespace-nowrap">Estado</th>
                    <th class="px-3 py-2.5">Inconsistencia detectada</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5">
                  <tr
                    v-for="(item, idx) in filteredAnomalies"
                    :key="`${item.id}-${idx}`"
                    class="hover:bg-white/[0.03] transition-colors"
                  >
                    <!-- Task ID -->
                    <td class="px-3 py-2 font-mono whitespace-nowrap">
                      <a
                        v-if="item.url"
                        :href="item.url"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-[#00E5FF] hover:underline font-bold inline-flex items-center gap-1"
                      >
                        <span>#{{ item.id }}</span>
                        <ExternalLink class="h-3 w-3 opacity-75" />
                      </a>
                      <span v-else class="text-slate-400">#{{ item.id }}</span>
                    </td>

                    <!-- Título -->
                    <td class="px-3 py-2 text-slate-200 font-medium max-w-[340px] truncate" :title="item.title">
                      {{ item.title }}
                    </td>

                    <!-- Estado -->
                    <td class="px-3 py-2 whitespace-nowrap">
                      <span
                        class="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-mono font-bold border"
                        :style="{
                          backgroundColor: `${item.statusHex}1F`,
                          borderColor: `${item.statusHex}55`,
                          color: item.statusHex
                        }"
                      >
                        {{ item.statusLabel }}
                      </span>
                    </td>

                    <!-- Inconsistencias detectadas -->
                    <td class="px-3 py-2">
                      <div class="flex flex-wrap gap-1">
                        <span
                          v-for="(issue, iIdx) in item.issues"
                          :key="iIdx"
                          class="inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-mono font-semibold"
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
      </template>
    </div>
  </div>
</template>
