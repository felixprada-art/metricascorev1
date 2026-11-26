<script setup>
/**
 * ============================================================================
 * Componente: MultiSprintComparisonModal.vue
 * Capa: Presentation / Components (Comparativa Ejecutiva Multi-Sprint · 2+ Sprints)
 * Descripción:
 *   Modal ejecutivo widescreen que compara lado a lado 2 o más Sprints marcados
 *   en el portafolio respetando estrictamente la paleta oscura `#0B0F17` / `#111827`
 *   con acentos lima `#BEF264` y cian `#22D3EE` (cero tonos morados):
 *
 *   Capacidades Principales:
 *     1. Botón superior `'Analizar Sprints Seleccionados'` conectado en Fase 1
 *        al motor recomendador local (`LocalMetricRecommendationEngine` vía Web Worker),
 *        con chips de seguimiento y fijación en 1 clic de recetas recomendadas.
 *     2. Gráficas interactivas (`Barras | Área | Torta`) renderizadas con Apache ECharts
 *        (`vue-echarts`) 100% reactivas en vivo al tema activo (`epic_charts_theme_v1`).
 *     3. Comparativa lado a lado de los **7 KPIs Core V1** (`KPI 01` al `KPI 07`)
 *        con promedios consolidados, evolución Sprint a Sprint y variaciones
 *        porcentuales semánticas (Δ%).
 *     4. Comparativa lado a lado de **Métricas Fijadas Globales** (`isPinnedGlobal`)
 *        con sus respectivas variaciones porcentuales entre Sprints.
 *
 *   REGLA ESTRICTA INQUEBRANTABLE:
 *     Prohibido renderizar cualquier tabla, fila o listado detallado de tareas
 *     de ClickUp (`Task ID`, `Task Name`, enlaces a tickets) dentro de este modal.
 *     Exclusivamente métricas agregadas, variaciones y gráficos ejecutivos.
 * ============================================================================
 */

import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Info,
  Layers,
  Loader2,
  Minus,
  PieChart,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-vue-next'
import {
  isAppWebContext,
  consolidateAppWebMultiSprintComparison,
  consolidateAppWebSprintHours,
  resolveSprintRows,
  resolveSprintPeriodSignature,
  deduplicateRowsByTaskIdForWebCutoff,
  formatMsAsHoursMinutes
} from '../../application/metrics/appWebHoursConsolidator.js'
import {
  evaluateHomologatedStatus,
  classifyHumanizedTaskType
} from '../../application/metrics/bentoSprintAnalytics.js'
import { normalizeTaskId } from '../../domain/schema/taskHierarchy.js'
import { formatCleanSprintTitle } from '../../application/utils/sprintTitleFormatter.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import { buildEChartOption, withAlpha } from '../charts/echartsKit.js'
import { CHART_THEME_LIST, DEFAULT_THEME_KEY } from '../charts/chartThemes.js'
import EpicEChart from './charts/EpicEChart.vue'
import EpicCopilotAgent from './EpicCopilotAgent.vue'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  summary: {
    type: Object,
    default: null,
  },
  isLoading: {
    type: Boolean,
    default: false,
  },
  portfolioName: {
    type: String,
    default: 'Portafolio',
  },
  productId: {
    type: String,
    default: '',
  },
  sprintRecords: {
    type: Array,
    default: () => [],
  },
})

const emit = defineEmits(['close', 'refresh-comparison'])

const metricsStore = useDynamicMetricsStore()
const schemaStore = useSchemaCatalogStore()
const usersStore = useUsersStore()

// ============================================================================
// 0. ESTADO GLOBAL DE TOOLTIPS Y CONTROLES UI (DECLARADOS ANTES DE COMPUTED/WATCH — CERO TDZ)
// ============================================================================
const PR_APPROVED_EXEC_TOOLTIP =
  'Trabajo ya terminado por los programadores y revisado técnicamente, pero en espera de pasar al equipo de Calidad (QA) para pruebas finales. Se destaca en naranja porque el desarrollo ya se hizo, aunque aún falta certificarlo para darlo por entregado.'

// Tooltip flotante global (Teleport to body) inmune a overflow-x-auto y bordes del modal
const execHoverTip = ref({
  visible: false,
  title: '',
  body: '',
  subNote: '',
  x: 0,
  y: 0,
  placement: 'top'
})

function showExecHoverTip(event, payload = {}) {
  const el = event?.currentTarget
  if (!el || !payload.body) return
  const rect = el.getBoundingClientRect()
  const tipWidth = 340
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const centeredLeft = rect.left + rect.width / 2 - tipWidth / 2
  const clampedX = Math.max(12, Math.min(vw - tipWidth - 12, centeredLeft))
  const placeBelow = rect.top < 175
  execHoverTip.value = {
    visible: true,
    title: payload.title || 'Nota Ejecutiva',
    body: payload.body,
    subNote: payload.subNote || '',
    x: clampedX,
    y: placeBelow ? rect.bottom + 10 : rect.top - 10,
    placement: placeBelow ? 'bottom' : 'top'
  }
}

function hideExecHoverTip() {
  if (execHoverTip.value.visible) {
    execHoverTip.value.visible = false
  }
}

const activeChartType = ref('doughnut') // Predeterminado siempre en 'doughnut' (Torta)
const activeDoughnutVariant = ref(
  isAppWebContext({
    squadId: props.productId,
    squadName: props.portfolioName,
    productId: props.productId,
  })
    ? 'timeLogged'
    : 'status'
) // 'status' | 'agileWorkType' | 'timeLogged'
const timeLoggedSliceMode = ref('sprint') // 'sprint' | 'developer'
const barViewVariant = ref('kpis') // 'kpis' | 'webHours'
const isWebDevHoursTableOpen = ref(true)
const hiddenBarDatasetIndexes = ref([])
const hiddenStatusSliceKeys = ref([])
const hiddenAgileTypeSliceKeys = ref([])
const hiddenTimeSprintSliceKeys = ref([])
const hiddenTimeDevSliceKeys = ref([])

const isAnalyzingWithAdvisor = ref(false)
const advisorAnalysisResult = ref(null)
const advisorError = ref('')
const isAdvisorPanelExpanded = ref(false)
const recentlyPinnedIds = ref([])
const copilotAgentRef = ref(null)

// ============================================================================
// 1. ESTÉTICA CORPORATIVA CONSOLIDADA (AZUL MARINO / TURQUESA)
// ============================================================================
const CORPORATE_COMPARISON_THEME = (() => {
  const t = CHART_THEME_LIST[0]
  return Object.freeze({
    key: DEFAULT_THEME_KEY,
    name: t.name,
    swatches: t.swatches,
    series: t.palette.slice(0, 6),
    softFills: t.palette.slice(0, 5).map((hex) => withAlpha(hex, 0.22)),
    primary: t.colors.primary,
    accent: t.colors.secondary,
    positive: t.colors.success,
    danger: t.colors.danger,
  })
})()

const activeTheme = computed(() => CORPORATE_COMPARISON_THEME)

// ============================================================================
// 2. ESTADO DE GRÁFICAS INTERACTIVAS (`Barras | Área | Torta`) Y FILTROS DE SERIES
// ============================================================================
const isCurrentSquadWeb = computed(() =>
  isAppWebContext({
    squadId: props.productId,
    squadName: props.portfolioName,
    productId: props.productId,
  })
)

function toggleBarDatasetIndex(idx) {
  const exists = hiddenBarDatasetIndexes.value.includes(idx)
  hiddenBarDatasetIndexes.value = exists
    ? hiddenBarDatasetIndexes.value.filter((i) => i !== idx)
    : [...hiddenBarDatasetIndexes.value, idx]
}

function resetBarDatasetChips() {
  hiddenBarDatasetIndexes.value = []
}

function getActiveDoughnutHiddenRef() {
  if (
    isCurrentSquadWeb.value &&
    activeDoughnutVariant.value === 'timeLogged' &&
    webMultiSprintHours.value.isAppWeb
  ) {
    return timeLoggedSliceMode.value === 'developer'
      ? hiddenTimeDevSliceKeys
      : hiddenTimeSprintSliceKeys
  }
  if (activeDoughnutVariant.value === 'agileWorkType') {
    return hiddenAgileTypeSliceKeys
  }
  return hiddenStatusSliceKeys
}

const activeHiddenDoughnutKeys = computed(() => getActiveDoughnutHiddenRef().value)

function toggleDoughnutSliceKey(sliceKey) {
  if (!sliceKey || sliceKey === 'empty') return
  const targetRef = getActiveDoughnutHiddenRef()
  const list = targetRef.value
  targetRef.value = list.includes(sliceKey)
    ? list.filter((k) => k !== sliceKey)
    : [...list, sliceKey]
}

function resetActiveDoughnutChips() {
  const targetRef = getActiveDoughnutHiddenRef()
  targetRef.value = []
}

function toggleWebSprintHoursChip(sprintKey) {
  if (!sprintKey) return
  const list = hiddenTimeSprintSliceKeys.value
  hiddenTimeSprintSliceKeys.value = list.includes(sprintKey)
    ? list.filter((k) => k !== sprintKey)
    : [...list, sprintKey]
}

function resetWebSprintHoursChips() {
  hiddenTimeSprintSliceKeys.value = []
}

const defaultDoughnutVariant = computed(() =>
  isCurrentSquadWeb.value ? 'timeLogged' : 'status'
)

const isComparisonChartModified = computed(
  () =>
    activeChartType.value !== 'doughnut' ||
    activeDoughnutVariant.value !== defaultDoughnutVariant.value ||
    timeLoggedSliceMode.value !== 'sprint' ||
    barViewVariant.value !== 'kpis' ||
    hiddenBarDatasetIndexes.value.length > 0 ||
    hiddenStatusSliceKeys.value.length > 0 ||
    hiddenAgileTypeSliceKeys.value.length > 0 ||
    hiddenTimeSprintSliceKeys.value.length > 0 ||
    hiddenTimeDevSliceKeys.value.length > 0
)

function resetComparisonChart() {
  activeChartType.value = 'doughnut'
  activeDoughnutVariant.value = defaultDoughnutVariant.value
  timeLoggedSliceMode.value = 'sprint'
  barViewVariant.value = 'kpis'
  hiddenBarDatasetIndexes.value = []
  hiddenStatusSliceKeys.value = []
  hiddenAgileTypeSliceKeys.value = []
  hiddenTimeSprintSliceKeys.value = []
  hiddenTimeDevSliceKeys.value = []
  hideExecHoverTip()
}

function onComparisonChartSelect(payload) {
  if (activeChartType.value === 'doughnut') {
    const ik = payload?.itemKey
    if (ik && ik !== 'empty') {
      toggleDoughnutSliceKey(ik)
    }
    return
  }
  if (
    isCurrentSquadWeb.value &&
    barViewVariant.value === 'webHours' &&
    webMultiSprintHours.value.isAppWeb
  ) {
    const ik = payload?.itemKey
    if (ik) {
      toggleWebSprintHoursChip(ik)
    }
  }
}

// ============================================================================
// 3. MOTOR RECOMENDADOR LOCAL FASE 1 ('Analizar Sprints Seleccionados')
// ============================================================================

watch(isCurrentSquadWeb, (isWeb) => {
  if (!isWeb) {
    if (activeDoughnutVariant.value === 'timeLogged') {
      activeDoughnutVariant.value = 'status'
    }
    barViewVariant.value = 'kpis'
  } else if (props.open && activeChartType.value === 'doughnut') {
    activeDoughnutVariant.value = 'timeLogged'
  }
})

function selectComparisonGrouping(variant) {
  activeDoughnutVariant.value = variant
  if (activeChartType.value !== 'doughnut') {
    activeChartType.value = 'doughnut'
  }
}

async function handleAnalyzeSelectedSprints(customPrompt = '') {
  // Conecta el clic para abrir la ventana del narrador del copiloto
  if (copilotAgentRef.value?.openNarrator) {
    copilotAgentRef.value.openNarrator()
  }

  if (isAnalyzingWithAdvisor.value) return
  isAnalyzingWithAdvisor.value = true
  advisorError.value = ''
  isAdvisorPanelExpanded.value = true

  try {
    const targetIds = (props.summary?.sprintsMetadata || []).map(
      (s) => s.sprintId
    )
    const diagnosis = await metricsStore.analyzeSelectedSprintsWithAdvisor(
      targetIds,
      customPrompt,
      {
        squadId: props.productId,
        squadName: props.portfolioName,
        productId: props.productId,
        isWebSquad: isCurrentSquadWeb.value,
      }
    )
    advisorAnalysisResult.value = diagnosis
  } catch (err) {
    advisorError.value =
      err?.message ||
      'No se pudo completar el diagnóstico local de los Sprints seleccionados.'
  } finally {
    isAnalyzingWithAdvisor.value = false
  }
}

async function handlePinAdvisorRecipe(suggestion) {
  if (!suggestion) return
  try {
    await metricsStore.applyAdvisorSuggestedRecipe(suggestion, {
      isPinnedGlobal: true,
    })
    if (suggestion.id && !recentlyPinnedIds.value.includes(suggestion.id)) {
      recentlyPinnedIds.value = [...recentlyPinnedIds.value, suggestion.id]
    }
    emit('refresh-comparison')
  } catch (err) {
    advisorError.value =
      err?.message || 'Error al fijar la métrica recomendada en la comparativa.'
  }
}

async function handleUnpinGlobalMetric(recipeId) {
  if (!recipeId) return
  metricsStore.togglePinGlobalRecipe(recipeId)
  emit('refresh-comparison')
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      // Fuerza siempre apertura inicial en Torta; en App Web inicia enseñando horas (Time Logged)
      activeChartType.value = 'doughnut'
      activeDoughnutVariant.value = isCurrentSquadWeb.value ? 'timeLogged' : 'status'
      timeLoggedSliceMode.value = 'sprint'
      barViewVariant.value = 'kpis'
      hiddenBarDatasetIndexes.value = []
      hiddenStatusSliceKeys.value = []
      hiddenAgileTypeSliceKeys.value = []
      hiddenTimeSprintSliceKeys.value = []
      hiddenTimeDevSliceKeys.value = []
      advisorError.value = ''
    } else {
      activeChartType.value = 'doughnut'
      activeDoughnutVariant.value = isCurrentSquadWeb.value ? 'timeLogged' : 'status'
      timeLoggedSliceMode.value = 'sprint'
      barViewVariant.value = 'kpis'
      isAdvisorPanelExpanded.value = false
      advisorAnalysisResult.value = null
      recentlyPinnedIds.value = []
      hiddenBarDatasetIndexes.value = []
      hiddenStatusSliceKeys.value = []
      hiddenAgileTypeSliceKeys.value = []
      hiddenTimeSprintSliceKeys.value = []
      hiddenTimeDevSliceKeys.value = []
      hideExecHoverTip()
    }
  },
  { immediate: true }
)

function handleKeyDown(event) {
  if (event.key === 'Escape' && props.open) {
    emit('close')
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown)
})

// ============================================================================
// 4. TRANSFORMACIÓN REACTIVA DE LOS 7 KPIs CORE Y MÉTRICAS FIJADAS
// ============================================================================
const sprintsMeta = computed(() =>
  Array.isArray(props.summary?.sprintsMetadata)
    ? props.summary.sprintsMetadata
    : []
)

// Motor único deduplicado de horas netas y desarrolladores lado a lado (exclusivo App Web ID 004)
const webMultiSprintHours = computed(() => {
  if (!isCurrentSquadWeb.value || sprintsMeta.value.length === 0) {
    return {
      isAppWeb: false,
      sprints: [],
      bySprintId: new Map(),
      developers: [],
      totalConsolidatedNetMinutes: 0,
      totalConsolidatedNetMs: 0,
      formattedTotalNetHours: '0h 0m',
      averageCycleMinutes: 0,
      formattedAverageNetHours: '0h 0m',
      deltaMinutes: 0,
      formattedDeltaHours: '0h 0m',
      deltaPct: 0,
      formattedDeltaPctComma: '0%',
      hasCarryOver: false,
      totalCarryOverMinutes: 0,
      formattedTotalCarryOver: '0h 0m'
    }
  }
  void schemaStore.sprintsDatasetMap
  return consolidateAppWebMultiSprintComparison({
    selectedSprintsMeta: sprintsMeta.value,
    allProductSprints: props.sprintRecords,
    schemaStore,
    productId: props.productId,
    squadName: props.portfolioName,
    isDeveloperExcluded: (devName, spRec) =>
      spRec
        ? usersStore.isDeveloperExcludedFromSprint(devName, spRec.name || spRec.sprintName, spRec.id || spRec.sprintId)
        : false
  })
})

