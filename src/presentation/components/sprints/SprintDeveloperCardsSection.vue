<script setup>
/**
 * ============================================================================
 * Subcomponente: SprintDeveloperCardsSection.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Vista operativa homologada de "Detalle y Carga de Trabajo por Desarrollador"
 *   aplicable universalmente a todos los integrantes y a los 4 Squads
 *   (App Web, Backend, Blockchain y App Mobile):
 *   1. Nomenclatura Agile Estándar:
 *      - `Historia de Usuario`, `Épica / Hito`, `Tarea Técnica`, `Bug / Error`.
 *   2. Escala Oficial de Avance Unificada (case-insensitive):
 *      - `aprobado` = 100%, `listo para qa` = 90%, `pr aprobado` = 70% (NUNCA 100%),
 *        `en revision` = 50%, `en progreso` = 25%,
 *        `por hacer` / `pausado` / `bloqueado` / `rechazado` = 0%.
 *   3. Jerarquía Universal Padres / Subtareas:
 *      - Todos los ítems asignados (subtareas con badge `Parent Name` debajo,
 *        tareas directas y Épicas / Milestones asignadas) aparecen en la tabla
 *        principal con sus estados reales y en los `<select>` del modal.
 *      - La tabla secundaria `Épicas Contenedoras` se muestra SOLO si la Épica
 *        posee subtareas hijas en el CSV (cero duplicidad de filas).
 *   4. Regla Exclusiva de Horas (`Time Logged`) para `App Web`:
 *      - Activa en todas las fichas y modales de `App Web`, consolidando horas
 *        padre/hijas sin pérdida ni doble conteo en cian brillante activo.
 *      - Oculta al 100% en `Backend`, `Blockchain` y `App Mobile`.
 * ============================================================================
 */

import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import {
  Users,
  Search,
  ExternalLink,
  X,
  Folder,
  ChevronDown,
  FlaskConical,
  AlertTriangle,
  Trash2,
  Clock,
  RotateCcw
} from 'lucide-vue-next'
import {
  isEpicMilestoneTask,
  PR_APPROVED_GOVERNANCE_NOTE
} from '../../../domain/schema/clickupStatusVocabulary.js'
import { enrichRowsWithHierarchy, normalizeTaskId } from '../../../domain/schema/taskHierarchy.js'
import {
  calculateConstructionDays,
  resolveExplicitDevEndDate,
  resolveExplicitStartDate
} from '../../../domain/schema/dateResolutionPolicy.js'
import {
  compareDevelopersByWorkload,
  computeMaxDeveloperTasks,
  computeTotalTeamAssignedTasks,
  computeWorkloadSharePct,
  computeWorkloadBarFillPct,
  isUnassignedAlert,
  resolveBarHeightPct
} from '../../../domain/schema/developerOrdering.js'
import {
  computeDeveloperActiveProgress,
  distributeRowsToDevelopers,
  resolveEffectiveDeliverables
} from '../../../application/metrics/developerWorkload.js'
import {
  capitalizePersonName,
  parseClickUpTimeLoggedMinutes,
  formatMinutesAsHoursMinutes,
  evaluateHomologatedStatus,
  classifyHumanizedTaskType,
  AGILE_TASK_TYPE_OPTIONS,
  buildDirectClickUpUrl
} from '../../../application/metrics/bentoSprintAnalytics.js'
import { extractAppVersions } from '../../../infrastructure/csv/CsvIngestionAdapter.js'
import { useUsersStore } from '../../stores/usersStore.js'
import { useSprintsStore } from '../../stores/sprintsStore.js'
import { useSchemaCatalogStore } from '../../../state/useSchemaCatalogStore.js'
import {
  isAppWebContext,
  consolidateAppWebSprintHours
} from '../../../application/metrics/appWebHoursConsolidator.js'
import { calculateDeveloperQaAttribution } from '../../../application/metrics/BugQualityDeepIndicatorsCalculator.js'
import {
  computeUserInitials,
  normalizePersonName,
  splitAssignees
} from '../../../domain/entities/User.js'

const props = defineProps({
  rows: {
    type: Array,
    default: () => []
  },
  allRows: {
    type: Array,
    default: () => []
  },
  hasRealData: {
    type: Boolean,
    default: false
  },
  isDemoActive: {
    type: Boolean,
    default: false
  },
  squadLabel: {
    type: String,
    default: 'Squad'
  },
  productId: {
    type: String,
    default: ''
  },
  sprintName: {
    type: String,
    default: ''
  },
  sprintId: {
    type: String,
    default: ''
  },
  isWebSquad: {
    type: Boolean,
    default: undefined
  }
})

const usersStore = useUsersStore()
const sprintsStore = useSprintsStore()
const schemaStore = useSchemaCatalogStore()

const selectedDev = ref(null)
const modalSearch = ref('')
const selectedStatus = ref('ALL')
const selectedType = ref('ALL')
const activeDevPreFilter = ref(null)

const isUnlinkModalOpen = ref(false)
const devToUnlink = ref(null)
const isUnlinking = ref(false)

const isManageExcludedModalOpen = ref(false)

const openDevIncongruences = ref({})
function toggleDevIncongruences(devName) {
  if (!devName) return
  openDevIncongruences.value[devName] = !openDevIncongruences.value[devName]
}

function promptUnlinkDev(dev) {
  devToUnlink.value = dev
  isUnlinkModalOpen.value = true
}

function cancelUnlinkDev() {
  isUnlinkModalOpen.value = false
  devToUnlink.value = null
}

const effectiveSprintKey = computed(() => props.sprintName || props.sprintId || '')

// Exclusivamente activo para App Web ID 004 (cero referencias a horas en Backend, Blockchain, App Mobile y SAE)
const isTimeLoggedMode = computed(() => {
  if (props.productId || (props.squadLabel && props.squadLabel !== 'Squad')) {
    return isAppWebContext({
      productId: props.productId,
      squadId: props.productId,
      squadName: props.squadLabel
    })
  }
  return Boolean(props.isWebSquad)
})

// Motor único en memoria para Horas Netas deduplicadas por Task ID (Mejora 02)
const appWebSprintHours = computed(() => {
  if (!isTimeLoggedMode.value) {
    return consolidateAppWebSprintHours({
      rows: [],
      productId: props.productId,
      squadName: props.squadLabel
    })
  }
  const resolvedSprintId = props.sprintId || schemaStore.activeSprintId || ''
  const allProductSprints = sprintsStore.getSprintsByProduct(props.productId)
  return consolidateAppWebSprintHours({
    rows: Array.isArray(props.rows) ? props.rows : [],
    sprintId: resolvedSprintId,
    sprintName: props.sprintName,
    productId: props.productId,
    squadName: props.squadLabel,
    allProductSprints,
    schemaStore,
    isDeveloperExcluded: (name) =>
      usersStore.isDeveloperExcludedFromSprint(name, effectiveSprintKey.value, resolvedSprintId)
  })
})

watch(
  () => [props.sprintId, props.rows],
  () => {
    selectedDev.value = null
    modalSearch.value = ''
    selectedStatus.value = 'ALL'
    selectedType.value = 'ALL'
    activeDevPreFilter.value = null
    openDevIncongruences.value = {}
  }
)

async function confirmUnlinkDev() {
  if (!devToUnlink.value) return
  isUnlinking.value = true
  try {
    await usersStore.excludeDeveloperFromSprint(
      devToUnlink.value.rawBucketName || devToUnlink.value.name,
      effectiveSprintKey.value,
      props.sprintId
    )
    isUnlinkModalOpen.value = false
    devToUnlink.value = null
  } finally {
    isUnlinking.value = false
  }
}

async function handleRestoreExcludedDev(devName) {
  await usersStore.includeDeveloperInSprint(devName, effectiveSprintKey.value, props.sprintId)
}

const excludedDevelopersList = computed(() => {
  return usersStore.getExcludedDevelopersForSprint(effectiveSprintKey.value)
})

const LEGACY_ORDER_KEY_PREFIX = 'epic_workload_cards_order_v'
const PREV_DEV_CARD_ORDER_PREFIX = 'metricas_dev_card_order_'
const DEV_CARD_ORDER_PREFIX = 'metricasv2_dev_order_'

const workloadChartMode = ref(isTimeLoggedMode.value ? 'hours' : 'pct')

watch(
  () => [props.productId, props.sprintId, props.sprintName, isTimeLoggedMode.value],
  () => {
    workloadChartMode.value = isTimeLoggedMode.value ? 'hours' : 'pct'
  },
  { immediate: true }
)

const devCardOrderStorageKey = computed(() => {
  const cleanProd = String(
    props.productId || normalizePersonName(props.squadLabel) || 'default'
  ).trim()
  return `${DEV_CARD_ORDER_PREFIX}${cleanProd}`
})

const prevDevCardOrderStorageKey = computed(() => {
  const cleanProd = String(
    props.productId || normalizePersonName(props.squadLabel) || 'default'
  ).trim()
  return `${PREV_DEV_CARD_ORDER_PREFIX}${cleanProd}`
})

const customDevCardOrder = ref([])
const draggingDevId = ref(null)
let suppressCardClickUntil = 0
let lastPointerSwapAt = 0
let activeGhostEl = null
let activeDragOffset = { x: 0, y: 0 }
let pendingPointerCoords = { x: 0, y: 0 }
let ghostRafId = 0
let landingTimeoutId = 0

function loadCustomDevCardOrder() {
  if (typeof localStorage === 'undefined') return
  try {
    const raw =
      localStorage.getItem(devCardOrderStorageKey.value) ||
      localStorage.getItem(prevDevCardOrderStorageKey.value)
    if (!raw) {
      customDevCardOrder.value = []
      return
    }
    const parsed = JSON.parse(raw)
    customDevCardOrder.value = Array.isArray(parsed)
      ? parsed.map((k) => String(k || '').trim()).filter(Boolean)
      : []
  } catch {
    customDevCardOrder.value = []
  }
}

function saveCustomDevCardOrder(nextOrder) {
  customDevCardOrder.value = nextOrder
  if (typeof localStorage === 'undefined') return
  try {
    if (nextOrder.length > 0) {
      localStorage.setItem(devCardOrderStorageKey.value, JSON.stringify(nextOrder))
    } else {
      localStorage.removeItem(devCardOrderStorageKey.value)
      localStorage.removeItem(prevDevCardOrderStorageKey.value)
    }
  } catch {}
}

function resetCustomDevCardOrder() {
  saveCustomDevCardOrder([])
}

watch(
  () => [devCardOrderStorageKey.value, props.sprintId, props.sprintName],
  () => loadCustomDevCardOrder(),
  { immediate: true }
)

function removeFloatingGhostImmediate() {
  if (ghostRafId && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(ghostRafId)
    ghostRafId = 0
  }
  if (landingTimeoutId) {
    clearTimeout(landingTimeoutId)
    landingTimeoutId = 0
  }
  if (activeGhostEl && activeGhostEl.parentNode) {
    activeGhostEl.parentNode.removeChild(activeGhostEl)
  }
  activeGhostEl = null
}

function restoreBodyDragStyles() {
  if (typeof document === 'undefined') return
  document.body.style.userSelect = ''
  document.body.style.cursor = ''
}

function cleanupDevPointerListeners() {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointermove', onDevPointerMove)
  window.removeEventListener('pointerup', finishDevPointerDrag)
  window.removeEventListener('pointercancel', finishDevPointerDrag)
  window.removeEventListener('blur', finishDevPointerDrag)
}

