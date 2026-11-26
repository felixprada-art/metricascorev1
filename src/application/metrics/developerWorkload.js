/**
 * ============================================================================
 * Aplicación / Métricas: developerWorkload.js
 * Descripción:
 *   FUENTE ÚNICA DE VERDAD del reparto universal de filas por integrante
 *   para todos los desarrolladores y los 4 Squads (App Web, Backend,
 *   Blockchain y App Mobile):
 *     - Una fila con varios asignados cuenta para cada ejecutor; el Aprobador MR
 *       de una tarea co-asignada no cuenta como ejecutor.
 *     - Integrantes desvinculados del sprint se omiten.
 *     - Los nombres se unifican con el padrón de usuarios registrados.
 *     - Regla Universal de Jerarquía (Padres / Subtareas) · Hito #26.9-A:
 *         * `deliverableRows` incluye únicamente ítems ejecutables asignados a la persona
 *           (subtareas hijas y tareas directas). Las Épicas / Hitos / Milestones se
 *           descartan SIEMPRE (con o sin hijas) para que `Vista Activa` y
 *           `Todas las Columnas` den el mismo universo.
 *         * El `%` de avance por integrante es neto sobre flujo activo: `Pausado` y
 *           `Bloqueado` quedan fuera del denominador y se reportan como freno operativo
 *           (`buildDeveloperWorkloadSummary`).
 * ============================================================================
 */

import {
  isEpicMilestoneTask,
  isContainerEpicTask
} from '../../domain/schema/clickupStatusVocabulary.js'
import { normalizePersonName, splitAssignees } from '../../domain/entities/User.js'
import { summarizeDeliverableFlow } from './CoreAgileMetricsCalculatorPart1.js'

function pushUniqueRow(list, row) {
  if (!Array.isArray(list) || !row) return
  const rawId = String(row['Task ID'] || row.task_id || row.id || '').trim().toLowerCase()
  if (rawId) {
    const exists = list.some(
      (item) => String(item?.['Task ID'] || item?.task_id || item?.id || '').trim().toLowerCase() === rawId
    )
    if (exists) return
  } else if (list.includes(row)) {
    return
  }
  list.push(row)
}

/**
 * Reparte las filas del sprint en buckets por integrante construidos 100%
 * desde la columna `Assignee` de las filas reales del CSV.
 * PROHIBIDO cruzar, fusionar o inyectar registros de `usersStore`, `areasStore`,
 * `areas[].developers`, `epic_users_registry`, `user_roles` o `useAuthStore`.
 *
 * @param {Array<Object>} rows - Filas ya enriquecidas con `enrichRowsWithHierarchy`
 * @param {Object} ctx
 * @param {(name: string) => boolean} [ctx.isDeveloperExcluded] - true si fue desvinculado del sprint
 * @param {(name: string, userEntity?: Object|null) => {deliverableRows: Array, epicRows: Array}} ctx.getOrCreateBucket
 * @returns {void}
 */
