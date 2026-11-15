<script setup>
/**
 * ============================================================================
 * Subcomponente Ejecutivo: SprintBentoKpiDashboard.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Dashboard Ejecutivo "2 en 1" (Bento Grid interactivo sin huecos) que fusiona
 *   los 7 KPIs Reales y las Gráficas Interactivas dentro de
 *   "DASHBOARD DE RENDIMIENTO Y SALUD DE SPRINT".
 *
 *   Reglas Globales Homologadas (App Web, Backend, Blockchain y App Mobile):
 *   1. Nomenclatura Agile Estándar (`Historia de Usuario`, `Épica / Hito`,
 *      `Tarea Técnica`, `Bug / Error`) sin textos crudos de ClickUp.
 *   2. Escala Oficial Unificada: Aprobado 100%, Listo QA 90%, PR Aprobado 70%,
 *      En Revisión 50%, En Progreso 25%, Por Hacer/Pausado/Bloqueado/Rechazado 0%.
 *   3. Regla Exclusiva de Horas (`Time Logged`) SOLO en `App Web` (consolidando
 *      padres/hijas en cian brillante activo); 0 referencias en los demás Squads.
 *   4. Estética Neón Reactiva en Vivo (`Cyber Neón`, `Menta Limón`, `Sunset Fuego`,
 *      `Ice Oceano`), curvas suaves con SVG Neon Glow, degradados verticales y
 *      tooltips glassmorphism oscuros.
 *   5. Estado del Trabajo con los 9 estados reales de ClickUp y toggles en vivo
 *      para sumar/restar series + botón `Todos / Reset`.
 *   6. Modal Auditable `z-[9999]` (`max-w-6xl w-[95vw]`) sin recorte lateral y
 *      filtros `<select>` desbloqueados + pre-filtrado con botón `Ver todas (Y)`.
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
  ExternalLink,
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
  Folder
} from 'lucide-vue-next'
import {
  computeBentoSprintDashboardModel,
  extractAvailableMonthsFromRows,
  filterRowsByTimeWindow,
  isTimeLoggedActiveForContext,
  AGILE_TASK_TYPE_OPTIONS
} from '../../../application/metrics/bentoSprintAnalytics.js'

const apexchart = defineAsyncComponent(() => import('vue3-apexcharts'))

const props = defineProps({
  rows: {
    type: Array,
    default: () => []
  },
  allRows: {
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

// ============================================================================
// 1. TEMAS VISUALES REACTIVOS EN VIVO (PERSISTIDOS EN LOCALSTORAGE)
// ============================================================================
const THEME_STORAGE_KEY = 'epic_charts_theme_v1'
const DEFAULT_THEME_KEY = 'cyber'

const CHART_THEMES = Object.freeze({
  cyber: Object.freeze({
    key: 'cyber',
    name: 'Cyber Neón',
    swatches: ['#00E5FF', '#E935C1', '#A3E635'],
    colors: {
      primary: '#00E5FF',
      secondary: '#E935C1',
      tertiary: '#38BDF8',
      success: '#A3E635',
      warning: '#F59E0B',
      danger: '#FF4D6D',
      neutral: '#94A3B8',
      glow: '#00E5FF',
      pills: {
        user_stories: '#00E5FF',
        milestones: '#E935C1',
        tasks: '#A3E635',
        bugs: '#FF4D6D'
      },
      statuses: {
        aprobado: '#A3E635',
        listo_para_qa: '#2DD4BF',
        pr_aprobado: '#00E5FF',
        en_revision: '#E935C1',
        en_progreso: '#F59E0B',
        por_hacer: '#94A3B8',
        pausado: '#38BDF8',
        bloqueado: '#FB7185',
        rechazado: '#FF4D6D'
      }
    }
  }),
  matrix: Object.freeze({
    key: 'matrix',
    name: 'Menta Limón',
    swatches: ['#10B981', '#A3E635', '#06B6D4'],
    colors: {
      primary: '#10B981',
      secondary: '#A3E635',
      tertiary: '#06B6D4',
      success: '#A3E635',
      warning: '#FBBF24',
      danger: '#FF4D6D',
      neutral: '#94A3B8',
      glow: '#10B981',
      pills: {
        user_stories: '#10B981',
        milestones: '#A3E635',
        tasks: '#06B6D4',
        bugs: '#FF4D6D'
      },
      statuses: {
        aprobado: '#A3E635',
        listo_para_qa: '#10B981',
        pr_aprobado: '#06B6D4',
        en_revision: '#34D399',
        en_progreso: '#FBBF24',
        por_hacer: '#94A3B8',
        pausado: '#22D3EE',
        bloqueado: '#FB7185',
        rechazado: '#FF4D6D'
      }
    }
  }),
  sunset: Object.freeze({
    key: 'sunset',
    name: 'Sunset Fuego',
    swatches: ['#F97316', '#F43F5E', '#FBBF24'],
    colors: {
      primary: '#F97316',
      secondary: '#F43F5E',
      tertiary: '#FBBF24',
      success: '#34D399',
      warning: '#FBBF24',
      danger: '#F43F5E',
      neutral: '#94A3B8',
      glow: '#F97316',
      pills: {
        user_stories: '#F97316',
        milestones: '#FBBF24',
        tasks: '#38BDF8',
        bugs: '#F43F5E'
      },
      statuses: {
        aprobado: '#34D399',
        listo_para_qa: '#2DD4BF',
        pr_aprobado: '#38BDF8',
        en_revision: '#F97316',
        en_progreso: '#FBBF24',
        por_hacer: '#94A3B8',
        pausado: '#FB923C',
        bloqueado: '#FB7185',
        rechazado: '#F43F5E'
      }
    }
  }),
  ice: Object.freeze({
    key: 'ice',
    name: 'Ice Oceano',
    swatches: ['#0090FF', '#38BDF8', '#2DD4BF'],
    colors: {
      primary: '#38BDF8',
      secondary: '#0090FF',
      tertiary: '#2DD4BF',
      success: '#2DD4BF',
      warning: '#F59E0B',
      danger: '#FF4D6D',
      neutral: '#94A3B8',
      glow: '#38BDF8',
      pills: {
        user_stories: '#38BDF8',
        milestones: '#0090FF',
        tasks: '#2DD4BF',
        bugs: '#FF4D6D'
      },
      statuses: {
        aprobado: '#2DD4BF',
        listo_para_qa: '#38BDF8',
        pr_aprobado: '#0090FF',
        en_revision: '#818CF8',
        en_progreso: '#F59E0B',
        por_hacer: '#94A3B8',
        pausado: '#60A5FA',
        bloqueado: '#FB7185',
        rechazado: '#FF4D6D'
      }
    }
  })
})

const THEME_LIST = Object.values(CHART_THEMES)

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

function resolveStatusThemeColor(statusKey, fallbackHex = '#94A3B8') {
  return activeTheme.value.colors.statuses?.[statusKey] || fallbackHex
}

function resolvePillThemeColor(pillKey, fallbackHex = '#00E5FF') {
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
  } catch {}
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
})

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', handleDocumentClick)
    document.removeEventListener('keydown', handleKeyDown)
  }
})

// ============================================================================
// 2. BARRA DE CONTROL EJECUTIVA Y SERIES INTERACTIVAS DE ESTADO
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
  kpi2Card: 'pct', // 'pct' | 'count'
  kpi5Card: 'days', // 'days' | 'count' | 'pct'
  kpi4Card: 'pct', // 'pct' | 'count'
  workStateChart: 'pct', // 'pct' | 'count'
  kpi3Pills: 'count', // 'count' | 'pct'
  bottleneckChart: 'days', // 'days' | 'count' | 'pct'
  bugsChart: 'count', // 'count' | 'pct'
  devColumn: 'pct' // 'pct' | 'days' | 'count' | 'hours'
})

// Toggles en vivo para sumar o restar estados de ClickUp en "Estado del Trabajo"
const hiddenWorkStatusKeys = ref([])

function isWorkStatusVisible(statusKey) {
  return !hiddenWorkStatusKeys.value.includes(statusKey)
}

function toggleWorkStatusSeries(statusKey) {
  const idx = hiddenWorkStatusKeys.value.indexOf(statusKey)
  if (idx >= 0) {
    hiddenWorkStatusKeys.value = hiddenWorkStatusKeys.value.filter((k) => k !== statusKey)
  } else {
    // Evitar ocultar absolutamente las 9 series a la vez
    const totalSeries = kpi2.value.statuses?.length || 9
    if (hiddenWorkStatusKeys.value.length < totalSeries - 1) {
      hiddenWorkStatusKeys.value = [...hiddenWorkStatusKeys.value, statusKey]
    }
  }
}

function resetWorkStatusSeries() {
  hiddenWorkStatusKeys.value = []
}

// Filtro de corte mensual / rango de fechas (EXCLUSIVO cuando App Web está activo)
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

const isTimeLoggedContext = computed(() =>
  isTimeLoggedActiveForContext({
    squadName: props.squadLabel,
    productId: props.productId,
    sprintName: props.sprintName,
    rows: universeRows.value
  })
)

watch(
  () => [props.productId, props.sprintName, props.rows],
  () => {
    clearDateWindowFilter()
    hiddenWorkStatusKeys.value = []
    if (unitModes.devColumn === 'hours' && !isTimeLoggedContext.value) {
      unitModes.devColumn = 'pct'
    }
  }
)

const availableMonthCutoffs = computed(() => {
  if (!isTimeLoggedContext.value) return []
  return extractAvailableMonthsFromRows(props.rows)
})

const effectiveFilteredRows = computed(() => {
  const baseRows = Array.isArray(props.rows) ? props.rows : []
  if (!isTimeLoggedContext.value || !hasActiveDateFilter.value) {
    return baseRows
  }
  return filterRowsByTimeWindow(baseRows, {
    monthKey: selectedMonthCutoff.value,
    dateFrom: dateFilterFrom.value,
    dateTo: dateFilterTo.value
  })
})

// ============================================================================
// 3. MODELO ANALÍTICO HOMOLOGADO DE LOS 7 KPIS REALES
// ============================================================================
const model = computed(() =>
  computeBentoSprintDashboardModel(effectiveFilteredRows.value, {
    allUnfilteredRows: universeRows.value,
    squadName: props.squadLabel,
    productId: props.productId,
    sprintName: props.sprintName,
    lastCsvUpdatedAt: props.lastUpdatedAt
  })
)

const kpi1 = computed(() => model.value.kpi1GeneralProgress)
const kpi2 = computed(() => model.value.kpi2ReadyAndWorkState)
const kpi3 = computed(() => model.value.kpi3WorkTypes)
const kpi4 = computed(() => model.value.kpi4BrakesAndHours)
const kpi5 = computed(() => model.value.kpi5WaitingAndDifficulty)
const kpi6 = computed(() => model.value.kpi6DeveloperPace)
const kpi7 = computed(() => model.value.kpi7BugsAndResolution)

function fmtNum(val) {
  const n = Number(val)
  if (!Number.isFinite(n)) return '0'
  if (Number.isInteger(n)) return String(n)
  return n.toFixed(1).replace('.', ',')
}

// Filas normalizadas para barras horizontales neón en "Espera y Dificultad" (KPI 5)
const kpi5HorizontalStages = computed(() => {
  const stages = kpi5.value.stages || []
  const mode = unitModes.bottleneckChart
  const theme = activeTheme.value.colors
  const stagePalette = [theme.warning, theme.primary, theme.success]
  const maxDays = Math.max(1, ...stages.map((s) => Number(s.avgDays) || 0))
  const maxCount = Math.max(1, ...stages.map((s) => Number(s.count) || 0))

  return stages.map((st, idx) => {
    const color = stagePalette[idx % stagePalette.length]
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
      color,
      barPct,
      primaryValue,
      secondaryValue
    }
  })
})

const kpi5HorizontalComplexities = computed(() => {
  const list = kpi5.value.sprintByComplexity || []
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

  return list.map((item) => {
    const color = compColorMap[item.complexity] || theme.primary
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
      color,
      barPct,
      primaryValue,
      secondaryValue
    }
  })
})

// ============================================================================
// 4. CONFIGURACIONES APEXCHARTS REACTIVAS CON NEON GLOW Y DEGRADADOS
// ============================================================================
function createBaseApexOptions(type, glowColor = '#00E5FF') {
  const isArea = type === 'area'
  return {
    chart: {
      type,
      background: 'transparent',
      foreColor: '#94A3B8',
      fontFamily: 'inherit',
      toolbar: { show: false },
      zoom: { enabled: false },
      parentHeightOffset: 0,
      redrawOnParentResize: true,
      dropShadow: isArea
        ? {
            enabled: true,
            top: 0,
            left: 0,
            blur: 10,
            color: glowColor,
            opacity: 0.65
          }
        : { enabled: false },
      animations: {
        enabled: true,
        easing: 'easeout',
        speed: 420,
        animateGradually: { enabled: true, delay: 60 },
        dynamicAnimation: { enabled: true, speed: 320 }
      }
    },
    theme: { mode: 'dark' },
    states: {
      hover: { filter: { type: 'lighten', value: 0.1 } },
      active: { filter: { type: 'none' } }
    }
  }
}

/**
 * Gráfica Principal (KPI 2): Estado del Trabajo — Los 9 estados reales de ClickUp
 * con series activables/desactivables en tiempo real.
 */
