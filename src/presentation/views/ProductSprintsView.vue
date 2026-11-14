<script setup>
/**
 * ============================================================================
 * Vista: ProductSprintsView.vue (Nivel 2 de Navegación)
 * Capa: Presentation / Views
 * Descripción:
 *   Gestión y Selección Dinámica de Sprints por Producto del Portafolio EPIC.
 *   - Creación y edición reactiva de Sprints mediante SprintModal.
 *   - Estructura en 3 columnas horizontales por tarjeta de sprint.
 *   - Doble spinner bicolor (#BBF900 / #00E5FF) con transición de 1700ms.
 *   - Conexión al Dashboard de KPIs del Sprint (Nivel 3).
 * ============================================================================
 */

import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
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
  FileSpreadsheet
} from 'lucide-vue-next'
import { usePortfolioStore } from '../stores/portfolioStore.js'
import { useAreasStore } from '../stores/areasStore.js'
import { useSprintsStore } from '../stores/sprintsStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import {
  CSV_EXPORT_MODES,
  formatSprintCsvBadgeText
} from '../../infrastructure/csv/csvIngestionValidator.js'
import Sidebar from '../components/Sidebar.vue'
import NeonTransitionSpinner from '../components/NeonTransitionSpinner.vue'
import SprintModal from '../components/SprintModal.vue'
import SprintParityLabModal from '../components/SprintParityLabModal.vue'
import AreaAlertModal from '../components/AreaAlertModal.vue'
import RestrictedActionModal from '../components/RestrictedActionModal.vue'
import { orderPairSoloVisiblesFirst } from '../../utils/sprintParityComparator.js'
import epicLogo from '@/assets/epic-logo.png'

const route = useRoute()
const router = useRouter()

const portfolioStore = usePortfolioStore()
const areasStore = useAreasStore()
const sprintsStore = useSprintsStore()
const usersStore = useUsersStore()
const schemaStore = useSchemaCatalogStore()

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
    if (typeof a.sortIndex === 'number' && typeof b.sortIndex === 'number') {
      return a.sortIndex - b.sortIndex
    }
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0
    if (timeB !== timeA) return timeB - timeA
    return String(b.id || '').localeCompare(String(a.id || ''))
  })
})

// Alias reactivo para control condicional estricto de Empty State vs botón superior
const sprints = productSprints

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

// Sprints filtrados por estado y búsqueda
const filteredSprints = computed(() => {
  let list = productSprints.value

  // Filtro por pestaña
  if (activeTab.value !== 'all') {
    list = list.filter((s) => s.status === activeTab.value)
  }

  // Filtro por buscador
  const q = sprintSearchQuery.value.trim().toLowerCase()
  if (q) {
    list = list.filter((s) => {
      const name = String(s.name || '').toLowerCase()
      const desc = String(s.description || s.goal || '').toLowerCase()
      const id = String(s.id || '').toLowerCase()
      return name.includes(q) || desc.includes(q) || id.includes(q)
    })
  }

  return list
})

// ============================================================================
// PAGINACIÓN HOMOLOGADA A LA PÁGINA 3
// ============================================================================
const currentPage = ref(1)
const sprintsPerPage = ref(5)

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
  const perPage = Number(sprintsPerPage.value) || 5
  const start = (currentPage.value - 1) * perPage
  return filteredSprints.value.slice(start, start + perPage)
})

const paginationShowingText = computed(() => {
  const total = totalFilteredCount.value
  if (total === 0) return '0 de 0 sprints'
  const perPage = Number(sprintsPerPage.value) || 5
  const start = (currentPage.value - 1) * perPage + 1
  const end = Math.min(start + perPage - 1, total)
  return `Mostrando ${start}-${end} de ${total} sprints`
})


// ============================================================================
// DRAG & DROP NATIVO PARA REORDENAR SPRINTS CON AUTO-SCROLL (SUBIR/BAJAR PÁGINA)
// ============================================================================
const draggedSprintId = ref(null)
const dragOverSprintId = ref(null)

function handleAutoScroll(event) {
  if (!draggedSprintId.value) return
  const y = event.clientY
  const windowHeight = window.innerHeight
  const scrollZone = 140

  if (y < scrollZone) {
    // Subir con la página
    const speed = Math.max(8, Math.round((scrollZone - y) / 3))
    window.scrollBy({ top: -speed, behavior: 'auto' })
  } else if (y > windowHeight - scrollZone) {
    // Bajar con la página
    const speed = Math.max(8, Math.round((y - (windowHeight - scrollZone)) / 3))
    window.scrollBy({ top: speed, behavior: 'auto' })
  }
}