export function distributeRowsToDevelopers(rows, ctx) {
  const isDeveloperExcluded =
    typeof ctx?.isDeveloperExcluded === 'function' ? ctx.isDeveloperExcluded : () => false
  const getOrCreateBucket = ctx?.getOrCreateBucket

  if (typeof getOrCreateBucket !== 'function') return

  const safeRows = Array.isArray(rows) ? rows : []
  const datasetApproverNorms = new Set()
  const soloAssignedDevNorms = new Set()

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue
    if (
      row.isForeignSquadTask === true ||
      row.isOfficialSprintTask === false ||
      row.incongruenceType === 'INFILTRACION_SQUAD_EXTERNO' ||
      row.incongruenceType === 'TAREA_ARCHIVADA'
    ) {
      continue
    }

    const rawApproverCell =
      row['Aprobador MR (users)'] || row['Aprobador MR'] || row['Aprobador'] || row.approver || ''
    for (const ap of splitAssignees(rawApproverCell)) {
      const normAp = normalizePersonName(ap)
      if (normAp && normAp !== 'sin asignar' && normAp !== 'sin responsable') {
        datasetApproverNorms.add(normAp)
      }
    }

    const isEpic =
      isEpicMilestoneTask(row) ||
      row.agileTaskType === 'Épica / Hito' ||
      row['Task Type'] === 'Épica / Hito'
    if (isEpic) continue

    const rawAssigneeSource =
      row.assigneeInherited === true
        ? ''
        : row['Assignee'] ??
        row['Assignees'] ??
        row.assignee ??
        row.assignees ??
        row.developer ??
        row.developers ??
        row.assignedTo ??
        (Array.isArray(row.allAssignees) && row.allAssignees.length > 0 ? row.allAssignees : null) ??
        row.primaryAssignee ??
        row['Personas asignadas'] ??
        row['Persona asignada'] ??
        row['Asignado a'] ??
        row['Asignado'] ??
        row['Responsable'] ??
        ''
    const assignees = splitAssignees(rawAssigneeSource).filter(
      (a) => a && a !== 'Sin asignar' && a !== 'Sin responsable'
    )
    if (assignees.length === 1) {
      const normSolo = normalizePersonName(assignees[0])
      if (normSolo) soloAssignedDevNorms.add(normSolo)
    }
  }

  const canonicalNameByNorm = new Map()

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue
    if (
      row.isForeignSquadTask === true ||
      row.isOfficialSprintTask === false ||
      row.incongruenceType === 'INFILTRACION_SQUAD_EXTERNO' ||
      row.incongruenceType === 'TAREA_ARCHIVADA'
    ) {
      continue
    }

    const isEpic =
      isEpicMilestoneTask(row) ||
      row.agileTaskType === 'Épica / Hito' ||
      row['Task Type'] === 'Épica / Hito'
    const isContainerEpic = isEpic && isContainerEpicTask(row)

    // Extraer 100% desde la columna Assignee de la fila real del CSV
    const rawAssigneeSource =
      row.assigneeInherited === true
        ? ''
        : row['Assignee'] ??
        row['Assignees'] ??
        row.assignee ??
        row.assignees ??
        row.developer ??
        row.developers ??
        row.assignedTo ??
        (Array.isArray(row.allAssignees) && row.allAssignees.length > 0 ? row.allAssignees : null) ??
        row.primaryAssignee ??
        row['Personas asignadas'] ??
        row['Persona asignada'] ??
        row['Asignado a'] ??
        row['Asignado'] ??
        row['Responsable'] ??
        ''
    const assignees = splitAssignees(rawAssigneeSource)

    // Aprobador MR oficial de la fila: no es ejecutor en tareas co-asignadas
    const rawApproverCell =
      row['Aprobador MR (users)'] || row['Aprobador MR'] || row['Aprobador'] || row.approver || ''
    const rowApprovers = splitAssignees(rawApproverCell)
      .map((a) => normalizePersonName(a))
      .filter((a) => a && a !== 'sin asignar')

    const namedAssignees = assignees.filter(
      (a) => a && a !== 'Sin asignar' && a !== 'Sin responsable'
    )
    const hasNonApproverExecutorOnRow =
      namedAssignees.length > 1 &&
      namedAssignees.some((candidate) => {
        const normCand = normalizePersonName(candidate)
        return (
          normCand &&
          !rowApprovers.includes(normCand) &&
          !(datasetApproverNorms.has(normCand) && !soloAssignedDevNorms.has(normCand))
        )
      })

    for (const devName of assignees) {
      // 1. Manejo de 'Sin asignar'
      if (!devName || devName === 'Sin asignar' || devName === 'Sin responsable') {
        if (isDeveloperExcluded('Sin asignar')) continue
        const bucket = getOrCreateBucket('Sin asignar', null)
        if (!isEpic) {
          pushUniqueRow(bucket.deliverableRows, row)
        }
        if (isContainerEpic) {
          pushUniqueRow(bucket.epicRows, row)
        }
        continue
      }

      // 2. El aprobador de una tarea co-asignada no es ejecutor
      const normDev = normalizePersonName(devName)
      if (!normDev || normDev === 'admin' || normDev === 'admin@epicapp.io') continue
      if (assignees.length > 1 && rowApprovers.includes(normDev)) continue
      if (
        assignees.length > 1 &&
        rowApprovers.length === 0 &&
        hasNonApproverExecutorOnRow &&
        datasetApproverNorms.has(normDev) &&
        !soloAssignedDevNorms.has(normDev)
      ) {
        continue
      }

      // 3. Integrantes desvinculados de este sprint
      if (isDeveloperExcluded(devName)) continue

      // 4. Unificación estrictamente por nombre normalizado dentro del propio CSV (0 cruce con stores)
      if (!canonicalNameByNorm.has(normDev)) {
        canonicalNameByNorm.set(normDev, devName)
      }

      const bucketName = canonicalNameByNorm.get(normDev)
      const bucket = getOrCreateBucket(bucketName, null)
      if (!isEpic) {
        pushUniqueRow(bucket.deliverableRows, row)
      }
      if (isContainerEpic) {
        pushUniqueRow(bucket.epicRows, row)
      }
    }
  }
}

