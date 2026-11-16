<script setup>
/**
 * ============================================================================
 * Vista: SprintMetricsView.vue (Nivel 3 de Navegación — Dashboard "2 en 1")
 * Capa: Presentation / Views
 * Descripción:
 *   Dashboard Ejecutivo Bento Grid "2 en 1" de Rendimiento y Salud de Sprint.
 *   Capacidades Principales:
 *   1. Hidratación Automática de Datos Reales CSV (0ms desde memoria/UTF-16 o
 *      descompresión LZW Base64 desde Cloud Firestore).
 *   2. Banner superior intacto "Auditoría de Campos e Inconsistencias del CSV"
 *      (`SprintIngestionAuditSection.vue`).
 *   3. Contenedor unificado "DASHBOARD DE RENDIMIENTO Y SALUD DE SPRINT" con
 *      su botón verde lima "🔄 Actualizar CSV (Corte Semanal / Viernes)" y el
 *      Bento Grid interactivo de los 7 KPIs Reales (`SprintBentoKpiDashboard.vue`)
 *      desplegado siempre a la vista.
 *   4. Dos acordeones operativos inferiores intactos:
 *      - 👥 Detalle y Carga de Trabajo por Desarrollador
 *      - 📋 Detalle de Lista de Historias de ClickUp Asociadas
 * ============================================================================
 */

import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import {
  ArrowLeft,
  Layers,
  LayoutGrid,
  Sparkles,
  Menu,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  X,
  ChevronDown,
  Table,
  Users,
  Search,
  ExternalLink,
  Folder,
  RotateCcw
} from 'lucide-vue-next'
import { resetGlobalIngestionState } from '../../infrastructure/csv/CsvIngestionAdapter.js'
import { usePortfolioStore } from '../stores/portfolioStore.js'
import { useAreasStore } from '../stores/areasStore.js'
import { useSprintsStore } from '../stores/sprintsStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import { splitAssignees } from '../../domain/entities/User.js'
import {
  formatHomologatedSprintTitle,
  isTimeLoggedActiveForContext,
  evaluateHomologatedStatus,
  classifyHumanizedTaskType,
  parseHomologatedAssignees,
  buildDirectClickUpUrl,
  AGILE_TASK_TYPE_OPTIONS
} from '../../application/metrics/bentoSprintAnalytics.js'
import MainLayout from '../layouts/MainLayout.vue'
import NeonTransitionSpinner from '../components/NeonTransitionSpinner.vue'
import DynamicCrossMetricBuilder from '../components/DynamicCrossMetricBuilder.vue'
import MetricAdvisorChatModal from '../components/MetricAdvisorChatModal.vue'
import SprintBentoKpiDashboard from '../components/sprints/SprintBentoKpiDashboard.vue'
import SprintDeveloperCardsSection from '../components/sprints/SprintDeveloperCardsSection.vue'
import SprintTraceabilityTableSection from '../components/sprints/SprintTraceabilityTableSection.vue'
import SprintIngestionAuditSection from '../components/sprints/SprintIngestionAuditSection.vue'
import AppBreadcrumbBar from '../components/AppBreadcrumbBar.vue'
import epicLogo from '@/assets/epic-logo.png'

const route = useRoute()

const portfolioStore = usePortfolioStore()
const areasStore = useAreasStore()
const sprintsStore = useSprintsStore()
const schemaStore = useSchemaCatalogStore()
const metricsStore = useDynamicMetricsStore()
const usersStore = useUsersStore()

const isMobileMenuOpen = ref(false)
const csvFileInput = ref(null)
const isUpdatingFridayCsv = ref(false)
const csvUpdateError = ref('')
const fridayReconciliationBanner = ref(null)

// Pestañas oficiales del módulo del Sprint:
//   - 'bento': 'Panel de Rendimiento y Salud (Bento 7 KPIs)' (abre en Panel Completo)
//   - 'builder': 'Creación de Nuevas Métricas (Cruces ClickUp)'
const activeSprintModuleTab = ref('bento')
const crossMetricBuilderRef = ref(null)

function handleLoadRecipeFromAdvisor(recipePayload) {
  activeSprintModuleTab.value = 'builder'
  nextTick(() => {
    crossMetricBuilderRef.value?.loadRecipeIntoForm(recipePayload)
  })
}

// Estados reactivos de los acordeones operativos inferiores y modal de auditoría CSV
const isDevelopersDropdownOpen = ref(false)
const isTasksDropdownOpen = ref(false)
const isIngestionAuditOpen = ref(false)

function toggleDevelopersDropdown() {
  isDevelopersDropdownOpen.value = !isDevelopersDropdownOpen.value
}

function toggleTasksDropdown() {
  isTasksDropdownOpen.value = !isTasksDropdownOpen.value
}

const isDemoDataActive = ref(false)

function makeMockTask(
  id,
  name,
  status,
  taskType,
  complexity = '',
  assignee = '',
  priority = 'Normal',
  startDate = '09/11/2026',
  desEndDate = '13/11/2026',
  approver = '',
  parentId = ''
) {
  return {
    'Task ID': id,
    task_id: id,
    'Task Name': name,
    task_name: name,
    Status: status,
    status,
    'Task Type': taskType,
    'Complejidad (drop down)': complexity,
    Complejidad: complexity,
    complexity,
    Assignee: assignee,
    assignee,
    Priority: priority,
    'Start Date': startDate,
    'Fecha de Fin (DES) (date)': desEndDate,
    'Aprobador MR (users)': approver,
    'Parent ID': parentId,
    clickupUrl: `https://app.clickup.com/t/${id}`
  }
}

const DEMO_TASKS_POOL = [
  makeMockTask('86akem7eb', 'Gateway - Implementar Kong Auth Endpoint', 'en revision', 'Historia de usua', 'Alta', 'Santiago Recuero', 'High', '09/11/2026', '12/11/2026', ''),
  makeMockTask('86akem7ny', 'Pagos - Dockerización del Servicio de Pagos', 'pr aprobado', 'Historia de usua', 'Media', 'Mariannys Calzadilla', 'Normal', '09/11/2026', '11/11/2026', 'Darwin Castillo'),
  makeMockTask('86akem81h', 'Infraestructura - Pipeline CI/CD Microservicios', 'listo para qa', 'Task', 'Baja', 'Rafael Rivero', 'Normal', '10/11/2026', '12/11/2026', 'Darwin Castillo'),
  makeMockTask('86akem8hk', 'Blockchain - Integración Webhooks Transfer', 'aprobado', 'Milestone', 'Alta', 'Darwin Castillo', 'High', '09/11/2026', '13/11/2026', 'Santiago Recuero'),
  makeMockTask('86akehfpq', 'Pagos - Timeout en Callback de Liquidación', 'rechazado', 'Error', 'Media', 'Rafael Rivero', 'Urgent', '11/11/2026', '13/11/2026', 'Darwin Castillo', '86akem7ny'),
  makeMockTask('86akem8kw', 'Registro - Validación Biométrica Inicial', 'por hacer', 'Historia de usua', 'Baja', '[]', 'Normal', '', '', '')
]

const isTransitioning = ref(false)

const productId = computed(() => String(route.params.productId ?? '').trim())
const sprintId = computed(() => String(route.params.sprintId ?? 'sprint-08').trim())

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
    description: 'Espacio de trabajo del producto',
    active: true,
    isDefault: false
  }
})

const currentSprint = computed(() => {
  return sprintsStore.getSprintById(productId.value, sprintId.value)
})

const currentSprintName = computed(() => {
  if (schemaStore.activeSprintId === sprintId.value && schemaStore.detectedSprintName) {
    return schemaStore.detectedSprintName
  }
  if (currentSprint.value?.detectedSprintName) {
    return currentSprint.value.detectedSprintName
  }
  const directMatch = sprintsStore.sprints?.find(
    (s) => s.id === sprintId.value || s.name === sprintId.value
  )
  if (directMatch?.detectedSprintName) return directMatch.detectedSprintName
  if (currentSprint.value?.name) return currentSprint.value.name
  if (directMatch?.name) return directMatch.name
  return sprintId.value || 'Sprint'
})

// Título homologado del Sprint con rango formateado una sola vez ('DD Mes - DD Mes')
const formattedSprintDisplayTitle = computed(() =>
  formatHomologatedSprintTitle(currentSprintName.value, {
    activeSprintHint: currentSprint.value?.name || sprintId.value,
    fallbackStartDate: currentSprint.value?.startDate,
    fallbackEndDate: currentSprint.value?.endDate
  })
)

const currentSprintCycleBadge = computed(() => {
  if (currentSprint.value?.status === 'closed') return 'SPRINT CERRADO'
  if (currentSprint.value?.status === 'planned') return 'EN PLANIFICACIÓN'
  return 'CICLO ACTIVO'
})

