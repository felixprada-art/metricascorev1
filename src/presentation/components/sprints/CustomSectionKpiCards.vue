<script setup>
/**
 * ============================================================================
 * Subcomponente Ejecutivo: CustomSectionKpiCards.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Renderiza los KPIs personalizados asignados a una sección específica
 *   (`section_1`, `section_2`, `section_3` o `section_4`) del Dashboard Bento,
 *   respetando al 100% la estética corporativa EPIC (azul marino profundo,
 *   bordes `#1c2b48`, acentos cian `#22D3EE` / lima `#A3E635` / ámbar `#F59E0B`,
 *   rojo exclusivo para eliminar/bugs; cero tonos morados) y modo Claro/Oscuro.
 *
 *   Incluye:
 *     - Popover ejecutivo `(i)` fijable (`📌 Fijar / 📌 Fijo en pantalla`).
 *     - Conmutador local de gráfica (`Torta | Barras | Área`).
 *     - Chips de filtro interactivos por categoría/serie.
 *     - Botón `Detalle ↗` conectado al modal auditable de tareas ClickUp.
 *     - Botón `🗑` de eliminación protegido por clave PIN `123456`.
 * ============================================================================
 */

import { ref, onMounted, onBeforeUnmount } from 'vue'
import { Info, Sparkles, Trash2, X } from 'lucide-vue-next'
import EpicEChart from '../charts/EpicEChart.vue'
import { formatSpanishFieldLabel } from '../../../application/dynamic-builder/kpiStudioCatalogAndDemo.js'

defineProps({
  cards: {
    type: Array,
    default: () => []
  },
  sectionKey: {
    type: String,
    required: true
  }
})

const emit = defineEmits([
  'audit',
  'request-delete',
  'change-mode',
  'toggle-highlight',
  'reset-filters'
])

const CHART_MODE_OPTIONS = Object.freeze([
  { mode: 'doughnut', label: 'Torta' },
  { mode: 'bar', label: 'Barras' },
  { mode: 'area', label: 'Área' }
])

function getVisibleChartOptions(metric) {
  const enabled =
    Array.isArray(metric?.enabledChartTypes) && metric.enabledChartTypes.length > 0
      ? metric.enabledChartTypes
      : ['doughnut', 'bar', 'area']
  const filtered = CHART_MODE_OPTIONS.filter((opt) => enabled.includes(opt.mode))
  return filtered.length > 0 ? filtered : CHART_MODE_OPTIONS
}

const hoveredTipRecipeId = ref(null)
const pinnedTipRecipeId = ref(null)

function isTipOpen(recipeId) {
  return Boolean(
    recipeId &&
      (hoveredTipRecipeId.value === recipeId || pinnedTipRecipeId.value === recipeId)
  )
}

function isTipPinned(recipeId) {
  return Boolean(recipeId && pinnedTipRecipeId.value === recipeId)
}

function onTipEnter(recipeId) {
  if (!recipeId) return
  hoveredTipRecipeId.value = recipeId
}

function onTipLeave(recipeId) {
  if (hoveredTipRecipeId.value === recipeId) {
    hoveredTipRecipeId.value = null
  }
}

function toggleTipPin(recipeId) {
  if (!recipeId) return
  if (pinnedTipRecipeId.value === recipeId) {
    pinnedTipRecipeId.value = null
    hoveredTipRecipeId.value = null
  } else {
    pinnedTipRecipeId.value = recipeId
    hoveredTipRecipeId.value = recipeId
  }
}

function closeTip(recipeId = null) {
  if (!recipeId || pinnedTipRecipeId.value === recipeId) {
    pinnedTipRecipeId.value = null
  }
  if (!recipeId || hoveredTipRecipeId.value === recipeId) {
    hoveredTipRecipeId.value = null
  }
}

function handleOutsideClick(event) {
  if (!pinnedTipRecipeId.value && !hoveredTipRecipeId.value) return
  const inside = event.target?.closest?.('[data-custom-kpi-tip]')
  if (!inside) {
    closeTip()
  }
}

function handleEscapeKey(event) {
  if (event.key === 'Escape' && (pinnedTipRecipeId.value || hoveredTipRecipeId.value)) {
    closeTip()
  }
}

