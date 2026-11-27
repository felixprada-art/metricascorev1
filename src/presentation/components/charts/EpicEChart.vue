<script setup>
/**
 * ============================================================================
 * Componente Wrapper Modular: EpicEChart.vue
 * Capa: Presentation / Components / Charts
 * Descripción:
 *   Motor reactivo ligero sobre Apache ECharts (`echarts/core`) con:
 *   - Importación modular estricta (PieChart, LineChart, BarChart, Grid,
 *     Tooltip, Legend, Dataset, Graphic, Title, CanvasRenderer,
 *     UniversalTransition y LabelLayout).
 *   - Observador de redimensionamiento fluido (`ResizeObserver` + rAF).
 *   - Transición limpia entre modalidades (`Torta`, `Barras`, `Área`, `Columnas`)
 *     mediante `replaceMerge: ['series', 'xAxis', 'yAxis', 'legend']`.
 *   - Liberación segura (`dispose()`) en `onBeforeUnmount`.
 * ============================================================================
 */
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { init, use } from 'echarts/core'
import { PieChart, LineChart, BarChart } from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DatasetComponent,
  GraphicComponent,
  TitleComponent
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { UniversalTransition, LabelLayout } from 'echarts/features'
import { buildSliceInteractiveChartOption } from '../../charts/echartsKit.js'

use([
  PieChart,
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DatasetComponent,
  GraphicComponent,
  TitleComponent,
  CanvasRenderer,
  UniversalTransition,
  LabelLayout
])

const props = defineProps({
  option: {
    type: Object,
    default: null
  },
  slices: {
    type: Array,
    default: null
  },
  activeKey: {
    type: [String, Number],
    default: null
  },
  hoveredKey: {
    type: [String, Number],
    default: null
  },
  chartType: {
    type: String,
    default: 'pie'
  },
  unitSymbol: {
    type: String,
    default: '%'
  },
  decimalSeparator: {
    type: String,
    default: ','
  },
  itemNounSingular: {
    type: String,
    default: 'ítem'
  },
  itemNounPlural: {
    type: String,
    default: 'ítems'
  },
  emptyTitle: {
    type: String,
    default: 'Sin datos en corte'
  },
  emptySubtitle: {
    type: String,
    default: ''
  },
  originMissing: {
    type: Boolean,
    default: false
  },
  height: {
    type: [Number, String],
    default: 225
  },
  replayKey: {
    type: Number,
    default: 0
  }
})

const emit = defineEmits([
  'select',
  'select-key',
  'chart-click',
  'hover',
  'hover-out',
  'axis-pointer',
  'legend-change'
])

const containerRef = ref(null)
let chartInstance = null
let resizeObserver = null
let resizeRafId = 0
let lastModalitySignature = ''

const resolvedOption = computed(() => {
  if (props.option && typeof props.option === 'object') {
    return props.option
  }
  return buildSliceInteractiveChartOption({
    slices: props.slices || [],
    activeKey: props.activeKey,
    chartType: props.chartType,
    unitSymbol: props.unitSymbol,
    decimalSeparator: props.decimalSeparator,
    itemNounSingular: props.itemNounSingular,
    itemNounPlural: props.itemNounPlural,
    emptyTitle: props.emptyTitle,
    emptySubtitle: props.emptySubtitle,
    originMissing: props.originMissing
  })
})

const containerStyle = computed(() => ({
  height: typeof props.height === 'number' ? `${props.height}px` : props.height,
  width: '100%'
}))

function resolveModalitySignature(opt) {
  const seriesList = Array.isArray(opt?.series)
    ? opt.series
    : opt?.series
      ? [opt.series]
      : []
  const xAxes = Array.isArray(opt?.xAxis) ? opt.xAxis : opt?.xAxis ? [opt.xAxis] : []
  const yAxes = Array.isArray(opt?.yAxis) ? opt.yAxis : opt?.yAxis ? [opt.yAxis] : []
  const rootPalette = Array.isArray(opt?.color) ? opt.color.join(',') : ''
  const isStandalonePie =
    seriesList.length === 1 && seriesList[0]?.type === 'pie'
  const sSig = seriesList
    .map((s) => {
      const dataList = Array.isArray(s?.data) ? s.data : []
      const itemsSig = dataList
        .map((d) => {
          const itemKey = d?.itemKey || d?.seriesKey || d?.name || ''
          const rawColor =
            typeof d?.itemStyle?.color === 'string'
              ? d.itemStyle.color
              : typeof d?.color === 'string'
                ? d.color
                : ''
          const valFlag = isStandalonePie
            ? String(d?.value ?? '')
            : Number(d?.value || 0) > 0
              ? '1'
              : '0'
          return `${itemKey}:${rawColor}:${valFlag}`
        })
        .join(',')
      return `${s?.type || ''}:${s?.id || ''}:${s?.name || ''}[${itemsSig}]`
    })
    .join('|')
  const xSig = xAxes
    .map((x) => `${x?.type || ''}:${x?.id || ''}:${Boolean(x?.inverse)}:${(x?.data || []).join(',')}`)
    .join('|')
  const ySig = yAxes
    .map((y) => `${y?.type || ''}:${y?.id || ''}:${Boolean(y?.inverse)}:${(y?.data || []).join(',')}`)
    .join('|')
  return `${rootPalette}__${sSig}__${xSig}__${ySig}`
}

