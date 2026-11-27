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

// ============================================================================
// Helper Puro Unificado (pie / bars / hbars / area) para Calidad QA y Flujo
// ============================================================================

const horizontalGradient = (hex, from = 0.55, to = 1) =>
  new graphic.LinearGradient(0, 0, 1, 0, [
    { offset: 0, color: withAlpha(hex, from) },
    { offset: 1, color: withAlpha(hex, to) }
  ])

function normalizeSliceUnitMode(unitSymbol) {
  const raw = String(unitSymbol || '%').trim().toLowerCase()
  if (raw === 'days' || raw === 'días' || raw === 'dias') return 'days'
  if (raw === 'count' || raw === 'cant.' || raw === 'cant') return 'count'
  return 'pct'
}

function normalizeSliceChartType(chartType) {
  const raw = String(chartType || 'pie').trim().toLowerCase()
  if (raw === 'bars' || raw === 'bar') return 'bars'
  if (raw === 'hbars' || raw === 'hbar') return 'hbars'
  if (raw === 'area' || raw === 'line') return 'area'
  return 'pie'
}

function resolveSliceMetricVal(item, unitMode) {
  return unitMode === 'days'
    ? Math.max(0, Number(item?.days || 0))
    : Math.max(0, Number(item?.count || 0))
}

