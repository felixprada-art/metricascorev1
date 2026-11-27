<script setup>
/**
 * ============================================================================
 * Componente: PortfolioFlowDonut.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Dona ejecutiva interactiva para Flujo Activo del Consolidado Semanal
 *   sobre `charts/EpicEChart.vue` + `buildClassicSolidPieSeries`:
 *     - Homologada exactamente con KPI 05/06/07 del Sprint: centro despejado,
 *       anillo limpio (`radius: ['38%', '56%']`, `center: ['50%', '50%']`),
 *       cero bordes/líneas negras (`borderWidth: 0`, `padAngle: 2`), glow suave
 *       por tajada, líneas guía coloreadas en todas las tajadas (`minShowLabelAngle: 0`)
 *       y etiquetas en 2 líneas (`avoidLabelOverlap: true`).
 *     - Modo vertical para tarjetas 2×2 de escuadra y modo horizontal invertido
 *       (dona izquierda, controles y chips derecha) para el Hero Global.
 * ============================================================================
 */
import { computed, ref, watch } from 'vue'
import PortfolioFixedTooltip from './PortfolioFixedTooltip.vue'
import EpicEChart from './charts/EpicEChart.vue'
import { buildClassicSolidPieSeries, formatSliceDecimal } from '../charts/echartsKit.js'

const SEVEN_ACTIVE_STATES_ORDER = Object.freeze([
  { key: 'aprobado', label: 'Aprobado', color: '#34d399', weight: 100 },
  { key: 'listo para qa', label: 'Listo QA', color: '#22d3ee', weight: 90 },
  { key: 'pr aprobado', label: 'PR Aprob.', color: '#818cf8', weight: 70 },
  { key: 'en revision', label: 'En Revisión', color: '#fbbf24', weight: 50 },
  { key: 'en progreso', label: 'En Progreso', color: '#0ea5e9', weight: 25 },
  { key: 'por hacer', label: 'Por Hacer', color: '#64748b', weight: 0 },
  { key: 'rechazado', label: 'Rechazado', color: '#f97316', weight: 0 }
])

const FLOW_UNIT_OPTIONS = Object.freeze([
  { key: 'pct', label: '%' },
  { key: 'count', label: 'Cant.' }
])

