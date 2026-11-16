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
  ArrowUpRight,
  Layers,
  ShieldAlert,
  RotateCcw,
  Folder,
  Pin,
  PinOff,
  Sparkles,
  Trash2,
  Info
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
}

function handleKeyDown(e) {
  if (e.key === 'Escape') {
    if (auditModal.isOpen) {
      closeAuditModal()
    } else if (isThemeMenuOpen.value) {
      isThemeMenuOpen.value = false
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

  return {
    hasData: true,
    option: buildEChartOption({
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
    auditModal.kpiTag = 'KPI 01 · Avance General'
    auditModal.title = 'Avance General del Sprint'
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
        hint: 'Cerradas y certificadas',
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
    auditModal.kpiTag = 'KPI 02 · Listo para Entregar y Estado del Trabajo'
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
          ? 'MR sin datos'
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
  } else if (kind === 'kpi04') {
    auditModal.kpiKey = 'kpi04'
    auditModal.baseTasks = kpi02View.value.allTasks
    if (isHoursModeActive.value) {
      auditModal.kpiTag = 'KPI 04 · Horas Invertidas (App Web)'
      auditModal.title = 'Horas Invertidas y Consolidación Padre / Subtareas'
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
    } else {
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
      if (!payload.subFilterLabel && kpi04View.value.combinedAlertTasks.length > 0) {
        auditModal.activeSubFilterLabel = 'Frenos y Críticas'
        auditModal.filteredSubsetTasks = kpi04View.value.combinedAlertTasks
      }
    }
    if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      }
    }
  } else if (kind === 'kpi05') {
    const selectedPill = payload.pill || null
    auditModal.kpiKey = 'kpi05'
    auditModal.kpiTag = 'KPI 05 · ¿En qué se trabaja?'
    auditModal.title = selectedPill
      ? `Tipo Agile: ${selectedPill.label}`
      : '¿En qué se trabaja? — Nomenclatura Agile Estándar'
    auditModal.currentValueBadge = selectedPill
      ? `${selectedPill.count} (${fmtNum(selectedPill.pct)}%)`
      : `${kpi05View.value.totalCount} filas del Sprint`
    auditModal.accentHex = selectedPill
      ? resolvePillThemeColor(selectedPill.key, selectedPill.borderHex)
      : theme.primary
    auditModal.explanation =
      'Clasifica el universo del Sprint bajo las 4 categorías oficiales de Nomenclatura Agile Estándar: Historia de Usuario, Épica / Hito, Tarea Técnica y Bug / Error.'
    auditModal.subMetrics = kpi05View.value.pills.map((p) => ({
      label: p.label,
      value: `${p.count} (${fmtNum(p.pct)}%)`,
      hint: 'Filtrar este tipo Agile',
      tasks: p.tasks
    }))
    auditModal.baseTasks = kpi05View.value.pills.flatMap((p) => p.tasks)
    // Regla Paso 16: mantenemos selectedType = 'ALL' desbloqueado y pre-filtramos vía subset
    if (selectedPill) {
      auditModal.activeSubFilterLabel = selectedPill.label
      auditModal.filteredSubsetTasks = selectedPill.tasks
    }
  } else if (kind === 'kpi06') {
    const dev = payload.developer || null
    const isUnassignedCard = Boolean(payload.unassignedOnly)
    auditModal.kpiKey = 'kpi06'
    auditModal.kpiTag = 'KPI 06 · Ritmo por Persona'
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
    <!-- 1. BARRA DE CONTROL EJECUTIVA (PESTAÑAS DE FOCO, CORTE WEB Y TEMAS)  -->
    <!-- ==================================================================== -->
    <div
      class="flex flex-col xl:flex-row xl:items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#070A0F]/90 px-3.5 py-2.5 shadow-inner transition-all duration-300 ease-out"
    >
      <!-- Izquierda: Pestañas de Foco (Panel Completo por defecto) + Corte App Web -->
      <div class="flex items-center gap-2 flex-wrap" @click.stop>
        <div
          class="inline-flex items-center rounded-xl border border-white/[0.07] bg-[#0B0F17] p-1 gap-1 flex-wrap"
          role="tablist"
          aria-label="Vistas del Dashboard Bento"
        >
          <button
            v-for="tab in FOCUS_TABS"
            :key="tab.key"
            type="button"
            role="tab"
            :aria-selected="activeFocusTab === tab.key"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition-all duration-300 ease-out"
            :class="
              activeFocusTab === tab.key
                ? 'text-[#070A0F] shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
            "
            :style="
              activeFocusTab === tab.key
                ? {
                    backgroundColor: activeTheme.colors.primary,
                    boxShadow: `0 0 16px ${activeTheme.colors.primary}66`
                  }
                : {}
            "
            @click.stop="activeFocusTab = tab.key"
          >
            {{ tab.label }}
          </button>
        </div>

        <!-- Filtro exclusivo de Rango de Fechas / Corte Mensual (SOLO App Web) -->
        <div
          v-if="isWebSquadContext"
          class="flex items-center gap-2 flex-wrap rounded-xl border px-2.5 py-1 text-xs bg-[#0B0F17]/90 transition-all duration-300 ease-out"
          :style="{ borderColor: `${activeTheme.colors.primary}55` }"
          @click.stop
        >
          <span
            class="inline-flex items-center gap-1 font-mono text-[11px] font-bold"
            :style="{ color: activeTheme.colors.primary }"
          >
            <Calendar class="h-3.5 w-3.5" />
            Corte Web:
          </span>

          <select
            v-model="selectedMonthCutoff"
            class="cursor-pointer rounded-lg border border-white/[0.07] bg-[#070A0F] px-2 py-1 text-[11px] font-mono text-white focus:outline-none"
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
            class="rounded-lg border border-white/[0.07] bg-[#070A0F] px-2 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none"
            title="Fecha inicial"
          />
          <span class="text-slate-500 font-mono text-[10px]">→</span>
          <input
            v-model="dateFilterTo"
            type="date"
            class="rounded-lg border border-white/[0.07] bg-[#070A0F] px-2 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none"
            title="Fecha final"
          />

          <button
            v-if="hasActiveDateFilter"
            type="button"
            class="cursor-pointer rounded-md border border-rose-400/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-mono font-bold text-rose-300 hover:bg-rose-500/25 transition-all duration-300 ease-out"
            @click.stop="clearDateWindowFilter"
          >
            Limpiar
          </button>
        </div>
      </div>

      <!-- Derecha: Contador vivo + Selector Reactivo de Temas Visuales -->
      <div class="flex items-center justify-between sm:justify-end gap-2.5 flex-wrap" @click.stop>
        <span class="text-[11px] font-mono text-slate-400">
          Universo entregable: <strong class="text-white">{{ totalDeliverableTasks }}</strong> tareas CSV
        </span>

        <div ref="themeMenuRef" class="relative">
          <button
            type="button"
            class="cursor-pointer inline-flex items-center gap-2 rounded-xl border bg-[#0B0F17] px-3 py-1.5 text-xs font-bold text-white transition-all duration-300 ease-out"
            :style="{
              borderColor: `${activeTheme.colors.primary}66`,
              boxShadow: `0 0 14px ${activeTheme.colors.primary}22`
            }"
            @click.stop="isThemeMenuOpen = !isThemeMenuOpen"
          >
            <span class="flex items-center gap-1">
              <span
                v-for="(hex, idx) in activeTheme.swatches"
                :key="idx"
                class="h-2.5 w-2.5 rounded-full transition-all duration-300"
                :style="{ backgroundColor: hex, boxShadow: `0 0 6px ${hex}` }"
              />
            </span>
            <span>{{ activeTheme.name }}</span>
            <ChevronDown
              class="h-3.5 w-3.5 text-slate-400 transition-transform duration-300"
              :class="{ 'rotate-180': isThemeMenuOpen }"
            />
          </button>

          <div
            v-if="isThemeMenuOpen"
            class="absolute right-0 mt-1.5 z-50 w-52 rounded-xl border border-white/15 bg-[#070A0F]/95 p-1.5 shadow-2xl backdrop-blur-xl"
          >
            <button
              v-for="themeOpt in THEME_LIST"
              :key="themeOpt.key"
              type="button"
              class="cursor-pointer w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold transition-all duration-200"
              :class="
                activeThemeKey === themeOpt.key
                  ? 'bg-white/10 text-white'
                  : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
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
    <!-- 2. FILA SUPERIOR — 4 CAJAS OFICIALES (KPI 01, KPI 02, KPI 03, KPI 04)-->
    <!-- ==================================================================== -->
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
      <!-- CAJA 1: KPI 01 — Avance General (%) -->
      <article
        role="button"
        tabindex="0"
        class="bento-neon-card group cursor-pointer rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col justify-between"
        @click="openKpiModal('kpi01')"
        @keydown.enter="openKpiModal('kpi01')"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
            <Gauge class="h-4 w-4 transition-colors duration-300" :style="{ color: activeTheme.colors.primary }" />
            Avance General
          </span>
          <span
            class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold inline-flex items-center gap-0.5 transition-all duration-300"
            :style="{
              borderColor: `${activeTheme.colors.primary}44`,
              backgroundColor: `${activeTheme.colors.primary}14`,
              color: activeTheme.colors.primary
            }"
          >
            KPI 01
            <ArrowUpRight class="h-3 w-3" />
          </span>
        </div>

        <div class="my-2.5 flex items-baseline gap-2">
          <span class="font-mono text-3xl sm:text-4xl font-black tracking-tight text-white">
            {{ fmtNum(kpi01View.weightedPct) }}%
          </span>
          <span class="text-xs font-medium text-slate-400">del Sprint</span>
        </div>

        <div class="space-y-2">
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              class="h-full rounded-full transition-all duration-300 ease-out"
              :style="{
                width: `${Math.min(100, Math.max(0, kpi01View.weightedPct))}%`,
                backgroundColor: activeTheme.colors.primary,
                boxShadow: `0 0 10px ${activeTheme.colors.primary}99`
              }"
            />
          </div>
          <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
            <span class="rounded bg-white/[0.04] border border-white/5 px-2 py-0.5 text-slate-300">
              Mediana: <strong class="text-white">{{ fmtNum(kpi01View.medianPct) }}%</strong>
            </span>
            <button
              type="button"
              class="cursor-pointer rounded bg-white/[0.04] border border-white/[0.07] hover:border-white/30 px-2 py-0.5 text-slate-300 transition"
              @click.stop="openKpiModal('kpi01', { subFilterLabel: 'Activas (> 0%)' })"
            >
              Activas: <strong class="text-white">{{ kpi01View.activeCount }}/{{ kpi01View.totalCount }}</strong>
            </button>
          </div>
        </div>
      </article>

      <!-- CAJA 2: KPI 02 — Listo para Entregar (% y Cant.) -->
      <article
        role="button"
        tabindex="0"
        class="bento-neon-card group cursor-pointer rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col justify-between"
        @click="openKpiModal('kpi02')"
        @keydown.enter="openKpiModal('kpi02')"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
            <CheckCircle2 class="h-4 w-4 transition-colors duration-300" :style="{ color: activeTheme.colors.success }" />
            Listo para Entregar
          </span>

          <div class="flex items-center gap-1.5" @click.stop>
            <span
              class="rounded-md border px-1.5 py-0.5 text-[9.5px] font-mono font-bold"
              :style="{
                borderColor: `${activeTheme.colors.success}44`,
                backgroundColor: `${activeTheme.colors.success}14`,
                color: activeTheme.colors.success
              }"
            >
              KPI 02
            </span>
            <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[10px] font-mono">
              <button
                type="button"
                class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.kpi02Card === 'pct' ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
                :style="unitModes.kpi02Card === 'pct' ? { backgroundColor: activeTheme.colors.success } : {}"
                @click.stop="unitModes.kpi02Card = 'pct'"
              >
                %
              </button>
              <button
                type="button"
                class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.kpi02Card === 'count' ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
                :style="unitModes.kpi02Card === 'count' ? { backgroundColor: activeTheme.colors.success } : {}"
                @click.stop="unitModes.kpi02Card = 'count'"
              >
                Cant.
              </button>
            </div>
          </div>
        </div>

        <div class="my-2.5 flex items-baseline gap-2">
          <span
            class="font-mono text-3xl sm:text-4xl font-black tracking-tight transition-colors duration-300"
            :style="{ color: activeTheme.colors.success }"
          >
            {{
              unitModes.kpi02Card === 'pct'
                ? `${fmtNum(kpi02View.readyPct)}%`
                : `${kpi02View.readyCount}/${kpi02View.totalCount}`
            }}
          </span>
          <span class="text-xs font-medium text-slate-400">
            {{
              unitModes.kpi02Card === 'pct'
                ? `${kpi02View.readyCount} de ${kpi02View.totalCount} tareas`
                : `${fmtNum(kpi02View.readyPct)}% en recta final`
            }}
          </span>
        </div>

        <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
          <button
            type="button"
            class="cursor-pointer rounded border px-2 py-0.5 transition hover:brightness-125"
            :style="{
              borderColor: `${activeTheme.colors.success}44`,
              backgroundColor: `${activeTheme.colors.success}16`,
              color: activeTheme.colors.success
            }"
            @click.stop="openKpiModal('kpi02', { subFilterLabel: 'Aprobadas (100%)' })"
          >
            Aprobadas: <strong>{{ kpi02View.approvedCount }}</strong>
          </button>
          <button
            type="button"
            class="cursor-pointer rounded bg-white/[0.04] border border-white/[0.07] hover:border-white/30 px-2 py-0.5 text-slate-300 transition"
            @click.stop="openKpiModal('kpi02', { subFilterLabel: 'Listo QA / PR Aprobado' })"
          >
            QA / PR: <strong class="text-white">{{ kpi02View.qaAndPrCount }}</strong>
          </button>
        </div>
      </article>

      <!-- CAJA 3: KPI 03 — Tiempos de Espera (Días) + CANDADO MR SIN DATOS -->
      <article
        role="button"
        tabindex="0"
        class="bento-neon-card group cursor-pointer rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col justify-between"
        @click="openKpiModal('kpi03')"
        @keydown.enter="openKpiModal('kpi03')"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
            <Clock class="h-4 w-4 transition-colors duration-300" :style="{ color: activeTheme.colors.warning }" />
            Tiempos de Espera
          </span>

          <div class="flex items-center gap-1.5" @click.stop>
            <span
              class="rounded-md border px-1.5 py-0.5 text-[9.5px] font-mono font-bold"
              :style="{
                borderColor: `${activeTheme.colors.warning}44`,
                backgroundColor: `${activeTheme.colors.warning}14`,
                color: activeTheme.colors.warning
              }"
            >
              KPI 03
            </span>
            <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[10px] font-mono">
              <button
                v-for="uOpt in [{ k: 'days', l: 'Días' }, { k: 'count', l: 'Cant.' }, { k: 'pct', l: '%' }]"
                :key="uOpt.k"
                type="button"
                class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.kpi03Card === uOpt.k ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
                :style="unitModes.kpi03Card === uOpt.k ? { backgroundColor: activeTheme.colors.warning } : {}"
                @click.stop="unitModes.kpi03Card = uOpt.k"
              >
                {{ uOpt.l }}
              </button>
            </div>
          </div>
        </div>

        <div class="my-2.5 flex items-baseline gap-2">
          <span class="font-mono text-3xl sm:text-4xl font-black tracking-tight text-white">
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
          <span class="text-xs font-medium text-slate-400">
            {{ unitModes.kpi03Card === 'days' ? 'espera media' : 'en Rev. / PR / QA' }}
          </span>
        </div>

        <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
          <button
            type="button"
            class="cursor-pointer rounded bg-white/[0.04] border border-white/[0.07] hover:border-white/30 px-2 py-0.5 text-slate-300 transition"
            @click.stop="openKpiModal('kpi03', { subFilterLabel: 'En cola' })"
          >
            En cola: <strong class="text-white">{{ kpi03View.totalWaitingCount }}</strong>
          </button>

          <!-- CANDADO OBLIGATORIO: Si mrCoverageStatus === 'SIN_DATOS_CSV' -> 'MR sin datos' (JAMÁS 'MR al 100%') -->
          <span
            v-if="kpi03View.isMrDataMissing"
            class="rounded px-2 py-0.5 border border-amber-400/40 bg-amber-500/12 text-amber-300 font-bold"
            title="La columna Aprobador MR (users) viene vacía en este corte CSV"
          >
            MR sin datos
          </span>
          <button
            v-else
            type="button"
            class="cursor-pointer rounded px-2 py-0.5 border transition hover:brightness-125"
            :class="
              kpi03View.inReviewWithoutApproverCount > 0
                ? 'border-amber-400/40 bg-amber-400/10 text-amber-300 font-bold'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            "
            @click.stop="openKpiModal('kpi03', { subFilterLabel: 'Aprobador MR' })"
          >
            {{
              kpi03View.inReviewWithoutApproverCount > 0
                ? `Sin MR: ${kpi03View.inReviewWithoutApproverCount}`
                : `MR cubierto (${fmtNum(kpi03View.mrCoveragePercent)}%)`
            }}
          </button>
        </div>
      </article>

      <!-- CAJA 4: KPI 04 — Horas Invertidas (SOLO App Web) | Frenos y Urgencias (Resto Squads) -->
      <article
        role="button"
        tabindex="0"
        class="bento-neon-card group cursor-pointer rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col justify-between"
        @click="openKpiModal('kpi04')"
        @keydown.enter="openKpiModal('kpi04')"
      >
        <template v-if="isHoursModeActive">
          <div class="flex items-center justify-between gap-2">
            <span class="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
              <Clock class="h-4 w-4" :style="{ color: activeTheme.colors.primary }" />
              Horas Invertidas
            </span>
            <div class="flex items-center gap-1">
              <span
                class="rounded-md border px-1.5 py-0.5 text-[9.5px] font-mono font-bold"
                :style="{
                  borderColor: `${activeTheme.colors.primary}44`,
                  backgroundColor: `${activeTheme.colors.primary}14`,
                  color: activeTheme.colors.primary
                }"
              >
                KPI 04
              </span>
              <span
                class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold"
                :style="{
                  borderColor: `${activeTheme.colors.secondary}55`,
                  backgroundColor: `${activeTheme.colors.secondary}18`,
                  color: activeTheme.colors.secondary
                }"
              >
                App Web
              </span>
            </div>
          </div>

          <div class="my-2.5 flex items-baseline gap-2">
            <span
              class="font-mono text-3xl sm:text-4xl font-black tracking-tight"
              :style="{ color: activeTheme.colors.primary }"
            >
              {{ kpi04View.totalHoursFormatted }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
            <span class="rounded bg-white/[0.04] border border-white/5 px-2 py-0.5 text-slate-300">
              Prom: <strong class="text-white">{{ kpi04View.avgHoursPerTaskFormatted }}</strong>
            </span>
            <button
              type="button"
              class="cursor-pointer rounded border px-2 py-0.5 transition hover:brightness-125"
              :style="{
                borderColor: `${activeTheme.colors.success}44`,
                backgroundColor: `${activeTheme.colors.success}16`,
                color: activeTheme.colors.success
              }"
              @click.stop="openKpiModal('kpi04', { subFilterLabel: 'Horas en Listas' })"
            >
              En listas: <strong>{{ fmtNum(kpi04View.readyHoursPct) }}%</strong>
            </button>
          </div>
        </template>

        <template v-else>
          <div class="flex items-center justify-between gap-2">
            <span class="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
              <ShieldAlert class="h-4 w-4" :style="{ color: activeTheme.colors.danger }" />
              Frenos y Urgencias
            </span>

            <div class="flex items-center gap-1.5" @click.stop>
              <span
                class="rounded-md border px-1.5 py-0.5 text-[9.5px] font-mono font-bold"
                :style="{
                  borderColor: `${activeTheme.colors.danger}44`,
                  backgroundColor: `${activeTheme.colors.danger}14`,
                  color: activeTheme.colors.danger
                }"
              >
                KPI 04
              </span>
              <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[10px] font-mono">
                <button
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
                  :class="unitModes.kpi04Card === 'pct' ? 'text-white' : 'text-slate-400 hover:text-white'"
                  :style="unitModes.kpi04Card === 'pct' ? { backgroundColor: activeTheme.colors.danger } : {}"
                  @click.stop="unitModes.kpi04Card = 'pct'"
                >
                  %
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
                  :class="unitModes.kpi04Card === 'count' ? 'text-white' : 'text-slate-400 hover:text-white'"
                  :style="unitModes.kpi04Card === 'count' ? { backgroundColor: activeTheme.colors.danger } : {}"
                  @click.stop="unitModes.kpi04Card = 'count'"
                >
                  Cant.
                </button>
              </div>
            </div>
          </div>

          <div class="my-2.5 flex items-baseline gap-2">
            <span
              class="font-mono text-3xl sm:text-4xl font-black tracking-tight transition-colors duration-300"
              :style="{
                color: kpi04View.stoppedCount > 0 ? activeTheme.colors.danger : activeTheme.colors.success
              }"
            >
              {{
                unitModes.kpi04Card === 'pct'
                  ? `${fmtNum(kpi04View.stoppedPct)}%`
                  : `${kpi04View.stoppedCount}`
              }}
            </span>
            <span class="text-xs font-medium text-slate-400">
              {{
                unitModes.kpi04Card === 'pct'
                  ? 'tareas detenidas'
                  : `de ${totalDeliverableTasks} detenidas`
              }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
            <button
              type="button"
              class="cursor-pointer rounded bg-rose-500/10 border border-rose-500/30 hover:border-rose-400 px-2 py-0.5 text-rose-300 transition"
              @click.stop="openKpiModal('kpi04', { subFilterLabel: 'Bloq. / Rechazadas' })"
            >
              Bloq./Rech.: <strong>{{ kpi04View.blockedOrRejectedCount }}</strong>
            </button>
            <button
              type="button"
              class="cursor-pointer rounded bg-amber-500/10 border border-amber-500/30 hover:border-amber-400 px-2 py-0.5 text-amber-300 transition"
              @click.stop="openKpiModal('kpi04', { subFilterLabel: 'Prioridad Crítica' })"
            >
              Críticas: <strong>{{ kpi04View.criticalPriorityCount }}</strong>
            </button>
          </div>
        </template>
      </article>
    </div>

    <!-- ==================================================================== -->
    <!-- 3. CUERPO PRINCIPAL SIN HUECOS VACÍOS                                -->
    <!--    Izquierda (8 cols): KPI 02 Estado del Trabajo + KPI 05 Tipos      -->
    <!--    Derecha (4 cols 100% altura): KPI 06 Ritmo por Persona            -->
    <!-- ==================================================================== -->
    <div
      v-if="activeFocusTab !== 'complexity'"
      class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch transition-all duration-300 ease-out"
    >
      <!-- COLUMNA IZQUIERDA (8 cols en Panel Completo, 12 cols en Panorama) -->
      <div
        v-if="activeFocusTab !== 'team'"
        class="flex flex-col gap-4 h-full"
        :class="activeFocusTab === 'all' ? 'lg:col-span-8' : 'lg:col-span-12'"
      >
        <!-- KPI 02: ESTADO DEL TRABAJO (9 Estados ClickUp + Checkboxes + Leyenda Filtro 100%/25%) -->
        <section
          role="button"
          tabindex="0"
          class="bento-neon-card flex-1 cursor-pointer rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 sm:p-5 flex flex-col justify-between transition-all duration-300 ease-out"
          @click="openKpiModal('kpi02')"
          @keydown.enter="openKpiModal('kpi02')"
        >
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.07] pb-3 mb-4">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <span
                  class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold"
                  :style="{
                    borderColor: `${activeTheme.colors.primary}44`,
                    backgroundColor: `${activeTheme.colors.primary}14`,
                    color: activeTheme.colors.primary
                  }"
                >
                  KPI 02
                </span>
                <h3 class="text-base sm:text-lg font-extrabold text-white">
                  Estado del Trabajo
                </h3>
                <span class="rounded-full border border-white/[0.07] bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-mono font-bold text-slate-300">
                  {{ kpi02View.totalCount }} tareas
                </span>
              </div>
              <p class="text-xs text-slate-400 mt-0.5">
                9 estados reales de ClickUp · Toca un estado (lista, leyenda o gráfica) para filtrar al 100% / 25% · ↗ audita las tareas · los checks suman o restan series
              </p>
            </div>

            <div class="flex items-center gap-2 flex-wrap" @click.stop>
              <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[11px] font-mono">
                <button
                  type="button"
                  class="cursor-pointer rounded-md px-2 py-1 font-bold transition-all duration-300 ease-out"
                  :class="unitModes.workStateChart === 'pct' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'"
                  @click.stop="unitModes.workStateChart = 'pct'"
                >
                  %
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-md px-2 py-1 font-bold transition-all duration-300 ease-out"
                  :class="unitModes.workStateChart === 'count' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'"
                  @click.stop="unitModes.workStateChart = 'count'"
                >
                  Cantidad
                </button>
              </div>

              <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[11px]">
                <button
                  v-for="opt in CHART_SWITCH_OPTIONS"
                  :key="`ws-${opt.type}`"
                  type="button"
                  class="cursor-pointer rounded-md px-2.5 py-1 font-bold transition-all duration-300 ease-out"
                  :class="chartTypes.workState === opt.type ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
                  :style="
                    chartTypes.workState === opt.type
                      ? {
                          backgroundColor: activeTheme.colors.primary,
                          boxShadow: `0 0 12px ${activeTheme.colors.primary}66`
                        }
                      : {}
                  "
                  @click.stop="chartTypes.workState = opt.type"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-12 gap-4 items-center flex-1">
            <!-- Gráfica Interactiva + Leyenda Inferior Sombreado Filtro (7/12) -->
            <div class="md:col-span-7 flex flex-col justify-between gap-2 min-h-[265px]" @click.stop>
              <div class="flex-1 flex items-center justify-center">
                <EpicEChart
                  v-if="workStateChartConfig.hasData"
                  :height="255"
                  class="bento-chart-canvas"
                  :option="workStateChartConfig.option"
                  @select="handleChartSelect('workState', workStateLegendItems, $event)"
                />
                <div
                  v-else
                  class="w-full rounded-xl border border-dashed border-white/[0.07] bg-[#070A0F]/60 py-12 text-center text-xs font-mono text-slate-400"
                >
                  Carga un CSV de ClickUp para visualizar los estados reales del Sprint
                </div>
              </div>

              <!-- Leyenda Inferior Interactiva con Sombreado Tipo Filtro (100% activa / 25% resto) -->
              <div
                v-if="workStateLegendItems.length > 0"
                class="flex items-center justify-between gap-1.5 flex-wrap border-t border-white/[0.07] pt-2"
              >
                <div class="flex items-center gap-1 flex-wrap">
                  <button
                    v-for="item in workStateLegendItems"
                    :key="`wsl-${item.id}`"
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[10px] font-mono font-semibold transition-all duration-300 ease-out"
                    :class="
                      !legendHighlights.workState || legendHighlights.workState === item.id
                        ? 'border-white/20 bg-white/[0.06] text-white opacity-100'
                        : 'border-white/5 bg-transparent text-slate-400 opacity-25'
                    "
                    :style="
                      legendHighlights.workState === item.id
                        ? {
                            borderColor: `${item.color}99`,
                            boxShadow: `0 0 10px ${item.color}44`
                          }
                        : {}
                    "
                    :title="`Filtrar visualmente ${item.fullLabel}`"
                    @click.stop="toggleLegendFilter('workState', item.id)"
                  >
                    <span
                      class="h-2 w-2 rounded-full shrink-0"
                      :style="{ backgroundColor: item.color, boxShadow: `0 0 6px ${item.color}` }"
                    />
                    <span>{{ item.label }}</span>
                  </button>
                </div>

                <button
                  v-if="legendHighlights.workState"
                  type="button"
                  class="cursor-pointer text-[10px] font-mono font-bold hover:underline shrink-0"
                  :style="{ color: activeTheme.colors.primary }"
                  @click.stop="clearLegendFilter('workState')"
                >
                  100% todas
                </button>
              </div>
            </div>

            <!-- Tabla Lateral Interactiva de los 9 Estados de ClickUp (5/12) -->
            <div
              class="md:col-span-5 rounded-xl border border-white/[0.07] bg-[#070A0F]/85 overflow-hidden flex flex-col"
              @click.stop
            >
              <div class="flex items-center justify-between border-b border-white/[0.07] bg-white/[0.03] px-3 py-2">
                <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                  Estados ClickUp ({{ kpi02View.statuses.length - hiddenWorkStatusKeys.length }}/{{ kpi02View.statuses.length }})
                </span>
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[10px] font-mono font-bold text-slate-200 hover:bg-white/15 transition"
                  :style="
                    hiddenWorkStatusKeys.length > 0 || legendHighlights.workState
                      ? {
                          borderColor: `${activeTheme.colors.primary}66`,
                          color: activeTheme.colors.primary
                        }
                      : {}
                  "
                  @click.stop="resetWorkStatusSeries"
                >
                  <RotateCcw class="h-2.5 w-2.5" />
                  <span>Todos / Reset</span>
                </button>
              </div>

              <div class="max-h-[235px] overflow-y-auto custom-bento-scroll divide-y divide-white/5">
                <div
                  v-for="st in kpi02View.statuses"
                  :key="st.key"
                  class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs transition-all duration-300 ease-out hover:bg-white/[0.04]"
                  :class="[
                    !isWorkStatusVisible(st.key)
                      ? 'opacity-40'
                      : legendHighlights.workState && legendHighlights.workState !== st.key
                        ? 'opacity-30'
                        : 'opacity-100',
                    legendHighlights.workState === st.key ? 'bg-white/[0.07]' : ''
                  ]"
                  :style="
                    legendHighlights.workState === st.key
                      ? { boxShadow: `inset 2px 0 0 ${resolveStatusThemeColor(st.key)}` }
                      : {}
                  "
                >
                  <!-- Checkbox en vivo para sumar o restar estado del gráfico -->
                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-2 shrink-0 py-0.5"
                    :title="isWorkStatusVisible(st.key) ? `Ocultar ${st.label}` : `Mostrar ${st.label}`"
                    @click.stop="toggleWorkStatusSeries(st.key)"
                  >
                    <span
                      class="flex h-4 w-4 items-center justify-center rounded border transition-all duration-200"
                      :style="
                        isWorkStatusVisible(st.key)
                          ? {
                              borderColor: resolveStatusThemeColor(st.key),
                              backgroundColor: `${resolveStatusThemeColor(st.key)}28`
                            }
                          : { borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'transparent' }
                      "
                    >
                      <Check
                        v-if="isWorkStatusVisible(st.key)"
                        class="h-2.5 w-2.5"
                        :style="{ color: resolveStatusThemeColor(st.key) }"
                      />
                    </span>
                    <span
                      class="h-2 w-2 rounded-full shrink-0"
                      :style="{
                        backgroundColor: resolveStatusThemeColor(st.key),
                        boxShadow: `0 0 8px ${resolveStatusThemeColor(st.key)}`
                      }"
                    />
                  </button>

                  <!-- Clic en la fila = filtro dinámico (100% / 25%) sobre la gráfica; ↗ abre la auditoría -->
                  <button
                    type="button"
                    class="cursor-pointer flex-1 flex items-center justify-between gap-2 min-w-0 text-left py-0.5"
                    :title="`Filtrar la gráfica por ${st.label}`"
                    :aria-pressed="legendHighlights.workState === st.key"
                    @click.stop="selectWorkStatusFilter(st.key)"
                  >
                    <span
                      class="font-semibold truncate transition-colors"
                      :class="legendHighlights.workState === st.key ? 'text-white' : 'text-slate-200 hover:text-white'"
                    >
                      {{ st.label }}
                    </span>
                    <span class="font-mono text-[11px] shrink-0 flex items-center gap-2">
                      <strong class="text-white">{{ st.count }}</strong>
                      <span class="text-slate-400 w-11 text-right">{{ fmtNum(st.pct) }}%</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer shrink-0 rounded-md p-1 text-slate-500 transition hover:bg-white/10 hover:text-white"
                    :title="`Auditar tareas en ${st.label}`"
                    @click.stop="openKpiModal('kpi02', { statusItem: st })"
                  >
                    <ArrowUpRight class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div class="flex items-center justify-between border-t border-white/[0.07] bg-white/[0.03] px-3 py-1.5 font-mono text-[11px] font-bold text-white">
                <span>Universo Entregable</span>
                <span>
                  {{ kpi02View.totalCount }} ·
                  <span :style="{ color: activeTheme.colors.success }">
                    {{ kpi02View.totalCount > 0 ? '100%' : '0%' }}
                  </span>
                </span>
              </div>
            </div>
          </div>
        </section>

        <!-- KPI 05: ¿EN QUÉ SE TRABAJA? (4 Píldoras Agile Estándar con Cant. (%) centrado) -->
        <section
          class="bento-neon-card rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 sm:p-5 space-y-3 transition-all duration-300 ease-out"
        >
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div
              role="button"
              tabindex="0"
              class="cursor-pointer flex items-center gap-2 hover:opacity-90 flex-wrap"
              @click="openKpiModal('kpi05')"
              @keydown.enter="openKpiModal('kpi05')"
            >
              <span
                class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold"
                :style="{
                  borderColor: `${activeTheme.colors.primary}44`,
                  backgroundColor: `${activeTheme.colors.primary}14`,
                  color: activeTheme.colors.primary
                }"
              >
                KPI 05
              </span>
              <Layers class="h-4 w-4 transition-colors duration-300" :style="{ color: activeTheme.colors.primary }" />
              <h3 class="text-sm sm:text-base font-extrabold text-white">
                ¿En qué se trabaja?
              </h3>
              <span class="text-xs text-slate-400 hidden sm:inline">
                · Nomenclatura Agile Estándar
              </span>
            </div>

            <div
              class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[11px] font-mono"
              @click.stop
            >
              <button
                type="button"
                class="cursor-pointer rounded-md px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.kpi05Pills === 'count' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'"
                @click.stop="unitModes.kpi05Pills = 'count'"
              >
                Cantidad
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-md px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.kpi05Pills === 'pct' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'"
                @click.stop="unitModes.kpi05Pills = 'pct'"
              >
                %
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <button
              v-for="pill in kpi05View.pills"
              :key="pill.key"
              type="button"
              class="group cursor-pointer rounded-2xl bg-[#070A0F]/90 px-3.5 py-3.5 text-center transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col items-center justify-center gap-1.5"
              :style="{
                border: `1.5px solid ${resolvePillThemeColor(pill.key, pill.borderHex)}75`,
                boxShadow: `0 0 18px ${resolvePillThemeColor(pill.key, pill.borderHex)}24`
              }"
              @click.stop="openKpiModal('kpi05', { pill })"
            >
              <div class="flex items-center justify-center gap-1.5 w-full">
                <span class="text-xs font-extrabold text-white truncate">
                  {{ pill.label }}
                </span>
                <ArrowUpRight
                  class="h-3.5 w-3.5 shrink-0 opacity-75 group-hover:opacity-100 transition"
                  :style="{ color: resolvePillThemeColor(pill.key, pill.borderHex) }"
                />
              </div>

              <!-- Cant. (%) centrado en línea protagonista -->
              <div class="flex items-baseline justify-center gap-1.5 leading-none pt-0.5">
                <span
                  class="font-mono text-2xl sm:text-3xl font-black tracking-tight transition-colors duration-300"
                  :style="{ color: resolvePillThemeColor(pill.key, pill.borderHex) }"
                >
                  {{ unitModes.kpi05Pills === 'count' ? pill.count : `${fmtNum(pill.pct)}%` }}
                </span>
                <span class="font-mono text-xs sm:text-sm font-bold text-slate-300">
                  {{ unitModes.kpi05Pills === 'count' ? `(${fmtNum(pill.pct)}%)` : `(${pill.count})` }}
                </span>
              </div>
            </button>
          </div>
        </section>
      </div>

      <!-- COLUMNA DERECHA VERTICAL: KPI 06 RITMO POR PERSONA (ESTIRADA AL 100% DE ALTURA) -->
      <aside
        v-if="activeFocusTab === 'all' || activeFocusTab === 'team'"
        class="bento-neon-card rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 sm:p-5 h-full flex flex-col justify-between gap-3.5 transition-all duration-300 ease-out"
        :class="activeFocusTab === 'team' ? 'lg:col-span-12' : 'lg:col-span-4'"
      >
        <div class="flex items-center justify-between gap-2 border-b border-white/[0.07] pb-3 flex-wrap shrink-0">
          <div
            role="button"
            tabindex="0"
            class="cursor-pointer flex items-center gap-2 hover:opacity-90"
            @click="openKpiModal('kpi06')"
            @keydown.enter="openKpiModal('kpi06')"
          >
            <span
              class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold"
              :style="{
                borderColor: `${activeTheme.colors.primary}44`,
                backgroundColor: `${activeTheme.colors.primary}14`,
                color: activeTheme.colors.primary
              }"
            >
              KPI 06
            </span>
            <Users class="h-4 w-4 transition-colors duration-300" :style="{ color: activeTheme.colors.primary }" />
            <div>
              <h3 class="text-sm sm:text-base font-extrabold text-white leading-tight">
                Ritmo por Persona
              </h3>
              <p class="text-[11px] text-slate-400">
                {{ kpi06View.developers.length }} integrantes activos
              </p>
            </div>
          </div>

          <div
            class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[10px] font-mono"
            @click.stop
          >
            <button
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.devColumn === 'pct' ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.devColumn === 'pct' ? { backgroundColor: activeTheme.colors.primary } : {}"
              @click.stop="unitModes.devColumn = 'pct'"
            >
              %
            </button>
            <button
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.devColumn === 'count' ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.devColumn === 'count' ? { backgroundColor: activeTheme.colors.primary } : {}"
              @click.stop="unitModes.devColumn = 'count'"
            >
              Cant.
            </button>
            <button
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.devColumn === 'days' ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.devColumn === 'days' ? { backgroundColor: activeTheme.colors.primary } : {}"
              @click.stop="unitModes.devColumn = 'days'"
            >
              Días
            </button>
            <!-- Horas EXCLUSIVAMENTE en App Web -->
            <button
              v-if="isHoursModeActive"
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.devColumn === 'hours' ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.devColumn === 'hours' ? { backgroundColor: activeTheme.colors.primary } : {}"
              @click.stop="unitModes.devColumn = 'hours'"
            >
              Horas
            </button>
          </div>
        </div>

        <div
          v-if="kpi06View.developers.length > 0"
          class="flex-1"
          :class="
            activeFocusTab === 'team'
              ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3'
              : 'space-y-2.5 max-h-[445px] overflow-y-auto pr-1 custom-bento-scroll'
          "
        >
          <div
            v-for="dev in kpi06View.developers"
            :key="dev.key"
            role="button"
            tabindex="0"
            class="group cursor-pointer rounded-xl border border-white/[0.07] bg-[#070A0F]/90 p-3 transition-all duration-300 ease-out hover:bg-[#070A0F]"
            @click.stop="openKpiModal('kpi06', { developer: dev })"
            @keydown.enter.stop="openKpiModal('kpi06', { developer: dev })"
          >
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <div class="flex items-center gap-2 min-w-0">
                <span
                  class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] font-mono text-[11px] font-bold text-white"
                >
                  {{ dev.initials }}
                </span>
                <span class="text-xs sm:text-sm font-bold text-white truncate transition">
                  {{ dev.name }}
                </span>
              </div>

              <span
                class="font-mono text-sm font-black shrink-0 transition-colors duration-300"
                :style="{ color: activeTheme.colors.primary }"
              >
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

            <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10 mb-2">
              <div
                class="h-full rounded-full transition-all duration-300 ease-out"
                :style="{
                  width: `${Math.min(100, Math.max(0, dev.progressPct))}%`,
                  backgroundColor:
                    dev.progressPct >= 80
                      ? activeTheme.colors.success
                      : activeTheme.colors.primary,
                  boxShadow: `0 0 8px ${
                    dev.progressPct >= 80 ? activeTheme.colors.success : activeTheme.colors.primary
                  }88`
                }"
              />
            </div>

            <div class="flex items-center justify-between gap-1.5 flex-wrap text-[10.5px] font-mono text-slate-300">
              <span>
                <strong :style="{ color: activeTheme.colors.success }">{{ dev.approvedCount }}</strong> aprob. ·
                <strong class="text-white">{{ dev.inCourseCount }}</strong> en curso
              </span>
              <span class="text-slate-400">
                {{ dev.avgBuildDays !== null ? `${fmtNum(dev.avgBuildDays)}d const.` : 'En const.' }}
                <template v-if="isHoursModeActive">
                  · <strong class="text-[#22D3EE]">⏱ {{ dev.formattedHours }}</strong>
                </template>
              </span>
            </div>
          </div>
        </div>

        <div
          v-else
          class="flex-1 flex items-center justify-center rounded-xl border border-dashed border-white/[0.07] bg-[#070A0F]/60 py-10 px-4 text-center text-xs font-mono text-slate-400"
        >
          Sin integrantes con tareas activas en el corte actual
        </div>

        <!-- Alerta 'Sin responsable' anclada al pie del bloque KPI 06 -->
        <div
          v-if="kpi06View.unassignedCount > 0"
          role="button"
          tabindex="0"
          class="mt-auto cursor-pointer rounded-xl border border-amber-400/50 bg-amber-500/10 p-3 transition-all duration-300 ease-out hover:bg-amber-500/18 hover:border-amber-300 flex items-center justify-between gap-2 shrink-0"
          @click.stop="openKpiModal('kpi06', { unassignedOnly: true })"
          @keydown.enter.stop="openKpiModal('kpi06', { unassignedOnly: true })"
        >
          <div class="flex items-center gap-2 min-w-0">
            <AlertTriangle class="h-4 w-4 shrink-0 text-amber-400" />
            <span class="text-xs font-extrabold text-amber-200 truncate">
              Sin responsable: {{ kpi06View.unassignedCount }}
              {{ kpi06View.unassignedCount === 1 ? 'tarea' : 'tareas' }}
              ({{ fmtNum(kpi06View.unassignedPct) }}%)
            </span>
          </div>
          <ArrowUpRight class="h-4 w-4 shrink-0 text-amber-300" />
        </div>
        <div
          v-else
          class="mt-auto rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2.5 flex items-center justify-between text-xs font-mono text-emerald-300 shrink-0"
        >
          <span class="inline-flex items-center gap-1.5 font-bold">
            <CheckCircle2 class="h-3.5 w-3.5 text-emerald-400" />
            0 tareas sin responsable
          </span>
          <span class="text-[10.5px] text-slate-400">Asignación completa</span>
        </div>
      </aside>
    </div>

    <!-- ==================================================================== -->
    <!-- 4. FILA INFERIOR DE ANCHO COMPLETO (6 COLS + 6 COLS — CERO HUECOS)   -->
    <!--    Izq. (6 cols): KPI 03 Espera y Dificultad (Candados Data Vacía)   -->
    <!--    Der. (6 cols): KPI 07 Errores y Quién los Resuelve                -->
    <!-- ==================================================================== -->
    <div
      v-if="activeFocusTab === 'all' || activeFocusTab === 'complexity' || activeFocusTab === 'health'"
      class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch transition-all duration-300 ease-out"
    >
      <!-- IZQUIERDA (6 COLS): KPI 03 ESPERA Y DIFICULTAD -->
      <section
        role="button"
        tabindex="0"
        class="bento-neon-card lg:col-span-6 h-full cursor-pointer rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 sm:p-5 flex flex-col justify-between transition-all duration-300 ease-out"
        @click="openKpiModal('kpi03')"
        @keydown.enter="openKpiModal('kpi03')"
      >
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/[0.07] pb-3 mb-3.5">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <span
                class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold"
                :style="{
                  borderColor: `${activeTheme.colors.warning}44`,
                  backgroundColor: `${activeTheme.colors.warning}14`,
                  color: activeTheme.colors.warning
                }"
              >
                KPI 03
              </span>
              <Clock class="h-4 w-4 shrink-0" :style="{ color: activeTheme.colors.warning }" />
              <h3 class="text-sm sm:text-base font-extrabold text-white">
                Espera y Dificultad
              </h3>
              <span class="text-[10px] font-mono font-semibold text-slate-400">
                · Corte {{ kpi03View.cutoffFormatted }}
              </span>
            </div>
            <p class="text-[11px] text-slate-400 mt-0.5">
              Tramos post-desarrollo con Glow y candado automático de Complejidad / MR
            </p>
          </div>

          <div class="flex items-center gap-2 flex-wrap" @click.stop>
            <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[10px] font-mono">
              <button
                v-for="mOpt in [{ k: 'days', l: 'Días' }, { k: 'count', l: 'Cantidad' }, { k: 'pct', l: '%' }]"
                :key="`bn-u-${mOpt.k}`"
                type="button"
                class="cursor-pointer rounded px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.bottleneckChart === mOpt.k ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
                :style="
                  unitModes.bottleneckChart === mOpt.k
                    ? { backgroundColor: activeTheme.colors.warning }
                    : {}
                "
                @click.stop="unitModes.bottleneckChart = mOpt.k"
              >
                {{ mOpt.l }}
              </button>
            </div>

            <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[10px]">
              <button
                v-for="opt in CHART_SWITCH_OPTIONS"
                :key="`bn-${opt.type}`"
                type="button"
                class="cursor-pointer rounded px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="chartTypes.bottleneck === opt.type ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
                :style="
                  chartTypes.bottleneck === opt.type
                    ? {
                        backgroundColor: activeTheme.colors.primary,
                        boxShadow: `0 0 12px ${activeTheme.colors.primary}66`
                      }
                    : {}
                "
                @click.stop="chartTypes.bottleneck = opt.type"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>
        </div>

        <!-- Gráfica ECharts única (Barras | Área | Torta): una sola instancia => transición universal -->
        <div class="mb-3 flex items-center justify-center" @click.stop>
          <EpicEChart
            v-if="bottleneckChartConfig.hasData"
            :height="225"
            class="bento-chart-canvas"
            :option="bottleneckChartConfig.option"
            @select="handleChartSelect('bottleneck', bottleneckLegendItems, $event)"
          />
          <div
            v-else
            class="w-full rounded-xl border border-dashed border-white/[0.07] bg-[#070A0F]/60 py-10 text-center text-xs font-mono text-slate-400"
          >
            Sin tareas en espera post-desarrollo en este corte
          </div>
        </div>

        <!-- MODO BARRAS: Barras Horizontales Limpias con Efecto Glow -->
        <div
          v-if="chartTypes.bottleneck === 'bar'"
          class="flex-1 flex flex-col justify-between gap-4"
          @click.stop
        >
          <!-- 1. Etapas Post-Desarrollo con Glow Neón -->
          <div class="space-y-2">
            <div class="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <span>Etapas en Cola Post-Desarrollo</span>
              <span>Media global: <strong class="text-white">{{ fmtNum(kpi03View.avgWaitDays) }}d</strong></span>
            </div>

            <div class="space-y-2">
              <button
                v-for="st in kpi03HorizontalStages"
                :key="st.key"
                type="button"
                class="cursor-pointer w-full rounded-xl border border-white/[0.07] bg-[#070A0F]/85 px-3 py-2 text-left hover:border-white/25 transition-all duration-300 ease-out"
                :class="st.isDimmed ? 'opacity-25' : 'opacity-100'"
                @click.stop="openKpiModal('kpi03', { stageItem: st })"
              >
                <div class="flex items-center justify-between gap-2 text-xs mb-1.5">
                  <div class="flex items-center gap-2 min-w-0">
                    <span
                      class="h-2.5 w-2.5 rounded-full shrink-0"
                      :style="{ backgroundColor: st.color, boxShadow: `0 0 8px ${st.color}` }"
                    />
                    <span class="font-bold text-white truncate">{{ st.label }}</span>
                    <span
                      v-if="st.key === 'en revision' && !kpi03View.isMrDataMissing && st.withoutApproverCount > 0"
                      class="rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.2 text-[9.5px] font-mono font-bold text-amber-300 shrink-0"
                    >
                      ⚠ {{ st.withoutApproverCount }} sin MR
                    </span>
                  </div>
                  <div class="font-mono text-right shrink-0 flex items-baseline gap-1.5">
                    <strong class="text-sm font-black text-white">{{ st.primaryValue }}</strong>
                    <span class="text-[10.5px] text-slate-400">{{ st.secondaryValue }}</span>
                  </div>
                </div>

                <div class="h-2 w-full overflow-hidden rounded-full bg-white/[0.07]">
                  <div
                    class="h-full rounded-full transition-all duration-300 ease-out"
                    :style="{
                      width: `${st.barPct}%`,
                      background: `linear-gradient(90deg, ${st.color}CC, ${st.color})`,
                      boxShadow: `0 0 12px ${st.color}99`
                    }"
                  />
                </div>
              </button>
            </div>
          </div>

          <!-- 2. Desglose por Complejidad o Candado Explícito de Complejidad Vacía -->
          <div class="space-y-2 pt-2 border-t border-white/[0.07]">
            <div class="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <span>Desglose por Dificultad (Complejidad)</span>
              <span v-if="kpi03View.isMrDataMissing" class="text-amber-300 font-bold">
                MR sin datos
              </span>
              <span v-else>
                Cobertura MR: <strong class="text-emerald-300">{{ fmtNum(kpi03View.mrCoveragePercent) }}%</strong>
              </span>
            </div>

            <!-- CANDADO OBLIGATORIO: Si complexityDataMissing === true, aviso claro en lugar de barras/dona gris muda -->
            <div
              v-if="kpi03View.complexityDataMissing"
              class="rounded-xl border border-amber-400/35 bg-amber-500/[0.08] px-3.5 py-3 flex items-start gap-2.5"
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

            <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                v-for="comp in kpi03HorizontalComplexities"
                :key="comp.complexity"
                type="button"
                class="cursor-pointer rounded-xl border border-white/[0.07] bg-[#070A0F]/85 px-3 py-2 text-left hover:border-white/25 transition-all duration-300 ease-out"
                :class="comp.isDimmed ? 'opacity-25' : 'opacity-100'"
                @click.stop="openKpiModal('kpi03', { complexityItem: comp })"
              >
                <div class="flex items-center justify-between gap-2 text-xs mb-1">
                  <span class="font-bold text-slate-200 truncate">{{ comp.complexity }}</span>
                  <span class="font-mono font-black text-white shrink-0">{{ comp.primaryValue }}</span>
                </div>
                <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07] mb-1">
                  <div
                    class="h-full rounded-full transition-all duration-300 ease-out"
                    :style="{
                      width: `${comp.barPct}%`,
                      backgroundColor: comp.color,
                      boxShadow: `0 0 10px ${comp.color}88`
                    }"
                  />
                </div>
                <div class="text-[10px] font-mono text-slate-400 text-right truncate">
                  {{ comp.secondaryValue }}
                </div>
              </button>
            </div>
          </div>
        </div>

        <!-- MODO ÁREA O TORTA: aviso de candado (complexityDataMissing === true) junto a los tramos reales -->
        <div
          v-else-if="kpi03View.complexityDataMissing"
          class="mt-2 rounded-xl border border-amber-400/35 bg-amber-500/[0.08] px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
          @click.stop
        >
          <span class="inline-flex items-center gap-1.5 font-bold text-amber-200">
            <Info class="h-3.5 w-3.5 text-amber-300 shrink-0" />
            Complejidad no cargada en ClickUp
          </span>
          <span class="font-mono text-[10px] text-slate-300">Graficando etapas reales de espera</span>
        </div>

        <!-- Leyenda Inferior Interactiva Sombreado Filtro (100% / 25%) para KPI 03 -->
        <div
          v-if="bottleneckLegendItems.length > 0"
          class="mt-3 pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-1.5 flex-wrap"
          @click.stop
        >
          <div class="flex items-center gap-1.5 flex-wrap">
            <button
              v-for="item in bottleneckLegendItems"
              :key="`bnl-${item.id}`"
              type="button"
              class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[10px] font-mono font-semibold transition-all duration-300 ease-out"
              :class="
                !legendHighlights.bottleneck || legendHighlights.bottleneck === item.id
                  ? 'border-white/20 bg-white/[0.06] text-white opacity-100'
                  : 'border-white/5 bg-transparent text-slate-400 opacity-25'
              "
              @click.stop="toggleLegendFilter('bottleneck', item.id)"
            >
              <span
                class="h-2 w-2 rounded-full shrink-0"
                :style="{ backgroundColor: item.color, boxShadow: `0 0 6px ${item.color}` }"
              />
              <span>{{ item.label }}</span>
            </button>
          </div>
          <button
            v-if="legendHighlights.bottleneck"
            type="button"
            class="cursor-pointer text-[10px] font-mono font-bold hover:underline"
            :style="{ color: activeTheme.colors.primary }"
            @click.stop="clearLegendFilter('bottleneck')"
          >
            100% todas
          </button>
        </div>
      </section>

      <!-- DERECHA (6 COLS): KPI 07 ERRORES Y QUIÉN LOS RESUELVE -->
      <section
        role="button"
        tabindex="0"
        class="bento-neon-card lg:col-span-6 h-full cursor-pointer rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 sm:p-5 flex flex-col justify-between transition-all duration-300 ease-out"
        @click="openKpiModal('kpi07')"
        @keydown.enter="openKpiModal('kpi07')"
      >
        <div>
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/[0.07] pb-3 mb-3">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <span
                  class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold"
                  :style="{
                    borderColor: `${activeTheme.colors.danger}44`,
                    backgroundColor: `${activeTheme.colors.danger}14`,
                    color: activeTheme.colors.danger
                  }"
                >
                  KPI 07
                </span>
                <Bug class="h-4 w-4 shrink-0" :style="{ color: activeTheme.colors.danger }" />
                <h3 class="text-sm sm:text-base font-extrabold text-white">
                  Errores y Quién los Resuelve
                </h3>
                <span
                  class="rounded-full px-2 py-0.5 text-[10px] font-mono font-bold border"
                  :class="
                    kpi07View.totalBugs > 0
                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                      : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  "
                >
                  {{ kpi07View.totalBugs }} bugs
                </span>
              </div>
              <p class="text-[11px] text-slate-400 mt-0.5">
                Abiertos vs resueltos, desarrollador responsable, origen padre y apoyo cruzado
              </p>
            </div>

            <div class="flex items-center gap-2 flex-wrap" @click.stop>
              <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[10px] font-mono">
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                  :class="unitModes.bugsChart === 'count' ? 'text-white' : 'text-slate-400 hover:text-white'"
                  :style="unitModes.bugsChart === 'count' ? { backgroundColor: activeTheme.colors.danger } : {}"
                  @click.stop="unitModes.bugsChart = 'count'"
                >
                  Cantidad
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                  :class="unitModes.bugsChart === 'pct' ? 'text-white' : 'text-slate-400 hover:text-white'"
                  :style="unitModes.bugsChart === 'pct' ? { backgroundColor: activeTheme.colors.danger } : {}"
                  @click.stop="unitModes.bugsChart = 'pct'"
                >
                  %
                </button>
              </div>

              <div class="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#070A0F] p-0.5 text-[10px]">
                <button
                  v-for="opt in CHART_SWITCH_OPTIONS"
                  :key="`bg-${opt.type}`"
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                  :class="chartTypes.bugs === opt.type ? 'text-[#070A0F]' : 'text-slate-400 hover:text-white'"
                  :style="
                    chartTypes.bugs === opt.type
                      ? {
                          backgroundColor: activeTheme.colors.primary,
                          boxShadow: `0 0 12px ${activeTheme.colors.primary}66`
                        }
                      : {}
                  "
                  @click.stop="chartTypes.bugs = opt.type"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-1.5 flex-wrap mb-3 text-[10.5px] font-mono">
            <button
              type="button"
              class="cursor-pointer rounded bg-emerald-500/12 border border-emerald-500/30 hover:border-emerald-400 px-2 py-0.5 text-emerald-300 font-bold transition"
              @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Resueltos / En QA' })"
            >
              Resueltos: {{ kpi07View.resolvedCount }} ({{ fmtNum(kpi07View.resolvedPct) }}%)
            </button>
            <button
              type="button"
              class="cursor-pointer rounded bg-rose-500/12 border border-rose-500/30 hover:border-rose-400 px-2 py-0.5 text-rose-300 font-bold transition"
              @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Abiertos' })"
            >
              Abiertos: {{ kpi07View.openCount }} ({{ fmtNum(kpi07View.openPct) }}%)
            </button>
            <button
              type="button"
              class="cursor-pointer rounded px-2 py-0.5 border font-bold transition"
              :class="
                kpi07View.crossSupportCount > 0
                  ? 'bg-[#22D3EE]/15 border-[#22D3EE]/45 text-[#22D3EE] hover:border-[#22D3EE]'
                  : 'bg-white/[0.04] border-white/[0.07] text-slate-400'
              "
              @click.stop="openKpiModal('kpi07', { subFilterLabel: 'Apoyo Cruzado' })"
            >
              🤝 Apoyo cruzado: {{ kpi07View.crossSupportCount }}
            </button>
            <span
              v-if="kpi07View.byReporter.length > 0"
              class="rounded bg-white/[0.04] border border-white/[0.07] px-2 py-0.5 text-slate-300 truncate max-w-[190px]"
              :title="`Reportado por: ${kpi07View.byReporter.map((r) => `${r.name} (${r.count})`).join(', ')}`"
            >
              Creado por: {{ kpi07View.byReporter[0].name }}
            </span>
          </div>
        </div>

        <!-- El contenedor crece con la tarjeta (alto de la fila del grid) y la gráfica lo rellena -->
        <div class="relative flex-1 flex flex-col min-h-[215px]" @click.stop>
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
            class="flex-1 flex flex-col items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-6 text-center gap-1.5"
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

        <!-- Pie de KPI 07: Leyenda Filtro (100%/25%) + Origen Padre / Módulos -->
        <div class="mt-3 pt-2.5 border-t border-white/[0.07] space-y-2" @click.stop>
          <div
            v-if="bugsLegendItems.length > 0"
            class="flex items-center justify-between gap-1.5 flex-wrap"
          >
            <div class="flex items-center gap-1.5 flex-wrap">
              <button
                v-for="item in bugsLegendItems"
                :key="`bgl-${item.id}`"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[10px] font-mono font-semibold transition-all duration-300 ease-out"
                :class="
                  !legendHighlights.bugs || legendHighlights.bugs === item.id
                    ? 'border-white/20 bg-white/[0.06] text-white opacity-100'
                    : 'border-white/5 bg-transparent text-slate-400 opacity-25'
                "
                @click.stop="toggleLegendFilter('bugs', item.id)"
              >
                <span
                  class="h-2 w-2 rounded-full shrink-0"
                  :style="{ backgroundColor: item.color, boxShadow: `0 0 6px ${item.color}` }"
                />
                <span>{{ item.label }}</span>
              </button>
            </div>
            <button
              v-if="legendHighlights.bugs"
              type="button"
              class="cursor-pointer text-[10px] font-mono font-bold hover:underline"
              :style="{ color: activeTheme.colors.primary }"
              @click.stop="clearLegendFilter('bugs')"
            >
              100% todas
            </button>
          </div>

          <div class="flex items-center justify-between gap-2 flex-wrap text-[10.5px] font-mono text-slate-300">
            <span class="text-slate-400">
              {{
                kpi07View.totalBugs > 0
                  ? `Origen (${kpi07View.bugsWithParentCount} con tarea padre):`
                  : 'Estado de calidad:'
              }}
            </span>
            <div v-if="kpi07View.byModule.length > 0" class="flex items-center gap-1.5 flex-wrap">
              <button
                v-for="mod in kpi07View.byModule.slice(0, 4)"
                :key="mod.module"
                type="button"
                class="cursor-pointer rounded bg-[#070A0F] border border-white/[0.07] hover:border-[#22D3EE]/50 px-2 py-0.5 text-slate-200 transition"
                @click.stop="openKpiModal('kpi07', { moduleItem: mod })"
              >
                {{ mod.module }}: <strong>{{ mod.count }}</strong>
              </button>
            </div>
            <span v-else class="text-emerald-300 font-bold">
              Sin bloqueos por defectos en QA / Producción
            </span>
          </div>
        </div>
      </section>
    </div>

    <!-- ==================================================================== -->
    <!-- 5. MÉTRICAS FIJADAS Y PERSONALIZADAS INTEGRADAS EN EL PANEL BENTO    -->
    <!-- ==================================================================== -->
    <section
      v-if="evaluatedCustomMetrics.length > 0"
      class="rounded-2xl border border-white/[0.07] bg-[#0B0F17]/95 p-4 sm:p-5 space-y-3.5 transition-all duration-300 ease-out"
    >
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
        <div class="flex items-center gap-2 flex-wrap">
          <Sparkles class="h-4 w-4 text-[#BEF264]" />
          <h3 class="text-sm sm:text-base font-extrabold text-white">
            Métricas Fijadas y Personalizadas (Cruces ClickUp)
          </h3>
          <span class="rounded-full border border-[#BEF264]/40 bg-[#BEF264]/15 px-2.5 py-0.5 text-[10px] font-mono font-bold text-[#BEF264]">
            {{ evaluatedCustomMetrics.length }} activa(s)
          </span>
        </div>

        <button
          type="button"
          class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-[#22D3EE]/45 bg-[#22D3EE]/12 px-3 py-1.5 text-xs font-mono font-bold text-[#22D3EE] hover:bg-[#22D3EE]/22 transition"
          @click="emit('open-builder-tab')"
        >
          <Sparkles class="h-3.5 w-3.5" />
          <span>Crear o Editar Cruces ClickUp</span>
        </button>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <article
          v-for="card in bentoCustomMetricCards"
          :key="card.metric.recipeId"
          role="button"
          tabindex="0"
          class="lg:col-span-6 bento-neon-card cursor-pointer rounded-2xl border border-white/[0.07] bg-[#070A0F]/90 p-4 flex flex-col justify-between gap-3 transition-all duration-300 ease-out hover:-translate-y-0.5"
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