export function formatSliceDecimal(val, sep = ',') {
  const num = Number(val)
  if (!Number.isFinite(num)) return '0'
  const rounded = Math.round(num * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', sep)
}

function wrapPieLabelTitle(rawTitle, maxChars = 14) {
  const clean = String(rawTitle || '').trim()
  if (clean.length <= maxChars || !clean.includes(' ')) return clean
  const words = clean.split(/\s+/)
  const lines = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (candidate.length <= maxChars || !current) {
      current = candidate
    } else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines.join('\n')
}

function formatPieSecondLine(item, unitMode, sharePct, sep) {
  const pctTxt = `${formatSliceDecimal(sharePct, sep)}%`
  const cnt = Math.max(0, Number(item?.rawCount ?? item?.count ?? 0))
  if (item?.hoursText && unitMode === 'hours') {
    return `${item.hoursText} (${pctTxt} · ${cnt})`
  }
  if (unitMode === 'days') {
    const daysTxt = item?.daysText || `${formatSliceDecimal(item?.days || 0, sep)}d`
    return `${daysTxt} (${cnt})`
  }
  if (unitMode === 'count') return `${cnt} (${pctTxt})`
  return `${pctTxt} (${cnt})`
}

function buildNormalizedClassicPieData(safeList, labelLineCfg = {}) {
  const lineLen = Number(labelLineCfg.length ?? 14)
  const lineLen2 = Number(labelLineCfg.length2 ?? 12)
  const lineSmooth = labelLineCfg.smooth ?? 0.12
  const lineWidth = Number(labelLineCfg.lineStyle?.width ?? 1.4)
  const totalPositiveValue = safeList.reduce(
    (acc, item) => acc + (item?.itemKey === 'empty' ? 0 : Math.max(0, Number(item?.value || 0))),
    0
  )
  if (totalPositiveValue <= 0) {
    const emptyItem = safeList.find((it) => it?.itemKey === 'empty') || {}
    return {
      totalPositiveValue: 0,
      normalizedData: [
        {
          id: 'empty',
          itemKey: 'empty',
          name: emptyItem.name || 'Sin tareas',
          value: 1,
          rawCount: Number(emptyItem.rawCount || 0),
          customSecondLine: emptyItem.customSecondLine || '',
          silent: Boolean(emptyItem.silent),
          color: '#334155',
          itemStyle: {
            color: '#334155',
            borderColor: 'transparent',
            borderWidth: 0,
            borderRadius: 5,
            shadowBlur: 0,
            shadowColor: 'transparent'
          },
          labelLine: {
            show: true,
            length: lineLen,
            length2: lineLen2,
            smooth: lineSmooth,
            lineStyle: { color: '#64748B', width: lineWidth, opacity: 0.85 }
          }
        }
      ]
    }
  }

  const normalizedData = safeList
    .filter((item) => item?.itemKey === 'empty' || Number(item?.value || 0) > 0)
    .map((item) => {
      const numVal = Math.max(0, Number(item?.value || 0))
      const baseColor = item?.color || item?.itemStyle?.color || '#0ea5e9'
      const dimmed = Boolean(item?.dimmed)
      const alpha = dimmed ? DIM_ALPHA : 1
      const isActive = Boolean(item?.isActive || item?.selected)
      const sliceColor = withAlpha(baseColor, alpha)
      return {
        ...item,
        value: numVal,
        color: sliceColor,
        label: { ...(item?.label || {}), show: true, opacity: dimmed ? 0.35 : 1 },
        labelLine: {
          show: true,
          length: lineLen,
          length2: lineLen2,
          smooth: lineSmooth,
          lineStyle: {
            color: baseColor,
            width: lineWidth,
            opacity: dimmed ? 0.25 : 0.92
          }
        },
        itemStyle: {
          color: sliceColor,
          borderColor: 'transparent',
          borderWidth: 0,
          borderRadius: 5,
          shadowBlur: dimmed ? 3 : isActive ? 11 : 7,
          shadowColor: withAlpha(baseColor, dimmed ? 0.1 : isActive ? 0.42 : 0.28)
        },
        emphasis: {
          itemStyle: {
            color: sliceColor,
            borderColor: 'transparent',
            borderWidth: 0,
            shadowBlur: 12,
            shadowColor: withAlpha(baseColor, 0.45)
          }
        }
      }
    })

  return { totalPositiveValue, normalizedData }
}

/**
 * Constructor único de serie Pie/Donut con resplandor contenido y líneas guía
 * coloreadas por tajada (`borderWidth: 0`, `padAngle`, centro despejado y
 * etiquetas externas sin invadir jamás el anillo).
 */
export function buildClassicSolidPieSeries({
  id = 'solid-pie',
  name = 'Distribución',
  radius = ['38%', '56%'],
  center = ['50%', '50%'],
  data = [],
  tooltip = undefined,
  unitMode = 'pct',
  isHours = false,
  minAngle = 10,
  minShowLabelAngle = 0,
  padAngle = 2,
  selectedOffset = 5,
  decimalSeparator = ',',
  labelLine = undefined,
  labelLayout = { hideOverlap: false }
} = {}) {
  const safeList = Array.isArray(data) ? data : []
  const resolvedRadius = Array.isArray(radius) ? radius : ['38%', String(radius || '56%')]
  const mergedLabelLine = {
    length: 14,
    length2: 12,
    smooth: 0.12,
    lineStyle: { width: 1.4, opacity: 0.92 },
    ...(labelLine || {})
  }
  const { totalPositiveValue, normalizedData } = buildNormalizedClassicPieData(safeList, mergedLabelLine)
  const sliceColors = normalizedData.map((it) => it.color || '#0ea5e9')
  const hasMultiple = normalizedData.length > 1

  return {
    id,
    name,
    type: 'pie',
    colorBy: 'data',
    color: sliceColors,
    universalTransition: false,
    radius: resolvedRadius,
    center,
    padAngle: hasMultiple ? padAngle : 0,
    minAngle: hasMultiple ? minAngle : 0,
    minShowLabelAngle: totalPositiveValue > 0 ? minShowLabelAngle : 0,
    selectedMode: 'single',
    selectedOffset,
    avoidLabelOverlap: true,
    animationType: 'scale',
    animationDuration: 600,
    animationEasing: 'cubicOut',
    itemStyle: {
      borderColor: 'transparent',
      borderWidth: 0,
      borderRadius: 5,
      shadowBlur: totalPositiveValue > 0 ? 7 : 0,
      shadowColor: totalPositiveValue > 0 ? withAlpha(sliceColors[0], 0.26) : 'transparent'
    },
    label: {
      show: true,
      valueAnimation: false,
      position: 'outside',
      alignTo: 'none',
      bleedMargin: 6,
      minMargin: 6,
      distanceToLabelLine: 5,
      color: isHours ? '#22D3EE' : '#CBD5E1',
      fontSize: 10.5,
      fontWeight: 700,
      fontFamily: "'Space Grotesk', ui-monospace, monospace",
      lineHeight: 14,
      textBorderColor: 'transparent',
      textBorderWidth: 0,
      formatter: (p) => {
        const d = p?.data || {}
        const wrappedTitle = wrapPieLabelTitle(p?.name || '', 14)
        if (d.itemKey === 'empty') {
          return d.customSecondLine ? `{name|${wrappedTitle}}\n${d.customSecondLine}` : `{name|${wrappedTitle}}`
        }
        if (Number(p?.value || 0) <= 0) return ''
        if (d.customSecondLine) {
          return `{name|${wrappedTitle}}\n${d.customSecondLine}`
        }
        const effectiveMode = isHours ? 'hours' : unitMode
        const secondLine = formatPieSecondLine(d, effectiveMode, Number(p?.percent || 0), decimalSeparator)
        return `{name|${wrappedTitle}}\n${secondLine}`
      },
      rich: {
        name: {
          color: '#F8FAFC',
          fontSize: 10.5,
          fontWeight: 600,
          fontFamily: "'Plus Jakarta Sans', Inter, sans-serif",
          lineHeight: 14,
          textBorderColor: 'transparent',
          textBorderWidth: 0
        }
      }
    },
    labelLine: {
      show: true,
      ...mergedLabelLine
    },
    labelLayout,
    emphasis: {
      disabled: totalPositiveValue <= 0,
      scale: true,
      scaleSize: 5,
      itemStyle: { borderColor: 'transparent', borderWidth: 0, shadowBlur: 12 }
    },
    ...(tooltip ? { tooltip } : {}),
    data: normalizedData
  }
}

function formatSliceCartesianLabel(item, unitMode, sharePct, sep) {
  const cnt = Math.max(0, Number(item?.count || 0))
  if (unitMode === 'days') return `${formatSliceDecimal(item?.days || 0, sep)}d (${cnt})`
  if (unitMode === 'count') return `${cnt} (${formatSliceDecimal(sharePct, sep)}%)`
  return `${formatSliceDecimal(sharePct, sep)}% (${cnt})`
}

function buildSliceTooltipHtml(ctx) {
  const { item, unitMode, sharePct, sep, nounSingular, nounPlural, marker } = ctx
  const title = escapeHtml(item?.fullLabel || item?.label || '')
  const cnt = Math.max(0, Number(item?.count || 0))
  const noun = cnt === 1 ? nounSingular : nounPlural
  const pctTxt = `${formatSliceDecimal(sharePct, sep)}%`
  let metricTxt = `${pctTxt} (${cnt} ${noun})`
  if (unitMode === 'days') {
    metricTxt = `Ciclo Dev: ${formatSliceDecimal(item?.days || 0, sep)}d prom. (${cnt} ${noun})`
  } else if (unitMode === 'count') {
    metricTxt = `${cnt} ${noun} (${pctTxt})`
  }
  const extraLine = item?.tooltipExtra
    ? `<div style="color:#A3E635;font-size:11px;font-weight:600;margin-top:3px">${escapeHtml(item.tooltipExtra)}</div>`
    : ''
  return (
    `<div style="font-weight:800;color:#FFFFFF;margin-bottom:4px">${title}</div>` +
    `<div style="display:flex;align-items:center;gap:6px">${marker || ''}` +
    `<span style="color:#E2E8F0;font-weight:600">${escapeHtml(metricTxt)}</span></div>` +
    extraLine
  )
}

function buildEmptySlicePieOption(ctx) {
  const { animation, emptyTitle, emptySubtitle } = ctx
  const message = emptySubtitle ? `${emptyTitle}\n${emptySubtitle}` : emptyTitle
  return {
    ...animation,
    backgroundColor: 'transparent',
    tooltip: { show: false },
    graphic: [
      {
        type: 'text',
        left: 'center',
        top: 'middle',
        style: {
          text: message,
          textAlign: 'center',
          fill: '#94A3B8',
          fontSize: 11.5,
          fontWeight: 600,
          lineHeight: 17,
          fontFamily: 'inherit'
        }
      }
    ],
    series: []
  }
}

function buildSlicePieOption(ctx) {
  const { positives, activeKey, unitMode, sep, nounSingular, nounPlural, animation } = ctx
  const hasActive = Boolean(activeKey && positives.some((it) => it.key === activeKey))
  const data = positives.map((it) => ({
    id: it.key,
    itemKey: it.key,
    name: it.label,
    value: it.metricVal,
    rawCount: it.count,
    days: it.days,
    color: it.color,
    selected: activeKey === it.key,
    isActive: activeKey === it.key,
    dimmed: Boolean(hasActive && activeKey !== it.key),
    _item: it
  }))

  return {
    ...animation,
    backgroundColor: 'transparent',
    color: positives.map((it) => it.color),
    tooltip: {
      ...TOOLTIP_BASE,
      trigger: 'item',
      formatter: (p) =>
        buildSliceTooltipHtml({
          item: p.data?._item,
          unitMode,
          sharePct: Number(p.percent || 0),
          sep,
          nounSingular,
          nounPlural,
          marker: p.marker
        })
    },
    series: [
      buildClassicSolidPieSeries({
        id: 'slice-pie',
        name: 'Distribución',
        radius: ['38%', '56%'],
        center: ['50%', '50%'],
        unitMode,
        minAngle: 10,
        minShowLabelAngle: 0,
        padAngle: 2,
        decimalSeparator: sep,
        labelLine: { length: 14, length2: 12, smooth: 0.12 },
        data
      })
    ]
  }
}

function measureCartesianSlices(items, unitMode, sep) {
  const visCountSum = items.reduce((acc, it) => acc + it.count, 0)
  const visMetricSum = items.reduce((acc, it) => acc + it.metricVal, 0)
  return items.map((it) => {
    const rawShare = visCountSum > 0 ? (it.count / visCountSum) * 100 : Number(it.pct || 0)
    const daysShare = visMetricSum > 0 ? (it.metricVal / visMetricSum) * 100 : 0
    const sharePct = unitMode === 'days' ? daysShare : rawShare
    const yVal = unitMode === 'pct' ? sharePct : it.metricVal
    return { ...it, sharePct, yVal, topLabel: formatSliceCartesianLabel(it, unitMode, sharePct, sep) }
  })
}

function buildCartesianPointStyle(color, alpha, isArea, isHorizontal) {
  if (isArea) {
    return { color: withAlpha(color, alpha), borderColor: '#FFFFFF', borderWidth: 2 }
  }
  const grad = isHorizontal
    ? horizontalGradient(color, 0.5 * alpha, alpha)
    : verticalGradient(color, alpha, 0.5 * alpha)
  return {
    color: grad,
    borderRadius: isHorizontal ? [0, 6, 6, 0] : [6, 6, 0, 0],
    shadowBlur: 10,
    shadowColor: withAlpha(color, 0.28 * alpha)
  }
}

function buildCartesianSeriesItem(ctx) {
  const { measured, chartType, activeKey } = ctx
  const hasActive = Boolean(activeKey && measured.some((it) => it.key === activeKey))
  const isHorizontal = chartType === 'hbars'
  const isArea = chartType === 'area'
  const data = measured.map((m) => {
    const alpha = hasActive && activeKey !== m.key ? DIM_ALPHA : 1
    return {
      id: m.key,
      itemKey: m.key,
      name: m.shortAxisLabel || m.label,
      value: Math.round(m.yVal * 10) / 10,
      symbolSize: activeKey === m.key ? 12 : 8,
      itemStyle: buildCartesianPointStyle(m.color, alpha, isArea, isHorizontal),
      _item: m
    }
  })
  const primaryColor = measured[0]?.color || '#0ea5e9'
  const base = {
    id: `slice-${chartType}`,
    name: 'Serie',
    data,
    label: {
      show: true,
      position: isHorizontal ? 'right' : 'top',
      distance: 6,
      color: '#F8FAFC',
      textBorderColor: '#070A0F',
      textBorderWidth: 3,
      fontSize: 10.5,
      fontWeight: 700,
      fontFamily: "'Space Grotesk', ui-monospace, monospace",
      formatter: (p) => (Number(p.value || 0) > 0 ? p.data?._item?.topLabel || '' : '')
    },
    labelLayout: { hideOverlap: true, moveOverlap: 'shiftY' }
  }
  if (!isArea) return { ...base, type: 'bar', barMaxWidth: 34, barCategoryGap: '36%' }
  return {
    ...base,
    type: 'line',
    smooth: 0.4,
    symbol: 'circle',
    showSymbol: true,
    lineStyle: { width: 2.8, color: primaryColor, shadowBlur: 12, shadowColor: withAlpha(primaryColor, 0.5) },
    areaStyle: {
      color: new graphic.LinearGradient(0, 0, 0, 1, [
        { offset: 0, color: withAlpha(primaryColor, 0.38) },
        { offset: 1, color: withAlpha(primaryColor, 0.02) }
      ])
    }
  }
}

function formatAxisTickByUnit(v, unitMode, sep) {
  if (unitMode === 'days') return `${formatSliceDecimal(v, sep)}d`
  if (unitMode === 'pct') return `${Math.round(v)}%`
  return String(Math.round(v))
}

function buildSliceCartesianOption(ctx) {
  const { items, chartType, activeKey, unitMode, sep, nounSingular, nounPlural, emptyTitle, animation, originMissing } = ctx
  if (originMissing || items.length === 0) {
    return {
      ...animation,
      backgroundColor: 'transparent',
      graphic: [
        {
          type: 'text',
          left: 'center',
          top: 'middle',
          style: { text: emptyTitle, fill: '#94a3b8', fontSize: 12, fontWeight: 600, fontFamily: 'inherit' }
        }
      ],
      xAxis: { type: 'category', show: false, data: [] },
      yAxis: { type: 'value', show: false },
      series: [{ id: 'slice-cartesian-empty', type: chartType === 'area' ? 'line' : 'bar', data: [] }]
    }
  }

  const measured = measureCartesianSlices(items, unitMode, sep)
  const rawMax = Math.max(0, ...measured.map((m) => m.yVal))
  const yMax = unitMode === 'pct'
    ? Math.min(100, Math.max(25, Math.ceil((rawMax || 20) * 1.24)))
    : Math.max(1, Math.ceil((rawMax || 4) * 1.24))
  const isHorizontal = chartType === 'hbars'
  const isArea = chartType === 'area'

  const catAxis = {
    type: 'category',
    boundaryGap: !isArea,
    inverse: isHorizontal,
    data: measured.map((m) => m.shortAxisLabel || m.label),
    axisLine: { lineStyle: { color: 'rgba(255, 255, 255, 0.10)' } },
    axisTick: { show: false },
    axisLabel: { color: '#94A3B8', fontSize: 10.5, fontWeight: 600, interval: 0, hideOverlap: true }
  }
  const valAxis = {
    type: 'value',
    min: 0,
    max: yMax,
    splitNumber: 3,
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: 'rgba(255, 255, 255, 0.06)', type: 'dashed' } },
    axisLabel: { color: '#64748B', fontSize: 10, formatter: (v) => formatAxisTickByUnit(v, unitMode, sep) }
  }

  return {
    ...animation,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'inherit' },
    grid: { left: 8, right: isHorizontal ? 32 : 12, top: 26, bottom: 6, containLabel: true },
    tooltip: {
      ...TOOLTIP_BASE,
      trigger: 'axis',
      axisPointer: { type: isArea ? 'line' : 'shadow', shadowStyle: { color: 'rgba(255, 255, 255, 0.04)' } },
      formatter: (params) => {
        const first = Array.isArray(params) ? params[0] : params
        const it = first?.data?._item
        return it ? buildSliceTooltipHtml({ item: it, unitMode, sharePct: it.sharePct, sep, nounSingular, nounPlural, marker: first.marker }) : ''
      }
    },
    xAxis: isHorizontal ? valAxis : catAxis,
    yAxis: isHorizontal ? catAxis : valAxis,
    series: [buildCartesianSeriesItem({ measured, chartType, activeKey })]
  }
}

