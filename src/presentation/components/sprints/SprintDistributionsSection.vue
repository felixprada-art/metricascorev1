<script setup>
/**
 * ============================================================================
 * Subcomponente: SprintDistributionsSection.vue
 * Capa: Presentation / Components / Sprints
 * Descripción:
 *   Renderiza la sección de Distribuciones del Sprint con 3 tarjetas gráficas SVG:
 *     1. Distribución de Estados (ClickUp breakdown real o Demo)
 *     2. Entregables vs. Bugs de QA
 *     3. Distribución de Complejidad
 *   Prioriza automáticamente las filas reales del CSV hidratado (`hasRealData`),
 *   actualizándose en vivo tras cada conciliación semanal de viernes.
 *   Cumple con estándares SOLID (SRP), paleta EPIC sin tonos morados y SonarQube.
 * ============================================================================
 */

import { computed } from 'vue'
import { PieChart, Layers, ShieldCheck, Flame } from 'lucide-vue-next'
import {
  classifyClickUpTaskType,
  isProductionDeliveredStatus,
  resolveClickUpStatusDescriptor
} from '../../../domain/schema/clickupStatusVocabulary.js'

const props = defineProps({
  rows: {
    type: Array,
    default: () => []
  },
  hasRealData: {
    type: Boolean,
    default: false
  },
  isDemoActive: {
    type: Boolean,
    default: true
  }
})

// Datos demostrativos de respaldo cuando el Sprint aún no posee CSV real
const DEMO_STATE_ITEMS = [
  { label: 'POR HACER', value: 13, percent: 18, color: '#94a3b8' },
  { label: 'EN PROGRESO', value: 2, percent: 3, color: '#f59e0b' },
  { label: 'PAUSADO', value: 1, percent: 1, color: '#f97316' },
  { label: 'PR APROBADO', value: 1, percent: 1, color: '#10b981' },
  { label: 'LISTO PARA QA', value: 1, percent: 1, color: '#00e5ff' }
]

const DEMO_DELIVERABLE_ITEMS = [
  { label: 'Historias (HU)', value: 12, percent: 17, color: '#00e5ff' },
  { label: 'Épicas', value: 11, percent: 15, color: '#0090ff' },
  { label: 'Bugs Resueltos QA', value: 28, percent: 39, color: '#10b981' },
  { label: 'Bugs Abiertos / En QA', value: 20, percent: 28, color: '#f43f5e' }
]

const DEMO_COMPLEXITY_ITEMS = [
  { label: 'Baja', value: 2, percent: 3, color: '#bbf900' },
  { label: 'Media', value: 2, percent: 3, color: '#00e5ff' },
  { label: 'Alta', value: 3, percent: 4, color: '#f43f5e' },
  { label: 'Sin definir', value: 64, percent: 90, color: '#64748b' }
]

/**
 * Asigna el color semántico corporativo EPIC desde el vocabulario unificado de dominio
 * (evitando que 'PR APROBADO' se pinte como 'APROBADO' y libre al 100% de morados).
 */
function pickStatusColor(statusLabel, index = 0) {
  const descriptor = resolveClickUpStatusDescriptor(statusLabel)
  if (!descriptor.isUnmapped) {
    return descriptor.colorHex
  }
  const fallbackPalette = ['#94a3b8', '#0090ff', '#f59e0b', '#38bdf8', '#14b8a6', '#00e5ff']
  return fallbackPalette[index % fallbackPalette.length]
}

const totalTasksCount = computed(() => {
  if (props.hasRealData) return props.rows.length
  return props.isDemoActive ? 71 : 0
})

/**
 * 1. Distribución de Estados calculada desde el CSV real (o fallback Demo / Cero).
 */
