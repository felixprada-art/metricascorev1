<script setup>
/**
 * ============================================================================
 * Componente: SprintParityVerdictModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Modal ejecutivo ligero y centrado de notificación automática de paridad A/B
 *   entre Sprints gemelos recién cargados con CSV (`PARIDAD VERIFICADA` vs
 *   `SIN PARIDAD DETECTADA`).
 * ============================================================================
 */

import { computed, ref, onMounted, onUnmounted } from 'vue'
import {
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  X,
  ArrowRight,
  FileSpreadsheet
} from 'lucide-vue-next'

const props = defineProps({
  open: {
    type: Boolean,
    default: false
  },
  verdictSummary: {
    type: Object,
    default: null
  },
  portfolioName: {
    type: String,
    default: ''
  }
})

const emit = defineEmits(['close', 'open-full-comparison'])

const isParityOk = computed(() => Boolean(props.verdictSummary?.isParityOk))

const meta = computed(() => props.verdictSummary?.meta || {})

const isQualityRecommendationOpen = ref(true)

const qualityKpiFieldsAudit = computed(
  () => props.verdictSummary?.qualityKpiFieldsAudit || null
)

const recommendedQualityFields = computed(() =>
  Array.isArray(qualityKpiFieldsAudit.value?.recommendedClickUpFields)
    ? qualityKpiFieldsAudit.value.recommendedClickUpFields
    : []
)

const pairComparisonLabel = computed(() => {
  if (meta.value.isFormatPair) {
    return 'Solo Columnas Visibles vs Todas las Columnas'
  }
  return 'cortes gemelos del Sprint'
})

const omittedColumnsText = computed(() => {
  const rawCols = Array.isArray(props.verdictSummary?.omittedColumns)
    ? props.verdictSummary.omittedColumns.filter(Boolean)
    : []
  if (rawCols.length === 0) return ''

  // Normalizar y deduplicar columnas (ej. 'Tags' y 'Tags / Etiquetas' -> 'Tags / Etiquetas')
  const seenCanonical = new Set()
  const normalizedCols = []

  for (const rawCol of rawCols) {
    const trimmed = String(rawCol).trim()
    const lower = trimmed.toLowerCase()

    let canonical = trimmed
    let key = lower

    if (
      lower === 'tags' ||
      lower === 'etiquetas' ||
      (lower.includes('tags') && lower.includes('etiquetas'))
    ) {
      canonical = 'Tags / Etiquetas'
      key = 'tags-etiquetas'
    }

    if (!seenCanonical.has(key)) {
      seenCanonical.add(key)
      normalizedCols.push(canonical)
    }
  }

  if (normalizedCols.length === 0) return ''
  if (normalizedCols.length <= 4) return normalizedCols.join(', ')
  return `${normalizedCols.slice(0, 4).join(', ')} +${normalizedCols.length - 4} más`
})

const visibleReasons = computed(() => {
  const list = Array.isArray(props.verdictSummary?.reasons)
    ? props.verdictSummary.reasons.filter(Boolean)
    : []
  if (list.length > 0) return list.slice(0, 5)
  return ['Se detectaron diferencias operativas entre ambos cortes CSV del Sprint.']
})

const hiddenReasonsCount = computed(() => {
  const total = Array.isArray(props.verdictSummary?.reasons)
    ? props.verdictSummary.reasons.filter(Boolean).length
    : 0
  return Math.max(0, total - 5)
})

