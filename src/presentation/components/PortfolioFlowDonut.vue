<script setup>
/**
 * ============================================================================
 * Componente: PortfolioFlowDonut.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Torta ejecutiva interactiva para Flujo Activo del Consolidado Semanal
 *   estandarizada con el motor visual de la Sección 3 (Hito #26.9-E):
 *     - Anillo redondeado con separación, `glow` y centro 100% despejado.
 *     - Punteros externos angulados (`polyline`) anti-colisión y tooltip
 *       flotante oscuro en `hover`.
 *     - Selector `% | Cant.`, botón `↻ Reset` y fila envolvente (`flex-wrap`)
 *       de chips con los nombres completos sin truncar de los 7 estados activos.
 *     - Resumen global (`X% avance activo · N entregables activos`) en cabecera
 *       limpia fuera del centro de la dona.
 * ============================================================================
 */
import { computed } from 'vue'
import PortfolioFixedTooltip from './PortfolioFixedTooltip.vue'
import ExecutiveInteractiveChart from './ExecutiveInteractiveChart.vue'

const SEVEN_ACTIVE_STATES_ORDER = Object.freeze([
  { key: 'aprobado', label: 'Aprobado', color: '#34d399', weight: 100 },
  { key: 'listo para qa', label: 'Listo QA', color: '#22d3ee', weight: 90 },
  { key: 'pr aprobado', label: 'PR Aprob.', color: '#818cf8', weight: 70 },
  { key: 'en revision', label: 'En Revisión', color: '#fbbf24', weight: 50 },
  { key: 'en progreso', label: 'En Progreso', color: '#0ea5e9', weight: 25 },
  { key: 'por hacer', label: 'Por Hacer', color: '#64748b', weight: 0 },
  { key: 'rechazado', label: 'Rechazado', color: '#f97316', weight: 0 },
])

const FLOW_UNIT_OPTIONS = Object.freeze([
  { key: 'pct', label: '%' },
  { key: 'count', label: 'Cant.' },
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
    default: 212,
  },
})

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
      fullLabel: `${spec.label} (${spec.weight}%)`,
      count,
      pct,
    }
  })
})

const activeDeliverablesText = computed(() => {
  const count = Math.max(0, Number(props.activeCount || 0))
  const noun = count === 1 ? 'entregable activo' : 'entregables activos'
  return `${props.progressPct}% avance activo · ${count} ${noun}`
})

const chartHeight = computed(() => Math.max(198, Number(props.size || 212)))
</script>

<template>
  <div class="pfd-panel">
    <!-- Cabecera: Título + (i) fijable + Resumen global fuera de la dona -->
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

    <!-- Motor Visual Homologado: % | Cant. + ↻ Reset + 7 Chips sin truncar + Torta con Glow -->
    <ExecutiveInteractiveChart
      :items="normalizedSevenStates"
      :view-options="[]"
      default-view="donut"
      :unit-options="FLOW_UNIT_OPTIONS"
      default-unit="pct"
      accent="cyan"
      decimal-separator="."
      item-noun-singular="entregable"
      item-noun-plural="entregables"
      empty-title="Sin flujo activo"
      empty-subtitle="0 entregables activos"
      :svg-height="chartHeight"
      :aria-label="`${heading}: ${activeDeliverablesText}`"
    />
  </div>
</template>

<style scoped>
.pfd-panel {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  height: 100%;
  padding: 14px 16px;
  border-radius: 14px;
  border: 1px solid rgba(163, 230, 53, 0.28);
  background: linear-gradient(145deg, rgba(16, 30, 43, 0.92) 0%, rgba(9, 15, 29, 0.96) 100%);
  box-shadow: 0 0 22px rgba(163, 230, 53, 0.06);
  overflow: visible;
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

.pfd-summary-pill {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid rgba(163, 230, 53, 0.36);
  background: rgba(163, 230, 53, 0.1);
  font-size: 11px;
  font-weight: 600;
  color: #e2e8f0;
  font-variant-numeric: tabular-nums;
}

.pfd-summary-pill strong {
  font-weight: 800;
  color: #bef264;
}

.pfd-summary-pill__sep {
  color: #64748b;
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
</style>