const hasRealSprintCsv = computed(() => {
  return schemaStore.activeSprintId === sprintId.value && schemaStore.hasRealCsvData
})

const activeSprintIngestionAudit = computed(() => {
  if (!hasRealSprintCsv.value) return null
  return schemaStore.ingestionAudit || null
})

const allSprintCsvRows = computed(() => {
  if (hasRealSprintCsv.value) return schemaStore.prunedRows || []
  return isDemoDataActive.value ? DEMO_TASKS_POOL : []
})

// Filas activas del Sprint considerando inclusiones y exclusiones reactivas del equipo
const activeSprintRows = computed(() => {
  if (!hasRealSprintCsv.value) {
    return isDemoDataActive.value ? DEMO_TASKS_POOL : []
  }
  const allRows = schemaStore.prunedRows || []
  const sName = currentSprintName.value

  return allRows.filter((row) => {
    if (!row || typeof row !== 'object') return false
    const rawAssignees = row['Assignee'] || row.assignee || row['Personas asignadas']
    const assignees = splitAssignees(rawAssignees)

    if (assignees.length === 1 && assignees[0] === 'Sin asignar') {
      return !usersStore.isDeveloperExcludedFromSprint('Sin asignar', sName, sprintId.value)
    }

    const hasActiveAssignee = assignees.some(
      (dev) => !usersStore.isDeveloperExcludedFromSprint(dev, sName, sprintId.value)
    )
    return hasActiveAssignee
  })
})

const isAppWebTimeLogged = computed(() =>
  isTimeLoggedActiveForContext({
    squadName: currentProject.value?.name,
    productId: productId.value,
    sprintName: currentSprintName.value,
    rows: allSprintCsvRows.value
  })
)

const developerAccordionSubtitle = computed(() =>
  isAppWebTimeLogged.value
    ? 'Fichas individuales por desarrollador con entrega porcentual, horas invertidas, asignación y modal de auditoría'
    : 'Fichas individuales por desarrollador con entrega porcentual, días de construcción, asignación y modal de auditoría'
)

// ============================================================================
// CONEXIÓN DIRECTA AL MOTOR LIMPIO (STORES / WORKER SIN CÁLCULOS DUPLICADOS)
// ============================================================================
const effectiveColumnAvailability = computed(() => {
  if (!hasRealSprintCsv.value) return {}
  const activePacket = metricsStore.advancedMetricsResult
  if (activePacket && activePacket.sprintId === sprintId.value && activePacket.columnAvailability) {
    return activePacket.columnAvailability
  }
  return schemaStore.columnAvailability || {}
})

const effectiveExportFormat = computed(() =>
  schemaStore.exportFormat === 'TODAS_LAS_COLUMNAS'
    ? 'TODAS LAS COLUMNAS'
    : 'SOLO VISIBLES'
)

const effectiveCoreKpis = computed(() => {
  if (!hasRealSprintCsv.value) return null
  const activePacket = metricsStore.advancedMetricsResult
  if (!activePacket || activePacket.sprintId !== sprintId.value) return null
  return metricsStore.coreKpisResult || null
})

const effectiveEvaluatedCustomMetrics = computed(() => {
  if (!hasRealSprintCsv.value) return []
  return Array.isArray(metricsStore.evaluatedCustomMetrics)
    ? metricsStore.evaluatedCustomMetrics
    : []
})

const pinnedCustomMetricsCount = computed(
  () => effectiveEvaluatedCustomMetrics.value.filter((item) => item?.isPinnedGlobal).length
)

function buildMetricsRecalcConfig(targetId) {
  return {
    sprintId: targetId || sprintId.value,
    sprintName: currentSprintName.value,
    squadId: productId.value,
    squadName: currentProject.value?.name || '',
    productId: productId.value,
    isWebSquad: isAppWebTimeLogged.value,
    schemaCatalog: schemaStore.schemaCatalog,
    columnAvailability: schemaStore.columnAvailability,
    incongruentTasks: schemaStore.incongruentTasks,
    exportFormat: schemaStore.exportFormat
  }
}

function handleTogglePinCustomRecipe(recipeId) {
  if (!recipeId) return
  metricsStore.togglePinGlobalRecipe(recipeId, sprintId.value)
}

function handleRemoveCustomRecipe(recipeId) {
  if (!recipeId) return
  metricsStore.removeCustomRecipe(recipeId, sprintId.value)
}

// ============================================================================
// HIGIENE DE DATOS: INCONGRUENCIAS / TAREAS DE OTROS TABLEROS Y CICLOS
// ============================================================================
const isIncongruenceModalOpen = ref(false)
const incSearchQuery = ref('')
const incSelectedStatus = ref('ALL')
const incSelectedType = ref('ALL')
const incSelectedReason = ref('ALL')

