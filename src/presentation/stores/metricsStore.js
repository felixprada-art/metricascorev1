import { ref } from 'vue'
import { defineStore } from 'pinia'
import { createMetricUseCases } from '../../application/useCases/metricUseCases.js'
import { metricRepository } from '../../infrastructure/repositories/metricRepository.js'
import { csvAdapter } from '../../infrastructure/csv/csvAdapter.js'
import { isFirebaseConfigured } from '../../infrastructure/firebase/config.js'

const useCases = createMetricUseCases({
  repository: metricRepository,
  csvAdapter
})

export const useMetricsStore = defineStore('metrics', () => {
  const metrics = ref([])
  const summary = ref({ totalCount: 0, sum: 0, average: 0, categories: [] })
  const loading = ref(false)
  const error = ref(null)
  const firebaseActive = ref(isFirebaseConfigured)

  async function loadMetrics() {
    loading.value = true
    error.value = null
    try {
      const result = await useCases.listMetrics()
      metrics.value = result.metrics
      summary.value = result.summary
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Error al cargar métricas.'
    } finally {
      loading.value = false
    }
  }

  async function addMetric(payload) {
    error.value = null
    await useCases.registerMetric(payload)
    await loadMetrics()
  }

  async function importCsv(csvContent) {
    loading.value = true
    error.value = null
    try {
      await useCases.importMetricsFromCsv(csvContent)
      await loadMetrics()
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Error al importar CSV.'
    } finally {
      loading.value = false
    }
  }

  return {
    metrics,
    summary,
    loading,
    error,
    firebaseActive,
    loadMetrics,
    addMetric,
    importCsv
  }
})

