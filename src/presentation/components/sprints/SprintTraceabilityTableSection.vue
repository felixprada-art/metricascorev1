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
  ExternalLink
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
const rowsPerPage = ref('15')
const currentPage = ref(1)
const sortAscending = ref(false)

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
    approver: '— Sin Aprobador',
    complexity: '-',
    status: 'RECHAZADO',
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '24/08/2026',
    endDate: '04/09/2026',
    prDate: 'dd/mm/aaaa',
    qaDate: 'dd/mm/aaaa',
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
    approver: '— Sin Aprobador',
    complexity: '-',
    status: 'RECHAZADO',
    statusChangedOnUpdate: false,
    previousStatus: '',
    startDate: '07/09/2026',
    endDate: '30/09/2026',
    prDate: 'dd/mm/aaaa',
    qaDate: '25/09/2026',
    isOfficialSprintTask: true,
    clickupUrl: 'https://app.clickup.com/t/sup-006'
  }
]

function formatCellDate(rawVal) {
  const parsed = parseClickUpDate(stripOrdinalDateSuffixes(rawVal))
  if (!parsed) return 'dd/mm/aaaa'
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
    const validRows = Array.isArray(props.rows)
      ? props.rows.filter((r) => r && typeof r === 'object')
      : []
    return validRows.map((row, idx) => {
      const taskId = String(row?.['Task ID'] || '').trim()
      const type = classifyRowType(row)
      const parentId = String(row?.['Parent ID'] || '').trim()
      const status = String(row?.['Status'] || 'SIN ESTADO')
        .trim()
        .toUpperCase()

      const assignees = parseHomologatedAssignees(row)
      const mrApprover = parseGenericUserField(
        row?.['Aprobador MR (users)'],
        '— Sin Aprobador'
      )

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
        approver: mrApprover.fullLabel,
        approverPrimary: mrApprover.primary,
        approverExtraCount: mrApprover.extraCount,
        complexity: String(row?.['Complejidad (drop down)'] || '-').trim() || '-',
        status,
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
        qaDate: formatCellDate(row?.['Date Done'] || row?.['Date Closed'] || row?.['Due Date']),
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

    return matchesSearch && matchesType && matchesDev && matchesHygiene
  })

  if (!sortAscending.value) return base
  return [...base].reverse()
})

