/**
 * ============================================================================
 * Entidad de Dominio: Sprint.js
 * Capa: Domain / Entities
 * Descripción:
 *   Modela la entidad pura de Sprint perteneciente a un producto del portafolio.
 *   Cumple con estándares SonarQube (complejidad cognitiva < 15, JSDoc exhaustivo,
 *   cero dependencias de Vue ni librerías de UI).
 * ============================================================================
 */

import { SPRINT_STATUS } from '../constants/sprintConstants.js'

export { SPRINT_STATUS }

/**
 * Valida si una cadena corresponde a un estado de sprint reconocido.
 * @param {string} status - Cadena con el estado
 * @returns {boolean} Verdadero si es un estado válido
 */
export function isValidSprintStatus(status) {
  if (!status || typeof status !== 'string') return false
  const lower = status.toLowerCase()
  return Object.values(SPRINT_STATUS).includes(lower)
}

/**
 * Normaliza y acota el porcentaje de progreso entre 0 y 100.
 * @param {number|string} value - Valor numérico o convertible
 * @returns {number} Entero entre 0 y 100
 */
export function sanitizeProgress(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 0
  return Math.max(0, Math.min(100, Math.round(parsed)))
}

/**
 * Crea una entidad inmutable de Sprint validando reglas de negocio.
 *
 * @param {Object} raw - Datos crudos del Sprint
 * @param {string} raw.id - Identificador único del sprint (ej. 'sprint-001')
 * @param {string} raw.productId - Identificador del producto al que pertenece
 * @param {string} raw.name - Título o nombre descriptivo del sprint
 * @param {string} [raw.status='planned'] - Estado del ciclo (active | closed | planned)
 * @param {string} [raw.startDate=''] - Fecha de inicio
 * @param {string} [raw.endDate=''] - Fecha proyectada o de cierre
 * @param {number} [raw.durationDays=14] - Duración en días
 * @param {string} [raw.goal=''] - Meta u objetivo del sprint
 * @param {number} [raw.progress=0] - Porcentaje de avance
 * @param {Object} [raw.metrics={}] - Instantánea de KPIs
 * @returns {Readonly<Object>} Entidad Sprint inmutable
 */
export function createSprint(raw = {}) {
  const cleanName = String(raw.name ?? '').trim()
  if (!cleanName) {
    throw new Error('El nombre del sprint es obligatorio.')
  }

  const cleanProductId = String(raw.productId ?? '').trim()
  if (!cleanProductId) {
    throw new Error('El identificador del proyecto (productId) es obligatorio.')
  }

  const rawStatus = String(raw.status ?? '').trim().toLowerCase()
  const status = isValidSprintStatus(rawStatus) ? rawStatus : SPRINT_STATUS.PLANNED

  return Object.freeze({
    id: String(raw.id ?? `sprint-${Date.now()}`),
    productId: cleanProductId,
    name: cleanName,
    status,
    startDate: String(raw.startDate ?? ''),
    endDate: String(raw.endDate ?? ''),
    durationDays: Number.isFinite(Number(raw.durationDays)) ? Number(raw.durationDays) : 14,
    durationText: String(raw.durationText ?? ''),
    dayText: String(raw.dayText ?? ''),
    goal: String(raw.goal ?? raw.description ?? ''),
    description: String(raw.description ?? raw.goal ?? ''),
    progress: sanitizeProgress(raw.progress),
    metrics: Object.freeze(raw.metrics ? { ...raw.metrics } : {}),
    createdAt: String(raw.createdAt ?? new Date().toISOString())
  })
}

