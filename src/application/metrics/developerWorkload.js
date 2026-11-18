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
 *     - Regla Universal de Jerarquía (Padres / Subtareas):
 *         * `deliverableRows` incluye TODOS los ítems asignados a la persona
 *           (subtareas hijas, tareas directas y Épicas / Hitos / Milestones),
 *           para que nunca se oculte el estado real (`PR Aprobado`, `En Progreso`,
 *           etc.) de una Épica asignada.
 *         * `epicRows` incluye ÚNICAMENTE Épicas contenedoras que posean
 *           subtareas hijas reales en el CSV (`isContainerEpicTask(row)`), de
 *           modo que una Épica sin subtareas hijas se muestre solo en la tabla
 *           principal y jamás se duplique en la tabla secundaria inferior.
 * ============================================================================
 */

import {
  isEpicMilestoneTask,
  isContainerEpicTask
} from '../../domain/schema/clickupStatusVocabulary.js'
import { normalizePersonName, splitAssignees } from '../../domain/entities/User.js'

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
 * Reparte las filas del sprint en buckets por integrante.
 *
 * @param {Array<Object>} rows - Filas ya enriquecidas con `enrichRowsWithHierarchy`
 * @param {Object} ctx
 * @param {Map<string, Object>} [ctx.registeredUserMap] - nombre normalizado -> usuario registrado
 * @param {(name: string) => boolean} [ctx.isDeveloperExcluded] - true si fue desvinculado del sprint
 * @param {(name: string, userEntity?: Object|null) => {deliverableRows: Array, epicRows: Array}} ctx.getOrCreateBucket
 * @returns {void}
 */
export function distributeRowsToDevelopers(rows, ctx) {
  const registeredUserMap = ctx?.registeredUserMap instanceof Map ? ctx.registeredUserMap : new Map()
  const isDeveloperExcluded =
    typeof ctx?.isDeveloperExcluded === 'function' ? ctx.isDeveloperExcluded : () => false
  const getOrCreateBucket = ctx?.getOrCreateBucket

  if (typeof getOrCreateBucket !== 'function') return

  const canonicalNameByNorm = new Map()

  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue

    const isEpic = isEpicMilestoneTask(row)
    const isContainerEpic = isEpic && isContainerEpicTask(row)

    // Soportar todas las variantes del parser (string o array): task.assignee, task.assignees, task.developer, task.assignedTo, allAssignees, Assignee
    const rawAssigneeSource =
      row['Assignee'] ??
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

    for (const devName of assignees) {
      // 1. Manejo de 'Sin asignar'
      if (!devName || devName === 'Sin asignar' || devName === 'Sin responsable') {
        if (isDeveloperExcluded('Sin asignar')) continue
        const bucket = getOrCreateBucket('Sin asignar', null)
        pushUniqueRow(bucket.deliverableRows, row)
        if (isContainerEpic) {
          pushUniqueRow(bucket.epicRows, row)
        }
        continue
      }

      // 2. El aprobador de una tarea co-asignada no es ejecutor
      const normDev = normalizePersonName(devName)
      if (!normDev) continue
      if (assignees.length > 1 && rowApprovers.includes(normDev)) continue

      // 3. Integrantes desvinculados de este sprint
      if (isDeveloperExcluded(devName)) continue

      // 4. Unificación de nombre y enriquecimiento de metadatos si ya está en usersStore
      let matchedUser = registeredUserMap.get(normDev) || null
      if (!matchedUser) {
        for (const [rNorm, rObj] of registeredUserMap.entries()) {
          if (rNorm.length > 5 && (rNorm.includes(normDev) || normDev.includes(rNorm))) {
            matchedUser = rObj
            break
          }
        }
      }

      if (!canonicalNameByNorm.has(normDev)) {
        canonicalNameByNorm.set(normDev, matchedUser ? matchedUser.name : devName)
      } else if (matchedUser?.name) {
        canonicalNameByNorm.set(normDev, matchedUser.name)
      }

      const bucketName = canonicalNameByNorm.get(normDev)
      const bucket = getOrCreateBucket(bucketName, matchedUser)
      pushUniqueRow(bucket.deliverableRows, row)
      if (isContainerEpic) {
        pushUniqueRow(bucket.epicRows, row)
      }
    }
  }
}

/**
 * Entregables efectivos de un integrante: devuelve todos los ítems asignados
 * activos en el CSV (subtareas, tareas directas y Épicas / Hitos) excluyendo
 * únicamente filas explícitamente archivadas si existen otras activas, para que
 * jamás se oculten estados reales (`PR Aprobado`, `En Progreso`, etc.).
 *
 * @param {{ deliverableRows: Array<Object> }} bucket
 * @returns {Array<Object>}
 */
export function resolveEffectiveDeliverables(bucket) {
  const rows = Array.isArray(bucket?.deliverableRows) ? bucket.deliverableRows : []
  const officialActive = rows.filter(
    (r) => r.isOfficialSprintTask !== false && r.incongruenceType !== 'TAREA_ARCHIVADA'
  )
  if (officialActive.length > 0) return officialActive
  const nonArchived = rows.filter((r) => r.incongruenceType !== 'TAREA_ARCHIVADA')
  return nonArchived.length > 0 ? nonArchived : rows
}
