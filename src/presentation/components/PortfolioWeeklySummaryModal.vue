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
import PortfolioFlowDonut from './PortfolioFlowDonut.vue'

const ACTIVE_FLOW_SEGMENT_DEFS = Object.freeze([
  { key: 'aprobado', prop: 'approvedTasks', label: 'Aprobado', color: '#34d399' },
  { key: 'listo para qa', prop: 'readyForQaTasks', label: 'Listo QA', color: '#22d3ee' },
  { key: 'pr aprobado', prop: 'prApprovedTasks', label: 'PR Aprob.', color: '#818cf8' },
  { key: 'en revision', prop: 'inReviewWithoutPrTasks', label: 'En Revisión', color: '#fbbf24' },
  { key: 'en progreso', prop: 'inProgressOnlyTasks', label: 'En Progreso', color: '#0ea5e9' },
  { key: 'por hacer', prop: 'todoTasks', label: 'Por Hacer', color: '#64748b' },
  { key: 'rechazado', prop: 'rejectedTasks', label: 'Rechazado', color: '#f97316' },
])

const QA_HOMOLOGATED_CARD_DEFS = Object.freeze([
  {
    slotKey: 'indicator1',
    id: 'qa_1',
    title: 'Bugs Resueltos',
    tooltipLead:
      'Mide cuántos bugs reportados han sido resueltos y aprobados en primera intervención frente a los que requirieron retrabajo.',
  },
  {
    slotKey: 'indicator2',
    id: 'qa_2',
    title: 'Tiempo de Resolución y Complejidad',
    tooltipLead:
      'Mide el tiempo promedio de resolución del desarrollador (Inicio a Fin Desarrollo en el bug) junto con la validación QA, desglosado por complejidad Alta, Media y Baja.',
  },
  {
    slotKey: 'indicator3',
    id: 'qa_3',
    title: 'Reincidencia e Impacto QA',
    tooltipLead:
      'Identifica los bugs reportados reiterativamente y clasifica si comprometen una Funcionalidad, un Flujo o una Regla de Negocio bloqueante para la operación y aprobación de salida del producto.',
  },
])

function getActiveDeliverablesCount(summary) {
  return Number(summary?.activeDeliverablesCount ?? summary?.totalTasks ?? 0)
}

function getActiveFlowSegments(summary) {
  const activeCount = getActiveDeliverablesCount(summary)
  const breakdownList = summary?.statusBreakdown || summary?.globalStatusBreakdown || []
  const countByKey = new Map(breakdownList.map((st) => [st.key, st.count]))

  return ACTIVE_FLOW_SEGMENT_DEFS.map((def) => {
    const directPropVal = summary?.[def.prop]
    const count = Number(
      directPropVal !== undefined ? directPropVal : countByKey.get(def.key) ?? 0
    )
    return {
      key: def.key,
      label: def.label,
      color: def.color,
      count,
      pct: activeCount > 0 ? Math.round((count / activeCount) * 1000) / 10 : 0,
    }
  })
}

function isPendingQaBadge(raw) {
  return (
    Boolean(raw?.missingOriginField) ||
    /pendiente\s+(?:carga|campo)\s+qa/i.test(String(raw?.badgeLabel || ''))
  )
}

function resolveQaBadgeToneClass(raw, isPending) {
  if (isPending) return 'ew-qa-box__badge--neutral'
  if (/retrab|riesgo|reabiert|crític|bloque/i.test(String(raw?.badgeLabel || ''))) {
    return 'ew-qa-box__badge--amber'
  }
  return 'ew-qa-box__badge--active'
}

function getSquadHomologatedQaCards(summary) {
  const qaObj = summary?.qaIndicators || {}
  return QA_HOMOLOGATED_CARD_DEFS.map((spec) => {
    const raw = qaObj[spec.slotKey] || {}
    const isPending = isPendingQaBadge(raw)
    return {
      id: raw.id || spec.id,
      title: spec.title,
      tooltipLead: spec.tooltipLead,
      displayValue: raw.displayValue ?? '—',
      badgeLabel: isPending ? 'Sin datos QA' : raw.badgeLabel ?? '',
      badgeToneClass: resolveQaBadgeToneClass(raw, isPending),
      missingOriginField: Boolean(raw.missingOriginField),
      isZeroBugs: Boolean(raw.isZeroBugs),
      executiveNote: raw.executiveNote || '',
    }
  })
}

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
        activeDeliverablesCount: 0,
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

function resolveHeroDeltaMeta(progressPct, basePct) {
  if (basePct === null) {
    return { deltaText: '', deltaToneClass: 'ew-hero-delta--flat' }
  }
  const diff = Math.round((progressPct - basePct) * 10) / 10
  if (diff > 0) {
    return { deltaText: `+${diff}%`, deltaToneClass: 'ew-hero-delta--up' }
  }
  if (diff < 0) {
    return { deltaText: `${diff}%`, deltaToneClass: 'ew-hero-delta--down' }
  }
  return { deltaText: '0%', deltaToneClass: 'ew-hero-delta--flat' }
}

