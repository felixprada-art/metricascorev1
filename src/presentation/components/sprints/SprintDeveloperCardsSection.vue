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

import { ref, computed, watch, onMounted } from 'vue'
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
import { isEpicMilestoneTask } from '../../../domain/schema/clickupStatusVocabulary.js'
import { enrichRowsWithHierarchy } from '../../../domain/schema/taskHierarchy.js'
import {
  parseClickUpDate,
  stripOrdinalDateSuffixes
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
  distributeRowsToDevelopers,
  resolveEffectiveDeliverables
} from '../../../application/metrics/developerWorkload.js'
import {
  capitalizePersonName,
  isTimeLoggedActiveForContext,
  parseClickUpTimeLoggedMinutes,
  buildParentChildHoursIndex,
  resolveConsolidatedTaskMinutes,
  formatMinutesAsHoursMinutes,
  evaluateHomologatedStatus,
  classifyHumanizedTaskType,
  AGILE_TASK_TYPE_OPTIONS,
  buildDirectClickUpUrl
} from '../../../application/metrics/bentoSprintAnalytics.js'
import { extractAppVersions } from '../../../infrastructure/csv/CsvIngestionAdapter.js'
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
  }
})

const usersStore = useUsersStore()

const selectedDev = ref(null)
const modalSearch = ref('')
const selectedStatus = ref('ALL')
const selectedType = ref('ALL')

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

// Exclusivamente activo para App Web (oculto al 100% en Backend, Blockchain y App Mobile)
const isTimeLoggedMode = computed(() =>
  isTimeLoggedActiveForContext({
    squadName: props.squadLabel,
    productId: props.productId,
    sprintName: props.sprintName,
    rows: props.rows
  })
)