function updateFloatingGhostFrame() {
  ghostRafId = 0
  if (!activeGhostEl) return
  const tx = Math.round((pendingPointerCoords.x - activeDragOffset.x) * 10) / 10
  const ty = Math.round((pendingPointerCoords.y - activeDragOffset.y) * 10) / 10
  activeGhostEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(1.02) rotate(0.6deg)`
}

function hasCrossedNeighborCenter(pointerX, pointerY, placeholderRect, targetRect) {
  const pCx = placeholderRect.left + placeholderRect.width / 2
  const pCy = placeholderRect.top + placeholderRect.height / 2
  const tCx = targetRect.left + targetRect.width / 2
  const tCy = targetRect.top + targetRect.height / 2
  const dx = tCx - pCx
  const dy = tCy - pCy

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? pointerX >= tCx : pointerX <= tCx
  }
  return dy >= 0 ? pointerY >= tCy : pointerY <= tCy
}

function finishDevPointerDrag() {
  cleanupDevPointerListeners()
  restoreBodyDragStyles()

  const activeId = draggingDevId.value
  if (!activeId) {
    removeFloatingGhostImmediate()
    return
  }

  suppressCardClickUntil = Date.now() + 260
  const currentIds = developers.value.map((d) => d.id).filter(Boolean)
  if (customDevCardOrder.value.length > 0 && currentIds.length > 0) {
    saveCustomDevCardOrder(currentIds)
  }

  if (ghostRafId && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(ghostRafId)
    ghostRafId = 0
  }

  const placeholderEl =
    typeof document !== 'undefined'
      ? document.querySelector(`[data-dev-dnd-scope="cards"] [data-dnd-id="${activeId}"]`)
      : null

  if (activeGhostEl && placeholderEl) {
    const ghostRef = activeGhostEl
    activeGhostEl = null
    const finalRect = placeholderEl.getBoundingClientRect()
    ghostRef.style.transition =
      'transform 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 160ms ease, border-color 160ms ease'
    ghostRef.style.transform = `translate3d(${finalRect.left}px, ${finalRect.top}px, 0) scale(1) rotate(0deg)`
    ghostRef.style.boxShadow = '0 10px 24px rgba(0, 0, 0, 0.45)'
    ghostRef.style.borderColor = 'rgba(255, 255, 255, 0.12)'

    landingTimeoutId = window.setTimeout(() => {
      if (ghostRef.parentNode) ghostRef.parentNode.removeChild(ghostRef)
      draggingDevId.value = null
      landingTimeoutId = 0
    }, 165)
  } else {
    removeFloatingGhostImmediate()
    draggingDevId.value = null
  }
}

function onDevPointerMove(event) {
  const activeId = draggingDevId.value
  if (!activeId || typeof document === 'undefined') return
  suppressCardClickUntil = Date.now() + 260

  pendingPointerCoords.x = event.clientX
  pendingPointerCoords.y = event.clientY
  if (!ghostRafId && typeof requestAnimationFrame === 'function') {
    ghostRafId = requestAnimationFrame(updateFloatingGhostFrame)
  }

  const now = Date.now()
  if (now - lastPointerSwapAt < 140) return

  const targetCard = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest?.('[data-dev-dnd-card="true"][data-dnd-id]')
  if (!targetCard) return

  const targetId = targetCard.getAttribute('data-dnd-id')
  if (!targetId || targetId === activeId) return

  const placeholderEl = document.querySelector(
    `[data-dev-dnd-scope="cards"] [data-dnd-id="${activeId}"]`
  )
  const targetRect = targetCard.getBoundingClientRect()
  if (placeholderEl) {
    const placeholderRect = placeholderEl.getBoundingClientRect()
    if (!hasCrossedNeighborCenter(event.clientX, event.clientY, placeholderRect, targetRect)) {
      return
    }
  }

  const currentIds = developers.value.map((d) => d.id).filter(Boolean)
  const fromIndex = currentIds.indexOf(activeId)
  const targetIndex = currentIds.indexOf(targetId)
  if (fromIndex < 0 || targetIndex < 0 || fromIndex === targetIndex) return

  lastPointerSwapAt = now
  const reordered = [...currentIds]
  const [moved] = reordered.splice(fromIndex, 1)
  reordered.splice(targetIndex, 0, moved)
  saveCustomDevCardOrder(reordered)
}

function onDevHandlePointerDown(_index, devId, event) {
  if (event?.button !== undefined && event.button !== 0) return
  if (event?.target?.closest?.('[data-no-drag]')) return
  if (!devId || developers.value.length <= 1 || typeof document === 'undefined') return

  removeFloatingGhostImmediate()
  cleanupDevPointerListeners()

  const cardEl = event.currentTarget?.closest?.('[data-dnd-id]')
  if (!cardEl) return

  const rect = cardEl.getBoundingClientRect()
  activeDragOffset = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top
  }
  pendingPointerCoords = {
    x: event.clientX,
    y: event.clientY
  }

  const ghost = cardEl.cloneNode(true)
  ghost.removeAttribute('data-dnd-id')
  ghost.removeAttribute('data-dev-dnd-card')
  ghost.querySelectorAll?.('[data-dnd-id], [id]').forEach((el) => {
    el.removeAttribute('data-dnd-id')
    el.removeAttribute('id')
  })
  Object.assign(ghost.style, {
    position: 'fixed',
    left: '0px',
    top: '0px',
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    zIndex: '9999',
    pointerEvents: 'none',
    opacity: '1',
    boxSizing: 'border-box',
    borderRadius: getComputedStyle(cardEl).borderRadius || '16px',
    border: '1px solid rgba(34, 211, 238, 0.75)',
    boxShadow: '0 20px 45px rgba(0, 0, 0, 0.65), 0 0 22px rgba(34, 211, 238, 0.2)',
    backgroundColor: '#111827',
    willChange: 'transform',
    transition: 'none',
    transformOrigin: 'center center',
    transform: `translate3d(${event.clientX - activeDragOffset.x}px, ${event.clientY - activeDragOffset.y}px, 0) scale(1.02) rotate(0.6deg)`
  })
  document.body.appendChild(ghost)
  activeGhostEl = ghost

  document.body.style.userSelect = 'none'
  document.body.style.cursor = 'grabbing'

  draggingDevId.value = devId
  suppressCardClickUntil = Date.now() + 260

  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onDevPointerMove)
    window.addEventListener('pointerup', finishDevPointerDrag)
    window.addEventListener('pointercancel', finishDevPointerDrag)
    window.addEventListener('blur', finishDevPointerDrag)
  }
}

function handleDevCardClick(dev) {
  if (draggingDevId.value !== null || Date.now() < suppressCardClickUntil) return
  openDevModal(dev)
}

function purgeLegacyOrderKeys() {
  try {
    const staleKeys = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key && key.startsWith(LEGACY_ORDER_KEY_PREFIX)) staleKeys.push(key)
    }
    staleKeys.forEach((key) => localStorage.removeItem(key))
  } catch {}
}

function handleEscapeKey(event) {
  if (event.key !== 'Escape') return
  if (draggingDevId.value !== null) {
    removeFloatingGhostImmediate()
    cleanupDevPointerListeners()
    restoreBodyDragStyles()
    draggingDevId.value = null
    return
  }
  if (isUnlinkModalOpen.value) {
    cancelUnlinkDev()
  } else if (isManageExcludedModalOpen.value) {
    isManageExcludedModalOpen.value = false
  } else if (selectedDev.value) {
    selectedDev.value = null
  }
}

onMounted(() => {
  purgeLegacyOrderKeys()
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', handleEscapeKey)
  }
})

onBeforeUnmount(() => {
  removeFloatingGhostImmediate()
  cleanupDevPointerListeners()
  restoreBodyDragStyles()
  draggingDevId.value = null
  if (typeof document !== 'undefined') {
    document.removeEventListener('keydown', handleEscapeKey)
  }
})

function getAvatarColorClass(name) {
  if (!name || name === 'Sin asignar' || name === 'Sin responsable') {
    return 'bg-slate-800/80 text-slate-300 border-slate-600/50'
  }
  return 'bg-slate-800/90 text-slate-200 border-white/15'
}

function getInitials(name) {
  if (!name || name === 'Sin asignar' || name === 'Sin responsable') return '?'
  return computeUserInitials(name)
}

/**
 * Mapeo visual del estado ClickUp conectado al 100% con la Escala Oficial Unificada:
 * - aprobado = 100%
 * - listo para qa = 90%
 * - pr aprobado = 70% (NUNCA 100%)
 * - en revision = 50%
 * - en progreso = 25%
 * - por hacer / pausado / bloqueado / rechazado = 0%
 */
function resolveTaskFlowState(rawStatus) {
  const statusInfo = evaluateHomologatedStatus(rawStatus)
  const canonical = statusInfo.canonical

  if (canonical === 'aprobado') {
    return {
      key: 'aprobado',
      canonical,
      label: 'Aprobado',
      upperLabel: 'APROBADO',
      progressPct: 100,
      isApproved: true,
      hasCheck: true,
      color: '#10B981',
      textClass: 'text-emerald-400',
      badgeClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
      iconBox: '🟩',
      iconType: 'box'
    }
  }

  if (canonical === 'listo para qa' || canonical === 'en qa') {
    const isEnQa = /^(?:en\s+qa|qa|in\s+qa|pruebas|en\s+pruebas|testing|validacion|certificacion)$/i.test(
      String(rawStatus || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
    )
    return {
      key: isEnQa ? 'en_qa' : 'listo_para_qa',
      canonical: 'listo para qa',
      label: isEnQa ? 'En QA' : 'Listo para QA',
      upperLabel: isEnQa ? 'EN QA' : 'LISTO PARA QA',
      progressPct: 90,
      isApproved: false,
      isQaStage: true,
      isPrApproved: false,
      hasCheck: false,
      color: '#14B8A6',
      textClass: 'text-teal-400',
      badgeClass: 'border-teal-500/40 bg-teal-500/10 text-teal-300',
      iconBox: null,
      iconType: 'flask'
    }
  }

  if (canonical === 'pr aprobado') {
    return {
      key: 'pr_aprobado',
      canonical,
      label: 'PR Aprobado',
      upperLabel: 'PR APROBADO',
      progressPct: 70,
      isApproved: false,
      isQaStage: false,
      isPrApproved: true,
      governanceTip: PR_APPROVED_GOVERNANCE_NOTE,
      hasCheck: false,
      color: '#22C55E',
      textClass: 'text-green-400',
      badgeClass: 'border-green-500/40 bg-green-500/10 text-green-300',
      iconBox: '🟩',
      iconType: 'box'
    }
  }

  if (canonical === 'en revision') {
    return {
      key: 'en_revision',
      canonical,
      label: 'En Revisión',
      upperLabel: 'EN REVISIÓN',
      progressPct: 50,
      isApproved: false,
      hasCheck: false,
      color: '#D97706',
      textClass: 'text-amber-500',
      badgeClass: 'border-amber-600/45 bg-amber-600/15 text-amber-300',
      iconBox: '🟧',
      iconType: 'box'
    }
  }

  if (canonical === 'en progreso') {
    return {
      key: 'en_progreso',
      canonical,
      label: 'En Progreso',
      upperLabel: 'EN PROGRESO',
      progressPct: 25,
      isApproved: false,
      hasCheck: false,
      color: '#EAB308',
      textClass: 'text-yellow-400',
      badgeClass: 'border-yellow-500/40 bg-yellow-500/10 text-yellow-300',
      iconBox: '🟨',
      iconType: 'box'
    }
  }

  if (canonical === 'pausado') {
    return {
      key: 'pausado',
      canonical,
      label: 'Pausado',
      upperLabel: 'PAUSADO',
      progressPct: 0,
      isApproved: false,
      hasCheck: false,
      color: '#A855F7',
      textClass: 'text-purple-400',
      badgeClass: 'border-purple-500/40 bg-purple-500/10 text-purple-300',
      iconBox: '⏸️',
      iconType: 'box'
    }
  }

  if (canonical === 'bloqueado') {
    return {
      key: 'bloqueado',
      canonical,
      label: 'Bloqueado',
      upperLabel: 'BLOQUEADO',
      progressPct: 0,
      isApproved: false,
      hasCheck: false,
      color: '#EC4899',
      textClass: 'text-pink-400',
      badgeClass: 'border-pink-500/40 bg-pink-500/10 text-pink-300',
      iconBox: '⛔',
      iconType: 'box'
    }
  }

  if (canonical === 'rechazado') {
    return {
      key: 'rechazado',
      canonical,
      label: 'Rechazado',
      upperLabel: 'RECHAZADO',
      progressPct: 0,
      isApproved: false,
      hasCheck: false,
      color: '#F97316',
      textClass: 'text-orange-400',
      badgeClass: 'border-orange-500/40 bg-orange-500/10 text-orange-300',
      iconBox: '🟧',
      iconType: 'box'
    }
  }

  return {
    key: 'por_hacer',
    canonical: 'por hacer',
    label: 'Por Hacer',
    upperLabel: 'POR HACER',
    progressPct: 0,
    isApproved: false,
    hasCheck: false,
    color: '#64748B',
    textClass: 'text-slate-400',
    badgeClass: 'border-slate-400/40 bg-slate-400/10 text-slate-400',
    iconBox: '⚪',
    iconType: 'box'
  }
}

/**
 * Micro-badge compacto 'N/C' para campos vacíos (fechas, complejidad, aprobador).
 * El tooltip flotante "No cargado por el DEV" lo pinta `.nc-badge::after` (style.css).
 */
const NC_BADGE_CLASS =
  'nc-badge inline-flex items-center rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300/90 cursor-help'

/** Píldora semántica de complejidad (idéntica a la Grilla de Trazabilidad, rojo reservado a Bugs). */
const COMPLEXITY_PILL_CLASS = Object.freeze({
  Alta: 'border-orange-400/40 bg-orange-500/10 text-orange-300',
  Media: 'border-yellow-500/40 bg-yellow-500/10 text-yellow-300',
  Baja: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
})

function formatDate(d) {
  if (!d) return ''
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

const activeSprintOriginAudit = computed(() => {
  const resolvedId = props.sprintId || schemaStore.activeSprintId || ''
  if (
    schemaStore.ingestionAudit &&
    (!resolvedId || schemaStore.activeSprintId === resolvedId)
  ) {
    return schemaStore.ingestionAudit
  }
  const sprintRec = resolvedId ? sprintsStore.getSprintById(props.productId, resolvedId) : null
  return sprintRec?.ingestionAuditSummary || null
})

const sprintDeveloperQaAttribution = computed(() => {
  const rawActiveRows = Array.isArray(props.rows) ? props.rows : []
  const rawUniverseRows =
    Array.isArray(props.allRows) && props.allRows.length > 0 ? props.allRows : rawActiveRows
  const auditRef = activeSprintOriginAudit.value
  const rawHeaders = Array.isArray(auditRef?.detectedHeaders) ? auditRef.detectedHeaders : []
  return calculateDeveloperQaAttribution(rawActiveRows, {
    allSprintRows: rawUniverseRows,
    ingestionAudit: auditRef,
    rawHeaders
  })
})

const hasSprintQaColumns = computed(() => Boolean(sprintDeveloperQaAttribution.value.hasQaColumns))

function fmtDevQaCycle(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return 'Sin cierre'
  const rounded = Math.round(Number(val) * 10) / 10
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',')}d`
}

