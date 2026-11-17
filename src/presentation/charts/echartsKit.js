/**
 * ============================================================================
 * Kit de Gráficas Apache ECharts (estilo "video original")
 * Capa: Presentation / Charts
 * Descripción:
 *   Registro tree-shaken de ECharts + constructor único `buildEChartOption`
 *   que traduce un modelo de datos neutro (items + series) a las 3 modalidades
 *   `bar` | `area` | `donut` con transición universal fluida entre ellas.
 *
 *   Reglas visuales:
 *   - Torta/Dona: anillo SIN borde negro entre tajadas (solo `padAngle`),
 *     `borderRadius: 6`, `shadowBlur: 15` y expansión al hover (`scale: true`,
 *     `scaleSize: 8`). Los datos se pintan como etiquetas externas con línea guía
 *     y `moveOverlap`, para que las tajadas pequeñas no se pisen; el detalle
 *     completo vive en un tooltip flotante oscuro.
 *   - Área: `smooth: 0.4`, línea con `shadowBlur: 12` y relleno vertical
 *     `LinearGradient` (0.38 → 0.02).
 *   - Barras: bordes superiores redondeados `[6, 6, 0, 0]`, degradado vertical y
 *     `emphasis: { focus: 'series', blurScope: 'coordinateSystem' }` con series
 *     inactivas atenuadas al 25%.
 *   - `animationDuration: 600` con `cubicOut`. El cambio Barras | Área | Torta remonta
 *     la gráfica (ver `EpicEChart.vue`) para que entre con animación sin quedarse pegada.
 * ============================================================================
 */

import { use, graphic } from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, TitleComponent } from 'echarts/components'
import { UniversalTransition, LabelLayout } from 'echarts/features'
import { CanvasRenderer } from 'echarts/renderers'

use([
  BarChart,
  LineChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  TitleComponent,
  UniversalTransition,
  LabelLayout,
  CanvasRenderer
])

export const CHART_BG = '#0B0F17'
export const DIM_ALPHA = 0.25

/** Convierte `#RRGGBB` a `rgba(r, g, b, a)`. */
export function withAlpha(hex, alpha = 1) {
  const clean = String(hex || '#22D3EE').replace('#', '').trim()
  if (clean.length !== 6) return `rgba(34, 211, 238, ${alpha})`
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const TOOLTIP_BASE = Object.freeze({
  backgroundColor: 'rgba(11, 15, 23, 0.96)',
  borderColor: 'rgba(255, 255, 255, 0.12)',
  borderWidth: 1,
  padding: [10, 12],
  confine: true,
  textStyle: { color: '#E2E8F0', fontSize: 12, fontFamily: 'inherit' },
  extraCssText:
    'border-radius:12px;box-shadow:0 10px 32px rgba(0,0,0,0.55);backdrop-filter:blur(8px);'
})

const verticalGradient = (hex, from = 1, to = 0.55) =>
  new graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: withAlpha(hex, from) },
    { offset: 1, color: withAlpha(hex, to) }
  ])

function dimmedHex(item) {
  return item?.dimmed ? DIM_ALPHA : 1
}

function defaultFormat(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return '0'
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',')
}

/**
 * @typedef {Object} ChartItem
 * @property {string} key
 * @property {string} name        Etiqueta corta (eje X / nombre de tajada)
 * @property {string} [fullName]  Etiqueta completa para el tooltip
 * @property {string} color       Color base `#RRGGBB`
 * @property {boolean} [dimmed]   Atenuado al 25% por filtro de leyenda
 * @property {string[]} [detail]  Líneas extra del tooltip
 *
 * @typedef {Object} ChartSeries
 * @property {string} key
 * @property {string} name
 * @property {string} color
 * @property {number[]} values
 * @property {boolean} [dimmed]
 *
 * @param {Object} spec
 * @param {'bar'|'area'|'donut'} spec.mode
 * @param {ChartItem[]} spec.items
 * @param {ChartSeries[]} spec.series
 * @param {boolean} [spec.distributed]  Barras/puntos coloreados por item (serie única)
 * @param {boolean} [spec.stacked]
 * @param {number[]} [spec.donutValues] Valores por item para el anillo (por defecto serie[0])
 * @param {{value:string,label:string}} [spec.donutCenter]
 * @param {(v:number, ctx?:Object)=>string} [spec.formatValue]
 * @param {(v:number)=>string} [spec.formatAxis]
 * @param {number} [spec.yMax]
 * @param {boolean} [spec.rotateLabels]
 */
