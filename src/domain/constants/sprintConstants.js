/**
 * ============================================================================
 * Constantes de Dominio: sprintConstants.js
 * Capa: Domain / Constants
 * Descripción:
 *   Define los identificadores de estado de Sprints, pestañas de filtrado,
 *   niveles de criticidad y tipos de bloqueos.
 * ============================================================================
 */

export const SPRINT_STATUS = Object.freeze({
  ACTIVE: 'active',
  CLOSED: 'closed',
  PLANNED: 'planned'
})

export const SPRINT_STATUS_CONFIG = Object.freeze({
  [SPRINT_STATUS.ACTIVE]: {
    label: 'En curso (Activo)',
    badgeText: 'SPRINT ACTIVO (EN VIVO)',
    colorHex: '#D2F800',
    glowClass: 'shadow-[0_0_24px_rgba(210,248,0,0.18)] border-[#D2F800]/50'
  },
  [SPRINT_STATUS.CLOSED]: {
    label: 'Cerrados',
    badgeText: 'Cerrado',
    colorHex: '#F43F5E',
    glowClass: 'border-rose-500/30'
  },
  [SPRINT_STATUS.PLANNED]: {
    label: 'Planificados',
    badgeText: 'En Planificación',
    colorHex: '#F59E0B',
    glowClass: 'border-white/10'
  }
})

export const SPRINT_FILTER_TABS = Object.freeze([
  { key: 'all', label: 'Todos' },
  { key: SPRINT_STATUS.ACTIVE, label: 'En curso (Activo)' },
  { key: SPRINT_STATUS.CLOSED, label: 'Finalizados / Histórico' },
  { key: SPRINT_STATUS.PLANNED, label: 'Planificados' }
])

export const KPI_CATEGORIES = Object.freeze({
  DELIVERABLES: 'deliverables',
  TIME_CYCLE: 'timeCycle',
  CODE_REVIEW: 'codeReview',
  IMPEDIMENTS: 'impediments',
  QUALITY: 'quality',
  COMPLEXITY: 'complexity'
})

export const COMPLEXITY_LEVELS = Object.freeze({
  LOW: 'baja',
  MEDIUM: 'media',
  HIGH: 'alta',
  CRITICAL: 'critica'
})

export const IMPEDIMENT_TYPES = Object.freeze({
  BLOCKED: 'bloqueados',
  PAUSED: 'pausados',
  REJECTED: 'rechazados'
})

