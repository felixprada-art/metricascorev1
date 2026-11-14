<script setup>
/**
 * ============================================================================
 * Subcomponente: SprintChartsDropdownSection.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Sección colapsable "Detalles en Gráficos" convertida en un Dashboard
 *   Ejecutivo Bento Grid oscuro con `vue3-apexcharts`.
 *
 *   Estructura:
 *     - Cabecera minimalista con icono TrendingUp en pulso neón y acordeón
 *       CSS Grid (`grid-template-rows: 0fr -> 1fr`) sin saltos de layout.
 *     - Barra superior: indicador de origen de datos, pestañas de vista y
 *       selector de paletas neón persistido en `localStorage`
 *       (`epic_charts_theme_v1`).
 *     - Fila de 4 tarjetas KPI de impacto rápido.
 *     - Grilla de 3 bloques gráficos interactivos (Barras | Área | Torta):
 *         Bloque 1: Carga y Rendimiento por Desarrollador.
 *         Bloque 2: Complejidad vs. Calidad (Esfuerzo y Bugs).
 *         Bloque 3: Salud del Sprint y Progreso Global.
 *
 *   Reglas de negocio:
 *     - Tipos de tarea exclusivamente vía `classifyClickUpTaskType(row)`
 *       (`.isBug`, `.isEpic`, `.isUserStory`).
 *     - Estados vía `resolveClickUpStatusDescriptor(row)` (vocabulario canónico).
 *     - No modifica ingesta, jerarquía ni configuración de Firebase.
 * ============================================================================
 */

import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, defineComponent, defineAsyncComponent, h } from 'vue'
import {
  TrendingUp,
  ChevronDown,
  Check,
  CheckCircle2,
  GitFork,
  ShieldCheck,
  AlertTriangle,
  Users
} from 'lucide-vue-next'
import {
  normalizeComplexityLevel,
  extractIndividualActors
} from '../../../application/metrics/CoreAgileMetricsCalculatorPart1.js'
import {
  classifyClickUpTaskType,
  resolveClickUpStatusDescriptor,
  FLOW_STAGE_KEYS
} from '../../../domain/schema/clickupStatusVocabulary.js'
import { compareDevelopersByWorkload } from '../../../domain/schema/developerOrdering.js'
import { enrichRowsWithHierarchy } from '../../../domain/schema/taskHierarchy.js'
import { normalizePersonName } from '../../../domain/entities/User.js'
import {
  distributeRowsToDevelopers,
  resolveEffectiveDeliverables
} from '../../../application/metrics/developerWorkload.js'
import { useUsersStore } from '../../stores/usersStore.js'

// Registro local diferido de ApexCharts (`<apexchart>`): el chunk solo se descarga
// cuando el usuario abre la sección por primera vez.
const apexchart = defineAsyncComponent(() => import('vue3-apexcharts'))

const props = defineProps({
  rows: {
    type: Array,
    default: () => []
  },
  hasRealData: {
    type: Boolean,
    default: false
  },
  isDemoActive: {
    type: Boolean,
    default: true
  },
  squadLabel: {
    type: String,
    default: 'Squad'
  },
  sprintName: {
    type: String,
    default: ''
  },
  sprintId: {
    type: String,
    default: ''
  },
  isOpen: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['update:isOpen'])

const usersStore = useUsersStore()

// ============================================================================
// 1. ACORDEÓN (CSS GRID) — APERTURA PROGRESIVA SIN SALTOS
// ============================================================================
const ACCORDION_DURATION_MS = 500
const isFullyOpen = ref(props.isOpen)
let accordionTimer = null

function toggleOpen() {
  emit('update:isOpen', !props.isOpen)
}

watch(
  () => props.isOpen,
  (open) => {
    clearTimeout(accordionTimer)
    if (open) {
      // Tras finalizar la animación se libera el overflow para que menús y
      // tooltips flotantes nunca queden recortados.
      accordionTimer = setTimeout(() => {
        isFullyOpen.value = true
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('resize'))
      }, ACCORDION_DURATION_MS + 20)
    } else {
      isFullyOpen.value = false
      closeFloatingMenus()
    }
  }
)

// ============================================================================
// 2. SELECTOR DE PALETAS NEÓN (THEME SWITCHER) + PROXY `NEON`
// ============================================================================
const THEME_STORAGE_KEY = 'epic_charts_theme_v1'
const DEFAULT_THEME_KEY = 'cyber'
const HEX_COLOR_RE = /^#[0-9A-F]{6}$/i

/**
 * REGLA SEMÁNTICA PERMANENTE (independiente de la paleta activa):
 * Bugs y alertas SIEMPRE en Rojo Neón; complejidad en semáforo intuitivo.
 */
const ALERT_RED = '#FF2E54'
const COMPLEXITY_COLORS = Object.freeze({
  Alta: '#FF2E54',
  Media: '#00E5FF',
  Baja: '#10B981',
  NA: '#64748B'
})
const CHART_TEXT_DARK = '#0B0D12'
const CHART_TEXT_LIGHT = '#FFFFFF'

const CHART_THEMES = Object.freeze({
  cyber: Object.freeze({
    key: 'cyber',
    name: 'Cyber Neón',
    swatches: ['#00E5FF', '#E935C1', '#10B981'],
    colors: {
      primary: '#00E5FF',
      secondary: '#E935C1',
      success: '#10B981',
      warning: '#F59E0B',
      danger: '#FF2E54',
      neutral: '#64748B',
      glow: '#00E5FF'
    }
  }),
  matrix: Object.freeze({
    key: 'matrix',
    name: 'Matrix Limón',
    swatches: ['#06B6D4', '#10B981', '#D2F800'],
    colors: {
      primary: '#06B6D4',
      secondary: '#D2F800',
      success: '#10B981',
      warning: '#D2F800',
      danger: '#FF2E54',
      neutral: '#64748B',
      glow: '#D2F800'
    }
  }),
  sunset: Object.freeze({
    key: 'sunset',
    name: 'Sunset Fuego',
    swatches: ['#38BDF8', '#F43F5E', '#34D399'],
    colors: {
      primary: '#38BDF8',
      secondary: '#F43F5E',
      success: '#34D399',
      warning: '#FBBF24',
      danger: '#FF2E54',
      neutral: '#64748B',
      glow: '#F43F5E'
    }
  }),
  ice: Object.freeze({
    key: 'ice',
    name: 'Ice Oceanic',
    swatches: ['#0090FF', '#38BDF8', '#2DD4BF'],
    colors: {
      primary: '#0090FF',
      secondary: '#38BDF8',
      success: '#2DD4BF',
      warning: '#38BDF8',
      danger: '#FF2E54',
      neutral: '#64748B',
      glow: '#0090FF'
    }
  })
})

const THEME_LIST = Object.values(CHART_THEMES)

const FALLBACK_COLORS = Object.freeze({
  primary: '#00E5FF',
  secondary: '#E935C1',
  success: '#10B981',
  warning: '#F59E0B',
  danger: '#FF2E54',
  neutral: '#64748B',
  glow: '#00E5FF'
})

function readStoredTheme() {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return stored && CHART_THEMES[stored] ? stored : DEFAULT_THEME_KEY
  } catch {
    return DEFAULT_THEME_KEY
  }
}

const activeThemeKey = ref(readStoredTheme())
const activeTheme = computed(() => CHART_THEMES[activeThemeKey.value] || CHART_THEMES[DEFAULT_THEME_KEY])
const isThemeMenuOpen = ref(false)

function selectTheme(themeKey) {
  if (!CHART_THEMES[themeKey]) return
  activeThemeKey.value = themeKey
  isThemeMenuOpen.value = false
  try {
    localStorage.setItem(THEME_STORAGE_KEY, themeKey)
  } catch {}
}

/**
 * Proxy reactivo de colores: siempre devuelve un HEX válido para ApexCharts
 * (nunca `undefined`). Al leer `activeThemeKey.value` dentro del getter, todo
 * `computed` que consuma `NEON.*` se recalcula automáticamente al cambiar de tema.
 */
const NEON = new Proxy(
  {},
  {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined
      // El rojo de alerta es inmutable: ninguna paleta puede sobrescribirlo.
      if (prop === 'danger') return ALERT_RED
      const theme = CHART_THEMES[activeThemeKey.value] || CHART_THEMES[DEFAULT_THEME_KEY]
      const value = theme.colors[prop]
      if (typeof value === 'string' && HEX_COLOR_RE.test(value)) return value
      return FALLBACK_COLORS[prop] || FALLBACK_COLORS.primary
    }
  }
)

