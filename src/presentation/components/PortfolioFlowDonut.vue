<script setup>
/**
 * ============================================================================
 * Componente: PortfolioFlowDonut.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Torta KPI interactiva para Flujo Activo del Resumen Ejecutivo (Hito #26.9-D):
 *     - Dona amplia (160px–176px en escritorio, cero textos pisados).
 *     - Centro con `% Avance Activo` y subtítulo `X entregables activos`.
 *     - Conmutador `%` | `Cant.`, tooltip `(i)` fijable y drill-down interactivo
 *       por segmento/leyenda con chip `"Ver todos"`.
 *     - Integra los 7 estados activos en orden oficial (`Aprobado`, `Listo QA`,
 *       `PR Aprob.`, `En Revisión`, `En Progreso`, `Por Hacer`, `Rechazado`).
 * ============================================================================
 */
import { computed, ref } from 'vue'
import PortfolioFixedTooltip from './PortfolioFixedTooltip.vue'

const SEVEN_ACTIVE_STATES_ORDER = Object.freeze([
  { key: 'aprobado', label: 'Aprobado', color: '#34d399', weight: 100 },
  { key: 'listo para qa', label: 'Listo QA', color: '#22d3ee', weight: 90 },
  { key: 'pr aprobado', label: 'PR Aprob.', color: '#818cf8', weight: 70 },
  { key: 'en revision', label: 'En Revisión', color: '#fbbf24', weight: 50 },
  { key: 'en progreso', label: 'En Progreso', color: '#0ea5e9', weight: 25 },
  { key: 'por hacer', label: 'Por Hacer', color: '#64748b', weight: 0 },
  { key: 'rechazado', label: 'Rechazado', color: '#f97316', weight: 0 },
])

const props = defineProps({
  heading: {
    type: String,
    default: 'Flujo Activo',
  },
  progressPct: {
    type: Number,
    default: 0,
  },
  activeCount: {
    type: Number,
    default: 0,
  },
  segments: {
    type: Array,
    default: () => [],
  },
  referenceLabel: {
    type: String,
    default: '',
  },
  badgeLabel: {
    type: String,
    default: '',
  },
  size: {
    type: Number,
    default: 168,
  },
})

const displayMode = ref('pct')
const selectedStateKey = ref(null)

const normalizedSevenStates = computed(() => {
  const byKey = new Map((props.segments || []).map((s) => [s.key, s]))
  const denom = Math.max(0, Number(props.activeCount || 0))
  return SEVEN_ACTIVE_STATES_ORDER.map((spec) => {
    const raw = byKey.get(spec.key)
    const count = Math.max(0, Number(raw?.count || 0))
    const pct =
      denom > 0
        ? Math.round((count / denom) * 1000) / 10
        : Number(raw?.pct || 0)
    return {
      ...spec,
      count,
      pct,
    }
  })
})

const arcs = computed(() => {
  let offset = 25
  return normalizedSevenStates.value
    .filter((st) => st.count > 0 && st.pct > 0)
    .map((st) => {
      const length = Math.max(0, Math.min(100, st.pct))
      const arc = {
        key: st.key,
        label: st.label,
        color: st.color,
        dashArray: `${length} ${Math.max(0, 100 - length)}`,
        dashOffset: offset,
      }
      offset -= length
      return arc
    })
})

const selectedSegment = computed(() =>
  normalizedSevenStates.value.find((s) => s.key === selectedStateKey.value) || null
)

const centerSummary = computed(() => {
  if (selectedSegment.value) {
    const st = selectedSegment.value
    return {
      main: displayMode.value === 'pct' ? `${st.pct}%` : String(st.count),
      sub: `${st.label} (${displayMode.value === 'pct' ? st.count : `${st.pct}%`})`,
      isFiltered: true,
    }
  }
  return {
    main: `${props.progressPct}%`,
    sub: `${props.activeCount} ${props.activeCount === 1 ? 'entregable activo' : 'entregables activos'}`,
    isFiltered: false,
  }
})

