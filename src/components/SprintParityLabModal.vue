<script setup>
/**
 * ============================================================================
 * Componente Temporal QA: SprintParityLabModal.vue
 * Ruta: src/components/SprintParityLabModal.vue
 * Descripción:
 *   Modal de Laboratorio QA 100% modular y de SOLO LECTURA en memoria para
 *   auditar la paridad A/B entre 2 Sprints cargados en el sistema (ej. CSV con
 *   "TODAS LAS COLUMNAS" vs. "SOLO COLUMNAS VISIBLES").
 *
 *   FÁCIL DESMONTAJE:
 *   - No modifica stores globales, `localStorage` ni Firestore.
 *   - Toda la lógica analítica reside en `src/utils/sprintParityComparator.js`.
 * ============================================================================
 */

import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  FileSpreadsheet,
  FlaskConical,
  Search,
  ShieldCheck,
  X,
} from 'lucide-vue-next'
import { usePortfolioStore } from '@/presentation/stores/portfolioStore.js'
import { useSprintsStore } from '@/presentation/stores/sprintsStore.js'
import { useSchemaCatalogStore } from '@/state/useSchemaCatalogStore.js'
import {
  PARITY_SEMAPHORE_STATES,
  buildParityMarkdownReport,
  compareSprintsParity,
  loadSprintParitySnapshotReadOnly,
  resolveAvailableSprintsForParity,
} from '@/utils/sprintParityComparator.js'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  initialSprintId: {
    type: String,
    default: '',
  },
  initialProductId: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['close'])

const portfolioStore = usePortfolioStore()
const sprintsStore = useSprintsStore()
const schemaStore = useSchemaCatalogStore()

const selectedSprintIdA = ref('')
const selectedSprintIdB = ref('')
/** Filtro rápido: 'ONLY_INCONGRUENCES' (por defecto) | 'ALL_CROSSED' */
const viewFilterMode = ref('ONLY_INCONGRUENCES')
const searchQuery = ref('')
const copiedFeedback = ref(false)
let copyFeedbackTimer = null

const availableSprints = computed(() => {
  return resolveAvailableSprintsForParity({
    sprints: sprintsStore.sprints,
    projects: portfolioStore.projects,
    schemaStore,
  })
})

/**
 * Inicializa automáticamente el par A/B al abrir el modal priorizando el Sprint
 * actual como Base (A) y otro Sprint del mismo portafolio (idealmente con distinto
 * formato de exportación CSV) como Comparado (B).
 */
function initializeDefaultSelection() {
  const list = availableSprints.value
  if (list.length === 0) {
    selectedSprintIdA.value = ''
    selectedSprintIdB.value = ''
    return
  }

  const preferredA =
    list.find((item) => item.id === props.initialSprintId) ||
    list.find((item) => item.productId === props.initialProductId) ||
    list[0]

  selectedSprintIdA.value = preferredA.id

  const others = list.filter((item) => item.id !== preferredA.id)
  if (others.length === 0) {
    selectedSprintIdB.value = preferredA.id
    return
  }

  const samePortfolioDifferentFormat = others.find(
    (item) =>
      item.productId === preferredA.productId &&
      item.shortFormat !== preferredA.shortFormat
  )
  const samePortfolioAny = others.find(
    (item) => item.productId === preferredA.productId
  )
  const anyDifferentFormat = others.find(
    (item) => item.shortFormat !== preferredA.shortFormat
  )

  selectedSprintIdB.value = (
    samePortfolioDifferentFormat ||
    samePortfolioAny ||
    anyDifferentFormat ||
    others[0]
  ).id
}

function handleKeydown(event) {
  if (event.key === 'Escape' && props.open) {
    emit('close')
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      viewFilterMode.value = 'ONLY_INCONGRUENCES'
      searchQuery.value = ''
      copiedFeedback.value = false
      initializeDefaultSelection()
      window.addEventListener('keydown', handleKeydown)
    } else {
      window.removeEventListener('keydown', handleKeydown)
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
  if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer)
})

const selectedOptionA = computed(() =>
  availableSprints.value.find((s) => s.id === selectedSprintIdA.value) || null
)

const selectedOptionB = computed(() =>
  availableSprints.value.find((s) => s.id === selectedSprintIdB.value) || null
)

const snapshotA = computed(() => {
  if (!props.open || !selectedOptionA.value) return null
  return loadSprintParitySnapshotReadOnly(selectedOptionA.value, { schemaStore })
})