const workStateChartConfig = computed(() => {
  const theme = activeTheme.value.colors
  const type = chartTypes.workState
  const isPct = unitModes.workStateChart === 'pct'
  const allStatuses = kpi2.value.statuses || []
  const visibleStatuses = allStatuses.filter((st) => isWorkStatusVisible(st.key))
  const totalSprint = kpi2.value.totalCount
  const visibleSum = visibleStatuses.reduce((acc, st) => acc + st.count, 0)

  if (type === 'donut') {
    const positiveSlices = visibleStatuses.filter((st) => st.count > 0)
    const sliceSum = positiveSlices.reduce((acc, st) => acc + st.count, 0)
    const base = createBaseApexOptions('donut', theme.glow)

    return {
      hasData: positiveSlices.length > 0,
      series: positiveSlices.map((st) => st.count),
      options: {
        ...base,
        labels: positiveSlices.map((st) => st.label),
        colors: positiveSlices.map((st) => resolveStatusThemeColor(st.key, st.fallbackHex)),
        stroke: { show: true, width: 2, colors: ['#0B0F17'] },
        legend: { show: false },
        dataLabels: {
          enabled: true,
          minAngleToShowLabel: 1,
          style: {
            fontSize: '11px',
            fontWeight: 800,
            colors: ['#FFFFFF']
          },
          dropShadow: {
            enabled: true,
            top: 1,
            left: 1,
            blur: 3,
            color: '#000000',
            opacity: 0.9
          },
          formatter: (_val, opts) => {
            const idx = opts?.seriesIndex ?? 0
            const item = positiveSlices[idx]
            if (!item || item.count <= 0) return ''
            const share = sliceSum > 0 ? (item.count / sliceSum) * 100 : item.pct
            return isPct ? `${fmtNum(Math.round(share * 10) / 10)}%` : `${item.count}`
          }
        },
        plotOptions: {
          pie: {
            expandOnClick: true,
            dataLabels: { minAngleToShowLabel: 1 },
            donut: {
              size: '66%',
              labels: {
                show: true,
                name: {
                  show: true,
                  color: '#94A3B8',
                  fontSize: '11px',
                  fontWeight: 700,
                  offsetY: 20
                },
                value: {
                  show: true,
                  color: '#FFFFFF',
                  fontSize: '26px',
                  fontWeight: 900,
                  offsetY: -8,
                  formatter: () =>
                    isPct ? `${fmtNum(kpi2.value.readyPct)}%` : `${sliceSum}/${totalSprint}`
                },
                total: {
                  show: true,
                  showAlways: true,
                  label: isPct ? 'Recta final' : 'Activas visibles',
                  color: '#94A3B8',
                  fontSize: '11px',
                  fontWeight: 700,
                  formatter: () =>
                    isPct ? `${fmtNum(kpi2.value.readyPct)}%` : `${sliceSum}/${totalSprint}`
                }
              }
            }
          }
        },
        tooltip: {
          theme: 'dark',
          fillSeriesColor: false,
          y: {
            formatter: (_v, opts) => {
              const idx = opts?.seriesIndex ?? 0
              const item = positiveSlices[idx]
              if (!item) return ''
              return `${item.count} tareas (${fmtNum(item.pct)}% del Sprint)`
            }
          }
        }
      }
    }
  }

  const isArea = type === 'area'
  const base = createBaseApexOptions(type, theme.primary)
  const categories = visibleStatuses.map((st) => st.shortLabel)
  const palette = visibleStatuses.map((st) => resolveStatusThemeColor(st.key, st.fallbackHex))
  const values = visibleStatuses.map((st) => (isPct ? st.pct : st.count))
  const counts = visibleStatuses.map((st) => st.count)
  const pcts = visibleStatuses.map((st) => st.pct)
  const maxVal = Math.max(0, ...values)
  const yMax = isPct
    ? Math.min(115, Math.max(25, Math.ceil(maxVal * 1.28)))
    : maxVal > 0
      ? maxVal + Math.max(1, Math.ceil(maxVal * 0.28))
      : 5

  return {
    hasData: totalSprint > 0 && visibleStatuses.length > 0,
    series: [
      {
        name: isPct ? '% del Sprint' : 'Tareas',
        data: values
      }
    ],
    options: {
      ...base,
      colors: isArea ? [theme.primary] : palette,
      grid: {
        borderColor: 'rgba(255,255,255,0.06)',
        strokeDashArray: 4,
        padding: { left: 10, right: 16, top: 28, bottom: 2 }
      },
      plotOptions: {
        bar: {
          borderRadius: 6,
          columnWidth: '52%',
          distributed: !isArea,
          dataLabels: { position: 'top' }
        }
      },
      stroke: isArea
        ? { curve: 'smooth', width: 3.2, colors: [theme.primary] }
        : { show: true, width: 1, colors: ['transparent'] },
      fill: isArea
        ? {
            type: 'gradient',
            gradient: {
              type: 'vertical',
              shadeIntensity: 0.6,
              gradientToColors: [theme.secondary],
              opacityFrom: 0.35,
              opacityTo: 0.0,
              stops: [0, 100]
            }
          }
        : { opacity: 0.95 },
      markers: isArea
        ? {
            size: 5.5,
            colors: [theme.primary],
            strokeWidth: 2,
            strokeColors: '#FFFFFF',
            hover: { size: 8 }
          }
        : { size: 0 },
      legend: { show: false },
      dataLabels: {
        enabled: true,
        offsetY: isArea ? -10 : -18,
        background: { enabled: false },
        style: { fontSize: '10.5px', fontWeight: 800, colors: ['#F8FAFC'] },
        formatter: (val, opts) => {
          const idx = opts?.dataPointIndex ?? 0
          const num = Number(val) || 0
          if (num <= 0) return ''
          return isPct ? `${fmtNum(num)}%` : `${counts[idx]}`
        }
      },
      xaxis: {
        categories,
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: {
          rotate: -25,
          style: { colors: '#CBD5E1', fontSize: '10.5px', fontWeight: 600 }
        }
      },
      yaxis: {
        min: 0,
        max: yMax,
        tickAmount: 4,
        labels: {
          style: { colors: '#64748B', fontSize: '10px' },
          formatter: (v) => (isPct ? `${Math.round(v)}%` : `${Math.round(v)}`)
        }
      },
      tooltip: {
        theme: 'dark',
        y: {
          formatter: (_v, opts) => {
            const idx = opts?.dataPointIndex ?? 0
            const st = visibleStatuses[idx]
            if (!st) return ''
            return `${st.count} tareas (${fmtNum(pcts[idx])}% del Sprint · ${visibleSum} visibles)`
          }
        }
      }
    }
  }
})

/**
 * Gráfica Inferior Izquierda (KPI 5): Área y Torta cuando el usuario conmuta desde Barras Horizontales
 */
const bottleneckChartConfig = computed(() => {
  const theme = activeTheme.value.colors
  const type = chartTypes.bottleneck
  const mode = unitModes.bottleneckChart
  const stages = kpi5.value.stages || []
  const hasWaiting = kpi5.value.totalWaitingCount > 0
  const complexityColors = [theme.danger, theme.primary, theme.success, '#64748B']
  const complexityNames = kpi5.value.complexityLevels || ['Alta', 'Media', 'Baja', 'Sin estimar']

  if (type === 'donut') {
    const base = createBaseApexOptions('donut', theme.glow)
    const useStages = hasWaiting
    const sourceItems = useStages
      ? stages
          .map((s, i) => ({
            label: s.label,
            color: [theme.warning, theme.primary, theme.success][i % 3],
            val: mode === 'days' ? s.avgDays : mode === 'pct' ? s.pctOfBottleneck : s.count,
            count: s.count,
            pct: s.pctOfSprint,
            days: s.avgDays
          }))
          .filter((x) => x.val > 0 || x.count > 0)
      : (kpi5.value.sprintByComplexity || [])
          .map((c, i) => ({
            label: `Complejidad ${c.complexity}`,
            color: complexityColors[i % complexityColors.length],
            val: mode === 'pct' ? c.pctOfSprint : c.totalCount,
            count: c.totalCount,
            pct: c.pctOfSprint,
            days: c.avgWaitDays
          }))
          .filter((x) => x.count > 0)

    const seriesVals = sourceItems.map((x) => (x.val > 0 ? x.val : x.count))
    const sumVals = seriesVals.reduce((a, b) => a + b, 0)

    return {
      hasData: seriesVals.some((v) => v > 0),
      series: seriesVals,
      options: {
        ...base,
        labels: sourceItems.map((x) => x.label),
        colors: sourceItems.map((x) => x.color),
        stroke: { show: true, width: 2, colors: ['#0B0F17'] },
        legend: {
          show: true,
          position: 'bottom',
          fontSize: '11px',
          labels: { colors: '#CBD5E1' }
        },
        dataLabels: {
          enabled: true,
          minAngleToShowLabel: 1,
          style: { fontSize: '10.5px', fontWeight: 800, colors: ['#FFFFFF'] },
          dropShadow: { enabled: true, top: 1, left: 1, blur: 3, color: '#000000', opacity: 0.9 },
          formatter: (_v, opts) => {
            const idx = opts?.seriesIndex ?? 0
            const v = seriesVals[idx] || 0
            if (v <= 0 || sumVals <= 0) return ''
            const share = Math.round((v / sumVals) * 100)
            return `${share}%`
          }
        },
        plotOptions: {
          pie: {
            dataLabels: { minAngleToShowLabel: 1 },
            donut: {
              size: '65%',
              labels: {
                show: true,
                name: { show: true, color: '#94A3B8', fontSize: '10px', offsetY: 18 },
                value: {
                  show: true,
                  color: '#FFFFFF',
                  fontSize: '22px',
                  fontWeight: 900,
                  offsetY: -6,
                  formatter: (v) =>
                    mode === 'days' && useStages
                      ? `${fmtNum(v)}d`
                      : mode === 'pct'
                        ? `${fmtNum(v)}%`
                        : `${Math.round(Number(v) || 0)}`
                },
                total: {
                  show: true,
                  showAlways: true,
                  label: useStages ? 'Espera media' : 'Total tareas',
                  color: '#94A3B8',
                  fontSize: '10px',
                  formatter: () =>
                    useStages
                      ? mode === 'days'
                        ? `${fmtNum(kpi5.value.avgWaitDays)}d`
                        : mode === 'pct'
                          ? `${fmtNum(kpi5.value.waitingPctOfSprint)}%`
                          : `${kpi5.value.totalWaitingCount}`
                      : `${model.value.totalTasks}`
                }
              }
            }
          }
        },
        tooltip: {
          theme: 'dark',
          y: {
            formatter: (_v, opts) => {
              const item = sourceItems[opts?.seriesIndex ?? 0]
              if (!item) return ''
              return `${fmtNum(item.days)}d prom. · ${item.count} tareas (${fmtNum(item.pct)}% Sprint)`
            }
          }
        }
      }
    }
  }

  // Modo Área con Neon Glow y padding-top amplio para evitar superposición
  const base = createBaseApexOptions('area', theme.primary)
  const categories = stages.map((s) => s.shortLabel)
  const series = complexityNames.map((comp) => ({
    name: comp,
    data: stages.map((st) => {
      const cell = st.byComplexity?.[comp]
      if (!cell) return 0
      if (mode === 'days') return cell.avgDays
      if (mode === 'pct') return cell.pctOfBottleneck
      return cell.count
    })
  }))
  const flatVals = series.flatMap((s) => s.data)
  const maxVal = Math.max(0, ...flatVals)
  const yMax = maxVal > 0 ? maxVal + Math.max(1, Math.ceil(maxVal * 0.3)) : 5

  return {
    hasData: model.value.totalTasks > 0,
    series,
    options: {
      ...base,
      colors: complexityColors,
      grid: {
        borderColor: 'rgba(255,255,255,0.06)',
        strokeDashArray: 4,
        padding: { left: 10, right: 16, top: 28, bottom: 4 }
      },
      stroke: { curve: 'smooth', width: 3 },
      fill: {
        type: 'gradient',
        gradient: {
          type: 'vertical',
          shadeIntensity: 0.55,
          opacityFrom: 0.35,
          opacityTo: 0.0,
          stops: [0, 100]
        }
      },
      markers: {
        size: 5,
        strokeWidth: 2,
        strokeColors: '#FFFFFF',
        hover: { size: 7 }
      },
      dataLabels: {
        enabled: true,
        offsetY: -8,
        background: { enabled: false },
        style: { fontSize: '10px', fontWeight: 800, colors: ['#F8FAFC'] },
        formatter: (val) => {
          const n = Number(val) || 0
          if (n <= 0) return ''
          if (mode === 'days') return `${fmtNum(n)}d`
          if (mode === 'pct') return `${Math.round(n)}%`
          return `${Math.round(n)}`
        }
      },
      legend: {
        show: true,
        position: 'bottom',
        fontSize: '11px',
        labels: { colors: '#CBD5E1' }
      },
      xaxis: {
        categories,
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: { style: { colors: '#CBD5E1', fontSize: '11px', fontWeight: 600 } }
      },
      yaxis: {
        min: 0,
        max: yMax,
        tickAmount: 4,
        labels: {
          style: { colors: '#64748B', fontSize: '10px' },
          formatter: (v) =>
            mode === 'days'
              ? `${fmtNum(v)}d`
              : mode === 'pct'
                ? `${Math.round(v)}%`
                : `${Math.round(v)}`
        }
      },
      tooltip: {
        theme: 'dark',
        y: {
          formatter: (v, opts) => {
            const sIdx = opts?.seriesIndex ?? 0
            const dIdx = opts?.dataPointIndex ?? 0
            const compName = complexityNames[sIdx]
            const cell = stages[dIdx]?.byComplexity?.[compName]
            if (!cell) return `${v}`
            return `${cell.count} tarea(s) · ${fmtNum(cell.avgDays)}d espera (${fmtNum(cell.pctOfBottleneck)}% cola)`
          }
        }
      }
    }
  }
})

