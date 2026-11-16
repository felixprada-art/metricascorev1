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
  onMounted,
  onBeforeUnmount,
  defineAsyncComponent
} from 'vue'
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
import { runAllSprintKpis } from '../../../application/metrics/MetricsEngineOrchestrator.js'
import { buildEChartOption } from '../../charts/echartsKit.js'
import {
  CHART_THEMES,
  CHART_THEME_LIST,
  CHART_THEME_STORAGE_KEY,
  DEFAULT_THEME_KEY
} from '../../charts/chartThemes.js'
import {
  extractAvailableMonthsFromRows,
  filterRowsByTimeWindow,
  AGILE_TASK_TYPE_OPTIONS
} from '../../../application/metrics/bentoSprintAnalytics.js'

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
  'remove-custom-recipe'
])

// ============================================================================
// 1. TEMAS VISUALES REACTIVOS EN VIVO (CERO TONOS MORADOS)
// ============================================================================
const THEME_STORAGE_KEY = CHART_THEME_STORAGE_KEY
const THEME_LIST = CHART_THEME_LIST

function readStoredTheme() {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return stored && CHART_THEMES[stored] ? stored : DEFAULT_THEME_KEY
  } catch {
    return DEFAULT_THEME_KEY
  }
}

const activeThemeKey = ref(readStoredTheme())
const activeTheme = computed(
  () => CHART_THEMES[activeThemeKey.value] || CHART_THEMES[DEFAULT_THEME_KEY]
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

/**
 * Convierte un color hexadecimal `#RRGGBB` a `rgba(r, g, b, alpha)` para aplicar
 * el sombreado tipo filtro (`100%` en la serie activa y `25%` en las demás).
 */
function hexToRgba(hex, alpha = 1) {
  const clean = String(hex || '#22D3EE').replace('#', '').trim()
  if (clean.length !== 6) return `rgba(34, 211, 238, ${alpha})`
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function applyFilterShadingColor(baseHex, isSelected, hasActiveSelection) {
  if (!hasActiveSelection || isSelected) return baseHex
  return hexToRgba(baseHex, 0.25)
}

function resolveStatusThemeColor(statusKey, fallbackHex = '#94A3B8') {
  const norm = String(statusKey || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, ' ')
  return activeTheme.value.colors.statuses?.[norm] || fallbackHex
}

function resolvePillThemeColor(pillKey, fallbackHex = '#22D3EE') {
  return activeTheme.value.colors.pills?.[pillKey] || fallbackHex
}

const isThemeMenuOpen = ref(false)
const themeMenuRef = ref(null)
const isGlobalChartMenuOpen = ref(false)
const globalChartMenuRef = ref(null)

function selectTheme(key) {
  if (!CHART_THEMES[key]) return
  activeThemeKey.value = key
  isThemeMenuOpen.value = false
  try {
    localStorage.setItem(THEME_STORAGE_KEY, key)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('epic-charts-theme-change', { detail: key }))
    }
  } catch {}
}

function handleExternalThemeSync(e) {
  const next = e?.detail || readStoredTheme()
  if (next && CHART_THEMES[next]) {
    activeThemeKey.value = next
  }
}

function handleDocumentClick(e) {
  if (isThemeMenuOpen.value && themeMenuRef.value && !themeMenuRef.value.contains(e.target)) {
    isThemeMenuOpen.value = false
  }
  if (
    isGlobalChartMenuOpen.value &&
    globalChartMenuRef.value &&
    !globalChartMenuRef.value.contains(e.target)
  ) {
    isGlobalChartMenuOpen.value = false
  }
}

function handleKeyDown(e) {
  if (e.key === 'Escape') {
    if (auditModal.isOpen) {
      closeAuditModal()
    } else if (isThemeMenuOpen.value) {
      isThemeMenuOpen.value = false
    } else if (isGlobalChartMenuOpen.value) {
      isGlobalChartMenuOpen.value = false
    }
  }
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('click', handleDocumentClick)
    document.addEventListener('keydown', handleKeyDown)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleExternalThemeSync)
    window.addEventListener('epic-charts-theme-change', handleExternalThemeSync)
    window.addEventListener('scroll', handleWindowScroll, { passive: true })
    handleWindowScroll()
  }
})

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', handleDocumentClick)
    document.removeEventListener('keydown', handleKeyDown)
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('storage', handleExternalThemeSync)
    window.removeEventListener('epic-charts-theme-change', handleExternalThemeSync)
    window.removeEventListener('scroll', handleWindowScroll)
  }
})

// ============================================================================
// 2. BARRA DE CONTROL EJECUTIVA, PESTAÑAS INTERNAS Y SOMBREADO FILTRO (100%/25%)
// ============================================================================
const FOCUS_TABS = Object.freeze([
  { key: 'all', label: 'Panel Completo' },
  { key: 'team', label: 'Equipo' },
  { key: 'complexity', label: 'Complejidad' },
  { key: 'health', label: 'Panorama' }
])

const activeFocusTab = ref('all')
const subNavBarRef = ref(null)
const isScrolledPast = ref(false)

function handleFocusTabChange(tabKey) {
  activeFocusTab.value = tabKey
}

function handleWindowScroll() {
  if (typeof window !== 'undefined') {
    isScrolledPast.value = window.scrollY > 350
  }
}

function scrollToTop() {
  if (typeof window !== 'undefined') {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

const CHART_SWITCH_OPTIONS = Object.freeze([
  { type: 'bar', label: 'Barras' },
  { type: 'area', label: 'Área' },
  { type: 'donut', label: 'Torta' }
])

const chartTypes = reactive({
  workState: 'area',
  bottleneck: 'bar',
  bugs: 'bar'
})

const GLOBAL_CHART_MODE_OPTIONS = Object.freeze([
  { type: 'area', label: 'Gráfico Línea / Área' },
  { type: 'bar', label: 'Gráfico Barras' },
  { type: 'donut', label: 'Gráfico Torta' }
])

const globalChartModeLabel = computed(() => {
  const found = GLOBAL_CHART_MODE_OPTIONS.find((opt) => opt.type === chartTypes.workState)
  return found ? found.label : 'Gráfico Línea'
})

function applyGlobalChartMode(mode) {
  chartTypes.workState = mode
  chartTypes.bottleneck = mode
  chartTypes.bugs = mode
  isGlobalChartMenuOpen.value = false
}

const unitModes = reactive({
  kpi02Card: 'pct', // 'pct' | 'count'
  kpi03Card: 'days', // 'days' | 'count' | 'pct'
  kpi04Card: 'pct', // 'pct' | 'count'
  workStateChart: 'pct', // 'pct' | 'count'
  kpi05Pills: 'count', // 'count' | 'pct'
  bottleneckChart: 'days', // 'days' | 'count' | 'pct'
  bugsChart: 'count', // 'count' | 'pct'
  devColumn: 'pct' // 'pct' | 'days' | 'count' | 'hours'
})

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
  () => chartTypes.bottleneck,
  () => {
    legendHighlights.bottleneck = null
  }
)
watch(
  () => chartTypes.bugs,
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
 * lo restablece). Resuelve la clave contra los ids reales de la leyenda activa.
 */
function handleChartSelect(chartKey, legendItems, selection) {
  const ids = (legendItems || []).map((item) => item.id)
  const key = [selection?.seriesKey, selection?.itemKey].find((k) => k && ids.includes(k))
  if (key) toggleLegendFilter(chartKey, key)
}

function handleCustomChartSelect(recipeId, legendItems, selection) {
  const labels = (legendItems || []).map((item) => item.label)
  const label = [selection?.seriesName, selection?.itemName].find((l) => l && labels.includes(l))
  if (label) toggleCustomBentoLegend(recipeId, label)
}

function clearLegendFilter(chartKey) {
  legendHighlights[chartKey] = null
}

// Toggles en vivo para encender/apagar estados de ClickUp en KPI 02 Estado del Trabajo
const hiddenWorkStatusKeys = ref([])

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
  legendHighlights.workState = null
}

// Filtro de ventana temporal exclusivo cuando el Squad es App Web
const selectedMonthCutoff = ref('ALL')
const dateFilterFrom = ref('')
const dateFilterTo = ref('')

const hasActiveDateFilter = computed(
  () =>
    selectedMonthCutoff.value !== 'ALL' ||
    Boolean(dateFilterFrom.value) ||
    Boolean(dateFilterTo.value)
)

function clearDateWindowFilter() {
  selectedMonthCutoff.value = 'ALL'
  dateFilterFrom.value = ''
  dateFilterTo.value = ''
}

const universeRows = computed(() =>
  Array.isArray(props.allRows) && props.allRows.length > 0 ? props.allRows : props.rows
)

const isWebSquadContext = computed(
  () =>
    isAppWebSquad(props.productId) ||
    isAppWebSquad(props.squadLabel) ||
    Boolean(props.coreKpis?.kpi04?.isHoursEnabled)
)

watch(
  () => [props.productId, props.sprintName, props.rows],
  () => {
    clearDateWindowFilter()
    hiddenWorkStatusKeys.value = []
    legendHighlights.workState = null
    legendHighlights.bottleneck = null
    legendHighlights.bugs = null
    if (unitModes.devColumn === 'hours' && !isWebSquadContext.value) {
      unitModes.devColumn = 'pct'
    }
  }
)

const availableMonthCutoffs = computed(() => {
  if (!isWebSquadContext.value) return []
  return extractAvailableMonthsFromRows(props.rows)
})

const effectiveFilteredRows = computed(() => {
  const baseRows = Array.isArray(props.rows) ? props.rows : []
  if (!isWebSquadContext.value || !hasActiveDateFilter.value) {
    return baseRows
  }
  return filterRowsByTimeWindow(baseRows, {
    monthKey: selectedMonthCutoff.value,
    dateFrom: dateFilterFrom.value,
    dateTo: dateFilterTo.value
  })
})

// ============================================================================
// 3. CONEXIÓN DIRECTA AL MOTOR LIMPIO (`coreKpisResult` — CERO CÁLCULO DUPLICADO)
// ============================================================================

/**
 * Fuente única de verdad de los 7 KPIs Core:
 * - Si no hay filtro temporal activo y `props.coreKpis` ya viene hidratado desde
 *   `useDynamicMetricsStore.coreKpisResult`, lo consume en `O(1)` sin recalcular nada.
 * - Solo invoca `runAllSprintKpis` del mismo orquestador limpio si el usuario aplica
 *   un recorte temporal manual en `App Web` o activa datos demo antes de cargar CSV.
 */
