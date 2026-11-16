<script setup>
/**
 * ============================================================================
 * Componente: MultiSprintComparisonModal.vue
 * Capa: Presentation / Components (Comparativa Ejecutiva Multi-Sprint · 2+ Sprints)
 * Descripción:
 *   Modal ejecutivo widescreen que compara lado a lado 2 o más Sprints marcados
 *   en el portafolio respetando estrictamente la paleta oscura `#0B0F17` / `#111827`
 *   con acentos lima `#BEF264` y cian `#22D3EE` (cero tonos morados):
 *
 *   Capacidades Principales:
 *     1. Botón superior `'Analizar Sprints Seleccionados'` conectado en Fase 1
 *        al motor recomendador local (`LocalMetricRecommendationEngine` vía Web Worker),
 *        con chips de seguimiento y fijación en 1 clic de recetas recomendadas.
 *     2. Gráficas interactivas (`Barras | Área | Torta`) renderizadas con Apache ECharts
 *        (`vue-echarts`) 100% reactivas en vivo al tema activo (`epic_charts_theme_v1`).
 *     3. Comparativa lado a lado de los **7 KPIs Core V1** (`KPI 01` al `KPI 07`)
 *        con promedios consolidados, evolución Sprint a Sprint y variaciones
 *        porcentuales semánticas (Δ%).
 *     4. Comparativa lado a lado de **Métricas Fijadas Globales** (`isPinnedGlobal`)
 *        con sus respectivas variaciones porcentuales entre Sprints.
 *
 *   REGLA ESTRICTA INQUEBRANTABLE:
 *     Prohibido renderizar cualquier tabla, fila o listado detallado de tareas
 *     de ClickUp (`Task ID`, `Task Name`, enlaces a tickets) dentro de este modal.
 *     Exclusivamente métricas agregadas, variaciones y gráficos ejecutivos.
 * ============================================================================
 */

import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  Minus,
  Palette,
  PieChart,
  Pin,
  PinOff,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-vue-next'
import { isAppWebSquad } from '../../domain/schema/clickupSchemaConstants.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import { buildEChartOption, withAlpha } from '../charts/echartsKit.js'
import {
  CHART_THEME_LIST,
  CHART_THEME_STORAGE_KEY,
  DEFAULT_THEME_KEY,
  resolveThemeKey,
} from '../charts/chartThemes.js'
import EpicEChart from './EpicEChart.vue'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  summary: {
    type: Object,
    default: null,
  },
  isLoading: {
    type: Boolean,
    default: false,
  },
  portfolioName: {
    type: String,
    default: 'Portafolio',
  },
  productId: {
    type: String,
    default: '',
  },
  sprintRecords: {
    type: Array,
    default: () => [],
  },
})

const emit = defineEmits(['close', 'refresh-comparison'])

const metricsStore = useDynamicMetricsStore()

// ============================================================================
// 1. TEMAS VISUALES REACTIVOS EN VIVO (SIN TONOS MORADOS)
// ============================================================================
const THEME_STORAGE_KEY = CHART_THEME_STORAGE_KEY

// Temas sobrios compartidos (misma fuente que el dashboard Bento), sin morados
const PURPLE_FREE_THEMES = Object.freeze(
  Object.fromEntries(
    CHART_THEME_LIST.map((t) => [
      t.key,
      Object.freeze({
        key: t.key,
        name: t.name,
        swatches: t.swatches,
        series: t.palette.slice(0, 6),
        softFills: t.palette.slice(0, 5).map((hex) => withAlpha(hex, 0.22)),
        primary: t.colors.primary,
        accent: t.colors.secondary,
        positive: t.colors.success,
        danger: t.colors.danger,
      }),
    ])
  )
)

const THEME_LIST = Object.values(PURPLE_FREE_THEMES)

function readActiveThemeKey() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY)
    return resolveThemeKey(raw)
  } catch {
    return DEFAULT_THEME_KEY
  }
}

const activeThemeKey = ref(readActiveThemeKey())
const activeTheme = computed(
  () => PURPLE_FREE_THEMES[activeThemeKey.value] || PURPLE_FREE_THEMES[DEFAULT_THEME_KEY]
)

function selectChartTheme(themeKey) {
  if (!PURPLE_FREE_THEMES[themeKey]) return
  activeThemeKey.value = themeKey
  try {
    localStorage.setItem(THEME_STORAGE_KEY, themeKey)
    window.dispatchEvent(
      new CustomEvent('epic:charts-theme-changed', { detail: { themeKey } })
    )
  } catch {}
}

function handleExternalStorageOrThemeSync(event) {
  if (event?.type === 'storage' && event.key && event.key !== THEME_STORAGE_KEY) {
    return
  }
  activeThemeKey.value = readActiveThemeKey()
}

// ============================================================================
// 2. ESTADO DE GRÁFICAS INTERACTIVAS (`Barras | Área | Torta`) Y FILTROS DE SERIES
// ============================================================================
const activeChartType = ref('bars') // 'bars' | 'area' | 'doughnut'
const activeDoughnutVariant = ref('status') // 'status' | 'agileWorkType'

const hiddenBarDatasetIndexes = ref([])

function toggleBarDatasetIndex(idx) {
  const exists = hiddenBarDatasetIndexes.value.includes(idx)
  hiddenBarDatasetIndexes.value = exists
    ? hiddenBarDatasetIndexes.value.filter((i) => i !== idx)
    : [...hiddenBarDatasetIndexes.value, idx]
}

// ============================================================================
// 3. MOTOR RECOMENDADOR LOCAL FASE 1 ('Analizar Sprints Seleccionados')
// ============================================================================
const isAnalyzingWithAdvisor = ref(false)
const advisorAnalysisResult = ref(null)
const advisorError = ref('')
const isAdvisorPanelExpanded = ref(false)
const recentlyPinnedIds = ref([])

const isCurrentSquadWeb = computed(() =>
  isAppWebSquad({
    squadId: props.productId,
    squadName: props.portfolioName,
    productId: props.productId,
  })
)

async function handleAnalyzeSelectedSprints(customPrompt = '') {
  if (isAnalyzingWithAdvisor.value) return
  isAnalyzingWithAdvisor.value = true
  advisorError.value = ''
  isAdvisorPanelExpanded.value = true

  try {
    const targetIds = (props.summary?.sprintsMetadata || []).map(
      (s) => s.sprintId
    )
    const diagnosis = await metricsStore.analyzeSelectedSprintsWithAdvisor(
      targetIds,
      customPrompt,
      {
        squadId: props.productId,
        squadName: props.portfolioName,
        productId: props.productId,
        isWebSquad: isCurrentSquadWeb.value,
      }
    )
    advisorAnalysisResult.value = diagnosis
  } catch (err) {
    advisorError.value =
      err?.message ||
      'No se pudo completar el diagnóstico local de los Sprints seleccionados.'
  } finally {
    isAnalyzingWithAdvisor.value = false
  }
}

