/**
 * ============================================================================
 * Módulo: systemFlush.js
 * Capa: Presentation / Utils
 * Descripción:
 *   Función maestra y atómica para ejecutar el Flush General de toda la data
 *   residual, caché de métricas, áreas y portafolios en desarrollo.
 * ============================================================================
 */

import { usePortfolioStore } from '../stores/portfolioStore.js'
import { useAreasStore } from '../stores/areasStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { useSprintsStore } from '../stores/sprintsStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import { terminateMetricsWorker } from '../../infrastructure/workers/MetricsWorkerClient.js'

export async function executeMasterSystemFlush(options = { showConfirmation: true }) {
  if (options.showConfirmation) {
    const confirmed = window.confirm(
      '⚠️ FLUSH GENERAL DEV (PURGADO TOTAL)\n\n' +
      '¿Estás seguro de que deseas ejecutar el Flush General DEV?\n\n' +
      '• Se purgará TODA la data en desarrollo: Sprints, Usuarios, Exclusiones y Cachés.\n' +
      '• Se eliminarán de forma permanente en Firestore y LocalStorage todos los usuarios y sprints creados.\n' +
      '• El sistema quedará en cero limpio de data cableada.\n\n' +
      '¿Deseas continuar?'
    )
    if (!confirmed) return false
  }

  try {
    const portfolioStore = usePortfolioStore()
    const areasStore = useAreasStore()
    const usersStore = useUsersStore()
    const sprintsStore = useSprintsStore()
    const schemaStore = useSchemaCatalogStore()
    const metricsStore = useDynamicMetricsStore()

    // 1. Limpieza de memoria y esquemas PRIMERO para no revivir datos
    schemaStore.clearSchemaContext()
    if (schemaStore.sprintsDatasetMap) {
      schemaStore.sprintsDatasetMap = {}
    }
    schemaStore.activeSprintId = null
    schemaStore.detectedSprintName = null
    schemaStore.prunedRows = []
    schemaStore.rawHeaders = []
    metricsStore.resetAllDynamicMetricsState()

    // 2. Limpieza de claves directas de LocalStorage
    const epicKeysToRemove = [
      'epic_portfolio_projects_v1',
      'epic_portfolio_kpis_v1',
      'epic_portfolio_header_v1',
      'epic_deleted_default_projects_v1',
      'epic_areas_v1',
      'epic_areas_kpis_v1',
      'epic_deleted_default_areas_v1',
      'epic_users_v1',
      'epic_user_roles_v1',
      'epic_deleted_user_names_v1',
      'epic_sprint_exclusions_v1',
      'epic_sprints_v1',
      'epic_v1_pinned_global_recipes_utf16',
      'epic_v1_sprint_custom_recipes_utf16',
      'epic_v1_chat_history_utf16',
      'epic_workload_cards_order_v1',
      'epic_sprint_kpi_order_v1'
    ]

    for (const key of epicKeysToRemove) {
      try {
        localStorage.removeItem(key)
      } catch {}
    }

    // 3. Limpieza de caché dinámico prefijado
    try {
      const allKeys = Object.keys(localStorage)
      for (const k of allKeys) {
        if (
          k.startsWith('epic_v1_metrics_utf16:') ||
          k.startsWith('epic_v1_sprint_dataset_cache:') ||
          k.startsWith('epic_cache_') ||
          k.startsWith('epic_')
        ) {
          localStorage.removeItem(k)
        }
      }
    } catch {}

    // 4. Limpieza reactiva atómica en stores y Firestore
    await usersStore.flushDemoUsers()
    await sprintsStore.flushAllSprints()
    await portfolioStore.restoreDefaultPortfolio()
    await areasStore.restoreDefaultAreas()

    // 5. Terminar workers en segundo plano
    terminateMetricsWorker()

    return true
  } catch (err) {
    console.error('Error durante executeMasterSystemFlush:', err)
    throw err
  }
}