function describeFormula(metric) {
  const unit = String(metric?.unit || metric?.unitType || 'count')
  const dim1 = formatSpanishFieldLabel(metric?.dimensionField || 'Campo CSV')
  const dim2 = metric?.secondaryDimensionField
    ? formatSpanishFieldLabel(metric.secondaryDimensionField)
    : ''
  if (unit === 'percentage' || metric?.aggregationType === 'percentage') {
    return `Participación porcentual (%) sobre el universo filtrado del Sprint agrupado por «${dim1}».`
  }
  if (unit === 'days') {
    const sDate = formatSpanishFieldLabel(metric?.startDateField || 'Start Date')
    const eDate = formatSpanishFieldLabel(metric?.endDateField || 'Fecha Fin')
    return `Promedio de días calendario entre «${sDate}» y «${eDate}» agrupado por «${dim1}».`
  }
  if (unit === 'hours') {
    return `Suma de horas invertidas (Time Logged exclusivo App Web) agrupada por «${dim1}».`
  }
  return `Conteo neto de entregables en ClickUp agrupado por «${dim1}»${dim2 ? ` × «${dim2}»` : ''}.`
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('click', handleOutsideClick)
    document.addEventListener('keydown', handleEscapeKey)
  }
})

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', handleOutsideClick)
    document.removeEventListener('keydown', handleEscapeKey)
  }
})
</script>