function toggleStateDrilldown(key) {
  selectedStateKey.value = selectedStateKey.value === key ? null : key
}
</script>

<template>
  <div class="pfd-panel">
    <!-- Cabecera: Título + (i) fijable + Referencia opcional + Conmutador % | Cant. -->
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
            <p class="font-bold text-[#a3e635] mb-1">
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

        <button
          v-if="selectedStateKey"
          type="button"
          class="pfd-reset-chip"
          @click="selectedStateKey = null"
        >
          Ver todos ✕
        </button>
      </div>

      <div class="pfd-header__right">
        <span v-if="referenceLabel" class="pfd-ref-pill">
          {{ referenceLabel }}
        </span>

        <div class="pfd-mode-switch" role="group" aria-label="Modo de visualización">
          <button
            type="button"
            class="pfd-mode-btn"
            :class="{ 'pfd-mode-btn--active': displayMode === 'pct' }"
            @click="displayMode = 'pct'"
          >
            %
          </button>
          <button
            type="button"
            class="pfd-mode-btn"
            :class="{ 'pfd-mode-btn--active': displayMode === 'count' }"
            @click="displayMode = 'count'"
          >
            Cant.
          </button>
        </div>
      </div>
    </div>

    <!-- Cuerpo: Dona KPI 160-176px + Leyenda ordenada de los 7 estados activos -->
    <div class="pfd-body">
      <div
        class="pfd-donut"
        :style="{ '--pfd-size': `${size}px` }"
        role="img"
        :aria-label="`${heading}: ${centerSummary.main} ${centerSummary.sub}`"
      >
        <svg class="pfd-donut__svg" viewBox="0 0 42 42" aria-hidden="true">
          <circle
            class="pfd-donut__track"
            cx="21"
            cy="21"
            r="15.9155"
            fill="none"
            stroke-width="4.6"
          />
          <circle
            v-for="arc in arcs"
            :key="arc.key"
            cx="21"
            cy="21"
            r="15.9155"
            fill="none"
            :stroke="arc.color"
            :stroke-width="selectedStateKey === arc.key ? 5.6 : 4.6"
            :stroke-dasharray="arc.dashArray"
            :stroke-dashoffset="arc.dashOffset"
            class="pfd-donut__arc"
            :style="{
              opacity: selectedStateKey && selectedStateKey !== arc.key ? 0.22 : 1,
            }"
            @click="toggleStateDrilldown(arc.key)"
          />
        </svg>

        <div class="pfd-donut__center">
          <strong
            class="pfd-donut__value"
            :class="{ 'pfd-donut__value--filtered': centerSummary.isFiltered }"
          >
            {{ centerSummary.main }}
          </strong>
          <span class="pfd-donut__sub">
            {{ centerSummary.sub }}
          </span>
        </div>
      </div>

      <div class="pfd-legend">
        <button
          v-for="st in normalizedSevenStates"
          :key="st.key"
          type="button"
          class="pfd-legend__item"
          :class="{
            'pfd-legend__item--selected': selectedStateKey === st.key,
            'pfd-legend__item--zero': st.count === 0,
          }"
          :style="{
            opacity: selectedStateKey && selectedStateKey !== st.key ? 0.42 : 1,
          }"
          @click="toggleStateDrilldown(st.key)"
        >
          <span class="pfd-legend__dot" :style="{ backgroundColor: st.color }" />
          <span class="pfd-legend__label">{{ st.label }}</span>
          <strong class="pfd-legend__val">
            {{ displayMode === 'pct' ? `${st.pct}%` : st.count }}
          </strong>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pfd-panel {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  width: 100%;
  height: 100%;
  padding: 14px 16px;
  border-radius: 14px;
  border: 1px solid rgba(163, 230, 53, 0.28);
  background: linear-gradient(145deg, rgba(16, 30, 43, 0.92) 0%, rgba(9, 15, 29, 0.96) 100%);
  box-shadow: 0 0 22px rgba(163, 230, 53, 0.06);
}

