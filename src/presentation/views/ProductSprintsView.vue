<script setup>
/**
 * ============================================================================
 * Vista: ProductSprintsView.vue (Nivel 2 de Navegación)
 * Capa: Presentation / Views
 * Descripción:
 *   Gestión y Selección Dinámica de Sprints por Producto del Portafolio EPIC.
 *   - Creación y edición reactiva de Sprints mediante SprintModal.
 *   - Estructura en 3 columnas horizontales por tarjeta de sprint.
 *   - Doble spinner bicolor (#BEF264 / #22D3EE) con transición de 1700ms.
 *   - Conexión al Dashboard de KPIs del Sprint (Nivel 3).
 * ============================================================================
 */

import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute, useRouter, RouterLink, onBeforeRouteLeave } from 'vue-router'
import {
  Layers,
  ArrowRight,
  Search,
  Plus,
  Calendar,
  Menu,
  Sparkles,
  Settings,
  Clock,
  Check,
  CheckCircle2,
  BookmarkCheck,
  AlertCircle,
  GripVertical,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Download,
  BarChart3,
  Loader2,
  Info,
  X
} from 'lucide-vue-next'
import { usePortfolioStore } from '../stores/portfolioStore.js'
import { useAreasStore } from '../stores/areasStore.js'
import { useSprintsStore } from '../stores/sprintsStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import {
  CSV_EXPORT_MODES,
  formatSprintCsvBadgeText,
  resolveStrictCsvExportMode
} from '../../infrastructure/csv/csvIngestionValidator.js'
import MainLayout from '../layouts/MainLayout.vue'
import NeonTransitionSpinner from '../components/NeonTransitionSpinner.vue'
import SprintModal from '../components/SprintModal.vue'
import MultiSprintComparisonModal from '../components/MultiSprintComparisonModal.vue'
import EpicCopilotAgent from '../components/EpicCopilotAgent.vue'
import SprintParityLabModal from '../components/SprintParityLabModal.vue'
import SprintParityVerdictModal from '../components/SprintParityVerdictModal.vue'
import AreaAlertModal from '../components/AreaAlertModal.vue'
import RestrictedActionModal from '../components/RestrictedActionModal.vue'
import AppBreadcrumbBar from '../components/AppBreadcrumbBar.vue'
import {
  findAndCompareTwinSprintReadOnly,
  orderPairSoloVisiblesFirst
} from '../../utils/sprintParityComparator.js'
import {
  isAppWebContext,
  consolidateAppWebMonthlyHours,
  consolidateAppWebMultiSprintComparison
} from '../../application/metrics/appWebHoursConsolidator.js'
import {
  exportAppWebMonthlyAuditToExcel,
  exportAppWebMonthlyAuditToPdf
} from '../utils/appWebMonthlyAuditExporter.js'
import CsvSchemaBadge from '../components/CsvSchemaBadge.vue'
import {
  formatCleanSprintTitle,
  resolveSprintExecutiveCutBadge,
  resolveSprintCsvBadgeData,
  buildSprintIdentitySignature,
  buildSprintParityGroupKey,
  groupSprintsByParity
} from '../../application/utils/sprintTitleFormatter.js'
import epicLogo from '@/assets/epic-logo.png'

const route = useRoute()
const router = useRouter()

const portfolioStore = usePortfolioStore()
const areasStore = useAreasStore()
const sprintsStore = useSprintsStore()
const usersStore = useUsersStore()
const schemaStore = useSchemaCatalogStore()
const metricsStore = useDynamicMetricsStore()

const {
  selectedSprintIdsForComparison,
  multiSprintComparisonSummary,
  isMultiSprintModalOpen,
  isComputingMultiSprint
} = storeToRefs(metricsStore)

const isMobileMenuOpen = ref(false)
const isTransitioning = ref(true)
const activeTab = ref('all')
const sprintSearchQuery = ref('')

const productId = computed(() => String(route.params.productId ?? '').trim())