/**
 * Entregables efectivos de un integrante: devuelve todos los ítems asignados
 * activos y oficiales del Sprint en el CSV (subtareas, tareas directas y Épicas / Hitos).
 * Si un integrante tiene 0 tareas oficiales en este Sprint (solo aparece en filas
 * fuera de sprint `isOfficialSprintTask === false` o archivadas, o únicamente como
 * dueño de una Épica Contenedora cuyas subtareas pertenecen a otros desarrolladores),
 * devuelve `[]` para no fabricar tarjetas de desarrolladores sin tareas en el Sprint.
 *
 * @param {{ deliverableRows: Array<Object> }} bucket
 * @param {{ allowIncongruentFallback?: boolean }} [options={}]
 * @returns {Array<Object>}
 */
export function resolveEffectiveDeliverables(bucket, options = {}) {
  const rows = (Array.isArray(bucket?.deliverableRows) ? bucket.deliverableRows : []).filter(
    (r) =>
      r &&
      !isEpicMilestoneTask(r) &&
      r.agileTaskType !== 'Épica / Hito' &&
      r['Task Type'] !== 'Épica / Hito'
  )
  const officialActive = rows.filter(
    (r) =>
      r.isForeignSquadTask !== true &&
      r.isOfficialSprintTask !== false &&
      r.incongruenceType !== 'INFILTRACION_SQUAD_EXTERNO' &&
      r.incongruenceType !== 'TAREA_ARCHIVADA'
  )
  const candidateRows =
    officialActive.length > 0
      ? officialActive
      : options?.allowIncongruentFallback === true
        ? rows.filter(
          (r) =>
            r.isForeignSquadTask !== true &&
            r.incongruenceType !== 'INFILTRACION_SQUAD_EXTERNO' &&
            r.incongruenceType !== 'TAREA_ARCHIVADA'
        )
        : []

  if (candidateRows.length === 0) return []

  const hasNonContainerDeliverable = candidateRows.some(
    (r) => !(isEpicMilestoneTask(r) && isContainerEpicTask(r))
  )
  const hasOwnLoggedMinutes = candidateRows.some(
    (r) => Number(r?.effectiveTimeLoggedMinutes ?? r?.timeLoggedMinutes ?? 0) > 0
  )

  if (!hasNonContainerDeliverable && !hasOwnLoggedMinutes) {
    return []
  }

  return candidateRows
}

const UNASSIGNED_BUCKET_NAME = 'Sin asignar'

