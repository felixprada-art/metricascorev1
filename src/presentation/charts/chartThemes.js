/**
 * ============================================================================
 * Temas de Gráficas EPIC (fuente única de verdad)
 * Capa: Presentation / Charts
 * Descripción:
 *   Paletas sobrias pero llamativas para fondo `#070A0F`: un acento principal
 *   saturado sobre una escala contenida de tonos mate. Sin morados ni magentas.
 *   Los estados mantienen semántica constante en todos los temas:
 *   éxito = verdes/limas, espera = ámbar, neutro = grises pizarra,
 *   bloqueo/rechazo = rosas/rojos.
 *
 *   Temas:
 *   - `graphite`  Grafito Lima   (cian + lima corporativos)
 *   - `steel`     Acero Zafiro   (azules fríos)
 *   - `amber`     Ámbar Bronce   (dorados cálidos)
 *   - `emerald`   Esmeralda Mate (verdes profundos)
 * ============================================================================
 */

export const CHART_THEME_STORAGE_KEY = 'epic_charts_theme_v1'
export const DEFAULT_THEME_KEY = 'graphite'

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

export const CHART_THEMES = Object.freeze({
  graphite: Object.freeze({
    key: 'graphite',
    name: 'Grafito Lima',
    swatches: ['#22D3EE', '#BEF264', '#64748B'],
    palette: ['#22D3EE', '#BEF264', '#0EA5E9', '#2DD4BF', '#FBBF24', '#FB7185', '#86EFAC', '#94A3B8'],
    colors: {
      primary: '#22D3EE',
      secondary: '#BEF264',
      tertiary: '#0EA5E9',
      success: '#BEF264',
      warning: '#FBBF24',
      danger: '#FB7185',
      neutral: '#94A3B8',
      glow: '#22D3EE',
      pills: {
        userStory: '#22D3EE',
        epicMilestone: '#BEF264',
        technicalTask: '#0EA5E9',
        bugError: '#FB7185'
      },
      statuses: buildStatuses([
        '#BEF264', // aprobado
        '#86EFAC', // listo para qa
        '#22D3EE', // pr aprobado
        '#0EA5E9', // en revision
        '#FBBF24', // en progreso
        '#64748B', // por hacer
        '#2DD4BF', // pausado
        '#FB7185', // bloqueado
        '#E11D48' // rechazado
      ])
    }
  }),
  steel: Object.freeze({
    key: 'steel',
    name: 'Acero Zafiro',
    swatches: ['#60A5FA', '#38BDF8', '#CBD5E1'],
    palette: ['#60A5FA', '#38BDF8', '#5EEAD4', '#93C5FD', '#FBBF24', '#FB7185', '#CBD5E1', '#64748B'],
    colors: {
      primary: '#60A5FA',
      secondary: '#38BDF8',
      tertiary: '#5EEAD4',
      success: '#5EEAD4',
      warning: '#FBBF24',
      danger: '#FB7185',
      neutral: '#94A3B8',
      glow: '#60A5FA',
      pills: {
        userStory: '#60A5FA',
        epicMilestone: '#5EEAD4',
        technicalTask: '#38BDF8',
        bugError: '#FB7185'
      },
      statuses: buildStatuses([
        '#5EEAD4', // aprobado
        '#38BDF8', // listo para qa
        '#60A5FA', // pr aprobado
        '#93C5FD', // en revision
        '#FBBF24', // en progreso
        '#64748B', // por hacer
        '#CBD5E1', // pausado
        '#FB7185', // bloqueado
        '#E11D48' // rechazado
      ])
    }
  }),
  amber: Object.freeze({
    key: 'amber',
    name: 'Ámbar Bronce',
    swatches: ['#F59E0B', '#FDE047', '#78716C'],
    palette: ['#F59E0B', '#FDE047', '#84CC16', '#FB923C', '#2DD4BF', '#F87171', '#D6D3D1', '#78716C'],
    colors: {
      primary: '#F59E0B',
      secondary: '#FDE047',
      tertiary: '#FB923C',
      success: '#84CC16',
      warning: '#FBBF24',
      danger: '#F87171',
      neutral: '#A8A29E',
      glow: '#F59E0B',
      pills: {
        userStory: '#F59E0B',
        epicMilestone: '#FDE047',
        technicalTask: '#2DD4BF',
        bugError: '#F87171'
      },
      statuses: buildStatuses([
        '#84CC16', // aprobado
        '#FDE047', // listo para qa
        '#2DD4BF', // pr aprobado
        '#F59E0B', // en revision
        '#FB923C', // en progreso
        '#78716C', // por hacer
        '#D6D3D1', // pausado
        '#F87171', // bloqueado
        '#DC2626' // rechazado
      ])
    }
  }),
  emerald: Object.freeze({
    key: 'emerald',
    name: 'Esmeralda Mate',
    swatches: ['#34D399', '#22D3EE', '#64748B'],
    palette: ['#34D399', '#22D3EE', '#6EE7B7', '#2DD4BF', '#FBBF24', '#FB7185', '#A7F3D0', '#94A3B8'],
    colors: {
      primary: '#34D399',
      secondary: '#22D3EE',
      tertiary: '#2DD4BF',
      success: '#34D399',
      warning: '#FBBF24',
      danger: '#FB7185',
      neutral: '#94A3B8',
      glow: '#34D399',
      pills: {
        userStory: '#34D399',
        epicMilestone: '#22D3EE',
        technicalTask: '#2DD4BF',
        bugError: '#FB7185'
      },
      statuses: buildStatuses([
        '#34D399', // aprobado
        '#2DD4BF', // listo para qa
        '#22D3EE', // pr aprobado
        '#6EE7B7', // en revision
        '#FBBF24', // en progreso
        '#64748B', // por hacer
        '#94A3B8', // pausado
        '#FB7185', // bloqueado
        '#E11D48' // rechazado
      ])
    }
  })
})

export const CHART_THEME_LIST = Object.values(CHART_THEMES)

export function resolveThemeKey(raw) {
  return raw && CHART_THEMES[raw] ? raw : DEFAULT_THEME_KEY
}
