<script setup>
/**
 * ============================================================================
 * Subcomponente: SprintDeveloperCardsSection.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Rediseño 100% fiel a la vista oficial de "Carga de trabajo" de ClickUp.
 *   - Alimentado EXCLUSIVAMENTE con datos dinámicos del CSV cargado (cero data cableada).
 *   - Tarjeta 1 (Arriba Izquierda): Carga de trabajo horizontal (desarrolladores
 *     a la izquierda con iniciales/nombre y barra horizontal hacia la derecha).
 *   - Donut Ring con tooltip interactivo detallando avance y fórmula al pasar el mouse.
 *   - Ícono de Frasco de Laboratorio (`FlaskConical`) en lugar de corazones para
 *     'LISTO PARA QA' y 'EN QA'.
 *   - Soporte completo Drag & Drop para reordenar las tarjetas interactivamente con persistencia.
 *   - Regla de negocio estricta: Solo HUs, Bugs y Tareas unitarias suman al KPI
 *     del Desarrollador (Sin terminar vs. Terminado).
 *   - Épicas contenedoras asignadas se muestran como etiqueta informativa separada
 *     (NO suman al KPI ni alteran el porcentaje de entrega).
 *   - Mapeo real de Épica Contenedora a través de 'Subtask ID\'s' del CSV (sin
 *     falso mapeo de 'List').
 *   - CERO tonos morados/púrpuras en toda la interfaz (Cian, Lima, Esmeralda,
 *     Ámbar, Rosa, Sky, Acero).
 * ============================================================================
 */

import { ref, computed, watch, onMounted } from 'vue'
import {
  Users,
  Search,
  ExternalLink,
  X,
  Layers,
  Clock,
  Calendar,
  AlertCircle,
  Folder,
  Plus,
  ChevronDown,
  GripVertical,
  FlaskConical,
  AlertTriangle,
  Check,
  Trash2
} from 'lucide-vue-next'
import {
  classifyClickUpTaskType,
  isEpicMilestoneTask,
  isContainerEpicTask
} from '../../../domain/schema/clickupStatusVocabulary.js'
import { enrichRowsWithHierarchy } from '../../../domain/schema/taskHierarchy.js'
import {
  compareDevelopersByWorkload,
  computeMaxDeveloperTasks,
  isUnassignedAlert,
  resolveBarHeightPct
} from '../../../domain/schema/developerOrdering.js'
import {
  distributeRowsToDevelopers,
  resolveEffectiveDeliverables
} from '../../../application/metrics/developerWorkload.js'
import {
  extractAppVersions,
  buildClickUpTaskUrl
} from '../../../infrastructure/csv/CsvIngestionAdapter.js'
import { useUsersStore } from '../../stores/usersStore.js'
import {
  normalizePersonName,
  isUserAssignedToSprint,
  isUserInSquad,
  splitAssignees
} from '../../../domain/entities/User.js'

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
    default: false
  },
  squadLabel: {
    type: String,
    default: 'Squad'
  },
  sprintName: {
    type: String,
    default: ''
  },
  sprintId: {
    type: String,
    default: ''
  }
})

// ============================================================================
// STORES Y ESTADOS REACTIVOS DEL MODAL, FILTROS Y DRAG & DROP
// ============================================================================
const usersStore = useUsersStore()

const selectedDev = ref(null)
const modalSearch = ref('')
const modalStateFilter = ref('all')
const modalTypeFilter = ref('all')

// Estados para desvinculación rápida del sprint
const isUnlinkModalOpen = ref(false)
const devToUnlink = ref(null)
const isUnlinking = ref(false)

// Estado para gestión de desvinculados
const isManageExcludedModalOpen = ref(false)

// Estado para colapsar/desplegar tareas incongruentes dentro de cada tarjeta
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

// Aislamiento total: reiniciar filtros internos del modal y vistas previas al cambiar de sprint o filas
watch(
  () => [props.sprintId, props.rows],
  () => {
    selectedDev.value = null
    modalSearch.value = ''
    modalStateFilter.value = 'all'
    modalTypeFilter.value = 'all'
    openDevIncongruences.value = {}
  }
)

async function confirmUnlinkDev() {
  if (!devToUnlink.value) return
  isUnlinking.value = true
  try {
    await usersStore.excludeDeveloperFromSprint(devToUnlink.value.name, effectiveSprintKey.value, props.sprintId)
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

const excludedCount = computed(() => excludedDevelopersList.value.length)

// Drag & Drop reactivo
const customDevOrder = ref([])
const draggedDevId = ref(null)
const dragOverDevId = ref(null)

// Orden manual (Drag & Drop): SOLO en memoria de la sesión actual. La regla maestra es el orden
// descendente por carga de trabajo ("Sin asignar" al final). Nada se persiste entre recargas ni
// se arrastra entre sprints: al recargar o cambiar de sprint se vuelve al orden por carga.
const LEGACY_ORDER_KEY_PREFIX = 'epic_workload_cards_order_v'

// Limpia las claves viejas de orden guardadas (v1 global, v2 por sprint) que ignoraban la regla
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

function resetToWorkloadOrder() {
  customDevOrder.value = []
}

onMounted(() => {
  purgeLegacyOrderKeys()
  resetToWorkloadOrder()
})

watch(
  () => [props.sprintId, effectiveSprintKey.value],
  () => {
    resetToWorkloadOrder()
  }
)

// Paleta determinista para avatares (100% libre de morados)
const AVATAR_PALETTE = [
  'bg-emerald-500/20 text-emerald-400 border-emerald-500/40',
  'bg-cyan-500/20 text-cyan-400 border-cyan-500/40',
  'bg-amber-500/20 text-amber-400 border-amber-500/40',
  'bg-rose-500/20 text-rose-400 border-rose-500/40',
  'bg-sky-500/20 text-sky-400 border-sky-500/40',
  'bg-teal-500/20 text-teal-400 border-teal-500/40',
  'bg-lime-500/20 text-lime-400 border-lime-500/40'
]

function getAvatarColorClass(name) {
  if (!name || name === 'Sin asignar') {
    return 'bg-slate-700/60 text-slate-300 border-slate-600/50'
  }
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i)
    hash |= 0
  }
  const idx = Math.abs(hash) % AVATAR_PALETTE.length
  return AVATAR_PALETTE[idx]
}