function onSprintDragStart(event, sprintId) {
  draggedSprintId.value = sprintId
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(sprintId))
  }
  window.addEventListener('dragover', handleAutoScroll)
}

function onSprintDragOver(sprintId) {
  if (!draggedSprintId.value || draggedSprintId.value === sprintId) return
  dragOverSprintId.value = sprintId
}

function onSprintDragLeave(sprintId) {
  if (dragOverSprintId.value === sprintId) {
    dragOverSprintId.value = null
  }
}

function cleanupDrag() {
  draggedSprintId.value = null
  dragOverSprintId.value = null
  window.removeEventListener('dragover', handleAutoScroll)
}

async function onSprintDrop(targetSprintId) {
  const sourceId = draggedSprintId.value
  cleanupDrag()

  if (!sourceId || sourceId === targetSprintId) return

  const currentList = [...productSprints.value]
  const fromIndex = currentList.findIndex((item) => item.id === sourceId)
  const toIndex = currentList.findIndex((item) => item.id === targetSprintId)

  if (fromIndex === -1 || toIndex === -1) return

  const [moved] = currentList.splice(fromIndex, 1)
  currentList.splice(toIndex, 0, moved)

  await sprintsStore.reorderSprints(productId.value, currentList)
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
// LABORATORIO TEMPORAL QA: COMPARATIVA A/B DE 2 SPRINTS EN VENTANA DIVIDIDA
// (100% lectura pura en memoria — cero escrituras en localStorage / Firestore)
// ============================================================================
const selectedCompareSprintIds = ref([])
const isParityComparatorOpen = ref(false)
const parityLeftSprint = ref(null)
const parityRightSprint = ref(null)

watch(productId, () => {
  selectedCompareSprintIds.value = []
  isParityComparatorOpen.value = false
  parityLeftSprint.value = null
  parityRightSprint.value = null
})

watch(productSprints, (list) => {
  const validIds = new Set((list || []).map((item) => item.id))
  const next = selectedCompareSprintIds.value.filter((id) => validIds.has(id))
  if (next.length !== selectedCompareSprintIds.value.length) {
    selectedCompareSprintIds.value = next
  }
})

function getCompareSelectionOrder(sprintId) {
  const idx = selectedCompareSprintIds.value.indexOf(sprintId)
  return idx === -1 ? 0 : idx + 1
}

function toggleSprintForComparison(sprint) {
  if (!sprint || !sprint.id) return
  const current = [...selectedCompareSprintIds.value]
  const existingIdx = current.indexOf(sprint.id)

  if (existingIdx !== -1) {
    current.splice(existingIdx, 1)
    selectedCompareSprintIds.value = current
    return
  }

  if (current.length < 2) {
    current.push(sprint.id)
    selectedCompareSprintIds.value = current
    return
  }

  // Si ya hay 2 seleccionados, reemplaza el #2 para selección ágil sin bloqueo
  selectedCompareSprintIds.value = [current[0], sprint.id]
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

  // Caso 1: Hay 2 Sprints marcados explícitamente con checkbox (#1 Izquierda, #2 Derecha)
  if (selectedCompareSprintIds.value.length === 2) {
    const left = all.find((s) => s.id === selectedCompareSprintIds.value[0])
    const right = all.find((s) => s.id === selectedCompareSprintIds.value[1])
    if (left && right) {
      parityLeftSprint.value = left
      parityRightSprint.value = right
      isParityComparatorOpen.value = true
      return
    }
  }

  // Caso 2: Atajo inteligente cuando el portafolio tiene exactamente 2 Sprints cargados
  if (all.length === 2) {
    if (selectedCompareSprintIds.value.length === 0) {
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

    if (selectedCompareSprintIds.value.length === 1) {
      const first = all.find((s) => s.id === selectedCompareSprintIds.value[0]) || all[0]
      const second = all.find((s) => s.id !== first.id) || all[1]
      selectedCompareSprintIds.value = [first.id, second.id]
      parityLeftSprint.value = first
      parityRightSprint.value = second
      isParityComparatorOpen.value = true
      return
    }
  }

  triggerAlert(
    'Selecciona 2 Sprints para Comparativa',
    'Marca la casilla en la esquina superior izquierda de 2 tarjetas de Sprint (#1 Izquierda y #2 Derecha) para abrir la comparativa lado a lado.',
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
 * Resuelve el badge de formato y cantidad de campos CSV para cada tarjeta de Sprint
 * (`TODAS LAS COLUMNAS • 42 campos` vs `SOLO VISIBLES • 11 campos`).
 */
function resolveSprintCsvFormatBadge(sprint) {
  if (!sprint || !sprint.hasCsvDataset) return null

  let exportType =
    sprint.csvExportType || sprint.ingestionAuditSummary?.exportType || ''
  let colCount = Number(
    sprint.csvColumnCount || sprint.ingestionAuditSummary?.rawColumnCount || 0
  )

  if (!exportType || colCount <= 0) {
    const cachedRecord = schemaStore.getSprintDatasetById(sprint.id)
    const audit = cachedRecord?.ingestionAudit
    if (audit) {
      exportType = exportType || audit.exportType || ''
      colCount = colCount || Number(audit.rawColumnCount || 0)
    }
  }

  if (!exportType) return null

  const isAllColumns = exportType === CSV_EXPORT_MODES.ALL_COLUMNS
  return {
    isAllColumns,
    label: formatSprintCsvBadgeText(exportType, colCount)
  }
}

async function handleSaveSprint(payload) {
  const { openAfterSave, ...sprintPayload } = payload || {}
  const cleanName = String(sprintPayload.name || '').trim()

  // Validación defensiva anti-duplicados por nombre en el mismo proyecto
  const isDuplicate = isNewSprint.value
    ? productSprints.value.some((s) => s.name && s.name.trim().toLowerCase() === cleanName.toLowerCase())
    : productSprints.value.some(
        (s) => s.id !== sprintPayload.id && s.name && s.name.trim().toLowerCase() === cleanName.toLowerCase()
      )

  if (isDuplicate) {
    triggerAlert(
      'Sprint Duplicado',
      `Ya existe un sprint registrado con el nombre «${cleanName}» en ${currentProject.value.name}. No se permiten nombres duplicados.`,
      'error'
    )
    return
  }

  isSavingSprint.value = true
  try {
    let savedSprint = null
    if (isNewSprint.value) {
      savedSprint = await sprintsStore.createNewSprint({
        ...sprintPayload,
        productId: productId.value
      })
    } else {
      savedSprint = await sprintsStore.updateSprint(sprintPayload.id, sprintPayload)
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
          { sprintName: savedSprint.name }
        )
      } catch (e) {
        console.warn('Error al hidratar dataset para sincronizar usuarios:', e)
      }
    }

    const targetDataset = Array.isArray(sprintPayload?.prunedRows) && sprintPayload.prunedRows.length > 0
      ? sprintPayload.prunedRows
      : Array.isArray(sprintDatasetObj?.prunedRows) && sprintDatasetObj.prunedRows.length > 0
        ? sprintDatasetObj.prunedRows
        : Array.isArray(schemaStore.prunedRows)
          ? schemaStore.prunedRows
          : []

    if (targetDataset.length > 0 && savedSprint) {
      await usersStore.syncDevelopersFromCsv(
        targetDataset,
        savedSprint.name || savedSprint.id,
        productId.value
      ).catch((err) => console.warn('Error sincronizando desarrolladores del CSV:', err))
    }

    // Si el usuario pulsó 'Ir al Sprint' tras pre-hidratar el CSV con el Worker, navegar directo a métricas
    if (openAfterSave && savedSprint?.id) {
      schemaStore.activateSprintDataset(savedSprint.id)
      navigateToSprintMetrics(savedSprint.id)
      return
    }

    if (isNewSprint.value) {
      triggerAlert(
        'Sprint Creado Con Éxito',
        sprintPayload.hasCsvDataset
          ? `El sprint «${sprintPayload.name}» fue creado e hidratado con ${sprintPayload.rowCount || 0} tareas de ClickUp. Pulsa «Ir al Sprint» para ver las métricas.`
          : `El sprint «${sprintPayload.name}» fue registrado e inicializado para ${currentProject.value.name}.`,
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

async function handleAdminDeleteSprint(sprint) {
  if (!sprint?.id) return
  try {
    await sprintsStore.deleteSprint(sprint.id)
    await usersStore.unassignSprintFromAllUsers(sprint.id, sprint.name)
    schemaStore.clearSchemaContext(sprint.id)
    isRestrictedModalOpen.value = false
    restrictedSprint.value = null
    triggerAlert(
      'Sprint Eliminado',
      `El sprint «${sprint.name || 'Sprint'}» fue eliminado del sistema y desvinculado de todos los usuarios.`,
      'success'
    )
  } catch (err) {
    triggerAlert('Error al eliminar', err?.message || 'No se pudo eliminar el sprint.', 'error')
  }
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

onMounted(() => {
  portfolioStore.initRealtimeSubscription()
  sprintsStore.initRealtimeSubscription()
  triggerScreenTransition()
})

// Reacciona si cambia el proyecto en la ruta
watch(
  () => route.params.productId,
  () => {
    triggerScreenTransition()
  }
)

function navigateToSprintMetrics(sprintId) {
  isMobileMenuOpen.value = false
  const targetId = sprintId || 'sprint-08'
  if (targetId && schemaStore?.activateSprintDataset) {
    try {
      schemaStore.activateSprintDataset(targetId)
    } catch (e) {
      console.warn('Error pre-activando dataset del sprint antes de navegar:', e)
    }
  }
  router.push(`/proyecto/${productId.value}/sprints/${targetId}`)
}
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

    <!-- Contenedor Principal de la Vista -->
    <main class="relative z-10 flex-1 min-w-0 p-4 sm:p-6 lg:p-8 flex flex-col justify-between max-w-[1440px] mx-auto w-full">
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
        <!-- Barra Superior de Migas de Pan Estilo Etiquetas con Glow Azul y Separador / -->
        <div class="border-b border-white/10 pb-4">
          <nav aria-label="Migas de pan" class="flex items-center gap-2 text-xs sm:text-sm font-mono text-slate-300 flex-wrap">
            <RouterLink
              to="/dashboard"
              class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-300 transition-all duration-200 hover:text-white hover:border-[#00E5FF] hover:shadow-[0_0_18px_rgba(0,229,255,0.7)] cursor-pointer"
            >
              <Layers class="h-4 w-4 text-slate-400" />
              <span>Portafolios</span>
            </RouterLink>

            <span class="text-slate-500 font-mono text-sm px-0.5 select-none">/</span>

            <span
              class="inline-flex items-center gap-1.5 rounded-lg border border-[#BBF900]/40 bg-[#BBF900]/10 px-3.5 py-1.5 font-bold text-[#BBF900] shadow-[0_0_15px_rgba(187,249,0,0.25)] transition-all duration-200 hover:border-[#00E5FF] hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] max-w-[280px] sm:max-w-md truncate"
              :title="currentProject.name"
              aria-current="page"
            >
              {{ currentProject.name }}
            </span>
          </nav>
        </div>

        <!-- CONTENEDOR 1: Encabezado / Identificador Técnico del Producto (Estilo Jira / DevOps) -->
        <header class="rounded-2xl border border-white/10 bg-[#171a22]/90 p-5 sm:p-7 backdrop-blur-xl shadow-xl">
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
                <span class="inline-flex items-center gap-1.5 rounded-lg border border-[#00E5FF]/40 bg-[#00E5FF]/10 px-3 py-1 font-bold text-[#00E5FF] shadow-[0_0_12px_rgba(0,229,255,0.25)]">
                  <span>{{ projectJiraKey }}</span>
                </span>

                <!-- 2. Tag de Arquitectura del Producto -->
                <span
                  v-if="currentProject.tag"
                  class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1 font-semibold text-slate-300 text-[11px] tracking-wider uppercase"
                >
                  {{ currentProject.tag }}
                </span>
              </div>

              <p class="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Gestión operativa y planificación de ciclos de entrega. Configura los Sprints del producto para habilitar la captura de métricas y análisis de KPIs en el portafolio.
              </p>
            </div>

            <!-- Bloque Derecho: 4 Cajas de Gestión Operativa (Sin métricas redundantes) -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3.5 w-full lg:w-auto shrink-0">
              <div class="rounded-xl border border-white/10 bg-[#0d0f14]/80 p-3 sm:p-4 text-center min-w-[85px] sm:min-w-[105px]">
                <p class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Total Sprints
                </p>
                <p class="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-white">
                  {{ headerSprintSummary.total }}
                </p>
                <p class="text-[10px] text-slate-500 mt-0.5">Registrados</p>
              </div>

              <div class="rounded-xl border border-white/10 bg-[#0d0f14]/80 p-3 sm:p-4 text-center min-w-[85px] sm:min-w-[105px]">
                <p class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Sprint Activo
                </p>
                <p class="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-[#BBF900]">
                  {{ headerSprintSummary.active }}
                </p>
                <p class="text-[10px] text-slate-500 mt-0.5">En ejecución</p>
              </div>

              <div class="rounded-xl border border-white/10 bg-[#0d0f14]/80 p-3 sm:p-4 text-center min-w-[85px] sm:min-w-[105px]">
                <p class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Planificados
                </p>
                <p class="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-[#00E5FF]">
                  {{ headerSprintSummary.planned }}
                </p>
                <p class="text-[10px] text-slate-500 mt-0.5">En espera</p>
              </div>

              <div class="rounded-xl border border-white/10 bg-[#0d0f14]/80 p-3 sm:p-4 text-center min-w-[85px] sm:min-w-[105px]">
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

        <!-- CONTENEDOR 2: Espacio de Trabajo de Sprints (Filtros + Drag & Drop + Paginador) -->
        <section class="rounded-2xl border border-white/10 bg-[#161922]/90 p-5 sm:p-6 backdrop-blur-xl shadow-2xl space-y-5">
          <!-- Barra Superior: Filtros por Pestaña + Buscador + Botón + Nuevo Sprint con Glow -->
          <div class="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 border-b border-white/10 pb-4">
            <!-- Pestañas de Filtrado con Efecto Glow -->
            <div class="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0 no-scrollbar">
              <!-- 1. Todos -->
              <button
                type="button"
                class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-all duration-200 flex items-center gap-1.5"
                :class="activeTab === 'all'
                  ? 'border border-[#BBF900] bg-[#BBF900] text-black font-bold shadow-[0_0_15px_rgba(187,249,0,0.35)] hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF] hover:bg-[#00E5FF]'
                  : 'bg-white/[0.03] border border-white/10 text-slate-300 hover:bg-white/[0.08] hover:text-white hover:border-[#00E5FF]/70 hover:shadow-[0_0_18px_rgba(0,229,255,0.4)]'"
                @click="activeTab = 'all'"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="activeTab === 'all' ? 'bg-black' : 'bg-[#00E5FF]'" />
                <span>Todos ({{ counts.all }})</span>
              </button>

              <!-- 2. En curso (Activo) -->
              <button
                type="button"
                class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-all duration-200 flex items-center gap-1.5"
                :class="activeTab === 'active'
                  ? 'border border-[#BBF900] bg-[#BBF900] text-black font-bold shadow-[0_0_15px_rgba(187,249,0,0.35)] hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF] hover:bg-[#00E5FF]'
                  : 'bg-white/[0.03] border border-white/10 text-slate-300 hover:bg-white/[0.08] hover:text-white hover:border-[#00E5FF]/70 hover:shadow-[0_0_18px_rgba(0,229,255,0.4)]'"
                @click="activeTab = 'active'"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="activeTab === 'active' ? 'bg-black' : 'bg-[#BBF900]'" />
                <span>En curso (Activo)</span>
              </button>

              <!-- 3. Planificados -->
              <button
                type="button"
                class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-all duration-200 flex items-center gap-1.5"
                :class="activeTab === 'planned'
                  ? 'border border-[#BBF900] bg-[#BBF900] text-black font-bold shadow-[0_0_15px_rgba(187,249,0,0.35)] hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF] hover:bg-[#00E5FF]'
                  : 'bg-white/[0.03] border border-white/10 text-slate-300 hover:bg-white/[0.08] hover:text-white hover:border-[#00E5FF]/70 hover:shadow-[0_0_18px_rgba(0,229,255,0.4)]'"
                @click="activeTab = 'planned'"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="activeTab === 'planned' ? 'bg-black' : 'bg-amber-400'" />
                <span>Planificados</span>
              </button>

              <!-- 4. Finalizados (De último) -->
              <button
                type="button"
                class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-all duration-200 flex items-center gap-1.5"
                :class="activeTab === 'closed'
                  ? 'border border-[#BBF900] bg-[#BBF900] text-black font-bold shadow-[0_0_15px_rgba(187,249,0,0.35)] hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF] hover:bg-[#00E5FF]'
                  : 'bg-white/[0.03] border border-white/10 text-slate-300 hover:bg-white/[0.08] hover:text-white hover:border-[#00E5FF]/70 hover:shadow-[0_0_18px_rgba(0,229,255,0.4)]'"
                @click="activeTab = 'closed'"
              >
                <span class="h-1.5 w-1.5 rounded-full" :class="activeTab === 'closed' ? 'bg-black' : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)]'" />
                <span>Finalizados</span>
              </button>
            </div>

            <!-- Buscador, Comparativa QA A/B y Botón Nuevo Sprint con Doble Glow Neón -->
            <div class="flex items-center gap-3 flex-wrap sm:flex-nowrap">
              <div class="relative flex-1 sm:w-64">
                <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  v-model="sprintSearchQuery"
                  type="text"
                  placeholder="Buscar por nombre, meta..."
                  class="w-full rounded-xl border border-white/10 bg-[#0e1117] py-2 pr-3 pl-8 text-xs text-white placeholder-slate-500 transition focus:border-[#00E5FF] focus:shadow-[0_0_15px_rgba(0,229,255,0.35)] focus:outline-none"
                />
              </div>

              <!-- Botón Temporal QA: Comparativa A/B en Ventana Dividida -->
              <button
                v-if="sprints.length > 0"
                type="button"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs transition-all duration-200 active:scale-95 shrink-0"
                :class="[
                  selectedCompareSprintIds.length === 2
                    ? 'border border-[#00E5FF] bg-[#00E5FF] font-extrabold text-slate-950 shadow-[0_0_22px_rgba(0,229,255,0.7)] hover:bg-[#BBF900] hover:border-[#BBF900] hover:shadow-[0_0_24px_rgba(187,249,0,0.8)]'
                    : sprints.length === 2
                      ? 'border border-[#00E5FF]/60 bg-[#00E5FF]/12 font-bold text-[#00E5FF] shadow-[0_0_14px_rgba(0,229,255,0.22)] hover:bg-[#00E5FF] hover:text-slate-950 hover:shadow-[0_0_22px_rgba(0,229,255,0.65)]'
                      : 'border border-white/15 bg-[#121723] font-semibold text-slate-200 hover:border-[#00E5FF]/70 hover:text-[#00E5FF] hover:shadow-[0_0_16px_rgba(0,229,255,0.35)]'
                ]"
                :title="
                  selectedCompareSprintIds.length === 2
                    ? 'Abrir ventana dividida comparando los 2 Sprints seleccionados (#1 Izquierda vs. #2 Derecha)'
                    : sprints.length === 2
                      ? 'Atajo directo: clic para comparar automáticamente ambos Sprints (Solo Visibles vs. Todas las Columnas)'
                      : 'Selecciona 2 Sprints en las tarjetas para abrir la comparativa A/B en ventana dividida'
                "
                @click="handleOpenParityComparator"
              >
                <span>🧪 Comparativa ({{ selectedCompareSprintIds.length }}/2)</span>
              </button>

              <button
                v-if="sprints.length > 0"
                type="button"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-transparent bg-[#BBF900] px-4 py-2 text-xs font-bold text-black shadow-[0_0_18px_rgba(187,249,0,0.4)] transition-all duration-200 hover:bg-[#00E5FF] hover:border-[#00E5FF] hover:shadow-[0_0_25px_rgba(0,229,255,0.9)] active:scale-95 shrink-0"
                @click="openCreateSprintModal"
              >
                <Plus class="h-4 w-4 stroke-[2.5]" />
                <span>Nuevo Sprint</span>
              </button>
            </div>
          </div>

          <!-- LISTA DINÁMICA DE TARJETAS DE SPRINTS -->
          <div v-if="paginatedSprints.length > 0" class="space-y-4">
            <article
              v-for="sprint in paginatedSprints"
              :key="sprint.id"
              draggable="true"
              class="relative overflow-hidden rounded-2xl p-5 sm:p-6 backdrop-blur-xl transition-all duration-200"
              :class="[
                draggedSprintId === sprint.id ? 'opacity-40 scale-[0.98]' : '',
                dragOverSprintId === sprint.id ? 'ring-2 ring-[#00E5FF] shadow-[0_0_30px_rgba(0,229,255,0.4)] border-[#00E5FF]' : '',
                getCompareSelectionOrder(sprint.id) === 1
                  ? 'border-2 !border-[#00E5FF] ring-2 ring-[#00E5FF]/70 bg-[#141d2b]/95 shadow-[0_0_34px_rgba(0,229,255,0.32)]'
                  : getCompareSelectionOrder(sprint.id) === 2
                    ? 'border-2 !border-[#BBF900] ring-2 ring-[#BBF900]/70 bg-[#192118]/95 shadow-[0_0_34px_rgba(187,249,0,0.32)]'
                    : sprint.status === 'active'
                      ? 'border-2 border-[#BBF900] bg-[#171a22]/95 shadow-[0_0_35px_rgba(187,249,0,0.15)]'
                      : sprint.status === 'closed'
                        ? 'border-2 border-rose-500/80 bg-[#171a22]/95 shadow-[0_0_30px_rgba(244,63,94,0.18)]'
                        : 'border-2 border-dashed border-amber-400/50 bg-[#171a22]/70 shadow-[0_0_25px_rgba(251,191,36,0.12)]'
              ]"
              @dragstart="onSprintDragStart($event, sprint.id)"
              @dragover.prevent="onSprintDragOver(sprint.id)"
              @dragleave="onSprintDragLeave(sprint.id)"
              @drop.prevent="onSprintDrop(sprint.id)"
              @dragend="onSprintDragEnd"
            >
              <div class="flex flex-col lg:flex-row items-center justify-between gap-6 lg:gap-8">
                <!-- Columna Izquierda: Info, Fechas, Título, Progreso -->
                <div class="w-full lg:flex-1 space-y-3 min-w-0">
                  <div class="flex items-center gap-2.5 flex-wrap">
                    <!-- Checkbox Compacto en Esquina Superior Izquierda para Selección A/B (#1 / #2) -->
                    <button
                      type="button"
                      draggable="false"
                      class="inline-flex h-6 items-center justify-center rounded-md transition-all duration-200 cursor-pointer shrink-0 select-none active:scale-95"
                      :class="[
                        getCompareSelectionOrder(sprint.id) === 1
                          ? 'gap-1 border-2 border-[#00E5FF] bg-[#00E5FF] px-2 font-mono text-[11px] font-extrabold text-slate-950 shadow-[0_0_14px_rgba(0,229,255,0.65)] hover:bg-[#00E5FF]/90'
                          : getCompareSelectionOrder(sprint.id) === 2
                            ? 'gap-1 border-2 border-[#BBF900] bg-[#BBF900] px-2 font-mono text-[11px] font-extrabold text-slate-950 shadow-[0_0_14px_rgba(187,249,0,0.65)] hover:bg-[#BBF900]/90'
                            : 'w-6 border border-white/25 bg-white/[0.04] text-transparent hover:border-[#00E5FF] hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)]'
                      ]"
                      :title="
                        getCompareSelectionOrder(sprint.id) === 1
                          ? 'Seleccionado #1 (Parte 1 · Lado Izquierdo) — Clic para desmarcar'
                          : getCompareSelectionOrder(sprint.id) === 2
                            ? 'Seleccionado #2 (Parte 2 · Lado Derecho) — Clic para desmarcar'
                            : 'Seleccionar Sprint para Comparativa A/B'
                      "
                      aria-label="Seleccionar Sprint para Comparativa A/B"
                      @mousedown.stop
                      @click.stop="toggleSprintForComparison(sprint)"
                    >
                      <template v-if="getCompareSelectionOrder(sprint.id) === 1">
                        <Check class="h-3.5 w-3.5 stroke-[3] shrink-0" />
                        <span>#1</span>
                      </template>
                      <template v-else-if="getCompareSelectionOrder(sprint.id) === 2">
                        <Check class="h-3.5 w-3.5 stroke-[3] shrink-0" />
                        <span>#2</span>
                      </template>
                      <span
                        v-else
                        class="h-3.5 w-3.5 rounded-[3px] border border-slate-400/80 pointer-events-none"
                      />
                    </button>

                    <!-- Botón de Arrastre en la caja del sprint -->
                    <span
                      class="inline-flex items-center justify-center h-6 w-6 rounded-md border border-white/10 bg-white/[0.04] text-slate-400 hover:text-[#00E5FF] hover:border-[#00E5FF]/60 hover:bg-[#00E5FF]/10 hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] cursor-grab active:cursor-grabbing transition-all shrink-0 select-none"
                      title="Arrastrar para mover la caja del sprint (subir o bajar con la página)"
                      draggable="true"
                      @dragstart.stop="onSprintDragStart($event, sprint.id)"
                    >
                      <GripVertical class="h-3.5 w-3.5 stroke-[2.2] pointer-events-none" />
                    </span>
                    <!-- Badges de Estado Homologados con Glow y Letras no en negritas -->
                    <span
                      v-if="sprint.status === 'active'"
                      class="badge-sprint-active inline-flex items-center rounded-full bg-[#BBF900] px-3 py-0.5 text-[10px] font-medium text-black uppercase tracking-wider"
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
                      class="inline-flex items-center rounded-full bg-slate-800/80 border border-white/10 px-3 py-0.5 text-[10px] font-medium text-slate-300 uppercase tracking-wider"
                    >
                      {{ sprint.status || 'SIN ESTADO' }}
                    </span>

                    <!-- Badge de Formato y Cantidad de Campos CSV (Homologado: Letra blanca en negrita y borde blanco más grueso) -->
                    <span
                      v-if="resolveSprintCsvFormatBadge(sprint)"
                      class="inline-flex items-center gap-1.5 rounded-full border-2 border-white bg-white/10 px-3 py-0.5 text-[10px] font-mono font-bold text-white uppercase tracking-wider shadow-[0_0_10px_rgba(255,255,255,0.12)]"
                    >
                      <FileSpreadsheet class="h-3 w-3 shrink-0 text-white" />
                      <span>{{ resolveSprintCsvFormatBadge(sprint).label }}</span>
                    </span>

                    <!-- Fechas Agrandadas -->
                    <span v-if="sprint.startDate || sprint.endDate" class="inline-flex items-center gap-1.5 text-sm sm:text-base text-white font-semibold">
                      <Calendar class="h-4.5 w-4.5 text-[#22D3EE] shrink-0" />
                      <span>{{ sprint.startDate }} — {{ sprint.endDate }}</span>
                    </span>
                  </div>

                  <div>
                    <h3 class="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                      {{ sprint.name }}
                    </h3>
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
                        ? 'bg-[#BBF900] text-black shadow-[0_0_18px_rgba(187,249,0,0.35)] hover:shadow-[0_0_25px_rgba(0,229,255,0.95)] hover:bg-[#00E5FF] hover:border-[#00E5FF]'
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
                    class="w-full inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-slate-300 transition-all duration-200 hover:border-[#00E5FF] hover:text-white hover:shadow-[0_0_18px_rgba(0,229,255,0.5)] hover:bg-white/[0.08] text-center"
                    @click="openEditSprintModal(sprint)"
                  >
                    <Settings class="h-3.5 w-3.5 text-slate-400" />
                    <span>Configurar Sprint</span>
                  </button>
                </div>
              </div>
            </article>
          </div>

          <!-- Empty State Central (Visible únicamente cuando sprints.length === 0) -->
          <div
            v-else-if="sprints.length === 0"
            class="rounded-2xl border border-white/10 bg-[#171a22]/70 p-12 text-center flex flex-col items-center justify-center"
          >
            <div class="h-12 w-12 rounded-2xl border border-white/10 bg-white/[0.03] flex items-center justify-center text-slate-400 mb-3">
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
              class="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#BBF900] px-4 py-2 text-xs font-bold text-black shadow-[0_0_18px_rgba(187,249,0,0.35)] transition-all duration-200 hover:bg-[#00E5FF] hover:border-[#00E5FF] hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] active:scale-95"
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
            class="flex flex-col sm:flex-row items-center justify-between border-t border-white/10 bg-black/40 px-5 py-3.5 text-xs font-mono text-slate-400 gap-4 rounded-xl"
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
                class="inline-flex h-7 items-center gap-1 rounded-md border border-slate-700/70 bg-[#161a23] px-2.5 text-xs font-mono text-slate-300 hover:border-[#00E5FF] hover:text-[#00E5FF] hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
                    ? 'bg-[#00E5FF] text-black shadow-[0_0_15px_rgba(0,229,255,0.65)]'
                    : 'border border-slate-700/70 bg-[#161a23] text-slate-300 hover:border-[#00E5FF] hover:text-[#00E5FF] hover:shadow-[0_0_12px_rgba(0,229,255,0.4)]'
                ]"
                @click="currentPage = page"
              >
                {{ page }}
              </button>

              <button
                type="button"
                :disabled="currentPage === totalPages"
                class="inline-flex h-7 items-center gap-1 rounded-md border border-slate-700/70 bg-[#161a23] px-2.5 text-xs font-mono text-slate-300 hover:border-[#00E5FF] hover:text-[#00E5FF] hover:shadow-[0_0_12px_rgba(0,229,255,0.4)] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
                  class="h-7 rounded-md border border-slate-700/70 bg-[#161a23] pl-2.5 pr-6 text-xs text-white focus:border-[#00E5FF] focus:shadow-[0_0_12px_rgba(0,229,255,0.4)] focus:outline-none appearance-none cursor-pointer font-bold"
                >
                  <option :value="5">5</option>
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
        Epic Technology Developers, C.A v 2.0.0
      </div>
    </main>

    <!-- Modal de Creación / Configuración de Sprints -->
    <SprintModal
      v-model:open="isSprintModalOpen"
      :model-value="selectedSprintToEdit"
      :is-new="isNewSprint"
      :is-saving="isSavingSprint"
      :project-name="currentProject.name"
      :existing-sprints="productSprints"
      @save="handleSaveSprint"
      @delete="handleRequestDeleteSprint"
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

    <!-- Modal Temporal QA: Comparador A/B en Ventana Dividida (100% Lectura en Memoria) -->
    <SprintParityLabModal
      :open="isParityComparatorOpen"
      :sprint-left="parityLeftSprint"
      :sprint-right="parityRightSprint"
      :all-project-sprints="productSprints"
      :portfolio-name="currentProject.name"
      @close="isParityComparatorOpen = false"
    />
  </div>
</template>

<style scoped>
.badge-sprint-active {
  animation: glow-pulse-cyan 3s infinite ease-in-out;
}

@keyframes glow-pulse-cyan {
  0%,
  100% {
    box-shadow: 0 0 8px rgba(0, 229, 255, 0.3), 0 0 15px rgba(187, 249, 0, 0.25);
  }
  50% {
    box-shadow: 0 0 25px rgba(0, 229, 255, 0.95), 0 0 38px rgba(0, 229, 255, 0.55);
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
</style>