<template>
  <div
    v-if="cards.length > 0"
    class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch pt-1"
    :data-custom-kpi-section="sectionKey"
  >
    <article
      v-for="card in cards"
      :key="card.metric.recipeId"
      class="lg:col-span-6 custom-bento-kpi-card relative flex flex-col justify-between lg:min-h-[360px]"
      :class="isTipOpen(card.metric.recipeId) ? 'z-[95]' : 'z-10'"
    >
      <!-- Cabecera Ejecutiva del KPI Creado -->
      <div class="space-y-1.5 pb-2.5 mb-1 border-b border-white/[0.07] shrink-0">
        <div class="flex flex-wrap items-center justify-between gap-1.5">
          <div class="inline-flex items-center gap-1.5 min-w-0">
            <span
              class="inline-flex items-center justify-center w-5 h-5 rounded border border-cyan-400/35 bg-cyan-500/10 text-cyan-300 shrink-0"
              title="KPI Personalizado"
            >
              <Sparkles class="w-3 h-3" />
            </span>

            <!-- Título + Popover (i) fijable con 📌 -->
            <div
              data-custom-kpi-tip
              class="relative inline-flex items-center gap-1.5 min-w-0"
              @mouseenter="onTipEnter(card.metric.recipeId)"
              @mouseleave="onTipLeave(card.metric.recipeId)"
              @click.stop
            >
              <button
                type="button"
                class="cursor-pointer inline-flex items-center gap-1 text-left focus:outline-none group/ckpitip min-w-0"
                @click.stop="toggleTipPin(card.metric.recipeId)"
              >
                <h3 class="text-[13px] font-bold tracking-normal text-white group-hover/ckpitip:text-cyan-300 truncate">
                  {{ card.metric.name }}
                </h3>
                <span
                  class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border shrink-0 transition-colors"
                  :class="
                    isTipPinned(card.metric.recipeId)
                      ? 'bg-sky-400 text-slate-950 border-sky-300'
                      : 'bg-[#0d1424] text-slate-400 border-white/15 group-hover/ckpitip:text-cyan-300'
                  "
                >
                  <Info class="w-2.5 h-2.5" />
                </span>
              </button>

              <div
                v-show="isTipOpen(card.metric.recipeId)"
                role="dialog"
                class="absolute left-0 top-full mt-1.5 w-72 sm:w-80 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[110] backdrop-blur-md pointer-events-auto"
                :class="
                  isTipPinned(card.metric.recipeId)
                    ? 'border-sky-400/75 ring-1 ring-sky-400/30'
                    : 'border-sky-400/40'
                "
                @click.stop
              >
                <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                  <span class="text-[10.5px] font-bold font-kpi text-cyan-300 uppercase truncate">
                    KPI Personalizado
                  </span>
                  <div class="inline-flex items-center gap-1 shrink-0">
                    <span class="rounded px-1.5 py-0.5 text-[9px] font-semibold border border-white/[0.08] bg-white/[0.05] text-slate-300">
                      {{ isTipPinned(card.metric.recipeId) ? '📌 Fijo en pantalla' : '📌 Fijar' }}
                    </span>
                    <button
                      v-if="isTipPinned(card.metric.recipeId)"
                      type="button"
                      class="cursor-pointer inline-flex items-center justify-center w-4.5 h-4.5 rounded text-slate-400 hover:text-white hover:bg-white/10"
                      @click.stop="closeTip(card.metric.recipeId)"
                    >
                      <X class="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
                  <p v-if="card.metric.description" class="text-slate-200">
                    <strong class="text-cyan-300">Propósito:</strong> {{ card.metric.description }}
                  </p>
                  <p class="text-slate-300" :class="card.metric.description ? 'pt-1 border-t border-white/[0.06]' : ''">
                    <strong class="text-lime-300">Cálculo en Origen:</strong> {{ describeFormula(card.metric) }}
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              class="cursor-pointer rounded border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-kpi font-semibold text-sky-300 shrink-0 transition-colors"
              title="Auditar entregables del KPI"
              @click.stop="emit('audit', card.metric)"
            >
              Detalle ↗
            </button>
          </div>

          <!-- Controles derechos: Gráficos habilitados (1 o varios) + Eliminar con PIN -->
          <div class="inline-flex items-center gap-1.5 flex-wrap shrink-0" @click.stop>
            <div
              v-if="getVisibleChartOptions(card.metric).length > 1"
              class="inline-flex items-center rounded bg-[#162137] border border-white/[0.06] p-0.5 text-[10px] font-semibold"
            >
              <button
                v-for="opt in getVisibleChartOptions(card.metric)"
                :key="`${card.metric.recipeId}-${opt.mode}`"
                type="button"
                class="cursor-pointer rounded px-1.5 py-0.5 transition-colors"
                :class="
                  card.mode === opt.mode
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                "
                @click.stop="emit('change-mode', { recipeId: card.metric.recipeId, mode: opt.mode })"
              >
                {{ opt.label }}
              </button>
            </div>
            <span
              v-else
              class="inline-flex items-center rounded border border-white/[0.08] bg-[#162137] px-2 py-0.5 text-[10px] font-kpi font-semibold text-sky-300"
            >
              {{ getVisibleChartOptions(card.metric)[0]?.label || 'Gráfica' }}
            </span>

            <button
              type="button"
              class="cursor-pointer inline-flex items-center justify-center rounded border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-1.5 py-1 text-rose-300 hover:text-rose-200 transition-colors"
              title="Eliminar KPI (requiere PIN 123456)"
              @click.stop="emit('request-delete', card.metric)"
            >
              <Trash2 class="w-3 h-3" />
            </button>
          </div>
        </div>

        <!-- Subtítulo de campos CSV cruzados + Filtros de origen aplicados -->
        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 leading-tight">
          <div class="flex flex-wrap items-center gap-1.5 min-w-0">
            <span class="truncate">
              {{ card.metric.description || `Cruce: ${formatSpanishFieldLabel(card.metric.dimensionField)}${card.metric.secondaryDimensionField ? ` × ${formatSpanishFieldLabel(card.metric.secondaryDimensionField)}` : ''}` }}
            </span>
            <span
              v-for="(fc, fIdx) in (card.metric.filterCriteria || [])"
              :key="`fc-${card.metric.recipeId}-${fIdx}`"
              class="inline-flex items-center rounded border border-amber-400/35 bg-amber-500/10 px-1.5 py-0.2 text-[9.5px] font-kpi font-semibold text-amber-200"
            >
              Filtro: {{ formatSpanishFieldLabel(fc.field) }} {{ fc.operator === 'not_equals' ? '≠' : '=' }} {{ fc.value }}
            </span>
          </div>
          <span class="font-kpi font-bold text-cyan-300 tabular-nums shrink-0">
            {{ card.metric.summaryValue }} {{ card.metric.unitLabel }}
          </span>
        </div>

        <!-- Chips de Filtro Interactivo en Vivo sobre el Gráfico + Botón Reset Todos -->
        <div
          v-if="card.chartModel.legendItems.length > 0"
          class="flex flex-wrap items-center gap-1.5 min-h-[22px] pt-0.5"
        >
          <button
            v-for="leg in card.chartModel.legendItems.slice(0, 10)"
            :key="`${card.metric.recipeId}-leg-${leg.label}`"
            type="button"
            class="cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
            :class="
              leg.active !== false
                ? 'bg-[#152036] border-white/[0.09] text-slate-200 hover:border-sky-400/50'
                : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
            "
            title="Clic para filtrar / mostrar esta categoría en la gráfica"
            @click.stop="emit('toggle-highlight', { recipeId: card.metric.recipeId, label: leg.label })"
          >
            <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: leg.color }" />
            <span class="max-w-[130px] truncate">{{ leg.label }}</span>
            <strong class="font-kpi text-white">{{ leg.value }}</strong>
          </button>

          <button
            v-if="(card.chartModel.hiddenCount || 0) > 0"
            type="button"
            class="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-bold bg-sky-500/15 border border-sky-400/45 text-sky-300 whitespace-nowrap"
            @click.stop="emit('reset-filters', card.metric.recipeId)"
          >
            ↺ Todos
          </button>
        </div>
      </div>

      <!-- Lienzo ECharts o Aviso de Campo / Filtro Sin Coincidencias -->
      <div class="flex-1 min-h-[228px] flex items-center justify-center py-2">
        <div
          v-if="card.metric.isEvaluated === false"
          class="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-5 text-center max-w-md space-y-1"
        >
          <span class="inline-flex items-center rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200">
            Falta campo en origen
          </span>
          <p class="text-xs text-amber-100/90 leading-relaxed">
            {{ card.metric.missingReason || 'La columna requerida no está presente en el CSV de este Sprint.' }}
          </p>
        </div>

        <EpicEChart
          v-else-if="card.chartModel.hasData"
          :height="220"
          class="bento-chart-canvas w-full"
          :option="card.chartModel.option"
        />

        <div v-else class="text-xs text-slate-400 text-center py-10">
          Sin registros coincidentes en este Sprint ({{ card.metric.totalUniverseRows || 0 }} filas evaluadas)
        </div>
      </div>

      <!-- Pie compacto con trazabilidad y acceso al detalle auditable -->
      <div class="pt-2 mt-1 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[10.5px] tabular-nums shrink-0">
        <span class="text-slate-400 truncate">
          Muestra auditada: <strong class="font-kpi text-white">{{ card.metric.matchedRowsCount ?? card.metric.matchedCount ?? 0 }}</strong> de {{ card.metric.totalUniverseRows ?? card.metric.matchedCount ?? 0 }} registros
        </span>
        <button
          type="button"
          class="cursor-pointer font-kpi font-semibold text-sky-300 hover:underline shrink-0"
          @click.stop="emit('audit', card.metric)"
        >
          Ver Tareas ({{ card.metric.matchedClickUpTasks?.length || 0 }}) ↗
        </button>
      </div>
    </article>
  </div>