const hasAnyWebHoursInComparison = computed(
  () =>
    isCurrentSquadWeb.value ||
    sprintsMeta.value.some(
      (s) => s.isWebSquad && Boolean(s.webTotalHoursFormatted)
    )
)

const healthTrendMeta = computed(() => {
  const trend = props.summary?.executiveSummary?.overallHealthTrend || 'STABLE'
  if (trend === 'IMPROVING') {
    return {
      label: 'Tendencia en Mejora',
      badgeClass:
        'border-[#BEF264]/50 bg-[#BEF264]/15 text-[#BEF264] shadow-[0_0_14px_rgba(190,242,100,0.2)]',
      icon: TrendingUp,
    }
  }
  if (trend === 'DEGRADING') {
    return {
      label: 'Alerta de Deterioro',
      badgeClass:
        'border-rose-500/50 bg-rose-500/15 text-rose-300 shadow-[0_0_14px_rgba(244,63,94,0.2)]',
      icon: TrendingDown,
    }
  }
  return {
    label: 'Tendencia Estable',
    badgeClass: 'border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE]',
    icon: Activity,
  }
})

const CORE_7_KPI_UI_ORDER = Object.freeze([
  {
    key: 'kpi01GeneralProgress',
    code: 'KPI 01',
    shortTitle: 'Avance General Oficial',
    subtitle: 'Escala ponderada oficial (PR Aprobado = 70%, Listo QA = 90%, Aprobado = 100%)',
  },
  {
    key: 'kpi02ReadyToDeliver',
    code: 'KPI 02',
    shortTitle: 'En QA / Aprobado (Certificación)',
    subtitle: 'Proporción de entregables en Listo para QA, En QA y Aprobado (PR Aprobado se reporta aparte pend. pasar a QA)',
  },
  {
    key: 'kpi03PostDevWaitDays',
    code: 'KPI 03',
    shortTitle: 'Espera Post-Desarrollo (Rev / PR / QA)',
    subtitle: 'Días promedio de espera desde Fecha Fin Efectiva (menor es mejor)',
  },
  {
    key: 'kpi04StoppedImpediments',
    code: 'KPI 04',
    shortTitle: 'Tareas Frenadas / Impedimentos',
    subtitle: 'Porcentaje en Pausado, Bloqueado o Rechazado (menor es mejor)',
  },
  {
    key: 'kpi05UserStoryFocus',
    code: 'KPI 05',
    shortTitle: '¿En qué se trabaja? · Historias de Usuario',
    subtitle: 'Participación de Historias de Usuario frente a Épicas, Tareas Técnicas y Bugs',
  },
  {
    key: 'kpi06DeveloperRhythm',
    code: 'KPI 06',
    shortTitle: 'Ritmo Promedio por Desarrollador',
    subtitle: 'Avance medio individual activo sin duplicar tareas co-asignadas',
  },
  {
    key: 'kpi07BugResolutionRate',
    code: 'KPI 07',
    shortTitle: 'Errores y Resolución de Bugs',
    subtitle: 'Porcentaje de Bug / Error resueltos en recta final del ciclo',
  },
])

function formatZeroPaddedHoursFromMs(ms) {
  const safeMin = Math.max(0, Math.round(Number(ms || 0) / 60_000))
  const hh = Math.floor(safeMin / 60)
  const mm = String(safeMin % 60).padStart(2, '0')
  return `${hh}h ${mm}m`
}

function formatCompactSprintTooltipName(rawName) {
  const clean = formatCleanSprintTitle(String(rawName || 'Sprint'))
  return clean.replace(/\s*[-–—]\s*app\s*web$/i, '').trim() || clean
}

function formatPctComma1(val) {
  const n = Number(val)
  if (!Number.isFinite(n)) return '0,0'
  return n.toFixed(1).replace('.', ',')
}

const SPANISH_MONTH_INDEX = Object.freeze({
  ene: 0,
  enero: 0,
  feb: 1,
  febrero: 1,
  mar: 2,
  marzo: 2,
  abr: 3,
  abril: 3,
  may: 4,
  mayo: 4,
  jun: 5,
  junio: 5,
  jul: 6,
  julio: 6,
  ago: 7,
  agosto: 7,
  sep: 8,
  sept: 8,
  septiembre: 8,
  oct: 9,
  octubre: 9,
  nov: 10,
  noviembre: 10,
  dic: 11,
  diciembre: 11
})

function parseSimpleDateMs(rawStr, fallbackYear = 2026) {
  const s = String(rawStr || '').trim()
  if (!s) return null
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (isoMatch) {
    return Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
  }
  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/)
  if (dmyMatch) {
    return Date.UTC(Number(dmyMatch[3]), Number(dmyMatch[2]) - 1, Number(dmyMatch[1]))
  }
  const esMatch = s
    .toLowerCase()
    .replace(/\./g, '')
    .match(/(\d{1,2})\s*(?:de\s+)?([a-záéíóú]+)(?:\s*(?:de\s+)?(\d{4}))?/)
  if (esMatch) {
    const day = Number(esMatch[1])
    const mKey = esMatch[2].normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    const mIdx = SPANISH_MONTH_INDEX[mKey] ?? SPANISH_MONTH_INDEX[mKey.slice(0, 3)]
    const yr = esMatch[3] ? Number(esMatch[3]) : fallbackYear
    if (mIdx !== undefined && day >= 1 && day <= 31) {
      return Date.UTC(yr, mIdx, day)
    }
  }
  const parsed = Date.parse(s)
  return Number.isFinite(parsed) ? parsed : null
}

const sprintDurationByIdMap = computed(() => {
  void schemaStore.sprintsDatasetMap
  const map = new Map()
  const recordsById = new Map(
    (Array.isArray(props.sprintRecords) ? props.sprintRecords : [])
      .filter((r) => r && r.id)
      .map((r) => [r.id, r])
  )

  const webSprints = webMultiSprintHours.value?.sprints || []
  for (let i = 0; i < webSprints.length; i += 1) {
    const sp = webSprints[i] || {}
    const sid = sp.sprintId || `idx:${i}`
    const rec = (sp.sprintId && recordsById.get(sp.sprintId)) || null
    const rawRows = rec ? resolveSprintRows(rec, { schemaStore }) : []
    const sig = resolveSprintPeriodSignature(rec || sp, rawRows)

    const boundsStartMs =
      sig?.bounds?.startDate instanceof Date && Number.isFinite(sig.bounds.startDate.getTime())
        ? sig.bounds.startDate.getTime()
        : parseSimpleDateMs(sig?.bounds?.startKey)
    const boundsEndMs =
      sig?.bounds?.endDate instanceof Date && Number.isFinite(sig.bounds.endDate.getTime())
        ? sig.bounds.endDate.getTime()
        : parseSimpleDateMs(sig?.bounds?.endKey)

    let startMs =
      boundsStartMs ||
      (Number(sp.startMs || sig?.startMs || 0) > 0
        ? Number(sp.startMs || sig?.startMs)
        : parseSimpleDateMs(rec?.startDate || sp.startDate))
    let endMs =
      boundsEndMs ||
      (Number(sp.endMs || sig?.endMs || 0) > 0
        ? Number(sp.endMs || sig?.endMs)
        : parseSimpleDateMs(rec?.endDate || sp.endDate))

    if ((!startMs || !endMs) && (sp.periodLabel || sig?.periodLabel)) {
      const lbl = String(sp.periodLabel || sig?.periodLabel || '')
      const parts = lbl.split(/\s*[-–—]\s*/)
      if (parts.length >= 2) {
        const pStart = parseSimpleDateMs(parts[0])
        const pEnd = parseSimpleDateMs(parts[1])
        if (pStart && pEnd) {
          startMs = pStart
          endMs = pEnd
        }
      }
    }

    let days = Number(sp.durationDays || sig?.durationDays || 0)
    if ((!days || days <= 0) && startMs && endMs && endMs >= startMs) {
      days = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1)
    }
    const weeks =
      Number(sp.durationWeeks || sig?.durationWeeks || 0) > 0
        ? Number(sp.durationWeeks || sig?.durationWeeks)
        : days > 0
          ? Math.max(1, Math.round(days / 7))
          : 0

    map.set(sid, {
      days,
      weeks,
      weeksLabel: weeks === 1 ? '1 semana' : weeks > 1 ? `${weeks} semanas` : '',
      daysLabel: days === 1 ? '1 día' : days > 1 ? `${days} días` : ''
    })
  }
  return map
})

function buildExecutiveHoursDeltaExplanation({
  fromSprint,
  toSprint,
  fromHoursLabel,
  toHoursLabel,
  deltaMinutes,
  isHeaderSummary = false
}) {
  const fromName = formatCleanSprintTitle(fromSprint?.sprintName || 'Sprint inicial')
  const toName = formatCleanSprintTitle(toSprint?.sprintName || 'Sprint comparado')
  const dFrom =
    sprintDurationByIdMap.value.get(fromSprint?.sprintId || 'idx:0') || { days: 0, weeks: 0 }
  const dTo =
    sprintDurationByIdMap.value.get(toSprint?.sprintId || 'idx:1') || { days: 0, weeks: 0 }

  const hasBoth = dFrom.days > 0 && dTo.days > 0
  const diffWeeks = hasBoth && dFrom.weeks !== dTo.weeks
  const diffDays = hasBoth && !diffWeeks && Math.abs(dFrom.days - dTo.days) >= 4
  const isDifferentDuration = diffWeeks || diffDays

  const durFromLabel = diffWeeks ? dFrom.weeksLabel : dFrom.daysLabel
  const durToLabel = diffWeeks ? dTo.weeksLabel : dTo.daysLabel

  if (isHeaderSummary) {
    if (isDifferentDuration) {
      return `¿Por qué aparece en negativo? Estás comparando cortes de distinta duración (${fromName}: ${durFromLabel} vs. ${toName}: ${durToLabel}). Registrar menos horas totales en un sprint más corto es normal y NO significa menor rendimiento del equipo ni de la persona.`
    }
    return `Diferencia de horas registradas respecto al sprint anterior (${fromHoursLabel} vs. ${toHoursLabel}). Indica variación en el tiempo invertido sobre tareas del corte, no caída de calidad.`
  }

  if (Number(deltaMinutes || 0) < 0 && isDifferentDuration) {
    return `¿Por qué aparece en negativo? Estás comparando cortes de distinta duración (${fromName}: ${durFromLabel} vs. ${toName}: ${durToLabel}). Registrar menos horas totales en un sprint más corto es normal y NO significa menor rendimiento del equipo ni de la persona.`
  }

  return `Diferencia de horas registradas respecto al sprint anterior (${fromHoursLabel} vs. ${toHoursLabel}). Indica variación en el tiempo invertido sobre tareas del corte, no caída de calidad.`
}

const overallHoursDeltaExecText = computed(() => {
  const list = webMultiSprintHours.value?.sprints || []
  if (list.length < 2) return ''
  const firstSp = list[0]
  const lastSp = list[list.length - 1]
  return buildExecutiveHoursDeltaExplanation({
    fromSprint: firstSp,
    toSprint: lastSp,
    fromHoursLabel: firstSp?.formattedNetHours || '0h 0m',
    toHoursLabel: lastSp?.formattedNetHours || '0h 0m',
    deltaMinutes: webMultiSprintHours.value.deltaMinutes,
    isHeaderSummary: webMultiSprintHours.value.deltaMinutes >= 0
  })
})

function getStepSprintDeltaExecText(spIdx) {
  const list = webMultiSprintHours.value?.sprints || []
  if (spIdx <= 0 || spIdx >= list.length) return ''
  const prevSp = list[spIdx - 1]
  const currSp = list[spIdx]
  return buildExecutiveHoursDeltaExplanation({
    fromSprint: prevSp,
    toSprint: currSp,
    fromHoursLabel: prevSp?.formattedNetHours || '0h 0m',
    toHoursLabel: currSp?.formattedNetHours || '0h 0m',
    deltaMinutes: currSp?.stepDeltaMinutes || 0
  })
}

function getDevRowDeltaExecText(devRow) {
  const list = webMultiSprintHours.value?.sprints || []
  const cells = devRow?.valuesBySprint || []
  if (list.length < 2 || cells.length < 2) {
    return 'Diferencia de horas registradas entre los sprints seleccionados. Indica variación en el tiempo invertido sobre tareas del corte, no caída de calidad.'
  }
  const firstSp = list[0]
  const lastSp = list[list.length - 1]
  const firstHrs = cells[0]?.formattedHours || '0h 0m'
  const lastHrs = cells[cells.length - 1]?.formattedHours || '0h 0m'
  return buildExecutiveHoursDeltaExplanation({
    fromSprint: firstSp,
    toSprint: lastSp,
    fromHoursLabel: firstHrs,
    toHoursLabel: lastHrs,
    deltaMinutes: devRow?.deltaMinutes || 0
  })
}

// Períodos únicos deduplicados en App Web para evitar doble conteo en Torta y Tooltip ⓘ
const uniquePeriodWebSprints = computed(() => {
  const sprints = webMultiSprintHours.value.sprints || []
  if (sprints.length === 0) return []
  const byPeriod = new Map()
  for (const sp of sprints) {
    const key = sp.periodKey || sp.sprintId || sp.sprintName
    const prev = byPeriod.get(key)
    if (!prev || sp.netMinutes >= prev.netMinutes) {
      byPeriod.set(key, sp)
    }
  }
  return Array.from(byPeriod.values())
})

const webSprintsContributionTooltipLine = computed(() => {
  if (!isCurrentSquadWeb.value || uniquePeriodWebSprints.value.length === 0) return ''
  return uniquePeriodWebSprints.value
    .map((sp) => `${formatCompactSprintTooltipName(sp.sprintName)}: ${sp.formattedNetHours}`)
    .join(' · ')
})

/**
 * Gobernanza en vivo para TODOS los Squads dentro de la Comparativa Multi-Sprint:
 * - `PR Aprobado` se mantiene separado de `Control QA / En QA` y de `En Revisión`.
 * - `Listas para Entrega (QA)` cuenta únicamente `Listo para QA`, `En QA` y `Aprobado`
 *   (en Sprint 6 = `0%`, jamás `30%`), mientras `PR Aprobado (Pend. QA)` va en su
 *   propia serie ámbar (`30%` en Sprint 6).
 * - Las horas por estado se calculan y exponen EXCLUSIVAMENTE cuando `isCurrentSquadWeb === true`.
 */
