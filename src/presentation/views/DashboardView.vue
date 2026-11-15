<script setup>
/**
 * ============================================================================
 * Vista Principal: DashboardView.vue (Portafolio & Gestión de Áreas EPIC)
 * Capa: Presentation / Views
 * Descripción:
 *   - Desacoplamiento total:
 *     * `portfolioStore`: Portafolio corporativo (`squads`).
 *     * `areasStore`: Gestión de Áreas / Células técnicas (`areas` + LocalStorage).
 *   - 5 Células iniciales esenciales obligatorias con persistencia anti-borrado.
 *   - Sincronización reactiva inmediata del selector de color en tarjetas y glow.
 *   - Eliminación del botón "Agregar Squad"; adición directa con "+ Agregar dev".
 *   - 4 KPIs superiores editables, Drag & Drop nativo y filtrado exacto.
 * ============================================================================
 */

import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import {
  Server,
  Monitor,
  Smartphone,
  FlaskConical,
  Blocks,
  TriangleAlert,
  Headset,
  GraduationCap,
  Database,
  Cpu,
  Code2,
  Rocket,
  LayoutGrid,
  Layers,
  UserPlus,
  UserCheck,
  Users,
  Folder,
  CirclePlus,
  CircleCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Search,
  Plus,
  SlidersHorizontal,
  ArrowRight,
  Trash2,
  GripVertical,
  Check,
  Shapes,
  Activity,
  Zap,
  Bell,
  BadgeCheck,
  Menu,
  RotateCcw,
  X
} from 'lucide-vue-next'
import { usePortfolioStore } from '../stores/portfolioStore.js'
import { useAreasStore } from '../stores/areasStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { useSprintsStore } from '../stores/sprintsStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import { terminateMetricsWorker } from '../../infrastructure/workers/MetricsWorkerClient.js'
import {
  AREA_CATEGORIES,
  resolveAreaCategory,
  computeDeveloperInitials,
  DEFAULT_AREA_SLUGS,
  DEFAULT_AREA_NAMES,
  DEFAULT_PORTFOLIO_PROJECTS,
  DEFAULT_PROJECT_SLUGS,
  DEFAULT_PROJECT_NAMES,
  formatSequentialId,
  getNextSequentialProjectId
} from '../../domain/entities/Portfolio.js'
import Sidebar from '../components/Sidebar.vue'
import AreaModal from '../components/AreaModal.vue'
import AreaTeamModal from '../components/AreaTeamModal.vue'
import PortfolioModal from '../components/PortfolioModal.vue'
import RestrictedActionModal from '../components/RestrictedActionModal.vue'
import AreaAlertModal from '../components/AreaAlertModal.vue'
import EnvironmentSafetyBadge from '../components/EnvironmentSafetyBadge.vue'
import {
  ACCENT_PALETTE,
  COLOR_OPTIONS,
  ICON_MAP,
  ICON_OPTIONS,
  resolveAccentConfig
} from '../../constants/accentConstants.js'
import epicLogo from '@/assets/epic-logo.png'

// ============================================================================
// 1. CONSUMO DE STORES (DESACOPLAMIENTO ABSOLUTO)
// ============================================================================
const route = useRoute()
const router = useRouter()

// Store 1: Portafolio de Proyectos
const portfolioStore = usePortfolioStore()
const { header, kpis, projects, menuItems, loading: portfolioLoading, error: portfolioError } =
  storeToRefs(portfolioStore)

// Store 2: Células Técnicas (Áreas)
const areasStore = useAreasStore()
const { areas, areasKpis, loading: areasLoading, error: areasError } =
  storeToRefs(areasStore)

// Store 3: Gestión de Personal y Usuarios
const usersStore = useUsersStore()

// Store 4: Gestión de Sprints por Producto (Reactividad en Tiempo Real)
const sprintsStore = useSprintsStore()

// Store 5 & 6: Esquemas y Métricas Dinámicas para Flush Integral
const schemaStore = useSchemaCatalogStore()
const metricsStore = useDynamicMetricsStore()

onMounted(() => {
  if (route.query.tab === 'areas') {
    activeMenu.value = 'areas'
  }
  portfolioStore.fetchDashboardData()
  areasStore.fetchAreas()
  usersStore.syncUsersToAreasStore()
  sprintsStore.initRealtimeSubscription()
})

onUnmounted(() => {
  // Limpieza defensiva del listener onSnapshot de Firestore para prevenir fugas de memoria
  areasStore.unsubscribeRealtimeAreas()
})

// ============================================================================
// 2. CATÁLOGOS VISUALES DE ÍCONOS Y PALETA DE COLORES EPIC (Single Source of Truth)
// ============================================================================
const PROJECT_ICON_MAP = ICON_MAP
const PROJECT_ICON_OPTIONS = ICON_OPTIONS
const PROJECT_COLOR_OPTIONS = COLOR_OPTIONS

const MENU_ICON_MAP = {
  grid: LayoutGrid,
  layers: Layers,
  'user-plus': UserPlus,
  users: Users
}

const KPI_ICON_MAP = {
  shapes: Shapes,
  pulse: Activity,
  sprint: Zap,
  bell: Bell,
  users: Users,
  'user-check': UserCheck,
  academic: GraduationCap,
  rocket: Rocket,
  activity: Activity,
  zap: Zap
}

function resolveProjectIcon(iconKey) {
  return PROJECT_ICON_MAP[iconKey] || Server
}

function resolveMenuIcon(iconKey) {
  return MENU_ICON_MAP[iconKey] || LayoutGrid
}

function resolveKpiIcon(iconKey) {
  return KPI_ICON_MAP[iconKey] || PROJECT_ICON_MAP[iconKey] || Shapes
}

function getColorOption(tone) {
  return (
    PROJECT_COLOR_OPTIONS.find((opt) => opt.id === tone) ||
    PROJECT_COLOR_OPTIONS[0]
  )
}

function getAccentBadgeClasses(tone) {
  return getColorOption(tone).badge
}

function getAccentTextClasses(tone) {
  return getColorOption(tone).text
}

function getAccentTopLineClasses(tone) {
  return getColorOption(tone).topLine
}

function getKpiValueClasses(tone) {
  const map = {
    white: 'text-white',
    lime: 'text-lime-300',
    blue: 'text-sky-400',
    rose: 'text-rose-500',
    amber: 'text-amber-400',
    purple: 'text-purple-400',
    emerald: 'text-emerald-400'
  }
  return map[tone] || map.white
}

/**
 * Resplandor dinámico (Glow) sincronizado instantáneamente con el color de acento (11 variantes).
 */
function getCardGlowClasses(accent = 'lime', isDragged = false, isDragOver = false) {
  if (isDragged) {
    return 'z-20 scale-[1.02] border-white/40 bg-[#141b18] ring-2 ring-white/60 shadow-[0_0_36px_rgba(255,255,255,0.25),0_16px_36px_rgba(0,0,0,0.85)] opacity-95'
  }

  if (isDragOver) {
    return 'scale-[1.01] border-dashed border-white/40 bg-white/[0.04] ring-1 ring-white/30 shadow-[0_0_22px_rgba(255,255,255,0.15)]'
  }

  const map = {
    lime: 'border-white/10 hover:-translate-y-1 hover:border-lime-400/50 hover:bg-[#121712] hover:shadow-[0_0_30px_rgba(163,230,53,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    blue: 'border-white/10 hover:-translate-y-1 hover:border-sky-400/50 hover:bg-[#0f1722] hover:shadow-[0_0_30px_rgba(56,189,248,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    rose: 'border-white/10 hover:-translate-y-1 hover:border-rose-500/50 hover:bg-[#1c1216] hover:shadow-[0_0_30px_rgba(244,63,94,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    amber: 'border-white/10 hover:-translate-y-1 hover:border-amber-400/50 hover:bg-[#1b1710] hover:shadow-[0_0_30px_rgba(251,191,36,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    purple: 'border-white/10 hover:-translate-y-1 hover:border-purple-400/50 hover:bg-[#171220] hover:shadow-[0_0_30px_rgba(192,132,252,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    emerald: 'border-white/10 hover:-translate-y-1 hover:border-emerald-400/50 hover:bg-[#101b16] hover:shadow-[0_0_30px_rgba(52,211,153,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    indigo: 'border-white/10 hover:-translate-y-1 hover:border-indigo-500/50 hover:bg-[#131424] hover:shadow-[0_0_30px_rgba(99,102,241,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    orange: 'border-white/10 hover:-translate-y-1 hover:border-orange-400/50 hover:bg-[#1f1610] hover:shadow-[0_0_30px_rgba(251,146,60,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    cyan: 'border-white/10 hover:-translate-y-1 hover:border-cyan-400/50 hover:bg-[#0c181c] hover:shadow-[0_0_30px_rgba(6,182,212,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    cobalt: 'border-white/10 hover:-translate-y-1 hover:border-blue-500/50 hover:bg-[#0f1524] hover:shadow-[0_0_30px_rgba(59,130,246,0.22),0_12px_28px_rgba(0,0,0,0.7)]',
    crimson: 'border-white/10 hover:-translate-y-1 hover:border-red-500/50 hover:bg-[#1f1012] hover:shadow-[0_0_30px_rgba(239,68,68,0.22),0_12px_28px_rgba(0,0,0,0.7)]'
  }
  return map[accent] || map.lime
}

/**
 * Estilos sincronizados para el switch de activación según el color de acento.
 * Funciona dinámicamente con las 11 variantes de la paleta centralizada.
 */
function getToggleTrackClasses(accent = 'lime', isActive = true) {
  if (!isActive) {
    return 'bg-white/[0.04] border border-white/10 text-slate-500'
  }
  return 'shadow-xs'
}

function getToggleThumbClasses(accent = 'lime', isActive = true) {
  if (!isActive) {
    return 'translate-x-0.5 bg-slate-500'
  }
  return 'translate-x-5'
}

function getToggleTrackStyle(accent = 'lime', isActive = true) {
  if (!isActive) {
    return {
      backgroundColor: 'rgba(255, 255, 255, 0.04)',
      borderColor: 'rgba(255, 255, 255, 0.12)',
      boxShadow: 'none'
    }
  }
  const pal = ACCENT_PALETTE[accent] || ACCENT_PALETTE.lime
  return {
    backgroundColor: pal.badgeBg || `${pal.hex}22`,
    borderColor: pal.border || `${pal.hex}66`,
    boxShadow: `0 0 12px ${pal.hex}25`
  }
}

function getToggleThumbStyle(accent = 'lime', isActive = true) {
  if (!isActive) {
    return {
      backgroundColor: '#64748b',
      boxShadow: 'none'
    }
  }
  const pal = ACCENT_PALETTE[accent] || ACCENT_PALETTE.lime
  return {
    backgroundColor: pal.hex,
    boxShadow: `0 0 10px ${pal.hex}`
  }
}

function getAccentButtonClasses(accent = 'lime') {
  return 'border transition hover:opacity-90'
}

function getAccentButtonStyle(accent = 'lime') {
  const pal = ACCENT_PALETTE[accent] || ACCENT_PALETTE.lime
  return {
    backgroundColor: pal.badgeBg || `${pal.hex}20`,
    borderColor: pal.border || `${pal.hex}66`,
    color: pal.badgeText || pal.hex
  }
}

function getAccentBadgeStyle(accent = 'lime') {
  const pal = ACCENT_PALETTE[accent] || ACCENT_PALETTE.lime
  return {
    backgroundColor: pal.badgeBg,
    borderColor: pal.badgeBorder,
    color: pal.badgeText
  }
}

// ============================================================================
// 3. ESTADO LOCAL DE NAVEGACIÓN Y PORTAFOLIO
// ============================================================================
const isSidebarCollapsed = ref(false)
const isMobileMenuOpen = ref(false)
const activeMenu = ref('dashboard')

function selectMenuItem(itemId) {
  activeMenu.value = itemId
  isMobileMenuOpen.value = false
}

const isEditingHeaderTitle = ref(false)
const editableTitleDraft = ref('')

const isEditingHeaderDescription = ref(false)
const editableDescriptionDraft = ref('')

const searchQuery = ref('')

function toggleSidebar() {
  isSidebarCollapsed.value = !isSidebarCollapsed.value
}

function startEditingTitle() {
  editableTitleDraft.value = header.value.title
  isEditingHeaderTitle.value = true
}

async function commitTitleEdit() {
  if (!isEditingHeaderTitle.value) return
  isEditingHeaderTitle.value = false
  await portfolioStore.updateHeaderTitle(editableTitleDraft.value)
}

function startEditingDescription() {
  editableDescriptionDraft.value = header.value.description
  isEditingHeaderDescription.value = true
}

async function commitDescriptionEdit() {
  if (!isEditingHeaderDescription.value) return
  isEditingHeaderDescription.value = false
  await portfolioStore.updateHeaderDescription(editableDescriptionDraft.value)
}

const filteredProjects = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  if (!query) return projects.value

  return projects.value.filter(
    (project) =>
      project.name.toLowerCase().includes(query) ||
      project.description.toLowerCase().includes(query)
  )
})

