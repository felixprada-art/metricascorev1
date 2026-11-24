<script setup>
/**
 * ============================================================================
 * Vista: CreateKpiView.vue (`/crear-kpi`)
 * Capa: Presentation / Views
 * Descripción:
 *   Estudio Ejecutivo Autónomo de Creación y Catálogo de KPIs por Sección:
 *     - Torta / Gráfica DEMO inicia en DATA 0 (`0 tareas`) y se rellena
 *       dinámicamente a medida que el usuario tilda o elige combinaciones.
 *     - Barra superior de Creador Rápido: permite TILDAR o DESTILDAR (`✓`)
 *       uno, dos o más campos (de `Solo visibles` o `Todas las columnas`) en
 *       sincronía bidireccional con los Dropdowns inferiores.
 *     - Homologación inteligente de campos escritos a mano:
 *         * Si existe en ClickUp (ej. `aprobador Mr` -> `Aprobador MR (users)`),
 *           muestra validación verde y pinta datos reales.
 *         * Si no existe, muestra alerta/modal `No existe en origen · Crear en CSV`.
 *     - Sección 1 siempre por defecto, `Reset Completo`, ícono limpio de
 *       Papelera `🗑` y dos secciones inferiores separadas.
 * ============================================================================
 */

import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Filter,
  Info,
  Layers,
  Lock,
  Pencil,
  PieChart,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-vue-next'

import MainLayout from '../layouts/MainLayout.vue'
import AppBreadcrumbBar from '../components/AppBreadcrumbBar.vue'
import RestrictedActionModal from '../components/RestrictedActionModal.vue'
import EpicEChart from '../components/charts/EpicEChart.vue'
import { buildEChartOption } from '../charts/echartsKit.js'
import { CHART_THEMES, DEFAULT_THEME_KEY } from '../charts/chartThemes.js'
import { useAreasStore } from '../stores/areasStore.js'
import { useDynamicMetricsStore } from '../../state/useDynamicMetricsStore.js'
import {
  AGGREGATION_TYPES,
  ALL_SELECTABLE_CHART_TYPES,
  CHART_TYPES,
  FILTER_OPERATORS,
  KPI_ADMIN_DELETE_PIN,
  KPI_DASHBOARD_SECTIONS,
  KPI_DASHBOARD_SECTION_KEYS,
  UNIT_TYPES,
  resolveValidEnabledChartTypes,
} from '../../domain/recipes/CustomMetricRecipe.js'
import { executeCustomMetricRecipe } from '../../application/dynamic-builder/DynamicMetricPipeline.js'
import {
  CLICKUP_CSV_SCHEMA_MODES,
  FIELD_ORIGIN_STATUS,
  NATIVE_DASHBOARD_KPIS_CATALOG,
  OFFICIAL_ALL_RAW_COLUMNS,
  OFFICIAL_VISIBLE_RAW_COLUMNS,
  STUDIO_CSV_FIELDS_CATALOG,
  buildDemoRowsForStudio,
  formatSpanishFieldLabel,
  getStudioFieldsBySchemaMode,
  inspectFieldOriginStatus,
} from '../../application/dynamic-builder/kpiStudioCatalogAndDemo.js'

const MANUAL_FIELD_SENTINEL = '__CUSTOM_MANUAL_FIELD__'

const router = useRouter()
const areasStore = useAreasStore()
const metricsStore = useDynamicMetricsStore()

const isMobileMenuOpen = ref(false)
const saveBannerMessage = ref('')
const formErrorMessage = ref('')

// Selector de los 2 tipos oficiales de CSV del motor + interruptor opcional App Web
const activeCsvSchemaMode = ref(CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY)
const enableAppWebHoursField = ref(false)

// Filtros independientes para las DOS secciones inferiores
const customSectionFilter = ref('ALL')
const nativeSectionFilter = ref('ALL')

// Categorías ocultas por clic en los filtros interactivos del gráfico DEMO y del Inspector
const hiddenDemoCategories = ref([])
const hiddenInspectorCategories = ref([])

// Modal de advertencia automática cuando el campo no existe en el origen CSV
const originMissingModal = reactive({
  isOpen: false,
  missingFields: [],
  pendingSaveAfterConfirm: false,
})

// Modal inspector al tocar cualquier KPI existente (Personalizado o Fijo)
const inspectedKpiModal = reactive({
  isOpen: false,
  item: null,
  activeChartMode: CHART_TYPES.DOUGHNUT,
})

// Modal de seguridad (clave 123456) accionado desde el ícono limpio de Papelera
const isDeletePinModalOpen = ref(false)
const kpiPendingDelete = ref(null)

// Tooltips (i) fijables con 📌
const hoveredGuideId = ref(null)
const pinnedGuideId = ref(null)

function isGuideOpen(id) {
  return Boolean(id && (hoveredGuideId.value === id || pinnedGuideId.value === id))
}
function isGuidePinned(id) {
  return Boolean(id && pinnedGuideId.value === id)
}
function onGuideEnter(id) {
  if (id) hoveredGuideId.value = id
}
function onGuideLeave(id) {
  if (hoveredGuideId.value === id) hoveredGuideId.value = null
}
function toggleGuidePin(id) {
  if (!id) return
  if (pinnedGuideId.value === id) {
    pinnedGuideId.value = null
    hoveredGuideId.value = null
  } else {
    pinnedGuideId.value = id
    hoveredGuideId.value = id
  }
}
function closeAllGuides() {
  pinnedGuideId.value = null
  hoveredGuideId.value = null
}

function handleDocumentClick(event) {
  if (!pinnedGuideId.value && !hoveredGuideId.value) return
  if (!event.target?.closest?.('[data-studio-guide-tip]')) {
    closeAllGuides()
  }
}

function handleEscapeKey(event) {
  if (event.key !== 'Escape') return
  if (pinnedGuideId.value || hoveredGuideId.value) {
    closeAllGuides()
  } else if (originMissingModal.isOpen) {
    originMissingModal.isOpen = false
  } else if (inspectedKpiModal.isOpen) {
    inspectedKpiModal.isOpen = false
  }
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('click', handleDocumentClick)
    document.addEventListener('keydown', handleEscapeKey)
  }
})

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', handleDocumentClick)
    document.removeEventListener('keydown', handleEscapeKey)
  }
})

const breadcrumbItems = Object.freeze([
  { label: 'Portafolios', to: '/dashboard' },
  { label: 'Crear KPI' },
])

const CHART_VISUAL_OPTIONS = Object.freeze([
  { type: CHART_TYPES.DOUGHNUT, label: 'Torta', icon: PieChart },
  { type: CHART_TYPES.BAR, label: 'Barras', icon: BarChart3 },
  { type: CHART_TYPES.AREA, label: 'Área', icon: TrendingUp },
])

// REGLA DE ORO:
// - Por defecto SIEMPRE Sección 1 (`section_1`).
// - Campos inician vacíos (`''`) para que la Torta DEMO arranque en DATA 0 y se rellene dinámicamente al tildar/elegir!
const kpiForm = reactive({
  editingId: '',
  name: '',
  description: '',
  targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_1,
  dimensionSelectValue: '',
  manualPrimaryField: '',
  secondarySelectValue: '',
  manualSecondaryField: '',
  calculationMode: 'count', // 'count' | 'percentage' | 'date_diff' | 'points_sum' | 'points_avg' | 'hours'
  startDateField: 'Start Date',
  endDateField: 'Fecha de Fin (DES) (date)',
  enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR, CHART_TYPES.AREA],
  preferredChartType: CHART_TYPES.DOUGHNUT,
  quickScopePreset: 'ALL',
  extraFilters: [], // Array ilimitado de { id, field, value } para 3°, 4°, 5°+ campos tildados
})

let nextFilterRowUid = 1
function createExtraFilterEntry(field = '', value = '') {
  nextFilterRowUid += 1
  return { id: `eflt-${nextFilterRowUid}`, field, value }
}

// ============================================================================
// TUTORIAL INTERACTIVO GUIADO DE 4 PASOS (NO BLOQUEANTE + DEMOSTRACIÓN EN VIVO)
// ============================================================================
const tutorialState = reactive({
  isOpen: false,
  stepIndex: 0,
})

const STUDIO_TUTORIAL_STEPS = Object.freeze([
  {
    step: 1,
    zone: 'csv',
    title: 'Paso 1 · Los 2 tipos de CSV y la estrella «★ Todas»',
    body: 'En ClickUp puedes exportar «Solo columnas visibles» (15 columnas básicas sin estrella) o «Todas las columnas» (46 columnas completas). Los botones marcados con «★ Todas» solo vienen cuando descargas el CSV completo.',
    actionLabel: 'Probar: Ver las 46 columnas («★ Todas»)',
  },
  {
    step: 2,
    zone: 'quickbar',
    title: 'Paso 2 · Tilda 1, 2, 3 o más campos y rellena la Torta desde 0',
    body: 'La gráfica empieza en 0. Al tildar campos cambian de color según su función: Cian = 1° Eje Principal, Lima = 2° Cruce, Ámbar = Fechas Desde/Hasta y Esmeralda = Filtros acumulables (3°, 4°, 5°+ sin límite). Toca de nuevo cualquiera para destildarlo.',
    actionLabel: 'Probar: Tildar combinación de 4 campos en vivo',
  },
  {
    step: 3,
    zone: 'builder',
    title: 'Paso 3 · Elige la Sección (1 a 4) y Uno o Todos los gráficos',
    body: 'Por defecto todo KPI va a Sección 1. Puedes cambiarlo a Sección 2, 3 o 4, y activar un solo gráfico fijo o dejar marcados los 3 (Torta, Barras y Área) para alternarlos en el Dashboard.',
    actionLabel: 'Probar: Alternar vista a Barras',
  },
  {
    step: 4,
    zone: 'catalog',
    title: 'Paso 4 · Guarda, inspecciona o administra tus KPIs abajo',
    body: 'Al guardar, tu indicador aparece en «Mis KPIs Personalizados Creados» (separado de los 14 fijos del sistema) y se pinta automáticamente en su sección del Dashboard. Puedes tocar cualquiera para ver su ficha o borrarlo con la papelera.',
    actionLabel: 'Volver la práctica a 0 (Reset)',
  },
])

const currentTutorialStep = computed(
  () => STUDIO_TUTORIAL_STEPS[tutorialState.stepIndex] || STUDIO_TUTORIAL_STEPS[0]
)

function startInteractiveTutorial() {
  tutorialState.stepIndex = 0
  tutorialState.isOpen = true
}

function closeInteractiveTutorial() {
  tutorialState.isOpen = false
}

function goTutorialStep(delta) {
  const next = tutorialState.stepIndex + delta
  if (next >= 0 && next < STUDIO_TUTORIAL_STEPS.length) {
    tutorialState.stepIndex = next
  }
}

function runTutorialStepAction() {
  const stepNum = currentTutorialStep.value.step
  if (stepNum === 1) {
    activeCsvSchemaMode.value = CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
  } else if (stepNum === 2) {
    activeCsvSchemaMode.value = CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
    kpiForm.name = 'Tutorial: Estado × Complejidad (con 2 Filtros)'
    kpiForm.dimensionSelectValue = 'Status'
    kpiForm.secondarySelectValue = 'Complejidad (drop down)'
    kpiForm.extraFilters = [
      createExtraFilterEntry('Priority', 'High'),
      createExtraFilterEntry('Folder', 'Ingeniería Backend'),
    ]
    activePreviewChartMode.value = CHART_TYPES.DOUGHNUT
  } else if (stepNum === 3) {
    if (!effectivePrimaryField.value) {
      kpiForm.dimensionSelectValue = 'Status'
      kpiForm.secondarySelectValue = 'Task Type'
    }
    kpiForm.enabledChartTypes = [...ALL_SELECTABLE_CHART_TYPES]
    activePreviewChartMode.value = CHART_TYPES.BAR
  } else if (stepNum === 4) {
    executeFullReset()
  }
}

const activePreviewChartMode = ref(CHART_TYPES.DOUGHNUT)

// Homologación en tiempo real de entradas manuales (ej. 'aprobador Mr' -> 'Aprobador MR (users)')
const primaryManualValidation = computed(() =>
  kpiForm.dimensionSelectValue === MANUAL_FIELD_SENTINEL && kpiForm.manualPrimaryField.trim()
    ? inspectFieldOriginStatus(kpiForm.manualPrimaryField)
    : null
)

const secondaryManualValidation = computed(() =>
  kpiForm.secondarySelectValue === MANUAL_FIELD_SENTINEL && kpiForm.manualSecondaryField.trim()
    ? inspectFieldOriginStatus(kpiForm.manualSecondaryField)
    : null
)

const rawPrimaryCandidate = computed(() =>
  kpiForm.dimensionSelectValue === MANUAL_FIELD_SENTINEL
    ? kpiForm.manualPrimaryField.trim()
    : kpiForm.dimensionSelectValue
)

const rawSecondaryCandidate = computed(() =>
  kpiForm.secondarySelectValue === MANUAL_FIELD_SENTINEL
    ? kpiForm.manualSecondaryField.trim()
    : kpiForm.secondarySelectValue
)

// Si el usuario escribió a mano un campo que SÍ existe en ClickUp, usar su clave canónica oficial
const effectivePrimaryField = computed(() => {
  if (!rawPrimaryCandidate.value) return ''
  const info = inspectFieldOriginStatus(rawPrimaryCandidate.value)
  if (info.isExcludedForbidden) return ''
  return info.fieldName || rawPrimaryCandidate.value
})

const effectiveSecondaryField = computed(() => {
  if (!rawSecondaryCandidate.value) return ''
  const info = inspectFieldOriginStatus(rawSecondaryCandidate.value)
  if (info.isExcludedForbidden) return ''
  return info.fieldName || rawSecondaryCandidate.value
})

const hasActiveCombinationSelected = computed(() => Boolean(effectivePrimaryField.value))

// Campos disponibles para los Dropdowns y la Barra Rápida de Combinaciones
const availableDropdownFields = computed(() =>
  getStudioFieldsBySchemaMode(activeCsvSchemaMode.value, {
    includeWebHours: false,
    onlyDimensions: true,
  })
)

const baseVisibleDropdownFields = computed(() =>
  availableDropdownFields.value.filter(
    (f) => f.originStatus === FIELD_ORIGIN_STATUS.STANDARD_VISIBLE
  )
)

const extendedAllColumnsDropdownFields = computed(() =>
  availableDropdownFields.value.filter(
    (f) => f.originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS
  )
)

const qaRecommendedDropdownFields = computed(() =>
  availableDropdownFields.value.filter(
    (f) => f.originStatus === FIELD_ORIGIN_STATUS.MISSING_QA_RECOMMENDED
  )
)

const availableDateFields = computed(() =>
  getStudioFieldsBySchemaMode(activeCsvSchemaMode.value, {
    includeWebHours: false,
    onlyDates: true,
  })
)

// Chips mostrados en la barra superior de Creador Rápido según el esquema CSV elegido
const quickCombinationBarFields = computed(() =>
  availableDropdownFields.value.filter(
    (f) =>
      f.originStatus === FIELD_ORIGIN_STATUS.STANDARD_VISIBLE ||
      f.originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS
  )
)

