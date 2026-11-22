<script setup>
/**
 * ============================================================================
 * Subcomponente: SprintTraceabilityTableSection.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Grilla de Trazabilidad & Pruebas homologada con las columnas del CSV de ClickUp:
 *   - Responsable capitalizado con badge compacto '+N' en co-asignaciones y
 *     'Sin responsable' para filas con Assignee vacío / '[]'.
 *   - Limpieza de sufijos ordinales en fechas ('st', 'nd', 'rd', 'th').
 *   - Enlace directo oficial 'https://app.clickup.com/t/{Task ID}'.
 * ============================================================================
 */

import { ref, computed, watch } from 'vue'
import {
  Table,
  Search,
  ArrowUpDown,
  Folder,
  CornerDownRight,
  ChevronDown,
  ExternalLink,
  RotateCcw
} from 'lucide-vue-next'
import {
  resolveClickUpStatusDescriptor
} from '../../../domain/schema/clickupStatusVocabulary.js'
import {
  parseClickUpDate,
  stripOrdinalDateSuffixes
} from '../../../domain/schema/dateResolutionPolicy.js'
import { extractTaskPlatform } from '../../../infrastructure/csv/CsvIngestionAdapter.js'
import {
  parseHomologatedAssignees,
  parseGenericUserField,
  buildDirectClickUpUrl,
  classifyHumanizedTaskType,
  evaluateHomologatedStatus,
  AGILE_TASK_TYPE_OPTIONS
} from '../../../application/metrics/bentoSprintAnalytics.js'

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
  }
})

const searchQuery = ref('')
const selectedDevFilter = ref('ALL')
const selectedTypeFilter = ref('ALL')
const selectedHygieneFilter = ref('all')
const selectedStatusFilter = ref('ALL')
const selectedComplexityFilter = ref('ALL')
const selectedApproverFilter = ref('ALL')
const rowsPerPage = ref('15')
const currentPage = ref(1)
const sortAscending = ref(false)

/**
 * Micro-badge compacto 'N/C' para campos vacíos (fechas, complejidad, aprobador PR).
 * El tooltip flotante "No cargado por el DEV" lo pinta `.nc-badge::after` (style.css).
 */
const NC_BADGE_CLASS =
  'nc-badge inline-flex items-center rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300/90 cursor-help'

/** Píldora semántica de complejidad (idéntica en Grilla y Modales, rojo reservado a Bugs). */
const COMPLEXITY_PILL_CLASS = Object.freeze({
  Alta: 'border-orange-400/40 bg-orange-500/10 text-orange-300',
  Media: 'border-yellow-500/40 bg-yellow-500/10 text-yellow-300',
  Baja: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
})

/** Los 9 estados oficiales de ClickUp (clave normalizada => etiqueta visible). */
const OFFICIAL_STATUS_OPTIONS = Object.freeze([
  { value: 'aprobado', label: 'Aprobado' },
  { value: 'listo para qa', label: 'Listo para QA' },
  { value: 'pr aprobado', label: 'PR Aprobado' },
  { value: 'en revision', label: 'En Revisión' },
  { value: 'en progreso', label: 'En Progreso' },
  { value: 'por hacer', label: 'Por Hacer' },
  { value: 'pausado', label: 'Pausado' },
  { value: 'bloqueado', label: 'Bloqueado' },
  { value: 'rechazado', label: 'Rechazado' }
])

function normText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
}

/** Complejidad canónica: 'Alta' | 'Media' | 'Baja' | '' (N/C). */
function canonicalComplexity(raw) {
  const t = normText(raw)
  if (/alta|critica/.test(t)) return 'Alta'
  if (/media/.test(t)) return 'Media'
  if (/baja/.test(t)) return 'Baja'
  return ''
}

/** Lista de aprobadores reales (vacía => N/C). */
function extractApprovers(rawLabel) {
  const clean = String(rawLabel || '').trim()
  if (!clean || /sin\s+aprobador/i.test(clean) || /^[-—\s[\]]*$/.test(clean)) return []
  return clean
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter((p) => p && !/sin\s+aprobador/i.test(p))
}

const DEMO_ROWS = [
  {
    id: 'row-1',
    taskId: 'inf-001',
    type: 'Épica / Hito',
    title: 'Epica INF-001: Implementación Kong Gate...',
    subtitle: '0 HU · 0 bugs',
    isNested: false,
    dev: 'Sin responsable',
    devPrimary: 'Sin responsable',
    devExtraCount: 0,
    devAll: [],
    isUnassigned: true,
    approver: '',
    approverPrimary: '',
    approverList: [],
    complexity: '',
    complexityKey: 'nc',
    status: 'RECHAZADO',
    progressPct: 0,
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '24/08/2026',
    endDate: '04/09/2026',
    prDate: '',
    qaDate: '',
    isOfficialSprintTask: true,
    clickupUrl: 'https://app.clickup.com/t/inf-001'
  },
  {
    id: 'row-6',
    taskId: 'sup-006',
    type: 'Épica / Hito',
    title: 'Epica SUP-006: Extraer Servicio de Autenti...',
    subtitle: '1 HU · 0 bugs',
    isNested: false,
    dev: 'Mariannys Calzadilla',
    devPrimary: 'Mariannys Calzadilla',
    devExtraCount: 0,
    devAll: ['Mariannys Calzadilla'],
    isUnassigned: false,
    approver: '',
    approverPrimary: '',
    approverList: [],
    complexity: '',
    complexityKey: 'nc',
    status: 'RECHAZADO',
    progressPct: 0,
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '07/09/2026',
    endDate: '30/09/2026',
    prDate: '',
    qaDate: '25/09/2026',
    isOfficialSprintTask: true,
    clickupUrl: 'https://app.clickup.com/t/sup-006'
  }
]