const incongruentItems = computed(() => {
  const sName = currentSprintName.value
  const engineIncongruent =
    hasRealSprintCsv.value
      ? (metricsStore.advancedMetricsResult?.sprintId === sprintId.value
          ? metricsStore.advancedMetricsResult?.incongruentTasks
          : null) || schemaStore.incongruentTasks || []
      : []

  const candidateRows =
    engineIncongruent.length > 0
      ? engineIncongruent
      : (Array.isArray(activeSprintRows.value) ? activeSprintRows.value : []).filter(
          (r) => r && (r.isIncongruent === true || r.isOfficialSprintTask === false)
        )

  if (candidateRows.length === 0) return []

  return candidateRows
    .filter((r) => {
      if (!r || typeof r !== 'object') return false
      if (!hasRealSprintCsv.value) return true
      const rawAssignees = r['Assignee'] || r.assignee || r['Personas asignadas']
      const list = splitAssignees(rawAssignees)
      if (list.length === 1 && list[0] === 'Sin asignar') {
        return !usersStore.isDeveloperExcludedFromSprint('Sin asignar', sName, sprintId.value)
      }
      return list.some(
        (dev) => !usersStore.isDeveloperExcludedFromSprint(dev, sName, sprintId.value)
      )
    })
    .map((r, idx) => {
      const taskId = String(r.taskId || r['Task ID'] || r.task_id || r.id || '')
        .replace(/^#+/, '')
        .trim()
      const statusInfo =
        r.statusLabel && Number.isFinite(Number(r.progressPercent))
          ? { displayLabel: r.statusLabel, progressPct: Number(r.progressPercent) }
          : evaluateHomologatedStatus(r['Status'] || r.status)
      const typeLabel =
        String(r.agileTaskType || '').trim() || classifyHumanizedTaskType(r).label
      const assignees =
        r.primaryAssignee !== undefined
          ? {
              primary: r.primaryAssignee || 'Sin responsable',
              extraCount: Number(r.coAssigneesCount || 0),
              fullLabel: Array.isArray(r.allAssignees) && r.allAssignees.length > 0
                ? r.allAssignees.join(', ')
                : r.primaryAssignee || 'Sin responsable',
              isUnassigned: Boolean(r.isUnassigned)
            }
          : parseHomologatedAssignees(r)

      const rawSprintCol = String(
        r['Sprints'] || r.sprints || r['Sprint'] || r['List'] || ''
      )
        .replace(/[\[\]]/g, '')
        .trim()
      const parentName = String(
        r.parentTaskName || r['Parent Name'] || r.parent_name || r.parentEpicName || ''
      ).trim()
      const parentId = String(
        r.parentId || r['Parent ID'] || r.parent_id || r.parentEpicId || ''
      )
        .replace(/^#+/, '')
        .trim()
      const rawParentUrl = String(
        r.parentClickupUrl || r['Parent URL'] || r.parent_url || ''
      ).trim()

      return {
        uid: taskId || `inc-${idx}`,
        taskId: taskId || '—',
        taskName: String(r.taskName || r['Task Name'] || r.task_name || 'Tarea sin título').trim(),
        typeLabel,
        statusLabel: statusInfo.displayLabel,
        progressPct: statusInfo.progressPct,
        primaryAssignee: assignees.primary,
        extraAssigneesCount: assignees.extraCount,
        allAssigneesLabel: assignees.fullLabel,
        isUnassigned: assignees.isUnassigned,
        reasonKey: r.incongruenceType || 'OTRO_SPRINT',
        reasonLabel: r.incongruenceLabel || 'Otro Ciclo / Tablero',
        sprintCell: rawSprintCol || 'Sin Sprint en CSV',
        clickupPath: String(r.clickupPath || 'ClickUp').trim(),
        parentName,
        parentUrl:
          /^https?:\/\//i.test(rawParentUrl)
            ? rawParentUrl
            : parentId
              ? buildDirectClickUpUrl(parentId)
              : null,
        clickupUrl: r.clickupUrl || buildDirectClickUpUrl(taskId)
      }
    })
})

const incongruenceReasonCards = computed(() => {
  const all = incongruentItems.value
  const otherSprint = all.filter((i) => i.reasonKey === 'OTRO_SPRINT')
  const noSprint = all.filter((i) => i.reasonKey === 'SIN_SPRINT_ASIGNADO')
  const orphanSub = all.filter((i) => i.reasonKey === 'SUBTAREA_HUERFANA')
  const archived = all.filter((i) => i.reasonKey === 'TAREA_ARCHIVADA')
  const inconclusive = all.filter((i) => i.reasonKey === 'DATA_INCONCLUSA')

  const baseCards = [
    {
      key: 'OTRO_SPRINT',
      label: 'Otro Sprint / Ciclo',
      count: otherSprint.length,
      hint: 'Pertenecen a otro Sprint o lista'
    },
    {
      key: 'SIN_SPRINT_ASIGNADO',
      label: 'Sin Sprint Válido',
      count: noSprint.length,
      hint: 'Columna Sprints vacía en ClickUp'
    },
    {
      key: 'SUBTAREA_HUERFANA',
      label: 'Subtarea sin Padre CSV',
      count: orphanSub.length,
      hint: 'Parent ID fuera del corte actual'
    },
    {
      key: 'TAREA_ARCHIVADA',
      label: 'Archivadas',
      count: archived.length,
      hint: 'Marcadas como Archived en ClickUp'
    }
  ]

  if (inconclusive.length > 0) {
    baseCards.push({
      key: 'DATA_INCONCLUSA',
      label: 'Data Inconclusa',
      count: inconclusive.length,
      hint: 'Sin identidad o estado trazable'
    })
  }

  return baseCards
})

const incongruenceStatusOptions = computed(() => {
  const map = new Map()
  for (const item of incongruentItems.value) {
    const norm = item.statusLabel.toLowerCase().trim()
    if (!map.has(norm)) {
      map.set(norm, { label: item.statusLabel, count: 0 })
    }
    map.get(norm).count += 1
  }
  return Array.from(map.values())
})

const hasActiveIncongruenceFilter = computed(
  () =>
    incSelectedStatus.value !== 'ALL' ||
    incSelectedType.value !== 'ALL' ||
    incSelectedReason.value !== 'ALL' ||
    Boolean(incSearchQuery.value.trim())
)

function openIncongruenceModal(reasonKey = 'ALL') {
  incSearchQuery.value = ''
  incSelectedStatus.value = 'ALL'
  incSelectedType.value = 'ALL'
  incSelectedReason.value = reasonKey || 'ALL'
  isIncongruenceModalOpen.value = true
}

function resetIncongruenceFilters() {
  incSearchQuery.value = ''
  incSelectedStatus.value = 'ALL'
  incSelectedType.value = 'ALL'
  incSelectedReason.value = 'ALL'
}

const filteredIncongruentItems = computed(() => {
  const q = incSearchQuery.value.trim().toLowerCase()
  const normSt = String(incSelectedStatus.value || 'ALL').toLowerCase().trim()
  const normTp = String(incSelectedType.value || 'ALL').toLowerCase().trim()
  const reason = incSelectedReason.value

  return incongruentItems.value.filter((item) => {
    if (reason !== 'ALL' && item.reasonKey !== reason) return false
    if (normSt !== 'all' && item.statusLabel.toLowerCase().trim() !== normSt) return false
    if (normTp !== 'all' && item.typeLabel.toLowerCase().trim() !== normTp) return false
    if (q) {
      return (
        item.taskId.toLowerCase().includes(q) ||
        item.taskName.toLowerCase().includes(q) ||
        item.allAssigneesLabel.toLowerCase().includes(q) ||
        item.reasonLabel.toLowerCase().includes(q) ||
        item.sprintCell.toLowerCase().includes(q) ||
        item.clickupPath.toLowerCase().includes(q) ||
        item.parentName.toLowerCase().includes(q)
      )
    }
    return true
  })
})

watch(
  () => activeSprintRows.value,
  async (newRows) => {
    if (hasRealSprintCsv.value && sprintId.value) {
      try {
        const res = await metricsStore.recalculateMetricsFromRows(
          newRows,
          buildMetricsRecalcConfig(sprintId.value)
        )
        if (res?.executiveSummary) {
          sprintsStore.syncSprintLiveExecutiveSummary(
            sprintId.value,
            res.executiveSummary,
            newRows.length
          )
        }
      } catch (err) {
        console.warn('Error recalculando KPIs reactivamente:', err)
      }
    }
  },
  { deep: false }
)

const lastSyncLabel = computed(() => {
  const rawIso =
    currentSprint.value?.lastCsvUpdatedAt || metricsStore.advancedMetricsResult?.computedAt
  if (hasRealSprintCsv.value && rawIso) {
    try {
      const dt = new Date(rawIso)
      if (!isNaN(dt.getTime())) {
        return `Corte CSV sincronizado: ${dt.toLocaleDateString('es-ES')} ${dt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`
      }
    } catch {}
  }
  return hasRealSprintCsv.value ? 'CSV de ClickUp hidratado' : 'Esperando carga de CSV'
})

// ============================================================================
// HIDRATACIÓN REACTIVA DEL SPRINT (MEMORIA 0ms -> CACHÉ UTF-16 -> FIRESTORE LZW)
// ============================================================================
async function hydrateActiveSprintIfNeeded() {
  const targetHydrateSprintId = sprintId.value
  if (!targetHydrateSprintId) return

  const activatedFromCache = schemaStore.activateSprintDataset(targetHydrateSprintId, {
    squadId: productId.value,
    squadName: currentProject.value?.name || '',
    productId: productId.value
  })
  if (activatedFromCache) {
    if (schemaStore.prunedRows && schemaStore.prunedRows.length > 0) {
      usersStore
        .syncDevelopersFromCsv(schemaStore.prunedRows, currentSprintName.value, productId.value)
        .catch((err) =>
          console.warn('Error sincronizando usuarios en hidratación desde caché:', err)
        )
    }
    const res = await metricsStore.recalculateMetricsFromRows(
      activeSprintRows.value,
      buildMetricsRecalcConfig(targetHydrateSprintId)
    )
    if (res?.executiveSummary) {
      sprintsStore.syncSprintLiveExecutiveSummary(
        targetHydrateSprintId,
        res.executiveSummary,
        activeSprintRows.value.length
      )
    }
    return
  }

  const sprintRecord =
    currentSprint.value || sprintsStore.getSprintById(productId.value, targetHydrateSprintId)
  if (sprintRecord?.compressedDatasetBase64) {
    try {
      await schemaStore.hydrateSprintFromFirestorePayload(
        targetHydrateSprintId,
        sprintRecord.compressedDatasetBase64,
        {
          sprintName: sprintRecord.name || currentSprintName.value,
          squadId: productId.value,
          squadName: currentProject.value?.name || '',
          productId: productId.value
        }
      )
      if (schemaStore.prunedRows && schemaStore.prunedRows.length > 0) {
        usersStore
          .syncDevelopersFromCsv(schemaStore.prunedRows, currentSprintName.value, productId.value)
          .catch((err) =>
            console.warn('Error sincronizando usuarios en hidratación desde Firestore:', err)
          )
      }
      const res = await metricsStore.recalculateMetricsFromRows(
        activeSprintRows.value,
        buildMetricsRecalcConfig(targetHydrateSprintId)
      )
      if (res?.executiveSummary) {
        sprintsStore.syncSprintLiveExecutiveSummary(
          targetHydrateSprintId,
          res.executiveSummary,
          activeSprintRows.value.length
        )
      }
    } catch (err) {
      console.warn('Error hidratando payload CSV comprimido desde Firestore:', err)
    }
  } else if (schemaStore.activeSprintId && schemaStore.activeSprintId !== targetHydrateSprintId) {
    schemaStore.activeSprintId = ''
  }
}

// ============================================================================
// BOTÓN "🔄 Actualizar CSV (Corte Semanal / Viernes)" — CONCILIACIÓN MID-SPRINT
// ============================================================================
function triggerCsvUpload() {
  if (isUpdatingFridayCsv.value) return
  csvFileInput.value?.click()
}

async function onCsvFileSelected(event) {
  const file = event.target?.files?.[0]
  if (!file) return

  const fileNameLower = String(file.name || '').toLowerCase()
  if (!fileNameLower.endsWith('.csv') && file.type !== 'text/csv') {
    csvUpdateError.value = 'Selecciona un archivo con extensión .csv exportado desde ClickUp.'
    if (csvFileInput.value) csvFileInput.value.value = ''
    return
  }

  csvUpdateError.value = ''
  isUpdatingFridayCsv.value = true

  try {
    // Asegurar que las filas previas estén hidratadas antes de conciliar por Task ID
    if (!hasRealSprintCsv.value && currentSprint.value?.hasCsvDataset) {
      await hydrateActiveSprintIfNeeded()
    }

    const existingCachedDataset = schemaStore.getSprintDatasetById(sprintId.value, {
      squadId: productId.value,
      squadName: currentProject.value?.name,
      productId: productId.value
    })

    const previousRowsSnapshot = hasRealSprintCsv.value
      ? [...(schemaStore.prunedRows || [])]
      : Array.isArray(existingCachedDataset?.prunedRows)
        ? [...existingCachedDataset.prunedRows]
        : []

    const previousKnownCustomCols = new Set(
      hasRealSprintCsv.value
        ? schemaStore.newlyDetectedColumns || []
        : existingCachedDataset?.newlyDetectedColumns || []
    )

    const rawCsvText = await file.text()
    if (!rawCsvText || !rawCsvText.trim()) {
      throw new Error('El archivo CSV seleccionado está vacío.')
    }

    resetGlobalIngestionState()
    metricsStore.invalidateSprintCaches(sprintId.value)

    const reconciled = await schemaStore.updateActiveSprintCsvMidSprint(
      sprintId.value,
      rawCsvText,
      {
        sprintName: currentSprintName.value,
        squadId: productId.value,
        squadName: currentProject.value?.name,
        productId: productId.value,
        previousRows: previousRowsSnapshot,
        fileName: file.name
      }
    )

    const audit = reconciled?.reconciliationAudit || {}
    const statusChangedCount = Number(audit.statusChangedCount || 0)
    const newTasksAddedCount = Number(audit.newTasksAddedCount || 0)
    const newlyAddedColumns = (reconciled?.newlyDetectedColumns || []).filter(
      (col) => !previousKnownCustomCols.has(col)
    )

    // Aviso ejecutivo oficial homologado de conciliación semanal no destructiva por Task ID
    const summaryHeadline = `Corte actualizado: ${statusChangedCount} tareas cambiaron de estado, ${newTasksAddedCount} tareas nuevas agregadas (metadatos previos preservados)`

    fridayReconciliationBanner.value = {
      headline: summaryHeadline,
      fileName: file.name,
      statusChangedCount,
      newTasksAddedCount,
      newColumnsCount: newlyAddedColumns.length,
      newColumnsNames: newlyAddedColumns,
      updatedTasksCount: Number(audit.updatedTasksCount || 0),
      totalMergedRows: Number(reconciled?.rowCount || 0)
    }

    if (reconciled?.rows && reconciled.rows.length > 0) {
      usersStore
        .syncDevelopersFromCsv(reconciled.rows, currentSprintName.value, productId.value)
        .catch((err) => console.warn('Error sincronizando usuarios en corte CSV:', err))
    }

    const execSummary = reconciled?.executiveSummary || {}
    const reconciledIngestAudit = reconciled?.ingestionAudit || null
    const sprintUpdates = {
      hasCsvDataset: true,
      detectedSprintName:
        reconciled?.detectedSprintName || currentSprint.value?.detectedSprintName || '',
      csvExportType:
        reconciledIngestAudit?.exportType || currentSprint.value?.csvExportType || '',
      csvColumnCount: Number(
        reconciledIngestAudit?.rawColumnCount || currentSprint.value?.csvColumnCount || 0
      ),
      ingestionAuditSummary: reconciledIngestAudit
        ? {
            exportType: reconciledIngestAudit.exportType,
            rawColumnCount: Number(reconciledIngestAudit.rawColumnCount || 0),
            canonicalTotalCount: Number(reconciledIngestAudit.canonicalTotalCount || 42),
            canonicalMatchedCount: Number(reconciledIngestAudit.canonicalMatchedCount || 0),
            detectedHeaders: Array.isArray(reconciledIngestAudit.detectedHeaders)
              ? reconciledIngestAudit.detectedHeaders
              : [],
            missingCanonicalHeaders: Array.isArray(reconciledIngestAudit.missingCanonicalHeaders)
              ? reconciledIngestAudit.missingCanonicalHeaders
              : [],
            validRowCount: Number(reconciledIngestAudit.validRowCount || 0),
            rawRowCount: Number(reconciledIngestAudit.rawRowCount || 0)
          }
        : currentSprint.value?.ingestionAuditSummary || null,
      rowCount: Number(reconciled?.rowCount || 0),
      compressedDatasetBase64: reconciled?.compression?.firestorePayloadBase64 || null,
      csvTelemetry: reconciled?.compression?.firestoreTelemetry || null,
      lastCsvUpdatedAt: reconciled?.processedAt || new Date().toISOString(),
      lastReconciliationSummary: summaryHeadline,
      progress: Math.min(
        100,
        Math.max(0, Math.round(Number(execSummary.completionRatePercent || 0)))
      ),
      metrics: {
        total: Number(reconciled?.rowCount || 0),
        totalSubtitle: `${Number(execSummary.completedTasksCount || 0)} completadas`,
        qa: Number(execSummary.totalBugsCount || 0),
        qaSubtitle: 'Bugs detectados',
        gitFlow: `${Number(execSummary.netCleanWeightedPoints || 0)} pts`,
        gitFlowSubtitle: `${Number(execSummary.weightedEffectivenessPercent || 0)}% efectividad`,
        velocity: Number(execSummary.approvedWeightedPoints || 0)
      }
    }

    const targetSprintId = currentSprint.value?.id || sprintId.value
    if (targetSprintId) {
      await sprintsStore.updateSprint(targetSprintId, {
        ...sprintUpdates,
        productId: productId.value
      })
    }
  } catch (err) {
    csvUpdateError.value =
      err?.message || 'No se pudo procesar la actualización semanal del CSV.'
  } finally {
    isUpdatingFridayCsv.value = false
    if (csvFileInput.value) {
      csvFileInput.value.value = ''
    }
  }
}

function handleIncongruenceEscape(event) {
  if (event.key === 'Escape' && isIncongruenceModalOpen.value) {
    isIncongruenceModalOpen.value = false
  }
}

onMounted(async () => {
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', handleIncongruenceEscape)
  }
  portfolioStore.initRealtimeSubscription()
  sprintsStore.initRealtimeSubscription()
  isTransitioning.value = false
  try {
    await hydrateActiveSprintIfNeeded()
  } catch (err) {
    console.warn('Error durante hidratación inicial del sprint:', err)
  }
})

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('keydown', handleIncongruenceEscape)
  }
})