function hexAlpha(hex, alpha) {
  const safe = HEX_COLOR_RE.test(String(hex)) ? hex : FALLBACK_COLORS.primary
  const r = parseInt(safe.slice(1, 3), 16)
  const g = parseInt(safe.slice(3, 5), 16)
  const b = parseInt(safe.slice(5, 7), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

// ============================================================================
// 3. PESTAÑAS DE VISTA Y TIPOS DE GRÁFICO POR BLOQUE
// ============================================================================
const VIEW_TABS = Object.freeze([
  { key: 'all', label: 'Panel Completo' },
  { key: 'team', label: 'Equipo' },
  { key: 'complexity', label: 'Complejidad' },
  { key: 'health', label: 'Panorama' }
])

const activeView = ref('all')
const isFullPanel = computed(() => activeView.value === 'all')
const showBlock = (blockKey) => activeView.value === 'all' || activeView.value === blockKey

// Alturas dinámicas: simétricas en Panel Completo, expandidas en vistas individuales
const teamChartHeight = computed(() => (isFullPanel.value ? 330 : 440))
const complexityChartHeight = computed(() => (isFullPanel.value ? 320 : 420))
const healthChartHeight = computed(() => (isFullPanel.value ? 320 : 420))

const chartTypes = reactive({
  team: 'bar',
  complexity: 'area',
  health: 'donut'
})

const CHART_TYPE_OPTIONS = Object.freeze([
  { type: 'bar', label: 'Barras' },
  { type: 'area', label: 'Área' },
  { type: 'donut', label: 'Torta' }
])

function renderChartTypeIcon(type) {
  const base = {
    viewBox: '0 0 16 16',
    class: 'h-3.5 w-3.5 shrink-0',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.6',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  }
  if (type === 'bar') {
    return h('svg', base, [
      h('path', { d: 'M3 13V8' }),
      h('path', { d: 'M8 13V3' }),
      h('path', { d: 'M13 13V6' })
    ])
  }
  if (type === 'area') {
    return h('svg', base, [
      h('path', { d: 'M2 13L5.5 7.5L9 10L14 4V13H2Z', fill: 'currentColor', 'fill-opacity': '0.25' })
    ])
  }
  return h('svg', base, [
    h('circle', { cx: '8', cy: '8', r: '5.5' }),
    h('path', { d: 'M8 2.5V8L12.2 11.4' })
  ])
}

/**
 * Selector compacto de tipo de gráfico (Barras | Área | Torta) sin emojis.
 */
const ChartTypeSwitch = defineComponent({
  name: 'ChartTypeSwitch',
  props: {
    modelValue: { type: String, default: 'bar' }
  },
  emits: ['update:modelValue'],
  setup(switchProps, { emit: switchEmit }) {
    return () =>
      h(
        'div',
        {
          class: 'inline-flex items-center rounded-lg border border-white/10 bg-black/30 p-0.5',
          role: 'group',
          'aria-label': 'Tipo de gráfico'
        },
        CHART_TYPE_OPTIONS.map((opt) => {
          const isActive = switchProps.modelValue === opt.type
          return h(
            'button',
            {
              key: opt.type,
              type: 'button',
              title: opt.label,
              'aria-pressed': isActive ? 'true' : 'false',
              class: [
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-all duration-200',
                isActive
                  ? 'bg-white/10 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.14)]'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
              ],
              onClick: () => switchEmit('update:modelValue', opt.type)
            },
            [renderChartTypeIcon(opt.type), h('span', { class: 'hidden sm:inline' }, opt.label)]
          )
        })
      )
  }
})

// ============================================================================
// 4. DATASET: FILAS REALES O DEMOSTRATIVAS + ANOTACIÓN EN UNA SOLA PASADA
// ============================================================================
function demoRow(idx, type, status, complexity, assignee) {
  return {
    'Task ID': `demo-${idx}`,
    'Task Name': `Entregable demostrativo ${idx}`,
    'Task Type': type,
    Status: status,
    'Complejidad (drop down)': complexity,
    Assignee: assignee
  }
}

const DEMO_ROWS = Object.freeze([
  demoRow(1, 'Historia de usuario', 'aprobado', 'Alta', 'Daniel Berbesi'),
  demoRow(2, 'Historia de usuario', 'aprobado', 'Media', 'Daniel Berbesi'),
  demoRow(3, 'Historia de usuario', 'en qa', 'Media', 'Heyzel Moncada'),
  demoRow(4, 'Historia de usuario', 'pr aprobado', 'Alta', 'Heyzel Moncada'),
  demoRow(5, 'Historia de usuario', 'en progreso', 'Baja', 'Mariannys Calzadilla'),
  demoRow(6, 'Historia de usuario', 'por hacer', '', 'Luis Alejandro García'),
  demoRow(7, 'Historia de usuario', 'pausado', 'Media', 'Luis Alejandro García'),
  demoRow(8, 'Historia de usuario', 'aprobado', 'Baja', 'Mariannys Calzadilla'),
  demoRow(9, 'Historia de usuario', 'en revision', 'Alta', 'Daniel Berbesi'),
  demoRow(10, 'Historia de usuario', 'listo para qa', 'Media', ''),
  demoRow(11, 'Error', 'aprobado', 'Baja', 'Heyzel Moncada'),
  demoRow(12, 'Error', 'en progreso', 'Alta', 'Daniel Berbesi'),
  demoRow(13, 'Error', 'por hacer', '', 'Mariannys Calzadilla'),
  demoRow(14, 'Task', 'aprobado', 'Baja', 'Luis Alejandro García')
])

const sourceRows = computed(() => {
  if (Array.isArray(props.rows) && props.rows.length > 0) {
    // Mismo enriquecimiento jerárquico que "Carga de Trabajo por Integrante": alcance oficial del
    // sprint y épicas contenedoras resueltos igual en ambos componentes.
    return enrichRowsWithHierarchy(props.rows, { targetSprintName: props.sprintName })
  }
  return props.isDemoActive ? DEMO_ROWS : []
})

const FLOW_QA_PR_STAGES = new Set([
  FLOW_STAGE_KEYS.CODE_REVIEW,
  FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,
  FLOW_STAGE_KEYS.READY_FOR_QA,
  FLOW_STAGE_KEYS.IN_QA
])

// Cuello de botella ejecutivo: En Revisión, PR Aprobado o Listo para QA
const BOTTLENECK_STAGES = new Set([
  FLOW_STAGE_KEYS.CODE_REVIEW,
  FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,
  FLOW_STAGE_KEYS.READY_FOR_QA
])

function resolveStatusBucket(descriptor) {
  if (descriptor.isDeliveredToProduction) return 'approved'
  if (FLOW_QA_PR_STAGES.has(descriptor.key)) return 'flow'
  if (descriptor.isInDevelopment || descriptor.isRejected) return 'progress'
  if (descriptor.isPaused || descriptor.isBlocked) return 'paused'
  return 'todo'
}

function resolveComplexityKey(row) {
  const raw = row['Complejidad (drop down)'] ?? row['Complejidad'] ?? row.complexity ?? row['complejidad']
  const level = normalizeComplexityLevel(raw)
  if (level === 'Crítica' || level === 'Alta') return 'Alta'
  if (level === 'Media' || level === 'Baja') return level
  return 'NA'
}

const annotatedRows = computed(() =>
  sourceRows.value
    .filter((row) => row && typeof row === 'object')
    .map((row) => {
      const typeMeta = classifyClickUpTaskType(row)
      const descriptor = resolveClickUpStatusDescriptor(row)
      const hasDescendants = Number.isFinite(row.descendantCount) && row.descendantCount > 0
      return {
        row,
        isBug: !!typeMeta.isBug,
        isEpic: !!typeMeta.isEpic,
        isUserStory: !!typeMeta.isUserStory,
        isContainerEpic: !!typeMeta.isEpic && hasDescendants,
        // Tareas fuera del alcance del sprint (incongruencias) no entran en las métricas oficiales
        isOfficial: row.isOfficialSprintTask !== false,
        // "Terminado" = fases de salida de desarrollo (mismo criterio que las tarjetas de desarrollador)
        hasExitedDev: !!descriptor.hasExitedDevelopment,
        stageKey: descriptor.key,
        bucket: resolveStatusBucket(descriptor),
        complexity: resolveComplexityKey(row),
        assignees: extractIndividualActors(row['Assignee'] ?? row.assignee ?? row['Personas asignadas'])
      }
    })
)

const hasAnyData = computed(() => annotatedRows.value.length > 0)

// Universo oficial del sprint (misma convención que los KPI: incongruencias van aparte)
const officialRows = computed(() => annotatedRows.value.filter((a) => a.isOfficial))

// Entregables medibles: todo excepto Épicas contenedoras (con subtareas en el CSV)
const deliverables = computed(() => officialRows.value.filter((a) => !a.isContainerEpic))
const containerEpics = computed(() => officialRows.value.filter((a) => a.isContainerEpic))
const bugRows = computed(() => officialRows.value.filter((a) => a.isBug))
const userStoryRows = computed(() => officialRows.value.filter((a) => a.isUserStory))

const pct = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0)

// ============================================================================
// 5. TARJETAS KPI DE IMPACTO RÁPIDO
// ============================================================================
const COMPLEXITY_WEIGHT = Object.freeze({ Alta: 3, Media: 2, Baja: 1, NA: 1 })

const progressSummary = computed(() => {
  let weightTotal = 0
  let weightDone = 0
  deliverables.value.forEach((a) => {
    const w = COMPLEXITY_WEIGHT[a.complexity] || 1
    weightTotal += w
    if (a.bucket === 'approved') weightDone += w
  })
  const huTotal = userStoryRows.value.length
  const huDone = userStoryRows.value.filter((a) => a.bucket === 'approved').length
  const epicsTotal = containerEpics.value.length
  const epicsDone = containerEpics.value.filter((a) => a.bucket === 'approved').length
  return {
    weightedPct: pct(weightDone, weightTotal),
    huTotal,
    huDone,
    epicsTotal,
    epicsDone
  }
})

const bottleneckSummary = computed(() => {
  const counts = { review: 0, pr: 0, readyQa: 0 }
  deliverables.value.forEach((a) => {
    if (!BOTTLENECK_STAGES.has(a.stageKey)) return
    if (a.stageKey === FLOW_STAGE_KEYS.CODE_REVIEW) counts.review++
    else if (a.stageKey === FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA) counts.pr++
    else counts.readyQa++
  })
  const total = counts.review + counts.pr + counts.readyQa
  return { ...counts, total, pct: pct(total, deliverables.value.length) }
})

const qualitySummary = computed(() => {
  const total = bugRows.value.length
  const resolved = bugRows.value.filter((a) => a.bucket === 'approved').length
  const open = total - resolved
  const huTotal = userStoryRows.value.length
  const ratio = huTotal > 0 ? (total / huTotal).toFixed(1).replace('.', ',') : '—'
  return { total, resolved, open, ratio, resolvedPct: total > 0 ? pct(resolved, total) : 100 }
})

const riskSummary = computed(() => {
  const pausedBlocked = deliverables.value.filter((a) => a.bucket === 'paused').length
  const unassigned = deliverables.value.filter((a) => a.assignees.includes('Sin asignar')).length
  const total = pausedBlocked + unassigned
  return { pausedBlocked, unassigned, total, pct: pct(total, deliverables.value.length) }
})

const kpiCards = computed(() => {
  const progress = progressSummary.value
  const bottleneck = bottleneckSummary.value
  const quality = qualitySummary.value
  const risk = riskSummary.value

  return [
    {
      key: 'progress',
      label: 'Avance Real de Cierre',
      icon: CheckCircle2,
      value: `${progress.weightedPct}`,
      unit: '%',
      bar: progress.weightedPct,
      color: NEON.success,
      caption: `HUs terminadas: ${progress.huDone} de ${progress.huTotal}`,
      hint:
        progress.epicsTotal > 0
          ? `Épicas contenedoras cerradas: ${progress.epicsDone} de ${progress.epicsTotal}`
          : 'Sin épicas contenedoras en este corte'
    },
    {
      key: 'bottleneck',
      label: 'Cuello de Botella (En QA / PR)',
      icon: GitFork,
      value: `${bottleneck.total}`,
      unit: `entregables · ${bottleneck.pct}%`,
      bar: bottleneck.pct,
      color: bottleneck.pct >= 35 ? NEON.warning : NEON.primary,
      caption: `Revisión ${bottleneck.review} · PR aprobado ${bottleneck.pr} · Listo QA ${bottleneck.readyQa}`,
      hint: 'Trabajo terminado por DEV que espera validación'
    },
    {
      key: 'quality',
      label: 'Salud de Calidad (Bugs)',
      icon: ShieldCheck,
      value: `${quality.total}`,
      unit: 'bugs',
      // Barra = proporción de bugs aún abiertos (rojo permanente: regla semántica de alerta)
      bar: quality.total > 0 ? pct(quality.open, quality.total) : 0,
      color: ALERT_RED,
      alert: true,
      caption: `Abiertos ${quality.open} · Resueltos ${quality.resolved}`,
      hint: `Ratio de incidencias: ${quality.ratio} bugs por HU`
    },
    {
      key: 'risk',
      label: 'Alerta de Gestión (Riesgo)',
      icon: AlertTriangle,
      value: `${risk.total}`,
      unit: 'alertas',
      bar: risk.pct,
      color: ALERT_RED,
      alert: true,
      caption: `Pausados / bloqueados ${risk.pausedBlocked} · Sin asignar ${risk.unassigned}`,
      hint: risk.total > 0 ? 'Requiere decisión del líder antes del cierre' : 'Sin alertas de gestión activas'
    }
  ]
})

// ============================================================================
// 6. DATOS DE LOS 3 BLOQUES GRÁFICOS
// ============================================================================

/** Elige texto oscuro o claro según la luminosidad del color de fondo. */
function contrastText(hex) {
  const safe = HEX_COLOR_RE.test(String(hex)) ? hex : '#000000'
  const r = parseInt(safe.slice(1, 3), 16) / 255
  const g = parseInt(safe.slice(3, 5), 16) / 255
  const b = parseInt(safe.slice(5, 7), 16) / 255
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? CHART_TEXT_DARK : CHART_TEXT_LIGHT
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

// --- Bloque 1: Carga y Rendimiento por Desarrollador -----------------------
// El reparto de filas por integrante usa EXACTAMENTE la misma lógica que "Carga de Trabajo por
// Integrante" (application/metrics/developerWorkload.js), por lo que ambos componentes ordenan
// con el mismo conteo de entregables asignados.
const annotationByRow = computed(() => new Map(annotatedRows.value.map((a) => [a.row, a])))

const developerLoad = computed(() => {
  const registeredUsers = Array.isArray(usersStore.users) ? usersStore.users : []
  const registeredUserMap = new Map()
  for (const u of registeredUsers) {
    if (u?.name) registeredUserMap.set(normalizePersonName(u.name), u)
  }

  const sprintKey = props.sprintName || props.sprintId || ''
  const buckets = new Map()
  const getOrCreateBucket = (name, userEntity = null) => {
    if (!buckets.has(name)) buckets.set(name, { name, userEntity, deliverableRows: [], epicRows: [] })
    return buckets.get(name)
  }

  distributeRowsToDevelopers(sourceRows.value, {
    registeredUserMap,
    isDeveloperExcluded: (name) => usersStore.isDeveloperExcludedFromSprint(name, sprintKey, props.sprintId),
    getOrCreateBucket
  })

  const lookup = annotationByRow.value
  const entries = []
  for (const bucket of buckets.values()) {
    const entry = { name: bucket.name, approved: 0, flow: 0, pending: 0, bugs: 0, total: 0, exited: 0 }
    for (const row of resolveEffectiveDeliverables(bucket)) {
      const a = lookup.get(row)
      if (!a) continue
      if (a.isBug) entry.bugs++
      else if (a.bucket === 'approved') entry.approved++
      else if (a.bucket === 'flow') entry.flow++
      else entry.pending++
      if (a.hasExitedDev) entry.exited++
      entry.total++
    }
    if (entry.total > 0) entries.push({ ...entry, completionPct: pct(entry.exited, entry.total) })
  }

  // Regla maestra: MAYOR a MENOR carga; desempate por % terminado y alfabético; "Sin asignar" siempre al final
  return entries.sort(compareDevelopersByWorkload)
})

const teamDataset = computed(() => {
  const devs = developerLoad.value
  const palette = [NEON.primary, NEON.success, NEON.secondary, NEON.warning, NEON.glow, '#38BDF8', '#2DD4BF', '#FBBF24']
  const grandTotal = devs.reduce((acc, d) => acc + d.total, 0)
  const approvedTotal = devs.reduce((acc, d) => acc + d.approved, 0)
  const bugsTotal = devs.reduce((acc, d) => acc + d.bugs, 0)
  const taskMeta = { unit: 'tareas', denominator: grandTotal, denominatorLabel: 'del sprint', labelMode: 'count' }
  return {
    categories: devs.map((d) => d.name),
    series: [
      { name: 'Terminadas / Aprobadas', data: devs.map((d) => d.approved) },
      { name: 'En Flujo QA / PR', data: devs.map((d) => d.flow) },
      { name: 'En Progreso / Por Hacer', data: devs.map((d) => d.pending) },
      { name: 'Bugs', data: devs.map((d) => d.bugs) }
    ],
    // Los bugs siempre en rojo de alerta, sin importar la paleta activa
    seriesColors: [NEON.success, NEON.primary, NEON.warning, ALERT_RED],
    categoryColors: devs.map((d, idx) => (d.name === 'Sin asignar' ? NEON.neutral : palette[idx % palette.length])),
    seriesMeta: [
      taskMeta,
      taskMeta,
      taskMeta,
      { unit: 'bugs', denominator: bugsTotal, denominatorLabel: 'del total de bugs', labelMode: 'count' }
    ],
    donutUnit: 'tareas',
    donutDenominatorLabel: 'del sprint',
    centerCaption: `Total · ${pct(approvedTotal, grandTotal)}% terminadas`
  }
})

// --- Bloque 2: Complejidad vs. Calidad -------------------------------------
// Orden descendente de complejidad (mayor -> menor); "No actualizado por DEV" al final
const COMPLEXITY_LEVELS = Object.freeze([
  { key: 'Alta', label: 'Alta', glossary: 'Alta', desc: 'Flujos críticos e integraciones complejas' },
  { key: 'Media', label: 'Media', glossary: 'Media', desc: 'Funcionalidades de negocio estándar' },
  { key: 'Baja', label: 'Baja', glossary: 'Baja', desc: 'Ajustes rápidos, UI o cambios menores' },
  { key: 'NA', label: 'No actualizado por DEV', glossary: 'No act. DEV', desc: 'Sin estimación cargada en ClickUp' }
])

// Semáforo intuitivo e inmutable (independiente de la paleta activa)
function complexityColor(levelKey) {
  return COMPLEXITY_COLORS[levelKey] || COMPLEXITY_COLORS.NA
}

const complexityBreakdown = computed(() => {
  const base = Object.fromEntries(
    COMPLEXITY_LEVELS.map((lvl) => [lvl.key, { deliverables: 0, bugs: 0, devs: new Map() }])
  )
  deliverables.value.forEach((a) => {
    const slot = base[a.complexity] || base.NA
    if (a.isBug) slot.bugs++
    else slot.deliverables++
    a.assignees.forEach((dev) => slot.devs.set(dev, (slot.devs.get(dev) || 0) + 1))
  })
  return COMPLEXITY_LEVELS.map((lvl) => {
    const slot = base[lvl.key]
    return {
      ...lvl,
      color: complexityColor(lvl.key),
      deliverables: slot.deliverables,
      bugs: slot.bugs,
      total: slot.deliverables + slot.bugs,
      devs: Array.from(slot.devs.entries())
        .map(([name, count]) => ({ name, total: count, count }))
        .sort(compareDevelopersByWorkload)
    }
  })
})

const complexityDataset = computed(() => {
  const levels = complexityBreakdown.value
  const deliverablesTotal = levels.reduce((acc, l) => acc + l.deliverables, 0)
  const bugsTotal = levels.reduce((acc, l) => acc + l.bugs, 0)
  const grandTotal = deliverablesTotal + bugsTotal
  const dominant = levels.reduce((best, l) => (l.total > best.total ? l : best), levels[0])
  return {
    categories: levels.map((l) => l.label),
    series: [
      { name: 'Entregables', data: levels.map((l) => l.deliverables) },
      { name: 'Bugs reportados', data: levels.map((l) => l.bugs) }
    ],
    seriesColors: [NEON.primary, ALERT_RED],
    categoryColors: levels.map((l) => l.color),
    seriesMeta: [
      {
        unit: 'entregables',
        denominator: deliverablesTotal,
        denominatorLabel: 'del total de entregables',
        labelMode: 'countPct'
      },
      { unit: 'bugs', denominator: bugsTotal, denominatorLabel: 'del total de bugs', labelMode: 'countUnit' }
    ],
    donutUnit: 'registros',
    donutDenominatorLabel: 'del sprint',
    centerCaption:
      grandTotal > 0 ? `Registros · ${dominant.glossary} ${pct(dominant.total, grandTotal)}%` : 'Registros'
  }
})

const isDevPopoverOpen = ref(false)

// --- Bloque 3: Salud del Sprint y Progreso Global --------------------------
const healthBreakdown = computed(() => {
  const counts = { approved: 0, flow: 0, progress: 0, pausedTodo: 0 }
  deliverables.value.forEach((a) => {
    if (a.bucket === 'approved') counts.approved++
    else if (a.bucket === 'flow') counts.flow++
    else if (a.bucket === 'progress') counts.progress++
    else counts.pausedTodo++
  })
  const total = deliverables.value.length
  return {
    total,
    items: [
      { key: 'approved', label: 'Aprobado', count: counts.approved, pct: pct(counts.approved, total), color: NEON.success },
      { key: 'flow', label: 'En QA / PR', count: counts.flow, pct: pct(counts.flow, total), color: NEON.primary },
      { key: 'progress', label: 'En Progreso', count: counts.progress, pct: pct(counts.progress, total), color: NEON.warning },
      { key: 'pausedTodo', label: 'Pausado / Por Hacer', count: counts.pausedTodo, pct: pct(counts.pausedTodo, total), color: NEON.neutral }
    ]
  }
})

const storiesVsBugs = computed(() => {
  const hu = userStoryRows.value.length
  const bugs = bugRows.value.length
  const total = hu + bugs
  const huPct = pct(hu, total)
  return { hu, bugs, total, huPct, bugsPct: total > 0 ? 100 - huPct : 0 }
})

const healthDataset = computed(() => {
  const { items, total } = healthBreakdown.value
  const approved = items.find((i) => i.key === 'approved')
  return {
    categories: items.map((i) => i.label),
    series: [{ name: 'Entregables', data: items.map((i) => i.count) }],
    seriesColors: [NEON.primary],
    categoryColors: items.map((i) => i.color),
    distributed: true,
    seriesMeta: [{ unit: 'entregables', denominator: total, denominatorLabel: 'del sprint', labelMode: 'countPct' }],
    donutUnit: 'entregables',
    donutDenominatorLabel: 'del sprint',
    centerCaption: `Entregables · ${approved ? approved.pct : 0}% aprobado`
  }
})

// ============================================================================
// 7. CONSTRUCTOR DE OPCIONES APEXCHARTS (ADAPTACIÓN SERIES SEGÚN TIPO)
// ============================================================================
const AXIS_GRID_PADDING = Object.freeze({ left: 35, right: 75, bottom: 12, top: 8 })

function baseChartOptions(type) {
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
      animations: {
        enabled: true,
        speed: 650,
        animateGradually: { enabled: true, delay: 90 },
        dynamicAnimation: { enabled: true, speed: 350 }
      }
    },
    theme: { mode: 'dark' },
    states: {
      hover: { filter: { type: 'lighten', value: 0.08 } },
      active: { filter: { type: 'none' } }
    }
  }
}

/**
 * Construye `{ series, options }` adaptado al tipo de gráfico:
 *   - `bar` / `area`: series `[{ name, data }]` + `xaxis.categories`.
 *   - `donut`: series plana `[n1, n2, ...]` + `labels`.
 *
 * Todas las variantes muestran cantidad y porcentaje a simple vista
 * (dataLabels activos) y tooltips ejecutivos "N unidades (X% del total").
 */
function buildChartConfig(type, dataset, { stacked = false, totalLabel = 'Total' } = {}) {
  const categories = dataset.categories
  const safeSeries = dataset.series.map((s) => ({
    name: s.name,
    data: categories.map((_, i) => Number(s.data[i]) || 0)
  }))

  const metaFor = (seriesIndex) => {
    const meta = dataset.seriesMeta?.[seriesIndex] || {}
    const seriesTotal = (safeSeries[seriesIndex]?.data || []).reduce((acc, v) => acc + v, 0)
    return {
      unit: meta.unit || 'tareas',
      denominator: meta.denominator > 0 ? meta.denominator : seriesTotal,
      denominatorLabel: meta.denominatorLabel || 'del total',
      labelMode: meta.labelMode || 'count'
    }
  }

  // ---------------------------------------------------------------- DONUT
  if (type === 'donut') {
    const flat = categories.map((_, i) => safeSeries.reduce((acc, s) => acc + s.data[i], 0))
    const flatTotal = flat.reduce((acc, v) => acc + v, 0)
    const unit = dataset.donutUnit || 'tareas'
    const denominatorLabel = dataset.donutDenominatorLabel || 'del sprint'
    const base = baseChartOptions('donut')
    return {
      hasData: flatTotal > 0,
      series: flat,
      options: {
        ...base,
        chart: {
          ...base.chart,
          dropShadow: { enabled: true, top: 0, left: 0, blur: 12, color: NEON.glow, opacity: 0.45 }
        },
        labels: categories,
        colors: dataset.categoryColors,
        stroke: { show: false, width: 0 },
        dataLabels: {
          enabled: true,
          style: {
            fontSize: '11px',
            fontWeight: 700,
            colors: dataset.categoryColors.map(contrastText)
          },
          dropShadow: { enabled: false },
          formatter: (val, opts) => {
            const share = Number(val) || 0
            if (share < 5) return ''
            return `${Math.round(share)}% (${flat[opts?.seriesIndex] ?? 0})`
          }
        },
        legend: {
          show: true,
          position: 'bottom',
          fontSize: '12px',
          fontWeight: 600,
          labels: { colors: '#CBD5E1' },
          markers: { size: 6, offsetX: -2 },
          itemMargin: { horizontal: 8, vertical: 4 },
          formatter: (name, opts) => {
            const n = flat[opts?.seriesIndex] ?? 0
            return `${escapeHtml(name)}: ${n} (${pct(n, flatTotal)}%)`
          }
        },
        plotOptions: {
          pie: {
            expandOnClick: true,
            donut: {
              size: '64%',
              labels: {
                show: true,
                name: { show: true, color: '#94A3B8', fontSize: '11px', fontWeight: 600, offsetY: 24 },
                value: {
                  show: true,
                  color: '#FFFFFF',
                  fontSize: '32px',
                  fontWeight: 800,
                  offsetY: -8,
                  formatter: (val) => `${Math.round(Number(val) || 0)}`
                },
                total: {
                  show: true,
                  showAlways: true,
                  label: dataset.centerCaption || totalLabel,
                  color: '#94A3B8',
                  fontSize: '11px',
                  fontWeight: 600,
                  formatter: () => `${flatTotal}`
                }
              }
            }
          }
        },
        tooltip: {
          theme: 'dark',
          fillSeriesColor: false,
          y: {
            formatter: (val) => {
              const n = Number(val) || 0
              return `${n} ${unit} (${pct(n, flatTotal)}% ${denominatorLabel})`
            }
          }
        }
      }
    }
  }

  // ------------------------------------------------------------ BAR / AREA
  const isArea = type === 'area'
  const isDistributedBar = type === 'bar' && dataset.distributed === true
  const isStackedBar = type === 'bar' && stacked && !isDistributedBar
  const base = baseChartOptions(type)

  const columnSums = categories.map((_, i) => safeSeries.reduce((acc, s) => acc + s.data[i], 0))
  const maxValue = isStackedBar
    ? Math.max(0, ...columnSums)
    : Math.max(0, ...safeSeries.map((s) => Math.max(0, ...s.data)))
  // Margen superior para que etiquetas y totales nunca choquen con el borde
  const yMax = maxValue > 0 ? maxValue + Math.max(1, Math.ceil(maxValue * 0.18)) : 5

  const labelStyleColors = isStackedBar
    ? dataset.seriesColors.map(contrastText)
    : isArea
      ? dataset.seriesColors
      : isDistributedBar
        ? ['#E2E8F0']
        : dataset.seriesColors

  return {
    hasData: safeSeries.some((s) => s.data.some((v) => v > 0)),
    series: safeSeries,
    options: {
      ...base,
      chart: {
        ...base.chart,
        stacked: isStackedBar,
        dropShadow: isArea
          ? { enabled: true, top: 2, left: 0, blur: 8, color: dataset.seriesColors, opacity: 0.35 }
          : { enabled: false }
      },
      colors: isDistributedBar ? dataset.categoryColors : dataset.seriesColors,
      grid: {
        borderColor: 'rgba(255,255,255,0.06)',
        strokeDashArray: 4,
        padding: { ...AXIS_GRID_PADDING },
        xaxis: { lines: { show: false } },
        yaxis: { lines: { show: true } }
      },
      dataLabels: {
        enabled: true,
        offsetY: isArea ? -10 : isStackedBar ? 0 : -20,
        style: { fontSize: '11px', fontWeight: 700, colors: labelStyleColors },
        background: { enabled: false },
        dropShadow: isStackedBar
          ? { enabled: false }
          : { enabled: true, top: 1, left: 0, blur: 3, color: '#000000', opacity: 0.85 },
        formatter: (val, opts) => {
          const n = Number(val) || 0
          if (n <= 0) return ''
          if (isStackedBar) return `${n}`
          const meta = metaFor(opts?.seriesIndex ?? 0)
          if (meta.labelMode === 'countPct') return `${n} (${pct(n, meta.denominator)}%)`
          if (meta.labelMode === 'countUnit') return `${n} ${meta.unit}`
          return `${n}`
        }
      },
      stroke: isArea
        ? { curve: 'smooth', width: 3 }
        : { show: true, width: 2, colors: ['transparent'] },
      fill: isArea
        ? {
            type: 'gradient',
            gradient: { shadeIntensity: 1, opacityFrom: 0.45, opacityTo: 0.04, stops: [0, 90, 100] }
          }
        : { opacity: 1 },
      markers: isArea
        ? { size: 5, strokeWidth: 2, strokeColors: '#0B0D12', hover: { size: 7 } }
        : { size: 0 },
      plotOptions: {
        bar: {
          borderRadius: 6,
          borderRadiusApplication: 'end',
          borderRadiusWhenStacked: 'last',
          columnWidth: categories.length > 6 ? '62%' : '48%',
          distributed: isDistributedBar,
          dataLabels: {
            position: isStackedBar ? 'center' : 'top',
            hideOverflowingLabels: false,
            total: isStackedBar
              ? {
                  enabled: true,
                  offsetY: -6,
                  formatter: (val) => (Number(val) > 0 ? `${val}` : ''),
                  style: { color: '#E2E8F0', fontSize: '12px', fontWeight: 800 }
                }
              : { enabled: false }
          }
        }
      },
      xaxis: {
        categories,
        tickPlacement: isArea ? 'on' : 'between',
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: {
          trim: false,
          rotate: -30,
          rotateAlways: false,
          hideOverlappingLabels: false,
          maxHeight: 80,
          style: { colors: '#94A3B8', fontSize: '11px', fontWeight: 600 }
        },
        tooltip: { enabled: false }
      },
      yaxis: {
        min: 0,
        max: yMax,
        forceNiceScale: true,
        decimalsInFloat: 0,
        labels: {
          style: { colors: '#64748B', fontSize: '11px' },
          formatter: (val) => `${Math.round(Number(val) || 0)}`
        }
      },
      legend: {
        show: !isDistributedBar,
        position: 'top',
        horizontalAlign: 'left',
        fontSize: '12px',
        labels: { colors: '#CBD5E1' },
        markers: { size: 6, offsetX: -2 },
        itemMargin: { horizontal: 10, vertical: 2 }
      },
      tooltip: {
        theme: 'dark',
        shared: !isDistributedBar,
        intersect: isDistributedBar,
        y: {
          formatter: (val, opts) => {
            if (val === null || val === undefined) return null
            const n = Number(val) || 0
            const meta = metaFor(opts?.seriesIndex ?? 0)
            return `${n} ${meta.unit} (${pct(n, meta.denominator)}% ${meta.denominatorLabel})`
          }
        }
      }
    }
  }
}

const teamChart = computed(() =>
  buildChartConfig(chartTypes.team, teamDataset.value, { stacked: true, totalLabel: 'Asignaciones' })
)
const complexityChart = computed(() =>
  buildChartConfig(chartTypes.complexity, complexityDataset.value, { stacked: false, totalLabel: 'Registros' })
)
const healthChart = computed(() =>
  buildChartConfig(chartTypes.health, healthDataset.value, { totalLabel: 'Entregables' })
)

// ============================================================================
// 8. CIERRE DE MENÚS FLOTANTES (CLIC FUERA / ESCAPE)
// ============================================================================
const themeMenuRef = ref(null)
const devPopoverRef = ref(null)

function closeFloatingMenus() {
  isThemeMenuOpen.value = false
  isDevPopoverOpen.value = false
}

function handleOutsidePointer(event) {
  const target = event.target
  if (isThemeMenuOpen.value && themeMenuRef.value && !themeMenuRef.value.contains(target)) {
    isThemeMenuOpen.value = false
  }
  if (isDevPopoverOpen.value && devPopoverRef.value && !devPopoverRef.value.contains(target)) {
    isDevPopoverOpen.value = false
  }
}

function handleEscape(event) {
  if (event.key === 'Escape') closeFloatingMenus()
}

watch(activeView, () => {
  isDevPopoverOpen.value = false
})

onMounted(() => {
  document.addEventListener('pointerdown', handleOutsidePointer)
  document.addEventListener('keydown', handleEscape)
})

onBeforeUnmount(() => {
  clearTimeout(accordionTimer)
  document.removeEventListener('pointerdown', handleOutsidePointer)
  document.removeEventListener('keydown', handleEscape)
})
</script>

<template>
  <div class="charts-shell rounded-2xl border border-white/10 bg-[#111319]/90 shadow-2xl">
    <!-- ================================================================ -->
    <!-- CABECERA MINIMALISTA                                              -->
    <!-- ================================================================ -->
    <button
      type="button"
      class="flex w-full cursor-pointer select-none items-center justify-between gap-4 rounded-t-2xl p-5 text-left transition-colors hover:bg-white/[0.02]"
      :class="{ 'rounded-b-2xl': !isOpen }"
      :aria-expanded="isOpen ? 'true' : 'false'"
      @click="toggleOpen"
    >
      <div class="flex min-w-0 items-center gap-3.5">
        <span
          class="neon-pulse-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#00E5FF]/30 bg-[#00E5FF]/10 text-[#00E5FF]"
        >
          <TrendingUp class="h-5 w-5" />
        </span>
        <div class="min-w-0">
          <h3 class="text-base font-bold tracking-tight text-white sm:text-lg">Detalles en Gráficos</h3>
          <p class="truncate text-xs text-slate-400">
            Panel ejecutivo del sprint · {{ squadLabel }}
          </p>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-3">
        <span
          class="hidden rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 font-mono text-[11px] font-bold text-slate-300 sm:inline-flex"
        >
          Bento Ejecutivo · 3 Bloques
        </span>
        <span
          class="flex h-8 w-8 items-center justify-center rounded-lg border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] transition-all duration-500"
          :class="{ 'rotate-180 border-[#00E5FF] text-white shadow-[0_0_16px_rgba(0,229,255,0.45)]': isOpen }"
        >
          <ChevronDown class="h-4 w-4" />
        </span>
      </div>
    </button>

    <!-- ================================================================ -->
    <!-- ACORDEÓN CSS GRID (0fr -> 1fr) — SIEMPRE MONTADO EN EL DOM        -->
    <!-- ================================================================ -->
    <div
      class="grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
      :class="isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'"
      :aria-hidden="isOpen ? 'false' : 'true'"
      :inert="!isOpen"
    >
      <div class="min-h-0" :class="isFullyOpen ? 'overflow-visible' : 'overflow-hidden'">
        <div class="border-t border-white/10 p-5">
            <!-- ======================================================== -->
            <!-- BARRA SUPERIOR: PESTAÑAS Y SELECTOR DE TEMA              -->
            <!-- ======================================================== -->
            <div class="relative z-50 mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div class="inline-flex w-fit flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-black/30 p-1" role="tablist">
                <button
                  v-for="tab in VIEW_TABS"
                  :key="tab.key"
                  type="button"
                  role="tab"
                  :aria-selected="activeView === tab.key ? 'true' : 'false'"
                  class="rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-200"
                  :class="
                    activeView === tab.key
                      ? 'bg-white/10 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.14)]'
                      : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                  "
                  @click="activeView = tab.key"
                >
                  {{ tab.label }}
                </button>
              </div>

              <!-- Selector de paletas neón -->
              <div ref="themeMenuRef" class="relative z-50 self-start sm:self-auto">
                <button
                  type="button"
                  class="inline-flex items-center gap-2.5 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-white/20"
                  aria-haspopup="listbox"
                  :aria-expanded="isThemeMenuOpen ? 'true' : 'false'"
                  @click="isThemeMenuOpen = !isThemeMenuOpen"
                >
                  <span class="text-[11px] font-medium text-slate-500">Paleta</span>
                  <span class="flex items-center -space-x-1">
                    <span
                      v-for="swatch in activeTheme.swatches"
                      :key="swatch"
                      class="h-3 w-3 rounded-full ring-2 ring-[#111319]"
                      :style="{ background: swatch }"
                    />
                  </span>
                  <span>{{ activeTheme.name }}</span>
                  <ChevronDown
                    class="h-3.5 w-3.5 text-slate-400 transition-transform duration-200"
                    :class="{ 'rotate-180': isThemeMenuOpen }"
                  />
                </button>

                <Transition name="menu-pop">
                  <ul
                    v-if="isThemeMenuOpen"
                    role="listbox"
                    class="absolute right-0 top-full z-[100] mt-2 w-60 rounded-xl border border-white/10 bg-[#0D1017]/95 p-1.5 shadow-[0_18px_50px_rgba(0,0,0,0.6)] backdrop-blur-xl"
                  >
                    <li v-for="theme in THEME_LIST" :key="theme.key">
                      <button
                        type="button"
                        role="option"
                        :aria-selected="activeThemeKey === theme.key ? 'true' : 'false'"
                        class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs font-semibold transition-colors"
                        :class="
                          activeThemeKey === theme.key
                            ? 'bg-white/10 text-white'
                            : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                        "
                        @click="selectTheme(theme.key)"
                      >
                        <span class="flex items-center gap-1">
                          <span
                            v-for="swatch in theme.swatches"
                            :key="swatch"
                            class="h-2.5 w-2.5 rounded-full"
                            :style="{ background: swatch, boxShadow: `0 0 6px ${hexAlpha(swatch, 0.7)}` }"
                          />
                        </span>
                        <span class="flex-1">{{ theme.name }}</span>
                        <Check v-if="activeThemeKey === theme.key" class="h-3.5 w-3.5 text-slate-200" />
                      </button>
                    </li>
                  </ul>
                </Transition>
              </div>
            </div>

            <!-- Estado vacío global -->
            <div
              v-if="!hasAnyData"
              class="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-14 text-center"
            >
              <p class="text-sm font-semibold text-slate-200">Sin datos para graficar</p>
              <p class="mt-1 text-xs text-slate-500">
                Carga el CSV de ClickUp del sprint para habilitar el panel ejecutivo.
              </p>
            </div>

            <template v-else>
              <!-- ====================================================== -->
              <!-- FILA SUPERIOR: 4 TARJETAS KPI                          -->
              <!-- ====================================================== -->
              <div class="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <article
                  v-for="(card, idx) in kpiCards"
                  :key="card.key"
                  class="bento-card bento-stagger relative overflow-hidden rounded-2xl border p-4"
                  :class="card.alert ? 'bento-card--alert border-red-500/30' : 'border-white/10'"
                  :style="{ animationDelay: `${50 + idx * 50}ms` }"
                >
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0">
                      <p
                        class="text-[11px] font-bold uppercase tracking-[0.12em]"
                        :class="card.alert ? 'text-red-400' : 'text-slate-400'"
                      >
                        {{ card.label }}
                      </p>
                      <p class="mt-2 flex flex-wrap items-baseline gap-x-1.5">
                        <span
                          class="text-3xl font-black tabular-nums"
                          :class="card.alert ? 'text-red-400' : 'text-white'"
                        >
                          {{ card.value }}
                        </span>
                        <span class="text-xs font-semibold" :class="card.alert ? 'text-red-300/80' : 'text-slate-400'">
                          {{ card.unit }}
                        </span>
                      </p>
                    </div>
                    <span
                      class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
                      :style="{ color: card.color, borderColor: hexAlpha(card.color, 0.35), background: hexAlpha(card.color, 0.1) }"
                    >
                      <component :is="card.icon" class="h-4 w-4" />
                    </span>
                  </div>
                  <div class="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      class="h-full rounded-full transition-[width] duration-700 ease-out"
                      :style="{
                        width: `${Math.min(100, Math.max(0, card.bar))}%`,
                        background: card.color,
                        boxShadow: `0 0 10px ${hexAlpha(card.color, 0.6)}`
                      }"
                    />
                  </div>
                  <p class="mt-2.5 text-xs font-medium" :class="card.alert ? 'text-red-300' : 'text-slate-300'">
                    {{ card.caption }}
                  </p>
                  <p class="mt-0.5 text-[11px] text-slate-500">{{ card.hint }}</p>
                </article>
              </div>

              <!-- ====================================================== -->
              <!-- GRILLA PRINCIPAL: 3 BLOQUES (SLIDE TÁCTICO EN CASCADA) -->
              <!-- ====================================================== -->
              <Transition name="tactical-slide" mode="out-in">
                <div
                  :key="activeView"
                  class="grid grid-cols-1 gap-5"
                  :class="{ 'lg:grid-cols-3': isFullPanel }"
                >
                  <!-- BLOQUE 1: Carga y Rendimiento por Desarrollador -->
                  <section
                    v-if="showBlock('team')"
                    class="bento-card bento-stagger flex min-w-0 flex-col rounded-2xl border border-white/10 p-5"
                    :class="{ 'lg:col-span-2 lg:col-start-1 lg:row-start-1': isFullPanel }"
                    style="animation-delay: 50ms"
                  >
                    <header class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div class="min-w-0">
                        <h4 class="text-base font-bold text-white">Carga y Rendimiento por Desarrollador</h4>
                        <p class="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">
                          Mide el volumen de trabajo y el estado operativo por integrante. Útil para identificar
                          cuellos de botella individuales y balancear la carga del equipo antes del cierre.
                        </p>
                      </div>
                      <ChartTypeSwitch v-model="chartTypes.team" class="shrink-0 self-start" />
                    </header>
                    <div class="chart-host mt-4 min-w-0">
                      <apexchart
                        v-if="teamChart.hasData"
                        :key="`team-${chartTypes.team}-${activeThemeKey}`"
                        :type="chartTypes.team"
                        width="100%"
                        :height="teamChartHeight"
                        :options="teamChart.options"
                        :series="teamChart.series"
                      />
                      <div
                        v-else
                        class="flex items-center justify-center rounded-xl border border-dashed border-white/10 text-xs text-slate-500"
                        :style="{ height: `${teamChartHeight}px` }"
                      >
                        Sin asignaciones registradas en este corte
                      </div>
                    </div>
                  </section>

                  <!-- BLOQUE 2: Complejidad vs. Calidad -->
                  <section
                    v-if="showBlock('complexity')"
                    class="bento-card bento-stagger flex min-w-0 flex-col rounded-2xl border border-white/10 p-5"
                    :class="{ 'lg:col-span-2 lg:col-start-1 lg:row-start-2': isFullPanel }"
                    :style="{ animationDelay: isFullPanel ? '100ms' : '50ms' }"
                  >
                    <header class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div class="min-w-0">
                        <h4 class="text-base font-bold text-white">Complejidad vs. Calidad (Esfuerzo y Bugs)</h4>
                        <p class="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">
                          Cruza la dificultad técnica de los entregables con la cantidad de incidencias reportadas.
                          Ayuda a detectar dónde se concentra el esfuerzo y el riesgo operativo.
                        </p>
                      </div>
                      <div class="flex shrink-0 flex-wrap items-center gap-2 self-start">
                        <div ref="devPopoverRef" class="relative">
                          <button
                            type="button"
                            class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 transition-colors hover:border-white/20 hover:text-white"
                            :aria-expanded="isDevPopoverOpen ? 'true' : 'false'"
                            @click="isDevPopoverOpen = !isDevPopoverOpen"
                          >
                            <Users class="h-3.5 w-3.5" />
                            Ver desarrolladores asignados
                          </button>
                          <Transition name="menu-pop">
                            <div
                              v-if="isDevPopoverOpen"
                              class="absolute right-0 top-full z-[100] mt-2 w-72 max-w-[85vw] rounded-xl border border-white/10 bg-[#0D1017]/95 p-3 shadow-[0_18px_50px_rgba(0,0,0,0.6)] backdrop-blur-xl"
                            >
                              <p class="mb-2 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-400">
                                Responsables por nivel
                              </p>
                              <div class="max-h-72 space-y-3 overflow-y-auto pr-1">
                                <div v-for="level in complexityBreakdown" :key="level.key">
                                  <p class="flex items-center gap-2 text-xs font-bold text-white">
                                    <span class="h-2 w-2 rounded-full" :style="{ background: level.color }" />
                                    {{ level.label }}
                                    <span class="ml-auto font-mono text-[11px] text-slate-500">{{ level.total }}</span>
                                  </p>
                                  <ul v-if="level.devs.length" class="mt-1 space-y-0.5 pl-4">
                                    <li
                                      v-for="dev in level.devs"
                                      :key="`${level.key}-${dev.name}`"
                                      class="flex items-center justify-between gap-2 text-[11px] text-slate-300"
                                    >
                                      <span class="truncate">{{ dev.name }}</span>
                                      <span class="font-mono text-slate-500">{{ dev.count }}</span>
                                    </li>
                                  </ul>
                                  <p v-else class="mt-1 pl-4 text-[11px] text-slate-500">Sin responsables</p>
                                </div>
                              </div>
                            </div>
                          </Transition>
                        </div>
                        <ChartTypeSwitch v-model="chartTypes.complexity" />
                      </div>
                    </header>

                    <div class="chart-host mt-4 min-w-0">
                      <apexchart
                        v-if="complexityChart.hasData"
                        :key="`complexity-${chartTypes.complexity}-${activeThemeKey}`"
                        :type="chartTypes.complexity"
                        width="100%"
                        :height="complexityChartHeight"
                        :options="complexityChart.options"
                        :series="complexityChart.series"
                      />
                      <div
                        v-else
                        class="flex items-center justify-center rounded-xl border border-dashed border-white/10 text-xs text-slate-500"
                        :style="{ height: `${complexityChartHeight}px` }"
                      >
                        Sin entregables clasificados en este corte
                      </div>
                    </div>

                    <!-- Glosario didáctico anclado abajo -->
                    <div class="mt-auto grid grid-cols-1 gap-2 border-t border-white/10 pt-3 sm:grid-cols-2 xl:grid-cols-4">
                      <div
                        v-for="level in complexityBreakdown"
                        :key="`gloss-${level.key}`"
                        class="flex items-start gap-2 rounded-lg bg-white/[0.025] px-2.5 py-2"
                      >
                        <span
                          class="mt-1 h-2 w-2 shrink-0 rounded-full"
                          :style="{ background: level.color, boxShadow: `0 0 8px ${hexAlpha(level.color, 0.7)}` }"
                        />
                        <div class="min-w-0">
                          <p class="text-[11px] font-bold text-slate-200">{{ level.glossary }}</p>
                          <p class="text-[11px] leading-snug text-slate-500">{{ level.desc }}</p>
                        </div>
                      </div>
                    </div>
                  </section>

                  <!-- BLOQUE 3: Salud del Sprint y Progreso Global -->
                  <section
                    v-if="showBlock('health')"
                    class="bento-card bento-stagger flex min-w-0 flex-col rounded-2xl border border-white/10 p-5"
                    :class="{ 'lg:col-span-1 lg:col-start-3 lg:row-span-2 lg:row-start-1': isFullPanel }"
                    :style="{ animationDelay: isFullPanel ? '150ms' : '50ms' }"
                  >
                    <header class="flex flex-col gap-3">
                      <div class="flex items-start justify-between gap-3">
                        <h4 class="text-base font-bold text-white">Salud del Sprint y Progreso Global</h4>
                      </div>
                      <p class="text-xs leading-relaxed text-slate-400">
                        Consolida el avance real del Sprint hacia la meta de producción y la estabilidad del código
                        entregado frente a los bugs activos.
                      </p>
                      <ChartTypeSwitch v-model="chartTypes.health" class="self-start" />
                    </header>

                    <div class="chart-host mt-4 min-w-0">
                      <apexchart
                        v-if="healthChart.hasData"
                        :key="`health-${chartTypes.health}-${activeThemeKey}`"
                        :type="chartTypes.health"
                        width="100%"
                        :height="healthChartHeight"
                        :options="healthChart.options"
                        :series="healthChart.series"
                      />
                      <div
                        v-else
                        class="flex items-center justify-center rounded-xl border border-dashed border-white/10 text-xs text-slate-500"
                        :style="{ height: `${healthChartHeight}px` }"
                      >
                        Sin entregables oficiales en este corte
                      </div>
                    </div>

                    <!-- 4 tarjetas ejecutivas de estado (rellenan el alto sobrante del bloque) -->
                    <div class="my-3 flex flex-1 flex-col justify-between gap-2.5">
                      <div
                        v-for="item in healthBreakdown.items"
                        :key="item.key"
                        class="rounded-xl border border-white/10 bg-white/[0.03] p-3"
                      >
                        <div class="flex items-center gap-3">
                          <span
                            class="h-2.5 w-2.5 shrink-0 rounded-full"
                            :style="{ background: item.color, boxShadow: `0 0 8px ${hexAlpha(item.color, 0.7)}` }"
                          />
                          <span class="min-w-0 flex-1 truncate text-xs font-semibold text-slate-200">{{ item.label }}</span>
                          <span class="flex items-baseline gap-1">
                            <span class="text-xl font-black tabular-nums leading-none text-white">{{ item.count }}</span>
                            <span class="text-[11px] font-medium text-slate-500">entregables</span>
                          </span>
                          <span
                            class="rounded-md px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums"
                            :style="{
                              color: item.color,
                              background: hexAlpha(item.color, 0.14),
                              boxShadow: `inset 0 0 0 1px ${hexAlpha(item.color, 0.35)}`
                            }"
                          >
                            {{ item.pct }}%
                          </span>
                        </div>
                        <div class="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            class="h-full rounded-full transition-[width] duration-700 ease-out"
                            :style="{
                              width: `${item.pct}%`,
                              background: item.color,
                              boxShadow: `0 0 8px ${hexAlpha(item.color, 0.55)}`
                            }"
                          />
                        </div>
                      </div>
                    </div>

                    <!-- Proporción HUs vs. Bugs anclada abajo -->
                    <div class="mt-auto border-t border-white/10 pt-4">
                      <div class="rounded-xl bg-white/[0.025] p-3">
                        <p class="mb-2 text-center text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                          Proporción HUs vs. Bugs
                        </p>
                        <div class="mb-2 flex items-center justify-between text-xs font-bold">
                          <span :style="{ color: NEON.primary }">
                            HUs <span class="font-mono text-white">{{ storiesVsBugs.hu }}</span>
                            <span class="ml-1 font-mono">· {{ storiesVsBugs.huPct }}% HUs</span>
                          </span>
                          <span :style="{ color: ALERT_RED }">
                            Bugs <span class="font-mono text-white">{{ storiesVsBugs.bugs }}</span>
                            <span class="ml-1 font-mono">· {{ storiesVsBugs.bugsPct }}% Bugs</span>
                          </span>
                        </div>
                        <div class="flex h-2 overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            class="h-full transition-[width] duration-700 ease-out"
                            :style="{ width: `${storiesVsBugs.huPct}%`, background: NEON.primary }"
                          />
                          <div
                            class="h-full transition-[width] duration-700 ease-out"
                            :style="{ width: `${storiesVsBugs.bugsPct}%`, background: ALERT_RED }"
                          />
                        </div>
                      </div>
                    </div>
                  </section>
                </div>
              </Transition>
            </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ------------------------------------------------------------------------ */