export function buildEChartOption(spec) {
  const {
    mode = 'donut',
    items = [],
    series = [],
    distributed = false,
    stacked = false,
    donutValues = null,
    donutCenter = null,
    donutShowPercent = true,
    formatValue = defaultFormat,
    formatAxis = formatValue,
    yMax = undefined,
    rotateLabels = false
  } = spec

  const animation = {
    animation: true,
    animationDuration: 600,
    animationEasing: 'cubicOut',
    animationDurationUpdate: 600,
    animationEasingUpdate: 'cubicOut'
  }

  // --------------------------------------------------------------------------
  // DONA / TORTA: anillo limpio, sin porcentajes encima de las tajadas
  // --------------------------------------------------------------------------
  if (mode === 'donut') {
    const values = donutValues || series[0]?.values || []
    const data = items.map((item, idx) => {
      const alpha = dimmedHex(item)
      return {
        id: item.key,
        name: item.name,
        value: Number(values[idx]) || 0,
        itemStyle: {
          color: withAlpha(item.color, alpha),
          shadowColor: withAlpha(item.color, 0.45 * alpha)
        },
        // Filtro dinámico: las tajadas atenuadas ocultan su etiqueta
        label: { show: !item.dimmed && (Number(values[idx]) || 0) > 0 },
        labelLine: { show: !item.dimmed && (Number(values[idx]) || 0) > 0 },
        _item: item
      }
    })

    return {
      ...animation,
      backgroundColor: 'transparent',
      color: items.map((i) => i.color),
      title: donutCenter
        ? {
            text: donutCenter.value,
            subtext: donutCenter.label,
            left: 'center',
            top: 'center',
            itemGap: 2,
            textStyle: { color: '#FFFFFF', fontSize: 28, fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" },
            subtextStyle: { color: '#CBD5E1', fontSize: 12, fontWeight: 600, fontFamily: "'Plus Jakarta Sans', sans-serif" }
          }
        : undefined,
      tooltip: {
        ...TOOLTIP_BASE,
        trigger: 'item',
        formatter: (p) => {
          const item = p.data?._item
          const title = escapeHtml(item?.fullName || p.name)
          const lines = (item?.detail || []).map(
            (l) => `<div style="color:#94A3B8;font-size:11px;margin-top:2px">${escapeHtml(l)}</div>`
          )
          return (
            `<div style="font-weight:800;color:#FFFFFF;margin-bottom:4px">${title}</div>` +
            `<div style="display:flex;align-items:center;gap:6px">${p.marker}` +
            `<strong>${escapeHtml(formatValue(p.value, { item, percent: p.percent }))}</strong>` +
            `<span style="color:#94A3B8">· ${defaultFormat(p.percent)}% del anillo</span></div>` +
            lines.join('')
          )
        }
      },
      series: [
        {
          id: 's0',
          type: 'pie',
          radius: ['48%', '72%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: true,
          minAngle: 14,
          // Separación entre tajadas SIN borde negro: solo un pequeño ángulo de relleno
          padAngle: 2,
          itemStyle: {
            borderRadius: 6,
            borderWidth: 0,
            shadowBlur: 15,
            shadowColor: 'rgba(34, 211, 238, 0.35)'
          },
          // Datos pintados en la gráfica: etiquetas externas con línea guía sin duplicar porcentajes
          label: {
            show: true,
            position: 'outside',
            alignTo: 'none',
            bleedMargin: 4,
            fontFamily: 'inherit',
            formatter: (p) => {
              const item = p.data?._item
              const val = String(formatValue(p.value, { item, percent: p.percent, label: true }) || '')
              const hasPct = val.includes('%')
              const pct = !hasPct && donutShowPercent ? ` · ${defaultFormat(p.percent)}%` : ''
              return `{n|${p.name}}\n{v|${val}${pct}}`
            },
            rich: {
              n: { color: '#E2E8F0', fontSize: 11.5, fontWeight: 600, lineHeight: 15 },
              v: { color: '#FFFFFF', fontSize: 12, fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif", lineHeight: 16 }
            }
          },
          labelLine: {
            show: true,
            length: 8,
            length2: 6,
            smooth: true,
            lineStyle: { color: 'rgba(255, 255, 255, 0.28)', width: 1 }
          },
          labelLayout: { hideOverlap: true, moveOverlap: 'shiftY' },
          emphasis: {
            scale: true,
            scaleSize: 8,
            itemStyle: { borderWidth: 0, shadowBlur: 26 }
          },
          data
        }
      ]
    }
  }

  // --------------------------------------------------------------------------
  // BARRAS / ÁREA: ejes cartesianos
  // --------------------------------------------------------------------------
  const isArea = mode === 'area'
  const lastIdx = series.length - 1

  const cartesianSeries = series.map((s, sIdx) => {
    const sAlpha = s.dimmed ? DIM_ALPHA : 1
    const data = items.map((item, idx) => {
      const base = distributed ? item.color : s.color
      const alpha = distributed ? dimmedHex(item) : sAlpha
      const value = Number(s.values[idx]) || 0
      return {
        id: `${s.key}:${item.key}`,
        name: item.name,
        value,
        // Punto seleccionado por el filtro: más grande; atenuado: más pequeño
        symbolSize: item.focused ? 13 : item.dimmed && distributed ? 6 : 8,
        itemStyle: isArea
          ? { color: withAlpha(base, alpha), borderColor: '#FFFFFF', borderWidth: 2 }
          : {
              color: verticalGradient(base, alpha, 0.5 * alpha),
              borderRadius:
                stacked && sIdx !== lastIdx ? [0, 0, 0, 0] : [6, 6, 0, 0],
              shadowBlur: 10,
              shadowColor: withAlpha(base, 0.28 * alpha)
            },
        _item: item,
        _series: s
      }
    })

    const common = {
      id: `s${sIdx}`,
      name: s.name,
      data,
      emphasis: { focus: 'series', blurScope: 'coordinateSystem' },
      blur: { itemStyle: { opacity: DIM_ALPHA }, lineStyle: { opacity: DIM_ALPHA }, areaStyle: { opacity: DIM_ALPHA } },
      label: {
        show: !(isArea && stacked),
        position: stacked ? 'inside' : 'top',
        // Datos pintados en la gráfica: en multi-serie cada etiqueta toma el color de su serie
        color: series.length > 1 && !stacked ? s.color : '#F8FAFC',
        textBorderColor: '#070A0F',
        textBorderWidth: 3,
        fontSize: 12,
        fontWeight: 800,
        fontFamily: 'inherit',
        formatter: (p) => {
          const v = Number(p.value) || 0
          if (v <= 0) return ''
          if (p.data?._item?.dimmed && distributed) return ''
          if (p.data?._series?.dimmed) return ''
          return formatValue(v, { item: p.data?._item, series: p.data?._series })
        }
      },
      // Evita que los valores de varias series se pisen (p. ej. 7d / 8d / 10d en el mismo punto)
      labelLayout: stacked ? undefined : { moveOverlap: 'shiftY' }
    }

    if (isArea) {
      return {
        ...common,
        type: 'line',
        stack: stacked ? 'total' : undefined,
        smooth: stacked ? 0.45 : 0.4,
        symbol: 'circle',
        symbolSize: stacked ? 6 : 8,
        showSymbol: true,
        lineStyle: {
          width: stacked ? 2.4 : 3.2,
          color: withAlpha(s.color, sAlpha),
          shadowBlur: stacked ? 6 : 12,
          shadowColor: withAlpha(s.color, (stacked ? 0.35 : 0.7) * sAlpha)
        },
        areaStyle: {
          color: new graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: withAlpha(s.color, (stacked ? 0.48 : 0.38) * sAlpha) },
            { offset: 1, color: withAlpha(s.color, stacked ? 0.06 * sAlpha : 0.02) }
          ])
        },
        emphasis: {
          focus: 'series',
          blurScope: 'coordinateSystem',
          scale: 1.4,
          lineStyle: { width: stacked ? 3 : 3.8 }
        }
      }
    }

    return {
      ...common,
      type: 'bar',
      stack: stacked ? 'total' : undefined,
      barMaxWidth: 44,
      barCategoryGap: '34%'
    }
  })

  return {
    ...animation,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'inherit' },
    grid: { left: 8, right: 14, top: 30, bottom: 4, containLabel: true },
    tooltip: {
      ...TOOLTIP_BASE,
      trigger: 'axis',
      axisPointer: {
        type: isArea && stacked ? 'line' : 'shadow',
        shadowStyle: { color: 'rgba(255, 255, 255, 0.04)' },
        lineStyle: { color: 'rgba(255, 255, 255, 0.22)' }
      },
      formatter: (params) => {
        const list = Array.isArray(params) ? params : [params]
        const first = list[0]
        const item = first?.data?._item
        const title = escapeHtml(item?.fullName || first?.name || '')
        const rows = list
          .map(
            (p) =>
              `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:3px">` +
              `<span>${p.marker}${escapeHtml(p.seriesName)}</span>` +
              `<strong style="color:#FFFFFF">${escapeHtml(
                formatValue(p.value, { item: p.data?._item, series: p.data?._series, tooltip: true })
              )}</strong></div>`
          )
          .join('')
        const totalRow =
          isArea && stacked && list.length > 1
            ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:6px;padding-top:5px;border-top:1px solid rgba(255,255,255,0.12);color:#22D3EE">` +
              `<span style="font-weight:700">Total acumulado</span>` +
              `<strong>${escapeHtml(
                formatValue(
                  list.reduce((acc, p) => acc + (Number(p.value) || 0), 0),
                  { item, tooltip: true }
                )
              )}</strong></div>`
            : ''
        const detail = (item?.detail || [])
          .map(
            (l) => `<div style="color:#94A3B8;font-size:11px;margin-top:3px">${escapeHtml(l)}</div>`
          )
          .join('')
        return `<div style="font-weight:800;color:#FFFFFF">${title}</div>${rows}${totalRow}${detail}`
      }
    },
    xAxis: {
      type: 'category',
      boundaryGap: !(isArea && stacked),
      data: items.map((i) => i.name),
      axisLine: { lineStyle: { color: 'rgba(255, 255, 255, 0.10)' } },
      axisTick: { show: false },
      axisLabel: {
        color: '#CBD5E1',
        fontSize: 12,
        fontWeight: 600,
        interval: 0,
        rotate: rotateLabels ? 25 : 0,
        hideOverlap: true
      }
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: yMax,
      splitNumber: 4,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: 'rgba(255, 255, 255, 0.06)', type: 'dashed' } },
      axisLabel: { color: '#94A3B8', fontSize: 11.5, formatter: (v) => formatAxis(v) }
    },
    series: cartesianSeries
  }
}