const liveComparisonGovernance = computed(() => {
  void schemaStore.sprintsDatasetMap
  const allSprintsPool = Array.isArray(props.sprintRecords)
    ? props.sprintRecords.filter(Boolean)
    : []
  const sprintById = new Map(allSprintsPool.filter((s) => s.id).map((s) => [s.id, s]))

  const perSprint = []
  const bySprintId = new Map()
  const uniquePeriodsForConsolidation = new Map()

  for (let idx = 0; idx < sprintsMeta.value.length; idx += 1) {
    const spMeta = sprintsMeta.value[idx] || {}
    const sprintId = spMeta.sprintId || spMeta.id || ''
    const matchedRecord = sprintId ? sprintById.get(sprintId) : null
    const sprintRecord = matchedRecord || {
      id: sprintId,
      name: spMeta.sprintName || `Sprint ${idx + 1}`,
      detectedSprintName: spMeta.sprintName || ''
    }

    const rawRows = resolveSprintRows(sprintRecord, { schemaStore })
    const uniqueRows = deduplicateRowsByTaskIdForWebCutoff(rawRows)
    const sig = resolveSprintPeriodSignature(sprintRecord, uniqueRows)
    const periodKey = sig.periodKey || sprintId || `idx:${idx}`

    const counts = {
      approved: 0,
      controlQa: 0,
      prApproved: 0,
      inReview: 0,
      inProgress: 0,
      stopped: 0,
      todo: 0
    }
    const typeCounts = {
      features: 0,
      milestones: 0,
      tasks: 0,
      bugs: 0
    }

    const rowTaskIds = new Set()
    for (const r of uniqueRows) {
      const tid = normalizeTaskId(
        r['Task ID'] ?? r.task_id ?? r.taskId ?? r.id ?? r['ID'] ?? ''
      )
      if (tid) rowTaskIds.add(tid)

      const st = evaluateHomologatedStatus(r['Status'] ?? r.status)
      if (st.canonical === 'aprobado') counts.approved += 1
      else if (st.canonical === 'listo para qa' || st.canonical === 'en qa') counts.controlQa += 1
      else if (st.canonical === 'pr aprobado') counts.prApproved += 1
      else if (st.canonical === 'en revision') counts.inReview += 1
      else if (st.canonical === 'en progreso') counts.inProgress += 1
      else if (
        st.canonical === 'bloqueado' ||
        st.canonical === 'pausado' ||
        st.canonical === 'rechazado'
      ) {
        counts.stopped += 1
      } else {
        counts.todo += 1
      }

      const tt = classifyHumanizedTaskType(r)
      if (tt.key === 'features') typeCounts.features += 1
      else if (tt.key === 'milestones') typeCounts.milestones += 1
      else if (tt.key === 'bugs') typeCounts.bugs += 1
      else typeCounts.tasks += 1
    }

    const totalLive = uniqueRows.length
    const hasLiveRows = totalLive > 0
    const qaAndApprovedCount = counts.approved + counts.controlQa

    const fallbackTotal = Math.max(0, Number(spMeta.totalTasksCount || 0))
    const fallbackPrCount = Number(spMeta.prApprovedCount || spMeta.prApprovedTasksCount || 0)
    const fallbackPrPct =
      spMeta.prApprovedPercent !== undefined
        ? Number(spMeta.prApprovedPercent || 0)
        : fallbackTotal > 0 && fallbackPrCount > 0
          ? Math.round((fallbackPrCount / fallbackTotal) * 1000) / 10
          : 0
    const fallbackQaPct = Number(
      spMeta.qaAndApprovedPercent ?? spMeta.readyToDeliverPercent ?? 0
    )

    const readyToDeliverQaPct = hasLiveRows
      ? Math.round((qaAndApprovedCount / totalLive) * 1000) / 10
      : fallbackQaPct
    const prApprovedPct = hasLiveRows
      ? Math.round((counts.prApproved / totalLive) * 1000) / 10
      : fallbackPrPct

    // Horas por estado y categoría estrictamente aisladas bajo candado App Web (ID 004)
    const netMsByBucket = {
      approved: 0,
      controlQa: 0,
      prApproved: 0,
      inReview: 0,
      inProgress: 0,
      stopped: 0,
      todo: 0
    }
    const netMsByTypeBucket = {
      features: 0,
      milestones: 0,
      tasks: 0,
      bugs: 0
    }

    if (isCurrentSquadWeb.value && hasLiveRows) {
      const spWebHours = consolidateAppWebSprintHours({
        rows: rawRows,
        sprintId,
        sprintName: spMeta.sprintName || sprintRecord.name || '',
        productId: props.productId,
        squadName: props.portfolioName,
        allProductSprints: allSprintsPool.length > 0 ? allSprintsPool : [sprintRecord],
        schemaStore,
        isDeveloperExcluded: (devName) =>
          usersStore.isDeveloperExcludedFromSprint(
            devName,
            sprintRecord.name || spMeta.sprintName,
            sprintId
          )
      })
      for (const t of spWebHours.evaluatedTasks || []) {
        const canon = t.statusKey
        const ms = Number(t.netMs || 0)
        if (canon === 'aprobado') netMsByBucket.approved += ms
        else if (canon === 'listo para qa' || canon === 'en qa') netMsByBucket.controlQa += ms
        else if (canon === 'pr aprobado') netMsByBucket.prApproved += ms
        else if (canon === 'en revision') netMsByBucket.inReview += ms
        else if (canon === 'en progreso') netMsByBucket.inProgress += ms
        else if (canon === 'bloqueado' || canon === 'pausado' || canon === 'rechazado') {
          netMsByBucket.stopped += ms
        } else {
          netMsByBucket.todo += ms
        }

        const tt = classifyHumanizedTaskType(t.row || {})
        if (tt.key === 'features') netMsByTypeBucket.features += ms
        else if (tt.key === 'milestones') netMsByTypeBucket.milestones += ms
        else if (tt.key === 'bugs') netMsByTypeBucket.bugs += ms
        else netMsByTypeBucket.tasks += ms
      }
    }

    const entry = {
      sprintId,
      periodKey,
      hasLiveRows,
      totalLive,
      counts,
      typeCounts,
      netMsByBucket,
      netMsByTypeBucket,
      rowTaskIds,
      readyToDeliverQaPct,
      prApprovedPct
    }

    perSprint.push(entry)
    if (sprintId) bySprintId.set(sprintId, entry)

    const existingPeriod = uniquePeriodsForConsolidation.get(periodKey)
    if (!existingPeriod || entry.totalLive >= existingPeriod.totalLive) {
      uniquePeriodsForConsolidation.set(periodKey, entry)
    }
  }

  const uniqueEntries = Array.from(uniquePeriodsForConsolidation.values())
  const anyLiveRows = uniqueEntries.some((e) => e.hasLiveRows)

  const consolidatedCounts = {
    approved: 0,
    controlQa: 0,
    prApproved: 0,
    inReview: 0,
    inProgress: 0,
    stopped: 0,
    todo: 0
  }
  const consolidatedMs = {
    approved: 0,
    controlQa: 0,
    prApproved: 0,
    inReview: 0,
    inProgress: 0,
    stopped: 0,
    todo: 0
  }
  const consolidatedTypeCounts = {
    features: 0,
    milestones: 0,
    tasks: 0,
    bugs: 0
  }
  const consolidatedTypeMs = {
    features: 0,
    milestones: 0,
    tasks: 0,
    bugs: 0
  }

  // Carry-Over de tareas repetidas por Task ID entre períodos únicos comparados
  const seenPriorTaskIds = new Set()
  const carriedTaskIds = new Set()
  const allUniqueTaskIds = new Set()

  uniqueEntries.forEach((e, idx) => {
    for (const k of Object.keys(consolidatedCounts)) {
      consolidatedCounts[k] += e.counts[k] || 0
      consolidatedMs[k] += e.netMsByBucket[k] || 0
    }
    for (const tk of Object.keys(consolidatedTypeCounts)) {
      consolidatedTypeCounts[tk] += e.typeCounts?.[tk] || 0
      consolidatedTypeMs[tk] += e.netMsByTypeBucket?.[tk] || 0
    }
    for (const tid of e.rowTaskIds) {
      allUniqueTaskIds.add(tid)
      if (idx > 0 && seenPriorTaskIds.has(tid)) {
        carriedTaskIds.add(tid)
      }
    }
    for (const tid of e.rowTaskIds) {
      seenPriorTaskIds.add(tid)
    }
  })

  // Fallback seguro si no hay filas crudas en memoria (consume pieConsolidated)
  if (!anyLiveRows) {
    const pieRaw =
      props.summary?.comparativeCharts?.doughnut ||
      props.summary?.multiSprintCharts?.pieConsolidated ||
      null
    const rawLabels = pieRaw?.labels || []
    const rawVals = pieRaw?.datasets?.[0]?.data || []
    rawLabels.forEach((lbl, i) => {
      const low = String(lbl || '').toLowerCase()
      const val = Number(rawVals[i] || 0)
      if (low.includes('aprobado / cerrado')) consolidatedCounts.approved += val
      else if (low.includes('qa')) consolidatedCounts.controlQa += val
      else if (low.includes('pr aprob') && !low.includes('revisión')) consolidatedCounts.prApproved += val
      else if (low.includes('revisión')) consolidatedCounts.inReview += val
      else if (low.includes('desarrollo')) consolidatedCounts.inProgress += val
      else if (low.includes('rechazado') || low.includes('frenad')) consolidatedCounts.stopped += val
      else consolidatedCounts.todo += val
    })
    const wtRaw = pieRaw?.variants?.byAgileWorkType
    if (wtRaw && Array.isArray(wtRaw.labels)) {
      wtRaw.labels.forEach((lbl, i) => {
        const low = String(lbl || '').toLowerCase()
        const val = Number(wtRaw.data?.[i] || 0)
        if (low.includes('historia') || low.includes('feature')) consolidatedTypeCounts.features += val
        else if (low.includes('épica') || low.includes('epica') || low.includes('hito') || low.includes('milestone')) consolidatedTypeCounts.milestones += val
        else if (low.includes('bug') || low.includes('error') || low.includes('incidencia')) consolidatedTypeCounts.bugs += val
        else consolidatedTypeCounts.tasks += val
      })
    }
  }

  const isWeb = isCurrentSquadWeb.value
  const statusSlices = [
    {
      key: 'approved',
      label: 'Aprobado / Cerrado',
      color: '#10B981',
      count: consolidatedCounts.approved,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedMs.approved) : ''
    },
    {
      key: 'controlQa',
      label: 'Control QA / En QA',
      color: '#14B8A6',
      count: consolidatedCounts.controlQa,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedMs.controlQa) : ''
    },
    {
      key: 'prApproved',
      label: 'PR Aprobado (Pend. pasar a QA)',
      color: '#22C55E',
      count: consolidatedCounts.prApproved,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedMs.prApproved) : ''
    },
    {
      key: 'inReview',
      label: 'En Revisión',
      color: '#D97706',
      count: consolidatedCounts.inReview,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedMs.inReview) : ''
    },
    {
      key: 'inProgress',
      label: 'En Desarrollo',
      color: '#EAB308',
      count: consolidatedCounts.inProgress,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedMs.inProgress) : ''
    },
    {
      key: 'stopped',
      label: 'Frenado / Rechazado',
      color: '#EC4899',
      count: consolidatedCounts.stopped,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedMs.stopped) : ''
    },
    {
      key: 'todo',
      label: 'Por Hacer / Pendiente',
      color: '#64748B',
      count: consolidatedCounts.todo,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedMs.todo) : ''
    }
  ]

  const palette = activeTheme.value.series
  const agileTypeSlices = [
    {
      key: 'features',
      label: 'Historia de Usuario (Features)',
      color: palette[1] || '#BEF264',
      count: consolidatedTypeCounts.features,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedTypeMs.features) : ''
    },
    {
      key: 'milestones',
      label: 'Épica / Hito (Milestones)',
      color: palette[0] || '#22D3EE',
      count: consolidatedTypeCounts.milestones,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedTypeMs.milestones) : ''
    },
    {
      key: 'tasks',
      label: 'Tarea Técnica / Ejecución',
      color: palette[2] || '#F59E0B',
      count: consolidatedTypeCounts.tasks,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedTypeMs.tasks) : ''
    },
    {
      key: 'bugs',
      label: 'Bug / Error (Incidencias)',
      color: activeTheme.value.danger || '#F43F5E',
      count: consolidatedTypeCounts.bugs,
      formattedHours: isWeb ? formatZeroPaddedHoursFromMs(consolidatedTypeMs.bugs) : ''
    }
  ]

  const carryOverPct =
    allUniqueTaskIds.size > 0
      ? Math.round((carriedTaskIds.size / allUniqueTaskIds.size) * 1000) / 10
      : 0

  return {
    perSprint,
    bySprintId,
    anyLiveRows,
    statusSlices,
    agileTypeSlices,
    carryOverSummary: {
      hasLiveRows: anyLiveRows && allUniqueTaskIds.size > 0,
      pct: carryOverPct,
      carriedCount: carriedTaskIds.size,
      totalUniqueTasks: allUniqueTaskIds.size
    }
  }
})

const core7KpisRows = computed(() => {
  const evolutionMap = props.summary?.coreKpiEvolution || {}
  const stepPairs = Array.isArray(props.summary?.sprintOverSprintVariations)
    ? props.summary.sprintOverSprintVariations
    : []

  return CORE_7_KPI_UI_ORDER.map((meta, index) => {
    const rawEntry = evolutionMap[meta.key] || {}
    const valuesBySprint = Array.isArray(rawEntry.valuesBySprint)
      ? rawEntry.valuesBySprint
      : []

    const stepDeltasByToSprintId = {}
    for (const pair of stepPairs) {
      const deltaObj = pair?.coreKpiDeltas?.[meta.key]
      if (pair?.toSprintId && deltaObj) {
        stepDeltasByToSprintId[pair.toSprintId] = deltaObj
      }
    }

    const mappedSprintValues = valuesBySprint.map((sp, spIdx) => {
      const sprintMetaObj = sprintsMeta.value[spIdx] || {}
      const liveGov = liveComparisonGovernance.value.bySprintId.get(sp.sprintId)
      const governedValue =
        meta.key === 'kpi02ReadyToDeliver' && liveGov?.hasLiveRows
          ? liveGov.readyToDeliverQaPct
          : sp.value

      return {
        ...sp,
        value: governedValue,
        stepDelta:
          spIdx > 0 ? stepDeltasByToSprintId[sp.sprintId] || null : null,
        webHoursBadge: (() => {
          if (meta.key !== 'kpi04StoppedImpediments' || !hasAnyWebHoursInComparison.value) {
            return ''
          }
          const consolidatedSp = webMultiSprintHours.value.bySprintId?.get(sp.sprintId)
          if (consolidatedSp?.formattedNetHours) {
            return consolidatedSp.formattedNetHours
          }
          return sprintMetaObj.isWebSquad && sprintMetaObj.webTotalHoursFormatted
            ? sprintMetaObj.webTotalHoursFormatted
            : ''
        })(),
        bugsExtraLabel:
          meta.key === 'kpi07BugResolutionRate'
            ? `${Number(sprintMetaObj.totalReportedBugs || 0)} bugs${
                Number(sprintMetaObj.crossSupportBugsCount || 0) > 0
                  ? ` · ${sprintMetaObj.crossSupportBugsCount} apoyo cruzado`
                  : ''
              }`
            : '',
      }
    })

    let governedAverage = rawEntry.average ?? null
    if (
      meta.key === 'kpi02ReadyToDeliver' &&
      liveComparisonGovernance.value.anyLiveRows &&
      mappedSprintValues.length > 0
    ) {
      const validNums = mappedSprintValues
        .map((v) => Number(v.value))
        .filter((n) => Number.isFinite(n))
      if (validNums.length > 0) {
        governedAverage =
          Math.round((validNums.reduce((a, b) => a + b, 0) / validNums.length) * 10) / 10
      }
    }

    return {
      ...meta,
      accentColor:
        activeTheme.value.series[index % activeTheme.value.series.length],
      unit: rawEntry.unit || '%',
      lowerIsBetter: Boolean(rawEntry.lowerIsBetter),
      average: governedAverage,
      min: rawEntry.min ?? null,
      max: rawEntry.max ?? null,
      netVariation: rawEntry.netVariation || {
        percentageVariation: 0,
        absoluteDelta: 0,
        trendDirection: 'FLAT',
        trendSemantic: 'NEUTRAL',
      },
      valuesBySprint: mappedSprintValues,
    }
  })
})

const pinnedMetricsRows = computed(() =>
  Array.isArray(props.summary?.pinnedMetricsEvolution)
    ? props.summary.pinnedMetricsEvolution
    : []
)

function formatScalarValue(value, unit = '%') {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return 'Sin datos CSV'
  }
  const num = Number(value)
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(1)
  if (unit === '%' || unit === 'percentage') return `${formatted}%`
  if (unit === 'días' || unit === 'days') return `${formatted} d`
  if (unit === 'horas' || unit === 'hours') return `${formatted} h`
  if (unit === 'count') return formatted
  return `${formatted} ${unit}`.trim()
}

function formatVariationBadge(variation) {
  if (
    !variation ||
    variation.percentageVariation === null ||
    variation.percentageVariation === undefined
  ) {
    return {
      text: 'Sin base previa',
      classes: 'border-slate-700 bg-slate-800/80 text-slate-400',
      direction: 'FLAT',
    }
  }
  const pct = Number(variation.percentageVariation || 0)
  const sign = pct > 0 ? '+' : ''
  const text = `${sign}${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`

  if (variation.trendSemantic === 'POSITIVE') {
    return {
      text,
      classes:
        'border-[#BEF264]/45 bg-[#BEF264]/15 text-[#BEF264] shadow-[0_0_10px_rgba(190,242,100,0.12)]',
      direction: variation.trendDirection || 'UP',
    }
  }
  if (variation.trendSemantic === 'NEGATIVE') {
    return {
      text,
      classes:
        'border-rose-500/45 bg-rose-500/15 text-rose-300 shadow-[0_0_10px_rgba(244,63,94,0.12)]',
      direction: variation.trendDirection || 'DOWN',
    }
  }
  return {
    text: '0%',
    classes: 'border-slate-700 bg-slate-800/80 text-slate-300',
    direction: 'FLAT',
  }
}

