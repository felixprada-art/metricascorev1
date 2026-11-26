<script>
let chartUidCounter = 0

function nextAreaGradientId() {
  chartUidCounter += 1
  return `eic-area-grad-${chartUidCounter}-${Math.random().toString(36).slice(2, 7)}`
}
</script>

<script setup>
/**
 * ============================================================================
 * Componente Reutilizable: ExecutiveInteractiveChart.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Motor visual interactivo homologado con la Sección 3 del Bento Ejecutivo
 *   (Hito #26.9-E):
 *     - Torta nativa SVG con centro 100% despejado, segmentos gruesos con
 *       bordes redondeados, separación visible, resplandor (`drop-shadow`) por
 *       tajada y realce luminoso en `hover` o selección.
 *     - Líneas guía exteriores anguladas (`polyline`) con algoritmo
 *       anti-colisión y `viewBox` holgado para etiquetas externas de 2 líneas.
 *     - Vistas conmutables `Torta | Barras | Área`, unidades `% | Días | Cant.`,
 *       barra envolvente de chips (`flex-wrap: wrap`, incluyendo ítems en `0`),
 *       botón `↻ Reset` y tooltip flotante oscuro translúcido en `hover`.
 * ============================================================================
 */
import { computed, ref } from 'vue'

const SVG_WIDTH = 480
const SVG_HEIGHT = 228
const DONUT_CX = 240
const DONUT_CY = 114
const DONUT_R_OUT = 58
const DONUT_R_IN = 37
const SLICE_GAP_RAD = 0.052
const MIN_SLICE_RAD = 0.115
const CORNER_RADIUS = 4.2

const PLOT_BOX = Object.freeze({
  left: 44,
  right: 454,
  top: 26,
  bottom: 188,
})

const ACCENT_ACTIVE_BTN_MAP = Object.freeze({
  sky: 'bg-sky-400 text-slate-950 font-bold',
  cyan: 'bg-cyan-400 text-slate-950 font-bold',
  lime: 'bg-lime-400 text-slate-950 font-bold',
  amber: 'bg-amber-400 text-slate-950 font-bold',
})

const ACCENT_RESET_MODIFIED_MAP = Object.freeze({
  sky: 'border-sky-400/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 shadow-[0_0_10px_rgba(14,165,233,0.18)]',
  cyan: 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 shadow-[0_0_10px_rgba(34,211,238,0.18)]',
  lime: 'border-lime-400/50 bg-lime-500/15 text-lime-200 hover:bg-lime-500/25 shadow-[0_0_10px_rgba(163,230,53,0.18)]',
  amber: 'border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 shadow-[0_0_10px_rgba(245,158,11,0.18)]',
})

const props = defineProps({
  items: {
    type: Array,
    default: () => [],
  },
  viewOptions: {
    type: Array,
    default: () => [
      { key: 'donut', label: 'Torta' },
      { key: 'bar', label: 'Barras' },
      { key: 'area', label: 'Área' },
    ],
  },
  defaultView: {
    type: String,
    default: 'donut',
  },
  unitOptions: {
    type: Array,
    default: () => [
      { key: 'pct', label: '%' },
      { key: 'count', label: 'Cant.' },
    ],
  },
  defaultUnit: {
    type: String,
    default: 'pct',
  },
  accent: {
    type: String,
    default: 'sky',
  },
  decimalSeparator: {
    type: String,
    default: ',',
  },
  itemNounSingular: {
    type: String,
    default: 'ítem',
  },
  itemNounPlural: {
    type: String,
    default: 'ítems',
  },
  emptyTitle: {
    type: String,
    default: 'Sin datos en corte',
  },
  emptySubtitle: {
    type: String,
    default: '',
  },
  originMissing: {
    type: Boolean,
    default: false,
  },
  svgHeight: {
    type: Number,
    default: 214,
  },
  ariaLabel: {
    type: String,
    default: 'Gráfica ejecutiva interactiva',
  },
})

const emit = defineEmits(['update:view', 'update:unit', 'reset'])

const areaGradId = nextAreaGradientId()
const activeView = ref(props.defaultView)
const activeUnit = ref(props.defaultUnit)
const hiddenKeys = ref([])
const focusedKey = ref(null)
const hoveredKey = ref(null)
const surfaceRef = ref(null)
const tooltipPos = ref({ x: 180, y: 40 })

function fmtNumber(val, sep = props.decimalSeparator) {
  const num = Number(val)
  if (!Number.isFinite(num)) return '0'
  const rounded = Math.round(num * 10) / 10
  if (Number.isInteger(rounded)) return String(rounded)
  return rounded.toFixed(1).replace('.', sep)
}