const globalHeroDisplay = computed(() => {
  const kpis = globalKpis.value || {}
  const progressPct = Number(kpis.globalProgress || 0)
  const activeCount = getActiveDeliverablesCount(kpis)
  const totalCount = Math.max(activeCount, Number(kpis.totalTasks || 0))
  const teamsCount = Number(kpis.activeTeamsCount || 0)
  const basePct =
    typeof kpis.symmetricBaseProgress === 'number' && Number.isFinite(kpis.symmetricBaseProgress)
      ? kpis.symmetricBaseProgress
      : null
  const hasHistory = Boolean(kpis.hasReferenceHistory) && basePct !== null
  const { deltaText, deltaToneClass } = resolveHeroDeltaMeta(progressPct, basePct)

  return {
    progressPct,
    barWidthPct: Math.min(100, Math.max(0, progressPct)),
    activeCount,
    totalCount,
    teamsCount,
    teamsLabel: teamsCount === 1 ? 'escuadra' : 'escuadras',
    hasHistory,
    basePct,
    deltaText,
    deltaToneClass,
    referenceTooltip: String(kpis.referenceSummaryLabel || '').trim(),
  }
})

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

  // Cero auto-swap: conserva lo que el usuario ve a la izquierda (explícito o por defecto).
  // Solo cae a "Sin comparar" si compararía un sprint contra sí mismo.
  const keptBaselineKey = hadExplicitBaseline
    ? prevOv.baselineKey
    : squadCards.value.find((card) => card.project.id === projectId)?.selectedBaselineKey || ''
  const collidesWithCurrent = keptBaselineKey === `sprint:${nextSprintId}`

  manualOverrides.value = {
    ...manualOverrides.value,
    [projectId]: {
      currentSprintId: nextSprintId,
      baselineKey:
        collidesWithCurrent || NO_COMPARE_KEYS.has(keptBaselineKey) ? '' : keptBaselineKey,
    },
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

function getAssigneeDotClasses(assignee) {
  if (assignee.blockedCount > 0) return 'bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.7)]'
  if (assignee.progressPct >= 80) return 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.65)]'
  if (assignee.progressPct >= 40) return 'bg-[#22d3ee] shadow-[0_0_6px_rgba(34,211,238,0.6)]'
  return 'bg-amber-400'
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

              <!-- Hero KPI Global Ponderado de Todos los Sprints -->
              <div
                class="ew-hero-kpi-strip"
                aria-label="Avance Global Ponderado de todos los sprints"
              >
                <div class="ew-hero-kpi__left">
                  <span class="ew-hero-kpi__eyebrow">
                    Avance Global Ponderado · Todos los Sprints
                  </span>

                  <div class="ew-hero-kpi__primary-row">
                    <strong class="ew-hero-kpi__pct">{{ globalHeroDisplay.progressPct }}%</strong>
                    <div
                      class="ew-hero-kpi__bar-track"
                      role="progressbar"
                      :aria-valuenow="globalHeroDisplay.progressPct"
                      aria-valuemin="0"
                      aria-valuemax="100"
                      aria-label="Porcentaje de avance global ponderado"
                    >
                      <span
                        class="ew-hero-kpi__bar-fill"
                        :style="{ width: `${globalHeroDisplay.barWidthPct}%` }"
                      />
                    </div>
                  </div>

                  <div class="ew-hero-kpi__meta-row">
                    <span class="ew-hero-pill ew-hero-pill--universe">
                      <strong>{{ globalHeroDisplay.activeCount }} entregables activos</strong>
                      <span class="ew-hero-pill__muted">
                        ({{ globalHeroDisplay.totalCount }} entregables totales incl. freno)
                      </span>
                      <span class="ew-hero-pill__sep" aria-hidden="true">·</span>
                      <strong>{{ globalHeroDisplay.teamsCount }} {{ globalHeroDisplay.teamsLabel }}</strong>
                    </span>

                    <PortfolioFixedTooltip
                      v-if="globalHeroDisplay.hasHistory"
                      :pinnable="false"
                      :width="320"
                    >
                      <span class="ew-hero-pill ew-hero-pill--compare">
                        <span>vs. <strong>{{ globalHeroDisplay.basePct }}%</strong> anterior</span>
                        <span class="ew-hero-delta" :class="globalHeroDisplay.deltaToneClass">
                          {{ globalHeroDisplay.deltaText }}
                        </span>
                      </span>
                      <template #content>
                        <p class="font-semibold text-[#67e8f9] text-[11px]">
                          {{ globalHeroDisplay.referenceTooltip || `Referencia cortes anteriores: ${globalHeroDisplay.basePct}%` }}
                        </p>
                      </template>
                    </PortfolioFixedTooltip>
                  </div>
                </div>

                <div class="ew-hero-kpi__right" aria-label="Escala oficial ponderada">
                  <span class="ew-hero-scale__lead">Escala oficial:</span>
                  <span class="ew-hero-scale__items">
                    <span class="ew-hero-scale__item">
                      <i class="ew-hero-scale__dot bg-[#34d399]" aria-hidden="true" />
                      Aprobado <strong>100%</strong>
                    </span>
                    <span class="ew-hero-scale__sep" aria-hidden="true">·</span>
                    <span class="ew-hero-scale__item">
                      <i class="ew-hero-scale__dot bg-[#22d3ee]" aria-hidden="true" />
                      Listo QA <strong>90%</strong>
                    </span>
                    <span class="ew-hero-scale__sep" aria-hidden="true">·</span>
                    <span class="ew-hero-scale__item">
                      <i class="ew-hero-scale__dot bg-[#818cf8]" aria-hidden="true" />
                      PR Aprob. <strong>70%</strong>
                    </span>
                    <span class="ew-hero-scale__sep" aria-hidden="true">·</span>
                    <span class="ew-hero-scale__item">
                      <i class="ew-hero-scale__dot bg-[#fbbf24]" aria-hidden="true" />
                      En Revisión <strong>50%</strong>
                    </span>
                    <span class="ew-hero-scale__sep" aria-hidden="true">·</span>
                    <span class="ew-hero-scale__item">
                      <i class="ew-hero-scale__dot bg-[#0ea5e9]" aria-hidden="true" />
                      En Progreso <strong>25%</strong>
                    </span>
                    <span class="ew-hero-scale__sep" aria-hidden="true">·</span>
                    <span class="ew-hero-scale__item">
                      <i class="ew-hero-scale__dot bg-[#64748b]" aria-hidden="true" />
                      Por Hacer / Freno <strong>0%</strong>
                    </span>
                  </span>
                </div>
              </div>

              <div class="ew-global-banner-grid">
                <!-- Panel 1: Torta KPI Global de Flujo Activo en layout horizontal (controles + chips izq, dona der) -->
                <div class="ew-global-left-cell">
                  <PortfolioFlowDonut
                    heading="Flujo Activo del Portafolio"
                    layout="horizontal"
                    :progress-pct="globalKpis.globalProgress"
                    :active-count="getActiveDeliverablesCount(globalKpis)"
                    :segments="getActiveFlowSegments(globalKpis)"
                    :badge-label="`${globalKpis.activeTeamsCount} ${globalKpis.activeTeamsCount === 1 ? 'equipo activo' : 'equipos activos'}`"
                    :size="246"
                  />
                </div>

                <!-- Panel 2: Freno Operativo Global y Salud -->
                <div
                  class="ew-global-health-panel"
                  :class="{ 'ew-brake-panel--idle': !((globalKpis.pausedTasks || 0) + (globalKpis.blockedTasks || 0) > 0) }"
                >
                  <div class="ew-global-health-header">
                    <div>
                      <span class="ew-global-alerts-eyebrow">
                        FRENO OPERATIVO GLOBAL Y SALUD DEL PORTAFOLIO
                      </span>
                      <p class="ew-global-health-sub">
                        Pausadas y bloqueadas se reportan fuera del % de avance activo
                      </p>
                    </div>
                  </div>

                  <div class="ew-global-brake-grid">
                    <PortfolioFixedTooltip fill :width="300">
                      <div class="ew-brake-stat ew-brake-stat--paused ew-brake-stat--lg">
                        <div class="flex items-center justify-between gap-2">
                          <span class="inline-flex items-center gap-1.5">
                            <PauseCircle class="h-3.5 w-3.5 shrink-0 text-slate-300" />
                            <span>Pausadas</span>
                          </span>
                          <span class="text-[10px] font-semibold text-slate-400">Freno</span>
                        </div>
                        <strong>{{ globalKpis.pausedTasks || 0 }}</strong>
                      </div>
                      <template #content>
                        <p class="font-bold text-slate-200 mb-1">Tareas Pausadas</p>
                        <p class="text-slate-300 text-[11px]">
                          {{ globalKpis.pausedTasks || 0 }} entregable(s) detenido(s) temporalmente por priorización, excluidos del denominador activo.
                        </p>
                      </template>
                    </PortfolioFixedTooltip>

                    <PortfolioFixedTooltip fill :width="320">
                      <div class="ew-brake-stat ew-brake-stat--blocked ew-brake-stat--lg">
                        <div class="flex items-center justify-between gap-2">
                          <span class="inline-flex items-center gap-1.5">
                            <AlertTriangle class="h-3.5 w-3.5 shrink-0 text-rose-300" />
                            <span>Bloqueadas</span>
                          </span>
                          <span
                            v-if="globalKpis.overdueBlockedCount > 0"
                            class="rounded bg-rose-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-rose-200"
                          >
                            {{ globalKpis.overdueBlockedCount }} vencida(s)
                          </span>
                        </div>
                        <strong>{{ globalKpis.blockedTasks || 0 }}</strong>
                      </div>
                      <template #content>
                        <p class="font-bold text-rose-300 mb-1">Impedimentos Activos</p>
                        <p class="text-slate-200 text-[11px]">
                          Bloqueadas reales: <strong>{{ globalKpis.blockedTasks || 0 }}</strong>
                          (con fecha límite vencida: <strong>{{ globalKpis.overdueBlockedCount || 0 }}</strong>).
                          Excluidas del denominador del avance activo.
                        </p>
                      </template>
                    </PortfolioFixedTooltip>
                  </div>

                  <div class="ew-exec-rows">
                    <PortfolioFixedTooltip fill :width="310">
                      <div class="ew-exec-row">
                        <span class="ew-exec-row__label">
                          <GitPullRequest class="h-3.5 w-3.5 shrink-0" :class="globalKpis.prApprovedTasks > 0 ? 'text-amber-300' : 'text-slate-400'" />
                          <span>Listas en código pend. QA</span>
                        </span>
                        <span
                          class="ew-exec-row__badge"
                          :class="globalKpis.prApprovedTasks > 0 ? 'ew-exec-row__badge--amber' : 'ew-exec-row__badge--muted'"
                        >
                          {{ globalKpis.prApprovedTasks }}
                        </span>
                      </div>
                      <template #content>
                        <p class="font-bold text-amber-300 mb-1">Listas en código pend. QA</p>
                        <p class="text-slate-200 text-[11px]">
                          {{ globalKpis.prApprovedTasks }} entregable(s) con PR aprobado (70%) esperando el pase formal a QA.
                        </p>
                      </template>
                    </PortfolioFixedTooltip>

                    <PortfolioFixedTooltip fill :width="320">
                      <div class="ew-exec-row">
                        <span class="ew-exec-row__label">
                          <AlertTriangle class="h-3.5 w-3.5 shrink-0" :class="globalKpis.incompleteFieldsCount > 0 ? 'text-amber-300' : 'text-emerald-300'" />
                          <span>Datos sin completar</span>
                        </span>
                        <span
                          class="ew-exec-row__badge"
                          :class="globalKpis.incompleteFieldsCount > 0 ? 'ew-exec-row__badge--amber' : 'ew-exec-row__badge--emerald'"
                        >
                          {{ globalKpis.incompleteFieldsCount }}
                        </span>
                      </div>
                      <template #content>
                        <p class="font-bold text-amber-300 mb-1">Higiene de Datos en Tablero</p>
                        <p class="text-slate-200 text-[11px]">
                          {{ globalKpis.incompleteFieldsCount }} dato(s) pendiente(s) distribuidos en {{ globalKpis.incompleteTasksCount }} entregable(s) principal(es).
                        </p>
                      </template>
                    </PortfolioFixedTooltip>

                    <PortfolioFixedTooltip fill :width="350">
                      <div class="ew-exec-row">
                        <span class="ew-exec-row__label">
                          <Bug class="h-3.5 w-3.5 shrink-0 text-[#22d3ee]" />
                          <span>Calidad QA</span>
                        </span>
                        <span class="ew-exec-row__badge ew-exec-row__badge--cyan">
                          {{ globalKpis.globalQaSummary.indicator1.displayValue }}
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
                          <li>• Tiempo de Resolución y Complejidad: <strong>{{ globalKpis.globalQaSummary.indicator2.displayValue }}</strong> ({{ globalKpis.globalQaSummary.indicator2.badgeLabel }})</li>
                          <li>• Reincidencia e Impacto QA: <strong>{{ globalKpis.globalQaSummary.indicator3.displayValue }}</strong> ({{ globalKpis.globalQaSummary.indicator3.badgeLabel }})</li>
                        </ul>
                      </template>
                    </PortfolioFixedTooltip>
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
                          Evalúa bloqueos activos o vencidos y acumulación en revisión; las tareas pausadas no disparan riesgo.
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
                <!-- FILA 3: GRID CENTRAL (TORTA FLUJO ACTIVO + FRENO/SALUD)  -->
                <!-- ======================================================== -->
                <div class="ew-flow-panel">
                  <PortfolioFlowDonut
                    heading="Flujo Activo del Sprint"
                    :progress-pct="card.currentSummary.progress"
                    :active-count="getActiveDeliverablesCount(card.currentSummary)"
                    :segments="getActiveFlowSegments(card.currentSummary)"
                    :size="236"
                  />

                  <div
                    class="ew-brake-panel"
                    :class="{ 'ew-brake-panel--idle': !(card.currentSummary.operationalBrakeCount > 0) }"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <div>
                        <span class="ew-brake-panel__title">Freno Operativo</span>
                        <span class="block ew-brake-panel__hint">Fuera del % de avance activo</span>
                      </div>

                      <PortfolioFixedTooltip :width="300">
                        <template #default="{ isPinned }">
                          <button
                            type="button"
                            class="ew-info-pin-btn"
                            :class="{ 'ew-info-pin-btn--pinned': isPinned }"
                            :aria-label="`Detalle de freno operativo en ${card.project.name}`"
                          >
                            ⓘ
                          </button>
                        </template>
                        <template #content>
                          <p class="font-bold text-slate-100 mb-1">Freno operativo del sprint</p>
                          <ul class="space-y-0.5 text-[11px] text-slate-200">
                            <li>• Pausadas: <strong>{{ card.currentSummary.pausedTasks || 0 }}</strong></li>
                            <li>• Bloqueadas: <strong>{{ card.currentSummary.blockedTasks || 0 }}</strong></li>
                            <li>• Total en freno: <strong>{{ card.currentSummary.operationalBrakeCount || 0 }}</strong></li>
                            <li>• Bloqueadas vencidas: <strong>{{ card.currentSummary.overdueBlockedCount || 0 }}</strong></li>
                          </ul>
                          <p class="mt-1.5 text-[10.5px] text-slate-400">
                            Se reportan aparte del avance: no suman ni restan al porcentaje del equipo.
                          </p>
                        </template>
                      </PortfolioFixedTooltip>
                    </div>

                    <div class="ew-brake-panel__stats">
                      <div class="ew-brake-stat ew-brake-stat--paused">
                        <span>⏸ Pausadas</span>
                        <strong>{{ card.currentSummary.pausedTasks || 0 }}</strong>
                      </div>
                      <div class="ew-brake-stat ew-brake-stat--blocked">
                        <span>⛔ Bloqueadas</span>
                        <strong>{{ card.currentSummary.blockedTasks || 0 }}</strong>
                      </div>
                    </div>

                    <span v-if="card.currentSummary.overdueBlockedCount > 0" class="ew-brake-panel__overdue">
                      ⚠ {{ card.currentSummary.overdueBlockedCount }} bloqueada(s) con fecha límite vencida
                    </span>

                    <!-- Filas ejecutivas compactas: Listas en código pend. QA + Datos sin completar (+ Horas App Web) -->
                    <div class="ew-brake-panel__pills">
                      <PortfolioFixedTooltip fill :width="300">
                        <div class="ew-exec-row ew-exec-row--compact">
                          <span class="ew-exec-row__label">
                            <GitPullRequest class="h-3 w-3 shrink-0" :class="card.currentSummary.prApprovedTasks > 0 ? 'text-amber-300' : 'text-slate-400'" />
                            <span>Listas en código pend. QA</span>
                          </span>
                          <span
                            class="ew-exec-row__badge"
                            :class="card.currentSummary.prApprovedTasks > 0 ? 'ew-exec-row__badge--amber' : 'ew-exec-row__badge--muted'"
                          >
                            {{ card.currentSummary.prApprovedTasks }}
                          </span>
                        </div>
                        <template #content>
                          <p class="font-bold text-amber-300 mb-1">Listas en código pend. QA</p>
                          <p class="text-slate-200 text-[11px]">
                            {{ card.currentSummary.prApprovedTasks }} entregable(s) con PR aprobado esperando el pase formal a QA.
                            <span v-if="card.currentSummary.avgReviewWaitDays !== null">
                              Espera media en revisión: <strong>{{ card.currentSummary.avgReviewWaitDays }} días</strong>.
                            </span>
                          </p>
                        </template>
                      </PortfolioFixedTooltip>

                      <PortfolioFixedTooltip fill :width="340">
                        <div class="ew-exec-row ew-exec-row--compact">
                          <span class="ew-exec-row__label">
                            <AlertTriangle class="h-3 w-3 shrink-0" :class="getIncompleteCount(card.currentSummary) > 0 ? 'text-amber-300' : 'text-emerald-300'" />
                            <span>Datos sin completar</span>
                          </span>
                          <span
                            class="ew-exec-row__badge"
                            :class="getIncompleteCount(card.currentSummary) > 0 ? 'ew-exec-row__badge--amber' : 'ew-exec-row__badge--emerald'"
                          >
                            {{ getIncompleteCount(card.currentSummary) }}
                          </span>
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
                        <div class="ew-exec-row ew-exec-row--compact">
                          <span class="ew-exec-row__label">
                            <Clock class="h-3 w-3 text-[#22d3ee] shrink-0" />
                            <span>Horas registradas</span>
                          </span>
                          <span class="ew-exec-row__badge ew-exec-row__badge--cyan">
                            {{ card.appWebHours.formattedNetHours }}
                          </span>
                        </div>
                        <template #content>
                          <p class="font-bold text-[#22d3ee] mb-0.5">Tiempo Registrado · {{ card.project.name }}</p>
                          <p class="text-slate-200 text-[11px]">
                            Esfuerzo neto del periodo: <strong>{{ card.appWebHours.formattedNetHours }}</strong> ({{ card.appWebHours.readyNetHoursPct }}% en entregables listos).
                          </p>
                        </template>
                      </PortfolioFixedTooltip>
                    </div>
                  </div>
                </div>

                <!-- ======================================================== -->
                <!-- FILA 4: RESPONSABLES ELÁSTICO (INTACTO)                  -->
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
                      <span class="ew-assignee-chip">
                        <span
                          class="h-2 w-2 shrink-0 rounded-full"
                          :class="getAssigneeDotClasses(person)"
                        />
                        <span>{{ person.name }} ({{ person.activeCount ?? person.count }} act.)</span>
                        <span class="text-slate-500">·</span>
                        <strong class="font-mono text-[#a3e635]">{{ person.progressPct }}%</strong>
                        <span v-if="person.pausedCount > 0" class="ew-brake-tag ew-brake-tag--paused">
                          ⏸ {{ person.pausedCount }} pausadas
                        </span>
                        <span v-if="person.blockedCount > 0" class="ew-brake-tag ew-brake-tag--blocked">
                          ⛔ {{ person.blockedCount }} bloqueadas
                        </span>
                      </span>

                      <template #content>
                        <p class="font-bold text-white mb-1">{{ person.name }}</p>
                        <ul class="space-y-0.5 text-[11px] text-slate-200 font-mono">
                          <li>• Avance activo: {{ person.progressPct }}%</li>
                          <li>• Tareas activas (base del %): {{ person.activeCount ?? person.count }}</li>
                          <li>• Entregables asignados: {{ person.count }}</li>
                          <li>• Aprobados (100%): {{ person.approvedCount }}</li>
                          <li v-if="person.inCourseCount !== undefined">• En curso / revisión: {{ person.inCourseCount }}</li>
                        </ul>
                        <ul class="mt-1.5 space-y-0.5 border-t border-slate-800 pt-1.5 text-[11px] text-slate-300 font-mono">
                          <li>⏸ Pausadas: {{ person.pausedCount || 0 }}</li>
                          <li>⛔ Bloqueadas: {{ person.blockedCount || 0 }}</li>
                          <li v-if="person.overdueBlockedCount > 0">• Bloqueadas vencidas: {{ person.overdueBlockedCount }}</li>
                        </ul>
                        <p class="mt-1 text-[10px] text-slate-400">
                          Pausadas y bloqueadas quedan fuera del % de avance.
                        </p>
                      </template>
                    </PortfolioFixedTooltip>

                    <PortfolioFixedTooltip
                      v-if="card.currentSummary.unassignedCount > 0"
                      :width="270"
                    >
                      <span class="ew-assignee-chip ew-assignee-chip--unassigned">
                        <span class="h-2 w-2 shrink-0 rounded-full bg-amber-400/80" />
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
                <!-- FILA 5: 3 TARJETAS QA HOMOLOGADAS CON TOOLTIP (i)        -->
                <!-- ======================================================== -->
                <div class="ew-qa-grid">
                  <div
                    v-for="qaItem in getSquadHomologatedQaCards(card.currentSummary)"
                    :key="`${card.project.id}-${qaItem.id}`"
                    class="ew-qa-box"
                  >
                    <div class="ew-qa-box__top">
                      <div class="ew-qa-box__title-wrap">
                        <Bug v-if="qaItem.id === 'qa_1'" class="h-3.5 w-3.5 shrink-0 text-[#22d3ee]" />
                        <Clock v-else-if="qaItem.id === 'qa_2'" class="h-3.5 w-3.5 shrink-0 text-[#a3e635]" />
                        <AlertTriangle v-else class="h-3.5 w-3.5 shrink-0 text-amber-300" />
                        <span class="ew-qa-box__title">{{ qaItem.title }}</span>
                      </div>

                      <PortfolioFixedTooltip :width="330">
                        <template #default="{ isPinned }">
                          <button
                            type="button"
                            class="ew-info-pin-btn ew-info-pin-btn--sm"
                            :class="{ 'ew-info-pin-btn--pinned': isPinned }"
                            :aria-label="`Información sobre ${qaItem.title}`"
                          >
                            ⓘ
                          </button>
                        </template>
                        <template #content>
                          <p class="font-bold text-[#22d3ee] mb-1">
                            {{ qaItem.title }} ({{ qaItem.displayValue }})
                          </p>
                          <p class="text-slate-100 text-[11px] mb-1">
                            {{ qaItem.tooltipLead }}
                          </p>
                          <p v-if="qaItem.executiveNote" class="text-slate-300 text-[10.5px] border-t border-slate-800 pt-1">
                            {{ qaItem.executiveNote }}
                          </p>
                        </template>
                      </PortfolioFixedTooltip>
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
                        :class="qaItem.badgeToneClass"
                      >
                        {{ qaItem.badgeLabel }}
                      </span>
                    </div>
                  </div>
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