// ============================================================================
// BARRA SUPERIOR DE COMBINACIONES: TILDAR / DESTILDAR SINCRONIZADO CON DROPDOWNS
// ============================================================================
function getQuickChipActiveRole(fieldKey) {
  if (!fieldKey) return ''
  if (effectivePrimaryField.value === fieldKey) return '1° Principal'
  if (effectiveSecondaryField.value === fieldKey) return '2° Cruce'
  if (kpiForm.calculationMode === 'date_diff') {
    if (kpiForm.startDateField === fieldKey) return 'Fecha Desde'
    if (kpiForm.endDateField === fieldKey) return 'Fecha Hasta'
  }
  const filterIdx = kpiForm.extraFilters.findIndex((f) => f.field === fieldKey)
  if (filterIdx >= 0) {
    return `Filtro ${filterIdx + 1}`
  }
  return ''
}

function toggleQuickCombinationChip(field) {
  if (!field?.key) return
  const key = field.key
  const activeRole = getQuickChipActiveRole(key)

  // 1. Si ya está tildado -> DESTILDAR sin borrar los demás campos seleccionados
  if (activeRole) {
    if (effectivePrimaryField.value === key) {
      if (effectiveSecondaryField.value) {
        kpiForm.dimensionSelectValue = kpiForm.secondarySelectValue
        kpiForm.manualPrimaryField = kpiForm.manualSecondaryField
        kpiForm.secondarySelectValue = ''
        kpiForm.manualSecondaryField = ''
      } else {
        kpiForm.dimensionSelectValue = ''
        kpiForm.manualPrimaryField = ''
      }
    } else if (effectiveSecondaryField.value === key) {
      kpiForm.secondarySelectValue = ''
      kpiForm.manualSecondaryField = ''
    } else if (
      kpiForm.calculationMode === 'date_diff' &&
      (kpiForm.startDateField === key || kpiForm.endDateField === key)
    ) {
      kpiForm.calculationMode = 'count'
    } else {
      kpiForm.extraFilters = kpiForm.extraFilters.filter((f) => f.field !== key)
    }
    return
  }

  // 2. Si NO está tildado -> TILDAR permitiendo 1°, 2°, Fechas y MÚLTIPLES Filtros (3°, 4°, 5°+ sin límite!)
  if (field.isDateField && effectivePrimaryField.value) {
    if (kpiForm.calculationMode !== 'date_diff') {
      kpiForm.calculationMode = 'date_diff'
      kpiForm.startDateField = key
      const altDate = availableDateFields.value.find((d) => d.key !== key)
      if (altDate && kpiForm.endDateField === key) {
        kpiForm.endDateField = altDate.key
      }
    } else {
      kpiForm.endDateField = key
    }
    return
  }

  if (!effectivePrimaryField.value) {
    kpiForm.dimensionSelectValue = key
    kpiForm.manualPrimaryField = ''
  } else if (!effectiveSecondaryField.value) {
    kpiForm.secondarySelectValue = key
    kpiForm.manualSecondaryField = ''
  } else {
    kpiForm.extraFilters = [...kpiForm.extraFilters, createExtraFilterEntry(key, '')]
  }
}

function addManualExtraFilterRow() {
  kpiForm.extraFilters = [...kpiForm.extraFilters, createExtraFilterEntry('', '')]
}

function removeExtraFilterRow(rowId) {
  kpiForm.extraFilters = kpiForm.extraFilters.filter((r) => r.id !== rowId)
}

function onExtraFilterFieldChange(row) {
  if (row) row.value = ''
}

const tickedCountInQuickBar = computed(
  () =>
    quickCombinationBarFields.value.filter((f) => Boolean(getQuickChipActiveRole(f.key)))
      .length
)

// Al volver a "Solo columnas visibles", limpiar campos exclusivos de "Todas las columnas" si estaban activos
watch(activeCsvSchemaMode, (nextMode) => {
  if (nextMode === CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY) {
    const allowedKeys = new Set(availableDropdownFields.value.map((f) => f.key))
    if (
      kpiForm.dimensionSelectValue &&
      kpiForm.dimensionSelectValue !== MANUAL_FIELD_SENTINEL &&
      !allowedKeys.has(kpiForm.dimensionSelectValue)
    ) {
      kpiForm.dimensionSelectValue = ''
    }
    if (
      kpiForm.secondarySelectValue &&
      kpiForm.secondarySelectValue !== MANUAL_FIELD_SENTINEL &&
      !allowedKeys.has(kpiForm.secondarySelectValue)
    ) {
      kpiForm.secondarySelectValue = ''
    }
    kpiForm.extraFilters = kpiForm.extraFilters.filter(
      (f) => !f.field || allowedKeys.has(f.field)
    )
    if (kpiForm.calculationMode === 'points_sum' || kpiForm.calculationMode === 'points_avg') {
      kpiForm.calculationMode = 'count'
    }
    const allowedDates = new Set(availableDateFields.value.map((f) => f.key))
    if (!allowedDates.has(kpiForm.startDateField)) kpiForm.startDateField = 'Start Date'
    if (!allowedDates.has(kpiForm.endDateField)) {
      kpiForm.endDateField = 'Fecha de Fin (DES) (date)'
    }
  }
})

watch(enableAppWebHoursField, (enabled) => {
  if (!enabled && kpiForm.calculationMode === 'hours') {
    kpiForm.calculationMode = 'count'
  }
})

watch(
  () => [
    effectivePrimaryField.value,
    effectiveSecondaryField.value,
    kpiForm.calculationMode,
    kpiForm.quickScopePreset,
    kpiForm.extraFilters.map((f) => `${f.field}:${f.value}`).join('|'),
  ],
  () => {
    hiddenDemoCategories.value = []
  }
)

// Auditorías de campos que realmente NO existen en origen (excluyendo los homologados válidos!)
const activeMissingOriginAudits = computed(() => {
  const candidates = [rawPrimaryCandidate.value, rawSecondaryCandidate.value]
  if (kpiForm.calculationMode === 'date_diff') {
    candidates.push(kpiForm.startDateField, kpiForm.endDateField)
  }
  for (const ef of kpiForm.extraFilters) {
    if (ef.field) candidates.push(ef.field)
  }

  const seen = new Set()
  const missing = []
  for (const rawName of candidates) {
    const clean = String(rawName || '').trim()
    if (!clean || seen.has(clean.toLowerCase())) continue
    seen.add(clean.toLowerCase())
    const info = inspectFieldOriginStatus(clean)
    if (!info.existsInStandardOrigin) {
      missing.push(info)
    }
  }
  return missing
})

// Si escribió un campo que SÍ existe en `Todas las columnas` estando en `Solo visibles`, activar `Todas las columnas` automáticamente
watch([primaryManualValidation, secondaryManualValidation], ([pVal, sVal]) => {
  for (const val of [pVal, sVal]) {
    if (
      val?.existsInStandardOrigin &&
      val.originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS
    ) {
      activeCsvSchemaMode.value = CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
    }
    if (
      val?.existsInStandardOrigin &&
      val.originStatus === FIELD_ORIGIN_STATUS.WEB_EXCLUSIVE
    ) {
      enableAppWebHoursField.value = true
    }
  }
})

function openOriginWarningModal(pendingSave = false) {
  if (activeMissingOriginAudits.value.length === 0) return
  originMissingModal.missingFields = activeMissingOriginAudits.value
  originMissingModal.pendingSaveAfterConfirm = pendingSave
  originMissingModal.isOpen = true
}

function onDropdownFieldChange(which) {
  const rawVal =
    which === 'primary' ? kpiForm.dimensionSelectValue : kpiForm.secondarySelectValue
  if (!rawVal || rawVal === MANUAL_FIELD_SENTINEL) return
  const audit = inspectFieldOriginStatus(rawVal)
  if (!audit.existsInStandardOrigin) {
    openOriginWarningModal(false)
  }
}

const studioDemoDataset = computed(() =>
  buildDemoRowsForStudio([kpiForm.manualPrimaryField, kpiForm.manualSecondaryField])
)

function getFilterValuesForField(targetCol) {
  if (!targetCol) return []
  const probe = executeCustomMetricRecipe(studioDemoDataset.value, {
    name: 'probe',
    dimensionField: targetCol,
    aggregationType: AGGREGATION_TYPES.COUNT,
    preferredChartType: CHART_TYPES.BAR,
  })
  return (probe.chartSeries?.labels || []).filter(Boolean)
}

// ============================================================================
// SELECCIÓN DE UNO, VARIOS O TODOS LOS GRÁFICOS
// ============================================================================
const areAllChartsSelected = computed(
  () => kpiForm.enabledChartTypes.length === ALL_SELECTABLE_CHART_TYPES.length
)

function isChartTypeEnabled(chartType) {
  return kpiForm.enabledChartTypes.includes(chartType)
}

function toggleChartTypeSelection(chartType) {
  const current = [...kpiForm.enabledChartTypes]
  if (current.includes(chartType)) {
    if (current.length <= 1) return
    kpiForm.enabledChartTypes = current.filter((t) => t !== chartType)
  } else {
    const nextSet = new Set([...current, chartType])
    kpiForm.enabledChartTypes = ALL_SELECTABLE_CHART_TYPES.filter((t) => nextSet.has(t))
  }
  if (!kpiForm.enabledChartTypes.includes(kpiForm.preferredChartType)) {
    kpiForm.preferredChartType = kpiForm.enabledChartTypes[0]
  }
  if (!kpiForm.enabledChartTypes.includes(activePreviewChartMode.value)) {
    activePreviewChartMode.value = kpiForm.preferredChartType
  }
}

function selectAllChartTypes() {
  kpiForm.enabledChartTypes = [...ALL_SELECTABLE_CHART_TYPES]
}

function selectSingleChartOnly(chartType) {
  kpiForm.enabledChartTypes = [chartType]
  kpiForm.preferredChartType = chartType
  activePreviewChartMode.value = chartType
}

function setDefaultChartMode(chartType) {
  if (!kpiForm.enabledChartTypes.includes(chartType)) {
    toggleChartTypeSelection(chartType)
  }
  kpiForm.preferredChartType = chartType
  activePreviewChartMode.value = chartType
}

const activeSelectedExampleId = ref('')

const QUICK_TEMPLATES = Object.freeze([
  {
    id: 'ej-urgencias-estado',
    badge: 'Ejemplo 1',
    label: 'Urgencias por Estado del Sprint',
    hint: 'Cruza Prioridad × Estado en Sección 1',
    name: 'Ejemplo: Nivel de Prioridad según Estado Actual',
    description: 'Muestra cuántas tareas urgentes, altas o normales hay en cada etapa del Sprint.',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_1,
    csvMode: CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY,
    dimensionField: 'Priority',
    secondaryDimensionField: 'Status',
    calculationMode: 'count',
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR, CHART_TYPES.AREA],
    preferredChartType: CHART_TYPES.BAR,
    quickScopePreset: 'ALL',
  },
  {
    id: 'ej-bugs-modulo',
    badge: 'Ejemplo 2',
    label: 'Fallas Concentradas por Módulo',
    hint: 'Filtra Bugs agrupados por Historia / Módulo',
    name: 'Ejemplo: Bugs Detectados por Módulo Funcional',
    description: 'Identifica qué módulos o historias concentran más errores reportados.',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_2,
    csvMode: CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY,
    dimensionField: 'Parent Name',
    secondaryDimensionField: '',
    calculationMode: 'count',
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR],
    preferredChartType: CHART_TYPES.DOUGHNUT,
    quickScopePreset: 'BUGS',
  },
  {
    id: 'ej-tableros-lista',
    badge: 'Ejemplo 3',
    label: 'Volumen por Tablero / Lista ClickUp',
    hint: 'Usa Lista × Tipo (CSV Todas las columnas)',
    name: 'Ejemplo: Carga Operativa por Tablero ClickUp',
    description: 'Compara el volumen de Historias, Tareas y Bugs entre cada Lista de ClickUp.',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_3,
    csvMode: CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS,
    dimensionField: 'List',
    secondaryDimensionField: 'Task Type',
    calculationMode: 'count',
    enabledChartTypes: [CHART_TYPES.BAR, CHART_TYPES.AREA],
    preferredChartType: CHART_TYPES.BAR,
    quickScopePreset: 'ALL',
  },
  {
    id: 'ej-revisiones-mr',
    badge: 'Ejemplo 4',
    label: 'Revisiones de Código por Aprobador',
    hint: 'Cruza Aprobador MR × Complejidad',
    name: 'Ejemplo: Revisiones MR según Complejidad',
    description: 'Evalúa quién está revisando los entregables de mayor dificultad técnica.',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_4,
    csvMode: CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY,
    dimensionField: 'Aprobador MR (users)',
    secondaryDimensionField: 'Complejidad (drop down)',
    calculationMode: 'count',
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR, CHART_TYPES.AREA],
    preferredChartType: CHART_TYPES.DOUGHNUT,
    quickScopePreset: 'ALL',
  },
])

function applyQuickTemplate(tpl) {
  activeSelectedExampleId.value = tpl.id
  kpiForm.editingId = ''
  activeCsvSchemaMode.value = tpl.csvMode
  kpiForm.name = tpl.name
  kpiForm.description = tpl.description
  kpiForm.targetSection = tpl.targetSection
  kpiForm.dimensionSelectValue = tpl.dimensionField
  kpiForm.manualPrimaryField = ''
  kpiForm.secondarySelectValue = tpl.secondaryDimensionField
  kpiForm.manualSecondaryField = ''
  kpiForm.calculationMode = tpl.calculationMode
  kpiForm.enabledChartTypes = [...tpl.enabledChartTypes]
  kpiForm.preferredChartType = tpl.preferredChartType
  activePreviewChartMode.value = tpl.preferredChartType
  kpiForm.quickScopePreset = tpl.quickScopePreset
  kpiForm.extraFilters = []
  hiddenDemoCategories.value = []
  formErrorMessage.value = ''
  saveBannerMessage.value = ''
}

function buildRecipePayloadFromForm() {
  const prim = effectivePrimaryField.value
  if (!prim) return null

  const filters = []
  if (kpiForm.quickScopePreset === 'BUGS') {
    filters.push({
      field: 'Task Type',
      operator: FILTER_OPERATORS.EQUALS,
      value: 'Bug / Error',
    })
  } else if (kpiForm.quickScopePreset === 'HUS') {
    filters.push({
      field: 'Task Type',
      operator: FILTER_OPERATORS.EQUALS,
      value: 'Historia de Usuario',
    })
  } else if (kpiForm.quickScopePreset === 'OPEN') {
    filters.push({
      field: 'Status',
      operator: FILTER_OPERATORS.NOT_EQUALS,
      value: 'aprobado',
    })
  }

  for (const ef of kpiForm.extraFilters) {
    if (ef.field && ef.value) {
      filters.push({
        field: ef.field,
        operator: FILTER_OPERATORS.EQUALS,
        value: ef.value,
      })
    }
  }

  let aggregationType = AGGREGATION_TYPES.COUNT
  let metricTargetField = ''
  let endDateField = ''
  let unitType = UNIT_TYPES.COUNT

  if (kpiForm.calculationMode === 'percentage') {
    aggregationType = AGGREGATION_TYPES.PERCENTAGE
    unitType = UNIT_TYPES.PERCENTAGE
  } else if (kpiForm.calculationMode === 'date_diff') {
    aggregationType = AGGREGATION_TYPES.AVERAGE
    metricTargetField = kpiForm.startDateField || 'Start Date'
    endDateField = kpiForm.endDateField || 'Fecha de Fin (DES) (date)'
    unitType = UNIT_TYPES.DAYS
  } else if (kpiForm.calculationMode === 'points_sum') {
    aggregationType = AGGREGATION_TYPES.SUM
    metricTargetField = 'Sprint Points'
    unitType = UNIT_TYPES.COUNT
  } else if (kpiForm.calculationMode === 'points_avg') {
    aggregationType = AGGREGATION_TYPES.AVERAGE
    metricTargetField = 'Sprint Points'
    unitType = UNIT_TYPES.COUNT
  } else if (kpiForm.calculationMode === 'hours' && enableAppWebHoursField.value) {
    aggregationType = AGGREGATION_TYPES.SUM
    metricTargetField = 'Time Logged'
    unitType = UNIT_TYPES.HOURS
  }

  const normalizedEnabled = resolveValidEnabledChartTypes(
    kpiForm.enabledChartTypes,
    kpiForm.preferredChartType
  )
  const resolvedPreferred = normalizedEnabled.includes(kpiForm.preferredChartType)
    ? kpiForm.preferredChartType
    : normalizedEnabled[0]

  const sec = effectiveSecondaryField.value

  return {
    id: kpiForm.editingId || undefined,
    name: kpiForm.name.trim() || 'Nuevo KPI (Vista Demo)',
    description: kpiForm.description.trim(),
    targetSection: kpiForm.targetSection,
    dimensionField: prim,
    secondaryDimensionField: sec && sec !== prim ? sec : '',
    aggregationType,
    metricTargetField,
    startDateField: kpiForm.calculationMode === 'date_diff' ? metricTargetField : '',
    endDateField,
    unitType,
    filterCriteria: filters,
    enabledChartTypes: normalizedEnabled,
    preferredChartType: resolvedPreferred,
    isPinnedGlobal: true,
  }
}

