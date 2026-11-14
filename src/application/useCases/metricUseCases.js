import { createMetric, summarizeMetrics } from '../../domain/entities/Metric.js'

/**
 * Casos de uso ligeros para gestión de métricas.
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