function formatCellDate(rawVal) {
  const parsed = parseClickUpDate(stripOrdinalDateSuffixes(rawVal))
  if (!parsed) return ''
  const d = String(parsed.getDate()).padStart(2, '0')
  const m = String(parsed.getMonth() + 1).padStart(2, '0')
  const y = parsed.getFullYear()
  return `${d}/${m}/${y}`
}

function classifyRowType(row) {
  return classifyHumanizedTaskType(row).label
}

function statusBadgeClass(statusLabel) {
  const stage = resolveClickUpStatusDescriptor(statusLabel)
  if (stage.isDeliveredToProduction) {
    return 'border-emerald-500/45 bg-emerald-950/50 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.2)]'
  }
  if (stage.isQaStage) {
    return 'border-teal-500/45 bg-teal-950/50 text-teal-300 shadow-[0_0_10px_rgba(20,184,166,0.2)]'
  }
  if (stage.isWaitingManualQaMove) {
    return 'border-green-500/45 bg-green-950/50 text-green-300 shadow-[0_0_10px_rgba(34,197,94,0.2)]'
  }
  if (stage.isInPrPipeline) {
    return 'border-amber-600/45 bg-amber-950/50 text-amber-300 shadow-[0_0_10px_rgba(217,119,6,0.2)]'
  }
  if (stage.isInDevelopment) {
    return 'border-yellow-500/45 bg-yellow-950/50 text-yellow-300 shadow-[0_0_10px_rgba(234,179,8,0.2)]'
  }
  if (stage.isPaused) {
    return 'border-purple-500/45 bg-purple-950/50 text-purple-300 shadow-[0_0_10px_rgba(168,85,247,0.2)]'
  }
  if (stage.isBlocked) {
    return 'border-pink-500/45 bg-pink-950/50 text-pink-300 shadow-[0_0_10px_rgba(236,72,153,0.2)]'
  }
  if (stage.isRejected) {
    return 'border-orange-500/45 bg-orange-950/50 text-orange-300 shadow-[0_0_10px_rgba(249,115,22,0.2)]'
  }
  return 'border-slate-500/40 bg-slate-800/50 text-slate-300'
}

const sourceRows = computed(() => {
  if (props.hasRealData) {
    const validRows = Array.isArray(props.rows)
      ? props.rows.filter((r) => r && typeof r === 'object')
      : []
    return validRows.map((row, idx) => {
      const taskId = String(row?.['Task ID'] || '').trim()
      const type = classifyRowType(row)
      const parentId = String(row?.['Parent ID'] || '').trim()
      const statusEval = evaluateHomologatedStatus(row?.['Status'])
      const status = String(statusEval.displayLabel || row?.['Status'] || 'SIN ESTADO')
        .trim()
        .toUpperCase()

      const assignees = parseHomologatedAssignees(row)
      const mrApprover = parseGenericUserField(
        row?.['Aprobador MR (users)'],
        '— Sin Aprobador'
      )
      const approverList = extractApprovers(mrApprover.fullLabel)
      const complexity = canonicalComplexity(row?.['Complejidad (drop down)'])

      return {
        id: taskId || `csv-row-${idx}`,
        taskId,
        type,
        title: String(row?.['Task Name'] || 'Tarea sin título').trim(),
        subtitle: taskId ? `ID #${taskId}` : '',
        parentEpicName: String(row?.['Parent Name'] || row?.parent_name || row?.parentEpicName || '').trim(),
        isNested: Boolean(parentId || row?.parentEpicId),
        dev: assignees.fullLabel,
        devPrimary: assignees.primary,
        devExtraCount: assignees.extraCount,
        devAll: assignees.all,
        isUnassigned: assignees.isUnassigned,
        approver: approverList.join(', '),
        approverPrimary: approverList[0] || '',
        approverExtraCount: Math.max(0, approverList.length - 1),
        approverList,
        complexity,
        complexityKey: complexity ? complexity.toLowerCase() : 'nc',
        status,
        progressPct: statusEval.progressPct,
        statusChangedOnUpdate: Boolean(row?.statusChangedOnUpdate),
        previousStatus: String(row?.previousStatus || '')
          .trim()
          .toUpperCase(),
        versionLabel: row?.versionLabel || null,
        appVersions: Array.isArray(row?.appVersions) ? row.appVersions : [],
        platform: row?.platform || extractTaskPlatform(row) || null,
        startDate: formatCellDate(row?.['Start Date']),
        endDate: formatCellDate(row?.['Fecha de Fin (DES) (date)'] || row?.['Date Done']),
        prDate: formatCellDate(row?.['Fecha de Fin (DES) (date)'] || row?.['Date Updated']),
        qaDate: formatCellDate(row?.['Date Done'] || row?.['Date Closed']),
        isOfficialSprintTask: row?.isOfficialSprintTask !== false,
        incongruenceType: row?.incongruenceType || null,
        incongruenceLabel: row?.incongruenceLabel || null,
        clickupPath: row?.clickupPath || 'ClickUp',
        clickupUrl: buildDirectClickUpUrl(taskId)
      }
    })
  }

  if (!props.isDemoActive) return []
  return DEMO_ROWS
})

