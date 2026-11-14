<script setup>
/**
 * ============================================================================
 * Subcomponente Reutilizable: CsvAuditMatrixView.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Renderiza con estética de ALTO CONTRASTE (blanco puro `#FFFFFF`, `text-slate-200`
 *   y acentos vibrantes `#A3E635`, `#22D3EE`, `#FBBF24`, `#FF2E54`) el inventario
 *   completo de estructura y ocupación de un archivo CSV de ClickUp (`ingestionAudit`):
 *     1. Cabecera de Identificación: Tipo de CSV (`TODAS LAS COLUMNAS` vs
 *        `SOLO COLUMNAS VISIBLES`), `X columnas leídas de 42 canónicas`, `X/X filas`
 *        y desglose de Bugs / HUs / Épicas + delta frente a carga previa.
 *     2. Matriz Completa de 15 Campos Clave y Ocupación (`X/Total filas con dato`)
 *        con estados explícitos (`🟢 Con datos`, `🟡 Columna presente pero vacía 0/N`,
 *        `🔴 Columna no incluida en este CSV`) y chips de versiones, plataformas,
 *        desarrolladores únicos y jerarquía.
 *     3. Listado Desplegable de Columnas Detectadas (`detectedHeaders`) vs.
 *        Columnas Canónicas Faltantes (`missingCanonicalHeaders` de las 42 base).
 * ============================================================================
 */

import { ref, computed } from 'vue'
import {
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  Layers,
  Columns3
} from 'lucide-vue-next'
import {
  CSV_EXPORT_MODES,
  COLUMN_AUDIT_STATES,
  INGESTION_HEALTH_STATUS
} from '../../../infrastructure/csv/csvIngestionValidator.js'

const props = defineProps({
  audit: {
    type: Object,
    required: true
  },
  defaultHeadersExpanded: {
    type: Boolean,
    default: false
  },
  defaultAlertsExpanded: {
    type: Boolean,
    default: true
  }
})

const isHeadersExpanded = ref(props.defaultHeadersExpanded)
const isAlertsExpanded = ref(props.defaultAlertsExpanded)
const activeMatrixFilter = ref('ALL')

const isAllColumnsMode = computed(() => {
  return props.audit?.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
})

const canonicalTotal = computed(() => {
  return Number(props.audit?.canonicalTotalCount || 42)
})

const fieldInventory = computed(() => {
  return Array.isArray(props.audit?.fieldInventory) ? props.audit.fieldInventory : []
})

const detectedHeaders = computed(() => {
  return Array.isArray(props.audit?.detectedHeaders) ? props.audit.detectedHeaders : []
})

const missingCanonicalHeaders = computed(() => {
  return Array.isArray(props.audit?.missingCanonicalHeaders)
    ? props.audit.missingCanonicalHeaders
    : []
})

const preIngestionBullets = computed(() => {
  return Array.isArray(props.audit?.preIngestionBullets)
    ? props.audit.preIngestionBullets
    : []
})

const matrixStateCounts = computed(() => {
  let withData = 0
  let empty = 0
  let missing = 0
  for (const item of fieldInventory.value) {
    if (item.state === COLUMN_AUDIT_STATES.WITH_DATA) withData += 1
    else if (item.state === COLUMN_AUDIT_STATES.EMPTY) empty += 1
    else missing += 1
  }
  return {
    total: fieldInventory.value.length,
    withData,
    empty,
    missing
  }
})

const filteredFieldInventory = computed(() => {
  if (activeMatrixFilter.value === 'ALL') return fieldInventory.value
  return fieldInventory.value.filter((item) => item.state === activeMatrixFilter.value)
})

function getCardBorderClass(state) {
  if (state === COLUMN_AUDIT_STATES.WITH_DATA) {
    return 'border-[#A3E635]/35 bg-[#101620] hover:border-[#A3E635]/65'
  }
  if (state === COLUMN_AUDIT_STATES.EMPTY) {
    return 'border-[#FBBF24]/45 bg-[#16140e] hover:border-[#FBBF24]/75'
  }
  return 'border-[#FF2E54]/45 bg-[#181016] hover:border-[#FF2E54]/75'
}