async function handlePinAdvisorRecipe(suggestion) {
  if (!suggestion) return
  try {
    await metricsStore.applyAdvisorSuggestedRecipe(suggestion, {
      isPinnedGlobal: true,
    })
    if (suggestion.id && !recentlyPinnedIds.value.includes(suggestion.id)) {
      recentlyPinnedIds.value = [...recentlyPinnedIds.value, suggestion.id]
    }
    emit('refresh-comparison')
  } catch (err) {
    advisorError.value =
      err?.message || 'Error al fijar la métrica recomendada en la comparativa.'
  }
}

async function handleUnpinGlobalMetric(recipeId) {
  if (!recipeId) return
  metricsStore.togglePinGlobalRecipe(recipeId)
  emit('refresh-comparison')
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      activeThemeKey.value = readActiveThemeKey()
      advisorError.value = ''
    } else {
      isAdvisorPanelExpanded.value = false
      advisorAnalysisResult.value = null
      recentlyPinnedIds.value = []
      hiddenBarDatasetIndexes.value = []
    }
  }
)

function handleKeyDown(event) {
  if (event.key === 'Escape' && props.open) {
    emit('close')
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown)
  window.addEventListener('storage', handleExternalStorageOrThemeSync)
  window.addEventListener(
    'epic:charts-theme-changed',
    handleExternalStorageOrThemeSync
  )
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown)
  window.removeEventListener('storage', handleExternalStorageOrThemeSync)
  window.removeEventListener(
    'epic:charts-theme-changed',
    handleExternalStorageOrThemeSync
  )
})

// ============================================================================
// 4. TRANSFORMACIÓN REACTIVA DE LOS 7 KPIs CORE Y MÉTRICAS FIJADAS
// ============================================================================
const sprintsMeta = computed(() =>
  Array.isArray(props.summary?.sprintsMetadata)
    ? props.summary.sprintsMetadata
    : []
)

const hasAnyWebHoursInComparison = computed(
  () =>
    isCurrentSquadWeb.value ||
    sprintsMeta.value.some(
      (s) => s.isWebSquad && Boolean(s.webTotalHoursFormatted)
    )
)

const healthTrendMeta = computed(() => {
  const trend = props.summary?.executiveSummary?.overallHealthTrend || 'STABLE'
  if (trend === 'IMPROVING') {
    return {
      label: 'Tendencia en Mejora',
      badgeClass:
        'border-[#BEF264]/50 bg-[#BEF264]/15 text-[#BEF264] shadow-[0_0_14px_rgba(190,242,100,0.2)]',
      icon: TrendingUp,
    }
  }
  if (trend === 'DEGRADING') {
    return {
      label: 'Alerta de Deterioro',
      badgeClass:
        'border-rose-500/50 bg-rose-500/15 text-rose-300 shadow-[0_0_14px_rgba(244,63,94,0.2)]',
      icon: TrendingDown,
    }
  }
  return {
    label: 'Tendencia Estable',
    badgeClass: 'border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE]',
    icon: Activity,
  }
})

const CORE_7_KPI_UI_ORDER = Object.freeze([
  {
    key: 'kpi01GeneralProgress',
    code: 'KPI 01',
    shortTitle: 'Avance General Oficial',
    subtitle: 'Escala ponderada oficial (PR Aprobado = 70%, Listo QA = 90%, Aprobado = 100%)',
  },
  {
    key: 'kpi02ReadyToDeliver',
    code: 'KPI 02',
    shortTitle: 'Listo para Entregar (Recta Final)',
    subtitle: 'Proporción de entregables en PR Aprobado, Listo para QA y Aprobado',
  },
  {
    key: 'kpi03PostDevWaitDays',
    code: 'KPI 03',
    shortTitle: 'Espera Post-Desarrollo (Rev / PR / QA)',
    subtitle: 'Días promedio de espera desde Fecha Fin Efectiva (menor es mejor)',
  },
  {
    key: 'kpi04StoppedImpediments',
    code: 'KPI 04',
    shortTitle: 'Tareas Frenadas / Impedimentos',
    subtitle: 'Porcentaje en Pausado, Bloqueado o Rechazado (menor es mejor)',
  },
  {
    key: 'kpi05UserStoryFocus',
    code: 'KPI 05',
    shortTitle: '¿En qué se trabaja? · Historias de Usuario',
    subtitle: 'Participación de Historias de Usuario frente a Épicas, Tareas Técnicas y Bugs',
  },
  {
    key: 'kpi06DeveloperRhythm',
    code: 'KPI 06',
    shortTitle: 'Ritmo Promedio por Desarrollador',
    subtitle: 'Avance medio individual activo sin duplicar tareas co-asignadas',
  },
  {
    key: 'kpi07BugResolutionRate',
    code: 'KPI 07',
    shortTitle: 'Errores y Resolución de Bugs',
    subtitle: 'Porcentaje de Bug / Error resueltos en recta final del ciclo',
  },
])

const core7KpisRows = computed(() => {
  const evolutionMap = props.summary?.coreKpiEvolution || {}
  const stepPairs = Array.isArray(props.summary?.sprintOverSprintVariations)
    ? props.summary.sprintOverSprintVariations
    : []

  return CORE_7_KPI_UI_ORDER.map((meta, index) => {
    const rawEntry = evolutionMap[meta.key] || {}
    const valuesBySprint = Array.isArray(rawEntry.valuesBySprint)
      ? rawEntry.valuesBySprint
      : []

    const stepDeltasByToSprintId = {}
    for (const pair of stepPairs) {
      const deltaObj = pair?.coreKpiDeltas?.[meta.key]
      if (pair?.toSprintId && deltaObj) {
        stepDeltasByToSprintId[pair.toSprintId] = deltaObj
      }
    }

    return {
      ...meta,
      accentColor:
        activeTheme.value.series[index % activeTheme.value.series.length],
      unit: rawEntry.unit || '%',
      lowerIsBetter: Boolean(rawEntry.lowerIsBetter),
      average: rawEntry.average ?? null,
      min: rawEntry.min ?? null,
      max: rawEntry.max ?? null,
      netVariation: rawEntry.netVariation || {
        percentageVariation: 0,
        absoluteDelta: 0,
        trendDirection: 'FLAT',
        trendSemantic: 'NEUTRAL',
      },
      valuesBySprint: valuesBySprint.map((sp, spIdx) => {
        const sprintMetaObj = sprintsMeta.value[spIdx] || {}
        return {
          ...sp,
          stepDelta:
            spIdx > 0 ? stepDeltasByToSprintId[sp.sprintId] || null : null,
          webHoursBadge:
            meta.key === 'kpi04StoppedImpediments' &&
            hasAnyWebHoursInComparison.value &&
            sprintMetaObj.isWebSquad &&
            sprintMetaObj.webTotalHoursFormatted
              ? sprintMetaObj.webTotalHoursFormatted
              : '',
          bugsExtraLabel:
            meta.key === 'kpi07BugResolutionRate'
              ? `${Number(sprintMetaObj.totalReportedBugs || 0)} bugs${
                  Number(sprintMetaObj.crossSupportBugsCount || 0) > 0
                    ? ` · ${sprintMetaObj.crossSupportBugsCount} apoyo cruzado`
                    : ''
                }`
              : '',
        }
      }),
    }
  })
})