/* Icono de cabecera con pulso neón (cian / verde limón) — latido visible   */
/* ------------------------------------------------------------------------ */
@keyframes neonPulseGlow {
  0%,
  100% {
    border-color: rgba(0, 229, 255, 0.55);
    box-shadow:
      0 0 0 1px rgba(0, 229, 255, 0.5),
      0 0 14px rgba(0, 229, 255, 0.55),
      0 0 30px rgba(0, 229, 255, 0.25);
    transform: scale(1);
  }
  50% {
    border-color: rgba(210, 248, 0, 0.9);
    box-shadow:
      0 0 0 1px rgba(210, 248, 0, 0.85),
      0 0 22px rgba(210, 248, 0, 0.7),
      0 0 46px rgba(210, 248, 0, 0.35),
      0 0 60px rgba(0, 229, 255, 0.2);
    transform: scale(1.07);
  }
}

.neon-pulse-icon {
  animation: neonPulseGlow 2.4s ease-in-out infinite;
  will-change: box-shadow, transform;
}

/* ------------------------------------------------------------------------ */
/* Tarjetas Bento                                                           */
/* ------------------------------------------------------------------------ */
.bento-card {
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.035) 0%, rgba(255, 255, 255, 0.008) 100%),
    #12151d;
  transition: border-color 250ms ease, box-shadow 250ms ease;
}