function getStatusBadgeClass(state) {
  if (state === COLUMN_AUDIT_STATES.WITH_DATA) {
    return 'border-[#A3E635]/50 bg-[#A3E635]/15 text-[#A3E635]'
  }
  if (state === COLUMN_AUDIT_STATES.EMPTY) {
    return 'border-[#FBBF24]/55 bg-[#FBBF24]/15 text-[#FBBF24]'
  }
  return 'border-[#FF2E54]/55 bg-[#FF2E54]/15 text-[#FF2E54]'
}

function getProgressBarClass(state) {
  if (state === COLUMN_AUDIT_STATES.WITH_DATA) return 'bg-[#A3E635]'
  if (state === COLUMN_AUDIT_STATES.EMPTY) return 'bg-[#FBBF24]'
  return 'bg-[#FF2E54]'
}

function getChipClass(tone) {
  if (tone === 'lime') {
    return 'border-[#A3E635]/50 bg-[#A3E635]/15 text-[#A3E635]'
  }
  if (tone === 'cyan') {
    return 'border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE]'
  }
  if (tone === 'amber') {
    return 'border-[#FBBF24]/55 bg-[#FBBF24]/15 text-[#FBBF24]'
  }
  if (tone === 'coral') {
    return 'border-[#FF2E54]/55 bg-[#FF2E54]/15 text-[#FF2E54]'
  }
  return 'border-white/25 bg-white/10 text-white'
}
</script>

