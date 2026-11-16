/**
 * ============================================================================
 * Composable: useActiveChartTheme
 * Capa: Presentation / Composables
 * Descripción:
 *   Sincroniza el tema visual activo de las gráficas (`epic_charts_theme_v1`:
 *   Grafito Lima, Acero Zafiro, Ámbar Bronce, Esmeralda Mate) con la variable CSS global
 *   `--epic-accent`, para que los selectores/botones SECUNDARIOS de las vistas
 *   obedezcan al tema activo. Solo el botón de acción principal usa el verde lima
 *   corporativo `#BEF264`.
 * ============================================================================
 */
import { onBeforeUnmount, onMounted } from 'vue'
import {
  CHART_THEMES,
  CHART_THEME_STORAGE_KEY,
  resolveThemeKey
} from '../charts/chartThemes.js'

export const DEFAULT_ACCENT = '#22D3EE'

function resolveAccent() {
  try {
    const key = localStorage.getItem(CHART_THEME_STORAGE_KEY)
    return CHART_THEMES[resolveThemeKey(key)]?.colors?.primary || DEFAULT_ACCENT
  } catch {
    return DEFAULT_ACCENT
  }
}

function applyAccent() {
  if (typeof document === 'undefined') return
  document.documentElement.style.setProperty('--epic-accent', resolveAccent())
}

export function useActiveChartTheme() {
  const onThemeSync = (event) => {
    if (event?.type === 'storage' && event.key && event.key !== CHART_THEME_STORAGE_KEY) return
    applyAccent()
  }

  onMounted(() => {
    applyAccent()
    window.addEventListener('storage', onThemeSync)
    window.addEventListener('epic-charts-theme-change', onThemeSync)
    window.addEventListener('epic:charts-theme-changed', onThemeSync)
  })

  onBeforeUnmount(() => {
    window.removeEventListener('storage', onThemeSync)
    window.removeEventListener('epic-charts-theme-change', onThemeSync)
    window.removeEventListener('epic:charts-theme-changed', onThemeSync)
  })
}
