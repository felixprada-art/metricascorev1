import { createMetric, summarizeMetrics } from '../../domain/entities/Metric.js'
import { sprintToFirestore } from '../../domain/entities/Sprint.js'
import {
  appendSprintWeeklySnapshot,
  buildCompactWeeklySnapshot,
  computeSprintExecutiveWeeklySummary,
} from '../services/PortfolioWeeklyExecutiveService.js'

/**
 * Casos de uso ligeros para gestión de métricas y sincronización ejecutiva de Sprints.
 * Reciben adaptadores por inyección simple manteniendo independencia de infraestructura.
 */
export function createMetricUseCases({ repository, csvAdapter }) {
  async function listMetrics() {
    const rawItems = await repository.getAll()
    const metrics = rawItems.map((item) => createMetric(item))
    return {
      metrics,
      summary: summarizeMetrics(metrics)
    }
  }

  async function registerMetric(payload) {
    const metric = createMetric(payload)
    return repository.save(metric)
  }

  async function importMetricsFromCsv(csvContent) {
    const rows = csvAdapter.parse(csvContent)
    const metrics = rows.map((row) =>
      createMetric({
        name: row.name ?? row.nombre,
        category: row.category ?? row.categoria ?? 'General',
        value: row.value ?? row.valor ?? 0,
        unit: row.unit ?? row.unidad ?? '',
        recordedAt: row.recordedAt ?? row.fecha ?? new Date().toISOString()
      })
    )

    if (metrics.length > 0) {
      await repository.saveBatch(metrics)
    }

    return metrics
  }

  return {
    listMetrics,
    registerMetric,
    importMetricsFromCsv
  }
}

/**
 * Calcula y persiste en Cloud Firestore el resumen ejecutivo semanal (`executiveWeeklySummary`)
 * y el historial compacto de cortes (`weeklySnapshots`) de un Sprint (< 4 KB, cero filas crudas).
 *
 * @param {Object} params
 * @param {Object} params.sprint
 * @param {Array<Object>|null} [params.rows=null]
 * @param {Object|null} [params.audit=null]
 * @param {Array<Object>|null} [params.previousRowsSnapshot=null]
 * @param {Object|null} [params.sprintRepository=null]
 * @returns {Promise<{ executiveWeeklySummary: Object, weeklySnapshots: Array<Object> }>}
 */
export async function syncSprintExecutiveSummaryUseCase({
  sprint,
  rows = null,
  audit = null,
  previousRowsSnapshot = null,
  sprintRepository = null,
} = {}) {
  const safeSprint = sprint && typeof sprint === 'object' ? sprint : {}
  let nextSnapshots = Array.isArray(safeSprint.weeklySnapshots)
    ? [...safeSprint.weeklySnapshots]
    : []

  if (Array.isArray(previousRowsSnapshot) && previousRowsSnapshot.length > 0) {
    const prevSummary = computeSprintExecutiveWeeklySummary({
      sprint: safeSprint,
      rows: previousRowsSnapshot,
      audit: safeSprint.ingestionAuditSummary || audit,
    })
    const prevCut = buildCompactWeeklySnapshot(safeSprint, prevSummary)
    nextSnapshots = appendSprintWeeklySnapshot(nextSnapshots, prevCut)
  }

  const executiveWeeklySummary = sprintToFirestore(
    computeSprintExecutiveWeeklySummary({
      sprint: safeSprint,
      rows,
      audit: audit || safeSprint.ingestionAuditSummary || null,
    }),
    false
  )

  if (safeSprint.id && sprintRepository && typeof sprintRepository.updateSprint === 'function') {
    await sprintRepository.updateSprint(safeSprint.id, {
      executiveWeeklySummary,
      weeklySnapshots: nextSnapshots,
    })
  }

  return {
    executiveWeeklySummary,
    weeklySnapshots: nextSnapshots,
  }
}