function getInitials(name) {
  if (!name || name === 'Sin asignar') return '?'
  const parts = name.split(/\s+/).filter(Boolean)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

// ============================================================================
// CLASIFICACIÓN DE ESTADOS (SIN TERMINAR vs. TERMINADO ✓)
// Ícono de Frasco de Laboratorio para 'Listo para QA' y 'En QA'
// ============================================================================
function resolveTaskFlowState(rawStatus) {
  const s = String(rawStatus || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ')

  // 1. Estados Terminados (Pipeline de salida — llevan ✓)
  // ¡CRÍTICO: 'PR APROBADO' DEBE EVALUARSE PRIMERO para que 'aprobado' no lo absorba por colisión!
  if (/^(pr|mr)\s*aprobado/.test(s)) {
    return {
      key: 'pr_aprobado',
      label: 'PR APROBADO',
      isTerminado: true,
      hasCheck: true,
      color: '#0EA5E9',
      textClass: 'text-sky-400',
      badgeClass: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
      iconBox: '🟦', // Cuadro azul homologado (NUNCA corazón)
      iconType: 'box'
    }
  }
  if (s.includes('listo para qa') || s.includes('ready for qa') || s.includes('cola qa')) {
    return {
      key: 'listo_para_qa',
      label: 'LISTO PARA QA',
      isTerminado: true,
      hasCheck: true,
      color: '#14B8A6',
      textClass: 'text-teal-400',
      badgeClass: 'border-teal-500/40 bg-teal-500/10 text-teal-300',
      iconBox: null,
      iconType: 'flask' // Frasco de laboratorio
    }
  }
  if (s.includes('en qa') || s === 'qa') {
    return {
      key: 'en_qa',
      label: 'EN QA',
      isTerminado: true,
      hasCheck: true,
      color: '#38BDF8',
      textClass: 'text-sky-400',
      badgeClass: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
      iconBox: null,
      iconType: 'flask' // Frasco de laboratorio
    }
  }
  if (s.includes('revision') || s.includes('revisión') || s.includes('review')) {
    return {
      key: 'en_revision',
      label: 'EN REVISIÓN',
      isTerminado: true,
      hasCheck: true,
      color: '#F97316',
      textClass: 'text-orange-400',
      badgeClass: 'border-orange-500/40 bg-orange-500/10 text-orange-300',
      iconBox: '🟧',
      iconType: 'box'
    }
  }
  if (s.includes('aprobado') || s.includes('completado') || s.includes('done') || s.includes('closed') || s.includes('resolved')) {
    return {
      key: 'aprobado',
      label: 'APROBADO',
      isTerminado: true,
      hasCheck: true,
      color: '#22C55E',
      textClass: 'text-emerald-400',
      badgeClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
      iconBox: '🟩',
      iconType: 'box'
    }
  }

  // 2. Estados Sin Terminar (No Iniciado + Activo)
  if (s.includes('por hacer') || s.includes('to do') || s.includes('backlog') || s.includes('open')) {
    return {
      key: 'por_hacer',
      label: 'POR HACER',
      isTerminado: false,
      hasCheck: false,
      color: '#94A3B8',
      textClass: 'text-slate-300',
      badgeClass: 'border-slate-600/40 bg-slate-800/40 text-slate-300',
      iconBox: '⬜',
      iconType: 'box'
    }
  }
  if (s.includes('progreso') || s.includes('en curso') || s.includes('in progress')) {
    return {
      key: 'en_progreso',
      label: 'EN PROGRESO',
      isTerminado: false,
      hasCheck: false,
      color: '#EAB308',
      textClass: 'text-amber-400',
      badgeClass: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
      iconBox: '🟨',
      iconType: 'box'
    }
  }
  if (s.includes('pausado') || s.includes('paused') || s.includes('on hold')) {
    return {
      key: 'pausado',
      label: 'PAUSADO',
      isTerminado: false,
      hasCheck: false,
      color: '#0EA5E9', // Azul acero / Sky — estrictamente NO morado
      textClass: 'text-sky-400',
      badgeClass: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
      iconBox: '🟦',
      iconType: 'box'
    }
  }
  if (s.includes('rechazado') || s.includes('bloqueado') || s.includes('rejected') || s.includes('blocked')) {
    return {
      key: 'rechazado',
      label: 'RECHAZADO / BLOQUEADO',
      isTerminado: false,
      hasCheck: false,
      color: '#EF4444',
      textClass: 'text-rose-400',
      badgeClass: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
      iconBox: '🟥',
      iconType: 'box'
    }
  }

  return {
    key: 'otro',
    label: String(rawStatus || 'SIN ESTADO').toUpperCase(),
    isTerminado: false,
    hasCheck: false,
    color: '#64748B',
    textClass: 'text-slate-400',
    badgeClass: 'border-slate-700 bg-slate-800/60 text-slate-300',
    iconBox: '⬜',
    iconType: 'box'
  }
}

// ============================================================================
// PARSEO Y FORMATEO DE FECHAS
// ============================================================================
function parseDate(val) {
  if (!val) return null
  if (val instanceof Date && !isNaN(val.getTime())) return val
  const num = Number(val)
  if (Number.isFinite(num) && num > 1000000000) {
    const d = new Date(num > 100000000000 ? num : num * 1000)
    if (!isNaN(d.getTime())) return d
  }
  const str = String(val).trim()
  if (!str || str === '-' || str === '—') return null
  const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/)
  if (dmy) {
    return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))
  }
  const ymd = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/)
  if (ymd) {
    return new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]))
  }
  const parsed = new Date(str)
  return isNaN(parsed.getTime()) ? null : parsed
}

