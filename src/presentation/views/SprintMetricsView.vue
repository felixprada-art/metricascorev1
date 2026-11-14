<script setup>
/**
 * ============================================================================
 * Vista: SprintMetricsView.vue (Nivel 3 de Navegación)
 * Capa: Presentation / Views
 * Descripción:
 *   Dashboard Ejecutivo de Rendimiento y Salud de Sprint de Alta Fidelidad Visual.
 *   Capacidades Principales:
 *   1. Hidratación Automática de Datos Reales CSV:
 *      - Al ingresar desde `'Ir al Sprint'` tras subir un CSV en `SprintModal.vue`,
 *        activa en `0ms` el dataset pre-hidratado desde `useSchemaCatalogStore` y
 *        `useDynamicMetricsStore` (u obtiene y descomprime el payload LZW Base64
 *        persistido en Cloud Firestore si se abre en otra sesión).
 *      - Suprime automáticamente el aviso de Data Demo cuando el Sprint cuenta con
 *        tareas reales procesadas por el Web Worker.
 *   2. Conciliación Incremental `"🔄 Actualizar CSV (Corte Semanal / Viernes)"`:
 *      - Ejecuta `useSchemaCatalogStore.updateActiveSprintCsvMidSprint(sprintId, csvText)`,
 *        conciliando las tareas existentes por `'Task ID'` (#13), auditando cambios
 *        de estado (`statusChangedCount`), incorporando tareas/columnas nuevas y
 *        mostrando en vivo el resumen ejecutivo:
 *        "Corte actualizado: X tareas cambiaron de estado y Y tareas/columnas nuevas fueron incorporadas".
 *   3. Reordenamiento Drag & Drop de los 8 KPIs con persistencia local.
 * ============================================================================
 */

import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import {
  Layers,
  Menu,
  Upload,
  HardHat,
  TrafficCone,
  RotateCcw,
  Trash2,
  GripVertical,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  ChevronDown,
  BarChart3,
  Table,
  Users,
  ExternalLink,
  ArrowUpRight
} from 'lucide-vue-next'
import {
  resolveClickUpStatusDescriptor,
  isBugTask,
  isUserStoryTask,
  FLOW_STAGE_KEYS
} from '../../domain/schema/clickupStatusVocabulary.js'
import {
  extractTaskPlatform,
  resetGlobalIngestionState
} from '../../infrastructure/csv/CsvIngestionAdapter.js'

function getStageKey(statusOrRow) {
  return resolveClickUpStatusDescriptor(statusOrRow).key
}
import { usePortfolioStore } from '../stores/portfolioStore.js'
import { useAreasStore } from '../stores/areasStore.js'
import { useSprintsStore } from '../stores/sprintsStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import { splitAssignees } from '../../domain/entities/User.js'
import Sidebar from '../components/Sidebar.vue'
import NeonTransitionSpinner from '../components/NeonTransitionSpinner.vue'
import SprintChartsDropdownSection from '../components/sprints/SprintChartsDropdownSection.vue'
import SprintDeveloperCardsSection from '../components/sprints/SprintDeveloperCardsSection.vue'
import SprintTraceabilityTableSection from '../components/sprints/SprintTraceabilityTableSection.vue'
import SprintIngestionAuditSection from '../components/sprints/SprintIngestionAuditSection.vue'
import SprintParityLabModal from '@/components/SprintParityLabModal.vue'
import epicLogo from '@/assets/epic-logo.png'

const route = useRoute()
const router = useRouter()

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
/** Resumen reactivo mostrado tras ejecutar el corte semanal viernes a viernes */
const fridayReconciliationBanner = ref(null)
/** Estado del Modal Temporal QA Comparador de Paridad A/B entre Sprints */
const isParityLabModalOpen = ref(false)

// Estados reactivos para los tres contenedores colapsables (Dropdowns / Acordeones)
// 1. Dropdown 1: Detalles en Gráficos (Complejidad, Carga por Dev, Flujo y Matriz) - Plegado por defecto
const isChartsDropdownOpen = ref(false)
// 2. Dropdown 2: Carga de Trabajo y Rendimiento por Desarrollador - Plegado por defecto al ingresar
const isDevelopersDropdownOpen = ref(false)
// 3. Dropdown 3: Detalle de Lista de Historias de ClickUp Asociadas - Plegado por defecto
const isTasksDropdownOpen = ref(false)
// 4. Dropdown 4: Auditoría de Ingesta y Log de Inconsistencias de Data - Plegado por defecto
const isIngestionAuditOpen = ref(false)

function toggleDevelopersDropdown() {
  isDevelopersDropdownOpen.value = !isDevelopersDropdownOpen.value
}

function toggleTasksDropdown() {
  isTasksDropdownOpen.value = !isTasksDropdownOpen.value
}

// Control reactivo de visualización cuando el Sprint aún NO tiene CSV real cargado
const isDemoDataActive = ref(false)

function handleRestoreDemoMetrics() {
  isDemoDataActive.value = true
  kpiCardsOrder.value = [...DEFAULT_KPI_ORDER]
  try {
    localStorage.removeItem(LOCAL_STORAGE_KPI_ORDER_KEY)
  } catch {}
}

function handleClearDemoMetrics() {
  isDemoDataActive.value = false
}

function makeMockTask(id, name, status, complexity = '', assignee = 'Sin asignar', versionLabel = null, platform = null) {
  return {
    'Task ID': id,
    task_id: id,
    'Task Name': name,
    task_name: name,
    Status: status,
    status,
    'Complejidad (drop down)': complexity,
    Complejidad: complexity,
    complexity,
    Assignee: assignee,
    assignee,
    versionLabel,
    appVersions: versionLabel ? [versionLabel] : [],
    platform,
    clickupUrl: `https://app.clickup.com/t/90131576816/${id}`
  }
}

function getTaskPlatform(task) {
  if (!task) return null
  if (task.platform) return task.platform
  return extractTaskPlatform(task)
}

const DEMO_TASKS_POOL = [
  makeMockTask('86akem7eb', 'Implementar Kong Gateway Auth Endpoint', 'en revision', 'Alta', 'Santiago Recuero', 'v1.7.11 (347)', 'Android'),
  makeMockTask('86akem7ny', 'Dockerización del Servicio de Pagos', 'pr aprobado', 'Media', 'Mariannys Calzadilla', 'v1.7.11 (347)', 'iOS'),
  makeMockTask('86akem81h', 'Configurar Pipeline CI/CD para Microservicios', 'listo para qa', 'Baja', 'Rafael Rivero', 'v1.7.11 (348)', 'Android & iOS'),
  makeMockTask('86akem871', 'Optimización de Consultas SQL en Historial', 'en qa', 'Media', 'Juan Mendoza', 'v1.7.11 (348)', 'Android'),
  makeMockTask('86akem8hk', 'Integración Webhooks Blockchain Transfer', 'aprobado', 'Alta', 'Darwin Castillo', 'v1.7.11 (347)', 'iOS'),
  makeMockTask('86akem8kw', 'Validación Biométrica en Registro', 'por hacer', 'Baja', 'Anais Ortega', 'v1.7.10 (345)', 'Android'),
  makeMockTask('86akehfpq', 'Corrección de Timeout en Callback de Liquidación', 'rechazado', 'Media', 'Rafael Rivero', 'SAE (Backoffice)', 'SAE'),
  makeMockTask('86akehfrf', 'Ajuste de Headers CORS en API Gateway', 'en progreso', 'Baja', 'Mariannys Calzadilla', 'SAE (Backoffice)', 'SAE'),
]

// ============================================================================
// DRAG & DROP NATIVO PARA REORDENAR KPIS CON AUTO-SCROLL (SUBIR/BAJAR PÁGINA)
// ============================================================================
const DEFAULT_KPI_ORDER = [
  'kpi-01',
  'kpi-02',
  'kpi-03',
  'kpi-04',
  'kpi-05',
  'kpi-06',
  'kpi-07',
  'kpi-08',
  'kpi-09'
]

const LOCAL_STORAGE_KPI_ORDER_KEY = 'epic_sprint_kpi_order_v1'

function readLocalKpiOrder() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KPI_ORDER_KEY)
    if (!raw) return [...DEFAULT_KPI_ORDER]
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      const validIds = parsed.filter((id) => DEFAULT_KPI_ORDER.includes(id))
      const missingIds = DEFAULT_KPI_ORDER.filter((id) => !validIds.includes(id))
      return [...validIds, ...missingIds]
    }
    return [...DEFAULT_KPI_ORDER]
  } catch {
    return [...DEFAULT_KPI_ORDER]
  }
}

const kpiCardsOrder = ref(readLocalKpiOrder())
const draggedKpiId = ref(null)
const dragOverKpiId = ref(null)

// Estados de colapso por bloque (cada 3 KPIs) - Siempre colapsados por defecto
const isKpiGroup1Open = ref(false) // KPIs 01 - 03
const isKpiGroup2Open = ref(false) // KPIs 04 - 06
const isKpiGroup3Open = ref(false) // KPIs 07 - 09

function isBlockOpen(idx) {
  if (idx === 1) return isKpiGroup1Open.value
  if (idx === 2) return isKpiGroup2Open.value
  if (idx === 3) return isKpiGroup3Open.value
  return true
}

function toggleBlock(idx) {
  if (idx === 1) isKpiGroup1Open.value = !isKpiGroup1Open.value
  else if (idx === 2) isKpiGroup2Open.value = !isKpiGroup2Open.value
  else if (idx === 3) isKpiGroup3Open.value = !isKpiGroup3Open.value
}

function getBlockKpis(idx) {
  if (idx === 1) return kpiCardsOrder.value.slice(0, 3)
  if (idx === 2) return kpiCardsOrder.value.slice(3, 6)
  if (idx === 3) return kpiCardsOrder.value.slice(6, 9)
  return []
}

function getBlockTitle(idx) {
  if (idx === 1) return 'Bloque 1 • Velocidad, Calidad y Avance de Historias'
  if (idx === 2) return 'Bloque 2 • Flujo Técnico, Plataformas y Rechazos QA'
  if (idx === 3) return 'Bloque 3 • Carga de Validación, Tiempos de Espera e Higiene de Datos'
  return ''
}

function getBlockSubtitle(idx) {
  if (idx === 1) return 'KPI 01 Lead Time de Construcción · KPI 02 Calidad y Bugs · KPI 03 Entrega de Historias'
  if (idx === 2) return 'KPI 04 Revisión de Código · KPI 05 Plataformas y Tags · KPI 06 Rechazos QA'
  if (idx === 3) return 'KPI 07 Carga Revisión y QA · KPI 08 Espera antes de Iniciar · KPI 09 Incongruencias ClickUp'
  return ''
}

function getBlockBadge(idx) {
  if (idx === 1) return 'KPIs 01 - 03'
  if (idx === 2) return 'KPIs 04 - 06'
  if (idx === 3) return 'KPIs 07 - 09'
  return ''
}

// Estados de colapso individual por cada tarjeta de KPI
const collapsedKpiCards = ref({})

function isKpiCardCollapsed(kpiId) {
  return !!collapsedKpiCards.value[kpiId]
}

function toggleKpiCard(kpiId) {
  collapsedKpiCards.value = {
    ...collapsedKpiCards.value,
    [kpiId]: !collapsedKpiCards.value[kpiId]
  }
}

// Estado de colapso de la caja dedicada de Incongruencias del Sprint - Plegada por defecto al entrar
const isIncongruencesBoxOpen = ref(false)

function toggleIncongruencesBox() {
  isIncongruencesBoxOpen.value = !isIncongruencesBoxOpen.value
}

function handleAutoScroll(event) {
  if (!draggedKpiId.value) return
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

function onKpiDragStart(event, kpiId) {
  draggedKpiId.value = kpiId
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(kpiId))
  }
  window.addEventListener('dragover', handleAutoScroll)
}

function onKpiDragOver(kpiId) {
  if (!draggedKpiId.value || draggedKpiId.value === kpiId) return
  dragOverKpiId.value = kpiId
}

function onKpiDragLeave(kpiId) {
  if (dragOverKpiId.value === kpiId) {
    dragOverKpiId.value = null
  }
}

function cleanupKpiDrag() {
  draggedKpiId.value = null
  dragOverKpiId.value = null
  window.removeEventListener('dragover', handleAutoScroll)
}

function onKpiDrop(targetKpiId) {
  const sourceId = draggedKpiId.value
  cleanupKpiDrag()

  if (!sourceId || sourceId === targetKpiId) return

  const list = [...kpiCardsOrder.value]
  const sourceIndex = list.indexOf(sourceId)
  const targetIndex = list.indexOf(targetKpiId)

  if (sourceIndex === -1 || targetIndex === -1) return

  const [movedItem] = list.splice(sourceIndex, 1)
  list.splice(targetIndex, 0, movedItem)

  kpiCardsOrder.value = list
  try {
    localStorage.setItem(LOCAL_STORAGE_KPI_ORDER_KEY, JSON.stringify(list))
  } catch (err) {
    console.warn('Error al guardar orden de KPIs:', err)
  }
}

function onKpiDragEnd() {
  cleanupKpiDrag()
}

onUnmounted(() => {
  window.removeEventListener('dragover', handleAutoScroll)
})

const isTransitioning = ref(false)

const productId = computed(() => String(route.params.productId ?? '').trim())
const sprintId = computed(() => String(route.params.sprintId ?? 'sprint-08').trim())

// Resuelve dinámicamente el proyecto desde el store del portafolio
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

// Entidad del Sprint actual registrada en `sprintsStore`
const currentSprint = computed(() => {
  return sprintsStore.getSprintById(productId.value, sprintId.value)
})

// Nombre dinámico del Sprint (priorizando el nombre real detectado en el CSV de ClickUp)
const currentSprintName = computed(() => {
  if (schemaStore.activeSprintId === sprintId.value && schemaStore.detectedSprintName) {
    return schemaStore.detectedSprintName
  }
  if (currentSprint.value?.detectedSprintName) {
    return currentSprint.value.detectedSprintName
  }
  const directMatch = sprintsStore.sprints?.find((s) => s.id === sprintId.value || s.name === sprintId.value)
  if (directMatch?.detectedSprintName) return directMatch.detectedSprintName
  if (currentSprint.value?.name) return currentSprint.value.name
  if (directMatch?.name) return directMatch.name
  return sprintId.value || 'Sprint'
})

// Etiqueta de ciclo y fechas para cabeceras y pie de trazabilidad
const currentSprintCycleBadge = computed(() => {
  if (currentSprint.value?.status === 'closed') return 'SPRINT CERRADO'
  if (currentSprint.value?.status === 'planned') return 'EN PLANIFICACIÓN'
  return 'CICLO ACTIVO'
})

// Verifica si el Sprint actual posee dataset CSV real hidratado en `useSchemaCatalogStore`
const hasRealSprintCsv = computed(() => {
  return (
    schemaStore.activeSprintId === sprintId.value &&
    schemaStore.hasRealCsvData
  )
})

// Auditoría ligera de ingesta del Sprint activo (hidrata desde store o genera al vuelo si viene de caché previa)
const activeSprintIngestionAudit = computed(() => {
  if (!hasRealSprintCsv.value) return null
  return schemaStore.ingestionAudit || null
})

// Filas sanitizadas del Sprint activo considerando inclusiones y exclusiones reactivas del equipo
const activeSprintRows = computed(() => {
  if (!hasRealSprintCsv.value) return []
  const allRows = schemaStore.prunedRows || []
  const sName = currentSprintName.value

  return allRows.filter((row) => {
    if (!row || typeof row !== 'object') return false
    const rawAssignees = row['Assignee'] || row.assignee || row['Personas asignadas']
    const assignees = splitAssignees(rawAssignees)

    // Caso de tarea sin asignar
    if (assignees.length === 1 && assignees[0] === 'Sin asignar') {
      return !usersStore.isDeveloperExcludedFromSprint('Sin asignar', sName, sprintId.value)
    }

    // Tarea con asignados: si al menos un asignado no está excluido, se mantiene activa en las métricas
    const hasActiveAssignee = assignees.some((dev) => !usersStore.isDeveloperExcludedFromSprint(dev, sName, sprintId.value))
    return hasActiveAssignee
  })
})

const currentSprintDateBadge = computed(() => {
  if (currentSprint.value?.startDate || currentSprint.value?.endDate) {
    return `${currentSprintName.value} (${currentSprint.value.startDate || '—'} - ${currentSprint.value.endDate || '—'})`
  }
  if (hasRealSprintCsv.value) {
    return `${currentSprintName.value} (${activeSprintRows.value.length} tareas ClickUp)`
  }
  return 'Sprint 8 (21/09/2026 - 30/09/2026)'
})