function hexToRgba(hex, alpha = 1) {
  const clean = String(hex || '#0ea5e9').replace('#', '').trim()
  if (clean.length !== 6) return `rgba(14, 165, 233, ${alpha})`
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function polarPoint(cx, cy, radius, angleRad) {
  return {
    x: Math.round((cx + radius * Math.cos(angleRad)) * 100) / 100,
    y: Math.round((cy + radius * Math.sin(angleRad)) * 100) / 100,
  }
}

function buildFullRingPath(cx, cy, rIn, rOut) {
  return [
    `M ${cx} ${cy - rOut}`,
    `A ${rOut} ${rOut} 0 1 1 ${cx} ${cy + rOut}`,
    `A ${rOut} ${rOut} 0 1 1 ${cx} ${cy - rOut}`,
    `M ${cx} ${cy - rIn}`,
    `A ${rIn} ${rIn} 0 1 0 ${cx} ${cy + rIn}`,
    `A ${rIn} ${rIn} 0 1 0 ${cx} ${cy - rIn}`,
    'Z',
  ].join(' ')
}

function buildRoundedAnnularSectorPath(cx, cy, rIn, rOut, startAngle, endAngle) {
  const span = Math.max(0.02, endAngle - startAngle)
  if (span >= Math.PI * 2 - 0.02) {
    return buildFullRingPath(cx, cy, rIn, rOut)
  }
  const cr = Math.min(CORNER_RADIUS, (rOut - rIn) * 0.26, rIn * span * 0.3)
  const dOut = cr / rOut
  const dIn = cr / rIn

  const pOutStartArc = polarPoint(cx, cy, rOut, startAngle + dOut)
  const pOutEndArc = polarPoint(cx, cy, rOut, endAngle - dOut)
  const pOutEndCorner = polarPoint(cx, cy, rOut, endAngle)
  const pRadEndOut = polarPoint(cx, cy, rOut - cr, endAngle)
  const pRadEndIn = polarPoint(cx, cy, rIn + cr, endAngle)
  const pInEndCorner = polarPoint(cx, cy, rIn, endAngle)
  const pInEndArc = polarPoint(cx, cy, rIn, endAngle - dIn)
  const pInStartArc = polarPoint(cx, cy, rIn, startAngle + dIn)
  const pInStartCorner = polarPoint(cx, cy, rIn, startAngle)
  const pRadStartIn = polarPoint(cx, cy, rIn + cr, startAngle)
  const pRadStartOut = polarPoint(cx, cy, rOut - cr, startAngle)
  const pOutStartCorner = polarPoint(cx, cy, rOut, startAngle)

  const largeArcOut = Math.max(0, span - 2 * dOut) > Math.PI ? 1 : 0
  const largeArcIn = Math.max(0, span - 2 * dIn) > Math.PI ? 1 : 0

  return [
    `M ${pOutStartArc.x} ${pOutStartArc.y}`,
    `A ${rOut} ${rOut} 0 ${largeArcOut} 1 ${pOutEndArc.x} ${pOutEndArc.y}`,
    `Q ${pOutEndCorner.x} ${pOutEndCorner.y} ${pRadEndOut.x} ${pRadEndOut.y}`,
    `L ${pRadEndIn.x} ${pRadEndIn.y}`,
    `Q ${pInEndCorner.x} ${pInEndCorner.y} ${pInEndArc.x} ${pInEndArc.y}`,
    `A ${rIn} ${rIn} 0 ${largeArcIn} 0 ${pInStartArc.x} ${pInStartArc.y}`,
    `Q ${pInStartCorner.x} ${pInStartCorner.y} ${pRadStartIn.x} ${pRadStartIn.y}`,
    `L ${pRadStartOut.x} ${pRadStartOut.y}`,
    `Q ${pOutStartCorner.x} ${pOutStartCorner.y} ${pOutStartArc.x} ${pOutStartArc.y}`,
    'Z',
  ].join(' ')
}

function sweepDownPositions(ys, gap) {
  for (let i = 1; i < ys.length; i += 1) {
    if (ys[i] < ys[i - 1] + gap) ys[i] = ys[i - 1] + gap
  }
}

function sweepUpPositions(ys, gap) {
  for (let i = ys.length - 2; i >= 0; i -= 1) {
    if (ys[i] > ys[i + 1] - gap) ys[i] = ys[i + 1] - gap
  }
}

function relaxVerticalPositions(entries, minY = 22, maxY = 206, idealGap = 31) {
  if (entries.length === 0) return []
  const sorted = [...entries].sort((a, b) => a.rawY - b.rawY)
  const gap =
    sorted.length > 1
      ? Math.min(idealGap, Math.max(24, (maxY - minY) / (sorted.length - 1)))
      : idealGap

  const ys = sorted.map((e) => Math.min(maxY, Math.max(minY, e.rawY)))
  sweepDownPositions(ys, gap)
  if (ys[ys.length - 1] > maxY) {
    ys[ys.length - 1] = maxY
    sweepUpPositions(ys, gap)
  }
  if (ys[0] < minY) {
    ys[0] = minY
    sweepDownPositions(ys, gap)
  }
  return sorted.map((entry, idx) => ({
    ...entry,
    finalY: Math.round(ys[idx] * 10) / 10,
  }))
}

function computeAdjustedAngles(values) {
  const total = values.reduce((acc, v) => acc + v, 0)
  if (total <= 0) return []
  const rawAngles = values.map((v) => (v / total) * Math.PI * 2)
  if (values.length === 1) return [Math.PI * 2]

  const boosted = rawAngles.map((a) => Math.max(MIN_SLICE_RAD, a))
  const boostedSum = boosted.reduce((acc, a) => acc + a, 0)
  const scale = (Math.PI * 2) / boostedSum
  return boosted.map((a) => a * scale)
}

function resolveItemMetricValue(item, unit) {
  if (unit === 'days') return Math.max(0, Number(item.days || 0))
  return Math.max(0, Number(item.count || 0))
}

function formatChipSuffix(item, unit, totalAllCount) {
  if (unit === 'days') {
    const dVal = fmtNumber(item.days || 0)
    return `${dVal}d (${item.count})`
  }
  if (unit === 'count') {
    return String(item.count)
  }
  const basePct =
    item.pct !== undefined
      ? Number(item.pct)
      : totalAllCount > 0
        ? (item.count / totalAllCount) * 100
        : 0
  return `${fmtNumber(basePct)}% (${item.count})`
}

function formatSecondLineLabel(item, unit, sharePct) {
  const pctTxt = `${fmtNumber(sharePct)}%`
  if (unit === 'days') {
    return `${fmtNumber(item.days || 0)}d (${pctTxt} · ${item.count})`
  }
  if (unit === 'count') {
    return `${item.count} (${pctTxt})`
  }
  return `${pctTxt} (${item.count})`
}

function formatCartesianPointLabel(item, unit, sharePct) {
  if (unit === 'days') return `${fmtNumber(item.days || 0)}d`
  if (unit === 'count') return `${item.count}`
  return `${fmtNumber(sharePct)}%`
}

const activeBtnClass = computed(
  () => ACCENT_ACTIVE_BTN_MAP[props.accent] || ACCENT_ACTIVE_BTN_MAP.sky
)

const modifiedResetClass = computed(
  () => ACCENT_RESET_MODIFIED_MAP[props.accent] || ACCENT_RESET_MODIFIED_MAP.sky
)

const normalizedItems = computed(() =>
  (props.items || []).map((raw, idx) => ({
    key: String(raw?.key ?? `item-${idx}`),
    label: String(raw?.label ?? ''),
    shortAxisLabel: String(raw?.shortAxisLabel || raw?.label || ''),
    fullLabel: String(raw?.fullLabel || raw?.label || ''),
    color: String(raw?.color || '#0ea5e9'),
    count: Math.max(0, Number(raw?.count || 0)),
    pct: raw?.pct !== undefined && raw?.pct !== null ? Number(raw.pct) : undefined,
    days: raw?.days !== undefined && raw?.days !== null ? Number(raw.days) : 0,
    isNad: Boolean(raw?.isNad),
  }))
)

const totalUniverseCount = computed(() =>
  normalizedItems.value.reduce((acc, it) => acc + it.count, 0)
)

const chips = computed(() =>
  normalizedItems.value.map((item) => {
    const isActive = !hiddenKeys.value.includes(item.key)
    const suffix = formatChipSuffix(item, activeUnit.value, totalUniverseCount.value)
    return {
      ...item,
      active: isActive,
      chipText: `${item.label} · ${suffix}`,
    }
  })
)

const visibleItems = computed(() =>
  normalizedItems.value.filter((it) => !hiddenKeys.value.includes(it.key))
)

const isModified = computed(
  () =>
    activeView.value !== props.defaultView ||
    activeUnit.value !== props.defaultUnit ||
    hiddenKeys.value.length > 0 ||
    focusedKey.value !== null
)

const activeHighlightKey = computed(() => {
  const key = hoveredKey.value || focusedKey.value
  if (!key) return null
  return visibleItems.value.some((it) => it.key === key) ? key : null
})

const emptyStateMeta = computed(() => {
  if (props.originMissing) {
    return {
      title: 'Sin datos QA en origen',
      subtitle: props.emptySubtitle || 'Pendiente columna en CSV',
    }
  }
  if (hiddenKeys.value.length > 0 && totalUniverseCount.value > 0) {
    return {
      title: 'Sin datos en filtro',
      subtitle: `0 ${props.itemNounPlural} visibles`,
    }
  }
  if (activeUnit.value === 'days' && totalUniverseCount.value > 0) {
    return {
      title: props.emptyTitle || 'Sin datos QA en origen',
      subtitle: `0d (${totalUniverseCount.value} ${totalUniverseCount.value === 1 ? props.itemNounSingular : props.itemNounPlural})`,
    }
  }
  return {
    title: props.emptyTitle,
    subtitle: props.emptySubtitle || `0 ${props.itemNounPlural}`,
  }
})

const donutModel = computed(() => {
  const unit = activeUnit.value
  const positives = props.originMissing
    ? []
    : visibleItems.value
        .map((it) => ({ ...it, metricVal: resolveItemMetricValue(it, unit) }))
        .filter((it) => it.metricVal > 0)

  if (positives.length === 0) {
    const emptyAngle = -Math.PI / 4
    const p0 = polarPoint(DONUT_CX, DONUT_CY, DONUT_R_OUT + 2, emptyAngle)
    const p1 = polarPoint(DONUT_CX, DONUT_CY, DONUT_R_OUT + 15, emptyAngle)
    const shelfX = DONUT_CX + DONUT_R_OUT + 28
    return {
      isEmpty: true,
      emptyRingPath: buildFullRingPath(DONUT_CX, DONUT_CY, DONUT_R_IN, DONUT_R_OUT),
      emptyPolyline: `${p0.x},${p0.y} ${p1.x},${p1.y} ${shelfX},${p1.y}`,
      emptyLabelX: shelfX + 5,
      emptyLabelY: p1.y,
      slices: [],
      callouts: [],
    }
  }

  const sumMetric = positives.reduce((acc, it) => acc + it.metricVal, 0)
  const sumCounts = positives.reduce((acc, it) => acc + it.count, 0)
  const spans = computeAdjustedAngles(positives.map((it) => it.metricVal))
  const gapHalf = positives.length > 1 ? SLICE_GAP_RAD / 2 : 0

  let cursor = -Math.PI / 2
  const rawSlices = positives.map((it, idx) => {
    const fullSpan = spans[idx]
    const startA = cursor + gapHalf
    const endA = cursor + fullSpan - gapHalf
    const midA = positives.length === 1 ? -Math.PI / 4 : cursor + fullSpan / 2
    cursor += fullSpan

    const sharePct =
      unit === 'days'
        ? sumMetric > 0
          ? (it.metricVal / sumMetric) * 100
          : 0
        : sumCounts > 0
          ? (it.count / sumCounts) * 100
          : 0

    const anchorPt = polarPoint(DONUT_CX, DONUT_CY, DONUT_R_OUT + 2, midA)
    const kneePt = polarPoint(DONUT_CX, DONUT_CY, DONUT_R_OUT + 15, midA)
    const isRight = Math.cos(midA) >= 0

    return {
      ...it,
      sharePct,
      midAngle: midA,
      isRight,
      pathD: buildRoundedAnnularSectorPath(DONUT_CX, DONUT_CY, DONUT_R_IN, DONUT_R_OUT, startA, endA),
      anchorPt,
      kneePt,
      rawY: kneePt.y,
      secondLine: formatSecondLineLabel(it, unit, sharePct),
      popDx: Math.round(Math.cos(midA) * 4.5 * 10) / 10,
      popDy: Math.round(Math.sin(midA) * 4.5 * 10) / 10,
    }
  })

  const rightCallouts = relaxVerticalPositions(rawSlices.filter((s) => s.isRight))
  const leftCallouts = relaxVerticalPositions(rawSlices.filter((s) => !s.isRight))
  const callouts = [...rightCallouts, ...leftCallouts].map((c) => {
    const shelfX = c.isRight
      ? Math.max(c.kneePt.x + 10, DONUT_CX + DONUT_R_OUT + 24)
      : Math.min(c.kneePt.x - 10, DONUT_CX - DONUT_R_OUT - 24)
    return {
      key: c.key,
      label: c.label,
      secondLine: c.secondLine,
      color: c.color,
      isNad: c.isNad,
      isRight: c.isRight,
      points: `${c.anchorPt.x},${c.anchorPt.y} ${c.kneePt.x},${c.finalY} ${shelfX},${c.finalY}`,
      labelX: c.isRight ? shelfX + 5 : shelfX - 5,
      finalY: c.finalY,
    }
  })

  return {
    isEmpty: false,
    emptyRingPath: '',
    slices: rawSlices,
    callouts,
  }
})

function buildSmoothCurvePath(points) {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`
  const cmds = [`M ${points[0].x} ${points[0].y}`]
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i]
    const p1 = points[i + 1]
    const dx = (p1.x - p0.x) * 0.4
    cmds.push(`C ${Math.round((p0.x + dx) * 10) / 10} ${p0.y}, ${Math.round((p1.x - dx) * 10) / 10} ${p1.y}, ${p1.x} ${p1.y}`)
  }
  return cmds.join(' ')
}

const cartesianModel = computed(() => {
  const unit = activeUnit.value
  const list = props.originMissing ? [] : visibleItems.value
  const visCountSum = list.reduce((acc, it) => acc + it.count, 0)
  const plotW = PLOT_BOX.right - PLOT_BOX.left
  const plotH = PLOT_BOX.bottom - PLOT_BOX.top

  const measured = list.map((it) => {
    const sharePct =
      visCountSum > 0
        ? (it.count / visCountSum) * 100
        : it.pct !== undefined
          ? it.pct
          : 0
    const yVal =
      unit === 'days'
        ? Math.max(0, Number(it.days || 0))
        : unit === 'count'
          ? it.count
          : Math.max(0, sharePct)
    return {
      ...it,
      sharePct,
      yVal,
      topLabel: formatCartesianPointLabel(it, unit, sharePct),
    }
  })

  const rawMax = Math.max(0, ...measured.map((m) => m.yVal))
  const yMax =
    unit === 'pct'
      ? Math.min(100, Math.max(25, Math.ceil((rawMax || 20) * 1.22)))
      : Math.max(1, Math.ceil((rawMax || 4) * 1.24))

  const ticks = [0, 0.33, 0.66, 1].map((ratio) => {
    const val = yMax * ratio
    const y = Math.round((PLOT_BOX.bottom - ratio * plotH) * 10) / 10
    const text =
      unit === 'days'
        ? `${fmtNumber(val)}d`
        : unit === 'pct'
          ? `${Math.round(val)}%`
          : `${Math.round(val)}`
    return { y, text }
  })

  const colWidth = measured.length > 0 ? plotW / measured.length : plotW
  const barWidth = Math.min(30, Math.max(12, colWidth * 0.42))

  const points = measured.map((m, idx) => {
    const cx = Math.round((PLOT_BOX.left + colWidth * (idx + 0.5)) * 10) / 10
    const hRatio = yMax > 0 ? Math.min(1, Math.max(0, m.yVal / yMax)) : 0
    const barH = m.yVal > 0 ? Math.max(4, Math.round(hRatio * plotH * 10) / 10) : 0
    const y = Math.round((PLOT_BOX.bottom - barH) * 10) / 10
    return {
      ...m,
      cx,
      y,
      barX: Math.round((cx - barWidth / 2) * 10) / 10,
      barW: barWidth,
      barH,
      hitX: Math.round((PLOT_BOX.left + colWidth * idx) * 10) / 10,
      hitW: Math.round(colWidth * 10) / 10,
    }
  })

  const linePath = buildSmoothCurvePath(points.map((p) => ({ x: p.cx, y: p.y })))
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].cx} ${PLOT_BOX.bottom} L ${points[0].cx} ${PLOT_BOX.bottom} Z`
      : ''
  const primaryAreaColor = points[0]?.color || '#0ea5e9'

  return {
    isEmpty: points.length === 0,
    ticks,
    points,
    linePath,
    areaPath,
    primaryAreaColor,
  }
})

