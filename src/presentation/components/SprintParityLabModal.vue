<script setup>
/**
 * ============================================================================
 * Componente Temporal QA: SprintParityLabModal.vue
 * Ruta: src/presentation/components/SprintParityLabModal.vue
 * Descripción:
 *   Modal Panorámico en Ventana Dividida (50% / 50% Lado a Lado) para auditar
 *   la paridad A/B entre 2 Sprints desde `ProductSprintsView.vue` y descargar
 *   directamente el informe estructurado en Markdown (.md).
 *
 *   GARANTÍAS DE DISEÑO Y AISLAMIENTO:
 *   - 100% lectura pura en memoria: cero escrituras en `localStorage` ni Firestore.
 *   - Escala tipográfica legible: mínimo `text-sm` en todo el modal.
 *   - Jerarquía compacta: Cabecera Parte 1/Parte 2, Semáforo y KPIs siempre
 *     visibles arriba; Campos CSV, Desarrolladores y Tareas en acordeones
 *     colapsables cerrados por defecto.
 * ============================================================================
 */

import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  FlaskConical,
  Search,
  X,
} from 'lucide-vue-next'
import { COLUMN_AUDIT_STATES } from '@/infrastructure/csv/csvIngestionValidator.js'
import { useSchemaCatalogStore } from '@/state/useSchemaCatalogStore.js'
import {
  PARITY_SEMAPHORE_STATES,
  buildTwoPartSplitMarkdownReport,
  compareSprintsSplitParity,
  loadSprintParitySnapshotReadOnly,
} from '@/utils/sprintParityComparator.js'
import CsvSchemaBadge from './CsvSchemaBadge.vue'
import {
  formatCleanSprintTitle,
  resolveSprintIdentifierBadgeData
} from '@/application/utils/sprintTitleFormatter.js'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  sprintLeft: {
    type: Object,
    default: null,
  },
  sprintRight: {
    type: Object,
    default: null,
  },
  allProjectSprints: {
    type: Array,
    default: () => [],
  },
  portfolioName: {
    type: String,
    default: 'Portafolio',
  },
  productId: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['close'])

const schemaStore = useSchemaCatalogStore()

const leftSprintId = ref('')
const rightSprintId = ref('')
const onlyDifferencesMode = ref(false)
const taskSearchQuery = ref('')

// Estados de acordeones colapsables (cerrados por defecto)
const isFieldsExpanded = ref(false)
const isDevelopersExpanded = ref(false)
const isTasksExpanded = ref(false)

const downloadedFeedback = ref(false)
let downloadTimer = null

const selectableSprints = computed(() => {
  const list = Array.isArray(props.allProjectSprints) ? props.allProjectSprints : []
  return list.filter((s) => s && s.id)
})

function syncSelectedPairFromProps() {
  leftSprintId.value = String(props.sprintLeft?.id || '').trim()
  rightSprintId.value = String(props.sprintRight?.id || '').trim()
}

function handleEscapeKey(event) {
  if (event.key === 'Escape' && props.open) {
    emit('close')
  }
}

watch(
  () => [props.open, props.sprintLeft?.id, props.sprintRight?.id],
  ([isOpen]) => {
    if (isOpen) {
      syncSelectedPairFromProps()
      onlyDifferencesMode.value = false
      taskSearchQuery.value = ''
      isFieldsExpanded.value = false
      isDevelopersExpanded.value = false
      isTasksExpanded.value = false
      downloadedFeedback.value = false
      window.addEventListener('keydown', handleEscapeKey)
    } else {
      window.removeEventListener('keydown', handleEscapeKey)
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleEscapeKey)
  if (downloadTimer) clearTimeout(downloadTimer)
})

const resolvedLeftEntity = computed(() => {
  if (props.sprintLeft && props.sprintLeft.id === leftSprintId.value) {
    return props.sprintLeft
  }
  return selectableSprints.value.find((s) => s.id === leftSprintId.value) || props.sprintLeft || null
})

const resolvedRightEntity = computed(() => {
  if (props.sprintRight && props.sprintRight.id === rightSprintId.value) {
    return props.sprintRight
  }
  return selectableSprints.value.find((s) => s.id === rightSprintId.value) || props.sprintRight || null
})

const leftSnapshot = computed(() => {
  if (!props.open || !resolvedLeftEntity.value) return null
  return loadSprintParitySnapshotReadOnly(resolvedLeftEntity.value, {
    schemaStore,
    portfolioName: props.portfolioName,
    productId: props.productId,
  })
})

const rightSnapshot = computed(() => {
  if (!props.open || !resolvedRightEntity.value) return null
  return loadSprintParitySnapshotReadOnly(resolvedRightEntity.value, {
    schemaStore,
    portfolioName: props.portfolioName,
    productId: props.productId,
  })
})

const splitComparison = computed(() => {
  if (!leftSnapshot.value || !rightSnapshot.value) return null
  return compareSprintsSplitParity(leftSnapshot.value, rightSnapshot.value)
})

function invertSides() {
  const prevLeft = leftSprintId.value
  leftSprintId.value = rightSprintId.value
  rightSprintId.value = prevLeft
}

function toggleDifferencesMode() {
  onlyDifferencesMode.value = !onlyDifferencesMode.value
}