.ew-hero-kpi-strip {
  display: grid;
  grid-template-columns: minmax(0, 1.38fr) minmax(320px, 1fr);
  align-items: center;
  gap: 14px 20px;
  width: 100%;
  padding: 13px 18px;
  border-radius: 14px;
  border: 1px solid rgba(52, 211, 153, 0.24);
  border-left: 3px solid #a3e635;
  background: linear-gradient(135deg, rgba(8, 15, 29, 0.94) 0%, rgba(15, 23, 42, 0.82) 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
}

.ew-hero-kpi__left {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.ew-hero-kpi__eyebrow {
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  line-height: 1.2;
  color: #6ee7b7;
}

.ew-hero-kpi__primary-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.ew-hero-kpi__pct {
  font-size: 2.1rem;
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.025em;
  font-variant-numeric: tabular-nums;
  color: #a3e635;
  text-shadow: 0 0 18px rgba(163, 230, 53, 0.22);
  white-space: nowrap;
}

.ew-hero-kpi__bar-track {
  flex: 1 1 180px;
  max-width: 340px;
  min-width: 120px;
  height: 9px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.2);
  background: rgba(9, 14, 26, 0.95);
  overflow: hidden;
}

.ew-hero-kpi__bar-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #10b981 0%, #34d399 55%, #a3e635 100%);
  box-shadow: 0 0 12px rgba(52, 211, 153, 0.35);
  transition: width 0.35s ease;
}