/**
 * Gráfica Inferior Derecha (KPI 7): Errores y Quién los Resuelve
 */
const bugsChartConfig = computed(() => {
  const theme = activeTheme.value.colors
  const type = chartTypes.bugs
  const isPct = unitModes.bugsChart === 'pct'
  const devEntries = kpi7.value.byDeveloper.slice(0, 8)
  const totalBugs = kpi7.value.totalBugs

  if (totalBugs === 0 || devEntries.length === 0) {
    return { hasData: false, series: [], options: createBaseApexOptions(type, theme.danger) }
  }

  const shortDevName = (fullName) => {
    if (fullName === 'Sin responsable') return 'Sin resp.'
    const parts = String(fullName).split(' ').filter(Boolean)
    if (parts.length <= 1) return fullName
    return `${parts[0]} ${parts[1][0]}.`
  }

  const categories = devEntries.map((d) => shortDevName(d.name))
  const fullNames = devEntries.map((d) => d.name)

  if (type === 'donut') {
    const base = createBaseApexOptions('donut', theme.danger)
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
    const seriesData = devEntries.map((d) => (isPct ? d.pctOfBugs : d.total))
    return {
      hasData: true,
      series: seriesData,
      options: {
        ...base,
        labels: fullNames,
        colors: devEntries.map((d, idx) =>
          d.isUnassigned ? theme.warning : palette[idx % palette.length]
        ),
        stroke: { show: true, width: 2, colors: ['#0B0F17'] },
        legend: {
          show: true,
          position: 'bottom',
          fontSize: '11px',
          labels: { colors: '#CBD5E1' }
        },
        dataLabels: {
          enabled: true,
          minAngleToShowLabel: 1,
          style: { fontSize: '10.5px', fontWeight: 800, colors: ['#FFFFFF'] },
          dropShadow: { enabled: true, top: 1, left: 1, blur: 3, color: '#000000', opacity: 0.9 },
          formatter: (_v, opts) => {
            const d = devEntries[opts?.seriesIndex ?? 0]
            if (!d || d.total <= 0) return ''
            return isPct ? `${Math.round(d.pctOfBugs)}%` : `${d.total}`
          }
        },
        plotOptions: {
          pie: {
            dataLabels: { minAngleToShowLabel: 1 },
            donut: {
              size: '65%',
              labels: {
                show: true,
                name: { show: true, color: '#94A3B8', fontSize: '10px', offsetY: 18 },
                value: {
                  show: true,
                  color: '#FFFFFF',
                  fontSize: '22px',
                  fontWeight: 900,
                  offsetY: -6,
                  formatter: (v) => (isPct ? `${fmtNum(v)}%` : `${Math.round(Number(v) || 0)}`)
                },
                total: {
                  show: true,
                  showAlways: true,
                  label: isPct ? 'Resueltos' : 'Total Bugs',
                  color: '#94A3B8',
                  fontSize: '10px',
                  formatter: () => (isPct ? `${fmtNum(kpi7.value.resolvedPct)}%` : `${totalBugs}`)
                }
              }
            }
          }
        },
        tooltip: {
          theme: 'dark',
          y: {
            formatter: (_v, opts) => {
              const d = devEntries[opts?.seriesIndex ?? 0]
              if (!d) return ''
              return `${d.total} bugs (${d.resolved} resueltos · ${d.open} abiertos · ${fmtNum(d.pctOfBugs)}%)`
            }
          }
        }
      }
    }
  }

  const isArea = type === 'area'
  const base = createBaseApexOptions(type, theme.danger)
  const resolvedData = devEntries.map((d) => (isPct ? d.resolvedPctOfBugs : d.resolved))
  const openData = devEntries.map((d) => (isPct ? d.openPctOfBugs : d.open))
  const maxVal = Math.max(0, ...resolvedData, ...openData, ...devEntries.map((d) => (isPct ? d.pctOfBugs : d.total)))
  const yMax = isPct
    ? Math.min(115, Math.max(25, Math.ceil(maxVal * 1.25)))
    : maxVal > 0
      ? maxVal + Math.max(1, Math.ceil(maxVal * 0.25))
      : 4

  return {
    hasData: true,
    series: [
      { name: 'Resueltos / QA', data: resolvedData },
      { name: 'Abiertos', data: openData }
    ],
    options: {
      ...base,
      chart: {
        ...base.chart,
        stacked: type === 'bar'
      },
      colors: [theme.success, theme.danger],
      grid: {
        borderColor: 'rgba(255,255,255,0.06)',
        strokeDashArray: 4,
        padding: { left: 8, right: 14, top: 26, bottom: 2 }
      },
      plotOptions: {
        bar: {
          borderRadius: 5,
          columnWidth: '50%'
        }
      },
      stroke: isArea
        ? { curve: 'smooth', width: 3 }
        : { show: true, width: 1, colors: ['transparent'] },
      fill: isArea
        ? {
            type: 'gradient',
            gradient: {
              type: 'vertical',
              shadeIntensity: 0.55,
              opacityFrom: 0.35,
              opacityTo: 0.0,
              stops: [0, 100]
            }
          }
        : { opacity: 0.95 },
      markers: isArea
        ? { size: 5, strokeWidth: 2, strokeColors: '#FFFFFF', hover: { size: 7 } }
        : { size: 0 },
      dataLabels: {
        enabled: true,
        offsetY: isArea ? -8 : 0,
        background: { enabled: false },
        style: { fontSize: '10px', fontWeight: 800, colors: ['#FFFFFF'] },
        formatter: (val) => {
          const n = Number(val) || 0
          if (n <= 0) return ''
          return isPct ? `${Math.round(n)}%` : `${Math.round(n)}`
        }
      },
      legend: {
        show: true,
        position: 'bottom',
        fontSize: '11px',
        labels: { colors: '#CBD5E1' }
      },
      xaxis: {
        categories,
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: { style: { colors: '#CBD5E1', fontSize: '11px', fontWeight: 600 } }
      },
      yaxis: {
        min: 0,
        max: yMax,
        tickAmount: 4,
        labels: {
          style: { colors: '#64748B', fontSize: '10px' },
          formatter: (v) => (isPct ? `${Math.round(v)}%` : `${Math.round(v)}`)
        }
      },
      tooltip: {
        theme: 'dark',
        y: {
          formatter: (v, opts) => {
            const d = devEntries[opts?.dataPointIndex ?? 0]
            if (!d) return `${v}`
            const sIdx = opts?.seriesIndex ?? 0
            const countVal = sIdx === 0 ? d.resolved : d.open
            const pctVal = sIdx === 0 ? d.resolvedPctOfBugs : d.openPctOfBugs
            return `${countVal} bug(s) (${fmtNum(pctVal)}% del total de errores)`
          }
        }
      }
    }
  }
})