// ============================================================================
// 5. DATASETS ECHARTS REACTIVOS AL TEMA ACTIVO (`Barras | Área | Torta`)
// ============================================================================
const barSeriesMeta = computed(() => {
  return [
    {
      label: 'Avance General (%)',
      color: '#22D3EE',
      data: sprintsMeta.value.map((s) => Number(s.generalProgressPercent || 0)),
    },
    {
      label: 'Listas para Entrega (QA)',
      color: '#14B8A6',
      data: sprintsMeta.value.map((s, idx) => {
        const liveGov =
          liveComparisonGovernance.value.bySprintId.get(s.sprintId) ||
          liveComparisonGovernance.value.perSprint[idx]
        return liveGov ? Number(liveGov.readyToDeliverQaPct || 0) : Number(s.readyToDeliverPercent || 0)
      }),
    },
    {
      label: 'PR Aprobado (Pend. QA)',
      color: '#22C55E',
      isPrApprovedSeries: true,
      execTooltip: PR_APPROVED_EXEC_TOOLTIP,
      data: sprintsMeta.value.map((s, idx) => {
        const liveGov =
          liveComparisonGovernance.value.bySprintId.get(s.sprintId) ||
          liveComparisonGovernance.value.perSprint[idx]
        return liveGov ? Number(liveGov.prApprovedPct || 0) : 0
      }),
    },
    {
      label: 'Ritmo Desarrollador (%)',
      color: '#BEF264',
      data: sprintsMeta.value.map((s) =>
        Number(s.developerAverageProgressPercent || 0)
      ),
    },
    {
      label: 'Resolución de Bugs (%)',
      color: '#10B981',
      data: sprintsMeta.value.map((s) => Number(s.bugResolutionPercent || 0)),
    },
    {
      label: 'Tareas Frenadas (%)',
      color: '#EC4899',
      data: sprintsMeta.value.map((s) =>
        Number(s.stoppedImpedimentsPercent || 0)
      ),
    },
  ]
})

const SPRINT_TIME_LOGGED_PALETTE = Object.freeze([
  '#00D4FF',
  '#BEF264',
  '#14B8A6',
  '#38BDF8',
  '#F59E0B',
  '#FB7185'
])

const reactiveDoughnutChartData = computed(() => {
  if (
    isCurrentSquadWeb.value &&
    activeDoughnutVariant.value === 'timeLogged' &&
    webMultiSprintHours.value.isAppWeb
  ) {
    if (timeLoggedSliceMode.value === 'developer') {
      const devs = webMultiSprintHours.value.developers || []
      let assignedDevIdx = 0
      const devColors = devs.map((d) => {
        const isUnassigned =
          Boolean(d.isUnassigned) ||
          d.key === '__unassigned__' ||
          /sin asignar|sin responsable/i.test(String(d.name || ''))
        if (isUnassigned) return '#64748b'
        const color = SPRINT_TIME_LOGGED_PALETTE[assignedDevIdx % SPRINT_TIME_LOGGED_PALETTE.length]
        assignedDevIdx += 1
        return color
      })
      return {
        isTimeLogged: true,
        isStatusWithWebHours: false,
        keys: devs.map((d, idx) => `dev:${d.key || idx}`),
        labels: devs.map((d) =>
          d.isUnassigned || /sin asignar|sin responsable/i.test(String(d.name || ''))
            ? 'Sin asignar'
            : d.name
        ),
        subLabels: devs.map(() => ''),
        datasets: [
          {
            label: 'Horas Netas por Desarrollador',
            data: devs.map((d) => d.totalNetMinutes),
            formattedValues: devs.map((d) => d.formattedTotalHours),
            backgroundColor: devColors,
            borderColor: 'transparent',
            borderWidth: 0,
            hoverOffset: 8,
          },
        ],
      }
    }

    // Por defecto al abrir en App Web: desglose de Horas Invertidas por Sprint comparado
    const sprintSlices =
      uniquePeriodWebSprints.value.length >= 2
        ? uniquePeriodWebSprints.value
        : webMultiSprintHours.value.sprints || []

    return {
      isTimeLogged: true,
      isStatusWithWebHours: false,
      keys: sprintSlices.map((sp, idx) => `sp:${sp.sprintId || sp.periodKey || idx}`),
      labels: sprintSlices.map((sp, idx) =>
        formatCleanSprintTitle(sp.sprintName || `Sprint ${idx + 1}`)
      ),
      subLabels: sprintSlices.map((sp) => sp.periodLabel || ''),
      datasets: [
        {
          label: 'Horas Netas por Sprint',
          data: sprintSlices.map((sp) => Number(sp.netMinutes || 0)),
          formattedValues: sprintSlices.map((sp) => sp.formattedNetHours),
          backgroundColor: sprintSlices.map(
            (_, idx) => SPRINT_TIME_LOGGED_PALETTE[idx % SPRINT_TIME_LOGGED_PALETTE.length]
          ),
          borderColor: 'transparent',
          borderWidth: 0,
          hoverOffset: 8,
        },
      ],
    }
  }

  if (activeDoughnutVariant.value === 'agileWorkType') {
    const agileSlices = liveComparisonGovernance.value.agileTypeSlices || []
    return {
      isTimeLogged: false,
      isStatusWithWebHours: Boolean(isCurrentSquadWeb.value),
      keys: agileSlices.map((s) => `agile:${s.key}`),
      labels: agileSlices.map((s) => s.label),
      subLabels: [],
      datasets: [
        {
          label: 'Consolidado por Categoría Agile',
          data: agileSlices.map((s) => s.count),
          formattedValues: agileSlices.map((s) => (isCurrentSquadWeb.value ? s.formattedHours || '' : '')),
          backgroundColor: agileSlices.map((s) => s.color),
          borderColor: 'transparent',
          borderWidth: 0,
          hoverOffset: 8,
        },
      ],
    }
  }

  // Gobernanza: 7 tajadas separadas (`PR Aprobado` independiente de `En Revisión` y de `Control QA / En QA`)
  const slices = liveComparisonGovernance.value.statusSlices
  return {
    isTimeLogged: false,
    isStatusWithWebHours: Boolean(isCurrentSquadWeb.value),
    keys: slices.map((s) => `status:${s.key}`),
    labels: slices.map((s) => s.label),
    subLabels: [],
    datasets: [
      {
        label: 'Consolidado por Estado ClickUp',
        data: slices.map((s) => s.count),
        formattedValues: slices.map((s) => (isCurrentSquadWeb.value ? s.formattedHours || '' : '')),
        backgroundColor: slices.map((s) => s.color),
        borderColor: 'transparent',
        borderWidth: 0,
        hoverOffset: 8,
      },
    ],
  }
})

function splitLongParentheticalLabel(rawLabel) {
  const clean = String(rawLabel || '').trim()
  if (/^pr aprobado/i.test(clean)) {
    const parenMatch = clean.match(/^(pr aprobado)\s*(\([^)]+\))$/i)
    if (parenMatch) {
      return {
        primaryTitle: parenMatch[1].trim(),
        parentheticalNote: parenMatch[2].trim(),
        isPrApproved: true
      }
    }
  }
  if (clean.length > 22) {
    const genericMatch = clean.match(/^(.+?)\s*(\([^)]+\))$/)
    if (genericMatch) {
      return {
        primaryTitle: genericMatch[1].trim(),
        parentheticalNote: genericMatch[2].trim(),
        isPrApproved: false
      }
    }
  }
  return {
    primaryTitle: clean,
    parentheticalNote: '',
    isPrApproved: /pr aprobado/i.test(clean)
  }
}

const doughnutBreakdownItems = computed(() => {
  const chart = reactiveDoughnutChartData.value
  const keys = chart.keys || []
  const labels = chart.labels || []
  const subLabels = chart.subLabels || []
  const values = chart.datasets?.[0]?.data || []
  const formattedValues = chart.datasets?.[0]?.formattedValues || []
  const colors = chart.datasets?.[0]?.backgroundColor || []
  const hiddenSet = new Set(activeHiddenDoughnutKeys.value)

  const rawEntries = labels.map((lbl, idx) => {
    const key = keys[idx] || `slice:${idx}`
    const count = Number(values[idx] || 0)
    const active = !hiddenSet.has(key)
    const splitMeta = splitLongParentheticalLabel(lbl)
    return {
      key,
      label: lbl,
      primaryTitle: splitMeta.primaryTitle,
      parentheticalNote: splitMeta.parentheticalNote,
      subLabel: subLabels[idx] || '',
      count,
      active,
      isTimeLogged: Boolean(chart.isTimeLogged),
      isStatusWithWebHours: Boolean(chart.isStatusWithWebHours),
      isPrApprovedSlice: splitMeta.isPrApproved,
      formattedHours: formattedValues[idx] || '',
      color: colors[idx] || '#22D3EE',
    }
  })

  const visibleTotal = rawEntries
    .filter((it) => it.active)
    .reduce((acc, it) => acc + it.count, 0)

  return rawEntries.map((it) => {
    const pct = it.active && visibleTotal > 0 ? ((it.count / visibleTotal) * 100).toFixed(1) : '0.0'
    const pctComma = pct.replace('.', ',')
    const shortName = it.primaryTitle || it.label
    const chipSummary = it.isTimeLogged
      ? `${it.formattedHours || '0h 00m'} (${pctComma}%)`
      : it.isStatusWithWebHours && it.formattedHours
        ? `${pctComma}% · ${it.formattedHours} (${it.count})`
        : `${pctComma}% (${it.count})`
    return {
      ...it,
      pct,
      pctComma,
      chipLabel: `${shortName} · ${chipSummary}`
    }
  })
})

const webHoursBarFilterChips = computed(() => {
  const webSprints = webMultiSprintHours.value.sprints || []
  const hiddenSet = new Set(hiddenTimeSprintSliceKeys.value)
  const rawList = webSprints.map((sp, idx) => {
    const key = `sp:${sp.sprintId || sp.periodKey || idx}`
    const cleanName = formatCleanSprintTitle(sp.sprintName || `Sprint ${idx + 1}`)
    const mins = Number(sp.netMinutes || 0)
    const active = !hiddenSet.has(key)
    return {
      key,
      rawName: cleanName,
      netMinutes: mins,
      formattedNetHours: sp.formattedNetHours || '0h 00m',
      periodLabel: sp.periodLabel || '',
      stepDeltaMinutes: sp.stepDeltaMinutes || 0,
      idx,
      color: SPRINT_TIME_LOGGED_PALETTE[idx % SPRINT_TIME_LOGGED_PALETTE.length],
      active
    }
  })
  const visibleMins = rawList
    .filter((it) => it.active)
    .reduce((acc, it) => acc + it.netMinutes, 0)

  return rawList.map((it) => {
    const pct =
      it.active && visibleMins > 0 ? ((it.netMinutes / visibleMins) * 100).toFixed(1) : '0.0'
    const pctComma = pct.replace('.', ',')
    return {
      ...it,
      pctComma,
      chipLabel: `${it.rawName} · ${it.formattedNetHours} (${pctComma}%)`
    }
  })
})

function polishComparisonDonutOption(
  opt,
  {
    centerValue = '',
    centerLabel = '',
    richSlices = [],
    isHoursMode = false,
    isEmptyState = false
  } = {}
) {
  if (!opt || typeof opt !== 'object') return opt
  const next = { ...opt }

  if (isEmptyState) {
    next.color = ['#334155']
  }

  const valLen = String(centerValue || '').length
  const valFontSize = valLen >= 9 ? 16 : valLen >= 7 ? 18 : valLen >= 5 ? 20 : 22
  next.title = {
    ...(next.title || {}),
    text: String(centerValue || ''),
    subtext: String(centerLabel || ''),
    left: 'center',
    top: 'center',
    itemGap: 3,
    textStyle: {
      ...(next.title?.textStyle || {}),
      color: isEmptyState ? '#94A3B8' : '#FFFFFF',
      fontSize: valFontSize,
      fontWeight: 800,
      fontFamily: "'Space Grotesk', ui-monospace, sans-serif",
      textBorderColor: 'transparent',
      textBorderWidth: 0
    },
    subtextStyle: {
      ...(next.title?.subtextStyle || {}),
      color: '#94A3B8',
      fontSize: 10.5,
      fontWeight: 600,
      fontFamily: "'Plus Jakarta Sans', Inter, sans-serif",
      textBorderColor: 'transparent',
      textBorderWidth: 0
    }
  }

  if (Array.isArray(next.series) && next.series.length > 0) {
    next.series = next.series.map((s, sIdx) => {
      if (sIdx !== 0 || s?.type !== 'pie') return s
      const sanitizedData = Array.isArray(s.data)
        ? s.data.map((d) =>
            d && typeof d === 'object'
              ? {
                  ...d,
                  itemStyle: isEmptyState
                    ? {
                        color: '#334155',
                        borderColor: 'rgba(148, 163, 184, 0.22)',
                        borderWidth: 1,
                        shadowBlur: 0,
                        shadowColor: 'transparent'
                      }
                    : {
                        ...(d.itemStyle || {}),
                        borderColor: 'transparent',
                        borderWidth: 0
                      },
                  emphasis: {
                    ...(d.emphasis || {}),
                    scale: !isEmptyState,
                    itemStyle: {
                      ...(d.emphasis?.itemStyle || {}),
                      borderColor: 'transparent',
                      borderWidth: 0,
                      ...(isEmptyState ? { color: '#334155', shadowBlur: 0 } : {})
                    }
                  }
                }
              : d
          )
        : s.data

      const primarySliceColor =
        !isEmptyState && Array.isArray(next.color) && next.color[0] ? next.color[0] : '#22D3EE'

      return {
        ...s,
        data: sanitizedData,
        // Cutout interior ~69% sin bordes negros entre tajadas (separación por padAngle) y etiquetas fuera del aro
        radius: ['42%', '60%'],
        center: ['50%', '50%'],
        padAngle: isEmptyState ? 0 : 2,
        minAngle: isEmptyState ? 0 : 6,
        avoidLabelOverlap: true,
        minShowLabelAngle: 0,
        labelLayout: {
          hideOverlap: false
        },
        itemStyle: {
          ...(s.itemStyle || {}),
          borderColor: 'transparent',
          borderWidth: 0,
          borderRadius: 4,
          shadowBlur: isEmptyState ? 0 : 14,
          shadowColor: isEmptyState ? 'transparent' : withAlpha(primarySliceColor, 0.28)
        },
        emphasis: {
          ...(s.emphasis || {}),
          scale: !isEmptyState,
          scaleSize: isEmptyState ? 0 : 5,
          itemStyle: {
            ...(s.emphasis?.itemStyle || {}),
            borderColor: 'transparent',
            borderWidth: 0
          }
        },
        labelLine: {
          show: true,
          length: 14,
          length2: 12,
          smooth: 0.15,
          lineStyle: {
            width: 1.35,
            opacity: isEmptyState ? 0.55 : 0.9,
            ...(isEmptyState ? { color: '#64748b' } : {})
          }
        },
        label: {
          show: true,
          minMargin: 10,
          position: 'outside',
          alignTo: 'none',
          bleedMargin: 6,
          distanceToLabelLine: 5,
          overflow: 'none',
          textBorderColor: 'transparent',
          textBorderWidth: 0,
          formatter: (params) => {
            const sliceMeta = richSlices[params.dataIndex]
            const rawTitle = sliceMeta ? sliceMeta.cleanTitle : String(params.name || '')
            const splitMeta = splitLongParentheticalLabel(rawTitle)
            if (!sliceMeta) {
              return splitMeta.parentheticalNote
                ? `{title|${splitMeta.primaryTitle}}\n{sub|${splitMeta.parentheticalNote}}`
                : `{title|${splitMeta.primaryTitle}}`
            }
            if (splitMeta.parentheticalNote) {
              const subTag = splitMeta.isPrApproved ? 'subPr' : 'sub'
              return `{title|${splitMeta.primaryTitle}}\n{${subTag}|${splitMeta.parentheticalNote}}\n{meta|${sliceMeta.secondLine}}`
            }
            return `{title|${splitMeta.primaryTitle}}\n{meta|${sliceMeta.secondLine}}`
          },
          rich: {
            title: {
              fontSize: 11.5,
              fontWeight: 700,
              color: isEmptyState ? '#94A3B8' : '#F1F5F9',
              lineHeight: 15,
              padding: [0, 0, 1, 0],
              textBorderColor: 'transparent',
              textBorderWidth: 0
            },
            sub: {
              fontSize: 10.5,
              fontWeight: 600,
              color: '#CBD5E1',
              lineHeight: 14,
              padding: [0, 0, 2, 0],
              textBorderColor: 'transparent',
              textBorderWidth: 0
            },
            subPr: {
              fontSize: 10.5,
              fontWeight: 700,
              color: '#FCD34D',
              lineHeight: 14,
              padding: [0, 0, 2, 0],
              textBorderColor: 'transparent',
              textBorderWidth: 0
            },
            meta: {
              fontSize: 11,
              fontWeight: 700,
              fontFamily:
                'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
              color: isEmptyState ? '#64748B' : isHoursMode ? '#22D3EE' : '#CBD5E1',
              lineHeight: 15,
              textBorderColor: 'transparent',
              textBorderWidth: 0
            }
          }
        }
      }
    })
  }

  if (next.tooltip) {
    next.tooltip = {
      ...next.tooltip,
      confine: true,
      extraCssText: `${next.tooltip.extraCssText || ''}; max-width: 340px; white-space: normal;`,
      ...(isEmptyState
        ? {
            formatter: () =>
              isHoursMode
                ? '<div style="font-weight:800;color:#F8FAFC;margin-bottom:2px">Sin horas en filtro</div><div style="color:#94A3B8;font-size:11px">0h 00m en filtro activo</div>'
                : '<div style="font-weight:800;color:#F8FAFC;margin-bottom:2px">Sin datos en filtro</div><div style="color:#94A3B8;font-size:11px">0 entregables en filtro activo</div>'
          }
        : {})
    }
  }

  return next
}

