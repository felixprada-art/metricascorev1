<script setup>
/**
 * ============================================================================
 * Subcomponente Ejecutivo: SprintBentoKpiDashboard.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Dashboard Ejecutivo Bento Grid "2 en 1" (sin huecos vacíos) conectado
 *   directamente al Motor Limpio (`useDynamicMetricsStore.coreKpisResult` y
 *   `useSchemaCatalogStore.columnAvailability`) eliminando cálculos duplicados
 *   en la vista.
 *
 *   Estructura Oficial y Reglas de Negocio (KPI 01 a KPI 07):
 *   1. Fila Superior (4 cajas):
 *      - `KPI 01` Avance General (% ponderado oficial, mediana, σ y activas/total).
 *      - `KPI 02` Listo para Entregar (% y Cant., Aprobadas + QA/PR).
 *      - `KPI 03` Tiempos de Espera (Días): Candado estricto `mrCoverageStatus === 'SIN_DATOS_CSV'`
 *        mostrando badge `'MR sin datos'` en ámbar/gris (JAMÁS `'MR al 100%'`).
 *      - `KPI 04` Frenos y Urgencias (o `'Horas Invertidas'` exclusivamente en `App Web`).
 *   2. Cuerpo Principal sin huecos vacíos:
 *      - Izquierda (8 cols): `KPI 02` Estado del Trabajo (`Barras | Área | Torta` + 9 estados
 *        reales de ClickUp con checkboxes en vivo) + `KPI 05` ¿En qué se trabaja? (4 píldoras
 *        con etiquetas reales `Historia de Usuario`, `Épica / Hito`, `Tarea Técnica`,
 *        `Bug / Error` y `Cant. (%)` centrado).
 *      - Derecha (4 cols estirada al 100% de altura): `KPI 06` Ritmo por Persona (horas SOLO
 *        en `App Web` y alerta `'Sin responsable'` anclada al pie).
 *   3. Fila Inferior (6 cols + 6 cols):
 *      - Izquierda (6 cols): `KPI 03` Espera y Dificultad (barras horizontales con efecto
 *        Glow; si `complexityDataMissing === true`, muestra aviso claro
 *        `'Complejidad no cargada en ClickUp'` junto a las etapas en lugar de una dona gris muda).
 *      - Derecha (6 cols): `KPI 07` Errores y Quién los Resuelve (abiertos vs resueltos,
 *        desarrollador asignado, origen padre/módulo e insignia `'Apoyo cruzado'`).
 *   4. Gráficas Estilo Video:
 *      - Temas sobrios libres de tonos morados (`Grafito Lima`, `Acero Zafiro`,
 *        `Ámbar Bronce`, `Esmeralda Mate`) definidos en `charts/chartThemes.js`.
 *      - Curvas suaves con filtro SVG `<feGaussianBlur>`, degradado vertical (`35%` a `0%`),
 *        nodos luminosos, `padding-top` amplio y transiciones `duration-300 ease-out`.
 *      - Sombreado tipo filtro en leyendas inferiores: clic en una serie la resalta al `100%`
 *        de opacidad y atenúa el resto al `25%` (`0.25`).
 * ============================================================================
 */

import {
  ref,
  reactive,
  computed,
  watch,
  nextTick,
  onMounted,
  onBeforeUnmount
} from 'vue'
import { useRoute } from 'vue-router'
import { graphic } from 'echarts/core'
import {
  ChevronDown,
  Check,
  Search,
  X,
  AlertTriangle,
  Clock,
  Users,
  Bug,
  Gauge,
  CheckCircle2,
  Calendar,
  ArrowUp,
  ArrowUpRight,
  Layers,
  ShieldAlert,
  RotateCcw,
  Folder,
  Pin,
  PinOff,
  Sparkles,
  Trash2,
  Info,
  TrendingUp,
  AlertOctagon,
  Bookmark,
  Flag,
  Wrench,
  Scale,
  Play
} from 'lucide-vue-next'
import { isAppWebSquad } from '../../../domain/schema/clickupSchemaConstants.js'
import { PR_APPROVED_GOVERNANCE_NOTE } from '../../../domain/schema/clickupStatusVocabulary.js'
import { calculateConstructionDays } from '../../../domain/schema/dateResolutionPolicy.js'
import { normalizeTaskId } from '../../../domain/schema/taskHierarchy.js'
import { normalizePersonName } from '../../../domain/entities/User.js'
import { useSprintsStore } from '../../stores/sprintsStore.js'
import { useSchemaCatalogStore } from '../../../state/useSchemaCatalogStore.js'
import { useUsersStore } from '../../stores/usersStore.js'
import { runAllSprintKpis } from '../../../application/metrics/MetricsEngineOrchestrator.js'
import { buildEChartOption } from '../../charts/echartsKit.js'
import {
  CHART_THEMES,
  DEFAULT_THEME_KEY
} from '../../charts/chartThemes.js'
import {
  filterRowsByTimeWindow,
  classifyHumanizedTaskType,
  AGILE_TASK_TYPE_OPTIONS
} from '../../../application/metrics/bentoSprintAnalytics.js'
import {
  isAppWebContext,
  consolidateAppWebSprintHours,
  consolidateAppWebMonthlyHours,
  deduplicateRowsByTaskIdForWebCutoff,
  formatSprintPeriodBadgeLabel,
  resolveSprintMonthKey
} from '../../../application/metrics/appWebHoursConsolidator.js'
import { formatCleanSprintTitle } from '../../../application/utils/sprintTitleFormatter.js'
import EpicEChart from '../charts/EpicEChart.vue'

const props = defineProps({
  rows: {
    type: Array,
    default: () => []
  },
  allRows: {
    type: Array,
    default: () => []
  },
  coreKpis: {
    type: Object,
    default: null
  },
  columnAvailability: {
    type: Object,
    default: () => ({})
  },
  evaluatedCustomMetrics: {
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
  squadLabel: {
    type: String,
    default: 'Squad'
  },
  productId: {
    type: String,
    default: ''
  },
  sprintName: {
    type: String,
    default: ''
  },
  lastUpdatedAt: {
    type: String,
    default: ''
  }
})

const emit = defineEmits([
  'open-builder-tab',
  'toggle-pin-recipe',
  'remove-custom-recipe',
  'kpi-order-changed'
])

// ============================================================================
// 0. DECLARACIÓN SUPERIOR UNIFICADA DE REFS Y REACTIVES (REGLA ESTRICTA ANTI-TDZ)
//    Todos los estados reactivos se inicializan ANTES de cualquier computed() o watch()
// ============================================================================
const BENTO_KPI_ORDER_STORAGE_PREFIX = 'metricas_kpi_order_v6_'
const BENTO_KPI08_DEVS_STORAGE_PREFIX = 'metricasv2_kpi08_devs_'

const CANONICAL_TOP_KPIS_ORDER = Object.freeze(['kpi01', 'kpi02', 'kpi03', 'kpi04', 'kpi04_hours'])
const CANONICAL_SECTION2_KPIS_ORDER = Object.freeze(['kpi07', 'kpi05'])
const CANONICAL_SECTION3A_KPIS_ORDER = Object.freeze(['kpi06', 'bottleneck'])
const CANONICAL_SECTION4_KPIS_ORDER = Object.freeze(['kpi08', 'workload'])
const CANONICAL_LEVEL2_KPIS_ORDER = Object.freeze(['kpi06', 'kpi07', 'bottleneck'])
const CANONICAL_LEVEL3_KPIS_ORDER = Object.freeze(['kpi05', 'kpi08'])
const CANONICAL_MIDDLE_KPIS_ORDER = Object.freeze(['kpi05', 'kpi06', 'kpi07', 'kpi08'])

function resolveStorageSuffixSync(productId, squadLabel) {
  return String(productId || normalizePersonName(squadLabel) || 'default').trim()
}

function isSameKeySetSync(arr, expected) {
  return (
    Array.isArray(arr) &&
    arr.length === expected.length &&
    expected.every((k) => arr.includes(k))
  )
}

function enforceHoursLastInTopOrder(arr) {
  const coreFour = arr.filter((k) => k !== 'kpi04_hours')
  return [...coreFour, 'kpi04_hours']
}

function readInitialSectionOrdersSync(productId, squadLabel) {
  const defaults = {
    top: [...CANONICAL_TOP_KPIS_ORDER],
    sec2: [...CANONICAL_SECTION2_KPIS_ORDER],
    sec3a: [...CANONICAL_SECTION3A_KPIS_ORDER],
    sec4: [...CANONICAL_SECTION4_KPIS_ORDER]
  }
  if (typeof localStorage === 'undefined') return defaults
  try {
    // Limpieza síncrona de claves antiguas para evitar saltos o residuos previos
    const stale = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i)
      if (
        k &&
        (k.startsWith(BENTO_KPI08_DEVS_STORAGE_PREFIX) ||
          k.startsWith('metricas_kpi_order_v3_') ||
          k.startsWith('metricas_kpi_order_v4_') ||
          k.startsWith('metricas_kpi_order_v5_'))
      ) {
        stale.push(k)
      }
    }
    stale.forEach((k) => localStorage.removeItem(k))

    const suffix = resolveStorageSuffixSync(productId, squadLabel)
    const raw = localStorage.getItem(`${BENTO_KPI_ORDER_STORAGE_PREFIX}${suffix}`)
    if (!raw) return defaults
    const parsed = JSON.parse(raw)
    if (isSameKeySetSync(parsed?.topKpisOrder, CANONICAL_TOP_KPIS_ORDER)) {
      defaults.top = enforceHoursLastInTopOrder(parsed.topKpisOrder)
    }
    if (isSameKeySetSync(parsed?.section2KpisOrder, CANONICAL_SECTION2_KPIS_ORDER)) {
      defaults.sec2 = [...parsed.section2KpisOrder]
    }
    if (isSameKeySetSync(parsed?.section3AKpisOrder, CANONICAL_SECTION3A_KPIS_ORDER)) {
      defaults.sec3a = [...parsed.section3AKpisOrder]
    }
    if (isSameKeySetSync(parsed?.section4KpisOrder, CANONICAL_SECTION4_KPIS_ORDER)) {
      defaults.sec4 = [...parsed.section4KpisOrder]
    }
  } catch {}
  return defaults
}

const initialWebSquadFlag = Boolean(
  isAppWebSquad(props.productId || props.squadLabel) ||
    isAppWebContext({
      productId: props.productId,
      squadId: props.productId,
      squadName: props.squadLabel
    })
)
const initialOrdersSnapshot = readInitialSectionOrdersSync(props.productId, props.squadLabel)

const hoveredTipId = ref(null)
const pinnedTipId = ref(null)
const workStateGuideRef = ref(null)
const storedHiddenKpis = ref([])

const activeFocusTab = ref('all')
const subNavBarRef = ref(null)
const isScrolledPast = ref(false)
const isScrollTopVisible = ref(false)

const chartTypeByKpi = reactive({
  workState: 'area',
  bottleneck: 'area',
  bugs: 'donut',
  kpi05: 'donut'
})

const kpi06CompactView = ref('chart') // 'chart' | 'ranking' | 'funnel'
const kpi06SeriesSplit = ref('types') // 'types' | 'total'
const hiddenKpi06TypeKeys = ref([])

const kpi07CompactView = ref('chart') // 'chart' | 'ranking' | 'origin'
const hiddenKpi07SeriesKeys = ref([])

const hoveredKpi05Segment = ref(null)

const bottleneckAxisMode = ref('complexity') // 'complexity' | 'queues'
const hiddenBottleneckSeriesKeys = ref([])

const kpi08ChartOrientation = ref('pie') // 'pie' | 'horizontal' | 'vertical'
const hiddenKpi08DevKeys = ref([])

const devWorkloadOrientation = ref('horizontal') // 'horizontal' | 'vertical'
const hiddenWorkloadStateKeys = ref([])
const carreraReplayKey = ref(1)

const anexoADimension = ref('types') // 'types' | 'complexity'
const anexoAHoveredStatusIdx = ref(null)
const hiddenAnexoASeriesKeys = ref([])

const hoveredDonutSlice = reactive({
  kpi06: null,
  kpi07: null,
  bottleneck: null,
  anexoA: null
})

// Inicialización 100% síncrona dentro de ref() (CERO mutación de orden en onMounted)
const topKpisOrder = ref(initialOrdersSnapshot.top)
const section2KpisOrder = ref(initialOrdersSnapshot.sec2)
const section3AKpisOrder = ref(initialOrdersSnapshot.sec3a)
const section4KpisOrder = ref(initialOrdersSnapshot.sec4)
const level2KpisOrder = ref([...CANONICAL_LEVEL2_KPIS_ORDER])
const level3KpisOrder = ref([...CANONICAL_LEVEL3_KPIS_ORDER])
const middleKpisOrder = ref([...CANONICAL_MIDDLE_KPIS_ORDER])
const customDevOrderKeys = ref([])

const armedDragId = ref(null)
const isDraggingCard = ref(false)
const draggingSectionKey = ref(null)
const draggingPanelId = ref(null)
const dragOverPanelId = ref(null)
let suppressClickUntil = 0

// Regla obligatoria: 'hours' por defecto en App Web, 'pct' (%) por defecto en TODOS los demás Squads
const initialDefaultUnit = initialWebSquadFlag ? 'hours' : 'pct'
const unitModes = reactive({
  kpi02Card: initialDefaultUnit,
  kpi03Card: initialDefaultUnit,
  kpi04Card: initialDefaultUnit,
  workStateChart: initialDefaultUnit,
  kpi05Pills: initialDefaultUnit,
  bottleneckChart: initialDefaultUnit,
  bugsChart: initialDefaultUnit,
  devColumn: initialDefaultUnit,
  anexoA: initialDefaultUnit,
  devWorkload: initialDefaultUnit
})

const legendHighlights = reactive({
  workState: null,
  bottleneck: null,
  bugs: null
})

const hiddenWorkStatusKeys = ref([])
const workStatePanelMode = ref('ranking')
const hoveredWorkStatusKey = ref(null)
const hoveredWorkPhaseKeys = ref([])
const chartHoveredStatusKey = ref(null)

const dateFilterFrom = ref('')
const dateFilterTo = ref('')

const isMonthlyConsolidationModalOpen = ref(false)
const monthlyAuditSelectedKey = ref('')
const monthlyAuditSearch = ref('')
const monthlyAuditDevFilter = ref(null)

const auditModal = reactive({
  isOpen: false,
  isHoursAudit: false,
  kpiKey: '',
  kpiTag: '',
  title: '',
  currentValueBadge: '',
  webHoursPill: '',
  accentHex: '#22D3EE',
  explanation: '',
  subMetrics: [],
  baseTasks: [],
  activeSubFilterLabel: '',
  filteredSubsetTasks: null,
  selectedStatus: 'ALL',
  selectedType: 'ALL',
  searchQuery: ''
})

const customBentoChartModes = reactive({})
const customBentoLegendHighlights = reactive({})

// Cero contadores/ruletas numéricas: todos los valores se muestran fijos al instante
const countUpProgress = ref(1)
const kpiBarEntered = ref(true)
let hasMountedOnce = false

function cancelTopKpiCountUp() {}
function triggerTopKpiCountUp() {
  countUpProgress.value = 1
  kpiBarEntered.value = true
}

// ============================================================================
// 1. ESTÉTICA CORPORATIVA ÚNICA (AZUL MARINO, TURQUESA, GRIS Y ESTADOS CLICKUP)
// ============================================================================
const activeTheme = computed(
  () => CHART_THEMES[DEFAULT_THEME_KEY] || Object.values(CHART_THEMES)[0]
)

const themeCssVars = computed(() => {
  const c = activeTheme.value.colors
  return {
    '--bento-primary': c.primary,
    '--bento-secondary': c.secondary,
    '--bento-tertiary': c.tertiary,
    '--bento-success': c.success,
    '--bento-warning': c.warning,
    '--bento-danger': c.danger,
    '--bento-glow': c.glow
  }
})

// Paleta de series generales y estados homologados con ClicOH (Rojo exclusivo para Bugs)
const EPIC_DARK_PALETTE = Object.freeze([
  '#0ea5e9',
  '#10b981',
  '#eab308',
  '#14b8a6',
  '#22c55e',
  '#a855f7',
  '#ec4899',
  '#64748b'
])

const EPIC_DARK_STATUS_HEX = Object.freeze({
  aprobado: '#10B981',
  'listo para qa': '#14B8A6',
  'en qa': '#14B8A6',
  'pr aprobado': '#22C55E',
  'en revision': '#D97706',
  'en progreso': '#EAB308',
  'por hacer': '#64748B',
  pausado: '#A855F7',
  bloqueado: '#EC4899',
  rechazado: '#F97316'
})

const EPIC_DARK_PILL_HEX = Object.freeze({
  epicMilestone: '#0ea5e9',
  userStory: '#84cc16',
  technicalTask: '#f59e0b',
  bugError: '#f43f5e'
})

function resolveStatusThemeColor(statusKey, fallbackHex = '#64748b') {
  const norm = String(statusKey || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, ' ')
  return EPIC_DARK_STATUS_HEX[norm] || fallbackHex
}

function resolvePillThemeColor(pillKey, fallbackHex = '#06b6d4') {
  return EPIC_DARK_PILL_HEX[pillKey] || fallbackHex
}

// hoveredTipId, pinnedTipId y workStateGuideRef declarados en la cabecera (Anti-TDZ)

function isTipOpen(id) {
  return Boolean(id && (hoveredTipId.value === id || pinnedTipId.value === id))
}

function isTipPinned(id) {
  return Boolean(id && pinnedTipId.value === id)
}

function onTipMouseEnter(id) {
  if (!id || isDraggingCard.value) return
  hoveredTipId.value = id
}

function onTipMouseLeave(id) {
  if (hoveredTipId.value === id) {
    hoveredTipId.value = null
  }
}

function toggleTipPin(id) {
  if (!id) return
  if (pinnedTipId.value === id) {
    pinnedTipId.value = null
    if (hoveredTipId.value === id) {
      hoveredTipId.value = null
    }
  } else {
    pinnedTipId.value = id
    hoveredTipId.value = id
  }
}

function closeTip(id = null) {
  if (!id || pinnedTipId.value === id) {
    pinnedTipId.value = null
  }
  if (!id || hoveredTipId.value === id) {
    hoveredTipId.value = null
  }
}

const isWorkStateGuideOpen = computed(() => isTipOpen('workstate_guide'))
const isWorkStateGuidePinned = computed(() => isTipPinned('workstate_guide'))

function toggleWorkStateGuidePin() {
  toggleTipPin('workstate_guide')
}

function closeWorkStateGuide() {
  closeTip('workstate_guide')
}

function handleWorkStatePanelBackgroundClick(e) {
  if (pinnedTipId.value || hoveredTipId.value) {
    const insideTip = e.target?.closest?.('[data-exec-tip-container]')
    if (!insideTip) {
      closeTip()
    }
  }
}

function handleDocumentClick(e) {
  if (pinnedTipId.value || hoveredTipId.value) {
    const insideTip = e.target?.closest?.('[data-exec-tip-container]')
    if (!insideTip) {
      closeTip()
    }
  }
}

function handleKeyDown(e) {
  if (e.key === 'Escape') {
    if (isDraggingCard.value || armedDragId.value) {
      resetCardDragState(false)
    } else if (pinnedTipId.value || hoveredTipId.value) {
      closeTip()
    } else if (isMonthlyConsolidationModalOpen.value) {
      isMonthlyConsolidationModalOpen.value = false
    } else if (auditModal.isOpen) {
      closeAuditModal()
    }
  }
}

function scheduleAutoPlayCarreraAnimation() {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      carreraReplayKey.value += 1
    })
  } else {
    carreraReplayKey.value += 1
  }
}

onMounted(() => {
  hasMountedOnce = true
  syncDefaultUnitsForSquad(isWebSquadContext.value)
  triggerTopKpiCountUp()
  scheduleAutoPlayCarreraAnimation()
  if (typeof document !== 'undefined') {
    document.addEventListener('click', handleDocumentClick)
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('scroll', handleWindowScroll, { passive: true, capture: true })
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('mouseup', handleGlobalMouseUpDisarm)
    window.addEventListener('scroll', handleWindowScroll, { passive: true })
    handleWindowScroll()
  }
})

onBeforeUnmount(() => {
  cancelTopKpiCountUp()
  resetCardDragState(false)
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', handleDocumentClick)
    document.removeEventListener('keydown', handleKeyDown)
    document.removeEventListener('scroll', handleWindowScroll, { capture: true })
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('mouseup', handleGlobalMouseUpDisarm)
    window.removeEventListener('scroll', handleWindowScroll)
  }
})

// Flags de control desactivados por defecto (oculta controles de quitar/ocultar KPIs y sección de Nuevas Métricas sin borrar lógica)
const ENABLE_KPI_VISIBILITY_CONTROLS = false
const ENABLE_CUSTOM_METRICS_SECTION = false
const hiddenKpis = computed(() =>
  ENABLE_KPI_VISIBILITY_CONTROLS ? storedHiddenKpis.value : []
)

// ============================================================================
// 2. BARRA DE CONTROL EJECUTIVA, SCROLL-TO-TOP Y SELECTORES LOCALES DE GRÁFICA
// ============================================================================
let activeScrollContainerEl = null

function resolveCurrentScrollTop(eventTarget = null) {
  if (typeof window === 'undefined') return 0
  const winY =
    window.scrollY ||
    window.pageYOffset ||
    document.documentElement?.scrollTop ||
    document.body?.scrollTop ||
    0

  if (
    eventTarget &&
    eventTarget !== document &&
    eventTarget !== window &&
    typeof eventTarget.scrollTop === 'number' &&
    !eventTarget.closest?.('[role="dialog"]') &&
    eventTarget.clientHeight >= window.innerHeight * 0.55
  ) {
    if (eventTarget.scrollTop > 0) {
      activeScrollContainerEl = eventTarget
    }
    return Math.max(winY, eventTarget.scrollTop)
  }

  const containerY =
    activeScrollContainerEl && typeof activeScrollContainerEl.scrollTop === 'number'
      ? activeScrollContainerEl.scrollTop
      : 0
  return Math.max(winY, containerY)
}

function handleWindowScroll(event = null) {
  const currentY = resolveCurrentScrollTop(event?.target || null)
  isScrollTopVisible.value = currentY > 400
  isScrolledPast.value = currentY > 350
}

function scrollToTop() {
  if (typeof window !== 'undefined') {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }
  if (typeof document !== 'undefined') {
    if (document.documentElement) document.documentElement.scrollTop = 0
    if (document.body) document.body.scrollTop = 0
    const mainContainers = document.querySelectorAll('.main-layout-root, main')
    mainContainers.forEach((el) => {
      if (el && el.scrollTop > 0) {
        if (typeof el.scrollTo === 'function') {
          el.scrollTo({ top: 0, left: 0, behavior: 'instant' })
        }
        el.scrollTop = 0
      }
    })
  }
  if (activeScrollContainerEl && typeof activeScrollContainerEl.scrollTop === 'number') {
    if (typeof activeScrollContainerEl.scrollTo === 'function') {
      activeScrollContainerEl.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    }
    activeScrollContainerEl.scrollTop = 0
  }
  isScrollTopVisible.value = false
  isScrolledPast.value = false
}

const KPI_LOCAL_CHART_OPTIONS = Object.freeze([
  { type: 'donut', label: 'Torta', title: 'Gráfica de Torta Sólida con Líneas Guía' },
  { type: 'bar', label: 'Barras', title: 'Gráfica de Barras con Cifras' },
  { type: 'area', label: 'Área', title: 'Gráfica de Montañas / Área con Cifras' }
])

function setKpiChartType(kpiKey, nextType) {
  if (!kpiKey || !nextType) return
  if (kpiKey === 'workState') kpi06CompactView.value = 'chart'
  if (kpiKey === 'bugs') kpi07CompactView.value = 'chart'
  if (chartTypeByKpi[kpiKey] === nextType) return
  if (kpiKey === 'bugs' && (chartTypeByKpi.bugs === 'donut' || nextType === 'donut')) {
    hiddenKpi07SeriesKeys.value = []
  }
  chartTypeByKpi[kpiKey] = nextType
}

function isAnyTipActive(tipIds = []) {
  return tipIds.some((id) => isTipOpen(id) || isTipPinned(id))
}

// Drag & Drop nativo HTML5 por sección (CERO clon fantasma en DOM)

const bentoStorageSuffix = computed(() =>
  String(props.productId || normalizePersonName(props.squadLabel) || 'default').trim()
)

const hasCustomKpiOrder = computed(() => {
  const topChanged = CANONICAL_TOP_KPIS_ORDER.some((k, idx) => topKpisOrder.value[idx] !== k)
  const s2Changed = CANONICAL_SECTION2_KPIS_ORDER.some((k, idx) => section2KpisOrder.value[idx] !== k)
  const s3aChanged = CANONICAL_SECTION3A_KPIS_ORDER.some((k, idx) => section3AKpisOrder.value[idx] !== k)
  const s4Changed = CANONICAL_SECTION4_KPIS_ORDER.some((k, idx) => section4KpisOrder.value[idx] !== k)
  return topChanged || s2Changed || s3aChanged || s4Changed
})

watch(
  hasCustomKpiOrder,
  (modified) => {
    emit('kpi-order-changed', Boolean(modified))
  },
  { immediate: true }
)

function isValidSameSet(arr, expected) {
  return (
    Array.isArray(arr) &&
    arr.length === expected.length &&
    expected.every((k) => arr.includes(k))
  )
}

function purgeStaleKpi08LocalOrderKeys() {
  if (typeof localStorage === 'undefined') return
  try {
    const stale = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i)
      if (
        k &&
        (k.startsWith(BENTO_KPI08_DEVS_STORAGE_PREFIX) ||
          k.startsWith('metricas_kpi_order_v3_') ||
          k.startsWith('metricas_kpi_order_v4_') ||
          k.startsWith('metricas_kpi_order_v5_'))
      ) {
        stale.push(k)
      }
    }
    stale.forEach((k) => localStorage.removeItem(k))
  } catch {}
}

function loadPersistedBentoOrders() {
  const nextOrders = readInitialSectionOrdersSync(props.productId, props.squadLabel)
  topKpisOrder.value = nextOrders.top
  section2KpisOrder.value = nextOrders.sec2
  section3AKpisOrder.value = nextOrders.sec3a
  section4KpisOrder.value = nextOrders.sec4
  customDevOrderKeys.value = []
}

function savePersistedBentoPanelsOrder() {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(
      `${BENTO_KPI_ORDER_STORAGE_PREFIX}${bentoStorageSuffix.value}`,
      JSON.stringify({
        topKpisOrder: enforceHoursLastInTopOrder(topKpisOrder.value),
        section2KpisOrder: section2KpisOrder.value,
        section3AKpisOrder: section3AKpisOrder.value,
        section4KpisOrder: section4KpisOrder.value
      })
    )
  } catch {}
}

function resetCanonicalKpiOrder() {
  topKpisOrder.value = [...CANONICAL_TOP_KPIS_ORDER]
  section2KpisOrder.value = [...CANONICAL_SECTION2_KPIS_ORDER]
  section3AKpisOrder.value = [...CANONICAL_SECTION3A_KPIS_ORDER]
  section4KpisOrder.value = [...CANONICAL_SECTION4_KPIS_ORDER]
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(`${BENTO_KPI_ORDER_STORAGE_PREFIX}${bentoStorageSuffix.value}`)
    } catch {}
  }
}

defineExpose({ resetCanonicalKpiOrder })

function savePersistedKpi08DevsOrder(nextKeys) {
  customDevOrderKeys.value = Array.isArray(nextKeys) ? nextKeys : []
}

// Sin immediate: true para jamás reordenar tarjetas post-mount (orden inicial ya cargado síncronamente)
watch(
  () => bentoStorageSuffix.value,
  (nextSuffix, prevSuffix) => {
    if (nextSuffix && prevSuffix && nextSuffix !== prevSuffix) {
      loadPersistedBentoOrders()
    }
  }
)

const SECTION_ORDER_REFS = {
  sec1: topKpisOrder,
  sec2: section2KpisOrder,
  sec3a: section3AKpisOrder,
  sec4: section4KpisOrder
}

function armHandleDrag(cardId) {
  armedDragId.value = cardId
}

function disarmHandleDrag(cardId = null) {
  if (!isDraggingCard.value && (!cardId || armedDragId.value === cardId)) {
    armedDragId.value = null
  }
}

function handleGlobalMouseUpDisarm() {
  if (!isDraggingCard.value && armedDragId.value !== null) {
    armedDragId.value = null
  }
}

function resetCardDragState(withClickSuppression = true) {
  isDraggingCard.value = false
  armedDragId.value = null
  draggingPanelId.value = null
  draggingSectionKey.value = null
  dragOverPanelId.value = null
  if (withClickSuppression) {
    suppressClickUntil = Date.now() + 250
  }
}

function onCaptureCardClick(e) {
  if (isDraggingCard.value || Date.now() < suppressClickUntil) {
    e.stopPropagation()
    e.preventDefault()
  }
}

function onDragStartCard(sectionKey, cardId, e) {
  if (armedDragId.value !== cardId) {
    e?.preventDefault?.()
    return
  }
  e?.stopPropagation?.()
  isDraggingCard.value = true
  draggingPanelId.value = cardId
  draggingSectionKey.value = sectionKey
  dragOverPanelId.value = null

  // Cerrar cualquier tooltip ⓘ abierto por hover que NO esté fijado con 📌
  if (!pinnedTipId.value || hoveredTipId.value !== pinnedTipId.value) {
    hoveredTipId.value = null
  }

  if (e?.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    try {
      e.dataTransfer.setData('text/plain', `${sectionKey}:${cardId}`)
    } catch {}
  }
}

function onDragOverCard(sectionKey, targetId, e) {
  if (!isDraggingCard.value || draggingSectionKey.value !== sectionKey) {
    return
  }
  if (targetId === 'kpi04_hours') {
    return
  }
  e?.stopPropagation?.()
  if (e?.dataTransfer) {
    e.dataTransfer.dropEffect = 'move'
  }
  if (draggingPanelId.value && draggingPanelId.value !== targetId) {
    dragOverPanelId.value = targetId
  }
}

function onDragLeaveCard(targetId, e) {
  if (
    dragOverPanelId.value === targetId &&
    !e?.currentTarget?.contains?.(e?.relatedTarget)
  ) {
    dragOverPanelId.value = null
  }
}

function executeSectionCardSwap(sectionKey, sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) return
  if (sourceId === 'kpi04_hours' || targetId === 'kpi04_hours') return

  const listRef = SECTION_ORDER_REFS[sectionKey]
  if (!listRef || !Array.isArray(listRef.value)) return

  const next = [...listRef.value]
  const fromIdx = next.indexOf(sourceId)
  const toIdx = next.indexOf(targetId)
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return

  next[fromIdx] = targetId
  next[toIdx] = sourceId

  listRef.value = sectionKey === 'sec1' ? enforceHoursLastInTopOrder(next) : next
  savePersistedBentoPanelsOrder()
}

function onDropCard(sectionKey, targetId, e = null) {
  e?.stopPropagation?.()
  let sourceSection = draggingSectionKey.value
  let sourceId = draggingPanelId.value

  if ((!sourceId || !sourceSection) && e?.dataTransfer) {
    try {
      const raw = String(e.dataTransfer.getData('text/plain') || '')
      if (raw.includes(':')) {
        const [sec, id] = raw.split(':')
        sourceSection = sourceSection || sec
        sourceId = sourceId || id
      }
    } catch {}
  }

  const effectiveTargetId = targetId || dragOverPanelId.value
  resetCardDragState(true)

  if (sourceSection !== sectionKey) return
  executeSectionCardSwap(sectionKey, sourceId, effectiveTargetId)
}

function onDragEndCard() {
  resetCardDragState(true)
}

// unitModes inicializado en bloque 0 superior (Anti-TDZ)

function syncDefaultUnitsForSquad(isWeb = false) {
  const target = isWeb ? 'hours' : 'pct'
  unitModes.kpi02Card = target
  unitModes.kpi03Card = target
  unitModes.kpi04Card = target
  unitModes.workStateChart = target
  unitModes.kpi05Pills = target
  unitModes.bottleneckChart = target
  unitModes.bugsChart = target
  unitModes.devColumn = target
  unitModes.anexoA = target
  unitModes.devWorkload = target
}

function applyDefaultUnitModesForSquad(isWeb) {
  syncDefaultUnitsForSquad(Boolean(isWeb))
}

/**
 * Estado de sombreado tipo filtro en las leyendas inferiores de las gráficas:
 * Al hacer clic en una etiqueta de leyenda se activa al 100% de opacidad y el
 * resto de series/barras/tajadas pasa al 25% (`0.25`). Un segundo clic restablece.
 */
// legendHighlights inicializado en bloque 0 superior (Anti-TDZ)

// El tipo de gráfica cambia el universo de la leyenda (tramos vs complejidad, series vs
// desarrolladores): limpia el resaltado para no dejar el sombreado 25% "huérfano".
watch(
  () => chartTypeByKpi.bottleneck,
  () => {
    legendHighlights.bottleneck = null
  }
)
watch(
  () => chartTypeByKpi.bugs,
  () => {
    legendHighlights.bugs = null
  }
)

function toggleLegendFilter(chartKey, seriesId) {
  legendHighlights[chartKey] = legendHighlights[chartKey] === seriesId ? null : seriesId
}

/**
 * Filtro dinámico desde la propia gráfica: al tocar una barra, punto o tajada se
 * aplica el mismo resaltado 100% / 25% que las leyendas inferiores (segundo toque
 * lo restablece). Resuelve la clave contra los ids o nombres reales de la leyenda activa.
 */
function handleChartSelect(chartKey, legendItems, selection) {
  const list = Array.isArray(legendItems) ? legendItems : []
  if (list.length === 0 || !selection) return
  const ids = list.map((item) => item.id)
  const directKey = [selection?.seriesKey, selection?.itemKey].find((k) => k && ids.includes(k))
  if (directKey) {
    toggleLegendFilter(chartKey, directKey)
    return
  }

  const normLabel = (str) =>
    String(str || '')
      .replace(/\s*\([^)]*\)\s*/g, '')
      .trim()
      .toLowerCase()

  const candidates = [selection?.seriesName, selection?.itemName].map(normLabel).filter(Boolean)
  for (const cand of candidates) {
    const matched = list.find(
      (item) =>
        normLabel(item.label) === cand ||
        normLabel(item.fullLabel) === cand ||
        normLabel(item.shortName) === cand ||
        normLabel(item.id) === cand
    )
    if (matched?.id) {
      toggleLegendFilter(chartKey, matched.id)
      return
    }
  }
}

function handleCustomChartSelect(recipeId, legendItems, selection) {
  const labels = (legendItems || []).map((item) => item.label)
  const label = [selection?.seriesName, selection?.itemName].find((l) => l && labels.includes(l))
  if (label) toggleCustomBentoLegend(recipeId, label)
}

function clearLegendFilter(chartKey) {
  legendHighlights[chartKey] = null
}

// Toggles en vivo para KPI 06 declarados en bloque 0 superior (Anti-TDZ)

function isWorkStatusVisible(statusKey) {
  return !hiddenWorkStatusKeys.value.includes(statusKey)
}

function toggleWorkStatusSeries(statusKey) {
  const idx = hiddenWorkStatusKeys.value.indexOf(statusKey)
  if (idx >= 0) {
    hiddenWorkStatusKeys.value = hiddenWorkStatusKeys.value.filter((k) => k !== statusKey)
  } else {
    const totalSeries = kpi02View.value.statuses?.length || 9
    if (hiddenWorkStatusKeys.value.length < totalSeries - 1) {
      hiddenWorkStatusKeys.value = [...hiddenWorkStatusKeys.value, statusKey]
    }
  }
  if (legendHighlights.workState === statusKey) {
    legendHighlights.workState = null
  }
}

function toggleWorkPhaseSeries(phase) {
  const keys = Array.isArray(phase?.statusKeys) ? phase.statusKeys : []
  if (keys.length === 0) return

  const allStatusKeys = (kpi02View.value.statuses || []).map((s) => s.key)
  const otherKeys = allStatusKeys.filter((k) => !keys.includes(k))
  const isAlreadyIsolated =
    keys.every((k) => !hiddenWorkStatusKeys.value.includes(k)) &&
    otherKeys.length > 0 &&
    otherKeys.every((k) => hiddenWorkStatusKeys.value.includes(k))

  if (isAlreadyIsolated) {
    hiddenWorkStatusKeys.value = []
    legendHighlights.workState = null
    return
  }

  hiddenWorkStatusKeys.value = otherKeys
  if (legendHighlights.workState && !keys.includes(legendHighlights.workState)) {
    legendHighlights.workState = null
  }
}

function onWorkStatusRowEnter(statusKey) {
  hoveredWorkStatusKey.value = statusKey
  hoveredWorkPhaseKeys.value = []
}

function onWorkStatusRowLeave() {
  hoveredWorkStatusKey.value = null
}

function onWorkPhaseRowEnter(phase) {
  hoveredWorkPhaseKeys.value = Array.isArray(phase?.statusKeys) ? phase.statusKeys : []
  hoveredWorkStatusKey.value = null
}

function onWorkPhaseRowLeave() {
  hoveredWorkPhaseKeys.value = []
}

function onWorkStateChartHover(selection) {
  if (!selection) return
  const norm = (str) =>
    String(str || '')
      .replace(/\s*\([^)]*\)\s*/g, '')
      .trim()
      .toLowerCase()
  const candKey = String(selection.itemKey || '').trim().toLowerCase()
  const candName = norm(selection.itemName)
  const matched = (kpi02View.value.statuses || []).find(
    (s) =>
      (candKey && s.key === candKey) ||
      (candName &&
        (resolveCleanAxisStatusName(s).toLowerCase() === candName ||
          String(s.shortLabel || '').toLowerCase() === candName ||
          String(s.label || '').toLowerCase() === candName ||
          String(s.key || '').toLowerCase() === candName))
  )
  chartHoveredStatusKey.value = matched ? matched.key : null
}

function onWorkStateChartMouseLeave() {
  chartHoveredStatusKey.value = null
}

function isWorkStatusRowHighlighted(statusKey) {
  return (
    hoveredWorkStatusKey.value === statusKey ||
    chartHoveredStatusKey.value === statusKey ||
    legendHighlights.workState === statusKey ||
    (Array.isArray(hoveredWorkPhaseKeys.value) && hoveredWorkPhaseKeys.value.includes(statusKey))
  )
}

function isWorkPhaseRowHighlighted(phase) {
  const keys = Array.isArray(phase?.statusKeys) ? phase.statusKeys : []
  if (keys.length === 0) return false
  if (hoveredWorkPhaseKeys.value.length > 0) {
    return keys.some((k) => hoveredWorkPhaseKeys.value.includes(k))
  }
  return (
    (hoveredWorkStatusKey.value && keys.includes(hoveredWorkStatusKey.value)) ||
    (chartHoveredStatusKey.value && keys.includes(chartHoveredStatusKey.value)) ||
    (legendHighlights.workState && keys.includes(legendHighlights.workState))
  )
}

/**
 * Filtro dinámico desde la lista de estados: asegura que el estado esté visible en la
 * gráfica y alterna el resaltado 100% / 25% (segundo toque lo restablece).
 */
function selectWorkStatusFilter(statusKey) {
  if (!isWorkStatusVisible(statusKey)) {
    hiddenWorkStatusKeys.value = hiddenWorkStatusKeys.value.filter((k) => k !== statusKey)
  }
  toggleLegendFilter('workState', statusKey)
}

function resetWorkStatusSeries() {
  hiddenWorkStatusKeys.value = []
  hoveredWorkStatusKey.value = null
  hoveredWorkPhaseKeys.value = []
  chartHoveredStatusKey.value = null
  legendHighlights.workState = null
}

const sprintsStore = useSprintsStore()
const schemaStore = useSchemaCatalogStore()
const usersStore = useUsersStore()
let route = null
try {
  route = useRoute()
} catch {
  route = null
}

const activeSprintId = computed(() =>
  String(schemaStore.activeSprintId || route?.params?.sprintId || '').trim()
)

const activeSprintRecord = computed(() =>
  activeSprintId.value ? sprintsStore.getSprintById(props.productId, activeSprintId.value) : null
)

// Candado obligatorio: las horas aplican ÚNICAMENTE cuando el proyecto activo es App Web (ID 004)
const isWebSquadContext = computed(() =>
  Boolean(
    isAppWebSquad(props.productId || props.squadLabel) ||
      isAppWebContext({
        productId: props.productId,
        squadId: props.productId,
        squadName: props.squadLabel
      })
  )
)

const universeRows = computed(() =>
  Array.isArray(props.allRows) && props.allRows.length > 0 ? props.allRows : props.rows
)

// Motor único en memoria para consolidación mensual sin duplicados (Mejora 01 + 06) en Corte Web
const appWebMonthlyHoursSummary = computed(() => {
  if (!isWebSquadContext.value) {
    return {
      isAppWeb: false,
      months: [],
      latestMonthKey: '',
      byMonthKey: new Map()
    }
  }
  const sid = activeSprintId.value
  const allProductSprints = sprintsStore.getSprintsByProduct(props.productId)
  return consolidateAppWebMonthlyHours({
    sprints: allProductSprints,
    schemaStore,
    activeSprintId: sid,
    activeRows: props.rows,
    productId: props.productId,
    squadName: props.squadLabel,
    isDeveloperExcluded: (devName) =>
      usersStore.isDeveloperExcludedFromSprint(devName, props.sprintName, sid)
  })
})

// Mes por defecto del Sprint activo y etiqueta fija oficial del período del Sprint
const activeSprintDefaultMonthMeta = computed(() => {
  if (!isWebSquadContext.value) {
    return { monthKey: '', monthLabel: '' }
  }
  const sprintMeta = activeSprintRecord.value || {
    id: activeSprintId.value,
    name: props.sprintName,
    detectedSprintName: props.sprintName
  }
  const resolved = resolveSprintMonthKey(sprintMeta, props.rows)
  if (resolved?.monthKey) return resolved
  const latest = appWebMonthlyHoursSummary.value.months?.[0]
  if (latest?.monthKey) {
    return { monthKey: latest.monthKey, monthLabel: latest.monthLabel }
  }
  return { monthKey: '', monthLabel: '' }
})

const sprintPeriodCutLabel = computed(() => {
  if (!isWebSquadContext.value) return ''
  const sprintMeta = activeSprintRecord.value || {
    id: activeSprintId.value,
    name: props.sprintName,
    detectedSprintName: props.sprintName
  }
  return formatSprintPeriodBadgeLabel(sprintMeta, props.rows)
})

const hasCustomDateRange = computed(
  () => Boolean(dateFilterFrom.value) || Boolean(dateFilterTo.value)
)

const hasActiveDateFilter = computed(() => hasCustomDateRange.value)

function clearDateWindowFilter() {
  dateFilterFrom.value = ''
  dateFilterTo.value = ''
}

watch(monthlyAuditSelectedKey, () => {
  monthlyAuditDevFilter.value = null
})

function toggleMonthlyModalDevFilter(dev) {
  if (!dev?.key) return
  if (monthlyAuditDevFilter.value?.key === dev.key) {
    monthlyAuditDevFilter.value = null
  } else {
    monthlyAuditDevFilter.value = { key: dev.key, name: dev.name }
  }
}

const sortedMonthlyConsolidationMonths = computed(() =>
  [...(appWebMonthlyHoursSummary.value.months || [])].sort((a, b) =>
    b.monthKey.localeCompare(a.monthKey)
  )
)

const activeMonthlyModalSummary = computed(() => {
  if (!isWebSquadContext.value) return null
  const months = sortedMonthlyConsolidationMonths.value
  if (months.length === 0) return null
  return (
    appWebMonthlyHoursSummary.value.byMonthKey.get(monthlyAuditSelectedKey.value) ||
    months[0] ||
    null
  )
})

const activeMonthlyModalDevelopersWithHours = computed(() => {
  const devs = activeMonthlyModalSummary.value?.byDeveloper || []
  const withHours = devs.filter((d) => d.netHoursMs > 0)
  return withHours.length > 0 ? withHours : devs
})

const filteredMonthlyModalTasks = computed(() => {
  const tasks = activeMonthlyModalSummary.value?.tasks || []
  const devFilter = monthlyAuditDevFilter.value
  const q = monthlyAuditSearch.value.trim().toLowerCase()

  return tasks.filter((t) => {
    if (devFilter) {
      const matchByKey =
        Array.isArray(t.executorKeys) && t.executorKeys.includes(devFilter.key)
      const matchByLabel = String(t.assigneesLabel || '')
        .toLowerCase()
        .includes(String(devFilter.name || '').toLowerCase())
      if (!matchByKey && !matchByLabel) return false
    }

    if (!q) return true
    return (
      String(t.taskId || '').toLowerCase().includes(q) ||
      String(t.taskName || '').toLowerCase().includes(q) ||
      String(t.assigneesLabel || '').toLowerCase().includes(q) ||
      String(t.statusLabel || '').toLowerCase().includes(q) ||
      String(t.sprintName || '').toLowerCase().includes(q)
    )
  })
})

function openMonthlyConsolidationModal(dev = null) {
  if (!isWebSquadContext.value) return
  const months = sortedMonthlyConsolidationMonths.value
  if (months.length === 0) return
  const preferredKey = activeSprintDefaultMonthMeta.value.monthKey
  const hasPreferred = preferredKey && appWebMonthlyHoursSummary.value.byMonthKey.has(preferredKey)
  monthlyAuditSelectedKey.value = hasPreferred
    ? preferredKey
    : appWebMonthlyHoursSummary.value.latestMonthKey || months[0].monthKey
  monthlyAuditSearch.value = ''
  monthlyAuditDevFilter.value =
    dev && typeof dev === 'object' && dev.key ? { key: dev.key, name: dev.name } : null
  isMonthlyConsolidationModalOpen.value = true
}

const monthlyConsolidationButtonLabel = computed(() => {
  const label =
    activeSprintDefaultMonthMeta.value.monthLabel ||
    sortedMonthlyConsolidationMonths.value[0]?.monthLabel ||
    ''
  return label ? `Ver Consolidado Mensual (${label})` : 'Ver Consolidado Mensual'
})

watch(
  () => isWebSquadContext.value,
  (isWeb) => {
    syncDefaultUnitsForSquad(Boolean(isWeb))
  },
  { immediate: true }
)

watch(
  () => [props.productId, activeSprintId.value],
  () => {
    clearDateWindowFilter()
    auditModal.isOpen = false
    isMonthlyConsolidationModalOpen.value = false
    closeTip()
    monthlyAuditSearch.value = ''
    customDevOrderKeys.value = []
    purgeStaleKpi08LocalOrderKeys()
    hiddenWorkStatusKeys.value = []
    hiddenKpi06TypeKeys.value = []
    hiddenBottleneckSeriesKeys.value = []
    hiddenKpi07SeriesKeys.value = []
    hiddenKpi08DevKeys.value = []
    hiddenWorkloadStateKeys.value = []
    hiddenAnexoASeriesKeys.value = []
    hoveredKpi05Segment.value = null
    hoveredDonutSlice.kpi06 = null
    hoveredDonutSlice.kpi07 = null
    hoveredDonutSlice.bottleneck = null
    hoveredDonutSlice.anexoA = null
    kpi06CompactView.value = 'chart'
    kpi07CompactView.value = 'chart'
    anexoAHoveredStatusIdx.value = null
    legendHighlights.workState = null
    legendHighlights.bottleneck = null
    legendHighlights.bugs = null
    syncDefaultUnitsForSquad(isWebSquadContext.value)
    if (hasMountedOnce) {
      triggerTopKpiCountUp()
      scheduleAutoPlayCarreraAnimation()
    }
  },
  { immediate: true }
)

watch(
  () => unitModes.devColumn,
  () => {
    customDevOrderKeys.value = []
    purgeStaleKpi08LocalOrderKeys()
  }
)

const effectiveFilteredRows = computed(() => {
  const baseRows = Array.isArray(props.rows) ? props.rows : []
  if (!isWebSquadContext.value) {
    return baseRows
  }
  const windowedRows = !hasCustomDateRange.value
    ? baseRows
    : filterRowsByTimeWindow(baseRows, {
        monthKey: 'ALL',
        dateFrom: dateFilterFrom.value,
        dateTo: dateFilterTo.value
      })
  return deduplicateRowsByTaskIdForWebCutoff(windowedRows)
})

// Motor único en memoria para Horas Netas y Carry-Over del Sprint (Mejora 02 + 06B)
const appWebHoursSummary = computed(() => {
  if (!isWebSquadContext.value) {
    return consolidateAppWebSprintHours({
      rows: [],
      productId: props.productId,
      squadName: props.squadLabel
    })
  }
  const sid = activeSprintId.value
  const allProductSprints = sprintsStore.getSprintsByProduct(props.productId)
  return consolidateAppWebSprintHours({
    rows: effectiveFilteredRows.value,
    sprintId: sid,
    sprintName: props.sprintName,
    productId: props.productId,
    squadName: props.squadLabel,
    allProductSprints,
    schemaStore,
    isDeveloperExcluded: (devName) =>
      usersStore.isDeveloperExcludedFromSprint(devName, props.sprintName, sid)
  })
})

// ============================================================================
// 3. CONEXIÓN DIRECTA AL MOTOR LIMPIO (`coreKpisResult` — CERO CÁLCULO DUPLICADO)
// ============================================================================

/**
 * Fuente única de verdad de los 7 KPIs Core:
 * - Si no hay recorte manual Desde/Hasta y `props.coreKpis` ya viene hidratado desde
 *   `useDynamicMetricsStore.coreKpisResult`, lo consume en `O(1)` sin recalcular nada.
 * - Solo invoca `runAllSprintKpis` del mismo orquestador limpio si el usuario aplica
 *   un rango de fechas manual (`Desde` / `Hasta`) en `App Web`.
 */
const activeCoreKpis = computed(() => {
  const isFullSprintScope = !hasCustomDateRange.value

  if (isFullSprintScope && props.coreKpis?.kpi01) {
    return props.coreKpis
  }

  const rowsToEvaluate = effectiveFilteredRows.value
  const generated = runAllSprintKpis(rowsToEvaluate, {
    squadId: props.productId,
    squadName: props.squadLabel,
    productId: props.productId,
    isWebSquad: isWebSquadContext.value,
    columnAvailability: props.columnAvailability,
    referenceCorteDate: props.lastUpdatedAt || null,
    allSprintRows: universeRows.value
  })

  return generated.coreKpis
})

function fmtNum(val) {
  const n = Number(val)
  if (!Number.isFinite(n)) return '0'
  if (Number.isInteger(n)) return String(n)
  return n.toFixed(1).replace('.', ',')
}

function fmtPct1(val) {
  const n = Number(val)
  if (!Number.isFinite(n)) return '0,0'
  return n.toFixed(1).replace('.', ',')
}

function formatShortCutoffDate(isoStr) {
  if (!isoStr) return 'actual'
  try {
    const dt = new Date(isoStr)
    if (Number.isNaN(dt.getTime())) return 'actual'
    return dt.toLocaleDateString('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    })
  } catch {
    return 'actual'
  }
}

const SHORT_STATUS_LABELS = Object.freeze({
  aprobado: 'Aprobado',
  'listo para qa': 'Listo QA',
  'pr aprobado': 'PR Aprob.',
  'en revision': 'En Rev.',
  'en progreso': 'En Prog.',
  'por hacer': 'Por Hacer',
  pausado: 'Pausado',
  bloqueado: 'Bloqueado',
  rechazado: 'Rechazado'
})

const AGILE_TYPE_KEY_BY_LABEL = Object.freeze({
  'Historia de Usuario': 'userStory',
  'Épica / Hito': 'epicMilestone',
  'Tarea Técnica': 'technicalTask',
  'Bug / Error': 'bugError'
})

/**
 * Índice ligero en `O(N)` por `taskId` para enriquecer en el modal auditable los
 * campos precalculados por `kpi03` (espera/MR), `kpi06` (horas/construcción) y
 * `kpi07` (origen padre / apoyo cruzado) sin recalcular lógica de negocio.
 */
const crossKpiTaskMetadataMap = computed(() => {
  const kpis = activeCoreKpis.value
  const map = new Map()
  if (!kpis) return map

  for (const stageTask of kpis.kpi03?.postDevTasks || []) {
    if (!stageTask?.taskId) continue
    map.set(stageTask.taskId, {
      ...(map.get(stageTask.taskId) || {}),
      waitDays: stageTask.waitDays,
      hasApprover: stageTask.hasApprover,
      approvers: stageTask.approvers || []
    })
  }

  const allPersonItems = [
    ...(kpis.kpi06?.developers || []).flatMap((d) => d.tasks || []),
    ...(kpis.kpi06?.unassignedTasks || [])
  ]
  for (const pItem of allPersonItems) {
    if (!pItem?.taskId) continue
    const normTid = normalizeTaskId(pItem.taskId)
    const netHourEntry = isWebSquadContext.value
      ? appWebHoursSummary.value.byTaskIdMap.get(normTid)
      : null
    map.set(pItem.taskId, {
      ...(map.get(pItem.taskId) || {}),
      buildDays: pItem.buildDays,
      parentUrl: pItem.parentUrl,
      parentName: pItem.parentName,
      timeLoggedMinutes: netHourEntry ? netHourEntry.netMinutes : (isWebSquadContext.value ? 0 : pItem.timeLoggedMinutes),
      timeLoggedFormatted: netHourEntry ? netHourEntry.formattedNetHours : (isWebSquadContext.value ? '0h 0m' : pItem.timeLoggedFormatted)
    })
  }

  for (const bugItem of kpis.kpi07?.tasks || []) {
    if (!bugItem?.taskId) continue
    map.set(bugItem.taskId, {
      ...(map.get(bugItem.taskId) || {}),
      isCrossSupport: bugItem.isCrossSupport,
      originSummaryLabel: bugItem.originSummaryLabel,
      reportedBy: bugItem.reportedBy,
      parentUrl: bugItem.originTaskUrl || map.get(bugItem.taskId)?.parentUrl || null,
      parentName: bugItem.originTaskName || map.get(bugItem.taskId)?.parentName || null
    })
  }

  return map
})

/**
 * Proyecta un ítem ya calculado por el motor limpio hacia el formato uniforme
 * consumido por la tabla del Modal Ejecutivo sin reejecutar cálculos de dominio.
 */
function adaptCleanTaskForModal(item, idx = 0) {
  if (!item || typeof item !== 'object') return null
  const taskId = String(item.taskId || '').trim()
  const extra = taskId ? crossKpiTaskMetadataMap.value.get(taskId) || {} : {}
  const typeLabel = item.agileTaskType || 'Tarea Técnica'
  const typeKey = AGILE_TYPE_KEY_BY_LABEL[typeLabel] || 'technicalTask'
  const rawPrio = String(item.priority || 'Normal').trim()
  const prioNorm = rawPrio.toLowerCase()
  const isCriticalPrio =
    prioNorm === 'urgent' ||
    prioNorm === 'urgente' ||
    prioNorm === 'high' ||
    prioNorm === 'alta' ||
    prioNorm === '1' ||
    prioNorm === '2'

  const allAssigneesList = Array.isArray(item.allAssignees)
    ? item.allAssignees
    : [item.primaryAssignee || 'Sin responsable']
  const isUnassigned =
    item.isUnassigned === true ||
    item.primaryAssignee === 'Sin responsable' ||
    allAssigneesList[0] === 'Sin responsable'

  const approvers = Array.isArray(item.approvers)
    ? item.approvers
    : extra.approvers || []
  const hasMrApprover =
    typeof item.hasApprover === 'boolean'
      ? item.hasApprover
      : Boolean(extra.hasApprover || approvers.length > 0)

  const resolvedParentId = item.parentId || item.originTaskId || null
  const resolvedParentName = item.parentName || item.originTaskName || extra.parentName || null
  const resolvedParentUrl =
    item.parentUrl ||
    item.originTaskUrl ||
    extra.parentUrl ||
    (resolvedParentId ? `https://app.clickup.com/t/${resolvedParentId}` : null)

  return {
    uid: `${taskId || 'row'}-${idx}`,
    taskId: taskId || '—',
    taskName: item.taskName || 'Tarea sin título',
    typeKey,
    typeLabel,
    statusKey: item.statusKey || 'por hacer',
    statusLabel: item.statusLabel || 'Por Hacer',
    progressPct: Number(item.progressPercent ?? 0),
    isApproved: item.statusKey === 'aprobado',
    isReadyToDeliver: Boolean(item.isReadyToDeliver),
    primaryAssignee: item.primaryAssignee || 'Sin responsable',
    extraAssigneesCount: Number(item.coAssigneesCount || 0),
    allAssigneesLabel: allAssigneesList.join(', '),
    isUnassigned,
    complexity: item.complexity || 'Sin estimar',
    priority: {
      label: rawPrio || 'Normal',
      isCritical: isCriticalPrio
    },
    parentName: resolvedParentName,
    parentUrl: resolvedParentUrl,
    waitDays: item.waitDays ?? extra.waitDays ?? null,
    hasMrApprover,
    mrApproverPrimary: approvers[0] || 'Sin MR',
    mrApproverFull: approvers.join(', ') || 'Sin aprobador MR',
    buildDays: item.buildDays ?? extra.buildDays ?? null,
    timeLoggedMinutes: (() => {
      if (!isWebSquadContext.value) return 0
      const normTid = normalizeTaskId(taskId)
      const netEntry = normTid ? appWebHoursSummary.value.byTaskIdMap.get(normTid) : null
      return netEntry ? netEntry.netMinutes : 0
    })(),
    timeLoggedFormatted: (() => {
      if (!isWebSquadContext.value) return '0h 0m'
      const normTid = normalizeTaskId(taskId)
      const netEntry = normTid ? appWebHoursSummary.value.byTaskIdMap.get(normTid) : null
      return netEntry ? netEntry.formattedNetHours : '0h 0m'
    })(),
    isCrossSupport: Boolean(item.isCrossSupport ?? extra.isCrossSupport),
    bugOriginSummary:
      item.originSummaryLabel ||
      extra.originSummaryLabel ||
      (item.moduleName ? `Módulo: ${item.moduleName}` : ''),
    reportedByLabel: item.reportedBy || extra.reportedBy || '',
    clickupUrl:
      item.clickupUrl || (taskId ? `https://app.clickup.com/t/${taskId}` : '#')
  }
}

function adaptTaskCollection(list = []) {
  return (Array.isArray(list) ? list : [])
    .map((item, idx) => adaptCleanTaskForModal(item, idx))
    .filter(Boolean)
}

// ============================================================================
// PROYECCIONES REACTIVAS DIRECTAS DESDE `kpi01` .. `kpi07`
// ============================================================================

const totalDeliverableTasks = computed(
  () => Number(activeCoreKpis.value?.kpi01?.totalTasksCount || 0)
)

const isHoursModeActive = computed(() => Boolean(isWebSquadContext.value))

const totalSprintNetHoursMs = computed(() =>
  isWebSquadContext.value ? Math.max(0, Number(appWebHoursSummary.value.totalNetHoursMs || 0)) : 0
)

function formatHoursFromMs(ms) {
  const safeMinutes = Math.max(0, Math.round(Number(ms || 0) / 60_000))
  if (safeMinutes <= 0) return '0h 00m'
  const hh = Math.floor(safeMinutes / 60)
  const mm = String(safeMinutes % 60).padStart(2, '0')
  return `${hh}h ${mm}m`
}

function resolveOwnTaskNetMs(task) {
  if (!isWebSquadContext.value || !task) return 0
  if (typeof task.netHoursMs === 'number') return Math.max(0, task.netHoursMs)
  const tid = normalizeTaskId(task.taskId ?? task.rawTaskId ?? task['Task ID'] ?? task.id ?? '')
  if (tid) {
    const entry = appWebHoursSummary.value.byTaskIdMap.get(tid)
    if (entry) return Math.max(0, Number(entry.netMs || 0))
  }
  return Math.max(0, Number(task.timeLoggedMinutes || 0) * 60_000)
}

function resolveSharedTaskNetMs(task) {
  if (!isWebSquadContext.value || !task) return 0
  const tid = normalizeTaskId(task.taskId ?? task.rawTaskId ?? task['Task ID'] ?? task.id ?? '')
  if (tid) {
    const entry = appWebHoursSummary.value.byTaskIdMap.get(tid)
    if (entry) {
      const div = Math.max(
        1,
        Number(entry.shareDivisor || 1 + Number(task.extraAssigneesCount || 0))
      )
      return Math.max(0, Number(entry.netMs || 0)) / div
    }
  }
  const fallbackDiv = Math.max(1, 1 + Number(task.extraAssigneesCount || 0))
  return resolveOwnTaskNetMs(task) / fallbackDiv
}

const kpi01View = computed(() => {
  const src = activeCoreKpis.value?.kpi01 || {}
  const adaptedTasks = adaptTaskCollection(src.tasks)
  return {
    weightedPct: Number(src.weightedProgressPercent || 0),
    medianPct: Number(src.medianProgressPercent || 0),
    stdDevPct: Number(src.stdDevProgressPercent || 0),
    totalCount: Number(src.totalTasksCount || 0),
    activeCount: Number(src.activeTasksCount || 0),
    completedCount: Number(src.completedTasksCount || 0),
    inFlightCount: Number(src.inFlightTasksCount || 0),
    tasks: adaptedTasks
  }
})

const kpi02View = computed(() => {
  const src = activeCoreKpis.value?.kpi02 || {}
  const breakdown = Array.isArray(src.statusBreakdown) ? src.statusBreakdown : []
  const hasSeparateEnQaKey = breakdown.some((s) => s.key === 'en qa')
  const totalSprintMs = totalSprintNetHoursMs.value
  const statusHoursMsMap = new Map()

  if (isWebSquadContext.value) {
    for (const evalEntry of appWebHoursSummary.value.evaluatedTasks || []) {
      const rawCanon = String(evalEntry.statusKey || 'por hacer').toLowerCase().trim()
      const targetKey =
        rawCanon === 'en qa' && !hasSeparateEnQaKey ? 'listo para qa' : rawCanon
      statusHoursMsMap.set(
        targetKey,
        (statusHoursMsMap.get(targetKey) || 0) + Math.max(0, Number(evalEntry.netMs || 0))
      )
    }
  }

  const allTasks = adaptTaskCollection(src.tasks).map((t) => ({
    ...t,
    isReadyToDeliver:
      t.statusKey === 'aprobado' ||
      t.statusKey === 'listo para qa' ||
      t.statusKey === 'en qa'
  }))

  const deliverableTaskIds = new Set(
    allTasks.map((t) => normalizeTaskId(t.taskId)).filter(Boolean)
  )
  const extraHoursEpics = isWebSquadContext.value
    ? adaptTaskCollection(activeCoreKpis.value?.kpi01?.containerEpics)
        .map((t) => ({
          ...t,
          isReadyToDeliver:
            t.statusKey === 'aprobado' ||
            t.statusKey === 'listo para qa' ||
            t.statusKey === 'en qa'
        }))
        .filter((t) => {
          const nId = normalizeTaskId(t.taskId)
          return (!nId || !deliverableTaskIds.has(nId)) && resolveOwnTaskNetMs(t) > 0
        })
    : []

  const allHoursTasks = extraHoursEpics.length > 0 ? [...allTasks, ...extraHoursEpics] : allTasks

  const statuses = breakdown.map((st) => {
    const hoursMs = isWebSquadContext.value ? statusHoursMsMap.get(st.key) || 0 : 0
    const hoursMinutes = Math.round(hoursMs / 60_000)
    const hoursPct =
      totalSprintMs > 0 ? Math.round((hoursMs / totalSprintMs) * 1000) / 10 : 0
    const stTasks = adaptTaskCollection(st.tasks).map((t) => ({
      ...t,
      isReadyToDeliver:
        t.statusKey === 'aprobado' ||
        t.statusKey === 'listo para qa' ||
        t.statusKey === 'en qa'
    }))
    const stExtraEpics = extraHoursEpics.filter((t) => {
      const rawCanon = String(t.statusKey || 'por hacer').toLowerCase().trim()
      const targetKey = rawCanon === 'en qa' && !hasSeparateEnQaKey ? 'listo para qa' : rawCanon
      return targetKey === st.key
    })
    return {
      key: st.key,
      label: st.label,
      shortLabel: SHORT_STATUS_LABELS[st.key] || st.label,
      count: Number(st.count || 0),
      pct: Number(st.percentage || 0),
      hoursMs,
      hoursMinutes,
      hoursFormatted: isWebSquadContext.value ? formatHoursFromMs(hoursMs) : '',
      hoursPct,
      isReadyToDeliver: st.key === 'aprobado' || st.key === 'listo para qa',
      tasks: stTasks,
      hoursTasks: stExtraEpics.length > 0 ? [...stTasks, ...stExtraEpics] : stTasks
    }
  })

  const totalCount = Number(src.totalTasksCount ?? allTasks.length ?? 0)
  const approvedTasks = allTasks.filter((t) => t.statusKey === 'aprobado' || t.isApproved)
  const qaTasks = allTasks.filter(
    (t) => t.statusKey === 'listo para qa' || t.statusKey === 'en qa'
  )
  const prApprovedTasks = allTasks.filter((t) => t.statusKey === 'pr aprobado')
  const readyTasks = allTasks.filter((t) => t.isReadyToDeliver)

  const approvedHoursTasks = allHoursTasks.filter((t) => t.statusKey === 'aprobado' || t.isApproved)
  const qaHoursTasks = allHoursTasks.filter(
    (t) => t.statusKey === 'listo para qa' || t.statusKey === 'en qa'
  )
  const prApprovedHoursTasks = allHoursTasks.filter((t) => t.statusKey === 'pr aprobado')
  const readyHoursTasks = allHoursTasks.filter((t) => t.isReadyToDeliver)

  const approvedCount =
    allTasks.length > 0
      ? approvedTasks.length
      : Number(statuses.find((s) => s.key === 'aprobado')?.count ?? src.approvedCount ?? 0)
  const qaCount =
    allTasks.length > 0
      ? qaTasks.length
      : Number(statuses.find((s) => s.key === 'listo para qa')?.count ?? src.readyForQaCount ?? 0)
  const prApprovedCount =
    allTasks.length > 0
      ? prApprovedTasks.length
      : Number(statuses.find((s) => s.key === 'pr aprobado')?.count ?? src.prApprovedCount ?? 0)

  const readyCount = approvedCount + qaCount
  const readyPct = totalCount > 0 ? Math.round((readyCount / totalCount) * 1000) / 10 : 0

  const approvedHoursMs = isWebSquadContext.value ? statusHoursMsMap.get('aprobado') || 0 : 0
  const qaHoursMs = isWebSquadContext.value
    ? (statusHoursMsMap.get('listo para qa') || 0) + (statusHoursMsMap.get('en qa') || 0)
    : 0
  const readyHoursMs = approvedHoursMs + qaHoursMs
  const readyHoursPct =
    totalSprintMs > 0 ? Math.round((readyHoursMs / totalSprintMs) * 1000) / 10 : 0

  return {
    totalCount,
    readyCount,
    readyPct,
    approvedCount,
    qaCount,
    prApprovedCount,
    qaAndPrCount: qaCount,
    inConstructionCount: Math.max(0, totalCount - readyCount),
    approvedHoursFormatted: isWebSquadContext.value ? formatHoursFromMs(approvedHoursMs) : '',
    qaHoursFormatted: isWebSquadContext.value ? formatHoursFromMs(qaHoursMs) : '',
    readyHoursFormatted: isWebSquadContext.value ? formatHoursFromMs(readyHoursMs) : '',
    readyHoursPct,
    statuses,
    allTasks,
    allHoursTasks,
    readyTasks,
    approvedTasks,
    qaTasks,
    prApprovedTasks,
    readyHoursTasks,
    approvedHoursTasks,
    qaHoursTasks,
    prApprovedHoursTasks,
    qaAndPrTasks: qaTasks
  }
})

const kpi03View = computed(() => {
  const src = activeCoreKpis.value?.kpi03 || {}
  const totalSprint = Number(src.totalTasksCount || 0)
  const totalWaiting = Number(src.totalInPostDevQueue || 0)
  const waitingPctOfSprint =
    totalSprint > 0 ? Math.round((totalWaiting / totalSprint) * 1000) / 10 : 0

  const mrCoverageStatus = src.mrCoverageStatus || 'SIN_DATOS_CSV'
  const isMrDataMissing = mrCoverageStatus === 'SIN_DATOS_CSV'
  const complexityDataMissing = src.complexityDataMissing !== false
  const totalSprintMs = totalSprintNetHoursMs.value

  // Horas retenidas por etapa post-desarrollo y por complejidad (incluye épicas con horas propias en App Web)
  const stageHoursMsMap = new Map([
    ['en revision', 0],
    ['pr aprobado', 0],
    ['listo para qa', 0]
  ])
  const compHoursMsMap = new Map([
    ['Alta', 0],
    ['Media', 0],
    ['Baja', 0],
    ['Sin estimar', 0]
  ])
  const stageCompHoursMsMap = new Map()

  if (isWebSquadContext.value) {
    for (const evalEntry of appWebHoursSummary.value.evaluatedTasks || []) {
      const ms = Math.max(0, Number(evalEntry.netMs || 0))
      const rawCanon = String(evalEntry.statusKey || '').toLowerCase().trim()
      const normStage = rawCanon === 'en qa' ? 'listo para qa' : rawCanon

      const r = evalEntry.row || {}
      const complexityRaw = String(
        r['Complejidad (drop down)'] ?? r['Complejidad'] ?? r.complexity ?? ''
      ).trim()
      let compLvl = 'Sin estimar'
      if (/alta|critica|crítica/i.test(complexityRaw)) compLvl = 'Alta'
      else if (/media/i.test(complexityRaw)) compLvl = 'Media'
      else if (/baja/i.test(complexityRaw)) compLvl = 'Baja'

      compHoursMsMap.set(compLvl, (compHoursMsMap.get(compLvl) || 0) + ms)

      if (stageHoursMsMap.has(normStage)) {
        stageHoursMsMap.set(normStage, (stageHoursMsMap.get(normStage) || 0) + ms)
        const scKey = `${normStage}__${compLvl}`
        stageCompHoursMsMap.set(scKey, (stageCompHoursMsMap.get(scKey) || 0) + ms)
      }
    }
  }

  const totalWaitingHoursMs =
    (stageHoursMsMap.get('en revision') || 0) +
    (stageHoursMsMap.get('pr aprobado') || 0) +
    (stageHoursMsMap.get('listo para qa') || 0)
  const waitingHoursPctOfSprint =
    totalSprintMs > 0 ? Math.round((totalWaitingHoursMs / totalSprintMs) * 1000) / 10 : 0

  const rawStages = Array.isArray(src.stageBreakdown) ? src.stageBreakdown : []
  const stages = rawStages.map((st) => {
    const count = Number(st.count || 0)
    const avgDays = Number(st.averageWaitDays || 0)
    const stageTasksRaw = Array.isArray(st.tasks) ? st.tasks : []
    const withoutApproverCount = isMrDataMissing
      ? 0
      : stageTasksRaw.filter((t) => !t.hasApprover).length

    const stageHoursMs = isWebSquadContext.value ? stageHoursMsMap.get(st.key) || 0 : 0
    const stageHoursMinutes = Math.round(stageHoursMs / 60_000)

    // Sub-distribución por complejidad dentro de la etapa cuando existe data real
    const byComplexity = {}
    for (const compLevel of ['Alta', 'Media', 'Baja', 'Sin estimar']) {
      const matching = stageTasksRaw.filter((t) => (t.complexity || 'Sin estimar') === compLevel)
      const measured = matching
        .map((t) => t.waitDays)
        .filter((d) => typeof d === 'number')
      const cellHoursMs = isWebSquadContext.value
        ? stageCompHoursMsMap.get(`${st.key}__${compLevel}`) || 0
        : 0
      byComplexity[compLevel] = {
        count: matching.length,
        avgDays:
          measured.length > 0
            ? Math.round((measured.reduce((a, b) => a + b, 0) / measured.length) * 10) / 10
            : 0,
        pctOfBottleneck:
          totalWaiting > 0 ? Math.round((matching.length / totalWaiting) * 1000) / 10 : 0,
        hoursMs: cellHoursMs,
        hoursMinutes: Math.round(cellHoursMs / 60_000),
        hoursFormatted: isWebSquadContext.value ? formatHoursFromMs(cellHoursMs) : ''
      }
    }

    return {
      key: st.key,
      label: st.label,
      shortLabel: SHORT_STATUS_LABELS[st.key] || st.label,
      count,
      avgDays,
      medianDays: st.medianWaitDays,
      pctOfSprint: totalSprint > 0 ? Math.round((count / totalSprint) * 1000) / 10 : 0,
      pctOfBottleneck:
        totalWaiting > 0 ? Math.round((count / totalWaiting) * 1000) / 10 : 0,
      hoursMs: stageHoursMs,
      hoursMinutes: stageHoursMinutes,
      hoursFormatted: isWebSquadContext.value ? formatHoursFromMs(stageHoursMs) : '',
      hoursPctOfSprint:
        totalSprintMs > 0 ? Math.round((stageHoursMs / totalSprintMs) * 1000) / 10 : 0,
      hoursPctOfBottleneck:
        totalWaitingHoursMs > 0
          ? Math.round((stageHoursMs / totalWaitingHoursMs) * 1000) / 10
          : 0,
      withoutApproverCount,
      byComplexity,
      tasks: adaptTaskCollection(stageTasksRaw)
    }
  })

  const rawComp = Array.isArray(src.complexityBreakdown) ? src.complexityBreakdown : []
  const complexities = rawComp
    .filter((c) => !(c.level === 'Sin estimar' && c.count === 0))
    .map((c) => {
      const levelTasksRaw = Array.isArray(c.tasks) ? c.tasks : []
      const waitingInLevel = levelTasksRaw.filter((t) =>
        ['en revision', 'pr aprobado', 'listo para qa'].includes(t.statusKey)
      ).length
      const cHoursMs = isWebSquadContext.value ? compHoursMsMap.get(c.level) || 0 : 0
      return {
        complexity: c.level,
        totalCount: Number(c.count || 0),
        waitingCount: waitingInLevel,
        pctOfSprint: Number(c.percentage || 0),
        avgWaitDays: Number(c.averageWaitDays || 0),
        hoursMs: cHoursMs,
        hoursMinutes: Math.round(cHoursMs / 60_000),
        hoursFormatted: isWebSquadContext.value ? formatHoursFromMs(cHoursMs) : '',
        hoursPctOfSprint:
          totalSprintMs > 0 ? Math.round((cHoursMs / totalSprintMs) * 1000) / 10 : 0,
        tasks: adaptTaskCollection(levelTasksRaw)
      }
    })

  const inReviewStage = stages.find((s) => s.key === 'en revision')
  const inReviewWithoutApproverCount = isMrDataMissing
    ? 0
    : Number(inReviewStage?.withoutApproverCount || 0)

  const compColAvail = props.columnAvailability?.['Complejidad (drop down)']
  const hasComplexityHeaderInRows =
    Array.isArray(props.rows) &&
    props.rows.some(
      (r) =>
        r &&
        typeof r === 'object' &&
        (Object.prototype.hasOwnProperty.call(r, 'Complejidad (drop down)') ||
          Object.prototype.hasOwnProperty.call(r, 'Complejidad') ||
          Object.prototype.hasOwnProperty.call(r, 'complexity'))
    )
  const isComplexityColumnMissing =
    compColAvail && typeof compColAvail.presentInHeader === 'boolean'
      ? !compColAvail.presentInHeader && !hasComplexityHeaderInRows
      : !hasComplexityHeaderInRows

  return {
    cutoffFormatted: formatShortCutoffDate(src.referenceCorteDateIso),
    totalTasksCount: totalSprint,
    totalWaitingCount: totalWaiting,
    waitingPctOfSprint,
    totalWaitingHoursMs,
    totalWaitingHoursMinutes: Math.round(totalWaitingHoursMs / 60_000),
    totalWaitingHoursFormatted: isWebSquadContext.value
      ? formatHoursFromMs(totalWaitingHoursMs)
      : '',
    waitingHoursPctOfSprint,
    compHoursMsMap,
    avgWaitDays: Number(src.averageWaitDays || 0),
    medianWaitDays: src.medianWaitDays,
    maxWaitDays: src.maxWaitDays,
    mrCoverageStatus,
    isMrDataMissing,
    mrCoveragePercent: src.mrCoveragePercent,
    deliverableMissingMrCount: Number(src.deliverableMissingMrCount || 0),
    inReviewWithoutApproverCount,
    complexityDataMissing,
    isComplexityColumnMissing,
    complexityCoveragePercent: src.complexityCoveragePercent,
    stages,
    complexities,
    waitingTasks: adaptTaskCollection(src.postDevTasks),
    allTasks: kpi02View.value.allTasks
  }
})

const kpi04View = computed(() => {
  const src = activeCoreKpis.value?.kpi04 || {}
  const stoppedTasks = adaptTaskCollection(src.stoppedTasks)
  const criticalTasks = adaptTaskCollection(src.criticalTasks)
  const seenIds = new Set()
  const combinedAlertTasks = []
  for (const item of [...stoppedTasks, ...criticalTasks]) {
    if (!seenIds.has(item.uid)) {
      seenIds.add(item.uid)
      combinedAlertTasks.push(item)
    }
  }

  const webSummary = isWebSquadContext.value ? appWebHoursSummary.value : null

  // Universo auditable 1:1 del Sprint para Horas Netas (incluye Épicas contenedoras con horas propias)
  const allHoursUniverseTasks = (() => {
    if (!webSummary || !Array.isArray(webSummary.evaluatedTasks)) return []
    const containerEpicsAdapted = adaptTaskCollection(activeCoreKpis.value?.kpi01?.containerEpics)
    const adaptedByNormId = new Map()
    for (const t of [...kpi02View.value.allTasks, ...containerEpicsAdapted]) {
      const nId = normalizeTaskId(t.taskId)
      if (nId && !adaptedByNormId.has(nId)) {
        adaptedByNormId.set(nId, t)
      }
    }

    const list = webSummary.evaluatedTasks.map((evalEntry, idx) => {
      const existing = !evalEntry.isAnonymous
        ? adaptedByNormId.get(evalEntry.rawTaskId) || null
        : null
      if (existing) {
        return {
          ...existing,
          uid: `wh-${evalEntry.rawTaskId || idx}`,
          statusKey: evalEntry.statusKey,
          statusLabel: evalEntry.statusLabel,
          progressPct: evalEntry.progressPercent,
          isApproved: evalEntry.isApproved,
          isReadyToDeliver: evalEntry.isQaOrApproved,
          isQaOrApproved: evalEntry.isQaOrApproved,
          isPrApproved: evalEntry.isPrApproved,
          netHoursMs: evalEntry.netMs,
          timeLoggedMinutes: evalEntry.netMinutes,
          timeLoggedFormatted: evalEntry.formattedNetHours
        }
      }

      const r = evalEntry.row || {}
      const agileType = classifyHumanizedTaskType(r)
      const typeLabel = agileType.label || 'Tarea Técnica'
      const typeKey = AGILE_TYPE_KEY_BY_LABEL[typeLabel] || 'technicalTask'
      const rawPrio = String(r['Priority'] ?? r.priority ?? 'Normal').trim() || 'Normal'
      const prioNorm = rawPrio.toLowerCase()
      const isCritPrio =
        prioNorm === 'urgent' ||
        prioNorm === 'urgente' ||
        prioNorm === 'high' ||
        prioNorm === 'alta' ||
        prioNorm === '1' ||
        prioNorm === '2'
      const complexityRaw = String(
        r['Complejidad (drop down)'] ?? r['Complejidad'] ?? r.complexity ?? ''
      ).trim()
      let cleanComp = 'Sin estimar'
      if (/alta|critica|crítica/i.test(complexityRaw)) cleanComp = 'Alta'
      else if (/media/i.test(complexityRaw)) cleanComp = 'Media'
      else if (/baja/i.test(complexityRaw)) cleanComp = 'Baja'

      const execs = Array.isArray(evalEntry.executors) ? evalEntry.executors : []
      const primaryAssignee = execs[0]?.name || 'Sin responsable'
      const isUnassigned = execs.length === 0 || Boolean(execs[0]?.isUnassigned)
      const rawParentId = String(r['Parent ID'] ?? r.parentId ?? r.parent_id ?? '')
        .replace(/^#+/, '')
        .trim()
      const rawParentName = String(r['Parent Name'] ?? r.parentName ?? '').trim()

      return {
        uid: `wh-${evalEntry.rawTaskId || idx}`,
        taskId: evalEntry.taskId || '—',
        taskName: evalEntry.taskName || 'Tarea sin título',
        typeKey,
        typeLabel,
        statusKey: evalEntry.statusKey || 'por hacer',
        statusLabel: evalEntry.statusLabel || 'Por Hacer',
        progressPct: Number(evalEntry.progressPercent || 0),
        isApproved: Boolean(evalEntry.isApproved),
        isReadyToDeliver: Boolean(evalEntry.isQaOrApproved),
        isQaOrApproved: Boolean(evalEntry.isQaOrApproved),
        isPrApproved: Boolean(evalEntry.isPrApproved),
        primaryAssignee,
        extraAssigneesCount: Math.max(0, execs.length - 1),
        allAssigneesLabel:
          execs.length > 0 ? execs.map((e) => e.name).join(', ') : 'Sin responsable',
        isUnassigned,
        complexity: cleanComp,
        priority: { label: rawPrio, isCritical: isCritPrio },
        parentName: rawParentName || null,
        parentUrl: rawParentId ? `https://app.clickup.com/t/${rawParentId}` : null,
        waitDays: null,
        hasMrApprover: false,
        mrApproverPrimary: 'Sin MR',
        mrApproverFull: 'Sin aprobador MR',
        buildDays: calculateConstructionDays(r),
        netHoursMs: evalEntry.netMs,
        timeLoggedMinutes: evalEntry.netMinutes,
        timeLoggedFormatted: evalEntry.formattedNetHours,
        isCrossSupport: false,
        bugOriginSummary: '',
        reportedByLabel: '',
        clickupUrl:
          evalEntry.taskId && evalEntry.taskId !== '—'
            ? `https://app.clickup.com/t/${encodeURIComponent(evalEntry.taskId)}`
            : '#'
      }
    })

    list.sort(
      (a, b) =>
        (b.netHoursMs || 0) - (a.netHoursMs || 0) ||
        (b.progressPct || 0) - (a.progressPct || 0) ||
        String(a.taskName || '').localeCompare(String(b.taskName || ''), 'es')
    )
    return list
  })()

  const netTasksWithHours = allHoursUniverseTasks.filter((t) => (t.netHoursMs || 0) > 0)
  const qaApprovedHoursTasks = allHoursUniverseTasks.filter((t) => t.isQaOrApproved)
  const prApprovedHoursTasks = allHoursUniverseTasks.filter(
    (t) => t.isPrApproved || t.statusKey === 'pr aprobado'
  )
  const hoursUniverseStopped = allHoursUniverseTasks.filter((t) =>
    ['bloqueado', 'pausado', 'rechazado'].includes(t.statusKey)
  )
  const hoursUniverseCritical = allHoursUniverseTasks.filter((t) => t.priority?.isCritical)
  const seenHoursAlertIds = new Set()
  const hoursUniverseAlerts = []
  for (const item of [...hoursUniverseStopped, ...hoursUniverseCritical]) {
    if (!seenHoursAlertIds.has(item.uid)) {
      seenHoursAlertIds.add(item.uid)
      hoursUniverseAlerts.push(item)
    }
  }

  return {
    isHoursEnabled: Boolean(isWebSquadContext.value),
    stoppedCount: Number(src.stoppedTasksCount || 0),
    stoppedPct: Number(src.stoppedPercent || 0),
    blockedCount: Number(src.blockedCount || 0),
    pausedCount: Number(src.pausedCount || 0),
    rejectedCount: Number(src.rejectedCount || 0),
    blockedOrRejectedCount: Number(src.blockedOrRejectedCount || 0),
    criticalPriorityCount: Number(src.criticalTasksCount || 0),
    uniqueTasksCount: webSummary ? webSummary.uniqueTasksCount : 0,
    uniqueTasksWithHoursCount: webSummary ? webSummary.uniqueTasksWithNetHoursCount : 0,
    totalHoursFormatted: webSummary ? webSummary.formattedNetHours : '0h 0m',
    totalNetHoursMs: webSummary ? webSummary.totalNetHoursMs : 0,
    carryOverFormatted: webSummary ? webSummary.formattedCarryOver : '0h 0m',
    totalCarryOverMs: webSummary ? webSummary.totalCarryOverMs : 0,
    carryOverTasksCount: webSummary ? webSummary.carryOverTasksCount : 0,
    avgHoursPerTaskFormatted: webSummary ? webSummary.formattedAvgNetHoursPerTask : '0h 0m',
    readyHoursPct: webSummary ? webSummary.readyNetHoursPct : 0,
    readyHoursFormatted: webSummary ? webSummary.formattedReadyNetHours : '0h 0m',
    readyHoursZeroPadded: webSummary ? webSummary.formattedReadyNetHoursZeroPadded : '0h 00m',
    prApprovedNetHoursMs: webSummary ? webSummary.prApprovedNetHoursMs : 0,
    prApprovedHoursFormatted: webSummary ? webSummary.formattedPrApprovedNetHours : '0h 0m',
    prApprovedHoursPct: webSummary ? webSummary.prApprovedNetHoursPct : 0,
    prApprovedTasksCount: webSummary ? webSummary.prApprovedTasksCount : 0,
    stoppedTasks,
    blockedOrRejectedTasks: adaptTaskCollection([
      ...(src.blockedTasks || []),
      ...(src.rejectedTasks || [])
    ]),
    pausedTasks: adaptTaskCollection(src.pausedTasks),
    criticalTasks,
    combinedAlertTasks,
    allHoursUniverseTasks,
    tasksWithHours: netTasksWithHours,
    qaApprovedHoursTasks,
    prApprovedHoursTasks,
    hoursUniverseStoppedCount: hoursUniverseStopped.length,
    hoursUniverseCriticalCount: hoursUniverseCritical.length,
    hoursUniverseAlerts
  }
})

const kpi05View = computed(() => {
  const src = activeCoreKpis.value?.kpi05 || {}
  const categories = Array.isArray(src.categories) ? src.categories : []
  const totalSprintMs = totalSprintNetHoursMs.value
  const hoursMsByTypeKey = new Map()

  if (isWebSquadContext.value) {
    for (const evalEntry of appWebHoursSummary.value.evaluatedTasks || []) {
      const agileType = classifyHumanizedTaskType(evalEntry.row || {})
      const tKey = AGILE_TYPE_KEY_BY_LABEL[agileType.label] || 'technicalTask'
      hoursMsByTypeKey.set(
        tKey,
        (hoursMsByTypeKey.get(tKey) || 0) + Math.max(0, Number(evalEntry.netMs || 0))
      )
    }
  }

  const pills = categories.map((cat) => {
    const hoursMs = isWebSquadContext.value ? hoursMsByTypeKey.get(cat.key) || 0 : 0
    return {
      key: cat.key,
      label: cat.label,
      borderHex: cat.colorHex || '#22D3EE',
      count: Number(cat.count || 0),
      pct: Number(cat.percentage || 0),
      hoursMs,
      hoursMinutes: Math.round(hoursMs / 60_000),
      hoursFormatted: isWebSquadContext.value ? formatHoursFromMs(hoursMs) : '',
      hoursPct:
        totalSprintMs > 0 ? Math.round((hoursMs / totalSprintMs) * 1000) / 10 : 0,
      tasks: adaptTaskCollection(cat.tasks)
    }
  })
  // Orden oficial solicitado: Épica primero, luego Historias, Tareas técnicas y Bugs
  const KPI05_ORDER = ['epicMilestone', 'userStory', 'technicalTask', 'bugError']
  pills.sort((a, b) => {
    const idxA = KPI05_ORDER.indexOf(a.key)
    const idxB = KPI05_ORDER.indexOf(b.key)
    return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB)
  })
  return {
    totalCount: Number(src.totalTasksCount || 0),
    containerEpicsCount: Number(src.containerEpicsWithSubtasksCount || 0),
    pills
  }
})

function buildDevSparkline(dev, prRevCount, inProgressCount) {
  const total = Math.max(1, Number(dev.totalTasks || 0))
  const progress = Number(dev.progressPct || 0)
  const approved = Number(dev.approvedCount || 0)
  const nameSeed = Array.from(String(dev.name || 'dev')).reduce(
    (acc, ch) => acc + ch.charCodeAt(0),
    0
  )

  const baseActivity = Math.max(
    0.18,
    Math.min(0.92, (progress + prRevCount * 8 + approved * 12) / (total * 28 + 30))
  )
  const slope = Math.min(0.52, approved * 0.14 + prRevCount * 0.08 + progress / 220)
  const waveAmp = 0.14 + (nameSeed % 5) * 0.025

  const rawPoints = [0, 1, 2, 3, 4, 5, 6].map((idx) => {
    const t = idx / 6
    const wave = Math.sin(idx * 1.45 + (nameSeed % 7)) * waveAmp
    const trend = baseActivity * 0.55 + t * slope + wave
    return Math.max(0.1, Math.min(0.95, trend))
  })

  const w = 72
  const h = 26
  const padY = 3
  const coords = rawPoints.map((val, idx) => ({
    x: Math.round((idx / (rawPoints.length - 1)) * (w - 4) + 2),
    y: Math.round(h - padY - val * (h - padY * 2))
  }))

  let d = `M ${coords[0].x} ${coords[0].y}`
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[i]
    const p1 = coords[i + 1]
    const cx = Math.round((p0.x + p1.x) / 2)
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`
  }

  const areaD = `${d} L ${coords[coords.length - 1].x} ${h} L ${coords[0].x} ${h} Z`
  const isHealthy = progress >= 30 || approved > 0 || prRevCount > 0 || inProgressCount > 2
  return {
    linePath: d,
    areaPath: areaD,
    strokeHex: isHealthy ? '#22D3EE' : '#F59E0B'
  }
}

const KPI08_CANONICAL_STAGE_DEFS = Object.freeze([
  { key: 'aprobado', label: 'Aprobado', progressPct: 100, fallbackColor: '#10B981' },
  { key: 'listo para qa', label: 'Listo para QA', progressPct: 90, fallbackColor: '#14B8A6' },
  { key: 'pr aprobado', label: 'PR Aprobado', progressPct: 70, fallbackColor: '#22C55E' },
  { key: 'en revision', label: 'En Revisión', progressPct: 50, fallbackColor: '#D97706' },
  { key: 'en progreso', label: 'En Progreso', progressPct: 25, fallbackColor: '#EAB308' },
  { key: 'por hacer', label: 'Por Hacer', progressPct: 0, fallbackColor: '#64748B' },
  { key: 'pausado', label: 'Pausado', progressPct: 0, fallbackColor: '#A855F7' },
  { key: 'bloqueado', label: 'Bloqueado', progressPct: 0, fallbackColor: '#EC4899' },
  { key: 'rechazado', label: 'Rechazado', progressPct: 0, fallbackColor: '#F97316' }
])

const KPI08_CANONICAL_STAGE_BY_KEY = new Map(
  KPI08_CANONICAL_STAGE_DEFS.map((def) => [def.key, def])
)

function summarizeStageBuckets(adaptedTasks, fallbackTotal = 0) {
  let approvedFromTasks = 0
  let qaCount = 0
  let prRevCount = 0
  let inProgressCount = 0
  let todoCount = 0
  let progressSum = 0
  const stateCounter = new Map()

  for (const t of adaptedTasks) {
    const sk = String(t.statusKey || '')
      .toLowerCase()
      .trim()
    const canonicalKey =
      sk === 'en qa' ? 'listo para qa' : KPI08_CANONICAL_STAGE_BY_KEY.has(sk) ? sk : 'por hacer'
    const def = KPI08_CANONICAL_STAGE_BY_KEY.get(canonicalKey)
    const taskPct = Number(t.progressPct ?? def.progressPct ?? 0)
    progressSum += taskPct

    const existing = stateCounter.get(canonicalKey) || {
      key: def.key,
      label: def.label,
      progressPct: def.progressPct,
      color: resolveStatusThemeColor(def.key, def.fallbackColor),
      count: 0,
      points: 0
    }
    existing.count += 1
    existing.points += taskPct
    stateCounter.set(canonicalKey, existing)

    if (sk === 'aprobado') {
      approvedFromTasks += 1
    } else if (['listo para qa', 'en qa'].includes(sk)) {
      qaCount += 1
    } else if (['pr aprobado', 'en revision'].includes(sk)) {
      prRevCount += 1
    } else if (['en progreso', 'pausado'].includes(sk)) {
      inProgressCount += 1
    } else {
      todoCount += 1
    }
  }

  const activeStates = KPI08_CANONICAL_STAGE_DEFS
    .map((def) => stateCounter.get(def.key))
    .filter((st) => st && st.count > 0)
    .map((st) => ({
      ...st,
      points: Math.round(st.points * 10) / 10
    }))

  const taskSum = Math.max(1, adaptedTasks.length || fallbackTotal)
  return {
    approvedFromTasks,
    qaCount,
    prRevCount,
    inProgressCount,
    todoCount,
    activeStates,
    totalPoints: Math.round(progressSum * 10) / 10,
    avgProgressPct:
      adaptedTasks.length > 0 ? Math.round((progressSum / adaptedTasks.length) * 10) / 10 : 0,
    segments: {
      approvedPct: Math.round((approvedFromTasks / taskSum) * 1000) / 10,
      qaPct: Math.round((qaCount / taskSum) * 1000) / 10,
      prRevPct: Math.round((prRevCount / taskSum) * 1000) / 10,
      inProgressPct: Math.round((inProgressCount / taskSum) * 1000) / 10,
      todoPct: Math.round((todoCount / taskSum) * 1000) / 10
    }
  }
}

const kpi06View = computed(() => {
  const src = activeCoreKpis.value?.kpi06 || {}
  const devs = Array.isArray(src.developers) ? src.developers : []
  const devHoursMap = isWebSquadContext.value ? appWebHoursSummary.value.byDeveloperMap : null

  const mappedDevs = devs.map((d) => {
    const adaptedTasks = adaptTaskCollection(d.tasks)
    const fallbackTotal = Number(d.totalAssignedCount ?? d.totalTasks ?? 0)
    const buckets = summarizeStageBuckets(adaptedTasks, fallbackTotal)
    const netDevEntry = devHoursMap
      ? devHoursMap.get(d.key) || devHoursMap.get(normalizePersonName(d.developer || d.name))
      : null
    const netHoursMs = isWebSquadContext.value ? Number(netDevEntry?.netHoursMs || 0) : 0
    const hoursSharePct = isWebSquadContext.value ? Number(netDevEntry?.sharePercent || 0) : 0

    const devObj = {
      key: d.key,
      isUnassignedCard: false,
      name: d.developer || d.name,
      initials: d.initials || 'DV',
      totalTasks: fallbackTotal,
      progressPct: Number(d.progressPercent || 0),
      totalPoints: buckets.totalPoints,
      activeStates: buckets.activeStates,
      approvedCount: Number(d.approvedCount ?? buckets.approvedFromTasks),
      qaCount: buckets.qaCount,
      prRevCount: buckets.prRevCount,
      inProgressCount: buckets.inProgressCount,
      todoCount: buckets.todoCount,
      segments: buckets.segments,
      inCourseCount: Number(d.inCourseCount || 0),
      avgBuildDays: d.averageBuildDays ?? null,
      formattedHours: isWebSquadContext.value
        ? formatHoursFromMs(netHoursMs)
        : d.formattedHours || '0h 0m',
      netHoursMs,
      hoursSharePct,
      tasks: adaptedTasks
    }
    devObj.sparkline = buildDevSparkline(devObj, buckets.prRevCount, buckets.inProgressCount)
    return devObj
  })

  const unassignedCount = Number(src.unassignedCount || 0)
  const unassignedPct = Number(src.unassignedPercentOfSprint || 0)
  const unassignedDevEntry = devHoursMap ? devHoursMap.get('__unassigned__') : null
  const unassignedNetMs = isWebSquadContext.value
    ? Number(unassignedDevEntry?.netHoursMs || 0)
    : 0
  const unassignedHoursSharePct = isWebSquadContext.value
    ? Number(unassignedDevEntry?.sharePercent || 0)
    : 0
  const unassignedFormattedHours = isWebSquadContext.value
    ? formatHoursFromMs(unassignedNetMs)
    : src.unassignedBlock?.formattedHours || src.unassignedFormattedHours || '0h 0m'
  const unassignedTasks = adaptTaskCollection(src.unassignedTasks)

  if (unassignedCount > 0) {
    const uBuckets = summarizeStageBuckets(unassignedTasks, unassignedCount)
    const uDaysList = unassignedTasks
      .map((t) => Number(t.buildDays))
      .filter((n) => Number.isFinite(n) && n >= 0)
    const uAvgDays =
      src.unassignedBlock?.averageBuildDays ??
      (uDaysList.length > 0
        ? Math.round((uDaysList.reduce((acc, n) => acc + n, 0) / uDaysList.length) * 10) / 10
        : null)

    const unassignedCard = {
      key: '__unassigned__',
      isUnassignedCard: true,
      name: 'Sin asignar',
      fullName: 'Sin asignar',
      subtitleTag: '(No afecta el promedio del equipo)',
      initials: '⚠️',
      totalTasks: unassignedCount,
      unassignedPct,
      progressPct:
        src.unassignedBlock?.progressPercent !== undefined
          ? Number(src.unassignedBlock.progressPercent)
          : uBuckets.avgProgressPct,
      totalPoints: uBuckets.totalPoints,
      activeStates: uBuckets.activeStates,
      approvedCount: uBuckets.approvedFromTasks,
      qaCount: uBuckets.qaCount,
      prRevCount: uBuckets.prRevCount,
      inProgressCount: uBuckets.inProgressCount,
      todoCount: uBuckets.todoCount,
      segments: uBuckets.segments,
      inCourseCount: uBuckets.qaCount + uBuckets.prRevCount + uBuckets.inProgressCount,
      avgBuildDays: uAvgDays,
      formattedHours: unassignedFormattedHours,
      netHoursMs: unassignedNetMs,
      hoursSharePct: unassignedHoursSharePct,
      tasks: unassignedTasks
    }
    unassignedCard.sparkline = buildDevSparkline(
      unassignedCard,
      uBuckets.prRevCount,
      uBuckets.inProgressCount
    )
    mappedDevs.push(unassignedCard)
  }

  return {
    isHoursEnabled: Boolean(src.isHoursEnabled),
    activeDevelopersCount: devs.length,
    developers: mappedDevs,
    unassignedCount,
    unassignedPct,
    unassignedFormattedHours,
    unassignedTasks
  }
})

function sortKpi08DevelopersByActiveUnit(list, mode, isHoursEnabled) {
  const effectiveMode = mode === 'hours' && !isHoursEnabled ? 'pct' : mode
  return [...list].sort((a, b) => {
    // Fila "Sin responsable" SIEMPRE fija al final
    if (Boolean(a.isUnassignedCard) !== Boolean(b.isUnassignedCard)) {
      return a.isUnassignedCard ? 1 : -1
    }

    if (effectiveMode === 'hours') {
      const diffMs = (Number(b.netHoursMs) || 0) - (Number(a.netHoursMs) || 0)
      if (diffMs !== 0) return diffMs
      const diffPct = (Number(b.progressPct) || 0) - (Number(a.progressPct) || 0)
      if (diffPct !== 0) return diffPct
      const diffTasks = (Number(b.totalTasks) || 0) - (Number(a.totalTasks) || 0)
      if (diffTasks !== 0) return diffTasks
    } else if (effectiveMode === 'pct') {
      const diffPct = (Number(b.progressPct) || 0) - (Number(a.progressPct) || 0)
      if (diffPct !== 0) return diffPct
      const diffTasks = (Number(b.totalTasks) || 0) - (Number(a.totalTasks) || 0)
      if (diffTasks !== 0) return diffTasks
    } else if (effectiveMode === 'count') {
      const diffTasks = (Number(b.totalTasks) || 0) - (Number(a.totalTasks) || 0)
      if (diffTasks !== 0) return diffTasks
      const diffPct = (Number(b.progressPct) || 0) - (Number(a.progressPct) || 0)
      if (diffPct !== 0) return diffPct
    } else if (effectiveMode === 'days') {
      const daysA =
        a.avgBuildDays !== null && a.avgBuildDays !== undefined ? Number(a.avgBuildDays) : 0
      const daysB =
        b.avgBuildDays !== null && b.avgBuildDays !== undefined ? Number(b.avgBuildDays) : 0
      const diffDays = daysB - daysA
      if (diffDays !== 0) return diffDays
      const diffTasks = (Number(b.totalTasks) || 0) - (Number(a.totalTasks) || 0)
      if (diffTasks !== 0) return diffTasks
      const diffPct = (Number(b.progressPct) || 0) - (Number(a.progressPct) || 0)
      if (diffPct !== 0) return diffPct
    }

    return String(a.name || '').localeCompare(String(b.name || ''), 'es')
  })
}

const orderedKpi08Developers = computed(() => {
  const list = kpi06View.value.developers || []
  const ranked = sortKpi08DevelopersByActiveUnit(
    list,
    unitModes.devColumn,
    isHoursModeActive.value
  )
  const order = customDevOrderKeys.value
  if (!order.length) return ranked

  const rankMap = new Map(order.map((k, idx) => [k, idx]))
  return [...ranked].sort((a, b) => {
    const hasA = rankMap.has(a.key)
    const hasB = rankMap.has(b.key)
    if (hasA && hasB) return rankMap.get(a.key) - rankMap.get(b.key)
    if (Boolean(a.isUnassignedCard) !== Boolean(b.isUnassignedCard)) {
      return a.isUnassignedCard ? 1 : -1
    }
    const ra = hasA ? rankMap.get(a.key) : Number.MAX_SAFE_INTEGER
    const rb = hasB ? rankMap.get(b.key) : Number.MAX_SAFE_INTEGER
    return ra - rb
  })
})

const kpi08SquadOperationalSummary = computed(() => {
  const devs = kpi06View.value.developers || []
  let approvedCount = 0
  let qaCount = 0
  let prRevCount = 0
  let inProgressCount = 0
  let todoCount = 0

  for (const d of devs) {
    approvedCount += Number(d.approvedCount || 0)
    qaCount += Number(d.qaCount || 0)
    prRevCount += Number(d.prRevCount || 0)
    inProgressCount += Number(d.inProgressCount || 0)
    todoCount += Number(d.todoCount || 0)
  }

  const bucketTotal = Math.max(
    1,
    approvedCount + qaCount + prRevCount + inProgressCount + todoCount
  )

  const allTasks = devs.flatMap((d) => d.tasks || [])
  const buildDaysList = allTasks
    .map((t) => t?.buildDays)
    .filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)

  let avgCycleDays = 0
  if (buildDaysList.length > 0) {
    avgCycleDays =
      Math.round((buildDaysList.reduce((acc, n) => acc + n, 0) / buildDaysList.length) * 10) / 10
  } else {
    const devAvgs = devs
      .filter(
        (d) =>
          !d.isUnassignedCard &&
          typeof d.avgBuildDays === 'number' &&
          Number.isFinite(d.avgBuildDays)
      )
      .map((d) => d.avgBuildDays)
    if (devAvgs.length > 0) {
      avgCycleDays =
        Math.round((devAvgs.reduce((acc, n) => acc + n, 0) / devAvgs.length) * 10) / 10
    }
  }

  return {
    weightedPct: Number(kpi01View.value.weightedPct || 0),
    approvedCount: Number(kpi02View.value.approvedCount || approvedCount),
    totalTasks: Number(totalDeliverableTasks.value || 0),
    activeCount: Number(kpi01View.value.activeCount || 0),
    totalHoursFormatted: kpi04View.value.totalHoursFormatted || '0h 00m',
    postDevCount: Number(kpi03View.value.totalWaitingCount || 0),
    postDevPct: Number(kpi03View.value.waitingPctOfSprint || 0),
    postDevHoursFormatted: kpi03View.value.totalWaitingHoursFormatted || '0h 00m',
    postDevHoursPct: Number(kpi03View.value.waitingHoursPctOfSprint || 0),
    avgCycleDays,
    avgWaitDays: Number(kpi03View.value.avgWaitDays || 0),
    buckets: {
      approvedCount,
      qaCount,
      prRevCount,
      inProgressCount,
      todoCount,
      approvedPct: Math.round((approvedCount / bucketTotal) * 1000) / 10,
      qaPct: Math.round((qaCount / bucketTotal) * 1000) / 10,
      prRevPct: Math.round((prRevCount / bucketTotal) * 1000) / 10,
      inProgressPct: Math.round((inProgressCount / bucketTotal) * 1000) / 10,
      todoPct: Math.round((todoCount / bucketTotal) * 1000) / 10
    }
  }
})

const kpi07View = computed(() => {
  const src = activeCoreKpis.value?.kpi07 || {}
  const totalBugs = Number(src.totalReportedBugs ?? src.totalBugs ?? 0)
  const devList = Array.isArray(src.byDeveloper) ? src.byDeveloper : []
  const repList = Array.isArray(src.byReporter) ? src.byReporter : []
  const modList = Array.isArray(src.byModule) ? src.byModule : []
  const bugsTasks = adaptTaskCollection(src.tasks)
  const totalSprintMs = totalSprintNetHoursMs.value
  const crossSupportTasks = adaptTaskCollection(src.crossSupportTasks)

  const resolvedTasks =
    bugsTasks.length > 0
      ? bugsTasks.filter(
          (t) =>
            t.statusKey === 'aprobado' ||
            t.statusKey === 'listo para qa' ||
            t.statusKey === 'en qa'
        )
      : adaptTaskCollection(src.resolvedTasks)
  const prApprovedBugTasks =
    bugsTasks.length > 0
      ? bugsTasks.filter((t) => t.statusKey === 'pr aprobado')
      : adaptTaskCollection(src.prApprovedTasks)
  const openTasks =
    bugsTasks.length > 0
      ? bugsTasks.filter(
          (t) =>
            t.statusKey !== 'aprobado' &&
            t.statusKey !== 'listo para qa' &&
            t.statusKey !== 'en qa'
        )
      : adaptTaskCollection(src.openTasks)

  const resolvedCount = bugsTasks.length > 0 ? resolvedTasks.length : Number(src.resolvedBugsCount || 0)
  const openCount = bugsTasks.length > 0 ? openTasks.length : Number(src.openBugsCount || 0)

  const sumOwnMs = (taskList = []) =>
    isWebSquadContext.value
      ? taskList.reduce((acc, t) => acc + resolveOwnTaskNetMs(t), 0)
      : 0

  const totalBugsHoursMs = sumOwnMs(bugsTasks)
  const resolvedHoursMs = sumOwnMs(resolvedTasks)
  const openHoursMs = sumOwnMs(openTasks)
  const crossSupportHoursMs = sumOwnMs(crossSupportTasks)

  return {
    totalBugs,
    resolvedCount,
    resolvedPct: totalBugs > 0 ? Math.round((resolvedCount / totalBugs) * 1000) / 10 : 0,
    openCount,
    openPct: totalBugs > 0 ? Math.round((openCount / totalBugs) * 1000) / 10 : 0,
    prApprovedBugsCount: prApprovedBugTasks.length,
    crossSupportCount: Number(src.crossSupportCount || 0),
    bugsWithParentCount: Number(src.bugsWithParentCount || 0),
    reporterDataAvailable: Boolean(src.reporterDataAvailable),
    totalBugsHoursMs,
    totalBugsHoursFormatted: isWebSquadContext.value ? formatHoursFromMs(totalBugsHoursMs) : '',
    bugsHoursPctOfSprint:
      totalSprintMs > 0 ? Math.round((totalBugsHoursMs / totalSprintMs) * 1000) / 10 : 0,
    resolvedHoursMs,
    resolvedHoursFormatted: isWebSquadContext.value ? formatHoursFromMs(resolvedHoursMs) : '',
    resolvedHoursPctOfSprint:
      totalSprintMs > 0 ? Math.round((resolvedHoursMs / totalSprintMs) * 1000) / 10 : 0,
    openHoursMs,
    openHoursFormatted: isWebSquadContext.value ? formatHoursFromMs(openHoursMs) : '',
    openHoursPctOfSprint:
      totalSprintMs > 0 ? Math.round((openHoursMs / totalSprintMs) * 1000) / 10 : 0,
    crossSupportHoursMs,
    crossSupportHoursFormatted: isWebSquadContext.value ? formatHoursFromMs(crossSupportHoursMs) : '',
    crossSupportHoursPctOfSprint:
      totalSprintMs > 0 ? Math.round((crossSupportHoursMs / totalSprintMs) * 1000) / 10 : 0,
    byDeveloper: devList.map((d) => {
      const adaptedDevBugs = adaptTaskCollection(d.tasks)
      const dTotal = adaptedDevBugs.length > 0 ? adaptedDevBugs.length : Number(d.totalBugs || 0)
      const dResTasks = adaptedDevBugs.filter(
        (t) =>
          t.statusKey === 'aprobado' ||
          t.statusKey === 'listo para qa' ||
          t.statusKey === 'en qa'
      )
      const dOpenTasks = adaptedDevBugs.filter(
        (t) =>
          t.statusKey !== 'aprobado' &&
          t.statusKey !== 'listo para qa' &&
          t.statusKey !== 'en qa'
      )
      const dRes = adaptedDevBugs.length > 0 ? dResTasks.length : Number(d.resolvedCount || 0)
      const dOpen = Math.max(0, dTotal - dRes)
      const devHoursMs = isWebSquadContext.value
        ? adaptedDevBugs.reduce((acc, t) => acc + resolveSharedTaskNetMs(t), 0)
        : 0
      const devResHoursMs = isWebSquadContext.value
        ? dResTasks.reduce((acc, t) => acc + resolveSharedTaskNetMs(t), 0)
        : 0
      const devOpenHoursMs = isWebSquadContext.value
        ? dOpenTasks.reduce((acc, t) => acc + resolveSharedTaskNetMs(t), 0)
        : 0
      const rawDevName = String(d.developer || d.name || '').trim()
      const isUnassignedDev =
        Boolean(d.isUnassigned) ||
        !rawDevName ||
        rawDevName === 'Sin responsable' ||
        rawDevName === 'Sin asignar' ||
        rawDevName === 'NAD'

      return {
        name: isUnassignedDev ? 'Sin asignar' : rawDevName,
        fullName: isUnassignedDev ? 'Sin asignar' : rawDevName,
        isUnassigned: isUnassignedDev,
        total: dTotal,
        resolved: dRes,
        open: dOpen,
        crossSupportCount: Number(d.crossSupportCount || 0),
        pctOfBugs: Number(d.shareOfBugsPercent || 0),
        resolvedPctOfBugs: totalBugs > 0 ? Math.round((dRes / totalBugs) * 1000) / 10 : 0,
        openPctOfBugs: totalBugs > 0 ? Math.round((dOpen / totalBugs) * 1000) / 10 : 0,
        hoursMs: devHoursMs,
        hoursMinutes: Math.round(devHoursMs / 60_000),
        hoursFormatted: isWebSquadContext.value ? formatHoursFromMs(devHoursMs) : '',
        hoursPctOfSprint:
          totalSprintMs > 0 ? Math.round((devHoursMs / totalSprintMs) * 1000) / 10 : 0,
        resolvedHoursMinutes: Math.round(devResHoursMs / 60_000),
        openHoursMinutes: Math.round(devOpenHoursMs / 60_000),
        tasks: adaptedDevBugs
      }
    }),
    byReporter: repList.map((r) => ({
      name: r.reporter || r.name,
      count: Number(r.count || 0),
      tasks: adaptTaskCollection(r.tasks)
    })),
    byModule: modList.map((m) => ({
      module: m.moduleName || m.module,
      count: Number(m.count || 0),
      pct: Number(m.percentage || 0),
      tasks: adaptTaskCollection(m.tasks)
    })),
    bugsTasks,
    resolvedTasks,
    prApprovedBugTasks,
    openTasks,
    crossSupportTasks
  }
})

// ============================================================================
// PROYECCIONES DE PRESENTACIÓN GERENCIAL (DERIVADAS DEL MOTOR SIN DUPLICAR)
// ============================================================================
const kpi01CompletedPct = computed(() => {
  const total = kpi01View.value.totalCount
  if (total <= 0) return 0
  return Math.round((kpi01View.value.completedCount / total) * 1000) / 10
})

const isWorkStateHoursMode = computed(() =>
  Boolean(isHoursModeActive.value && unitModes.workStateChart === 'hours')
)

const hasWorkStateActiveFilters = computed(
  () => hiddenWorkStatusKeys.value.length > 0 || Boolean(legendHighlights.workState)
)

const workStateActiveFilterLabel = computed(() => {
  const statuses = workStateRankingStatuses.value || []
  const focusedKey = legendHighlights.workState
  const hiddenCount = hiddenWorkStatusKeys.value.length

  if (focusedKey) {
    const matched = statuses.find((s) => s.key === focusedKey)
    const name = matched?.cleanLabel || CLEAN_AXIS_STATUS_LABELS[focusedKey] || focusedKey
    return `Mostrando: ${name}`
  }

  if (hiddenCount === 0) return ''

  const visible = statuses.filter((s) => !hiddenWorkStatusKeys.value.includes(s.key))
  if (visible.length === 0) return 'Mostrando: Ningún estado'
  if (visible.length === 1) {
    return `Mostrando: ${visible[0].cleanLabel}`
  }

  const visibleKeysSet = new Set(visible.map((s) => s.key))
  const matchedPhase = WORKSTATE_FUNNEL_PHASE_DEFS.find((def) => {
    const phaseKeys = statuses
      .filter((s) => def.keys.includes(s.key))
      .map((s) => s.key)
    return (
      phaseKeys.length > 0 &&
      phaseKeys.length === visible.length &&
      phaseKeys.every((k) => visibleKeysSet.has(k))
    )
  })
  if (matchedPhase) {
    return `Mostrando: ${matchedPhase.label}`
  }

  if (visible.length <= 2) {
    return `Mostrando: ${visible.map((s) => s.cleanLabel).join(', ')}`
  }

  const hiddenList = statuses.filter((s) => hiddenWorkStatusKeys.value.includes(s.key))
  if (hiddenList.length <= 2) {
    return `Mostrando: ${visible.length} estados (sin ${hiddenList.map((s) => s.cleanLabel).join(', ')})`
  }
  return `Mostrando: ${visible.length} de ${statuses.length} estados`
})

const workStatePeakStatus = computed(() => {
  const allStatuses = kpi02View.value.statuses || []
  const visibleStatuses = allStatuses.filter((st) => isWorkStatusVisible(st.key))
  const pool = visibleStatuses.length > 0 ? visibleStatuses : allStatuses
  if (isWorkStateHoursMode.value) {
    const withHours = pool.filter((st) => st.hoursMs > 0)
    if (withHours.length > 0) {
      return withHours.reduce((best, cur) => (cur.hoursMs > best.hoursMs ? cur : best), withHours[0])
    }
  }
  const list = pool.filter((st) => st.count > 0)
  if (list.length === 0) return null
  return list.reduce((best, cur) => (cur.count > best.count ? cur : best), list[0])
})

/**
 * Vista 1 (Por Defecto): Ranking de Estados ordenados estrictamente de Mayor a Menor
 * - En App Web (modo Horas): ordena y dimensiona barras 100% por tiempo neto invertido (hoursMs), desempate por tareas.
 * - En el resto de squads (o modo % / Cantidad): ordena y dimensiona barras por cantidad de tareas.
 */
const workStateRankingStatuses = computed(() => {
  const baseStatuses = orderedWorkflowStatuses.value.filter((st) => isWorkStatusVisible(st.key))
  const isHours = isWorkStateHoursMode.value

  const sorted = [...baseStatuses].sort((a, b) => {
    if (isHours) {
      const diffHours = Number(b.hoursMs || 0) - Number(a.hoursMs || 0)
      if (diffHours !== 0) return diffHours
      return Number(b.count || 0) - Number(a.count || 0)
    }
    const diffCount = Number(b.count || 0) - Number(a.count || 0)
    if (diffCount !== 0) return diffCount
    return Number(b.hoursMs || 0) - Number(a.hoursMs || 0)
  })

  const visibleTotalTasks = sorted.reduce((acc, st) => acc + Number(st.count || 0), 0)
  const visibleTotalHoursMs = sorted.reduce((acc, st) => acc + Number(st.hoursMs || 0), 0)
  const visibleActiveTotal = isHours ? visibleTotalHoursMs : visibleTotalTasks

  const rows = sorted.map((st) => {
    const cleanLabel = resolveCleanAxisStatusName(st)
    const color = resolveStatusThemeColor(st.key)
    const hoursMs = Number(st.hoursMs || 0)
    const count = Number(st.count || 0)
    const hoursPct =
      visibleTotalHoursMs > 0 ? Math.round((hoursMs / visibleTotalHoursMs) * 1000) / 10 : 0
    const tasksPct =
      visibleTotalTasks > 0 ? Math.round((count / visibleTotalTasks) * 1000) / 10 : 0

    return {
      ...st,
      cleanLabel,
      color,
      hoursPct,
      pct: tasksPct,
      barWidthPct: 0,
      isVisible: true,
      footerSharePct: 0,
      tasks: isHours ? st.hoursTasks || st.tasks : st.tasks
    }
  })

  if (rows.length > 0 && visibleTotalTasks > 0) {
    const sumTasksPct = Math.round(rows.reduce((acc, r) => acc + r.pct, 0) * 10) / 10
    const diffTasksPct = Math.round((100 - sumTasksPct) * 10) / 10
    if (diffTasksPct !== 0 && Math.abs(diffTasksPct) <= 0.5) {
      const targetRow = rows.find((r) => r.count > 0) || rows[0]
      targetRow.pct = Math.max(0, Math.round((targetRow.pct + diffTasksPct) * 10) / 10)
    }
  }

  if (rows.length > 0 && visibleTotalHoursMs > 0) {
    const sumHoursPct = Math.round(rows.reduce((acc, r) => acc + r.hoursPct, 0) * 10) / 10
    const diffHoursPct = Math.round((100 - sumHoursPct) * 10) / 10
    if (diffHoursPct !== 0 && Math.abs(diffHoursPct) <= 0.5) {
      const targetRow = rows.find((r) => r.hoursMs > 0) || rows[0]
      targetRow.hoursPct = Math.max(0, Math.round((targetRow.hoursPct + diffHoursPct) * 10) / 10)
    }
  }

  return rows.map((r) => {
    const activePct = isHours ? r.hoursPct : r.pct
    const hasVal = isHours ? r.hoursMs > 0 : r.count > 0
    return {
      ...r,
      barWidthPct: hasVal ? Math.min(100, Math.max(4, activePct)) : 0,
      footerSharePct: visibleActiveTotal > 0 && hasVal ? activePct : 0
    }
  })
})

/**
 * Vista 2 (Conmutable): Embudo — Pipeline Ejecutivo en 4 Macro-Fases
 * Calculado en Horas (Xh Ym · %) para App Web (modo Horas) y en Tareas (N · %) para los demás squads.
 */
const WORKSTATE_FUNNEL_PHASE_DEFS = Object.freeze([
  {
    id: 'delivery_close',
    label: 'Entrega / Cierre',
    scaleBadge: '90%–100%',
    color: '#10B981',
    keys: ['aprobado', 'listo para qa', 'en qa']
  },
  {
    id: 'retained_review',
    label: 'Retenido en Revisión',
    scaleBadge: '50%–70%',
    color: '#D97706',
    keys: ['pr aprobado', 'en revision']
  },
  {
    id: 'active_execution',
    label: 'Ejecución Activa',
    scaleBadge: '25%',
    color: '#EAB308',
    keys: ['en progreso']
  },
  {
    id: 'queue_friction',
    label: 'Cola y Fricción',
    scaleBadge: '0%',
    color: '#EC4899',
    keys: ['por hacer', 'pausado', 'bloqueado', 'rechazado']
  }
])

const workStateFunnelPhases = computed(() => {
  const allStatuses = kpi02View.value.statuses || []
  const isHours = isWorkStateHoursMode.value
  const totalHoursMs = totalSprintNetHoursMs.value
  const totalTasks = Number(kpi02View.value.totalCount || 0)

  return WORKSTATE_FUNNEL_PHASE_DEFS.map((def) => {
    const matched = allStatuses.filter(
      (st) =>
        def.keys.includes(st.key) &&
        !(st.key === 'rechazado' && Number(st.count || 0) === 0 && Number(st.hoursMs || 0) === 0)
    )
    const sortedChildren = [...matched].sort((a, b) => {
      if (isHours) {
        return (
          Number(b.hoursMs || 0) - Number(a.hoursMs || 0) ||
          Number(b.count || 0) - Number(a.count || 0)
        )
      }
      return (
        Number(b.count || 0) - Number(a.count || 0) ||
        Number(b.hoursMs || 0) - Number(a.hoursMs || 0)
      )
    })

    const hoursMs = sortedChildren.reduce((acc, st) => acc + Number(st.hoursMs || 0), 0)
    const count = sortedChildren.reduce((acc, st) => acc + Number(st.count || 0), 0)
    const hoursFormatted = formatHoursFromMs(hoursMs)
    const hoursPct = totalHoursMs > 0 ? Math.round((hoursMs / totalHoursMs) * 1000) / 10 : 0
    const pct = totalTasks > 0 ? Math.round((count / totalTasks) * 1000) / 10 : 0

    const barWidthPct = isHours
      ? hoursMs > 0
        ? Math.min(100, Math.max(5, hoursPct))
        : 0
      : count > 0
        ? Math.min(100, Math.max(5, pct))
        : 0

    const activeChildrenForSegments = sortedChildren.filter((c) =>
      isHours ? Number(c.hoursMs || 0) > 0 : Number(c.count || 0) > 0
    )
    const segments = activeChildrenForSegments.map((c) => {
      const cVal = isHours ? Number(c.hoursMs || 0) : Number(c.count || 0)
      const pVal = isHours ? hoursMs : count
      const sharePct = pVal > 0 ? Math.round((cVal / pVal) * 1000) / 10 : 100
      return {
        key: c.key,
        label: resolveCleanAxisStatusName(c),
        shortLabel: c.shortLabel || resolveCleanAxisStatusName(c),
        color: resolveStatusThemeColor(c.key),
        sharePct,
        hoursFormatted: c.hoursFormatted || formatHoursFromMs(c.hoursMs),
        count: Number(c.count || 0)
      }
    })

    const childrenForText =
      activeChildrenForSegments.length > 0 ? activeChildrenForSegments : sortedChildren
    const breakdownText = childrenForText
      .map((c) => {
        const shortName = c.shortLabel || resolveCleanAxisStatusName(c)
        if (isHours) {
          return `${c.hoursFormatted || formatHoursFromMs(c.hoursMs)} ${shortName}`
        }
        return `${Number(c.count || 0)} ${shortName}`
      })
      .join(' · ')

    const statusKeys = sortedChildren.map((c) => c.key)
    const isExcluded =
      statusKeys.length > 0 && statusKeys.every((k) => hiddenWorkStatusKeys.value.includes(k))
    const allSprintKeys = allStatuses.map((s) => s.key)
    const otherSprintKeys = allSprintKeys.filter((k) => !statusKeys.includes(k))
    const isPhaseIsolated =
      hiddenWorkStatusKeys.value.length > 0 &&
      statusKeys.length > 0 &&
      statusKeys.every((k) => !hiddenWorkStatusKeys.value.includes(k)) &&
      otherSprintKeys.length > 0 &&
      otherSprintKeys.every((k) => hiddenWorkStatusKeys.value.includes(k))
    const frictionHasAlerts =
      def.id === 'queue_friction' &&
      sortedChildren.some(
        (c) =>
          (c.key === 'pausado' || c.key === 'bloqueado' || c.key === 'rechazado') &&
          (isHours ? Number(c.hoursMs || 0) > 0 : Number(c.count || 0) > 0)
      )

    return {
      id: def.id,
      label: def.label,
      scaleBadge: def.scaleBadge,
      color: def.id === 'queue_friction' && !frictionHasAlerts ? '#64748b' : def.color,
      statusKeys,
      isExcluded,
      isPhaseIsolated,
      hoursMs,
      hoursFormatted,
      hoursPct,
      count,
      pct,
      barWidthPct,
      segments,
      breakdownText,
      tasks: sortedChildren.flatMap((c) => (isHours ? c.hoursTasks || c.tasks || [] : c.tasks || []))
    }
  })
})

const KPI05_PILL_STYLES = Object.freeze({
  userStory: {
    displayLabel: 'Historia de usuario',
    hint: 'Nuevas funcionalidades',
    icon: Bookmark,
    cardClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-cyan-400 hover:bg-[#1f2b42]',
    valueTextClass: 'text-cyan-300',
    iconClass: 'text-cyan-400'
  },
  epicMilestone: {
    displayLabel: 'Épica directa',
    hint: 'Objetivos macro evaluables',
    icon: Flag,
    cardClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-lime-400 hover:bg-[#1f2b42]',
    valueTextClass: 'text-lime-300',
    iconClass: 'text-lime-400'
  },
  technicalTask: {
    displayLabel: 'Tarea técnica',
    hint: 'Arquitectura y soporte',
    icon: Wrench,
    cardClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-sky-400 hover:bg-[#1f2b42]',
    valueTextClass: 'text-sky-300',
    iconClass: 'text-sky-400'
  },
  bugError: {
    displayLabel: 'Bug / Error',
    hint: 'Corrección de incidencias',
    icon: Bug,
    cardClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-rose-500 hover:bg-[#1f2b42]',
    valueTextClass: 'text-rose-400',
    iconClass: 'text-rose-400'
  }
})

function resolveKpi05PillUi(pillKey) {
  return KPI05_PILL_STYLES[pillKey] || KPI05_PILL_STYLES.technicalTask
}

const workBalanceComparison = computed(() => {
  const pills = kpi05View.value.pills || []
  const valuePills = pills.filter((p) =>
    ['userStory', 'epicMilestone', 'technicalTask'].includes(p.key)
  )
  const bugPill = pills.find((p) => p.key === 'bugError') || null

  const valueTasksCount = valuePills.reduce((sum, p) => sum + Number(p.count || 0), 0)
  const bugsCount = Number(bugPill?.count || 0)
  const total = valueTasksCount + bugsCount

  const valueTasksPct = total > 0 ? Math.round((valueTasksCount / total) * 1000) / 10 : 0
  const bugsPct = total > 0 ? Math.round((bugsCount / total) * 1000) / 10 : 0

  const valueHoursMs = isWebSquadContext.value
    ? valuePills.reduce((sum, p) => sum + Number(p.hoursMs || 0), 0)
    : 0
  const bugsHoursMs = isWebSquadContext.value ? Number(bugPill?.hoursMs || 0) : 0
  const totalHoursMs = valueHoursMs + bugsHoursMs
  const valueHoursPct =
    totalHoursMs > 0
      ? Math.round((valueHoursMs / totalHoursMs) * 1000) / 10
      : valueTasksPct
  const bugsHoursPct =
    totalHoursMs > 0
      ? Math.round((bugsHoursMs / totalHoursMs) * 1000) / 10
      : bugsPct

  let vsBadgeLabel = 'Sin entregables en corte'
  if (total > 0) {
    if (bugsCount === 0) {
      vsBadgeLabel = 'Salud Óptima: 0 Bugs (100% Valor)'
    } else if (valueTasksCount === 0) {
      vsBadgeLabel = 'Índice de Incidencias: 100% Bugs'
    } else {
      const ratio = Math.round((valueTasksCount / bugsCount) * 10) / 10
      vsBadgeLabel = `Ratio: ${fmtNum(ratio)} Tareas por cada Bug · Incidencias: ${fmtNum(bugsPct)}%`
    }
  }

  return {
    total,
    valueTasksCount,
    valueTasksPct,
    bugsCount,
    bugsPct,
    valueHoursMs,
    valueHoursFormatted: isWebSquadContext.value ? formatHoursFromMs(valueHoursMs) : '',
    valueHoursPct,
    bugsHoursMs,
    bugsHoursFormatted: isWebSquadContext.value ? formatHoursFromMs(bugsHoursMs) : '',
    bugsHoursPct,
    vsBadgeLabel,
    valueTasksItems: valuePills.flatMap((p) => p.tasks || []),
    bugTasksItems: bugPill?.tasks || []
  }
})

const kpi07BugsVsTotalPct = computed(() => {
  const total = totalDeliverableTasks.value
  if (total <= 0) return 0
  return Math.round((kpi07View.value.totalBugs / total) * 1000) / 10
})

const COMPLEXITY_CARD_STYLES = Object.freeze({
  Alta: {
    borderClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-orange-500 hover:bg-[#1f2b42]',
    barClass: 'bg-orange-500',
    dotClass: 'bg-orange-500',
    labelClass: 'text-white'
  },
  Media: {
    borderClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-yellow-400 hover:bg-[#1f2b42]',
    barClass: 'bg-yellow-400',
    dotClass: 'bg-yellow-400',
    labelClass: 'text-white'
  },
  Baja: {
    borderClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-emerald-400 hover:bg-[#1f2b42]',
    barClass: 'bg-emerald-400',
    dotClass: 'bg-emerald-400',
    labelClass: 'text-white'
  },
  'Sin estimar': {
    borderClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-slate-500 hover:bg-[#1f2b42]',
    barClass: 'bg-slate-500',
    dotClass: 'bg-slate-500',
    labelClass: 'text-slate-200'
  }
})

const kpi03ComplexityGridCards = computed(() => {
  const rawComp = Array.isArray(activeCoreKpis.value?.kpi03?.complexityBreakdown)
    ? activeCoreKpis.value.kpi03.complexityBreakdown
    : []
  const byLevel = new Map(rawComp.map((c) => [c.level, c]))
  const compHoursMap = kpi03View.value.compHoursMsMap || new Map()
  const totalSprintMs = totalSprintNetHoursMs.value
  const levels = ['Alta', 'Media', 'Baja', 'Sin estimar']

  const entries = levels.map((lvl) => {
    const src = byLevel.get(lvl) || {}
    const levelTasksRaw = Array.isArray(src.tasks) ? src.tasks : []
    const waitingCount = levelTasksRaw.filter((t) =>
      ['en revision', 'pr aprobado', 'listo para qa'].includes(t.statusKey)
    ).length
    const hoursMs = isWebSquadContext.value ? compHoursMap.get(lvl) || 0 : 0
    return {
      complexity: lvl,
      totalCount: Number(src.count || 0),
      waitingCount,
      pctOfSprint: Number(src.percentage || 0),
      avgWaitDays: Number(src.averageWaitDays || 0),
      hoursMs,
      hoursFormatted: isWebSquadContext.value ? formatHoursFromMs(hoursMs) : '',
      hoursPctOfSprint:
        totalSprintMs > 0 ? Math.round((hoursMs / totalSprintMs) * 1000) / 10 : 0,
      tasks: adaptTaskCollection(levelTasksRaw),
      style: COMPLEXITY_CARD_STYLES[lvl] || COMPLEXITY_CARD_STYLES['Sin estimar']
    }
  })

  const maxWait = Math.max(1, ...entries.map((e) => e.avgWaitDays || 0))
  const maxTotal = Math.max(1, ...entries.map((e) => e.totalCount || 0))
  const maxHoursMs = Math.max(1, ...entries.map((e) => e.hoursMs || 0))
  const mode = unitModes.bottleneckChart

  return entries.map((e) => ({
    ...e,
    barPct:
      mode === 'hours' && isHoursModeActive.value
        ? e.hoursMs > 0
          ? Math.min(100, Math.max(10, Math.round((e.hoursMs / maxHoursMs) * 100)))
          : 0
        : mode === 'days'
          ? e.avgWaitDays > 0
            ? Math.min(100, Math.max(10, Math.round((e.avgWaitDays / maxWait) * 100)))
            : 0
          : mode === 'pct'
            ? Math.min(100, Math.max(e.totalCount > 0 ? 10 : 0, Math.round(e.pctOfSprint)))
            : e.totalCount > 0
              ? Math.min(100, Math.max(10, Math.round((e.totalCount / maxTotal) * 100)))
              : 0
  }))
})

const DEV_AVATAR_TINTS = Object.freeze([
  'bg-cyan-950 text-cyan-400 border-cyan-700/60',
  'bg-teal-950 text-teal-400 border-teal-700/60',
  'bg-sky-950 text-sky-400 border-sky-700/60',
  'bg-emerald-950 text-emerald-400 border-emerald-700/60',
  'bg-amber-950 text-amber-400 border-amber-700/60',
  'bg-rose-950 text-rose-400 border-rose-700/60'
])

function getDevAvatarTintClass(idx) {
  return DEV_AVATAR_TINTS[idx % DEV_AVATAR_TINTS.length]
}

// ============================================================================
// BARRAS HORIZONTALES CON GLOW NEÓN Y SOMBREADO FILTRO PARA KPI 03
// ============================================================================
const kpi03HorizontalStages = computed(() => {
  const stages = kpi03View.value.stages || []
  const mode = unitModes.bottleneckChart
  const isHours = isHoursModeActive.value && mode === 'hours'
  const theme = activeTheme.value.colors
  const stagePalette = [theme.warning, theme.primary, theme.success]
  const maxDays = Math.max(1, ...stages.map((s) => Number(s.avgDays) || 0))
  const maxCount = Math.max(1, ...stages.map((s) => Number(s.count) || 0))
  const maxHoursMs = Math.max(1, ...stages.map((s) => Number(s.hoursMs) || 0))
  const highlight = legendHighlights.bottleneck

  return stages.map((st, idx) => {
    const baseColor = stagePalette[idx % stagePalette.length]
    const legendKey = `stage:${st.key}`
    const isDimmed = Boolean(
      String(highlight || '').startsWith('stage:') && highlight !== legendKey
    )
    const barPct = isHours
      ? st.hoursMs > 0
        ? Math.min(100, Math.max(8, Math.round((st.hoursMs / maxHoursMs) * 100)))
        : 0
      : mode === 'days'
        ? st.avgDays > 0
          ? Math.min(100, Math.max(8, Math.round((st.avgDays / maxDays) * 100)))
          : 0
        : mode === 'pct'
          ? Math.min(100, Math.max(st.count > 0 ? 8 : 0, Math.round(st.pctOfSprint)))
          : st.count > 0
            ? Math.min(100, Math.max(8, Math.round((st.count / maxCount) * 100)))
            : 0

    const primaryValue = isHours
      ? `${st.hoursFormatted} (${fmtNum(st.hoursPctOfSprint)}%)`
      : mode === 'days'
        ? `${fmtNum(st.avgDays)}d`
        : mode === 'pct'
          ? `${fmtNum(st.pctOfSprint)}%`
          : `${st.count} ${st.count === 1 ? 'tarea' : 'tareas'}`

    const secondaryValue = isHours
      ? `${fmtNum(st.avgDays)}d · ${st.count} ${st.count === 1 ? 'tarea' : 'tareas'}`
      : mode === 'days'
        ? `${st.count} ${st.count === 1 ? 'tarea' : 'tareas'} (${fmtNum(st.pctOfSprint)}%)`
        : `${fmtNum(st.avgDays)}d esp.`

    return {
      ...st,
      legendKey,
      color: baseColor,
      isDimmed,
      barPct,
      primaryValue,
      secondaryValue
    }
  })
})

const kpi03HorizontalComplexities = computed(() => {
  if (kpi03View.value.complexityDataMissing) return []
  const list = kpi03View.value.complexities || []
  const mode = unitModes.bottleneckChart
  const isHours = isHoursModeActive.value && mode === 'hours'
  const theme = activeTheme.value.colors
  const compColorMap = {
    Alta: '#F97316',
    Media: '#EAB308',
    Baja: '#10B981',
    'Sin estimar': '#64748B'
  }
  const maxDays = Math.max(1, ...list.map((c) => Number(c.avgWaitDays) || 0))
  const maxCount = Math.max(1, ...list.map((c) => Number(c.totalCount) || 0))
  const maxHoursMs = Math.max(1, ...list.map((c) => Number(c.hoursMs) || 0))
  const highlight = legendHighlights.bottleneck

  return list.map((item) => {
    const baseColor = compColorMap[item.complexity] || theme.primary
    const legendKey = `comp:${item.complexity}`
    const isDimmed = Boolean(
      String(highlight || '').startsWith('comp:') && highlight !== legendKey
    )
    const barPct = isHours
      ? item.hoursMs > 0
        ? Math.min(100, Math.max(8, Math.round((item.hoursMs / maxHoursMs) * 100)))
        : 0
      : mode === 'days'
        ? item.avgWaitDays > 0
          ? Math.min(100, Math.max(8, Math.round((item.avgWaitDays / maxDays) * 100)))
          : 0
        : mode === 'pct'
          ? Math.min(100, Math.max(item.totalCount > 0 ? 8 : 0, Math.round(item.pctOfSprint)))
          : item.totalCount > 0
            ? Math.min(100, Math.max(8, Math.round((item.totalCount / maxCount) * 100)))
            : 0

    const primaryValue = isHours
      ? `${item.hoursFormatted} (${fmtNum(item.hoursPctOfSprint)}%)`
      : mode === 'days'
        ? `${fmtNum(item.avgWaitDays)}d`
        : mode === 'pct'
          ? `${fmtNum(item.pctOfSprint)}%`
          : `${item.totalCount}`

    const secondaryValue = isHours
      ? `${fmtNum(item.avgWaitDays)}d · ${item.totalCount} tareas`
      : mode === 'days'
        ? `${item.totalCount} total · ${item.waitingCount} en cola`
        : `${fmtNum(item.avgWaitDays)}d esp.`

    return {
      ...item,
      legendKey,
      color: baseColor,
      isDimmed,
      barPct,
      primaryValue,
      secondaryValue
    }
  })
})

// ============================================================================
// 4. GRÁFICAS ESTILO VIDEO (NEON GLOW, CURVAS SUAVES Y SOMBREADO FILTRO 100%/25%)
// ============================================================================
/**
 * Leyenda interactiva inferior de KPI 02 (Estado del Trabajo).
 */
const workStateLegendItems = computed(() => {
  const visible = (kpi02View.value.statuses || []).filter((st) => isWorkStatusVisible(st.key))
  return visible.map((st) => ({
    id: st.key,
    label: st.shortLabel,
    fullLabel: st.label,
    count: st.count,
    color: resolveStatusThemeColor(st.key)
  }))
})

/**
 * Gráfica Principal (KPI 06): Estado del Trabajo con los 9 estados reales de ClickUp.
 * En App Web soporta modo `Horas` predeterminado (`Xh Ym` y `% de horas` sobre el total neto del Sprint).
 */
const CLEAN_AXIS_STATUS_LABELS = Object.freeze({
  aprobado: 'Aprobado',
  'listo para qa': 'Listo para QA',
  'en qa': 'En QA',
  'pr aprobado': 'PR Aprobado',
  'en revision': 'En Revisión',
  'en progreso': 'En Progreso',
  'por hacer': 'Por Hacer',
  pausado: 'Pausado',
  bloqueado: 'Bloqueado',
  rechazado: 'Rechazado'
})

function resolveCleanAxisStatusName(st) {
  if (!st) return ''
  const fromMap = CLEAN_AXIS_STATUS_LABELS[st.key]
  if (fromMap) return fromMap
  return String(st.label || '')
    .replace(/\s*\([^)]*\)\s*/g, '')
    .trim()
}

function polishBentoDonutOption(
  opt,
  { centerValue = '', centerLabel = '', richSlices = [], isHoursMode = false } = {}
) {
  if (!opt || typeof opt !== 'object') return opt
  const next = { ...opt }

  const valStr = String(centerValue || '')
  const valLen = valStr.length
  const valFontSize = valLen >= 9 ? 15.5 : valLen >= 7 ? 17.5 : valLen >= 5 ? 20 : 22
  next.title = {
    ...(next.title || {}),
    text: valStr,
    subtext: String(centerLabel || ''),
    left: 'center',
    top: 'center',
    itemGap: 3,
    textStyle: {
      ...(next.title?.textStyle || {}),
      color: '#FFFFFF',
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
        ? s.data.map((d, dIdx) =>
            d && typeof d === 'object'
              ? {
                  ...d,
                  selected: Boolean(richSlices[dIdx]?.focused),
                  itemStyle: {
                    ...(d.itemStyle || {}),
                    opacity: richSlices[dIdx]?.dimmed ? 0.28 : (d.itemStyle?.opacity ?? 1),
                    borderColor: 'transparent',
                    borderWidth: 0
                  },
                  emphasis: {
                    ...(d.emphasis || {}),
                    itemStyle: {
                      ...(d.emphasis?.itemStyle || {}),
                      borderColor: 'transparent',
                      borderWidth: 0
                    }
                  }
                }
              : d
          )
        : s.data

      return {
        ...s,
        data: sanitizedData,
        selectedMode: 'multiple',
        selectedOffset: 5,
        // Anillo limpio sin contorno negro (separación por padAngle) y etiquetas estrictamente fuera del aro
        radius: ['41%', '57%'],
        center: ['50%', '50%'],
        padAngle: 2,
        avoidLabelOverlap: true,
        minShowLabelAngle: 2,
        labelLayout: {
          hideOverlap: false
        },
        itemStyle: {
          ...(s.itemStyle || {}),
          borderColor: 'transparent',
          borderWidth: 0,
          borderRadius: 4
        },
        emphasis: {
          ...(s.emphasis || {}),
          scale: true,
          scaleSize: 4,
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
            opacity: 0.9
          }
        },
        label: {
      show: true,
      valueAnimation: false,
          position: 'outside',
          alignTo: 'none',
          bleedMargin: 6,
          distanceToLabelLine: 5,
          overflow: 'none',
          textBorderColor: 'transparent',
          textBorderWidth: 0,
          formatter: (params) => {
            const sliceMeta = richSlices[params.dataIndex]
            if (sliceMeta) {
              return sliceMeta.secondLine
                ? `{title|${sliceMeta.cleanTitle}}\n{meta|${sliceMeta.secondLine}}`
                : `{title|${sliceMeta.cleanTitle}}`
            }
            const cleanName = String(params.name || '')
              .replace(/\s*\([^)]*\)\s*/g, '')
              .trim()
            const pctStr =
              params.percent !== undefined ? `${Number(params.percent).toFixed(1).replace('.', ',')}%` : ''
            return pctStr ? `{title|${cleanName}}\n{meta|${pctStr}}` : `{title|${cleanName}}`
          },
          rich: {
            title: {
              fontSize: 11.5,
              fontWeight: 700,
              color: '#F1F5F9',
              lineHeight: 15,
              padding: [0, 0, 1, 0],
              textBorderColor: 'transparent',
              textBorderWidth: 0
            },
            meta: {
              fontSize: 10.5,
              fontWeight: 700,
              fontFamily:
                'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
              color: isHoursMode ? '#22D3EE' : '#CBD5E1',
              lineHeight: 14,
              textBorderColor: 'transparent',
              textBorderWidth: 0
            }
          }
        }
      }
    })
  }

  return next
}

function polishBentoCartesianOption(opt, { extraBottom = 28, itemsMeta = null } = {}) {
  if (!opt || typeof opt !== 'object') return opt
  const next = { ...opt }
  const baseGrid = next.grid && typeof next.grid === 'object' ? next.grid : {}
  const prevBottom = typeof baseGrid.bottom === 'number' ? baseGrid.bottom : 26
  next.grid = {
    ...baseGrid,
    bottom: Math.max(54, prevBottom + extraBottom),
    containLabel: true
  }

  const patchXAxis = (ax) => {
    if (!ax || typeof ax !== 'object') return ax
    return {
      ...ax,
      axisLabel: {
        ...(ax.axisLabel || {}),
        interval: 0,
        margin: 10,
        hideOverlap: false,
        overflow: 'none'
      }
    }
  }

  if (Array.isArray(next.xAxis)) {
    next.xAxis = next.xAxis.map(patchXAxis)
  } else if (next.xAxis) {
    next.xAxis = patchXAxis(next.xAxis)
  }

  const hasMetaFocus =
    Array.isArray(itemsMeta) && itemsMeta.some((it) => it && (it.dimmed || it.focused))

  if (Array.isArray(next.series)) {
    next.series = next.series.map((s) => {
      if (!s) return s
      const rawData = Array.isArray(s.data) ? s.data : []

      if (s.type === 'bar' && hasMetaFocus && next.series.length === 1) {
        return {
          ...s,
          data: rawData.map((d, dIdx) => {
            const meta = itemsMeta[dIdx]
            if (!meta) return d
            const baseObj = d && typeof d === 'object' ? { ...d } : { value: d }
            return {
              ...baseObj,
              itemStyle: {
                ...(baseObj.itemStyle || {}),
                opacity: meta.dimmed ? 0.24 : 1,
                ...(meta.focused
                  ? {
                      borderColor: 'rgba(248, 250, 252, 0.85)',
                      borderWidth: 1.5,
                      shadowBlur: 16,
                      shadowColor: meta.color || 'rgba(34, 211, 238, 0.55)'
                    }
                  : {})
              },
              ...(meta.focused
                ? {
                    label: {
                      ...(baseObj.label || {}),
                      show: true
                    }
                  }
                : {})
            }
          })
        }
      }

      if (s.type !== 'line') return s
      const isSinglePoint = rawData.length === 1
      const patchedData =
        hasMetaFocus && next.series.length === 1
          ? rawData.map((d, dIdx) => {
              const meta = itemsMeta[dIdx]
              if (!meta) return d
              const baseObj = d && typeof d === 'object' ? { ...d } : { value: d }
              return {
                ...baseObj,
                symbolSize: meta.focused ? 13 : meta.dimmed ? 5 : 7,
                itemStyle: {
                  ...(baseObj.itemStyle || {}),
                  ...(meta.focused
                    ? {
                        color: meta.color || baseObj.itemStyle?.color || '#22D3EE',
                        borderColor: '#FFFFFF',
                        borderWidth: 2.5,
                        shadowBlur: 14,
                        shadowColor: meta.color || '#22D3EE',
                        opacity: 1
                      }
                    : meta.dimmed
                      ? {
                          opacity: 0.22,
                          borderWidth: 1
                        }
                      : {
                          opacity: 1
                        })
                },
                ...(meta.focused
                  ? {
                      label: {
                        ...(baseObj.label || {}),
                        show: true
                      }
                    }
                  : {})
              }
            })
          : rawData

      return {
        ...s,
        data: patchedData,
        showSymbol: Boolean(s.showSymbol || isSinglePoint || hasMetaFocus),
        symbolSize: isSinglePoint ? 11 : (s.symbolSize ?? 7),
        emphasis: {
          ...(s.emphasis || {}),
          scale: 1.45
        },
        ...(isSinglePoint
          ? {
              label: {
                ...(s.label || {}),
                show: true,
                position: 'top'
              }
            }
          : {})
      }
    })
  }

  return next
}

const workStateChartConfig = computed(() => {
  const theme = activeTheme.value.colors
  const type = chartTypeByKpi.workState
  const isHours = isHoursModeActive.value && unitModes.workStateChart === 'hours'
  const isPct = unitModes.workStateChart === 'pct'
  const visibleStatuses = (kpi02View.value.statuses || []).filter((st) =>
    isWorkStatusVisible(st.key)
  )
  const totalSprint = kpi02View.value.totalCount
  const visibleSum = visibleStatuses.reduce((acc, st) => acc + st.count, 0)
  const visibleHoursMs = visibleStatuses.reduce((acc, st) => acc + (st.hoursMs || 0), 0)
  const useCountFallbackForZeroHours = isHours && visibleHoursMs <= 0 && visibleSum > 0
  const hoverKeysSet = new Set(
    hoveredWorkStatusKey.value
      ? [hoveredWorkStatusKey.value]
      : Array.isArray(hoveredWorkPhaseKeys.value) && hoveredWorkPhaseKeys.value.length > 0
        ? hoveredWorkPhaseKeys.value
        : legendHighlights.workState
          ? [legendHighlights.workState]
          : []
  )
  const hasHighlight = hoverKeysSet.size > 0

  const buildStatusDetail = (st) => {
    const lines = isHours
      ? [
          `${st.hoursFormatted} · ${fmtNum(st.hoursPct)}% de las horas del Sprint`,
          `${st.count} ${st.count === 1 ? 'tarea' : 'tareas'} en este estado`
        ]
      : [
          `${st.count} ${st.count === 1 ? 'tarea' : 'tareas'} · ${fmtNum(st.pct)}% del Sprint`,
          `${visibleSum} visibles de ${totalSprint} tareas`
        ]
    if (st.key === 'pr aprobado') {
      lines.push(`ⓘ ${PR_APPROVED_GOVERNANCE_NOTE}`)
    }
    return lines
  }

  const items = visibleStatuses.map((st) => ({
    key: st.key,
    name: resolveCleanAxisStatusName(st),
    fullName: st.key === 'pr aprobado' ? 'PR Aprobado (Pend. pasar a QA)' : st.label,
    color: resolveStatusThemeColor(st.key),
    dimmed: hasHighlight && !hoverKeysSet.has(st.key),
    focused: hasHighlight && hoverKeysSet.has(st.key),
    detail: buildStatusDetail(st)
  }))

  const values = visibleStatuses.map((st) =>
    useCountFallbackForZeroHours
      ? st.count
      : isHours
        ? st.hoursMinutes
        : isPct
          ? st.pct
          : st.count
  )
  const maxVal = Math.max(0, ...values)
  const yStep =
    isHours && !useCountFallbackForZeroHours
      ? maxVal > 2400
        ? 600
        : maxVal > 600
          ? 180
          : 60
      : isPct && !isHours
        ? maxVal > 40
          ? 20
          : maxVal > 15
            ? 10
            : 5
        : maxVal > 40
          ? 20
          : maxVal > 16
            ? 5
            : maxVal > 6
              ? 2
              : 1
  const rawYMax = Math.max(yStep * 2, Math.ceil((maxVal * 1.18) / yStep) * yStep)
  const yMax = isPct && !isHours && maxVal <= 100 && rawYMax > 100 ? 100 : rawYMax

  const activeDonutStatuses = isHours
    ? (() => {
        const withHours = visibleStatuses.filter((st) => st.hoursMinutes > 0)
        return withHours.length > 0 ? withHours : visibleStatuses.filter((st) => st.count > 0)
      })()
    : visibleStatuses.filter((st) => st.count > 0)

  const donutItems = activeDonutStatuses.map((st) => ({
    key: st.key,
    name: resolveCleanAxisStatusName(st),
    fullName: st.key === 'pr aprobado' ? 'PR Aprobado (Pend. pasar a QA)' : st.label,
    color: resolveStatusThemeColor(st.key),
    dimmed: hasHighlight && !hoverKeysSet.has(st.key),
    focused: hasHighlight && hoverKeysSet.has(st.key),
    detail: buildStatusDetail(st)
  }))

  const donutSliceValues = isHours
    ? activeDonutStatuses.some((st) => st.hoursMinutes > 0)
      ? activeDonutStatuses.map((st) => st.hoursMinutes)
      : activeDonutStatuses.map((st) => st.count)
    : activeDonutStatuses.map((st) => st.count)

  const visiblePctOfSprint =
    totalSprint > 0 ? Math.round((visibleSum / totalSprint) * 1000) / 10 : 0
  const isFilteredSubset = hiddenWorkStatusKeys.value.length > 0

  const centerCfg = isHours
    ? {
        value: formatHoursFromMs(visibleHoursMs),
        label: isFilteredSubset ? 'Horas filtradas' : 'Horas propias'
      }
    : isPct
      ? {
          value: isFilteredSubset ? `${fmtNum(visiblePctOfSprint)}%` : `${fmtNum(kpi02View.value.readyPct)}%`,
          label: isFilteredSubset ? `${visibleSum} de ${totalSprint} tareas` : `${totalSprint} tareas`
        }
      : {
          value: `${visibleSum}`,
          label: isFilteredSubset ? `de ${totalSprint} tareas` : 'Total tareas'
        }

  const baseOpt = buildEChartOption({
    mode: type,
    items: type === 'donut' ? donutItems : items,
    series: [
      {
        key: 'estado',
        name: useCountFallbackForZeroHours
          ? 'Tareas (0h registradas)'
          : isHours
            ? 'Horas propias'
            : isPct
              ? '% del Sprint'
              : 'Tareas',
        color: theme.primary,
        values:
          type === 'donut'
            ? activeDonutStatuses.map((st) =>
                useCountFallbackForZeroHours
                  ? st.count
                  : isHours
                    ? st.hoursMinutes
                    : isPct
                      ? st.pct
                      : st.count
              )
            : values
      }
    ],
    distributed: true,
    rotateLabels: type !== 'donut' && visibleStatuses.length > 4,
    donutValues: donutSliceValues,
    donutCenter: centerCfg,
    yMax,
    formatValue: (v, ctx) => {
      if (useCountFallbackForZeroHours) {
        return ctx?.label ? `0h 00m (${Math.round(Number(v) || 0)})` : `0h 00m · ${Math.round(Number(v) || 0)} tareas`
      }
      if (isHours) {
        if (visibleHoursMs <= 0) return '0h 00m'
        return formatHoursFromMs(Number(v || 0) * 60_000)
      }
      if (ctx?.label) return isPct ? `${fmtNum(v)}%` : `${Math.round(Number(v) || 0)}`
      if (ctx?.percent !== undefined) return `${Math.round(Number(v) || 0)} tareas`
      return isPct ? `${fmtNum(v)}%` : `${Math.round(Number(v) || 0)}`
    },
    formatAxis: (v) => {
      if (useCountFallbackForZeroHours) return `${Math.round(Number(v) || 0)}`
      if (isHours) return `${Math.round(Number(v || 0) / 60)}h`
      return isPct ? `${Math.round(v)}%` : `${Math.round(v)}`
    }
  })

  const attachWorkStateHoverSync = (opt) => {
    if (!opt || typeof opt !== 'object') return opt
    const origFormatter = opt.tooltip?.formatter
    return {
      ...opt,
      tooltip: {
        ...(opt.tooltip || {}),
        formatter: (params) => {
          const p = Array.isArray(params) ? params[0] : params
          const rawName = String(p?.name || p?.axisValueLabel || p?.axisValue || '')
            .replace(/\s*\([^)]*\)\s*/g, '')
            .trim()
            .toLowerCase()
          if (rawName) {
            const matched = (kpi02View.value.statuses || []).find(
              (s) =>
                resolveCleanAxisStatusName(s).toLowerCase() === rawName ||
                String(s.shortLabel || '').toLowerCase() === rawName ||
                String(s.label || '').toLowerCase() === rawName ||
                String(s.key || '').toLowerCase() === rawName
            )
            if (matched && chartHoveredStatusKey.value !== matched.key) {
              chartHoveredStatusKey.value = matched.key
            }
          }
          return typeof origFormatter === 'function' ? origFormatter(params) : undefined
        }
      }
    }
  }

  if (type === 'donut') {
    const totalDonutVal = donutSliceValues.reduce((acc, v) => acc + Number(v || 0), 0)
    const richSlices = activeDonutStatuses.map((st, idx) => {
      const pctVal =
        totalDonutVal > 0 ? ((donutSliceValues[idx] / totalDonutVal) * 100).toFixed(1) : '0.0'
      const pctComma = pctVal.replace('.', ',')
      return {
        cleanTitle: resolveCleanAxisStatusName(st),
        focused: Boolean(donutItems[idx]?.focused),
        dimmed: Boolean(donutItems[idx]?.dimmed),
        secondLine: isHours
          ? `${st.hoursFormatted} · ${pctComma}%`
          : `${st.count} · ${pctComma}%`
      }
    })
    return {
      hasData: activeDonutStatuses.length > 0 && donutSliceValues.some((v) => Number(v || 0) > 0),
      option: attachWorkStateHoverSync(
        polishBentoDonutOption(baseOpt, {
          centerValue: centerCfg.value,
          centerLabel: centerCfg.label,
          richSlices,
          isHoursMode: isHours
        })
      )
    }
  }

  return {
    hasData: (visibleSum > 0 || visibleHoursMs > 0) && visibleStatuses.length > 0,
    option: attachWorkStateHoverSync(
      polishBentoCartesianOption(baseOpt, { extraBottom: 28, itemsMeta: items })
    )
  }
})

/**
 * Leyenda interactiva inferior de KPI 03 (Espera y Dificultad) con candado cuando
 * `complexityDataMissing === true` (evita exponer series mudas de `'Sin estimar'`).
 */
const bottleneckLegendItems = computed(() => {
  const theme = activeTheme.value.colors
  const isHours = isHoursModeActive.value && unitModes.bottleneckChart === 'hours'
  const stages = kpi03View.value.stages || []
  const stageColors = [theme.warning, theme.primary, theme.success]
  const stageItems = stages.map((st, idx) => ({
    id: `stage:${st.key}`,
    label: st.label,
    shortName: st.shortLabel,
    color: stageColors[idx % stageColors.length]
  }))

  const hasWaitingStageData = stages.some((st) =>
    isHours ? st.hoursMinutes > 0 || st.count > 0 : st.count > 0
  )

  const compColorMap = {
    Alta: '#F97316',
    Media: '#EAB308',
    Baja: '#10B981',
    'Sin estimar': '#64748B'
  }
  const compItems = (kpi03View.value.complexities || []).map((c) => ({
    id: `comp:${c.complexity}`,
    label: c.complexity,
    fullLabel: `Complejidad ${c.complexity}`,
    color: compColorMap[c.complexity] || theme.primary
  }))

  if (kpi03View.value.complexityDataMissing) {
    return stageItems
  }

  if (!hasWaitingStageData) {
    return compItems
  }

  if (chartTypeByKpi.bottleneck === 'donut') {
    return stageItems
  }

  return compItems
})

/**
 * Gráfica Inferior Izquierda (KPI 03): Espera y Dificultad (ECharts).
 */
const bottleneckChartConfig = computed(() => {
  const theme = activeTheme.value.colors
  const type = chartTypeByKpi.bottleneck
  const mode = unitModes.bottleneckChart
  const isHours = isHoursModeActive.value && mode === 'hours'
  const stages = kpi03View.value.stages || []
  const complexityMissing = kpi03View.value.complexityDataMissing
  const activeHighlight = legendHighlights.bottleneck
  const stagePalette = [theme.warning, theme.primary, theme.success]
  const compColorMap = {
    Alta: '#F97316',
    Media: '#EAB308',
    Baja: '#10B981',
    'Sin estimar': '#64748B'
  }

  const stageHighlight = String(activeHighlight || '').startsWith('stage:')
  const compHighlight = String(activeHighlight || '').startsWith('comp:')
  const hasWaitingCount = stages.some((s) => s.count > 0)
  const hasWaitingHours = stages.some((s) => (s.hoursMinutes || 0) > 0)
  const useWaitingCountFallback = isHours && !hasWaitingHours && hasWaitingCount

  const fmtMode = (v) => {
    if (useWaitingCountFallback) return `${Math.round(Number(v) || 0)} tareas`
    if (isHours) return formatHoursFromMs(Number(v || 0) * 60_000)
    return mode === 'days'
      ? `${fmtNum(v)}d`
      : mode === 'pct'
        ? `${fmtNum(v)}%`
        : `${Math.round(Number(v) || 0)}`
  }

  const fmtAxisMode = (v) => {
    if (useWaitingCountFallback) return `${Math.round(Number(v) || 0)}`
    if (isHours) return `${Math.round(Number(v || 0) / 60)}h`
    return fmtMode(v)
  }

  const stageItems = stages.map((s, idx) => ({
    key: `stage:${s.key}`,
    name: s.shortLabel,
    fullName: s.label,
    color: stagePalette[idx % stagePalette.length],
    dimmed: stageHighlight && activeHighlight !== `stage:${s.key}`,
    focused: stageHighlight && activeHighlight === `stage:${s.key}`,
    detail: isHours
      ? [
          `Horas retenidas: ${s.hoursFormatted} (${fmtNum(s.hoursPctOfSprint)}% del Sprint)`,
          `${s.count} ${s.count === 1 ? 'tarea' : 'tareas'} · Espera media: ${fmtNum(s.avgDays)}d`,
          ...(!kpi03View.value.isMrDataMissing && s.withoutApproverCount > 0
            ? [`${s.withoutApproverCount} sin aprobador MR`]
            : [])
        ]
      : [
          `${s.count} ${s.count === 1 ? 'tarea' : 'tareas'} (${fmtNum(s.pctOfSprint)}% del Sprint)`,
          `Espera promedio: ${fmtNum(s.avgDays)}d`,
          ...(!kpi03View.value.isMrDataMissing && s.withoutApproverCount > 0
            ? [`${s.withoutApproverCount} sin aprobador MR`]
            : [])
        ]
  }))

  const stageValue = (s) =>
    useWaitingCountFallback
      ? s.count
      : isHours
        ? s.hoursMinutes
        : mode === 'days'
          ? s.avgDays
          : mode === 'pct'
            ? s.pctOfSprint
            : s.count

  const activeCompsFallback = !complexityMissing
    ? (kpi03View.value.complexities || []).filter((c) =>
        isHours ? c.hoursMinutes > 0 || c.totalCount > 0 : c.totalCount > 0
      )
    : []

  if (type === 'donut') {
    const stageSlices = stages
      .map((s, idx) => ({ s, item: stageItems[idx], val: stageValue(s) }))
      .filter((x) => x.val > 0 || x.s.count > 0)

    let items = stageSlices.map((x) => x.item)
    let donutValues = stageSlices.map((x) => (x.val > 0 ? x.val : x.s.count))
    let center = isHours
      ? {
          value: kpi03View.value.totalWaitingHoursFormatted || '0h 00m',
          label: 'Horas retenidas'
        }
      : {
          value: `${fmtNum(kpi03View.value.avgWaitDays)}d`,
          label: 'Espera media'
        }

    if (stageSlices.length === 0 && activeCompsFallback.length > 0) {
      const compHasHours = isHours && activeCompsFallback.some((c) => c.hoursMinutes > 0)
      items = activeCompsFallback.map((c) => ({
        key: `comp:${c.complexity}`,
        name: c.complexity,
        fullName: `Complejidad ${c.complexity}`,
        color: compColorMap[c.complexity] || theme.primary,
        dimmed: compHighlight && activeHighlight !== `comp:${c.complexity}`,
        focused: compHighlight && activeHighlight === `comp:${c.complexity}`,
        detail: isHours
          ? [
              `Horas invertidas: ${c.hoursFormatted} (${fmtNum(c.hoursPctOfSprint)}%)`,
              `${c.totalCount} tareas · Espera media: ${fmtNum(c.avgWaitDays)}d`
            ]
          : [
              `${c.totalCount} tareas (${fmtNum(c.pctOfSprint)}% del Sprint)`,
              `Espera promedio: ${fmtNum(c.avgWaitDays)}d`
            ]
      }))
      donutValues = activeCompsFallback.map((c) =>
        compHasHours ? c.hoursMinutes : mode === 'pct' ? c.pctOfSprint : c.totalCount
      )
      center = isHours
        ? { value: kpi04View.value.totalHoursFormatted || '0h 00m', label: 'Horas estimadas' }
        : { value: `${totalDeliverableTasks.value}`, label: 'Estimadas' }
    }

    const totalDonutVal = donutValues.reduce((acc, v) => acc + Number(v || 0), 0)
    const richSlices = items.map((it, idx) => {
      const pctVal =
        totalDonutVal > 0 ? ((donutValues[idx] / totalDonutVal) * 100).toFixed(1) : '0.0'
      const pctComma = pctVal.replace('.', ',')
      const cleanTitle = String(it.fullName || it.name || '')
        .replace(/\s*\([^)]*\)\s*/g, '')
        .trim()
      const valText =
        isHours && stageSlices.length === 0 && !activeCompsFallback.some((c) => c.hoursMinutes > 0)
          ? '0h 00m'
          : fmtMode(donutValues[idx])
      return {
        cleanTitle,
        focused: Boolean(it.focused),
        dimmed: Boolean(it.dimmed),
        secondLine: mode === 'days' && !isHours ? valText : `${valText} · ${pctComma}%`
      }
    })

    const baseDonutOpt = buildEChartOption({
      mode: 'donut',
      items,
      series: [{ key: 'tramos', name: 'Tramos', color: theme.primary, values: donutValues }],
      donutValues,
      donutCenter: center,
      donutShowPercent: mode !== 'days' || isHours,
      formatValue: (v) => fmtMode(v)
    })

    return {
      hasData: donutValues.some((v) => v > 0),
      option: polishBentoDonutOption(baseDonutOpt, {
        centerValue: center.value,
        centerLabel: center.label,
        richSlices,
        isHoursMode: isHours
      })
    }
  }

  // Barras | Área cuando no hay tareas en espera pero sí desglose por complejidad
  if (!hasWaitingCount && !hasWaitingHours && activeCompsFallback.length > 0) {
    const compHasHours = isHours && activeCompsFallback.some((c) => c.hoursMinutes > 0)
    const compItemsCartesian = activeCompsFallback.map((c) => ({
      key: `comp:${c.complexity}`,
      name: c.complexity,
      fullName: `Complejidad ${c.complexity}`,
      color: compColorMap[c.complexity] || theme.primary,
      dimmed: compHighlight && activeHighlight !== `comp:${c.complexity}`,
      focused: compHighlight && activeHighlight === `comp:${c.complexity}`,
      detail: isHours
        ? [
            `Horas invertidas: ${c.hoursFormatted} (${fmtNum(c.hoursPctOfSprint)}%)`,
            `${c.totalCount} tareas · Espera media: ${fmtNum(c.avgWaitDays)}d`
          ]
        : [
            `${c.totalCount} tareas (${fmtNum(c.pctOfSprint)}% del Sprint)`,
            `Espera promedio: ${fmtNum(c.avgWaitDays)}d`
          ]
    }))
    const compVals = activeCompsFallback.map((c) =>
      compHasHours
        ? c.hoursMinutes
        : mode === 'days' && !isHours
          ? c.avgWaitDays || c.totalCount
          : mode === 'pct' && !isHours
            ? c.pctOfSprint
            : c.totalCount
    )
    const compMax = Math.max(0, ...compVals)
    const fmtCompVal = (v) => {
      if (isHours) return compHasHours ? formatHoursFromMs(Number(v || 0) * 60_000) : `${Math.round(Number(v) || 0)} tareas`
      if (mode === 'pct') return `${fmtNum(v)}%`
      return `${Math.round(Number(v) || 0)}`
    }
    const baseFallbackOpt = buildEChartOption({
      mode: type,
      items: compItemsCartesian,
      series: [
        {
          key: 'complejidad',
          name: isHours ? (compHasHours ? 'Horas invertidas' : 'Tareas estimadas') : 'Tareas estimadas',
          color: theme.primary,
          values: compVals
        }
      ],
      distributed: true,
      yMax: compMax > 0 ? compMax + Math.max(1, Math.ceil(compMax * 0.32)) : 5,
      formatValue: fmtCompVal,
      formatAxis: (v) => (compHasHours ? `${Math.round(Number(v || 0) / 60)}h` : fmtCompVal(v))
    })
    return {
      hasData: compVals.some((v) => v > 0),
      option: polishBentoCartesianOption(baseFallbackOpt, {
        extraBottom: 24,
        itemsMeta: compItemsCartesian
      })
    }
  }

  // Barras | Área sin columna Complejidad en CSV
  if (complexityMissing) {
    const values = stages.map(stageValue)
    const maxVal = Math.max(0, ...values)
    const cleanStageItems = stageItems.map((it) => ({
      ...it,
      name: String(it.fullName || it.name || '').replace(/\s*\([^)]*\)\s*/g, '').trim()
    }))
    const baseMissingOpt = buildEChartOption({
      mode: type,
      items: cleanStageItems,
      series: [
        {
          key: 'espera',
          name: useWaitingCountFallback
            ? 'Tareas en espera (0h reg.)'
            : isHours
              ? 'Horas retenidas'
              : mode === 'days'
                ? 'Días de espera'
                : mode === 'pct'
                  ? '% del Sprint'
                  : 'Tareas en espera',
          color: theme.primary,
          values
        }
      ],
      distributed: true,
      yMax:
        maxVal > 0
          ? maxVal + Math.max(1, Math.ceil(maxVal * 0.32))
          : isHours && !useWaitingCountFallback
            ? 60
            : 5,
      formatValue: fmtMode,
      formatAxis: fmtAxisMode
    })
    return {
      hasData: hasWaitingCount || hasWaitingHours,
      option: polishBentoCartesianOption(baseMissingOpt, {
        extraBottom: 24,
        itemsMeta: cleanStageItems
      })
    }
  }

  const activeCompLevels = (kpi03View.value.complexities || []).map((c) => c.complexity)
  const series = activeCompLevels.map((comp) => ({
    key: `comp:${comp}`,
    name: comp,
    color: compColorMap[comp] || theme.primary,
    dimmed: compHighlight && activeHighlight !== `comp:${comp}`,
    values: stages.map((st) => {
      const cell = st.byComplexity?.[comp]
      if (!cell) return 0
      if (useWaitingCountFallback) return cell.count || 0
      if (isHours) return cell.hoursMinutes || 0
      if (mode === 'days') return cell.avgDays
      if (mode === 'pct') return cell.pctOfBottleneck
      return cell.count
    })
  }))
  const maxVal = Math.max(
    0,
    ...(series.some((s) => !s.dimmed) ? series.filter((s) => !s.dimmed) : series).flatMap(
      (s) => s.values
    )
  )

  const baseCompOpt = buildEChartOption({
    mode: type,
    items: stageItems.map((it) => ({
      ...it,
      name: String(it.fullName || it.name || '').replace(/\s*\([^)]*\)\s*/g, '').trim(),
      dimmed: false
    })),
    series,
    yMax:
      maxVal > 0
        ? maxVal + Math.max(1, Math.ceil(maxVal * 0.32))
        : isHours && !useWaitingCountFallback
          ? 60
          : 5,
    formatValue: fmtMode,
    formatAxis: fmtAxisMode
  })

  return {
    hasData: hasWaitingCount || hasWaitingHours,
    option: polishBentoCartesianOption(baseCompOpt, { extraBottom: 24 })
  }
})

/**
 * Leyenda interactiva inferior de KPI 07 (Errores y Quién los Resuelve).
 */
const bugsLegendItems = computed(() => {
  const theme = activeTheme.value.colors
  const devEntries = kpi07View.value.byDeveloper || []
  if (kpi07View.value.totalBugs === 0 || devEntries.length === 0) return []

  const shortDevName = (fullName) => {
    if (fullName === 'Sin responsable' || fullName === 'Sin asignar' || fullName === 'NAD') {
      return 'Sin asignar'
    }
    const parts = String(fullName).split(' ').filter(Boolean)
    if (parts.length <= 1) return fullName
    return `${parts[0]} ${parts[1][0]}.`
  }

  if (chartTypeByKpi.bugs === 'donut') {
    const palette = [
      theme.primary,
      theme.danger,
      theme.success,
      theme.warning,
      theme.secondary,
      theme.tertiary,
      '#14B8A6',
      '#94A3B8'
    ]
    return devEntries.map((d, idx) => ({
      id: `dev:${d.name}`,
      label: d.fullName || d.name,
      shortName: shortDevName(d.name),
      color: d.isUnassigned ? '#64748b' : palette[idx % palette.length]
    }))
  }

  return [
    { id: 'series:resolved', label: 'Resueltos / QA', color: theme.success },
    { id: 'series:open', label: 'Abiertos', color: theme.danger }
  ]
})

/**
 * Gráfica Inferior Derecha (KPI 07): Errores y Quién los Resuelve (ECharts).
 */
const bugsChartConfig = computed(() => {
  const theme = activeTheme.value.colors
  const type = chartTypeByKpi.bugs
  const isHours = isHoursModeActive.value && unitModes.bugsChart === 'hours'
  const isPct = unitModes.bugsChart === 'pct'
  const devEntries = kpi07View.value.byDeveloper || []
  const totalBugs = kpi07View.value.totalBugs
  const activeHighlight = legendHighlights.bugs
  const devHighlight = String(activeHighlight || '').startsWith('dev:')
  const seriesHighlight = String(activeHighlight || '').startsWith('series:')

  if (totalBugs === 0 || devEntries.length === 0) {
    return { hasData: false, option: {} }
  }

  const shortDevName = (fullName) => {
    if (fullName === 'Sin responsable' || fullName === 'Sin asignar' || fullName === 'NAD') {
      return 'Sin asignar'
    }
    const parts = String(fullName).split(' ').filter(Boolean)
    if (parts.length <= 1) return fullName
    return `${parts[0]} ${parts[1][0]}.`
  }

  const palette = [
    theme.primary,
    theme.danger,
    theme.success,
    theme.warning,
    theme.secondary,
    theme.tertiary,
    '#14B8A6',
    '#94A3B8'
  ]

  const hasAnyBugHours = isHours && devEntries.some((d) => d.hoursMinutes > 0)
  const useBugCountFallbackForZeroHours = isHours && !hasAnyBugHours

  const items = devEntries.map((d, idx) => ({
    key: `dev:${d.name}`,
    name: shortDevName(d.name),
    fullName: d.isUnassigned ? 'Sin asignar' : d.name,
    color: d.isUnassigned ? '#64748b' : palette[idx % palette.length],
    dimmed: devHighlight && activeHighlight !== `dev:${d.name}`,
    focused: devHighlight && activeHighlight === `dev:${d.name}`,
    detail: isHours
      ? [
          `Horas en bugs: ${d.hoursFormatted} (${fmtNum(d.hoursPctOfSprint)}% de horas del Sprint)`,
          `${d.isUnassigned ? 'Tareas sin asignar' : 'Tareas asignadas'}: ${d.total} (${d.resolved} resueltos · ${d.open} abiertos)`,
          ...(d.crossSupportCount > 0 ? [`Apoyo cruzado: ${d.crossSupportCount}`] : [])
        ]
      : [
          `${d.isUnassigned ? 'Tareas sin asignar' : 'Tareas asignadas'}: ${d.total} (${d.resolved} resueltos · ${d.open} abiertos)`,
          `${fmtNum(d.pctOfBugs)}% del total de errores`,
          ...(d.crossSupportCount > 0 ? [`Apoyo cruzado: ${d.crossSupportCount}`] : [])
        ]
  }))

  if (type === 'donut') {
    const donutValues = isHours
      ? hasAnyBugHours
        ? devEntries.map((d) => d.hoursMinutes)
        : devEntries.map((d) => d.total)
      : devEntries.map((d) => (isPct ? d.pctOfBugs : d.total))
    const bugsCenter = isHours
      ? {
          value: kpi07View.value.totalBugsHoursFormatted || '0h 00m',
          label: `${fmtNum(kpi07View.value.bugsHoursPctOfSprint)}% hrs sprint`
        }
      : {
          value: isPct ? `${fmtNum(kpi07View.value.resolvedPct)}%` : `${totalBugs}`,
          label: isPct ? 'Resueltos' : 'Total Bugs'
        }
    const totalBugDonut = donutValues.reduce((acc, v) => acc + Number(v || 0), 0)
    const richSlices = devEntries.map((d, idx) => {
      const pctVal =
        totalBugDonut > 0 ? ((donutValues[idx] / totalBugDonut) * 100).toFixed(1) : '0.0'
      const pctComma = pctVal.replace('.', ',')
      return {
        cleanTitle: shortDevName(d.name),
        focused: Boolean(items[idx]?.focused),
        dimmed: Boolean(items[idx]?.dimmed),
        secondLine: isHours
          ? `${hasAnyBugHours ? d.hoursFormatted : '0h 00m'} · ${pctComma}%`
          : `${d.total} · ${pctComma}%`
      }
    })
    const baseBugsDonut = buildEChartOption({
      mode: 'donut',
      items,
      series: [{ key: 'bugs', name: 'Bugs', color: theme.danger, values: donutValues }],
      donutValues,
      donutCenter: bugsCenter,
      formatValue: (v) => {
        if (isHours) {
          return hasAnyBugHours
            ? formatHoursFromMs(Number(v || 0) * 60_000)
            : `0h 00m (${Math.round(Number(v) || 0)} bugs)`
        }
        return isPct ? `${fmtNum(v)}%` : `${Math.round(Number(v) || 0)} bugs`
      }
    })
    return {
      hasData: true,
      option: polishBentoDonutOption(baseBugsDonut, {
        centerValue: bugsCenter.value,
        centerLabel: bugsCenter.label,
        richSlices,
        isHoursMode: isHours
      })
    }
  }

  const resolvedData = devEntries.map((d) =>
    useBugCountFallbackForZeroHours
      ? d.resolved
      : isHours
        ? d.resolvedHoursMinutes
        : isPct
          ? d.resolvedPctOfBugs
          : d.resolved
  )
  const openData = devEntries.map((d) =>
    useBugCountFallbackForZeroHours
      ? d.open
      : isHours
        ? d.openHoursMinutes
        : isPct
          ? d.openPctOfBugs
          : d.open
  )
  const stackedTotals = devEntries.map((d) =>
    useBugCountFallbackForZeroHours
      ? d.total
      : isHours
        ? d.hoursMinutes
        : isPct
          ? d.pctOfBugs
          : d.total
  )
  const maxVal = Math.max(0, ...resolvedData, ...openData, ...stackedTotals)
  const yMax =
    isHours && !useBugCountFallbackForZeroHours
      ? maxVal > 0
        ? maxVal + Math.max(15, Math.ceil(maxVal * 0.28))
        : 60
      : isPct && !isHours
        ? Math.min(115, Math.max(25, Math.ceil(maxVal * 1.28)))
        : maxVal > 0
          ? maxVal + Math.max(1, Math.ceil(maxVal * 0.28))
          : 4

  const option = buildEChartOption({
    mode: type,
    items: items.map((it) => ({ ...it, dimmed: false })),
    series: [
      {
        key: 'series:resolved',
        name: 'Resueltos / QA',
        color: theme.success,
        dimmed: seriesHighlight && activeHighlight !== 'series:resolved',
        values: resolvedData
      },
      {
        key: 'series:open',
        name: 'Abiertos',
        color: theme.danger,
        dimmed: seriesHighlight && activeHighlight !== 'series:open',
        values: openData
      }
    ],
    stacked: type === 'bar',
    yMax,
    formatValue: (v, ctx) => {
      if (useBugCountFallbackForZeroHours) {
        return ctx?.label
          ? `${Math.round(Number(v) || 0)}`
          : `0h 00m · ${Math.round(Number(v) || 0)} bugs`
      }
      return isHours
        ? formatHoursFromMs(Number(v || 0) * 60_000)
        : isPct
          ? `${Math.round(Number(v) || 0)}%`
          : `${Math.round(Number(v) || 0)}`
    },
    formatAxis: (v) =>
      useBugCountFallbackForZeroHours
        ? `${Math.round(Number(v) || 0)}`
        : isHours
          ? `${Math.round(Number(v || 0) / 60)}h`
          : isPct
            ? `${Math.round(v)}%`
            : `${Math.round(v)}`
  })

  if (type === 'bar' && Array.isArray(option.series)) {
    option.series = option.series.map((s, idx) => ({
      ...s,
      label: {
        ...(s.label || {}),
        backgroundColor: idx === 1 ? 'rgba(136, 19, 55, 0.85)' : 'rgba(6, 78, 59, 0.85)',
        borderColor: idx === 1 ? 'rgba(244, 63, 94, 0.7)' : 'rgba(52, 211, 153, 0.7)',
        borderWidth: 1,
        borderRadius: 5,
        padding: [2, 6],
        textBorderWidth: 0
      }
    }))
  }

  return {
    hasData: true,
    option: polishBentoCartesianOption(option, { extraBottom: 24 })
  }
})

// ============================================================================
// 5. MODAL EJECUTIVO AUDITABLE CON ETIQUETAS OFICIALES KPI 01 A KPI 07
// ============================================================================
// auditModal inicializado en bloque 0 superior (Anti-TDZ)

function resetAuditModalFilters() {
  auditModal.searchQuery = ''
  auditModal.selectedStatus = 'ALL'
  auditModal.selectedType = 'ALL'
  auditModal.activeSubFilterLabel = ''
  auditModal.filteredSubsetTasks = null
}

function handleAuditSelectChange() {
  // Si el usuario elige manualmente un estado o tipo en el <select> cuando había
  // un pre-filtro puntual activo, liberamos el subconjunto para filtrar sobre el
  // universo completo (baseTasks) sin quedarse trabado en un único estado.
  if (auditModal.filteredSubsetTasks !== null) {
    auditModal.filteredSubsetTasks = null
    auditModal.activeSubFilterLabel = ''
  }
}

function openKpiModal(kind, payload = {}) {
  if (isDraggingCard.value || Date.now() < suppressClickUntil) {
    return
  }
  resetAuditModalFilters()
  auditModal.webHoursPill = ''
  auditModal.isHoursAudit = kind === 'kpi04_hours'
  const theme = activeTheme.value.colors

  if (kind === 'kpi01') {
    auditModal.kpiKey = 'kpi01'
    auditModal.kpiTag = 'KPI 01 · Avance General Ponderado'
    auditModal.title = 'Avance General Ponderado del Sprint'
    auditModal.currentValueBadge = `${fmtNum(kpi01View.value.weightedPct)}% avance`
    auditModal.accentHex = theme.primary
    auditModal.explanation =
      'Calcula el avance ponderado oficial del universo entregable del Sprint: Aprobado (100%), Listo para QA (90%), PR Aprobado (70%), En Revisión (50%), En Progreso (25%) y demás estados (0%), sin duplicar peso en Épicas con subtareas presentes.'
    auditModal.subMetrics = [
      {
        label: 'Universo Entregable',
        value: `${fmtNum(kpi01View.value.weightedPct)}%`,
        hint: `${kpi01View.value.totalCount} entregables · σ ${fmtNum(kpi01View.value.stdDevPct)}%`,
        tasks: kpi01View.value.tasks
      },
      {
        label: 'Aprobadas (100%)',
        value: `${kpi01View.value.completedCount}`,
        hint: `${fmtNum(kpi01CompletedPct.value)}% del total`,
        tasks: kpi01View.value.tasks.filter((t) => t.isApproved)
      },
      {
        label: 'Activas (> 0%)',
        value: `${kpi01View.value.activeCount}`,
        hint: 'Con avance registrado',
        tasks: kpi01View.value.tasks.filter((t) => t.progressPct > 0)
      },
      {
        label: 'En Marcha (25% - 90%)',
        value: `${kpi01View.value.inFlightCount}`,
        hint: 'En desarrollo, PR o QA',
        tasks: kpi01View.value.tasks.filter((t) => t.progressPct > 0 && t.progressPct < 100)
      }
    ]
    auditModal.baseTasks = kpi01View.value.tasks
    if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      }
    }
  } else if (kind === 'kpi02') {
    const statusItem = payload.statusItem || null
    const phaseItem = payload.phaseItem || null
    auditModal.kpiKey = 'kpi02'
    auditModal.kpiTag = phaseItem
      ? 'KPI 06 · Embudo del Trabajo en el Flujo'
      : statusItem
        ? 'KPI 06 · Estado del Trabajo en el Flujo'
        : 'KPI 02 · Listo para Entregar'
    auditModal.title = phaseItem
      ? `Macro-Fase: ${phaseItem.label} (${phaseItem.scaleBadge})`
      : statusItem
        ? `Estado del Trabajo: ${statusItem.cleanLabel || statusItem.label}`
        : 'Listo para Entregar y Estado del Trabajo'
    auditModal.currentValueBadge = phaseItem
      ? isWorkStateHoursMode.value
        ? `${phaseItem.hoursFormatted} (${fmtNum(phaseItem.hoursPct)}% · ${phaseItem.count} tareas)`
        : `${phaseItem.count} tareas (${fmtNum(phaseItem.pct)}%)`
      : statusItem
        ? isWorkStateHoursMode.value
          ? `${statusItem.hoursFormatted} (${fmtNum(statusItem.hoursPct)}% · ${statusItem.count} tareas)`
          : `${statusItem.count} tareas (${fmtNum(statusItem.pct)}%)`
        : `${fmtNum(kpi02View.value.readyPct)}% (${kpi02View.value.readyCount} de ${kpi02View.value.totalCount})`
    auditModal.accentHex = phaseItem
      ? phaseItem.color || theme.primary
      : statusItem
        ? resolveStatusThemeColor(statusItem.key)
        : theme.success
    auditModal.explanation =
      `Desglosa el 100% del universo entregable en los estados reales de ClickUp sin duplicar co-asignaciones. QA / Aprobado contabiliza exclusivamente Listo para QA (90%), En QA y Aprobado (100%). ${PR_APPROVED_GOVERNANCE_NOTE}`
    const isHoursKpi02 = isWorkStateHoursMode.value
    auditModal.subMetrics = [
      {
        label: 'QA / Aprobado',
        value: `${kpi02View.value.readyCount} (${fmtNum(kpi02View.value.readyPct)}%)`,
        hint: 'Listo para QA + En QA + Aprobado',
        tooltip: 'Agrupa exclusivamente tareas en Listo para QA (90%), En QA y Aprobado (100%).',
        tasks: isHoursKpi02
          ? kpi02View.value.readyHoursTasks || kpi02View.value.readyTasks
          : kpi02View.value.readyTasks
      },
      {
        label: 'Aprobadas (100%)',
        value: `${kpi02View.value.approvedCount}`,
        hint: 'Certificadas al 100%',
        tooltip: 'Tareas finalizadas y certificadas en estado Aprobado (100%).',
        tasks: isHoursKpi02
          ? kpi02View.value.approvedHoursTasks || kpi02View.value.approvedTasks
          : kpi02View.value.approvedTasks
      },
      {
        label: 'Listo QA / En QA',
        value: `${kpi02View.value.qaCount}`,
        hint: '90% · En cola o validación QA',
        tooltip: 'Tareas recibidas formalmente por QA en Listo para QA o En QA.',
        tasks: isHoursKpi02
          ? kpi02View.value.qaHoursTasks || kpi02View.value.qaTasks
          : kpi02View.value.qaTasks
      },
      {
        label: 'PR Aprobado (pend. pasar a QA)',
        value: `${kpi02View.value.prApprovedCount}`,
        hint: '70% · Pend. traspaso formal a QA',
        tooltip: PR_APPROVED_GOVERNANCE_NOTE,
        isAmberWarning: kpi02View.value.prApprovedCount > 0,
        tasks: isHoursKpi02
          ? kpi02View.value.prApprovedHoursTasks || kpi02View.value.prApprovedTasks
          : kpi02View.value.prApprovedTasks
      }
    ]
    auditModal.baseTasks = isHoursKpi02
      ? kpi02View.value.allHoursTasks || kpi02View.value.allTasks
      : kpi02View.value.allTasks
    if (phaseItem) {
      auditModal.activeSubFilterLabel = `Fase: ${phaseItem.label}`
      auditModal.filteredSubsetTasks = phaseItem.tasks || []
    } else if (statusItem) {
      auditModal.activeSubFilterLabel = `Estado: ${statusItem.cleanLabel || statusItem.label}`
      auditModal.filteredSubsetTasks = isHoursKpi02
        ? statusItem.hoursTasks || statusItem.tasks
        : statusItem.tasks
    } else if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      }
    }
  } else if (kind === 'kpi03') {
    const stRev = kpi03View.value.stages[0]
    const stPr = kpi03View.value.stages[1]
    const stQa = kpi03View.value.stages[2]
    const isMrEmpty = kpi03View.value.isMrDataMissing
    const revWithoutMrTasks = (stRev?.tasks || []).filter((t) => !t.hasMrApprover)
    const allWithoutMrTasks = (kpi03View.value.allTasks || []).filter((t) => !t.hasMrApprover)
    const mrSubMetricTasks = isMrEmpty
      ? kpi03View.value.waitingTasks
      : kpi03View.value.inReviewWithoutApproverCount > 0
        ? revWithoutMrTasks
        : allWithoutMrTasks.length > 0
          ? allWithoutMrTasks
          : kpi03View.value.allTasks
    auditModal.kpiKey = 'kpi03'
    auditModal.kpiTag = 'KPI 03 · Tiempos de Espera y Dificultad'
    auditModal.title = 'Tiempos de Espera Post-Desarrollo, Aprobador MR y Complejidad'
    auditModal.currentValueBadge = `${fmtNum(kpi03View.value.avgWaitDays)}d espera media`
    auditModal.accentHex = theme.warning
    auditModal.explanation = `Mide los días reales de espera post-desarrollo hasta el corte (${kpi03View.value.cutoffFormatted}) en En Revisión, PR Aprobado y Listo para QA, aplicando candados explícitos cuando Aprobador MR o Complejidad vienen vacíos en el CSV.`
    auditModal.subMetrics = [
      {
        label: 'En Revisión',
        value: `${fmtNum(stRev?.avgDays || 0)}d`,
        hint: `${stRev?.count || 0} tareas en revisión`,
        tasks: stRev?.tasks || []
      },
      {
        label: 'PR Aprobado',
        value: `${fmtNum(stPr?.avgDays || 0)}d`,
        hint: `${stPr?.count || 0} tareas pend. pasar a QA`,
        tooltip: PR_APPROVED_GOVERNANCE_NOTE,
        tasks: stPr?.tasks || []
      },
      {
        label: 'Listo para QA',
        value: `${fmtNum(stQa?.avgDays || 0)}d`,
        hint: `${stQa?.count || 0} tareas en cola QA`,
        tasks: stQa?.tasks || []
      },
      {
        label: 'Aprobador MR',
        isNad: !isMrEmpty && kpi03View.value.inReviewWithoutApproverCount > 0,
        value: isMrEmpty
          ? 'SIN_DATOS_CSV'
          : kpi03View.value.inReviewWithoutApproverCount > 0
            ? `${kpi03View.value.inReviewWithoutApproverCount} NAD`
            : `${fmtNum(kpi03View.value.mrCoveragePercent)}%`,
        hint: isMrEmpty
          ? 'Columna Aprobador MR vacía en CSV'
          : kpi03View.value.inReviewWithoutApproverCount > 0
            ? 'En Revisión · NAD: No asignado por el Dev'
            : `Cobertura MR sobre entregables`,
        tasks: mrSubMetricTasks
      }
    ]
    auditModal.baseTasks = kpi03View.value.allTasks
    if (payload.stageItem) {
      auditModal.activeSubFilterLabel = payload.stageItem.label
      auditModal.filteredSubsetTasks = Array.isArray(payload.stageItem.tasks)
        ? payload.stageItem.tasks
        : []
    } else if (payload.complexityItem) {
      auditModal.activeSubFilterLabel = `Complejidad: ${payload.complexityItem.complexity}`
      auditModal.filteredSubsetTasks = payload.complexityItem.tasks
    } else if (payload.subFilterLabel === 'En cola') {
      auditModal.activeSubFilterLabel = 'En cola (Rev / PR / QA)'
      auditModal.filteredSubsetTasks = kpi03View.value.waitingTasks
    } else if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      }
    } else if (kpi03View.value.waitingTasks.length > 0) {
      auditModal.activeSubFilterLabel = 'En cola (Rev / PR / QA)'
      auditModal.filteredSubsetTasks = kpi03View.value.waitingTasks
    }
  } else if (kind === 'kpi04_hours') {
    const hasPrApprovedHoursOrTasks =
      kpi04View.value.prApprovedNetHoursMs > 0 || kpi04View.value.prApprovedTasksCount > 0
    const prApprovedAlertObj = hasPrApprovedHoursOrTasks
      ? {
          label: 'PR Aprobado (pend. pasar a QA)',
          text:
            kpi04View.value.prApprovedNetHoursMs > 0
              ? `⚠ ${kpi04View.value.prApprovedHoursFormatted} en PR Aprobado (pend. pasar a QA)`
              : `⚠ ${kpi04View.value.prApprovedTasksCount} ${kpi04View.value.prApprovedTasksCount === 1 ? 'tarea' : 'tareas'} en PR Aprobado (pend. pasar a QA)`,
          chipText: `⚠ PR Aprobado · Pend. pasar a QA (${fmtPct1(kpi04View.value.prApprovedHoursPct)}% · ${kpi04View.value.prApprovedHoursFormatted})`,
          tasks: kpi04View.value.prApprovedHoursTasks
        }
      : null

    auditModal.kpiKey = 'kpi04'
    auditModal.baseTasks = kpi04View.value.allHoursUniverseTasks
    auditModal.kpiTag = 'App Web · Horas Reales Invertidas (Time Logged)'
    auditModal.title = 'Horas Netas del Sprint y Carry-Over (Sin Doble Conteo)'
    auditModal.currentValueBadge = kpi04View.value.totalHoursFormatted
    auditModal.webHoursPill = `Netas: ${kpi04View.value.totalHoursFormatted || '0h 0m'} · Carry-Over: ${kpi04View.value.carryOverFormatted || '0h 0m'}`
    auditModal.accentHex = theme.primary
    auditModal.explanation =
      `Calcula las horas propias netas registradas en Time Logged (sin Time Logged Rolled Up) sobre las ${kpi04View.value.uniqueTasksCount} tareas/épicas únicas del Sprint, descontando Carry-Over y separando QA / Aprobado de PR Aprobado. ${PR_APPROVED_GOVERNANCE_NOTE}`
    auditModal.subMetrics = [
      {
        label: 'Con Horas Registradas',
        value: kpi04View.value.totalHoursFormatted,
        hint: `${kpi04View.value.tasksWithHours.length} ítems con horas activas`,
        tooltip:
          'Suma de Time Logged propio por Task ID único (sin Time Logged Rolled Up y descontando Carry-Over de Sprints previos).',
        tasks: kpi04View.value.tasksWithHours
      },
      {
        label: 'Promedio por Tarea',
        value: kpi04View.value.avgHoursPerTaskFormatted,
        hint: `Sobre ${kpi04View.value.uniqueTasksCount} tareas únicas`,
        tooltip:
          'Horas netas totales divididas entre las tareas únicas del Sprint (incluyendo Épicas con horas propias).',
        tasks: kpi04View.value.allHoursUniverseTasks
      },
      {
        label: 'Horas en QA / Aprobado',
        value: `${fmtPct1(kpi04View.value.readyHoursPct)}%`,
        hint: kpi04View.value.readyHoursZeroPadded,
        tooltip:
          'Horas en Listo para QA, En QA o Aprobado. PR Aprobado es rama mergeada pendiente de traspaso formal a Listo para QA y se reporta aparte.',
        amberAlert: prApprovedAlertObj,
        tasks: kpi04View.value.qaApprovedHoursTasks
      },
      {
        label: 'Frenos / Urgencias',
        value: `${kpi04View.value.hoursUniverseStoppedCount} det. · ${kpi04View.value.hoursUniverseCriticalCount} urg.`,
        hint: 'Bloqueadas, pausadas o urgentes',
        tooltip:
          'Tareas en estado Bloqueado, Pausado, Rechazado o con prioridad Urgente / Alta.',
        tasks: kpi04View.value.hoursUniverseAlerts
      }
    ]
    if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      } else {
        const foundAlert = auditModal.subMetrics
          .map((s) => s.amberAlert)
          .find((a) => a && a.label === payload.subFilterLabel)
        if (foundAlert) {
          auditModal.activeSubFilterLabel = foundAlert.label
          auditModal.filteredSubsetTasks = foundAlert.tasks
          const prStatusTask = (auditModal.baseTasks || []).find(
            (t) =>
              String(t.statusKey || '').toLowerCase().trim() === 'pr aprobado' ||
              String(t.statusLabel || '').toLowerCase().trim() === 'pr aprobado'
          )
          if (prStatusTask?.statusLabel) {
            auditModal.selectedStatus = prStatusTask.statusLabel
          }
        }
      }
    }
  } else if (kind === 'kpi04') {
    auditModal.kpiKey = 'kpi04'
    auditModal.baseTasks = kpi02View.value.allTasks
    auditModal.kpiTag = 'KPI 04 · Frenos y Urgencias'
    auditModal.title = 'Tareas Detenidas y Prioridades Críticas'
    auditModal.currentValueBadge = `${fmtNum(kpi04View.value.stoppedPct)}% detenidas`
    auditModal.accentHex = '#EC4899'
    auditModal.explanation =
      'Identifica las tareas frenadas en Bloqueado, Pausado o Rechazado, además de las marcadas con prioridad Urgent o High en ClickUp.'
    auditModal.subMetrics = [
      {
        label: 'Total Detenidas',
        value: `${kpi04View.value.stoppedCount} (${fmtNum(kpi04View.value.stoppedPct)}%)`,
        hint: 'Bloqueado + Pausado + Rechazado',
        tasks: kpi04View.value.stoppedTasks
      },
      {
        label: 'Bloq. / Rechazadas',
        value: `${kpi04View.value.blockedOrRejectedCount}`,
        hint: 'Impedimento o devolución QA',
        tasks: kpi04View.value.blockedOrRejectedTasks
      },
      {
        label: 'En Pausa',
        value: `${kpi04View.value.pausedCount}`,
        hint: 'Trabajo en espera',
        tasks: kpi04View.value.pausedTasks
      },
      {
        label: 'Prioridad Crítica',
        value: `${kpi04View.value.criticalPriorityCount}`,
        hint: 'Urgent + High en ClickUp',
        tasks: kpi04View.value.criticalTasks
      }
    ]
    if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      }
    } else if (kpi04View.value.combinedAlertTasks.length > 0) {
      auditModal.activeSubFilterLabel = 'Frenos y Críticas'
      auditModal.filteredSubsetTasks = kpi04View.value.combinedAlertTasks
    }
  } else if (kind === 'kpi05') {
    const selectedPill = payload.pill || null
    const customSubset = payload.customSubset || null
    auditModal.kpiKey = 'kpi05'
    auditModal.kpiTag = 'KPI 06 · Composición del Trabajo y Balance Tareas vs. Bugs'
    auditModal.title = customSubset
      ? customSubset.label
      : selectedPill
        ? `Tipo Agile: ${selectedPill.label}`
        : '¿En qué se trabaja? — Composición y Comparativa Tareas vs. Bugs'
    auditModal.currentValueBadge = customSubset
      ? `${customSubset.tasks.length} entregables (${fmtNum(customSubset.pct)}%)`
      : selectedPill
        ? `${selectedPill.count} (${fmtNum(selectedPill.pct)}%)`
        : `${kpi05View.value.totalCount} filas del Sprint`
    auditModal.accentHex = customSubset
      ? customSubset.accentHex
      : selectedPill
        ? resolvePillThemeColor(selectedPill.key, selectedPill.borderHex)
        : theme.primary
    auditModal.explanation =
      'Clasifica el universo del Sprint bajo las 4 categorías oficiales de Nomenclatura Agile Estándar para auditar cuánto esfuerzo se dedica a construir valor frente a corregir incidencias (Bugs).'
    auditModal.subMetrics = kpi05View.value.pills.map((p) => ({
      label: p.label,
      value: `${p.count} (${fmtNum(p.pct)}%)`,
      hint: 'Filtrar este tipo Agile',
      tasks: p.tasks
    }))
    auditModal.baseTasks = kpi05View.value.pills.flatMap((p) => p.tasks)
    // Regla Paso 16: mantenemos selectedType = 'ALL' desbloqueado y pre-filtramos vía subset
    if (customSubset) {
      auditModal.activeSubFilterLabel = customSubset.label
      auditModal.filteredSubsetTasks = customSubset.tasks
    } else if (selectedPill) {
      auditModal.activeSubFilterLabel = selectedPill.label
      auditModal.filteredSubsetTasks = selectedPill.tasks
    }
  } else if (kind === 'kpi06') {
    const dev = payload.developer || null
    const isUnassignedCard = Boolean(payload.unassignedOnly)
    auditModal.kpiKey = 'kpi06'
    auditModal.kpiTag = 'KPI 08 · Ritmo y Carga por Persona'
    if (isUnassignedCard) {
      auditModal.title = 'Tareas Sin asignar'
      auditModal.currentValueBadge = `${kpi06View.value.unassignedCount} tareas (${fmtNum(kpi06View.value.unassignedPct)}%)`
      if (isHoursModeActive.value) {
        auditModal.webHoursPill = `Horas invertidas: ${kpi06View.value.unassignedFormattedHours || '0h 0m'}`
      }
      auditModal.accentHex = theme.warning
      auditModal.explanation =
        'Lista las filas del CSV cuyo campo Assignee viene vacío en ClickUp (Sin asignar) para facilitar su asignación inmediata.'
      auditModal.subMetrics = [
        {
          label: 'Sin asignar',
          isAmberWarning: kpi06View.value.unassignedCount > 0,
          value: `${kpi06View.value.unassignedCount}`,
          hint: `${fmtNum(kpi06View.value.unassignedPct)}% del Sprint · Sin responsable asignado`,
          tasks: kpi06View.value.unassignedTasks
        },
        {
          label: 'En QA / Aprobado',
          value: `${kpi06View.value.unassignedTasks.filter((t) => t.isReadyToDeliver).length}`,
          hint: 'Listo para QA / En QA / Aprobado sin dueño',
          tasks: kpi06View.value.unassignedTasks.filter((t) => t.isReadyToDeliver)
        }
      ]
      auditModal.baseTasks = kpi06View.value.unassignedTasks
    } else if (dev) {
      const devDisplayTitle = dev.isUnassignedCard
        ? 'Sin asignar'
        : dev.name
      auditModal.title = `Ritmo Individual: ${devDisplayTitle}`
      auditModal.currentValueBadge = `${fmtNum(dev.progressPct)}% avance · ${dev.totalTasks} tareas`
      if (isHoursModeActive.value) {
        auditModal.webHoursPill = `Horas invertidas: ${dev.formattedHours || '0h 0m'}`
      }
      auditModal.accentHex = theme.primary
      auditModal.explanation =
        'Muestra el 100% de las tareas, subtareas y Épicas asignadas a este integrante bajo la escala oficial ponderada (PR Aprobado = 70%).'
      const devSubs = [
        {
          label: 'Todas sus Tareas',
          value: `${fmtNum(dev.progressPct)}%`,
          hint: `${dev.totalTasks} ítems asignados`,
          tasks: dev.tasks
        },
        {
          label: 'Aprobadas (100%)',
          value: `${dev.approvedCount}`,
          hint: `${dev.inCourseCount} en curso / cola`,
          tasks: dev.tasks.filter((t) => t.isApproved)
        },
        {
          label: 'Días Construcción Prom.',
          value: dev.avgBuildDays !== null ? `${fmtNum(dev.avgBuildDays)}d` : 'En curso',
          hint: 'Start Date → Fecha Fin Efectiva',
          tasks: dev.tasks
        }
      ]
      if (isHoursModeActive.value) {
        devSubs.push({
          label: 'Horas Invertidas',
          value: dev.formattedHours,
          hint: 'Time Logged consolidado (App Web)',
          tasks: dev.tasks
        })
      }
      auditModal.subMetrics = devSubs
      auditModal.baseTasks = dev.tasks
    } else {
      const assignedDevsOnly = kpi06View.value.developers.filter((d) => !d.isUnassignedCard)
      auditModal.title = 'Ritmo por Persona — Equipo Completo'
      auditModal.currentValueBadge = `${assignedDevsOnly.length} integrantes activos`
      if (isHoursModeActive.value) {
        auditModal.webHoursPill = `Horas invertidas: ${kpi04View.value.totalHoursFormatted || '0h 0m'}`
      }
      auditModal.accentHex = theme.primary
      auditModal.explanation =
        'Compara el avance porcentual oficial, volumen de entregas y tiempos de construcción por cada integrante activo del Sprint.'
      const seenTaskUids = new Set()
      const allAssigned = []
      for (const d of assignedDevsOnly) {
        for (const t of d.tasks) {
          const dedupId = t.taskId !== '—' ? t.taskId : t.uid
          if (!seenTaskUids.has(dedupId)) {
            seenTaskUids.add(dedupId)
            allAssigned.push(t)
          }
        }
      }
      auditModal.subMetrics = [
        {
          label: 'Con Responsable',
          value: `${assignedDevsOnly.length} devs`,
          hint: 'Integrantes con carga activa',
          tasks: allAssigned
        },
        {
          label: 'Sin asignar',
          isAmberWarning: kpi06View.value.unassignedCount > 0,
          value: `${kpi06View.value.unassignedCount}`,
          hint: `${fmtNum(kpi06View.value.unassignedPct)}% del Sprint · Sin responsable asignado`,
          tasks: kpi06View.value.unassignedTasks
        }
      ]
      auditModal.baseTasks = [...allAssigned, ...kpi06View.value.unassignedTasks]
    }
  } else if (kind === 'kpi07') {
    const topModule = kpi07View.value.byModule[0]
    auditModal.kpiKey = 'kpi07'
    auditModal.kpiTag = 'KPI 07 · Errores y Quién los Resuelve'
    auditModal.title = 'Trazabilidad de Bug / Error, Origen Padre y Apoyo Cruzado'
    auditModal.currentValueBadge = `${kpi07View.value.totalBugs} bugs (${fmtNum(kpi07View.value.resolvedPct)}% resueltos)`
    auditModal.accentHex = theme.danger
    auditModal.explanation =
      `Audita todos los ítems Bug / Error: resueltos en QA / Aprobado frente a abiertos, qué desarrollador los tomó, origen padre (Parent ID) y apoyo cruzado. ${PR_APPROVED_GOVERNANCE_NOTE}`
    auditModal.subMetrics = [
      {
        label: 'Total Reportados',
        value: `${kpi07View.value.totalBugs}`,
        hint: `${kpi07View.value.resolvedCount} resueltos · ${kpi07View.value.openCount} abiertos`,
        tasks: kpi07View.value.bugsTasks
      },
      {
        label: 'Resueltos / En QA',
        value: `${kpi07View.value.resolvedCount}`,
        hint: `${fmtNum(kpi07View.value.resolvedPct)}% en QA / Aprobado`,
        tooltip: 'Bugs en Listo para QA, En QA o Aprobado (excluye PR Aprobado pend. pasar a QA).',
        amberAlert:
          kpi07View.value.prApprovedBugsCount > 0
            ? {
                label: 'Bugs en PR Aprobado (pend. pasar a QA)',
                text: `⚠ ${kpi07View.value.prApprovedBugsCount} ${kpi07View.value.prApprovedBugsCount === 1 ? 'bug' : 'bugs'} en PR Aprobado (pend. pasar a QA)`,
                tasks: kpi07View.value.prApprovedBugTasks
              }
            : null,
        tasks: kpi07View.value.resolvedTasks
      },
      {
        label: 'Abiertos',
        value: `${kpi07View.value.openCount}`,
        hint: `${fmtNum(kpi07View.value.openPct)}% pendientes`,
        tasks: kpi07View.value.openTasks
      },
      {
        label: 'Apoyo Cruzado',
        value: `${kpi07View.value.crossSupportCount}`,
        hint: 'Resueltos por otro desarrollador',
        tasks: kpi07View.value.crossSupportTasks
      }
    ]
    auditModal.baseTasks = kpi07View.value.bugsTasks
    if (payload.moduleItem) {
      auditModal.activeSubFilterLabel = `Módulo: ${payload.moduleItem.module}`
      auditModal.filteredSubsetTasks = payload.moduleItem.tasks || []
    } else if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      } else {
        const foundAlert = auditModal.subMetrics
          .map((s) => s.amberAlert)
          .find((a) => a && a.label === payload.subFilterLabel)
        if (foundAlert) {
          auditModal.activeSubFilterLabel = foundAlert.label
          auditModal.filteredSubsetTasks = foundAlert.tasks
        }
      }
    } else if (topModule && payload.filterTopModule) {
      auditModal.activeSubFilterLabel = `Módulo: ${topModule.module}`
      auditModal.filteredSubsetTasks = topModule.tasks
    }
  } else if (kind === 'custom' && payload.metric) {
    const m = payload.metric
    const matchedAdapted = (m.matchedClickUpTasks || []).map((t, idx) => ({
      uid: `cust-${t.taskId || idx}`,
      taskId: t.taskId || '—',
      taskName: t.taskName || 'Tarea ClickUp',
      typeKey: AGILE_TYPE_KEY_BY_LABEL[t.agileTaskType] || 'technicalTask',
      typeLabel: t.agileTaskType || 'Tarea Técnica',
      statusKey: String(t.status || 'por hacer').toLowerCase(),
      statusLabel: t.status || 'Por Hacer',
      progressPct: Number(t.progressPercent || 0),
      isApproved: String(t.status || '').toLowerCase() === 'aprobado',
      isReadyToDeliver: false,
      primaryAssignee: t.assignee || 'Sin responsable',
      extraAssigneesCount: 0,
      allAssigneesLabel: t.assignee || 'Sin responsable',
      isUnassigned: !t.assignee || t.assignee === 'Sin responsable',
      complexity: t.complexity || 'Sin estimar',
      priority: { label: t.priority || 'Normal', isCritical: false },
      parentName: t.parentName || null,
      parentUrl: null,
      waitDays: null,
      hasMrApprover: false,
      mrApproverPrimary: '—',
      mrApproverFull: '—',
      buildDays: null,
      timeLoggedMinutes: 0,
      timeLoggedFormatted: '0h 0m',
      isCrossSupport: false,
      bugOriginSummary: '',
      reportedByLabel: '',
      clickupUrl: t.clickupUrl || (t.taskId ? `https://app.clickup.com/t/${t.taskId}` : '#')
    }))
    auditModal.kpiKey = 'custom'
    auditModal.kpiTag = m.isPinnedGlobal ? '📌 Métrica Fijada Global' : 'Métrica Personalizada'
    auditModal.title = m.name
    auditModal.currentValueBadge = `${m.summaryValue} ${m.unitLabel || ''}`
    auditModal.accentHex = theme.primary
    auditModal.explanation = `Cruce dinámico sobre ${m.dimensionField}${m.secondaryDimensionField ? ` × ${m.secondaryDimensionField}` : ''} evaluado por el motor limpio.`
    auditModal.subMetrics = []
    auditModal.baseTasks = matchedAdapted
  }

  auditModal.isOpen = true
}

function toggleSubMetricFilter(sub) {
  if (!sub || !Array.isArray(sub.tasks)) return
  if (auditModal.activeSubFilterLabel === sub.label) {
    auditModal.activeSubFilterLabel = ''
    auditModal.filteredSubsetTasks = null
    auditModal.selectedStatus = 'ALL'
  } else {
    auditModal.activeSubFilterLabel = sub.label
    auditModal.filteredSubsetTasks = sub.tasks
    if (/pr aprobado/i.test(String(sub.label || ''))) {
      const prStatusTask = (auditModal.baseTasks || []).find(
        (t) =>
          String(t.statusKey || '').toLowerCase().trim() === 'pr aprobado' ||
          String(t.statusLabel || '').toLowerCase().trim() === 'pr aprobado'
      )
      auditModal.selectedStatus = prStatusTask?.statusLabel || 'ALL'
    } else {
      auditModal.selectedStatus = 'ALL'
    }
    auditModal.selectedType = 'ALL'
  }
}

function closeAuditModal() {
  auditModal.isOpen = false
}

const auditModalStatusOptions = computed(() => {
  const pool = Array.isArray(auditModal.baseTasks) ? auditModal.baseTasks : []
  const map = new Map()
  for (const t of pool) {
    const label = String(t.statusLabel || 'Por Hacer').trim()
    const norm = label.toLowerCase()
    if (!map.has(norm)) {
      map.set(norm, { label, count: 0 })
    }
    map.get(norm).count += 1
  }
  return Array.from(map.values())
})

const hasActiveAuditFilter = computed(() => {
  return (
    auditModal.selectedStatus !== 'ALL' ||
    auditModal.selectedType !== 'ALL' ||
    Boolean(auditModal.activeSubFilterLabel) ||
    Boolean(auditModal.searchQuery.trim())
  )
})

const modalDisplayedTasks = computed(() => {
  const base = Array.isArray(auditModal.filteredSubsetTasks)
    ? auditModal.filteredSubsetTasks
    : auditModal.baseTasks
  const q = auditModal.searchQuery.trim().toLowerCase()
  const normStatus = String(auditModal.selectedStatus || 'ALL').toLowerCase().trim()
  const normType = String(auditModal.selectedType || 'ALL').toLowerCase().trim()

  return base.filter((t) => {
    if (normStatus !== 'all') {
      const tStatus = String(t.statusLabel || '').toLowerCase().trim()
      const tCanon = String(t.statusKey || '').toLowerCase().trim()
      if (tStatus !== normStatus && tCanon !== normStatus) return false
    }

    if (normType !== 'all') {
      const tType = String(t.typeLabel || '').toLowerCase().trim()
      if (tType !== normType) return false
    }

    if (q) {
      const hasNad =
        t.isUnassigned || t.complexity === 'Sin estimar' || !t.hasMrApprover || t.waitDays === null
      return (
        t.taskId.toLowerCase().includes(q) ||
        t.taskName.toLowerCase().includes(q) ||
        t.typeLabel.toLowerCase().includes(q) ||
        t.allAssigneesLabel.toLowerCase().includes(q) ||
        (hasNad && 'nad no asignado por el dev'.includes(q)) ||
        t.statusLabel.toLowerCase().includes(q) ||
        String(t.parentName || '').toLowerCase().includes(q) ||
        t.complexity.toLowerCase().includes(q) ||
        t.priority.label.toLowerCase().includes(q) ||
        t.bugOriginSummary.toLowerCase().includes(q) ||
        t.reportedByLabel.toLowerCase().includes(q) ||
        t.mrApproverFull.toLowerCase().includes(q)
      )
    }

    return true
  })
})

/**
 * Micro-badge compacto 'N/C' para campos vacíos (complejidad, aprobador, espera).
 * El tooltip flotante "No cargado por el DEV" lo pinta `.nc-badge::after` (style.css).
 */
const NC_BADGE_CLASS =
  'nc-badge inline-flex items-center rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300/90 cursor-help'

/** Píldora semántica de complejidad (idéntica a la Grilla de Trazabilidad, rojo reservado a Bugs). */
const COMPLEXITY_PILL_CLASS = Object.freeze({
  Alta: 'border-orange-400/40 bg-orange-500/10 text-orange-300',
  Media: 'border-yellow-500/40 bg-yellow-500/10 text-yellow-300',
  Baja: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
})

function statusBadgeInlineStyle(task) {
  const hex = resolveStatusThemeColor(task.statusKey, '#64748B')
  return {
    borderColor: `${hex}66`,
    backgroundColor: `${hex}1A`,
    color: hex
  }
}

// ============================================================================
// 8. MOTOR VISUAL PARA MÉTRICAS PERSONALIZADAS / FIJADAS EN EL BENTO GRID
// ============================================================================
const CUSTOM_CHART_MODALITIES = Object.freeze([
  { key: 'bar', label: 'Barras' },
  { key: 'area', label: 'Área' },
  { key: 'doughnut', label: 'Torta' }
])

// customBentoChartModes y customBentoLegendHighlights inicializados en bloque 0 superior

function resolveCustomBentoMode(metric) {
  const override = customBentoChartModes[metric?.recipeId]
  if (override) return override
  const pref = String(metric?.preferredChartType || 'doughnut').toLowerCase()
  if (pref === 'bar') return 'bar'
  if (pref === 'area' || pref === 'line') return 'area'
  return 'doughnut'
}

function setCustomBentoMode(recipeId, mode) {
  if (customBentoChartModes[recipeId] !== mode) {
    customBentoChartModes[recipeId] = mode
    customBentoLegendHighlights[recipeId] = null
  }
}

function toggleCustomBentoLegend(recipeId, label) {
  customBentoLegendHighlights[recipeId] =
    customBentoLegendHighlights[recipeId] === label ? null : label
}

function buildCustomBentoChartModel(metric, mode, highlightedLabel = null) {
  const chartBlock = metric?.chartSeries
  const c = activeTheme.value.colors
  const echartMode = mode === 'doughnut' ? 'donut' : mode
  const customPalette = [
    c.primary,
    c.secondary,
    c.tertiary,
    '#2DD4BF',
    c.warning,
    '#34D399',
    c.danger,
    '#94A3B8'
  ]
  const empty = { hasData: false, option: {}, legendItems: [] }

  if (!chartBlock) return empty

  const modalityData =
    chartBlock.modalities?.[mode] || {
      labels: chartBlock.labels || [],
      datasets: chartBlock.datasets || []
    }

  const labels = Array.isArray(modalityData.labels) ? modalityData.labels : []
  const datasets = Array.isArray(modalityData.datasets) ? modalityData.datasets : []
  const hasHighlight = Boolean(highlightedLabel)

  if (labels.length === 0 || datasets.length === 0) return empty

  const isMultiSeries = datasets.length > 1 && echartMode !== 'donut'
  const series = datasets.map((ds, idx) => ({
    key: `ds${idx}`,
    name: ds.label || `Serie ${idx + 1}`,
    color: customPalette[idx % customPalette.length],
    values: (ds.data || []).map((v) => Number(v) || 0)
  }))
  const firstValues = series[0]?.values || []

  const items = labels.map((lbl, idx) => ({
    key: `lbl:${idx}`,
    name: String(lbl),
    color: customPalette[idx % customPalette.length],
    dimmed: !isMultiSeries && hasHighlight && highlightedLabel !== lbl,
    focused: !isMultiSeries && hasHighlight && highlightedLabel === lbl
  }))

  if (isMultiSeries) {
    series.forEach((s) => {
      s.dimmed = hasHighlight && highlightedLabel !== s.name
    })
  }

  const legendItems = isMultiSeries
    ? series.map((s) => ({
        label: s.name,
        color: s.color,
        value: s.values.reduce((acc, n) => acc + n, 0)
      }))
    : labels.map((lbl, idx) => ({
        label: lbl,
        color: customPalette[idx % customPalette.length],
        value: firstValues[idx] ?? 0
      }))

  const flatVals = series.flatMap((s) => s.values)
  const maxVal = Math.max(0, ...flatVals)
  const fmtCustom = (v) => {
    const n = Number(v) || 0
    return Number.isInteger(n) ? `${n}` : fmtNum(n)
  }

  const baseCustomOpt = buildEChartOption({
    mode: echartMode,
    items,
    series,
    distributed: !isMultiSeries,
    donutValues: firstValues,
    donutCenter: {
      value: fmtNum(metric.summaryValue),
      label: metric.unitLabel || 'Total'
    },
    yMax: maxVal > 0 ? maxVal + Math.max(1, Math.ceil(maxVal * 0.25)) : 5,
    formatValue: fmtCustom,
    formatAxis: fmtCustom
  })

  const totalCustomDonut = firstValues.reduce((acc, n) => acc + (Number(n) || 0), 0)
  const customRichSlices = items.map((it, idx) => {
    const rawVal = Number(firstValues[idx]) || 0
    const pctStr =
      totalCustomDonut > 0 ? ((rawVal / totalCustomDonut) * 100).toFixed(1).replace('.', ',') : '0,0'
    return {
      cleanTitle: it.name,
      focused: Boolean(it.focused),
      dimmed: Boolean(it.dimmed),
      secondLine: `${fmtCustom(rawVal)} · ${pctStr}%`
    }
  })

  return {
    hasData: echartMode === 'donut' ? firstValues.some((v) => v > 0) : flatVals.length > 0,
    legendItems,
    option:
      echartMode === 'donut'
        ? polishBentoDonutOption(baseCustomOpt, {
            centerValue: fmtNum(metric.summaryValue),
            centerLabel: metric.unitLabel || 'Total',
            richSlices: customRichSlices
          })
        : polishBentoCartesianOption(baseCustomOpt, {
            extraBottom: 22,
            itemsMeta: !isMultiSeries ? items : null
          })
  }
}

const bentoCustomMetricCards = computed(() =>
  (props.evaluatedCustomMetrics || []).map((metric) => {
    const mode = resolveCustomBentoMode(metric)
    const hl = customBentoLegendHighlights[metric.recipeId] || null
    return {
      metric,
      mode,
      highlightedLabel: hl,
      chartModel: buildCustomBentoChartModel(metric, mode, hl)
    }
  })
)

// ============================================================================
// 9. MOTOR EJECUTIVO ECHARTS CON LENGUAJE SIMPLE, DOBLE DATO RELEVANTE Y
//    CARGA Y ESTADO POR PERSONA (SEMÁFORO DE 5 BLOQUES APILADOS)
// ============================================================================
watch(
  () => totalDeliverableTasks.value > 0,
  (hasTasks, prevHasTasks) => {
    if (hasTasks && !prevHasTasks && hasMountedOnce) {
      triggerTopKpiCountUp()
      scheduleAutoPlayCarreraAnimation()
    }
  }
)

// Horas detenidas / urgentes en App Web para soportar selector Horas en KPI 04
const kpi04HoursBreakdown = computed(() => {
  if (!isHoursModeActive.value) {
    return {
      stoppedMs: 0,
      stoppedFormatted: '0h 00m',
      stoppedPct: 0,
      criticalFormatted: '0h 00m'
    }
  }
  const universe = kpi04View.value.allHoursUniverseTasks || []
  const stoppedMs = universe
    .filter((t) => ['bloqueado', 'pausado', 'rechazado'].includes(t.statusKey))
    .reduce((acc, t) => acc + Number(t.netHoursMs || 0), 0)
  const criticalMs = universe
    .filter((t) => t.priority?.isCritical)
    .reduce((acc, t) => acc + Number(t.netHoursMs || 0), 0)
  const totMs = Math.max(0, Number(kpi04View.value.totalNetHoursMs || 0))
  const stoppedPct = totMs > 0 ? Math.round((stoppedMs / totMs) * 1000) / 10 : kpi04View.value.stoppedPct
  return {
    stoppedMs,
    stoppedFormatted: formatHoursFromMs(stoppedMs),
    stoppedPct,
    criticalFormatted: formatHoursFromMs(criticalMs)
  }
})

// Valores animados count-up para Sección 1 (750ms easeOutQuart con rAF)
const animatedTopDisplay = computed(() => {
  const p = countUpProgress.value
  const k1Pct = Math.round(kpi01View.value.weightedPct * p * 10) / 10
  const k2Pct = Math.round(kpi02View.value.readyPct * p * 10) / 10
  const k2Count = Math.round(kpi02View.value.readyCount * p)
  const k2HoursMs = Math.round(
    ((kpi04View.value.totalNetHoursMs || 0) * (kpi02View.value.readyHoursPct || 0) * p) / 100
  )
  const k3Days = Math.round(kpi03View.value.avgWaitDays * p * 10) / 10
  const k3Count = Math.round(kpi03View.value.totalWaitingCount * p)
  const k3Pct = Math.round(kpi03View.value.waitingPctOfSprint * p * 10) / 10
  const k3HoursMs = Math.round((kpi03View.value.totalWaitingHoursMs || 0) * p)
  const k4Pct = Math.round(kpi04View.value.stoppedPct * p * 10) / 10
  const k4Count = Math.round(kpi04View.value.stoppedCount * p)
  const k4StoppedHoursMs = Math.round(kpi04HoursBreakdown.value.stoppedMs * p)
  const k4TotalHoursMs = Math.round((kpi04View.value.totalNetHoursMs || 0) * p)

  return {
    kpi01Main: `${fmtNum(p >= 1 ? kpi01View.value.weightedPct : k1Pct)}%`,
    kpi02Main:
      unitModes.kpi02Card === 'hours' && isHoursModeActive.value
        ? p >= 1
          ? kpi02View.value.readyHoursFormatted
          : formatHoursFromMs(k2HoursMs)
        : unitModes.kpi02Card === 'pct'
          ? `${fmtNum(p >= 1 ? kpi02View.value.readyPct : k2Pct)}%`
          : `${p >= 1 ? kpi02View.value.readyCount : k2Count}`,
    kpi03Main:
      unitModes.kpi03Card === 'hours' && isHoursModeActive.value
        ? p >= 1
          ? kpi03View.value.totalWaitingHoursFormatted
          : formatHoursFromMs(k3HoursMs)
        : unitModes.kpi03Card === 'days'
          ? `${fmtNum(p >= 1 ? kpi03View.value.avgWaitDays : k3Days)}d`
          : unitModes.kpi03Card === 'count'
            ? `${p >= 1 ? kpi03View.value.totalWaitingCount : k3Count}`
            : `${fmtNum(p >= 1 ? kpi03View.value.waitingPctOfSprint : k3Pct)}%`,
    kpi04Main:
      unitModes.kpi04Card === 'hours' && isHoursModeActive.value
        ? p >= 1
          ? kpi04HoursBreakdown.value.stoppedFormatted
          : formatHoursFromMs(k4StoppedHoursMs)
        : unitModes.kpi04Card === 'pct'
          ? `${fmtNum(p >= 1 ? kpi04View.value.stoppedPct : k4Pct)}%`
          : `${p >= 1 ? kpi04View.value.stoppedCount : k4Count}`,
    kpi04HoursMain:
      p >= 1 ? kpi04View.value.totalHoursFormatted : formatHoursFromMs(k4TotalHoursMs),
    barScale: kpiBarEntered.value ? 1 : 0
  }
})

function hexToRgbTuple(hex) {
  const clean = String(hex || '#0ea5e9').replace('#', '').trim()
  if (clean.length !== 6) return [14, 165, 233]
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ]
}

function hexToRgba(hex, alpha = 1) {
  const [r, g, b] = hexToRgbTuple(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function makeHorizontalBarGradient(hexStart, hexEnd) {
  return new graphic.LinearGradient(0, 0, 1, 0, [
    { offset: 0, color: hexStart },
    { offset: 1, color: hexEnd }
  ])
}

function makeVerticalBarGradient(hexBottom, hexTop) {
  return new graphic.LinearGradient(0, 1, 0, 0, [
    { offset: 0, color: hexBottom },
    { offset: 1, color: hexTop }
  ])
}

function makeVerticalAreaGradient(hex, topAlpha = 0.38, bottomAlpha = 0.02) {
  return new graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: hexToRgba(hex, topAlpha) },
    { offset: 1, color: hexToRgba(hex, bottomAlpha) }
  ])
}

function buildEpicDarkTooltip(extra = {}) {
  return {
    confine: true,
    backgroundColor: 'rgba(11, 17, 30, 0.96)',
    borderColor: '#1c2b48',
    borderWidth: 1,
    padding: [8, 11],
    textStyle: {
      color: '#f1f5f9',
      fontSize: 11.5,
      fontFamily: "'Plus Jakarta Sans', Inter, sans-serif"
    },
    extraCssText: 'border-radius: 10px; box-shadow: 0 14px 32px rgba(0,0,0,0.78);',
    formatter: null,
    valueFormatter: null,
    ...extra
  }
}

/**
 * Estándar Homologado de Torta / Dona con Resplandor (Glowing Rounded Donut)
 * con Líneas Guía Suaves y Doble Dato Relevante (respeta al 100% el color de cada KPI):
 * - En %: {name|Nombre} / {val|XX,X% (N tareas)}
 * - En Horas (App Web): {name|Nombre} / {val|Xh Ym (XX,X% · N)}
 * - En Cant.: {name|Nombre} / {val|N tareas (XX,X%)}
 */
function buildClassicSolidPieSeries({
  id,
  name,
  radius = '62%',
  center = ['50%', '50%'],
  data = [],
  tooltip = undefined,
  unitMode = 'pct',
  isHours = false
}) {
  const safeList = Array.isArray(data) ? data : []
  const resolvedRadius = Array.isArray(radius)
    ? radius
    : ['42%', typeof radius === 'string' ? radius : '64%']
  const totalPositiveValue = safeList.reduce(
    (acc, item) =>
      acc + (item?.itemKey === 'empty' ? 0 : Math.max(0, Number(item?.value || 0))),
    0
  )
  const totalRawCount = safeList.reduce(
    (acc, item) => acc + Number(item?.rawCount || 0),
    0
  )
  const emptyPlaceholderName =
    totalRawCount > 0
      ? unitMode === 'days'
        ? 'Sin fechas en CSV'
        : isHours || unitMode === 'hours'
          ? 'Sin horas en CSV'
          : 'Sin tareas'
      : 'Sin tareas'
  const isIncompleteMetricWarning =
    totalPositiveValue <= 0 &&
    totalRawCount > 0 &&
    (unitMode === 'days' || isHours || unitMode === 'hours')
  const emptySliceFillColor = isIncompleteMetricWarning
    ? 'rgba(245, 158, 11, 0.32)'
    : '#334155'
  const emptySliceItemStyle = isIncompleteMetricWarning
    ? {
        color: 'rgba(245, 158, 11, 0.32)',
        borderColor: '#f59e0b',
        borderWidth: 1.5,
        borderRadius: 5,
        shadowBlur: 16,
        shadowColor: 'rgba(245, 158, 11, 0.38)'
      }
    : {
        color: '#334155',
        borderColor: '#475569',
        borderWidth: 1,
        borderRadius: 5,
        shadowBlur: 0,
        shadowColor: 'transparent'
      }
  const normalizedData =
    totalPositiveValue > 0
      ? safeList
          .filter((item) => item?.itemKey === 'empty' || Number(item?.value || 0) > 0)
          .map((item) => {
            const numVal = Math.max(0, Number(item?.value || 0))
            const sliceColor = item?.itemStyle?.color || item?.color || '#0ea5e9'
            return {
              ...item,
              value: numVal,
              color: sliceColor,
              label: {
                ...(item?.label || {}),
                show: true
              },
              labelLine: {
                ...(item?.labelLine || {}),
                show: true
              },
              itemStyle: {
                ...(item?.itemStyle || {}),
                color: sliceColor,
                borderColor: 'transparent',
                borderWidth: 0,
                borderRadius: 5,
                shadowBlur: 15,
                shadowColor: hexToRgba(sliceColor, 0.42)
              },
              emphasis: {
                ...(item?.emphasis || {}),
                itemStyle: {
                  ...(item?.emphasis?.itemStyle || {}),
                  color: sliceColor,
                  borderColor: 'transparent',
                  borderWidth: 0,
                  shadowBlur: 24,
                  shadowColor: hexToRgba(sliceColor, 0.62)
                }
              }
            }
          })
      : safeList.length === 1 && safeList[0]?.itemKey === 'empty'
        ? [
            {
              ...safeList[0],
              name: safeList[0]?.customSecondLine
                ? safeList[0]?.name || 'Sin tareas'
                : Number(safeList[0]?.rawCount || 0) > 0
                  ? emptyPlaceholderName
                  : safeList[0]?.name || 'Sin tareas',
              isIncompleteWarning: Boolean(
                !safeList[0]?.customSecondLine && isIncompleteMetricWarning
              ),
              color: safeList[0]?.customSecondLine ? '#334155' : emptySliceFillColor,
              itemStyle: {
                ...(safeList[0]?.customSecondLine
                  ? {
                      color: '#334155',
                      borderColor: '#475569',
                      borderWidth: 1,
                      borderRadius: 5,
                      shadowBlur: 0,
                      shadowColor: 'transparent'
                    }
                  : emptySliceItemStyle),
                ...(safeList[0]?.itemStyle || {})
              }
            }
          ]
        : [
            {
              name: emptyPlaceholderName,
              value: 1,
              rawCount: totalRawCount,
              itemKey: 'empty',
              isIncompleteWarning: isIncompleteMetricWarning,
              color: emptySliceFillColor,
              itemStyle: emptySliceItemStyle,
              ...(isIncompleteMetricWarning
                ? {
                    labelLine: {
                      show: true,
                      lineStyle: { color: '#f59e0b', width: 1.5, opacity: 0.95 }
                    },
                    emphasis: {
                      itemStyle: {
                        color: 'rgba(245, 158, 11, 0.44)',
                        borderColor: '#fbbf24',
                        borderWidth: 1.5,
                        shadowBlur: 22,
                        shadowColor: 'rgba(245, 158, 11, 0.55)'
                      }
                    }
                  }
                : {})
            }
          ]

  const sliceColors = normalizedData.map((item) =>
    item?.isIncompleteWarning
      ? '#f59e0b'
      : item?.itemStyle?.color || item?.color || '#0ea5e9'
  )

  return {
    id,
    name,
    type: 'pie',
    colorBy: 'data',
    color: sliceColors,
    universalTransition: false,
    radius: resolvedRadius,
    center,
    padAngle: 2,
    minAngle: 6,
    minShowLabelAngle: 0,
    selectedMode: 'single',
    selectedOffset: 7,
    avoidLabelOverlap: true,
    animationType: 'scale',
    animationDuration: 750,
    animationEasing: 'cubicOut',
    itemStyle: {
      borderColor: 'transparent',
      borderWidth: 0,
      borderRadius: 5,
      shadowBlur: totalPositiveValue > 0 ? 15 : isIncompleteMetricWarning ? 16 : 0,
      shadowColor:
        totalPositiveValue > 0
          ? 'rgba(14, 165, 233, 0.35)'
          : isIncompleteMetricWarning
            ? 'rgba(245, 158, 11, 0.38)'
            : 'transparent'
    },
    label: {
      show: true,
      valueAnimation: false,
      position: 'outside',
      alignTo: 'none',
      minMargin: 10,
      bleedMargin: 8,
      distanceToLabelLine: 6,
      padding: [2, 2, 2, 2],
      textBorderColor: 'transparent',
      textBorderWidth: 0,
      formatter: (p) => {
        const d = p.data || {}
        if (d.itemKey === 'empty') {
          if (d.customSecondLine) {
            return `{name|${p.name}}\n{val|${d.customSecondLine}}`
          }
          const cnt = Number(d.rawCount || 0)
          const noun = cnt === 1 ? 'tarea' : 'tareas'
          if (cnt > 0 && unitMode === 'days') {
            return `{name|Sin fechas en CSV}\n{val|0d · ${cnt} ${noun} (métrica incompleta)}`
          }
          if (cnt > 0 && (isHours || unitMode === 'hours')) {
            return `{name|Sin horas en CSV}\n{val|0h 00m · ${cnt} ${noun} (métrica incompleta)}`
          }
          const unitZero = isHours ? '0h 00m' : unitMode === 'days' ? '0d' : '0%'
          return cnt > 0
            ? `{name|${p.name}}\n{val|${unitZero} (${cnt} ${noun})}`
            : `{name|Sin tareas}\n{val|0 tareas}`
        }
        if (Number(p.value || 0) <= 0) return ''
        if (d.customSecondLine) {
          return `{name|${p.name}}\n{val|${d.customSecondLine}}`
        }
        const pctStr = fmtNum(p.percent)
        const cnt = d.rawCount !== undefined ? d.rawCount : Math.round(Number(p.value) || 0)
        const noun = cnt === 1 ? 'tarea' : 'tareas'
        let secondLine = ''
        if (isHours && d.hoursText) {
          secondLine = `${d.hoursText} (${pctStr}% · ${cnt})`
        } else if (unitMode === 'days' && d.daysText) {
          secondLine = `${d.daysText} (${pctStr}% · ${cnt})`
        } else if (unitMode === 'count') {
          secondLine = `${cnt} ${noun} (${pctStr}%)`
        } else {
          secondLine = `${pctStr}% (${cnt} ${noun})`
        }
        return `{name|${p.name}}\n{val|${secondLine}}`
      },
      rich: {
        name: {
          color: isIncompleteMetricWarning ? '#fcd34d' : '#f1f5f9',
          fontSize: 11,
          fontWeight: 700,
          lineHeight: 15,
          padding: [0, 0, 1, 0],
          textBorderColor: 'transparent',
          textBorderWidth: 0
        },
        val: {
          color: isIncompleteMetricWarning
            ? '#fbbf24'
            : isHours
              ? '#22D3EE'
              : '#ffffff',
          fontSize: 10.5,
          fontWeight: 700,
          fontFamily: "'Space Grotesk', ui-monospace, monospace",
          lineHeight: 15,
          padding: [0, 0, 1, 0],
          textBorderColor: 'transparent',
          textBorderWidth: 0
        }
      }
    },
    labelLine: {
      show: true,
      length: 12,
      length2: 13,
      smooth: 0.15,
      lineStyle: { width: 1.35, opacity: 0.9 }
    },
    labelLayout: {
      hideOverlap: false
    },
    emphasis: {
      scale: true,
      scaleSize: 6,
      itemStyle: {
        borderColor: 'transparent',
        borderWidth: 0,
        shadowBlur: 24
      }
    },
    ...(tooltip ? { tooltip } : {}),
    data: normalizedData
  }
}

function buildClassicBottomLegend(extra = {}) {
  return {
    id: 'pie-bottom-legend',
    show: false,
    ...extra
  }
}

function toggleKeyInHiddenList(listRef, key, allAvailableKeys = []) {
  if (!key) return
  const cur = listRef.value
  if (cur.includes(key)) {
    listRef.value = cur.filter((k) => k !== key)
  } else {
    const activeRemaining = allAvailableKeys.filter((k) => k !== key && !cur.includes(k))
    if (allAvailableKeys.length === 0 || activeRemaining.length >= 1) {
      listRef.value = [...cur, key]
    }
  }
}

// ============================================================================
// SECCIÓN 2.1 — KPI 07: Estado de Errores (Bugs)
// ============================================================================
const kpi07RawStatusSlices = computed(() => {
  const bugsTasks = kpi07View.value.bugsTasks || []
  const statusMap = new Map()
  for (const t of bugsTasks) {
    const sk = String(t.statusKey || 'por hacer').toLowerCase().trim()
    const cleanName = CLEAN_AXIS_STATUS_LABELS[sk] || t.statusLabel || 'Por Hacer'
    const cur = statusMap.get(sk) || {
      key: sk,
      label: cleanName,
      count: 0,
      hoursMs: 0,
      color: resolveStatusThemeColor(sk)
    }
    cur.count += 1
    cur.hoursMs += resolveOwnTaskNetMs(t)
    statusMap.set(sk, cur)
  }
  return Array.from(statusMap.values()).sort((a, b) => b.count - a.count)
})

const kpi07FilterChips = computed(() => {
  const isHours = isHoursModeActive.value && unitModes.bugsChart === 'hours'
  const isPct = unitModes.bugsChart === 'pct' && !isHours
  const totBugs = Math.max(1, kpi07View.value.totalBugs || 0)

  if (chartTypeByKpi.bugs === 'donut') {
    return kpi07RawStatusSlices.value.map((s) => {
      const pct = Math.round((s.count / totBugs) * 1000) / 10
      const suffix = isHours
        ? `${formatHoursFromMs(s.hoursMs)} · ${s.count}`
        : isPct
          ? `${fmtNum(pct)}% (${s.count})`
          : `${s.count}`
      return {
        key: s.key,
        label: `${s.label} · ${suffix}`,
        color: s.color,
        active: !hiddenKpi07SeriesKeys.value.includes(s.key)
      }
    })
  }
  const resSuffix = isHours
    ? `${kpi07View.value.resolvedHoursFormatted || '0h 00m'} (${kpi07View.value.resolvedCount})`
    : isPct
      ? `${fmtNum(kpi07View.value.resolvedPct)}% (${kpi07View.value.resolvedCount})`
      : `${kpi07View.value.resolvedCount}`
  const openSuffix = isHours
    ? `${kpi07View.value.openHoursFormatted || '0h 00m'} (${kpi07View.value.openCount})`
    : isPct
      ? `${fmtNum(kpi07View.value.openPct)}% (${kpi07View.value.openCount})`
      : `${kpi07View.value.openCount}`

  return [
    {
      key: 'resolved',
      label: `Corregidos · ${resSuffix}`,
      color: '#10b981',
      active: !hiddenKpi07SeriesKeys.value.includes('resolved')
    },
    {
      key: 'open',
      label: `Abiertos · ${openSuffix}`,
      color: '#f43f5e',
      active: !hiddenKpi07SeriesKeys.value.includes('open')
    }
  ]
})

function toggleKpi07SeriesChip(key) {
  const allKeys = kpi07FilterChips.value.map((c) => c.key)
  toggleKeyInHiddenList(hiddenKpi07SeriesKeys, key, allKeys)
}

function resetKpi07SeriesChips() {
  hiddenKpi07SeriesKeys.value = []
}

const kpi07CompactChartModel = computed(() => {
  const type = chartTypeByKpi.bugs
  const uMode = unitModes.bugsChart
  const isHours = isHoursModeActive.value && uMode === 'hours'
  const isPct = uMode === 'pct' && !isHours
  const totalBugs = kpi07View.value.totalBugs || 0

  if (totalBugs === 0) {
    return { hasData: false, option: {} }
  }

  if (type === 'donut') {
    const visibleSlices = kpi07RawStatusSlices.value.filter(
      (s) => !hiddenKpi07SeriesKeys.value.includes(s.key)
    )
    if (visibleSlices.length === 0) return { hasData: false, option: {} }

    const slicesData = visibleSlices.map((sl) => ({
      name: sl.label,
      value: isHours
        ? Math.round((sl.hoursMs || 0) / 60_000)
        : isPct
          ? totalBugs > 0
            ? Math.round((sl.count / totalBugs) * 1000) / 10
            : 0
          : sl.count,
      rawCount: sl.count,
      hoursText: isHours ? formatHoursFromMs(sl.hoursMs) : '',
      itemKey: sl.key,
      itemStyle: { color: sl.color }
    }))

    return {
      hasData: true,
      option: {
        color: slicesData.map((s) => s.itemStyle.color),
        animationDuration: 850,
        animationDurationUpdate: 500,
        animationEasingUpdate: 'cubicOut',
        title: { show: false },
        xAxis: [],
        yAxis: [],
        legend: buildClassicBottomLegend(),
        tooltip: buildEpicDarkTooltip({
          trigger: 'item',
          formatter: (p) => {
            const sl = visibleSlices[p.dataIndex]
            if (!sl) return p.name
            const hrsLine = isHours ? `<br/>Tiempo invertido: <strong>${formatHoursFromMs(sl.hoursMs)}</strong>` : ''
            return `<strong>${sl.label}</strong><br/>${sl.count} error(es) · <strong>${fmtNum(p.percent)}%</strong>${hrsLine}`
          }
        }),
        series: [
          buildClassicSolidPieSeries({
            id: 'kpi07-pie',
            name: 'Estado de Errores',
            radius: '62%',
            center: ['50%', '50%'],
            unitMode: uMode,
            isHours,
            data: slicesData
          })
        ]
      }
    }
  }

  const devs = kpi07View.value.byDeveloper || []
  const shortDev = (n) => {
    if (!n || n === 'Sin responsable' || n === 'Sin asignar' || n === 'NAD') return 'Sin asignar'
    const parts = String(n).trim().split(/\s+/)
    return parts.length > 1 ? `${parts[0]} ${parts[1][0]}.` : parts[0]
  }
  const xLabels = devs.map((d) => (d.isUnassigned ? 'Sin asignar' : shortDev(d.name)))
  const hasAnyHours = isHours && devs.some((d) => d.hoursMinutes > 0)

  const fmtPoint = (v, countRef = 0) => {
    if (isHours) return formatHoursFromMs(Number(v || 0) * 60_000)
    if (isPct) return `${fmtNum(v)}% (${countRef})`
    const pct = totalBugs > 0 ? Math.round((Number(countRef || v) / totalBugs) * 1000) / 10 : 0
    return type === 'bar' ? `${Math.round(Number(v) || 0)} (${fmtNum(pct)}%)` : `${Math.round(Number(v) || 0)}`
  }

  const cartesianSeries = []
  if (!hiddenKpi07SeriesKeys.value.includes('resolved')) {
    cartesianSeries.push({
      id: 'kpi07-res',
      seriesKey: 'resolved',
      name: 'Corregidos',
      type: type === 'bar' ? 'bar' : 'line',
      universalTransition: true,
      smooth: 0.42,
      symbol: 'circle',
      symbolSize: 7,
      barMaxWidth: 18,
      barGap: '18%',
      lineStyle: type === 'area' ? { width: 2.5, color: '#10b981' } : undefined,
      itemStyle: { color: '#10b981', borderRadius: type === 'bar' ? [4, 4, 0, 0] : 0 },
      areaStyle: type === 'area' ? { color: makeVerticalAreaGradient('#10b981', 0.36, 0.02) } : undefined,
      label: {
      show: true,
      valueAnimation: false,
        position: 'top',
        distance: 5,
        color: '#f8fafc',
        fontSize: 10,
        fontWeight: 700,
        formatter: (p) => (Number(p.value) > 0 ? fmtPoint(p.value, p.data?.rawCount) : '')
      },
      labelLayout: { hideOverlap: true },
      data: devs.map((d) => ({
        value: isHours ? d.resolvedHoursMinutes : isPct ? d.resolvedPctOfBugs : d.resolved,
        rawCount: d.resolved,
        seriesKey: 'resolved'
      }))
    })
  }
  if (!hiddenKpi07SeriesKeys.value.includes('open')) {
    cartesianSeries.push({
      id: 'kpi07-open',
      seriesKey: 'open',
      name: 'Abiertos',
      type: type === 'bar' ? 'bar' : 'line',
      universalTransition: true,
      smooth: 0.42,
      symbol: 'circle',
      symbolSize: 7,
      barMaxWidth: 18,
      barGap: '18%',
      lineStyle: type === 'area' ? { width: 2.5, color: '#f43f5e' } : undefined,
      itemStyle: { color: '#f43f5e', borderRadius: type === 'bar' ? [4, 4, 0, 0] : 0 },
      areaStyle: type === 'area' ? { color: makeVerticalAreaGradient('#f43f5e', 0.36, 0.02) } : undefined,
      label: {
      show: true,
      valueAnimation: false,
        position: 'top',
        distance: 5,
        color: '#f8fafc',
        fontSize: 10,
        fontWeight: 700,
        formatter: (p) => (Number(p.value) > 0 ? fmtPoint(p.value, p.data?.rawCount) : '')
      },
      labelLayout: { hideOverlap: true },
      data: devs.map((d) => ({
        value: isHours ? d.openHoursMinutes : isPct ? d.openPctOfBugs : d.open,
        rawCount: d.open,
        seriesKey: 'open'
      }))
    })
  }

  return {
    hasData: devs.length > 0 && cartesianSeries.length > 0,
    option: {
      color: ['#10b981', '#f43f5e'],
      animationDuration: 850,
      animationDurationUpdate: 500,
      animationEasingUpdate: 'cubicOut',
      title: { show: false },
      legend: [],
      grid: { top: 28, left: 42, right: 20, bottom: devs.length > 6 ? 32 : 26 },
      tooltip: buildEpicDarkTooltip({
        trigger: 'axis',
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params]
          const idx = list[0]?.dataIndex ?? -1
          const devObj = devs[idx]
          const headerName = devObj
            ? devObj.isUnassigned || devObj.name === 'Sin asignar' || devObj.name === 'Sin responsable' || devObj.name === 'NAD'
              ? 'Sin asignar'
              : devObj.fullName || devObj.name
            : list[0]?.axisValueLabel || ''
          const lines = [`<strong>${headerName}</strong>`]
          for (const item of list) {
            const rc = item?.data?.rawCount ?? 0
            lines.push(
              `<span style="color:${item.color}">●</span> ${item.seriesName}: <strong>${fmtPoint(item?.value, rc)}</strong>`
            )
          }
          return lines.join('<br/>')
        }
      }),
      xAxis: {
        id: 'kpi07-x',
        show: true,
        type: 'category',
        boundaryGap: type === 'bar',
        data: xLabels,
        axisLine: { lineStyle: { color: '#1c2b48' } },
        axisTick: { show: false },
        axisLabel: {
          color: '#94a3b8',
          fontSize: devs.length > 6 ? 9 : 10,
          interval: 0,
          rotate: devs.length > 6 ? 16 : 0
        }
      },
      yAxis: {
        id: 'kpi07-y',
        show: true,
        type: 'value',
        max: (v) => Math.max(1, Math.ceil((v.max || 5) * 1.24)),
        splitNumber: 3,
        splitLine: { lineStyle: { color: 'rgba(28, 43, 72, 0.55)', type: 'dashed' } },
        axisLabel: {
          color: '#64748b',
          fontSize: 10,
          formatter: (v) =>
            isHours && hasAnyHours ? `${Math.round(v / 60)}h` : isHours ? '0h' : isPct ? `${Math.round(v)}%` : `${Math.round(v)}`
        }
      },
      series: cartesianSeries
    }
  }
})

function onKpi07CanvasSelect(payload) {
  if (chartTypeByKpi.bugs === 'donut') {
    const ik = payload?.itemKey
    if (ik && kpi07FilterChips.value.some((c) => c.key === ik)) {
      toggleKpi07SeriesChip(ik)
    }
    return
  }
  const sk = payload?.seriesKey || (payload?.seriesName === 'Corregidos' ? 'resolved' : 'open')
  if (sk && kpi07FilterChips.value.some((c) => c.key === sk)) {
    toggleKpi07SeriesChip(sk)
  }
}

// ============================================================================
// SECCIÓN 2.2 — KPI 05: Nuevas Funciones vs. Fallas (Bugs)
// ============================================================================
const KPI05_COMPACT_META = Object.freeze({
  epicMilestone: {
    shortTitle: 'Épicas',
    hex: '#0ea5e9',
    borderClass: 'border-l-sky-400',
    accentText: 'text-sky-300'
  },
  userStory: {
    shortTitle: 'Historias',
    hex: '#84cc16',
    borderClass: 'border-l-lime-400',
    accentText: 'text-lime-300'
  },
  technicalTask: {
    shortTitle: 'Sin clasificar',
    hex: '#f59e0b',
    borderClass: 'border-l-amber-400',
    accentText: 'text-amber-300'
  },
  bugError: {
    shortTitle: 'Fallas (Bugs)',
    hex: '#f43f5e',
    borderClass: 'border-l-rose-500',
    accentText: 'text-rose-300'
  }
})

const kpi05CompactBoxes = computed(() => {
  const rawPills = kpi05View.value.pills || []
  const byKey = new Map(rawPills.map((p) => [p.key, p]))
  const order = ['epicMilestone', 'userStory', 'technicalTask', 'bugError']
  const isHours = isHoursModeActive.value && unitModes.kpi05Pills === 'hours'
  const isCount = unitModes.kpi05Pills === 'count'

  return order.map((k) => {
    const p = byKey.get(k) || {
      key: k,
      label: KPI05_COMPACT_META[k].shortTitle,
      count: 0,
      pct: 0,
      hoursMs: 0,
      hoursMinutes: 0,
      hoursFormatted: '0h 00m',
      hoursPct: 0,
      tasks: []
    }
    const meta = KPI05_COMPACT_META[k]
    const primary = isHours
      ? p.hoursFormatted || '0h 00m'
      : isCount
        ? `${p.count}`
        : `${fmtNum(p.pct)}%`
    const secondary = isHours
      ? `${fmtNum(p.hoursPct)}% · ${p.count} tareas`
      : isCount
        ? `${fmtNum(p.pct)}% del Sprint`
        : `${p.count} ${p.count === 1 ? 'tarea' : 'tareas'}`

    return {
      ...p,
      shortTitle: meta.shortTitle,
      hex: meta.hex,
      borderClass: meta.borderClass,
      accentText: meta.accentText,
      primary,
      secondary
    }
  })
})

const kpi05ComparativeChartModel = computed(() => {
  const uMode = unitModes.kpi05Pills
  const isHours = isHoursModeActive.value && uMode === 'hours'
  const isCount = uMode === 'count' && !isHours
  const chartMode = chartTypeByKpi.kpi05 || 'donut'
  const boxes = kpi05CompactBoxes.value || []
  const totalCount = kpi05View.value.totalCount || 0

  if (totalCount === 0 || boxes.length === 0) {
    return { hasData: false, option: {} }
  }

  const measureBox = (b) => {
    if (isHours) return Math.round(Number(b.hoursMs || 0) / 60_000)
    if (isCount) return Number(b.count || 0)
    return Number(b.pct || 0)
  }

  const formatBoxDoubleLabel = (b) => {
    const cnt = Number(b.count || 0)
    const noun = cnt === 1 ? 'tarea' : 'tareas'
    const pctVal = isHours ? b.hoursPct : b.pct
    if (isHours) {
      return `${b.hoursFormatted || '0h 00m'} (${fmtNum(pctVal)}% · ${cnt})`
    }
    if (isCount) {
      return `${cnt} ${noun} (${fmtNum(b.pct)}%)`
    }
    return `${fmtNum(b.pct)}% (${cnt} ${noun})`
  }

  if (chartMode === 'donut') {
    const activeBoxes = boxes.filter((b) => measureBox(b) > 0 || b.count > 0)
    const sourceBoxes = activeBoxes.length > 0 ? activeBoxes : boxes

    const pieSlices = sourceBoxes.map((b) => ({
      name: b.shortTitle,
      value: Number(measureBox(b) || 0),
      rawCount: b.count,
      hoursText: isHours ? b.hoursFormatted || '0h 00m' : '',
      customSecondLine: formatBoxDoubleLabel(b),
      itemKey: b.key,
      boxRef: b,
      itemStyle: { color: b.hex }
    }))

    return {
      hasData: true,
      option: {
        color: pieSlices.map((s) => s.itemStyle.color),
        animationDuration: 750,
        animationDurationUpdate: 480,
        animationEasingUpdate: 'cubicInOut',
        title: { show: false },
        xAxis: [],
        yAxis: [],
        legend: buildClassicBottomLegend(),
        tooltip: buildEpicDarkTooltip({
          trigger: 'item',
          formatter: (p) => {
            const b = p?.data?.boxRef
            if (!b) return p?.name || ''
            const roleTxt =
              b.key === 'bugError' ? 'Fallas (Bugs)' : 'Nuevas Funciones'
            return `<strong>${b.shortTitle}</strong> · <span style="color:#94a3b8">${roleTxt}</span><br/>${formatBoxDoubleLabel(b)}`
          }
        }),
        series: [
          buildClassicSolidPieSeries({
            id: 'kpi05-comp-pie',
            name: 'Nuevas Funciones vs. Fallas (Bugs)',
            radius: '67%',
            center: ['50%', '50%'],
            unitMode: uMode,
            isHours,
            data: pieSlices
          })
        ]
      }
    }
  }

  // Modo 'bar': 2 Barras comparativas ('Nuevas Funciones' vs 'Fallas (Bugs)')
  const wb = workBalanceComparison.value
  const valPct = isHours ? wb.valueHoursPct : wb.valueTasksPct
  const bugPct = isHours ? wb.bugsHoursPct : wb.bugsPct
  const valLabel = isHours
    ? `${wb.valueHoursFormatted || '0h 00m'} · ${fmtNum(valPct)}% (${wb.valueTasksCount}t)`
    : isCount
      ? `${wb.valueTasksCount} ${wb.valueTasksCount === 1 ? 'tarea' : 'tareas'} (${fmtNum(valPct)}%)`
      : `${fmtNum(valPct)}% · ${wb.valueTasksCount} ${wb.valueTasksCount === 1 ? 'tarea' : 'tareas'}`
  const bugLabel = isHours
    ? `${wb.bugsHoursFormatted || '0h 00m'} · ${fmtNum(bugPct)}% (${wb.bugsCount}t)`
    : isCount
      ? `${wb.bugsCount} ${wb.bugsCount === 1 ? 'falla' : 'fallas'} (${fmtNum(bugPct)}%)`
      : `${fmtNum(bugPct)}% · ${wb.bugsCount} ${wb.bugsCount === 1 ? 'falla' : 'fallas'}`

  const barData = [
    {
      name: 'Nuevas Funciones',
      value: isCount ? wb.valueTasksCount : valPct,
      topLabel: valLabel,
      itemStyle: {
        color: makeHorizontalBarGradient('#0ea5e9', '#84cc16'),
        borderRadius: [0, 6, 6, 0]
      }
    },
    {
      name: 'Fallas (Bugs)',
      value: isCount ? wb.bugsCount : bugPct,
      topLabel: bugLabel,
      itemStyle: {
        color: makeHorizontalBarGradient('#e11d48', '#f43f5e'),
        borderRadius: [0, 6, 6, 0]
      }
    }
  ]

  return {
    hasData: true,
    option: {
      animationDuration: 750,
      animationDurationUpdate: 480,
      animationEasingUpdate: 'cubicInOut',
      title: { show: false },
      legend: [],
      grid: { top: 14, bottom: 18, left: 8, right: 162, containLabel: true },
      tooltip: buildEpicDarkTooltip({
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params) => {
          const p = Array.isArray(params) ? params[0] : params
          if (!p) return ''
          return `<strong>${p.name}</strong><br/>${p.data?.topLabel || ''}`
        }
      }),
      xAxis: {
        id: 'kpi05-x-cat',
        type: 'value',
        max: isCount ? (v) => Math.max(1, Math.ceil((v.max || 5) * 1.2)) : 100,
        splitNumber: 4,
        splitLine: { lineStyle: { color: 'rgba(28, 43, 72, 0.48)', type: 'dashed' } },
        axisLabel: {
          color: '#64748b',
          fontSize: 9.5,
          formatter: (v) => (isCount ? `${Math.round(Number(v || 0))}` : `${Math.round(Number(v || 0))}%`)
        }
      },
      yAxis: {
        id: 'kpi05-y-val',
        type: 'category',
        inverse: true,
        data: ['Nuevas Funciones', 'Fallas (Bugs)'],
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: '#e2e8f0', fontSize: 11, fontWeight: 700 }
      },
      series: [
        {
          id: 'kpi05-comp-bars',
          name: 'Nuevas Funciones vs. Fallas (Bugs)',
          type: 'bar',
          barWidth: 22,
          universalTransition: true,
          showBackground: true,
          backgroundStyle: {
            color: 'rgba(30, 41, 59, 0.45)',
            borderRadius: [0, 6, 6, 0]
          },
          label: {
            show: true,
            valueAnimation: false,
            position: 'right',
            distance: 8,
            color: '#f8fafc',
            fontSize: 10.5,
            fontWeight: 700,
            fontFamily: "'Space Grotesk', ui-monospace, monospace",
            formatter: (p) => p.data?.topLabel || ''
          },
          labelLayout: { hideOverlap: true },
          data: barData
        }
      ]
    }
  }
})

// ============================================================================
// SECCIÓN 3.A1 — KPI 06: Trabajo por Etapa del Tablero
// ============================================================================
const KPI06_CANONICAL_FLOW_STATES = Object.freeze([
  { key: 'por hacer', label: 'Por Hacer', match: ['por hacer'] },
  { key: 'en progreso', label: 'En Prog.', match: ['en progreso'] },
  { key: 'en revision', label: 'En Rev.', match: ['en revision'] },
  { key: 'pr aprobado', label: 'PR Aprob.', match: ['pr aprobado'] },
  { key: 'listo para qa', label: 'Listo QA', match: ['listo para qa', 'en qa'] },
  { key: 'aprobado', label: 'Aprobado', match: ['aprobado'] },
  { key: 'pausado', label: 'Pausado', match: ['pausado'] },
  { key: 'bloqueado', label: 'Bloqueado', match: ['bloqueado'] },
  { key: 'rechazado', label: 'Rechazado', match: ['rechazado'] }
])

const KPI06_TASK_TYPE_SERIES_DEFS = Object.freeze([
  { key: 'userStory', label: 'Historia', color: '#84cc16' },
  { key: 'epicMilestone', label: 'Épica', color: '#0ea5e9' },
  { key: 'technicalTask', label: 'Incertidumbre', color: '#f59e0b' },
  { key: 'bugError', label: 'Bug / Error', color: '#f43f5e' }
])

const orderedWorkflowStatuses = computed(() => {
  const raw = kpi02View.value.statuses || []
  const orderKeys = KPI06_CANONICAL_FLOW_STATES.map((s) => s.key)
  const filtered = raw.filter(
    (s) => !(s.count === 0 && (s.hoursMs || 0) === 0 && ['rechazado', 'en qa'].includes(s.key))
  )
  return [...filtered].sort((a, b) => {
    const ia = orderKeys.indexOf(a.key)
    const ib = orderKeys.indexOf(b.key)
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
  })
})

const kpi06TypeChips = computed(() => {
  const allTasks = kpi02View.value.allTasks || []
  const hoursUniverse = kpi02View.value.allHoursTasks || allTasks
  const totAll = Math.max(1, allTasks.length)
  const isHours = isHoursModeActive.value && unitModes.workStateChart === 'hours'
  const isPct = unitModes.workStateChart === 'pct' && !isHours

  return KPI06_TASK_TYPE_SERIES_DEFS.map((td) => {
    const subset = allTasks.filter((t) => t.typeKey === td.key)
    const cnt = subset.length
    const pct = Math.round((cnt / totAll) * 1000) / 10
    const hrsSubset = isHours ? hoursUniverse.filter((t) => t.typeKey === td.key) : []
    const hrsMs = isHours ? hrsSubset.reduce((a, t) => a + resolveOwnTaskNetMs(t), 0) : 0
    const suffix = isHours
      ? `${formatHoursFromMs(hrsMs)} (${cnt})`
      : isPct
        ? `${fmtNum(pct)}% (${cnt})`
        : `${cnt}`
    return {
      key: td.key,
      rawLabel: td.label,
      label: `${td.label} · ${suffix}`,
      count: cnt,
      color: td.color,
      active: !hiddenKpi06TypeKeys.value.includes(td.key)
    }
  })
})

function setKpi06SplitMode(nextMode) {
  if (kpi06SeriesSplit.value === nextMode) return
  kpi06SeriesSplit.value = nextMode
  hiddenKpi06TypeKeys.value = []
  hiddenWorkStatusKeys.value = []
}

function toggleKpi06TypeChip(typeKey) {
  const allKeys = KPI06_TASK_TYPE_SERIES_DEFS.map((t) => t.key)
  toggleKeyInHiddenList(hiddenKpi06TypeKeys, typeKey, allKeys)
}

function resetKpi06AllFilters() {
  hiddenKpi06TypeKeys.value = []
  hiddenWorkStatusKeys.value = []
}

const kpi06CompactChartModel = computed(() => {
  const type = chartTypeByKpi.workState
  const uMode = unitModes.workStateChart
  const isHours = isHoursModeActive.value && uMode === 'hours'
  const isPct = uMode === 'pct' && !isHours
  const allTasks = kpi02View.value.allTasks || []
  const hoursUniverse = kpi02View.value.allHoursTasks || allTasks
  const visible = orderedWorkflowStatuses.value.filter((st) => isWorkStatusVisible(st.key))
  const totalTasks = visible.reduce((acc, s) => acc + s.count, 0)
  const totalHoursMin = visible.reduce((acc, s) => acc + (s.hoursMinutes || 0), 0)

  if (allTasks.length === 0 && totalTasks === 0 && totalHoursMin === 0) {
    return { hasData: false, option: {} }
  }

  const fmtVal = (v) => {
    if (isHours) return formatHoursFromMs(Number(v || 0) * 60_000)
    if (isPct) return `${fmtNum(v)}%`
    return `${Math.round(Number(v) || 0)}`
  }

  const fmtAxis = (v) => {
    if (isHours) return `${Math.round(Number(v || 0) / 60)}h`
    if (isPct) return `${Math.round(Number(v) || 0)}%`
    return `${Math.round(Number(v) || 0)}`
  }

  const getVal = (st) => {
    if (isHours) return Math.round((st.hoursMinutes || 0) * 10) / 10
    if (isPct) return st.pct
    return st.count
  }

  if (type === 'donut') {
    const activeSlices = visible.filter((s) => getVal(s) > 0 || s.count > 0)
    const slicesData = activeSlices.map((st) => ({
      name: resolveCleanAxisStatusName(st),
      value: Number(getVal(st) || 0),
      rawCount: st.count,
      hoursText: isHours ? st.hoursFormatted : '',
      itemKey: st.key,
      itemStyle: { color: resolveStatusThemeColor(st.key) }
    }))

    return {
      hasData: activeSlices.length > 0,
      option: {
        color: slicesData.map((s) => s.itemStyle.color),
        animationDuration: 850,
        animationDurationUpdate: 500,
        animationEasingUpdate: 'cubicOut',
        title: { show: false },
        xAxis: [],
        yAxis: [],
        legend: buildClassicBottomLegend(),
        tooltip: buildEpicDarkTooltip({
          trigger: 'item',
          formatter: (p) => {
            const st = activeSlices[p.dataIndex]
            if (!st) return p.name
            const metric = isHours
              ? `${st.hoursFormatted} (${fmtNum(st.hoursPct)}% · ${st.count} tareas)`
              : `${fmtNum(st.pct)}% (${st.count} tareas)`
            return `<strong>${resolveCleanAxisStatusName(st)}</strong><br/>${metric}`
          }
        }),
        series: [
          buildClassicSolidPieSeries({
            id: 'kpi06-pie',
            name: 'Trabajo por Etapa',
            radius: '62%',
            center: ['50%', '50%'],
            unitMode: uMode,
            isHours,
            data: slicesData
          })
        ]
      }
    }
  }

  if (kpi06SeriesSplit.value === 'types') {
    const activeStates = KPI06_CANONICAL_FLOW_STATES.filter(
      (stDef) =>
        !['pausado', 'bloqueado', 'rechazado'].includes(stDef.key) ||
        hoursUniverse.some((t) => stDef.match.includes(t.statusKey))
    )
    const statesToRender = activeStates.length >= 6 ? activeStates : KPI06_CANONICAL_FLOW_STATES
    const visibleTypeDefs = kpi06TypeChips.value.filter((c) => c.active)
    const denomCount = Math.max(1, allTasks.length)

    if (visibleTypeDefs.length === 0) return { hasData: false, option: {} }

    const multiSeries = visibleTypeDefs.map((td) => {
      const cells = statesToRender.map((stDef) => {
        const subset = allTasks.filter(
          (t) => stDef.match.includes(t.statusKey) && t.typeKey === td.key
        )
        const cnt = subset.length
        const pct = Math.round((cnt / denomCount) * 1000) / 10
        if (isHours) {
          const hrsSubset = hoursUniverse.filter(
            (t) => stDef.match.includes(t.statusKey) && t.typeKey === td.key
          )
          const mins = Math.round(hrsSubset.reduce((a, t) => a + resolveOwnTaskNetMs(t), 0) / 60_000)
          return { val: mins, cnt, pct }
        }
        if (cnt === 0) return { val: 0, cnt: 0, pct: 0 }
        return { val: isPct ? pct : cnt, cnt, pct }
      })

      return type === 'bar'
        ? {
            id: `kpi06-bar-${td.key}`,
            name: td.rawLabel,
            type: 'bar',
            universalTransition: true,
            barMaxWidth: 16,
            barGap: '15%',
            label: {
      show: true,
      valueAnimation: false,
              position: 'top',
              color: '#f8fafc',
              fontSize: 10,
              fontWeight: 700,
              formatter: (p) =>
                Number(p.value) > 0
                  ? isPct
                    ? `${fmtNum(p.value)}% (${p.data?.cnt})`
                    : `${fmtVal(p.value)} (${fmtNum(p.data?.pct || 0)}%)`
                  : ''
            },
            labelLayout: { hideOverlap: true },
            itemStyle: { color: td.color, borderRadius: [4, 4, 0, 0] },
            emphasis: { focus: 'series' },
            data: cells.map((c) => ({ value: c.val, cnt: c.cnt, pct: c.pct, seriesKey: td.key }))
          }
        : {
            id: `kpi06-line-${td.key}`,
            name: td.rawLabel,
            type: 'line',
            universalTransition: true,
            smooth: 0.44,
            symbol: 'circle',
            symbolSize: 7,
            label: {
      show: true,
      valueAnimation: false,
              position: 'top',
              distance: 5,
              color: '#e2e8f0',
              fontSize: 10,
              fontWeight: 600,
              formatter: (p) => (Number(p.value) > 0 ? fmtVal(p.value) : '')
            },
            labelLayout: { hideOverlap: true },
            lineStyle: { width: 2.5, color: td.color },
            itemStyle: { color: td.color, borderColor: '#0d1424', borderWidth: 1.5 },
            areaStyle: { color: makeVerticalAreaGradient(td.color, 0.34, 0.02) },
            emphasis: { focus: 'series', scale: 1.35 },
            data: cells.map((c) => ({ value: c.val, cnt: c.cnt, pct: c.pct, seriesKey: td.key }))
          }
    })

    return {
      hasData: true,
      option: {
        color: visibleTypeDefs.map((t) => t.color),
        animationDuration: 850,
        animationDurationUpdate: 500,
        animationEasingUpdate: 'cubicOut',
        title: { show: false },
        legend: [],
        grid: { top: 28, left: 42, right: 20, bottom: 26 },
        tooltip: buildEpicDarkTooltip({
          trigger: 'axis',
          valueFormatter: (val) => fmtVal(val)
        }),
        xAxis: {
          id: 'kpi06-x',
          show: true,
          type: 'category',
          boundaryGap: type === 'bar',
          data: statesToRender.map((s) => s.label),
          axisLine: { lineStyle: { color: '#1c2b48' } },
          axisTick: { show: false },
          axisLabel: { color: '#94a3b8', fontSize: 9.5, interval: 0, hideOverlap: true }
        },
        yAxis: {
          id: 'kpi06-y',
          show: true,
          type: 'value',
          max: (v) => Math.max(1, Math.ceil((v.max || 5) * 1.22)),
          splitNumber: 4,
          splitLine: { lineStyle: { color: 'rgba(28, 43, 72, 0.55)', type: 'dashed' } },
          axisLabel: { color: '#64748b', fontSize: 10, formatter: fmtAxis }
        },
        series: multiSeries
      }
    }
  }

  const labels = visible.map((st) => st.shortLabel || resolveCleanAxisStatusName(st))
  const dataPoints = visible.map((st) => ({
    name: resolveCleanAxisStatusName(st),
    value: getVal(st),
    pct: isHours ? st.hoursPct : st.pct,
    count: st.count,
    itemKey: st.key,
    itemStyle: {
      color: type === 'bar' ? resolveStatusThemeColor(st.key) : '#0ea5e9',
      borderColor: type === 'bar' ? 'transparent' : '#0d1424',
      borderWidth: type === 'bar' ? 0 : 1.5,
      borderRadius: type === 'bar' ? [5, 5, 0, 0] : 0
    }
  }))

  return {
    hasData: visible.length > 0,
    option: {
      color: EPIC_DARK_PALETTE,
      animationDuration: 850,
      animationDurationUpdate: 500,
      animationEasingUpdate: 'cubicOut',
      title: { show: false },
      legend: [],
      grid: { top: 28, left: 42, right: 20, bottom: 26 },
      tooltip: buildEpicDarkTooltip({
        trigger: 'axis',
        formatter: (params) => {
          const p = Array.isArray(params) ? params[0] : params
          const st = visible[p?.dataIndex]
          if (!st) return ''
          const line1 = isHours
            ? `${st.hoursFormatted} · ${fmtNum(st.hoursPct)}% (${st.count} tareas)`
            : `${fmtNum(st.pct)}% · ${st.count} tareas`
          return `<strong>${resolveCleanAxisStatusName(st)}</strong><br/>${line1}`
        }
      }),
      xAxis: {
        id: 'kpi06-tot-x',
        show: true,
        type: 'category',
        boundaryGap: type === 'bar',
        data: labels,
        axisLine: { lineStyle: { color: '#1c2b48' } },
        axisTick: { show: false },
        axisLabel: { color: '#94a3b8', fontSize: 9.5, interval: 0, hideOverlap: true }
      },
      yAxis: {
        id: 'kpi06-tot-y',
        show: true,
        type: 'value',
        max: (v) => Math.max(1, Math.ceil((v.max || 5) * 1.22)),
        splitNumber: 4,
        splitLine: { lineStyle: { color: 'rgba(28, 43, 72, 0.55)', type: 'dashed' } },
        axisLabel: { color: '#64748b', fontSize: 10, formatter: fmtAxis }
      },
      series: [
        type === 'bar'
          ? {
              id: 'kpi06-main',
              name: 'Etapa',
              type: 'bar',
              universalTransition: true,
              barMaxWidth: 24,
              label: {
      show: true,
      valueAnimation: false,
                position: 'top',
                color: '#f8fafc',
                fontSize: 10.5,
                fontWeight: 700,
                formatter: (p) =>
                  Number(p.value) > 0
                    ? isPct
                      ? `${fmtNum(p.value)}% (${p.data?.count})`
                      : `${fmtVal(p.value)} (${fmtNum(p.data?.pct || 0)}%)`
                    : ''
              },
              labelLayout: { hideOverlap: true },
              data: dataPoints
            }
          : {
              id: 'kpi06-main',
              name: 'Total por Etapa',
              type: 'line',
              universalTransition: true,
              smooth: 0.44,
              symbol: 'circle',
              symbolSize: 7,
              label: {
      show: true,
      valueAnimation: false,
                position: 'top',
                distance: 5,
                color: '#e2e8f0',
                fontSize: 10,
                fontWeight: 600,
                formatter: (p) => (Number(p.value) > 0 ? fmtVal(p.value) : '')
              },
              labelLayout: { hideOverlap: true },
              lineStyle: { width: 2.8, color: '#0ea5e9' },
              areaStyle: { color: makeVerticalAreaGradient('#0ea5e9', 0.38, 0.02) },
              data: dataPoints
            }
      ]
    }
  }
})

function onKpi06CanvasSelect(payload) {
  if (chartTypeByKpi.workState === 'donut') {
    const ik = payload?.itemKey
    if (ik && orderedWorkflowStatuses.value.some((st) => st.key === ik)) {
      toggleWorkStatusSeries(ik)
    }
    return
  }
  if (kpi06SeriesSplit.value === 'types' && payload?.seriesKey) {
    if (kpi06TypeChips.value.some((c) => c.key === payload.seriesKey)) {
      toggleKpi06TypeChip(payload.seriesKey)
    }
  } else if (payload?.itemKey) {
    if (orderedWorkflowStatuses.value.some((st) => st.key === payload.itemKey)) {
      toggleWorkStatusSeries(payload.itemKey)
    }
  }
}

// ============================================================================
// SECCIÓN 3.A2 — Cuellos de Botella por Dificultad
// ============================================================================
const COMP_SERIES_DEFS = Object.freeze([
  { key: 'Alta', label: 'Difícil (Alta)', shortLabel: 'Alta', color: '#f97316' },
  { key: 'Media', label: 'Media', shortLabel: 'Media', color: '#eab308' },
  { key: 'Baja', label: 'Fácil (Baja)', shortLabel: 'Baja', color: '#10b981' },
  {
    key: 'Sin estimar',
    label: 'NAD (No asignado por el Dev)',
    shortLabel: 'NAD',
    color: '#0ea5e9',
    isNad: true
  }
])

const QUEUE_SERIES_Colors = Object.freeze(['#D97706', '#22C55E', '#14B8A6'])

const bottleneckFilterChips = computed(() => {
  const mode = unitModes.bottleneckChart
  const isHours = isHoursModeActive.value && mode === 'hours'
  const isPct = mode === 'pct' && !isHours

  if (bottleneckAxisMode.value === 'queues') {
    return (kpi03View.value.stages || []).map((st, idx) => {
      const suffix = isHours
        ? `${st.hoursFormatted || '0h 00m'} (${st.count})`
        : isPct
          ? `${fmtNum(st.pctOfSprint)}% (${st.count})`
          : mode === 'days'
            ? `${fmtNum(st.avgDays)}d (${st.count})`
            : `${st.count}`
      return {
        key: st.key,
        rawLabel: st.label,
        label: `${st.label} · ${suffix}`,
        count: st.count,
        color: QUEUE_SERIES_Colors[idx % QUEUE_SERIES_Colors.length],
        isNad: false,
        active: !hiddenBottleneckSeriesKeys.value.includes(st.key)
      }
    })
  }

  const allTasks = kpi02View.value.allTasks || []
  const hoursUniverse = kpi02View.value.allHoursTasks || allTasks
  const totAll = Math.max(1, allTasks.length)
  const withCounts = COMP_SERIES_DEFS.map((cd) => {
    const subset = allTasks.filter((t) => (t.complexity || 'Sin estimar') === cd.key)
    const hrsSubset = isHours
      ? hoursUniverse.filter((t) => (t.complexity || 'Sin estimar') === cd.key)
      : []
    const hrsMs = isHours ? hrsSubset.reduce((a, t) => a + resolveOwnTaskNetMs(t), 0) : 0
    return {
      ...cd,
      count: subset.length,
      pct: Math.round((subset.length / totAll) * 1000) / 10,
      hrsFormatted: isHours ? formatHoursFromMs(hrsMs) : ''
    }
  })
  const present = withCounts.filter((c) => c.count > 0)
  const list = present.length > 0 ? present : withCounts
  return list.map((cd) => {
    const suffix = isHours
      ? `${cd.hrsFormatted} (${cd.count})`
      : isPct
        ? `${fmtNum(cd.pct)}% (${cd.count})`
        : `${cd.count}`
    return {
      key: cd.key,
      rawLabel: cd.shortLabel,
      fullLabel: cd.label,
      label: `${cd.shortLabel} · ${suffix}`,
      count: cd.count,
      color: cd.color,
      isNad: Boolean(cd.isNad || cd.key === 'Sin estimar'),
      active: !hiddenBottleneckSeriesKeys.value.includes(cd.key)
    }
  })
})

function setBottleneckDimension(nextDim) {
  if (bottleneckAxisMode.value === nextDim) return
  bottleneckAxisMode.value = nextDim
  hiddenBottleneckSeriesKeys.value = []
}

function toggleBottleneckChip(key) {
  const allKeys = bottleneckFilterChips.value.map((c) => c.key)
  toggleKeyInHiddenList(hiddenBottleneckSeriesKeys, key, allKeys)
}

function resetBottleneckChips() {
  hiddenBottleneckSeriesKeys.value = []
}

const bottleneckCompactChartModel = computed(() => {
  const type = chartTypeByKpi.bottleneck
  const mode = unitModes.bottleneckChart
  const isHours = isHoursModeActive.value && mode === 'hours'
  const dim = bottleneckAxisMode.value
  const stages = kpi03View.value.stages || []
  const allTasks = kpi02View.value.allTasks || []
  const hoursUniverse = kpi02View.value.allHoursTasks || allTasks

  if (allTasks.length === 0 && stages.every((s) => s.count === 0)) {
    return { hasData: false, option: {} }
  }

  const fmtVal = (v) => {
    if (isHours) return formatHoursFromMs(Number(v || 0) * 60_000)
    if (mode === 'days') return `${fmtNum(v)}d`
    if (mode === 'pct') return `${fmtNum(v)}%`
    return `${Math.round(Number(v) || 0)}`
  }

  const fmtAxis = (v) => {
    if (isHours) return `${Math.round(Number(v || 0) / 60)}h`
    if (mode === 'days') return `${Math.round(Number(v) * 10) / 10}d`
    if (mode === 'pct') return `${Math.round(Number(v) || 0)}%`
    return `${Math.round(Number(v) || 0)}`
  }

  if (dim === 'queues') {
    const visStages = stages
      .map((st, idx) => ({ st, color: QUEUE_SERIES_Colors[idx % QUEUE_SERIES_Colors.length] }))
      .filter((x) => !hiddenBottleneckSeriesKeys.value.includes(x.st.key))

    if (visStages.length === 0) return { hasData: false, option: {} }

    const qVals = visStages.map(({ st }) =>
      isHours
        ? st.hoursMinutes || 0
        : mode === 'days'
          ? st.avgDays || 0
          : mode === 'pct'
            ? st.pctOfSprint || 0
            : st.count || 0
    )

    if (type === 'donut') {
      const activeSt = visStages
        .map((x, idx) => ({ ...x, val: Number(qVals[idx] || 0) }))
        .filter((x) => x.val > 0 || x.st.count > 0)

      const slicesData = activeSt.map(({ st, color, val }) => ({
        name: st.label,
        value: Number(val || 0),
        rawCount: st.count,
        hoursText: isHours ? st.hoursFormatted : '',
        daysText: mode === 'days' ? `${fmtNum(st.avgDays)}d` : '',
        itemKey: st.key,
        itemStyle: { color }
      }))

      return {
        hasData: slicesData.length > 0,
        option: {
          color: activeSt.map((x) => x.color),
          animationDuration: 850,
          animationDurationUpdate: 500,
          animationEasingUpdate: 'cubicOut',
          title: { show: false },
          xAxis: [],
          yAxis: [],
          legend: buildClassicBottomLegend(),
          tooltip: buildEpicDarkTooltip({
            trigger: 'item',
            formatter: (p) => {
              if (p?.data?.itemKey === 'empty') {
                const cnt = Number(p?.data?.rawCount || 0)
                const noun = cnt === 1 ? 'tarea' : 'tareas'
                if (cnt > 0 && mode === 'days') {
                  return `<strong>Sin fechas en CSV</strong><br/>0d · <strong>${cnt} ${noun}</strong> (métrica incompleta)`
                }
                if (cnt > 0 && isHours) {
                  return `<strong>Sin horas en CSV</strong><br/>0h 00m · <strong>${cnt} ${noun}</strong> (métrica incompleta)`
                }
                return `<strong>Sin tareas</strong><br/>0 tareas en revisión`
              }
              const entry = activeSt[p?.dataIndex]
              if (!entry) return p?.name || ''
              const { st } = entry
              const noun = st.count === 1 ? 'tarea' : 'tareas'
              const detail = isHours
                ? `${st.hoursFormatted || '0h 00m'} · <strong>${fmtNum(p.percent)}%</strong> (${st.count} ${noun})`
                : mode === 'days'
                  ? `${fmtNum(st.avgDays)}d espera media · <strong>${fmtNum(p.percent)}%</strong> (${st.count} ${noun})`
                  : `${st.count} ${noun} · <strong>${fmtNum(p.percent)}%</strong> (${fmtNum(st.avgDays)}d media)`
              return `<strong>${st.label}</strong><br/>${detail}`
            }
          }),
          series: [
            buildClassicSolidPieSeries({
              id: 'bn-queues-pie',
              name: 'Colas en Revisión',
              radius: '62%',
              center: ['50%', '50%'],
              unitMode: mode,
              isHours,
              data: slicesData
            })
          ]
        }
      }
    }

    return {
      hasData: true,
      option: {
        color: visStages.map((x) => x.color),
        animationDuration: 850,
        animationDurationUpdate: 500,
        animationEasingUpdate: 'cubicOut',
        title: { show: false },
        legend: [],
        grid: { top: 28, left: 42, right: 20, bottom: 26 },
        tooltip: buildEpicDarkTooltip({
          trigger: 'axis',
          valueFormatter: (v) => fmtVal(v)
        }),
        xAxis: {
          id: 'bn-q-x',
          show: true,
          type: 'category',
          boundaryGap: type === 'bar',
          data: visStages.map((x) => x.st.label),
          axisLine: { lineStyle: { color: '#1c2b48' } },
          axisTick: { show: false },
          axisLabel: { color: '#94a3b8', fontSize: 10 }
        },
        yAxis: {
          id: 'bn-q-y',
          show: true,
          type: 'value',
          max: (v) => Math.max(1, Math.ceil((v.max || 5) * 1.22)),
          splitNumber: 4,
          splitLine: { lineStyle: { color: 'rgba(28, 43, 72, 0.55)', type: 'dashed' } },
          axisLabel: { color: '#64748b', fontSize: 10, formatter: fmtAxis }
        },
        series: [
          type === 'bar'
            ? {
                id: 'bn-queues',
                type: 'bar',
                universalTransition: true,
                barMaxWidth: 28,
                label: {
                  show: true,
                  valueAnimation: false,
                  position: 'top',
                  color: '#f8fafc',
                  fontSize: 10.5,
                  fontWeight: 700,
                  formatter: (p) =>
                    Number(p.value) > 0
                      ? mode === 'pct'
                        ? `${fmtNum(p.value)}% (${p.data?.cnt})`
                        : `${fmtVal(p.value)} (${fmtNum(p.data?.pct || 0)}%)`
                      : ''
                },
                labelLayout: { hideOverlap: true },
                data: visStages.map(({ st, color }, idx) => ({
                  value: qVals[idx],
                  cnt: st.count,
                  pct: st.pctOfSprint || 0,
                  itemKey: st.key,
                  itemStyle: { color, borderRadius: [5, 5, 0, 0] }
                }))
              }
            : {
                id: 'bn-queues',
                type: 'line',
                universalTransition: true,
                smooth: 0.44,
                symbol: 'circle',
                symbolSize: 7,
                label: {
                  show: true,
                  valueAnimation: false,
                  position: 'top',
                  distance: 5,
                  color: '#e2e8f0',
                  fontSize: 10,
                  fontWeight: 600,
                  formatter: (p) => (Number(p.value) > 0 ? fmtVal(p.value) : '')
                },
                labelLayout: { hideOverlap: true },
                lineStyle: { width: 2.8, color: '#f59e0b' },
                areaStyle: { color: makeVerticalAreaGradient('#f59e0b', 0.38, 0.02) },
                data: visStages.map(({ st }, idx) => ({ value: qVals[idx], itemKey: st.key }))
              }
        ]
      }
    }
  }

  const phases = [
    { key: 'por hacer', label: 'Por Hacer', match: ['por hacer'] },
    { key: 'en progreso', label: 'En Prog.', match: ['en progreso', 'pausado', 'bloqueado', 'rechazado'] },
    { key: 'en revision', label: 'En Rev.', match: ['en revision'] },
    { key: 'pr aprobado', label: 'PR Aprob.', match: ['pr aprobado'] },
    { key: 'listo para qa', label: 'Listo QA', match: ['listo para qa', 'en qa'] },
    { key: 'aprobado', label: 'Aprobado', match: ['aprobado'] }
  ]

  const visibleComps = bottleneckFilterChips.value.filter((c) => c.active)
  if (visibleComps.length === 0) return { hasData: false, option: {} }

  if (type === 'donut') {
    const compSlices = visibleComps
      .map((cd) => {
        const subset = allTasks.filter((t) => (t.complexity || 'Sin estimar') === cd.key)
        const hrsSubset = isHours
          ? hoursUniverse.filter((t) => (t.complexity || 'Sin estimar') === cd.key)
          : subset
        const hrsMs = hrsSubset.reduce((a, t) => a + resolveOwnTaskNetMs(t), 0)
        const hrsMin = Math.round(hrsMs / 60_000)
        const daysArr = subset
          .map((t) => t.waitDays ?? t.buildDays)
          .filter((d) => typeof d === 'number' && Number.isFinite(d))
        const avgD =
          daysArr.length > 0
            ? Math.round((daysArr.reduce((a, b) => a + b, 0) / daysArr.length) * 10) / 10
            : 0
        const pct = allTasks.length > 0 ? Math.round((subset.length / allTasks.length) * 1000) / 10 : 0
        return {
          ...cd,
          count: subset.length,
          pct,
          avgD,
          hrsMs,
          val: isHours ? hrsMin : mode === 'days' ? (Number.isFinite(avgD) ? avgD : 0) : mode === 'pct' ? pct : subset.length
        }
      })
      .filter((x) => x.count > 0 || x.val > 0)

    const slicesData = compSlices.map((c) => ({
      name: c.rawLabel,
      value: Number(c.val || 0),
      rawCount: c.count,
      hoursText: isHours ? formatHoursFromMs(c.hrsMs) : '',
      daysText: mode === 'days' ? `${fmtNum(c.avgD)}d` : '',
      itemKey: c.key,
      itemStyle: { color: c.color }
    }))

    return {
      hasData: compSlices.length > 0,
      option: {
        color: compSlices.map((c) => c.color),
        animationDuration: 850,
        animationDurationUpdate: 500,
        animationEasingUpdate: 'cubicOut',
        title: { show: false },
        xAxis: [],
        yAxis: [],
        legend: buildClassicBottomLegend(),
        tooltip: buildEpicDarkTooltip({
          trigger: 'item',
          formatter: (p) => {
            if (p?.data?.itemKey === 'empty') {
              const cnt = Number(p?.data?.rawCount || 0)
              const noun = cnt === 1 ? 'tarea' : 'tareas'
              if (cnt > 0 && mode === 'days') {
                return `<strong>Sin fechas en CSV</strong><br/>0d · <strong>${cnt} ${noun}</strong> (métrica incompleta)`
              }
              if (cnt > 0 && isHours) {
                return `<strong>Sin horas en CSV</strong><br/>0h 00m · <strong>${cnt} ${noun}</strong> (métrica incompleta)`
              }
              return `<strong>Sin tareas</strong><br/>0 tareas en el corte actual`
            }
            const c = compSlices[p?.dataIndex]
            if (!c) return p?.name || ''
            const title =
              c.key === 'Sin estimar' || c.isNad
                ? 'NAD (No asignado por el Dev)'
                : c.fullLabel || c.rawLabel
            const noun = c.count === 1 ? 'tarea' : 'tareas'
            const detail = isHours
              ? `${formatHoursFromMs(c.hrsMs)} · <strong>${fmtNum(p.percent)}%</strong> (${c.count} ${noun})`
              : mode === 'days'
                ? `${fmtNum(c.avgD)}d · <strong>${fmtNum(p.percent)}%</strong> (${c.count} ${noun})`
                : `${c.count} ${noun} · <strong>${fmtNum(c.pct)}%</strong> del Sprint (${fmtNum(c.avgD)}d)`
            return `<strong>${title}</strong><br/>${detail}`
          }
        }),
        series: [
          buildClassicSolidPieSeries({
            id: 'bn-comp-pie',
            name: 'Dificultad',
            radius: '62%',
            center: ['50%', '50%'],
            unitMode: mode,
            isHours,
            data: slicesData
          })
        ]
      }
    }
  }

  const denomAll = Math.max(1, allTasks.length)
  const multiSeries = visibleComps.map((cd) => {
    const seriesDisplayName =
      cd.key === 'Sin estimar' || cd.isNad ? 'NAD (No asignado por el Dev)' : cd.rawLabel
    const cells = phases.map((ph) => {
      const cellTasks = allTasks.filter(
        (t) => ph.match.includes(t.statusKey) && (t.complexity || 'Sin estimar') === cd.key
      )
      const cnt = cellTasks.length
      const pct = Math.round((cnt / denomAll) * 1000) / 10
      if (isHours) {
        const hrsTasks = hoursUniverse.filter(
          (t) => ph.match.includes(t.statusKey) && (t.complexity || 'Sin estimar') === cd.key
        )
        return {
          val: Math.round(hrsTasks.reduce((a, t) => a + resolveOwnTaskNetMs(t), 0) / 60_000),
          cnt,
          pct
        }
      }
      if (cnt === 0) return { val: 0, cnt: 0, pct: 0 }
      if (mode === 'days') {
        const dList = cellTasks
          .map((t) => t.waitDays ?? t.buildDays)
          .filter((d) => typeof d === 'number' && Number.isFinite(d))
        const avg =
          dList.length > 0
            ? Math.round((dList.reduce((a, b) => a + b, 0) / dList.length) * 10) / 10
            : 0
        return { val: avg, cnt, pct }
      }
      return { val: mode === 'pct' ? pct : cnt, cnt, pct }
    })

    return type === 'bar'
      ? {
          id: `bn-bar-${cd.key}`,
          name: seriesDisplayName,
          type: 'bar',
          universalTransition: true,
          barMaxWidth: 16,
          barGap: '15%',
          label: {
            show: true,
            valueAnimation: false,
            position: 'top',
            color: '#f8fafc',
            fontSize: 10,
            fontWeight: 700,
            formatter: (p) =>
              Number(p.value) > 0
                ? mode === 'pct'
                  ? `${fmtNum(p.value)}% (${p.data?.cnt})`
                  : `${fmtVal(p.value)} (${fmtNum(p.data?.pct || 0)}%)`
                : ''
          },
          labelLayout: { hideOverlap: true },
          itemStyle: { color: cd.color, borderRadius: [4, 4, 0, 0] },
          emphasis: { focus: 'series' },
          data: cells.map((c) => ({ value: c.val, cnt: c.cnt, pct: c.pct, seriesKey: cd.key }))
        }
      : {
          id: `bn-line-${cd.key}`,
          name: seriesDisplayName,
          type: 'line',
          universalTransition: true,
          smooth: 0.44,
          symbol: 'circle',
          symbolSize: 7,
          label: {
            show: true,
            valueAnimation: false,
            position: 'top',
            distance: 5,
            color: '#e2e8f0',
            fontSize: 10,
            fontWeight: 600,
            formatter: (p) => (Number(p.value) > 0 ? fmtVal(p.value) : '')
          },
          labelLayout: { hideOverlap: true },
          lineStyle: { width: 2.5, color: cd.color },
          itemStyle: { color: cd.color, borderColor: '#0d1424', borderWidth: 1.5 },
          areaStyle: { color: makeVerticalAreaGradient(cd.color, 0.34, 0.02) },
          emphasis: { focus: 'series', scale: 1.35 },
          data: cells.map((c) => ({ value: c.val, cnt: c.cnt, pct: c.pct, seriesKey: cd.key }))
        }
  })

  return {
    hasData: true,
    option: {
      color: visibleComps.map((c) => c.color),
      animationDuration: 850,
      animationDurationUpdate: 500,
      animationEasingUpdate: 'cubicOut',
      title: { show: false },
      legend: [],
      grid: { top: 28, left: 42, right: 20, bottom: 26 },
      tooltip: buildEpicDarkTooltip({
        trigger: 'axis',
        valueFormatter: (val) => fmtVal(val)
      }),
      xAxis: {
        id: 'bn-c-x',
        show: true,
        type: 'category',
        boundaryGap: type === 'bar',
        data: phases.map((p) => p.label),
        axisLine: { lineStyle: { color: '#1c2b48' } },
        axisTick: { show: false },
        axisLabel: { color: '#94a3b8', fontSize: 10, interval: 0 }
      },
      yAxis: {
        id: 'bn-c-y',
        show: true,
        type: 'value',
        max: (v) => Math.max(1, Math.ceil((v.max || 5) * 1.22)),
        splitNumber: 4,
        splitLine: { lineStyle: { color: 'rgba(28, 43, 72, 0.55)', type: 'dashed' } },
        axisLabel: { color: '#64748b', fontSize: 10, formatter: fmtAxis }
      },
      series: multiSeries
    }
  }
})

function onBottleneckCanvasSelect(payload) {
  const key =
    chartTypeByKpi.bottleneck === 'donut'
      ? payload?.itemKey
      : payload?.seriesKey || payload?.itemKey || payload?.seriesName
  if (key && bottleneckFilterChips.value.some((c) => c.key === key)) {
    toggleBottleneckChip(key)
  }
}

// ============================================================================
// SECCIÓN 3.B — Reparto del Sprint por Tipo y Etapa (Panorámica 12 cols)
// ============================================================================
const anexoABaseCategories = computed(() =>
  anexoADimension.value === 'types'
    ? [
        { key: 'epicMilestone', label: 'Épica', fullLabel: 'Épica', isNad: false, color: '#0ea5e9', matchTask: (t) => t.typeKey === 'epicMilestone' },
        { key: 'userStory', label: 'Historia', fullLabel: 'Historia', isNad: false, color: '#84cc16', matchTask: (t) => t.typeKey === 'userStory' },
        { key: 'technicalTask', label: 'Incertidumbres', fullLabel: 'Incertidumbres', isNad: false, color: '#f59e0b', matchTask: (t) => t.typeKey === 'technicalTask' },
        { key: 'bugError', label: 'Bug / Error', fullLabel: 'Bug / Error', isNad: false, color: '#f43f5e', matchTask: (t) => t.typeKey === 'bugError' }
      ]
    : [
        { key: 'Alta', label: 'Alta', fullLabel: 'Alta', isNad: false, color: '#f97316', matchTask: (t) => (t.complexity || 'Sin estimar') === 'Alta' },
        { key: 'Media', label: 'Media', fullLabel: 'Media', isNad: false, color: '#eab308', matchTask: (t) => (t.complexity || 'Sin estimar') === 'Media' },
        { key: 'Baja', label: 'Baja', fullLabel: 'Baja', isNad: false, color: '#10b981', matchTask: (t) => (t.complexity || 'Sin estimar') === 'Baja' },
        { key: 'Sin estimar', label: 'NAD', fullLabel: 'NAD (No asignado por el Dev)', isNad: true, color: '#0ea5e9', matchTask: (t) => (t.complexity || 'Sin estimar') === 'Sin estimar' }
      ]
)

const anexoAFilterChips = computed(() => {
  const allTasks = kpi02View.value.allTasks || []
  const hoursUniverse = kpi02View.value.allHoursTasks || allTasks
  const totAll = Math.max(1, allTasks.length)
  const isHours = isHoursModeActive.value && unitModes.anexoA === 'hours'
  const isPct = unitModes.anexoA === 'pct' && !isHours

  return anexoABaseCategories.value.map((c) => {
    const subset = allTasks.filter(c.matchTask)
    const cnt = subset.length
    const pct = Math.round((cnt / totAll) * 1000) / 10
    const hrsSubset = isHours ? hoursUniverse.filter(c.matchTask) : []
    const hrsMs = isHours ? hrsSubset.reduce((a, t) => a + resolveOwnTaskNetMs(t), 0) : 0
    const suffix = isHours
      ? `${formatHoursFromMs(hrsMs)} (${cnt})`
      : isPct
        ? `${fmtNum(pct)}% (${cnt})`
        : `${cnt}`
    return {
      key: c.key,
      rawLabel: c.label,
      fullLabel: c.fullLabel || c.label,
      label: `${c.label} · ${suffix}`,
      count: cnt,
      color: c.color,
      isNad: Boolean(c.isNad || c.key === 'Sin estimar'),
      active: !hiddenAnexoASeriesKeys.value.includes(c.key)
    }
  })
})

function setAnexoADimensionMode(nextDim) {
  if (anexoADimension.value === nextDim) return
  anexoADimension.value = nextDim
  hiddenAnexoASeriesKeys.value = []
}

function toggleAnexoAChip(key) {
  const allKeys = anexoABaseCategories.value.map((c) => c.key)
  toggleKeyInHiddenList(hiddenAnexoASeriesKeys, key, allKeys)
}

function resetAnexoAChips() {
  hiddenAnexoASeriesKeys.value = []
}

const anexoAChartModel = computed(() => {
  const allTasks = kpi02View.value.allTasks || []
  const hoursUniverse = kpi02View.value.allHoursTasks || allTasks
  const uMode = unitModes.anexoA
  const isHours = isHoursModeActive.value && uMode === 'hours'
  const isPct = uMode === 'pct' && !isHours

  if (allTasks.length === 0) {
    return { hasData: false, activePhaseLabel: 'Todo el Sprint', option: {} }
  }

  const phases = [
    { key: 'por hacer', label: 'Por Hacer', match: ['por hacer'] },
    { key: 'en progreso', label: 'En Prog.', match: ['en progreso', 'pausado', 'bloqueado', 'rechazado'] },
    { key: 'en revision', label: 'En Rev.', match: ['en revision'] },
    { key: 'pr aprobado', label: 'PR Aprob.', match: ['pr aprobado'] },
    { key: 'listo para qa', label: 'Listo QA', match: ['listo para qa', 'en qa'] },
    { key: 'aprobado', label: 'Aprobado', match: ['aprobado'] }
  ]

  const visibleCats = anexoABaseCategories.value.filter(
    (c) => !hiddenAnexoASeriesKeys.value.includes(c.key)
  )
  if (visibleCats.length === 0) {
    return { hasData: false, activePhaseLabel: 'Todo el Sprint', option: {} }
  }

  const totalSprintCount = Math.max(1, allTasks.length)

  const measureSubset = (subset, hrsSubset = subset) => {
    if (isHours) {
      return Math.round(hrsSubset.reduce((acc, t) => acc + resolveOwnTaskNetMs(t), 0) / 60_000)
    }
    if (isPct) {
      return Math.round((subset.length / totalSprintCount) * 1000) / 10
    }
    return subset.length
  }

  const fmtVal = (v) => {
    if (isHours) return formatHoursFromMs(Number(v || 0) * 60_000)
    if (isPct) return `${fmtNum(v)}%`
    return `${Math.round(Number(v) || 0)}`
  }

  const lineMatrix = visibleCats.map((cat) => {
    const cells = phases.map((ph) => {
      const subset = allTasks.filter((t) => ph.match.includes(t.statusKey) && cat.matchTask(t))
      const hrsSubset = isHours
        ? hoursUniverse.filter((t) => ph.match.includes(t.statusKey) && cat.matchTask(t))
        : subset
      return {
        val: measureSubset(subset, hrsSubset),
        cnt: subset.length,
        hrsMs: isHours ? hrsSubset.reduce((a, t) => a + resolveOwnTaskNetMs(t), 0) : 0
      }
    })
    return { ...cat, cells }
  })

  const hoveredIdx =
    typeof anexoAHoveredStatusIdx.value === 'number' &&
    anexoAHoveredStatusIdx.value >= 0 &&
    anexoAHoveredStatusIdx.value < phases.length
      ? anexoAHoveredStatusIdx.value
      : null

  const activePhaseLabel = hoveredIdx !== null ? phases[hoveredIdx].label : 'Todo el Sprint'

  const pieRawSlices = visibleCats.map((cat, cIdx) => {
    if (hoveredIdx !== null) {
      const cell = lineMatrix[cIdx].cells[hoveredIdx]
      return {
        name: cat.label,
        fullName: cat.fullLabel || cat.label,
        value: cell.val,
        rawCount: cell.cnt,
        hrsMs: cell.hrsMs,
        key: cat.key,
        color: cat.color
      }
    }
    const globalTasks = allTasks.filter(cat.matchTask)
    const globalHrsTasks = isHours ? hoursUniverse.filter(cat.matchTask) : globalTasks
    const hrsMs = isHours ? globalHrsTasks.reduce((a, t) => a + resolveOwnTaskNetMs(t), 0) : 0
    return {
      name: cat.label,
      fullName: cat.fullLabel || cat.label,
      value: measureSubset(globalTasks, globalHrsTasks),
      rawCount: globalTasks.length,
      hrsMs,
      key: cat.key,
      color: cat.color
    }
  })

  const pieSum = pieRawSlices.reduce((a, s) => a + Number(s.value || 0), 0)
  const pieRawCountSum = pieRawSlices.reduce((a, s) => a + Number(s.rawCount || 0), 0)
  const hasPositivePieSlice = pieSum > 0

  const emptyAnexoTitle = isHours
    ? hoveredIdx !== null
      ? 'Sin horas en etapa'
      : hiddenAnexoASeriesKeys.value.length > 0
        ? 'Sin horas en filtro'
        : 'Sin horas en CSV'
    : hoveredIdx !== null
      ? 'Sin datos en etapa'
      : 'Sin datos en filtro'

  const emptyAnexoSubtitle = isHours
    ? pieRawCountSum > 0
      ? `0h 00m (${pieRawCountSum} ${pieRawCountSum === 1 ? 'tarea' : 'tareas'})`
      : `0h 00m · ${activePhaseLabel}`
    : hoveredIdx !== null
      ? `0 tareas · ${activePhaseLabel}`
      : '0 tareas en filtro activo'

  const pieData = hasPositivePieSlice
    ? pieRawSlices
        .filter((s) => s.value > 0)
        .map((s) => ({
          name: s.name,
          fullName: s.fullName,
          value: Number(s.value || 0),
          rawCount: s.rawCount,
          hoursText: isHours ? formatHoursFromMs(s.hrsMs) : '',
          itemKey: s.key,
          itemStyle: { color: s.color }
        }))
    : [
        {
          name: emptyAnexoTitle,
          value: 1,
          rawCount: pieRawCountSum,
          customSecondLine: emptyAnexoSubtitle,
          itemKey: 'empty',
          color: '#334155',
          itemStyle: {
            color: '#334155',
            borderColor: '#475569',
            borderWidth: 1,
            borderRadius: 5,
            shadowBlur: 0,
            shadowColor: 'transparent'
          }
        }
      ]

  return {
    hasData: true,
    activePhaseLabel,
    option: {
      color: visibleCats.map((c) => c.color),
      animationDuration: 850,
      animationDurationUpdate: 500,
      animationEasingUpdate: 'cubicOut',
      title: { show: false },
      legend: buildClassicBottomLegend({ left: '2%' }),
      tooltip: buildEpicDarkTooltip({
        trigger: 'axis',
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params]
          const stageLabel = list[0]?.axisValueLabel || activePhaseLabel
          const lines = [`<strong>Etapa: ${stageLabel}</strong>`]
          for (const item of list) {
            if (!item) continue
            const rc = Number(item?.data?.rawCount ?? 0)
            const noun = rc === 1 ? 'tarea' : 'tareas'
            const valFormatted = fmtVal(item?.value)
            const countExtra = isHours || isPct ? ` <span style="color:#94a3b8">(${rc} ${noun})</span>` : ` <span style="color:#94a3b8">${noun}</span>`
            lines.push(
              `<span style="color:${item.color}">●</span> <span style="color:#e2e8f0">${item.seriesName}:</span> <strong style="color:#ffffff">${valFormatted}</strong>${countExtra}`
            )
          }
          return lines.join('<br/>')
        }
      }),
      grid: {
        left: '41%',
        right: '3%',
        top: '13%',
        bottom: '13%'
      },
      xAxis: {
        id: 'ana-x',
        type: 'category',
        boundaryGap: false,
        data: phases.map((p) => p.label),
        axisLine: { lineStyle: { color: '#1c2b48' } },
        axisTick: { show: false },
        axisLabel: { color: '#94a3b8', fontSize: 10.5, interval: 0 }
      },
      yAxis: {
        id: 'ana-y',
        type: 'value',
        max: (v) => Math.max(1, Math.ceil((v.max || 5) * 1.22)),
        splitNumber: 4,
        splitLine: { lineStyle: { color: 'rgba(28, 43, 72, 0.55)', type: 'dashed' } },
        axisLabel: {
          color: '#64748b',
          fontSize: 10,
          formatter: (v) =>
            isHours ? `${Math.round(v / 60)}h` : isPct ? `${Math.round(v)}%` : `${Math.round(v)}`
        }
      },
      series: [
        buildClassicSolidPieSeries({
          id: 'anexo-a-pie',
          name: activePhaseLabel,
          radius: '66%',
          center: ['20%', '51%'],
          unitMode: uMode,
          isHours,
          tooltip: buildEpicDarkTooltip({
            trigger: 'item',
            formatter: (p) => {
              if (p.data?.itemKey === 'empty') {
                return `<strong>${emptyAnexoTitle}</strong> (${activePhaseLabel})<br/><span style="color:#cbd5e1">${emptyAnexoSubtitle}</span>`
              }
              const title =
                p.data?.itemKey === 'Sin estimar'
                  ? 'NAD (No asignado por el Dev)'
                  : p.data?.fullName || p.name
              const hrsExtra = isHours && p.data?.hoursText ? ` · ${p.data.hoursText}` : ''
              return `<strong>${title}</strong> (${activePhaseLabel})<br/>${fmtNum(p.percent)}% · <strong>${p.data?.rawCount ?? 0}</strong> tareas${hrsExtra}`
            }
          }),
          data: pieData
        }),
        ...lineMatrix.map((cat) => ({
          id: `anexo-a-line-${cat.key}`,
          name: cat.key === 'Sin estimar' || cat.isNad ? 'NAD (No asignado por el Dev)' : cat.label,
          type: 'line',
          smooth: 0.42,
          symbol: 'circle',
          symbolSize: 7,
          label: {
            show: true,
            valueAnimation: false,
            position: 'top',
            distance: 5,
            color: '#e2e8f0',
            fontSize: 10,
            fontWeight: 600,
            formatter: (p) => (Number(p.value) > 0 ? fmtVal(p.value) : '')
          },
          labelLayout: { hideOverlap: true },
          lineStyle: { width: 2.6, color: cat.color },
          itemStyle: { color: cat.color, borderColor: '#0d1424', borderWidth: 1.5 },
          areaStyle: { color: makeVerticalAreaGradient(cat.color, 0.22, 0.01) },
          emphasis: { focus: 'series', scale: 1.35 },
          data: cat.cells.map((c) => ({
            value: c.val,
            rawCount: c.cnt,
            seriesKey: cat.key
          }))
        }))
      ]
    }
  }
})

function onAnexoAAxisPointer(event) {
  const info = event?.axesInfo?.[0]
  if (info && typeof info.value === 'number' && info.value !== anexoAHoveredStatusIdx.value) {
    anexoAHoveredStatusIdx.value = info.value
  }
}

function onAnexoAHoverOut() {
  anexoAHoveredStatusIdx.value = null
}

function onAnexoACanvasSelect(payload) {
  const key = payload?.seriesType === 'pie' ? payload?.itemKey : payload?.seriesKey
  if (key && anexoAFilterChips.value.some((c) => c.key === key)) {
    toggleAnexoAChip(key)
  }
}

// ============================================================================
// SECCIÓN 4.1 — KPI 08: Avance Individual por Persona (Doble dato visible)
// ============================================================================
const KPI08_DEV_COLOR_PALETTE = Object.freeze([
  { base: '#0284c7', bright: '#0ea5e9' }, // 0: Sky Blue
  { base: '#65a30d', bright: '#84cc16' }, // 1: Lime Green
  { base: '#ca8a04', bright: '#eab308' }, // 2: Gold
  { base: '#0d9488', bright: '#14b8a6' }, // 3: Teal / Turquoise
  { base: '#7e22ce', bright: '#a855f7' }, // 4: Purple
  { base: '#e11d48', bright: '#fb7185' }, // 5: Coral / Rose Pink
  { base: '#059669', bright: '#10b981' }, // 6: Emerald
  { base: '#ea580c', bright: '#fb923c' }, // 7: Vibrant Orange
  { base: '#4338ca', bright: '#818cf8' }  // 8: Indigo
])

function resolveDevProgressTierColors(dev, explicitIdx = -1) {
  if (dev?.isUnassignedCard) return { base: '#475569', bright: '#64748b' }
  const allDevs = orderedKpi08Developers.value || []
  const foundIdx =
    explicitIdx >= 0
      ? explicitIdx
      : allDevs.findIndex((item) => item.key === dev?.key)
  const paletteIdx = foundIdx >= 0 ? foundIdx : 0
  return KPI08_DEV_COLOR_PALETTE[paletteIdx % KPI08_DEV_COLOR_PALETTE.length]
}

const kpi08FilterChips = computed(() => {
  const devs = orderedKpi08Developers.value || []
  const mode = unitModes.devColumn
  const isHours = isHoursModeActive.value && mode === 'hours'
  return devs.map((d, idx) => {
    const tier = resolveDevProgressTierColors(d, idx)
    const parts = String(d.name || '').trim().split(/\s+/)
    const shortName = d.isUnassignedCard
      ? 'Sin asignar'
      : parts.length > 1
        ? `${parts[0]} ${parts[1][0]}.`
        : parts[0]
    const valStr = isHours
      ? d.formattedHours
      : mode === 'count'
        ? `${d.approvedCount}/${d.totalTasks}`
        : mode === 'days'
          ? d.avgBuildDays !== null
            ? `${fmtNum(d.avgBuildDays)}d`
            : '0d'
          : `${fmtNum(d.progressPct)}%`
    return {
      key: d.key,
      shortName,
      valStr,
      label: `${shortName} · ${valStr}`,
      fullName: d.isUnassignedCard ? 'Sin asignar' : d.name,
      isNad: false,
      color: tier.bright,
      active: !hiddenKpi08DevKeys.value.includes(d.key)
    }
  })
})

function toggleKpi08DevChip(devKey) {
  const allKeys = (orderedKpi08Developers.value || []).map((d) => d.key)
  toggleKeyInHiddenList(hiddenKpi08DevKeys, devKey, allKeys)
}

function resetKpi08DevChips() {
  hiddenKpi08DevKeys.value = []
}

const kpi08ChartModel = computed(() => {
  const allDevs = orderedKpi08Developers.value || []
  const visibleDevs = allDevs.filter((d) => !hiddenKpi08DevKeys.value.includes(d.key))
  const mode = unitModes.devColumn
  const isHours = isHoursModeActive.value && mode === 'hours'
  const isHoriz = kpi08ChartOrientation.value === 'horizontal'

  if (visibleDevs.length === 0) {
    return { hasData: false, option: {} }
  }

  const maxHoursMin = Math.max(
    0,
    ...visibleDevs.map((d) => Math.round((Number(d.netHoursMs) || 0) / 60_000))
  )
  const hasAnyHours = isHours && maxHoursMin > 0

  const measureDev = (d) => {
    if (isHours) {
      return Math.round((d.netHoursMs || 0) / 60_000)
    }
    if (mode === 'count') return Number(d.totalTasks || 0)
    if (mode === 'days') return Math.round(Number(d.avgBuildDays || 0) * 10) / 10
    return Math.round(Number(d.progressPct || 0) * 10) / 10
  }

  // Doble dato relevante siempre visible al extremo derecho (Sección 3.2)
  const formatDevBarLabel = (d) => {
    const noun = d.totalTasks === 1 ? 'tarea' : 'tareas'
    if (isHours) {
      const hTxt = (d.netHoursMs || 0) > 0 ? d.formattedHours : '0h'
      return `${hTxt} · ${fmtNum(d.progressPct)}% (${d.totalTasks} ${noun})`
    }
    if (mode === 'count') {
      return `${d.approvedCount}/${d.totalTasks} ${noun} · ${fmtNum(d.progressPct)}%`
    }
    if (mode === 'days') {
      const dTxt = d.avgBuildDays !== null ? `${fmtNum(d.avgBuildDays)}d` : '0d'
      return `${dTxt} · ${fmtNum(d.progressPct)}% (${d.totalTasks}t)`
    }
    return `${fmtNum(d.progressPct)}% · ${d.totalTasks} ${noun}`
  }

  const formatAxisVal = (v) => {
    if (isHours) return `${Math.round(Number(v || 0) / 60)}h`
    if (mode === 'days') return `${Math.round(Number(v || 0))}d`
    if (mode === 'pct' && !isHours) return `${Math.round(Number(v || 0))}%`
    return `${Math.round(Number(v || 0))}`
  }

  const barData = visibleDevs.map((d) => {
    const tier = resolveDevProgressTierColors(d)
    const tasks = d.tasks || []
    const blockedOrPaused = tasks.filter((t) =>
      ['bloqueado', 'pausado', 'rechazado'].includes(t.statusKey)
    ).length
    const inProgOnly = tasks.filter((t) => t.statusKey === 'en progreso').length
    const isZeroHoursStub = isHours && hasAnyHours && (d.netHoursMs || 0) <= 0
    const displayMetaName = d.isUnassignedCard ? 'Sin asignar' : d.name

    return {
      name: d.isUnassignedCard ? 'Sin asignar' : d.name,
      value: measureDev(d),
      itemKey: d.key,
      rightLabel: formatDevBarLabel(d),
      devMeta: {
        name: displayMetaName,
        isUnassigned: Boolean(d.isUnassignedCard),
        progressPct: d.progressPct,
        totalTasks: d.totalTasks,
        approved: d.approvedCount || 0,
        qa: d.qaCount || 0,
        prRev: d.prRevCount || 0,
        inProg: inProgOnly,
        blocked: blockedOrPaused,
        formattedHours: d.formattedHours,
        avgBuildDays: d.avgBuildDays
      },
      itemStyle: isZeroHoursStub
        ? {
            color: 'rgba(100, 116, 139, 0.28)',
            borderColor: 'rgba(148, 163, 184, 0.45)',
            borderWidth: 1,
            borderType: 'dashed',
            borderRadius: isHoriz ? [0, 6, 6, 0] : [6, 6, 0, 0]
          }
        : {
            color: isHoriz
              ? makeHorizontalBarGradient(tier.base, tier.bright)
              : makeVerticalBarGradient(tier.base, tier.bright),
            borderRadius: isHoriz ? [0, 6, 6, 0] : [6, 6, 0, 0]
          }
    }
  })

  const shortColName = (fullName) => {
    if (fullName === 'Sin responsable' || fullName === 'Sin asignar' || fullName === 'NAD') {
      return 'Sin asignar'
    }
    const parts = String(fullName || '').trim().split(/\s+/)
    return parts.length > 1 ? `${parts[0]} ${parts[1][0]}.` : parts[0]
  }

  const formatDevHoursAndDaysTooltipLine = (m) => {
    const hasDays =
      m.avgBuildDays !== null &&
      m.avgBuildDays !== undefined &&
      Number(m.avgBuildDays) > 0
    const daysTxt = hasDays ? `${fmtNum(m.avgBuildDays)}d` : '0d (sin fechas en CSV)'
    if (isHoursModeActive.value) {
      const hrsTxt = m.formattedHours || '0h 00m'
      return `<br/>Horas: <strong>${hrsTxt}</strong> · Días: <strong>${daysTxt}</strong>`
    }
    if (mode === 'days') {
      return `<br/>Días: <strong>${daysTxt}</strong>`
    }
    return ''
  }

  const resolveDevTasksLabel = (m) => {
    const norm = String(m?.name || '').trim().toLowerCase()
    return m?.isUnassigned || norm === 'sin asignar' || norm === 'sin responsable' || norm === 'nad'
      ? 'Tareas sin asignar'
      : 'Tareas asignadas'
  }

  if (kpi08ChartOrientation.value === 'pie') {
    const pieSlices = visibleDevs.map((d) => {
      const tier = resolveDevProgressTierColors(d)
      const val = Number(measureDev(d) || 0)
      const displayMetaName = d.isUnassignedCard ? 'Sin asignar' : d.name
      return {
        name: d.isUnassignedCard ? 'Sin asignar' : shortColName(d.name),
        fullName: displayMetaName,
        value: val,
        rawCount: d.totalTasks,
        customSecondLine: formatDevBarLabel(d),
        itemKey: d.key,
        devMeta: {
          name: displayMetaName,
          isUnassigned: Boolean(d.isUnassignedCard),
          progressPct: d.progressPct,
          totalTasks: d.totalTasks,
          approved: d.approvedCount || 0,
          qa: d.qaCount || 0,
          prRev: d.prRevCount || 0,
          inProg: (d.tasks || []).filter((t) => t.statusKey === 'en progreso').length,
          blocked: (d.tasks || []).filter((t) =>
            ['bloqueado', 'pausado', 'rechazado'].includes(t.statusKey)
          ).length,
          formattedHours: d.formattedHours,
          avgBuildDays: d.avgBuildDays
        },
        itemStyle: { color: tier.bright }
      }
    })

    const totalPiePositive = pieSlices.reduce(
      (acc, s) => acc + Math.max(0, Number(s.value || 0)),
      0
    )
    const totalPieRawTasks = pieSlices.reduce(
      (acc, s) => acc + Number(s.rawCount || 0),
      0
    )
    const isKpi08IncompleteMetric =
      totalPiePositive <= 0 && totalPieRawTasks > 0 && (mode === 'days' || isHours)

    return {
      hasData: pieSlices.length > 0,
      option: {
        color: isKpi08IncompleteMetric
          ? ['#f59e0b']
          : pieSlices.map((s) => s.itemStyle.color),
        animationDuration: 750,
        animationDurationUpdate: 480,
        animationEasingUpdate: 'cubicInOut',
        title: { show: false },
        xAxis: [],
        yAxis: [],
        legend: buildClassicBottomLegend(),
        tooltip: buildEpicDarkTooltip({
          trigger: 'item',
          ...(isKpi08IncompleteMetric
            ? { borderColor: 'rgba(245, 158, 11, 0.65)' }
            : {}),
          formatter: (p) => {
            if (p?.data?.itemKey === 'empty') {
              const cnt = Number(p?.data?.rawCount || 0)
              const noun = cnt === 1 ? 'tarea' : 'tareas'
              if (cnt > 0 && mode === 'days') {
                return `<span style="color:#fbbf24;font-weight:700">⚠️ Sin fechas en CSV</span><br/><span style="color:#fde68a">0d</span> · <strong>${cnt} ${noun}</strong> <span style="color:#cbd5e1">(métrica incompleta)</span>`
              }
              if (cnt > 0 && isHours) {
                return `<span style="color:#fbbf24;font-weight:700">⚠️ Sin horas en CSV</span><br/><span style="color:#fde68a">0h 00m</span> · <strong>${cnt} ${noun}</strong> <span style="color:#cbd5e1">(métrica incompleta)</span>`
              }
              return `<strong>Sin tareas</strong><br/>0 tareas en el corte actual`
            }
            const m = p?.data?.devMeta
            if (!m) return p?.name || ''
            const timeExtraLine = formatDevHoursAndDaysTooltipLine(m)
            return [
              `<strong>${m.name}</strong> · <span style="color:#38bdf8;font-weight:700">${fmtNum(m.progressPct)}% avance</span>`,
              `${resolveDevTasksLabel(m)}: <strong>${m.totalTasks}</strong> (${fmtNum(p.percent)}% del gráfico)${timeExtraLine}`,
              `<span style="color:#10b981">● Aprob.: ${m.approved}</span> · <span style="color:#14b8a6">● QA: ${m.qa}</span> · <span style="color:#22c55e">● Rev./PR: ${m.prRev}</span>`,
              `<span style="color:#eab308">● En Curso: ${m.inProg}</span> · <span style="color:#ec4899">● Detenidas: ${m.blocked}</span>`
            ].join('<br/>')
          }
        }),
        series: [
          buildClassicSolidPieSeries({
            id: 'kpi08-pie',
            name: 'Avance Individual',
            radius: ['40%', '61%'],
            center: ['50%', '50%'],
            unitMode: mode,
            isHours,
            data: pieSlices
          })
        ]
      }
    }
  }

  const categoryAxis = {
    id: isHoriz ? 'kpi08-cat-h' : 'kpi08-cat-v',
    type: 'category',
    inverse: isHoriz,
    boundaryGap: true,
    data: visibleDevs.map((d) =>
      d.isUnassignedCard ? 'Sin asignar' : isHoriz ? d.name : shortColName(d.name)
    ),
    axisLine: { lineStyle: { color: '#1c2b48' } },
    axisTick: { show: false },
    axisLabel: {
      color: '#e2e8f0',
      fontSize: isHoriz ? 11 : 10,
      fontWeight: 600,
      interval: 0,
      rotate: !isHoriz && visibleDevs.length > 5 ? 16 : 0
    }
  }

  const valueAxis = {
    id: isHoriz ? 'kpi08-val-h' : 'kpi08-val-v',
    type: 'value',
    inverse: false,
    max:
      mode === 'pct' && !isHours
        ? (v) => Math.min(100, Math.max(25, Math.ceil((v.max || 20) * 1.18)))
        : (v) => Math.max(1, Math.ceil((v.max || 5) * 1.24)),
    splitNumber: 4,
    splitLine: { lineStyle: { color: 'rgba(28, 43, 72, 0.5)', type: 'dashed' } },
    axisLabel: {
      color: '#64748b',
      fontSize: 10,
      formatter: formatAxisVal
    }
  }

  return {
    hasData: true,
    option: {
      color: visibleDevs.map((d) => resolveDevProgressTierColors(d).bright),
      animationDuration: 850,
      animationDurationUpdate: 500,
      animationEasingUpdate: 'cubicOut',
      title: { show: false },
      legend: [],
      grid: isHoriz
        ? { top: 8, bottom: 18, left: 8, right: isHours ? 168 : 132, containLabel: true }
        : { top: 28, bottom: 24, left: 38, right: 16, containLabel: true },
      tooltip: buildEpicDarkTooltip({
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params) => {
          const p = Array.isArray(params) ? params[0] : params
          const m = p?.data?.devMeta
          if (!m) return ''
          const timeExtraLine = formatDevHoursAndDaysTooltipLine(m)
          return [
            `<strong>${m.name}</strong> · <span style="color:#38bdf8;font-weight:700">${fmtNum(m.progressPct)}% avance</span>`,
            `${resolveDevTasksLabel(m)}: <strong>${m.totalTasks}</strong>${timeExtraLine}`,
            `<span style="color:#10b981">● Aprob.: ${m.approved}</span> · <span style="color:#14b8a6">● QA: ${m.qa}</span> · <span style="color:#d97706">● Rev./PR: ${m.prRev}</span>`,
            `<span style="color:#eab308">● En Curso: ${m.inProg}</span> · <span style="color:#ec4899">● Detenidas: ${m.blocked}</span>`
          ].join('<br/>')
        }
      }),
      xAxis: isHoriz ? valueAxis : categoryAxis,
      yAxis: isHoriz ? categoryAxis : valueAxis,
      series: [
        {
          id: isHoriz ? 'kpi08-bars-h' : 'kpi08-bars-v',
          name: 'Avance Individual',
          type: 'bar',
          universalTransition: false,
          barMaxWidth: isHoriz ? 16 : 26,
          showBackground: true,
          backgroundStyle: {
            color: 'rgba(30, 41, 59, 0.45)',
            borderRadius: isHoriz ? [0, 6, 6, 0] : [6, 6, 0, 0]
          },
          emphasis: {
            focus: 'self',
            itemStyle: {
              shadowBlur: 18,
              shadowColor: 'rgba(14, 165, 233, 0.45)'
            }
          },
          label: {
            show: true,
            valueAnimation: false,
            position: isHoriz ? 'right' : 'top',
            distance: 6,
            color: '#f8fafc',
            fontSize: 10.5,
            fontWeight: 700,
            fontFamily: "'Space Grotesk', ui-monospace, monospace",
            formatter: (p) => p.data?.rightLabel || ''
          },
          labelLayout: { hideOverlap: true },
          data: barData
        }
      ]
    }
  }
})

function onKpi08CanvasSelect(payload) {
  if (payload?.itemKey) {
    toggleKpi08DevChip(payload.itemKey)
  }
}

// ============================================================================
// SECCIÓN 4.2 — Carrera de Avance por Persona (6 Etapas Reales con ▶ Reproducir)
// ============================================================================
const CARRERA_STAGES = Object.freeze([
  { key: 'inicio', label: 'Inicio', match: [] },
  { key: 'por_hacer', label: 'Por Hacer', match: ['por hacer'] },
  { key: 'en_curso', label: 'En Curso', match: ['en progreso', 'pausado', 'bloqueado', 'rechazado'] },
  { key: 'en_revision', label: 'En Revisión', match: ['en revision'] },
  { key: 'pr_aprobado', label: 'PR Aprob.', match: ['pr aprobado'] },
  { key: 'listo_qa', label: 'Listo / QA', match: ['listo para qa', 'en qa', 'aprobado'] }
])

const carreraDynamicSubtitle = computed(() => {
  const uMode = unitModes.devWorkload
  if (isHoursModeActive.value && uMode === 'hours') {
    return 'Acumulación de horas efectivas por integrante desde las fases iniciales hasta entrega'
  }
  if (uMode === 'count') {
    return 'Volumen acumulado de entregables por integrante según su madurez de avance'
  }
  return 'Progresión del cumplimiento acumulado de cada integrante a través de las fases del ciclo'
})

const carreraPersonRows = computed(() => {
  const devs = orderedKpi08Developers.value || []
  return devs.map((d, idx) => {
    const tasks = d.tasks || []
    const totTasks = Math.max(0, Number(d.totalTasks || tasks.length || 0))
    const color = resolveDevProgressTierColors(d, idx).bright
    const parts = String(d.name || '').trim().split(/\s+/)
    const shortName = d.isUnassignedCard
      ? 'Sin asignar'
      : parts.length > 1
        ? `${parts[0]} ${parts[1][0]}.`
        : parts[0]

    // Acumulación progresiva en las 6 etapas: ['Inicio', 'Por Hacer', 'En Curso', 'En Revisión', 'PR Aprob.', 'Listo / QA']
    let cumCount = 0
    let cumWeightedPctSum = 0
    let cumHoursMs = 0

    const stagePoints = CARRERA_STAGES.map((st, sIdx) => {
      if (sIdx === 0) {
        return {
          count: 0,
          pct: 0,
          hoursMs: 0,
          hoursMin: 0
        }
      }
      const matched = tasks.filter((t) => st.match.includes(t.statusKey))
      cumCount += matched.length
      cumWeightedPctSum += matched.reduce((acc, t) => acc + Number(t.progressPct || 0), 0)
      if (isHoursModeActive.value) {
        cumHoursMs += matched.reduce((acc, t) => acc + resolveSharedTaskNetMs(t), 0)
      }

      // En la última etapa ('Listo / QA') cerramos exactamente en el valor real consolidado del integrante
      const isFinalStage = sIdx === CARRERA_STAGES.length - 1
      const pointCount = isFinalStage ? totTasks : cumCount
      const pointPct = isFinalStage
        ? Math.round(Number(d.progressPct || 0) * 10) / 10
        : totTasks > 0
          ? Math.round((cumWeightedPctSum / totTasks) * 10) / 10
          : 0
      const targetNetMs = Number(d.netHoursMs || 0)
      const pointHoursMs = isFinalStage
        ? targetNetMs
        : targetNetMs > 0
          ? Math.min(targetNetMs, cumHoursMs)
          : cumHoursMs

      return {
        count: pointCount,
        pct: pointPct,
        hoursMs: pointHoursMs,
        hoursMin: Math.round(pointHoursMs / 60_000)
      }
    })

    const finalPt = stagePoints[stagePoints.length - 1]
    return {
      key: d.key,
      name: d.isUnassignedCard ? 'Sin asignar' : d.name,
      shortName,
      isNad: false,
      color,
      totalTasks: totTasks,
      progressPct: finalPt.pct,
      netHoursMs: finalPt.hoursMs,
      formattedHours: isHoursModeActive.value ? formatHoursFromMs(finalPt.hoursMs) : '0h 00m',
      stagePoints
    }
  })
})

const workloadSemaphoreChips = computed(() => {
  const rows = carreraPersonRows.value
  const uMode = unitModes.devWorkload
  const isHours = isHoursModeActive.value && uMode === 'hours'
  const isPct = uMode === 'pct' && !isHours

  return rows.map((r) => {
    const valStr = isHours
      ? r.formattedHours
      : isPct
        ? `${fmtNum(r.progressPct)}%`
        : `${r.totalTasks}`
    return {
      key: r.key,
      label: `${r.shortName} · ${valStr}`,
      fullName: r.name,
      isNad: false,
      color: r.color,
      active: !hiddenWorkloadStateKeys.value.includes(r.key)
    }
  })
})

function toggleWorkloadStateChip(devKey) {
  const allKeys = carreraPersonRows.value.map((r) => r.key)
  toggleKeyInHiddenList(hiddenWorkloadStateKeys, devKey, allKeys)
}

function resetWorkloadStateChips() {
  hiddenWorkloadStateKeys.value = []
}

function replayCarreraChart() {
  carreraReplayKey.value += 1
}

const personWorkloadChartModel = computed(() => {
  const allRows = carreraPersonRows.value
  const visibleRows = allRows.filter((r) => !hiddenWorkloadStateKeys.value.includes(r.key))
  const uMode = unitModes.devWorkload
  const isHours = isHoursModeActive.value && uMode === 'hours'
  const isPct = uMode === 'pct' && !isHours

  if (visibleRows.length === 0) {
    return { hasData: false, option: {} }
  }

  const formatVal = (v) => {
    if (isHours) return formatHoursFromMs(Number(v || 0) * 60_000)
    if (isPct) return `${fmtNum(v)}%`
    return `${Math.round(Number(v) || 0)}`
  }

  const lineSeries = visibleRows.map((r) => {
    const finalLabelVal = isHours
      ? r.formattedHours
      : isPct
        ? `${fmtNum(r.progressPct)}%`
        : `${r.totalTasks} ${r.totalTasks === 1 ? 'tarea' : 'tareas'}`

    const points = r.stagePoints.map((pt) => {
      const yVal = isHours ? pt.hoursMin : isPct ? pt.pct : pt.count
      return {
        value: yVal,
        seriesKey: r.key,
        personRow: r,
        ptMeta: pt
      }
    })

    return {
      id: `carrera-line-${r.key}`,
      name: r.name,
      type: 'line',
      smooth: 0.42,
      symbol: 'circle',
      symbolSize: 6,
      animationDuration: 1600,
      animationEasing: 'cubicOut',
      lineStyle: {
        width: 3,
        color: r.color
      },
      itemStyle: {
        color: r.color,
        borderColor: '#0d1424',
        borderWidth: 1.5
      },
      areaStyle: {
        color: makeVerticalAreaGradient(r.color, 0.14, 0.01)
      },
      emphasis: {
        focus: 'series',
        scale: 1.3
      },
      endLabel: {
        show: true,
        valueAnimation: false,
        distance: 8,
        color: r.color,
        fontSize: 10.5,
        fontWeight: 700,
        fontFamily: "'Space Grotesk', ui-monospace, monospace",
        formatter: () => `${r.shortName} · ${finalLabelVal}`
      },
      labelLayout: {
        moveOverlap: 'shiftY'
      },
      data: points
    }
  })

  return {
    hasData: true,
    option: {
      color: visibleRows.map((r) => r.color),
      animation: true,
      animationDuration: 1600,
      animationEasing: 'cubicOut',
      animationDurationUpdate: 480,
      animationEasingUpdate: 'cubicInOut',
      title: { show: false },
      legend: [],
      grid: {
        top: 14,
        bottom: 24,
        left: 10,
        right: isHours ? 132 : 118,
        containLabel: true
      },
      tooltip: buildEpicDarkTooltip({
        trigger: 'axis',
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params]
          const stageName = list[0]?.axisValueLabel || ''
          const lines = [`<strong>Etapa: ${stageName}</strong>`]
          for (const item of list) {
            const r = item?.data?.personRow
            const valTxt = formatVal(item?.value)
            const extra =
              r && !isPct
                ? ` (${fmtNum(r.progressPct)}% total)`
                : r
                  ? ` (${r.totalTasks}t)`
                  : ''
            lines.push(
              `<span style="color:${item.color}">●</span> ${item.seriesName}: <strong>${valTxt}</strong>${extra}`
            )
          }
          return lines.join('<br/>')
        }
      }),
      xAxis: {
        id: 'carrera-x',
        type: 'category',
        boundaryGap: false,
        data: CARRERA_STAGES.map((s) => s.label),
        axisLine: { lineStyle: { color: '#1c2b48' } },
        axisTick: { show: false },
        axisLabel: {
          color: '#cbd5e1',
          fontSize: 10.5,
          fontWeight: 600,
          interval: 0
        }
      },
      yAxis: {
        id: 'carrera-y',
        type: 'value',
        max: isPct
          ? (v) => Math.min(100, Math.max(25, Math.ceil((v.max || 20) * 1.15)))
          : (v) => Math.max(1, Math.ceil((v.max || 5) * 1.18)),
        splitNumber: 4,
        splitLine: { lineStyle: { color: 'rgba(28, 43, 72, 0.5)', type: 'dashed' } },
        axisLabel: {
          color: '#64748b',
          fontSize: 10,
          formatter: (v) =>
            isHours
              ? `${Math.round(Number(v || 0) / 60)}h`
              : isPct
                ? `${Math.round(Number(v || 0))}%`
                : `${Math.round(Number(v || 0))}`
        }
      },
      series: lineSeries
    }
  }
})

function onWorkloadCanvasSelect(payload) {
  if (payload?.seriesKey) {
    toggleWorkloadStateChip(payload.seriesKey)
  }
}
</script>

<template>
  <div
    class="bento-theme-scope w-full max-w-none space-y-5"
    :style="themeCssVars"
    @click.capture="onCaptureCardClick"
  >
    <!-- ==================================================================== -->
    <!-- CINTA DELGADA DE CONTROL: CORTE APP WEB (SI APLICA) Y ENTREGABLES    -->
    <!-- ==================================================================== -->
    <div
      ref="subNavBarRef"
      class="epic-exec-card !py-1.5 !px-3 text-[11px] flex flex-wrap items-center justify-between gap-2"
    >
      <div class="flex items-center gap-2 flex-wrap" @click.stop>
        <div
          v-if="isWebSquadContext"
          class="flex items-center gap-2 flex-wrap text-[11px]"
          @click.stop
        >
          <span class="inline-flex items-center gap-1.5 rounded-md border border-sky-400/35 bg-[#090D16] px-2 py-0.5 font-kpi font-semibold text-white">
            <Calendar class="h-3 w-3 text-sky-400 shrink-0" />
            <span>Corte{{ sprintPeriodCutLabel ? ` · ${sprintPeriodCutLabel}` : '' }}</span>
          </span>

          <div class="inline-flex items-center gap-1">
            <input
              v-model="dateFilterFrom"
              type="date"
              class="rounded border border-white/[0.08] bg-[#090D16] px-1.5 py-0.5 text-[10.5px] font-kpi text-slate-200 focus:border-sky-400 focus:outline-none"
              aria-label="Fecha inicial"
              title="Desde (recorte opcional)"
            />
            <span class="text-slate-500">—</span>
            <input
              v-model="dateFilterTo"
              type="date"
              class="rounded border border-white/[0.08] bg-[#090D16] px-1.5 py-0.5 text-[10.5px] font-kpi text-slate-200 focus:border-sky-400 focus:outline-none"
              aria-label="Fecha final"
              title="Hasta (recorte opcional)"
            />
          </div>

          <button
            v-if="hasActiveDateFilter"
            type="button"
            class="cursor-pointer inline-flex items-center gap-1 rounded border border-lime-400/45 bg-lime-400/15 px-2 py-0.5 text-[10.5px] font-semibold text-lime-300 hover:bg-lime-400/25 transition-colors"
            @click.stop="clearDateWindowFilter"
          >
            <RotateCcw class="h-3 w-3 shrink-0" />
            <span>Todo el Sprint</span>
          </button>

          <button
            type="button"
            class="cursor-pointer inline-flex items-center gap-1.5 rounded border border-sky-400/35 bg-[#162137] hover:bg-[#1e2c48] px-2 py-0.5 text-[10.5px] font-kpi font-semibold tabular-nums text-sky-300 transition-colors"
            title="Ver auditoría detallada de Horas Netas y Carry-Over"
            @click.stop="openKpiModal('kpi04_hours')"
          >
            <Clock class="h-3 w-3 text-sky-400 shrink-0" />
            <span>Horas Netas: <strong class="text-white">{{ kpi04View.totalHoursFormatted }}</strong></span>
            <span class="text-slate-400">· Carry: {{ kpi04View.carryOverFormatted }} ↗</span>
          </button>
        </div>

        <span v-else class="text-[11px] font-medium tracking-normal text-slate-400">
          Resumen ejecutivo del ciclo activo · Indicadores ponderados y trazabilidad oficial ClickUp
        </span>
      </div>

      <div class="flex items-center gap-3 flex-wrap" @click.stop>
        <button
          v-if="isWebSquadContext && sortedMonthlyConsolidationMonths.length > 0"
          type="button"
          class="cursor-pointer inline-flex items-center gap-1 rounded border border-sky-400/45 bg-sky-500/10 px-2 py-0.5 text-[10.5px] font-kpi font-bold text-sky-300 hover:bg-sky-500/20 transition-colors"
          @click.stop="openMonthlyConsolidationModal"
        >
          <Clock class="h-3 w-3 shrink-0" />
          <span>{{ monthlyConsolidationButtonLabel }}</span>
        </button>

        <span class="text-[11px] text-slate-300 tabular-nums">
          Entregables:
          <strong class="font-kpi text-white">{{ totalDeliverableTasks }}</strong>
          tareas evaluables
        </span>
      </div>
    </div>

    <!-- ==================================================================== -->
    <!-- SECCIÓN 1 · INDICADORES EJECUTIVOS GENERALES (SIN TRANSITIONGROUP)   -->
    <!-- ==================================================================== -->
    <section
      aria-label="Sección 1 · Indicadores Ejecutivos Generales"
      class="space-y-2 epic-section-fade"
      :class="isAnyTipActive(['kpi01', 'kpi02', 'kpi03_top', 'kpi04', 'kpi04_hours']) ? 'relative z-[90]' : 'relative z-10'"
    >
      <div class="flex items-center justify-between gap-2 px-0.5">
        <span class="text-xs sm:text-sm font-kpi font-extrabold uppercase tracking-[0.09em] text-slate-200">
          SECCIÓN 1 · INDICADORES EJECUTIVOS GENERALES
        </span>
      </div>

      <div
        class="grid grid-cols-1 sm:grid-cols-2 gap-4 items-stretch"
        :class="isHoursModeActive ? 'lg:grid-cols-5' : 'lg:grid-cols-4'"
        @dragover.prevent
        @drop.prevent="onDropCard('sec1', dragOverPanelId, $event)"
      >
        <template v-for="topId in topKpisOrder" :key="topId">
          <!-- KPI 01: Avance General del Sprint -->
          <article
            v-if="topId === 'kpi01'"
            role="button"
            tabindex="0"
            data-dnd-id="kpi01"
            :draggable="armedDragId === 'kpi01'"
            @dragstart="onDragStartCard('sec1', 'kpi01', $event)"
            @dragover.prevent="onDragOverCard('sec1', 'kpi01', $event)"
            @dragleave="onDragLeaveCard('kpi01', $event)"
            @drop.prevent="onDropCard('sec1', 'kpi01', $event)"
            @dragend="onDragEndCard"
            class="epic-exec-card !p-3.5 relative cursor-pointer flex flex-col justify-between min-h-[158px]"
            :class="[
              isAnyTipActive(['kpi01']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'kpi01'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi01'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
            @click="openKpiModal('kpi01')"
            @keydown.enter="openKpiModal('kpi01')"
          >
            <div>
              <div
                class="flex items-center justify-between gap-2 mb-1.5"
                @click.stop
              >
                <div class="inline-flex items-center gap-1.5">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 transition-colors"
                    aria-hidden="true"
                    @mouseenter="armHandleDrag('kpi01')"
                    @mouseleave="disarmHandleDrag('kpi01')"
                    @mousedown="armHandleDrag('kpi01')"
                    @mouseup="disarmHandleDrag('kpi01')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>
                  <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#162137] border border-white/[0.06] text-[10.5px] font-semibold font-kpi text-slate-300">
                    <TrendingUp class="w-3 h-3 text-sky-400 shrink-0" />
                    <span>KPI 01</span>
                  </span>
                </div>
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-0.5 rounded bg-[#162137] hover:bg-[#1e2c48] border border-white/[0.06] px-2 py-0.5 text-[10.5px] font-semibold text-slate-200 shrink-0 transition-colors"
                  @click.stop="openKpiModal('kpi01')"
                >
                  <span>Meta 100%</span>
                  <ArrowUpRight class="h-3 w-3 text-sky-400" />
                </button>
              </div>

              <div
                data-exec-tip-container
                class="relative inline-flex items-center gap-1.5"
                @mouseenter="onTipMouseEnter('kpi01')"
                @mouseleave="onTipMouseLeave('kpi01')"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                  :aria-expanded="isTipOpen('kpi01') ? 'true' : 'false'"
                  @click.stop="toggleTipPin('kpi01')"
                >
                  <h3
                    class="text-[13.5px] font-semibold tracking-normal leading-tight transition-colors"
                    :class="isTipOpen('kpi01') ? 'text-sky-300' : 'text-white group-hover/kpitip:text-sky-300'"
                  >
                    Avance General del Sprint
                  </h3>
                  <span
                    class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border transition-colors shrink-0"
                    :class="
                      isTipPinned('kpi01')
                        ? 'bg-sky-400 text-slate-950 border-sky-300 shadow-[0_0_8px_rgba(14,165,233,0.5)]'
                        : isTipOpen('kpi01')
                          ? 'bg-sky-500/20 text-sky-300 border-sky-400/60'
                          : 'bg-[#0d1424] text-slate-400 border-white/15 group-hover/kpitip:text-sky-300'
                    "
                  >
                    <Info class="w-2.5 h-2.5" />
                  </span>
                </button>

                <div
                  v-show="isTipOpen('kpi01')"
                  role="dialog"
                  aria-label="KPI 01 Guía Ejecutiva"
                  class="absolute left-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                  :class="isTipPinned('kpi01') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                  @click.stop
                >
                  <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="text-[10.5px] font-bold font-kpi text-sky-300 uppercase tracking-wider">KPI 01 · Avance General</span>
                      <span
                        class="rounded px-1.5 py-0.5 text-[9px] font-semibold border whitespace-nowrap"
                        :class="isTipPinned('kpi01') ? 'bg-sky-500/20 text-sky-200 border-sky-400/45' : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'"
                      >
                        {{ isTipPinned('kpi01') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                      </span>
                    </div>
                    <button
                      v-if="isTipPinned('kpi01')"
                      type="button"
                      class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded text-slate-400 hover:text-white hover:bg-white/10"
                      @click.stop="closeTip('kpi01')"
                    >
                      <X class="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                    <p class="text-slate-200">
                      <strong class="text-sky-300">Qué mide:</strong> El porcentaje real de cumplimiento del Sprint ponderado según la madurez de cada entregable (contabilizando tanto cierres definitivos como el avance real en desarrollo, revisión y calidad).
                    </p>
                    <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                      <strong class="text-lime-300">Lectura Directiva:</strong> Refleja la salud global del compromiso actual. Un porcentaje alineado al calendario confirma entregas a tiempo; un rezago alerta riesgo de desfase en la salida a producción.
                    </p>
                  </div>
                </div>
              </div>

              <div class="flex items-center flex-wrap gap-2 mt-1.5">
                <span class="text-2xl font-extrabold font-kpi text-sky-400 tracking-normal tabular-nums leading-none">
                  {{ animatedTopDisplay.kpi01Main }}
                </span>
                <span
                  v-if="isHoursModeActive"
                  class="inline-flex items-center gap-1 rounded-md border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10.5px] font-kpi font-bold text-sky-200 tabular-nums"
                  title="Total de horas registradas en el Sprint"
                >
                  <Clock class="w-3 h-3 text-sky-300 shrink-0" />
                  <span>{{ kpi04View.totalHoursFormatted }}</span>
                </span>
                <span v-else class="text-xs font-medium tracking-normal text-slate-400 tabular-nums">
                  de {{ kpi01View.totalCount }} tareas
                </span>
              </div>

              <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#182235] my-2">
                <div
                  class="h-full rounded-full bg-sky-400 epic-kpi-progress-bar"
                  :style="{ width: `${Math.min(100, Math.max(0, kpi01View.weightedPct)) * animatedTopDisplay.barScale}%` }"
                />
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="cursor-pointer min-w-0 bg-[#152036]/90 border border-white/[0.06] hover:border-sky-400/45 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                @click.stop="openKpiModal('kpi01', { subFilterLabel: 'Aprobadas (100%)' })"
              >
                <span class="block text-slate-300 font-medium tracking-normal">Terminadas (100%)</span>
                <strong class="block text-xs font-bold font-kpi text-white tabular-nums mt-0.5">
                  {{ fmtNum(kpi01CompletedPct) }}% ({{ kpi01View.completedCount }})
                </strong>
              </button>
              <button
                type="button"
                class="cursor-pointer min-w-0 bg-[#152036]/90 border border-white/[0.06] hover:border-sky-400/45 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                @click.stop="openKpiModal('kpi01', { subFilterLabel: 'Activas (> 0%)' })"
              >
                <span class="block text-slate-300 font-medium tracking-normal">En marcha</span>
                <strong class="block text-xs font-bold font-kpi text-white tabular-nums mt-0.5">{{ kpi01View.activeCount }}/{{ kpi01View.totalCount }}</strong>
              </button>
            </div>
          </article>

          <!-- KPI 02: Trabajo Terminado y Listo -->
          <article
            v-else-if="topId === 'kpi02'"
            role="button"
            tabindex="0"
            data-dnd-id="kpi02"
            :draggable="armedDragId === 'kpi02'"
            @dragstart="onDragStartCard('sec1', 'kpi02', $event)"
            @dragover.prevent="onDragOverCard('sec1', 'kpi02', $event)"
            @dragleave="onDragLeaveCard('kpi02', $event)"
            @drop.prevent="onDropCard('sec1', 'kpi02', $event)"
            @dragend="onDragEndCard"
            class="epic-exec-card !p-3.5 relative cursor-pointer flex flex-col justify-between min-h-[158px]"
            :class="[
              isAnyTipActive(['kpi02']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'kpi02'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi02'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
            @click="openKpiModal('kpi02')"
            @keydown.enter="openKpiModal('kpi02')"
          >
            <div>
              <div
                class="flex items-center justify-between gap-2 mb-1.5"
                @click.stop
              >
                <div class="inline-flex items-center gap-1.5">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 transition-colors"
                    aria-hidden="true"
                    @mouseenter="armHandleDrag('kpi02')"
                    @mouseleave="disarmHandleDrag('kpi02')"
                    @mousedown="armHandleDrag('kpi02')"
                    @mouseup="disarmHandleDrag('kpi02')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>
                  <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#162137] border border-white/[0.06] text-[10.5px] font-semibold font-kpi text-slate-300">
                    <CheckCircle2 class="w-3 h-3 text-lime-400 shrink-0" />
                    <span>KPI 02</span>
                  </span>
                </div>

                <div class="inline-flex items-center gap-0.5 rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10.5px] font-semibold">
                  <button
                    v-if="isHoursModeActive"
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                    :class="unitModes.kpi02Card === 'hours' ? 'bg-lime-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                    @click.stop="unitModes.kpi02Card = 'hours'"
                  >
                    Horas
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                    :class="unitModes.kpi02Card === 'pct' ? 'bg-lime-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                    @click.stop="unitModes.kpi02Card = 'pct'"
                  >
                    %
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                    :class="unitModes.kpi02Card === 'count' ? 'bg-lime-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                    @click.stop="unitModes.kpi02Card = 'count'"
                  >
                    Cant.
                  </button>
                </div>
              </div>

              <div
                data-exec-tip-container
                class="relative inline-flex items-center gap-1.5"
                @mouseenter="onTipMouseEnter('kpi02')"
                @mouseleave="onTipMouseLeave('kpi02')"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                  :aria-expanded="isTipOpen('kpi02') ? 'true' : 'false'"
                  @click.stop="toggleTipPin('kpi02')"
                >
                  <h3
                    class="text-[13.5px] font-semibold tracking-normal leading-tight transition-colors"
                    :class="isTipOpen('kpi02') ? 'text-lime-300' : 'text-white group-hover/kpitip:text-lime-300'"
                  >
                    Trabajo Terminado y Listo
                  </h3>
                  <span
                    class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border transition-colors shrink-0"
                    :class="
                      isTipPinned('kpi02')
                        ? 'bg-sky-400 text-slate-950 border-sky-300 shadow-[0_0_8px_rgba(14,165,233,0.5)]'
                        : isTipOpen('kpi02')
                          ? 'bg-sky-500/20 text-sky-300 border-sky-400/60'
                          : 'bg-[#0d1424] text-slate-400 border-white/15 group-hover/kpitip:text-sky-300'
                    "
                  >
                    <Info class="w-2.5 h-2.5" />
                  </span>
                </button>

                <div
                  v-show="isTipOpen('kpi02')"
                  role="dialog"
                  aria-label="KPI 02 Guía Ejecutiva"
                  class="absolute left-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                  :class="isTipPinned('kpi02') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                  @click.stop
                >
                  <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="text-[10.5px] font-bold font-kpi text-lime-300 uppercase tracking-wider">KPI 02 · Trabajo Listo</span>
                      <span
                        class="rounded px-1.5 py-0.5 text-[9px] font-semibold border whitespace-nowrap"
                        :class="isTipPinned('kpi02') ? 'bg-sky-500/20 text-sky-200 border-sky-400/45' : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'"
                      >
                        {{ isTipPinned('kpi02') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                      </span>
                    </div>
                    <button
                      v-if="isTipPinned('kpi02')"
                      type="button"
                      class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded text-slate-400 hover:text-white hover:bg-white/10"
                      @click.stop="closeTip('kpi02')"
                    >
                      <X class="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                    <p class="text-slate-200">
                      <strong class="text-lime-300">Qué mide:</strong> La proporción de entregables ya aprobados o listos en Calidad (QA) para salir a producción, diferenciándolos de los desarrollos terminados que aún esperan pase a pruebas.
                    </p>
                    <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                      <strong class="text-sky-300">Lectura Directiva:</strong> Indica cuánto valor tangible ya es entregable hoy mismo al negocio y cuánto está a un paso de liberarse si se agiliza la recepción en QA.
                    </p>
                  </div>
                </div>
              </div>

              <div class="flex items-baseline gap-2 mt-1.5">
                <span class="text-2xl font-extrabold font-kpi text-white tracking-normal tabular-nums leading-none">
                  {{ animatedTopDisplay.kpi02Main }}
                </span>
                <span class="text-xs font-medium tracking-normal text-slate-400 tabular-nums">
                  <template v-if="unitModes.kpi02Card === 'hours' && isHoursModeActive">
                    ({{ fmtNum(kpi02View.readyHoursPct) }}% · {{ kpi02View.readyCount }}/{{ kpi02View.totalCount }})
                  </template>
                  <template v-else-if="unitModes.kpi02Card === 'pct'">
                    ({{ kpi02View.readyCount }} de {{ kpi02View.totalCount }} tareas)
                  </template>
                  <template v-else>
                    de {{ kpi02View.totalCount }} ({{ fmtNum(kpi02View.readyPct) }}%)
                  </template>
                </span>
              </div>

              <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#182235] my-2">
                <div
                  class="h-full rounded-full bg-lime-400 epic-kpi-progress-bar"
                  :style="{
                    width: `${Math.min(
                      100,
                      Math.max(
                        0,
                        unitModes.kpi02Card === 'hours' && isHoursModeActive
                          ? kpi02View.readyHoursPct
                          : kpi02View.readyPct
                      )
                    ) * animatedTopDisplay.barScale}%`
                  }"
                />
              </div>
            </div>

            <div>
              <div class="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  class="cursor-pointer min-w-0 bg-[#152036]/90 border border-emerald-500/25 hover:border-emerald-400/50 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                  @click.stop="openKpiModal('kpi02', { subFilterLabel: 'Aprobadas (100%)' })"
                >
                  <span class="block text-emerald-300 font-medium tracking-normal">Aprobadas (100%)</span>
                  <strong class="block text-xs font-bold font-kpi text-white tabular-nums mt-0.5">
                    <template v-if="unitModes.kpi02Card === 'hours' && isHoursModeActive">
                      {{ kpi02View.approvedHoursFormatted }} ({{ kpi02View.approvedCount }})
                    </template>
                    <template v-else>
                      {{ kpi02View.approvedCount }} tareas
                    </template>
                  </strong>
                </button>
                <button
                  type="button"
                  class="cursor-pointer min-w-0 bg-[#152036]/90 border border-emerald-500/25 hover:border-emerald-400/50 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                  @click.stop="openKpiModal('kpi02', { subFilterLabel: 'Listo QA / En QA' })"
                >
                  <span class="block text-lime-300 font-medium tracking-normal">En Pruebas (QA)</span>
                  <strong class="block text-xs font-bold font-kpi text-white tabular-nums mt-0.5">
                    <template v-if="unitModes.kpi02Card === 'hours' && isHoursModeActive">
                      {{ kpi02View.qaHoursFormatted }} ({{ kpi02View.qaCount }})
                    </template>
                    <template v-else>
                      {{ kpi02View.qaCount }} tareas
                    </template>
                  </strong>
                </button>
              </div>

              <button
                v-if="kpi02View.prApprovedCount > 0"
                type="button"
                class="cursor-pointer w-full py-1 px-2 mt-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-[10px] font-semibold text-amber-200 flex items-center justify-between gap-1 truncate transition-colors"
                :title="PR_APPROVED_GOVERNANCE_NOTE"
                @mousedown.stop
                @click.stop="openKpiModal('kpi02', { subFilterLabel: 'PR Aprobado (pend. pasar a QA)' })"
              >
                <span class="truncate tabular-nums">
                  ⚠️ {{ kpi02View.prApprovedCount }} {{ kpi02View.prApprovedCount === 1 ? 'tarea lista' : 'tareas listas' }} en código pendientes de pasar a QA
                </span>
                <span class="font-kpi text-amber-300 shrink-0">↗</span>
              </button>
            </div>
          </article>

          <!-- KPI 03: Espera en Revisión y Pruebas (% por defecto + badge permanente X,Xd espera promedio) -->
          <article
            v-else-if="topId === 'kpi03'"
            role="button"
            tabindex="0"
            data-dnd-id="kpi03"
            :draggable="armedDragId === 'kpi03'"
            @dragstart="onDragStartCard('sec1', 'kpi03', $event)"
            @dragover.prevent="onDragOverCard('sec1', 'kpi03', $event)"
            @dragleave="onDragLeaveCard('kpi03', $event)"
            @drop.prevent="onDropCard('sec1', 'kpi03', $event)"
            @dragend="onDragEndCard"
            class="epic-exec-card !p-3.5 relative cursor-pointer flex flex-col justify-between min-h-[158px]"
            :class="[
              isAnyTipActive(['kpi03_top']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'kpi03'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi03'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
            @click="openKpiModal('kpi03')"
            @keydown.enter="openKpiModal('kpi03')"
          >
            <div>
              <div
                class="flex items-center justify-between gap-2 mb-1.5"
                @click.stop
              >
                <div class="inline-flex items-center gap-1.5">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 transition-colors"
                    aria-hidden="true"
                    @mouseenter="armHandleDrag('kpi03')"
                    @mouseleave="disarmHandleDrag('kpi03')"
                    @mousedown="armHandleDrag('kpi03')"
                    @mouseup="disarmHandleDrag('kpi03')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>
                  <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#162137] border border-white/[0.06] text-[10.5px] font-semibold font-kpi text-slate-300">
                    <Clock class="w-3 h-3 text-amber-400 shrink-0" />
                    <span>KPI 03</span>
                  </span>
                </div>

                <div class="inline-flex items-center gap-0.5 rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10.5px] font-semibold">
                  <button
                    v-if="isHoursModeActive"
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                    :class="unitModes.kpi03Card === 'hours' ? 'bg-amber-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                    @click.stop="unitModes.kpi03Card = 'hours'"
                  >
                    Horas
                  </button>
                  <button
                    v-for="uOpt in [{ k: 'pct', l: '%' }, { k: 'days', l: 'Días' }, { k: 'count', l: 'Cant.' }]"
                    :key="uOpt.k"
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                    :class="unitModes.kpi03Card === uOpt.k ? 'bg-amber-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                    @click.stop="unitModes.kpi03Card = uOpt.k"
                  >
                    {{ uOpt.l }}
                  </button>
                </div>
              </div>

              <div
                data-exec-tip-container
                class="relative inline-flex items-center gap-1.5"
                @mouseenter="onTipMouseEnter('kpi03_top')"
                @mouseleave="onTipMouseLeave('kpi03_top')"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                  :aria-expanded="isTipOpen('kpi03_top') ? 'true' : 'false'"
                  @click.stop="toggleTipPin('kpi03_top')"
                >
                  <h3
                    class="text-[13.5px] font-semibold tracking-normal leading-tight transition-colors"
                    :class="isTipOpen('kpi03_top') ? 'text-amber-300' : 'text-white group-hover/kpitip:text-amber-300'"
                  >
                    Espera en Revisión y Pruebas
                  </h3>
                  <span
                    class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border transition-colors shrink-0"
                    :class="
                      isTipPinned('kpi03_top')
                        ? 'bg-sky-400 text-slate-950 border-sky-300 shadow-[0_0_8px_rgba(14,165,233,0.5)]'
                        : isTipOpen('kpi03_top')
                          ? 'bg-sky-500/20 text-sky-300 border-sky-400/60'
                          : 'bg-[#0d1424] text-slate-400 border-white/15 group-hover/kpitip:text-sky-300'
                    "
                  >
                    <Info class="w-2.5 h-2.5" />
                  </span>
                </button>

                <div
                  v-show="isTipOpen('kpi03_top')"
                  role="dialog"
                  aria-label="KPI 03 Guía Ejecutiva"
                  class="absolute left-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                  :class="isTipPinned('kpi03_top') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                  @click.stop
                >
                  <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="text-[10.5px] font-bold font-kpi text-amber-300 uppercase tracking-wider">KPI 03 · Espera en Revisión</span>
                      <span
                        class="rounded px-1.5 py-0.5 text-[9px] font-semibold border whitespace-nowrap"
                        :class="isTipPinned('kpi03_top') ? 'bg-sky-500/20 text-sky-200 border-sky-400/45' : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'"
                      >
                        {{ isTipPinned('kpi03_top') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                      </span>
                    </div>
                    <button
                      v-if="isTipPinned('kpi03_top')"
                      type="button"
                      class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded text-slate-400 hover:text-white hover:bg-white/10"
                      @click.stop="closeTip('kpi03_top')"
                    >
                      <X class="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                    <p class="text-slate-200">
                      <strong class="text-amber-300">Qué mide:</strong> El peso del trabajo ya construido que permanece retenido esperando revisión técnica o validación de QA, junto con el tiempo promedio de espera en días.
                    </p>
                    <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                      <strong class="text-sky-300">Lectura Directiva:</strong> Detecta cuellos de botella posteriores al desarrollo. Si este indicador sube, el equipo sí construye, pero el valor se frena antes de llegar al usuario final.
                    </p>
                  </div>
                </div>
              </div>

              <div class="flex items-center flex-wrap gap-2 mt-1.5">
                <span class="text-2xl font-extrabold font-kpi text-white tracking-normal tabular-nums leading-none">
                  {{ animatedTopDisplay.kpi03Main }}
                </span>
                <span
                  v-if="unitModes.kpi03Card !== 'days'"
                  class="inline-flex items-center rounded-md border border-amber-400/35 bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-kpi font-bold text-amber-200 tabular-nums"
                >
                  {{ fmtNum(kpi03View.avgWaitDays) }}d espera promedio
                </span>
                <span
                  v-else
                  class="inline-flex items-center rounded-md border border-amber-400/35 bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-kpi font-bold text-amber-200 tabular-nums"
                >
                  {{ fmtNum(kpi03View.waitingPctOfSprint) }}% del Sprint ({{ kpi03View.totalWaitingCount }})
                </span>
              </div>

              <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#182235] my-2">
                <div
                  class="h-full rounded-full bg-amber-400 epic-kpi-progress-bar"
                  :style="{
                    width: `${Math.min(
                      100,
                      Math.max(
                        kpi03View.totalWaitingCount > 0 ? 10 : 0,
                        unitModes.kpi03Card === 'hours' && isHoursModeActive
                          ? kpi03View.waitingHoursPctOfSprint
                          : kpi03View.waitingPctOfSprint
                      )
                    ) * animatedTopDisplay.barScale}%`
                  }"
                />
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="cursor-pointer min-w-0 bg-[#152036]/90 border border-white/[0.06] hover:border-amber-400/45 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                @click.stop="openKpiModal('kpi03', { subFilterLabel: 'En cola' })"
              >
                <span class="block text-slate-300 font-medium tracking-normal">Esperando revisión</span>
                <strong class="block text-xs font-bold font-kpi text-white tabular-nums mt-0.5">
                  {{ kpi03View.totalWaitingCount }} tareas ({{ fmtNum(kpi03View.waitingPctOfSprint) }}%)
                </strong>
              </button>

              <div
                v-if="kpi03View.isMrDataMissing"
                class="min-w-0 bg-[#152036]/90 border border-white/[0.06] rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight"
                title="La columna Aprobador MR viene vacía en este archivo CSV"
              >
                <span class="block text-slate-300 font-medium tracking-normal">Revisor asignado</span>
                <strong class="block text-[10.5px] font-bold font-kpi text-amber-300 mt-0.5 truncate">Sin datos en CSV</strong>
              </div>
              <button
                v-else
                type="button"
                class="cursor-pointer min-w-0 bg-[#152036]/90 border border-white/[0.06] hover:border-amber-400/45 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                @click.stop="openKpiModal('kpi03', { subFilterLabel: 'Aprobador MR' })"
              >
                <span class="block text-slate-300 font-medium tracking-normal">Sin revisor asignado</span>
                <strong
                  class="block text-xs font-bold font-kpi tabular-nums mt-0.5"
                  :class="kpi03View.inReviewWithoutApproverCount > 0 ? 'text-amber-300' : 'text-emerald-300'"
                >
                  {{
                    kpi03View.inReviewWithoutApproverCount > 0
                      ? `${kpi03View.inReviewWithoutApproverCount} tareas`
                      : `0 (${fmtNum(kpi03View.mrCoveragePercent)}% cubierto)`
                  }}
                </strong>
              </button>
            </div>
          </article>

          <!-- KPI 04: Trabajo Detenido o Urgente -->
          <article
            v-else-if="topId === 'kpi04'"
            role="button"
            tabindex="0"
            data-dnd-id="kpi04"
            :draggable="armedDragId === 'kpi04'"
            @dragstart="onDragStartCard('sec1', 'kpi04', $event)"
            @dragover.prevent="onDragOverCard('sec1', 'kpi04', $event)"
            @dragleave="onDragLeaveCard('kpi04', $event)"
            @drop.prevent="onDropCard('sec1', 'kpi04', $event)"
            @dragend="onDragEndCard"
            class="epic-exec-card !p-3.5 relative cursor-pointer flex flex-col justify-between min-h-[158px]"
            :class="[
              isAnyTipActive(['kpi04']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'kpi04'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi04'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
            @click="openKpiModal('kpi04')"
            @keydown.enter="openKpiModal('kpi04')"
          >
            <div>
              <div
                class="flex items-center justify-between gap-2 mb-1.5"
                @click.stop
              >
                <div class="inline-flex items-center gap-1.5">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 transition-colors"
                    aria-hidden="true"
                    @mouseenter="armHandleDrag('kpi04')"
                    @mouseleave="disarmHandleDrag('kpi04')"
                    @mousedown="armHandleDrag('kpi04')"
                    @mouseup="disarmHandleDrag('kpi04')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>
                  <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#162137] border border-white/[0.06] text-[10.5px] font-semibold font-kpi text-slate-300">
                    <AlertOctagon class="w-3 h-3 text-pink-400 shrink-0" />
                    <span>KPI 04</span>
                  </span>
                </div>

                <div class="inline-flex items-center gap-0.5 rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10.5px] font-semibold">
                  <button
                    v-if="isHoursModeActive"
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                    :class="unitModes.kpi04Card === 'hours' ? 'bg-pink-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                    @click.stop="unitModes.kpi04Card = 'hours'"
                  >
                    Horas
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                    :class="unitModes.kpi04Card === 'pct' ? 'bg-pink-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                    @click.stop="unitModes.kpi04Card = 'pct'"
                  >
                    %
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                    :class="unitModes.kpi04Card === 'count' ? 'bg-pink-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                    @click.stop="unitModes.kpi04Card = 'count'"
                  >
                    Cant.
                  </button>
                </div>
              </div>

              <div
                data-exec-tip-container
                class="relative inline-flex items-center gap-1.5"
                @mouseenter="onTipMouseEnter('kpi04')"
                @mouseleave="onTipMouseLeave('kpi04')"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                  :aria-expanded="isTipOpen('kpi04') ? 'true' : 'false'"
                  @click.stop="toggleTipPin('kpi04')"
                >
                  <h3
                    class="text-[13.5px] font-semibold tracking-normal leading-tight transition-colors"
                    :class="isTipOpen('kpi04') ? 'text-pink-300' : 'text-white group-hover/kpitip:text-pink-300'"
                  >
                    Trabajo Detenido o Urgente
                  </h3>
                  <span
                    class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border transition-colors shrink-0"
                    :class="
                      isTipPinned('kpi04')
                        ? 'bg-sky-400 text-slate-950 border-sky-300 shadow-[0_0_8px_rgba(14,165,233,0.5)]'
                        : isTipOpen('kpi04')
                          ? 'bg-sky-500/20 text-sky-300 border-sky-400/60'
                          : 'bg-[#0d1424] text-slate-400 border-white/15 group-hover/kpitip:text-sky-300'
                    "
                  >
                    <Info class="w-2.5 h-2.5" />
                  </span>
                </button>

                <div
                  v-show="isTipOpen('kpi04')"
                  role="dialog"
                  aria-label="KPI 04 Guía Ejecutiva"
                  class="absolute right-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                  :class="isTipPinned('kpi04') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                  @click.stop
                >
                  <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="text-[10.5px] font-bold font-kpi text-pink-300 uppercase tracking-wider">KPI 04 · Trabajo Detenido</span>
                      <span
                        class="rounded px-1.5 py-0.5 text-[9px] font-semibold border whitespace-nowrap"
                        :class="isTipPinned('kpi04') ? 'bg-sky-500/20 text-sky-200 border-sky-400/45' : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'"
                      >
                        {{ isTipPinned('kpi04') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                      </span>
                    </div>
                    <button
                      v-if="isTipPinned('kpi04')"
                      type="button"
                      class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded text-slate-400 hover:text-white hover:bg-white/10"
                      @click.stop="closeTip('kpi04')"
                    >
                      <X class="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                    <p class="text-slate-200">
                      <strong class="text-pink-300">Qué mide:</strong> El porcentaje y volumen de entregables frenados por bloqueos, pausas operativas, rechazos o clasificados como urgencia crítica.
                    </p>
                    <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                      <strong class="text-amber-300">Lectura Directiva:</strong> Termómetro de riesgo inmediato: señala cuántos frentes requieren gestión ejecutiva, destrabe de dependencias externas o definiciones prioritarias.
                    </p>
                  </div>
                </div>
              </div>

              <div class="flex items-baseline gap-2 mt-1.5">
                <span class="text-2xl font-extrabold font-kpi text-white tracking-normal tabular-nums leading-none">
                  {{ animatedTopDisplay.kpi04Main }}
                </span>
                <span class="text-xs font-medium tracking-normal text-slate-400 tabular-nums">
                  <template v-if="unitModes.kpi04Card === 'hours' && isHoursModeActive">
                    ({{ fmtNum(kpi04HoursBreakdown.stoppedPct) }}% · {{ kpi04View.stoppedCount }} det.)
                  </template>
                  <template v-else-if="unitModes.kpi04Card === 'pct'">
                    ({{ kpi04View.stoppedCount }} tareas detenidas)
                  </template>
                  <template v-else>
                    detenidas ({{ fmtNum(kpi04View.stoppedPct) }}%)
                  </template>
                </span>
              </div>

              <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#182235] my-2">
                <div
                  class="h-full rounded-full epic-kpi-progress-bar"
                  :class="kpi04View.stoppedCount > 0 ? 'bg-pink-500' : 'bg-emerald-400'"
                  :style="{
                    width: `${Math.min(
                      100,
                      Math.max(
                        kpi04View.stoppedCount > 0 ? 8 : 0,
                        unitModes.kpi04Card === 'hours' && isHoursModeActive
                          ? kpi04HoursBreakdown.stoppedPct
                          : kpi04View.stoppedPct
                      )
                    ) * animatedTopDisplay.barScale}%`
                  }"
                />
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="cursor-pointer min-w-0 bg-[#152036]/90 border border-white/[0.06] hover:border-pink-400/45 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                @click.stop="openKpiModal('kpi04', { subFilterLabel: 'Total Detenidas' })"
              >
                <span class="block text-slate-300 font-medium tracking-normal">Bloq. / Pausadas</span>
                <strong class="block text-xs font-bold font-kpi text-white tabular-nums mt-0.5">{{ kpi04View.stoppedCount }} tareas</strong>
              </button>
              <button
                type="button"
                class="cursor-pointer min-w-0 bg-[#152036]/90 border border-white/[0.06] hover:border-pink-400/45 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                @click.stop="openKpiModal('kpi04', { subFilterLabel: 'Prioridad Crítica' })"
              >
                <span class="block text-slate-300 font-medium tracking-normal">Urgentes / Altas</span>
                <strong class="block text-xs font-bold font-kpi text-white tabular-nums mt-0.5">{{ kpi04View.criticalPriorityCount }} tareas</strong>
              </button>
            </div>
          </article>

          <!-- 5TA TARJETA EXCLUSIVA APP WEB (SIEMPRE FIJA AL FINAL DE LA FILA 1) -->
          <article
            v-else-if="topId === 'kpi04_hours' && isHoursModeActive"
            role="button"
            tabindex="0"
            class="epic-exec-card !p-3.5 relative cursor-pointer flex flex-col justify-between min-h-[158px]"
            :class="isAnyTipActive(['kpi04_hours']) ? 'z-[85]' : 'z-10'"
            @click="openKpiModal('kpi04_hours')"
            @keydown.enter="openKpiModal('kpi04_hours')"
          >
            <div>
              <div class="flex items-center justify-between gap-2 mb-1.5" @click.stop>
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#162137] border border-sky-400/25 text-[10.5px] font-semibold font-kpi text-sky-300">
                  <Clock class="w-3 h-3 text-sky-400 shrink-0" />
                  <span>APP WEB · HORAS</span>
                </span>
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-0.5 rounded bg-[#162137] hover:bg-[#1e2c48] border border-white/[0.06] px-2 py-0.5 text-[10.5px] font-semibold text-sky-300 shrink-0 transition-colors"
                  @click.stop="openKpiModal('kpi04_hours')"
                >
                  <span>Detalle</span>
                  <ArrowUpRight class="h-3 w-3 text-sky-400" />
                </button>
              </div>

              <div
                data-exec-tip-container
                class="relative inline-flex items-center gap-1.5"
                @mouseenter="onTipMouseEnter('kpi04_hours')"
                @mouseleave="onTipMouseLeave('kpi04_hours')"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                  @click.stop="toggleTipPin('kpi04_hours')"
                >
                  <h3 class="text-[13.5px] font-semibold tracking-normal leading-tight text-white group-hover/kpitip:text-sky-300">
                    Horas Invertidas del Sprint
                  </h3>
                  <span
                    class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border transition-colors shrink-0"
                    :class="isTipPinned('kpi04_hours') ? 'bg-sky-400 text-slate-950 border-sky-300' : 'bg-[#0d1424] text-slate-400 border-white/15'"
                  >
                    <Info class="w-2.5 h-2.5" />
                  </span>
                </button>

                <div
                  v-show="isTipOpen('kpi04_hours')"
                  role="dialog"
                  class="absolute right-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                  :class="isTipPinned('kpi04_hours') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                  @click.stop
                >
                  <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                    <span class="text-[10.5px] font-bold font-kpi text-sky-300 uppercase">Horas Invertidas del Sprint</span>
                    <span class="rounded px-1.5 py-0.5 text-[9px] font-semibold border border-white/[0.08] bg-white/[0.05] text-slate-300">
                      {{ isTipPinned('kpi04_hours') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                    </span>
                  </div>
                  <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                    <p class="text-slate-200">
                      <strong class="text-sky-300">Qué mide:</strong> El total de horas reales registradas por el equipo Web sobre los entregables evaluables del corte actual.
                    </p>
                    <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                      <strong class="text-lime-300">Lectura Directiva:</strong> Audita la inversión efectiva de capacidad horaria del equipo y respalda con tiempos reales el volumen de entregas del ciclo.
                    </p>
                  </div>
                </div>
              </div>

              <div class="flex items-baseline gap-2 mt-1.5">
                <span class="text-2xl font-extrabold font-kpi text-sky-300 tracking-normal tabular-nums leading-none">
                  {{ animatedTopDisplay.kpi04HoursMain }}
                </span>
                <span class="text-[11px] font-medium tracking-normal text-slate-400 tabular-nums">
                  Previas: {{ kpi04View.carryOverFormatted }}
                </span>
              </div>

              <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#182235] my-2">
                <div
                  class="h-full rounded-full bg-sky-400 epic-kpi-progress-bar"
                  :style="{ width: `${Math.min(100, Math.max(kpi04View.totalNetHoursMs > 0 ? 8 : 0, kpi04View.readyHoursPct)) * animatedTopDisplay.barScale}%` }"
                />
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="cursor-pointer min-w-0 bg-[#152036]/90 border border-white/[0.06] hover:border-sky-400/45 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                @click.stop="openKpiModal('kpi04_hours', { subFilterLabel: 'Horas en QA / Aprobado' })"
              >
                <span class="block text-slate-300 font-medium tracking-normal">En QA / Listas</span>
                <strong class="block text-xs font-bold font-kpi text-white tabular-nums mt-0.5">{{ fmtNum(kpi04View.readyHoursPct) }}%</strong>
              </button>
              <button
                type="button"
                class="cursor-pointer min-w-0 bg-[#152036]/90 border border-white/[0.06] hover:border-sky-400/45 rounded-lg py-1.5 px-2 text-left text-[11px] leading-tight transition-colors"
                @click.stop="openKpiModal('kpi04_hours', { subFilterLabel: 'Con Horas Registradas' })"
              >
                <span class="block text-slate-300 font-medium tracking-normal">Con registro</span>
                <strong class="block text-xs font-bold font-kpi text-white tabular-nums mt-0.5">{{ kpi04View.uniqueTasksWithHoursCount }}/{{ kpi04View.uniqueTasksCount }}</strong>
              </button>
            </div>
          </article>
        </template>
      </div>
    </section>

    <!-- ==================================================================== -->
    <!-- SECCIÓN 2 · CALIDAD, INCIDENCIAS Y BALANCE DE CONSTRUCCIÓN (~368px)  -->
    <!-- ==================================================================== -->
    <section
      aria-label="Sección 2 · Calidad, Incidencias y Balance de Construcción"
      class="space-y-2 epic-section-fade"
      :class="isAnyTipActive(['kpi07', 'kpi05']) ? 'relative z-[90]' : 'relative z-10'"
    >
      <div class="flex items-center justify-between gap-2 px-0.5">
        <span class="text-xs sm:text-sm font-kpi font-extrabold uppercase tracking-[0.09em] text-slate-200">
          SECCIÓN 2 · CALIDAD, INCIDENCIAS Y BALANCE DE CONSTRUCCIÓN
        </span>
      </div>

      <div
        class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
        @dragover.prevent
        @drop.prevent="onDropCard('sec2', dragOverPanelId, $event)"
      >
        <template v-for="sec2Id in section2KpisOrder" :key="sec2Id">
          <!-- 1) lg:col-span-6 — Estado de Errores (Bugs) (KPI 07) -->
          <section
            v-if="sec2Id === 'kpi07'"
            data-dnd-id="kpi07"
            :draggable="armedDragId === 'kpi07'"
            @dragstart="onDragStartCard('sec2', 'kpi07', $event)"
            @dragover.prevent="onDragOverCard('sec2', 'kpi07', $event)"
            @dragleave="onDragLeaveCard('kpi07', $event)"
            @drop.prevent="onDropCard('sec2', 'kpi07', $event)"
            @dragend="onDragEndCard"
            class="lg:col-span-6 epic-exec-card relative flex flex-col justify-between lg:min-h-[410px]"
            :class="[
              isAnyTipActive(['kpi07']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'kpi07'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi07'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
          >
            <div class="space-y-1.5 pb-2.5 mb-1 border-b border-white/[0.07] shrink-0">
              <div
                class="flex flex-wrap items-center justify-between gap-1.5"
              >
                <div class="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 shrink-0"
                    @mouseenter="armHandleDrag('kpi07')"
                    @mouseleave="disarmHandleDrag('kpi07')"
                    @mousedown="armHandleDrag('kpi07')"
                    @mouseup="disarmHandleDrag('kpi07')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>

                  <div
                    data-exec-tip-container
                    class="relative inline-flex items-center gap-1.5 min-w-0"
                    @mouseenter="onTipMouseEnter('kpi07')"
                    @mouseleave="onTipMouseLeave('kpi07')"
                    @click.stop
                  >
                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1 text-left focus:outline-none group/kpitip min-w-0"
                      @click.stop="toggleTipPin('kpi07')"
                    >
                      <h3 class="text-[13px] font-bold tracking-normal text-white group-hover/kpitip:text-rose-300 truncate">
                        Estado de Errores (Bugs)
                      </h3>
                      <span class="text-[10px] font-kpi font-semibold text-slate-400 shrink-0">(KPI 07)</span>
                      <span
                        class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border shrink-0"
                        :class="isTipPinned('kpi07') ? 'bg-sky-400 text-slate-950 border-sky-300' : 'bg-[#0d1424] text-slate-400 border-white/15'"
                      >
                        <Info class="w-2.5 h-2.5" />
                      </span>
                    </button>

                    <div
                      v-show="isTipOpen('kpi07')"
                      role="dialog"
                      class="absolute left-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                      :class="isTipPinned('kpi07') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                      @click.stop
                    >
                      <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                        <span class="text-[10.5px] font-bold font-kpi text-rose-300 uppercase">KPI 07 · Estado de Errores</span>
                        <span class="rounded px-1.5 py-0.5 text-[9px] font-semibold border border-white/[0.08] bg-white/[0.05] text-slate-300">
                          {{ isTipPinned('kpi07') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                        </span>
                      </div>
                      <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                        <p class="text-slate-200">
                          <strong class="text-rose-300">Qué mide:</strong> El volumen y proporción de fallas reportadas en el ciclo según su estado actual (abiertas en atención frente a corregidas o en validación final).
                        </p>
                        <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                          <strong class="text-sky-300">Lectura Directiva:</strong> Mide la estabilidad del producto y la capacidad de respuesta del equipo para sanear defectos críticos antes del despliegue comercial.
                        </p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="cursor-pointer rounded border border-rose-400/35 bg-rose-500/10 hover:bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-kpi font-semibold text-rose-300 shrink-0 transition-colors"
                    @click.stop="openKpiModal('kpi07')"
                  >
                    Detalle ↗
                  </button>
                </div>

                <div class="inline-flex items-center gap-1 flex-wrap shrink-0" @click.stop>
                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      v-for="cOpt in KPI_LOCAL_CHART_OPTIONS"
                      :key="`k07-${cOpt.type}`"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="chartTypeByKpi.bugs === cOpt.type && kpi07CompactView === 'chart' ? 'bg-rose-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="setKpiChartType('bugs', cOpt.type)"
                    >
                      {{ cOpt.label }}
                    </button>
                  </div>

                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      v-if="isHoursModeActive"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.bugsChart === 'hours' ? 'bg-rose-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.bugsChart = 'hours'"
                    >
                      Horas
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.bugsChart === 'pct' ? 'bg-rose-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.bugsChart = 'pct'"
                    >
                      %
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.bugsChart === 'count' ? 'bg-rose-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.bugsChart = 'count'"
                    >
                      Cant.
                    </button>
                  </div>
                </div>
              </div>

              <p class="text-[11px] text-slate-400 leading-tight truncate">
                Balance entre incidencias activas pendientes y correcciones ya atendidas
              </p>

              <!-- Fila 2: Chips interactivos con valor y contexto -->
              <div class="flex flex-wrap items-center gap-1.5 min-h-[22px]">
                <template v-if="kpi07FilterChips.length > 0">
                  <button
                    v-for="ch in kpi07FilterChips"
                    :key="`k07-ch-${ch.key}`"
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
                    :class="
                      ch.active
                        ? 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-rose-400/45'
                        : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                    "
                    @click.stop="toggleKpi07SeriesChip(ch.key)"
                  >
                    <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: ch.color }" />
                    <span>{{ ch.label }}</span>
                  </button>
                  <button
                    v-if="hiddenKpi07SeriesKeys.length > 0"
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-bold bg-rose-500/15 border border-rose-400/45 text-rose-300 whitespace-nowrap"
                    @click.stop="resetKpi07SeriesChips"
                  >
                    ↺ Todos
                  </button>
                </template>
                <span v-else class="text-[10px] text-emerald-300/90 font-medium">
                  ✓ Sin errores reportados en este Sprint
                </span>
              </div>
            </div>

            <div class="flex-1 min-h-[246px] flex items-center justify-center py-2.5 my-0.5">
              <template v-if="kpi07CompactView === 'chart'">
                <EpicEChart
                  v-if="kpi07CompactChartModel.hasData"
                  :height="236"
                  class="bento-chart-canvas"
                  :option="kpi07CompactChartModel.option"
                  @select="onKpi07CanvasSelect"
                />
                <div
                  v-else
                  class="w-full h-full flex flex-col items-center justify-center rounded-lg border border-white/[0.05] bg-[#0b111e]/70 p-3 text-center gap-1"
                >
                  <CheckCircle2 class="h-6 w-6 text-emerald-400" />
                  <span class="text-xs font-bold text-emerald-300">0 Errores en este Sprint</span>
                  <span class="text-[10.5px] text-slate-400">100% libre de incidencias activas</span>
                </div>
              </template>

              <div
                v-else-if="kpi07CompactView === 'ranking'"
                class="w-full h-[208px] overflow-y-auto custom-bento-scroll space-y-1 pr-1"
              >
                <div
                  v-for="dev in kpi07View.byDeveloper"
                  :key="`bug-dev-${dev.name}`"
                  role="button"
                  tabindex="0"
                  class="flex items-center justify-between gap-2 rounded-md bg-[#152036]/85 hover:bg-[#1c2b48] px-2.5 py-1.5 text-xs cursor-pointer transition-colors"
                  @click.stop="openKpiModal('kpi07')"
                >
                  <span
                    v-if="dev.isUnassigned"
                    class="inline-flex items-center gap-1.5 rounded border border-slate-500/35 bg-slate-500/15 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                  >
                    <span class="w-1.5 h-1.5 rounded-full shrink-0 bg-[#64748b]" />
                    Sin asignar
                  </span>
                  <span v-else class="font-medium text-slate-200 truncate">{{ dev.name }}</span>
                  <span class="font-kpi font-bold tabular-nums shrink-0 text-[11px]">
                    <span class="text-emerald-300">{{ dev.resolved }} corr.</span>
                    <span class="text-slate-500"> · </span>
                    <span class="text-rose-300">{{ dev.open }} ab.</span>
                  </span>
                </div>
                <div v-if="kpi07View.byDeveloper.length === 0" class="text-xs text-slate-400 text-center py-10">
                  0 incidencias asignadas
                </div>
              </div>

              <div
                v-else
                class="w-full h-[208px] overflow-y-auto custom-bento-scroll space-y-1 pr-1"
              >
                <button
                  v-for="mod in kpi07View.byModule"
                  :key="`bug-mod-${mod.module}`"
                  type="button"
                  class="w-full flex items-center justify-between gap-2 rounded-md bg-[#152036]/85 hover:bg-[#1c2b48] px-2.5 py-1.5 text-xs cursor-pointer transition-colors text-left"
                  @click.stop="openKpiModal('kpi07', { moduleItem: mod })"
                >
                  <span class="font-medium text-slate-200 truncate">{{ mod.module }}</span>
                  <strong class="font-kpi text-sky-300 tabular-nums shrink-0">{{ mod.count }} ({{ fmtNum(mod.pct) }}%)</strong>
                </button>
                <div v-if="kpi07View.byModule.length === 0" class="text-xs text-slate-400 text-center py-10">
                  Sin módulos con errores reportados
                </div>
              </div>
            </div>

            <div class="pt-2.5 mt-1 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[10.5px] shrink-0">
              <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 font-semibold">
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="kpi07CompactView === 'chart' ? 'bg-rose-500 text-white font-bold' : 'text-slate-400 hover:text-white'"
                  @click.stop="kpi07CompactView = 'chart'"
                >
                  Gráfica
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="kpi07CompactView === 'ranking' ? 'bg-rose-500 text-white font-bold' : 'text-slate-400 hover:text-white'"
                  @click.stop="kpi07CompactView = 'ranking'"
                >
                  Por Persona
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="kpi07CompactView === 'origin' ? 'bg-rose-500 text-white font-bold' : 'text-slate-400 hover:text-white'"
                  @click.stop="kpi07CompactView = 'origin'"
                >
                  Origen
                </button>
              </div>

              <button
                type="button"
                class="cursor-pointer font-kpi font-semibold tabular-nums truncate hover:underline"
                :class="kpi07View.totalBugs > 0 ? 'text-rose-300' : 'text-emerald-300'"
                @click.stop="openKpiModal('kpi07')"
              >
                {{ kpi07View.totalBugs }} errores ({{ fmtNum(kpi07View.resolvedPct) }}% corregidos) ↗
              </button>
            </div>
          </section>

          <!-- 2) lg:col-span-6 — Construcción Nueva vs. Corrección de Errores (KPI 05) -->
          <section
            v-else-if="sec2Id === 'kpi05'"
            data-dnd-id="kpi05"
            :draggable="armedDragId === 'kpi05'"
            @dragstart="onDragStartCard('sec2', 'kpi05', $event)"
            @dragover.prevent="onDragOverCard('sec2', 'kpi05', $event)"
            @dragleave="onDragLeaveCard('kpi05', $event)"
            @drop.prevent="onDropCard('sec2', 'kpi05', $event)"
            @dragend="onDragEndCard"
            class="lg:col-span-6 epic-exec-card relative flex flex-col justify-between lg:min-h-[410px] min-w-0"
            :class="[
              isAnyTipActive(['kpi05']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'kpi05'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi05'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
          >
            <div
              class="space-y-1.5 pb-2.5 mb-1 border-b border-white/[0.07] shrink-0"
              @click.stop
            >
              <div class="flex items-center justify-between gap-2 flex-nowrap">
                <div class="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 shrink-0"
                    @mouseenter="armHandleDrag('kpi05')"
                    @mouseleave="disarmHandleDrag('kpi05')"
                    @mousedown="armHandleDrag('kpi05')"
                    @mouseup="disarmHandleDrag('kpi05')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>

                  <div
                    data-exec-tip-container
                    class="relative inline-flex items-center gap-1 min-w-0"
                    @mouseenter="onTipMouseEnter('kpi05')"
                    @mouseleave="onTipMouseLeave('kpi05')"
                    @click.stop
                  >
                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1 text-left focus:outline-none group/kpitip min-w-0"
                      @click.stop="toggleTipPin('kpi05')"
                    >
                      <h3 class="text-[13px] font-bold tracking-normal text-white group-hover/kpitip:text-sky-300 truncate">
                        Nuevas Funciones vs. Fallas (Bugs)
                      </h3>
                      <span class="text-[10px] font-kpi font-semibold text-slate-400 shrink-0">(KPI 05)</span>
                      <span
                        class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border shrink-0"
                        :class="isTipPinned('kpi05') ? 'bg-sky-400 text-slate-950 border-sky-300' : 'bg-[#0d1424] text-slate-400 border-white/15'"
                      >
                        <Info class="w-2.5 h-2.5" />
                      </span>
                    </button>

                    <div
                      v-show="isTipOpen('kpi05')"
                      role="dialog"
                      class="absolute left-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                      :class="isTipPinned('kpi05') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                      @click.stop
                    >
                      <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                        <span class="text-[10.5px] font-bold font-kpi text-sky-300 uppercase">KPI 05 · NUEVAS FUNCIONES VS. FALLAS</span>
                        <span class="rounded px-1.5 py-0.5 text-[9px] font-semibold border border-white/[0.08] bg-white/[0.05] text-slate-300">
                          {{ isTipPinned('kpi05') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                        </span>
                      </div>
                      <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                        <p class="text-slate-200">
                          <strong class="text-sky-300">Qué mide:</strong> Compara qué parte del trabajo del Sprint (en horas, porcentaje o tareas) se invierte en crear funciones y mejoras nuevas frente al tiempo consumido corrigiendo errores (bugs).
                        </p>
                        <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                          <strong class="text-lime-300">Lectura Directiva:</strong> Muestra en qué se va realmente la capacidad del equipo. Si "Nuevas Funciones" supera el 80%, el producto está avanzando; si dominan las "Fallas", el equipo está frenado apagando incendios y corrigiendo retrabajo.
                        </p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="cursor-pointer rounded border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-kpi font-semibold text-sky-300 shrink-0 transition-colors"
                    @click.stop="openKpiModal('kpi05')"
                  >
                    Detalle ↗
                  </button>
                </div>

                <div class="inline-flex items-center gap-1 shrink-0">
                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="chartTypeByKpi.kpi05 === 'donut' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="chartTypeByKpi.kpi05 = 'donut'"
                    >
                      Torta
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="chartTypeByKpi.kpi05 === 'bar' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="chartTypeByKpi.kpi05 = 'bar'"
                    >
                      Barras
                    </button>
                  </div>

                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      v-if="isHoursModeActive"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.kpi05Pills === 'hours' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.kpi05Pills = 'hours'"
                    >
                      Horas
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.kpi05Pills === 'pct' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.kpi05Pills = 'pct'"
                    >
                      %
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.kpi05Pills === 'count' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.kpi05Pills = 'count'"
                    >
                      Cant.
                    </button>
                  </div>
                </div>
              </div>

              <div class="flex items-center justify-between gap-2">
                <p class="text-[11px] text-slate-400 leading-tight truncate">
                  Tiempo y trabajo dedicados a evolucionar el producto frente a resolver errores
                </p>
                <span class="text-[10.5px] text-slate-300 tabular-nums shrink-0">
                  Nuevas funciones:
                  <strong class="font-kpi text-sky-300">
                    {{
                      unitModes.kpi05Pills === 'hours' && isHoursModeActive
                        ? `${fmtNum(workBalanceComparison.valueHoursPct)}%`
                        : `${fmtNum(workBalanceComparison.valueTasksPct)}%`
                    }}
                  </strong>
                </span>
              </div>
            </div>

            <div class="flex-1 min-h-[228px] w-full flex items-center justify-center py-1 my-0.5" @click.stop>
              <EpicEChart
                v-if="kpi05ComparativeChartModel.hasData"
                :height="224"
                class="bento-chart-canvas"
                :option="kpi05ComparativeChartModel.option"
              />
              <div v-else class="text-xs text-slate-400">
                Sin entregables clasificados en el corte actual
              </div>
            </div>

            <div class="w-full overflow-hidden shrink-0">
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full">
                <button
                  v-for="box in kpi05CompactBoxes"
                  :key="box.key"
                  type="button"
                  class="group/k05box cursor-pointer min-w-0 py-1.5 px-2.5 overflow-hidden rounded-lg bg-[#152036]/90 hover:bg-[#1c2b48] border border-white/[0.06] border-l-[3px] text-left flex flex-col justify-between transition-colors"
                  :class="box.borderClass"
                  @click.stop="openKpiModal('kpi05', { pill: box })"
                >
                  <div class="flex items-center justify-between gap-1 w-full">
                    <span class="text-[10.5px] font-semibold tracking-normal text-slate-200 truncate" :title="box.shortTitle">
                      {{ box.shortTitle }}
                    </span>
                  </div>
                  <strong class="text-sm font-extrabold font-kpi text-white tabular-nums leading-tight my-0.5 truncate block w-full">
                    {{ box.primary }}
                  </strong>
                  <div class="flex items-center justify-between gap-1 w-full">
                    <span class="text-[9.5px] font-kpi text-slate-400 tabular-nums truncate">
                      {{ box.secondary }}
                    </span>
                    <span class="text-[10px] font-kpi font-bold text-sky-400 group-hover/k05box:text-sky-300 shrink-0 leading-none">
                      ↗
                    </span>
                  </div>
                </button>
              </div>
            </div>
          </section>
        </template>
      </div>
    </section>

    <!-- ==================================================================== -->
    <!-- SECCIÓN 3 · FLUJO DE ETAPAS Y REPARTO DEL SPRINT                     -->
    <!-- ==================================================================== -->
    <section
      aria-label="Sección 3 · Flujo de Etapas y Reparto del Sprint"
      class="space-y-4 epic-section-fade"
      :class="isAnyTipActive(['kpi06', 'kpi03_bottom', 'anexo_a']) ? 'relative z-[90]' : 'relative z-10'"
    >
      <div class="flex items-center justify-between gap-2 px-0.5">
        <span class="text-xs sm:text-sm font-kpi font-extrabold uppercase tracking-[0.09em] text-slate-200">
          SECCIÓN 3 · FLUJO DE ETAPAS Y REPARTO DEL SPRINT
        </span>
      </div>

      <!-- FILA 3A: GRÁFICAS GEMELAS (~376px) -->
      <div
        class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
        @dragover.prevent
        @drop.prevent="onDropCard('sec3a', dragOverPanelId, $event)"
      >
        <template v-for="sec3Id in section3AKpisOrder" :key="sec3Id">
          <!-- 1) lg:col-span-6 — Trabajo por Etapa del Tablero (KPI 06) -->
          <section
            v-if="sec3Id === 'kpi06'"
            data-dnd-id="kpi06"
            :draggable="armedDragId === 'kpi06'"
            @dragstart="onDragStartCard('sec3a', 'kpi06', $event)"
            @dragover.prevent="onDragOverCard('sec3a', 'kpi06', $event)"
            @dragleave="onDragLeaveCard('kpi06', $event)"
            @drop.prevent="onDropCard('sec3a', 'kpi06', $event)"
            @dragend="onDragEndCard"
            class="lg:col-span-6 epic-exec-card relative flex flex-col justify-between lg:min-h-[410px]"
            :class="[
              isAnyTipActive(['kpi06']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'kpi06'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi06'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
          >
            <div class="space-y-1.5 pb-2.5 mb-1 border-b border-white/[0.07] shrink-0">
              <div
                class="flex flex-wrap items-center justify-between gap-1.5"
              >
                <div class="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 shrink-0"
                    @mouseenter="armHandleDrag('kpi06')"
                    @mouseleave="disarmHandleDrag('kpi06')"
                    @mousedown="armHandleDrag('kpi06')"
                    @mouseup="disarmHandleDrag('kpi06')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>

                  <div
                    data-exec-tip-container
                    class="relative inline-flex items-center gap-1.5 min-w-0"
                    @mouseenter="onTipMouseEnter('kpi06')"
                    @mouseleave="onTipMouseLeave('kpi06')"
                    @click.stop
                  >
                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1 text-left focus:outline-none group/kpitip min-w-0"
                      @click.stop="toggleTipPin('kpi06')"
                    >
                      <h3 class="text-[13px] font-bold tracking-normal text-white group-hover/kpitip:text-sky-300 truncate">
                        Trabajo por Etapa del Tablero
                      </h3>
                      <span class="text-[10px] font-kpi font-semibold text-slate-400 shrink-0">(KPI 06)</span>
                      <span
                        class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border shrink-0"
                        :class="isTipPinned('kpi06') ? 'bg-sky-400 text-slate-950 border-sky-300' : 'bg-[#0d1424] text-slate-400 border-white/15'"
                      >
                        <Info class="w-2.5 h-2.5" />
                      </span>
                    </button>

                    <div
                      v-show="isTipOpen('kpi06')"
                      role="dialog"
                      class="absolute left-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                      :class="isTipPinned('kpi06') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                      @click.stop
                    >
                      <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                        <span class="text-[10.5px] font-bold font-kpi text-sky-300 uppercase">KPI 06 · Trabajo por Etapa</span>
                        <span class="rounded px-1.5 py-0.5 text-[9px] font-semibold border border-white/[0.08] bg-white/[0.05] text-slate-300">
                          {{ isTipPinned('kpi06') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                        </span>
                      </div>
                      <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                        <p class="text-slate-200">
                          <strong class="text-sky-300">Qué mide:</strong> Dónde se concentra hoy la carga total del Sprint a lo largo de las fases de ejecución (sin iniciar, en curso, revisión, pruebas, cerrado o detenido) según el tipo de tarea.
                        </p>
                        <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                          <strong class="text-lime-300">Lectura Directiva:</strong> Muestra si el compromiso avanza con fluidez hacia el cierre o si permanece represado en etapas iniciales o intermedias.
                        </p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="cursor-pointer rounded border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-kpi font-semibold text-sky-300 shrink-0 transition-colors"
                    title="Abrir modal auditable de KPI 06"
                    @click.stop="openKpiModal('kpi02')"
                  >
                    Detalle ↗
                  </button>
                </div>

                <div class="inline-flex items-center gap-1 flex-wrap shrink-0" @click.stop>
                  <div
                    v-if="kpi06CompactView === 'chart' && chartTypeByKpi.workState !== 'donut'"
                    class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold"
                  >
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="kpi06SeriesSplit === 'types' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="setKpi06SplitMode('types')"
                    >
                      Por Tipo
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="kpi06SeriesSplit === 'total' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="setKpi06SplitMode('total')"
                    >
                      Total
                    </button>
                  </div>

                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      v-for="cOpt in KPI_LOCAL_CHART_OPTIONS"
                      :key="`k06-${cOpt.type}`"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="chartTypeByKpi.workState === cOpt.type && kpi06CompactView === 'chart' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="setKpiChartType('workState', cOpt.type)"
                    >
                      {{ cOpt.label }}
                    </button>
                  </div>

                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      v-if="isHoursModeActive"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.workStateChart === 'hours' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.workStateChart = 'hours'"
                    >
                      Horas
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.workStateChart === 'pct' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.workStateChart = 'pct'"
                    >
                      %
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.workStateChart === 'count' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.workStateChart = 'count'"
                    >
                      Cant.
                    </button>
                  </div>
                </div>
              </div>

              <p class="text-[11px] text-slate-400 leading-tight truncate">
                Concentración actual de los entregables del Sprint en cada fase operativa
              </p>

              <div class="flex flex-wrap items-center gap-1.5 min-h-[22px]">
                <template v-if="kpi06CompactView === 'chart' && chartTypeByKpi.workState !== 'donut' && kpi06SeriesSplit === 'types'">
                  <button
                    v-for="tch in kpi06TypeChips"
                    :key="`k06-tp-${tch.key}`"
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
                    :class="
                      tch.active
                        ? 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-sky-400/45'
                        : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                    "
                    @click.stop="toggleKpi06TypeChip(tch.key)"
                  >
                    <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: tch.color }" />
                    <span>{{ tch.label }}</span>
                  </button>
                  <button
                    v-if="hiddenKpi06TypeKeys.length > 0"
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-bold bg-sky-500/15 border border-sky-400/45 text-sky-300 whitespace-nowrap"
                    @click.stop="resetKpi06AllFilters"
                  >
                    ↺ Todos
                  </button>
                </template>
                <template v-else>
                  <button
                    v-for="st in orderedWorkflowStatuses"
                    :key="`chip-ws-${st.key}`"
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
                    :class="
                      isWorkStatusVisible(st.key)
                        ? 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-sky-400/45'
                        : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                    "
                    @click.stop="toggleWorkStatusSeries(st.key)"
                  >
                    <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: resolveStatusThemeColor(st.key) }" />
                    <span>
                      {{ st.shortLabel || resolveCleanAxisStatusName(st) }} ·
                      <template v-if="isWorkStateHoursMode">{{ st.hoursFormatted || '0h 00m' }} ({{ st.count }})</template>
                      <template v-else>{{ st.count }}</template>
                    </span>
                  </button>
                  <button
                    v-if="hiddenWorkStatusKeys.length > 0"
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-bold bg-sky-500/15 border border-sky-400/45 text-sky-300 whitespace-nowrap"
                    @click.stop="resetKpi06AllFilters"
                  >
                    ↺ Todos
                  </button>
                </template>
              </div>
            </div>

            <div class="flex-1 min-h-[246px] flex items-center justify-center py-2.5 my-0.5">
              <template v-if="kpi06CompactView === 'chart'">
                <EpicEChart
                  v-if="kpi06CompactChartModel.hasData"
                  :height="236"
                  class="bento-chart-canvas"
                  :option="kpi06CompactChartModel.option"
                  @select="onKpi06CanvasSelect"
                />
                <div v-else class="text-xs text-slate-400 text-center py-10">
                  Sin tareas visibles para los filtros seleccionados
                </div>
              </template>

              <div
                v-else-if="kpi06CompactView === 'ranking'"
                class="w-full min-h-[236px] max-h-[244px] overflow-y-auto custom-bento-scroll space-y-1 pr-1 flex flex-col justify-center"
              >
                <div
                  v-for="st in workStateRankingStatuses"
                  :key="`rk-${st.key}`"
                  role="button"
                  tabindex="0"
                  class="flex items-center justify-between gap-2 rounded-md bg-[#152036]/80 hover:bg-[#1c2b48] px-2.5 py-1 text-[11.5px] leading-tight cursor-pointer transition-colors"
                  @click.stop="openKpiModal('kpi02', { statusItem: st })"
                >
                  <span class="inline-flex items-center gap-1.5 min-w-0 truncate font-medium text-slate-200">
                    <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: st.color }" />
                    <span class="truncate">{{ st.cleanLabel }}</span>
                  </span>
                  <div class="flex-1 max-w-[115px] h-1.5 rounded-full bg-[#0b111e] overflow-hidden">
                    <div class="h-full rounded-full" :style="{ width: `${st.barWidthPct}%`, backgroundColor: st.color }" />
                  </div>
                  <span class="font-kpi font-bold text-white tabular-nums shrink-0 text-[11px]">
                    <template v-if="isWorkStateHoursMode">{{ st.hoursFormatted }} · {{ fmtNum(st.hoursPct) }}% ({{ st.count }})</template>
                    <template v-else-if="unitModes.workStateChart === 'count'">{{ st.count }} ({{ fmtNum(st.pct) }}%)</template>
                    <template v-else>{{ fmtNum(st.pct) }}% ({{ st.count }})</template>
                  </span>
                </div>
              </div>

              <div
                v-else
                class="w-full h-[208px] overflow-y-auto custom-bento-scroll space-y-1.5 pr-1"
              >
                <div
                  v-for="phase in workStateFunnelPhases"
                  :key="`fn-${phase.id}`"
                  role="button"
                  tabindex="0"
                  class="rounded-md bg-[#152036]/85 hover:bg-[#1c2b48] border border-white/[0.05] px-2.5 py-1.5 cursor-pointer transition-colors"
                  @click.stop="openKpiModal('kpi02', { phaseItem: phase })"
                >
                  <div class="flex items-center justify-between text-xs">
                    <span class="font-semibold text-white inline-flex items-center gap-1.5">
                      <span class="w-2 h-2 rounded-full" :style="{ backgroundColor: phase.color }" />
                      <span>{{ phase.label }}</span>
                      <span class="text-[10px] text-slate-400 font-kpi">({{ phase.scaleBadge }})</span>
                    </span>
                    <strong class="font-kpi text-sky-300 tabular-nums text-[11px]">
                      <template v-if="isWorkStateHoursMode">{{ phase.hoursFormatted }} · {{ fmtNum(phase.hoursPct) }}%</template>
                      <template v-else>{{ fmtNum(phase.pct) }}% ({{ phase.count }})</template>
                    </strong>
                  </div>
                  <div class="h-1.5 w-full rounded-full bg-[#0b111e] overflow-hidden mt-1">
                    <div class="h-full rounded-full" :style="{ width: `${phase.barWidthPct}%`, backgroundColor: phase.color }" />
                  </div>
                </div>
              </div>
            </div>

            <div class="pt-2.5 mt-1 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[10.5px] shrink-0">
              <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 font-semibold">
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="kpi06CompactView === 'chart' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'"
                  @click.stop="kpi06CompactView = 'chart'"
                >
                  Gráfica
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="kpi06CompactView === 'ranking' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'"
                  @click.stop="kpi06CompactView = 'ranking'"
                >
                  Lista
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="kpi06CompactView === 'funnel' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'"
                  @click.stop="kpi06CompactView = 'funnel'"
                >
                  Embudo
                </button>
              </div>

              <button
                v-if="kpi02View.prApprovedCount > 0"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-200 truncate tabular-nums transition-colors"
                :title="PR_APPROVED_GOVERNANCE_NOTE"
                @click.stop="openKpiModal('kpi02', { subFilterLabel: 'PR Aprobado (pend. pasar a QA)' })"
              >
                <span class="truncate">⚠️ {{ kpi02View.prApprovedCount }} listas en código pend. QA</span>
                <span class="text-amber-300 shrink-0">↗</span>
              </button>
              <button
                v-else
                type="button"
                class="cursor-pointer text-slate-400 hover:text-sky-300 font-kpi font-semibold tabular-nums"
                @click.stop="openKpiModal('kpi02')"
              >
                {{ kpi02View.totalCount }} tareas ↗
              </button>
            </div>
          </section>

          <!-- 2) lg:col-span-6 — Cuellos de Botella por Dificultad -->
          <section
            v-else-if="sec3Id === 'bottleneck'"
            data-dnd-id="bottleneck"
            :draggable="armedDragId === 'bottleneck'"
            @dragstart="onDragStartCard('sec3a', 'bottleneck', $event)"
            @dragover.prevent="onDragOverCard('sec3a', 'bottleneck', $event)"
            @dragleave="onDragLeaveCard('bottleneck', $event)"
            @drop.prevent="onDropCard('sec3a', 'bottleneck', $event)"
            @dragend="onDragEndCard"
            class="lg:col-span-6 epic-exec-card relative flex flex-col justify-between lg:min-h-[410px]"
            :class="[
              isAnyTipActive(['kpi03_bottom']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'bottleneck'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'bottleneck'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
          >
            <div class="space-y-1.5 pb-2.5 mb-1 border-b border-white/[0.07] shrink-0">
              <div
                class="flex flex-wrap items-center justify-between gap-1.5"
              >
                <div class="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 shrink-0"
                    @mouseenter="armHandleDrag('bottleneck')"
                    @mouseleave="disarmHandleDrag('bottleneck')"
                    @mousedown="armHandleDrag('bottleneck')"
                    @mouseup="disarmHandleDrag('bottleneck')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>

                  <div
                    data-exec-tip-container
                    class="relative inline-flex items-center gap-1.5 min-w-0"
                    @mouseenter="onTipMouseEnter('kpi03_bottom')"
                    @mouseleave="onTipMouseLeave('kpi03_bottom')"
                    @click.stop
                  >
                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1 text-left focus:outline-none group/kpitip min-w-0"
                      @click.stop="toggleTipPin('kpi03_bottom')"
                    >
                      <h3 class="text-[13px] font-bold tracking-normal text-white group-hover/kpitip:text-amber-300 truncate">
                        Cuellos de Botella por Dificultad
                      </h3>
                      <span
                        class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border shrink-0"
                        :class="isTipPinned('kpi03_bottom') ? 'bg-sky-400 text-slate-950 border-sky-300' : 'bg-[#0d1424] text-slate-400 border-white/15'"
                      >
                        <Info class="w-2.5 h-2.5" />
                      </span>
                    </button>

                    <div
                      v-show="isTipOpen('kpi03_bottom')"
                      role="dialog"
                      class="absolute right-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                      :class="isTipPinned('kpi03_bottom') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                      @click.stop
                    >
                      <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                        <span class="text-[10.5px] font-bold font-kpi text-amber-300 uppercase">Cuellos de Botella</span>
                        <span class="rounded px-1.5 py-0.5 text-[9px] font-semibold border border-white/[0.08] bg-white/[0.05] text-slate-300">
                          {{ isTipPinned('kpi03_bottom') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                        </span>
                      </div>
                      <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                        <p class="text-slate-200">
                          <strong class="text-amber-300">Qué mide:</strong> Cómo se acumulan los entregables de dificultad Alta, Media, Baja o Sin estimar en las distintas fases y colas de espera.
                        </p>
                        <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                          <strong class="text-sky-300">Lectura Directiva:</strong> Permite distinguir si la demora de un ciclo obedece a alta complejidad técnica concentrada o a falta de dimensionamiento previo en la planificación.
                        </p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="cursor-pointer rounded border border-amber-400/35 bg-amber-500/10 hover:bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-kpi font-semibold text-amber-300 shrink-0 transition-colors"
                    @click.stop="openKpiModal('kpi03')"
                  >
                    Detalle ↗
                  </button>
                </div>

                <div class="inline-flex items-center gap-1 flex-wrap shrink-0" @click.stop>
                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="bottleneckAxisMode === 'complexity' ? 'bg-amber-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="setBottleneckDimension('complexity')"
                    >
                      Dificultad
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="bottleneckAxisMode === 'queues' ? 'bg-amber-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="setBottleneckDimension('queues')"
                    >
                      Colas
                    </button>
                  </div>

                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      v-for="cOpt in KPI_LOCAL_CHART_OPTIONS"
                      :key="`bn-c-${cOpt.type}`"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="chartTypeByKpi.bottleneck === cOpt.type ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="setKpiChartType('bottleneck', cOpt.type)"
                    >
                      {{ cOpt.label }}
                    </button>
                  </div>

                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      v-if="isHoursModeActive"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.bottleneckChart === 'hours' ? 'bg-amber-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.bottleneckChart = 'hours'"
                    >
                      Horas
                    </button>
                    <button
                      v-for="mOpt in [{ k: 'pct', l: '%' }, { k: 'days', l: 'Días' }, { k: 'count', l: 'Cant.' }]"
                      :key="`bn-m-${mOpt.k}`"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.bottleneckChart === mOpt.k ? 'bg-amber-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.bottleneckChart = mOpt.k"
                    >
                      {{ mOpt.l }}
                    </button>
                  </div>
                </div>
              </div>

              <p class="text-[11px] text-slate-400 leading-tight truncate">
                Impacto del nivel de complejidad en la retención de tareas por etapa
              </p>

              <div class="flex flex-wrap items-center gap-1.5 min-h-[22px]">
                <button
                  v-for="ch in bottleneckFilterChips"
                  :key="`bn-ch-${ch.key}`"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
                  :class="[
                    ch.isNad ? 'nad-tip' : '',
                    ch.active
                      ? 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-amber-400/45'
                      : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                  ]"
                  :data-nad-tip="ch.isNad ? 'NAD: No asignado por el Dev' : undefined"
                  :title="ch.isNad ? undefined : ch.fullLabel || ch.label"
                  @click.stop="toggleBottleneckChip(ch.key)"
                >
                  <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: ch.color }" />
                  <span>{{ ch.label }}</span>
                </button>
                <button
                  v-if="hiddenBottleneckSeriesKeys.length > 0"
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-bold bg-amber-500/15 border border-amber-400/45 text-amber-300 whitespace-nowrap"
                  @click.stop="resetBottleneckChips"
                >
                  ↺ Todos
                </button>
              </div>
            </div>

            <div class="flex-1 min-h-[246px] flex items-center justify-center py-2.5 my-0.5">
              <EpicEChart
                v-if="bottleneckCompactChartModel.hasData"
                :height="236"
                  class="bento-chart-canvas"
                :option="bottleneckCompactChartModel.option"
                @select="onBottleneckCanvasSelect"
              />
              <div v-else class="text-xs text-slate-400 text-center py-10">
                Sin entregables visibles en este filtro
              </div>
            </div>

            <div class="pt-2.5 mt-1 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[10.5px] tabular-nums shrink-0">
              <div class="inline-flex items-center gap-2 min-w-0 truncate text-slate-300">
                <span>
                  En espera: <strong class="font-kpi text-white">{{ kpi03View.totalWaitingCount }} tareas</strong>
                  ({{ fmtNum(kpi03View.avgWaitDays) }}d promedio)
                </span>
                <span v-if="kpi03View.complexityDataMissing" class="text-amber-300/90 hidden sm:inline">
                  · Dificultad sin cargar en ClickUp
                </span>
              </div>

              <button
                type="button"
                class="cursor-pointer font-kpi font-semibold text-sky-300 hover:underline shrink-0"
                @click.stop="openKpiModal('kpi03')"
              >
                Ver Tareas en Cola ↗
              </button>
            </div>
          </section>
        </template>
      </div>

      <!-- FILA 3B PANORÁMICA (lg:col-span-12 · ~348px): REPARTO DEL SPRINT POR TIPO Y ETAPA -->
      <section
        class="w-full epic-exec-card relative flex flex-col justify-between lg:min-h-[388px]"
        :class="isAnyTipActive(['anexo_a']) ? 'z-[85]' : 'z-10'"
      >
        <div class="space-y-1.5 pb-2.5 mb-1 border-b border-white/[0.07] shrink-0">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="inline-flex items-center gap-1.5 min-w-0">
              <div
                data-exec-tip-container
                class="relative inline-flex items-center gap-1.5 min-w-0"
                @mouseenter="onTipMouseEnter('anexo_a')"
                @mouseleave="onTipMouseLeave('anexo_a')"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                  @click.stop="toggleTipPin('anexo_a')"
                >
                  <h3 class="text-[13px] font-bold tracking-normal text-white group-hover/kpitip:text-sky-300">
                    Reparto del Sprint por Tipo y Etapa
                  </h3>
                  <span
                    class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border shrink-0"
                    :class="isTipPinned('anexo_a') ? 'bg-sky-400 text-slate-950 border-sky-300' : 'bg-[#0d1424] text-slate-400 border-white/15'"
                  >
                    <Info class="w-2.5 h-2.5" />
                  </span>
                </button>

                <div
                  v-show="isTipOpen('anexo_a')"
                  role="dialog"
                  class="absolute left-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                  :class="isTipPinned('anexo_a') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                  @click.stop
                >
                  <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                    <span class="text-[10.5px] font-bold font-kpi text-sky-300 uppercase">Reparto por Tipo y Etapa</span>
                    <span class="rounded px-1.5 py-0.5 text-[9px] font-semibold border border-white/[0.08] bg-white/[0.05] text-slate-300">
                      {{ isTipPinned('anexo_a') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                    </span>
                  </div>
                  <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                    <p class="text-slate-200">
                      <strong class="text-sky-300">Qué mide:</strong> El peso que representa cada categoría de trabajo (Épicas estratégicas, Historias funcionales, Incertidumbres y Errores) tanto en el global del Sprint como dentro de cada etapa de avance.
                    </p>
                    <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                      <strong class="text-lime-300">Lectura Directiva:</strong> Revela qué tipo de iniciativas están logrando avanzar hacia producción y cuáles se están quedando rezagadas en el camino.
                    </p>
                  </div>
                </div>
              </div>

              <button
                type="button"
                class="cursor-pointer rounded border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-kpi font-semibold text-sky-300 shrink-0 transition-colors"
                @click.stop="openKpiModal(anexoADimension === 'types' ? 'kpi05' : 'kpi03')"
              >
                Detalle ↗
              </button>
            </div>

            <div class="inline-flex items-center gap-1.5 flex-wrap shrink-0" @click.stop>
              <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="anexoADimension === 'types' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="setAnexoADimensionMode('types')"
                >
                  Por Tipo de Tarea
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="anexoADimension === 'complexity' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="setAnexoADimensionMode('complexity')"
                >
                  Por Dificultad
                </button>
              </div>

              <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                <button
                  v-if="isHoursModeActive"
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                  :class="unitModes.anexoA === 'hours' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.anexoA = 'hours'"
                >
                  Horas
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                  :class="unitModes.anexoA === 'pct' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.anexoA = 'pct'"
                >
                  %
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                  :class="unitModes.anexoA === 'count' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.anexoA = 'count'"
                >
                  Cant.
                </button>
              </div>
            </div>
          </div>

          <p class="text-[11px] text-slate-400 leading-tight truncate">
            Composición estratégica de entregables en el total del ciclo y por fase
          </p>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="ch in anexoAFilterChips"
                :key="`ana-ch-${ch.key}`"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
                :class="[
                  ch.isNad ? 'nad-tip' : '',
                  ch.active
                    ? 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-sky-400/45'
                    : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                ]"
                :data-nad-tip="ch.isNad ? 'NAD: No asignado por el Dev' : undefined"
                :title="ch.isNad ? undefined : ch.fullLabel || ch.label"
                @click.stop="toggleAnexoAChip(ch.key)"
              >
                <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: ch.color }" />
                <span>{{ ch.label }}</span>
              </button>
              <button
                v-if="hiddenAnexoASeriesKeys.length > 0"
                type="button"
                class="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-bold bg-sky-500/15 border border-sky-400/45 text-sky-300 whitespace-nowrap"
                @click.stop="resetAnexoAChips"
              >
                ↺ Todos
              </button>
            </div>

            <span class="rounded bg-[#0b111e] border border-sky-400/30 px-2 py-0.5 text-[10px] font-kpi font-semibold text-sky-300 whitespace-nowrap shrink-0">
              Viendo: {{ anexoAChartModel.activePhaseLabel }}
            </span>
          </div>
        </div>

        <div class="flex-1 min-h-[258px] flex items-center justify-center py-2">
          <EpicEChart
            v-if="anexoAChartModel.hasData"
            :height="252"
            class="bento-chart-canvas"
            :option="anexoAChartModel.option"
            @axis-pointer="onAnexoAAxisPointer"
            @hover-out="onAnexoAHoverOut"
            @select="onAnexoACanvasSelect"
          />
          <div v-else class="text-xs text-slate-400 text-center py-12">
            Carga un CSV de ClickUp para ver el reparto por tipo y etapa
          </div>
        </div>
      </section>
    </section>

    <!-- ==================================================================== -->
    <!-- SECCIÓN 4 · AVANCE Y CARGA DE TRABAJO POR PERSONA (~376px PAREJOS)   -->
    <!-- ==================================================================== -->
    <section
      aria-label="Sección 4 · Avance y Carga de Trabajo por Persona"
      class="space-y-2 epic-section-fade"
      :class="isAnyTipActive(['kpi08', 'dev_workload']) ? 'relative z-[90]' : 'relative z-10'"
    >
      <div class="flex items-center justify-between gap-2 px-0.5">
        <span class="text-xs sm:text-sm font-kpi font-extrabold uppercase tracking-[0.09em] text-slate-200">
          SECCIÓN 4 · AVANCE Y CARGA DE TRABAJO POR PERSONA
        </span>
      </div>

      <div
        class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
        @dragover.prevent
        @drop.prevent="onDropCard('sec4', dragOverPanelId, $event)"
      >
        <template v-for="sec4Id in section4KpisOrder" :key="sec4Id">
          <!-- 1) lg:col-span-6 — Avance Individual por Persona (KPI 08) -->
          <section
            v-if="sec4Id === 'kpi08'"
            data-dnd-id="kpi08"
            :draggable="armedDragId === 'kpi08'"
            @dragstart="onDragStartCard('sec4', 'kpi08', $event)"
            @dragover.prevent="onDragOverCard('sec4', 'kpi08', $event)"
            @dragleave="onDragLeaveCard('kpi08', $event)"
            @drop.prevent="onDropCard('sec4', 'kpi08', $event)"
            @dragend="onDragEndCard"
            class="lg:col-span-6 epic-exec-card relative flex flex-col justify-between lg:min-h-[410px]"
            :class="[
              isAnyTipActive(['kpi08']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'kpi08'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi08'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
          >
            <div class="space-y-1.5 pb-2.5 mb-1 border-b border-white/[0.07] shrink-0">
              <div
                class="flex flex-wrap items-center justify-between gap-1.5"
              >
                <div class="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 shrink-0"
                    @mouseenter="armHandleDrag('kpi08')"
                    @mouseleave="disarmHandleDrag('kpi08')"
                    @mousedown="armHandleDrag('kpi08')"
                    @mouseup="disarmHandleDrag('kpi08')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>

                  <div
                    data-exec-tip-container
                    class="relative inline-flex items-center gap-1.5 min-w-0"
                    @mouseenter="onTipMouseEnter('kpi08')"
                    @mouseleave="onTipMouseLeave('kpi08')"
                    @click.stop
                  >
                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1 text-left focus:outline-none group/kpitip min-w-0"
                      @click.stop="toggleTipPin('kpi08')"
                    >
                      <h3 class="text-[13px] font-bold tracking-normal text-white group-hover/kpitip:text-sky-300 truncate">
                        Avance Individual por Persona
                      </h3>
                      <span class="text-[10px] font-kpi font-semibold text-slate-400 shrink-0">(KPI 08)</span>
                      <span
                        class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border shrink-0"
                        :class="isTipPinned('kpi08') ? 'bg-sky-400 text-slate-950 border-sky-300' : 'bg-[#0d1424] text-slate-400 border-white/15'"
                      >
                        <Info class="w-2.5 h-2.5" />
                      </span>
                    </button>

                    <div
                      v-show="isTipOpen('kpi08')"
                      role="dialog"
                      class="absolute left-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                      :class="isTipPinned('kpi08') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                      @click.stop
                    >
                      <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                        <span class="text-[10.5px] font-bold font-kpi text-sky-300 uppercase">KPI 08 · Avance Individual</span>
                        <span class="rounded px-1.5 py-0.5 text-[9px] font-semibold border border-white/[0.08] bg-white/[0.05] text-slate-300">
                          {{ isTipPinned('kpi08') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                        </span>
                      </div>
                      <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                        <p class="text-slate-200">
                          <strong class="text-sky-300">Qué mide:</strong> El grado de cumplimiento real, carga asignada (y horas registradas en App Web) de cada integrante del equipo, visibilizando además tareas sin responsable asignado.
                        </p>
                        <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                          <strong class="text-lime-300">Lectura Directiva:</strong> Permite evaluar el ritmo de entrega individual, equilibrar cargas operativas y corregir de inmediato entregables huérfanos sin dueño.
                        </p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="cursor-pointer rounded border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-kpi font-semibold text-sky-300 shrink-0 transition-colors"
                    @click.stop="openKpiModal('kpi06')"
                  >
                    Detalle ↗
                  </button>

                  <button
                    v-if="kpi06View.unassignedCount > 0"
                    type="button"
                    class="cursor-pointer rounded border border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-kpi font-semibold text-amber-300 shrink-0 tabular-nums transition-colors"
                    @click.stop="openKpiModal('kpi06', { unassignedOnly: true })"
                  >
                    ⚠️ {{ kpi06View.unassignedCount }} Sin asignar ↗
                  </button>
                </div>

                <div class="inline-flex items-center gap-1 flex-wrap shrink-0" @click.stop>
                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="kpi08ChartOrientation === 'pie' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="kpi08ChartOrientation = 'pie'"
                    >
                      Torta
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="kpi08ChartOrientation === 'horizontal' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="kpi08ChartOrientation = 'horizontal'"
                    >
                      Barras
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="kpi08ChartOrientation === 'vertical' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="kpi08ChartOrientation = 'vertical'"
                    >
                      Columnas
                    </button>
                  </div>

                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      v-if="isHoursModeActive"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.devColumn === 'hours' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devColumn = 'hours'"
                    >
                      Horas
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.devColumn === 'pct' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devColumn = 'pct'"
                    >
                      %
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.devColumn === 'count' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devColumn = 'count'"
                    >
                      Cant.
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.devColumn === 'days' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devColumn = 'days'"
                    >
                      Días
                    </button>
                  </div>
                </div>
              </div>

              <p class="text-[11px] text-slate-400 leading-tight truncate">
                Cumplimiento ponderado y volumen efectivo atendido por cada responsable
              </p>
            </div>

            <!-- Cuerpo inferior dividido en 2 zonas: Filtros verticales a la izquierda + Gráfico grande a la derecha -->
            <div class="flex-1 min-h-[288px] flex flex-col sm:flex-row items-stretch gap-3 pt-2" @click.stop>
              <!-- Columna vertical izquierda de filtros por integrante -->
              <div class="sm:w-[156px] shrink-0 flex sm:flex-col flex-wrap gap-1.5 sm:pr-2.5 sm:border-r border-white/[0.06] max-h-[286px] overflow-y-auto custom-bento-scroll content-start">
                <div class="hidden sm:flex items-center justify-between gap-1 px-0.5 pb-0.5">
                  <span class="text-[9.5px] font-kpi font-bold uppercase tracking-wider text-slate-400">
                    Integrantes
                  </span>
                  <button
                    v-if="hiddenKpi08DevKeys.length > 0"
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.2 text-[9.5px] font-bold bg-sky-500/15 border border-sky-400/45 text-sky-300 whitespace-nowrap"
                    @click.stop="resetKpi08DevChips"
                  >
                    ↺ Todos
                  </button>
                </div>

                <button
                  v-for="dch in kpi08FilterChips"
                  :key="`k08-ch-${dch.key}`"
                  type="button"
                  class="cursor-pointer sm:w-full inline-flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[10.5px] font-semibold border tabular-nums transition-colors text-left"
                  :class="
                    dch.active
                      ? 'bg-[#152036]/95 border-white/[0.09] text-slate-200 hover:border-sky-400/50'
                      : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                  "
                  :title="dch.fullName"
                  @click.stop="toggleKpi08DevChip(dch.key)"
                >
                  <span class="inline-flex items-center gap-1.5 min-w-0 truncate">
                    <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: dch.color }" />
                    <span class="truncate">{{ dch.shortName }}</span>
                  </span>
                  <strong class="font-kpi text-[10px] text-white shrink-0">{{ dch.valStr }}</strong>
                </button>

                <button
                  v-if="hiddenKpi08DevKeys.length > 0"
                  type="button"
                  class="sm:hidden cursor-pointer rounded-lg px-2 py-1 text-[10px] font-bold bg-sky-500/15 border border-sky-400/45 text-sky-300 whitespace-nowrap"
                  @click.stop="resetKpi08DevChips"
                >
                  ↺ Todos
                </button>
              </div>

              <!-- Área derecha: Gráfico grande con altura completa (~284px) -->
              <div class="flex-1 min-w-0 flex items-center justify-center">
                <EpicEChart
                  v-if="kpi08ChartModel.hasData"
                  :key="`kpi08-chart-${kpi08ChartOrientation}`"
                  :height="284"
                  class="bento-chart-canvas"
                  :option="kpi08ChartModel.option"
                  @select="onKpi08CanvasSelect"
                />
                <div v-else class="text-xs text-slate-400 text-center py-12">
                  Sin integrantes activos en el corte actual
                </div>
              </div>
            </div>
          </section>

          <!-- 2) lg:col-span-6 — Carga y Estado por Persona (Semáforo de 5 Bloques Apilados) -->
          <section
            v-else-if="sec4Id === 'workload'"
            data-dnd-id="workload"
            :draggable="armedDragId === 'workload'"
            @dragstart="onDragStartCard('sec4', 'workload', $event)"
            @dragover.prevent="onDragOverCard('sec4', 'workload', $event)"
            @dragleave="onDragLeaveCard('workload', $event)"
            @drop.prevent="onDropCard('sec4', 'workload', $event)"
            @dragend="onDragEndCard"
            class="lg:col-span-6 epic-exec-card relative flex flex-col justify-between lg:min-h-[410px]"
            :class="[
              isAnyTipActive(['dev_workload']) ? 'z-[85]' : 'z-10',
              draggingPanelId === 'workload'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'workload'
                  ? 'ring-2 ring-sky-400/45 !border-sky-400/70'
                  : ''
            ]"
          >
            <div class="space-y-1.5 pb-2.5 mb-1 border-b border-white/[0.07] shrink-0">
              <div
                class="flex flex-wrap items-center justify-between gap-1.5"
              >
                <div class="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 shrink-0"
                    @mouseenter="armHandleDrag('workload')"
                    @mouseleave="disarmHandleDrag('workload')"
                    @mousedown="armHandleDrag('workload')"
                    @mouseup="disarmHandleDrag('workload')"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>

                  <div
                    data-exec-tip-container
                    class="relative inline-flex items-center gap-1.5 min-w-0"
                    @mouseenter="onTipMouseEnter('dev_workload')"
                    @mouseleave="onTipMouseLeave('dev_workload')"
                    @click.stop
                  >
                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1 text-left focus:outline-none group/kpitip min-w-0"
                      @click.stop="toggleTipPin('dev_workload')"
                    >
                      <h3 class="text-[13px] font-bold tracking-normal text-white group-hover/kpitip:text-lime-300 truncate">
                        Carrera de Avance por Persona
                      </h3>
                      <span
                        class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border shrink-0"
                        :class="isTipPinned('dev_workload') ? 'bg-sky-400 text-slate-950 border-sky-300' : 'bg-[#0d1424] text-slate-400 border-white/15'"
                      >
                        <Info class="w-2.5 h-2.5" />
                      </span>
                    </button>

                    <div
                      v-show="isTipOpen('dev_workload')"
                      role="dialog"
                      class="absolute right-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
                      :class="isTipPinned('dev_workload') ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
                      @click.stop
                    >
                      <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                        <span class="text-[10.5px] font-bold font-kpi text-lime-300 uppercase">Carrera de Avance por Persona</span>
                        <span class="rounded px-1.5 py-0.5 text-[9px] font-semibold border border-white/[0.08] bg-white/[0.05] text-slate-300">
                          {{ isTipPinned('dev_workload') ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                        </span>
                      </div>
                      <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                        <p class="text-slate-200">
                          <strong class="text-lime-300">Qué mide:</strong> Cómo se acumula el aporte de cada miembro del equipo etapa tras etapa, desde el trabajo pendiente hasta los entregables listos y validados.
                        </p>
                        <p class="text-slate-300 pt-1 border-t border-white/[0.06]">
                          <strong class="text-sky-300">Lectura Directiva:</strong> Compara quiénes ya tienen la mayor parte de su compromiso en recta final de entrega frente a quiénes aún concentran carga en etapas tempranas.
                        </p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="cursor-pointer rounded border border-lime-400/35 bg-lime-500/10 hover:bg-lime-500/20 px-1.5 py-0.5 text-[10px] font-kpi font-semibold text-lime-300 shrink-0 transition-colors"
                    @click.stop="openKpiModal('kpi06')"
                  >
                    Detalle ↗
                  </button>
                </div>

                <div class="inline-flex items-center gap-1 flex-wrap shrink-0" @click.stop>
                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1 rounded border border-sky-400/40 bg-[#162137] hover:bg-[#1e2c48] px-2 py-0.5 text-[10px] font-kpi font-bold text-sky-300 transition-colors"
                    @click.stop="replayCarreraChart"
                  >
                    <span>▶ Reproducir</span>
                  </button>

                  <div class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold">
                    <button
                      v-if="isHoursModeActive"
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.devWorkload === 'hours' ? 'bg-lime-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devWorkload = 'hours'"
                    >
                      Horas
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.devWorkload === 'pct' ? 'bg-lime-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devWorkload = 'pct'"
                    >
                      %
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                      :class="unitModes.devWorkload === 'count' ? 'bg-lime-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devWorkload = 'count'"
                    >
                      Cant.
                    </button>
                  </div>
                </div>
              </div>

              <p class="text-[11px] text-slate-400 leading-tight truncate">
                {{ carreraDynamicSubtitle }}
              </p>

              <!-- Fila 2: Chips por integrante con cifra fija -->
              <div class="flex flex-wrap items-center gap-1.5 min-h-[22px]">
                <button
                  v-for="sch in workloadSemaphoreChips"
                  :key="`wl-ch-${sch.key}`"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
                  :class="
                    sch.active
                      ? 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-lime-400/45'
                      : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                  "
                  :title="sch.fullName"
                  @click.stop="toggleWorkloadStateChip(sch.key)"
                >
                  <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: sch.color }" />
                  <span>{{ sch.label }}</span>
                </button>
                <button
                  v-if="hiddenWorkloadStateKeys.length > 0"
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-bold bg-lime-500/15 border border-lime-400/45 text-lime-300 whitespace-nowrap"
                  @click.stop="resetWorkloadStateChips"
                >
                  ↺ Todos
                </button>
              </div>
            </div>

            <div class="h-[245px] flex items-center justify-center pt-1" @click.stop>
              <EpicEChart
                v-if="personWorkloadChartModel.hasData"
                :height="242"
                :replay-key="carreraReplayKey"
                class="bento-chart-canvas"
                :option="personWorkloadChartModel.option"
                @select="onWorkloadCanvasSelect"
              />
              <div v-else class="text-xs text-slate-400 text-center py-12">
                Sin integrantes activos en el corte actual
              </div>
            </div>
          </section>
        </template>
      </div>
    </section>

    <!-- ==================================================================== -->
    <!-- 5. MÉTRICAS FIJADAS Y PERSONALIZADAS (OCULTO POR FLAG)               -->
    <!-- ==================================================================== -->
    <section
      v-if="ENABLE_CUSTOM_METRICS_SECTION && evaluatedCustomMetrics.length > 0"
      class="epic-exec-card space-y-3"
    >
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <article
          v-for="card in bentoCustomMetricCards"
          :key="card.metric.recipeId"
          class="lg:col-span-6 rounded-xl border border-white/[0.06] bg-[#152036]/90 p-3.5 cursor-pointer"
          @click="openKpiModal('custom', { metric: card.metric })"
        >
          <h4 class="text-xs font-bold tracking-normal text-white truncate">{{ card.metric.name }}</h4>
          <EpicEChart
            v-if="card.chartModel.hasData"
            :height="190"
            class="bento-chart-canvas mt-2"
            :option="card.chartModel.option"
          />
        </article>
      </div>
    </section>

    <!-- ==================================================================== -->
    <!-- 6. MODAL EJECUTIVO AUDITABLE (`z-[9999]`, `max-w-7xl w-[96vw]`)      -->
    <!-- ==================================================================== -->
    <Teleport to="body">
      <div
        v-if="auditModal.isOpen"
        class="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-5 bg-black/85 backdrop-blur-md"
        @click.self="closeAuditModal"
      >
        <div
          class="relative w-[96vw] max-w-7xl max-h-[92vh] flex flex-col rounded-2xl border border-white/15 bg-[#070A0F] shadow-[0_0_70px_rgba(0,0,0,0.95)] text-slate-100 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <!-- 1. Encabezado -->
          <div class="flex items-start justify-between gap-4 border-b border-white/[0.07] bg-[#0B0F17] p-4 sm:p-5 pr-14 relative shrink-0">
            <div class="space-y-1.5 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span
                  class="rounded-md px-2.5 py-0.5 text-[11px] font-mono font-bold border"
                  :style="{
                    borderColor: `${auditModal.accentHex}66`,
                    backgroundColor: `${auditModal.accentHex}1A`,
                    color: auditModal.accentHex
                  }"
                >
                  {{ auditModal.kpiTag }}
                </span>
                <span
                  class="rounded-full px-3 py-0.5 text-xs font-mono font-black text-[#070A0F]"
                  :style="{ backgroundColor: auditModal.accentHex }"
                >
                  {{ auditModal.currentValueBadge }}
                </span>
                <span
                  v-if="isHoursModeActive && auditModal.webHoursPill"
                  class="inline-flex items-center gap-1.5 rounded-full border border-[#22D3EE]/50 bg-[#22D3EE]/15 px-3 py-0.5 text-xs font-mono font-bold text-[#22D3EE] shadow-[0_0_12px_rgba(34,211,238,0.22)]"
                >
                  <Clock class="h-3.5 w-3.5 shrink-0" />
                  <span>{{ auditModal.webHoursPill }}</span>
                </span>
              </div>

              <h3 class="text-lg sm:text-xl font-black text-white tracking-tight">
                {{ auditModal.title }}
              </h3>

              <p class="text-xs text-slate-300 leading-relaxed max-w-4xl">
                {{ auditModal.explanation }}
              </p>

              <!-- Cabecera de período del Sprint + acceso al Consolidado Mensual (exclusivo App Web) -->
              <div
                v-if="isWebSquadContext && auditModal.isHoursAudit"
                class="flex flex-wrap items-center gap-2.5 pt-1.5"
              >
                <span class="inline-flex items-center gap-1.5 rounded-xl border border-[#00D4FF]/35 bg-[#111827] px-3 py-1 text-xs font-mono font-semibold text-white">
                  <Calendar class="h-3.5 w-3.5 text-[#00D4FF] shrink-0" />
                  <span>Corte del Sprint{{ sprintPeriodCutLabel ? ` · ${sprintPeriodCutLabel}` : '' }}</span>
                </span>

                <button
                  v-if="sortedMonthlyConsolidationMonths.length > 0"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-[#00D4FF]/45 bg-[#00D4FF]/12 px-3 py-1 text-xs font-mono font-bold text-[#00D4FF] hover:bg-[#00D4FF]/20 transition"
                  @click="closeAuditModal(); openMonthlyConsolidationModal()"
                >
                  <Clock class="h-3.5 w-3.5 shrink-0" />
                  <span>{{ monthlyConsolidationButtonLabel }}</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              class="cursor-pointer absolute top-4 right-4 z-20 rounded-xl border border-white/15 bg-white/[0.06] p-2 text-slate-300 hover:bg-white/15 hover:text-white transition"
              title="Cerrar modal"
              @click="closeAuditModal"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <!-- 2. Tarjetas de Sub-Métricas del KPI -->
          <div
            v-if="auditModal.subMetrics.length > 0"
            class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 border-b border-white/[0.07] bg-[#0B0F17] px-4 sm:px-5 py-3 shrink-0"
          >
            <div
              v-for="(sub, sIdx) in auditModal.subMetrics"
              :key="sIdx"
              role="button"
              tabindex="0"
              class="group/subtip relative cursor-pointer rounded-xl border p-2.5 text-left transition-all duration-200 flex flex-col justify-between gap-1"
              :class="[
                auditModal.activeSubFilterLabel === sub.label
                  ? 'bg-white/[0.08]'
                  : sub.isAmberWarning
                    ? 'border-amber-500/40 bg-amber-500/[0.07] hover:border-amber-400/70'
                    : 'border-white/[0.07] bg-[#0B0F17]/90 hover:border-white/25'
              ]"
              :style="
                auditModal.activeSubFilterLabel === sub.label
                  ? {
                      borderColor: sub.isAmberWarning ? '#F59E0B' : activeTheme.colors.primary,
                      boxShadow: `0 0 16px ${sub.isAmberWarning ? '#F59E0B' : activeTheme.colors.primary}35`
                    }
                  : {}
              "
              @click="toggleSubMetricFilter(sub)"
              @keydown.enter="toggleSubMetricFilter(sub)"
            >
              <div>
                <div class="flex items-center justify-between gap-1.5">
                  <span
                    class="text-[11px] font-bold"
                    :class="[
                      sub.isNad || sub.label === 'NAD' ? 'nad-tip text-amber-300' : 'truncate',
                      sub.isAmberWarning ? 'text-amber-300' : 'text-slate-400'
                    ]"
                    :data-nad-tip="sub.isNad || sub.label === 'NAD' ? 'NAD: No asignado por el Dev' : undefined"
                    :title="sub.isNad || sub.label === 'NAD' ? undefined : sub.label"
                  >
                    {{ sub.label }}
                  </span>
                  <button
                    v-if="sub.tooltip"
                    type="button"
                    data-exec-tip-container
                    class="relative inline-flex items-center justify-center w-4 h-4 rounded-full border shrink-0 transition-all cursor-pointer"
                    :class="
                      isTipPinned(`sub_${sub.label}`)
                        ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                        : isTipOpen(`sub_${sub.label}`)
                          ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                          : 'bg-[#111827] text-slate-400 border-white/15 hover:text-cyan-300'
                    "
                    @mouseenter.stop="onTipMouseEnter(`sub_${sub.label}`)"
                    @mouseleave.stop="onTipMouseLeave(`sub_${sub.label}`)"
                    @click.stop="toggleTipPin(`sub_${sub.label}`)"
                  >
                    <Info class="h-3 w-3" />
                  </button>
                </div>
                <div
                  class="font-mono text-base sm:text-lg font-black mt-0.5 truncate tabular-nums"
                  :class="[
                    sub.isNad ? 'nad-tip inline-block' : '',
                    sub.isAmberWarning || sub.isNad ? 'text-amber-200' : 'text-white'
                  ]"
                  :data-nad-tip="sub.isNad ? 'NAD: No asignado por el Dev' : undefined"
                >
                  {{ sub.value }}
                </div>
                <div class="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                  {{ sub.hint }}
                </div>
              </div>

              <!-- Tooltip flotante explicativo fijable (ⓘ) -->
              <div
                v-if="sub.tooltip"
                v-show="isTipOpen(`sub_${sub.label}`)"
                data-exec-tip-container
                role="dialog"
                class="absolute left-0 top-full mt-1.5 w-64 sm:w-72 rounded-xl border bg-[#0B0F19]/98 p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md pointer-events-auto"
                :class="isTipPinned(`sub_${sub.label}`) ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-[#00D4FF]/40'"
                @mouseenter.stop="onTipMouseEnter(`sub_${sub.label}`)"
                @mouseleave.stop="onTipMouseLeave(`sub_${sub.label}`)"
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                  <div class="flex items-center gap-1.5 flex-wrap min-w-0">
                    <p class="text-[10.5px] font-bold font-kpi text-[#00D4FF] uppercase tracking-wider truncate">
                      {{ sub.label }}
                    </p>
                    <span
                      class="rounded px-1.5 py-0.5 text-[9px] font-semibold border whitespace-nowrap"
                      :class="
                        isTipPinned(`sub_${sub.label}`)
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                      "
                    >
                      {{ isTipPinned(`sub_${sub.label}`) ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                    </span>
                  </div>
                  <button
                    v-if="isTipPinned(`sub_${sub.label}`)"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                    title="Cerrar guía fija"
                    @click.stop="closeTip(`sub_${sub.label}`)"
                  >
                    <X class="w-3.5 h-3.5" />
                  </button>
                </div>
                <p class="text-[11px] text-slate-200 leading-relaxed mt-2">
                  {{ sub.tooltip }}
                </p>
              </div>

              <!-- Alerta ámbar clickeable debajo cuando existen horas/tareas en PR Aprobado -->
              <button
                v-if="sub.amberAlert"
                type="button"
                class="mt-1 cursor-pointer w-full flex items-center justify-between gap-1 rounded-lg border px-2 py-1 text-[10px] font-mono font-bold transition text-left"
                :class="
                  auditModal.activeSubFilterLabel === sub.amberAlert.label
                    ? 'border-amber-400 bg-amber-500/25 text-amber-100 ring-1 ring-amber-400/50'
                    : 'border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/22 text-amber-200'
                "
                :title="PR_APPROVED_GOVERNANCE_NOTE"
                @mousedown.stop
                @keydown.enter.stop="toggleSubMetricFilter({ label: sub.amberAlert.label, tasks: sub.amberAlert.tasks })"
                @click.stop.prevent="toggleSubMetricFilter({ label: sub.amberAlert.label, tasks: sub.amberAlert.tasks })"
              >
                <span class="truncate">{{ sub.amberAlert.text }}</span>
                <span class="text-amber-300 shrink-0">↗</span>
              </button>
            </div>
          </div>

          <!-- 3. Barra de Filtros Desbloqueados -->
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 border-b border-white/[0.07] bg-[#0B0F17]/80 px-4 sm:px-5 py-3 shrink-0">
            <div class="relative flex-1 max-w-md">
              <Search class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                v-model="auditModal.searchQuery"
                type="text"
                placeholder="Buscar Task ID, tarea, responsable, padre, estado..."
                class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] pl-9 pr-3 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:border-[#22D3EE] focus:outline-none"
              />
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <!-- Chip dedicado para auditar PR Aprobado pendiente de pasar a QA en Horas Netas -->
              <button
                v-if="auditModal.isHoursAudit && (kpi04View.prApprovedNetHoursMs > 0 || kpi04View.prApprovedTasksCount > 0)"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-mono font-bold transition"
                :class="
                  auditModal.activeSubFilterLabel === 'PR Aprobado (pend. pasar a QA)'
                    ? 'border-amber-400 bg-amber-500/25 text-amber-100 ring-1 ring-amber-400/50'
                    : 'border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/22 text-amber-200'
                "
                :title="PR_APPROVED_GOVERNANCE_NOTE"
                @click="toggleSubMetricFilter({ label: 'PR Aprobado (pend. pasar a QA)', tasks: kpi04View.prApprovedHoursTasks })"
              >
                <span>
                  ⚠ PR Aprobado · Pend. pasar a QA ({{ fmtPct1(kpi04View.prApprovedHoursPct) }}% · {{ kpi04View.prApprovedHoursFormatted }})
                </span>
              </button>
              <span
                v-if="auditModal.activeSubFilterLabel"
                class="inline-flex items-center gap-1.5 rounded-xl border border-[#22D3EE]/45 bg-[#22D3EE]/15 px-2.5 py-1 text-[11px] font-mono font-bold text-[#22D3EE]"
              >
                <span>Filtro: {{ auditModal.activeSubFilterLabel }}</span>
              </span>

              <select
                v-model="auditModal.selectedStatus"
                class="cursor-pointer rounded-xl border border-white/15 bg-[#070A0F] px-3 py-1.5 text-xs font-mono text-white focus:border-[#22D3EE] focus:outline-none"
                @change="handleAuditSelectChange"
              >
                <option value="ALL">Todos los estados ({{ auditModal.baseTasks.length }})</option>
                <option
                  v-for="stOpt in auditModalStatusOptions"
                  :key="`kpi-st-${stOpt.label}`"
                  :value="stOpt.label"
                >
                  {{ stOpt.label }} ({{ stOpt.count }})
                </option>
              </select>

              <select
                v-model="auditModal.selectedType"
                class="cursor-pointer rounded-xl border border-white/15 bg-[#070A0F] px-3 py-1.5 text-xs font-mono text-white focus:border-[#22D3EE] focus:outline-none"
                @change="handleAuditSelectChange"
              >
                <option value="ALL">Todos los tipos</option>
                <option
                  v-for="tOpt in AGILE_TASK_TYPE_OPTIONS"
                  :key="`kpi-tp-${tOpt}`"
                  :value="tOpt"
                >
                  {{ tOpt }}
                </option>
              </select>

              <button
                v-if="hasActiveAuditFilter"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-mono font-bold transition"
                :style="{
                  borderColor: `${activeTheme.colors.primary}66`,
                  backgroundColor: `${activeTheme.colors.primary}1F`,
                  color: activeTheme.colors.primary
                }"
                @click="resetAuditModalFilters"
              >
                <RotateCcw class="h-3.5 w-3.5" />
                <span>Ver todas ({{ auditModal.baseTasks.length }})</span>
              </button>

              <span class="text-xs font-mono text-slate-300 ml-1">
                Mostrando <strong class="text-white">{{ modalDisplayedTasks.length }}</strong> de <strong class="text-white">{{ auditModal.baseTasks.length }}</strong> tareas
              </span>
            </div>
          </div>

          <!-- 4. Tabla Auditable Sin Recorte Lateral -->
          <div class="flex-1 overflow-y-auto p-4 sm:p-5 custom-bento-scroll">
            <div
              v-if="modalDisplayedTasks.length > 0"
              class="overflow-x-auto lg:overflow-visible rounded-xl border border-white/[0.07] bg-[#0B0F17]/80"
            >
              <table class="min-w-[860px] lg:min-w-0 w-full table-fixed text-left text-xs border-collapse">
                <thead class="border-b border-white/[0.07] bg-[#070A0F] text-[10px] font-mono uppercase text-slate-400">
                  <tr>
                    <th class="w-[10%] px-2.5 py-2.5">Task ID</th>
                    <th class="w-[23%] px-2.5 py-2.5">Tarea / Relación Padre</th>
                    <th class="w-[12%] px-2 py-2.5">Tipo Agile</th>
                    <th class="w-[13%] px-2 py-2.5">Responsable</th>
                    <th class="w-[13%] px-2 py-2.5 text-center">Estado · %</th>
                    <th class="w-[9%] px-2 py-2.5 text-center">Prio / Dif.</th>
                    <th class="w-[9%] px-2 py-2.5 text-center">
                      <template v-if="auditModal.kpiKey === 'kpi03'">Espera</template>
                      <template v-else-if="isHoursModeActive">Horas / Días</template>
                      <template v-else>Días</template>
                    </th>
                    <th class="w-[11%] min-w-[96px] px-2.5 py-2.5 text-right">CLICKUP</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5 font-mono">
                  <tr
                    v-for="task in modalDisplayedTasks"
                    :key="task.uid"
                    class="hover:bg-white/[0.03] transition"
                  >
                    <td class="px-2.5 py-2.5 truncate">
                      <a
                        :href="task.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-bold text-[#22D3EE] hover:underline inline-flex items-center gap-1 truncate max-w-full"
                        :title="`#${task.taskId}`"
                      >
                        <span class="truncate">#{{ task.taskId }}</span>
                      </a>
                    </td>

                    <td class="px-2.5 py-2.5 font-sans min-w-0">
                      <div class="font-semibold text-white truncate" :title="task.taskName">
                        {{ task.taskName }}
                      </div>

                      <div
                        v-if="task.parentName"
                        class="mt-1 flex items-center gap-1 min-w-0 font-mono text-[10px]"
                      >
                        <a
                          v-if="task.parentUrl"
                          :href="task.parentUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.2 text-amber-300 hover:bg-amber-500/20 truncate max-w-full"
                          :title="`Padre: ${task.parentName}`"
                        >
                          <Folder class="h-2.5 w-2.5 shrink-0" />
                          <span class="truncate">{{ task.parentName }}</span>
                        </a>
                        <span
                          v-else
                          class="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.2 text-amber-300 truncate max-w-full"
                          :title="`Padre: ${task.parentName}`"
                        >
                          <Folder class="h-2.5 w-2.5 shrink-0" />
                          <span class="truncate">{{ task.parentName }}</span>
                        </span>
                      </div>

                      <div
                        v-if="task.typeKey === 'bugError' || task.isCrossSupport || auditModal.kpiKey === 'kpi07'"
                        class="mt-1 flex items-center gap-1 flex-wrap text-[10px] font-mono"
                      >
                        <span
                          v-if="task.bugOriginSummary"
                          class="rounded bg-white/[0.05] border border-white/[0.07] px-1.5 py-0.2 text-slate-300 truncate max-w-full"
                          :title="task.bugOriginSummary"
                        >
                          {{ task.bugOriginSummary }}
                        </span>
                        <span
                          v-if="task.isCrossSupport"
                          class="rounded border border-[#22D3EE]/45 bg-[#22D3EE]/15 px-1.5 py-0.2 font-bold text-[#22D3EE]"
                        >
                          🤝 Apoyo cruzado
                        </span>
                      </div>
                    </td>

                    <td class="px-2 py-2.5">
                      <span
                        class="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold truncate max-w-full"
                        :style="{
                          border: `1px solid ${resolvePillThemeColor(task.typeKey)}66`,
                          backgroundColor: `${resolvePillThemeColor(task.typeKey)}18`,
                          color: resolvePillThemeColor(task.typeKey)
                        }"
                        :title="task.typeLabel"
                      >
                        {{ task.typeLabel }}
                      </span>
                    </td>

                    <td
                      class="px-2 py-2.5 min-w-0"
                      :title="
                        task.isUnassigned || task.primaryAssignee === 'Sin responsable' || task.primaryAssignee === 'Sin asignar' || task.primaryAssignee === 'NAD'
                          ? 'Sin asignar'
                          : task.allAssigneesLabel
                      "
                    >
                      <div class="inline-flex items-center gap-1 max-w-full">
                        <span
                          v-if="task.isUnassigned || task.primaryAssignee === 'Sin responsable' || task.primaryAssignee === 'Sin asignar' || task.primaryAssignee === 'NAD'"
                          class="inline-flex items-center rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300/90"
                        >
                          Sin asignar
                        </span>
                        <span
                          v-else
                          class="truncate text-slate-200 font-sans font-medium"
                        >
                          {{ task.primaryAssignee }}
                        </span>
                        <span
                          v-if="task.extraAssigneesCount > 0"
                          class="rounded-full border border-[#22D3EE]/40 bg-[#22D3EE]/15 px-1 py-0.2 text-[9.5px] font-bold text-[#22D3EE] shrink-0"
                        >
                          +{{ task.extraAssigneesCount }}
                        </span>
                      </div>
                    </td>

                    <td class="px-2 py-2.5 text-center">
                      <span
                        class="inline-flex items-center justify-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold truncate max-w-full"
                        :style="statusBadgeInlineStyle(task)"
                        :title="`${task.statusLabel} (${task.progressPct}%)`"
                      >
                        <span class="truncate">{{ task.statusLabel }}</span>
                        <span class="opacity-85 shrink-0">{{ task.progressPct }}%</span>
                      </span>
                    </td>

                    <td class="px-2 py-2.5 text-center text-[10.5px]">
                      <div
                        class="truncate"
                        :class="task.priority.isCritical ? 'text-orange-400 font-bold' : 'text-slate-300'"
                      >
                        {{ task.priority.label }}
                      </div>
                      <div class="mt-0.5 flex justify-center">
                        <span
                          v-if="COMPLEXITY_PILL_CLASS[task.complexity]"
                          class="inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold"
                          :class="COMPLEXITY_PILL_CLASS[task.complexity]"
                        >
                          {{ task.complexity }}
                        </span>
                        <span
                          v-else
                          :class="NC_BADGE_CLASS"
                          data-nad-tip="NAD: No asignado por el Dev"
                        >
                          NAD
                        </span>
                      </div>
                    </td>

                    <td class="px-2 py-2.5 text-center text-[10.5px] min-w-0">
                      <template v-if="auditModal.kpiKey === 'kpi03'">
                        <div class="font-bold text-amber-300">
                          <span v-if="task.waitDays !== null" class="truncate block">{{ fmtNum(task.waitDays) }}d</span>
                          <span
                            v-else
                            :class="NC_BADGE_CLASS"
                            data-nad-tip="NAD: No asignado por el Dev"
                          >
                            NAD
                          </span>
                        </div>
                        <div
                          class="mt-0.5 text-[9.5px]"
                          :class="
                            kpi03View.isMrDataMissing
                              ? 'text-slate-400'
                              : 'text-slate-300'
                          "
                        >
                          <span v-if="kpi03View.isMrDataMissing" class="truncate block">MR sin datos</span>
                          <span v-else-if="task.hasMrApprover" class="truncate block">{{ task.mrApproverPrimary }}</span>
                          <span
                            v-else
                            :class="NC_BADGE_CLASS"
                            data-nad-tip="NAD: No asignado por el Dev"
                          >
                            NAD
                          </span>
                        </div>
                      </template>
                      <template v-else-if="isHoursModeActive">
                        <div
                          :class="
                            task.timeLoggedMinutes > 0
                              ? 'font-extrabold text-[#22D3EE] drop-shadow-[0_0_6px_rgba(34,211,238,0.45)]'
                              : 'text-slate-500'
                          "
                        >
                          {{ task.timeLoggedFormatted }}
                        </div>
                        <div class="text-[9.5px] text-slate-400 truncate">
                          {{ task.buildDays !== null ? `${fmtNum(task.buildDays)}d const.` : 'En curso' }}
                        </div>
                      </template>
                      <template v-else>
                        <div class="font-bold text-slate-200 truncate">
                          {{ task.buildDays !== null ? `${fmtNum(task.buildDays)}d` : 'En curso' }}
                        </div>
                      </template>
                    </td>

                    <td class="px-2.5 py-2.5 text-right whitespace-nowrap">
                      <a
                        :href="task.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-1 rounded-lg border border-[#22D3EE]/40 bg-[#22D3EE]/10 px-2 py-1 text-[10.5px] font-sans font-bold text-[#22D3EE] hover:bg-[#22D3EE]/20 hover:text-white transition"
                      >
                        <span>Abrir ↗</span>
                      </a>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div
              v-else
              class="rounded-xl border border-dashed border-white/[0.07] bg-[#0B0F17]/50 py-12 text-center text-xs font-mono text-slate-400 space-y-2"
            >
              <p>No hay tareas que coincidan con el filtro seleccionado.</p>
              <button
                v-if="hasActiveAuditFilter"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#22D3EE]/40 bg-[#22D3EE]/15 px-3 py-1.5 text-xs font-bold text-[#22D3EE] hover:bg-[#22D3EE]/25 transition"
                @click="resetAuditModalFilters"
              >
                Ver todas ({{ auditModal.baseTasks.length }})
              </button>
            </div>
          </div>

          <!-- Pie del Modal -->
          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-[#0B0F17] px-4 sm:px-5 py-3 text-xs font-mono text-slate-400 shrink-0">
            <span>🔗 Enlace directo homologado: https://app.clickup.com/t/{Task ID}</span>
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-white/15 bg-white/[0.06] px-4 py-1.5 font-sans text-xs font-bold text-white hover:bg-white/15 transition"
              @click="closeAuditModal"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ==================================================================== -->
    <!-- MODAL AUDITOR DEL CONSOLIDADO MENSUAL DE HORAS (EXCLUSIVO APP WEB)   -->
    <!-- ==================================================================== -->
    <Teleport to="body">
      <div
        v-if="isWebSquadContext && isMonthlyConsolidationModalOpen && activeMonthlyModalSummary"
        class="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-5 bg-black/85 backdrop-blur-md"
        @click.self="isMonthlyConsolidationModalOpen = false"
      >
        <div
          class="relative w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[#1e293b] bg-[#0B0F19] shadow-[0_0_70px_rgba(0,0,0,0.95)] text-slate-100 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <div class="relative border-b border-white/[0.08] bg-[#111827] px-5 py-4 pr-14 space-y-2 shrink-0">
            <div class="flex flex-wrap items-center gap-2.5">
              <span class="inline-flex items-center gap-1.5 rounded-full border border-[#00D4FF]/40 bg-[#0B0F19] px-3 py-0.5 text-[11px] font-mono font-bold text-[#00D4FF] uppercase tracking-wider">
                App Web · Consolidado Mensual
              </span>
              <span class="inline-flex items-center gap-1.5 rounded-full border border-[#A3E635]/40 bg-[#A3E635]/10 px-3 py-0.5 text-xs font-mono font-bold text-[#A3E635]">
                Total Neto: {{ activeMonthlyModalSummary.formattedHours }}
              </span>
              <span class="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0B0F19] px-3 py-0.5 text-xs font-mono text-slate-300">
                {{ activeMonthlyModalSummary.uniqueTasksCount }} tareas únicas ({{ activeMonthlyModalSummary.uniqueTasksWithHours }} con horas) · {{ activeMonthlyModalSummary.omittedDuplicateTaskCount }} duplicadas omitidas
              </span>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="space-y-1">
                <h3 class="text-lg sm:text-xl font-black text-white tracking-tight">
                  Auditoría Mensual de Horas — {{ activeMonthlyModalSummary.fullMonthHeaderLabel }}
                </h3>
                <p class="text-xs text-slate-300 leading-relaxed max-w-4xl">
                  Consolida los Sprints quincenales del mes calendario sin duplicar tareas por <code class="text-[#00D4FF]">Task ID</code> y sin sumar <code class="text-slate-400">Time Logged Rolled Up</code>, descontando únicamente las horas ya imputadas en meses previos.
                </p>
              </div>

              <div class="relative shrink-0">
                <Calendar class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#00D4FF]" />
                <select
                  v-model="monthlyAuditSelectedKey"
                  aria-label="Cambiar mes en modal auditor mensual"
                  class="h-8 rounded-xl border border-white/15 bg-[#0B0F19] pl-8 pr-7 text-xs font-mono font-semibold text-white focus:border-[#00D4FF] focus:outline-none appearance-none cursor-pointer"
                >
                  <option
                    v-for="m in sortedMonthlyConsolidationMonths"
                    :key="`dash-audit-m-${m.monthKey}`"
                    :value="m.monthKey"
                  >
                    {{ m.fullMonthHeaderLabel || m.monthLabel }}
                  </option>
                </select>
                <ChevronDown class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              </div>
            </div>

            <button
              type="button"
              class="cursor-pointer absolute top-4 right-4 z-20 rounded-xl border border-white/15 bg-white/[0.06] p-2 text-slate-300 hover:bg-white/15 hover:text-white transition"
              title="Cerrar modal"
              @click="isMonthlyConsolidationModalOpen = false"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <div class="border-b border-white/[0.07] bg-[#0B0F19] px-4 sm:px-5 py-3 space-y-3 shrink-0">
            <div v-if="activeMonthlyModalDevelopersWithHours.length > 0" class="flex flex-wrap items-center gap-2">
              <button
                v-for="dev in activeMonthlyModalDevelopersWithHours"
                :key="`dash-audit-dev-${dev.key}`"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-mono transition"
                :class="
                  monthlyAuditDevFilter?.key === dev.key
                    ? 'border-[#00D4FF] bg-[#00D4FF]/15 text-white ring-1 ring-[#00D4FF]/40'
                    : 'border-[#1e293b] bg-[#111827] hover:border-[#00D4FF]/50 text-slate-200'
                "
                :title="dev.isUnassigned ? 'Filtrar tareas sin asignar' : `Filtrar tareas de ${dev.name}`"
                @click="toggleMonthlyModalDevFilter(dev)"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="dev.isUnassigned ? 'bg-amber-400' : 'bg-[#A3E635]'" />
                <span class="font-sans font-semibold text-white">{{ dev.isUnassigned ? 'Sin asignar' : dev.name }}</span>
                <strong class="text-[#00D4FF] tabular-nums">{{ dev.formattedHours }}</strong>
                <span v-if="activeMonthlyModalSummary.totalNetHoursMs > 0" class="text-[10.5px] text-slate-400 tabular-nums">
                  ({{ dev.formattedSharePercent || fmtPct1(dev.sharePercent) }}%)
                </span>
              </button>
            </div>

            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div class="flex items-center gap-2 flex-wrap flex-1">
                <div class="relative flex-1 min-w-[220px] max-w-md">
                  <Search class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    v-model="monthlyAuditSearch"
                    type="text"
                    placeholder="Buscar Task ID, tarea, sprint, responsable o estado..."
                    class="w-full rounded-xl border border-white/10 bg-[#111827] pl-9 pr-3 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:border-[#00D4FF] focus:outline-none"
                  />
                </div>
                <button
                  v-if="monthlyAuditDevFilter"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-[#00D4FF]/45 bg-[#00D4FF]/15 px-3 py-1.5 text-xs font-mono font-bold text-[#00D4FF] hover:bg-[#00D4FF]/25 transition"
                  @click="monthlyAuditDevFilter = null"
                >
                  <span>Dev: {{ monthlyAuditDevFilter.isUnassigned ? 'Sin asignar' : monthlyAuditDevFilter.name }}</span>
                  <X class="h-3.5 w-3.5" />
                </button>
              </div>
              <span class="text-xs font-mono text-slate-400">
                Mostrando <strong class="text-white">{{ filteredMonthlyModalTasks.length }}</strong> de <strong class="text-white">{{ activeMonthlyModalSummary.uniqueTasksCount || activeMonthlyModalSummary.tasks?.length || 0 }}</strong> tareas únicas
              </span>
            </div>
          </div>

          <div class="flex-1 overflow-y-auto p-4 sm:p-5">
            <div class="overflow-x-auto lg:overflow-visible rounded-xl border border-[#1e293b] bg-[#111827]/70">
              <table class="min-w-[840px] w-full text-left text-xs border-collapse">
                <thead class="border-b border-white/[0.07] bg-[#0B0F19] text-[10px] font-mono uppercase text-slate-400">
                  <tr>
                    <th class="px-3 py-2.5">Task ID</th>
                    <th class="px-3 py-2.5">Tarea</th>
                    <th class="px-3 py-2.5">Sprint</th>
                    <th class="px-3 py-2.5">Responsable</th>
                    <th class="px-3 py-2.5">Estado</th>
                    <th class="px-3 py-2.5 text-right">Horas Netas</th>
                    <th class="px-3 py-2.5 text-right">CLICKUP</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5 font-mono">
                  <tr
                    v-for="t in filteredMonthlyModalTasks"
                    :key="`dash-audit-t-${t.taskId}-${t.sprintName}`"
                    class="hover:bg-white/[0.03] transition"
                  >
                    <td class="px-3 py-2.5 whitespace-nowrap">
                      <a
                        v-if="t.taskId !== '—'"
                        :href="t.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-bold text-[#00D4FF] hover:underline"
                      >
                        #{{ t.taskId }}
                      </a>
                      <span v-else class="text-slate-500">—</span>
                    </td>
                    <td class="px-3 py-2.5 font-sans font-medium text-white max-w-xs truncate" :title="t.taskName">
                      {{ t.taskName }}
                    </td>
                    <td class="px-3 py-2.5 text-slate-300 truncate max-w-[180px]" :title="t.sprintName">
                      {{ formatCleanSprintTitle(t.sprintName) }}
                    </td>
                    <td
                      class="px-3 py-2.5 font-sans text-slate-200 max-w-[180px]"
                      :title="
                        t.isUnassigned || t.assigneesLabel === 'Sin responsable' || t.assigneesLabel === 'Sin asignar' || t.assigneesLabel === 'NAD'
                          ? 'Sin asignar'
                          : t.assigneesLabel
                      "
                    >
                      <span
                        v-if="t.isUnassigned || t.assigneesLabel === 'Sin responsable' || t.assigneesLabel === 'Sin asignar' || t.assigneesLabel === 'NAD'"
                        class="inline-flex items-center rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300/90"
                      >
                        Sin asignar
                      </span>
                      <span v-else class="truncate block">{{ t.assigneesLabel }}</span>
                    </td>
                    <td class="px-3 py-2.5 text-slate-300">
                      {{ t.statusLabel }}
                    </td>
                    <td class="px-3 py-2.5 text-right font-bold tabular-nums" :class="t.netMs > 0 ? 'text-[#00D4FF]' : 'text-slate-500'">
                      {{ t.formattedNetHours }}
                    </td>
                    <td class="px-3 py-2.5 text-right whitespace-nowrap">
                      <a
                        v-if="t.taskId !== '—'"
                        :href="t.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-1 rounded-lg border border-[#00D4FF]/40 bg-[#00D4FF]/10 px-2.5 py-1 text-[10.5px] font-sans font-bold text-[#00D4FF] hover:bg-[#00D4FF]/20 hover:text-white transition"
                      >
                        <span>Abrir ↗</span>
                      </a>
                      <span v-else class="text-slate-600">—</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ==================================================================== -->
    <!-- BOTÓN DISCRETO IR ARRIBA ↑ (SIN MASCOTA FLOTANTE — NO TAPA ANEXO B)  -->
    <!-- ==================================================================== -->
    <button
      type="button"
      aria-label="Ir arriba"
      :tabindex="isScrollTopVisible ? 0 : -1"
      :aria-hidden="isScrollTopVisible ? 'false' : 'true'"
      class="epic-fab-option-idle fixed bottom-5 right-5 z-40 w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition-all duration-200 focus:outline-none"
      :class="
        isScrollTopVisible
          ? 'opacity-100 translate-y-0 pointer-events-auto'
          : 'opacity-0 translate-y-2 pointer-events-none'
      "
      title="Ir arriba ↑"
      @click.stop="scrollToTop"
    >
      <svg
        viewBox="0 0 24 24"
        class="w-4 h-4"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M12 19V5" />
        <path d="m5 12 7-7 7 7" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
select option {
  background-color: #0B0F17 !important;
  color: #ffffff !important;
}

/* Tarjeta Ejecutiva Compacta (Cero overflow-hidden para blindar popovers ⓘ 📌) */
.epic-exec-card {
  background: linear-gradient(180deg, #10192d 0%, #0d1424 100%);
  border: 1px solid #1c2b48;
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 12px 28px -8px rgba(0, 0, 0, 0.65);
  overflow: visible !important;
  transition: border-color 220ms ease, box-shadow 220ms ease;
}

.epic-exec-card:hover {
  border-color: rgba(56, 189, 248, 0.45);
  box-shadow: 0 14px 32px -8px rgba(0, 0, 0, 0.72), 0 0 18px -6px rgba(14, 165, 233, 0.18);
}

/* Transición de entrada sedosa y limpia a nivel de sección (sin rebotes ni duplicados) */
@keyframes epicSmoothFade {
  from {
    opacity: 0;
    transform: translate3d(0, 6px, 0);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.epic-section-fade {
  animation: epicSmoothFade 0.32s cubic-bezier(0.22, 1, 0.36, 1) both;
}

/* Transición fluida del ancho de barras en KPI 01–04 desde 0% */
.epic-kpi-progress-bar {
  transition: width 750ms cubic-bezier(0.25, 1, 0.5, 1);
}

@media (prefers-reduced-motion: reduce) {
  .epic-section-fade {
    animation: none !important;
    opacity: 1 !important;
    transform: none !important;
  }
  .epic-kpi-progress-bar {
    transition: none !important;
  }
}

.epic-fab-option-active {
  background: linear-gradient(135deg, #00D4FF 0%, #0EA5E9 100%);
  color: #0B0F19;
  border: 2.5px solid rgba(132, 204, 22, 0.95);
  box-shadow:
    0 0 0 3px rgba(132, 204, 22, 0.28),
    0 0 18px 4px rgba(132, 204, 22, 0.65),
    0 0 34px 8px rgba(14, 165, 233, 0.38);
}

.epic-fab-option-idle {
  background-color: #111827;
  color: #BAE6FD;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55);
}

.epic-fab-option-idle:hover {
  color: #ffffff;
  border-color: rgba(14, 165, 233, 0.65);
  background-color: #182235;
}

/* Canvas ECharts: sin recortar líneas guía ni etiquetas externas */
.bento-chart-canvas {
  width: 100%;
  overflow: visible !important;
}

.bento-chart-canvas :deep(div),
.bento-chart-canvas :deep(svg),
.bento-chart-canvas :deep(canvas) {
  overflow: visible !important;
}

[draggable="true"] {
  -webkit-user-drag: element;
}

.epic-dnd-placeholder {
  border: 1.5px dashed rgba(56, 189, 248, 0.55) !important;
  background: rgba(15, 23, 42, 0.45) !important;
  box-shadow: inset 0 0 24px rgba(14, 165, 233, 0.1) !important;
}

.epic-dnd-placeholder > * {
  opacity: 0.45 !important;
  pointer-events: none !important;
  transition: opacity 140ms ease;
}

.custom-bento-scroll::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}
.custom-bento-scroll::-webkit-scrollbar-track {
  background: rgba(11, 15, 23, 0.5);
  border-radius: 9999px;
}
.custom-bento-scroll::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.16);
  border-radius: 9999px;
}
.custom-bento-scroll::-webkit-scrollbar-thumb:hover {
  background: var(--bento-primary, #0ea5e9);
}
</style>