const processedData = computed(() => {
  const rawActiveRows = Array.isArray(props.rows) ? props.rows : []
  const rawUniverseRows =
    Array.isArray(props.allRows) && props.allRows.length > 0 ? props.allRows : rawActiveRows

  const sourceRows = enrichRowsWithHierarchy(rawActiveRows, {
    targetSprintName: props.sprintName
  })

  const rowByTaskId = new Map()
  const childrenByParentId = new Map()

  for (const uRow of rawUniverseRows) {
    if (!uRow || typeof uRow !== 'object') continue
    const tid = String(uRow['Task ID'] || uRow.task_id || uRow.taskId || uRow.id || '')
      .replace(/^#+/, '')
      .trim()
    if (tid) rowByTaskId.set(tid, uRow)

    const pid = String(uRow['Parent ID'] || uRow.parent_id || uRow.parentId || '')
      .replace(/^#+/, '')
      .trim()
    if (pid) {
      if (!childrenByParentId.has(pid)) childrenByParentId.set(pid, [])
      childrenByParentId.get(pid).push(uRow)
    }
  }

  const subtaskToEpicMap = new Map()
  const epicRows = []
  const approverNamesSet = new Set()

  for (const row of sourceRows) {
    if (!row || typeof row !== 'object') continue
    const rawApprovers = row['Aprobador MR (users)'] || row.approver || ''
    if (rawApprovers) {
      for (const ap of splitAssignees(rawApprovers)) {
        if (ap && ap !== 'Sin asignar') {
          approverNamesSet.add(normalizePersonName(ap))
        }
      }
    }

    if (isEpicMilestoneTask(row)) {
      epicRows.push(row)
      const rawEpicId = String(row['Task ID'] || row.taskId || row.id || '')
        .replace(/^#+/, '')
        .trim()
      const epicName = String(
        row['Task Name'] || row.title || row.task_name || row.name || ''
      ).trim()
      const rawSubs = String(
        row["Subtask ID's"] || row['subtask_ids'] || row['Subtasks'] || ''
      ).trim()
      if (rawSubs && rawSubs !== '[]') {
        const ids = rawSubs
          .replace(/[\[\]{}]/g, '')
          .split(',')
          .map((id) => id.trim().replace(/^#+/, ''))
          .filter(Boolean)
        for (const subId of ids) {
          subtaskToEpicMap.set(subId, {
            epicId: rawEpicId,
            epicName: epicName || 'Épica Contenedora'
          })
        }
      }
    }
  }

  const targetSprintName = effectiveSprintKey.value
  const devBuckets = new Map()

  function getOrCreateDevBucket(name) {
    if (!devBuckets.has(name)) {
      devBuckets.set(name, {
        name,
        userEntity: null,
        deliverableRows: [],
        epicRows: []
      })
    }
    return devBuckets.get(name)
  }

  // Strict CSV-Only: construye los desarrolladores 100% desde la columna Assignee de las filas del CSV
  // sin leer, fusionar ni inyectar registros de usersStore, areasStore, epic_users_registry o useAuthStore
  distributeRowsToDevelopers(sourceRows, {
    isDeveloperExcluded: (name) =>
      usersStore.isDeveloperExcludedFromSprint(name, targetSprintName, props.sprintId),
    getOrCreateBucket: getOrCreateDevBucket
  })

  if (devBuckets.size === 0) {
    return {
      developers: [],
      isManualOrder: false,
      maxDeveloperTasks: 1,
      chartDevelopers: [],
      maxDeliverables: 1,
      totalSprintDeliverables: 0,
      totalSprintEpics: 0
    }
  }

  let maxDeliverables = 1
  let totalSprintDeliverables = 0
  const totalSprintEpics = epicRows.length
  const hasOfficialRowsInDataset = sourceRows.some(
    (r) => r && r.isOfficialSprintTask !== false && r.incongruenceType !== 'TAREA_ARCHIVADA'
  )

  const developersBuilt = Array.from(devBuckets.values()).map((bucket) => {
    const rawBucketName = bucket.name
    const isUnassigned = rawBucketName === 'Sin asignar' || rawBucketName === 'Sin responsable'
    const displayName = isUnassigned
      ? 'Sin asignar'
      : capitalizePersonName(rawBucketName) || rawBucketName

    let huCount = 0
    let epicMilestoneCount = 0
    let bugCount = 0
    let taskCount = 0
    let enCursoCount = 0
    let aprobadasCount = 0
    let sumProgressPct = 0
    let devTotalMinutes = 0

    const stateCounter = new Map()
    const cycleDurations = []

    // Filas fuera de ciclo/sprint detectadas por taskHierarchy (sin duplicar por Task ID)
    const seenIncIds = new Set()
    const allIncongruentForDev = []
    for (const candidate of [...bucket.deliverableRows, ...bucket.epicRows]) {
      if (candidate?.isOfficialSprintTask === false) {
        const cid = String(candidate['Task ID'] || candidate.taskId || candidate.id || '').trim()
        if (!cid || !seenIncIds.has(cid)) {
          if (cid) seenIncIds.add(cid)
          allIncongruentForDev.push(candidate)
        }
      }
    }

    const effectiveDeliverables = resolveEffectiveDeliverables(bucket, {
      allowIncongruentFallback: !hasOfficialRowsInDataset
    })

    const enrichedDeliverables = effectiveDeliverables.map((r) => {
      const rawStatusValue = r['Status'] ?? r['Estado'] ?? r.status ?? r.estado
      const flowState = resolveTaskFlowState(rawStatusValue)
      sumProgressPct += flowState.progressPct
      if (flowState.isApproved) {
        aprobadasCount += 1
      } else {
        enCursoCount += 1
      }

      // Nomenclatura Agile Estándar universal
      const agileType = classifyHumanizedTaskType(r)
      const typeLabel = agileType.label
      if (agileType.key === 'features' || agileType.key === 'user_stories') {
        huCount += 1
      } else if (agileType.key === 'milestones') {
        epicMilestoneCount += 1
      } else if (agileType.key === 'bugs') {
        bugCount += 1
      } else {
        taskCount += 1
      }

      const taskId = String(r['Task ID'] || r.taskId || r.id || '')
        .replace(/^#+/, '')
        .trim()
      const parentId = String(r['Parent ID'] || r.parent_id || r.parentId || r.parentEpicId || '')
        .replace(/^#+/, '')
        .trim()
      const rawParentUrl = String(r['Parent URL'] || r.parent_url || '').trim()
      const parentRow = parentId ? rowByTaskId.get(parentId) : null

      let parentBadgeName = ''
      if (r['Parent Name'] && String(r['Parent Name']).trim() && String(r['Parent Name']).trim() !== '—') {
        parentBadgeName = String(r['Parent Name']).trim()
      } else if (parentRow && String(parentRow['Task Name'] || parentRow.name || '').trim()) {
        parentBadgeName = String(parentRow['Task Name'] || parentRow.name || '').trim()
      } else if (
        r.parentEpicName &&
        String(r.parentEpicName).trim() &&
        String(r.parentEpicName).trim() !== '—' &&
        String(r.parentEpicName).trim() !== 'Sin épica'
      ) {
        parentBadgeName = String(r.parentEpicName).trim()
      } else if (taskId && subtaskToEpicMap.has(taskId)) {
        parentBadgeName = subtaskToEpicMap.get(taskId).epicName
      }

      const parentUrl =
        /^https?:\/\//i.test(rawParentUrl)
          ? rawParentUrl
          : parentId
            ? buildDirectClickUpUrl(parentId)
            : null

      const childCountInCsv = taskId && childrenByParentId.has(taskId)
        ? childrenByParentId.get(taskId).length
        : Number.isFinite(r.descendantCount)
          ? r.descendantCount
          : 0

      const versionData = extractAppVersions(r)
      const versionLabel =
        r.versionLabel || r.releaseVersion || versionData.versionLabel || null

      const dateCandidateRow =
        r['Start Date'] && (r['Fecha de Fin (DES) (date)'] || r['Fecha de Fin (DES)'])
          ? r
          : {
              ...r,
              'Start Date':
                r['Start Date'] ?? r['Fecha de inicio'] ?? r['Fecha inicio'] ?? r.startDate ?? '',
              'Fecha de Fin (DES)':
                r['Fecha de Fin (DES) (date)'] ??
                r['Fecha de Fin (DES)'] ??
                r['Fecha de fin (DES)'] ??
                r['Fecha Fin (DES)'] ??
                '',
            }
      const startDateObj = resolveExplicitStartDate(dateCandidateRow)
      const endDateObj = resolveExplicitDevEndDate(dateCandidateRow)

      const isContainerEpicWithSubs = typeLabel === 'Épica / Hito' && childCountInCsv > 0
      const cycleDays = calculateConstructionDays(dateCandidateRow)
      if (cycleDays !== null && !isContainerEpicWithSubs) {
        cycleDurations.push(cycleDays)
      }

      // Consolidación universal de horas netas deduplicadas en App Web (sin Rollup ni doble conteo)
      let taskMinutes = 0
      let devShareMsForState = 0
      let hoursBrokenDownInChildren = false
      let taskHoursFormatted = null
      if (isTimeLoggedMode.value) {
        const normTid = normalizeTaskId(taskId)
        const netTaskEntry = normTid ? appWebSprintHours.value.byTaskIdMap.get(normTid) : null
        taskMinutes = netTaskEntry ? netTaskEntry.netMinutes : 0
        taskHoursFormatted = netTaskEntry ? netTaskEntry.formattedNetHours : '0h 0m'
        if (netTaskEntry && Number(netTaskEntry.netMs || 0) > 0) {
          const execCount = Math.max(
            1,
            Array.isArray(netTaskEntry.executors) && netTaskEntry.executors.length > 0
              ? netTaskEntry.executors.length
              : 1
          )
          devShareMsForState = Number(netTaskEntry.netMs || 0) / execCount
        }
        if (taskMinutes === 0 && childCountInCsv > 0 && (!netTaskEntry || netTaskEntry.carryOverMs === 0)) {
          const ownDirectMinutes = parseClickUpTimeLoggedMinutes(r['Time Logged'])
          if (ownDirectMinutes > 0) {
            hoursBrokenDownInChildren = true
          }
        }
      }

      const prevStateEntry = stateCounter.get(flowState.key)
      stateCounter.set(flowState.key, {
        ...flowState,
        count: (prevStateEntry?.count || 0) + 1,
        stateNetMs: (prevStateEntry?.stateNetMs || 0) + devShareMsForState
      })

      const complexityRaw = String(
        r['Complejidad (drop down)'] ||
          r['Complejidad (dropdown)'] ||
          r['Complejidad'] ||
          r['Complexity'] ||
          r.complexity ||
          ''
      ).trim()
      let cleanComplexity = ''
      if (/alta|critica|crítica|high/i.test(complexityRaw)) cleanComplexity = 'Alta'
      else if (/media|medium/i.test(complexityRaw)) cleanComplexity = 'Media'
      else if (/baja|low/i.test(complexityRaw)) cleanComplexity = 'Baja'

      const rawApprover = String(
        r['Aprobador MR (users)'] || r['Aprobador MR'] || r['Aprobador'] || r.approver || ''
      ).trim()
      const cleanApprover =
        rawApprover && rawApprover !== '—' && rawApprover !== '[]'
          ? capitalizePersonName(rawApprover) || rawApprover
          : ''

      const isPostDevStage =
        flowState.canonical === 'en revision' ||
        flowState.canonical === 'pr aprobado' ||
        flowState.canonical === 'listo para qa' ||
        flowState.canonical === 'en qa' ||
        flowState.canonical === 'aprobado'
      const isStartedStage = flowState.canonical !== 'por hacer'
      const pendingStageLabel = flowState.canonical === 'en progreso' ? 'En curso' : '—'

      return {
        id: taskId || `task-${Math.random().toString(36).slice(2, 7)}`,
        taskId: taskId || '—',
        name: String(
          r['Task Name'] || r['Name'] || r['Nombre'] || r.task_name || r.name || 'Tarea sin título'
        ).trim(),
        type: typeLabel,
        versionLabel,
        parentId: parentId || '',
        parentEpicName: parentBadgeName || '',
        parentUrl,
        isContainerWithSubtasks: childCountInCsv > 0,
        childCountInCsv,
        statusRaw: rawStatusValue || 'Por Hacer',
        flowState,
        isPostDevStage,
        isStartedStage,
        pendingStageLabel,
        progressPct: flowState.progressPct,
        complexity: cleanComplexity,
        approver: cleanApprover,
        startDateFormatted: formatDate(startDateObj),
        endDateFormatted: formatDate(endDateObj),
        cycleDays,
        taskMinutes,
        hoursBrokenDownInChildren,
        taskHoursFormatted: isTimeLoggedMode.value
          ? taskHoursFormatted || formatMinutesAsHoursMinutes(taskMinutes)
          : null,
        clickupUrl: buildDirectClickUpUrl(taskId)
      }
    })

    // Tabla secundaria: ÚNICAMENTE Épicas que realmente poseen subtareas hijas en el CSV (> 0)
    const enrichedEpics = bucket.epicRows
      .map((e) => {
        const epicId = String(e['Task ID'] || e.taskId || e.id || '')
          .replace(/^#+/, '')
          .trim()
        const rawSubs = String(
          e["Subtask ID's"] || e['subtask_ids'] || e['Subtasks'] || ''
        ).trim()
        let subtaskCount = 0
        if (rawSubs && rawSubs !== '[]') {
          subtaskCount = rawSubs
            .replace(/[\[\]{}]/g, '')
            .split(',')
            .filter(Boolean).length
        }
        const byParentCount = epicId && childrenByParentId.has(epicId)
          ? childrenByParentId.get(epicId).length
          : 0
        const realSubCount = Math.max(
          Number.isFinite(e.descendantCount) ? e.descendantCount : 0,
          byParentCount,
          subtaskCount
        )
        const epicFlowState = resolveTaskFlowState(e['Status'] || e.status)

        return {
          id: epicId || `epic-${Math.random().toString(36).slice(2, 7)}`,
          taskId: epicId || '—',
          name: String(e['Task Name'] || e.task_name || e.name || 'Épica Contenedora').trim(),
          statusLabel: epicFlowState.label,
          badgeClass: epicFlowState.badgeClass,
          progressPct: epicFlowState.progressPct,
          subtaskCount: realSubCount,
          clickupUrl: buildDirectClickUpUrl(epicId)
        }
      })
      .filter((ep) => ep.subtaskCount > 0)

    const totalDeliverables = enrichedDeliverables.length
    totalSprintDeliverables += totalDeliverables
    if (totalDeliverables > maxDeliverables) {
      maxDeliverables = totalDeliverables
    }

    // Hito #26.9-C: Avance Activo homologado 1:1 con el Resumen Ejecutivo
    // (excluye Pausado y Bloqueado del denominador sin ocultarlos de la lista de estados)
    const activeProgress = computeDeveloperActiveProgress(effectiveDeliverables)
    const scoringSumPct = activeProgress.activePointsSum
    const activeDeliverables = activeProgress.activeDeliverablesCount
    const operationalBrakeCount = activeProgress.operationalBrakeCount
    const percentage = activeProgress.activeProgressPct

    const avgDays =
      cycleDurations.length > 0
        ? Math.round(
            (cycleDurations.reduce((acc, cur) => acc + cur, 0) / cycleDurations.length) * 10
          ) / 10
        : null

    const canonicalOrder = [
      'aprobado',
      'listo_para_qa',
      'en_qa',
      'pr_aprobado',
      'en_revision',
      'en_progreso',
      'por_hacer',
      'pausado',
      'bloqueado',
      'rechazado'
    ]

    const activeStates = canonicalOrder
      .map((key) => stateCounter.get(key))
      .filter((st) => st && st.count > 0)
      .map((st) => {
        const stateMins = Math.round(Math.max(0, Number(st.stateNetMs || 0)) / 60_000)
        const isOperationalBrake =
          st.canonical === 'pausado' || st.canonical === 'bloqueado'
        return {
          ...st,
          isOperationalBrake,
          points: st.count * st.progressPct,
          pct: totalDeliverables > 0 ? Math.round((st.count / totalDeliverables) * 100) : 0,
          stateMinutes: stateMins,
          stateHoursFormatted: isTimeLoggedMode.value
            ? formatMinutesAsHoursMinutes(stateMins)
            : null
        }
      })

    const prApprovedCount = stateCounter.get('pr_aprobado')?.count || 0

    const userEntity = bucket.userEntity || null
    const avatar = String(userEntity?.avatar || userEntity?.avatarUrl || '').trim()
    const avatarUrl = avatar
    const role = userEntity?.role || ''
    const areaName = userEntity?.areaName || ''

    const netDevEntry = isTimeLoggedMode.value
      ? isUnassigned
        ? appWebSprintHours.value.byDeveloperMap.get('__unassigned__')
        : appWebSprintHours.value.byDeveloperMap.get(normalizePersonName(rawBucketName)) ||
          appWebSprintHours.value.byDeveloperMap.get(normalizePersonName(displayName))
      : null
    const reconciledDevMinutes = isTimeLoggedMode.value
      ? netDevEntry?.netMinutes ?? 0
      : devTotalMinutes

    const qaAttributionMap = sprintDeveloperQaAttribution.value.byAssigneeMap
    const devQaStats = isUnassigned
      ? sprintDeveloperQaAttribution.value.unassigned
      : qaAttributionMap.get(normalizePersonName(rawBucketName)) ||
        qaAttributionMap.get(normalizePersonName(displayName)) ||
        null

    return {
      id: rawBucketName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      rawBucketName,
      name: displayName,
      avatar,
      avatarUrl,
      role,
      areaName,
      isUnassigned,
      isApprover: approverNamesSet.has(normalizePersonName(rawBucketName)),
      avatarColor: getAvatarColorClass(displayName),
      initials: getInitials(displayName),
      sinTerminarCount: enCursoCount,
      terminadoCount: aprobadasCount,
      prApprovedCount,
      totalDeliverables,
      activeDeliverables,
      operationalBrakeCount,
      totalPoints: scoringSumPct,
      percentage,
      huCount,
      epicMilestoneCount,
      bugCount,
      taskCount,
      epicCount: enrichedEpics.length,
      avgDays,
      reopenedCount: devQaStats?.reopenedCount ?? 0,
      rejectedCount: devQaStats?.rejectedCount ?? 0,
      avgDevCycleDays: devQaStats?.avgDevCycleDays ?? null,
      avgQaCycleDays: devQaStats?.avgQaCycleDays ?? null,
      totalMinutes: reconciledDevMinutes,
      totalHoursFormatted: isTimeLoggedMode.value
        ? netDevEntry?.formattedHours || '0h 0m'
        : null,
      activeStates,
      deliverables: enrichedDeliverables,
      epics: enrichedEpics,
      incongruentTasks: allIncongruentForDev,
      incongruentCount: allIncongruentForDev.length
    }
  })

  const sortedList = [...developersBuilt]
    .filter((d) => d.totalDeliverables > 0)
    .sort((a, b) => {
      if (Boolean(a.isUnassigned) !== Boolean(b.isUnassigned)) {
        return a.isUnassigned ? 1 : -1
      }
      if (isTimeLoggedMode.value) {
        const diffMins = Number(b.totalMinutes || 0) - Number(a.totalMinutes || 0)
        if (diffMins !== 0) return diffMins
      }
      return compareDevelopersByWorkload(
        {
          name: a.isUnassigned ? 'Sin asignar' : a.name,
          total: a.totalDeliverables,
          completionPct: a.percentage
        },
        {
          name: b.isUnassigned ? 'Sin asignar' : b.name,
          total: b.totalDeliverables,
          completionPct: b.percentage
        }
      )
    })

  const maxDeveloperTasks = computeMaxDeveloperTasks(
    sortedList.map((d) => ({
      total: d.totalDeliverables,
      isUnassigned: d.isUnassigned,
      name: d.isUnassigned ? 'Sin asignar' : d.name
    }))
  )
  const totalTeamAssignedTasks = computeTotalTeamAssignedTasks(
    sortedList.map((d) => ({
      total: d.totalDeliverables,
      isUnassigned: d.isUnassigned,
      name: d.isUnassigned ? 'Sin asignar' : d.name
    }))
  )

  const assignedOnly = sortedList.filter((d) => !d.isUnassigned)
  const totalTeamMinutes = assignedOnly.reduce(
    (acc, d) => acc + Math.max(0, Number(d.totalMinutes || 0)),
    0
  )
  const maxDeveloperMinutes = Math.max(
    1,
    ...assignedOnly.map((d) => Math.max(0, Number(d.totalMinutes || 0)))
  )

  const baseList = sortedList.map((d) => {
    const mins = Math.max(0, Number(d.totalMinutes || 0))
    const hoursSharePct =
      !d.isUnassigned && totalTeamMinutes > 0
        ? Math.round((mins / totalTeamMinutes) * 1000) / 10
        : 0
    const hoursBarFillPct =
      !d.isUnassigned && totalTeamMinutes > 0
        ? mins > 0
          ? Math.min(100, Math.max(14, Math.round((mins / maxDeveloperMinutes) * 100)))
          : 0
        : 0
    const paddedHours =
      isTimeLoggedMode.value
        ? mins > 0
          ? `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`
          : '0h 00m'
        : null

    return {
      ...d,
      totalTasks: d.totalDeliverables,
      hoursSharePct,
      hoursBarFillPct,
      hoursFormattedPadded: paddedHours,
      workloadSharePct: d.isUnassigned
        ? 0
        : computeWorkloadSharePct(d.totalDeliverables, totalTeamAssignedTasks),
      workloadBarFillPct: d.isUnassigned
        ? 0
        : computeWorkloadBarFillPct(d.totalDeliverables, maxDeveloperTasks)
    }
  })

  return {
    developers: baseList,
    maxDeveloperTasks,
    maxDeveloperMinutes,
    totalTeamMinutes,
    totalTeamAssignedTasks,
    chartDevelopers: baseList,
    maxDeliverables,
    totalSprintDeliverables,
    totalSprintEpics
  }
})

const developers = computed(() => {
  const base = processedData.value.developers || []
  const order = customDevCardOrder.value
  if (!order.length || base.length <= 1) {
    return [...base].sort((a, b) => {
      if (Boolean(a.isUnassigned) !== Boolean(b.isUnassigned)) {
        return a.isUnassigned ? 1 : -1
      }
      return 0
    })
  }
  const rankMap = new Map(order.map((id, idx) => [id, idx]))
  return [...base].sort((a, b) => {
    const hasA = rankMap.has(a.id)
    const hasB = rankMap.has(b.id)
    if (hasA && hasB) return rankMap.get(a.id) - rankMap.get(b.id)
    if (Boolean(a.isUnassigned) !== Boolean(b.isUnassigned)) {
      return a.isUnassigned ? 1 : -1
    }
    if (hasA) return -1
    if (hasB) return 1
    return 0
  })
})
const maxDeveloperTasks = computed(() => processedData.value.maxDeveloperTasks || 1)
const maxDeveloperMinutes = computed(() => processedData.value.maxDeveloperMinutes || 1)

function isAlertDev(dev) {
  return isUnassignedAlert({ isUnassigned: dev?.isUnassigned, total: dev?.totalDeliverables })
}

function barHeightPct(dev) {
  if (!isAlertDev(dev)) return 100
  return resolveBarHeightPct(
    { isUnassigned: dev?.isUnassigned, total: dev?.totalDeliverables },
    maxDeveloperTasks.value
  )
}

function barFillPct(dev) {
  if (isTimeLoggedMode.value && workloadChartMode.value === 'hours' && !isAlertDev(dev)) {
    return dev?.hoursBarFillPct || 0
  }
  return dev?.workloadBarFillPct || 0
}

const chartDevelopers = computed(() => developers.value)
const totalBars = computed(() => (chartDevelopers.value || []).length)
const workloadChartColSpan = computed(() => {
  if (totalBars.value <= 4) return 2
  if (totalBars.value <= 8) return 3
  return 4
})
const isHoursChartMode = computed(() =>
  Boolean(isTimeLoggedMode.value && workloadChartMode.value === 'hours')
)
const activeChartDevs = computed(() => {
  const list = (chartDevelopers.value || []).filter((d) => !d?.isUnassigned && !isAlertDev(d))
  const byHours = isHoursChartMode.value
  return [...list].sort((a, b) => {
    if (byHours) {
      const diffMins = Number(b.totalMinutes || 0) - Number(a.totalMinutes || 0)
      if (diffMins !== 0) return diffMins
      const diffTasks = Number(b.totalDeliverables || 0) - Number(a.totalDeliverables || 0)
      if (diffTasks !== 0) return diffTasks
      const diffPct = Number(b.percentage || 0) - Number(a.percentage || 0)
      if (diffPct !== 0) return diffPct
    } else {
      const diffTasks = Number(b.totalDeliverables || 0) - Number(a.totalDeliverables || 0)
      if (diffTasks !== 0) return diffTasks
      const diffPct = Number(b.percentage || 0) - Number(a.percentage || 0)
      if (diffPct !== 0) return diffPct
      const diffMins = Number(b.totalMinutes || 0) - Number(a.totalMinutes || 0)
      if (diffMins !== 0) return diffMins
    }
    return String(a.name || '').localeCompare(String(b.name || ''), 'es')
  })
})
const unassignedChartDev = computed(
  () => (chartDevelopers.value || []).find((d) => d?.isUnassigned || isAlertDev(d)) || null
)
const idealSharePct = computed(() =>
  activeChartDevs.value.length > 0 ? Math.round(100 / activeChartDevs.value.length) : 0
)
const idealLineHeightPct = computed(() => {
  const count = activeChartDevs.value.length
  if (count <= 0) return 0
  if (isHoursChartMode.value) {
    const totalMins = Number(processedData.value.totalTeamMinutes || 0)
    const maxMins = Number(maxDeveloperMinutes.value || 1)
    if (totalMins > 0 && maxMins > 0) {
      const idealMins = totalMins / count
      return Math.min(92, Math.max(16, Math.round((idealMins / maxMins) * 100)))
    }
  } else {
    const totalTasks = Number(processedData.value.totalTeamAssignedTasks || 0)
    const maxTasks = Number(maxDeveloperTasks.value || 1)
    if (totalTasks > 0 && maxTasks > 0) {
      const idealTasks = totalTasks / count
      return Math.min(92, Math.max(16, Math.round((idealTasks / maxTasks) * 100)))
    }
  }
  return Math.min(92, Math.max(16, idealSharePct.value))
})

const workloadBalanceDiagnosis = computed(() => {
  const devs = activeChartDevs.value
  const count = devs.length
  const ideal = idealSharePct.value
  const hoursMode = isHoursChartMode.value

  let topDev = null
  let topShareNum = 0
  for (const d of devs) {
    const share = hoursMode ? Number(d.hoursSharePct || 0) : Number(d.workloadSharePct || 0)
    const tieVal = hoursMode ? Number(d.totalMinutes || 0) : Number(d.totalDeliverables || 0)
    const curTieVal = topDev
      ? hoursMode
        ? Number(topDev.totalMinutes || 0)
        : Number(topDev.totalDeliverables || 0)
      : -1
    if (!topDev || share > topShareNum || (share === topShareNum && tieVal > curTieVal)) {
      topDev = d
      topShareNum = share
    }
  }

  const topDevName = topDev?.name || 'Sin datos'
  const topDevShortName = topDev ? getShortFirstName(topDev) : 'Sin datos'
  const topDevTasksCount = Number(topDev?.totalDeliverables ?? topDev?.totalTasks ?? 0)
  const topDevHoursFormatted = topDev?.totalHoursFormatted || '0h 0m'
  const topDevSharePct = String(Math.round(topShareNum * 10) / 10).replace('.', ',')
  const isHighDependency = count >= 2 && topShareNum >= ideal * 1.5

  const totalTeamMins = Number(processedData.value.totalTeamMinutes || 0)
  const avgMins = count > 0 ? Math.round(totalTeamMins / count) : 0
  const avgHoursFormatted = formatMinutesAsHoursMinutes(avgMins)
  const totalTeamHoursFormatted =
    appWebSprintHours.value?.formattedNetHours || formatMinutesAsHoursMinutes(totalTeamMins)

  const totalAssignedTasks = Number(processedData.value.totalTeamAssignedTasks || 0)
  const rawAvgTasks = count > 0 ? Math.round((totalAssignedTasks / count) * 10) / 10 : 0
  const avgTasksPerDev = Number.isInteger(rawAvgTasks)
    ? String(rawAvgTasks)
    : rawAvgTasks.toFixed(1).replace('.', ',')

  const unassignedCount = Number(unassignedChartDev.value?.totalDeliverables || 0)
  const totalSprintTasks = Math.max(
    totalAssignedTasks + unassignedCount,
    Number(processedData.value.totalSprintDeliverables || 0)
  )
  const unassignedPctSobreSprint =
    totalSprintTasks > 0
      ? ((unassignedCount / totalSprintTasks) * 100).toFixed(1).replace('.', ',')
      : '0'

  return {
    activeDevsCount: count,
    idealSharePct: ideal,
    topDevShortName,
    topDevName,
    topDevTasksCount,
    topDevHoursFormatted,
    topDevSharePct,
    isHighDependency,
    avgHoursFormatted,
    totalTeamHoursFormatted,
    avgTasksPerDev,
    totalAssignedTasks,
    unassignedCount,
    totalSprintTasks,
    unassignedPctSobreSprint
  }
})

function getShortFirstName(dev) {
  if (!dev) return ''
  if (dev.isUnassigned || isAlertDev(dev)) return 'Sin asignar'
  const clean = String(dev.name || '').trim()
  if (!clean) return ''
  return clean.split(/\s+/)[0] || clean
}

function getDevActiveCountsParts(dev) {
  if (!dev) return [{ text: '0 entregables', isBug: false }]
  const parts = []
  if ((dev.huCount || 0) > 0) {
    parts.push({ text: `${dev.huCount} Hist.`, isBug: false })
  }
  if ((dev.epicMilestoneCount || 0) > 0) {
    parts.push({ text: `${dev.epicMilestoneCount} Ép.`, isBug: false })
  }
  if ((dev.taskCount || 0) > 0) {
    parts.push({ text: `${dev.taskCount} Tar.`, isBug: false })
  }
  if ((dev.bugCount || 0) > 0) {
    parts.push({
      text: `${dev.bugCount} ${dev.bugCount === 1 ? 'Bug' : 'Bugs'}`,
      isBug: true
    })
  }
  if (parts.length === 0) {
    parts.push({ text: '0 entregables', isBug: false })
  }
  return parts
}

function getDevActiveCountsTitle(dev) {
  return getDevActiveCountsParts(dev)
    .map((p) => p.text)
    .join(' · ')
}

function openDevModal(dev, preFilter = null) {
  selectedDev.value = dev
  modalSearch.value = ''
  // Siempre inicializa ambos <select> desbloqueados en 'ALL'
  selectedStatus.value = 'ALL'
  selectedType.value = 'ALL'

  if (preFilter?.status) {
    const cleanStatus = String(preFilter.status).trim()
    activeDevPreFilter.value = {
      kind: 'status',
      value: cleanStatus.toLowerCase(),
      label: `Estado: ${cleanStatus}`
    }
  } else if (preFilter?.type) {
    const cleanType = String(preFilter.type).trim()
    activeDevPreFilter.value = {
      kind: 'type',
      value: cleanType.toLowerCase(),
      label: `Tipo: ${cleanType}`
    }
  } else {
    activeDevPreFilter.value = null
  }
}

function handleDevSelectChange() {
  // Si el usuario selecciona manualmente una opción en <select>, se libera el pre-filtro inicial
  // para evaluar el universo completo de ítems asignados sin quedar trabado en un estado
  if (activeDevPreFilter.value !== null) {
    activeDevPreFilter.value = null
  }
}

function resetDevModalFilters() {
  modalSearch.value = ''
  selectedStatus.value = 'ALL'
  selectedType.value = 'ALL'
  activeDevPreFilter.value = null
}

function closeDevModal() {
  selectedDev.value = null
  activeDevPreFilter.value = null
}

// Opciones de estado dinámicas extraídas del pool completo de ítems del desarrollador (subtareas + tareas directas + épicas)
const modalStatusOptions = computed(() => {
  if (!selectedDev.value) return []
  const list = selectedDev.value.deliverables || []
  const map = new Map()
  for (const item of list) {
    const label = String(item.flowState?.label || item.statusRaw || 'Por Hacer').trim()
    const norm = label.toLowerCase().trim()
    if (!map.has(norm)) {
      map.set(norm, { label, count: 0 })
    }
    map.get(norm).count += 1
  }
  return Array.from(map.values())
})

const hasActiveModalFilter = computed(() => {
  return (
    selectedStatus.value !== 'ALL' ||
    selectedType.value !== 'ALL' ||
    Boolean(activeDevPreFilter.value) ||
    Boolean(modalSearch.value.trim())
  )
})

const modalFilteredDeliverables = computed(() => {
  if (!selectedDev.value) return []
  const list = selectedDev.value.deliverables || []
  const q = modalSearch.value.trim().toLowerCase()
  const normStatus = String(selectedStatus.value || 'ALL').toLowerCase().trim()
  const normType = String(selectedType.value || 'ALL').toLowerCase().trim()
  const preFilter = activeDevPreFilter.value

  return list.filter((item) => {
    if (preFilter) {
      if (preFilter.kind === 'status') {
        const itemStatusNorm = String(item.flowState?.label || item.statusRaw || '')
          .toLowerCase()
          .trim()
        const itemRawNorm = String(item.statusRaw || '').toLowerCase().trim()
        if (itemStatusNorm !== preFilter.value && itemRawNorm !== preFilter.value) {
          return false
        }
      } else if (preFilter.kind === 'type') {
        const itemTypeNorm = String(item.type || '').toLowerCase().trim()
        if (itemTypeNorm !== preFilter.value) {
          return false
        }
      }
    }

    if (q) {
      const matchText =
        item.taskId.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.parentEpicName.toLowerCase().includes(q) ||
        item.flowState.label.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q) ||
        item.complexity.toLowerCase().includes(q) ||
        item.approver.toLowerCase().includes(q) ||
        String(item.versionLabel || '').toLowerCase().includes(q)
      if (!matchText) return false
    }

    if (normStatus !== 'all') {
      const itemStatusNorm = String(item.flowState?.label || item.statusRaw || '')
        .toLowerCase()
        .trim()
      const itemRawNorm = String(item.statusRaw || '').toLowerCase().trim()
      if (itemStatusNorm !== normStatus && itemRawNorm !== normStatus) {
        return false
      }
    }

    if (normType !== 'all') {
      const itemTypeNorm = String(item.type || '').toLowerCase().trim()
      if (itemTypeNorm !== normType) {
        return false
      }
    }

    return true
  })
})
</script>

<template>
  <section class="space-y-5">
    <!-- Nivel 1 — Encabezado de la Sección con Propósito Gerencial -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between border-b border-white/[0.08] pb-3.5 gap-3">
      <div class="flex items-start gap-3">
        <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#182235] text-cyan-400 border border-white/[0.06] mt-0.5">
          <Users class="h-4 w-4" />
        </span>
        <div>
          <h3 class="text-base font-bold tracking-tight text-white">
            Carga Operativa y Avance Individual por Desarrollador
          </h3>
          <p class="text-xs text-slate-400 leading-relaxed mt-0.5">
            Distribución de tareas entre integrantes activos y avance ponderado de cada persona.
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2 text-xs font-kpi text-slate-300 shrink-0 flex-wrap">
        <button
          v-if="customDevCardOrder.length > 0"
          type="button"
          class="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-cyan-400/35 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 font-semibold transition"
          title="Restablecer orden automático de tarjetas"
          @click="resetCustomDevCardOrder"
        >
          <RotateCcw class="h-3 w-3" />
          <span>Restablecer orden</span>
        </button>
        <button
          v-if="excludedDevelopersList.length > 0"
          type="button"
          class="cursor-pointer px-3 py-1 rounded-xl border border-white/[0.06] bg-[#182235] text-amber-300 hover:bg-[#1f2b42] font-semibold transition"
          @click="isManageExcludedModalOpen = true"
        >
          {{ excludedDevelopersList.length }} desvinculado(s)
        </button>
        <span class="px-3 py-1 rounded-xl border border-white/[0.06] bg-[#182235] text-slate-200 font-semibold">
          {{ developers.length }} integrantes
        </span>
      </div>
    </div>

    <div
      v-if="developers.length === 0"
      class="bg-[#111827] border border-white/[0.08] rounded-2xl p-8 text-center text-xs text-slate-400 shadow-xl"
    >
      Sin desarrolladores vinculados a este Sprint. Asigna usuarios desde el módulo de Usuarios o sube el CSV del Sprint para calcular la Carga de Trabajo por Desarrollador.
    </div>

    <!-- GRILLA BASE ÚNICA DE 5 COLUMNAS CON SPAN PROPORCIONAL EN EL GRÁFICO (2, 3 O 4 COLS) -->
    <TransitionGroup
      v-else
      name="epic-dnd"
      tag="div"
      data-dev-dnd-scope="cards"
      class="bento-five-col-grid grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 items-stretch"
      style="align-items: stretch;"
    >
      <!-- TARJETA 1 (TOP-LEFT): GRÁFICO VERTICAL "Distribución de Carga Operativa" -->
      <article
        key="__bento_workload_chart__"
        class="relative hover:z-30 bg-[#111827] border border-white/[0.08] rounded-2xl p-5 shadow-xl flex flex-col justify-between transition hover:bg-[#151e30] select-none h-full"
        :class="
          workloadChartColSpan === 2
            ? 'col-span-1 sm:col-span-2 md:col-span-2 lg:col-span-2 xl:col-span-2'
            : workloadChartColSpan === 3
              ? 'col-span-1 sm:col-span-2 md:col-span-3 lg:col-span-3 xl:col-span-3'
              : 'col-span-1 sm:col-span-2 md:col-span-3 lg:col-span-3 xl:col-span-4'
        "
      >
        <div class="shrink-0">
          <div class="flex items-center justify-between gap-2 flex-nowrap">
            <h4
              class="text-base sm:text-lg font-bold text-white tracking-tight truncate min-w-0"
              :title="
                workloadChartColSpan === 2
                  ? 'Distribución de Carga Operativa'
                  : 'Distribución de Carga Operativa por Desarrollador'
              "
            >
              {{
                workloadChartColSpan === 2
                  ? 'Distribución de Carga Operativa'
                  : 'Distribución de Carga Operativa por Desarrollador'
              }}
            </h4>

            <!-- Toggle exclusivo App Web: [Horas | %] iniciando en Horas -->
            <div
              v-if="isTimeLoggedMode"
              class="inline-flex items-center rounded-xl border border-white/[0.06] bg-[#182235] p-[3px] text-xs font-semibold shrink-0"
              @click.stop
            >
              <button
                type="button"
                class="cursor-pointer rounded-lg px-2.5 py-1 text-xs whitespace-nowrap transition"
                :class="
                  workloadChartMode === 'hours'
                    ? 'bg-cyan-400 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                "
                @click.stop="workloadChartMode = 'hours'"
              >
                Horas
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-lg px-2.5 py-1 text-xs whitespace-nowrap transition"
                :class="
                  workloadChartMode === 'pct'
                    ? 'bg-cyan-400 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                "
                @click.stop="workloadChartMode = 'pct'"
              >
                {{ workloadChartColSpan === 2 ? '%' : '% Participación' }}
              </button>
            </div>
            <span
              v-else
              class="text-xs font-semibold px-2.5 py-1 rounded-xl border border-white/[0.06] bg-[#182235] text-emerald-300 whitespace-nowrap shrink-0"
            >
              {{ workloadChartColSpan === 2 ? '% Equipo' : '% Participación sobre Equipo' }}
            </span>
          </div>
          <p
            class="text-xs text-slate-400 mt-1"
            style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;"
          >
            <template v-if="isTimeLoggedMode && workloadChartMode === 'hours'">
              Horas propias invertidas (<code class="font-mono text-cyan-300">Time Logged</code> sin Rollup) y peso porcentual de cada integrante en el equipo.
            </template>
            <template v-else>
              Porcentaje de entregables asignados que concentra cada desarrollador, aislando las tareas sin responsable.
            </template>
          </p>
        </div>

        <!-- CUERPO DEL PANEL: BARRAS DISTRIBUIDAS PROPORCIONALMENTE EN EL ANCHO ÚTIL + 3 TARJETAS INFERIORES DE BALANCE -->
        <div class="flex-1 my-1.5 flex flex-col justify-between gap-3">
          <!-- ZONA SUPERIOR: CÁPSULAS / TUBOS VERTICALES REPARTIDOS EN EL ANCHO ÚTIL (SCROLL SOLO SI SUPERA EL ANCHO) -->
          <div
            class="w-full"
            :class="totalBars > 8 ? 'overflow-x-auto custom-scrollbar pb-1' : 'overflow-visible'"
          >
            <div class="w-full flex items-start justify-between gap-2 sm:gap-3 px-1">
              <!-- Sub-contenedor de Desarrolladores Activos (la línea de Equilibrio ideal cubre exactamente el ancho de las barras activas) -->
              <div
                class="relative flex-1 flex items-start justify-around pt-[42px] pb-1 gap-2 sm:gap-3"
              >
                <!-- Línea Horizontal Punteada de Equilibrio Ideal (ajustada a la escala de 175px de las barras) -->
                <div
                  v-if="activeChartDevs.length > 0 && idealSharePct > 0"
                  class="pointer-events-none absolute inset-x-0 z-20"
                  style="top: 42px; height: 175px;"
                >
                  <div
                    class="absolute inset-x-0 flex items-center justify-end"
                    :style="{
                      bottom: `${idealLineHeightPct}%`,
                      borderTop: '1.5px dashed rgba(34, 211, 238, 0.38)'
                    }"
                  >
                    <span
                      class="font-kpi select-none -translate-y-1/2"
                      style="font-size: 10.5px; color: #38bdf8; background: rgba(7, 11, 20, 0.88); padding: 1px 6px; border-radius: 4px; border: 1px solid rgba(56, 189, 248, 0.22); white-space: nowrap;"
                    >
                      Equilibrio ideal · {{ idealSharePct }}%
                    </span>
                  </div>
                </div>

                <!-- Tubos de Desarrolladores Activos -->
                <div
                  v-for="dev in activeChartDevs"
                  :key="`bar-${dev?.id || Math.random()}`"
                  role="button"
                  tabindex="0"
                  @click="openDevModal(dev)"
                  @keydown.enter="openDevModal(dev)"
                  class="flex flex-col items-center cursor-pointer group/bar relative hover:z-30 flex-1 min-w-[60px] max-w-[110px]"
                >
                <!-- Pista vertical de 175px con valores superiores en 2 niveles -->
                <div class="tube-stage relative w-full shrink-0" style="height: 175px; min-height: 165px;">
                  <div
                    class="absolute left-1/2 -translate-x-1/2 flex flex-col items-center leading-tight whitespace-nowrap select-none z-10"
                    style="bottom: calc(100% + 6px);"
                  >
                    <template v-if="isHoursChartMode">
                      <span
                        class="font-kpi font-bold transition-colors tabular-nums"
                        style="font-size: 13px; font-weight: 700;"
                        :class="(dev?.totalMinutes || 0) > 0 ? 'text-cyan-300 group-hover/bar:text-cyan-200' : 'text-slate-400'"
                      >
                        {{ dev.totalHoursFormatted || '0h 0m' }}
                      </span>
                      <span class="font-kpi tabular-nums" style="font-size: 11px; color: #94a3b8;">
                        {{ String(dev.hoursSharePct || 0).replace('.', ',') }}%
                      </span>
                    </template>
                    <template v-else>
                      <span
                        class="font-kpi font-bold transition-colors tabular-nums"
                        style="font-size: 13px; font-weight: 700;"
                        :class="(dev?.workloadSharePct || 0) > 0 ? 'text-cyan-300 group-hover/bar:text-cyan-200' : 'text-slate-400'"
                      >
                        {{ String(dev?.workloadSharePct || 0).replace('.', ',') }}%
                      </span>
                      <span class="font-kpi tabular-nums" style="font-size: 11px; color: #94a3b8;">
                        {{ dev?.totalTasks ?? dev?.totalDeliverables ?? 0 }} tar.
                      </span>
                    </template>
                  </div>

                  <div
                    class="tube-track absolute bottom-0 left-1/2 -translate-x-1/2 bg-[#182235] overflow-hidden flex flex-col justify-end transition-all duration-500 group-hover/bar:ring-2 group-hover/bar:ring-cyan-400/50"
                    :style="{
                      height: '175px',
                      minHeight: '165px',
                      width: workloadChartColSpan === 2 ? '20px' : '18px',
                      borderRadius: '999px',
                      flexShrink: 0
                    }"
                  >
                    <div
                      class="w-full bg-gradient-to-t from-cyan-500 to-emerald-400 rounded-full transition-all duration-500"
                      :style="{ height: `${barFillPct(dev)}%` }"
                    />
                  </div>
                </div>

                <!-- Avatar Circular + Primer Nombre + Mini-Pill % Avance Individual -->
                <div class="mt-2 flex flex-col items-center gap-1">
                  <div
                    class="h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold font-kpi border shrink-0 transition-transform duration-200 group-hover/bar:scale-110 relative overflow-hidden"
                    :class="dev.avatarColor"
                  >
                    <img
                      v-if="dev.avatarUrl"
                      :src="dev.avatarUrl"
                      :alt="dev.name"
                      draggable="false"
                      class="absolute inset-0 h-full w-full object-cover pointer-events-none"
                      @error="$event.target.style.display = 'none'"
                    />
                    <span v-else>{{ dev.initials }}</span>
                  </div>

                  <span
                    class="select-none truncate max-w-[72px] text-[11px] leading-[16px] whitespace-nowrap"
                    style="color: #e2e8f0; font-weight: 500;"
                    :title="dev.name"
                  >
                    {{ getShortFirstName(dev) }}
                  </span>

                  <span
                    class="font-kpi tabular-nums select-none"
                    style="font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; background: rgba(16, 185, 129, 0.14); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.28); white-space: nowrap;"
                    :title="`Avance ponderado individual: ${dev.percentage || 0}%`"
                  >
                    {{ String(dev.percentage || 0).replace('.', ',') }}%
                  </span>
                </div>

                <!-- Tooltip al hover del tubo -->
                <div
                  class="pointer-events-none absolute bottom-full mb-2 hidden group-hover/bar:flex flex-col z-50 w-56 rounded-xl border border-white/[0.12] bg-[#111827] p-3 shadow-2xl text-left"
                >
                  <div class="flex items-center gap-2 border-b border-white/[0.08] pb-1.5 mb-1.5">
                    <div class="h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold border" :class="dev.avatarColor">
                      <span>{{ dev.initials }}</span>
                    </div>
                    <span class="text-xs font-bold text-white truncate">{{ dev.name }}</span>
                  </div>
                  <div class="flex justify-between text-xs py-0.5">
                    <span class="text-slate-400">Total asignadas:</span>
                    <span class="text-white font-bold font-kpi">{{ dev.totalDeliverables }}</span>
                  </div>
                  <div class="flex justify-between text-xs py-0.5">
                    <span class="text-cyan-300">% Carga equipo:</span>
                    <span class="text-cyan-300 font-bold font-kpi">{{ dev.workloadSharePct }}%</span>
                  </div>
                  <div class="flex justify-between text-xs py-0.5">
                    <span class="text-emerald-300">Aprobadas (100%):</span>
                    <span class="text-emerald-300 font-bold font-kpi">{{ dev.terminadoCount }}</span>
                  </div>
                  <div class="flex justify-between text-xs py-0.5">
                    <span class="text-slate-400">En curso / Pend.:</span>
                    <span class="text-slate-200 font-bold font-kpi">{{ dev.sinTerminarCount }}</span>
                  </div>
                  <div v-if="isTimeLoggedMode" class="flex justify-between text-xs py-0.5">
                    <span class="text-cyan-300">⏱ Horas invertidas:</span>
                    <span class="text-cyan-300 font-bold font-kpi">{{ dev.totalHoursFormatted }} ({{ String(dev.hoursSharePct || 0).replace('.', ',') }}%)</span>
                  </div>
                  <div class="flex justify-between text-xs py-0.5 border-t border-white/[0.08] mt-1 pt-1">
                    <span class="text-lime-300 font-semibold">Avance Ponderado:</span>
                    <span class="text-lime-300 font-bold font-kpi">{{ dev.percentage }}%</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Columna separada ámbar: Sin asignar (cuando unassignedCount > 0) -->
            <div
              v-if="unassignedChartDev"
              role="button"
              tabindex="0"
              @click="openDevModal(unassignedChartDev)"
              @keydown.enter="openDevModal(unassignedChartDev)"
              class="flex flex-col items-center cursor-pointer group/bar relative hover:z-30 shrink-0 pt-[42px] pb-1 pl-3 sm:pl-4 border-l border-dashed border-white/[0.15] w-[74px] sm:w-[82px]"
            >
              <div class="tube-stage relative w-full shrink-0" style="height: 175px; min-height: 165px;">
                <div
                  class="absolute left-1/2 -translate-x-1/2 flex flex-col items-center leading-none whitespace-nowrap select-none z-10"
                  style="bottom: calc(100% + 6px);"
                >
                  <span
                    class="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-[#182235] px-2 py-1 text-xs font-bold font-kpi text-amber-300"
                  >
                    <span>⚠ {{ unassignedChartDev.totalDeliverables }}</span>
                  </span>
                </div>

                <div
                  class="tube-track absolute bottom-0 left-1/2 -translate-x-1/2 bg-amber-500/15 border border-dashed border-amber-400/60 overflow-hidden flex flex-col justify-end transition-all duration-500 group-hover/bar:ring-2 group-hover/bar:ring-amber-400/50"
                  :style="{
                    height: '175px',
                    minHeight: '165px',
                    width: '18px',
                    borderRadius: '999px',
                    flexShrink: 0
                  }"
                >
                  <div
                    class="w-full bg-amber-400/45 rounded-full transition-all duration-500"
                    :style="{ height: `${barHeightPct(unassignedChartDev)}%` }"
                  />
                </div>
              </div>

              <div class="mt-2 flex flex-col items-center gap-1">
                <div
                  class="h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold font-kpi border border-amber-400/60 bg-[#182235] text-amber-300 shrink-0 transition-transform duration-200 group-hover/bar:scale-110"
                >
                  <AlertTriangle class="h-4 w-4" />
                </div>

                <span
                  class="select-none whitespace-nowrap text-[11px] leading-[16px]"
                  style="color: #fcd34d; font-weight: 500;"
                >
                  Sin asignar
                </span>

                <span
                  class="font-kpi tabular-nums select-none"
                  style="font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; background: rgba(245, 158, 11, 0.15); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.32); white-space: nowrap;"
                >
                  {{ String(unassignedChartDev.percentage || 0).replace('.', ',') }}%
                </span>
              </div>

              <div
                class="pointer-events-none absolute bottom-full right-0 mb-2 hidden group-hover/bar:flex flex-col z-50 w-56 rounded-xl border border-white/[0.12] bg-[#111827] p-3 shadow-2xl text-left"
              >
                <div class="flex items-center gap-2 border-b border-white/[0.08] pb-1.5 mb-1.5">
                  <div class="h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold border border-amber-400/50 bg-[#182235] text-amber-300">
                    <AlertTriangle class="h-3 w-3" />
                  </div>
                  <span class="text-xs font-bold text-amber-300 truncate">Sin asignar</span>
                </div>
                <div class="flex justify-between text-xs py-0.5">
                  <span class="text-slate-400">Tareas sin asignar:</span>
                  <span class="text-white font-bold font-kpi">{{ unassignedChartDev.totalDeliverables }}</span>
                </div>
                <div class="flex justify-between text-xs py-0.5">
                  <span class="text-emerald-300">Aprobadas (100%):</span>
                  <span class="text-emerald-300 font-bold font-kpi">{{ unassignedChartDev.terminadoCount }}</span>
                </div>
                <div class="flex justify-between text-xs py-0.5">
                  <span class="text-slate-400">En curso / Pend.:</span>
                  <span class="text-slate-200 font-bold font-kpi">{{ unassignedChartDev.sinTerminarCount }}</span>
                </div>
              </div>
            </div>
            </div>
          </div>

          <!-- FILA HORIZONTAL INFERIOR DE 3 TARJETAS DE BALANCE -->
          <div
            class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-white/[0.06]"
          >
            <!-- Tarjeta 1 · Mayor carga actual -->
            <div class="workload-diagnosis-box">
              <span class="text-[11px] font-medium text-slate-400 leading-tight">
                Mayor carga actual
              </span>
              <div
                class="font-kpi leading-snug flex flex-wrap items-baseline gap-x-1"
                style="font-size: 14px; font-weight: 800; color: #f8fafc;"
                :title="workloadBalanceDiagnosis.topDevName"
              >
                <span>{{ workloadBalanceDiagnosis.topDevShortName }}</span>
                <span class="text-slate-500">·</span>
                <span style="color: #22d3ee;">{{ workloadBalanceDiagnosis.topDevSharePct }}%</span>
                <span class="text-xs font-medium text-slate-400 whitespace-nowrap">
                  ({{
                    isHoursChartMode
                      ? workloadBalanceDiagnosis.topDevHoursFormatted
                      : `${workloadBalanceDiagnosis.topDevTasksCount} ${workloadBalanceDiagnosis.topDevTasksCount === 1 ? 'tarea' : 'tareas'}`
                  }})
                </span>
              </div>
              <div>
                <span
                  v-if="workloadBalanceDiagnosis.isHighDependency"
                  class="inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-400/30"
                >
                  Supera el ideal ({{ workloadBalanceDiagnosis.idealSharePct }}%)
                </span>
                <span
                  v-else
                  class="inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30"
                >
                  Carga equilibrada (Ideal {{ workloadBalanceDiagnosis.idealSharePct }}%)
                </span>
              </div>
            </div>

            <!-- Tarjeta 2 · Promedio por persona -->
            <div class="workload-diagnosis-box">
              <span class="text-[11px] font-medium text-slate-400 leading-tight">
                Promedio por persona
              </span>
              <div class="font-kpi text-[14.5px] font-extrabold text-white leading-snug">
                <template v-if="isHoursChartMode">
                  {{ workloadBalanceDiagnosis.avgHoursFormatted }}
                </template>
                <template v-else>
                  {{ workloadBalanceDiagnosis.avgTasksPerDev }} {{ workloadBalanceDiagnosis.avgTasksPerDev === '1' ? 'tarea' : 'tareas' }}
                </template>
              </div>
              <span class="text-[11px] font-kpi text-slate-400 leading-tight">
                <template v-if="isHoursChartMode">
                  {{ workloadBalanceDiagnosis.totalTeamHoursFormatted }} repartidas en {{ workloadBalanceDiagnosis.activeDevsCount }} {{ workloadBalanceDiagnosis.activeDevsCount === 1 ? 'persona' : 'personas' }}
                </template>
                <template v-else>
                  {{ workloadBalanceDiagnosis.totalAssignedTasks }} {{ workloadBalanceDiagnosis.totalAssignedTasks === 1 ? 'tarea repartida' : 'tareas repartidas' }} en {{ workloadBalanceDiagnosis.activeDevsCount }} {{ workloadBalanceDiagnosis.activeDevsCount === 1 ? 'persona' : 'personas' }}
                </template>
              </span>
            </div>

            <!-- Tarjeta 3 · Pendientes sin responsable -->
            <div class="workload-diagnosis-box">
              <span class="text-[11px] font-medium text-slate-400 leading-tight">
                Pendientes sin responsable
              </span>
              <div
                v-if="workloadBalanceDiagnosis.unassignedCount > 0"
                class="font-kpi text-[14.5px] font-extrabold leading-snug"
                style="color: #fbbf24;"
              >
                {{ workloadBalanceDiagnosis.unassignedCount }}
                {{ workloadBalanceDiagnosis.unassignedCount === 1 ? 'tarea' : 'tareas' }} ({{ workloadBalanceDiagnosis.unassignedPctSobreSprint }}%)
              </div>
              <div
                v-else
                class="font-kpi text-[14.5px] font-extrabold leading-snug"
                style="color: #34d399;"
              >
                0 tareas (0%)
              </div>
              <span class="text-[11px] font-kpi text-slate-400 leading-tight">
                De {{ workloadBalanceDiagnosis.totalSprintTasks }} {{ workloadBalanceDiagnosis.totalSprintTasks === 1 ? 'tarea total' : 'tareas totales' }} del Sprint
              </span>
            </div>
          </div>
        </div>

        <div
          class="text-xs text-slate-400 border-t border-white/[0.08] pt-2.5 mt-auto shrink-0 overflow-hidden"
          style="display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: nowrap;"
        >
          <div class="flex items-center gap-3 min-w-0 overflow-hidden whitespace-nowrap">
            <span class="inline-flex items-center gap-1.5 text-cyan-300 font-semibold truncate">
              <span class="h-2.5 w-2.5 rounded-full bg-gradient-to-t from-cyan-500 to-emerald-400 shrink-0" />
              <span class="truncate">
                {{
                  isTimeLoggedMode && workloadChartMode === 'hours'
                    ? workloadChartColSpan === 2
                      ? 'Horas y % Equipo'
                      : 'Horas Propias y % sobre el Equipo'
                    : workloadChartColSpan === 2
                      ? '% Carga Equipo'
                      : '% de Carga sobre el Equipo'
                }}
              </span>
            </span>
            <span class="inline-flex items-center gap-1.5 text-slate-300 shrink-0">
              <span class="h-2.5 w-2.5 rounded-full bg-[#182235] border border-white/10 shrink-0" />
              <span>{{ workloadChartColSpan === 2 ? 'Capacidad Ref.' : 'Capacidad Máxima de Referencia' }}</span>
            </span>
          </div>
        </div>
      </article>

      <!-- TARJETAS INDIVIDUALES POR DESARROLLADOR (1ra TARJETA ARRIBA A LA DERECHA + ALTURA 100% UNIFORME) -->
      <article
        v-for="(dev, index) in (developers || [])"
        :key="dev?.id"
        data-dev-dnd-card="true"
        :data-dnd-id="dev?.id"
        role="button"
        tabindex="0"
        @click="handleDevCardClick(dev)"
        @keydown.enter="openDevModal(dev)"
        class="group relative hover:z-30 bg-[#111827] border rounded-2xl px-4 py-5 shadow-xl flex flex-col justify-between h-full transition-colors duration-200 hover:bg-[#151e30] cursor-pointer select-none"
        :class="[
          isAlertDev(dev) ? 'border-l-4 border-l-amber-400' : '',
          draggingDevId === dev?.id ? 'epic-dnd-placeholder' : 'border-white/[0.08]'
        ]"
        style="display: flex; flex-direction: column; height: 100%; opacity: 1;"
      >
        <div>
          <div
            class="dev-card-header flex items-center justify-between gap-2.5 mb-3"
            :class="isTimeLoggedMode ? 'min-h-[64px]' : 'min-h-[44px]'"
          >
            <!-- Izquierda: [⋮⋮ sutil] + [Avatar con ★ Aprobador superpuesto] + [Nombre completo y conteos > 0] -->
            <div class="flex items-center gap-2.5 flex-1 min-w-0">
              <div class="inline-flex items-center shrink-0">
                <span
                  data-dev-drag-handle="true"
                  class="dev-card-drag-grip"
                  title="Arrastra desde aquí para mover la tarjeta"
                  aria-label="Arrastra desde aquí para mover la tarjeta"
                  @pointerdown.stop.prevent="onDevHandlePointerDown(index, dev?.id, $event)"
                  @click.stop.prevent
                >
                  <svg viewBox="0 0 10 16" class="w-[10px] h-[15px]" fill="currentColor" aria-hidden="true">
                    <circle cx="2.5" cy="3" r="1.35" />
                    <circle cx="7.5" cy="3" r="1.35" />
                    <circle cx="2.5" cy="8" r="1.35" />
                    <circle cx="7.5" cy="8" r="1.35" />
                    <circle cx="2.5" cy="13" r="1.35" />
                    <circle cx="7.5" cy="13" r="1.35" />
                  </svg>
                </span>

                <div class="relative h-8 w-8 shrink-0">
                  <div
                    class="h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold font-kpi border relative overflow-hidden"
                    :class="isAlertDev(dev) ? 'text-amber-300 bg-[#182235] border-amber-400/40' : dev?.avatarColor"
                  >
                    <AlertTriangle v-if="isAlertDev(dev)" class="h-4 w-4" />
                    <img
                      v-else-if="dev?.avatarUrl"
                      :src="dev.avatarUrl"
                      :alt="dev?.name"
                      draggable="false"
                      class="absolute inset-0 h-full w-full object-cover pointer-events-none"
                      @error="$event.target.style.display = 'none'"
                    />
                    <Users v-else-if="dev?.isUnassigned" class="h-4 w-4 text-slate-300" />
                    <span v-else>{{ dev?.initials }}</span>
                  </div>
                  <!-- Badge circular ★ dorado superpuesto en esquina inferior derecha del avatar -->
                  <span
                    v-if="dev?.isApprover && !dev?.isUnassigned"
                    title="Aprobador MR"
                    class="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full bg-amber-400 text-slate-950 border border-[#111827] flex items-center justify-center text-[8.5px] font-bold leading-none shadow-sm select-none"
                  >
                    ★
                  </span>
                </div>
              </div>

              <div class="flex-1 min-w-0">
                <h4
                  class="text-[14.5px] font-bold tracking-tight leading-[1.25] group-hover:text-cyan-300 transition-colors truncate"
                  :class="isAlertDev(dev) ? 'text-amber-300' : 'text-white'"
                  :title="dev?.isUnassigned ? 'Sin asignar' : dev?.name"
                >
                  {{ dev?.isUnassigned ? 'Sin asignar' : dev?.name }}
                </h4>
                <p
                  class="dev-card-counts-line font-kpi mt-0.5"
                  :title="getDevActiveCountsTitle(dev)"
                >
                  <template v-for="(part, pIdx) in getDevActiveCountsParts(dev)" :key="`cnt-${pIdx}`">
                    <span v-if="pIdx > 0" class="text-slate-500"> · </span>
                    <span :class="part.isBug ? 'text-rose-300 font-semibold' : 'text-[#94a3b8]'">{{ part.text }}</span>
                  </template>
                </p>
                <!-- Regla exclusiva de horas en App Web -->
                <p
                  v-if="isTimeLoggedMode"
                  class="text-xs font-kpi font-bold text-cyan-300 mt-1 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Clock class="h-3.5 w-3.5 shrink-0" />
                  <span>{{ dev?.totalHoursFormatted || '0h 00m' }}</span>
                </p>
              </div>
            </div>

            <!-- Papelera separada con holgura a la derecha -->
            <button
              type="button"
              data-no-drag="true"
              class="ml-auto shrink-0 self-start p-1 -mr-1 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
              :title="dev?.isUnassigned ? 'Desvincular tareas sin asignar del Sprint' : 'Desvincular del Sprint'"
              @click.stop="promptUnlinkDev(dev)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>

          <div class="relative flex items-center justify-between gap-3 py-3 border-y border-white/[0.06] my-3">
            <div class="text-left min-w-0">
              <div class="text-2xl font-bold font-kpi text-white leading-tight tabular-nums">
                {{ dev?.sinTerminarCount || 0 }}
              </div>
              <div class="text-[11px] text-slate-400 leading-snug whitespace-nowrap">
                En curso / Pend.
              </div>
            </div>

            <div class="text-left min-w-0">
              <div class="text-2xl font-bold font-kpi text-lime-400 leading-tight tabular-nums">
                {{ dev?.terminadoCount || 0 }}
              </div>
              <div class="text-[11px] text-slate-400 leading-snug whitespace-nowrap">
                Aprobadas
              </div>
            </div>

            <div class="flex items-center justify-center h-14 w-14 shrink-0 group/donut cursor-pointer">
              <div class="relative flex items-center justify-center h-14 w-14">
                <svg class="h-14 w-14 -rotate-90" viewBox="0 0 54 54">
                  <circle cx="27" cy="27" r="21" stroke="#182235" stroke-width="4.5" fill="none" />
                  <circle
                    cx="27"
                    cy="27"
                    r="21"
                    stroke="#22d3ee"
                    stroke-width="4.5"
                    fill="none"
                    stroke-linecap="round"
                    stroke-dasharray="131.95"
                    :stroke-dashoffset="131.95 - ((dev?.percentage || 0) / 100) * 131.95"
                    class="transition-all duration-700"
                  />
                </svg>
                <span class="absolute text-xs font-kpi font-bold text-white group-hover/donut:text-cyan-300 transition-colors">
                  {{ dev?.percentage || 0 }}%
                </span>
              </div>

              <div
                class="pointer-events-none absolute bottom-full right-0 mb-2 hidden group-hover/donut:flex flex-col z-50 w-64 rounded-xl border border-white/[0.12] bg-[#111827] p-3 shadow-2xl text-left"
              >
                <div class="flex items-center justify-between border-b border-white/[0.08] pb-1.5 mb-2">
                  <span class="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
                    <span class="h-2 w-2 rounded-full bg-cyan-400" />
                    Escala Oficial Ponderada
                  </span>
                  <span class="text-xs font-kpi text-cyan-300 font-bold px-2 py-0.5 rounded bg-[#182235]">
                    {{ dev?.percentage || 0 }}%
                  </span>
                </div>

                <div v-if="dev?.activeStates && dev.activeStates.length > 0" class="space-y-1 text-[11px] font-kpi">
                  <div
                    v-for="st in dev.activeStates"
                    :key="`tip-${st.key}`"
                    class="flex items-center justify-between gap-2 text-slate-200"
                  >
                    <span class="flex items-center gap-1.5 truncate">
                      <span class="h-1.5 w-1.5 rounded-full shrink-0" :style="{ backgroundColor: st.color }" />
                      <span class="truncate">
                        {{ st.count }} {{ st.label }}{{ st.isOperationalBrake ? '' : ` × ${st.progressPct}%` }}
                      </span>
                    </span>
                    <span
                      v-if="st.isOperationalBrake"
                      class="text-[10px] font-semibold text-amber-300 shrink-0"
                    >
                      Freno (fuera denom.)
                    </span>
                    <span v-else class="font-bold text-white shrink-0">= {{ st.points }}%</span>
                  </div>

                  <div class="pt-1.5 mt-1.5 border-t border-white/[0.08] flex items-center justify-between gap-1 text-[11px] whitespace-nowrap">
                    <strong class="text-slate-300">Avance activo:</strong>
                    <strong class="text-cyan-300">
                      {{ dev.totalPoints }}% / {{ dev.activeDeliverables }} {{ dev.activeDeliverables === 1 ? 'activa' : 'activas' }} = {{ dev.percentage }}%
                    </strong>
                  </div>
                </div>
                <p v-else class="text-[11px] font-kpi text-slate-400">
                  Avance activo: 0% / 0 activas = 0%
                </p>

                <p class="mt-2 pt-1.5 border-t border-white/[0.06] text-[10px] text-slate-400 leading-snug">
                  Escala: 100% Aprob. · 90% QA · 70% PR · 50% Rev. · 25% Prog. · 0% Pend./Rech. · Pausado/Bloqueado = Freno operativo (fuera del denominador).
                </p>
                <p class="mt-1 text-[10px] text-amber-300/90 leading-snug">
                  ⓘ {{ PR_APPROVED_GOVERNANCE_NOTE }}
                </p>
              </div>
            </div>
          </div>

          <div class="h-2 w-full rounded-full bg-[#182235] overflow-hidden flex my-3">
            <div
              v-for="st in (dev?.activeStates || [])"
              :key="st?.key"
              class="h-full transition-all duration-300"
              :style="{ width: `${st?.pct || 0}%`, backgroundColor: st?.color }"
              :title="st?.governanceTip ? `${st.label}: ${st.count} (${st.pct}%) — ${st.governanceTip}` : `${st?.label}: ${st?.count} (${st?.pct}%)`"
            />
          </div>

          <!-- Filas de estado clicables (con horas netas por estado SOLO en App Web) -->
          <div class="space-y-1 pt-1 text-xs">
            <button
              v-for="st in (dev?.activeStates || [])"
              :key="`list-${st?.key}`"
              type="button"
              class="w-full flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 -mx-1 text-slate-200 hover:text-white hover:bg-[#182235] transition-colors cursor-pointer text-left"
              :title="st?.governanceTip ? `${st.governanceTip} (Clic para filtrar)` : `Filtrar ${st?.label} (${st?.count}) en el modal`"
              @click.stop="openDevModal(dev, { status: st?.label })"
            >
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: st?.color }" />
                <span class="truncate font-medium">
                  {{ st?.label }} {{ st?.hasCheck ? '✓' : '' }}
                </span>
                <span
                  v-if="st?.key === 'pr_aprobado'"
                  class="text-[10px] font-mono text-amber-300 shrink-0"
                  :title="PR_APPROVED_GOVERNANCE_NOTE"
                >
                  ⓘ
                </span>
                <span
                  v-else-if="st?.isOperationalBrake"
                  class="rounded border border-amber-400/30 bg-amber-500/10 px-1 py-0 text-[9.5px] font-kpi font-semibold text-amber-300 shrink-0"
                  title="Freno operativo: visible en carga pero excluido del denominador del % de avance activo"
                >
                  Freno
                </span>
              </div>
              <span class="inline-flex items-center gap-1 shrink-0 font-kpi tabular-nums">
                <span
                  v-if="isTimeLoggedMode && st?.stateHoursFormatted"
                  class="text-[11px] font-semibold text-cyan-300/90"
                >
                  {{ st.stateHoursFormatted }} ·
                </span>
                <span class="font-bold text-white">{{ st?.count || 0 }}</span>
              </span>
            </button>

            <button
              v-if="(dev?.bugCount || 0) > 0"
              type="button"
              class="w-full flex items-center justify-between rounded-lg px-2 py-1 -mx-1 text-rose-300 hover:text-rose-200 hover:bg-[#182235] transition-colors cursor-pointer text-left"
              title="Filtrar Bug / Error en el modal"
              @click.stop="openDevModal(dev, { type: 'Bug / Error' })"
            >
              <div class="flex items-center gap-2 truncate">
                <span class="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                <span class="truncate font-medium">Bug / Error</span>
              </div>
              <span class="font-bold font-kpi text-rose-300 shrink-0">
                {{ dev?.bugCount || 0 }}
              </span>
            </button>

            <div
              v-if="(dev?.epicCount || 0) > 0"
              class="pt-2 mt-1.5 border-t border-white/[0.06] flex items-center justify-between text-xs text-amber-300 font-medium"
            >
              <span class="flex items-center gap-1.5 truncate">Épicas con subtareas:</span>
              <span class="font-bold font-kpi shrink-0">{{ dev.epicCount }}</span>
            </div>
          </div>

          <div v-if="(dev?.incongruentCount || 0) > 0" class="mt-3 pt-2.5 border-t border-white/[0.06]">
            <button
              type="button"
              @click.stop="toggleDevIncongruences(dev.name)"
              class="w-full flex items-center justify-between px-3 py-2 rounded-xl border border-white/[0.06] bg-[#182235] hover:bg-[#1f2b42] text-amber-300 text-xs font-semibold transition-all cursor-pointer"
            >
              <div class="flex items-center gap-1.5 truncate">
                <AlertTriangle class="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span class="truncate">{{ dev.incongruentCount }} fuera de ciclo</span>
              </div>
              <ChevronDown
                class="h-4 w-4 shrink-0 transition-transform duration-200 text-amber-400"
                :class="{ 'rotate-180': openDevIncongruences[dev.name] }"
              />
            </button>

            <div v-show="openDevIncongruences[dev.name]" class="mt-2 space-y-1.5 max-h-48 overflow-y-auto pr-1">
              <div
                v-for="incTask in (dev?.incongruentTasks || [])"
                :key="incTask['Task ID'] || incTask.taskId || incTask.id"
                class="p-2.5 rounded-xl bg-[#182235]/90 border border-white/[0.05] text-xs hover:bg-[#1f2b42] transition-colors"
                @click.stop
              >
                <div class="flex items-center justify-between gap-1 flex-wrap">
                  <a
                    :href="buildDirectClickUpUrl(incTask['Task ID'] || incTask.taskId)"
                    target="_blank"
                    rel="noopener noreferrer"
                    draggable="false"
                    class="font-kpi text-xs text-cyan-300 hover:underline flex items-center gap-1"
                    @click.stop
                  >
                    #{{ incTask['Task ID'] || incTask.taskId || 'ID' }}
                    <ExternalLink class="h-3 w-3" />
                  </a>
                  <span class="px-2 py-0.5 rounded-md text-xs font-semibold border border-white/[0.06] bg-[#111827] text-amber-300">
                    {{ incTask.incongruenceLabel || 'Inconclusa' }}
                  </span>
                </div>
                <div class="font-medium text-slate-200 truncate mt-1" :title="incTask['Task Name'] || incTask.name">
                  {{ incTask['Task Name'] || incTask.name || 'Sin título' }}
                </div>
                <div class="text-xs text-slate-400 truncate mt-0.5 flex items-center gap-1" :title="incTask.clickupPath">
                  <Folder class="h-3 w-3 shrink-0 text-slate-500" />
                  <span class="truncate">{{ incTask.clickupPath || 'ClickUp' }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div
          v-if="hasSprintQaColumns"
          class="dev-qa-summary-row"
        >
          <div class="dev-qa-summary-row__badges">
            <span
              class="dev-qa-badge"
              :class="
                (dev?.reopenedCount || 0) >= 2
                  ? 'dev-qa-badge--danger'
                  : (dev?.reopenedCount || 0) === 1
                    ? 'dev-qa-badge--warn'
                    : 'dev-qa-badge--clean'
              "
            >
              Reabiertos QA: <strong>{{ dev?.reopenedCount || 0 }}</strong>
            </span>
            <span
              class="dev-qa-badge"
              :class="(dev?.rejectedCount || 0) >= 1 ? 'dev-qa-badge--danger' : 'dev-qa-badge--neutral'"
            >
              Rechazados: <strong>{{ dev?.rejectedCount || 0 }}</strong>
            </span>
          </div>
          <div class="dev-qa-cycle-pill">
            <span>Ciclo Dev: <strong class="dev-qa-cycle-pill__dev">{{ fmtDevQaCycle(dev?.avgDevCycleDays) }}</strong></span>
            <span class="dev-qa-cycle-pill__sep">·</span>
            <span class="dev-qa-cycle-pill__qa">QA: <strong>{{ fmtDevQaCycle(dev?.avgQaCycleDays) }}</strong></span>
          </div>
        </div>

        <div
          class="pt-2.5 border-t border-white/[0.06] flex items-center justify-between text-xs font-medium text-slate-400"
          :class="hasSprintQaColumns ? 'mt-2.5' : 'mt-auto'"
          :style="hasSprintQaColumns ? undefined : 'margin-top: auto;'"
        >
          <span>Auditar <strong class="font-kpi text-slate-200">{{ dev?.totalDeliverables || 0 }}</strong> tareas</span>
          <span class="text-cyan-300 group-hover:translate-x-0.5 transition-transform">↗</span>
        </div>
      </article>
    </TransitionGroup>

    <!-- ====================================================================== -->
    <!-- MODAL DE AUDITORÍA DETALLADA DEL DESARROLLADOR (`z-[9999]`, `max-w-7xl`)-->
    <!-- ====================================================================== -->
    <Teleport to="body">
      <div
        v-if="selectedDev"
        class="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-5 bg-black/85 backdrop-blur-md overflow-y-auto"
        @click.self="closeDevModal"
      >
        <div
          class="w-[96vw] max-w-7xl rounded-2xl border border-white/15 bg-[#111827] p-4 sm:p-6 shadow-[0_0_70px_rgba(0,0,0,0.95)] relative text-left my-4 max-h-[92vh] flex flex-col overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            class="absolute top-4 right-4 z-20 rounded-xl border border-white/15 bg-white/5 p-2 text-slate-300 hover:bg-white/15 hover:text-white transition cursor-pointer"
            title="Cerrar modal"
            @click="closeDevModal"
          >
            <X class="h-5 w-5" />
          </button>

          <div class="border-b border-white/10 pb-4 mb-4 pr-12 shrink-0">
            <div class="flex items-center gap-3.5 mb-3">
              <div
                class="flex h-12 w-12 items-center justify-center rounded-full text-base font-bold font-mono border relative overflow-hidden shrink-0"
                :class="selectedDev.isUnassigned ? 'text-amber-300 bg-[#182235] border-amber-400/50' : selectedDev.avatarColor"
              >
                <AlertTriangle v-if="selectedDev.isUnassigned" class="h-6 w-6 text-amber-300" />
                <img
                  v-else-if="selectedDev.avatar || selectedDev.avatarUrl"
                  :src="selectedDev.avatar || selectedDev.avatarUrl"
                  :alt="selectedDev.name"
                  class="absolute inset-0 h-full w-full object-cover"
                  @error="$event.target.style.display = 'none'"
                />
                <span v-else>{{ selectedDev.initials }}</span>
              </div>
              <div class="min-w-0">
                <h3 class="text-lg sm:text-xl font-bold text-white flex items-center gap-2.5 flex-wrap">
                  <span>{{ selectedDev.isUnassigned ? 'Sin asignar' : selectedDev.name }}</span>
                  <div class="relative inline-flex items-center group/modalpct cursor-help">
                    <span class="text-xs font-mono font-semibold px-2.5 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
                      {{ selectedDev.percentage }}% Avance Oficial
                    </span>

                    <div
                      class="pointer-events-none absolute top-full left-0 mt-2 hidden group-hover/modalpct:flex flex-col z-40 w-72 rounded-xl border border-white/[0.12] bg-[#111827] p-3 shadow-2xl text-left font-sans font-normal tracking-normal"
                    >
                      <div class="flex items-center justify-between border-b border-white/[0.08] pb-1.5 mb-2">
                        <span class="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
                          <span class="h-2 w-2 rounded-full bg-cyan-400" />
                          Escala Oficial Ponderada
                        </span>
                        <span class="text-xs font-kpi text-cyan-300 font-bold px-2 py-0.5 rounded bg-[#182235]">
                          {{ selectedDev?.percentage || 0 }}%
                        </span>
                      </div>

                      <div v-if="selectedDev?.activeStates && selectedDev.activeStates.length > 0" class="space-y-1 text-[11px] font-kpi">
                        <div
                          v-for="st in selectedDev.activeStates"
                          :key="`modal-tip-${st.key}`"
                          class="flex items-center justify-between gap-2 text-slate-200"
                        >
                          <span class="flex items-center gap-1.5 truncate">
                            <span class="h-1.5 w-1.5 rounded-full shrink-0" :style="{ backgroundColor: st.color }" />
                            <span class="truncate">
                              {{ st.count }} {{ st.label }}{{ st.isOperationalBrake ? '' : ` × ${st.progressPct}%` }}
                            </span>
                          </span>
                          <span
                            v-if="st.isOperationalBrake"
                            class="text-[10px] font-semibold text-amber-300 shrink-0"
                          >
                            Freno (fuera denom.)
                          </span>
                          <span v-else class="font-bold text-white shrink-0">= {{ st.points }}%</span>
                        </div>

                        <div class="pt-1.5 mt-1.5 border-t border-white/[0.08] flex items-center justify-between text-xs">
                          <strong class="text-slate-300">Avance activo:</strong>
                          <strong class="text-cyan-300">
                            {{ selectedDev.totalPoints }}% / {{ selectedDev.activeDeliverables }} {{ selectedDev.activeDeliverables === 1 ? 'activa' : 'activas' }} = {{ selectedDev.percentage }}%
                          </strong>
                        </div>
                      </div>
                      <p v-else class="text-[11px] font-kpi text-slate-400">
                        Avance activo: 0% / 0 activas = 0%
                      </p>

                      <p class="mt-2 pt-1.5 border-t border-white/[0.06] text-[10px] text-slate-400 leading-snug">
                        Escala: 100% Aprob. · 90% QA · 70% PR · 50% Rev. · 25% Prog. · 0% Pend./Rech. · Pausado/Bloqueado = Freno operativo (fuera del denominador).
                      </p>
                    </div>
                  </div>
                  <span
                    v-if="selectedDev.isApprover"
                    class="text-xs font-mono font-semibold px-2.5 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-300"
                  >
                    ★ Aprobador MR
                  </span>
                </h3>
                <p class="text-xs text-slate-400 mt-0.5 font-mono">
                  {{ sprintName || 'Sprint en Curso' }} · {{ squadLabel }}
                </p>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 pt-1 text-xs font-mono">
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-700 bg-slate-800/60 text-slate-300">
                <strong>{{ selectedDev.sinTerminarCount }}</strong> En curso / Pendientes
              </span>
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
                <strong>{{ selectedDev.terminadoCount }}</strong> Aprobadas ✓ (100%)
              </span>
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
                {{ selectedDev.huCount }} Historias · {{ selectedDev.epicMilestoneCount }} Épicas · {{ selectedDev.taskCount }} Tareas · {{ selectedDev.bugCount }} Bugs
              </span>
              <span
                v-if="selectedDev.avgDays !== null"
                class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300"
              >
                📅 Construcción media: {{ selectedDev.avgDays }}d
              </span>
              <!-- Horas Invertidas EXCLUSIVAMENTE para el Squad App Web -->
              <span
                v-if="isTimeLoggedMode"
                class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE] font-bold shadow-[0_0_12px_rgba(34,211,238,0.22)]"
              >
                <Clock class="h-3.5 w-3.5 shrink-0" />
                <span>Horas invertidas: {{ selectedDev.totalHoursFormatted || '0h 0m' }}</span>
              </span>
            </div>
          </div>

          <!-- Controles Globales Desbloqueados: Búsqueda + Select Estado (ALL) + Select Tipo Agile (ALL) -->
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-2.5 mb-3 shrink-0">
            <div class="relative flex-1 max-w-md">
              <Search class="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                v-model="modalSearch"
                type="text"
                placeholder="Buscar por ID (#), nombre, estado, tipo o épica padre..."
                class="w-full pl-9 pr-3 py-2 rounded-xl border border-white/10 bg-[#0B0F17] text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-[#22D3EE]"
              />
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <span
                v-if="activeDevPreFilter"
                class="inline-flex items-center gap-1.5 rounded-xl border border-[#22D3EE]/45 bg-[#22D3EE]/15 px-2.5 py-1.5 text-[11px] font-mono font-bold text-[#22D3EE]"
              >
                <span>Filtro: {{ activeDevPreFilter.label }}</span>
              </span>

              <select
                v-model="selectedStatus"
                class="rounded-xl border border-white/15 bg-[#0B0F17] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#22D3EE] cursor-pointer"
                @change="handleDevSelectChange"
              >
                <option value="ALL">Todos los estados ({{ selectedDev.deliverables.length }})</option>
                <option
                  v-for="st in modalStatusOptions"
                  :key="`opt-st-${st.label}`"
                  :value="st.label"
                >
                  {{ st.label }} ({{ st.count }})
                </option>
              </select>

              <select
                v-model="selectedType"
                class="rounded-xl border border-white/15 bg-[#0B0F17] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#22D3EE] cursor-pointer"
                @change="handleDevSelectChange"
              >
                <option value="ALL">Todos los tipos</option>
                <option
                  v-for="tOpt in AGILE_TASK_TYPE_OPTIONS"
                  :key="`opt-tp-${tOpt}`"
                  :value="tOpt"
                >
                  {{ tOpt }}
                </option>
              </select>

              <button
                v-if="hasActiveModalFilter"
                type="button"
                class="inline-flex items-center gap-1.5 rounded-xl border border-[#22D3EE]/50 bg-[#22D3EE]/15 px-3 py-2 text-xs font-mono font-bold text-[#22D3EE] hover:bg-[#22D3EE]/25 transition cursor-pointer"
                @click="resetDevModalFilters"
              >
                <RotateCcw class="h-3.5 w-3.5" />
                <span>Ver todas ({{ selectedDev.deliverables.length }})</span>
              </button>
            </div>
          </div>

          <div class="flex-1 overflow-y-auto space-y-5 pr-1 custom-scrollbar">
            <div>
              <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h4 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                  <span>📋 Tareas, Subtareas y Épicas Asignadas</span>
                  <span class="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] text-[#22D3EE]">
                    Mostrando {{ modalFilteredDeliverables.length }} de {{ selectedDev.deliverables.length }} tareas
                  </span>
                </h4>
              </div>

              <div
                v-if="modalFilteredDeliverables.length === 0"
                class="rounded-xl border border-white/10 bg-[#0B0F17]/80 p-6 text-center text-xs font-mono text-slate-400 space-y-2"
              >
                <p>No se encontraron ítems asignados con los filtros actuales.</p>
                <button
                  v-if="hasActiveModalFilter"
                  type="button"
                  class="inline-flex items-center gap-1.5 rounded-lg border border-[#22D3EE]/40 bg-[#22D3EE]/15 px-3 py-1.5 text-xs font-bold text-[#22D3EE] hover:bg-[#22D3EE]/25 transition cursor-pointer"
                  @click="resetDevModalFilters"
                >
                  Ver todas ({{ selectedDev.deliverables.length }})
                </button>
              </div>

              <div v-else class="overflow-x-auto lg:overflow-visible rounded-xl border border-white/10 bg-[#0B0F17]">
                <table class="min-w-[860px] lg:min-w-0 w-full table-fixed text-left text-xs border-collapse">
                  <thead class="bg-[#161c2c] text-[10px] font-mono uppercase text-slate-400 border-b border-white/10">
                    <tr>
                      <th class="w-[10%] px-2.5 py-2.5">ID</th>
                      <th class="w-[14%] px-2 py-2.5">Tipo Agile</th>
                      <th class="w-[25%] px-2.5 py-2.5">Tarea / Relación Padre</th>
                      <th class="w-[15%] px-2 py-2.5">Estado · Avance</th>
                      <th class="w-[13%] px-2 py-2.5">Complej. / MR</th>
                      <th class="w-[12%] px-2 py-2.5">
                        {{ isTimeLoggedMode ? 'Días / Horas' : 'Fechas / Días' }}
                      </th>
                      <th class="w-[11%] min-w-[96px] px-2.5 py-2.5 text-right">CLICKUP</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-white/5 font-mono">
                    <tr
                      v-for="item in modalFilteredDeliverables"
                      :key="item.id"
                      class="hover:bg-white/[0.03] transition-colors"
                    >
                      <!-- 1. ID -->
                      <td class="px-2.5 py-2.5 truncate">
                        <a
                          :href="item.clickupUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="font-bold text-[#00E5FF] hover:text-cyan-200 hover:underline inline-flex items-center gap-1 truncate max-w-full"
                          :title="`#${item.taskId}`"
                        >
                          <span class="truncate">#{{ item.taskId }}</span>
                        </a>
                      </td>

                      <!-- 2. Tipo Agile Estándar -->
                      <td class="px-2 py-2.5">
                        <div class="flex flex-col gap-1 items-start">
                          <span
                            class="px-1.5 py-0.5 rounded text-[10px] font-bold border truncate max-w-full"
                            :class="{
                              'border-cyan-500/40 bg-cyan-500/10 text-cyan-300': item.type === 'Historia de Usuario',
                              'border-amber-500/40 bg-amber-500/10 text-amber-300': item.type === 'Épica / Hito',
                              'border-emerald-500/40 bg-emerald-500/10 text-emerald-300': item.type === 'Tarea Técnica',
                              'border-rose-500/40 bg-rose-500/10 text-rose-300': item.type === 'Bug / Error'
                            }"
                            :title="item.type"
                          >
                            {{ item.type }}
                          </span>
                          <span
                            v-if="item.versionLabel"
                            class="px-1.5 py-0.5 rounded text-[9px] font-semibold border border-amber-500/40 bg-amber-500/10 text-amber-300 truncate max-w-full"
                          >
                            🏷️ {{ item.versionLabel }}
                          </span>
                        </div>
                      </td>

                      <!-- 3. Tarea / Badge Parent Name debajo -->
                      <td class="px-2.5 py-2.5 min-w-0">
                        <div class="font-sans font-semibold text-white truncate" :title="item.name">
                          {{ item.name }}
                        </div>
                        <div v-if="item.parentEpicName" class="mt-1 flex items-center gap-1 min-w-0">
                          <a
                            v-if="item.parentUrl"
                            :href="item.parentUrl"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300 hover:bg-amber-500/20 truncate max-w-full"
                            :title="`Padre: ${item.parentEpicName}`"
                          >
                            <Folder class="h-2.5 w-2.5 shrink-0" />
                            <span class="truncate">{{ item.parentEpicName }}</span>
                          </a>
                          <span
                            v-else
                            class="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300 truncate max-w-full"
                            :title="`Padre: ${item.parentEpicName}`"
                          >
                            <Folder class="h-2.5 w-2.5 shrink-0" />
                            <span class="truncate">{{ item.parentEpicName }}</span>
                          </span>
                        </div>
                        <div
                          v-else-if="item.isContainerWithSubtasks"
                          class="mt-1 inline-flex items-center gap-1 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-300"
                        >
                          <Folder class="h-2.5 w-2.5 shrink-0" />
                          <span>Contiene {{ item.childCountInCsv }} subtarea(s)</span>
                        </div>
                      </td>

                      <!-- 4. Estado ClickUp + % Escala Oficial -->
                      <td class="px-2 py-2.5">
                        <div class="flex flex-col items-start gap-1">
                          <span
                            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border truncate max-w-full"
                            :class="item.flowState.badgeClass"
                          >
                            <FlaskConical v-if="item.flowState.iconType === 'flask'" class="h-2.5 w-2.5 shrink-0 text-current" />
                            <span v-else-if="item.flowState.iconBox" class="text-[9.5px] leading-none shrink-0">{{ item.flowState.iconBox }}</span>
                            <span class="truncate">{{ item.flowState.upperLabel }}</span>
                          </span>
                          <span class="text-[10px] font-bold text-slate-400">
                            Avance: <strong class="text-white">{{ item.progressPct }}%</strong>
                          </span>
                        </div>
                      </td>

                      <!-- 5. Complejidad / Aprobador MR -->
                      <td class="px-2 py-2.5 text-[11px] min-w-0">
                        <div class="flex items-center gap-1">
                          <span class="text-slate-500">C:</span>
                          <span
                            v-if="item.complexity"
                            class="inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold"
                            :class="COMPLEXITY_PILL_CLASS[item.complexity]"
                          >
                            {{ item.complexity }}
                          </span>
                          <span
                            v-else
                            :class="NC_BADGE_CLASS"
                            title="NAD · No asignado por el Dev"
                            data-nad-tip="NAD: No asignado por el Dev"
                          >NAD</span>
                        </div>
                        <div class="mt-1 text-[10px] text-slate-400" :title="item.approver || undefined">
                          <span v-if="item.approver" class="truncate block">{{ item.approver }}</span>
                          <span
                            v-else-if="item.isPostDevStage"
                            :class="NC_BADGE_CLASS"
                            title="NAD · No asignado por el Dev"
                            data-nad-tip="NAD: No asignado por el Dev"
                          >NAD</span>
                          <span v-else class="text-slate-500">{{ item.pendingStageLabel }}</span>
                        </div>
                      </td>

                      <!-- 6. Fechas / Días + Horas Activas (Solo App Web) -->
                      <td class="px-2 py-2.5 text-[10.5px] text-slate-300 min-w-0">
                        <div class="flex items-center gap-1 whitespace-nowrap">
                          <span v-if="item.startDateFormatted">{{ item.startDateFormatted }}</span>
                          <span
                            v-else-if="item.isStartedStage"
                            :class="NC_BADGE_CLASS"
                            title="NAD · No asignado por el Dev"
                            data-nad-tip="NAD: No asignado por el Dev"
                          >NAD</span>
                          <span v-else class="text-slate-500">—</span>
                          <span class="text-slate-500">→</span>
                          <span v-if="item.endDateFormatted">{{ item.endDateFormatted }}</span>
                          <span
                            v-else-if="item.isPostDevStage"
                            :class="NC_BADGE_CLASS"
                            title="NAD · No asignado por el Dev"
                            data-nad-tip="NAD: No asignado por el Dev"
                          >NAD</span>
                          <span v-else class="text-slate-500">{{ item.pendingStageLabel }}</span>
                        </div>
                        <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span class="text-slate-400">
                            <template v-if="item.cycleDays !== null">{{ item.cycleDays }}d</template>
                            <span
                              v-else-if="item.isPostDevStage"
                              :class="NC_BADGE_CLASS"
                              title="NAD · No asignado por el Dev"
                              data-nad-tip="NAD: No asignado por el Dev"
                            >NAD</span>
                            <span v-else class="text-slate-500">{{ item.pendingStageLabel }}</span>
                          </span>
                          <span
                            v-if="isTimeLoggedMode && item.taskMinutes > 0"
                            class="text-[#00E5FF] font-extrabold drop-shadow-[0_0_6px_rgba(0,229,255,0.45)]"
                          >
                            · ⏱ {{ item.taskHoursFormatted }}
                          </span>
                          <span
                            v-else-if="isTimeLoggedMode && item.hoursBrokenDownInChildren"
                            class="text-[9.5px] text-cyan-300/80"
                            title="Las horas están desglosadas en sus subtareas hijas para evitar doble conteo"
                          >
                            · En subtareas
                          </span>
                          <span
                            v-else-if="isTimeLoggedMode"
                            class="text-slate-500"
                          >
                            · 0h 0m
                          </span>
                        </div>
                      </td>

                      <!-- 7. Columna CLICKUP 100% visible sin recorte derecho -->
                      <td class="px-2.5 py-2.5 text-right whitespace-nowrap">
                        <a
                          :href="item.clickupUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center justify-center gap-1 rounded-lg border border-[#00E5FF]/40 bg-[#00E5FF]/10 px-2 py-1 text-[10.5px] font-bold text-[#00E5FF] hover:bg-[#00E5FF]/20 hover:text-white transition"
                        >
                          Abrir ↗
                        </a>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- Tabla Secundaria: SOLO visible cuando existen Épicas con subtareas hijas reales en el CSV -->
            <div v-if="selectedDev.epics && selectedDev.epics.length > 0" class="pt-1">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between mb-2 gap-1 border-t border-white/10 pt-4">
                <h4 class="text-xs font-mono font-bold uppercase tracking-wider text-amber-400 flex items-center gap-2">
                  <span>📁 Épicas Contenedoras con Subtareas en el CSV ({{ selectedDev.epics.length }})</span>
                </h4>
                <p class="text-[11px] font-mono text-slate-400">
                  Relación estructural padre → subtareas hijas
                </p>
              </div>

              <div class="overflow-x-auto lg:overflow-visible rounded-xl border border-amber-500/30 bg-[#0B0F17]">
                <table class="min-w-[860px] lg:min-w-0 w-full table-fixed text-left text-xs border-collapse">
                  <thead class="bg-black/40 text-[10px] font-mono uppercase text-amber-300/80 border-b border-amber-500/20">
                    <tr>
                      <th class="w-[14%] px-3 py-2.5">ID ClickUp</th>
                      <th class="w-[40%] px-3 py-2.5">Nombre de la Épica / Hito</th>
                      <th class="w-[18%] px-3 py-2.5">Estado · Avance</th>
                      <th class="w-[16%] px-3 py-2.5">Subtareas Hijas</th>
                      <th class="w-[12%] min-w-[96px] px-3 py-2.5 text-right">CLICKUP</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-white/5 font-mono">
                    <tr
                      v-for="epic in selectedDev.epics"
                      :key="epic.id"
                      class="hover:bg-white/[0.02] transition-colors"
                    >
                      <td class="px-3 py-2.5 truncate">
                        <a
                          :href="epic.clickupUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="font-bold text-amber-400 hover:text-amber-300 hover:underline inline-flex items-center gap-1"
                        >
                          #{{ epic.taskId }}
                          <ExternalLink class="h-3 w-3 shrink-0" />
                        </a>
                      </td>
                      <td class="px-3 py-2.5 font-sans font-semibold text-white truncate" :title="epic.name">
                        {{ epic.name }}
                      </td>
                      <td class="px-3 py-2.5">
                        <span
                          class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border"
                          :class="epic.badgeClass"
                        >
                          {{ epic.statusLabel }} ({{ epic.progressPct }}%)
                        </span>
                      </td>
                      <td class="px-3 py-2.5 text-slate-300">
                        {{ epic.subtaskCount }} subtarea(s)
                      </td>
                      <td class="px-3 py-2.5 text-right whitespace-nowrap">
                        <a
                          :href="epic.clickupUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10.5px] font-bold text-amber-300 hover:bg-amber-500/20 transition"
                        >
                          Abrir ↗
                        </a>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div class="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs font-mono shrink-0">
            <span class="text-slate-500 flex items-center gap-1.5">
              <span>🔗</span> Enlace directo homologado: https://app.clickup.com/t/{Task ID}
            </span>
            <button
              type="button"
              class="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-mono font-bold text-white hover:bg-white/15 transition cursor-pointer"
              @click="closeDevModal"
            >
              Cerrar Detalle
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- MODAL DE CONFIRMACIÓN: DESVINCULAR DESARROLLADOR (`z-[9999]`) -->
    <Teleport to="body">
      <div
        v-if="isUnlinkModalOpen"
        class="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
        @click.self="cancelUnlinkDev"
      >
        <div class="relative w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#12151c] p-6 shadow-2xl backdrop-blur-xl text-left">
          <div class="flex items-start gap-3.5">
            <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 shadow-[0_0_15px_rgba(239,68,68,0.2)]">
              <Trash2 class="h-5 w-5" />
            </div>
            <div>
              <h3 class="text-base font-bold text-white tracking-tight">
                ¿Desvincular del Sprint?
              </h3>
              <p class="mt-1 text-xs text-slate-300 leading-relaxed">
                ¿Estás seguro de que deseas desvincular a
                <span class="font-bold text-white">«{{ devToUnlink?.name }}»</span> de este
                <span class="font-mono text-cyan-300">{{ sprintName || 'Sprint' }}</span>?
              </p>
              <div class="mt-3 rounded-xl border border-rose-500/20 bg-rose-500/5 p-3 text-[11px] font-mono text-rose-300 space-y-1">
                <div class="flex justify-between">
                  <span>Ítems a descontar:</span>
                  <span class="font-bold">{{ devToUnlink?.totalDeliverables || 0 }} tareas</span>
                </div>
                <div class="flex justify-between text-slate-400">
                  <span>Hist: {{ devToUnlink?.huCount || 0 }} · Ép: {{ devToUnlink?.epicMilestoneCount || 0 }} · Tareas: {{ devToUnlink?.taskCount || 0 }} · Bugs: {{ devToUnlink?.bugCount || 0 }}</span>
                </div>
              </div>
            </div>
          </div>

          <div class="mt-6 flex items-center justify-end gap-2.5 pt-3 border-t border-white/10">
            <button
              type="button"
              class="rounded-xl border border-white/10 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/5 transition cursor-pointer"
              @click="cancelUnlinkDev"
            >
              Cancelar
            </button>
            <button
              type="button"
              :disabled="isUnlinking"
              class="rounded-xl bg-rose-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-600 shadow-[0_0_15px_rgba(239,68,68,0.3)] disabled:opacity-50 cursor-pointer"
              @click="confirmUnlinkDev"
            >
              {{ isUnlinking ? 'Desvinculando...' : 'Sí, Desvincular' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- MODAL DE GESTIÓN: INTEGRANTES DESVINCULADOS (`z-[9999]`) -->
    <Teleport to="body">
      <div
        v-if="isManageExcludedModalOpen"
        class="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
        @click.self="isManageExcludedModalOpen = false"
      >
        <div class="relative w-full max-w-lg rounded-2xl border border-white/15 bg-[#12151c] p-6 shadow-2xl backdrop-blur-xl text-left">
          <div class="flex items-center justify-between border-b border-white/10 pb-4 mb-4">
            <div class="flex items-center gap-2.5">
              <span class="flex h-8 w-8 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
                <Users class="h-4 w-4" />
              </span>
              <div>
                <h3 class="text-base font-bold text-white tracking-tight">
                  Integrantes Desvinculados de este Sprint
                </h3>
                <p class="text-[11px] font-mono text-slate-400">
                  {{ sprintName || 'Sprint' }} · Puedes reincorporar a cualquiera en 1 clic
                </p>
              </div>
            </div>
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
              @click="isManageExcludedModalOpen = false"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <div v-if="excludedDevelopersList.length === 0" class="py-6 text-center text-xs font-mono text-slate-400">
            No hay integrantes desvinculados en este sprint.
          </div>

          <div v-else class="space-y-2 max-h-72 overflow-y-auto custom-scrollbar pr-1">
            <div
              v-for="name in excludedDevelopersList"
              :key="'exc-' + name"
              class="flex items-center justify-between p-3 rounded-xl border border-white/5 bg-white/[0.02] hover:bg-white/[0.04] transition"
            >
              <div class="flex items-center gap-2.5">
                <div class="h-7 w-7 rounded-full flex items-center justify-center text-xs font-bold font-mono border border-slate-700 bg-slate-800 text-slate-300">
                  <Users v-if="name.toLowerCase() === 'sin asignar'" class="h-3.5 w-3.5 text-slate-300" />
                  <span v-else>{{ getInitials(name) }}</span>
                </div>
                <span class="text-xs font-bold text-white">
                  {{ name.toLowerCase() === 'sin asignar' ? 'Sin asignar' : capitalizePersonName(name) || name }}
                </span>
              </div>

              <button
                type="button"
                class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 text-xs font-bold font-mono transition cursor-pointer"
                @click="handleRestoreExcludedDev(name)"
              >
                <span>Reincorporar</span>
              </button>
            </div>
          </div>

          <div class="mt-5 pt-3 border-t border-white/10 flex justify-end">
            <button
              type="button"
              class="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-mono text-slate-300 hover:bg-white/10 transition cursor-pointer"
              @click="isManageExcludedModalOpen = false"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
select option {
  background-color: #111827 !important;
  color: #ffffff !important;
}

.dev-card-drag-grip {
  width: 10px;
  padding: 2px 0;
  margin-right: 5px;
  margin-left: -4px;
  border: none;
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #94a3b8;
  opacity: 0.35;
  cursor: grab;
  touch-action: none;
  user-select: none;
  transition: opacity 150ms ease, color 150ms ease;
}

.dev-card-drag-grip:hover {
  opacity: 1;
  color: #67e8f9;
}

.dev-card-drag-grip:active {
  cursor: grabbing;
}

.dev-card-counts-line {
  font-size: 11.5px;
  line-height: 1.35;
  color: #94a3b8;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.workload-diagnosis-box {
  background: rgba(15, 23, 42, 0.55);
  border: 1px solid rgba(148, 163, 184, 0.12);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
}

.dev-qa-summary-row {
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  display: flex;
  flex-direction: column;
  gap: 5px;
  pointer-events: none;
}

.dev-qa-summary-row__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.dev-qa-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 10.5px;
  line-height: 1.25;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dev-qa-badge--clean {
  background: rgba(16, 185, 129, 0.1);
  border: 1px solid rgba(52, 211, 153, 0.25);
  color: #6ee7b7;
}

.dev-qa-badge--neutral {
  background: rgba(30, 41, 59, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}

.dev-qa-badge--warn {
  background: rgba(245, 158, 11, 0.12);
  border: 1px solid rgba(251, 191, 36, 0.34);
  color: #fcd34d;
}

.dev-qa-badge--danger {
  background: rgba(244, 63, 94, 0.13);
  border: 1px solid rgba(251, 113, 133, 0.36);
  color: #fda4af;
}

.dev-qa-cycle-pill {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  width: 100%;
  padding: 3px 7px;
  border-radius: 6px;
  background: rgba(21, 32, 54, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.12);
  font-size: 10.5px;
  line-height: 1.25;
  color: #cbd5e1;
  font-variant-numeric: tabular-nums;
}

.dev-qa-cycle-pill__dev {
  color: #f8fafc;
  font-weight: 700;
}

.dev-qa-cycle-pill__sep {
  color: #64748b;
}

.dev-qa-cycle-pill__qa {
  color: #94a3b8;
}

.dev-qa-cycle-pill__qa strong {
  color: #cbd5e1;
  font-weight: 600;
}

.epic-dnd-move {
  transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.epic-dnd-placeholder {
  border: 1.5px dashed rgba(34, 211, 238, 0.45) !important;
  background: rgba(15, 23, 42, 0.35) !important;
  border-radius: inherit;
  box-shadow: inset 0 0 24px rgba(34, 211, 238, 0.06) !important;
}

.epic-dnd-placeholder > * {
  opacity: 0.08 !important;
  filter: blur(1px);
  pointer-events: none !important;
  transition: opacity 140ms ease;
}

.custom-scrollbar::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: rgba(0, 0, 0, 0.2);
  border-radius: 9999px;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.15);
  border-radius: 9999px;
}
.custom-scrollbar::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.3);
}
</style>