watch(
  () => [props.sprintId, props.rows],
  () => {
    selectedDev.value = null
    modalSearch.value = ''
    selectedStatus.value = 'ALL'
    selectedType.value = 'ALL'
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

onMounted(() => {
  purgeLegacyOrderKeys()
})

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
  if (!name || name === 'Sin asignar' || name === 'Sin responsable') {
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
  if (!name || name === 'Sin asignar' || name === 'Sin responsable') return '?'
  const parts = name.split(/\s+/).filter(Boolean)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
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
      color: '#22C55E',
      textClass: 'text-emerald-400',
      badgeClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
      iconBox: '🟩',
      iconType: 'box'
    }
  }

  if (canonical === 'listo para qa' || canonical === 'en qa') {
    return {
      key: 'listo_para_qa',
      canonical: 'listo para qa',
      label: 'Listo para QA',
      upperLabel: 'LISTO PARA QA',
      progressPct: 90,
      isApproved: false,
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
      hasCheck: false,
      color: '#00E5FF',
      textClass: 'text-cyan-400',
      badgeClass: 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300',
      iconBox: '🟦',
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
      color: '#F97316',
      textClass: 'text-orange-400',
      badgeClass: 'border-orange-500/40 bg-orange-500/10 text-orange-300',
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
      textClass: 'text-amber-400',
      badgeClass: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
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
      color: '#38BDF8',
      textClass: 'text-sky-400',
      badgeClass: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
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
      color: '#FB7185',
      textClass: 'text-rose-400',
      badgeClass: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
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
      color: '#EF4444',
      textClass: 'text-rose-400',
      badgeClass: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
      iconBox: '🟥',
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
    color: '#94A3B8',
    textClass: 'text-slate-300',
    badgeClass: 'border-slate-600/40 bg-slate-800/40 text-slate-300',
    iconBox: '⬜',
    iconType: 'box'
  }
}

function parseDate(val) {
  if (!val) return null
  return parseClickUpDate(stripOrdinalDateSuffixes(val))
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

const processedData = computed(() => {
  const rawActiveRows = Array.isArray(props.rows) ? props.rows : []
  const rawUniverseRows =
    Array.isArray(props.allRows) && props.allRows.length > 0 ? props.allRows : rawActiveRows

  const sourceRows = enrichRowsWithHierarchy(rawActiveRows, {
    targetSprintName: props.sprintName
  })

  // Índice universal padre/hijas para nombres, URLs y consolidación de horas sin doble conteo
  const hoursIndex = buildParentChildHoursIndex(rawUniverseRows)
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
  const registeredUsers = Array.isArray(usersStore.users) ? usersStore.users : []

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

  if (targetSprintName) {
    for (const u of registeredUsers) {
      if (props.squadLabel && !isUserInSquad(u, props.squadLabel)) {
        continue
      }
      if (sourceRows.length > 0 && approverNamesSet.has(normalizePersonName(u.name))) {
        continue
      }
      const isAssigned =
        isUserAssignedToSprint(u, targetSprintName) ||
        (props.sprintName && isUserAssignedToSprint(u, props.sprintName))

      if (
        isAssigned &&
        !usersStore.isDeveloperExcludedFromSprint(u.name, targetSprintName, props.sprintId)
      ) {
        getOrCreateDevBucket(u.name, u)
      }
    }
  }

  distributeRowsToDevelopers(sourceRows, {
    registeredUserMap,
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

  const developersBuilt = Array.from(devBuckets.values()).map((bucket) => {
    const rawBucketName = bucket.name
    const isUnassigned = rawBucketName === 'Sin asignar' || rawBucketName === 'Sin responsable'
    const displayName = isUnassigned
      ? 'Sin responsable'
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

    const effectiveDeliverables = resolveEffectiveDeliverables(bucket)

    const enrichedDeliverables = effectiveDeliverables.map((r) => {
      const flowState = resolveTaskFlowState(r['Status'] || r.status)
      sumProgressPct += flowState.progressPct
      if (flowState.isApproved) {
        aprobadasCount += 1
      } else {
        enCursoCount += 1
      }

      // Nomenclatura Agile Estándar universal
      const agileType = classifyHumanizedTaskType(r)
      const typeLabel = agileType.label
      if (agileType.key === 'user_stories') {
        huCount += 1
      } else if (agileType.key === 'milestones') {
        epicMilestoneCount += 1
      } else if (agileType.key === 'bugs') {
        bugCount += 1
      } else {
        taskCount += 1
      }

      stateCounter.set(flowState.key, {
        ...flowState,
        count: (stateCounter.get(flowState.key)?.count || 0) + 1
      })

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
      const versionLabel = r.versionLabel || versionData.versionLabel || null

      const startDateObj = parseDate(r['Start Date'] || r['Date Created'] || r.startDate)
      const endDateObj = parseDate(
        r['Fecha de Fin (DES) (date)'] ||
          r['Fecha de Fin (DES)'] ||
          r['Date Done'] ||
          r['Date Closed'] ||
          r['Due Date'] ||
          r.endDate
      )

      const cycleDays = calculateDaysBetween(startDateObj, endDateObj)
      if (cycleDays !== null) {
        cycleDurations.push(cycleDays)
      }

      // Consolidación universal de horas en App Web sin pérdida ni doble conteo
      let taskMinutes = 0
      let hoursBrokenDownInChildren = false
      if (isTimeLoggedMode.value) {
        const ownRawMinutes =
          parseClickUpTimeLoggedMinutes(r['Time Logged']) ||
          parseClickUpTimeLoggedMinutes(r['Time Logged Rolled Up'])

        taskMinutes = resolveConsolidatedTaskMinutes(r, hoursIndex)

        if (ownRawMinutes > 0 && taskMinutes === 0 && childCountInCsv > 0) {
          hoursBrokenDownInChildren = true
        }

        // Si esta subtarea tiene 0h pero su tarea/épica padre está sin asignar y concentra las horas,
        // heredar la fracción correspondiente sin duplicar horas.
        if (taskMinutes === 0 && parentId && parentRow) {
          const parentAssignees = splitAssignees(
            parentRow['Assignee'] || parentRow.assignee || parentRow['Personas asignadas']
          )
          const parentIsUnassigned =
            parentAssignees.length === 0 ||
            (parentAssignees.length === 1 && parentAssignees[0] === 'Sin asignar')
          const parentMins = hoursIndex.parentMinutesById.get(parentId) || 0
          const siblingsSum = hoursIndex.childMinutesSumByParent.get(parentId) || 0

          if (parentIsUnassigned && parentMins > 0 && siblingsSum === 0) {
            const assignedSiblings = (childrenByParentId.get(parentId) || []).filter((sib) => {
              const sa = splitAssignees(sib['Assignee'] || sib.assignee || '')
              return !(sa.length === 0 || (sa.length === 1 && sa[0] === 'Sin asignar'))
            })
            if (assignedSiblings.length > 0) {
              taskMinutes = parentMins / assignedSiblings.length
            }
          }
        }

        // Acreditar al total del desarrollador respetando co-asignación de ejecutores
        const rowAssignees = splitAssignees(r['Assignee'] || r.assignee || r['Personas asignadas'])
        const rawApproverCell =
          r['Aprobador MR (users)'] || r['Aprobador MR'] || r['Aprobador'] || r.approver || ''
        const rowApprovers = splitAssignees(rawApproverCell)
          .map((a) => normalizePersonName(a))
          .filter((a) => a && a !== 'sin asignar')
        const activeExecutors =
          rowAssignees.length > 1
            ? rowAssignees.filter((a) => !rowApprovers.includes(normalizePersonName(a)))
            : rowAssignees
        const shareDivisor = Math.max(1, activeExecutors.filter((a) => a && a !== 'Sin asignar').length)

        devTotalMinutes += isUnassigned ? taskMinutes : taskMinutes / shareDivisor
      }

      const complexityRaw = String(
        r['Complejidad (drop down)'] || r['Complejidad'] || r.complexity || ''
      ).trim()
      let cleanComplexity = '—'
      if (/alta|critica|crítica/i.test(complexityRaw)) cleanComplexity = 'Alta'
      else if (/media/i.test(complexityRaw)) cleanComplexity = 'Media'
      else if (/baja/i.test(complexityRaw)) cleanComplexity = 'Baja'

      const rawApprover = String(r['Aprobador MR (users)'] || r.approver || '').trim()
      const cleanApprover =
        rawApprover && rawApprover !== '—' && rawApprover !== '[]'
          ? capitalizePersonName(rawApprover) || rawApprover
          : '—'

      return {
        id: taskId || `task-${Math.random().toString(36).slice(2, 7)}`,
        taskId: taskId || '—',
        name: String(r['Task Name'] || r.task_name || r.name || 'Tarea sin título').trim(),
        type: typeLabel,
        versionLabel,
        parentId: parentId || '',
        parentEpicName: parentBadgeName || '',
        parentUrl,
        isContainerWithSubtasks: childCountInCsv > 0,
        childCountInCsv,
        statusRaw: r['Status'] || r.status || 'Por Hacer',
        flowState,
        progressPct: flowState.progressPct,
        complexity: cleanComplexity,
        approver: cleanApprover,
        startDateFormatted: formatDate(startDateObj),
        endDateFormatted: formatDate(endDateObj),
        cycleDays,
        taskMinutes,
        hoursBrokenDownInChildren,
        taskHoursFormatted: isTimeLoggedMode.value
          ? formatMinutesAsHoursMinutes(taskMinutes)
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

    // Escala Oficial Unificada de Avance Ponderado (idéntica a KPIs y Ritmo por Persona)
    const percentage =
      totalDeliverables > 0 ? Math.round(sumProgressPct / totalDeliverables) : 0

    const avgDays =
      cycleDurations.length > 0
        ? Math.round(
            (cycleDurations.reduce((acc, cur) => acc + cur, 0) / cycleDurations.length) * 10
          ) / 10
        : null

    const canonicalOrder = [
      'aprobado',
      'listo_para_qa',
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
      .map((st) => ({
        ...st,
        pct: totalDeliverables > 0 ? Math.round((st.count / totalDeliverables) * 100) : 0
      }))

    const userEntity = bucket.userEntity || null
    const avatarUrl = userEntity?.avatarUrl || ''
    const role = userEntity?.role || ''
    const areaName = userEntity?.areaName || ''

    return {
      id: rawBucketName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      rawBucketName,
      name: displayName,
      avatarUrl,
      role,
      areaName,
      isUnassigned,
      isApprover: approverNamesSet.has(normalizePersonName(rawBucketName)),
      avatarColor: getAvatarColorClass(displayName),
      initials: getInitials(displayName),
      sinTerminarCount: enCursoCount,
      terminadoCount: aprobadasCount,
      totalDeliverables,
      percentage,
      huCount,
      epicMilestoneCount,
      bugCount,
      taskCount,
      epicCount: enrichedEpics.length,
      avgDays,
      totalMinutes: devTotalMinutes,
      totalHoursFormatted: isTimeLoggedMode.value
        ? formatMinutesAsHoursMinutes(devTotalMinutes)
        : null,
      activeStates,
      deliverables: enrichedDeliverables,
      epics: enrichedEpics,
      incongruentTasks: allIncongruentForDev,
      incongruentCount: allIncongruentForDev.length
    }
  })

  const sortedList = [...developersBuilt].sort((a, b) =>
    compareDevelopersByWorkload(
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
  )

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

  const baseList = sortedList.map((d) => ({
    ...d,
    totalTasks: d.totalDeliverables,
    workloadSharePct: d.isUnassigned
      ? 0
      : computeWorkloadSharePct(d.totalDeliverables, totalTeamAssignedTasks),
    workloadBarFillPct: d.isUnassigned
      ? 0
      : computeWorkloadBarFillPct(d.totalDeliverables, maxDeveloperTasks)
  }))

  return {
    developers: baseList,
    maxDeveloperTasks,
    totalTeamAssignedTasks,
    chartDevelopers: baseList,
    maxDeliverables,
    totalSprintDeliverables,
    totalSprintEpics
  }
})

const developers = computed(() => processedData.value.developers)
const maxDeveloperTasks = computed(() => processedData.value.maxDeveloperTasks || 1)

function isAlertDev(dev) {
  return isUnassignedAlert({ isUnassigned: dev?.isUnassigned, total: dev?.totalDeliverables })
}

function barHeightPct(dev) {
  return resolveBarHeightPct(
    { isUnassigned: dev?.isUnassigned, total: dev?.totalDeliverables },
    maxDeveloperTasks.value
  )
}
const chartDevelopers = computed(() => processedData.value.chartDevelopers)

function openDevModal(dev, preFilter = null) {
  selectedDev.value = dev
  modalSearch.value = ''
  selectedStatus.value = preFilter?.status ? String(preFilter.status) : 'ALL'
  selectedType.value = preFilter?.type ? String(preFilter.type) : 'ALL'
}

function resetDevModalFilters() {
  modalSearch.value = ''
  selectedStatus.value = 'ALL'
  selectedType.value = 'ALL'
}

function closeDevModal() {
  selectedDev.value = null
}

// Opciones de estado dinámicas extraídas del pool completo de tareas asignadas al desarrollador
const modalStatusOptions = computed(() => {
  if (!selectedDev.value) return []
  const list = selectedDev.value.deliverables || []
  const map = new Map()
  for (const item of list) {
    const label = item.flowState?.label || item.statusRaw || 'Por Hacer'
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
    Boolean(modalSearch.value.trim())
  )
})

const modalFilteredDeliverables = computed(() => {
  if (!selectedDev.value) return []
  const list = selectedDev.value.deliverables || []
  const q = modalSearch.value.trim().toLowerCase()
  const normStatus = String(selectedStatus.value || 'ALL').toLowerCase().trim()
  const normType = String(selectedType.value || 'ALL').toLowerCase().trim()

  return list.filter((item) => {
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
            100% data real del CSV · Escala oficial ponderada · Orden descendente por carga ("Sin responsable" al final)
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2 text-xs font-mono text-slate-400">
        <button
          v-if="excludedDevelopersList.length > 0"
          type="button"
          class="cursor-pointer px-2.5 py-1 rounded-full border border-amber-400/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 font-bold"
          @click="isManageExcludedModalOpen = true"
        >
          {{ excludedDevelopersList.length }} desvinculado(s)
        </button>
        <span class="px-2.5 py-1 rounded-full border border-white/10 bg-white/5 text-slate-300">
          {{ developers.length }} integrantes
        </span>
      </div>
    </div>

    <div
      v-if="developers.length === 0"
      class="rounded-2xl border border-white/10 bg-[#161820]/80 p-8 text-center text-xs font-mono text-slate-400"
    >
      Sin desarrolladores vinculados a este Sprint. Asigna usuarios desde el módulo de Usuarios o sube el CSV del Sprint para calcular la Carga de Trabajo por Desarrollador.
    </div>

    <!-- GRID DE TARJETAS -->
    <div v-else class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
      <!-- TARJETA 1 (TOP-LEFT): GRÁFICO "Carga de trabajo" -->
      <article
        class="col-span-1 sm:col-span-2 md:col-span-3 lg:col-span-4 xl:col-span-4 rounded-2xl border border-white/10 bg-[#171a22]/95 p-4 sm:p-5 flex flex-col justify-between shadow-xl backdrop-blur-xl transition hover:border-white/20 select-none min-h-[300px]"
      >
        <div>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="text-base sm:text-lg font-bold text-white tracking-tight">
              Carga de Trabajo por Desarrollador
            </h4>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 font-semibold">
              Distribución de Carga (%)
            </span>
          </div>
          <p class="text-[11px] font-mono text-slate-400 mt-1">
            Mide la distribución de carga operativa del sprint por desarrollador (ordenada de mayor a menor volumen de ítems asignados).
          </p>
        </div>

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
            <div class="relative flex-1 w-full min-h-0 mt-10">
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

              <div
                v-else
                class="absolute left-1/2 -translate-x-1/2 flex flex-col items-center leading-none whitespace-nowrap select-none"
                :style="{ bottom: `calc(${barHeightPct(dev)}% + 6px)` }"
              >
                <span
                  class="text-[10px] sm:text-[11px] font-mono font-bold transition-colors"
                  :class="(dev?.workloadSharePct || 0) > 0 ? 'text-emerald-400 group-hover/bar:text-emerald-300' : 'text-slate-500'"
                >
                  {{ dev?.workloadSharePct || 0 }}%
                </span>
              </div>

              <div
                class="absolute bottom-0 left-1/2 -translate-x-1/2 w-2.5 sm:w-3.5 rounded-full overflow-hidden flex flex-col justify-end transition-all duration-500 group-hover/bar:ring-2"
                :class="
                  isAlertDev(dev)
                    ? 'bg-amber-500/15 border border-dashed border-amber-400/60 group-hover/bar:ring-amber-400/50'
                    : 'bg-[#323642] group-hover/bar:ring-emerald-400/50'
                "
                :style="{ height: `${barHeightPct(dev)}%` }"
              >
                <div
                  v-if="!isAlertDev(dev)"
                  class="w-full bg-[#22C55E] rounded-full transition-all duration-500"
                  :style="{ height: `${dev.workloadBarFillPct}%` }"
                />
              </div>
            </div>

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

            <div
              class="pointer-events-none absolute bottom-full mb-2 hidden group-hover/bar:flex flex-col z-30 w-56 rounded-xl border border-emerald-500/40 bg-[#12151c]/95 p-2.5 shadow-2xl backdrop-blur-xl text-left"
            >
              <div class="flex items-center gap-2 border-b border-white/10 pb-1 mb-1">
                <div class="h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold border" :class="dev.avatarColor">
                  <Users v-if="dev.isUnassigned" class="h-3 w-3" />
                  <span v-else>{{ dev.initials }}</span>
                </div>
                <span class="text-xs font-bold text-white truncate">{{ dev.name }}</span>
              </div>
              <div class="flex justify-between text-[10px] font-mono py-0.5">
                <span class="text-slate-400">Total asignadas:</span>
                <span class="text-white font-bold">{{ dev.totalDeliverables }}</span>
              </div>
              <div v-if="!dev.isUnassigned" class="flex justify-between text-[10px] font-mono py-0.5">
                <span class="text-emerald-400">% Carga equipo:</span>
                <span class="text-emerald-300 font-bold">{{ dev.workloadSharePct }}%</span>
              </div>
              <div class="flex justify-between text-[10px] font-mono py-0.5">
                <span class="text-emerald-400">Aprobadas (100%):</span>
                <span class="text-emerald-400 font-bold">{{ dev.terminadoCount }}</span>
              </div>
              <div class="flex justify-between text-[10px] font-mono py-0.5">
                <span class="text-slate-400">En curso / Pend.:</span>
                <span class="text-slate-300 font-bold">{{ dev.sinTerminarCount }}</span>
              </div>
              <div v-if="isTimeLoggedMode" class="flex justify-between text-[10px] font-mono py-0.5">
                <span class="text-[#00E5FF]">⏱ Horas invertidas:</span>
                <span class="text-[#00E5FF] font-bold">{{ dev.totalHoursFormatted }}</span>
              </div>
              <div class="flex justify-between text-[10px] font-mono py-0.5 border-t border-white/5 mt-1 pt-1">
                <span class="text-emerald-400 font-semibold">Avance Ponderado:</span>
                <span class="text-emerald-300 font-bold">{{ dev.percentage }}%</span>
              </div>
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between text-[11px] font-mono text-slate-400 border-t border-white/5 pt-2.5 mt-auto gap-2">
          <div class="flex items-center gap-4">
            <span class="flex items-center gap-1.5 text-emerald-400 font-semibold">
              <span class="h-2.5 w-2.5 rounded-full bg-[#22C55E]" /> Verde: % de Carga sobre el Equipo
            </span>
            <span class="flex items-center gap-1.5 text-slate-300">
              <span class="h-2.5 w-2.5 rounded-full bg-[#323642]" /> Gris: Capacidad Máxima de Referencia
            </span>
          </div>
          <span class="text-[10px] text-slate-500 hidden sm:inline">
            Clic en cualquier columna para ver su auditoría
          </span>
        </div>
      </article>

      <!-- TARJETAS INDIVIDUALES POR DESARROLLADOR -->
      <article
        v-for="dev in (developers || [])"
        :key="dev?.id"
        role="button"
        tabindex="0"
        @click="openDevModal(dev)"
        @keydown.enter="openDevModal(dev)"
        class="group rounded-2xl border p-4 sm:p-5 flex flex-col justify-between shadow-xl backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl cursor-pointer select-none"
        :class="[
          isAlertDev(dev)
            ? 'bg-amber-950/10 border-amber-500/40 hover:border-amber-400/60'
            : 'bg-[#171a22]/95 border-white/10 hover:border-white/20'
        ]"
      >
        <div>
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
                <p class="text-[10.5px] font-mono text-slate-400 truncate mt-0.5">
                  {{ dev?.huCount || 0 }} Hist. · {{ dev?.epicMilestoneCount || 0 }} Ép. · {{ dev?.taskCount || 0 }} Tareas · {{ dev?.bugCount || 0 }} Bugs
                </p>
                <!-- Regla exclusiva de horas en App Web -->
                <p
                  v-if="isTimeLoggedMode && dev?.totalHoursFormatted"
                  class="text-[11px] font-mono font-bold text-[#00E5FF] mt-1 inline-flex items-center gap-1"
                >
                  <Clock class="h-3 w-3 shrink-0" />
                  <span>⏱ {{ dev.totalHoursFormatted }}</span>
                </p>
              </div>
            </div>

            <div class="flex items-center gap-1.5 shrink-0 opacity-70 group-hover:opacity-100 transition-opacity">
              <button
                type="button"
                class="p-1 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                :title="dev?.isUnassigned ? 'Desvincular tareas sin responsable del Sprint' : 'Desvincular del Sprint'"
                @click.stop="promptUnlinkDev(dev)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div class="flex items-center justify-between py-2 border-y border-white/5 my-2.5">
            <div class="text-left">
              <div class="text-2xl font-bold font-mono text-white leading-tight">
                {{ dev?.sinTerminarCount || 0 }}
              </div>
              <div class="text-[10px] font-mono text-slate-400">
                En curso / Pend.
              </div>
            </div>

            <div class="text-left">
              <div class="text-2xl font-bold font-mono text-emerald-400 leading-tight">
                {{ dev?.terminadoCount || 0 }}
              </div>
              <div class="text-[10px] font-mono text-slate-400">
                Aprobadas
              </div>
            </div>

            <div class="relative flex items-center justify-center h-12 w-12 shrink-0 group/donut cursor-pointer">
              <svg class="h-12 w-12 -rotate-90" viewBox="0 0 54 54">
                <circle cx="27" cy="27" r="21" stroke="#272a34" stroke-width="4.5" fill="none" />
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

              <div
                class="pointer-events-none absolute bottom-full right-0 mb-2 hidden group-hover/donut:flex flex-col z-30 w-64 rounded-xl border border-emerald-500/40 bg-[#12151c]/95 p-3 shadow-2xl backdrop-blur-xl text-left"
              >
                <div class="flex items-center justify-between border-b border-white/10 pb-1.5 mb-1.5">
                  <span class="text-xs font-bold text-emerald-400 font-sans flex items-center gap-1.5">
                    <span class="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                    Escala Oficial Ponderada
                  </span>
                  <span class="text-[10px] font-mono text-emerald-300 font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30">
                    {{ dev?.percentage || 0 }}%
                  </span>
                </div>
                <p class="text-[10.5px] text-slate-200 font-sans leading-relaxed">
                  <strong>Aprobado:</strong> 100% · <strong>Listo QA:</strong> 90% · <strong>PR Aprobado:</strong> 70% · <strong>En Revisión:</strong> 50% · <strong>En Progreso:</strong> 25% · <strong>Pend./Bloq./Rech.:</strong> 0%.
                </p>
              </div>
            </div>
          </div>

          <div class="h-1.5 w-full rounded-full bg-[#272a34] overflow-hidden flex my-2.5">
            <div
              v-for="st in (dev?.activeStates || [])"
              :key="st?.key"
              class="h-full transition-all duration-300"
              :style="{ width: `${st?.pct || 0}%`, backgroundColor: st?.color }"
              :title="`${st?.label}: ${st?.count} (${st?.pct}%)`"
            />
          </div>

          <!-- Filas de estado clicables para abrir el modal pre-filtrado en ese estado -->
          <div class="space-y-1 pt-1 text-xs font-mono">
            <button
              v-for="st in (dev?.activeStates || [])"
              :key="`list-${st?.key}`"
              type="button"
              class="w-full flex items-center justify-between rounded-md px-1.5 py-0.5 -mx-1.5 text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer text-left"
              :title="`Filtrar ${st?.label} (${st?.count}) en el modal`"
              @click.stop="openDevModal(dev, { status: st?.label })"
            >
              <div class="flex items-center gap-1.5 truncate">
                <span class="text-slate-500 font-bold text-[10px]">›</span>
                <span v-if="st?.iconType === 'flask'" class="text-teal-400 shrink-0">
                  <FlaskConical class="h-3 w-3 inline-block" />
                </span>
                <span v-else-if="st?.iconBox" class="text-xs shrink-0">{{ st.iconBox }}</span>
                <span class="truncate text-[11px]">
                  {{ st?.upperLabel }} {{ st?.hasCheck ? '✓' : '' }}
                </span>
              </div>
              <span class="font-bold text-slate-300 text-[11px] shrink-0">
                ({{ st?.count || 0 }})
              </span>
            </button>

            <button
              v-if="(dev?.bugCount || 0) > 0"
              type="button"
              class="w-full flex items-center justify-between rounded-md px-1.5 py-0.5 -mx-1.5 text-rose-300 hover:text-rose-200 hover:bg-rose-500/10 transition-colors cursor-pointer text-left"
              title="Filtrar Bug / Error en el modal"
              @click.stop="openDevModal(dev, { type: 'Bug / Error' })"
            >
              <div class="flex items-center gap-1.5 truncate">
                <span class="text-rose-400 font-bold text-[10px]">›</span>
                <span class="text-xs shrink-0">🐞</span>
                <span class="truncate text-[11px]">BUG / ERROR</span>
              </div>
              <span class="font-bold text-rose-300 text-[11px] shrink-0">
                ({{ dev?.bugCount || 0 }})
              </span>
            </button>

            <div
              v-if="(dev?.epicCount || 0) > 0"
              class="pt-1.5 mt-1.5 border-t border-white/5 flex items-center justify-between text-[10px] text-amber-400/90 font-mono"
            >
              <span class="flex items-center gap-1 truncate">📁 Épicas con subtareas:</span>
              <span class="font-bold shrink-0">{{ dev.epicCount }}</span>
            </div>
          </div>

          <div v-if="(dev?.incongruentCount || 0) > 0" class="mt-3 pt-2.5 border-t border-amber-500/20">
            <button
              type="button"
              @click.stop="toggleDevIncongruences(dev.name)"
              class="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-[11px] font-mono font-bold transition-all cursor-pointer"
            >
              <div class="flex items-center gap-1.5 truncate">
                <span class="text-amber-400">⚠️</span>
                <span class="truncate">{{ dev.incongruentCount }} Inconclusa(s) / Otro Ciclo</span>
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
                    :href="buildDirectClickUpUrl(incTask['Task ID'] || incTask.taskId)"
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
          <span>Clic para ver tareas ({{ dev?.totalDeliverables || 0 }})</span>
          <span class="text-emerald-400 group-hover:translate-x-0.5 transition-transform">↗</span>
        </div>
      </article>
    </div>

    <!-- ====================================================================== -->
    <!-- MODAL DE AUDITORÍA DETALLADA DEL DESARROLLADOR (`z-[9999]`, `max-w-6xl`)-->
    <!-- ====================================================================== -->
    <Teleport to="body">
      <div
        v-if="selectedDev"
        class="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-5 bg-black/85 backdrop-blur-md overflow-y-auto"
        @click.self="closeDevModal"
      >
        <div
          class="w-[95vw] max-w-6xl rounded-2xl border border-white/15 bg-[#111827] p-4 sm:p-6 shadow-[0_0_70px_rgba(0,0,0,0.95)] relative text-left my-4 max-h-[92vh] flex flex-col overflow-hidden"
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
                class="flex h-12 w-12 items-center justify-center rounded-2xl text-base font-bold font-mono border relative overflow-hidden shrink-0"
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
              <div class="min-w-0">
                <h3 class="text-lg sm:text-xl font-bold text-white flex items-center gap-2.5 flex-wrap">
                  <span>{{ selectedDev.name }}</span>
                  <span class="text-xs font-mono font-semibold px-2.5 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
                    {{ selectedDev.percentage }}% Avance Oficial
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
                class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-[#00E5FF]/50 bg-[#00E5FF]/15 text-[#00E5FF] font-bold shadow-[0_0_12px_rgba(0,229,255,0.2)]"
              >
                ⏱ Horas invertidas: {{ selectedDev.totalHoursFormatted || '0h 0m' }}
              </span>
            </div>
          </div>

          <!-- Controles Globales Reparados: Búsqueda + Select Estado + Select Tipo Agile -->
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-2.5 mb-3 shrink-0">
            <div class="relative flex-1 max-w-md">
              <Search class="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                v-model="modalSearch"
                type="text"
                placeholder="Buscar por ID (#), nombre, estado, tipo o épica padre..."
                class="w-full pl-9 pr-3 py-2 rounded-xl border border-white/10 bg-[#0B0F17] text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-[#00E5FF]"
              />
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <select
                v-model="selectedStatus"
                class="rounded-xl border border-white/15 bg-[#0B0F17] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#00E5FF] cursor-pointer"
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
                class="rounded-xl border border-white/15 bg-[#0B0F17] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#00E5FF] cursor-pointer"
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
                class="inline-flex items-center gap-1.5 rounded-xl border border-[#00E5FF]/50 bg-[#00E5FF]/15 px-3 py-2 text-xs font-mono font-bold text-[#00E5FF] hover:bg-[#00E5FF]/25 transition cursor-pointer"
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
                  <span class="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] text-[#00E5FF]">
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
                  class="inline-flex items-center gap-1.5 rounded-lg border border-[#00E5FF]/40 bg-[#00E5FF]/15 px-3 py-1.5 text-xs font-bold text-[#00E5FF] hover:bg-[#00E5FF]/25 transition cursor-pointer"
                  @click="resetDevModalFilters"
                >
                  Ver todas ({{ selectedDev.deliverables.length }})
                </button>
              </div>

              <div v-else class="overflow-x-auto rounded-xl border border-white/10 bg-[#0B0F17]">
                <table class="w-full table-fixed text-left text-xs border-collapse">
                  <thead class="bg-[#161c2c] text-[10px] font-mono uppercase text-slate-400 border-b border-white/10">
                    <tr>
                      <th class="w-[10%] px-2.5 py-2.5">ID</th>
                      <th class="w-[14%] px-2 py-2.5">Tipo Agile</th>
                      <th class="w-[27%] px-2.5 py-2.5">Tarea / Relación Padre</th>
                      <th class="w-[15%] px-2 py-2.5">Estado · Avance</th>
                      <th class="w-[13%] px-2 py-2.5">Complej. / MR</th>
                      <th class="w-[12%] px-2 py-2.5">
                        {{ isTimeLoggedMode ? 'Días / Horas' : 'Fechas / Días' }}
                      </th>
                      <th class="w-[9%] px-2.5 py-2.5 text-right">CLICKUP</th>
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
                        <div class="text-slate-200 truncate">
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
                        <div class="text-[10px] text-slate-400 truncate" :title="item.approver">
                          {{ item.approver }}
                        </div>
                      </td>

                      <!-- 6. Fechas / Días + Horas Activas (Solo App Web) -->
                      <td class="px-2 py-2.5 text-[10.5px] text-slate-300 min-w-0">
                        <div class="truncate" :title="`${item.startDateFormatted} → ${item.endDateFormatted}`">
                          {{ item.startDateFormatted }} → {{ item.endDateFormatted }}
                        </div>
                        <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span class="text-slate-400">
                            {{ item.cycleDays !== null ? `${item.cycleDays}d` : '—' }}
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

              <div class="overflow-x-auto rounded-xl border border-amber-500/30 bg-[#0B0F17]">
                <table class="w-full table-fixed text-left text-xs border-collapse">
                  <thead class="bg-black/40 text-[10px] font-mono uppercase text-amber-300/80 border-b border-amber-500/20">
                    <tr>
                      <th class="w-[14%] px-3 py-2.5">ID ClickUp</th>
                      <th class="w-[42%] px-3 py-2.5">Nombre de la Épica / Hito</th>
                      <th class="w-[18%] px-3 py-2.5">Estado · Avance</th>
                      <th class="w-[16%] px-3 py-2.5">Subtareas Hijas</th>
                      <th class="w-[10%] px-3 py-2.5 text-right">CLICKUP</th>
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
                  {{ name.toLowerCase() === 'sin asignar' ? 'Sin responsable' : capitalizePersonName(name) || name }}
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