/**
 * Constructor puro unificado (`pie` | `bars` | `hbars` | `area`) homologado con
 * Sección 3 para tarjetas QA de Sección 2 y `PortfolioFlowDonut.vue`.
 */
export function buildSliceInteractiveChartOption(spec = {}) {
  const unitMode = normalizeSliceUnitMode(spec.unitSymbol)
  const chartType = normalizeSliceChartType(spec.chartType)
  const sep = spec.decimalSeparator || ','
  const nounSingular = spec.itemNounSingular || 'ítem'
  const nounPlural = spec.itemNounPlural || 'ítems'
  const emptyTitle = spec.emptyTitle || 'Sin datos en corte'
  const emptySubtitle = spec.emptySubtitle || ''
  const originMissing = Boolean(spec.originMissing)
  const items = (Array.isArray(spec.slices) ? spec.slices : []).map((raw, idx) => ({
    key: String(raw?.key ?? `item-${idx}`),
    label: String(raw?.label ?? ''),
    shortAxisLabel: String(raw?.shortAxisLabel || raw?.label || ''),
    fullLabel: String(raw?.fullLabel || raw?.label || ''),
    color: String(raw?.color || '#0ea5e9'),
    count: Math.max(0, Number(raw?.count || 0)),
    pct: raw?.pct !== undefined && raw?.pct !== null ? Number(raw.pct) : undefined,
    days: raw?.days !== undefined && raw?.days !== null ? Number(raw.days) : 0,
    tooltipExtra: String(raw?.tooltipExtra || ''),
    isNad: Boolean(raw?.isNad),
    metricVal: resolveSliceMetricVal(raw, unitMode)
  }))
  const animation = {
    animation: true,
    animationDuration: 600,
    animationEasing: 'cubicOut',
    animationDurationUpdate: 480,
    animationEasingUpdate: 'cubicOut'
  }

  if (chartType === 'pie') {
    const positives = originMissing ? [] : items.filter((it) => it.metricVal > 0)
    if (positives.length === 0) {
      return buildEmptySlicePieOption({
        animation,
        emptyTitle,
        emptySubtitle
      })
    }
    return buildSlicePieOption({
      positives,
      activeKey: spec.activeKey ?? null,
      unitMode,
      sep,
      nounSingular,
      nounPlural,
      animation
    })
  }

  return buildSliceCartesianOption({
    items,
    chartType,
    activeKey: spec.activeKey ?? null,
    unitMode,
    sep,
    nounSingular,
    nounPlural,
    emptyTitle,
    animation,
    originMissing
  })
}