const snapshotB = computed(() => {
  if (!props.open || !selectedOptionB.value) return null
  return loadSprintParitySnapshotReadOnly(selectedOptionB.value, { schemaStore })
})

const parityReport = computed(() => {
  if (!snapshotA.value || !snapshotB.value) return null
  return compareSprintsParity(snapshotA.value, snapshotB.value)
})

function swapSelectedSprints() {
  const prevA = selectedSprintIdA.value
  selectedSprintIdA.value = selectedSprintIdB.value
  selectedSprintIdB.value = prevA
}

const normalizedQuery = computed(() => searchQuery.value.trim().toLowerCase())

function matchesTaskSearch(item) {
  const q = normalizedQuery.value
  if (!q) return true
  const idStr = String(item?.taskId || '').toLowerCase()
  const titleStr = String(item?.title || '').toLowerCase()
  return idStr.includes(q) || titleStr.includes(q)
}

const filteredClassificationItems = computed(() => {
  const items = parityReport.value?.classificationSummary?.items || []
  return items.filter(matchesTaskSearch)
})

const filteredFieldDiffItems = computed(() => {
  const items = parityReport.value?.fieldDiffSummary?.items || []
  return items.filter(matchesTaskSearch)
})

const filteredCrossedTasks = computed(() => {
  if (!parityReport.value) return []
  const source =
    viewFilterMode.value === 'ONLY_INCONGRUENCES'
      ? parityReport.value.incongruentCrossedTasks
      : parityReport.value.allCrossedTasks
  return source.filter(matchesTaskSearch)
})

const semaphoreBannerClasses = computed(() => {
  const state = parityReport.value?.semaphore?.key
  if (state === PARITY_SEMAPHORE_STATES.FULL_PARITY) {
    return 'border-emerald-400/55 bg-emerald-500/12 text-emerald-200'
  }
  if (state === PARITY_SEMAPHORE_STATES.EXPECTED_VARIATION) {
    return 'border-amber-400/55 bg-amber-500/12 text-amber-100'
  }
  return 'border-rose-500/60 bg-rose-500/12 text-rose-100'
})

function getKpiStatusPill(status) {
  if (status === 'MATCH') {
    return {
      text: '✓ Paridad',
      cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    }
  }
  if (status === 'EXPECTED_META') {
    return {
      text: '≈ Variación Metadato',
      cls: 'border-amber-400/45 bg-amber-400/15 text-amber-200',
    }
  }
  return {
    text: '⚠ Discrepancia',
    cls: 'border-rose-500/50 bg-rose-500/15 text-rose-200',
  }
}

