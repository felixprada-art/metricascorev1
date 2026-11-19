<script setup>
/**
 * ============================================================================
 * Componente: SprintModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Modal de creación y configuración de Sprints para el Portafolio EPIC.
 *   Incluye:
 *   - Dropzone interactivo de CSV de ClickUp (Drag & Drop + selector de archivo).
 *   - Modal Independiente Superpuesto de Pre-Ingesta (`max-w-4xl`, alto contraste)
 *     con inventario completo de los 15 campos clave, encabezados detectados vs
 *     42 canónicos faltantes, input editable del Nombre del Sprint autodetectado
 *     y acción directa en 1 paso (`✓ Aceptar y Crear Sprint` / `✓ Aceptar y Actualizar Sprint`).
 *   - Pre-hidratación asíncrona con Web Worker (`useSchemaCatalogStore.ingestCsvForSprintCreation`)
 *     y compresión LZW Base64 / UTF-16 preservando el `ingestionAudit` completo.
 * ============================================================================
 */

import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import Papa from 'papaparse'
import {
  X,
  Layers,
  Calendar,
  CheckCircle2,
  Clock,
  Sparkles,
  Trash2,
  AlertCircle,
  AlertTriangle,
  Upload,
  FileSpreadsheet,
  ArrowRight,
  Loader2,
  Database,
  ShieldCheck,
  Check,
  Folder
} from 'lucide-vue-next'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import { useUsersStore } from '../stores/usersStore.js'
import { usePortfolioStore } from '../stores/portfolioStore.js'
import { useAreasStore } from '../stores/areasStore.js'
import {
  analyzeCsvPreIngestion,
  resetGlobalIngestionState
} from '../../infrastructure/csv/CsvIngestionAdapter.js'
import {
  CSV_EXPORT_MODES,
  COLUMN_AUDIT_STATES,
  buildCanonicalHomologatedSprintName
} from '../../infrastructure/csv/csvIngestionValidator.js'
import {
  compressForLocalCache,
  decompressFromFirestore
} from '../../infrastructure/compression/PayloadCompressionService.js'
import CsvSchemaBadge from './CsvSchemaBadge.vue'
import { formatCleanSprintTitle } from '../../application/utils/sprintTitleFormatter.js'

