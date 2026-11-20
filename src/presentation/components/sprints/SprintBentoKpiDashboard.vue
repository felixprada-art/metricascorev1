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
  onBeforeUnmount,
  defineAsyncComponent
} from 'vue'
import { useRoute } from 'vue-router'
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
  Scale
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
import epicMascotFabUrl from '../../../assets/epic-mascot-fab.png'

// Gráficas reactivas con Apache ECharts (carga diferida del canvas + transición universal)
const EpicEChart = defineAsyncComponent(() => import('../EpicEChart.vue'))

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

function resolveStatusThemeColor(statusKey, fallbackHex = '#64748B') {
  const norm = String(statusKey || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, ' ')
  return activeTheme.value.colors.statuses?.[norm] || fallbackHex
}

function resolvePillThemeColor(pillKey, fallbackHex = '#22D3EE') {
  return activeTheme.value.colors.pills?.[pillKey] || fallbackHex
}

const hoveredTipId = ref(null)
const pinnedTipId = ref(null)
const workStateGuideRef = ref(null)

function isTipOpen(id) {
  return Boolean(id && (hoveredTipId.value === id || pinnedTipId.value === id))
}

function isTipPinned(id) {
  return Boolean(id && pinnedTipId.value === id)
}

function onTipMouseEnter(id) {
  if (!id) return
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
    if (draggingPanelId.value || draggingDevKey.value) {
      cancelBentoPointerDndImmediate()
    } else if (pinnedTipId.value || hoveredTipId.value) {
      closeTip()
    } else if (isMonthlyConsolidationModalOpen.value) {
      isMonthlyConsolidationModalOpen.value = false
    } else if (auditModal.isOpen) {
      closeAuditModal()
    }
  }
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('click', handleDocumentClick)
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('scroll', handleWindowScroll, { passive: true, capture: true })
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('scroll', handleWindowScroll, { passive: true })
    handleWindowScroll()
  }
})

onBeforeUnmount(() => {
  cancelBentoPointerDndImmediate()
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', handleDocumentClick)
    document.removeEventListener('keydown', handleKeyDown)
    document.removeEventListener('scroll', handleWindowScroll, { capture: true })
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('scroll', handleWindowScroll)
  }
})

// Flags de control desactivados por defecto (oculta controles de quitar/ocultar KPIs y sección de Nuevas Métricas sin borrar lógica)
const ENABLE_KPI_VISIBILITY_CONTROLS = false
const ENABLE_CUSTOM_METRICS_SECTION = false
const storedHiddenKpis = ref([])
const hiddenKpis = computed(() =>
  ENABLE_KPI_VISIBILITY_CONTROLS ? storedHiddenKpis.value : []
)

// ============================================================================
// 2. BARRA DE CONTROL EJECUTIVA, SCROLL-TO-TOP Y SELECTORES LOCALES DE GRÁFICA
// ============================================================================
const activeFocusTab = ref('all')
const subNavBarRef = ref(null)
const isScrolledPast = ref(false)
const isScrollTopVisible = ref(false)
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
  { type: 'donut', label: 'Dona', title: 'Gráfica Dona / Circular' },
  { type: 'bar', label: 'Barras', title: 'Gráfica de Barras' },
  { type: 'area', label: 'Área', title: 'Gráfica de Línea / Área' }
])

const chartTypeByKpi = reactive({
  workState: 'donut',
  bottleneck: 'donut',
  bugs: 'donut'
})

function setKpiChartType(kpiKey, nextType) {
  if (!kpiKey || !nextType) return
  if (chartTypeByKpi[kpiKey] === nextType) return
  chartTypeByKpi[kpiKey] = nextType
}

// ============================================================================
// DRAG & DROP FÍSICO REAL (FLOATING GHOST 60FPS + PLACEHOLDER + FLIP + LOCALSTORAGE)
// ============================================================================
const BENTO_KPI_ORDER_STORAGE_PREFIX = 'metricas_kpi_order_v3_'
const BENTO_KPI08_DEVS_STORAGE_PREFIX = 'metricasv2_kpi08_devs_'

const CANONICAL_TOP_KPIS_ORDER = Object.freeze(['kpi01', 'kpi02', 'kpi03', 'kpi04'])
const CANONICAL_MIDDLE_KPIS_ORDER = Object.freeze(['kpi05', 'kpi06', 'kpi07', 'kpi08'])

const topKpisOrder = ref([...CANONICAL_TOP_KPIS_ORDER])
const middleKpisOrder = ref([...CANONICAL_MIDDLE_KPIS_ORDER])
const customDevOrderKeys = ref([])

const draggingPanelId = ref(null)
const dragOverPanelId = ref(null)
const draggingDevKey = ref(null)
const dragOverDevKey = ref(null)

let activeBentoDndKind = null // 'panel' | 'kpi08-dev'
let activeBentoDndId = null
let activeBentoGhostEl = null
let activeBentoOffset = { x: 0, y: 0 }
let pendingBentoPointer = { x: 0, y: 0 }
let pendingHeaderDrag = null
let bentoGhostRafId = 0
let bentoLandingTimerId = 0
let lastBentoSwapAt = 0
let suppressBentoClickUntil = 0

const bentoStorageSuffix = computed(() =>
  String(props.productId || normalizePersonName(props.squadLabel) || 'default').trim()
)

const hasCustomKpiOrder = computed(() => {
  const topChanged = CANONICAL_TOP_KPIS_ORDER.some((k, idx) => topKpisOrder.value[idx] !== k)
  const midChanged = CANONICAL_MIDDLE_KPIS_ORDER.some((k, idx) => middleKpisOrder.value[idx] !== k)
  return topChanged || midChanged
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
      if (k && k.startsWith(BENTO_KPI08_DEVS_STORAGE_PREFIX)) stale.push(k)
    }
    stale.forEach((k) => localStorage.removeItem(k))
  } catch {}
}

function loadPersistedBentoOrders() {
  topKpisOrder.value = [...CANONICAL_TOP_KPIS_ORDER]
  middleKpisOrder.value = [...CANONICAL_MIDDLE_KPIS_ORDER]

  if (typeof localStorage !== 'undefined') {
    const suffix = bentoStorageSuffix.value
    try {
      const rawPanels = localStorage.getItem(`${BENTO_KPI_ORDER_STORAGE_PREFIX}${suffix}`)
      if (rawPanels) {
        const parsed = JSON.parse(rawPanels)
        if (isValidSameSet(parsed?.topKpisOrder, CANONICAL_TOP_KPIS_ORDER)) {
          topKpisOrder.value = [...parsed.topKpisOrder]
        }
        if (isValidSameSet(parsed?.middleKpisOrder, CANONICAL_MIDDLE_KPIS_ORDER)) {
          middleKpisOrder.value = [...parsed.middleKpisOrder]
        }
      }
    } catch {}
  }

  // Limpia/ignora cualquier orden viejo persistido en Ritmo por Persona para respetar ranking descendente por defecto
  purgeStaleKpi08LocalOrderKeys()
  customDevOrderKeys.value = []
}

function savePersistedBentoPanelsOrder() {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(
      `${BENTO_KPI_ORDER_STORAGE_PREFIX}${bentoStorageSuffix.value}`,
      JSON.stringify({
        topKpisOrder: topKpisOrder.value,
        middleKpisOrder: middleKpisOrder.value
      })
    )
  } catch {}
}

function resetCanonicalKpiOrder() {
  topKpisOrder.value = [...CANONICAL_TOP_KPIS_ORDER]
  middleKpisOrder.value = [...CANONICAL_MIDDLE_KPIS_ORDER]
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(`${BENTO_KPI_ORDER_STORAGE_PREFIX}${bentoStorageSuffix.value}`)
    } catch {}
  }
}

defineExpose({ resetCanonicalKpiOrder })

function savePersistedKpi08DevsOrder(nextKeys) {
  // Ajuste manual temporal en pantalla (no sobrescribe el ranking automático al recargar ni al cambiar unidad)
  customDevOrderKeys.value = Array.isArray(nextKeys) ? nextKeys : []
}

watch(
  () => bentoStorageSuffix.value,
  () => loadPersistedBentoOrders(),
  { immediate: true }
)

function swapOrderItems(listRef, sourceId, targetId) {
  const next = [...listRef.value]
  const fromIdx = next.indexOf(sourceId)
  const toIdx = next.indexOf(targetId)
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return false
  const [moved] = next.splice(fromIdx, 1)
  next.splice(toIdx, 0, moved)
  listRef.value = next
  return true
}

function removeBentoGhostDom() {
  if (bentoGhostRafId && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(bentoGhostRafId)
    bentoGhostRafId = 0
  }
  if (bentoLandingTimerId) {
    clearTimeout(bentoLandingTimerId)
    bentoLandingTimerId = 0
  }
  if (activeBentoGhostEl && activeBentoGhostEl.parentNode) {
    activeBentoGhostEl.parentNode.removeChild(activeBentoGhostEl)
  }
  activeBentoGhostEl = null
}

function restoreBentoBodyStyles() {
  if (typeof document === 'undefined') return
  document.body.style.userSelect = ''
  document.body.style.cursor = ''
}

function cleanupBentoWindowListeners() {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointermove', onBentoPointerMove)
  window.removeEventListener('pointerup', finishBentoPointerDnd)
  window.removeEventListener('pointercancel', finishBentoPointerDnd)
  window.removeEventListener('blur', finishBentoPointerDnd)
}

function cleanupPendingHeaderDrag() {
  pendingHeaderDrag = null
  if (typeof window === 'undefined') return
  window.removeEventListener('pointermove', onPendingHeaderPointerMove)
  window.removeEventListener('pointerup', cleanupPendingHeaderDrag)
  window.removeEventListener('pointercancel', cleanupPendingHeaderDrag)
}

function cancelBentoPointerDndImmediate() {
  cleanupPendingHeaderDrag()
  cleanupBentoWindowListeners()
  restoreBentoBodyStyles()
  removeBentoGhostDom()
  draggingPanelId.value = null
  dragOverPanelId.value = null
  draggingDevKey.value = null
  dragOverDevKey.value = null
  activeBentoDndKind = null
  activeBentoDndId = null
}

