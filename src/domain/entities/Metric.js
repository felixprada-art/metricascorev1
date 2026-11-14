/**
 * Entidad pura de Dominio: Metric
 * Sin dependencias externas ni de infraestructura.
 */
export function createMetric({
  id = crypto.randomUUID(),
  name,
  category = 'General',
  value = 0,
  unit = '',
  recordedAt = new Date().toISOString()
} = {}) {
  const cleanName = String(name ?? '').trim()
  if (!cleanName) {
    throw new Error('El nombre de la métrica es obligatorio.')
  }

  const numericValue = Number(value)
  if (Number.isNaN(numericValue)) {
    throw new Error(`El valor de la métrica "${cleanName}" debe ser numérico.`)
  }

  return Object.freeze({
    id: String(id),
    name: cleanName,
    category: String(category || 'General').trim(),
    value: numericValue,
    unit: String(unit ?? '').trim(),
    recordedAt: String(recordedAt)
  })
}

export function summarizeMetrics(metrics = []) {
  const totalCount = metrics.length
  if (totalCount === 0) {
    return { totalCount: 0, sum: 0, average: 0, categories: [] }
  }

  const sum = metrics.reduce((acc, item) => acc + Number(item.value || 0), 0)
  const categories = [...new Set(metrics.map((item) => item.category))]

  return {
    totalCount,
    sum: Number(sum.toFixed(2)),
    average: Number((sum / totalCount).toFixed(2)),
    categories
  }
}