.ew-hero-kpi__meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px 9px;
  min-width: 0;
}

.ew-hero-pill {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  min-height: 24px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.25;
}

.ew-hero-pill--universe {
  border: 1px solid rgba(52, 211, 153, 0.26);
  background: rgba(16, 185, 129, 0.1);
  color: #e2e8f0;
}

.ew-hero-pill--universe strong {
  font-weight: 700;
  color: #ffffff;
}

.ew-hero-pill__muted {
  color: #94a3b8;
  font-weight: 500;
}

.ew-hero-pill__sep {
  color: #64748b;
}

.ew-hero-pill--compare {
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(30, 41, 59, 0.55);
  color: #cbd5e1;
}

.ew-hero-pill--compare strong {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #f8fafc;
}

.ew-hero-delta {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.ew-hero-delta--up {
  border: 1px solid rgba(163, 230, 53, 0.4);
  background: rgba(163, 230, 53, 0.14);
  color: #bef264;
}

.ew-hero-delta--down {
  border: 1px solid rgba(251, 191, 36, 0.35);
  background: rgba(245, 158, 11, 0.13);
  color: #fcd34d;
}

.ew-hero-delta--flat {
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(51, 65, 85, 0.45);
  color: #cbd5e1;
}

.ew-hero-kpi__right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  min-width: 0;
  padding-left: 18px;
  border-left: 1px solid rgba(148, 163, 184, 0.16);
  font-size: 11px;
  line-height: 1.45;
  color: #cbd5e1;
}