// ============================================================================
// 5. MODAL EJECUTIVO AUDITABLE CON FILTROS `<select>` DESBLOQUEADOS
// ============================================================================
const auditModal = reactive({
  isOpen: false,
  kpiKey: '',
  kpiTag: '',
  title: '',
  currentValueBadge: '',
  accentHex: '#00E5FF',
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

function openKpiModal(kind, payload = {}) {
  resetAuditModalFilters()
  const theme = activeTheme.value.colors

  if (kind === 'kpi1') {
    auditModal.kpiKey = 'kpi1'
    auditModal.kpiTag = 'KPI 1 · Avance General'
    auditModal.title = 'Avance General del Sprint'
    auditModal.currentValueBadge = `${fmtNum(kpi1.value.avgPct)}% avance`
    auditModal.accentHex = theme.primary
    auditModal.explanation =
      'Calcula el porcentaje real de avance de todas las tareas del Sprint usando la escala oficial unificada: Aprobado (100%), Listo para QA (90%), PR Aprobado (70%), En Revisión (50%), En Progreso (25%) y Por Hacer / Pausado / Bloqueado / Rechazado (0%).'
    auditModal.subMetrics = [
      {
        label: 'Universo del Sprint',
        value: `${fmtNum(kpi1.value.avgPct)}%`,
        hint: `${kpi1.value.totalCount} tareas evaluadas`,
        tasks: kpi1.value.tasks
      },
      {
        label: 'Aprobadas (100%)',
        value: `${kpi1.value.approvedCount}`,
        hint: 'Cerradas y certificadas',
        tasks: kpi1.value.tasks.filter((t) => t.statusInfo.isApproved)
      },
      {
        label: 'Activas (> 0%)',
        value: `${kpi1.value.progressedCount}`,
        hint: 'Con avance registrado',
        tasks: kpi1.value.tasks.filter((t) => t.progressPct > 0)
      },
      {
        label: 'En Marcha (25% - 90%)',
        value: `${kpi1.value.activeInFlightCount}`,
        hint: 'En desarrollo, PR o QA',
        tasks: kpi1.value.tasks.filter((t) => t.progressPct > 0 && t.progressPct < 100)
      }
    ]
    auditModal.baseTasks = kpi1.value.tasks
    if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      }
    }
  } else if (kind === 'kpi2') {
    const statusItem = payload.statusItem || null
    const selectedGroup = payload.group || null
    auditModal.kpiKey = 'kpi2'
    auditModal.kpiTag = 'KPI 2 · Estado del Trabajo'
    auditModal.title = statusItem
      ? `Estado del Trabajo: ${statusItem.label}`
      : selectedGroup
        ? `Estado del Trabajo: ${selectedGroup.label}`
        : 'Listo para Entregar y Estado del Trabajo'
    auditModal.currentValueBadge = statusItem
      ? `${statusItem.count} tareas (${fmtNum(statusItem.pct)}%)`
      : `${fmtNum(kpi2.value.readyPct)}% (${kpi2.value.readyCount} de ${kpi2.value.totalCount})`
    auditModal.accentHex = statusItem
      ? resolveStatusThemeColor(statusItem.key, statusItem.fallbackHex)
      : theme.success
    auditModal.explanation =
      'Desglosa el 100% de las tareas del CSV en los 9 estados reales de ClickUp sin duplicar co-asignaciones, destacando cuántas entregas están en recta final (Aprobado, Listo para QA y PR Aprobado).'
    auditModal.subMetrics = [
      {
        label: 'Listas / Recta Final',
        value: `${kpi2.value.readyCount} (${fmtNum(kpi2.value.readyPct)}%)`,
        hint: 'Aprobado + Listo QA + PR Aprobado',
        tasks: kpi2.value.readyTasks
      },
      {
        label: 'Aprobadas (100%)',
        value: `${kpi2.value.approvedOnlyCount}`,
        hint: 'Entregadas al 100%',
        tasks: kpi2.value.allTasks.filter((t) => t.statusInfo.isApproved)
      },
      {
        label: 'Listo QA / PR Aprobado',
        value: `${kpi2.value.qaAndPrReadyCount}`,
        hint: '90% y 70% de avance',
        tasks: kpi2.value.qaAndPrTasks || []
      },
      {
        label: 'En Construcción / Cola',
        value: `${kpi2.value.totalCount - kpi2.value.readyCount}`,
        hint: 'En Revisión, Progreso, Por Hacer o Frenadas',
        tasks: kpi2.value.allTasks.filter((t) => !t.statusInfo.isFinalStretch)
      }
    ]
    auditModal.baseTasks = kpi2.value.allTasks
    if (statusItem) {
      auditModal.selectedStatus = statusItem.label
    } else if (selectedGroup) {
      auditModal.activeSubFilterLabel = selectedGroup.label
      auditModal.filteredSubsetTasks = selectedGroup.tasks
    } else if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      }
    }
  } else if (kind === 'kpi3') {
    const selectedPill = payload.pill || null
    auditModal.kpiKey = 'kpi3'
    auditModal.kpiTag = 'KPI 3 · ¿En qué se trabaja?'
    auditModal.title = selectedPill
      ? `Tipo Agile: ${selectedPill.label}`
      : '¿En qué se trabaja? — Nomenclatura Agile Estándar'
    auditModal.currentValueBadge = selectedPill
      ? `${selectedPill.count} (${fmtNum(selectedPill.pct)}%)`
      : `${kpi3.value.totalCount} tareas del Sprint`
    auditModal.accentHex = selectedPill
      ? resolvePillThemeColor(selectedPill.key, selectedPill.borderHex)
      : theme.primary
    auditModal.explanation =
      'Clasifica el universo del Sprint bajo la nomenclatura Agile estándar: Historia de Usuario, Épica / Hito, Tarea Técnica y Bug / Error.'
    auditModal.subMetrics = kpi3.value.pills.map((p) => ({
      label: p.label,
      value: `${p.count} (${fmtNum(p.pct)}%)`,
      hint: 'Filtrar este tipo Agile',
      tasks: p.tasks
    }))
    auditModal.baseTasks = model.value.normalizedTasks
    if (selectedPill) {
      auditModal.selectedType = selectedPill.label
      auditModal.activeSubFilterLabel = selectedPill.label
    }
  } else if (kind === 'kpi4') {
    auditModal.kpiKey = 'kpi4'
    auditModal.baseTasks = model.value.normalizedTasks
    if (model.value.isTimeLoggedMode) {
      auditModal.kpiTag = 'KPI 4 · Horas Invertidas (App Web)'
      auditModal.title = 'Horas Invertidas y Consolidación Padre / Subtareas'
      auditModal.currentValueBadge = kpi4.value.totalHoursFormatted
      auditModal.accentHex = theme.primary
      auditModal.explanation =
        'Consolida las horas reales registradas en Time Logged para todos los desarrolladores de App Web sin pérdida ni doble conteo entre Épicas padres y subtareas hijas.'
      auditModal.subMetrics = [
        {
          label: 'Con Horas Registradas',
          value: kpi4.value.totalHoursFormatted,
          hint: `${kpi4.value.tasksWithHours.length} ítems con horas activas`,
          tasks: kpi4.value.tasksWithHours
        },
        {
          label: 'Promedio por Tarea',
          value: kpi4.value.avgHoursPerTaskFormatted,
          hint: `Sobre ${model.value.totalTasks} tareas`,
          tasks: model.value.normalizedTasks
        },
        {
          label: 'Horas en Listas',
          value: `${fmtNum(kpi4.value.readyHoursPct)}%`,
          hint: kpi4.value.readyHoursFormatted,
          tasks: kpi2.value.readyTasks
        },
        {
          label: 'Frenos / Urgencias',
          value: `${kpi4.value.stoppedCount} det. · ${kpi4.value.criticalPriorityCount} urg.`,
          hint: 'Bloqueadas, pausadas o críticas',
          tasks: kpi4.value.combinedAlertTasks
        }
      ]
    } else {
      auditModal.kpiTag = 'KPI 4 · Frenos y Urgencias'
      auditModal.title = 'Tareas Detenidas y Prioridades Críticas'
      auditModal.currentValueBadge = `${fmtNum(kpi4.value.stoppedPct)}% detenidas`
      auditModal.accentHex = theme.danger
      auditModal.explanation =
        'Identifica las tareas frenadas en Bloqueado, Pausado o Rechazado, además de las marcadas con prioridad Urgent o High en ClickUp.'
      auditModal.subMetrics = [
        {
          label: 'Total Detenidas',
          value: `${kpi4.value.stoppedCount} (${fmtNum(kpi4.value.stoppedPct)}%)`,
          hint: 'Bloqueado + Pausado + Rechazado',
          tasks: kpi4.value.stoppedTasks
        },
        {
          label: 'Bloq. / Rechazadas',
          value: `${kpi4.value.blockedOrRejectedCount}`,
          hint: 'Impedimento o devolución QA',
          tasks: model.value.normalizedTasks.filter((t) => t.statusInfo.isBlockedOrRejected)
        },
        {
          label: 'En Pausa',
          value: `${kpi4.value.pausedCount}`,
          hint: 'Trabajo en espera',
          tasks: model.value.normalizedTasks.filter((t) => t.statusInfo.canonical === 'pausado')
        },
        {
          label: 'Prioridad Crítica',
          value: `${kpi4.value.criticalPriorityCount}`,
          hint: 'Urgent + High en ClickUp',
          tasks: kpi4.value.criticalTasks
        }
      ]
      if (!payload.subFilterLabel && kpi4.value.combinedAlertTasks.length > 0) {
        auditModal.activeSubFilterLabel = 'Frenos y Críticas'
        auditModal.filteredSubsetTasks = kpi4.value.combinedAlertTasks
      }
    }
    if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      }
    }
  } else if (kind === 'kpi5') {
    const stRev = kpi5.value.stages[0]
    const stPr = kpi5.value.stages[1]
    const stQa = kpi5.value.stages[2]
    auditModal.kpiKey = 'kpi5'
    auditModal.kpiTag = 'KPI 5 · Espera y Dificultad'
    auditModal.title = 'Cuellos de Botella Post-Desarrollo y Complejidad'
    auditModal.currentValueBadge = `${fmtNum(kpi5.value.avgWaitDays)}d espera media`
    auditModal.accentHex = theme.warning
    auditModal.explanation = `Mide los días de espera desde Fecha de Fin (DES) hasta el corte del CSV (${kpi5.value.cutoffFormatted}) en En Revisión, PR Aprobado y Listo para QA, junto con el desglose por Complejidad.`
    auditModal.subMetrics = [
      {
        label: 'En Revisión',
        value: `${fmtNum(stRev?.avgDays || 0)}d`,
        hint: `${stRev?.count || 0} tareas (${kpi5.value.inReviewWithoutApproverCount} sin MR)`,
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
        label: 'Sin Aprobador MR',
        value: `${kpi5.value.inReviewWithoutApproverCount}`,
        hint: `Cobertura MR: ${fmtNum(kpi5.value.mrApproverCoveragePct)}%`,
        tasks: (stRev?.tasks || []).filter((t) => !t.hasMrApprover)
      }
    ]
    auditModal.baseTasks = kpi5.value.allTasks
    if (payload.stageItem) {
      auditModal.selectedStatus = payload.stageItem.label
      auditModal.activeSubFilterLabel = payload.stageItem.label
    } else if (payload.complexityItem) {
      auditModal.activeSubFilterLabel = `Complejidad: ${payload.complexityItem.complexity}`
      auditModal.filteredSubsetTasks = payload.complexityItem.tasks
    } else if (payload.subFilterLabel) {
      if (payload.subFilterLabel === 'En cola') {
        auditModal.activeSubFilterLabel = 'En cola (Rev / PR / QA)'
        auditModal.filteredSubsetTasks = kpi5.value.waitingTasks
      } else {
        const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
        if (found) {
          auditModal.activeSubFilterLabel = found.label
          auditModal.filteredSubsetTasks = found.tasks
        }
      }
    } else if (kpi5.value.waitingTasks.length > 0) {
      auditModal.activeSubFilterLabel = 'En cola (Rev / PR / QA)'
      auditModal.filteredSubsetTasks = kpi5.value.waitingTasks
    }
  } else if (kind === 'kpi6') {
    const dev = payload.developer || null
    const isUnassignedCard = Boolean(payload.unassignedOnly)
    auditModal.kpiKey = 'kpi6'
    auditModal.kpiTag = 'KPI 6 · Ritmo por Persona'
    if (isUnassignedCard) {
      auditModal.title = 'Tareas Sin Responsable Asignado'
      auditModal.currentValueBadge = `${kpi6.value.unassignedCount} tareas (${fmtNum(kpi6.value.unassignedPct)}%)`
      auditModal.accentHex = theme.warning
      auditModal.explanation =
        'Lista las filas del CSV cuyo campo Assignee viene vacío o [] en ClickUp para facilitar su asignación inmediata.'
      auditModal.subMetrics = [
        {
          label: 'Sin Responsable',
          value: `${kpi6.value.unassignedCount}`,
          hint: `${fmtNum(kpi6.value.unassignedPct)}% del Sprint`,
          tasks: kpi6.value.unassignedTasks
        },
        {
          label: 'En Recta Final',
          value: `${kpi6.value.unassignedTasks.filter((t) => t.statusInfo.isFinalStretch).length}`,
          hint: 'Listas / QA / PR sin dueño',
          tasks: kpi6.value.unassignedTasks.filter((t) => t.statusInfo.isFinalStretch)
        },
        {
          label: 'Por Hacer',
          value: `${kpi6.value.unassignedTasks.filter((t) => t.statusInfo.workGroupKey === 'todo').length}`,
          hint: 'En cola inicial',
          tasks: kpi6.value.unassignedTasks.filter((t) => t.statusInfo.workGroupKey === 'todo')
        },
        {
          label: 'Detenidas',
          value: `${kpi6.value.unassignedTasks.filter((t) => t.statusInfo.isStopped).length}`,
          hint: 'Bloqueadas o rechazadas',
          tasks: kpi6.value.unassignedTasks.filter((t) => t.statusInfo.isStopped)
        }
      ]
      auditModal.baseTasks = model.value.normalizedTasks
      auditModal.activeSubFilterLabel = 'Sin Responsable'
      auditModal.filteredSubsetTasks = kpi6.value.unassignedTasks
    } else if (dev) {
      auditModal.title = `Ritmo Individual: ${dev.name}`
      auditModal.currentValueBadge = model.value.isTimeLoggedMode
        ? `${dev.progressPct}% · ⏱ ${dev.formattedHours}`
        : `${dev.progressPct}% avance · ${dev.totalTasks} tareas`
      auditModal.accentHex = theme.primary
      auditModal.explanation =
        'Muestra el 100% de las tareas, subtareas y Épicas asignadas a este integrante bajo la escala oficial ponderada.'
      const devSubs = [
        {
          label: 'Todas sus Tareas',
          value: `${dev.progressPct}%`,
          hint: `${dev.totalTasks} ítems asignados`,
          tasks: dev.tasks
        },
        {
          label: 'Aprobadas (100%)',
          value: `${dev.approvedCount}`,
          hint: `${dev.inCourseCount} en curso / pendientes`,
          tasks: dev.tasks.filter((t) => t.statusInfo.isApproved)
        },
        {
          label: 'Días Construcción Prom.',
          value: dev.avgBuildDays !== null ? `${fmtNum(dev.avgBuildDays)}d` : 'En curso',
          hint: 'Start Date → Fecha Fin (DES)',
          tasks: dev.tasks
        }
      ]
      if (model.value.isTimeLoggedMode) {
        devSubs.push({
          label: 'Horas Invertidas',
          value: dev.formattedHours,
          hint: 'Time Logged consolidado',
          tasks: dev.tasks
        })
      } else {
        devSubs.push({
          label: 'Bug / Error',
          value: `${dev.tasks.filter((t) => t.typeKey === 'bugs').length}`,
          hint: 'Errores bajo su cargo',
          tasks: dev.tasks.filter((t) => t.typeKey === 'bugs')
        })
      }
      auditModal.subMetrics = devSubs
      auditModal.baseTasks = dev.tasks
    } else {
      auditModal.title = 'Ritmo por Persona — Equipo Completo'
      auditModal.currentValueBadge = `${kpi6.value.developers.length} integrantes activos`
      auditModal.accentHex = theme.primary
      auditModal.explanation =
        'Compara el avance porcentual oficial, volumen de entregas y tiempos por cada integrante activo del Sprint.'
      auditModal.subMetrics = [
        {
          label: 'Con Responsable',
          value: `${model.value.normalizedTasks.filter((t) => !t.assignees.isUnassigned).length}`,
          hint: `${kpi6.value.developers.length} integrantes`,
          tasks: model.value.normalizedTasks.filter((t) => !t.assignees.isUnassigned)
        },
        {
          label: 'Avance General',
          value: `${fmtNum(kpi1.value.avgPct)}%`,
          hint: `Mediana ${kpi1.value.medianPct}%`,
          tasks: model.value.normalizedTasks
        },
        {
          label: 'Sin Responsable',
          value: `${kpi6.value.unassignedCount}`,
          hint: `${fmtNum(kpi6.value.unassignedPct)}% del Sprint`,
          tasks: kpi6.value.unassignedTasks
        },
        model.value.isTimeLoggedMode
          ? {
              label: 'Horas Totales Equipo',
              value: kpi4.value.totalHoursFormatted,
              hint: 'Time Logged consolidado',
              tasks: kpi4.value.tasksWithHours
            }
          : {
              label: 'Recta Final',
              value: `${kpi2.value.readyCount}`,
              hint: `${fmtNum(kpi2.value.readyPct)}% del Sprint`,
              tasks: kpi2.value.readyTasks
            }
      ]
      auditModal.baseTasks = model.value.normalizedTasks
    }
  } else if (kind === 'kpi7') {
    const topModule = kpi7.value.byModule[0]
    auditModal.kpiKey = 'kpi7'
    auditModal.kpiTag = 'KPI 7 · Errores y Quién los Resuelve'
    auditModal.title = 'Trazabilidad de Bug / Error, Origen y Apoyo Cruzado'
    auditModal.currentValueBadge = `${kpi7.value.totalBugs} bugs (${fmtNum(kpi7.value.resolvedPct)}% resueltos)`
    auditModal.accentHex = theme.danger
    auditModal.explanation =
      'Analiza todos los ítems Bug / Error: quién los resuelve, de qué tarea padre provienen (Parent ID) y si existe apoyo cruzado entre desarrolladores.'
    auditModal.subMetrics = [
      {
        label: 'Total Reportados',
        value: `${kpi7.value.totalBugs}`,
        hint: `${kpi7.value.resolvedCount} resueltos · ${kpi7.value.openCount} abiertos`,
        tasks: kpi7.value.bugsTasks
      },
      {
        label: 'Resueltos / En QA',
        value: `${kpi7.value.resolvedCount}`,
        hint: `${fmtNum(kpi7.value.resolvedPct)}% solucionados`,
        tasks: kpi7.value.bugsTasks.filter(
          (b) =>
            b.statusInfo.isApproved ||
            b.statusInfo.canonical === 'listo para qa' ||
            b.statusInfo.canonical === 'en qa'
        )
      },
      {
        label: 'Apoyo Cruzado',
        value: `${kpi7.value.crossSupportCount}`,
        hint: 'Resueltos por otro dev',
        tasks: kpi7.value.crossSupportTasks
      },
      {
        label: 'Módulo Principal',
        value: topModule ? `${topModule.module} (${topModule.count})` : '0 fallos',
        hint: topModule ? `${fmtNum(topModule.pct)}% de bugs` : 'Sin módulos afectados',
        tasks: topModule ? topModule.tasks : []
      }
    ]
    auditModal.baseTasks =
      kpi7.value.bugsTasks.length > 0 ? kpi7.value.bugsTasks : model.value.normalizedTasks
    if (kpi7.value.bugsTasks.length === 0) {
      auditModal.selectedType = 'Bug / Error'
    }
    if (payload.subFilterLabel) {
      const found = auditModal.subMetrics.find((s) => s.label === payload.subFilterLabel)
      if (found) {
        auditModal.activeSubFilterLabel = found.label
        auditModal.filteredSubsetTasks = found.tasks
      }
    }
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

// Opciones de Estado siempre desbloqueadas sobre el pool base completo del Modal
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
      const tCanon = String(t.statusInfo?.canonical || '').toLowerCase().trim()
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
        t.createdBy.fullLabel.toLowerCase().includes(q) ||
        t.mrApprover.fullLabel.toLowerCase().includes(q)
      )
    }

    return true
  })
})