const props = defineProps({
  heading: {
    type: String,
    default: 'Flujo Activo'
  },
  progressPct: {
    type: Number,
    default: 0
  },
  activeCount: {
    type: Number,
    default: 0
  },
  segments: {
    type: Array,
    default: () => []
  },
  slices: {
    type: Array,
    default: null
  },
  activeKey: {
    type: String,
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
  referenceLabel: {
    type: String,
    default: ''
  },
  badgeLabel: {
    type: String,
    default: ''
  },
  size: {
    type: Number,
    default: 236
  },
  layout: {
    type: String,
    default: 'vertical'
  }
})

const emit = defineEmits(['select', 'select-key'])

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const defaultUnitKey = computed(() => {
  const sym = String(props.unitSymbol || '%').trim().toLowerCase()
  return sym === '' || sym === 'count' || sym === 'cant.' || sym === 'cant' ? 'count' : 'pct'
})

const activeUnit = ref(defaultUnitKey.value)
const hiddenKeys = ref([])
const localActiveKey = ref(null)
const hoveredKey = ref(null)

watch(defaultUnitKey, (nextUnit) => {
  activeUnit.value = nextUnit
})

const normalizedSevenStates = computed(() => {
  if (Array.isArray(props.slices) && props.slices.length > 0) {
    const total = props.slices.reduce((acc, s) => acc + Math.max(0, Number(s?.count ?? s?.value ?? 0)), 0)
    return props.slices.map((s, idx) => {
      const count = Math.max(0, Number(s?.count ?? s?.value ?? 0))
      const pct = total > 0 ? Math.round((count / total) * 1000) / 10 : Number(s?.pct || 0)
      return {
        key: String(s?.key ?? `slice-${idx}`),
        label: String(s?.label ?? s?.name ?? ''),
        fullLabel: String(s?.fullLabel || s?.label || s?.name || ''),
        color: String(s?.color || '#22d3ee'),
        weight: Number(s?.weight ?? 0),
        count,
        pct
      }
    })
  }

  const byKey = new Map((props.segments || []).map((s) => [s.key, s]))
  const denom = Math.max(0, Number(props.activeCount || 0))
  return SEVEN_ACTIVE_STATES_ORDER.map((spec) => {
    const raw = byKey.get(spec.key)
    const count = Math.max(0, Number(raw?.count || 0))
    const pct = denom > 0 ? Math.round((count / denom) * 1000) / 10 : Number(raw?.pct || 0)
    return {
      ...spec,
      fullLabel: `${spec.label} (${spec.weight}%)`,
      count,
      pct
    }
  })
})

const visibleSlices = computed(() =>
  normalizedSevenStates.value.filter((st) => !hiddenKeys.value.includes(st.key))
)

const resolvedActiveKey = computed(() => props.activeKey ?? localActiveKey.value)
const resolvedUnitSymbol = computed(() => (activeUnit.value === 'count' ? 'Cant.' : '%'))
const isPieChartType = computed(() => {
  const t = String(props.chartType || 'pie').trim().toLowerCase()
  return t === 'pie' || t === 'donut' || t === 'torta'
})

const flowChips = computed(() =>
  normalizedSevenStates.value.map((st) => {
    const active = !hiddenKeys.value.includes(st.key)
    const suffix =
      activeUnit.value === 'count'
        ? String(st.count)
        : `${formatSliceDecimal(st.pct, '.')}% (${st.count})`
    return {
      ...st,
      active,
      chipText: `${st.label} · ${suffix}`
    }
  })
)

const isModified = computed(
  () =>
    activeUnit.value !== defaultUnitKey.value ||
    hiddenKeys.value.length > 0 ||
    localActiveKey.value !== null
)

const activeDeliverablesText = computed(() => {
  const count = Math.max(0, Number(props.activeCount || 0))
  const noun = count === 1 ? 'entregable activo' : 'entregables activos'
  return `${props.progressPct}% avance activo · ${count} ${noun}`
})

const isHorizontalLayout = computed(() => props.layout === 'horizontal')

const chartHeight = computed(() => {
  if (isHorizontalLayout.value) {
    return Math.min(254, Math.max(244, Number(props.size || 246)))
  }
  return Math.min(246, Math.max(234, Number(props.size || 236)))
})

const emptyTitleText = computed(() =>
  hiddenKeys.value.length > 0 && Number(props.activeCount || 0) > 0
    ? 'Sin datos en filtro'
    : 'Sin flujo activo'
)

const emptySubtitleText = computed(() =>
  hiddenKeys.value.length > 0 && Number(props.activeCount || 0) > 0
    ? '0 entregables visibles'
    : '0 entregables activos'
)

const pieOption = computed(() => {
  if (!isPieChartType.value) return null
  const positives = visibleSlices.value.filter((st) => st.count > 0)
  const activeFocus =
    resolvedActiveKey.value && positives.some((st) => st.key === resolvedActiveKey.value)
      ? resolvedActiveKey.value
      : null

  const seriesData =
    positives.length === 0
      ? [
          {
            id: 'empty',
            itemKey: 'empty',
            name: emptyTitleText.value,
            value: 1,
            rawCount: 0,
            customSecondLine: emptySubtitleText.value,
            silent: true
          }
        ]
      : positives.map((st) => ({
          id: st.key,
          itemKey: st.key,
          name: st.label,
          value: st.count,
          rawCount: st.count,
          color: st.color,
          selected: activeFocus === st.key,
          isActive: activeFocus === st.key,
          dimmed: Boolean(activeFocus && activeFocus !== st.key),
          _slice: st
        }))

  return {
    animation: true,
    animationDuration: 600,
    animationEasing: 'cubicOut',
    animationDurationUpdate: 420,
    animationEasingUpdate: 'cubicOut',
    backgroundColor: 'transparent',
    tooltip: {
      show: positives.length > 0,
      confine: true,
      trigger: 'item',
      backgroundColor: 'rgba(11, 15, 23, 0.96)',
      borderColor: 'rgba(148, 163, 184, 0.2)',
      borderWidth: 1,
      padding: [8, 11],
      textStyle: { color: '#e2e8f0', fontSize: 11.5, fontFamily: 'inherit' },
      extraCssText: 'border-radius:10px;box-shadow:0 10px 28px rgba(0,0,0,0.55);',
      formatter: (p) => {
        const st = p?.data?._slice
        if (!st) return ''
        const noun = st.count === 1 ? 'entregable' : 'entregables'
        const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:${escapeHtml(st.color)};margin-right:6px"></span>`
        return (
          `<div style="font-weight:700;color:#fff;margin-bottom:3px">${dot}${escapeHtml(st.fullLabel)}</div>` +
          `<div style="color:#cbd5e1;font-variant-numeric:tabular-nums"><strong>${formatSliceDecimal(p.percent, '.')}%</strong> · ${st.count} ${noun}</div>`
        )
      }
    },
    series: [
      buildClassicSolidPieSeries({
        id: `pfd-pie-${activeUnit.value}-${activeFocus || 'all'}`,
        name: props.heading,
        radius: ['38%', '56%'],
        center: ['50%', '50%'],
        unitMode: activeUnit.value,
        minAngle: 10,
        minShowLabelAngle: 0,
        padAngle: 2,
        selectedOffset: 5,
        decimalSeparator: '.',
        labelLine: { length: 12, length2: 10, smooth: 0.12 },
        labelLayout: { hideOverlap: false },
        data: seriesData
      })
    ]
  }
})

function toggleFlowChip(key) {
  if (!key) return
  if (localActiveKey.value === key) localActiveKey.value = null
  if (hiddenKeys.value.includes(key)) {
    hiddenKeys.value = hiddenKeys.value.filter((k) => k !== key)
  } else {
    hiddenKeys.value = [...hiddenKeys.value, key]
  }
}

function resetFlowState() {
  activeUnit.value = defaultUnitKey.value
  hiddenKeys.value = []
  localActiveKey.value = null
  hoveredKey.value = null
}

function onFlowSelectKey(key) {
  if (!key || key === 'empty') return
  localActiveKey.value = localActiveKey.value === key ? null : key
  emit('select-key', key)
}

function onFlowSelect(payload) {
  emit('select', payload)
}
</script>

<template>
  <div class="pfd-panel">
    <!-- Cabecera sobria: Título + (i) fijable + Resumen global fuera de la dona -->
    <div class="pfd-header">
      <div class="pfd-header__left">
        <span class="pfd-title">{{ heading }}</span>

        <PortfolioFixedTooltip :width="340">
          <template #default="{ isPinned }">
            <button
              type="button"
              class="pfd-info-btn"
              :class="{ 'pfd-info-btn--pinned': isPinned }"
              :aria-label="`Información de ${heading}`"
            >
              ⓘ
            </button>
          </template>
          <template #content>
            <p class="font-bold text-[#6ee7b7] mb-1">
              {{ heading }} ({{ progressPct }}%)
            </p>
            <p class="text-slate-200 text-[11px] mb-1.5">
              Avance ponderado sobre flujo activo; excluye Pausado y Bloqueado.
            </p>
            <ul class="space-y-0.5 text-[11px] text-slate-200 border-t border-slate-800 pt-1.5 font-mono">
              <li v-for="st in normalizedSevenStates" :key="`tip-${st.key}`">
                • {{ st.label }} ({{ st.weight }}%): <strong>{{ st.count }}</strong> ({{ st.pct }}%)
              </li>
            </ul>
          </template>
        </PortfolioFixedTooltip>

        <span v-if="badgeLabel" class="pfd-team-badge">
          {{ badgeLabel }}
        </span>
      </div>

      <div class="pfd-header__right">
        <span class="pfd-summary-pill">
          <strong>{{ progressPct }}% avance activo</strong>
          <span class="pfd-summary-pill__sep">·</span>
          <span>{{ activeCount }} {{ activeCount === 1 ? 'entregable activo' : 'entregables activos' }}</span>
        </span>

        <span v-if="referenceLabel" class="pfd-ref-pill">
          {{ referenceLabel }}
        </span>
      </div>
    </div>

    <!-- Cuerpo adaptable: 2 columnas en Hero Global, vertical en tarjetas de escuadra -->
    <div
      class="pfd-body"
      :class="{ 'pfd-body--horizontal': layout === 'horizontal' }"
    >
      <div class="pfd-controls" @click.stop>
        <div class="pfd-toolbar">
          <div
            class="inline-flex items-center rounded-md bg-slate-900/90 border border-slate-700/60 p-0.5 text-[10.5px] font-semibold"
            role="group"
            aria-label="Unidad de visualización"
          >
            <button
              v-for="uOpt in FLOW_UNIT_OPTIONS"
              :key="uOpt.key"
              type="button"
              class="cursor-pointer rounded px-2 py-0.5 transition-colors"
              :class="activeUnit === uOpt.key ? 'bg-cyan-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'"
              @click.stop="activeUnit = uOpt.key"
            >
              {{ uOpt.label }}
            </button>
          </div>

          <button
            type="button"
            class="cursor-pointer inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold transition-colors"
            :class="
              isModified
                ? 'border-cyan-400/45 bg-cyan-500/12 text-cyan-200 hover:bg-cyan-500/20'
                : 'border-slate-700/60 bg-slate-900/70 text-slate-400 hover:text-slate-200 hover:border-slate-600'
            "
            title="Restablecer gráfica a su vista y unidad por defecto"
            @click.stop="resetFlowState"
          >
            <span>↻ Reset</span>
          </button>
        </div>

        <div class="pfd-chips-row">
          <button
            v-for="ch in flowChips"
            :key="ch.key"
            type="button"
            class="pfd-chip"
            :class="[
              ch.active ? 'pfd-chip--active' : 'pfd-chip--hidden',
              resolvedActiveKey === ch.key ? 'pfd-chip--focused' : ''
            ]"
            :title="ch.fullLabel"
            @mouseenter="hoveredKey = ch.key"
            @mouseleave="hoveredKey = null"
            @click.stop="toggleFlowChip(ch.key)"
          >
            <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: ch.color }" />
            <span>{{ ch.chipText }}</span>
          </button>
        </div>
      </div>

      <div class="pfd-chart-wrap" :aria-label="`${heading}: ${activeDeliverablesText}`" @click.stop>
        <EpicEChart
          v-if="pieOption"
          class="pfd-echart"
          :option="pieOption"
          :hovered-key="hoveredKey"
          :height="chartHeight"
          @select="onFlowSelect"
          @select-key="onFlowSelectKey"
        />
        <EpicEChart
          v-else
          class="pfd-echart"
          :slices="visibleSlices"
          :active-key="resolvedActiveKey"
          :hovered-key="hoveredKey"
          :chart-type="chartType"
          :unit-symbol="resolvedUnitSymbol"
          decimal-separator="."
          item-noun-singular="entregable"
          item-noun-plural="entregables"
          :empty-title="emptyTitleText"
          :empty-subtitle="emptySubtitleText"
          :height="chartHeight"
          @select="onFlowSelect"
          @select-key="onFlowSelectKey"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.pfd-panel {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 10px;
  width: 100%;
  height: 100%;
  padding: 14px 16px;
  border-radius: 14px;
  border: 1px solid rgba(148, 163, 184, 0.14);
  border-top: 2px solid rgba(52, 211, 153, 0.65);
  background: rgba(15, 23, 42, 0.65);
  overflow: visible;
}