const semaphoreStyle = computed(() => {
  const state = splitComparison.value?.semaphore?.key
  if (state === PARITY_SEMAPHORE_STATES.FULL_PARITY) {
    return 'border-emerald-400/55 bg-emerald-500/15 text-emerald-100'
  }
  if (state === PARITY_SEMAPHORE_STATES.EXPECTED_VARIATION) {
    return 'border-amber-400/55 bg-amber-500/15 text-amber-100'
  }
  return 'border-rose-500/60 bg-rose-500/15 text-rose-100'
})

// Contadores resumen para las barras de acordeón
const totalFieldDiffsCount = computed(() => {
  const all = splitComparison.value?.alignedFieldStates || []
  return all.filter((f) => f.hasDiff).length
})

const totalKpiDiffsCount = computed(() => {
  const all = splitComparison.value?.alignedKpiRows || []
  return all.filter((k) => k.hasDiff).length
})

const totalDevelopersCount = computed(() => {
  return (splitComparison.value?.alignedDeveloperRows || []).length
})

const totalDeveloperDiffsCount = computed(() => {
  const all = splitComparison.value?.alignedDeveloperRows || []
  return all.filter((d) => d.hasDiff).length
})

const visibleFieldRows = computed(() => {
  const all = splitComparison.value?.alignedFieldStates || []
  return onlyDifferencesMode.value ? all.filter((f) => f.hasDiff) : all
})

const visibleKpiRows = computed(() => {
  const all = splitComparison.value?.alignedKpiRows || []
  return onlyDifferencesMode.value ? all.filter((k) => k.hasDiff) : all
})

const visibleDeveloperRows = computed(() => {
  const all = splitComparison.value?.alignedDeveloperRows || []
  return onlyDifferencesMode.value ? all.filter((d) => d.hasDiff) : all
})

const visibleTaskRows = computed(() => {
  if (!splitComparison.value) return []
  const base = onlyDifferencesMode.value
    ? splitComparison.value.onlyDiffTaskRows
    : splitComparison.value.alignedTaskRows
  const q = taskSearchQuery.value.trim().toLowerCase()
  if (!q) return base
  return base.filter((row) => {
    const idMatch = String(row.taskId || '').toLowerCase().includes(q)
    const titleMatch = String(row.title || '').toLowerCase().includes(q)
    return idMatch || titleMatch
  })
})

function formatSafeFieldOccupancyText(rawText, fallbackRowCount) {
  const str = String(rawText || '')
  if (!str.includes('undefined')) return str
  return str.replace(/\/undefined/g, `/${Number(fallbackRowCount || 0)}`)
}

function getFieldStateBadgeClass(state) {
  if (state === COLUMN_AUDIT_STATES.WITH_DATA) {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
  }
  if (state === COLUMN_AUDIT_STATES.EMPTY) {
    return 'border-amber-400/45 bg-amber-500/15 text-amber-200'
  }
  return 'border-rose-500/45 bg-rose-500/15 text-rose-200'
}

function getDeltaBadgeClass(tone) {
  if (tone === 'emerald') {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
  }
  if (tone === 'amber') {
    return 'border-amber-400/55 bg-amber-500/20 text-amber-200'
  }
  return 'border-rose-500/60 bg-rose-500/20 text-rose-200'
}

function getTaskTypePillClass(shortType) {
  if (shortType === 'Bug') {
    return 'border-rose-500/45 bg-rose-500/15 text-rose-200'
  }
  if (shortType === 'Épica') {
    return 'border-amber-400/45 bg-amber-500/15 text-amber-200'
  }
  if (shortType === 'HU') {
    return 'border-[#22D3EE]/45 bg-[#22D3EE]/15 text-[#22D3EE]'
  }
  return 'border-slate-600 bg-slate-800 text-slate-100'
}