const activeCoreKpis = computed(() => {
  if (!hasActiveDateFilter.value && props.coreKpis?.kpi01) {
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
    map.set(pItem.taskId, {
      ...(map.get(pItem.taskId) || {}),
      buildDays: pItem.buildDays,
      parentUrl: pItem.parentUrl,
      parentName: pItem.parentName,
      timeLoggedMinutes: pItem.timeLoggedMinutes,
      timeLoggedFormatted: pItem.timeLoggedFormatted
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
    timeLoggedMinutes: item.timeLoggedMinutes ?? extra.timeLoggedMinutes ?? 0,
    timeLoggedFormatted:
      item.timeLoggedFormatted || extra.timeLoggedFormatted || '0h 0m',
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

const isHoursModeActive = computed(() =>
  Boolean(activeCoreKpis.value?.kpi04?.isHoursEnabled)
)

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
  const statuses = breakdown.map((st) => ({
    key: st.key,
    label: st.label,
    shortLabel: SHORT_STATUS_LABELS[st.key] || st.label,
    count: Number(st.count || 0),
    pct: Number(st.percentage || 0),
    isReadyToDeliver: Boolean(st.isReadyToDeliver),
    tasks: adaptTaskCollection(st.tasks)
  }))

  const allTasks = adaptTaskCollection(src.tasks)
  const readyTasks = adaptTaskCollection(src.readyToDeliverTasks)

  return {
    totalCount: Number(src.totalTasksCount || 0),
    readyCount: Number(src.readyToDeliverCount || 0),
    readyPct: Number(src.readyToDeliverPercent || 0),
    approvedCount: Number(src.approvedCount || 0),
    qaAndPrCount: Number(src.qaAndPrCount || 0),
    inConstructionCount: Number(src.inConstructionOrQueueCount || 0),
    statuses,
    allTasks,
    readyTasks,
    qaAndPrTasks: readyTasks.filter((t) => !t.isApproved)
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

  const rawStages = Array.isArray(src.stageBreakdown) ? src.stageBreakdown : []
  const stages = rawStages.map((st) => {
    const count = Number(st.count || 0)
    const avgDays = Number(st.averageWaitDays || 0)
    const stageTasksRaw = Array.isArray(st.tasks) ? st.tasks : []
    const withoutApproverCount = isMrDataMissing
      ? 0
      : stageTasksRaw.filter((t) => !t.hasApprover).length

    // Sub-distribución por complejidad dentro de la etapa cuando existe data real
    const byComplexity = {}
    for (const compLevel of ['Alta', 'Media', 'Baja', 'Sin estimar']) {
      const matching = stageTasksRaw.filter((t) => (t.complexity || 'Sin estimar') === compLevel)
      const measured = matching
        .map((t) => t.waitDays)
        .filter((d) => typeof d === 'number')
      byComplexity[compLevel] = {
        count: matching.length,
        avgDays:
          measured.length > 0
            ? Math.round((measured.reduce((a, b) => a + b, 0) / measured.length) * 10) / 10
            : 0,
        pctOfBottleneck:
          totalWaiting > 0 ? Math.round((matching.length / totalWaiting) * 1000) / 10 : 0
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
      return {
        complexity: c.level,
        totalCount: Number(c.count || 0),
        waitingCount: waitingInLevel,
        pctOfSprint: Number(c.percentage || 0),
        avgWaitDays: Number(c.averageWaitDays || 0),
        tasks: adaptTaskCollection(levelTasksRaw)
      }
    })

  const inReviewStage = stages.find((s) => s.key === 'en revision')
  const inReviewWithoutApproverCount = isMrDataMissing
    ? 0
    : Number(inReviewStage?.withoutApproverCount || 0)

  return {
    cutoffFormatted: formatShortCutoffDate(src.referenceCorteDateIso),
    totalTasksCount: totalSprint,
    totalWaitingCount: totalWaiting,
    waitingPctOfSprint,
    avgWaitDays: Number(src.averageWaitDays || 0),
    medianWaitDays: src.medianWaitDays,
    maxWaitDays: src.maxWaitDays,
    mrCoverageStatus,
    isMrDataMissing,
    mrCoveragePercent: src.mrCoveragePercent,
    deliverableMissingMrCount: Number(src.deliverableMissingMrCount || 0),
    inReviewWithoutApproverCount,
    complexityDataMissing,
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

  return {
    isHoursEnabled: Boolean(src.isHoursEnabled),
    stoppedCount: Number(src.stoppedTasksCount || 0),
    stoppedPct: Number(src.stoppedPercent || 0),
    blockedCount: Number(src.blockedCount || 0),
    pausedCount: Number(src.pausedCount || 0),
    rejectedCount: Number(src.rejectedCount || 0),
    blockedOrRejectedCount: Number(src.blockedOrRejectedCount || 0),
    criticalPriorityCount: Number(src.criticalTasksCount || 0),
    totalHoursFormatted: src.totalHoursFormatted || '0h 0m',
    avgHoursPerTaskFormatted: src.averageHoursFormatted || '0h 0m',
    readyHoursPct: Number(src.readyHoursPercent || 0),
    readyHoursFormatted: src.readyHoursFormatted || '0h 0m',
    stoppedTasks,
    blockedOrRejectedTasks: adaptTaskCollection([
      ...(src.blockedTasks || []),
      ...(src.rejectedTasks || [])
    ]),
    pausedTasks: adaptTaskCollection(src.pausedTasks),
    criticalTasks,
    combinedAlertTasks,
    tasksWithHours: adaptTaskCollection(src.hoursEntries)
  }
})

const kpi05View = computed(() => {
  const src = activeCoreKpis.value?.kpi05 || {}
  const categories = Array.isArray(src.categories) ? src.categories : []
  return {
    totalCount: Number(src.totalTasksCount || 0),
    containerEpicsCount: Number(src.containerEpicsWithSubtasksCount || 0),
    pills: categories.map((cat) => ({
      key: cat.key,
      label: cat.label,
      borderHex: cat.colorHex || '#22D3EE',
      count: Number(cat.count || 0),
      pct: Number(cat.percentage || 0),
      tasks: adaptTaskCollection(cat.tasks)
    }))
  }
})

const kpi06View = computed(() => {
  const src = activeCoreKpis.value?.kpi06 || {}
  const devs = Array.isArray(src.developers) ? src.developers : []
  return {
    isHoursEnabled: Boolean(src.isHoursEnabled),
    developers: devs.map((d) => ({
      key: d.key,
      name: d.developer || d.name,
      initials: d.initials || 'DV',
      totalTasks: Number(d.totalAssignedCount ?? d.totalTasks ?? 0),
      progressPct: Number(d.progressPercent || 0),
      approvedCount: Number(d.approvedCount || 0),
      inCourseCount: Number(d.inCourseCount || 0),
      avgBuildDays: d.averageBuildDays ?? null,
      formattedHours: d.formattedHours || '0h 0m',
      tasks: adaptTaskCollection(d.tasks)
    })),
    unassignedCount: Number(src.unassignedCount || 0),
    unassignedPct: Number(src.unassignedPercentOfSprint || 0),
    unassignedFormattedHours:
      src.unassignedBlock?.formattedHours || src.unassignedFormattedHours || '0h 0m',
    unassignedTasks: adaptTaskCollection(src.unassignedTasks)
  }
})

const kpi07View = computed(() => {
  const src = activeCoreKpis.value?.kpi07 || {}
  const totalBugs = Number(src.totalReportedBugs ?? src.totalBugs ?? 0)
  const devList = Array.isArray(src.byDeveloper) ? src.byDeveloper : []
  const repList = Array.isArray(src.byReporter) ? src.byReporter : []
  const modList = Array.isArray(src.byModule) ? src.byModule : []

  return {
    totalBugs,
    resolvedCount: Number(src.resolvedBugsCount || 0),
    resolvedPct: Number(src.resolvedPercent || 0),
    openCount: Number(src.openBugsCount || 0),
    openPct: Number(src.openPercent || 0),
    crossSupportCount: Number(src.crossSupportCount || 0),
    bugsWithParentCount: Number(src.bugsWithParentCount || 0),
    reporterDataAvailable: Boolean(src.reporterDataAvailable),
    byDeveloper: devList.map((d) => {
      const dTotal = Number(d.totalBugs || 0)
      const dRes = Number(d.resolvedCount || 0)
      const dOpen = Number(d.openCount || 0)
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
        tasks: adaptTaskCollection(d.tasks)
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
    bugsTasks: adaptTaskCollection(src.tasks),
    resolvedTasks: adaptTaskCollection(src.resolvedTasks),
    openTasks: adaptTaskCollection(src.openTasks),
    crossSupportTasks: adaptTaskCollection(src.crossSupportTasks)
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

const workStatePeakStatus = computed(() => {
  const list = (kpi02View.value.statuses || []).filter((st) => st.count > 0)
  if (list.length === 0) return null
  return list.reduce((best, cur) => (cur.count > best.count ? cur : best), list[0])
})

const KPI05_PILL_STYLES = Object.freeze({
  userStory: {
    displayLabel: 'Historia de Usuario',
    hint: 'Nuevas funcionalidades',
    icon: Bookmark,
    cardClass: 'border-cyan-500/50 bg-cyan-950/15 hover:border-cyan-400',
    valueTextClass: 'text-cyan-400',
    iconClass: 'text-cyan-400'
  },
  epicMilestone: {
    displayLabel: 'Épica Directa / Hito',
    hint: 'Objetivos macro evaluables',
    icon: Flag,
    cardClass: 'border-lime-500/50 bg-lime-950/15 hover:border-lime-400',
    valueTextClass: 'text-lime-400',
    iconClass: 'text-lime-400'
  },
  technicalTask: {
    displayLabel: 'Tarea Técnica',
    hint: 'Arquitectura y soporte',
    icon: Wrench,
    cardClass: 'border-sky-500/50 bg-sky-950/15 hover:border-sky-400',
    valueTextClass: 'text-sky-400',
    iconClass: 'text-sky-400'
  },
  bugError: {
    displayLabel: 'Bug / Error',
    hint: 'Corrección de incidencias',
    icon: Bug,
    cardClass: 'border-rose-500/50 bg-rose-950/15 hover:border-rose-400',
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
    borderClass: 'border-rose-500/45 bg-rose-950/15 hover:border-rose-400',
    barClass: 'bg-rose-500',
    dotClass: 'bg-rose-500',
    labelClass: 'text-rose-300'
  },
  Media: {
    borderClass: 'border-cyan-500/45 bg-cyan-950/15 hover:border-cyan-400',
    barClass: 'bg-cyan-400',
    dotClass: 'bg-cyan-400',
    labelClass: 'text-cyan-300'
  },
  Baja: {
    borderClass: 'border-lime-500/45 bg-lime-950/15 hover:border-lime-400',
    barClass: 'bg-lime-400',
    dotClass: 'bg-lime-400',
    labelClass: 'text-lime-300'
  },
  'Sin estimar': {
    borderClass: 'border-slate-700/80 bg-slate-900/60 hover:border-slate-500',
    barClass: 'bg-slate-500',
    dotClass: 'bg-slate-500',
    labelClass: 'text-slate-400'
  }
})

const kpi03ComplexityGridCards = computed(() => {
  const rawComp = Array.isArray(activeCoreKpis.value?.kpi03?.complexityBreakdown)
    ? activeCoreKpis.value.kpi03.complexityBreakdown
    : []
  const byLevel = new Map(rawComp.map((c) => [c.level, c]))
  const levels = ['Alta', 'Media', 'Baja', 'Sin estimar']

  const entries = levels.map((lvl) => {
    const src = byLevel.get(lvl) || {}
    const levelTasksRaw = Array.isArray(src.tasks) ? src.tasks : []
    const waitingCount = levelTasksRaw.filter((t) =>
      ['en revision', 'pr aprobado', 'listo para qa'].includes(t.statusKey)
    ).length
    return {
      complexity: lvl,
      totalCount: Number(src.count || 0),
      waitingCount,
      pctOfSprint: Number(src.percentage || 0),
      avgWaitDays: Number(src.averageWaitDays || 0),
      tasks: adaptTaskCollection(levelTasksRaw),
      style: COMPLEXITY_CARD_STYLES[lvl] || COMPLEXITY_CARD_STYLES['Sin estimar']
    }
  })

  const maxWait = Math.max(1, ...entries.map((e) => e.avgWaitDays || 0))
  const maxTotal = Math.max(1, ...entries.map((e) => e.totalCount || 0))
  const mode = unitModes.bottleneckChart

  return entries.map((e) => ({
    ...e,
    barPct:
      mode === 'days'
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
  'bg-indigo-950 text-indigo-400 border-indigo-700/60',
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
  const theme = activeTheme.value.colors
  const stagePalette = [theme.warning, theme.primary, theme.success]
  const maxDays = Math.max(1, ...stages.map((s) => Number(s.avgDays) || 0))
  const maxCount = Math.max(1, ...stages.map((s) => Number(s.count) || 0))
  const highlight = legendHighlights.bottleneck

  return stages.map((st, idx) => {
    const baseColor = stagePalette[idx % stagePalette.length]
    const legendKey = `stage:${st.key}`
    const isDimmed = Boolean(
      String(highlight || '').startsWith('stage:') && highlight !== legendKey
    )
    const barPct =
      mode === 'days'
        ? st.avgDays > 0
          ? Math.min(100, Math.max(8, Math.round((st.avgDays / maxDays) * 100)))
          : 0
        : mode === 'pct'
          ? Math.min(100, Math.max(st.count > 0 ? 8 : 0, Math.round(st.pctOfSprint)))
          : st.count > 0
            ? Math.min(100, Math.max(8, Math.round((st.count / maxCount) * 100)))
            : 0

    const primaryValue =
      mode === 'days'
        ? `${fmtNum(st.avgDays)}d`
        : mode === 'pct'
          ? `${fmtNum(st.pctOfSprint)}%`
          : `${st.count} ${st.count === 1 ? 'tarea' : 'tareas'}`

    const secondaryValue =
      mode === 'days'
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
  const theme = activeTheme.value.colors
  const compColorMap = {
    Alta: theme.danger,
    Media: theme.primary,
    Baja: theme.success,
    'Sin estimar': '#64748B'
  }
  const maxDays = Math.max(1, ...list.map((c) => Number(c.avgWaitDays) || 0))
  const maxCount = Math.max(1, ...list.map((c) => Number(c.totalCount) || 0))
  const highlight = legendHighlights.bottleneck

  return list.map((item) => {
    const baseColor = compColorMap[item.complexity] || theme.primary
    const legendKey = `comp:${item.complexity}`
    const isDimmed = Boolean(
      String(highlight || '').startsWith('comp:') && highlight !== legendKey
    )
    const barPct =
      mode === 'days'
        ? item.avgWaitDays > 0
          ? Math.min(100, Math.max(8, Math.round((item.avgWaitDays / maxDays) * 100)))
          : 0
        : mode === 'pct'
          ? Math.min(100, Math.max(item.totalCount > 0 ? 8 : 0, Math.round(item.pctOfSprint)))
          : item.totalCount > 0
            ? Math.min(100, Math.max(8, Math.round((item.totalCount / maxCount) * 100)))
            : 0

    const primaryValue =
      mode === 'days'
        ? `${fmtNum(item.avgWaitDays)}d`
        : mode === 'pct'
          ? `${fmtNum(item.pctOfSprint)}%`
          : `${item.totalCount}`

    const secondaryValue =
      mode === 'days'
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
 * Gráfica Principal (KPI 02): Estado del Trabajo con los 9 estados reales de ClickUp.
 * Instancia reactiva de Apache ECharts alimentada 100% por `coreKpisResult.kpi02`.
 * Barras | Área | Torta comparten datos y transicionan con `universalTransition`.
 * La dona NO incrusta porcentajes: el detalle vive en el tooltip flotante y en la
 * lista interactiva de estados reales.
 */
const workStateChartConfig = computed(() => {
  const theme = activeTheme.value.colors
  const type = chartTypes.workState
  const isPct = unitModes.workStateChart === 'pct'
  const visibleStatuses = (kpi02View.value.statuses || []).filter((st) =>
    isWorkStatusVisible(st.key)
  )
  const totalSprint = kpi02View.value.totalCount
  const visibleSum = visibleStatuses.reduce((acc, st) => acc + st.count, 0)
  const activeHighlight = legendHighlights.workState
  const hasHighlight = Boolean(activeHighlight)

  const items = visibleStatuses.map((st) => ({
    key: st.key,
    name: st.shortLabel,
    fullName: st.label,
    color: resolveStatusThemeColor(st.key),
    dimmed: hasHighlight && activeHighlight !== st.key,
    focused: hasHighlight && activeHighlight === st.key,
    detail: [
      `${st.count} ${st.count === 1 ? 'tarea' : 'tareas'} · ${fmtNum(st.pct)}% del Sprint`,
      `${visibleSum} visibles de ${totalSprint} tareas`
    ]
  }))

  const values = visibleStatuses.map((st) => (isPct ? st.pct : st.count))
  const maxVal = Math.max(0, ...values)
  // Eje Y con escalones "limpios" (0 · 20 · 40 · 60 · 80 en lugar de 0 · 19 · 39 · 58 · 77)
  const yStep = isPct ? 20 : maxVal > 40 ? 20 : maxVal > 20 ? 10 : maxVal > 8 ? 5 : 2
  const yMax = Math.max(yStep * 2, Math.ceil((maxVal * 1.18) / yStep) * yStep)

  const areaStrokeHex = theme.primary

  return {
    hasData: totalSprint > 0 && visibleStatuses.length > 0,
    option: buildEChartOption({
      mode: type,
      items,
      series: [
        {
          key: 'estado',
          name: isPct ? '% del Sprint' : 'Tareas',
          color: type === 'area' ? areaStrokeHex : theme.primary,
          values
        }
      ],
      distributed: true,
      donutValues: visibleStatuses.map((st) => st.count),
      donutCenter: {
        value: isPct ? `${fmtNum(kpi02View.value.readyPct)}%` : `${visibleSum}/${totalSprint}`,
        label: isPct ? 'Listo para entregar' : 'Activas visibles'
      },
      yMax,
      formatValue: (v, ctx) => {
        if (ctx?.label) return `${Math.round(Number(v) || 0)}`
        if (ctx?.percent !== undefined) return `${Math.round(Number(v) || 0)} tareas`
        return isPct ? `${fmtNum(v)}%` : `${Math.round(Number(v) || 0)}`
      },
      formatAxis: (v) => (isPct ? `${Math.round(v)}%` : `${Math.round(v)}`)
    })
  }
})

/**
 * Leyenda interactiva inferior de KPI 03 (Espera y Dificultad) con candado cuando
 * `complexityDataMissing === true` (evita exponer series mudas de `'Sin estimar'`).
 * Con complejidad real, Barras/Área grafican una serie por nivel; la Torta, los tramos.
 */
const bottleneckLegendItems = computed(() => {
  const theme = activeTheme.value.colors
  const stageColors = [theme.warning, theme.primary, theme.success]
  const stageItems = (kpi03View.value.stages || []).map((st, idx) => ({
    id: `stage:${st.key}`,
    label: st.label,
    color: stageColors[idx % stageColors.length]
  }))

  if (kpi03View.value.complexityDataMissing || chartTypes.bottleneck === 'donut') {
    return stageItems
  }

  const compColorMap = {
    Alta: theme.danger,
    Media: theme.primary,
    Baja: theme.success,
    'Sin estimar': '#64748B'
  }
  return (kpi03View.value.complexities || []).map((c) => ({
    id: `comp:${c.complexity}`,
    label: c.complexity,
    color: compColorMap[c.complexity] || theme.primary
  }))
})

/**
 * Gráfica Inferior Izquierda (KPI 03): Espera y Dificultad (ECharts).
 * Candados de datos:
 *  - `complexityDataMissing === true` => jamás se dibuja serie/dona de dificultad vacía:
 *    solo los 3 tramos reales de espera post-desarrollo.
 *  - `mrCoverageStatus === 'SIN_DATOS_CSV'` => no existe serie de MR (solo badge en cabecera).
 */
const bottleneckChartConfig = computed(() => {
  const theme = activeTheme.value.colors
  const type = chartTypes.bottleneck
  const mode = unitModes.bottleneckChart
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

  const fmtMode = (v) =>
    mode === 'days' ? `${fmtNum(v)}d` : mode === 'pct' ? `${fmtNum(v)}%` : `${Math.round(Number(v) || 0)}`

  const stageItems = stages.map((s, idx) => ({
    key: `stage:${s.key}`,
    name: s.shortLabel,
    fullName: s.label,
    color: stagePalette[idx % stagePalette.length],
    dimmed: stageHighlight && activeHighlight !== `stage:${s.key}`,
    detail: [
      `${s.count} ${s.count === 1 ? 'tarea' : 'tareas'} (${fmtNum(s.pctOfSprint)}% del Sprint)`,
      `Espera promedio: ${fmtNum(s.avgDays)}d`,
      ...(!kpi03View.value.isMrDataMissing && s.withoutApproverCount > 0
        ? [`${s.withoutApproverCount} sin aprobador MR`]
        : [])
    ]
  }))

  const stageValue = (s) => (mode === 'days' ? s.avgDays : mode === 'pct' ? s.pctOfSprint : s.count)

  if (type === 'donut') {
    const stageSlices = stages
      .map((s, idx) => ({ s, item: stageItems[idx], val: stageValue(s) }))
      .filter((x) => x.val > 0 || x.s.count > 0)

    let items = stageSlices.map((x) => x.item)
    let donutValues = stageSlices.map((x) => (x.val > 0 ? x.val : x.s.count))
    let center = {
      value: `${fmtNum(kpi03View.value.avgWaitDays)}d`,
      label: 'Espera media'
    }

    if (stageSlices.length === 0 && !complexityMissing) {
      const comps = (kpi03View.value.complexities || []).filter((c) => c.totalCount > 0)
      items = comps.map((c) => ({
        key: `comp:${c.complexity}`,
        name: c.complexity,
        fullName: `Complejidad ${c.complexity}`,
        color: compColorMap[c.complexity] || theme.primary,
        dimmed: compHighlight && activeHighlight !== `comp:${c.complexity}`,
        detail: [
          `${c.totalCount} tareas (${fmtNum(c.pctOfSprint)}% del Sprint)`,
          `Espera promedio: ${fmtNum(c.avgWaitDays)}d`
        ]
      }))
      donutValues = comps.map((c) => (mode === 'pct' ? c.pctOfSprint : c.totalCount))
      center = { value: `${totalDeliverableTasks.value}`, label: 'Estimadas' }
    }

    return {
      hasData: donutValues.some((v) => v > 0),
      option: buildEChartOption({
        mode: 'donut',
        items,
        series: [{ key: 'tramos', name: 'Tramos', color: theme.primary, values: donutValues }],
        donutValues,
        donutCenter: center,
        // En modo Días el % del anillo no representa tareas: solo se pinta el valor
        donutShowPercent: mode !== 'days',
        formatValue: (v, ctx) => {
          if (ctx?.item) return fmtMode(v)
          return fmtMode(v)
        }
      })
    }
  }

  // Barras | Área
  if (complexityMissing) {
    const values = stages.map(stageValue)
    const maxVal = Math.max(0, ...values)
    return {
      hasData: totalDeliverableTasks.value > 0,
      option: buildEChartOption({
        mode: type,
        items: stageItems,
        series: [
          {
            key: 'espera',
            name:
              mode === 'days' ? 'Días de espera' : mode === 'pct' ? '% del Sprint' : 'Tareas en espera',
            color: theme.primary,
            values
          }
        ],
        distributed: true,
        yMax: maxVal > 0 ? maxVal + Math.max(1, Math.ceil(maxVal * 0.32)) : 5,
        formatValue: fmtMode,
        formatAxis: fmtMode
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
      if (mode === 'days') return cell.avgDays
      if (mode === 'pct') return cell.pctOfBottleneck
      return cell.count
    })
  }))
  // Filtro dinámico: el eje Y se reescala a la(s) serie(s) activa(s)
  const maxVal = Math.max(
    0,
    ...(series.some((s) => !s.dimmed) ? series.filter((s) => !s.dimmed) : series).flatMap(
      (s) => s.values
    )
  )

  return {
    hasData: totalDeliverableTasks.value > 0,
    option: buildEChartOption({
      mode: type,
      items: stageItems.map((it) => ({ ...it, dimmed: false })),
      series,
      yMax: maxVal > 0 ? maxVal + Math.max(1, Math.ceil(maxVal * 0.32)) : 5,
      formatValue: fmtMode,
      formatAxis: fmtMode
    })
  }
})

/**
 * Leyenda interactiva inferior de KPI 07 (Errores y Quién los Resuelve).
 */
const bugsLegendItems = computed(() => {
  const theme = activeTheme.value.colors
  const devEntries = kpi07View.value.byDeveloper.slice(0, 8)
  if (kpi07View.value.totalBugs === 0 || devEntries.length === 0) return []

  if (chartTypes.bugs === 'donut') {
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
 * Barras apiladas / Área: contraste claro Resueltos (verde) vs Abiertos (rojo) por
 * desarrollador. Torta: anillo limpio proporcional por desarrollador con el bloque
 * `Sin responsable` diferenciado en ámbar.
 */
const bugsChartConfig = computed(() => {
  const theme = activeTheme.value.colors
  const type = chartTypes.bugs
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

  const items = devEntries.map((d, idx) => ({
    key: `dev:${d.name}`,
    name: shortDevName(d.name),
    fullName: d.name,
    color: d.isUnassigned ? theme.warning : palette[idx % palette.length],
    dimmed: devHighlight && activeHighlight !== `dev:${d.name}`,
    detail: [
      `${d.total} bugs · ${d.resolved} resueltos · ${d.open} abiertos`,
      `${fmtNum(d.pctOfBugs)}% del total de errores`,
      ...(d.crossSupportCount > 0 ? [`Apoyo cruzado: ${d.crossSupportCount}`] : []),
      ...(d.isUnassigned ? ['Bloque separado: Sin responsable'] : [])
    ]
  }))

  if (type === 'donut') {
    const donutValues = devEntries.map((d) => (isPct ? d.pctOfBugs : d.total))
    return {
      hasData: true,
      option: buildEChartOption({
        mode: 'donut',
        items,
        series: [{ key: 'bugs', name: 'Bugs', color: theme.danger, values: donutValues }],
        donutValues,
        donutCenter: {
          value: isPct ? `${fmtNum(kpi07View.value.resolvedPct)}%` : `${totalBugs}`,
          label: isPct ? 'Resueltos' : 'Total Bugs'
        },
        formatValue: (v) => (isPct ? `${fmtNum(v)}%` : `${Math.round(Number(v) || 0)} bugs`)
      })
    }
  }

  const resolvedData = devEntries.map((d) => (isPct ? d.resolvedPctOfBugs : d.resolved))
  const openData = devEntries.map((d) => (isPct ? d.openPctOfBugs : d.open))
  const stackedTotals = devEntries.map((d) => (isPct ? d.pctOfBugs : d.total))
  const maxVal = Math.max(0, ...resolvedData, ...openData, ...stackedTotals)
  const yMax = isPct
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
    formatValue: (v) => (isPct ? `${Math.round(Number(v) || 0)}%` : `${Math.round(Number(v) || 0)}`),
    formatAxis: (v) => (isPct ? `${Math.round(v)}%` : `${Math.round(v)}`)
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
    option
  }
})

// ============================================================================
// 5. MODAL EJECUTIVO AUDITABLE CON ETIQUETAS OFICIALES KPI 01 A KPI 07
// ============================================================================
const auditModal = reactive({
  isOpen: false,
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
  resetAuditModalFilters()
  auditModal.webHoursPill = ''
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
    auditModal.kpiKey = 'kpi02'
    auditModal.kpiTag = statusItem
      ? 'KPI 05 · Estado del Trabajo en el Flujo'
      : 'KPI 02 · Listo para Entregar'
    auditModal.title = statusItem
      ? `Estado del Trabajo: ${statusItem.label}`
      : 'Listo para Entregar y Estado del Trabajo'
    auditModal.currentValueBadge = statusItem
      ? `${statusItem.count} tareas (${fmtNum(statusItem.pct)}%)`
      : `${fmtNum(kpi02View.value.readyPct)}% (${kpi02View.value.readyCount} de ${kpi02View.value.totalCount})`
    auditModal.accentHex = statusItem
      ? resolveStatusThemeColor(statusItem.key)
      : theme.success
    auditModal.explanation =
      'Desglosa el 100% del universo entregable en los 9 estados reales de ClickUp sin duplicar co-asignaciones, destacando las tareas en recta final (Aprobado, Listo para QA y PR Aprobado).'
    auditModal.subMetrics = [
      {
        label: 'Listas / Recta Final',
        value: `${kpi02View.value.readyCount} (${fmtNum(kpi02View.value.readyPct)}%)`,
        hint: 'Aprobado + Listo QA + PR Aprobado',
        tasks: kpi02View.value.readyTasks
      },
      {
        label: 'Aprobadas (100%)',
        value: `${kpi02View.value.approvedCount}`,
        hint: 'Entregadas al 100%',
        tasks: kpi02View.value.allTasks.filter((t) => t.isApproved)
      },
      {
        label: 'Listo QA / PR Aprobado',
        value: `${kpi02View.value.qaAndPrCount}`,
        hint: '90% y 70% de avance',
        tasks: kpi02View.value.qaAndPrTasks
      },
      {
        label: 'En Construcción / Cola',
        value: `${kpi02View.value.inConstructionCount}`,
        hint: 'En Revisión, Progreso, Por Hacer o Frenadas',
        tasks: kpi02View.value.allTasks.filter((t) => !t.isReadyToDeliver)
      }
    ]
    auditModal.baseTasks = kpi02View.value.allTasks
    // Regla Paso 16: selectedStatus y selectedType permanecen en 'ALL' y pre-filtramos
    // exactamente las filas del estado clicado (Mostrando X de Y + 'Ver todas (Y)').
    if (statusItem) {
      auditModal.activeSubFilterLabel = `Estado: ${statusItem.label}`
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
        hint: `${stPr?.count || 0} tareas esperando QA`,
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
    auditModal.kpiKey = 'kpi04'
    auditModal.baseTasks = kpi02View.value.allTasks
    auditModal.kpiTag = 'App Web · Horas Reales Invertidas (Time Logged)'
    auditModal.title = 'Horas Reales Invertidas y Consolidación Padre / Subtareas'
    auditModal.currentValueBadge = kpi04View.value.totalHoursFormatted
    auditModal.webHoursPill = `Horas invertidas: ${kpi04View.value.totalHoursFormatted || '0h 0m'}`
    auditModal.accentHex = theme.primary
    auditModal.explanation =
      'Consolida las horas reales registradas en Time Logged exclusivamente para App Web sin pérdida ni doble conteo entre Épicas padres y subtareas hijas.'
    auditModal.subMetrics = [
      {
        label: 'Con Horas Registradas',
        value: kpi04View.value.totalHoursFormatted,
        hint: `${kpi04View.value.tasksWithHours.length} ítems con horas activas`,
        tasks: kpi04View.value.tasksWithHours
      },
      {
        label: 'Promedio por Tarea',
        value: kpi04View.value.avgHoursPerTaskFormatted,
        hint: `Sobre ${totalDeliverableTasks.value} entregables`,
        tasks: kpi02View.value.allTasks
      },
      {
        label: 'Horas en Listas',
        value: `${fmtNum(kpi04View.value.readyHoursPct)}%`,
        hint: kpi04View.value.readyHoursFormatted,
        tasks: kpi02View.value.readyTasks
      },
      {
        label: 'Frenos / Urgencias',
        value: `${kpi04View.value.stoppedCount} det. · ${kpi04View.value.criticalPriorityCount} urg.`,
        hint: 'Bloqueadas, pausadas o críticas',
        tasks: kpi04View.value.combinedAlertTasks
      }
    ]
    if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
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
          label: 'En Recta Final',
          value: `${kpi06View.value.unassignedTasks.filter((t) => t.isReadyToDeliver).length}`,
          hint: 'Listas / QA / PR sin dueño',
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
      'Audita todos los ítems Bug / Error: abiertos vs resueltos, qué desarrollador los tomó, de qué tarea padre provienen (Parent ID) y cuándo existe apoyo cruzado entre desarrolladores.'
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
        hint: `${fmtNum(kpi07View.value.resolvedPct)}% solucionados`,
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
  } else {
    auditModal.activeSubFilterLabel = sub.label
    auditModal.filteredSubsetTasks = sub.tasks
    auditModal.selectedStatus = 'ALL'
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
  const pref = String(metric?.preferredChartType || 'bar').toLowerCase()
  if (pref === 'doughnut' || pref === 'donut' || pref === 'pie') return 'doughnut'
  if (pref === 'area' || pref === 'line') return 'area'
  return 'bar'
}

function setCustomBentoMode(recipeId, mode) {
  customBentoChartModes[recipeId] = mode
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
    dimmed: !isMultiSeries && hasHighlight && highlightedLabel !== lbl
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

  return {
    hasData: echartMode === 'donut' ? firstValues.some((v) => v > 0) : flatVals.length > 0,
    legendItems,
    option: buildEChartOption({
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
  <div class="bento-theme-scope space-y-4 transition-all duration-300 ease-out" :style="themeCssVars">

    <!-- ==================================================================== -->
    <!-- 1. BARRA DE SUB-NAVEGACIÓN Y UNIVERSO EVALUABLE (ESTILO STITCH)      -->
    <!-- ==================================================================== -->
    <div
      ref="subNavBarRef"
      class="bg-[#0b101c] border border-slate-800/80 rounded-xl p-3 sm:p-3.5 flex flex-col xl:flex-row xl:items-center justify-between gap-4 transition-all duration-300 ease-out"
    >
      <!-- Izquierda: Enfoque de lectura + Segmented Control + Corte App Web -->
      <div class="flex items-center gap-3 flex-wrap" @click.stop>
        <span class="text-xs font-semibold text-slate-400">
          Enfoque de lectura:
        </span>

        <div
          class="flex items-center bg-[#070b13] p-1 rounded-lg border border-slate-800 text-xs font-medium gap-1 flex-wrap"
          role="tablist"
          aria-label="Vistas del Dashboard Bento"
        >
          <button
            v-for="tab in FOCUS_TABS"
            :key="tab.key"
            type="button"
            role="tab"
            :aria-selected="activeFocusTab === tab.key"
            class="cursor-pointer rounded-md px-3 py-1.5 transition-all duration-200"
            :class="
              activeFocusTab === tab.key
                ? 'bg-cyan-400 text-slate-950 font-bold shadow-[0_0_12px_rgba(34,211,238,0.45)]'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            "
            @click.stop="handleFocusTabChange(tab.key)"
          >
            {{ tab.label }}
          </button>
        </div>

        <!-- Filtro exclusivo de Rango de Fechas / Corte Mensual (SOLO App Web) -->
        <div
          v-if="isWebSquadContext"
          class="flex items-center gap-2 flex-wrap rounded-xl border border-cyan-500/40 px-2.5 py-1 text-xs bg-slate-950/90 transition-all duration-300 ease-out"
          @click.stop
        >
          <span class="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-cyan-400">
            <Calendar class="h-3.5 w-3.5" />
            Corte Web:
          </span>

          <select
            v-model="selectedMonthCutoff"
            class="cursor-pointer rounded-lg border border-slate-800 bg-[#070b14] px-2 py-1 text-[11px] font-mono text-white focus:outline-none"
            aria-label="Corte mensual App Web"
          >
            <option value="ALL">Todos los meses</option>
            <option
              v-for="m in availableMonthCutoffs"
              :key="m.key"
              :value="m.key"
            >
              {{ m.label }} ({{ m.count }})
            </option>
          </select>

          <input
            v-model="dateFilterFrom"
            type="date"
            class="rounded-lg border border-slate-800 bg-[#070b14] px-2 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none"
            title="Fecha inicial"
          />
          <span class="text-slate-500 font-mono text-[10px]">→</span>
          <input
            v-model="dateFilterTo"
            type="date"
            class="rounded-lg border border-slate-800 bg-[#070b14] px-2 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none"
            title="Fecha final"
          />

          <button
            v-if="hasActiveDateFilter"
            type="button"
            class="cursor-pointer rounded-md border border-rose-500/40 bg-rose-950/40 px-2 py-0.5 text-[10px] font-mono font-bold text-rose-300 hover:bg-rose-950/70 transition"
            @click.stop="clearDateWindowFilter"
          >
            Limpiar
          </button>
        </div>
      </div>

      <!-- Derecha: Universo Evaluable + Selector Global de Gráfico + Selector de Tema -->
      <div class="flex items-center justify-between sm:justify-end gap-2.5 flex-wrap border-t xl:border-t-0 xl:border-l border-slate-800/80 pt-2.5 xl:pt-0 xl:pl-4" @click.stop>
        <span class="text-xs font-mono text-slate-400">
          Universo entregables:
          <strong class="text-white">{{ totalDeliverableTasks }}</strong>
          tareas evaluables (sin épicas contenedoras)
        </span>

        <!-- Selector global de modalidad de gráfico -->
        <div ref="globalChartMenuRef" class="relative">
          <button
            type="button"
            class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-[11px] font-mono text-slate-200 hover:border-cyan-500/50 transition"
            @click.stop="isGlobalChartMenuOpen = !isGlobalChartMenuOpen"
          >
            <span class="w-2 h-2 rounded-full bg-cyan-400" />
            <span>{{ globalChartModeLabel }}</span>
            <ChevronDown
              class="w-3 h-3 text-slate-400 transition-transform duration-200"
              :class="{ 'rotate-180': isGlobalChartMenuOpen }"
            />
          </button>

          <div
            v-if="isGlobalChartMenuOpen"
            class="absolute right-0 mt-1.5 z-50 w-48 rounded-xl border border-slate-700 bg-[#070b14]/95 p-1.5 shadow-2xl backdrop-blur-xl"
          >
            <button
              v-for="gOpt in GLOBAL_CHART_MODE_OPTIONS"
              :key="`gcm-${gOpt.type}`"
              type="button"
              class="cursor-pointer w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-mono transition"
              :class="
                chartTypes.workState === gOpt.type
                  ? 'bg-cyan-500/20 text-cyan-300 font-bold'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              "
              @click.stop="applyGlobalChartMode(gOpt.type)"
            >
              <span>{{ gOpt.label }}</span>
              <Check v-if="chartTypes.workState === gOpt.type" class="h-3.5 w-3.5 text-cyan-400" />
            </button>
          </div>
        </div>

        <!-- Selector Reactivo de Temas Visuales -->
        <div ref="themeMenuRef" class="relative">
          <button
            type="button"
            class="cursor-pointer inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-white hover:border-cyan-500/50 transition-all duration-200"
            @click.stop="isThemeMenuOpen = !isThemeMenuOpen"
          >
            <span class="flex items-center gap-1">
              <span
                v-for="(hex, idx) in activeTheme.swatches"
                :key="idx"
                class="h-2 w-2 rounded-full"
                :style="{ backgroundColor: hex, boxShadow: `0 0 6px ${hex}` }"
              />
            </span>
            <span>{{ activeTheme.name }}</span>
            <ChevronDown
              class="h-3 w-3 text-slate-400 transition-transform duration-200"
              :class="{ 'rotate-180': isThemeMenuOpen }"
            />
          </button>

          <div
            v-if="isThemeMenuOpen"
            class="absolute right-0 mt-1.5 z-50 w-52 rounded-xl border border-slate-700 bg-[#070b14]/95 p-1.5 shadow-2xl backdrop-blur-xl"
          >
            <button
              v-for="themeOpt in THEME_LIST"
              :key="themeOpt.key"
              type="button"
              class="cursor-pointer w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold transition-all duration-200"
              :class="
                activeThemeKey === themeOpt.key
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
              "
              @click.stop="selectTheme(themeOpt.key)"
            >
              <span class="flex items-center gap-2">
                <span class="flex items-center gap-1">
                  <span
                    v-for="(hex, sIdx) in themeOpt.swatches"
                    :key="sIdx"
                    class="h-2.5 w-2.5 rounded-full"
                    :style="{ backgroundColor: hex }"
                  />
                </span>
                <span>{{ themeOpt.name }}</span>
              </span>
              <Check
                v-if="activeThemeKey === themeOpt.key"
                class="h-3.5 w-3.5"
                :style="{ color: themeOpt.colors.primary }"
              />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================================================================== -->
    <!-- 2. SECCIÓN 1: RESUMEN EJECUTIVO DE ENTREGA Y SALUD DEL SPRINT        -->
    <!-- ==================================================================== -->
    <section aria-label="Resumen Ejecutivo de Entrega y Salud del Sprint" class="space-y-3.5">
      <!-- Nivel 1 — Encabezado de Sección con Propósito -->
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-2 px-0.5">
        <div>
          <h2 class="text-base sm:text-lg font-extrabold tracking-tight text-white">
            1. Resumen Ejecutivo de Entrega y Salud del Sprint
          </h2>
          <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
            ¿Cuánto hemos avanzado realmente según la escala oficial, qué está listo para producción y dónde están los frenos?
          </p>
        </div>
      </div>

      <!-- Fila de 4 KPIs Principales -->
      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        <!-- TARJETA 1: KPI 01 — AVANCE GENERAL PONDERADO (Acento Cian) -->
        <article
          role="button"
          tabindex="0"
          class="rounded-2xl border border-slate-800/90 bg-slate-950/80 hover:border-cyan-500/45 p-5 transition-all duration-200 relative overflow-hidden group cursor-pointer flex flex-col justify-between"
          @click="openKpiModal('kpi01')"
          @keydown.enter="openKpiModal('kpi01')"
        >
          <div class="absolute top-0 right-0 w-28 h-28 bg-cyan-500/5 rounded-full blur-2xl -mr-10 -mt-10 pointer-events-none" />

          <div>
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <span class="text-[11px] font-bold tracking-wider text-slate-300 uppercase inline-flex items-center gap-1.5">
                <TrendingUp class="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>AVANCE GENERAL PONDERADO</span>
              </span>
              <span class="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950/70 text-cyan-400 border border-cyan-800/60 font-semibold inline-flex items-center gap-0.5 shrink-0">
                KPI 01
                <ArrowUpRight class="h-3 w-3" />
              </span>
            </div>

            <!-- Nivel 2 — Explicación en 1 línea -->
            <p class="text-xs text-slate-400 leading-relaxed mb-3">
              Progreso acumulado según peso oficial de estados (En Progreso 25% → Aprobado 100%).
            </p>

            <div class="flex items-baseline gap-2 mb-3">
              <span class="text-3xl sm:text-4xl font-black tracking-tight text-white font-mono">
                {{ fmtNum(kpi01View.weightedPct) }}%
              </span>
              <span class="text-xs text-slate-400 font-medium">del Sprint</span>
            </div>

            <!-- Barra de progreso delgada en cian -->
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                class="h-full rounded-full bg-cyan-400 transition-all duration-300 ease-out shadow-[0_0_10px_rgba(34,211,238,0.6)]"
                :style="{ width: `${Math.min(100, Math.max(0, kpi01View.weightedPct))}%` }"
              />
            </div>
          </div>

          <!-- Nivel 3 — 2 Cajitas Inferiores Independientes con Borde -->
          <div class="grid grid-cols-2 gap-2.5 mt-4">
            <button
              type="button"
              class="cursor-pointer rounded-lg border border-slate-800 bg-slate-900/70 hover:border-cyan-500/40 px-2.5 py-2 text-left text-[11px] font-mono text-slate-300 transition"
              @click.stop="openKpiModal('kpi01', { subFilterLabel: 'Aprobadas (100%)' })"
            >
              <span class="block text-[10px] text-slate-400 truncate">Terminadas (100%)</span>
              <strong class="text-white text-xs">{{ fmtNum(kpi01CompletedPct) }}%</strong>
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-lg border border-slate-800 bg-slate-900/70 hover:border-cyan-500/40 px-2.5 py-2 text-left text-[11px] font-mono text-slate-300 transition"
              @click.stop="openKpiModal('kpi01', { subFilterLabel: 'Activas (> 0%)' })"
            >
              <span class="block text-[10px] text-slate-400 truncate">Activas en curso</span>
              <strong class="text-cyan-400 text-xs">{{ kpi01View.activeCount }}/{{ kpi01View.totalCount }}</strong>
            </button>
          </div>
        </article>

        <!-- TARJETA 2: KPI 02 — LISTO PARA ENTREGAR (Acento Verde Lima) -->
        <article
          role="button"
          tabindex="0"
          class="rounded-2xl border border-slate-800/90 bg-slate-950/80 hover:border-lime-500/45 p-5 transition-all duration-200 relative overflow-hidden group cursor-pointer flex flex-col justify-between"
          @click="openKpiModal('kpi02')"
          @keydown.enter="openKpiModal('kpi02')"
        >
          <div class="absolute top-0 right-0 w-28 h-28 bg-lime-500/5 rounded-full blur-2xl -mr-10 -mt-10 pointer-events-none" />

          <div>
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <span class="text-[11px] font-bold tracking-wider text-slate-300 uppercase inline-flex items-center gap-1.5">
                <CheckCircle2 class="w-3.5 h-3.5 text-lime-400 shrink-0" />
                <span>LISTO PARA ENTREGAR</span>
              </span>

              <div class="flex items-center gap-1.5 shrink-0" @click.stop>
                <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-lime-950/70 text-lime-400 border border-lime-700/60 font-semibold">
                  KPI 02
                </span>
                <div class="inline-flex items-center rounded-md border border-slate-800 bg-[#070b14] p-0.5 text-[10px] font-mono">
                  <button
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition"
                    :class="unitModes.kpi02Card === 'pct' ? 'bg-lime-400 text-slate-950' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.kpi02Card = 'pct'"
                  >
                    %
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition"
                    :class="unitModes.kpi02Card === 'count' ? 'bg-lime-400 text-slate-950' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.kpi02Card = 'count'"
                  >
                    Cant.
                  </button>
                </div>
              </div>
            </div>

            <!-- Nivel 2 — Explicación en 1 línea -->
            <p class="text-xs text-slate-400 leading-relaxed mb-3">
              Trabajo finalizado por desarrollo en estado Aprobado (100%) o Listo para QA (90%).
            </p>

            <div class="flex items-baseline gap-2 mb-3">
              <span class="text-3xl sm:text-4xl font-black tracking-tight text-lime-400 font-mono">
                {{
                  unitModes.kpi02Card === 'pct'
                    ? `${fmtNum(kpi02View.readyPct)}%`
                    : `${kpi02View.readyCount}/${kpi02View.totalCount}`
                }}
              </span>
              <span class="text-xs text-slate-400 font-medium">
                {{
                  unitModes.kpi02Card === 'pct'
                    ? `${kpi02View.readyCount} de ${kpi02View.totalCount} entregables`
                    : `${fmtNum(kpi02View.readyPct)}% en recta final`
                }}
              </span>
            </div>

            <!-- Barra en verde lima -->
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                class="h-full rounded-full bg-lime-400 transition-all duration-300 ease-out shadow-[0_0_10px_rgba(163,230,53,0.6)]"
                :style="{ width: `${Math.min(100, Math.max(0, kpi02View.readyPct))}%` }"
              />
            </div>
          </div>

          <!-- Nivel 3 — 2 Cajitas Inferiores Independientes con Borde -->
          <div class="grid grid-cols-2 gap-2.5 mt-4">
            <button
              type="button"
              class="cursor-pointer rounded-lg border border-lime-500/40 bg-lime-950/25 hover:border-lime-400 px-2.5 py-2 text-left text-[11px] font-mono text-lime-300 transition"
              @click.stop="openKpiModal('kpi02', { subFilterLabel: 'Aprobadas (100%)' })"
            >
              <span class="block text-[10px] text-lime-300/80 truncate">Aprobadas (100%)</span>
              <strong class="text-white text-xs">{{ kpi02View.approvedCount }}</strong>
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-lg border border-slate-800 bg-slate-900/70 hover:border-cyan-500/40 px-2.5 py-2 text-left text-[11px] font-mono text-slate-300 transition"
              @click.stop="openKpiModal('kpi02', { subFilterLabel: 'Listo QA / PR Aprobado' })"
            >
              <span class="block text-[10px] text-slate-400 truncate">En QA / PR Aprob.</span>
              <strong class="text-cyan-400 text-xs">{{ kpi02View.qaAndPrCount }}</strong>
            </button>
          </div>
        </article>

        <!-- TARJETA 3: KPI 03 — TIEMPOS DE ESPERA Y CICLO (Acento Ámbar) + CANDADO SIN_DATOS_CSV -->
        <article
          role="button"
          tabindex="0"
          class="rounded-2xl border border-slate-800/90 bg-slate-950/80 hover:border-amber-500/45 p-5 transition-all duration-200 relative overflow-hidden group cursor-pointer flex flex-col justify-between"
          @click="openKpiModal('kpi03')"
          @keydown.enter="openKpiModal('kpi03')"
        >
          <div class="absolute top-0 right-0 w-28 h-28 bg-amber-500/5 rounded-full blur-2xl -mr-10 -mt-10 pointer-events-none" />

          <div>
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <span class="text-[11px] font-bold tracking-wider text-slate-300 uppercase inline-flex items-center gap-1.5">
                <Clock class="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>TIEMPOS DE ESPERA Y CICLO</span>
              </span>

              <div class="flex items-center gap-1.5 shrink-0" @click.stop>
                <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-950/70 text-amber-400 border border-amber-800/60 font-semibold">
                  KPI 03
                </span>
                <div class="inline-flex items-center rounded-md border border-slate-800 bg-[#070b14] p-0.5 text-[10px] font-mono">
                  <button
                    v-for="uOpt in [{ k: 'days', l: 'Días' }, { k: 'count', l: 'Cant.' }, { k: 'pct', l: '%' }]"
                    :key="uOpt.k"
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition"
                    :class="unitModes.kpi03Card === uOpt.k ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.kpi03Card = uOpt.k"
                  >
                    {{ uOpt.l }}
                  </button>
                </div>
              </div>
            </div>

            <!-- Nivel 2 — Explicación en 1 línea -->
            <p class="text-xs text-slate-400 leading-relaxed mb-3">
              Demora promedio en colas de revisión post-desarrollo y días reales de construcción.
            </p>

            <div class="flex items-baseline gap-2 mb-3">
              <span class="text-3xl sm:text-4xl font-black tracking-tight text-white font-mono">
                <template v-if="unitModes.kpi03Card === 'days'">
                  {{ fmtNum(kpi03View.avgWaitDays) }}d
                </template>
                <template v-else-if="unitModes.kpi03Card === 'count'">
                  {{ kpi03View.totalWaitingCount }}
                </template>
                <template v-else>
                  {{ fmtNum(kpi03View.waitingPctOfSprint) }}%
                </template>
              </span>
              <span class="text-xs text-slate-400 font-medium">
                {{ unitModes.kpi03Card === 'days' ? 'espera media' : 'en cola revisión' }}
              </span>
            </div>

            <!-- Barra indicadora ámbar -->
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                class="h-full rounded-full bg-amber-400 transition-all duration-300 ease-out shadow-[0_0_10px_rgba(251,191,36,0.5)]"
                :style="{ width: `${Math.min(100, Math.max(kpi03View.totalWaitingCount > 0 ? 12 : 0, kpi03View.waitingPctOfSprint))}%` }"
              />
            </div>
          </div>

          <!-- Nivel 3 — 2 Cajitas Inferiores Independientes con Borde -->
          <div class="grid grid-cols-2 gap-2.5 mt-4">
            <button
              type="button"
              class="cursor-pointer rounded-lg border border-slate-800 bg-slate-900/70 hover:border-amber-500/40 px-2.5 py-2 text-left text-[11px] font-mono text-slate-300 transition"
              @click.stop="openKpiModal('kpi03', { subFilterLabel: 'En cola' })"
            >
              <span class="block text-[10px] text-slate-400 truncate">En cola revisión</span>
              <strong class="text-white text-xs">{{ kpi03View.totalWaitingCount }}</strong>
            </button>

            <!-- CANDADO NORMATIVO OBLIGATORIO SIN_DATOS_CSV -->
            <div
              v-if="kpi03View.isMrDataMissing"
              class="rounded-lg border border-amber-500/40 bg-amber-950/30 px-2.5 py-2 text-left text-[11px] font-mono text-amber-300"
              title="La columna Aprobador MR (users) viene vacía en este corte CSV"
            >
              <span class="block text-[10px] text-amber-300/80 truncate">Gobernanza MR</span>
              <strong class="text-amber-200 text-[11px]">SIN_DATOS_CSV</strong>
            </div>
            <button
              v-else
              type="button"
              class="cursor-pointer rounded-lg border px-2.5 py-2 text-left text-[11px] font-mono transition"
              :class="
                kpi03View.inReviewWithoutApproverCount > 0
                  ? 'border-amber-500/40 bg-amber-950/30 text-amber-300 hover:border-amber-400'
                  : 'border-emerald-500/35 bg-emerald-950/25 text-emerald-300 hover:border-emerald-400'
              "
              @click.stop="openKpiModal('kpi03', { subFilterLabel: 'Aprobador MR' })"
            >
              <span class="block text-[10px] opacity-80 truncate">Sin Aprobador MR</span>
              <strong class="text-white text-xs">
                {{
                  kpi03View.inReviewWithoutApproverCount > 0
                    ? kpi03View.inReviewWithoutApproverCount
                    : `0 (${fmtNum(kpi03View.mrCoveragePercent)}%)`
                }}
              </strong>
            </button>
          </div>
        </article>

        <!-- TARJETA 4: KPI 04 — FRENOS Y URGENCIAS (Acento Rosa/Rojo) -->
        <article
          role="button"
          tabindex="0"
          class="rounded-2xl border border-slate-800/90 bg-slate-950/80 hover:border-rose-500/45 p-5 transition-all duration-200 relative overflow-hidden group cursor-pointer flex flex-col justify-between"
          @click="openKpiModal('kpi04')"
          @keydown.enter="openKpiModal('kpi04')"
        >
          <div class="absolute top-0 right-0 w-28 h-28 bg-rose-500/5 rounded-full blur-2xl -mr-10 -mt-10 pointer-events-none" />

          <div>
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <span class="text-[11px] font-bold tracking-wider text-slate-300 uppercase inline-flex items-center gap-1.5">
                <AlertOctagon class="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span>FRENOS Y URGENCIAS</span>
              </span>

              <div class="flex items-center gap-1.5 shrink-0" @click.stop>
                <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-950/70 text-rose-400 border border-rose-800/60 font-semibold">
                  KPI 04
                </span>
                <div class="inline-flex items-center rounded-md border border-slate-800 bg-[#070b14] p-0.5 text-[10px] font-mono">
                  <button
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition"
                    :class="unitModes.kpi04Card === 'pct' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.kpi04Card = 'pct'"
                  >
                    %
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition"
                    :class="unitModes.kpi04Card === 'count' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.kpi04Card = 'count'"
                  >
                    Cant.
                  </button>
                </div>
              </div>
            </div>

            <!-- Nivel 2 — Explicación en 1 línea -->
            <p class="text-xs text-slate-400 leading-relaxed mb-3">
              Porcentaje del Sprint detenido por bloqueos externos, pausas o prioridades críticas.
            </p>

            <div class="flex items-baseline gap-2 mb-3">
              <span
                class="text-3xl sm:text-4xl font-black tracking-tight font-mono"
                :class="kpi04View.stoppedCount > 0 ? 'text-rose-400' : 'text-emerald-400'"
              >
                {{
                  unitModes.kpi04Card === 'pct'
                    ? `${fmtNum(kpi04View.stoppedPct)}%`
                    : `${kpi04View.stoppedCount}`
                }}
              </span>
              <span class="text-xs text-slate-400 font-medium">
                {{
                  unitModes.kpi04Card === 'pct'
                    ? 'tareas detenidas'
                    : `de ${totalDeliverableTasks} detenidas`
                }}
              </span>
            </div>

            <!-- Barra de frenos rosa -->
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                class="h-full rounded-full transition-all duration-300 ease-out"
                :class="kpi04View.stoppedCount > 0 ? 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.6)]' : 'bg-emerald-400'"
                :style="{ width: `${Math.min(100, Math.max(kpi04View.stoppedCount > 0 ? 8 : 0, kpi04View.stoppedPct))}%` }"
              />
            </div>
          </div>

          <!-- Nivel 3 — 2 Cajitas Inferiores Independientes con Borde -->
          <div class="grid grid-cols-2 gap-2.5 mt-4">
            <button
              type="button"
              class="cursor-pointer rounded-lg border border-rose-500/40 bg-rose-950/25 hover:border-rose-400 px-2.5 py-2 text-left text-[11px] font-mono text-rose-300 transition"
              @click.stop="openKpiModal('kpi04', { subFilterLabel: 'Total Detenidas' })"
            >
              <span class="block text-[10px] text-rose-300/80 truncate">Bloq. / Pausadas</span>
              <strong class="text-white text-xs">{{ kpi04View.stoppedCount }}</strong>
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-lg border border-amber-500/40 bg-amber-950/25 hover:border-amber-400 px-2.5 py-2 text-left text-[11px] font-mono text-amber-300 transition"
              @click.stop="openKpiModal('kpi04', { subFilterLabel: 'Prioridad Crítica' })"
            >
              <span class="block text-[10px] text-amber-300/80 truncate">Críticas / Urgentes</span>
              <strong class="text-white text-xs">{{ kpi04View.criticalPriorityCount }}</strong>
            </button>
          </div>
        </article>
      </div>

      <!-- BLOQUE CONDICIONAL EXCLUSIVO DE APP WEB: HORAS REALES INVERTIDAS (Time Logged) -->
      <article
        v-if="isHoursModeActive"
        role="button"
        tabindex="0"
        class="rounded-2xl border border-cyan-500/35 bg-slate-950/85 hover:border-cyan-400/70 p-5 transition-all duration-200 cursor-pointer flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-[0_0_20px_-6px_rgba(34,211,238,0.2)]"
        @click="openKpiModal('kpi04_hours')"
        @keydown.enter="openKpiModal('kpi04_hours')"
      >
        <div class="space-y-1.5 min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950/70 text-cyan-400 border border-cyan-700/60 font-bold">
              TIME LOGGED · EXCLUSIVO APP WEB
            </span>
            <h3 class="text-sm font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-1.5">
              <Clock class="h-4 w-4 text-cyan-400" />
              <span>Horas Reales Invertidas en el Sprint</span>
            </h3>
          </div>
          <p class="text-xs text-slate-400 leading-relaxed">
            Tiempo consolidado en ClickUp entre tareas, subtareas y épicas contenedoras de App Web sin doble conteo.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-3 shrink-0">
          <div class="rounded-xl border border-cyan-500/40 bg-cyan-950/25 px-4 py-2 text-right">
            <span class="block text-[10px] font-mono uppercase text-cyan-300/80">Total Registrado</span>
            <strong class="font-mono text-2xl font-black text-cyan-400">{{ kpi04View.totalHoursFormatted }}</strong>
          </div>
          <div class="rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2 text-left font-mono text-xs">
            <span class="block text-[10px] text-slate-400">Promedio / entregable</span>
            <strong class="text-white">{{ kpi04View.avgHoursPerTaskFormatted }}</strong>
          </div>
          <button
            type="button"
            class="cursor-pointer rounded-xl border border-lime-500/40 bg-lime-950/25 hover:border-lime-400 px-3.5 py-2 text-left font-mono text-xs text-lime-300 transition"
            @click.stop="openKpiModal('kpi04_hours', { subFilterLabel: 'Horas en Listas' })"
          >
            <span class="block text-[10px] text-lime-300/80">Horas en listas (QA/Aprob.)</span>
            <strong class="text-white">{{ fmtNum(kpi04View.readyHoursPct) }}% ({{ kpi04View.readyHoursFormatted }})</strong>
          </button>
        </div>
      </article>
    </section>

    <!-- ==================================================================== -->
    <!-- 3. SECCIÓN 2: FLUJO DE ESTADOS, BALANCE TAREAS VS. BUGS Y EQUIPO     -->
    <!-- ==================================================================== -->
    <section
      v-if="activeFocusTab !== 'complexity'"
      aria-label="Flujo de Estados, Balance Tareas vs Bugs y Carga por Persona"
      class="space-y-3.5 transition-all duration-300 ease-out"
    >
      <!-- Nivel 1 — Encabezado de Sección con Propósito -->
      <div class="px-0.5">
        <h2 class="text-base sm:text-lg font-extrabold tracking-tight text-white">
          2. Flujo de Estados en ClickUp, Balance Tareas vs. Bugs y Carga por Persona
        </h2>
        <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
          ¿En qué etapa se concentran las tareas, qué proporción del esfuerzo se va en construir valor frente a corregir bugs y cómo avanza cada desarrollador?
        </p>
      </div>

      <div class="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <!-- COLUMNA IZQUIERDA (8 cols en Panel Completo, 12 cols en Panorama) -->
        <div
          v-if="activeFocusTab !== 'team'"
          class="flex flex-col gap-6 h-full"
          :class="activeFocusTab === 'all' ? 'xl:col-span-8' : 'xl:col-span-12'"
        >
          <!-- TARJETA SUPERIOR: KPI 05 — Estado del Trabajo en el Flujo -->
          <section
            role="button"
            tabindex="0"
            class="flex-1 cursor-pointer bg-[#0d1322] border border-slate-800 hover:border-cyan-500/40 rounded-2xl p-5 flex flex-col justify-between transition-all duration-200"
            @click="openKpiModal('kpi02')"
            @keydown.enter="openKpiModal('kpi02')"
          >
            <div>
              <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <span class="text-xs font-mono px-2 py-0.5 rounded bg-cyan-950/70 text-cyan-400 border border-cyan-800/60 font-semibold">
                    KPI 05
                  </span>
                  <h3 class="text-base font-bold text-white flex items-center gap-2">
                    <span>Estado del Trabajo en el Flujo</span>
                    <span class="text-xs font-mono text-slate-400 font-normal bg-slate-900 border border-slate-800 px-2 py-0.5 rounded">
                      {{ kpi02View.totalCount }} tareas
                    </span>
                  </h3>
                </div>

                <div class="flex items-center gap-2 flex-wrap" @click.stop>
                  <div class="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[11px] font-mono">
                    <button
                      type="button"
                      class="cursor-pointer px-2.5 py-1 rounded font-medium transition"
                      :class="unitModes.workStateChart === 'pct' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'"
                      @click.stop="unitModes.workStateChart = 'pct'"
                    >
                      %
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer px-2.5 py-1 rounded font-medium transition"
                      :class="unitModes.workStateChart === 'count' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'"
                      @click.stop="unitModes.workStateChart = 'count'"
                    >
                      Cantidad
                    </button>
                  </div>

                  <div class="flex items-center bg-[#080d16] border border-slate-800 rounded-lg p-0.5 text-[11px] font-medium">
                    <button
                      v-for="opt in CHART_SWITCH_OPTIONS"
                      :key="`ws-${opt.type}`"
                      type="button"
                      class="cursor-pointer px-2.5 py-1 rounded transition"
                      :class="
                        chartTypes.workState === opt.type
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                          : 'text-slate-400 hover:text-white border border-transparent'
                      "
                      @click.stop="chartTypes.workState = opt.type"
                    >
                      {{ opt.label }}
                    </button>
                  </div>
                </div>
              </div>

              <!-- Nivel 2 — Subtítulo Explicativo -->
              <p class="text-xs text-slate-400 leading-relaxed mt-2.5 mb-4">
                Distribución de los entregables en los estados oficiales de ClickUp. Haz clic en cualquier estado, leyenda o punto del gráfico para filtrar y auditar las tareas.
              </p>

              <!-- Layout Interno en 2 Columnas -->
              <div class="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
                <!-- Izquierda: Curva suave cian + Leyenda inferior con indicadores de colores -->
                <div
                  class="md:col-span-7 bg-[#070b14] border border-slate-800/80 rounded-xl p-4 flex flex-col justify-between min-h-[280px]"
                  @click.stop
                >
                  <div class="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400 mb-2">
                    <span>Dist. Volumen por Estado</span>
                    <span v-if="workStatePeakStatus" class="text-cyan-400 font-semibold truncate">
                      Pico: {{ workStatePeakStatus.label }} ({{ fmtNum(workStatePeakStatus.pct) }}%)
                    </span>
                  </div>

                  <div class="flex-1 flex items-center justify-center min-h-[195px]">
                    <EpicEChart
                      v-if="workStateChartConfig.hasData"
                      :height="220"
                      class="bento-chart-canvas"
                      :option="workStateChartConfig.option"
                      @select="handleChartSelect('workState', workStateLegendItems, $event)"
                    />
                    <div
                      v-else
                      class="w-full rounded-xl border border-dashed border-slate-800 bg-slate-950/60 py-12 text-center text-xs font-mono text-slate-400"
                    >
                      Carga un CSV de ClickUp para visualizar los estados reales del Sprint
                    </div>
                  </div>

                  <!-- Pills inferiores por estado con toggle visual -->
                  <div
                    v-if="workStateLegendItems.length > 0"
                    class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800/80 text-[10px] font-mono"
                  >
                    <div class="flex flex-wrap items-center gap-1.5">
                      <button
                        v-for="item in workStateLegendItems"
                        :key="`wsl-${item.id}`"
                        type="button"
                        class="cursor-pointer inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 transition-all duration-200"
                        :class="
                          !legendHighlights.workState || legendHighlights.workState === item.id
                            ? 'border-slate-700 bg-slate-900/90 text-slate-200 opacity-100'
                            : 'border-slate-800/60 bg-transparent text-slate-500 opacity-30'
                        "
                        :title="`Filtrar visualmente ${item.fullLabel}`"
                        @click.stop="toggleLegendFilter('workState', item.id)"
                      >
                        <span
                          class="w-2 h-2 rounded-sm shrink-0"
                          :style="{ backgroundColor: item.color, boxShadow: `0 0 6px ${item.color}` }"
                        />
                        <span>{{ item.label }}</span>
                      </button>
                    </div>

                    <button
                      v-if="legendHighlights.workState"
                      type="button"
                      class="cursor-pointer text-[10px] font-mono font-bold text-cyan-400 hover:underline shrink-0"
                      @click.stop="clearLegendFilter('workState')"
                    >
                      100% todas
                    </button>
                  </div>
                </div>

                <!-- Derecha: Caja encuadrada ESTADOS CLICKUP -->
                <div
                  class="md:col-span-5 bg-[#090e1a] border border-slate-800/80 rounded-xl p-3.5 text-xs flex flex-col justify-between"
                  @click.stop
                >
                  <div>
                    <div class="flex items-center justify-between pb-2 mb-2 border-b border-slate-800 text-[11px] font-mono text-slate-400">
                      <span class="uppercase tracking-wider">
                        ESTADOS CLICKUP ({{ kpi02View.statuses.length - hiddenWorkStatusKeys.length }}/{{ kpi02View.statuses.length }})
                      </span>
                      <button
                        type="button"
                        class="cursor-pointer inline-flex items-center gap-1 bg-slate-800/80 hover:bg-slate-700 px-2 py-0.5 rounded text-[10px] text-cyan-300 transition"
                        @click.stop="resetWorkStatusSeries"
                      >
                        <RotateCcw class="h-2.5 w-2.5" />
                        <span>Todos / Reset</span>
                      </button>
                    </div>

                    <div class="max-h-[245px] overflow-y-auto custom-bento-scroll space-y-1 font-mono pr-0.5">
                      <div
                        v-for="st in kpi02View.statuses"
                        :key="st.key"
                        class="flex items-center justify-between gap-1.5 p-1.5 rounded-lg hover:bg-slate-800/50 transition-all duration-200"
                        :class="[
                          !isWorkStatusVisible(st.key)
                            ? 'opacity-40'
                            : legendHighlights.workState && legendHighlights.workState !== st.key
                              ? 'opacity-30'
                              : 'opacity-100',
                          legendHighlights.workState === st.key ? 'bg-slate-800/60 ring-1 ring-cyan-500/40' : ''
                        ]"
                      >
                        <!-- Checkbox de serie -->
                        <button
                          type="button"
                          class="cursor-pointer inline-flex items-center gap-1.5 shrink-0"
                          :title="isWorkStatusVisible(st.key) ? `Ocultar ${st.label}` : `Mostrar ${st.label}`"
                          @click.stop="toggleWorkStatusSeries(st.key)"
                        >
                          <span
                            class="flex h-3.5 w-3.5 items-center justify-center rounded border transition"
                            :style="
                              isWorkStatusVisible(st.key)
                                ? {
                                    borderColor: resolveStatusThemeColor(st.key),
                                    backgroundColor: `${resolveStatusThemeColor(st.key)}28`
                                  }
                                : { borderColor: 'rgba(148,163,184,0.35)', backgroundColor: 'transparent' }
                            "
                          >
                            <Check
                              v-if="isWorkStatusVisible(st.key)"
                              class="h-2.5 w-2.5"
                              :style="{ color: resolveStatusThemeColor(st.key) }"
                            />
                          </span>
                          <span
                            class="w-2 h-2 rounded-sm shrink-0"
                            :style="{
                              backgroundColor: resolveStatusThemeColor(st.key),
                              boxShadow: `0 0 6px ${resolveStatusThemeColor(st.key)}`
                            }"
                          />
                        </button>

                        <!-- Botón de fila para filtrar gráfica -->
                        <button
                          type="button"
                          class="cursor-pointer flex-1 flex items-center justify-between gap-2 min-w-0 text-left"
                          :title="`Filtrar la gráfica por ${st.label}`"
                          @click.stop="selectWorkStatusFilter(st.key)"
                        >
                          <span class="truncate text-slate-200 font-sans font-medium">
                            {{ st.label }}
                          </span>
                          <span class="flex items-center gap-2 shrink-0 text-[11px]">
                            <strong class="text-white">{{ st.count }}</strong>
                            <span
                              class="w-11 text-right"
                              :class="st.count > 0 ? 'text-cyan-400 font-semibold' : 'text-slate-500'"
                            >
                              {{ fmtNum(st.pct) }}%
                            </span>
                          </span>
                        </button>

                        <!-- Botón auditar estado -->
                        <button
                          type="button"
                          class="cursor-pointer shrink-0 rounded p-0.5 text-slate-500 hover:bg-slate-700 hover:text-white transition"
                          :title="`Auditar tareas en ${st.label}`"
                          @click.stop="openKpiModal('kpi02', { statusItem: st })"
                        >
                          <ArrowUpRight class="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <!-- Pie Universo Entregable -->
                  <div class="mt-3 pt-2.5 border-t border-slate-800 flex items-center justify-between font-mono font-bold text-xs">
                    <span class="text-slate-300">Universo Entregable</span>
                    <span class="text-emerald-400 bg-emerald-950/60 px-2.5 py-0.5 rounded border border-emerald-800/50">
                      {{ kpi02View.totalCount }} = {{ kpi02View.totalCount > 0 ? '100%' : '0%' }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- TARJETA INFERIOR: KPI 06 — ¿En qué se trabaja? (Composición y Comparativa Tareas vs. Bugs) -->
          <section
            class="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4 transition-all duration-200"
          >
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
              <div
                role="button"
                tabindex="0"
                class="cursor-pointer space-y-1 hover:opacity-95"
                @click="openKpiModal('kpi05')"
                @keydown.enter="openKpiModal('kpi05')"
              >
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="text-xs font-mono px-2 py-0.5 rounded bg-cyan-950/70 text-cyan-400 border border-cyan-800/60 font-semibold">
                    KPI 06
                  </span>
                  <h3 class="text-base font-bold text-white">
                    ¿En qué se trabaja? — Composición y Comparativa Tareas vs. Bugs
                  </h3>
                </div>
                <p class="text-xs text-slate-400 leading-relaxed">
                  Clasificación oficial de entregables para auditar cuánto esfuerzo del Sprint se invierte en construir producto nuevo frente a resolver incidencias (Bugs).
                </p>
              </div>

              <div
                class="inline-flex items-center rounded-lg border border-slate-800 bg-[#070b14] p-0.5 text-[11px] font-mono shrink-0"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer rounded px-2.5 py-1 font-bold transition"
                  :class="unitModes.kpi05Pills === 'count' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'"
                  @click.stop="unitModes.kpi05Pills = 'count'"
                >
                  Cantidad
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-2.5 py-1 font-bold transition"
                  :class="unitModes.kpi05Pills === 'pct' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'"
                  @click.stop="unitModes.kpi05Pills = 'pct'"
                >
                  %
                </button>
              </div>
            </div>

            <!-- CAJA COMPARATIVA DESTACADA: Balance de Esfuerzo: Tareas de Valor vs. Bugs Generales -->
            <div class="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
              <div class="flex items-center justify-between gap-2 text-[11px] font-mono uppercase tracking-wider text-slate-400">
                <span class="inline-flex items-center gap-1.5 text-slate-300 font-bold">
                  <Scale class="w-3.5 h-3.5 text-cyan-400" />
                  Balance de Esfuerzo: Tareas de Valor vs. Bugs Generales
                </span>
                <span class="text-slate-400">
                  {{ workBalanceComparison.total }} entregables evaluados
                </span>
              </div>

              <div class="grid grid-cols-1 lg:grid-cols-11 gap-3 items-center">
                <!-- Lado Izquierdo: Tareas de Construcción y Valor -->
                <button
                  type="button"
                  class="lg:col-span-4 cursor-pointer rounded-xl border border-cyan-500/40 bg-cyan-950/20 hover:border-cyan-400 p-3 text-left transition"
                  @click="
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
                  <div class="text-xs font-bold text-cyan-300">
                    🛠️ Tareas de Construcción y Valor:
                    <span class="font-mono text-white">
                      {{ workBalanceComparison.valueTasksCount }} entregables ({{ fmtNum(workBalanceComparison.valueTasksPct) }}%)
                    </span>
                  </div>
                  <p class="text-[11px] text-slate-400 mt-0.5">
                    Historias de Usuario, Tareas Técnicas y Épicas
                  </p>
                </button>

                <!-- Badge Central VS -->
                <div class="lg:col-span-3 flex flex-col items-center justify-center gap-1 text-center">
                  <span class="inline-flex items-center justify-center rounded-full border border-slate-700 bg-slate-950 px-3 py-0.5 text-[10px] font-mono font-black tracking-widest text-slate-200">
                    VS
                  </span>
                  <span class="inline-flex items-center justify-center rounded-full border border-slate-700/80 bg-slate-950/90 px-3 py-1 text-[10.5px] font-mono font-semibold text-slate-200">
                    {{ workBalanceComparison.vsBadgeLabel }}
                  </span>
                </div>

                <!-- Lado Derecho: Bugs Generales del Sprint -->
                <button
                  type="button"
                  class="lg:col-span-4 cursor-pointer rounded-xl border border-rose-500/40 bg-rose-950/20 hover:border-rose-400 p-3 text-left lg:text-right transition"
                  @click="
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
                  <div class="text-xs font-bold text-rose-300">
                    🐞 Bugs Generales del Sprint:
                    <span class="font-mono text-white">
                      {{ workBalanceComparison.bugsCount }}
                      {{ workBalanceComparison.bugsCount === 1 ? 'error' : 'errores' }}
                      ({{ fmtNum(workBalanceComparison.bugsPct) }}%)
                    </span>
                  </div>
                  <p class="text-[11px] text-slate-400 mt-0.5">
                    Incidencias y correcciones reportadas
                  </p>
                </button>
              </div>

              <!-- Barra de Proporción Dual (100% ancho) -->
              <div class="space-y-1.5">
                <div class="h-2.5 w-full rounded-full bg-slate-950 border border-slate-800 overflow-hidden flex">
                  <div
                    class="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-500"
                    :style="{ width: `${workBalanceComparison.valueTasksPct}%` }"
                    :title="`Construcción y Valor: ${fmtNum(workBalanceComparison.valueTasksPct)}%`"
                  />
                  <div
                    class="h-full bg-gradient-to-r from-rose-500 to-red-500 transition-all duration-500"
                    :style="{ width: `${workBalanceComparison.bugsPct}%` }"
                    :title="`Bugs Generales: ${fmtNum(workBalanceComparison.bugsPct)}%`"
                  />
                </div>
                <div class="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span class="text-cyan-300">Valor / Producto: {{ fmtNum(workBalanceComparison.valueTasksPct) }}%</span>
                  <span class="text-rose-300">Incidencias (Bugs): {{ fmtNum(workBalanceComparison.bugsPct) }}%</span>
                </div>
              </div>
            </div>

            <!-- 4 Tarjetas Independientes de Desglose con Bordes de Color Semántico -->
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <button
                v-for="pill in kpi05View.pills"
                :key="pill.key"
                type="button"
                class="group cursor-pointer rounded-xl border p-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 flex flex-col justify-between gap-2"
                :class="resolveKpi05PillUi(pill.key).cardClass"
                @click.stop="openKpiModal('kpi05', { pill })"
              >
                <div class="flex items-center justify-between gap-1.5 w-full">
                  <span class="text-xs font-bold text-slate-200 truncate">
                    {{ resolveKpi05PillUi(pill.key).displayLabel }}
                  </span>
                  <component
                    :is="resolveKpi05PillUi(pill.key).icon"
                    class="w-3.5 h-3.5 shrink-0"
                    :class="resolveKpi05PillUi(pill.key).iconClass"
                  />
                </div>

                <div class="flex items-baseline gap-1.5 font-mono">
                  <span class="text-xl font-black text-white">
                    {{ unitModes.kpi05Pills === 'count' ? pill.count : `${fmtNum(pill.pct)}%` }}
                  </span>
                  <span
                    class="text-xs font-bold"
                    :class="resolveKpi05PillUi(pill.key).valueTextClass"
                  >
                    {{ unitModes.kpi05Pills === 'count' ? `(${fmtNum(pill.pct)}%)` : `(${pill.count})` }}
                  </span>
                </div>

                <span class="text-[11px] text-slate-400 leading-snug">
                  {{ resolveKpi05PillUi(pill.key).hint }}
                </span>
              </button>
            </div>
          </section>
        </div>

        <!-- COLUMNA DERECHA VERTICAL: KPI 08 RITMO Y CARGA POR PERSONA -->
        <aside
          v-if="activeFocusTab === 'all' || activeFocusTab === 'team'"
          class="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 h-full flex flex-col justify-between gap-4 transition-all duration-200"
          :class="activeFocusTab === 'team' ? 'xl:col-span-12' : 'xl:col-span-4'"
        >
          <div>
            <!-- Cabecera KPI 08 -->
            <div class="flex items-start justify-between gap-2 pb-3 border-b border-slate-800/80 flex-wrap">
              <div
                role="button"
                tabindex="0"
                class="cursor-pointer space-y-1 hover:opacity-95"
                @click="openKpiModal('kpi06')"
                @keydown.enter="openKpiModal('kpi06')"
              >
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="text-xs font-mono px-2 py-0.5 rounded bg-cyan-950/70 text-cyan-400 border border-cyan-800/60 font-semibold">
                    KPI 08
                  </span>
                  <h3 class="text-base font-bold text-white flex items-center gap-1.5">
                    <Users class="w-4 h-4 text-cyan-400 shrink-0" />
                    <span>Ritmo y Carga por Persona</span>
                  </h3>
                  <span class="text-xs font-mono text-slate-400">
                    · {{ kpi06View.developers.length }} activos
                  </span>
                </div>
                <p class="text-xs text-slate-400 leading-relaxed">
                  Avance individual ponderado y días reales de construcción sobre las tareas asignadas a cada integrante activo.
                </p>
              </div>

              <div
                class="inline-flex items-center rounded-lg border border-slate-800 bg-[#070b14] p-0.5 text-[10px] font-mono shrink-0"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition"
                  :class="unitModes.devColumn === 'pct' ? 'bg-cyan-400 text-slate-950' : 'text-slate-400 hover:text-white'"
                  @click.stop="unitModes.devColumn = 'pct'"
                >
                  %
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition"
                  :class="unitModes.devColumn === 'count' ? 'bg-cyan-400 text-slate-950' : 'text-slate-400 hover:text-white'"
                  @click.stop="unitModes.devColumn = 'count'"
                >
                  Cant.
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition"
                  :class="unitModes.devColumn === 'days' ? 'bg-cyan-400 text-slate-950' : 'text-slate-400 hover:text-white'"
                  @click.stop="unitModes.devColumn = 'days'"
                >
                  Días
                </button>
                <!-- Horas EXCLUSIVAMENTE en App Web -->
                <button
                  v-if="isHoursModeActive"
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition"
                  :class="unitModes.devColumn === 'hours' ? 'bg-cyan-400 text-slate-950' : 'text-slate-400 hover:text-white'"
                  @click.stop="unitModes.devColumn = 'hours'"
                >
                  Horas
                </button>
              </div>
            </div>

            <!-- Lista de Tarjetas de Desarrollador Encuadradas -->
            <div
              v-if="kpi06View.developers.length > 0"
              class="mt-4"
              :class="
                activeFocusTab === 'team'
                  ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3'
                  : 'space-y-3 max-h-[540px] overflow-y-auto pr-1 custom-bento-scroll'
              "
            >
              <div
                v-for="(dev, dIdx) in kpi06View.developers"
                :key="dev.key"
                role="button"
                tabindex="0"
                class="group cursor-pointer rounded-xl border border-slate-800 bg-slate-900/50 hover:border-cyan-500/40 p-4 transition-colors"
                @click.stop="openKpiModal('kpi06', { developer: dev })"
                @keydown.enter.stop="openKpiModal('kpi06', { developer: dev })"
              >
                <div class="flex items-center justify-between gap-2 mb-2">
                  <div class="flex items-center gap-2.5 min-w-0">
                    <div
                      class="w-7 h-7 rounded-full border font-mono text-[11px] font-bold flex items-center justify-center shrink-0"
                      :class="getDevAvatarTintClass(dIdx)"
                    >
                      {{ dev.initials }}
                    </div>
                    <span class="text-xs sm:text-sm font-semibold text-white truncate">
                      {{ dev.name }}
                    </span>
                  </div>

                  <span class="text-xs sm:text-sm font-mono font-bold text-cyan-400 shrink-0">
                    <template v-if="unitModes.devColumn === 'count'">
                      {{ dev.approvedCount }}/{{ dev.totalTasks }}
                    </template>
                    <template v-else-if="unitModes.devColumn === 'days'">
                      {{ dev.avgBuildDays !== null ? `${fmtNum(dev.avgBuildDays)}d` : '—' }}
                    </template>
                    <template v-else-if="unitModes.devColumn === 'hours' && isHoursModeActive">
                      {{ dev.formattedHours }}
                    </template>
                    <template v-else>
                      {{ fmtNum(dev.progressPct) }}%
                    </template>
                  </span>
                </div>

                <!-- Barra de progreso cian -->
                <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-800 mb-2.5">
                  <div
                    class="h-full rounded-full transition-all duration-300 ease-out"
                    :class="dev.progressPct >= 80 ? 'bg-emerald-400' : 'bg-cyan-400'"
                    :style="{ width: `${Math.min(100, Math.max(0, dev.progressPct))}%` }"
                  />
                </div>

                <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/60 text-[11px] font-mono text-slate-400 flex-wrap">
                  <span class="flex items-center gap-1.5">
                    <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span>
                      <strong class="text-emerald-300">{{ dev.approvedCount }}</strong> aprob. ·
                      <strong class="text-slate-200">{{ dev.inCourseCount }}</strong> en curso
                    </span>
                  </span>
                  <span class="text-slate-400">
                    {{ dev.avgBuildDays !== null ? `${fmtNum(dev.avgBuildDays)}d const.` : 'En const.' }}
                    <template v-if="isHoursModeActive">
                      · <strong class="text-cyan-400">⏱ {{ dev.formattedHours }}</strong>
                    </template>
                  </span>
                </div>
              </div>
            </div>

            <div
              v-else
              class="mt-4 flex items-center justify-center rounded-xl border border-dashed border-slate-800 bg-[#070b14]/60 py-10 px-4 text-center text-xs font-mono text-slate-400"
            >
              Sin integrantes con tareas activas en el corte actual
            </div>
          </div>

          <!-- Caja Inferior de Alerta Ámbar (Tareas Huérfanas / Sin Asignar) -->
          <div class="pt-3 border-t border-slate-800 shrink-0">
            <button
              v-if="kpi06View.unassignedCount > 0"
              type="button"
              class="w-full cursor-pointer group flex items-center justify-between gap-2 p-3.5 rounded-xl border border-amber-500/60 bg-amber-950/20 text-amber-300 hover:border-amber-400 transition-all text-left"
              @click.stop="openKpiModal('kpi06', { unassignedOnly: true })"
            >
              <div class="flex items-start gap-2.5 min-w-0">
                <AlertTriangle class="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span class="text-xs font-bold leading-snug text-amber-200 group-hover:text-amber-100">
                  ⚠️ Sin responsable asignado: {{ kpi06View.unassignedCount }}
                  {{ kpi06View.unassignedCount === 1 ? 'tarea' : 'tareas' }}
                  ({{ fmtNum(kpi06View.unassignedPct) }}% del Sprint) — Aisladas fuera del promedio del equipo
                </span>
              </div>
              <ArrowUpRight class="w-4 h-4 text-amber-400 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </button>

            <div
              v-else
              class="rounded-xl border border-emerald-500/35 bg-emerald-950/20 px-3.5 py-3 flex items-center justify-between text-xs font-mono text-emerald-300"
            >
              <span class="inline-flex items-center gap-1.5 font-bold">
                <CheckCircle2 class="h-3.5 w-3.5 text-emerald-400" />
                0 tareas sin responsable
              </span>
              <span class="text-[11px] text-slate-400">Asignación completa</span>
            </div>
          </div>
        </aside>
      </div>
    </section>

    <!-- ==================================================================== -->
    <!-- 4. SECCIÓN 3: AUDITORÍA POST-DESARROLLO, COMPLEJIDAD Y ERRORES       -->
    <!-- ==================================================================== -->
    <section
      v-if="activeFocusTab === 'all' || activeFocusTab === 'complexity' || activeFocusTab === 'health'"
      aria-label="Cuellos de Botella Post-Desarrollo, Complejidad y Resolución de Errores"
      class="space-y-3.5 transition-all duration-300 ease-out"
    >
      <!-- Nivel 1 — Encabezado de Sección con Propósito -->
      <div class="px-0.5">
        <h2 class="text-base sm:text-lg font-extrabold tracking-tight text-white">
          3. Cuellos de Botella Post-Desarrollo, Complejidad y Resolución de Errores (Bugs)
        </h2>
        <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
          ¿Cuánto demoran las tareas en revisión de código o QA según su dificultad y quién está resolviendo los bugs del Sprint?
        </p>
      </div>

      <div class="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
        <!-- TARJETA IZQUIERDA: KPI 03 — Espera Post-Desarrollo y Dificultad Técnica -->
        <section
          role="button"
          tabindex="0"
          class="h-full cursor-pointer bg-[#0d1322] border border-slate-800 hover:border-amber-500/40 rounded-2xl p-5 flex flex-col justify-between gap-4 transition-all duration-200"
          @click="openKpiModal('kpi03')"
          @keydown.enter="openKpiModal('kpi03')"
        >
          <div class="space-y-4">
            <!-- Cabecera + Selectores -->
            <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-xs font-mono px-2 py-0.5 rounded bg-amber-950/70 text-amber-400 border border-amber-800/60 font-semibold">
                  KPI 03
                </span>
                <h3 class="text-base font-bold text-white">
                  Espera Post-Desarrollo y Dificultad Técnica
                </h3>
                <span class="text-[11px] text-slate-500 font-mono">
                  · Corte {{ kpi03View.cutoffFormatted }}
                </span>
              </div>

              <div class="flex items-center gap-2 flex-wrap" @click.stop>
                <div class="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[10px] font-mono">
                  <button
                    v-for="mOpt in [{ k: 'days', l: 'Días' }, { k: 'count', l: 'Cantidad' }, { k: 'pct', l: '%' }]"
                    :key="`bn-u-${mOpt.k}`"
                    type="button"
                    class="cursor-pointer rounded px-2 py-0.5 font-bold transition"
                    :class="
                      unitModes.bottleneckChart === mOpt.k
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'text-slate-400 hover:text-white'
                    "
                    @click.stop="unitModes.bottleneckChart = mOpt.k"
                  >
                    {{ mOpt.l }}
                  </button>
                </div>

                <div class="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[10px] font-mono">
                  <button
                    v-for="opt in CHART_SWITCH_OPTIONS"
                    :key="`bn-${opt.type}`"
                    type="button"
                    class="cursor-pointer rounded px-2 py-0.5 font-bold transition"
                    :class="
                      chartTypes.bottleneck === opt.type
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'text-slate-400 hover:text-white border border-transparent'
                    "
                    @click.stop="chartTypes.bottleneck = opt.type"
                  >
                    {{ opt.label }}
                  </button>
                </div>
              </div>
            </div>

            <!-- Nivel 2 — Explicación de 1 línea -->
            <p class="text-xs text-slate-400 leading-relaxed">
              Analiza las tareas que ya finalizaron programación pero aguardan revisión de código (PR/MR) o certificación QA, cruzadas por nivel de complejidad.
            </p>

            <!-- Parte 1: Gráfico Superior (Barras | Área | Torta) -->
            <div class="bg-[#070b14] border border-slate-800/80 rounded-xl p-3" @click.stop>
              <EpicEChart
                v-if="bottleneckChartConfig.hasData"
                :height="215"
                class="bento-chart-canvas"
                :option="bottleneckChartConfig.option"
                @select="handleChartSelect('bottleneck', bottleneckLegendItems, $event)"
              />
              <div
                v-else
                class="w-full rounded-lg border border-dashed border-slate-800 bg-slate-950/60 py-10 text-center text-xs font-mono text-slate-400"
              >
                Sin tareas en espera post-desarrollo en este corte
              </div>
            </div>

            <!-- Parte 2: FRENOS EN COLA POST-DESARROLLO (3 Filas Encuadradas Individuales) -->
            <div class="bg-[#070b14] border border-slate-800/80 rounded-xl p-3.5 space-y-2.5 text-xs font-mono" @click.stop>
              <div class="flex items-center justify-between text-[11px] text-slate-400 border-b border-slate-800 pb-2">
                <span class="uppercase tracking-wider font-bold">FRENOS EN COLA POST-DESARROLLO</span>
                <span class="text-cyan-400">
                  ESPERA GLOBAL: <strong class="text-white">{{ fmtNum(kpi03View.avgWaitDays) }}d</strong>
                </span>
              </div>

              <div class="space-y-2">
                <button
                  v-for="(st, sIdx) in kpi03HorizontalStages"
                  :key="st.key"
                  type="button"
                  class="cursor-pointer w-full rounded-lg border border-slate-800/80 bg-[#090e1a] hover:border-slate-700 px-3 py-2 text-left transition-all duration-200"
                  :class="st.isDimmed ? 'opacity-25' : 'opacity-100'"
                  @click.stop="openKpiModal('kpi03', { stageItem: st })"
                >
                  <div class="flex items-center justify-between gap-2 text-[11px] mb-1.5 flex-wrap">
                    <span class="font-semibold flex items-center gap-1.5" :class="sIdx === 0 ? 'text-amber-300' : sIdx === 1 ? 'text-cyan-300' : 'text-lime-300'">
                      <span
                        class="w-2 h-2 rounded-sm shrink-0"
                        :class="sIdx === 0 ? 'bg-amber-400' : sIdx === 1 ? 'bg-cyan-400' : 'bg-lime-400'"
                      />
                      <span>{{ st.label }}</span>
                      <span
                        v-if="st.key === 'en revision' && kpi03View.isMrDataMissing"
                        class="text-[9.5px] bg-amber-950/80 text-amber-300 px-1.5 py-0.5 rounded border border-amber-700/60"
                      >
                        SIN_DATOS_CSV
                      </span>
                      <span
                        v-else-if="st.key === 'en revision' && st.withoutApproverCount > 0"
                        class="text-[9.5px] bg-amber-950/80 text-amber-300 px-1.5 py-0.5 rounded border border-amber-700/60"
                      >
                        ⚠️ {{ st.withoutApproverCount }} SIN MR
                      </span>
                    </span>

                    <span class="text-white font-bold">
                      {{ fmtNum(st.avgDays) }}d · {{ st.count }}
                      {{ st.count === 1 ? 'tarea' : 'tareas' }}
                      <span class="text-slate-400 font-normal">({{ fmtNum(st.pctOfSprint) }}%)</span>
                    </span>
                  </div>

                  <div class="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                    <div
                      class="h-1.5 rounded-full transition-all duration-300"
                      :class="sIdx === 0 ? 'bg-amber-400' : sIdx === 1 ? 'bg-cyan-400' : 'bg-lime-400'"
                      :style="{ width: `${st.barPct}%` }"
                    />
                  </div>
                </button>
              </div>
            </div>

            <!-- Parte 3: DESGLOSE POR DIFICULTAD / COMPLEJIDAD (Cuadrícula 2x2 o Candado Vacío) -->
            <div class="space-y-2.5 pt-2 border-t border-slate-800/80" @click.stop>
              <div class="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
                <span>DESGLOSE POR DIFICULTAD / COMPLEJIDAD</span>
                <span v-if="kpi03View.isMrDataMissing" class="text-amber-300 font-bold">
                  MR: SIN_DATOS_CSV
                </span>
                <span v-else>
                  COBERTURA MR: <strong class="text-emerald-300">{{ fmtNum(kpi03View.mrCoveragePercent) }}%</strong>
                </span>
              </div>

              <!-- CANDADO OBLIGATORIO cuando complexityDataMissing === true -->
              <div
                v-if="kpi03View.complexityDataMissing"
                class="rounded-xl border border-amber-500/40 bg-amber-950/20 px-3.5 py-3 flex items-start gap-2.5"
              >
                <Info class="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
                <div class="space-y-0.5">
                  <p class="text-xs font-extrabold text-amber-200">
                    Complejidad no cargada en ClickUp
                  </p>
                  <p class="text-[11px] text-slate-300 leading-relaxed">
                    La columna <span class="font-mono text-white">Complejidad (drop down)</span> no contiene estimaciones en este corte CSV. Se auditan directamente las etapas reales de espera post-desarrollo.
                  </p>
                </div>
              </div>

              <!-- Cuadrícula exacta 2x2 cuando hay complejidad estimada -->
              <div v-else class="grid grid-cols-2 gap-3 text-xs font-mono">
                <button
                  v-for="comp in kpi03ComplexityGridCards"
                  :key="comp.complexity"
                  type="button"
                  class="cursor-pointer rounded-xl border p-3 text-left transition-all duration-200"
                  :class="comp.style.borderClass"
                  @click.stop="openKpiModal('kpi03', { complexityItem: comp })"
                >
                  <div class="flex items-center justify-between gap-2 mb-1.5">
                    <span class="text-[11px] font-bold inline-flex items-center gap-1.5" :class="comp.style.labelClass">
                      <span class="w-2 h-2 rounded-full" :class="comp.style.dotClass" />
                      <span>{{ comp.complexity }}</span>
                    </span>
                    <strong class="text-white font-black">{{ fmtNum(comp.avgWaitDays) }}d</strong>
                  </div>

                  <div class="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden mb-1.5">
                    <div
                      class="h-full rounded-full transition-all duration-300"
                      :class="comp.style.barClass"
                      :style="{ width: `${comp.barPct}%` }"
                    />
                  </div>

                  <span class="text-[10.5px] text-slate-400 block">
                    {{ comp.totalCount }} {{ comp.totalCount === 1 ? 'Tarea' : 'Tareas' }} · {{ comp.waitingCount }} en cola
                  </span>
                </button>
              </div>
            </div>
          </div>

          <!-- Leyenda Inferior Interactiva Sombreado Filtro (100% / 25%) para KPI 03 -->
          <div
            v-if="bottleneckLegendItems.length > 0"
            class="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono text-slate-400"
            @click.stop
          >
            <div class="flex items-center gap-1.5 flex-wrap">
              <button
                v-for="item in bottleneckLegendItems"
                :key="`bnl-${item.id}`"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 font-semibold transition-all duration-200"
                :class="
                  !legendHighlights.bottleneck || legendHighlights.bottleneck === item.id
                    ? 'border-slate-700 bg-slate-900 text-slate-200 opacity-100'
                    : 'border-slate-800/50 bg-transparent text-slate-500 opacity-30'
                "
                @click.stop="toggleLegendFilter('bottleneck', item.id)"
              >
                <span
                  class="w-2 h-2 rounded-full shrink-0"
                  :style="{ backgroundColor: item.color, boxShadow: `0 0 6px ${item.color}` }"
                />
                <span>{{ item.label }}</span>
              </button>
            </div>
            <button
              v-if="legendHighlights.bottleneck"
              type="button"
              class="cursor-pointer text-[10px] font-mono font-bold text-cyan-400 hover:underline"
              @click.stop="clearLegendFilter('bottleneck')"
            >
              100% todas
            </button>
          </div>
        </section>

        <!-- TARJETA DERECHA: KPI 07 — Errores (Bugs) y Quién los Resuelve -->
        <section
          role="button"
          tabindex="0"
          class="h-full cursor-pointer bg-[#0d1322] border border-slate-800 hover:border-rose-500/40 rounded-2xl p-5 flex flex-col justify-between gap-4 transition-all duration-200"
          @click="openKpiModal('kpi07')"
          @keydown.enter="openKpiModal('kpi07')"
        >
          <div class="space-y-3.5">
            <!-- Cabecera -->
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-xs font-mono px-2 py-0.5 rounded bg-rose-950/70 text-rose-400 border border-rose-800/60 font-semibold">
                  KPI 07
                </span>
                <h3 class="text-base font-bold text-white flex items-center gap-1.5">
                  <Bug class="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Errores (Bugs) y Quién los Resuelve</span>
                </h3>
                <span
                  class="rounded-full px-2 py-0.5 text-[10px] font-mono font-bold border"
                  :class="
                    kpi07View.totalBugs > 0
                      ? 'border-rose-500/50 bg-rose-950/60 text-rose-300'
                      : 'border-emerald-500/50 bg-emerald-950/60 text-emerald-300'
                  "
                >
                  {{ kpi07View.totalBugs }} bugs
                </span>
              </div>

              <div class="flex items-center gap-2 flex-wrap" @click.stop>
                <div class="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[10px] font-mono">
                  <button
                    type="button"
                    class="cursor-pointer rounded px-2 py-0.5 font-bold transition"
                    :class="unitModes.bugsChart === 'count' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.bugsChart = 'count'"
                  >
                    Cantidad
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded px-2 py-0.5 font-bold transition"
                    :class="unitModes.bugsChart === 'pct' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'"
                    @click.stop="unitModes.bugsChart = 'pct'"
                  >
                    %
                  </button>
                </div>

                <div class="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[10px] font-mono">
                  <button
                    v-for="opt in CHART_SWITCH_OPTIONS"
                    :key="`bg-${opt.type}`"
                    type="button"
                    class="cursor-pointer rounded px-2 py-0.5 font-bold transition"
                    :class="
                      chartTypes.bugs === opt.type
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'text-slate-400 hover:text-white border border-transparent'
                    "
                    @click.stop="chartTypes.bugs = opt.type"
                  >
                    {{ opt.label }}
                  </button>
                </div>
              </div>
            </div>

            <!-- Nivel 2 — Explicación de 1 línea -->
            <p class="text-xs text-slate-400 leading-relaxed">
              Balance de errores resueltos frente a abiertos en el Sprint, peso de los bugs frente al total de tareas, desarrollador asignado y módulo padre de origen.
            </p>

            <!-- Fila de 4 Badges Superiores con Borde Semántico -->
            <div class="flex flex-wrap items-center gap-2 text-xs font-mono">
              <button
                type="button"
                class="cursor-pointer px-2.5 py-1 rounded-lg border border-emerald-500/50 bg-emerald-950/20 text-emerald-300 hover:border-emerald-400 transition"
                @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Resueltos / En QA' })"
              >
                Resueltos: <strong class="text-white">{{ kpi07View.resolvedCount }} ({{ fmtNum(kpi07View.resolvedPct) }}%)</strong>
              </button>

              <button
                type="button"
                class="cursor-pointer px-2.5 py-1 rounded-lg border border-rose-500/50 bg-rose-950/20 text-rose-300 hover:border-rose-400 font-bold transition"
                @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Abiertos' })"
              >
                Abiertos: <strong class="text-white">{{ kpi07View.openCount }} ({{ fmtNum(kpi07View.openPct) }}%)</strong>
              </button>

              <button
                type="button"
                class="cursor-pointer px-2.5 py-1 rounded-lg border border-indigo-500/50 bg-indigo-950/20 text-indigo-300 hover:border-indigo-400 transition"
                @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Total Reportados' })"
              >
                Bugs vs. Tareas: <strong class="text-white">{{ kpi07View.totalBugs }} Bugs / {{ totalDeliverableTasks }} Tareas ({{ fmtNum(kpi07BugsVsTotalPct) }}%)</strong>
              </button>

              <button
                type="button"
                class="cursor-pointer px-2.5 py-1 rounded-lg border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-amber-500/40 inline-flex items-center gap-1.5 transition"
                @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Apoyo Cruzado' })"
              >
                <span class="text-amber-400">🤝</span>
                <span>Apoyo cruzado: <strong class="text-white">{{ kpi07View.crossSupportCount }}</strong></span>
              </button>
            </div>
          </div>

          <!-- Gráfico Central -->
          <div class="bg-[#070b14] border border-slate-800/80 rounded-xl p-3.5 flex-1 flex flex-col justify-between min-h-[245px]" @click.stop>
            <div class="relative flex-1 min-h-[200px]">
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
                class="h-full flex flex-col items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-6 text-center gap-1.5"
              >
                <CheckCircle2 class="h-7 w-7 text-emerald-400" />
                <div class="text-sm font-extrabold text-emerald-300">
                  ✓ 0 Bug / Error reportados en este Sprint
                </div>
                <p class="text-xs font-mono text-slate-400 max-w-sm">
                  Estabilidad del 100% en el corte activo: no existen incidencias clasificadas como Bug / Error.
                </p>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400 mt-2.5 pt-2 border-t border-slate-800/80 flex-wrap">
              <div class="flex items-center gap-4">
                <span class="flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded bg-emerald-400" />
                  <span>RESUELTOS: <strong class="text-white">{{ kpi07View.resolvedCount }}</strong></span>
                </span>
                <span class="flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded bg-rose-500" />
                  <span>ABIERTOS: <strong class="text-white">{{ kpi07View.openCount }}</strong></span>
                </span>
              </div>

              <div v-if="bugsLegendItems.length > 0" class="flex items-center gap-1.5 flex-wrap">
                <button
                  v-for="item in bugsLegendItems"
                  :key="`bgl-${item.id}`"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition"
                  :class="
                    !legendHighlights.bugs || legendHighlights.bugs === item.id
                      ? 'border-slate-700 bg-slate-900 text-slate-200 opacity-100'
                      : 'border-slate-800 bg-transparent text-slate-500 opacity-30'
                  "
                  @click.stop="toggleLegendFilter('bugs', item.id)"
                >
                  <span
                    class="w-1.5 h-1.5 rounded-full"
                    :style="{ backgroundColor: item.color }"
                  />
                  <span>{{ item.label }}</span>
                </button>
                <button
                  v-if="legendHighlights.bugs"
                  type="button"
                  class="cursor-pointer text-[10px] font-bold text-cyan-400 hover:underline"
                  @click.stop="clearLegendFilter('bugs')"
                >
                  100%
                </button>
              </div>
            </div>
          </div>

          <!-- Pie de Tarjeta: Módulo / Tarea Padre de Origen -->
          <div class="pt-3 border-t border-slate-800/80 text-[11px] font-mono space-y-1.5" @click.stop>
            <div class="flex items-center justify-between gap-2 text-slate-400">
              <span>
                {{
                  kpi07View.totalBugs > 0
                    ? `Módulo / Tarea Padre de Origen (${kpi07View.bugsWithParentCount} con tarea padre):`
                    : 'Módulo / Tarea Padre de Origen:'
                }}
              </span>
              <span
                v-if="kpi07View.byReporter.length > 0"
                class="text-[10px] text-slate-400 truncate max-w-[180px]"
                :title="`Reportado por: ${kpi07View.byReporter.map((r) => `${r.name} (${r.count})`).join(', ')}`"
              >
                Reportó: <strong class="text-slate-200">{{ kpi07View.byReporter[0].name }}</strong>
              </span>
            </div>

            <div v-if="kpi07View.byModule.length > 0" class="flex flex-wrap gap-2 text-[10.5px] text-slate-200">
              <button
                v-for="mod in kpi07View.byModule.slice(0, 6)"
                :key="mod.module"
                type="button"
                class="cursor-pointer bg-slate-900 px-2.5 py-1 rounded-lg border border-slate-800 hover:border-cyan-500/50 transition"
                @click.stop="openKpiModal('kpi07', { moduleItem: mod })"
              >
                {{ mod.module }}: <strong class="text-cyan-400">{{ mod.count }}</strong>
              </button>
            </div>
            <span v-else class="text-emerald-300 font-bold block">
              Sin bloqueos por defectos en QA / Producción
            </span>
          </div>
        </section>
      </div>
    </section>

    <!-- ==================================================================== -->
    <!-- 5. MÉTRICAS FIJADAS Y PERSONALIZADAS INTEGRADAS EN EL PANEL BENTO    -->
    <!-- ==================================================================== -->
    <section
      v-if="evaluatedCustomMetrics.length > 0"
      class="rounded-2xl border border-slate-800 bg-[#0d1322] p-5 space-y-4 transition-all duration-300 ease-out"
    >
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <Sparkles class="h-4 w-4 text-lime-400" />
            <h3 class="text-base font-extrabold text-white">
              4. Métricas Personalizadas y Cruces Fijados por Gerencia
            </h3>
            <span class="rounded-full border border-lime-400/40 bg-lime-950/40 px-2.5 py-0.5 text-[10px] font-mono font-bold text-lime-300">
              {{ evaluatedCustomMetrics.length }} activa(s)
            </span>
          </div>
          <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
            Indicadores construidos a medida desde el explorador multidimensional ClickUp e integrados al tablero ejecutivo.
          </p>
        </div>

        <button
          type="button"
          class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/45 bg-cyan-950/40 px-3 py-1.5 text-xs font-mono font-bold text-cyan-300 hover:bg-cyan-950/70 transition shrink-0"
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
          class="lg:col-span-6 bento-neon-card cursor-pointer rounded-2xl border border-slate-800/90 bg-[#090e1a] p-4 flex flex-col justify-between gap-3 transition-all duration-300 ease-out hover:-translate-y-0.5 hover:border-cyan-500/45"
          @click="openKpiModal('custom', { metric: card.metric })"
          @keydown.enter="openKpiModal('custom', { metric: card.metric })"
        >
          <!-- Cabecera de métrica personalizada -->
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] font-mono font-bold border"
                  :class="
                    card.metric.isPinnedGlobal
                      ? 'border-[#BEF264]/45 bg-[#BEF264]/15 text-[#BEF264]'
                      : 'border-[#22D3EE]/35 bg-[#22D3EE]/10 text-[#22D3EE]'
                  "
                >
                  {{ card.metric.isPinnedGlobal ? '📌 FIJADA GLOBAL' : 'CRUCE SPRINT' }}
                </span>
                <span class="rounded border border-white/[0.07] bg-[#0B0F17] px-1.5 py-0.5 text-[9.5px] font-mono text-slate-400">
                  {{ card.metric.dimensionField }}{{ card.metric.secondaryDimensionField ? ` × ${card.metric.secondaryDimensionField}` : '' }}
                </span>
              </div>
              <h4 class="text-xs sm:text-sm font-extrabold text-white mt-1.5 truncate" :title="card.metric.name">
                {{ card.metric.name }}
              </h4>
            </div>

            <div class="flex items-center gap-1 shrink-0" @click.stop>
              <button
                type="button"
                class="cursor-pointer rounded-lg border border-white/[0.07] bg-white/[0.04] p-1.5 text-slate-300 hover:text-[#BEF264] transition"
                :title="card.metric.isPinnedGlobal ? 'Desfijar métrica global' : 'Fijar globalmente'"
                @click.stop="emit('toggle-pin-recipe', card.metric.recipeId)"
              >
                <PinOff v-if="card.metric.isPinnedGlobal" class="h-3.5 w-3.5 text-[#BEF264]" />
                <Pin v-else class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-lg border border-rose-500/25 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20 transition"
                title="Eliminar métrica"
                @click.stop="emit('remove-custom-recipe', card.metric.recipeId)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <!-- KPI Resumen + Selector propio Barras | Área | Torta -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-baseline gap-1.5">
              <span
                class="font-mono text-2xl sm:text-3xl font-black tracking-tight"
                :style="{ color: activeTheme.colors.primary }"
              >
                {{ fmtNum(card.metric.summaryValue) }}
              </span>
              <span class="text-xs font-mono text-slate-400">{{ card.metric.unitLabel }}</span>
            </div>

            <div
              class="inline-flex items-center gap-1 rounded-xl border border-white/[0.07] bg-[#0B0F17] p-0.5"
              @click.stop
            >
              <button
                v-for="mod in CUSTOM_CHART_MODALITIES"
                :key="`bento-${card.metric.recipeId}-${mod.key}`"
                type="button"
                class="cursor-pointer rounded-lg px-2 py-1 text-[10px] font-mono font-bold transition"
                :class="
                  card.mode === mod.key
                    ? 'bg-[#22D3EE]/20 text-[#22D3EE] border border-[#22D3EE]/50 shadow-[0_0_10px_rgba(34,211,238,0.2)]'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                "
                @click.stop="setCustomBentoMode(card.metric.recipeId, mod.key)"
              >
                {{ mod.label }}
              </button>
            </div>
          </div>

          <!-- Gráfica interactiva Apache ECharts con Glow Neón -->
          <div
            class="bento-glow-chart rounded-xl border border-white/5 bg-[#0B0F17]/70 p-2"
            @click.stop
          >
            <EpicEChart
              v-if="card.chartModel.hasData"
              :height="210"
              :option="card.chartModel.option"
              @select="handleCustomChartSelect(card.metric.recipeId, card.chartModel.legendItems, $event)"
            />
            <div
              v-else
              class="h-[130px] flex items-center justify-center text-xs font-mono text-slate-400"
            >
              Sin datos graficables para esta receta en el corte actual.
            </div>
          </div>

          <!-- Leyenda interactiva inferior (100% activa / 25% resto) + acceso a Auditoría ClickUp -->
          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-2">
            <div
              v-if="card.chartModel.legendItems.length > 0"
              class="flex flex-wrap items-center gap-1"
              @click.stop
            >
              <button
                v-for="leg in card.chartModel.legendItems.slice(0, 6)"
                :key="`bento-leg-${card.metric.recipeId}-${leg.label}`"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/[0.07] bg-[#0B0F17] px-1.5 py-0.5 text-[9.5px] font-mono transition-opacity duration-200"
                :class="
                  !card.highlightedLabel || card.highlightedLabel === leg.label
                    ? 'opacity-100 text-slate-100 border-white/20'
                    : 'opacity-30 text-slate-400'
                "
                @click.stop="toggleCustomBentoLegend(card.metric.recipeId, leg.label)"
              >
                <span class="h-1.5 w-1.5 rounded-full shrink-0" :style="{ backgroundColor: leg.color }" />
                <span class="truncate max-w-[95px]">{{ leg.label }}</span>
              </button>
            </div>
            <span v-else class="text-[10.5px] font-mono text-slate-400 truncate">
              {{ card.metric.dimensionField }}
            </span>

            <span class="text-[10.5px] font-mono text-[#22D3EE] font-bold shrink-0">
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
            class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 border-b border-white/[0.07] bg-[#0B0F17] px-4 sm:px-5 py-3 shrink-0"
          >
            <button
              v-for="(sub, sIdx) in auditModal.subMetrics"
              :key="sIdx"
              type="button"
              class="cursor-pointer rounded-xl border p-2.5 text-left transition-all duration-200"
              :class="
                auditModal.activeSubFilterLabel === sub.label
                  ? 'bg-white/[0.08]'
                  : 'border-white/[0.07] bg-[#0B0F17]/90 hover:border-white/25'
              "
              :style="
                auditModal.activeSubFilterLabel === sub.label
                  ? {
                      borderColor: activeTheme.colors.primary,
                      boxShadow: `0 0 16px ${activeTheme.colors.primary}35`
                    }
                  : {}
              "
              @click="toggleSubMetricFilter(sub)"
            >
              <div class="text-[11px] font-bold text-slate-400 truncate">
                {{ sub.label }}
              </div>
              <div class="font-mono text-base sm:text-lg font-black text-white mt-0.5 truncate">
                {{ sub.value }}
              </div>
              <div class="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                {{ sub.hint }}
              </div>
            </button>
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
    <!-- FLOATING DOCK INFERIOR (OPCIÓN 2: ESTILO IOS / SPOTIFY)              -->
    <!-- ==================================================================== -->
    <Transition
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="opacity-0 translate-y-6 scale-95"
      enter-to-class="opacity-100 translate-y-0 scale-100"
      leave-active-class="transition duration-200 ease-in"
      leave-from-class="opacity-100 translate-y-0 scale-100"
      leave-to-class="opacity-0 translate-y-6 scale-95"
    >
      <nav
        v-if="isScrolledPast"
        class="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 p-1.5 rounded-full border border-slate-700/80 bg-[#070b14]/92 backdrop-blur-2xl shadow-[0_12px_40px_rgba(0,0,0,0.85)] max-w-[95vw] overflow-x-auto custom-bento-scroll"
        role="navigation"
        aria-label="Barra flotante inferior de tópicos"
      >
        <button
          v-for="tab in FOCUS_TABS"
          :key="'dock-' + tab.key"
          type="button"
          role="tab"
          :aria-selected="activeFocusTab === tab.key"
          class="cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 whitespace-nowrap active:scale-95"
          :class="
            activeFocusTab === tab.key
              ? 'bg-cyan-400 text-slate-950 font-bold shadow-[0_0_16px_rgba(34,211,238,0.5)]'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
          "
          @click.stop="handleFocusTabChange(tab.key)"
        >
          {{ tab.label }}
        </button>

        <div class="h-4 w-px bg-slate-700/80 mx-0.5 shrink-0" aria-hidden="true" />

        <button
          type="button"
          class="cursor-pointer flex items-center justify-center h-7 w-7 rounded-full text-slate-400 hover:text-cyan-300 hover:bg-slate-800/80 transition-all shrink-0 active:scale-95"
          title="Volver al inicio del dashboard"
          @click.stop="scrollToTop"
        >
          <ArrowUp class="h-3.5 w-3.5" />
        </button>
      </nav>
    </Transition>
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

/* Canvas ECharts: tooltips y glow se definen en echartsKit.js */
.bento-chart-canvas {
  width: 100%;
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