const stateItems = computed(() => {
  if (props.hasRealData) {
    const total = props.rows.length
    if (total === 0) return []
    const counts = new Map()
    for (const row of props.rows) {
      const st = String(row?.['Status'] || 'SIN ESTADO').trim().toUpperCase() || 'SIN ESTADO'
      counts.set(st, (counts.get(st) || 0) + 1)
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
    const top = sorted.slice(0, 6)
    const restCount = sorted.slice(6).reduce((acc, [, val]) => acc + val, 0)
    if (restCount > 0) {
      top.push(['OTROS ESTADOS', restCount])
    }
    return top.map(([label, value], idx) => ({
      label,
      value,
      percent: Math.round((value / total) * 100),
      color: pickStatusColor(label, idx)
    }))
  }

  if (!props.isDemoActive) {
    return [{ label: 'SIN DATOS', value: 0, percent: 0, color: '#334155' }]
  }
  return DEMO_STATE_ITEMS
})

/**
 * 2. Entregables vs. Bugs QA calculado sobre `Task Type` y `Status`.
 */
const deliverableItems = computed(() => {
  if (props.hasRealData) {
    const total = props.rows.length
    if (total === 0) return []
    let huCount = 0
    let epicCount = 0
    let generalTaskCount = 0
    let resolvedBugs = 0
    let openBugs = 0

    for (const row of props.rows) {
      const typeMeta = classifyClickUpTaskType(row)

      if (typeMeta.isBug) {
        if (isProductionDeliveredStatus(row)) {
          resolvedBugs += 1
        } else {
          openBugs += 1
        }
      } else if (typeMeta.isEpic) {
        epicCount += 1
      } else if (typeMeta.isUserStory) {
        huCount += 1
      } else {
        generalTaskCount += 1
      }
    }

    const items = [
      { label: 'Historias (HU)', value: huCount, percent: Math.round((huCount / total) * 100), color: '#00e5ff' },
      { label: 'Épicas', value: epicCount, percent: Math.round((epicCount / total) * 100), color: '#0090ff' },
      { label: 'Bugs Aprobados', value: resolvedBugs, percent: Math.round((resolvedBugs / total) * 100), color: '#10b981' },
      { label: 'Bugs Pendientes / QA', value: openBugs, percent: Math.round((openBugs / total) * 100), color: '#f43f5e' }
    ]

    if (generalTaskCount > 0) {
      items.splice(2, 0, {
        label: 'Tareas generales',
        value: generalTaskCount,
        percent: Math.round((generalTaskCount / total) * 100),
        color: '#bbf900'
      })
    }

    return items
  }

  if (!props.isDemoActive) {
    return [{ label: 'Sin registros', value: 0, percent: 0, color: '#334155' }]
  }
  return DEMO_DELIVERABLE_ITEMS
})

const deliverableSubtitle = computed(() => {
  if (props.hasRealData) {
    let epics = 0
    let deliverables = 0
    let bugs = 0
    for (const row of props.rows) {
      const typeMeta = classifyClickUpTaskType(row)
      if (typeMeta.isBug) bugs += 1
      else if (typeMeta.isEpic) epics += 1
      else deliverables += 1
    }
    return `Entregables: ${deliverables} · Épicas: ${epics} · Bugs: ${bugs}`
  }
  return props.isDemoActive ? 'Entregables: 23 vs. Bugs QA: 48' : 'Entregables: 0 vs. Bugs QA: 0'
})

/**
 * 3. Distribución de Complejidad (`Complejidad (drop down)` #39).
 */
const complexityItems = computed(() => {
  if (props.hasRealData) {
    const total = props.rows.length
    if (total === 0) return []
    let low = 0
    let medium = 0
    let high = 0
    let undefinedComp = 0

    for (const row of props.rows) {
      const raw = String(row?.['Complejidad (drop down)'] || '').trim().toLowerCase()
      if (raw.includes('baja') || raw === 'low') low += 1
      else if (raw.includes('media') || raw === 'medium') medium += 1
      else if (raw.includes('alta') || raw.includes('crítica') || raw.includes('critica') || raw === 'high') high += 1
      else undefinedComp += 1
    }

    return [
      { label: 'Baja', value: low, percent: Math.round((low / total) * 100), color: '#bbf900' },
      { label: 'Media', value: medium, percent: Math.round((medium / total) * 100), color: '#00e5ff' },
      { label: 'Alta / Crítica', value: high, percent: Math.round((high / total) * 100), color: '#f43f5e' },
      { label: 'Sin definir', value: undefinedComp, percent: Math.round((undefinedComp / total) * 100), color: '#64748b' }
    ]
  }

  if (!props.isDemoActive) {
    return [{ label: 'Sin definir', value: 0, percent: 0, color: '#334155' }]
  }
  return DEMO_COMPLEXITY_ITEMS
})

/**
 * Calcula los arcos SVG para graficar donas precisas sin dependencias externas.
 */
function computeDonutArcs(items, radius = 54) {
  const circumference = 2 * Math.PI * radius
  let accumulatedPercent = 0

  return items
    .filter((item) => item.percent > 0)
    .map((item) => {
      const strokeDasharray = `${(item.percent / 100) * circumference} ${circumference}`
      const strokeDashoffset = -((accumulatedPercent / 100) * circumference)
      accumulatedPercent += item.percent
      return {
        color: item.color,
        strokeDasharray,
        strokeDashoffset
      }
    })
}

const stateArcs = computed(() => computeDonutArcs(stateItems.value))
const deliverableArcs = computed(() => computeDonutArcs(deliverableItems.value))
const complexityArcs = computed(() => computeDonutArcs(complexityItems.value))
</script>

<template>
  <section class="space-y-4">
    <!-- Encabezado de la subsección -->
    <div class="flex items-center justify-between border-b border-white/5 pb-2">
      <div class="flex items-center gap-2">
        <PieChart class="h-4 w-4 text-[#00E5FF]" />
        <h3 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-300">
          DISTRIBUCIONES DEL SPRINT
        </h3>
      </div>
      <span class="text-[11px] font-mono" :class="hasRealData ? 'text-[#BBF900]' : 'text-slate-500'">
        {{ hasRealData ? `ClickUp CSV Hidratado (${totalTasksCount} tareas)` : 'ClickUp Data Synchronization' }}
      </span>
    </div>

    <!-- Grilla de 3 Tarjetas de Donas -->
    <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
      <!-- Tarjeta 1: Distribución de Estados -->
      <article class="rounded-2xl border border-white/10 bg-[#171a22]/90 p-5 backdrop-blur-xl shadow-lg flex flex-col justify-between">
        <header class="mb-4">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-bold text-white tracking-tight flex items-center gap-2">
              <Layers class="h-4 w-4 text-cyan-400" />
              Distribución de Estados
            </h4>
            <span class="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-mono text-slate-400">
              ClickUp Official
            </span>
          </div>
          <p class="mt-1 text-xs text-slate-400">
            Desglose oficial de columna Status (#4)
          </p>
        </header>

        <!-- Donut SVG Central -->
        <div class="flex items-center justify-center my-2">
          <div class="relative flex items-center justify-center">
            <svg class="h-40 w-40 -rotate-90 transform" viewBox="0 0 140 140">
              <circle
                cx="70"
                cy="70"
                r="54"
                class="stroke-white/5"
                stroke-width="16"
                fill="none"
              />
              <circle
                v-for="(arc, idx) in stateArcs"
                :key="idx"
                cx="70"
                cy="70"
                r="54"
                fill="none"
                stroke-width="16"
                :stroke="arc.color"
                :stroke-dasharray="arc.strokeDasharray"
                :stroke-dashoffset="arc.strokeDashoffset"
                stroke-linecap="round"
                class="transition-all duration-500"
              />
            </svg>
            <div class="absolute flex flex-col items-center justify-center text-center">
              <span class="text-xl font-black font-mono tracking-tight text-white">{{ totalTasksCount }}</span>
              <span class="text-[9px] font-mono uppercase tracking-widest text-slate-400">TOTAL</span>
            </div>
          </div>
        </div>

        <!-- Leyenda -->
        <footer class="mt-4 pt-3 border-t border-white/5 grid grid-cols-2 gap-2 text-[11px] font-mono">
          <div
            v-for="item in stateItems"
            :key="item.label"
            class="flex items-center justify-between rounded-lg bg-black/25 px-2.5 py-1.5 border border-white/5"
          >
            <div class="flex items-center gap-1.5 truncate">
              <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: item.color }" />
              <span class="truncate text-slate-300" :title="item.label">{{ item.label }}</span>
            </div>
            <span class="font-bold text-white shrink-0 ml-1">{{ item.value }} ({{ item.percent }}%)</span>
          </div>
        </footer>
      </article>

      <!-- Tarjeta 2: Entregables vs. Bugs QA -->
      <article class="rounded-2xl border border-white/10 bg-[#171a22]/90 p-5 backdrop-blur-xl shadow-lg flex flex-col justify-between">
        <header class="mb-4">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-bold text-white tracking-tight flex items-center gap-2">
              <ShieldCheck class="h-4 w-4 text-emerald-400" />
              Entregables vs. Bugs QA
            </h4>
            <span class="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-mono text-emerald-300">
              Calidad & QA
            </span>
          </div>
          <p class="mt-1 text-xs text-slate-400 truncate" :title="deliverableSubtitle">
            {{ deliverableSubtitle }}
          </p>
        </header>

        <!-- Donut SVG Central -->
        <div class="flex items-center justify-center my-2">
          <div class="relative flex items-center justify-center">
            <svg class="h-40 w-40 -rotate-90 transform" viewBox="0 0 140 140">
              <circle
                cx="70"
                cy="70"
                r="54"
                class="stroke-white/5"
                stroke-width="16"
                fill="none"
              />
              <circle
                v-for="(arc, idx) in deliverableArcs"
                :key="idx"
                cx="70"
                cy="70"
                r="54"
                fill="none"
                stroke-width="16"
                :stroke="arc.color"
                :stroke-dasharray="arc.strokeDasharray"
                :stroke-dashoffset="arc.strokeDashoffset"
                stroke-linecap="round"
                class="transition-all duration-500"
              />
            </svg>
            <div class="absolute flex flex-col items-center justify-center text-center">
              <span class="text-xl font-black font-mono tracking-tight text-white">{{ totalTasksCount }}</span>
              <span class="text-[9px] font-mono uppercase tracking-widest text-slate-400">TOTAL</span>
            </div>
          </div>
        </div>

        <!-- Leyenda -->
        <footer class="mt-4 pt-3 border-t border-white/5 grid grid-cols-2 gap-2 text-[11px] font-mono">
          <div
            v-for="item in deliverableItems"
            :key="item.label"
            class="flex items-center justify-between rounded-lg bg-black/25 px-2.5 py-1.5 border border-white/5"
          >
            <div class="flex items-center gap-1.5 truncate">
              <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: item.color }" />
              <span class="truncate text-slate-300">{{ item.label }}</span>
            </div>
            <span class="font-bold text-white shrink-0 ml-1">{{ item.value }} ({{ item.percent }}%)</span>
          </div>
        </footer>
      </article>

      <!-- Tarjeta 3: Distribución de Complejidad -->
      <article class="rounded-2xl border border-white/10 bg-[#171a22]/90 p-5 backdrop-blur-xl shadow-lg flex flex-col justify-between">
        <header class="mb-4">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-bold text-white tracking-tight flex items-center gap-2">
              <Flame class="h-4 w-4 text-amber-400" />
              Distribución de Complejidad
            </h4>
            <span class="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-mono text-amber-300">
              Complejidad (#39)
            </span>
          </div>
          <p class="mt-1 text-xs text-slate-400">
            Baja · Media · Alta · Sin definir
          </p>
        </header>

        <!-- Donut SVG Central -->
        <div class="flex items-center justify-center my-2">
          <div class="relative flex items-center justify-center">
            <svg class="h-40 w-40 -rotate-90 transform" viewBox="0 0 140 140">
              <circle
                cx="70"
                cy="70"
                r="54"
                class="stroke-white/5"
                stroke-width="16"
                fill="none"
              />
              <circle
                v-for="(arc, idx) in complexityArcs"
                :key="idx"
                cx="70"
                cy="70"
                r="54"
                fill="none"
                stroke-width="16"
                :stroke="arc.color"
                :stroke-dasharray="arc.strokeDasharray"
                :stroke-dashoffset="arc.strokeDashoffset"
                stroke-linecap="round"
                class="transition-all duration-500"
              />
            </svg>
            <div class="absolute flex flex-col items-center justify-center text-center">
              <span class="text-xl font-black font-mono tracking-tight text-white">{{ totalTasksCount }}</span>
              <span class="text-[9px] font-mono uppercase tracking-widest text-slate-400">TOTAL</span>
            </div>
          </div>
        </div>

        <!-- Leyenda -->
        <footer class="mt-4 pt-3 border-t border-white/5 grid grid-cols-2 gap-2 text-[11px] font-mono">
          <div
            v-for="item in complexityItems"
            :key="item.label"
            class="flex items-center justify-between rounded-lg bg-black/25 px-2.5 py-1.5 border border-white/5"
          >
            <div class="flex items-center gap-1.5 truncate">
              <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: item.color }" />
              <span class="truncate text-slate-300">{{ item.label }}</span>
            </div>
            <span class="font-bold text-white shrink-0 ml-1">{{ item.value }} ({{ item.percent }}%)</span>
          </div>
        </footer>
      </article>
    </div>
  </section>
</template>
