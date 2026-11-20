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
  RotateCcw,
  RefreshCw,
  GitMerge,
  FileSpreadsheet
} from 'lucide-vue-next'
import { resetGlobalIngestionState } from '../../infrastructure/csv/CsvIngestionAdapter.js'
import { usePortfolioStore } from '../stores/portfolioStore.js'
import { useAreasStore } from '../stores/areasStore.js'
import { useSprintsStore, extractSprintDevelopersFromCsvRows } from '../stores/sprintsStore.js'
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
import CsvSchemaBadge from '../components/CsvSchemaBadge.vue'
import { formatCleanSprintTitle } from '../../application/utils/sprintTitleFormatter.js'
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

// Flags de control para ocultar temporalmente "Quitar/Ocultar KPIs" y "Creación de Nuevas Métricas" (sin eliminar código)
const ENABLE_KPI_VISIBILITY_CONTROLS = false
const ENABLE_CUSTOM_METRICS_SECTION = false
const storedHiddenKpis = ref([])
const hiddenKpis = computed(() =>
  ENABLE_KPI_VISIBILITY_CONTROLS ? storedHiddenKpis.value : []
)

// Estado de sección desplegable para Creación de Nuevas Métricas (Cruces ClickUp)
const isBuilderSectionOpen = ref(false)
const crossMetricBuilderRef = ref(null)
const builderSectionRef = ref(null)
const bentoDashboardRef = ref(null)
const hasCustomKpiOrder = ref(false)

// Drag & Drop por grupo (Cabecera/KPIs, Grupo 1 Squad y Grupo 2 Auditoría) con clave versionada _v2
const LOWER_SECTIONS_ORDER_STORAGE_KEY = 'epic_sprint_lower_sections_order_v2'

const topSectionsOrder = ref(['header', 'kpis'])
const squadSectionsOrder = ref(['developers', 'tasks', 'builder'])
const auditSectionsOrder = ref(['quality', 'csvAudit'])

const SECTION_GROUP_BY_KEY = Object.freeze({
  header: 'top',
  kpis: 'top',
  developers: 'squad',
  tasks: 'squad',
  builder: 'squad',
  quality: 'audit',
  csvAudit: 'audit'
})

function isValidGroupOrder(arr, requiredKeys) {
  return (
    Array.isArray(arr) &&
    requiredKeys.every((k) => arr.includes(k)) &&
    arr.every((k) => typeof k === 'string')
  )
}

function loadPersistedSectionsOrderV2() {
  if (typeof localStorage === 'undefined') return
  try {
    const raw = localStorage.getItem(LOWER_SECTIONS_ORDER_STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (isValidGroupOrder(parsed?.top, ['header', 'kpis'])) {
      topSectionsOrder.value = parsed.top.filter((k) => SECTION_GROUP_BY_KEY[k] === 'top')
    }
    if (isValidGroupOrder(parsed?.squad, ['developers', 'tasks'])) {
      const cleanSquad = parsed.squad.filter((k) => SECTION_GROUP_BY_KEY[k] === 'squad')
      if (!cleanSquad.includes('builder')) cleanSquad.push('builder')
      squadSectionsOrder.value = cleanSquad
    }
    if (isValidGroupOrder(parsed?.audit, ['quality', 'csvAudit'])) {
      auditSectionsOrder.value = parsed.audit.filter((k) => SECTION_GROUP_BY_KEY[k] === 'audit')
    }
  } catch {}
}

function savePersistedSectionsOrderV2() {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(
      LOWER_SECTIONS_ORDER_STORAGE_KEY,
      JSON.stringify({
        top: topSectionsOrder.value,
        squad: squadSectionsOrder.value,
        audit: auditSectionsOrder.value
      })
    )
  } catch {}
}

function resolveGroupOrderRef(groupName) {
  if (groupName === 'top') return topSectionsOrder
  if (groupName === 'squad') return squadSectionsOrder
  if (groupName === 'audit') return auditSectionsOrder
  return null
}

const armedMainSectionHandle = ref(null)
const draggingMainSection = ref(null)
const dragOverMainSection = ref(null)

function getMainSectionOrder(sectionKey) {
  const groupName = SECTION_GROUP_BY_KEY[sectionKey]
  const orderRef = resolveGroupOrderRef(groupName)
  if (!orderRef) return 99
  const idx = orderRef.value.indexOf(sectionKey)
  return idx >= 0 ? idx + 1 : 99
}

function onMainSectionDragStart(sectionKey, event) {
  if (armedMainSectionHandle.value !== sectionKey) {
    event?.preventDefault?.()
    return
  }
  draggingMainSection.value = sectionKey
  if (event?.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', sectionKey)
  }
}

function onMainSectionDragOver(targetKey) {
  const sourceKey = draggingMainSection.value
  if (
    sourceKey &&
    sourceKey !== targetKey &&
    SECTION_GROUP_BY_KEY[sourceKey] === SECTION_GROUP_BY_KEY[targetKey]
  ) {
    dragOverMainSection.value = targetKey
  }
}

function onMainSectionDrop(targetKey) {
  const sourceKey = draggingMainSection.value
  draggingMainSection.value = null
  dragOverMainSection.value = null
  armedMainSectionHandle.value = null
  if (!sourceKey || sourceKey === targetKey) return

  const groupName = SECTION_GROUP_BY_KEY[sourceKey]
  if (!groupName || groupName !== SECTION_GROUP_BY_KEY[targetKey]) return

  const orderRef = resolveGroupOrderRef(groupName)
  if (!orderRef) return

  const next = [...orderRef.value]
  const fromIdx = next.indexOf(sourceKey)
  const toIdx = next.indexOf(targetKey)
  if (fromIdx < 0 || toIdx < 0) return

  const [moved] = next.splice(fromIdx, 1)
  next.splice(toIdx, 0, moved)
  orderRef.value = next
  savePersistedSectionsOrderV2()
}

function onMainSectionDragEnd() {
  draggingMainSection.value = null
  dragOverMainSection.value = null
  armedMainSectionHandle.value = null
}