function statusBadgeInlineStyle(task) {
  const statusKey = String(task.statusInfo?.canonical || 'por hacer').replace(/\s+/g, '_')
  const hex = resolveStatusThemeColor(statusKey, '#94A3B8')
  return {
    borderColor: `${hex}66`,
    backgroundColor: `${hex}1A`,
    color: hex
  }
}
</script>

<template>
  <div class="bento-theme-scope space-y-4 transition-all duration-300 ease-out" :style="themeCssVars">
    <!-- Filtro SVG global para resplandor Neon Glow en curvas y nodos -->
    <svg class="sr-only" width="0" height="0" aria-hidden="true">
      <defs>
        <filter id="bento-neon-glow" x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="3.5" result="coloredBlur" />
          <feMerge>
            <feMergeNode in="coloredBlur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
    </svg>

    <!-- ==================================================================== -->
    <!-- 1. BARRA DE CONTROL EJECUTIVA (PESTAÑAS DE FOCO, CORTE WEB Y TEMAS)  -->
    <!-- ==================================================================== -->
    <div
      class="flex flex-col xl:flex-row xl:items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0B0F17]/90 px-3.5 py-2.5 shadow-inner transition-all duration-300 ease-out"
    >
      <!-- Izquierda: Pestañas de Foco (Panel Completo | Equipo | Complejidad | Panorama) -->
      <div class="flex items-center gap-2 flex-wrap" @click.stop>
        <div
          class="inline-flex items-center rounded-xl border border-white/10 bg-[#111827] p-1 gap-1 flex-wrap"
          role="tablist"
          aria-label="Vistas del Dashboard"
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
                ? 'text-[#0B0F17] shadow-sm'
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
          v-if="isTimeLoggedContext"
          class="flex items-center gap-2 flex-wrap rounded-xl border px-2.5 py-1 text-xs bg-[#111827]/90 transition-all duration-300 ease-out"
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
            class="cursor-pointer rounded-lg border border-white/10 bg-[#0B0F17] px-2 py-1 text-[11px] font-mono text-white focus:outline-none"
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
            class="rounded-lg border border-white/10 bg-[#0B0F17] px-2 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none"
            title="Fecha inicial"
          />
          <span class="text-slate-500 font-mono text-[10px]">→</span>
          <input
            v-model="dateFilterTo"
            type="date"
            class="rounded-lg border border-white/10 bg-[#0B0F17] px-2 py-0.5 text-[11px] font-mono text-slate-200 focus:outline-none"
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
          Total activo: <strong class="text-white">{{ model.totalTasks }}</strong> tareas CSV
        </span>

        <div ref="themeMenuRef" class="relative">
          <button
            type="button"
            class="cursor-pointer inline-flex items-center gap-2 rounded-xl border bg-[#111827] px-3 py-1.5 text-xs font-bold text-white transition-all duration-300 ease-out"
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
            class="absolute right-0 mt-1.5 z-50 w-52 rounded-xl border border-white/15 bg-[#0B0F17]/95 p-1.5 shadow-2xl backdrop-blur-xl"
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
    <!-- 2. FILA SUPERIOR — 4 CAJAS KPI REACTIVAS AL TEMA                     -->
    <!-- ==================================================================== -->
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
      <!-- CAJA 1: KPI 1 — Avance General (%) -->
      <article
        role="button"
        tabindex="0"
        class="bento-neon-card group cursor-pointer rounded-2xl border border-white/10 bg-[#111827]/95 p-4 transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col justify-between"
        @click="openKpiModal('kpi1')"
        @keydown.enter="openKpiModal('kpi1')"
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
            KPI 1
            <ArrowUpRight class="h-3 w-3" />
          </span>
        </div>

        <div class="my-2.5 flex items-baseline gap-2">
          <span class="font-mono text-3xl sm:text-4xl font-black tracking-tight text-white">
            {{ fmtNum(kpi1.avgPct) }}%
          </span>
          <span class="text-xs font-medium text-slate-400">del Sprint</span>
        </div>

        <div class="space-y-2">
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              class="h-full rounded-full transition-all duration-500 ease-out"
              :style="{
                width: `${Math.min(100, Math.max(0, kpi1.avgPct))}%`,
                backgroundColor: activeTheme.colors.primary,
                boxShadow: `0 0 10px ${activeTheme.colors.primary}99`
              }"
            />
          </div>
          <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
            <span class="rounded bg-white/[0.04] border border-white/5 px-2 py-0.5 text-slate-300">
              Mediana: <strong class="text-white">{{ kpi1.medianPct }}%</strong>
            </span>
            <button
              type="button"
              class="cursor-pointer rounded bg-white/[0.04] border border-white/10 hover:border-white/30 px-2 py-0.5 text-slate-300 transition"
              @click.stop="openKpiModal('kpi1', { subFilterLabel: 'Activas (> 0%)' })"
            >
              Activas: <strong class="text-white">{{ kpi1.progressedCount }}/{{ kpi1.totalCount }}</strong>
            </button>
          </div>
        </div>
      </article>

      <!-- CAJA 2: KPI 2 — Listo para Entregar (% y Cantidad) -->
      <article
        role="button"
        tabindex="0"
        class="bento-neon-card group cursor-pointer rounded-2xl border border-white/10 bg-[#111827]/95 p-4 transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col justify-between"
        @click="openKpiModal('kpi2')"
        @keydown.enter="openKpiModal('kpi2')"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
            <CheckCircle2 class="h-4 w-4 transition-colors duration-300" :style="{ color: activeTheme.colors.success }" />
            Listo para Entregar
          </span>

          <div
            class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[10px] font-mono"
            @click.stop
          >
            <button
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.kpi2Card === 'pct' ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.kpi2Card === 'pct' ? { backgroundColor: activeTheme.colors.success } : {}"
              @click.stop="unitModes.kpi2Card = 'pct'"
            >
              %
            </button>
            <button
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.kpi2Card === 'count' ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.kpi2Card === 'count' ? { backgroundColor: activeTheme.colors.success } : {}"
              @click.stop="unitModes.kpi2Card = 'count'"
            >
              Cant.
            </button>
          </div>
        </div>

        <div class="my-2.5 flex items-baseline gap-2">
          <span
            class="font-mono text-3xl sm:text-4xl font-black tracking-tight transition-colors duration-300"
            :style="{ color: activeTheme.colors.success }"
          >
            {{
              unitModes.kpi2Card === 'pct'
                ? `${fmtNum(kpi2.readyPct)}%`
                : `${kpi2.readyCount}/${kpi2.totalCount}`
            }}
          </span>
          <span class="text-xs font-medium text-slate-400">
            {{
              unitModes.kpi2Card === 'pct'
                ? `${kpi2.readyCount} de ${kpi2.totalCount} tareas`
                : `${fmtNum(kpi2.readyPct)}% en recta final`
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
            @click.stop="openKpiModal('kpi2', { subFilterLabel: 'Aprobadas (100%)' })"
          >
            Aprobadas: <strong>{{ kpi2.approvedOnlyCount }}</strong>
          </button>
          <button
            type="button"
            class="cursor-pointer rounded bg-white/[0.04] border border-white/10 hover:border-white/30 px-2 py-0.5 text-slate-300 transition"
            @click.stop="openKpiModal('kpi2', { subFilterLabel: 'Listo QA / PR Aprobado' })"
          >
            QA / PR: <strong class="text-white">{{ kpi2.qaAndPrReadyCount }}</strong>
          </button>
        </div>
      </article>

      <!-- CAJA 3: KPI 5 — Tiempos de Espera (Días, Cantidad, %) -->
      <article
        role="button"
        tabindex="0"
        class="bento-neon-card group cursor-pointer rounded-2xl border border-white/10 bg-[#111827]/95 p-4 transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col justify-between"
        @click="openKpiModal('kpi5')"
        @keydown.enter="openKpiModal('kpi5')"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
            <Clock class="h-4 w-4 transition-colors duration-300" :style="{ color: activeTheme.colors.warning }" />
            Tiempos de Espera
          </span>

          <div
            class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[10px] font-mono"
            @click.stop
          >
            <button
              v-for="uOpt in [{ k: 'days', l: 'Días' }, { k: 'count', l: 'Cant.' }, { k: 'pct', l: '%' }]"
              :key="uOpt.k"
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.kpi5Card === uOpt.k ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.kpi5Card === uOpt.k ? { backgroundColor: activeTheme.colors.warning } : {}"
              @click.stop="unitModes.kpi5Card = uOpt.k"
            >
              {{ uOpt.l }}
            </button>
          </div>
        </div>

        <div class="my-2.5 flex items-baseline gap-2">
          <span class="font-mono text-3xl sm:text-4xl font-black tracking-tight text-white">
            <template v-if="unitModes.kpi5Card === 'days'">
              {{ fmtNum(kpi5.avgWaitDays) }}d
            </template>
            <template v-else-if="unitModes.kpi5Card === 'count'">
              {{ kpi5.totalWaitingCount }}
            </template>
            <template v-else>
              {{ fmtNum(kpi5.waitingPctOfSprint) }}%
            </template>
          </span>
          <span class="text-xs font-medium text-slate-400">
            {{ unitModes.kpi5Card === 'days' ? 'espera media' : 'en Rev. / PR / QA' }}
          </span>
        </div>

        <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
          <button
            type="button"
            class="cursor-pointer rounded bg-white/[0.04] border border-white/10 hover:border-white/30 px-2 py-0.5 text-slate-300 transition"
            @click.stop="openKpiModal('kpi5', { subFilterLabel: 'En cola' })"
          >
            En cola: <strong class="text-white">{{ kpi5.totalWaitingCount }}</strong>
          </button>
          <button
            type="button"
            class="cursor-pointer rounded px-2 py-0.5 border transition hover:brightness-125"
            :class="
              kpi5.inReviewWithoutApproverCount > 0
                ? 'border-amber-400/40 bg-amber-400/10 text-amber-300 font-bold'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            "
            @click.stop="openKpiModal('kpi5', { subFilterLabel: 'Sin Aprobador MR' })"
          >
            {{
              kpi5.inReviewWithoutApproverCount > 0
                ? `Sin MR: ${kpi5.inReviewWithoutApproverCount}`
                : 'MR al 100%'
            }}
          </button>
        </div>
      </article>

      <!-- CAJA 4: KPI 4 — Horas Invertidas (SOLO App Web) | Frenos y Urgencias (Resto Squads) -->
      <article
        role="button"
        tabindex="0"
        class="bento-neon-card group cursor-pointer rounded-2xl border border-white/10 bg-[#111827]/95 p-4 transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col justify-between"
        @click="openKpiModal('kpi4')"
        @keydown.enter="openKpiModal('kpi4')"
      >
        <template v-if="model.isTimeLoggedMode">
          <div class="flex items-center justify-between gap-2">
            <span class="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
              <Clock class="h-4 w-4" :style="{ color: activeTheme.colors.primary }" />
              Horas Invertidas
            </span>
            <span
              class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold"
              :style="{
                borderColor: `${activeTheme.colors.primary}55`,
                backgroundColor: `${activeTheme.colors.primary}18`,
                color: activeTheme.colors.primary
              }"
            >
              App Web
            </span>
          </div>

          <div class="my-2.5 flex items-baseline gap-2">
            <span
              class="font-mono text-3xl sm:text-4xl font-black tracking-tight"
              :style="{ color: activeTheme.colors.primary }"
            >
              {{ kpi4.totalHoursFormatted }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
            <span class="rounded bg-white/[0.04] border border-white/5 px-2 py-0.5 text-slate-300">
              Prom: <strong class="text-white">{{ kpi4.avgHoursPerTaskFormatted }}</strong>
            </span>
            <button
              type="button"
              class="cursor-pointer rounded border px-2 py-0.5 transition hover:brightness-125"
              :style="{
                borderColor: `${activeTheme.colors.success}44`,
                backgroundColor: `${activeTheme.colors.success}16`,
                color: activeTheme.colors.success
              }"
              @click.stop="openKpiModal('kpi4', { subFilterLabel: 'Horas en Listas' })"
            >
              En listas: <strong>{{ fmtNum(kpi4.readyHoursPct) }}%</strong>
            </button>
          </div>
        </template>

        <template v-else>
          <div class="flex items-center justify-between gap-2">
            <span class="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
              <ShieldAlert class="h-4 w-4" :style="{ color: activeTheme.colors.danger }" />
              Frenos y Urgencias
            </span>

            <div
              class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[10px] font-mono"
              @click.stop
            >
              <button
                type="button"
                class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.kpi4Card === 'pct' ? 'text-white' : 'text-slate-400 hover:text-white'"
                :style="unitModes.kpi4Card === 'pct' ? { backgroundColor: activeTheme.colors.danger } : {}"
                @click.stop="unitModes.kpi4Card = 'pct'"
              >
                %
              </button>
              <button
                type="button"
                class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.kpi4Card === 'count' ? 'text-white' : 'text-slate-400 hover:text-white'"
                :style="unitModes.kpi4Card === 'count' ? { backgroundColor: activeTheme.colors.danger } : {}"
                @click.stop="unitModes.kpi4Card = 'count'"
              >
                Cant.
              </button>
            </div>
          </div>

          <div class="my-2.5 flex items-baseline gap-2">
            <span
              class="font-mono text-3xl sm:text-4xl font-black tracking-tight transition-colors duration-300"
              :style="{
                color: kpi4.stoppedCount > 0 ? activeTheme.colors.danger : activeTheme.colors.success
              }"
            >
              {{
                unitModes.kpi4Card === 'pct'
                  ? `${fmtNum(kpi4.stoppedPct)}%`
                  : `${kpi4.stoppedCount}`
              }}
            </span>
            <span class="text-xs font-medium text-slate-400">
              {{
                unitModes.kpi4Card === 'pct'
                  ? 'tareas detenidas'
                  : `de ${model.totalTasks} detenidas`
              }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
            <button
              type="button"
              class="cursor-pointer rounded bg-rose-500/10 border border-rose-500/30 hover:border-rose-400 px-2 py-0.5 text-rose-300 transition"
              @click.stop="openKpiModal('kpi4', { subFilterLabel: 'Bloq. / Rechazadas' })"
            >
              Bloq./Rech.: <strong>{{ kpi4.blockedOrRejectedCount }}</strong>
            </button>
            <button
              type="button"
              class="cursor-pointer rounded bg-amber-500/10 border border-amber-500/30 hover:border-amber-400 px-2 py-0.5 text-amber-300 transition"
              @click.stop="openKpiModal('kpi4', { subFilterLabel: 'Prioridad Crítica' })"
            >
              Críticas: <strong>{{ kpi4.criticalPriorityCount }}</strong>
            </button>
          </div>
        </template>
      </article>
    </div>

    <!-- ==================================================================== -->
    <!-- 3. FILA SUPERIOR DEL CUERPO PRINCIPAL (SIN HUECOS — ALTURA ALINEADA) -->
    <!--    Izquierda (8 cols): Estado del Trabajo + ¿En qué se trabaja?      -->
    <!--    Derecha (4 cols): Ritmo por Persona ocupando el 100% de la altura -->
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
        <!-- ESTADO DEL TRABAJO (KPI 2) — Los 9 Estados de ClickUp + Toggles de Series -->
        <section
          role="button"
          tabindex="0"
          class="bento-neon-card flex-1 cursor-pointer rounded-2xl border border-white/10 bg-[#111827]/95 p-4 sm:p-5 flex flex-col justify-between transition-all duration-300 ease-out"
          @click="openKpiModal('kpi2')"
          @keydown.enter="openKpiModal('kpi2')"
        >
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3 mb-4">
            <div>
              <h3 class="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
                <span>Estado del Trabajo</span>
                <span class="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-mono font-bold text-slate-300">
                  {{ kpi2.totalCount }} tareas
                </span>
              </h3>
              <p class="text-xs text-slate-400">
                Desglose completo de estados reales de ClickUp · Haz clic en el check para sumar/restar series
              </p>
            </div>

            <div class="flex items-center gap-2 flex-wrap" @click.stop>
              <div class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[11px] font-mono">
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

              <div class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[11px]">
                <button
                  v-for="opt in CHART_SWITCH_OPTIONS"
                  :key="`ws-${opt.type}`"
                  type="button"
                  class="cursor-pointer rounded-md px-2.5 py-1 font-bold transition-all duration-300 ease-out"
                  :class="chartTypes.workState === opt.type ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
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
            <!-- Gráfica Interactiva (7/12) -->
            <div class="md:col-span-7 min-h-[260px] flex items-center justify-center">
              <apexchart
                v-if="workStateChartConfig.hasData"
                :key="`ws-${chartTypes.workState}`"
                :type="chartTypes.workState"
                height="265"
                class="w-full bento-chart-canvas transition-all duration-300 ease-out"
                :options="workStateChartConfig.options"
                :series="workStateChartConfig.series"
              />
              <div
                v-else
                class="w-full rounded-xl border border-dashed border-white/10 bg-[#0B0F17]/60 py-12 text-center text-xs font-mono text-slate-400"
              >
                Carga un CSV de ClickUp para visualizar los estados reales del Sprint
              </div>
            </div>

            <!-- Tabla Lateral Interactiva de los 9 Estados de ClickUp (5/12) -->
            <div
              class="md:col-span-5 rounded-xl border border-white/10 bg-[#0B0F17]/85 overflow-hidden flex flex-col"
              @click.stop
            >
              <div class="flex items-center justify-between border-b border-white/10 bg-white/[0.03] px-3 py-2">
                <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                  Estados ClickUp ({{ kpi2.statuses.length - hiddenWorkStatusKeys.length }}/{{ kpi2.statuses.length }})
                </span>
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[10px] font-mono font-bold text-slate-200 hover:bg-white/15 transition"
                  :style="
                    hiddenWorkStatusKeys.length > 0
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

              <div class="max-h-[225px] overflow-y-auto custom-bento-scroll divide-y divide-white/5">
                <div
                  v-for="st in kpi2.statuses"
                  :key="st.key"
                  class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs transition-all duration-200 hover:bg-white/[0.04]"
                  :class="isWorkStatusVisible(st.key) ? 'opacity-100' : 'opacity-45'"
                >
                  <!-- Toggle para sumar o restar serie del gráfico -->
                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-2 shrink-0 py-0.5"
                    :title="isWorkStatusVisible(st.key) ? `Ocultar ${st.label} del gráfico` : `Mostrar ${st.label} en el gráfico`"
                    @click.stop="toggleWorkStatusSeries(st.key)"
                  >
                    <span
                      class="flex h-4 w-4 items-center justify-center rounded border transition-all duration-200"
                      :style="
                        isWorkStatusVisible(st.key)
                          ? {
                              borderColor: resolveStatusThemeColor(st.key, st.fallbackHex),
                              backgroundColor: `${resolveStatusThemeColor(st.key, st.fallbackHex)}28`
                            }
                          : { borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'transparent' }
                      "
                    >
                      <Check
                        v-if="isWorkStatusVisible(st.key)"
                        class="h-2.5 w-2.5"
                        :style="{ color: resolveStatusThemeColor(st.key, st.fallbackHex) }"
                      />
                    </span>
                    <span
                      class="h-2 w-2 rounded-full shrink-0"
                      :style="{
                        backgroundColor: resolveStatusThemeColor(st.key, st.fallbackHex),
                        boxShadow: `0 0 8px ${resolveStatusThemeColor(st.key, st.fallbackHex)}`
                      }"
                    />
                  </button>

                  <!-- Clic en fila para abrir modal pre-filtrado en ese estado -->
                  <button
                    type="button"
                    class="cursor-pointer flex-1 flex items-center justify-between gap-2 min-w-0 text-left py-0.5"
                    :title="`Auditar tareas en ${st.label}`"
                    @click.stop="openKpiModal('kpi2', { statusItem: st })"
                  >
                    <span class="font-semibold text-slate-200 truncate hover:text-white">
                      {{ st.label }}
                    </span>
                    <span class="font-mono text-[11px] shrink-0 flex items-center gap-2">
                      <strong class="text-white">{{ st.count }}</strong>
                      <span class="text-slate-400 w-11 text-right">{{ fmtNum(st.pct) }}%</span>
                    </span>
                  </button>
                </div>
              </div>

              <div class="flex items-center justify-between border-t border-white/10 bg-white/[0.03] px-3 py-1.5 font-mono text-[11px] font-bold text-white">
                <span>Total Sprint (CSV)</span>
                <span>
                  {{ kpi2.totalCount }} ·
                  <span :style="{ color: activeTheme.colors.success }">
                    {{ kpi2.totalCount > 0 ? '100%' : '0%' }}
                  </span>
                </span>
              </div>
            </div>
          </div>
        </section>

        <!-- ¿EN QUÉ SE TRABAJA? (KPI 3 — Nomenclatura Agile + Línea Protagonista Centrada) -->
        <section
          class="bento-neon-card rounded-2xl border border-white/10 bg-[#111827]/95 p-4 sm:p-5 space-y-3 transition-all duration-300 ease-out"
        >
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div
              role="button"
              tabindex="0"
              class="cursor-pointer flex items-center gap-2 hover:opacity-90"
              @click="openKpiModal('kpi3')"
              @keydown.enter="openKpiModal('kpi3')"
            >
              <Layers class="h-4 w-4 transition-colors duration-300" :style="{ color: activeTheme.colors.primary }" />
              <h3 class="text-sm sm:text-base font-extrabold text-white">
                ¿En qué se trabaja?
              </h3>
              <span class="text-xs text-slate-400 hidden sm:inline">
                · Clasificación Agile Estándar
              </span>
            </div>

            <div
              class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[11px] font-mono"
              @click.stop
            >
              <button
                type="button"
                class="cursor-pointer rounded-md px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.kpi3Pills === 'count' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'"
                @click.stop="unitModes.kpi3Pills = 'count'"
              >
                Cantidad
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-md px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.kpi3Pills === 'pct' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'"
                @click.stop="unitModes.kpi3Pills = 'pct'"
              >
                %
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <button
              v-for="pill in kpi3.pills"
              :key="pill.key"
              type="button"
              class="group cursor-pointer rounded-2xl bg-[#0B0F17]/90 px-3.5 py-3.5 text-center transition-all duration-300 ease-out hover:-translate-y-0.5 flex flex-col items-center justify-center gap-1.5"
              :style="{
                border: `1.5px solid ${resolvePillThemeColor(pill.key, pill.borderHex)}75`,
                boxShadow: `0 0 18px ${resolvePillThemeColor(pill.key, pill.borderHex)}24`
              }"
              @click.stop="openKpiModal('kpi3', { pill })"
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

              <!-- Número grande + porcentaje centrados juntos en una sola línea protagonista -->
              <div class="flex items-baseline justify-center gap-1.5 leading-none pt-0.5">
                <span
                  class="font-mono text-2xl sm:text-3xl font-black tracking-tight transition-colors duration-300"
                  :style="{ color: resolvePillThemeColor(pill.key, pill.borderHex) }"
                >
                  {{ unitModes.kpi3Pills === 'count' ? pill.count : `${fmtNum(pill.pct)}%` }}
                </span>
                <span class="font-mono text-xs sm:text-sm font-bold text-slate-300">
                  {{ unitModes.kpi3Pills === 'count' ? `(${fmtNum(pill.pct)}%)` : `(${pill.count})` }}
                </span>
              </div>
            </button>
          </div>
        </section>
      </div>

      <!-- COLUMNA DERECHA VERTICAL: RITMO POR PERSONA (KPI 6 — 100% ALTURA SIN HUECO) -->
      <aside
        v-if="activeFocusTab === 'all' || activeFocusTab === 'team'"
        class="bento-neon-card rounded-2xl border border-white/10 bg-[#111827]/95 p-4 sm:p-5 h-full flex flex-col justify-between gap-3.5 transition-all duration-300 ease-out"
        :class="activeFocusTab === 'team' ? 'lg:col-span-12' : 'lg:col-span-4'"
      >
        <div class="flex items-center justify-between gap-2 border-b border-white/10 pb-3 flex-wrap shrink-0">
          <div
            role="button"
            tabindex="0"
            class="cursor-pointer flex items-center gap-2 hover:opacity-90"
            @click="openKpiModal('kpi6')"
            @keydown.enter="openKpiModal('kpi6')"
          >
            <Users class="h-4 w-4 transition-colors duration-300" :style="{ color: activeTheme.colors.primary }" />
            <div>
              <h3 class="text-sm sm:text-base font-extrabold text-white leading-tight">
                Ritmo por Persona
              </h3>
              <p class="text-[11px] text-slate-400">
                {{ kpi6.developers.length }} integrantes activos
              </p>
            </div>
          </div>

          <div
            class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[10px] font-mono"
            @click.stop
          >
            <button
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.devColumn === 'pct' ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.devColumn === 'pct' ? { backgroundColor: activeTheme.colors.primary } : {}"
              @click.stop="unitModes.devColumn = 'pct'"
            >
              %
            </button>
            <button
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.devColumn === 'count' ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.devColumn === 'count' ? { backgroundColor: activeTheme.colors.primary } : {}"
              @click.stop="unitModes.devColumn = 'count'"
            >
              Cant.
            </button>
            <button
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.devColumn === 'days' ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.devColumn === 'days' ? { backgroundColor: activeTheme.colors.primary } : {}"
              @click.stop="unitModes.devColumn = 'days'"
            >
              Días
            </button>
            <button
              v-if="model.isTimeLoggedMode"
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 font-bold transition-all duration-300 ease-out"
              :class="unitModes.devColumn === 'hours' ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
              :style="unitModes.devColumn === 'hours' ? { backgroundColor: activeTheme.colors.primary } : {}"
              @click.stop="unitModes.devColumn = 'hours'"
            >
              Horas
            </button>
          </div>
        </div>

        <div
          v-if="kpi6.developers.length > 0"
          class="flex-1"
          :class="
            activeFocusTab === 'team'
              ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3'
              : 'space-y-2.5 max-h-[430px] overflow-y-auto pr-1 custom-bento-scroll'
          "
        >
          <div
            v-for="dev in kpi6.developers"
            :key="dev.key"
            role="button"
            tabindex="0"
            class="group cursor-pointer rounded-xl border border-white/10 bg-[#0B0F17]/90 p-3 transition-all duration-300 ease-out hover:bg-[#0B0F17]"
            :style="{ '--dev-accent': activeTheme.colors.primary }"
            @click.stop="openKpiModal('kpi6', { developer: dev })"
            @keydown.enter.stop="openKpiModal('kpi6', { developer: dev })"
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
                <template v-else-if="unitModes.devColumn === 'hours' && model.isTimeLoggedMode">
                  {{ dev.formattedHours }}
                </template>
                <template v-else>
                  {{ dev.progressPct }}%
                </template>
              </span>
            </div>

            <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10 mb-2">
              <div
                class="h-full rounded-full transition-all duration-500 ease-out"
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
                <template v-if="model.isTimeLoggedMode">
                  · <strong class="text-[#00E5FF]">⏱ {{ dev.formattedHours }}</strong>
                </template>
              </span>
            </div>
          </div>
        </div>

        <div
          v-else
          class="flex-1 flex items-center justify-center rounded-xl border border-dashed border-white/10 bg-[#0B0F17]/60 py-10 px-4 text-center text-xs font-mono text-slate-400"
        >
          Sin integrantes con tareas activas en el corte actual
        </div>

        <div
          v-if="kpi6.unassignedCount > 0"
          role="button"
          tabindex="0"
          class="cursor-pointer rounded-xl border border-amber-400/50 bg-amber-500/10 p-3 transition-all duration-300 ease-out hover:bg-amber-500/18 hover:border-amber-300 flex items-center justify-between gap-2 shrink-0"
          @click.stop="openKpiModal('kpi6', { unassignedOnly: true })"
          @keydown.enter.stop="openKpiModal('kpi6', { unassignedOnly: true })"
        >
          <div class="flex items-center gap-2 min-w-0">
            <AlertTriangle class="h-4 w-4 shrink-0 text-amber-400" />
            <span class="text-xs font-extrabold text-amber-200 truncate">
              Sin responsable: {{ kpi6.unassignedCount }}
              {{ kpi6.unassignedCount === 1 ? 'tarea' : 'tareas' }}
              ({{ fmtNum(kpi6.unassignedPct) }}%)
            </span>
          </div>
          <ArrowUpRight class="h-4 w-4 shrink-0 text-amber-300" />
        </div>
      </aside>
    </div>

    <!-- ==================================================================== -->
    <!-- 4. FILA INFERIOR DE ANCHO COMPLETO (6 COLS + 6 COLS — CERO HUECOS)   -->
    <!--    Izq. (6 cols): Espera y Dificultad (Barras Horizontales Neón)     -->
    <!--    Der. (6 cols): Errores y Quién los Resuelve (Altura Compacta)     -->
    <!-- ==================================================================== -->
    <div
      v-if="activeFocusTab === 'all' || activeFocusTab === 'complexity' || activeFocusTab === 'health'"
      class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch transition-all duration-300 ease-out"
    >
      <!-- IZQUIERDA (6 COLS): ESPERA Y DIFICULTAD (KPI 5) -->
      <section
        role="button"
        tabindex="0"
        class="bento-neon-card lg:col-span-6 h-full cursor-pointer rounded-2xl border border-white/10 bg-[#111827]/95 p-4 sm:p-5 flex flex-col justify-between transition-all duration-300 ease-out"
        @click="openKpiModal('kpi5')"
        @keydown.enter="openKpiModal('kpi5')"
      >
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/10 pb-3 mb-3.5">
          <div>
            <h3 class="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
              <Clock class="h-4 w-4 shrink-0" :style="{ color: activeTheme.colors.warning }" />
              <span>Espera y Dificultad</span>
              <span class="text-[10px] font-mono font-semibold text-slate-400">
                · Corte {{ kpi5.cutoffFormatted }}
              </span>
            </h3>
            <p class="text-[11px] text-slate-400">
              Tramos post-desarrollo y desglose por Complejidad sin solapamiento
            </p>
          </div>

          <div class="flex items-center gap-2 flex-wrap" @click.stop>
            <div class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[10px] font-mono">
              <button
                v-for="mOpt in [{ k: 'days', l: 'Días' }, { k: 'count', l: 'Cantidad' }, { k: 'pct', l: '%' }]"
                :key="`bn-u-${mOpt.k}`"
                type="button"
                class="cursor-pointer rounded px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="unitModes.bottleneckChart === mOpt.k ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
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

            <div class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[10px]">
              <button
                v-for="opt in CHART_SWITCH_OPTIONS"
                :key="`bn-${opt.type}`"
                type="button"
                class="cursor-pointer rounded px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                :class="chartTypes.bottleneck === opt.type ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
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

        <!-- MODO BARRAS: Barras Horizontales Estilizadas de Ancho Completo con Neon Glow -->
        <div
          v-if="chartTypes.bottleneck === 'bar'"
          class="flex-1 flex flex-col justify-between gap-4"
          @click.stop
        >
          <!-- 1. Etapas Post-Desarrollo -->
          <div class="space-y-2">
            <div class="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <span>Etapas en Cola Post-Desarrollo</span>
              <span>Media global: <strong class="text-white">{{ fmtNum(kpi5.avgWaitDays) }}d</strong></span>
            </div>

            <div class="space-y-2">
              <button
                v-for="st in kpi5HorizontalStages"
                :key="st.key"
                type="button"
                class="cursor-pointer w-full rounded-xl border border-white/10 bg-[#0B0F17]/85 px-3 py-2 text-left hover:border-white/25 transition-all duration-300 ease-out"
                @click.stop="openKpiModal('kpi5', { stageItem: st })"
              >
                <div class="flex items-center justify-between gap-2 text-xs mb-1.5">
                  <div class="flex items-center gap-2 min-w-0">
                    <span
                      class="h-2.5 w-2.5 rounded-full shrink-0"
                      :style="{ backgroundColor: st.color, boxShadow: `0 0 8px ${st.color}` }"
                    />
                    <span class="font-bold text-white truncate">{{ st.label }}</span>
                    <span
                      v-if="st.key === 'en_revision' && st.withoutApproverCount > 0"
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
                    class="h-full rounded-full transition-all duration-500 ease-out"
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

          <!-- 2. Desglose por Complejidad -->
          <div class="space-y-2 pt-2 border-t border-white/10">
            <div class="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <span>Desglose por Complejidad</span>
              <span>Cobertura MR: <strong class="text-emerald-300">{{ fmtNum(kpi5.mrApproverCoveragePct) }}%</strong></span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                v-for="comp in kpi5HorizontalComplexities"
                :key="comp.complexity"
                type="button"
                class="cursor-pointer rounded-xl border border-white/10 bg-[#0B0F17]/85 px-3 py-2 text-left hover:border-white/25 transition-all duration-300 ease-out"
                @click.stop="openKpiModal('kpi5', { complexityItem: comp })"
              >
                <div class="flex items-center justify-between gap-2 text-xs mb-1">
                  <span class="font-bold text-slate-200 truncate">{{ comp.complexity }}</span>
                  <span class="font-mono font-black text-white shrink-0">{{ comp.primaryValue }}</span>
                </div>
                <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07] mb-1">
                  <div
                    class="h-full rounded-full transition-all duration-500 ease-out"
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

        <!-- MODO ÁREA O TORTA -->
        <div v-else class="flex-1 min-h-[260px] flex items-center justify-center">
          <apexchart
            v-if="bottleneckChartConfig.hasData"
            :key="`bn-${chartTypes.bottleneck}`"
            :type="chartTypes.bottleneck"
            height="270"
            class="w-full bento-chart-canvas transition-all duration-300 ease-out"
            :options="bottleneckChartConfig.options"
            :series="bottleneckChartConfig.series"
          />
          <div
            v-else
            class="w-full rounded-xl border border-dashed border-white/10 bg-[#0B0F17]/60 py-10 text-center text-xs font-mono text-slate-400"
          >
            Sin tareas en espera post-desarrollo
          </div>
        </div>
      </section>

      <!-- DERECHA (6 COLS): ERRORES Y QUIÉN LOS RESUELVE (KPI 7 — ALTURA COMPACTA PAREJA) -->
      <section
        role="button"
        tabindex="0"
        class="bento-neon-card lg:col-span-6 h-full cursor-pointer rounded-2xl border border-white/10 bg-[#111827]/95 p-4 sm:p-5 flex flex-col justify-between transition-all duration-300 ease-out"
        @click="openKpiModal('kpi7')"
        @keydown.enter="openKpiModal('kpi7')"
      >
        <div>
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/10 pb-3 mb-3">
            <div>
              <h3 class="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                <Bug class="h-4 w-4 shrink-0" :style="{ color: activeTheme.colors.danger }" />
                <span>Errores y Quién los Resuelve</span>
                <span
                  class="rounded-full px-2 py-0.5 text-[10px] font-mono font-bold border"
                  :class="
                    kpi7.totalBugs > 0
                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                      : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  "
                >
                  {{ kpi7.totalBugs }} bugs
                </span>
              </h3>
              <p class="text-[11px] text-slate-400">
                Resolución de Bug / Error, origen de tarea padre y apoyo cruzado
              </p>
            </div>

            <div class="flex items-center gap-2 flex-wrap" @click.stop>
              <div class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[10px] font-mono">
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

              <div class="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0F17] p-0.5 text-[10px]">
                <button
                  v-for="opt in CHART_SWITCH_OPTIONS"
                  :key="`bg-${opt.type}`"
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 font-bold transition-all duration-300 ease-out"
                  :class="chartTypes.bugs === opt.type ? 'text-[#0B0F17]' : 'text-slate-400 hover:text-white'"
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
              @click.stop="openKpiModal('kpi7', { subFilterLabel: 'Resueltos / En QA' })"
            >
              Resueltos: {{ kpi7.resolvedCount }} ({{ fmtNum(kpi7.resolvedPct) }}%)
            </button>
            <span class="rounded bg-rose-500/12 border border-rose-500/30 px-2 py-0.5 text-rose-300 font-bold">
              Abiertos: {{ kpi7.openCount }} ({{ fmtNum(kpi7.openPct) }}%)
            </span>
            <button
              v-if="kpi7.crossSupportCount > 0"
              type="button"
              class="cursor-pointer rounded bg-cyan-500/15 border border-cyan-400/40 hover:border-cyan-300 px-2 py-0.5 text-cyan-300 font-bold transition"
              @click.stop="openKpiModal('kpi7', { subFilterLabel: 'Apoyo Cruzado' })"
            >
              🤝 Apoyo cruzado: {{ kpi7.crossSupportCount }}
            </button>
            <span
              v-if="kpi7.byReporter.length > 0"
              class="rounded bg-white/[0.04] border border-white/10 px-2 py-0.5 text-slate-300 truncate max-w-[190px]"
              :title="`Reportado por: ${kpi7.byReporter.map((r) => `${r.name} (${r.count})`).join(', ')}`"
            >
              Creado por: {{ kpi7.byReporter[0].name }}
            </span>
          </div>
        </div>

        <div class="flex-1 flex flex-col justify-center min-h-[215px]">
          <apexchart
            v-if="bugsChartConfig.hasData"
            :key="`bg-${chartTypes.bugs}`"
            :type="chartTypes.bugs"
            height="225"
            class="w-full bento-chart-canvas transition-all duration-300 ease-out"
            :options="bugsChartConfig.options"
            :series="bugsChartConfig.series"
          />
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

        <div
          class="mt-3 pt-2.5 border-t border-white/10 flex items-center justify-between gap-2 flex-wrap text-[10.5px] font-mono text-slate-300"
        >
          <span class="text-slate-400">
            {{ kpi7.byModule.length > 0 ? 'Origen / Módulos:' : 'Estado de calidad:' }}
          </span>
          <div v-if="kpi7.byModule.length > 0" class="flex items-center gap-1.5 flex-wrap">
            <span
              v-for="mod in kpi7.byModule.slice(0, 4)"
              :key="mod.module"
              class="rounded bg-[#0B0F17] border border-white/10 px-2 py-0.5 text-slate-200"
            >
              {{ mod.module }}: <strong>{{ mod.count }}</strong>
            </span>
          </div>
          <span v-else class="text-emerald-300 font-bold">
            Sin bloqueos por defectos en QA / Producción
          </span>
        </div>
      </section>
    </div>

    <!-- ==================================================================== -->
    <!-- 5. MODAL EJECUTIVO AUDITABLE (`z-[9999]`, `max-w-6xl w-[95vw]`)      -->
    <!-- ==================================================================== -->
    <Teleport to="body">
      <div
        v-if="auditModal.isOpen"
        class="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-5 bg-black/85 backdrop-blur-md"
        @click.self="closeAuditModal"
      >
        <div
          class="relative w-[95vw] max-w-6xl max-h-[92vh] flex flex-col rounded-2xl border border-white/15 bg-[#0B0F17] shadow-[0_0_70px_rgba(0,0,0,0.95)] text-slate-100 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <!-- 1. Encabezado con Z-Index limpio y botón X despejado -->
          <div class="flex items-start justify-between gap-4 border-b border-white/10 bg-[#111827] p-4 sm:p-5 pr-14 relative shrink-0">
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
                  class="rounded-full px-3 py-0.5 text-xs font-mono font-black text-[#0B0F17]"
                  :style="{ backgroundColor: auditModal.accentHex }"
                >
                  {{ auditModal.currentValueBadge }}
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

          <!-- 2. Tarjetas de Sub-Métricas del KPI (Resaltan filtro activo arriba) -->
          <div
            v-if="auditModal.subMetrics.length > 0"
            class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 border-b border-white/10 bg-[#0e1420] px-4 sm:px-5 py-3 shrink-0"
          >
            <button
              v-for="(sub, sIdx) in auditModal.subMetrics"
              :key="sIdx"
              type="button"
              class="cursor-pointer rounded-xl border p-2.5 text-left transition-all duration-200"
              :class="
                auditModal.activeSubFilterLabel === sub.label
                  ? 'bg-white/[0.08]'
                  : 'border-white/10 bg-[#111827]/90 hover:border-white/25'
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

          <!-- 3. Barra Global Reparada de Filtros: Búsqueda + Select Estado + Select Tipo Agile + Ver todas (Y) -->
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 border-b border-white/10 bg-[#111827]/80 px-4 sm:px-5 py-3 shrink-0">
            <div class="relative flex-1 max-w-md">
              <Search class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                v-model="auditModal.searchQuery"
                type="text"
                placeholder="Buscar Task ID, tarea, responsable, padre, estado..."
                class="w-full rounded-xl border border-white/10 bg-[#0B0F17] pl-9 pr-3 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
              />
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <select
                v-model="auditModal.selectedStatus"
                class="cursor-pointer rounded-xl border border-white/15 bg-[#0B0F17] px-3 py-1.5 text-xs font-mono text-white focus:border-[#00E5FF] focus:outline-none"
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
                class="cursor-pointer rounded-xl border border-white/15 bg-[#0B0F17] px-3 py-1.5 text-xs font-mono text-white focus:border-[#00E5FF] focus:outline-none"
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

          <!-- 4. Tabla Auditable Sin Recorte Lateral (`table-fixed`, CLICKUP 100% visible) -->
          <div class="flex-1 overflow-y-auto p-4 sm:p-5 custom-bento-scroll">
            <div
              v-if="modalDisplayedTasks.length > 0"
              class="overflow-x-auto rounded-xl border border-white/10 bg-[#111827]/80"
            >
              <table class="w-full table-fixed text-left text-xs border-collapse">
                <thead class="border-b border-white/10 bg-[#0B0F17] text-[10px] font-mono uppercase text-slate-400">
                  <tr>
                    <th class="w-[10%] px-2.5 py-2.5">Task ID</th>
                    <th class="w-[24%] px-2.5 py-2.5">Tarea / Relación Padre</th>
                    <th class="w-[13%] px-2 py-2.5">Tipo Agile</th>
                    <th class="w-[13%] px-2 py-2.5">Responsable</th>
                    <th class="w-[13%] px-2 py-2.5 text-center">Estado · %</th>
                    <th class="w-[10%] px-2 py-2.5 text-center">Prio / Dif.</th>
                    <th class="w-[9%] px-2 py-2.5 text-center">
                      <template v-if="auditModal.kpiKey === 'kpi5'">Espera</template>
                      <template v-else-if="model.isTimeLoggedMode">Horas / Días</template>
                      <template v-else>Días</template>
                    </th>
                    <th class="w-[8%] px-2.5 py-2.5 text-right">CLICKUP</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5 font-mono">
                  <tr
                    v-for="task in modalDisplayedTasks"
                    :key="task.uid"
                    class="hover:bg-white/[0.03] transition"
                  >
                    <!-- 1. Task ID -->
                    <td class="px-2.5 py-2.5 truncate">
                      <a
                        :href="task.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-bold text-[#00E5FF] hover:underline inline-flex items-center gap-1 truncate max-w-full"
                        :title="`#${task.taskId}`"
                      >
                        <span class="truncate">#{{ task.taskId }}</span>
                      </a>
                    </td>

                    <!-- 2. Tarea + Parent Name / Origen Bug -->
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
                        v-if="task.typeKey === 'bugs' || task.isCrossSupport || auditModal.kpiKey === 'kpi7'"
                        class="mt-1 flex items-center gap-1 flex-wrap text-[10px] font-mono"
                      >
                        <span class="rounded bg-white/[0.05] border border-white/10 px-1.5 py-0.2 text-slate-300 truncate max-w-full" :title="task.bugOriginSummary">
                          {{ task.bugOriginSummary }}
                        </span>
                        <span
                          v-if="task.isCrossSupport"
                          class="rounded border border-cyan-400/45 bg-cyan-500/15 px-1.5 py-0.2 font-bold text-cyan-300"
                        >
                          🤝 Apoyo cruzado
                        </span>
                      </div>
                    </td>

                    <!-- 3. Tipo Agile Estándar -->
                    <td class="px-2 py-2.5">
                      <span
                        class="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold truncate max-w-full"
                        :style="{
                          border: `1px solid ${resolvePillThemeColor(task.typeKey, task.typeBorderColor)}66`,
                          backgroundColor: `${resolvePillThemeColor(task.typeKey, task.typeBorderColor)}18`,
                          color: resolvePillThemeColor(task.typeKey, task.typeBorderColor)
                        }"
                        :title="task.typeLabel"
                      >
                        {{ task.typeLabel }}
                      </span>
                    </td>

                    <!-- 4. Responsable -->
                    <td class="px-2 py-2.5 min-w-0" :title="task.allAssigneesLabel">
                      <div class="inline-flex items-center gap-1 max-w-full">
                        <span
                          class="truncate"
                          :class="
                            task.assignees.isUnassigned
                              ? 'text-amber-300 font-bold'
                              : 'text-slate-200 font-sans font-medium'
                          "
                        >
                          {{ task.primaryAssignee }}
                        </span>
                        <span
                          v-if="task.extraAssigneesCount > 0"
                          class="rounded-full border border-[#00E5FF]/40 bg-[#00E5FF]/15 px-1 py-0.2 text-[9.5px] font-bold text-[#00E5FF] shrink-0"
                        >
                          +{{ task.extraAssigneesCount }}
                        </span>
                      </div>
                    </td>

                    <!-- 5. Estado + % Oficial -->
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

                    <!-- 6. Prioridad / Dificultad -->
                    <td class="px-2 py-2.5 text-center text-[10.5px] truncate">
                      <div
                        class="truncate"
                        :class="task.priority.isCritical ? 'text-[#FF4D6D] font-bold' : 'text-slate-300'"
                      >
                        {{ task.priority.label }}
                      </div>
                      <div class="text-[10px] text-slate-400 font-semibold truncate">
                        {{ task.complexity }}
                      </div>
                    </td>

                    <!-- 7. Días / Espera / Horas Activas (Solo App Web) -->
                    <td class="px-2 py-2.5 text-center text-[10.5px] min-w-0">
                      <template v-if="auditModal.kpiKey === 'kpi5'">
                        <div class="font-bold text-amber-300 truncate">
                          {{ task.waitDays !== null ? `${fmtNum(task.waitDays)}d` : '—' }}
                        </div>
                        <div
                          class="text-[9.5px] truncate"
                          :class="task.hasMrApprover ? 'text-slate-400' : 'text-amber-400 font-bold'"
                          :title="`MR: ${task.mrApprover.primary}`"
                        >
                          {{ task.hasMrApprover ? task.mrApprover.primary : 'Sin MR' }}
                        </div>
                      </template>
                      <template v-else-if="model.isTimeLoggedMode">
                        <div
                          :class="
                            task.timeLoggedMinutes > 0
                              ? 'font-extrabold text-[#00E5FF] drop-shadow-[0_0_6px_rgba(0,229,255,0.45)]'
                              : 'text-slate-500'
                          "
                        >
                          {{ task.timeLoggedFormatted }}
                        </div>
                        <div class="text-[9.5px] text-slate-400 truncate">
                          {{ task.buildDays !== null ? `${fmtNum(task.buildDays)}d const.` : task.startDateFormatted }}
                        </div>
                      </template>
                      <template v-else>
                        <div class="font-bold text-slate-200 truncate">
                          {{ task.buildDays !== null ? `${fmtNum(task.buildDays)}d` : 'En curso' }}
                        </div>
                        <div class="text-[9.5px] text-slate-500 truncate">
                          {{ task.startDateFormatted }}
                        </div>
                      </template>
                    </td>

                    <!-- 8. Columna CLICKUP 100% visible dentro del modal -->
                    <td class="px-2.5 py-2.5 text-right whitespace-nowrap">
                      <a
                        :href="task.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-1 rounded-lg border border-[#00E5FF]/40 bg-[#00E5FF]/10 px-2 py-1 text-[10.5px] font-sans font-bold text-[#00E5FF] hover:bg-[#00E5FF]/20 hover:text-white transition"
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
              class="rounded-xl border border-dashed border-white/10 bg-[#111827]/50 py-12 text-center text-xs font-mono text-slate-400 space-y-2"
            >
              <p>No hay tareas que coincidan con el filtro seleccionado.</p>
              <button
                v-if="hasActiveAuditFilter"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#00E5FF]/40 bg-[#00E5FF]/15 px-3 py-1.5 text-xs font-bold text-[#00E5FF] hover:bg-[#00E5FF]/25 transition"
                @click="resetAuditModalFilters"
              >
                Ver todas ({{ auditModal.baseTasks.length }})
              </button>
            </div>
          </div>

          <!-- Pie del Modal -->
          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#111827] px-4 sm:px-5 py-3 text-xs font-mono text-slate-400 shrink-0">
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
  background-color: #111827 !important;
  color: #ffffff !important;
}