<template>
  <div class="space-y-4 text-white">
    <!-- ==================================================================== -->
    <!-- 1. CABECERA DE IDENTIFICACIÓN DEL CSV                                -->
    <!-- ==================================================================== -->
    <div class="rounded-2xl border border-white/20 bg-[#0d121c] p-4 space-y-3.5 shadow-xl">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <!-- Formato de Exportación + Conteo de Columnas sobre 42 Canónicas -->
        <div class="flex flex-wrap items-center gap-2.5">
          <span
            class="inline-flex items-center gap-2 rounded-xl border px-3.5 py-1.5 text-xs font-mono font-extrabold uppercase tracking-wider"
            :class="
              isAllColumnsMode
                ? 'border-[#A3E635]/65 bg-[#A3E635]/15 text-[#A3E635] shadow-[0_0_16px_rgba(163,230,53,0.18)]'
                : 'border-[#22D3EE]/65 bg-[#22D3EE]/15 text-[#22D3EE] shadow-[0_0_16px_rgba(34,211,238,0.18)]'
            "
          >
            <FileSpreadsheet class="h-4 w-4 shrink-0" />
            <span>{{ audit.exportType }}</span>
          </span>

          <span class="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.07] px-3 py-1.5 text-xs font-mono font-bold text-white">
            <Columns3 class="h-3.5 w-3.5 text-[#22D3EE] shrink-0" />
            <span>
              <strong class="text-[#22D3EE]">{{ audit.rawColumnCount }}</strong> columnas leídas de
              <strong class="text-white">{{ canonicalTotal }}</strong> canónicas
            </span>
          </span>

          <span
            v-if="typeof audit.canonicalMatchedCount === 'number'"
            class="inline-flex items-center rounded-xl border border-white/15 bg-black/50 px-2.5 py-1.5 text-[11px] font-mono font-semibold text-slate-200"
          >
            {{ audit.canonicalMatchedCount }}/{{ canonicalTotal }} del diccionario cubiertas
          </span>
        </div>

        <!-- Semáforo de Salud -->
        <div class="flex items-center gap-2 shrink-0">
          <span
            class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-mono font-bold"
            :class="
              audit.healthStatus === INGESTION_HEALTH_STATUS.RISK
                ? 'border-[#FF2E54]/65 bg-[#FF2E54]/15 text-[#FF2E54]'
                : audit.healthStatus === INGESTION_HEALTH_STATUS.WARNING
                  ? 'border-[#FBBF24]/65 bg-[#FBBF24]/15 text-[#FBBF24]'
                  : 'border-[#A3E635]/65 bg-[#A3E635]/15 text-[#A3E635]'
            "
          >
            <span class="h-2 w-2 rounded-full bg-current" />
            <span>{{ audit.healthLabel }}</span>
          </span>
        </div>
      </div>

      <!-- Resumen Numérico en 4 Cajas de Alto Contraste -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div class="rounded-xl border border-white/20 bg-[#131926] px-3.5 py-2.5">
          <span class="block text-[10px] font-mono font-bold uppercase tracking-wider text-slate-200">
            Filas Leídas
          </span>
          <strong class="text-base sm:text-lg font-mono font-extrabold text-white">
            {{ audit.validRowCount }}/{{ audit.rawRowCount }}
          </strong>
        </div>

        <div class="rounded-xl border border-[#FF2E54]/45 bg-[#FF2E54]/10 px-3.5 py-2.5">
          <span class="block text-[10px] font-mono font-bold uppercase tracking-wider text-white">
            Bugs Detectados
          </span>
          <strong class="text-base sm:text-lg font-mono font-extrabold text-[#FF2E54]">
            {{ audit.breakdown?.bugsCount ?? 0 }}
          </strong>
        </div>

        <div class="rounded-xl border border-[#22D3EE]/45 bg-[#22D3EE]/10 px-3.5 py-2.5">
          <span class="block text-[10px] font-mono font-bold uppercase tracking-wider text-white">
            HUs / Tareas
          </span>
          <strong class="text-base sm:text-lg font-mono font-extrabold text-[#22D3EE]">
            {{ audit.breakdown?.husAndTasksCount ?? 0 }}
          </strong>
        </div>

        <div class="rounded-xl border border-[#A3E635]/45 bg-[#A3E635]/10 px-3.5 py-2.5">
          <span class="block text-[10px] font-mono font-bold uppercase tracking-wider text-white">
            Épicas / Hitos
          </span>
          <strong class="text-base sm:text-lg font-mono font-extrabold text-[#A3E635]">
            {{ audit.breakdown?.epicsCount ?? 0 }}
          </strong>
        </div>
      </div>

      <!-- Comparativa frente a carga previa si el Sprint ya existía -->
      <div
        v-if="audit.previousComparison?.hasPrevious"
        class="rounded-xl border border-[#22D3EE]/50 bg-[#22D3EE]/10 px-3.5 py-2.5 text-xs font-mono font-bold text-white flex flex-wrap items-center justify-between gap-2"
      >
        <span>{{ audit.previousComparison.summaryText }}</span>
        <span
          v-if="audit.previousComparison.regressionAlerts?.length > 0"
          class="rounded-lg border border-[#FF2E54]/60 bg-[#FF2E54]/20 px-2.5 py-0.5 text-[11px] text-[#FF2E54]"
        >
          {{ audit.previousComparison.regressionAlerts.length }} alerta(s) de regresión
        </span>
      </div>

      <!-- Alertas Concisas de Proyección de KPIs -->
      <div
        v-if="preIngestionBullets.length > 0"
        class="rounded-xl border border-[#FBBF24]/40 bg-[#17140c] overflow-hidden"
      >
        <button
          type="button"
          class="w-full cursor-pointer flex items-center justify-between gap-2 px-3.5 py-2 text-left hover:bg-white/[0.04] transition"
          @click="isAlertsExpanded = !isAlertsExpanded"
        >
          <span class="flex items-center gap-2 text-xs font-mono font-bold text-[#FBBF24]">
            <AlertTriangle class="h-3.5 w-3.5 shrink-0" />
            <span>Impacto en Proyección de KPIs ({{ preIngestionBullets.length }})</span>
          </span>
          <ChevronDown
            class="h-4 w-4 text-white transition-transform duration-200"
            :class="{ 'rotate-180': isAlertsExpanded }"
          />
        </button>
        <ul
          v-show="isAlertsExpanded"
          class="border-t border-white/10 px-3.5 py-2.5 space-y-1.5 text-xs leading-relaxed"
        >
          <li
            v-for="(bullet, bIdx) in preIngestionBullets"
            :key="bIdx"
            class="flex items-start gap-2"
            :class="bullet.startsWith('⚠️') ? 'text-[#FF2E54] font-bold' : 'text-slate-200'"
          >
            <span class="mt-0.5 shrink-0 font-bold text-[#FBBF24]">•</span>
            <span>{{ bullet }}</span>
          </li>
        </ul>
      </div>
      <div
        v-else
        class="rounded-xl border border-[#A3E635]/45 bg-[#A3E635]/10 px-3.5 py-2.5 text-xs font-semibold text-[#A3E635] flex items-center gap-2"
      >
        <CheckCircle2 class="h-4 w-4 shrink-0 text-[#A3E635]" />
        <span>Todas las columnas clave contienen datos completos para proyectar los KPIs sin advertencias.</span>
      </div>
    </div>

    <!-- ==================================================================== -->
    <!-- 2. MATRIZ COMPLETA DE CAMPOS CLAVE Y OCUPACIÓN (X/Total con dato)    -->
    <!-- ==================================================================== -->
    <div class="space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Layers class="h-4 w-4 text-[#22D3EE] shrink-0" />
          <h4 class="text-xs sm:text-sm font-mono font-extrabold uppercase tracking-wider text-white">
            Matriz de Campos Clave y Ocupación ({{ fieldInventory.length }} campos)
          </h4>
        </div>

        <!-- Filtros rápidos por estado de campo -->
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            class="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold transition"
            :class="
              activeMatrixFilter === 'ALL'
                ? 'border-[#22D3EE] bg-[#22D3EE]/20 text-white'
                : 'border-white/20 bg-[#101520] text-slate-200 hover:border-white/40 hover:text-white'
            "
            @click="activeMatrixFilter = 'ALL'"
          >
            Todos ({{ matrixStateCounts.total }})
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold transition"
            :class="
              activeMatrixFilter === COLUMN_AUDIT_STATES.WITH_DATA
                ? 'border-[#A3E635] bg-[#A3E635]/20 text-[#A3E635]'
                : 'border-white/20 bg-[#101520] text-slate-200 hover:border-[#A3E635]/50 hover:text-white'
            "
            @click="activeMatrixFilter = COLUMN_AUDIT_STATES.WITH_DATA"
          >
            🟢 Con datos ({{ matrixStateCounts.withData }})
          </button>
          <button
            v-if="matrixStateCounts.empty > 0"
            type="button"
            class="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold transition"
            :class="
              activeMatrixFilter === COLUMN_AUDIT_STATES.EMPTY
                ? 'border-[#FBBF24] bg-[#FBBF24]/20 text-[#FBBF24]'
                : 'border-white/20 bg-[#101520] text-slate-200 hover:border-[#FBBF24]/50 hover:text-white'
            "
            @click="activeMatrixFilter = COLUMN_AUDIT_STATES.EMPTY"
          >
            🟡 Vacías ({{ matrixStateCounts.empty }})
          </button>
          <button
            v-if="matrixStateCounts.missing > 0"
            type="button"
            class="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold transition"
            :class="
              activeMatrixFilter === COLUMN_AUDIT_STATES.MISSING
                ? 'border-[#FF2E54] bg-[#FF2E54]/20 text-[#FF2E54]'
                : 'border-white/20 bg-[#101520] text-slate-200 hover:border-[#FF2E54]/50 hover:text-white'
            "
            @click="activeMatrixFilter = COLUMN_AUDIT_STATES.MISSING"
          >
            🔴 No incluidas ({{ matrixStateCounts.missing }})
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
        <div
          v-for="field in filteredFieldInventory"
          :key="field.key"
          class="rounded-xl border p-3 flex flex-col justify-between gap-2 transition-colors"
          :class="getCardBorderClass(field.state)"
        >
          <div class="space-y-2">
            <!-- Nombre del campo + Ocupación X/Total -->
            <div class="flex items-start justify-between gap-2">
              <strong class="text-xs sm:text-sm font-mono font-extrabold text-white leading-tight">
                {{ field.label }}
              </strong>
              <span class="shrink-0 rounded-md border border-white/25 bg-black/60 px-2 py-0.5 text-[11px] font-mono font-bold text-white">
                {{ field.occupancyLabel }}
              </span>
            </div>

            <!-- Estado explícito 🟢 / 🟡 / 🔴 -->
            <div>
              <span
                class="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-mono font-bold"
                :class="getStatusBadgeClass(field.state)"
              >
                {{ field.statusBadge }}
              </span>
            </div>

            <!-- Barra visual de ocupación -->
            <div class="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                class="h-full rounded-full transition-all duration-300"
                :class="getProgressBarClass(field.state)"
                :style="{ width: `${field.state === COLUMN_AUDIT_STATES.MISSING ? 0 : Math.max(field.occupancyPct, field.state === COLUMN_AUDIT_STATES.WITH_DATA ? 6 : 0)}%` }"
              />
            </div>

            <!-- Chips de detalle (Versiones, Plataformas, Devs, Jerarquía, Heurística) -->
            <div
              v-if="Array.isArray(field.chips) && field.chips.length > 0"
              class="flex flex-wrap gap-1.5 pt-0.5"
            >
              <span
                v-for="(chip, cIdx) in field.chips"
                :key="`${field.key}-chip-${cIdx}`"
                class="inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-mono font-bold leading-tight"
                :class="getChipClass(chip.tone)"
              >
                {{ chip.label }}
              </span>
            </div>
          </div>

          <!-- Nota descriptiva legible en gris claro brillante -->
          <p v-if="field.metaNote" class="text-[11px] text-slate-200 leading-snug pt-0.5 border-t border-white/10">
            {{ field.metaNote }}
          </p>
        </div>
      </div>
    </div>

    <!-- ==================================================================== -->
    <!-- 3. LISTADO DESPLEGABLE: DETECTADAS VS. FALTANTES DEL DICCIONARIO     -->
    <!-- ==================================================================== -->
    <div class="rounded-2xl border border-white/20 bg-[#0d121c] overflow-hidden">
      <button
        type="button"
        class="w-full cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 hover:bg-white/[0.04] transition text-left select-none"
        @click="isHeadersExpanded = !isHeadersExpanded"
      >
        <div class="flex items-center gap-2 flex-wrap">
          <Columns3 class="h-4 w-4 text-[#22D3EE] shrink-0" />
          <span class="text-xs sm:text-sm font-mono font-extrabold text-white">
            Inventario Completo de Encabezados (Comparativa A/B)
          </span>
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          <span class="rounded-full border border-[#A3E635]/50 bg-[#A3E635]/15 px-2.5 py-0.5 text-[11px] font-mono font-bold text-[#A3E635]">
            {{ detectedHeaders.length }} detectadas
          </span>
          <span
            class="rounded-full border px-2.5 py-0.5 text-[11px] font-mono font-bold"
            :class="
              missingCanonicalHeaders.length > 0
                ? 'border-[#FF2E54]/55 bg-[#FF2E54]/15 text-[#FF2E54]'
                : 'border-[#A3E635]/50 bg-[#A3E635]/15 text-[#A3E635]'
            "
          >
            {{ missingCanonicalHeaders.length }} faltantes de {{ canonicalTotal }}
          </span>
          <ChevronDown
            class="h-4 w-4 text-white transition-transform duration-200"
            :class="{ 'rotate-180': isHeadersExpanded }"
          />
        </div>
      </button>

      <div
        v-show="isHeadersExpanded"
        class="border-t border-white/15 p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 bg-[#090d15]"
      >
        <!-- Columnas Detectadas en este CSV -->
        <div class="rounded-xl border border-[#A3E635]/35 bg-[#0f1714] p-3.5 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <h5 class="text-xs font-mono font-extrabold uppercase tracking-wider text-[#A3E635]">
              🟢 Encabezados Detectados en este CSV ({{ detectedHeaders.length }})
            </h5>
          </div>
          <div class="flex flex-wrap gap-1.5 max-h-52 overflow-y-auto pr-1">
            <span
              v-for="(hdr, hIdx) in detectedHeaders"
              :key="`det-${hIdx}-${hdr}`"
              class="inline-flex items-center rounded-md border border-[#A3E635]/40 bg-black/55 px-2.5 py-1 text-[11px] font-mono font-semibold text-white"
            >
              {{ hdr }}
            </span>
          </div>
        </div>

        <!-- Columnas Canónicas Faltantes del Diccionario -->
        <div class="rounded-xl border border-[#FF2E54]/35 bg-[#191015] p-3.5 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <h5 class="text-xs font-mono font-extrabold uppercase tracking-wider text-[#FF2E54]">
              🔴 Columnas Canónicas No Incluidas ({{ missingCanonicalHeaders.length }} de {{ canonicalTotal }})
            </h5>
          </div>
          <div
            v-if="missingCanonicalHeaders.length === 0"
            class="rounded-lg border border-[#A3E635]/40 bg-[#A3E635]/10 px-3 py-2.5 text-xs font-semibold text-[#A3E635] flex items-center gap-2"
          >
            <CheckCircle2 class="h-4 w-4 shrink-0" />
            <span>Este CSV incluye las {{ canonicalTotal }} columnas canónicas oficiales del diccionario ClickUp.</span>
          </div>
          <div v-else class="flex flex-wrap gap-1.5 max-h-52 overflow-y-auto pr-1">
            <span
              v-for="(missingHdr, mIdx) in missingCanonicalHeaders"
              :key="`miss-${mIdx}-${missingHdr}`"
              class="inline-flex items-center rounded-md border border-[#FF2E54]/45 bg-black/55 px-2.5 py-1 text-[11px] font-mono font-semibold text-slate-200"
            >
              {{ missingHdr }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
