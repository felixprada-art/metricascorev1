<script setup>
/**
 * ============================================================================
 * Componente: DynamicCrossMetricBuilder.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Constructor Dinámico de Cruces Multidimensionales de ClickUp para la
 *   Pestaña 2 ("Creación de Nuevas Métricas (Cruces ClickUp)").
 *
 *   Capacidades Principales:
 *   1. Catálogo Visual de Campos separado por grupo (`groupedFieldsForUi`):
 *      - Campos de Fecha (`DATE`)
 *      - Campos de Estado y Categoría (`STATUS_AND_CATEGORY`) con comparador
 *        interactivo de estados/categorías específicas (`compareValues`)
 *      - Campos Numéricos y Tiempo (`NUMERIC`, ocultando estrictamente las
 *        columnas horarias fuera de `App Web`)
 *      - Campos de Usuarios (`USER`)
 *      - Etiquetas / Squads (`TAGS`)
 *      - Campos Nuevos detectados en el CSV (`NEW_CUSTOM`)
 *   2. Selector propio de modalidad gráfica (`Barras | Área | Torta`) con
 *      curvas suaves, filtro SVG `<feGaussianBlur>` de Glow Neón, temas
 *      reactivos libres de morados y sombreado tipo filtro en leyenda (`100%`
 *      serie activa vs `25%` resto).
 *   3. Acciones directas conectadas a `useDynamicMetricsStore` y Web Worker:
 *      - `+ Crear y Pintar en el Sprint` (`isPinnedGlobal: false`)
 *      - `Fijar como Métrica Global` (`isPinnedGlobal: true`)
 * ============================================================================
 */

import {
  ref,
  reactive,
  computed,
  watch,
  onMounted,
  onBeforeUnmount,
  defineAsyncComponent
} from 'vue'
import {
  Calendar,
  Layers,
  Hash,
  Users,
  Tag,
  Sparkles,
  Plus,
  Pin,
  PinOff,
  Play,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  RotateCcw,
  BarChart3,
  TrendingUp,
  PieChart,
  Filter
} from 'lucide-vue-next'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import {
  CHART_THEME_LIST,
  CHART_THEME_STORAGE_KEY,
  DEFAULT_THEME_KEY
} from '../charts/chartThemes.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import {
  UI_FIELD_GROUPS,
  UI_FIELD_GROUP_LABELS
} from '../../infrastructure/csv/DynamicSchemaProfiler.js'
import {
  AGGREGATION_TYPES,
  CHART_TYPES,
  FILTER_OPERATORS
} from '../../domain/recipes/CustomMetricRecipe.js'
import {
  EXCLUDED_DOMAIN_COLUMNS,
  WEB_EXCLUSIVE_TIME_COLUMNS,
  isAppWebSquad
} from '../../domain/schema/clickupSchemaConstants.js'

const apexchart = defineAsyncComponent(() => import('vue3-apexcharts'))

const props = defineProps({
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

const emit = defineEmits([
  'metric-created',
  'switch-to-bento',
  'open-advisor'
])

const schemaStore = useSchemaCatalogStore()
const metricsStore = useDynamicMetricsStore()

// ============================================================================
// 1. TEMAS VISUALES REACTIVOS SIN TONOS MORADOS + UTILIDAD SOMBREADO FILTRO
// ============================================================================
const THEME_STORAGE_KEY = CHART_THEME_STORAGE_KEY

const BUILDER_THEMES = Object.freeze(
  Object.fromEntries(CHART_THEME_LIST.map((t) => [t.key, t.palette]))
)

const activeThemeKey = ref(DEFAULT_THEME_KEY)

function syncStoredTheme() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY)
    if (raw && BUILDER_THEMES[raw]) {
      activeThemeKey.value = raw
    }
  } catch {}
}

function handleExternalThemeEvent(event) {
  const nextKey = event?.detail?.themeKey
  if (nextKey && BUILDER_THEMES[nextKey]) {
    activeThemeKey.value = nextKey
  } else {
    syncStoredTheme()
  }
}

onMounted(() => {
  syncStoredTheme()
  if (typeof window !== 'undefined') {
    window.addEventListener('epic-charts-theme-change', handleExternalThemeEvent)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('epic-charts-theme-change', handleExternalThemeEvent)
  }
})

const activePalette = computed(
  () => BUILDER_THEMES[activeThemeKey.value] || BUILDER_THEMES[DEFAULT_THEME_KEY]
)