// ============================================================================
// 4. LÓGICA DE GESTIÓN DE ÁREAS (AREAS STORE)
// ============================================================================
const quickAreaName = ref('')
const quickAreaInputRef = ref(null)
const isCreatingQuickArea = ref(false)
const selectedAreaFilter = ref('ALL')
const areaSearchQuery = ref('')

// Estado para Modal de Validación / Duplicados en Creación (Sustituye Toasts Planos)
const creationAlertState = ref({
  open: false,
  title: 'Aviso de Validación',
  message: '',
  type: 'warning'
})

function triggerCreationAlert(title, message, type = 'warning') {
  creationAlertState.value = {
    open: true,
    title,
    message,
    type
  }
}

async function handleQuickCreateArea() {
  const clean = quickAreaName.value.trim()
  if (!clean) {
    triggerCreationAlert(
      'Nombre Obligatorio',
      'Debes ingresar un nombre para la célula o área técnica antes de registrarla.',
      'warning'
    )
    return
  }

  // Restricción anti-duplicados por nombre (case-insensitive)
  const isDuplicate = areas.value.some(
    (a) => a.name.trim().toLowerCase() === clean.toLowerCase()
  )
  if (isDuplicate) {
    triggerCreationAlert(
      'Célula Duplicada',
      `Ya existe una célula técnica registrada con el nombre «${clean}». No se permiten nombres duplicados.`,
      'error'
    )
    return
  }

  if (isCreatingQuickArea.value) return

  isCreatingQuickArea.value = true
  try {
    const created = await areasStore.createQuickArea(clean)
    if (created) {
      quickAreaName.value = ''
      selectedAreaFilter.value = 'ALL'
      triggerCreationAlert(
        'Célula Creada Con Éxito',
        `La célula técnica «${created.name}» fue registrada y habilitada correctamente en el sistema.`,
        'success'
      )
    }
  } catch (err) {
    triggerCreationAlert(
      'Error de Creación',
      err instanceof Error ? err.message : 'Error inesperado al crear el área.',
      'error'
    )
  } finally {
    isCreatingQuickArea.value = false
  }
}

function handleMobileTopPlusClick() {
  if (activeMenu.value === 'areas') {
    openCreateAreaModal()
  } else {
    openCreateProjectModal()
  }
}

/**
 * Filtros rápidos dinámicos generados automáticamente a partir de las células activas en el sistema.
 * Se actualizan instantáneamente al crear, editar o eliminar cualquier área (nueva o preexistente).
 */
const areaFilterOptions = computed(() => {
  const options = [{ id: 'ALL', label: `Todas (${areas.value.length})` }]
  for (const area of areas.value) {
    if (area?.id && area?.name) {
      options.push({
        id: area.id,
        label: area.name
      })
    }
  }
  return options
})

// Auto-reset seguro: si el área seleccionada es eliminada, vuelve suavemente a 'ALL'
watch(areaFilterOptions, (options) => {
  if (selectedAreaFilter.value !== 'ALL') {
    const exists = options.some((opt) => opt.id === selectedAreaFilter.value)
    if (!exists) {
      selectedAreaFilter.value = 'ALL'
    }
  }
})

const filteredAreas = computed(() => {
  const query = areaSearchQuery.value.trim().toLowerCase()

  return areas.value.filter((area) => {
    // 1. Filtro dinámico por píldora (id exacto del área, nombre o categoría)
    if (selectedAreaFilter.value !== 'ALL') {
      const isMatch =
        area.id === selectedAreaFilter.value ||
        area.name.toLowerCase() === selectedAreaFilter.value.toLowerCase() ||
        (area.category && area.category === selectedAreaFilter.value)
      if (!isMatch) {
        return false
      }
    }

    // 2. Filtro por buscador
    if (!query) return true

    const haystack = [
      area.name,
      area.tag,
      area.description,
      area.techLead,
      area.techLeadRole,
      ...getAreaDevelopers(area).map((d) => d.name)
    ]
      .join(' ')
      .toLowerCase()

    return haystack.includes(query)
  })
})

function getAreaDevelopers(area) {
  if (!area) return []
  const matchingUsers = usersStore.users.filter((u) => {
    if (u.areaId && area.id && u.areaId === area.id) return true
    const uAreaName = String(u.areaName || '').trim().toLowerCase()
    const aName = String(area.name || '').trim().toLowerCase()
    return uAreaName && aName && (uAreaName === aName || aName.includes(uAreaName))
  }).sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))

  if (matchingUsers.length > 0) {
    return matchingUsers.map((u) => ({
      id: u.id,
      name: u.name,
      role: u.role,
      initials: u.initials || computeDeveloperInitials(u.name),
      avatarUrl: u.avatarUrl,
      isApprover: Boolean(u.isApprover),
      isQaCertifier: Boolean(u.isQaCertifier)
    }))
  }

  return area.developers || []
}

function resolveAreaSemanticBadge(area) {
  if (area.tag && area.tag !== 'Sin descripción') {
    return area.tag.toUpperCase()
  }
  const cat = resolveAreaCategory(area)
  const map = {
    backend: 'BACKEND CORE',
    web: 'APP WEB',
    mobile: 'MOBILE APP',
    blockchain: 'BLOCKCHAIN',
    qa: 'QA & TESTING',
    devops: 'INFRAESTRUCTURA & DEVOPS'
  }
  return map[cat] || 'SQUAD'
}

function formatDeveloperChipName(fullName = '') {
  const clean = String(fullName).trim()
  if (!clean) return 'Dev'
  if (clean.includes('.')) return clean

  const parts = clean.split(/\s+/).filter(Boolean)
  if (parts.length <= 1) return clean
  return `${parts[0][0].toUpperCase()}. ${parts.slice(1).join(' ')}`
}

// ============================================================================
// 5. CÁLCULO Y PERSONALIZACIÓN DE LOS 2 KPIS SUPERIORES DE ÁREAS
// ============================================================================
const areaCalculatedKpis = computed(() => {
  const totalAreas = areas.value.length
  const activeAreas = areas.value.filter((a) => a.active)
  const activeCount = activeAreas.length
  const activePct = totalAreas > 0 ? Math.round((activeCount / totalAreas) * 100) : 0

  const totalAssignedDevs = areas.value.reduce(
    (sum, a) => sum + getAreaDevelopers(a).length,
    0
  )

  return {
    totalAreas,
    activeCount,
    activePct,
    totalAssignedDevs
  }
})

function getAreaKpiDisplayValue(kpiId) {
  const data = areaCalculatedKpis.value
  switch (kpiId) {
    case 'active_areas':
      return String(data.activeCount)
    case 'assigned_devs':
      return String(data.totalAssignedDevs)
    default:
      return '0'
  }
}