function handleKeydown(event) {
  if (event.key === 'Escape' && props.open) {
    emit('close')
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && verdictSummary"
      class="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      @click.self="emit('close')"
    >
      <div
        class="relative w-full max-w-lg rounded-2xl bg-[#0B0F17] p-5 sm:p-6 transition-all"
        :class="
          isParityOk
            ? 'border-2 border-emerald-500/75 shadow-[0_0_42px_rgba(16,185,129,0.22)]'
            : 'border-2 border-rose-500/85 shadow-[0_0_42px_rgba(244,63,94,0.26)]'
        "
      >
        <!-- Botón superior derecho de cierre -->
        <button
          type="button"
          class="absolute top-4 right-4 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-[#070A0F] text-slate-400 transition hover:border-white/25 hover:text-white"
          aria-label="Cerrar veredicto de paridad"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>

        <!-- ================================================================
             VARIANTE VERDE: PARIDAD VERIFICADA
             ================================================================ -->
        <div v-if="isParityOk" class="space-y-4">
          <div class="flex items-start gap-3.5 pr-8">
            <div
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-400/40 bg-emerald-500/15 text-emerald-400 shadow-[0_0_18px_rgba(16,185,129,0.25)]"
            >
              <CheckCircle2 class="h-6 w-6 stroke-[2.2]" />
            </div>

            <div class="space-y-1.5 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h2 class="text-base sm:text-lg font-extrabold tracking-tight text-emerald-400">
                  PARIDAD VERIFICADA
                </h2>
                <span
                  class="inline-flex items-center rounded-full border border-emerald-400/45 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-emerald-300 uppercase"
                >
                  100% PARIDAD EN INDICADORES CLAVE
                </span>
              </div>

              <p v-if="portfolioName" class="text-[11px] font-mono text-slate-400 truncate">
                Portafolio: {{ portfolioName }}
              </p>
            </div>
          </div>

          <!-- Cinta compacta de cortes comparados -->
          <div
            class="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-xl border border-white/[0.07] bg-[#070A0F] px-3.5 py-2.5 text-[11px]"
          >
            <div class="min-w-0">
              <span class="block font-mono text-[10px] text-slate-400 uppercase">
                {{ meta.leftFormat || 'CORTE 1' }}
              </span>
              <span class="block break-words leading-snug font-semibold text-white" :title="meta.leftName">
                {{ meta.leftName }}
              </span>
            </div>
            <div class="min-w-0 sm:border-l sm:border-white/[0.07] sm:pl-3">
              <span class="block font-mono text-[10px] text-slate-400 uppercase">
                {{ meta.rightFormat || 'CORTE 2' }}
              </span>
              <span class="block break-words leading-snug font-semibold text-white" :title="meta.rightName">
                {{ meta.rightName }}
              </span>
            </div>
          </div>

          <!-- Confirmación ejecutiva directa -->
          <p class="text-xs sm:text-sm leading-relaxed text-slate-200">
            Ambos cortes (<span class="font-semibold text-emerald-300">{{ pairComparisonLabel }}</span>)
            arrojan exactamente los mismos conteos
            (<strong class="font-semibold text-white">{{ meta.rowCount }} tareas</strong>),
            <strong class="font-semibold text-emerald-400">{{ meta.progressDisplay }} de Avance Oficial</strong>
            y cargas por desarrollador sin desviaciones.
          </p>

          <!-- Nota secundaria discreta cuando hubo columnas omitidas por formato corto -->
          <p
            v-if="omittedColumnsText"
            class="border-t border-white/[0.06] pt-2.5 text-[11px] leading-snug text-slate-400"
          >
            Nota: Columnas no incluidas en vista corta ({{ omittedColumnsText }}) sin impacto en métricas de avance.
          </p>

          <!-- Alerta Ejecutiva Ámbar (no bloqueante) de Higiene de Origen para Métricas Calidad/QA -->
          <div
            v-if="recommendedQualityFields.length > 0"
            class="rounded-xl border border-amber-400/35 bg-amber-500/[0.08] px-3.5 py-2.5 text-left"
          >
            <button
              type="button"
              class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
              @click="isQualityRecommendationOpen = !isQualityRecommendationOpen"
            >
              <span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-300 leading-snug">
                <AlertTriangle class="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{{ qualityKpiFieldsAudit?.alertTitle }}</span>
              </span>
              <ChevronDown
                class="h-3.5 w-3.5 shrink-0 text-amber-300 transition-transform duration-200"
                :class="isQualityRecommendationOpen ? 'rotate-180' : ''"
              />
            </button>

            <div v-if="isQualityRecommendationOpen" class="mt-2 space-y-2 border-t border-amber-400/20 pt-2">
              <p class="text-[11px] leading-relaxed text-amber-100/90">
                {{ qualityKpiFieldsAudit?.recommendationLead }}
              </p>
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="field in recommendedQualityFields"
                  :key="field.fieldKey"
                  class="inline-flex items-center gap-1 rounded-md border border-amber-400/35 bg-[#0B0F17]/85 px-2 py-0.5 text-[10.5px] font-medium text-amber-200"
                >
                  <strong class="font-semibold text-amber-300">{{ field.recommendedClickUpName }}</strong>
                  <span class="text-amber-200/75">({{ field.statusReasonLabel }})</span>
                </span>
              </div>
            </div>
          </div>

          <!-- Botonera Verde -->
          <div class="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#070A0F] px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:border-emerald-400/60 hover:text-white active:scale-95"
              @click="emit('open-full-comparison')"
            >
              <FileSpreadsheet class="h-3.5 w-3.5 text-emerald-400" />
              <span>Ver Comparativa Completa</span>
            </button>

            <button
              type="button"
              class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-extrabold text-[#070A0F] shadow-[0_0_20px_rgba(16,185,129,0.35)] transition hover:bg-emerald-400 active:scale-95"
              @click="emit('close')"
            >
              <span>Continuar</span>
              <ArrowRight class="h-3.5 w-3.5 stroke-[2.5]" />
            </button>
          </div>
        </div>

        <!-- ================================================================
             VARIANTE ROJA: SIN PARIDAD DETECTADA
             ================================================================ -->
        <div v-else class="space-y-4">
          <div class="flex items-start gap-3.5 pr-8">
            <div
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-500/45 bg-rose-500/15 text-rose-400 shadow-[0_0_18px_rgba(244,63,94,0.28)]"
            >
              <AlertTriangle class="h-6 w-6 stroke-[2.2]" />
            </div>

            <div class="space-y-1 min-w-0">
              <h2 class="text-base sm:text-lg font-extrabold tracking-tight text-rose-400">
                SIN PARIDAD DETECTADA
              </h2>
              <p class="text-[11px] font-mono text-slate-400 truncate">
                {{ meta.leftFormat || 'CORTE 1' }} vs {{ meta.rightFormat || 'CORTE 2' }}
                <span v-if="portfolioName">· {{ portfolioName }}</span>
              </p>
            </div>
          </div>

          <!-- 2 Contadores Destacados -->
          <div class="grid grid-cols-2 gap-3">
            <div
              class="rounded-xl border border-rose-500/35 bg-[#070A0F] px-3.5 py-2.5 text-center"
            >
              <p class="font-mono text-xl sm:text-2xl font-extrabold text-rose-400">
                {{ verdictSummary.failedKpisCount }}
              </p>
              <p class="mt-0.5 text-[11px] font-semibold text-slate-300">
                KPI(s) con variación
              </p>
            </div>

            <div
              class="rounded-xl border border-rose-500/35 bg-[#070A0F] px-3.5 py-2.5 text-center"
            >
              <p class="font-mono text-xl sm:text-2xl font-extrabold text-rose-400">
                {{ verdictSummary.inconsistentFieldsCount }}
              </p>
              <p class="mt-0.5 text-[11px] font-semibold text-slate-300">
                campo(s) inconsistentes
              </p>
            </div>
          </div>

          <!-- Bloque "¿Por qué no hay paridad?" (máx. 5 causas visibles directas) -->
          <div class="rounded-xl border border-white/[0.08] bg-[#070A0F] p-3.5 space-y-2">
            <h3 class="text-xs font-extrabold uppercase tracking-wider text-rose-300">
              ¿Por qué no hay paridad?
            </h3>

            <ul class="space-y-1.5 text-xs text-slate-200">
              <li
                v-for="(reason, idx) in visibleReasons"
                :key="idx"
                class="flex items-start gap-2 leading-snug"
              >
                <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-400" />
                <span>{{ reason }}</span>
              </li>
            </ul>

            <p
              v-if="hiddenReasonsCount > 0"
              class="pt-1 text-[11px] font-mono text-slate-400"
            >
              +{{ hiddenReasonsCount }} causa(s) adicional(es) disponible(s) en la auditoría completa.
            </p>
          </div>

          <!-- Botonera Roja -->
          <div class="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              class="inline-flex cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-[#070A0F] px-4 py-2.5 text-xs font-semibold text-slate-300 transition hover:border-white/30 hover:text-white active:scale-95"
              @click="emit('close')"
            >
              Cerrar
            </button>

            <button
              type="button"
              class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-rose-500 px-5 py-2.5 text-xs font-extrabold text-white shadow-[0_0_22px_rgba(244,63,94,0.38)] transition hover:bg-rose-400 active:scale-95"
              @click="emit('open-full-comparison')"
            >
              <span>Auditar Diferencias</span>
              <ArrowRight class="h-3.5 w-3.5 stroke-[2.5]" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
