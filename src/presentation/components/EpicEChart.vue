<script setup>
/**
 * ============================================================================
 * Componente: EpicEChart.vue
 * Capa: Presentation / Charts
 * Descripción:
 *   Envoltorio reactivo de `vue-echarts` (Apache ECharts).
 *
 *   Estabilidad al cambiar Barras | Área | Torta:
 *   - Se calcula una "firma estructural" de la opción (tipo de serie, nº de series,
 *     nº de puntos y categorías). Si cambia, la gráfica se REMONTA (`:key`) y entra
 *     con la animación de 600 ms `cubicOut`. Así nunca queda dibujo residual del
 *     tipo anterior ni hay que refrescar la página.
 *   - Si la firma no cambia (filtros 100% / 25%, unidades, tema) se actualiza en
 *     caliente por fusión, sin reiniciar la animación.
 *
 *   Emite `select` al tocar una serie/barra/tajada/punto (filtro dinámico).
 * ============================================================================
 */
import { computed } from 'vue'
import VChart from 'vue-echarts'
import '../charts/echartsKit.js'

const props = defineProps({
  option: { type: Object, required: true },
  height: { type: [Number, String], default: 240 }
})

const emit = defineEmits(['select', 'hover', 'hover-out'])

const structureKey = computed(() => {
  const opt = props.option || {}
  const series = Array.isArray(opt.series) ? opt.series : []
  const xAx = Array.isArray(opt.xAxis) ? opt.xAxis[0] : opt.xAxis
  const cats = Array.isArray(xAx?.data) ? xAx.data.join('|') : ''
  const first = series[0]
  const sig = first
    ? `${first.type}:${first.areaStyle ? 'area' : 'plain'}:${first.stack || ''}:${series.length}`
    : 'empty'
  return `${sig}#${cats}#${opt.title ? 't' : ''}`
})

const chartUpdateOptions = Object.freeze({ notMerge: true, lazyUpdate: false })

function buildEventPayload(params) {
  const data = params?.data && typeof params.data === 'object' ? params.data : {}
  return {
    itemKey: data._item?.key ?? null,
    itemName: data._item?.name ?? params?.name ?? null,
    seriesKey: data._series?.key ?? null,
    seriesName: data._series?.name ?? params?.seriesName ?? null,
    dataIndex: typeof params?.dataIndex === 'number' ? params.dataIndex : null,
    seriesIndex: typeof params?.seriesIndex === 'number' ? params.seriesIndex : null
  }
}

function onChartClick(params) {
  emit('select', buildEventPayload(params))
}

function onChartHover(params) {
  emit('hover', buildEventPayload(params))
}

function onChartMouseOut(params) {
  if (params?.seriesType === 'pie') {
    emit('hover-out')
  }
}

function onChartGlobalOut() {
  emit('hover-out')
}
</script>

<template>
  <VChart
    :key="structureKey"
    class="epic-echart w-full"
    :option="option"
    :update-options="chartUpdateOptions"
    :style="{ height: typeof height === 'number' ? `${height}px` : height, cursor: 'pointer' }"
    autoresize
    @click="onChartClick"
    @mouseover="onChartHover"
    @mouseout="onChartMouseOut"
    @globalout="onChartGlobalOut"
  />
</template>