function getAreaKpiDisplaySubtext(kpi) {
  const data = areaCalculatedKpis.value
  switch (kpi.id) {
    case 'active_areas':
      return kpi.subtitle.includes('%')
        ? kpi.subtitle
        : `${data.activePct}% ${kpi.subtitle || 'operativas'}`
    case 'assigned_devs':
      return kpi.subtitle || 'Asignados en células activas'
    default:
      return kpi.subtitle || ''
  }
}

// Modal de edición de KPIs superiores
const kpiModalState = ref({
  open: false,
  isSaving: false,
  id: '',
  title: '',
  subtitle: '',
  icon: 'shapes',
  accent: 'lime'
})

function openEditKpiModal(kpi) {
  kpiModalState.value = {
    open: true,
    isSaving: false,
    id: kpi.id,
    title: kpi.title,
    subtitle: kpi.subtitle,
    icon: kpi.icon || 'shapes',
    accent: kpi.accent || 'lime'
  }
}

async function saveKpiModal() {
  if (!kpiModalState.value.title.trim() || kpiModalState.value.isSaving) return

  kpiModalState.value.isSaving = true
  try {
    await areasStore.updateAreaKpi(kpiModalState.value)
    kpiModalState.value.open = false
  } finally {
    kpiModalState.value.isSaving = false
  }
}

// ============================================================================
// 6. DRAG & DROP EN ÁREAS Y PORTAFOLIO
// ============================================================================
// A. Áreas
const draggedAreaId = ref(null)
const dragOverAreaId = ref(null)

function onAreaDragStart(event, areaId) {
  draggedAreaId.value = areaId
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(areaId))
  }
}

function onAreaDragOver(areaId) {
  if (!draggedAreaId.value || draggedAreaId.value === areaId) return
  dragOverAreaId.value = areaId
}

function onAreaDragLeave(areaId) {
  if (dragOverAreaId.value === areaId) {
    dragOverAreaId.value = null
  }
}

async function onAreaDrop(targetAreaId) {
  const sourceId = draggedAreaId.value
  draggedAreaId.value = null
  dragOverAreaId.value = null

  if (!sourceId || sourceId === targetAreaId) return

  const reordered = [...areas.value]
  const fromIndex = reordered.findIndex((item) => item.id === sourceId)
  const toIndex = reordered.findIndex((item) => item.id === targetAreaId)

  if (fromIndex === -1 || toIndex === -1) return

  const [movedCard] = reordered.splice(fromIndex, 1)
  reordered.splice(toIndex, 0, movedCard)

  await areasStore.reorderAreas(reordered)
}

function onAreaDragEnd() {
  draggedAreaId.value = null
  dragOverAreaId.value = null
}

// B. Portafolio
const draggedProjectId = ref(null)
const dragOverProjectId = ref(null)

function onProjectDragStart(event, projectId) {
  draggedProjectId.value = projectId
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(projectId))
  }
}

function onProjectDragOver(projectId) {
  if (!draggedProjectId.value || draggedProjectId.value === projectId) return
  dragOverProjectId.value = projectId
}

function onProjectDragLeave(projectId) {
  if (dragOverProjectId.value === projectId) {
    dragOverProjectId.value = null
  }
}

async function onProjectDrop(targetProjectId) {
  const sourceId = draggedProjectId.value
  draggedProjectId.value = null
  dragOverProjectId.value = null

  if (!sourceId || sourceId === targetProjectId) return

  const reordered = [...projects.value]
  const fromIndex = reordered.findIndex((item) => item.id === sourceId)
  const toIndex = reordered.findIndex((item) => item.id === targetProjectId)

  if (fromIndex === -1 || toIndex === -1) return

  const [movedCard] = reordered.splice(fromIndex, 1)
  reordered.splice(toIndex, 0, movedCard)

  await portfolioStore.reorderProjects(reordered)
}

function onProjectDragEnd() {
  draggedProjectId.value = null
  dragOverProjectId.value = null
}

// ============================================================================
// 7. MODALES DESACOPLADOS (SIN CAPACIDAD NI REPOSITORIOS)
// ============================================================================
// Modal de Detalle de Equipo y Personal Asignado a la Célula
const isAreaTeamModalOpen = ref(false)
const selectedAreaForTeamModal = ref(null)

function openAreaTeamModal(area) {
  if (!area) return
  selectedAreaForTeamModal.value = area
  isAreaTeamModalOpen.value = true
}

// Modal de Área / Squad
const areaModalState = ref({
  open: false,
  isNew: false,
  isSaving: false,
  id: '',
  name: '',
  category: 'backend',
  tag: '',
  description: '',
  techLead: '',
  techLeadRole: '',
  active: true,
  accent: 'lime',
  icon: 'server',
  isDefault: false
})

function openCreateAreaModal() {
  areaModalState.value = {
    open: true,
    isNew: true,
    isSaving: false,
    id: '',
    name: '',
    category: 'backend',
    tag: '',
    description: '',
    techLead: '',
    techLeadRole: '',
    active: true,
    accent: 'lime',
    icon: 'server',
    isDefault: false
  }
}

function openConfigureAreaModal(area) {
  areaModalState.value = {
    open: true,
    isNew: false,
    isSaving: false,
    id: area.id,
    name: area.name,
    category: resolveAreaCategory(area),
    tag: area.tag || '',
    description: area.description || area.tag || '',
    techLead: area.techLead || '',
    techLeadRole: area.techLeadRole || '',
    active: typeof area.active === 'boolean' ? area.active : true,
    accent: area.accent || 'lime',
    icon: area.icon || 'server',
    isDefault: !!area.isDefault
  }
}

async function saveAreaModal() {
  const cleanName = areaModalState.value.name.trim()
  if (!cleanName) {
    triggerCreationAlert(
      'Nombre Obligatorio',
      'Debes ingresar un nombre para la célula o área técnica antes de registrarla.',
      'warning'
    )
    return
  }

  // Restricción anti-duplicados por nombre (case-insensitive)
  const isDuplicate = areas.value.some(
    (a) =>
      (!areaModalState.value.isNew ? a.id !== areaModalState.value.id : true) &&
      a.name.trim().toLowerCase() === cleanName.toLowerCase()
  )
  if (isDuplicate) {
    triggerCreationAlert(
      'Célula Duplicada',
      `Ya existe otra célula técnica registrada con el nombre «${cleanName}». No se permiten nombres duplicados.`,
      'error'
    )
    return
  }

  if (areaModalState.value.isSaving) return
  areaModalState.value.isSaving = true
  try {
    if (areaModalState.value.isNew) {
      await areasStore.createArea({
        name: cleanName,
        category: areaModalState.value.category,
        tag: areaModalState.value.tag || cleanName.toUpperCase(),
        description: areaModalState.value.description || cleanName.toUpperCase(),
        active: areaModalState.value.active,
        accent: areaModalState.value.accent,
        icon: areaModalState.value.icon
      })
      triggerCreationAlert(
        'Célula Creada Con Éxito',
        `La célula técnica «${cleanName}» se registró y persistió correctamente.`,
        'success'
      )
    } else {
      await areasStore.updateArea({
        id: areaModalState.value.id,
        name: cleanName,
        category: areaModalState.value.category,
        tag: areaModalState.value.tag,
        description: areaModalState.value.description || areaModalState.value.tag,
        techLead: areaModalState.value.techLead,
        techLeadRole: areaModalState.value.techLeadRole,
        active: areaModalState.value.active,
        accent: areaModalState.value.accent,
        icon: areaModalState.value.icon
      })
      triggerCreationAlert(
        'Célula Actualizada',
        `La configuración de la célula «${cleanName}» se guardó exitosamente.`,
        'success'
      )
    }
    areaModalState.value.open = false
  } catch (err) {
    triggerCreationAlert(
      'Error de Célula',
      err instanceof Error ? err.message : 'Error al guardar el área.',
      'error'
    )
  } finally {
    areaModalState.value.isSaving = false
  }
}

// Modal de Portafolio
const projectModalState = ref({
  open: false,
  isNew: true,
  isSaving: false,
  id: '',
  name: '',
  code: '001',
  active: true,
  description: '',
  accent: 'lime',
  icon: 'server',
  isDefault: false
})

/**
 * Abre el modal para dar de alta un nuevo proyecto en el portafolio.
 * Calcula automáticamente el siguiente ID secuencial disponible (ej. '008').
 */
function openCreateProjectModal() {
  const nextId = getNextSequentialProjectId(projects.value)
  projectModalState.value = {
    open: true,
    isNew: true,
    isSaving: false,
    id: '',
    name: '',
    code: nextId,
    active: true,
    description: '',
    accent: 'lime',
    icon: 'server',
    isDefault: false
  }
}

/**
 * Abre el modal para editar y configurar un proyecto existente.
 * Carga su ID secuencial y su estado de protección base.
 * @param {Object} project Proyecto a configurar
 */
function openConfigureProjectModal(project) {
  projectModalState.value = {
    open: true,
    isNew: false,
    isSaving: false,
    id: project.id,
    name: project.name,
    code: formatSequentialId(project.code) || '001',
    active: typeof project.active === 'boolean' ? project.active : true,
    description:
      project.description === 'Sin descripción' ? '' : (project.description || project.tag || ''),
    accent: project.accent || 'lime',
    icon: project.icon || 'server',
    isDefault: !!project.isDefault
  }
}

/**
 * Navega dinámicamente al Nivel 2: Gestión de Sprints del proyecto.
 * @param {Object} project Proyecto seleccionado
 */
function goToProjectSprints(project) {
  if (!project?.id) return
  router.push(`/proyecto/${project.id}/sprints`)
}

/**
 * Retorna la cantidad reactiva de sprints cargados/registrados para un proyecto.
 * Realiza coincidencia estricta y semántica por ID de producto.
 *
 * @param {Object} project - Proyecto seleccionado
 * @returns {number} Cantidad de sprints cargados
 */
function getProjectSprintCount(project) {
  if (!project?.id) return 0
  const rawId = String(project.id).trim().toLowerCase()
  if (!rawId) return 0

  const allSprints = sprintsStore.sprints || []
  return allSprints.filter((s) => {
    if (!s) return false
    const sPid = String(s.productId || '').trim().toLowerCase()
    return sPid === rawId || sPid === rawId.replace(/^squad-/, '') || `squad-${sPid}` === rawId
  }).length
}