// ============================================================================
// MOTOR DE TORTA / GRÁFICA DEMO: INICIA EN DATA 0 Y SE RELLENA AL SELECCIONAR
// ============================================================================
const activeTheme = computed(
  () => CHART_THEMES[DEFAULT_THEME_KEY] || Object.values(CHART_THEMES)[0]
)

function buildZeroStateChartOption(chartMode) {
  const echartMode = chartMode === 'doughnut' ? 'donut' : chartMode
  if (echartMode === 'donut') {
    return {
      animation: true,
      tooltip: { show: false },
      title: {
        text: '0',
        subtext: 'Sin campos aún',
        left: 'center',
        top: '39%',
        textStyle: {
          color: '#94A3B8',
          fontSize: 28,
          fontWeight: 800,
          fontFamily: 'Inter, system-ui, sans-serif',
        },
        subtextStyle: {
          color: '#64748B',
          fontSize: 11,
          fontWeight: 600,
        },
      },
      series: [
        {
          type: 'pie',
          radius: ['54%', '74%'],
          center: ['50%', '50%'],
          silent: true,
          label: {
            show: true,
            position: 'outside',
            color: '#64748B',
            fontSize: 11,
            formatter: 'Data 0 · Tilda campos para rellenar',
          },
          labelLine: {
            show: true,
            lineStyle: { color: '#334155' },
          },
          itemStyle: {
            color: '#162137',
            borderColor: '#263654',
            borderWidth: 2,
          },
          data: [{ value: 1, name: 'Data 0' }],
        },
      ],
    }
  }

  return buildEChartOption({
    mode: echartMode,
    items: [{ key: 'z0', name: 'Sin campos seleccionados (0)', color: '#334155' }],
    series: [{ key: 's0', name: 'Data 0', color: '#334155', values: [0] }],
    distributed: true,
    donutValues: [0],
    yMax: 5,
    formatValue: () => '0',
    formatAxis: (v) => `${v}`,
  })
}

function buildInteractiveDemoChartModel(metric, chartMode, hiddenCategories = []) {
  if (!metric?.chartSeries) {
    return {
      isZeroPlaceholder: true,
      hasData: true,
      option: buildZeroStateChartOption(chartMode),
      filterChips: [],
      dynamicSummary: 0,
      unitLabel: 'tareas',
    }
  }

  const c = activeTheme.value.colors
  const palette = [
    c.primary,
    c.secondary,
    c.tertiary,
    '#2DD4BF',
    c.warning,
    '#34D399',
    c.danger,
    '#94A3B8',
  ]

  const modeKey = chartMode || metric.preferredChartType || 'doughnut'
  const echartMode = modeKey === 'doughnut' ? 'donut' : modeKey
  const modData = metric.chartSeries.modalities?.[modeKey] || {
    labels: metric.chartSeries.labels || [],
    datasets: metric.chartSeries.datasets || [],
  }

  const allLabels = Array.isArray(modData.labels) ? modData.labels : []
  const allDatasets = Array.isArray(modData.datasets) ? modData.datasets : []
  const hiddenSet = new Set(hiddenCategories || [])

  if (allLabels.length === 0 || allDatasets.length === 0) {
    return {
      isZeroPlaceholder: false,
      hasData: false,
      option: {},
      filterChips: [],
      dynamicSummary: 0,
      unitLabel: metric.unitLabel || 'tareas',
    }
  }

  const fmtVal = (v) => {
    const n = Number(v) || 0
    return Number.isInteger(n) ? `${n}` : n.toFixed(1).replace('.', ',')
  }

  const isMultiSeries = allDatasets.length > 1 && echartMode !== 'donut'

  if (isMultiSeries) {
    const fullSeries = allDatasets.map((ds, idx) => ({
      key: `ds-${idx}`,
      name: ds.label || `Serie ${idx + 1}`,
      color: palette[idx % palette.length],
      values: (ds.data || []).map((v) => Number(v) || 0),
    }))

    const filterChips = fullSeries.map((s) => ({
      label: s.name,
      color: s.color,
      value: Number(s.values.reduce((acc, n) => acc + n, 0).toFixed(1)),
      active: !hiddenSet.has(s.name),
    }))

    const visibleSeries = fullSeries.filter((s) => !hiddenSet.has(s.name))
    const flatVals = visibleSeries.flatMap((s) => s.values)
    const dynamicSummary = Number(flatVals.reduce((acc, n) => acc + n, 0).toFixed(1))

    if (visibleSeries.length === 0) {
      return {
        isZeroPlaceholder: false,
        hasData: false,
        option: {},
        filterChips,
        dynamicSummary: 0,
        unitLabel: metric.unitLabel || 'tareas',
      }
    }

    const items = allLabels.map((lbl, idx) => ({
      key: `lbl-${idx}`,
      name: String(lbl),
      color: palette[idx % palette.length],
    }))
    const maxVal = Math.max(0, ...flatVals)

    const opt = buildEChartOption({
      mode: echartMode,
      items,
      series: visibleSeries,
      distributed: false,
      donutValues: [],
      yMax: maxVal > 0 ? maxVal + Math.max(1, Math.ceil(maxVal * 0.25)) : 5,
      formatValue: fmtVal,
      formatAxis: fmtVal,
    })

    return {
      isZeroPlaceholder: false,
      hasData: flatVals.length > 0,
      option: opt,
      filterChips,
      dynamicSummary,
      unitLabel: metric.unitLabel || 'tareas',
    }
  }

  const rawValues = (allDatasets[0]?.data || []).map((v) => Number(v) || 0)
  const filterChips = allLabels.map((lbl, idx) => ({
    label: String(lbl),
    color: palette[idx % palette.length],
    value: rawValues[idx] ?? 0,
    active: !hiddenSet.has(String(lbl)),
  }))

  const activeIndices = allLabels
    .map((lbl, idx) => (!hiddenSet.has(String(lbl)) ? idx : -1))
    .filter((idx) => idx >= 0)

  if (activeIndices.length === 0) {
    return {
      isZeroPlaceholder: false,
      hasData: false,
      option: {},
      filterChips,
      dynamicSummary: 0,
      unitLabel: metric.unitLabel || 'tareas',
    }
  }

  const items = activeIndices.map((origIdx) => ({
    key: `lbl-${origIdx}`,
    name: String(allLabels[origIdx]),
    color: palette[origIdx % palette.length],
  }))
  const filteredValues = activeIndices.map((origIdx) => rawValues[origIdx] ?? 0)
  const dynamicSummary =
    hiddenSet.size > 0
      ? Number(filteredValues.reduce((acc, n) => acc + n, 0).toFixed(1))
      : metric.summaryValue

  const series = [
    {
      key: 'ds-0',
      name: allDatasets[0]?.label || 'Valor',
      color: palette[0],
      values: filteredValues,
    },
  ]
  const maxVal = Math.max(0, ...filteredValues)

  const opt = buildEChartOption({
    mode: echartMode,
    items,
    series,
    distributed: true,
    donutValues: filteredValues,
    donutCenter: {
      value: fmtVal(dynamicSummary),
      label: metric.unitLabel || 'Demo',
    },
    yMax: maxVal > 0 ? maxVal + Math.max(1, Math.ceil(maxVal * 0.25)) : 5,
    formatValue: fmtVal,
    formatAxis: fmtVal,
  })

  return {
    isZeroPlaceholder: false,
    hasData: echartMode === 'donut' ? filteredValues.some((v) => v > 0) : filteredValues.length > 0,
    option: opt,
    filterChips,
    dynamicSummary,
    unitLabel: metric.unitLabel || 'tareas',
  }
}

function toggleDemoCategoryChip(label) {
  if (!label) return
  if (hiddenDemoCategories.value.includes(label)) {
    hiddenDemoCategories.value = hiddenDemoCategories.value.filter((x) => x !== label)
  } else {
    hiddenDemoCategories.value = [...hiddenDemoCategories.value, label]
  }
}

function toggleInspectorCategoryChip(label) {
  if (!label) return
  if (hiddenInspectorCategories.value.includes(label)) {
    hiddenInspectorCategories.value = hiddenInspectorCategories.value.filter((x) => x !== label)
  } else {
    hiddenInspectorCategories.value = [...hiddenInspectorCategories.value, label]
  }
}

const liveDemoEvaluation = computed(() => {
  if (!hasActiveCombinationSelected.value) return null
  try {
    const spec = buildRecipePayloadFromForm()
    if (!spec) return null
    return executeCustomMetricRecipe(studioDemoDataset.value, spec, {
      isWebSquad: enableAppWebHoursField.value,
      squadId: enableAppWebHoursField.value ? '004' : 'demo-squad',
    })
  } catch {
    return null
  }
})

const liveDemoChartModel = computed(() =>
  buildInteractiveDemoChartModel(
    liveDemoEvaluation.value,
    activePreviewChartMode.value,
    hiddenDemoCategories.value
  )
)

const activeFormFilterBadges = computed(() => {
  const badges = []
  if (kpiForm.quickScopePreset === 'BUGS') badges.push('Recorte: Solo Bugs / Errores')
  if (kpiForm.quickScopePreset === 'HUS') badges.push('Recorte: Solo Historias (HU)')
  if (kpiForm.quickScopePreset === 'OPEN') badges.push('Recorte: Solo Abiertas')
  for (const ef of kpiForm.extraFilters) {
    const spName = formatSpanishFieldLabel(ef.field)
    if (ef.field && ef.value) {
      badges.push(`${spName} = ${ef.value}`)
    } else if (ef.field) {
      badges.push(`Filtro listo: ${spName}`)
    }
  }
  return badges
})

const selectedTargetSectionMeta = computed(
  () =>
    KPI_DASHBOARD_SECTIONS.find((s) => s.key === kpiForm.targetSection) ||
    KPI_DASHBOARD_SECTIONS[0]
)

// ============================================================================
// RESET COMPLETO (DEVUELVE A DATA 0 Y SECCIÓN 1) + GUARDADO
// ============================================================================
function executeFullReset() {
  activeSelectedExampleId.value = ''
  kpiForm.editingId = ''
  kpiForm.name = ''
  kpiForm.description = ''
  kpiForm.targetSection = KPI_DASHBOARD_SECTION_KEYS.SECTION_1
  activeCsvSchemaMode.value = CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY
  enableAppWebHoursField.value = false
  kpiForm.dimensionSelectValue = ''
  kpiForm.manualPrimaryField = ''
  kpiForm.secondarySelectValue = ''
  kpiForm.manualSecondaryField = ''
  kpiForm.calculationMode = 'count'
  kpiForm.startDateField = 'Start Date'
  kpiForm.endDateField = 'Fecha de Fin (DES) (date)'
  kpiForm.enabledChartTypes = [...ALL_SELECTABLE_CHART_TYPES]
  kpiForm.preferredChartType = CHART_TYPES.DOUGHNUT
  activePreviewChartMode.value = CHART_TYPES.DOUGHNUT
  kpiForm.quickScopePreset = 'ALL'
  kpiForm.extraFilters = []
  hiddenDemoCategories.value = []
  formErrorMessage.value = ''
  saveBannerMessage.value = ''
}

async function persistKpiNow() {
  try {
    const payload = buildRecipePayloadFromForm()
    if (!payload) return
    const wasEditing = Boolean(kpiForm.editingId)

    await metricsStore.saveAndEvaluateCustomRecipe(payload, 'global-studio', {
      isWebSquad: enableAppWebHoursField.value,
      squadName: enableAppWebHoursField.value ? 'App Web' : '',
    })

    const secObj = KPI_DASHBOARD_SECTIONS.find((s) => s.key === payload.targetSection)
    const hasMissing = activeMissingOriginAudits.value.length > 0
    saveBannerMessage.value = wasEditing
      ? `KPI «${payload.name}» actualizado en ${secObj?.shortLabel || 'Sección 1'}.`
      : hasMissing
        ? `KPI «${payload.name}» creado en ${secObj?.shortLabel || 'Sección 1'} (mostrará «Falta campo en origen» hasta crear la columna en ClickUp).`
        : `KPI «${payload.name}» creado y listo para pintarse en ${secObj?.shortLabel || 'Sección 1'}.`

    originMissingModal.isOpen = false
    originMissingModal.pendingSaveAfterConfirm = false
    executeFullReset()
  } catch (err) {
    formErrorMessage.value = err?.message || 'No se pudo guardar el KPI.'
  }
}

async function handleSaveKpiClick() {
  formErrorMessage.value = ''
  saveBannerMessage.value = ''

  if (!kpiForm.name.trim()) {
    formErrorMessage.value = 'Escribe un nombre descriptivo para el nuevo KPI.'
    return
  }
  if (primaryManualValidation.value?.isExcludedForbidden || secondaryManualValidation.value?.isExcludedForbidden) {
    formErrorMessage.value =
      'Due Date está excluida por regla del negocio. Selecciona otra fecha operativa.'
    return
  }
  if (!effectivePrimaryField.value) {
    formErrorMessage.value =
      'Tilda al menos un campo arriba o selecciónalo en «Campo Principal» para armar el KPI.'
    return
  }

  if (activeMissingOriginAudits.value.length > 0 && !kpiForm.editingId) {
    openOriginWarningModal(true)
    return
  }

  await persistKpiNow()
}

