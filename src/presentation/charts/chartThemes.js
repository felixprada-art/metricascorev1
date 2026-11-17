/**
 * ============================================================================
 * Paleta Corporativa Única EPIC (fuente única de verdad)
 * Capa: Presentation / Charts
 * Descripción:
 *   Estética oscura corporativa basada en azul marino (#0b0f19), turquesa
 *   (#22D3EE), celeste (#38BDF8), gris pizarra (#64748B) y colores estándar
 *   de estados de ClickUp.
 * ============================================================================
 */

export const CHART_THEME_STORAGE_KEY = 'epic_charts_theme_v1'
export const DEFAULT_THEME_KEY = 'corporate'

const STATUS_KEYS = [
  'aprobado',
  'listo para qa',
  'pr aprobado',
  'en revision',
  'en progreso',
  'por hacer',
  'pausado',
  'bloqueado',
  'rechazado'
]

function buildStatuses(colors) {
  return Object.freeze(Object.fromEntries(STATUS_KEYS.map((k, i) => [k, colors[i]])))
}

const CORPORATE_THEME = Object.freeze({
  key: 'corporate',
  name: 'Corporativo EPIC',
  swatches: ['#22D3EE', '#38BDF8', '#64748B'],
  palette: ['#22D3EE', '#38BDF8', '#22C55E', '#F59E0B', '#0EA5E9', '#FB7185', '#EAB308', '#64748B'],
  colors: {
    primary: '#22D3EE',
    secondary: '#38BDF8',
    tertiary: '#0EA5E9',
    success: '#22C55E',
    warning: '#F59E0B',
    danger: '#FB7185',
    neutral: '#64748B',
    glow: '#22D3EE',
    pills: {
      userStory: '#22D3EE',
      epicMilestone: '#38BDF8',
      technicalTask: '#0EA5E9',
      bugError: '#FB7185'
    },
    statuses: buildStatuses([
      '#22C55E', // aprobado (verde)
      '#38BDF8', // listo para qa (celeste)
      '#0EA5E9', // pr aprobado (azul cielo)
      '#06B6D4', // en revision (turquesa)
      '#F59E0B', // en progreso (naranja/ámbar)
      '#64748B', // por hacer (gris)
      '#EAB308', // pausado (amarillo)
      '#FB7185', // bloqueado (coral)
      '#EF4444' // rechazado (rojo)
    ])
  }
})

export const CHART_THEMES = Object.freeze({
  corporate: CORPORATE_THEME
})

export const CHART_THEME_LIST = Object.freeze([CORPORATE_THEME])

export function resolveThemeKey() {
  return DEFAULT_THEME_KEY
}