.ew-hero-scale__lead {
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #94a3b8;
  white-space: nowrap;
}

.ew-hero-scale__items {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 7px;
  min-width: 0;
}

.ew-hero-scale__item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  color: #cbd5e1;
}

.ew-hero-scale__item strong {
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: #f8fafc;
}

.ew-hero-scale__dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;
}

.ew-hero-scale__sep {
  color: #475569;
}

.ew-global-banner-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.62fr) minmax(300px, 0.92fr);
  gap: 16px;
  align-items: stretch;
  width: 100%;
  overflow: visible;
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

.ew-global-alerts-eyebrow {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #fda4af;
}

.ew-global-health-panel {
  width: 100%;
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 14px;
  border: 1px solid rgba(148, 163, 184, 0.14);
  border-top: 2px solid rgba(251, 113, 133, 0.65);
  background: rgba(15, 23, 42, 0.65);
}

.ew-global-health-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.12);
}

.ew-global-health-sub {
  margin: 2px 0 0;
  font-size: 11px;
  color: #94a3b8;
}

.ew-global-brake-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px;
  width: 100%;
  min-width: 0;
}

.ew-global-brake-grid :deep(.pf-tooltip-trigger--fill) {
  height: auto;
}

.ew-brake-stat--lg {
  width: 100%;
  min-width: 0;
  min-height: 66px;
  justify-content: space-between;
  padding: 10px 12px;
  gap: 6px;
}