const hoveredItemDetail = computed(() => {
  if (!hoveredKey.value) return null
  const found = visibleItems.value.find((it) => it.key === hoveredKey.value)
  if (!found) return null
  const visCountSum = visibleItems.value.reduce((acc, it) => acc + it.count, 0)
  const sharePct =
    visCountSum > 0
      ? (found.count / visCountSum) * 100
      : found.pct !== undefined
        ? found.pct
        : 0
  const noun = found.count === 1 ? props.itemNounSingular : props.itemNounPlural
  const detailLine =
    activeUnit.value === 'days'
      ? `${fmtNumber(found.days || 0)}d prom. · ${fmtNumber(sharePct)}% (${found.count} ${noun})`
      : `${fmtNumber(sharePct)}% · ${found.count} ${noun}`
  return {
    title: found.fullLabel || found.label,
    color: found.color,
    isNad: found.isNad,
    detailLine,
  }
})

function setViewMode(nextView) {
  if (activeView.value === nextView) return
  activeView.value = nextView
  emit('update:view', nextView)
}

function setUnitMode(nextUnit) {
  if (activeUnit.value === nextUnit) return
  activeUnit.value = nextUnit
  emit('update:unit', nextUnit)
}

function toggleChipFilter(key) {
  if (!key) return
  if (focusedKey.value === key) focusedKey.value = null
  if (hiddenKeys.value.includes(key)) {
    hiddenKeys.value = hiddenKeys.value.filter((k) => k !== key)
  } else {
    hiddenKeys.value = [...hiddenKeys.value, key]
  }
}