function updateBentoGhostFrame() {
  bentoGhostRafId = 0
  if (!activeBentoGhostEl) return
  const tx = Math.round((pendingBentoPointer.x - activeBentoOffset.x) * 10) / 10
  const ty = Math.round((pendingBentoPointer.y - activeBentoOffset.y) * 10) / 10
  activeBentoGhostEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(1.015) rotate(0.4deg)`
}

function hasCrossedTargetThreshold(px, py, placeholderRect, targetRect, { is2DGrid = false } = {}) {
  const pCx = placeholderRect.left + placeholderRect.width / 2
  const pCy = placeholderRect.top + placeholderRect.height / 2
  const tCx = targetRect.left + targetRect.width / 2
  const tCy = targetRect.top + targetRect.height / 2

  if (is2DGrid) {
    const padX = Math.min(72, targetRect.width * 0.16)
    const padY = Math.min(72, targetRect.height * 0.16)
    const insideComfortBox =
      px >= targetRect.left + padX &&
      px <= targetRect.right - padX &&
      py >= targetRect.top + padY &&
      py <= targetRect.bottom - padY
    if (insideComfortBox) return true
  }

  const dx = tCx - pCx
  const dy = tCy - pCy

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? px >= tCx : px <= tCx
  }
  return dy >= 0 ? py >= tCy : py <= tCy
}

function isSamePanelDndGroup(a, b) {
  if (!a || !b || a === b) return false
  if (topKpisOrder.value.includes(a) && topKpisOrder.value.includes(b)) return true
  if (middleKpisOrder.value.includes(a) && middleKpisOrder.value.includes(b)) return true
  return false
}

function trySwapBentoPanels(sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) return false

  if (topKpisOrder.value.includes(sourceId) && topKpisOrder.value.includes(targetId)) {
    const changed = swapOrderItems(topKpisOrder, sourceId, targetId)
    if (changed) savePersistedBentoPanelsOrder()
    return changed
  }

  if (middleKpisOrder.value.includes(sourceId) && middleKpisOrder.value.includes(targetId)) {
    const changed = swapOrderItems(middleKpisOrder, sourceId, targetId)
    if (changed) savePersistedBentoPanelsOrder()
    return changed
  }

  return false
}

function onPendingHeaderPointerMove(event) {
  if (!pendingHeaderDrag) return
  const dx = event.clientX - pendingHeaderDrag.startX
  const dy = event.clientY - pendingHeaderDrag.startY
  if (Math.hypot(dx, dy) < 6) return
  const { itemId, sourceEl } = pendingHeaderDrag
  cleanupPendingHeaderDrag()
  startBentoPointerDnd('panel', itemId, event, sourceEl)
}

function startHeaderBentoDragThreshold(itemId, event) {
  if (event?.button !== undefined && event.button !== 0) return
  if (!itemId || typeof window === 'undefined') return
  if (
    event.target?.closest?.(
      'button, a, input, select, textarea, [data-exec-tip-container], .bento-unit-group, [data-dnd-ignore]'
    )
  ) {
    return
  }
  const sourceEl = event.currentTarget?.closest?.(`[data-bento-dnd-kind="panel"][data-dnd-id="${itemId}"]`)
  if (!sourceEl) return
  cleanupPendingHeaderDrag()
  pendingHeaderDrag = {
    itemId,
    sourceEl,
    startX: event.clientX,
    startY: event.clientY
  }
  window.addEventListener('pointermove', onPendingHeaderPointerMove)
  window.addEventListener('pointerup', cleanupPendingHeaderDrag, { once: true })
  window.addEventListener('pointercancel', cleanupPendingHeaderDrag, { once: true })
}

function onBentoPointerMove(event) {
  if (!activeBentoDndId || !activeBentoDndKind || typeof document === 'undefined') return
  suppressBentoClickUntil = Date.now() + 260

  pendingBentoPointer.x = event.clientX
  pendingBentoPointer.y = event.clientY
  if (!bentoGhostRafId && typeof requestAnimationFrame === 'function') {
    bentoGhostRafId = requestAnimationFrame(updateBentoGhostFrame)
  }

  const now = Date.now()

  if (activeBentoDndKind === 'kpi08-dev') {
    const targetRow = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest?.('[data-bento-dnd-kind="kpi08-dev"][data-dnd-id]')
    const targetKey = targetRow?.getAttribute?.('data-dnd-id') || null
    dragOverDevKey.value =
      targetKey && targetKey !== activeBentoDndId ? targetKey : null

    if (!targetRow || !targetKey || targetKey === activeBentoDndId) return
    if (now - lastBentoSwapAt < 140) return

    const safeActiveId =
      typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(activeBentoDndId) : activeBentoDndId
    const placeholderEl = document.querySelector(
      `[data-bento-dnd-kind="kpi08-dev"][data-dnd-id="${safeActiveId}"]`
    )
    const targetRect = targetRow.getBoundingClientRect()
    if (placeholderEl) {
      const placeholderRect = placeholderEl.getBoundingClientRect()
      if (!hasCrossedTargetThreshold(event.clientX, event.clientY, placeholderRect, targetRect)) {
        return
      }
    }

    const currentKeys = orderedKpi08Developers.value.map((d) => d.key)
    const fromIdx = currentKeys.indexOf(activeBentoDndId)
    const toIdx = currentKeys.indexOf(targetKey)
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return

    lastBentoSwapAt = now
    const next = [...currentKeys]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    dragOverDevKey.value = null
    savePersistedKpi08DevsOrder(next)
    return
  }

  if (activeBentoDndKind === 'panel') {
    const targetPanel = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest?.('[data-bento-dnd-kind="panel"][data-dnd-id]')
    const targetId = targetPanel?.getAttribute?.('data-dnd-id') || null
    const validTarget = isSamePanelDndGroup(activeBentoDndId, targetId)
    dragOverPanelId.value = validTarget ? targetId : null

    if (!targetPanel || !validTarget) return
    if (now - lastBentoSwapAt < 170) return

    const safeActiveId =
      typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(activeBentoDndId) : activeBentoDndId
    const placeholderEl = document.querySelector(
      `[data-bento-dnd-kind="panel"][data-dnd-id="${safeActiveId}"]`
    )
    const targetRect = targetPanel.getBoundingClientRect()
    if (placeholderEl) {
      const placeholderRect = placeholderEl.getBoundingClientRect()
      const is2DGrid = middleKpisOrder.value.includes(activeBentoDndId)
      if (
        !hasCrossedTargetThreshold(event.clientX, event.clientY, placeholderRect, targetRect, {
          is2DGrid
        })
      ) {
        return
      }
    }

    if (trySwapBentoPanels(activeBentoDndId, targetId)) {
      lastBentoSwapAt = now
      dragOverPanelId.value = null
    }
  }
}

function finishBentoPointerDnd() {
  cleanupPendingHeaderDrag()
  cleanupBentoWindowListeners()
  restoreBentoBodyStyles()

  const kind = activeBentoDndKind
  const activeId = activeBentoDndId
  activeBentoDndKind = null
  activeBentoDndId = null
  dragOverPanelId.value = null
  dragOverDevKey.value = null

  if (!activeId || !kind) {
    removeBentoGhostDom()
    draggingPanelId.value = null
    draggingDevKey.value = null
    return
  }

  suppressBentoClickUntil = Date.now() + 260
  if (bentoGhostRafId && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(bentoGhostRafId)
    bentoGhostRafId = 0
  }

  let placeholderEl = null
  if (typeof document !== 'undefined') {
    const safeId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(activeId) : activeId
    placeholderEl = document.querySelector(
      `[data-bento-dnd-kind="${kind}"][data-dnd-id="${safeId}"]`
    )
  }

  if (activeBentoGhostEl && placeholderEl) {
    const ghostRef = activeBentoGhostEl
    activeBentoGhostEl = null
    const finalRect = placeholderEl.getBoundingClientRect()
    ghostRef.style.transition =
      'transform 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 160ms ease, border-color 160ms ease'
    ghostRef.style.transform = `translate3d(${finalRect.left}px, ${finalRect.top}px, 0) scale(1) rotate(0deg)`
    ghostRef.style.boxShadow = '0 10px 24px rgba(0, 0, 0, 0.45)'
    ghostRef.style.borderColor = 'rgba(255, 255, 255, 0.12)'

    bentoLandingTimerId = window.setTimeout(() => {
      if (ghostRef.parentNode) ghostRef.parentNode.removeChild(ghostRef)
      draggingPanelId.value = null
      draggingDevKey.value = null
      bentoLandingTimerId = 0
    }, 165)
  } else {
    removeBentoGhostDom()
    draggingPanelId.value = null
    draggingDevKey.value = null
  }
}

function startBentoPointerDnd(kind, itemId, event, explicitSourceEl = null) {
  if (event?.button !== undefined && event.button !== 0) return
  if (!itemId || typeof document === 'undefined') return

  cancelBentoPointerDndImmediate()

  const safeId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(itemId) : itemId
  const sourceEl =
    explicitSourceEl ||
    event.currentTarget?.closest?.(`[data-bento-dnd-kind="${kind}"][data-dnd-id]`) ||
    document.querySelector(`[data-bento-dnd-kind="${kind}"][data-dnd-id="${safeId}"]`)
  if (!sourceEl) return

  const rect = sourceEl.getBoundingClientRect()
  activeBentoOffset = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top
  }
  pendingBentoPointer = {
    x: event.clientX,
    y: event.clientY
  }

  const ghost = sourceEl.cloneNode(true)
  const srcCanvases = sourceEl.querySelectorAll?.('canvas') || []
  const dstCanvases = ghost.querySelectorAll?.('canvas') || []
  srcCanvases.forEach((srcC, idx) => {
    const dstC = dstCanvases[idx]
    if (dstC && srcC.width > 0 && srcC.height > 0) {
      dstC.width = srcC.width
      dstC.height = srcC.height
      try {
        dstC.getContext('2d')?.drawImage(srcC, 0, 0)
      } catch {}
    }
  })

  ghost.removeAttribute('data-dnd-id')
  ghost.removeAttribute('data-bento-dnd-kind')
  ghost.querySelectorAll?.('[data-dnd-id], [data-bento-dnd-kind], [id]').forEach((el) => {
    el.removeAttribute('data-dnd-id')
    el.removeAttribute('data-bento-dnd-kind')
    el.removeAttribute('id')
  })

  Object.assign(ghost.style, {
    position: 'fixed',
    left: '0px',
    top: '0px',
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    zIndex: '9999',
    pointerEvents: 'none',
    opacity: '0.96',
    boxSizing: 'border-box',
    borderRadius: getComputedStyle(sourceEl).borderRadius || '12px',
    border: '1px solid rgba(34, 211, 238, 0.75)',
    boxShadow: '0 20px 45px rgba(0, 0, 0, 0.65), 0 0 22px rgba(34, 211, 238, 0.2)',
    backgroundColor: kind === 'kpi08-dev' ? '#182235' : '#111827',
    overflow: 'hidden',
    willChange: 'transform',
    transition: 'none',
    transformOrigin: 'center center',
    transform: `translate3d(${event.clientX - activeBentoOffset.x}px, ${event.clientY - activeBentoOffset.y}px, 0) scale(1.015) rotate(0.4deg)`
  })
  document.body.appendChild(ghost)
  activeBentoGhostEl = ghost

  document.body.style.userSelect = 'none'
  document.body.style.cursor = 'grabbing'

  activeBentoDndKind = kind
  activeBentoDndId = itemId
  if (kind === 'kpi08-dev') {
    draggingDevKey.value = itemId
  } else {
    draggingPanelId.value = itemId
  }
  suppressBentoClickUntil = Date.now() + 260

  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onBentoPointerMove)
    window.addEventListener('pointerup', finishBentoPointerDnd)
    window.addEventListener('pointercancel', finishBentoPointerDnd)
    window.addEventListener('blur', finishBentoPointerDnd)
  }
}

const initialWebSquadFlag = isAppWebContext({
  productId: props.productId,
  squadId: props.productId,
  squadName: props.squadLabel
})

const unitModes = reactive({
  kpi02Card: initialWebSquadFlag ? 'hours' : 'pct', // 'hours' (App Web) | 'pct' | 'count'
  kpi03Card: initialWebSquadFlag ? 'hours' : 'days', // 'hours' (App Web) | 'days' | 'count' | 'pct'
  kpi04Card: 'pct', // 'pct' | 'count'
  workStateChart: initialWebSquadFlag ? 'hours' : 'pct', // 'hours' (App Web) | 'pct' | 'count'
  kpi05Pills: initialWebSquadFlag ? 'hours' : 'pct', // 'hours' (App Web) | 'count' | 'pct'
  bottleneckChart: initialWebSquadFlag ? 'hours' : 'days', // 'hours' (App Web) | 'days' | 'count' | 'pct'
  bugsChart: initialWebSquadFlag ? 'hours' : 'count', // 'hours' (App Web) | 'count' | 'pct'
  devColumn: initialWebSquadFlag ? 'hours' : 'pct' // 'hours' (App Web) | 'pct' | 'days' | 'count'
})

function applyDefaultUnitModesForSquad(isWeb) {
  if (isWeb) {
    unitModes.kpi02Card = 'hours'
    unitModes.kpi03Card = 'hours'
    unitModes.workStateChart = 'hours'
    unitModes.kpi05Pills = 'hours'
    unitModes.bottleneckChart = 'hours'
    unitModes.bugsChart = 'hours'
    unitModes.devColumn = 'hours'
  } else {
    unitModes.kpi02Card = 'pct'
    unitModes.kpi03Card = 'days'
    unitModes.workStateChart = 'pct'
    unitModes.kpi05Pills = 'pct'
    unitModes.bottleneckChart = 'days'
    unitModes.bugsChart = 'count'
    unitModes.devColumn = 'pct'
  }
}

/**
 * Estado de sombreado tipo filtro en las leyendas inferiores de las gráficas:
 * Al hacer clic en una etiqueta de leyenda se activa al 100% de opacidad y el
 * resto de series/barras/tajadas pasa al 25% (`0.25`). Un segundo clic restablece.
 */
const legendHighlights = reactive({
  workState: null,
  bottleneck: null,
  bugs: null
})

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

// Toggles en vivo y vista interactiva [Ranking | Embudo] para KPI 06 Estado del Trabajo en el Flujo
const hiddenWorkStatusKeys = ref([])
const workStatePanelMode = ref('ranking') // 'ranking' | 'funnel'
const hoveredWorkStatusKey = ref(null)
const hoveredWorkPhaseKeys = ref([])
const chartHoveredStatusKey = ref(null)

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
  isAppWebContext({
    productId: props.productId,
    squadId: props.productId,
    squadName: props.squadLabel
  })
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

// Filtro opcional de rango de fechas (Desde — Hasta) dentro del Sprint activo
const dateFilterFrom = ref('')
const dateFilterTo = ref('')

const hasCustomDateRange = computed(
  () => Boolean(dateFilterFrom.value) || Boolean(dateFilterTo.value)
)

const hasActiveDateFilter = computed(() => hasCustomDateRange.value)

function clearDateWindowFilter() {
  dateFilterFrom.value = ''
  dateFilterTo.value = ''
}

// Estado aislado del Modal Auditor Mensual (sin alterar el 100% de tareas del Sprint)
const isMonthlyConsolidationModalOpen = ref(false)
const monthlyAuditSelectedKey = ref('')
const monthlyAuditSearch = ref('')
const monthlyAuditDevFilter = ref(null)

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
  () => [props.productId, activeSprintId.value, props.sprintName, isWebSquadContext.value],
  () => {
    clearDateWindowFilter()
    isMonthlyConsolidationModalOpen.value = false
    monthlyAuditSearch.value = ''
    customDevOrderKeys.value = []
    purgeStaleKpi08LocalOrderKeys()
    hiddenWorkStatusKeys.value = []
    legendHighlights.workState = null
    legendHighlights.bottleneck = null
    legendHighlights.bugs = null
    applyDefaultUnitModesForSquad(isWebSquadContext.value)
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

  const statuses = breakdown.map((st) => {
    const hoursMs = isWebSquadContext.value ? statusHoursMsMap.get(st.key) || 0 : 0
    const hoursMinutes = Math.round(hoursMs / 60_000)
    const hoursPct =
      totalSprintMs > 0 ? Math.round((hoursMs / totalSprintMs) * 1000) / 10 : 0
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
      tasks: adaptTaskCollection(st.tasks).map((t) => ({
        ...t,
        isReadyToDeliver:
          t.statusKey === 'aprobado' ||
          t.statusKey === 'listo para qa' ||
          t.statusKey === 'en qa'
      }))
    }
  })

  const allTasks = adaptTaskCollection(src.tasks).map((t) => ({
    ...t,
    isReadyToDeliver:
      t.statusKey === 'aprobado' ||
      t.statusKey === 'listo para qa' ||
      t.statusKey === 'en qa'
  }))

  const totalCount = Number(src.totalTasksCount ?? allTasks.length ?? 0)
  const approvedTasks = allTasks.filter((t) => t.statusKey === 'aprobado' || t.isApproved)
  const qaTasks = allTasks.filter(
    (t) => t.statusKey === 'listo para qa' || t.statusKey === 'en qa'
  )
  const prApprovedTasks = allTasks.filter((t) => t.statusKey === 'pr aprobado')
  const readyTasks = allTasks.filter((t) => t.isReadyToDeliver)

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
    readyTasks,
    approvedTasks,
    qaTasks,
    prApprovedTasks,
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
  { key: 'aprobado', label: 'Aprobado', progressPct: 100, fallbackColor: '#22C55E' },
  { key: 'listo para qa', label: 'Listo para QA', progressPct: 90, fallbackColor: '#14B8A6' },
  { key: 'pr aprobado', label: 'PR Aprobado', progressPct: 70, fallbackColor: '#00E5FF' },
  { key: 'en revision', label: 'En Revisión', progressPct: 50, fallbackColor: '#F97316' },
  { key: 'en progreso', label: 'En Progreso', progressPct: 25, fallbackColor: '#EAB308' },
  { key: 'por hacer', label: 'Por Hacer', progressPct: 0, fallbackColor: '#94A3B8' },
  { key: 'pausado', label: 'Pausado', progressPct: 0, fallbackColor: '#F59E0B' },
  { key: 'bloqueado', label: 'Bloqueado', progressPct: 0, fallbackColor: '#FB7185' },
  { key: 'rechazado', label: 'Rechazado', progressPct: 0, fallbackColor: '#EF4444' }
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
      name: 'Sin responsable',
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
      const devDivisor = (t) => Math.max(1, 1 + Number(t.extraAssigneesCount || 0))
      const devHoursMs = isWebSquadContext.value
        ? adaptedDevBugs.reduce((acc, t) => acc + resolveOwnTaskNetMs(t) / devDivisor(t), 0)
        : 0
      const devResHoursMs = isWebSquadContext.value
        ? dResTasks.reduce((acc, t) => acc + resolveOwnTaskNetMs(t) / devDivisor(t), 0)
        : 0
      const devOpenHoursMs = isWebSquadContext.value
        ? dOpenTasks.reduce((acc, t) => acc + resolveOwnTaskNetMs(t) / devDivisor(t), 0)
        : 0

      return {
        name: d.developer || d.name,
        isUnassigned: Boolean(d.isUnassigned),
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
  const raw = (kpi02View.value.statuses || []).filter(
    (st) => !(st.key === 'rechazado' && Number(st.count || 0) === 0 && Number(st.hoursMs || 0) === 0)
  )
  const isHours = isWorkStateHoursMode.value
  const totalHoursMs = totalSprintNetHoursMs.value
  const totalTasks = Number(kpi02View.value.totalCount || 0)

  const sorted = [...raw].sort((a, b) => {
    if (isHours) {
      const diffHours = Number(b.hoursMs || 0) - Number(a.hoursMs || 0)
      if (diffHours !== 0) return diffHours
      return Number(b.count || 0) - Number(a.count || 0)
    }
    const diffCount = Number(b.count || 0) - Number(a.count || 0)
    if (diffCount !== 0) return diffCount
    return Number(b.hoursMs || 0) - Number(a.hoursMs || 0)
  })

  const visibleActiveTotal = sorted
    .filter((st) => isWorkStatusVisible(st.key))
    .reduce((acc, st) => acc + (isHours ? Number(st.hoursMs || 0) : Number(st.count || 0)), 0)

  return sorted.map((st) => {
    const cleanLabel = resolveCleanAxisStatusName(st)
    const color = resolveStatusThemeColor(st.key)
    const hoursMs = Number(st.hoursMs || 0)
    const count = Number(st.count || 0)
    const hoursPct =
      totalHoursMs > 0 ? Math.round((hoursMs / totalHoursMs) * 1000) / 10 : Number(st.hoursPct || 0)
    const tasksPct =
      totalTasks > 0 ? Math.round((count / totalTasks) * 1000) / 10 : Number(st.pct || 0)

    const barWidthPct = isHours
      ? hoursMs > 0
        ? Math.min(100, Math.max(4, hoursPct))
        : 0
      : count > 0
        ? Math.min(100, Math.max(4, tasksPct))
        : 0

    const isVisible = isWorkStatusVisible(st.key)
    const rawMetricVal = isHours ? hoursMs : count
    const footerSharePct =
      isVisible && visibleActiveTotal > 0 && rawMetricVal > 0
        ? Math.round((rawMetricVal / visibleActiveTotal) * 1000) / 10
        : 0

    return {
      ...st,
      cleanLabel,
      color,
      hoursPct,
      pct: tasksPct,
      barWidthPct,
      isVisible,
      footerSharePct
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
    color: '#10b981',
    keys: ['aprobado', 'listo para qa', 'en qa']
  },
  {
    id: 'retained_review',
    label: 'Retenido en Revisión',
    scaleBadge: '50%–70%',
    color: '#0ea5e9',
    keys: ['pr aprobado', 'en revision']
  },
  {
    id: 'active_execution',
    label: 'Ejecución Activa',
    scaleBadge: '25%',
    color: '#f59e0b',
    keys: ['en progreso']
  },
  {
    id: 'queue_friction',
    label: 'Cola y Fricción',
    scaleBadge: '0%',
    color: '#fb7185',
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
      tasks: sortedChildren.flatMap((c) => c.tasks || [])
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
    borderClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-rose-500 hover:bg-[#1f2b42]',
    barClass: 'bg-rose-500',
    dotClass: 'bg-rose-500',
    labelClass: 'text-white'
  },
  Media: {
    borderClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-cyan-400 hover:bg-[#1f2b42]',
    barClass: 'bg-cyan-400',
    dotClass: 'bg-cyan-400',
    labelClass: 'text-white'
  },
  Baja: {
    borderClass: 'bg-[#182235] border border-white/[0.06] border-l-4 border-l-lime-400 hover:bg-[#1f2b42]',
    barClass: 'bg-lime-400',
    dotClass: 'bg-lime-400',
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
    Alta: theme.danger,
    Media: theme.primary,
    Baja: theme.success,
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
    Alta: theme.danger,
    Media: theme.primary,
    Baja: theme.success,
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
    Alta: theme.danger,
    Media: theme.primary,
    Baja: theme.success,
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
  const devEntries = kpi07View.value.byDeveloper.slice(0, 8)
  if (kpi07View.value.totalBugs === 0 || devEntries.length === 0) return []

  const shortDevName = (fullName) => {
    if (fullName === 'Sin responsable') return 'Sin resp.'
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
      label: d.name,
      shortName: shortDevName(d.name),
      color: d.isUnassigned ? theme.warning : palette[idx % palette.length]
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
  const devEntries = kpi07View.value.byDeveloper.slice(0, 8)
  const totalBugs = kpi07View.value.totalBugs
  const activeHighlight = legendHighlights.bugs
  const devHighlight = String(activeHighlight || '').startsWith('dev:')
  const seriesHighlight = String(activeHighlight || '').startsWith('series:')

  if (totalBugs === 0 || devEntries.length === 0) {
    return { hasData: false, option: {} }
  }

  const shortDevName = (fullName) => {
    if (fullName === 'Sin responsable') return 'Sin resp.'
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
    fullName: d.name,
    color: d.isUnassigned ? theme.warning : palette[idx % palette.length],
    dimmed: devHighlight && activeHighlight !== `dev:${d.name}`,
    focused: devHighlight && activeHighlight === `dev:${d.name}`,
    detail: isHours
      ? [
          `Horas en bugs: ${d.hoursFormatted} (${fmtNum(d.hoursPctOfSprint)}% de horas del Sprint)`,
          `${d.total} bugs · ${d.resolved} resueltos · ${d.open} abiertos`,
          ...(d.crossSupportCount > 0 ? [`Apoyo cruzado: ${d.crossSupportCount}`] : []),
          ...(d.isUnassigned ? ['Bloque separado: Sin responsable'] : [])
        ]
      : [
          `${d.total} bugs · ${d.resolved} resueltos · ${d.open} abiertos`,
          `${fmtNum(d.pctOfBugs)}% del total de errores`,
          ...(d.crossSupportCount > 0 ? [`Apoyo cruzado: ${d.crossSupportCount}`] : []),
          ...(d.isUnassigned ? ['Bloque separado: Sin responsable'] : [])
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
  if (draggingPanelId.value || draggingDevKey.value || Date.now() < suppressBentoClickUntil) {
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
    auditModal.subMetrics = [
      {
        label: 'QA / Aprobado',
        value: `${kpi02View.value.readyCount} (${fmtNum(kpi02View.value.readyPct)}%)`,
        hint: 'Listo para QA + En QA + Aprobado',
        tooltip: 'Agrupa exclusivamente tareas en Listo para QA (90%), En QA y Aprobado (100%).',
        tasks: kpi02View.value.readyTasks
      },
      {
        label: 'Aprobadas (100%)',
        value: `${kpi02View.value.approvedCount}`,
        hint: 'Certificadas al 100%',
        tooltip: 'Tareas finalizadas y certificadas en estado Aprobado (100%).',
        tasks: kpi02View.value.approvedTasks
      },
      {
        label: 'Listo QA / En QA',
        value: `${kpi02View.value.qaCount}`,
        hint: '90% · En cola o validación QA',
        tooltip: 'Tareas recibidas formalmente por QA en Listo para QA o En QA.',
        tasks: kpi02View.value.qaTasks
      },
      {
        label: 'PR Aprobado (pend. pasar a QA)',
        value: `${kpi02View.value.prApprovedCount}`,
        hint: '70% · Pend. traspaso formal a QA',
        tooltip: PR_APPROVED_GOVERNANCE_NOTE,
        isAmberWarning: kpi02View.value.prApprovedCount > 0,
        tasks: kpi02View.value.prApprovedTasks
      }
    ]
    auditModal.baseTasks = kpi02View.value.allTasks
    if (phaseItem) {
      auditModal.activeSubFilterLabel = `Fase: ${phaseItem.label}`
      auditModal.filteredSubsetTasks = phaseItem.tasks || []
    } else if (statusItem) {
      auditModal.activeSubFilterLabel = `Estado: ${statusItem.cleanLabel || statusItem.label}`
      auditModal.filteredSubsetTasks = statusItem.tasks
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
        value: isMrEmpty
          ? 'SIN_DATOS_CSV'
          : kpi03View.value.inReviewWithoutApproverCount > 0
            ? `${kpi03View.value.inReviewWithoutApproverCount} sin MR`
            : `${fmtNum(kpi03View.value.mrCoveragePercent)}%`,
        hint: isMrEmpty
          ? 'Columna Aprobador MR vacía en CSV'
          : `Cobertura MR sobre entregables`,
        tasks: isMrEmpty
          ? kpi03View.value.waitingTasks
          : (stRev?.tasks || []).filter((t) => !t.hasMrApprover)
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
    auditModal.accentHex = theme.danger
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
      auditModal.title = 'Tareas Sin Responsable Asignado'
      auditModal.currentValueBadge = `${kpi06View.value.unassignedCount} tareas (${fmtNum(kpi06View.value.unassignedPct)}%)`
      if (isHoursModeActive.value) {
        auditModal.webHoursPill = `Horas invertidas: ${kpi06View.value.unassignedFormattedHours || '0h 0m'}`
      }
      auditModal.accentHex = theme.warning
      auditModal.explanation =
        'Lista las filas del CSV cuyo campo Assignee viene vacío en ClickUp para facilitar su asignación inmediata.'
      auditModal.subMetrics = [
        {
          label: 'Sin Responsable',
          value: `${kpi06View.value.unassignedCount}`,
          hint: `${fmtNum(kpi06View.value.unassignedPct)}% del Sprint`,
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
      auditModal.title = `Ritmo Individual: ${dev.name}`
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
      auditModal.title = 'Ritmo por Persona — Equipo Completo'
      auditModal.currentValueBadge = `${kpi06View.value.developers.length} integrantes activos`
      if (isHoursModeActive.value) {
        auditModal.webHoursPill = `Horas invertidas: ${kpi04View.value.totalHoursFormatted || '0h 0m'}`
      }
      auditModal.accentHex = theme.primary
      auditModal.explanation =
        'Compara el avance porcentual oficial, volumen de entregas y tiempos de construcción por cada integrante activo del Sprint.'
      const seenTaskUids = new Set()
      const allAssigned = []
      for (const d of kpi06View.value.developers) {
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
          value: `${kpi06View.value.developers.length} devs`,
          hint: 'Integrantes con carga activa',
          tasks: allAssigned
        },
        {
          label: 'Sin Responsable',
          value: `${kpi06View.value.unassignedCount}`,
          hint: `${fmtNum(kpi06View.value.unassignedPct)}% del Sprint`,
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
      return (
        t.taskId.toLowerCase().includes(q) ||
        t.taskName.toLowerCase().includes(q) ||
        t.typeLabel.toLowerCase().includes(q) ||
        t.allAssigneesLabel.toLowerCase().includes(q) ||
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

/** Píldora semántica de complejidad (idéntica a la Grilla de Trazabilidad). */
const COMPLEXITY_PILL_CLASS = Object.freeze({
  Alta: 'border-rose-400/40 bg-rose-500/10 text-rose-300',
  Media: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  Baja: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
})

/** Colores fijos de badge por estado (homologados con Grilla y Developer Cards). */
const FIXED_STATUS_BADGE_HEX = Object.freeze({
  pausado: '#F59E0B',
  'por hacer': '#94A3B8'
})

function statusBadgeInlineStyle(task) {
  const normKey = String(task.statusKey || '').trim().toLowerCase().replace(/_/g, ' ')
  const hex = FIXED_STATUS_BADGE_HEX[normKey] || resolveStatusThemeColor(task.statusKey, '#94A3B8')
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

const customBentoChartModes = reactive({})
const customBentoLegendHighlights = reactive({})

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
</script>

<template>
  <div
    class="bento-theme-scope space-y-8 transition-all duration-300 ease-out"
    :style="themeCssVars"
  >

    <!-- ==================================================================== -->
    <!-- 1. BARRA SUPERIOR: FILTRO CORTE WEB (SOLO APP WEB) Y UNIVERSO        -->
    <!-- ==================================================================== -->
    <div
      ref="subNavBarRef"
      class="bg-[#111827] border border-[#1e293b] rounded-[12px] px-4 py-3 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] flex flex-col xl:flex-row xl:items-center justify-between gap-3 transition-all duration-300 ease-out"
    >
      <!-- Izquierda: Filtro exclusivo de Fechas App Web o resumen de vista activa -->
      <div class="flex items-center gap-3 flex-wrap" @click.stop>
        <!-- Barra Simplificada Corte Web (SOLO App Web) -->
        <div
          v-if="isWebSquadContext"
          class="flex items-center gap-2 flex-wrap rounded-xl border border-white/[0.06] px-3 py-1.5 text-xs bg-[#182235]/90 transition-all duration-300 ease-out"
          @click.stop
        >
          <span
            class="inline-flex items-center gap-1.5 rounded-lg border border-[#00D4FF]/35 bg-[#090D16] px-2.5 py-1 text-xs font-kpi font-semibold text-white"
          >
            <Calendar class="h-3.5 w-3.5 text-[#00D4FF] shrink-0" />
            <span>
              Corte del Sprint{{ sprintPeriodCutLabel ? ` · ${sprintPeriodCutLabel}` : '' }}
            </span>
          </span>

          <div class="inline-flex items-center gap-1.5">
            <input
              v-model="dateFilterFrom"
              type="date"
              class="rounded-lg border border-white/[0.08] bg-[#090D16] px-2 py-1 text-xs font-kpi text-slate-200 focus:border-[#00D4FF] focus:outline-none"
              aria-label="Fecha inicial"
              title="Desde (recorte opcional)"
            />
            <span class="text-slate-400 text-xs">—</span>
            <input
              v-model="dateFilterTo"
              type="date"
              class="rounded-lg border border-white/[0.08] bg-[#090D16] px-2 py-1 text-xs font-kpi text-slate-200 focus:border-[#00D4FF] focus:outline-none"
              aria-label="Fecha final"
              title="Hasta (recorte opcional)"
            />
          </div>

          <button
            v-if="hasActiveDateFilter"
            type="button"
            class="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-[#A3E635]/45 bg-[#A3E635]/15 px-2.5 py-1 text-xs font-semibold text-[#A3E635] hover:bg-[#A3E635]/25 transition"
            @click.stop="clearDateWindowFilter"
          >
            <RotateCcw class="h-3 w-3 shrink-0" />
            <span>Restablecer (Todo el Sprint)</span>
          </button>
          <span
            v-else
            class="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#090D16] px-2.5 py-1 text-[11px] font-kpi font-semibold text-[#A3E635]"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-[#A3E635]" />
            <span>Todo el Sprint</span>
          </span>
        </div>

        <span v-else class="text-xs font-medium text-slate-400">
          Alterna el tipo de gráfica y la unidad directamente en cada tarjeta KPI o haz clic para auditar tareas.
        </span>
      </div>

      <!-- Derecha: Botón Directo Consolidado Mensual (App Web) + Universo Evaluable -->
      <div class="flex items-center justify-between sm:justify-end gap-2.5 flex-wrap border-t xl:border-t-0 xl:border-l border-white/[0.08] pt-2 xl:pt-0 xl:pl-4" @click.stop>
        <button
          v-if="isWebSquadContext && sortedMonthlyConsolidationMonths.length > 0"
          type="button"
          class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#00D4FF]/45 bg-[#00D4FF]/12 px-3 py-1.5 text-xs font-kpi font-bold text-[#00D4FF] hover:bg-[#00D4FF]/20 hover:border-[#00D4FF] transition-all"
          title="Abrir modal auditor del consolidado mensual sin tareas repetidas"
          @click.stop="openMonthlyConsolidationModal"
        >
          <Clock class="h-3.5 w-3.5 shrink-0" />
          <span>{{ monthlyConsolidationButtonLabel }}</span>
        </button>

        <span class="text-xs text-slate-300">
          Entregables:
          <strong class="font-kpi text-white text-sm">{{ totalDeliverableTasks }}</strong>
          tareas evaluables
        </span>
      </div>
    </div>

    <!-- ==================================================================== -->
    <!-- 2. BLOQUE A: RESUMEN EJECUTIVO DE ENTREGA Y SALUD (`KPI 01` – `04`)  -->
    <!-- ==================================================================== -->
    <section aria-label="Resumen Ejecutivo de Entrega y Salud del Sprint" class="space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-2 px-0.5">
        <div>
          <h2 class="text-lg font-bold tracking-tight text-white">
            Resumen Ejecutivo de Entrega y Salud del Sprint
          </h2>
          <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
            Avance ponderado, trabajo listo para entrega, tiempos de espera en revisión/QA y bloqueos activos.
          </p>
        </div>
      </div>

      <!-- Fila de 4 KPIs Principales (Reordenables desde `⠿` con Floating Ghost + FLIP) -->
      <TransitionGroup
        name="epic-dnd"
        tag="div"
        class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6 items-stretch"
      >
        <template v-for="topId in topKpisOrder" :key="topId">
        <!-- KPI 01: Avance Real del Sprint -->
        <article
          v-if="topId === 'kpi01'"
          role="button"
          tabindex="0"
          data-bento-dnd-kind="panel"
          data-dnd-id="kpi01"
          class="bg-[#111827] border rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] hover:bg-[#151e30] transition-colors duration-200 cursor-pointer flex flex-col justify-between h-full"
          :class="
            draggingPanelId === 'kpi01'
              ? 'opacity-60 epic-dnd-placeholder'
              : dragOverPanelId === 'kpi01'
                ? 'border-cyan-400/70 ring-2 ring-cyan-400/35'
                : 'border-[#1e293b]'
          "
          @click="openKpiModal('kpi01')"
          @keydown.enter="openKpiModal('kpi01')"
        >
          <div>
            <div
              class="bento-kpi-header cursor-grab active:cursor-grabbing"
              @pointerdown="startHeaderBentoDragThreshold('kpi01', $event)"
              @click.stop
            >
              <div class="inline-flex items-center gap-1.5">
                <span
                  class="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-md border border-white/[0.08] bg-[#182235]/80 text-base leading-none select-none touch-none cursor-grab active:cursor-grabbing text-slate-300 hover:text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors"
                  title="Arrastra para reordenar KPI 01"
                  aria-hidden="true"
                  @pointerdown.stop.prevent="startBentoPointerDnd('panel', 'kpi01', $event)"
                  @click.stop.prevent
                >
                  ⠿
                </span>
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#182235] border border-white/[0.06] text-xs font-semibold font-kpi text-slate-300">
                  <TrendingUp class="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <span>KPI 01</span>
                </span>
              </div>
              <span class="inline-flex items-center gap-1 rounded-lg bg-[#182235] border border-white/[0.06] px-2.5 py-1 text-xs font-medium text-slate-300 shrink-0">
                <span>Meta 100%</span>
                <ArrowUpRight class="h-3.5 w-3.5 text-slate-400" />
              </span>
            </div>

            <div
              data-exec-tip-container
              class="relative inline-flex items-center gap-1.5 mt-3"
              @mouseenter="onTipMouseEnter('kpi01')"
              @mouseleave="onTipMouseLeave('kpi01')"
              @click.stop
            >
              <button
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                :aria-expanded="isTipOpen('kpi01') ? 'true' : 'false'"
                title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                @click.stop="toggleTipPin('kpi01')"
              >
                <h3
                  class="text-lg font-bold leading-snug truncate transition-colors"
                  :class="isTipOpen('kpi01') ? 'text-cyan-300' : 'text-white group-hover/kpitip:text-cyan-300'"
                >
                  Avance Real del Sprint
                </h3>
                <span
                  class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                  :class="
                    isTipPinned('kpi01')
                      ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                      : isTipOpen('kpi01')
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                        : 'bg-[#111827] text-slate-400 border-white/15 group-hover/kpitip:text-cyan-300 group-hover/kpitip:border-cyan-400/50'
                  "
                >
                  <Info class="w-3 h-3" />
                </span>
              </button>

              <!-- Tooltip Ejecutivo Fijable -->
              <div
                v-show="isTipOpen('kpi01')"
                role="dialog"
                aria-label="KPI 01 Guía Ejecutiva"
                class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                :class="isTipPinned('kpi01') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                  <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span class="text-[11px] font-bold font-kpi text-cyan-300 uppercase tracking-wider">KPI 01 · Guía Ejecutiva</span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                      :class="
                        isTipPinned('kpi01')
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                      "
                    >
                      {{ isTipPinned('kpi01') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                    </span>
                  </div>
                  <button
                    v-if="isTipPinned('kpi01')"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                    title="Cerrar guía fija"
                    @click.stop="closeTip('kpi01')"
                  >
                    <X class="w-3.5 h-3.5" />
                  </button>
                </div>
                <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                  <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                    Indicador global del grado de cumplimiento del Sprint.
                  </p>
                  <p class="text-[11.5px] text-slate-300 leading-relaxed">
                    Computa el avance proporcional de cada entregable según su fase actual, ofreciendo una proyección ejecutiva confiable del porcentaje real completado hacia la meta.
                  </p>
                </div>
              </div>
            </div>
            <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
              Indicador global del grado de cumplimiento del Sprint.
            </p>
          </div>

          <div>
            <div class="flex items-baseline gap-2.5 my-3">
              <span class="text-4xl xl:text-5xl font-bold font-kpi text-white tracking-tight">
                {{ fmtNum(kpi01View.weightedPct) }}%
              </span>
              <span class="text-xs sm:text-sm font-medium text-slate-400 truncate">
                del Sprint
              </span>
            </div>

            <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#182235]">
              <div
                class="h-full rounded-full bg-cyan-400 transition-all duration-300 ease-out"
                :style="{ width: `${Math.min(100, Math.max(0, kpi01View.weightedPct))}%` }"
              />
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5 mt-5">
            <button
              type="button"
              class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 text-left transition hover:bg-[#1f2b42]"
              @click.stop="openKpiModal('kpi01', { subFilterLabel: 'Aprobadas (100%)' })"
            >
              <span class="block text-xs font-medium text-slate-300 truncate">Terminadas (100%)</span>
              <strong class="block text-lg font-bold font-kpi text-white mt-0.5">{{ fmtNum(kpi01CompletedPct) }}%</strong>
            </button>
            <button
              type="button"
              class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 text-left transition hover:bg-[#1f2b42]"
              @click.stop="openKpiModal('kpi01', { subFilterLabel: 'Activas (> 0%)' })"
            >
              <span class="block text-xs font-medium text-slate-300 truncate">Activas en curso</span>
              <strong class="block text-lg font-bold font-kpi text-white mt-0.5">{{ kpi01View.activeCount }}/{{ kpi01View.totalCount }}</strong>
            </button>
          </div>
        </article>

        <!-- KPI 02: Listo para Entregar -->
        <article
          v-else-if="topId === 'kpi02'"
          role="button"
          tabindex="0"
          data-bento-dnd-kind="panel"
          data-dnd-id="kpi02"
          class="bg-[#111827] border rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] hover:bg-[#151e30] transition-colors duration-200 cursor-pointer flex flex-col justify-between h-full"
          :class="
            draggingPanelId === 'kpi02'
              ? 'opacity-60 epic-dnd-placeholder'
              : dragOverPanelId === 'kpi02'
                ? 'border-cyan-400/70 ring-2 ring-cyan-400/35'
                : 'border-[#1e293b]'
          "
          @click="openKpiModal('kpi02')"
          @keydown.enter="openKpiModal('kpi02')"
        >
          <div>
            <div
              class="bento-kpi-header cursor-grab active:cursor-grabbing"
              @pointerdown="startHeaderBentoDragThreshold('kpi02', $event)"
              @click.stop
            >
              <div class="inline-flex items-center gap-1.5">
                <span
                  class="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-md border border-white/[0.08] bg-[#182235]/80 text-base leading-none select-none touch-none cursor-grab active:cursor-grabbing text-slate-300 hover:text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors"
                  title="Arrastra para reordenar KPI 02"
                  aria-hidden="true"
                  @pointerdown.stop.prevent="startBentoPointerDnd('panel', 'kpi02', $event)"
                  @click.stop.prevent
                >
                  ⠿
                </span>
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#182235] border border-white/[0.06] text-xs font-semibold font-kpi text-slate-300">
                  <CheckCircle2 class="w-3.5 h-3.5 text-lime-400 shrink-0" />
                  <span>KPI 02</span>
                </span>
              </div>

              <div class="bento-unit-group rounded-lg border border-white/[0.06] bg-[#182235] font-semibold">
                <button
                  v-if="isHoursModeActive"
                  type="button"
                  class="bento-unit-btn cursor-pointer rounded-md transition"
                  :class="unitModes.kpi02Card === 'hours' ? 'bg-lime-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.kpi02Card = 'hours'"
                >
                  Horas
                </button>
                <button
                  type="button"
                  class="bento-unit-btn cursor-pointer rounded-md transition"
                  :class="unitModes.kpi02Card === 'pct' ? 'bg-lime-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.kpi02Card = 'pct'"
                >
                  %
                </button>
                <button
                  type="button"
                  class="bento-unit-btn cursor-pointer rounded-md transition"
                  :class="unitModes.kpi02Card === 'count' ? 'bg-lime-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.kpi02Card = 'count'"
                >
                  Cant.
                </button>
              </div>
            </div>

            <div
              data-exec-tip-container
              class="relative inline-flex items-center gap-1.5 mt-3"
              @mouseenter="onTipMouseEnter('kpi02')"
              @mouseleave="onTipMouseLeave('kpi02')"
              @click.stop
            >
              <button
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                :aria-expanded="isTipOpen('kpi02') ? 'true' : 'false'"
                title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                @click.stop="toggleTipPin('kpi02')"
              >
                <h3
                  class="text-lg font-bold leading-snug truncate transition-colors"
                  :class="isTipOpen('kpi02') ? 'text-lime-300' : 'text-white group-hover/kpitip:text-lime-300'"
                >
                  Listo para Entregar
                </h3>
                <span
                  class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                  :class="
                    isTipPinned('kpi02')
                      ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                      : isTipOpen('kpi02')
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                        : 'bg-[#111827] text-slate-400 border-white/15 group-hover/kpitip:text-cyan-300 group-hover/kpitip:border-cyan-400/50'
                  "
                >
                  <Info class="w-3 h-3" />
                </span>
              </button>

              <!-- Tooltip Ejecutivo Fijable -->
              <div
                v-show="isTipOpen('kpi02')"
                role="dialog"
                aria-label="KPI 02 Guía Ejecutiva"
                class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                :class="isTipPinned('kpi02') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                  <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span class="text-[11px] font-bold font-kpi text-lime-300 uppercase tracking-wider">KPI 02 · Guía Ejecutiva</span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                      :class="
                        isTipPinned('kpi02')
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                      "
                    >
                      {{ isTipPinned('kpi02') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                    </span>
                  </div>
                  <button
                    v-if="isTipPinned('kpi02')"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                    title="Cerrar guía fija"
                    @click.stop="closeTip('kpi02')"
                  >
                    <X class="w-3.5 h-3.5" />
                  </button>
                </div>
                <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                  <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                    Consolidación de entregables que superaron las fases críticas de desarrollo.
                  </p>
                  <p class="text-[11.5px] text-slate-300 leading-relaxed">
                    Reúne las tareas aprobadas al 100% y las que están en validación técnica final (QA y PR), listas para su puesta a disposición del usuario.
                  </p>
                  <p class="text-[11px] text-amber-300/95 leading-relaxed pt-1.5 border-t border-white/[0.08]">
                    ⓘ {{ PR_APPROVED_GOVERNANCE_NOTE }}
                  </p>
                </div>
              </div>
            </div>
            <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
              Consolidación de entregables que superaron las fases críticas de desarrollo.
            </p>
          </div>

          <div>
            <div class="flex items-baseline gap-2.5 my-3 flex-wrap">
              <span class="text-4xl xl:text-5xl font-bold font-kpi text-white tracking-tight">
                {{
                  unitModes.kpi02Card === 'hours' && isHoursModeActive
                    ? kpi02View.readyHoursFormatted
                    : unitModes.kpi02Card === 'pct'
                      ? `${fmtNum(kpi02View.readyPct)}%`
                      : `${kpi02View.readyCount}`
                }}
              </span>
              <span class="text-xs sm:text-sm font-medium text-slate-400 truncate">
                <template v-if="unitModes.kpi02Card === 'hours' && isHoursModeActive">
                  ({{ fmtNum(kpi02View.readyHoursPct) }}% de {{ kpi04View.totalHoursFormatted }})
                </template>
                <template v-else>
                  de {{ kpi02View.totalCount }} tareas
                </template>
              </span>
            </div>

            <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#182235]">
              <div
                class="h-full rounded-full bg-lime-400 transition-all duration-300 ease-out"
                :style="{
                  width: `${Math.min(
                    100,
                    Math.max(
                      0,
                      unitModes.kpi02Card === 'hours' && isHoursModeActive
                        ? kpi02View.readyHoursPct
                        : kpi02View.readyPct
                    )
                  )}%`
                }"
              />
            </div>
          </div>

          <div class="mt-5 space-y-2">
            <div class="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 text-left transition hover:bg-[#1f2b42]"
                @click.stop="openKpiModal('kpi02', { subFilterLabel: 'Aprobadas (100%)' })"
              >
                <span class="block text-xs font-medium text-slate-300 truncate">Aprobadas (100%)</span>
                <strong class="block text-lg font-bold font-kpi text-white mt-0.5">
                  <template v-if="unitModes.kpi02Card === 'hours' && isHoursModeActive">
                    {{ kpi02View.approvedHoursFormatted }}
                    <span class="text-xs text-slate-400 font-normal">({{ kpi02View.approvedCount }})</span>
                  </template>
                  <template v-else>
                    {{ kpi02View.approvedCount }}
                  </template>
                </strong>
              </button>
              <button
                type="button"
                class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 text-left transition hover:bg-[#1f2b42]"
                @click.stop="openKpiModal('kpi02', { subFilterLabel: 'Listo QA / En QA' })"
              >
                <span class="block text-xs font-medium text-slate-300 truncate">Listo QA / En QA</span>
                <strong class="block text-lg font-bold font-kpi text-white mt-0.5">
                  <template v-if="unitModes.kpi02Card === 'hours' && isHoursModeActive">
                    {{ kpi02View.qaHoursFormatted }}
                    <span class="text-xs text-slate-400 font-normal">({{ kpi02View.qaCount }})</span>
                  </template>
                  <template v-else>
                    {{ kpi02View.qaCount }}
                  </template>
                </strong>
              </button>
            </div>

            <button
              v-if="kpi02View.prApprovedCount > 0"
              type="button"
              class="cursor-pointer w-full flex items-center justify-between gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-2 text-left text-[11px] font-semibold text-amber-200 transition"
              :title="PR_APPROVED_GOVERNANCE_NOTE"
              @mousedown.stop
              @click.stop="openKpiModal('kpi02', { subFilterLabel: 'PR Aprobado (pend. pasar a QA)' })"
            >
              <span class="leading-snug">
                ⚠
                <template v-if="unitModes.kpi02Card === 'hours' && isHoursModeActive && kpi04View.prApprovedNetHoursMs > 0">
                  {{ kpi04View.prApprovedHoursFormatted }} ({{ kpi02View.prApprovedCount }}) en PR Aprobado (pend. pasar a QA)
                </template>
                <template v-else>
                  {{ kpi02View.prApprovedCount }} {{ kpi02View.prApprovedCount === 1 ? 'tarea' : 'tareas' }} en PR Aprobado (pend. pasar a QA)
                </template>
              </span>
              <span class="font-kpi text-amber-300 shrink-0">↗</span>
            </button>
          </div>
        </article>

        <!-- KPI 03: Demora en Revisión y QA + CANDADO SIN_DATOS_CSV -->
        <article
          v-else-if="topId === 'kpi03'"
          role="button"
          tabindex="0"
          data-bento-dnd-kind="panel"
          data-dnd-id="kpi03"
          class="bg-[#111827] border rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] hover:bg-[#151e30] transition-colors duration-200 cursor-pointer flex flex-col justify-between h-full"
          :class="
            draggingPanelId === 'kpi03'
              ? 'opacity-60 epic-dnd-placeholder'
              : dragOverPanelId === 'kpi03'
                ? 'border-cyan-400/70 ring-2 ring-cyan-400/35'
                : 'border-[#1e293b]'
          "
          @click="openKpiModal('kpi03')"
          @keydown.enter="openKpiModal('kpi03')"
        >
          <div>
            <div
              class="bento-kpi-header cursor-grab active:cursor-grabbing"
              @pointerdown="startHeaderBentoDragThreshold('kpi03', $event)"
              @click.stop
            >
              <div class="inline-flex items-center gap-1.5">
                <span
                  class="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-md border border-white/[0.08] bg-[#182235]/80 text-base leading-none select-none touch-none cursor-grab active:cursor-grabbing text-slate-300 hover:text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors"
                  title="Arrastra para reordenar KPI 03"
                  aria-hidden="true"
                  @pointerdown.stop.prevent="startBentoPointerDnd('panel', 'kpi03', $event)"
                  @click.stop.prevent
                >
                  ⠿
                </span>
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#182235] border border-white/[0.06] text-xs font-semibold font-kpi text-slate-300">
                  <Clock class="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>KPI 03</span>
                </span>
              </div>

              <div class="bento-unit-group rounded-lg border border-white/[0.06] bg-[#182235] font-semibold">
                <button
                  v-if="isHoursModeActive"
                  type="button"
                  class="bento-unit-btn cursor-pointer rounded-md transition"
                  :class="unitModes.kpi03Card === 'hours' ? 'bg-amber-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.kpi03Card = 'hours'"
                >
                  Horas
                </button>
                <button
                  v-for="uOpt in [{ k: 'days', l: 'Días' }, { k: 'count', l: 'Cant.' }, { k: 'pct', l: '%' }]"
                  :key="uOpt.k"
                  type="button"
                  class="bento-unit-btn cursor-pointer rounded-md transition"
                  :class="unitModes.kpi03Card === uOpt.k ? 'bg-amber-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.kpi03Card = uOpt.k"
                >
                  {{ uOpt.l }}
                </button>
              </div>
            </div>

            <div
              data-exec-tip-container
              class="relative inline-flex items-center gap-1.5 mt-3"
              @mouseenter="onTipMouseEnter('kpi03_top')"
              @mouseleave="onTipMouseLeave('kpi03_top')"
              @click.stop
            >
              <button
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                :aria-expanded="isTipOpen('kpi03_top') ? 'true' : 'false'"
                title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                @click.stop="toggleTipPin('kpi03_top')"
              >
                <h3
                  class="text-lg font-bold leading-snug truncate transition-colors"
                  :class="isTipOpen('kpi03_top') ? 'text-amber-300' : 'text-white group-hover/kpitip:text-amber-300'"
                >
                  Demora en Revisión y QA
                </h3>
                <span
                  class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                  :class="
                    isTipPinned('kpi03_top')
                      ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                      : isTipOpen('kpi03_top')
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                        : 'bg-[#111827] text-slate-400 border-white/15 group-hover/kpitip:text-cyan-300 group-hover/kpitip:border-cyan-400/50'
                  "
                >
                  <Info class="w-3 h-3" />
                </span>
              </button>

              <!-- Tooltip Ejecutivo Fijable -->
              <div
                v-show="isTipOpen('kpi03_top')"
                role="dialog"
                aria-label="KPI 03 Guía Ejecutiva"
                class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                :class="isTipPinned('kpi03_top') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                  <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span class="text-[11px] font-bold font-kpi text-amber-300 uppercase tracking-wider">KPI 03 · Guía Ejecutiva</span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                      :class="
                        isTipPinned('kpi03_top')
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                      "
                    >
                      {{ isTipPinned('kpi03_top') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                    </span>
                  </div>
                  <button
                    v-if="isTipPinned('kpi03_top')"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                    title="Cerrar guía fija"
                    @click.stop="closeTip('kpi03_top')"
                  >
                    <X class="w-3.5 h-3.5" />
                  </button>
                </div>
                <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                  <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                    Registra los días promedio que las tareas permanecen en espera.
                  </p>
                  <p class="text-[11.5px] text-slate-300 leading-relaxed">
                    Mide la demora en revisión de código y validación técnica, facilitando la detección temprana de cuellos de botella en el ciclo de entrega.
                  </p>
                  <p class="text-[11px] text-amber-300/95 leading-relaxed pt-1.5 border-t border-white/[0.08]">
                    ⓘ {{ PR_APPROVED_GOVERNANCE_NOTE }}
                  </p>
                </div>
              </div>
            </div>
            <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
              Registra los días promedio que las tareas permanecen en espera.
            </p>
          </div>

          <div>
            <div class="flex items-baseline gap-2.5 my-3 flex-wrap">
              <span class="text-4xl xl:text-5xl font-bold font-kpi text-white tracking-tight">
                <template v-if="unitModes.kpi03Card === 'hours' && isHoursModeActive">
                  {{ kpi03View.totalWaitingHoursFormatted }}
                </template>
                <template v-else-if="unitModes.kpi03Card === 'days'">
                  {{ fmtNum(kpi03View.avgWaitDays) }}d
                </template>
                <template v-else-if="unitModes.kpi03Card === 'count'">
                  {{ kpi03View.totalWaitingCount }}
                </template>
                <template v-else>
                  {{ fmtNum(kpi03View.waitingPctOfSprint) }}%
                </template>
              </span>
              <span class="text-xs sm:text-sm font-medium text-slate-400 truncate">
                <template v-if="unitModes.kpi03Card === 'hours' && isHoursModeActive">
                  retenidas ({{ fmtNum(kpi03View.waitingHoursPctOfSprint) }}%)
                </template>
                <template v-else>
                  {{ unitModes.kpi03Card === 'days' ? 'espera media' : 'en espera media' }}
                </template>
              </span>
            </div>

            <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#182235]">
              <div
                class="h-full rounded-full bg-amber-400 transition-all duration-300 ease-out"
                :style="{
                  width: `${Math.min(
                    100,
                    Math.max(
                      kpi03View.totalWaitingCount > 0 ? 12 : 0,
                      unitModes.kpi03Card === 'hours' && isHoursModeActive
                        ? kpi03View.waitingHoursPctOfSprint
                        : kpi03View.waitingPctOfSprint
                    )
                  )}%`
                }"
              />
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5 mt-5">
            <button
              type="button"
              class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 text-left transition hover:bg-[#1f2b42]"
              @click.stop="openKpiModal('kpi03', { subFilterLabel: 'En cola' })"
            >
              <span class="block text-xs font-medium text-slate-300 truncate">En cola revisión</span>
              <strong class="block text-lg font-bold font-kpi text-white mt-0.5">
                <template v-if="unitModes.kpi03Card === 'hours' && isHoursModeActive">
                  {{ kpi03View.totalWaitingHoursFormatted }}
                  <span class="text-xs text-slate-400 font-normal">({{ kpi03View.totalWaitingCount }})</span>
                </template>
                <template v-else>
                  {{ kpi03View.totalWaitingCount }}
                </template>
              </strong>
            </button>

            <!-- CANDADO NORMATIVO OBLIGATORIO SIN_DATOS_CSV -->
            <div
              v-if="kpi03View.isMrDataMissing"
              class="bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 text-left"
              title="La columna Aprobador MR (users) viene vacía en este corte CSV"
            >
              <span class="block text-xs font-medium text-slate-300 truncate">Gobernanza MR</span>
              <strong class="block text-sm font-bold font-kpi text-amber-300 mt-1.5 truncate">SIN_DATOS_CSV</strong>
            </div>
            <button
              v-else
              type="button"
              class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 text-left transition hover:bg-[#1f2b42]"
              @click.stop="openKpiModal('kpi03', { subFilterLabel: 'Aprobador MR' })"
            >
              <span class="block text-xs font-medium text-slate-300 truncate">Sin Aprobador MR</span>
              <strong
                class="block text-lg font-bold font-kpi mt-0.5 truncate"
                :class="kpi03View.inReviewWithoutApproverCount > 0 ? 'text-amber-300' : 'text-emerald-300'"
              >
                {{
                  kpi03View.inReviewWithoutApproverCount > 0
                    ? kpi03View.inReviewWithoutApproverCount
                    : `0 (${fmtNum(kpi03View.mrCoveragePercent)}%)`
                }}
              </strong>
            </button>
          </div>
        </article>

        <!-- KPI 04: Tareas Detenidas o Críticas -->
        <article
          v-else-if="topId === 'kpi04'"
          role="button"
          tabindex="0"
          data-bento-dnd-kind="panel"
          data-dnd-id="kpi04"
          class="bg-[#111827] border rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] hover:bg-[#151e30] transition-colors duration-200 cursor-pointer flex flex-col justify-between h-full"
          :class="
            draggingPanelId === 'kpi04'
              ? 'opacity-60 epic-dnd-placeholder'
              : dragOverPanelId === 'kpi04'
                ? 'border-cyan-400/70 ring-2 ring-cyan-400/35'
                : 'border-[#1e293b]'
          "
          @click="openKpiModal('kpi04')"
          @keydown.enter="openKpiModal('kpi04')"
        >
          <div>
            <div
              class="bento-kpi-header cursor-grab active:cursor-grabbing"
              @pointerdown="startHeaderBentoDragThreshold('kpi04', $event)"
              @click.stop
            >
              <div class="inline-flex items-center gap-1.5">
                <span
                  class="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-md border border-white/[0.08] bg-[#182235]/80 text-base leading-none select-none touch-none cursor-grab active:cursor-grabbing text-slate-300 hover:text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors"
                  title="Arrastra para reordenar KPI 04"
                  aria-hidden="true"
                  @pointerdown.stop.prevent="startBentoPointerDnd('panel', 'kpi04', $event)"
                  @click.stop.prevent
                >
                  ⠿
                </span>
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#182235] border border-white/[0.06] text-xs font-semibold font-kpi text-slate-300">
                  <AlertOctagon class="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span>KPI 04</span>
                </span>
              </div>

              <div class="bento-unit-group rounded-lg border border-white/[0.06] bg-[#182235] font-semibold">
                <button
                  type="button"
                  class="bento-unit-btn cursor-pointer rounded-md transition"
                  :class="unitModes.kpi04Card === 'pct' ? 'bg-rose-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.kpi04Card = 'pct'"
                >
                  %
                </button>
                <button
                  type="button"
                  class="bento-unit-btn cursor-pointer rounded-md transition"
                  :class="unitModes.kpi04Card === 'count' ? 'bg-rose-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                  @click.stop="unitModes.kpi04Card = 'count'"
                >
                  Cant.
                </button>
              </div>
            </div>

            <div
              data-exec-tip-container
              class="relative inline-flex items-center gap-1.5 mt-3"
              @mouseenter="onTipMouseEnter('kpi04')"
              @mouseleave="onTipMouseLeave('kpi04')"
              @click.stop
            >
              <button
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip"
                :aria-expanded="isTipOpen('kpi04') ? 'true' : 'false'"
                title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                @click.stop="toggleTipPin('kpi04')"
              >
                <h3
                  class="text-lg font-bold leading-snug truncate transition-colors"
                  :class="isTipOpen('kpi04') ? 'text-rose-300' : 'text-white group-hover/kpitip:text-rose-300'"
                >
                  Tareas Detenidas o Críticas
                </h3>
                <span
                  class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                  :class="
                    isTipPinned('kpi04')
                      ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                      : isTipOpen('kpi04')
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                        : 'bg-[#111827] text-slate-400 border-white/15 group-hover/kpitip:text-cyan-300 group-hover/kpitip:border-cyan-400/50'
                  "
                >
                  <Info class="w-3 h-3" />
                </span>
              </button>

              <!-- Tooltip Ejecutivo Fijable (Auto-alineado a la derecha para no salir del viewport) -->
              <div
                v-show="isTipOpen('kpi04')"
                role="dialog"
                aria-label="KPI 04 Guía Ejecutiva"
                class="absolute right-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                :class="isTipPinned('kpi04') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                  <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span class="text-[11px] font-bold font-kpi text-rose-300 uppercase tracking-wider">KPI 04 · Guía Ejecutiva</span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                      :class="
                        isTipPinned('kpi04')
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                      "
                    >
                      {{ isTipPinned('kpi04') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                    </span>
                  </div>
                  <button
                    v-if="isTipPinned('kpi04')"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                    title="Cerrar guía fija"
                    @click.stop="closeTip('kpi04')"
                  >
                    <X class="w-3.5 h-3.5" />
                  </button>
                </div>
                <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                  <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                    Monitorea bloqueos operativos y prioridades críticas.
                  </p>
                  <p class="text-[11.5px] text-slate-300 leading-relaxed">
                    Supervisa las tareas detenidas por dependencias o impedimentos, así como actividades de máxima urgencia que demandan atención para evitar desvíos.
                  </p>
                </div>
              </div>
            </div>
            <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
              Monitorea bloqueos operativos y prioridades críticas.
            </p>
          </div>

          <div>
            <div class="flex items-baseline gap-2.5 my-3">
              <span class="text-4xl xl:text-5xl font-bold font-kpi text-white tracking-tight">
                {{
                  unitModes.kpi04Card === 'pct'
                    ? `${fmtNum(kpi04View.stoppedPct)}%`
                    : `${kpi04View.stoppedCount}`
                }}
              </span>
              <span class="text-xs sm:text-sm font-medium text-slate-400 truncate">
                requieren atención
              </span>
            </div>

            <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#182235]">
              <div
                class="h-full rounded-full transition-all duration-300 ease-out"
                :class="kpi04View.stoppedCount > 0 ? 'bg-rose-500' : 'bg-emerald-400'"
                :style="{ width: `${Math.min(100, Math.max(kpi04View.stoppedCount > 0 ? 8 : 0, kpi04View.stoppedPct))}%` }"
              />
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5 mt-5">
            <button
              type="button"
              class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 text-left transition hover:bg-[#1f2b42]"
              @click.stop="openKpiModal('kpi04', { subFilterLabel: 'Total Detenidas' })"
            >
              <span class="block text-xs font-medium text-slate-300 truncate">Bloq. / Pausadas</span>
              <strong class="block text-lg font-bold font-kpi text-white mt-0.5">{{ kpi04View.stoppedCount }}</strong>
            </button>
            <button
              type="button"
              class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 text-left transition hover:bg-[#1f2b42]"
              @click.stop="openKpiModal('kpi04', { subFilterLabel: 'Prioridad Crítica' })"
            >
              <span class="block text-xs font-medium text-slate-300 truncate">Críticas / Urgentes</span>
              <strong class="block text-lg font-bold font-kpi text-white mt-0.5">{{ kpi04View.criticalPriorityCount }}</strong>
            </button>
          </div>
        </article>
        </template>
      </TransitionGroup>

      <!-- BLOQUE CONDICIONAL EXCLUSIVO DE APP WEB: HORAS REALES INVERTIDAS (Time Logged) -->
      <article
        v-if="isHoursModeActive"
        role="button"
        tabindex="0"
        class="my-6 col-span-full bg-[#111827] border border-white/[0.08] rounded-2xl p-6 shadow-xl hover:bg-[#151e30] transition-all duration-200 cursor-pointer flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        @click="openKpiModal('kpi04_hours')"
        @keydown.enter="openKpiModal('kpi04_hours')"
      >
        <div class="space-y-1.5 min-w-0">
          <div class="flex items-center gap-2.5 flex-wrap">
            <span class="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#182235] border border-white/[0.06] text-xs font-semibold font-kpi text-[#00D4FF]">
              Time Logged · App Web
            </span>
            <h3 class="text-lg font-bold text-white inline-flex items-center gap-2">
              <Clock class="h-4 w-4 text-[#00D4FF]" />
              <span>Horas Reales Invertidas en el Sprint</span>
            </h3>
            <div
              data-exec-tip-container
              class="relative inline-flex items-center gap-1.5 rounded-full border border-[#00D4FF]/35 bg-[#0B0F19] px-3 py-0.5 text-xs font-kpi font-semibold text-slate-200 cursor-pointer"
              @mouseenter="onTipMouseEnter('hours_carry')"
              @mouseleave="onTipMouseLeave('hours_carry')"
              @click.stop="toggleTipPin('hours_carry')"
            >
              <span class="h-1.5 w-1.5 rounded-full bg-[#A3E635]" />
              <span>Carry-Over: <strong class="text-[#00D4FF]">{{ kpi04View.carryOverFormatted }}</strong></span>
              <span
                class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                :class="
                  isTipPinned('hours_carry')
                    ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                    : isTipOpen('hours_carry')
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                      : 'bg-[#111827] text-slate-400 border-white/15'
                "
              >
                <Info class="h-3 w-3" />
              </span>

              <div
                v-show="isTipOpen('hours_carry')"
                role="dialog"
                class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md pointer-events-auto"
                :class="isTipPinned('hours_carry') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                  <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span class="text-[11px] font-bold font-kpi text-[#00D4FF] uppercase tracking-wider">
                      Horas Arrastradas (Carry-Over)
                    </span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                      :class="
                        isTipPinned('hours_carry')
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                      "
                    >
                      {{ isTipPinned('hours_carry') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                    </span>
                  </div>
                  <button
                    v-if="isTipPinned('hours_carry')"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                    title="Cerrar guía fija"
                    @click.stop="closeTip('hours_carry')"
                  >
                    <X class="w-3.5 h-3.5" />
                  </button>
                </div>
                <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5">
                  <p class="text-xs text-slate-200 leading-relaxed font-sans font-normal">
                    Son horas ya registradas en Sprints previos para estos Task ID ({{ kpi04View.carryOverTasksCount }} tarea(s) arrastrada(s)). Se separan del Total registrado neto de este Sprint para evitar doble conteo.
                  </p>
                </div>
              </div>
            </div>
          </div>
          <p class="text-xs text-slate-400 leading-relaxed">
            Horas netas propias en ClickUp (Time Logged sin Rollup), deduplicadas por Task ID respecto a Sprints previos.
          </p>
        </div>

        <div class="flex flex-wrap items-stretch gap-3 shrink-0">
          <!-- Caja 1: Total registrado / Con Horas Registradas -->
          <button
            type="button"
            data-exec-tip-container
            class="relative cursor-pointer bg-[#182235]/90 border border-white/[0.05] hover:bg-[#1f2b42] rounded-xl p-3.5 text-right min-w-[148px] transition flex flex-col justify-between"
            @mouseenter="onTipMouseEnter('hours_registered')"
            @mouseleave="onTipMouseLeave('hours_registered')"
            @click.stop="openKpiModal('kpi04_hours', { subFilterLabel: 'Con Horas Registradas' })"
          >
            <span class="inline-flex items-center justify-end gap-1.5 text-xs font-medium text-slate-300">
              <span>Con Horas Registradas</span>
              <span
                class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                :class="
                  isTipPinned('hours_registered')
                    ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                    : isTipOpen('hours_registered')
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                      : 'bg-[#111827] text-slate-400 border-white/15 hover:text-cyan-300'
                "
                title="Clic en ⓘ para fijar explicación"
                @click.stop="toggleTipPin('hours_registered')"
              >
                <Info class="h-3 w-3" />
              </span>
            </span>
            <strong class="font-kpi text-2xl font-bold text-[#00D4FF] tabular-nums mt-0.5">
              {{ kpi04View.totalHoursFormatted }}
            </strong>
            <span class="text-[10.5px] font-mono text-slate-400 mt-0.5">
              {{ kpi04View.tasksWithHours.length }} ítems con horas activas
            </span>

            <div
              v-show="isTipOpen('hours_registered')"
              role="dialog"
              class="absolute right-0 bottom-full mb-2 w-72 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md pointer-events-auto"
              :class="isTipPinned('hours_registered') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
              @click.stop
            >
              <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                  <span class="text-[11px] font-bold font-kpi text-[#00D4FF] uppercase tracking-wider">Con Horas Registradas</span>
                  <span
                    class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                    :class="
                      isTipPinned('hours_registered')
                        ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                        : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                    "
                  >
                    {{ isTipPinned('hours_registered') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                  </span>
                </div>
                <button
                  v-if="isTipPinned('hours_registered')"
                  type="button"
                  class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                  title="Cerrar guía fija"
                  @click.stop="closeTip('hours_registered')"
                >
                  <X class="w-3.5 h-3.5" />
                </button>
              </div>
              <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5">
                <p class="text-[11.5px] text-slate-200 leading-relaxed">
                  Suma de Time Logged propio por Task ID único (sin Time Logged Rolled Up y descontando Carry-Over).
                </p>
              </div>
            </div>
          </button>

          <!-- Caja 2: Promedio por Tarea -->
          <button
            type="button"
            data-exec-tip-container
            class="relative cursor-pointer bg-[#182235]/90 border border-white/[0.05] hover:bg-[#1f2b42] rounded-xl p-3.5 text-left min-w-[140px] transition flex flex-col justify-between"
            @mouseenter="onTipMouseEnter('hours_avg')"
            @mouseleave="onTipMouseLeave('hours_avg')"
            @click.stop="openKpiModal('kpi04_hours', { subFilterLabel: 'Promedio por Tarea' })"
          >
            <span class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <span>Promedio por Tarea</span>
              <span
                class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                :class="
                  isTipPinned('hours_avg')
                    ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                    : isTipOpen('hours_avg')
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                      : 'bg-[#111827] text-slate-400 border-white/15 hover:text-cyan-300'
                "
                title="Clic en ⓘ para fijar explicación"
                @click.stop="toggleTipPin('hours_avg')"
              >
                <Info class="h-3 w-3" />
              </span>
            </span>
            <strong class="font-kpi text-lg font-bold text-white tabular-nums mt-0.5">
              {{ kpi04View.avgHoursPerTaskFormatted }}
            </strong>
            <span class="text-[10.5px] font-mono text-slate-400 mt-0.5">
              Sobre {{ kpi04View.uniqueTasksCount }} tareas únicas
            </span>

            <div
              v-show="isTipOpen('hours_avg')"
              role="dialog"
              class="absolute right-0 bottom-full mb-2 w-72 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md pointer-events-auto"
              :class="isTipPinned('hours_avg') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
              @click.stop
            >
              <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                  <span class="text-[11px] font-bold font-kpi text-[#00D4FF] uppercase tracking-wider">Promedio por Tarea</span>
                  <span
                    class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                    :class="
                      isTipPinned('hours_avg')
                        ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                        : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                    "
                  >
                    {{ isTipPinned('hours_avg') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                  </span>
                </div>
                <button
                  v-if="isTipPinned('hours_avg')"
                  type="button"
                  class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                  title="Cerrar guía fija"
                  @click.stop="closeTip('hours_avg')"
                >
                  <X class="w-3.5 h-3.5" />
                </button>
              </div>
              <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5">
                <p class="text-[11.5px] text-slate-200 leading-relaxed">
                  Horas netas totales divididas entre las {{ kpi04View.uniqueTasksCount }} tareas únicas del Sprint.
                </p>
              </div>
            </div>
          </button>

          <!-- Caja 3: Horas en QA / Aprobado + alerta ámbar PR Aprobado -->
          <div
            role="button"
            tabindex="0"
            class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] hover:bg-[#1f2b42] rounded-xl p-3.5 text-left min-w-[215px] flex flex-col justify-between gap-1.5 transition"
            @click.stop="openKpiModal('kpi04_hours', { subFilterLabel: 'Horas en QA / Aprobado' })"
            @keydown.enter.stop="openKpiModal('kpi04_hours', { subFilterLabel: 'Horas en QA / Aprobado' })"
          >
            <div
              data-exec-tip-container
              class="relative"
              @mouseenter="onTipMouseEnter('hours_ready')"
              @mouseleave="onTipMouseLeave('hours_ready')"
            >
              <span class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <span>Horas en QA / Aprobado</span>
                <span
                  class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                  :class="
                    isTipPinned('hours_ready')
                      ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                      : isTipOpen('hours_ready')
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                        : 'bg-[#111827] text-slate-400 border-white/15 hover:text-cyan-300'
                  "
                  title="Clic en ⓘ para fijar explicación"
                  @click.stop="toggleTipPin('hours_ready')"
                >
                  <Info class="h-3 w-3" />
                </span>
              </span>
              <strong class="block font-kpi text-lg font-bold text-lime-300 tabular-nums mt-0.5">
                {{ fmtPct1(kpi04View.readyHoursPct) }}% · {{ kpi04View.readyHoursZeroPadded }}
              </strong>

              <div
                v-show="isTipOpen('hours_ready')"
                role="dialog"
                class="absolute right-0 bottom-full mb-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md pointer-events-auto"
                :class="isTipPinned('hours_ready') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                  <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span class="text-[11px] font-bold font-kpi text-lime-300 uppercase tracking-wider">Horas en QA / Aprobado</span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                      :class="
                        isTipPinned('hours_ready')
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                      "
                    >
                      {{ isTipPinned('hours_ready') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                    </span>
                  </div>
                  <button
                    v-if="isTipPinned('hours_ready')"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                    title="Cerrar guía fija"
                    @click.stop="closeTip('hours_ready')"
                  >
                    <X class="w-3.5 h-3.5" />
                  </button>
                </div>
                <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                  <p class="text-[11.5px] text-slate-200 leading-relaxed">
                    Suma exclusivamente horas en Listo para QA, En QA o Aprobado.
                  </p>
                  <p class="text-[10.5px] text-amber-300/95 leading-relaxed pt-1.5 border-t border-white/[0.08]">
                    ⓘ {{ PR_APPROVED_GOVERNANCE_NOTE }}
                  </p>
                </div>
              </div>
            </div>

            <button
              v-if="kpi04View.prApprovedNetHoursMs > 0 || kpi04View.prApprovedTasksCount > 0"
              type="button"
              class="cursor-pointer inline-flex items-center justify-between gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1 text-[10.5px] font-semibold text-amber-200 transition text-left"
              :title="PR_APPROVED_GOVERNANCE_NOTE"
              @mousedown.stop
              @keydown.enter.stop="openKpiModal('kpi04_hours', { subFilterLabel: 'PR Aprobado (pend. pasar a QA)' })"
              @click.stop.prevent="openKpiModal('kpi04_hours', { subFilterLabel: 'PR Aprobado (pend. pasar a QA)' })"
            >
              <span>
                ⚠ {{ kpi04View.prApprovedNetHoursMs > 0 ? kpi04View.prApprovedHoursFormatted : `${kpi04View.prApprovedTasksCount} tarea(s)` }} en PR Aprobado (pend. pasar a QA)
              </span>
              <span class="font-kpi text-amber-300 shrink-0">↗</span>
            </button>
          </div>
        </div>
      </article>
    </section>

    <!-- ==================================================================== -->
    <!-- 3. BLOQUE B: VALOR, FLUJO, CALIDAD Y EQUIPO (`KPI 05` – `KPI 08` 2x2)-->
    <!-- ==================================================================== -->
    <section
      aria-label="Valor, Flujo de Estados, Calidad y Ritmo por Persona"
      class="space-y-4 transition-all duration-300 ease-out"
    >
      <div class="px-0.5">
        <h2 class="text-lg font-bold tracking-tight text-white">
          Valor, Flujo de Estados, Calidad y Ritmo del Equipo
        </h2>
        <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
          Proporción entre construcción e incidencias, estado en el flujo, bugs por persona y ritmo individual de avance.
        </p>
      </div>

      <TransitionGroup
        name="epic-dnd"
        tag="div"
        class="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch"
      >
        <template v-for="midId in middleKpisOrder" :key="midId">
          <!-- KPI 05: Tareas de Valor vs. Bugs del Sprint -->
          <section
            v-if="midId === 'kpi05'"
            role="button"
            tabindex="0"
            data-bento-dnd-kind="panel"
            data-dnd-id="kpi05"
            class="h-full cursor-pointer bg-[#111827] border rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] hover:bg-[#151e30] flex flex-col gap-4 transition-colors duration-200"
            :class="
              draggingPanelId === 'kpi05'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi05'
                  ? 'border-cyan-400/70 ring-2 ring-cyan-400/35'
                  : 'border-[#1e293b]'
            "
            @click="openKpiModal('kpi05')"
            @keydown.enter="openKpiModal('kpi05')"
          >
            <div class="shrink-0 space-y-2.5">
              <div
                class="bento-kpi-header pb-3.5 border-b border-white/[0.08] cursor-grab active:cursor-grabbing"
                @pointerdown="startHeaderBentoDragThreshold('kpi05', $event)"
                @click.stop
              >
                <div class="flex items-center gap-2.5 flex-nowrap min-w-0">
                  <span
                    class="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-md border border-white/[0.08] bg-[#182235]/80 text-base leading-none select-none touch-none cursor-grab active:cursor-grabbing text-slate-300 hover:text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors shrink-0"
                    title="Arrastra desde aquí para reordenar panel"
                    aria-hidden="true"
                    @pointerdown.stop.prevent="startBentoPointerDnd('panel', 'kpi05', $event)"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>
                  <span class="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#182235] border border-white/[0.06] text-xs font-semibold font-kpi text-cyan-300 whitespace-nowrap shrink-0">
                    KPI 05
                  </span>
                  <div
                    data-exec-tip-container
                    class="relative inline-flex items-center gap-1.5 min-w-0"
                    @mouseenter="onTipMouseEnter('kpi05')"
                    @mouseleave="onTipMouseLeave('kpi05')"
                    @click.stop
                  >
                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip min-w-0"
                      :aria-expanded="isTipOpen('kpi05') ? 'true' : 'false'"
                      title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                      @click.stop="toggleTipPin('kpi05')"
                    >
                      <h3
                        class="text-lg font-bold truncate transition-colors"
                        :class="isTipOpen('kpi05') ? 'text-cyan-300' : 'text-white group-hover/kpitip:text-cyan-300'"
                      >
                        Tareas de Valor vs. Bugs del Sprint
                      </h3>
                      <span
                        class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                        :class="
                          isTipPinned('kpi05')
                            ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                            : isTipOpen('kpi05')
                              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                              : 'bg-[#111827] text-slate-400 border-white/15 group-hover/kpitip:text-cyan-300 group-hover/kpitip:border-cyan-400/50'
                        "
                      >
                        <Info class="w-3 h-3" />
                      </span>
                    </button>

                    <!-- Tooltip Ejecutivo Fijable -->
                    <div
                      v-show="isTipOpen('kpi05')"
                      role="dialog"
                      aria-label="KPI 05 Guía Ejecutiva"
                      class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                      :class="isTipPinned('kpi05') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                      @click.stop
                    >
                      <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                        <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span class="text-[11px] font-bold font-kpi text-cyan-300 uppercase tracking-wider">KPI 05 · Guía Ejecutiva</span>
                          <span
                            class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                            :class="
                              isTipPinned('kpi05')
                                ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                                : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                            "
                          >
                            {{ isTipPinned('kpi05') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                          </span>
                        </div>
                        <button
                          v-if="isTipPinned('kpi05')"
                          type="button"
                          class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                          title="Cerrar guía fija"
                          @click.stop="closeTip('kpi05')"
                        >
                          <X class="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                        <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                          Compara la proporción del trabajo dedicado a construcción frente a la resolución de incidencias.
                        </p>
                        <p class="text-[11.5px] text-slate-300 leading-relaxed">
                          Construcción alta indica foco en generar nuevas capacidades para el producto; incidencias altas señala desvío de capacidad productiva a estabilizar entregas previas.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                <div
                  class="bento-unit-group rounded-xl border border-white/[0.06] bg-[#182235] font-semibold"
                  @click.stop
                >
                  <button
                    v-if="isHoursModeActive"
                    type="button"
                    class="bento-unit-btn cursor-pointer rounded-lg transition"
                    :class="unitModes.kpi05Pills === 'hours' ? 'bg-cyan-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.kpi05Pills = 'hours'"
                  >
                    Horas
                  </button>
                  <button
                    type="button"
                    class="bento-unit-btn cursor-pointer rounded-lg transition"
                    :class="unitModes.kpi05Pills === 'count' ? 'bg-[#111827] text-white font-bold' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.kpi05Pills = 'count'"
                  >
                    Cantidad
                  </button>
                  <button
                    type="button"
                    class="bento-unit-btn cursor-pointer rounded-lg transition"
                    :class="unitModes.kpi05Pills === 'pct' ? 'bg-[#111827] text-white font-bold' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.kpi05Pills = 'pct'"
                  >
                    %
                  </button>
                </div>
              </div>

              <p class="text-xs text-slate-400 leading-relaxed">
                Mide el balance entre la creación de nuevas funcionalidades e inversión en corrección de incidencias.
              </p>
            </div>

            <!-- Cuerpo equilibrado `flex-1` sin huecos muertos -->
            <div class="flex-1 flex flex-col gap-4">
              <!-- MARCADOR EJECUTIVO AMPLIO: Tareas de Construcción vs. Bugs del Sprint -->
              <div class="flex-1 bg-[#182235]/90 border border-white/[0.05] rounded-xl p-4 flex flex-col justify-between gap-3.5">
                <div class="flex items-center justify-between gap-2 text-xs font-semibold text-slate-300 flex-wrap tabular-nums">
                  <span class="inline-flex items-center gap-2">
                    <Scale class="w-4 h-4 text-cyan-400 shrink-0" />
                    <span>Marcador de Esfuerzo del Sprint</span>
                  </span>
                  <span class="font-kpi text-slate-300">
                    <template v-if="unitModes.kpi05Pills === 'hours' && isHoursModeActive">
                      {{ kpi04View.totalHoursFormatted }} netas · {{ workBalanceComparison.total }} entregables
                    </template>
                    <template v-else-if="unitModes.kpi05Pills === 'pct'">
                      100% del esfuerzo · {{ workBalanceComparison.total }} entregables
                    </template>
                    <template v-else>
                      {{ workBalanceComparison.total }} entregables evaluados
                    </template>
                  </span>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-3 items-stretch flex-1">
                  <!-- Lado Izquierdo: Tareas de Construcción -->
                  <button
                    type="button"
                    class="h-full min-w-0 cursor-pointer rounded-xl bg-[#111827] border border-white/[0.06] hover:bg-[#161f33] px-4 py-3.5 text-center flex flex-col items-center justify-center gap-1 transition"
                    @click.stop="
                      openKpiModal('kpi05', {
                        customSubset: {
                          label: 'Tareas de Construcción y Valor',
                          tasks: workBalanceComparison.valueTasksItems,
                          pct: workBalanceComparison.valueTasksPct,
                          accentHex: '#22D3EE'
                        }
                      })
                    "
                  >
                    <div class="text-sm font-semibold text-slate-200">
                      Tareas de Construcción
                    </div>
                    <div class="flex items-baseline justify-center gap-2 mt-1 flex-wrap tabular-nums">
                      <template v-if="unitModes.kpi05Pills === 'hours' && isHoursModeActive">
                        <span class="text-2xl md:text-3xl font-bold font-kpi text-white tracking-tight">
                          {{ workBalanceComparison.valueHoursFormatted }}
                        </span>
                        <span class="text-base font-bold font-kpi text-cyan-300">
                          {{ fmtNum(workBalanceComparison.valueHoursPct) }}%
                        </span>
                      </template>
                      <template v-else-if="unitModes.kpi05Pills === 'pct'">
                        <span class="text-2xl md:text-3xl font-bold font-kpi text-white tracking-tight">
                          {{ fmtNum(workBalanceComparison.valueTasksPct) }}%
                        </span>
                        <span class="text-base font-bold font-kpi text-cyan-300">
                          ({{ workBalanceComparison.valueTasksCount }})
                        </span>
                      </template>
                      <template v-else>
                        <span class="text-2xl md:text-3xl font-bold font-kpi text-white tracking-tight">
                          {{ workBalanceComparison.valueTasksCount }}
                        </span>
                        <span class="text-base font-bold font-kpi text-cyan-300">
                          {{ fmtNum(workBalanceComparison.valueTasksPct) }}%
                        </span>
                      </template>
                    </div>
                    <p class="text-[11px] text-slate-400 truncate max-w-full">
                      Historias, técnicas y épicas<template v-if="unitModes.kpi05Pills === 'hours' && isHoursModeActive"> ({{ workBalanceComparison.valueTasksCount }})</template>
                    </p>
                  </button>

                  <!-- VS Central -->
                  <div class="flex items-center justify-center py-0.5 sm:px-0.5">
                    <span class="inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-[#111827] px-2.5 py-1 text-xs font-bold font-kpi tracking-widest text-slate-300 shadow-md">
                      VS
                    </span>
                  </div>

                  <!-- Lado Derecho: Bugs del Sprint -->
                  <button
                    type="button"
                    class="h-full min-w-0 cursor-pointer rounded-xl bg-[#111827] border border-white/[0.06] hover:bg-[#161f33] px-4 py-3.5 text-center flex flex-col items-center justify-center gap-1 transition"
                    @click.stop="
                      openKpiModal('kpi05', {
                        customSubset: {
                          label: 'Bugs Generales del Sprint',
                          tasks: workBalanceComparison.bugTasksItems,
                          pct: workBalanceComparison.bugsPct,
                          accentHex: '#FB7185'
                        }
                      })
                    "
                  >
                    <div class="text-sm font-semibold text-slate-200">
                      Bugs del Sprint
                    </div>
                    <div class="flex items-baseline justify-center gap-2 mt-1 flex-wrap tabular-nums">
                      <template v-if="unitModes.kpi05Pills === 'hours' && isHoursModeActive">
                        <span class="text-2xl md:text-3xl font-bold font-kpi text-white tracking-tight">
                          {{ workBalanceComparison.bugsHoursFormatted }}
                        </span>
                        <span class="text-base font-bold font-kpi text-rose-400">
                          {{ fmtNum(workBalanceComparison.bugsHoursPct) }}%
                        </span>
                      </template>
                      <template v-else-if="unitModes.kpi05Pills === 'pct'">
                        <span class="text-2xl md:text-3xl font-bold font-kpi text-white tracking-tight">
                          {{ fmtNum(workBalanceComparison.bugsPct) }}%
                        </span>
                        <span class="text-base font-bold font-kpi text-rose-400">
                          ({{ workBalanceComparison.bugsCount }})
                        </span>
                      </template>
                      <template v-else>
                        <span class="text-2xl md:text-3xl font-bold font-kpi text-white tracking-tight">
                          {{ workBalanceComparison.bugsCount }}
                        </span>
                        <span class="text-base font-bold font-kpi text-rose-400">
                          {{ fmtNum(workBalanceComparison.bugsPct) }}%
                        </span>
                      </template>
                    </div>
                    <p class="text-[11px] text-slate-400 truncate max-w-full">
                      Incidencias y correcciones<template v-if="unitModes.kpi05Pills === 'hours' && isHoursModeActive"> ({{ workBalanceComparison.bugsCount }})</template>
                    </p>
                  </button>
                </div>

                <!-- Barra Bicolor Gruesa (h-3.5 rounded-full) -->
                <div class="space-y-1.5 tabular-nums">
                  <div class="h-3.5 w-full rounded-full bg-[#090D16] overflow-hidden flex">
                    <div
                      class="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-500"
                      :style="{
                        width: `${
                          unitModes.kpi05Pills === 'hours' && isHoursModeActive
                            ? totalSprintNetHoursMs > 0
                              ? workBalanceComparison.valueHoursPct
                              : workBalanceComparison.valueTasksPct
                            : workBalanceComparison.valueTasksPct
                        }%`
                      }"
                      :title="
                        unitModes.kpi05Pills === 'hours' && isHoursModeActive
                          ? `Tareas de Construcción: ${workBalanceComparison.valueHoursFormatted} (${fmtNum(workBalanceComparison.valueHoursPct)}%)`
                          : `Tareas de Construcción: ${fmtNum(workBalanceComparison.valueTasksPct)}%`
                      "
                    />
                    <div
                      class="h-full bg-gradient-to-r from-rose-500 to-red-500 transition-all duration-500"
                      :style="{
                        width: `${
                          unitModes.kpi05Pills === 'hours' && isHoursModeActive
                            ? totalSprintNetHoursMs > 0
                              ? workBalanceComparison.bugsHoursPct
                              : workBalanceComparison.bugsPct
                            : workBalanceComparison.bugsPct
                        }%`
                      }"
                      :title="
                        unitModes.kpi05Pills === 'hours' && isHoursModeActive
                          ? `Bugs del Sprint: ${workBalanceComparison.bugsHoursFormatted} (${fmtNum(workBalanceComparison.bugsHoursPct)}%)`
                          : `Bugs del Sprint: ${fmtNum(workBalanceComparison.bugsPct)}%`
                      "
                    />
                  </div>
                  <div class="flex items-center justify-between text-xs font-medium text-slate-300 flex-wrap gap-2">
                    <span class="font-kpi text-cyan-300">
                      <template v-if="unitModes.kpi05Pills === 'hours' && isHoursModeActive">
                        Construcción: {{ workBalanceComparison.valueHoursFormatted }} ({{ fmtNum(workBalanceComparison.valueHoursPct) }}%)
                      </template>
                      <template v-else-if="unitModes.kpi05Pills === 'pct'">
                        Construcción: {{ fmtNum(workBalanceComparison.valueTasksPct) }}% ({{ workBalanceComparison.valueTasksCount }})
                      </template>
                      <template v-else>
                        Construcción: {{ workBalanceComparison.valueTasksCount }} ({{ fmtNum(workBalanceComparison.valueTasksPct) }}%)
                      </template>
                    </span>
                    <span class="font-kpi text-rose-400">
                      <template v-if="unitModes.kpi05Pills === 'hours' && isHoursModeActive">
                        Bugs: {{ workBalanceComparison.bugsHoursFormatted }} ({{ fmtNum(workBalanceComparison.bugsHoursPct) }}%)
                      </template>
                      <template v-else-if="unitModes.kpi05Pills === 'pct'">
                        Bugs: {{ fmtNum(workBalanceComparison.bugsPct) }}% ({{ workBalanceComparison.bugsCount }})
                      </template>
                      <template v-else>
                        Bugs: {{ workBalanceComparison.bugsCount }} ({{ fmtNum(workBalanceComparison.bugsPct) }}%)
                      </template>
                    </span>
                  </div>
                </div>
              </div>

              <!-- 4 Tarjetas de Tipo equilibradas (`auto-rows-fr` + `flex-1` sin vacíos) -->
              <div class="grid grid-cols-1 sm:grid-cols-2 auto-rows-fr gap-3.5 flex-1">
                <button
                  v-for="pill in kpi05View.pills"
                  :key="pill.key"
                  type="button"
                  class="h-full group cursor-pointer rounded-xl p-4 text-left transition-all duration-200 flex flex-col justify-between gap-2.5"
                  :class="resolveKpi05PillUi(pill.key).cardClass"
                  @click.stop="openKpiModal('kpi05', { pill })"
                >
                  <div class="flex items-center justify-between gap-2 w-full">
                    <span class="text-sm font-bold text-white truncate">
                      {{ resolveKpi05PillUi(pill.key).displayLabel }}
                    </span>
                    <component
                      :is="resolveKpi05PillUi(pill.key).icon"
                      class="w-4 h-4 shrink-0"
                      :class="resolveKpi05PillUi(pill.key).iconClass"
                    />
                  </div>

                  <div class="flex items-baseline gap-2 font-kpi flex-wrap tabular-nums">
                    <template v-if="unitModes.kpi05Pills === 'hours' && isHoursModeActive">
                      <span class="text-xl md:text-2xl font-bold text-white">
                        {{ pill.hoursFormatted }}
                      </span>
                      <span
                        class="text-xs font-bold"
                        :class="resolveKpi05PillUi(pill.key).valueTextClass"
                      >
                        {{ fmtNum(pill.hoursPct) }}%
                      </span>
                      <span class="text-xs text-slate-400 font-normal">
                        ({{ pill.count }})
                      </span>
                    </template>
                    <template v-else>
                      <span class="text-xl md:text-2xl font-bold text-white">
                        {{ unitModes.kpi05Pills === 'count' ? pill.count : `${fmtNum(pill.pct)}%` }}
                      </span>
                      <span
                        class="text-xs font-bold"
                        :class="resolveKpi05PillUi(pill.key).valueTextClass"
                      >
                        {{ unitModes.kpi05Pills === 'count' ? `(${fmtNum(pill.pct)}%)` : `(${pill.count})` }}
                      </span>
                    </template>
                  </div>

                  <span class="text-xs text-slate-400 leading-snug">
                    {{ resolveKpi05PillUi(pill.key).hint }}
                  </span>
                </button>
              </div>
            </div>
          </section>

          <!-- KPI 06: Estado del Trabajo en el Flujo -->
          <section
            v-else-if="midId === 'kpi06'"
            role="button"
            tabindex="0"
            data-bento-dnd-kind="panel"
            data-dnd-id="kpi06"
            class="h-full cursor-pointer bg-[#111827] border rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] hover:bg-[#151e30] flex flex-col justify-between gap-4 transition-colors duration-200"
            :class="
              draggingPanelId === 'kpi06'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi06'
                  ? 'border-cyan-400/70 ring-2 ring-cyan-400/35'
                  : 'border-[#1e293b]'
            "
            @click="openKpiModal('kpi02')"
            @keydown.enter="openKpiModal('kpi02')"
          >
            <div class="space-y-4 flex-1 flex flex-col justify-between">
              <div>
                <div
                  class="flex items-center justify-between gap-2 flex-nowrap pb-3.5 border-b border-white/[0.08] cursor-grab active:cursor-grabbing"
                  @pointerdown="startHeaderBentoDragThreshold('kpi06', $event)"
                  @click.stop
                >
                  <div class="flex items-center gap-2.5 flex-nowrap min-w-0">
                    <span
                      class="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-md border border-white/[0.08] bg-[#182235]/80 text-base leading-none select-none touch-none cursor-grab active:cursor-grabbing text-slate-300 hover:text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors shrink-0"
                      title="Arrastra desde aquí para reordenar panel"
                      aria-hidden="true"
                      @pointerdown.stop.prevent="startBentoPointerDnd('panel', 'kpi06', $event)"
                      @click.stop.prevent
                    >
                      ⠿
                    </span>
                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#182235] border border-white/[0.06] text-xs font-semibold font-kpi text-cyan-300 whitespace-nowrap shrink-0">
                      KPI 06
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
                        class="cursor-pointer inline-flex items-center gap-2 text-left focus:outline-none group/kpitip min-w-0"
                        :aria-expanded="isTipOpen('kpi06') ? 'true' : 'false'"
                        title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                        @click.stop="toggleTipPin('kpi06')"
                      >
                        <h3
                          class="text-lg font-bold truncate transition-colors"
                          :class="isTipOpen('kpi06') ? 'text-cyan-300' : 'text-white group-hover/kpitip:text-cyan-300'"
                        >
                          Estado del Trabajo en el Flujo
                        </h3>
                        <span class="hidden sm:inline-flex text-xs font-semibold font-kpi text-slate-300 bg-[#182235] border border-white/[0.06] px-2 py-0.5 rounded-lg shrink-0">
                          {{ kpi02View.totalCount }} tareas
                        </span>
                        <span
                          class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                          :class="
                            isTipPinned('kpi06')
                              ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                              : isTipOpen('kpi06')
                                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                                : 'bg-[#111827] text-slate-400 border-white/15 group-hover/kpitip:text-cyan-300 group-hover/kpitip:border-cyan-400/50'
                          "
                        >
                          <Info class="w-3 h-3" />
                        </span>
                      </button>

                      <!-- Tooltip Ejecutivo Fijable -->
                      <div
                        v-show="isTipOpen('kpi06')"
                        role="dialog"
                        aria-label="KPI 06 Guía Ejecutiva"
                        class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                        :class="isTipPinned('kpi06') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                        @click.stop
                      >
                        <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                          <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                            <span class="text-[11px] font-bold font-kpi text-cyan-300 uppercase tracking-wider">KPI 06 · Guía Ejecutiva</span>
                            <span
                              class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                              :class="
                                isTipPinned('kpi06')
                                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                                  : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                              "
                            >
                              {{ isTipPinned('kpi06') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                            </span>
                          </div>
                          <button
                            v-if="isTipPinned('kpi06')"
                            type="button"
                            class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                            title="Cerrar guía fija"
                            @click.stop="closeTip('kpi06')"
                          >
                            <X class="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                          <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                            Visualiza la distribución del backlog del Sprint en cada etapa operativa.
                          </p>
                          <p class="text-[11.5px] text-slate-300 leading-relaxed">
                            Permite supervisar cuántas tareas están por iniciar, cuántas se encuentran en desarrollo activo y cuántas están en proceso de verificación o listas para entrega.
                          </p>
                          <p class="text-[11px] text-amber-300/95 leading-relaxed pt-1.5 border-t border-white/[0.08]">
                            ⓘ {{ PR_APPROVED_GOVERNANCE_NOTE }}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div class="inline-flex items-center gap-1.5 shrink-0 max-w-full" @click.stop>
                    <span class="hidden sm:inline text-[10px] font-semibold uppercase tracking-wider text-slate-400 whitespace-nowrap">
                      Unidad
                    </span>
                    <div class="bento-unit-group bg-[#182235] border border-white/[0.06] rounded-xl font-semibold">
                      <button
                        v-if="isHoursModeActive"
                        type="button"
                        class="bento-unit-btn cursor-pointer rounded-lg transition"
                        :class="unitModes.workStateChart === 'hours' ? 'bg-cyan-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'"
                        @click.stop="unitModes.workStateChart = 'hours'"
                      >
                        Horas
                      </button>
                      <button
                        type="button"
                        class="bento-unit-btn cursor-pointer rounded-lg transition"
                        :class="unitModes.workStateChart === 'count' ? 'bg-[#111827] text-white font-bold' : 'text-slate-400 hover:text-white'"
                        @click.stop="unitModes.workStateChart = 'count'"
                      >
                        Cantidad
                      </button>
                      <button
                        type="button"
                        class="bento-unit-btn cursor-pointer rounded-lg transition"
                        :class="unitModes.workStateChart === 'pct' ? 'bg-[#111827] text-white font-bold' : 'text-slate-400 hover:text-white'"
                        @click.stop="unitModes.workStateChart = 'pct'"
                      >
                        %
                      </button>
                    </div>
                  </div>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-2 mt-3 mb-3">
                  <p class="text-xs text-slate-400 leading-relaxed">
                    Visualiza la distribución de todas las actividades a lo largo de sus fases operativas.
                  </p>
                  <button
                    v-if="kpi02View.prApprovedCount > 0"
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition shrink-0"
                    :title="PR_APPROVED_GOVERNANCE_NOTE"
                    @click.stop="openKpiModal('kpi02', { subFilterLabel: 'PR Aprobado (pend. pasar a QA)' })"
                  >
                    <span>
                      ⚠ {{ kpi02View.prApprovedCount }} {{ kpi02View.prApprovedCount === 1 ? 'tarea' : 'tareas' }} en PR Aprobado
                    </span>
                    <span class="font-kpi text-amber-300">↗</span>
                  </button>
                </div>
              </div>

              <!-- Layout Interno Apilado para mantener ancho cómodo de Gráfica + Panel [Ranking | Embudo] en 2x2 -->
              <div class="workstate-bento-split items-stretch flex-1">
                <!-- Superior: Gráfico Dona / Barras / Área -->
                <div
                  class="bg-[#0b0f19]/65 border border-white/[0.06] rounded-[12px] p-3.5 flex flex-col justify-between min-h-[260px]"
                  @mouseleave="onWorkStateChartMouseLeave"
                  @click.stop
                >
                  <div class="space-y-1.5 mb-1">
                    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                      <div class="flex items-center gap-2 min-w-0">
                        <span class="font-medium truncate">Distribución por estado</span>
                        <button
                          v-if="legendHighlights.workState"
                          type="button"
                          class="cursor-pointer text-xs font-semibold text-cyan-300 hover:underline shrink-0"
                          @click.stop="clearLegendFilter('workState')"
                        >
                          Ver todos
                        </button>
                      </div>

                      <div class="inline-flex items-center gap-1.5 shrink-0" @click.stop>
                        <span class="text-[10px] font-semibold uppercase tracking-wider text-slate-400 whitespace-nowrap">
                          Forma de gráfica
                        </span>
                        <div
                          class="bento-unit-group bg-[#111827] border border-white/[0.06] rounded-xl font-semibold"
                          role="group"
                          aria-label="Tipo de gráfica KPI 06"
                        >
                          <button
                            v-for="cOpt in KPI_LOCAL_CHART_OPTIONS"
                            :key="`ws-chart-${cOpt.type}`"
                            type="button"
                            :title="cOpt.title"
                            :aria-pressed="chartTypeByKpi.workState === cOpt.type ? 'true' : 'false'"
                            class="bento-unit-btn cursor-pointer rounded-lg transition inline-flex items-center gap-1"
                            :class="
                              chartTypeByKpi.workState === cOpt.type
                                ? 'bg-cyan-400 text-slate-950 font-bold'
                                : 'text-slate-400 hover:text-white'
                            "
                            @click.stop="setKpiChartType('workState', cOpt.type)"
                          >
                            <svg
                              v-if="cOpt.type === 'donut'"
                              viewBox="0 0 24 24"
                              class="w-3.5 h-3.5 shrink-0"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
                              <path d="M22 12A10 10 0 0 0 12 2v10z" fill="currentColor" fill-opacity="0.25" />
                            </svg>
                            <svg
                              v-else-if="cOpt.type === 'bar'"
                              viewBox="0 0 24 24"
                              class="w-3.5 h-3.5 shrink-0"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M3 20h18" />
                              <rect x="5" y="11" width="3.5" height="6" rx="1" fill="currentColor" fill-opacity="0.25" />
                              <rect x="10.25" y="6" width="3.5" height="11" rx="1" fill="currentColor" fill-opacity="0.25" />
                              <rect x="15.5" y="9" width="3.5" height="8" rx="1" fill="currentColor" fill-opacity="0.25" />
                            </svg>
                            <svg
                              v-else
                              viewBox="0 0 24 24"
                              class="w-3.5 h-3.5 shrink-0"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M3 19h18" />
                              <path d="M3 15c2.5-3.5 5-5 7.5-3s4.5-4.5 10.5-5v12H3v-4Z" fill="currentColor" fill-opacity="0.22" />
                              <path d="M3 17c3-1.5 5-2.5 8-1s5-2.5 10-3.5" />
                            </svg>
                            <span>{{ cOpt.label }}</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    <div v-if="workStatePeakStatus" class="text-[11px] text-cyan-300 font-semibold font-kpi truncate tabular-nums">
                      <template v-if="isWorkStateHoursMode">
                        Mayor: {{ workStatePeakStatus.label }} ({{ workStatePeakStatus.hoursFormatted }} · {{ fmtNum(workStatePeakStatus.hoursPct) }}%)
                      </template>
                      <template v-else>
                        Mayor: {{ workStatePeakStatus.label }} ({{ workStatePeakStatus.count }} · {{ fmtNum(workStatePeakStatus.pct) }}%)
                      </template>
                    </div>
                  </div>

                  <div class="flex-1 flex items-center justify-center min-h-[235px]">
                    <EpicEChart
                      v-if="workStateChartConfig.hasData"
                      :height="235"
                      class="bento-chart-canvas"
                      :option="workStateChartConfig.option"
                      @select="handleChartSelect('workState', workStateLegendItems, $event)"
                      @hover="onWorkStateChartHover"
                      @hover-out="onWorkStateChartMouseLeave"
                    />
                    <div
                      v-else-if="hasWorkStateActiveFilters"
                      class="w-full rounded-xl border border-dashed border-cyan-500/30 bg-[#090D16]/75 py-10 px-4 text-center space-y-2.5"
                    >
                      <p class="text-xs text-slate-300">
                        El filtro activo (<span class="font-semibold text-cyan-300">{{ workStateActiveFilterLabel }}</span>) no tiene tareas o horas registradas en este corte.
                      </p>
                      <button
                        type="button"
                        class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/10 hover:bg-cyan-500/20 px-3 py-1 text-xs font-semibold text-cyan-200 transition"
                        @click.stop="resetWorkStatusSeries"
                      >
                        ↺ Reset y mostrar todos
                      </button>
                    </div>
                    <div
                      v-else
                      class="w-full rounded-xl border border-dashed border-white/[0.1] bg-[#090D16]/60 py-14 text-center text-xs text-slate-400"
                    >
                      Carga un CSV de ClickUp para visualizar los estados reales del Sprint
                    </div>
                  </div>
                </div>

                <!-- Inferior: Panel Analítico Interactivo [Ranking | Embudo] (Cero Checkboxes, Cero Scrollbar, Overflow Visible) -->
                <div
                  class="bg-[#0e1626]/95 border border-white/[0.06] rounded-xl p-3.5 flex flex-col justify-between overflow-visible"
                  @click.stop="handleWorkStatePanelBackgroundClick"
                >
                  <div class="overflow-visible">
                    <!-- Sub-Header: Título Contextual + Tooltip Ejecutivo + Etiqueta de Filtro + ↺ Reset | Vista lateral [Ranking | Embudo] -->
                    <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2 border-b border-white/[0.06] text-xs overflow-visible">
                      <div class="flex flex-wrap items-center gap-1.5 min-w-0 overflow-visible">
                        <div
                          ref="workStateGuideRef"
                          data-exec-tip-container
                          class="relative inline-flex items-center gap-1.5"
                          @mouseenter="onTipMouseEnter('workstate_guide')"
                          @mouseleave="onTipMouseLeave('workstate_guide')"
                        >
                          <button
                            type="button"
                            class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/wsguide"
                            :aria-expanded="isWorkStateGuideOpen ? 'true' : 'false'"
                            title="Pasa el mouse para ver la guía o haz clic para fijarla"
                            @click.stop="toggleWorkStateGuidePin"
                          >
                            <span
                              class="font-bold whitespace-nowrap transition-colors"
                              :class="
                                isWorkStateGuideOpen
                                  ? 'text-cyan-300'
                                  : 'text-slate-200 group-hover/wsguide:text-cyan-300'
                              "
                            >
                              {{ isWorkStateHoursMode ? 'Peso de Horas por Estado' : 'Peso y Flujo por Estado' }}
                            </span>
                            <span
                              class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                              :class="
                                isWorkStateGuidePinned
                                  ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                                  : isWorkStateGuideOpen
                                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                                    : 'bg-[#111827] text-slate-400 border-white/15 group-hover/wsguide:text-cyan-300 group-hover/wsguide:border-cyan-400/50'
                              "
                            >
                              <Info class="w-3 h-3" />
                            </span>
                          </button>

                          <!-- Tooltip Ejecutivo (Hover con el mouse y Estático al hacer clic) -->
                          <div
                            v-show="isWorkStateGuideOpen"
                            role="dialog"
                            aria-label="Guía ejecutiva de lectura de Ranking y Embudo"
                            class="absolute left-0 top-full mt-2 w-[330px] sm:w-[375px] rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-50 backdrop-blur-md transition-all duration-150"
                            :class="[
                              isWorkStateGuidePinned
                                ? 'border-cyan-400/75 ring-1 ring-cyan-400/30 pointer-events-auto'
                                : 'border-cyan-400/40 pointer-events-auto'
                            ]"
                            @click.stop
                          >
                            <!-- Cabecera del Tooltip -->
                            <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                              <div class="flex items-center gap-1.5 min-w-0">
                                <span class="text-[11px] font-bold font-kpi text-cyan-300 uppercase tracking-wider">
                                  Guía de Lectura Ejecutiva
                                </span>
                                <span
                                  class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                                  :class="
                                    isWorkStateGuidePinned
                                      ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                                      : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                                  "
                                >
                                  {{ isWorkStateGuidePinned ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                                </span>
                              </div>

                              <button
                                v-if="isWorkStateGuidePinned"
                                type="button"
                                class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                                title="Cerrar guía fija"
                                @click.stop="closeWorkStateGuide"
                              >
                                <X class="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <!-- 1. Cómo leer las cifras de cada fila -->
                            <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5">
                              <div class="text-[11px] font-bold text-white mb-1">
                                ¿Qué significan los números de cada fila?
                              </div>
                              <template v-if="isWorkStateHoursMode">
                                <p class="text-[11.5px] text-slate-300 leading-relaxed">
                                  Ejemplo:
                                  <span class="font-kpi font-bold text-cyan-300">116h 03m</span>
                                  <span class="font-kpi font-bold text-white"> · 60,6%</span>
                                  <span class="font-kpi text-slate-400"> (5)</span>
                                </p>
                                <ul class="mt-1 space-y-0.5 text-[11px] text-slate-300 leading-snug">
                                  <li>
                                    • <strong class="text-cyan-300">116h 03m:</strong> Tiempo real invertido por el equipo en esa etapa.
                                  </li>
                                  <li>
                                    • <strong class="text-white">60,6%:</strong> Porcentaje que representa sobre el esfuerzo total del Sprint.
                                  </li>
                                  <li>
                                    • <strong class="text-slate-400">(5):</strong> Cantidad de tareas que suman esas horas.
                                  </li>
                                </ul>
                              </template>
                              <template v-else>
                                <p class="text-[11.5px] text-slate-300 leading-relaxed">
                                  Ejemplo:
                                  <span class="font-kpi font-bold text-white">35</span>
                                  <span class="font-kpi text-slate-300"> · 39,3%</span>
                                </p>
                                <ul class="mt-1 space-y-0.5 text-[11px] text-slate-300 leading-snug">
                                  <li>
                                    • <strong class="text-white">35:</strong> Cantidad de tareas que están hoy en esa etapa.
                                  </li>
                                  <li>
                                    • <strong class="text-slate-200">39,3%:</strong> Porcentaje que representan sobre el total del Sprint.
                                  </li>
                                </ul>
                              </template>
                            </div>

                            <!-- 2. Diferencia entre Ranking y Embudo (conmutables también desde aquí) -->
                            <div class="mt-2.5 space-y-2 text-[11px] leading-snug">
                              <div
                                role="button"
                                tabindex="0"
                                class="rounded-lg border p-2 transition cursor-pointer"
                                :class="
                                  workStatePanelMode === 'ranking'
                                    ? 'border-cyan-400/50 bg-cyan-500/[0.08]'
                                    : 'border-white/[0.06] bg-[#111827]/60 hover:bg-white/[0.04]'
                                "
                                @click.stop="workStatePanelMode = 'ranking'"
                              >
                                <div class="flex items-center justify-between">
                                  <span class="font-bold text-cyan-300">1. Vista Ranking (De mayor a menor)</span>
                                  <span
                                    v-if="workStatePanelMode === 'ranking'"
                                    class="text-[9.5px] font-bold text-cyan-300 bg-cyan-500/15 px-1.5 py-0.5 rounded"
                                  >
                                    Activa
                                  </span>
                                </div>
                                <p class="text-slate-300 mt-0.5">
                                  {{
                                    isWorkStateHoursMode
                                      ? 'Ordena las etapas desde donde se invirtieron más horas hasta la que menos tiempo consumió. Ideal para ver en 1 segundo dónde se concentró el esfuerzo.'
                                      : 'Ordena las etapas desde donde hay más tareas acumuladas hasta la que tiene menos. Ideal para detectar rápido dónde está el volumen de trabajo.'
                                  }}
                                </p>
                              </div>

                              <div
                                role="button"
                                tabindex="0"
                                class="rounded-lg border p-2 transition cursor-pointer"
                                :class="
                                  workStatePanelMode === 'funnel'
                                    ? 'border-cyan-400/50 bg-cyan-500/[0.08]'
                                    : 'border-white/[0.06] bg-[#111827]/60 hover:bg-white/[0.04]'
                                "
                                @click.stop="workStatePanelMode = 'funnel'"
                              >
                                <div class="flex items-center justify-between">
                                  <span class="font-bold text-cyan-300">2. Vista Embudo (4 fases de negocio)</span>
                                  <span
                                    v-if="workStatePanelMode === 'funnel'"
                                    class="text-[9.5px] font-bold text-cyan-300 bg-cyan-500/15 px-1.5 py-0.5 rounded"
                                  >
                                    Activa
                                  </span>
                                </div>
                                <p class="text-slate-300 mt-0.5">
                                  Agrupa los estados técnicos en 4 momentos simples para Dirección:
                                </p>
                                <ul class="mt-1 space-y-0.5 text-[10.5px] text-slate-300">
                                  <li>
                                    <span class="text-emerald-400 font-bold">● Entrega / Cierre (90%–100%):</span>
                                    Listo o en prueba final de Calidad (QA).
                                  </li>
                                  <li>
                                    <span class="text-sky-400 font-bold">● Retenido en Revisión (50%–70%):</span>
                                    Ya programado, esperando revisión técnica o pase a QA.
                                  </li>
                                  <li>
                                    <span class="text-amber-400 font-bold">● Ejecución Activa (25%):</span>
                                    Construyéndose hoy por los programadores.
                                  </li>
                                  <li>
                                    <span class="text-rose-400 font-bold">● Cola y Fricción (0%):</span>
                                    Por iniciar, en pausa o detenido por bloqueo.
                                  </li>
                                </ul>
                              </div>
                            </div>

                            <!-- 3. Pie interactivo de ayuda -->
                            <div class="mt-2 pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[10.5px] text-slate-400">
                              <span>💡 <strong class="text-slate-200">Clic en fila:</strong> activa/desactiva o filtra</span>
                              <span><strong class="text-cyan-300">↗:</strong> ver tareas</span>
                            </div>
                          </div>
                        </div>

                        <div
                          v-if="hasWorkStateActiveFilters"
                          class="inline-flex items-center gap-1.5 flex-wrap shrink-0"
                        >
                          <span
                            v-if="workStateActiveFilterLabel"
                            class="inline-flex items-center gap-1.5 rounded-md border border-cyan-400/35 bg-cyan-500/12 px-2 py-0.5 text-[11px] font-semibold text-cyan-200 max-w-[235px] truncate"
                            :title="workStateActiveFilterLabel"
                          >
                            <span class="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />
                            <span class="truncate">{{ workStateActiveFilterLabel }}</span>
                          </span>
                          <button
                            type="button"
                            class="cursor-pointer inline-flex items-center gap-1 bg-[#111827] hover:bg-slate-800 border border-cyan-400/35 px-2 py-0.5 rounded-md text-[11px] font-semibold text-cyan-300 transition shrink-0"
                            title="Restablecer estados filtrados"
                            @click.stop="resetWorkStatusSeries"
                          >
                            <span>↺ Reset</span>
                          </button>
                        </div>
                      </div>

                      <!-- Selector compacto tipo píldora [Ranking | Embudo] rotulado -->
                      <div class="inline-flex items-center gap-1.5 shrink-0">
                        <span class="text-[10px] font-semibold uppercase tracking-wider text-slate-400 whitespace-nowrap">
                          Vista lateral
                        </span>
                        <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#111827] p-0.5 text-[11px] font-semibold shrink-0">
                          <button
                            type="button"
                            class="cursor-pointer rounded-md px-2.5 py-1 transition whitespace-nowrap"
                            :class="
                              workStatePanelMode === 'ranking'
                                ? 'bg-cyan-400 text-slate-950 font-bold shadow-sm'
                                : 'text-slate-400 hover:text-white'
                            "
                            @click.stop="workStatePanelMode = 'ranking'"
                          >
                            Ranking
                          </button>
                          <button
                            type="button"
                            class="cursor-pointer rounded-md px-2.5 py-1 transition whitespace-nowrap"
                            :class="
                              workStatePanelMode === 'funnel'
                                ? 'bg-cyan-400 text-slate-950 font-bold shadow-sm'
                                : 'text-slate-400 hover:text-white'
                            "
                            @click.stop="workStatePanelMode = 'funnel'"
                          >
                            Embudo
                          </button>
                        </div>
                      </div>
                    </div>

                    <!-- VISTA 1 (Por Defecto): Ranking — Barras Horizontales Proporcionales de Mayor a Menor -->
                    <div v-if="workStatePanelMode === 'ranking'" class="space-y-1 overflow-visible">
                      <div
                        v-for="st in workStateRankingStatuses"
                        :key="st.key"
                        role="button"
                        tabindex="0"
                        class="workstate-status-row border border-transparent"
                        :class="[
                          isWorkStatusRowHighlighted(st.key)
                            ? 'workstate-row-hovered'
                            : 'hover:bg-white/[0.035]'
                        ]"
                        :style="{
                          opacity: !st.isVisible
                            ? 0.35
                            : legendHighlights.workState && legendHighlights.workState !== st.key
                              ? 0.55
                              : 1
                        }"
                        :title="
                          st.key === 'pr aprobado'
                            ? `${PR_APPROVED_GOVERNANCE_NOTE} (Clic para incluir/excluir de la gráfica)`
                            : st.isVisible
                              ? `Clic para excluir ${st.cleanLabel} de la gráfica`
                              : `Clic para incluir ${st.cleanLabel} en la gráfica`
                        "
                        @mouseenter="onWorkStatusRowEnter(st.key)"
                        @mouseleave="onWorkStatusRowLeave"
                        @click.stop="toggleWorkStatusSeries(st.key)"
                        @keydown.enter.stop="toggleWorkStatusSeries(st.key)"
                      >
                        <!-- Col 1 (Estado): Punto 8px + nombre completo sin puntos suspensivos -->
                        <div class="inline-flex items-center gap-2 min-w-0 whitespace-nowrap">
                          <span
                            class="w-2 h-2 rounded-full shrink-0"
                            :style="{ backgroundColor: st.color }"
                          />
                          <span class="font-semibold text-slate-100 leading-tight whitespace-nowrap">
                            {{ st.cleanLabel }}
                          </span>
                          <div
                            v-if="st.key === 'pr aprobado'"
                            data-exec-tip-container
                            class="relative inline-flex items-center shrink-0"
                            @mouseenter.stop="onTipMouseEnter('workstate_pr_note')"
                            @mouseleave.stop="onTipMouseLeave('workstate_pr_note')"
                            @click.stop
                          >
                            <button
                              type="button"
                              class="cursor-pointer inline-flex items-center justify-center w-4 h-4 rounded-full border text-[10px] font-mono transition-all"
                              :class="
                                isTipPinned('workstate_pr_note')
                                  ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)] font-bold'
                                  : isTipOpen('workstate_pr_note')
                                    ? 'bg-amber-500/25 text-amber-200 border-amber-400/70'
                                    : 'bg-amber-500/10 text-amber-300 border-amber-400/35 hover:border-amber-300'
                              "
                              title="Pasa el mouse o haz clic en ⓘ para fijar nota de PR Aprobado"
                              @click.stop="toggleTipPin('workstate_pr_note')"
                            >
                              ⓘ
                            </button>
                            <div
                              v-show="isTipOpen('workstate_pr_note')"
                              role="dialog"
                              class="absolute left-0 top-full mt-1.5 w-72 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md whitespace-normal pointer-events-auto"
                              :class="isTipPinned('workstate_pr_note') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-amber-400/45'"
                              @click.stop
                            >
                              <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                                <div class="flex items-center gap-1.5 flex-wrap">
                                  <span class="text-[10.5px] font-bold font-kpi text-amber-300 uppercase tracking-wider">PR Aprobado (70%)</span>
                                  <span
                                    class="rounded px-1.5 py-0.5 text-[9px] font-semibold border whitespace-nowrap"
                                    :class="
                                      isTipPinned('workstate_pr_note')
                                        ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                                        : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                                    "
                                  >
                                    {{ isTipPinned('workstate_pr_note') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                                  </span>
                                </div>
                                <button
                                  v-if="isTipPinned('workstate_pr_note')"
                                  type="button"
                                  class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                                  title="Cerrar guía fija"
                                  @click.stop="closeTip('workstate_pr_note')"
                                >
                                  <X class="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <p class="text-[11px] text-slate-200 leading-relaxed mt-2 font-sans font-normal">
                                {{ PR_APPROVED_GOVERNANCE_NOTE }}
                              </p>
                            </div>
                          </div>
                        </div>

                        <!-- Col 2 (Barra Proporcional): Pista #182235 (height: 8px, border-radius: 999px) -->
                        <div class="w-full bg-[#182235] h-2 rounded-full overflow-hidden">
                          <div
                            class="h-full rounded-full transition-all duration-300"
                            :style="{
                              width: `${st.barWidthPct}%`,
                              backgroundColor: st.color
                            }"
                          />
                        </div>

                        <!-- Col 3 (Métrica Derecha Tabular) -->
                        <div
                          class="text-right font-kpi text-xs whitespace-nowrap"
                          style="white-space: nowrap; font-variant-numeric: tabular-nums;"
                        >
                          <template v-if="isWorkStateHoursMode">
                            <span class="font-bold text-cyan-300">{{ st.hoursFormatted }}</span>
                            <span class="font-bold text-white"> · {{ fmtNum(st.hoursPct) }}%</span>
                            <span class="ml-1 text-[11px] font-medium" style="color: #64748b;">({{ st.count }})</span>
                          </template>
                          <template v-else>
                            <span class="font-bold text-white">{{ st.count }}</span>
                            <span class="font-medium text-slate-300"> · {{ fmtNum(st.pct) }}%</span>
                          </template>
                        </div>

                        <!-- Col 4 (Auditoría): Botón ↗ -->
                        <button
                          type="button"
                          class="cursor-pointer inline-flex items-center justify-center w-[18px] h-[18px] rounded text-xs font-kpi text-slate-400 hover:text-cyan-300 hover:bg-white/[0.08] transition shrink-0"
                          :title="`Auditar tareas en ${st.cleanLabel}`"
                          @click.stop="openKpiModal('kpi02', { statusItem: st })"
                        >
                          ↗
                        </button>
                      </div>
                    </div>

                    <!-- VISTA 2 (Conmutable): Embudo — Pipeline Ejecutivo en 4 Macro-Fases -->
                    <div v-else class="space-y-2 overflow-visible">
                      <div
                        v-for="phase in workStateFunnelPhases"
                        :key="phase.id"
                        role="button"
                        tabindex="0"
                        class="workstate-funnel-block rounded-lg border border-white/[0.06] bg-[#111827]/75 px-3 py-2 cursor-pointer transition-all duration-150"
                        :class="[
                          phase.isPhaseIsolated || isWorkPhaseRowHighlighted(phase)
                            ? 'workstate-row-hovered'
                            : 'hover:bg-white/[0.04]'
                        ]"
                        :style="{
                          opacity: phase.isExcluded
                            ? 0.38
                            : legendHighlights.workState && !phase.statusKeys.includes(legendHighlights.workState)
                              ? 0.55
                              : 1
                        }"
                        :title="
                          phase.isPhaseIsolated
                            ? `Clic para quitar filtro de ${phase.label}`
                            : `Clic para mostrar solo ${phase.label} en la gráfica`
                        "
                        @mouseenter="onWorkPhaseRowEnter(phase)"
                        @mouseleave="onWorkPhaseRowLeave"
                        @click.stop="toggleWorkPhaseSeries(phase)"
                        @keydown.enter.stop="toggleWorkPhaseSeries(phase)"
                      >
                        <div class="flex items-center justify-between gap-2">
                          <div class="inline-flex items-center gap-1.5 min-w-0">
                            <span
                              class="w-2 h-2 rounded-full shrink-0"
                              :style="{ backgroundColor: phase.color }"
                            />
                            <span class="text-xs font-bold text-white whitespace-nowrap">
                              {{ phase.label }}
                            </span>
                            <span
                              class="rounded px-1.5 py-0.5 text-[10px] font-kpi font-bold border border-white/[0.08] bg-[#182235] text-slate-300 whitespace-nowrap"
                            >
                              {{ phase.scaleBadge }}
                            </span>
                          </div>

                          <div class="inline-flex items-center gap-1.5 shrink-0">
                            <div
                              class="text-right font-kpi text-xs whitespace-nowrap"
                              style="white-space: nowrap; font-variant-numeric: tabular-nums;"
                            >
                              <template v-if="isWorkStateHoursMode">
                                <span class="font-bold text-cyan-300">{{ phase.hoursFormatted }}</span>
                                <span class="font-bold text-white"> · {{ fmtNum(phase.hoursPct) }}%</span>
                                <span class="ml-1 text-[11px] font-medium" style="color: #64748b;">({{ phase.count }})</span>
                              </template>
                              <template v-else>
                                <span class="font-bold text-white">{{ phase.count }}</span>
                                <span class="font-medium text-slate-300"> · {{ fmtNum(phase.pct) }}%</span>
                              </template>
                            </div>

                            <button
                              type="button"
                              class="cursor-pointer inline-flex items-center justify-center w-[18px] h-[18px] rounded text-xs font-kpi text-slate-400 hover:text-cyan-300 hover:bg-white/[0.08] transition shrink-0"
                              :title="`Auditar macro-fase ${phase.label}`"
                              @click.stop="openKpiModal('kpi02', { phaseItem: phase })"
                            >
                              ↗
                            </button>
                          </div>
                        </div>

                        <!-- Barra multicolor interna sobre pista #182235 -->
                        <div class="w-full bg-[#182235] h-2 rounded-full overflow-hidden my-1.5">
                          <div
                            v-if="phase.barWidthPct > 0"
                            class="h-full flex rounded-full overflow-hidden transition-all duration-300"
                            :style="{ width: `${phase.barWidthPct}%` }"
                          >
                            <div
                              v-for="seg in phase.segments"
                              :key="`${phase.id}-${seg.key}`"
                              class="h-full transition-all duration-300"
                              :style="{
                                width: `${seg.sharePct}%`,
                                backgroundColor: seg.color
                              }"
                            />
                          </div>
                        </div>

                        <!-- Desglose corto de hijos -->
                        <div
                          class="text-[11px] font-kpi text-slate-400 leading-tight whitespace-nowrap overflow-hidden text-ellipsis"
                          style="font-variant-numeric: tabular-nums;"
                        >
                          {{ phase.breakdownText }}
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Pie Consolidado + Mini-Barra Horizontal Continua (4px) Multicolor -->
                  <div class="mt-3 pt-2.5 border-t border-white/[0.06]">
                    <div class="flex items-center justify-between text-xs font-semibold">
                      <template v-if="isWorkStateHoursMode">
                        <span class="text-slate-300">Horas propias del Sprint</span>
                        <span class="font-kpi text-cyan-300 bg-[#111827] px-2.5 py-1 rounded-lg border border-white/[0.06] tabular-nums">
                          {{ kpi04View.totalHoursFormatted }} = {{ totalSprintNetHoursMs > 0 ? '100%' : '0%' }}
                        </span>
                      </template>
                      <template v-else>
                        <span class="text-slate-300">Universo entregable</span>
                        <span class="font-kpi text-emerald-300 bg-[#111827] px-2.5 py-1 rounded-lg border border-white/[0.06] tabular-nums">
                          {{ kpi02View.totalCount }} = {{ kpi02View.totalCount > 0 ? '100%' : '0%' }}
                        </span>
                      </template>
                    </div>

                    <!-- Mini-barra horizontal continua (4px) multicolor -->
                    <div class="mt-2 h-[4px] w-full rounded-full bg-[#182235] overflow-hidden flex">
                      <div
                        v-for="st in workStateRankingStatuses.filter((s) => s.footerSharePct > 0)"
                        :key="`foot-bar-${st.key}`"
                        class="h-full transition-all duration-300"
                        :style="{
                          width: `${st.footerSharePct}%`,
                          backgroundColor: st.color
                        }"
                        :title="
                          isWorkStateHoursMode
                            ? `${st.cleanLabel}: ${st.hoursFormatted} (${fmtNum(st.hoursPct)}%)`
                            : `${st.cleanLabel}: ${st.count} (${fmtNum(st.pct)}%)`
                        "
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- KPI 07: Errores (Bugs) y Quién los Resuelve -->
          <section
            v-else-if="midId === 'kpi07'"
            role="button"
            tabindex="0"
            data-bento-dnd-kind="panel"
            data-dnd-id="kpi07"
            class="h-full cursor-pointer bg-[#111827] border rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] hover:bg-[#151e30] flex flex-col justify-between gap-4 transition-colors duration-200"
            :class="
              draggingPanelId === 'kpi07'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi07'
                  ? 'border-cyan-400/70 ring-2 ring-cyan-400/35'
                  : 'border-[#1e293b]'
            "
            @click="openKpiModal('kpi07')"
            @keydown.enter="openKpiModal('kpi07')"
          >
            <div class="space-y-4">
              <!-- Cabecera en una sola línea -->
              <div
                class="flex items-center justify-between gap-2 flex-nowrap pb-3.5 border-b border-white/[0.08] cursor-grab active:cursor-grabbing"
                @pointerdown="startHeaderBentoDragThreshold('kpi07', $event)"
                @click.stop
              >
                <div class="flex items-center gap-2 flex-nowrap min-w-0">
                  <span
                    class="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-md border border-white/[0.08] bg-[#182235]/80 text-base leading-none select-none touch-none cursor-grab active:cursor-grabbing text-slate-300 hover:text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors shrink-0"
                    title="Arrastra desde aquí para reordenar panel"
                    aria-hidden="true"
                    @pointerdown.stop.prevent="startBentoPointerDnd('panel', 'kpi07', $event)"
                    @click.stop.prevent
                  >
                    ⠿
                  </span>
                  <span class="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#182235] border border-white/[0.06] text-xs font-semibold font-kpi text-rose-300 whitespace-nowrap shrink-0">
                    KPI 07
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
                      class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip min-w-0"
                      :aria-expanded="isTipOpen('kpi07') ? 'true' : 'false'"
                      title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                      @click.stop="toggleTipPin('kpi07')"
                    >
                      <h3
                        class="text-lg font-bold flex items-center gap-2 whitespace-nowrap truncate transition-colors"
                        :class="isTipOpen('kpi07') ? 'text-rose-300' : 'text-white group-hover/kpitip:text-rose-300'"
                      >
                        <Bug class="w-4 h-4 text-rose-400 shrink-0" />
                        <span>Errores / Bugs</span>
                      </h3>
                      <span
                        class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                        :class="
                          isTipPinned('kpi07')
                            ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                            : isTipOpen('kpi07')
                              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                              : 'bg-[#111827] text-slate-400 border-white/15 group-hover/kpitip:text-cyan-300 group-hover/kpitip:border-cyan-400/50'
                        "
                      >
                        <Info class="w-3 h-3" />
                      </span>
                    </button>

                    <!-- Tooltip Ejecutivo Fijable -->
                    <div
                      v-show="isTipOpen('kpi07')"
                      role="dialog"
                      aria-label="KPI 07 Guía Ejecutiva"
                      class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                      :class="isTipPinned('kpi07') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                      @click.stop
                    >
                      <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                        <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span class="text-[11px] font-bold font-kpi text-rose-300 uppercase tracking-wider">KPI 07 · Guía Ejecutiva</span>
                          <span
                            class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                            :class="
                              isTipPinned('kpi07')
                                ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                                : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                            "
                          >
                            {{ isTipPinned('kpi07') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                          </span>
                        </div>
                        <button
                          v-if="isTipPinned('kpi07')"
                          type="button"
                          class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                          title="Cerrar guía fija"
                          @click.stop="closeTip('kpi07')"
                        >
                          <X class="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                        <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                          Seguimiento integral de defectos e incidencias del Sprint.
                        </p>
                        <p class="text-[11.5px] text-slate-300 leading-relaxed">
                          Detalla la cantidad de bugs abiertos vs. resueltos, tiempo de respuesta y la colaboración del equipo para asegurar la estabilidad del producto.
                        </p>
                        <p class="text-[11px] text-amber-300/95 leading-relaxed pt-1.5 border-t border-white/[0.08]">
                          ⓘ {{ PR_APPROVED_GOVERNANCE_NOTE }}
                        </p>
                      </div>
                    </div>
                  </div>
                  <span
                    class="rounded-lg px-2 py-0.5 text-xs font-semibold font-kpi border border-white/[0.06] bg-[#182235] whitespace-nowrap shrink-0"
                    :class="kpi07View.totalBugs > 0 ? 'text-rose-300' : 'text-emerald-300'"
                  >
                    <template v-if="unitModes.bugsChart === 'hours' && isHoursModeActive">
                      {{ kpi07View.totalBugsHoursFormatted }} · {{ kpi07View.totalBugs }}
                    </template>
                    <template v-else>
                      {{ kpi07View.totalBugs }} bugs
                    </template>
                  </span>
                </div>

                <div class="flex items-center gap-2 shrink-0 max-w-full" @click.stop>
                  <div class="bento-unit-group bg-[#182235] border border-white/[0.06] rounded-xl font-semibold">
                    <button
                      v-if="isHoursModeActive"
                      type="button"
                      class="bento-unit-btn cursor-pointer rounded-lg transition"
                      :class="unitModes.bugsChart === 'hours' ? 'bg-rose-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.bugsChart = 'hours'"
                    >
                      Horas
                    </button>
                    <button
                      type="button"
                      class="bento-unit-btn cursor-pointer rounded-lg transition"
                      :class="unitModes.bugsChart === 'count' ? 'bg-rose-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.bugsChart = 'count'"
                    >
                      Cantidad
                    </button>
                    <button
                      type="button"
                      class="bento-unit-btn cursor-pointer rounded-lg transition"
                      :class="unitModes.bugsChart === 'pct' ? 'bg-rose-500 text-white font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.bugsChart = 'pct'"
                    >
                      %
                    </button>
                  </div>
                </div>
              </div>

              <p class="text-xs text-slate-400 leading-relaxed">
                Supervisa la trazabilidad de las incidencias reportadas y su resolución.
              </p>

              <!-- 4 Contadores Superiores Limpios -->
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <button
                  type="button"
                  class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] hover:bg-[#1f2b42] rounded-xl p-3 text-left transition"
                  @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Resueltos / En QA' })"
                >
                  <span class="block text-xs font-medium text-emerald-300 truncate">Resueltos</span>
                  <strong class="block text-base font-bold font-kpi text-white mt-0.5 tabular-nums">
                    <template v-if="unitModes.bugsChart === 'hours' && isHoursModeActive">
                      {{ kpi07View.resolvedHoursFormatted }}
                      <span class="text-[11px] text-slate-300 font-normal block sm:inline">({{ fmtNum(kpi07View.resolvedHoursPctOfSprint) }}% · {{ kpi07View.resolvedCount }})</span>
                    </template>
                    <template v-else>
                      {{ kpi07View.resolvedCount }} <span class="text-xs text-slate-300 font-normal">({{ fmtNum(kpi07View.resolvedPct) }}%)</span>
                    </template>
                  </strong>
                </button>

                <button
                  type="button"
                  class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] hover:bg-[#1f2b42] rounded-xl p-3 text-left transition"
                  @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Abiertos' })"
                >
                  <span class="block text-xs font-medium text-rose-300 truncate">Abiertos</span>
                  <strong class="block text-base font-bold font-kpi text-white mt-0.5 tabular-nums">
                    <template v-if="unitModes.bugsChart === 'hours' && isHoursModeActive">
                      {{ kpi07View.openHoursFormatted }}
                      <span class="text-[11px] text-slate-300 font-normal block sm:inline">({{ fmtNum(kpi07View.openHoursPctOfSprint) }}% · {{ kpi07View.openCount }})</span>
                    </template>
                    <template v-else>
                      {{ kpi07View.openCount }} <span class="text-xs text-slate-300 font-normal">({{ fmtNum(kpi07View.openPct) }}%)</span>
                    </template>
                  </strong>
                </button>

                <button
                  type="button"
                  class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] hover:bg-[#1f2b42] rounded-xl p-3 text-left transition"
                  @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Total Reportados' })"
                >
                  <span class="block text-xs font-medium text-slate-300 truncate">Bugs / Total</span>
                  <strong class="block text-base font-bold font-kpi text-white mt-0.5 tabular-nums">
                    <template v-if="unitModes.bugsChart === 'hours' && isHoursModeActive">
                      {{ kpi07View.totalBugsHoursFormatted }}
                      <span class="text-[11px] text-slate-300 font-normal block sm:inline">({{ fmtNum(kpi07View.bugsHoursPctOfSprint) }}% · {{ kpi07View.totalBugs }}/{{ totalDeliverableTasks }})</span>
                    </template>
                    <template v-else>
                      {{ kpi07View.totalBugs }}/{{ totalDeliverableTasks }} <span class="text-xs text-slate-300 font-normal">({{ fmtNum(kpi07BugsVsTotalPct) }}%)</span>
                    </template>
                  </strong>
                </button>

                <button
                  type="button"
                  class="cursor-pointer bg-[#182235]/90 border border-white/[0.05] hover:bg-[#1f2b42] rounded-xl p-3 text-left transition"
                  @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Apoyo Cruzado' })"
                >
                  <span class="block text-xs font-medium text-amber-300 truncate">Apoyo cruzado</span>
                  <strong class="block text-base font-bold font-kpi text-white mt-0.5 tabular-nums">
                    <template v-if="unitModes.bugsChart === 'hours' && isHoursModeActive">
                      {{ kpi07View.crossSupportHoursFormatted }}
                      <span class="text-[11px] text-slate-300 font-normal">({{ kpi07View.crossSupportCount }})</span>
                    </template>
                    <template v-else>
                      {{ kpi07View.crossSupportCount }}
                    </template>
                  </strong>
                </button>
              </div>

              <button
                v-if="kpi07View.prApprovedBugsCount > 0"
                type="button"
                class="cursor-pointer w-full flex items-center justify-between gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-2 text-left text-[11px] font-semibold text-amber-200 transition"
                :title="PR_APPROVED_GOVERNANCE_NOTE"
                @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Bugs en PR Aprobado (pend. pasar a QA)' })"
              >
                <span class="truncate">
                  ⚠ {{ kpi07View.prApprovedBugsCount }} {{ kpi07View.prApprovedBugsCount === 1 ? 'bug' : 'bugs' }} en PR Aprobado (pend. pasar a QA)
                </span>
                <span class="font-kpi text-amber-300 shrink-0">↗</span>
              </button>
            </div>

            <!-- Gráfico Central (Predeterminado en Dona + Selector Local) -->
            <div class="bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 flex-1 flex flex-col justify-between min-h-[290px]" @click.stop>
              <div class="flex items-center justify-between gap-2 flex-nowrap text-xs text-slate-300 mb-2">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="font-medium truncate">
                    {{
                      chartTypeByKpi.bugs === 'donut'
                        ? 'Distribución por responsable'
                        : 'Resueltos vs. abiertos por persona'
                    }}
                  </span>
                  <button
                    v-if="legendHighlights.bugs"
                    type="button"
                    class="cursor-pointer text-xs font-semibold text-rose-300 hover:underline shrink-0"
                    @click.stop="clearLegendFilter('bugs')"
                  >
                    Ver todos
                  </button>
                </div>

                <div
                  class="bento-unit-group bg-[#111827] border border-white/[0.06] rounded-xl font-semibold"
                  role="group"
                  aria-label="Tipo de gráfica KPI 07"
                  @click.stop
                >
                  <button
                    v-for="cOpt in KPI_LOCAL_CHART_OPTIONS"
                    :key="`bugs-chart-${cOpt.type}`"
                    type="button"
                    :title="cOpt.title"
                    :aria-pressed="chartTypeByKpi.bugs === cOpt.type ? 'true' : 'false'"
                    class="bento-unit-btn cursor-pointer rounded-lg transition inline-flex items-center gap-1"
                    :class="
                      chartTypeByKpi.bugs === cOpt.type
                        ? 'bg-rose-500 text-white font-bold'
                        : 'text-slate-300 hover:text-white'
                    "
                    @click.stop="setKpiChartType('bugs', cOpt.type)"
                  >
                    <svg
                      v-if="cOpt.type === 'donut'"
                      viewBox="0 0 24 24"
                      class="w-3.5 h-3.5 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
                      <path d="M22 12A10 10 0 0 0 12 2v10z" fill="currentColor" fill-opacity="0.25" />
                    </svg>
                    <svg
                      v-else-if="cOpt.type === 'bar'"
                      viewBox="0 0 24 24"
                      class="w-3.5 h-3.5 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3 20h18" />
                      <rect x="5" y="11" width="3.5" height="6" rx="1" fill="currentColor" fill-opacity="0.25" />
                      <rect x="10.25" y="6" width="3.5" height="11" rx="1" fill="currentColor" fill-opacity="0.25" />
                      <rect x="15.5" y="9" width="3.5" height="8" rx="1" fill="currentColor" fill-opacity="0.25" />
                    </svg>
                    <svg
                      v-else
                      viewBox="0 0 24 24"
                      class="w-3.5 h-3.5 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3 19h18" />
                      <path d="M3 15c2.5-3.5 5-5 7.5-3s4.5-4.5 10.5-5v12H3v-4Z" fill="currentColor" fill-opacity="0.22" />
                      <path d="M3 17c3-1.5 5-2.5 8-1s5-2.5 10-3.5" />
                    </svg>
                    <span>{{ cOpt.label }}</span>
                  </button>
                </div>
              </div>

              <div class="relative flex-1 min-h-[240px]">
                <div v-if="bugsChartConfig.hasData" class="absolute inset-0">
                  <EpicEChart
                    height="100%"
                    class="bento-chart-canvas"
                    :option="bugsChartConfig.option"
                    @select="handleChartSelect('bugs', bugsLegendItems, $event)"
                  />
                </div>
                <div
                  v-else
                  class="h-full flex flex-col items-center justify-center rounded-xl border border-white/[0.06] bg-[#111827] p-6 text-center gap-2"
                >
                  <CheckCircle2 class="h-8 w-8 text-emerald-400" />
                  <div class="text-sm font-bold text-emerald-300">
                    <template v-if="unitModes.bugsChart === 'hours' && isHoursModeActive">
                      0h 00m en Bug / Error (0% de horas del Sprint)
                    </template>
                    <template v-else>
                      0 Bug / Error reportados en este Sprint
                    </template>
                  </div>
                  <p class="text-xs text-slate-400 max-w-sm">
                    Estabilidad del 100% en el corte activo: no existen incidencias clasificadas como Bug / Error.
                  </p>
                </div>
              </div>
            </div>

            <!-- Pie de Tarjeta: Módulo / Tarea Padre de Origen -->
            <div class="pt-3 border-t border-white/[0.08] text-xs space-y-2" @click.stop>
              <div class="flex items-center justify-between gap-2 text-slate-300">
                <span class="font-medium">
                  {{
                    kpi07View.totalBugs > 0
                      ? `Módulo / Padre de origen (${kpi07View.bugsWithParentCount} con tarea padre):`
                      : 'Módulo / Padre de origen:'
                  }}
                </span>
                <span
                  v-if="kpi07View.byReporter.length > 0"
                  class="text-xs text-slate-400 truncate max-w-[200px]"
                  :title="`Reportado por: ${kpi07View.byReporter.map((r) => `${r.name} (${r.count})`).join(', ')}`"
                >
                  Reportó: <strong class="text-slate-200">{{ kpi07View.byReporter[0].name }}</strong>
                </span>
              </div>

              <div v-if="kpi07View.byModule.length > 0" class="flex flex-wrap gap-2 text-xs text-slate-200">
                <button
                  v-for="mod in kpi07View.byModule.slice(0, 6)"
                  :key="mod.module"
                  type="button"
                  class="cursor-pointer bg-[#182235] px-3 py-1.5 rounded-xl border border-white/[0.06] hover:bg-[#1f2b42] transition font-medium"
                  @click.stop="openKpiModal('kpi07', { moduleItem: mod })"
                >
                  {{ mod.module }}: <strong class="font-kpi text-cyan-300">{{ mod.count }}</strong>
                </button>
              </div>
              <span v-else class="text-emerald-300 font-semibold block">
                Sin bloqueos por defectos en QA / Producción
              </span>
            </div>
          </section>

          <!-- KPI 08: Ritmo por Persona (Scroll interno max-h-[440px] + pie operativo integrado) -->
          <section
            v-else-if="midId === 'kpi08'"
            role="button"
            tabindex="0"
            data-bento-dnd-kind="panel"
            data-dnd-id="kpi08"
            class="h-full cursor-pointer bg-[#111827] border rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] hover:bg-[#151e30] flex flex-col justify-between gap-4 transition-colors duration-200"
            :class="
              draggingPanelId === 'kpi08'
                ? 'opacity-60 epic-dnd-placeholder'
                : dragOverPanelId === 'kpi08'
                  ? 'border-cyan-400/70 ring-2 ring-cyan-400/35'
                  : 'border-[#1e293b]'
            "
            @click="openKpiModal('kpi06')"
            @keydown.enter="openKpiModal('kpi06')"
          >
            <div class="flex flex-col flex-1 min-h-0">
              <!-- Cabecera KPI 08 en una sola línea -->
              <div class="pb-3.5 border-b border-white/[0.08] space-y-2.5">
                <div
                  class="bento-kpi-header cursor-grab active:cursor-grabbing"
                  @pointerdown="startHeaderBentoDragThreshold('kpi08', $event)"
                  @click.stop
                >
                  <div class="flex items-center gap-2 flex-nowrap min-w-0">
                    <span
                      class="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-md border border-white/[0.08] bg-[#182235]/80 text-base leading-none select-none touch-none cursor-grab active:cursor-grabbing text-slate-300 hover:text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors shrink-0"
                      title="Arrastra desde aquí para reordenar panel"
                      aria-hidden="true"
                      @pointerdown.stop.prevent="startBentoPointerDnd('panel', 'kpi08', $event)"
                      @click.stop.prevent
                    >
                      ⠿
                    </span>
                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#182235] border border-white/[0.06] text-xs font-semibold font-kpi text-cyan-300 whitespace-nowrap shrink-0">
                      KPI 08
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
                        class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip min-w-0"
                        :aria-expanded="isTipOpen('kpi08') ? 'true' : 'false'"
                        title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                        @click.stop="toggleTipPin('kpi08')"
                      >
                        <h3
                          class="text-lg font-bold flex items-center gap-1.5 whitespace-nowrap truncate transition-colors"
                          :class="isTipOpen('kpi08') ? 'text-cyan-300' : 'text-white group-hover/kpitip:text-cyan-300'"
                        >
                          <Users class="w-4 h-4 text-cyan-400 shrink-0" />
                          <span>Ritmo por Persona</span>
                        </h3>
                        <span
                          class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                          :class="
                            isTipPinned('kpi08')
                              ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                              : isTipOpen('kpi08')
                                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                                : 'bg-[#111827] text-slate-400 border-white/15 group-hover/kpitip:text-cyan-300 group-hover/kpitip:border-cyan-400/50'
                          "
                        >
                          <Info class="w-3 h-3" />
                        </span>
                      </button>

                      <!-- Tooltip Ejecutivo Fijable -->
                      <div
                        v-show="isTipOpen('kpi08')"
                        role="dialog"
                        aria-label="KPI 08 Guía Ejecutiva"
                        class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                        :class="isTipPinned('kpi08') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                        @click.stop
                      >
                        <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                          <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                            <span class="text-[11px] font-bold font-kpi text-cyan-300 uppercase tracking-wider">KPI 08 · Guía Ejecutiva</span>
                            <span
                              class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                              :class="
                                isTipPinned('kpi08')
                                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                                  : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                              "
                            >
                              {{ isTipPinned('kpi08') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                            </span>
                          </div>
                          <button
                            v-if="isTipPinned('kpi08')"
                            type="button"
                            class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                            title="Cerrar guía fija"
                            @click.stop="closeTip('kpi08')"
                          >
                            <X class="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                          <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                            Evalúa el ritmo de ejecución y avance ponderado de cada integrante del equipo.
                          </p>
                          <p class="text-[11.5px] text-slate-300 leading-relaxed">
                            Pondera el progreso real a través de las etapas de desarrollo y validación, permitiendo identificar de forma temprana quién mantiene un flujo constante y quién requiere apoyo.
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Selector de Unidades (Horas predeterminado en App Web | % | Cant. | Días) -->
                  <div
                    class="bento-unit-group rounded-xl border border-white/[0.06] bg-[#182235] font-semibold"
                    @click.stop
                  >
                    <button
                      v-if="isHoursModeActive"
                      type="button"
                      class="bento-unit-btn cursor-pointer rounded-lg transition"
                      :class="unitModes.devColumn === 'hours' ? 'bg-cyan-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devColumn = 'hours'"
                    >
                      Horas
                    </button>
                    <button
                      type="button"
                      class="bento-unit-btn cursor-pointer rounded-lg transition"
                      :class="unitModes.devColumn === 'pct' ? 'bg-cyan-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devColumn = 'pct'"
                    >
                      %
                    </button>
                    <button
                      type="button"
                      class="bento-unit-btn cursor-pointer rounded-lg transition"
                      :class="unitModes.devColumn === 'count' ? 'bg-cyan-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devColumn = 'count'"
                    >
                      Cant.
                    </button>
                    <button
                      type="button"
                      class="bento-unit-btn cursor-pointer rounded-lg transition"
                      :class="unitModes.devColumn === 'days' ? 'bg-cyan-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
                      @click.stop="unitModes.devColumn = 'days'"
                    >
                      Días
                    </button>
                  </div>
                </div>

                <p class="text-xs text-slate-400 leading-relaxed">
                  Refleja el avance efectivo de cada colaborador en función de sus tareas asignadas.
                </p>

                <!-- Escala oficial ponderada -->
                <div class="rounded-lg bg-[#0e1626] border border-white/[0.06] px-3 py-1.5 flex items-center justify-between flex-wrap gap-1 text-[11px] font-medium">
                  <span class="text-slate-400 font-semibold">Pesos:</span>
                  <span class="inline-flex items-center gap-1 text-amber-400 font-semibold">
                    <span class="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
                    Progreso 25%
                  </span>
                  <span class="text-slate-600 font-bold">·</span>
                  <span class="inline-flex items-center gap-1 text-cyan-400 font-semibold">
                    <span class="w-1.5 h-1.5 rounded-full bg-cyan-400"></span>
                    Rev. 50%
                  </span>
                  <span class="text-slate-600 font-bold">·</span>
                  <span class="inline-flex items-center gap-1 text-sky-400 font-semibold">
                    <span class="w-1.5 h-1.5 rounded-full bg-sky-400"></span>
                    PR 70%
                  </span>
                  <span class="text-slate-600 font-bold">·</span>
                  <span class="inline-flex items-center gap-1 text-teal-400 font-semibold">
                    <span class="w-1.5 h-1.5 rounded-full bg-teal-400"></span>
                    QA 90%
                  </span>
                </div>
              </div>

              <!-- Contenedor Scrolleable max-h-[440px] para squads grandes (6+ personas) sin deformar la fila 2x2 -->
              <div
                v-if="orderedKpi08Developers.length > 0"
                class="mt-3 max-h-[440px] overflow-y-auto pr-1 custom-bento-scroll"
                @click.stop
              >
                <TransitionGroup
                  name="epic-dnd"
                  tag="div"
                  class="space-y-2.5"
                >
                  <div
                    v-for="(dev, dIdx) in orderedKpi08Developers"
                    :key="dev.key"
                    role="button"
                    tabindex="0"
                    data-bento-dnd-kind="kpi08-dev"
                    :data-dnd-id="dev.key"
                    class="group relative hover:z-30 cursor-pointer bg-[#182235]/90 border rounded-[12px] px-[14px] py-[12px] hover:bg-[#1e2b42] hover:border-cyan-400/25 hover:shadow-md transition-colors duration-200"
                    :class="[
                      dev.isUnassignedCard ? 'border-l-4 border-l-amber-400' : '',
                      draggingDevKey === dev.key
                        ? 'opacity-60 epic-dnd-placeholder'
                        : dragOverDevKey === dev.key
                          ? 'border-cyan-400/70 ring-1 ring-cyan-400/35'
                          : 'border-[#1e293b]'
                    ]"
                    @click.stop="dev.isUnassignedCard ? openKpiModal('kpi06', { unassignedOnly: true }) : openKpiModal('kpi06', { developer: dev })"
                    @keydown.enter.stop="dev.isUnassignedCard ? openKpiModal('kpi06', { unassignedOnly: true }) : openKpiModal('kpi06', { developer: dev })"
                  >
                    <!-- Fila Superior: [Tirador ⋮⋮] + [Avatar] + [Nombre (+ nota Sin responsable)] + [Porcentaje / Métrica] -->
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex items-center gap-2 min-w-0">
                        <span
                          class="inline-flex items-center justify-center min-w-[24px] h-[24px] px-1.5 rounded-md border border-white/[0.08] bg-[#111827]/85 text-sm font-bold tracking-[-2px] leading-none select-none touch-none cursor-grab active:cursor-grabbing text-slate-300 group-hover:text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors shrink-0"
                          title="Arrastra desde aquí para reordenar"
                          aria-hidden="true"
                          @pointerdown.stop.prevent="startBentoPointerDnd('kpi08-dev', dev.key, $event)"
                          @click.stop.prevent
                        >
                          ⋮⋮
                        </span>
                        <div
                          v-if="dev.isUnassignedCard"
                          class="w-7 h-7 rounded-full border border-amber-400/45 bg-amber-500/15 text-xs flex items-center justify-center shrink-0"
                        >
                          ⚠️
                        </div>
                        <div
                          v-else
                          class="w-7 h-7 rounded-full border font-kpi text-[11px] font-bold flex items-center justify-center shrink-0"
                          :class="getDevAvatarTintClass(dIdx)"
                        >
                          {{ dev.initials }}
                        </div>

                        <div class="min-w-0">
                          <div class="flex items-baseline gap-1.5 min-w-0">
                            <span
                              class="text-sm font-bold truncate"
                              :class="dev.isUnassignedCard ? 'text-amber-300' : 'text-white'"
                            >
                              {{ dev.name }}
                            </span>
                            <span
                              v-if="dev.isUnassignedCard"
                              class="text-[11px] font-kpi font-semibold text-amber-200/90 shrink-0"
                            >
                              {{ dev.totalTasks }} tareas ({{ fmtNum(dev.unassignedPct) }}%)
                            </span>
                          </div>
                          <p v-if="dev.isUnassignedCard" class="text-[10.5px] text-slate-400 leading-tight truncate">
                            {{ dev.subtitleTag }}
                          </p>
                        </div>
                      </div>

                      <div class="relative inline-flex items-center group/devpct cursor-help shrink-0">
                        <span
                          class="text-lg font-bold font-kpi shrink-0 tabular-nums"
                          :class="dev.isUnassignedCard ? 'text-amber-300' : 'text-cyan-300'"
                        >
                          <template v-if="unitModes.devColumn === 'count'">
                            {{ dev.approvedCount }}/{{ dev.totalTasks }}
                          </template>
                          <template v-else-if="unitModes.devColumn === 'days'">
                            {{ dev.avgBuildDays !== null ? `${fmtNum(dev.avgBuildDays)}d` : '0d' }}
                          </template>
                          <template v-else-if="unitModes.devColumn === 'hours' && isHoursModeActive">
                            {{ dev.formattedHours }}
                            <span class="text-xs font-semibold text-slate-400">({{ fmtNum(dev.hoursSharePct) }}%)</span>
                          </template>
                          <template v-else>
                            {{ fmtNum(dev.progressPct) }}%
                          </template>
                        </span>

                        <div
                          class="pointer-events-none absolute bottom-full right-0 mb-2 hidden group-hover/devpct:flex flex-col z-50 w-72 rounded-xl border border-white/[0.12] bg-[#111827] p-3 shadow-2xl text-left font-sans font-normal"
                        >
                          <div class="flex items-center justify-between border-b border-white/[0.08] pb-1.5 mb-2">
                            <span class="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
                              <span class="h-2 w-2 rounded-full bg-cyan-400" />
                              Escala Oficial Ponderada
                            </span>
                            <span class="text-xs font-kpi text-cyan-300 font-bold px-2 py-0.5 rounded bg-[#182235]">
                              {{ fmtNum(dev.progressPct) }}%
                            </span>
                          </div>

                          <div v-if="dev.activeStates && dev.activeStates.length > 0" class="space-y-1 text-[11px] font-kpi">
                            <div
                              v-for="st in dev.activeStates"
                              :key="`k08-tip-${dev.key}-${st.key}`"
                              class="flex items-center justify-between gap-2 text-slate-200"
                            >
                              <span class="flex items-center gap-1.5 truncate">
                                <span class="h-1.5 w-1.5 rounded-full shrink-0" :style="{ backgroundColor: st.color }" />
                                <span class="truncate">{{ st.count }} {{ st.label }} × {{ st.progressPct }}%</span>
                              </span>
                              <span class="font-bold text-white shrink-0">= {{ st.points }}%</span>
                            </div>

                            <div class="pt-1.5 mt-1.5 border-t border-white/[0.08] flex items-center justify-between text-xs">
                              <strong class="text-slate-300">Total:</strong>
                              <strong class="text-cyan-300">
                                {{ dev.totalPoints }}% acum. / {{ dev.totalTasks }} {{ dev.totalTasks === 1 ? 'tarea' : 'tareas' }} = {{ fmtNum(dev.progressPct) }}%
                              </strong>
                            </div>
                          </div>
                          <p v-else class="text-[11px] font-kpi text-slate-400">
                            Total: 0% acum. / 0 tareas = 0%
                          </p>

                          <p class="mt-2 pt-1.5 border-t border-white/[0.06] text-[10px] text-slate-400 leading-snug">
                            Escala: 100% Aprob. · 90% QA · 70% PR · 50% Rev. · 25% Prog. · 0% Pend./Bloq./Rech.
                          </p>
                          <p class="mt-1 text-[10px] text-amber-300/90 leading-snug">
                            ⓘ {{ PR_APPROVED_GOVERNANCE_NOTE }}
                          </p>
                        </div>
                      </div>
                    </div>

                    <!-- Franja Central: 72% Barra Multicolor Segmentada + 28% Mini Gráfico Sparkline -->
                    <div class="flex items-center gap-2.5 my-2 w-full">
                      <div class="w-[72%] h-2 overflow-hidden rounded-full bg-[#0b0f19] flex gap-[1px]">
                        <div
                          v-if="dev.segments.approvedPct > 0"
                          class="h-full bg-[#22C55E] transition-all duration-300"
                          :style="{ width: `${dev.segments.approvedPct}%` }"
                          :title="`Aprobado: ${dev.approvedCount}`"
                        />
                        <div
                          v-if="dev.segments.qaPct > 0"
                          class="h-full bg-[#14B8A6] transition-all duration-300"
                          :style="{ width: `${dev.segments.qaPct}%` }"
                          :title="`Listo QA / En QA: ${dev.qaCount}`"
                        />
                        <div
                          v-if="dev.segments.prRevPct > 0"
                          class="h-full bg-[#38BDF8] transition-all duration-300"
                          :style="{ width: `${dev.segments.prRevPct}%` }"
                          :title="`PR / Revisión: ${dev.prRevCount}`"
                        />
                        <div
                          v-if="dev.segments.inProgressPct > 0"
                          class="h-full bg-[#F59E0B] transition-all duration-300"
                          :style="{ width: `${dev.segments.inProgressPct}%` }"
                          :title="`En Progreso: ${dev.inProgressCount}`"
                        />
                        <div
                          v-if="dev.segments.todoPct > 0"
                          class="h-full bg-[#64748B] transition-all duration-300"
                          :style="{ width: `${dev.segments.todoPct}%` }"
                          :title="`Por Hacer: ${dev.todoCount}`"
                        />
                      </div>

                      <div class="w-[28%] flex items-center justify-end">
                        <svg
                          viewBox="0 0 72 26"
                          class="w-full h-[24px] overflow-visible"
                          preserveAspectRatio="none"
                          aria-label="Tendencia últimos 30 días"
                        >
                          <defs>
                            <linearGradient :id="`spark-grad-${String(dev.key || dIdx).replace(/[^a-zA-Z0-9_-]/g, '')}`" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" :stop-color="dev.sparkline.strokeHex" stop-opacity="0.32" />
                              <stop offset="100%" :stop-color="dev.sparkline.strokeHex" stop-opacity="0" />
                            </linearGradient>
                          </defs>
                          <path
                            :d="dev.sparkline.areaPath"
                            :fill="`url(#spark-grad-${String(dev.key || dIdx).replace(/[^a-zA-Z0-9_-]/g, '')})`"
                          />
                          <path
                            :d="dev.sparkline.linePath"
                            fill="none"
                            :stroke="dev.sparkline.strokeHex"
                            stroke-width="1.8"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                      </div>
                    </div>

                    <!-- Pie en Una Sola Línea Horizontal -->
                    <div class="flex items-center justify-between gap-2 whitespace-nowrap text-[11px] leading-none pt-1.5 border-t border-white/[0.06] text-slate-300 overflow-hidden">
                      <div class="inline-flex items-center gap-1.5 whitespace-nowrap min-w-0 truncate">
                        <span class="inline-flex items-center gap-1">
                          <span class="w-1.5 h-1.5 rounded-full bg-[#22C55E] shrink-0" />
                          <strong class="font-kpi text-white">{{ dev.approvedCount }}</strong> aprob.
                        </span>
                        <template v-if="dev.qaCount > 0">
                          <span class="text-slate-500">·</span>
                          <span class="inline-flex items-center gap-1">
                            <span class="w-1.5 h-1.5 rounded-full bg-[#14B8A6] shrink-0" />
                            <strong class="font-kpi text-white">{{ dev.qaCount }}</strong> QA
                          </span>
                        </template>
                        <span class="text-slate-500">·</span>
                        <span class="inline-flex items-center gap-1">
                          <span class="w-1.5 h-1.5 rounded-full bg-[#38BDF8] shrink-0" />
                          <strong class="font-kpi text-white">{{ dev.prRevCount }}</strong> PR/Rev
                        </span>
                        <span class="text-slate-500">·</span>
                        <span class="inline-flex items-center gap-1">
                          <span class="w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0" />
                          <strong class="font-kpi text-white">{{ dev.inProgressCount }}</strong> en prog.
                        </span>
                        <span class="text-slate-500">·</span>
                        <span class="inline-flex items-center gap-1">
                          <span class="w-1.5 h-1.5 rounded-full bg-[#64748B] shrink-0" />
                          <strong class="font-kpi text-white">{{ dev.todoCount }}</strong> por hacer
                        </span>
                      </div>

                      <span class="inline-flex items-center gap-1 shrink-0 whitespace-nowrap font-kpi text-slate-300">
                        <Clock class="w-3 h-3 text-cyan-400 shrink-0" />
                        <span>{{ dev.avgBuildDays !== null ? `${fmtNum(dev.avgBuildDays)}d prom.` : '0d prom.' }}</span>
                        <template v-if="isHoursModeActive">
                          <span class="text-slate-500">·</span>
                          <strong class="text-cyan-300">{{ dev.formattedHours }}</strong>
                        </template>
                      </span>
                    </div>
                  </div>
                </TransitionGroup>
              </div>

              <div
                v-else
                class="mt-4 flex items-center justify-center rounded-[12px] border border-dashed border-white/[0.1] bg-[#182235]/50 py-10 px-4 text-center text-xs text-slate-400"
              >
                Sin integrantes con tareas activas en el corte actual
              </div>
            </div>

            <!-- PIE COMPACTO INTEGRADO DENTRO DE KPI 08 (Solo cuando hay <= 3 filas) -->
            <div
              v-if="orderedKpi08Developers.length > 0 && orderedKpi08Developers.length <= 3"
              class="pt-3 border-t border-white/[0.08] space-y-2.5"
              @click.stop
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-[11px] font-kpi font-bold tracking-wider uppercase text-slate-300">
                  Resumen Operativo del Squad
                </span>
                <span class="text-[11px] font-kpi text-cyan-300 font-semibold">
                  {{ orderedKpi08Developers.filter((d) => !d.isUnassignedCard).length }} integrantes activos
                </span>
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div class="rounded-lg bg-[#182235]/90 border border-white/[0.06] px-2.5 py-2">
                  <span class="block text-[10.5px] font-medium text-slate-400 truncate">Avance</span>
                  <strong class="block text-sm font-bold font-kpi text-emerald-400 tabular-nums">
                    {{ fmtNum(kpi08SquadOperationalSummary.weightedPct) }}%
                  </strong>
                </div>
                <div class="rounded-lg bg-[#182235]/90 border border-white/[0.06] px-2.5 py-2">
                  <span class="block text-[10.5px] font-medium text-slate-400 truncate">
                    {{ isHoursModeActive ? 'Horas Netas' : 'Entregables' }}
                  </span>
                  <strong class="block text-sm font-bold font-kpi text-cyan-300 tabular-nums">
                    {{
                      isHoursModeActive
                        ? kpi08SquadOperationalSummary.totalHoursFormatted
                        : kpi08SquadOperationalSummary.totalTasks
                    }}
                  </strong>
                </div>
                <div class="rounded-lg bg-[#182235]/90 border border-white/[0.06] px-2.5 py-2">
                  <span class="block text-[10.5px] font-medium text-slate-400 truncate">Rev. / PR / QA</span>
                  <strong class="block text-sm font-bold font-kpi text-amber-300 tabular-nums">
                    {{
                      isHoursModeActive
                        ? kpi08SquadOperationalSummary.postDevHoursFormatted
                        : kpi08SquadOperationalSummary.postDevCount
                    }}
                  </strong>
                </div>
                <div class="rounded-lg bg-[#182235]/90 border border-white/[0.06] px-2.5 py-2">
                  <span class="block text-[10.5px] font-medium text-slate-400 truncate">Ciclo Medio</span>
                  <strong class="block text-sm font-bold font-kpi text-white tabular-nums">
                    {{ fmtNum(kpi08SquadOperationalSummary.avgCycleDays) }} d
                  </strong>
                </div>
              </div>
            </div>
          </section>
        </template>
      </TransitionGroup>
    </section>

    <!-- ==================================================================== -->
    <!-- 4. BLOQUE C (CIERRE ANCHO COMPLETO): ANEXO OPERATIVO HORIZONTAL      -->
    <!-- ==================================================================== -->
    <section
      aria-label="Anexo Operativo: Espera Post-Desarrollo y Complejidad"
      class="w-full col-span-full space-y-4 transition-all duration-300 ease-out"
    >
      <div
        role="button"
        tabindex="0"
        class="w-full cursor-pointer bg-[#111827] border border-[#1e293b] rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] hover:bg-[#151e30] space-y-5 transition-colors duration-200"
        @click="openKpiModal('kpi03')"
        @keydown.enter="openKpiModal('kpi03')"
      >
        <!-- Cabecera Ancho Completo en una sola línea -->
        <div class="flex items-center justify-between gap-2 flex-nowrap pb-3.5 border-b border-white/[0.08]">
          <div class="flex items-center gap-2.5 flex-nowrap min-w-0">
            <span class="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#182235] border border-amber-400/30 text-xs font-semibold font-kpi text-amber-300 whitespace-nowrap shrink-0">
              ANEXO OPERATIVO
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
                class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/kpitip min-w-0"
                :aria-expanded="isTipOpen('kpi03_bottom') ? 'true' : 'false'"
                title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                @click.stop="toggleTipPin('kpi03_bottom')"
              >
                <h3
                  class="text-base sm:text-lg font-bold whitespace-nowrap truncate transition-colors"
                  :class="isTipOpen('kpi03_bottom') ? 'text-amber-300' : 'text-white group-hover/kpitip:text-amber-300'"
                >
                  Espera Post-Desarrollo y Complejidad
                </h3>
                <span
                  class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                  :class="
                    isTipPinned('kpi03_bottom')
                      ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                      : isTipOpen('kpi03_bottom')
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                        : 'bg-[#111827] text-slate-400 border-white/15 group-hover/kpitip:text-cyan-300 group-hover/kpitip:border-cyan-400/50'
                  "
                >
                  <Info class="w-3 h-3" />
                </span>
              </button>

              <!-- Tooltip Ejecutivo Fijable -->
              <div
                v-show="isTipOpen('kpi03_bottom')"
                role="dialog"
                aria-label="Anexo Operativo Guía Ejecutiva"
                class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                :class="isTipPinned('kpi03_bottom') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                  <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span class="text-[11px] font-bold font-kpi text-amber-300 uppercase tracking-wider">ANEXO OPERATIVO · Guía</span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                      :class="
                        isTipPinned('kpi03_bottom')
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                      "
                    >
                      {{ isTipPinned('kpi03_bottom') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                    </span>
                  </div>
                  <button
                    v-if="isTipPinned('kpi03_bottom')"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                    title="Cerrar guía fija"
                    @click.stop="closeTip('kpi03_bottom')"
                  >
                    <X class="w-3.5 h-3.5" />
                  </button>
                </div>
                <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                  <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                    Tareas que finalizaron desarrollo y esperan revisión (PR/MR) o pruebas QA, cruzadas por complejidad.
                  </p>
                  <p class="text-[11.5px] text-slate-300 leading-relaxed">
                    Detalla en qué etapa post-desarrollo se concentra la espera (En Revisión, PR Aprobado o Listo para QA) y cruza la carga por complejidad para detectar cuellos de botella técnicos.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0" @click.stop>
            <div class="bento-unit-group flex-nowrap bg-[#182235] border border-white/[0.06] rounded-xl font-semibold">
              <button
                v-if="isHoursModeActive"
                type="button"
                class="bento-unit-btn cursor-pointer rounded-lg transition"
                :class="
                  unitModes.bottleneckChart === 'hours'
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                "
                @click.stop="unitModes.bottleneckChart = 'hours'"
              >
                Horas
              </button>
              <button
                v-for="mOpt in [{ k: 'days', l: 'Días' }, { k: 'count', l: 'Cantidad' }, { k: 'pct', l: '%' }]"
                :key="`bn-u-${mOpt.k}`"
                type="button"
                class="bento-unit-btn cursor-pointer rounded-lg transition"
                :class="
                  unitModes.bottleneckChart === mOpt.k
                    ? 'bg-[#111827] text-amber-300 font-bold'
                    : 'text-slate-300 hover:text-white'
                "
                @click.stop="unitModes.bottleneckChart = mOpt.k"
              >
                {{ mOpt.l }}
              </button>
            </div>
          </div>
        </div>

        <div class="flex items-center justify-between gap-2 text-xs text-slate-400 leading-relaxed">
          <p class="truncate">
            Desglose operativo de entregables en revisión/QA y distribución por nivel de complejidad.
          </p>
          <span class="font-kpi text-slate-400 whitespace-nowrap shrink-0">
            Corte {{ kpi03View.cutoffFormatted }}
          </span>
        </div>

        <!-- Disposición Horizontal 3 Columnas (`4 + 4 + 4`) -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch" @click.stop>
          <!-- Columna 1 (`lg:col-span-4`): Gráfica Dona / Barras / Área + Selector Local -->
          <div class="lg:col-span-4 bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 flex flex-col justify-between">
            <div class="flex items-center justify-between gap-2 flex-nowrap text-xs text-slate-300 mb-2">
              <div class="flex items-center gap-2 min-w-0">
                <span class="font-medium truncate">
                  {{
                    chartTypeByKpi.bottleneck === 'donut' || kpi03View.complexityDataMissing
                      ? 'Etapas de espera'
                      : 'Espera y complejidad'
                  }}
                </span>
                <button
                  v-if="legendHighlights.bottleneck"
                  type="button"
                  class="cursor-pointer text-xs font-semibold text-amber-300 hover:underline shrink-0"
                  @click.stop="clearLegendFilter('bottleneck')"
                >
                  Ver todos
                </button>
              </div>

              <div
                class="bento-unit-group bg-[#111827] border border-white/[0.06] rounded-xl font-semibold"
                role="group"
                aria-label="Tipo de gráfica Anexo Operativo"
                @click.stop
              >
                <button
                  v-for="cOpt in KPI_LOCAL_CHART_OPTIONS"
                  :key="`bn-chart-${cOpt.type}`"
                  type="button"
                  :title="cOpt.title"
                  :aria-pressed="chartTypeByKpi.bottleneck === cOpt.type ? 'true' : 'false'"
                  class="bento-unit-btn cursor-pointer rounded-lg transition inline-flex items-center gap-1"
                  :class="
                    chartTypeByKpi.bottleneck === cOpt.type
                      ? 'bg-amber-400 text-slate-950 font-bold'
                      : 'text-slate-300 hover:text-white'
                  "
                  @click.stop="setKpiChartType('bottleneck', cOpt.type)"
                >
                  <svg
                    v-if="cOpt.type === 'donut'"
                    viewBox="0 0 24 24"
                    class="w-3.5 h-3.5 shrink-0"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
                    <path d="M22 12A10 10 0 0 0 12 2v10z" fill="currentColor" fill-opacity="0.25" />
                  </svg>
                  <svg
                    v-else-if="cOpt.type === 'bar'"
                    viewBox="0 0 24 24"
                    class="w-3.5 h-3.5 shrink-0"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 20h18" />
                    <rect x="5" y="11" width="3.5" height="6" rx="1" fill="currentColor" fill-opacity="0.25" />
                    <rect x="10.25" y="6" width="3.5" height="11" rx="1" fill="currentColor" fill-opacity="0.25" />
                    <rect x="15.5" y="9" width="3.5" height="8" rx="1" fill="currentColor" fill-opacity="0.25" />
                  </svg>
                  <svg
                    v-else
                    viewBox="0 0 24 24"
                    class="w-3.5 h-3.5 shrink-0"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 19h18" />
                    <path d="M3 15c2.5-3.5 5-5 7.5-3s4.5-4.5 10.5-5v12H3v-4Z" fill="currentColor" fill-opacity="0.22" />
                    <path d="M3 17c3-1.5 5-2.5 8-1s5-2.5 10-3.5" />
                  </svg>
                  <span>{{ cOpt.label }}</span>
                </button>
              </div>
            </div>

            <div class="flex-1 flex items-center justify-center min-h-[245px]">
              <EpicEChart
                v-if="bottleneckChartConfig.hasData"
                :height="245"
                class="bento-chart-canvas"
                :option="bottleneckChartConfig.option"
                @select="handleChartSelect('bottleneck', bottleneckLegendItems, $event)"
              />
              <div
                v-else
                class="w-full rounded-xl border border-dashed border-white/[0.1] bg-[#090D16]/60 py-12 text-center text-xs text-slate-400"
              >
                Sin tareas en espera post-desarrollo en este corte
              </div>
            </div>
          </div>

          <!-- Columna 2 (`lg:col-span-4`): Barras de Tareas en Espera Post-Desarrollo -->
          <div class="lg:col-span-4 bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 flex flex-col justify-between space-y-2.5">
            <div class="flex items-center justify-between text-xs text-slate-300 border-b border-white/[0.06] pb-2 flex-wrap gap-2">
              <span class="font-semibold">Frenos en cola post-desarrollo</span>
              <span class="text-slate-300">
                <template v-if="unitModes.bottleneckChart === 'hours' && isHoursModeActive">
                  Retenidas: <strong class="font-kpi text-amber-300">{{ kpi03View.totalWaitingHoursFormatted }}</strong>
                  <span class="text-slate-400">({{ fmtNum(kpi03View.waitingHoursPctOfSprint) }}%)</span>
                </template>
                <template v-else>
                  Espera media: <strong class="font-kpi text-white">{{ fmtNum(kpi03View.avgWaitDays) }}d</strong>
                </template>
              </span>
            </div>

            <div class="space-y-2 flex-1 flex flex-col justify-center">
              <button
                v-for="(st, sIdx) in kpi03HorizontalStages"
                :key="st.key"
                type="button"
                class="cursor-pointer w-full rounded-xl border border-white/[0.06] bg-[#111827] hover:bg-[#161f33] px-3.5 py-2.5 text-left transition-all duration-200"
                :class="st.isDimmed ? 'opacity-25' : 'opacity-100'"
                @click.stop="openKpiModal('kpi03', { stageItem: st })"
              >
                <div class="flex items-center justify-between gap-2 text-xs mb-1.5 flex-wrap">
                  <span class="font-semibold flex items-center gap-2 text-slate-100">
                    <span
                      class="w-2.5 h-2.5 rounded-sm shrink-0"
                      :class="sIdx === 0 ? 'bg-amber-400' : sIdx === 1 ? 'bg-cyan-400' : 'bg-lime-400'"
                    />
                    <span>{{ st.label }}</span>
                    <span
                      v-if="st.key === 'en revision' && kpi03View.isMrDataMissing"
                      class="text-[11px] font-kpi bg-[#182235] text-amber-300 px-1.5 py-0.5 rounded border border-white/[0.06]"
                    >
                      SIN_DATOS_CSV
                    </span>
                    <span
                      v-else-if="st.key === 'en revision' && st.withoutApproverCount > 0"
                      class="text-[11px] font-kpi bg-[#182235] text-amber-300 px-1.5 py-0.5 rounded border border-white/[0.06]"
                    >
                      {{ st.withoutApproverCount }} sin MR
                    </span>
                  </span>

                  <span class="font-kpi font-bold text-white text-xs sm:text-sm tabular-nums">
                    <template v-if="unitModes.bottleneckChart === 'hours' && isHoursModeActive">
                      <span class="text-amber-200">{{ st.primaryValue }}</span>
                      <span class="text-slate-400 font-normal text-xs"> · {{ st.secondaryValue }}</span>
                    </template>
                    <template v-else>
                      {{ fmtNum(st.avgDays) }}d · {{ st.count }}
                      {{ st.count === 1 ? 'tarea' : 'tareas' }}
                      <span class="text-slate-400 font-normal">({{ fmtNum(st.pctOfSprint) }}%)</span>
                    </template>
                  </span>
                </div>

                <div class="w-full bg-[#182235] h-1.5 rounded-full overflow-hidden">
                  <div
                    class="h-1.5 rounded-full transition-all duration-300"
                    :class="sIdx === 0 ? 'bg-amber-400' : sIdx === 1 ? 'bg-cyan-400' : 'bg-lime-400'"
                    :style="{ width: `${st.barPct}%` }"
                  />
                </div>
              </button>
            </div>
          </div>

          <!-- Columna 3 (`lg:col-span-4`): Desglose por Complejidad -->
          <div class="lg:col-span-4 bg-[#182235]/90 border border-white/[0.05] rounded-xl p-3.5 flex flex-col justify-between space-y-2.5">
            <div class="flex items-start justify-between gap-2 border-b border-white/[0.06] pb-2">
              <div class="min-w-0">
                <h4 class="text-xs font-semibold text-slate-200 leading-snug">
                  Desglose por complejidad
                </h4>
                <p class="text-[11px] text-slate-400 leading-snug mt-0.5">
                  Nivel de dificultad o estimación de las tareas que están en espera.
                </p>
              </div>
              <span v-if="kpi03View.isMrDataMissing" class="font-kpi text-xs font-semibold text-amber-300 shrink-0 tabular-nums">
                MR: SIN_DATOS_CSV
              </span>
              <span v-else class="font-kpi text-xs font-semibold text-slate-300 shrink-0 tabular-nums">
                Cobertura MR: <strong class="text-emerald-300">{{ fmtNum(kpi03View.mrCoveragePercent) }}%</strong>
              </span>
            </div>

            <!-- CANDADO OBLIGATORIO cuando complexityDataMissing === true -->
            <div
              v-if="kpi03View.complexityDataMissing"
              class="flex-1 bg-[#111827] border border-white/[0.06] border-l-4 border-l-amber-400 rounded-xl p-4 flex items-center gap-3"
            >
              <Info class="h-4 w-4 text-amber-300 shrink-0" />
              <div class="space-y-1">
                <p class="text-xs font-bold text-amber-200">
                  {{
                    kpi03View.isComplexityColumnMissing
                      ? 'El CSV actual no trae columna de complejidad registrada'
                      : 'Sin estimación asignada en el CSV'
                  }}
                </p>
                <p class="text-xs text-slate-300 leading-relaxed">
                  {{
                    kpi03View.isComplexityColumnMissing
                      ? 'Exporta la columna Complejidad desde ClickUp para visualizar cómo se reparten las tareas en espera por dificultad.'
                      : 'Todas las tareas de este corte aparecen sin estimación asignada en la columna de complejidad.'
                  }}
                </p>
              </div>
            </div>

            <!-- Cuadrícula 2x2 con acento lateral izquierdo border-l-4 -->
            <div v-else class="grid grid-cols-2 gap-2.5 flex-1 auto-rows-fr">
              <button
                v-for="comp in kpi03ComplexityGridCards"
                :key="comp.complexity"
                type="button"
                class="h-full cursor-pointer rounded-xl p-3 text-left transition-all duration-200 flex flex-col justify-between"
                :class="[comp.style.borderClass, comp.totalCount === 0 ? 'opacity-60' : '']"
                @click.stop="openKpiModal('kpi03', { complexityItem: comp })"
              >
                <div class="flex items-center justify-between gap-1.5 mb-1.5 flex-wrap">
                  <span class="text-xs sm:text-sm font-bold inline-flex items-center gap-1.5" :class="comp.style.labelClass">
                    <span class="w-2 h-2 rounded-full shrink-0" :class="comp.style.dotClass" />
                    <span>{{ comp.complexity }}</span>
                  </span>
                  <strong class="text-sm sm:text-base font-bold font-kpi text-white tabular-nums">
                    <template v-if="unitModes.bottleneckChart === 'hours' && isHoursModeActive">
                      {{ comp.hoursFormatted }}
                      <span class="text-[11px] font-normal text-slate-300">({{ fmtNum(comp.hoursPctOfSprint) }}%)</span>
                    </template>
                    <template v-else>
                      {{ fmtNum(comp.avgWaitDays) }}d
                    </template>
                  </strong>
                </div>

                <div class="h-1.5 w-full rounded-full bg-[#090D16] overflow-hidden mb-1.5">
                  <div
                    class="h-full rounded-full transition-all duration-300"
                    :class="comp.style.barClass"
                    :style="{ width: `${comp.barPct}%` }"
                  />
                </div>

                <span class="text-[11px] text-slate-300 font-kpi block tabular-nums">
                  <template v-if="unitModes.bottleneckChart === 'hours' && isHoursModeActive">
                    {{ fmtNum(comp.avgWaitDays) }}d · {{ comp.totalCount }} {{ comp.totalCount === 1 ? 'tarea' : 'tareas' }} · {{ comp.waitingCount }} cola
                  </template>
                  <template v-else>
                    {{ comp.totalCount }} {{ comp.totalCount === 1 ? 'tarea' : 'tareas' }} · {{ comp.waitingCount }} en cola
                  </template>
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================================================================== -->
    <!-- 5. MÉTRICAS FIJADAS Y PERSONALIZADAS INTEGRADAS EN EL PANEL BENTO    -->
    <!--    (Oculto temporalmente detrás de ENABLE_CUSTOM_METRICS_SECTION)    -->
    <!-- ==================================================================== -->
    <section
      v-if="ENABLE_CUSTOM_METRICS_SECTION && evaluatedCustomMetrics.length > 0"
      class="bg-[#111827] border border-white/[0.08] rounded-2xl p-6 shadow-xl space-y-4 transition-all duration-300 ease-out"
    >
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.08] pb-3.5">
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <Sparkles class="h-4 w-4 text-lime-400" />
            <h3 class="text-lg font-bold text-white">
              Métricas Personalizadas y Cruces Fijados
            </h3>
            <span class="rounded-lg border border-white/[0.06] bg-[#182235] px-2.5 py-0.5 text-xs font-semibold font-kpi text-lime-300">
              {{ evaluatedCustomMetrics.length }} activa(s)
            </span>
          </div>
          <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
            Indicadores construidos a medida desde el explorador multidimensional ClickUp.
          </p>
        </div>

        <button
          type="button"
          class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#182235] px-3.5 py-2 text-xs font-semibold text-cyan-300 hover:bg-[#1f2b42] transition shrink-0"
          @click="emit('open-builder-tab')"
        >
          <Sparkles class="h-3.5 w-3.5" />
          <span>Crear o Editar Cruces ClickUp</span>
        </button>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <article
          v-for="card in bentoCustomMetricCards"
          :key="card.metric.recipeId"
          role="button"
          tabindex="0"
          class="lg:col-span-6 cursor-pointer rounded-2xl border border-white/[0.06] bg-[#182235]/90 p-4 flex flex-col justify-between gap-3 transition-all duration-200 hover:bg-[#1f2b42]"
          @click="openKpiModal('custom', { metric: card.metric })"
          @keydown.enter="openKpiModal('custom', { metric: card.metric })"
        >
          <!-- Cabecera de métrica personalizada -->
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold border border-white/[0.06] bg-[#111827]"
                  :class="card.metric.isPinnedGlobal ? 'text-lime-300' : 'text-cyan-300'"
                >
                  {{ card.metric.isPinnedGlobal ? 'Fijada Global' : 'Cruce Sprint' }}
                </span>
                <span class="rounded-md border border-white/[0.06] bg-[#111827] px-2 py-0.5 text-xs text-slate-300">
                  {{ card.metric.dimensionField }}{{ card.metric.secondaryDimensionField ? ` × ${card.metric.secondaryDimensionField}` : '' }}
                </span>
              </div>
              <h4 class="text-sm font-bold text-white mt-2 truncate" :title="card.metric.name">
                {{ card.metric.name }}
              </h4>
            </div>

            <div v-if="ENABLE_KPI_VISIBILITY_CONTROLS" class="flex items-center gap-1.5 shrink-0" @click.stop>
              <button
                type="button"
                class="cursor-pointer rounded-lg border border-white/[0.06] bg-[#111827] p-1.5 text-slate-300 hover:text-lime-300 transition"
                :title="card.metric.isPinnedGlobal ? 'Desfijar métrica global' : 'Fijar globalmente'"
                @click.stop="emit('toggle-pin-recipe', card.metric.recipeId)"
              >
                <PinOff v-if="card.metric.isPinnedGlobal" class="h-3.5 w-3.5 text-lime-300" />
                <Pin v-else class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-lg border border-white/[0.06] bg-[#111827] p-1.5 text-rose-300 hover:bg-rose-500/20 transition"
                title="Eliminar métrica"
                @click.stop="emit('remove-custom-recipe', card.metric.recipeId)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <!-- KPI Resumen + Selector propio Barras | Área | Torta -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-baseline gap-2">
              <span
                class="font-kpi text-3xl font-bold tracking-tight"
                :style="{ color: activeTheme.colors.primary }"
              >
                {{ fmtNum(card.metric.summaryValue) }}
              </span>
              <span class="text-xs font-medium text-slate-300">{{ card.metric.unitLabel }}</span>
            </div>

            <div class="flex items-center gap-2" @click.stop>
              <button
                v-if="card.highlightedLabel"
                type="button"
                class="cursor-pointer text-xs font-semibold text-cyan-300 hover:underline shrink-0"
                @click.stop="customBentoLegendHighlights[card.metric.recipeId] = null"
              >
                Ver todos
              </button>
              <div
                class="inline-flex items-center gap-1 rounded-xl border border-white/[0.06] bg-[#111827] p-0.5"
              >
                <button
                  v-for="mod in CUSTOM_CHART_MODALITIES"
                  :key="`bento-${card.metric.recipeId}-${mod.key}`"
                  type="button"
                  class="cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold transition"
                  :class="
                    card.mode === mod.key
                      ? 'bg-cyan-400 text-slate-950 font-bold'
                      : 'text-slate-300 hover:text-white'
                  "
                  @click.stop="setCustomBentoMode(card.metric.recipeId, mod.key)"
                >
                  {{ mod.label }}
                </button>
              </div>
            </div>
          </div>

          <!-- Gráfica interactiva Apache ECharts -->
          <div
            class="rounded-xl border border-white/[0.05] bg-[#111827] p-2.5"
            @click.stop
          >
            <EpicEChart
              v-if="card.chartModel.hasData"
              :height="245"
              class="bento-chart-canvas"
              :option="card.chartModel.option"
              @select="handleCustomChartSelect(card.metric.recipeId, card.chartModel.legendItems, $event)"
            />
            <div
              v-else
              class="h-[140px] flex items-center justify-center text-xs text-slate-400"
            >
              Sin datos graficables para esta receta en el corte actual.
            </div>
          </div>

          <!-- Pie con acceso a Auditoría ClickUp -->
          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
            <span class="text-xs text-slate-300 truncate">
              {{ card.metric.dimensionField }}
            </span>

            <span class="text-xs font-semibold font-kpi text-cyan-300 shrink-0">
              {{ card.metric.matchedCount }} tareas ClickUp ↗
            </span>
          </div>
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
                    class="text-[11px] font-bold truncate"
                    :class="sub.isAmberWarning ? 'text-amber-300' : 'text-slate-400'"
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
                    title="Pasa el mouse o haz clic en ⓘ para fijar explicación"
                    @mouseenter.stop="onTipMouseEnter(`sub_${sub.label}`)"
                    @mouseleave.stop="onTipMouseLeave(`sub_${sub.label}`)"
                    @click.stop="toggleTipPin(`sub_${sub.label}`)"
                  >
                    <Info class="h-3 w-3" />
                  </button>
                </div>
                <div
                  class="font-mono text-base sm:text-lg font-black mt-0.5 truncate tabular-nums"
                  :class="sub.isAmberWarning ? 'text-amber-200' : 'text-white'"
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

                    <td class="px-2 py-2.5 min-w-0" :title="task.allAssigneesLabel">
                      <div class="inline-flex items-center gap-1 max-w-full">
                        <span
                          class="truncate"
                          :class="
                            task.isUnassigned
                              ? 'text-amber-300 font-bold'
                              : 'text-slate-200 font-sans font-medium'
                          "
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

                    <td class="px-2 py-2.5 text-center text-[10.5px] truncate">
                      <div
                        class="truncate"
                        :class="task.priority.isCritical ? 'text-[#FF4D6D] font-bold' : 'text-slate-300'"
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
                        <span v-else :class="NC_BADGE_CLASS" data-tip="No cargado por el DEV">N/C</span>
                      </div>
                    </td>

                    <td class="px-2 py-2.5 text-center text-[10.5px] min-w-0">
                      <template v-if="auditModal.kpiKey === 'kpi03'">
                        <div class="font-bold text-amber-300 truncate">
                          <template v-if="task.waitDays !== null">{{ fmtNum(task.waitDays) }}d</template>
                          <span v-else :class="NC_BADGE_CLASS" data-tip="No cargado por el DEV">N/C</span>
                        </div>
                        <div
                          class="mt-0.5 text-[9.5px] truncate"
                          :class="
                            kpi03View.isMrDataMissing
                              ? 'text-slate-400'
                              : 'text-slate-300'
                          "
                        >
                          <template v-if="kpi03View.isMrDataMissing">MR sin datos</template>
                          <template v-else-if="task.hasMrApprover">{{ task.mrApproverPrimary }}</template>
                          <span v-else :class="NC_BADGE_CLASS" data-tip="No cargado por el DEV">N/C</span>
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
                :title="`Filtrar tareas de ${dev.name}`"
                @click="toggleMonthlyModalDevFilter(dev)"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="dev.isUnassigned ? 'bg-amber-400' : 'bg-[#A3E635]'" />
                <span class="font-sans font-semibold text-white">{{ dev.name }}</span>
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
                  <span>Dev: {{ monthlyAuditDevFilter.name }}</span>
                  <X class="h-3.5 w-3.5" />
                </button>
              </div>
              <span class="text-xs font-mono text-slate-400">
                Mostrando <strong class="text-white">{{ filteredMonthlyModalTasks.length }}</strong> de <strong class="text-white">{{ activeMonthlyModalSummary.uniqueTasksCount || activeMonthlyModalSummary.tasks?.length || 0 }}</strong> tareas únicas
              </span>
            </div>
          </div>

          <div class="flex-1 overflow-y-auto p-4 sm:p-5">
            <div class="overflow-x-auto rounded-xl border border-[#1e293b] bg-[#111827]/70">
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
                    <td class="px-3 py-2.5 font-sans text-slate-200 truncate max-w-[180px]" :title="t.assigneesLabel">
                      {{ t.assigneesLabel }}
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
    <!-- MASCOTA 100% INERTE + BOTÓN ↑ AUTO-VISIBLE AL BAJAR (`scrollY > 400`) -->
    <!-- ==================================================================== -->
    <div
      class="fixed bottom-[20px] right-[16px] z-50 w-[104px] h-[104px] pointer-events-none select-none"
    >
      <!-- Botón circular ↑ (auto-visible al bajar, sube de golpe arriba) -->
      <button
        type="button"
        aria-label="Ir arriba"
        :tabindex="isScrollTopVisible ? 0 : -1"
        :aria-hidden="isScrollTopVisible ? 'false' : 'true'"
        class="epic-fab-option-idle group absolute bottom-[110px] right-[32px] w-[40px] h-[40px] rounded-full flex items-center justify-center cursor-pointer transition-all duration-200 focus:outline-none"
        :class="
          isScrollTopVisible
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-2 pointer-events-none'
        "
        @click.stop="scrollToTop"
      >
        <span
          class="pointer-events-none absolute right-[52px] top-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg bg-[#0B0F19]/95 border border-white/20 px-3 py-1.5 text-[13px] font-semibold text-white shadow-xl opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150"
        >
          Ir arriba ↑
        </span>

        <svg
          viewBox="0 0 24 24"
          class="w-[18px] h-[18px]"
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

      <!-- Mascota decorativa 100% inerte (sin clic ni hover) -->
      <div
        class="epic-mascot-static w-[104px] h-[104px] flex items-center justify-center pointer-events-none select-none"
        aria-hidden="true"
      >
        <img
          :src="epicMascotFabUrl"
          alt=""
          class="w-full h-full object-contain pointer-events-none select-none"
          draggable="false"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
select option {
  background-color: #0B0F17 !important;
  color: #ffffff !important;
}

.bento-neon-card:hover {
  border-color: color-mix(in srgb, var(--bento-primary, #22d3ee) 55%, transparent);
  box-shadow: 0 0 26px color-mix(in srgb, var(--bento-glow, #22d3ee) 18%, transparent);
}

.epic-mascot-static {
  filter:
    drop-shadow(0 0 5px rgba(163, 230, 53, 0.85))
    drop-shadow(0 0 14px rgba(0, 212, 255, 0.45))
    drop-shadow(0 6px 12px rgba(0, 0, 0, 0.65));
}

.epic-fab-option-active {
  background: linear-gradient(135deg, #00D4FF 0%, #06B6D4 100%);
  color: #0B0F19;
  border: 2.5px solid rgba(163, 230, 53, 0.95);
  box-shadow:
    0 0 0 3px rgba(163, 230, 53, 0.28),
    0 0 18px 4px rgba(163, 230, 53, 0.65),
    0 0 34px 8px rgba(0, 212, 255, 0.38);
}

.epic-fab-option-idle {
  background-color: #111827;
  color: #BAE6FD;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55);
}

.epic-fab-option-idle:hover {
  color: #ffffff;
  border-color: rgba(0, 212, 255, 0.65);
  background-color: #182235;
}

/* Canvas ECharts: sin recortar callouts externos ni ejes X */
.bento-chart-canvas {
  width: 100%;
  overflow: visible !important;
}

.bento-chart-canvas :deep(div),
.bento-chart-canvas :deep(svg),
.bento-chart-canvas :deep(canvas) {
  overflow: visible !important;
}

/* Cabeceras de KPIs con botoneras 100% visibles en una sola línea */
.bento-kpi-header {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 10px;
  width: 100%;
  box-sizing: border-box;
}

.bento-unit-group {
  flex-shrink: 0;
  max-width: 100%;
  padding: 3px;
  display: inline-flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 2px;
  box-sizing: border-box;
}

.bento-unit-btn {
  padding: 4px 10px;
  font-size: 12px;
  line-height: 1.25;
  white-space: nowrap;
}

/* Split vertical limpio dentro de KPI 06 en grilla 2x2 sin comprimir etiquetas de dona ni filas [Ranking | Embudo] */
.workstate-bento-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.9rem;
}

.workstate-status-row {
  display: grid;
  grid-template-columns: minmax(118px, 1.1fr) minmax(75px, 1.35fr) auto 18px;
  gap: 10px;
  align-items: center;
  padding: 6px 10px;
  border-radius: 8px;
  cursor: pointer;
  font-size: 12.5px;
  transition: all 160ms ease;
}

.workstate-row-hovered {
  border-color: rgba(34, 211, 238, 0.45) !important;
  background-color: rgba(34, 211, 238, 0.08) !important;
  box-shadow: 0 0 14px rgba(34, 211, 238, 0.12);
}

/* Drag & Drop físico: desplazamiento suave FLIP + hueco punteado cian */
.epic-dnd-move {
  transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.epic-dnd-placeholder {
  border: 1.5px dashed rgba(34, 211, 238, 0.55) !important;
  background: rgba(15, 23, 42, 0.45) !important;
  box-shadow: inset 0 0 24px rgba(34, 211, 238, 0.1) !important;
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
  background: var(--bento-primary, #22d3ee);
}
</style>