const developerFilterOptions = computed(() => {
  const counts = new Map()
  for (const r of sourceRows.value) {
    if (!r.isUnassigned && Array.isArray(r.devAll)) {
      for (const devName of r.devAll) {
        if (devName) counts.set(devName, (counts.get(devName) || 0) + 1)
      }
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
    .map(([name]) => name)
})

const statusFilterOptions = computed(() => {
  const counts = new Map()
  for (const r of sourceRows.value) {
    const key = normText(r.status)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return OFFICIAL_STATUS_OPTIONS.map((opt) => ({
    ...opt,
    count: counts.get(opt.value) || 0
  }))
})

const complexityFilterOptions = computed(() => {
  const counts = { alta: 0, media: 0, baja: 0, nc: 0 }
  for (const r of sourceRows.value) {
    const key = r.complexityKey || canonicalComplexity(r.complexity).toLowerCase() || 'nc'
    counts[key] = (counts[key] || 0) + 1
  }
  return [
    { value: 'alta', label: 'Alta', count: counts.alta },
    { value: 'media', label: 'Media', count: counts.media },
    { value: 'baja', label: 'Baja', count: counts.baja },
    { value: 'nc', label: 'NAD', count: counts.nc }
  ]
})

const approverFilterOptions = computed(() => {
  const counts = new Map()
  let ncCount = 0
  for (const r of sourceRows.value) {
    const list = Array.isArray(r.approverList) ? r.approverList : []
    if (list.length === 0) ncCount += 1
    for (const name of list) counts.set(name, (counts.get(name) || 0) + 1)
  }
  const named = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
    .map(([name, count]) => ({ value: name, label: name, count }))
  return [...named, { value: '__NC__', label: 'NAD', count: ncCount }]
})

const hasActiveFilters = computed(
  () =>
    Boolean(searchQuery.value.trim()) ||
    selectedDevFilter.value !== 'ALL' ||
    selectedTypeFilter.value !== 'ALL' ||
    selectedStatusFilter.value !== 'ALL' ||
    selectedComplexityFilter.value !== 'ALL' ||
    selectedApproverFilter.value !== 'ALL' ||
    selectedHygieneFilter.value !== 'all'
)

function clearAllFilters() {
  searchQuery.value = ''
  selectedDevFilter.value = 'ALL'
  selectedTypeFilter.value = 'ALL'
  selectedStatusFilter.value = 'ALL'
  selectedComplexityFilter.value = 'ALL'
  selectedApproverFilter.value = 'ALL'
  selectedHygieneFilter.value = 'all'
  currentPage.value = 1
}

const officialCount = computed(
  () => sourceRows.value.filter((r) => r.isOfficialSprintTask !== false).length
)
const incongruentCount = computed(
  () => sourceRows.value.filter((r) => r.isOfficialSprintTask === false).length
)

const headerCountsSubtitle = computed(() => {
  if (props.hasRealData) {
    const total = sourceRows.value.length
    const epics = sourceRows.value.filter((r) => r.type === 'Épica / Hito').length
    const hus = sourceRows.value.filter((r) => r.type === 'Historia de Usuario').length
    const tasks = sourceRows.value.filter((r) => r.type === 'Tarea Técnica').length
    const bugs = sourceRows.value.filter((r) => r.type === 'Bug / Error').length
    const inc = incongruentCount.value
    return `${total} filas (${hus} Historias · ${epics} Épicas · ${tasks} Tareas · ${bugs} Bugs · ⚠️ ${inc} incongruencias)`
  }
  return props.isDemoActive ? `${DEMO_ROWS.length} filas de demostración` : '0 filas'
})

const filteredRows = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  const normTypeFilter = String(selectedTypeFilter.value || 'ALL').trim().toLowerCase()
  const normDevFilter = String(selectedDevFilter.value || 'ALL').trim().toLowerCase()

  const base = sourceRows.value.filter((r) => {
    const matchesSearch =
      !query ||
      r.title.toLowerCase().includes(query) ||
      r.dev.toLowerCase().includes(query) ||
      r.type.toLowerCase().includes(query) ||
      r.status.toLowerCase().includes(query) ||
      String(r.taskId || '').toLowerCase().includes(query) ||
      String(r.versionLabel || '').toLowerCase().includes(query) ||
      String(r.platform || '').toLowerCase().includes(query) ||
      String(r.clickupPath || '').toLowerCase().includes(query) ||
      String(r.incongruenceLabel || '').toLowerCase().includes(query) ||
      (r.appVersions && r.appVersions.some((v) => v.toLowerCase().includes(query)))

    const matchesType =
      normTypeFilter === 'all' ||
      String(r.type || '').trim().toLowerCase() === normTypeFilter

    const matchesDev =
      normDevFilter === 'all' ||
      (normDevFilter === 'sin responsable'
        ? r.isUnassigned
        : r.devAll?.some((n) => String(n || '').trim().toLowerCase() === normDevFilter))

    const matchesHygiene =
      selectedHygieneFilter.value === 'all' ||
      (selectedHygieneFilter.value === 'official' && r.isOfficialSprintTask !== false) ||
      (selectedHygieneFilter.value === 'incongruent' && r.isOfficialSprintTask === false)

    const matchesStatus =
      selectedStatusFilter.value === 'ALL' ||
      normText(r.status) === selectedStatusFilter.value

    const rowComplexityKey = r.complexityKey || 'nc'
    const matchesComplexity =
      selectedComplexityFilter.value === 'ALL' ||
      rowComplexityKey === selectedComplexityFilter.value

    const rowApprovers = Array.isArray(r.approverList) ? r.approverList : []
    const matchesApprover =
      selectedApproverFilter.value === 'ALL' ||
      (selectedApproverFilter.value === '__NC__'
        ? rowApprovers.length === 0
        : rowApprovers.includes(selectedApproverFilter.value))

    return (
      matchesSearch &&
      matchesType &&
      matchesDev &&
      matchesHygiene &&
      matchesStatus &&
      matchesComplexity &&
      matchesApprover
    )
  })

  if (!sortAscending.value) return base
  return [...base].reverse()
})

watch(
  [
    searchQuery,
    selectedDevFilter,
    selectedTypeFilter,
    selectedHygieneFilter,
    selectedStatusFilter,
    selectedComplexityFilter,
    selectedApproverFilter,
    rowsPerPage
  ],
  () => {
    currentPage.value = 1
  }
)

watch(
  () => props.rows,
  () => {
    selectedDevFilter.value = 'ALL'
    selectedTypeFilter.value = 'ALL'
    selectedHygieneFilter.value = 'all'
    selectedStatusFilter.value = 'ALL'
    selectedComplexityFilter.value = 'ALL'
    selectedApproverFilter.value = 'ALL'
    searchQuery.value = ''
    currentPage.value = 1
  }
)

watch(approverFilterOptions, (options) => {
  if (
    selectedApproverFilter.value !== 'ALL' &&
    !options.some((opt) => opt.value === selectedApproverFilter.value)
  ) {
    selectedApproverFilter.value = 'ALL'
  }
})

watch(developerFilterOptions, (options) => {
  const norm = String(selectedDevFilter.value || 'ALL').trim().toLowerCase()
  if (
    norm !== 'all' &&
    norm !== 'sin responsable' &&
    !options.some((opt) => opt.toLowerCase().trim() === norm)
  ) {
    selectedDevFilter.value = 'ALL'
  }
})

const totalPages = computed(() => {
  const perPage = Number(rowsPerPage.value) || 15
  return Math.max(1, Math.ceil(filteredRows.value.length / perPage))
})

const paginatedRows = computed(() => {
  const perPage = Number(rowsPerPage.value) || 15
  const start = (currentPage.value - 1) * perPage
  return filteredRows.value.slice(start, start + perPage)
})

const visiblePageNumbers = computed(() => {
  const total = totalPages.value
  const pages = []
  const start = Math.max(1, currentPage.value - 2)
  const end = Math.min(total, start + 4)
  for (let p = start; p <= end; p += 1) {
    pages.push(p)
  }
  return pages
})

const rangeStart = computed(() => {
  if (filteredRows.value.length === 0) return 0
  return (currentPage.value - 1) * (Number(rowsPerPage.value) || 15) + 1
})

const rangeEnd = computed(() => {
  return Math.min(
    filteredRows.value.length,
    currentPage.value * (Number(rowsPerPage.value) || 15)
  )
})
</script>

<template>
  <section class="space-y-4">
    <!-- Encabezado y Subtítulo -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between border-b border-white/5 pb-2 gap-2">
      <div class="flex items-center gap-2">
        <Table class="h-4 w-4 text-[#22D3EE]" />
        <h3 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-300">
          GRILLA DE TRAZABILIDAD &amp; PRUEBAS
        </h3>
      </div>
      <p class="text-[11px] font-mono text-slate-400">
        {{ headerCountsSubtitle }}
      </p>
    </div>

    <!-- Píldoras de Filtro Rápido de Higiene -->
    <div class="flex items-center gap-2 flex-wrap text-xs font-mono">
      <span class="text-slate-400 text-[11px] font-bold uppercase tracking-wider mr-1">Higiene Sprint:</span>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer"
        :class="
          selectedHygieneFilter === 'all'
            ? 'border-[#22D3EE]/60 bg-[#22D3EE]/15 text-[#22D3EE] shadow-[0_0_10px_rgba(34,211,238,0.2)]'
            : 'border-white/[0.07] bg-white/5 text-slate-400 hover:text-white hover:bg-white/10'
        "
        @click="selectedHygieneFilter = 'all'"
      >
        <span>Todas</span>
        <span class="rounded-full px-1.5 py-0.2 text-[10px] bg-black/40">{{ sourceRows.length }}</span>
      </button>

      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer"
        :class="
          selectedHygieneFilter === 'official'
            ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.25)]'
            : 'border-white/[0.07] bg-white/5 text-slate-400 hover:text-emerald-300 hover:bg-white/10'
        "
        @click="selectedHygieneFilter = 'official'"
      >
        <span>✅ Solo Oficiales del Sprint</span>
        <span class="rounded-full px-1.5 py-0.2 text-[10px] bg-black/40 text-emerald-400">{{ officialCount }}</span>
      </button>

      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer"
        :class="
          selectedHygieneFilter === 'incongruent'
            ? 'border-amber-500/60 bg-amber-500/20 text-amber-300 shadow-[0_0_10px_rgba(245,158,11,0.25)]'
            : 'border-white/[0.07] bg-white/5 text-slate-400 hover:text-amber-300 hover:bg-white/10'
        "
        @click="selectedHygieneFilter = 'incongruent'"
      >
        <span>⚠️ Solo Inconclusas / Con Incongruencia</span>
        <span class="rounded-full px-1.5 py-0.2 text-[10px] bg-black/40 text-amber-400">{{ incongruentCount }}</span>
      </button>
    </div>

    <!-- Barra de Controles Responsive -->
    <div class="rounded-2xl border border-white/[0.07] bg-[#0B0F17]/90 p-4 backdrop-blur-xl shadow-lg flex flex-col gap-3">
      <div class="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 flex-wrap">
        <div class="relative flex-1 min-w-[240px]">
          <Search class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="Buscar Task ID, historia, épica, responsable, estado..."
            class="h-10 w-full rounded-xl border border-white/[0.07] bg-[#070A0F] pl-10 pr-4 text-xs font-mono text-[#F1F5F9] placeholder-slate-500 focus:border-[#22D3EE] focus:outline-none focus:ring-1 focus:ring-[#22D3EE]"
          />
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          <button
            v-if="hasActiveFilters"
            type="button"
            class="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-[#22D3EE]/45 bg-[#22D3EE]/10 px-3.5 text-xs font-mono font-bold text-[#22D3EE] hover:bg-[#22D3EE]/20 transition-colors"
            @click="clearAllFilters"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>Limpiar filtros</span>
          </button>

          <button
            type="button"
            class="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/5 px-3.5 text-xs font-mono font-semibold text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
            @click="sortAscending = !sortAscending"
          >
            <ArrowUpDown class="h-3.5 w-3.5 text-cyan-400" />
            <span>{{ sortAscending ? '↑ Orden Invertido' : '↓ Orden Original CSV' }}</span>
          </button>
        </div>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <select v-model="selectedDevFilter" class="h-10 rounded-xl border border-white/[0.07] bg-[#0B0F17] px-3 text-xs font-mono text-[#F1F5F9] focus:border-[#22D3EE] focus:outline-none focus:ring-1 focus:ring-[#22D3EE] cursor-pointer shadow-inner">
          <option value="ALL" class="bg-[#0B0F17] text-[#F1F5F9] py-1.5">Todos los desarrolladores</option>
          <option
            v-for="devOpt in developerFilterOptions"
            :key="devOpt"
            :value="devOpt"
            class="bg-[#0B0F17] text-[#F1F5F9] py-1.5"
          >
            {{ devOpt }}
          </option>
          <option value="Sin responsable" class="bg-[#0B0F17] text-[#F1F5F9] py-1.5">Sin asignar</option>
        </select>

        <select v-model="selectedTypeFilter" class="h-10 rounded-xl border border-white/[0.07] bg-[#0B0F17] px-3 text-xs font-mono text-[#F1F5F9] focus:border-[#22D3EE] focus:outline-none focus:ring-1 focus:ring-[#22D3EE] cursor-pointer shadow-inner">
          <option value="ALL" class="bg-[#0B0F17] text-[#F1F5F9] py-1.5">Todos los tipos</option>
          <option
            v-for="typeOpt in AGILE_TASK_TYPE_OPTIONS"
            :key="typeOpt"
            :value="typeOpt"
            class="bg-[#0B0F17] text-[#F1F5F9] py-1.5"
          >
            {{ typeOpt }}
          </option>
        </select>

        <select v-model="selectedStatusFilter" class="h-10 rounded-xl border border-white/[0.07] bg-[#0B0F17] px-3 text-xs font-mono text-[#F1F5F9] focus:border-[#22D3EE] focus:outline-none focus:ring-1 focus:ring-[#22D3EE] cursor-pointer shadow-inner">
          <option value="ALL" class="bg-[#0B0F17] text-[#F1F5F9] py-1.5">Todos los estados</option>
          <option
            v-for="st in statusFilterOptions"
            :key="st.value"
            :value="st.value"
            class="bg-[#0B0F17] text-[#F1F5F9] py-1.5"
          >
            {{ st.label }} ({{ st.count }})
          </option>
        </select>

        <select v-model="selectedComplexityFilter" class="h-10 rounded-xl border border-white/[0.07] bg-[#0B0F17] px-3 text-xs font-mono text-[#F1F5F9] focus:border-[#22D3EE] focus:outline-none focus:ring-1 focus:ring-[#22D3EE] cursor-pointer shadow-inner">
          <option value="ALL" class="bg-[#0B0F17] text-[#F1F5F9] py-1.5">Todas las complejidades</option>
          <option
            v-for="cp in complexityFilterOptions"
            :key="cp.value"
            :value="cp.value"
            class="bg-[#0B0F17] text-[#F1F5F9] py-1.5"
          >
            {{ cp.label }} ({{ cp.count }})
          </option>
        </select>

        <select v-model="selectedApproverFilter" class="h-10 rounded-xl border border-white/[0.07] bg-[#0B0F17] px-3 text-xs font-mono text-[#F1F5F9] focus:border-[#22D3EE] focus:outline-none focus:ring-1 focus:ring-[#22D3EE] cursor-pointer shadow-inner">
          <option value="ALL" class="bg-[#0B0F17] text-[#F1F5F9] py-1.5">Todos los aprobadores PR</option>
          <option
            v-for="ap in approverFilterOptions"
            :key="ap.value"
            :value="ap.value"
            class="bg-[#0B0F17] text-[#F1F5F9] py-1.5"
          >
            {{ ap.label }} ({{ ap.count }})
          </option>
        </select>
      </div>
    </div>

    <!-- Tabla: 100% del ancho en escritorio (xl+), sin scroll horizontal -->
    <div class="rounded-2xl border border-white/[0.07] bg-[#0B0F17]/90 backdrop-blur-xl shadow-xl overflow-hidden">
      <div class="overflow-x-auto xl:overflow-visible">
        <table class="w-full table-fixed min-w-[980px] xl:min-w-0 text-left border-collapse">
          <thead>
            <tr class="border-b border-white/[0.07] bg-[#070A0F] text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <th class="w-[20%] px-2 py-3">ÉPICA &gt; HU &gt; BUG</th>
              <th class="w-[8.5%] px-2 py-3 text-center">DEV</th>
              <th class="w-[8.5%] px-2 py-3 text-center">APROB. PR</th>
              <th class="w-[5.5%] px-1 py-3 text-center">COMPL.</th>
              <th class="w-[10.5%] px-2 py-3 text-center">ESTADO · %</th>
              <th class="w-[7%] px-1 py-3 text-center">INICIO</th>
              <th class="w-[7%] px-1 py-3 text-center">FIN</th>
              <th class="w-[7%] px-1 py-3 text-center">FECHA PR</th>
              <th class="w-[7%] px-1 py-3 text-center">FECHA QA</th>
              <th class="w-[12%] px-2 py-3 text-center">HIGIENE / RUTA</th>
              <th class="w-[7%] px-1.5 py-3 text-right">CLICKUP</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-white/[0.05] text-xs font-mono">
            <tr
              v-for="row in paginatedRows"
              :key="row.id"
              class="hover:bg-white/[0.03] transition-colors"
            >
              <!-- 1. Épica > Historia (HU) > Bug -->
              <td class="px-2 py-2.5 align-top">
                <div class="flex items-start gap-1.5">
                  <CornerDownRight
                    v-if="row.isNested"
                    class="h-3.5 w-3.5 text-slate-500 mt-0.5 shrink-0"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span
                        class="inline-flex items-center gap-1 shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase border"
                        :class="[
                          row.type === 'Épica / Hito'
                            ? 'border-amber-400/40 bg-amber-400/10 text-amber-300'
                            : row.type === 'Bug / Error'
                              ? 'border-rose-400/40 bg-rose-400/10 text-rose-300'
                              : row.type === 'Tarea Técnica'
                                ? 'border-[#BEF264]/40 bg-[#BEF264]/10 text-[#BEF264]'
                                : 'border-cyan-400/40 bg-cyan-400/10 text-cyan-300'
                        ]"
                      >
                        <Folder v-if="row.type === 'Épica / Hito'" class="h-2.5 w-2.5 fill-amber-400/20" />
                        {{ row.type }}
                      </span>
                      <a
                        v-if="row.taskId"
                        :href="row.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-[10px] text-[#22D3EE] hover:underline font-mono inline-flex items-center gap-0.5"
                        title="Abrir ticket en ClickUp"
                      >
                        <span>#{{ row.taskId }}</span>
                        <ExternalLink class="h-2.5 w-2.5 opacity-60" />
                      </a>
                    </div>

                    <a
                      v-if="row.clickupUrl"
                      :href="row.clickupUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="mt-1 font-medium text-white hover:text-[#22D3EE] hover:underline line-clamp-2 break-words block transition text-xs"
                      :title="'Abrir en ClickUp: ' + row.title"
                    >
                      {{ row.title }}
                    </a>
                    <p v-else class="mt-1 font-medium text-white line-clamp-2 break-words text-xs" :title="row.title">
                      {{ row.title }}
                    </p>

                    <div class="flex items-center gap-1.5 flex-wrap mt-1">
                      <template v-if="row.platform">
                        <span
                          v-if="row.platform === 'Android' || row.platform === 'Android & iOS'"
                          class="inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-[#BEF264]/40 bg-[#BEF264]/10 text-[#BEF264]"
                        >
                          <span class="h-1 w-1 rounded-full bg-[#BEF264]" />
                          Android
                        </span>
                        <span
                          v-if="row.platform === 'iOS' || row.platform === 'Android & iOS'"
                          class="inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-[#22D3EE]/40 bg-[#22D3EE]/10 text-[#22D3EE]"
                        >
                          <span class="h-1 w-1 rounded-full bg-[#22D3EE]" />
                          iOS
                        </span>
                        <span
                          v-if="row.platform === 'SAE'"
                          class="inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-amber-500/40 bg-amber-500/10 text-amber-300"
                        >
                          <span class="h-1 w-1 rounded-full bg-amber-400" />
                          SAE
                        </span>
                      </template>

                      <template v-if="row.versionLabel">
                        <span
                          v-for="(v, vIdx) in (row.appVersions?.length ? row.appVersions : [row.versionLabel])"
                          :key="vIdx"
                          class="inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-cyan-400/40 bg-cyan-400/10 text-cyan-300"
                        >
                          🏷️ {{ v }}
                        </span>
                      </template>

                      <span
                        v-if="row.parentEpicName"
                        class="text-[9.5px] font-mono text-cyan-400/90 truncate max-w-full"
                        :title="'Contenedor: ' + row.parentEpicName"
                      >
                        📁 {{ row.parentEpicName }}
                      </span>
                    </div>
                  </div>
                </div>
              </td>

              <!-- 2. DEV -->
              <td class="px-2 py-2.5 text-center">
                <span
                  v-if="row.isUnassigned"
                  class="inline-flex items-center rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300/90"
                >
                  Sin asignar
                </span>
                <div
                  v-else
                  class="inline-flex max-w-full items-center justify-center gap-1 rounded-md border border-white/[0.07] bg-black/40 text-slate-200 px-1.5 py-0.5 text-[11px]"
                  :title="row.dev"
                >
                  <span class="truncate min-w-0">{{ row.devPrimary }}</span>
                  <span
                    v-if="row.devExtraCount > 0"
                    class="shrink-0 rounded-full border border-[#22D3EE]/40 bg-[#22D3EE]/15 px-1.5 py-0.2 text-[9.5px] font-bold text-[#22D3EE]"
                    :title="`Co-asignados: ${row.dev}`"
                  >
                    +{{ row.devExtraCount }}
                  </span>
                </div>
              </td>

              <!-- 3. APROBADOR PR -->
              <td class="px-2 py-2.5 text-center">
                <div
                  v-if="row.approverPrimary"
                  class="inline-flex max-w-full items-center justify-center gap-1 rounded-md border border-white/[0.07] bg-black/40 px-1.5 py-0.5 text-slate-300 text-[11px]"
                  :title="row.approver"
                >
                  <span class="truncate min-w-0">{{ row.approverPrimary }}</span>
                  <span
                    v-if="row.approverExtraCount > 0"
                    class="shrink-0 rounded-full border border-white/20 bg-white/10 px-1 py-0.2 text-[9px] font-bold text-slate-200"
                  >
                    +{{ row.approverExtraCount }}
                  </span>
                </div>
                <span v-else :class="NC_BADGE_CLASS" data-nad-tip="NAD: No asignado por el Dev">NAD</span>
              </td>

              <!-- 4. COMPLEJIDAD -->
              <td class="px-1 py-2.5 text-center">
                <span
                  v-if="COMPLEXITY_PILL_CLASS[row.complexity]"
                  class="inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold"
                  :class="COMPLEXITY_PILL_CLASS[row.complexity]"
                >
                  {{ row.complexity }}
                </span>
                <span v-else :class="NC_BADGE_CLASS" data-nad-tip="NAD: No asignado por el Dev">NAD</span>
              </td>

              <!-- 5. ESTADO · % -->
              <td class="px-1.5 py-2.5 text-center">
                <div class="inline-flex flex-col items-center gap-0.5 max-w-full">
                  <span
                    class="inline-flex flex-wrap items-center justify-center gap-x-1 rounded border px-1.5 py-0.5 text-[9.5px] font-bold leading-tight"
                    :class="statusBadgeClass(row.status)"
                  >
                    <span>{{ row.status }}</span>
                    <span class="opacity-85">· {{ row.progressPct ?? 0 }}%</span>
                  </span>
                  <span
                    v-if="row.statusChangedOnUpdate && row.previousStatus"
                    class="text-[9px] text-[#BEF264] font-mono"
                    :title="`Cambió desde ${row.previousStatus}`"
                  >
                    &larr; {{ row.previousStatus }}
                  </span>
                </div>
              </td>

              <!-- 6. INICIO -->
              <td class="px-1 py-2.5 text-center text-slate-300 whitespace-nowrap text-[10px]">
                <template v-if="row.startDate">{{ row.startDate }}</template>
                <span v-else :class="NC_BADGE_CLASS" data-nad-tip="NAD: No asignado por el Dev">NAD</span>
              </td>

              <!-- 7. FIN -->
              <td class="px-1 py-2.5 text-center text-slate-300 whitespace-nowrap text-[10px]">
                <template v-if="row.endDate">{{ row.endDate }}</template>
                <span v-else :class="NC_BADGE_CLASS" data-nad-tip="NAD: No asignado por el Dev">NAD</span>
              </td>

              <!-- 8. FECHA PR -->
              <td class="px-1 py-2.5 text-center text-slate-300 whitespace-nowrap text-[10px]">
                <template v-if="row.prDate">{{ row.prDate }}</template>
                <span v-else :class="NC_BADGE_CLASS" data-nad-tip="NAD: No asignado por el Dev">NAD</span>
              </td>

              <!-- 9. FECHA QA -->
              <td class="px-1 py-2.5 text-center text-slate-300 whitespace-nowrap text-[10px]">
                <template v-if="row.qaDate">{{ row.qaDate }}</template>
                <span v-else :class="NC_BADGE_CLASS" data-nad-tip="NAD: No asignado por el Dev">NAD</span>
              </td>

              <!-- 10. HIGIENE / RUTA (sin truncar) -->
              <td class="px-2 py-2.5 text-center">
                <div class="inline-flex flex-col items-center gap-1 max-w-full">
                  <span
                    v-if="row.isOfficialSprintTask"
                    class="inline-flex items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[10px] leading-tight font-mono font-bold border border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  >
                    ✅ Oficial del Sprint
                  </span>
                  <div v-else class="flex flex-col items-center gap-0.5 max-w-full">
                    <span
                      class="inline-flex items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[10px] leading-tight font-mono font-bold border border-amber-500/50 bg-amber-500/15 text-amber-300"
                      :title="row.incongruenceLabel"
                    >
                      ⚠️ {{ row.incongruenceLabel || 'Inconclusa' }}
                    </span>
                    <span
                      v-if="row.clickupPath"
                      class="text-[9px] leading-tight font-mono text-slate-400 break-words max-w-full"
                      :title="'Ruta en ClickUp: ' + row.clickupPath"
                    >
                      📍 {{ row.clickupPath }}
                    </span>
                  </div>
                </div>
              </td>

              <!-- 11. CLICKUP -->
              <td class="px-1.5 py-2.5 text-right whitespace-nowrap">
                <a
                  :href="row.clickupUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center justify-center gap-1 rounded-lg border border-[#22D3EE]/40 bg-[#22D3EE]/10 px-1.5 py-1 text-[10px] font-sans font-bold text-[#22D3EE] hover:bg-[#22D3EE]/20 hover:text-white transition-colors"
                  title="Abrir en ClickUp"
                >
                  <span>Abrir ↗</span>
                </a>
              </td>
            </tr>

            <tr v-if="paginatedRows.length === 0">
              <td colspan="11" class="py-8 text-center text-slate-500">
                No se encontraron registros que coincidan con la búsqueda o el filtro activo.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Pie de Paginación -->
      <footer class="flex flex-col sm:flex-row items-center justify-between border-t border-white/[0.07] bg-black/40 px-5 py-3.5 text-xs font-mono text-slate-400 gap-4">
        <div class="text-slate-400 shrink-0">
          Mostrando <span class="font-bold text-white">{{ rangeStart }}-{{ rangeEnd }}</span> de <span class="font-bold text-white">{{ filteredRows.length }}</span> filas
        </div>

        <div class="flex items-center gap-1.5 flex-wrap justify-center">
          <button
            type="button"
            :disabled="currentPage <= 1"
            class="inline-flex h-7 items-center gap-1 rounded-md border border-slate-700/70 bg-[#0B0F17] px-2.5 text-xs font-mono text-slate-300 hover:border-slate-500 hover:text-white transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            @click="currentPage = Math.max(1, currentPage - 1)"
          >
            <span>&larr; Anterior</span>
          </button>

          <button
            v-for="page in visiblePageNumbers"
            :key="page"
            type="button"
            class="h-7 w-7 rounded-md text-xs font-mono font-bold transition-all cursor-pointer flex items-center justify-center"
            :class="[
              page === currentPage
                ? 'bg-[#22D3EE] text-black shadow-[0_0_12px_rgba(34,211,238,0.45)]'
                : 'border border-slate-700/70 bg-[#0B0F17] text-slate-300 hover:border-slate-500 hover:text-white'
            ]"
            @click="currentPage = page"
          >
            {{ page }}
          </button>

          <button
            type="button"
            :disabled="currentPage >= totalPages"
            class="inline-flex h-7 items-center gap-1 rounded-md border border-slate-700/70 bg-[#0B0F17] px-2.5 text-xs font-mono text-slate-300 hover:border-slate-500 hover:text-white transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            @click="currentPage = Math.min(totalPages, currentPage + 1)"
          >
            <span>Siguiente &rarr;</span>
          </button>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <span class="text-slate-400">Filas por página:</span>
          <div class="relative">
            <select
              v-model="rowsPerPage"
              class="h-7 rounded-md border border-slate-700/70 bg-[#0B0F17] pl-2.5 pr-6 text-xs text-white focus:border-[#22D3EE] focus:outline-none appearance-none cursor-pointer font-bold font-mono"
            >
              <option value="15" class="bg-[#0B0F17] text-[#F1F5F9]">15</option>
              <option value="30" class="bg-[#0B0F17] text-[#F1F5F9]">30</option>
              <option value="50" class="bg-[#0B0F17] text-[#F1F5F9]">50</option>
              <option value="100" class="bg-[#0B0F17] text-[#F1F5F9]">100</option>
            </select>
            <ChevronDown class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400" />
          </div>
        </div>
      </footer>
    </div>
  </section>
</template>

<style scoped>
select option {
  background-color: #0b0f17 !important;
  color: #f1f5f9 !important;
}
select option:hover,
select option:checked {
  background-color: #151b28 !important;
  color: #f1f5f9 !important;
}
</style>