watch(
  () => [route.params.productId, route.params.sprintId],
  async () => {
    fridayReconciliationBanner.value = null
    csvUpdateError.value = ''
    activeSprintModuleTab.value = 'bento'

    isDevelopersDropdownOpen.value = false
    isTasksDropdownOpen.value = false
    isIngestionAuditOpen.value = false
    isIncongruenceModalOpen.value = false

    const routeSprintId = String(route.params.sprintId || '').trim()
    if (schemaStore.activeSprintId && schemaStore.activeSprintId !== routeSprintId) {
      schemaStore.activeSprintId = ''
    }
    await hydrateActiveSprintIfNeeded()
  }
)

watch(
  () => [
    currentSprint.value?.compressedDatasetBase64,
    currentSprint.value?.id,
    sprintsStore.sprints.length
  ],
  async () => {
    if (!hasRealSprintCsv.value) {
      await hydrateActiveSprintIfNeeded()
    }
  }
)

// Breadcrumbs unificados: Portafolios / Proyecto / Sprint activo
const breadcrumbItems = computed(() => [
  { label: 'Portafolios', to: '/dashboard', icon: Layers },
  {
    label: currentProject.value.name,
    to: `/proyecto/${productId.value}/sprints`,
    title: `Ver todos los sprints de ${currentProject.value.name}`
  },
  { label: formattedSprintDisplayTitle.value }
])
</script>