.ew-brake-stat--lg strong {
  font-size: 22px;
}

/* FILAS EJECUTIVAS COMPACTAS (GLOBAL Y FRENO OPERATIVO) */
.ew-exec-rows {
  display: flex;
  flex-direction: column;
  gap: 7px;
  width: 100%;
  padding-top: 8px;
  border-top: 1px solid rgba(148, 163, 184, 0.12);
}

.ew-exec-rows :deep(.pf-tooltip-trigger--fill),
.ew-brake-panel__pills :deep(.pf-tooltip-trigger--fill) {
  height: auto;
}

.ew-exec-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 10px;
  width: 100%;
  min-width: 0;
  min-height: 32px;
  padding: 6px 10px;
  border-radius: 9px;
  border: 1px solid rgba(148, 163, 184, 0.12);
  background: rgba(30, 41, 59, 0.36);
  text-align: left;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.ew-exec-row:hover {
  border-color: rgba(148, 163, 184, 0.24);
  background: rgba(30, 41, 59, 0.52);
}

.ew-exec-row--compact {
  min-height: 29px;
  padding: 5px 9px;
}

.ew-exec-row__label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.25;
  color: #cbd5e1;
}

.ew-exec-row--compact .ew-exec-row__label {
  font-size: 11px;
}

.ew-exec-row__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  min-width: 24px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
}