async function saveProjectModal() {
  const cleanName = projectModalState.value.name.trim()
  if (!cleanName) {
    triggerCreationAlert(
      'Nombre Obligatorio',
      'Debes ingresar un nombre para el proyecto antes de guardarlo.',
      'warning'
    )
    return
  }

  // Restricción anti-duplicados por nombre (case-insensitive)
  const isDuplicate = projects.value.some(
    (p) =>
      (!projectModalState.value.isNew ? p.id !== projectModalState.value.id : true) &&
      p.name.trim().toLowerCase() === cleanName.toLowerCase()
  )
  if (isDuplicate) {
    triggerCreationAlert(
      'Proyecto Duplicado',
      `Ya existe un proyecto en el portafolio con el nombre «${cleanName}». No se permiten nombres duplicados.`,
      'error'
    )
    return
  }

  if (projectModalState.value.isSaving) return
  projectModalState.value.isSaving = true
  try {
    const finalCode = formatSequentialId(projectModalState.value.code) || getNextSequentialProjectId(projects.value)
    const payload = {
      ...projectModalState.value,
      code: finalCode,
      isDefault: !!projectModalState.value.isDefault
    }

    if (projectModalState.value.isNew) {
      await portfolioStore.createProject(payload)
      triggerCreationAlert(
        'Proyecto Creado Con Éxito',
        `El proyecto «${cleanName}» (#${finalCode}) fue creado y persistido correctamente en Cloud Firestore.`,
        'success'
      )
    } else {
      await portfolioStore.updateProject(payload)
      triggerCreationAlert(
        'Proyecto Actualizado',
        `La configuración del proyecto «${cleanName}» (#${finalCode}) se guardó exitosamente.`,
        'success'
      )
    }
    projectModalState.value.open = false
  } catch (err) {
    triggerCreationAlert(
      'Error de Proyecto',
      err instanceof Error ? err.message : 'Error inesperado al guardar el proyecto.',
      'error'
    )
  } finally {
    projectModalState.value.isSaving = false
  }
}

// Modal de Acción Restringida (Alta Gama Dark Glassmorphism)
const isRestrictedModalOpen = ref(false)
const restrictedTargetArea = ref(null)
const restrictedTargetType = ref('area')

// Modal de confirmación de eliminación
const deleteConfirmState = ref({
  open: false,
  targetType: 'project',
  id: '',
  name: '',
  isDeleting: false
})

function hasAssignedUsers(areaEntity) {
  if (!areaEntity || !areaEntity.id) return false
  const target = areasStore.areas.find((a) => a.id === areaEntity.id) || areaEntity
  const devs = getAreaDevelopers(target)
  if (devs && devs.length > 0) return true
  return usersStore.users.some((u) => {
    if (u.areaId && (u.areaId === target.id || u.areaId === areaEntity.id)) return true
    const uAreaName = String(u.areaName || '').trim().toLowerCase()
    const aName = String(target.name || areaEntity.name || '').trim().toLowerCase()
    return uAreaName && aName && (uAreaName === aName || aName.includes(uAreaName))
  })
}

function requestDeleteEntity(type, entity) {
  if (type === 'area') {
    if (hasAssignedUsers(entity)) {
      triggerCreationAlert(
        'Acción No Permitida',
        'No se puede eliminar un área con usuarios asignados. Por favor desasigne los usuarios para borrar el área.',
        'warning'
      )
      return
    }
  }

  // Las 5 células predeterminadas obligatorias abren el modal de Acción Restringida
  const isDefaultArea =
    type === 'area' &&
    (entity.isDefault ||
      entity.readonly ||
      DEFAULT_AREA_SLUGS.includes(entity.id) ||
      DEFAULT_AREA_NAMES.includes(String(entity.name || '').trim().toLowerCase()))

  const isDefaultProject =
    type === 'project' &&
    (entity.isDefault ||
      DEFAULT_PROJECT_SLUGS.includes(entity.id) ||
      DEFAULT_PROJECT_NAMES.includes(String(entity.name || '').trim().toLowerCase()))

  if (isDefaultArea || isDefaultProject) {
    restrictedTargetArea.value = { ...entity, isProject: type === 'project' }
    restrictedTargetType.value = type
    isRestrictedModalOpen.value = true
    return
  }

  deleteConfirmState.value = {
    open: true,
    targetType: type,
    id: entity.id,
    name: entity.name,
    isDeleting: false
  }
}

async function handleAdminDeleteArea(targetEntity) {
  if (!targetEntity?.id) return
  try {
    if (targetEntity.isProject || restrictedTargetType.value === 'project') {
      await portfolioStore.deleteProject(targetEntity.id, true)
      projectModalState.value.open = false
      triggerCreationAlert(
        'Proyecto Eliminado',
        `El proyecto base «${targetEntity.name}» fue eliminado del portafolio por el Administrador.`,
        'success'
      )
    } else {
      if (hasAssignedUsers(targetEntity)) {
        triggerCreationAlert(
          'Acción No Permitida',
          'No se puede eliminar un área con usuarios asignados. Por favor desasigne los usuarios para borrar el área.',
          'warning'
        )
        isRestrictedModalOpen.value = false
        restrictedTargetArea.value = null
        return
      }
      await areasStore.deleteArea(targetEntity.id, true)
      areaModalState.value.open = false
      triggerCreationAlert(
        'Célula Eliminada',
        `El área predeterminada «${targetEntity.name}» fue eliminada por el Administrador.`,
        'success'
      )
    }
    isRestrictedModalOpen.value = false
    restrictedTargetArea.value = null
  } catch (err) {
    triggerCreationAlert(
      'Error de Eliminación',
      err instanceof Error ? err.message : 'No se pudo eliminar el elemento.',
      'error'
    )
  }
}

async function confirmDeleteEntity() {
  if (!deleteConfirmState.value.id || deleteConfirmState.value.isDeleting) return

  const targetName = deleteConfirmState.value.name
  const targetType = deleteConfirmState.value.targetType

  if (targetType === 'area') {
    const area = areasStore.areas.find((a) => a.id === deleteConfirmState.value.id) || { id: deleteConfirmState.value.id, name: targetName }
    if (hasAssignedUsers(area)) {
      triggerCreationAlert(
        'Acción No Permitida',
        'No se puede eliminar un área con usuarios asignados. Por favor desasigne los usuarios para borrar el área.',
        'warning'
      )
      deleteConfirmState.value.open = false
      return
    }
  }

  deleteConfirmState.value.isDeleting = true
  try {
    if (targetType === 'area') {
      await areasStore.deleteArea(deleteConfirmState.value.id)
      areaModalState.value.open = false
      triggerCreationAlert(
        'Célula Eliminada',
        `La célula técnica «${targetName}» fue eliminada exitosamente.`,
        'success'
      )
    } else {
      await portfolioStore.deleteProject(deleteConfirmState.value.id)
      projectModalState.value.open = false
      triggerCreationAlert(
        'Proyecto Eliminado',
        `El proyecto «${targetName}» fue eliminado del portafolio exitosamente.`,
        'success'
      )
    }
    deleteConfirmState.value.open = false
  } catch (err) {
    triggerCreationAlert(
      'Error de Eliminación',
      err instanceof Error ? err.message : 'No se pudo eliminar el elemento.',
      'error'
    )
  } finally {
    deleteConfirmState.value.isDeleting = false
  }
}

async function handleRestoreDefaultAreas() {
  try {
    await areasStore.restoreDefaultAreas()
    triggerCreationAlert(
      'Áreas Base Restauradas',
      'Se han restaurado las 5 células oficiales esenciales en Cloud Firestore y en el panel con éxito.',
      'success'
    )
  } catch (err) {
    triggerCreationAlert(
      'Error de Restauración',
      err instanceof Error ? err.message : 'No se pudieron restaurar las áreas base.',
      'error'
    )
  }
}

async function handleRestoreDefaultPortfolio() {
  try {
    await portfolioStore.restoreDefaultPortfolio()
    triggerCreationAlert(
      'Portafolio Base Restaurado',
      'Se han restaurado los proyectos base oficiales del portafolio en Cloud Firestore con éxito.',
      'success'
    )
  } catch (err) {
    triggerCreationAlert(
      'Error de Restauración',
      err instanceof Error ? err.message : 'No se pudo restaurar el portafolio base.',
      'error'
    )
  }
}

const isDevMode = import.meta.env.DEV

</script>