function buildNormalizedEventPayload(params) {
  const dataObj = params?.data && typeof params.data === 'object' ? params.data : null
  return {
    seriesName: params?.seriesName || '',
    seriesId: params?.seriesId || '',
    seriesType: params?.seriesType || '',
    seriesKey: dataObj?.seriesKey || '',
    itemName: params?.name || dataObj?.name || '',
    itemKey: dataObj?.itemKey || dataObj?.key || '',
    dataIndex: typeof params?.dataIndex === 'number' ? params.dataIndex : -1,
    seriesIndex: typeof params?.seriesIndex === 'number' ? params.seriesIndex : -1,
    value: params?.value,
    percent: params?.percent,
    rawParams: params
  }
}

function applyOptionToChart(opt, forceReplay = false) {
  if (!chartInstance || !opt || typeof opt !== 'object') return
  const normalizedOpt = {
    animation: true,
    animationDuration: 750,
    animationEasing: 'cubicOut',
    animationDurationUpdate: 480,
    animationEasingUpdate: 'cubicInOut',
    ...opt
  }
  const seriesList = Array.isArray(normalizedOpt?.series)
    ? normalizedOpt.series
    : normalizedOpt?.series
      ? [normalizedOpt.series]
      : []
  const isStandalonePie =
    seriesList.length === 1 && seriesList[0]?.type === 'pie'
  const nextSignature = resolveModalitySignature(normalizedOpt)
  const modalityChanged = Boolean(
    lastModalitySignature && nextSignature !== lastModalitySignature
  )
  lastModalitySignature = nextSignature

  if (forceReplay || modalityChanged || isStandalonePie) {
    chartInstance.clear()
    chartInstance.setOption(normalizedOpt, { notMerge: true, lazyUpdate: false })
    return
  }
  chartInstance.setOption(normalizedOpt, {
    notMerge: false,
    replaceMerge: ['series', 'xAxis', 'yAxis', 'legend', 'tooltip'],
    lazyUpdate: false
  })
}

function scheduleChartResize() {
  if (typeof requestAnimationFrame !== 'function') {
    const el = containerRef.value
    if (!el || el.clientWidth <= 0 || el.clientHeight <= 0) return
    if (!chartInstance) {
      mountEChart()
    } else {
      chartInstance.resize()
    }
    return
  }
  if (resizeRafId) cancelAnimationFrame(resizeRafId)
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = 0
    const el = containerRef.value
    if (!el || el.clientWidth <= 0 || el.clientHeight <= 0) return
    if (!chartInstance) {
      mountEChart()
      return
    }
    try {
      chartInstance.resize()
    } catch {
      // Ignorar si el nodo está oculto temporalmente
    }
  })
}

function ensureResizeObserver(el) {
  if (!el) return
  if (typeof ResizeObserver !== 'undefined') {
    if (!resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        scheduleChartResize()
      })
      resizeObserver.observe(el)
    }
  } else if (typeof window !== 'undefined') {
    window.addEventListener('resize', scheduleChartResize, { passive: true })
  }
}

function syncHoveredHighlight(nextKey) {
  if (!chartInstance) return
  try {
    chartInstance.dispatchAction({ type: 'downplay', seriesIndex: 0 })
    if (!nextKey) return
    const series0 = resolvedOption.value?.series?.[0]
    const dataList = Array.isArray(series0?.data) ? series0.data : []
    const dataIndex = dataList.findIndex(
      (d) => d?.itemKey === nextKey || d?.id === nextKey || d?.name === nextKey
    )
    if (dataIndex >= 0) {
      chartInstance.dispatchAction({ type: 'highlight', seriesIndex: 0, dataIndex })
    }
  } catch {
    // Ignorar si la serie aún no está montada
  }
}

function mountEChart() {
  const el = containerRef.value
  if (!el) return

  ensureResizeObserver(el)
  if (chartInstance) return
  if (el.clientWidth <= 0 || el.clientHeight <= 0) return

  chartInstance = init(el, null, { renderer: 'canvas' })
  applyOptionToChart(resolvedOption.value, props.replayKey > 0)

  chartInstance.on('click', (params) => {
    emit('chart-click', params)
    const payload = buildNormalizedEventPayload(params)
    emit('select', payload)
    if (payload.itemKey) {
      emit('select-key', payload.itemKey)
    }
  })

  chartInstance.on('mouseover', (params) => {
    emit('hover', buildNormalizedEventPayload(params))
  })

  chartInstance.on('globalout', () => {
    emit('hover-out')
  })

  chartInstance.on('updateAxisPointer', (event) => {
    emit('axis-pointer', event)
  })

  chartInstance.on('legendselectchanged', (event) => {
    emit('legend-change', event)
  })
}

watch(
  resolvedOption,
  (nextOpt) => {
    if (!chartInstance) {
      nextTick(() => mountEChart())
      return
    }
    applyOptionToChart(nextOpt, false)
  },
  { deep: false }
)

watch(
  () => props.replayKey,
  () => {
    if (!chartInstance) return
    applyOptionToChart(resolvedOption.value, true)
  }
)

watch(
  () => props.hoveredKey,
  (nextKey) => {
    syncHoveredHighlight(nextKey)
  }
)

onMounted(() => {
  mountEChart()
})

onBeforeUnmount(() => {
  if (resizeRafId && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(resizeRafId)
    resizeRafId = 0
  }
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', scheduleChartResize)
  }
  if (chartInstance) {
    chartInstance.dispose()
    chartInstance = null
  }
})
</script>

<template>
  <div
    ref="containerRef"
    class="epic-echart-surface select-none"
    :style="containerStyle"
  />
</template>

<style scoped>
.epic-echart-surface {
  position: relative;
  min-width: 0;
  overflow: visible !important;
}
</style>