const pinnedMetricsRows = computed(() =>
  Array.isArray(props.summary?.pinnedMetricsEvolution)
    ? props.summary.pinnedMetricsEvolution
    : []
)

function formatScalarValue(value, unit = '%') {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return 'Sin datos CSV'
  }
  const num = Number(value)
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(1)
  if (unit === '%' || unit === 'percentage') return `${formatted}%`
  if (unit === 'días' || unit === 'days') return `${formatted} d`
  if (unit === 'horas' || unit === 'hours') return `${formatted} h`
  if (unit === 'count') return formatted
  return `${formatted} ${unit}`.trim()
}

function formatVariationBadge(variation) {
  if (
    !variation ||
    variation.percentageVariation === null ||
    variation.percentageVariation === undefined
  ) {
    return {
      text: 'Sin base previa',
      classes: 'border-slate-700 bg-slate-800/80 text-slate-400',
      direction: 'FLAT',
    }
  }
  const pct = Number(variation.percentageVariation || 0)
  const sign = pct > 0 ? '+' : ''
  const text = `${sign}${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`

  if (variation.trendSemantic === 'POSITIVE') {
    return {
      text,
      classes:
        'border-[#BEF264]/45 bg-[#BEF264]/15 text-[#BEF264] shadow-[0_0_10px_rgba(190,242,100,0.12)]',
      direction: variation.trendDirection || 'UP',
    }
  }
  if (variation.trendSemantic === 'NEGATIVE') {
    return {
      text,
      classes:
        'border-rose-500/45 bg-rose-500/15 text-rose-300 shadow-[0_0_10px_rgba(244,63,94,0.12)]',
      direction: variation.trendDirection || 'DOWN',
    }
  }
  return {
    text: '0%',
    classes: 'border-slate-700 bg-slate-800/80 text-slate-300',
    direction: 'FLAT',
  }
}

// ============================================================================
// 5. DATASETS ECHARTS REACTIVOS AL TEMA ACTIVO (`Barras | Área | Torta`)
// ============================================================================
const barSeriesMeta = computed(() => {
  const palette = activeTheme.value.series
  return [
    {
      label: 'Avance General (%)',
      color: palette[0],
      data: sprintsMeta.value.map((s) => Number(s.generalProgressPercent || 0)),
    },
    {
      label: 'Listo para Entregar (%)',
      color: palette[1],
      data: sprintsMeta.value.map((s) => Number(s.readyToDeliverPercent || 0)),
    },
    {
      label: 'Ritmo Desarrollador (%)',
      color: palette[2],
      data: sprintsMeta.value.map((s) =>
        Number(s.developerAverageProgressPercent || 0)
      ),
    },
    {
      label: 'Resolución de Bugs (%)',
      color: palette[3],
      data: sprintsMeta.value.map((s) => Number(s.bugResolutionPercent || 0)),
    },
    {
      label: 'Tareas Frenadas (%)',
      color: activeTheme.value.danger,
      data: sprintsMeta.value.map((s) =>
        Number(s.stoppedImpedimentsPercent || 0)
      ),
    },
  ]
})

const reactiveDoughnutChartData = computed(() => {
  const pieRaw =
    props.summary?.comparativeCharts?.doughnut ||
    props.summary?.multiSprintCharts?.pieConsolidated ||
    null
  const palette = activeTheme.value.series

  if (
    activeDoughnutVariant.value === 'agileWorkType' &&
    pieRaw?.variants?.byAgileWorkType
  ) {
    const wt = pieRaw.variants.byAgileWorkType
    const colors = [
      palette[1],
      palette[0],
      palette[2],
      activeTheme.value.danger,
    ]
    return {
      labels: wt.labels || [],
      datasets: [
        {
          label: 'Consolidado por Categoría Agile',
          data: wt.data || [],
          backgroundColor: colors,
          borderColor: '#0B0F17',
          borderWidth: 3,
          hoverOffset: 8,
        },
      ],
    }
  }

  const statusLabels = pieRaw?.labels || [
    'Aprobado / Cerrado',
    'En Desarrollo',
    'En Revisión / QA',
    'Rechazado',
    'Pendiente / Backlog',
  ]
  const statusData = pieRaw?.datasets?.[0]?.data || [0, 0, 0, 0, 0]
  const statusColors = [
    palette[0],
    palette[1],
    palette[3],
    activeTheme.value.danger,
    '#64748B',
  ]

  return {
    labels: statusLabels,
    datasets: [
      {
        label: 'Consolidado por Estado ClickUp',
        data: statusData,
        backgroundColor: statusColors,
        borderColor: '#0B0F17',
        borderWidth: 3,
        hoverOffset: 8,
      },
    ],
  }
})

const doughnutBreakdownItems = computed(() => {
  const chart = reactiveDoughnutChartData.value
  const labels = chart.labels || []
  const values = chart.datasets?.[0]?.data || []
  const colors = chart.datasets?.[0]?.backgroundColor || []
  const total = values.reduce((acc, v) => acc + Number(v || 0), 0)

  return labels.map((lbl, idx) => {
    const count = Number(values[idx] || 0)
    const pct = total > 0 ? ((count / total) * 100).toFixed(1) : '0.0'
    return {
      label: lbl,
      count,
      pct,
      color: colors[idx] || '#22D3EE',
    }
  })
})

/**
 * Instancia única de Apache ECharts para `Barras | Área | Torta`: la misma gráfica
 * transiciona suavemente (universalTransition) al alternar la modalidad.
 */
