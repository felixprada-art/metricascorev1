<script setup>
/**
 * ============================================================================
 * Subcomponente Visual: SprintQaInteractiveCard.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Visualizaciones interactivas estilo KPI para las 3 tarjetas de Calidad/QA
 *   en la Sección 2 de `SprintBentoKpiDashboard.vue` (Hito #26.9-D):
 *     1. `bug_kpi_1` — `Bugs Resueltos` (Dona interactiva `%` | `Cant.`)
 *     2. `bug_kpi_2` — `Tiempo de Resolución y Complejidad` (`Días` | `%` | `Cant.`)
 *     3. `bug_kpi_3` — `Reincidencia e Impacto QA` (Dona interactiva `%` | `Cant.`)
 *   Conserva intactos Drag & Drop, tooltips fijables `(i)` y `Auditar ↗`.
 * ============================================================================
 */
import { computed, ref } from 'vue'
import { AlertOctagon, Bug, Clock, Info } from 'lucide-vue-next'

const props = defineProps({
  cardId: {
    type: String,
    required: true,
  },
  indicator: {
    type: Object,
    required: true,
  },
  auditRows: {
    type: Array,
    default: () => [],
  },
  tipOpen: {
    type: Boolean,
    default: false,
  },
  tipPinned: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits([
  'audit',
  'tip-enter',
  'tip-leave',
  'tip-toggle',
  'arm-drag',
  'disarm-drag',
])

const mode = ref(props.cardId === 'bug_kpi_2' ? 'days' : 'pct')
const selectedSliceKey = ref(null)

const CARD_META = Object.freeze({
  bug_kpi_1: {
    title: 'Bugs Resueltos',
    tipHeader: 'Calidad QA · Bugs Resueltos',
    tooltipLead:
      'Mide cuántos bugs reportados han sido resueltos y aprobados en primera intervención frente a los que requirieron retrabajo.',
    fieldsHint:
      '«Reincidencia Bug QA» (vacío = 0, ≤ 1 limpio, ≥ 2 retrabajo), «Version» y «Status».',
    accentIconClass: 'border-cyan-400/35 bg-cyan-500/12 text-cyan-300',
    hoverTitleClass: 'group-hover/bqcard:text-cyan-300',
    okFooter: '✔ Campos homologados activos en ClickUp',
    modes: [
      { key: 'pct', label: '%' },
      { key: 'count', label: 'Cant.' },
    ],
  },
  bug_kpi_2: {
    title: 'Tiempo de Resolución y Complejidad',
    tipHeader: 'Calidad QA · Tiempo y Complejidad',
    tooltipLead:
      'Mide el tiempo promedio de resolución del desarrollador (Inicio a Fin Desarrollo en el bug) junto con la validación QA, desglosado por complejidad Alta, Media y Baja.',
    fieldsHint:
      '«Complejidad» (Alta, Media, Baja), fechas Dev + «Fecha Inicio QA» y «Fecha Fin QA».',
    accentIconClass: 'border-lime-400/35 bg-lime-500/12 text-lime-300',
    hoverTitleClass: 'group-hover/bqcard:text-lime-300',
    okFooter: '✔ Fechas integrales QA y Complejidad activas',
    modes: [
      { key: 'days', label: 'Días' },
      { key: 'pct', label: '%' },
      { key: 'count', label: 'Cant.' },
    ],
  },
  bug_kpi_3: {
    title: 'Reincidencia e Impacto QA',
    tipHeader: 'Calidad QA · Reincidencia e Impacto',
    tooltipLead:
      'Identifica los bugs reportados reiterativamente y clasifica si comprometen una Funcionalidad, un Flujo o una Regla de Negocio bloqueante para la operación y aprobación de salida del producto.',
    fieldsHint:
      '«Reincidencia Bug QA» (≥ 2 reabierto), «Impacto QA» (Funcionalidad, Flujo, Regla de Negocio) y «Plataforma».',
    accentIconClass: 'border-amber-400/35 bg-amber-500/12 text-amber-300',
    hoverTitleClass: 'group-hover/bqcard:text-amber-300',
    okFooter: '✔ Control de reincidencia e impacto QA activo',
    modes: [
      { key: 'pct', label: '%' },
      { key: 'count', label: 'Cant.' },
    ],
  },
})

const meta = computed(() => CARD_META[props.cardId] || CARD_META.bug_kpi_1)

function fmtDec(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '0'
  const rounded = Math.round(Number(val) * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',')
}

function toggleSlice(key) {
  selectedSliceKey.value = selectedSliceKey.value === key ? null : key
}

function buildDonutArcs(segments) {
  let offset = 25
  return segments
    .filter((s) => s.count > 0)
    .map((s) => {
      const length = Math.max(0, Math.min(100, s.arcPct))
      const arc = {
        key: s.key,
        color: s.color,
        dashArray: `${length} ${Math.max(0, 100 - length)}`,
        dashOffset: offset,
      }
      offset -= length
      return arc
    })
}

function countApprovedByRework(rows, indicator) {
  const safeRows = Array.isArray(rows) ? rows : []
  if (safeRows.length === 0) {
    return { cleanApproved: Number(indicator.bugsApprovedCount || 0), reworkApproved: 0 }
  }
  let cleanApproved = 0
  let reworkApproved = 0
  for (const row of safeRows) {
    if (!row?.isStrictlyApproved) continue
    if (row.isReopened) reworkApproved += 1
    else cleanApproved += 1
  }
  return { cleanApproved, reworkApproved }
}

function countRejectedBugs(rows) {
  const safeRows = Array.isArray(rows) ? rows : []
  let rejected = 0
  for (const row of safeRows) {
    const key = String(row?.statusKey || '').toLowerCase()
    const lbl = String(row?.statusLabel || '').toLowerCase()
    if (key.includes('reject') || lbl.includes('rechazad') || lbl.includes('devuelt')) {
      rejected += 1
    }
  }
  return rejected
}

const card1Segments = computed(() => {
  if (props.cardId !== 'bug_kpi_1') return []
  const ind = props.indicator
  const total = Math.max(0, Number(ind.totalBugs || 0))
  const { cleanApproved, reworkApproved } = countApprovedByRework(props.auditRows, ind)
  const inQa = Math.max(0, Number(ind.bugsInQaCount || 0))
  const pendingOrRejected = Math.max(0, total - cleanApproved - reworkApproved - inQa)

  const items = [
    { key: 'clean', label: 'Aprobados 1ª vez (limpios)', count: cleanApproved, color: '#34d399' },
    { key: 'rework', label: 'Aprobados con retrabajo', count: reworkApproved, color: '#fbbf24' },
    { key: 'qa', label: 'En QA', count: inQa, color: '#22d3ee' },
    { key: 'open', label: 'Pendientes / Rechazados', count: pendingOrRejected, color: '#fb7185' },
  ]
  return items.map((item) => {
    const pct = total > 0 ? Math.round((item.count / total) * 1000) / 10 : 0
    return { ...item, pct, arcPct: pct }
  })
})

const card1Arcs = computed(() => buildDonutArcs(card1Segments.value))

const card1CenterDisplay = computed(() => {
  const ind = props.indicator
  const activeSlice = card1Segments.value.find((s) => s.key === selectedSliceKey.value)
  if (activeSlice) {
    return {
      main: mode.value === 'pct' ? `${fmtDec(activeSlice.pct)}%` : String(activeSlice.count),
      sub: activeSlice.label.split(' ')[0],
    }
  }
  if (mode.value === 'pct') {
    return {
      main: `${fmtDec(ind.effectivenessPercent || 0)}%`,
      sub: `${ind.bugsApprovedCount || 0}/${ind.totalBugs || 0} aprob.`,
    }
  }
  return {
    main: `${ind.bugsApprovedCount || 0} / ${ind.totalBugs || 0}`,
    sub: ind.bugsInQaCount > 0 ? `+${ind.bugsInQaCount} en QA` : 'Aprobados',
  }
})

const card2Tiers = computed(() => {
  if (props.cardId !== 'bug_kpi_2') return []
  const list = (props.indicator.complexityBreakdown || []).filter(
    (item) => item.level !== 'Sin estimar'
  )
  const maxDays = Math.max(
    0.5,
    ...list.map((t) => Number(t.devAvgDays ?? t.qaEndToEndAvgDays ?? 0))
  )
  const palette = {
    Alta: { bar: '#fb7185', badge: 'text-rose-300 border-rose-400/35 bg-rose-500/12' },
    Media: { bar: '#fbbf24', badge: 'text-amber-300 border-amber-400/35 bg-amber-500/12' },
    Baja: { bar: '#34d399', badge: 'text-emerald-300 border-emerald-400/35 bg-emerald-500/12' },
  }
  return list.map((tier) => {
    const primaryDays = tier.devAvgDays !== null ? tier.devAvgDays : tier.qaEndToEndAvgDays
    const widthPct =
      mode.value === 'days'
        ? primaryDays !== null
          ? Math.max(8, Math.min(100, Math.round((primaryDays / maxDays) * 100)))
          : 0
        : Math.max(tier.count > 0 ? 8 : 0, Math.min(100, Math.round(tier.percent || 0)))
    const styleCfg = palette[tier.level] || palette.Baja
    return {
      ...tier,
      primaryDays,
      widthPct,
      barColor: styleCfg.bar,
      badgeClass: styleCfg.badge,
    }
  })
})

const card2UnestimatedCount = computed(() => {
  const found = (props.indicator.complexityBreakdown || []).find(
    (item) => item.level === 'Sin estimar'
  )
  return Number(found?.count || 0)
})

const card2QaBadgeLabel = computed(() => {
  const ind = props.indicator
  if (ind.avgQaCycleDays !== null && ind.avgQaCycleDays !== undefined) {
    return `QA: ${fmtDec(ind.avgQaCycleDays)}d`
  }
  if (ind.hasQaResolutionDates && ind.avgEndToEndDays !== null) {
    return `QA: ${fmtDec(ind.avgEndToEndDays)}d`
  }
  return `QA: ${ind.primaryTimeDisplay || 'Sin cierre QA'}`
})

const card3RejectedCount = computed(() => countRejectedBugs(props.auditRows))

const card3Segments = computed(() => {
  if (props.cardId !== 'bug_kpi_3') return []
  const bd = props.indicator.blockerBreakdown || {}
  const hasData = Boolean(props.indicator.hasBlockerData)
  const items = [
    { key: 'func', label: 'Funcionalidad', count: hasData ? Number(bd.funcionalidad || 0) : 0, color: '#fb7185' },
    { key: 'flujo', label: 'Flujo', count: hasData ? Number(bd.flujo || 0) : 0, color: '#fbbf24' },
    { key: 'regla', label: 'Regla de Negocio', count: hasData ? Number(bd.reglaNegocio || 0) : 0, color: '#22d3ee' },
  ]
  const sumImpacts = items.reduce((acc, it) => acc + it.count, 0)
  const totalAudited = Math.max(sumImpacts, Number(props.indicator.totalAuditedBugs || 0))
  return items.map((item) => ({
    ...item,
    pct: totalAudited > 0 ? Math.round((item.count / totalAudited) * 1000) / 10 : 0,
    arcPct: sumImpacts > 0 ? Math.round((item.count / sumImpacts) * 1000) / 10 : 0,
  }))
})

const card3Arcs = computed(() => buildDonutArcs(card3Segments.value))

const card3CenterDisplay = computed(() => {
  const ind = props.indicator
  if (!ind.hasBlockerData) {
    return { main: '—', sub: 'Sin Impacto QA' }
  }
  const activeSlice = card3Segments.value.find((s) => s.key === selectedSliceKey.value)
  if (activeSlice) {
    return {
      main: mode.value === 'pct' ? `${fmtDec(activeSlice.pct)}%` : String(activeSlice.count),
      sub: activeSlice.label.split(' ')[0],
    }
  }
  if (mode.value === 'pct') {
    return {
      main: `${fmtDec(ind.blockersPercent || 0)}%`,
      sub: `${ind.totalBlockersCount || 0} impactos`,
    }
  }
  return {
    main: String(ind.totalBlockersCount || 0),
    sub: 'Impacto salida',
  }
})
</script>

<template>
  <div class="flex flex-col justify-between gap-2.5 h-full">
    <div class="space-y-2.5">
      <!-- Cabecera: Grip Drag & Drop + Título homologado + Tooltip (i) fijable + Controles %|Cant. + Auditar -->
      <div
        data-exec-tip-container
        class="relative flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.07]"
        @mouseleave="emit('tip-leave')"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span
            class="inline-flex items-center justify-center w-5 h-5 rounded border border-white/[0.08] bg-[#162137] text-xs leading-none select-none cursor-grab active:cursor-grabbing text-slate-400 hover:text-sky-300 transition-colors shrink-0"
            aria-hidden="true"
            title="Arrastra desde aquí para reordenar"
            @mouseenter="emit('arm-drag')"
            @mouseleave="emit('disarm-drag')"
            @mousedown="emit('arm-drag')"
            @mouseup="emit('disarm-drag')"
            @click.stop.prevent
          >
            ⠿
          </span>
          <span
            class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
            :class="meta.accentIconClass"
          >
            <Bug v-if="cardId === 'bug_kpi_1'" class="h-3.5 w-3.5" />
            <Clock v-else-if="cardId === 'bug_kpi_2'" class="h-3.5 w-3.5" />
            <AlertOctagon v-else class="h-3.5 w-3.5" />
          </span>

          <div
            class="min-w-0"
            @mouseenter="emit('tip-enter')"
            @click.stop
          >
            <button
              type="button"
              class="cursor-pointer inline-flex items-center gap-1.5 text-left focus:outline-none"
              @click.stop="emit('tip-toggle')"
            >
              <h3
                class="text-[12.5px] font-bold leading-snug text-white transition-colors"
                :class="meta.hoverTitleClass"
              >
                {{ meta.title }}
              </h3>
              <span
                class="inline-flex items-center justify-center w-4 h-4 rounded-full border shrink-0 transition-colors"
                :class="
                  tipPinned
                    ? 'bg-sky-400 text-slate-950 border-sky-300'
                    : 'bg-[#0d1424] text-sky-300 border-sky-400/35 hover:border-sky-300'
                "
              >
                <Info class="w-2.5 h-2.5" />
              </span>
            </button>
          </div>
        </div>

        <div class="flex items-center gap-1.5 shrink-0" @click.stop>
          <div class="inline-flex items-center rounded-lg border border-white/10 bg-[#0b1220] p-0.5 text-[10px] font-kpi">
            <button
              v-for="opt in meta.modes"
              :key="opt.key"
              type="button"
              class="cursor-pointer rounded-md px-2 py-0.5 font-bold transition-colors"
              :class="
                mode === opt.key
                  ? 'bg-cyan-400 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              "
              @click.stop="mode = opt.key"
            >
              {{ opt.label }}
            </button>
          </div>

          <button
            type="button"
            class="cursor-pointer text-[10.5px] font-kpi font-bold text-sky-400 hover:text-sky-300 pl-1"
            @click.stop="emit('audit')"
          >
            Auditar ↗
          </button>
        </div>

        <!-- Popover (i) fijable homologado -->
        <div
          v-show="tipOpen"
          role="dialog"
          class="absolute inset-x-0 top-full mt-1.5 rounded-xl bg-[#0B0F19]/98 border p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[95] backdrop-blur-md pointer-events-auto"
          :class="tipPinned ? 'border-sky-400/75 ring-1 ring-sky-400/30' : 'border-sky-400/40'"
          @mouseenter="emit('tip-enter')"
          @click.stop
        >
          <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
            <span class="text-[10.5px] font-bold font-kpi text-cyan-300 uppercase">
              {{ meta.tipHeader }}
            </span>
            <button
              type="button"
              class="cursor-pointer rounded px-1.5 py-0.5 text-[9px] font-semibold border transition-colors"
              :class="
                tipPinned
                  ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                  : 'border-white/[0.08] bg-white/[0.05] text-slate-300 hover:text-white'
              "
              @click.stop="emit('tip-toggle')"
            >
              {{ tipPinned ? '📌 Fijo en pantalla' : '📌 Fijar' }}
            </button>
          </div>
          <div class="mt-2 rounded-lg bg-[#111827]/90 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px] leading-relaxed">
            <p class="text-slate-100">
              {{ meta.tooltipLead }}
            </p>
            <p class="text-[10px] text-slate-400 pt-1 border-t border-white/[0.06]">
              <strong class="text-amber-300">Campos ClickUp:</strong> {{ meta.fieldsHint }}
            </p>
          </div>
        </div>
      </div>

      <!-- ================================================================ -->
      <!-- TARJETA 1: DONA INTERACTIVA DE BUGS RESUELTOS                    -->
      <!-- ================================================================ -->
      <template v-if="cardId === 'bug_kpi_1'">
        <div class="flex items-center gap-3.5 pt-0.5">
          <div class="qa-donut-box relative shrink-0" @click.stop>
            <svg viewBox="0 0 42 42" class="w-full h-full block -rotate-90" aria-hidden="true">
              <circle cx="21" cy="21" r="15.9155" fill="none" stroke="rgba(148,163,184,0.15)" stroke-width="5" />
              <circle
                v-for="arc in card1Arcs"
                :key="arc.key"
                cx="21"
                cy="21"
                r="15.9155"
                fill="none"
                :stroke="arc.color"
                :stroke-width="selectedSliceKey === arc.key ? 6 : 5"
                :stroke-dasharray="arc.dashArray"
                :stroke-dashoffset="arc.dashOffset"
                class="cursor-pointer transition-all duration-200"
                :style="{
                  opacity: selectedSliceKey && selectedSliceKey !== arc.key ? 0.25 : 1,
                }"
                @click.stop="toggleSlice(arc.key)"
              />
            </svg>
            <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-2">
              <strong class="text-sm font-extrabold font-kpi text-white leading-tight tabular-nums">
                {{ card1CenterDisplay.main }}
              </strong>
              <span class="text-[9px] font-semibold uppercase tracking-wide text-cyan-300 leading-tight mt-0.5">
                {{ card1CenterDisplay.sub }}
              </span>
            </div>
          </div>

          <div class="flex-1 min-w-0 space-y-1" @click.stop>
            <div class="flex items-center justify-between gap-1">
              <span class="text-[9.5px] font-kpi font-bold uppercase tracking-wider text-slate-400">
                {{ indicator.totalBugs }} {{ indicator.totalBugs === 1 ? 'bug reportado' : 'bugs reportados' }}
              </span>
              <button
                v-if="selectedSliceKey"
                type="button"
                class="cursor-pointer rounded border border-cyan-400/35 bg-cyan-500/12 px-1.5 py-0 text-[9px] font-bold text-cyan-200 hover:bg-cyan-500/20"
                @click.stop="selectedSliceKey = null"
              >
                Ver todos ✕
              </button>
            </div>

            <button
              v-for="seg in card1Segments"
              :key="seg.key"
              type="button"
              class="w-full cursor-pointer flex items-center justify-between gap-1.5 rounded-md px-1.5 py-1 text-left text-[10.5px] transition-colors hover:bg-white/[0.04]"
              :class="selectedSliceKey === seg.key ? 'bg-white/[0.07] ring-1 ring-cyan-400/35' : ''"
              :style="{ opacity: selectedSliceKey && selectedSliceKey !== seg.key ? 0.45 : 1 }"
              @click.stop="toggleSlice(seg.key)"
            >
              <span class="inline-flex items-center gap-1.5 min-w-0">
                <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: seg.color }" />
                <span class="truncate text-slate-200">{{ seg.label }}</span>
              </span>
              <strong class="font-kpi font-bold text-white tabular-nums shrink-0">
                {{ mode === 'pct' ? `${fmtDec(seg.pct)}%` : seg.count }}
              </strong>
            </button>
          </div>
        </div>
      </template>

      <!-- ================================================================ -->
      <!-- TARJETA 2: BARRAS COMPARATIVAS DE TIEMPO DEV/QA Y COMPLEJIDAD    -->
      <!-- ================================================================ -->
      <template v-else-if="cardId === 'bug_kpi_2'">
        <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div class="flex flex-wrap items-baseline gap-2">
            <strong
              v-if="indicator.avgDevBuildDays !== null"
              class="text-xl font-extrabold font-kpi text-lime-300 tabular-nums"
            >
              {{ fmtDec(indicator.avgDevBuildDays) }} días Dev
            </strong>
            <span
              v-else
              class="inline-flex items-center rounded-md border border-amber-400/35 bg-amber-500/12 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-200"
            >
              Dev: {{ indicator.devCycleEmptyDisplay }}
            </span>

            <span
              class="rounded border px-2 py-0.5 text-[10.5px] font-kpi font-bold tabular-nums"
              :class="
                indicator.avgQaCycleDays !== null || indicator.hasQaResolutionDates
                  ? 'border-cyan-400/35 bg-cyan-500/12 text-cyan-200'
                  : 'border-slate-600/50 bg-[#152036] text-slate-300'
              "
            >
              {{ card2QaBadgeLabel }}
            </span>
          </div>

          <span
            v-if="card2UnestimatedCount > 0"
            class="rounded border border-white/[0.08] bg-[#152036] px-1.5 py-0.5 font-mono text-[9.5px] text-slate-300"
          >
            Sin estimar: {{ card2UnestimatedCount }}
          </span>
        </div>

        <div class="space-y-1.5 pt-1" @click.stop>
          <button
            v-for="tier in card2Tiers"
            :key="tier.level"
            type="button"
            class="w-full cursor-pointer rounded-lg border border-white/[0.06] bg-[#131d31]/90 px-2.5 py-1.5 text-left transition hover:border-white/15"
            :class="selectedSliceKey === tier.level ? 'ring-1 ring-lime-400/45' : ''"
            :style="{ opacity: selectedSliceKey && selectedSliceKey !== tier.level ? 0.45 : 1 }"
            @click.stop="toggleSlice(tier.level)"
          >
            <div class="flex items-center justify-between gap-2 text-[10.5px] mb-1">
              <div class="inline-flex items-center gap-1.5">
                <span class="rounded border px-1.5 py-0 text-[9.5px] font-bold uppercase" :class="tier.badgeClass">
                  {{ tier.level }}
                </span>
                <span class="text-[10px] text-slate-400 font-kpi tabular-nums">
                  {{ tier.count }} {{ tier.count === 1 ? 'bug' : 'bugs' }}
                </span>
              </div>

              <strong class="font-kpi font-bold text-white tabular-nums">
                <template v-if="mode === 'days'">
                  <template v-if="tier.devAvgDays !== null">
                    {{ fmtDec(tier.devAvgDays) }}d Dev<template v-if="tier.qaEndToEndAvgDays !== null"> · QA {{ fmtDec(tier.qaEndToEndAvgDays) }}d</template>
                  </template>
                  <template v-else-if="tier.qaEndToEndAvgDays !== null">
                    QA {{ fmtDec(tier.qaEndToEndAvgDays) }}d
                  </template>
                  <template v-else>
                    {{ indicator.qaTierFallbackDisplay }}
                  </template>
                </template>
                <template v-else-if="mode === 'pct'">
                  {{ fmtDec(tier.percent) }}%
                </template>
                <template v-else>
                  {{ tier.count }} {{ tier.count === 1 ? 'bug' : 'bugs' }} ({{ fmtDec(tier.percent) }}%)
                </template>
              </strong>
            </div>

            <div class="h-1.5 w-full rounded-full bg-[#0b111e] overflow-hidden">
              <div
                class="h-full rounded-full transition-all duration-300"
                :style="{ width: `${tier.widthPct}%`, backgroundColor: tier.barColor }"
              />
            </div>
          </button>
        </div>
      </template>

      <!-- ================================================================ -->
      <!-- TARJETA 3: DONA INTERACTIVA DE REINCIDENCIA E IMPACTO QA         -->
      <!-- ================================================================ -->
      <template v-else>
        <!-- Franja destacada superior: Bugs Reabiertos (>= 2) y Rechazados -->
        <div class="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
          <span
            v-if="indicator.hasRecurringData"
            class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-kpi font-bold tabular-nums"
            :class="
              indicator.recurringBugsCount > 0
                ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                : 'border-emerald-400/35 bg-emerald-500/12 text-emerald-300'
            "
          >
            Reabiertos (≥ 2): {{ indicator.recurringBugsCount }} ({{ fmtDec(indicator.recurringPercent) }}%)
          </span>
          <span
            v-else
            class="inline-flex items-center rounded-md border border-amber-400/35 bg-amber-500/12 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200"
          >
            {{ indicator.recurringDisplay }}
          </span>

          <span
            class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-kpi font-bold tabular-nums"
            :class="
              card3RejectedCount > 0
                ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
                : 'border-white/10 bg-[#152036] text-slate-300'
            "
          >
            Rechazados: {{ card3RejectedCount }}
          </span>
        </div>

        <div class="flex items-center gap-3.5 pt-1">
          <div class="qa-donut-box relative shrink-0" @click.stop>
            <svg viewBox="0 0 42 42" class="w-full h-full block -rotate-90" aria-hidden="true">
              <circle cx="21" cy="21" r="15.9155" fill="none" stroke="rgba(148,163,184,0.15)" stroke-width="5" />
              <circle
                v-for="arc in card3Arcs"
                :key="arc.key"
                cx="21"
                cy="21"
                r="15.9155"
                fill="none"
                :stroke="arc.color"
                :stroke-width="selectedSliceKey === arc.key ? 6 : 5"
                :stroke-dasharray="arc.dashArray"
                :stroke-dashoffset="arc.dashOffset"
                class="cursor-pointer transition-all duration-200"
                :style="{
                  opacity: selectedSliceKey && selectedSliceKey !== arc.key ? 0.25 : 1,
                }"
                @click.stop="toggleSlice(arc.key)"
              />
            </svg>
            <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-2">
              <strong class="text-sm font-extrabold font-kpi text-white leading-tight tabular-nums">
                {{ card3CenterDisplay.main }}
              </strong>
              <span class="text-[9px] font-semibold uppercase tracking-wide text-amber-300 leading-tight mt-0.5">
                {{ card3CenterDisplay.sub }}
              </span>
            </div>
          </div>

          <div class="flex-1 min-w-0 space-y-1" @click.stop>
            <div class="flex items-center justify-between gap-1">
              <span class="text-[9.5px] font-kpi font-bold uppercase tracking-wider text-slate-400">
                Impacto de salida QA
              </span>
              <button
                v-if="selectedSliceKey"
                type="button"
                class="cursor-pointer rounded border border-amber-400/35 bg-amber-500/12 px-1.5 py-0 text-[9px] font-bold text-amber-200"
                @click.stop="selectedSliceKey = null"
              >
                Ver todos ✕
              </button>
            </div>

            <template v-if="indicator.hasBlockerData">
              <button
                v-for="seg in card3Segments"
                :key="seg.key"
                type="button"
                class="w-full cursor-pointer flex items-center justify-between gap-1.5 rounded-md px-1.5 py-1 text-left text-[10.5px] transition-colors hover:bg-white/[0.04]"
                :class="selectedSliceKey === seg.key ? 'bg-white/[0.07] ring-1 ring-amber-400/35' : ''"
                :style="{ opacity: selectedSliceKey && selectedSliceKey !== seg.key ? 0.45 : 1 }"
                @click.stop="toggleSlice(seg.key)"
              >
                <span class="inline-flex items-center gap-1.5 min-w-0">
                  <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: seg.color }" />
                  <span class="truncate text-slate-200">{{ seg.label }}</span>
                </span>
                <strong class="font-kpi font-bold text-white tabular-nums shrink-0">
                  {{ mode === 'pct' ? `${fmtDec(seg.pct)}%` : seg.count }}
                </strong>
              </button>
            </template>
            <div
              v-else
              class="rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-2 text-[10px] font-mono font-semibold text-amber-200"
            >
              {{ indicator.blockerDisplay }}
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- Pie compacto: reincidencias (Tarjeta 1) + estado de campos ClickUp -->
    <div class="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
      <span
        v-if="cardId === 'bug_kpi_1' && indicator.hasReincidenceData"
        class="font-kpi font-semibold text-cyan-200 tabular-nums"
      >
        Reincidencias QA · Prom.: {{ fmtDec(indicator.avgReincidenceCount) }} · Máx.: {{ indicator.maxReincidenceCount }}
      </span>
      <span
        v-else-if="cardId === 'bug_kpi_1'"
        class="font-mono text-[10px] text-amber-200"
      >
        Reincidencias: {{ indicator.reincidenceStatsDisplay }}
      </span>

      <span
        v-if="indicator.recommendationNote"
        class="text-amber-300/95 font-medium leading-snug"
      >
        {{ indicator.recommendationNote }}
      </span>
      <span v-else class="text-emerald-300 font-medium">
        {{ meta.okFooter }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.qa-donut-box {
  width: 112px;
  height: 112px;
}
</style>