</template>

<style scoped>
.custom-bento-kpi-card {
  background: linear-gradient(180deg, #10192d 0%, #0d1424 100%);
  border: 1px solid #1c2b48;
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 12px 28px -8px rgba(0, 0, 0, 0.65);
  overflow: visible !important;
  transition: border-color 220ms ease, box-shadow 220ms ease;
}

.custom-bento-kpi-card:hover {
  border-color: rgba(56, 189, 248, 0.45);
  box-shadow: 0 14px 32px -8px rgba(0, 0, 0, 0.72), 0 0 18px -6px rgba(14, 165, 233, 0.18);
}

.bento-chart-canvas :deep(div),
.bento-chart-canvas :deep(svg),
.bento-chart-canvas :deep(canvas) {
  overflow: visible !important;
}

:global(.light) .custom-bento-kpi-card,
:global([data-theme="light"]) .custom-bento-kpi-card {
  background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
  border-color: #cbd5e1;
  box-shadow: 0 8px 22px -8px rgba(15, 23, 42, 0.12);
  color: #0f172a;
}

:global(.light) .custom-bento-kpi-card h3,
:global([data-theme="light"]) .custom-bento-kpi-card h3,
:global(.light) .custom-bento-kpi-card strong,
:global([data-theme="light"]) .custom-bento-kpi-card strong {
  color: #0f172a;
}
</style>