.pfd-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 9px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.12);
}

.pfd-header__left,
.pfd-header__right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
}

.pfd-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

@media (min-width: 960px) {
  .pfd-body--horizontal {
    display: grid;
    grid-template-columns: minmax(300px, 1.04fr) minmax(240px, 0.96fr);
    gap: 16px;
    align-items: center;
  }

  .pfd-body--horizontal .pfd-chart-wrap {
    order: 1;
  }

  .pfd-body--horizontal .pfd-controls {
    order: 2;
    gap: 10px;
    justify-content: center;
  }

  .pfd-body--horizontal .pfd-chips-row {
    gap: 7px;
  }
}

.pfd-controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.pfd-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.pfd-chips-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.pfd-chip {
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.16);
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  transition: border-color 0.15s ease, background-color 0.15s ease, opacity 0.15s ease;
}

.pfd-chip--active {
  background: rgba(15, 23, 42, 0.85);
  color: #e2e8f0;
}

.pfd-chip--active:hover {
  border-color: rgba(34, 211, 238, 0.45);
}

.pfd-chip--hidden {
  background: rgba(11, 17, 30, 0.65);
  border-color: rgba(148, 163, 184, 0.08);
  color: #64748b;
  opacity: 0.42;
  text-decoration: line-through;
}

