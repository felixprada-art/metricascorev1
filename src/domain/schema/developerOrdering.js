/**
 * ============================================================================
 * Dominio / Schema: developerOrdering.js
 * Descripción:
 *   Regla maestra de ordenamiento y escala de carga de integrantes en todo el
 *   dashboard de Sprint:
 *     1. Integrantes reales de MAYOR a MENOR carga de trabajo (total de entregables).
 *     2. Desempate por mayor % terminado y luego alfabético.
 *     3. Integrantes con 0 tareas después de los que tienen carga.
 *     4. "Sin asignar" SIEMPRE al final, sin importar cuántas tareas tenga.
 *
 *   JavaScript puro, sin dependencias. Es dinámico: no depende de ningún portafolio
 *   ni sprint específico; se evalúa en cada render con los datos del CSV.
 * ============================================================================
 */

export const UNASSIGNED_DEVELOPER_LABEL = 'Sin asignar'

/**
 * Indica si un nombre corresponde al bucket "Sin asignar".
 * @param {unknown} name
 * @returns {boolean}
 */
export function isUnassignedDeveloperName(name) {
  const clean = String(name ?? '')
    .replace(/[—–-]/g, ' ')
    .trim()
    .toLowerCase()
  return clean === 'sin asignar' || clean === 'unassigned'
}

/**
 * Comparador de carga de trabajo (descendente) con "Sin asignar" siempre al final.
 *
 * @param {{ name: string, total: number, completionPct?: number }} a
 * @param {{ name: string, total: number, completionPct?: number }} b
 * @returns {number}
 */
export function compareDevelopersByWorkload(a, b) {
  return (
    Number(isUnassignedDeveloperName(a.name)) - Number(isUnassignedDeveloperName(b.name)) ||
    (b.total || 0) - (a.total || 0) ||
    (b.completionPct || 0) - (a.completionPct || 0) ||
    String(a.name ?? '').localeCompare(String(b.name ?? ''), 'es')
  )
}

/**
 * Mueve "Sin asignar" a la última posición conservando el resto del orden.
 *
 * @template T
 * @param {T[]} list
 * @param {string} [key='developer'] - Propiedad que contiene el nombre
 * @returns {T[]}
 */
export function moveUnassignedLast(list, key = 'developer') {
  if (!Array.isArray(list)) return []
  const real = []
  const unassigned = []
  for (const item of list) {
    if (isUnassignedDeveloperName(item?.[key])) unassigned.push(item)
    else real.push(item)
  }
  return [...real, ...unassigned]
}

// ============================================================================
// ESCALA Y DISTRIBUCIÓN DE CARGA DE TRABAJO POR DESARROLLADOR
// ============================================================================

/** Altura visual fija (%) de la cápsula de alerta de "Sin asignar" (no crece con su cantidad). */
export const UNASSIGNED_ALERT_BAR_HEIGHT_PCT = 65

/**
 * Máximo de tareas ÚNICAMENTE entre los integrantes reales (excluye "Sin asignar") para que un
 * bucket huérfano enorme jamás aplaste la escala del equipo. Si no hay integrantes reales con
 * tareas, devuelve 1 para evitar divisiones por cero.
 *
 * @param {Array<{ total?: number, totalTasks?: number, totalDeliverables?: number, isUnassigned?: boolean, name?: string }>} items
 * @returns {number}
 */
export function computeMaxDeveloperTasks(items) {
  let max = 0
  for (const item of Array.isArray(items) ? items : []) {
    if (item?.isUnassigned || isUnassignedDeveloperName(item?.name)) continue
    const tasks = Number(item?.total ?? item?.totalTasks ?? item?.totalDeliverables) || 0
    max = Math.max(max, tasks)
  }
  return max > 0 ? max : 1
}

/**
 * Suma total de entregables asignados a TODOS los desarrolladores reales del sprint
 * (excluyendo estrictamente "Sin asignar").
 *
 * @param {Array<{ total?: number, totalTasks?: number, totalDeliverables?: number, isUnassigned?: boolean, name?: string }>} items
 * @returns {number}
 */
export function computeTotalTeamAssignedTasks(items) {
  let sum = 0
  for (const item of Array.isArray(items) ? items : []) {
    if (item?.isUnassigned || isUnassignedDeveloperName(item?.name)) continue
    const tasks = Number(item?.total ?? item?.totalTasks ?? item?.totalDeliverables) || 0
    if (tasks > 0) sum += tasks
  }
  return sum
}

/**
 * Calcula el porcentaje de participación de carga de un desarrollador real sobre el equipo:
 *   `workloadSharePct = totalTeamAssignedTasks > 0 ? Math.round((totalTasks / totalTeamAssignedTasks) * 100) : 0`
 *
 * @param {number} totalTasks
 * @param {number} totalTeamAssignedTasks
 * @returns {number}
 */
export function computeWorkloadSharePct(totalTasks, totalTeamAssignedTasks) {
  const tasks = Number(totalTasks) || 0
  const teamTotal = Number(totalTeamAssignedTasks) || 0
  if (tasks <= 0 || teamTotal <= 0) return 0
  return Math.round((tasks / teamTotal) * 100)
}

/**
 * Calcula la altura (%) del relleno verde interno dentro de la cápsula gris de referencia (100%):
 *   `(totalTasks / maxDeveloperTasks) * 100%`
 * De este modo las barras verdes forman una escalera descendente perfecta de izquierda a derecha.
 *
 * @param {number} totalTasks
 * @param {number} maxDeveloperTasks
 * @returns {number}
 */
export function computeWorkloadBarFillPct(totalTasks, maxDeveloperTasks) {
  const tasks = Number(totalTasks) || 0
  if (tasks <= 0) return 0
  const safeMax = Number(maxDeveloperTasks) > 0 ? Number(maxDeveloperTasks) : 1
  return Math.min(100, Math.max(0, Math.round((tasks / safeMax) * 100)))
}

/**
 * Indica si "Sin asignar" debe mostrarse como Alerta de Gestión (tiene tareas huérfanas).
 *
 * @param {{ isUnassigned?: boolean, total?: number }} item
 * @returns {boolean}
 */
export function isUnassignedAlert(item) {
  return Boolean(item?.isUnassigned) && (Number(item?.total) || 0) > 0
}

/**
 * Altura (%) de la cápsula contenedora:
 *   - Integrante real: altura uniforme `100%` (Capacidad Máxima de Referencia).
 *   - "Sin asignar" con tareas: altura fija controlada (`65%`, alerta amarilla).
 *
 * @param {{ isUnassigned?: boolean, total?: number }} item
 * @returns {number}
 */
export function resolveBarHeightPct(item) {
  if (isUnassignedAlert(item)) return UNASSIGNED_ALERT_BAR_HEIGHT_PCT
  return 100
}