function toggleCanvasFocus(key) {
  if (!key) return
  focusedKey.value = focusedKey.value === key ? null : key
}

function resetAll() {
  activeView.value = props.defaultView
  activeUnit.value = props.defaultUnit
  hiddenKeys.value = []
  focusedKey.value = null
  hoveredKey.value = null
  emit('update:view', props.defaultView)
  emit('update:unit', props.defaultUnit)
  emit('reset')
}

function onShapeHover(key, event) {
  hoveredKey.value = key
  updateTooltipPosition(event)
}

function updateTooltipPosition(event) {
  const el = surfaceRef.value
  if (!el || !event || typeof event.clientX !== 'number') return
  const rect = el.getBoundingClientRect()
  const rawX = event.clientX - rect.left + 12
  const rawY = event.clientY - rect.top - 36
  const maxX = Math.max(12, (rect.width || 320) - 185)
  const maxY = Math.max(8, (rect.height || 200) - 56)
  tooltipPos.value = {
    x: Math.max(8, Math.min(maxX, Math.round(rawX))),
    y: Math.max(6, Math.min(maxY, Math.round(rawY))),
  }
}

function clearHover() {
  hoveredKey.value = null
}

function sliceStyle(slice) {
  const isHighlighted = activeHighlightKey.value === slice.key
  const isDimmed = Boolean(activeHighlightKey.value && activeHighlightKey.value !== slice.key)
  const glowAlpha = isHighlighted ? 0.76 : 0.44
  const glowBlur = isHighlighted ? 14 : 8
  const tx = isHighlighted ? slice.popDx : 0
  const ty = isHighlighted ? slice.popDy : 0
  return {
    opacity: isDimmed ? 0.3 : 1,
    transform: `translate(${tx}px, ${ty}px)`,
    filter: `drop-shadow(0 0 ${glowBlur}px ${hexToRgba(slice.color, glowAlpha)})`,
  }
}