function loadExistingKpiIntoForm(recipe) {
  if (!recipe || recipe.isNative) return
  inspectedKpiModal.isOpen = false

  const catalogAllKeys = new Set(STUDIO_CSV_FIELDS_CATALOG.map((f) => f.key))
  const extendedKeys = new Set(
    STUDIO_CSV_FIELDS_CATALOG.filter(
      (f) => f.originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS
    ).map((f) => f.key)
  )

  if (
    extendedKeys.has(recipe.dimensionField) ||
    extendedKeys.has(recipe.secondaryDimensionField) ||
    extendedKeys.has(recipe.startDateField) ||
    extendedKeys.has(recipe.endDateField)
  ) {
    activeCsvSchemaMode.value = CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
  }

  kpiForm.editingId = recipe.id
  kpiForm.name = recipe.name || ''
  kpiForm.description = recipe.description || ''
  kpiForm.targetSection = recipe.targetSection || KPI_DASHBOARD_SECTION_KEYS.SECTION_1

  if (catalogAllKeys.has(recipe.dimensionField)) {
    kpiForm.dimensionSelectValue = recipe.dimensionField
    kpiForm.manualPrimaryField = ''
  } else {
    kpiForm.dimensionSelectValue = MANUAL_FIELD_SENTINEL
    kpiForm.manualPrimaryField = recipe.dimensionField || ''
  }

  if (!recipe.secondaryDimensionField) {
    kpiForm.secondarySelectValue = ''
    kpiForm.manualSecondaryField = ''
  } else if (catalogAllKeys.has(recipe.secondaryDimensionField)) {
    kpiForm.secondarySelectValue = recipe.secondaryDimensionField
    kpiForm.manualSecondaryField = ''
  } else {
    kpiForm.secondarySelectValue = MANUAL_FIELD_SENTINEL
    kpiForm.manualSecondaryField = recipe.secondaryDimensionField
  }

  const enabled = resolveValidEnabledChartTypes(
    recipe.enabledChartTypes,
    recipe.preferredChartType
  )
  kpiForm.enabledChartTypes = [...enabled]
  kpiForm.preferredChartType = enabled.includes(recipe.preferredChartType)
    ? recipe.preferredChartType
    : enabled[0]
  activePreviewChartMode.value = kpiForm.preferredChartType

  if (recipe.unitType === UNIT_TYPES.HOURS) {
    enableAppWebHoursField.value = true
    kpiForm.calculationMode = 'hours'
  } else if (recipe.unitType === UNIT_TYPES.DAYS) {
    kpiForm.calculationMode = 'date_diff'
    kpiForm.startDateField = recipe.startDateField || recipe.metricTargetField || 'Start Date'
    kpiForm.endDateField = recipe.endDateField || 'Fecha de Fin (DES) (date)'
  } else if (recipe.metricTargetField === 'Sprint Points') {
    activeCsvSchemaMode.value = CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
    kpiForm.calculationMode =
      recipe.aggregationType === AGGREGATION_TYPES.AVERAGE ? 'points_avg' : 'points_sum'
  } else if (recipe.aggregationType === AGGREGATION_TYPES.PERCENTAGE) {
    kpiForm.calculationMode = 'percentage'
  } else {
    kpiForm.calculationMode = 'count'
  }

  kpiForm.quickScopePreset = 'ALL'
  const restoredExtraFilters = []
  for (const f of recipe.filterCriteria || []) {
    if (f.field === 'Task Type' && f.value === 'Bug / Error') {
      kpiForm.quickScopePreset = 'BUGS'
    } else if (f.field === 'Task Type' && f.value === 'Historia de Usuario') {
      kpiForm.quickScopePreset = 'HUS'
    } else if (f.field === 'Status' && f.operator === FILTER_OPERATORS.NOT_EQUALS) {
      kpiForm.quickScopePreset = 'OPEN'
    } else if (f.field && f.value) {
      if (extendedKeys.has(f.field)) {
        activeCsvSchemaMode.value = CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
      }
      restoredExtraFilters.push(createExtraFilterEntry(f.field, String(f.value)))
    }
  }
  kpiForm.extraFilters = restoredExtraFilters

  if (typeof window !== 'undefined') {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

function handleQuickMoveSection(recipe, newSectionKey) {
  if (!recipe?.id || recipe.isNative || !newSectionKey) return
  metricsStore.updateCustomRecipeSection(recipe.id, newSectionKey)
}

function requestDeleteKpiWithPin(recipe) {
  if (!recipe?.id || recipe.isNative) return
  inspectedKpiModal.isOpen = false
  kpiPendingDelete.value = recipe
  isDeletePinModalOpen.value = true
}

function confirmDeleteKpiAfterPin(target) {
  const id = target?.id || kpiPendingDelete.value?.id
  if (!id) return
  metricsStore.deleteCustomRecipeWithPin(
    id,
    KPI_ADMIN_DELETE_PIN,
    target?.scopeSprintId || ''
  )
  if (kpiForm.editingId === id) {
    executeFullReset()
  }
  saveBannerMessage.value = `El KPI «${target?.name || 'seleccionado'}» fue eliminado correctamente.`
  kpiPendingDelete.value = null
}

// ============================================================================
// DOS SECCIONES INFERIORES SEPARADAS
// ============================================================================
const allCustomCatalogItems = computed(() =>
  (metricsStore.allSavedCustomRecipes || []).map((r) => {
    const enabled = resolveValidEnabledChartTypes(
      r.enabledChartTypes,
      r.preferredChartType
    )
    const fields = [
      r.dimensionField,
      r.secondaryDimensionField,
      r.startDateField,
      r.endDateField,
    ].filter(Boolean)

    const missingOriginList = fields
      .map((f) => inspectFieldOriginStatus(f))
      .filter((info) => !info.existsInStandardOrigin)

    return {
      ...r,
      isNative: false,
      code: 'CUSTOM',
      hasMissingOriginFields: missingOriginList.length > 0,
      originStatusBadge:
        missingOriginList.length > 0 ? 'Falta campo en origen' : '',
      whatItMeasures:
        r.description ||
        `Indicador personalizado agrupado por «${r.dimensionField}»${r.secondaryDimensionField ? ` × «${r.secondaryDimensionField}»` : ''}.`,
      formulaSummary:
        r.unitType === UNIT_TYPES.DAYS
          ? `Promedio de días entre «${r.startDateField || 'Start Date'}» y «${r.endDateField || 'Fecha Fin'}».`
          : r.aggregationType === AGGREGATION_TYPES.PERCENTAGE
            ? `Participación porcentual (%) por «${r.dimensionField}».`
            : r.unitType === UNIT_TYPES.HOURS
              ? `Suma de horas (Time Logged App Web) por «${r.dimensionField}».`
              : `Conteo neto de entregables por «${r.dimensionField}».`,
      fieldsUsed: Array.from(new Set(fields)),
      enabledChartTypes: enabled,
      demoRecipe: r,
    }
  })
)

const filteredCustomKpiItems = computed(() => {
  if (customSectionFilter.value === 'ALL') return allCustomCatalogItems.value
  return allCustomCatalogItems.value.filter(
    (it) => it.targetSection === customSectionFilter.value
  )
})

const filteredNativeKpiItems = computed(() => {
  if (nativeSectionFilter.value === 'ALL') return NATIVE_DASHBOARD_KPIS_CATALOG
  return NATIVE_DASHBOARD_KPIS_CATALOG.filter(
    (it) => it.targetSection === nativeSectionFilter.value
  )
})

function countCustomBySection(secKey) {
  return allCustomCatalogItems.value.filter((it) => it.targetSection === secKey).length
}

function countNativeBySection(secKey) {
  return NATIVE_DASHBOARD_KPIS_CATALOG.filter((it) => it.targetSection === secKey).length
}

function resolveSectionMeta(sectionKey) {
  return (
    KPI_DASHBOARD_SECTIONS.find((s) => s.key === sectionKey) ||
    KPI_DASHBOARD_SECTIONS[0]
  )
}

function formatEnabledChartsLabel(chartTypes = []) {
  const map = { doughnut: 'Torta', bar: 'Barras', area: 'Área' }
  return chartTypes.map((t) => map[t] || t).join(' · ')
}

function openKpiInspectorModal(kpiItem) {
  if (!kpiItem) return
  inspectedKpiModal.item = kpiItem
  hiddenInspectorCategories.value = []
  const enabled = kpiItem.enabledChartTypes || [CHART_TYPES.DOUGHNUT]
  const pref = kpiItem.demoRecipe?.preferredChartType || enabled[0]
  inspectedKpiModal.activeChartMode = enabled.includes(pref) ? pref : enabled[0]
  inspectedKpiModal.isOpen = true
}

const inspectedKpiDemoEval = computed(() => {
  if (!inspectedKpiModal.isOpen || !inspectedKpiModal.item?.demoRecipe) return null
  const customCols = inspectedKpiModal.item.fieldsUsed || []
  const rows = buildDemoRowsForStudio(customCols)
  return executeCustomMetricRecipe(rows, inspectedKpiModal.item.demoRecipe, {
    isWebSquad: true,
    squadId: '004',
  })
})

const inspectedKpiChartModel = computed(() =>
  buildInteractiveDemoChartModel(
    inspectedKpiDemoEval.value,
    inspectedKpiModal.activeChartMode,
    hiddenInspectorCategories.value
  )
)
</script>

<template>
  <MainLayout
    v-model:mobile-open="isMobileMenuOpen"
    active-menu="create-kpi"
    :areas-count="areasStore.areas.length"
  >
    <div class="space-y-5 w-full max-w-none">
      <AppBreadcrumbBar :items="breadcrumbItems" />

      <!-- CABECERA + CREADOR RÁPIDO DE COMBINACIONES (TILDAR / DESTILDAR ILIMITADO) -->
      <header
        class="studio-surface rounded-xl p-4 space-y-3.5 transition-all"
        :class="
          tutorialState.isOpen && (currentTutorialStep.zone === 'csv' || currentTutorialStep.zone === 'quickbar')
            ? 'ring-2 ring-cyan-400 shadow-[0_0_32px_rgba(34,211,238,0.28)]'
            : ''
        "
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="space-y-1">
            <div class="inline-flex items-center gap-2">
              <span class="h-2.5 w-2.5 rounded-full bg-lime-400 shadow-[0_0_8px_rgba(163,230,53,0.75)]" />
              <h1 class="text-base sm:text-lg font-bold text-white">
                Estudio de Creación y Catálogo de KPIs por Sección
              </h1>
            </div>
            <p class="text-xs text-slate-400">
              Tilda 1, 2, 3 o más campos arriba: la gráfica inicia en 0 y se rellena dinámicamente según tus ejes y filtros combinados.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <!-- BOTÓN TUTORIAL INTERACTIVO PASO A PASO -->
            <button
              type="button"
              class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-kpi font-extrabold transition"
              :class="
                tutorialState.isOpen
                  ? 'border-lime-300 bg-lime-400 text-slate-950 shadow-[0_0_16px_rgba(163,230,53,0.4)]'
                  : 'border-lime-400/50 bg-lime-500/12 hover:bg-lime-500/22 text-lime-300'
              "
              @click="tutorialState.isOpen ? closeInteractiveTutorial() : startInteractiveTutorial()"
            >
              <Sparkles class="w-3.5 h-3.5" />
              <span>{{ tutorialState.isOpen ? 'Cerrar Tutorial' : '¿Cómo funciona? · Tutorial Interactivo' }}</span>
            </button>

            <button
              type="button"
              class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/10 hover:bg-cyan-500/20 px-3 py-1.5 text-xs font-kpi font-bold text-cyan-300 transition"
              @click="router.push('/dashboard')"
            >
              <span>Ir a Portafolios</span>
            </button>
          </div>
        </div>

        <!-- Selector de los DOS tipos reales de CSV del motor + Creador Rápido Tildable -->
        <div class="pt-3 border-t border-white/[0.07] space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-2">
              <div
                data-studio-guide-tip
                class="relative inline-flex items-center gap-1.5"
                @mouseenter="onGuideEnter('tip_csv')"
                @mouseleave="onGuideLeave('tip_csv')"
                @click.stop
              >
                <FileSpreadsheet class="w-4 h-4 text-cyan-300 shrink-0" />
                <span class="text-[11px] font-kpi font-bold uppercase tracking-wider text-slate-200">
                  Esquema de Descarga CSV ClickUp:
                </span>
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center justify-center w-4 h-4 rounded-full border border-white/15 bg-[#0d1424] text-slate-400 hover:text-cyan-300"
                  @click.stop="toggleGuidePin('tip_csv')"
                >
                  <Info class="w-2.5 h-2.5" />
                </button>

                <!-- TOOLTIP VISUAL CON SIGNIFICADO DE COLORES Y ESTRELLA ★ TODAS -->
                <div
                  v-show="isGuideOpen('tip_csv')"
                  role="dialog"
                  class="absolute left-0 top-full mt-1.5 w-80 sm:w-[420px] rounded-xl bg-[#0B0F19]/98 border border-sky-400/60 p-3.5 text-left shadow-[0_20px_50px_rgba(0,0,0,0.95)] z-[120]"
                  @click.stop
                >
                  <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                    <span class="text-[10.5px] font-bold font-kpi text-cyan-300 uppercase">
                      Guía de Colores, Selección Múltiple y «★ Todas»
                    </span>
                    <span class="rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] text-slate-300">
                      {{ isGuidePinned('tip_csv') ? '📌 Fijo en pantalla' : '📌 Clic para fijar' }}
                    </span>
                  </div>
                  <div class="mt-2.5 space-y-2 text-[11px] text-slate-200 leading-relaxed">
                    <p>
                      <strong class="text-lime-300">¿Qué significa «★ Todas»?</strong> Esos campos solo vienen cuando exportas de ClickUp con <em>«Todas las columnas»</em>. Los que no tienen estrella vienen siempre en ambos CSV.
                    </p>
                    <div class="rounded-lg border border-white/[0.08] bg-[#111827] p-2 space-y-1">
                      <span class="block text-[10px] font-kpi font-bold uppercase text-slate-400">Significado de cada color al tildar:</span>
                      <div class="flex items-center gap-2">
                        <span class="rounded bg-cyan-400 px-1.5 py-0.2 text-[9.5px] font-black text-slate-950">✓ 1° Principal</span>
                        <span>Eje base / rebanadas de la gráfica.</span>
                      </div>
                      <div class="flex items-center gap-2">
                        <span class="rounded bg-lime-400 px-1.5 py-0.2 text-[9.5px] font-black text-slate-950">✓ 2° Cruce</span>
                        <span>Sub-series para cruzar 2 datos a la vez.</span>
                      </div>
                      <div class="flex items-center gap-2">
                        <span class="rounded bg-amber-400 px-1.5 py-0.2 text-[9.5px] font-black text-slate-950">✓ Desde / Hasta</span>
                        <span>Rango para medir promedio de días.</span>
                      </div>
                      <div class="flex items-center gap-2">
                        <span class="rounded bg-emerald-400 px-1.5 py-0.2 text-[9.5px] font-black text-slate-950">✓ Filtro 1, 2, 3+</span>
                        <span>Filtros acumulables (puedes tildar 4, 5 o más).</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div class="inline-flex flex-wrap items-center rounded-lg bg-[#0B0F17] border border-white/10 p-1 gap-1">
                <button
                  type="button"
                  class="cursor-pointer rounded-md px-3 py-1.5 text-xs font-kpi font-bold transition-all"
                  :class="
                    activeCsvSchemaMode === CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY
                      ? 'bg-cyan-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.3)]'
                      : 'text-slate-300 hover:text-white'
                  "
                  @click="activeCsvSchemaMode = CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY"
                >
                  CSV: Solo columnas visibles ({{ OFFICIAL_VISIBLE_RAW_COLUMNS.length }} cols. ClickUp)
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-md px-3 py-1.5 text-xs font-kpi font-bold transition-all"
                  :class="
                    activeCsvSchemaMode === CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
                      ? 'bg-lime-400 text-slate-950 shadow-[0_0_12px_rgba(163,230,53,0.3)]'
                      : 'text-slate-300 hover:text-white'
                  "
                  @click="activeCsvSchemaMode = CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS"
                >
                  CSV: Todas las columnas ({{ OFFICIAL_ALL_RAW_COLUMNS.length }} cols. ClickUp)
                </button>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-kpi font-semibold transition"
                :class="
                  enableAppWebHoursField
                    ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
                    : 'border-white/10 bg-[#0B0F17] text-slate-400 hover:text-slate-200'
                "
                @click="enableAppWebHoursField = !enableAppWebHoursField"
              >
                <span
                  class="w-2 h-2 rounded-full"
                  :class="enableAppWebHoursField ? 'bg-sky-400' : 'bg-slate-600'"
                />
                <span>Horas App Web {{ enableAppWebHoursField ? 'Activas' : '(Opcional)' }}</span>
              </button>
            </div>
          </div>

          <!-- BARRA DE CREADOR RÁPIDO MULTI-SELECCIÓN (TILDAR / DESTILDAR COMBINACIONES) -->
          <div
            class="rounded-xl border p-2.5 space-y-2 transition-colors"
            :class="
              activeCsvSchemaMode === CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
                ? 'border-lime-400/35 bg-lime-500/[0.05]'
                : 'border-cyan-400/25 bg-cyan-500/[0.04]'
            "
          >
            <div class="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-kpi font-bold text-slate-200">
                  Creador Rápido (Sin límite de 3): Tilda 1°, 2° y todos los filtros que necesites:
                </span>
                <!-- Mini leyenda permanente de colores -->
                <span class="hidden sm:inline-flex items-center gap-1.5 text-[9.5px] text-slate-400">
                  <span class="inline-flex items-center gap-1"><i class="w-2 h-2 rounded-full bg-cyan-400 inline-block" />1° Eje</span>
                  <span>·</span>
                  <span class="inline-flex items-center gap-1"><i class="w-2 h-2 rounded-full bg-lime-400 inline-block" />2° Cruce</span>
                  <span>·</span>
                  <span class="inline-flex items-center gap-1"><i class="w-2 h-2 rounded-full bg-amber-400 inline-block" />Fechas</span>
                  <span>·</span>
                  <span class="inline-flex items-center gap-1"><i class="w-2 h-2 rounded-full bg-emerald-400 inline-block" />3°+ Filtros</span>
                </span>
              </div>
              <span class="font-mono text-cyan-300">
                {{ tickedCountInQuickBar }} {{ tickedCountInQuickBar === 1 ? 'campo tildado' : 'campos tildados' }}
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="chip in quickCombinationBarFields"
                :key="`qbar-${chip.key}`"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10.5px] font-semibold transition-all"
                :class="
                  getQuickChipActiveRole(chip.key) === '1° Principal'
                    ? 'border-cyan-300 bg-cyan-400 text-slate-950 font-extrabold shadow-[0_0_12px_rgba(34,211,238,0.35)]'
                    : getQuickChipActiveRole(chip.key) === '2° Cruce'
                      ? 'border-lime-300 bg-lime-400 text-slate-950 font-extrabold shadow-[0_0_12px_rgba(163,230,53,0.35)]'
                      : getQuickChipActiveRole(chip.key).startsWith('Filtro')
                        ? 'border-emerald-300 bg-emerald-400 text-slate-950 font-extrabold shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                        : getQuickChipActiveRole(chip.key)
                          ? 'border-amber-300 bg-amber-400 text-slate-950 font-extrabold'
                          : chip.originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS
                            ? 'border-lime-400/35 bg-[#0B0F17] text-lime-200 hover:border-lime-300 hover:bg-lime-500/15'
                            : 'border-cyan-400/25 bg-[#0B0F17] text-slate-200 hover:border-cyan-300 hover:bg-cyan-500/15'
                "
                @click="toggleQuickCombinationChip(chip)"
              >
                <span
                  class="inline-flex items-center justify-center w-3.5 h-3.5 rounded border text-[9px]"
                  :class="
                    getQuickChipActiveRole(chip.key)
                      ? 'border-slate-950 bg-slate-950/20 text-slate-950'
                      : 'border-slate-600 bg-slate-900/80 text-transparent'
                  "
                >
                  ✓
                </span>
                <span>{{ chip.shortChipLabel || chip.key }}</span>
                <span
                  v-if="getQuickChipActiveRole(chip.key)"
                  class="rounded bg-slate-950/20 px-1 py-0.2 text-[9px] font-mono font-black"
                >
                  {{ getQuickChipActiveRole(chip.key) }}
                </span>
                <span
                  v-else-if="chip.originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS"
                  class="text-[9px] font-mono text-lime-400/90"
                >
                  ★ Todas
                </span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <!-- ================================================================== -->
      <!-- CONSTRUCTOR (IZQ) + TORTA DEMO DESDE DATA 0 A DINÁMICA (DER)       -->
      <!-- ================================================================== -->
      <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <!-- COLUMNA IZQUIERDA (7 cols) -->
        <section class="xl:col-span-7 studio-card rounded-xl p-4 sm:p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
            <div>
              <h2 class="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles class="w-4 h-4 text-cyan-400" />
                <span>{{ kpiForm.editingId ? 'Editar KPI Personalizado' : 'Configurar Nuevo KPI' }}</span>
              </h2>
              <p class="text-[11.5px] text-slate-400 mt-0.5">
                Por defecto se ubica en Sección 1. Tilda arriba o selecciona abajo para poblar la gráfica desde cero.
              </p>
            </div>

            <button
              type="button"
              class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/12 hover:bg-amber-500/25 px-3 py-1.5 text-xs font-kpi font-bold text-amber-200 transition"
              title="Limpia toda la selección y devuelve la gráfica DEMO a 0"
              @click="executeFullReset"
            >
              <RotateCcw class="w-3.5 h-3.5" />
              <span>Reset Completo</span>
            </button>
          </div>

          <!-- BLOQUE DESTACADO Y VISIBLE DE EJEMPLOS PRÁCTICOS EN 1 CLIC -->
          <div class="rounded-xl border border-cyan-400/35 bg-gradient-to-r from-cyan-500/[0.08] via-[#131f36] to-lime-500/[0.06] p-3.5 space-y-2.5 shadow-[0_6px_20px_-8px_rgba(34,211,238,0.22)]">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="inline-flex items-center gap-2">
                <span class="inline-flex items-center gap-1 rounded-md bg-lime-400 px-2 py-0.5 text-[10.5px] font-kpi font-black uppercase tracking-wider text-slate-950 shadow-[0_0_10px_rgba(163,230,53,0.35)]">
                  <Sparkles class="w-3 h-3" />
                  <span>Ejemplos Guiados en 1 Clic</span>
                </span>
                <span class="text-xs font-bold text-white">
                  ¿Quieres ver cómo funciona? Toca cualquier ejemplo para armarlo automáticamente:
                </span>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                v-for="tpl in QUICK_TEMPLATES"
                :key="tpl.id"
                type="button"
                class="cursor-pointer rounded-lg border px-3 py-2 text-left transition-all flex items-start justify-between gap-2"
                :class="
                  activeSelectedExampleId === tpl.id
                    ? 'border-lime-400 bg-lime-500/15 shadow-[0_0_14px_rgba(163,230,53,0.22)]'
                    : 'border-cyan-400/35 bg-[#0B0F17]/90 hover:border-cyan-300 hover:bg-cyan-500/12'
                "
                @click="applyQuickTemplate(tpl)"
              >
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span
                      class="rounded px-1.5 py-0.2 text-[9.5px] font-kpi font-extrabold uppercase"
                      :class="
                        activeSelectedExampleId === tpl.id
                          ? 'bg-lime-400 text-slate-950'
                          : 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/35'
                      "
                    >
                      {{ tpl.badge }}
                    </span>
                    <span class="text-xs font-bold text-white truncate">
                      {{ tpl.label }}
                    </span>
                  </div>
                  <p class="text-[10.5px] text-slate-300 mt-0.5 truncate">
                    {{ tpl.hint }}
                  </p>
                </div>
                <span class="text-xs font-bold text-cyan-300 shrink-0 mt-0.5">↗</span>
              </button>
            </div>
          </div>

          <!-- PASO 1: Identidad -->
          <div class="space-y-2 pt-1">
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-bold text-slate-200">1. Identidad del KPI *</span>
              <div
                data-studio-guide-tip
                class="relative inline-flex items-center"
                @mouseenter="onGuideEnter('tip_identity')"
                @mouseleave="onGuideLeave('tip_identity')"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center justify-center w-4 h-4 rounded-full border border-white/15 bg-[#0d1424] text-slate-400 hover:text-cyan-300"
                  @click.stop="toggleGuidePin('tip_identity')"
                >
                  <Info class="w-2.5 h-2.5" />
                </button>
                <div
                  v-show="isGuideOpen('tip_identity')"
                  role="dialog"
                  class="absolute left-0 top-full mt-1.5 w-72 rounded-xl bg-[#0B0F19]/98 border border-sky-400/50 p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[120]"
                  @click.stop
                >
                  <p class="text-[11px] text-slate-200 leading-relaxed">
                    Define el nombre de la tarjeta y la nota explicativa que aparecerá al abrir el ícono <strong>(i)</strong>.
                  </p>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-medium text-slate-400 mb-1">Nombre visible en la tarjeta *</label>
                <input
                  v-model="kpiForm.name"
                  type="text"
                  maxlength="80"
                  placeholder="Ej. Bugs Abiertos por Módulo"
                  class="w-full rounded-lg border border-white/12 bg-[#0B0F17] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-slate-400 mb-1">Explicación para el tooltip (i) (Opcional)</label>
                <input
                  v-model="kpiForm.description"
                  type="text"
                  maxlength="160"
                  placeholder="Qué mide este indicador para lectura directiva"
                  class="w-full rounded-lg border border-white/12 bg-[#0B0F17] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <!-- PASO 2: Sección Destino (Sección 1 por defecto siempre) -->
          <div class="space-y-2">
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-bold text-slate-200">
                2. ¿En qué Sección del Dashboard se pintará? * (Sección 1 por defecto)
              </span>
              <div
                data-studio-guide-tip
                class="relative inline-flex items-center"
                @mouseenter="onGuideEnter('tip_section')"
                @mouseleave="onGuideLeave('tip_section')"
                @click.stop
              >
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center justify-center w-4 h-4 rounded-full border border-white/15 bg-[#0d1424] text-slate-400 hover:text-cyan-300"
                  @click.stop="toggleGuidePin('tip_section')"
                >
                  <Info class="w-2.5 h-2.5" />
                </button>
                <div
                  v-show="isGuideOpen('tip_section')"
                  role="dialog"
                  class="absolute left-0 top-full mt-1.5 w-80 rounded-xl bg-[#0B0F19]/98 border border-sky-400/50 p-3 text-left shadow-[0_16px_44px_rgba(0,0,0,0.92)] z-[120]"
                  @click.stop
                >
                  <ul class="space-y-1 text-[11px] text-slate-200 leading-relaxed">
                    <li><strong class="text-cyan-300">Sección 1 (Por defecto):</strong> Indicadores ejecutivos generales.</li>
                    <li><strong class="text-lime-300">Sección 2:</strong> Calidad, Bugs, QA y balance de construcción.</li>
                    <li><strong class="text-sky-300">Sección 3:</strong> Flujo de etapas y cuellos de botella.</li>
                    <li><strong class="text-emerald-300">Sección 4:</strong> Carga y avance por persona.</li>
                  </ul>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                v-for="sec in KPI_DASHBOARD_SECTIONS"
                :key="sec.key"
                type="button"
                class="cursor-pointer rounded-xl border p-2.5 text-left transition-all"
                :class="
                  kpiForm.targetSection === sec.key
                    ? 'border-cyan-400 bg-cyan-500/12 shadow-[0_0_16px_rgba(34,211,238,0.16)]'
                    : 'border-white/[0.08] bg-[#0B0F17]/80 hover:border-white/20'
                "
                @click="kpiForm.targetSection = sec.key"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-bold text-white">{{ sec.shortLabel }}</span>
                  <span
                    v-if="kpiForm.targetSection === sec.key"
                    class="rounded-full bg-cyan-400 px-2 py-0.5 text-[9.5px] font-kpi font-extrabold text-slate-950"
                  >
                    Seleccionada
                  </span>
                </div>
                <p class="text-[10.5px] text-slate-400 mt-0.5 line-clamp-1">
                  {{ sec.subtitle }}
                </p>
              </button>
            </div>
          </div>

          <!-- PASO 3: Dropdowns sincronizados + Homologación con Validación de Origen -->
          <div class="rounded-xl border border-white/[0.08] bg-[#0B0F17]/85 p-3.5 space-y-3.5">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="inline-flex items-center gap-1.5">
                <span class="text-[11px] font-kpi font-bold uppercase tracking-wider text-cyan-300">
                  3. Selectores de Combinación de Campos y Operación
                </span>
              </div>

              <span
                class="rounded px-2 py-0.5 text-[10px] font-mono font-semibold border"
                :class="
                  activeCsvSchemaMode === CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
                    ? 'border-lime-400/40 bg-lime-500/12 text-lime-300'
                    : 'border-cyan-400/40 bg-cyan-500/12 text-cyan-300'
                "
              >
                {{
                  activeCsvSchemaMode === CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
                    ? `Dropdown: Todas las columnas (${availableDropdownFields.length} campos)`
                    : `Dropdown: Solo visibles (${baseVisibleDropdownFields.length} visibles + ${qaRecommendedDropdownFields.length} QA)`
                }}
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <!-- Campo Principal -->
              <div class="space-y-1.5">
                <label class="block text-[11px] font-semibold text-slate-300">
                  Campo Principal (1° Tildado / Agrupar por) *
                </label>
                <select
                  v-model="kpiForm.dimensionSelectValue"
                  class="w-full rounded-lg border border-white/12 bg-[#111827] px-2.5 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
                  @change="onDropdownFieldChange('primary')"
                >
                  <option value="">Selecciona un campo o tíldalo arriba...</option>

                  <optgroup
                    v-if="extendedAllColumnsDropdownFields.length > 0"
                    label="★ EXCLUSIVOS DE TODAS LAS COLUMNAS (ClickUp Completo)"
                  >
                    <option
                      v-for="f in extendedAllColumnsDropdownFields"
                      :key="`ext1-${f.key}`"
                      :value="f.key"
                    >
                      ★ {{ f.label }}
                    </option>
                  </optgroup>

                  <optgroup label="Columnas Visibles del Tablero ClickUp">
                    <option
                      v-for="f in baseVisibleDropdownFields"
                      :key="`vis1-${f.key}`"
                      :value="f.key"
                    >
                      {{ f.label }}
                    </option>
                  </optgroup>

                  <optgroup label="⚠️ Campos QA Recomendados (Falta campo en origen)">
                    <option
                      v-for="f in qaRecommendedDropdownFields"
                      :key="`qa1-${f.key}`"
                      :value="f.key"
                    >
                      ⚠️ {{ f.label }} [Falta en origen]
                    </option>
                  </optgroup>

                  <optgroup label="✍️ Escribir Campo Manualmente">
                    <option :value="MANUAL_FIELD_SENTINEL">
                      + Escribir campo a mano...
                    </option>
                  </optgroup>
                </select>

                <template v-if="kpiForm.dimensionSelectValue === MANUAL_FIELD_SENTINEL">
                  <input
                    v-model="kpiForm.manualPrimaryField"
                    type="text"
                    maxlength="60"
                    placeholder="Ej. aprobador Mr, estado, o un campo nuevo..."
                    class="w-full rounded-lg border border-cyan-400/50 bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-cyan-300 focus:outline-none"
                  />
                  <!-- Validación inmediata del campo escrito a mano (Verde si existe / Ámbar si no existe) -->
                  <div
                    v-if="primaryManualValidation"
                    class="rounded-lg border px-2.5 py-1.5 text-[10.5px] leading-snug"
                    :class="
                      primaryManualValidation.existsInStandardOrigin
                        ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-200'
                        : 'border-amber-400/45 bg-amber-500/12 text-amber-200'
                    "
                  >
                    <strong>{{ primaryManualValidation.badgeText }}:</strong>
                    {{ primaryManualValidation.alertMessage }}
                  </div>
                </template>
              </div>

              <!-- 2do Campo Opcional -->
              <div class="space-y-1.5">
                <label class="block text-[11px] font-semibold text-slate-300">
                  Cruzar con 2do Campo (2° Tildado · Opcional)
                </label>
                <select
                  v-model="kpiForm.secondarySelectValue"
                  class="w-full rounded-lg border border-white/12 bg-[#111827] px-2.5 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
                  @change="onDropdownFieldChange('secondary')"
                >
                  <option value="">Sin cruce secundario (1 dimensión)</option>

                  <optgroup
                    v-if="extendedAllColumnsDropdownFields.length > 0"
                    label="★ EXCLUSIVOS DE TODAS LAS COLUMNAS"
                  >
                    <option
                      v-for="f in extendedAllColumnsDropdownFields.filter((x) => x.key !== effectivePrimaryField)"
                      :key="`ext2-${f.key}`"
                      :value="f.key"
                    >
                      ★ {{ f.label }}
                    </option>
                  </optgroup>

                  <optgroup label="Columnas Visibles del Tablero ClickUp">
                    <option
                      v-for="f in baseVisibleDropdownFields.filter((x) => x.key !== effectivePrimaryField)"
                      :key="`vis2-${f.key}`"
                      :value="f.key"
                    >
                      {{ f.label }}
                    </option>
                  </optgroup>

                  <optgroup label="⚠️ Campos QA Recomendados (Falta campo en origen)">
                    <option
                      v-for="f in qaRecommendedDropdownFields.filter((x) => x.key !== effectivePrimaryField)"
                      :key="`qa2-${f.key}`"
                      :value="f.key"
                    >
                      ⚠️ {{ f.label }} [Falta en origen]
                    </option>
                  </optgroup>

                  <optgroup label="✍️ Escribir Campo Manualmente">
                    <option :value="MANUAL_FIELD_SENTINEL">
                      + Escribir 2do campo a mano...
                    </option>
                  </optgroup>
                </select>

                <template v-if="kpiForm.secondarySelectValue === MANUAL_FIELD_SENTINEL">
                  <input
                    v-model="kpiForm.manualSecondaryField"
                    type="text"
                    maxlength="60"
                    placeholder="Ej. aprobador Mr, complejidad, o un campo nuevo..."
                    class="w-full rounded-lg border border-cyan-400/50 bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-cyan-300 focus:outline-none"
                  />
                  <!-- Validación inmediata del 2do campo escrito a mano -->
                  <div
                    v-if="secondaryManualValidation"
                    class="rounded-lg border px-2.5 py-1.5 text-[10.5px] leading-snug"
                    :class="
                      secondaryManualValidation.existsInStandardOrigin
                        ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-200'
                        : 'border-amber-400/45 bg-amber-500/12 text-amber-200'
                    "
                  >
                    <strong>{{ secondaryManualValidation.badgeText }}:</strong>
                    {{ secondaryManualValidation.alertMessage }}
                  </div>
                </template>
              </div>
            </div>

            <!-- Aviso general cuando algún campo seleccionado realmente NO existe en el origen -->
            <div
              v-if="activeMissingOriginAudits.length > 0"
              class="rounded-xl border border-amber-400/45 bg-amber-500/12 p-3 flex flex-wrap items-start justify-between gap-2"
            >
              <div class="flex items-start gap-2 max-w-xl">
                <AlertTriangle class="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div class="space-y-0.5 text-[11px]">
                  <span class="font-kpi font-bold text-amber-200 uppercase">
                    Validación de Origen · Crear columna en ClickUp / CSV
                  </span>
                  <p class="text-amber-100/90 leading-relaxed">
                    {{ activeMissingOriginAudits[0].alertMessage }}
                  </p>
                </div>
              </div>
              <button
                type="button"
                class="cursor-pointer rounded-lg border border-amber-300/50 bg-amber-400/15 hover:bg-amber-400/25 px-2.5 py-1 text-[10.5px] font-kpi font-bold text-amber-200 shrink-0"
                @click="openOriginWarningModal(false)"
              >
                Ver detalle de origen
              </button>
            </div>

            <!-- Operación y Fechas -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-semibold text-slate-300 mb-1">
                  Operación / Unidad de Cálculo
                </label>
                <select
                  v-model="kpiForm.calculationMode"
                  class="w-full rounded-lg border border-white/12 bg-[#111827] px-2.5 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
                >
                  <option value="count">Conteo de Tareas (Cant.)</option>
                  <option value="percentage">Participación Porcentual (%)</option>
                  <option value="date_diff">Promedio de Días entre 2 Fechas</option>
                  <option
                    v-if="activeCsvSchemaMode === CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS"
                    value="points_sum"
                  >
                    ★ Suma de Sprint Points (Todas las columnas)
                  </option>
                  <option
                    v-if="activeCsvSchemaMode === CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS"
                    value="points_avg"
                  >
                    ★ Promedio de Sprint Points (Todas las columnas)
                  </option>
                  <option v-if="enableAppWebHoursField" value="hours">
                    Suma de Horas Invertidas (Exclusivo App Web)
                  </option>
                </select>
              </div>

              <div v-if="kpiForm.calculationMode === 'date_diff'" class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block text-[10.5px] font-semibold text-amber-300 mb-1">Desde</label>
                  <select
                    v-model="kpiForm.startDateField"
                    class="w-full rounded-lg border border-amber-400/35 bg-[#111827] px-2 py-2 text-[11px] text-white focus:border-amber-400 focus:outline-none"
                  >
                    <option v-for="df in availableDateFields" :key="`ds-${df.key}`" :value="df.key">
                      {{ df.requiresOriginCreation ? `⚠️ ${df.label}` : df.label }}
                    </option>
                  </select>
                </div>
                <div>
                  <label class="block text-[10.5px] font-semibold text-amber-300 mb-1">Hasta</label>
                  <select
                    v-model="kpiForm.endDateField"
                    class="w-full rounded-lg border border-amber-400/35 bg-[#111827] px-2 py-2 text-[11px] text-white focus:border-amber-400 focus:outline-none"
                  >
                    <option v-for="df in availableDateFields" :key="`de-${df.key}`" :value="df.key">
                      {{ df.requiresOriginCreation ? `⚠️ ${df.label}` : df.label }}
                    </option>
                  </select>
                </div>
              </div>
            </div>

            <!-- PASO 4: Selección de UNO, VARIOS o TODOS los Gráficos -->
            <div class="pt-2.5 border-t border-white/[0.06] space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-[11px] font-semibold text-slate-200">
                  4. Gráficos Habilitados en la Tarjeta (Uno, varios o todos)
                </span>

                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[10.5px] font-kpi font-bold transition"
                  :class="
                    areAllChartsSelected
                      ? 'border-lime-400 bg-lime-400/15 text-lime-300'
                      : 'border-white/15 bg-[#162137] text-slate-300 hover:border-lime-400/50'
                  "
                  @click="selectAllChartTypes"
                >
                  <Check class="w-3 h-3" />
                  <span>Todos los gráficos (3)</span>
                </button>
              </div>

              <div class="grid grid-cols-3 gap-2">
                <div
                  v-for="cOpt in CHART_VISUAL_OPTIONS"
                  :key="cOpt.type"
                  class="rounded-lg border p-2 transition-all flex flex-col justify-between gap-1.5"
                  :class="
                    isChartTypeEnabled(cOpt.type)
                      ? 'border-cyan-400/75 bg-cyan-500/12 text-cyan-200'
                      : 'border-white/10 bg-[#111827] text-slate-400 opacity-65 hover:opacity-100'
                  "
                >
                  <button
                    type="button"
                    class="cursor-pointer w-full flex items-center justify-between gap-1.5 text-xs font-bold"
                    @click="toggleChartTypeSelection(cOpt.type)"
                  >
                    <span class="inline-flex items-center gap-1.5">
                      <component :is="cOpt.icon" class="w-3.5 h-3.5 shrink-0" />
                      <span>{{ cOpt.label }}</span>
                    </span>
                    <span
                      class="w-4 h-4 rounded flex items-center justify-center border text-[10px]"
                      :class="
                        isChartTypeEnabled(cOpt.type)
                          ? 'border-cyan-300 bg-cyan-400 text-slate-950 font-black'
                          : 'border-slate-600 bg-slate-900'
                      "
                    >
                      <Check v-if="isChartTypeEnabled(cOpt.type)" class="w-3 h-3" />
                    </span>
                  </button>

                  <div class="flex items-center justify-between gap-1 pt-1 border-t border-white/[0.06] text-[9.5px]">
                    <button
                      v-if="isChartTypeEnabled(cOpt.type)"
                      type="button"
                      class="cursor-pointer font-kpi font-semibold transition"
                      :class="
                        kpiForm.preferredChartType === cOpt.type
                          ? 'text-lime-300'
                          : 'text-slate-400 hover:text-white'
                      "
                      @click="setDefaultChartMode(cOpt.type)"
                    >
                      {{ kpiForm.preferredChartType === cOpt.type ? '★ Vista inicial' : 'Hacer inicial' }}
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer text-slate-400 hover:text-cyan-300 ml-auto"
                      @click="selectSingleChartOnly(cOpt.type)"
                    >
                      Solo este
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- PASO 5: Filtros Acumulables de Origen (3°, 4°, 5°+ Tildados sin límite) -->
            <div class="pt-2.5 border-t border-white/[0.06] space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                  <Filter class="w-3.5 h-3.5 text-emerald-400" />
                  <span>5. Filtros Acumulables del KPI (3°, 4°, 5°+ campos tildados):</span>
                </div>

                <div class="flex flex-wrap gap-1">
                  <button
                    v-for="sc in [
                      { k: 'ALL', l: 'Todo el Sprint' },
                      { k: 'BUGS', l: 'Solo Bugs / Errores' },
                      { k: 'HUS', l: 'Solo Historias (HU)' },
                      { k: 'OPEN', l: 'Solo Abiertas' },
                    ]"
                    :key="sc.k"
                    type="button"
                    class="cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-semibold border transition"
                    :class="
                      kpiForm.quickScopePreset === sc.k
                        ? 'border-amber-400/65 bg-amber-500/15 text-amber-200'
                        : 'border-white/10 bg-[#111827] text-slate-400 hover:text-slate-200'
                    "
                    @click="kpiForm.quickScopePreset = sc.k"
                  >
                    {{ sc.l }}
                  </button>
                </div>
              </div>

              <!-- Lista dinámica de filtros acumulables (sin tope de 3 campos) -->
              <div v-if="kpiForm.extraFilters.length > 0" class="space-y-2">
                <div
                  v-for="(efRow, efIdx) in kpiForm.extraFilters"
                  :key="efRow.id"
                  class="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-lg border border-emerald-400/25 bg-[#111827]/80 p-2"
                >
                  <div class="sm:col-span-2 flex items-center gap-1.5">
                    <span class="rounded bg-emerald-400 px-1.5 py-0.5 text-[9.5px] font-mono font-black text-slate-950">
                      Filtro {{ efIdx + 1 }}
                    </span>
                  </div>

                  <div class="sm:col-span-5">
                    <select
                      v-model="efRow.field"
                      class="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-400 focus:outline-none"
                      @change="onExtraFilterFieldChange(efRow)"
                    >
                      <option value="">Selecciona campo a filtrar...</option>
                      <option
                        v-for="f in availableDropdownFields"
                        :key="`eflt-${efRow.id}-${f.key}`"
                        :value="f.key"
                      >
                        {{ f.label }}
                      </option>
                    </select>
                  </div>

                  <div class="sm:col-span-4">
                    <select
                      v-model="efRow.value"
                      :disabled="!efRow.field"
                      class="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-400 focus:outline-none disabled:opacity-45"
                    >
                      <option value="">Todos los valores (Elige uno para recortar)</option>
                      <option
                        v-for="val in getFilterValuesForField(efRow.field)"
                        :key="`efval-${efRow.id}-${val}`"
                        :value="val"
                      >
                        {{ val }}
                      </option>
                    </select>
                  </div>

                  <div class="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      title="Quitar este filtro"
                      class="cursor-pointer inline-flex items-center justify-center rounded-md border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/25 p-1.5 text-rose-300"
                      @click="removeExtraFilterRow(efRow.id)"
                    >
                      <X class="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <div class="flex items-center justify-between gap-2">
                <button
                  type="button"
                  class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1 text-[11px] font-kpi font-bold text-emerald-300 transition"
                  @click="addManualExtraFilterRow"
                >
                  <Plus class="w-3.5 h-3.5" />
                  <span>Agregar otro campo de filtro</span>
                </button>
                <span class="text-[10.5px] text-slate-400">
                  También puedes tildar un 3°, 4° o 5° campo directamente en la barra superior
                </span>
              </div>
            </div>
          </div>

          <div
            v-if="formErrorMessage"
            class="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            {{ formErrorMessage }}
          </div>
          <div
            v-if="saveBannerMessage"
            class="rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-3 py-2 text-xs text-emerald-200 flex items-center justify-between gap-2"
          >
            <span class="inline-flex items-center gap-1.5">
              <CheckCircle2 class="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{{ saveBannerMessage }}</span>
            </span>
            <button
              type="button"
              class="cursor-pointer text-[11px] font-bold text-cyan-300 hover:underline shrink-0"
              @click="saveBannerMessage = ''"
            >
              OK
            </button>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <button
              type="button"
              class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] hover:bg-white/[0.09] px-3.5 py-2 text-xs font-semibold text-slate-300 hover:text-white transition"
              @click="executeFullReset"
            >
              <RotateCcw class="w-3.5 h-3.5" />
              <span>Reset Completo</span>
            </button>

            <button
              type="button"
              class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg bg-lime-400 hover:bg-lime-300 px-4 py-2 text-xs font-kpi font-extrabold text-slate-950 shadow-[0_0_18px_rgba(163,230,53,0.3)] transition"
              @click="handleSaveKpiClick"
            >
              <Plus class="w-4 h-4 stroke-[2.5]" />
              <span>
                {{ kpiForm.editingId ? 'Guardar Cambios del KPI' : 'Crear y Asignar KPI a la Sección' }}
              </span>
            </button>
          </div>
        </section>

        <!-- COLUMNA DERECHA (5 cols): TORTA DEMO QUE INICIA EN DATA 0 Y SE RELLENA DINÁMICAMENTE -->
        <section class="xl:col-span-5 studio-card rounded-xl p-4 sm:p-5 space-y-3 xl:sticky xl:top-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.07]">
            <div class="min-w-0 space-y-0.5">
              <div class="inline-flex items-center gap-1.5 flex-wrap">
                <span
                  class="rounded border px-2 py-0.5 text-[9.5px] font-kpi font-extrabold uppercase tracking-wider"
                  :class="
                    hasActiveCombinationSelected
                      ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-300'
                      : 'border-slate-600 bg-slate-800/80 text-slate-300'
                  "
                >
                  {{ hasActiveCombinationSelected ? 'Demo Dinámico Activo' : 'Demo en 0 · Esperando Selección' }}
                </span>
                <span class="text-[10px] font-kpi font-bold uppercase text-cyan-300">
                  {{ selectedTargetSectionMeta.shortLabel }}
                </span>
                <span
                  v-if="activeMissingOriginAudits.length > 0"
                  class="rounded border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-mono font-bold text-amber-200"
                >
                  Falta campo en origen
                </span>
              </div>
              <h3 class="text-sm font-bold text-white truncate">
                {{ kpiForm.name.trim() || 'Nuevo Indicador Personalizado' }}
              </h3>
            </div>

            <span
              class="rounded-full border px-2.5 py-0.5 text-xs font-kpi font-extrabold tabular-nums shrink-0"
              :class="
                hasActiveCombinationSelected
                  ? 'border-lime-400/40 bg-lime-500/15 text-lime-300'
                  : 'border-slate-700 bg-slate-900 text-slate-400'
              "
            >
              {{ liveDemoChartModel.dynamicSummary }} {{ liveDemoChartModel.unitLabel }}
            </span>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1">
              <span
                v-if="!hasActiveCombinationSelected"
                class="text-[11px] text-slate-400"
              >
                Tilda campos arriba o selecciónalos en el dropdown para poblar la gráfica
              </span>
              <span
                v-else-if="activeFormFilterBadges.length === 0"
                class="text-[11px] text-slate-400"
              >
                Alcance: Todo el Sprint (Haz clic en las etiquetas para filtrar)
              </span>
              <span
                v-for="fb in activeFormFilterBadges"
                :key="fb"
                class="rounded border border-amber-400/40 bg-amber-500/12 px-2 py-0.5 text-[10px] font-kpi font-semibold text-amber-200"
              >
                {{ fb }}
              </span>
            </div>

            <div class="inline-flex items-center rounded-lg bg-[#162137] border border-white/[0.08] p-0.5 text-[10.5px] font-semibold shrink-0">
              <button
                v-for="cOpt in CHART_VISUAL_OPTIONS.filter((o) => kpiForm.enabledChartTypes.includes(o.type))"
                :key="`prev-mode-${cOpt.type}`"
                type="button"
                class="cursor-pointer rounded-md px-2 py-0.5 transition-colors"
                :class="
                  activePreviewChartMode === cOpt.type
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                "
                @click="activePreviewChartMode = cOpt.type"
              >
                {{ cOpt.label }}
              </button>
            </div>
          </div>

          <!-- Chips de Filtro Interactivo (aparecen dinámicamente cuando hay campos seleccionados) -->
          <div
            v-if="liveDemoChartModel.filterChips.length > 0"
            class="flex flex-wrap items-center gap-1.5 pt-0.5"
          >
            <button
              v-for="chip in liveDemoChartModel.filterChips"
              :key="`demo-flt-${chip.label}`"
              type="button"
              class="cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border whitespace-nowrap tabular-nums transition-colors"
              :class="
                chip.active
                  ? 'bg-[#152036] border-white/[0.12] text-slate-200 hover:border-cyan-400/60'
                  : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
              "
              @click="toggleDemoCategoryChip(chip.label)"
            >
              <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: chip.color }" />
              <span class="max-w-[125px] truncate">{{ chip.label }}</span>
              <strong class="font-kpi text-white">{{ chip.value }}</strong>
            </button>

            <button
              v-if="hiddenDemoCategories.length > 0"
              type="button"
              class="cursor-pointer rounded px-2 py-0.5 text-[10px] font-bold bg-cyan-500/15 border border-cyan-400/45 text-cyan-300"
              @click="hiddenDemoCategories = []"
            >
              ↺ Todos
            </button>
          </div>

          <!-- Lienzo ECharts: muestra Torta en 0 cuando no hay selección y se rellena al tildar -->
          <div class="min-h-[264px] flex items-center justify-center rounded-xl bg-[#0B0F17]/90 border border-white/[0.06] p-3">
            <EpicEChart
              v-if="liveDemoChartModel.hasData"
              :key="`demo-canvas-${liveDemoChartModel.isZeroPlaceholder ? 'zero' : 'live'}-${activePreviewChartMode}-${effectivePrimaryField}-${effectiveSecondaryField}-${kpiForm.calculationMode}-${hiddenDemoCategories.join('|')}`"
              :height="244"
              class="w-full"
              :option="liveDemoChartModel.option"
            />
            <div v-else class="text-center space-y-1.5 py-8 px-4">
              <p class="text-xs font-semibold text-slate-300">
                Sin categorías visibles con el filtro actual
              </p>
              <button
                v-if="hiddenDemoCategories.length > 0"
                type="button"
                class="cursor-pointer rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1 text-xs font-bold text-cyan-200"
                @click="hiddenDemoCategories = []"
              >
                Restaurar todas las categorías
              </button>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-400 pt-1.5 border-t border-white/[0.06]">
            <span>
              Cruce:
              <strong :class="effectivePrimaryField ? 'text-cyan-300' : 'text-slate-500'">
                {{ effectivePrimaryField ? formatSpanishFieldLabel(effectivePrimaryField) : 'Ninguno (Data 0)' }}
              </strong>
              <template v-if="effectiveSecondaryField">
                × <strong class="text-lime-300">{{ formatSpanishFieldLabel(effectiveSecondaryField) }}</strong>
              </template>
            </span>
            <span>
              Gráficos activos:
              <strong class="text-white">{{ formatEnabledChartsLabel(kpiForm.enabledChartTypes) }}</strong>
            </span>
          </div>
        </section>
      </div>

      <!-- ================================================================== -->
      <!-- SECCIÓN INFERIOR 1 (APARTE): MIS KPIS PERSONALIZADOS CREADOS       -->
      <!-- ================================================================== -->
      <section class="studio-card rounded-xl p-4 sm:p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
          <div class="space-y-0.5">
            <div class="flex items-center gap-2 flex-wrap">
              <Sparkles class="w-4 h-4 text-lime-400" />
              <h2 class="text-sm font-bold text-white">
                Mis KPIs Personalizados Creados
              </h2>
              <span class="rounded-full bg-lime-500/15 border border-lime-400/40 px-2.5 py-0.5 text-[10.5px] font-kpi font-bold text-lime-300">
                {{ allCustomCatalogItems.length }} {{ allCustomCatalogItems.length === 1 ? 'creado' : 'creados' }}
              </span>
            </div>
            <p class="text-[11.5px] text-slate-400">
              Sección exclusiva para los KPIs que tú has creado. Tócalos para ver su indicador, cámbialos de sección, edítalos o elimínalos con la papelera.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-kpi font-semibold border transition"
              :class="
                customSectionFilter === 'ALL'
                  ? 'border-lime-400 bg-lime-500/15 text-lime-200'
                  : 'border-white/10 bg-[#0B0F17] text-slate-400 hover:text-white'
              "
              @click="customSectionFilter = 'ALL'"
            >
              Todas ({{ allCustomCatalogItems.length }})
            </button>
            <button
              v-for="(sec, idx) in KPI_DASHBOARD_SECTIONS"
              :key="`cflt-${sec.key}`"
              type="button"
              class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-kpi font-semibold border transition"
              :class="
                customSectionFilter === sec.key
                  ? 'border-lime-400 bg-lime-500/15 text-lime-200'
                  : 'border-white/10 bg-[#0B0F17] text-slate-400 hover:text-white'
              "
              @click="customSectionFilter = sec.key"
            >
              Sección {{ idx + 1 }} ({{ countCustomBySection(sec.key) }})
            </button>
          </div>
        </div>

        <div
          v-if="filteredCustomKpiItems.length === 0"
          class="rounded-xl border border-dashed border-white/10 bg-[#0B0F17]/60 px-4 py-7 text-center space-y-1"
        >
          <p class="text-xs font-semibold text-slate-300">
            Aún no hay KPIs personalizados creados en este filtro.
          </p>
          <p class="text-[11px] text-slate-400">
            Tilda tus campos arriba y pulsa «Crear y Asignar KPI a la Sección» para que aparezca aquí y en el Dashboard.
          </p>
        </div>

        <div v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          <article
            v-for="kpiItem in filteredCustomKpiItems"
            :key="kpiItem.id"
            role="button"
            tabindex="0"
            class="group cursor-pointer rounded-xl border border-cyan-400/35 bg-[#101c33]/90 hover:border-lime-400/65 p-3.5 transition-all flex flex-col justify-between gap-3 shadow-[0_8px_22px_-10px_rgba(34,211,238,0.22)]"
            @click="openKpiInspectorModal(kpiItem)"
            @keydown.enter="openKpiInspectorModal(kpiItem)"
          >
            <div class="space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div class="inline-flex items-center gap-1.5 flex-wrap">
                  <span class="rounded px-2 py-0.5 text-[10px] font-kpi font-bold border border-lime-400/45 bg-lime-500/15 text-lime-300">
                    Personalizado
                  </span>
                  <span class="rounded bg-white/[0.05] border border-white/10 px-2 py-0.5 text-[10px] font-kpi font-semibold text-cyan-200">
                    {{ resolveSectionMeta(kpiItem.targetSection).shortLabel.split('·')[0].trim() }}
                  </span>
                  <span
                    v-if="kpiItem.hasMissingOriginFields"
                    class="rounded border border-amber-400/45 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-amber-200"
                  >
                    Falta campo en origen
                  </span>
                </div>

                <span class="inline-flex items-center gap-1 text-[10.5px] font-kpi font-bold text-cyan-300 shrink-0">
                  <Eye class="w-3.5 h-3.5" />
                  <span>Ver</span>
                </span>
              </div>

              <h3 class="text-xs sm:text-[13px] font-bold text-white group-hover:text-cyan-200 leading-snug">
                {{ kpiItem.name }}
              </h3>

              <p class="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                {{ kpiItem.whatItMeasures }}
              </p>
            </div>

            <div class="pt-2.5 border-t border-white/[0.06] space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-slate-400">
                <span class="truncate">
                  Campos: <strong class="text-slate-200">{{ kpiItem.fieldsUsed.slice(0, 2).map(formatSpanishFieldLabel).join(', ') }}</strong>
                </span>
                <span class="font-kpi text-sky-300 shrink-0">
                  {{ formatEnabledChartsLabel(kpiItem.enabledChartTypes) }}
                </span>
              </div>

              <div class="flex items-center justify-between gap-1.5 pt-1" @click.stop>
                <select
                  :value="kpiItem.targetSection"
                  aria-label="Cambiar sección del KPI"
                  class="rounded-md border border-white/12 bg-[#162137] px-2 py-1 text-[10.5px] font-semibold text-cyan-200 focus:border-cyan-400 focus:outline-none"
                  @change="handleQuickMoveSection(kpiItem, $event.target.value)"
                >
                  <option
                    v-for="sec in KPI_DASHBOARD_SECTIONS"
                    :key="`mv-${kpiItem.id}-${sec.key}`"
                    :value="sec.key"
                  >
                    {{ sec.shortLabel }}
                  </option>
                </select>

                <div class="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    class="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/12 bg-[#162137] hover:border-cyan-400/50 px-2.5 py-1 text-[10.5px] font-semibold text-slate-200 hover:text-cyan-200 transition"
                    @click.stop="loadExistingKpiIntoForm(kpiItem)"
                  >
                    <Pencil class="w-3 h-3" />
                    <span>Editar</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Eliminar KPI personalizado"
                    title="Eliminar KPI"
                    class="cursor-pointer inline-flex items-center justify-center rounded-md border border-rose-500/40 bg-rose-500/12 hover:bg-rose-500/25 p-1.5 text-rose-300 hover:text-white transition"
                    @click.stop="requestDeleteKpiWithPin(kpiItem)"
                  >
                    <Trash2 class="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>

      <!-- ================================================================== -->
      <!-- SECCIÓN INFERIOR 2 (APARTE): KPIS FIJOS EXISTENTES DEL SISTEMA     -->
      <!-- ================================================================== -->
      <section class="studio-card rounded-xl p-4 sm:p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
          <div class="space-y-0.5">
            <div class="flex items-center gap-2 flex-wrap">
              <Layers class="w-4 h-4 text-cyan-400" />
              <h2 class="text-sm font-bold text-white">
                KPIs Existentes Fijos del Sistema por Sección (Toca cualquiera para ver su Indicador)
              </h2>
              <span class="rounded-full bg-emerald-500/15 border border-emerald-400/35 px-2.5 py-0.5 text-[10.5px] font-kpi font-bold text-emerald-300">
                {{ NATIVE_DASHBOARD_KPIS_CATALOG.length }} fijos del sistema
              </span>
            </div>
            <p class="text-[11.5px] text-slate-400">
              Referencia interactiva de los indicadores nativos del Dashboard (incluyendo los 3 indicadores QA marcados con «Falta campo en origen»).
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-kpi font-semibold border transition"
              :class="
                nativeSectionFilter === 'ALL'
                  ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                  : 'border-white/10 bg-[#0B0F17] text-slate-400 hover:text-white'
              "
              @click="nativeSectionFilter = 'ALL'"
            >
              Todas ({{ NATIVE_DASHBOARD_KPIS_CATALOG.length }})
            </button>
            <button
              v-for="(sec, idx) in KPI_DASHBOARD_SECTIONS"
              :key="`nflt-${sec.key}`"
              type="button"
              class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-kpi font-semibold border transition"
              :class="
                nativeSectionFilter === sec.key
                  ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                  : 'border-white/10 bg-[#0B0F17] text-slate-400 hover:text-white'
              "
              @click="nativeSectionFilter = sec.key"
            >
              Sección {{ idx + 1 }} ({{ countNativeBySection(sec.key) }})
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          <article
            v-for="kpiItem in filteredNativeKpiItems"
            :key="kpiItem.id"
            role="button"
            tabindex="0"
            class="group cursor-pointer rounded-xl border border-white/[0.08] bg-[#0B0F17]/90 hover:border-cyan-400/50 hover:bg-[#0f172a] p-3.5 transition-all flex flex-col justify-between gap-3"
            @click="openKpiInspectorModal(kpiItem)"
            @keydown.enter="openKpiInspectorModal(kpiItem)"
          >
            <div class="space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div class="inline-flex items-center gap-1.5 flex-wrap">
                  <span class="rounded px-2 py-0.5 text-[10px] font-kpi font-bold border border-emerald-400/35 bg-emerald-500/10 text-emerald-300">
                    {{ kpiItem.code }} · Fijo del Sistema
                  </span>
                  <span class="rounded bg-white/[0.05] border border-white/10 px-2 py-0.5 text-[10px] font-kpi font-semibold text-cyan-200">
                    {{ resolveSectionMeta(kpiItem.targetSection).shortLabel.split('·')[0].trim() }}
                  </span>
                  <span
                    v-if="kpiItem.hasMissingOriginFields"
                    class="rounded border border-amber-400/45 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-amber-200"
                  >
                    {{ kpiItem.originStatusBadge || 'Falta campo en origen' }}
                  </span>
                </div>

                <span class="inline-flex items-center gap-1 text-[10.5px] font-kpi font-bold text-cyan-300 group-hover:translate-x-0.5 transition-transform shrink-0">
                  <Eye class="w-3.5 h-3.5" />
                  <span>Ver indicador</span>
                </span>
              </div>

              <h3 class="text-xs sm:text-[13px] font-bold text-white group-hover:text-cyan-200 leading-snug">
                {{ kpiItem.name }}
              </h3>

              <p class="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                {{ kpiItem.whatItMeasures }}
              </p>
            </div>

            <div class="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-slate-400">
              <span class="truncate">
                Campos: <strong class="text-slate-200">{{ kpiItem.fieldsUsed.slice(0, 2).map(formatSpanishFieldLabel).join(', ') }}</strong>
              </span>
              <span class="font-kpi text-sky-300 shrink-0">
                {{ formatEnabledChartsLabel(kpiItem.enabledChartTypes) }}
              </span>
            </div>
          </article>
        </div>
      </section>
    </div>

    <!-- ==================================================================== -->
    <!-- MODAL AUTOMÁTICO: CAMPO NO EXISTENTE EN EL ORIGEN CSV                -->
    <!-- ==================================================================== -->
    <Teleport to="body">
      <div
        v-if="originMissingModal.isOpen"
        class="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
        @click.self="originMissingModal.isOpen = false"
      >
        <div
          role="alertdialog"
          aria-modal="true"
          class="relative w-full max-w-lg rounded-2xl border border-amber-400/45 bg-[#0e131f] p-6 text-slate-100 shadow-[0_24px_64px_rgba(0,0,0,0.95)] space-y-4"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="inline-flex items-center gap-2.5">
              <div class="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-500/15 text-amber-300 shrink-0">
                <AlertTriangle class="w-5 h-5" />
              </div>
              <div>
                <span class="block text-[10.5px] font-kpi font-bold uppercase tracking-wider text-amber-300">
                  Validación de Origen ClickUp
                </span>
                <h3 class="text-base font-extrabold text-white">
                  Campo no existente en el origen CSV
                </h3>
              </div>
            </div>

            <button
              type="button"
              class="cursor-pointer rounded-lg p-1 text-slate-400 hover:text-white"
              @click="originMissingModal.isOpen = false"
            >
              <X class="w-4 h-4" />
            </button>
          </div>

          <div class="space-y-2 rounded-xl border border-amber-400/25 bg-[#090d16] p-3.5 text-xs">
            <div
              v-for="mField in originMissingModal.missingFields"
              :key="`mod-miss-${mField.fieldName}`"
              class="space-y-1 pb-2 last:pb-0 border-b last:border-b-0 border-white/[0.06]"
            >
              <div class="flex items-center justify-between gap-2">
                <strong class="font-mono text-amber-200">«{{ mField.fieldName }}»</strong>
                <span class="rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-mono font-bold text-amber-200">
                  {{ mField.badgeText }}
                </span>
              </div>
              <p class="text-[11px] text-slate-300 leading-relaxed">
                {{ mField.alertMessage }}
              </p>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              class="cursor-pointer rounded-lg border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-slate-300 hover:text-white"
              @click="originMissingModal.isOpen = false"
            >
              {{ originMissingModal.pendingSaveAfterConfirm ? 'Volver a revisar' : 'Entendido' }}
            </button>

            <button
              v-if="originMissingModal.pendingSaveAfterConfirm"
              type="button"
              class="cursor-pointer rounded-lg bg-amber-400 hover:bg-amber-300 px-4 py-2 text-xs font-kpi font-extrabold text-slate-950"
              @click="persistKpiNow"
            >
              Crear KPI con aviso «Falta campo en origen»
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ==================================================================== -->
    <!-- MODAL INSPECTOR INTERACTIVO AL TOCAR CUALQUIER KPI                   -->
    <!-- ==================================================================== -->
    <Teleport to="body">
      <div
        v-if="inspectedKpiModal.isOpen && inspectedKpiModal.item"
        class="fixed inset-0 z-[130] flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md"
        @click.self="inspectedKpiModal.isOpen = false"
      >
        <div
          role="dialog"
          aria-modal="true"
          class="relative w-full max-w-2xl rounded-2xl border border-cyan-400/35 bg-[#0B0F17] p-5 sm:p-6 text-slate-100 shadow-[0_24px_64px_rgba(0,0,0,0.92)] space-y-4 max-h-[92vh] overflow-y-auto"
        >
          <div class="flex items-start justify-between gap-3 pb-3 border-b border-white/[0.08]">
            <div class="space-y-1 pr-8">
              <div class="inline-flex items-center gap-2 flex-wrap">
                <span
                  class="rounded px-2 py-0.5 text-[10.5px] font-kpi font-bold border"
                  :class="
                    inspectedKpiModal.item.isNative
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-lime-400/45 bg-lime-500/15 text-lime-300'
                  "
                >
                  {{
                    inspectedKpiModal.item.isNative
                      ? `${inspectedKpiModal.item.code} · Indicador Fijo del Sistema`
                      : 'KPI Personalizado'
                  }}
                </span>
                <span class="rounded bg-cyan-500/12 border border-cyan-400/35 px-2 py-0.5 text-[10.5px] font-kpi font-semibold text-cyan-200">
                  {{ resolveSectionMeta(inspectedKpiModal.item.targetSection).shortLabel }}
                </span>
                <span
                  v-if="inspectedKpiModal.item.hasMissingOriginFields"
                  class="rounded border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200"
                >
                  Falta campo en origen
                </span>
              </div>
              <h3 class="text-base sm:text-lg font-extrabold text-white">
                {{ inspectedKpiModal.item.name }}
              </h3>
            </div>

            <button
              type="button"
              class="cursor-pointer rounded-xl border border-white/15 bg-white/[0.06] p-1.5 text-slate-300 hover:text-white"
              @click="inspectedKpiModal.isOpen = false"
            >
              <X class="w-4 h-4" />
            </button>
          </div>

          <div class="rounded-xl border border-white/[0.08] bg-[#10192d] p-3.5 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[10.5px] font-kpi font-bold uppercase tracking-wider text-emerald-300">
                Demostración Interactiva (Clic en filtros para probar)
              </span>

              <div class="inline-flex items-center rounded-lg bg-[#0B0F17] border border-white/10 p-0.5 text-[10.5px] font-semibold">
                <button
                  v-for="cOpt in CHART_VISUAL_OPTIONS.filter((o) =>
                    (inspectedKpiModal.item.enabledChartTypes || ['doughnut', 'bar', 'area']).includes(o.type)
                  )"
                  :key="`insp-mode-${cOpt.type}`"
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="
                    inspectedKpiModal.activeChartMode === cOpt.type
                      ? 'bg-sky-400 text-slate-950 font-bold'
                      : 'text-slate-300 hover:text-white'
                  "
                  @click="inspectedKpiModal.activeChartMode = cOpt.type"
                >
                  {{ cOpt.label }}
                </button>
              </div>
            </div>

            <div
              v-if="inspectedKpiChartModel.filterChips.length > 0"
              class="flex flex-wrap items-center gap-1.5"
            >
              <button
                v-for="chip in inspectedKpiChartModel.filterChips"
                :key="`insp-chip-${chip.label}`"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border tabular-nums transition-colors"
                :class="
                  chip.active
                    ? 'bg-[#152036] border-white/[0.12] text-slate-200 hover:border-cyan-400/50'
                    : 'bg-[#0b111e] border-white/[0.04] text-slate-500 opacity-40 line-through'
                "
                @click="toggleInspectorCategoryChip(chip.label)"
              >
                <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: chip.color }" />
                <span>{{ chip.label }}</span>
                <strong class="font-kpi text-white">{{ chip.value }}</strong>
              </button>
              <button
                v-if="hiddenInspectorCategories.length > 0"
                type="button"
                class="cursor-pointer rounded px-2 py-0.5 text-[10px] font-bold bg-cyan-500/15 border border-cyan-400/45 text-cyan-300"
                @click="hiddenInspectorCategories = []"
              >
                ↺ Todos
              </button>
            </div>

            <div class="min-h-[224px] flex items-center justify-center">
              <EpicEChart
                v-if="inspectedKpiChartModel.hasData"
                :key="`insp-chart-${inspectedKpiModal.item.id}-${inspectedKpiModal.activeChartMode}-${hiddenInspectorCategories.join('|')}`"
                :height="220"
                class="w-full"
                :option="inspectedKpiChartModel.option"
              />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div class="rounded-xl border border-white/[0.07] bg-[#111827] p-3 space-y-1">
              <span class="text-[10.5px] font-kpi font-bold uppercase text-cyan-300">¿Qué mide este indicador?</span>
              <p class="text-slate-200 leading-relaxed">
                {{ inspectedKpiModal.item.whatItMeasures }}
              </p>
            </div>
            <div class="rounded-xl border border-white/[0.07] bg-[#111827] p-3 space-y-1">
              <span class="text-[10.5px] font-kpi font-bold uppercase text-lime-300">Regla de Cálculo</span>
              <p class="text-slate-200 leading-relaxed">
                {{ inspectedKpiModal.item.formulaSummary }}
              </p>
            </div>
          </div>

          <div class="rounded-xl border border-white/[0.07] bg-[#111827] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-[11px] font-semibold text-slate-400">Columnas CSV:</span>
              <span
                v-for="col in inspectedKpiModal.item.fieldsUsed"
                :key="`insp-col-${col}`"
                class="rounded border px-2 py-0.5 text-[10.5px] font-mono"
                :class="
                  !inspectFieldOriginStatus(col).existsInStandardOrigin && !col.includes('App Web')
                    ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                    : 'border-cyan-400/30 bg-cyan-500/10 text-cyan-200'
                "
              >
                {{ formatSpanishFieldLabel(col) }}
              </span>
            </div>

            <div v-if="inspectedKpiModal.item.isNative" class="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <Lock class="w-3.5 h-3.5 text-emerald-400" />
              <span>Fijo del sistema</span>
            </div>
            <div v-else class="inline-flex items-center gap-2">
              <button
                type="button"
                class="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                @click="loadExistingKpiIntoForm(inspectedKpiModal.item)"
              >
                <Pencil class="w-3.5 h-3.5" />
                <span>Editar</span>
              </button>
              <button
                type="button"
                aria-label="Eliminar KPI"
                title="Eliminar KPI"
                class="cursor-pointer inline-flex items-center justify-center rounded-lg border border-rose-500/45 bg-rose-500/15 p-1.5 text-rose-200 hover:bg-rose-500/25"
                @click="requestDeleteKpiWithPin(inspectedKpiModal.item)"
              >
                <Trash2 class="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ==================================================================== -->
    <!-- PANEL FLOTANTE NO BLOQUEANTE: TUTORIAL INTERACTIVO EN 4 PASOS        -->
    <!-- ==================================================================== -->
    <Teleport to="body">
      <div
        v-if="tutorialState.isOpen"
        class="fixed bottom-5 right-5 z-[135] w-[92vw] max-w-md rounded-2xl border-2 border-lime-400/70 bg-[#0B0F19]/98 p-4 text-slate-100 shadow-[0_20px_60px_rgba(0,0,0,0.92),0_0_28px_rgba(163,230,53,0.25)] backdrop-blur-xl space-y-3"
        role="region"
        aria-label="Tutorial interactivo para crear KPIs"
      >
        <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
          <div class="inline-flex items-center gap-2">
            <span class="rounded-md bg-lime-400 px-2 py-0.5 text-[10px] font-kpi font-black uppercase text-slate-950">
              Paso {{ currentTutorialStep.step }} de {{ STUDIO_TUTORIAL_STEPS.length }}
            </span>
            <span class="text-[11px] font-kpi font-bold text-cyan-300 uppercase">
              Tutorial Interactivo
            </span>
          </div>

          <button
            type="button"
            class="cursor-pointer rounded-lg p-1 text-slate-400 hover:text-white"
            @click="closeInteractiveTutorial"
          >
            <X class="w-4 h-4" />
          </button>
        </div>

        <div class="space-y-1.5">
          <h4 class="text-xs sm:text-sm font-extrabold text-white">
            {{ currentTutorialStep.title }}
          </h4>
          <p class="text-[11.5px] text-slate-300 leading-relaxed">
            {{ currentTutorialStep.body }}
          </p>
        </div>

        <!-- Botón interactivo para ejecutar la demostración de este paso en vivo -->
        <button
          type="button"
          class="cursor-pointer w-full rounded-lg border border-cyan-400/50 bg-cyan-500/15 hover:bg-cyan-500/25 px-3 py-1.5 text-xs font-kpi font-bold text-cyan-200 transition text-center"
          @click="runTutorialStepAction"
        >
          ▶ {{ currentTutorialStep.actionLabel }}
        </button>

        <div class="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            :disabled="tutorialState.stepIndex === 0"
            class="cursor-pointer rounded-lg border border-white/15 bg-white/[0.05] px-3 py-1 text-xs font-semibold text-slate-300 hover:text-white disabled:opacity-35"
            @click="goTutorialStep(-1)"
          >
            ← Anterior
          </button>

          <div class="inline-flex items-center gap-1.5">
            <span
              v-for="(st, sIdx) in STUDIO_TUTORIAL_STEPS"
              :key="`tut-dot-${st.step}`"
              class="h-1.5 rounded-full transition-all"
              :class="
                sIdx === tutorialState.stepIndex
                  ? 'w-5 bg-lime-400'
                  : 'w-1.5 bg-slate-600'
              "
            />
          </div>

          <button
            v-if="tutorialState.stepIndex < STUDIO_TUTORIAL_STEPS.length - 1"
            type="button"
            class="cursor-pointer rounded-lg bg-lime-400 hover:bg-lime-300 px-3 py-1 text-xs font-kpi font-extrabold text-slate-950"
            @click="goTutorialStep(1)"
          >
            Siguiente →
          </button>
          <button
            v-else
            type="button"
            class="cursor-pointer rounded-lg bg-emerald-400 hover:bg-emerald-300 px-3 py-1 text-xs font-kpi font-extrabold text-slate-950"
            @click="closeInteractiveTutorial"
          >
            ¡Listo!
          </button>
        </div>
      </div>
    </Teleport>

    <!-- Modal de Seguridad (clave 123456) al pulsar el ícono de Papelera -->
    <RestrictedActionModal
      v-model:open="isDeletePinModalOpen"
      target-type="kpi"
      :target-area="kpiPendingDelete"
      @confirm-admin-delete="confirmDeleteKpiAfterPin"
    />
  </MainLayout>
</template>

<style scoped>
select option,
select optgroup {
  background-color: #0B0F17 !important;
  color: #ffffff !important;
}

.studio-surface {
  background: #111827;
  border: 1px solid #1e293b;
  box-shadow: 0 12px 28px -8px rgba(0, 0, 0, 0.65);
}

.studio-card {
  background: linear-gradient(180deg, #10192d 0%, #0d1424 100%);
  border: 1px solid #1c2b48;
  box-shadow: 0 12px 28px -8px rgba(0, 0, 0, 0.65);
}

:global(.light) .studio-surface,
:global([data-theme="light"]) .studio-surface,
:global(.light) .studio-card,
:global([data-theme="light"]) .studio-card {
  background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
  border-color: #cbd5e1;
  box-shadow: 0 8px 22px -8px rgba(15, 23, 42, 0.12);
  color: #0f172a;
}

:global(.light) .studio-card h1,
:global(.light) .studio-card h2,
:global(.light) .studio-card h3,
:global([data-theme="light"]) .studio-card h1,
:global([data-theme="light"]) .studio-card h2,
:global([data-theme="light"]) .studio-card h3 {
  color: #0f172a;
}
</style>
