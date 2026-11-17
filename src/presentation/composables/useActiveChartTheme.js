/**
 * ============================================================================
 * Composable: useActiveChartTheme
 * Capa: Presentation / Composables
 * Descripción:
 *   Fija el acento visual corporativo (`--epic-accent: #22D3EE`) en el nodo
 *   raíz del documento sin selectores dinámicos de paletas.
 * ============================================================================
 */
import { onMounted } from 'vue'

export const DEFAULT_ACCENT = '#22D3EE'

export function useActiveChartTheme() {
  onMounted(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--epic-accent', DEFAULT_ACCENT)
    }
  })
}