.pfd-chip--focused {
  border-color: rgba(34, 211, 238, 0.7);
  box-shadow: 0 0 0 1px rgba(34, 211, 238, 0.35);
}

.pfd-chart-wrap {
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
}

.pfd-echart {
  width: 100%;
  overflow: visible !important;
}

.pfd-echart :deep(div),
.pfd-echart :deep(canvas) {
  overflow: visible !important;
}

.pfd-title {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #6ee7b7;
}

.pfd-info-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.32);
  background: rgba(15, 23, 42, 0.85);
  color: #94a3b8;
  font-size: 11px;
  font-weight: 800;
  line-height: 1;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pfd-info-btn:hover {
  border-color: rgba(34, 211, 238, 0.6);
  color: #e2e8f0;
}

.pfd-info-btn--pinned {
  border-color: rgba(52, 211, 153, 0.65);
  background: rgba(16, 185, 129, 0.16);
  color: #6ee7b7;
}

.pfd-team-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.18);
  background: rgba(15, 23, 42, 0.78);
  font-size: 10px;
  font-weight: 700;
  color: #cbd5e1;
}

.pfd-summary-pill {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid rgba(52, 211, 153, 0.28);
  background: rgba(16, 185, 129, 0.1);
  font-size: 11px;
  font-weight: 600;
  color: #cbd5e1;
  font-variant-numeric: tabular-nums;
}

.pfd-summary-pill strong {
  font-weight: 800;
  color: #6ee7b7;
}

.pfd-summary-pill__sep {
  color: #64748b;
}

.pfd-ref-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.2);
  background: rgba(15, 23, 42, 0.78);
  font-size: 10.5px;
  font-weight: 600;
  color: #bae6fd;
}
</style>