function formatDate(d) {
  if (!d) return '—'
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

function calculateDaysBetween(start, end) {
  if (!start || !end) return null
  const diffMs = end.getTime() - start.getTime()
  if (diffMs < 0) return 0
  return Math.round(diffMs / (1000 * 60 * 60 * 24))
}

// ============================================================================
// CONSTRUCCIÓN REACTIVA DEL EQUIPO (100% DINÁMICO DESDE FILAS ACTIVAS Y USUARIOS ASIGNADOS)
// ============================================================================
const processedData = computed(() => {
  const sourceRows = enrichRowsWithHierarchy(Array.isArray(props.rows) ? props.rows : [], { targetSprintName: props.sprintName })

  // 1. Mapeo estricto de Épicas mediante 'Subtask ID\'s' y recopilación de aprobadores MR
  const subtaskToEpicMap = new Map()
  const epicRows = []
  const approverNamesSet = new Set()

  for (const row of sourceRows) {
    if (!row || typeof row !== 'object') continue
    // Recopilar Aprobadores MR reales de la columna #38
    const rawApprovers = row['Aprobador MR (users)'] || row.approver || ''
    if (rawApprovers) {
      for (const ap of splitAssignees(rawApprovers)) {
        if (ap && ap !== 'Sin asignar') {
          approverNamesSet.add(ap)
        }
      }
    }

    if (isEpicMilestoneTask(row)) {
      epicRows.push(row)
      const rawEpicId = String(row['Task ID'] || row.taskId || row.id || '').replace(/^#+/, '').trim()
      const epicName = String(row['Task Name'] || row.title || row.task_name || row.name || '').trim()
      const rawSubs = String(row["Subtask ID's"] || row['subtask_ids'] || row['Subtasks'] || '').trim()
      if (rawSubs && rawSubs !== '[]') {
        const ids = rawSubs
          .replace(/[\[\]]/g, '')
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

  // 2. Roster oficial de Usuarios y agrupación por desarrollador
  const targetSprintName = effectiveSprintKey.value
  const registeredUsers = Array.isArray(usersStore.users) ? usersStore.users : []
  const deletedNames = Array.isArray(usersStore.deletedUserNames) ? usersStore.deletedUserNames : []

  // Mapa de usuarios registrados por nombre canónico normalizado
  const registeredUserMap = new Map()
  for (const u of registeredUsers) {
    if (u?.name) {
      registeredUserMap.set(normalizePersonName(u.name), u)
    }
  }

  const devBuckets = new Map()

  function getOrCreateDevBucket(name, userEntity = null) {
    if (!devBuckets.has(name)) {
      devBuckets.set(name, {
        name,
        userEntity: userEntity || registeredUserMap.get(normalizePersonName(name)) || null,
        deliverableRows: [],
        epicRows: []
      })
    }
    const b = devBuckets.get(name)
    if (!b.userEntity && userEntity) {
      b.userEntity = userEntity
    }
    return b
  }

  // Pre-sembrar buckets con desarrolladores registrados ACTIVOS en este sprint (que no estén desvinculados)
  if (targetSprintName) {
    for (const u of registeredUsers) {
      // 1. Aislamiento por Célula / Squad: Solo pre-sembrar desarrolladores que pertenezcan a esta célula
      if (props.squadLabel && !isUserInSquad(u, props.squadLabel)) {
        continue
      }

      const isAssigned =
        isUserAssignedToSprint(u, targetSprintName) ||
        (props.sprintName && isUserAssignedToSprint(u, props.sprintName))

      if (isAssigned && !usersStore.isDeveloperExcludedFromSprint(u.name, targetSprintName, props.sprintId)) {
        getOrCreateDevBucket(u.name, u)
      }
    }
  }

  // Reparto de filas por integrante: lógica COMPARTIDA con "Carga y Rendimiento por Desarrollador"
  // (SprintChartsDropdownSection) para que ambos ordenen con exactamente el mismo conteo.
  distributeRowsToDevelopers(sourceRows, {
    registeredUserMap,
    isDeveloperExcluded: (name) =>
      usersStore.isDeveloperExcludedFromSprint(name, targetSprintName, props.sprintId),
    getOrCreateBucket: getOrCreateDevBucket
  })

  // Si no hay buckets generados (sprint sin tareas y sin usuarios asignados)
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

  // 3. Procesar métricas exactas por desarrollador
  let maxDeliverables = 1
  let totalSprintDeliverables = 0
  let totalSprintEpics = epicRows.length

  const developersBuilt = Array.from(devBuckets.values()).map((bucket) => {
    const name = bucket.name
    let huCount = 0
    let bugCount = 0
    let taskCount = 0
    let sinTerminarCount = 0
    let terminadoCount = 0
    let terminadoBugsCount = 0
    let sinTerminarBugsCount = 0

    const stateCounter = new Map()
    const cycleDurations = []

    // Identificar tareas inconclusas asignadas a este desarrollador
    const officialDeliverables = bucket.deliverableRows.filter((r) => r.isOfficialSprintTask !== false)
    const allIncongruentForDev = [
      ...bucket.deliverableRows.filter((r) => r.isOfficialSprintTask === false),
      ...bucket.epicRows.filter((r) => r.isOfficialSprintTask === false)
    ]

    // Las métricas del sprint se computan sobre las tareas oficiales (lógica compartida con el gráfico de rendimiento)
    const effectiveDeliverables = resolveEffectiveDeliverables(bucket)

    const enrichedDeliverables = effectiveDeliverables.map((r) => {
      const flowState = resolveTaskFlowState(r['Status'] || r.status)
      if (flowState.isTerminado) {
        terminadoCount += 1
      } else {
        sinTerminarCount += 1
      }

      const typeMeta = classifyClickUpTaskType(r)
      let typeLabel = 'TAREA'
      if (typeMeta.isBug) {
        typeLabel = 'BUG'
        bugCount += 1
        if (flowState.isTerminado) {
          terminadoBugsCount += 1
        } else {
          sinTerminarBugsCount += 1
        }
      } else if (typeMeta.isUserStory) {
        typeLabel = 'HU'
        huCount += 1
      } else if (typeMeta.isEpic || r.isEpic) {
        typeLabel = 'ÉPICA'
        huCount += 1
      } else {
        taskCount += 1
      }

      stateCounter.set(flowState.key, {
        ...flowState,
        count: (stateCounter.get(flowState.key)?.count || 0) + 1
      })

      // Resolver Épica Padre real por 'Subtask ID\'s' (CERO List fallback)
      const taskId = String(r['Task ID'] || r.taskId || r.id || '').replace(/^#+/, '').trim()
      let parentEpicName = 'Sin épica'
      if (r.isEpic || typeMeta.isEpic) {
        parentEpicName = 'Épica Directa'
      } else if (r.parentEpicName && String(r.parentEpicName).trim() && String(r.parentEpicName).trim() !== '—') {
        parentEpicName = String(r.parentEpicName).trim()
      } else if (taskId && subtaskToEpicMap.has(taskId)) {
        parentEpicName = subtaskToEpicMap.get(taskId).epicName
      }

      // Versión de la app (especialmente para Bugs)
      const versionData = extractAppVersions(r)
      const versionLabel = r.versionLabel || versionData.versionLabel || null

      // Fechas de inicio y fin para calcular ciclo de días
      const startDateObj = parseDate(r['Start Date'] || r['Date Created'] || r.startDate)
      const endDateObj = parseDate(
        r['Fecha de Fin (DES) (date)'] ||
        r['Fecha de Fin (DES)'] ||
        r['Date Done'] ||
        r['Date Closed'] ||
        r['Due Date'] ||
        r['Date Updated'] ||
        r.endDate
      )

      const cycleDays = calculateDaysBetween(startDateObj, endDateObj)
      if (cycleDays !== null) {
        cycleDurations.push(cycleDays)
      }

      // Complejidad y Aprobador reales (o '—' si vienen en blanco)
      const complexityRaw = String(r['Complejidad (drop down)'] || r['Complejidad'] || r.complexity || '').trim()
      let cleanComplexity = '—'
      if (/alta|critica|crítica/i.test(complexityRaw)) cleanComplexity = 'Alta'
      else if (/media/i.test(complexityRaw)) cleanComplexity = 'Media'
      else if (/baja/i.test(complexityRaw)) cleanComplexity = 'Baja'

      const rawApprover = String(r['Aprobador MR (users)'] || r.approver || '').trim()
      const cleanApprover = rawApprover && rawApprover !== '—' && rawApprover !== '[]' ? rawApprover : '—'

      return {
        id: taskId || `task-${Math.random().toString(36).slice(2, 7)}`,
        taskId: taskId || '—',
        name: String(r['Task Name'] || r.task_name || r.name || 'Tarea sin título').trim(),
        type: typeLabel,
        versionLabel,
        parentEpicName,
        statusRaw: r['Status'] || r.status || 'SIN ESTADO',
        flowState,
        complexity: cleanComplexity,
        approver: cleanApprover,
        startDateFormatted: formatDate(startDateObj),
        endDateFormatted: formatDate(endDateObj),
        cycleDays,
        clickupUrl: r.clickupUrl || buildClickUpTaskUrl(taskId)
      }
    })

    const enrichedEpics = bucket.epicRows.map((e) => {
      const epicId = String(e['Task ID'] || e.taskId || e.id || '').replace(/^#+/, '').trim()
      const rawSubs = String(e["Subtask ID's"] || e['subtask_ids'] || e['Subtasks'] || '').trim()
      let subtaskCount = 0
      if (rawSubs && rawSubs !== '[]') {
        subtaskCount = rawSubs.replace(/[\[\]]/g, '').split(',').filter(Boolean).length
      }
      const realSubCount = Number.isFinite(e.descendantCount) ? e.descendantCount : subtaskCount
      const isOrphanDeliverable = realSubCount === 0

      return {
        id: epicId || `epic-${Math.random().toString(36).slice(2, 7)}`,
        taskId: epicId || '—',
        name: String(e['Task Name'] || e.task_name || e.name || 'Épica Contenedora').trim(),
        statusRaw: e['Status'] || e.status || 'SIN ESTADO',
        subtaskCount: realSubCount,
        isOrphanDeliverable,
        clickupUrl: e.clickupUrl || buildClickUpTaskUrl(epicId)
      }
    })

    const orphanEpicCount = bucket.epicRows.filter((e) => {
      const realSubCount = Number.isFinite(e.descendantCount) ? e.descendantCount : 0
      return realSubCount === 0
    }).length

    const totalDeliverables = sinTerminarCount + terminadoCount
    totalSprintDeliverables += totalDeliverables
    if (totalDeliverables > maxDeliverables) {
      maxDeliverables = totalDeliverables
    }

    const percentage = totalDeliverables > 0
      ? Math.round((terminadoCount / totalDeliverables) * 100)
      : 0

    // Promedio de días de ciclo
    const avgDays = cycleDurations.length > 0
      ? Math.round((cycleDurations.reduce((acc, cur) => acc + cur, 0) / cycleDurations.length) * 10) / 10
      : null

    // Estados activos ordenados según flujo oficial
    const canonicalOrder = [
      'por_hacer',
      'en_progreso',
      'pausado',
      'rechazado',
      'en_revision',
      'pr_aprobado',
      'listo_para_qa',
      'en_qa',
      'aprobado',
      'otro'
    ]

    const activeStates = canonicalOrder
      .map((key) => stateCounter.get(key))
      .filter((st) => st && st.count > 0)
      .map((st) => ({
        ...st,
        pct: totalDeliverables > 0 ? Math.round((st.count / totalDeliverables) * 100) : 0
      }))

    const userEntity = bucket.userEntity || null
    const avatarUrl = userEntity?.avatarUrl || ''
    const role = userEntity?.role || ''
    const areaName = userEntity?.areaName || ''

    return {
      id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name,
      avatarUrl,
      role,
      areaName,
      isUnassigned: name === 'Sin asignar',
      isApprover: approverNamesSet.has(name),
      avatarColor: getAvatarColorClass(name),
      initials: getInitials(name),
      sinTerminarCount,
      terminadoCount,
      totalDeliverables,
      percentage,
      huCount,
      bugCount,
      taskCount,
      terminadoBugsCount,
      sinTerminarBugsCount,
      epicCount: enrichedEpics.length,
      orphanEpicCount,
      avgDays,
      activeStates,
      deliverables: enrichedDeliverables,
      epics: enrichedEpics,
      incongruentTasks: allIncongruentForDev,
      incongruentCount: allIncongruentForDev.length
    }
  })

  // REGLA MAESTRA (todos los sprints y portafolios, existentes y nuevos):
  //   1. Integrantes reales de MAYOR a MENOR carga de trabajo (total de entregables HU + Bugs + tareas,
  //      sin contar épicas contenedoras).
  //   2. Desempate: mayor % terminado y luego alfabético.
  //   3. Integrantes con 0 tareas después de los que tienen carga (consecuencia del orden descendente).
  //   4. "Sin asignar" SIEMPRE al final, sin importar cuántas tareas tenga.
  // Se recalcula con cada sprint/CSV (nada está fijado a un sprint específico).
  const baseList = [...developersBuilt].sort((a, b) =>
    compareDevelopersByWorkload(
      { name: a.name, total: a.totalDeliverables, completionPct: a.percentage },
      { name: b.name, total: b.totalDeliverables, completionPct: b.percentage }
    )
  )

  // Orden manual por Drag & Drop (solo sesión actual): se respeta únicamente si cubre a TODOS los
  // integrantes actuales; en caso contrario rige siempre el orden descendente por carga.
  let finalDevelopers = baseList
  const savedOrder = customDevOrder.value
  const savedCoversAll = savedOrder.length > 0 && baseList.every((d) => savedOrder.includes(d.id))
  if (savedCoversAll) {
    const orderMap = new Map(savedOrder.map((id, index) => [id, index]))
    finalDevelopers = [...baseList].sort((a, b) => orderMap.get(a.id) - orderMap.get(b.id))
  }

  // Escala de altura de las barras: `maxDeveloperTasks` se calcula ÚNICAMENTE entre integrantes
  // reales (se excluye "Sin asignar") para que un bucket huérfano enorme no aplaste al equipo.
  const maxDeveloperTasks = computeMaxDeveloperTasks(
    baseList.map((d) => ({ total: d.totalDeliverables, isUnassigned: d.isUnassigned }))
  )

  return {
    developers: finalDevelopers,
    isManualOrder: savedCoversAll,
    maxDeveloperTasks,
    // La gráfica de barras SIEMPRE se pinta de mayor a menor carga ("Sin asignar" al final),
    // independiente del orden manual de las tarjetas
    chartDevelopers: baseList,
    maxDeliverables,
    totalSprintDeliverables,
    totalSprintEpics
  }
})

const developers = computed(() => processedData.value.developers)
const isManualOrder = computed(() => Boolean(processedData.value.isManualOrder))
const maxDeveloperTasks = computed(() => processedData.value.maxDeveloperTasks || 1)

/**
 * "Sin asignar" con tareas se presenta como Alerta de Gestión amarilla (gráfica y tarjeta).
 */
function isAlertDev(dev) {
  return isUnassignedAlert({ isUnassigned: dev?.isUnassigned, total: dev?.totalDeliverables })
}

/**
 * Altura (%) de la cápsula gris de un integrante: proporcional a su total de tareas respecto
 * al integrante REAL con más carga (100%). "Sin asignar" usa una altura fija controlada.
 */
function barHeightPct(dev) {
  return resolveBarHeightPct(
    { isUnassigned: dev?.isUnassigned, total: dev?.totalDeliverables },
    maxDeveloperTasks.value
  )
}
const chartDevelopers = computed(() => processedData.value.chartDevelopers)
const maxDeliverables = computed(() => processedData.value.maxDeliverables)

// ============================================================================
// LÓGICA DE DRAG & DROP ENTRE TARJETAS DE DESARROLLADOR
// ============================================================================
function onCardDragStart(event, devId) {
  draggedDevId.value = devId
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', devId)
  }
}

function onCardDragOver(event, devId) {
  event.preventDefault()
  if (draggedDevId.value && draggedDevId.value !== devId) {
    dragOverDevId.value = devId
  }
}

function onCardDragLeave(devId) {
  if (dragOverDevId.value === devId) {
    dragOverDevId.value = null
  }
}

function onCardDrop(event, targetDevId) {
  event.preventDefault()
  const sourceId = draggedDevId.value
  dragOverDevId.value = null
  draggedDevId.value = null

  if (!sourceId || sourceId === targetDevId) return

  const currentList = developers.value.map((d) => d.id)
  const sourceIndex = currentList.indexOf(sourceId)
  const targetIndex = currentList.indexOf(targetDevId)

  if (sourceIndex === -1 || targetIndex === -1) return

  currentList.splice(sourceIndex, 1)
  currentList.splice(targetIndex, 0, sourceId)

  customDevOrder.value = currentList
}

function onCardDragEnd() {
  draggedDevId.value = null
  dragOverDevId.value = null
}

// ============================================================================
// MANEJO DEL MODAL DETALLADO
// ============================================================================
function openDevModal(dev) {
  selectedDev.value = dev
  modalSearch.value = ''
  modalStateFilter.value = 'all'
  modalTypeFilter.value = 'all'
}

function closeDevModal() {
  selectedDev.value = null
}

const modalFilteredDeliverables = computed(() => {
  if (!selectedDev.value) return []
  const list = selectedDev.value.deliverables || []
  const q = modalSearch.value.trim().toLowerCase()
  const stFilter = modalStateFilter.value
  const typeFilter = modalTypeFilter.value

  return list.filter((item) => {
    if (q) {
      const matchText =
        item.taskId.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.parentEpicName.toLowerCase().includes(q) ||
        item.flowState.label.toLowerCase().includes(q) ||
        item.complexity.toLowerCase().includes(q) ||
        item.approver.toLowerCase().includes(q) ||
        String(item.versionLabel || '').toLowerCase().includes(q)
      if (!matchText) return false
    }

    if (stFilter !== 'all') {
      if (stFilter === 'terminado' && !item.flowState.isTerminado) return false
      if (stFilter === 'sin_terminar' && item.flowState.isTerminado) return false
      if (stFilter !== 'terminado' && stFilter !== 'sin_terminar' && item.flowState.key !== stFilter) {
        return false
      }
    }

    if (typeFilter !== 'all') {
      if (typeFilter === 'hu' && item.type !== 'HU' && item.type !== 'ÉPICA') return false
      if (typeFilter === 'bug' && item.type !== 'BUG') return false
      if (typeFilter === 'tarea' && item.type !== 'TAREA') return false
    }

    return true
  })
})
</script>

<template>
  <section class="space-y-5">
    <!-- Encabezado de la Sección -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between border-b border-white/5 pb-3 gap-2">
      <div class="flex items-center gap-2.5">
        <span class="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
          <Users class="h-4 w-4" />
        </span>
        <div>
          <h3 class="text-sm font-bold uppercase tracking-wider text-white">
            Carga de Trabajo por Desarrollador
          </h3>
          <p class="text-[11px] font-mono text-slate-400">
            Estilo nativo ClickUp · 100% data real del CSV · Orden por carga (mayor a menor, "Sin asignar" al final) · Arrastra las tarjetas para reordenar solo esta sesión · Exclusión de épicas en KPI
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2 text-xs font-mono text-slate-400">
        <button
          v-if="isManualOrder"
          type="button"
          class="px-2.5 py-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 font-semibold transition hover:bg-emerald-500/20 hover:border-emerald-400/60"
          @click="resetToWorkloadOrder"
        >
          Restaurar orden por carga
        </button>
        <span class="px-2.5 py-1 rounded-full border border-white/10 bg-white/5 text-slate-300">
          {{ developers.length }} integrantes
        </span>
      </div>
    </div>

    <!-- Estado vacío si no hay filas cargadas ni usuarios vinculados -->
    <div
      v-if="developers.length === 0"
      class="rounded-2xl border border-white/10 bg-[#161820]/80 p-8 text-center text-xs font-mono text-slate-400"
    >
      Sin desarrolladores vinculados a este Sprint. Asigna usuarios desde el módulo de Usuarios o sube el CSV del Sprint para calcular la Carga de Trabajo por Desarrollador.
    </div>

    <!-- ================================================================== -->
    <!-- GRID DE TARJETAS (ESTILO NATIVO CLICKUP)                           -->
    <!-- ================================================================== -->
    <div v-else class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
      <!-- ================================================================ -->
      <!-- TARJETA 1 (TOP-LEFT): GRÁFICO "Carga de trabajo" (AMPLIO 4 COLS)   -->
      <!-- Spans 4 columnas para bajar 1 dev más a la 2da fila y dar amplitud -->
      <!-- ================================================================ -->
      <article
        class="col-span-1 sm:col-span-2 md:col-span-3 lg:col-span-4 xl:col-span-4 rounded-2xl border border-white/10 bg-[#171a22]/95 p-4 sm:p-5 flex flex-col justify-between shadow-xl backdrop-blur-xl transition hover:border-white/20 select-none min-h-[300px]"
      >
        <div>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="text-base sm:text-lg font-bold text-white tracking-tight">
              Carga de Trabajo por Integrante
            </h4>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 font-semibold">
              Volumen vs. % Terminado
            </span>
          </div>
          <p class="text-[11px] font-mono text-slate-400 mt-1">
            Mide el volumen de entregables por integrante (altura de barra) y el porcentaje en fases de salida (verde: Terminado ✓).
          </p>
        </div>

        <!-- Barras verticales: TOTAL de tareas (grande) + % terminado arriba de cada cápsula, escala real y avatar abajo -->
        <div class="flex-1 flex items-stretch justify-between sm:justify-around gap-2 sm:gap-3 h-60 sm:h-64 pt-1 pb-2 px-2 sm:px-4">
          <div
            v-for="dev in (chartDevelopers || [])"
            :key="`bar-${dev?.id || Math.random()}`"
            role="button"
            tabindex="0"
            @click="openDevModal(dev)"
            @keydown.enter="openDevModal(dev)"
            class="flex flex-col items-center h-full gap-2 cursor-pointer group/bar relative flex-1"
            :class="isAlertDev(dev) ? 'max-w-[92px] ml-1 border-l border-dashed border-amber-500/30 pl-4' : 'max-w-[56px]'"
          >
            <!-- Pista de la barra: la altura de la cápsula es proporcional al total de tareas del integrante -->
            <div class="relative flex-1 w-full min-h-0 mt-10">
              <!-- Alerta de Gestión: "Sin asignar" con tareas huérfanas (badge amarillo con el total) -->
              <div
                v-if="isAlertDev(dev)"
                class="absolute left-1/2 -translate-x-1/2 flex flex-col items-center leading-none whitespace-nowrap select-none"
                :style="{ bottom: `calc(${barHeightPct(dev)}% + 6px)` }"
              >
                <span
                  class="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-500/15 px-1.5 py-1 text-xs sm:text-sm font-bold tabular-nums text-amber-400 shadow-[0_0_10px_rgba(245,158,11,0.2)]"
                >
                  <AlertTriangle class="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                  {{ dev.totalDeliverables }}
                </span>
              </div>

              <!-- Integrante real: total de tareas (blanco/negrita) y debajo el % terminado (verde) -->
              <div
                v-else
                class="absolute left-1/2 -translate-x-1/2 flex flex-col items-center leading-none whitespace-nowrap select-none"
                :style="{ bottom: `calc(${barHeightPct(dev)}% + 6px)` }"
              >
                <span
                  class="text-sm sm:text-base font-black tabular-nums transition-colors"
                  :class="(dev?.totalDeliverables || 0) > 0 ? 'text-white' : 'text-slate-500'"
                >
                  {{ dev?.totalDeliverables || 0 }}t
                </span>
                <span
                  class="mt-1 text-[10px] sm:text-[11px] font-mono font-bold transition-colors"
                  :class="(dev?.percentage || 0) > 0 ? 'text-emerald-400 group-hover/bar:text-emerald-300' : 'text-slate-500'"
                >
                  {{ dev?.percentage || 0 }}%
                </span>
              </div>

              <!-- Cápsula: alerta amarilla punteada para "Sin asignar"; gris + relleno verde para el equipo -->
              <div
                class="absolute bottom-0 left-1/2 -translate-x-1/2 w-2.5 sm:w-3.5 rounded-full overflow-hidden flex flex-col justify-end transition-all duration-500 group-hover/bar:ring-2"
                :class="
                  isAlertDev(dev)
                    ? 'bg-amber-500/15 border border-dashed border-amber-400/60 group-hover/bar:ring-amber-400/50'
                    : 'bg-[#323642] group-hover/bar:ring-emerald-400/50'
                "
                :style="{ height: `${barHeightPct(dev)}%` }"
              >
                <!-- Relleno inferior verde (#22C55E) proporcional a Terminado (no aplica a la alerta) -->
                <div
                  v-if="!isAlertDev(dev)"
                  class="w-full bg-[#22C55E] rounded-full transition-all duration-500"
                  :style="{ height: `${dev.percentage}%` }"
                />
              </div>
            </div>

            <!-- Avatar con Iniciales / Icono abajo (Alerta amarilla para "Sin asignar" con tareas) -->
            <div
              class="h-7 w-7 sm:h-8 sm:w-8 rounded-full flex items-center justify-center text-xs font-bold font-mono border shrink-0 transition-transform duration-200 group-hover/bar:scale-110 shadow-md relative overflow-hidden"
              :class="
                isAlertDev(dev)
                  ? 'bg-amber-500/20 border-amber-400 text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.35)]'
                  : dev.avatarColor
              "
            >
              <AlertTriangle v-if="isAlertDev(dev)" class="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              <img
                v-else-if="dev.avatarUrl"
                :src="dev.avatarUrl"
                :alt="dev.name"
                class="absolute inset-0 h-full w-full object-cover"
                @error="$event.target.style.display = 'none'"
              />
              <Users v-else-if="dev.isUnassigned" class="h-3.5 w-3.5 text-slate-300" />
              <span v-else>{{ dev.initials }}</span>
            </div>

            <!-- Tooltip flotante instantáneo al pasar el mouse por la barra (reemplaza tooltip lento nativo) -->
            <div
              class="pointer-events-none absolute bottom-full mb-2 hidden group-hover/bar:flex flex-col z-30 w-52 rounded-xl border border-emerald-500/40 bg-[#12151c]/95 p-2.5 shadow-2xl backdrop-blur-xl text-left"
            >
              <div class="flex items-center gap-2 border-b border-white/10 pb-1 mb-1">
                <div class="h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold border" :class="dev.avatarColor">
                  <Users v-if="dev.isUnassigned" class="h-3 w-3" />
                  <span v-else>{{ dev.initials }}</span>
                </div>
                <span class="text-xs font-bold text-white truncate">{{ dev.name }}</span>
              </div>
              <div class="flex justify-between text-[10px] font-mono py-0.5">
                <span class="text-slate-400">Total entregables:</span>
                <span class="text-white font-bold">{{ dev.totalDeliverables }}</span>
              </div>
              <div class="flex justify-between text-[10px] font-mono py-0.5">
                <span class="text-emerald-400">Terminado (✓):</span>
                <span class="text-emerald-400 font-bold">{{ dev.terminadoCount }}</span>
              </div>
              <div class="flex justify-between text-[10px] font-mono py-0.5">
                <span class="text-slate-400">Sin terminar:</span>
                <span class="text-slate-300 font-bold">{{ dev.sinTerminarCount }}</span>
              </div>
              <div class="flex justify-between text-[10px] font-mono py-0.5 border-t border-white/5 mt-1 pt-1">
                <span class="text-emerald-400 font-semibold">% Avance:</span>
                <span class="text-emerald-300 font-bold">{{ dev.percentage }}%</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Leyenda explicativa inferior -->
        <div class="flex flex-wrap items-center justify-between text-[11px] font-mono text-slate-400 border-t border-white/5 pt-2.5 mt-auto gap-2">
          <div class="flex items-center gap-4">
            <span class="flex items-center gap-1.5 text-emerald-400 font-semibold">
              <span class="h-2.5 w-2.5 rounded-full bg-[#22C55E]" /> Verde: Entregables Terminados (✓)
            </span>
            <span class="flex items-center gap-1.5 text-slate-300">
              <span class="h-2.5 w-2.5 rounded-full bg-[#323642]" /> Gris: Total Asignado (Sin terminar)
            </span>
          </div>
          <span class="text-[10px] text-slate-500 hidden sm:inline">
            Clic en cualquier columna para ver su auditoría
          </span>
        </div>
      </article>

      <!-- ================================================================ -->
      <!-- TARJETAS INDIVIDUALES POR DESARROLLADOR CON DRAG & DROP          -->
      <!-- ================================================================ -->
      <article
        v-for="dev in (developers || [])"
        :key="dev?.id"
        draggable="true"
        @dragstart="onCardDragStart($event, dev?.id)"
        @dragover="onCardDragOver($event, dev?.id)"
        @dragleave="onCardDragLeave(dev?.id)"
        @drop="onCardDrop($event, dev?.id)"
        @dragend="onCardDragEnd"
        role="button"
        tabindex="0"
        @click="openDevModal(dev)"
        @keydown.enter="openDevModal(dev)"
        class="group rounded-2xl border p-4 sm:p-5 flex flex-col justify-between shadow-xl backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl cursor-pointer select-none"
        :class="[
          isAlertDev(dev)
            ? 'bg-amber-950/10 hover:border-amber-400/60'
            : 'bg-[#171a22]/95 hover:border-white/20',
          draggedDevId === dev?.id
            ? 'opacity-40 scale-95 ring-2 ring-emerald-500/50 border-emerald-500/40'
            : dragOverDevId === dev?.id
              ? 'border-emerald-400 ring-2 ring-emerald-500/60 scale-[1.02] bg-[#1a202c]'
              : isAlertDev(dev)
                ? 'border-amber-500/40'
                : 'border-white/10'
        ]"
      >
        <div>
          <!-- Cabecera de la Tarjeta: Avatar + Nombre + Grip Handle -->
          <div class="flex items-start justify-between gap-2 mb-3">
            <div class="flex items-center gap-2.5 min-w-0">
              <div
                class="h-7 w-7 rounded-full flex items-center justify-center text-xs font-bold font-mono border shrink-0 relative overflow-hidden"
                :class="isAlertDev(dev) ? 'text-amber-400 bg-amber-500/15 border-amber-400/50' : dev?.avatarColor"
              >
                <AlertTriangle v-if="isAlertDev(dev)" class="h-3.5 w-3.5" />
                <img
                  v-else-if="dev?.avatarUrl"
                  :src="dev.avatarUrl"
                  :alt="dev?.name"
                  class="absolute inset-0 h-full w-full object-cover"
                  @error="$event.target.style.display = 'none'"
                />
                <Users v-else-if="dev?.isUnassigned" class="h-3.5 w-3.5 text-slate-300" />
                <span v-else>{{ dev?.initials }}</span>
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <h4 class="text-sm font-bold text-white tracking-tight truncate group-hover:text-emerald-400 transition-colors">
                    {{ dev?.name }}
                  </h4>
                  <span
                    v-if="isAlertDev(dev)"
                    class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-semibold border border-amber-400/40 bg-amber-500/15 text-amber-300 shrink-0"
                  >
                    <AlertTriangle class="h-3 w-3" />
                    Requiere asignación
                  </span>
                  <span
                    v-if="dev?.isApprover"
                    class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-semibold border border-amber-400/40 bg-amber-400/10 text-amber-300 shrink-0"
                  >
                    ★ Aprobador
                  </span>
                </div>
                <p class="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                  {{ dev?.huCount || 0 }} HUs · {{ dev?.bugCount || 0 }} Bugs · {{ dev?.taskCount || 0 }} Tareas<span v-if="(dev?.epicCount || 0) > 0"> · 📁 {{ dev.epicCount }} Ép...</span>
                </p>
              </div>
            </div>

            <div class="flex items-center gap-1.5 shrink-0 opacity-70 group-hover:opacity-100 transition-opacity">
              <!-- Botón Desvincular / Papelera de la Tarjeta (Integrantes asignados y grupo Sin Asignar) -->
              <button
                type="button"
                class="p-1 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                :title="dev?.isUnassigned ? 'Desvincular tareas no asignadas del Sprint y descontar de KPIs' : 'Desvincular del Sprint y descontar tareas de KPIs'"
                @click.stop="promptUnlinkDev(dev)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>

              <span class="p-1 cursor-grab active:cursor-grabbing hover:text-slate-300 text-slate-500" title="Arrastra para reordenar tarjeta">
                <GripVertical class="h-3.5 w-3.5" />
              </span>
            </div>
          </div>

          <!-- Bloque Central de 3 Columnas (Con Tooltip en el Donut) -->
          <div class="flex items-center justify-between py-2 border-y border-white/5 my-2.5">
            <!-- Columna 1: Sin terminar -->
            <div class="text-left">
              <div class="text-2xl font-bold font-mono text-white leading-tight">
                {{ dev?.sinTerminarCount || 0 }}
              </div>
              <div class="text-[10px] font-mono text-slate-400">
                Sin terminar
              </div>
            </div>

            <!-- Columna 2: Terminado -->
            <div class="text-left">
              <div class="text-2xl font-bold font-mono text-white leading-tight">
                {{ dev?.terminadoCount || 0 }}
              </div>
              <div class="text-[10px] font-mono text-slate-400">
                Terminado
              </div>
            </div>

            <!-- Columna 3: Anillo Donut SVG en verde (#22C55E) CON TOOLTIP INTERACTIVO -->
            <div
              class="relative flex items-center justify-center h-12 w-12 shrink-0 group/donut cursor-pointer"
            >
              <svg class="h-12 w-12 -rotate-90" viewBox="0 0 54 54">
                <!-- Track oscuro -->
                <circle
                  cx="27"
                  cy="27"
                  r="21"
                  stroke="#272a34"
                  stroke-width="4.5"
                  fill="none"
                />
                <!-- Progreso en verde -->
                <circle
                  cx="27"
                  cy="27"
                  r="21"
                  stroke="#22C55E"
                  stroke-width="4.5"
                  fill="none"
                  stroke-linecap="round"
                  stroke-dasharray="131.95"
                  :stroke-dashoffset="131.95 - ((dev?.percentage || 0) / 100) * 131.95"
                  class="transition-all duration-700"
                />
              </svg>
              <span class="absolute text-[11px] font-mono font-bold text-white group-hover/donut:text-emerald-400 transition-colors">
                {{ dev?.percentage || 0 }}%
              </span>

              <!-- Tooltip flotante instantáneo que explica exactamente qué mide este círculo (sin signo de interrogación) -->
              <div
                class="pointer-events-none absolute bottom-full right-0 mb-2 hidden group-hover/donut:flex flex-col z-30 w-64 rounded-xl border border-emerald-500/40 bg-[#12151c]/95 p-3 shadow-2xl backdrop-blur-xl text-left"
              >
                <div class="flex items-center justify-between border-b border-white/10 pb-1.5 mb-1.5">
                  <span class="text-xs font-bold text-emerald-400 font-sans flex items-center gap-1.5">
                    <span class="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                    Avance de Entregables
                  </span>
                  <span class="text-[10px] font-mono text-emerald-300 font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30">
                    {{ dev?.percentage || 0 }}%
                  </span>
                </div>
                <p class="text-[11px] text-slate-200 font-sans leading-tight">
                  Mide la proporción de entregables en fases de salida (<strong>Aprobado, En QA, Listo para QA, PR Aprobado, En Revisión ✓</strong>) sobre el total asignado a este integrante.
                </p>
                <div class="mt-2 pt-2 border-t border-white/10 text-[10px] font-mono text-slate-400 space-y-1">
                  <div class="flex justify-between">
                    <span>Terminadas (✓):</span>
                    <span class="text-emerald-400 font-bold">{{ dev?.terminadoCount || 0 }} entregables</span>
                  </div>
                  <div class="flex justify-between">
                    <span>Sin terminar:</span>
                    <span class="text-slate-300 font-bold">{{ dev?.sinTerminarCount || 0 }} entregables</span>
                  </div>
                  <div class="text-[9px] text-slate-400 pt-1">
                    Fórmula: Terminado ÷ (Sin terminar + Terminado)
                  </div>
                  <div v-if="(dev?.epicCount || 0) > 0" class="text-[9px] text-amber-300 pt-0.5">
                    ※ {{ dev.epicCount }} Épica(s) asignadas son contenedores y no alteran este %.
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Barra Horizontal Segmentada Proporcional -->
          <div class="h-1.5 w-full rounded-full bg-[#272a34] overflow-hidden flex my-2.5">
            <div
              v-for="st in (dev?.activeStates || [])"
              :key="st?.key"
              class="h-full transition-all duration-300"
              :style="{ width: `${st?.pct || 0}%`, backgroundColor: st?.color }"
              :title="`${st?.label}: ${st?.count} (${st?.pct}%)`"
            />
          </div>

          <!-- Lista Desglosada de Estados Activos (Con Frasco de Laboratorio para QA) -->
          <div class="space-y-1.5 pt-1 text-xs font-mono">
            <div
              v-for="st in (dev?.activeStates || [])"
              :key="`list-${st?.key}`"
              class="flex items-center justify-between text-slate-300 hover:text-white transition-colors"
            >
              <div class="flex items-center gap-1.5 truncate">
                <span class="text-slate-500 font-bold text-[10px]">›</span>
                <!-- Frasco de laboratorio para LISTO PARA QA / EN QA -->
                <span v-if="st?.iconType === 'flask'" class="text-teal-400 shrink-0">
                  <FlaskConical class="h-3 w-3 inline-block" />
                </span>
                <span v-else-if="st?.iconBox" class="text-xs shrink-0">{{ st.iconBox }}</span>
                <span class="truncate text-[11px]">
                  {{ st?.label }} {{ st?.hasCheck ? '✓' : '' }}
                </span>
              </div>
              <span class="font-bold text-slate-400 text-[11px] shrink-0">
                ({{ st?.count || 0 }})
              </span>
            </div>

            <!-- Fila de Bugs Homologada con los demás estados -->
            <div
              v-if="(dev?.bugCount || 0) > 0"
              class="flex items-center justify-between text-slate-300 hover:text-white transition-colors"
              :title="`${dev?.bugCount || 0} Bugs asignados (${dev?.terminadoBugsCount || 0} terminados ✓ / ${dev?.sinTerminarBugsCount || 0} sin terminar)`"
            >
              <div class="flex items-center gap-1.5 truncate">
                <span class="text-slate-500 font-bold text-[10px]">›</span>
                <span class="text-xs shrink-0">🐞</span>
                <span class="truncate text-[11px]">
                  BUGS
                </span>
              </div>
              <span class="font-bold text-slate-400 text-[11px] shrink-0">
                ({{ dev?.bugCount || 0 }})
              </span>
            </div>

            <!-- Etiqueta de Épicas Asignadas (Informativo, no suma a KPI) -->
            <div
              v-if="(dev?.epicCount || 0) > 0"
              class="pt-1.5 mt-1.5 border-t border-white/5 flex items-center justify-between text-[10px] text-amber-400/90 font-mono"
            >
              <span class="flex items-center gap-1 truncate" title="Épicas asignadas al desarrollador">
                📁 Épicas contenedoras:
              </span>
              <span class="font-bold shrink-0">
                {{ dev.epicCount }} <span v-if="dev?.orphanEpicCount > 0" class="text-emerald-400">({{ dev.orphanEpicCount }} en KPI)</span><span v-else>(0 KPI)</span>
              </span>
            </div>
          </div>

          <!-- Bloque Colapsable de Tareas Inconclusas / Fuera de Sprint dentro del Dev -->
          <div v-if="(dev?.incongruentCount || 0) > 0" class="mt-3 pt-2.5 border-t border-amber-500/20">
            <button
              type="button"
              @click.stop="toggleDevIncongruences(dev.name)"
              class="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-[11px] font-mono font-bold transition-all cursor-pointer"
            >
              <div class="flex items-center gap-1.5 truncate">
                <span class="text-amber-400">⚠️</span>
                <span class="truncate">{{ dev.incongruentCount }} Inconclusa(s) / Fuera de Sprint</span>
              </div>
              <ChevronDown
                class="h-3.5 w-3.5 shrink-0 transition-transform duration-200 text-amber-400"
                :class="{ 'rotate-180': openDevIncongruences[dev.name] }"
              />
            </button>

            <div v-show="openDevIncongruences[dev.name]" class="mt-2 space-y-1.5 max-h-48 overflow-y-auto pr-1">
              <div
                v-for="incTask in (dev?.incongruentTasks || [])"
                :key="incTask['Task ID'] || incTask.taskId || incTask.id"
                class="p-2 rounded-lg bg-black/40 border border-white/5 text-[11px] hover:border-amber-500/30 transition-colors"
                @click.stop
              >
                <div class="flex items-center justify-between gap-1 flex-wrap">
                  <a
                    :href="incTask.clickupUrl || buildClickUpTaskUrl(incTask['Task ID'])"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="font-mono text-[10px] text-[#0EA5E9] hover:underline flex items-center gap-1"
                    @click.stop
                  >
                    #{{ incTask['Task ID'] || incTask.taskId || 'ID' }}
                    <ExternalLink class="h-2.5 w-2.5" />
                  </a>
                  <span class="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border border-amber-500/40 bg-amber-500/15 text-amber-300">
                    {{ incTask.incongruenceLabel || 'Inconclusa' }}
                  </span>
                </div>
                <div class="font-medium text-slate-200 truncate mt-1" :title="incTask['Task Name'] || incTask.name">
                  {{ incTask['Task Name'] || incTask.name || 'Sin título' }}
                </div>
                <div class="text-[10px] text-slate-400 truncate mt-0.5 flex items-center gap-1" :title="incTask.clickupPath">
                  <Folder class="h-2.5 w-2.5 shrink-0 text-slate-500" />
                  <span class="truncate">{{ incTask.clickupPath || 'ClickUp' }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="mt-3 pt-2 border-t border-white/5 flex items-center justify-between text-[10px] font-mono text-slate-500">
          <span>Clic para ver tareas</span>
          <span class="text-emerald-400 group-hover:translate-x-0.5 transition-transform">↗</span>
        </div>
      </article>
    </div>

    <!-- ================================================================== -->
    <!-- MODAL DE AUDITORÍA DETALLADA DEL DESARROLLADOR (100% CSV)           -->
    <!-- ================================================================== -->
    <Teleport to="body">
      <div
        v-if="selectedDev"
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md overflow-y-auto"
        @click.self="closeDevModal"
      >
        <div
          class="w-full max-w-5xl rounded-2xl border border-white/15 bg-[#14171f] p-5 sm:p-7 shadow-2xl relative text-left my-8 max-h-[90vh] flex flex-col overflow-hidden"
        >
          <!-- Botón de Cerrar Modal -->
          <button
            type="button"
            class="absolute top-5 right-5 rounded-xl p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
            @click="closeDevModal"
          >
            <X class="h-5 w-5" />
          </button>

          <!-- Cabecera del Modal -->
          <div class="border-b border-white/10 pb-5 mb-5 shrink-0">
            <div class="flex items-center gap-3.5 mb-3">
              <div
                class="flex h-12 w-12 items-center justify-center rounded-2xl text-base font-bold font-mono border relative overflow-hidden"
                :class="selectedDev.avatarColor"
              >
                <img
                  v-if="selectedDev.avatarUrl"
                  :src="selectedDev.avatarUrl"
                  :alt="selectedDev.name"
                  class="absolute inset-0 h-full w-full object-cover"
                  @error="$event.target.style.display = 'none'"
                />
                <Users v-else-if="selectedDev.isUnassigned" class="h-6 w-6 text-slate-300" />
                <span v-else>{{ selectedDev.initials }}</span>
              </div>
              <div>
                <h3 class="text-xl font-bold text-white flex items-center gap-2.5 flex-wrap">
                  <span>{{ selectedDev.name }}</span>
                  <span class="text-xs font-mono font-semibold px-2.5 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
                    {{ selectedDev.percentage }}% Avance
                  </span>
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

            <!-- Resumen de Contadores Ejecutivos -->
            <div class="flex flex-wrap items-center gap-2 pt-2 text-xs font-mono">
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-700 bg-slate-800/60 text-slate-300">
                <strong>{{ selectedDev.sinTerminarCount }}</strong> Sin terminar
              </span>
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
                <strong>{{ selectedDev.terminadoCount }}</strong> Terminado ✓ ({{ selectedDev.percentage }}%)
              </span>
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
                {{ selectedDev.huCount }} HUs · {{ selectedDev.bugCount }} Bugs · {{ selectedDev.taskCount }} Tareas
              </span>
              <span
                v-if="selectedDev.avgDays !== null"
                class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300"
              >
                ⏱️ Ciclo medio: {{ selectedDev.avgDays }} días (Inicio → Fin)
              </span>
              <span
                v-if="selectedDev.epicCount > 0"
                class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300"
              >
                📁 {{ selectedDev.epicCount }} Épica(s) Contenedora(s) <span v-if="selectedDev.orphanEpicCount > 0" class="text-emerald-300">({{ selectedDev.orphanEpicCount }} en KPI)</span><span v-else>(0 KPI)</span>
              </span>
            </div>
          </div>

          <!-- Barra de Filtros del Modal -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 shrink-0">
            <!-- Buscador en Vivo -->
            <div class="relative flex-1 max-w-md">
              <Search class="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                v-model="modalSearch"
                type="text"
                placeholder="Buscar por ID (#), nombre, estado, épica o versión..."
                class="w-full pl-9 pr-3 py-1.5 rounded-xl border border-white/10 bg-[#191c26] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
              />
            </div>

            <!-- Filtros de Estado y Tipo -->
            <div class="flex items-center gap-2">
              <select
                v-model="modalStateFilter"
                class="rounded-xl border border-white/10 bg-[#161a23] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500/50 cursor-pointer"
              >
                <option value="all">Todos los estados</option>
                <option value="sin_terminar">Solo Sin terminar</option>
                <option value="terminado">Solo Terminado ✓</option>
                <option
                  v-for="st in selectedDev.activeStates"
                  :key="`opt-${st.key}`"
                  :value="st.key"
                >
                  {{ st.label }} ({{ st.count }})
                </option>
              </select>

              <select
                v-model="modalTypeFilter"
                class="rounded-xl border border-white/10 bg-[#161a23] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500/50 cursor-pointer"
              >
                <option value="all">Todos los tipos</option>
                <option value="hu">Solo HUs y Épicas</option>
                <option value="bug">Solo Bugs</option>
                <option value="tarea">Solo Tareas</option>
              </select>
            </div>
          </div>

          <!-- Contenedor Desplazable de Tablas -->
          <div class="flex-1 overflow-y-auto space-y-6 pr-1 custom-scrollbar">
            <!-- TABLA 1: ENTREGABLES ASIGNADOS (HUs, Bugs y Tareas que miden el KPI) -->
            <div>
              <div class="flex items-center justify-between mb-2">
                <h4 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                  <span>📋 Entregables Asignados (Miden el KPI)</span>
                  <span class="text-[11px] text-slate-500">
                    ({{ modalFilteredDeliverables.length }} de {{ selectedDev.deliverables.length }})
                  </span>
                </h4>
              </div>

              <div
                v-if="modalFilteredDeliverables.length === 0"
                class="rounded-xl border border-white/5 bg-black/20 p-6 text-center text-xs font-mono text-slate-400"
              >
                No se encontraron entregables con los filtros seleccionados.
              </div>

              <div v-else class="overflow-x-auto rounded-xl border border-white/10 bg-[#111319]">
                <table class="w-full text-left text-xs">
                  <thead class="bg-[#171a22] text-[10px] font-mono uppercase text-slate-400 border-b border-white/10">
                    <tr>
                      <th class="px-3 py-2.5">ID ClickUp</th>
                      <th class="px-3 py-2.5">Tipo y Versión</th>
                      <th class="px-3 py-2.5">Tarea / Historia y Épica Padre</th>
                      <th class="px-3 py-2.5">Estado ClickUp</th>
                      <th class="px-3 py-2.5">Complejidad / Aprobador</th>
                      <th class="px-3 py-2.5">Fechas y Días</th>
                      <th class="px-3 py-2.5 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-white/5 font-mono">
                    <tr
                      v-for="item in modalFilteredDeliverables"
                      :key="item.id"
                      class="hover:bg-white/[0.02] transition-colors"
                    >
                      <!-- ID ClickUp -->
                      <td class="px-3 py-2.5 whitespace-nowrap">
                        <a
                          :href="item.clickupUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="font-bold text-cyan-400 hover:text-cyan-300 hover:underline flex items-center gap-1"
                        >
                          #{{ item.taskId }}
                          <ExternalLink class="h-3 w-3" />
                        </a>
                      </td>

                      <!-- Tipo y Versión -->
                      <td class="px-3 py-2.5 whitespace-nowrap">
                        <div class="flex flex-col gap-1 items-start">
                          <span
                            class="px-1.5 py-0.5 rounded text-[10px] font-bold border"
                            :class="{
                              'border-cyan-500/40 bg-cyan-500/10 text-cyan-300': item.type === 'HU',
                              'border-rose-500/40 bg-rose-500/10 text-rose-300': item.type === 'BUG',
                              'border-slate-500/40 bg-slate-500/10 text-slate-300': item.type === 'TAREA',
                              'border-amber-500/40 bg-amber-500/10 text-amber-300': item.type === 'ÉPICA'
                            }"
                          >
                            {{ item.type }}
                          </span>
                          <span
                            v-if="item.versionLabel"
                            class="px-1.5 py-0.5 rounded text-[9px] font-semibold border border-amber-500/40 bg-amber-500/10 text-amber-300"
                          >
                            🏷️ {{ item.versionLabel }}
                          </span>
                        </div>
                      </td>

                      <!-- Tarea y Épica Padre -->
                      <td class="px-3 py-2.5 max-w-xs">
                        <div class="font-sans font-semibold text-white truncate" :title="item.name">
                          {{ item.name }}
                        </div>
                        <div
                          class="text-[10px] truncate mt-0.5 flex items-center gap-1"
                          :class="item.parentEpicName !== 'Sin épica' ? 'text-amber-300/80' : 'text-slate-500'"
                          :title="item.parentEpicName"
                        >
                          <Folder class="h-3 w-3 shrink-0" />
                          <span>{{ item.parentEpicName }}</span>
                        </div>
                      </td>

                      <!-- Estado ClickUp Homologado -->
                      <td class="px-3 py-2.5 whitespace-nowrap">
                        <span
                          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold border shadow-xs"
                          :class="item.flowState.badgeClass"
                        >
                          <FlaskConical v-if="item.flowState.iconType === 'flask'" class="h-3 w-3 text-current" />
                          <span v-else-if="item.flowState.iconBox" class="text-[10px] leading-none">{{ item.flowState.iconBox }}</span>
                          <span>{{ item.flowState.label }}</span>
                          <span v-if="item.flowState.hasCheck" class="text-emerald-400 font-bold">✓</span>
                        </span>
                      </td>

                      <!-- Complejidad y Aprobador -->
                      <td class="px-3 py-2.5 whitespace-nowrap text-[11px]">
                        <div class="text-slate-200">
                          <span class="text-slate-500">C:</span>
                          <span
                            class="font-bold ml-1"
                            :class="{
                              'text-rose-400': item.complexity === 'Alta',
                              'text-cyan-400': item.complexity === 'Media',
                              'text-emerald-400': item.complexity === 'Baja',
                              'text-slate-400': item.complexity === '—'
                            }"
                          >
                            {{ item.complexity }}
                          </span>
                        </div>
                        <div class="text-[10px] text-slate-400 truncate max-w-[130px]" :title="item.approver">
                          {{ item.approver }}
                        </div>
                      </td>

                      <!-- Fechas y Días -->
                      <td class="px-3 py-2.5 whitespace-nowrap text-[11px] text-slate-300">
                        <div>{{ item.startDateFormatted }} → {{ item.endDateFormatted }}</div>
                        <div class="text-[10px] text-slate-500">
                          {{ item.cycleDays !== null ? `${item.cycleDays} días` : '—' }}
                        </div>
                      </td>

                      <!-- Acción -->
                      <td class="px-3 py-2.5 text-right whitespace-nowrap">
                        <a
                          :href="item.clickupUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-white/10 transition"
                        >
                          Abrir ↗
                        </a>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- TABLA 2: ÉPICAS CONTENEDORAS ASIGNADAS (Si tiene épicas a su nombre) -->
            <div v-if="selectedDev.epics && selectedDev.epics.length > 0" class="pt-2">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between mb-2 gap-1 border-t border-white/10 pt-4">
                <h4 class="text-xs font-mono font-bold uppercase tracking-wider text-amber-400 flex items-center gap-2">
                  <span>📁 Épicas Contenedoras Asignadas ({{ selectedDev.epics.length }})</span>
                </h4>
                <p class="text-[11px] font-mono text-slate-400">
                  Seguimiento estructural — Excluidas del cálculo de KPIs
                </p>
              </div>

              <div class="overflow-x-auto rounded-xl border border-amber-500/30 bg-[#161a22]">
                <table class="w-full text-left text-xs">
                  <thead class="bg-black/30 text-[10px] font-mono uppercase text-amber-300/80 border-b border-amber-500/20">
                    <tr>
                      <th class="px-3 py-2.5">ID ClickUp</th>
                      <th class="px-3 py-2.5">Nombre de la Épica</th>
                      <th class="px-3 py-2.5">Estado Actual</th>
                      <th class="px-3 py-2.5">Subtareas Asociadas</th>
                      <th class="px-3 py-2.5 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-white/5 font-mono">
                    <tr
                      v-for="epic in selectedDev.epics"
                      :key="epic.id"
                      class="hover:bg-white/[0.02] transition-colors"
                    >
                      <td class="px-3 py-2.5 whitespace-nowrap">
                        <a
                          :href="epic.clickupUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="font-bold text-amber-400 hover:text-amber-300 hover:underline flex items-center gap-1"
                        >
                          #{{ epic.taskId }}
                          <ExternalLink class="h-3 w-3" />
                        </a>
                      </td>

                      <td class="px-3 py-2.5 font-sans font-semibold text-white">
                        {{ epic.name }}
                      </td>

                      <td class="px-3 py-2.5 whitespace-nowrap">
                        <span class="px-2 py-0.5 rounded text-[10px] font-bold border border-slate-700 bg-slate-800 text-slate-300">
                          {{ epic.statusRaw }}
                        </span>
                      </td>

                      <td class="px-3 py-2.5 whitespace-nowrap text-slate-300">
                        <span v-if="epic.isOrphanDeliverable" class="inline-flex items-center gap-1 text-emerald-400 text-[10px] font-bold">
                          0 subtareas en CSV (Medida en KPI)
                        </span>
                        <span v-else>
                          {{ epic.subtaskCount }} subtarea(s) vinculadas
                        </span>
                      </td>

                      <td class="px-3 py-2.5 text-right whitespace-nowrap">
                        <a
                          :href="epic.clickupUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/20 transition"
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

          <!-- Footer del Modal -->
          <div class="mt-4 pt-4 border-t border-white/10 flex items-center justify-between text-xs font-mono shrink-0">
            <span class="text-slate-500 flex items-center gap-1.5">
              <span>🔗</span> Conexión directa a ClickUp Workspace (ID: 90131576816)
            </span>
            <button
              type="button"
              class="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-mono font-bold text-white hover:bg-white/10 transition cursor-pointer"
              @click="closeDevModal"
            >
              Cerrar Detalle
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ================================================================== -->
    <!-- MODAL DE CONFIRMACIÓN: DESVINCULAR DESARROLLADOR DEL SPRINT        -->
    <!-- ================================================================== -->
    <Teleport to="body">
      <div
        v-if="isUnlinkModalOpen"
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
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
                  <span>Entregables a descontar:</span>
                  <span class="font-bold">{{ devToUnlink?.totalDeliverables || 0 }} tareas</span>
                </div>
                <div class="flex justify-between text-slate-400">
                  <span>HUs: {{ devToUnlink?.huCount || 0 }} · Bugs: {{ devToUnlink?.bugCount || 0 }} · Tareas: {{ devToUnlink?.taskCount || 0 }}</span>
                </div>
                <p class="text-[10px] text-slate-400 mt-1 pt-1 border-t border-rose-500/10">
                  ⚡ Las métricas, barras de avance y porcentajes del sprint se recalcularán al instante en 0 ms.
                </p>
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

    <!-- ================================================================== -->
    <!-- MODAL DE GESTIÓN: INTEGRANTES DESVINCULADOS DEL SPRINT             -->
    <!-- ================================================================== -->
    <Teleport to="body">
      <div
        v-if="isManageExcludedModalOpen"
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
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
                <span class="text-xs font-bold text-white capitalize">
                  {{ name.toLowerCase() === 'sin asignar' ? 'Tareas Sin Asignar' : name }}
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