function openBuilderSection() {
  if (!ENABLE_CUSTOM_METRICS_SECTION) return
  isBuilderSectionOpen.value = true
  nextTick(() => {
    builderSectionRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
}

function handleLoadRecipeFromAdvisor(recipePayload) {
  if (!ENABLE_CUSTOM_METRICS_SECTION) return
  isBuilderSectionOpen.value = true
  nextTick(() => {
    crossMetricBuilderRef.value?.loadRecipeIntoForm(recipePayload)
    builderSectionRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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
const DEMO_TASKS_POOL = []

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
const formattedSprintDisplayTitle = computed(() => {
  const homologated = formatHomologatedSprintTitle(currentSprintName.value, {
    activeSprintHint: currentSprint.value?.name || sprintId.value,
    fallbackStartDate: currentSprint.value?.startDate,
    fallbackEndDate: currentSprint.value?.endDate
  })
  return formatCleanSprintTitle(homologated, false)
})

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
  return []
})

// Filas activas del Sprint leyendo todas las variantes de asignados del CSV, aislando infiltraciones de otro Squad y respetando desvinculaciones
const activeSprintRows = computed(() => {
  if (!hasRealSprintCsv.value) return []
  const allRows = schemaStore.prunedRows || []
  const sName = currentSprintName.value

  return allRows.filter((row) => {
    if (!row || typeof row !== 'object') return false
    if (
      row.isForeignSquadTask === true ||
      row.isOfficialSprintTask === false ||
      row.incongruenceType === 'INFILTRACION_SQUAD_EXTERNO' ||
      row.incongruenceType === 'TAREA_ARCHIVADA'
    ) {
      return false
    }
    const rawAssignees =
      row['Assignee'] ??
      row['Assignees'] ??
      row.assignee ??
      row.assignees ??
      row.developer ??
      row.assignedTo ??
      (Array.isArray(row.allAssignees) && row.allAssignees.length > 0 ? row.allAssignees : null) ??
      row.primaryAssignee ??
      row['Personas asignadas']
    const assignees = splitAssignees(rawAssignees)

    if (assignees.length === 1 && assignees[0] === 'Sin asignar') {
      return !usersStore.isDeveloperExcludedFromSprint('Sin asignar', sName, sprintId.value)
    }

    return assignees.some(
      (dev) => !usersStore.isDeveloperExcludedFromSprint(dev, sName, sprintId.value)
    )
  })
})

// Desarrolladores del Sprint extraídos única y exclusivamente de la columna Assignee del CSV (totalTasks > 0)
const sprintCsvDevelopers = computed(() =>
  extractSprintDevelopersFromCsvRows(activeSprintRows.value)
)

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
const isQualityGuideHovered = ref(false)
const isQualityGuidePinned = ref(false)
const qualityGuideRef = ref(null)
const isQualityGuideOpen = computed(() => Boolean(isQualityGuideHovered.value || isQualityGuidePinned.value))

function toggleQualityGuidePin() {
  isQualityGuidePinned.value = !isQualityGuidePinned.value
  if (!isQualityGuidePinned.value) {
    isQualityGuideHovered.value = false
  }
}

function closeQualityGuide() {
  isQualityGuidePinned.value = false
  isQualityGuideHovered.value = false
}

function handleQualityDocumentClick(event) {
  if (
    isQualityGuidePinned.value &&
    qualityGuideRef.value &&
    !qualityGuideRef.value.contains(event.target)
  ) {
    closeQualityGuide()
  }
}
const incSearchQuery = ref('')
const incSelectedStatus = ref('ALL')
const incSelectedType = ref('ALL')
const incSelectedReason = ref('ALL')

const incongruentItems = computed(() => {
  const allRaw = Array.isArray(allSprintCsvRows.value) ? allSprintCsvRows.value : []
  const liveIncongruent = allRaw.filter(
    (r) =>
      r &&
      (r.isForeignSquadTask === true ||
        r.isIncongruent === true ||
        r.isOfficialSprintTask === false ||
        r.incongruenceType === 'INFILTRACION_SQUAD_EXTERNO')
  )

  const engineIncongruent =
    hasRealSprintCsv.value
      ? (metricsStore.advancedMetricsResult?.sprintId === sprintId.value
          ? metricsStore.advancedMetricsResult?.incongruentTasks
          : null) || schemaStore.incongruentTasks || []
      : []

  const candidateRows =
    liveIncongruent.length > 0 ? liveIncongruent : engineIncongruent

  if (candidateRows.length === 0) return []

  return candidateRows
    .filter((r) => Boolean(r && typeof r === 'object'))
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
      const assignees = parseHomologatedAssignees(r)

      const rawSprintCol =
        Array.isArray(r.sprintsList) && r.sprintsList.length > 0
          ? `[${r.sprintsList.join(', ')}]`
          : String(
              r.rawSprintsCell || r['Sprints'] || r.sprints || r['Sprint'] || r['List'] || ''
            ).trim()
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
      const folderName = String(r['Folder'] || r.folder || '').trim()
      const listName = String(r['List'] || r.list || '').trim()
      const isForeignSquadTask = Boolean(
        r.isForeignSquadTask === true || r.incongruenceType === 'INFILTRACION_SQUAD_EXTERNO'
      )
      const reasonKey = isForeignSquadTask
        ? 'INFILTRACION_SQUAD_EXTERNO'
        : r.incongruenceType || 'OTRO_SPRINT'
      const reasonLabel = isForeignSquadTask
        ? r.incongruenceLabel ||
          `Infiltrada de ${r.foreignSquadLabel || 'otro Squad / Épica externa'}`
        : r.incongruenceLabel || 'Otro Ciclo / Tablero'
      const foreignOriginReason = String(r.foreignOriginReason || '').trim()
      const nestingSummary = [
        parentName ? `Padre: ${parentName}` : '',
        folderName ? `Folder: ${folderName}` : '',
        listName ? `List: ${listName}` : '',
      ]
        .filter(Boolean)
        .join(' · ')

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
        isForeignSquadTask,
        foreignOriginReason,
        nestingSummary,
        reasonKey,
        reasonLabel,
        sprintCell: rawSprintCol || 'Sin Sprint en CSV',
        clickupPath: String(r.clickupPath || nestingSummary || 'ClickUp').trim(),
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
  const foreignSquad = all.filter((i) => i.reasonKey === 'INFILTRACION_SQUAD_EXTERNO')
  const otherSprint = all.filter((i) => i.reasonKey === 'OTRO_SPRINT')
  const noSprint = all.filter((i) => i.reasonKey === 'SIN_SPRINT_ASIGNADO')
  const orphanSub = all.filter((i) => i.reasonKey === 'SUBTAREA_HUERFANA')
  const archived = all.filter((i) => i.reasonKey === 'TAREA_ARCHIVADA')
  const inconclusive = all.filter((i) => i.reasonKey === 'DATA_INCONCLUSA')

  const baseCards = [
    {
      key: 'INFILTRACION_SQUAD_EXTERNO',
      label: 'Tareas infiltradas / cruzadas desde otro Squad o Épica externa',
      count: foreignSquad.length,
      hint: 'Aisladas de los KPIs por nacer en otro Squad o Épica externa'
    },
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
        .syncDevelopersFromCsv(
          schemaStore.prunedRows,
          currentSprintName.value,
          productId.value,
          { sprintId: targetHydrateSprintId, forceRegisterFromCsv: true }
        )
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
          .syncDevelopersFromCsv(
            schemaStore.prunedRows,
            currentSprintName.value,
            productId.value,
            { sprintId: targetHydrateSprintId, forceRegisterFromCsv: true }
          )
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
        .syncDevelopersFromCsv(
          reconciled.rows,
          currentSprintName.value,
          productId.value,
          { sprintId: sprintId.value, forceRegisterFromCsv: true }
        )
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
  if (event.key === 'Escape') {
    if (isQualityGuidePinned.value || isQualityGuideHovered.value) {
      closeQualityGuide()
    } else if (isIncongruenceModalOpen.value) {
      isIncongruenceModalOpen.value = false
    }
  }
}

onMounted(async () => {
  loadPersistedSectionsOrderV2()
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', handleIncongruenceEscape)
    document.addEventListener('click', handleQualityDocumentClick)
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
    document.removeEventListener('click', handleQualityDocumentClick)
  }
})

watch(
  () => [route.params.productId, route.params.sprintId],
  async () => {
    fridayReconciliationBanner.value = null
    csvUpdateError.value = ''
    isBuilderSectionOpen.value = false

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

      <div class="space-y-5 w-full">
        <!-- Barra superior de Breadcrumbs unificada -->
        <AppBreadcrumbBar :items="breadcrumbItems" />

        <!-- CONTENEDOR MODULAR PRINCIPAL (Mismo ancho y padding para blindar margen de mascota) -->
        <div
          class="flex flex-col w-full"
          @mouseup="armedMainSectionHandle = null"
        >
          <!-- ================================================================ -->
          <!-- BLOQUE SUPERIOR: CABECERA EJECUTIVA + TABLERO DE KPIs (01 – 09)  -->
          <!-- ================================================================ -->
          <div class="flex flex-col gap-[20px] w-full">
            <!-- BLOQUE 1: DASHBOARD EJECUTIVO DE RENDIMIENTO Y SALUD DE SPRINT -->
            <section
              :style="{ order: getMainSectionOrder('header') }"
              :draggable="armedMainSectionHandle === 'header'"
              class="space-y-4 transition-all duration-200"
              :class="[
                draggingMainSection === 'header' ? 'opacity-60' : '',
                dragOverMainSection === 'header' ? 'ring-2 ring-cyan-400/45 rounded-[12px]' : ''
              ]"
              @dragstart="onMainSectionDragStart('header', $event)"
              @dragover.prevent="onMainSectionDragOver('header')"
              @drop.prevent="onMainSectionDrop('header')"
              @dragend="onMainSectionDragEnd"
            >
              <header class="bg-[#111827] border border-[#1e293b] rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
                <div class="space-y-2.5">
                  <div class="flex flex-wrap items-center gap-2.5">
                    <span
                      class="inline-flex items-center justify-center px-1 text-lg leading-none select-none cursor-grab active:cursor-grabbing text-[#4a5568] hover:text-slate-200 transition-colors shrink-0"
                      title="Arrastra desde aquí para reordenar sección"
                      aria-hidden="true"
                      @mousedown.stop="armedMainSectionHandle = 'header'"
                      @mouseup.stop="armedMainSectionHandle = null"
                      @click.stop
                    >
                      ⠿
                    </span>
                    <div class="h-2.5 w-2.5 rounded-full bg-cyan-400" />
                    <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-white">
                      Dashboard Ejecutivo de Rendimiento y Salud de Sprint
                    </h1>
                  </div>

                  <div class="flex flex-wrap items-center gap-2.5 text-xs">
                    <span class="inline-flex items-center gap-1.5 text-slate-300 bg-[#182235]/90 px-3 py-1.5 rounded-xl border border-white/[0.05]">
                      <RefreshCw class="w-3.5 h-3.5 text-cyan-400" />
                      <span>Sincronizado vía ClickUp &amp; Web Worker</span>
                    </span>
                    <span class="inline-flex items-center gap-1.5 bg-[#182235]/90 text-emerald-300 border border-white/[0.05] px-3 py-1.5 rounded-xl font-semibold font-kpi">
                      <span class="w-2 h-2 rounded-full bg-emerald-400" />
                      <span>{{ currentSprintCycleBadge }}</span>
                    </span>
                    <CsvSchemaBadge
                      v-if="hasRealSprintCsv"
                      :sprint="currentSprint"
                      :audit="activeSprintIngestionAudit"
                      size="sm"
                    />
                    <span class="text-slate-400 border-l border-white/[0.08] pl-3">
                      {{ lastSyncLabel }}
                    </span>
                  </div>
                </div>

                <!-- Botón Oficial: "Actualizar CSV (Corte Semanal / Viernes)" -->
                <div class="flex items-center gap-3 self-start xl:self-center shrink-0">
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
                    class="bg-lime-400 hover:bg-lime-300 text-slate-950 font-bold rounded-xl px-5 py-2.5 shadow-lg transition-all duration-200 active:scale-95 cursor-pointer inline-flex items-center justify-center gap-2 text-xs disabled:opacity-60 disabled:cursor-wait"
                    @click="triggerCsvUpload"
                  >
                    <Loader2 v-if="isUpdatingFridayCsv" class="h-4 w-4 animate-spin" />
                    <FileSpreadsheet v-else class="h-4 w-4 text-slate-950" />
                    <span v-if="isUpdatingFridayCsv">Conciliando corte semanal...</span>
                    <span v-else>Actualizar CSV (Corte Semanal / Viernes)</span>
                  </button>
                </div>
              </header>

              <!-- Banner de Resumen Rápido de Conciliación Viernes a Viernes -->
              <div
                v-if="fridayReconciliationBanner"
                class="relative bg-[#111827] border border-[#1e293b] border-l-4 border-l-lime-400 rounded-[12px] p-5 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div class="flex items-start gap-3 min-w-0">
                  <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.06] bg-[#182235] text-lime-300">
                    <CheckCircle2 class="h-5 w-5" />
                  </div>
                  <div class="space-y-1.5 min-w-0">
                    <p class="text-sm font-bold text-lime-300 leading-snug">
                      {{ fridayReconciliationBanner.headline }}
                    </p>
                    <div class="flex items-center gap-2 flex-wrap text-xs font-kpi text-slate-300">
                      <span class="rounded-lg border border-white/[0.05] bg-[#182235]/90 px-2.5 py-1">
                        Archivo: {{ fridayReconciliationBanner.fileName }}
                      </span>
                      <span class="rounded-lg border border-white/[0.05] bg-[#182235]/90 px-2.5 py-1 text-cyan-300">
                        {{ fridayReconciliationBanner.updatedTasksCount }} conciliadas por Task ID
                      </span>
                      <span class="rounded-lg border border-white/[0.05] bg-[#182235]/90 px-2.5 py-1 text-emerald-300">
                        +{{ fridayReconciliationBanner.newTasksAddedCount }} tareas nuevas
                      </span>
                      <span
                        v-if="fridayReconciliationBanner.newColumnsCount > 0"
                        class="rounded-lg border border-white/[0.05] bg-[#182235]/90 px-2.5 py-1 text-amber-300"
                      >
                        +{{ fridayReconciliationBanner.newColumnsCount }} columnas nuevas ({{ fridayReconciliationBanner.newColumnsNames.join(', ') }})
                      </span>
                      <span class="rounded-lg border border-white/[0.05] bg-[#182235]/90 px-2.5 py-1 text-white">
                        Total Sprint: {{ fridayReconciliationBanner.totalMergedRows }} tareas
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  class="self-end sm:self-center inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/[0.06] bg-[#182235] text-slate-300 hover:bg-[#1f2b42] hover:text-white transition"
                  title="Cerrar resumen de actualización"
                  @click="fridayReconciliationBanner = null"
                >
                  <X class="h-4 w-4" />
                </button>
              </div>

              <!-- Banner de Error si falla la lectura del CSV -->
              <div
                v-if="csvUpdateError"
                class="bg-[#111827] border border-[#1e293b] border-l-4 border-l-rose-500 rounded-[12px] p-4 text-xs flex items-center justify-between text-rose-200 gap-3 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)]"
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
            </section>

            <!-- BLOQUE 2: TODOS LOS MÓDULOS DE INDICADORES Y GRÁFICAS (KPI 01-09) -->
            <section
              :style="{ order: getMainSectionOrder('kpis') }"
              :draggable="armedMainSectionHandle === 'kpis'"
              class="bg-[#111827]/40 border rounded-[12px] p-4 sm:p-5 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] space-y-4 transition-all duration-200"
              :class="[
                dragOverMainSection === 'kpis' ? 'border-cyan-400/65 ring-2 ring-cyan-400/30' : 'border-[#1e293b]',
                draggingMainSection === 'kpis' ? 'opacity-60' : ''
              ]"
              @dragstart="onMainSectionDragStart('kpis', $event)"
              @dragover.prevent="onMainSectionDragOver('kpis')"
              @drop.prevent="onMainSectionDrop('kpis')"
              @dragend="onMainSectionDragEnd"
            >
              <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                <div class="flex items-center gap-2.5 min-w-0">
                  <span
                    class="inline-flex items-center justify-center px-1 text-lg leading-none select-none cursor-grab active:cursor-grabbing text-[#4a5568] hover:text-slate-200 transition-colors shrink-0"
                    title="Arrastra desde aquí para reordenar todo el bloque de KPIs"
                    aria-hidden="true"
                    @mousedown.stop="armedMainSectionHandle = 'kpis'"
                    @mouseup.stop="armedMainSectionHandle = null"
                    @click.stop
                  >
                    ⠿
                  </span>
                  <LayoutGrid class="h-4 w-4 text-cyan-400 shrink-0" />
                  <span class="text-sm font-bold text-white tracking-tight">
                    Indicadores y Gráficas del Sprint (KPI 01 – KPI 08)
                  </span>
                </div>
                <div class="flex items-center gap-3 flex-wrap">
                  <button
                    v-if="hasCustomKpiOrder"
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#182235] hover:bg-[#1f2b42] hover:border-cyan-400/45 px-2.5 py-1 text-xs font-semibold text-cyan-300 transition shrink-0"
                    title="Devolver tarjetas KPI al orden canónico (01–04 y 05–08)"
                    @click.stop="bentoDashboardRef?.resetCanonicalKpiOrder()"
                  >
                    <span>↺ Restaurar orden (01–08)</span>
                  </button>
                  <span class="text-xs font-medium text-slate-400">
                    Arrastra desde ⠿ para mover este módulo o cada tarjeta KPI
                  </span>
                </div>
              </div>

              <SprintBentoKpiDashboard
                ref="bentoDashboardRef"
                :rows="activeSprintRows"
                :all-rows="allSprintCsvRows"
                :core-kpis="effectiveCoreKpis"
                :column-availability="effectiveColumnAvailability"
                :evaluated-custom-metrics="ENABLE_CUSTOM_METRICS_SECTION ? effectiveEvaluatedCustomMetrics : []"
                :has-real-data="hasRealSprintCsv"
                :is-demo-active="isDemoDataActive"
                :squad-label="currentProject.name"
                :product-id="productId"
                :sprint-name="formattedSprintDisplayTitle"
                :last-updated-at="currentSprint?.lastCsvUpdatedAt || ''"
                @open-builder-tab="openBuilderSection"
                @toggle-pin-recipe="handleTogglePinCustomRecipe"
                @remove-custom-recipe="handleRemoveCustomRecipe"
                @kpi-order-changed="hasCustomKpiOrder = $event"
              />
            </section>
          </div>

          <!-- ================================================================ -->
          <!-- GRUPO 1 — OPERACIÓN Y ENTREGABLES DEL SQUAD                      -->
          <!-- ================================================================ -->
          <div class="mt-9 w-full space-y-4">
            <div class="flex items-center gap-3 w-full">
              <span class="inline-flex items-center gap-2 rounded-lg border border-slate-800/90 bg-[#111827]/90 px-3 py-1 text-[11px] font-kpi font-bold tracking-[0.12em] uppercase text-cyan-300/90 shrink-0">
                <span class="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                <span>OPERACIÓN Y ENTREGABLES DEL SQUAD</span>
              </span>
              <div class="h-px flex-1 border-t border-slate-800/80" aria-hidden="true" />
            </div>

            <div class="flex flex-col gap-[20px] w-full">
              <!-- 1. DETALLE OPERATIVO INDIVIDUAL POR DESARROLLADOR -->
              <section
                :style="{ order: getMainSectionOrder('developers') }"
                :draggable="armedMainSectionHandle === 'developers'"
                class="bg-[#111827] border rounded-[12px] shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] transition-all duration-200"
                :class="[
                  dragOverMainSection === 'developers' ? 'border-cyan-400/65 ring-2 ring-cyan-400/30' : 'border-[#1e293b]',
                  draggingMainSection === 'developers' ? 'opacity-60' : ''
                ]"
                @dragstart="onMainSectionDragStart('developers', $event)"
                @dragover.prevent="onMainSectionDragOver('developers')"
                @drop.prevent="onMainSectionDrop('developers')"
                @dragend="onMainSectionDragEnd"
              >
                <div class="flex items-center gap-2 px-5 sm:px-6 hover:bg-white/[0.02] transition-colors">
                  <span
                    class="inline-flex items-center justify-center px-1 text-lg leading-none select-none cursor-grab active:cursor-grabbing text-[#4a5568] hover:text-slate-200 transition-colors shrink-0"
                    title="Arrastra desde aquí para reordenar sección"
                    aria-hidden="true"
                    @mousedown.stop="armedMainSectionHandle = 'developers'"
                    @mouseup.stop="armedMainSectionHandle = null"
                    @click.stop
                  >
                    ⠿
                  </span>

                  <button
                    type="button"
                    @click="toggleDevelopersDropdown"
                    class="flex-1 flex items-center justify-between py-6 cursor-pointer text-left select-none min-w-0"
                  >
                    <div class="flex items-center gap-3.5 min-w-0">
                      <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.06] bg-[#182235] text-amber-400">
                        <Users class="h-5 w-5" />
                      </span>
                      <div class="min-w-0">
                        <h3 class="text-base sm:text-lg font-bold text-white flex items-center gap-2 flex-wrap">
                          <span>Detalle Operativo Individual por Desarrollador</span>
                          <span class="text-xs font-medium text-slate-400">
                            ({{ isDevelopersDropdownOpen ? 'Clic para colapsar ▲' : 'Clic para desplegar ▼' }})
                          </span>
                        </h3>
                        <p class="text-xs text-slate-400 mt-0.5 leading-relaxed">
                          {{ developerAccordionSubtitle }}
                        </p>
                      </div>
                    </div>

                    <div class="flex items-center gap-3 shrink-0 ml-3">
                      <span class="hidden sm:inline-flex text-xs font-semibold px-3 py-1 rounded-xl border border-white/[0.05] bg-[#182235] text-amber-300">
                        Equipo Activo
                      </span>
                      <div
                        class="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.06] bg-[#182235] text-cyan-300 hover:bg-[#1f2b42] transition-all duration-300"
                        :class="{ 'rotate-180 text-white': isDevelopersDropdownOpen }"
                      >
                        <ChevronDown class="h-4 w-4" />
                      </div>
                    </div>
                  </button>
                </div>

                <div v-if="isDevelopersDropdownOpen" class="border-t border-white/[0.08] p-6 space-y-6 bg-[#090D16]/60 rounded-b-[12px]">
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
              </section>

              <!-- 2. TABLA DETALLADA DE TAREAS Y ENTREGABLES (CLICKUP) -->
              <section
                :style="{ order: getMainSectionOrder('tasks') }"
                :draggable="armedMainSectionHandle === 'tasks'"
                class="bg-[#111827] border rounded-[12px] shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] transition-all duration-200 overflow-hidden"
                :class="[
                  dragOverMainSection === 'tasks' ? 'border-cyan-400/65 ring-2 ring-cyan-400/30' : 'border-[#1e293b]',
                  draggingMainSection === 'tasks' ? 'opacity-60' : ''
                ]"
                @dragstart="onMainSectionDragStart('tasks', $event)"
                @dragover.prevent="onMainSectionDragOver('tasks')"
                @drop.prevent="onMainSectionDrop('tasks')"
                @dragend="onMainSectionDragEnd"
              >
                <div class="flex items-center gap-2 px-5 sm:px-6 hover:bg-white/[0.02] transition-colors">
                  <span
                    class="inline-flex items-center justify-center px-1 text-lg leading-none select-none cursor-grab active:cursor-grabbing text-[#4a5568] hover:text-slate-200 transition-colors shrink-0"
                    title="Arrastra desde aquí para reordenar sección"
                    aria-hidden="true"
                    @mousedown.stop="armedMainSectionHandle = 'tasks'"
                    @mouseup.stop="armedMainSectionHandle = null"
                    @click.stop
                  >
                    ⠿
                  </span>

                  <button
                    type="button"
                    @click="toggleTasksDropdown"
                    class="flex-1 flex items-center justify-between py-6 cursor-pointer text-left select-none min-w-0"
                  >
                    <div class="flex items-center gap-3.5 min-w-0">
                      <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.06] bg-[#182235] text-lime-400">
                        <Table class="h-5 w-5" />
                      </span>
                      <div class="min-w-0">
                        <h3 class="text-base sm:text-lg font-bold text-white flex items-center gap-2 flex-wrap">
                          <span>Tabla Detallada de Tareas y Entregables (ClickUp)</span>
                          <span class="text-xs font-medium text-slate-400">
                            ({{ isTasksDropdownOpen ? 'Clic para colapsar ▲' : 'Clic para desplegar ▼' }})
                          </span>
                        </h3>
                        <p class="text-xs text-slate-400 mt-0.5 leading-relaxed">
                          Consulta todas las tareas del sprint con buscador en vivo y filtros rápidos por estado, responsable o prioridad.
                        </p>
                      </div>
                    </div>

                    <div class="flex items-center gap-3 shrink-0 ml-3">
                      <span class="hidden sm:inline-flex text-xs font-semibold font-kpi px-3 py-1 rounded-xl border border-white/[0.05] bg-[#182235] text-slate-200">
                        {{ activeSprintRows.length > 0 ? `${activeSprintRows.length} tareas` : 'Listado' }}
                      </span>
                      <div
                        class="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.06] bg-[#182235] text-cyan-300 hover:bg-[#1f2b42] transition-all duration-300"
                        :class="{ 'rotate-180 text-white': isTasksDropdownOpen }"
                      >
                        <ChevronDown class="h-4 w-4" />
                      </div>
                    </div>
                  </button>
                </div>

                <div v-if="isTasksDropdownOpen" class="border-t border-white/[0.08] p-6 space-y-4 bg-[#090D16]/60">
                  <SprintTraceabilityTableSection
                    :rows="activeSprintRows"
                    :has-real-data="hasRealSprintCsv"
                    :is-demo-active="isDemoDataActive"
                  />
                </div>
              </section>

              <!-- OCULTO TEMPORALMENTE POR FLAG (`ENABLE_CUSTOM_METRICS_SECTION = false`) SIN BORRAR CÓDIGO -->
              <section
                v-if="ENABLE_CUSTOM_METRICS_SECTION"
                ref="builderSectionRef"
                :style="{ order: getMainSectionOrder('builder') }"
                :draggable="armedMainSectionHandle === 'builder'"
                class="bg-[#111827] border rounded-[12px] shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] transition-all duration-200 overflow-hidden"
                :class="[
                  dragOverMainSection === 'builder' ? 'border-cyan-400/65 ring-2 ring-cyan-400/30' : 'border-[#1e293b]',
                  draggingMainSection === 'builder' ? 'opacity-60' : ''
                ]"
                @dragstart="onMainSectionDragStart('builder', $event)"
                @dragover.prevent="onMainSectionDragOver('builder')"
                @drop.prevent="onMainSectionDrop('builder')"
                @dragend="onMainSectionDragEnd"
              >
                <div class="flex items-center gap-2 px-5 sm:px-6 hover:bg-white/[0.02] transition-colors">
                  <span
                    class="inline-flex items-center justify-center px-1 text-lg leading-none select-none cursor-grab active:cursor-grabbing text-[#4a5568] hover:text-slate-200 transition-colors shrink-0"
                    title="Arrastra desde aquí para reordenar sección"
                    aria-hidden="true"
                    @mousedown.stop="armedMainSectionHandle = 'builder'"
                    @mouseup.stop="armedMainSectionHandle = null"
                    @click.stop
                  >
                    ⠿
                  </span>

                  <button
                    type="button"
                    @click="isBuilderSectionOpen = !isBuilderSectionOpen"
                    class="flex-1 flex items-center justify-between py-6 cursor-pointer text-left select-none min-w-0"
                  >
                    <div class="flex items-center gap-3.5 min-w-0">
                      <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.06] bg-[#182235] text-cyan-400">
                        <GitMerge class="h-5 w-5" />
                      </span>
                      <div class="min-w-0">
                        <h3 class="text-base sm:text-lg font-bold text-white flex items-center gap-2 flex-wrap">
                          <span>Creación de Nuevas Métricas (Cruces Dinámicos ClickUp)</span>
                          <span class="text-xs font-medium text-slate-400">
                            ({{ isBuilderSectionOpen ? 'Clic para colapsar ▲' : 'Clic para desplegar ▼' }})
                          </span>
                        </h3>
                        <p class="text-xs text-slate-400 mt-0.5 leading-relaxed">
                          Crea indicadores propios combinando campos de ClickUp por responsable, estado, tipo o prioridad.
                        </p>
                      </div>
                    </div>

                    <div class="flex items-center gap-3 shrink-0 ml-3">
                      <span class="hidden sm:inline-flex text-xs font-semibold font-kpi px-3 py-1 rounded-xl border border-white/[0.05] bg-[#182235] text-cyan-300">
                        {{
                          effectiveEvaluatedCustomMetrics.length > 0
                            ? `${effectiveEvaluatedCustomMetrics.length} activa(s)`
                            : 'Cruces & Asistente'
                        }}
                      </span>
                      <div
                        class="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.06] bg-[#182235] text-cyan-300 hover:bg-[#1f2b42] transition-all duration-300"
                        :class="{ 'rotate-180 text-white': isBuilderSectionOpen }"
                      >
                        <ChevronDown class="h-4 w-4" />
                      </div>
                    </div>
                  </button>
                </div>

                <div v-if="isBuilderSectionOpen" class="border-t border-white/[0.08] p-6 space-y-5 bg-[#090D16]/60">
                  <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-4 bg-[#111827] border border-[#1e293b] rounded-[12px] p-5">
                    <div class="space-y-1.5 min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.06] bg-[#182235] px-2.5 py-1 text-xs font-semibold font-kpi text-cyan-300">
                          <Layers class="h-3.5 w-3.5" />
                          <span>Constructor de Métricas</span>
                        </span>
                        <span class="rounded-lg border border-white/[0.06] bg-[#182235] px-2.5 py-1 text-xs font-kpi text-slate-300">
                          {{ activeSprintRows.length }} entregables · {{ effectiveExportFormat }}
                        </span>
                        <span
                          v-if="schemaStore.newlyDetectedColumns?.length"
                          class="inline-flex items-center gap-1 rounded-lg border border-white/[0.06] bg-[#182235] px-2.5 py-1 text-xs font-kpi font-semibold text-lime-300"
                        >
                          <Sparkles class="h-3.5 w-3.5" />
                          <span>+{{ schemaStore.newlyDetectedColumns.length }} campo(s) nuevo(s) en CSV</span>
                        </span>
                      </div>
                      <p class="text-xs text-slate-400 leading-relaxed max-w-3xl">
                        Sigue los 3 pasos guiados o consulta al Asistente para pintar nuevas métricas en el tablero en 1 clic.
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
                    </div>
                  </div>

                  <DynamicCrossMetricBuilder
                    ref="crossMetricBuilderRef"
                    :sprint-id="sprintId"
                    :sprint-name="formattedSprintDisplayTitle"
                    :squad-id="productId"
                    :squad-label="currentProject.name"
                    :is-web-squad="isAppWebTimeLogged"
                    :has-real-data="hasRealSprintCsv"
                    @open-advisor="metricsStore.isAdvisorModalOpen = true"
                    @switch-to-bento="isBuilderSectionOpen = false"
                  />
                </div>
              </section>
            </div>
          </div>

          <!-- ================================================================ -->
          <!-- GRUPO 2 — AUDITORÍA Y CALIDAD DE DATOS                           -->
          <!-- ================================================================ -->
          <div class="mt-9 w-full space-y-4">
            <div class="flex items-center gap-3 w-full">
              <span class="inline-flex items-center gap-2 rounded-lg border border-slate-800/90 bg-[#111827]/90 px-3 py-1 text-[11px] font-kpi font-bold tracking-[0.12em] uppercase text-amber-300/90 shrink-0">
                <span class="h-1.5 w-1.5 rounded-full bg-amber-400" />
                <span>AUDITORÍA Y CALIDAD DE DATOS</span>
              </span>
              <div class="h-px flex-1 border-t border-slate-800/80" aria-hidden="true" />
            </div>

            <div class="flex flex-col gap-[20px] w-full">
              <!-- 1. CONTROL Y CALIDAD DE DATOS DEL TABLERO -->
              <section
                v-if="hasRealSprintCsv || isDemoDataActive"
                :style="{ order: getMainSectionOrder('quality') }"
                :draggable="armedMainSectionHandle === 'quality'"
                class="bg-[#111827] border rounded-[12px] p-6 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.65)] transition-all duration-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                :class="[
                  incongruentItems.length > 0 ? 'border-l-4 border-l-amber-400' : 'border-l-4 border-l-emerald-400',
                  dragOverMainSection === 'quality' ? 'border-cyan-400/65 ring-2 ring-cyan-400/30' : 'border-[#1e293b]',
                  draggingMainSection === 'quality' ? 'opacity-60' : ''
                ]"
                @dragstart="onMainSectionDragStart('quality', $event)"
                @dragover.prevent="onMainSectionDragOver('quality')"
                @drop.prevent="onMainSectionDrop('quality')"
                @dragend="onMainSectionDragEnd"
              >
                <div class="flex items-start gap-3.5 min-w-0">
                  <span
                    class="inline-flex items-center justify-center px-1 pt-2 text-lg leading-none select-none cursor-grab active:cursor-grabbing text-[#4a5568] hover:text-slate-200 transition-colors shrink-0"
                    title="Arrastra desde aquí para reordenar sección"
                    aria-hidden="true"
                    @mousedown.stop="armedMainSectionHandle = 'quality'"
                    @mouseup.stop="armedMainSectionHandle = null"
                    @click.stop
                  >
                    ⠿
                  </span>

                  <span
                    class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.06] bg-[#182235]"
                    :class="incongruentItems.length > 0 ? 'text-amber-300' : 'text-emerald-400'"
                  >
                    <AlertTriangle v-if="incongruentItems.length > 0" class="h-5 w-5" />
                    <CheckCircle2 v-else class="h-5 w-5" />
                  </span>

                  <div class="min-w-0 space-y-1.5">
                    <div class="flex items-center gap-2.5 flex-wrap">
                      <div
                        ref="qualityGuideRef"
                        class="relative inline-flex items-center gap-1.5"
                        @mouseenter="isQualityGuideHovered = true"
                        @mouseleave="isQualityGuideHovered = false"
                      >
                        <button
                          type="button"
                          class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none group/qguide"
                          :aria-expanded="isQualityGuideOpen ? 'true' : 'false'"
                          title="Pasa el mouse para ver la guía o haz clic en ⓘ para fijarla"
                          @click.stop="toggleQualityGuidePin"
                        >
                          <h3
                            class="text-base font-bold transition-colors"
                            :class="isQualityGuideOpen ? 'text-cyan-300' : 'text-white group-hover/qguide:text-cyan-300'"
                          >
                            Control y Calidad de Datos del Tablero
                          </h3>
                          <span
                            class="inline-flex items-center justify-center w-4 h-4 rounded-full border text-[10px] font-mono font-bold transition-all shrink-0"
                            :class="
                              isQualityGuidePinned
                                ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                                : isQualityGuideOpen
                                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                                  : 'bg-[#111827] text-slate-400 border-white/15 group-hover/qguide:text-cyan-300 group-hover/qguide:border-cyan-400/50'
                            "
                          >
                            ⓘ
                          </span>
                        </button>

                        <!-- Tooltip Ejecutivo Fijable para Control y Calidad de Datos del Tablero -->
                        <div
                          v-show="isQualityGuideOpen"
                          role="dialog"
                          aria-label="Guía Ejecutiva de Control y Calidad de Datos del Tablero"
                          class="absolute left-0 top-full mt-2 w-80 sm:w-96 rounded-xl bg-[#0B0F19]/98 border p-3.5 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[70] backdrop-blur-md transition-all duration-150 pointer-events-auto"
                          :class="isQualityGuidePinned ? 'border-cyan-400/75 ring-1 ring-cyan-400/30' : 'border-cyan-400/40'"
                          @click.stop
                        >
                          <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                            <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                              <span class="text-[11px] font-bold font-kpi text-cyan-300 uppercase tracking-wider">
                                Auditoría de Higiene · Guía Ejecutiva
                              </span>
                              <span
                                class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold border whitespace-nowrap"
                                :class="
                                  isQualityGuidePinned
                                    ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                                    : 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                                "
                              >
                                {{ isQualityGuidePinned ? '📌 Fijo en pantalla' : '💡 Clic en ⓘ para fijar' }}
                              </span>
                            </div>
                            <button
                              v-if="isQualityGuidePinned"
                              type="button"
                              class="cursor-pointer inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition shrink-0"
                              title="Cerrar guía fija"
                              @click.stop="closeQualityGuide"
                            >
                              <X class="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div class="mt-2.5 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5">
                            <p class="text-xs text-slate-200 leading-relaxed font-semibold">
                              Protege la precisión del tablero aislando de los KPIs cualquier registro fuera del alcance oficial del Sprint.
                            </p>
                            <ul class="text-[11px] text-slate-300 leading-snug space-y-1">
                              <li>• <strong class="text-rose-300">Infiltradas de otro Squad / Épica:</strong> Subtareas o tareas nacidas en otro Squad (Multi-Sprint cruzado o carpeta/épica externa).</li>
                              <li>• <strong class="text-amber-300">Otro Sprint / Sin Sprint / Archivadas:</strong> Tareas de otro ciclo, sin columna Sprints o archivadas en ClickUp.</li>
                            </ul>
                          </div>
                        </div>
                      </div>
                      <span
                        class="rounded-lg px-2.5 py-0.5 text-xs font-kpi font-bold border border-white/[0.06] bg-[#182235]"
                        :class="incongruentItems.length > 0 ? 'text-amber-300' : 'text-emerald-300'"
                      >
                        {{
                          incongruentItems.length > 0
                            ? `${incongruentItems.length} detectada(s)`
                            : '0 datos faltantes'
                        }}
                      </span>
                    </div>

                    <p class="text-xs text-slate-400 leading-relaxed">
                      Resumen del estado de las tareas registradas y detección de datos faltantes.
                    </p>

                    <div v-if="incongruentItems.length > 0" class="flex items-center gap-2 flex-wrap pt-1">
                      <button
                        v-for="rc in incongruenceReasonCards.filter((c) => c.count > 0)"
                        :key="rc.key"
                        type="button"
                        class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-white/[0.05] bg-[#182235]/90 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1f2b42] transition"
                        @click="openIncongruenceModal(rc.key)"
                      >
                        <span>{{ rc.label }}:</span>
                        <strong class="font-kpi text-white">{{ rc.count }}</strong>
                      </button>
                    </div>
                  </div>
                </div>

                <div class="flex items-center justify-end shrink-0">
                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold transition-all duration-200"
                    :class="
                      incongruentItems.length > 0
                        ? 'border-transparent bg-cyan-400 text-slate-950 hover:bg-cyan-300'
                        : 'border-white/[0.08] bg-[#182235] text-slate-200 hover:bg-[#1f2b42]'
                    "
                    @click="openIncongruenceModal('ALL')"
                  >
                    <AlertTriangle v-if="incongruentItems.length > 0" class="h-4 w-4 shrink-0" />
                    <CheckCircle2 v-else class="h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      {{
                        incongruentItems.length > 0
                          ? `Ver Detalle y Corregir (${incongruentItems.length})`
                          : 'Ver Revisión de Datos'
                      }}
                    </span>
                  </button>
                </div>
              </section>

              <!-- 2. AUDITORÍA DE CAMPOS E INCONSISTENCIAS DEL CSV -->
              <section
                :style="{ order: getMainSectionOrder('csvAudit') }"
                :draggable="armedMainSectionHandle === 'csvAudit'"
                class="transition-all duration-200 rounded-[12px]"
                :class="[
                  draggingMainSection === 'csvAudit' ? 'opacity-60' : '',
                  dragOverMainSection === 'csvAudit' ? 'ring-2 ring-cyan-400/50' : ''
                ]"
                @dragstart="onMainSectionDragStart('csvAudit', $event)"
                @dragover.prevent="onMainSectionDragOver('csvAudit')"
                @drop.prevent="onMainSectionDrop('csvAudit')"
                @dragend="onMainSectionDragEnd"
              >
                <SprintIngestionAuditSection
                  v-model:isOpen="isIngestionAuditOpen"
                  :audit="activeSprintIngestionAudit"
                  :rows="allSprintCsvRows"
                  :has-real-data="hasRealSprintCsv"
                  :is-demo-active="isDemoDataActive"
                  :last-updated-at="currentSprint?.lastCsvUpdatedAt || ''"
                  :sprint-name="formattedSprintDisplayTitle"
                >
                  <template #drag-handle>
                    <span
                      class="inline-flex items-center justify-center px-1 text-lg leading-none select-none cursor-grab active:cursor-grabbing text-[#4a5568] hover:text-slate-200 transition-colors shrink-0"
                      title="Arrastra desde aquí para reordenar sección"
                      aria-hidden="true"
                      @mousedown.stop="armedMainSectionHandle = 'csvAudit'"
                      @mouseup.stop="armedMainSectionHandle = null"
                      @click.stop
                    >
                      ⠿
                    </span>
                  </template>
                </SprintIngestionAuditSection>
              </section>
            </div>
          </div>
        </div>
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
                      <div
                        class="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold truncate max-w-full"
                        :class="
                          item.isForeignSquadTask
                            ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                            : 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                        "
                        :title="item.foreignOriginReason || item.reasonLabel"
                      >
                        ⚠️ <span class="truncate">{{ item.reasonLabel }}</span>
                      </div>
                      <div
                        class="mt-0.5 text-[10px] text-slate-300 truncate"
                        :title="`${item.sprintCell} · ${item.nestingSummary || item.clickupPath}`"
                      >
                        📍 {{ item.sprintCell }} · {{ item.nestingSummary || item.clickupPath }}
                      </div>
                      <div
                        v-if="item.foreignOriginReason"
                        class="mt-0.5 text-[9.5px] text-rose-300/90 leading-snug line-clamp-2 font-sans"
                        :title="item.foreignOriginReason"
                      >
                        {{ item.foreignOriginReason }}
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
