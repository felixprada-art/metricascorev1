<script setup>
/**
 * ============================================================================
 * Componente: PortfolioWeeklySummaryModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Lámina Ejecutiva Semanal · Portafolio EPIC (Hito #26.1 + #26.2 Unificado):
 *     - Tema oscuro EPIC (#0b111e, acentos lima #a3e635 y cian #22d3ee).
 *     - Banda ejecutiva global superior con Avance Actual y Referencia de cortes
 *       anteriores separada (sin restas globales engañosas entre ciclos).
 *     - Cuadrícula simétrica 2×2 ocultando equipos con 0 sprints cargados.
 *     - Selectores amplios sin truncar ("SPRINT EN PANTALLA" y "SPRINT ANTERIOR
 *       DE REFERENCIA") con bloqueo estricto anti-inversión temporal.
 *     - Dos barras etiquetadas y separadas ("Actual · Sprint" y "Anterior · Sprint")
 *       sin falsas caídas rojas al iniciar un ciclo nuevo.
 *     - Desglose por Responsables + Sin asignar y mini-modal exclusivo para
 *       vincular tablero de ClickUp (cero carga de archivos).
 * ============================================================================
 */

import { computed, nextTick, onMounted, onUnmounted, ref, toRaw, watch } from 'vue'
import { storeToRefs } from 'pinia'
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Bug,
  Calendar,
  Clock,
  ExternalLink,
  GitPullRequest,
  Layers,
  Link2,
  PauseCircle,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from 'lucide-vue-next'
import { usePortfolioStore } from '../stores/portfolioStore.js'
import { useSprintsStore } from '../stores/sprintsStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import {
  WEEKLY_COMPARISON_MODES,
  WEEKLY_CUT_SELECTION_MODES,
  buildPortfolioWeeklyExecutiveReport,
  isUpToDateExecutiveSummary,
  validateClickUpAuditUrl,
} from '../../application/services/PortfolioWeeklyExecutiveService.js'
import PortfolioFixedTooltip, {
  dismissActivePortfolioTooltip,
  hasPinnedPortfolioTooltip,
} from './PortfolioFixedTooltip.vue'

const GLOBAL_HEADING_STORAGE_KEY = 'epic.weeklySummary.globalHeading'
const DEFAULT_GLOBAL_HEADING = 'CONSOLIDADO SEMANAL DE PROYECTOS'
const NO_COMPARE_KEYS = new Set(['', '__none__', '__NONE__'])

function readStoredExecutiveHeading(storageKey, fallbackText) {
  if (typeof window === 'undefined' || !window.localStorage) return fallbackText
  try {
    const saved = String(window.localStorage.getItem(storageKey) || '').trim()
    if (
      !saved ||
      saved === 'CONSOLIDADO EJECUTIVO DEL PORTAFOLIO · CORTE SEMANAL DE ESCUADRAS'
    ) {
      return fallbackText
    }
    return saved
  } catch {
    return fallbackText
  }
}

function writeStoredExecutiveHeading(storageKey, nextText, fallbackText) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    if (!nextText || nextText === fallbackText) {
      window.localStorage.removeItem(storageKey)
    } else {
      window.localStorage.setItem(storageKey, nextText)
    }
  } catch {
    // Fallback silencioso en modo privado
  }
}

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['update:open'])

const portfolioStore = usePortfolioStore()
const sprintsStore = useSprintsStore()
const schemaStore = useSchemaCatalogStore()

const { projects: storeProjects } = storeToRefs(portfolioStore)
const { sprints: storeSprints } = storeToRefs(sprintsStore)

const cutSelectionMode = ref(WEEKLY_CUT_SELECTION_MODES.AUTO)
const comparisonMode = ref(WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT)
const manualOverrides = ref({})

const globalHeading = ref(
  readStoredExecutiveHeading(GLOBAL_HEADING_STORAGE_KEY, DEFAULT_GLOBAL_HEADING)
)
const isEditingGlobalHeading = ref(false)
const headingDraft = ref('')
const globalHeadingInputRef = ref(null)

async function startGlobalHeadingEdit() {
  isEditingGlobalHeading.value = true
  headingDraft.value = globalHeading.value
  await nextTick()
  if (globalHeadingInputRef.value) {
    globalHeadingInputRef.value.focus()
    globalHeadingInputRef.value.select()
  }
}

function commitGlobalHeadingEdit() {
  if (!isEditingGlobalHeading.value) return
  const clean = String(headingDraft.value || '').trim()
  const resolved = clean || DEFAULT_GLOBAL_HEADING
  globalHeading.value = resolved
  writeStoredExecutiveHeading(GLOBAL_HEADING_STORAGE_KEY, resolved, DEFAULT_GLOBAL_HEADING)
  isEditingGlobalHeading.value = false
  headingDraft.value = ''
}

function cancelGlobalHeadingEdit() {
  isEditingGlobalHeading.value = false
  headingDraft.value = ''
}

const linkBoardModal = ref({
  open: false,
  isSaving: false,
  sprintId: '',
  twinSprintIds: [],
  projectName: '',
  sprintLabel: '',
  draftUrl: '',
  error: '',
})

function closeWeeklyModal() {
  if (linkBoardModal.value.open) return
  emit('update:open', false)
}

function closeLinkBoardModal() {
  if (linkBoardModal.value.isSaving) return
  linkBoardModal.value.open = false
  linkBoardModal.value.error = ''
}

function handleGlobalKeydown(event) {
  if (!props.open) return
  if (event.key === 'Escape') {
    if (isEditingGlobalHeading.value) {
      cancelGlobalHeadingEdit()
      return
    }
    if (hasPinnedPortfolioTooltip()) {
      dismissActivePortfolioTooltip()
      return
    }
    if (linkBoardModal.value.open) {
      closeLinkBoardModal()
    } else {
      closeWeeklyModal()
    }
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleGlobalKeydown)
  }
})

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleGlobalKeydown)
  }
})

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      cutSelectionMode.value = WEEKLY_CUT_SELECTION_MODES.AUTO
      manualOverrides.value = {}
      sprintsStore.ensureExecutiveSummariesHydrated()
    }
  },
  { immediate: true }
)

function resolveSprintDatasetReadOnly(sprint) {
  if (!sprint?.id) return null
  const rawMap = toRaw(schemaStore.sprintsDatasetMap)
  const memEntry = rawMap?.[sprint.id]
  if (memEntry && Array.isArray(memEntry.prunedRows) && memEntry.prunedRows.length > 0) {
    return toRaw(memEntry)
  }
  const hydrated = schemaStore.getSprintDatasetById(sprint.id, {
    squadId: sprint.productId,
    productId: sprint.productId,
  })
  return hydrated ? toRaw(hydrated) : null
}

function resolveSprintAuditReadOnly(sprint) {
  if (!sprint) return null
  if (sprint.ingestionAuditSummary) return toRaw(sprint.ingestionAuditSummary)
  const rawMap = toRaw(schemaStore.sprintsDatasetMap)
  return rawMap?.[sprint.id]?.ingestionAudit || null
}

const executiveReport = computed(() => {
  if (!props.open) {
    return {
      squadCards: [],
      globalKpis: {
        hasReferenceHistory: false,
        referenceSummaryLabel: '',
        activeTeamsCount: 0,
        globalProgress: 0,
        symmetricBaseProgress: null,
        totalTasks: 0,
        approvedTasks: 0,
        readyForQaTasks: 0,
        prApprovedTasks: 0,
        inProgressOnlyTasks: 0,
        todoTasks: 0,
        inReviewWithoutPrTasks: 0,
        inReviewDelta: { hasBaseline: false, formatted: '—', tone: 'neutral' },
        blockedTasks: 0,
        pausedTasks: 0,
        rejectedTasks: 0,
        urgentBlockedTasks: 0,
        blockedDelta: { hasBaseline: false, formatted: '—', tone: 'neutral' },
        incompleteFieldsCount: 0,
        incompleteTasksCount: 0,
        globalStatusBreakdown: [],
        globalBarSegments: [],
        allQaMissing: false,
        globalQaSummary: {
          indicator1: {
            displayValue: '0 / 0 · Sin bugs',
            pillText: 'Calidad QA: 0 / 0 · Sin bugs',
            missingOriginField: false,
            badgeLabel: 'Sin bugs',
          },
          indicator2: { displayValue: '0d', missingOriginField: true, badgeLabel: 'Pendiente campo QA' },
          indicator3: { displayValue: '0', missingOriginField: true, badgeLabel: 'Pendiente campo QA' },
        },
      },
    }
  }

  const plainProjects = (storeProjects.value || []).map((p) => toRaw(p))
  const plainSprints = (storeSprints.value || []).map((s) => toRaw(s))
  const activeOverrides =
    cutSelectionMode.value === WEEKLY_CUT_SELECTION_MODES.MANUAL
      ? toRaw(manualOverrides.value)
      : {}

  return buildPortfolioWeeklyExecutiveReport({
    projects: plainProjects,
    sprints: plainSprints,
    comparisonMode: comparisonMode.value,
    manualOverrides: activeOverrides,
    resolveDataset: resolveSprintDatasetReadOnly,
    resolveAudit: resolveSprintAuditReadOnly,
  })
})

const globalKpis = computed(() => executiveReport.value.globalKpis)
const squadCards = computed(() => executiveReport.value.squadCards)

watch(
  () => (props.open ? squadCards.value : []),
  (cards) => {
    if (!props.open || !Array.isArray(cards)) return
    for (const card of cards) {
      const sp = card.currentSprint
      const sum = card.currentSummary
      if (
        sp?.id &&
        sp.hasCsvDataset &&
        isUpToDateExecutiveSummary(sum) &&
        !isUpToDateExecutiveSummary(sp.executiveWeeklySummary)
      ) {
        sprintsStore.backfillSprintExecutiveWeeklySummary(sp.id, sum)
      }
    }
  },
  { immediate: true }
)

function onCutModeSelectChange(event) {
  const nextMode = event.target.value
  cutSelectionMode.value = nextMode
  if (nextMode === WEEKLY_CUT_SELECTION_MODES.AUTO) {
    manualOverrides.value = {}
  }
}

