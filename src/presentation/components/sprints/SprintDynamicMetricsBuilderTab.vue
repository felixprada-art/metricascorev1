<script setup>
/**
 * ============================================================================
 * Subcomponente Contenedor de Pestaña 2: SprintDynamicMetricsBuilderTab.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Orquesta la Pestaña Secundaria del módulo del Sprint:
 *   "Creación de Nuevas Métricas (Cruces ClickUp)", integrando de forma limpia:
 *     1. `MetricAdvisorChatModal.vue`: Botón destacado en cian/lima
 *        "Asistente de Métricas: ¿Qué puedo medir?" + Modal de Chat interactivo
 *        conectado a `askLocalMetricAdvisor` con chips rápidos y acciones en 1 clic.
 *     2. `DynamicCrossMetricBuilder.vue`: Explorador visual de campos por grupo
 *        (`groupedFieldsForUi`), comparador de estados específicos, selector
 *        propio `Barras | Área | Torta` y botones `+ Crear y Pintar en el Sprint`
 *        y `Fijar como Métrica Global`.
 *
 *   Paleta Corporativa Estricta:
 *     Oscuro `#0B0F17` / `#111827`, Lima `#BEF264` y Cian `#22D3EE` (cero morados).
 * ============================================================================
 */

import { ref, computed } from 'vue'
import { ArrowLeft, Layers, Sparkles } from 'lucide-vue-next'
import { useSchemaCatalogStore } from '../../../state/useSchemaCatalogStore.js'
import DynamicCrossMetricBuilder from '../DynamicCrossMetricBuilder.vue'
import MetricAdvisorChatModal from '../MetricAdvisorChatModal.vue'

defineProps({
  sprintId: {
    type: String,
    default: ''
  },
  sprintName: {
    type: String,
    default: ''
  },
  squadId: {
    type: String,
    default: ''
  },
  squadLabel: {
    type: String,
    default: ''
  },
  isWebSquad: {
    type: Boolean,
    default: false
  },
  hasRealData: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['switch-to-bento'])

const schemaStore = useSchemaCatalogStore()
const crossBuilderRef = ref(null)

const totalRowsCount = computed(() =>
  Array.isArray(schemaStore.prunedRows) ? schemaStore.prunedRows.length : 0
)

const newColumnsCount = computed(() =>
  Array.isArray(schemaStore.newlyDetectedColumns)
    ? schemaStore.newlyDetectedColumns.length
    : 0
)

function handleLoadRecipeFromAdvisor(recipePayload) {
  crossBuilderRef.value?.loadRecipeIntoForm(recipePayload)
}
</script>

<template>
  <div class="space-y-5">
    <!-- ================================================================== -->
    <!-- CABECERA DE LA PESTAÑA 2 + BOTÓN DESTACADO ASISTENTE DE MÉTRICAS   -->
    <!-- ================================================================== -->
    <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-4 rounded-2xl border border-slate-800/90 bg-[#0d1322]/95 p-4 sm:p-5 shadow-xl">
      <div class="space-y-1.5 min-w-0">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/50 bg-cyan-950/60 px-2.5 py-0.5 text-[10px] font-mono font-black uppercase tracking-wider text-cyan-300">
            <Layers class="h-3 w-3" />
            <span>CONSTRUCTOR MULTIDIMENSIONAL CLICKUP</span>
          </span>

          <span class="rounded-full border border-slate-800 bg-slate-900 px-2.5 py-0.5 text-[10.5px] font-mono text-slate-300">
            {{ totalRowsCount }} entregables · {{ schemaStore.exportFormat }}
          </span>

          <span
            v-if="newColumnsCount > 0"
            class="inline-flex items-center gap-1 rounded-full border border-lime-400/45 bg-lime-950/40 px-2.5 py-0.5 text-[10.5px] font-mono font-bold text-lime-300"
          >
            <Sparkles class="h-3 w-3" />
            <span>+{{ newColumnsCount }} campo(s) nuevo(s) en CSV</span>
          </span>
        </div>

        <h2 class="text-base sm:text-lg font-extrabold text-white tracking-tight">
          Constructor de Métricas Ejecutivas y Cruces Dinámicos del Sprint
        </h2>
        <p class="text-xs text-slate-400 leading-relaxed max-w-3xl">
          ¿Necesitas cruzar dos dimensiones de ClickUp o comparar estados específicos? Sigue los 3 pasos guiados o consulta al Asistente para pintar nuevas métricas en 1 clic.
        </p>
      </div>

      <!-- Acciones Superiores: Botón Destacado del Asistente + Regreso al Bento -->
      <div class="flex items-center gap-2.5 flex-wrap shrink-0">
        <MetricAdvisorChatModal
          :sprint-id="sprintId"
          :sprint-name="sprintName"
          :squad-id="squadId"
          :squad-label="squadLabel"
          :is-web-squad="isWebSquad"
          :has-real-data="hasRealData"
          @load-recipe="handleLoadRecipeFromAdvisor"
        />

        <button
          type="button"
          class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs font-mono font-bold text-slate-200 hover:border-cyan-400/60 hover:text-cyan-300 transition"
          @click="emit('switch-to-bento')"
        >
          <ArrowLeft class="h-3.5 w-3.5" />
          <span>Volver al Panel de Salud (7 KPIs)</span>
        </button>
      </div>
    </div>

    <!-- ================================================================== -->
    <!-- CONSTRUCTOR DINÁMICO POR GRUPOS DE CAMPOS (`groupedFieldsForUi`)   -->
    <!-- ================================================================== -->
    <DynamicCrossMetricBuilder
      ref="crossBuilderRef"
      :sprint-id="sprintId"
      :sprint-name="sprintName"
      :squad-id="squadId"
      :squad-label="squadLabel"
      :is-web-squad="isWebSquad"
      :has-real-data="hasRealData"
      @switch-to-bento="emit('switch-to-bento')"
    />
  </div>
</template>