// Sincronización reactiva del Tablero General de KPIs con las filas activas filtradas (0 ms)
watch(
  () => activeSprintRows.value,
  async (newRows) => {
    if (hasRealSprintCsv.value && sprintId.value) {
      try {
        const res = await metricsStore.recalculateMetricsFromRows(newRows, {
          sprintId: sprintId.value,
          sprintName: currentSprintName.value
        })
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
  { deep: true }
)

const lastSyncLabel = computed(() => {
  const rawIso =
    currentSprint.value?.lastCsvUpdatedAt ||
    metricsStore.advancedMetricsResult?.computedAt
  if (hasRealSprintCsv.value && rawIso) {
    try {
      const dt = new Date(rawIso)
      if (!isNaN(dt.getTime())) {
        return `Corte CSV sincronizado: ${dt.toLocaleDateString('es-ES')} ${dt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`
      }
    } catch {}
  }
  return hasRealSprintCsv.value ? 'CSV de ClickUp hidratado' : 'Modo previsualización'
})

// ============================================================================
// HIDRATACIÓN REACTIVA DEL SPRINT (MEMORIA 0ms -> CACHÉ UTF-16 -> FIRESTORE LZW)
// ============================================================================

/**
 * Hidrata el Sprint actual desde caché en memoria / UTF-16 o descomprimiendo el
 * payload LZW Base64 almacenado en Cloud Firestore, dejando la vista lista al instante.
 */
async function hydrateActiveSprintIfNeeded() {
  const targetHydrateSprintId = sprintId.value
  if (!targetHydrateSprintId) return

  // 1. Intentar activar en 0ms desde LRUCache o localStorage UTF-16
  const activatedFromCache = schemaStore.activateSprintDataset(targetHydrateSprintId)
  if (activatedFromCache) {
    if (schemaStore.prunedRows && schemaStore.prunedRows.length > 0) {
      usersStore.syncDevelopersFromCsv(
        schemaStore.prunedRows,
        currentSprintName.value,
        productId.value
      ).catch((err) => console.warn('Error sincronizando usuarios en hidratación desde caché:', err))
    }
    const res = await metricsStore.recalculateMetricsFromRows(activeSprintRows.value, {
      sprintId: targetHydrateSprintId,
      sprintName: currentSprintName.value
    })
    if (res?.executiveSummary) {
      sprintsStore.syncSprintLiveExecutiveSummary(
        targetHydrateSprintId,
        res.executiveSummary,
        activeSprintRows.value.length
      )
    }
    return
  }

  // 2. Si no está en caché local pero el Sprint en Firestore/Local contiene payload LZW Base64, descomprimir e hidratar
  const sprintRecord = currentSprint.value || sprintsStore.getSprintById(productId.value, targetHydrateSprintId)
  if (sprintRecord?.compressedDatasetBase64) {
    try {
      await schemaStore.hydrateSprintFromFirestorePayload(
        targetHydrateSprintId,
        sprintRecord.compressedDatasetBase64,
        { sprintName: sprintRecord.name || currentSprintName.value }
      )
      if (schemaStore.prunedRows && schemaStore.prunedRows.length > 0) {
        usersStore.syncDevelopersFromCsv(
          schemaStore.prunedRows,
          currentSprintName.value,
          productId.value
        ).catch((err) => console.warn('Error sincronizando usuarios en hidratación desde Firestore:', err))
      }
      const res = await metricsStore.recalculateMetricsFromRows(activeSprintRows.value, {
        sprintId: targetHydrateSprintId,
        sprintName: currentSprintName.value
      })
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
    // Asegurar que no queden métricas de otro Sprint distinto visibles en pantalla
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

/**
 * Ejecuta la conciliación incremental "Viernes a Viernes" (`updateActiveSprintCsvMidSprint`)
 * sobre el Sprint activo, indexando las tareas previas por `'Task ID'` (#13), actualizando
 * sus nuevos estados, incorporando tareas/columnas nuevas y persistiendo el nuevo corte en Firestore.
 */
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

  // Capturar instantánea de filas y columnas previas ANTES de limpiar cachés en memoria
  const previousRowsSnapshot = hasRealSprintCsv.value ? [...(schemaStore.prunedRows || [])] : []
  const previousKnownCustomCols = new Set(
    hasRealSprintCsv.value ? schemaStore.newlyDetectedColumns || [] : []
  )

  // Aislamiento total: purgar estado global, diccionarios de usuarios y cachés antes de leer nuevo CSV
  resetGlobalIngestionState()
  schemaStore.resetAllIngestionCaches()
  metricsStore.resetAllDynamicMetricsCaches()

  try {
    const rawCsvText = await file.text()
    if (!rawCsvText || !rawCsvText.trim()) {
      throw new Error('El archivo CSV seleccionado está vacío.')
    }

    // Invalidar caché previa de métricas en localStorage para garantizar cálculo fresco
    metricsStore.invalidateSprintCaches(sprintId.value)

    // Ejecutar la conciliación semanal en el Web Worker por 'Task ID' (#13)
    const reconciled = await schemaStore.updateActiveSprintCsvMidSprint(
      sprintId.value,
      rawCsvText,
      {
        sprintName: currentSprintName.value,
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
    const incorporatedTotalCount = newTasksAddedCount + newlyAddedColumns.length

    const summaryHeadline = `Corte actualizado: ${statusChangedCount} tareas cambiaron de estado y ${incorporatedTotalCount} tareas/columnas nuevas fueron incorporadas`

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

    // Auto-crear y sincronizar usuarios desde el CSV del Sprint (Flujo Sprint -> Usuarios)
    if (reconciled?.rows && reconciled.rows.length > 0) {
      usersStore.syncDevelopersFromCsv(
        reconciled.rows,
        currentSprintName.value,
        productId.value
      ).catch((err) => console.warn('Error sincronizando usuarios en corte CSV:', err))
    }

    // Sincronizar el Sprint en sprintsStore y Cloud Firestore si existe el documento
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

// ============================================================================
// FORMATEADORES Y VIEW-MODELS REACTIVOS DE LOS 8 KPIS (REAL CSV > DEMO > CERO)
// ============================================================================

function fmtEs(val, decimals = 1) {
  const num = Number(val)
  if (!Number.isFinite(num)) return '0'
  if (Number.isInteger(num) || decimals === 0) return String(Math.round(num))
  return num.toFixed(decimals).replace('.', ',')
}

const liveKpis = computed(() => {
  return hasRealSprintCsv.value ? metricsStore.advancedMetricsResult?.kpis || null : null
})

// KPI 01: Tiempo Real de Construcción (Lead Time de Desarrollo)
const k01 = computed(() => {
  const rows = activeSprintRows.value || []
  const lowTasks = []
  const medTasks = []
  const highTasks = []
  const critTasks = []
  for (const r of rows) {
    const comp = String(r['Complejidad (drop down)'] || r.Complejidad || '').toLowerCase()
    if (comp.includes('baja')) lowTasks.push(r)
    else if (comp.includes('media')) medTasks.push(r)
    else if (comp.includes('alta')) highTasks.push(r)
    else if (comp.includes('critica') || comp.includes('crítica')) critTasks.push(r)
  }

  if (liveKpis.value?.adv01LeadTime) {
    const d = liveKpis.value.adv01LeadTime
    const isNoData = d.dataReliability === 'NO_DATA' || d.evaluatedTasksCount === 0
    const primaryDays = d.globalMedianDays ?? d.globalAverageDays
    const avg = Number(primaryDays || 0)
    const byComp = d.byComplexity || {}

    let sem = { label: '● ÁGIL', cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400' }
    if (isNoData) {
      sem = { label: '● SIN DATOS', cls: 'bg-slate-800 border-white/10 text-slate-400' }
    } else if (avg <= 4.0) {
      sem = { label: '● ÁGIL', cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400' }
    } else if (avg <= 6.5) {
      sem = { label: '● CONTROLADO', cls: 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300' }
    } else {
      sem = { label: '▲ ATENCIÓN', cls: 'bg-amber-400/15 border-amber-400/40 text-amber-300' }
    }

    const barPct = d.evaluatedTasksCount > 0 ? Math.min(100, Math.max(12, Math.round((avg / 6) * 100))) : 0
    return {
      badgeLabel: sem.label,
      badgeClass: sem.cls,
      headline: isNoData ? '0' : fmtEs(avg, 1),
      barActive: d.evaluatedTasksCount > 0,
      barWidth: `${barPct}%`,
      medianNote:
        d.evaluatedTasksCount > 0
          ? `● ${d.evaluatedTasksCount} tareas con fecha de entrega registrada`
          : '● Tareas en ejecución sin fecha fin aún',
      rightHeaderBadge: `${d.evaluatedTasksCount || 0} Tareas Medidas`,
      lowDays: `${fmtEs(byComp.Baja?.averageDays || 0, 1)}d`,
      lowShare: `${fmtEs(byComp.Baja?.percentageShare || 0, 0)}% tareas`,
      lowTasks,
      medDays: `${fmtEs(byComp.Media?.averageDays || 0, 1)}d`,
      medShare: `${fmtEs(byComp.Media?.percentageShare || 0, 0)}% tareas`,
      medTasks,
      highDays: `${fmtEs(byComp.Alta?.averageDays || 0, 1)}d`,
      highShare: `${fmtEs(byComp.Alta?.percentageShare || 0, 0)}% tareas`,
      highTasks,
      critDays: `${fmtEs(byComp.Crítica?.averageDays || byComp['Sin definir']?.averageDays || 0, 1)}d`,
      critShare: `${fmtEs(byComp.Crítica?.percentageShare || byComp['Sin definir']?.percentageShare || 0, 0)}% tareas`,
      critTasks,
      allTasks: rows
    }
  }

  return {
    badgeLabel: '● SIN DATOS',
    badgeClass: 'bg-slate-800 border-white/10 text-slate-400',
    headline: '0',
    barActive: false,
    barWidth: '0%',
    medianNote: '● Esperando ingesta',
    rightHeaderBadge: 'Sin datos',
    lowDays: '0d',
    lowShare: '0%',
    lowTasks: [],
    medDays: '0d',
    medShare: '0%',
    medTasks: [],
    highDays: '0d',
    highShare: '0%',
    highTasks: [],
    critDays: '0d',
    critShare: '0%',
    critTasks: [],
    allTasks: []
  }
})

// KPI 02: Volumen y Corrección de Bugs (con Desglose por Versión de App)
const k02 = computed(() => {
  if (liveKpis.value?.adv02Bugs) {
    const d = liveKpis.value.adv02Bugs
    const total = Number(d.totalBugs || 0)
    const resPct = Number(d.resolutionRatePercent || 0)
    const openPct = Number(d.openRatePercent || 0)
    const sem =
      total === 0 || (d.openBugsCount === 0 && d.globalAverageResolutionDays <= 1.5)
        ? { label: '● CONTROLADO', cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400' }
        : d.criticalBugsCount > 0
          ? { label: '▲ CRÍTICO', cls: 'bg-rose-500/15 border-rose-500/40 text-rose-400' }
          : { label: '▲ ATENCIÓN', cls: 'bg-amber-400/15 border-amber-400/40 text-amber-300' }

    const pipe = d.bugsPipeline || {}
    const taskBuckets = pipe.tasks || pipe.tasksByStage || {}
    const approvedBugs = pipe.approvedCount ?? pipe.approved ?? d.resolvedBugsCount ?? 0
    const qaQueueBugs = pipe.qaQueueCount ?? pipe.qaQueue ?? 0
    const prApprovedBugs = pipe.prApprovedCount ?? 0
    const codeReviewBugs = pipe.codeReviewCount ?? 0
    const qaReviewBugs = qaQueueBugs + prApprovedBugs + codeReviewBugs
    const inProgressBugs = pipe.inProgressCount ?? 0
    const rejectedBugs = pipe.rejectedCount ?? pipe.rejected ?? 0
    const blockedBugs = pipe.blockedCount ?? 0
    const pausedBugs = pipe.pausedCount ?? 0
    const backlogBugs = pipe.backlogCount ?? pipe.backlog ?? 0
    const pausedColaBugs = pausedBugs + backlogBugs
    const byVersion = Array.isArray(pipe.byVersion) ? pipe.byVersion : []

    const qaReviewTasks = [
      ...(taskBuckets.qaQueue || []),
      ...(taskBuckets.prApproved || []),
      ...(taskBuckets.codeReview || [])
    ]
    const pausedColaTasks = [
      ...(taskBuckets.paused || []),
      ...(taskBuckets.backlog || [])
    ]

    return {
      badgeLabel: sem.label,
      badgeClass: sem.cls,
      totalBugs: String(total),
      mttrText: `${fmtEs(d.globalAverageResolutionDays, 1)} días prom.`,
      rightTitle: `Estado de Resolución (${total} Reportados)`,
      closedPctText: `${fmtEs(resPct, 0)}% Cerrados`,
      resolvedWidth: `${resPct}%`,
      openWidth: `${openPct}%`,
      resolvedLegend: `● ${d.resolvedBugsCount} Resueltos (${fmtEs(resPct, 0)}%)`,
      openLegend: `● ${d.openBugsCount} Abiertos (${fmtEs(openPct, 0)}%)`,
      resolvedCount: String(d.resolvedBugsCount || 0),
      openCount: String(d.openBugsCount || 0),
      perDevRate: fmtEs(d.bugsPerDeveloperRate || 0, 1),
      criticalCount: String(d.criticalBugsCount || 0),
      criticalSub: total > 0 ? `${fmtEs((d.criticalBugsCount / total) * 100, 0)}% críticos` : '0% riesgo',
      allTasks: taskBuckets.all || [],
      approvedCount: approvedBugs,
      approvedTasks: taskBuckets.approved || [],
      qaReviewCount: qaReviewBugs,
      qaReviewTasks,
      qaQueueCount: qaQueueBugs,
      qaQueueTasks: taskBuckets.qaQueue || [],
      inProgressCount: inProgressBugs,
      inProgressTasks: taskBuckets.inProgress || [],
      rejectedCount: rejectedBugs,
      rejectedTasks: taskBuckets.rejected || [],
      blockedCount: blockedBugs,
      blockedTasks: taskBuckets.blocked || [],
      pausedColaCount: pausedColaBugs,
      pausedColaTasks,
      pausedCount: pausedBugs,
      backlogCount: backlogBugs,
      backlogTasks: taskBuckets.backlog || [],
      byVersion
    }
  }

  return {
    badgeLabel: '● SIN DATOS',
    badgeClass: 'bg-slate-800 border-white/10 text-slate-400',
    totalBugs: '0',
    mttrText: '0d',
    rightTitle: 'Estado de Resolución',
    closedPctText: '0%',
    resolvedWidth: '0%',
    openWidth: '0%',
    resolvedLegend: '● 0 Resueltos',
    openLegend: '● 0 Abiertos',
    resolvedCount: '0',
    openCount: '0',
    perDevRate: '0',
    criticalCount: '0',
    criticalSub: '0%',
    allTasks: [],
    approvedCount: 0,
    approvedTasks: [],
    qaReviewCount: 0,
    qaReviewTasks: [],
    qaQueueCount: 0,
    qaQueueTasks: [],
    inProgressCount: 0,
    inProgressTasks: [],
    rejectedCount: 0,
    rejectedTasks: [],
    blockedCount: 0,
    blockedTasks: [],
    pausedColaCount: 0,
    pausedColaTasks: [],
    pausedCount: 0,
    backlogCount: 0,
    backlogTasks: [],
    byVersion: []
  }
})

// KPI 03: Avance y Entrega de Historias (Métrica Dual: Construido vs. Liberado)
const k03 = computed(() => {
  if (liveKpis.value?.adv03WeightedImpact) {
    const d = liveKpis.value.adv03WeightedImpact
    const pipe = d.storyPipeline || {}
    const totalStories = pipe.totalStories ?? d.totalApprovedStoriesCount ?? 0
    const epicsCount = pipe.epicsCount ?? 0
    const codeReviewCount = pipe.codeReviewStoriesCount ?? 0
    const prApprovedCount = pipe.prApprovedStoriesCount ?? 0
    const qaQueueCount = pipe.qaQueueStoriesCount ?? 0
    const readyForQaCount = pipe.readyForQaStoriesCount ?? 0
    const inQaCount = pipe.inQaStoriesCount ?? 0
    const approvedCount = pipe.approvedStoriesCount ?? 0
    const constPct = pipe.constructionProgressPercent ?? 0
    const eff = Number(d.globalEffectivenessPercent || 0)
    const taskBuckets = pipe.tasks || pipe.tasksByStage || {}

    // Semáforo semántico honesto
    let badgeLabel = '● EN DESARROLLO'
    let badgeClass = 'bg-blue-500/15 border-blue-500/40 text-blue-400'

    if (totalStories === 0) {
      badgeLabel = '● SIN HISTORIAS'
      badgeClass = 'bg-slate-800 border-white/10 text-slate-400'
    } else if (approvedCount > 0 && eff >= 85) {
      badgeLabel = '● EXCELENTE'
      badgeClass = 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
    } else if (approvedCount > 0 && eff >= 60) {
      badgeLabel = '▲ ACEPTABLE'
      badgeClass = 'bg-amber-400/15 border-amber-400/40 text-amber-300'
    } else if ((codeReviewCount + prApprovedCount + qaQueueCount) > 0 && approvedCount === 0) {
      badgeLabel = '● EN VALIDACIÓN QA'
      badgeClass = 'bg-[#00E5FF]/15 border-[#00E5FF]/40 text-[#00E5FF] shadow-[0_0_10px_rgba(0,229,255,0.2)]'
    } else if (approvedCount > 0 && eff < 60) {
      badgeLabel = '● EN RIESGO'
      badgeClass = 'bg-rose-500/15 border-rose-500/40 text-rose-400'
    }

    const displayPct = approvedCount > 0 ? eff : (constPct > 0 ? constPct : 0)
    const displayLabel = approvedCount > 0 ? 'efectividad' : 'construido'

    const codeReviewPct = totalStories > 0 ? Math.round((codeReviewCount / totalStories) * 100) : 0
    const prApprovedPct = totalStories > 0 ? Math.round((prApprovedCount / totalStories) * 100) : 0
    const qaQueuePct = totalStories > 0 ? Math.round((qaQueueCount / totalStories) * 100) : 0
    const approvedPct = totalStories > 0 ? Math.round((approvedCount / totalStories) * 100) : 0

    return {
      badgeLabel,
      badgeClass,
      headline: `${fmtEs(displayPct, 0)}%`,
      headlineLabel: displayLabel,
      subValueNote: `● ${approvedCount} Aprobadas · ${prApprovedCount} PR Aprobado · ${codeReviewCount} En Revisión · ${qaQueueCount} en QA`,
      rightHeaderBadge: `${epicsCount} ÉPICAS CONTENEDORAS · ${totalStories} HUs MEDIDAS`,
      epicsCount,
      epicTasks: taskBuckets.epics || [],
      // Caja 1 — EN REVISIÓN
      box1Title: 'EN REVISIÓN',
      box1Value: `${codeReviewCount} HUs`,
      box1Sub: `Terminadas por dev (${codeReviewPct}%)`,
      box1Tasks: taskBuckets.codeReview || [],
      // Caja 2 — PR APROBADO
      box2Title: 'PR APROBADO',
      box2Value: `${prApprovedCount} HUs`,
      box2Sub: `Aprobadas por revisor (${prApprovedPct}%)`,
      box2Tasks: taskBuckets.prApproved || [],
      // Caja 3 — COLA / EN QA
      box3Title: 'COLA / EN QA',
      box3Value: `${qaQueueCount} HUs`,
      box3Sub: `${readyForQaCount} Listas · ${inQaCount} En QA (${qaQueuePct}%)`,
      box3Tasks: taskBuckets.qaQueue || [],
      // Caja 4 — APROBADO
      box4Title: 'APROBADO',
      box4Value: `${approvedCount} HUs`,
      box4Sub: `Certificadas por QA (${approvedPct}%)`,
      box4Tasks: taskBuckets.approved || []
    }
  }

  return {
    badgeLabel: '● SIN DATOS',
    badgeClass: 'bg-slate-800 border-white/10 text-slate-400',
    headline: '0%',
    headlineLabel: 'construido',
    subValueNote: '● 0 Aprobadas · 0 PR Aprobado · 0 En Revisión · 0 en QA',
    rightHeaderBadge: '0 ÉPICAS CONTENEDORAS · 0 HUs MEDIDAS',
    epicsCount: 0,
    epicTasks: [],
    box1Title: 'EN REVISIÓN',
    box1Value: '0 HUs',
    box1Sub: 'Terminadas por dev (0%)',
    box1Tasks: [],
    box2Title: 'PR APROBADO',
    box2Value: '0 HUs',
    box2Sub: 'Aprobadas por revisor (0%)',
    box2Tasks: [],
    box3Title: 'COLA / EN QA',
    box3Value: '0 HUs',
    box3Sub: '0 Listas · 0 En QA (0%)',
    box3Tasks: [],
    box4Title: 'APROBADO',
    box4Value: '0 HUs',
    box4Sub: 'Certificadas por QA (0%)',
    box4Tasks: []
  }
})

// KPI 04: Estado de Revisión de Código
const k04 = computed(() => {
  const rows = activeSprintRows.value || []
  const inRevTasks = []
  const prAppTasks = []
  const withApproverTasks = []

  for (const r of rows) {
    const stageKey = getStageKey(r.Status)
    if (stageKey === FLOW_STAGE_KEYS.CODE_REVIEW) inRevTasks.push(r)
    else if (stageKey === FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA) prAppTasks.push(r)
    const app = String(r['Aprobador MR'] || '').trim()
    if (app && app !== '-' && app !== '—') withApproverTasks.push(r)
  }

  const inRevCount = inRevTasks.length
  const prAppCount = prAppTasks.length
  const totalInRev = inRevCount + prAppCount
  const approversCount = withApproverTasks.length

  if (rows.length > 0 || liveKpis.value?.adv04MrBottlenecks) {
    const badgeLabel = totalInRev === 0 ? '● SIN REVISIONES' : '● EN REVISIÓN'
    const badgeClass = totalInRev === 0
      ? 'bg-slate-800 border-white/10 text-slate-400'
      : 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'

    return {
      badgeLabel,
      badgeClass,
      totalInReview: totalInRev,
      headline: String(totalInRev),
      subValueNote: `● ${inRevCount} En Revisión · ${prAppCount} PR Aprobado`,
      rightBadge: `${totalInRev} tickets en pipeline técnico`,
      inReviewCount: inRevCount,
      inReviewTasks: inRevTasks,
      prApprovedCount: prAppCount,
      prApprovedTasks: prAppTasks,
      withApproverCount: approversCount,
      withApproverTasks: withApproverTasks,
      allReviewTasks: [...inRevTasks, ...prAppTasks]
    }
  }

  return {
    badgeLabel: '● SIN DATOS',
    badgeClass: 'bg-slate-800 border-white/10 text-slate-400',
    totalInReview: 0,
    headline: '0',
    subValueNote: '● 0 En Revisión · 0 PR Aprobado',
    rightBadge: '0 tickets',
    inReviewCount: 0,
    inReviewTasks: [],
    prApprovedCount: 0,
    prApprovedTasks: [],
    withApproverCount: 0,
    withApproverTasks: [],
    allReviewTasks: []
  }
})

// KPI 05: Distribución por Plataforma / Etiqueta
const k05 = computed(() => {
  const rows = activeSprintRows.value || []
  const androidTasks = []
  const iosTasks = []
  const qaTasks = []
  const saeTasks = []

  for (const r of rows) {
    const tags = Array.isArray(r.tags) ? r.tags : (r.tags ? String(r.tags).split(',') : [])
    const hasTag = (pat) => tags.some((t) => pat.test(String(t).trim()))
    const name = String(r['Task Name'] || '')
    const list = String(r.List || '')

    if (hasTag(/android/i) || /android/i.test(name)) androidTasks.push(r)
    if (hasTag(/ios/i) || /ios/i.test(name)) iosTasks.push(r)
    if (hasTag(/qa/i) || /qa/i.test(list) || /qa/i.test(name)) qaTasks.push(r)
    if (hasTag(/sae/i) || /sae/i.test(list)) saeTasks.push(r)
  }

  const totalTagged = new Set([...androidTasks, ...iosTasks, ...qaTasks, ...saeTasks]).size
  const totalRows = rows.length || 1
  const pct = (c) => Math.round((c / totalRows) * 100)

  if (rows.length > 0 || liveKpis.value?.adv05Dependencies) {
    return {
      badgeLabel: totalTagged > 0 ? '● MULTIPLATAFORMA' : '● SIN ETIQUETAS',
      badgeClass: totalTagged > 0 ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300' : 'bg-slate-800 border-white/10 text-slate-400',
      headline: `${pct(totalTagged)}%`,
      headlineLabel: 'etiquetado',
      depsSubtitle: `● ${totalTagged} de ${rows.length} tareas con tag`,
      subValueNote: `● ${androidTasks.length} Android · ${iosTasks.length} iOS · ${qaTasks.length} QA · ${saeTasks.length} SAE`,
      rightBadge: `${totalTagged} tareas etiquetadas`,
      androidCount: androidTasks.length,
      androidPct: pct(androidTasks.length),
      androidTasks,
      iosCount: iosTasks.length,
      iosPct: pct(iosTasks.length),
      iosTasks,
      qaCount: qaTasks.length,
      qaPct: pct(qaTasks.length),
      qaTasks,
      saeCount: saeTasks.length,
      saePct: pct(saeTasks.length),
      saeTasks
    }
  }

  return {
    badgeLabel: '● SIN DATOS',
    badgeClass: 'bg-slate-800 border-white/10 text-slate-400',
    headline: '0%',
    headlineLabel: 'etiquetado',
    depsSubtitle: '● 0 tareas',
    subValueNote: '● 0 Android · 0 iOS · 0 QA · 0 SAE',
    rightBadge: 'Sin datos',
    androidCount: 0,
    androidPct: 0,
    androidTasks: [],
    iosCount: 0,
    iosPct: 0,
    iosTasks: [],
    qaCount: 0,
    qaPct: 0,
    qaTasks: [],
    saeCount: 0,
    saePct: 0,
    saeTasks: []
  }
})

// KPI 06: Tareas Devueltas por QA (Rechazados)
const k06 = computed(() => {
  const rows = activeSprintRows.value || []
  const rejectedTasks = []
  const husRechazadas = []
  const bugsRechazados = []
  const byComplexity = {
    Baja: [],
    Media: [],
    Alta: [],
    'Sin definir': []
  }

  for (const r of rows) {
    const stageKey = getStageKey(r.Status)
    if (stageKey === FLOW_STAGE_KEYS.REJECTED) {
      rejectedTasks.push(r)
      if (isUserStoryTask(r)) husRechazadas.push(r)
      else if (isBugTask(r)) bugsRechazados.push(r)

      const comp = String(r['Complejidad (drop down)'] || r.Complejidad || '').trim().toLowerCase()
      if (comp.includes('baja')) byComplexity.Baja.push(r)
      else if (comp.includes('media')) byComplexity.Media.push(r)
      else if (comp.includes('alta') || comp.includes('critica') || comp.includes('crítica')) byComplexity.Alta.push(r)
      else byComplexity['Sin definir'].push(r)
    }
  }

  const totalRej = rejectedTasks.length
  const bugVersions = [...new Set(bugsRechazados.map((b) => b.versionLabel).filter(Boolean))]
  const versionsText = bugVersions.length > 0 ? ` (${bugVersions.join(', ')})` : ''

  if (rows.length > 0 || liveKpis.value?.adv06Rework) {
    return {
      badgeLabel: totalRej === 0 ? '● CERO RECHAZOS' : '▲ CON RECHAZOS',
      badgeClass: totalRej === 0 ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400' : 'bg-rose-500/15 border-rose-500/40 text-rose-400',
      totalRejected: totalRej,
      headline: String(totalRej),
      subValueNote: `● ${husRechazadas.length} HUs · ${bugsRechazados.length} Bugs en estado Rechazado${versionsText}`,
      rightBadge: `${totalRej} devueltas en QA`,
      rejectedTasks,
      lowCount: byComplexity.Baja.length,
      lowTasks: byComplexity.Baja,
      medCount: byComplexity.Media.length,
      medTasks: byComplexity.Media,
      highCount: byComplexity.Alta.length,
      highTasks: byComplexity.Alta,
      unspecCount: byComplexity['Sin definir'].length,
      unspecTasks: byComplexity['Sin definir']
    }
  }

  return {
    badgeLabel: '● SIN DATOS',
    badgeClass: 'bg-slate-800 border-white/10 text-slate-400',
    totalRejected: 0,
    headline: '0',
    subValueNote: '● 0 HUs · 0 Bugs en estado Rechazado',
    rightBadge: '0 devueltas',
    rejectedTasks: [],
    lowCount: 0,
    lowTasks: [],
    medCount: 0,
    medTasks: [],
    highCount: 0,
    highTasks: [],
    unspecCount: 0,
    unspecTasks: []
  }
})

// KPI 07: Carga Actual en Revisión y QA
const k07 = computed(() => {
  const rows = activeSprintRows.value || []
  const inReviewTasks = []
  const prApprovedTasks = []
  const readyForQaTasks = []
  const inQaTasks = []
  const allValidationTasks = []
  let husInVal = 0
  let bugsInVal = 0

  for (const r of rows) {
    const desc = resolveClickUpStatusDescriptor(r.Status)
    const stageKey = desc.key
    if (stageKey === FLOW_STAGE_KEYS.CODE_REVIEW) inReviewTasks.push(r)
    else if (stageKey === FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA) prApprovedTasks.push(r)
    else if (stageKey === FLOW_STAGE_KEYS.READY_FOR_QA) readyForQaTasks.push(r)
    else if (stageKey === FLOW_STAGE_KEYS.IN_QA) inQaTasks.push(r)

    if (
      stageKey === FLOW_STAGE_KEYS.CODE_REVIEW ||
      stageKey === FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA ||
      stageKey === FLOW_STAGE_KEYS.READY_FOR_QA ||
      stageKey === FLOW_STAGE_KEYS.IN_QA
    ) {
      allValidationTasks.push(r)
      if (isUserStoryTask(r)) husInVal++
      else if (isBugTask(r)) bugsInVal++
    }
  }

  const totalVal = allValidationTasks.length
  const qaCombinedTasks = [...readyForQaTasks, ...inQaTasks]
  const pct = (c) => (totalVal > 0 ? Math.round((c / totalVal) * 100) : 0)

  if (rows.length > 0 || liveKpis.value?.adv07ValidationGap) {
    return {
      badgeLabel: totalVal === 0 ? '● VALIDACIÓN AL DÍA' : '● EN VALIDACIÓN',
      badgeClass: totalVal === 0 ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400' : 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300',
      headline: String(totalVal),
      subValueNote: `● ${husInVal} Historias/Tareas · ${bugsInVal} Bugs por certificar`,
      rightBadge: `${totalVal} tickets en validación`,
      allValidationTasks,
      stage1Count: inReviewTasks.length,
      stage1Pct: pct(inReviewTasks.length),
      stage1Tasks: inReviewTasks,
      stage2Count: prApprovedTasks.length,
      stage2Pct: pct(prApprovedTasks.length),
      stage2Tasks: prApprovedTasks,
      stage3Count: qaCombinedTasks.length,
      stage3Pct: pct(qaCombinedTasks.length),
      stage3Sub: `${readyForQaTasks.length} Listas · ${inQaTasks.length} En QA`,
      stage3Tasks: qaCombinedTasks
    }
  }

  return {
    badgeLabel: '● SIN DATOS',
    badgeClass: 'bg-slate-800 border-white/10 text-slate-400',
    headline: '0',
    subValueNote: '● 0 Historias/Tareas · 0 Bugs por certificar',
    rightBadge: '0 tickets',
    allValidationTasks: [],
    stage1Count: 0,
    stage1Pct: 0,
    stage1Tasks: [],
    stage2Count: 0,
    stage2Pct: 0,
    stage2Tasks: [],
    stage3Count: 0,
    stage3Pct: 0,
    stage3Sub: '0 Listas · 0 En QA',
    stage3Tasks: []
  }
})

// KPI 08: Tiempo de Espera antes de Iniciar
const k08 = computed(() => {
  const rows = activeSprintRows.value || []
  let tasksWithStart = 0
  let totalQueueDays = 0
  const priorityBuckets = {
    urgente: [],
    alta: [],
    normal: [],
    sinPrioridad: []
  }

  for (const r of rows) {
    const p = String(r.Priority || '').trim().toLowerCase()
    if (p === 'urgente') priorityBuckets.urgente.push(r)
    else if (p === 'alta') priorityBuckets.alta.push(r)
    else if (p === 'normal') priorityBuckets.normal.push(r)
    else priorityBuckets.sinPrioridad.push(r)

    if (r['Start Date'] && r['Date Created']) {
      const start = Number(r['Start Date'])
      const created = Number(r['Date Created'])
      if (!isNaN(start) && !isNaN(created) && start >= created) {
        tasksWithStart++
        totalQueueDays += (start - created) / (1000 * 60 * 60 * 24)
      }
    }
  }

  const avgDays = tasksWithStart > 0 ? totalQueueDays / tasksWithStart : 0

  if (rows.length > 0 || liveKpis.value?.adv08QueueAndOrigin) {
    return {
      badgeLabel: tasksWithStart > 0 ? (avgDays <= 3 ? '● ÁGIL' : '▲ ESPERA MODERADA') : '● SIN FECHAS',
      badgeClass: tasksWithStart > 0 ? (avgDays <= 3 ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400' : 'bg-amber-400/15 border-amber-400/40 text-amber-300') : 'bg-slate-800 border-white/10 text-slate-400',
      headline: tasksWithStart > 0 ? fmtEs(avgDays, 1) : String(rows.length),
      headlineUnit: tasksWithStart > 0 ? 'días prom.' : 'ítems en sprint',
      subValueNote: tasksWithStart > 0
        ? `Calculado sobre ${tasksWithStart} tareas con fecha de inicio`
        : 'Sprint sin fechas de inicio registradas',
      rightBadge: `${rows.length} tareas analizadas`,
      allTasks: rows,
      urgenteCount: priorityBuckets.urgente.length,
      urgenteTasks: priorityBuckets.urgente,
      altaCount: priorityBuckets.alta.length,
      altaTasks: priorityBuckets.alta,
      normalCount: priorityBuckets.normal.length,
      normalTasks: priorityBuckets.normal,
      sinPrioridadCount: priorityBuckets.sinPrioridad.length,
      sinPrioridadTasks: priorityBuckets.sinPrioridad
    }
  }

  return {
    badgeLabel: '● SIN DATOS',
    badgeClass: 'bg-slate-800 border-white/10 text-slate-400',
    headline: '0',
    headlineUnit: 'días',
    subValueNote: 'Sin datos',
    rightBadge: '0 tareas',
    allTasks: [],
    urgenteCount: 0,
    urgenteTasks: [],
    altaCount: 0,
    altaTasks: [],
    normalCount: 0,
    normalTasks: [],
    sinPrioridadCount: 0,
    sinPrioridadTasks: []
  }
})

// KPI 09: Data Inconclusa / Incongruencias ClickUp (Auditoría de Ingesta)
const k09 = computed(() => {
  const allRows = (activeSprintRows.value?.length ? activeSprintRows.value : schemaStore.prunedRows) || []
  const d = liveKpis.value?.adv09Incongruences

  const totalIncongruent = d?.totalIncongruentTasks ?? allRows.filter((r) => r?.isOfficialSprintTask === false).length
  const totalRows = d?.totalEvaluatedRows ?? (allRows.length || 1)
  const rate = d?.incongruenceRatePercent ?? (totalRows > 0 ? Math.round((totalIncongruent / totalRows) * 100) : 0)
  const officialCount = d?.officialTasksCount ?? allRows.filter((r) => r?.isOfficialSprintTask !== false).length

  const allIncongruentTasks = d?.incongruentTasks ?? allRows.filter((r) => r?.isOfficialSprintTask === false)
  const officialTasks = d?.officialTasks ?? allRows.filter((r) => r?.isOfficialSprintTask !== false)

  const sinSprintTasks = d?.breakdown?.SIN_SPRINT_ASIGNADO?.tasks ?? allIncongruentTasks.filter((r) => r?.incongruenceType === 'SIN_SPRINT_ASIGNADO')
  const huerfanasTasks = d?.breakdown?.SUBTAREA_HUERFANA?.tasks ?? allIncongruentTasks.filter((r) => r?.incongruenceType === 'SUBTAREA_HUERFANA')
  const otroSprintTasks = d?.breakdown?.OTRO_SPRINT?.tasks ?? allIncongruentTasks.filter((r) => r?.incongruenceType === 'OTRO_SPRINT')
  const archivadasTasks = d?.breakdown?.TAREA_ARCHIVADA?.tasks ?? allIncongruentTasks.filter((r) => r?.incongruenceType === 'TAREA_ARCHIVADA')

  let badgeLabel = '● DATOS HIGIÉNICOS'
  let badgeClass = 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'

  if (totalIncongruent > 0) {
    if (rate > 20) {
      badgeLabel = '▲ CRÍTICO • ACCIÓN REQUERIDA'
      badgeClass = 'bg-rose-500/15 border-rose-500/40 text-rose-400'
    } else {
      badgeLabel = '▲ ATENCIÓN • REVISAR CLICKUP'
      badgeClass = 'bg-amber-400/15 border-amber-400/40 text-amber-300'
    }
  }

  return {
    badgeLabel,
    badgeClass,
    headline: String(totalIncongruent),
    headlineLabel: totalIncongruent === 1 ? 'incongruencia' : 'incongruencias',
    rateText: `${fmtEs(rate, 1)}%`,
    subValueNote: `● ${officialCount} Tareas Oficiales · ${totalIncongruent} Incongruentes (${fmtEs(rate, 0)}%)`,
    rightHeaderBadge: `${totalIncongruent} a corregir en ClickUp`,
    totalIncongruent,
    rate,
    allTasks: allIncongruentTasks,
    officialCount,
    officialTasks,
    sinSprintCount: sinSprintTasks.length,
    sinSprintTasks,
    huerfanasCount: huerfanasTasks.length,
    huerfanasTasks,
    otroSprintCount: otroSprintTasks.length,
    otroSprintTasks,
    archivadasCount: archivadasTasks.length,
    archivadasTasks
  }
})

// ============================================================================
// MODAL DE AUDITORÍA Y ENLACES DIRECTOS A CLICKUP
// ============================================================================
const taskModal = ref({
  isOpen: false,
  title: '',
  subtitle: '',
  badge: '',
  searchQuery: '',
  tasks: []
})

function openTaskModal(payload) {
  const tasks = Array.isArray(payload?.tasks) ? payload.tasks : []
  taskModal.value = {
    isOpen: true,
    title: payload.title || 'Tareas de ClickUp',
    subtitle: payload.subtitle || `${tasks.length} elementos encontrados`,
    badge: payload.badge || 'ClickUp Live',
    searchQuery: '',
    tasks
  }
}

function closeTaskModal() {
  taskModal.value.isOpen = false
}

const filteredModalTasks = computed(() => {
  const q = String(taskModal.value.searchQuery || '').trim().toLowerCase()
  if (!q) return taskModal.value.tasks
  return taskModal.value.tasks.filter((t) => {
    const id = String(t['Task ID'] || t.task_id || '').toLowerCase()
    const name = String(t['Task Name'] || t.task_name || t.name || '').toLowerCase()
    const status = String(t['Status'] || t.status || '').toLowerCase()
    const assignee = String(t['Assignee'] || t.assignee || '').toLowerCase()
    const version = String(t.versionLabel || (Array.isArray(t.appVersions) ? t.appVersions.join(' ') : '')).toLowerCase()
    const platform = String(getTaskPlatform(t) || '').toLowerCase()
    return (
      id.includes(q) ||
      name.includes(q) ||
      status.includes(q) ||
      assignee.includes(q) ||
      version.includes(q) ||
      platform.includes(q)
    )
  })
})

function getTaskClickUpUrl(task) {
  if (!task) return '#'
  const id = task['Task ID'] || task.task_id || task.id
  if (id) {
    const cleanId = String(id).trim().replace(/^#+/, '')
    if (cleanId) {
      return `https://app.clickup.com/t/90131576816/${encodeURIComponent(cleanId)}`
    }
  }
  if (task.clickupUrl && task.clickupUrl !== '#') {
    const match = task.clickupUrl.match(/^https:\/\/app\.clickup\.com\/t\/([a-zA-Z0-9]+)$/)
    if (match && match[1] && !match[1].startsWith('90131576816')) {
      return `https://app.clickup.com/t/90131576816/${match[1]}`
    }
    return task.clickupUrl
  }
  return '#'
}

function getTaskId(task) {
  if (!task) return '—'
  return String(task['Task ID'] || task.task_id || '—').trim().replace(/^#+/, '')
}

function getTaskDisplayName(task) {
  if (!task) return 'Sin título'
  return task['Task Name'] || task.task_name || task.name || 'Sin título'
}

function getTaskStatus(task) {
  if (!task) return 'Sin estado'
  return task['Status'] || task.status || 'Sin estado'
}

function getTaskComplexity(task) {
  if (!task) return ''
  const val =
    task['Complejidad (drop down)'] ||
    task['Complejidad'] ||
    task.complexity ||
    task['complexity']
  if (!val || String(val).trim() === '' || String(val).trim() === '-' || String(val).trim() === '—') {
    return ''
  }
  const clean = String(val).trim()
  if (clean.toLowerCase() === 'sin definir' || clean.toLowerCase() === 'unspecified') {
    return ''
  }
  return clean
}

function getComplexityBadgeClass(complexity) {
  const c = String(complexity || '').toLowerCase()
  if (c.includes('alta') || c.includes('critica') || c.includes('crítica')) {
    return 'bg-rose-500/15 text-rose-300 border border-rose-500/40'
  }
  if (c.includes('media')) {
    return 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/40'
  }
  if (c.includes('baja')) {
    return 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
  }
  return 'bg-slate-800 text-slate-300 border border-slate-700'
}

function getTaskEpic(task) {
  if (!task) return 'Sin épica'
  const parentName = task.parentEpicName || task['Epic'] || task['Épica'] || task.epic
  if (parentName && String(parentName).trim() && String(parentName).trim() !== '—') {
    return String(parentName).trim()
  }
  return 'Sin épica'
}

function getTaskAssignee(task) {
  if (!task) return 'Sin asignar'
  const raw = task['Assignee'] || task.assignee
  if (!raw) return 'Sin asignar'
  const cleaned = String(raw).replace(/[\[\]"]/g, '').trim()
  if (!cleaned || cleaned.toLowerCase() === 'unassigned') return 'Sin asignar'
  return cleaned
}

/**
 * Dispara la transición reactiva del doble spinner bicolor (400ms)
 */
function triggerScreenTransition() {
  isMobileMenuOpen.value = false
  isTransitioning.value = true
  setTimeout(() => {
    isTransitioning.value = false
  }, 250)
}

onMounted(async () => {
  portfolioStore.initRealtimeSubscription()
  sprintsStore.initRealtimeSubscription()
  isTransitioning.value = false
  try {
    await hydrateActiveSprintIfNeeded()
  } catch (err) {
    console.warn('Error durante hidratación inicial del sprint:', err)
  }
})

// Re-hidratar si cambian los parámetros de ruta (reseteando acordeones para que siempre nazcan colapsados)
watch(
  () => [route.params.productId, route.params.sprintId],
  async () => {
    fridayReconciliationBanner.value = null
    csvUpdateError.value = ''
    resetGlobalIngestionState()

    // Regla de Experiencia de Usuario: Todas las cajas colapsadas al entrar a cualquier sprint
    isKpiGroup1Open.value = false
    isKpiGroup2Open.value = false
    isKpiGroup3Open.value = false
    isChartsDropdownOpen.value = false
    isDevelopersDropdownOpen.value = false
    isTasksDropdownOpen.value = false
    isIngestionAuditOpen.value = false
    isIncongruencesBoxOpen.value = false

    const routeSprintId = String(route.params.sprintId || '').trim()
    if (schemaStore.activeSprintId && schemaStore.activeSprintId !== routeSprintId) {
      schemaStore.resetAllIngestionCaches()
      metricsStore.resetAllDynamicMetricsCaches()
    }
    await hydrateActiveSprintIfNeeded()
  }
)

// Si el documento de Firestore o local termina de llegar con un CSV comprimido y aún no está hidratado, hidratarlo
watch(
  () => [currentSprint.value?.compressedDatasetBase64, currentSprint.value?.id, sprintsStore.sprints.length],
  async () => {
    if (!hasRealSprintCsv.value) {
      await hydrateActiveSprintIfNeeded()
    }
  }
)
</script>

<template>
  <div class="relative flex min-h-screen w-full flex-col md:flex-row bg-[#111319] text-slate-100 overflow-x-hidden">
    <!-- Fondo oscuro (overlay) móvil para sidebar -->
    <div
      v-if="isMobileMenuOpen"
      class="fixed inset-0 z-40 bg-black bg-opacity-50"
      @click="isMobileMenuOpen = false"
    ></div>

    <!-- Barra superior móvil (< 768px) -->
    <header class="mobile-top-bar sticky top-0 z-30 flex h-14 w-full items-center justify-between border-b border-white/10 bg-[#16181f]/95 px-4 backdrop-blur-md md:hidden">
      <button
        type="button"
        title="Abrir menú"
        class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
        @click="isMobileMenuOpen = true"
      >
        <Menu class="h-5 w-5" />
      </button>

      <RouterLink to="/dashboard" class="flex items-center justify-center">
        <img
          :src="epicLogo"
          alt="EPIC ewallet"
          class="h-6 w-auto object-contain select-none"
          draggable="false"
        />
      </RouterLink>

      <div class="w-10" />
    </header>

    <!-- Sidebar Oficial del Sistema -->
    <Sidebar
      active-menu="dashboard"
      :areas-count="areasStore.areas.length"
      :is-mobile-open="isMobileMenuOpen"
      @update:is-mobile-open="isMobileMenuOpen = $event"
    />

    <!-- Contenedor Principal de Métricas -->
    <main class="relative z-10 flex-1 min-w-0 p-4 sm:p-6 lg:p-8 flex flex-col justify-between max-w-[1440px] mx-auto w-full">
      <!-- ====================================================================
           1. DOBLE SPINNER BICOLOR GRANDE (OVERLAY TRANSICIÓN)
           ==================================================================== -->
      <NeonTransitionSpinner
        v-if="isTransitioning"
        text="Cargando Dashboard de KPIs del Sprint..."
      />

      <!-- ====================================================================
           2. VISTA DE MÉTRICAS DEL SPRINT (HIDRATADA EN VIVO O DEMO)
           ==================================================================== -->
      <div class="space-y-6 w-full">
        <!-- Barra Superior de Migas de Pan Estilo Etiquetas con Glow Azul y Separador / -->
        <div class="border-b border-white/10 pb-4">
          <nav aria-label="Migas de pan" class="flex items-center gap-2 text-xs sm:text-sm font-mono text-slate-300 flex-wrap">
            <!-- Nivel 1: Portafolio General -->
            <RouterLink
              to="/dashboard"
              class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-300 transition-all duration-200 hover:text-white hover:border-[#00E5FF] hover:shadow-[0_0_18px_rgba(0,229,255,0.7)] cursor-pointer"
            >
              <Layers class="h-4 w-4 text-slate-400" />
              <span>Portafolios</span>
            </RouterLink>

            <span class="text-slate-500 font-mono text-sm px-0.5 select-none">/</span>

            <!-- Nivel 2: Proyecto Actual (Enlace de retorno a sus Sprints) -->
            <RouterLink
              :to="`/proyecto/${productId}/sprints`"
              class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-300 transition-all duration-200 hover:text-white hover:border-[#00E5FF] hover:shadow-[0_0_18px_rgba(0,229,255,0.7)] cursor-pointer max-w-[200px] truncate"
              :title="`Ver todos los sprints de ${currentProject.name}`"
            >
              {{ currentProject.name }}
            </RouterLink>

            <span class="text-slate-500 font-mono text-sm px-0.5 select-none">/</span>

            <!-- Nivel 3: Sprint Actual -->
            <span
              class="inline-flex items-center gap-1.5 rounded-lg border border-[#BBF900]/40 bg-[#BBF900]/10 px-3.5 py-1.5 font-bold text-[#BBF900] shadow-[0_0_15px_rgba(187,249,0,0.25)] transition-all duration-200 hover:border-[#00E5FF] hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] max-w-[280px] sm:max-w-md truncate"
              :title="currentSprintName"
              aria-current="page"
            >
              {{ currentSprintName }}
            </span>
          </nav>
        </div>

        <!-- Cabecera del Dashboard con Controles y Botón de Corte Semanal / Viernes -->
        <header class="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#171a22]/80 p-5 backdrop-blur-xl shadow-lg">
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
              <span class="inline-flex items-center gap-1.5 rounded-full border border-[#BBF900]/50 bg-[#BBF900]/15 px-3 py-0.5 text-[11px] font-mono font-bold text-[#BBF900] shadow-[0_0_14px_rgba(187,249,0,0.35)]">
                <span class="h-1.5 w-1.5 rounded-full bg-[#BBF900] animate-pulse" />
                {{ currentSprintCycleBadge }}
              </span>
              <span class="text-slate-600">•</span>
              <span class="text-slate-400 font-mono text-[11px]">
                {{ lastSyncLabel }}
              </span>
            </div>
          </div>

          <!-- Controles Superiores Derechos: Botón "🔄 Actualizar CSV (Corte Semanal / Viernes)" -->
          <div class="flex items-center gap-2.5 shrink-0 flex-wrap">
            <!-- Input oculto para carga/conciliación de archivos CSV -->
            <input
              type="file"
              ref="csvFileInput"
              accept=".csv,text/csv"
              class="hidden"
              @change="onCsvFileSelected"
            />

            <!-- Botón Discreto Temporal QA: Comparador de Paridad A/B entre 2 Sprints -->
            <button
              type="button"
              class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/[0.06] px-3.5 py-2.5 text-xs font-mono font-bold text-white transition-all duration-200 hover:border-[#00E5FF] hover:bg-[#00E5FF]/15 hover:shadow-[0_0_18px_rgba(0,229,255,0.45)] active:scale-95"
              title="Abrir Laboratorio Temporal QA para comparar paridad A/B entre 2 Sprints"
              @click="isParityLabModalOpen = true"
            >
              <span>🧪 Comparar Sprints (QA)</span>
            </button>

            <!-- Botón Oficial: "🔄 Actualizar CSV (Corte Semanal / Viernes)" en Verde Lima con Glow Cian -->
            <button
              type="button"
              :disabled="isUpdatingFridayCsv"
              class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-transparent bg-[#BBF900] px-4 py-2.5 text-xs font-mono font-bold text-black shadow-[0_0_18px_rgba(187,249,0,0.3)] transition-all duration-200 hover:shadow-[0_0_24px_rgba(0,229,255,0.85)] hover:border-[#00E5FF] hover:bg-[#c8ff1a] active:scale-95 disabled:opacity-60 disabled:cursor-wait"
              @click="triggerCsvUpload"
            >
              <Loader2 v-if="isUpdatingFridayCsv" class="h-4 w-4 animate-spin" />
              <span v-else>{{ isUpdatingFridayCsv ? 'Conciliando corte semanal...' : '🔄 Actualizar CSV (Corte Semanal / Viernes)' }}</span>
              <span v-if="isUpdatingFridayCsv">Conciliando corte semanal...</span>
            </button>
          </div>
        </header>

        <!-- Banner de Resumen Rápido de Conciliación Viernes a Viernes -->
        <div
          v-if="fridayReconciliationBanner"
          class="relative rounded-2xl border border-[#BBF900]/60 bg-[#BBF900]/[0.08] p-4 sm:p-5 shadow-[0_0_26px_rgba(187,249,0,0.16)] backdrop-blur-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div class="flex items-start gap-3 min-w-0">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#BBF900]/50 bg-[#BBF900]/15 text-[#BBF900]">
              <CheckCircle2 class="h-5 w-5" />
            </div>
            <div class="space-y-1.5 min-w-0">
              <p class="text-xs sm:text-sm font-bold text-[#BBF900] leading-snug">
                {{ fridayReconciliationBanner.headline }}
              </p>
              <div class="flex items-center gap-2 flex-wrap text-[11px] font-mono text-slate-300">
                <span class="rounded-md border border-white/10 bg-black/35 px-2 py-0.5">
                  Archivo: {{ fridayReconciliationBanner.fileName }}
                </span>
                <span class="rounded-md border border-[#00E5FF]/35 bg-[#00E5FF]/10 px-2 py-0.5 text-[#00E5FF]">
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
                <span class="rounded-md border border-white/10 bg-black/35 px-2 py-0.5 text-white">
                  Total Sprint: {{ fridayReconciliationBanner.totalMergedRows }} tareas
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            class="self-end sm:self-center inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-black/30 text-slate-300 hover:bg-white/10 hover:text-white transition"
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
          <button type="button" class="cursor-pointer font-bold underline hover:text-white" @click="csvUpdateError = ''">
            Cerrar
          </button>
        </div>

        <!-- ====================================================================
             LOS 9 KPIS ORGANIZADOS EN 3 BLOQUES (COLAPSADOR CADA 3 KPIS + D&D)
             ==================================================================== -->
        <div class="space-y-6">
          <div
            v-for="blockIdx in [1, 2, 3]"
            :key="blockIdx"
            class="rounded-2xl border border-white/10 bg-[#13161f]/90 backdrop-blur-xl shadow-xl transition-all duration-300 overflow-hidden"
          >
            <!-- Cabezal Colapsador del Bloque (cada 3 KPIs) -->
            <button
              type="button"
              @click="toggleBlock(blockIdx)"
              class="w-full flex items-center justify-between p-4 sm:p-5 hover:bg-white/[0.02] transition-colors cursor-pointer text-left select-none border-b border-white/5"
            >
              <div class="flex items-center gap-3.5">
                <span
                  class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
                  :class="[
                    blockIdx === 1 ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-400' : '',
                    blockIdx === 2 ? 'border-amber-500/30 bg-amber-500/10 text-amber-400' : '',
                    blockIdx === 3 ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' : ''
                  ]"
                >
                  <BarChart3 v-if="blockIdx === 1" class="h-5 w-5" />
                  <HardHat v-else-if="blockIdx === 2" class="h-5 w-5" />
                  <AlertCircle v-else class="h-5 w-5" />
                </span>
                <div>
                  <h3 class="text-base sm:text-lg font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>{{ getBlockTitle(blockIdx) }}</span>
                    <span class="text-xs font-mono font-medium text-slate-400">
                      ({{ isBlockOpen(blockIdx) ? 'Clic para colapsar ▲' : 'Clic para desplegar ▼' }})
                    </span>
                  </h3>
                  <p class="text-xs text-slate-400 mt-0.5">
                    {{ getBlockSubtitle(blockIdx) }}
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-3 shrink-0">
                <span
                  class="hidden sm:inline-flex text-xs font-mono font-bold px-3 py-1 rounded-full border"
                  :class="[
                    blockIdx === 1 ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300' : '',
                    blockIdx === 2 ? 'border-amber-500/30 bg-amber-500/10 text-amber-300' : '',
                    blockIdx === 3 ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : ''
                  ]"
                >
                  {{ getBlockBadge(blockIdx) }}
                </span>
                <div
                  class="flex h-8 w-8 items-center justify-center rounded-lg border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.35)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] transition-all duration-300"
                  :class="{ 'rotate-180 border-[#00E5FF] text-white shadow-[0_0_16px_rgba(0,229,255,0.6)]': isBlockOpen(blockIdx) }"
                >
                  <ChevronDown class="h-4 w-4" />
                </div>
              </div>
            </button>

            <!-- Lista de KPIs del Bloque -->
            <div v-show="isBlockOpen(blockIdx)" class="p-4 sm:p-5 space-y-4">
              <template v-for="kpiId in getBlockKpis(blockIdx)" :key="kpiId">
            <!-- ================================================================
                 KPI 01 • LEAD TIME DE DESARROLLO
                 ================================================================ -->
            <article
              v-if="kpiId === 'kpi-01'"
              draggable="true"
              class="relative w-full rounded-2xl border p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
              :class="[
                draggedKpiId === 'kpi-01' ? 'opacity-40 scale-[0.99]' : '',
                dragOverKpiId === 'kpi-01'
                  ? 'ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF] bg-[#161922]'
                  : 'border-white/10 bg-[#171a22]/90 shadow-md'
              ]"
              @dragstart="onKpiDragStart($event, 'kpi-01')"
              @dragover.prevent="onKpiDragOver('kpi-01')"
              @dragleave="onKpiDragLeave('kpi-01')"
              @drop.prevent="onKpiDrop('kpi-01')"
              @dragend="onKpiDragEnd"
            >
              <div v-show="!isKpiCardCollapsed('kpi-01')" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                <!-- Columna Izquierda (4/12): Info Ejecutiva y Tooltip -->
                <div class="lg:col-span-4 space-y-2.5">
                  <div class="flex items-center gap-2.5 flex-wrap">
                    <!-- Botón de Arrastre Drag & Drop del lado izquierdo -->
                    <span
                      class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                      title="Arrastrar para mover y reordenar métrica (subir o bajar con la página)"
                      draggable="true"
                      @dragstart.stop="onKpiDragStart($event, 'kpi-01')"
                    >
                      <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                    </span>
                    <!-- Botón Colapsador Individual de la tarjeta -->
                    <button
                      type="button"
                      class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all cursor-pointer shrink-0"
                      :title="isKpiCardCollapsed('kpi-01') ? 'Expandir tarjeta' : 'Plegar tarjeta'"
                      @click.stop="toggleKpiCard('kpi-01')"
                    >
                      <ChevronDown
                        class="h-3.5 w-3.5 transition-transform duration-200"
                        :class="{ '-rotate-90': isKpiCardCollapsed('kpi-01') }"
                      />
                    </button>
                    <span class="rounded-md bg-[#BBF900]/10 border border-[#BBF900]/30 px-2.5 py-0.5 text-xs font-mono font-bold text-[#BBF900] shadow-[0_0_10px_rgba(187,249,0,0.12)]">
                      KPI 01
                    </span>
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                      ● VELOCIDAD DE ENTREGA
                    </span>
                  </div>

                  <h3 class="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm">
                    Tiempo Real de Construcción
                  </h3>

                  <p class="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                    Promedio de días que toma desarrollar una tarea desde que inicia hasta su entrega, desglosado por complejidad.
                  </p>
                </div>

                <!-- Columna Central (3/12): Métricas Principales del Sprint -->
                <div class="lg:col-span-3 space-y-3">
                  <div class="flex items-center justify-between text-xs">
                    <span class="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
                      Promedio Real del Sprint
                    </span>
                    <!-- Badge de Estado Semántico -->
                    <span
                      class="rounded border px-2.5 py-0.5 font-bold text-xs shadow-sm"
                      :class="k01.badgeClass"
                    >
                      {{ k01.badgeLabel }}
                    </span>
                  </div>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas Medidas por Tiempo de Desarrollo (Lead Time)',
                      subtitle: `${k01.headline} días promedio (${k01.rightHeaderBadge})`,
                      badge: 'KPI 01 Lead Time',
                      tasks: k01.allTasks
                    })"
                    class="group flex items-baseline gap-2.5 text-left cursor-pointer transition hover:opacity-80"
                    title="Clic para ver tareas medidas en ClickUp"
                  >
                    <span class="font-mono text-5xl font-black tracking-tight text-white drop-shadow group-hover:text-emerald-400 transition">
                      {{ k01.headline }}
                    </span>
                    <span class="text-xs font-bold uppercase tracking-wider text-slate-300 inline-flex items-center gap-1">
                      días prom.
                      <ArrowUpRight class="h-3 w-3 text-emerald-400 opacity-70 group-hover:opacity-100" />
                    </span>
                  </button>

                  <div class="space-y-1.5 pt-0.5">
                    <div class="h-2.5 w-full rounded-full bg-[#0d0f14] overflow-hidden border border-white/10">
                      <div
                        class="h-full rounded-full transition-all duration-300"
                        :class="k01.barActive ? 'bg-gradient-to-r from-[#00E5FF] to-[#BBF900] shadow-[0_0_10px_#BBF900]' : 'bg-slate-700'"
                        :style="{ width: k01.barWidth }"
                      />
                    </div>
                    <div class="flex items-center text-[11px] font-mono text-slate-400">
                      <span :class="k01.barActive ? 'text-[#BBF900] font-semibold' : 'text-slate-500'">
                        {{ k01.medianNote }}
                      </span>
                    </div>
                  </div>
                </div>

                <!-- Columna Derecha (5/12): Desglose Amplio y Legible por Dificultad -->
                <div class="lg:col-span-5 rounded-2xl border border-slate-700/80 bg-[#0e1218]/95 p-4 sm:p-5 space-y-3 shadow-xl backdrop-blur-md">
                  <div class="flex items-center justify-between border-b border-white/10 pb-2 text-[11px] font-bold uppercase tracking-wider">
                    <span class="text-slate-200">Días Reales por Nivel de Dificultad</span>
                    <span class="font-mono text-[#00E5FF]">{{ k01.rightHeaderBadge }}</span>
                  </div>

                  <div class="grid grid-cols-4 gap-2.5 text-center text-xs">
                    <button
                      type="button"
                      @click="openTaskModal({
                        title: 'Tareas de Complejidad Baja (Lead Time)',
                        subtitle: `${k01.lowDays} días promedio · ${k01.lowShare}`,
                        badge: 'Complejidad Baja',
                        tasks: k01.lowTasks
                      })"
                      class="group rounded-xl bg-slate-900/90 border border-slate-800 p-2.5 text-center transition hover:border-emerald-500/40 hover:bg-slate-800/60 cursor-pointer"
                      title="Ver tareas de baja dificultad en ClickUp"
                    >
                      <div class="flex items-center justify-center gap-0.5">
                        <span class="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">BAJA</span>
                        <ArrowUpRight class="h-2.5 w-2.5 text-emerald-400 opacity-60 group-hover:opacity-100" />
                      </div>
                      <strong class="font-mono text-lg text-white block my-1 group-hover:text-emerald-300 transition">{{ k01.lowDays }}</strong>
                      <span class="text-[11px] text-slate-400 block">{{ k01.lowShare }}</span>
                    </button>

                    <button
                      type="button"
                      @click="openTaskModal({
                        title: 'Tareas de Complejidad Media (Lead Time)',
                        subtitle: `${k01.medDays} días promedio · ${k01.medShare}`,
                        badge: 'Complejidad Media',
                        tasks: k01.medTasks
                      })"
                      class="group rounded-xl bg-slate-900/90 border border-slate-800 p-2.5 text-center transition hover:border-[#00E5FF]/40 hover:bg-slate-800/60 cursor-pointer"
                      title="Ver tareas de media dificultad en ClickUp"
                    >
                      <div class="flex items-center justify-center gap-0.5">
                        <span class="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">MEDIA</span>
                        <ArrowUpRight class="h-2.5 w-2.5 text-[#00E5FF] opacity-60 group-hover:opacity-100" />
                      </div>
                      <strong class="font-mono text-lg text-white block my-1 group-hover:text-cyan-300 transition">{{ k01.medDays }}</strong>
                      <span class="text-[11px] text-slate-400 block">{{ k01.medShare }}</span>
                    </button>

                    <button
                      type="button"
                      @click="openTaskModal({
                        title: 'Tareas de Complejidad Alta (Lead Time)',
                        subtitle: `${k01.highDays} días promedio · ${k01.highShare}`,
                        badge: 'Complejidad Alta',
                        tasks: k01.highTasks
                      })"
                      class="group rounded-xl bg-slate-900/90 border border-amber-500/30 bg-amber-500/5 p-2.5 text-center transition hover:border-amber-500/50 hover:bg-amber-500/10 cursor-pointer"
                      title="Ver tareas de alta dificultad en ClickUp"
                    >
                      <div class="flex items-center justify-center gap-0.5">
                        <span class="text-[10px] text-amber-300 block font-bold uppercase tracking-wider">ALTA</span>
                        <ArrowUpRight class="h-2.5 w-2.5 text-amber-400 opacity-60 group-hover:opacity-100" />
                      </div>
                      <strong class="font-mono text-lg text-amber-400 block my-1">{{ k01.highDays }}</strong>
                      <span class="text-[11px] text-amber-300/80 block">{{ k01.highShare }}</span>
                    </button>

                    <button
                      type="button"
                      @click="openTaskModal({
                        title: 'Tareas de Complejidad Crítica (Lead Time)',
                        subtitle: `${k01.critDays} días promedio · ${k01.critShare}`,
                        badge: 'Complejidad Crítica',
                        tasks: k01.critTasks
                      })"
                      class="group rounded-xl bg-slate-900/90 border border-rose-500/30 bg-rose-500/5 p-2.5 text-center transition hover:border-rose-500/50 hover:bg-rose-500/10 cursor-pointer"
                      title="Ver tareas de complejidad crítica en ClickUp"
                    >
                      <div class="flex items-center justify-center gap-0.5">
                        <span class="text-[10px] text-rose-300 block font-bold uppercase tracking-wider">CRÍTICA</span>
                        <ArrowUpRight class="h-2.5 w-2.5 text-rose-400 opacity-60 group-hover:opacity-100" />
                      </div>
                      <strong class="font-mono text-lg text-rose-400 block my-1">{{ k01.critDays }}</strong>
                      <span class="text-[11px] text-rose-300/80 block">{{ k01.critShare }}</span>
                    </button>
                  </div>
                </div>
              </div>

              <!-- Resumen cuando KPI 01 está colapsado individualmente -->
              <div
                v-if="isKpiCardCollapsed('kpi-01')"
                class="flex items-center justify-between pt-2 border-t border-white/5 text-xs text-slate-400 font-mono"
              >
                <span class="truncate max-w-[400px]">Tiempo Real de Construcción · {{ k01.medianNote }}</span>
                <span class="text-emerald-400 font-bold">{{ k01.headline }} días prom.</span>
              </div>
            </article>

            <!-- ================================================================
                 KPI 02 • DENSIDAD Y RESOLUCIÓN DE BUGS
                 ================================================================ -->
            <article
              v-if="kpiId === 'kpi-02'"
              draggable="true"
              class="relative w-full rounded-2xl border p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
              :class="[
                draggedKpiId === 'kpi-02' ? 'opacity-40 scale-[0.99]' : '',
                dragOverKpiId === 'kpi-02'
                  ? 'ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF] bg-[#161922]'
                  : 'border-white/10 bg-[#171a22]/90 shadow-md'
              ]"
              @dragstart="onKpiDragStart($event, 'kpi-02')"
              @dragover.prevent="onKpiDragOver('kpi-02')"
              @dragleave="onKpiDragLeave('kpi-02')"
              @drop.prevent="onKpiDrop('kpi-02')"
              @dragend="onKpiDragEnd"
            >
              <div v-show="!isKpiCardCollapsed('kpi-02')" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                <!-- Columna Izquierda (4/12): Info Ejecutiva y Tooltip -->
                <div class="lg:col-span-4 space-y-2.5">
                  <div class="flex items-center gap-2.5 flex-wrap">
                    <!-- Botón de Arrastre Drag & Drop del lado izquierdo -->
                    <span
                      class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                      title="Arrastrar para mover y reordenar métrica (subir o bajar con la página)"
                      draggable="true"
                      @dragstart.stop="onKpiDragStart($event, 'kpi-02')"
                    >
                      <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                    </span>
                    <!-- Botón Colapsador Individual de la tarjeta -->
                    <button
                      type="button"
                      class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all cursor-pointer shrink-0"
                      :title="isKpiCardCollapsed('kpi-02') ? 'Expandir tarjeta' : 'Plegar tarjeta'"
                      @click.stop="toggleKpiCard('kpi-02')"
                    >
                      <ChevronDown
                        class="h-3.5 w-3.5 transition-transform duration-200"
                        :class="{ '-rotate-90': isKpiCardCollapsed('kpi-02') }"
                      />
                    </button>
                  <span
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                    title="Arrastrar para mover y reordenar métrica (subir o bajar con la página)"
                    draggable="true"
                    @dragstart.stop="onKpiDragStart($event, 'kpi-02')"
                  >
                    <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                  </span>
                  <span class="rounded-md bg-rose-500/10 border border-rose-500/30 px-2.5 py-0.5 text-xs font-mono font-bold text-rose-400 shadow-[0_0_10px_rgba(244,63,94,0.15)]">
                    KPI 02
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                    ● CALIDAD Y BUGS
                  </span>
                </div>

                <h3 class="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm">
                  Volumen y Corrección de Errores
                </h3>

                <p class="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                  Evalúa en tres niveles: volumen total de bugs del sprint, carga de bugs reportados vs. atendidos por Assignee, y velocidad individual de resolución de incidencias.
                </p>
              </div>

              <!-- Columna Central (3/12): Métricas Principales del Sprint -->
              <div class="lg:col-span-3 space-y-3">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
                    Total Bugs Reportados
                  </span>
                  <!-- Badge de Estado Semántico -->
                  <span
                    class="rounded border px-2.5 py-0.5 font-bold text-xs shadow-sm"
                    :class="k02.badgeClass"
                  >
                    {{ k02.badgeLabel }}
                  </span>
                </div>

                <button
                  type="button"
                  @click="openTaskModal({
                    title: 'Bugs del Sprint',
                    subtitle: `${k02.totalBugs} bugs reportados en total`,
                    badge: 'Bugs ClickUp',
                    tasks: k02.allTasks
                  })"
                  class="group flex items-baseline gap-2.5 text-left cursor-pointer transition hover:opacity-80"
                  title="Clic para ver todos los bugs en ClickUp"
                >
                  <span class="font-mono text-5xl font-black tracking-tight text-white drop-shadow group-hover:text-rose-400 transition">
                    {{ k02.totalBugs }}
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300 inline-flex items-center gap-1">
                    bugs totales
                    <ArrowUpRight class="h-3 w-3 text-rose-400 opacity-70 group-hover:opacity-100" />
                  </span>
                </button>

                <div class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs flex items-center justify-between">
                  <span class="text-slate-300 text-[11px]">⚡ Velocidad de Resolución:</span>
                  <strong class="font-mono text-emerald-400 text-xs">{{ k02.mttrText }}</strong>
                </div>
              </div>

              <!-- Columna Derecha (5/12): Desglose Amplio y Legible -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-700/80 bg-[#0e1218]/95 p-4 sm:p-5 space-y-3 shadow-xl backdrop-blur-md">
                <div class="flex items-center justify-between border-b border-white/10 pb-2 text-[11px] font-bold uppercase tracking-wider">
                  <span class="text-slate-200">{{ k02.rightTitle }}</span>
                  <span class="font-mono text-emerald-400">{{ k02.closedPctText }}</span>
                </div>

                <!-- Barra Bicolor de Resolución -->
                <div class="space-y-1">
                  <div class="h-2.5 w-full rounded-full bg-white/10 flex overflow-hidden">
                    <div class="bg-emerald-400 h-full transition-all duration-300" :style="{ width: k02.resolvedWidth }" />
                    <div class="bg-rose-500 h-full transition-all duration-300" :style="{ width: k02.openWidth }" />
                  </div>
                  <div class="flex justify-between text-[11px] font-mono text-slate-400">
                    <span class="text-emerald-400 font-bold">{{ k02.resolvedLegend }}</span>
                    <span class="text-rose-400 font-bold">{{ k02.openLegend }}</span>
                  </div>
                </div>

                <!-- Desglose Clickeable por Estados Reales de Bugs (6 Cajas = 100% de Total Bugs) -->
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-center text-xs pt-1">
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Bugs en Estado Aprobado (Certificados por QA)',
                      subtitle: `${k02.approvedCount} bugs resueltos y certificados`,
                      badge: 'Bugs Aprobados',
                      tasks: k02.approvedTasks
                    })"
                    class="group rounded-xl bg-slate-900/90 border border-emerald-500/30 bg-emerald-500/5 p-2 text-center cursor-pointer hover:border-emerald-400 hover:bg-emerald-500/10 transition"
                    title="Ver bugs certificados en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[9px] sm:text-[10px] text-emerald-300 block font-bold uppercase tracking-wider whitespace-nowrap">APROBADOS</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-emerald-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-base text-emerald-400 block my-0.5">{{ k02.approvedCount }}</strong>
                    <span class="text-[10px] text-emerald-300/80 block whitespace-nowrap">Certificados</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Bugs en QA y Revisión Técnica',
                      subtitle: `${k02.qaReviewCount} bugs en validación QA, PR aprobado o revisión de código`,
                      badge: 'Bugs en QA / Rev.',
                      tasks: k02.qaReviewTasks
                    })"
                    class="group rounded-xl bg-slate-900/90 border border-cyan-500/30 bg-cyan-500/5 p-2 text-center cursor-pointer hover:border-cyan-400 hover:bg-cyan-500/10 transition"
                    title="Ver bugs en QA / Revisión en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[9px] sm:text-[10px] text-cyan-300 block font-bold uppercase tracking-wider whitespace-nowrap">EN QA / REV.</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-[#00E5FF] opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-base text-[#00E5FF] block my-0.5">{{ k02.qaReviewCount }}</strong>
                    <span class="text-[10px] text-cyan-300/80 block whitespace-nowrap">En validación</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Bugs en Progreso (En Desarrollo)',
                      subtitle: `${k02.inProgressCount} bugs actualmente en corrección por desarrollo`,
                      badge: 'Bugs en Progreso',
                      tasks: k02.inProgressTasks
                    })"
                    class="group rounded-xl bg-slate-900/90 border border-[#0090FF]/35 bg-[#0090FF]/[0.07] p-2 text-center cursor-pointer hover:border-[#0090FF] hover:bg-[#0090FF]/15 transition"
                    title="Ver bugs en progreso en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[9px] sm:text-[10px] text-sky-300 block font-bold uppercase tracking-wider whitespace-nowrap">EN PROGRESO</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-[#38BDF8] opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-base text-[#38BDF8] block my-0.5">{{ k02.inProgressCount }}</strong>
                    <span class="text-[10px] text-sky-300/80 block whitespace-nowrap">En corrección</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Bugs Rechazados (Devueltos por QA)',
                      subtitle: `${k02.rejectedCount} bugs devueltos tras no superar pruebas`,
                      badge: 'Bugs Rechazados',
                      tasks: k02.rejectedTasks
                    })"
                    class="group rounded-xl bg-slate-900/90 border border-amber-500/30 bg-amber-500/5 p-2 text-center cursor-pointer hover:border-amber-400 hover:bg-amber-500/10 transition"
                    title="Ver bugs rechazados en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[9px] sm:text-[10px] text-amber-300 block font-bold uppercase tracking-wider whitespace-nowrap">DEVUELTOS</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-amber-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-base text-amber-400 block my-0.5">{{ k02.rejectedCount }}</strong>
                    <span class="text-[10px] text-amber-300/80 block whitespace-nowrap">Rechazados</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Bugs Bloqueados',
                      subtitle: `${k02.blockedCount} bugs con impedimento activo reportado`,
                      badge: 'Bugs Bloqueados',
                      tasks: k02.blockedTasks
                    })"
                    class="group rounded-xl bg-slate-900/90 border border-[#FF2E54]/40 bg-[#FF2E54]/[0.07] p-2 text-center cursor-pointer hover:border-[#FF2E54] hover:bg-[#FF2E54]/15 transition"
                    title="Ver bugs bloqueados en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[9px] sm:text-[10px] text-[#FF2E54] block font-bold uppercase tracking-wider whitespace-nowrap">BLOQUEADOS</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-[#FF2E54] opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-base text-[#FF2E54] block my-0.5">{{ k02.blockedCount }}</strong>
                    <span class="text-[10px] text-rose-300/80 block whitespace-nowrap">Con bloqueo</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Bugs Pausados y En Cola (Por Hacer)',
                      subtitle: `${k02.pausedColaCount} bugs en pausa o pendientes de atención (${k02.pausedCount} pausados · ${k02.backlogCount} en cola)`,
                      badge: 'Pausados / Cola',
                      tasks: k02.pausedColaTasks
                    })"
                    class="group rounded-xl bg-slate-900/90 border border-slate-700/80 p-2 text-center cursor-pointer hover:border-slate-500 hover:bg-slate-800/60 transition"
                    title="Ver bugs pausados o en cola en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[9px] sm:text-[10px] text-slate-300 block font-bold uppercase tracking-wider whitespace-nowrap">PAUSADOS / COLA</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-slate-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-base text-slate-200 block my-0.5">{{ k02.pausedColaCount }}</strong>
                    <span class="text-[10px] text-slate-400 block whitespace-nowrap">En espera</span>
                  </button>
                </div>

                <!-- Desglose Clickeable por Versión de App (ClickUp Tags) -->
                <div v-if="k02.byVersion && k02.byVersion.length > 0" class="pt-2.5 border-t border-white/10 space-y-1.5">
                  <div class="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    <span class="flex items-center gap-1.5">
                      <span class="text-[#00E5FF]">🏷️</span>
                      <span>Versión de la App (Bugs por Versión):</span>
                    </span>
                    <span class="font-mono text-cyan-300 text-[10px]">{{ k02.byVersion.length }} {{ k02.byVersion.length === 1 ? 'Versión' : 'Versiones' }}</span>
                  </div>
                  <div class="grid grid-cols-1 gap-1.5 max-h-[165px] overflow-y-auto pr-1 select-none">
                    <button
                      v-for="v in k02.byVersion"
                      :key="v.version"
                      type="button"
                      @click="openTaskModal({
                        title: `Bugs en Versión ${v.version}`,
                        subtitle: `${v.total} ${v.total === 1 ? 'bug reportado' : 'bugs reportados'} · ${v.approved} ${v.approved === 1 ? 'certificado' : 'certificados'} en estado Aprobado`,
                        badge: 'Versión App',
                        tasks: v.tasks
                      })"
                      class="group flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#00E5FF]/25 bg-[#00E5FF]/[0.06] hover:bg-[#00E5FF]/15 hover:border-[#00E5FF] px-2.5 py-1.5 text-[11px] font-mono transition cursor-pointer text-left"
                      :title="`Ver ${v.total} ${v.total === 1 ? 'bug' : 'bugs'} de ${v.version} en ClickUp`"
                    >
                      <div class="flex flex-wrap items-center gap-1.5 min-w-0 pr-1">
                        <!-- Mini Badge de Plataforma -->
                        <span
                          v-if="v.platform === 'Android' || v.platform === 'Android & iOS'"
                          class="inline-flex items-center gap-0.5 rounded px-1 py-0.2 text-[9px] font-mono font-bold border border-[#BBF900]/40 bg-[#BBF900]/10 text-[#BBF900] shrink-0"
                          title="Plataforma: Android"
                        >
                          <span class="h-1 w-1 rounded-full bg-[#BBF900]" />
                          Android
                        </span>
                        <span
                          v-if="v.platform === 'iOS' || v.platform === 'Android & iOS'"
                          class="inline-flex items-center gap-0.5 rounded px-1 py-0.2 text-[9px] font-mono font-bold border border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF] shrink-0"
                          title="Plataforma: iOS"
                        >
                          <span class="h-1 w-1 rounded-full bg-[#00E5FF]" />
                          iOS
                        </span>
                        <span
                          v-if="v.platform === 'SAE'"
                          class="inline-flex items-center gap-0.5 rounded px-1 py-0.2 text-[9px] font-mono font-bold border border-amber-500/40 bg-amber-500/10 text-amber-300 shrink-0"
                          title="Plataforma: SAE / Backoffice"
                        >
                          <span class="h-1 w-1 rounded-full bg-amber-400" />
                          SAE
                        </span>
                        <span class="font-bold text-[#00E5FF] whitespace-normal break-words" :title="v.version">{{ v.version }}</span>
                      </div>
                      <div class="flex items-center gap-1 shrink-0 text-[10px]">
                        <span class="text-slate-300 font-semibold">{{ v.total }} {{ v.total === 1 ? 'bug' : 'bugs' }}</span>
                        <span class="text-emerald-400 font-bold" :title="`${v.approved} ${v.approved === 1 ? 'aprobado' : 'aprobados'}`">({{ v.approved }})</span>
                        <ArrowUpRight class="h-2.5 w-2.5 text-[#00E5FF] opacity-60 group-hover:opacity-100 shrink-0" />
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- Resumen cuando KPI 02 está colapsado individualmente -->
            <div
              v-if="isKpiCardCollapsed('kpi-02')"
              class="flex items-center justify-between pt-2 border-t border-white/5 text-xs text-slate-400 font-mono"
            >
              <span class="truncate max-w-[400px]">Volumen y Calidad de Bugs · {{ k02.closedPctText }}</span>
              <span class="text-rose-400 font-bold">{{ k02.totalBugs }} bugs reportados</span>
            </div>
          </article>

          <!-- ================================================================
               KPI 03 • BALANCE ESFUERZO VS. CALIDAD
               ================================================================ -->
          <article
            v-if="kpiId === 'kpi-03'"
            draggable="true"
            class="relative w-full rounded-2xl border p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
            :class="[
              draggedKpiId === 'kpi-03' ? 'opacity-40 scale-[0.99]' : '',
              dragOverKpiId === 'kpi-03'
                ? 'ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF] bg-[#161922]'
                : 'border-white/10 bg-[#171a22]/90 shadow-md'
            ]"
            @dragstart="onKpiDragStart($event, 'kpi-03')"
            @dragover.prevent="onKpiDragOver('kpi-03')"
            @dragleave="onKpiDragLeave('kpi-03')"
            @drop.prevent="onKpiDrop('kpi-03')"
            @dragend="onKpiDragEnd"
          >
            <div v-show="!isKpiCardCollapsed('kpi-03')" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <!-- Columna Izquierda (4/12): Info Ejecutiva y Tooltip -->
              <div class="lg:col-span-4 space-y-2.5">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <!-- Botón de Arrastre Drag & Drop del lado izquierdo -->
                  <span
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                    title="Arrastrar para mover y reordenar métrica (subir o bajar con la página)"
                    draggable="true"
                    @dragstart.stop="onKpiDragStart($event, 'kpi-03')"
                  >
                    <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                  </span>
                  <!-- Botón Colapsador Individual de la tarjeta -->
                  <button
                    type="button"
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all cursor-pointer shrink-0"
                    :title="isKpiCardCollapsed('kpi-03') ? 'Expandir tarjeta' : 'Plegar tarjeta'"
                    @click.stop="toggleKpiCard('kpi-03')"
                  >
                    <ChevronDown
                      class="h-3.5 w-3.5 transition-transform duration-200"
                      :class="{ '-rotate-90': isKpiCardCollapsed('kpi-03') }"
                    />
                  </button>
                  <span class="rounded-md bg-[#BBF900]/10 border border-[#BBF900]/30 px-2.5 py-0.5 text-xs font-mono font-bold text-[#BBF900] shadow-[0_0_10px_rgba(187,249,0,0.12)]">
                    KPI 03
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                    ● EFICIENCIA TÉCNICA
                  </span>
                </div>

                <h3 class="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm">
                  Avance y Entrega de Historias
                </h3>

                <p class="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                  Mide el avance real de las Historias de Usuario a través del flujo de revisión técnica y QA, diferenciando el desarrollo revisado de las historias certificadas en estado Aprobado.
                </p>
              </div>

              <!-- Columna Central (3/12): Métricas Principales del Sprint -->
              <div class="lg:col-span-3 space-y-3">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
                    Pipeline de Historias
                  </span>
                  <!-- Badge de Estado Semántico -->
                  <span
                    class="rounded border px-2.5 py-0.5 font-bold text-xs shadow-sm"
                    :class="k03.badgeClass"
                  >
                    {{ k03.badgeLabel }}
                  </span>
                </div>

                <div class="flex items-baseline gap-2.5">
                  <span class="font-mono text-5xl font-black tracking-tight text-[#BBF900] drop-shadow">
                    {{ k03.headline }}
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                    {{ k03.headlineLabel }}
                  </span>
                </div>

                <div class="rounded-xl border border-[#00E5FF]/30 bg-[#00E5FF]/10 p-2.5 text-xs flex items-center justify-between">
                  <span class="text-[#00E5FF] font-medium text-[11px] truncate">
                    {{ k03.subValueNote }}
                  </span>
                </div>
              </div>

              <!-- Columna Derecha (5/12): Pipeline de Entrega de Historias (4 Cajas Separadas) -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-700/80 bg-[#0e1218]/95 p-4 sm:p-5 space-y-3 shadow-xl backdrop-blur-md">
                <div class="flex items-center justify-between border-b border-white/10 pb-2 text-[11px] font-bold uppercase tracking-wider">
                  <span class="text-slate-200">Distribución por Etapa de Entrega</span>
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Épicas Contenedoras del Sprint',
                      subtitle: `${k03.epicsCount} Épicas registradas (No suman a los porcentajes de HUs)`,
                      badge: 'Épicas ClickUp',
                      tasks: k03.epicTasks
                    })"
                    class="inline-flex items-center gap-1 font-mono text-[#00E5FF] hover:underline cursor-pointer group"
                    title="Ver Épicas en ClickUp"
                  >
                    <span>{{ k03.rightHeaderBadge }}</span>
                    <ArrowUpRight class="h-3 w-3 text-[#00E5FF] opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                  </button>
                </div>

                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center text-xs">
                  <!-- Caja 1 — EN REVISIÓN -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Historias en Revisión Técnica',
                      subtitle: `${k03.box1Value} — ${k03.box1Sub}`,
                      badge: 'HUs en Revisión',
                      tasks: k03.box1Tasks
                    })"
                    class="group text-left rounded-xl bg-slate-900/90 border border-sky-500/30 bg-sky-500/5 p-2.5 sm:p-3 transition-all duration-200 hover:border-sky-400 hover:bg-sky-500/10 hover:shadow-[0_0_15px_rgba(14,165,233,0.2)] cursor-pointer relative"
                    title="Clic para ver historias en revisión en ClickUp"
                  >
                    <div class="flex items-center justify-between">
                      <span class="text-sky-300 text-[10px] font-bold uppercase tracking-wider">{{ k03.box1Title }}</span>
                      <ArrowUpRight class="h-3 w-3 text-sky-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                    <strong class="font-mono text-lg sm:text-xl text-sky-400 block my-1">{{ k03.box1Value }}</strong>
                    <span class="text-[11px] text-sky-300/80 block font-medium truncate">{{ k03.box1Sub }}</span>
                  </button>

                  <!-- Caja 2 — PR APROBADO -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Historias con PR Aprobado por Revisor',
                      subtitle: `${k03.box2Value} — ${k03.box2Sub}`,
                      badge: 'HUs PR Aprobado',
                      tasks: k03.box2Tasks
                    })"
                    class="group text-left rounded-xl bg-slate-900/90 border border-blue-500/30 bg-blue-500/5 p-2.5 sm:p-3 transition-all duration-200 hover:border-blue-400 hover:bg-blue-500/10 hover:shadow-[0_0_15px_rgba(59,130,246,0.2)] cursor-pointer relative"
                    title="Clic para ver historias con PR aprobado en ClickUp"
                  >
                    <div class="flex items-center justify-between">
                      <span class="text-blue-300 text-[10px] font-bold uppercase tracking-wider">{{ k03.box2Title }}</span>
                      <ArrowUpRight class="h-3 w-3 text-blue-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                    <strong class="font-mono text-lg sm:text-xl text-blue-400 block my-1">{{ k03.box2Value }}</strong>
                    <span class="text-[11px] text-blue-300/80 block font-medium truncate">{{ k03.box2Sub }}</span>
                  </button>

                  <!-- Caja 3 — COLA / EN QA -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Historias en Cola de QA / En Pruebas',
                      subtitle: `${k03.box3Value} — ${k03.box3Sub}`,
                      badge: 'HUs en QA',
                      tasks: k03.box3Tasks
                    })"
                    class="group text-left rounded-xl bg-slate-900/90 border border-cyan-500/30 bg-cyan-500/5 p-2.5 sm:p-3 transition-all duration-200 hover:border-cyan-400 hover:bg-cyan-500/10 hover:shadow-[0_0_15px_rgba(6,182,212,0.2)] cursor-pointer relative"
                    title="Clic para ver historias en QA en ClickUp"
                  >
                    <div class="flex items-center justify-between">
                      <span class="text-cyan-300 text-[10px] font-bold uppercase tracking-wider">{{ k03.box3Title }}</span>
                      <ArrowUpRight class="h-3 w-3 text-[#00E5FF] opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                    <strong class="font-mono text-lg sm:text-xl text-[#00E5FF] block my-1">{{ k03.box3Value }}</strong>
                    <span class="text-[11px] text-cyan-300/80 block font-medium truncate">{{ k03.box3Sub }}</span>
                  </button>

                  <!-- Caja 4 — APROBADO -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Historias Certificadas en Estado Aprobado',
                      subtitle: `${k03.box4Value} — ${k03.box4Sub}`,
                      badge: 'HUs Aprobadas',
                      tasks: k03.box4Tasks
                    })"
                    class="group text-left rounded-xl bg-slate-900/90 border border-emerald-500/30 bg-emerald-500/5 p-2.5 sm:p-3 transition-all duration-200 hover:border-emerald-400 hover:bg-emerald-500/10 hover:shadow-[0_0_15px_rgba(16,185,129,0.2)] cursor-pointer relative"
                    title="Clic para ver historias aprobadas en ClickUp"
                  >
                    <div class="flex items-center justify-between">
                      <span class="text-emerald-300 text-[10px] font-bold uppercase tracking-wider">{{ k03.box4Title }}</span>
                      <ArrowUpRight class="h-3 w-3 text-emerald-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                    <strong class="font-mono text-lg sm:text-xl text-emerald-400 block my-1">{{ k03.box4Value }}</strong>
                    <span class="text-[11px] text-emerald-300/80 block font-medium truncate">{{ k03.box4Sub }}</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Resumen cuando KPI 03 está colapsado individualmente -->
            <div
              v-if="isKpiCardCollapsed('kpi-03')"
              class="flex items-center justify-between pt-2 border-t border-white/5 text-xs text-slate-400 font-mono"
            >
              <span class="truncate max-w-[400px]">Avance de Historias · {{ k03.subValueNote }}</span>
              <span class="text-blue-400 font-bold">{{ k03.headline }} {{ k03.headlineLabel }}</span>
            </div>
          </article>

          <!-- ================================================================
               KPI 04 • ESTADO DE REVISIÓN DE CÓDIGO
               ================================================================ -->
          <article
            v-if="kpiId === 'kpi-04'"
            draggable="true"
            class="relative w-full rounded-2xl border p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
            :class="[
              draggedKpiId === 'kpi-04' ? 'opacity-40 scale-[0.99]' : '',
              dragOverKpiId === 'kpi-04'
                ? 'ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF] bg-[#161922]'
                : 'border-white/10 bg-[#171a22]/90 shadow-md'
            ]"
            @dragstart="onKpiDragStart($event, 'kpi-04')"
            @dragover.prevent="onKpiDragOver('kpi-04')"
            @dragleave="onKpiDragLeave('kpi-04')"
            @drop.prevent="onKpiDrop('kpi-04')"
            @dragend="onKpiDragEnd"
          >
            <div v-show="!isKpiCardCollapsed('kpi-04')" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <!-- Columna Izquierda (4/12): Info Ejecutiva -->
              <div class="lg:col-span-4 space-y-2.5">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <span
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                    title="Arrastrar para mover y reordenar métrica"
                    draggable="true"
                    @dragstart.stop="onKpiDragStart($event, 'kpi-04')"
                  >
                    <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                  </span>
                  <!-- Botón Colapsador Individual de la tarjeta -->
                  <button
                    type="button"
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all cursor-pointer shrink-0"
                    :title="isKpiCardCollapsed('kpi-04') ? 'Expandir tarjeta' : 'Plegar tarjeta'"
                    @click.stop="toggleKpiCard('kpi-04')"
                  >
                    <ChevronDown
                      class="h-3.5 w-3.5 transition-transform duration-200"
                      :class="{ '-rotate-90': isKpiCardCollapsed('kpi-04') }"
                    />
                  </button>
                  <span class="rounded-md bg-cyan-500/10 border border-cyan-500/30 px-2.5 py-0.5 text-xs font-mono font-bold text-cyan-300 shadow-[0_0_10px_rgba(0,229,255,0.15)]">
                    KPI 04
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                    ● REVISIÓN TÉCNICA
                  </span>
                </div>

                <h3 class="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm">
                  Estado de Revisión de Código
                </h3>

                <p class="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                  Mide la cantidad de tareas que se encuentran en revisión de código o con PR aprobado a la espera de validación.
                </p>
              </div>

              <!-- Columna Central (3/12): Total en Revisión -->
              <div class="lg:col-span-3 space-y-3">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
                    Tareas en Revisión
                  </span>
                  <span class="rounded border px-2.5 py-0.5 font-bold text-xs shadow-sm" :class="k04.badgeClass">
                    {{ k04.badgeLabel }}
                  </span>
                </div>

                <button
                  type="button"
                  @click="openTaskModal({
                    title: 'Tareas en Revisión Técnica y PR Aprobado',
                    subtitle: `${k04.headline} tareas en pipeline de revisión`,
                    badge: 'Revisión Técnica',
                    tasks: k04.allReviewTasks
                  })"
                  class="group flex items-baseline gap-2.5 text-left cursor-pointer transition hover:opacity-80"
                  title="Clic para ver tareas en revisión en ClickUp"
                >
                  <span class="font-mono text-5xl font-black tracking-tight text-white drop-shadow group-hover:text-cyan-400 transition">
                    {{ k04.headline }}
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300 inline-flex items-center gap-1">
                    en revisión
                    <ArrowUpRight class="h-3 w-3 text-cyan-400 opacity-70 group-hover:opacity-100" />
                  </span>
                </button>

                <div class="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-2.5 text-xs flex items-center justify-between">
                  <span class="text-cyan-300 font-medium text-[11px] truncate">
                    {{ k04.subValueNote }}
                  </span>
                </div>
              </div>

              <!-- Columna Derecha (5/12): Desglose por Estado y Aprobador -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-700/80 bg-[#0e1218]/95 p-4 sm:p-5 space-y-3 shadow-xl backdrop-blur-md">
                <div class="flex items-center justify-between border-b border-white/10 pb-2 text-[11px] font-bold uppercase tracking-wider">
                  <span class="text-slate-200">Desglose de Revisión Técnica</span>
                  <span class="font-mono text-[#00E5FF]">{{ k04.rightBadge }}</span>
                </div>

                <div class="grid grid-cols-3 gap-2.5 text-center text-xs">
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas en Estado En Revisión',
                      subtitle: `${k04.inReviewCount} tareas aguardando revisión del dev/lead`,
                      badge: 'En Revisión',
                      tasks: k04.inReviewTasks
                    })"
                    class="group rounded-xl bg-slate-900/90 border border-slate-800 p-3 text-center cursor-pointer hover:border-slate-700 hover:bg-slate-800/50 transition"
                    title="Ver tareas en revisión en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-slate-400 text-[10px] block font-bold uppercase tracking-wider">EN REVISIÓN</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-slate-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-2xl text-white block my-1">{{ k04.inReviewCount }}</strong>
                    <span class="text-[11px] text-slate-300 block">Revisión activa</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas con PR Aprobado',
                      subtitle: `${k04.prApprovedCount} tareas aprobadas técnicamente, aguardan pase a QA`,
                      badge: 'PR Aprobado',
                      tasks: k04.prApprovedTasks
                    })"
                    class="group rounded-xl bg-cyan-500/10 border border-cyan-500/30 p-3 text-center cursor-pointer hover:border-cyan-400 hover:bg-cyan-500/20 transition"
                    title="Ver tareas con PR aprobado en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-cyan-300 text-[10px] block font-bold uppercase tracking-wider">PR APROBADO</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-[#00E5FF] opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-2xl text-[#00E5FF] block my-1">{{ k04.prApprovedCount }}</strong>
                    <span class="text-[11px] text-cyan-200 block font-medium">Aprobado revisor</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas con Aprobador MR Registrado',
                      subtitle: `${k04.withApproverCount} tareas con revisor explícito asignado`,
                      badge: 'Aprobador MR',
                      tasks: k04.withApproverTasks
                    })"
                    class="group rounded-xl bg-blue-500/10 border border-blue-500/30 p-3 text-center cursor-pointer hover:border-blue-400 hover:bg-blue-500/20 transition"
                    title="Ver tareas con aprobador en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-blue-300 text-[10px] block font-bold uppercase tracking-wider">CON APROBADOR</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-blue-300 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-2xl text-blue-300 block my-1">{{ k04.withApproverCount }}</strong>
                    <span class="text-[11px] text-blue-200 block font-medium">Revisor asignado</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Resumen cuando KPI 04 está colapsado individualmente -->
            <div
              v-if="isKpiCardCollapsed('kpi-04')"
              class="flex items-center justify-between pt-2 border-t border-white/5 text-xs text-slate-400 font-mono"
            >
              <span class="truncate max-w-[400px]">Revisión de Código · {{ k04.subValueNote }}</span>
              <span class="text-cyan-400 font-bold">{{ k04.headline }} en revisión</span>
            </div>
          </article>

          <!-- ================================================================
               KPI 05 • DISTRIBUCIÓN POR PLATAFORMA / ETIQUETA
               ================================================================ -->
          <article
            v-if="kpiId === 'kpi-05'"
            draggable="true"
            class="relative w-full rounded-2xl border p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
            :class="[
              draggedKpiId === 'kpi-05' ? 'opacity-40 scale-[0.99]' : '',
              dragOverKpiId === 'kpi-05'
                ? 'ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF] bg-[#161922]'
                : 'border-white/10 bg-[#171a22]/90 shadow-md'
            ]"
            @dragstart="onKpiDragStart($event, 'kpi-05')"
            @dragover.prevent="onKpiDragOver('kpi-05')"
            @dragleave="onKpiDragLeave('kpi-05')"
            @drop.prevent="onKpiDrop('kpi-05')"
            @dragend="onKpiDragEnd"
          >
            <div v-show="!isKpiCardCollapsed('kpi-05')" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <!-- Columna Izquierda (4/12): Info Ejecutiva -->
              <div class="lg:col-span-4 space-y-2.5">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <span
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                    title="Arrastrar para mover y reordenar métrica"
                    draggable="true"
                    @dragstart.stop="onKpiDragStart($event, 'kpi-05')"
                  >
                    <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                  </span>
                  <!-- Botón Colapsador Individual de la tarjeta -->
                  <button
                    type="button"
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all cursor-pointer shrink-0"
                    :title="isKpiCardCollapsed('kpi-05') ? 'Expandir tarjeta' : 'Plegar tarjeta'"
                    @click.stop="toggleKpiCard('kpi-05')"
                  >
                    <ChevronDown
                      class="h-3.5 w-3.5 transition-transform duration-200"
                      :class="{ '-rotate-90': isKpiCardCollapsed('kpi-05') }"
                    />
                  </button>
                  <span class="rounded-md bg-cyan-400/10 border border-cyan-400/30 px-2.5 py-0.5 text-xs font-mono font-bold text-cyan-300 shadow-[0_0_10px_rgba(0,229,255,0.15)]">
                    KPI 05
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                    ● CARGA POR PLATAFORMA
                  </span>
                </div>

                <h3 class="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm">
                  Distribución por Plataforma / Etiqueta
                </h3>

                <p class="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                  Muestra cómo se reparte la carga de trabajo del sprint según la plataforma o módulo etiquetado en ClickUp.
                </p>
              </div>

              <!-- Columna Central (3/12): Métricas Principales -->
              <div class="lg:col-span-3 space-y-3">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
                    COBERTURA DE ETIQUETAS
                  </span>
                  <span class="rounded-md border px-2.5 py-0.5 font-bold text-xs shadow-sm" :class="k05.badgeClass">
                    {{ k05.badgeLabel }}
                  </span>
                </div>

                <div class="flex items-baseline gap-2.5">
                  <span class="font-mono text-5xl font-black tracking-tight text-white drop-shadow-sm">
                    {{ k05.headline }}
                  </span>
                  <div>
                    <span class="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                      {{ k05.headlineLabel }}
                    </span>
                    <span class="text-[11px] text-slate-500 font-mono">
                      {{ k05.depsSubtitle }}
                    </span>
                  </div>
                </div>

                <div class="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-2.5 text-xs flex items-center justify-between">
                  <span class="text-cyan-300 font-medium text-[11px] truncate">
                    {{ k05.subValueNote }}
                  </span>
                </div>
              </div>

              <!-- Columna Derecha (5/12): Desglose por Plataformas -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-700/60 bg-gradient-to-b from-[#111622] to-[#0c0f17] p-4 sm:p-5 space-y-3 shadow-xl">
                <div class="flex items-center justify-between border-b border-white/10 pb-2">
                  <p class="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    Carga por Plataforma / Tags
                  </p>
                  <span class="text-[10px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded">
                    {{ k05.rightBadge }}
                  </span>
                </div>

                <div class="grid grid-cols-2 gap-2.5 text-xs">
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas de Plataforma Android',
                      subtitle: `${k05.androidCount} tareas etiquetadas con #android (${k05.androidPct}%)`,
                      badge: '#android',
                      tasks: k05.androidTasks
                    })"
                    class="flex items-center justify-between rounded-xl bg-[#0f1420] border border-slate-700/70 px-3.5 py-2.5 shadow-sm transition hover:border-[#BBF900]/50 cursor-pointer group"
                    title="Ver tareas de Android en ClickUp"
                  >
                    <span class="flex items-center gap-2 text-slate-200 font-mono text-xs font-semibold">
                      <span class="h-2 w-2 rounded-full bg-[#BBF900] shadow-[0_0_6px_rgba(187,249,0,0.6)]" />
                      #android
                    </span>
                    <div class="flex items-center gap-1.5">
                      <span class="font-mono font-bold text-[#BBF900] rounded-lg bg-[#BBF900]/10 border border-[#BBF900]/20 px-2 py-0.5 text-xs">
                        {{ k05.androidCount }} ({{ k05.androidPct }}%)
                      </span>
                      <ArrowUpRight class="h-3 w-3 text-[#BBF900] opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas de Plataforma iOS',
                      subtitle: `${k05.iosCount} tareas etiquetadas con #ios (${k05.iosPct}%)`,
                      badge: '#ios',
                      tasks: k05.iosTasks
                    })"
                    class="flex items-center justify-between rounded-xl bg-[#0f1420] border border-slate-700/70 px-3.5 py-2.5 shadow-sm transition hover:border-[#00E5FF]/50 cursor-pointer group"
                    title="Ver tareas de iOS en ClickUp"
                  >
                    <span class="flex items-center gap-2 text-slate-200 font-mono text-xs font-semibold">
                      <span class="h-2 w-2 rounded-full bg-[#00E5FF] shadow-[0_0_6px_rgba(0,229,255,0.6)]" />
                      #ios
                    </span>
                    <div class="flex items-center gap-1.5">
                      <span class="font-mono font-bold text-[#00E5FF] rounded-lg bg-[#00E5FF]/10 border border-[#00E5FF]/20 px-2 py-0.5 text-xs">
                        {{ k05.iosCount }} ({{ k05.iosPct }}%)
                      </span>
                      <ArrowUpRight class="h-3 w-3 text-[#00E5FF] opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas de Validación QA',
                      subtitle: `${k05.qaCount} tareas asociadas a #qa (${k05.qaPct}%)`,
                      badge: '#qa',
                      tasks: k05.qaTasks
                    })"
                    class="flex items-center justify-between rounded-xl bg-[#0f1420] border border-slate-700/70 px-3.5 py-2.5 shadow-sm transition hover:border-amber-400/50 cursor-pointer group"
                    title="Ver tareas de QA en ClickUp"
                  >
                    <span class="flex items-center gap-2 text-slate-200 font-mono text-xs font-semibold">
                      <span class="h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.6)]" />
                      #qa
                    </span>
                    <div class="flex items-center gap-1.5">
                      <span class="font-mono font-bold text-amber-400 rounded-lg bg-amber-400/10 border border-amber-400/20 px-2 py-0.5 text-xs">
                        {{ k05.qaCount }} ({{ k05.qaPct }}%)
                      </span>
                      <ArrowUpRight class="h-3 w-3 text-amber-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas de SAE / Backoffice / Otros',
                      subtitle: `${k05.saeCount} tareas asociadas a #sae (${k05.saePct}%)`,
                      badge: '#sae',
                      tasks: k05.saeTasks
                    })"
                    class="flex items-center justify-between rounded-xl bg-[#0f1420] border border-slate-700/70 px-3.5 py-2.5 shadow-sm transition hover:border-emerald-400/50 cursor-pointer group"
                    title="Ver tareas de SAE en ClickUp"
                  >
                    <span class="flex items-center gap-2 text-slate-200 font-mono text-xs font-semibold">
                      <span class="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.6)]" />
                      #sae
                    </span>
                    <div class="flex items-center gap-1.5">
                      <span class="font-mono font-bold text-emerald-400 rounded-lg bg-emerald-400/10 border border-emerald-400/20 px-2 py-0.5 text-xs">
                        {{ k05.saeCount }} ({{ k05.saePct }}%)
                      </span>
                      <ArrowUpRight class="h-3 w-3 text-emerald-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                  </button>
                </div>
              </div>
            </div>

            <!-- Resumen cuando KPI 05 está colapsado individualmente -->
            <div
              v-if="isKpiCardCollapsed('kpi-05')"
              class="flex items-center justify-between pt-2 border-t border-white/5 text-xs text-slate-400 font-mono"
            >
              <span class="truncate max-w-[400px]">Plataformas · {{ k05.subValueNote }}</span>
              <span class="text-cyan-400 font-bold">{{ k05.headline }} etiquetado</span>
            </div>
          </article>

          <!-- ================================================================
               KPI 06 • TAREAS DEVUELTAS POR QA (RECHAZADOS)
               ================================================================ -->
          <article
            v-if="kpiId === 'kpi-06'"
            draggable="true"
            class="relative w-full rounded-2xl border p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
            :class="[
              draggedKpiId === 'kpi-06' ? 'opacity-40 scale-[0.99]' : '',
              dragOverKpiId === 'kpi-06'
                ? 'ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF] bg-[#161922]'
                : 'border-white/10 bg-[#171a22]/90 shadow-md'
            ]"
            @dragstart="onKpiDragStart($event, 'kpi-06')"
            @dragover.prevent="onKpiDragOver('kpi-06')"
            @dragleave="onKpiDragLeave('kpi-06')"
            @drop.prevent="onKpiDrop('kpi-06')"
            @dragend="onKpiDragEnd"
          >
            <div v-show="!isKpiCardCollapsed('kpi-06')" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <!-- Columna Izquierda (4/12): Info Ejecutiva -->
              <div class="lg:col-span-4 space-y-2.5">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <span
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                    title="Arrastrar para mover y reordenar métrica"
                    draggable="true"
                    @dragstart.stop="onKpiDragStart($event, 'kpi-06')"
                  >
                    <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                  </span>
                  <!-- Botón Colapsador Individual de la tarjeta -->
                  <button
                    type="button"
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all cursor-pointer shrink-0"
                    :title="isKpiCardCollapsed('kpi-06') ? 'Expandir tarjeta' : 'Plegar tarjeta'"
                    @click.stop="toggleKpiCard('kpi-06')"
                  >
                    <ChevronDown
                      class="h-3.5 w-3.5 transition-transform duration-200"
                      :class="{ '-rotate-90': isKpiCardCollapsed('kpi-06') }"
                    />
                  </button>
                  <span class="rounded-md bg-rose-500/10 border border-rose-500/30 px-2.5 py-0.5 text-xs font-mono font-bold text-rose-400 shadow-[0_0_10px_rgba(244,63,94,0.15)]">
                    KPI 06
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                    ● CALIDAD Y RECHAZOS
                  </span>
                </div>

                <h3 class="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm">
                  Tareas Devueltas por QA (Rechazados)
                </h3>

                <p class="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                  Indica cuántas tareas están actualmente devueltas por el equipo de calidad (estado Rechazado) según su complejidad.
                </p>
              </div>

              <!-- Columna Central (3/12): Total Rechazados -->
              <div class="lg:col-span-3 space-y-3">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
                    TOTAL RECHAZADAS
                  </span>
                  <span class="rounded-md border px-2.5 py-0.5 font-bold text-xs shadow-sm" :class="k06.badgeClass">
                    {{ k06.badgeLabel }}
                  </span>
                </div>

                <button
                  type="button"
                  @click="openTaskModal({
                    title: 'Tareas Devueltas por QA (Rechazadas)',
                    subtitle: `${k06.headline} tareas en estado Rechazado`,
                    badge: 'Rechazadas QA',
                    tasks: k06.rejectedTasks
                  })"
                  class="group flex items-baseline gap-2.5 text-left cursor-pointer transition hover:opacity-80"
                  title="Clic para ver tareas devueltas en ClickUp"
                >
                  <span class="font-mono text-5xl font-black tracking-tight text-white drop-shadow-sm group-hover:text-rose-400 transition">
                    {{ k06.headline }}
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300 inline-flex items-center gap-1">
                    devueltas
                    <ArrowUpRight class="h-3 w-3 text-rose-400 opacity-70 group-hover:opacity-100" />
                  </span>
                </button>

                <div class="rounded-xl border border-rose-500/25 bg-rose-500/10 p-2.5 text-xs flex items-center justify-between">
                  <span class="text-rose-300 text-[11px] font-medium truncate">
                    {{ k06.subValueNote }}
                  </span>
                </div>
              </div>

              <!-- Columna Derecha (5/12): Desglose por Complejidad -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-700/60 bg-gradient-to-b from-[#111622] to-[#0c0f17] p-4 sm:p-5 space-y-3 shadow-xl">
                <div class="flex items-center justify-between border-b border-white/10 pb-2">
                  <p class="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    Rechazos por Complejidad
                  </p>
                  <span class="text-[10px] font-mono text-[#00E5FF] bg-[#00E5FF]/10 border border-[#00E5FF]/20 px-2 py-0.5 rounded">
                    {{ k06.rightBadge }}
                  </span>
                </div>

                <div class="grid grid-cols-4 gap-2.5 text-center text-xs">
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Rechazos de Complejidad Baja',
                      subtitle: `${k06.lowCount} tareas de baja complejidad devueltas`,
                      badge: 'Complejidad Baja',
                      tasks: k06.lowTasks
                    })"
                    class="rounded-xl bg-[#0f1420] border border-slate-700/70 p-2.5 sm:p-3 text-center shadow-sm transition hover:border-emerald-500/40 cursor-pointer group"
                    title="Ver tareas en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[10px] text-slate-400 block font-bold tracking-wider">BAJA</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-emerald-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-emerald-400 block my-1 font-bold">{{ k06.lowCount }}</strong>
                    <span class="text-[11px] text-emerald-400/80 block font-medium">Devueltas</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Rechazos de Complejidad Media',
                      subtitle: `${k06.medCount} tareas de media complejidad devueltas`,
                      badge: 'Complejidad Media',
                      tasks: k06.medTasks
                    })"
                    class="rounded-xl bg-[#0f1420] border border-slate-700/70 p-2.5 sm:p-3 text-center shadow-sm transition hover:border-amber-400/40 cursor-pointer group"
                    title="Ver tareas en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[10px] text-slate-400 block font-bold tracking-wider">MEDIA</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-amber-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-amber-400 block my-1 font-bold">{{ k06.medCount }}</strong>
                    <span class="text-[11px] text-amber-300 block font-medium">Devueltas</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Rechazos de Complejidad Alta',
                      subtitle: `${k06.highCount} tareas de alta complejidad devueltas`,
                      badge: 'Complejidad Alta',
                      tasks: k06.highTasks
                    })"
                    class="rounded-xl bg-[#0f1420] border border-slate-700/70 p-2.5 sm:p-3 text-center shadow-sm transition hover:border-rose-500/40 cursor-pointer group"
                    title="Ver tareas en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[10px] text-slate-400 block font-bold tracking-wider">ALTA</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-rose-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-rose-400 block my-1 font-bold">{{ k06.highCount }}</strong>
                    <span class="text-[11px] text-rose-300 block font-medium">Devueltas</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Rechazos sin Complejidad Definida',
                      subtitle: `${k06.unspecCount} tareas sin complejidad devueltas`,
                      badge: 'Sin definir',
                      tasks: k06.unspecTasks
                    })"
                    class="rounded-xl bg-[#0f1420] border border-slate-700/70 p-2.5 sm:p-3 text-center shadow-sm transition hover:border-slate-600 cursor-pointer group"
                    title="Ver tareas en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-[10px] text-slate-400 block font-bold tracking-wider">SIN DEFINIR</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-slate-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-slate-300 block my-1 font-bold">{{ k06.unspecCount }}</strong>
                    <span class="text-[11px] text-slate-400 block font-medium">Devueltas</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Resumen cuando KPI 06 está colapsado individualmente -->
            <div
              v-if="isKpiCardCollapsed('kpi-06')"
              class="flex items-center justify-between pt-2 border-t border-white/5 text-xs text-slate-400 font-mono"
            >
              <span class="truncate max-w-[400px]">Rechazos QA · {{ k06.subValueNote }}</span>
              <span class="text-rose-400 font-bold">{{ k06.headline }} devueltas</span>
            </div>
          </article>

          <!-- ================================================================
               KPI 07 • CARGA ACTUAL EN REVISIÓN Y QA
               ================================================================ -->
          <article
            v-if="kpiId === 'kpi-07'"
            draggable="true"
            class="relative w-full rounded-2xl border p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
            :class="[
              draggedKpiId === 'kpi-07' ? 'opacity-40 scale-[0.99]' : '',
              dragOverKpiId === 'kpi-07'
                ? 'ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF] bg-[#161922]'
                : 'border-white/10 bg-[#171a22]/90 shadow-md'
            ]"
            @dragstart="onKpiDragStart($event, 'kpi-07')"
            @dragover.prevent="onKpiDragOver('kpi-07')"
            @dragleave="onKpiDragLeave('kpi-07')"
            @drop.prevent="onKpiDrop('kpi-07')"
            @dragend="onKpiDragEnd"
          >
            <div v-show="!isKpiCardCollapsed('kpi-07')" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <!-- Columna Izquierda (4/12): Info Ejecutiva -->
              <div class="lg:col-span-4 space-y-2.5">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <span
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                    title="Arrastrar para mover y reordenar métrica"
                    draggable="true"
                    @dragstart.stop="onKpiDragStart($event, 'kpi-07')"
                  >
                    <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                  </span>
                  <!-- Botón Colapsador Individual de la tarjeta -->
                  <button
                    type="button"
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all cursor-pointer shrink-0"
                    :title="isKpiCardCollapsed('kpi-07') ? 'Expandir tarjeta' : 'Plegar tarjeta'"
                    @click.stop="toggleKpiCard('kpi-07')"
                  >
                    <ChevronDown
                      class="h-3.5 w-3.5 transition-transform duration-200"
                      :class="{ '-rotate-90': isKpiCardCollapsed('kpi-07') }"
                    />
                  </button>
                  <span class="rounded-md bg-[#BBF900]/10 border border-[#BBF900]/30 px-2.5 py-0.5 text-xs font-mono font-bold text-[#BBF900] shadow-[0_0_10px_rgba(187,249,0,0.12)]">
                    KPI 07
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                    ● EMBUDO DE VALIDACIÓN
                  </span>
                </div>

                <h3 class="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm">
                  Carga Actual en Revisión y QA
                </h3>

                <p class="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                  Muestra el volumen de tareas que ya salieron de desarrollo y están en revisión técnica o pruebas de QA antes de ser aprobadas.
                </p>
              </div>

              <!-- Columna Central (3/12): Total en Validación -->
              <div class="lg:col-span-3 space-y-3">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
                    EN PROCESO DE CERTIFICACIÓN
                  </span>
                  <span class="rounded-md border px-2.5 py-0.5 font-bold text-xs shadow-sm" :class="k07.badgeClass">
                    {{ k07.badgeLabel }}
                  </span>
                </div>

                <button
                  type="button"
                  @click="openTaskModal({
                    title: 'Tareas en Validación (Revisión y QA)',
                    subtitle: `${k07.headline} tickets activos en validación`,
                    badge: 'Embudo de Validación',
                    tasks: k07.allValidationTasks
                  })"
                  class="group flex items-baseline gap-2.5 text-left cursor-pointer transition hover:opacity-80"
                  title="Clic para ver tareas en validación en ClickUp"
                >
                  <span class="font-mono text-5xl font-black tracking-tight text-white drop-shadow-sm group-hover:text-cyan-400 transition">
                    {{ k07.headline }}
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300 inline-flex items-center gap-1">
                    en validación
                    <ArrowUpRight class="h-3 w-3 text-cyan-400 opacity-70 group-hover:opacity-100" />
                  </span>
                </button>

                <div class="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-2.5 text-xs flex items-center justify-between shadow-inner">
                  <span class="text-cyan-300 text-[11px] truncate font-medium">
                    {{ k07.subValueNote }}
                  </span>
                </div>
              </div>

              <!-- Columna Derecha (5/12): Etapas Lineales del Embudo -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-700/60 bg-gradient-to-b from-[#111622] to-[#0c0f17] p-4 sm:p-5 space-y-3 shadow-xl">
                <div class="flex items-center justify-between border-b border-white/10 pb-2">
                  <p class="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    Pipeline de Validación por Etapa
                  </p>
                  <span class="text-[10px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded">
                    {{ k07.rightBadge }}
                  </span>
                </div>

                <div class="space-y-2.5 text-xs">
                  <!-- Etapa 1: En Revisión Técnica -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas en Revisión Técnica (EN REVISIÓN)',
                      subtitle: `${k07.stage1Count} tickets en revisión técnica`,
                      badge: 'En Revisión',
                      tasks: k07.stage1Tasks
                    })"
                    class="w-full flex items-center justify-between rounded-xl bg-[#0f1420] border border-slate-700/70 px-3.5 py-2.5 shadow-sm transition hover:border-sky-400/50 cursor-pointer text-left group"
                    title="Ver tickets en revisión técnica en ClickUp"
                  >
                    <div>
                      <span class="flex items-center gap-2 text-slate-200 text-xs font-semibold">
                        <span class="h-2 w-2 rounded-full bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.6)]" />
                        En Revisión Técnica (EN REVISIÓN)
                      </span>
                      <span class="text-[10px] text-slate-400 block mt-0.5 ml-4">Esperando revisión dev / lead</span>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <span class="font-mono font-bold text-sky-400 rounded-lg bg-sky-400/10 border border-sky-400/20 px-2.5 py-0.5 text-xs">
                        {{ k07.stage1Count }} tickets ({{ k07.stage1Pct }}%)
                      </span>
                      <ArrowUpRight class="h-3 w-3 text-sky-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                  </button>

                  <!-- Etapa 2: Con PR Aprobado -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas con PR Aprobado (PR APROBADO)',
                      subtitle: `${k07.stage2Count} tickets con PR aprobado por revisor`,
                      badge: 'PR Aprobado',
                      tasks: k07.stage2Tasks
                    })"
                    class="w-full flex items-center justify-between rounded-xl bg-[#0f1420] border border-slate-700/70 px-3.5 py-2.5 shadow-sm transition hover:border-blue-400/50 cursor-pointer text-left group"
                    title="Ver tickets con PR aprobado en ClickUp"
                  >
                    <div>
                      <span class="flex items-center gap-2 text-slate-200 text-xs font-semibold">
                        <span class="h-2 w-2 rounded-full bg-blue-400 shadow-[0_0_6px_rgba(96,165,250,0.6)]" />
                        Con PR Aprobado (PR APROBADO)
                      </span>
                      <span class="text-[10px] text-slate-400 block mt-0.5 ml-4">Aprobadas por revisor, aguardan pase QA</span>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <span class="font-mono font-bold text-blue-400 rounded-lg bg-blue-400/10 border border-blue-400/20 px-2.5 py-0.5 text-xs">
                        {{ k07.stage2Count }} tickets ({{ k07.stage2Pct }}%)
                      </span>
                      <ArrowUpRight class="h-3 w-3 text-blue-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                  </button>

                  <!-- Etapa 3: En Pruebas QA -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas en Pruebas QA (LISTO PARA QA / EN QA)',
                      subtitle: `${k07.stage3Count} tickets en cola o en pruebas de calidad`,
                      badge: 'Pruebas QA',
                      tasks: k07.stage3Tasks
                    })"
                    class="w-full flex items-center justify-between rounded-xl bg-[#0f1420] border border-slate-700/70 px-3.5 py-2.5 shadow-sm transition hover:border-[#00E5FF]/50 cursor-pointer text-left group"
                    title="Ver tickets en QA en ClickUp"
                  >
                    <div>
                      <span class="flex items-center gap-2 text-slate-200 text-xs font-semibold">
                        <span class="h-2 w-2 rounded-full bg-[#00E5FF] shadow-[0_0_6px_rgba(0,229,255,0.6)]" />
                        En Pruebas QA (LISTO PARA QA / EN QA)
                      </span>
                      <span class="text-[10px] text-slate-400 block mt-0.5 ml-4">{{ k07.stage3Sub }}</span>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <span class="font-mono font-bold text-[#00E5FF] rounded-lg bg-[#00E5FF]/10 border border-[#00E5FF]/20 px-2.5 py-0.5 text-xs">
                        {{ k07.stage3Count }} tickets ({{ k07.stage3Pct }}%)
                      </span>
                      <ArrowUpRight class="h-3 w-3 text-[#00E5FF] opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>
                  </button>
                </div>
              </div>
            </div>

            <!-- Resumen cuando KPI 07 está colapsado individualmente -->
            <div
              v-if="isKpiCardCollapsed('kpi-07')"
              class="flex items-center justify-between pt-2 border-t border-white/5 text-xs text-slate-400 font-mono"
            >
              <span class="truncate max-w-[400px]">Carga en Validación · {{ k07.subValueNote }}</span>
              <span class="text-cyan-400 font-bold">{{ k07.headline }} tickets</span>
            </div>
          </article>

          <!-- ================================================================
               KPI 08 • TIEMPO DE ESPERA ANTES DE INICIAR
               ================================================================ -->
          <article
            v-if="kpiId === 'kpi-08'"
            draggable="true"
            class="relative w-full rounded-2xl border p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
            :class="[
              draggedKpiId === 'kpi-08' ? 'opacity-40 scale-[0.99]' : '',
              dragOverKpiId === 'kpi-08'
                ? 'ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF] bg-[#161922]'
                : 'border-white/10 bg-[#171a22]/90 shadow-md'
            ]"
            @dragstart="onKpiDragStart($event, 'kpi-08')"
            @dragover.prevent="onKpiDragOver('kpi-08')"
            @dragleave="onKpiDragLeave('kpi-08')"
            @drop.prevent="onKpiDrop('kpi-08')"
            @dragend="onKpiDragEnd"
          >
            <div v-show="!isKpiCardCollapsed('kpi-08')" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <!-- Columna Izquierda (4/12): Info Ejecutiva -->
              <div class="lg:col-span-4 space-y-2.5">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <span
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                    title="Arrastrar para mover y reordenar métrica"
                    draggable="true"
                    @dragstart.stop="onKpiDragStart($event, 'kpi-08')"
                  >
                    <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                  </span>
                  <!-- Botón Colapsador Individual de la tarjeta -->
                  <button
                    type="button"
                    class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all cursor-pointer shrink-0"
                    :title="isKpiCardCollapsed('kpi-08') ? 'Expandir tarjeta' : 'Plegar tarjeta'"
                    @click.stop="toggleKpiCard('kpi-08')"
                  >
                    <ChevronDown
                      class="h-3.5 w-3.5 transition-transform duration-200"
                      :class="{ '-rotate-90': isKpiCardCollapsed('kpi-08') }"
                    />
                  </button>
                  <span class="rounded-md bg-[#00E5FF]/10 border border-[#00E5FF]/30 px-2.5 py-0.5 text-xs font-mono font-bold text-[#00E5FF] shadow-[0_0_10px_rgba(0,229,255,0.15)]">
                    KPI 08
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                    ● COLA ANTES DE DESARROLLO
                  </span>
                </div>

                <h3 class="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm">
                  Tiempo de Espera antes de Iniciar
                </h3>

                <p class="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                  Mide el promedio de días que pasa una tarea desde que se crea en ClickUp hasta que el equipo inicia su desarrollo.
                </p>
              </div>

              <!-- Columna Central (3/12): Tiempo en Cola -->
              <div class="lg:col-span-3 space-y-3">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
                    TIEMPO DE ESPERA
                  </span>
                  <span class="rounded-md border px-2.5 py-0.5 font-bold text-xs shadow-sm" :class="k08.badgeClass">
                    {{ k08.badgeLabel }}
                  </span>
                </div>

                <button
                  type="button"
                  @click="openTaskModal({
                    title: 'Tareas del Sprint analizadas por Tiempo de Espera',
                    subtitle: `${k08.headline} ${k08.headlineUnit} (${k08.rightBadge})`,
                    badge: 'KPI 08 Espera',
                    tasks: k08.allTasks
                  })"
                  class="group flex items-baseline gap-2.5 text-left cursor-pointer transition hover:opacity-80"
                  title="Clic para ver tareas analizadas en ClickUp"
                >
                  <span class="font-mono text-5xl font-black tracking-tight text-white drop-shadow-sm group-hover:text-cyan-400 transition">
                    {{ k08.headline }}
                  </span>
                  <span class="text-xs font-semibold text-slate-400 uppercase tracking-wider block inline-flex items-center gap-1">
                    {{ k08.headlineUnit }}
                    <ArrowUpRight class="h-3 w-3 text-cyan-400 opacity-70 group-hover:opacity-100" />
                  </span>
                </button>

                <div class="rounded-xl border border-[#00E5FF]/25 bg-[#00E5FF]/10 p-2.5 text-xs flex items-center justify-between shadow-inner">
                  <span class="text-[#00E5FF] font-medium text-[11px] truncate">
                    {{ k08.subValueNote }}
                  </span>
                </div>
              </div>

              <!-- Columna Derecha (5/12): Clasificación por Prioridad de ClickUp -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-700/60 bg-gradient-to-b from-[#111622] to-[#0c0f17] p-4 sm:p-5 space-y-3 shadow-xl">
                <div class="flex items-center justify-between border-b border-white/10 pb-2">
                  <p class="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    Carga por Prioridad de Tareas
                  </p>
                  <span class="text-[10px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded">
                    {{ k08.rightBadge }}
                  </span>
                </div>

                <div class="grid grid-cols-4 gap-2.5 text-center text-xs">
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas con Prioridad Urgente',
                      subtitle: `${k08.urgenteCount} tareas con prioridad Urgente`,
                      badge: 'Urgente',
                      tasks: k08.urgenteTasks
                    })"
                    class="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2.5 text-center shadow-sm transition hover:border-rose-500/60 cursor-pointer group"
                    title="Ver tareas urgentes en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-rose-300 text-[10px] block font-bold uppercase tracking-wider">URGENTE</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-rose-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-rose-400 block my-1 font-bold">{{ k08.urgenteCount }}</strong>
                    <span class="text-[10px] text-rose-300/80 block">Prioritarias</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas con Prioridad Alta',
                      subtitle: `${k08.altaCount} tareas con prioridad Alta`,
                      badge: 'Alta',
                      tasks: k08.altaTasks
                    })"
                    class="rounded-xl bg-amber-500/10 border border-amber-500/30 p-2.5 text-center shadow-sm transition hover:border-amber-500/60 cursor-pointer group"
                    title="Ver tareas con prioridad alta en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-amber-300 text-[10px] block font-bold uppercase tracking-wider">ALTA</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-amber-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-amber-400 block my-1 font-bold">{{ k08.altaCount }}</strong>
                    <span class="text-[10px] text-amber-300/80 block">Importantes</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas con Prioridad Normal',
                      subtitle: `${k08.normalCount} tareas con prioridad Normal`,
                      badge: 'Normal',
                      tasks: k08.normalTasks
                    })"
                    class="rounded-xl bg-[#0f1420] border border-slate-700/70 p-2.5 text-center shadow-sm transition hover:border-slate-500 cursor-pointer group"
                    title="Ver tareas normales en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-slate-300 text-[10px] block font-bold uppercase tracking-wider">NORMAL</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-slate-300 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-slate-200 block my-1 font-bold">{{ k08.normalCount }}</strong>
                    <span class="text-[10px] text-slate-400 block">Estándar</span>
                  </button>

                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas Sin Prioridad Declarada',
                      subtitle: `${k08.sinPrioridadCount} tareas sin prioridad explícita`,
                      badge: 'Sin Prioridad',
                      tasks: k08.sinPrioridadTasks
                    })"
                    class="rounded-xl bg-[#0f1420] border border-slate-700/70 p-2.5 text-center shadow-sm transition hover:border-slate-600 cursor-pointer group"
                    title="Ver tareas sin prioridad en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-slate-400 text-[10px] block font-bold uppercase tracking-wider">SIN PRIOR.</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-slate-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-slate-400 block my-1 font-bold">{{ k08.sinPrioridadCount }}</strong>
                    <span class="text-[10px] text-slate-500 block">No definida</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Resumen cuando KPI 08 está colapsado individualmente -->
            <div
              v-if="isKpiCardCollapsed('kpi-08')"
              class="flex items-center justify-between pt-2 border-t border-white/5 text-xs text-slate-400 font-mono"
            >
              <span class="truncate max-w-[400px]">Tiempo de Espera · {{ k08.subValueNote }}</span>
              <span class="text-cyan-400 font-bold">{{ k08.headline }} {{ k08.headlineUnit }}</span>
            </div>
          </article>

          <!-- ================================================================
               KPI 09 • DATA INCONCLUSA / INCONGRUENCIAS CLICKUP
               ================================================================ -->
          <article
            v-if="kpiId === 'kpi-09'"
            draggable="true"
            class="relative w-full rounded-2xl border p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
            :class="[
              draggedKpiId === 'kpi-09' ? 'opacity-40 scale-[0.99]' : '',
              dragOverKpiId === 'kpi-09'
                ? 'ring-2 ring-amber-400 shadow-[0_0_30px_rgba(245,158,11,0.4)] border-amber-400 bg-[#161922]'
                : (k09.totalIncongruent > 0
                    ? 'border-amber-500/30 bg-[#171a22]/90 shadow-md'
                    : 'border-white/10 bg-[#171a22]/90 shadow-md')
            ]"
            @dragstart="onKpiDragStart($event, 'kpi-09')"
            @dragover.prevent="onKpiDragOver('kpi-09')"
            @dragleave="onKpiDragLeave('kpi-09')"
            @drop.prevent="onKpiDrop('kpi-09')"
            @dragend="onKpiDragEnd"
          >
            <div class="flex items-center justify-between mb-4 pb-2 border-b border-white/5">
              <div class="flex items-center gap-2.5 flex-wrap">
                <!-- Botón de Arrastre Drag & Drop del lado izquierdo -->
                <span
                  class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-amber-400 hover:border-amber-400/60 hover:bg-amber-400/10 cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                  title="Arrastrar para mover y reordenar métrica"
                  draggable="true"
                  @dragstart.stop="onKpiDragStart($event, 'kpi-09')"
                >
                  <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                </span>

                <!-- Botón Colapsador Individual de la tarjeta -->
                <button
                  type="button"
                  class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.3)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all cursor-pointer shrink-0"
                  :title="isKpiCardCollapsed('kpi-09') ? 'Expandir tarjeta' : 'Plegar tarjeta'"
                  @click.stop="toggleKpiCard('kpi-09')"
                >
                  <ChevronDown
                    class="h-3.5 w-3.5 transition-transform duration-200"
                    :class="{ '-rotate-90': isKpiCardCollapsed('kpi-09') }"
                  />
                </button>

                <span class="rounded-md bg-amber-500/10 border border-amber-500/30 px-2.5 py-0.5 text-xs font-mono font-bold text-amber-400 shadow-[0_0_10px_rgba(245,158,11,0.15)]">
                  KPI 09
                </span>
                <span class="text-xs font-bold uppercase tracking-wider text-slate-300">
                  ● HIGIENE Y CONTROL CLICKUP
                </span>
              </div>

              <span class="text-[11px] font-mono text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2.5 py-0.5 rounded-full">
                {{ k09.rightHeaderBadge }}
              </span>
            </div>

            <div v-show="!isKpiCardCollapsed('kpi-09')" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <!-- Columna Izquierda (4/12): Info Ejecutiva -->
              <div class="lg:col-span-4 space-y-2.5">
                <h3 class="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug drop-shadow-sm">
                  Data Inconclusa / Incongruencias ClickUp
                </h3>

                <p class="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                  Identifica tareas exportadas que no pertenecen legítimamente al Sprint actual (archivadas, sin sprint asignado, de otros ciclos o huérfanas) para corregir su ubicación en ClickUp.
                </p>
              </div>

              <!-- Columna Central (3/12): Total Incongruencias -->
              <div class="lg:col-span-3 space-y-3">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
                    ESTADO DE HIGIENE
                  </span>
                  <span class="rounded border px-2.5 py-0.5 font-bold text-xs shadow-sm" :class="k09.badgeClass">
                    {{ k09.badgeLabel }}
                  </span>
                </div>

                <button
                  type="button"
                  @click="openTaskModal({
                    title: 'Tareas con Incongruencia en ClickUp (Para Corrección)',
                    subtitle: `${k09.headline} tareas detectadas fuera del alcance del sprint`,
                    badge: 'KPI 09 Incongruencias',
                    tasks: k09.allTasks
                  })"
                  class="group flex items-baseline gap-2.5 text-left cursor-pointer transition hover:opacity-80"
                  title="Clic para ver detalle de tareas a corregir en ClickUp"
                >
                  <span
                    class="font-mono text-5xl font-black tracking-tight drop-shadow-sm transition"
                    :class="k09.totalIncongruent > 0 ? 'text-amber-400 group-hover:text-amber-300' : 'text-emerald-400 group-hover:text-emerald-300'"
                  >
                    {{ k09.headline }}
                  </span>
                  <span class="text-xs font-bold uppercase tracking-wider text-slate-300 inline-flex items-center gap-1">
                    {{ k09.headlineLabel }}
                    <ArrowUpRight class="h-3 w-3 text-amber-400 opacity-70 group-hover:opacity-100" />
                  </span>
                </button>

                <div
                  class="rounded-xl border p-2.5 text-xs flex items-center justify-between shadow-inner"
                  :class="k09.totalIncongruent > 0 ? 'border-amber-500/30 bg-amber-500/10' : 'border-emerald-500/30 bg-emerald-500/10'"
                >
                  <span
                    class="text-[11px] truncate font-medium font-mono"
                    :class="k09.totalIncongruent > 0 ? 'text-amber-300' : 'text-emerald-300'"
                  >
                    {{ k09.subValueNote }}
                  </span>
                </div>
              </div>

              <!-- Columna Derecha (5/12): Desglose por Causa -->
              <div class="lg:col-span-5 rounded-2xl border border-slate-700/60 bg-gradient-to-b from-[#111622] to-[#0c0f17] p-4 sm:p-5 space-y-3 shadow-xl">
                <div class="flex items-center justify-between border-b border-white/10 pb-2">
                  <p class="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    Desglose por Causa Detectada
                  </p>
                  <span class="text-[10px] font-mono text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded">
                    {{ k09.rateText }} del total CSV
                  </span>
                </div>

                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center text-xs">
                  <!-- 1. Sin Sprint -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas Sin Sprint Asignado',
                      subtitle: `${k09.sinSprintCount} tareas sin valor en columna Sprints`,
                      badge: 'Sin Sprint',
                      tasks: k09.sinSprintTasks
                    })"
                    class="rounded-xl bg-amber-500/10 border border-amber-500/30 p-2.5 text-center shadow-sm transition hover:border-amber-500/60 cursor-pointer group"
                    title="Ver tareas sin sprint en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-amber-300 text-[10px] block font-bold uppercase tracking-wider truncate">SIN SPRINT</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-amber-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-amber-400 block my-1 font-bold">{{ k09.sinSprintCount }}</strong>
                    <span class="text-[10px] text-amber-300/80 block">Por asignar</span>
                  </button>

                  <!-- 2. Subtareas Huérfanas -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Subtareas Huérfanas (Padre ausente o fuera de sprint)',
                      subtitle: `${k09.huerfanasCount} subtareas sin enlace a historia del sprint`,
                      badge: 'Huérfanas',
                      tasks: k09.huerfanasTasks
                    })"
                    class="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2.5 text-center shadow-sm transition hover:border-rose-500/60 cursor-pointer group"
                    title="Ver subtareas huérfanas en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-rose-300 text-[10px] block font-bold uppercase tracking-wider truncate">HUÉRFANAS</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-rose-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-rose-400 block my-1 font-bold">{{ k09.huerfanasCount }}</strong>
                    <span class="text-[10px] text-rose-300/80 block">Sin padre</span>
                  </button>

                  <!-- 3. De Otro Sprint -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas con Otro Sprint Asignado',
                      subtitle: `${k09.otroSprintCount} tareas que pertenecen explícitamente a otro sprint`,
                      badge: 'Otro Sprint',
                      tasks: k09.otroSprintTasks
                    })"
                    class="rounded-xl bg-[#0f1420] border border-slate-700/70 p-2.5 text-center shadow-sm transition hover:border-slate-500 cursor-pointer group"
                    title="Ver tareas de otro sprint en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-slate-300 text-[10px] block font-bold uppercase tracking-wider truncate">OTRO SPRINT</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-slate-300 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-slate-200 block my-1 font-bold">{{ k09.otroSprintCount }}</strong>
                    <span class="text-[10px] text-slate-400 block">Otro ciclo</span>
                  </button>

                  <!-- 4. Archivadas -->
                  <button
                    type="button"
                    @click="openTaskModal({
                      title: 'Tareas Archivadas en ClickUp',
                      subtitle: `${k09.archivadasCount} tareas marcadas como Archivadas en la exportación`,
                      badge: 'Archivadas',
                      tasks: k09.archivadasTasks
                    })"
                    class="rounded-xl bg-[#0f1420] border border-slate-700/70 p-2.5 text-center shadow-sm transition hover:border-slate-600 cursor-pointer group"
                    title="Ver tareas archivadas en ClickUp"
                  >
                    <div class="flex items-center justify-center gap-0.5">
                      <span class="text-slate-400 text-[10px] block font-bold uppercase tracking-wider truncate">ARCHIVADAS</span>
                      <ArrowUpRight class="h-2.5 w-2.5 text-slate-400 opacity-60 group-hover:opacity-100" />
                    </div>
                    <strong class="font-mono text-xl sm:text-2xl text-slate-400 block my-1 font-bold">{{ k09.archivadasCount }}</strong>
                    <span class="text-[10px] text-slate-500 block">Inactivas</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Resumen cuando KPI 09 está colapsado individualmente -->
            <div
              v-if="isKpiCardCollapsed('kpi-09')"
              class="flex items-center justify-between pt-2 border-t border-white/5 text-xs text-slate-400 font-mono"
            >
              <span class="truncate max-w-[400px]">Data Inconclusa / Incongruencias ClickUp · {{ k09.subValueNote }}</span>
              <span class="font-bold" :class="k09.totalIncongruent > 0 ? 'text-amber-400' : 'text-emerald-400'">
                {{ k09.headline }} {{ k09.headlineLabel }} ({{ k09.rateText }})
              </span>
            </div>
          </article>
        </template>
      </div>
    </div>
  </div>

        <!-- ================================================================== -->
        <!-- CAJA COLAPSABLE Y ARRASTRABLE: DETALLE DE INCONGRUENCIAS DEL SPRINT -->
        <!-- ================================================================== -->
        <section
          v-if="k09.totalIncongruent > 0"
          class="rounded-2xl border border-amber-500/30 bg-[#161a23]/95 backdrop-blur-xl shadow-2xl transition-all duration-300 overflow-hidden"
        >
          <!-- Cabecera de la Caja -->
          <div class="flex items-center justify-between p-4 sm:p-5 border-b border-white/10 bg-amber-500/[0.04]">
            <div class="flex items-center gap-3">
              <!-- Manija Drag & Drop -->
              <span
                class="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-white/10 bg-white/[0.04] text-slate-400 hover:text-amber-400 hover:border-amber-400/60 hover:bg-amber-400/10 cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                title="Arrastrar caja de incongruencias"
              >
                <GripVertical class="h-4 w-4 stroke-[2.2] pointer-events-none" />
              </span>

              <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.2)]">
                <AlertCircle class="h-5 w-5" />
              </span>

              <div>
                <h3 class="text-base sm:text-lg font-black text-white flex items-center gap-2 flex-wrap">
                  <span>Detalle de Incongruencias del Sprint (Para corrección en ClickUp)</span>
                  <span class="rounded-full px-2.5 py-0.5 text-xs font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                    {{ k09.totalIncongruent }} {{ k09.totalIncongruent === 1 ? 'tarea detectada' : 'tareas detectadas' }}
                  </span>
                </h3>
                <p class="text-xs text-slate-300 mt-0.5">
                  Tareas exportadas que no pertenecen al sprint actual o están desvinculadas. Usa la ruta para corregirlas en ClickUp.
                </p>
              </div>
            </div>

            <div class="flex items-center gap-3">
              <button
                type="button"
                @click="toggleIncongruencesBox"
                class="flex h-8 w-8 items-center justify-center rounded-lg border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.35)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] hover:text-white transition-all duration-300 cursor-pointer"
                :title="isIncongruencesBoxOpen ? 'Colapsar caja' : 'Expandir caja'"
              >
                <ChevronDown
                  class="h-4 w-4 transition-transform duration-300"
                  :class="{ 'rotate-180 border-[#00E5FF] text-white shadow-[0_0_16px_rgba(0,229,255,0.6)]': isIncongruencesBoxOpen }"
                />
              </button>
            </div>
          </div>

          <!-- Contenido Colapsable: Tabla con Task ID, Task Name, Assignee, clickupPath y Motivo -->
          <div v-show="isIncongruencesBoxOpen" class="p-4 sm:p-5 space-y-4">
            <div class="overflow-x-auto rounded-xl border border-white/10 bg-black/40">
              <table class="w-full text-left text-xs font-mono border-collapse">
                <thead>
                  <tr class="border-b border-white/10 bg-[#12151d] text-[10px] uppercase tracking-wider text-slate-400">
                    <th class="p-3 w-[120px]">Task ID</th>
                    <th class="p-3">Nombre de la Tarea / ClickUp</th>
                    <th class="p-3 w-[160px]">Asignado</th>
                    <th class="p-3 w-[200px]">Causa / Incongruencia</th>
                    <th class="p-3">Ruta en ClickUp (Space ➔ Folder ➔ List)</th>
                    <th class="p-3 text-right w-[90px]">Acción</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5">
                  <tr
                    v-for="(task, idx) in k09.allTasks"
                    :key="task['Task ID'] || task.id || idx"
                    class="hover:bg-white/[0.03] transition-colors"
                  >
                    <!-- Task ID -->
                    <td class="p-3 whitespace-nowrap">
                      <a
                        :href="getTaskClickUpUrl(task)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-amber-400 hover:underline font-bold inline-flex items-center gap-1"
                      >
                        <span>#{{ task['Task ID'] || task.id || 'N/A' }}</span>
                        <ExternalLink class="h-3 w-3 opacity-70" />
                      </a>
                    </td>

                    <!-- Task Name -->
                    <td class="p-3 font-sans text-slate-200 font-medium">
                      {{ task['Task Name'] || task.name || 'Sin título' }}
                    </td>

                    <!-- Assignee -->
                    <td class="p-3 whitespace-nowrap text-slate-300">
                      {{ getTaskAssignee(task) }}
                    </td>

                    <!-- Incongruence Label -->
                    <td class="p-3 whitespace-nowrap">
                      <span class="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold border border-amber-500/40 bg-amber-500/10 text-amber-300">
                        <span>⚠️ {{ task.incongruenceLabel || 'Inconclusa' }}</span>
                      </span>
                    </td>

                    <!-- clickupPath -->
                    <td class="p-3 text-slate-400 text-[11px]">
                      <span class="inline-flex items-center gap-1">
                        <span>📍</span>
                        <span class="text-cyan-300/90 font-medium">{{ task.clickupPath || 'ClickUp' }}</span>
                      </span>
                    </td>

                    <!-- Link ClickUp -->
                    <td class="p-3 text-right whitespace-nowrap">
                      <a
                        :href="getTaskClickUpUrl(task)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 text-[11px] rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-slate-300 hover:text-white hover:border-amber-400/50 hover:bg-amber-400/10 transition"
                      >
                        <span>Corregir</span>
                        <ArrowUpRight class="h-3 w-3" />
                      </a>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <!-- ========================================================== -->
        <!-- SECCIÓN INFERIOR: CONTENEDORES COLAPSABLES (DROPDOWNS / ACORDEONES) -->
        <!-- ========================================================== -->
        <section class="mt-8 pt-8 border-t border-white/10 space-y-6">
          <!-- Encabezado Divisor de Sección Inferior -->
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-2">
            <div class="space-y-1.5">
              <!-- Migas secundarias de sección -->
              <div class="flex items-center gap-2 text-xs font-mono text-slate-400 flex-wrap">
                <span>Hub Ejecutivo de Proyectos</span>
                <span>&gt;</span>
                <span class="text-white">{{ currentProject.name }}</span>
                <span>&gt;</span>
                <span class="text-cyan-400">{{ currentSprintName }}</span>
                <span>&gt;</span>
                <span class="text-[#BBF900]">Rendimiento y Trazabilidad</span>
              </div>

              <!-- Título grande y badge -->
              <div class="flex items-center gap-3 flex-wrap pt-1">
                <h2 class="text-xl sm:text-2xl font-black tracking-tight text-white">
                  Detalle de Sprint: Rendimiento, Carga de Equipo y Trazabilidad
                </h2>
                <span class="inline-flex items-center gap-1.5 rounded-full border border-[#BBF900]/40 bg-[#BBF900]/10 px-3 py-1 text-xs font-mono font-bold text-[#BBF900] shadow-[0_0_12px_rgba(187,249,0,0.25)]">
                  <span class="h-2 w-2 rounded-full bg-[#BBF900] animate-pulse" />
                  {{ currentSprintDateBadge }}
                </span>
              </div>
            </div>
          </div>

          <!-- ================================================================== -->
          <!-- 1. DROPDOWN 1 — "Detalles en Gráficos" -->
          <!--    Dashboard Ejecutivo Bento Grid con vue3-apexcharts -->
          <!-- ================================================================== -->
          <!-- Cabecera, acordeón CSS Grid y Bento Grid viven dentro del subcomponente -->
          <SprintChartsDropdownSection
            v-model:isOpen="isChartsDropdownOpen"
            :rows="activeSprintRows"
            :has-real-data="hasRealSprintCsv"
            :is-demo-active="isDemoDataActive"
            :squad-label="currentProject.name"
            :sprint-name="currentSprintName"
            :sprint-id="sprintId"
          />

          <!-- ================================================================== -->
          <!-- 2. DROPDOWN 2 — "👥 Detalle y Carga de Trabajo por Desarrollador (Clic para desplegar ▼)" -->
          <!--    Fichas con porcentajes de entrega, horas, complejidad y modal individual -->
          <!-- ================================================================== -->
          <div class="rounded-2xl border border-white/10 bg-[#111319]/90 backdrop-blur-xl shadow-2xl transition-all duration-300 overflow-hidden">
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
                    Fichas individuales por desarrollador con entrega porcentual, horas, asignación y modal de auditoría
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-3 shrink-0">
                <span class="hidden sm:inline-flex text-xs font-mono font-bold px-3 py-1 rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-300">
                  Equipo Activo
                </span>
                <div
                  class="flex h-8 w-8 items-center justify-center rounded-lg border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.35)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] transition-all duration-300"
                  :class="{ 'rotate-180 border-[#00E5FF] text-white shadow-[0_0_16px_rgba(0,229,255,0.6)]': isDevelopersDropdownOpen }"
                >
                  <ChevronDown class="h-4 w-4" />
                </div>
              </div>
            </button>

            <!-- Contenido Colapsable del Dropdown Desarrolladores -->
            <div v-show="isDevelopersDropdownOpen" class="border-t border-white/10 p-5 space-y-6">
              <SprintDeveloperCardsSection
                :rows="activeSprintRows"
                :has-real-data="hasRealSprintCsv"
                :is-demo-active="isDemoDataActive"
                :squad-label="currentProject.name"
                :sprint-name="currentSprintName"
                :sprint-id="sprintId"
              />
            </div>
          </div>

          <!-- ================================================================== -->
          <!-- 3. DROPDOWN 3 — "📋 Detalle de Lista de Historias de ClickUp Asociadas (Clic para desplegar ▼)" -->
          <!--    Tabla auditable con buscador y enlace directo a ClickUp       -->
          <!-- ================================================================== -->
          <div class="rounded-2xl border border-white/10 bg-[#111319]/90 backdrop-blur-xl shadow-2xl transition-all duration-300 overflow-hidden">
            <button
              type="button"
              @click="toggleTasksDropdown"
              class="w-full flex items-center justify-between p-5 hover:bg-white/[0.02] transition-colors cursor-pointer text-left select-none"
            >
              <div class="flex items-center gap-3.5">
                <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#BBF900]/30 bg-[#BBF900]/10 text-[#BBF900]">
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
                <span class="hidden sm:inline-flex text-xs font-mono font-bold px-3 py-1 rounded-full border border-white/10 bg-slate-800 text-slate-300">
                  {{ activeSprintRows.length > 0 ? `${activeSprintRows.length} tareas` : 'Auditoría' }}
                </span>
                <div
                  class="flex h-8 w-8 items-center justify-center rounded-lg border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] shadow-[0_0_12px_rgba(0,144,255,0.35)] hover:bg-[#0090FF]/25 hover:border-[#0090FF]/70 hover:shadow-[0_0_16px_rgba(0,144,255,0.5)] transition-all duration-300"
                  :class="{ 'rotate-180 border-[#00E5FF] text-white shadow-[0_0_16px_rgba(0,229,255,0.6)]': isTasksDropdownOpen }"
                >
                  <ChevronDown class="h-4 w-4" />
                </div>
              </div>
            </button>

            <!-- Contenido Colapsable del Dropdown 2 -->
            <div v-show="isTasksDropdownOpen" class="border-t border-white/10 p-5 space-y-4">
              <SprintTraceabilityTableSection
                :rows="activeSprintRows"
                :has-real-data="hasRealSprintCsv"
                :is-demo-active="isDemoDataActive"
              />
            </div>
          </div>

          <!-- ================================================================== -->
          <!-- 4. SECCIÓN INFERIOR — "Auditoría de Campos e Inconsistencias del CSV (Modal)" -->
          <!-- ================================================================== -->
          <SprintIngestionAuditSection
            v-model:isOpen="isIngestionAuditOpen"
            :audit="activeSprintIngestionAudit"
            :rows="hasRealSprintCsv ? schemaStore.prunedRows : (isDemoDataActive ? DEMO_TASKS_POOL : [])"
            :has-real-data="hasRealSprintCsv"
            :is-demo-active="isDemoDataActive"
            :last-updated-at="currentSprint?.lastCsvUpdatedAt || ''"
            :sprint-name="currentSprintName"
          />
        </section>
      </div>

      <!-- Pie global de la aplicación -->
      <div class="mt-auto p-4 text-center text-xs text-white opacity-90">
        Epic Technology Developers, C.A v 2.0.0
      </div>
    </main>

    <!-- Modal Teleportado de Auditoría ClickUp -->
    <Teleport to="body">
      <div
        v-if="taskModal.isOpen"
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md transition-all"
        @click.self="closeTaskModal"
      >
        <div
          class="relative w-full max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-white/10 bg-[#0e1218] shadow-[0_0_50px_rgba(0,0,0,0.85)] overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <!-- Cabecera del Modal -->
          <div class="flex items-center justify-between border-b border-white/10 p-4 sm:p-6 bg-[#161a23]">
            <div class="space-y-1">
              <div class="flex items-center gap-2.5">
                <span class="rounded bg-[#00E5FF]/10 border border-[#00E5FF]/30 px-2.5 py-0.5 text-xs font-mono font-bold text-[#00E5FF]">
                  {{ taskModal.badge || 'ClickUp Live' }}
                </span>
                <h3 class="text-base sm:text-xl font-black text-white tracking-tight">
                  {{ taskModal.title }}
                </h3>
              </div>
              <p class="text-xs sm:text-sm text-slate-400">
                {{ taskModal.subtitle }}
              </p>
            </div>

            <button
              type="button"
              class="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
              @click="closeTaskModal"
              title="Cerrar ventana"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <!-- Barra de Búsqueda Interna -->
          <div class="p-3 sm:p-4 border-b border-white/5 bg-[#12151d] flex items-center gap-3">
            <input
              v-model="taskModal.searchQuery"
              type="text"
              placeholder="Buscar por ID, nombre, estado, versión, plataforma o asignado..."
              class="w-full rounded-xl border border-white/10 bg-[#0a0d13] px-3.5 py-2 text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none focus:ring-1 focus:ring-[#00E5FF]"
            />
            <span class="text-xs font-mono text-slate-400 shrink-0">
              {{ filteredModalTasks.length }} de {{ taskModal.tasks.length }}
            </span>
          </div>

          <!-- Contenido: Tabla de Tareas -->
          <div class="flex-1 overflow-y-auto p-3 sm:p-6 space-y-2">
            <div v-if="filteredModalTasks.length > 0" class="overflow-x-auto rounded-xl border border-white/10">
              <table class="w-full text-left text-xs">
                <thead class="bg-[#161a23] text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-white/10">
                  <tr>
                    <th class="p-3 whitespace-nowrap w-[110px]">ID ClickUp</th>
                    <th class="p-3">Tarea / Historia / Bug</th>
                    <th class="p-3 whitespace-nowrap min-w-[150px] text-center">Estado</th>
                    <th class="p-3 whitespace-nowrap w-[110px] text-center">Complejidad</th>
                    <th class="p-3 whitespace-nowrap w-[160px]">Asignado</th>
                    <th class="p-3 text-right whitespace-nowrap w-[90px]">Acción</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5 font-mono">
                  <tr
                    v-for="(task, idx) in filteredModalTasks"
                    :key="idx"
                    class="hover:bg-white/[0.04] transition"
                  >
                    <!-- Columna 1: ID ClickUp limpio en una sola línea -->
                    <td class="p-3 whitespace-nowrap">
                      <a
                        :href="getTaskClickUpUrl(task)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 font-bold text-[#00E5FF] hover:underline hover:text-cyan-200 transition"
                        title="Abrir tarea en ClickUp"
                      >
                        <span>#{{ getTaskId(task) }}</span>
                        <ArrowUpRight class="h-3 w-3" />
                      </a>
                    </td>

                    <!-- Columna 2: Tarea / Historia / Bug con etiquetas de Plataforma y Versión debajo estilo ClickUp -->
                    <td class="p-3 font-sans text-slate-200">
                      <div class="space-y-1.5">
                        <div class="line-clamp-2 font-medium" :title="getTaskDisplayName(task)">
                          {{ getTaskDisplayName(task) }}
                        </div>

                        <!-- Etiquetas estéticas de Plataforma y Versión (debajo de la tarea) -->
                        <div
                          v-if="getTaskPlatform(task) || task.versionLabel"
                          class="flex items-center gap-1.5 flex-wrap pt-0.5"
                        >
                          <!-- Badges de Plataforma -->
                          <template v-if="getTaskPlatform(task)">
                            <!-- Android -->
                            <span
                              v-if="getTaskPlatform(task) === 'Android' || getTaskPlatform(task) === 'Android & iOS'"
                              class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-mono font-bold border border-[#BBF900]/40 bg-[#BBF900]/10 text-[#BBF900]"
                              title="Plataforma: Android"
                            >
                              <span class="h-1.5 w-1.5 rounded-full bg-[#BBF900] shadow-[0_0_6px_rgba(187,249,0,0.6)]" />
                              Android
                            </span>
                            <!-- iOS -->
                            <span
                              v-if="getTaskPlatform(task) === 'iOS' || getTaskPlatform(task) === 'Android & iOS'"
                              class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-mono font-bold border border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF]"
                              title="Plataforma: iOS"
                            >
                              <span class="h-1.5 w-1.5 rounded-full bg-[#00E5FF] shadow-[0_0_6px_rgba(0,229,255,0.6)]" />
                              iOS
                            </span>
                            <!-- SAE -->
                            <span
                              v-if="getTaskPlatform(task) === 'SAE'"
                              class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-mono font-bold border border-amber-500/40 bg-amber-500/10 text-amber-300"
                              title="Plataforma: SAE / Backoffice"
                            >
                              <span class="h-1.5 w-1.5 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.6)]" />
                              SAE
                            </span>
                          </template>

                          <!-- Badge de Versión de la App -->
                          <span
                            v-if="task.versionLabel"
                            class="inline-flex items-center gap-1 rounded-md bg-cyan-500/15 border border-cyan-500/35 px-2 py-0.5 text-[10px] font-mono font-bold text-cyan-300"
                            :title="`Versión App: ${task.versionLabel}`"
                          >
                            🏷️ {{ task.versionLabel }}
                          </span>

                          <!-- Badge de Incongruencia si aplica -->
                          <span
                            v-if="task.incongruenceLabel"
                            class="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/35 px-2 py-0.5 text-[10px] font-mono font-bold text-amber-300"
                            :title="`Incongruencia: ${task.incongruenceLabel} (Ruta: ${task.clickupPath || 'N/A'})`"
                          >
                            ⚠️ {{ task.incongruenceLabel }}
                            <span v-if="task.clickupPath" class="text-slate-400 font-normal">· 📍 {{ task.clickupPath }}</span>
                          </span>
                        </div>
                      </div>
                    </td>

                    <!-- Columna 3: Estado (Píldora en UNA SOLA LÍNEA, sin wrapping vertical) -->
                    <td class="p-3 font-sans whitespace-nowrap text-center">
                      <span
                        class="inline-flex items-center justify-center whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-bold border leading-none shadow-sm"
                        :style="{
                          backgroundColor: `${resolveClickUpStatusDescriptor(getTaskStatus(task)).colorHex}20`,
                          borderColor: `${resolveClickUpStatusDescriptor(getTaskStatus(task)).colorHex}50`,
                          color: resolveClickUpStatusDescriptor(getTaskStatus(task)).colorHex
                        }"
                      >
                        {{ resolveClickUpStatusDescriptor(getTaskStatus(task)).displayLabel }}
                      </span>
                    </td>

                    <!-- Columna 4: Complejidad -->
                    <td class="p-3 font-sans whitespace-nowrap text-center">
                      <span
                        v-if="getTaskComplexity(task)"
                        class="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold font-mono"
                        :class="getComplexityBadgeClass(getTaskComplexity(task))"
                      >
                        {{ getTaskComplexity(task) }}
                      </span>
                      <span v-else class="text-slate-600 text-xs font-mono select-none">—</span>
                    </td>

                    <!-- Columna 5: Asignado -->
                    <td class="p-3 font-sans text-slate-300 whitespace-nowrap max-w-[160px] truncate" :title="getTaskAssignee(task)">
                      {{ getTaskAssignee(task) }}
                    </td>

                    <!-- Columna 6: Acción -->
                    <td class="p-3 text-right whitespace-nowrap">
                      <a
                        :href="getTaskClickUpUrl(task)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[11px] font-sans font-bold text-slate-200 hover:bg-[#00E5FF]/15 hover:border-[#00E5FF]/50 hover:text-[#00E5FF] transition cursor-pointer shadow-sm"
                        title="Abrir tarea en ClickUp"
                      >
                        <span>Abrir</span>
                        <ExternalLink class="h-3 w-3" />
                      </a>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- Estado Vacío cuando no hay tareas -->
            <div v-else class="py-12 px-4 text-center">
              <div class="mx-auto w-12 h-12 rounded-full border border-white/10 bg-slate-800/60 flex items-center justify-center text-slate-400 mb-3">
                <AlertCircle class="w-6 h-6 text-slate-400" />
              </div>
              <p class="text-sm font-semibold text-slate-300">No hay tareas registradas en este estado o filtro</p>
              <p class="text-xs text-slate-500 mt-1">Este sprint no cuenta con tareas asignadas a este criterio.</p>
            </div>
          </div>

          <!-- Pie del Modal -->
          <div class="flex items-center justify-between border-t border-white/10 p-3 sm:p-4 bg-[#161a23] text-xs text-slate-400">
            <span class="flex items-center gap-1 text-[11px]">
              🔗 Conexión directa a ClickUp Workspace
            </span>
            <button
              type="button"
              class="rounded-lg border border-white/10 bg-white/[0.05] px-4 py-1.5 font-bold text-white hover:bg-white/10 transition cursor-pointer"
              @click="closeTaskModal"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Modal Temporal QA: Comparador de Paridad A/B entre 2 Sprints (100% aislado) -->
    <SprintParityLabModal
      :open="isParityLabModalOpen"
      :initial-sprint-id="sprintId"
      :initial-product-id="productId"
      @close="isParityLabModalOpen = false"
    />
  </div>
</template>
