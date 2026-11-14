/**
 * ============================================================================
 * Módulo: systemFlush.js
 * Capa: Presentation / Utils
 * Descripción:
 *   Refresco en caliente de cachés derivadas y re-hidratación de métricas
 *   SIN BORRAR DATOS (conserva intactos Portafolios, Áreas, Sprints, Usuarios
 *   y los datasets CSV cargados).
 * ============================================================================
 */

import { useUsersStore } from '../stores/usersStore.js'
import { useSprintsStore } from '../stores/sprintsStore.js'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import { flushDerivedCachesNow } from '../../infrastructure/storage/cacheVersion.js'
import { resetGlobalIngestionState } from '../../infrastructure/csv/CsvIngestionAdapter.js'
import { terminateMetricsWorker } from '../../infrastructure/workers/MetricsWorkerClient.js'

export async function executeMasterSystemFlush(options = { showConfirmation: false }) {
  if (options.showConfirmation) {
    const confirmed = window.confirm(
      '🔄 REFRESCAR CACHÉ SIN BORRAR DATOS\n\n' +
      '• Se limpiarán únicamente las cachés visuales y métricas derivadas obsoletas.\n' +
      '• Se re-evaluarán en caliente las filas CSV de todos los Sprints existentes.\n' +
      '• Tus Portafolios, Sprints creados, Usuarios y CSVs subidos NO se borrarán.\n\n' +
      '¿Deseas refrescar ahora?'
    )
    if (!confirmed) return false
  }

  try {
    const usersStore = useUsersStore()
    const sprintsStore = useSprintsStore()
    const schemaStore = useSchemaCatalogStore()
    const metricsStore = useDynamicMetricsStore()

    const previousActiveSprintId = schemaStore.activeSprintId

    // 1. Limpiar exclusivamente cachés derivadas en localStorage / sessionStorage
    flushDerivedCachesNow()

    // 2. Reiniciar cachés en memoria (LRU y estado de ingesta) sin tocar datasets crudos UTF-16
    resetGlobalIngestionState()
    schemaStore.resetAllIngestionCaches()
    metricsStore.resetAllDynamicMetricsCaches()

    // 3. Re-evaluar en caliente todos los sprints existentes desde sus filas CSV guardadas
    if (typeof sprintsStore.recomputeAllSprintsMetricsInMemory === 'function') {
      sprintsStore.recomputeAllSprintsMetricsInMemory()
    }

    // 4. Re-sincronizar desarrolladores de todos los sprints con las reglas vigentes
    if (typeof usersStore.syncAllSprintsWithDatasets === 'function') {
      await usersStore.syncAllSprintsWithDatasets()
    }

    // 5. Si había un sprint activo abierto, re-hidratarlo inmediatamente en memoria
    if (previousActiveSprintId) {
      schemaStore.activateSprintDataset(previousActiveSprintId)
    }

    // 6. Reiniciar instancia del worker para garantizar código fresco
    terminateMetricsWorker()

    return true
  } catch (err) {
    console.error('Error durante executeMasterSystemFlush (refresco sin pérdida):', err)
    throw err
  }
}