function downloadSplitMarkdownFile() {
  if (!splitComparison.value) return
  const markdown = buildTwoPartSplitMarkdownReport(splitComparison.value, {
    portfolioName: props.portfolioName,
  })
  const slugify = (str) =>
    String(str || 'sprint')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32)
  const fileName = `auditoria-paridad-${slugify(splitComparison.value.left.name)}-vs-${slugify(splitComparison.value.right.name)}.md`
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)

  downloadedFeedback.value = true
  if (downloadTimer) clearTimeout(downloadTimer)
  downloadTimer = setTimeout(() => {
    downloadedFeedback.value = false
  }, 2500)
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-md animate-fade-in"
      @mousedown.self="emit('close')"
    >
      <div
        class="relative w-[95vw] max-w-[1600px] max-h-[92vh] flex flex-col rounded-2xl border border-slate-700/90 bg-[#090d16] shadow-[0_0_90px_rgba(0,0,0,0.95)] text-white overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="Comparador Panorámico A/B en Ventana Dividida"
      >
        <!-- ================================================================ -->
        <!-- CABECERA CON SEMÁFORO GLOBAL Y CONTROLES PRINCIPALES             -->
        <!-- ================================================================ -->
        <header class="border-b border-slate-800 bg-[#0d1320] px-6 py-3.5 space-y-3 shrink-0">
          <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div class="flex items-center gap-3 flex-wrap min-w-0">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE]">
                <FlaskConical class="h-5 w-5" />
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <h2 class="text-lg sm:text-xl font-medium tracking-tight text-slate-100">
                    Comparativa A/B de Sprints · Ventana Dividida
                  </h2>
                  <span class="rounded-lg border border-[#A3E635]/40 bg-[#A3E635]/15 px-3 py-0.5 text-sm font-medium text-[#A3E635]">
                    {{ portfolioName }}
                  </span>
                </div>
                <p class="text-sm font-normal text-slate-400">
                  Auditoría paralela 50% / 50% en memoria de solo lectura (Parte 1 vs. Parte 2).
                </p>
              </div>
            </div>

            <!-- Barra de Acciones -->
            <div class="flex items-center gap-2.5 flex-wrap shrink-0">
              <button
                type="button"
                :disabled="!splitComparison"
                class="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition active:scale-95 disabled:opacity-40"
                :class="
                  onlyDifferencesMode
                    ? 'border-amber-400 bg-amber-400 text-black shadow-[0_0_16px_rgba(251,191,36,0.35)]'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-[#22D3EE] hover:text-white'
                "
                @click="toggleDifferencesMode"
              >
                <Filter class="h-4 w-4 shrink-0" />
                <span>
                  {{
                    onlyDifferencesMode
                      ? 'Ver Todos'
                      : `Ver Solo Diferencias (${totalKpiDiffsCount} KPIs · ${splitComparison?.counts?.diffTasksCount ?? 0} Tareas)`
                  }}
                </span>
              </button>

              <button
                type="button"
                :disabled="!splitComparison"
                class="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:border-[#22D3EE] hover:bg-slate-800 hover:text-white active:scale-95 disabled:opacity-40"
                @click="invertSides"
              >
                <ArrowLeftRight class="h-4 w-4 text-[#22D3EE] shrink-0" />
                <span>⇄ Invertir Lados</span>
              </button>

              <!-- Botón Principal Destacado (Verde Lima): Descarga Directa .MD -->
              <button
                type="button"
                :disabled="!splitComparison"
                class="inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition active:scale-95 disabled:opacity-40"
                :class="
                  downloadedFeedback
                    ? 'bg-emerald-400 text-black shadow-[0_0_20px_rgba(52,211,153,0.45)]'
                    : 'bg-[#BBF900] text-black shadow-[0_0_20px_rgba(187,249,0,0.35)] hover:bg-[#00E5FF] hover:shadow-[0_0_24px_rgba(0,229,255,0.65)]'
                "
                @click="downloadSplitMarkdownFile"
              >
                <Check v-if="downloadedFeedback" class="h-4 w-4 stroke-[2.2] shrink-0" />
                <Download v-else class="h-4 w-4 stroke-[2] shrink-0" />
                <span>
                  {{
                    downloadedFeedback
                      ? '✓ Archivo .md Descargado'
                      : '📥 Descargar Markdown Dividido (.md)'
                  }}
                </span>
              </button>

              <button
                type="button"
                class="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-slate-300 transition hover:bg-slate-800 hover:text-white"
                title="Cerrar comparador"
                @click="emit('close')"
              >
                <X class="h-5 w-5" />
              </button>
            </div>
          </div>

          <!-- Semáforo Global (Siempre Visible Arriba) -->
          <div
            v-if="splitComparison"
            class="rounded-xl border px-4 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2"
            :class="semaphoreStyle"
          >
            <span class="text-base font-medium tracking-tight text-slate-100">
              {{ splitComparison.semaphore.label }}
            </span>
            <span class="text-sm font-normal text-slate-300">
              {{ splitComparison.semaphore.reason }}
            </span>
          </div>
        </header>

        <!-- ================================================================ -->
        <!-- CUERPO SINCRONIZADO EN VENTANA DIVIDIDA (50% IZQUIERDA / 50% DER)-->
        <!-- ================================================================ -->
        <div class="flex-1 overflow-y-auto px-6 pb-6 space-y-5">
          <!-- Estado vacío si alguno de los Sprints seleccionados no posee dataset CSV -->
          <div
            v-if="!splitComparison"
            class="mt-6 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-8 text-center space-y-2"
          >
            <p class="text-base font-medium text-slate-200">
              Uno o ambos Sprints seleccionados no cuentan con tareas CSV hidratadas en memoria.
            </p>
            <p class="text-sm font-normal text-slate-400">
              Verifica que ambos Sprints tengan un archivo CSV cargado desde Configurar Sprint o selecciona otro par en los selectores inferiores.
            </p>
            <div class="pt-3 grid grid-cols-1 md:grid-cols-2 gap-4 max-w-3xl mx-auto text-left">
              <div>
                <label class="block text-sm font-normal text-slate-300 mb-1">Sprint Parte 1 (Izquierda):</label>
                <select
                  v-model="leftSprintId"
                  class="w-full h-11 rounded-xl border border-slate-700 bg-slate-950 px-3.5 text-sm font-normal text-slate-200"
                >
                  <option v-for="sp in selectableSprints" :key="`empty-l-${sp.id}`" :value="sp.id">
                    {{ sp.name }}
                  </option>
                </select>
              </div>
              <div>
                <label class="block text-sm font-normal text-slate-300 mb-1">Sprint Parte 2 (Derecha):</label>
                <select
                  v-model="rightSprintId"
                  class="w-full h-11 rounded-xl border border-slate-700 bg-slate-950 px-3.5 text-sm font-normal text-slate-200"
                >
                  <option v-for="sp in selectableSprints" :key="`empty-r-${sp.id}`" :value="sp.id">
                    {{ sp.name }}
                  </option>
                </select>
              </div>
            </div>
          </div>

          <template v-else>
            <!-- ============================================================ -->
            <!-- SIEMPRE VISIBLE ARRIBA: CABECERA PARTE 1 vs PARTE 2          -->
            <!-- ============================================================ -->
            <div class="sticky top-0 z-20 pt-3.5 pb-3 bg-[#090d16]/95 backdrop-blur-md border-b border-slate-800">
              <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <!-- Identidad Columna Izquierda — PARTE 1 -->
                <div class="rounded-2xl border-2 border-[#22D3EE]/65 bg-[#0e1525] p-3.5 space-y-2 shadow-[0_0_24px_rgba(34,211,238,0.12)]">
                  <div class="flex items-center justify-between gap-2 flex-wrap">
                    <span class="rounded-lg bg-[#22D3EE] px-3 py-0.5 text-sm font-medium text-black">
                      PARTE 1 · LADO IZQUIERDO
                    </span>
                    <div class="flex items-center gap-2 flex-wrap">
                      <CsvSchemaBadge
                        :export-type="splitComparison.left.shortFormat"
                        :column-count="splitComparison.left.rawColumnCount"
                      />
                      <span class="rounded-lg bg-slate-800 px-3 py-0.5 text-sm font-mono font-normal text-slate-300">
                        {{ splitComparison.left.rowCount }} filas
                      </span>
                    </div>
                  </div>

                  <select
                    v-if="selectableSprints.length > 2"
                    v-model="leftSprintId"
                    class="w-full h-10 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-medium text-slate-200 focus:border-[#22D3EE] focus:outline-none"
                  >
                    <option v-for="sp in selectableSprints" :key="`sel-l-${sp.id}`" :value="sp.id">
                      {{ formatCleanSprintTitle(sp.name) }}{{ resolveSprintIdentifierBadgeData({ sprint: sp }) ? ` [${resolveSprintIdentifierBadgeData({ sprint: sp }).label}]` : '' }}
                    </option>
                  </select>
                  <div v-else class="flex items-center gap-2 flex-wrap">
                    <h3 class="text-base sm:text-lg font-medium text-slate-200 break-words leading-snug">
                      {{ formatCleanSprintTitle(splitComparison.left.name) }}
                    </h3>
                    <span
                      v-if="resolveSprintIdentifierBadgeData({ sprintName: splitComparison.left.name, exportType: splitComparison.left.shortFormat, columnCount: splitComparison.left.rawColumnCount })"
                      class="inline-flex items-center rounded-lg border border-cyan-400/45 bg-cyan-500/12 px-2 py-0.5 font-mono text-[11px] font-bold text-cyan-200 uppercase"
                    >
                      [{{ resolveSprintIdentifierBadgeData({ sprintName: splitComparison.left.name, exportType: splitComparison.left.shortFormat, columnCount: splitComparison.left.rawColumnCount }).label }}]
                    </span>
                  </div>
                </div>

                <!-- Identidad Columna Derecha — PARTE 2 -->
                <div class="rounded-2xl border-2 border-[#BBF900]/70 bg-[#10181f] p-3.5 space-y-2 shadow-[0_0_24px_rgba(187,249,0,0.12)]">
                  <div class="flex items-center justify-between gap-2 flex-wrap">
                    <span class="rounded-lg bg-[#BBF900] px-3 py-0.5 text-sm font-medium text-black">
                      PARTE 2 · LADO DERECHO
                    </span>
                    <div class="flex items-center gap-2 flex-wrap">
                      <CsvSchemaBadge
                        :export-type="splitComparison.right.shortFormat"
                        :column-count="splitComparison.right.rawColumnCount"
                      />
                      <span class="rounded-lg bg-slate-800 px-3 py-0.5 text-sm font-mono font-normal text-slate-300">
                        {{ splitComparison.right.rowCount }} filas
                      </span>
                      <span
                        v-if="splitComparison.right.rowCount !== splitComparison.left.rowCount"
                        class="rounded-lg border border-rose-500/60 bg-rose-500/20 px-2.5 py-0.5 text-sm font-mono font-medium text-rose-200"
                      >
                        Δ {{ splitComparison.right.rowCount - splitComparison.left.rowCount > 0 ? '+' : '' }}{{ splitComparison.right.rowCount - splitComparison.left.rowCount }} filas
                      </span>
                    </div>
                  </div>

                  <select
                    v-if="selectableSprints.length > 2"
                    v-model="rightSprintId"
                    class="w-full h-10 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-medium text-slate-200 focus:border-[#BBF900] focus:outline-none"
                  >
                    <option v-for="sp in selectableSprints" :key="`sel-r-${sp.id}`" :value="sp.id">
                      {{ formatCleanSprintTitle(sp.name) }}{{ resolveSprintIdentifierBadgeData({ sprint: sp }) ? ` [${resolveSprintIdentifierBadgeData({ sprint: sp }).label}]` : '' }}
                    </option>
                  </select>
                  <div v-else class="flex items-center gap-2 flex-wrap">
                    <h3 class="text-base sm:text-lg font-medium text-slate-200 break-words leading-snug">
                      {{ formatCleanSprintTitle(splitComparison.right.name) }}
                    </h3>
                    <span
                      v-if="resolveSprintIdentifierBadgeData({ sprintName: splitComparison.right.name, exportType: splitComparison.right.shortFormat, columnCount: splitComparison.right.rawColumnCount })"
                      class="inline-flex items-center rounded-lg border border-lime-400/45 bg-lime-500/12 px-2 py-0.5 font-mono text-[11px] font-bold text-lime-200 uppercase"
                    >
                      [{{ resolveSprintIdentifierBadgeData({ sprintName: splitComparison.right.name, exportType: splitComparison.right.shortFormat, columnCount: splitComparison.right.rawColumnCount }).label }}]
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <!-- ============================================================ -->
            <!-- SIEMPRE VISIBLE ARRIBA: KPIS CALCULADOS Y CONTEOS DEL SPRINT -->
            <!-- ============================================================ -->
            <section class="space-y-2.5">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <h4 class="text-base font-medium uppercase tracking-wider text-slate-300">
                  2. KPIs Calculados y Conteos del Sprint ({{ visibleKpiRows.length }}/{{ splitComparison.alignedKpiRows.length }})
                </h4>
                <span class="text-sm font-normal text-slate-400">
                  Alineación directa fila por fila · Badge Δ en Parte 2 indica variación respecto a Parte 1
                </span>
              </div>

              <div
                v-if="visibleKpiRows.length === 0"
                class="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-normal text-emerald-300 flex items-center gap-2"
              >
                <CheckCircle2 class="h-4 w-4 shrink-0" />
                <span>Todos los KPIs calculados son 100% idénticos entre Parte 1 y Parte 2.</span>
              </div>

              <div v-else class="space-y-2">
                <div
                  v-for="kpi in visibleKpiRows"
                  :key="`kpi-${kpi.key}`"
                  class="grid grid-cols-1 lg:grid-cols-2 gap-5"
                >
                  <!-- KPI Parte 1 (Izquierda) -->
                  <div class="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-2.5 flex items-center justify-between gap-4">
                    <div class="min-w-0">
                      <div class="text-sm font-medium text-slate-300">{{ kpi.label }}</div>
                      <div class="text-sm font-normal text-slate-400 truncate">{{ kpi.leftSub }}</div>
                    </div>
                    <span class="text-lg font-mono font-normal text-slate-300 shrink-0">
                      {{ kpi.leftDisplay }}
                    </span>
                  </div>

                  <!-- KPI Parte 2 (Derecha + Badge Δ Delta) -->
                  <div
                    class="rounded-xl border px-4 py-2.5 flex items-center justify-between gap-4"
                    :class="
                      !kpi.hasDiff
                        ? 'border-slate-800 bg-slate-900/70'
                        : kpi.deltaTone === 'amber'
                          ? 'border-amber-400/50 bg-amber-500/[0.08]'
                          : 'border-rose-500/55 bg-rose-500/[0.08]'
                    "
                  >
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-sm font-medium text-slate-300">{{ kpi.label }}</span>
                        <span
                          v-if="kpi.hasDiff"
                          class="rounded-lg border px-2.5 py-0.5 text-sm font-mono font-medium"
                          :class="getDeltaBadgeClass(kpi.deltaTone)"
                        >
                          {{ kpi.deltaText }}
                        </span>
                      </div>
                      <div class="text-sm font-normal text-slate-400 truncate">{{ kpi.rightSub }}</div>
                    </div>
                    <span class="text-lg font-mono font-normal text-slate-300 shrink-0">
                      {{ kpi.rightDisplay }}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            <!-- ============================================================ -->
            <!-- ACORDEÓN COLAPSABLE 1: COBERTURA DE CAMPOS OPERATIVOS CSV    -->
            <!-- ============================================================ -->
            <section class="rounded-2xl border border-slate-800 bg-[#0d1320]/80 overflow-hidden">
              <button
                type="button"
                class="w-full cursor-pointer px-4 py-3.5 flex items-center justify-between gap-3 flex-wrap text-left hover:bg-slate-800/40 transition"
                @click="isFieldsExpanded = !isFieldsExpanded"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="font-mono text-sm font-medium text-[#22D3EE] w-4 shrink-0">
                    {{ isFieldsExpanded ? '▼' : '▶' }}
                  </span>
                  <h4 class="text-base font-medium uppercase tracking-wider text-slate-300">
                    1. Cobertura de Campos Operativos del CSV
                  </h4>
                </div>

                <div class="flex items-center gap-2.5 flex-wrap">
                  <span class="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-sm font-mono font-normal text-slate-300">
                    Parte 1: {{ splitComparison.left.presentFields.length }}/15 · Parte 2: {{ splitComparison.right.presentFields.length }}/15
                  </span>
                  <span
                    class="rounded-lg border px-3 py-1 text-sm font-mono font-medium"
                    :class="
                      totalFieldDiffsCount > 0
                        ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    "
                  >
                    {{ totalFieldDiffsCount }} diferencias
                  </span>
                </div>
              </button>

              <div v-if="isFieldsExpanded" class="border-t border-slate-800 p-4 space-y-2">
                <div
                  v-if="visibleFieldRows.length === 0"
                  class="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-normal text-emerald-300 flex items-center gap-2"
                >
                  <CheckCircle2 class="h-4 w-4 shrink-0" />
                  <span>Sin diferencias en la cobertura de campos operativos entre Parte 1 y Parte 2.</span>
                </div>

                <template v-else>
                  <div
                    v-for="fieldRow in visibleFieldRows"
                    :key="`fld-${fieldRow.key}`"
                    class="grid grid-cols-1 lg:grid-cols-2 gap-5"
                  >
                    <!-- Izquierda (Parte 1) -->
                    <div class="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5">
                      <span class="text-sm font-normal text-slate-300">{{ fieldRow.label }}</span>
                      <span
                        class="rounded-lg border px-3 py-0.5 text-sm font-mono font-normal"
                        :class="getFieldStateBadgeClass(fieldRow.leftState)"
                      >
                        {{ formatSafeFieldOccupancyText(fieldRow.leftText, splitComparison.left.rowCount) }}
                      </span>
                    </div>

                    <!-- Derecha (Parte 2) -->
                    <div
                      class="flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5"
                      :class="
                        fieldRow.hasDiff
                          ? 'border-amber-400/45 bg-amber-500/[0.07]'
                          : 'border-slate-800 bg-slate-900/60'
                      "
                    >
                      <div class="flex items-center gap-2 min-w-0">
                        <span class="text-sm font-normal text-slate-300 truncate">{{ fieldRow.label }}</span>
                        <span
                          v-if="fieldRow.hasDiff"
                          class="rounded-md border border-amber-400/55 bg-amber-500/20 px-2 py-0.5 text-sm font-mono font-medium text-amber-200 shrink-0"
                        >
                          Δ Cobertura
                        </span>
                      </div>
                      <span
                        class="rounded-lg border px-3 py-0.5 text-sm font-mono font-normal shrink-0"
                        :class="getFieldStateBadgeClass(fieldRow.rightState)"
                      >
                        {{ formatSafeFieldOccupancyText(fieldRow.rightText, splitComparison.right.rowCount) }}
                      </span>
                    </div>
                  </div>
                </template>
              </div>
            </section>

            <!-- ============================================================ -->
            <!-- ACORDEÓN COLAPSABLE 2: DISTRIBUCIÓN DE CARGA POR DEV         -->
            <!-- ============================================================ -->
            <section class="rounded-2xl border border-slate-800 bg-[#0d1320]/80 overflow-hidden">
              <button
                type="button"
                class="w-full cursor-pointer px-4 py-3.5 flex items-center justify-between gap-3 flex-wrap text-left hover:bg-slate-800/40 transition"
                @click="isDevelopersExpanded = !isDevelopersExpanded"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="font-mono text-sm font-medium text-[#22D3EE] w-4 shrink-0">
                    {{ isDevelopersExpanded ? '▼' : '▶' }}
                  </span>
                  <h4 class="text-base font-medium uppercase tracking-wider text-slate-300">
                    3. Distribución de Carga por Desarrollador
                  </h4>
                </div>

                <div class="flex items-center gap-2.5 flex-wrap">
                  <span class="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-sm font-mono font-normal text-slate-300">
                    {{ totalDevelopersCount }} desarrolladores
                  </span>
                  <span
                    class="rounded-lg border px-3 py-1 text-sm font-mono font-medium"
                    :class="
                      totalDeveloperDiffsCount > 0
                        ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    "
                  >
                    {{ totalDeveloperDiffsCount }} con diferencias
                  </span>
                </div>
              </button>

              <div v-if="isDevelopersExpanded" class="border-t border-slate-800 p-4 space-y-2">
                <div
                  v-if="visibleDeveloperRows.length === 0"
                  class="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-normal text-emerald-300 flex items-center gap-2"
                >
                  <CheckCircle2 class="h-4 w-4 shrink-0" />
                  <span>Sin variaciones en la distribución por desarrollador entre Parte 1 y Parte 2.</span>
                </div>

                <template v-else>
                  <div
                    v-for="devRow in visibleDeveloperRows"
                    :key="`dev-${devRow.key}`"
                    class="grid grid-cols-1 lg:grid-cols-2 gap-5"
                  >
                    <!-- Dev Parte 1 -->
                    <div class="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
                      <span class="text-sm font-medium text-slate-300">{{ devRow.developer }}</span>
                      <div class="flex items-center gap-2.5 text-sm font-mono font-normal text-slate-400 flex-wrap">
                        <span><span class="font-medium text-slate-300">{{ devRow.left.totalTasks }}</span> tareas</span>
                        <span class="text-slate-600">·</span>
                        <span class="text-[#22D3EE] font-medium">{{ devRow.left.progressPercent }}%</span>
                        <span class="text-slate-600">·</span>
                        <span class="text-rose-300">{{ devRow.left.bugsCount }} Bugs</span>
                        <template v-if="splitComparison.left.isWebSquad && devRow.left.formattedHours">
                          <span class="text-slate-600">·</span>
                          <span class="text-[#22D3EE]">{{ devRow.left.formattedHours }}</span>
                        </template>
                        <span class="text-slate-600">·</span>
                        <span class="text-[#A3E635] font-medium">{{ devRow.left.netCleanPoints }} pts</span>
                      </div>
                    </div>

                    <!-- Dev Parte 2 -->
                    <div
                      class="rounded-xl border px-4 py-3 flex items-center justify-between gap-3 flex-wrap"
                      :class="
                        !devRow.hasDiff
                          ? 'border-slate-800 bg-slate-900/60'
                          : devRow.deltaTone === 'amber'
                            ? 'border-amber-400/50 bg-amber-500/[0.08]'
                            : 'border-rose-500/55 bg-rose-500/[0.08]'
                      "
                    >
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-sm font-medium text-slate-300">{{ devRow.developer }}</span>
                        <span
                          v-if="devRow.hasDiff"
                          class="rounded-lg border px-2.5 py-0.5 text-sm font-mono font-medium"
                          :class="getDeltaBadgeClass(devRow.deltaTone)"
                        >
                          {{ devRow.deltaSummary }}
                        </span>
                      </div>
                      <div class="flex items-center gap-2.5 text-sm font-mono font-normal text-slate-400 flex-wrap">
                        <span><span class="font-medium text-slate-300">{{ devRow.right.totalTasks }}</span> tareas</span>
                        <span class="text-slate-600">·</span>
                        <span class="text-[#22D3EE] font-medium">{{ devRow.right.progressPercent }}%</span>
                        <span class="text-slate-600">·</span>
                        <span class="text-rose-300">{{ devRow.right.bugsCount }} Bugs</span>
                        <template v-if="splitComparison.right.isWebSquad && devRow.right.formattedHours">
                          <span class="text-slate-600">·</span>
                          <span class="text-[#22D3EE]">{{ devRow.right.formattedHours }}</span>
                        </template>
                        <span class="text-slate-600">·</span>
                        <span class="text-[#A3E635] font-medium">{{ devRow.right.netCleanPoints }} pts</span>
                      </div>
                    </div>
                  </div>
                </template>
              </div>
            </section>

            <!-- ============================================================ -->
            <!-- ACORDEÓN COLAPSABLE 3: DESGLOSE PARALELO DE TAREAS POR ID    -->
            <!-- ============================================================ -->
            <section class="rounded-2xl border border-slate-800 bg-[#0d1320]/80 overflow-hidden">
              <button
                type="button"
                class="w-full cursor-pointer px-4 py-3.5 flex items-center justify-between gap-3 flex-wrap text-left hover:bg-slate-800/40 transition"
                @click="isTasksExpanded = !isTasksExpanded"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="font-mono text-sm font-medium text-[#22D3EE] w-4 shrink-0">
                    {{ isTasksExpanded ? '▼' : '▶' }}
                  </span>
                  <h4 class="text-base font-medium uppercase tracking-wider text-slate-300">
                    4. Desglose Paralelo de Tareas por Task ID
                  </h4>
                </div>

                <div class="flex items-center gap-2.5 flex-wrap">
                  <span class="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-sm font-mono font-normal text-slate-300">
                    {{ splitComparison.counts.totalAlignedTasks }} tareas totales
                  </span>
                  <span
                    class="rounded-lg border px-3 py-1 text-sm font-mono font-medium"
                    :class="
                      splitComparison.counts.diffTasksCount > 0
                        ? 'border-rose-500/55 bg-rose-500/15 text-rose-200'
                        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    "
                  >
                    {{ splitComparison.counts.diffTasksCount }} con diferencias
                  </span>
                </div>
              </button>

              <div v-if="isTasksExpanded" class="border-t border-slate-800 p-4 space-y-3.5">
                <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <p class="text-sm font-normal text-slate-400">
                    Mostrando {{ visibleTaskRows.length }} de {{ splitComparison.counts.totalAlignedTasks }} tareas · Tipo asignado (`Task`, `Bug`, `HU`, `Épica`), Status homologado, Assignee, Parent ID, Complejidad, Fechas y Tags.
                  </p>

                  <div class="relative w-full md:w-80 shrink-0">
                    <Search class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      v-model="taskSearchQuery"
                      type="text"
                      placeholder="Filtrar por Task ID o título..."
                      class="w-full h-10 rounded-xl border border-slate-700 bg-slate-950 pl-10 pr-4 text-sm font-normal text-slate-200 placeholder-slate-500 focus:border-[#22D3EE] focus:outline-none"
                    />
                  </div>
                </div>

                <div
                  v-if="visibleTaskRows.length === 0"
                  class="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-4 text-sm font-normal text-emerald-300 flex items-center gap-2"
                >
                  <CheckCircle2 class="h-4 w-4 shrink-0" />
                  <span>No se encontraron tareas con diferencias para el filtro seleccionado.</span>
                </div>

                <div v-else class="space-y-3">
                  <div
                    v-for="tRow in visibleTaskRows"
                    :key="tRow.rowKey"
                    class="grid grid-cols-1 lg:grid-cols-2 gap-5"
                  >
                    <!-- LADO IZQUIERDO (PARTE 1) -->
                    <div
                      v-if="tRow.left"
                      class="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2.5"
                    >
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <a
                            v-if="tRow.left.clickupUrl"
                            :href="tRow.left.clickupUrl"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-1 font-mono text-sm font-medium text-[#22D3EE] hover:underline mr-2"
                          >
                            <span>#{{ tRow.left.taskId }}</span>
                            <ExternalLink class="h-3.5 w-3.5" />
                          </a>
                          <span v-else class="font-mono text-sm font-medium text-[#22D3EE] mr-2">
                            #{{ tRow.left.taskId }}
                          </span>
                          <span class="text-sm font-medium text-slate-300">
                            {{ tRow.left.title }}
                          </span>
                        </div>

                        <span
                          class="rounded-lg border px-2.5 py-0.5 text-sm font-medium shrink-0"
                          :class="getTaskTypePillClass(tRow.left.shortType)"
                        >
                          {{ tRow.left.shortType }}
                        </span>
                      </div>

                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-sm font-normal text-slate-400">
                        <div><span>Fuente Tipo:</span> <span class="text-slate-300">{{ tRow.left.classificationSource }}</span></div>
                        <div><span>Status:</span> <span class="text-slate-300">{{ tRow.left.statusLabel }} ({{ tRow.left.progressPercent ?? 0 }}%)</span></div>
                        <div><span>Assignee:</span> <span class="text-slate-300">{{ tRow.left.assigneeSummary }}</span></div>
                        <div><span>Parent ID:</span> <span class="text-slate-300">{{ tRow.left.parentSummary }}</span></div>
                        <div><span>Complejidad:</span> <span class="text-slate-300">{{ tRow.left.complexity }} ({{ tRow.left.points }} pts)</span></div>
                        <div><span>Fechas:</span> <span class="text-slate-300">{{ tRow.left.datesSummary }}</span></div>
                        <div class="sm:col-span-2"><span>Tags:</span> <span class="text-slate-300">{{ tRow.left.tagsSummary }}</span></div>
                      </div>
                    </div>

                    <div
                      v-else
                      class="rounded-xl border border-dashed border-rose-500/50 bg-rose-500/10 p-4 flex items-center justify-center text-sm font-medium text-rose-200"
                    >
                      — Tarea #{{ tRow.taskId }} ausente en Parte 1 (Solo existe en Parte 2) —
                    </div>

                    <!-- LADO DERECHO (PARTE 2 + BADGES Δ DELTA) -->
                    <div
                      v-if="tRow.right"
                      class="rounded-xl border p-4 space-y-2.5"
                      :class="
                        !tRow.hasDiff
                          ? 'border-slate-800 bg-slate-900/70'
                          : tRow.hasCriticalDiscrepancy
                            ? 'border-rose-500/55 bg-rose-500/[0.07]'
                            : 'border-amber-400/50 bg-amber-500/[0.06]'
                      "
                    >
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <a
                            v-if="tRow.right.clickupUrl"
                            :href="tRow.right.clickupUrl"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-1 font-mono text-sm font-medium text-[#BBF900] hover:underline mr-2"
                          >
                            <span>#{{ tRow.right.taskId }}</span>
                            <ExternalLink class="h-3.5 w-3.5" />
                          </a>
                          <span v-else class="font-mono text-sm font-medium text-[#BBF900] mr-2">
                            #{{ tRow.right.taskId }}
                          </span>
                          <span class="text-sm font-medium text-slate-300">
                            {{ tRow.right.title }}
                          </span>
                        </div>

                        <span
                          class="rounded-lg border px-2.5 py-0.5 text-sm font-medium shrink-0"
                          :class="getTaskTypePillClass(tRow.right.shortType)"
                        >
                          {{ tRow.right.shortType }}
                        </span>
                      </div>

                      <!-- Badges Δ de variaciones frente a la Parte 1 -->
                      <div v-if="tRow.diffBadges.length > 0" class="flex flex-wrap gap-1.5">
                        <span
                          v-for="(badge, bIdx) in tRow.diffBadges"
                          :key="`${tRow.rowKey}-b-${bIdx}`"
                          class="rounded-lg border px-2.5 py-0.5 text-sm font-mono font-medium"
                          :class="getDeltaBadgeClass(badge.tone)"
                        >
                          {{ badge.label }}
                        </span>
                      </div>

                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-sm font-normal text-slate-400">
                        <div><span>Fuente Tipo:</span> <span class="text-slate-300">{{ tRow.right.classificationSource }}</span></div>
                        <div><span>Status:</span> <span class="text-slate-300">{{ tRow.right.statusLabel }} ({{ tRow.right.progressPercent ?? 0 }}%)</span></div>
                        <div><span>Assignee:</span> <span class="text-slate-300">{{ tRow.right.assigneeSummary }}</span></div>
                        <div><span>Parent ID:</span> <span class="text-slate-300">{{ tRow.right.parentSummary }}</span></div>
                        <div><span>Complejidad:</span> <span class="text-slate-300">{{ tRow.right.complexity }} ({{ tRow.right.points }} pts)</span></div>
                        <div><span>Fechas:</span> <span class="text-slate-300">{{ tRow.right.datesSummary }}</span></div>
                        <div class="sm:col-span-2"><span>Tags:</span> <span class="text-slate-300">{{ tRow.right.tagsSummary }}</span></div>
                      </div>
                    </div>

                    <div
                      v-else
                      class="rounded-xl border border-dashed border-rose-500/50 bg-rose-500/10 p-4 flex items-center justify-center text-sm font-medium text-rose-200"
                    >
                      — Tarea #{{ tRow.taskId }} ausente en Parte 2 (Solo existe en Parte 1) —
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>