.bento-neon-card:hover {
  border-color: color-mix(in srgb, var(--bento-primary, #00e5ff) 55%, transparent);
  box-shadow: 0 0 26px color-mix(in srgb, var(--bento-glow, #00e5ff) 18%, transparent);
}

/* Tooltip flotante oscuro con Glassmorphism y resplandor del tema activo */
:deep(.apexcharts-tooltip) {
  background: rgba(11, 15, 23, 0.92) !important;
  backdrop-filter: blur(14px) !important;
  -webkit-backdrop-filter: blur(14px) !important;
  border: 1px solid color-mix(in srgb, var(--bento-primary, #00e5ff) 55%, rgba(255, 255, 255, 0.15)) !important;
  border-radius: 12px !important;
  box-shadow:
    0 12px 32px rgba(0, 0, 0, 0.75),
    0 0 18px color-mix(in srgb, var(--bento-glow, #00e5ff) 25%, transparent) !important;
  color: #f8fafc !important;
}

:deep(.apexcharts-tooltip-title) {
  background: rgba(17, 24, 39, 0.9) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1) !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
  font-weight: 700 !important;
  color: #ffffff !important;
}

:deep(.apexcharts-area-series .apexcharts-series path.apexcharts-area-stroke),
:deep(.apexcharts-line-series .apexcharts-series path) {
  filter: url(#bento-neon-glow);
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
  background: var(--bento-primary, #00e5ff);
}
</style>