<template>
  <MainLayout
    v-model:mobile-open="isMobileMenuOpen"
    active-menu="dashboard"
    :areas-count="areasStore.areas.length"
  >
      <NeonTransitionSpinner
        v-if="isTransitioning"
        text="Cargando Dashboard de KPIs del Sprint..."
      />

      <div class="space-y-6 w-full">
        <!-- Barra superior de Breadcrumbs unificada -->
        <AppBreadcrumbBar :items="breadcrumbItems" />

        <!-- ================================================================ -->
        <!-- BANNER SUPERIOR INTACTO: AUDITORÍA DE CAMPOS E INCONSISTENCIAS   -->
        <!-- ================================================================ -->
        <SprintIngestionAuditSection
          v-model:isOpen="isIngestionAuditOpen"
          :audit="activeSprintIngestionAudit"
          :rows="allSprintCsvRows"
          :has-real-data="hasRealSprintCsv"
          :is-demo-active="isDemoDataActive"
          :last-updated-at="currentSprint?.lastCsvUpdatedAt || ''"
          :sprint-name="formattedSprintDisplayTitle"
        />

        <!-- ================================================================ -->
        <!-- CONTENEDOR "2 EN 1": DASHBOARD DE RENDIMIENTO Y SALUD DE SPRINT  -->
        <!-- ================================================================ -->
        <section class="rounded-2xl border border-white/[0.07] bg-[#0B0F17]/85 p-4 sm:p-5 backdrop-blur-xl shadow-2xl space-y-5">
          <!-- Cabecera intacta con botón verde lima Actualizar CSV -->
          <header class="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
            <div class="space-y-2">
              <div class="flex items-center gap-3 flex-wrap">
                <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                  DASHBOARD DE RENDIMIENTO Y SALUD DE SPRINT
                </h1>
              </div>

              <div class="flex items-center gap-3 text-xs text-slate-400 flex-wrap">
                <span class="flex items-center gap-1 text-slate-300 font-medium">
                  🔗 Sincronizado vía ClickUp &amp; Web Worker
                </span>
                <span class="text-slate-600">•</span>
                <span class="inline-flex items-center gap-1.5 rounded-full border border-[#BEF264]/50 bg-[#BEF264]/15 px-3 py-0.5 text-[11px] font-mono font-bold text-[#BEF264] shadow-[0_0_14px_rgba(190,242,100,0.35)]">
                  <span class="h-1.5 w-1.5 rounded-full bg-[#BEF264] animate-pulse" />
                  {{ currentSprintCycleBadge }}
                </span>
                <span class="text-slate-600">•</span>
                <span class="text-slate-400 font-mono text-[11px]">
                  {{ lastSyncLabel }}
                </span>
              </div>
            </div>

            <!-- Botón Oficial: "🔄 Actualizar CSV (Corte Semanal / Viernes)" -->
            <div class="flex items-center gap-2.5 shrink-0 flex-wrap">
              <input
                type="file"
                ref="csvFileInput"
                accept=".csv,text/csv"
                class="hidden"
                @change="onCsvFileSelected"
              />

              <button
                type="button"
                :disabled="isUpdatingFridayCsv"
                class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-transparent bg-[#BEF264] px-4 py-2.5 text-xs font-mono font-bold text-black shadow-[0_0_18px_rgba(190,242,100,0.3)] transition-all duration-200 hover:shadow-[0_0_24px_rgba(34,211,238,0.85)] hover:border-[#22D3EE] hover:bg-[#D9F99D] active:scale-95 disabled:opacity-60 disabled:cursor-wait"
                @click="triggerCsvUpload"
              >
                <Loader2 v-if="isUpdatingFridayCsv" class="h-4 w-4 animate-spin" />
                <span v-else>🔄 Actualizar CSV (Corte Semanal / Viernes)</span>
                <span v-if="isUpdatingFridayCsv">Conciliando corte semanal...</span>
              </button>
            </div>
          </header>

          <!-- Banner de Resumen Rápido de Conciliación Viernes a Viernes -->
          <div
            v-if="fridayReconciliationBanner"
            class="relative rounded-2xl border border-[#BEF264]/60 bg-[#BEF264]/[0.08] p-4 sm:p-5 shadow-[0_0_26px_rgba(190,242,100,0.16)] backdrop-blur-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div class="flex items-start gap-3 min-w-0">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#BEF264]/50 bg-[#BEF264]/15 text-[#BEF264]">
                <CheckCircle2 class="h-5 w-5" />
              </div>
              <div class="space-y-1.5 min-w-0">
                <p class="text-xs sm:text-sm font-bold text-[#BEF264] leading-snug">
                  {{ fridayReconciliationBanner.headline }}
                </p>
                <div class="flex items-center gap-2 flex-wrap text-[11px] font-mono text-slate-300">
                  <span class="rounded-md border border-white/[0.07] bg-black/35 px-2 py-0.5">
                    Archivo: {{ fridayReconciliationBanner.fileName }}
                  </span>
                  <span class="rounded-md border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2 py-0.5 text-[#22D3EE]">
                    {{ fridayReconciliationBanner.updatedTasksCount }} conciliadas por Task ID
                  </span>
                  <span class="rounded-md border border-emerald-400/35 bg-emerald-400/10 px-2 py-0.5 text-emerald-300">
                    +{{ fridayReconciliationBanner.newTasksAddedCount }} tareas nuevas
                  </span>
                  <span
                    v-if="fridayReconciliationBanner.newColumnsCount > 0"
                    class="rounded-md border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-amber-300"
                  >
                    +{{ fridayReconciliationBanner.newColumnsCount }} columnas nuevas ({{ fridayReconciliationBanner.newColumnsNames.join(', ') }})
                  </span>
                  <span class="rounded-md border border-white/[0.07] bg-black/35 px-2 py-0.5 text-white">
                    Total Sprint: {{ fridayReconciliationBanner.totalMergedRows }} tareas
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              class="self-end sm:self-center inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/[0.07] bg-black/30 text-slate-300 hover:bg-white/10 hover:text-white transition"
              title="Cerrar resumen de actualización"
              @click="fridayReconciliationBanner = null"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <!-- Banner de Error si falla la lectura del CSV -->
          <div
            v-if="csvUpdateError"
            class="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs flex items-center justify-between text-rose-200 gap-3"
          >
            <div class="flex items-center gap-2.5">
              <AlertCircle class="h-4 w-4 shrink-0 text-rose-400" />
              <span>{{ csvUpdateError }}</span>
            </div>
            <button
              type="button"
              class="cursor-pointer font-bold underline hover:text-white"
              @click="csvUpdateError = ''"
            >
              Cerrar
            </button>
          </div>

          <!-- ============================================================== -->
          <!-- SELECTOR DE 2 PESTAÑAS OFICIALES DEL MÓDULO DE SPRINT          -->
          <!--   1) Panel de Rendimiento y Salud (Bento 7 KPIs)               -->
          <!--   2) Creación de Nuevas Métricas (Cruces ClickUp)              -->
          <!-- ============================================================== -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-2xl border border-white/[0.07] bg-[#070A0F]/90 p-1.5 shadow-inner">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 w-full">
              <!-- Pestaña Principal: Bento Grid 2 en 1 (7 KPIs + Métricas Fijadas) -->
              <button
                type="button"
                class="cursor-pointer flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-left transition-all duration-300 ease-out"
                :class="
                  activeSprintModuleTab === 'bento'
                    ? 'border border-[var(--epic-accent)]/60 bg-[var(--epic-accent)]/15 text-white shadow-[0_0_20px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)]'
                    : 'border border-transparent bg-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                "
                @click="activeSprintModuleTab = 'bento'"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <span
                    class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors"
                    :class="
                      activeSprintModuleTab === 'bento'
                        ? 'border-[var(--epic-accent)]/60 bg-[var(--epic-accent)] text-[#070A0F]'
                        : 'border-white/[0.07] bg-[#0B0F17] text-slate-400'
                    "
                  >
                    <LayoutGrid class="h-4 w-4" />
                  </span>
                  <span class="text-xs sm:text-sm font-extrabold tracking-tight truncate">
                    Panel de Rendimiento y Salud (Bento 7 KPIs)
                  </span>
                </div>

                <div class="flex items-center gap-1.5 shrink-0 font-mono text-[10px] font-bold">
                  <span
                    class="rounded-full px-2 py-0.5 border"
                    :class="
                      activeSprintModuleTab === 'bento'
                        ? 'border-[var(--epic-accent)]/50 bg-[#070A0F]/80 text-[var(--epic-accent)]'
                        : 'border-white/[0.07] bg-[#0B0F17] text-slate-400'
                    "
                  >
                    7 KPIs
                  </span>
                  <span
                    v-if="effectiveEvaluatedCustomMetrics.length > 0"
                    class="rounded-full border border-[var(--epic-accent)]/45 bg-[var(--epic-accent)]/15 px-2 py-0.5 text-[var(--epic-accent)]"
                    :title="`${pinnedCustomMetricsCount} fijada(s) globalmente`"
                  >
                    +{{ effectiveEvaluatedCustomMetrics.length }} custom
                  </span>
                </div>
              </button>

              <!-- Pestaña Secundaria: Constructor Dinámico + Recomendador Local -->
              <button
                type="button"
                class="cursor-pointer flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-left transition-all duration-300 ease-out"
                :class="
                  activeSprintModuleTab === 'builder'
                    ? 'border border-[var(--epic-accent)]/65 bg-[var(--epic-accent)]/15 text-white shadow-[0_0_20px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)]'
                    : 'border border-transparent bg-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                "
                @click="activeSprintModuleTab = 'builder'"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <span
                    class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors"
                    :class="
                      activeSprintModuleTab === 'builder'
                        ? 'border-[var(--epic-accent)]/60 bg-[var(--epic-accent)] text-[#070A0F]'
                        : 'border-white/[0.07] bg-[#0B0F17] text-slate-400'
                    "
                  >
                    <Sparkles class="h-4 w-4" />
                  </span>
                  <span class="text-xs sm:text-sm font-extrabold tracking-tight truncate">
                    Creación de Nuevas Métricas (Cruces ClickUp)
                  </span>
                </div>

                <span
                  class="rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold border shrink-0"
                  :class="
                    activeSprintModuleTab === 'builder'
                      ? 'border-[var(--epic-accent)]/50 bg-[#070A0F]/80 text-[var(--epic-accent)]'
                      : 'border-white/[0.07] bg-[#0B0F17] text-slate-400'
                  "
                >
                  {{
                    effectiveEvaluatedCustomMetrics.length > 0
                      ? `${effectiveEvaluatedCustomMetrics.length} activa(s)`
                      : 'Cruces & Asistente'
                  }}
                </span>
              </button>
            </div>
          </div>

          <!-- PESTAÑA 1: BENTO GRID EJECUTIVO "2 EN 1" CONECTADO AL MOTOR LIMPIO -->
          <SprintBentoKpiDashboard
            v-if="activeSprintModuleTab === 'bento'"
            :rows="activeSprintRows"
            :all-rows="allSprintCsvRows"
            :core-kpis="effectiveCoreKpis"
            :column-availability="effectiveColumnAvailability"
            :evaluated-custom-metrics="effectiveEvaluatedCustomMetrics"
            :has-real-data="hasRealSprintCsv"
            :is-demo-active="isDemoDataActive"
            :squad-label="currentProject.name"
            :product-id="productId"
            :sprint-name="formattedSprintDisplayTitle"
            :last-updated-at="currentSprint?.lastCsvUpdatedAt || ''"
            @open-builder-tab="activeSprintModuleTab = 'builder'"
            @toggle-pin-recipe="handleTogglePinCustomRecipe"
            @remove-custom-recipe="handleRemoveCustomRecipe"
          />

          <!-- PESTAÑA 2: CREACIÓN DE NUEVAS MÉTRICAS (CRUCES CLICKUP + ASISTENTE) -->
          <div v-else class="space-y-5">
            <!-- Cabecera de Pestaña 2 + Botón Destacado 'Asistente de Métricas: ¿Qué puedo medir?' -->
            <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-[#070A0F]/90 p-4 sm:p-5 shadow-lg">
              <div class="space-y-1.5 min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="inline-flex items-center gap-1.5 rounded-md border border-[var(--epic-accent)]/50 bg-[var(--epic-accent)]/15 px-2.5 py-0.5 text-[10px] font-mono font-black uppercase tracking-wider text-[var(--epic-accent)]">
                    <Layers class="h-3 w-3" />
                    <span>CONSTRUCTOR MULTIDIMENSIONAL CLICKUP</span>
                  </span>

                  <span class="rounded-full border border-white/[0.07] bg-[#0B0F17] px-2.5 py-0.5 text-[10.5px] font-mono text-slate-300">
                    {{ activeSprintRows.length }} entregables · {{ effectiveExportFormat }}
                  </span>

                  <span
                    v-if="schemaStore.newlyDetectedColumns?.length"
                    class="inline-flex items-center gap-1 rounded-full border border-[var(--epic-accent)]/45 bg-[var(--epic-accent)]/12 px-2.5 py-0.5 text-[10.5px] font-mono font-bold text-[var(--epic-accent)]"
                  >
                    <Sparkles class="h-3 w-3" />
                    <span>+{{ schemaStore.newlyDetectedColumns.length }} campo(s) nuevo(s) en CSV</span>
                  </span>
                </div>

                <h2 class="text-base sm:text-lg font-extrabold text-white tracking-tight">
                  Creación de Nuevas Métricas y Cruces Dinámicos del Sprint
                </h2>
                <p class="text-xs text-slate-400 leading-relaxed max-w-3xl">
                  Explora las columnas reales detectadas en tu CSV agrupadas por tipo semántico, compara estados específicos cara a cara o consulta al Asistente para pintar nuevas métricas en 1 clic.
                </p>
              </div>

              <div class="flex items-center gap-2.5 flex-wrap shrink-0">
                <MetricAdvisorChatModal
                  :sprint-id="sprintId"
                  :sprint-name="formattedSprintDisplayTitle"
                  :squad-id="productId"
                  :squad-label="currentProject.name"
                  :is-web-squad="isAppWebTimeLogged"
                  :has-real-data="hasRealSprintCsv"
                  @load-recipe="handleLoadRecipeFromAdvisor"
                />

                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0B0F17] px-3.5 py-2.5 text-xs font-mono font-bold text-slate-200 hover:border-[var(--epic-accent)]/60 hover:text-[var(--epic-accent)] transition"
                  @click="activeSprintModuleTab = 'bento'"
                >
                  <ArrowLeft class="h-3.5 w-3.5" />
                  <span>Panel Bento (7 KPIs)</span>
                </button>
              </div>
            </div>

            <!-- Constructor Dinámico de Cruces separado por grupo (`groupedFieldsForUi`) -->
            <DynamicCrossMetricBuilder
              ref="crossMetricBuilderRef"
              :sprint-id="sprintId"
              :sprint-name="formattedSprintDisplayTitle"
              :squad-id="productId"
              :squad-label="currentProject.name"
              :is-web-squad="isAppWebTimeLogged"
              :has-real-data="hasRealSprintCsv"
              @open-advisor="metricsStore.isAdvisorModalOpen = true"
              @switch-to-bento="activeSprintModuleTab = 'bento'"
            />
          </div>
        </section>

        <!-- ================================================================ -->
        <!-- SECCIÓN INFERIOR: HIGIENE DE CICLOS + 2 ACORDEONES OPERATIVOS    -->
        <!-- ================================================================ -->
        <section class="pt-4 border-t border-white/[0.07] space-y-5">
          <!-- Bloque Restaurado: Data Inconclusa / Incongruencias de Otros Tableros y Ciclos -->
          <div
            v-if="hasRealSprintCsv || isDemoDataActive"
            class="rounded-2xl border p-4 sm:p-5 backdrop-blur-xl shadow-xl transition-all duration-300 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            :class="
              incongruentItems.length > 0
                ? 'border-amber-500/45 bg-gradient-to-r from-amber-950/35 via-[#0B0F17]/95 to-[#0B0F17]/95 shadow-[0_0_24px_rgba(245,158,11,0.12)]'
                : 'border-emerald-500/30 bg-[#0B0F17]/90'
            "
          >
            <div class="flex items-start gap-3.5 min-w-0">
              <span
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
                :class="
                  incongruentItems.length > 0
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-300 shadow-[0_0_14px_rgba(245,158,11,0.25)]'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                "
              >
                <AlertTriangle v-if="incongruentItems.length > 0" class="h-5 w-5" />
                <CheckCircle2 v-else class="h-5 w-5" />
              </span>

              <div class="min-w-0 space-y-1.5">
                <div class="flex items-center gap-2 flex-wrap">
                  <h3 class="text-sm sm:text-base font-extrabold text-white">
                    Incongruencias / Tareas de otros tableros o fuera del ciclo
                  </h3>
                  <span
                    class="rounded-full px-2.5 py-0.5 text-[11px] font-mono font-bold border"
                    :class="
                      incongruentItems.length > 0
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    "
                  >
                    {{
                      incongruentItems.length > 0
                        ? `${incongruentItems.length} detectada(s)`
                        : '0 incongruencias'
                    }}
                  </span>
                </div>

                <p class="text-xs text-slate-300 leading-relaxed">
                  <template v-if="incongruentItems.length > 0">
                    Se detectaron filas en el CSV que pertenecen a otros Sprints/ciclos, provienen de otros tableros o carecen de Sprint válido asignado en ClickUp.
                  </template>
                  <template v-else>
                    El 100% de las tareas activas del CSV están correctamente asociadas al ciclo actual sin cruces de otros Sprints ni tableros externos.
                  </template>
                </p>

                <div v-if="incongruentItems.length > 0" class="flex items-center gap-2 flex-wrap pt-0.5">
                  <button
                    v-for="rc in incongruenceReasonCards.filter((c) => c.count > 0)"
                    :key="rc.key"
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[var(--epic-accent)]/35 bg-black/40 px-2.5 py-1 text-[11px] font-mono font-semibold text-[var(--epic-accent)] hover:bg-[var(--epic-accent)]/20 hover:border-[var(--epic-accent)] transition"
                    @click="openIncongruenceModal(rc.key)"
                  >
                    <span>⚠️ {{ rc.label }}:</span>
                    <strong class="text-white">{{ rc.count }}</strong>
                  </button>
                </div>
              </div>
            </div>

            <div class="flex items-center justify-end shrink-0">
              <button
                type="button"
                class="cursor-pointer inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-mono font-extrabold transition-all duration-300"
                :class="
                  incongruentItems.length > 0
                    ? 'border-[var(--epic-accent)]/70 bg-[var(--epic-accent)] text-[#070A0F] shadow-[0_0_18px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)] hover:brightness-110'
                    : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/15'
                "
                @click="openIncongruenceModal('ALL')"
              >
                <AlertTriangle v-if="incongruentItems.length > 0" class="h-4 w-4 shrink-0" />
                <CheckCircle2 v-else class="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  {{
                    incongruentItems.length > 0
                      ? `Ver Detalle y Corregir (${incongruentItems.length})`
                      : 'Ver Auditoría de Ciclos'
                  }}
                </span>
              </button>
            </div>
          </div>

          <!-- 1. Acordeón Operativo: 👥 Detalle y Carga de Trabajo por Desarrollador -->
          <div class="rounded-2xl border border-white/[0.07] bg-[#0B0F17]/90 backdrop-blur-xl shadow-2xl transition-all duration-300 overflow-hidden">
            <button
              type="button"
              @click="toggleDevelopersDropdown"
              class="w-full flex items-center justify-between p-5 hover:bg-white/[0.02] transition-colors cursor-pointer text-left select-none"
            >
              <div class="flex items-center gap-3.5">
                <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
                  <Users class="h-5 w-5" />
                </span>
                <div>
                  <h3 class="text-base sm:text-lg font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>👥 Detalle y Carga de Trabajo por Desarrollador</span>
                    <span class="text-xs font-mono font-medium text-slate-400">
                      ({{ isDevelopersDropdownOpen ? 'Clic para colapsar ▲' : 'Clic para desplegar ▼' }})
                    </span>
                  </h3>
                  <p class="text-xs text-slate-400 mt-0.5">
                    {{ developerAccordionSubtitle }}
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-3 shrink-0">
                <span class="hidden sm:inline-flex text-xs font-mono font-bold px-3 py-1 rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-300">
                  Equipo Activo
                </span>
                <div
                  class="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--epic-accent)]/40 bg-[var(--epic-accent)]/10 text-[var(--epic-accent)] shadow-[0_0_12px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)] hover:bg-[var(--epic-accent)]/25 hover:border-[var(--epic-accent)]/70 hover:shadow-[0_0_16px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)] transition-all duration-300"
                  :class="{ 'rotate-180 border-[var(--epic-accent)] text-white shadow-[0_0_16px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)]': isDevelopersDropdownOpen }"
                >
                  <ChevronDown class="h-4 w-4" />
                </div>
              </div>
            </button>

            <div v-if="isDevelopersDropdownOpen" class="border-t border-white/[0.07] p-5 space-y-6">
              <SprintDeveloperCardsSection
                :rows="activeSprintRows"
                :all-rows="allSprintCsvRows"
                :has-real-data="hasRealSprintCsv"
                :is-demo-active="isDemoDataActive"
                :squad-label="currentProject.name"
                :product-id="productId"
                :sprint-name="currentSprintName"
                :sprint-id="sprintId"
                :is-web-squad="isAppWebTimeLogged"
              />
            </div>
          </div>

          <!-- 2. Acordeón Operativo: 📋 Detalle de Lista de Historias de ClickUp Asociadas -->
          <div class="rounded-2xl border border-white/[0.07] bg-[#0B0F17]/90 backdrop-blur-xl shadow-2xl transition-all duration-300 overflow-hidden">
            <button
              type="button"
              @click="toggleTasksDropdown"
              class="w-full flex items-center justify-between p-5 hover:bg-white/[0.02] transition-colors cursor-pointer text-left select-none"
            >
              <div class="flex items-center gap-3.5">
                <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#BEF264]/30 bg-[#BEF264]/10 text-[#BEF264]">
                  <Table class="h-5 w-5" />
                </span>
                <div>
                  <h3 class="text-base sm:text-lg font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>📋 Detalle de Lista de Historias de ClickUp Asociadas</span>
                    <span class="text-xs font-mono font-medium text-slate-400">
                      ({{ isTasksDropdownOpen ? 'Clic para colapsar ▲' : 'Clic para desplegar ▼' }})
                    </span>
                  </h3>
                  <p class="text-xs text-slate-400 mt-0.5">
                    Tabla auditable con buscador en vivo, filtros y enlace directo a ClickUp
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-3 shrink-0">
                <span class="hidden sm:inline-flex text-xs font-mono font-bold px-3 py-1 rounded-full border border-white/[0.07] bg-slate-800 text-slate-300">
                  {{ activeSprintRows.length > 0 ? `${activeSprintRows.length} tareas` : 'Auditoría' }}
                </span>
                <div
                  class="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--epic-accent)]/40 bg-[var(--epic-accent)]/10 text-[var(--epic-accent)] shadow-[0_0_12px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)] hover:bg-[var(--epic-accent)]/25 hover:border-[var(--epic-accent)]/70 hover:shadow-[0_0_16px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)] transition-all duration-300"
                  :class="{ 'rotate-180 border-[var(--epic-accent)] text-white shadow-[0_0_16px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)]': isTasksDropdownOpen }"
                >
                  <ChevronDown class="h-4 w-4" />
                </div>
              </div>
            </button>

            <div v-if="isTasksDropdownOpen" class="border-t border-white/[0.07] p-5 space-y-4">
              <SprintTraceabilityTableSection
                :rows="activeSprintRows"
                :has-real-data="hasRealSprintCsv"
                :is-demo-active="isDemoDataActive"
              />
            </div>
          </div>
        </section>
      </div>

      <!-- Pie global de la aplicación -->
      <div class="mt-auto p-4 text-center text-xs text-white opacity-90">
        Epic Technology Developers, C.A v 1.0.0
      </div>
    <template #overlays>

    <!-- ================================================================== -->
    <!-- MODAL DE INCONGRUENCIAS CLICKUP / TAREAS DE OTROS TABLEROS Y CICLOS-->
    <!-- ================================================================== -->
    <Teleport to="body">
      <div
        v-if="isIncongruenceModalOpen"
        class="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-5 bg-black/85 backdrop-blur-md"
        @click.self="isIncongruenceModalOpen = false"
      >
        <div
          class="relative w-[95vw] max-w-6xl max-h-[92vh] flex flex-col rounded-2xl border border-amber-400/35 bg-[#070A0F] shadow-[0_0_70px_rgba(0,0,0,0.95)] text-slate-100 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <!-- Cabecera -->
          <div class="flex items-start justify-between gap-4 border-b border-white/[0.07] bg-[#0B0F17] p-4 sm:p-5 pr-14 relative shrink-0">
            <div class="space-y-1.5 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="rounded-md border border-amber-400/50 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-mono font-bold text-amber-300">
                  HIGIENE DE DATOS CLICKUP
                </span>
                <span
                  class="rounded-full px-3 py-0.5 text-xs font-mono font-black"
                  :class="
                    incongruentItems.length > 0
                      ? 'bg-amber-400 text-[#070A0F]'
                      : 'bg-emerald-400 text-[#070A0F]'
                  "
                >
                  {{ incongruentItems.length }} incongruencia(s)
                </span>
              </div>

              <h3 class="text-lg sm:text-xl font-black text-white tracking-tight">
                Tareas de Otros Tableros, Otros Ciclos o Sin Sprint Válido
              </h3>

              <p class="text-xs text-slate-300 leading-relaxed max-w-4xl">
                Detecta automáticamente las tareas del CSV que apuntan a otro Sprint, carecen de Sprint en ClickUp, son subtareas con padre externo o se encuentran archivadas, con acceso directo para corregirlas en 1 clic.
              </p>
            </div>

            <button
              type="button"
              class="cursor-pointer absolute top-4 right-4 z-20 rounded-xl border border-white/15 bg-white/[0.06] p-2 text-slate-300 hover:bg-white/15 hover:text-white transition"
              title="Cerrar modal"
              @click="isIncongruenceModalOpen = false"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <!-- Tarjetas de Motivo Interactivas -->
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 border-b border-white/[0.07] bg-[#0B0F17] px-4 sm:px-5 py-3 shrink-0">
            <button
              v-for="rc in incongruenceReasonCards"
              :key="`mod-rc-${rc.key}`"
              type="button"
              class="cursor-pointer rounded-xl border p-2.5 text-left transition-all duration-200"
              :class="
                incSelectedReason === rc.key
                  ? 'border-[var(--epic-accent)] bg-[var(--epic-accent)]/15 shadow-[0_0_15px_color-mix(in_srgb,var(--epic-accent)_30%,transparent)]'
                  : 'border-white/[0.07] bg-[#0B0F17]/90 hover:border-white/25'
              "
              @click="incSelectedReason = incSelectedReason === rc.key ? 'ALL' : rc.key"
            >
              <div class="text-[11px] font-bold text-slate-400 truncate">{{ rc.label }}</div>
              <div class="font-mono text-lg font-black text-white mt-0.5">{{ rc.count }}</div>
              <div class="text-[10px] font-mono text-slate-400 truncate mt-0.5">{{ rc.hint }}</div>
            </button>
          </div>

          <!-- Barra de Filtros Globales Desbloqueados -->
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 border-b border-white/[0.07] bg-[#0B0F17]/80 px-4 sm:px-5 py-3 shrink-0">
            <div class="relative flex-1 max-w-md">
              <Search class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                v-model="incSearchQuery"
                type="text"
                placeholder="Buscar Task ID, tarea, responsable, ruta o Sprint..."
                class="w-full rounded-xl border border-white/[0.07] bg-[#070A0F] pl-9 pr-3 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:border-[var(--epic-accent)] focus:outline-none"
              />
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <select
                v-model="incSelectedStatus"
                class="cursor-pointer rounded-xl border border-white/15 bg-[#070A0F] px-3 py-1.5 text-xs font-mono text-white focus:border-[var(--epic-accent)] focus:outline-none"
              >
                <option value="ALL">Todos los estados ({{ incongruentItems.length }})</option>
                <option
                  v-for="st in incongruenceStatusOptions"
                  :key="`inc-st-${st.label}`"
                  :value="st.label"
                >
                  {{ st.label }} ({{ st.count }})
                </option>
              </select>

              <select
                v-model="incSelectedType"
                class="cursor-pointer rounded-xl border border-white/15 bg-[#070A0F] px-3 py-1.5 text-xs font-mono text-white focus:border-[var(--epic-accent)] focus:outline-none"
              >
                <option value="ALL">Todos los tipos</option>
                <option
                  v-for="tOpt in AGILE_TASK_TYPE_OPTIONS"
                  :key="`inc-tp-${tOpt}`"
                  :value="tOpt"
                >
                  {{ tOpt }}
                </option>
              </select>

              <button
                v-if="hasActiveIncongruenceFilter"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-[var(--epic-accent)]/50 bg-[var(--epic-accent)]/15 px-3 py-1.5 text-xs font-mono font-bold text-[var(--epic-accent)] hover:bg-[var(--epic-accent)]/25 transition"
                @click="resetIncongruenceFilters"
              >
                <RotateCcw class="h-3.5 w-3.5" />
                <span>Ver todas ({{ incongruentItems.length }})</span>
              </button>

              <span class="text-xs font-mono text-slate-300 ml-1">
                Mostrando <strong class="text-white">{{ filteredIncongruentItems.length }}</strong> de <strong class="text-white">{{ incongruentItems.length }}</strong> tareas
              </span>
            </div>
          </div>

          <!-- Tabla Auditable sin recorte derecho -->
          <div class="flex-1 overflow-y-auto p-4 sm:p-5">
            <div
              v-if="filteredIncongruentItems.length > 0"
              class="overflow-x-auto rounded-xl border border-white/[0.07] bg-[#0B0F17]/80"
            >
              <table class="min-w-[860px] w-full table-fixed text-left text-xs border-collapse">
                <thead class="border-b border-white/[0.07] bg-[#070A0F] text-[10px] font-mono uppercase text-slate-400">
                  <tr>
                    <th class="w-[10%] px-2.5 py-2.5">Task ID</th>
                    <th class="w-[24%] px-2.5 py-2.5">Tarea / Relación Padre</th>
                    <th class="w-[13%] px-2 py-2.5">Tipo Agile</th>
                    <th class="w-[13%] px-2 py-2.5">Responsable</th>
                    <th class="w-[12%] px-2 py-2.5 text-center">Estado · %</th>
                    <th class="w-[17%] px-2.5 py-2.5">Motivo / Ruta ClickUp</th>
                    <th class="w-[11%] min-w-[96px] px-2.5 py-2.5 text-right">CLICKUP</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5 font-mono">
                  <tr
                    v-for="item in filteredIncongruentItems"
                    :key="item.uid"
                    class="hover:bg-white/[0.03] transition"
                  >
                    <td class="px-2.5 py-2.5 truncate">
                      <a
                        :href="item.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-bold text-[#22D3EE] hover:underline inline-flex items-center gap-1 truncate max-w-full"
                      >
                        <span class="truncate">#{{ item.taskId }}</span>
                      </a>
                    </td>

                    <td class="px-2.5 py-2.5 font-sans min-w-0">
                      <div class="font-semibold text-white truncate" :title="item.taskName">
                        {{ item.taskName }}
                      </div>
                      <div v-if="item.parentName" class="mt-1 flex items-center gap-1 font-mono text-[10px] min-w-0">
                        <a
                          v-if="item.parentUrl"
                          :href="item.parentUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.2 text-amber-300 hover:bg-amber-500/20 truncate max-w-full"
                        >
                          <Folder class="h-2.5 w-2.5 shrink-0" />
                          <span class="truncate">{{ item.parentName }}</span>
                        </a>
                        <span
                          v-else
                          class="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.2 text-amber-300 truncate max-w-full"
                        >
                          <Folder class="h-2.5 w-2.5 shrink-0" />
                          <span class="truncate">{{ item.parentName }}</span>
                        </span>
                      </div>
                    </td>

                    <td class="px-2 py-2.5">
                      <span class="inline-flex items-center rounded border border-white/15 bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-bold text-slate-200 truncate max-w-full">
                        {{ item.typeLabel }}
                      </span>
                    </td>

                    <td class="px-2 py-2.5 min-w-0" :title="item.allAssigneesLabel">
                      <div class="inline-flex items-center gap-1 max-w-full">
                        <span
                          class="truncate"
                          :class="item.isUnassigned ? 'text-amber-300 font-bold' : 'text-slate-200 font-sans'"
                        >
                          {{ item.primaryAssignee }}
                        </span>
                        <span
                          v-if="item.extraAssigneesCount > 0"
                          class="rounded-full border border-[#22D3EE]/40 bg-[#22D3EE]/15 px-1 py-0.2 text-[9.5px] font-bold text-[#22D3EE] shrink-0"
                        >
                          +{{ item.extraAssigneesCount }}
                        </span>
                      </div>
                    </td>

                    <td class="px-2 py-2.5 text-center">
                      <span class="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-bold text-slate-200 truncate max-w-full">
                        <span class="truncate">{{ item.statusLabel }}</span>
                        <span class="text-[#22D3EE] shrink-0">{{ item.progressPct }}%</span>
                      </span>
                    </td>

                    <td class="px-2.5 py-2.5 min-w-0">
                      <div class="inline-flex items-center gap-1 rounded border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 truncate max-w-full" :title="item.reasonLabel">
                        ⚠️ <span class="truncate">{{ item.reasonLabel }}</span>
                      </div>
                      <div class="mt-0.5 text-[10px] text-slate-400 truncate" :title="`${item.sprintCell} · ${item.clickupPath}`">
                        📍 {{ item.sprintCell }} · {{ item.clickupPath }}
                      </div>
                    </td>

                    <td class="px-2.5 py-2.5 text-right whitespace-nowrap">
                      <a
                        :href="item.clickupUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--epic-accent)]/50 bg-[var(--epic-accent)]/15 px-2 py-1 text-[10.5px] font-sans font-bold text-[var(--epic-accent)] hover:bg-[var(--epic-accent)]/25 hover:text-white transition"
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
              <p v-if="incongruentItems.length === 0" class="text-emerald-300 font-bold">
                ✅ 0 incongruencias en el corte actual: todas las tareas pertenecen oficialmente a este Sprint.
              </p>
              <template v-else>
                <p>No se encontraron incongruencias con el filtro seleccionado.</p>
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[var(--epic-accent)]/40 bg-[var(--epic-accent)]/15 px-3 py-1.5 text-xs font-bold text-[var(--epic-accent)] hover:bg-[var(--epic-accent)]/25 transition"
                  @click="resetIncongruenceFilters"
                >
                  Ver todas ({{ incongruentItems.length }})
                </button>
              </template>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-[#0B0F17] px-4 sm:px-5 py-3 text-xs font-mono text-slate-400 shrink-0">
            <span>🔗 Enlace directo homologado: https://app.clickup.com/t/{Task ID}</span>
            <button
              type="button"
              class="cursor-pointer rounded-xl border border-white/15 bg-white/[0.06] px-4 py-1.5 font-sans text-xs font-bold text-white hover:bg-white/15 transition"
              @click="isIncongruenceModalOpen = false"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </Teleport>
    </template>
  </MainLayout>
</template>

<style scoped>
select option {
  background-color: #0B0F17 !important;
  color: #ffffff !important;
}
</style>