function setComparisonMode(nextCompMode) {
  comparisonMode.value = nextCompMode
  const cleaned = {}
  for (const [pid, ov] of Object.entries(manualOverrides.value)) {
    if (!ov?.currentSprintId && !Object.prototype.hasOwnProperty.call(ov || {}, 'baselineKey')) {
      continue
    }
    const nextEntry = {}
    if (ov.currentSprintId) nextEntry.currentSprintId = ov.currentSprintId
    if (Object.prototype.hasOwnProperty.call(ov, 'baselineKey') && NO_COMPARE_KEYS.has(ov.baselineKey)) {
      nextEntry.baselineKey = ''
    }
    cleaned[pid] = nextEntry
  }
  manualOverrides.value = cleaned
}

function onSquadActualSprintChange(projectId, nextSprintId) {
  cutSelectionMode.value = WEEKLY_CUT_SELECTION_MODES.MANUAL
  const prevOv = manualOverrides.value?.[projectId]
  const hadExplicitBaseline =
    Boolean(prevOv) && Object.prototype.hasOwnProperty.call(prevOv, 'baselineKey')
  const nextEntry = { currentSprintId: nextSprintId }

  if (hadExplicitBaseline && NO_COMPARE_KEYS.has(prevOv.baselineKey)) {
    nextEntry.baselineKey = ''
  } else if (hadExplicitBaseline && prevOv.baselineKey !== `sprint:${nextSprintId}`) {
    nextEntry.baselineKey = prevOv.baselineKey
  }

  manualOverrides.value = {
    ...manualOverrides.value,
    [projectId]: nextEntry,
  }
}

function onSquadBaselineChange(projectId, currentSprintId, nextBaselineKey) {
  cutSelectionMode.value = WEEKLY_CUT_SELECTION_MODES.MANUAL
  manualOverrides.value = {
    ...manualOverrides.value,
    [projectId]: {
      currentSprintId: manualOverrides.value?.[projectId]?.currentSprintId || currentSprintId || '',
      baselineKey: NO_COMPARE_KEYS.has(nextBaselineKey) ? '' : nextBaselineKey,
    },
  }
}

function resetAllSelectionsToAuto() {
  cutSelectionMode.value = WEEKLY_CUT_SELECTION_MODES.AUTO
  manualOverrides.value = {}
}

function openLinkBoardDialog(card) {
  const sp = card.currentSprint
  if (!sp?.id) return

  linkBoardModal.value = {
    open: true,
    isSaving: false,
    sprintId: sp.id,
    twinSprintIds: Array.isArray(sp.twinSprintIds) ? sp.twinSprintIds : [sp.id],
    projectName: card.project.name,
    sprintLabel: sp.fullSelectorLabel || sp.cleanTitle || sp.name,
    draftUrl: sp.clickupUrl || '',
    error: '',
  }
}

async function submitLinkBoardUrl() {
  const ctx = linkBoardModal.value
  if (!ctx.sprintId || ctx.isSaving) return

  const check = validateClickUpAuditUrl(ctx.draftUrl)
  if (!check.valid) {
    linkBoardModal.value.error = check.error
    return
  }

  linkBoardModal.value.isSaving = true
  linkBoardModal.value.error = ''
  try {
    await sprintsStore.updateSprintClickUpUrl(
      ctx.sprintId,
      check.normalizedUrl,
      ctx.twinSprintIds
    )
    linkBoardModal.value.open = false
  } catch (err) {
    linkBoardModal.value.error =
      err?.message || 'No se pudo guardar el enlace del tablero.'
  } finally {
    linkBoardModal.value.isSaving = false
  }
}

function getHealthBadgeClasses(tone) {
  if (tone === 'healthy') {
    return 'border-[#a3e635]/50 bg-[#a3e635]/15 text-[#bef264]'
  }
  if (tone === 'warning') {
    return 'border-amber-400/55 bg-amber-500/15 text-amber-200'
  }
  if (tone === 'risk') {
    return 'border-rose-500/60 bg-rose-500/15 text-rose-200'
  }
  return 'border-slate-700 bg-slate-800/80 text-slate-400'
}

const STATUS_ACTIVE_CLASS_MAP = Object.freeze({
  aprobado: 'ew-status-box--aprobado',
  'listo para qa': 'ew-status-box--qa',
  'pr aprobado': 'ew-status-box--pr',
  'en revision': 'ew-status-box--revision',
  'en progreso': 'ew-status-box--progreso',
  'por hacer': 'ew-status-box--todo',
  pausado: 'ew-status-box--pausado',
  bloqueado: 'ew-status-box--bloqueado',
})

function getStatusBoxClass(statusKey, count) {
  if (!count) return 'ew-status-box--zero'
  return STATUS_ACTIVE_CLASS_MAP[statusKey] || 'ew-status-box--todo'
}

function getAssigneeDotClasses(assignee) {
  if (assignee.blockedCount > 0) return 'bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.7)]'
  if (assignee.progressPct >= 80) return 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.65)]'
  if (assignee.progressPct >= 40) return 'bg-[#22d3ee] shadow-[0_0_6px_rgba(34,211,238,0.6)]'
  return 'bg-amber-400'
}

function getStatusScaleExplanation(statusKey) {
  if (statusKey === 'aprobado') return 'Entregables certificados y finalizados al 100% de la escala oficial.'
  if (statusKey === 'listo para qa') return 'Desarrollo y revisión técnica completados; en validación de calidad (90%).'
  if (statusKey === 'pr aprobado') return 'Revisión de código aprobada, pendiente de pase formal a pruebas (70%).'
  if (statusKey === 'en revision') return 'Atención operativa: entregables en revisión esperando aprobación técnica (50%).'
  if (statusKey === 'en progreso') return 'Entregables con desarrollo activo en curso por el equipo (25%).'
  if (statusKey === 'pausado') return 'Actividad detenida temporalmente por priorización (0%, separada de Bloqueado).'
  if (statusKey === 'bloqueado') return 'Impedimento activo real que frena el avance del entregable (0%, sin mezclar Pausadas).'
  return 'Entregables planificados pendientes por iniciar en el periodo (0%).'
}