.ew-exec-row__badge--muted {
  border: 1px solid rgba(148, 163, 184, 0.18);
  background: rgba(51, 65, 85, 0.35);
  color: #94a3b8;
}

.ew-exec-row__badge--amber {
  border: 1px solid rgba(251, 191, 36, 0.28);
  background: rgba(245, 158, 11, 0.12);
  color: #fcd34d;
}

.ew-exec-row__badge--emerald {
  border: 1px solid rgba(52, 211, 153, 0.26);
  background: rgba(16, 185, 129, 0.11);
  color: #6ee7b7;
}

.ew-exec-row__badge--cyan {
  border: 1px solid rgba(34, 211, 238, 0.28);
  background: rgba(34, 211, 238, 0.11);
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
  padding: 18px;
  height: 100%;
  width: 100%;
  min-width: 0;
  border-radius: 16px;
  border: 1px solid rgba(148, 163, 184, 0.14);
  background: rgba(15, 23, 42, 0.72);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.36);
  transition: border-color 0.2s ease;
}

.ew-squad-card:hover {
  border-color: rgba(148, 163, 184, 0.28);
}

/* Fila 1: Encabezado */
.ew-card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
}

.ew-card-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  flex: 1 1 auto;
  min-width: 0;
}

.ew-card-kpi-trigger {
  flex-shrink: 0;
  margin-left: auto;
}

.team-kpi-scoreboard {
  display: grid;
  grid-template-columns: auto auto auto;
  align-items: center;
  flex: 0 0 auto;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 12px;
  background: rgba(15, 23, 42, 0.65);
  border: 1px solid rgba(148, 163, 184, 0.16);
  box-sizing: border-box;
}

