/**
 * ============================================================================
 * Aplicación / Métricas: developerWorkload.js
 * Descripción:
 *   FUENTE ÚNICA DE VERDAD del reparto de filas (entregables) por integrante.
 *   Lo consumen tanto `SprintDeveloperCardsSection.vue` (Carga de Trabajo por
 *   Integrante y tarjetas) como `SprintChartsDropdownSection.vue` (Carga y
 *   Rendimiento por Desarrollador) para que ambos ordenen EXACTAMENTE con el
 *   mismo conteo de entregables asignados.
 *
 *   Reglas (idénticas a las de las tarjetas de desarrollador):
 *     - Una fila con varios asignados cuenta para cada ejecutor; el Aprobador MR
 *       de una tarea co-asignada no cuenta como ejecutor.
 *     - Integrantes desvinculados del sprint se omiten.
 *     - Los nombres se unifican con el padrón de usuarios registrados.
 *     - Épicas contenedoras no son entregables; las épicas huérfanas (sin
 *       subtareas en el CSV) sí se miden como entregable directo.
 *     - Las métricas se calculan sobre tareas oficiales del sprint; si un
 *       integrante solo tiene tareas fuera de alcance, se usan todas sus filas.
 *
 *   JavaScript puro, sin estado propio.
 * ============================================================================
 */

import {
  isEpicMilestoneTask,
  isContainerEpicTask
} from '../../domain/schema/clickupStatusVocabulary.js'
import { normalizePersonName, splitAssignees } from '../../domain/entities/User.js'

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

  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue

    const isEpic = isEpicMilestoneTask(row)
    // Una épica es huérfana / ejecutable directa si ClickUp no exportó subtareas hijas en el CSV
    const isOrphanEpic = isEpic && !isContainerEpicTask(row)
    const assignees = splitAssignees(row['Assignee'] || row.assignee || row['Personas asignadas'])

    // Aprobador MR oficial de la fila: no es ejecutor en tareas co-asignadas
    const rawApproverCell =
      row['Aprobador MR (users)'] || row['Aprobador MR'] || row['Aprobador'] || row.approver || ''
    const rowApprovers = splitAssignees(rawApproverCell)
      .map((a) => normalizePersonName(a))
      .filter((a) => a && a !== 'sin asignar')

    for (const devName of assignees) {
      // 1. Manejo de 'Sin asignar'
      if (!devName || devName === 'Sin asignar') {
        if (isDeveloperExcluded('Sin asignar')) continue
        const bucket = getOrCreateBucket('Sin asignar')
        if (isEpic) {
          bucket.epicRows.push(row)
          if (isOrphanEpic) bucket.deliverableRows.push(row)
        } else {
          bucket.deliverableRows.push(row)
        }
        continue
      }

      // 2. El aprobador de una tarea co-asignada no es ejecutor
      const normDev = normalizePersonName(devName)
      if (assignees.length > 1 && rowApprovers.includes(normDev)) continue

      // 3. Integrantes desvinculados de este sprint
      if (isDeveloperExcluded(devName)) continue

      // 4. Unificación de nombre contra el padrón de usuarios registrados
      let matchedUser = registeredUserMap.get(normDev) || null
      if (!matchedUser) {
        for (const [rNorm, rObj] of registeredUserMap.entries()) {
          if (rNorm.length > 5 && (rNorm.includes(normDev) || normDev.includes(rNorm))) {
            matchedUser = rObj
            break
          }
        }
      }

      const bucketName = matchedUser ? matchedUser.name : devName
      const bucket = getOrCreateBucket(bucketName, matchedUser)
      if (isEpic) {
        bucket.epicRows.push(row)
        if (isOrphanEpic) bucket.deliverableRows.push(row)
      } else {
        bucket.deliverableRows.push(row)
      }
    }
  }
}

/**
 * Entregables efectivos de un integrante: tareas oficiales del sprint; si no tiene ninguna,
 * todas sus filas (para no ocultar su carga real).
 *
 * @param {{ deliverableRows: Array<Object> }} bucket
 * @returns {Array<Object>}
 */
export function resolveEffectiveDeliverables(bucket) {
  const rows = Array.isArray(bucket?.deliverableRows) ? bucket.deliverableRows : []
  const official = rows.filter((r) => r.isOfficialSprintTask !== false)
  return official.length > 0 ? official : rows
}