const props = defineProps({
  open: {
    type: Boolean,
    default: false
  },
  modelValue: {
    type: Object,
    default: () => ({})
  },
  isSaving: {
    type: Boolean,
    default: false
  },
  isNew: {
    type: Boolean,
    default: true
  },
  projectName: {
    type: String,
    default: 'Proyecto'
  },
  productId: {
    type: String,
    default: ''
  },
  existingSprints: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['update:open', 'save', 'save-batch', 'delete'])

const schemaStore = useSchemaCatalogStore()
const usersStore = useUsersStore()
const portfolioStore = usePortfolioStore()
const areasStore = useAreasStore()

const formData = ref({
  name: '',
  status: 'planned',
  startDate: '',
  endDate: '',
  goal: ''
})

const dateError = ref('')
const nameError = ref('')

// ============================================================================
// ESTADO REACTIVO DEL DROPZONE Y MODAL INDEPENDIENTE DE PRE-INGESTA CSV
// ============================================================================
const csvDropInputRef = ref(null)
const isDraggingCsv = ref(false)
const isProcessingCsv = ref(false)
const csvUploadError = ref('')
const uploadedCsvFileName = ref('')
/** Paquete retornado por el Web Worker tras procesar el CSV del Sprint */
const hydratedCsvBundle = ref(null)
/** Metadatos extraídos por expresión regular desde la columna 'Sprints' (#26) */
const parsedSprintHeaderMeta = ref(null)
/** Nombre de respaldo autocompletado cuando el CSV no trae columna 'Sprints', 'List' ni 'Folder' */
const fallbackCsvSprintName = ref('')
/** Indica si el CSV cargado no incluye la columna 'tags' */
const csvMissingTagsColumn = ref(false)
/** Estado del Modal Independiente de Revisión Pre-Ingesta (`max-w-4xl`) */
const pendingPreIngestionReview = ref(null)
/** Nombre editable del Sprint dentro del Modal de Pre-Ingesta */
const stagedSprintName = ref('')
/** Etiqueta de origen del nombre autodetectado en el Modal de Pre-Ingesta */
const stagedNameOrigin = ref('')
/** Error de validación de nombre dentro del Modal de Pre-Ingesta */
const stagedNameError = ref('')
/** ID determinista generado al abrir el modal para enlazar 1:1 el caché del Worker con el Sprint creado */
const draftSprintId = ref('')
/** Bandera para saber si el Sprint finalmente se guardó y evitar purgar su caché al cerrar el modal */
const wasSavedSuccessfully = ref(false)
/** Casilla de confirmación cuando el CSV pertenece a otro Squad distinto al Portafolio actual */
const confirmCrossSquadOverride = ref(false)
/** Metadatos retenidos de carga cruzada en modo prueba para no contaminar áreas en usersStore */
const confirmedCrossSquadMeta = ref(null)

const squadMismatchInfo = computed(
  () => pendingPreIngestionReview.value?.audit?.squadDetection || null
)

const isCrossSquadBlocked = computed(() =>
  Boolean(squadMismatchInfo.value?.hasMismatch && !confirmCrossSquadOverride.value)
)

// Estado reactivo para Carga Múltiple en Lote (2 o más archivos CSV simultáneos)
const pendingBatchPreIngestion = ref([])
const confirmBatchCrossSquadOverride = ref(false)
const isProcessingBatchCsv = ref(false)
const batchProgressIndex = ref(0)
const batchGlobalError = ref('')

const batchMismatchedItems = computed(() =>
  pendingBatchPreIngestion.value.filter((item) => item.hasSquadMismatch)
)

const batchMismatchedSquadNames = computed(() =>
  Array.from(
    new Set(
      batchMismatchedItems.value
        .map((item) => item.detectedSquadName)
        .filter(Boolean)
    )
  )
)

const isBatchCrossSquadBlocked = computed(() =>
  Boolean(batchMismatchedItems.value.length > 0 && !confirmBatchCrossSquadOverride.value)
)

/**
 * Expresión regular para descomponer el string exacto de la columna 'Sprints' (#26) de ClickUp.
 */
const CLICKUP_SPRINT_COLUMN_REGEX =
  /^\[?\s*(.+?)\s*[({]\s*(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?)\s*(?:[-–—]|al?)\s*(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?)\s*[)}]\s*\]?$/i

/**
 * Resuelve un par de fechas válidas (inicio y cierre) desde los textos cortos de ClickUp.
 */
function resolveClickUpSprintDatePair(rawStart, rawEnd, referenceYear) {
  const parseParts = (raw) => {
    const parts = String(raw || '')
      .trim()
      .replace(/\s+/g, '')
      .split(/[/.-]/)
    if (parts.length < 2) return null
    const p0 = Number.parseInt(parts[0], 10)
    const p1 = Number.parseInt(parts[1], 10)
    const resolvedYear =
      parts[2] !== undefined && parts[2] !== ''
        ? (parts[2].length === 2 ? 2000 + Number.parseInt(parts[2], 10) : Number.parseInt(parts[2], 10))
        : referenceYear
    if (!Number.isInteger(p0) || !Number.isInteger(p1) || !Number.isInteger(resolvedYear)) return null
    return { p0, p1, resolvedYear }
  }

  const startParsed = parseParts(rawStart)
  const endParsed = parseParts(rawEnd)
  if (!startParsed && !endParsed) return { startDateObj: null, endDateObj: null }

  let isAmerican = false
  if ((startParsed && startParsed.p1 > 12) || (endParsed && endParsed.p1 > 12)) {
    isAmerican = true
  } else if ((startParsed && startParsed.p0 > 12) || (endParsed && endParsed.p0 > 12)) {
    isAmerican = false
  } else if (startParsed && endParsed) {
    if (startParsed.p0 === endParsed.p0 && startParsed.p1 !== endParsed.p1) {
      isAmerican = true
    } else {
      const dmyS = new Date(startParsed.resolvedYear, startParsed.p1 - 1, startParsed.p0)
      const dmyE = new Date(endParsed.resolvedYear, endParsed.p1 - 1, endParsed.p0)
      const mdyS = new Date(startParsed.resolvedYear, startParsed.p0 - 1, startParsed.p1)
      const mdyE = new Date(endParsed.resolvedYear, endParsed.p0 - 1, endParsed.p1)
      const dmySpan = (dmyE.getTime() - dmyS.getTime()) / 86400000
      const mdySpan = (mdyE.getTime() - mdyS.getTime()) / 86400000
      isAmerican = (dmySpan < 0 || dmySpan > 45) && mdySpan >= 0 && mdySpan <= 45
    }
  }

  const constructDate = (parsed) => {
    if (!parsed) return null
    const day = isAmerican ? parsed.p1 : parsed.p0
    const month = isAmerican ? parsed.p0 : parsed.p1
    const year = parsed.resolvedYear
    if (month < 1 || month > 12 || day < 1 || day > 31) return null

    const dateObj = new Date(year, month - 1, day)
    if (
      Number.isNaN(dateObj.getTime()) ||
      dateObj.getFullYear() !== year ||
      dateObj.getMonth() !== month - 1 ||
      dateObj.getDate() !== day
    ) {
      return null
    }
    return dateObj
  }

  const startDateObj = constructDate(startParsed)
  let endDateObj = constructDate(endParsed)

  const endHasExplicitYear = String(rawEnd || '').split(/[/.-]/).length >= 3
  if (startDateObj && endDateObj && !endHasExplicitYear && endDateObj < startDateObj) {
    if (endParsed) {
      endParsed.resolvedYear += 1
      endDateObj = constructDate(endParsed)
    }
  }

  return { startDateObj, endDateObj }
}

function formatDateObjToIsoInput(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return ''
  const y = dateObj.getFullYear()
  const m = String(dateObj.getMonth() + 1).padStart(2, '0')
  const d = String(dateObj.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * Obtiene el string exacto de la columna 'Sprints' (#26) desde el texto CSV crudo.
 */
function extractExactSprintsColumnString(rawCsvText, fallbackDetected = '') {
  try {
    const parsed = Papa.parse(rawCsvText, {
      header: true,
      skipEmptyLines: true
    })
    const rows = Array.isArray(parsed?.data) ? parsed.data : []
    const fields = Array.isArray(parsed?.meta?.fields) ? parsed.meta.fields : []
    const sprintFieldKey =
      fields.find((f) => String(f).trim() === 'Sprints') ||
      fields.find((f) => /^sprints?$/i.test(String(f).trim()))

    if (sprintFieldKey && rows.length > 0) {
      const freqMap = new Map()
      for (const row of rows) {
        const rawCell = String(row?.[sprintFieldKey] ?? '').trim()
        if (!rawCell || rawCell === '[]') continue

        if (CLICKUP_SPRINT_COLUMN_REGEX.test(rawCell)) {
          freqMap.set(rawCell, (freqMap.get(rawCell) || 0) + 1)
          continue
        }

        const inner = rawCell.replace(/^\[|\]$/g, '').trim()
        const segments = inner
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        for (const seg of segments) {
          const bracketedSeg = `[${seg}]`
          freqMap.set(bracketedSeg, (freqMap.get(bracketedSeg) || 0) + 1)
        }
      }

      let bestRaw = ''
      let bestCount = -1
      for (const [candidate, count] of freqMap.entries()) {
        const hasSprintPattern = CLICKUP_SPRINT_COLUMN_REGEX.test(candidate)
        const score = hasSprintPattern ? count + 10000 : count
        if (score > bestCount) {
          bestCount = score
          bestRaw = candidate
        }
      }
      if (bestRaw) return bestRaw
    }
  } catch {
    // Fallback silencioso
  }

  return String(fallbackDetected || '').trim()
}

/**
 * Parsea el string exacto de la columna 'Sprints' extrayendo nombre y fechas ISO.
 */
/**
 * Parsea el string de la columna 'Sprints' de ClickUp extrayendo el nombre base y rango de fechas.
 * Si la celda viene vacía, intenta resolver las fechas numéricas desde el nombre del archivo (ej. ClickUp export "9 21 10 23").
 */
function parseClickUpSprintMetadata(rawSprintColText, rawFileName = '') {
  const cleanRaw = String(rawSprintColText || '').trim()
  const cleanFileName = String(rawFileName || '').trim()
  if (!cleanRaw && !cleanFileName) return null

  const match = cleanRaw ? cleanRaw.match(CLICKUP_SPRINT_COLUMN_REGEX) : null
  if (!match) {
    let fallbackClean = cleanRaw.replace(/^\[|\]$/g, '').trim()
    if (!fallbackClean && cleanFileName) {
      fallbackClean = cleanFileName.replace(/\.csv$/i, '')
    }

    let fileStartIso = ''
    let fileEndIso = ''
    let startDateRaw = ''
    let endDateRaw = ''
    let formattedName = fallbackClean

    if (cleanFileName) {
      const textWithoutSprint = cleanFileName.replace(/\bsprint[\s_-]*#?\d+\b/gi, '')
      const spaceFourMatch = textWithoutSprint.match(
        /\b(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\b/
      )
      if (spaceFourMatch) {
        const p1 = Number.parseInt(spaceFourMatch[1], 10)
        const p2 = Number.parseInt(spaceFourMatch[2], 10)
        const p3 = Number.parseInt(spaceFourMatch[3], 10)
        const p4 = Number.parseInt(spaceFourMatch[4], 10)
        let isAmerican = true
        if (p1 > 12 || p3 > 12) {
          isAmerican = false
        } else if (p2 > 12 || p4 > 12) {
          isAmerican = true
        }
        const day1 = isAmerican ? p2 : p1
        const mon1 = isAmerican ? p1 : p2
        const day2 = isAmerican ? p4 : p3
        const mon2 = isAmerican ? p3 : p4
        const curYear = new Date().getFullYear()
        if (
          mon1 >= 1 &&
          mon1 <= 12 &&
          mon2 >= 1 &&
          mon2 <= 12 &&
          day1 >= 1 &&
          day1 <= 31 &&
          day2 >= 1 &&
          day2 <= 31
        ) {
          const d1Str = String(day1).padStart(2, '0')
          const d2Str = String(day2).padStart(2, '0')
          fileStartIso = `${curYear}-${String(mon1).padStart(2, '0')}-${d1Str}`
          fileEndIso = `${curYear}-${String(mon2).padStart(2, '0')}-${d2Str}`
          startDateRaw = `${d1Str}/${String(mon1).padStart(2, '0')}`
          endDateRaw = `${d2Str}/${String(mon2).padStart(2, '0')}`
          formattedName = `${fallbackClean} (${startDateRaw} al ${endDateRaw})`
        }
      }
    }

    return fallbackClean
      ? {
          rawText: cleanRaw || cleanFileName,
          baseName: fallbackClean,
          startDateRaw,
          endDateRaw,
          formattedName,
          startIso: fileStartIso,
          endIso: fileEndIso
        }
      : null
  }

  const baseName = match[1].trim()
  const startDateRaw = match[2].trim()
  const endDateRaw = match[3].trim()
  const formattedName = `${baseName} (${startDateRaw} al ${endDateRaw})`

  const currentYear = new Date().getFullYear()
  const { startDateObj, endDateObj } = resolveClickUpSprintDatePair(
    startDateRaw,
    endDateRaw,
    currentYear
  )

  return {
    rawText: cleanRaw,
    baseName,
    startDateRaw,
    endDateRaw,
    formattedName,
    startIso: formatDateObjToIsoInput(startDateObj),
    endIso: formatDateObjToIsoInput(endDateObj)
  }
}

/**
 * Desambigua un nombre candidato de Sprint si ya existe uno idéntico en el portafolio
 * (ideal al cargar dos exportaciones del mismo Sprint para comparación A/B).
 */
function ensureUniqueSprintCandidate(
  baseCandidate,
  existingSprints = [],
  currentSprintId = '',
  isNew = true,
  exportModeSuffix = ''
) {
  const cleanBase = formatCleanSprintTitle(baseCandidate, false)
  if (!cleanBase) return ''

  const existingLowerSet = new Set(
    (Array.isArray(existingSprints) ? existingSprints : [])
      .filter((s) => s && (isNew || s.id !== currentSprintId) && s.name)
      .map((s) => formatCleanSprintTitle(s.name, false).toLowerCase())
  )

  if (!existingLowerSet.has(cleanBase.toLowerCase())) {
    return cleanBase
  }

  let suffix = 2
  while (existingLowerSet.has(`${cleanBase} (${suffix})`.toLowerCase())) {
    suffix += 1
  }
  return `${cleanBase} (${suffix})`
}

/**
 * Construye un nombre limpio de respaldo para el Sprint desde el nombre del archivo CSV.
 */
function buildFallbackSprintName(
  rawFileName,
  projectName,
  existingSprints = [],
  currentSprintId = '',
  isNew = true,
  exportModeSuffix = '',
  startIso = '',
  endIso = '',
  exportType = ''
) {
  const canonicalCandidate = buildCanonicalHomologatedSprintName({
    rawSprintText: '',
    fileName: rawFileName,
    areaName: projectName,
    startIso,
    endIso,
    exportType
  })

  return ensureUniqueSprintCandidate(
    canonicalCandidate,
    existingSprints,
    currentSprintId,
    isNew,
    exportModeSuffix
  )
}

/**
 * Elimina corchetes `[` y `]` residuales provenientes de celdas nativas de ClickUp (`Sprints`).
 */
function stripSprintBrackets(rawText) {
  return String(rawText || '')
    .replace(/[\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const detectedClickUpSprintName = computed(() => {
  const rawDetected = stripSprintBrackets(
    hydratedCsvBundle.value?.detectedSprintName || parsedSprintHeaderMeta.value?.formattedName || ''
  )
  if (!rawDetected) return ''
  const targetArea =
    confirmedCrossSquadMeta.value?.detectedSquadName || props.projectName
  return buildCanonicalHomologatedSprintName({
    rawSprintText: rawDetected,
    fileName: uploadedCsvFileName.value,
    areaName: targetArea,
    startIso: parsedSprintHeaderMeta.value?.startIso || '',
    endIso: parsedSprintHeaderMeta.value?.endIso || '',
    exportType: hydratedCsvBundle.value?.ingestionAudit?.exportType || ''
  })
})

const hasHydratedCsvReady = computed(() => {
  return Boolean(hydratedCsvBundle.value && Number(hydratedCsvBundle.value.rowCount) > 0)
})

const todayIso = computed(() => {
  const d = new Date()
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
})

function parseToIso(displayDate) {
  if (!displayDate || typeof displayDate !== 'string') return ''
  const trimmed = displayDate.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  const parts = trimmed.split('/')
  if (parts.length === 3) {
    const [d, m, y] = parts
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  }
  return ''
}

function formatToDisplay(isoDate) {
  if (!isoDate || typeof isoDate !== 'string') return ''
  const trimmed = isoDate.trim()
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) return trimmed
  const parts = trimmed.split('-')
  if (parts.length === 3) {
    const [y, m, d] = parts
    return `${d}/${m}/${y}`
  }
  return isoDate
}

const calculatedDurationDays = computed(() => {
  if (!formData.value.startDate || !formData.value.endDate) return 14
  const start = new Date(formData.value.startDate)
  const end = new Date(formData.value.endDate)
  const diffTime = end.getTime() - start.getTime()
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1
  return diffDays > 0 ? diffDays : 14
})

const calculatedDurationText = computed(() => {
  const days = calculatedDurationDays.value
  if (days === 14) return '2 semanas'
  if (days % 7 === 0) return `${days / 7} semanas`
  return `${days} días`
})

function discardUnsavedDraftDataset() {
  if (props.isNew && !wasSavedSuccessfully.value && draftSprintId.value && hydratedCsvBundle.value) {
    schemaStore.clearSchemaContext(draftSprintId.value)
  }
  pendingPreIngestionReview.value = null
  pendingBatchPreIngestion.value = []
  confirmBatchCrossSquadOverride.value = false
  isProcessingBatchCsv.value = false
  batchProgressIndex.value = 0
  batchGlobalError.value = ''
  confirmCrossSquadOverride.value = false
  confirmedCrossSquadMeta.value = null
  stagedSprintName.value = ''
  stagedNameOrigin.value = ''
  stagedNameError.value = ''
  hydratedCsvBundle.value = null
  parsedSprintHeaderMeta.value = null
  fallbackCsvSprintName.value = ''
  csvMissingTagsColumn.value = false
  uploadedCsvFileName.value = ''
  csvUploadError.value = ''
  isDraggingCsv.value = false
  isProcessingCsv.value = false
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      dateError.value = ''
      nameError.value = ''
      csvUploadError.value = ''
      uploadedCsvFileName.value = ''
      pendingPreIngestionReview.value = null
      pendingBatchPreIngestion.value = []
      confirmBatchCrossSquadOverride.value = false
      isProcessingBatchCsv.value = false
      batchProgressIndex.value = 0
      batchGlobalError.value = ''
      confirmCrossSquadOverride.value = false
      confirmedCrossSquadMeta.value = null
      stagedSprintName.value = ''
      stagedNameOrigin.value = ''
      stagedNameError.value = ''
      hydratedCsvBundle.value = null
      parsedSprintHeaderMeta.value = null
      fallbackCsvSprintName.value = ''
      csvMissingTagsColumn.value = false
      isDraggingCsv.value = false
      isProcessingCsv.value = false
      wasSavedSuccessfully.value = false

      const src = props.modelValue || {}
      draftSprintId.value =
        !props.isNew && src.id
          ? String(src.id)
          : `sprint-${Date.now().toString(36)}`

      let defaultStart = todayIso.value
      let defaultEnd = ''
      if (defaultStart) {
        const d = new Date()
        d.setDate(d.getDate() + 13)
        const year = d.getFullYear()
        const month = String(d.getMonth() + 1).padStart(2, '0')
        const day = String(d.getDate()).padStart(2, '0')
        defaultEnd = `${year}-${month}-${day}`
      }

      formData.value = {
        name: src.name || '',
        status: src.status || 'planned',
        startDate: src.startDate ? parseToIso(src.startDate) : defaultStart,
        endDate: src.endDate ? parseToIso(src.endDate) : defaultEnd,
        goal: src.goal || src.description || ''
      }
    }
  },
  { immediate: true }
)

watch(
  () => formData.value.startDate,
  (newStart) => {
    if (newStart) {
      dateError.value = ''
      if (formData.value.endDate && formData.value.endDate < newStart) {
        formData.value.endDate = newStart
      }
    }
  }
)

const statusOptions = [
  { id: 'planned', label: 'En Planificación', icon: Clock },
  { id: 'active', label: 'En curso (Activo)', icon: Sparkles },
  { id: 'closed', label: 'Cerrado', icon: CheckCircle2 }
]

// ============================================================================
// FLUJO DEL MODAL INDEPENDIENTE DE PRE-INGESTA CON ACCIÓN DIRECTA
// ============================================================================

function triggerCsvSelector() {
  if (isProcessingCsv.value) return
  csvDropInputRef.value?.click()
}

/**
 * Abrevia nombres largos de desarrolladores ("Nombre Apellido Segundo") a formato compacto ("Nombre A.")
 * para mantener pills limpios sin desbordar las filas de la categoría Ejecución y Gobernanza.
 */
function formatCompactDevChip(fullName) {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length <= 1) return parts[0] || ''
  return `${parts[0]} ${parts[1][0]?.toUpperCase() || ''}.`
}

/**
 * Modelo de vista estructurado para el Modal Widescreen Pre-Ingesta (max-w-[1660px], Zero-Scroll, 4 Categorías).
 * Conserva 100% intacto `ingestionAudit` en memoria (incluyendo `detectedHeaders` y `missingCanonicalHeaders`
 * para el comparador A/B) y proyecta únicamente textos legibles y resúmenes ejecutivos sin ruido visual.
 */
const preIngestionWidescreenModel = computed(() => {
  const audit = pendingPreIngestionReview.value?.audit
  if (!audit) return null

  const isAllColumns = audit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
  const validRows = Number(audit.validRowCount || 0)
  const rawRows = Number(audit.rawRowCount || 0)
  const rawColumnCount = Number(
    audit.rawColumnCount || audit.detectedHeaders?.length || 0
  )

  const fieldInventoryList = Array.isArray(audit.fieldInventory)
    ? audit.fieldInventory
    : []
  const fieldMap = new Map()
  for (const item of fieldInventoryList) {
    if (item?.key) fieldMap.set(item.key, item)
  }

  // Mapa de nombres cortos ejecutivos para el resumen de los 15 Campos Operativos Clave
  const SHORT_BUSINESS_LABELS = {
    taskId: 'Task ID',
    taskName: 'Task Name',
    taskType: 'Task Type',
    priority: 'Priority',
    sprints: 'Sprints',
    parentId: 'Parent ID',
    tags: 'Tags',
    status: 'Status',
    assignee: 'Assignee',
    complexity: 'Complejidad',
    mrApprover: 'Aprobador MR',
    startDate: 'Start Date',
    devEndDate: 'Fecha de Fin (DES)',
    dateCreated: 'Date Created',
    dateClosed: 'Date Closed'
  }

  const orderedOperationalKeys = [
    'taskId',
    'taskName',
    'taskType',
    'priority',
    'sprints',
    'parentId',
    'tags',
    'status',
    'assignee',
    'complexity',
    'mrApprover',
    'startDate',
    'devEndDate',
    'dateCreated',
    'dateClosed'
  ]

  const missingOperationalFields = []
  let includedOperationalCount = 0

  for (const key of orderedOperationalKeys) {
    const f = fieldMap.get(key)
    const state = f?.state || COLUMN_AUDIT_STATES.MISSING
    if (state === COLUMN_AUDIT_STATES.MISSING) {
      missingOperationalFields.push(SHORT_BUSINESS_LABELS[key] || f?.label || key)
    } else {
      includedOperationalCount += 1
    }
  }

  const totalOperationalCount = orderedOperationalKeys.length

  /**
   * Limita pastillas suaves sin borde a un máximo de 3 elementos visibles + `+N` si hay más.
   */
  const capSoftPills = (items = []) => {
    const clean = items.filter(Boolean)
    if (clean.length <= 3) return clean
    return [...clean.slice(0, 3), `+${clean.length - 3}`]
  }

  const buildRow = (
    key,
    fallbackLabel,
    { subText = '', softPills = [], customOverride = null } = {}
  ) => {
    const f = fieldMap.get(key)
    const state = f?.state || COLUMN_AUDIT_STATES.MISSING
    const filled = Number(f?.filledCount || 0)
    const total = Number(f?.totalRows ?? validRows)

    if (customOverride) {
      return {
        key,
        label: f?.label || fallbackLabel,
        dotClass: customOverride.dotClass,
        badgeText: customOverride.badgeText,
        badgeClass: customOverride.badgeClass,
        subText,
        softPills: capSoftPills(softPills)
      }
    }

    if (state === COLUMN_AUDIT_STATES.WITH_DATA) {
      return {
        key,
        label: f?.label || fallbackLabel,
        dotClass: 'bg-emerald-400',
        badgeText: `${filled}/${total}`,
        badgeClass:
          filled === total && total > 0
            ? 'text-emerald-300 font-semibold'
            : 'text-white font-semibold',
        subText,
        softPills: capSoftPills(softPills)
      }
    }

    if (state === COLUMN_AUDIT_STATES.EMPTY) {
      return {
        key,
        label: f?.label || fallbackLabel,
        dotClass: 'bg-amber-400',
        badgeText: 'Vacía',
        badgeClass: 'text-amber-300 font-semibold',
        subText,
        softPills: capSoftPills(softPills)
      }
    }

    return {
      key,
      label: f?.label || fallbackLabel,
      dotClass: 'bg-rose-500',
      badgeText: 'No incluida',
      badgeClass: 'text-rose-400 font-semibold',
      subText,
      softPills: capSoftPills(softPills)
    }
  }

  // Columna 1: Task Type / Type (línea limpia) & Priority (pastillas suaves máx 3 + +N)
  const explicitCount = Number(audit.breakdown?.explicitTypeCount || 0)
  const heuristicCount = Number(audit.breakdown?.heuristicTypeCount || 0)
  const taskTypeSubText = `${explicitCount} explícitos · ${heuristicCount} heurística`

  const rawPriorities = Array.isArray(audit.prioritySummary)
    ? audit.prioritySummary
    : (fieldMap.get('priority')?.chips || []).map((c) => ({
        code: String(c.label || '')
          .replace(/\s*\(\d+\)\s*$/, '')
          .trim()
          .toUpperCase(),
        count: null
      }))

  const prioritySoftPills = rawPriorities.map((p) => {
    const code = String(p.code || '').toUpperCase()
    return p.count ? `${code} (${p.count})` : code
  })

  // Columna 2: Parent ID (línea limpia + nunca rojo si el árbol se resolvió por estructura) & Tags (pastillas suaves máx 3 + +N)
  const epicsCount = Number(audit.hierarchySummary?.epicsCount || 0)
  const parentsCount = Number(audit.hierarchySummary?.parentTasksCount || 0)
  const subtasksCount = Number(audit.hierarchySummary?.subtasksCount || 0)
  const parentField = fieldMap.get('parentId')
  const hasStructuralTree = epicsCount + parentsCount + subtasksCount > 0

  let parentCustomOverride = null
  if (parentField?.state !== COLUMN_AUDIT_STATES.WITH_DATA && hasStructuralTree) {
    const hasLinks = parentsCount > 0 || subtasksCount > 0
    parentCustomOverride = {
      dotClass: hasLinks ? 'bg-cyan-400' : 'bg-amber-400',
      badgeText: 'Estructura',
      badgeClass: hasLinks ? 'text-cyan-300 font-semibold' : 'text-amber-300 font-semibold'
    }
  }

  const parentSubText = `${epicsCount} Épicas · ${parentsCount} Padres · ${subtasksCount} Subtareas`

  const versionsList = Array.isArray(audit.extractedTagsSummary?.versions)
    ? audit.extractedTagsSummary.versions
    : []
  const platformsList = Array.isArray(audit.extractedTagsSummary?.platforms)
    ? audit.extractedTagsSummary.platforms
    : []
  const tagsSoftPills = [...versionsList, ...platformsList]

  // Columna 3: Status (línea limpia) & Assignee (pastillas suaves máx 3 + +N) & Aprobador MR
  const uniqueStatuses = Number(
    audit.statusSummary?.uniqueCount ||
      (Number(fieldMap.get('status')?.filledCount || 0) > 0 ? 1 : 0)
  )
  const unmappedStatuses = Number(audit.statusSummary?.unmappedCount || 0)
  const statusSubText =
    uniqueStatuses > 0
      ? unmappedStatuses > 0
        ? `${uniqueStatuses} ${uniqueStatuses === 1 ? 'estado' : 'estados'} · ${unmappedStatuses} no estándar`
        : `${uniqueStatuses} ${uniqueStatuses === 1 ? 'estado oficial' : 'estados oficiales'}`
      : ''

  const devNames = Array.isArray(audit.developersSummary?.names)
    ? audit.developersSummary.names
    : []
  const unassignedCount = Number(
    audit.developersSummary?.unassignedDeliverableCount || 0
  )
  const assigneeSoftPills = devNames.map((name) => formatCompactDevChip(name))
  const assigneeSubText =
    devNames.length === 0 && unassignedCount > 0
      ? `${unassignedCount} entregables sin asignar`
      : ''

  const mrChipsRaw = fieldMap.get('mrApprover')?.chips || []
  const mrSubText = mrChipsRaw[0]?.label || ''

  const allWarnings = Array.isArray(audit.preIngestionBullets)
    ? audit.preIngestionBullets
    : []
  const visibleWarnings = allWarnings.slice(0, 4)
  const hiddenWarningsCount = Math.max(0, allWarnings.length - visibleWarnings.length)

  return {
    isAllColumns,
    formatBadgeLabel: isAllColumns ? 'TODAS LAS COLUMNAS' : 'SOLO COLUMNAS VISIBLES',
    rawColumnCount,
    includedOperationalCount,
    totalOperationalCount,
    missingOperationalFields,
    kpis: [
      {
        label: 'Filas Leídas',
        value: `${validRows}/${rawRows}`,
        accentClass: 'text-white'
      },
      {
        label: 'Bugs',
        value: String(audit.breakdown?.bugsCount ?? 0),
        accentClass: 'text-[#FF2E54]'
      },
      {
        label: 'HUs / Tareas',
        value: String(audit.breakdown?.husAndTasksCount ?? 0),
        accentClass: 'text-[#22D3EE]'
      },
      {
        label: 'Épicas',
        value: String(audit.breakdown?.epicsCount ?? 0),
        accentClass: 'text-[#A3E635]'
      }
    ],
    categories: [
      {
        id: 'identity',
        title: 'Identidad y Clasificación',
        rows: [
          buildRow('taskId', 'Task ID'),
          buildRow('taskName', 'Task Name'),
          buildRow('taskType', 'Task Type / Type', { subText: taskTypeSubText }),
          buildRow('priority', 'Priority', { softPills: prioritySoftPills })
        ]
      },
      {
        id: 'agile-structure',
        title: 'Estructura y Contexto Ágil',
        rows: [
          buildRow('sprints', 'Sprints'),
          buildRow('parentId', 'Parent ID', {
            subText: parentSubText,
            customOverride: parentCustomOverride
          }),
          buildRow('tags', 'Tags / Etiquetas', { softPills: tagsSoftPills })
        ]
      },
      {
        id: 'governance',
        title: 'Ejecución y Gobernanza',
        rows: [
          buildRow('status', 'Status', { subText: statusSubText }),
          buildRow('assignee', 'Assignee', {
            softPills: assigneeSoftPills,
            subText: assigneeSubText
          }),
          buildRow('complexity', 'Complejidad'),
          buildRow('mrApprover', 'Aprobador MR', { subText: mrSubText })
        ]
      },
      {
        id: 'timeline',
        title: 'Cronograma y Trazabilidad',
        rows: [
          buildRow('startDate', 'Start Date'),
          buildRow('devEndDate', 'Fecha de Fin (DES)'),
          buildRow('dateCreated', 'Date Created'),
          buildRow('dateClosed', 'Date Closed')
        ]
      }
    ],
    totalWarningsCount: allWarnings.length,
    visibleWarnings,
    hiddenWarningsCount,
    previousComparison: audit.previousComparison || null
  }
})

function resolveExistingSprintRowsForComparison() {
  if (
    hydratedCsvBundle.value &&
    Array.isArray(hydratedCsvBundle.value.prunedRows) &&
    hydratedCsvBundle.value.prunedRows.length > 0
  ) {
    return hydratedCsvBundle.value.prunedRows
  }

  if (!props.isNew && props.modelValue?.id) {
    const existingDataset = schemaStore.getSprintDatasetById(props.modelValue.id)
    if (existingDataset && Array.isArray(existingDataset.prunedRows) && existingDataset.prunedRows.length > 0) {
      return existingDataset.prunedRows
    }

    if (props.modelValue?.compressedDatasetBase64) {
      try {
        const unpacked = decompressFromFirestore(props.modelValue.compressedDatasetBase64)
        if (unpacked && Array.isArray(unpacked.prunedRows) && unpacked.prunedRows.length > 0) {
          return unpacked.prunedRows
        }
      } catch {
        // Ignorar si no es posible descomprimir en memoria previa
      }
    }
  }

  return []
}

/**
 * Al seleccionar o arrastrar un archivo CSV:
 *   1. Ejecuta el análisis pre-ingesta en memoria temporal (`analyzeCsvPreIngestion`).
 *   2. Si el nombre del Sprint estaba vacío en el formulario, lo autodetecta desde
 *      la columna `Sprints` o del nombre del archivo CSV (dejándolo editable en el modal).
 *   3. Abre inmediatamente el Modal superpuesto independiente (`max-w-4xl`).
 *
 * @param {File|null} file
 */
async function stageCsvFileForPreIngestion(file) {
  if (!file) return

  const fileNameLower = String(file.name || '').toLowerCase()
  if (!fileNameLower.endsWith('.csv') && file.type !== 'text/csv') {
    csvUploadError.value = 'Formato no válido. Selecciona o arrastra un archivo .csv exportado desde ClickUp.'
    if (csvDropInputRef.value) csvDropInputRef.value.value = ''
    return
  }

  csvUploadError.value = ''
  nameError.value = ''
  stagedNameError.value = ''
  confirmCrossSquadOverride.value = false
  confirmedCrossSquadMeta.value = null

  try {
    const rawCsvText = await file.text()
    if (!rawCsvText || !rawCsvText.trim()) {
      throw new Error('El archivo CSV seleccionado está vacío.')
    }

    const previousRows = resolveExistingSprintRowsForComparison()
    const knownSquads = [
      ...(Array.isArray(portfolioStore?.projects) ? portfolioStore.projects : []),
      ...(Array.isArray(areasStore?.areas) ? areasStore.areas : [])
    ]
    const audit = analyzeCsvPreIngestion(rawCsvText, {
      fileName: file.name,
      previousRows,
      existingUsers: Array.isArray(usersStore?.users) ? usersStore.users : [],
      knownSquads,
      currentSquadId: props.productId,
      currentSquadName: props.projectName
    })

    // Autodetectar Nombre del Sprint y fechas desde columna 'Sprints' (#26) o archivo CSV
    const exactSprintsColumnString = extractExactSprintsColumnString(
      rawCsvText,
      audit.detectedSprintName
    )
    const parsedMeta = parseClickUpSprintMetadata(exactSprintsColumnString, file.name)
    const exportShortSuffix =
      audit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
        ? 'TODAS LAS COLUMNAS'
        : 'SOLO COLUMNAS VISIBLES'

    // Si el CSV pertenece a otro Squad detectado, usar ese Squad en la nomenclatura sugerida
    const effectiveAreaForNaming =
      audit.squadDetection?.hasMismatch && audit.squadDetection?.detectedSquadName
        ? audit.squadDetection.detectedSquadName
        : props.projectName

    const currentTypedName = formData.value.name.trim()
    const hasManualNewName =
      props.isNew &&
      Boolean(currentTypedName) &&
      (!fallbackCsvSprintName.value || currentTypedName !== fallbackCsvSprintName.value)

    let resolvedModalName = ''
    let originLabel = ''

    if (hasManualNewName && !audit.squadDetection?.hasMismatch) {
      resolvedModalName = stripSprintBrackets(currentTypedName)
      originLabel = 'Definido en el formulario'
    } else if (exactSprintsColumnString || parsedMeta?.formattedName || audit.detectedSprintName) {
      const rawCandidateFromSprintCol = stripSprintBrackets(
        exactSprintsColumnString || parsedMeta?.formattedName || audit.detectedSprintName
      )
      const homologatedCanonicalTitle = buildCanonicalHomologatedSprintName({
        rawSprintText: rawCandidateFromSprintCol,
        fileName: file.name,
        areaName: effectiveAreaForNaming,
        startIso: parsedMeta?.startIso || '',
        endIso: parsedMeta?.endIso || '',
        exportType: audit.exportType
      })
      resolvedModalName = ensureUniqueSprintCandidate(
        homologatedCanonicalTitle,
        props.existingSprints,
        props.modelValue?.id,
        props.isNew,
        exportShortSuffix
      )
      originLabel = "Homologado desde columna 'Sprints'"
    } else {
      resolvedModalName = buildFallbackSprintName(
        file.name,
        effectiveAreaForNaming,
        props.existingSprints,
        props.modelValue?.id,
        props.isNew,
        exportShortSuffix,
        parsedMeta?.startIso || '',
        parsedMeta?.endIso || '',
        audit.exportType
      )
      originLabel = 'Homologado desde el archivo CSV'
    }

    fallbackCsvSprintName.value = resolvedModalName
    stagedSprintName.value = resolvedModalName
    stagedNameOrigin.value = originLabel

    pendingPreIngestionReview.value = {
      fileName: file.name,
      rawCsvText,
      previousRows,
      audit,
      nestedLevelAudit: audit?.nestedLevelAudit || null,
      exactSprintsColumnString,
      parsedMeta,
      stagedStartIso: parsedMeta?.startIso || formData.value.startDate,
      stagedEndIso: parsedMeta?.endIso || formData.value.endDate
    }
  } catch (err) {
    pendingPreIngestionReview.value = null
    csvUploadError.value =
      err?.message || 'Error al analizar la estructura del archivo CSV.'
  } finally {
    if (csvDropInputRef.value) {
      csvDropInputRef.value.value = ''
    }
  }
}

/**
 * Descarta el archivo CSV temporal cerrando el modal de pre-ingesta.
 */
function cancelStagedCsv() {
  if (isProcessingCsv.value) return
  pendingPreIngestionReview.value = null
  confirmCrossSquadOverride.value = false
  confirmedCrossSquadMeta.value = null
  stagedSprintName.value = ''
  stagedNameOrigin.value = ''
  stagedNameError.value = ''
  csvUploadError.value = ''
  if (csvDropInputRef.value) {
    csvDropInputRef.value.value = ''
  }
}

/**
 * Acción `✕ Cancelar / Elegir otro CSV`:
 * Descarta el archivo temporal y abre el selector para elegir otro CSV si el usuario lo desea.
 */
function cancelAndChooseAnotherCsv() {
  if (isProcessingCsv.value) return
  cancelStagedCsv()
  nextTick(() => {
    triggerCsvSelector()
  })
}

/**
 * Acción Directa `✓ Aceptar y Crear Sprint` / `✓ Aceptar y Actualizar Sprint`:
 *   1. Valida el nombre editable y la confirmación si el CSV corresponde a otro Squad.
 *   2. Procesa e hidrata el CSV mediante el Web Worker (`ingestCsvForSprintCreation`).
 *   3. Guarda el Sprint inmediatamente con su `ingestionAudit` completo y cierra ambos modales en 1 paso.
 */
async function acceptPreIngestionAndSaveSprint() {
  const staged = pendingPreIngestionReview.value
  if (
    !staged ||
    !staged.rawCsvText ||
    isProcessingCsv.value ||
    props.isSaving ||
    isCrossSquadBlocked.value
  ) {
    return
  }

  stagedNameError.value = ''
  csvUploadError.value = ''

  const cleanChosenName = stripSprintBrackets(stagedSprintName.value)
  stagedSprintName.value = cleanChosenName
  if (!cleanChosenName) {
    stagedNameError.value = 'Debes indicar un nombre para el Sprint antes de continuar.'
    return
  }

  const isDuplicate = (props.existingSprints || []).some((s) => {
    if (!props.isNew && s.id === props.modelValue?.id) return false
    return s.name && s.name.trim().toLowerCase() === cleanChosenName.toLowerCase()
  })
  if (isDuplicate) {
    stagedNameError.value = `Ya existe un Sprint llamado «${cleanChosenName}» en este portafolio. Edita el título arriba para diferenciarlo.`
    return
  }

  const { rawCsvText, fileName, previousRows, audit: preAudit, parsedMeta } = staged
  if (preAudit?.squadDetection?.hasMismatch && confirmCrossSquadOverride.value) {
    confirmedCrossSquadMeta.value = {
      isCrossSquadOverride: true,
      detectedSquadName: preAudit.squadDetection.detectedSquadName || '',
      detectedSquadId: preAudit.squadDetection.detectedSquadId || ''
    }
  } else {
    confirmedCrossSquadMeta.value = null
  }

  isProcessingCsv.value = true

  resetGlobalIngestionState()

  try {
    const targetId = draftSprintId.value || `sprint-${Date.now().toString(36)}`
    draftSprintId.value = targetId

    const isMidSprintFridayUpdate =
      !props.isNew && Array.isArray(previousRows) && previousRows.length > 0

    const workerResult = isMidSprintFridayUpdate
      ? await schemaStore.updateActiveSprintCsvMidSprint(targetId, rawCsvText, {
          sprintName: cleanChosenName,
          squadId: props.productId || props.projectName,
          squadName: props.projectName,
          productId: props.productId,
          previousRows,
          fileName
        })
      : await schemaStore.ingestCsvForSprintCreation(rawCsvText, {
          sprintId: targetId,
          sprintName: cleanChosenName,
          squadId: props.productId || props.projectName,
          squadName: props.projectName,
          productId: props.productId,
          previousRows,
          fileName
        })

    if (!workerResult || Number(workerResult.rowCount) === 0) {
      schemaStore.clearSchemaContext(targetId)
      throw new Error('No se encontraron filas de tareas válidas en el archivo CSV.')
    }

    const effectiveAudit = workerResult.ingestionAudit || preAudit || null
    hydratedCsvBundle.value = {
      ...workerResult,
      ingestionAudit: effectiveAudit
    }
    uploadedCsvFileName.value = fileName
    parsedSprintHeaderMeta.value = parsedMeta || null

    if (typeof workerResult.hasTagsColumn === 'boolean') {
      csvMissingTagsColumn.value = !workerResult.hasTagsColumn
    } else if (effectiveAudit?.headerMeta?.presentKeys) {
      csvMissingTagsColumn.value = !effectiveAudit.headerMeta.presentKeys.tags
    } else {
      csvMissingTagsColumn.value = false
    }

    // Aplicar nombre validado y fechas extraídas al formulario
    formData.value.name = cleanChosenName
    if (parsedMeta?.startIso) {
      formData.value.startDate = parsedMeta.startIso
    }
    if (parsedMeta?.endIso) {
      formData.value.endDate = parsedMeta.endIso
    }
    if (props.isNew && formData.value.status === 'planned') {
      formData.value.status = 'active'
    }

    pendingPreIngestionReview.value = null
    isProcessingCsv.value = false

    // Guardar permaneciendo siempre en la lista de Sprints del Portafolio actual
    submitSprintForm(false)
  } catch (err) {
    isProcessingCsv.value = false
    stagedNameError.value =
      err?.message || 'Error al procesar el archivo CSV de ClickUp en el Worker.'
  }
}

/**
 * Prepara y valida en lote 2 o más archivos CSV simultáneos asignando nombres homologados únicos.
 *
 * @param {Array<File>} rawFiles
 */
async function stageMultipleCsvFilesForBatch(rawFiles = []) {
  const validCsvFiles = Array.from(rawFiles || []).filter((f) => {
    const low = String(f?.name || '').toLowerCase()
    return low.endsWith('.csv') || f?.type === 'text/csv'
  })

  if (validCsvFiles.length === 0) {
    csvUploadError.value =
      'Formato no válido. Selecciona o arrastra archivos .csv exportados desde ClickUp.'
    if (csvDropInputRef.value) csvDropInputRef.value.value = ''
    return
  }

  if (validCsvFiles.length === 1) {
    await stageCsvFileForPreIngestion(validCsvFiles[0])
    return
  }

  csvUploadError.value = ''
  nameError.value = ''
  batchGlobalError.value = ''
  confirmBatchCrossSquadOverride.value = false
  pendingPreIngestionReview.value = null

  const knownSquads = [
    ...(Array.isArray(portfolioStore?.projects) ? portfolioStore.projects : []),
    ...(Array.isArray(areasStore?.areas) ? areasStore.areas : [])
  ]
  const existingUsersList = Array.isArray(usersStore?.users) ? usersStore.users : []

  // Acumulador de sprints virtuales para garantizar nombres únicos entre archivos del mismo lote
  const virtualExistingSprints = [...(Array.isArray(props.existingSprints) ? props.existingSprints : [])]

  let defaultEndIso = ''
  if (todayIso.value) {
    const d = new Date()
    d.setDate(d.getDate() + 13)
    defaultEndIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  const batchItems = []
  try {
    for (let idx = 0; idx < validCsvFiles.length; idx += 1) {
      const file = validCsvFiles[idx]
      const rawCsvText = await file.text()
      if (!rawCsvText || !rawCsvText.trim()) {
        throw new Error(`El archivo «${file.name}» está vacío.`)
      }

      const audit = analyzeCsvPreIngestion(rawCsvText, {
        fileName: file.name,
        previousRows: [],
        existingUsers: existingUsersList,
        knownSquads,
        currentSquadId: props.productId,
        currentSquadName: props.projectName
      })

      const exactSprintsColumnString = extractExactSprintsColumnString(
        rawCsvText,
        audit.detectedSprintName
      )
      const parsedMeta = parseClickUpSprintMetadata(exactSprintsColumnString, file.name)
      const isAllColumns = audit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
      const exportShortSuffix = isAllColumns
        ? 'TODAS LAS COLUMNAS'
        : 'SOLO COLUMNAS VISIBLES'

      const hasSquadMismatch = Boolean(audit.squadDetection?.hasMismatch)
      const effectiveAreaForNaming =
        hasSquadMismatch && audit.squadDetection?.detectedSquadName
          ? audit.squadDetection.detectedSquadName
          : props.projectName

      const rawSprintCandidate = stripSprintBrackets(
        exactSprintsColumnString || parsedMeta?.formattedName || audit.detectedSprintName || ''
      )
      const canonicalTitle = buildCanonicalHomologatedSprintName({
        rawSprintText: rawSprintCandidate,
        fileName: file.name,
        areaName: effectiveAreaForNaming,
        startIso: parsedMeta?.startIso || '',
        endIso: parsedMeta?.endIso || '',
        exportType: audit.exportType
      })
      const uniqueBatchName = ensureUniqueSprintCandidate(
        canonicalTitle,
        virtualExistingSprints,
        '',
        true,
        exportShortSuffix
      )
      virtualExistingSprints.push({ id: `temp-${idx}`, name: uniqueBatchName })

      batchItems.push({
        uid: `batch-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        draftSprintId: `sprint-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        fileName: file.name,
        rawCsvText,
        audit,
        parsedMeta,
        nestedLevelAudit: audit?.nestedLevelAudit || null,
        sprintName: uniqueBatchName,
        detectedRawSprintName: canonicalTitle,
        nameError: '',
        isAllColumns,
        formatBadgeLabel: exportShortSuffix,
        rawColumnCount: Number(audit.rawColumnCount || audit.detectedHeaders?.length || 0),
        validRows: Number(audit.validRowCount || 0),
        rawRows: Number(audit.rawRowCount || 0),
        husAndTasksCount: Number(audit.breakdown?.husAndTasksCount ?? 0),
        bugsCount: Number(audit.breakdown?.bugsCount ?? 0),
        epicsCount: Number(audit.breakdown?.epicsCount ?? 0),
        startIso: parsedMeta?.startIso || formData.value.startDate || todayIso.value,
        endIso: parsedMeta?.endIso || formData.value.endDate || defaultEndIso,
        hasSquadMismatch,
        detectedSquadName: audit.squadDetection?.detectedSquadName || '',
        detectedSquadId: audit.squadDetection?.detectedSquadId || ''
      })
    }

    pendingBatchPreIngestion.value = batchItems
  } catch (err) {
    pendingBatchPreIngestion.value = []
    csvUploadError.value =
      err?.message || 'Error al validar uno de los archivos CSV del lote.'
  } finally {
    if (csvDropInputRef.value) {
      csvDropInputRef.value.value = ''
    }
  }
}

function removeBatchCsvItem(uid) {
  if (isProcessingBatchCsv.value) return
  if (nestedTooltipState.value.key === uid) {
    closeNestedTooltip()
  }
  if (nestedRoutesPopoverState.value.key === uid) {
    closeNestedRoutesPopover()
  }
  pendingBatchPreIngestion.value = pendingBatchPreIngestion.value.filter(
    (item) => item.uid !== uid
  )
  batchGlobalError.value = ''
  if (pendingBatchPreIngestion.value.length === 0) {
    cancelBatchCsv()
  }
}

function cancelBatchCsv() {
  if (isProcessingBatchCsv.value) return
  closeAllNestedOverlays()
  pendingBatchPreIngestion.value = []
  confirmBatchCrossSquadOverride.value = false
  batchProgressIndex.value = 0
  batchGlobalError.value = ''
  if (csvDropInputRef.value) {
    csvDropInputRef.value.value = ''
  }
}

function cancelBatchAndChooseAgain() {
  if (isProcessingBatchCsv.value) return
  cancelBatchCsv()
  nextTick(() => {
    triggerCsvSelector()
  })
}

async function acceptBatchPreIngestionAndSaveAll() {
  const items = pendingBatchPreIngestion.value
  if (
    !Array.isArray(items) ||
    items.length === 0 ||
    isProcessingBatchCsv.value ||
    props.isSaving ||
    isBatchCrossSquadBlocked.value
  ) {
    return
  }

  batchGlobalError.value = ''
  let hasValidationErr = false
  const existingNamesSet = new Set(
    (props.existingSprints || [])
      .map((s) => String(s?.name || '').trim().toLowerCase())
      .filter(Boolean)
  )
  const seenInBatch = new Set()

  for (const item of items) {
    item.nameError = ''
    const clean = stripSprintBrackets(item.sprintName)
    item.sprintName = clean
    if (!clean) {
      item.nameError = 'El nombre del Sprint es obligatorio.'
      hasValidationErr = true
      continue
    }
    const low = clean.toLowerCase()
    if (existingNamesSet.has(low)) {
      item.nameError = `Ya existe un Sprint llamado «${clean}» en este portafolio.`
      hasValidationErr = true
      continue
    }
    if (seenInBatch.has(low)) {
      item.nameError = 'Nombre repetido dentro del mismo lote. Diferéncialo.'
      hasValidationErr = true
      continue
    }
    seenInBatch.add(low)
  }

  if (hasValidationErr) return

  isProcessingBatchCsv.value = true
  batchProgressIndex.value = 0
  const createdIdsInRun = []

  try {
    const batchPayloads = []

    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx]
      batchProgressIndex.value = idx + 1
      resetGlobalIngestionState()

      const workerResult = await schemaStore.ingestCsvForSprintCreation(
        item.rawCsvText,
        {
          sprintId: item.draftSprintId,
          sprintName: item.sprintName,
          squadId: props.productId || props.projectName,
          squadName: props.projectName,
          productId: props.productId,
          previousRows: [],
          fileName: item.fileName
        }
      )

      if (!workerResult || Number(workerResult.rowCount) === 0) {
        schemaStore.clearSchemaContext(item.draftSprintId)
        throw new Error(`No se encontraron tareas válidas en «${item.fileName}».`)
      }

      createdIdsInRun.push(item.draftSprintId)
      const effectiveAudit = workerResult.ingestionAudit || item.audit || null

      const existingRecord = schemaStore.sprintsDatasetMap?.[item.draftSprintId]
      if (existingRecord) {
        schemaStore.sprintsDatasetMap = {
          ...schemaStore.sprintsDatasetMap,
          [item.draftSprintId]: Object.freeze({
            ...existingRecord,
            sprintName: item.sprintName,
            ingestionAudit: effectiveAudit || existingRecord.ingestionAudit || null
          })
        }
      }

      try {
        if (typeof localStorage !== 'undefined' && Array.isArray(workerResult.prunedRows)) {
          const utf16 = compressForLocalCache({
            sprintId: item.draftSprintId,
            sprintName: item.sprintName,
            prunedRows: workerResult.prunedRows,
            newlyDetectedColumns: workerResult.newlyDetectedColumns || [],
            ingestionAudit: effectiveAudit
          })
          if (utf16) {
            localStorage.setItem(`epic_v1_sprint_utf16:${item.draftSprintId}`, utf16)
          }
        }
      } catch {}

      const startDt = item.startIso ? new Date(item.startIso) : null
      const endDt = item.endIso ? new Date(item.endIso) : null
      const rawDiffDays =
        startDt && endDt && !Number.isNaN(startDt.getTime()) && !Number.isNaN(endDt.getTime())
          ? Math.ceil((endDt.getTime() - startDt.getTime()) / 86400000) + 1
          : 14
      const durationDays = rawDiffDays > 0 ? rawDiffDays : 14
      const durationText =
        durationDays === 14
          ? '2 semanas'
          : durationDays % 7 === 0
            ? `${durationDays / 7} semanas`
            : `${durationDays} días`

      const execSummary = workerResult.executiveSummary || null
      const computedProgress = Math.min(
        100,
        Math.max(0, Math.round(Number(execSummary?.completionRatePercent || 0)))
      )

      const auditSummaryPayload = effectiveAudit
        ? {
            exportType: effectiveAudit.exportType,
            rawColumnCount: Number(effectiveAudit.rawColumnCount || 0),
            canonicalTotalCount: Number(effectiveAudit.canonicalTotalCount || 42),
            canonicalMatchedCount: Number(effectiveAudit.canonicalMatchedCount || 0),
            detectedHeaders: Array.isArray(effectiveAudit.detectedHeaders)
              ? effectiveAudit.detectedHeaders
              : [],
            missingCanonicalHeaders: Array.isArray(effectiveAudit.missingCanonicalHeaders)
              ? effectiveAudit.missingCanonicalHeaders
              : [],
            validRowCount: Number(effectiveAudit.validRowCount || 0),
            rawRowCount: Number(effectiveAudit.rawRowCount || 0)
          }
        : null

      batchPayloads.push({
        id: item.draftSprintId,
        name: item.sprintName,
        status: 'active',
        startDate: formatToDisplay(item.startIso),
        endDate: formatToDisplay(item.endIso),
        durationDays,
        durationText,
        dayText: `Día 1 de ${durationDays}`,
        goal: formData.value.goal.trim(),
        description: formData.value.goal.trim(),
        progress: computedProgress,
        hasCsvDataset: true,
        detectedSprintName: item.detectedRawSprintName || item.sprintName,
        csvExportType: effectiveAudit?.exportType || '',
        csvColumnCount: Number(effectiveAudit?.rawColumnCount || 0),
        ingestionAuditSummary: auditSummaryPayload,
        rowCount: Number(workerResult.rowCount) || 0,
        compressedDatasetBase64: workerResult.compression?.firestorePayloadBase64 || null,
        csvTelemetry: workerResult.compression?.firestoreTelemetry || null,
        lastCsvUpdatedAt: workerResult.processedAt || new Date().toISOString(),
        lastReconciliationSummary: null,
        prunedRows: Array.isArray(workerResult.prunedRows) ? workerResult.prunedRows : null,
        isCrossSquadOverride: Boolean(item.hasSquadMismatch),
        detectedOriginSquadName: item.detectedSquadName || '',
        detectedOriginSquadId: item.detectedSquadId || '',
        metrics: {
          total: Number(workerResult.rowCount) || 0,
          totalSubtitle: `${Number(execSummary?.completedTasksCount || 0)} completadas`,
          qa: Number(execSummary?.totalBugsCount || 0),
          qaSubtitle: 'Bugs detectados',
          gitFlow: `${Number(execSummary?.netCleanWeightedPoints || 0)} pts`,
          gitFlowSubtitle: `${Number(execSummary?.weightedEffectivenessPercent || 0)}% efectividad`,
          velocity: Number(execSummary?.approvedWeightedPoints || 0)
        },
        openAfterSave: false
      })
    }

    wasSavedSuccessfully.value = true
    pendingBatchPreIngestion.value = []
    confirmBatchCrossSquadOverride.value = false
    isProcessingBatchCsv.value = false
    batchProgressIndex.value = 0

    emit('save-batch', batchPayloads)
  } catch (err) {
    for (const cid of createdIdsInRun) {
      schemaStore.clearSchemaContext(cid)
    }
    isProcessingBatchCsv.value = false
    batchProgressIndex.value = 0
    batchGlobalError.value =
      err?.message || 'Error procesando el lote de archivos CSV.'
  }
}

function onCsvInputChange(event) {
  const files = Array.from(event.target?.files || [])
  if (files.length === 1) {
    stageCsvFileForPreIngestion(files[0])
  } else if (files.length >= 2) {
    stageMultipleCsvFilesForBatch(files)
  }
}

function onCsvDragOver(event) {
  event.preventDefault()
  if (!isProcessingCsv.value && !isProcessingBatchCsv.value) {
    isDraggingCsv.value = true
  }
}

function onCsvDragLeave(event) {
  event.preventDefault()
  isDraggingCsv.value = false
}

function onCsvDrop(event) {
  event.preventDefault()
  isDraggingCsv.value = false
  if (isProcessingCsv.value || isProcessingBatchCsv.value) return
  const files = Array.from(event.dataTransfer?.files || [])
  if (files.length === 1) {
    stageCsvFileForPreIngestion(files[0])
  } else if (files.length >= 2) {
    stageMultipleCsvFilesForBatch(files)
  }
}

function applyDetectedSprintName() {
  if (!detectedClickUpSprintName.value) return
  formData.value.name = detectedClickUpSprintName.value
  if (parsedSprintHeaderMeta.value?.endIso) {
    formData.value.endDate = parsedSprintHeaderMeta.value.endIso
  }
  if (parsedSprintHeaderMeta.value?.startIso) {
    formData.value.startDate = parsedSprintHeaderMeta.value.startIso
  }
  nameError.value = ''
  dateError.value = ''
}

function applyFallbackSprintName() {
  if (!fallbackCsvSprintName.value) return
  formData.value.name = fallbackCsvSprintName.value
  nameError.value = ''
}

function removeUploadedCsv() {
  closeAllNestedOverlays()
  const prevAutoFallback = fallbackCsvSprintName.value
  if (props.isNew && draftSprintId.value) {
    schemaStore.clearSchemaContext(draftSprintId.value)
  }
  if (prevAutoFallback && formData.value.name.trim() === prevAutoFallback) {
    formData.value.name = ''
  }
  pendingPreIngestionReview.value = null
  confirmCrossSquadOverride.value = false
  confirmedCrossSquadMeta.value = null
  hydratedCsvBundle.value = null
  parsedSprintHeaderMeta.value = null
  fallbackCsvSprintName.value = ''
  csvMissingTagsColumn.value = false
  uploadedCsvFileName.value = ''
  csvUploadError.value = ''
}

// ============================================================================
// TOOLTIP ⓘ Y POPOVER DE RUTAS PARA ANIDADO MULTI-LISTA (EXCLUSIÓN MUTUA)
// ============================================================================
const nestedTooltipRef = ref(null)
const nestedTooltipState = ref({
  open: false,
  key: '',
  pinned: false,
  levelsCount: 1,
  top: 0,
  left: 0,
  arrowLeft: 24,
  placement: 'bottom'
})
let nestedTooltipCloseTimer = null

const nestedRoutesPopoverRef = ref(null)
const nestedRoutesPopoverState = ref({
  open: false,
  key: '',
  nestedCount: 0,
  routes: [],
  top: 0,
  left: 0,
  arrowLeft: 24,
  placement: 'bottom'
})

function clearNestedTooltipCloseTimer() {
  if (nestedTooltipCloseTimer) {
    clearTimeout(nestedTooltipCloseTimer)
    nestedTooltipCloseTimer = null
  }
}

function closeNestedTooltip() {
  clearNestedTooltipCloseTimer()
  if (!nestedTooltipState.value.open) return
  nestedTooltipState.value = {
    ...nestedTooltipState.value,
    open: false,
    key: '',
    pinned: false
  }
}

function closeNestedRoutesPopover() {
  if (!nestedRoutesPopoverState.value.open) return
  nestedRoutesPopoverState.value = {
    ...nestedRoutesPopoverState.value,
    open: false,
    key: '',
    nestedCount: 0,
    routes: []
  }
}

function closeAllNestedOverlays() {
  closeNestedTooltip()
  closeNestedRoutesPopover()
}

function scheduleCloseNestedTooltip(targetKey = '') {
  clearNestedTooltipCloseTimer()
  nestedTooltipCloseTimer = setTimeout(() => {
    if (
      nestedTooltipState.value.open &&
      !nestedTooltipState.value.pinned &&
      (!targetKey || nestedTooltipState.value.key === targetKey)
    ) {
      closeNestedTooltip()
    }
  }, 120)
}

function resolveNestedLevelsCount(nestedAudit) {
  const breakdown = Array.isArray(nestedAudit?.sourceBreakdown)
    ? nestedAudit.sourceBreakdown
    : []
  return Math.max(1, breakdown.length)
}

function computeFloatingOverlayCoords(triggerEl, desktopWidth, mobileWidth, minSpaceBelow = 185) {
  if (!triggerEl || typeof window === 'undefined') {
    return { top: 0, left: 0, arrowLeft: 24, placement: 'bottom' }
  }
  const rect = triggerEl.getBoundingClientRect()
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const popoverWidth = Math.min(viewportWidth >= 640 ? desktopWidth : mobileWidth, viewportWidth - 24)
  const triggerCenterX = rect.left + rect.width / 2
  const left = Math.max(
    12,
    Math.min(triggerCenterX - popoverWidth / 2, viewportWidth - popoverWidth - 12)
  )
  const arrowLeft = Math.max(14, Math.min(triggerCenterX - left, popoverWidth - 14))

  const spaceBelow = viewportHeight - rect.bottom
  const shouldPlaceBottom = spaceBelow >= minSpaceBelow || spaceBelow >= rect.top

  return {
    top: shouldPlaceBottom ? rect.bottom + 10 : rect.top - 10,
    left,
    arrowLeft,
    placement: shouldPlaceBottom ? 'bottom' : 'top'
  }
}

function openNestedTooltip(key, nestedAudit, event, pin = false) {
  clearNestedTooltipCloseTimer()
  closeNestedRoutesPopover()
  const triggerEl = event?.currentTarget
  if (!triggerEl) return
  const coords = computeFloatingOverlayCoords(triggerEl, 320, 288, 175)
  const alreadyPinned =
    nestedTooltipState.value.open &&
    nestedTooltipState.value.key === key &&
    nestedTooltipState.value.pinned

  nestedTooltipState.value = {
    open: true,
    key,
    pinned: pin || alreadyPinned,
    levelsCount: resolveNestedLevelsCount(nestedAudit),
    ...coords
  }
}

function toggleNestedTooltip(key, nestedAudit, event) {
  clearNestedTooltipCloseTimer()
  if (
    nestedTooltipState.value.open &&
    nestedTooltipState.value.key === key &&
    nestedTooltipState.value.pinned
  ) {
    closeNestedTooltip()
    return
  }
  openNestedTooltip(key, nestedAudit, event, true)
}

function toggleNestedRoutesPopover(key, nestedAudit, event) {
  if (nestedRoutesPopoverState.value.open && nestedRoutesPopoverState.value.key === key) {
    closeNestedRoutesPopover()
    return
  }
  closeNestedTooltip()
  const triggerEl = event?.currentTarget
  if (!triggerEl) return
  const coords = computeFloatingOverlayCoords(triggerEl, 384, 320, 220)
  const routes = Array.isArray(nestedAudit?.sourceBreakdown) ? nestedAudit.sourceBreakdown : []
  nestedRoutesPopoverState.value = {
    open: true,
    key,
    nestedCount: Number(nestedAudit?.nestedRowsCount || 0),
    routes,
    ...coords
  }
}

function handleNestedTooltipBlur(key) {
  setTimeout(() => {
    const active = typeof document !== 'undefined' ? document.activeElement : null
    if (nestedTooltipRef.value && active && nestedTooltipRef.value.contains(active)) {
      return
    }
    if (nestedTooltipState.value.open && nestedTooltipState.value.key === key) {
      closeNestedTooltip()
    }
  }, 60)
}

function handleDocumentPointerDown(event) {
  const target = event?.target
  if (!target) return

  if (nestedTooltipState.value.open) {
    const insideTooltip = nestedTooltipRef.value && nestedTooltipRef.value.contains(target)
    const onInfoTrigger =
      typeof target.closest === 'function' && target.closest('[data-nested-info-trigger="true"]')
    if (!insideTooltip && !onInfoTrigger) {
      closeNestedTooltip()
    }
  }

  if (nestedRoutesPopoverState.value.open) {
    const insidePopover = nestedRoutesPopoverRef.value && nestedRoutesPopoverRef.value.contains(target)
    const onRoutesTrigger =
      typeof target.closest === 'function' && target.closest('[data-nested-routes-trigger="true"]')
    if (!insidePopover && !onRoutesTrigger) {
      closeNestedRoutesPopover()
    }
  }
}

function handleKeyDown(e) {
  if (e.key === 'Escape' && (nestedTooltipState.value.open || nestedRoutesPopoverState.value.open)) {
    closeAllNestedOverlays()
    return
  }
  if (e.key === 'Escape' && props.open && !isProcessingCsv.value && !isProcessingBatchCsv.value) {
    if (pendingBatchPreIngestion.value.length > 0) {
      cancelBatchCsv()
      return
    }
    if (pendingPreIngestionReview.value) {
      cancelStagedCsv()
      return
    }
    closeModal()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown)
  document.addEventListener('pointerdown', handleDocumentPointerDown)
  window.addEventListener('resize', closeAllNestedOverlays)
})

onUnmounted(() => {
  clearNestedTooltipCloseTimer()
  window.removeEventListener('keydown', handleKeyDown)
  document.removeEventListener('pointerdown', handleDocumentPointerDown)
  window.removeEventListener('resize', closeAllNestedOverlays)
})

function closeModal() {
  if (isProcessingCsv.value || isProcessingBatchCsv.value) return
  closeAllNestedOverlays()
  discardUnsavedDraftDataset()
  emit('update:open', false)
}

/**
 * Valida y emite el guardado del Sprint incluyendo su `ingestionAudit` y resumen de columnas
 * para persistencia local y comparación A/B entre Sprints.
 */
function submitSprintForm(openSprintImmediately = false) {
  dateError.value = ''
  nameError.value = ''
  const cleanName = formData.value.name.trim()
  if (!cleanName) {
    nameError.value = 'Debes indicar un nombre para el Sprint o subir el CSV de ClickUp.'
    return
  }

  const isDuplicate = (props.existingSprints || []).some((s) => {
    if (!props.isNew && s.id === props.modelValue?.id) return false
    return s.name && s.name.trim().toLowerCase() === cleanName.toLowerCase()
  })

  if (isDuplicate) {
    nameError.value = `Ya existe un sprint con el nombre «${cleanName}» en este proyecto. No se permiten nombres duplicados.`
    return
  }

  if (!formData.value.startDate) {
    dateError.value = 'Debes seleccionar una fecha de inicio para el sprint.'
    return
  }

  if (props.isNew && !hasHydratedCsvReady.value && formData.value.startDate < todayIso.value) {
    dateError.value = 'No se pueden crear sprints con fechas pasadas. La fecha de inicio debe ser hoy o posterior.'
    return
  }

  if (formData.value.endDate && formData.value.endDate < formData.value.startDate) {
    dateError.value = 'La fecha de cierre debe ser igual o posterior a la fecha de inicio.'
    return
  }

  const durationDays = calculatedDurationDays.value
  const durationText = calculatedDurationText.value
  const displayStart = formatToDisplay(formData.value.startDate)
  const displayEnd = formatToDisplay(formData.value.endDate)

  const csvBundle = hydratedCsvBundle.value
  const execSummary = csvBundle?.executiveSummary || null
  const hasCsv = Boolean(csvBundle && Number(csvBundle.rowCount) > 0)
  const effectiveAudit = hasCsv
    ? csvBundle.ingestionAudit || schemaStore.ingestionAudit || null
    : null

  const computedProgress = hasCsv
    ? Math.min(100, Math.max(0, Math.round(Number(execSummary?.completionRatePercent || 0))))
    : formData.value.status === 'closed'
      ? 100
      : Number(props.modelValue?.progress || 0)

  const sprintMetricsSummary = hasCsv
    ? {
        total: Number(csvBundle.rowCount) || 0,
        totalSubtitle: `${Number(execSummary?.completedTasksCount || 0)} completadas`,
        qa: Number(execSummary?.totalBugsCount || 0),
        qaSubtitle: 'Bugs detectados',
        gitFlow: `${Number(execSummary?.netCleanWeightedPoints || 0)} pts`,
        gitFlowSubtitle: `${Number(execSummary?.weightedEffectivenessPercent || 0)}% efectividad`,
        velocity: Number(execSummary?.approvedWeightedPoints || 0)
      }
    : props.modelValue?.hasCsvDataset && props.modelValue?.metrics
      ? { ...props.modelValue.metrics }
      : {
          total: 0,
          totalSubtitle: 'Por definir',
          qa: 0,
          qaSubtitle: 'Por definir',
          gitFlow: '0 pts',
          gitFlowSubtitle: 'Por definir',
          velocity: 0
        }

  wasSavedSuccessfully.value = true

  const targetSprintId = props.isNew ? draftSprintId.value : props.modelValue?.id
  if (hasCsv && targetSprintId) {
    schemaStore.detectedSprintName = cleanName
    const existingRecord = schemaStore.sprintsDatasetMap?.[targetSprintId]
    if (existingRecord) {
      schemaStore.sprintsDatasetMap = {
        ...schemaStore.sprintsDatasetMap,
        [targetSprintId]: Object.freeze({
          ...existingRecord,
          sprintName: cleanName,
          ingestionAudit: effectiveAudit || existingRecord.ingestionAudit || null
        })
      }
    }
    try {
      if (typeof localStorage !== 'undefined' && Array.isArray(csvBundle.prunedRows)) {
        const utf16 = compressForLocalCache({
          sprintId: targetSprintId,
          sprintName: cleanName,
          prunedRows: csvBundle.prunedRows,
          newlyDetectedColumns: csvBundle.newlyDetectedColumns || [],
          ingestionAudit: effectiveAudit
        })
        if (utf16) {
          localStorage.setItem(`epic_v1_sprint_utf16:${targetSprintId}`, utf16)
        }
      }
    } catch {}
  }

  const auditSummaryPayload = effectiveAudit
    ? {
        exportType: effectiveAudit.exportType,
        rawColumnCount: Number(effectiveAudit.rawColumnCount || 0),
        canonicalTotalCount: Number(effectiveAudit.canonicalTotalCount || 42),
        canonicalMatchedCount: Number(effectiveAudit.canonicalMatchedCount || 0),
        detectedHeaders: Array.isArray(effectiveAudit.detectedHeaders)
          ? effectiveAudit.detectedHeaders
          : [],
        missingCanonicalHeaders: Array.isArray(effectiveAudit.missingCanonicalHeaders)
          ? effectiveAudit.missingCanonicalHeaders
          : [],
        validRowCount: Number(effectiveAudit.validRowCount || 0),
        rawRowCount: Number(effectiveAudit.rawRowCount || 0)
      }
    : props.modelValue?.ingestionAuditSummary || null

  emit('save', {
    ...props.modelValue,
    id: targetSprintId,
    name: cleanName,
    status: formData.value.status,
    startDate: displayStart,
    endDate: displayEnd,
    durationDays,
    durationText,
    dayText: formData.value.status === 'active' ? `Día 1 de ${durationDays}` : '',
    goal: formData.value.goal.trim(),
    description: formData.value.goal.trim(),
    progress: computedProgress,
    hasCsvDataset: hasCsv || Boolean(props.modelValue?.hasCsvDataset),
    detectedSprintName: hasCsv
      ? detectedClickUpSprintName.value
      : props.modelValue?.detectedSprintName || '',
    csvExportType: effectiveAudit
      ? effectiveAudit.exportType
      : props.modelValue?.csvExportType || '',
    csvColumnCount: effectiveAudit
      ? Number(effectiveAudit.rawColumnCount || 0)
      : Number(props.modelValue?.csvColumnCount || 0),
    ingestionAuditSummary: auditSummaryPayload,
    rowCount: hasCsv
      ? Number(csvBundle.rowCount)
      : Number(props.modelValue?.rowCount || 0),
    compressedDatasetBase64: hasCsv
      ? csvBundle.compression?.firestorePayloadBase64 || null
      : props.modelValue?.compressedDatasetBase64 || null,
    csvTelemetry: hasCsv
      ? csvBundle.compression?.firestoreTelemetry || null
      : props.modelValue?.csvTelemetry || null,
    lastCsvUpdatedAt: hasCsv
      ? csvBundle.processedAt || new Date().toISOString()
      : props.modelValue?.lastCsvUpdatedAt || null,
    lastReconciliationSummary: csvBundle?.reconciliationAudit
      ? `Corte actualizado: ${Number(csvBundle.reconciliationAudit.statusChangedCount || 0)} tareas cambiaron de estado, ${Number(csvBundle.reconciliationAudit.newTasksAddedCount || 0)} tareas nuevas agregadas (metadatos previos preservados)`
      : props.modelValue?.lastReconciliationSummary || null,
    prunedRows: hasCsv && Array.isArray(csvBundle.prunedRows) ? csvBundle.prunedRows : null,
    isCrossSquadOverride: Boolean(confirmedCrossSquadMeta.value?.isCrossSquadOverride),
    detectedOriginSquadName: confirmedCrossSquadMeta.value?.detectedSquadName || '',
    detectedOriginSquadId: confirmedCrossSquadMeta.value?.detectedSquadId || '',
    metrics: sprintMetricsSummary,
    openAfterSave: Boolean(openSprintImmediately)
  })
}

function handleSave() {
  submitSprintForm(false)
}

function handleSaveAndGoToSprint() {
  submitSprintForm(true)
}

function handleDelete() {
  if (props.modelValue?.id) {
    emit('delete', { ...props.modelValue, name: formData.value.name || props.modelValue.name })
  }
}
</script>

<template>
  <!-- ====================================================================== -->
  <!-- MODAL BASE DE CREACIÓN / CONFIGURACIÓN DE SPRINT                        -->
  <!-- ====================================================================== -->
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto bg-black/80 backdrop-blur-md animate-fade-in"
      @mousedown.self="closeModal"
    >
      <div
        class="relative w-full max-w-xl rounded-2xl border border-white/15 bg-[#12151c]/95 p-6 sm:p-7 shadow-[0_0_50px_rgba(0,0,0,0.85)] backdrop-blur-2xl text-white transition-all my-8"
        role="dialog"
        aria-modal="true"
      >
        <!-- Botón Cerrar Superior -->
        <button
          type="button"
          class="absolute top-5 right-5 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/15 bg-white/[0.06] text-slate-200 transition hover:bg-white/15 hover:text-white"
          @click="closeModal"
        >
          <X class="h-4 w-4" />
        </button>

        <!-- Cabecera del Modal -->
        <div class="flex items-center gap-3 border-b border-white/15 pb-4">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#A3E635]/50 bg-[#A3E635]/15 text-[#A3E635] shadow-[0_0_15px_rgba(163,230,53,0.25)]">
            <Layers class="h-5 w-5 stroke-[2.2]" />
          </div>
          <div>
            <h3 class="text-lg font-bold text-white tracking-tight">
              {{ isNew ? '+ Crear Nuevo Sprint' : 'Configurar Sprint' }}
            </h3>
            <p class="text-xs text-slate-200">
              Asociado a <span class="font-bold text-[#A3E635]">{{ projectName }}</span>
            </p>
          </div>
        </div>

        <!-- Formulario de Creación / Configuración con Dropzone CSV -->
        <form class="mt-5 space-y-4" @submit.prevent="handleSave">
          <!-- Alerta de Validación de Nombre Duplicado -->
          <div
            v-if="nameError"
            class="rounded-xl border border-[#FF2E54]/55 bg-[#FF2E54]/15 p-3 text-xs text-white flex items-center gap-2.5 shadow-[0_0_15px_rgba(255,46,84,0.18)] animate-shake"
          >
            <AlertCircle class="h-4 w-4 shrink-0 text-[#FF2E54]" />
            <span class="leading-relaxed">{{ nameError }}</span>
          </div>

          <!-- Alerta de Validación de Fecha -->
          <div
            v-if="dateError"
            class="rounded-xl border border-[#FF2E54]/55 bg-[#FF2E54]/15 p-3 text-xs text-white flex items-center gap-2.5 shadow-[0_0_15px_rgba(255,46,84,0.18)] animate-shake"
          >
            <AlertCircle class="h-4 w-4 shrink-0 text-[#FF2E54]" />
            <span class="leading-relaxed">{{ dateError }}</span>
          </div>

          <!-- Alerta de Error en Procesamiento de CSV -->
          <div
            v-if="csvUploadError"
            class="rounded-xl border border-[#FF2E54]/55 bg-[#FF2E54]/15 p-3 text-xs text-white flex items-center gap-2.5 shadow-[0_0_15px_rgba(255,46,84,0.18)]"
          >
            <AlertCircle class="h-4 w-4 shrink-0 text-[#FF2E54]" />
            <span class="leading-relaxed">{{ csvUploadError }}</span>
          </div>

          <!-- ================================================================
               DROPZONE CSV DE CLICKUP (ABRE EL MODAL INDEPENDIENTE PRE-INGESTA)
               ================================================================ -->
          <div>
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                <FileSpreadsheet class="h-3.5 w-3.5 text-[#22D3EE]" />
                <span>Carga Inicial CSV de ClickUp</span>
              </label>
            </div>

            <!-- Input nativo oculto para archivos .csv (individual o en lote múltiple) -->
            <input
              ref="csvDropInputRef"
              type="file"
              accept=".csv,text/csv"
              multiple
              class="hidden"
              @change="onCsvInputChange"
            />

            <!-- Estado 1: Procesando en Web Worker -->
            <div
              v-if="isProcessingCsv && !pendingPreIngestionReview"
              class="rounded-2xl border border-[#22D3EE]/55 bg-[#090c12] p-5 text-center space-y-2 shadow-[0_0_25px_rgba(34,211,238,0.15)]"
            >
              <Loader2 class="h-6 w-6 mx-auto text-[#A3E635] animate-spin" />
              <p class="text-xs font-bold text-white">
                Procesando CSV con Web Worker en segundo plano...
              </p>
              <p class="text-[11px] font-mono text-slate-200">
                Hidratando tareas, inventario de campos y métricas del Sprint
              </p>
            </div>

            <!-- Estado 2: CSV Hidratado -->
            <div
              v-else-if="hasHydratedCsvReady"
              class="rounded-2xl border border-[#A3E635]/60 bg-[#A3E635]/[0.08] p-4 space-y-3 shadow-[0_0_24px_rgba(163,230,53,0.14)]"
            >
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#A3E635]/50 bg-[#A3E635]/15 text-[#A3E635]">
                    <Database class="h-4 w-4" />
                  </div>
                  <div class="min-w-0">
                    <div class="flex items-center gap-2 flex-wrap">
                      <p class="text-xs font-bold text-[#A3E635] truncate">
                        ✓ CSV procesado e hidratado en memoria
                      </p>
                      <span
                        v-if="hydratedCsvBundle?.ingestionAudit?.sprintCardBadgeText"
                        class="rounded-full border border-[#22D3EE]/50 bg-[#22D3EE]/15 px-2.5 py-0.5 text-[10px] font-mono font-bold text-[#22D3EE]"
                      >
                        {{ hydratedCsvBundle.ingestionAudit.sprintCardBadgeText }}
                      </span>
                    </div>
                    <p class="text-[11px] font-mono text-slate-200 truncate" :title="uploadedCsvFileName">
                      {{ uploadedCsvFileName }}
                    </p>
                  </div>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    class="cursor-pointer rounded-lg border border-white/20 bg-black/40 px-2.5 py-1 text-[11px] font-mono font-semibold text-white hover:border-[#22D3EE] hover:text-[#22D3EE] transition"
                    @click="triggerCsvSelector"
                  >
                    Reemplazar
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded-lg border border-[#FF2E54]/45 bg-[#FF2E54]/15 px-2 py-1 text-[11px] font-mono font-semibold text-[#FF2E54] hover:bg-[#FF2E54]/25 transition"
                    title="Quitar CSV cargado"
                    @click="removeUploadedCsv"
                  >
                    Quitar
                  </button>
                </div>
              </div>

              <div class="rounded-xl border border-[#22D3EE]/40 bg-[#090d14]/90 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div class="min-w-0">
                  <span class="block text-[10px] font-mono uppercase tracking-wider text-slate-200">
                    {{
                      detectedClickUpSprintName
                        ? "Sprint detectado en columna 'Sprints' (#26) de ClickUp:"
                        : "Sin columna 'Sprints' (#26) · Respaldo autocompletado (editable):"
                    }}
                  </span>
                  <strong class="text-xs sm:text-sm font-mono font-bold text-[#22D3EE] block truncate">
                    {{ detectedClickUpSprintName || fallbackCsvSprintName || formData.name }}
                  </strong>
                </div>

                <button
                  v-if="detectedClickUpSprintName && formData.name.trim() !== detectedClickUpSprintName"
                  type="button"
                  class="shrink-0 cursor-pointer rounded-lg border border-[#A3E635]/55 bg-[#A3E635]/15 px-2.5 py-1 text-[11px] font-mono font-bold text-[#A3E635] hover:bg-[#A3E635] hover:text-black transition"
                  @click="applyDetectedSprintName"
                >
                  Usar nombre detectado
                </button>
                <button
                  v-else-if="fallbackCsvSprintName && formData.name.trim() !== fallbackCsvSprintName"
                  type="button"
                  class="shrink-0 cursor-pointer rounded-lg border border-[#A3E635]/55 bg-[#A3E635]/15 px-2.5 py-1 text-[11px] font-mono font-bold text-[#A3E635] hover:bg-[#A3E635] hover:text-black transition"
                  @click="applyFallbackSprintName"
                >
                  Usar respaldo
                </button>
              </div>
            </div>

            <!-- Estado 3: Dropzone Interactivo Vacío (Drag & Drop o Clic) -->
            <div
              v-else
              role="button"
              tabindex="0"
              class="group cursor-pointer rounded-2xl border-2 border-dashed p-4 sm:p-5 text-center transition-all duration-200"
              :class="
                isDraggingCsv
                  ? 'border-[#A3E635] bg-[#A3E635]/15 shadow-[0_0_25px_rgba(163,230,53,0.22)]'
                  : 'border-[#22D3EE]/50 bg-[#090c12]/95 hover:border-[#22D3EE] hover:bg-[#0d1422] hover:shadow-[0_0_20px_rgba(34,211,238,0.2)]'
              "
              @click="triggerCsvSelector"
              @keydown.enter.prevent="triggerCsvSelector"
              @keydown.space.prevent="triggerCsvSelector"
              @dragover="onCsvDragOver"
              @dragleave="onCsvDragLeave"
              @drop="onCsvDrop"
            >
              <div class="flex flex-col items-center justify-center gap-1.5">
                <div class="flex h-10 w-10 items-center justify-center rounded-xl border border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE] group-hover:border-[#A3E635]/70 group-hover:bg-[#A3E635]/20 group-hover:text-[#A3E635] transition-colors">
                  <Upload class="h-5 w-5" />
                </div>
                <p class="text-xs font-bold text-white">
                  Arrastra aquí 1 o varios archivos <span class="text-[#A3E635]">.CSV de ClickUp</span> o haz clic para explorar
                </p>
                <p class="text-[11px] text-slate-200 max-w-md leading-relaxed">
                  Soporta validación individual con <span class="font-mono font-bold text-[#22D3EE]">Validador Pre-Ingesta</span> o carga simultánea en lote (2, 4+ CSVs).
                </p>
              </div>
            </div>
          </div>

          <!-- Nombre del Sprint -->
          <div>
            <label class="block text-xs font-bold text-slate-200 uppercase tracking-wider mb-1.5">
              Nombre del Sprint <span class="text-[#A3E635]">*</span>
            </label>
            <input
              v-model="formData.name"
              type="text"
              placeholder="Ej. Sprint 10 - Expansión Multimoneda & Lightning"
              required
              class="w-full rounded-xl border bg-[#090b10] px-3.5 py-2.5 text-xs text-white placeholder-slate-400 transition focus:outline-none focus:ring-1"
              :class="
                nameError
                  ? 'border-[#FF2E54]/70 focus:border-[#FF2E54] focus:ring-[#FF2E54]/30'
                  : 'border-[#22D3EE]/45 focus:border-[#22D3EE] focus:ring-[#22D3EE]/30'
              "
              @input="nameError = ''"
            />
          </div>

          <!-- Estado del Sprint (Pills) -->
          <div>
            <label class="block text-xs font-bold text-slate-200 uppercase tracking-wider mb-1.5">
              Estado del Ciclo
            </label>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="st in statusOptions"
                :key="st.id"
                type="button"
                class="cursor-pointer rounded-xl border p-2.5 text-center text-xs font-semibold transition-all duration-200 flex flex-col items-center justify-center gap-1"
                :class="
                  formData.status === st.id
                    ? (st.id === 'active'
                        ? 'border-[#A3E635] bg-[#A3E635]/15 text-[#A3E635] shadow-[0_0_15px_rgba(163,230,53,0.25)]'
                        : st.id === 'closed'
                          ? 'border-[#FF2E54] bg-[#FF2E54]/15 text-[#FF2E54] shadow-[0_0_15px_rgba(255,46,84,0.28)]'
                          : 'border-[#FBBF24] bg-[#FBBF24]/15 text-[#FBBF24] shadow-[0_0_15px_rgba(251,191,36,0.22)]')
                    : 'border-white/15 bg-white/[0.03] text-slate-200 hover:bg-white/[0.07] hover:text-white'
                "
                @click="formData.status = st.id"
              >
                <component :is="st.icon" class="h-4 w-4" />
                <span class="text-[11px] leading-tight">{{ st.label }}</span>
              </button>
            </div>
          </div>

          <!-- Selector de Fechas -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-200 uppercase tracking-wider mb-1.5">
                Fecha Inicio
              </label>
              <div class="relative">
                <input
                  v-model="formData.startDate"
                  type="date"
                  :min="isNew && !hasHydratedCsvReady ? todayIso : undefined"
                  required
                  class="w-full rounded-xl border bg-[#090b10] px-3.5 py-2.5 text-xs transition focus:outline-none focus:ring-1 [color-scheme:dark] cursor-pointer"
                  :class="
                    hasHydratedCsvReady && parsedSprintHeaderMeta?.startIso
                      ? 'border-[#22D3EE]/65 text-[#22D3EE] font-mono font-bold shadow-[0_0_15px_rgba(34,211,238,0.18)] focus:border-[#22D3EE] focus:ring-[#22D3EE]/30'
                      : 'border-white/15 text-white focus:border-[#A3E635]/60 focus:ring-[#A3E635]/30'
                  "
                />
              </div>
            </div>

            <div>
              <label class="block text-xs font-bold text-slate-200 uppercase tracking-wider mb-1.5">
                Fecha Cierre
              </label>
              <div class="relative">
                <input
                  v-model="formData.endDate"
                  type="date"
                  :min="formData.startDate || (isNew && !hasHydratedCsvReady ? todayIso : undefined)"
                  required
                  class="w-full rounded-xl border bg-[#090b10] px-3.5 py-2.5 text-xs transition focus:outline-none focus:ring-1 [color-scheme:dark] cursor-pointer"
                  :class="
                    hasHydratedCsvReady && parsedSprintHeaderMeta?.endIso
                      ? 'border-[#22D3EE]/65 text-[#22D3EE] font-mono font-bold shadow-[0_0_15px_rgba(34,211,238,0.18)] focus:border-[#22D3EE] focus:ring-[#22D3EE]/30'
                      : 'border-white/15 text-white focus:border-[#A3E635]/60 focus:ring-[#A3E635]/30'
                  "
                />
              </div>
            </div>
          </div>

          <!-- Meta u Objetivo del Sprint -->
          <div>
            <label class="block text-xs font-bold text-slate-200 uppercase tracking-wider mb-1.5">
              Meta u Objetivo del Sprint
            </label>
            <textarea
              v-model="formData.goal"
              rows="2"
              placeholder="Describe el alcance y valor que entregará este sprint..."
              class="w-full rounded-xl border border-white/15 bg-[#090b10] p-3 text-xs text-white placeholder-slate-400 transition focus:border-[#A3E635]/60 focus:outline-none focus:ring-1 focus:ring-[#A3E635]/30"
            />
          </div>

          <!-- Botones de Acción Inferiores -->
          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-white/15 pt-4 mt-5">
            <button
              v-if="!isNew"
              type="button"
              class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#FF2E54]/45 bg-[#FF2E54]/15 px-3.5 py-2 text-xs font-bold text-[#FF2E54] transition hover:bg-[#FF2E54]/25"
              @click="handleDelete"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span>Eliminar Sprint</span>
            </button>
            <div v-else />

            <div class="flex items-center gap-2.5 flex-wrap justify-end ml-auto">
              <button
                type="button"
                class="cursor-pointer rounded-xl border border-white/15 bg-white/[0.05] px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10 hover:text-white"
                @click="closeModal"
              >
                Cancelar
              </button>

              <button
                type="submit"
                :disabled="isSaving || isProcessingCsv || isProcessingBatchCsv || Boolean(pendingPreIngestionReview) || pendingBatchPreIngestion.length > 0 || !formData.name.trim()"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#BBF900] px-5 py-2.5 text-xs font-extrabold text-black shadow-[0_0_18px_rgba(187,249,0,0.35)] transition-all hover:bg-[#c8ff1a] active:scale-95 disabled:opacity-50"
              >
                <span>{{ isSaving ? 'Guardando...' : (isNew ? '+ Crear Sprint' : 'Guardar Cambios') }}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  </Teleport>

  <!-- ====================================================================== -->
  <!-- MODAL PRE-INGESTA FULL-MONITOR (`max-w-[1660px]`, CERO SCROLL INTERNO) -->
  <!-- ====================================================================== -->
  <Teleport to="body">
    <div
      v-if="open && pendingPreIngestionReview?.audit && preIngestionWidescreenModel"
      class="fixed inset-0 z-[65] flex items-center justify-center p-3 xl:p-5 bg-black/85 backdrop-blur-md animate-fade-in"
      @mousedown.self="cancelStagedCsv"
    >
      <div
        class="relative w-[96vw] max-w-[1660px] min-h-[80vh] max-h-[94vh] p-5 xl:p-7 flex flex-col justify-between gap-4 rounded-2xl overflow-y-auto border border-slate-800 bg-[#090d16] shadow-[0_0_80px_rgba(0,0,0,0.95)] text-white"
        role="dialog"
        aria-modal="true"
      >
        <!-- ================================================================ -->
        <!-- 1. CABECERA SUPERIOR AMPLIA Y ORDENADA (`grid-cols-12 gap-6`)    -->
        <!-- ================================================================ -->
        <div class="grid grid-cols-12 items-center gap-6 shrink-0">
          <!-- Izquierda (col-span-6): Título, Badges legibles, Fechas e Input Amplio de Sprint -->
          <div class="col-span-12 lg:col-span-6 space-y-3 min-w-0">
            <div class="flex items-center gap-3 flex-wrap">
              <h3 class="inline-flex items-center gap-2.5 text-xl xl:text-2xl font-bold text-white tracking-tight">
                <ShieldCheck class="h-6 w-6 shrink-0 text-[#22D3EE]" />
                <span>Validador Pre-Ingesta CSV</span>
              </h3>

              <span class="rounded-lg border border-[#A3E635]/40 bg-[#A3E635]/15 text-sm px-3 py-1 font-semibold text-[#A3E635]">
                {{ projectName }}
              </span>

              <CsvSchemaBadge
                :export-type="preIngestionWidescreenModel.isAllColumns ? 'all_columns' : 'visible_columns'"
                :column-count="preIngestionWidescreenModel.rawColumnCount"
              />

              <!-- Badge Informativo No Bloqueante: Anidado de otro nivel (2 zonas interactivas) -->
              <span
                v-if="pendingPreIngestionReview.nestedLevelAudit?.hasNestedRows"
                class="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/10 text-xs font-semibold text-amber-200 select-none shrink-0"
              >
                <button
                  type="button"
                  data-nested-routes-trigger="true"
                  :aria-expanded="nestedRoutesPopoverState.open && nestedRoutesPopoverState.key === 'single-review'"
                  class="inline-flex items-center gap-1 pl-2.5 pr-2 py-1 hover:bg-amber-500/15 rounded-l-md transition-colors cursor-pointer focus:outline-none whitespace-nowrap"
                  @click.stop="toggleNestedRoutesPopover('single-review', pendingPreIngestionReview.nestedLevelAudit, $event)"
                >
                  <span>
                    ⚠ Anidado: {{ pendingPreIngestionReview.nestedLevelAudit.nestedRowsCount }}/{{ pendingPreIngestionReview.nestedLevelAudit.totalRows }} · {{ resolveNestedLevelsCount(pendingPreIngestionReview.nestedLevelAudit) }} {{ resolveNestedLevelsCount(pendingPreIngestionReview.nestedLevelAudit) === 1 ? 'ruta' : 'rutas' }}
                  </span>
                  <span
                    class="text-[10px] leading-none transition-transform duration-150"
                    :class="nestedRoutesPopoverState.open && nestedRoutesPopoverState.key === 'single-review' ? 'rotate-180' : ''"
                  >▾</span>
                </button>
                <span class="w-px h-3.5 bg-amber-400/30 shrink-0" aria-hidden="true" />
                <span class="px-1.5 py-0.5 inline-flex items-center">
                  <button
                    type="button"
                    data-nested-info-trigger="true"
                    :aria-expanded="nestedTooltipState.open && nestedTooltipState.key === 'single-review'"
                    aria-label="¿Qué significa este aviso?"
                    class="w-[18px] h-[18px] rounded-full border border-amber-400/60 bg-amber-500/15 text-amber-200 hover:bg-amber-400/25 hover:border-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-400/50 flex items-center justify-center text-[11px] font-bold leading-none cursor-pointer transition-colors shrink-0"
                    @mouseenter="openNestedTooltip('single-review', pendingPreIngestionReview.nestedLevelAudit, $event, false)"
                    @mouseleave="scheduleCloseNestedTooltip('single-review')"
                    @focus="openNestedTooltip('single-review', pendingPreIngestionReview.nestedLevelAudit, $event, false)"
                    @blur="handleNestedTooltipBlur('single-review')"
                    @click.stop="toggleNestedTooltip('single-review', pendingPreIngestionReview.nestedLevelAudit, $event)"
                  >
                    i
                  </button>
                </span>
              </span>

              <span
                v-if="pendingPreIngestionReview.stagedStartIso || pendingPreIngestionReview.stagedEndIso"
                class="inline-flex items-center gap-1.5 text-sm text-slate-300 font-medium"
              >
                <Calendar class="h-4 w-4 text-[#A3E635]" />
                <span>
                  {{ formatToDisplay(pendingPreIngestionReview.stagedStartIso) }} — {{ formatToDisplay(pendingPreIngestionReview.stagedEndIso) }}
                </span>
              </span>
            </div>

            <!-- Input amplio y cómodo de Nombre del Sprint -->
            <div class="space-y-1.5">
              <div class="flex items-center gap-3">
                <label class="text-xs xl:text-sm font-semibold uppercase tracking-wider text-slate-300 shrink-0">
                  Nombre del Sprint <span class="text-[#A3E635]">*</span>
                </label>
                <input
                  v-model="stagedSprintName"
                  type="text"
                  :disabled="isProcessingCsv"
                  placeholder="Ingresa o edita el nombre del Sprint..."
                  class="flex-1 min-w-0 h-11 rounded-xl border bg-slate-950 px-4 text-base font-medium text-white placeholder-slate-500 transition focus:outline-none focus:ring-2"
                  :class="
                    stagedNameError
                      ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/35'
                      : 'border-slate-700/90 focus:border-[#22D3EE] focus:ring-[#22D3EE]/30'
                  "
                  @input="stagedNameError = ''"
                  @keydown.enter.prevent="acceptPreIngestionAndSaveSprint"
                />
              </div>

              <p
                v-if="stagedNameError"
                class="text-xs font-semibold text-rose-400 flex items-center gap-1.5"
              >
                <AlertCircle class="h-4 w-4 shrink-0 text-rose-400" />
                <span>{{ stagedNameError }}</span>
              </p>
            </div>
          </div>

          <!-- Derecha (col-span-6): 4 Tarjetas de Conteo Grandes + Botón Cerrar -->
          <div class="col-span-12 lg:col-span-6 flex items-start gap-3">
            <div class="grid grid-cols-4 gap-3.5 flex-1">
              <div
                v-for="kpi in preIngestionWidescreenModel.kpis"
                :key="kpi.label"
                class="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col justify-between gap-1.5"
              >
                <span class="text-xs xl:text-sm font-medium text-slate-300 leading-snug">
                  {{ kpi.label }}
                </span>
                <strong
                  class="text-2xl xl:text-3xl font-bold font-mono leading-none tracking-tight"
                  :class="kpi.accentClass"
                >
                  {{ kpi.value }}
                </strong>
              </div>
            </div>

            <button
              type="button"
              :disabled="isProcessingCsv"
              class="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
              title="Cerrar revisión pre-ingesta"
              @click="cancelStagedCsv"
            >
              <X class="h-5 w-5" />
            </button>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- 1.B BANNER DE ADVERTENCIA Y CONFIRMACIÓN ANTE CSV DE OTRO SQUAD   -->
        <!-- ================================================================ -->
        <div
          v-if="squadMismatchInfo?.hasMismatch"
          class="shrink-0 rounded-xl border-2 border-rose-500/85 bg-rose-500/15 px-4 py-3 shadow-[0_0_28px_rgba(244,63,94,0.28)] flex flex-col xl:flex-row xl:items-center justify-between gap-3"
        >
          <div class="flex items-start sm:items-center gap-3 min-w-0">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-500/60 bg-rose-500/20 text-rose-400">
              <AlertTriangle class="h-5 w-5 stroke-[2.2]" />
            </div>
            <p class="text-xs sm:text-sm font-bold text-rose-100 leading-snug">
              Atención: Este CSV corresponde a
              <span class="text-rose-300 underline decoration-rose-400/80 underline-offset-2">{{ squadMismatchInfo.detectedSquadName }}</span>
              y estás intentando cargarlo en
              <span class="text-white underline decoration-rose-400/80 underline-offset-2">{{ projectName }}</span>.
            </p>
          </div>

          <label
            class="inline-flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2 text-xs sm:text-sm font-semibold transition select-none shrink-0"
            :class="
              confirmCrossSquadOverride
                ? 'border-rose-400 bg-rose-500/25 text-white shadow-[0_0_16px_rgba(244,63,94,0.3)]'
                : 'border-rose-400/55 bg-slate-950/90 text-rose-100 hover:border-rose-400'
            "
          >
            <input
              v-model="confirmCrossSquadOverride"
              type="checkbox"
              :disabled="isProcessingCsv"
              class="h-4 w-4 rounded border-rose-400 bg-slate-950 text-rose-500 accent-rose-500 cursor-pointer focus:ring-0"
            />
            <span>Confirmar carga en este portafolio de todos modos (modo prueba)</span>
          </label>
        </div>

        <!-- ================================================================ -->
        <!-- 2. LAS 4 COLUMNAS DE CATEGORÍA (`grid-cols-4 gap-5 flex-1`)      -->
        <!-- ================================================================ -->
        <div class="grid grid-cols-4 gap-5 flex-1 min-h-0">
          <div
            v-for="(category, cIdx) in preIngestionWidescreenModel.categories"
            :key="category.id"
            class="p-5 rounded-2xl bg-slate-900/50 border border-slate-800/80 flex flex-col justify-between min-h-0"
          >
            <h4 class="text-xs xl:text-sm font-bold uppercase tracking-wider text-slate-300 pb-2 border-b border-slate-800 shrink-0">
              {{ cIdx + 1 }}. {{ category.title }}
            </h4>

            <div class="flex-1 flex flex-col justify-around divide-y divide-slate-800/60 pt-1">
              <div
                v-for="row in category.rows"
                :key="row.key"
                class="py-2.5 first:pt-2 last:pb-0"
              >
                <div class="flex items-center justify-between gap-3">
                  <div class="flex items-center gap-2.5 min-w-0">
                    <span class="w-2.5 h-2.5 rounded-full shrink-0" :class="row.dotClass" />
                    <span class="text-[15px] font-medium text-white truncate">
                      {{ row.label }}
                    </span>
                  </div>

                  <span class="shrink-0 text-sm font-mono" :class="row.badgeClass">
                    {{ row.badgeText }}
                  </span>
                </div>

                <!-- Sub-etiqueta en una sola línea limpia -->
                <p
                  v-if="row.subText"
                  class="mt-1 pl-5 text-xs xl:text-[13px] text-slate-400 truncate"
                >
                  {{ row.subText }}
                </p>

                <!-- Pastillas suaves sin borde (máximo 3 visibles + +N) -->
                <div
                  v-if="row.softPills && row.softPills.length > 0"
                  class="mt-1.5 pl-5 flex flex-wrap items-center gap-1.5"
                >
                  <span
                    v-for="(pillText, pIdx) in row.softPills"
                    :key="`${row.key}-soft-${pIdx}`"
                    class="bg-slate-800/80 text-slate-200 px-2 py-0.5 rounded text-xs font-medium leading-snug"
                  >
                    {{ pillText }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- 3. BANDA INFERIOR LIMPIA Y SIN SCROLLBARS (`grid-cols-12 gap-5`) -->
        <!-- ================================================================ -->
        <div class="grid grid-cols-12 gap-5 shrink-0">
          <!-- Izquierda (col-span-7): Impacto en Proyección de KPIs -->
          <div class="col-span-12 lg:col-span-7 p-4 rounded-xl bg-slate-900/70 border border-slate-800/80 border-l-4 border-l-amber-400 flex flex-col justify-center gap-2">
            <div class="flex items-center justify-between gap-3 flex-wrap">
              <span class="inline-flex items-center gap-2 text-sm font-bold text-amber-300">
                <AlertTriangle class="h-4 w-4 shrink-0 text-amber-400" />
                <span>Impacto en Proyección de KPIs ({{ preIngestionWidescreenModel.totalWarningsCount }})</span>
              </span>

              <span
                v-if="preIngestionWidescreenModel.previousComparison?.hasPrevious"
                class="bg-slate-800/90 text-cyan-200 px-2.5 py-0.5 rounded-lg text-xs font-medium"
              >
                {{ preIngestionWidescreenModel.previousComparison.summaryText }}
              </span>
            </div>

            <div v-if="preIngestionWidescreenModel.visibleWarnings.length > 0" class="space-y-1.5">
              <ul
                class="gap-x-6 gap-y-1"
                :class="
                  preIngestionWidescreenModel.visibleWarnings.length > 2
                    ? 'grid grid-cols-1 xl:grid-cols-2'
                    : 'space-y-1'
                "
              >
                <li
                  v-for="(bullet, bIdx) in preIngestionWidescreenModel.visibleWarnings"
                  :key="`warn-${bIdx}`"
                  class="flex items-start gap-2 text-sm text-slate-100 leading-relaxed"
                >
                  <span class="text-amber-400 font-bold shrink-0">•</span>
                  <span :class="bullet.startsWith('⚠️') ? 'text-rose-200 font-medium' : ''">
                    {{ bullet }}
                  </span>
                </li>
              </ul>

              <p
                v-if="preIngestionWidescreenModel.hiddenWarningsCount > 0"
                class="text-xs text-slate-400 pl-3.5"
              >
                +{{ preIngestionWidescreenModel.hiddenWarningsCount }} aviso(s) adicional(es) derivados de los campos no incluidos listados a la derecha.
              </p>
            </div>

            <p
              v-else
              class="text-sm text-emerald-300 font-medium flex items-center gap-2 leading-relaxed"
            >
              <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-400" />
              <span>Todas las columnas clave contienen datos completos para proyectar los KPIs sin advertencias.</span>
            </p>
          </div>

          <!-- Derecha (col-span-5): Resumen Ejecutivo de Cobertura CSV (Sin alias crudos) -->
          <div class="col-span-12 lg:col-span-5 p-4 rounded-xl bg-slate-900/60 border border-slate-800/80 flex flex-col justify-between gap-2.5">
            <div class="flex items-center justify-between gap-3 flex-wrap">
              <span class="text-sm xl:text-base font-semibold text-white">
                {{ preIngestionWidescreenModel.rawColumnCount }} columnas leídas
              </span>

              <span
                class="text-sm xl:text-base font-bold"
                :class="
                  preIngestionWidescreenModel.missingOperationalFields.length === 0
                    ? 'text-emerald-300'
                    : 'text-cyan-300'
                "
              >
                {{ preIngestionWidescreenModel.includedOperationalCount }}/{{ preIngestionWidescreenModel.totalOperationalCount }} campos clave incluidos
              </span>
            </div>

            <!-- Caso 15/15 incluidos -->
            <div
              v-if="preIngestionWidescreenModel.missingOperationalFields.length === 0"
              class="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-sm font-medium text-emerald-300"
            >
              ✓ Todos los campos operativos clave están presentes en este CSV
            </div>

            <!-- Caso con campos operativos faltantes -->
            <div v-else class="space-y-1.5">
              <p class="text-xs font-medium text-slate-400">
                Campos operativos no incluidos en este CSV:
              </p>
              <div class="flex flex-wrap gap-2">
                <span
                  v-for="(missingLabel, mIdx) in preIngestionWidescreenModel.missingOperationalFields"
                  :key="`missing-op-${mIdx}`"
                  class="rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-200 text-sm font-medium px-3 py-1"
                >
                  {{ missingLabel }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- 4. PIE DE MODAL CON ESCALA LEGIBLE                               -->
        <!-- ================================================================ -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-slate-800 pt-4 shrink-0">
          <p class="text-sm text-slate-400 truncate" :title="pendingPreIngestionReview.fileName">
            Archivo <strong class="text-slate-200 font-medium">{{ pendingPreIngestionReview.fileName }}</strong> · El inventario completo se conserva en memoria para comparativas A/B.
          </p>

          <div class="flex flex-wrap items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              :disabled="isProcessingCsv || isSaving"
              class="cursor-pointer rounded-xl border border-slate-700 bg-slate-900 px-5 py-2.5 text-sm font-semibold text-slate-200 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-white transition disabled:opacity-40"
              @click="cancelAndChooseAnotherCsv"
            >
              ✕ Cancelar / Elegir otro CSV
            </button>

            <button
              type="button"
              :disabled="isProcessingCsv || isSaving || isCrossSquadBlocked"
              :title="
                isCrossSquadBlocked
                  ? 'Marca la casilla de confirmación en el aviso superior para continuar en modo prueba'
                  : undefined
              "
              class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-5 py-2.5 text-sm font-semibold text-black shadow-[0_0_22px_rgba(163,230,53,0.35)] hover:bg-[#bef264] active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none"
              @click="acceptPreIngestionAndSaveSprint"
            >
              <Loader2 v-if="isProcessingCsv || isSaving" class="h-4 w-4 animate-spin text-black" />
              <Check v-else class="h-4 w-4 stroke-[2.8] text-black" />
              <span>
                {{
                  isProcessingCsv || isSaving
                    ? 'Procesando y Guardando Sprint...'
                    : isNew
                      ? 'Aceptar y Crear Sprint'
                      : 'Aceptar y Actualizar Sprint'
                }}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- ====================================================================== -->
  <!-- MODAL DE VALIDACIÓN DE LOTE CSV (`2, 4+ archivos listos`)              -->
  <!-- ====================================================================== -->
  <Teleport to="body">
    <div
      v-if="open && pendingBatchPreIngestion.length > 0"
      class="fixed inset-0 z-[70] flex items-center justify-center p-4 xl:p-6 bg-black/85 backdrop-blur-md animate-fade-in"
      @mousedown.self="cancelBatchCsv"
    >
      <div
        class="relative w-[96vw] max-w-6xl max-h-[92vh] p-5 sm:p-7 flex flex-col gap-4 rounded-2xl border border-slate-800 bg-[#090d16] shadow-[0_0_80px_rgba(0,0,0,0.95)] text-white"
        role="dialog"
        aria-modal="true"
      >
        <!-- 1. Cabecera del Modal de Lote -->
        <div class="flex items-start justify-between gap-4 border-b border-slate-800 pb-4 shrink-0">
          <div class="space-y-1.5 min-w-0">
            <div class="flex items-center gap-3 flex-wrap">
              <h3 class="inline-flex items-center gap-2.5 text-lg sm:text-xl font-bold text-white tracking-tight">
                <ShieldCheck class="h-6 w-6 shrink-0 text-[#22D3EE]" />
                <span>
                  Validación de Lote CSV ({{ pendingBatchPreIngestion.length }}
                  {{ pendingBatchPreIngestion.length === 1 ? 'archivo listo' : 'archivos listos' }})
                </span>
              </h3>

              <span class="rounded-lg border border-[#A3E635]/40 bg-[#A3E635]/15 text-xs sm:text-sm px-3 py-0.5 font-semibold text-[#A3E635]">
                {{ projectName }}
              </span>
            </div>

            <p class="text-xs text-slate-400">
              Revisa o ajusta los nombres homologados de cada Sprint antes de crearlos en un solo golpe.
            </p>
          </div>

          <button
            type="button"
            :disabled="isProcessingBatchCsv"
            class="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
            title="Cerrar validación de lote"
            @click="cancelBatchCsv"
          >
            <X class="h-4.5 w-4.5" />
          </button>
        </div>

        <!-- 2. Banner Rojo de Advertencia si algún archivo pertenece a otro Squad -->
        <div
          v-if="batchMismatchedItems.length > 0"
          class="shrink-0 rounded-xl border-2 border-rose-500/85 bg-rose-500/15 px-4 py-3 shadow-[0_0_28px_rgba(244,63,94,0.28)] flex flex-col xl:flex-row xl:items-center justify-between gap-3"
        >
          <div class="flex items-start sm:items-center gap-3 min-w-0">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-500/60 bg-rose-500/20 text-rose-400">
              <AlertTriangle class="h-5 w-5 stroke-[2.2]" />
            </div>
            <p class="text-xs sm:text-sm font-bold text-rose-100 leading-snug">
              Atención:
              {{
                batchMismatchedItems.length === 1
                  ? '1 archivo del lote corresponde a'
                  : `${batchMismatchedItems.length} archivos del lote corresponden a`
              }}
              <span class="text-rose-300 underline decoration-rose-400/80 underline-offset-2">{{ batchMismatchedSquadNames.join(', ') }}</span>
              y estás intentando cargarlos en
              <span class="text-white underline decoration-rose-400/80 underline-offset-2">{{ projectName }}</span>.
            </p>
          </div>

          <label
            class="inline-flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2 text-xs sm:text-sm font-semibold transition select-none shrink-0"
            :class="
              confirmBatchCrossSquadOverride
                ? 'border-rose-400 bg-rose-500/25 text-white shadow-[0_0_16px_rgba(244,63,94,0.3)]'
                : 'border-rose-400/55 bg-slate-950/90 text-rose-100 hover:border-rose-400'
            "
          >
            <input
              v-model="confirmBatchCrossSquadOverride"
              type="checkbox"
              :disabled="isProcessingBatchCsv"
              class="h-4 w-4 rounded border-rose-400 bg-slate-950 text-rose-500 accent-rose-500 cursor-pointer focus:ring-0"
            />
            <span>Confirmar carga de archivos de otro Squad en modo prueba</span>
          </label>
        </div>

        <!-- Error global de procesamiento de lote si ocurre -->
        <div
          v-if="batchGlobalError"
          class="shrink-0 rounded-xl border border-rose-500/60 bg-rose-500/15 px-4 py-2.5 text-xs font-semibold text-rose-200 flex items-center gap-2"
        >
          <AlertCircle class="h-4 w-4 shrink-0 text-rose-400" />
          <span>{{ batchGlobalError }}</span>
        </div>

        <!-- 3. Lista Compacta de Tarjetas / Filas Resumen por Archivo CSV -->
        <div
          class="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1"
          @scroll="closeAllNestedOverlays"
        >
          <div
            v-for="(item, idx) in pendingBatchPreIngestion"
            :key="item.uid"
            class="rounded-xl border bg-slate-900/70 p-3.5 sm:p-4 transition-all space-y-2.5"
            :class="
              item.hasSquadMismatch
                ? 'border-rose-500/50'
                : 'border-slate-800 hover:border-slate-700'
            "
          >
            <!-- Fila Superior Única: Índice, Archivo, Badge CSV, Píldora Anidado, Contadores Rápidos y Quitar -->
            <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-2">
              <div class="flex items-center gap-2 flex-wrap xl:flex-nowrap min-w-0">
                <span class="inline-flex h-6 min-w-[24px] items-center justify-center rounded-md bg-[#22D3EE]/15 border border-[#22D3EE]/40 px-1.5 font-mono text-xs font-bold text-[#22D3EE] shrink-0">
                  #{{ idx + 1 }}
                </span>

                <span
                  class="text-xs font-mono text-slate-300 truncate max-w-[160px] 2xl:max-w-[200px]"
                  :title="item.fileName"
                >
                  {{ item.fileName }}
                </span>

                <!-- Badge de Formato CSV -->
                <CsvSchemaBadge
                  :audit="item.audit"
                  :export-type="item.audit?.exportType || item.formatBadgeLabel"
                  :column-count="item.rawColumnCount"
                  size="sm"
                />

                <!-- Píldora Compacta No Bloqueante: Anidado con 2 Zonas Interactivas -->
                <span
                  v-if="item.nestedLevelAudit?.hasNestedRows"
                  class="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/10 text-xs font-semibold text-amber-200 select-none shrink-0"
                >
                  <button
                    type="button"
                    data-nested-routes-trigger="true"
                    :aria-expanded="nestedRoutesPopoverState.open && nestedRoutesPopoverState.key === item.uid"
                    class="inline-flex items-center gap-1 pl-2.5 pr-2 py-0.5 hover:bg-amber-500/15 rounded-l-md transition-colors cursor-pointer focus:outline-none whitespace-nowrap"
                    @click.stop="toggleNestedRoutesPopover(item.uid, item.nestedLevelAudit, $event)"
                  >
                    <span>
                      ⚠ Anidado: {{ item.nestedLevelAudit.nestedRowsCount }}/{{ item.nestedLevelAudit.totalRows }} · {{ resolveNestedLevelsCount(item.nestedLevelAudit) }} {{ resolveNestedLevelsCount(item.nestedLevelAudit) === 1 ? 'ruta' : 'rutas' }}
                    </span>
                    <span
                      class="text-[10px] leading-none transition-transform duration-150"
                      :class="nestedRoutesPopoverState.open && nestedRoutesPopoverState.key === item.uid ? 'rotate-180' : ''"
                    >▾</span>
                  </button>
                  <span class="w-px h-3.5 bg-amber-400/30 shrink-0" aria-hidden="true" />
                  <span class="px-1.5 py-0.5 inline-flex items-center">
                    <button
                      type="button"
                      data-nested-info-trigger="true"
                      :aria-expanded="nestedTooltipState.open && nestedTooltipState.key === item.uid"
                      aria-label="¿Qué significa este aviso?"
                      class="w-[18px] h-[18px] rounded-full border border-amber-400/60 bg-amber-500/15 text-amber-200 hover:bg-amber-400/25 hover:border-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-400/50 flex items-center justify-center text-[11px] font-bold leading-none cursor-pointer transition-colors shrink-0"
                      @mouseenter="openNestedTooltip(item.uid, item.nestedLevelAudit, $event, false)"
                      @mouseleave="scheduleCloseNestedTooltip(item.uid)"
                      @focus="openNestedTooltip(item.uid, item.nestedLevelAudit, $event, false)"
                      @blur="handleNestedTooltipBlur(item.uid)"
                      @click.stop="toggleNestedTooltip(item.uid, item.nestedLevelAudit, $event)"
                    >
                      i
                    </button>
                  </span>
                </span>

                <!-- Indicador si pertenece a otro Squad -->
                <span
                  v-if="item.hasSquadMismatch"
                  class="inline-flex items-center gap-1 rounded-md border border-rose-500/60 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300 shrink-0"
                >
                  Squad detectado: {{ item.detectedSquadName }}
                </span>
              </div>

              <!-- Contadores Rápidos + Botón Quitar -->
              <div class="flex items-center gap-1.5 flex-wrap sm:flex-nowrap justify-end shrink-0">
                <span class="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200 whitespace-nowrap">
                  Filas: <strong class="text-white">{{ item.validRows }}/{{ item.rawRows }}</strong>
                </span>
                <span class="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200 whitespace-nowrap">
                  HUs/Tareas: <strong class="text-[#22D3EE]">{{ item.husAndTasksCount }}</strong>
                </span>
                <span class="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200 whitespace-nowrap">
                  Bugs: <strong class="text-[#FF2E54]">{{ item.bugsCount }}</strong>
                </span>
                <span class="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200 whitespace-nowrap">
                  Épicas: <strong class="text-[#A3E635]">{{ item.epicsCount }}</strong>
                </span>

                <button
                  type="button"
                  :disabled="isProcessingBatchCsv"
                  class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/25 hover:text-white disabled:opacity-40 shrink-0"
                  title="Quitar este archivo de la cola"
                  @click="removeBatchCsvItem(item.uid)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                  <span>Quitar</span>
                </button>
              </div>
            </div>

            <!-- Fila Inferior: Input Editable del Nombre Homologado del Sprint -->
            <div class="space-y-1">
              <div class="flex items-center gap-2.5">
                <label class="text-[11px] font-semibold uppercase tracking-wider text-slate-400 shrink-0">
                  Nombre Sprint:
                </label>
                <input
                  v-model="item.sprintName"
                  type="text"
                  :disabled="isProcessingBatchCsv"
                  placeholder="Nombre del Sprint..."
                  class="flex-1 min-w-0 h-9 rounded-lg border bg-slate-950 px-3 text-xs sm:text-sm font-medium text-white placeholder-slate-500 transition focus:outline-none focus:ring-1"
                  :class="
                    item.nameError
                      ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/35'
                      : 'border-slate-700/90 focus:border-[#22D3EE] focus:ring-[#22D3EE]/30'
                  "
                  @input="item.nameError = ''"
                />
              </div>
              <p v-if="item.nameError" class="text-[11px] font-semibold text-rose-400 pl-24">
                {{ item.nameError }}
              </p>
            </div>
          </div>
        </div>

        <!-- 4. Pie de Acciones del Lote -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-800 pt-4 shrink-0">
          <p class="text-xs text-slate-400">
            Al confirmar, permanecerás en la lista de Sprints de <strong class="text-slate-200">{{ projectName }}</strong> con todos los cortes hidratados.
          </p>

          <div class="flex flex-wrap items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              :disabled="isProcessingBatchCsv || isSaving"
              class="cursor-pointer rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-200 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-white transition disabled:opacity-40"
              @click="cancelBatchAndChooseAgain"
            >
              ✕ Cancelar / Elegir otros CSV
            </button>

            <button
              type="button"
              :disabled="isProcessingBatchCsv || isSaving || isBatchCrossSquadBlocked"
              :title="
                isBatchCrossSquadBlocked
                  ? 'Marca la casilla de confirmación en el aviso superior para continuar'
                  : undefined
              "
              class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-5 py-2.5 text-xs sm:text-sm font-bold text-black shadow-[0_0_22px_rgba(163,230,53,0.35)] hover:bg-[#bef264] active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none"
              @click="acceptBatchPreIngestionAndSaveAll"
            >
              <Loader2 v-if="isProcessingBatchCsv || isSaving" class="h-4 w-4 animate-spin text-black" />
              <Check v-else class="h-4 w-4 stroke-[2.8] text-black" />
              <span>
                {{
                  isProcessingBatchCsv
                    ? `Creando Sprints (${batchProgressIndex}/${pendingBatchPreIngestion.length})...`
                    : `Aceptar y Crear ${pendingBatchPreIngestion.length} ${pendingBatchPreIngestion.length === 1 ? 'Sprint' : 'Sprints'}`
                }}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- ====================================================================== -->
  <!-- TOOLTIP FLOTANTE INFORMATIVO DE ANIDADO MULTI-LISTA (SOLO ÍCONO ⓘ)     -->
  <!-- ====================================================================== -->
  <Teleport to="body">
    <div
      v-if="nestedTooltipState.open"
      ref="nestedTooltipRef"
      role="tooltip"
      class="fixed z-[90] w-72 sm:w-80 rounded-lg border border-amber-500/35 bg-[#111827] p-3 text-xs leading-relaxed text-slate-200 shadow-xl shadow-black/60"
      :style="{
        top: `${nestedTooltipState.top}px`,
        left: `${nestedTooltipState.left}px`,
        transform: nestedTooltipState.placement === 'top' ? 'translateY(-100%)' : 'none'
      }"
      @mouseenter="clearNestedTooltipCloseTimer"
      @mouseleave="scheduleCloseNestedTooltip(nestedTooltipState.key)"
    >
      <!-- Flecha / puntero orientado hacia el circulito ⓘ -->
      <span
        aria-hidden="true"
        class="absolute h-2.5 w-2.5 rotate-45 bg-[#111827]"
        :class="
          nestedTooltipState.placement === 'bottom'
            ? '-top-[6px] border-l border-t border-amber-500/35'
            : '-bottom-[6px] border-r border-b border-amber-500/35'
        "
        :style="{ left: `${nestedTooltipState.arrowLeft - 5}px` }"
      />

      <p class="font-bold text-[#F59E0B] mb-1.5">
        ¿Qué significa este aviso?
      </p>
      <p class="text-slate-100 mb-1.5">
        Estas tareas fueron vinculadas al Sprint desde otros espacios o listas en ClickUp (detectadas en
        <strong class="text-white font-semibold">
          {{ nestedTooltipState.levelsCount }}
          {{ nestedTooltipState.levelsCount === 1 ? 'nivel externo distinto' : 'niveles externos distintos' }}
        </strong>).
      </p>
      <p class="text-slate-300">
        Esto refleja una dispersión en la estructura de anidamiento que conviene estandarizar en ClickUp para mantener la higiene de los datos; es únicamente informativo y NO bloquea tu carga.
      </p>
    </div>
  </Teleport>

  <!-- ====================================================================== -->
  <!-- POPOVER FLOTANTE MINIMALISTA DE RUTAS DE ORIGEN EN CLICKUP             -->
  <!-- ====================================================================== -->
  <Teleport to="body">
    <div
      v-if="nestedRoutesPopoverState.open"
      ref="nestedRoutesPopoverRef"
      role="dialog"
      aria-label="Origen en ClickUp"
      class="fixed z-[90] w-80 sm:w-96 rounded-lg border border-amber-500/35 bg-[#111827] p-3 text-xs text-slate-200 shadow-2xl shadow-black/70"
      :style="{
        top: `${nestedRoutesPopoverState.top}px`,
        left: `${nestedRoutesPopoverState.left}px`,
        transform: nestedRoutesPopoverState.placement === 'top' ? 'translateY(-100%)' : 'none'
      }"
    >
      <!-- Flecha / puntero orientado hacia la píldora -->
      <span
        aria-hidden="true"
        class="absolute h-2.5 w-2.5 rotate-45 bg-[#111827]"
        :class="
          nestedRoutesPopoverState.placement === 'bottom'
            ? '-top-[6px] border-l border-t border-amber-500/35'
            : '-bottom-[6px] border-r border-b border-amber-500/35'
        "
        :style="{ left: `${nestedRoutesPopoverState.arrowLeft - 5}px` }"
      />

      <!-- Cabecera compacta -->
      <div class="text-[11px] uppercase tracking-wider text-slate-400 flex items-center justify-between pb-2 mb-2 border-b border-slate-700/60">
        <span class="font-semibold">Origen en ClickUp</span>
        <span class="font-mono font-semibold text-amber-200">
          {{ nestedRoutesPopoverState.nestedCount }} filas
        </span>
      </div>

      <!-- Lista minimalista de rutas y conteo -->
      <ul class="space-y-1.5 max-h-48 overflow-y-auto pr-1">
        <li
          v-for="(routeItem, rIdx) in nestedRoutesPopoverState.routes"
          :key="`nested-route-${rIdx}`"
          class="flex items-center justify-between gap-2.5 rounded-md bg-[#0B0F19]/80 border border-slate-800/80 px-2.5 py-1.5"
        >
          <div class="flex items-center gap-2 min-w-0">
            <Folder class="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span
              class="text-xs font-medium text-slate-100 truncate"
              :title="routeItem.routePath || routeItem.origin"
            >
              {{ routeItem.routePath || routeItem.origin }}
            </span>
          </div>
          <div class="shrink-0 flex items-center gap-1.5 font-mono text-xs">
            <span class="font-semibold text-amber-200">{{ routeItem.count }}</span>
            <span
              v-if="typeof routeItem.percent === 'number'"
              class="text-[10px] text-slate-400"
            >
              ({{ routeItem.percent }}%)
            </span>
          </div>
        </li>
      </ul>
    </div>
  </Teleport>
</template>