.team-kpi-scoreboard--single {
  grid-template-columns: minmax(0, 1fr);
  min-width: 138px;
  padding: 8px 12px;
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
  border-left: 1px solid rgba(148, 163, 184, 0.14);
  border-right: 1px solid rgba(148, 163, 184, 0.14);
  padding: 2px 10px;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.ew-kpi-connector-arrow {
  font-size: 15px;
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
  border: 1px solid rgba(34, 211, 238, 0.36);
  background: rgba(15, 23, 42, 0.92);
  color: #67e8f9;
  font-size: 12px;
  font-weight: 800;
  line-height: 1;
  cursor: pointer;
  flex-shrink: 0;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.ew-info-pin-btn:hover {
  border-color: #22d3ee;
  background: rgba(34, 211, 238, 0.16);
  color: #ffffff;
}

.ew-info-pin-btn--pinned {
  border-color: rgba(52, 211, 153, 0.65);
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
  box-shadow: 0 0 8px rgba(16, 185, 129, 0.2);
}

.ew-info-pin-btn--sm {
  width: 19px;
  height: 19px;
  font-size: 11px;
  flex-shrink: 0;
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
  color: #6ee7b7;
}

.ew-kpi-col__pct {
  font-weight: 800;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ew-kpi-col__pct--baseline {
  font-size: 20px;
  color: #f1f5f9;
}

.ew-kpi-col__pct--actual {
  font-size: 23px;
  color: #6ee7b7;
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

/* Fila 2: Selectores 50% / 50% */
.ew-selectors-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid rgba(148, 163, 184, 0.14);
  background: rgba(15, 23, 42, 0.55);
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
  height: 35px;
  padding: 0 32px 0 11px;
  border-radius: 8px;
  font-size: 12.5px;
  line-height: 1.25;
  outline: none;
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 10px center;
  background-size: 14px 14px;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.ew-select--primary {
  cursor: pointer;
  font-weight: 600;
  color: #f8fafc;
  background-color: rgba(15, 23, 42, 0.88);
  border: 1px solid rgba(34, 211, 238, 0.34);
}

.ew-select--primary:focus {
  border-color: rgba(34, 211, 238, 0.72);
}

.ew-select--secondary {
  cursor: pointer;
  font-weight: 500;
  color: #cbd5e1;
  background-color: rgba(15, 23, 42, 0.88);
  border: 1px solid rgba(148, 163, 184, 0.2);
}

.ew-select--secondary:focus {
  border-color: rgba(52, 211, 153, 0.65);
}

.ew-select--disabled {
  cursor: not-allowed;
  font-weight: 500;
  color: #64748b;
  background-color: rgba(15, 23, 42, 0.55);
  border: 1px solid rgba(148, 163, 184, 0.14);
  opacity: 0.72;
}

/* Flujo activo (torta) vs. Freno operativo */
.ew-flow-panel {
  display: grid;
  grid-template-columns: minmax(0, 1.42fr) minmax(216px, 0.88fr);
  gap: 12px;
  align-items: stretch;
  width: 100%;
  overflow: visible;
}

@media (min-width: 1280px) and (max-width: 1520px) {
  .ew-flow-panel {
    grid-template-columns: minmax(0, 1fr);
  }
}

.ew-brake-panel {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 10px;
  width: 100%;
  height: 100%;
  min-width: 0;
  padding: 14px;
  border-radius: 14px;
  border: 1px solid rgba(148, 163, 184, 0.14);
  border-top: 2px solid rgba(251, 113, 133, 0.65);
  background: rgba(15, 23, 42, 0.65);
}

.ew-brake-panel__pills {
  display: flex;
  flex-direction: column;
  gap: 7px;
  width: 100%;
  padding-top: 8px;
  border-top: 1px solid rgba(148, 163, 184, 0.12);
}

.ew-brake-panel--idle {
  border-color: rgba(148, 163, 184, 0.14);
  border-top-color: rgba(148, 163, 184, 0.35);
  background: rgba(15, 23, 42, 0.65);
}

.ew-brake-panel__title {
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #fda4af;
}

.ew-brake-panel--idle .ew-brake-panel__title {
  color: #94a3b8;
}

.ew-brake-panel__hint {
  font-size: 9.5px;
  color: #94a3b8;
}

.ew-brake-panel__stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.ew-brake-stat {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 9px;
  border-radius: 10px;
  font-size: 10.5px;
  font-weight: 700;
  overflow-wrap: break-word;
}

.ew-brake-stat strong {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 17px;
  line-height: 1;
}

.ew-brake-stat--paused {
  background: rgba(30, 41, 59, 0.45);
  border: 1px solid rgba(148, 163, 184, 0.18);
  color: #e2e8f0;
}

.ew-brake-stat--blocked {
  background: rgba(251, 113, 133, 0.08);
  border: 1px solid rgba(251, 113, 133, 0.28);
  color: #fecdd3;
}

.ew-brake-panel__overdue {
  font-size: 10px;
  font-weight: 700;
  color: #fda4af;
}

.ew-brake-tag {
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.5;
}

.ew-brake-tag--paused {
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(51, 65, 85, 0.35);
  color: #cbd5e1;
}

.ew-brake-tag--blocked {
  border: 1px solid rgba(251, 113, 133, 0.28);
  background: rgba(251, 113, 133, 0.09);
  color: #fda4af;
}

@media (max-width: 767px) {
  .ew-flow-panel {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* Fila 4: Responsables */
.ew-assignees-box {
  width: 100%;
  flex: 1 1 auto;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid rgba(148, 163, 184, 0.14);
  background: rgba(15, 23, 42, 0.55);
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

.ew-assignee-chip {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  max-width: 100%;
  padding: 3px 9px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.16);
  background: rgba(30, 41, 59, 0.45);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  color: #cbd5e1;
}

.ew-assignee-chip--unassigned {
  border-color: rgba(251, 191, 36, 0.24);
  background: rgba(245, 158, 11, 0.08);
  color: #fcd34d;
}

/* Fila 5: 3 Cajas de Calidad QA Homologadas */
.ew-qa-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  align-items: stretch;
  width: 100%;
}

.ew-qa-box {
  width: 100%;
  height: 100%;
  min-width: 0;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid rgba(148, 163, 184, 0.14);
  background: rgba(15, 23, 42, 0.55);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
}

.ew-qa-box__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  min-width: 0;
}

.ew-qa-box__title-wrap {
  display: inline-flex;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}

.ew-qa-box__title {
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.25;
  color: #e2e8f0;
  min-width: 0;
}

.ew-qa-box__bottom {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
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
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.ew-qa-box__badge--neutral {
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: rgba(51, 65, 85, 0.42);
  color: #94a3b8;
}

.ew-qa-box__badge--amber {
  border: 1px solid rgba(251, 191, 36, 0.3);
  background: rgba(245, 158, 11, 0.11);
  color: #fcd34d;
}

.ew-qa-box__badge--active {
  border: 1px solid rgba(52, 211, 153, 0.32);
  background: rgba(16, 185, 129, 0.12);
  color: #6ee7b7;
}

/* RESPONSIVE BREAKPOINTS */
@media (max-width: 1279px) {
  .ew-squads-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 1120px) {
  .ew-hero-kpi-strip {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }

  .ew-hero-kpi__right {
    padding-left: 0;
    padding-top: 10px;
    border-left: 0;
    border-top: 1px solid rgba(148, 163, 184, 0.14);
  }
}

@media (max-width: 1023px) {
  .ew-global-banner-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 767px) {
  .ew-main-container {
    padding: 16px;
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