watch(
  [searchQuery, selectedDevFilter, selectedTypeFilter, selectedHygieneFilter, rowsPerPage],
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
    searchQuery.value = ''
    currentPage.value = 1
  }
)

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
        <Table class="h-4 w-4 text-[#00E5FF]" />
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
            ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF] shadow-[0_0_10px_rgba(0,229,255,0.2)]'
            : 'border-white/10 bg-white/5 text-slate-400 hover:text-white hover:bg-white/10'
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
            : 'border-white/10 bg-white/5 text-slate-400 hover:text-emerald-300 hover:bg-white/10'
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
            : 'border-white/10 bg-white/5 text-slate-400 hover:text-amber-300 hover:bg-white/10'
        "
        @click="selectedHygieneFilter = 'incongruent'"
      >
        <span>⚠️ Solo Inconclusas / Con Incongruencia</span>
        <span class="rounded-full px-1.5 py-0.2 text-[10px] bg-black/40 text-amber-400">{{ incongruentCount }}</span>
      </button>
    </div>

    <!-- Barra de Controles Responsive -->
    <div class="rounded-2xl border border-white/10 bg-[#171a22]/90 p-4 backdrop-blur-xl shadow-lg flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 flex-wrap">
      <div class="relative flex-1 min-w-[240px]">
        <Search class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Buscar Task ID, historia, épica, responsable, estado..."
          class="h-10 w-full rounded-xl border border-white/10 bg-black/30 pl-10 pr-4 text-xs font-mono text-white placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none focus:ring-1 focus:ring-[#00E5FF]"
        />
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <select
          v-model="selectedDevFilter"
          class="h-10 rounded-xl border border-white/10 bg-[#12151d] px-3 text-xs font-mono text-white focus:border-[#00E5FF] focus:outline-none focus:ring-1 focus:ring-[#00E5FF] cursor-pointer shadow-inner"
        >
          <option value="ALL" class="bg-[#161a23] text-white py-1.5">Todos los desarrolladores</option>
          <option
            v-for="devOpt in developerFilterOptions"
            :key="devOpt"
            :value="devOpt"
            class="bg-[#161a23] text-white py-1.5"
          >
            {{ devOpt }}
          </option>
          <option value="Sin responsable" class="bg-[#161a23] text-white py-1.5">Sin responsable</option>
        </select>

        <select
          v-model="selectedTypeFilter"
          class="h-10 rounded-xl border border-white/10 bg-[#12151d] px-3 text-xs font-mono text-white focus:border-[#00E5FF] focus:outline-none focus:ring-1 focus:ring-[#00E5FF] cursor-pointer shadow-inner"
        >
          <option value="ALL" class="bg-[#161a23] text-white py-1.5">Todos los tipos</option>
          <option
            v-for="typeOpt in AGILE_TASK_TYPE_OPTIONS"
            :key="typeOpt"
            :value="typeOpt"
            class="bg-[#161a23] text-white py-1.5"
          >
            {{ typeOpt }}
          </option>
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

    <!-- Tabla Responsive -->
    <div class="rounded-2xl border border-white/10 bg-[#171a22]/90 backdrop-blur-xl shadow-xl overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="border-b border-white/10 bg-black/40 text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <th class="px-3 py-3">ÉPICA &gt; HISTORIA (HU) &gt; BUG</th>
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
              <!-- 1. Épica > Historia (HU) > Bug -->
              <td class="px-3 py-2.5">
                <div class="flex items-start gap-2">
                  <CornerDownRight
                    v-if="row.isNested"
                    class="h-3.5 w-3.5 text-slate-500 ml-1 mt-0.5 shrink-0"
                  />

                  <span
                    class="inline-flex items-center gap-1 shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase border mt-0.5"
                    :class="[
                      row.type === 'Épica / Hito'
                        ? 'border-amber-400/40 bg-amber-400/10 text-amber-300'
                        : row.type === 'Bug / Error'
                          ? 'border-rose-400/40 bg-rose-400/10 text-rose-300'
                          : row.type === 'Tarea Técnica'
                            ? 'border-[#BBF900]/40 bg-[#BBF900]/10 text-[#BBF900]'
                            : 'border-cyan-400/40 bg-cyan-400/10 text-cyan-300'
                    ]"
                  >
                    <Folder v-if="row.type === 'Épica / Hito'" class="h-2.5 w-2.5 fill-amber-400/20" />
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

                      <template v-if="row.platform">
                        <span
                          v-if="row.platform === 'Android' || row.platform === 'Android & iOS'"
                          class="inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-[#BBF900]/40 bg-[#BBF900]/10 text-[#BBF900]"
                        >
                          <span class="h-1 w-1 rounded-full bg-[#BBF900]" />
                          Android
                        </span>
                        <span
                          v-if="row.platform === 'iOS' || row.platform === 'Android & iOS'"
                          class="inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[9px] font-mono font-bold border border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF]"
                        >
                          <span class="h-1 w-1 rounded-full bg-[#00E5FF]" />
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

                      <span v-if="row.parentEpicName" class="text-[9.5px] font-mono text-cyan-400/90 truncate max-w-[160px]" :title="'Contenedor: ' + row.parentEpicName">
                        📁 {{ row.parentEpicName }}
                      </span>
                    </div>
                  </div>
                </div>
              </td>

              <!-- 2. Columna DEV (Primer responsable capitalizado + badge compacto +N) -->
              <td class="px-2 py-2.5 whitespace-nowrap text-center">
                <div
                  class="inline-flex items-center justify-center gap-1 rounded-md border px-2 py-0.5 text-[11px]"
                  :class="
                    row.isUnassigned
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 font-bold'
                      : 'border-white/10 bg-black/40 text-slate-200'
                  "
                  :title="row.dev"
                >
                  <span class="truncate max-w-[115px]">{{ row.devPrimary }}</span>
                  <span
                    v-if="row.devExtraCount > 0"
                    class="rounded-full border border-[#00E5FF]/40 bg-[#00E5FF]/15 px-1.5 py-0.2 text-[9.5px] font-bold text-[#00E5FF]"
                    :title="`Co-asignados: ${row.dev}`"
                  >
                    +{{ row.devExtraCount }}
                  </span>
                </div>
              </td>

              <!-- 3. Columna APROBADOR PR -->
              <td class="px-2 py-2.5 whitespace-nowrap text-center">
                <div
                  class="inline-flex items-center justify-center gap-1 rounded-md border border-white/10 bg-black/40 px-2 py-0.5 text-slate-300 text-[11px]"
                  :title="row.approver"
                >
                  <span class="truncate max-w-[115px]">{{ row.approverPrimary || row.approver }}</span>
                  <span
                    v-if="row.approverExtraCount > 0"
                    class="rounded-full border border-white/20 bg-white/10 px-1 py-0.2 text-[9px] font-bold text-slate-200"
                  >
                    +{{ row.approverExtraCount }}
                  </span>
                </div>
              </td>

              <!-- 4. Columna COMPLEJIDAD -->
              <td class="px-1.5 py-2.5 text-center text-slate-300 font-bold text-xs">
                {{ row.complexity }}
              </td>

              <!-- 5. Columna ESTADO -->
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
              <td
                class="px-1.5 py-2.5 text-center whitespace-nowrap text-[10.5px]"
                :class="row.qaDate === 'dd/mm/aaaa' ? 'text-slate-500' : 'text-slate-300'"
              >
                {{ row.qaDate }}
              </td>

              <!-- 10. Columna HIGIENE / RUTA CLICKUP -->
              <td class="px-2 py-2.5 text-center whitespace-nowrap">
                <div class="inline-flex flex-col items-center gap-1">
                  <span
                    v-if="row.isOfficialSprintTask"
                    class="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-mono font-bold border border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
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

              <!-- 11. Columna CLICKUP -->
              <td class="px-3 py-2.5 text-right whitespace-nowrap">
                <a
                  :href="row.clickupUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 text-[11px] font-mono text-[#00E5FF] hover:underline hover:text-cyan-200 transition-colors"
                >
                  <span>{{ row.taskId ? `#${row.taskId}` : 'Abrir' }}</span>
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

      <!-- Pie de Paginación -->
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