const comparisonChartOption = computed(() => {
  const mode =
    activeChartType.value === 'bars'
      ? 'bar'
      : activeChartType.value === 'area'
        ? 'area'
        : 'donut'

  if (mode === 'donut') {
    const chart = reactiveDoughnutChartData.value
    const labels = chart.labels || []
    const values = (chart.datasets?.[0]?.data || []).map((v) => Number(v) || 0)
    const colors = chart.datasets?.[0]?.backgroundColor || []
    const total = values.reduce((acc, v) => acc + v, 0)
    const items = labels.map((lbl, idx) => ({
      key: `slice:${idx}`,
      name: String(lbl),
      color: colors[idx] || '#22D3EE',
      detail: [`${total > 0 ? ((values[idx] / total) * 100).toFixed(1) : '0.0'}% del consolidado`],
    }))
    return buildEChartOption({
      mode: 'donut',
      items,
      series: [{ key: 'consolidado', name: 'Entregables', color: '#22D3EE', values }],
      donutValues: values,
      donutCenter: { value: String(total), label: 'entregables' },
      formatValue: (v) => `${Math.round(Number(v) || 0)} entregables`,
    })
  }

  const items = sprintsMeta.value.map((s, idx) => ({
    key: `sp:${s.sprintId ?? idx}`,
    name: String(s.sprintName || `Sprint ${idx + 1}`),
    fullName: String(s.sprintName || `Sprint ${idx + 1}`),
    color: activeTheme.value.primary,
  }))
  const series = barSeriesMeta.value
    .map((serie, idx) => ({ serie, idx }))
    .filter(({ idx }) => !hiddenBarDatasetIndexes.value.includes(idx))
    .map(({ serie, idx }) => ({
      key: `kpi:${idx}`,
      name: serie.label,
      color: serie.color,
      values: serie.data,
    }))

  return buildEChartOption({
    mode,
    items,
    series,
    yMax: 100,
    rotateLabels: items.length > 4,
    formatValue: (v) => {
      const n = Number(v) || 0
      return `${Number.isInteger(n) ? n : n.toFixed(1)}%`
    },
  })
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[9998] flex items-center justify-center bg-black/85 p-2.5 sm:p-5 backdrop-blur-md"
      @mousedown.self="emit('close')"
    >
      <div
        class="relative flex max-h-[94vh] w-[96vw] max-w-[1540px] flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0B0F17] text-slate-100 shadow-[0_0_80px_rgba(0,0,0,0.95)]"
        role="dialog"
        aria-modal="true"
        aria-label="Comparativa Ejecutiva Multi-Sprint"
      >
        <!-- ================================================================ -->
        <!-- CABECERA EJECUTIVA + BOTÓN 'Analizar Sprints Seleccionados'       -->
        <!-- ================================================================ -->
        <header class="shrink-0 border-b border-white/10 bg-[#111827] px-5 py-4 sm:px-6">
          <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <!-- Título, Portafolio y Badges de Salud -->
            <div class="space-y-1.5 min-w-0">
              <div class="flex items-center gap-2.5 flex-wrap">
                <span class="inline-flex items-center gap-1.5 rounded-lg border border-[#22D3EE]/45 bg-[#22D3EE]/12 px-2.5 py-1 text-[11px] font-mono font-bold uppercase tracking-wider text-[#22D3EE]">
                  <Layers class="h-3.5 w-3.5" />
                  <span>COMPARATIVA MULTI-SPRINT · {{ sprintsMeta.length }} CICLOS</span>
                </span>

                <span class="rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-slate-200">
                  {{ portfolioName }}
                </span>

                <span
                  v-if="summary?.isValidComparison"
                  class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold"
                  :class="healthTrendMeta.badgeClass"
                >
                  <component :is="healthTrendMeta.icon" class="h-3.5 w-3.5" />
                  <span>{{ healthTrendMeta.label }}</span>
                </span>
              </div>

              <h2 class="text-lg sm:text-xl font-extrabold tracking-tight text-white">
                Evolución Ejecutiva Lado a Lado: 7 KPIs Core + Métricas Fijadas
              </h2>

              <!-- Secuencia cronológica de los Sprints comparados -->
              <div v-if="sprintsMeta.length > 0" class="flex items-center gap-1.5 flex-wrap pt-0.5 text-xs">
                <template v-for="(sp, idx) in sprintsMeta" :key="`head-sp-${sp.sprintId}`">
                  <span class="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#0B0F17] px-2.5 py-0.5 font-mono text-[11px] text-slate-200">
                    <strong class="text-[#BEF264]">#{{ idx + 1 }}</strong>
                    <span class="truncate max-w-[210px]">{{ sp.sprintName }}</span>
                    <span class="text-slate-400">({{ sp.totalTasksCount }} entregables)</span>
                  </span>
                  <ArrowRight
                    v-if="idx < sprintsMeta.length - 1"
                    class="h-3.5 w-3.5 text-[#22D3EE] shrink-0"
                  />
                </template>
              </div>
            </div>

            <!-- Controles Superiores: Selector de Tema Activo + Botón 'Analizar Sprints Seleccionados' + Cerrar -->
            <div class="flex items-center gap-2.5 flex-wrap justify-end shrink-0">
              <!-- Selector compacto de Tema Visual Activo -->
              <div class="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] px-2.5 py-1.5">
                <Palette class="h-3.5 w-3.5 text-[#22D3EE] shrink-0" />
                <button
                  v-for="th in THEME_LIST"
                  :key="th.key"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold transition-all"
                  :class="
                    activeThemeKey === th.key
                      ? 'bg-white/15 text-white border border-white/25 shadow-sm'
                      : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
                  "
                  :title="`Tema visual: ${th.name}`"
                  @click="selectChartTheme(th.key)"
                >
                  <span
                    class="h-2.5 w-2.5 rounded-full shrink-0"
                    :style="{ backgroundColor: th.swatches[0] }"
                  />
                  <span class="hidden md:inline">{{ th.name }}</span>
                </button>
              </div>

              <!-- BOTÓN OBLIGATORIO SUPERIOR: 'Analizar Sprints Seleccionados' (Fase 1 Motor Local) -->
              <button
                type="button"
                :disabled="isAnalyzingWithAdvisor || isLoading || !summary?.isValidComparison"
                class="cursor-pointer inline-flex items-center justify-center gap-2 rounded-xl border border-transparent bg-[#BEF264] px-4 py-2.5 text-xs font-extrabold text-[#0B0F17] shadow-[0_0_20px_rgba(190,242,100,0.35)] transition-all duration-200 hover:bg-[#22D3EE] hover:shadow-[0_0_24px_rgba(34,211,238,0.6)] active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                @click="handleAnalyzeSelectedSprints()"
              >
                <Loader2 v-if="isAnalyzingWithAdvisor" class="h-4 w-4 animate-spin text-[#0B0F17]" />
                <Sparkles v-else class="h-4 w-4 stroke-[2.4] text-[#0B0F17]" />
                <span>
                  {{
                    isAnalyzingWithAdvisor
                      ? 'Analizando Sprints...'
                      : 'Analizar Sprints Seleccionados'
                  }}
                </span>
              </button>

              <button
                type="button"
                class="cursor-pointer inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-white/[0.05] text-slate-300 transition hover:bg-white/15 hover:text-white"
                title="Cerrar comparativa Multi-Sprint"
                @click="emit('close')"
              >
                <X class="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        <!-- ================================================================ -->
        <!-- CUERPO DESPLAZABLE (SOLO MÉTRICAS Y GRÁFICOS · CERO TAREAS)      -->
        <!-- ================================================================ -->
        <div class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          <!-- Estado de Carga -->
          <div
            v-if="isLoading"
            class="flex flex-col items-center justify-center py-20 space-y-3 rounded-2xl border border-white/10 bg-[#111827]/80"
          >
            <Loader2 class="h-8 w-8 animate-spin text-[#22D3EE]" />
            <p class="text-sm font-bold text-white">
              Calculando comparativa Multi-Sprint en segundo plano (Web Worker)...
            </p>
            <p class="text-xs font-mono text-slate-400">
              Consolidando los 7 KPIs Core, variaciones porcentuales y series gráficas
            </p>
          </div>

          <template v-else-if="summary?.isValidComparison">
            <!-- ============================================================== -->
            <!-- 1. PANEL SUPERIOR DEL MOTOR RECOMENDADOR LOCAL (FASE 1 PRE-IA) -->
            <!-- ============================================================== -->
            <section
              v-if="isAdvisorPanelExpanded"
              class="rounded-2xl border border-[#22D3EE]/45 bg-[#111827] p-5 shadow-[0_0_30px_rgba(34,211,238,0.12)] space-y-4"
            >
              <div class="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
                <div class="flex items-center gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#BEF264]/45 bg-[#BEF264]/15 text-[#BEF264]">
                    <Bot class="h-5 w-5" />
                  </div>
                  <div>
                    <div class="flex items-center gap-2 flex-wrap">
                      <h3 class="text-sm sm:text-base font-extrabold text-white">
                        Diagnóstico Analítico de Sprints Seleccionados
                      </h3>
                      <span class="rounded-full border border-[#22D3EE]/40 bg-[#22D3EE]/12 px-2.5 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]">
                        MOTOR LOCAL FASE 1 · LISTO PARA IA FASE 2
                      </span>
                    </div>
                    <p class="text-xs text-slate-400">
                      Basado en la densidad de columnas, variaciones Δ% y salud consolidada (sin exponer tareas individuales).
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  class="cursor-pointer rounded-lg border border-white/10 bg-[#0B0F17] p-1.5 text-slate-400 hover:text-white transition"
                  title="Ocultar diagnóstico"
                  @click="isAdvisorPanelExpanded = false"
                >
                  <X class="h-4 w-4" />
                </button>
              </div>

              <div v-if="isAnalyzingWithAdvisor" class="flex items-center gap-3 py-4 text-xs text-[#22D3EE] font-mono">
                <Loader2 class="h-4 w-4 animate-spin" />
                <span>Inspeccionando métricas consolidadas y variaciones entre los Sprints seleccionados...</span>
              </div>

              <div
                v-else-if="advisorError"
                class="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center gap-2"
              >
                <AlertTriangle class="h-4 w-4 shrink-0 text-rose-400" />
                <span>{{ advisorError }}</span>
              </div>

              <div v-else-if="advisorAnalysisResult" class="space-y-4">
                <!-- Viñetas de hallazgos consolidados -->
                <div class="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                  <div
                    v-for="(hl, hIdx) in advisorAnalysisResult.highlights"
                    :key="`adv-hl-${hIdx}`"
                    class="rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-xs text-slate-200 flex items-start gap-2 leading-relaxed"
                  >
                    <CheckCircle2 class="h-4 w-4 shrink-0 text-[#BEF264] mt-0.5" />
                    <span>{{ hl }}</span>
                  </div>
                </div>

                <!-- Recetas recomendadas para fijar directamente en la Comparativa Multi-Sprint -->
                <div
                  v-if="advisorAnalysisResult.suggestedRecipes?.length > 0"
                  class="space-y-2"
                >
                  <p class="text-xs font-mono uppercase tracking-wider text-slate-400 font-bold">
                    Métricas Recomendadas para Fijar Lado a Lado entre Sprints:
                  </p>
                  <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    <div
                      v-for="sug in advisorAnalysisResult.suggestedRecipes.slice(0, 3)"
                      :key="sug.id"
                      class="rounded-xl border border-white/10 bg-[#0B0F17] p-3.5 flex flex-col justify-between gap-3"
                    >
                      <div class="space-y-1">
                        <span class="inline-block rounded-md border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]">
                          {{ sug.badgeLabel || 'Cruce Recomendado' }}
                        </span>
                        <h4 class="text-xs font-bold text-white leading-snug">
                          {{ sug.title }}
                        </h4>
                        <p class="text-[11px] text-slate-400 leading-relaxed line-clamp-3">
                          {{ sug.rationale }}
                        </p>
                      </div>

                      <button
                        type="button"
                        class="cursor-pointer inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-mono font-bold transition"
                        :class="
                          recentlyPinnedIds.includes(sug.id)
                            ? 'border-[#BEF264]/50 bg-[#BEF264]/15 text-[#BEF264]'
                            : 'border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE] hover:bg-[#22D3EE] hover:text-[#0B0F17]'
                        "
                        @click="handlePinAdvisorRecipe(sug)"
                      >
                        <Check v-if="recentlyPinnedIds.includes(sug.id)" class="h-3.5 w-3.5" />
                        <Pin v-else class="h-3.5 w-3.5" />
                        <span>
                          {{
                            recentlyPinnedIds.includes(sug.id)
                              ? 'Fijada en Comparativa'
                              : sug.pinActionLabel || 'Fijar en Comparativa'
                          }}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                <!-- Consultas rápidas de seguimiento -->
                <div class="flex items-center gap-2 flex-wrap pt-1">
                  <span class="text-[11px] font-mono text-slate-400">Profundizar:</span>
                  <button
                    v-for="(qPrompt, qIdx) in advisorAnalysisResult.quickPrompts"
                    :key="`qp-${qIdx}`"
                    type="button"
                    class="cursor-pointer rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-1 text-[11px] text-slate-300 hover:border-[#BEF264]/60 hover:text-[#BEF264] transition"
                    @click="handleAnalyzeSelectedSprints(qPrompt)"
                  >
                    {{ qPrompt }}
                  </button>
                </div>
              </div>
            </section>

            <!-- ============================================================== -->
            <!-- 2. TARJETAS DE SÍNTESIS EJECUTIVA CONSOLIDADA                  -->
            <!-- ============================================================== -->
            <section class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div class="rounded-2xl border border-white/10 bg-[#111827] p-4">
                <p class="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  Avance Oficial Promedio
                </p>
                <div class="mt-1.5 flex items-baseline justify-between gap-2">
                  <strong class="font-mono text-2xl font-black text-[#BEF264]">
                    {{ formatScalarValue(summary.executiveSummary?.coreAverages?.kpi01GeneralProgress, '%') }}
                  </strong>
                  <span class="text-[11px] font-mono text-slate-400">
                    {{ summary.executiveSummary?.totals?.totalTasksEvaluated || 0 }} entregables
                  </span>
                </div>
              </div>

              <div class="rounded-2xl border border-white/10 bg-[#111827] p-4">
                <p class="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  Recta Final Consolidada
                </p>
                <div class="mt-1.5 flex items-baseline justify-between gap-2">
                  <strong class="font-mono text-2xl font-black text-[#22D3EE]">
                    {{ formatScalarValue(summary.executiveSummary?.coreAverages?.kpi02ReadyToDeliver, '%') }}
                  </strong>
                  <span class="text-[11px] font-mono text-slate-400">
                    {{ summary.executiveSummary?.totals?.totalCompletedTasks || 0 }} aprobadas
                  </span>
                </div>
              </div>

              <div class="rounded-2xl border border-white/10 bg-[#111827] p-4">
                <p class="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  Espera Media Post-DEV
                </p>
                <div class="mt-1.5 flex items-baseline justify-between gap-2">
                  <strong class="font-mono text-2xl font-black text-white">
                    {{ formatScalarValue(summary.executiveSummary?.coreAverages?.kpi03PostDevWaitDays, 'días') }}
                  </strong>
                  <span class="text-[11px] font-mono text-slate-400">
                    Revisión / PR / QA
                  </span>
                </div>
              </div>

              <div class="rounded-2xl border border-white/10 bg-[#111827] p-4">
                <p class="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  Bugs Consolidados y Resolución
                </p>
                <div class="mt-1.5 flex items-baseline justify-between gap-2">
                  <strong class="font-mono text-2xl font-black text-emerald-300">
                    {{ formatScalarValue(summary.executiveSummary?.coreAverages?.kpi07BugResolutionRate, '%') }}
                  </strong>
                  <span class="text-[11px] font-mono text-slate-400">
                    {{ summary.executiveSummary?.totals?.totalBugsReported || 0 }} reportados
                  </span>
                </div>
              </div>
            </section>

            <!-- ============================================================== -->
            <!-- 3. GRÁFICAS INTERACTIVAS ('Barras | Área | Torta') REACTIVAS   -->
            <!-- ============================================================== -->
            <section class="rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
              <div class="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-white/10 pb-3.5">
                <div>
                  <h3 class="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                    <span>Visualización Comparativa Multi-Sprint</span>
                    <span class="rounded-md border border-white/10 bg-[#0B0F17] px-2 py-0.5 text-[10px] font-mono text-slate-300">
                      Tema: {{ activeTheme.name }}
                    </span>
                  </h3>
                  <p class="text-xs text-slate-400 mt-0.5">
                    Alterna en tiempo real entre Barras, Área de evolución y Torta consolidada.
                  </p>
                </div>

                <!-- Selector de Modalidad Gráfica: Barras | Área | Torta -->
                <div class="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] p-1 self-start md:self-auto">
                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all"
                    :class="
                      activeChartType === 'bars'
                        ? 'bg-[#BEF264] text-[#0B0F17] shadow-[0_0_12px_rgba(190,242,100,0.3)]'
                        : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                    "
                    @click="activeChartType = 'bars'"
                  >
                    <BarChart3 class="h-3.5 w-3.5" />
                    <span>Barras</span>
                  </button>

                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all"
                    :class="
                      activeChartType === 'area'
                        ? 'bg-[#22D3EE] text-[#0B0F17] shadow-[0_0_12px_rgba(34,211,238,0.35)]'
                        : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                    "
                    @click="activeChartType = 'area'"
                  >
                    <Activity class="h-3.5 w-3.5" />
                    <span>Área</span>
                  </button>

                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all"
                    :class="
                      activeChartType === 'doughnut'
                        ? 'bg-[#BEF264] text-[#0B0F17] shadow-[0_0_12px_rgba(190,242,100,0.3)]'
                        : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                    "
                    @click="activeChartType = 'doughnut'"
                  >
                    <PieChart class="h-3.5 w-3.5" />
                    <span>Torta</span>
                  </button>
                </div>
              </div>

              <!-- Toggles interactivos de series para Barras -->
              <div
                v-if="activeChartType === 'bars'"
                class="flex items-center gap-2 flex-wrap"
              >
                <span class="text-[11px] font-mono text-slate-400">Series activas:</span>
                <button
                  v-for="(serie, sIdx) in barSeriesMeta"
                  :key="`bar-toggle-${sIdx}`"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-mono font-semibold transition"
                  :class="
                    hiddenBarDatasetIndexes.includes(sIdx)
                      ? 'border-white/10 bg-[#0B0F17]/60 text-slate-500 line-through'
                      : 'border-white/15 bg-[#0B0F17] text-slate-100'
                  "
                  @click="toggleBarDatasetIndex(sIdx)"
                >
                  <span
                    class="h-2.5 w-2.5 rounded-full shrink-0"
                    :style="{ backgroundColor: serie.color }"
                  />
                  <span>{{ serie.label }}</span>
                </button>
              </div>

              <!-- Sub-selector para Torta (Estado vs Categoría Agile) -->
              <div
                v-if="activeChartType === 'doughnut'"
                class="flex items-center gap-2 flex-wrap"
              >
                <span class="text-[11px] font-mono text-slate-400">Agrupación consolidada:</span>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg border px-3 py-1 text-xs font-semibold transition"
                  :class="
                    activeDoughnutVariant === 'status'
                      ? 'border-[#22D3EE] bg-[#22D3EE]/15 text-[#22D3EE]'
                      : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white'
                  "
                  @click="activeDoughnutVariant = 'status'"
                >
                  Por Estado Oficial ClickUp
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg border px-3 py-1 text-xs font-semibold transition"
                  :class="
                    activeDoughnutVariant === 'agileWorkType'
                      ? 'border-[#BEF264] bg-[#BEF264]/15 text-[#BEF264]'
                      : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white'
                  "
                  @click="activeDoughnutVariant = 'agileWorkType'"
                >
                  Por Categoría Agile (HU / Épica / Tarea / Bug)
                </button>
              </div>

              <!-- Lienzo Apache ECharts (instancia única con transición universal) -->
              <div
                class="grid grid-cols-1 gap-5 items-center rounded-xl border border-white/5 bg-[#0B0F17] p-3.5"
                :class="activeChartType === 'doughnut' ? 'lg:grid-cols-12 p-4' : ''"
              >
                <div
                  :class="activeChartType === 'doughnut' ? 'lg:col-span-5' : ''"
                  class="w-full"
                >
                  <EpicEChart
                    :height="activeChartType === 'doughnut' ? 260 : 310"
                    :option="comparisonChartOption"
                  />
                </div>
                <div
                  v-if="activeChartType === 'doughnut'"
                  class="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                >
                  <div
                    v-for="(slice, slIdx) in doughnutBreakdownItems"
                    :key="`slice-${slIdx}`"
                    class="rounded-xl border border-white/10 bg-[#111827] px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div class="flex items-center gap-2.5 min-w-0">
                      <span
                        class="h-3 w-3 rounded-full shrink-0"
                        :style="{ backgroundColor: slice.color }"
                      />
                      <span class="text-xs font-semibold text-slate-200 truncate">
                        {{ slice.label }}
                      </span>
                    </div>
                    <div class="text-right font-mono shrink-0">
                      <span class="text-xs font-bold text-white">{{ slice.pct }}%</span>
                      <span class="block text-[10px] text-slate-400">
                        {{ slice.count }} entregables
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <!-- ============================================================== -->
            <!-- 4. COMPARATIVA LADO A LADO DE LOS 7 KPIs CORE + VARIACIONES Δ% -->
            <!-- ============================================================== -->
            <section class="rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div>
                  <h3 class="text-sm sm:text-base font-extrabold text-white">
                    Comparativa Lado a Lado · Los 7 KPIs Oficiales del Sprint
                  </h3>
                  <p class="text-xs text-slate-400 mt-0.5">
                    Contraste directo entre los {{ sprintsMeta.length }} Sprints seleccionados con media consolidada y variación neta Δ% del primer al último ciclo.
                  </p>
                </div>
                <span class="text-[11px] font-mono text-slate-400">
                  Cero tareas individuales · Solo indicadores agregados
                </span>
              </div>

              <div class="space-y-3">
                <article
                  v-for="kpi in core7KpisRows"
                  :key="kpi.key"
                  class="rounded-xl border border-white/10 bg-[#0B0F17] p-4 transition hover:border-white/20"
                >
                  <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <!-- Identidad del KPI -->
                    <div class="lg:w-[290px] shrink-0 space-y-1">
                      <div class="flex items-center gap-2">
                        <span
                          class="rounded-md px-2 py-0.5 text-[10px] font-mono font-extrabold text-[#0B0F17]"
                          :style="{ backgroundColor: kpi.accentColor }"
                        >
                          {{ kpi.code }}
                        </span>
                        <h4 class="text-xs sm:text-sm font-bold text-white leading-snug">
                          {{ kpi.shortTitle }}
                        </h4>
                      </div>
                      <p class="text-[11px] text-slate-400 leading-relaxed">
                        {{ kpi.subtitle }}
                      </p>
                    </div>

                    <!-- Valores Lado a Lado por cada Sprint Seleccionado -->
                    <div class="flex-1 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                      <div
                        v-for="(spVal, idx) in kpi.valuesBySprint"
                        :key="`${kpi.key}-${spVal.sprintId}`"
                        class="rounded-lg border border-white/10 bg-[#111827]/90 px-3 py-2 flex flex-col justify-between gap-1"
                      >
                        <div class="flex items-center justify-between gap-1.5">
                          <span
                            class="text-[10px] font-mono text-slate-400 truncate"
                            :title="spVal.sprintName"
                          >
                            #{{ idx + 1 }} · {{ spVal.sprintName }}
                          </span>
                          <span
                            v-if="spVal.stepDelta && spVal.stepDelta.percentageVariation !== null"
                            class="text-[10px] font-mono font-bold shrink-0"
                            :class="
                              spVal.stepDelta.trendSemantic === 'POSITIVE'
                                ? 'text-[#BEF264]'
                                : spVal.stepDelta.trendSemantic === 'NEGATIVE'
                                  ? 'text-rose-400'
                                  : 'text-slate-400'
                            "
                            :title="'Variación respecto al Sprint inmediato anterior'"
                          >
                            {{
                              Number(spVal.stepDelta.percentageVariation) > 0
                                ? `+${spVal.stepDelta.percentageVariation}%`
                                : `${spVal.stepDelta.percentageVariation}%`
                            }}
                          </span>
                        </div>

                        <div class="flex items-baseline justify-between gap-2">
                          <strong class="font-mono text-base font-extrabold text-white">
                            {{ formatScalarValue(spVal.value, kpi.unit) }}
                          </strong>
                          <span
                            v-if="spVal.webHoursBadge"
                            class="inline-flex items-center gap-1 rounded border border-[#22D3EE]/40 bg-[#22D3EE]/10 px-1.5 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]"
                            title="Horas consolidadas App Web"
                          >
                            <Clock class="h-2.5 w-2.5" />
                            {{ spVal.webHoursBadge }}
                          </span>
                          <span
                            v-else-if="spVal.bugsExtraLabel"
                            class="text-[10px] font-mono text-slate-400 truncate"
                          >
                            {{ spVal.bugsExtraLabel }}
                          </span>
                        </div>
                      </div>
                    </div>

                    <!-- Promedio Consolidado + Variación Neta Δ% -->
                    <div class="flex items-center justify-between lg:justify-end gap-3 lg:w-[220px] shrink-0 border-t lg:border-t-0 border-white/10 pt-2.5 lg:pt-0">
                      <div class="text-left lg:text-right">
                        <span class="block text-[10px] font-mono uppercase text-slate-400">
                          Promedio
                        </span>
                        <strong class="font-mono text-sm font-extrabold text-slate-100">
                          {{ formatScalarValue(kpi.average, kpi.unit) }}
                        </strong>
                      </div>

                      <div class="text-right">
                        <span class="block text-[10px] font-mono uppercase text-slate-400 mb-0.5">
                          Variación Δ%
                        </span>
                        <span
                          class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-xs font-extrabold"
                          :class="formatVariationBadge(kpi.netVariation).classes"
                        >
                          <ArrowUpRight
                            v-if="formatVariationBadge(kpi.netVariation).direction === 'UP'"
                            class="h-3.5 w-3.5"
                          />
                          <ArrowDownRight
                            v-else-if="formatVariationBadge(kpi.netVariation).direction === 'DOWN'"
                            class="h-3.5 w-3.5"
                          />
                          <Minus v-else class="h-3.5 w-3.5" />
                          <span>{{ formatVariationBadge(kpi.netVariation).text }}</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              </div>
            </section>

            <!-- ============================================================== -->
            <!-- 5. MÉTRICAS PERSONALIZADAS FIJADAS GLOBALMENTE (`isPinnedGlobal`)-->
            <!-- ============================================================== -->
            <section class="rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div class="flex items-center gap-2.5">
                  <Pin class="h-4 w-4 text-[#22D3EE]" />
                  <div>
                    <h3 class="text-sm sm:text-base font-extrabold text-white">
                      Métricas Fijadas Globales ({{ pinnedMetricsRows.length }})
                    </h3>
                    <p class="text-xs text-slate-400">
                      Cruces dinámicos anclados globalmente evaluados sobre cada uno de los Sprints comparados.
                    </p>
                  </div>
                </div>

                <button
                  v-if="!isAdvisorPanelExpanded"
                  type="button"
                  class="cursor-pointer self-start sm:self-auto inline-flex items-center gap-1.5 rounded-xl border border-[#22D3EE]/40 bg-[#22D3EE]/10 px-3 py-1.5 text-xs font-mono font-bold text-[#22D3EE] hover:bg-[#22D3EE] hover:text-[#0B0F17] transition"
                  @click="handleAnalyzeSelectedSprints()"
                >
                  <Sparkles class="h-3.5 w-3.5" />
                  <span>Sugerir métricas para fijar</span>
                </button>
              </div>

              <div v-if="pinnedMetricsRows.length > 0" class="space-y-3">
                <article
                  v-for="pinned in pinnedMetricsRows"
                  :key="pinned.recipeId"
                  class="rounded-xl border border-[#22D3EE]/25 bg-[#0B0F17] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div class="lg:w-[280px] shrink-0 space-y-1">
                    <div class="flex items-center gap-2">
                      <span class="rounded-md border border-[#22D3EE]/40 bg-[#22D3EE]/12 px-2 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]">
                        FIJADA
                      </span>
                      <h4 class="text-xs sm:text-sm font-bold text-white truncate" :title="pinned.name">
                        {{ pinned.name }}
                      </h4>
                    </div>
                    <p class="text-[11px] font-mono text-slate-400">
                      Dimensión: {{ pinned.dimensionField }} · {{ pinned.aggregationType }}
                    </p>
                  </div>

                  <div class="flex-1 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                    <div
                      v-for="(pVal, idx) in pinned.valuesBySprint"
                      :key="`${pinned.recipeId}-${pVal.sprintId}`"
                      class="rounded-lg border border-white/10 bg-[#111827]/90 px-3 py-2"
                    >
                      <span class="block text-[10px] font-mono text-slate-400 truncate">
                        #{{ idx + 1 }} · {{ pVal.sprintName }}
                      </span>
                      <strong class="font-mono text-base font-extrabold text-white">
                        {{ formatScalarValue(pVal.value, pinned.unitType) }}
                      </strong>
                    </div>
                  </div>

                  <div class="flex items-center justify-between lg:justify-end gap-3 lg:w-[240px] shrink-0 border-t lg:border-t-0 border-white/10 pt-2.5 lg:pt-0">
                    <div class="text-left lg:text-right">
                      <span class="block text-[10px] font-mono uppercase text-slate-400">
                        Promedio
                      </span>
                      <strong class="font-mono text-sm font-extrabold text-slate-100">
                        {{ formatScalarValue(pinned.averageValue, pinned.unitType) }}
                      </strong>
                    </div>

                    <span
                      class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-xs font-extrabold"
                      :class="formatVariationBadge(pinned.netVariation).classes"
                    >
                      {{ formatVariationBadge(pinned.netVariation).text }}
                    </span>

                    <button
                      type="button"
                      class="cursor-pointer rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-300 transition"
                      title="Desanclar métrica global"
                      @click="handleUnpinGlobalMetric(pinned.recipeId)"
                    >
                      <PinOff class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </article>
              </div>

              <div
                v-else
                class="rounded-xl border border-dashed border-white/15 bg-[#0B0F17] p-5 text-center space-y-1.5"
              >
                <p class="text-xs font-semibold text-slate-200">
                  Aún no hay métricas personalizadas fijadas globalmente en el portafolio.
                </p>
                <p class="text-[11px] text-slate-400">
                  Pulsa <strong class="text-[#BEF264]">«Analizar Sprints Seleccionados»</strong> arriba para fijar en 1 clic cruces recomendados por el motor local, o ancla cualquier receta desde el Constructor Dinámico.
                </p>
              </div>
            </section>
          </template>

          <!-- Salvaguarda si hay menos de 2 Sprints válidos -->
          <div
            v-else
            class="rounded-2xl border border-amber-400/35 bg-[#111827] p-10 text-center space-y-2"
          >
            <AlertTriangle class="h-7 w-7 mx-auto text-amber-400" />
            <h3 class="text-base font-bold text-white">
              Selecciona al menos 2 Sprints para comparar
            </h3>
            <p class="text-xs text-slate-400 max-w-md mx-auto">
              Marca la opción «Seleccionar para comparar» en 2 o más tarjetas de Sprint dentro del portafolio para generar el Resumen Ejecutivo Multi-Sprint.
            </p>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- PIE DE MODAL                                                     -->
        <!-- ================================================================ -->
        <footer class="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-white/10 bg-[#111827] px-5 py-3.5 text-xs">
          <div class="flex items-center gap-2 text-slate-400 font-mono">
            <span>Vista Ejecutiva Multi-Sprint · Solo métricas agregadas y gráficas (sin listados de tareas ClickUp)</span>
          </div>

          <div class="flex items-center justify-end gap-2.5">
            <button
              type="button"
              :disabled="isLoading"
              class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0B0F17] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:border-[#22D3EE] hover:text-[#22D3EE] transition disabled:opacity-40"
              @click="emit('refresh-comparison')"
            >
              <RefreshCw class="h-3.5 w-3.5" />
              <span>Recalcular</span>
            </button>

            <button
              type="button"
              class="cursor-pointer rounded-xl bg-[#BEF264] px-5 py-2 text-xs font-extrabold text-[#0B0F17] hover:bg-[#22D3EE] transition"
              @click="emit('close')"
            >
              Cerrar Comparativa
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