.pfd-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.14);
}

.pfd-header__left,
.pfd-header__right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
}

.pfd-title {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #a3e635;
}

.pfd-info-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid rgba(34, 211, 238, 0.42);
  background: rgba(15, 23, 42, 0.92);
  color: #67e8f9;
  font-size: 11px;
  font-weight: 800;
  line-height: 1;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pfd-info-btn:hover {
  border-color: #22d3ee;
  background: rgba(34, 211, 238, 0.16);
  color: #ffffff;
}

.pfd-info-btn--pinned {
  border-color: #a3e635;
  background: rgba(163, 230, 53, 0.22);
  color: #bef264;
  box-shadow: 0 0 10px rgba(163, 230, 53, 0.35);
}

.pfd-team-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(15, 23, 42, 0.85);
  font-size: 10px;
  font-weight: 700;
  color: #cbd5e1;
}

.pfd-ref-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 8px;
  border: 1px solid rgba(34, 211, 238, 0.3);
  background: rgba(8, 14, 26, 0.9);
  font-size: 10.5px;
  font-weight: 600;
  color: #bae6fd;
}

.pfd-reset-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(34, 211, 238, 0.45);
  background: rgba(34, 211, 238, 0.14);
  color: #67e8f9;
  font-size: 10px;
  font-weight: 800;
  cursor: pointer;
}

.pfd-mode-switch {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: #070d19;
}

.pfd-mode-btn {
  padding: 2px 8px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: #94a3b8;
  font-size: 10px;
  font-weight: 800;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pfd-mode-btn:hover {
  color: #f8fafc;
}

.pfd-mode-btn--active {
  background: #22d3ee;
  color: #020617;
}

.pfd-body {
  display: flex;
  align-items: center;
  gap: 18px;
  width: 100%;
}

.pfd-donut {
  position: relative;
  width: var(--pfd-size, 168px);
  height: var(--pfd-size, 168px);
  flex-shrink: 0;
}

.pfd-donut__svg {
  width: 100%;
  height: 100%;
  display: block;
}

.pfd-donut__track {
  stroke: rgba(148, 163, 184, 0.15);
}

.pfd-donut__arc {
  cursor: pointer;
  transition: stroke-width 0.2s ease, opacity 0.2s ease;
}

.pfd-donut__center {
  position: absolute;
  inset: 22px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  text-align: center;
  pointer-events: none;
}

.pfd-donut__value {
  font-size: 26px;
  font-weight: 900;
  line-height: 1;
  color: #a3e635;
  font-variant-numeric: tabular-nums;
}

.pfd-donut__value--filtered {
  font-size: 22px;
  color: #f8fafc;
}

.pfd-donut__sub {
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1.2;
  color: #cbd5e1;
  max-width: 112px;
}

.pfd-legend {
  flex: 1 1 auto;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 10px;
}

.pfd-legend__item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 5px 8px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.14);
  background: rgba(11, 18, 32, 0.82);
  color: #e2e8f0;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, opacity 0.15s ease;
}

.pfd-legend__item:hover {
  border-color: rgba(34, 211, 238, 0.45);
  background: rgba(15, 23, 42, 0.95);
}

.pfd-legend__item--selected {
  border-color: #22d3ee;
  background: rgba(34, 211, 238, 0.12);
}

.pfd-legend__item--zero {
  color: #94a3b8;
  border-color: rgba(148, 163, 184, 0.08);
}

.pfd-legend__dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

.pfd-legend__label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.pfd-legend__val {
  flex-shrink: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 800;
  color: #f8fafc;
  font-variant-numeric: tabular-nums;
}

.pfd-legend__item--zero .pfd-legend__val {
  color: #64748b;
}

@media (max-width: 639px) {
  .pfd-body {
    flex-direction: column;
  }

  .pfd-donut {
    width: 152px;
    height: 152px;
  }

  .pfd-legend {
    width: 100%;
  }
}
</style>