/**
 * Calcula el avance activo neto de un desarrollador sobre su universo de entregables
 * (`sumaPesosActivos / activeDeliverablesCount`), excluyendo `Pausado` y `Bloqueado`
 * del denominador para homologarse 1:1 entre el Tablero Principal y el Resumen Ejecutivo.
 *
 * @param {Array<Object>} deliverables
 * @param {{ referenceDate?: Date }} [options={}]
 * @returns {{
 *   totalDeliverablesCount: number,
 *   activeDeliverablesCount: number,
 *   pausedCount: number,
 *   blockedCount: number,
 *   operationalBrakeCount: number,
 *   activePointsSum: number,
 *   activeProgressPct: number
 * }}
 */
export function computeDeveloperActiveProgress(deliverables = [], options = {}) {
  const flow = summarizeDeliverableFlow(deliverables, options)
  return {
    totalDeliverablesCount: flow.totalDeliverablesCount,
    activeDeliverablesCount: flow.activeDeliverablesCount,
    pausedCount: flow.pausedCount,
    blockedCount: flow.blockedCount,
    operationalBrakeCount: flow.operationalBrakeCount,
    activePointsSum: flow.weightedSum,
    activeProgressPct: flow.netProgressPercent,
  }
}

function buildDeveloperSummaryEntry(name, deliverables, options) {
  const flow = summarizeDeliverableFlow(deliverables, options)
  const counts = flow.countsByStatusKey
  const inCourseCount =
    counts['en progreso'] + counts['en revision'] + counts['pr aprobado'] + counts['listo para qa']
  return {
    name,
    count: flow.totalDeliverablesCount,
    totalDeliverablesCount: flow.totalDeliverablesCount,
    activeDeliverablesCount: flow.activeDeliverablesCount,
    progressPct: flow.netProgressPercent,
    approvedCount: counts.aprobado,
    inCourseCount,
    pausedCount: flow.pausedCount,
    blockedCount: flow.blockedCount,
    operationalBrakeCount: flow.operationalBrakeCount,
    overdueBlockedCount: flow.overdueBlockedCount,
  }
}

function compareDeveloperSummaryEntries(a, b) {
  if (b.count !== a.count) return b.count - a.count
  if (b.progressPct !== a.progressPct) return b.progressPct - a.progressPct
  return a.name.localeCompare(b.name)
}

/**
 * Resumen único por integrante (Hito #26.9-A): reparte con `distributeRowsToDevelopers`
 * (respetando la exclusión del Aprobador MR co-asignado) y calcula avance neto activo y
 * freno operativo con `summarizeDeliverableFlow`. Reutilizado por Tablero y Resumen Ejecutivo.
 *
 * @param {Array<Object>} rows - Filas del sprint (el reparto descarta Épicas/foráneas/archivadas)
 * @param {{ isDeveloperExcluded?: Function, referenceDate?: Date }} [options]
 * @returns {{ developers: Array<Object>, unassigned: Object|null, unassignedCount: number }}
 */
export function buildDeveloperWorkloadSummary(rows = [], options = {}) {
  const buckets = new Map()
  distributeRowsToDevelopers(Array.isArray(rows) ? rows : [], {
    isDeveloperExcluded: options?.isDeveloperExcluded,
    getOrCreateBucket: (name) => {
      if (!buckets.has(name)) {
        buckets.set(name, { name, deliverableRows: [], epicRows: [] })
      }
      return buckets.get(name)
    },
  })

  const developers = []
  let unassigned = null
  for (const bucket of buckets.values()) {
    const deliverables = resolveEffectiveDeliverables(bucket)
    if (deliverables.length === 0) continue
    const entry = buildDeveloperSummaryEntry(bucket.name, deliverables, options)
    if (bucket.name === UNASSIGNED_BUCKET_NAME) unassigned = entry
    else developers.push(entry)
  }

  developers.sort(compareDeveloperSummaryEntries)
  return {
    developers,
    unassigned,
    unassignedCount: unassigned ? unassigned.totalDeliverablesCount : 0,
  }
}