<template>
  <div class="relative flex min-h-screen w-full flex-col md:flex-row bg-[#0b0d10] text-slate-100 overflow-x-hidden">

    <!-- Fondo oscuro (overlay) móvil para sidebar -->
    <div
      v-if="isMobileMenuOpen"
      class="fixed inset-0 z-40 bg-black bg-opacity-50"
      @click="isMobileMenuOpen = false"
    ></div>

    <!-- ======================================================================
         BARRA SUPERIOR MÓVIL (< 768px)
         ====================================================================== -->
    <header class="mobile-top-bar sticky top-0 z-30 flex h-14 w-full items-center justify-between border-b border-white/10 bg-[#0e1014]/90 px-4 backdrop-blur-md md:hidden">
      <button
        type="button"
        title="Abrir menú"
        class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
        @click="isMobileMenuOpen = true"
      >
        <Menu class="h-5 w-5" />
      </button>

      <RouterLink to="/" class="flex items-center justify-center">
        <img
          :src="epicLogo"
          alt="EPIC ewallet"
          class="h-6 w-auto object-contain select-none"
          draggable="false"
        />
      </RouterLink>

      <!-- Botón + en móvil solo para Portafolio (en Gestión de Áreas se oculta por limpieza de UI) -->
      <button
        v-if="activeMenu !== 'areas'"
        type="button"
        title="Crear Proyecto"
        class="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-lime-400/30 bg-lime-400/10 p-0 text-lime-300 transition-all duration-200 hover:bg-lime-400/20 hover:border-[#00E5FF] hover:shadow-[0_0_18px_rgba(0,229,255,0.6)] active:scale-95"
        @click="handleMobileTopPlusClick"
      >
        <Plus class="h-5 w-5 stroke-[2.4]" />
      </button>
      <div v-else class="w-10 h-10 shrink-0" aria-hidden="true" />
    </header>

    <!-- ======================================================================
         1. SIDEBAR CON GLASSMORPHISM Y CONTADOR EN VIVO (Modularizado)
         ====================================================================== -->
    <Sidebar
      :active-menu="activeMenu"
      :areas-count="areas.length"
      :is-mobile-open="isMobileMenuOpen"
      @update:is-mobile-open="isMobileMenuOpen = $event"
      @select:menu="selectMenuItem"
    />

    <!-- ======================================================================
         2. ÁREA DE CONTENIDO PRINCIPAL
         ====================================================================== -->
    <main class="portfolio-content-area min-w-0 flex-1 overflow-x-hidden w-full max-w-full px-4 py-5 sm:px-6 md:px-8 box-border flex flex-col">
      <div
        v-if="activeMenu === 'areas' ? areasError : portfolioError"
        class="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300"
      >
        {{ activeMenu === 'areas' ? areasError : portfolioError }}
      </div>

      <!-- ====================================================================
           MÓDULO A: GESTIÓN DE ÁREAS (`activeMenu === 'areas'`)
           ==================================================================== -->
      <div v-if="activeMenu === 'areas'" class="w-full min-w-0 space-y-5">
        <!-- Migas de Pan Estilo Etiquetas Homologadas y Badge de Entorno Estático -->
        <div class="border-b border-white/10 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <nav aria-label="Ruta de navegación" class="flex items-center gap-2 text-xs sm:text-sm font-mono text-slate-300 flex-wrap">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-300 transition-all duration-200 hover:text-white hover:border-[#00E5FF] hover:shadow-[0_0_18px_rgba(0,229,255,0.7)] cursor-pointer"
              @click="selectMenuItem('dashboard')"
            >
              <Layers class="h-4 w-4 text-slate-400" />
              <span>Portafolios</span>
            </button>

            <span class="text-slate-500 font-mono text-sm px-0.5 select-none">/</span>

            <span class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-300">
              <Folder class="h-4 w-4 text-slate-400" />
              <span>Configuración de Áreas</span>
            </span>

            <span class="text-slate-500 font-mono text-sm px-0.5 select-none">/</span>

            <span
              class="inline-flex items-center gap-1.5 rounded-lg border border-[#BBF900]/40 bg-[#BBF900]/10 px-3.5 py-1.5 font-bold text-[#BBF900] shadow-[0_0_15px_rgba(187,249,0,0.25)] transition-all duration-200 hover:border-[#00E5FF] hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] truncate"
              aria-current="page"
            >
              <span class="h-1.5 w-1.5 rounded-full bg-[#BBF900] shadow-[0_0_8px_#BBF900]" />
              <span>Gestión de Áreas</span>
            </span>
          </nav>

          <!-- Indicador Estático de Seguridad de Entorno -->
          <EnvironmentSafetyBadge />
        </div>

        <!-- Cabecera: Creación de Áreas -->
        <section
          aria-label="Creación de Áreas de desarrollo"
          class="rounded-2xl border border-white/10 bg-white/[0.02] p-4 sm:p-6 backdrop-blur-md space-y-4"
        >
          <!-- Título y Descripción -->
          <div class="flex items-center gap-3.5">
            <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-lime-400/30 bg-lime-400/10 text-lime-300">
              <Layers class="h-5 w-5" />
            </div>

            <div class="min-w-0">
              <h1 class="text-base sm:text-lg font-bold tracking-tight text-white">
                Creación de Áreas de desarrollo
              </h1>
              <p class="mt-0.5 text-xs text-slate-400">
                Configure células de ingeniería, defina el líder técnico de área y gestione los desarrolladores asignados.
              </p>
            </div>
          </div>

          <!-- Barra Horizontal: Input + Crear + Restaurar -->
          <div>
            <label
              for="quick-area-name-input"
              class="mb-2 block text-xs font-medium text-slate-300"
            >
              Nombre del Área <span class="text-lime-300">*</span>
            </label>

            <form
              class="flex flex-col gap-3 sm:flex-row sm:items-center flex-wrap"
              @submit.prevent="handleQuickCreateArea"
            >
              <div class="relative w-full sm:w-80 md:w-96 min-w-0">
                <Folder class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  id="quick-area-name-input"
                  ref="quickAreaInputRef"
                  v-model="quickAreaName"
                  type="text"
                  placeholder="Ej. Infraestructura & DevOps"
                  class="w-full rounded-xl border border-white/10 bg-[#0b0d10]/80 py-2.5 pr-4 pl-10 text-sm text-white placeholder-slate-500 transition focus:border-lime-400/40 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                :disabled="isCreatingQuickArea"
                class="inline-flex w-full sm:w-auto px-5 py-2.5 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-transparent bg-lime-400 text-black font-semibold text-xs tracking-wide transition-all duration-200 hover:bg-lime-300 hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CirclePlus class="h-4 w-4 shrink-0 stroke-[2.2]" />
                <span>
                  {{ isCreatingQuickArea ? 'CREANDO ÁREA...' : '+ CREAR Y HABILITAR ÁREA' }}
                </span>
              </button>
            </form>
          </div>
        </section>

        <!-- 3. Cajas de KPIs Superiores (Editables y Personalizables: 2 Métricas Principales) -->
        <section
          aria-label="Indicadores de gestión de áreas"
          class="areas-kpi-grid grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <article
            v-for="kpi in areasKpis.filter((k) => k.id !== 'avg_devs' && k.id !== 'tech_leads')"
            :key="kpi.id"
            class="group relative min-w-0 flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.02] p-4 sm:p-5 backdrop-blur-md transition duration-200 hover:border-white/20"
          >
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex items-center gap-1.5">
                <p class="truncate text-xs font-medium text-slate-400">
                  {{ kpi.title }}
                </p>

                <button
                  type="button"
                  title="Personalizar indicador"
                  class="cursor-pointer text-slate-400 opacity-40 transition hover:opacity-100 hover:text-white p-0.5"
                  @click="openEditKpiModal(kpi)"
                >
                  <Pencil class="h-3 w-3" />
                </button>
              </div>

              <p class="font-mono text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                {{ getAreaKpiDisplayValue(kpi.id) }}
              </p>

              <p
                class="inline-flex items-center gap-1.5 text-[11px] font-medium"
                :class="getAccentTextClasses(kpi.accent)"
              >
                <CircleCheck
                  v-if="kpi.id === 'active_areas'"
                  class="h-3.5 w-3.5 shrink-0"
                />
                <Users v-else-if="kpi.id === 'assigned_devs'" class="h-3.5 w-3.5 shrink-0" />
                <Zap v-else class="h-3.5 w-3.5 shrink-0" />
                <span class="truncate">{{ getAreaKpiDisplaySubtext(kpi) }}</span>
              </p>
            </div>

            <div
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-transform duration-200 group-hover:scale-105"
              :class="getAccentBadgeClasses(kpi.accent)"
            >
              <component :is="resolveKpiIcon(kpi.icon)" class="h-5 w-5" />
            </div>
          </article>
        </section>

        <!-- Filtros Táctiles y Buscador -->
        <section
          aria-label="Filtros de áreas"
          class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.02] p-3 backdrop-blur-md"
        >
          <div class="flex items-center gap-2 overflow-x-auto no-scrollbar flex-nowrap min-w-0">
            <button
              v-for="filterOpt in areaFilterOptions"
              :key="filterOpt.id"
              type="button"
              class="shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-xs transition whitespace-nowrap"
              :class="
                filterOpt.id === 'ALL' && selectedAreaFilter === 'ALL'
                  ? 'bg-lime-400 text-black font-semibold shadow-xs'
                  : selectedAreaFilter === filterOpt.id
                    ? 'border border-lime-400/30 bg-lime-400/10 font-semibold text-lime-300'
                    : 'border border-white/10 bg-white/[0.03] font-medium text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
              "
              @click="selectedAreaFilter = filterOpt.id"
            >
              {{ filterOpt.label }}
            </button>
          </div>

          <div class="relative w-full lg:w-72 shrink-0">
            <Search class="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              v-model="areaSearchQuery"
              type="text"
              placeholder="Filtrar por nombre o dev..."
              class="w-full rounded-full border border-white/10 bg-[#0b0d10]/80 py-2 pr-4 pl-9 text-xs text-slate-200 placeholder-slate-500 transition focus:border-lime-400/40 focus:outline-none"
            />
          </div>
        </section>

        <!-- Grid de Células de Ingeniería con Drag & Drop y Efecto Glow -->
        <section aria-label="Listado de áreas y squads" class="w-full min-w-0">
          <div
            v-if="areasLoading && areas.length === 0"
            class="rounded-2xl border border-white/10 bg-white/[0.02] py-14 text-center text-sm text-slate-400 backdrop-blur-md"
          >
            Cargando células de ingeniería...
          </div>

          <div
            v-else-if="filteredAreas.length === 0"
            class="rounded-2xl border border-white/10 bg-white/[0.02] py-12 text-center text-sm text-slate-400 backdrop-blur-md"
          >
            No se encontraron áreas que coincidan con el filtro seleccionado.
          </div>

          <!-- Grid Drag & Drop con Glow Dinámico -->
          <div v-else class="areas-squad-grid grid grid-cols-1 xl:grid-cols-2 gap-5">
            <article
              v-for="area in filteredAreas"
              :key="area.id"
              draggable="true"
              class="group relative flex min-w-0 cursor-grab flex-col justify-between overflow-hidden rounded-2xl border bg-[#11141a]/95 p-4 sm:p-5 backdrop-blur-md transition-all duration-300 ease-in-out active:cursor-grabbing"
              :class="[
                getCardGlowClasses(
                  area.accent,
                  draggedAreaId === area.id,
                  dragOverAreaId === area.id
                ),
                !area.active ? 'opacity-70' : ''
              ]"
              @dragstart="onAreaDragStart($event, area.id)"
              @dragover.prevent="onAreaDragOver(area.id)"
              @dragleave="onAreaDragLeave(area.id)"
              @drop.prevent="onAreaDrop(area.id)"
              @dragend="onAreaDragEnd"
              @click="openAreaTeamModal(area)"
            >
              <!-- Línea superior dinámica adaptada al color de acento -->
              <div
                aria-hidden="true"
                class="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r"
                :class="getAccentTopLineClasses(area.accent)"
              />

              <div class="min-w-0">
                <!-- Cabecera: Grip + Icono + Nombre + Badge + Tech Lead + Switch -->
                <div class="flex items-start justify-between gap-3">
                  <div class="flex min-w-0 flex-1 items-start gap-2.5">
                    <div
                      title="Arrastrar para reordenar célula"
                      class="-ml-1 mt-3 cursor-grab text-slate-600 transition group-hover:text-slate-400"
                    >
                      <GripVertical class="h-4 w-4" />
                    </div>

                    <div
                      class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-all duration-200 group-hover:scale-105"
                      :class="getAccentBadgeClasses(area.accent)"
                      :style="getAccentBadgeStyle(area.accent)"
                    >
                      <component :is="resolveProjectIcon(area.icon)" class="h-5 w-5" />
                    </div>

                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <h2 class="truncate text-base sm:text-lg font-bold tracking-tight text-white">
                          {{ area.name }}
                        </h2>

                        <span
                          class="inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase transition-all duration-200"
                          :class="getAccentBadgeClasses(area.accent)"
                          :style="getAccentBadgeStyle(area.accent)"
                        >
                          {{ resolveAreaSemanticBadge(area) }}
                        </span>
                      </div>

                      <p class="mt-1 truncate text-xs text-slate-400">
                        Líder de Área:
                        <span class="font-semibold text-slate-100">
                          {{ area.techLead || 'Sin asignar' }}
                        </span>
                        <span v-if="area.techLeadRole" class="text-slate-400">
                          · {{ area.techLeadRole }}
                        </span>
                      </p>
                    </div>
                  </div>

                  <!-- Controles: Switch + Editar + Eliminar -->
                  <div class="flex shrink-0 items-center gap-1.5" @click.stop>
                    <button
                      type="button"
                      role="switch"
                      :aria-checked="area.active"
                      :title="area.active ? 'Célula habilitada' : 'Célula pausada'"
                      class="inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 border transition-all duration-200"
                      :class="getToggleTrackClasses(area.accent, area.active)"
                      :style="getToggleTrackStyle(area.accent, area.active)"
                      @click="areasStore.toggleAreaActive(area.id)"
                    >
                      <span
                        class="h-4 w-4 rounded-full transition-all duration-200"
                        :class="getToggleThumbClasses(area.accent, area.active)"
                        :style="getToggleThumbStyle(area.accent, area.active)"
                      />
                    </button>

                    <button
                      type="button"
                      title="Editar célula"
                      class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
                      @click="openConfigureAreaModal(area)"
                    >
                      <Pencil class="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      title="Eliminar célula"
                      class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-400"
                      @click="requestDeleteEntity('area', area)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <!-- Sección: Miembros Asignados en Área (QA Asignados para QA, Desarrolladores para el resto) -->
                <div class="mt-4 pt-3 border-t border-white/[0.06] cursor-pointer group/devs" @click.stop="openAreaTeamModal(area)">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                      {{ (area.category === 'qa' || area.name.toLowerCase().includes('qa')) ? 'QA asignados' : 'Desarrolladores en área' }} ({{ getAreaDevelopers(area).length }})
                    </span>

                    <span class="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 group-hover:text-[#00E5FF] transition">
                      <span>Ver detalle</span>
                      <span>&rarr;</span>
                    </span>
                  </div>

                  <!-- Renderizado completo de chips de miembros asignados -->
                  <div class="mt-2.5 flex flex-wrap items-center gap-2 min-h-[28px]">
                    <span
                      v-if="!getAreaDevelopers(area) || getAreaDevelopers(area).length === 0"
                      class="text-xs text-slate-500"
                    >
                      {{ (area.category === 'qa' || area.name.toLowerCase().includes('qa')) ? 'Sin QA asignados en esta área.' : 'Sin ingenieros asignados en esta área.' }}
                    </span>

                    <div
                      v-for="dev in getAreaDevelopers(area)"
                      :key="dev.id"
                      :title="dev.name + (dev.role ? ' — ' + dev.role : '')"
                      class="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b0d10]/80 px-2 py-1 text-xs transition hover:border-white/20"
                    >
                      <div class="relative flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-800 border border-white/10">
                        <span
                          class="font-mono text-[9px] font-bold select-none"
                          :class="getAccentTextClasses(area.accent)"
                          :style="{ color: (ACCENT_PALETTE[area.accent] || ACCENT_PALETTE.lime).hex }"
                        >
                          {{ dev.initials || 'DEV' }}
                        </span>
                        <img
                          v-if="dev.avatarUrl"
                          :src="dev.avatarUrl"
                          :alt="dev.name"
                          class="absolute inset-0 h-full w-full object-cover"
                          loading="lazy"
                          @error="$event.target.style.display = 'none'"
                        />
                      </div>
                      <span class="font-medium text-slate-200">
                        {{ formatDeveloperChipName(dev.name) }}
                      </span>
                      <span
                        v-if="dev.role"
                        class="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[9px] font-medium text-slate-300"
                      >
                        {{ dev.role }}
                      </span>
                      <span
                        v-if="dev.isApprover"
                        title="Aprobador de Código PR/MR"
                        class="text-amber-400 text-[10px]"
                      >
                        ★
                      </span>
                      <span
                        v-if="dev.isQaCertifier"
                        title="Certificador QA"
                        class="text-blue-400 text-[10px]"
                      >
                        ◆
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </article>
          </div>
        </section>
      </div>

      <!-- ====================================================================
           MÓDULO B: PORTAFOLIO CORPORATIVO (`activeMenu === 'dashboard'`)
           ==================================================================== -->
      <div v-else class="w-full space-y-6">
        <!-- Encabezado Editable -->
        <header class="space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div class="flex items-center gap-3">
              <input
                v-if="isEditingHeaderTitle"
                v-model="editableTitleDraft"
                type="text"
                class="rounded-xl border border-lime-400/50 bg-[#121418] px-3.5 py-1 text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white focus:outline-none"
                style="font-size: 2.5rem; font-weight: 800;"
                @blur="commitTitleEdit"
                @keyup.enter="commitTitleEdit"
              />
              <h1
                v-else
                class="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white"
                style="font-size: 2.5rem; font-weight: 800;"
              >
                {{ header.title }}
              </h1>

              <button
                type="button"
                :title="isEditingHeaderTitle ? 'Guardar título' : 'Editar título'"
                class="cursor-pointer rounded-lg p-2 text-slate-400 transition hover:bg-white/5 hover:text-white"
                @click="isEditingHeaderTitle ? commitTitleEdit() : startEditingTitle()"
              >
                <Pencil class="h-5 w-5" />
              </button>
            </div>

            <!-- Indicador Estático de Seguridad de Entorno -->
            <EnvironmentSafetyBadge />
          </div>

          <div class="flex items-start gap-2.5 max-w-4xl">
            <textarea
              v-if="isEditingHeaderDescription"
              v-model="editableDescriptionDraft"
              rows="2"
              class="w-full rounded-xl border border-lime-400/50 bg-[#121418] px-3.5 py-2 text-base sm:text-lg leading-relaxed text-slate-200 focus:outline-none"
              style="font-size: 1.125rem;"
              @blur="commitDescriptionEdit"
              @keyup.enter.exact="commitDescriptionEdit"
            />
            <p
              v-else
              class="text-base sm:text-lg leading-relaxed text-slate-300 font-normal"
              style="font-size: 1.125rem;"
            >
              {{ header.description }}
            </p>

            <button
              type="button"
              :title="isEditingHeaderDescription ? 'Guardar descripción' : 'Editar descripción'"
              class="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-white shrink-0 mt-0.5"
              @click="isEditingHeaderDescription ? commitDescriptionEdit() : startEditingDescription()"
            >
              <Pencil class="h-4 w-4" />
            </button>
          </div>
        </header>

        <!-- KPIs del Portafolio -->
        <section
          v-if="kpis.length > 0"
          aria-label="Indicadores clave"
          class="portfolio-kpi-grid grid grid-cols-1 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          <article
            v-for="kpi in kpis"
            :key="kpi.id"
            class="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] px-5 py-4 backdrop-blur-md transition-colors duration-200 hover:border-white/15"
          >
            <div class="space-y-1">
              <p class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {{ kpi.label }}
              </p>
              <p
                class="font-mono text-2xl font-bold tracking-tight sm:text-[26px]"
                :class="getKpiValueClasses(kpi.valueTone)"
              >
                {{ kpi.value }}
              </p>
              <p v-if="kpi.subtitle" class="text-[11px] text-slate-500">
                {{ kpi.subtitle }}
              </p>
            </div>

            <div
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border"
              :class="getAccentBadgeClasses(kpi.iconTone)"
            >
              <component :is="resolveKpiIcon(kpi.icon)" class="h-4.5 w-4.5" />
            </div>
          </article>
        </section>

        <!-- Barra de Acciones del Portafolio -->
        <section
          aria-label="Acciones de portafolio"
          class="portfolio-actions-bar flex flex-col sm:flex-row items-stretch sm:items-center justify-start gap-4 sm:gap-6"
        >
          <div class="relative w-full sm:w-96 md:w-[420px] max-w-full">
            <Search class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Filtrar proyectos, squads o tecnologías..."
              class="w-full rounded-lg border border-white/10 bg-white/[0.02] py-2.5 pr-12 pl-10 text-xs text-slate-200 placeholder-slate-500 backdrop-blur-md transition focus:border-lime-400/40 focus:outline-none sm:text-[13px]"
            />
            <span class="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
              ⌘K
            </span>
          </div>

          <div class="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              class="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-transparent bg-lime-400 px-4 py-2.5 text-xs font-semibold text-black shadow-[0_0_20px_rgba(163,230,53,0.18)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-lime-300 hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF] active:translate-y-0"
              @click="openCreateProjectModal"
            >
              <Plus class="h-4 w-4 stroke-[2.4]" />
              <span>Crear Proyecto</span>
            </button>
          </div>
        </section>

        <!-- Grid de Proyectos del Portafolio -->
        <section
          aria-label="Proyectos del portafolio"
          class="portfolio-cards-container w-full rounded-2xl border border-white/10 bg-white/[0.02] p-4 sm:p-6 backdrop-blur-md"
        >
          <div v-if="portfolioLoading && projects.length === 0" class="py-14 text-center text-sm text-slate-500">
            Consultando proyectos en Firebase Firestore...
          </div>

          <div
            v-else-if="projects.length === 0"
            class="flex flex-col items-center justify-center py-14 text-center"
          >
            <div class="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-[#14171c] text-slate-500">
              <Shapes class="h-5 w-5" />
            </div>
            <p class="text-sm font-medium text-slate-300">
              No hay proyectos registrados en Firebase
            </p>
            <p class="mt-1 max-w-sm text-xs text-slate-500">
              Crea el primer proyecto del portafolio para almacenarlo en Firestore.
            </p>
            <button
              type="button"
              class="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-transparent bg-lime-400 px-4 py-2 text-xs font-semibold text-black transition-all duration-200 hover:bg-lime-300 hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF]"
              @click="openCreateProjectModal"
            >
              <Plus class="h-3.5 w-3.5 stroke-[2.4]" />
              <span>Crear Primer Proyecto</span>
            </button>
          </div>

          <div
            v-else-if="filteredProjects.length === 0"
            class="py-12 text-center text-sm text-slate-500"
          >
            No se encontraron proyectos que coincidan con "{{ searchQuery }}".
          </div>

          <div v-else class="portfolio-project-grid grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            <article
              v-for="project in filteredProjects"
              :key="project.id"
              draggable="true"
              class="group relative flex cursor-grab flex-col justify-between rounded-xl border bg-[#14171c]/90 p-5 transition-all duration-300 ease-in-out active:cursor-grabbing"
              :class="[
                getCardGlowClasses(project.accent, draggedProjectId === project.id, dragOverProjectId === project.id),
                !project.active ? 'opacity-65 saturate-50 border-amber-500/20 bg-[#0f1115]/85' : ''
              ]"
              @dragstart="onProjectDragStart($event, project.id)"
              @dragover.prevent="onProjectDragOver(project.id)"
              @dragleave="onProjectDragLeave(project.id)"
              @drop.prevent="onProjectDrop(project.id)"
              @dragend="onProjectDragEnd"
            >
              <div>
                <div class="flex items-center gap-3">
                  <div title="Arrastrar para reordenar" class="-ml-1.5 text-slate-600 transition group-hover:text-slate-400">
                    <GripVertical class="h-4 w-4" />
                  </div>

                  <div
                    class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-transform duration-300 group-hover:scale-105"
                    :class="getAccentBadgeClasses(project.accent)"
                  >
                    <component :is="resolveProjectIcon(project.icon)" class="h-4.5 w-4.5" />
                  </div>

                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2 flex-wrap">
                      <span
                        v-if="project.code"
                        class="shrink-0 rounded-md bg-white/[0.08] border border-white/15 px-2 py-0.5 text-xs font-mono font-bold text-slate-200 tracking-wide shadow-xs"
                        :title="'Identificador: ' + formatSequentialId(project.code)"
                      >
                        ID {{ formatSequentialId(project.code) }}
                      </span>
                      <h2 class="truncate text-base font-bold tracking-tight text-white">
                        {{ project.name }}
                      </h2>
                      <span
                        v-if="project.isDefault"
                        class="inline-flex items-center text-[#0090FF] shrink-0"
                        title="Proyecto Base Oficial (Protegido con PIN)"
                      >
                        <BadgeCheck class="h-4.5 w-4.5 fill-[#0090FF]/20 stroke-[#0090FF] drop-shadow-[0_0_6px_rgba(0,144,255,0.7)]" />
                      </span>
                      <span
                        v-if="!project.active"
                        class="inline-flex items-center gap-1 rounded-md bg-amber-400/10 border border-amber-400/30 px-2 py-0.5 text-[10px] font-semibold text-amber-400 tracking-wide shadow-xs shrink-0"
                        title="Proyecto Deshabilitado / Pausado"
                      >
                        <span class="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                        Pausado
                      </span>
                    </div>
                  </div>

                  <!-- Badge Contador Reactivo de Sprints Cargados -->
                  <div
                    class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-mono transition-all duration-200 shrink-0 select-none cursor-pointer hover:border-[#00E5FF]/70 hover:shadow-[0_0_15px_rgba(0,229,255,0.35)]"
                    :class="
                      getProjectSprintCount(project) > 0
                        ? 'border-[#BBF900]/30 bg-[#BBF900]/10 text-white shadow-[0_0_12px_rgba(187,249,0,0.12)]'
                        : 'border-white/10 bg-white/[0.03] text-slate-400'
                    "
                    :title="`${getProjectSprintCount(project)} ${getProjectSprintCount(project) === 1 ? 'sprint registrado' : 'sprints registrados'} — Clic para ver sprints`"
                    @mousedown.stop
                    @click.stop="goToProjectSprints(project)"
                  >
                    <span
                      class="h-1.5 w-1.5 rounded-full"
                      :class="getProjectSprintCount(project) > 0 ? 'bg-[#BBF900] shadow-[0_0_8px_#BBF900]' : 'bg-slate-500'"
                    />
                    <span class="font-bold" :class="getProjectSprintCount(project) > 0 ? 'text-[#BBF900]' : 'text-slate-300'">
                      {{ getProjectSprintCount(project) }}
                    </span>
                    <span class="text-[11px] font-sans font-medium" :class="getProjectSprintCount(project) > 0 ? 'text-slate-200' : 'text-slate-500'">
                      {{ getProjectSprintCount(project) === 1 ? 'Sprint' : 'Sprints' }}
                    </span>
                  </div>

                  <button
                    type="button"
                    title="Eliminar proyecto"
                    draggable="false"
                    class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent text-slate-500 opacity-70 transition group-hover:opacity-100 hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-400"
                    @mousedown.stop
                    @click.stop="requestDeleteEntity('project', project)"
                  >
                    <Trash2 class="h-4 w-4" />
                  </button>
                </div>

                <p class="mt-4 text-xs leading-relaxed text-slate-400">
                  <span class="font-semibold text-slate-300">Descripción:</span>
                  <span class="ml-1 text-slate-400">{{ project.description && project.description !== 'Sin descripción' ? project.description : 'Sin descripción asignada.' }}</span>
                </p>
              </div>

              <div class="mt-5 border-t border-white/[0.06] pt-4">
                <div class="card-action-buttons flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <button
                    type="button"
                    draggable="false"
                    class="inline-flex w-full sm:flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs font-medium text-slate-300 transition-all duration-200 hover:border-[#00E5FF]/60 hover:shadow-[0_0_15px_rgba(0,229,255,0.3)] hover:bg-white/[0.08] hover:text-white text-center"
                    @mousedown.stop
                    @click.stop="openConfigureProjectModal(project)"
                  >
                    <SlidersHorizontal class="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span class="truncate">Configurar</span>
                  </button>

                  <button
                    type="button"
                    draggable="false"
                    class="group/btn inline-flex w-full sm:flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-transparent px-3.5 py-2.5 text-xs font-semibold transition-all duration-200 text-center"
                    :class="project.active ? 'bg-lime-400 text-black hover:bg-lime-300 hover:shadow-[0_0_22px_rgba(0,229,255,0.85)] hover:border-[#00E5FF]' : 'bg-white/[0.06] text-slate-400 border-white/10 hover:bg-white/10 hover:text-slate-200 hover:border-[#00E5FF]/40'"
                    @mousedown.stop
                    @click.stop="goToProjectSprints(project)"
                  >
                    <span class="truncate">{{ project.active ? 'Ir a Sprints' : 'Ir a Sprints (Pausado)' }}</span>
                    <ArrowRight class="h-3.5 w-3.5 shrink-0 transition-transform duration-200 group-hover/btn:translate-x-0.5" />
                  </button>
                </div>
              </div>
            </article>
          </div>
        </section>
      </div>

      <!-- Pie global de la aplicación -->
      <div class="mt-auto p-4 text-center text-xs text-white opacity-90">
        Epic Technology Developers, C.A v 1.0.0
      </div>
    </main>

    <!-- ======================================================================
         MODAL 1: PERSONALIZAR KPI SUPERIOR DE ÁREAS
         ====================================================================== -->
    <div
      v-if="kpiModalState.open"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      @mousedown.self="kpiModalState.open = false"
    >
      <div class="w-full max-w-md rounded-2xl border border-white/10 bg-[#12151b] p-6 shadow-2xl" @mousedown.stop>
        <div class="flex items-center justify-between gap-3">
          <div>
            <h3 class="text-lg font-bold text-white">Personalizar KPI Superior</h3>
            <p class="mt-0.5 text-xs text-slate-400">Modifica el título, subtítulo, ícono y color del indicador.</p>
          </div>

          <div
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
            :class="getAccentBadgeClasses(kpiModalState.accent)"
          >
            <component :is="resolveKpiIcon(kpiModalState.icon)" class="h-5 w-5" />
          </div>
        </div>

        <form class="mt-5 space-y-4" @submit.prevent="saveKpiModal">
          <div>
            <label class="mb-1.5 block text-xs font-medium text-slate-300">Título del Indicador *</label>
            <input
              v-model="kpiModalState.title"
              type="text"
              required
              class="w-full rounded-lg border border-white/10 bg-[#0b0d10] px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-lime-400/50 focus:outline-none"
            />
          </div>

          <div>
            <label class="mb-1.5 block text-xs font-medium text-slate-300">Subtítulo / Leyenda Inferior</label>
            <input
              v-model="kpiModalState.subtitle"
              type="text"
              placeholder="Ej. Distribución de equipo"
              class="w-full rounded-lg border border-white/10 bg-[#0b0d10] px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-lime-400/50 focus:outline-none"
            />
          </div>

          <div>
            <label class="mb-2 block text-xs font-medium text-slate-300">Ícono</label>
            <div class="grid grid-cols-6 gap-2 rounded-xl border border-white/10 bg-[#0b0d10] p-2.5">
              <button
                v-for="iconOpt in PROJECT_ICON_OPTIONS"
                :key="iconOpt.id"
                type="button"
                :title="iconOpt.label"
                class="flex h-9 cursor-pointer items-center justify-center rounded-lg border transition-all"
                :class="
                  kpiModalState.icon === iconOpt.id
                    ? getAccentBadgeClasses(kpiModalState.accent) + ' scale-105'
                    : 'border-transparent bg-white/[0.02] text-slate-400 hover:bg-white/[0.06] hover:text-white'
                "
                @click="kpiModalState.icon = iconOpt.id"
              >
                <component :is="resolveKpiIcon(iconOpt.id)" class="h-4 w-4" />
              </button>
            </div>
          </div>

          <div>
            <div class="mb-2 flex items-center justify-between">
              <label class="text-xs font-medium text-slate-300">Color de Acento</label>
              <span class="text-[11px] text-slate-400">{{ getColorOption(kpiModalState.accent).label }}</span>
            </div>
            <div class="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-[#0b0d10] px-3.5 py-3">
              <button
                v-for="colorOpt in PROJECT_COLOR_OPTIONS"
                :key="colorOpt.id"
                type="button"
                :title="colorOpt.label"
                class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-all hover:scale-110 focus:outline-none"
                :class="[
                  colorOpt.swatch,
                  kpiModalState.accent === colorOpt.id
                    ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#0b0d10]'
                    : 'opacity-75 hover:opacity-100'
                ]"
                @click="kpiModalState.accent = colorOpt.id"
              >
                <Check v-if="kpiModalState.accent === colorOpt.id" class="h-3.5 w-3.5 stroke-[2.8]" :class="colorOpt.checkColor" />
              </button>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              :disabled="kpiModalState.isSaving"
              class="cursor-pointer rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
              @click="kpiModalState.open = false"
            >
              Cancelar
            </button>
            <button
              type="submit"
              :disabled="kpiModalState.isSaving"
              class="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold transition disabled:opacity-50"
              :class="getAccentButtonClasses(kpiModalState.accent)"
            >
              {{ kpiModalState.isSaving ? 'Guardando...' : 'Guardar Cambios' }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- ======================================================================
         MODAL: DETALLE DE EQUIPO DE CÉLULA Y PERSONAL ASIGNADO (Alta Fidelidad)
         ====================================================================== -->
    <AreaTeamModal
      v-model:open="isAreaTeamModalOpen"
      :area="selectedAreaForTeamModal"
      :developers="getAreaDevelopers(selectedAreaForTeamModal)"
      @close="isAreaTeamModalOpen = false"
    />

    <!-- ======================================================================
         MODAL 2: CONFIGURAR ÁREA / SQUAD (Modularizado)
         ====================================================================== -->
    <AreaModal
      v-model:open="areaModalState.open"
      v-model="areaModalState"
      :is-saving="areaModalState.isSaving"
      :is-new="areaModalState.isNew"
      @save="saveAreaModal"
      @delete="requestDeleteEntity('area', areaModalState)"
    />

    <!-- ======================================================================
         MODAL 3: CREAR / CONFIGURAR PROYECTO (Modularizado)
         ====================================================================== -->
    <PortfolioModal
      v-model:open="projectModalState.open"
      v-model="projectModalState"
      :is-saving="projectModalState.isSaving"
      :is-new="projectModalState.isNew"
      @save="saveProjectModal"
      @delete="requestDeleteEntity('project', projectModalState)"
    />

    <!-- ======================================================================
         MODAL: ACCIÓN RESTRINGIDA CON CLAVE MAESTRA (Alta Gama Dark Glassmorphism)
         ====================================================================== -->
    <RestrictedActionModal
      v-model:open="isRestrictedModalOpen"
      :target-area="restrictedTargetArea"
      :target-type="restrictedTargetType"
      @confirm-admin-delete="handleAdminDeleteArea"
    />

    <!-- ======================================================================
         MODAL: ALERTA DE VALIDACIÓN Y DUPLICADOS (Sustituye Toast plano)
         ====================================================================== -->
    <AreaAlertModal
      v-model:open="creationAlertState.open"
      :title="creationAlertState.title"
      :message="creationAlertState.message"
      :type="creationAlertState.type"
      @close="quickAreaInputRef?.focus()"
    />

    <!-- ======================================================================
         MODAL 4: CONFIRMACIÓN DE ELIMINACIÓN
         ====================================================================== -->
    <div
      v-if="deleteConfirmState.open"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      @mousedown.self="deleteConfirmState.open = false"
    >
      <div class="w-full max-w-sm rounded-2xl border border-rose-500/25 bg-[#14171c] p-6 shadow-2xl" @mousedown.stop>
        <div class="flex items-center gap-3">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 text-rose-400">
            <Trash2 class="h-5 w-5" />
          </div>
          <div>
            <h3 class="text-base font-bold text-white">
              {{ deleteConfirmState.targetType === 'area' ? 'Eliminar Célula' : 'Eliminar Proyecto' }}
            </h3>
            <p class="text-xs text-slate-400">Esta acción eliminará el registro.</p>
          </div>
        </div>

        <p class="mt-4 text-xs leading-relaxed text-slate-300">
          ¿Seguro que deseas eliminar
          <span class="font-semibold text-white">«{{ deleteConfirmState.name }}»</span>?
        </p>

        <div class="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            :disabled="deleteConfirmState.isDeleting"
            class="cursor-pointer rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
            @click="deleteConfirmState.open = false"
          >
            Cancelar
          </button>
          <button
            type="button"
            :disabled="deleteConfirmState.isDeleting"
            class="cursor-pointer rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-600 disabled:opacity-50"
            @click="confirmDeleteEntity"
          >
            {{ deleteConfirmState.isDeleting ? 'Eliminando...' : 'Sí, eliminar' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.no-scrollbar::-webkit-scrollbar {
  display: none;
}

.sidebar-glass {
  background: rgba(18, 19, 22, 0.85) !important;
  backdrop-filter: blur(24px) !important;
  -webkit-backdrop-filter: blur(24px) !important;
  border-right: 1px solid rgba(0, 144, 255, 0.25) !important;
  box-shadow: 4px 0 24px -4px rgba(0, 144, 255, 0.18), inset -1px 0 10px rgba(0, 144, 255, 0.05) !important;
}

.epic-logo-container {
  width: 100% !important;
  display: flex !important;
  justify-content: center !important;
  align-items: center !important;
  margin: 0 !important;
  padding: 0 !important;
}

.epic-logo-img {
  display: block !important;
  margin: 0 auto !important;
  padding: 0 !important;
}

.portfolio-content-area {
  width: 100% !important;
  max-width: 100vw !important;
  box-sizing: border-box !important;
}

@media (min-width: 769px) {
  .portfolio-content-area {
    padding: 24px 32px !important;
  }
}

@media (max-width: 768px) {
  .sidebar-responsive {
    position: fixed !important;
    top: 0 !important;
    bottom: 0 !important;
    left: 0 !important;
    height: 100vh !important;
    height: 100dvh !important;
    width: 17.5rem !important;
    z-index: 50 !important;
    box-shadow: 14px 0 36px rgba(0, 0, 0, 0.85) !important;
  }

  .sidebar-hidden {
    transform: translateX(-100%) !important;
    pointer-events: none !important;
    visibility: hidden;
  }

  .sidebar-visible {
    transform: translateX(0) !important;
    pointer-events: auto !important;
    visibility: visible;
  }

  .portfolio-content-area {
    width: 100% !important;
    max-width: 100vw !important;
    padding-left: 16px !important;
    padding-right: 16px !important;
    padding-top: 16px !important;
    padding-bottom: 24px !important;
    box-sizing: border-box !important;
    overflow-x: hidden !important;
  }

  .portfolio-cards-container {
    width: 100% !important;
    max-width: 100% !important;
    padding-left: 16px !important;
    padding-right: 16px !important;
    padding-top: 16px !important;
    padding-bottom: 16px !important;
    box-sizing: border-box !important;
  }

  .portfolio-project-grid,
  .areas-squad-grid {
    grid-template-columns: minmax(0, 1fr) !important;
    width: 100% !important;
    max-width: 100% !important;
    gap: 16px !important;
    box-sizing: border-box !important;
  }

  .portfolio-project-grid > article,
  .areas-squad-grid > article,
  .areas-kpi-grid > article {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
    box-sizing: border-box !important;
  }

  .portfolio-kpi-grid {
    grid-template-columns: minmax(0, 1fr) !important;
    width: 100% !important;
    max-width: 100% !important;
  }

  .card-action-buttons {
    flex-direction: column !important;
    align-items: stretch !important;
    width: 100% !important;
    gap: 0.5rem !important;
  }

  .card-action-buttons button {
    width: 100% !important;
    flex: none !important;
  }
}

@media (max-width: 639px) {
  .areas-kpi-grid {
    grid-template-columns: minmax(0, 1fr) !important;
    width: 100% !important;
    max-width: 100% !important;
  }
}

@media (min-width: 769px) {
  .sidebar-responsive {
    position: relative !important;
    transform: none !important;
    visibility: visible !important;
  }
}
</style>
