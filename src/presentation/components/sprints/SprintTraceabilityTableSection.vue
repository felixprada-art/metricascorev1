<script setup>
/**
 * ============================================================================
 * Subcomponente: SprintTraceabilityTableSection.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Grilla de Trazabilidad & Pruebas completa de alta fidelidad según diseño
 *   oficial ClickUp / EPIC. Incluye las 10 columnas y soporta hidratación
 *   reactiva directa desde `prunedRows` del CSV de ClickUp (incluyendo el
 *   indicador visual de tareas cuyo estado cambió durante el corte de viernes
 *   `statusChangedOnUpdate`).
 *   Paginación real interactiva y filtros dinámicos por desarrollador y tipo.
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
  ExternalLink
} from 'lucide-vue-next'
import {
  classifyClickUpTaskType,
  resolveClickUpStatusDescriptor
} from '../../../domain/schema/clickupStatusVocabulary.js'
import { parseClickUpDate } from '../../../domain/schema/dateResolutionPolicy.js'
import { extractTaskPlatform } from '../../../infrastructure/csv/CsvIngestionAdapter.js'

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
const selectedDevFilter = ref('all')
const selectedTypeFilter = ref('all')
const selectedHygieneFilter = ref('all') // 'all' | 'official' | 'incongruent'
const rowsPerPage = ref('15')
const currentPage = ref(1)
const sortAscending = ref(false)

const DEMO_ROWS = [
  {
    id: 'row-1',
    type: 'Épica',
    title: 'Epica INF-001: Implementación Kong Gate...',
    subtitle: '0 HU · 0 bugs',
    isNested: false,
    dev: '— Sin asignar',
    approver: '— Sin Aprobador',
    complexity: '-',
    status: 'RECHAZADO',
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '24/08/2026',
    endDate: '04/09/2026',
    prDate: 'dd/mm/aaaa',
    qaDate: 'dd/mm/aaaa',
    clickupUrl: 'https://app.clickup.com/t/inf-001'
  },
  {
    id: 'row-2',
    type: 'Épica',
    title: 'Epica INF-002: Dockerización del Monolito',
    subtitle: '0 HU · 0 bugs',
    isNested: false,
    dev: '— Sin asignar',
    approver: '— Sin Aprobador',
    complexity: '-',
    status: 'RECHAZADO',
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '24/08/2026',
    endDate: '04/09/2026',
    prDate: 'dd/mm/aaaa',
    qaDate: 'dd/mm/aaaa',
    clickupUrl: 'https://app.clickup.com/t/inf-002'
  },
  {
    id: 'row-3',
    type: 'Épica',
    title: 'Epica SAE-001: Adaptar SAE a Microservici...',
    subtitle: '2 HU · 0 bugs',
    isNested: false,
    dev: '— Sin asignar',
    approver: '— Sin Aprobador',
    complexity: '-',
    status: 'RECHAZADO',
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '07/09/2026',
    endDate: '30/09/2026',
    prDate: 'dd/mm/aaaa',
    qaDate: 'dd/mm/aaaa',
    clickupUrl: 'https://app.clickup.com/t/sae-001'
  },
  {
    id: 'row-4',
    type: 'HU',
    title: 'MS Monitoreo: Publicar eventos para Apr...',
    subtitle: '',
    isNested: true,
    dev: '— Sin asignar',
    approver: '— Sin Aprobador',
    complexity: '-',
    status: 'RECHAZADO',
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '07/09/2026',
    endDate: '30/09/2026',
    prDate: 'dd/mm/aaaa',
    qaDate: '22/09/2026',
    clickupUrl: 'https://app.clickup.com/t/hu-mon-01'
  },
  {
    id: 'row-6',
    type: 'Épica',
    title: 'Epica SUP-006: Extraer Servicio de Autenti...',
    subtitle: '1 HU · 0 bugs',
    isNested: false,
    dev: 'Mariannys Calzadilla',
    approver: '— Sin Aprobador',
    complexity: '-',
    status: 'RECHAZADO',
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '07/09/2026',
    endDate: '30/09/2026',
    prDate: 'dd/mm/aaaa',
    qaDate: '25/09/2026',
    clickupUrl: 'https://app.clickup.com/t/sup-006'
  },
  {
    id: 'row-8',
    type: 'Épica',
    title: 'Estabilización de MS desarrollados',
    subtitle: '1 HU · 6 bugs',
    isNested: false,
    dev: 'Rafael Rivero',
    approver: '— Sin Aprobador',
    complexity: '-',
    status: 'RECHAZADO',
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '24/08/2026',
    endDate: '30/09/2026',
    prDate: 'dd/mm/aaaa',
    qaDate: '18/09/2026',
    clickupUrl: 'https://app.clickup.com/t/ms-estab-01'
  }
]

function formatCellDate(rawVal) {
  const parsed = parseClickUpDate(rawVal)
  if (!parsed) return 'dd/mm/aaaa'
  const d = String(parsed.getDate()).padStart(2, '0')
  const m = String(parsed.getMonth() + 1).padStart(2, '0')
  const y = parsed.getFullYear()
  return `${d}/${m}/${y}`
}

function cleanActorCell(rawVal, fallback) {
  if (!rawVal) return fallback
  const text = Array.isArray(rawVal)
    ? rawVal.join(', ')
    : String(rawVal).replace(/[\[\]"]/g, '').trim()
  return text || fallback
}

function classifyRowType(row) {
  return classifyClickUpTaskType(row).shortLabel
}

function statusBadgeClass(statusLabel) {
  const stage = resolveClickUpStatusDescriptor(statusLabel)
  if (stage.isDeliveredToProduction) {
    return 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.2)]'
  }
  if (stage.isWaitingManualQaMove) {
    return 'border-sky-500/40 bg-sky-950/50 text-sky-300 shadow-[0_0_10px_rgba(56,189,248,0.2)]'
  }
  if (stage.isQaStage || stage.isInPrPipeline) {
    return 'border-cyan-500/40 bg-cyan-950/50 text-cyan-300 shadow-[0_0_10px_rgba(0,229,255,0.2)]'
  }
  if (stage.isInDevelopment || stage.isPaused) {
    return 'border-amber-500/40 bg-amber-950/50 text-amber-300 shadow-[0_0_10px_rgba(245,158,11,0.2)]'
  }
  if (stage.isRejected) {
    return 'border-rose-500/40 bg-rose-950/50 text-rose-300 shadow-[0_0_10px_rgba(244,63,94,0.2)]'
  }
  return 'border-slate-600/60 bg-slate-900/70 text-slate-300'
}

const sourceRows = computed(() => {
  if (props.hasRealData) {
    const validRows = Array.isArray(props.rows) ? props.rows.filter((r) => r && typeof r === 'object') : []
    return validRows.map((row, idx) => {
      const taskId = String(row?.['Task ID'] || '').trim()
      const type = classifyRowType(row)
      const parentId = String(row?.['Parent ID'] || '').trim()
      const status = String(row?.['Status'] || 'SIN ESTADO').trim().toUpperCase()
      return {
        id: taskId || `csv-row-${idx}`,
        taskId,
        type,
        title: String(row?.['Task Name'] || 'Tarea sin título').trim(),
        subtitle: taskId ? `ID #${taskId}` : '',
        parentEpicName: String(row?.parentEpicName || '').trim(),
        isNested: Boolean(parentId || row?.parentEpicId),
        dev: cleanActorCell(row?.['Assignee'], '— Sin asignar'),
        approver: cleanActorCell(row?.['Aprobador MR (users)'], '— Sin Aprobador'),
        complexity: String(row?.['Complejidad (drop down)'] || '-').trim() || '-',
        status,
        statusChangedOnUpdate: Boolean(row?.statusChangedOnUpdate),
        previousStatus: String(row?.previousStatus || '').trim().toUpperCase(),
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
        clickupUrl: taskId ? `https://app.clickup.com/t/90131576816/${taskId}` : 'https://app.clickup.com'
      }
    })
  }

  if (!props.isDemoActive) return []
  return DEMO_ROWS
})

const developerFilterOptions = computed(() => {
  // Mismo criterio que el resto del dashboard: integrantes de MAYOR a MENOR cantidad de tareas
  // (desempate alfabético). "Sin asignar" no es opción de filtro por integrante.
  const counts = new Map()
  for (const r of sourceRows.value) {
    if (r.dev && !r.dev.includes('Sin asignar')) {
      for (const token of r.dev.split(',')) {
        const clean = token.trim()
        if (clean) counts.set(clean, (counts.get(clean) || 0) + 1)
      }
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
    .map(([name]) => name)
})

const officialCount = computed(() => sourceRows.value.filter((r) => r.isOfficialSprintTask !== false).length)
const incongruentCount = computed(() => sourceRows.value.filter((r) => r.isOfficialSprintTask === false).length)

const headerCountsSubtitle = computed(() => {
  if (props.hasRealData) {
    const total = sourceRows.value.length
    const epics = sourceRows.value.filter((r) => r.type === 'Épica').length
    const hus = sourceRows.value.filter((r) => r.type === 'HU').length
    const tasks = sourceRows.value.filter((r) => r.type === 'Tarea').length
    const bugs = sourceRows.value.filter((r) => r.type === 'Bug').length
    const inc = incongruentCount.value
    return `${total} filas (${epics} épicas · ${hus} hu · ${tasks} tareas · ${bugs} bugs · ⚠️ ${inc} incongruencias)`
  }
  return props.isDemoActive ? '71 filas (12 épicas · 7 hu · 5 tareas · 47 bugs)' : '0 filas'
})

// Filtrado y ordenamiento reactivo de filas
const filteredRows = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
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
      selectedTypeFilter.value === 'all' ||
      r.type.toLowerCase() === selectedTypeFilter.value.toLowerCase()

    const matchesDev =
      selectedDevFilter.value === 'all' ||
      (selectedDevFilter.value === 'Sin asignar'
        ? r.dev.includes('Sin asignar')
        : r.dev.toLowerCase().includes(selectedDevFilter.value.toLowerCase()))

    const matchesHygiene =
      selectedHygieneFilter.value === 'all' ||
      (selectedHygieneFilter.value === 'official' && r.isOfficialSprintTask !== false) ||
      (selectedHygieneFilter.value === 'incongruent' && r.isOfficialSprintTask === false)

    return matchesSearch && matchesType && matchesDev && matchesHygiene
  })

  if (!sortAscending.value) return base
  return [...base].reverse()
})

watch([searchQuery, selectedDevFilter, selectedTypeFilter, selectedHygieneFilter, rowsPerPage], () => {
  currentPage.value = 1
})

// Aislamiento total entre cargas de sprints: reiniciar filtros cada vez que cambien las filas del CSV
watch(
  () => props.rows,
  () => {
    selectedDevFilter.value = 'all'
    selectedTypeFilter.value = 'all'
    selectedHygieneFilter.value = 'all'
    searchQuery.value = ''
    currentPage.value = 1
  }
)

// Si cambian las opciones de desarrolladores y el seleccionado no existe en el nuevo corte, resetear a 'all'
watch(developerFilterOptions, (options) => {
  if (
    selectedDevFilter.value !== 'all' &&
    selectedDevFilter.value !== 'Sin asignar' &&
    !options.includes(selectedDevFilter.value)
  ) {
    selectedDevFilter.value = 'all'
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
  return Math.min(filteredRows.value.length, currentPage.value * (Number(rowsPerPage.value) || 15))
})
</script>

<template>
  <section class="space-y-4">
    <!-- Encabezado y Subtítulo -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between border-b border-white/5 pb-2 gap-2">
      <div class="flex items-center gap-2">
        <Table class="h-4 w-4 text-[#00E5FF]" />
        <h3 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-300">
          GRILLA DE TRAZABILIDAD & PRUEBAS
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
        :class="selectedHygieneFilter === 'all'
          ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF] shadow-[0_0_10px_rgba(0,229,255,0.2)]'
          : 'border-white/10 bg-white/5 text-slate-400 hover:text-white hover:bg-white/10'"
        @click="selectedHygieneFilter = 'all'"
      >
        <span>Todas</span>
        <span class="rounded-full px-1.5 py-0.2 text-[10px] bg-black/40">{{ sourceRows.length }}</span>
      </button>

      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer"
        :class="selectedHygieneFilter === 'official'
          ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.25)]'
          : 'border-white/10 bg-white/5 text-slate-400 hover:text-emerald-300 hover:bg-white/10'"
        @click="selectedHygieneFilter = 'official'"
      >
        <span>✅ Solo Oficiales del Sprint</span>
        <span class="rounded-full px-1.5 py-0.2 text-[10px] bg-black/40 text-emerald-400">{{ officialCount }}</span>
      </button>

      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer"
        :class="selectedHygieneFilter === 'incongruent'
          ? 'border-amber-500/60 bg-amber-500/20 text-amber-300 shadow-[0_0_10px_rgba(245,158,11,0.25)]'
          : 'border-white/10 bg-white/5 text-slate-400 hover:text-amber-300 hover:bg-white/10'"
        @click="selectedHygieneFilter = 'incongruent'"
      >
        <span>⚠️ Solo Inconclusas / Con Incongruencia</span>
        <span class="rounded-full px-1.5 py-0.2 text-[10px] bg-black/40 text-amber-400">{{ incongruentCount }}</span>
      </button>
    </div>

    <!-- Barra de Controles Responsive con Flex-Wrap -->
    <div class="rounded-2xl border border-white/10 bg-[#171a22]/90 p-4 backdrop-blur-xl shadow-lg flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 flex-wrap">
      <!-- Buscador Reactivo -->
      <div class="relative flex-1 min-w-[240px]">
        <Search class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Buscar Task ID, historia, épica, dev, estado..."
          class="h-10 w-full rounded-xl border border-white/10 bg-black/30 pl-10 pr-4 text-xs font-mono text-white placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none focus:ring-1 focus:ring-[#00E5FF]"
        />
      </div>

      <!-- Selectores de Filtro y Orden -->
      <div class="flex items-center gap-2 flex-wrap">
        <select
          v-model="selectedDevFilter"
          class="h-10 rounded-xl border border-white/10 bg-[#12151d] px-3 text-xs font-mono text-white focus:border-[#00E5FF] focus:outline-none focus:ring-1 focus:ring-[#00E5FF] cursor-pointer shadow-inner"
        >
          <option value="all" class="bg-[#161a23] text-white py-1.5">Todos los desarrolladores</option>
          <option v-for="devOpt in developerFilterOptions" :key="devOpt" :value="devOpt" class="bg-[#161a23] text-white py-1.5">
            {{ devOpt }}
          </option>
          <option value="Sin asignar" class="bg-[#161a23] text-white py-1.5">Sin asignar</option>
        </select>

        <select
          v-model="selectedTypeFilter"
          class="h-10 rounded-xl border border-white/10 bg-[#12151d] px-3 text-xs font-mono text-white focus:border-[#00E5FF] focus:outline-none focus:ring-1 focus:ring-[#00E5FF] cursor-pointer shadow-inner"
        >
          <option value="all" class="bg-[#161a23] text-white py-1.5">Todos los tipos</option>
          <option value="Épica" class="bg-[#161a23] text-white py-1.5">Épicas</option>
          <option value="HU" class="bg-[#161a23] text-white py-1.5">Historias (HU)</option>
          <option value="Tarea" class="bg-[#161a23] text-white py-1.5">Tareas generales</option>
          <option value="Bug" class="bg-[#161a23] text-white py-1.5">Bugs / Errores</option>
        </select>

        <button
          type="button"
          class="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 text-xs font-mono font-semibold text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
          @click="sortAscending = !sortAscending"
        >
          <ArrowUpDown class="h-3.5 w-3.5 text-cyan-400" />
          <span>{{ sortAscending ? '↑ Orden Invertido' : '↓ Orden Original CSV' }}</span>
        </button>
      </div>
    </div>

    <!-- Tabla Responsive con las 10 Columnas Oficiales -->
    <div class="rounded-2xl border border-white/10 bg-[#171a22]/90 backdrop-blur-xl shadow-xl overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="border-b border-white/10 bg-black/40 text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <th class="px-3 py-3">ÉPICA > HISTORIA (HU) > BUG</th>
              <th class="px-2 py-3 text-center">DEV</th>
              <th class="px-2 py-3 text-center">APROBADOR PR</th>
              <th class="px-1.5 py-3 text-center">COMPLEJIDAD</th>
              <th class="px-2 py-3 text-center">ESTADO ↓</th>
              <th class="px-1.5 py-3 text-center">INICIO</th>
              <th class="px-1.5 py-3 text-center">FIN</th>
              <th class="px-1.5 py-3 text-center">FECHA PR</th>
              <th class="px-1.5 py-3 text-center">FECHA QA</th>
              <th class="px-2 py-3 text-center">HIGIENE / RUTA CLICKUP</th>
              <th class="px-3 py-3 text-right">CLICKUP</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-white/5 text-xs font-mono">
            <tr
              v-for="row in paginatedRows"
              :key="row.id"
              class="hover:bg-white/[0.03] transition-colors"
            >
              <!-- 1. Columna Épica > Historia (HU) > Bug -->
              <td class="px-3 py-2.5">
                <div class="flex items-start gap-2">
                  <CornerDownRight
                    v-if="row.isNested"
                    class="h-3.5 w-3.5 text-slate-500 ml-1 mt-0.5 shrink-0"
                  />

                  <span
                    class="inline-flex items-center gap-1 shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase border mt-0.5"
                    :class="[
                      row.type === 'Épica'
                        ? 'border-cyan-400/40 bg-cyan-400/10 text-cyan-300'
                        : row.type === 'Bug'
                          ? 'border-rose-400/40 bg-rose-400/10 text-rose-300'
                          : row.type === 'Tarea'
                            ? 'border-[#BBF900]/40 bg-[#BBF900]/10 text-[#BBF900]'
                            : 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                    ]"
                  >
                    <Folder v-if="row.type === 'Épica'" class="h-2.5 w-2.5 fill-cyan-400/20" />
                    {{ row.type }}
                  </span>

                  <div class="min-w-0 flex-1">
                    <a
                      v-if="row.clickupUrl"
                      :href="row.clickupUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="font-medium text-white hover:text-[#00E5FF] hover:underline truncate max-w-[260px] lg:max-w-[360px] block transition text-xs"
                      :title="'Abrir en ClickUp: ' + row.title"
                    >
                      {{ row.title }}
                    </a>
                    <p v-else class="font-medium text-white truncate max-w-[260px] lg:max-w-[360px] text-xs" :title="row.title">
                      {{ row.title }}
                    </p>
                    <div class="flex items-center gap-1.5 flex-wrap mt-0.5">
                      <a
                        v-if="row.taskId"
                        :href="row.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-[10px] text-[#00E5FF] hover:underline font-mono inline-flex items-center gap-0.5"
                        title="Abrir ticket en ClickUp"
                      >
                        <span>#{{ row.taskId }}</span>
                        <ExternalLink class="h-2.5 w-2.5 opacity-60" />
                      </a>
                      <p v-else-if="row.subtitle" class="text-[10px] text-slate-500 font-mono">
                        {{ row.subtitle }}
                      </p>

                      <!-- Badge visible de Plataforma -->
                      <template v-if="row.platform">
                        <span
                          v-if="row.platform === 'Android' || row.platform === 'Android & iOS'"
                          class="inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-[#BBF900]/40 bg-[#BBF900]/10 text-[#BBF900]"
                          title="Plataforma: Android"
                        >
                          <span class="h-1 w-1 rounded-full bg-[#BBF900]" />
                          Android
                        </span>
                        <span
                          v-if="row.platform === 'iOS' || row.platform === 'Android & iOS'"
                          class="inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF]"
                          title="Plataforma: iOS"
                        >
                          <span class="h-1 w-1 rounded-full bg-[#00E5FF]" />
                          iOS
                        </span>
                        <span
                          v-if="row.platform === 'SAE'"
                          class="inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-amber-500/40 bg-amber-500/10 text-amber-300"
                          title="Plataforma: SAE / Backoffice"
                        >
                          <span class="h-1 w-1 rounded-full bg-amber-400" />
                          SAE
                        </span>
                      </template>

                      <!-- Badge visible de Versión de la App para Bugs -->
                      <template v-if="row.versionLabel">
                        <span
                          v-for="(v, vIdx) in (row.appVersions?.length ? row.appVersions : [row.versionLabel])"
                          :key="vIdx"
                          class="inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-cyan-400/40 bg-cyan-400/10 text-cyan-300"
                          :title="'Versión de la App: ' + v"
                        >
                          🏷️ {{ v }}
                        </span>
                      </template>

                      <span v-if="row.parentEpicName" class="text-[9.5px] font-mono text-cyan-400/90 truncate max-w-[160px]" :title="'Contenedor: ' + row.parentEpicName">
                        📁 {{ row.parentEpicName }}
                      </span>
                    </div>
                  </div>
                </div>
              </td>

              <!-- 2. Columna DEV -->
              <td class="px-2 py-2.5 whitespace-nowrap text-center">
                <div class="inline-flex items-center justify-center gap-1 rounded-md border border-white/10 bg-black/40 px-2 py-0.5 text-slate-300 text-[11px]" :title="row.dev">
                  <span class="truncate max-w-[110px]">{{ row.dev }}</span>
                </div>
              </td>

              <!-- 3. Columna APROBADOR PR -->
              <td class="px-2 py-2.5 whitespace-nowrap text-center">
                <div class="inline-flex items-center justify-center gap-1 rounded-md border border-white/10 bg-black/40 px-2 py-0.5 text-slate-300 text-[11px]" :title="row.approver">
                  <span class="truncate max-w-[110px]">{{ row.approver }}</span>
                </div>
              </td>

              <!-- 4. Columna COMPLEJIDAD -->
              <td class="px-1.5 py-2.5 text-center text-slate-300 font-bold text-xs">
                {{ row.complexity }}
              </td>

              <!-- 5. Columna ESTADO (con auditoría de cambio de estado en corte viernes) -->
              <td class="px-2 py-2.5 text-center whitespace-nowrap">
                <div class="inline-flex flex-col items-center gap-0.5">
                  <span
                    class="inline-flex items-center justify-center rounded border px-2 py-0.5 text-[10px] font-bold"
                    :class="statusBadgeClass(row.status)"
                  >
                    {{ row.status }}
                  </span>
                  <span
                    v-if="row.statusChangedOnUpdate && row.previousStatus"
                    class="text-[9px] text-[#BBF900] font-mono"
                    :title="`Cambió desde ${row.previousStatus}`"
                  >
                    &larr; {{ row.previousStatus }}
                  </span>
                </div>
              </td>

              <!-- 6. Columna INICIO -->
              <td class="px-1.5 py-2.5 text-center text-slate-300 whitespace-nowrap text-[10.5px]">
                {{ row.startDate }}
              </td>

              <!-- 7. Columna FIN -->
              <td class="px-1.5 py-2.5 text-center text-slate-300 whitespace-nowrap text-[10.5px]">
                {{ row.endDate }}
              </td>

              <!-- 8. Columna FECHA PR -->
              <td class="px-1.5 py-2.5 text-center text-slate-400 whitespace-nowrap text-[10.5px]">
                {{ row.prDate }}
              </td>

              <!-- 9. Columna FECHA QA -->
              <td class="px-1.5 py-2.5 text-center whitespace-nowrap text-[10.5px]" :class="row.qaDate === 'dd/mm/aaaa' ? 'text-slate-500' : 'text-slate-300'">
                {{ row.qaDate }}
              </td>

              <!-- Columna HIGIENE / RUTA CLICKUP -->
              <td class="px-2 py-2.5 text-center whitespace-nowrap">
                <div class="inline-flex flex-col items-center gap-1">
                  <span
                    v-if="row.isOfficialSprintTask"
                    class="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-mono font-bold border border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                    title="Tarea oficial dentro del alcance del sprint"
                  >
                    <span>✅ Oficial del Sprint</span>
                  </span>
                  <div v-else class="flex flex-col items-center gap-0.5">
                    <span
                      class="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-mono font-bold border border-amber-500/50 bg-amber-500/15 text-amber-300"
                      :title="row.incongruenceLabel"
                    >
                      <span>⚠️ {{ row.incongruenceLabel || 'Inconclusa' }}</span>
                    </span>
                    <span
                      v-if="row.clickupPath"
                      class="text-[9px] font-mono text-slate-400 max-w-[140px] truncate"
                      :title="'Ruta en ClickUp: ' + row.clickupPath"
                    >
                      📍 {{ row.clickupPath }}
                    </span>
                  </div>
                </div>
              </td>

              <!-- 10. Columna CLICKUP -->
              <td class="px-3 py-2.5 text-right whitespace-nowrap">
                <a
                  :href="row.clickupUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 text-[11px] font-mono text-[#00E5FF] hover:underline hover:text-cyan-200 transition-colors"
                >
                  <span>{{ row.taskId ? `#${row.taskId}` : 'https://...' }}</span>
                  <ExternalLink class="h-3 w-3" />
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

      <!-- Pie de Paginación Numérico Homologado -->
      <footer class="flex flex-col sm:flex-row items-center justify-between border-t border-white/10 bg-black/40 px-5 py-3.5 text-xs font-mono text-slate-400 gap-4">
        <div class="text-slate-400 shrink-0">
          Mostrando <span class="font-bold text-white">{{ rangeStart }}-{{ rangeEnd }}</span> de <span class="font-bold text-white">{{ filteredRows.length }}</span> filas
        </div>

        <div class="flex items-center gap-1.5 flex-wrap justify-center">
          <button
            type="button"
            :disabled="currentPage <= 1"
            class="inline-flex h-7 items-center gap-1 rounded-md border border-slate-700/70 bg-[#161a23] px-2.5 text-xs font-mono text-slate-300 hover:border-slate-500 hover:text-white transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
                ? 'bg-[#00E5FF] text-black shadow-[0_0_12px_rgba(0,229,255,0.45)]'
                : 'border border-slate-700/70 bg-[#161a23] text-slate-300 hover:border-slate-500 hover:text-white'
            ]"
            @click="currentPage = page"
          >
            {{ page }}
          </button>

          <button
            type="button"
            :disabled="currentPage >= totalPages"
            class="inline-flex h-7 items-center gap-1 rounded-md border border-slate-700/70 bg-[#161a23] px-2.5 text-xs font-mono text-slate-300 hover:border-slate-500 hover:text-white transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
              class="h-7 rounded-md border border-slate-700/70 bg-[#12151d] pl-2.5 pr-6 text-xs text-white focus:border-[#00E5FF] focus:outline-none appearance-none cursor-pointer font-bold font-mono"
            >
              <option value="15" class="bg-[#161a23] text-white">15</option>
              <option value="30" class="bg-[#161a23] text-white">30</option>
              <option value="50" class="bg-[#161a23] text-white">50</option>
              <option value="100" class="bg-[#161a23] text-white">100</option>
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
  background-color: #161a23 !important;
  color: #ffffff !important;
}
select option:hover,
select option:checked {
  background-color: #1e2430 !important;
  color: #00E5FF !important;
}
</style>