// Resuelve dinámicamente el proyecto seleccionado desde el store del portafolio
const currentProject = computed(() => {
  const found = portfolioStore.projects.find((p) => p.id === productId.value)
  if (found) return found

  const cleanFallbackName = productId.value
    .replace(/^squad-/, '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (l) => l.toUpperCase())

  return {
    id: productId.value,
    name: cleanFallbackName || 'Proyecto Seleccionado',
    code: '001',
    tag: 'ARQUITECTURA CORE & SERVICIOS DISTRIBUIDOS',
    description: 'Espacio de trabajo del producto',
    active: true,
    isDefault: false
  }
})

// Clave técnica estilo Jira / DevOps (ej: KEY: #001)
const projectJiraKey = computed(() => {
  if (currentProject.value?.code) {
    return `KEY: #${currentProject.value.code}`
  }
  const cleanId = productId.value.replace(/^squad-/, '').toUpperCase()
  return `KEY: ${cleanId || 'PRJ-001'}`
})

// Sprints pertenecientes a este producto ordenados por sortIndex si fueron reordenados o fecha de creación
const productSprints = computed(() => {
  const list = sprintsStore.getSprintsByProduct(productId.value)
  return [...list].sort((a, b) => {
    const hasSortA = typeof a.sortIndex === 'number' && Number.isFinite(a.sortIndex)
    const hasSortB = typeof b.sortIndex === 'number' && Number.isFinite(b.sortIndex)
    if (hasSortA && hasSortB && a.sortIndex !== b.sortIndex) {
      return a.sortIndex - b.sortIndex
    }
    if (hasSortA !== hasSortB) {
      return hasSortA ? 1 : -1
    }
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0
    if (timeB !== timeA) return timeB - timeA
    return String(b.id || '').localeCompare(String(a.id || ''))
  })
})

// Alias reactivo para control condicional estricto de Empty State vs botón superior
const sprints = productSprints

// Candado estricto: el consolidado mensual de horas aplica ÚNICAMENTE para App Web (ID 004)
const isAppWebProduct = computed(() =>
  isAppWebContext({
    productId: productId.value,
    squadId: productId.value,
    squadName: currentProject.value?.name,
    code: currentProject.value?.code,
    id: currentProject.value?.id
  })
)

const monthlyHoursConsolidation = computed(() => {
  if (!isAppWebProduct.value || productSprints.value.length === 0) {
    return {
      isAppWeb: false,
      months: [],
      latestMonthKey: '',
      byMonthKey: new Map()
    }
  }
  // Seguimiento reactivo sobre datasets hidratados y lista de Sprints de App Web
  void schemaStore.sprintsDatasetMap
  return consolidateAppWebMonthlyHours({
    sprints: productSprints.value,
    schemaStore,
    productId: productId.value,
    squadName: currentProject.value?.name
  })
})

const sortedConsolidatedMonths = computed(() =>
  [...(monthlyHoursConsolidation.value.months || [])].sort((a, b) =>
    String(b.monthKey || '').localeCompare(String(a.monthKey || ''))
  )
)

const selectedConsolidatedMonthKey = ref('')
const hasManualConsolidatedMonthSelection = ref(false)

watch(
  () => productSprints.value.length,
  () => {
    hasManualConsolidatedMonthSelection.value = false
  }
)

watch(
  () => [
    productId.value,
    monthlyHoursConsolidation.value.latestMonthKey,
    sortedConsolidatedMonths.value
  ],
  () => {
    const months = sortedConsolidatedMonths.value
    if (months.length === 0) {
      selectedConsolidatedMonthKey.value = ''
      return
    }
    const stillValid = months.some((m) => m.monthKey === selectedConsolidatedMonthKey.value)
    if (!hasManualConsolidatedMonthSelection.value || !stillValid) {
      selectedConsolidatedMonthKey.value = months[0].monthKey
    }
  },
  { immediate: true }
)

const activeMonthlySummary = computed(() => {
  if (!isAppWebProduct.value || productSprints.value.length === 0) return null
  const months = sortedConsolidatedMonths.value
  if (months.length === 0) return null
  return (
    monthlyHoursConsolidation.value.byMonthKey.get(selectedConsolidatedMonthKey.value) ||
    months[0] ||
    null
  )
})

const activeMonthlyDevelopersWithHours = computed(() => {
  const devs = activeMonthlySummary.value?.byDeveloper || []
  const withHours = devs.filter((d) => d.netHoursMs > 0)
  return withHours.length > 0 ? withHours : devs
})

const isMonthlyAuditModalOpen = ref(false)
const monthlyAuditSearch = ref('')
const monthlyAuditDeveloperFilter = ref(null)
const lockedMonthlyDeveloper = ref(null)

// Estado único de Tooltips Ejecutivos Fijables (Hover + Clic "📌 Fijo en pantalla") en vista de Sprints
const hoveredTipId = ref(null)
const pinnedTipId = ref(null)

function isTipOpen(tipId) {
  return pinnedTipId.value === tipId || hoveredTipId.value === tipId
}

function isTipPinned(tipId) {
  return pinnedTipId.value === tipId
}

function onTipMouseEnter(tipId) {
  hoveredTipId.value = tipId
}

function onTipMouseLeave(tipId) {
  if (hoveredTipId.value === tipId) {
    hoveredTipId.value = null
  }
}

function toggleTipPin(tipId) {
  if (pinnedTipId.value === tipId) {
    pinnedTipId.value = null
    hoveredTipId.value = null
  } else {
    pinnedTipId.value = tipId
    hoveredTipId.value = tipId
  }
}

function closeTip(tipId) {
  if (pinnedTipId.value === tipId) {
    pinnedTipId.value = null
  }
  if (hoveredTipId.value === tipId) {
    hoveredTipId.value = null
  }
}

function handleGlobalTipPointerDown(event) {
  if (!pinnedTipId.value) return
  const target = event?.target
  if (target && typeof target.closest === 'function' && target.closest('[data-exec-tip-container]')) {
    return
  }
  pinnedTipId.value = null
  hoveredTipId.value = null
}

function handleGlobalTipKeyDown(event) {
  if (event?.key === 'Escape' && (pinnedTipId.value || hoveredTipId.value)) {
    pinnedTipId.value = null
    hoveredTipId.value = null
  }
}

// Resumen de aporte neto por cada período único de Sprint cargado en App Web (para tooltip ⓘ)
const appWebSprintsBreakdownTooltipLine = computed(() => {
  if (!isAppWebProduct.value || productSprints.value.length === 0) return ''
  void schemaStore.sprintsDatasetMap
  const comp = consolidateAppWebMultiSprintComparison({
    selectedSprintsMeta: [...productSprints.value]
      .reverse()
      .map((s) => ({ sprintId: s.id, sprintName: s.name })),
    allProductSprints: productSprints.value,
    schemaStore,
    productId: productId.value,
    squadName: currentProject.value?.name
  })
  if (!comp.isAppWeb || !Array.isArray(comp.sprints) || comp.sprints.length === 0) return ''
  const seenPeriodKeys = new Set()
  const parts = []
  for (const sp of comp.sprints) {
    const pKey = sp.periodKey || sp.sprintId
    if (seenPeriodKeys.has(pKey)) continue
    seenPeriodKeys.add(pKey)
    const baseClean = formatCleanSprintTitle(sp.sprintName)
    const shortSprintLabel = baseClean.replace(/\s*[-–—]\s*app\s*web$/i, '').trim() || baseClean
    parts.push(`${shortSprintLabel}: ${sp.formattedNetHours}`)
  }
  return parts.join(' · ')
})

function formatCommaPct(val) {
  const n = Number(val)
  if (!Number.isFinite(n)) return '0,0'
  return n.toFixed(1).replace('.', ',')
}

function openMonthlyAuditModal(dev = null) {
  if (!isAppWebProduct.value || !activeMonthlySummary.value) return
  monthlyAuditSearch.value = ''
  if (dev && typeof dev === 'object' && dev.key) {
    lockedMonthlyDeveloper.value = { key: dev.key, name: dev.name }
    monthlyAuditDeveloperFilter.value = null
  } else {
    lockedMonthlyDeveloper.value = null
    monthlyAuditDeveloperFilter.value = null
  }
  isMonthlyAuditModalOpen.value = true
}

function closeMonthlyAuditModal() {
  isMonthlyAuditModalOpen.value = false
  lockedMonthlyDeveloper.value = null
  monthlyAuditDeveloperFilter.value = null
}

function toggleMonthlyAuditDevFilter(dev) {
  if (lockedMonthlyDeveloper.value || !dev?.key) return
  if (monthlyAuditDeveloperFilter.value?.key === dev.key) {
    monthlyAuditDeveloperFilter.value = null
  } else {
    monthlyAuditDeveloperFilter.value = { key: dev.key, name: dev.name }
  }
}

watch(selectedConsolidatedMonthKey, () => {
  if (!lockedMonthlyDeveloper.value) {
    monthlyAuditDeveloperFilter.value = null
  }
})

const resolvedLockedDevSummary = computed(() => {
  const locked = lockedMonthlyDeveloper.value
  if (!locked) return null
  const devMap = activeMonthlySummary.value?.byDeveloperMap
  const matched =
    devMap?.get(locked.key) ||
    (activeMonthlySummary.value?.byDeveloper || []).find((d) => d.key === locked.key)
  if (matched) return matched
  return {
    key: locked.key,
    name: locked.name,
    isUnassigned: locked.key === '__unassigned__',
    formattedHours: '0h 00m',
    sharePercent: 0,
    formattedSharePercent: '0,0',
    uniqueTasksCount: 0,
    tasksWithHoursCount: 0
  }
})

const baseMonthlyAuditTasks = computed(() => {
  const tasks = activeMonthlySummary.value?.tasks || []
  const locked = lockedMonthlyDeveloper.value
  if (!locked) return tasks
  return tasks.filter((t) => {
    const matchByKey =
      Array.isArray(t.executorKeys) && t.executorKeys.includes(locked.key)
    const matchByLabel = String(t.assigneesLabel || '')
      .toLowerCase()
      .includes(String(locked.name || '').toLowerCase())
    return matchByKey || matchByLabel
  })
})

const filteredMonthlyAuditTasks = computed(() => {
  const tasks = baseMonthlyAuditTasks.value
  const q = monthlyAuditSearch.value.trim().toLowerCase()

  return tasks.filter((t) => {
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

function handleDownloadMonthlyAuditExcel(useFullMonthList = false) {
  if (!isAppWebProduct.value || !activeMonthlySummary.value) return
  const targetTasks = useFullMonthList
    ? activeMonthlySummary.value.tasks || []
    : filteredMonthlyAuditTasks.value
  exportAppWebMonthlyAuditToExcel({
    summary: activeMonthlySummary.value,
    tasks: targetTasks,
    lockedDeveloper: useFullMonthList ? null : resolvedLockedDevSummary.value,
    developers: activeMonthlyDevelopersWithHours.value,
    searchQuery: useFullMonthList ? '' : monthlyAuditSearch.value
  })
}

function handleDownloadMonthlyAuditPdf(useFullMonthList = false) {
  if (!isAppWebProduct.value || !activeMonthlySummary.value) return
  const targetTasks = useFullMonthList
    ? activeMonthlySummary.value.tasks || []
    : filteredMonthlyAuditTasks.value
  exportAppWebMonthlyAuditToPdf({
    summary: activeMonthlySummary.value,
    tasks: targetTasks,
    lockedDeveloper: useFullMonthList ? null : resolvedLockedDevSummary.value,
    developers: activeMonthlyDevelopersWithHours.value,
    searchQuery: useFullMonthList ? '' : monthlyAuditSearch.value
  })
}

// Conteo reactivo para las pestañas de filtrado
const counts = computed(() => {
  const all = productSprints.value
  return {
    all: all.length,
    active: all.filter((s) => s.status === 'active').length,
    closed: all.filter((s) => s.status === 'closed').length,
    planned: all.filter((s) => s.status === 'planned').length
  }
})

// Resumen operativo de la cabecera en números de gestión
const headerSprintSummary = computed(() => {
  return {
    total: counts.value.all,
    active: counts.value.active,
    closed: counts.value.closed,
    planned: counts.value.planned
  }
})

function resolveSprintCachedAudit(sprint) {
  if (!sprint || !sprint.hasCsvDataset) return null
  if (
    sprint.ingestionAuditSummary &&
    Number(sprint.csvColumnCount || sprint.ingestionAuditSummary.rawColumnCount) > 0
  ) {
    return sprint.ingestionAuditSummary
  }
  const inMemoryDataset =
    typeof schemaStore.peekSprintDatasetById === 'function'
      ? schemaStore.peekSprintDatasetById(sprint.id)
      : schemaStore.sprintsDatasetMap?.[sprint.id] || null
  return inMemoryDataset?.ingestionAudit || sprint.ingestionAuditSummary || null
}

function getSprintExecutiveCutBadge(sprint, precalculatedAudit = undefined) {
  if (!sprint || !sprint.hasCsvDataset) return null
  if (sprint.executiveCutBadge !== undefined) return sprint.executiveCutBadge
  const audit =
    precalculatedAudit !== undefined ? precalculatedAudit : resolveSprintCachedAudit(sprint)
  return (
    resolveSprintExecutiveCutBadge({
      sprint,
      audit,
      areaName: currentProject.value?.name
    }) || null
  )
}

const PARITY_MANUAL_BLOCKS_STORAGE_KEY = 'epic_v1_parity_blocks_by_squad'

function readManualParityBlocksMap() {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(PARITY_MANUAL_BLOCKS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function appendSameSprintParityChunks(targetBlocks, candidateIds, referenceSprints = []) {
  if (!Array.isArray(candidateIds) || candidateIds.length === 0) return
  if (candidateIds.length === 1) {
    targetBlocks.push([candidateIds[0]])
    return
  }
  const byId = new Map()
  for (const sp of Array.isArray(referenceSprints) ? referenceSprints : []) {
    if (sp?.id) byId.set(String(sp.id), sp)
  }
  const sp0 = byId.get(candidateIds[0])
  const sp1 = byId.get(candidateIds[1])
  if (sp0 && sp1 && buildSprintParityGroupKey(sp0) === buildSprintParityGroupKey(sp1)) {
    targetBlocks.push([candidateIds[0], candidateIds[1]])
    return
  }
  targetBlocks.push([candidateIds[0]])
  targetBlocks.push([candidateIds[1]])
}

function sanitizeSameSprintManualBlocks(rawBlocks, referenceSprints = []) {
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) return null
  const sanitized = []
  for (const blk of rawBlocks) {
    if (!Array.isArray(blk) || blk.length === 0) continue
    for (let i = 0; i < blk.length; i += 2) {
      appendSameSprintParityChunks(sanitized, blk.slice(i, i + 2), referenceSprints)
    }
  }
  return sanitized.length > 0 ? sanitized : null
}

const manualParityBlocksByProduct = ref(readManualParityBlocksMap())

const activeProductManualBlocks = computed(() => {
  const blocks = manualParityBlocksByProduct.value?.[productId.value]
  return sanitizeSameSprintManualBlocks(blocks, productSprints.value)
})

function saveProductManualBlocks(prodId, rawBlocks) {
  if (!prodId || !Array.isArray(rawBlocks)) return
  const seen = new Set()
  const normalized = []

  for (const blk of rawBlocks) {
    if (!Array.isArray(blk)) continue
    const cleanIds = []
    for (const id of blk) {
      const sid = String(id || '').trim()
      if (sid && !seen.has(sid)) {
        seen.add(sid)
        cleanIds.push(sid)
      }
    }
    for (let i = 0; i < cleanIds.length; i += 2) {
      appendSameSprintParityChunks(normalized, cleanIds.slice(i, i + 2), productSprints.value)
    }
  }

  const nextMap = {
    ...manualParityBlocksByProduct.value,
    [prodId]: normalized
  }
  manualParityBlocksByProduct.value = nextMap
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PARITY_MANUAL_BLOCKS_STORAGE_KEY, JSON.stringify(nextMap))
    }
  } catch {}
}

function buildParityGroupingOptions() {
  const savedBlocks = activeProductManualBlocks.value
  return {
    resolveAudit: resolveSprintCachedAudit,
    manualBlocks: savedBlocks,
    ignoreSortIndex: !savedBlocks
  }
}

// Sprints filtrados por estado y búsqueda agrupados estrictamente de 2 en 2
const groupedFilteredSprints = computed(() => {
  let list = [...productSprints.value]

  // Filtro por pestaña
  if (activeTab.value !== 'all') {
    list = list.filter((s) => s.status === activeTab.value)
  }

  // Filtro por buscador: filtra directamente por nombre/número o fechas del Sprint (sin meta/goal)
  const q = sprintSearchQuery.value.trim().toLowerCase()
  if (q) {
    list = list.filter((s) => {
      const name = String(s.name || '').toLowerCase()
      const id = String(s.id || '').toLowerCase()
      const number = String(s.number ?? s.sprintNumber ?? '').toLowerCase()
      const startDate = String(s.startDate || '').toLowerCase()
      const endDate = String(s.endDate || '').toLowerCase()
      return (
        name.includes(q) ||
        id.includes(q) ||
        number.includes(q) ||
        startDate.includes(q) ||
        endDate.includes(q)
      )
    })
  }

  const rawGroups = groupSprintsByParity(list, buildParityGroupingOptions())
  return rawGroups.map((group) => ({
    ...group,
    sprints: (Array.isArray(group.sprints) ? group.sprints : []).map((sp) => {
      const cachedAudit = resolveSprintCachedAudit(sp)
      const executiveCutBadge =
        resolveSprintExecutiveCutBadge({
          sprint: sp,
          audit: cachedAudit,
          areaName: currentProject.value?.name
        }) || null
      return {
        ...sp,
        cachedAudit,
        executiveCutBadge
      }
    })
  }))
})

const filteredSprints = computed(() =>
  groupedFilteredSprints.value.flatMap((group) => group.sprints)
)

// ============================================================================
// PAGINACIÓN HOMOLOGADA EN PARES (6 / 10 / 20 PARA NO CORTAR BLOQUES DE 2 EN 2)
// ============================================================================
const currentPage = ref(1)
const sprintsPerPage = ref(6)

// Reiniciar página si cambian filtros o búsqueda
watch([activeTab, sprintSearchQuery], () => {
  currentPage.value = 1
})

const totalFilteredCount = computed(() => filteredSprints.value.length)

const totalPages = computed(() => {
  return Math.max(1, Math.ceil(totalFilteredCount.value / Number(sprintsPerPage.value)))
})

watch(totalPages, (newTotal) => {
  if (currentPage.value > newTotal) {
    currentPage.value = newTotal
  }
})

const paginatedSprints = computed(() => {
  const perPage = Number(sprintsPerPage.value) || 6
  const start = (currentPage.value - 1) * perPage
  return filteredSprints.value.slice(start, start + perPage)
})

const groupedPaginatedSprints = computed(() => {
  const pageIds = new Set(paginatedSprints.value.map((s) => s.id))
  if (pageIds.size === 0) return []
  return groupedFilteredSprints.value
    .map((group) => {
      const visibleInPage = group.sprints.filter((s) => pageIds.has(s.id))
      if (visibleInPage.length === 0) return null
      if (visibleInPage.length === group.sprints.length) return group
      return {
        ...group,
        isParityGroup: visibleInPage.length >= 2,
        cutsCount: visibleInPage.length,
        sprints: [...visibleInPage]
      }
    })
    .filter(Boolean)
})

const paginationShowingText = computed(() => {
  const total = totalFilteredCount.value
  if (total === 0) return '0 de 0 sprints'
  const perPage = Number(sprintsPerPage.value) || 6
  const start = (currentPage.value - 1) * perPage + 1
  const end = Math.min(start + perPage - 1, total)
  return `Mostrando ${start}-${end} de ${total} sprints`
})


// ============================================================================
// DRAG & DROP NATIVO 2 EN 2 (INTERCAMBIO ENTRE PARES Y MOVIMIENTO DE BLOQUES)
// ============================================================================
const dragSource = ref(null) // { type: 'card', sprintId } | { type: 'group', groupKey, sprintIds: string[] }
const dragOverTarget = ref(null) // { type: 'card', sprintId } | { type: 'group', groupKey }

const draggedSprintId = computed(() =>
  dragSource.value?.type === 'card' ? dragSource.value.sprintId : null
)
const dragOverSprintId = computed(() =>
  dragOverTarget.value?.type === 'card' ? dragOverTarget.value.sprintId : null
)
const draggedGroupKey = computed(() =>
  dragSource.value?.type === 'group' ? dragSource.value.groupKey : null
)
const dragOverGroupKey = computed(() =>
  dragOverTarget.value?.type === 'group' ? dragOverTarget.value.groupKey : null
)

function handleAutoScroll(event) {
  if (!dragSource.value) return
  const y = event.clientY
  const windowHeight = window.innerHeight
  const scrollZone = 140

  if (y < scrollZone) {
    const speed = Math.max(8, Math.round((scrollZone - y) / 3))
    window.scrollBy({ top: -speed, behavior: 'auto' })
  } else if (y > windowHeight - scrollZone) {
    const speed = Math.max(8, Math.round((y - (windowHeight - scrollZone)) / 3))
    window.scrollBy({ top: speed, behavior: 'auto' })
  }
}

function getCurrentFullParityBlocks() {
  return groupSprintsByParity([...productSprints.value], buildParityGroupingOptions()).map(
    (g) => g.sprints.map((s) => s.id).filter(Boolean)
  )
}

async function commitReorderedBlocks(nextBlocks) {
  saveProductManualBlocks(productId.value, nextBlocks)

  const byId = new Map(productSprints.value.map((s) => [s.id, s]))
  const flatOrdered = []
  const seen = new Set()

  for (const blk of nextBlocks) {
    for (const id of blk) {
      const sp = byId.get(id)
      if (sp && !seen.has(id)) {
        seen.add(id)
        flatOrdered.push(sp)
      }
    }
  }
  for (const sp of productSprints.value) {
    if (!seen.has(sp.id)) {
      flatOrdered.push(sp)
    }
  }

  await sprintsStore.reorderSprints(productId.value, flatOrdered)
}

function cleanupDrag() {
  dragSource.value = null
  dragOverTarget.value = null
  window.removeEventListener('dragover', handleAutoScroll)
}

function onSprintDragStart(event, sprintId) {
  if (!sprintId) return
  dragSource.value = { type: 'card', sprintId }
  dragOverTarget.value = null
  if (event?.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    try {
      event.dataTransfer.setData('text/plain', `card:${sprintId}`)
    } catch {}
  }
  window.addEventListener('dragover', handleAutoScroll)
}

function onSprintDragOver(event, sprintId, group = null) {
  const src = dragSource.value
  if (!src) return
  if (src.type === 'group') {
    if (group?.groupKey && src.groupKey !== group.groupKey) {
      dragOverTarget.value = { type: 'group', groupKey: group.groupKey }
    }
    return
  }
  if (src.type === 'card' && src.sprintId !== sprintId) {
    dragOverTarget.value = { type: 'card', sprintId }
  }
}

function onSprintDragLeave(event, sprintId) {
  if (event?.currentTarget && event?.relatedTarget && event.currentTarget.contains(event.relatedTarget)) {
    return
  }
  if (dragOverTarget.value?.type === 'card' && dragOverTarget.value.sprintId === sprintId) {
    dragOverTarget.value = null
  }
}

function onParityGroupDragStart(event, group) {
  if (!group || !group.isParityGroup) {
    event?.preventDefault?.()
    return
  }
  dragSource.value = {
    type: 'group',
    groupKey: group.groupKey,
    sprintIds: (group.sprints || []).map((s) => s.id).filter(Boolean)
  }
  dragOverTarget.value = null
  if (event?.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    try {
      event.dataTransfer.setData('text/plain', `group:${group.groupKey}`)
    } catch {}
  }
  window.addEventListener('dragover', handleAutoScroll)
}

function onParityGroupDragOver(event, group) {
  const src = dragSource.value
  if (!src || !group) return
  if (src.type === 'group') {
    if (src.groupKey !== group.groupKey) {
      dragOverTarget.value = { type: 'group', groupKey: group.groupKey }
    }
    return
  }
  if (src.type === 'card') {
    if (dragOverTarget.value?.type === 'card') return
    if (!(group.sprints || []).some((s) => s.id === src.sprintId)) {
      dragOverTarget.value = { type: 'group', groupKey: group.groupKey }
    }
  }
}

function onParityGroupDragLeave(event, group) {
  if (event?.currentTarget && event?.relatedTarget && event.currentTarget.contains(event.relatedTarget)) {
    return
  }
  if (dragOverTarget.value?.type === 'group' && dragOverTarget.value.groupKey === group?.groupKey) {
    dragOverTarget.value = null
  }
}

async function moveParityBlockToTargetBlock(sourceSprintIds, targetGroup) {
  const blocks = getCurrentFullParityBlocks()
  const targetFirstId = targetGroup?.sprints?.[0]?.id
  const sourceFirstId = sourceSprintIds?.[0]
  if (!sourceFirstId || !targetFirstId) return

  const fromBlockIdx = blocks.findIndex((blk) => blk.includes(sourceFirstId))
  const toBlockIdx = blocks.findIndex((blk) => blk.includes(targetFirstId))
  if (fromBlockIdx === -1 || toBlockIdx === -1 || fromBlockIdx === toBlockIdx) return

  const [movedBlock] = blocks.splice(fromBlockIdx, 1)
  blocks.splice(toBlockIdx, 0, movedBlock)
  await commitReorderedBlocks(blocks)
}

async function onSprintDrop(targetSprint, targetGroup = null) {
  const src = dragSource.value
  const targetSprintId = targetSprint?.id
  cleanupDrag()

  if (!src || !targetSprintId) return

  if (src.type === 'group') {
    await moveParityBlockToTargetBlock(
      src.sprintIds,
      targetGroup || { sprints: [targetSprint] }
    )
    return
  }

  const sourceId = src.sprintId
  if (!sourceId || sourceId === targetSprintId) return

  const blocks = getCurrentFullParityBlocks()
  let fromBlockIdx = -1
  let fromSlotIdx = -1
  let toBlockIdx = -1
  let toSlotIdx = -1

  blocks.forEach((blk, bIdx) => {
    const sIdx = blk.indexOf(sourceId)
    if (sIdx !== -1) {
      fromBlockIdx = bIdx
      fromSlotIdx = sIdx
    }
    const tIdx = blk.indexOf(targetSprintId)
    if (tIdx !== -1) {
      toBlockIdx = bIdx
      toSlotIdx = tIdx
    }
  })

  if (fromBlockIdx === -1 || toBlockIdx === -1) return

  // Si ambos son tarjetas solitarias de 1 corte, las une en un par de 2 en 2
  if (
    fromBlockIdx !== toBlockIdx &&
    blocks[fromBlockIdx].length === 1 &&
    blocks[toBlockIdx].length === 1
  ) {
    blocks[toBlockIdx].push(sourceId)
    blocks.splice(fromBlockIdx, 1)
    await commitReorderedBlocks(blocks)
    return
  }

  // Intercambio directo 1 a 1 preservando intactas todas las secciones de 2 en 2
  blocks[fromBlockIdx][fromSlotIdx] = targetSprintId
  blocks[toBlockIdx][toSlotIdx] = sourceId
  await commitReorderedBlocks(blocks)
}

async function onParityGroupDrop(targetGroup) {
  const src = dragSource.value
  cleanupDrag()

  if (!src || !targetGroup || !Array.isArray(targetGroup.sprints) || targetGroup.sprints.length === 0) {
    return
  }

  if (src.type === 'group') {
    await moveParityBlockToTargetBlock(src.sprintIds, targetGroup)
    return
  }

  if (src.type === 'card') {
    const sourceId = src.sprintId
    const targetFirstId = targetGroup.sprints[0]?.id
    if (!sourceId || !targetFirstId || targetGroup.sprints.some((s) => s.id === sourceId)) {
      return
    }

    const blocks = getCurrentFullParityBlocks()
    const fromBlockIdx = blocks.findIndex((blk) => blk.includes(sourceId))
    const toBlockIdx = blocks.findIndex((blk) => blk.includes(targetFirstId))
    if (fromBlockIdx === -1 || toBlockIdx === -1 || fromBlockIdx === toBlockIdx) return

    const fromSlotIdx = blocks[fromBlockIdx].indexOf(sourceId)
    if (blocks[toBlockIdx].length < 2) {
      blocks[fromBlockIdx].splice(fromSlotIdx, 1)
      blocks[toBlockIdx].push(sourceId)
      await commitReorderedBlocks(blocks.filter((blk) => blk.length > 0))
      return
    }

    const targetSlotIdx = fromBlockIdx < toBlockIdx ? 0 : blocks[toBlockIdx].length - 1
    const displacedId = blocks[toBlockIdx][targetSlotIdx]
    blocks[toBlockIdx][targetSlotIdx] = sourceId
    blocks[fromBlockIdx][fromSlotIdx] = displacedId
    await commitReorderedBlocks(blocks)
  }
}

function onSprintDragEnd() {
  cleanupDrag()
}

onUnmounted(() => {
  window.removeEventListener('dragover', handleAutoScroll)
})

// ============================================================================
// GESTIÓN DEL MODAL DE CREACIÓN / EDICIÓN DE SPRINTS
// ============================================================================
const isSprintModalOpen = ref(false)
const isSavingSprint = ref(false)
const isNewSprint = ref(true)
const selectedSprintToEdit = ref(null)

// Modal de Alertas / Confirmaciones del Sistema
const alertModalState = ref({
  open: false,
  title: '',
  message: '',
  type: 'success'
})

function triggerAlert(title, message, type = 'success') {
  alertModalState.value = {
    open: true,
    title,
    message,
    type
  }
}

// ============================================================================
// SELECCIÓN MULTI-SPRINT (2+ SPRINTS) Y MODAL COMPARATIVO EJECUTIVO
// ============================================================================
const selectedCompareSprintIds = ref([])
const isParityComparatorOpen = ref(false)
const parityLeftSprint = ref(null)
const parityRightSprint = ref(null)
const isParityVerdictModalOpen = ref(false)
const activeParityVerdictSummary = ref(null)

function handleOpenFullParityFromVerdict() {
  isParityVerdictModalOpen.value = false
  if (parityLeftSprint.value && parityRightSprint.value) {
    isParityComparatorOpen.value = true
  }
}

watch(
  productSprints,
  (list) => {
    const validIds = new Set((list || []).map((item) => item.id))

    const nextMulti = selectedSprintIdsForComparison.value.filter((id) =>
      validIds.has(id)
    )
    if (nextMulti.length !== selectedSprintIdsForComparison.value.length) {
      selectedSprintIdsForComparison.value = nextMulti
      if (nextMulti.length < 2 && isMultiSprintModalOpen.value) {
        metricsStore.closeMultiSprintSummaryModal()
        multiSprintComparisonSummary.value = null
      }
    }

    const nextParity = selectedCompareSprintIds.value.filter((id) =>
      validIds.has(id)
    )
    if (nextParity.length !== selectedCompareSprintIds.value.length) {
      selectedCompareSprintIds.value = nextParity
    }
  },
  { immediate: true }
)

/**
 * Orden 1-based de selección para comparativa Multi-Sprint (2, 3, 4+ Sprints).
 */
function getCompareSelectionOrder(sprintId) {
  const idx = selectedSprintIdsForComparison.value.indexOf(sprintId)
  return idx === -1 ? 0 : idx + 1
}

/**
 * Alterna la selección múltiple ('Seleccionar para comparar') sin límite de 2 Sprints.
 */
function toggleSprintForComparison(sprint) {
  if (!sprint || !sprint.id) return
  metricsStore.toggleSprintSelectionForComparison(sprint.id)
  selectedCompareSprintIds.value = selectedSprintIdsForComparison.value.slice(0, 2)
}

function handleClearMultiSprintSelection() {
  metricsStore.clearMultiSprintComparisonSelection()
  selectedCompareSprintIds.value = []
}

/**
 * Abre `MultiSprintComparisonModal.vue` calculando en el Web Worker los 7 KPIs Core,
 * las Métricas Fijadas Globales, las variaciones porcentuales Δ% y las gráficas
 * interactivas (`Barras | Área | Torta`) para los 2 o más Sprints marcados.
 */
async function handleOpenMultiSprintComparisonModal(forceRefresh = false) {
  const chosenIds = [...selectedSprintIdsForComparison.value]
  if (chosenIds.length < 2) {
    triggerAlert(
      'Selecciona 2 o más Sprints',
      'Marca «Seleccionar para comparar» en al menos 2 tarjetas de Sprint para abrir la Comparativa Ejecutiva Multi-Sprint.',
      'warning'
    )
    return
  }

  const all = productSprints.value || []
  const missingCsvSprints = chosenIds
    .map((id) => all.find((s) => s.id === id))
    .filter(
      (s) =>
        s &&
        !s.hasCsvDataset &&
        !s.compressedDatasetBase64 &&
        !schemaStore.getSprintDatasetById(s.id)
    )

  if (missingCsvSprints.length > 0) {
    const names = missingCsvSprints.map((s) => `«${s.name}»`).join(', ')
    triggerAlert(
      'Sprint sin CSV hidratado',
      `Para comparar métricas reales entre Sprints, todos los ciclos marcados deben tener su archivo CSV de ClickUp cargado. Falta CSV en: ${names}.`,
      'warning'
    )
    return
  }

  try {
    await metricsStore.generateMultiSprintSummaryModal(chosenIds, {
      productId: productId.value,
      squadId: productId.value,
      squadName: currentProject.value.name,
      sprintRecords: all,
      forceRefresh: Boolean(forceRefresh)
    })
  } catch (err) {
    triggerAlert(
      'Error en Comparativa Multi-Sprint',
      err?.message || 'No se pudo generar el resumen comparativo de los Sprints seleccionados.',
      'error'
    )
  }
}

function handleRefreshMultiSprintModal() {
  handleOpenMultiSprintComparisonModal(true)
}

function handleOpenParityComparator() {
  const all = productSprints.value || []

  if (all.length < 2) {
    triggerAlert(
      'Comparativa A/B requiere 2 Sprints',
      'Debes tener al menos 2 Sprints registrados en este portafolio para abrir la ventana dividida de comparación.',
      'warning'
    )
    return
  }

  const activePair =
    selectedSprintIdsForComparison.value.length >= 2
      ? selectedSprintIdsForComparison.value.slice(0, 2)
      : selectedCompareSprintIds.value

  // Caso 1: Hay al menos 2 Sprints marcados explícitamente (#1 Izquierda, #2 Derecha)
  if (activePair.length === 2) {
    const left = all.find((s) => s.id === activePair[0])
    const right = all.find((s) => s.id === activePair[1])
    if (left && right) {
      parityLeftSprint.value = left
      parityRightSprint.value = right
      isParityComparatorOpen.value = true
      return
    }
  }

  // Caso 2: Atajo inteligente cuando el portafolio tiene exactamente 2 Sprints cargados
  if (all.length === 2) {
    const [orderedLeft, orderedRight] = orderPairSoloVisiblesFirst(
      all[0],
      all[1],
      { schemaStore }
    )
    selectedCompareSprintIds.value = [orderedLeft.id, orderedRight.id]
    parityLeftSprint.value = orderedLeft
    parityRightSprint.value = orderedRight
    isParityComparatorOpen.value = true
    return
  }

  triggerAlert(
    'Selecciona 2 Sprints para Paridad A/B',
    'Marca «Seleccionar para comparar» en 2 tarjetas de Sprint para abrir la ventana dividida QA A/B.',
    'warning'
  )
}

function openCreateSprintModal() {
  isNewSprint.value = true
  selectedSprintToEdit.value = {
    productId: productId.value,
    name: '',
    status: 'planned',
    startDate: '',
    endDate: '',
    durationText: '2 semanas',
    goal: '',
    progress: 0,
    metrics: {
      total: 0,
      totalSubtitle: '0 HUs planificadas',
      qa: 0,
      qaSubtitle: '0 Bugs reportados',
      gitFlow: '0 pts',
      gitFlowSubtitle: 'Capacidad estimada',
      velocity: 0
    }
  }
  isSprintModalOpen.value = true
}

function openEditSprintModal(sprint) {
  isNewSprint.value = false
  selectedSprintToEdit.value = { ...sprint }
  isSprintModalOpen.value = true
}

/**
 * Resuelve el badge de formato y cantidad de columnas CSV para cada tarjeta de Sprint
 * (`CSV Completo · X columnas` vs `CSV Vista Activa · X columnas`).
 */
function resolveSprintCsvFormatBadge(sprint) {
  if (!sprint || !sprint.hasCsvDataset) return null
  return resolveSprintCsvBadgeData({
    sprint,
    audit: resolveSprintCachedAudit(sprint)
  })
}

async function handleSaveSprint(payload) {
  const { openAfterSave, ...sprintPayload } = payload || {}
  if (sprintPayload.name) {
    sprintPayload.name = formatCleanSprintTitle(
      sprintPayload.name,
      Boolean(sprintPayload.startDate || sprintPayload.endDate)
    )
  }
  const cleanName = String(sprintPayload.name || '').trim()
  const isCsvSprint = Boolean(
    sprintPayload.hasCsvDataset ||
      sprintPayload.compressedDatasetBase64 ||
      (Array.isArray(sprintPayload.prunedRows) && sprintPayload.prunedRows.length > 0)
  )

  // Solo bloquear por nombre duplicado si ambos son sprints manuales sin CSV
  if (!isCsvSprint) {
    const candidateSig = buildSprintIdentitySignature({
      sprint: sprintPayload,
      name: cleanName
    })
    const isDuplicate = isNewSprint.value
      ? productSprints.value.some(
          (s) => !s.hasCsvDataset && s.name && buildSprintIdentitySignature({ sprint: s }) === candidateSig
        )
      : productSprints.value.some(
          (s) =>
            s.id !== sprintPayload.id &&
            !s.hasCsvDataset &&
            s.name &&
            buildSprintIdentitySignature({ sprint: s }) === candidateSig
        )

    if (isDuplicate) {
      triggerAlert(
        'Sprint Duplicado',
        `Ya existe un sprint manual registrado con el nombre «${cleanName}» en ${currentProject.value.name}.`,
        'error'
      )
      return
    }
  }

  const previousSprintSnapshot = isNewSprint.value
    ? null
    : { ...(selectedSprintToEdit.value || {}) }
  const didUploadCsvInSave = isNewSprint.value
    ? Boolean(
        sprintPayload.hasCsvDataset ||
          sprintPayload.compressedDatasetBase64 ||
          (Array.isArray(sprintPayload.prunedRows) && sprintPayload.prunedRows.length > 0)
      )
    : Boolean(
        (Array.isArray(sprintPayload.prunedRows) && sprintPayload.prunedRows.length > 0) ||
          (!previousSprintSnapshot?.hasCsvDataset && sprintPayload.hasCsvDataset) ||
          (sprintPayload.compressedDatasetBase64 &&
            sprintPayload.compressedDatasetBase64 !==
              previousSprintSnapshot?.compressedDatasetBase64) ||
          (sprintPayload.lastReconciliationSummary &&
            sprintPayload.lastReconciliationSummary !==
              previousSprintSnapshot?.lastReconciliationSummary) ||
          (sprintPayload.csvUploadedAt &&
            sprintPayload.csvUploadedAt !== previousSprintSnapshot?.csvUploadedAt)
      )

  const isCrossSquadTestMode = Boolean(sprintPayload.isCrossSquadOverride)
  const uploadedPrunedRows =
    Array.isArray(sprintPayload?.prunedRows) && sprintPayload.prunedRows.length > 0
      ? sprintPayload.prunedRows
      : null
  const storePayload = isCrossSquadTestMode
    ? { ...sprintPayload, prunedRows: null }
    : sprintPayload

  isSavingSprint.value = true
  try {
    let savedSprint = null
    if (isNewSprint.value) {
      savedSprint = await sprintsStore.createNewSprint(
        {
          ...storePayload,
          productId: productId.value
        },
        { skipDeveloperSync: true }
      )
    } else {
      savedSprint = await sprintsStore.updateSprint(
        storePayload.id,
        storePayload,
        { skipDeveloperSync: true }
      )
      if (savedSprint?.id) {
        metricsStore.invalidateSprintCaches(savedSprint.id)
      }
    }

    isSprintModalOpen.value = false

    // Auto-crear y sincronizar desarrolladores desde el CSV del Sprint (Flujo Sprint -> Usuarios)
    let sprintDatasetObj = schemaStore.getSprintDatasetById(savedSprint?.id)
    if (
      (!sprintDatasetObj || !Array.isArray(sprintDatasetObj.prunedRows) || sprintDatasetObj.prunedRows.length === 0) &&
      savedSprint?.compressedDatasetBase64
    ) {
      try {
        sprintDatasetObj = await schemaStore.hydrateSprintFromFirestorePayload(
          savedSprint.id,
          savedSprint.compressedDatasetBase64,
          {
            sprintName: savedSprint.name,
            squadId: productId.value,
            squadName: currentProject.value?.name,
            productId: productId.value
          }
        )
      } catch (e) {
        console.warn('Error al hidratar dataset para sincronizar usuarios:', e)
      }
    }

    const targetDataset = uploadedPrunedRows
      ? uploadedPrunedRows
      : Array.isArray(sprintDatasetObj?.prunedRows) && sprintDatasetObj.prunedRows.length > 0
        ? sprintDatasetObj.prunedRows
        : sprintPayload.hasCsvDataset &&
            schemaStore.activeSprintId === savedSprint?.id &&
            Array.isArray(schemaStore.prunedRows)
          ? schemaStore.prunedRows
          : []

    if (targetDataset.length > 0 && savedSprint) {
      // Sincronización asíncrona no bloqueante de desarrolladores
      const safeUserSyncAreaTarget = isCrossSquadTestMode
        ? sprintPayload.detectedOriginSquadId ||
          sprintPayload.detectedOriginSquadName ||
          'area-general'
        : productId.value

      usersStore.syncDevelopersFromCsv(
        targetDataset,
        savedSprint.name || savedSprint.id,
        safeUserSyncAreaTarget,
        { sprintId: savedSprint.id, forceRegisterFromCsv: !isCrossSquadTestMode }
      ).catch((err) => console.warn('Error sincronizando desarrolladores del CSV:', err))
    }

    // Detección automática de Sprint gemelo al subir CSV dentro del mismo Portafolio
    if (didUploadCsvInSave && savedSprint?.id) {
      try {
        const twinParity = findAndCompareTwinSprintReadOnly(
          savedSprint,
          productSprints.value,
          {
            schemaStore,
            portfolioName: currentProject.value.name,
            productId: productId.value,
            targetFallbackRows: targetDataset,
            targetFallbackAudit:
              sprintPayload.ingestionAuditSummary ||
              sprintDatasetObj?.ingestionAudit ||
              null
          }
        )
        if (twinParity?.verdictSummary) {
          const kpiTotal =
            twinParity.verdictSummary.alignedKpiRows?.find((k) => k.key === 'totalTasks')?.leftValue ||
            savedSprint.metrics?.total ||
            twinParity.verdictSummary.meta?.rowCount
          if (twinParity.verdictSummary.meta) {
            twinParity.verdictSummary.meta.totalTasks = kpiTotal
            twinParity.verdictSummary.meta.rowCount = kpiTotal
          }
          schemaStore.activateSprintDataset?.(savedSprint.id)
          parityLeftSprint.value = twinParity.leftSprint
          parityRightSprint.value = twinParity.rightSprint
          selectedCompareSprintIds.value = [
            twinParity.leftSprint.id,
            twinParity.rightSprint.id
          ]
          activeParityVerdictSummary.value = twinParity.verdictSummary
          isSavingSprint.value = false
          isParityVerdictModalOpen.value = true
          return
        }
      } catch (parityErr) {
        console.warn('Error evaluando paridad automática de Sprints gemelos:', parityErr)
      }
    }

    // Activar el dataset en memoria permaneciendo siempre en la pantalla actual de Sprints del Portafolio
    if (savedSprint?.id && sprintPayload.hasCsvDataset) {
      schemaStore.activateSprintDataset?.(savedSprint.id)
    }

    if (isNewSprint.value) {
      triggerAlert(
        'Sprint Creado Con Éxito',
        sprintPayload.hasCsvDataset
          ? `El sprint «${sprintPayload.name}» fue creado e hidratado con ${sprintPayload.rowCount || 0} tareas de ClickUp.`
          : `El sprint «${sprintPayload.name}» fue registrado e inicializado para ${currentProject.value.name}.`,
        'success'
      )
    } else if (sprintPayload.lastReconciliationSummary) {
      triggerAlert(
        'Corte Semanal CSV Conciliado',
        sprintPayload.lastReconciliationSummary,
        'success'
      )
    } else {
      triggerAlert(
        'Sprint Actualizado',
        `Los cambios en «${sprintPayload.name}» han sido guardados correctamente.`,
        'success'
      )
    }
  } catch (err) {
    triggerAlert('Error al guardar', err?.message || 'No se pudo guardar el sprint.', 'error')
  } finally {
    isSavingSprint.value = false
  }
}

/**
 * Crea secuencialmente múltiples Sprints cargados en lote desde CSV permaneciendo
 * siempre en `ProductSprintsView.vue`, sincronizando desarrolladores sin contaminar
 * células y abriendo `SprintParityVerdictModal` si el lote contiene un par gemelo.
 */
async function handleSaveBatchSprints(batchPayloads = []) {
  if (!Array.isArray(batchPayloads) || batchPayloads.length === 0) return

  isSavingSprint.value = true
  isSprintModalOpen.value = false

  const normalizedBatch = batchPayloads.map((rawItem, idx) => {
    const ensuredId = String(
      rawItem?.id || `sprint-${Date.now().toString(36)}-${idx}`
    ).trim()
    return {
      ...rawItem,
      id: ensuredId
    }
  })
  const preRegisteredIds = normalizedBatch.map((item) => item.id).filter(Boolean)
  const dispatchedSprintIds = new Set()

  // Registrar TODOS los sprintId del lote ANTES de insertar optimistamente en sprints.value y de iniciar el primer setDoc
  sprintsStore.registerPendingWriteSprintIds(preRegisteredIds)

  try {
    const createdMetaList = []

    for (const rawItem of normalizedBatch) {
      const { openAfterSave: _unusedOpen, ...itemPayload } = rawItem || {}
      if (itemPayload.name) {
        itemPayload.name = formatCleanSprintTitle(
          itemPayload.name,
          Boolean(itemPayload.startDate || itemPayload.endDate)
        )
      }
      const isCrossSquadTestMode = Boolean(itemPayload.isCrossSquadOverride)
      const uploadedRows =
        Array.isArray(itemPayload.prunedRows) && itemPayload.prunedRows.length > 0
          ? itemPayload.prunedRows
          : []
      const storePayload = isCrossSquadTestMode
        ? { ...itemPayload, prunedRows: null }
        : itemPayload

      dispatchedSprintIds.add(itemPayload.id)
      const savedSprint = await sprintsStore.createNewSprint(
        {
          ...storePayload,
          productId: productId.value
        },
        { skipDeveloperSync: true }
      )

      if (!savedSprint?.id) continue

      let sprintDatasetObj = schemaStore.getSprintDatasetById(savedSprint.id)
      if (
        (!sprintDatasetObj ||
          !Array.isArray(sprintDatasetObj.prunedRows) ||
          sprintDatasetObj.prunedRows.length === 0) &&
        savedSprint.compressedDatasetBase64
      ) {
        try {
          sprintDatasetObj = await schemaStore.hydrateSprintFromFirestorePayload(
            savedSprint.id,
            savedSprint.compressedDatasetBase64,
            {
              sprintName: savedSprint.name,
              squadId: productId.value,
              squadName: currentProject.value?.name,
              productId: productId.value
            }
          )
        } catch (e) {
          console.warn('Error hidratando sprint del lote para sincronizar usuarios:', e)
        }
      }

      const effectiveRows =
        uploadedRows.length > 0
          ? uploadedRows
          : Array.isArray(sprintDatasetObj?.prunedRows)
            ? sprintDatasetObj.prunedRows
            : []

      const safeUserSyncAreaTarget = isCrossSquadTestMode
        ? itemPayload.detectedOriginSquadId ||
          itemPayload.detectedOriginSquadName ||
          'area-general'
        : productId.value

      createdMetaList.push({
        savedSprint,
        rows: effectiveRows,
        originTarget: safeUserSyncAreaTarget,
        isCrossSquadTestMode,
        auditSummary:
          itemPayload.ingestionAuditSummary || sprintDatasetObj?.ingestionAudit || null
      })
    }

    if (createdMetaList.length === 0) return

    const lastCreated = createdMetaList[createdMetaList.length - 1]
    schemaStore.activateSprintDataset?.(lastCreated.savedSprint.id)

    // Ejecutar sincronización de desarrolladores una sola vez al final del lote completo (nunca duplicado dentro de createNewSprint)
    Promise.resolve().then(async () => {
      for (const metaItem of createdMetaList) {
        if (metaItem.rows.length > 0) {
          try {
            await usersStore.syncDevelopersFromCsv(
              metaItem.rows,
              metaItem.savedSprint.name || metaItem.savedSprint.id,
              metaItem.originTarget,
              {
                sprintId: metaItem.savedSprint.id,
                forceRegisterFromCsv: !metaItem.isCrossSquadTestMode
              }
            )
          } catch (e) {
            console.warn('Error sincronizando desarrolladores en lote (background):', e)
          }
        }
      }
    })

    // 1. Si solo quedó 1 archivo en el lote, verificar gemelo contra los Sprints del Portafolio
    if (createdMetaList.length === 1) {
      const onlyItem = createdMetaList[0]
      const twinSingle = findAndCompareTwinSprintReadOnly(
        onlyItem.savedSprint,
        productSprints.value,
        {
          schemaStore,
          portfolioName: currentProject.value.name,
          productId: productId.value,
          targetFallbackRows: onlyItem.rows,
          targetFallbackAudit: onlyItem.auditSummary
        }
      )
      if (twinSingle?.verdictSummary) {
        const kpiTotal =
          twinSingle.verdictSummary.alignedKpiRows?.find((k) => k.key === 'totalTasks')?.leftValue ||
          onlyItem.savedSprint.metrics?.total ||
          twinSingle.verdictSummary.meta?.rowCount
        if (twinSingle.verdictSummary.meta) {
          twinSingle.verdictSummary.meta.totalTasks = kpiTotal
          twinSingle.verdictSummary.meta.rowCount = kpiTotal
        }
        parityLeftSprint.value = twinSingle.leftSprint
        parityRightSprint.value = twinSingle.rightSprint
        selectedCompareSprintIds.value = [
          twinSingle.leftSprint.id,
          twinSingle.rightSprint.id
        ]
        activeParityVerdictSummary.value = twinSingle.verdictSummary
        isSavingSprint.value = false
        isParityVerdictModalOpen.value = true
        return
      }
    }

    // 2. Si el lote subido incluye un par gemelo del mismo Sprint (`Solo Visibles` + `Todas las Columnas`), abrir `SprintParityVerdictModal`
    const batchSprintsOnly = createdMetaList.map((m) => m.savedSprint)
    for (let i = createdMetaList.length - 1; i >= 0; i -= 1) {
      const candidateMeta = createdMetaList[i]
      const twinInBatch = findAndCompareTwinSprintReadOnly(
        candidateMeta.savedSprint,
        batchSprintsOnly,
        {
          schemaStore,
          portfolioName: currentProject.value.name,
          productId: productId.value,
          targetFallbackRows: candidateMeta.rows,
          targetFallbackAudit: candidateMeta.auditSummary
        }
      )
      if (twinInBatch?.verdictSummary) {
        const kpiTotal =
          twinInBatch.verdictSummary.alignedKpiRows?.find((k) => k.key === 'totalTasks')?.leftValue ||
          candidateMeta.savedSprint.metrics?.total ||
          twinInBatch.verdictSummary.meta?.rowCount
        if (twinInBatch.verdictSummary.meta) {
          twinInBatch.verdictSummary.meta.totalTasks = kpiTotal
          twinInBatch.verdictSummary.meta.rowCount = kpiTotal
        }
        parityLeftSprint.value = twinInBatch.leftSprint
        parityRightSprint.value = twinInBatch.rightSprint
        selectedCompareSprintIds.value = [
          twinInBatch.leftSprint.id,
          twinInBatch.rightSprint.id
        ]
        activeParityVerdictSummary.value = twinInBatch.verdictSummary
        isSavingSprint.value = false
        isParityVerdictModalOpen.value = true
        return
      }
    }

    // 3. Si son varios Sprints distintos (ej. 4 Sprints históricos para evolución), dejarlos listos para `Comparar Sprints`
    const createdIds = batchSprintsOnly.map((s) => s.id).filter(Boolean)
    if (createdIds.length >= 2) {
      selectedSprintIdsForComparison.value = createdIds
      selectedCompareSprintIds.value = createdIds.slice(0, 2)
    }

    triggerAlert(
      'Lote de Sprints Creado Con Éxito',
      `Se crearon e hidrataron ${createdMetaList.length} Sprints en ${currentProject.value.name}. Ya están seleccionados y listos para usar «Comparar Sprints».`,
      'success'
    )
  } catch (err) {
    for (const id of preRegisteredIds) {
      if (!dispatchedSprintIds.has(id)) {
        sprintsStore.releasePendingWriteSprintId(id)
      }
    }
    triggerAlert(
      'Error al guardar lote',
      err?.message || 'No se pudieron crear todos los Sprints del lote.',
      'error'
    )
  } finally {
    isSavingSprint.value = false
  }
}

// Modal de Acción Restringida (PIN de Administrador 123456) para eliminación de Sprints
const isRestrictedModalOpen = ref(false)
const restrictedSprint = ref(null)

function handleRequestDeleteSprint(sprint) {
  const sprintObj =
    typeof sprint === 'object' && sprint !== null
      ? sprint
      : productSprints.value.find((s) => s.id === sprint) || { id: sprint, name: 'Sprint' }

  restrictedSprint.value = sprintObj
  isSprintModalOpen.value = false
  isRestrictedModalOpen.value = true
}

function handleAdminDeleteSprint(target) {
  if (!target) return

  const items = Array.isArray(target) ? target : [target]
  const validItems = items.filter((s) => s && (typeof s === 'object' ? s.id : s))
  if (validItems.length === 0) return

  // 1. Cerrar inmediatamente el modal de confirmación / PIN (0ms de espera en UI)
  isRestrictedModalOpen.value = false
  restrictedSprint.value = null

  const ids = validItems.map((s) => (typeof s === 'object' ? s.id : s))
  const firstName = (typeof validItems[0] === 'object' ? validItems[0].name : '') || 'Sprint'
  const displayName = ids.length === 1 ? `«${firstName}»` : `${ids.length} sprints`

  // 2. Limpieza inmediata de estados locales de selección y caché
  for (const id of ids) {
    if (selectedSprintIdsForComparison.value.includes(id)) {
      selectedSprintIdsForComparison.value = selectedSprintIdsForComparison.value.filter(
        (selId) => selId !== id
      )
    }
    schemaStore.clearSchemaContext(id)
    metricsStore.invalidateSprintCaches(id)
  }

  // 3. Eliminación visual inmediata (Optimistic UI: 0ms) sin bloquear la interfaz
  sprintsStore.deleteSprint(ids.length === 1 ? ids[0] : ids)

  // 4. Feedback instantáneo al usuario
  triggerAlert(
    ids.length === 1 ? 'Sprint Eliminado' : 'Sprints Eliminados',
    `El sprint ${displayName} fue eliminado del sistema y desvinculado de todos los usuarios.`,
    'success'
  )
}

/**
 * Dispara la transición reactiva del doble spinner bicolor (400ms)
 */
function triggerScreenTransition() {
  isMobileMenuOpen.value = false
  isTransitioning.value = true
  setTimeout(() => {
    isTransitioning.value = false
  }, 400)
}

let preserveActiveSprintOnUnmount = false

function resetTeamSelectionAndTransientState({
  forceDeactivateSprint = false,
  syncMonthSelect = false
} = {}) {
  metricsStore.clearMultiSprintComparisonSelection()
  selectedCompareSprintIds.value = []
  isParityComparatorOpen.value = false
  parityLeftSprint.value = null
  parityRightSprint.value = null
  isParityVerdictModalOpen.value = false
  activeParityVerdictSummary.value = null
  activeTab.value = 'all'
  sprintSearchQuery.value = ''
  currentPage.value = 1
  isSprintModalOpen.value = false
  selectedSprintToEdit.value = null
  isNewSprint.value = true
  isRestrictedModalOpen.value = false
  restrictedSprint.value = null
  alertModalState.value = {
    open: false,
    title: '',
    message: '',
    type: 'success'
  }
  isMonthlyAuditModalOpen.value = false
  monthlyAuditSearch.value = ''
  monthlyAuditDeveloperFilter.value = null
  lockedMonthlyDeveloper.value = null
  hasManualConsolidatedMonthSelection.value = false
  if (syncMonthSelect) {
    selectedConsolidatedMonthKey.value =
      sortedConsolidatedMonths.value[0]?.monthKey || ''
  }
  hoveredTipId.value = null
  pinnedTipId.value = null
  cleanupDrag()

  const activeSid = String(schemaStore.activeSprintId || '').trim()
  const belongsToCurrentTeam =
    Boolean(activeSid) &&
    (productSprints.value || []).some((sp) => sp?.id === activeSid)

  if (forceDeactivateSprint || (activeSid && !belongsToCurrentTeam)) {
    schemaStore.deactivateActiveSprintContext?.()
    metricsStore.clearActiveSprintSelectionContext?.()
  }
}

// Aislamiento reactivo inmediato al entrar o cambiar de equipo/proyecto en ruta
watch(
  productId,
  (nextId, prevId) => {
    const isSwitchingTeam = prevId !== undefined && nextId !== prevId
    resetTeamSelectionAndTransientState({
      forceDeactivateSprint: isSwitchingTeam,
      syncMonthSelect: isSwitchingTeam
    })
    if (isSwitchingTeam) {
      triggerScreenTransition()
    }
  },
  { immediate: true }
)

onBeforeRouteLeave((to) => {
  const nextProductId = String(to?.params?.productId ?? '').trim()
  const staysInSameTeam = Boolean(nextProductId && nextProductId === productId.value)
  preserveActiveSprintOnUnmount = staysInSameTeam
  resetTeamSelectionAndTransientState({
    forceDeactivateSprint: !staysInSameTeam,
    syncMonthSelect: false
  })
})

onMounted(() => {
  preserveActiveSprintOnUnmount = false
  portfolioStore.initRealtimeSubscription()
  sprintsStore.initRealtimeSubscription()
  triggerScreenTransition()
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', handleGlobalTipPointerDown)
    window.addEventListener('keydown', handleGlobalTipKeyDown)
  }
})

onUnmounted(() => {
  resetTeamSelectionAndTransientState({
    forceDeactivateSprint: !preserveActiveSprintOnUnmount,
    syncMonthSelect: false
  })
  preserveActiveSprintOnUnmount = false
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointerdown', handleGlobalTipPointerDown)
    window.removeEventListener('keydown', handleGlobalTipKeyDown)
  }
})

function navigateToSprintMetrics(sprintId) {
  isMobileMenuOpen.value = false
  const targetId = sprintId || 'sprint-08'
  preserveActiveSprintOnUnmount = true
  if (targetId && schemaStore?.activateSprintDataset) {
    try {
      schemaStore.activateSprintDataset(targetId)
    } catch (e) {
      console.warn('Error pre-activando dataset del sprint antes de navegar:', e)
    }
  }
  router.push(`/proyecto/${productId.value}/sprints/${targetId}`)
}

// Breadcrumbs unificados: Portafolios / Proyecto
const breadcrumbItems = computed(() => [
  { label: 'Portafolios', to: '/dashboard', icon: Layers },
  { label: currentProject.value.name }
])
</script>

<template>
  <MainLayout
    v-model:mobile-open="isMobileMenuOpen"
    active-menu="dashboard"
    :areas-count="areasStore.areas.length"
  >
      <!-- ====================================================================
           1. DOBLE SPINNER BICOLOR GRANDE (1.7s / 1700ms)
           ==================================================================== -->
      <NeonTransitionSpinner
        v-if="isTransitioning"
        :text="`Cargando Sprints de ${currentProject.name}...`"
      />

      <!-- ====================================================================
           2. VISTA DE SPRINTS DINÁMICA CON CAPACIDAD DE CREACIÓN
           ==================================================================== -->
      <div v-else class="space-y-6 w-full">
        <!-- Barra superior de Breadcrumbs unificada -->
        <AppBreadcrumbBar :items="breadcrumbItems" />

        <!-- CONTENEDOR 1: Encabezado / Identificador Técnico del Producto (Estilo Jira / DevOps) -->
        <header class="rounded-2xl border border-white/[0.07] bg-[#0B0F17] p-5 sm:p-7 backdrop-blur-xl shadow-xl">
          <div class="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
            <!-- Bloque Izquierdo: Título y Metadatos Técnicos -->
            <div class="space-y-3.5 max-w-2xl">
              <div class="flex items-center gap-2.5 flex-wrap">
                <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  Sprints de {{ currentProject.name }}
                </h1>
              </div>

              <!-- Badges de Identificador Técnico Estilo Jira / DevOps -->
              <div class="flex items-center gap-2.5 flex-wrap text-xs font-mono">
                <!-- 1. Key del Proyecto Jira/DevOps en Cian con Glow -->
                <span class="inline-flex items-center gap-1.5 rounded-lg border border-[#22D3EE]/45 bg-[#22D3EE]/12 px-3 py-1 font-bold text-[#22D3EE] shadow-[0_0_12px_rgba(34,211,238,0.22)]">
                  <span>{{ projectJiraKey }}</span>
                </span>

                <!-- 2. Tag de Arquitectura del Producto -->
                <span
                  v-if="currentProject.tag"
                  class="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#070A0F] px-3 py-1 font-semibold text-slate-300 text-[11px] tracking-wider uppercase"
                >
                  {{ currentProject.tag }}
                </span>
              </div>

              <p class="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Gestión operativa y planificación de ciclos de entrega. Marca 2 o más Sprints en «Seleccionar para comparar» para contrastar lado a lado los 7 KPIs Core, métricas fijadas y gráficas interactivas.
              </p>
            </div>

            <!-- Bloque Derecho: 4 Cajas de Gestión Operativa (Sin métricas redundantes) -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3.5 w-full lg:w-auto shrink-0">
              <div class="rounded-xl border border-white/[0.07] bg-[#070A0F] p-3 sm:p-4 text-center min-w-[85px] sm:min-w-[105px]">
                <p class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Total Sprints
                </p>
                <p class="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-white">
                  {{ headerSprintSummary.total }}
                </p>
                <p class="text-[10px] text-slate-500 mt-0.5">Registrados</p>
              </div>

              <div class="rounded-xl border border-white/[0.07] bg-[#070A0F] p-3 sm:p-4 text-center min-w-[85px] sm:min-w-[105px]">
                <p class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Sprint Activo
                </p>
                <p class="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-[#BEF264]">
                  {{ headerSprintSummary.active }}
                </p>
                <p class="text-[10px] text-slate-500 mt-0.5">En ejecución</p>
              </div>

              <div class="rounded-xl border border-white/[0.07] bg-[#070A0F] p-3 sm:p-4 text-center min-w-[85px] sm:min-w-[105px]">
                <p class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Planificados
                </p>
                <p class="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-[#22D3EE]">
                  {{ headerSprintSummary.planned }}
                </p>
                <p class="text-[10px] text-slate-500 mt-0.5">En espera</p>
              </div>

              <div class="rounded-xl border border-white/[0.07] bg-[#070A0F] p-3 sm:p-4 text-center min-w-[85px] sm:min-w-[105px]">
                <p class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Sprint Cerrado
                </p>
                <p class="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-rose-400">
                  {{ headerSprintSummary.closed }}
                </p>
                <p class="text-[10px] text-slate-500 mt-0.5">Finalizados</p>
              </div>
            </div>
          </div>
        </header>

        <!-- BARRA COMPACTA EXCLUSIVA APP WEB (ID 004): CONSOLIDADO MENSUAL DE HORAS SIN TAREAS REPETIDAS -->
        <section
          v-if="isAppWebProduct && sprints.length >= 1 && activeMonthlySummary"
          aria-label="Consolidado Mensual de Horas sin tareas repetidas"
          class="relative z-30 rounded-2xl border border-[#1e293b] bg-[#0B0F19] p-4 sm:p-5 shadow-xl space-y-3.5"
        >
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <!-- Izquierda: Título + Tooltip + Selector de Mes -->
            <div class="flex flex-col sm:flex-row sm:items-center gap-3 flex-wrap min-w-0">
              <div class="flex items-center gap-2 min-w-0">
                <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#00D4FF]/30 bg-[#111827] text-[#00D4FF]">
                  <Clock class="h-4 w-4" />
                </span>
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <div
                      data-exec-tip-container
                      class="relative inline-flex items-center gap-1.5"
                      @mouseenter="onTipMouseEnter('monthly_rule')"
                      @mouseleave="onTipMouseLeave('monthly_rule')"
                    >
                      <button
                        type="button"
                        class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/monthtip"
                        :aria-expanded="isTipOpen('monthly_rule') ? 'true' : 'false'"
                        title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                        @click.stop="toggleTipPin('monthly_rule')"
                      >
                        <h2
                          class="text-sm sm:text-base font-bold tracking-tight transition-colors"
                          :class="isTipOpen('monthly_rule') ? 'text-[#00D4FF]' : 'text-white group-hover/monthtip:text-[#00D4FF]'"
                        >
                          Consolidado Mensual de Horas (Sin Tareas Repetidas)
                        </h2>
                        <span
                          class="inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                          :class="
                            isTipPinned('monthly_rule')
                              ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                              : isTipOpen('monthly_rule')
                                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                                : 'bg-[#111827] text-slate-400 border-white/15 group-hover/monthtip:text-cyan-300 group-hover/monthtip:border-cyan-400/50'
                          "
                        >
                          <Info class="w-3 h-3" />
                        </span>
                      </button>

                      <!-- Tooltip Ejecutivo Fijable -->
                      <div
                        v-show="isTipOpen('monthly_rule')"
                        role="dialog"
                        aria-label="Regla Cero Doble Conteo"
                        class="absolute left-0 top-full mt-2 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                        :class="isTipPinned('monthly_rule') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-[#00D4FF]/40'"
                        @click.stop
                      >
                        <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                          <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                            <span class="text-[11px] font-bold font-mono text-[#00D4FF] uppercase tracking-wider">
                              Regla Cero Doble Conteo
                            </span>
                            <span
                              class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                              :class="
                                isTipPinned('monthly_rule')
                                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                                  : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                              "
                            >
                              {{ isTipPinned('monthly_rule') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                            </span>
                          </div>
                          <button
                            v-if="isTipPinned('monthly_rule')"
                            type="button"
                            class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                            title="Cerrar guía fija"
                            @click.stop="closeTip('monthly_rule')"
                          >
                            <X class="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5">
                          <p class="text-xs text-slate-200 leading-relaxed">
                            El cálculo consolida los Sprints quincenales cargados dentro de ese mes sin duplicar tareas: si un mismo Task ID aparece en varios Sprints o cortes CSV del mes, sus horas se cuentan una sola vez.
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono mt-0.5">
                    <span class="text-[#A3E635] font-semibold">
                      {{ activeMonthlySummary.fullMonthHeaderLabel }}
                    </span>
                    <span class="text-slate-600">·</span>
                    <span class="text-slate-400">
                      {{ activeMonthlySummary.uniqueTasksCount }} tareas únicas ({{ activeMonthlySummary.uniqueTasksWithHours }} con horas) · {{ activeMonthlySummary.omittedDuplicateTaskCount }} duplicadas omitidas
                    </span>
                  </div>
                </div>
              </div>

              <!-- Selector de mes preseleccionado en el más reciente (con nombre explícito del Sprint) -->
              <div class="relative shrink-0 max-w-full">
                <Calendar class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#00D4FF]" />
                <select
                  v-model="selectedConsolidatedMonthKey"
                  aria-label="Seleccionar mes del consolidado de horas"
                  class="h-8 max-w-full rounded-xl border border-white/15 bg-[#111827] pl-8 pr-7 text-xs font-mono font-semibold text-white focus:border-[#00D4FF] focus:outline-none appearance-none cursor-pointer truncate"
                  @change="hasManualConsolidatedMonthSelection = true"
                >
                  <option
                    v-for="m in sortedConsolidatedMonths"
                    :key="m.monthKey"
                    :value="m.monthKey"
                  >
                    {{ m.dropdownOptionLabel || m.fullMonthHeaderLabel || m.monthLabel }}
                  </option>
                </select>
                <ChevronDown class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              </div>
            </div>

            <!-- Derecha: Total de Horas Netas del Mes + Tooltip ⓘ fijable + acceso a Modal Auditor General -->
            <div
              data-exec-tip-container
              class="relative shrink-0 self-start lg:self-auto"
              @mouseenter="onTipMouseEnter('monthly_net_hours')"
              @mouseleave="onTipMouseLeave('monthly_net_hours')"
            >
              <div
                role="button"
                tabindex="0"
                class="cursor-pointer flex items-center gap-3 rounded-xl border border-[#00D4FF]/30 bg-[#111827] hover:border-[#00D4FF] hover:bg-[#162033] px-4 py-2.5 transition-all text-right"
                title="Abrir modal auditor general del consolidado mensual"
                @click="openMonthlyAuditModal(null)"
                @keydown.enter="openMonthlyAuditModal(null)"
              >
                <div>
                  <span class="inline-flex items-center justify-end gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-300">
                    <span>Horas Netas del Mes · Auditar ↗</span>
                    <button
                      type="button"
                      class="cursor-pointer inline-flex items-center justify-center w-4 h-4 rounded-full border transition-all shrink-0"
                      :class="
                        isTipPinned('monthly_net_hours')
                          ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                          : isTipOpen('monthly_net_hours')
                            ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                            : 'bg-[#111827] text-slate-400 border-white/15 hover:text-cyan-300 hover:border-cyan-400/50'
                      "
                      :aria-expanded="isTipOpen('monthly_net_hours') ? 'true' : 'false'"
                      title="Pasa el mouse para ver el detalle o haz clic en ⓘ para fijarlo"
                      @click.stop="toggleTipPin('monthly_net_hours')"
                    >
                      <Info class="w-3 h-3" />
                    </button>
                  </span>
                  <strong class="block font-mono text-xl sm:text-2xl font-extrabold text-[#00D4FF] tabular-nums mt-0.5">
                    {{ activeMonthlySummary.formattedHours }}
                  </strong>
                </div>
              </div>

              <!-- Tooltip interactivo ⓘ fijable con aporte por Sprint -->
              <div
                v-show="isTipOpen('monthly_net_hours')"
                role="dialog"
                aria-label="Horas Netas del Mes"
                class="absolute right-0 top-full mt-2 w-80 sm:w-96 rounded-xl border bg-[#0B0F19]/98 p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                :class="isTipPinned('monthly_net_hours') ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-[#00D4FF]/40'"
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                  <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span class="text-[11px] font-mono font-bold uppercase tracking-wider text-[#00D4FF]">
                      Horas Netas del Mes
                    </span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                      :class="
                        isTipPinned('monthly_net_hours')
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                      "
                    >
                      {{ isTipPinned('monthly_net_hours') ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                    </span>
                  </div>
                  <button
                    v-if="isTipPinned('monthly_net_hours')"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                    title="Cerrar guía fija"
                    @click.stop="closeTip('monthly_net_hours')"
                  >
                    <X class="w-3.5 h-3.5" />
                  </button>
                </div>
                <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-2">
                  <p class="text-xs text-slate-200 leading-relaxed">
                    Las horas ya están consolidadas por tarea (sin sumar tareas repetidas entre sprints o cargas del mismo mes) para no inflar el total real.
                  </p>
                  <p
                    v-if="appWebSprintsBreakdownTooltipLine"
                    class="pt-2 border-t border-white/[0.08] font-mono text-[11px] font-semibold text-[#A3E635] leading-relaxed"
                  >
                    {{ appWebSprintsBreakdownTooltipLine }}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <!-- Mini-tarjetas horizontales proporcionales por desarrollador con tooltip y click a auditoría -->
          <div
            v-if="activeMonthlyDevelopersWithHours.length > 0"
            class="pt-3 border-t border-white/[0.06] space-y-2"
          >
            <div class="flex items-center justify-between text-[11px] font-semibold text-slate-400">
              <span>Por desarrollador:</span>
              <span class="text-[10.5px] text-slate-500 hidden sm:inline">
                Pasa el cursor para ver tareas · Clic para auditar
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
              <button
                v-for="dev in activeMonthlyDevelopersWithHours"
                :key="`month-dev-${dev.key}`"
                type="button"
                class="group/mdev relative cursor-pointer rounded-xl border bg-[#111827] hover:bg-[#162033] px-4 py-3 text-left transition-all duration-200 flex flex-col justify-between gap-2"
                :class="
                  dev.isUnassigned
                    ? 'border-amber-400/35 hover:border-amber-400/70'
                    : 'border-[#1e293b] hover:border-[#00D4FF]/60'
                "
                @click="openMonthlyAuditModal(dev)"
              >
                <div class="flex items-center justify-between gap-2 min-w-0">
                  <span class="inline-flex items-center gap-2 min-w-0">
                    <span
                      class="h-2 w-2 rounded-full shrink-0"
                      :class="dev.isUnassigned ? 'bg-amber-400' : 'bg-[#A3E635]'"
                    />
                    <span class="font-sans text-sm font-bold text-white truncate">
                      {{ dev.name }}
                    </span>
                  </span>
                  <span class="rounded-md border border-white/[0.08] bg-[#0B0F19] px-2 py-0.5 font-mono text-xs font-bold text-slate-200 tabular-nums shrink-0">
                    {{ dev.formattedSharePercent || formatCommaPct(dev.sharePercent) }}%
                  </span>
                </div>

                <div class="flex items-baseline justify-between gap-2">
                  <strong class="font-mono text-lg sm:text-xl font-extrabold text-[#00D4FF] tabular-nums tracking-tight">
                    {{ dev.formattedHours }}
                  </strong>
                  <span class="text-[11px] font-mono text-slate-400 group-hover/mdev:text-[#00D4FF] transition-colors">
                    {{ dev.tasksWithHoursCount || dev.tasksWithHours?.length || 0 }} con horas ↗
                  </span>
                </div>

                <div class="h-1.5 w-full rounded-full bg-[#0B0F19] overflow-hidden">
                  <div
                    class="h-full rounded-full transition-all duration-300"
                    :class="
                      dev.isUnassigned
                        ? 'bg-amber-400'
                        : 'bg-gradient-to-r from-[#00D4FF] to-[#A3E635]'
                    "
                    :style="{ width: `${Math.min(100, Math.max(4, Number(dev.sharePercent || 0)))}%` }"
                  />
                </div>

                <!-- Tooltip limpio al hacer hover con las tareas con horas del desarrollador -->
                <div
                  v-if="dev.tasksWithHours && dev.tasksWithHours.length > 0"
                  class="pointer-events-none absolute bottom-full left-0 mb-2 hidden group-hover/mdev:flex flex-col z-50 w-72 sm:w-80 rounded-xl border border-[#00D4FF]/35 bg-[#0B0F19]/95 p-3 shadow-[0_14px_38px_rgba(0,0,0,0.9)] backdrop-blur-md text-left"
                >
                  <div class="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-1.5 mb-2">
                    <span class="text-xs font-bold text-white truncate">{{ dev.name }}</span>
                    <span class="font-mono text-xs font-bold text-[#00D4FF] tabular-nums shrink-0">
                      {{ dev.formattedHours }} ({{ dev.formattedSharePercent || formatCommaPct(dev.sharePercent) }}%)
                    </span>
                  </div>
                  <div class="space-y-1.5 max-h-48 overflow-y-auto">
                    <div
                      v-for="(tItem, tIdx) in dev.tasksWithHours.slice(0, 8)"
                      :key="`mdev-tip-${dev.key}-${tItem.taskId}-${tIdx}`"
                      class="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span class="text-slate-200 truncate font-sans">
                        {{ tItem.taskName }}
                      </span>
                      <strong class="font-mono text-[#00D4FF] tabular-nums shrink-0">
                        · {{ tItem.formattedHours }}
                      </strong>
                    </div>
                    <p
                      v-if="dev.tasksWithHours.length > 8"
                      class="text-[10.5px] font-mono text-slate-400 pt-0.5"
                    >
                      +{{ dev.tasksWithHours.length - 8 }} tarea(s) adicional(es)
                    </p>
                  </div>
                  <p class="mt-2 pt-1.5 border-t border-white/[0.06] text-[10px] font-mono text-slate-400">
                    Clic para abrir Auditoría Mensual exclusiva de {{ dev.name }}
                  </p>
                </div>
              </button>
            </div>
          </div>
        </section>

        <!-- CONTENEDOR 2: Espacio de Trabajo de Sprints (Filtros + Selección Multi-Sprint + Drag & Drop + Paginador) -->
        <section class="rounded-2xl border border-white/[0.07] bg-[#0B0F17] p-5 sm:p-6 backdrop-blur-xl shadow-2xl space-y-5">
          <!-- Barra Superior: Filtros por Pestaña + Buscador + Comparativa Multi-Sprint (2+) + Botón Nuevo Sprint -->
          <div class="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
            <!-- Pestañas de Filtrado con Efecto Glow -->
            <div class="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0 no-scrollbar">
              <!-- 1. Todos -->
              <button
                type="button"
                class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-all duration-200 flex items-center gap-1.5"
                :class="activeTab === 'all'
                  ? 'border border-[#BEF264] bg-[#BEF264] text-[#070A0F] font-bold shadow-[0_0_15px_rgba(190,242,100,0.35)] hover:shadow-[0_0_22px_rgba(34,211,238,0.85)] hover:border-[#22D3EE] hover:bg-[#22D3EE]'
                  : 'bg-[#070A0F] border border-white/[0.07] text-slate-300 hover:bg-white/[0.06] hover:text-white hover:border-[#22D3EE]/70'"
                @click="activeTab = 'all'"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="activeTab === 'all' ? 'bg-[#070A0F]' : 'bg-[#22D3EE]'" />
                <span>Todos ({{ counts.all }})</span>
              </button>

              <!-- 2. En curso (Activo) -->
              <button
                type="button"
                class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-all duration-200 flex items-center gap-1.5"
                :class="activeTab === 'active'
                  ? 'border border-[#BEF264] bg-[#BEF264] text-[#070A0F] font-bold shadow-[0_0_15px_rgba(190,242,100,0.35)] hover:shadow-[0_0_22px_rgba(34,211,238,0.85)] hover:border-[#22D3EE] hover:bg-[#22D3EE]'
                  : 'bg-[#070A0F] border border-white/[0.07] text-slate-300 hover:bg-white/[0.06] hover:text-white hover:border-[#22D3EE]/70'"
                @click="activeTab = 'active'"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="activeTab === 'active' ? 'bg-[#070A0F]' : 'bg-[#BEF264]'" />
                <span>En curso (Activo)</span>
              </button>

              <!-- 3. Planificados -->
              <button
                type="button"
                class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-all duration-200 flex items-center gap-1.5"
                :class="activeTab === 'planned'
                  ? 'border border-[#BEF264] bg-[#BEF264] text-[#070A0F] font-bold shadow-[0_0_15px_rgba(190,242,100,0.35)] hover:shadow-[0_0_22px_rgba(34,211,238,0.85)] hover:border-[#22D3EE] hover:bg-[#22D3EE]'
                  : 'bg-[#070A0F] border border-white/[0.07] text-slate-300 hover:bg-white/[0.06] hover:text-white hover:border-[#22D3EE]/70'"
                @click="activeTab = 'planned'"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="activeTab === 'planned' ? 'bg-[#070A0F]' : 'bg-amber-400'" />
                <span>Planificados</span>
              </button>

              <!-- 4. Finalizados (De último) -->
              <button
                type="button"
                class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-all duration-200 flex items-center gap-1.5"
                :class="activeTab === 'closed'
                  ? 'border border-[#BEF264] bg-[#BEF264] text-[#070A0F] font-bold shadow-[0_0_15px_rgba(190,242,100,0.35)] hover:shadow-[0_0_22px_rgba(34,211,238,0.85)] hover:border-[#22D3EE] hover:bg-[#22D3EE]'
                  : 'bg-[#070A0F] border border-white/[0.07] text-slate-300 hover:bg-white/[0.06] hover:text-white hover:border-[#22D3EE]/70'"
                @click="activeTab = 'closed'"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="activeTab === 'closed' ? 'bg-[#070A0F]' : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)]'" />
                <span>Finalizados</span>
              </button>
            </div>

            <!-- Buscador + Botón Comparativa Multi-Sprint (2+) + QA A/B + Botón Nuevo Sprint -->
            <div class="flex items-center gap-2.5 flex-wrap">
              <div class="relative flex-1 sm:w-56 min-w-[180px]">
                <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  v-model="sprintSearchQuery"
                  type="text"
                  placeholder="Buscar por Sprint..."
                  class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] py-2 pr-3 pl-8 text-xs text-white placeholder-slate-500 transition focus:border-[#22D3EE] focus:shadow-[0_0_15px_rgba(34,211,238,0.35)] focus:outline-none"
                />
              </div>

              <!-- BOTÓN PRINCIPAL MULTI-SPRINT (2+ SPRINTS): Abre MultiSprintComparisonModal.vue -->
              <div v-if="sprints.length > 0" class="inline-flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  :disabled="selectedSprintIdsForComparison.length < 2 || isComputingMultiSprint"
                  class="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs transition-all duration-200 shrink-0"
                  :class="
                    selectedSprintIdsForComparison.length >= 2
                      ? 'cursor-pointer border border-[#22D3EE] bg-[#22D3EE] font-extrabold text-[#070A0F] shadow-[0_0_22px_rgba(34,211,238,0.55)] hover:bg-[#BEF264] hover:border-[#BEF264] hover:shadow-[0_0_24px_rgba(190,242,100,0.7)] active:scale-95'
                      : 'cursor-not-allowed border border-white/15 bg-[#070A0F] font-semibold text-slate-400 opacity-75'
                  "
                  :title="
                    selectedSprintIdsForComparison.length >= 2
                      ? `Abrir Comparativa Multi-Sprint (${selectedSprintIdsForComparison.length} Sprints seleccionados: 7 KPIs + Métricas Fijadas + Gráficas)`
                      : 'Marca «Seleccionar para comparar» en 2 o más tarjetas de Sprint para habilitar la comparativa Multi-Sprint'
                  "
                  @click="handleOpenMultiSprintComparisonModal(false)"
                >
                  <Loader2
                    v-if="isComputingMultiSprint"
                    class="h-3.5 w-3.5 animate-spin text-[#070A0F]"
                  />
                  <BarChart3 v-else class="h-3.5 w-3.5" />
                  <span>
                    {{
                      selectedSprintIdsForComparison.length >= 2
                        ? `Comparar Sprints (${selectedSprintIdsForComparison.length})`
                        : `Comparar Sprints (${selectedSprintIdsForComparison.length}/2+)`
                    }}
                  </span>
                </button>

                <button
                  v-if="selectedSprintIdsForComparison.length > 0"
                  type="button"
                  class="cursor-pointer inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-[#070A0F] text-slate-300 hover:border-rose-500/50 hover:text-rose-300 transition"
                  title="Limpiar selección de Sprints para comparar"
                  @click="handleClearMultiSprintSelection"
                >
                  <X class="h-3.5 w-3.5" />
                </button>
              </div>

              <!-- Botón Secundario QA A/B (Ventana Dividida de Paridad CSV) -->
              <button
                v-if="sprints.length >= 2"
                type="button"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#070A0F] px-3 py-2 text-xs font-semibold text-slate-300 transition-all duration-200 hover:border-[#22D3EE]/70 hover:text-[#22D3EE] active:scale-95 shrink-0"
                title="Laboratorio QA A/B en ventana dividida (2 Sprints)"
                @click="handleOpenParityComparator"
              >
                <span>🧪 Paridad A/B</span>
              </button>

              <button
                v-if="sprints.length > 0"
                type="button"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-transparent bg-[#BEF264] px-4 py-2 text-xs font-bold text-[#070A0F] shadow-[0_0_18px_rgba(190,242,100,0.35)] transition-all duration-200 hover:bg-[#22D3EE] hover:border-[#22D3EE] hover:shadow-[0_0_25px_rgba(34,211,238,0.85)] active:scale-95 shrink-0"
                @click="openCreateSprintModal"
              >
                <Plus class="h-4 w-4 stroke-[2.5]" />
                <span>Nuevo Sprint</span>
              </button>
            </div>
          </div>

          <!-- Franja de Estado de Selección Multi-Sprint (visible cuando hay 1+ Sprints marcados) -->
          <div
            v-if="selectedSprintIdsForComparison.length > 0"
            class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs transition-all"
            :class="
              selectedSprintIdsForComparison.length >= 2
                ? 'border-[#22D3EE]/45 bg-[#070A0F] text-slate-100 shadow-[0_0_20px_rgba(34,211,238,0.12)]'
                : 'border-white/15 bg-[#070A0F]/80 text-slate-300'
            "
          >
            <div class="flex items-center gap-2.5 flex-wrap">
              <span
                class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-0.5 font-mono text-[11px] font-extrabold"
                :class="
                  selectedSprintIdsForComparison.length >= 2
                    ? 'bg-[#BEF264] text-[#070A0F]'
                    : 'bg-white/10 text-slate-200'
                "
              >
                {{ selectedSprintIdsForComparison.length }}
                {{ selectedSprintIdsForComparison.length === 1 ? 'SPRINT MARCADO' : 'SPRINTS MARCADOS' }}
              </span>
              <span v-if="selectedSprintIdsForComparison.length === 1" class="text-slate-300">
                Marca al menos <strong class="text-[#22D3EE]">1 Sprint adicional</strong> en «Seleccionar para comparar» para habilitar la comparativa Multi-Sprint.
              </span>
              <span v-else class="text-slate-200">
                Listos para contrastar los <strong class="text-[#BEF264]">7 KPIs Core</strong>, métricas fijadas globales y gráficas interactivas (cero listados de tareas).
              </span>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <button
                type="button"
                class="cursor-pointer rounded-lg border border-white/15 bg-[#0B0F17] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white transition"
                @click="handleClearMultiSprintSelection"
              >
                Limpiar selección
              </button>
            </div>
          </div>

          <!-- LISTA DINÁMICA DE TARJETAS DE SPRINTS (AGRUPACIÓN VISUAL DE PARIDAD 2 EN 2) -->
          <div v-if="groupedPaginatedSprints.length > 0">
            <template
              v-for="(group, groupIdx) in groupedPaginatedSprints"
              :key="group.groupKey"
            >
              <div
                :class="[
                  group.isParityGroup ? 'parity-sprint-group transition-all duration-200' : '',
                  group.isParityGroup && draggedGroupKey === group.groupKey ? 'opacity-45 scale-[0.99]' : '',
                  group.isParityGroup && dragOverGroupKey === group.groupKey
                    ? 'ring-2 ring-[#22D3EE] shadow-[0_0_28px_rgba(34,211,238,0.32)] !border-[#22D3EE]'
                    : ''
                ]"
                @dragover.prevent="onParityGroupDragOver($event, group)"
                @dragleave="onParityGroupDragLeave($event, group)"
                @drop.prevent.stop="onParityGroupDrop(group)"
              >
                <!-- Cabecera de contenedor GRUPO PARIDAD arrastrable para mover el bloque de 2 en 2 -->
                <div
                  v-if="group.isParityGroup"
                  draggable="true"
                  class="parity-sprint-group__header cursor-grab active:cursor-grabbing select-none"
                  title="Arrastra esta cabecera para mover el bloque completo de 2 en 2"
                  @dragstart.stop="onParityGroupDragStart($event, group)"
                  @dragend="onSprintDragEnd"
                >
                  <span
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-cyan-400/35 bg-[#0B0F17] text-cyan-300/85 hover:text-[#22D3EE] hover:border-[#22D3EE] hover:bg-cyan-500/15 transition-all shrink-0 pointer-events-none"
                    aria-hidden="true"
                  >
                    <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                  </span>
                  <span class="parity-sprint-group__eyebrow text-cyan">GRUPO PARIDAD</span>
                  <span class="parity-sprint-group__dot" aria-hidden="true">·</span>
                  <span class="parity-sprint-group__title">{{ group.headerSuffixText }}</span>
                </div>

                <div :class="group.isParityGroup ? 'space-y-4' : ''">
                  <article
                    v-for="sprint in group.sprints"
                    :key="sprint.id"
                    draggable="true"
                    class="relative overflow-hidden rounded-2xl p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
                    :class="[
                      draggedSprintId === sprint.id ? 'opacity-40 scale-[0.98]' : '',
                      dragOverSprintId === sprint.id ? 'ring-2 ring-[#22D3EE] shadow-[0_0_30px_rgba(34,211,238,0.4)] border-[#22D3EE]' : '',
                      getCompareSelectionOrder(sprint.id) > 0
                        ? 'border-2 !border-[#22D3EE] ring-2 ring-[#22D3EE]/55 bg-[#070A0F] shadow-[0_0_32px_rgba(34,211,238,0.22)]'
                        : sprint.status === 'active'
                          ? 'border-2 border-[#BEF264] bg-[#070A0F]/95 shadow-[0_0_35px_rgba(190,242,100,0.14)]'
                          : sprint.status === 'closed'
                            ? 'border-2 border-rose-500/80 bg-[#070A0F]/95 shadow-[0_0_30px_rgba(244,63,94,0.16)]'
                            : 'border-2 border-dashed border-amber-400/50 bg-[#070A0F]/80 shadow-[0_0_25px_rgba(251,191,36,0.12)]'
                    ]"
                    @dragstart.stop="onSprintDragStart($event, sprint.id)"
                    @dragover.prevent="onSprintDragOver($event, sprint.id, group)"
                    @dragleave="onSprintDragLeave($event, sprint.id)"
                    @drop.prevent.stop="onSprintDrop(sprint, group)"
                    @dragend="onSprintDragEnd"
                  >
                    <div class="flex flex-col lg:flex-row items-center justify-between gap-6 lg:gap-8">
                      <!-- Columna Izquierda: Selección Multi-Sprint, Info, Fechas, Título -->
                      <div class="w-full lg:flex-1 space-y-3 min-w-0">
                        <div class="flex items-center gap-2.5 flex-wrap">
                          <!-- Casilla de Selección Múltiple (2+ Sprints): 'Seleccionar para comparar' -->
                          <button
                            type="button"
                            draggable="false"
                            class="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold transition-all duration-200 cursor-pointer shrink-0 select-none active:scale-95"
                            :class="[
                              getCompareSelectionOrder(sprint.id) > 0
                                ? 'border border-[#22D3EE] bg-[#22D3EE]/15 text-[#22D3EE] shadow-[0_0_14px_rgba(34,211,238,0.3)]'
                                : 'border border-white/20 bg-[#0B0F17] text-slate-300 hover:border-[#22D3EE] hover:text-[#22D3EE]'
                            ]"
                            :title="
                              getCompareSelectionOrder(sprint.id) > 0
                                ? `Sprint #${getCompareSelectionOrder(sprint.id)} seleccionado para comparar — Clic para desmarcar`
                                : 'Seleccionar para comparar en el modal Multi-Sprint (2 o más Sprints)'
                            "
                            aria-label="Seleccionar para comparar"
                            @mousedown.stop
                            @click.stop="toggleSprintForComparison(sprint)"
                          >
                            <span
                              v-if="getCompareSelectionOrder(sprint.id) > 0"
                              class="inline-flex h-4 min-w-[18px] items-center justify-center rounded bg-[#BEF264] px-1 font-mono text-[10px] font-extrabold text-[#070A0F]"
                            >
                              #{{ getCompareSelectionOrder(sprint.id) }}
                            </span>
                            <span
                              v-else
                              class="h-3.5 w-3.5 rounded-[3px] border border-slate-400/80 pointer-events-none shrink-0"
                            />
                            <span>
                              {{
                                getCompareSelectionOrder(sprint.id) > 0
                                  ? 'Seleccionado para comparar'
                                  : 'Seleccionar para comparar'
                              }}
                            </span>
                          </button>

                          <!-- Botón de Arrastre en la caja del sprint -->
                          <span
                            class="inline-flex items-center justify-center h-7 w-7 rounded-lg border border-white/[0.07] bg-[#0B0F17] text-slate-400 hover:text-[#22D3EE] hover:border-[#22D3EE]/60 hover:bg-[#22D3EE]/10 cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                            title="Arrastrar para mover este sprint entre pares o cambiar su posición"
                            aria-hidden="true"
                            @click.stop
                          >
                            <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                          </span>

                          <!-- Badges de Estado Homologados con Glow -->
                          <span
                            v-if="sprint.status === 'active'"
                            class="badge-sprint-active inline-flex items-center rounded-full bg-[#BEF264] px-3 py-0.5 text-[10px] font-medium text-[#070A0F] uppercase tracking-wider"
                          >
                            SPRINT ACTIVO
                          </span>
                          <span
                            v-else-if="sprint.status === 'planned'"
                            class="badge-sprint-planned inline-flex items-center rounded-full bg-amber-400/20 border border-amber-400/50 px-3 py-0.5 text-[10px] font-medium text-amber-300 uppercase tracking-wider"
                          >
                            EN PLANIFICACIÓN
                          </span>
                          <span
                            v-else-if="sprint.status === 'closed'"
                            class="badge-sprint-closed inline-flex items-center rounded-full bg-rose-500/20 border border-rose-500/50 px-3 py-0.5 text-[10px] font-medium text-rose-300 uppercase tracking-wider"
                          >
                            SPRINT CERRADO
                          </span>
                          <span
                            v-else
                            class="inline-flex items-center rounded-full bg-slate-800/80 border border-white/[0.07] px-3 py-0.5 text-[10px] font-medium text-slate-300 uppercase tracking-wider"
                          >
                            {{ sprint.status || 'SIN ESTADO' }}
                          </span>

                          <!-- Píldora Superior de Esquema CSV ('CSV Vista Activa · X columnas' / 'CSV Completo · X columnas') -->
                          <CsvSchemaBadge
                            v-if="sprint.hasCsvDataset"
                            :sprint="sprint"
                            :audit="sprint.cachedAudit ?? resolveSprintCachedAudit(sprint)"
                          />

                          <!-- Fechas Agrandadas -->
                          <span v-if="sprint.startDate || sprint.endDate" class="inline-flex items-center gap-1.5 text-sm sm:text-base text-white font-semibold">
                            <Calendar class="h-4.5 w-4.5 text-[#22D3EE] shrink-0" />
                            <span>{{ sprint.startDate }} — {{ sprint.endDate }}</span>
                          </span>
                        </div>

                        <div>
                          <div class="flex items-center gap-2.5 flex-wrap">
                            <h3 class="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                              {{ formatCleanSprintTitle(sprint.name, Boolean(sprint.startDate || sprint.endDate)) }}
                            </h3>
                            <span
                              v-if="sprint.executiveCutBadge"
                              class="sprint-exec-cut-badge"
                              :class="
                                sprint.executiveCutBadge?.isAllColumns
                                  ? 'sprint-exec-cut-badge--complete'
                                  : 'sprint-exec-cut-badge--summary'
                              "
                              title="Perfil de exportación CSV cargado para este corte del Sprint"
                            >
                              {{ sprint.executiveCutBadge?.label || '' }}
                            </span>
                          </div>
                          <p class="mt-1 text-xs text-slate-200 leading-relaxed">
                            {{ sprint.description || sprint.goal || 'Sin descripción detallada registrada para este sprint.' }}
                          </p>
                        </div>
                      </div>

                      <!-- Columna Derecha: Botones de Acción con Efecto Glow -->
                      <div class="flex flex-col sm:flex-row lg:flex-col items-stretch justify-center gap-2.5 w-full sm:w-auto lg:w-[220px] shrink-0">
                        <!-- Botón Principal: Ir al Sprint (Nivel 3 Hidratado) con Glow Neón -->
                        <button
                          type="button"
                          class="w-full inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-transparent px-4 py-3 text-xs font-bold transition-all duration-300 active:scale-95 text-center"
                          :class="
                            sprint.status === 'active'
                              ? 'bg-[#BEF264] text-[#070A0F] shadow-[0_0_18px_rgba(190,242,100,0.35)] hover:shadow-[0_0_25px_rgba(34,211,238,0.95)] hover:bg-[#22D3EE] hover:border-[#22D3EE]'
                              : sprint.status === 'closed'
                                ? 'border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:border-rose-400 hover:text-white hover:shadow-[0_0_20px_rgba(244,63,94,0.6)] hover:bg-rose-500/20'
                                : 'border border-amber-400/40 bg-amber-400/10 text-amber-300 hover:border-amber-400 hover:text-white hover:shadow-[0_0_20px_rgba(251,191,36,0.6)] hover:bg-amber-400/20'
                          "
                          @click="navigateToSprintMetrics(sprint.id)"
                        >
                          <span>{{ sprint.status === 'closed' ? 'Ir al Sprint (Histórico)' : 'Ir al Sprint' }}</span>
                          <ArrowRight class="h-4 w-4 stroke-[2.5]" />
                        </button>

                        <!-- Botón Secundario: Configurar Sprint con Hover Glow Cian -->
                        <button
                          type="button"
                          class="w-full inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.07] bg-[#0B0F17] px-4 py-2.5 text-xs font-medium text-slate-300 transition-all duration-200 hover:border-[#22D3EE] hover:text-white hover:shadow-[0_0_18px_rgba(34,211,238,0.5)] hover:bg-white/[0.08] text-center"
                          @click="openEditSprintModal(sprint)"
                        >
                          <Settings class="h-3.5 w-3.5 text-slate-400" />
                          <span>Configurar Sprint</span>
                        </button>
                      </div>
                    </div>
                  </article>
                </div>
              </div>

              <!-- Separador horizontal visible entre cada bloque/par -->
              <div
                v-if="groupIdx < groupedPaginatedSprints.length - 1"
                class="parity-group-divider"
                aria-hidden="true"
              />
            </template>
          </div>

          <!-- Empty State Central (Visible únicamente cuando sprints.length === 0) -->
          <div
            v-else-if="sprints.length === 0"
            class="rounded-2xl border border-white/[0.07] bg-[#070A0F] p-12 text-center flex flex-col items-center justify-center"
          >
            <div class="h-12 w-12 rounded-2xl border border-white/[0.07] bg-[#0B0F17] flex items-center justify-center text-slate-400 mb-3">
              <Layers class="h-6 w-6 stroke-[1.8]" />
            </div>
            <h4 class="text-base font-bold text-white">
              No hay sprints registrados
            </h4>
            <p class="text-xs text-slate-400 mt-1 max-w-sm">
              Aún no has creado ciclos de sprint para este proyecto. Comienza creando el primero con el botón inferior.
            </p>
            <button
              type="button"
              class="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#BEF264] px-4 py-2 text-xs font-bold text-[#070A0F] shadow-[0_0_18px_rgba(190,242,100,0.35)] transition-all duration-200 hover:bg-[#22D3EE] hover:border-[#22D3EE] hover:shadow-[0_0_22px_rgba(34,211,238,0.85)] active:scale-95"
              @click="openCreateSprintModal"
            >
              <Plus class="h-4 w-4 stroke-[2.5]" />
              <span>Crear Sprint</span>
            </button>
          </div>

          <!-- Aviso compacto sin botón cuando existen Sprints (sprints.length > 0) pero el filtro actual no tiene coincidencias -->
          <p
            v-else
            class="py-8 text-center text-xs font-mono text-slate-400"
          >
            No hay ciclos de sprint que coincidan con el filtro o la búsqueda actual.
          </p>

          <!-- Pie de Paginación Numérico Homologado Exacto a la Página 3 -->
          <footer
            v-if="totalFilteredCount > 0"
            class="flex flex-col sm:flex-row items-center justify-between border-t border-white/[0.07] bg-[#070A0F] px-5 py-3.5 text-xs font-mono text-slate-400 gap-4 rounded-xl"
          >
            <!-- 1. Extremo Izquierdo: Contador de Sprints -->
            <div class="text-slate-400 shrink-0">
              {{ paginationShowingText }}
            </div>

            <!-- 2. Centro: Botones de Paginación Numérica con Glow Neón -->
            <div class="flex items-center gap-1.5 flex-wrap justify-center">
              <button
                type="button"
                :disabled="currentPage === 1"
                class="inline-flex h-7 items-center gap-1 rounded-md border border-slate-700/70 bg-[#0B0F17] px-2.5 text-xs font-mono text-slate-300 hover:border-[#22D3EE] hover:text-[#22D3EE] hover:shadow-[0_0_12px_rgba(34,211,238,0.4)] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                @click="currentPage--"
              >
                <span>&larr; Anterior</span>
              </button>

              <button
                v-for="page in totalPages"
                :key="page"
                type="button"
                class="h-7 w-7 rounded-md text-xs font-mono font-bold transition-all cursor-pointer flex items-center justify-center"
                :class="[
                  page === currentPage
                    ? 'bg-[#22D3EE] text-[#070A0F] shadow-[0_0_15px_rgba(34,211,238,0.65)]'
                    : 'border border-slate-700/70 bg-[#0B0F17] text-slate-300 hover:border-[#22D3EE] hover:text-[#22D3EE] hover:shadow-[0_0_12px_rgba(34,211,238,0.4)]'
                ]"
                @click="currentPage = page"
              >
                {{ page }}
              </button>

              <button
                type="button"
                :disabled="currentPage === totalPages"
                class="inline-flex h-7 items-center gap-1 rounded-md border border-slate-700/70 bg-[#0B0F17] px-2.5 text-xs font-mono text-slate-300 hover:border-[#22D3EE] hover:text-[#22D3EE] hover:shadow-[0_0_12px_rgba(34,211,238,0.4)] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                @click="currentPage++"
              >
                <span>Siguiente &rarr;</span>
              </button>
            </div>

            <!-- 3. Extremo Derecho: Selector de Sprints por Página -->
            <div class="flex items-center gap-2 shrink-0">
              <span class="text-slate-400">Sprints por página:</span>
              <div class="relative">
                <select
                  v-model="sprintsPerPage"
                  class="h-7 rounded-md border border-slate-700/70 bg-[#0B0F17] pl-2.5 pr-6 text-xs text-white focus:border-[#22D3EE] focus:shadow-[0_0_12px_rgba(34,211,238,0.4)] focus:outline-none appearance-none cursor-pointer font-bold"
                >
                  <option :value="6">6</option>
                  <option :value="10">10</option>
                  <option :value="20">20</option>
                </select>
                <ChevronDown class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400" />
              </div>
            </div>
          </footer>
        </section>
      </div>

      <!-- Pie global de la aplicación -->
      <div class="mt-auto p-4 text-center text-xs text-white opacity-90">
        Epic Technology Developers, C.A v 1.0.0
      </div>
    <template #overlays>

    <!-- Modal de Creación / Configuración de Sprints -->
    <SprintModal
      v-model:open="isSprintModalOpen"
      :model-value="selectedSprintToEdit"
      :is-new="isNewSprint"
      :is-saving="isSavingSprint"
      :project-name="currentProject.name"
      :product-id="productId"
      :existing-sprints="productSprints"
      @save="handleSaveSprint"
      @save-batch="handleSaveBatchSprints"
      @delete="handleRequestDeleteSprint"
    />

    <!-- Modal Comparativo Ejecutivo Multi-Sprint (2+ Sprints: SOLO MÉTRICAS Y GRÁFICOS) -->
    <MultiSprintComparisonModal
      :open="isMultiSprintModalOpen"
      :summary="multiSprintComparisonSummary"
      :is-loading="isComputingMultiSprint"
      :portfolio-name="currentProject.name"
      :product-id="productId"
      :sprint-records="productSprints"
      @close="metricsStore.closeMultiSprintSummaryModal()"
      @refresh-comparison="handleRefreshMultiSprintModal"
    />

    <!-- Modal de Acción Restringida con Clave Maestra 123456 (Seguridad de Sprints) -->
    <RestrictedActionModal
      v-model:open="isRestrictedModalOpen"
      :target-area="restrictedSprint"
      target-type="sprint"
      @confirm-admin-delete="handleAdminDeleteSprint"
    />

    <!-- Modal Unificado de Avisos, Advertencias y Confirmaciones -->
    <AreaAlertModal
      :open="alertModalState.open"
      :title="alertModalState.title"
      :message="alertModalState.message"
      :type="alertModalState.type"
      @update:open="alertModalState.open = $event"
    />

    <!-- Modal de Veredicto Inmediato al detectar Sprints Gemelos -->
    <SprintParityVerdictModal
      :open="isParityVerdictModalOpen"
      :verdict-summary="activeParityVerdictSummary"
      :portfolio-name="currentProject.name"
      @close="isParityVerdictModalOpen = false"
      @open-full-comparison="handleOpenFullParityFromVerdict"
    />

    <!-- Modal Temporal QA: Comparador A/B en Ventana Dividida (100% Lectura en Memoria) -->
    <SprintParityLabModal
      :open="isParityComparatorOpen"
      :sprint-left="parityLeftSprint"
      :sprint-right="parityRightSprint"
      :all-project-sprints="productSprints"
      :portfolio-name="currentProject.name"
      :product-id="productId"
      @close="isParityComparatorOpen = false"
    />

    <!-- Modal Auditor del Consolidado Mensual de Horas (EXCLUSIVO App Web ID 004) -->
    <Teleport to="body">
      <div
        v-if="isAppWebProduct && isMonthlyAuditModalOpen && activeMonthlySummary"
        class="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-5 bg-black/85 backdrop-blur-md"
        @click.self="closeMonthlyAuditModal"
      >
        <div
          class="relative w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[#1e293b] bg-[#0B0F19] shadow-[0_0_70px_rgba(0,0,0,0.95)] text-slate-100 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <!-- Cabecera (Modo Individual Bloqueado vs. Modo Grupal del Squad) -->
          <div class="flex items-start justify-between gap-4 border-b border-white/[0.07] bg-[#111827] p-4 sm:p-5 pr-14 relative shrink-0">
            <div class="space-y-2 min-w-0">
              <!-- Badges superiores: Modo Individual Exclusivo -->
              <div v-if="resolvedLockedDevSummary" class="flex items-center gap-2 flex-wrap">
                <span class="rounded-md border border-[#00D4FF]/40 bg-[#00D4FF]/10 px-2.5 py-0.5 text-[11px] font-mono font-bold text-[#00D4FF]">
                  App Web · Auditoría Individual Exclusiva
                </span>
                <span class="rounded-full bg-[#00D4FF] px-3 py-0.5 text-xs font-mono font-black text-[#0B0F19] tabular-nums">
                  {{ resolvedLockedDevSummary.formattedHours }}
                </span>
                <span class="rounded-full border border-white/15 bg-[#0B0F19] px-3 py-0.5 text-xs font-mono font-bold text-white tabular-nums">
                  {{ resolvedLockedDevSummary.formattedSharePercent || formatCommaPct(resolvedLockedDevSummary.sharePercent) }}% del mes
                </span>
                <span class="inline-flex items-center gap-1.5 rounded-full border border-[#A3E635]/40 bg-[#0B0F19] px-3 py-0.5 text-xs font-mono font-semibold text-[#A3E635] tabular-nums">
                  {{ baseMonthlyAuditTasks.length }} tareas únicas · {{ resolvedLockedDevSummary.tasksWithHoursCount || 0 }} con horas
                </span>
              </div>

              <!-- Badges superiores: Modo Grupal Completo -->
              <div v-else class="flex items-center gap-2 flex-wrap">
                <span class="rounded-md border border-[#00D4FF]/40 bg-[#00D4FF]/10 px-2.5 py-0.5 text-[11px] font-mono font-bold text-[#00D4FF]">
                  App Web · Auditoría Mensual de Horas
                </span>
                <span class="rounded-full bg-[#00D4FF] px-3 py-0.5 text-xs font-mono font-black text-[#0B0F19] tabular-nums">
                  {{ activeMonthlySummary.formattedHours }}
                </span>
                <span class="inline-flex items-center gap-1.5 rounded-full border border-[#A3E635]/40 bg-[#0B0F19] px-3 py-0.5 text-xs font-mono font-semibold text-[#A3E635] tabular-nums">
                  {{ activeMonthlySummary.uniqueTasksCount }} tareas únicas ({{ activeMonthlySummary.uniqueTasksWithHours }} con horas) · {{ activeMonthlySummary.omittedDuplicateTaskCount }} duplicadas omitidas
                </span>
              </div>

              <div class="flex flex-wrap items-center gap-3">
                <h3 class="text-lg sm:text-xl font-black text-white tracking-tight">
                  {{
                    resolvedLockedDevSummary
                      ? `Auditoría Mensual — ${resolvedLockedDevSummary.name}`
                      : activeMonthlySummary.dropdownOptionLabel || activeMonthlySummary.fullMonthHeaderLabel
                  }}
                </h3>

                <div class="relative shrink-0 max-w-full">
                  <Calendar class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#00D4FF]" />
                  <select
                    v-model="selectedConsolidatedMonthKey"
                    aria-label="Mes del auditor mensual de horas"
                    class="h-8 max-w-[90vw] sm:max-w-[540px] rounded-xl border border-white/15 bg-[#0B0F19] pl-8 pr-7 text-xs font-mono font-semibold text-white focus:border-[#00D4FF] focus:outline-none appearance-none cursor-pointer truncate"
                    @change="hasManualConsolidatedMonthSelection = true"
                  >
                    <option
                      v-for="m in sortedConsolidatedMonths"
                      :key="`audit-m-${m.monthKey}`"
                      :value="m.monthKey"
                    >
                      {{ m.dropdownOptionLabel || m.fullMonthHeaderLabel || m.monthLabel }}
                    </option>
                  </select>
                  <ChevronDown class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                </div>
              </div>

              <p class="text-xs text-slate-300 leading-relaxed max-w-4xl">
                <template v-if="resolvedLockedDevSummary">
                  Vista individual bloqueada para <strong class="text-white">{{ resolvedLockedDevSummary.name }}</strong>: muestra exclusivamente sus propias tareas únicas del mes deduplicadas por <code class="font-mono text-[#00D4FF]">Task ID</code>.
                </template>
                <template v-else>
                  El cálculo consolida los Sprints quincenales cargados dentro de este mes sin duplicar tareas (`Task ID`), descontando las horas ya contabilizadas en meses previos.
                </template>
              </p>
            </div>

            <button
              type="button"
              class="cursor-pointer absolute top-4 right-4 z-20 rounded-xl border border-white/15 bg-white/[0.06] p-2 text-slate-300 hover:bg-white/15 hover:text-white transition"
              title="Cerrar auditoría mensual"
              @click="closeMonthlyAuditModal"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <!-- Franja Informativa Estática del Equipo (SOLO en modo general, sin filtros por persona) + Buscador -->
          <div class="border-b border-white/[0.07] bg-[#0B0F19] px-4 sm:px-5 py-3 space-y-3 shrink-0">
            <div
              v-if="!lockedMonthlyDeveloper && activeMonthlyDevelopersWithHours.length > 0"
              class="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-[#111827]/75 px-3.5 py-2"
            >
              <span class="text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-400 mr-1">
                Resumen por integrante:
              </span>

              <span
                v-for="dev in activeMonthlyDevelopersWithHours"
                :key="`audit-static-dev-${dev.key}`"
                class="cursor-default inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0F19] px-2.5 py-1 text-xs font-mono text-slate-200"
              >
                <span class="h-1.5 w-1.5 rounded-full shrink-0" :class="dev.isUnassigned ? 'bg-amber-400' : 'bg-[#A3E635]'" />
                <span class="font-sans font-semibold text-white">{{ dev.name }}</span>
                <strong class="text-[#00D4FF] tabular-nums">{{ dev.formattedHours }}</strong>
                <span v-if="activeMonthlySummary.totalNetHoursMs > 0" class="text-[10.5px] text-slate-400 tabular-nums">
                  ({{ dev.formattedSharePercent || formatCommaPct(dev.sharePercent) }}%)
                </span>
              </span>
            </div>

            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div class="flex items-center gap-2 flex-wrap flex-1">
                <div class="relative flex-1 min-w-[220px] max-w-md">
                  <Search class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    v-model="monthlyAuditSearch"
                    type="text"
                    :placeholder="
                      resolvedLockedDevSummary
                        ? `Buscar Task ID, tarea, sprint o estado de ${resolvedLockedDevSummary.name}...`
                        : 'Buscar Task ID, tarea, sprint, responsable o estado...'
                    "
                    class="w-full rounded-xl border border-white/10 bg-[#111827] pl-9 pr-3 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:border-[#00D4FF] focus:outline-none"
                  />
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
                <div class="inline-flex items-center gap-2">
                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/10 hover:bg-rose-500/20 hover:border-rose-400/70 px-3 py-1.5 text-xs font-mono font-bold text-rose-200 transition shadow-sm"
                    title="Descargar en PDF el listado consolidado de HUs que estás visualizando"
                    @click="handleDownloadMonthlyAuditPdf(false)"
                  >
                    <FileText class="h-3.5 w-3.5 text-rose-300 shrink-0" />
                    <span>Descargar PDF</span>
                  </button>

                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/10 hover:bg-emerald-500/20 hover:border-emerald-400/70 px-3 py-1.5 text-xs font-mono font-bold text-emerald-200 transition shadow-sm"
                    title="Descargar en Excel (.xls) el listado consolidado de HUs que estás visualizando"
                    @click="handleDownloadMonthlyAuditExcel(false)"
                  >
                    <FileSpreadsheet class="h-3.5 w-3.5 text-emerald-300 shrink-0" />
                    <span>Descargar Excel</span>
                  </button>
                </div>

                <span class="text-xs font-mono text-slate-400 tabular-nums">
                  Mostrando <strong class="text-white">{{ filteredMonthlyAuditTasks.length }}</strong> de <strong class="text-white">{{ baseMonthlyAuditTasks.length }}</strong> tareas únicas
                </span>
              </div>
            </div>
          </div>

          <!-- Tabla Deduplicada del Mes -->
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
                    v-for="t in filteredMonthlyAuditTasks"
                    :key="`audit-t-${t.taskId}-${t.sprintName}`"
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
    </template>
  </MainLayout>
</template>

<style scoped>
.badge-sprint-active {
  animation: glow-pulse-cyan 3s infinite ease-in-out;
}

@keyframes glow-pulse-cyan {
  0%,
  100% {
    box-shadow: 0 0 8px rgba(34,211,238, 0.3), 0 0 15px rgba(190,242,100, 0.25);
  }
  50% {
    box-shadow: 0 0 25px rgba(34,211,238, 0.95), 0 0 38px rgba(34,211,238, 0.55);
  }
}

.badge-sprint-planned {
  animation: glow-pulse-amber 3s infinite ease-in-out;
}

@keyframes glow-pulse-amber {
  0%,
  100% {
    box-shadow: 0 0 8px rgba(251, 191, 36, 0.35), 0 0 14px rgba(251, 191, 36, 0.2);
  }
  50% {
    box-shadow: 0 0 24px rgba(251, 191, 36, 0.95), 0 0 36px rgba(251, 191, 36, 0.55);
  }
}

.badge-sprint-closed {
  animation: glow-pulse-red 3s infinite ease-in-out;
}

@keyframes glow-pulse-red {
  0%,
  100% {
    box-shadow: 0 0 8px rgba(244, 63, 94, 0.35), 0 0 14px rgba(244, 63, 94, 0.2);
  }
  50% {
    box-shadow: 0 0 24px rgba(244, 63, 94, 0.95), 0 0 36px rgba(244, 63, 94, 0.55);
  }
}

.sprint-exec-cut-badge {
  display: inline-flex;
  align-items: center;
  padding: 0.22rem 0.72rem;
  border-radius: 9999px;
  font-size: 0.73rem;
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1.2;
  user-select: none;
  flex-shrink: 0;
}

.sprint-exec-cut-badge--summary {
  background: rgba(51, 65, 85, 0.55);
  border: 1px solid rgba(148, 163, 184, 0.45);
  color: #e2e8f0;
}

.sprint-exec-cut-badge--complete {
  background: rgba(8, 145, 178, 0.22);
  border: 1px solid rgba(34, 211, 238, 0.65);
  box-shadow: 0 0 12px rgba(34, 211, 238, 0.18);
  color: #67e8f9;
}

.parity-sprint-group {
  background: rgba(10, 15, 24, 0.75);
  border: 1px solid rgba(34, 211, 238, 0.35);
  border-radius: 16px;
  padding: 16px 18px 18px;
  box-shadow: 0 0 20px rgba(6, 182, 212, 0.08);
}

.parity-sprint-group__header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-bottom: 14px;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(34, 211, 238, 0.16);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.parity-sprint-group__eyebrow,
.text-cyan {
  color: #22d3ee;
}

.parity-sprint-group__dot {
  color: rgba(148, 163, 184, 0.75);
}

.parity-sprint-group__title {
  color: #f8fafc;
}

.parity-group-divider {
  margin: 24px 0;
  height: 1px;
  width: 100%;
  background: linear-gradient(
    90deg,
    rgba(34, 211, 238, 0.55),
    rgba(163, 230, 53, 0.25),
    transparent
  );
}
</style>