function barStyle(pt) {
  const isHighlighted = activeHighlightKey.value === pt.key
  const isDimmed = Boolean(activeHighlightKey.value && activeHighlightKey.value !== pt.key)
  return {
    opacity: isDimmed ? 0.28 : 1,
    filter: `drop-shadow(0 0 ${isHighlighted ? 12 : 6}px ${hexToRgba(pt.color, isHighlighted ? 0.72 : 0.36)})`,
  }
}
</script>

<template>
  <div class="eic-root" @click.stop>
    <!-- Fila Toolbar: Selectores Torta|Barras|Área + %|Días|Cant. + ↻ Reset -->
    <div class="eic-toolbar">
      <div class="eic-toolbar__controls">
        <div
          v-if="viewOptions.length > 0"
          class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold"
          role="group"
          aria-label="Tipo de gráfica"
        >
          <button
            v-for="vOpt in viewOptions"
            :key="vOpt.key"
            type="button"
            class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
            :class="activeView === vOpt.key ? activeBtnClass : 'text-slate-300 hover:text-white'"
            @click.stop="setViewMode(vOpt.key)"
          >
            {{ vOpt.label }}
          </button>
        </div>

        <div
          v-if="unitOptions.length > 0"
          class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold"
          role="group"
          aria-label="Unidad de visualización"
        >
          <button
            v-for="uOpt in unitOptions"
            :key="uOpt.key"
            type="button"
            class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
            :class="activeUnit === uOpt.key ? activeBtnClass : 'text-slate-300 hover:text-white'"
            @click.stop="setUnitMode(uOpt.key)"
          >
            {{ uOpt.label }}
          </button>
        </div>

        <button
          type="button"
          class="cursor-pointer inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-kpi font-semibold transition-colors"
          :class="
            isModified
              ? modifiedResetClass
              : 'border-white/[0.07] bg-[#162137]/80 text-slate-400 hover:text-slate-200 hover:border-white/15'
          "
          title="Restablecer gráfica a su vista y unidad por defecto"
          @click.stop="resetAll"
        >
          <span>↻ Reset</span>
        </button>
      </div>

      <slot name="toolbar-extra" />
    </div>

    <!-- Fila Envolvente de Chips Interactivos (incluye valores en 0, sin truncar nombres) -->
    <div class="eic-chips-row">
      <button
        v-for="ch in chips"
        :key="ch.key"
        type="button"
        class="cursor-pointer inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[10px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
        :class="[
          ch.active
            ? ch.isNad
              ? 'bg-amber-500/12 border-amber-400/50 text-amber-200 hover:border-amber-400/80 shadow-[0_0_10px_rgba(245,158,11,0.18)]'
              : 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-sky-400/45'
            : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through',
          focusedKey === ch.key ? 'ring-1 ring-sky-400/60' : '',
        ]"
        :title="ch.fullLabel"
        @mouseenter="hoveredKey = ch.key"
        @mouseleave="clearHover"
        @click.stop="toggleChipFilter(ch.key)"
      >
        <span
          class="w-2 h-2 rounded-full shrink-0"
          :style="{ backgroundColor: ch.color }"
        />
        <span>{{ ch.chipText }}</span>
      </button>
    </div>

    <!-- Superficie SVG Interactiva + Tooltip Flotante Oscuro -->
    <div
      ref="surfaceRef"
      class="eic-surface"
      :style="{ minHeight: `${svgHeight}px` }"
      @mouseleave="clearHover"
    >
      <!-- VISTA 1: TORTA CON GLOW, CENTRO DESPEJADO Y PUNTEROS EXTERNOS -->
      <svg
        v-if="activeView === 'donut' || (originMissing && cartesianModel.isEmpty)"
        class="eic-svg"
        :viewBox="`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`"
        :style="{ height: `${svgHeight}px` }"
        role="img"
        :aria-label="ariaLabel"
      >
        <template v-if="donutModel.isEmpty">
          <path
            :d="donutModel.emptyRingPath"
            fill="#1e293b"
            fill-rule="evenodd"
            stroke="#475569"
            stroke-width="1"
          />
          <polyline
            :points="donutModel.emptyPolyline"
            fill="none"
            stroke="#64748b"
            stroke-width="1.3"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <text
            :x="donutModel.emptyLabelX"
            text-anchor="start"
            class="eic-svg-label"
          >
            <tspan
              :x="donutModel.emptyLabelX"
              :y="donutModel.emptyLabelY - 3"
              fill="#cbd5e1"
              font-size="11"
              font-weight="700"
            >
              {{ emptyStateMeta.title }}
            </tspan>
            <tspan
              :x="donutModel.emptyLabelX"
              :y="donutModel.emptyLabelY + 11"
              fill="#94a3b8"
              font-size="10"
              font-weight="600"
            >
              {{ emptyStateMeta.subtitle }}
            </tspan>
          </text>
        </template>

        <template v-else>
          <g class="eic-slices-layer">
            <path
              v-for="slice in donutModel.slices"
              :key="`slice-${slice.key}`"
              :d="slice.pathD"
              :fill="slice.color"
              fill-rule="evenodd"
              :stroke="slice.isNad ? 'rgba(251, 191, 36, 0.6)' : 'transparent'"
              :stroke-width="slice.isNad ? 1 : 0"
              class="eic-slice-path"
              :style="sliceStyle(slice)"
              @mouseenter="onShapeHover(slice.key, $event)"
              @mousemove="updateTooltipPosition"
              @mouseleave="clearHover"
              @click.stop="toggleCanvasFocus(slice.key)"
            />
          </g>

          <g class="eic-callouts-layer">
            <g
              v-for="co in donutModel.callouts"
              :key="`co-${co.key}`"
              class="eic-callout-group"
              :style="{
                opacity: activeHighlightKey && activeHighlightKey !== co.key ? 0.35 : 1,
              }"
              @mouseenter="onShapeHover(co.key, $event)"
              @mousemove="updateTooltipPosition"
              @mouseleave="clearHover"
              @click.stop="toggleCanvasFocus(co.key)"
            >
              <polyline
                :points="co.points"
                fill="none"
                :stroke="co.color"
                stroke-width="1.4"
                stroke-opacity="0.92"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <text
                :x="co.labelX"
                :text-anchor="co.isRight ? 'start' : 'end'"
                class="eic-svg-label"
              >
                <tspan
                  :x="co.labelX"
                  :y="co.finalY - 3"
                  :fill="co.isNad ? '#fcd34d' : '#f8fafc'"
                  font-size="11"
                  font-weight="700"
                >
                  {{ co.label }}
                </tspan>
                <tspan
                  :x="co.labelX"
                  :y="co.finalY + 11"
                  :fill="co.isNad ? '#fde68a' : '#e2e8f0'"
                  font-size="10.5"
                  font-weight="700"
                  class="eic-svg-mono"
                >
                  {{ co.secondLine }}
                </tspan>
              </text>
            </g>
          </g>
        </template>
      </svg>

      <!-- VISTA 2 & 3: BARRAS Y ÁREA CON GLOW -->
      <svg
        v-else
        class="eic-svg"
        :viewBox="`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`"
        :style="{ height: `${svgHeight}px` }"
        role="img"
        :aria-label="ariaLabel"
      >
        <defs>
          <linearGradient :id="areaGradId" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" :stop-color="cartesianModel.primaryAreaColor" stop-opacity="0.36" />
            <stop offset="100%" :stop-color="cartesianModel.primaryAreaColor" stop-opacity="0.02" />
          </linearGradient>
        </defs>

        <!-- Líneas guía horizontales punteadas y eje Y -->
        <g v-for="(tk, tIdx) in cartesianModel.ticks" :key="`tk-${tIdx}`">
          <line
            :x1="PLOT_BOX.left"
            :x2="PLOT_BOX.right"
            :y1="tk.y"
            :y2="tk.y"
            :stroke="tIdx === 0 ? '#1c2b48' : 'rgba(28, 43, 72, 0.55)'"
            :stroke-dasharray="tIdx === 0 ? undefined : '4 4'"
            stroke-width="1"
          />
          <text
            :x="PLOT_BOX.left - 6"
            :y="tk.y + 3.5"
            text-anchor="end"
            fill="#64748b"
            font-size="9.5"
            class="eic-svg-mono"
          >
            {{ tk.text }}
          </text>
        </g>

        <template v-if="cartesianModel.isEmpty">
          <text
            :x="(PLOT_BOX.left + PLOT_BOX.right) / 2"
            :y="(PLOT_BOX.top + PLOT_BOX.bottom) / 2"
            text-anchor="middle"
            fill="#94a3b8"
            font-size="11"
            font-weight="600"
          >
            {{ emptyStateMeta.title }}
          </text>
        </template>

        <template v-else-if="activeView === 'bar'">
          <g v-for="pt in cartesianModel.points" :key="`bar-${pt.key}`">
            <rect
              v-if="pt.barH > 0"
              :x="pt.barX"
              :y="pt.y"
              :width="pt.barW"
              :height="pt.barH"
              rx="4"
              :fill="pt.color"
              class="eic-bar-rect"
              :style="barStyle(pt)"
            />
            <text
              v-if="pt.yVal > 0"
              :x="pt.cx"
              :y="Math.max(14, pt.y - 6)"
              text-anchor="middle"
              fill="#f8fafc"
              font-size="10"
              font-weight="700"
              class="eic-svg-mono"
            >
              {{ pt.topLabel }}
            </text>
            <text
              :x="pt.cx"
              :y="PLOT_BOX.bottom + 16"
              text-anchor="middle"
              fill="#94a3b8"
              font-size="9.5"
              font-weight="600"
            >
              {{ pt.shortAxisLabel }}
            </text>
            <rect
              :x="pt.hitX"
              :y="PLOT_BOX.top"
              :width="pt.hitW"
              :height="PLOT_BOX.bottom - PLOT_BOX.top + 20"
              fill="transparent"
              class="cursor-pointer"
              @mouseenter="onShapeHover(pt.key, $event)"
              @mousemove="updateTooltipPosition"
              @mouseleave="clearHover"
              @click.stop="toggleCanvasFocus(pt.key)"
            />
          </g>
        </template>

        <template v-else>
          <path
            v-if="cartesianModel.areaPath"
            :d="cartesianModel.areaPath"
            :fill="`url(#${areaGradId})`"
          />
          <path
            v-if="cartesianModel.linePath"
            :d="cartesianModel.linePath"
            fill="none"
            :stroke="cartesianModel.primaryAreaColor"
            stroke-width="2.6"
            stroke-linecap="round"
            :style="{
              filter: `drop-shadow(0 0 8px ${hexToRgba(cartesianModel.primaryAreaColor, 0.45)})`,
            }"
          />
          <g v-for="pt in cartesianModel.points" :key="`area-${pt.key}`">
            <circle
              :cx="pt.cx"
              :cy="pt.y"
              :r="activeHighlightKey === pt.key ? 6.5 : 4.5"
              :fill="pt.color"
              stroke="#0d1424"
              stroke-width="1.6"
              class="transition-all duration-150"
            />
            <text
              v-if="pt.yVal > 0"
              :x="pt.cx"
              :y="Math.max(14, pt.y - 8)"
              text-anchor="middle"
              fill="#f8fafc"
              font-size="10"
              font-weight="700"
              class="eic-svg-mono"
            >
              {{ pt.topLabel }}
            </text>
            <text
              :x="pt.cx"
              :y="PLOT_BOX.bottom + 16"
              text-anchor="middle"
              fill="#94a3b8"
              font-size="9.5"
              font-weight="600"
            >
              {{ pt.shortAxisLabel }}
            </text>
            <rect
              :x="pt.hitX"
              :y="PLOT_BOX.top"
              :width="pt.hitW"
              :height="PLOT_BOX.bottom - PLOT_BOX.top + 20"
              fill="transparent"
              class="cursor-pointer"
              @mouseenter="onShapeHover(pt.key, $event)"
              @mousemove="updateTooltipPosition"
              @mouseleave="clearHover"
              @click.stop="toggleCanvasFocus(pt.key)"
            />
          </g>
        </template>
      </svg>

      <!-- Tooltip flotante oscuro translúcido siguiendo el cursor -->
      <div
        v-if="hoveredItemDetail"
        class="eic-floating-tooltip"
        :style="{ left: `${tooltipPos.x}px`, top: `${tooltipPos.y}px` }"
      >
        <div class="eic-floating-tooltip__head">
          <span
            class="w-2 h-2 rounded-full shrink-0"
            :style="{ backgroundColor: hoveredItemDetail.color }"
          />
          <strong :class="hoveredItemDetail.isNad ? 'text-amber-300' : 'text-white'">
            {{ hoveredItemDetail.title }}
          </strong>
        </div>
        <div class="eic-floating-tooltip__body">
          {{ hoveredItemDetail.detailLine }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.eic-root {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  min-width: 0;
  overflow: visible;
}

.eic-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
}

.eic-toolbar__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.eic-chips-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 22px;
  width: 100%;
}

.eic-surface {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  overflow: visible;
}

.eic-svg {
  display: block;
  width: 100%;
  overflow: visible !important;
}

.eic-slice-path,
.eic-bar-rect,
.eic-callout-group {
  cursor: pointer;
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease, filter 0.2s ease;
}

.eic-svg-label {
  font-family: 'Plus Jakarta Sans', Inter, system-ui, sans-serif;
  user-select: none;
}

.eic-svg-mono {
  font-family: 'Space Grotesk', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

.eic-floating-tooltip {
  position: absolute;
  z-index: 60;
  pointer-events: none;
  min-width: 148px;
  max-width: 240px;
  padding: 8px 11px;
  border-radius: 10px;
  border: 1px solid #1c2b48;
  background: rgba(11, 17, 30, 0.96);
  backdrop-filter: blur(8px);
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.78);
  color: #f1f5f9;
  font-size: 11.5px;
  line-height: 1.35;
}

.eic-floating-tooltip__head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 2px;
}

.eic-floating-tooltip__body {
  color: #cbd5e1;
  font-family: 'Space Grotesk', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
</style>