async function copyMarkdownSummary() {
  if (!parityReport.value) return
  const markdown = buildParityMarkdownReport(parityReport.value)
  try {
    await navigator.clipboard.writeText(markdown)
    copiedFeedback.value = true
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer)
    copyFeedbackTimer = setTimeout(() => {
      copiedFeedback.value = false
    }, 2600)
  } catch {
    // Fallback clásico con textarea efímero si el navegador restringe navigator.clipboard
    const ta = document.createElement('textarea')
    ta.value = markdown
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
    copiedFeedback.value = true
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer)
    copyFeedbackTimer = setTimeout(() => {
      copiedFeedback.value = false
    }, 2600)
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-md animate-fade-in"
      @mousedown.self="emit('close')"
    >
      <div
        class="relative w-[96vw] max-w-[1560px] max-h-[92vh] flex flex-col rounded-2xl border border-slate-700/90 bg-[#090d16] shadow-[0_0_80px_rgba(0,0,0,0.95)] text-white overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="Comparador QA de Paridad entre 2 Sprints"
      >
        <!-- ================================================================ -->
        <!-- CABECERA FIJA DEL LABORATORIO QA                                 -->
        <!-- ================================================================ -->
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 bg-[#0d1320] px-6 py-4 shrink-0">
          <div class="flex items-center gap-3 flex-wrap min-w-0">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE]">
              <FlaskConical class="h-5 w-5" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2.5 flex-wrap">
                <h2 class="text-lg sm:text-xl font-extrabold tracking-tight text-white">
                  Laboratorio QA · Comparador de Paridad A/B entre Sprints
                </h2>
                <span class="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-0.5 text-xs font-mono font-bold text-emerald-300">
                  SOLO LECTURA EN MEMORIA
                </span>
              </div>
              <p class="text-xs sm:text-sm text-slate-300">
                Audita conteos, KPIs, clasificación (explícita vs. heurística) y jerarquía entre dos cargas CSV sin alterar datos del sistema.
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2.5 shrink-0 flex-wrap">
            <button
              type="button"
              :disabled="!parityReport"
              class="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-4 py-2 text-xs sm:text-sm font-bold transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
              :class="
                copiedFeedback
                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                  : 'border-[#22D3EE]/60 bg-[#22D3EE]/15 text-white hover:bg-[#22D3EE] hover:text-black'
              "
              @click="copyMarkdownSummary"
            >
              <Check v-if="copiedFeedback" class="h-4 w-4 shrink-0" />
              <ClipboardCopy v-else class="h-4 w-4 shrink-0" />
              <span>{{ copiedFeedback ? '✓ Resumen Markdown Copiado' : 'Copiar Resumen Markdown' }}</span>
            </button>

            <button
              type="button"
              class="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-slate-300 transition hover:bg-slate-800 hover:text-white"
              title="Cerrar comparador QA"
              @click="emit('close')"
            >
              <X class="h-5 w-5" />
            </button>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- CUERPO CON SCROLL ÚNICO LIMPIO                                   -->
        <!-- ================================================================ -->
        <div class="flex-1 overflow-y-auto p-6 space-y-6">
          <!-- Caso sin suficientes Sprints con CSV -->
          <div
            v-if="availableSprints.length === 0"
            class="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center space-y-2"
          >
            <p class="text-base font-bold text-white">
              No se detectaron Sprints con dataset CSV hidratado en memoria.
            </p>
            <p class="text-sm text-slate-300">
              Carga al menos dos Sprints con archivos CSV (por ejemplo: uno con Todas las Columnas y otro con Solo Visibles) para ejecutar la auditoría A/B.
            </p>
          </div>

          <template v-else>
            <!-- ============================================================== -->
            <!-- SELECTOR LADO A LADO: SPRINT BASE (A) vs SPRINT COMPARADO (B)  -->
            <!-- ============================================================== -->
            <div class="grid grid-cols-1 lg:grid-cols-12 items-stretch gap-4">
              <!-- SPRINT BASE (A) -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <span class="text-xs font-mono font-bold uppercase tracking-wider text-[#A3E635]">
                    Sprint Base (A)
                  </span>
                  <div v-if="snapshotA" class="flex items-center gap-2 flex-wrap">
                    <span class="rounded-md border border-[#A3E635]/40 bg-[#A3E635]/15 px-2.5 py-0.5 text-xs font-semibold text-[#A3E635]">
                      {{ snapshotA.portfolioName }}
                    </span>
                    <span class="inline-flex items-center gap-1.5 rounded-full border-2 border-white bg-white/10 px-3 py-0.5 text-xs font-mono font-bold text-white uppercase">
                      <FileSpreadsheet class="h-3.5 w-3.5 shrink-0 text-white" />
                      <span>{{ snapshotA.shortFormat }} • {{ snapshotA.rawColumnCount }} COLS</span>
                    </span>
                    <span class="rounded-md bg-slate-800 px-2.5 py-0.5 text-xs font-mono font-bold text-white">
                      {{ snapshotA.rowCount }} filas
                    </span>
                  </div>
                </div>

                <select
                  v-model="selectedSprintIdA"
                  class="w-full h-11 rounded-xl border border-slate-700 bg-slate-950 px-3.5 text-sm font-semibold text-white focus:border-[#A3E635] focus:outline-none"
                >
                  <option
                    v-for="opt in availableSprints"
                    :key="`opt-a-${opt.id}`"
                    :value="opt.id"
                  >
                    {{ opt.optionLabel }}
                  </option>
                </select>
              </div>

              <!-- BOTÓN CENTRAL INVERTIR A <-> B -->
              <div class="lg:col-span-2 flex items-center justify-center">
                <button
                  type="button"
                  class="w-full lg:w-auto inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-xs sm:text-sm font-bold text-slate-200 transition hover:border-[#22D3EE] hover:bg-slate-800 hover:text-white active:scale-95"
                  title="Intercambiar Sprint Base (A) y Sprint Comparado (B)"
                  @click="swapSelectedSprints"
                >
                  <ArrowLeftRight class="h-4 w-4 text-[#22D3EE]" />
                  <span>Invertir A / B</span>
                </button>
              </div>

              <!-- SPRINT COMPARADO (B) -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <span class="text-xs font-mono font-bold uppercase tracking-wider text-[#22D3EE]">
                    Sprint Comparado (B)
                  </span>
                  <div v-if="snapshotB" class="flex items-center gap-2 flex-wrap">
                    <span class="rounded-md border border-[#22D3EE]/40 bg-[#22D3EE]/15 px-2.5 py-0.5 text-xs font-semibold text-[#22D3EE]">
                      {{ snapshotB.portfolioName }}
                    </span>
                    <span class="inline-flex items-center gap-1.5 rounded-full border-2 border-white bg-white/10 px-3 py-0.5 text-xs font-mono font-bold text-white uppercase">
                      <FileSpreadsheet class="h-3.5 w-3.5 shrink-0 text-white" />
                      <span>{{ snapshotB.shortFormat }} • {{ snapshotB.rawColumnCount }} COLS</span>
                    </span>
                    <span class="rounded-md bg-slate-800 px-2.5 py-0.5 text-xs font-mono font-bold text-white">
                      {{ snapshotB.rowCount }} filas
                    </span>
                  </div>
                </div>

                <select
                  v-model="selectedSprintIdB"
                  class="w-full h-11 rounded-xl border border-slate-700 bg-slate-950 px-3.5 text-sm font-semibold text-white focus:border-[#22D3EE] focus:outline-none"
                >
                  <option
                    v-for="opt in availableSprints"
                    :key="`opt-b-${opt.id}`"
                    :value="opt.id"
                  >
                    {{ opt.optionLabel }}
                  </option>
                </select>
              </div>
            </div>

            <!-- Aviso si seleccionaron el mismo Sprint en ambos lados -->
            <div
              v-if="selectedSprintIdA && selectedSprintIdA === selectedSprintIdB"
              class="rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-2.5 text-xs sm:text-sm text-amber-200 flex items-center gap-2"
            >
              <AlertTriangle class="h-4 w-4 shrink-0 text-amber-400" />
              <span>Estás comparando el mismo Sprint contra sí mismo. Selecciona otro Sprint en (B) para auditar dos exportaciones distintas.</span>
            </div>

            <template v-if="parityReport">
              <!-- ============================================================ -->
              <!-- SEMÁFORO SUPERIOR DE PARIDAD                                 -->
              <!-- ============================================================ -->
              <div
                class="rounded-2xl border p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                :class="semaphoreBannerClasses"
              >
                <div class="space-y-1.5">
                  <div class="text-base sm:text-lg font-extrabold tracking-tight text-white">
                    {{ parityReport.semaphore.label }}
                  </div>
                  <p class="text-sm text-slate-100 leading-relaxed">
                    {{ parityReport.semaphore.reason }}
                  </p>
                </div>

                <div
                  v-if="parityReport.asymmetricMissingColumns.length > 0"
                  class="flex flex-wrap items-center gap-1.5 shrink-0 max-w-xl"
                >
                  <span class="text-xs font-semibold text-slate-300 mr-1">
                    Columnas asimétricas:
                  </span>
                  <span
                    v-for="col in parityReport.asymmetricMissingColumns"
                    :key="`asym-${col.key}`"
                    class="rounded-lg border border-white/20 bg-black/35 px-2.5 py-1 text-xs font-mono text-white"
                  >
                    {{ col.label }} (sin col. en {{ col.missingIn }})
                  </span>
                </div>
              </div>

              <!-- ============================================================ -->
              <!-- BLOQUE 1: PARIDAD DE KPIS PRINCIPALES (A vs B | DELTA Δ)     -->
              <!-- ============================================================ -->
              <section class="rounded-2xl border border-slate-800 bg-slate-900/50 overflow-hidden">
                <div class="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-5 py-3.5">
                  <h3 class="text-sm sm:text-base font-extrabold uppercase tracking-wider text-white">
                    1. Paridad de KPIs Principales (Lado a Lado A vs B | Delta Δ)
                  </h3>
                  <span class="text-xs font-mono text-slate-300">
                    Delta Δ = Comparado (B) − Base (A)
                  </span>
                </div>

                <div class="overflow-x-auto">
                  <table class="w-full text-left border-collapse">
                    <thead>
                      <tr class="border-b border-slate-800 bg-slate-950/60 text-xs font-mono uppercase tracking-wider text-slate-300">
                        <th class="py-3 px-5">Indicador / KPI</th>
                        <th class="py-3 px-4 text-[#A3E635]">Sprint Base (A)</th>
                        <th class="py-3 px-4 text-[#22D3EE]">Sprint Comparado (B)</th>
                        <th class="py-3 px-4">Delta (Δ)</th>
                        <th class="py-3 px-5 text-right">Diagnóstico</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-800/70 text-sm">
                      <tr
                        v-for="kpi in parityReport.kpiParityRows"
                        :key="kpi.key"
                        class="hover:bg-white/[0.02]"
                      >
                        <td class="py-3 px-5 font-semibold text-white">
                          {{ kpi.label }}
                        </td>
                        <td class="py-3 px-4">
                          <div class="font-mono font-bold text-white text-base">
                            {{ kpi.displayA }}
                          </div>
                          <div v-if="kpi.subA" class="text-xs text-slate-400">
                            {{ kpi.subA }}
                          </div>
                        </td>
                        <td class="py-3 px-4">
                          <div class="font-mono font-bold text-white text-base">
                            {{ kpi.displayB }}
                          </div>
                          <div v-if="kpi.subB" class="text-xs text-slate-400">
                            {{ kpi.subB }}
                          </div>
                        </td>
                        <td class="py-3 px-4 font-mono font-bold text-base">
                          <span
                            :class="
                              kpi.status === 'MATCH'
                                ? 'text-emerald-300'
                                : kpi.status === 'EXPECTED_META'
                                  ? 'text-amber-300'
                                  : 'text-rose-300'
                            "
                          >
                            {{ kpi.deltaFormatted }}
                          </span>
                        </td>
                        <td class="py-3 px-5 text-right">
                          <span
                            class="inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-semibold"
                            :class="getKpiStatusPill(kpi.status).cls"
                          >
                            {{ getKpiStatusPill(kpi.status).text }}
                          </span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <!-- ============================================================ -->
              <!-- BLOQUE 2: CUADRE DE FILAS Y PRESENCIA                        -->
              <!-- ============================================================ -->
              <section class="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 space-y-4">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h3 class="text-sm sm:text-base font-extrabold uppercase tracking-wider text-white">
                    2. Cuadre de Filas y Presencia
                  </h3>
                  <div class="flex flex-wrap items-center gap-2 text-xs font-mono">
                    <span class="rounded-lg bg-slate-800 px-3 py-1 text-slate-200">
                      Cruzadas por Task ID: <strong class="text-white">{{ parityReport.presenceSummary.matchedByIdCount }}</strong>
                    </span>
                    <span
                      v-if="parityReport.presenceSummary.matchedByTitleCount > 0"
                      class="rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-amber-200"
                    >
                      Cruzadas por Título: <strong>{{ parityReport.presenceSummary.matchedByTitleCount }}</strong>
                    </span>
                    <span
                      class="rounded-lg border px-3 py-1 font-bold"
                      :class="
                        parityReport.presenceSummary.onlyInACount === 0
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          : 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                      "
                    >
                      Solo en A (Faltan en B): {{ parityReport.presenceSummary.onlyInACount }}
                    </span>
                    <span
                      class="rounded-lg border px-3 py-1 font-bold"
                      :class="
                        parityReport.presenceSummary.onlyInBCount === 0
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          : 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                      "
                    >
                      Solo en B (Faltan en A): {{ parityReport.presenceSummary.onlyInBCount }}
                    </span>
                  </div>
                </div>

                <div
                  v-if="
                    parityReport.presenceSummary.onlyInACount === 0 &&
                    parityReport.presenceSummary.onlyInBCount === 0
                  "
                  class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-300 flex items-center gap-2"
                >
                  <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>100% de cuadre de presencia: todas las filas de A ({{ parityReport.presenceSummary.rowsInA }}) tienen su contraparte exacta en B ({{ parityReport.presenceSummary.rowsInB }}).</span>
                </div>

                <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <!-- Tareas presentes en A pero faltantes en B -->
                  <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-rose-300">
                      Presentes en Base (A) · Faltantes en (B) ({{ parityReport.presenceSummary.onlyInA.length }})
                    </h4>
                    <p v-if="parityReport.presenceSummary.onlyInA.length === 0" class="text-xs text-slate-400">
                      Ninguna fila faltante en B.
                    </p>
                    <ul v-else class="space-y-1.5">
                      <li
                        v-for="row in parityReport.presenceSummary.onlyInA"
                        :key="`only-a-${row.taskId}-${row.title}`"
                        class="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-slate-100 flex items-center justify-between gap-2"
                      >
                        <div class="min-w-0">
                          <span class="font-mono font-bold text-rose-300 mr-1.5">#{{ row.taskId }}</span>
                          <span class="font-medium text-white">{{ row.title }}</span>
                        </div>
                        <span class="shrink-0 rounded bg-black/40 px-2 py-0.5 font-mono text-slate-300">
                          {{ row.categoryLabel }} · {{ row.statusLabel }}
                        </span>
                      </li>
                    </ul>
                  </div>

                  <!-- Tareas presentes en B pero faltantes en A -->
                  <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-rose-300">
                      Presentes en Comparado (B) · Faltantes en (A) ({{ parityReport.presenceSummary.onlyInB.length }})
                    </h4>
                    <p v-if="parityReport.presenceSummary.onlyInB.length === 0" class="text-xs text-slate-400">
                      Ninguna fila faltante en A.
                    </p>
                    <ul v-else class="space-y-1.5">
                      <li
                        v-for="row in parityReport.presenceSummary.onlyInB"
                        :key="`only-b-${row.taskId}-${row.title}`"
                        class="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-slate-100 flex items-center justify-between gap-2"
                      >
                        <div class="min-w-0">
                          <span class="font-mono font-bold text-rose-300 mr-1.5">#{{ row.taskId }}</span>
                          <span class="font-medium text-white">{{ row.title }}</span>
                        </div>
                        <span class="shrink-0 rounded bg-black/40 px-2 py-0.5 font-mono text-slate-300">
                          {{ row.categoryLabel }} · {{ row.statusLabel }}
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
              </section>

              <!-- ============================================================ -->
              <!-- BARRA DE FILTRO RÁPIDO PARA TAREAS CRUZADAS (BLOQUES 3 Y 4)  -->
              <!-- ============================================================ -->
              <div class="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-[#0d1320] p-4">
                <div class="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    class="cursor-pointer rounded-xl border px-4 py-2 text-xs sm:text-sm font-bold transition"
                    :class="
                      viewFilterMode === 'ONLY_INCONGRUENCES'
                        ? 'border-[#A3E635] bg-[#A3E635] text-black shadow-[0_0_16px_rgba(163,230,53,0.28)]'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                    "
                    @click="viewFilterMode = 'ONLY_INCONGRUENCES'"
                  >
                    Solo Incongruencias ({{ parityReport.incongruentCrossedTasks.length }})
                  </button>

                  <button
                    type="button"
                    class="cursor-pointer rounded-xl border px-4 py-2 text-xs sm:text-sm font-bold transition"
                    :class="
                      viewFilterMode === 'ALL_CROSSED'
                        ? 'border-[#22D3EE] bg-[#22D3EE] text-black shadow-[0_0_16px_rgba(34,211,238,0.28)]'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                    "
                    @click="viewFilterMode = 'ALL_CROSSED'"
                  >
                    Todas las Tareas Cruzadas ({{ parityReport.allCrossedTasks.length }})
                  </button>
                </div>

                <div class="relative w-full md:w-80">
                  <Search class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    v-model="searchQuery"
                    type="text"
                    placeholder="Buscar por Task ID o título..."
                    class="w-full h-10 rounded-xl border border-slate-700 bg-slate-950 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:border-[#22D3EE] focus:outline-none"
                  />
                </div>
              </div>

              <!-- ============================================================ -->
              <!-- BLOQUE 3: INCONGRUENCIAS DE CLASIFICACIÓN (OFICIAL VS HEUR.) -->
              <!-- ============================================================ -->
              <section class="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 space-y-3.5">
                <div class="flex items-center justify-between gap-3 flex-wrap">
                  <h3 class="text-sm sm:text-base font-extrabold uppercase tracking-wider text-white">
                    3. Incongruencias de Clasificación — Oficial vs. Heurística ({{ filteredClassificationItems.length }})
                  </h3>
                  <div class="flex items-center gap-2 text-xs font-mono">
                    <span class="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-rose-200 font-bold">
                      Críticas (Alteran KPI): {{ parityReport.classificationSummary.macroMismatchCount }}
                    </span>
                    <span class="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-amber-200">
                      Subtipo HU/Task: {{ parityReport.classificationSummary.subtypeOnlyCount }}
                    </span>
                  </div>
                </div>

                <div
                  v-if="filteredClassificationItems.length === 0"
                  class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-300 flex items-center gap-2"
                >
                  <ShieldCheck class="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>0 incongruencias de clasificación entre ambos Sprints para el filtro actual.</span>
                </div>

                <div v-else class="overflow-x-auto rounded-xl border border-slate-800">
                  <table class="w-full text-left border-collapse">
                    <thead>
                      <tr class="border-b border-slate-800 bg-slate-950/80 text-xs font-mono uppercase tracking-wider text-slate-300">
                        <th class="py-2.5 px-4">Task ID</th>
                        <th class="py-2.5 px-4">Tarea</th>
                        <th class="py-2.5 px-4 text-[#A3E635]">Clasificación en A</th>
                        <th class="py-2.5 px-4 text-[#22D3EE]">Clasificación en B</th>
                        <th class="py-2.5 px-4 text-right">Impacto</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-800/70 text-sm">
                      <tr
                        v-for="item in filteredClassificationItems"
                        :key="`cls-${item.taskId}`"
                        class="hover:bg-white/[0.02]"
                      >
                        <td class="py-2.5 px-4 font-mono font-bold text-white whitespace-nowrap">
                          <a
                            v-if="item.clickupUrl"
                            :href="item.clickupUrl"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-1 text-[#22D3EE] hover:underline"
                          >
                            <span>#{{ item.taskId }}</span>
                            <ExternalLink class="h-3 w-3" />
                          </a>
                          <span v-else>#{{ item.taskId }}</span>
                        </td>
                        <td class="py-2.5 px-4 text-white font-medium max-w-md">
                          {{ item.title }}
                        </td>
                        <td class="py-2.5 px-4">
                          <span class="font-semibold text-white">{{ item.categoryA }}</span>
                          <span class="block text-xs text-slate-400">{{ item.originA }}</span>
                        </td>
                        <td class="py-2.5 px-4">
                          <span class="font-semibold text-white">{{ item.categoryB }}</span>
                          <span class="block text-xs text-slate-400">{{ item.originB }}</span>
                        </td>
                        <td class="py-2.5 px-4 text-right whitespace-nowrap">
                          <span
                            class="inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-semibold"
                            :class="
                              item.severity === 'CRITICAL'
                                ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                                : 'border-amber-400/45 bg-amber-400/15 text-amber-200'
                            "
                          >
                            {{ item.severityLabel }}
                          </span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <!-- ============================================================ -->
              <!-- BLOQUE 4: DIFERENCIAS DE CAMPOS Y JERARQUÍA / MATRIZ CRUZADA -->
              <!-- ============================================================ -->
              <section class="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 space-y-3.5">
                <div class="flex items-center justify-between gap-3 flex-wrap">
                  <h3 class="text-sm sm:text-base font-extrabold uppercase tracking-wider text-white">
                    {{
                      viewFilterMode === 'ONLY_INCONGRUENCES'
                        ? `4. Diferencias de Campos y Jerarquía por Tarea (${filteredFieldDiffItems.length})`
                        : `4. Matriz Completa de Tareas Cruzadas A vs B (${filteredCrossedTasks.length})`
                    }}
                  </h3>
                  <div class="flex items-center gap-2 text-xs font-mono">
                    <span class="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-rose-200 font-bold">
                      Discrepancias directas: {{ parityReport.fieldDiffSummary.unexpectedCount }}
                    </span>
                    <span class="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-amber-200">
                      Por columna omitida: {{ parityReport.fieldDiffSummary.expectedMetadataCount }}
                    </span>
                  </div>
                </div>

                <!-- MODO A: SOLO INCONGRUENCIAS DE CAMPOS Y JERARQUÍA -->
                <template v-if="viewFilterMode === 'ONLY_INCONGRUENCES'">
                  <div
                    v-if="filteredFieldDiffItems.length === 0"
                    class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-300 flex items-center gap-2"
                  >
                    <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-400" />
                    <span>0 diferencias de Status, Assignee, Parent ID, Complejidad, Fechas o Tags para el filtro actual.</span>
                  </div>

                  <div v-else class="space-y-2.5">
                    <div
                      v-for="taskDiff in filteredFieldDiffItems"
                      :key="`fdiff-${taskDiff.taskId}`"
                      class="rounded-xl border p-4 space-y-2.5"
                      :class="
                        taskDiff.hasUnexpectedFieldDiff
                          ? 'border-rose-500/40 bg-rose-500/[0.06]'
                          : 'border-slate-800 bg-slate-950/60'
                      "
                    >
                      <div class="flex items-center justify-between gap-3 flex-wrap">
                        <div class="flex items-center gap-2.5 min-w-0">
                          <a
                            v-if="taskDiff.clickupUrl"
                            :href="taskDiff.clickupUrl"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-1 font-mono text-sm font-bold text-[#22D3EE] hover:underline shrink-0"
                          >
                            <span>#{{ taskDiff.taskId }}</span>
                            <ExternalLink class="h-3.5 w-3.5" />
                          </a>
                          <span v-else class="font-mono text-sm font-bold text-[#22D3EE] shrink-0">
                            #{{ taskDiff.taskId }}
                          </span>
                          <span class="text-sm font-semibold text-white truncate">
                            {{ taskDiff.title }}
                          </span>
                        </div>

                        <span
                          class="rounded-lg border px-2.5 py-0.5 text-xs font-semibold"
                          :class="
                            taskDiff.hasUnexpectedFieldDiff
                              ? 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                              : 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                          "
                        >
                          {{
                            taskDiff.hasUnexpectedFieldDiff
                              ? 'Discrepancia de Dato'
                              : 'Esperado por Columna Ausente'
                          }}
                        </span>
                      </div>

                      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                        <div
                          v-for="(diff, dIdx) in taskDiff.diffs"
                          :key="`${taskDiff.taskId}-d-${dIdx}`"
                          class="rounded-lg border border-slate-800 bg-slate-900/90 px-3 py-2 text-xs space-y-1"
                        >
                          <div class="flex items-center justify-between gap-2">
                            <span class="font-bold text-slate-200">{{ diff.field }}</span>
                            <span
                              class="text-xs font-mono"
                              :class="diff.isExpectedMetadata ? 'text-amber-300' : 'text-rose-300'"
                            >
                              {{ diff.isExpectedMetadata ? 'Col. omitida' : 'Difiere' }}
                            </span>
                          </div>
                          <div class="text-slate-300">
                            <span class="text-[#A3E635] font-mono">A:</span> {{ diff.valueA }}
                          </div>
                          <div class="text-slate-300">
                            <span class="text-[#22D3EE] font-mono">B:</span> {{ diff.valueB }}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </template>

                <!-- MODO B: TODAS LAS TAREAS CRUZADAS -->
                <template v-else>
                  <div class="overflow-x-auto rounded-xl border border-slate-800">
                    <table class="w-full text-left border-collapse">
                      <thead>
                        <tr class="border-b border-slate-800 bg-slate-950/80 text-xs font-mono uppercase tracking-wider text-slate-300">
                          <th class="py-2.5 px-4">Task ID</th>
                          <th class="py-2.5 px-4">Tarea</th>
                          <th class="py-2.5 px-4">Categoría (A ↔ B)</th>
                          <th class="py-2.5 px-4">Status (A ↔ B)</th>
                          <th class="py-2.5 px-4">Observaciones de Campos / Jerarquía</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-slate-800/70 text-sm">
                        <tr
                          v-for="row in filteredCrossedTasks"
                          :key="`all-${row.taskId}`"
                          class="hover:bg-white/[0.02]"
                        >
                          <td class="py-2.5 px-4 font-mono font-bold text-white whitespace-nowrap">
                            #{{ row.taskId }}
                          </td>
                          <td class="py-2.5 px-4 text-white font-medium max-w-sm">
                            {{ row.title }}
                          </td>
                          <td class="py-2.5 px-4 text-xs">
                            <span class="text-white font-semibold">{{ row.categoryA }}</span>
                            <span class="text-slate-500 mx-1">↔</span>
                            <span
                              class="font-semibold"
                              :class="row.hasMacroTypeDiff ? 'text-rose-300' : row.hasGranularTypeDiff ? 'text-amber-200' : 'text-emerald-300'"
                            >
                              {{ row.categoryB }}
                            </span>
                          </td>
                          <td class="py-2.5 px-4 text-xs">
                            <span class="text-slate-200">{{ row.statusA }}</span>
                            <span class="text-slate-500 mx-1">↔</span>
                            <span :class="row.statusA !== row.statusB ? 'text-rose-300 font-bold' : 'text-emerald-300'">
                              {{ row.statusB }}
                            </span>
                          </td>
                          <td class="py-2.5 px-4 text-xs">
                            <span
                              v-if="!row.hasAnyIncongruence"
                              class="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-300 font-semibold"
                            >
                              ✓ 100% Paridad
                            </span>
                            <div v-else class="flex flex-wrap gap-1.5">
                              <span
                                v-for="(fd, idx) in row.fieldDiffs"
                                :key="`${row.taskId}-chip-${idx}`"
                                class="rounded-md border px-2 py-0.5"
                                :class="
                                  fd.isExpectedMetadata
                                    ? 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                                    : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                                "
                              >
                                {{ fd.field }}: {{ fd.valueA }} → {{ fd.valueB }}
                              </span>
                            </div>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </template>
              </section>
            </template>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>