/**
 * Instancia única de Apache ECharts para `Barras | Área | Torta`: la misma gráfica
 * transiciona suavemente (universalTransition) al alternar la modalidad.
 */
const comparisonChartOption = computed(() => {
  const mode =
    activeChartType.value === 'bars'
      ? 'bar'
      : activeChartType.value === 'area'
        ? 'area'
        : 'donut'

  const isWebHoursDonut =
    isCurrentSquadWeb.value &&
    activeDoughnutVariant.value === 'timeLogged' &&
    webMultiSprintHours.value.isAppWeb

  const isWebHoursBarsOrArea =
    isCurrentSquadWeb.value &&
    barViewVariant.value === 'webHours' &&
    webMultiSprintHours.value.isAppWeb

  if (mode === 'donut') {
    const activePositiveSlices = doughnutBreakdownItems.value.filter(
      (it) => it.active && Number(it.count || 0) > 0
    )

    if (activePositiveSlices.length === 0) {
      const emptyLabel = isWebHoursDonut ? 'Sin horas en filtro' : 'Sin datos en filtro'
      const emptySecondLine = isWebHoursDonut ? '0h 00m · 0 tareas' : '0 entregables en filtro'
      const emptyCenterValue = isWebHoursDonut ? '0h 00m' : '0'
      const emptyCenterLabel = isWebHoursDonut ? 'horas netas' : 'entregables'
      const baseEmptyOpt = buildEChartOption({
        mode: 'donut',
        items: [
          {
            key: 'empty',
            name: emptyLabel,
            fullName: emptyLabel,
            color: '#334155',
            detail: [emptySecondLine]
          }
        ],
        series: [{ key: 'empty', name: emptyLabel, color: '#334155', values: [1] }],
        donutValues: [1],
        donutCenter: { value: emptyCenterValue, label: emptyCenterLabel },
        formatValue: () => emptyCenterValue
      })
      return polishComparisonDonutOption(baseEmptyOpt, {
        centerValue: emptyCenterValue,
        centerLabel: emptyCenterLabel,
        richSlices: [{ cleanTitle: emptyLabel, secondLine: emptySecondLine }],
        isHoursMode: isWebHoursDonut,
        isEmptyState: true
      })
    }

    const visibleTotal = activePositiveSlices.reduce((acc, it) => acc + Number(it.count || 0), 0)
    const values = activePositiveSlices.map((it) => Number(it.count || 0))

    if (isWebHoursDonut) {
      const centerHoursValue =
        timeLoggedSliceMode.value === 'sprint' && hiddenTimeSprintSliceKeys.value.length === 0
          ? webMultiSprintHours.value.formattedTotalNetHours
          : formatMsAsHoursMinutes(visibleTotal * 60_000)

      const richSlices = []
      const items = activePositiveSlices.map((it) => {
        const hrsText =
          it.formattedHours || formatMsAsHoursMinutes(Number(it.count || 0) * 60_000)
        const cleanTitle = String(it.label || '').trim()
        richSlices.push({
          cleanTitle,
          secondLine: `${hrsText} · ${it.pctComma}%`
        })
        return {
          key: it.key,
          name: cleanTitle,
          fullName: cleanTitle,
          color: it.color || '#00D4FF',
          detail: [
            `Horas netas: ${hrsText}`,
            `${it.pctComma}% del tiempo neto visible`
          ],
        }
      })
      const baseOpt = buildEChartOption({
        mode: 'donut',
        items,
        series: [{ key: 'horas', name: 'Horas Netas', color: '#00D4FF', values }],
        donutValues: values,
        donutCenter: {
          value: centerHoursValue,
          label: 'horas netas'
        },
        formatValue: (v) => formatMsAsHoursMinutes(Number(v || 0) * 60_000),
      })
      return polishComparisonDonutOption(baseOpt, {
        centerValue: centerHoursValue,
        centerLabel: 'horas netas',
        richSlices,
        isHoursMode: true,
        isEmptyState: false
      })
    }

    const richSlices = []
    const items = activePositiveSlices.map((it) => {
      const cleanTitle = String(it.label || '').trim()
      const detail = [`${it.pctComma}% del universo visible`]
      if (it.isStatusWithWebHours && it.formattedHours) {
        detail.push(`Horas netas: ${it.formattedHours}`)
      }
      if (it.isPrApprovedSlice) {
        detail.push(`ⓘ ${PR_APPROVED_EXEC_TOOLTIP}`)
      }
      richSlices.push({
        cleanTitle,
        secondLine:
          it.isStatusWithWebHours && it.formattedHours
            ? `${it.formattedHours} · ${it.pctComma}%`
            : `${it.count} · ${it.pctComma}%`
      })
      return {
        key: it.key,
        name: cleanTitle,
        fullName: cleanTitle,
        color: it.color || '#22D3EE',
        detail,
      }
    })
    const baseOpt = buildEChartOption({
      mode: 'donut',
      items,
      series: [{ key: 'consolidado', name: 'Entregables', color: '#22D3EE', values }],
      donutValues: values,
      donutCenter: { value: String(visibleTotal), label: 'entregables' },
      formatValue: (v) => `${Math.round(Number(v) || 0)} entregables`,
    })
    return polishComparisonDonutOption(baseOpt, {
      centerValue: String(visibleTotal),
      centerLabel: 'entregables',
      richSlices,
      isHoursMode: false,
      isEmptyState: false
    })
  }

  if (isWebHoursBarsOrArea) {
    const activeWebSprintChips = webHoursBarFilterChips.value.filter((ch) => ch.active)
    const items = activeWebSprintChips.map((ch) => {
      const detailLines = []
      if (ch.periodLabel) detailLines.push(`Período: ${ch.periodLabel}`)
      if (ch.idx > 0 && ch.stepDeltaMinutes < 0) {
        detailLines.push(`ⓘ ${getStepSprintDeltaExecText(ch.idx)}`)
      }
      return {
        key: ch.key,
        name: ch.rawName,
        fullName: ch.rawName,
        color: ch.color,
        detail: detailLines,
      }
    })
    return buildEChartOption({
      mode,
      items,
      distributed: mode === 'bar',
      series: [
        {
          key: 'webHours',
          name: 'Horas Netas Invertidas',
          color: '#00D4FF',
          values: activeWebSprintChips.map((ch) => ch.netMinutes),
        },
      ],
      rotateLabels: items.length > 4,
      formatAxis: (v) => `${Math.round(Number(v || 0) / 60)}h`,
      formatValue: (v) => formatMsAsHoursMinutes(Number(v || 0) * 60_000),
    })
  }

  const items = sprintsMeta.value.map((s, idx) => ({
    key: `sp:${s.sprintId ?? idx}`,
    name: formatCleanSprintTitle(String(s.sprintName || `Sprint ${idx + 1}`)),
    fullName: formatCleanSprintTitle(String(s.sprintName || `Sprint ${idx + 1}`)),
    color: activeTheme.value.primary,
  }))
  const series = barSeriesMeta.value
    .map((serie, idx) => ({ serie, idx }))
    .filter(({ idx }) => !hiddenBarDatasetIndexes.value.includes(idx))
    .map(({ serie, idx }) => ({
      key: `kpi:${idx}`,
      name: serie.label,
      color: serie.color,
      isPrApprovedSeries: Boolean(serie.isPrApprovedSeries),
      values: serie.data,
    }))

  const baseBarAreaOpt = buildEChartOption({
    mode,
    items,
    series,
    yMax: 100,
    rotateLabels: items.length > 4,
    formatValue: (v) => {
      const n = Number(v) || 0
      return `${Number.isInteger(n) ? n : n.toFixed(1)}%`
    },
  })

  // Etiqueta naranja visible con ⓘ en `PR Aprobado (Pend. QA)` + nota ejecutiva llana en tooltip ECharts
  if (Array.isArray(baseBarAreaOpt.series)) {
    baseBarAreaOpt.series = baseBarAreaOpt.series.map((s) => {
      if (s?.name !== 'PR Aprobado (Pend. QA)') return s
      return {
        ...s,
        label: {
          show: true,
          position: 'top',
          distance: 5,
          color: '#FBBF24',
          fontSize: 10.5,
          fontWeight: 800,
          fontFamily:
            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
          formatter: (p) => {
            const num = Number(p.value || 0)
            if (num <= 0) return ''
            const txt = Number.isInteger(num) ? String(num) : num.toFixed(1)
            return `${txt}% ⓘ`
          }
        }
      }
    })
  }

  if (baseBarAreaOpt.tooltip) {
    const origFormatter = baseBarAreaOpt.tooltip.formatter
    baseBarAreaOpt.tooltip = {
      ...baseBarAreaOpt.tooltip,
      confine: true,
      extraCssText: `${baseBarAreaOpt.tooltip.extraCssText || ''}; max-width: 365px; white-space: normal;`,
      formatter: (params) => {
        const list = Array.isArray(params) ? params : [params]
        const baseHtml =
          typeof origFormatter === 'function' ? origFormatter(params) : ''
        const prParam = list.find(
          (p) => p && String(p.seriesName || '').includes('PR Aprobado')
        )
        if (!prParam) return baseHtml
        const valNum = Number(prParam.value || 0)
        const valStr = Number.isInteger(valNum) ? `${valNum}%` : `${valNum.toFixed(1)}%`
        const noteBox = `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;border:1px solid rgba(245,158,11,0.45);background:rgba(245,158,11,0.12);color:#FDE68A;font-size:11px;line-height:1.45;white-space:normal;"><strong style="color:#FBBF24;">ⓘ PR Aprobado (${valStr}):</strong> ${PR_APPROVED_EXEC_TOOLTIP}</div>`
        return `${baseHtml}${noteBox}`
      }
    }
  }

  return baseBarAreaOpt
})