.bento-card:hover {
  border-color: rgba(255, 255, 255, 0.16);
  box-shadow: 0 10px 34px rgba(0, 0, 0, 0.35);
}

/* Tarjetas de alerta (Bugs / Riesgo): el rojo semántico nunca se diluye */
.bento-card--alert {
  background:
    linear-gradient(180deg, rgba(255, 46, 84, 0.07) 0%, rgba(255, 46, 84, 0.01) 100%),
    #12151d;
}

.bento-card--alert:hover {
  border-color: rgba(255, 46, 84, 0.55);
  box-shadow: 0 10px 34px rgba(255, 46, 84, 0.12);
}

@keyframes bentoCardIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.bento-stagger {
  animation: bentoCardIn 420ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

/* ------------------------------------------------------------------------ */
/* Slide táctico entre pestañas                                             */
/* ------------------------------------------------------------------------ */
.tactical-slide-enter-active {
  transition: opacity 260ms cubic-bezier(0.22, 1, 0.36, 1), transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.tactical-slide-leave-active {
  transition: opacity 180ms ease-in, transform 180ms ease-in;
}

.tactical-slide-enter-from {
  opacity: 0;
  transform: translateX(35px);
}

.tactical-slide-leave-to {
  opacity: 0;
  transform: translateX(-25px);
}

/* ------------------------------------------------------------------------ */
/* Menús flotantes                                                          */
/* ------------------------------------------------------------------------ */
.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity 160ms ease, transform 160ms cubic-bezier(0.16, 1, 0.3, 1);
}

.menu-pop-enter-from,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}

/* ------------------------------------------------------------------------ */
/* Blindaje ApexCharts: tooltips y etiquetas nunca recortados               */
/* ------------------------------------------------------------------------ */
.chart-host {
  overflow: visible;
}

:deep(.apexcharts-canvas),
:deep(.apexcharts-inner),
:deep(.apexcharts-svg) {
  overflow: visible !important;
}

:deep(.apexcharts-tooltip) {
  z-index: 120;
}

:deep(.apexcharts-tooltip.apexcharts-theme-dark) {
  background: rgba(10, 12, 18, 0.96) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.55) !important;
  color: #e2e8f0;
}

:deep(.apexcharts-tooltip.apexcharts-theme-dark .apexcharts-tooltip-title) {
  background: rgba(255, 255, 255, 0.04) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
  font-weight: 700;
}

:deep(.apexcharts-legend-text) {
  font-weight: 600 !important;
}

@media (prefers-reduced-motion: reduce) {
  .neon-pulse-icon,
  .bento-stagger,
  .tactical-slide-enter-active,
  .tactical-slide-leave-active {
    animation: none !important;
    transition: none !important;
  }
}
</style>