function hexToRgba(hex, alpha = 1) {
  const clean = String(hex || '#22D3EE').replace('#', '').trim()
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.slice(0, 6)
  const num = parseInt(full, 16)
  if (Number.isNaN(num)) return `rgba(34, 211, 238, ${alpha})`
  const r = (num >> 16) & 255
  const g = (num >> 8) & 255
  const b = num & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

// ============================================================================
// 2. CATÁLOGO VISUAL DE CAMPOS POR GRUPO (`groupedFieldsForUi`)
// ============================================================================
const WEB_TIME_LOWER_SET = new Set(
  [
    ...WEB_EXCLUSIVE_TIME_COLUMNS,
    'time logged',
    'time logged rolled up',
    'time spent',
    'time estimated',
    'timeloggedminutes',
    'effectivetimeloggedminutes'
  ].map((col) => col.toLowerCase())
)

const EXCLUDED_LOWER_SET = new Set(
  [...EXCLUDED_DOMAIN_COLUMNS, 'due date', 'due date text'].map((col) => col.toLowerCase())
)

const effectiveIsWebSquad = computed(() =>
  Boolean(
    props.isWebSquad ||
      isAppWebSquad({
        squadId: props.squadId,
        squadName: props.squadLabel
      })
  )
)

const GROUP_VISUAL_META = Object.freeze([
  {
    key: UI_FIELD_GROUPS.DATE,
    title: 'Campos de Fecha',
    subtitle: 'Inicio, Fin DES, Cierre y Creación (sin Due Date)',
    icon: Calendar,
    accentText: 'text-[#22D3EE]',
    accentBorder: 'border-[#22D3EE]/35',
    accentBg: 'bg-[#22D3EE]/10'
  },
  {
    key: UI_FIELD_GROUPS.STATUS_AND_CATEGORY,
    title: 'Campos de Estado y Categoría',
    subtitle: 'Permite comparar estados específicos cara a cara',
    icon: Layers,
    accentText: 'text-[#BEF264]',
    accentBorder: 'border-[#BEF264]/35',
    accentBg: 'bg-[#BEF264]/10'
  },
  {
    key: UI_FIELD_GROUPS.NUMERIC,
    title: 'Campos Numéricos y Tiempo',
    subtitle: 'Puntos, conteos y horas (horas solo en App Web)',
    icon: Hash,
    accentText: 'text-sky-300',
    accentBorder: 'border-sky-400/35',
    accentBg: 'bg-sky-400/10'
  },
  {
    key: UI_FIELD_GROUPS.USER,
    title: 'Campos de Usuarios',
    subtitle: 'Assignee, Aprobador MR y Creador del ticket',
    icon: Users,
    accentText: 'text-emerald-300',
    accentBorder: 'border-emerald-400/35',
    accentBg: 'bg-emerald-400/10'
  },
  {
    key: UI_FIELD_GROUPS.TAGS,
    title: 'Etiquetas / Squads',
    subtitle: 'Plataformas, etiquetas QA, versiones y squads',
    icon: Tag,
    accentText: 'text-amber-300',
    accentBorder: 'border-amber-400/35',
    accentBg: 'bg-amber-400/10'
  },
  {
    key: UI_FIELD_GROUPS.NEW_CUSTOM,
    title: 'Campos Nuevos del CSV',
    subtitle: 'Columnas personalizadas detectadas automáticamente',
    icon: Sparkles,
    accentText: 'text-[#BEF264]',
    accentBorder: 'border-[#BEF264]/45',
    accentBg: 'bg-[#BEF264]/12'
  }
])

function sanitizeGroupFieldEntries(rawList = []) {
  if (!Array.isArray(rawList)) return []
  return rawList.filter((entry) => {
    const colName = String(entry?.columnName || entry || '').trim()
    if (!colName) return false
    const low = colName.toLowerCase()
    if (EXCLUDED_LOWER_SET.has(low)) return false
    if (!effectiveIsWebSquad.value && WEB_TIME_LOWER_SET.has(low)) return false
    return true
  })
}

const visualFieldGroups = computed(() => {
  const grouped = schemaStore.groupedFieldsForUi || {}

  return GROUP_VISUAL_META.map((meta) => {
    const rawItems = sanitizeGroupFieldEntries(grouped[meta.key] || [])
    const normalizedItems = rawItems.map((item) => {
      const columnName = String(item?.columnName || item).trim()
      const fillRatePercent = Number(item?.fillRatePercent ?? 0)
      const isEmptyInCsv =
        item?.availabilityStatus === 'SIN_DATOS_CSV' || Boolean(item?.isEmptyInCsv)
      const uniqueValues = Array.isArray(item?.uniqueValues) ? item.uniqueValues : []
      return {
        columnName,
        uiFieldGroup: meta.key,
        groupLabel: UI_FIELD_GROUP_LABELS[meta.key] || meta.title,
        fillRatePercent,
        isEmptyInCsv,
        uniqueCount: Number(item?.uniqueCount ?? uniqueValues.length),
        uniqueValues,
        isNewCustomColumn: Boolean(item?.isNewCustomColumn || meta.key === UI_FIELD_GROUPS.NEW_CUSTOM)
      }
    })

    return {
      ...meta,
      fields: normalizedItems,
      populatedFieldsCount: normalizedItems.filter((f) => !f.isEmptyInCsv).length
    }
  })
})

const flatAllFields = computed(() =>
  visualFieldGroups.value.flatMap((g) => g.fields)
)

const dateFieldEntries = computed(
  () =>
    visualFieldGroups.value.find((g) => g.key === UI_FIELD_GROUPS.DATE)?.fields || []
)

const numericFieldEntries = computed(
  () =>
    visualFieldGroups.value.find((g) => g.key === UI_FIELD_GROUPS.NUMERIC)?.fields || []
)

const fieldEntryMap = computed(() => {
  const map = new Map()
  for (const field of flatAllFields.value) {
    map.set(field.columnName, field)
  }
  return map
})

// ============================================================================
// 3. ESTADO DEL FORMULARIO DE CRUCES + ASIGNACIÓN RÁPIDA EN 1 CLIC
// ============================================================================
const activeClickSlot = ref('primary') // 'primary' | 'secondary' | 'target'

const CLICK_SLOT_OPTIONS = Object.freeze([
  { key: 'primary', label: 'Paso 1: Dimensión Principal' },
  { key: 'secondary', label: 'Paso 2: Cruzar con' },
  { key: 'target', label: 'Paso 3: Métrica / Fechas' }
])

const CHART_MODALITY_OPTIONS = Object.freeze([
  { type: CHART_TYPES.BAR, label: 'Barras', icon: BarChart3 },
  { type: CHART_TYPES.AREA, label: 'Área', icon: TrendingUp },
  { type: CHART_TYPES.DOUGHNUT, label: 'Torta', icon: PieChart }
])

const AGGREGATION_SELECT_OPTIONS = Object.freeze([
  { value: AGGREGATION_TYPES.COUNT, label: 'Conteo de Tareas (Cant.)' },
  { value: AGGREGATION_TYPES.PERCENTAGE, label: 'Porcentaje del Sprint (%)' },
  { value: AGGREGATION_TYPES.DAYS_DIFF, label: 'Días Promedio entre 2 Fechas' },
  { value: AGGREGATION_TYPES.AVG, label: 'Promedio Numérico (Media)' },
  { value: AGGREGATION_TYPES.SUM, label: 'Suma Acumulada' },
  { value: AGGREGATION_TYPES.MEDIAN, label: 'Mediana Estadística' }
])

const FILTER_OPERATOR_OPTIONS = Object.freeze([
  { value: FILTER_OPERATORS.EQUALS, label: 'Igual a (=)' },
  { value: FILTER_OPERATORS.NOT_EQUALS, label: 'Distinto de (≠)' },
  { value: FILTER_OPERATORS.CONTAINS, label: 'Contiene texto' },
  { value: FILTER_OPERATORS.IN, label: 'En lista (a, b)' },
  { value: FILTER_OPERATORS.IS_NOT_EMPTY, label: 'Con dato en CSV' },
  { value: FILTER_OPERATORS.IS_EMPTY, label: 'Vacío en CSV' }
])

const recipeForm = reactive({
  name: 'Estado vs Responsable',
  description: '',
  dimensionField: 'Status',
  secondaryDimensionField: '',
  aggregationType: AGGREGATION_TYPES.COUNT,
  metricTargetField: '',
  startDateField: 'Start Date',
  endDateField: 'Fecha de Fin (DES) (date)',
  compareValues: [],
  preferredChartType: CHART_TYPES.BAR,
  filterCriteria: []
})

const isAutoTitleDirty = ref(false)
const isPreviewLoading = ref(false)
const savingMode = ref('') // '' | 'sprint' | 'global'
const builderFeedback = ref({ type: '', text: '' })

function buildSuggestedMetricTitle() {
  const dim1 = recipeForm.dimensionField || 'Status'
  const dim2 = recipeForm.secondaryDimensionField
  if (recipeForm.compareValues.length >= 2) {
    return `Comparativa ${dim1}: ${recipeForm.compareValues.slice(0, 2).join(' vs ')}${
      recipeForm.compareValues.length > 2 ? ` (+${recipeForm.compareValues.length - 2})` : ''
    }`
  }
  if (recipeForm.aggregationType === AGGREGATION_TYPES.DAYS_DIFF) {
    return `Días (${recipeForm.startDateField || 'Inicio'} → ${recipeForm.endDateField || 'Fin'}) por ${dim1}`
  }
  if (dim2) {
    return `Cruce ${dim1} × ${dim2}`
  }
  if (recipeForm.aggregationType === AGGREGATION_TYPES.PERCENTAGE) {
    return `% Distribución por ${dim1}`
  }
  return `Métrica por ${dim1}`
}

function maybeSyncAutoTitle() {
  if (!isAutoTitleDirty.value) {
    recipeForm.name = buildSuggestedMetricTitle()
  }
}

function handleFieldChipClick(field) {
  if (!field?.columnName) return
  const col = field.columnName

  if (activeClickSlot.value === 'secondary') {
    recipeForm.secondaryDimensionField =
      recipeForm.secondaryDimensionField === col ? '' : col
    maybeSyncAutoTitle()
    triggerLivePreview()
    return
  }

  if (activeClickSlot.value === 'target') {
    if (field.uiFieldGroup === UI_FIELD_GROUPS.DATE) {
      if (!recipeForm.startDateField || recipeForm.startDateField === col) {
        recipeForm.startDateField = col
      } else {
        recipeForm.endDateField = col
      }
      recipeForm.aggregationType = AGGREGATION_TYPES.DAYS_DIFF
    } else if (field.uiFieldGroup === UI_FIELD_GROUPS.NUMERIC) {
      recipeForm.metricTargetField = col
      if (
        recipeForm.aggregationType === AGGREGATION_TYPES.COUNT ||
        recipeForm.aggregationType === AGGREGATION_TYPES.PERCENTAGE ||
        recipeForm.aggregationType === AGGREGATION_TYPES.DAYS_DIFF
      ) {
        recipeForm.aggregationType = AGGREGATION_TYPES.SUM
      }
    } else {
      recipeForm.dimensionField = col
      recipeForm.compareValues = []
    }
    maybeSyncAutoTitle()
    triggerLivePreview()
    return
  }

  // Slot primario ('primary')
  if (recipeForm.dimensionField !== col) {
    recipeForm.dimensionField = col
    recipeForm.compareValues = []
    if (recipeForm.secondaryDimensionField === col) {
      recipeForm.secondaryDimensionField = ''
    }
  }
  maybeSyncAutoTitle()
  triggerLivePreview()
}

function isFieldSelectedInForm(columnName) {
  return (
    recipeForm.dimensionField === columnName ||
    recipeForm.secondaryDimensionField === columnName ||
    (recipeForm.aggregationType === AGGREGATION_TYPES.DAYS_DIFF &&
      (recipeForm.startDateField === columnName || recipeForm.endDateField === columnName)) ||
    (['avg', 'sum', 'median'].includes(recipeForm.aggregationType) &&
      recipeForm.metricTargetField === columnName)
  )
}

function resolveFieldRoleBadge(columnName) {
  if (recipeForm.dimensionField === columnName) return 'Eje X'
  if (recipeForm.secondaryDimensionField === columnName) return '2D'
  if (
    recipeForm.aggregationType === AGGREGATION_TYPES.DAYS_DIFF &&
    recipeForm.startDateField === columnName
  ) {
    return 'Inicio'
  }
  if (
    recipeForm.aggregationType === AGGREGATION_TYPES.DAYS_DIFF &&
    recipeForm.endDateField === columnName
  ) {
    return 'Fin'
  }
  if (
    ['avg', 'sum', 'median'].includes(recipeForm.aggregationType) &&
    recipeForm.metricTargetField === columnName
  ) {
    return 'Valor'
  }
  return ''
}

// ============================================================================
// 4. COMPARADOR DIRECTO DE ESTADOS Y VALORES ESPECÍFICOS (`compareValues`)
// ============================================================================
const dimensionUniqueValues = computed(() => {
  const entry = fieldEntryMap.value.get(recipeForm.dimensionField)
  if (entry?.uniqueValues?.length) {
    return entry.uniqueValues.slice(0, 18)
  }

  // Respaldo rápido desde prunedRows cuando aún no hay catálogo poblado
  const rows = Array.isArray(schemaStore.prunedRows) ? schemaStore.prunedRows : []
  const seen = new Set()
  const result = []
  for (const r of rows) {
    const raw = r?.[recipeForm.dimensionField]
    if (raw === null || raw === undefined) continue
    const clean = String(raw).replace(/[\[\]"']/g, '').trim()
    if (!clean || clean === '-') continue
    if (!seen.has(clean)) {
      seen.add(clean)
      result.push(clean)
      if (result.length >= 18) break
    }
  }
  return result
})

function toggleCompareStateValue(val) {
  const current = recipeForm.compareValues
  if (current.includes(val)) {
    recipeForm.compareValues = current.filter((v) => v !== val)
  } else {
    recipeForm.compareValues = [...current, val]
  }
  maybeSyncAutoTitle()
  triggerLivePreview()
}

function clearCompareValues() {
  recipeForm.compareValues = []
  maybeSyncAutoTitle()
  triggerLivePreview()
}

// ============================================================================
// 5. FILTROS CONDICIONALES (`filterCriteria`)
// ============================================================================
function addFilterRow() {
  const defaultField = flatAllFields.value[0]?.columnName || 'Status'
  recipeForm.filterCriteria.push({
    field: defaultField,
    operator: FILTER_OPERATORS.EQUALS,
    value: ''
  })
}

function removeFilterRow(index) {
  recipeForm.filterCriteria.splice(index, 1)
  triggerLivePreview()
}

function buildSanitizedRecipePayload(isPinnedGlobal = false) {
  const validFilters = recipeForm.filterCriteria
    .filter((f) => f && String(f.field || '').trim())
    .map((f) => ({
      field: String(f.field).trim(),
      operator: f.operator || FILTER_OPERATORS.EQUALS,
      value: f.value ?? ''
    }))

  const cleanName =
    String(recipeForm.name || '').trim() || buildSuggestedMetricTitle()

  return {
    name: cleanName,
    description: String(recipeForm.description || '').trim(),
    dimensionField: recipeForm.dimensionField || 'Status',
    secondaryDimensionField: recipeForm.secondaryDimensionField || '',
    aggregationType: recipeForm.aggregationType || AGGREGATION_TYPES.COUNT,
    metricTargetField:
      ['avg', 'sum', 'median'].includes(recipeForm.aggregationType)
        ? recipeForm.metricTargetField
        : '',
    startDateField:
      recipeForm.aggregationType === AGGREGATION_TYPES.DAYS_DIFF
        ? recipeForm.startDateField || 'Start Date'
        : '',
    endDateField:
      recipeForm.aggregationType === AGGREGATION_TYPES.DAYS_DIFF
        ? recipeForm.endDateField || 'Fecha de Fin (DES) (date)'
        : '',
    compareField:
      recipeForm.compareValues.length > 0 ? recipeForm.dimensionField : '',
    compareValues: [...recipeForm.compareValues],
    preferredChartType: recipeForm.preferredChartType || CHART_TYPES.BAR,
    filterCriteria: validFilters,
    isPinnedGlobal: Boolean(isPinnedGlobal)
  }
}

// ============================================================================
// 6. PREVISUALIZACIÓN EN VIVO + ACCIONES DE CREAR/PINTAR Y FIJAR GLOBAL
// ============================================================================
const previewResult = ref(null)
const activeLegendHighlight = ref(null)

function toggleLegendFilter(label) {
  activeLegendHighlight.value =
    activeLegendHighlight.value === label ? null : label
}

async function triggerLivePreview() {
  const rows = schemaStore.prunedRows
  if (!Array.isArray(rows) || rows.length === 0) {
    previewResult.value = null
    return
  }

  isPreviewLoading.value = true
  builderFeedback.value = { type: '', text: '' }

  try {
    const payload = buildSanitizedRecipePayload(false)
    const evaluated = await metricsStore.previewCustomRecipeOnActiveSprint(payload)
    previewResult.value = evaluated
    activeLegendHighlight.value = null
  } catch (err) {
    builderFeedback.value = {
      type: 'error',
      text: err?.message || 'No fue posible previsualizar el cruce seleccionado.'
    }
  } finally {
    isPreviewLoading.value = false
  }
}

async function handleSaveMetric(wantPinnedGlobal = false) {
  if (savingMode.value) return
  const rows = schemaStore.prunedRows
  if (!Array.isArray(rows) || rows.length === 0) {
    builderFeedback.value = {
      type: 'error',
      text: 'Carga primero un CSV de ClickUp en el Sprint para crear y pintar nuevas métricas.'
    }
    return
  }

  savingMode.value = wantPinnedGlobal ? 'global' : 'sprint'
  builderFeedback.value = { type: '', text: '' }

  try {
    const payload = buildSanitizedRecipePayload(wantPinnedGlobal)
    const saved = await metricsStore.saveAndEvaluateCustomRecipe(
      payload,
      props.sprintId
    )
    previewResult.value = saved
    builderFeedback.value = {
      type: 'success',
      text: wantPinnedGlobal
        ? `📌 "${saved.name}" fijada como Métrica Global (visible en todos los Sprints y Comparativa Multi-Sprint).`
        : `✨ "${saved.name}" creada y pintada en el Sprint actual.`
    }
    emit('metric-created', {
      evaluated: saved,
      isPinnedGlobal: wantPinnedGlobal
    })
  } catch (err) {
    builderFeedback.value = {
      type: 'error',
      text: err?.message || 'Error al guardar y pintar la métrica personalizada.'
    }
  } finally {
    savingMode.value = ''
  }
}

/**
 * Permite que `MetricAdvisorChatModal.vue` cargue una receta recomendada
 * directamente en el formulario y ejecute su previsualización en vivo.
 */
function loadRecipeIntoForm(rawRecipe) {
  if (!rawRecipe || typeof rawRecipe !== 'object') return
  const r = rawRecipe.recipe || rawRecipe

  isAutoTitleDirty.value = Boolean(r.name)
  recipeForm.name = String(r.name || 'Métrica Sugerida por Asistente')
  recipeForm.description = String(r.description || '')
  recipeForm.dimensionField = String(r.dimensionField || 'Status')
  recipeForm.secondaryDimensionField = String(r.secondaryDimensionField || '')
  recipeForm.aggregationType = r.aggregationType || AGGREGATION_TYPES.COUNT
  recipeForm.metricTargetField = String(r.metricTargetField || '')
  recipeForm.startDateField = String(r.startDateField || 'Start Date')
  recipeForm.endDateField = String(
    r.endDateField || 'Fecha de Fin (DES) (date)'
  )
  recipeForm.compareValues = Array.isArray(r.compareValues)
    ? [...r.compareValues]
    : []
  recipeForm.preferredChartType =
    r.preferredChartType === 'doughnut' || r.preferredChartType === 'pie'
      ? CHART_TYPES.DOUGHNUT
      : r.preferredChartType === 'area' || r.preferredChartType === 'line'
        ? CHART_TYPES.AREA
        : CHART_TYPES.BAR
  recipeForm.filterCriteria = Array.isArray(r.filterCriteria)
    ? r.filterCriteria.map((f) => ({
        field: f.field || 'Status',
        operator: f.operator || FILTER_OPERATORS.EQUALS,
        value: f.value ?? ''
      }))
    : []

  builderFeedback.value = {
    type: 'success',
    text: `Receta "${recipeForm.name}" cargada desde el Asistente. Ajusta campos o pulsa "+ Crear y Pintar en el Sprint".`
  }
  triggerLivePreview()
}

function resetBuilderForm() {
  isAutoTitleDirty.value = false
  recipeForm.dimensionField = 'Status'
  recipeForm.secondaryDimensionField = ''
  recipeForm.aggregationType = AGGREGATION_TYPES.COUNT
  recipeForm.metricTargetField = ''
  recipeForm.startDateField = 'Start Date'
  recipeForm.endDateField = 'Fecha de Fin (DES) (date)'
  recipeForm.compareValues = []
  recipeForm.preferredChartType = CHART_TYPES.BAR
  recipeForm.filterCriteria = []
  recipeForm.name = buildSuggestedMetricTitle()
  builderFeedback.value = { type: '', text: '' }
  triggerLivePreview()
}

watch(
  () => [schemaStore.activeSprintId, schemaStore.prunedRows?.length],
  () => {
    if (Array.isArray(schemaStore.prunedRows) && schemaStore.prunedRows.length > 0) {
      if (!flatAllFields.value.some((f) => f.columnName === recipeForm.dimensionField)) {
        recipeForm.dimensionField = flatAllFields.value[0]?.columnName || 'Status'
      }
      triggerLivePreview()
    } else {
      previewResult.value = null
    }
  },
  { immediate: true }
)

// ============================================================================
// 7. CONFIGURACIÓN APEXCHARTS ESTILO VIDEO (GLOW NEÓN + SOMBREADO FILTRO 25%)
// ============================================================================
const paintedCardChartModes = reactive({})
const paintedCardLegendHighlights = reactive({})

function resolvePaintedCardMode(metric) {
  const override = paintedCardChartModes[metric.recipeId]
  if (override) return override
  const pref = String(metric?.preferredChartType || 'bar').toLowerCase()
  if (pref === 'doughnut' || pref === 'donut' || pref === 'pie') {
    return CHART_TYPES.DOUGHNUT
  }
  if (pref === 'area' || pref === 'line') {
    return CHART_TYPES.AREA
  }
  return CHART_TYPES.BAR
}

function setPaintedCardMode(recipeId, nextMode) {
  paintedCardChartModes[recipeId] = nextMode
}

function togglePaintedCardLegend(recipeId, label) {
  paintedCardLegendHighlights[recipeId] =
    paintedCardLegendHighlights[recipeId] === label ? null : label
}

function buildApexRenderModelForResult(res, chartTypePreference, highlighted = null) {
  const chartBlock = res?.chartSeries
  if (!res || !chartBlock) {
    return {
      hasData: false,
      apexType: 'bar',
      series: [],
      options: {},
      legendItems: []
    }
  }

  const modalityKey =
    chartTypePreference === CHART_TYPES.DOUGHNUT ||
    chartTypePreference === 'doughnut' ||
    chartTypePreference === 'donut'
      ? 'doughnut'
      : chartTypePreference === CHART_TYPES.AREA || chartTypePreference === 'area'
        ? 'area'
        : 'bar'

  const modalityData =
    chartBlock.modalities?.[modalityKey] || {
      labels: chartBlock.labels || [],
      datasets: chartBlock.datasets || []
    }

  const labels = Array.isArray(modalityData.labels) ? modalityData.labels : []
  const datasets = Array.isArray(modalityData.datasets) ? modalityData.datasets : []
  const palette = activePalette.value

  if (labels.length === 0 || datasets.length === 0) {
    return {
      hasData: false,
      apexType: modalityKey === 'doughnut' ? 'donut' : modalityKey,
      series: [],
      options: {},
      legendItems: []
    }
  }

  // Modalidad TORTA / DONA
  if (modalityKey === 'doughnut') {
    const rawValues = (datasets[0]?.data || []).map((v) => Number(v) || 0)
    const hasPositive = rawValues.some((v) => v > 0)
    const sliceColors = labels.map((lbl, idx) => {
      const baseHex = palette[idx % palette.length]
      if (!highlighted || highlighted === lbl) return baseHex
      return hexToRgba(baseHex, 0.25)
    })
    const legendItems = labels.map((lbl, idx) => ({
      label: lbl,
      color: palette[idx % palette.length],
      value: rawValues[idx] ?? 0
    }))

    return {
      hasData: hasPositive,
      apexType: 'donut',
      series: rawValues,
      legendItems,
      options: {
        chart: {
          type: 'donut',
          background: 'transparent',
          foreColor: '#CBD5E1',
          toolbar: { show: false },
          animations: { enabled: true, speed: 350 }
        },
        labels,
        colors: sliceColors,
        stroke: { show: true, width: 2, colors: ['#0B0F17'] },
        legend: { show: false },
        dataLabels: {
          enabled: true,
          style: { fontSize: '11px', fontWeight: 800, colors: ['#FFFFFF'] }
        },
        plotOptions: {
          pie: {
            donut: {
              size: '66%',
              labels: {
                show: true,
                name: { show: true, color: '#94A3B8', fontSize: '11px' },
                value: {
                  show: true,
                  color: '#FFFFFF',
                  fontSize: '20px',
                  fontWeight: 900
                },
                total: {
                  show: true,
                  showAlways: true,
                  label: res.unitLabel || 'Resultado',
                  color: '#94A3B8',
                  fontSize: '10px',
                  formatter: () => `${res.summaryValue}`
                }
              }
            }
          }
        },
        tooltip: { theme: 'dark' }
      }
    }
  }

  // Modalidad BARRAS o ÁREA (1D o 2D Multi-Serie)
  const isMultiSeries = datasets.length > 1
  const apexType = modalityKey === 'area' ? 'area' : 'bar'

  const series = datasets.map((ds, sIdx) => ({
    name: ds.label || `Serie ${sIdx + 1}`,
    data: (ds.data || []).map((v) => Number(v) || 0)
  }))

  const flatVals = series.flatMap((s) => s.data)
  const maxVal = Math.max(0, ...flatVals)
  const yMax = maxVal > 0 ? maxVal + Math.max(1, Math.ceil(maxVal * 0.25)) : 5

  let colors = []
  let legendItems = []
  let distributedBars = false

  if (isMultiSeries) {
    colors = series.map((s, idx) => {
      const baseHex = palette[idx % palette.length]
      if (!highlighted || highlighted === s.name) return baseHex
      return hexToRgba(baseHex, 0.25)
    })
    legendItems = series.map((s, idx) => ({
      label: s.name,
      color: palette[idx % palette.length],
      value: s.data.reduce((acc, n) => acc + n, 0)
    }))
  } else if (apexType === 'bar') {
    distributedBars = true
    colors = labels.map((lbl, idx) => {
      const baseHex = palette[idx % palette.length]
      if (!highlighted || highlighted === lbl) return baseHex
      return hexToRgba(baseHex, 0.25)
    })
    legendItems = labels.map((lbl, idx) => ({
      label: lbl,
      color: palette[idx % palette.length],
      value: series[0]?.data?.[idx] ?? 0
    }))
  } else {
    colors = [palette[0]]
    legendItems = labels.map((lbl, idx) => ({
      label: lbl,
      color: palette[idx % palette.length],
      value: series[0]?.data?.[idx] ?? 0
    }))
  }

  const discreteMarkers =
    apexType === 'area' && !isMultiSeries && highlighted
      ? labels.map((lbl, idx) => ({
          seriesIndex: 0,
          dataPointIndex: idx,
          fillColor: highlighted === lbl ? '#BEF264' : '#1E293B',
          strokeColor: highlighted === lbl ? '#FFFFFF' : '#475569',
          size: highlighted === lbl ? 7 : 3
        }))
      : []

  return {
    hasData: flatVals.length > 0,
    apexType,
    series,
    legendItems,
    options: {
      chart: {
        type: apexType,
        background: 'transparent',
        foreColor: '#CBD5E1',
        toolbar: { show: false },
        animations: { enabled: true, easing: 'easeinout', speed: 350 }
      },
      colors,
      grid: {
        borderColor: 'rgba(255,255,255,0.06)',
        strokeDashArray: 4,
        padding: { top: 30, right: 16, left: 10, bottom: 4 }
      },
      stroke:
        apexType === 'area'
          ? { curve: 'smooth', width: 3 }
          : { show: true, width: 1, colors: ['transparent'] },
      fill:
        apexType === 'area'
          ? {
              type: 'gradient',
              gradient: {
                type: 'vertical',
                shadeIntensity: 0.55,
                opacityFrom: 0.35,
                opacityTo: 0.0,
                stops: [0, 100]
              }
            }
          : { opacity: 0.95 },
      markers:
        apexType === 'area'
          ? {
              size: 5,
              strokeWidth: 2,
              strokeColors: '#FFFFFF',
              hover: { size: 7 },
              discrete: discreteMarkers
            }
          : { size: 0 },
      plotOptions: {
        bar: {
          borderRadius: 6,
          columnWidth: labels.length > 6 ? '56%' : '44%',
          distributed: distributedBars,
          dataLabels: { position: 'top' }
        }
      },
      dataLabels: {
        enabled: true,
        offsetY: apexType === 'bar' ? -18 : -8,
        background: { enabled: false },
        style: { fontSize: '10.5px', fontWeight: 800, colors: ['#F8FAFC'] },
        formatter: (val) => {
          const num = Number(val) || 0
          if (num === 0) return ''
          return Number.isInteger(num) ? `${num}` : num.toFixed(1)
        }
      },
      legend: { show: false },
      xaxis: {
        categories: labels,
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: {
          style: { colors: '#CBD5E1', fontSize: '11px', fontWeight: 600 },
          trim: true,
          maxHeight: 56
        }
      },
      yaxis: {
        min: 0,
        max: yMax,
        tickAmount: 4,
        labels: {
          style: { colors: '#94A3B8', fontSize: '10px' },
          formatter: (v) => (Number.isInteger(v) ? `${v}` : Number(v).toFixed(1))
        }
      },
      tooltip: { theme: 'dark' }
    }
  }
}

const previewChartRenderModel = computed(() =>
  buildApexRenderModelForResult(
    previewResult.value,
    recipeForm.preferredChartType,
    activeLegendHighlight.value
  )
)

const paintedCustomMetricCards = computed(() =>
  (metricsStore.evaluatedCustomMetrics || []).map((metric) => {
    const mode = resolvePaintedCardMode(metric)
    const hl = paintedCardLegendHighlights[metric.recipeId] || null
    return {
      metric,
      mode,
      highlightedLabel: hl,
      chartModel: buildApexRenderModelForResult(metric, mode, hl)
    }
  })
)

defineExpose({
  loadRecipeIntoForm,
  triggerLivePreview,
  resetBuilderForm
})
</script>

<template>
  <div class="space-y-5">
    <!-- Definición SVG oculta para Glow Neón suave estilo video en curvas Área -->
    <svg width="0" height="0" class="pointer-events-none absolute opacity-0" aria-hidden="true">
      <defs>
        <filter id="dynamic-builder-neon-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
    </svg>

    <!-- ==================================================================== -->
    <!-- 1. EXPLORADOR VISUAL DE CAMPOS DEL CSV POR GRUPO (`groupedFieldsForUi`) -->
    <!-- ==================================================================== -->
    <section class="rounded-2xl border border-slate-800/90 bg-[#0d1322]/95 p-4 sm:p-5 space-y-4 shadow-xl">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800/80 pb-3.5">
        <div class="space-y-1">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="rounded-md border border-cyan-500/45 bg-cyan-950/60 px-2 py-0.5 text-[10px] font-mono font-black uppercase tracking-wider text-cyan-400">
              CATÁLOGO DE CAMPOS CLICKUP
            </span>
            <span class="text-xs font-mono text-slate-400">
              {{ flatAllFields.length }} columnas disponibles · Formato {{ schemaStore.exportFormat }}
            </span>
            <span
              v-if="!effectiveIsWebSquad"
              class="rounded-full border border-slate-800 bg-[#070b14] px-2.5 py-0.5 text-[10px] font-mono text-slate-400"
            >
              Horas ocultas fuera de App Web
            </span>
          </div>
          <h3 class="text-sm sm:text-base font-extrabold text-white">
            Explora las Columnas Reales de ClickUp por Categoría
          </h3>
          <p class="text-xs text-slate-400 leading-relaxed">
            Selecciona qué paso deseas rellenar a la derecha y haz clic en cualquier campo del CSV para asignarlo al instante.
          </p>
        </div>

        <!-- Selector de Ranura al hacer clic en cualquier píldora de campo -->
        <div class="flex items-center gap-1.5 flex-wrap rounded-xl border border-slate-800 bg-[#070b14] p-1">
          <span class="px-2 text-[10px] font-mono font-bold uppercase text-slate-400">
            Asignar clic a:
          </span>
          <button
            v-for="slot in CLICK_SLOT_OPTIONS"
            :key="slot.key"
            type="button"
            class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-mono font-bold transition-all"
            :class="
              activeClickSlot === slot.key
                ? 'bg-cyan-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.35)]'
                : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
            "
            @click="activeClickSlot = slot.key"
          >
            {{ slot.label }}
          </button>
        </div>
      </div>

      <!-- 6 Tarjetas Visuales de Grupos (`groupedFieldsForUi`) -->
      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        <article
          v-for="group in visualFieldGroups"
          :key="group.key"
          class="rounded-xl border bg-[#090e1a] p-3.5 flex flex-col justify-between gap-3 transition-all duration-200 hover:border-cyan-500/40"
          :class="group.accentBorder"
        >
          <div class="space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <span
                  class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                  :class="[group.accentBorder, group.accentBg, group.accentText]"
                >
                  <component :is="group.icon" class="h-3.5 w-3.5" />
                </span>
                <div class="min-w-0">
                  <h4 class="text-xs font-extrabold text-white truncate">
                    {{ group.title }}
                  </h4>
                  <p class="text-[10.5px] text-slate-400 truncate">
                    {{ group.subtitle }}
                  </p>
                </div>
              </div>

              <span class="rounded-full border border-slate-800 bg-[#070b14] px-2 py-0.5 text-[10px] font-mono font-bold text-slate-300 shrink-0">
                {{ group.fields.length }}
              </span>
            </div>

            <!-- Píldoras de Columnas del Grupo -->
            <div v-if="group.fields.length > 0" class="flex items-center gap-1.5 flex-wrap pt-0.5">
              <button
                v-for="field in group.fields"
                :key="`${group.key}-${field.columnName}`"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-mono transition-all duration-200 max-w-full"
                :class="
                  isFieldSelectedInForm(field.columnName)
                    ? 'border-lime-400 bg-lime-950/35 text-white font-extrabold shadow-[0_0_12px_rgba(163,230,53,0.2)]'
                    : field.isEmptyInCsv
                      ? 'border-slate-800/80 bg-[#070b14]/60 text-slate-500 hover:border-amber-500/40 hover:text-amber-200'
                      : 'border-slate-800 bg-[#070b14] text-slate-200 hover:border-cyan-400/60 hover:text-white'
                "
                :title="
                  field.isEmptyInCsv
                    ? `${field.columnName}: Sin datos poblados en este CSV`
                    : `${field.columnName}: ${field.fillRatePercent}% con dato (${field.uniqueCount} valores únicos)`
                "
                @click="handleFieldChipClick(field)"
              >
                <span class="truncate max-w-[155px]">{{ field.columnName }}</span>
                <span
                  v-if="resolveFieldRoleBadge(field.columnName)"
                  class="rounded bg-lime-400 px-1 py-0.2 text-[9px] font-black text-slate-950 shrink-0"
                >
                  {{ resolveFieldRoleBadge(field.columnName) }}
                </span>
                <span
                  v-else
                  class="text-[9.5px] shrink-0"
                  :class="field.isEmptyInCsv ? 'text-amber-400/80' : 'text-cyan-400'"
                >
                  {{ field.isEmptyInCsv ? '0%' : `${field.fillRatePercent}%` }}
                </span>
              </button>
            </div>

            <!-- Estado limpio cuando no existen columnas en el grupo (ej. sin Campos Nuevos) -->
            <div
              v-else
              class="rounded-lg border border-dashed border-slate-800 bg-[#070b14]/60 px-3 py-2.5 text-[11px] font-mono text-slate-400"
            >
              <template v-if="group.key === UI_FIELD_GROUPS.NEW_CUSTOM">
                0 columnas personalizadas nuevas en este corte CSV.
              </template>
              <template v-else-if="group.key === UI_FIELD_GROUPS.NUMERIC && !effectiveIsWebSquad">
                Sin métricas numéricas adicionales (horas exclusivas de App Web).
              </template>
              <template v-else>
                Sin columnas detectadas en este grupo para el corte actual.
              </template>
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- ==================================================================== -->
    <!-- 2. CONFIGURADOR GUIADO PASO A PASO + PREVISUALIZACIÓN EN VIVO         -->
    <!-- ==================================================================== -->
    <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
      <!-- PANEL IZQUIERDO (5 COLS): PASOS 1, 2 Y 3 + ACCIONES -->
      <section class="xl:col-span-5 rounded-2xl border border-slate-800/90 bg-[#0d1322]/95 p-4 sm:p-5 flex flex-col justify-between gap-4 shadow-xl">
        <div class="space-y-4">
          <div class="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div>
              <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-lime-400">
                DISEÑADOR DE MÉTRICA A MEDIDA
              </span>
              <h3 class="text-sm sm:text-base font-extrabold text-white">
                Configura tu Cruce en 3 Pasos
              </h3>
            </div>

            <button
              type="button"
              class="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#070b14] px-2.5 py-1 text-[11px] font-mono text-slate-300 hover:border-cyan-500/50 hover:text-white transition"
              @click="resetBuilderForm"
            >
              <RotateCcw class="h-3 w-3" />
              <span>Limpiar</span>
            </button>
          </div>

          <!-- ============================================================ -->
          <!-- PASO 1: DIMENSIÓN PRINCIPAL                                  -->
          <!-- ============================================================ -->
          <div class="rounded-xl border border-slate-800 bg-[#090e1a] p-3.5 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div>
                <span class="text-[10px] font-mono font-black uppercase tracking-wider text-cyan-400">
                  Paso 1: Dimensión Principal
                </span>
                <p class="text-[11px] text-slate-400 leading-relaxed">
                  ¿Sobre qué columna principal quieres agrupar los entregables del Sprint?
                </p>
              </div>
              <span class="rounded-md border border-cyan-500/40 bg-cyan-950/50 px-2 py-0.5 text-[10px] font-mono font-bold text-cyan-300 shrink-0">
                Eje X
              </span>
            </div>

            <select
              v-model="recipeForm.dimensionField"
              class="w-full cursor-pointer rounded-xl border border-slate-800 bg-[#070b14] px-3 py-2 text-xs font-mono text-white focus:border-cyan-400 focus:outline-none"
              @change="recipeForm.compareValues = []; maybeSyncAutoTitle(); triggerLivePreview()"
            >
              <optgroup
                v-for="grp in visualFieldGroups.filter((g) => g.fields.length > 0)"
                :key="`opt-p-${grp.key}`"
                :label="grp.title"
              >
                <option
                  v-for="f in grp.fields"
                  :key="`p-${f.columnName}`"
                  :value="f.columnName"
                >
                  {{ f.columnName }} ({{ f.fillRatePercent }}%)
                </option>
              </optgroup>
            </select>

            <!-- Comparador Interactivo de Estados / Valores Específicos -->
            <div
              v-if="dimensionUniqueValues.length > 0"
              class="rounded-lg border border-slate-800/80 bg-[#070b14] p-2.5 space-y-2"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10.5px] font-mono font-bold text-slate-300">
                  Enfocar valores específicos de <strong class="text-lime-400">{{ recipeForm.dimensionField }}</strong>:
                </span>
                <button
                  v-if="recipeForm.compareValues.length > 0"
                  type="button"
                  class="cursor-pointer text-[10px] font-mono font-bold text-cyan-400 hover:underline"
                  @click="clearCompareValues"
                >
                  Todos ({{ dimensionUniqueValues.length }})
                </button>
              </div>

              <div class="flex items-center gap-1.5 flex-wrap max-h-24 overflow-y-auto custom-builder-scroll">
                <button
                  v-for="val in dimensionUniqueValues"
                  :key="`cmp-${val}`"
                  type="button"
                  class="cursor-pointer rounded-full border px-2.5 py-0.5 text-[10.5px] font-mono transition-all"
                  :class="
                    recipeForm.compareValues.includes(val)
                      ? 'border-lime-400 bg-lime-950/50 font-bold text-lime-300'
                      : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-white'
                  "
                  @click="toggleCompareStateValue(val)"
                >
                  {{ val }}
                </button>
              </div>
            </div>
          </div>

          <!-- ============================================================ -->
          <!-- PASO 2: CRUZAR CON (DIMENSIÓN SECUNDARIA + FILTROS)          -->
          <!-- ============================================================ -->
          <div class="rounded-xl border border-slate-800 bg-[#090e1a] p-3.5 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div>
                <span class="text-[10px] font-mono font-black uppercase tracking-wider text-lime-400">
                  Paso 2: Cruzar con
                </span>
                <p class="text-[11px] text-slate-400 leading-relaxed">
                  Opcional: elige una segunda columna para apilar series y acota el universo con filtros.
                </p>
              </div>
              <span class="rounded-md border border-lime-500/40 bg-lime-950/40 px-2 py-0.5 text-[10px] font-mono font-bold text-lime-300 shrink-0">
                Cruce 2D
              </span>
            </div>

            <select
              v-model="recipeForm.secondaryDimensionField"
              class="w-full cursor-pointer rounded-xl border border-slate-800 bg-[#070b14] px-3 py-2 text-xs font-mono text-white focus:border-cyan-400 focus:outline-none"
              @change="maybeSyncAutoTitle(); triggerLivePreview()"
            >
              <option value="">Sin desglose secundario (1D)</option>
              <optgroup
                v-for="grp in visualFieldGroups.filter((g) => g.fields.length > 0)"
                :key="`opt-s-${grp.key}`"
                :label="grp.title"
              >
                <option
                  v-for="f in grp.fields.filter((x) => x.columnName !== recipeForm.dimensionField)"
                  :key="`s-${f.columnName}`"
                  :value="f.columnName"
                >
                  {{ f.columnName }}
                </option>
              </optgroup>
            </select>

            <!-- Filtros Condicionales Adicionales -->
            <div class="space-y-2 pt-1 border-t border-slate-800/70">
              <div class="flex items-center justify-between">
                <span class="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold text-slate-300">
                  <Filter class="h-3.5 w-3.5 text-cyan-400" />
                  <span>Filtros Condicionales ({{ recipeForm.filterCriteria.length }})</span>
                </span>
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-950/40 px-2.5 py-1 text-[10.5px] font-mono font-bold text-cyan-300 hover:bg-cyan-950/70 transition"
                  @click="addFilterRow"
                >
                  <Plus class="h-3 w-3" />
                  <span>Añadir filtro</span>
                </button>
              </div>

              <div
                v-for="(flt, fIdx) in recipeForm.filterCriteria"
                :key="`flt-${fIdx}`"
                class="grid grid-cols-12 gap-1.5 items-center rounded-xl border border-slate-800 bg-[#070b14] p-2"
              >
                <select
                  v-model="flt.field"
                  class="col-span-4 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] font-mono text-white"
                  @change="triggerLivePreview()"
                >
                  <option
                    v-for="f in flatAllFields"
                    :key="`ff-${fIdx}-${f.columnName}`"
                    :value="f.columnName"
                  >
                    {{ f.columnName }}
                  </option>
                </select>

                <select
                  v-model="flt.operator"
                  class="col-span-4 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] font-mono text-white"
                  @change="triggerLivePreview()"
                >
                  <option
                    v-for="op in FILTER_OPERATOR_OPTIONS"
                    :key="`fo-${fIdx}-${op.value}`"
                    :value="op.value"
                  >
                    {{ op.label }}
                  </option>
                </select>

                <input
                  v-if="!['is_empty', 'is_not_empty'].includes(flt.operator)"
                  v-model="flt.value"
                  type="text"
                  placeholder="Valor..."
                  class="col-span-3 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] font-mono text-white placeholder-slate-500"
                  @change="triggerLivePreview()"
                />
                <span v-else class="col-span-3 text-center text-[10px] font-mono text-slate-500">
                  Automático
                </span>

                <button
                  type="button"
                  class="col-span-1 cursor-pointer inline-flex items-center justify-center rounded-lg p-1 text-rose-400 hover:bg-rose-500/15"
                  title="Quitar filtro"
                  @click="removeFilterRow(fIdx)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <!-- ============================================================ -->
          <!-- PASO 3: MÉTRICA A CALCULAR                                   -->
          <!-- ============================================================ -->
          <div class="rounded-xl border border-slate-800 bg-[#090e1a] p-3.5 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div>
                <span class="text-[10px] font-mono font-black uppercase tracking-wider text-amber-400">
                  Paso 3: Métrica a Calcular
                </span>
                <p class="text-[11px] text-slate-400 leading-relaxed">
                  Define qué valor calcular, cómo graficarlo y el título ejecutivo del indicador.
                </p>
              </div>
              <span class="rounded-md border border-amber-500/40 bg-amber-950/40 px-2 py-0.5 text-[10px] font-mono font-bold text-amber-300 shrink-0">
                Fórmula &amp; Vista
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="block text-[11px] font-mono font-bold text-slate-300">
                  Operación / Unidad
                </label>
                <select
                  v-model="recipeForm.aggregationType"
                  class="w-full cursor-pointer rounded-xl border border-slate-800 bg-[#070b14] px-3 py-2 text-xs font-mono text-white focus:border-cyan-400 focus:outline-none"
                  @change="maybeSyncAutoTitle(); triggerLivePreview()"
                >
                  <option
                    v-for="agg in AGGREGATION_SELECT_OPTIONS"
                    :key="agg.value"
                    :value="agg.value"
                  >
                    {{ agg.label }}
                  </option>
                </select>
              </div>

              <!-- Selector Propio de Tipo de Gráfico: Barras | Área | Torta -->
              <div class="space-y-1">
                <label class="block text-[11px] font-mono font-bold text-slate-300">
                  Visualización (Barras | Área | Torta)
                </label>
                <div class="grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-[#070b14] p-1">
                  <button
                    v-for="mod in CHART_MODALITY_OPTIONS"
                    :key="mod.type"
                    type="button"
                    class="cursor-pointer inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-mono font-bold transition-all"
                    :class="
                      recipeForm.preferredChartType === mod.type
                        ? 'bg-cyan-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.35)]'
                        : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                    "
                    @click="recipeForm.preferredChartType = mod.type"
                  >
                    <component :is="mod.icon" class="h-3.5 w-3.5" />
                    <span>{{ mod.label }}</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Selectores de Fechas cuando la agregación es Diferencia en Días -->
            <div
              v-if="recipeForm.aggregationType === AGGREGATION_TYPES.DAYS_DIFF"
              class="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-cyan-500/35 bg-[#070b14] p-3"
            >
              <div class="space-y-1">
                <label class="block text-[10.5px] font-mono font-bold text-cyan-400">
                  Fecha Inicial
                </label>
                <select
                  v-model="recipeForm.startDateField"
                  class="w-full cursor-pointer rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-white"
                  @change="maybeSyncAutoTitle(); triggerLivePreview()"
                >
                  <option
                    v-for="df in dateFieldEntries"
                    :key="`sd-${df.columnName}`"
                    :value="df.columnName"
                  >
                    {{ df.columnName }}
                  </option>
                </select>
              </div>

              <div class="space-y-1">
                <label class="block text-[10.5px] font-mono font-bold text-lime-400">
                  Fecha Final
                </label>
                <select
                  v-model="recipeForm.endDateField"
                  class="w-full cursor-pointer rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-white"
                  @change="maybeSyncAutoTitle(); triggerLivePreview()"
                >
                  <option
                    v-for="df in dateFieldEntries"
                    :key="`ed-${df.columnName}`"
                    :value="df.columnName"
                  >
                    {{ df.columnName }}
                  </option>
                </select>
              </div>
            </div>

            <!-- Selector de Columna Cuantitativa para Suma / Promedio / Mediana -->
            <div
              v-if="['avg', 'sum', 'median'].includes(recipeForm.aggregationType)"
              class="space-y-1 rounded-xl border border-cyan-500/35 bg-[#070b14] p-3"
            >
              <label class="block text-[10.5px] font-mono font-bold text-cyan-400">
                Campo Numérico / Tiempo a Calcular
              </label>
              <select
                v-model="recipeForm.metricTargetField"
                class="w-full cursor-pointer rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-white"
                @change="triggerLivePreview()"
              >
                <option value="">(Avance Oficial / Peso Complejidad)</option>
                <option
                  v-for="nf in numericFieldEntries"
                  :key="`nf-${nf.columnName}`"
                  :value="nf.columnName"
                >
                  {{ nf.columnName }}
                </option>
              </select>
            </div>

            <!-- Nombre de la métrica -->
            <div class="space-y-1">
              <label class="block text-[11px] font-mono font-bold text-slate-300">
                Título Ejecutivo de la Métrica
              </label>
              <input
                v-model="recipeForm.name"
                type="text"
                placeholder="Ej: En Progreso vs En Revisión por Desarrollador"
                class="w-full rounded-xl border border-slate-800 bg-[#070b14] px-3 py-2 text-xs sm:text-sm font-semibold text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                @input="isAutoTitleDirty = true"
              />
            </div>
          </div>
        </div>

        <!-- BOTONES PRIMARIOS OFICIALES -->
        <div class="space-y-2.5 pt-3 border-t border-slate-800/80">
          <div
            v-if="builderFeedback.text"
            class="rounded-xl border px-3 py-2 text-xs font-mono flex items-center gap-2"
            :class="
              builderFeedback.type === 'error'
                ? 'border-rose-500/45 bg-rose-950/35 text-rose-200'
                : 'border-lime-400/45 bg-lime-950/35 text-lime-300'
            "
          >
            <AlertTriangle v-if="builderFeedback.type === 'error'" class="h-4 w-4 shrink-0 text-rose-400" />
            <CheckCircle2 v-else class="h-4 w-4 shrink-0 text-lime-400" />
            <span>{{ builderFeedback.text }}</span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              :disabled="Boolean(savingMode)"
              class="cursor-pointer inline-flex items-center justify-center gap-2 rounded-xl bg-lime-400 hover:bg-lime-300 px-4 py-2.5 text-xs font-mono font-black text-slate-950 shadow-lg shadow-lime-400/20 transition-all active:scale-[0.99] disabled:opacity-50"
              @click="handleSaveMetric(false)"
            >
              <Loader2 v-if="savingMode === 'sprint'" class="h-4 w-4 animate-spin" />
              <Plus v-else class="h-4 w-4" />
              <span>+ Crear y Pintar en el Sprint</span>
            </button>

            <button
              type="button"
              :disabled="Boolean(savingMode)"
              class="cursor-pointer inline-flex items-center justify-center gap-2 rounded-xl border border-cyan-400/60 bg-cyan-950/50 px-4 py-2.5 text-xs font-mono font-extrabold text-cyan-300 shadow-[0_0_16px_rgba(34,211,238,0.18)] transition-all hover:bg-cyan-500/25 hover:text-white active:scale-[0.99] disabled:opacity-50"
              @click="handleSaveMetric(true)"
            >
              <Loader2 v-if="savingMode === 'global'" class="h-4 w-4 animate-spin" />
              <Pin v-else class="h-4 w-4" />
              <span>Fijar como Métrica Global</span>
            </button>
          </div>
        </div>
      </section>

      <!-- PANEL DERECHO (7 COLS): LIENZO DE PREVISUALIZACIÓN EN VIVO + TRAZABILIDAD -->
      <section class="xl:col-span-7 rounded-2xl border border-slate-800/90 bg-[#0d1322]/95 p-4 sm:p-5 flex flex-col justify-between gap-4 shadow-xl">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3.5">
          <div class="space-y-0.5 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="rounded-md border border-cyan-500/45 bg-cyan-950/60 px-2 py-0.5 text-[10px] font-mono font-black text-cyan-400">
                VISTA PREVIA EN VIVO · WEB WORKER
              </span>
              <span
                v-if="previewResult"
                class="rounded-full border border-slate-800 bg-[#070b14] px-2.5 py-0.5 text-[10.5px] font-mono text-slate-300"
              >
                {{ previewResult.matchedCount }} tareas coincidentes
              </span>
            </div>
            <h3 class="text-base sm:text-lg font-extrabold text-white truncate">
              {{ recipeForm.name || 'Vista Previa del Cruce' }}
            </h3>
          </div>

          <div class="flex items-center gap-3 shrink-0">
            <div v-if="previewResult" class="text-right">
              <div class="font-mono text-2xl font-black text-lime-400 leading-none">
                {{ previewResult.summaryValue }}
              </div>
              <div class="text-[10px] font-mono text-slate-400 mt-0.5">
                {{ previewResult.unitLabel }}
              </div>
            </div>

            <button
              type="button"
              :disabled="isPreviewLoading"
              class="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs font-mono font-bold text-slate-200 hover:border-cyan-400 hover:text-cyan-300 transition"
              @click="triggerLivePreview"
            >
              <Loader2 v-if="isPreviewLoading" class="h-3.5 w-3.5 animate-spin text-cyan-400" />
              <Play v-else class="h-3.5 w-3.5 text-cyan-400" />
              <span>Recalcular</span>
            </button>
          </div>
        </div>

        <!-- Gráfico Interactivo ApexCharts -->
        <div class="flex-1 min-h-[290px] flex flex-col justify-center bg-[#070b14] border border-slate-800/80 rounded-xl p-3">
          <div v-if="previewChartRenderModel.hasData" class="space-y-3">
            <apexchart
              :key="`dyn-prev-${previewChartRenderModel.apexType}-${activeThemeKey}`"
              :type="previewChartRenderModel.apexType"
              height="285"
              class="w-full dynamic-builder-chart transition-all duration-300 ease-out"
              :options="previewChartRenderModel.options"
              :series="previewChartRenderModel.series"
            />

            <!-- Leyenda Inferior con Sombreado Tipo Filtro (100% activa vs 25% resto) -->
            <div
              v-if="previewChartRenderModel.legendItems.length > 0"
              class="flex items-center justify-between gap-2 flex-wrap rounded-xl border border-slate-800 bg-[#090e1a] px-3 py-2"
            >
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  v-for="leg in previewChartRenderModel.legendItems"
                  :key="`leg-${leg.label}`"
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-mono transition-all duration-200"
                  :class="
                    !activeLegendHighlight || activeLegendHighlight === leg.label
                      ? 'border-slate-600 bg-slate-900 text-white font-bold opacity-100'
                      : 'border-slate-800 bg-slate-950/40 text-slate-400 opacity-45'
                  "
                  @click="toggleLegendFilter(leg.label)"
                >
                  <span
                    class="h-2.5 w-2.5 rounded-full shrink-0"
                    :style="{ backgroundColor: leg.color }"
                  />
                  <span class="truncate max-w-[140px]">{{ leg.label }}</span>
                </button>
              </div>

              <button
                v-if="activeLegendHighlight"
                type="button"
                class="cursor-pointer text-[10px] font-mono font-bold text-cyan-400 hover:underline"
                @click="activeLegendHighlight = null"
              >
                Restaurar 100%
              </button>
            </div>
          </div>

          <div
            v-else
            class="rounded-xl border border-dashed border-slate-800 bg-slate-950/50 py-14 px-4 text-center space-y-2"
          >
            <p class="text-xs sm:text-sm font-mono text-slate-300 font-bold">
              {{
                schemaStore.hasRealCsvData
                  ? 'Sin valores poblados para la combinación de campos/filtros actual.'
                  : 'Carga un CSV en el Sprint para explorar y cruzar columnas en vivo.'
              }}
            </p>
            <p class="text-[11px] text-slate-500">
              Prueba seleccionando otro campo con datos activos o usa el botón "Asistente de Métricas: ¿Qué puedo medir?".
            </p>
          </div>
        </div>

        <!-- Muestra Auditable de Tareas ClickUp Coincidentes -->
        <div
          v-if="previewResult?.matchedClickUpTasks?.length"
          class="rounded-xl border border-slate-800 bg-[#090e1a] p-3 space-y-2"
        >
          <div class="flex items-center justify-between text-[10.5px] font-mono text-slate-400">
            <span>Trazabilidad directa en ClickUp (muestra de tareas medidas):</span>
            <span class="text-white font-bold">{{ previewResult.matchedCount }} entregables</span>
          </div>

          <div class="flex items-center gap-1.5 flex-wrap">
            <a
              v-for="task in previewResult.matchedClickUpTasks.slice(0, 6)"
              :key="task.taskId"
              :href="task.clickupUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#070b14] px-2.5 py-1 text-[10.5px] font-mono text-slate-200 hover:border-cyan-500/60 hover:text-cyan-300 transition max-w-[230px]"
              :title="`${task.taskName} (${task.status})`"
            >
              <span class="font-bold text-cyan-400 shrink-0">#{{ task.taskId }}</span>
              <span class="truncate">{{ task.taskName }}</span>
              <ExternalLink class="h-3 w-3 shrink-0 opacity-75" />
            </a>
          </div>
        </div>
      </section>
    </div>

    <!-- ==================================================================== -->
    <!-- 3. GALERÍA DE MÉTRICAS PINTADAS EN EL SPRINT Y FIJADAS GLOBALES      -->
    <!-- ==================================================================== -->
    <section
      v-if="metricsStore.evaluatedCustomMetrics?.length"
      class="rounded-2xl border border-slate-800/90 bg-[#0d1322]/95 p-4 sm:p-5 space-y-4 shadow-xl"
    >
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div>
          <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-lime-400">
            MÉTRICAS ACTIVAS DEL SPRINT
          </span>
          <h3 class="text-sm sm:text-base font-extrabold text-white">
            Cruces Pintados en el Sprint y Métricas Globales ({{ metricsStore.evaluatedCustomMetrics.length }})
          </h3>
        </div>

        <button
          type="button"
          class="cursor-pointer self-start sm:self-center inline-flex items-center gap-1.5 rounded-xl border border-lime-400/50 bg-lime-950/40 px-3 py-1.5 text-xs font-mono font-bold text-lime-300 hover:bg-lime-950/70 transition"
          @click="emit('switch-to-bento')"
        >
          <span>Ver pintadas en el Panel Bento 7 KPIs →</span>
        </button>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <article
          v-for="card in paintedCustomMetricCards"
          :key="card.metric.recipeId"
          class="rounded-2xl border border-slate-800/90 bg-[#090e1a] p-4 flex flex-col justify-between gap-3 transition-all duration-300 ease-out hover:border-cyan-500/45"
        >
          <!-- Encabezado de tarjeta pintada -->
          <div class="flex items-start justify-between gap-2">
            <div class="space-y-1 min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  class="rounded-full px-2 py-0.5 text-[9.5px] font-mono font-bold border"
                  :class="
                    card.metric.isPinnedGlobal
                      ? 'border-lime-400/50 bg-lime-950/40 text-lime-300'
                      : 'border-cyan-500/40 bg-cyan-950/50 text-cyan-300'
                  "
                >
                  {{ card.metric.isPinnedGlobal ? '📌 GLOBAL MULTI-SPRINT' : 'SPRINT ACTUAL' }}
                </span>
                <span class="rounded border border-slate-800 bg-[#070b14] px-1.5 py-0.5 text-[9.5px] font-mono text-slate-400">
                  {{ card.metric.dimensionField }}{{ card.metric.secondaryDimensionField ? ` × ${card.metric.secondaryDimensionField}` : '' }}
                </span>
              </div>

              <h4 class="text-xs sm:text-sm font-extrabold text-white truncate" :title="card.metric.name">
                {{ card.metric.name }}
              </h4>
            </div>

            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                class="cursor-pointer rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 hover:border-lime-400/50 hover:text-lime-300 transition"
                :title="card.metric.isPinnedGlobal ? 'Convertir en local del Sprint' : 'Fijar como Métrica Global'"
                @click="metricsStore.togglePinGlobalRecipe(card.metric.recipeId, sprintId)"
              >
                <PinOff v-if="card.metric.isPinnedGlobal" class="h-3.5 w-3.5 text-lime-400" />
                <Pin v-else class="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                class="cursor-pointer rounded-lg border border-rose-500/30 bg-rose-950/40 p-1.5 text-rose-300 hover:bg-rose-950/70 transition"
                title="Eliminar métrica"
                @click="metricsStore.removeCustomRecipe(card.metric.recipeId, sprintId)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <!-- KPI Resumen + Selector propio Barras | Área | Torta por tarjeta -->
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
            <div class="flex items-baseline gap-1.5">
              <span class="font-mono text-2xl font-black text-lime-400">
                {{ card.metric.summaryValue }}
              </span>
              <span class="text-xs font-mono text-slate-400">
                {{ card.metric.unitLabel }}
              </span>
              <span class="text-[10.5px] font-mono text-slate-500 ml-1">
                · {{ card.metric.matchedCount }} tareas
              </span>
            </div>

            <div class="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-[#070b14] p-0.5">
              <button
                v-for="mod in CHART_MODALITY_OPTIONS"
                :key="`${card.metric.recipeId}-${mod.type}`"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-mono font-bold transition"
                :class="
                  card.mode === mod.type
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/50 shadow-[0_0_10px_rgba(34,211,238,0.2)]'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                "
                @click="setPaintedCardMode(card.metric.recipeId, mod.type)"
              >
                <component :is="mod.icon" class="h-3 w-3" />
                <span>{{ mod.label }}</span>
              </button>
            </div>
          </div>

          <!-- Lienzo ApexCharts con Glow Neón y Sombreado Filtro -->
          <div class="dynamic-builder-chart rounded-xl border border-slate-800/80 bg-[#070b14] p-2">
            <apexchart
              v-if="card.chartModel.hasData"
              height="215"
              :type="card.chartModel.apexType"
              :options="card.chartModel.options"
              :series="card.chartModel.series"
            />
            <div
              v-else
              class="h-[140px] flex items-center justify-center text-xs font-mono text-slate-400"
            >
              Sin series positivas para graficar en este corte CSV.
            </div>
          </div>

          <!-- Leyenda interactiva inferior (100% activa / 25% resto) -->
          <div
            v-if="card.chartModel.legendItems.length > 0"
            class="flex flex-wrap items-center gap-1.5 pt-1"
          >
            <button
              v-for="leg in card.chartModel.legendItems.slice(0, 8)"
              :key="`${card.metric.recipeId}-leg-${leg.label}`"
              type="button"
              class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#070b14] px-2 py-0.5 text-[10px] font-mono transition-opacity duration-200"
              :class="
                !card.highlightedLabel || card.highlightedLabel === leg.label
                  ? 'opacity-100 border-slate-600 text-slate-100'
                  : 'opacity-35 text-slate-400'
              "
              @click="togglePaintedCardLegend(card.metric.recipeId, leg.label)"
            >
              <span
                class="h-2 w-2 rounded-full shrink-0"
                :style="{ backgroundColor: leg.color }"
              />
              <span class="truncate max-w-[110px]">{{ leg.label }}</span>
              <span class="font-bold text-slate-300">{{ leg.value }}</span>
            </button>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
select option,
select optgroup {
  background-color: #111827 !important;
  color: #ffffff !important;
}

:deep(.dynamic-builder-chart .apexcharts-area-series .apexcharts-series path.apexcharts-area-stroke),
:deep(.dynamic-builder-chart .apexcharts-line-series .apexcharts-series path) {
  filter: url(#dynamic-builder-neon-glow);
}

:deep(.apexcharts-tooltip) {
  background: rgba(11, 15, 23, 0.94) !important;
  backdrop-filter: blur(12px) !important;
  border: 1px solid rgba(34, 211, 238, 0.45) !important;
  border-radius: 12px !important;
  color: #f8fafc !important;
}

.custom-builder-scroll::-webkit-scrollbar {
  width: 5px;
}
.custom-builder-scroll::-webkit-scrollbar-track {
  background: rgba(11, 15, 23, 0.5);
}
.custom-builder-scroll::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.16);
  border-radius: 9999px;
}
</style>