const comparisonChartRenderKey = computed(() => {
  if (activeChartType.value === 'doughnut') {
    const activeSig = doughnutBreakdownItems.value
      .filter((it) => it.active && it.count > 0)
      .map((it) => `${it.key}:${it.color}`)
      .join('|')
    return `donut#${activeDoughnutVariant.value}#${timeLoggedSliceMode.value}#${activeSig || 'empty'}`
  }
  if (
    isCurrentSquadWeb.value &&
    barViewVariant.value === 'webHours' &&
    webMultiSprintHours.value.isAppWeb
  ) {
    const spSig = webHoursBarFilterChips.value
      .filter((ch) => ch.active)
      .map((ch) => `${ch.key}:${ch.color}`)
      .join('|')
    return `${activeChartType.value}#webHours#${spSig || 'empty'}`
  }
  return `${activeChartType.value}#kpis#${hiddenBarDatasetIndexes.value.join(',')}`
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[9998] flex items-center justify-center bg-black/85 p-2.5 sm:p-5 backdrop-blur-md"
      @mousedown.self="emit('close')"
    >
      <div
        class="relative flex max-h-[94vh] w-[96vw] max-w-[1540px] flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0B0F17] text-slate-100 shadow-[0_0_80px_rgba(0,0,0,0.95)]"
        role="dialog"
        aria-modal="true"
        aria-label="Comparativa Ejecutiva Multi-Sprint"
      >
        <!-- ================================================================ -->
        <!-- CABECERA EJECUTIVA + BOTÓN 'Analizar Sprints Seleccionados'       -->
        <!-- ================================================================ -->
        <header class="shrink-0 border-b border-white/10 bg-[#111827] px-5 py-4 sm:px-6">
          <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <!-- Título, Portafolio y Badges de Salud -->
            <div class="space-y-1.5 min-w-0">
              <div class="flex items-center gap-2.5 flex-wrap">
                <span class="inline-flex items-center gap-1.5 rounded-lg border border-[#22D3EE]/45 bg-[#22D3EE]/12 px-2.5 py-1 text-[11px] font-mono font-bold uppercase tracking-wider text-[#22D3EE]">
                  <Layers class="h-3.5 w-3.5" />
                  <span>COMPARATIVA MULTI-SPRINT · {{ sprintsMeta.length }} CICLOS</span>
                </span>

                <span class="rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-slate-200">
                  {{ portfolioName }}
                </span>

                <span
                  v-if="summary?.isValidComparison"
                  class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold"
                  :class="healthTrendMeta.badgeClass"
                >
                  <component :is="healthTrendMeta.icon" class="h-3.5 w-3.5" />
                  <span>{{ healthTrendMeta.label }}</span>
                </span>
              </div>

              <h2 class="text-lg sm:text-xl font-extrabold tracking-tight text-white">
                Evolución Ejecutiva Lado a Lado: 7 KPIs Core
              </h2>

              <!-- Secuencia cronológica de los Sprints comparados -->
              <div v-if="sprintsMeta.length > 0" class="flex items-center gap-1.5 flex-wrap pt-0.5 text-xs">
                <template v-for="(sp, idx) in sprintsMeta" :key="`head-sp-${sp.sprintId}`">
                  <span class="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#0B0F17] px-2.5 py-0.5 font-mono text-[11px] text-slate-200">
                    <strong class="text-[#BEF264]">#{{ idx + 1 }}</strong>
                    <span class="truncate max-w-[210px]">{{ formatCleanSprintTitle(sp.sprintName) }}</span>
                    <span class="text-slate-400">({{ sp.totalTasksCount }} entregables)</span>
                  </span>
                  <ArrowRight
                    v-if="idx < sprintsMeta.length - 1"
                    class="h-3.5 w-3.5 text-[#22D3EE] shrink-0"
                  />
                </template>
              </div>
            </div>

            <!-- Controles Superiores: Copiloto + Recalcular + Cerrar -->
            <div class="flex items-center gap-2.5 flex-wrap justify-end shrink-0">
              <!-- Copiloto Agile Avatar Compacto -->
              <EpicCopilotAgent
                ref="copilotAgentRef"
                :portfolio-name="portfolioName"
                :sprints-count="sprintsMeta.length"
                :total-deliverables="summary?.totalDeliverables || 204"
              />

              <!-- Botón Recalcular (reubicado desde el footer) -->
              <button
                type="button"
                :disabled="isLoading"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0B0F17] px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:border-[#22D3EE] hover:text-[#22D3EE] transition disabled:opacity-40"
                @click="emit('refresh-comparison')"
              >
                <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': isLoading }" />
                <span>Recalcular</span>
              </button>

              <!-- Botón Cerrar Comparativa (reubicado desde el footer) -->
              <button
                type="button"
                class="cursor-pointer rounded-xl bg-[#BEF264] px-4 py-2.5 text-xs font-extrabold text-[#0B0F17] hover:bg-[#22D3EE] transition shadow-[0_0_15px_rgba(190,242,100,0.25)]"
                @click="emit('close')"
              >
                Cerrar Comparativa
              </button>

              <button
                type="button"
                class="cursor-pointer inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-white/[0.05] text-slate-300 transition hover:bg-white/15 hover:text-white"
                title="Cerrar comparativa Multi-Sprint"
                @click="emit('close')"
              >
                <X class="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        <!-- ================================================================ -->
        <!-- CUERPO DESPLAZABLE (SOLO MÉTRICAS Y GRÁFICOS · CERO TAREAS)      -->
        <!-- ================================================================ -->
        <div
          class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6"
          @scroll.passive="hideExecHoverTip"
        >
          <!-- Estado de Carga -->
          <div
            v-if="isLoading"
            class="flex flex-col items-center justify-center py-20 space-y-3 rounded-2xl border border-white/10 bg-[#111827]/80"
          >
            <Loader2 class="h-8 w-8 animate-spin text-[#22D3EE]" />
            <p class="text-sm font-bold text-white">
              Calculando comparativa Multi-Sprint en segundo plano (Web Worker)...
            </p>
            <p class="text-xs font-mono text-slate-400">
              Consolidando los 7 KPIs Core, variaciones porcentuales y series gráficas
            </p>
          </div>

          <template v-else-if="summary?.isValidComparison">
            <!-- ============================================================== -->
            <!-- 1. PANEL SUPERIOR DEL MOTOR RECOMENDADOR LOCAL (FASE 1 PRE-IA) -->
            <!-- ============================================================== -->
            <section
              v-if="isAdvisorPanelExpanded"
              class="rounded-2xl border border-[#22D3EE]/45 bg-[#111827] p-5 shadow-[0_0_30px_rgba(34,211,238,0.12)] space-y-4"
            >
              <div class="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
                <div class="flex items-center gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#BEF264]/45 bg-[#BEF264]/15 text-[#BEF264]">
                    <Bot class="h-5 w-5" />
                  </div>
                  <div>
                    <div class="flex items-center gap-2 flex-wrap">
                      <h3 class="text-sm sm:text-base font-extrabold text-white">
                        Diagnóstico Analítico de Sprints Seleccionados
                      </h3>
                      <span class="rounded-full border border-[#22D3EE]/40 bg-[#22D3EE]/12 px-2.5 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]">
                        MOTOR LOCAL FASE 1 · LISTO PARA IA FASE 2
                      </span>
                    </div>
                    <p class="text-xs text-slate-400">
                      Basado en la densidad de columnas, variaciones Δ% y salud consolidada (sin exponer tareas individuales).
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  class="cursor-pointer rounded-lg border border-white/10 bg-[#0B0F17] p-1.5 text-slate-400 hover:text-white transition"
                  title="Ocultar diagnóstico"
                  @click="isAdvisorPanelExpanded = false"
                >
                  <X class="h-4 w-4" />
                </button>
              </div>

              <div v-if="isAnalyzingWithAdvisor" class="flex items-center gap-3 py-4 text-xs text-[#22D3EE] font-mono">
                <Loader2 class="h-4 w-4 animate-spin" />
                <span>Inspeccionando métricas consolidadas y variaciones entre los Sprints seleccionados...</span>
              </div>

              <div
                v-else-if="advisorError"
                class="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center gap-2"
              >
                <AlertTriangle class="h-4 w-4 shrink-0 text-rose-400" />
                <span>{{ advisorError }}</span>
              </div>

              <div v-else-if="advisorAnalysisResult" class="space-y-4">
                <!-- Viñetas de hallazgos consolidados -->
                <div class="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                  <div
                    v-for="(hl, hIdx) in advisorAnalysisResult.highlights"
                    :key="`adv-hl-${hIdx}`"
                    class="rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-xs text-slate-200 flex items-start gap-2 leading-relaxed"
                  >
                    <CheckCircle2 class="h-4 w-4 shrink-0 text-[#BEF264] mt-0.5" />
                    <span>{{ hl }}</span>
                  </div>
                </div>

                <!-- Recetas recomendadas para fijar directamente en la Comparativa Multi-Sprint -->
                <div
                  v-if="advisorAnalysisResult.suggestedRecipes?.length > 0"
                  class="space-y-2"
                >
                  <p class="text-xs font-mono uppercase tracking-wider text-slate-400 font-bold">
                    Métricas Recomendadas para Fijar Lado a Lado entre Sprints:
                  </p>
                  <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    <div
                      v-for="sug in advisorAnalysisResult.suggestedRecipes.slice(0, 3)"
                      :key="sug.id"
                      class="rounded-xl border border-white/10 bg-[#0B0F17] p-3.5 flex flex-col justify-between gap-3"
                    >
                      <div class="space-y-1">
                        <span class="inline-block rounded-md border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]">
                          {{ sug.badgeLabel || 'Cruce Recomendado' }}
                        </span>
                        <h4 class="text-xs font-bold text-white leading-snug">
                          {{ sug.title }}
                        </h4>
                        <p class="text-[11px] text-slate-400 leading-relaxed line-clamp-3">
                          {{ sug.rationale }}
                        </p>
                      </div>

                      <button
                        type="button"
                        class="cursor-pointer inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-mono font-bold transition"
                        :class="
                          recentlyPinnedIds.includes(sug.id)
                            ? 'border-[#BEF264]/50 bg-[#BEF264]/15 text-[#BEF264]'
                            : 'border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE] hover:bg-[#22D3EE] hover:text-[#0B0F17]'
                        "
                        @click="handlePinAdvisorRecipe(sug)"
                      >
                        <Check v-if="recentlyPinnedIds.includes(sug.id)" class="h-3.5 w-3.5" />
                        <Pin v-else class="h-3.5 w-3.5" />
                        <span>
                          {{
                            recentlyPinnedIds.includes(sug.id)
                              ? 'Fijada en Comparativa'
                              : sug.pinActionLabel || 'Fijar en Comparativa'
                          }}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                <!-- Consultas rápidas de seguimiento -->
                <div class="flex items-center gap-2 flex-wrap pt-1">
                  <span class="text-[11px] font-mono text-slate-400">Profundizar:</span>
                  <button
                    v-for="(qPrompt, qIdx) in advisorAnalysisResult.quickPrompts"
                    :key="`qp-${qIdx}`"
                    type="button"
                    class="cursor-pointer rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-1 text-[11px] text-slate-300 hover:border-[#BEF264]/60 hover:text-[#BEF264] transition"
                    @click="handleAnalyzeSelectedSprints(qPrompt)"
                  >
                    {{ qPrompt }}
                  </button>
                </div>
              </div>
            </section>

            <!-- ============================================================== -->
            <!-- 2. TARJETAS DE SÍNTESIS EJECUTIVA CONSOLIDADA                  -->
            <!-- ============================================================== -->
            <section
              class="gap-3.5"
              :class="
                isCurrentSquadWeb && webMultiSprintHours.isAppWeb
                  ? 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5'
                  : 'grid grid-cols-2 lg:grid-cols-4'
              "
            >
              <!-- Caja 1: Avance Oficial Promedio (POR DEFINIR) -->
              <div class="rounded-2xl border border-white/10 bg-[#111827] p-4 flex flex-col justify-between">
                <div class="flex items-start justify-between gap-2">
                  <p class="text-[11px] font-mono uppercase tracking-wider text-slate-300 leading-snug">
                    Avance Oficial Promedio
                  </p>
                  <span class="shrink-0 rounded-md border border-amber-400/55 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-mono font-extrabold uppercase tracking-wider text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.12)]">
                    POR DEFINIR
                  </span>
                </div>
                <div class="mt-2 flex items-baseline justify-between gap-2">
                  <strong class="font-mono text-2xl font-black text-[#BEF264] tabular-nums">
                    {{ formatScalarValue(summary.executiveSummary?.coreAverages?.kpi01GeneralProgress, '%') }}
                  </strong>
                  <span class="text-[11px] font-mono text-slate-400">
                    {{ summary.executiveSummary?.totals?.totalTasksEvaluated || 0 }} entregables
                  </span>
                </div>
              </div>

              <!-- Caja 2: Carry-Over y Arrastre (POR DEFINIR) -->
              <div class="rounded-2xl border border-white/10 bg-[#111827] p-4 flex flex-col justify-between">
                <div class="flex items-start justify-between gap-2">
                  <p class="text-[11px] font-mono uppercase tracking-wider text-slate-300 leading-snug">
                    Carry-Over y Arrastre
                  </p>
                  <span class="shrink-0 rounded-md border border-amber-400/55 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-mono font-extrabold uppercase tracking-wider text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.12)]">
                    POR DEFINIR
                  </span>
                </div>
                <div class="mt-2 flex items-baseline justify-between gap-2">
                  <strong class="font-mono text-2xl font-black text-[#22D3EE] tabular-nums">
                    {{
                      liveComparisonGovernance.carryOverSummary.hasLiveRows
                        ? formatScalarValue(liveComparisonGovernance.carryOverSummary.pct, '%')
                        : '—'
                    }}
                  </strong>
                  <span class="text-[11px] font-mono text-slate-400">
                    {{
                      liveComparisonGovernance.carryOverSummary.hasLiveRows
                        ? `${liveComparisonGovernance.carryOverSummary.carriedCount} arrastradas`
                        : 'Entre ciclos'
                    }}
                  </span>
                </div>
              </div>

              <!-- Caja 3: Espera Media Post-Dev (POR DEFINIR) -->
              <div class="rounded-2xl border border-white/10 bg-[#111827] p-4 flex flex-col justify-between">
                <div class="flex items-start justify-between gap-2">
                  <p class="text-[11px] font-mono uppercase tracking-wider text-slate-300 leading-snug">
                    Espera Media Post-Dev
                  </p>
                  <span class="shrink-0 rounded-md border border-amber-400/55 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-mono font-extrabold uppercase tracking-wider text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.12)]">
                    POR DEFINIR
                  </span>
                </div>
                <div class="mt-2 flex items-baseline justify-between gap-2">
                  <strong class="font-mono text-2xl font-black text-white tabular-nums">
                    {{ formatScalarValue(summary.executiveSummary?.coreAverages?.kpi03PostDevWaitDays, 'días') }}
                  </strong>
                  <span class="text-[11px] font-mono text-slate-400">
                    Revisión / PR / QA
                  </span>
                </div>
              </div>

              <!-- Caja 4: Bugs Identificados y Resolución (POR DEFINIR) -->
              <div class="rounded-2xl border border-white/10 bg-[#111827] p-4 flex flex-col justify-between">
                <div class="flex items-start justify-between gap-2">
                  <p class="text-[11px] font-mono uppercase tracking-wider text-slate-300 leading-snug">
                    Bugs Identificados y Resolución
                  </p>
                  <span class="shrink-0 rounded-md border border-amber-400/55 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-mono font-extrabold uppercase tracking-wider text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.12)]">
                    POR DEFINIR
                  </span>
                </div>
                <div class="mt-2 flex items-baseline justify-between gap-2">
                  <strong class="font-mono text-2xl font-black text-emerald-300 tabular-nums">
                    {{ formatScalarValue(summary.executiveSummary?.coreAverages?.kpi07BugResolutionRate, '%') }}
                  </strong>
                  <span class="text-[11px] font-mono text-slate-400">
                    {{ summary.executiveSummary?.totals?.totalBugsReported || 0 }} reportados
                  </span>
                </div>
              </div>

              <!-- 5ta Tarjeta Ejecutiva Exclusiva App Web (ID 004): Horas Netas Consolidadas (SIN POR DEFINIR + Tooltip ⓘ) -->
              <div
                v-if="isCurrentSquadWeb && webMultiSprintHours.isAppWeb"
                class="group/whkpi relative rounded-2xl border border-[#00D4FF]/35 bg-[#111827] p-4 shadow-[0_0_24px_rgba(0,212,255,0.08)] flex flex-col justify-between"
              >
                <div class="flex items-start justify-between gap-2">
                  <p class="text-[11px] font-mono uppercase tracking-wider text-[#00D4FF] flex items-center gap-1.5 leading-snug">
                    <Clock class="h-3.5 w-3.5 shrink-0" />
                    <span>Horas Netas Consolidadas</span>
                  </p>
                  <button
                    type="button"
                    aria-label="Información sobre Horas Netas Consolidadas"
                    class="cursor-pointer inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#00D4FF]/45 bg-[#00D4FF]/15 text-[#00D4FF] hover:bg-[#00D4FF]/25 hover:text-white focus:outline-none transition"
                  >
                    <Info class="h-3 w-3" />
                  </button>
                </div>

                <div class="mt-2 space-y-0.5">
                  <strong class="block font-mono text-2xl font-black text-[#00D4FF] tabular-nums">
                    {{ webMultiSprintHours.formattedTotalNetHours }}
                  </strong>
                  <span class="block text-[11px] font-mono text-slate-400 tabular-nums">
                    {{ webMultiSprintHours.formattedAverageNetHours }} / ciclo ·
                    <span
                      class="inline-flex items-center gap-0.5 cursor-help transition"
                      :class="
                        webMultiSprintHours.deltaMinutes < 0
                          ? 'text-amber-300 font-bold hover:text-amber-200'
                          : webMultiSprintHours.deltaMinutes > 0
                            ? 'text-[#BEF264] font-bold'
                            : 'text-slate-300'
                      "
                      @mouseenter="
                        showExecHoverTip($event, {
                          title: 'Variación de Horas entre Sprints',
                          body: overallHoursDeltaExecText
                        })
                      "
                      @mouseleave="hideExecHoverTip"
                    >
                      <span>Δ {{ webMultiSprintHours.formattedDeltaPctComma }}</span>
                      <Info
                        v-if="webMultiSprintHours.deltaMinutes < 0"
                        class="h-3 w-3 text-amber-300 shrink-0"
                      />
                    </span>
                  </span>
                </div>

                <!-- Tooltip interactivo ⓘ (lenguaje ejecutivo, cero jerga técnica) -->
                <div class="pointer-events-none absolute right-0 top-full mt-2 w-80 sm:w-96 rounded-xl border border-[#00D4FF]/45 bg-[#0B0F19]/95 p-3.5 text-left shadow-[0_14px_38px_rgba(0,0,0,0.94)] opacity-0 -translate-y-1 group-hover/whkpi:opacity-100 group-hover/whkpi:translate-y-0 group-focus-within/whkpi:opacity-100 group-focus-within/whkpi:translate-y-0 transition-all duration-200 z-50 backdrop-blur-md">
                  <p class="text-[11px] font-mono font-bold uppercase tracking-wider text-[#00D4FF]">
                    Horas Netas Consolidadas
                  </p>
                  <p class="text-xs text-slate-200 leading-relaxed mt-1.5">
                    Tiempo total registrado por el equipo en los sprints seleccionados, contando una sola vez cada actividad compartida para evitar duplicados.
                  </p>
                  <p
                    v-if="webSprintsContributionTooltipLine"
                    class="mt-2 pt-2 border-t border-white/[0.08] font-mono text-[11px] font-semibold text-[#BEF264] leading-relaxed"
                  >
                    {{ webSprintsContributionTooltipLine }}
                  </p>
                  <p
                    v-if="overallHoursDeltaExecText && webMultiSprintHours.deltaMinutes < 0"
                    class="mt-2 pt-2 border-t border-amber-400/25 text-[11px] text-amber-200 leading-relaxed"
                  >
                    ⓘ {{ overallHoursDeltaExecText }}
                  </p>
                </div>
              </div>
            </section>

            <!-- ============================================================== -->
            <!-- 3. GRÁFICAS INTERACTIVAS ('Barras | Área | Torta') REACTIVAS   -->
            <!-- ============================================================== -->
            <section class="rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
              <div class="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-white/10 pb-3.5">
                <div>
                  <h3 class="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                    <span>Visualización Comparativa Multi-Sprint</span>
                    <span class="rounded-md border border-white/10 bg-[#0B0F17] px-2 py-0.5 text-[10px] font-mono text-slate-300">
                      Tema: {{ activeTheme.name }}
                    </span>
                  </h3>
                  <p class="text-xs text-slate-400 mt-0.5">
                    Alterna en tiempo real entre Barras, Área de evolución y Torta consolidada.
                  </p>
                </div>

                <!-- Selector de Modalidad Gráfica: Barras | Área | Torta + Botón Reset Homologado -->
                <div class="flex items-center gap-2 flex-wrap self-start md:self-auto">
                  <div class="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] p-1">
                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all"
                      :class="
                        activeChartType === 'bars'
                          ? 'bg-[#BEF264] text-[#0B0F17] shadow-[0_0_12px_rgba(190,242,100,0.3)]'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                      "
                      @click="activeChartType = 'bars'"
                    >
                      <BarChart3 class="h-3.5 w-3.5" />
                      <span>Barras</span>
                    </button>

                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all"
                      :class="
                        activeChartType === 'area'
                          ? 'bg-[#22D3EE] text-[#0B0F17] shadow-[0_0_12px_rgba(34,211,238,0.35)]'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                      "
                      @click="activeChartType = 'area'"
                    >
                      <Activity class="h-3.5 w-3.5" />
                      <span>Área</span>
                    </button>

                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all"
                      :class="
                        activeChartType === 'doughnut'
                          ? 'bg-[#BEF264] text-[#0B0F17] shadow-[0_0_12px_rgba(190,242,100,0.3)]'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                      "
                      @click="activeChartType = 'doughnut'"
                    >
                      <PieChart class="h-3.5 w-3.5" />
                      <span>Torta</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-mono font-bold transition-colors"
                    :class="
                      isComparisonChartModified
                        ? 'border-sky-400/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 shadow-[0_0_12px_rgba(14,165,233,0.2)]'
                        : 'border-white/10 bg-[#0B0F17] text-slate-400 hover:text-slate-200 hover:border-white/20'
                    "
                    title="Restablecer gráfica comparativa a su vista, agrupación y cápsulas por defecto"
                    @click.stop="resetComparisonChart"
                  >
                    <RotateCcw class="h-3.5 w-3.5 shrink-0" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>

              <!-- Selector secundario en Barras / Área para App Web: Series KPI (%) vs Horas Netas -->
              <div
                v-if="(activeChartType === 'bars' || activeChartType === 'area') && isCurrentSquadWeb && webMultiSprintHours.isAppWeb"
                class="flex items-center gap-2 flex-wrap"
              >
                <span class="text-[11px] font-mono text-slate-400">Eje comparativo:</span>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg border px-3 py-1 text-xs font-semibold transition"
                  :class="
                    barViewVariant === 'kpis'
                      ? 'border-[#22D3EE] bg-[#22D3EE]/15 text-[#22D3EE]'
                      : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white'
                  "
                  @click="barViewVariant = 'kpis'"
                >
                  Series KPI de Flujo (%)
                </button>
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold transition"
                  :class="
                    barViewVariant === 'webHours'
                      ? 'border-[#00D4FF] bg-[#00D4FF]/15 text-[#00D4FF]'
                      : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white'
                  "
                  @click="barViewVariant = 'webHours'"
                >
                  <Clock class="h-3.5 w-3.5 shrink-0" />
                  <span>Horas Netas por Sprint (Time Logged)</span>
                </button>
              </div>

              <!-- Toggles interactivos de Series activas para Barras Y Área (Todos los Squads) -->
              <div
                v-if="(activeChartType === 'bars' || activeChartType === 'area') && !(isCurrentSquadWeb && barViewVariant === 'webHours')"
                class="flex items-center gap-1.5 flex-wrap min-h-[24px]"
              >
                <span class="text-[11px] font-mono text-slate-400 mr-0.5">Cápsulas de filtro:</span>
                <button
                  v-for="(serie, sIdx) in barSeriesMeta"
                  :key="`bar-toggle-${sIdx}`"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[10.5px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
                  :class="
                    hiddenBarDatasetIndexes.includes(sIdx)
                      ? 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                      : serie.isPrApprovedSeries
                        ? 'border-amber-400/50 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                        : 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-sky-400/45'
                  "
                  @click="toggleBarDatasetIndex(sIdx)"
                  @mouseenter="
                    serie.isPrApprovedSeries
                      ? showExecHoverTip($event, {
                          title: 'PR Aprobado (Pendiente de Calidad QA)',
                          body: PR_APPROVED_EXEC_TOOLTIP
                        })
                      : null
                  "
                  @mouseleave="serie.isPrApprovedSeries ? hideExecHoverTip() : null"
                  @focus="
                    serie.isPrApprovedSeries
                      ? showExecHoverTip($event, {
                          title: 'PR Aprobado (Pendiente de Calidad QA)',
                          body: PR_APPROVED_EXEC_TOOLTIP
                        })
                      : null
                  "
                  @blur="serie.isPrApprovedSeries ? hideExecHoverTip() : null"
                >
                  <span
                    class="h-2 w-2 rounded-full shrink-0"
                    :style="{ backgroundColor: serie.color }"
                  />
                  <span>{{ serie.label }}</span>
                  <span
                    v-if="serie.isPrApprovedSeries"
                    class="inline-flex h-4 w-4 items-center justify-center rounded-full border border-amber-400/60 bg-amber-500/20 text-amber-200 shrink-0"
                    @click.stop="
                      showExecHoverTip($event, {
                        title: 'PR Aprobado (Pendiente de Calidad QA)',
                        body: PR_APPROVED_EXEC_TOOLTIP
                      })
                    "
                  >
                    <Info class="h-2.5 w-2.5" />
                  </span>
                </button>
                <button
                  v-if="hiddenBarDatasetIndexes.length > 0"
                  type="button"
                  class="cursor-pointer rounded px-2 py-1 text-[10.5px] font-bold bg-sky-500/15 border border-sky-400/45 text-sky-300 hover:bg-sky-500/25 whitespace-nowrap transition-colors"
                  @click.stop="resetBarDatasetChips"
                >
                  ↺ Todos
                </button>
              </div>

              <!-- Cápsulas de filtro por Sprint en Barras / Área de Horas Netas (Exclusivo App Web) -->
              <div
                v-if="(activeChartType === 'bars' || activeChartType === 'area') && isCurrentSquadWeb && barViewVariant === 'webHours' && webMultiSprintHours.isAppWeb"
                class="flex items-center gap-1.5 flex-wrap min-h-[24px]"
              >
                <span class="text-[11px] font-mono text-slate-400 mr-0.5">Cápsulas de filtro:</span>
                <button
                  v-for="ch in webHoursBarFilterChips"
                  :key="`wh-bar-chip-${ch.key}`"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[10.5px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
                  :class="
                    ch.active
                      ? 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-sky-400/45'
                      : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                  "
                  @click.stop="toggleWebSprintHoursChip(ch.key)"
                >
                  <span
                    class="h-2 w-2 rounded-full shrink-0"
                    :style="{ backgroundColor: ch.color }"
                  />
                  <span>{{ ch.chipLabel }}</span>
                </button>
                <button
                  v-if="hiddenTimeSprintSliceKeys.length > 0"
                  type="button"
                  class="cursor-pointer rounded px-2 py-1 text-[10.5px] font-bold bg-sky-500/15 border border-sky-400/45 text-sky-300 hover:bg-sky-500/25 whitespace-nowrap transition-colors"
                  @click.stop="resetWebSprintHoursChips"
                >
                  ↺ Todos
                </button>
              </div>

              <!-- Sub-selector de Agrupación para Torta (Estado vs Categoría Agile + Por Horas Invertidas solo App Web) -->
              <div
                v-if="activeChartType === 'doughnut'"
                class="flex items-center justify-between gap-3 flex-wrap"
              >
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="text-[11px] font-mono text-slate-400">Agrupación consolidada:</span>
                  <button
                    type="button"
                    class="cursor-pointer rounded-lg border px-3 py-1 text-xs font-semibold transition"
                    :class="
                      activeDoughnutVariant === 'status'
                        ? 'border-[#22D3EE] bg-[#22D3EE]/15 text-[#22D3EE]'
                        : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white'
                    "
                    @click="selectComparisonGrouping('status')"
                  >
                    Por Estado Oficial ClickUp
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded-lg border px-3 py-1 text-xs font-semibold transition"
                    :class="
                      activeDoughnutVariant === 'agileWorkType'
                        ? 'border-[#BEF264] bg-[#BEF264]/15 text-[#BEF264]'
                        : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white'
                    "
                    @click="selectComparisonGrouping('agileWorkType')"
                  >
                    Por Categoría Agile (HU / Épica / Tarea / Bug)
                  </button>
                  <button
                    v-if="isCurrentSquadWeb && webMultiSprintHours.isAppWeb"
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold transition"
                    :class="
                      activeDoughnutVariant === 'timeLogged'
                        ? 'border-[#00D4FF] bg-[#00D4FF]/15 text-[#00D4FF]'
                        : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white'
                    "
                    @click="selectComparisonGrouping('timeLogged')"
                  >
                    <Clock class="h-3.5 w-3.5 shrink-0" />
                    <span>Por Horas Invertidas (Time Logged)</span>
                  </button>
                </div>

                <!-- Sub-selector Por Sprint / Por Desarrollador exclusivo en Torta Time Logged (App Web) -->
                <div
                  v-if="isCurrentSquadWeb && webMultiSprintHours.isAppWeb && activeDoughnutVariant === 'timeLogged'"
                  class="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0B0F17] p-0.5"
                >
                  <button
                    type="button"
                    class="cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-mono font-bold transition"
                    :class="
                      timeLoggedSliceMode === 'sprint'
                        ? 'bg-[#00D4FF] text-[#0B0F17]'
                        : 'text-slate-300 hover:text-white'
                    "
                    @click="timeLoggedSliceMode = 'sprint'"
                  >
                    Por Sprint
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-mono font-bold transition"
                    :class="
                      timeLoggedSliceMode === 'developer'
                        ? 'bg-[#00D4FF] text-[#0B0F17]'
                        : 'text-slate-300 hover:text-white'
                    "
                    @click="timeLoggedSliceMode = 'developer'"
                  >
                    Por Desarrollador
                  </button>
                </div>
              </div>

              <!-- Fila Homologada de Cápsulas Interactivas de Filtro para Torta (Todas las pestañas y Squads) -->
              <div
                v-if="activeChartType === 'doughnut'"
                class="flex flex-wrap items-center gap-1.5 min-h-[24px]"
              >
                <span class="text-[11px] font-mono text-slate-400 mr-0.5">Cápsulas de filtro:</span>
                <button
                  v-for="ch in doughnutBreakdownItems"
                  :key="`donut-chip-${ch.key}`"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[10.5px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
                  :class="
                    ch.active
                      ? ch.isPrApprovedSlice
                        ? 'border-amber-400/50 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                        : 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-sky-400/45'
                      : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                  "
                  @click.stop="toggleDoughnutSliceKey(ch.key)"
                >
                  <span
                    class="h-2 w-2 rounded-full shrink-0"
                    :style="{ backgroundColor: ch.color }"
                  />
                  <span>{{ ch.chipLabel }}</span>
                </button>
                <button
                  v-if="activeHiddenDoughnutKeys.length > 0"
                  type="button"
                  class="cursor-pointer rounded px-2 py-1 text-[10.5px] font-bold bg-sky-500/15 border border-sky-400/45 text-sky-300 hover:bg-sky-500/25 whitespace-nowrap transition-colors"
                  @click.stop="resetActiveDoughnutChips"
                >
                  ↺ Todos
                </button>
              </div>

              <!-- Lienzo Apache ECharts (instancia única con transición universal) -->
              <div
                class="grid grid-cols-1 gap-5 items-center rounded-xl border border-white/5 bg-[#0B0F17] p-3.5 overflow-visible"
                :class="activeChartType === 'doughnut' ? 'lg:grid-cols-12 p-4' : ''"
              >
                <div
                  :class="
                    activeChartType === 'doughnut'
                      ? 'lg:col-span-6 donut-chart-shell overflow-visible relative z-10'
                      : ''
                  "
                  class="w-full"
                >
                  <EpicEChart
                    :key="comparisonChartRenderKey"
                    :height="activeChartType === 'doughnut' ? 320 : 310"
                    :option="comparisonChartOption"
                    @select="onComparisonChartSelect"
                  />
                </div>
                <div
                  v-if="activeChartType === 'doughnut'"
                  class="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                >
                  <div
                    v-for="slice in doughnutBreakdownItems"
                    :key="`slice-${slice.key}`"
                    role="button"
                    tabindex="0"
                    class="cursor-pointer rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 transition"
                    :class="
                      !slice.active
                        ? 'border-white/[0.05] bg-[#0B0F17]/60 opacity-45 hover:opacity-70'
                        : slice.isPrApprovedSlice
                          ? 'border-amber-400/40 bg-[#111827] hover:border-amber-400/70'
                          : 'border-white/10 bg-[#111827] hover:border-sky-400/45'
                    "
                    :title="slice.active ? 'Clic para ocultar de la gráfica' : 'Clic para reactivar en la gráfica'"
                    @click.stop="toggleDoughnutSliceKey(slice.key)"
                    @keydown.enter.prevent="toggleDoughnutSliceKey(slice.key)"
                    @keydown.space.prevent="toggleDoughnutSliceKey(slice.key)"
                    @mouseenter="
                      slice.isPrApprovedSlice
                        ? showExecHoverTip($event, {
                            title: 'PR Aprobado (Pendiente de Calidad QA)',
                            body: PR_APPROVED_EXEC_TOOLTIP
                          })
                        : null
                    "
                    @mouseleave="slice.isPrApprovedSlice ? hideExecHoverTip() : null"
                  >
                    <div class="flex items-center gap-2.5 min-w-0">
                      <span
                        class="h-3 w-3 rounded-full shrink-0"
                        :style="{ backgroundColor: slice.color }"
                      />
                      <div class="min-w-0">
                        <span
                          class="inline-flex items-start gap-1.5 text-xs font-semibold text-slate-200 leading-snug max-w-full"
                          :class="{ 'line-through text-slate-400': !slice.active }"
                          :title="slice.label"
                        >
                          <span class="break-words">
                            <span>{{ slice.primaryTitle || slice.label }}</span>
                            <span
                              v-if="slice.parentheticalNote"
                              class="block text-[10.5px] font-medium leading-tight mt-0.5"
                              :class="slice.isPrApprovedSlice ? 'text-amber-300/95' : 'text-slate-400'"
                            >
                              {{ slice.parentheticalNote }}
                            </span>
                          </span>
                          <Info
                            v-if="slice.isPrApprovedSlice"
                            class="h-3.5 w-3.5 text-amber-300 shrink-0 mt-0.5"
                          />
                        </span>
                        <span
                          v-if="slice.subLabel"
                          class="block text-[10px] font-mono text-slate-400 truncate"
                        >
                          {{ slice.subLabel }}
                        </span>
                      </div>
                    </div>
                    <div class="text-right font-mono shrink-0 tabular-nums">
                      <span
                        v-if="slice.isStatusWithWebHours && slice.formattedHours"
                        class="text-xs font-bold"
                        :class="slice.isPrApprovedSlice ? 'text-amber-300' : 'text-white'"
                      >
                        {{ slice.pctComma }}% <span class="text-[#00D4FF]">· {{ slice.formattedHours }}</span>
                      </span>
                      <span
                        v-else
                        class="text-xs font-bold"
                        :class="slice.isPrApprovedSlice ? 'text-amber-300' : 'text-white'"
                      >
                        {{ slice.pctComma }}%
                      </span>
                      <span
                        class="block text-[10px]"
                        :class="slice.isTimeLogged ? 'text-[#00D4FF] font-semibold' : 'text-slate-400'"
                      >
                        {{ slice.isTimeLogged ? slice.formattedHours : `${slice.count} entregables` }}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <!-- ============================================================== -->
            <!-- 3B. HORAS NETAS INVERTIDAS + TABLA POR DESARROLLADOR (APP WEB) -->
            <!--     (Ubicado primero justo debajo de las gráficas)             -->
            <!-- ============================================================== -->
            <section
              v-if="isCurrentSquadWeb && webMultiSprintHours.isAppWeb"
              class="rounded-2xl border border-[#00D4FF]/40 bg-[#0B0F19] p-5 space-y-4 shadow-[0_0_28px_rgba(0,212,255,0.08)]"
            >
              <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div class="lg:w-[300px] shrink-0 space-y-1">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="inline-flex items-center gap-1 rounded-md bg-[#00D4FF] px-2 py-0.5 text-[10px] font-mono font-extrabold text-[#0B0F17]">
                      <Clock class="h-3 w-3 shrink-0" />
                      <span>APP WEB</span>
                    </span>
                    <h3 class="text-sm sm:text-base font-extrabold text-white leading-snug">
                      Horas Netas Invertidas (Time Logged)
                    </h3>
                  </div>
                  <p class="text-[11px] text-slate-400 leading-relaxed">
                    Tiempo real registrado por el equipo en cada ciclo, contando una sola vez las actividades compartidas entre sprints.
                  </p>
                  <span
                    v-if="webMultiSprintHours.hasCarryOver"
                    class="cursor-help inline-flex items-center gap-1 rounded-md border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-amber-300"
                    @mouseenter="
                      showExecHoverTip($event, {
                        title: 'Horas de Sprints Anteriores Descontadas',
                        body: 'Horas registradas en ciclos previos sobre tareas que continuaron en este sprint. Se descuentan automáticamente para no sumar dos veces el mismo esfuerzo.'
                      })
                    "
                    @mouseleave="hideExecHoverTip"
                  >
                    <span>Carry-Over descontado: {{ webMultiSprintHours.formattedTotalCarryOver }}</span>
                    <Info class="h-3 w-3 shrink-0" />
                  </span>
                </div>

                <div class="flex-1 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                  <div
                    v-for="(spH, spIdx) in webMultiSprintHours.sprints"
                    :key="`wh-${spH.sprintId || spIdx}`"
                    class="rounded-lg border border-white/10 bg-[#111827]/90 px-3 py-2.5 flex flex-col justify-between gap-1"
                  >
                    <div class="flex items-center justify-between gap-1.5">
                      <span
                        class="text-[10px] font-mono text-slate-400 truncate"
                        :title="spH.sprintName"
                      >
                        #{{ spIdx + 1 }} · {{ formatCleanSprintTitle(spH.sprintName) }}
                      </span>
                      <span
                        v-if="spIdx > 0 && spH.stepDeltaPct !== null"
                        class="inline-flex items-center gap-0.5 text-[10.5px] font-mono font-bold shrink-0 cursor-help"
                        :class="
                          spH.stepDeltaMinutes > 0
                            ? 'text-[#00D4FF]'
                            : spH.stepDeltaMinutes < 0
                              ? 'text-amber-300 hover:text-amber-200'
                              : 'text-slate-400'
                        "
                        @mouseenter="
                          showExecHoverTip($event, {
                            title: 'Variación respecto al Sprint Anterior',
                            body: getStepSprintDeltaExecText(spIdx)
                          })
                        "
                        @mouseleave="hideExecHoverTip"
                      >
                        <span>{{ spH.stepDeltaPctComma }}</span>
                        <Info v-if="spH.stepDeltaMinutes < 0" class="h-3 w-3 text-amber-300 shrink-0" />
                      </span>
                    </div>
                    <div class="flex items-baseline justify-between gap-2">
                      <strong class="font-mono text-base font-extrabold text-[#00D4FF]">
                        {{ spH.formattedNetHours }}
                      </strong>
                      <span
                        v-if="spH.carryOverMinutes > 0"
                        class="cursor-help inline-flex items-center gap-0.5 text-[10px] font-mono text-amber-300"
                        @mouseenter="
                          showExecHoverTip($event, {
                            title: 'Horas Previas Descontadas',
                            body: 'Horas ya registradas en un sprint anterior sobre tareas que siguieron en curso; se descuentan para evitar doble conteo.'
                          })
                        "
                        @mouseleave="hideExecHoverTip"
                      >
                        <span>Prev. {{ spH.formattedCarryOver }}</span>
                        <Info class="h-2.5 w-2.5 shrink-0" />
                      </span>
                    </div>
                  </div>
                </div>

                <div class="flex items-center justify-between lg:justify-end gap-3 lg:w-[240px] shrink-0 border-t lg:border-t-0 border-white/10 pt-2.5 lg:pt-0">
                  <div class="text-left lg:text-right">
                    <span class="block text-[10px] font-mono uppercase text-slate-400">
                      Media / Ciclo
                    </span>
                    <strong class="font-mono text-sm font-extrabold text-slate-100">
                      {{ webMultiSprintHours.formattedAverageNetHours }}
                    </strong>
                  </div>

                  <div class="text-right">
                    <button
                      type="button"
                      class="cursor-help inline-flex items-center justify-end gap-1 text-[10px] font-mono uppercase text-slate-300 hover:text-amber-200 mb-0.5 transition"
                      @mouseenter="
                        showExecHoverTip($event, {
                          title: '¿Cómo leer la Variación Neta Δ?',
                          body: overallHoursDeltaExecText
                        })
                      "
                      @mouseleave="hideExecHoverTip"
                      @focus="
                        showExecHoverTip($event, {
                          title: '¿Cómo leer la Variación Neta Δ?',
                          body: overallHoursDeltaExecText
                        })
                      "
                      @blur="hideExecHoverTip"
                    >
                      <span>Variación Neta Δ</span>
                      <Info class="h-3.5 w-3.5 text-amber-300 shrink-0" />
                    </button>
                    <span
                      class="cursor-help inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-xs font-extrabold whitespace-nowrap transition"
                      :class="
                        webMultiSprintHours.deltaMinutes < 0
                          ? 'border-amber-400/45 bg-amber-500/12 text-amber-300 hover:bg-amber-500/20'
                          : 'border-[#00D4FF]/40 bg-[#00D4FF]/10 text-[#00D4FF]'
                      "
                      @mouseenter="
                        showExecHoverTip($event, {
                          title: 'Variación Neta de Horas entre Sprints',
                          body: overallHoursDeltaExecText
                        })
                      "
                      @mouseleave="hideExecHoverTip"
                    >
                      <span>{{ webMultiSprintHours.formattedDeltaHours }} · {{ webMultiSprintHours.formattedDeltaPctComma }}</span>
                      <Info v-if="webMultiSprintHours.deltaMinutes < 0" class="h-3 w-3 text-amber-300 shrink-0" />
                    </span>
                  </div>
                </div>
              </div>

              <!-- Mini-tabla Horas por Desarrollador Lado a Lado (EXCLUSIVO App Web) -->
              <div
                v-if="webMultiSprintHours.developers.length > 0"
                class="border-t border-white/10 pt-3"
              >
                <button
                  type="button"
                  class="cursor-pointer w-full flex items-center justify-between gap-2 text-left text-xs font-bold text-slate-200 hover:text-[#00D4FF] transition"
                  @click="isWebDevHoursTableOpen = !isWebDevHoursTableOpen"
                >
                  <span class="inline-flex items-center gap-2 font-mono uppercase tracking-wider text-[11px] text-slate-300">
                    <span class="h-2 w-2 rounded-full bg-[#A3E635]" />
                    <span>Horas por Desarrollador Lado a Lado</span>
                  </span>
                  <ChevronDown
                    class="h-4 w-4 text-slate-400 transition-transform duration-200"
                    :class="{ 'rotate-180': isWebDevHoursTableOpen }"
                  />
                </button>

                <div
                  v-if="isWebDevHoursTableOpen"
                  class="mt-2.5 overflow-x-auto rounded-xl border border-white/10 bg-[#111827]"
                >
                  <table class="min-w-[540px] w-full text-left text-xs border-collapse">
                    <thead class="border-b border-white/[0.08] bg-[#0B0F19] text-[10px] font-mono uppercase text-slate-400">
                      <tr>
                        <th class="px-3 py-2">Desarrollador</th>
                        <th
                          v-for="(spH, spIdx) in webMultiSprintHours.sprints"
                          :key="`devth-${spH.sprintId || spIdx}`"
                          class="px-3 py-2 text-right whitespace-nowrap"
                        >
                          #{{ spIdx + 1 }} {{ formatCleanSprintTitle(spH.sprintName) }}
                        </th>
                        <th class="px-3 py-2 text-right text-[#00D4FF]">Total</th>
                        <th class="px-3 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            class="cursor-help inline-flex items-center justify-end gap-1 uppercase text-slate-300 hover:text-amber-200 transition"
                            @mouseenter="
                              showExecHoverTip($event, {
                                title: '¿Qué significa la columna Δ %?',
                                body: overallHoursDeltaExecText
                              })
                            "
                            @mouseleave="hideExecHoverTip"
                            @focus="
                              showExecHoverTip($event, {
                                title: '¿Qué significa la columna Δ %?',
                                body: overallHoursDeltaExecText
                              })
                            "
                            @blur="hideExecHoverTip"
                          >
                            <span>Δ %</span>
                            <Info class="h-3.5 w-3.5 text-amber-300 shrink-0" />
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 font-mono">
                      <tr
                        v-for="devRow in webMultiSprintHours.developers"
                        :key="`devrow-${devRow.key}`"
                        class="hover:bg-white/[0.03] transition"
                      >
                        <td class="px-3 py-2 font-sans font-semibold text-white">
                          <span class="inline-flex items-center gap-2">
                            <span
                              class="h-1.5 w-1.5 rounded-full shrink-0"
                              :class="devRow.isUnassigned ? 'bg-[#64748b]' : 'bg-[#A3E635]'"
                            />
                            <span>{{ devRow.name }}</span>
                          </span>
                        </td>
                        <td
                          v-for="(devCell, cIdx) in devRow.valuesBySprint"
                          :key="`devcell-${devRow.key}-${cIdx}`"
                          class="px-3 py-2 text-right text-slate-200 whitespace-nowrap"
                        >
                          {{ devCell.formattedHours }}
                        </td>
                        <td class="px-3 py-2 text-right font-bold text-[#00D4FF] whitespace-nowrap">
                          {{ devRow.formattedTotalHours }}
                        </td>
                        <td class="px-3 py-2 text-right font-semibold whitespace-nowrap">
                          <span
                            class="cursor-help inline-flex items-center justify-end gap-1 rounded-md px-1.5 py-0.5 transition"
                            :class="
                              devRow.deltaMinutes > 0
                                ? 'text-[#A3E635] hover:bg-[#A3E635]/10'
                                : devRow.deltaMinutes < 0
                                  ? 'text-amber-300 bg-amber-500/10 border border-amber-400/30 hover:bg-amber-500/20'
                                  : 'text-slate-400'
                            "
                            @mouseenter="
                              showExecHoverTip($event, {
                                title: `Variación de Horas · ${devRow.name}`,
                                body: getDevRowDeltaExecText(devRow)
                              })
                            "
                            @mouseleave="hideExecHoverTip"
                          >
                            <span>{{ devRow.formattedDeltaPctComma }}</span>
                            <Info v-if="devRow.deltaMinutes < 0" class="h-3 w-3 text-amber-300 shrink-0" />
                          </span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <!-- ============================================================== -->
            <!-- 4. COMPARATIVA LADO A LADO DE LOS 7 KPIs CORE + VARIACIONES Δ% -->
            <!-- ============================================================== -->
            <section class="rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div>
                  <div class="flex items-center gap-2.5 flex-wrap">
                    <h3 class="text-sm sm:text-base font-extrabold text-white">
                      Comparativa Lado a Lado · Los 7 KPIs Oficiales del Sprint
                    </h3>
                    <span class="shrink-0 rounded-md border border-amber-400/55 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-mono font-extrabold uppercase tracking-wider text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.12)]">
                      POR DEFINIR
                    </span>
                  </div>
                  <p class="text-xs text-slate-400 mt-0.5">
                    Contraste directo entre los {{ sprintsMeta.length }} Sprints seleccionados con media consolidada y variación neta Δ% del primer al último ciclo.
                  </p>
                </div>
                <span class="text-[11px] font-mono text-slate-400">
                  Cero tareas individuales · Solo indicadores agregados
                </span>
              </div>

              <div class="space-y-3">
                <article
                  v-for="kpi in core7KpisRows"
                  :key="kpi.key"
                  class="rounded-xl border border-white/10 bg-[#0B0F17] p-4 transition hover:border-white/20"
                >
                  <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <!-- Identidad del KPI -->
                    <div class="lg:w-[290px] shrink-0 space-y-1">
                      <div class="flex items-center gap-2">
                        <span
                          class="rounded-md px-2 py-0.5 text-[10px] font-mono font-extrabold text-[#0B0F17]"
                          :style="{ backgroundColor: kpi.accentColor }"
                        >
                          {{ kpi.code }}
                        </span>
                        <h4 class="text-xs sm:text-sm font-bold text-white leading-snug">
                          {{ kpi.shortTitle }}
                        </h4>
                      </div>
                      <p class="text-[11px] text-slate-400 leading-relaxed">
                        {{ kpi.subtitle }}
                      </p>
                    </div>

                    <!-- Valores Lado a Lado por cada Sprint Seleccionado -->
                    <div class="flex-1 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                      <div
                        v-for="(spVal, idx) in kpi.valuesBySprint"
                        :key="`${kpi.key}-${spVal.sprintId}`"
                        class="rounded-lg border border-white/10 bg-[#111827]/90 px-3 py-2 flex flex-col justify-between gap-1"
                      >
                        <div class="flex items-center justify-between gap-1.5">
                          <span
                            class="text-[10px] font-mono text-slate-400 truncate"
                            :title="spVal.sprintName"
                          >
                            #{{ idx + 1 }} · {{ formatCleanSprintTitle(spVal.sprintName) }}
                          </span>
                          <span
                            v-if="spVal.stepDelta && spVal.stepDelta.percentageVariation !== null"
                            class="text-[10px] font-mono font-bold shrink-0"
                            :class="
                              spVal.stepDelta.trendSemantic === 'POSITIVE'
                                ? 'text-[#BEF264]'
                                : spVal.stepDelta.trendSemantic === 'NEGATIVE'
                                  ? 'text-rose-400'
                                  : 'text-slate-400'
                            "
                            :title="'Variación respecto al Sprint inmediato anterior'"
                          >
                            {{
                              Number(spVal.stepDelta.percentageVariation) > 0
                                ? `+${spVal.stepDelta.percentageVariation}%`
                                : `${spVal.stepDelta.percentageVariation}%`
                            }}
                          </span>
                        </div>

                        <div class="flex items-baseline justify-between gap-2">
                          <strong class="font-mono text-base font-extrabold text-white">
                            {{ formatScalarValue(spVal.value, kpi.unit) }}
                          </strong>
                          <span
                            v-if="spVal.webHoursBadge"
                            class="inline-flex items-center gap-1 rounded border border-[#22D3EE]/40 bg-[#22D3EE]/10 px-1.5 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]"
                            title="Horas consolidadas App Web"
                          >
                            <Clock class="h-2.5 w-2.5" />
                            {{ spVal.webHoursBadge }}
                          </span>
                          <span
                            v-else-if="spVal.bugsExtraLabel"
                            class="text-[10px] font-mono text-slate-400 truncate"
                          >
                            {{ spVal.bugsExtraLabel }}
                          </span>
                        </div>
                      </div>
                    </div>

                    <!-- Promedio Consolidado + Variación Neta Δ% -->
                    <div class="flex items-center justify-between lg:justify-end gap-3 lg:w-[220px] shrink-0 border-t lg:border-t-0 border-white/10 pt-2.5 lg:pt-0">
                      <div class="text-left lg:text-right">
                        <span class="block text-[10px] font-mono uppercase text-slate-400">
                          Promedio
                        </span>
                        <strong class="font-mono text-sm font-extrabold text-slate-100">
                          {{ formatScalarValue(kpi.average, kpi.unit) }}
                        </strong>
                      </div>

                      <div class="text-right">
                        <span class="block text-[10px] font-mono uppercase text-slate-400 mb-0.5">
                          Variación Δ%
                        </span>
                        <span
                          class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-xs font-extrabold"
                          :class="formatVariationBadge(kpi.netVariation).classes"
                        >
                          <ArrowUpRight
                            v-if="formatVariationBadge(kpi.netVariation).direction === 'UP'"
                            class="h-3.5 w-3.5"
                          />
                          <ArrowDownRight
                            v-else-if="formatVariationBadge(kpi.netVariation).direction === 'DOWN'"
                            class="h-3.5 w-3.5"
                          />
                          <Minus v-else class="h-3.5 w-3.5" />
                          <span>{{ formatVariationBadge(kpi.netVariation).text }}</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              </div>
            </section>
          </template>

          <!-- Salvaguarda si hay menos de 2 Sprints válidos -->
          <div
            v-else
            class="rounded-2xl border border-amber-400/35 bg-[#111827] p-10 text-center space-y-2"
          >
            <AlertTriangle class="h-7 w-7 mx-auto text-amber-400" />
            <h3 class="text-base font-bold text-white">
              Selecciona al menos 2 Sprints para comparar
            </h3>
            <p class="text-xs text-slate-400 max-w-md mx-auto">
              Marca la opción «Seleccionar para comparar» en 2 o más tarjetas de Sprint dentro del portafolio para generar el Resumen Ejecutivo Multi-Sprint.
            </p>
          </div>
        </div>
      </div>

      <!-- Tooltip Ejecutivo Flotante (Inmune a overflow-x-auto y bordes del modal) -->
      <div
        v-if="execHoverTip.visible"
        class="pointer-events-none fixed z-[10030] w-[340px] max-w-[calc(100vw-24px)] rounded-xl border border-amber-400/55 bg-[#0B0F19]/98 p-3.5 text-left shadow-[0_16px_42px_rgba(0,0,0,0.95)] backdrop-blur-md transition-opacity duration-150"
        :style="{
          left: `${execHoverTip.x}px`,
          top: `${execHoverTip.y}px`,
          transform: execHoverTip.placement === 'top' ? 'translateY(-100%)' : 'translateY(0)'
        }"
      >
        <p class="flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase tracking-wider text-amber-300">
          <Info class="h-3.5 w-3.5 shrink-0" />
          <span>{{ execHoverTip.title }}</span>
        </p>
        <p class="mt-1.5 text-xs text-slate-100 leading-relaxed font-sans">
          {{ execHoverTip.body }}
        </p>
        <p
          v-if="execHoverTip.subNote"
          class="mt-1.5 pt-1.5 border-t border-white/10 text-[11px] font-mono text-slate-300"
        >
          {{ execHoverTip.subNote }}
        </p>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.donut-chart-shell,
.donut-chart-shell :deep(div),
.donut-chart-shell :deep(svg),
.donut-chart-shell :deep(canvas) {
  overflow: visible !important;
}
</style>