function getIncompleteCount(summary) {
  return Number(summary?.incompleteFieldsCount ?? summary?.developerNadCount ?? 0)
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[120] overflow-y-auto bg-[#060a12]/95 backdrop-blur-md animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Resumen Ejecutivo Semanal Portafolio EPIC"
    >
      <div class="ew-modal-shell min-h-screen w-full bg-[#0b111e] text-slate-100">
        <!-- ================================================================ -->
        <!-- CABECERA EJECUTIVA SUPERIOR                                      -->
        <!-- ================================================================ -->
        <header class="sticky top-0 z-30 border-b border-cyan-500/20 bg-[#0b111e]/95 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.55)]">
          <div class="mx-auto flex max-w-[1760px] flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
            <div class="flex items-center gap-3 min-w-0">
              <PortfolioFixedTooltip :pinnable="false" :width="190">
                <button
                  type="button"
                  aria-label="Volver a Portafolios"
                  class="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/90 text-slate-300 transition hover:border-[#22d3ee]/60 hover:text-white"
                  @click="closeWeeklyModal"
                >
                  <ArrowLeft class="h-4 w-4" />
                </button>
                <template #content>
                  <p class="font-semibold text-white text-[11px]">Volver a Portafolios</p>
                </template>
              </PortfolioFixedTooltip>

              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#a3e635]/45 bg-[#a3e635]/10 text-[#a3e635] shadow-[0_0_18px_rgba(163,230,53,0.18)]">
                <BarChart3 class="h-5 w-5" />
              </div>

              <div class="min-w-0">
                <h1 class="text-base font-extrabold tracking-tight text-white sm:text-lg">
                  Resumen Ejecutivo Semanal · Portafolio EPIC
                </h1>
                <p class="text-xs text-slate-300/90">
                  Consolidado gerencial de avance, flujo de entregas y calidad por equipo
                </p>
              </div>
            </div>

            <!-- Controles Ejecutivos -->
            <div class="flex flex-wrap items-center gap-2.5">
              <div class="flex items-center gap-2 rounded-xl border border-slate-700/80 bg-[#0f172a] px-3 py-1.5">
                <label for="weekly-cut-selection-mode" class="sr-only">
                  Modo de selección de corte
                </label>
                <select
                  id="weekly-cut-selection-mode"
                  name="weeklyCutSelectionMode"
                  aria-label="Modo de selección de corte"
                  :value="cutSelectionMode"
                  class="cursor-pointer rounded-lg border border-slate-700 bg-[#090e1a] px-2.5 py-1 text-xs font-semibold text-white focus:border-[#22d3ee] focus:outline-none"
                  @change="onCutModeSelectChange"
                >
                  <option :value="WEEKLY_CUT_SELECTION_MODES.AUTO">Corte Automático</option>
                  <option :value="WEEKLY_CUT_SELECTION_MODES.MANUAL">Selección Manual</option>
                </select>
                <PortfolioFixedTooltip
                  v-if="cutSelectionMode === WEEKLY_CUT_SELECTION_MODES.MANUAL"
                  :pinnable="false"
                  :width="280"
                >
                  <button
                    type="button"
                    aria-label="Restablecer selección automática"
                    class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#22d3ee]/40 bg-[#22d3ee]/10 px-2 py-1 text-[11px] font-semibold text-[#22d3ee] transition hover:bg-[#22d3ee]/20"
                    @click="resetAllSelectionsToAuto"
                  >
                    <RefreshCw class="h-3 w-3" />
                    <span>Automático</span>
                  </button>
                  <template #content>
                    <p class="font-semibold text-[#22d3ee] text-[11px]">
                      Restablecer todos los equipos al último sprint por fechas
                    </p>
                  </template>
                </PortfolioFixedTooltip>
              </div>

              <div
                class="inline-flex items-center rounded-xl border border-slate-700/80 bg-[#090e1a] p-1"
                role="group"
                aria-label="Comparativa temporal"
              >
                <button
                  type="button"
                  class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition"
                  :class="
                    comparisonMode === WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT
                      ? 'bg-[#22d3ee] text-slate-950 shadow-[0_0_14px_rgba(34,211,238,0.35)]'
                      : 'text-slate-300 hover:text-white'
                  "
                  @click="setComparisonMode(WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT)"
                >
                  vs. Sprint Anterior
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition"
                  :class="
                    comparisonMode === WEEKLY_COMPARISON_MODES.VS_PREVIOUS_WEEK
                      ? 'bg-[#a3e635] text-slate-950 shadow-[0_0_14px_rgba(163,230,53,0.35)]'
                      : 'text-slate-300 hover:text-white'
                  "
                  @click="setComparisonMode(WEEKLY_COMPARISON_MODES.VS_PREVIOUS_WEEK)"
                >
                  vs. Semana Anterior
                </button>
              </div>

              <button
                type="button"
                aria-label="Cerrar resumen ejecutivo semanal"
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-200 transition hover:border-rose-500/55 hover:bg-rose-500/15 hover:text-white"
                @click="closeWeeklyModal"
              >
                <X class="h-4 w-4" />
                <span>Cerrar</span>
              </button>
            </div>
          </div>
        </header>

        <!-- ================================================================ -->
        <!-- CUERPO PRINCIPAL DE LA LÁMINA                                    -->
        <!-- ================================================================ -->
        <main class="ew-main-container">
          <!-- Estado vacío general (solo si ningún equipo del portafolio tiene sprints) -->
          <section
            v-if="squadCards.length === 0"
            class="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-[#0f172a]/85 py-20 text-center"
          >
            <div class="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700 bg-slate-900 text-slate-400">
              <Layers class="h-6 w-6" />
            </div>
            <h2 class="text-base font-extrabold text-white">
              Sin entregas registradas en el portafolio
            </h2>
            <p class="mt-1 max-w-md text-xs text-slate-400">
              Aún no existen periodos con actividad registrada para consolidar en el resumen semanal.
            </p>
          </section>

          <template v-else>
            <!-- ============================================================ -->
            <!-- 1. BANNER EJECUTIVO GLOBAL SUPERIOR CON CABECERA EDITABLE    -->
            <!-- ============================================================ -->
            <section
              aria-label="Resumen consolidado del portafolio"
              class="ew-global-banner"
            >
              <!-- Barra de Título Ejecutivo Editable -->
              <div class="ew-global-heading-bar">
                <input
                  v-if="isEditingGlobalHeading"
                  ref="globalHeadingInputRef"
                  v-model="headingDraft"
                  type="text"
                  aria-label="Editar título del consolidado ejecutivo"
                  class="ew-editable-heading-input ew-editable-heading-input--global"
                  @keydown.enter.prevent="commitGlobalHeadingEdit"
                  @keydown.esc.stop.prevent="cancelGlobalHeadingEdit"
                  @blur="commitGlobalHeadingEdit"
                />
                <PortfolioFixedTooltip v-else :pinnable="false" :width="260">
                  <button
                    type="button"
                    class="ew-editable-heading-btn ew-editable-heading-btn--global"
                    aria-label="Personalizar título del consolidado ejecutivo"
                    @click="startGlobalHeadingEdit"
                  >
                    <span>{{ globalHeading }}</span>
                    <span class="ew-edit-pencil-glyph" aria-hidden="true">✎</span>
                  </button>
                  <template #content>
                    <p class="font-semibold text-[#22d3ee] text-[11px]">
                      Haz clic para editar este encabezado de presentación
                    </p>
                  </template>
                </PortfolioFixedTooltip>
              </div>

              <div class="ew-global-banner-grid">
                <!-- Columna Izquierda (270px exactos, contenida en su celda) -->
                <div class="ew-global-left-cell">
                  <PortfolioFixedTooltip fill :width="360">
                    <div class="ew-global-progress-card">
                      <div class="ew-global-progress-card__top">
                        <span class="ew-eyebrow-lime">
                          Avance Global Ponderado
                        </span>
                        <div class="ew-global-kpi-row">
                          <span class="ew-global-pct">
                            {{ globalKpis.globalProgress }}%
                          </span>
                        </div>
                        <p class="ew-global-submeta">
                          {{ globalKpis.approvedTasks }} aprobadas de {{ globalKpis.totalTasks }} entregables ·
                          {{ globalKpis.activeTeamsCount }} {{ globalKpis.activeTeamsCount === 1 ? 'equipo activo' : 'equipos activos' }}
                        </p>
                      </div>

                      <div class="ew-global-progress-card__bottom">
                        <div class="ew-progress-track">
                          <div
                            v-for="seg in globalKpis.globalBarSegments"
                            :key="`glob-seg-${seg.key}`"
                            class="ew-progress-segment"
                            :class="seg.colorClass"
                            :style="{ width: `${seg.widthPct}%` }"
                          />
                        </div>

                        <div class="ew-global-ref-box">
                          <p class="ew-global-ref-text">
                            {{ globalKpis.referenceSummaryLabel }}
                          </p>
                          <div
                            v-if="globalKpis.hasReferenceHistory && globalKpis.symmetricBaseProgress !== null"
                            class="ew-progress-track ew-progress-track--thin"
                          >
                            <div
                              class="ew-progress-segment bg-cyan-400/70"
                              :style="{ width: `${Math.min(100, Math.max(0, globalKpis.symmetricBaseProgress))}%` }"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <template #content>
                      <p class="font-bold text-[#a3e635] mb-1">Avance Actual del Portafolio ({{ globalKpis.globalProgress }}%)</p>
                      <p class="text-slate-200 text-[11px] mb-1">
                        Pondera los {{ globalKpis.totalTasks }} entregables de los {{ globalKpis.activeTeamsCount }} equipos activos según la escala oficial:
                        Aprobado (100%), Listo QA (90%), PR Aprob. (70%), En Revisión (50%) y En Progreso (25%).
                      </p>
                      <p class="text-slate-300 text-[11px]">
                        La referencia histórica se presenta por separado para distinguir entre sprints en ejecución y cierres previos concluidos.
                      </p>
                    </template>
                  </PortfolioFixedTooltip>
                </div>

                <!-- Columna Derecha Compacta sin Huecos Muertos -->
                <div class="ew-global-right-col">
                  <div class="ew-global-statuses-wrap">
                    <div
                      v-if="globalKpis.rejectedTasks > 0"
                      class="ew-section-head justify-end"
                    >
                      <span class="ew-rejected-pill">
                        Rechazado: {{ globalKpis.rejectedTasks }}
                      </span>
                    </div>

                    <div class="ew-global-status-grid">
                      <PortfolioFixedTooltip
                        v-for="stGlobal in globalKpis.globalStatusBreakdown"
                        :key="`glob-box-${stGlobal.key}`"
                        fill
                        :width="290"
                      >
                        <div
                          class="ew-status-box ew-status-box--global"
                          :class="getStatusBoxClass(stGlobal.key, stGlobal.count)"
                        >
                          <span class="ew-status-box__label">
                            {{ stGlobal.shortLabel }}
                          </span>
                          <strong class="ew-status-box__count">
                            {{ stGlobal.count }}
                          </strong>
                          <span class="ew-status-box__pct">
                            {{ stGlobal.pct }}%
                          </span>
                        </div>

                        <template #content>
                          <p class="font-bold text-white mb-0.5">
                            {{ stGlobal.label }} · Peso Oficial {{ stGlobal.weight }}%
                          </p>
                          <p class="font-mono text-[11px] text-[#22d3ee] mb-1">
                            {{ stGlobal.count }} de {{ globalKpis.totalTasks }} entregables ({{ stGlobal.pct }}%)
                          </p>
                          <p class="text-slate-200 text-[11px]">
                            {{ getStatusScaleExplanation(stGlobal.key) }}
                          </p>
                        </template>
                      </PortfolioFixedTooltip>
                    </div>
                  </div>

                  <!-- Separador sutil + 5 Píldoras de Alertas Operativas, Higiene y Calidad QA -->
                  <div class="ew-global-alerts-section">
                    <div class="ew-global-alerts-divider">
                      <span class="ew-global-alerts-eyebrow">
                        ALERTAS OPERATIVAS, HIGIENE DE DATOS Y CALIDAD QA
                      </span>
                      <span class="ew-global-alerts-rule" aria-hidden="true" />
                    </div>

                    <div class="ew-global-alerts-grid">
                      <PortfolioFixedTooltip fill :width="310">
                        <div
                          class="ew-alert-chip"
                          :class="globalKpis.inReviewWithoutPrTasks > 0 ? 'ew-alert-chip--amber' : 'ew-alert-chip--muted'"
                        >
                          <GitPullRequest class="h-3.5 w-3.5 shrink-0" />
                          <span>En revisión sin PR: {{ globalKpis.inReviewWithoutPrTasks }}</span>
                        </div>
                        <template #content>
                          <p class="font-bold text-amber-300 mb-1">Entregables en Revisión sin PR</p>
                          <p class="text-slate-200 text-[11px]">
                            {{ globalKpis.inReviewWithoutPrTasks }} entregable(s) aguardando aprobación técnica para avanzar a pruebas de calidad.
                          </p>
                        </template>
                      </PortfolioFixedTooltip>

                      <PortfolioFixedTooltip fill :width="320">
                        <div
                          class="ew-alert-chip"
                          :class="globalKpis.blockedTasks > 0 ? 'ew-alert-chip--rose' : 'ew-alert-chip--muted'"
                        >
                          <AlertTriangle class="h-3.5 w-3.5 shrink-0" />
                          <span>Bloqueadas: {{ globalKpis.blockedTasks }}</span>
                        </div>
                        <template #content>
                          <p class="font-bold text-rose-300 mb-1">Impedimentos Activos vs. Pausas</p>
                          <p class="text-slate-200 text-[11px]">
                            Bloqueadas reales: <strong>{{ globalKpis.blockedTasks }}</strong>. Tareas en pausa contabilizadas aparte: <strong>{{ globalKpis.pausedTasks }}</strong>.
                          </p>
                        </template>
                      </PortfolioFixedTooltip>

                      <PortfolioFixedTooltip fill :width="280">
                        <div
                          class="ew-alert-chip"
                          :class="globalKpis.pausedTasks > 0 ? 'ew-alert-chip--slate' : 'ew-alert-chip--muted'"
                        >
                          <PauseCircle class="h-3.5 w-3.5 shrink-0" />
                          <span>Pausadas: {{ globalKpis.pausedTasks }}</span>
                        </div>
                        <template #content>
                          <p class="font-bold text-slate-200 mb-1">Tareas Pausadas</p>
                          <p class="text-slate-300 text-[11px]">
                            {{ globalKpis.pausedTasks }} entregable(s) detenido(s) temporalmente por priorización, separados de bloqueos.
                          </p>
                        </template>
                      </PortfolioFixedTooltip>

                      <PortfolioFixedTooltip fill :width="320">
                        <div
                          class="ew-alert-chip"
                          :class="globalKpis.incompleteFieldsCount > 0 ? 'ew-alert-chip--amber' : 'ew-alert-chip--emerald'"
                        >
                          <span>Datos sin completar: {{ globalKpis.incompleteFieldsCount }}</span>
                        </div>
                        <template #content>
                          <p class="font-bold text-amber-300 mb-1">Higiene de Datos en Tablero</p>
                          <p class="text-slate-200 text-[11px]">
                            {{ globalKpis.incompleteFieldsCount }} dato(s) pendiente(s) distribuidos en {{ globalKpis.incompleteTasksCount }} entregable(s) principal(es).
                          </p>
                        </template>
                      </PortfolioFixedTooltip>

                      <PortfolioFixedTooltip fill :width="350">
                        <div class="ew-alert-chip ew-alert-chip--cyan">
                          <Bug class="h-3.5 w-3.5 text-[#22d3ee] shrink-0" />
                          <span>
                            {{ globalKpis.globalQaSummary.indicator1.pillText || `Calidad QA: ${globalKpis.globalQaSummary.indicator1.displayValue}` }}
                          </span>
                        </div>
                        <template #content>
                          <p class="font-bold text-[#22d3ee] mb-1">Consolidado de Indicadores QA</p>
                          <ul class="space-y-0.5 text-[11px] text-slate-200">
                            <li>
                              • Bugs Resueltos:
                              <strong>{{ globalKpis.globalQaSummary.indicator1.displayValue }}</strong>
                              <span v-if="!globalKpis.globalQaSummary.indicator1.isZeroBugs">
                                ({{ globalKpis.globalQaSummary.indicator1.badgeLabel }})
                              </span>
                            </li>
                            <li>• Tiempo Resolución QA: <strong>{{ globalKpis.globalQaSummary.indicator2.displayValue }}</strong> ({{ globalKpis.globalQaSummary.indicator2.badgeLabel }})</li>
                            <li>• Bugs Reabiertos: <strong>{{ globalKpis.globalQaSummary.indicator3.displayValue }}</strong> ({{ globalKpis.globalQaSummary.indicator3.badgeLabel }})</li>
                          </ul>
                        </template>
                      </PortfolioFixedTooltip>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <!-- ============================================================ -->
            <!-- 2. CUADRÍCULA SIMÉTRICA 2×2 DE EQUIPOS ACTIVOS               -->
            <!-- ============================================================ -->
            <section
              aria-label="Tarjetas ejecutivas por equipo activo"
              class="ew-squads-grid"
            >
              <article
                v-for="card in squadCards"
                :key="card.project.id"
                class="ew-squad-card"
              >
                <!-- ======================================================== -->
                <!-- FILA 1: ENCABEZADO (IZQ IDENTIDAD / DER CAJA %)          -->
                <!-- ======================================================== -->
                <div class="ew-card-header">
                  <div class="ew-card-identity">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#22d3ee]/40 bg-[#22d3ee]/10 text-[#22d3ee]">
                      <Layers class="h-4.5 w-4.5" />
                    </div>

                    <h2 class="text-lg font-extrabold tracking-tight text-white">
                      {{ card.project.name }}
                    </h2>

                    <PortfolioFixedTooltip :width="320">
                      <span
                        class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider"
                        :class="getHealthBadgeClasses(card.health.tone)"
                      >
                        <ShieldCheck v-if="card.health.tone === 'healthy'" class="h-3 w-3" />
                        <ShieldAlert v-else-if="card.health.tone === 'risk'" class="h-3 w-3" />
                        <Activity v-else class="h-3 w-3" />
                        <span>{{ card.health.label }}</span>
                      </span>
                      <template #content>
                        <p class="font-bold text-white mb-1">
                          Semáforo Operativo: {{ card.health.label }}
                        </p>
                        <p class="text-slate-200 text-[11px] mb-1">
                          {{ card.health.reason }}
                        </p>
                        <p class="text-slate-400 text-[10px]">
                          Evalúa bloqueos activos y acumulación en revisión sin PR, sin penalizar por campos opcionales vacíos.
                        </p>
                      </template>
                    </PortfolioFixedTooltip>

                    <div class="flex items-center gap-1">
                      <template v-if="card.clickupAudit.hasUrl">
                        <PortfolioFixedTooltip :pinnable="false" :width="300">
                          <a
                            :href="card.clickupAudit.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#22d3ee]/45 bg-[#22d3ee]/12 px-2.5 py-1 text-xs font-bold text-[#67e8f9] transition hover:bg-[#22d3ee] hover:text-slate-950"
                          >
                            <span>Ver Tablero</span>
                            <ExternalLink class="h-3 w-3" />
                          </a>
                          <template #content>
                            <p class="font-bold text-[#22d3ee] mb-0.5">Abrir Tablero de ClickUp</p>
                            <p class="text-[11px] text-slate-300 break-all">{{ card.clickupAudit.url }}</p>
                          </template>
                        </PortfolioFixedTooltip>

                        <PortfolioFixedTooltip :pinnable="false" :width="220">
                          <button
                            type="button"
                            class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-slate-700/85 bg-slate-900/90 text-slate-300 transition hover:border-[#22d3ee]/60 hover:text-white"
                            :aria-label="`Editar enlace del tablero de ${card.project.name}`"
                            @click="openLinkBoardDialog(card)"
                          >
                            <Pencil class="h-3.5 w-3.5" />
                          </button>
                          <template #content>
                            <p class="font-semibold text-white text-[11px]">Editar enlace del tablero</p>
                          </template>
                        </PortfolioFixedTooltip>
                      </template>

                      <PortfolioFixedTooltip v-else :pinnable="false" :width="280">
                        <button
                          type="button"
                          class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-900/90 px-2.5 py-1 text-xs font-bold text-slate-200 transition hover:border-[#22d3ee]/60 hover:text-[#67e8f9]"
                          :aria-label="`Vincular tablero de ${card.project.name}`"
                          @click="openLinkBoardDialog(card)"
                        >
                          <span>Vincular Tablero ↗</span>
                        </button>
                        <template #content>
                          <p class="font-bold text-[#22d3ee] mb-0.5">Vincular Tablero de ClickUp</p>
                          <p class="text-[11px] text-slate-200">
                            Registra el enlace directo al tablero de este sprint para abrirlo en un clic.
                          </p>
                        </template>
                      </PortfolioFixedTooltip>
                    </div>
                  </div>

                  <!-- Marcador Ejecutivo Flexible (1 o 2 Sprints · Conector Neutro → + Radiografía Pineable ⓘ) -->
                  <div
                    class="team-kpi-scoreboard ew-card-kpi-box ew-card-kpi-trigger"
                    :class="{ 'team-kpi-scoreboard--single': !card.hasBaseline || !card.baselineSummary }"
                  >
                    <!-- Columna 1 (Izquierda): Sprint Comparado (solo cuando hay 2 sprints activos) -->
                    <div
                      v-if="card.hasBaseline && card.baselineSummary"
                      class="ew-kpi-col ew-kpi-col--baseline"
                    >
                      <span class="ew-kpi-col__eyebrow ew-kpi-col__eyebrow--muted">
                        {{ card.baselineLabel }} · {{ card.baselineRelationLabel === 'Comparado (Posterior)' ? 'POSTERIOR' : 'ANTERIOR' }}
                      </span>
                      <span class="ew-kpi-col__pct ew-kpi-col__pct--baseline">
                        {{ card.baselineSummary.progress }}%
                      </span>
                      <span class="ew-kpi-col__tasks ew-kpi-col__tasks--baseline">
                        {{ card.baselineSummary.totalTasks }} entregables
                      </span>
                    </div>

                    <!-- Columna 2 (Centro): Conector Neutro (→) + Radiografía Pineable (ⓘ) -->
                    <div
                      v-if="card.hasBaseline && card.baselineSummary"
                      class="ew-kpi-col ew-kpi-col--connector"
                    >
                      <span class="ew-kpi-connector-arrow" aria-hidden="true">→</span>
                      <PortfolioFixedTooltip :width="380">
                        <template #default="{ isPinned }">
                          <button
                            type="button"
                            class="ew-info-pin-btn"
                            :class="{ 'ew-info-pin-btn--pinned': isPinned }"
                            :aria-label="`Radiografía comparativa de ${card.project.name}`"
                          >
                            ⓘ
                          </button>
                        </template>
                        <template #content>
                          <p class="font-bold text-[#a3e635] mb-1">
                            {{ card.comparisonInsight.whyTitle }}
                          </p>
                          <p class="text-[#67e8f9] font-semibold text-[11px] mb-1.5">
                            {{ card.comparisonInsight.volumeComparisonText }}
                          </p>
                          <ul class="space-y-0.5 text-[11px] text-slate-200 border-t border-slate-800 pt-1.5">
                            <li
                              v-for="bucket in card.comparisonInsight.radiographyBuckets || []"
                              :key="`${card.project.id}-conn-${bucket.key}`"
                            >
                              • {{ bucket.label }}: <strong>{{ bucket.count }}</strong> ({{ bucket.pct }}%)
                            </li>
                          </ul>
                          <p class="mt-1.5 border-t border-slate-800 pt-1.5 text-[10.5px] text-slate-300">
                            {{ card.comparisonInsight.informativeNote }}
                          </p>
                        </template>
                      </PortfolioFixedTooltip>
                    </div>

                    <!-- Columna 3 (Derecha / Única en 1 sprint): Sprint Actual + Radiografía Pineable (ⓘ) -->
                    <div class="ew-kpi-col ew-kpi-col--actual">
                      <span class="ew-kpi-col__eyebrow ew-kpi-col__eyebrow--lime">
                        {{ card.currentSprint.shortCodeLabel }} · ACTUAL
                      </span>
                      <div class="ew-kpi-actual-row">
                        <span class="ew-kpi-col__pct ew-kpi-col__pct--actual">
                          {{ card.currentSummary.progress }}%
                        </span>
                        <PortfolioFixedTooltip :width="380">
                          <template #default="{ isPinned }">
                            <button
                              type="button"
                              class="ew-info-pin-btn"
                              :class="{ 'ew-info-pin-btn--pinned': isPinned }"
                              :aria-label="`Radiografía del corte actual de ${card.project.name}`"
                            >
                              ⓘ
                            </button>
                          </template>
                          <template #content>
                            <p class="font-bold text-[#a3e635] mb-1">
                              Radiografía del Corte · {{ card.currentSprint.shortCodeLabel }} ({{ card.currentSummary.progress }}%)
                            </p>
                            <p class="text-slate-300 text-[11px] mb-1.5">
                              Periodo: {{ card.currentDatesLabel }} · {{ card.currentSummary.totalTasks }} entregables evaluados
                            </p>
                            <ul class="space-y-0.5 text-[11px] text-slate-200 border-t border-slate-800 pt-1.5">
                              <li
                                v-for="bucket in card.comparisonInsight.radiographyBuckets || []"
                                :key="`${card.project.id}-act-${bucket.key}`"
                              >
                                • {{ bucket.label }}: <strong>{{ bucket.count }}</strong> ({{ bucket.pct }}%)
                              </li>
                            </ul>
                            <template v-if="card.hasBaseline && card.comparisonInsight.volumeComparisonText">
                              <p class="mt-1.5 border-t border-slate-800 pt-1.5 text-[11px] font-semibold text-[#67e8f9]">
                                {{ card.comparisonInsight.volumeComparisonText }}
                              </p>
                              <p class="mt-0.5 text-[10.5px] text-slate-300">
                                {{ card.comparisonInsight.informativeNote }}
                              </p>
                            </template>
                          </template>
                        </PortfolioFixedTooltip>
                      </div>
                      <span class="ew-kpi-col__tasks ew-kpi-col__tasks--actual">
                        {{ card.currentSummary.totalTasks }} entregables
                      </span>
                    </div>
                  </div>
                </div>

                <!-- ======================================================== -->
                <!-- FILA 2: SELECTORES CRONOLÓGICOS (ANTERIOR → ACTUAL)      -->
                <!-- ======================================================== -->
                <div class="ew-selectors-grid">
                  <!-- Selector Izquierdo: Comparar con · Anterior -->
                  <div class="ew-selector-field">
                    <label
                      :for="`squad-baseline-cut-${card.project.id}`"
                      class="ew-selector-label"
                    >
                      {{
                        comparisonMode === WEEKLY_COMPARISON_MODES.VS_PREVIOUS_WEEK
                          ? 'Comparar con · Corte semanal'
                          : 'Comparar con · Anterior'
                      }}
                    </label>
                    <select
                      :id="`squad-baseline-cut-${card.project.id}`"
                      :name="`squadBaselineCut_${card.project.id}`"
                      :aria-label="`Sprint anterior a comparar de ${card.project.name}`"
                      :value="card.selectedBaselineKey"
                      :disabled="!card.hasPriorCandidates"
                      class="ew-select"
                      :class="card.hasPriorCandidates ? 'ew-select--secondary' : 'ew-select--disabled'"
                      @change="onSquadBaselineChange(card.project.id, card.currentSprint?.id, $event.target.value)"
                    >
                      <option value="">— Sin comparar (Solo 1 sprint) —</option>
                      <option
                        v-for="baseOpt in card.baselineOptions"
                        :key="baseOpt.key"
                        :value="baseOpt.key"
                      >
                        {{ baseOpt.label }}
                      </option>
                    </select>
                  </div>

                  <!-- Selector Derecho: Sprint en Pantalla · Actual -->
                  <div class="ew-selector-field">
                    <label
                      :for="`squad-actual-sprint-${card.project.id}`"
                      class="ew-selector-label ew-selector-label--cyan"
                    >
                      <Calendar class="h-3 w-3 shrink-0" />
                      <span>Sprint en pantalla · Actual</span>
                    </label>
                    <select
                      :id="`squad-actual-sprint-${card.project.id}`"
                      :name="`squadActualSprint_${card.project.id}`"
                      :aria-label="`Sprint en pantalla actual de ${card.project.name}`"
                      :value="card.currentSprint?.id || ''"
                      class="ew-select ew-select--primary"
                      @change="onSquadActualSprintChange(card.project.id, $event.target.value)"
                    >
                      <option
                        v-for="spOpt in card.chronologicalSprintsAsc || card.uniqueSprints"
                        :key="spOpt.id"
                        :value="spOpt.id"
                      >
                        {{ spOpt.selectorOptionLabel || spOpt.leftSelectorLabel || spOpt.fullSelectorLabel }}
                      </option>
                    </select>
                  </div>
                </div>

                <!-- ======================================================== -->
                <!-- FILA 3: BARRAS DE AVANCE ACTUAL Y ANTERIOR (WIDTH 100%)  -->
                <!-- ======================================================== -->
                <div class="ew-bars-stack">
                  <PortfolioFixedTooltip fill :width="330">
                    <div class="ew-bar-card">
                      <div class="ew-bar-card__meta">
                        <span class="font-extrabold text-white">
                          Actual · {{ card.currentSprint.shortCodeLabel }}
                        </span>
                        <span class="font-semibold text-slate-300">
                          {{ card.currentSummary.approvedTasks }} aprobadas de {{ card.currentSummary.totalTasks }} entregables
                        </span>
                      </div>

                      <div class="ew-progress-track">
                        <div
                          v-for="seg in card.barSegments"
                          :key="`${card.project.id}-seg-${seg.key}`"
                          class="ew-progress-segment"
                          :class="seg.colorClass"
                          :style="{ width: `${seg.widthPct}%` }"
                        />
                      </div>
                    </div>

                    <template #content>
                      <p class="font-bold text-white mb-1">
                        Distribución Actual · {{ card.currentSprint.shortCodeLabel }} ({{ card.currentSummary.progress }}%)
                      </p>
                      <ul class="space-y-0.5 text-[11px] text-slate-200">
                        <li v-for="seg in card.barSegments" :key="`tip-${seg.key}`">
                          • {{ seg.label }}: <strong>{{ seg.count }}</strong> ({{ seg.widthPct }}%)
                        </li>
                      </ul>
                    </template>
                  </PortfolioFixedTooltip>

                  <PortfolioFixedTooltip
                    v-if="card.hasBaseline && card.baselineSummary"
                    fill
                    :width="330"
                  >
                    <div class="ew-bar-card ew-bar-card--ref">
                      <div class="ew-bar-card__meta ew-bar-card__meta--ref">
                        <span class="font-bold text-slate-300">
                          {{ card.baselineRelationLabel || 'Anterior' }} · {{ card.baselineTitleWithShortDates }}
                        </span>
                        <span class="font-semibold text-slate-300">
                          Cerró en <strong class="font-mono text-[#67e8f9]">{{ card.baselineSummary.progress }}%</strong>
                          · {{ card.baselineSummary.approvedTasks }} aprobadas de {{ card.baselineSummary.totalTasks }} entregables
                        </span>
                      </div>

                      <div class="ew-progress-track ew-progress-track--ref">
                        <template v-if="card.baselineBarSegments.length > 0">
                          <div
                            v-for="bSeg in card.baselineBarSegments"
                            :key="`${card.project.id}-bseg-${bSeg.key}`"
                            class="ew-progress-segment opacity-80"
                            :class="bSeg.colorClass"
                            :style="{ width: `${bSeg.widthPct}%` }"
                          />
                        </template>
                        <div
                          v-else
                          class="ew-progress-segment bg-cyan-400/75"
                          :style="{ width: `${Math.min(100, Math.max(0, card.baselineSummary.progress))}%` }"
                        />
                      </div>
                    </div>

                    <template #content>
                      <p class="font-bold text-[#67e8f9] mb-1">
                        Referencia Anterior · {{ card.baselineTitleWithShortDates }}
                      </p>
                      <p class="text-slate-200 text-[11px]">
                        Avance final registrado: <strong>{{ card.baselineSummary.progress }}%</strong>
                        ({{ card.baselineSummary.approvedTasks }} aprobadas sobre {{ card.baselineSummary.totalTasks }} entregables).
                      </p>
                    </template>
                  </PortfolioFixedTooltip>
                </div>

                <!-- ======================================================== -->
                <!-- FILA 4: 8 CAJAS DE ESTADO UNIFORMES (3 LÍNEAS LIMPIAS)   -->
                <!-- ======================================================== -->
                <div class="ew-status-section">
                  <div v-if="card.currentSummary.rejectedTasks > 0" class="ew-status-microhead">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Estados del periodo
                    </span>
                    <span class="ew-rejected-pill">
                      Rechazado: {{ card.currentSummary.rejectedTasks }}
                    </span>
                  </div>

                  <div class="ew-team-status-grid">
                    <PortfolioFixedTooltip
                      v-for="st in card.currentSummary.statusBreakdown"
                      :key="`${card.project.id}-st-${st.key}`"
                      fill
                      :width="280"
                    >
                      <div
                        class="ew-status-box"
                        :class="getStatusBoxClass(st.key, st.count)"
                      >
                        <span class="ew-status-box__label">
                          {{ st.shortLabel }}
                        </span>
                        <strong class="ew-status-box__count">
                          {{ st.count }}
                        </strong>
                        <span class="ew-status-box__pct">
                          {{ st.pct }}%
                        </span>
                      </div>

                      <template #content>
                        <p class="font-bold text-white mb-0.5">
                          {{ st.label }} · Peso Oficial {{ st.weight }}%
                        </p>
                        <p class="font-mono text-[11px] text-[#22d3ee] mb-1">
                          {{ st.count }} de {{ card.currentSummary.totalTasks }} entregables ({{ st.pct }}%)
                        </p>
                        <p class="text-slate-200 text-[11px]">
                          {{ getStatusScaleExplanation(st.key) }}
                        </p>
                      </template>
                    </PortfolioFixedTooltip>
                  </div>
                </div>

                <!-- ======================================================== -->
                <!-- FILA 5: RESPONSABLES ELÁSTICO (WIDTH 100% + FLEX: 1)     -->
                <!-- ======================================================== -->
                <div class="ew-assignees-box">
                  <div class="ew-assignees-head">
                    <span class="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-300">
                      <Users class="h-3.5 w-3.5 text-[#22d3ee]" />
                      <span>Responsables</span>
                    </span>
                    <span class="text-[11px] text-slate-400">
                      {{ (card.currentSummary.assigneesSummary || []).length }} integrante(s)
                    </span>
                  </div>

                  <div class="ew-assignees-list">
                    <PortfolioFixedTooltip
                      v-for="person in card.currentSummary.assigneesSummary || []"
                      :key="`${card.project.id}-dev-${person.name}`"
                      :width="270"
                    >
                      <span class="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/85 bg-[#0f182a] px-2.5 py-1 text-xs font-semibold text-slate-100 transition hover:border-[#22d3ee]/50">
                        <span
                          class="h-2 w-2 shrink-0 rounded-full"
                          :class="getAssigneeDotClasses(person)"
                        />
                        <span>{{ person.name }} ({{ person.count }})</span>
                        <span class="text-slate-500">·</span>
                        <strong class="font-mono text-[#bef264]">{{ person.progressPct }}%</strong>
                      </span>

                      <template #content>
                        <p class="font-bold text-white mb-1">{{ person.name }}</p>
                        <ul class="space-y-0.5 text-[11px] text-slate-200 font-mono">
                          <li>• Entregables asignados: {{ person.count }}</li>
                          <li>• Avance ponderado: {{ person.progressPct }}%</li>
                          <li>• Aprobados (100%): {{ person.approvedCount }}</li>
                          <li v-if="person.inCourseCount !== undefined">• En curso / revisión: {{ person.inCourseCount }}</li>
                          <li>• Bloqueados: {{ person.blockedCount }}</li>
                        </ul>
                      </template>
                    </PortfolioFixedTooltip>

                    <PortfolioFixedTooltip
                      v-if="card.currentSummary.unassignedCount > 0"
                      :width="270"
                    >
                      <span class="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/55 bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-200">
                        <span class="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                        <span>Sin asignar ({{ card.currentSummary.unassignedCount }})</span>
                      </span>

                      <template #content>
                        <p class="font-bold text-amber-300 mb-0.5">Entregables sin Responsable</p>
                        <p class="text-[11px] text-slate-200">
                          {{ card.currentSummary.unassignedCount }} entregable(s) del sprint aún no tienen integrante asignado en el tablero.
                        </p>
                      </template>
                    </PortfolioFixedTooltip>

                    <span
                      v-if="!(card.currentSummary.assigneesSummary || []).length && !card.currentSummary.unassignedCount"
                      class="text-xs text-slate-400"
                    >
                      Sin asignaciones registradas en este corte
                    </span>
                  </div>
                </div>

                <!-- ======================================================== -->
                <!-- FILA 6: FRICCIÓN OPERATIVA DE EXTREMO A EXTREMO          -->
                <!-- ======================================================== -->
                <div class="ew-friction-grid">
                  <PortfolioFixedTooltip fill :width="300">
                    <div
                      class="ew-friction-pill"
                      :class="card.currentSummary.inReviewWithoutPrTasks > 0 ? 'ew-alert-chip--amber' : 'ew-alert-chip--muted'"
                    >
                      <GitPullRequest class="h-3 w-3 shrink-0" />
                      <span>{{ card.currentSummary.inReviewWithoutPrTasks }} En revisión sin PR</span>
                    </div>
                    <template #content>
                      <p class="font-bold text-amber-300 mb-1">Entregables en Revisión sin PR</p>
                      <p class="text-slate-200 text-[11px]">
                        {{ card.currentSummary.inReviewWithoutPrTasks }} entregable(s) aguardando aprobación técnica.
                        <span v-if="card.currentSummary.avgReviewWaitDays !== null">
                          Espera media: <strong>{{ card.currentSummary.avgReviewWaitDays }} días</strong>.
                        </span>
                      </p>
                    </template>
                  </PortfolioFixedTooltip>

                  <PortfolioFixedTooltip fill :width="300">
                    <div
                      class="ew-friction-pill"
                      :class="card.currentSummary.blockedTasks > 0 ? 'ew-alert-chip--rose' : 'ew-alert-chip--muted'"
                    >
                      <AlertTriangle class="h-3 w-3 shrink-0" />
                      <span>{{ card.currentSummary.blockedTasks }} Bloqueadas</span>
                    </div>
                    <template #content>
                      <p class="font-bold text-rose-300 mb-1">Tareas Bloqueadas</p>
                      <p class="text-slate-200 text-[11px]">
                        Impedimentos reales activos: <strong>{{ card.currentSummary.blockedTasks }}</strong>
                        (prioridad alta/urgente: {{ card.currentSummary.urgentBlockedTasks }}).
                      </p>
                    </template>
                  </PortfolioFixedTooltip>

                  <PortfolioFixedTooltip fill :width="260">
                    <div
                      class="ew-friction-pill"
                      :class="card.currentSummary.pausedTasks > 0 ? 'ew-alert-chip--slate' : 'ew-alert-chip--muted'"
                    >
                      <PauseCircle class="h-3 w-3 shrink-0" />
                      <span>{{ card.currentSummary.pausedTasks }} Pausadas</span>
                    </div>
                    <template #content>
                      <p class="font-bold text-slate-200 mb-0.5">Tareas Pausadas</p>
                      <p class="text-slate-300 text-[11px]">
                        {{ card.currentSummary.pausedTasks }} entregable(s) detenido(s) por priorización, separados de las tareas bloqueadas.
                      </p>
                    </template>
                  </PortfolioFixedTooltip>

                  <PortfolioFixedTooltip fill :width="340">
                    <div
                      class="ew-friction-pill"
                      :class="getIncompleteCount(card.currentSummary) > 0 ? 'ew-alert-chip--amber' : 'ew-alert-chip--emerald'"
                    >
                      <span>{{ getIncompleteCount(card.currentSummary) }} Datos sin completar</span>
                    </div>
                    <template #content>
                      <p class="font-bold text-amber-300 mb-1">Datos Pendientes en Tablero</p>
                      <ul
                        v-if="(card.currentSummary.incompleteByField || []).length > 0"
                        class="mb-1.5 space-y-0.5 text-[11px] text-amber-100"
                      >
                        <li v-for="fld in card.currentSummary.incompleteByField" :key="fld.key">
                          • {{ fld.label }}: <strong>{{ fld.count }}</strong> pendiente(s)
                        </li>
                      </ul>
                      <p v-else class="text-[11px] text-emerald-300 font-semibold">
                        ✓ Todos los entregables principales tienen sus campos completos.
                      </p>

                      <div
                        v-if="(card.currentSummary.incompleteTasks || []).length > 0"
                        class="mt-1 border-t border-slate-800 pt-1"
                      >
                        <p class="text-[10px] font-bold uppercase text-slate-400 mb-0.5">Entregables afectados:</p>
                        <ul class="space-y-0.5 text-[11px] text-slate-200">
                          <li
                            v-for="tItem in card.currentSummary.incompleteTasks.slice(0, 4)"
                            :key="tItem.taskId"
                            class="truncate"
                          >
                            • {{ tItem.taskName }} ({{ tItem.missingFields.join(', ') }})
                          </li>
                        </ul>
                      </div>
                    </template>
                  </PortfolioFixedTooltip>

                  <PortfolioFixedTooltip v-if="card.appWebHours" fill :width="280">
                    <div class="ew-friction-pill ew-alert-chip--cyan">
                      <Clock class="h-3 w-3 text-[#22d3ee] shrink-0" />
                      <span>Horas: {{ card.appWebHours.formattedNetHours }}</span>
                    </div>
                    <template #content>
                      <p class="font-bold text-[#22d3ee] mb-0.5">Tiempo Registrado · {{ card.project.name }}</p>
                      <p class="text-slate-200 text-[11px]">
                        Esfuerzo neto del periodo: <strong>{{ card.appWebHours.formattedNetHours }}</strong> ({{ card.appWebHours.readyNetHoursPct }}% en entregables listos).
                      </p>
                    </template>
                  </PortfolioFixedTooltip>
                </div>

                <!-- ======================================================== -->
                <!-- FILA 7: 3 CAJAS DE CALIDAD QA (1/3 EXACTOS AL 100%)      -->
                <!-- ======================================================== -->
                <div class="ew-qa-grid">
                  <PortfolioFixedTooltip
                    v-for="qaItem in [
                      card.currentSummary.qaIndicators?.indicator1,
                      card.currentSummary.qaIndicators?.indicator2,
                      card.currentSummary.qaIndicators?.indicator3,
                    ].filter(Boolean)"
                    :key="`${card.project.id}-${qaItem.id}`"
                    fill
                    :width="310"
                  >
                    <div class="ew-qa-box">
                      <div class="ew-qa-box__top">
                        <Bug class="h-3.5 w-3.5 shrink-0 text-[#22d3ee]" />
                        <span class="ew-qa-box__title">{{ qaItem.label }}</span>
                      </div>

                      <div class="ew-qa-box__bottom">
                        <strong
                          class="ew-qa-box__value"
                          :class="{ 'ew-qa-box__value--compact': qaItem.isZeroBugs }"
                        >
                          {{ qaItem.displayValue }}
                        </strong>
                        <span
                          v-if="qaItem.badgeLabel"
                          class="ew-qa-box__badge"
                          :class="qaItem.missingOriginField ? 'ew-qa-box__badge--missing' : 'ew-qa-box__badge--active'"
                        >
                          {{ qaItem.badgeLabel }}
                        </span>
                      </div>
                    </div>

                    <template #content>
                      <p class="font-bold text-[#22d3ee] mb-1">
                        {{ qaItem.label }} ({{ qaItem.displayValue }})
                      </p>
                      <p class="text-slate-200 text-[11px]">
                        {{ qaItem.executiveNote }}
                      </p>
                    </template>
                  </PortfolioFixedTooltip>
                </div>
              </article>
            </section>
          </template>
        </main>
      </div>
    </div>
  </Teleport>

  <!-- ====================================================================== -->
  <!-- MINI-DIÁLOGO EJECUTIVO EXCLUSIVO: VINCULAR TABLERO DE CLICKUP          -->
  <!-- ====================================================================== -->
  <Teleport to="body">
    <div
      v-if="open && linkBoardModal.open"
      class="fixed inset-0 z-[170] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Vincular Tablero de ClickUp"
      @mousedown.self="closeLinkBoardModal"
    >
      <div class="w-full max-w-md rounded-2xl border border-cyan-500/35 bg-[#0d1424] p-5 text-slate-100 shadow-[0_20px_50px_rgba(0,0,0,0.85)]">
        <div class="flex items-start justify-between gap-3 border-b border-slate-800 pb-3.5">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#22d3ee]/45 bg-[#22d3ee]/12 text-[#22d3ee]">
              <Link2 class="h-4.5 w-4.5" />
            </div>
            <div class="min-w-0">
              <h3 class="text-sm font-extrabold text-white">
                Vincular Tablero de ClickUp
              </h3>
              <p class="text-xs text-slate-300">
                <strong class="text-[#a3e635]">{{ linkBoardModal.projectName }}</strong>
                <span class="mx-1 text-slate-500">·</span>
                <span>{{ linkBoardModal.sprintLabel }}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            class="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-400 transition hover:text-white"
            aria-label="Cerrar diálogo de enlace"
            @click="closeLinkBoardModal"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <form class="mt-4 space-y-4" @submit.prevent="submitLinkBoardUrl">
          <div>
            <label
              for="executive-clickup-board-url"
              class="mb-1.5 block text-xs font-bold text-slate-200"
            >
              Enlace del tablero del sprint
            </label>
            <input
              id="executive-clickup-board-url"
              name="executiveClickupBoardUrl"
              aria-label="Enlace del tablero del sprint"
              v-model="linkBoardModal.draftUrl"
              type="url"
              placeholder="https://app.clickup.com/..."
              class="w-full rounded-xl border bg-[#070c16] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1"
              :class="
                linkBoardModal.error
                  ? 'border-rose-500/80 focus:border-rose-500 focus:ring-rose-500/30'
                  : 'border-slate-700 focus:border-[#22d3ee] focus:ring-[#22d3ee]/30'
              "
              @input="linkBoardModal.error = ''"
            />
            <p v-if="linkBoardModal.error" class="mt-1.5 text-[11px] font-semibold text-rose-400">
              {{ linkBoardModal.error }}
            </p>
          </div>

          <div class="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              :disabled="linkBoardModal.isSaving"
              class="cursor-pointer rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
              @click="closeLinkBoardModal"
            >
              Cancelar
            </button>
            <button
              type="submit"
              :disabled="linkBoardModal.isSaving"
              class="cursor-pointer rounded-xl bg-[#a3e635] px-4 py-2 text-xs font-extrabold text-slate-950 shadow-[0_0_16px_rgba(163,230,53,0.3)] transition hover:bg-[#bef264] disabled:opacity-50"
            >
              {{ linkBoardModal.isSaving ? 'Guardando...' : 'Guardar Enlace' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ew-modal-shell,
.ew-modal-shell *,
.ew-modal-shell *::before,
.ew-modal-shell *::after {
  box-sizing: border-box;
}

.ew-main-container {
  max-width: 1760px;
  width: 100%;
  margin: 0 auto;
  padding: 20px 24px 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

/* B. BANNER EJECUTIVO GLOBAL SUPERIOR */
.ew-global-banner {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  padding: 18px 20px 20px;
  border-radius: 16px;
  border: 1px solid rgba(30, 41, 59, 0.95);
  background: rgba(15, 23, 42, 0.96);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
}

.ew-global-heading-bar {
  display: flex;
  align-items: center;
  width: 100%;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(34, 211, 238, 0.18);
}

.ew-global-banner-grid {
  display: grid;
  grid-template-columns: 270px minmax(0, 1fr);
  gap: 18px;
  align-items: stretch;
  width: 100%;
}

.ew-editable-heading-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 2px 6px;
  margin-left: -6px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}

.ew-editable-heading-btn:hover {
  border-color: rgba(34, 211, 238, 0.38);
  background: rgba(15, 23, 42, 0.9);
}

.ew-editable-heading-btn--global {
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: #e2e8f0;
}

.ew-edit-pencil-glyph {
  font-size: 12px;
  line-height: 1;
  color: #22d3ee;
  opacity: 0.78;
}

.ew-editable-heading-btn:hover .ew-edit-pencil-glyph {
  opacity: 1;
}

.ew-editable-heading-input {
  width: 100%;
  max-width: 680px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid rgba(34, 211, 238, 0.68);
  background: #070d19;
  color: #ffffff;
  font-weight: 800;
  letter-spacing: 0.05em;
  outline: none;
  box-shadow: 0 0 14px rgba(34, 211, 238, 0.18);
}

.ew-editable-heading-input--global {
  font-size: 11.5px;
}

.ew-global-left-cell {
  width: 100%;
  min-width: 0;
  display: flex;
}

.ew-global-progress-card {
  width: 100%;
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
  padding: 16px;
  border-radius: 14px;
  border: 1px solid rgba(163, 230, 53, 0.35);
  background: linear-gradient(145deg, #101e2b 0%, #0a1220 100%);
  box-shadow: 0 0 24px rgba(163, 230, 53, 0.08);
  overflow: hidden;
}

.ew-global-progress-card__top {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.ew-eyebrow-lime {
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #a3e635;
}

.ew-global-kpi-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.ew-global-pct {
  font-size: 38px;
  line-height: 1;
  font-weight: 900;
  letter-spacing: -0.02em;
  color: #a3e635;
}

.ew-global-submeta {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
  color: #cbd5e1;
}

.ew-global-progress-card__bottom {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.ew-global-ref-box {
  width: 100%;
  padding: 7px 10px;
  border-radius: 9px;
  border: 1px solid rgba(30, 41, 59, 0.9);
  background: rgba(8, 14, 26, 0.92);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ew-global-ref-text {
  margin: 0;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.3;
  color: #cbd5e1;
}

.ew-global-right-col {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 13px;
}

.ew-global-statuses-wrap {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.ew-global-alerts-section {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ew-global-alerts-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
}

.ew-global-alerts-eyebrow {
  font-size: 9.5px;
  font-weight: 800;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: #94a3b8;
  white-space: nowrap;
}

.ew-global-alerts-rule {
  flex: 1 1 auto;
  height: 1px;
  background: linear-gradient(90deg, rgba(51, 65, 85, 0.85) 0%, rgba(30, 41, 59, 0.25) 100%);
}

.ew-section-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  width: 100%;
}

.ew-section-title {
  font-size: 11px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #cbd5e1;
}

.ew-rejected-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid rgba(251, 146, 60, 0.48);
  background: rgba(249, 115, 22, 0.12);
  color: #fed7aa;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.ew-global-status-grid {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 10px;
  width: 100%;
}

.ew-global-alerts-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
  width: 100%;
}

/* PISTAS MULTICOLOR DE AVANCE (100% ANCHO Y ALTURA EXPLÍCITA) */
.ew-progress-track {
  width: 100%;
  height: 10px;
  display: flex;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.14);
}

.ew-progress-track--ref {
  height: 7px;
}

.ew-progress-track--thin {
  height: 5px;
}

.ew-progress-segment {
  height: 100%;
  display: block;
  flex-shrink: 0;
  transition: width 0.3s ease;
}

/* CAJAS DE ESTADO (SOLO 3 LÍNEAS CENTRADAS + CONTRASTE EN 0) */
.ew-status-box {
  width: 100%;
  height: 100%;
  min-height: 70px;
  padding: 8px 6px;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  text-align: center;
  transition: border-color 0.2s ease, background-color 0.2s ease;
}

.ew-status-box--global {
  min-height: 78px;
  padding: 10px 6px;
  gap: 4px;
}

.ew-status-box__label {
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.15;
  white-space: nowrap;
}

.ew-status-box__count {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 17px;
  font-weight: 900;
  line-height: 1.1;
  color: #f8fafc;
}

.ew-status-box__pct {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.1;
}

.ew-status-box--zero {
  background: #0f172a;
  border: 1px solid rgba(148, 163, 184, 0.18);
  color: #94a3b8;
}

.ew-status-box--zero .ew-status-box__count {
  color: #cbd5e1;
}

.ew-status-box--aprobado {
  background: rgba(16, 185, 129, 0.11);
  border: 1px solid rgba(52, 211, 153, 0.52);
  color: #a7f3d0;
}

.ew-status-box--qa {
  background: rgba(34, 211, 238, 0.11);
  border: 1px solid rgba(34, 211, 238, 0.52);
  color: #67e8f9;
}

.ew-status-box--pr {
  background: rgba(99, 102, 241, 0.12);
  border: 1px solid rgba(129, 140, 248, 0.52);
  color: #c7d2fe;
}

.ew-status-box--revision {
  background: rgba(245, 158, 11, 0.12);
  border: 1px solid rgba(251, 191, 36, 0.55);
  color: #fde68a;
}

.ew-status-box--progreso {
  background: rgba(14, 165, 233, 0.11);
  border: 1px solid rgba(56, 189, 248, 0.5);
  color: #bae6fd;
}

.ew-status-box--todo {
  background: rgba(30, 41, 59, 0.65);
  border: 1px solid rgba(148, 163, 184, 0.42);
  color: #e2e8f0;
}

.ew-status-box--pausado {
  background: rgba(51, 65, 85, 0.35);
  border: 1px solid rgba(148, 163, 184, 0.48);
  color: #e2e8f0;
}

.ew-status-box--bloqueado {
  background: rgba(244, 63, 94, 0.14);
  border: 1px solid rgba(244, 63, 94, 0.6);
  color: #fecdd3;
}

/* PÍLDORAS Y ALERTAS GLOBALES / FRICCIÓN */
.ew-alert-chip,
.ew-friction-pill {
  width: 100%;
  height: 100%;
  min-height: 36px;
  padding: 7px 10px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.2;
  text-align: center;
}

.ew-alert-chip--muted {
  background: #0b1324;
  border: 1px solid rgba(148, 163, 184, 0.18);
  color: #94a3b8;
}

.ew-alert-chip--amber {
  background: rgba(245, 158, 11, 0.13);
  border: 1px solid rgba(251, 191, 36, 0.48);
  color: #fde68a;
}

.ew-alert-chip--rose {
  background: rgba(244, 63, 94, 0.14);
  border: 1px solid rgba(244, 63, 94, 0.55);
  color: #fecdd3;
}

.ew-alert-chip--slate {
  background: rgba(51, 65, 85, 0.45);
  border: 1px solid rgba(148, 163, 184, 0.42);
  color: #e2e8f0;
}

.ew-alert-chip--emerald {
  background: rgba(16, 185, 129, 0.11);
  border: 1px solid rgba(52, 211, 153, 0.38);
  color: #6ee7b7;
}

.ew-alert-chip--cyan {
  background: rgba(34, 211, 238, 0.11);
  border: 1px solid rgba(34, 211, 238, 0.42);
  color: #67e8f9;
}

/* C. CUADRÍCULA SIMÉTRICA 2×2 Y TARJETAS DE EQUIPO NIVELADAS */
.ew-squads-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
  align-items: stretch;
  width: 100%;
}

.ew-squad-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 22px;
  height: 100%;
  width: 100%;
  min-width: 0;
  border-radius: 16px;
  border: 1px solid rgba(30, 41, 59, 0.95);
  background: rgba(15, 23, 42, 0.96);
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.45);
  transition: border-color 0.2s ease;
}

.ew-squad-card:hover {
  border-color: rgba(34, 211, 238, 0.35);
}

/* Fila 1: Encabezado */
.ew-card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  width: 100%;
}

.ew-card-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ew-card-kpi-trigger {
  flex-shrink: 0;
  margin-left: auto;
}

.team-kpi-scoreboard {
  display: grid;
  grid-template-columns: minmax(105px, 1fr) auto minmax(122px, 1fr);
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  min-width: 340px;
  border-radius: 12px;
  background: rgba(15, 23, 42, 0.75);
  border: 1px solid rgba(163, 230, 53, 0.28);
  box-shadow: 0 0 20px rgba(163, 230, 53, 0.07);
  box-sizing: border-box;
}

.team-kpi-scoreboard--single {
  grid-template-columns: minmax(0, 1fr);
  min-width: 168px;
  padding: 10px 16px;
}

.ew-kpi-col {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  white-space: nowrap;
}

.ew-kpi-col--baseline {
  align-items: flex-start;
  text-align: left;
}

.ew-kpi-col--connector {
  border-left: 1px solid rgba(148, 163, 184, 0.16);
  border-right: 1px solid rgba(148, 163, 184, 0.16);
  padding: 2px 12px;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.ew-kpi-connector-arrow {
  font-size: 16px;
  font-weight: 800;
  line-height: 1;
  color: #94a3b8;
}

.ew-kpi-col--actual {
  align-items: flex-start;
  text-align: left;
}

.ew-kpi-actual-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ew-info-pin-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid rgba(34, 211, 238, 0.42);
  background: rgba(15, 23, 42, 0.92);
  color: #67e8f9;
  font-size: 12px;
  font-weight: 800;
  line-height: 1;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.ew-info-pin-btn:hover {
  border-color: #22d3ee;
  background: rgba(34, 211, 238, 0.16);
  color: #ffffff;
}

.ew-info-pin-btn--pinned {
  border-color: #a3e635;
  background: rgba(163, 230, 53, 0.22);
  color: #bef264;
  box-shadow: 0 0 12px rgba(163, 230, 53, 0.35);
}

.ew-kpi-col__eyebrow {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  line-height: 1.15;
  white-space: nowrap;
}

.ew-kpi-col__eyebrow--muted {
  color: #94a3b8;
}

.ew-kpi-col__eyebrow--lime {
  color: #a3e635;
}

.ew-kpi-col__pct {
  font-weight: 800;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ew-kpi-col__pct--baseline {
  font-size: 22px;
  color: #f1f5f9;
}

.ew-kpi-col__pct--empty {
  font-size: 20px;
  color: #475569;
}

.ew-kpi-col__pct--actual {
  font-size: 26px;
  color: #a3e635;
}

.ew-kpi-col__tasks {
  font-size: 11px;
  line-height: 1.2;
  white-space: nowrap;
}

.ew-kpi-col__tasks--baseline {
  color: #64748b;
}

.ew-kpi-col__tasks--actual {
  color: #cbd5e1;
}

.ew-kpi-col__evo-label {
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: #64748b;
  white-space: nowrap;
}

.ew-kpi-col__pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 8px;
  border-radius: 6px;
  border-width: 1px;
  border-style: solid;
  font-size: 11px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: help;
}

.ew-kpi-col__dir-word {
  font-size: 10px;
  color: #94a3b8;
  white-space: nowrap;
}

@media (max-width: 1450px) {
  .ew-card-header {
    flex-wrap: wrap;
  }
}

/* Fila 2: Selectores 50% / 50% */
.ew-selectors-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid rgba(30, 41, 59, 0.9);
  background: #090f1d;
}

.ew-selector-field {
  min-width: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ew-selector-label {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #94a3b8;
}

.ew-selector-label--cyan {
  color: #22d3ee;
}

.ew-select {
  display: block;
  width: 100%;
  min-width: 0;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.3;
  outline: none;
}

.ew-select--primary {
  cursor: pointer;
  font-weight: 700;
  color: #ffffff;
  background: #0d1628;
  border: 1px solid rgba(34, 211, 238, 0.45);
  box-shadow: 0 0 12px rgba(34, 211, 238, 0.08);
}

.ew-select--primary:focus {
  border-color: #22d3ee;
}

.ew-select--secondary {
  cursor: pointer;
  font-weight: 600;
  color: #e2e8f0;
  background: #0d1628;
  border: 1px solid rgba(51, 65, 85, 0.9);
}

.ew-select--secondary:focus {
  border-color: #a3e635;
}

.ew-select--disabled {
  cursor: not-allowed;
  font-weight: 600;
  color: #64748b;
  background: rgba(15, 23, 42, 0.7);
  border: 1px solid rgba(30, 41, 59, 0.95);
}

/* Fila 3: Barras de Avance Actual y Anterior */
.ew-bars-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.ew-bar-card {
  width: 100%;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid rgba(30, 41, 59, 0.92);
  background: #0a101d;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.ew-bar-card--ref {
  padding: 8px 12px;
  background: rgba(8, 13, 24, 0.92);
  border-color: rgba(30, 41, 59, 0.8);
}

.ew-bar-card__meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  width: 100%;
  font-size: 12px;
}

.ew-bar-card__meta--ref {
  font-size: 11px;
}

/* Fila 4: 8 Cajas de Estado Uniformes */
.ew-status-section {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ew-status-microhead {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}

.ew-team-status-grid {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 8px;
  width: 100%;
}

/* Fila 5: Responsables Elástico */
.ew-assignees-box {
  width: 100%;
  flex: 1 1 auto;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid rgba(30, 41, 59, 0.92);
  background: rgba(10, 16, 29, 0.92);
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 8px;
}

.ew-assignees-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.ew-assignees-list {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  width: 100%;
}

/* Fila 6: Fricción Operativa */
.ew-friction-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
  gap: 8px;
  width: 100%;
}

/* Fila 7: 3 Cajas de Calidad QA */
.ew-qa-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
}

.ew-qa-box {
  width: 100%;
  height: 100%;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid rgba(30, 41, 59, 0.95);
  background: #090f1d;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
}

.ew-qa-box__top {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.ew-qa-box__title {
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.25;
  color: #e2e8f0;
}

.ew-qa-box__bottom {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.ew-qa-box__value {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 18px;
  font-weight: 900;
  line-height: 1;
  color: #ffffff;
}

.ew-qa-box__value--compact {
  font-size: 13px;
  font-weight: 700;
  color: #cbd5e1;
}

.ew-qa-box__badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.2;
}

.ew-qa-box__badge--missing {
  border: 1px solid rgba(251, 191, 36, 0.36);
  background: rgba(245, 158, 11, 0.11);
  color: #fde68a;
}

.ew-qa-box__badge--active {
  border: 1px solid rgba(163, 230, 53, 0.42);
  background: rgba(163, 230, 53, 0.12);
  color: #bef264;
}

/* RESPONSIVE BREAKPOINTS */
@media (max-width: 1279px) {
  .ew-squads-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 1023px) {
  .ew-global-banner-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .ew-global-alerts-grid {
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  }
}

@media (max-width: 767px) {
  .ew-main-container {
    padding: 16px;
  }

  .ew-global-status-grid,
  .ew-team-status-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .ew-selectors-grid,
  .ew-qa-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .ew-card-header {
    flex-wrap: wrap;
  }
}
</style>
