<script setup>
/**
 * ============================================================================
 * Componente: SprintModal.vue
 * Capa: Presentation / Components
 * Descripción:
 *   Modal de creación y configuración de Sprints para el Portafolio EPIC.
 *   Incluye:
 *   - Dropzone interactivo de CSV de ClickUp (Drag & Drop + selector de archivo)
 *     conectado asíncronamente al Web Worker vía `useSchemaCatalogStore.ingestCsvForSprintCreation`.
 *   - Detección y visualización automática del nombre del Sprint proveniente de la
 *     columna oficial `'Sprints'` (#26) de ClickUp.
 *   - Pre-hidratación inmediata del estado analítico (`useSchemaCatalogStore` +
 *     `useDynamicMetricsStore` + compresión LZW Base64 para Cloud Firestore) dejando
 *     el Sprint listo para abrir `SprintMetricsView` ya hidratado al pulsar `'Ir al Sprint'`.
 *   - Selector de fechas con Datepicker nativo en Dark Mode y validación anti-duplicados.
 * ============================================================================
 */

import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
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
  Upload,
  FileSpreadsheet,
  ArrowRight,
  Loader2,
  Database,
  ShieldCheck,
  AlertTriangle,
  Check
} from 'lucide-vue-next'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import {
  analyzeCsvPreIngestion,
  resetGlobalIngestionState
} from '../../infrastructure/csv/CsvIngestionAdapter.js'
import {
  CSV_EXPORT_MODES,
  INGESTION_HEALTH_STATUS
} from '../../infrastructure/csv/csvIngestionValidator.js'
import {
  compressForLocalCache,
  decompressFromFirestore
} from '../../infrastructure/compression/PayloadCompressionService.js'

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
  existingSprints: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['update:open', 'save', 'delete'])

const schemaStore = useSchemaCatalogStore()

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
// ESTADO REACTIVO DEL DROPZONE CSV DE CLICKUP (WEB WORKER PRE-HIDRATACIÓN)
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
/** Indica si el CSV cargado no incluye la columna 'tags' (nota informativa no bloqueante) */
const csvMissingTagsColumn = ref(false)
/** Estado temporal de Revisión Pre-Ingesta antes de hidratar definitivamente con el Worker */
const pendingPreIngestionReview = ref(null)
/** ID determinista generado al abrir el modal para enlazar 1:1 el caché del Worker con el Sprint creado */
const draftSprintId = ref('')
/** Bandera para saber si el Sprint finalmente se guardó y evitar purgar su caché al cerrar el modal */
const wasSavedSuccessfully = ref(false)

/**
 * Expresión regular para descomponer el string exacto de la columna 'Sprints' (#26) de ClickUp.
 * Ejemplo: "[Sprint 9 - Backend (19/10-6/11)]" o "[Sprint 9 (10/26-11/13)]"
 * Soporta paréntesis `(...)` y llaves `{...}`, separadores `-`, `al`, `a`, `–`, `—`.
 *   - Grupo 1: Nombre Base ("Sprint 9 - Backend" o "Sprint 9")
 *   - Grupo 2: Fecha de Inicio ("19/10" o "10/26")
 *   - Grupo 3: Fecha de Cierre ("6/11" o "11/13")
 */
const CLICKUP_SPRINT_COLUMN_REGEX =
  /^\[?\s*(.+?)\s*[({]\s*(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?)\s*(?:[-–—]|al?)\s*(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?)\s*[)}]\s*\]?$/i

/**
 * Resuelve y construye un par de fechas válidas (inicio y cierre) a partir de los textos
 * cortos extraídos de la cabecera de sprint de ClickUp.
 *
 * Detecta de forma inteligente si el formato es:
 *   - Anglosajón (MM/DD): ej. "10/26" a "11/13" (Mes 10/Día 26 al Mes 11/Día 13)
 *   - Latino (DD/MM): ej. "19/10" a "6/11" o "21/9" a "30/9" (Día 19/Mes 10 al Día 6/Mes 11)
 *
 * @param {string} rawStart - Fecha de inicio corta (ej. "19/10" o "10/26")
 * @param {string} rawEnd - Fecha de cierre corta (ej. "6/11" o "11/13")
 * @param {number} referenceYear - Año actual de referencia
 * @returns {{ startDateObj: Date|null, endDateObj: Date|null }}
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

  // Heurística de detección MM/DD vs DD/MM:
  // 1. Si p1 > 12 en alguna fecha, p1 no puede ser mes (un año solo tiene 12 meses) -> MM/DD (anglosajón)
  // 2. Si p0 > 12 en alguna fecha, p0 no puede ser mes -> DD/MM (latino)
  // 3. Si ambos números son <= 12 en ambas fechas:
  //    - Si p0 es idéntico entre inicio y fin (ej. 10/1 al 10/15), p0 representa el mes común -> MM/DD
  //    - En caso contrario, se adopta el estándar común latino DD/MM
  let isAmerican = false
  if ((startParsed && startParsed.p1 > 12) || (endParsed && endParsed.p1 > 12)) {
    isAmerican = true
  } else if ((startParsed && startParsed.p0 > 12) || (endParsed && endParsed.p0 > 12)) {
    isAmerican = false
  } else if (startParsed && endParsed) {
    if (startParsed.p0 === endParsed.p0 && startParsed.p1 !== endParsed.p1) {
      isAmerican = true
    } else {
      isAmerican = false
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

  // Si el cierre cruza a enero del siguiente año sin año explícito (ej. 20/12-05/01)
  const endHasExplicitYear = String(rawEnd || '').split(/[/.-]/).length >= 3
  if (startDateObj && endDateObj && !endHasExplicitYear && endDateObj < startDateObj) {
    if (endParsed) {
      endParsed.resolvedYear += 1
      endDateObj = constructDate(endParsed)
    }
  }

  return { startDateObj, endDateObj }
}

/**
 * Convierte un string corto de fecha individual agregándole el año actual en un Date válido.
 * Utiliza fallback tolerante respetando el límite de 12 meses.
 *
 * @param {string} rawDatePart - Fecha corta en formato D/M o DD/MM (o DD/MM/AAAA)
 * @param {number} referenceYear - Año actual de referencia
 * @returns {Date|null} Objeto Date válido o null
 */
function buildValidDateFromClickUpDayMonth(rawDatePart, referenceYear) {
  const { startDateObj } = resolveClickUpSprintDatePair(rawDatePart, '', referenceYear)
  return startDateObj
}

/**
 * Formatea un objeto Date válido a 'YYYY-MM-DD' para inputs nativos <input type="date">.
 *
 * @param {Date|null} dateObj
 * @returns {string}
 */
function formatDateObjToIsoInput(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return ''
  const y = dateObj.getFullYear()
  const m = String(dateObj.getMonth() + 1).padStart(2, '0')
  const d = String(dateObj.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * Obtiene el string exacto de la columna 'Sprints' (#26) desde el texto CSV crudo.
 * Si una tarea arrastrada contiene múltiples sprints separados por coma dentro de `[...]`,
 * selecciona el sprint predominante en el archivo.
 *
 * @param {string} rawCsvText - Contenido crudo del archivo CSV
 * @param {string} fallbackDetected - Respaldo retornado por el Worker
 * @returns {string} Valor exacto de la columna 'Sprints'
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

        // Si toda la celda ya coincide con un único Sprint (ej. "[Sprint 9 - Backend (19/10-6/11)]"), conservarla exacta
        if (CLICKUP_SPRINT_COLUMN_REGEX.test(rawCell)) {
          freqMap.set(rawCell, (freqMap.get(rawCell) || 0) + 1)
          continue
        }

        // Si viene una lista de Sprints por carry-over (ej. "[Sprint 8 (...), Sprint 9 - Backend (19/10-6/11)]")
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
        // Priorizar candidatos que coincidan con el patrón de Sprint con fechas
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
    // Fallback silencioso al valor detectado por el Worker
  }

  return String(fallbackDetected || '').trim()
}

/**
 * Parsea el string exacto de la columna 'Sprints' (ej. "[Sprint 9 - Backend (19/10-6/11)]" o "[Sprint 9 (10/26-11/13)]")
 * separando Nombre Base, Fecha de Inicio y Fecha de Cierre, formateando el título
 * "[Nombre Base] ([FechaInicio] al [FechaFin])" y construyendo fechas válidas con el año actual.
 *
 * @param {string} rawSprintColText
 * @returns {{
 *   rawText: string,
 *   baseName: string,
 *   startDateRaw: string,
 *   endDateRaw: string,
 *   formattedName: string,
 *   startIso: string,
 *   endIso: string
 * } | null}
 */
function parseClickUpSprintMetadata(rawSprintColText) {
  const cleanRaw = String(rawSprintColText || '').trim()
  if (!cleanRaw) return null

  const match = cleanRaw.match(CLICKUP_SPRINT_COLUMN_REGEX)
  if (!match) {
    const fallbackClean = cleanRaw.replace(/^\[|\]$/g, '').trim()
    return fallbackClean
      ? {
          rawText: cleanRaw,
          baseName: fallbackClean,
          startDateRaw: '',
          endDateRaw: '',
          formattedName: fallbackClean,
          startIso: '',
          endIso: ''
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
 * Construye un nombre limpio de respaldo para el Sprint cuando el CSV exportado
 * no incluye las columnas 'Sprints', 'List' ni 'Folder':
 *   1. Quita la extensión `.csv` y el prefijo de timestamp ISO de ClickUp
 *      (ej. `2026-11-14T14_15_39.113Z Epic - Desarrollo...csv` -> `Epic - Desarrollo...`).
 *   2. Si tras limpiar el archivo queda vacío, usa `Sprint - [Nombre del Portafolio]`.
 *   3. Evita colisión exacta con sprints existentes en el mismo portafolio.
 *
 * @param {string} rawFileName
 * @param {string} projectName
 * @param {Array<Object>} existingSprints
 * @param {string} [currentSprintId='']
 * @param {boolean} [isNew=true]
 * @returns {string}
 */
function buildFallbackSprintName(
  rawFileName,
  projectName,
  existingSprints = [],
  currentSprintId = '',
  isNew = true
) {
  const withoutExt = String(rawFileName || '')
    .trim()
    .replace(/\.csv$/i, '')
    .trim()

  const cleanedFromFile = withoutExt
    .replace(
      /^\d{4}[-_]\d{2}[-_]\d{2}(?:[T\s_-]\d{2}[:_-]\d{2}(?:[:_-]\d{2}(?:[._]\d+)?)?Z?)?[\s_-]*/i,
      ''
    )
    .replace(/^[-_\s]+|[-_\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  const cleanPortfolio = String(projectName || '').trim() || 'Portafolio'
  const baseCandidate = cleanedFromFile || `Sprint - ${cleanPortfolio}`

  const existingLowerSet = new Set(
    (Array.isArray(existingSprints) ? existingSprints : [])
      .filter((s) => s && (isNew || s.id !== currentSprintId) && s.name)
      .map((s) => String(s.name).trim().toLowerCase())
  )

  if (!existingLowerSet.has(baseCandidate.toLowerCase())) {
    return baseCandidate
  }

  let suffix = 2
  while (existingLowerSet.has(`${baseCandidate} (${suffix})`.toLowerCase())) {
    suffix += 1
  }
  return `${baseCandidate} (${suffix})`
}

/**
 * Nombre detectado desde la columna `'Sprints'` (#26) de ClickUp (fuente de verdad oficial).
 */
const detectedClickUpSprintName = computed(() => {
  const rawDetected = String(hydratedCsvBundle.value?.detectedSprintName || '').trim()
  if (rawDetected) return rawDetected
  if (parsedSprintHeaderMeta.value?.formattedName) {
    return parsedSprintHeaderMeta.value.formattedName
  }
  return ''
})

/**
 * Indica si el formulario ya cuenta con un dataset CSV procesado e hidratado en memoria.
 */
const hasHydratedCsvReady = computed(() => {
  return Boolean(hydratedCsvBundle.value && Number(hydratedCsvBundle.value.rowCount) > 0)
})

/**
 * Fecha actual en formato ISO 'YYYY-MM-DD' para validación y atributo min del datepicker
 */
const todayIso = computed(() => {
  const d = new Date()
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
})

/**
 * Convierte 'DD/MM/AAAA' a 'YYYY-MM-DD' para el <input type="date">
 */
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

/**
 * Convierte 'YYYY-MM-DD' a 'DD/MM/AAAA' para el texto legible en las tarjetas
 */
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

/**
 * Calcula la duración en días entre startDate y endDate
 */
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

/**
 * Limpia cualquier dataset temporal no guardado si el usuario descarta la creación del Sprint.
 */
function discardUnsavedDraftDataset() {
  if (props.isNew && !wasSavedSuccessfully.value && draftSprintId.value && hydratedCsvBundle.value) {
    schemaStore.clearSchemaContext(draftSprintId.value)
  }
  pendingPreIngestionReview.value = null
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
      hydratedCsvBundle.value = null
      parsedSprintHeaderMeta.value = null
      fallbackCsvSprintName.value = ''
      csvMissingTagsColumn.value = false
      isDraggingCsv.value = false
      isProcessingCsv.value = false
      wasSavedSuccessfully.value = false

      const src = props.modelValue || {}
      // Generar un ID estable para que el dataset hidratado en el Worker coincida con el documento del Sprint
      draftSprintId.value =
        !props.isNew && src.id
          ? String(src.id)
          : `sprint-${Date.now().toString(36)}`

      // Si es nuevo sprint, inicializa la fecha de inicio en hoy y fin en +14 días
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

// Auto-ajuste de fecha fin si inicio cambia a una fecha posterior a la fecha fin actual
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
// MANEJADORES DEL DROPZONE CSV (PROCESAMIENTO ASÍNCRONO CON WEB WORKER)
// ============================================================================

/**
 * Abre el selector nativo de archivos CSV al hacer clic en el Dropzone.
 */
function triggerCsvSelector() {
  if (isProcessingCsv.value) return
  csvDropInputRef.value?.click()
}

/**
 * Obtiene las filas existentes del Sprint (si ya estaba hidratado en memoria, caché local o Firestore)
 * para comparar regresiones de columnas y delta de volumen en la Revisión Pre-Ingesta.
 *
 * @returns {Array<Object>}
 */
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
 * Paso 1 (Intercepción Pre-Ingesta):
 * Lee el archivo CSV en memoria temporal sin mutar ningún store y genera el `ingestionAudit`
 * para que el usuario revise el formato (`Todas las columnas` vs. `Solo visibles`), el semáforo
 * de salud, el desglose numérico y las alertas de proyección antes de confirmar.
 *
 * @param {File|null} file - Archivo `.csv` seleccionado o arrastrado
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

  try {
    const rawCsvText = await file.text()
    if (!rawCsvText || !rawCsvText.trim()) {
      throw new Error('El archivo CSV seleccionado está vacío.')
    }

    const previousRows = resolveExistingSprintRowsForComparison()
    const audit = analyzeCsvPreIngestion(rawCsvText, {
      fileName: file.name,
      previousRows,
      targetSprintName: formData.value.name.trim() || undefined
    })

    pendingPreIngestionReview.value = {
      fileName: file.name,
      rawCsvText,
      previousRows,
      audit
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
 * Cancela el archivo CSV en revisión pre-ingesta sin alterar el estado actual del Sprint.
 */
function cancelStagedCsv() {
  pendingPreIngestionReview.value = null
  csvUploadError.value = ''
  if (csvDropInputRef.value) {
    csvDropInputRef.value.value = ''
  }
}

/**
 * Paso 2 (`✓ Confirmar y Procesar CSV`):
 * Ejecuta la hidratación definitiva en el Web Worker (`useSchemaCatalogStore.ingestCsvForSprintCreation`),
 * guarda el `ingestionAudit` ligero en el store/caché del Sprint y autocompleta título y fechas.
 */
async function confirmAndProcessStagedCsv() {
  const staged = pendingPreIngestionReview.value
  if (!staged || !staged.rawCsvText) return

  const { rawCsvText, fileName, previousRows, audit: preAudit } = staged
  csvUploadError.value = ''
  nameError.value = ''
  isProcessingCsv.value = true

  // Reinicio obligatorio y automatizado de cachés, Maps y estado global de ingesta
  resetGlobalIngestionState()

  try {
    const targetId = draftSprintId.value || `sprint-${Date.now().toString(36)}`
    draftSprintId.value = targetId

    // Ejecutar el pipeline completo en el Web Worker (poda #11, perfilado dinámico, KPIs, LZW e ingestionAudit)
    const workerResult = await schemaStore.ingestCsvForSprintCreation(rawCsvText, {
      sprintId: targetId,
      sprintName: formData.value.name.trim() || undefined,
      previousRows,
      fileName
    })

    if (!workerResult || Number(workerResult.rowCount) === 0) {
      schemaStore.clearSchemaContext(targetId)
      throw new Error('No se encontraron filas de tareas válidas en el archivo CSV.')
    }

    // Preservar cualquier alerta comparativa calculada frente al estado anterior
    const effectiveAudit = workerResult.ingestionAudit || preAudit || null
    hydratedCsvBundle.value = {
      ...workerResult,
      ingestionAudit: effectiveAudit
    }
    uploadedCsvFileName.value = fileName
    pendingPreIngestionReview.value = null

    // Detectar si el CSV cargado incluye o no la columna 'tags' (#24) para nota informativa no bloqueante
    if (typeof workerResult.hasTagsColumn === 'boolean') {
      csvMissingTagsColumn.value = !workerResult.hasTagsColumn
    } else if (effectiveAudit?.headerMeta?.presentKeys) {
      csvMissingTagsColumn.value = !effectiveAudit.headerMeta.presentKeys.tags
    } else {
      csvMissingTagsColumn.value = false
    }

    // Extracción directa de Título y Fechas desde el string exacto de la columna 'Sprints' (#26)
    const exactSprintsColumnString = extractExactSprintsColumnString(
      rawCsvText,
      workerResult.detectedSprintName
    )
    const parsedMeta = parseClickUpSprintMetadata(exactSprintsColumnString)
    parsedSprintHeaderMeta.value = parsedMeta

    if (parsedMeta) {
      fallbackCsvSprintName.value = ''
      // El nombre oficial del CSV es la cadena exacta detectada en la columna de ClickUp
      const authoritativeCsvSprintName = exactSprintsColumnString || workerResult.detectedSprintName
      if (authoritativeCsvSprintName) {
        formData.value.name = authoritativeCsvSprintName
      } else if (parsedMeta.formattedName) {
        formData.value.name = parsedMeta.formattedName
      }
      // Autocompletar directamente 'FECHA INICIO' y 'FECHA CIERRE' con objetos Date del año actual
      if (parsedMeta.startIso) {
        formData.value.startDate = parsedMeta.startIso
      }
      if (parsedMeta.endIso) {
        formData.value.endDate = parsedMeta.endIso
      }
    } else {
      // El CSV no incluye columna 'Sprints', 'List' ni 'Folder': autocompletar respaldo limpio editable
      const prevAutoFallback = fallbackCsvSprintName.value
      const nextFallback = buildFallbackSprintName(
        fileName,
        props.projectName,
        props.existingSprints,
        props.modelValue?.id,
        props.isNew
      )
      fallbackCsvSprintName.value = nextFallback

      const currentTyped = formData.value.name.trim()
      if (!currentTyped || (prevAutoFallback && currentTyped === prevAutoFallback)) {
        formData.value.name = nextFallback
      }

      const effectiveName = formData.value.name.trim() || nextFallback
      schemaStore.detectedSprintName = effectiveName
    }

    // Si es un Sprint nuevo en estado planificado, sugerir 'active' al tener carga real de ClickUp
    if (props.isNew && formData.value.status === 'planned') {
      formData.value.status = 'active'
    }
  } catch (err) {
    csvUploadError.value =
      err?.message || 'Error al procesar el archivo CSV de ClickUp en el Worker.'
  } finally {
    isProcessingCsv.value = false
    if (csvDropInputRef.value) {
      csvDropInputRef.value.value = ''
    }
  }
}

function onCsvInputChange(event) {
  const file = event.target?.files?.[0]
  if (file) {
    stageCsvFileForPreIngestion(file)
  }
}

function onCsvDragOver(event) {
  event.preventDefault()
  if (!isProcessingCsv.value) {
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
  if (isProcessingCsv.value) return
  const file = event.dataTransfer?.files?.[0]
  if (file) {
    stageCsvFileForPreIngestion(file)
  }
}

/**
 * Reaplica manualmente el título formateado y fechas detectados en la columna `'Sprints'` (#26).
 */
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

/**
 * Reaplica manualmente el nombre de respaldo autocompletado cuando el CSV no trae columna `'Sprints'`.
 */
function applyFallbackSprintName() {
  if (!fallbackCsvSprintName.value) return
  formData.value.name = fallbackCsvSprintName.value
  nameError.value = ''
}

/**
 * Remueve el CSV cargado actualmente del formulario en borrador.
 */
function removeUploadedCsv() {
  const prevAutoFallback = fallbackCsvSprintName.value
  if (props.isNew && draftSprintId.value) {
    schemaStore.clearSchemaContext(draftSprintId.value)
  }
  if (prevAutoFallback && formData.value.name.trim() === prevAutoFallback) {
    formData.value.name = ''
  }
  pendingPreIngestionReview.value = null
  hydratedCsvBundle.value = null
  parsedSprintHeaderMeta.value = null
  fallbackCsvSprintName.value = ''
  csvMissingTagsColumn.value = false
  uploadedCsvFileName.value = ''
  csvUploadError.value = ''
}

function handleKeyDown(e) {
  if (e.key === 'Escape' && props.open && !isProcessingCsv.value) {
    closeModal()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown)
})

function closeModal() {
  discardUnsavedDraftDataset()
  emit('update:open', false)
}

/**
 * Valida y emite el guardado del Sprint.
 * Si `openSprintImmediately` es `true`, instruye a la vista padre abrir de inmediato
 * la pantalla de métricas del Sprint ya hidratada (`/proyecto/:productId/sprints/:sprintId`).
 *
 * @param {boolean} [openSprintImmediately=false] - Si debe navegar a las métricas al guardar
 */
function submitSprintForm(openSprintImmediately = false) {
  dateError.value = ''
  nameError.value = ''
  const cleanName = formData.value.name.trim()
  if (!cleanName) {
    nameError.value = 'Debes indicar un nombre para el Sprint o subir el CSV de ClickUp.'
    return
  }

  // Validación: Nombre de Sprint Duplicado (case-insensitive) en el mismo proyecto
  const isDuplicate = (props.existingSprints || []).some((s) => {
    if (!props.isNew && s.id === props.modelValue?.id) return false
    return s.name && s.name.trim().toLowerCase() === cleanName.toLowerCase()
  })

  if (isDuplicate) {
    nameError.value = `Ya existe un sprint con el nombre «${cleanName}» en este proyecto. No se permiten nombres duplicados.`
    return
  }

  // Validación 1: Fechas obligatorias
  if (!formData.value.startDate) {
    dateError.value = 'Debes seleccionar una fecha de inicio para el sprint.'
    return
  }

  // Validación 2: Prohibido crear sprints manuales con fechas pasadas (permite fechas reales extraídas de CSV ClickUp)
  if (props.isNew && !hasHydratedCsvReady.value && formData.value.startDate < todayIso.value) {
    dateError.value = 'No se pueden crear sprints con fechas pasadas. La fecha de inicio debe ser hoy o posterior.'
    return
  }

  // Validación 3: Fecha fin no puede ser anterior a inicio
  if (formData.value.endDate && formData.value.endDate < formData.value.startDate) {
    dateError.value = 'La fecha de cierre debe ser igual o posterior a la fecha de inicio.'
    return
  }

  const durationDays = calculatedDurationDays.value
  const durationText = calculatedDurationText.value
  const displayStart = formatToDisplay(formData.value.startDate)
  const displayEnd = formatToDisplay(formData.value.endDate)

  // Construir resumen ejecutivo real si se cargó un CSV en el Dropzone
  const csvBundle = hydratedCsvBundle.value
  const execSummary = csvBundle?.executiveSummary || null
  const hasCsv = Boolean(csvBundle && Number(csvBundle.rowCount) > 0)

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
  if (hasCsv && !detectedClickUpSprintName.value && targetSprintId) {
    schemaStore.detectedSprintName = cleanName
    const existingRecord = schemaStore.sprintsDatasetMap?.[targetSprintId]
    if (existingRecord) {
      schemaStore.sprintsDatasetMap = {
        ...schemaStore.sprintsDatasetMap,
        [targetSprintId]: Object.freeze({
          ...existingRecord,
          sprintName: cleanName,
          detectedSprintName: cleanName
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
          ingestionAudit: csvBundle.ingestionAudit || schemaStore.ingestionAudit || null
        })
        if (utf16) {
          localStorage.setItem(`epic_v1_sprint_utf16:${targetSprintId}`, utf16)
        }
      }
    } catch {}
  }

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
    prunedRows: hasCsv && Array.isArray(csvBundle.prunedRows) ? csvBundle.prunedRows : null,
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
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto bg-black/80 backdrop-blur-md animate-fade-in"
      @mousedown.self="closeModal"
    >
      <div
        class="relative w-full max-w-xl rounded-2xl border border-white/10 bg-[#12151c]/95 p-6 sm:p-7 shadow-[0_0_50px_rgba(0,0,0,0.8)] backdrop-blur-2xl text-slate-100 transition-all my-8"
        role="dialog"
        aria-modal="true"
      >
        <!-- Botón Cerrar Superior -->
        <button
          type="button"
          class="absolute top-5 right-5 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-400 transition hover:bg-white/10 hover:text-white"
          @click="closeModal"
        >
          <X class="h-4 w-4" />
        </button>

        <!-- Cabecera del Modal -->
        <div class="flex items-center gap-3 border-b border-white/10 pb-4">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#BBF900]/40 bg-[#BBF900]/10 text-[#BBF900] shadow-[0_0_15px_rgba(187,249,0,0.25)]">
            <Layers class="h-5 w-5 stroke-[2.2]" />
          </div>
          <div>
            <h3 class="text-lg font-bold text-white tracking-tight">
              {{ isNew ? '+ Crear Nuevo Sprint' : 'Configurar Sprint' }}
            </h3>
            <p class="text-xs text-slate-400">
              Asociado a <span class="font-semibold text-[#BBF900]">{{ projectName }}</span>
            </p>
          </div>
        </div>

        <!-- Formulario de Creación / Configuración con Dropzone CSV -->
        <form class="mt-5 space-y-4" @submit.prevent="handleSave">
          <!-- Alerta de Validación de Nombre Duplicado -->
          <div
            v-if="nameError"
            class="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-center gap-2.5 shadow-[0_0_15px_rgba(244,63,94,0.15)] animate-shake"
          >
            <AlertCircle class="h-4 w-4 shrink-0 text-rose-400" />
            <span class="leading-relaxed">{{ nameError }}</span>
          </div>

          <!-- Alerta de Validación de Fecha -->
          <div
            v-if="dateError"
            class="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-center gap-2.5 shadow-[0_0_15px_rgba(244,63,94,0.15)] animate-shake"
          >
            <AlertCircle class="h-4 w-4 shrink-0 text-rose-400" />
            <span class="leading-relaxed">{{ dateError }}</span>
          </div>

          <!-- Alerta de Error en Procesamiento de CSV -->
          <div
            v-if="csvUploadError"
            class="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-center gap-2.5 shadow-[0_0_15px_rgba(244,63,94,0.15)]"
          >
            <AlertCircle class="h-4 w-4 shrink-0 text-rose-400" />
            <span class="leading-relaxed">{{ csvUploadError }}</span>
          </div>

          <!-- ================================================================
               DROPZONE CSV DE CLICKUP (PROCESAMIENTO EN WEB WORKER + #26 SPRINTS)
               ================================================================ -->
          <div>
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <FileSpreadsheet class="h-3.5 w-3.5 text-[#00E5FF]" />
                <span>Carga Inicial CSV de ClickUp</span>
              </label>
            </div>

            <!-- Input nativo oculto para archivos .csv -->
            <input
              ref="csvDropInputRef"
              type="file"
              accept=".csv,text/csv"
              class="hidden"
              @change="onCsvInputChange"
            />

            <!-- Estado 1: Procesando en Web Worker -->
            <div
              v-if="isProcessingCsv"
              class="rounded-2xl border border-[#00E5FF]/50 bg-[#090c12] p-5 text-center space-y-2 shadow-[0_0_25px_rgba(0,229,255,0.15)]"
            >
              <Loader2 class="h-6 w-6 mx-auto text-[#BBF900] animate-spin" />
              <p class="text-xs font-bold text-white">
                Procesando CSV con Web Worker en segundo plano...
              </p>
              <p class="text-[11px] font-mono text-slate-400">
                Detectando columna 'Sprints' (#26), perfilando esquema y calculando 8 KPIs
              </p>
            </div>

            <!-- Estado 1.5: Panel Revisor Pre-Ingesta (Comparador Pre-Carga antes de Hidratar) -->
            <div
              v-else-if="pendingPreIngestionReview?.audit"
              class="rounded-2xl border bg-[#090d14]/95 p-4 space-y-3 shadow-[0_0_28px_rgba(0,0,0,0.65)]"
              :class="
                pendingPreIngestionReview.audit.healthStatus === INGESTION_HEALTH_STATUS.RISK
                  ? 'border-[#FF2E54]/60'
                  : pendingPreIngestionReview.audit.healthStatus === INGESTION_HEALTH_STATUS.WARNING
                    ? 'border-amber-400/55'
                    : 'border-[#BBF900]/55'
              "
            >
              <!-- Cabecera: Título + Formato Detectado + Semáforo de Salud -->
              <div class="flex flex-wrap items-start justify-between gap-2 border-b border-white/10 pb-2.5">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <ShieldCheck class="h-4 w-4 shrink-0 text-[#00E5FF]" />
                    <span class="text-xs font-bold text-white tracking-tight">
                      Revisión Pre-Ingesta CSV
                    </span>
                  </div>
                  <p
                    class="text-[11px] font-mono text-slate-400 truncate max-w-[260px] mt-0.5"
                    :title="pendingPreIngestionReview.fileName"
                  >
                    {{ pendingPreIngestionReview.fileName }}
                  </p>
                </div>

                <div class="flex flex-wrap items-center gap-1.5">
                  <!-- Badge Formato Detectado -->
                  <span
                    class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-mono font-bold uppercase tracking-wide"
                    :class="
                      pendingPreIngestionReview.audit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
                        ? 'border-[#00E5FF]/45 bg-[#00E5FF]/10 text-[#00E5FF]'
                        : 'border-[#0090FF]/45 bg-[#0090FF]/15 text-sky-300'
                    "
                  >
                    {{ pendingPreIngestionReview.audit.exportBadgeLabel }} · {{ pendingPreIngestionReview.audit.rawColumnCount }} cols
                  </span>

                  <!-- Semáforo de Salud -->
                  <span
                    class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-mono font-bold"
                    :class="
                      pendingPreIngestionReview.audit.healthStatus === INGESTION_HEALTH_STATUS.RISK
                        ? 'border-[#FF2E54]/50 bg-[#FF2E54]/15 text-[#FF2E54]'
                        : pendingPreIngestionReview.audit.healthStatus === INGESTION_HEALTH_STATUS.WARNING
                          ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
                          : 'border-[#BBF900]/50 bg-[#BBF900]/15 text-[#BBF900]'
                    "
                  >
                    <span class="h-1.5 w-1.5 rounded-full bg-current" />
                    <span>{{ pendingPreIngestionReview.audit.healthLabel }}</span>
                  </span>
                </div>
              </div>

              <!-- Resumen numérico: Filas leídas, Desglose y Delta vs. Carga Previa -->
              <div class="space-y-2">
                <div class="grid grid-cols-4 gap-1.5 text-center">
                  <div class="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5">
                    <span class="block text-[9px] font-mono uppercase text-slate-400">Filas</span>
                    <strong class="text-xs font-mono font-bold text-white">
                      {{ pendingPreIngestionReview.audit.validRowCount }}/{{ pendingPreIngestionReview.audit.rawRowCount }}
                    </strong>
                  </div>
                  <div class="rounded-lg border border-[#FF2E54]/25 bg-[#FF2E54]/[0.06] px-2 py-1.5">
                    <span class="block text-[9px] font-mono uppercase text-rose-300/90">Bugs</span>
                    <strong class="text-xs font-mono font-bold text-rose-300">
                      {{ pendingPreIngestionReview.audit.breakdown.bugsCount }}
                    </strong>
                  </div>
                  <div class="rounded-lg border border-[#00E5FF]/25 bg-[#00E5FF]/[0.06] px-2 py-1.5">
                    <span class="block text-[9px] font-mono uppercase text-cyan-300/90">HUs/Tareas</span>
                    <strong class="text-xs font-mono font-bold text-[#00E5FF]">
                      {{ pendingPreIngestionReview.audit.breakdown.husAndTasksCount }}
                    </strong>
                  </div>
                  <div class="rounded-lg border border-[#BBF900]/25 bg-[#BBF900]/[0.06] px-2 py-1.5">
                    <span class="block text-[9px] font-mono uppercase text-[#BBF900]/90">Épicas</span>
                    <strong class="text-xs font-mono font-bold text-[#BBF900]">
                      {{ pendingPreIngestionReview.audit.breakdown.epicsCount }}
                    </strong>
                  </div>
                </div>

                <!-- Delta frente a la carga previa si el Sprint ya tenía datos -->
                <div
                  v-if="pendingPreIngestionReview.audit.previousComparison?.hasPrevious"
                  class="rounded-lg border border-[#0090FF]/35 bg-[#0090FF]/10 px-3 py-1.5 text-[11px] font-mono text-sky-200 flex items-center justify-between gap-2"
                >
                  <span>{{ pendingPreIngestionReview.audit.previousComparison.summaryText }}</span>
                </div>
              </div>

              <!-- Lista concisa de Alertas / Campos faltantes e impacto en KPIs -->
              <div
                v-if="pendingPreIngestionReview.audit.preIngestionBullets.length > 0"
                class="rounded-xl border border-white/10 bg-black/35 px-3 py-2.5 max-h-36 overflow-y-auto space-y-1.5"
              >
                <p class="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                  Alertas de Esquema y Proyección de KPIs ({{ pendingPreIngestionReview.audit.preIngestionBullets.length }})
                </p>
                <ul class="space-y-1 text-[11px] leading-snug">
                  <li
                    v-for="(bullet, bIdx) in pendingPreIngestionReview.audit.preIngestionBullets"
                    :key="bIdx"
                    class="flex items-start gap-1.5"
                    :class="bullet.startsWith('⚠️') ? 'text-rose-300 font-semibold' : 'text-amber-200/95'"
                  >
                    <span class="mt-0.5 shrink-0 text-[10px]">•</span>
                    <span>{{ bullet }}</span>
                  </li>
                </ul>
              </div>
              <div
                v-else
                class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-300 flex items-center gap-2"
              >
                <CheckCircle2 class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>Todas las columnas clave contienen datos válidos para proyectar los KPIs sin advertencias.</span>
              </div>

              <!-- Acciones de Confirmación o Cancelación -->
              <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  class="cursor-pointer rounded-xl border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-rose-500/15 hover:border-rose-500/40 hover:text-rose-200 transition"
                  @click="cancelStagedCsv"
                >
                  ✕ Cancelar Archivo
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-xl bg-[#BBF900] px-3.5 py-1.5 text-xs font-bold text-black shadow-[0_0_16px_rgba(187,249,0,0.35)] hover:bg-[#c8ff1a] transition"
                  @click="confirmAndProcessStagedCsv"
                >
                  ✓ Confirmar y Procesar CSV
                </button>
              </div>
            </div>

            <!-- Estado 2: CSV Hidratado con Detección de Columna 'Sprints' (#26) -->
            <div
              v-else-if="hasHydratedCsvReady"
              class="rounded-2xl border border-[#BBF900]/55 bg-[#BBF900]/[0.07] p-4 space-y-3 shadow-[0_0_24px_rgba(187,249,0,0.14)]"
            >
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#BBF900]/45 bg-[#BBF900]/15 text-[#BBF900]">
                    <Database class="h-4 w-4" />
                  </div>
                  <div class="min-w-0">
                    <div class="flex items-center gap-2 flex-wrap">
                      <p class="text-xs font-bold text-[#BBF900] truncate">
                        ✓ CSV procesado e hidratado en memoria
                      </p>
                      <span
                        v-if="hydratedCsvBundle?.ingestionAudit?.exportBadgeLabel"
                        class="rounded-full border border-[#00E5FF]/35 bg-[#00E5FF]/10 px-2 py-0.5 text-[10px] font-mono font-bold text-[#00E5FF]"
                      >
                        {{ hydratedCsvBundle.ingestionAudit.exportBadgeLabel }}
                      </span>
                    </div>
                    <p class="text-[11px] font-mono text-slate-300 truncate" :title="uploadedCsvFileName">
                      {{ uploadedCsvFileName }}
                    </p>
                  </div>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    class="cursor-pointer rounded-lg border border-white/15 bg-black/30 px-2.5 py-1 text-[11px] font-mono text-slate-200 hover:border-[#00E5FF] hover:text-[#00E5FF] transition"
                    @click="triggerCsvSelector"
                  >
                    Reemplazar
                  </button>
                  <button
                    type="button"
                    class="cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-mono text-rose-300 hover:bg-rose-500/20 transition"
                    title="Quitar CSV cargado"
                    @click="removeUploadedCsv"
                  >
                    Quitar
                  </button>
                </div>
              </div>

              <!-- Bloque destacado: Nombre detectado en columna 'Sprints' (#26) o respaldo limpio de archivo -->
              <div class="rounded-xl border border-[#0090FF]/40 bg-[#090d14]/90 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div class="min-w-0">
                  <span class="block text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    {{
                      detectedClickUpSprintName
                        ? "Sprint detectado en columna 'Sprints' (#26) de ClickUp:"
                        : "Sin columna 'Sprints' (#26) · Respaldo autocompletado (editable):"
                    }}
                  </span>
                  <strong class="text-xs sm:text-sm font-mono font-bold text-[#00E5FF] block truncate">
                    {{ detectedClickUpSprintName || fallbackCsvSprintName || 'Sin etiqueta explícita en columna Sprints (#26)' }}
                  </strong>
                </div>

                <button
                  v-if="detectedClickUpSprintName && formData.name.trim() !== detectedClickUpSprintName"
                  type="button"
                  class="shrink-0 cursor-pointer rounded-lg border border-[#BBF900]/50 bg-[#BBF900]/15 px-2.5 py-1 text-[11px] font-mono font-bold text-[#BBF900] hover:bg-[#BBF900] hover:text-black transition"
                  @click="applyDetectedSprintName"
                >
                  Usar nombre detectado
                </button>
                <span
                  v-else-if="detectedClickUpSprintName"
                  class="shrink-0 rounded-lg border border-[#BBF900]/35 bg-[#BBF900]/10 px-2.5 py-1 text-[10px] font-mono font-bold text-[#BBF900]"
                >
                  ✓ Nombre aplicado
                </span>
                <button
                  v-else-if="fallbackCsvSprintName && formData.name.trim() !== fallbackCsvSprintName"
                  type="button"
                  class="shrink-0 cursor-pointer rounded-lg border border-[#BBF900]/50 bg-[#BBF900]/15 px-2.5 py-1 text-[11px] font-mono font-bold text-[#BBF900] hover:bg-[#BBF900] hover:text-black transition"
                  @click="applyFallbackSprintName"
                >
                  Usar respaldo
                </button>
                <span
                  v-else-if="fallbackCsvSprintName"
                  class="shrink-0 rounded-lg border border-[#BBF900]/35 bg-[#BBF900]/10 px-2.5 py-1 text-[10px] font-mono font-bold text-[#BBF900]"
                >
                  ✓ Autocompletado
                </span>
              </div>

              <!-- Nota informativa no bloqueante si el CSV no incluye columna 'tags' -->
              <div
                v-if="csvMissingTagsColumn"
                class="rounded-xl border border-slate-700/80 bg-[#090d14]/75 px-3.5 py-2 flex items-center gap-2 text-[11px] text-slate-300"
              >
                <AlertCircle class="h-3.5 w-3.5 shrink-0 text-[#00E5FF]" />
                <span>
                  Nota informativa: Este archivo no incluye la columna <strong class="font-mono text-[#00E5FF]">tags</strong>, por lo que no trae etiquetas de versión.
                </span>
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
                  ? 'border-[#BBF900] bg-[#BBF900]/10 shadow-[0_0_25px_rgba(187,249,0,0.22)]'
                  : 'border-[#0090FF]/45 bg-[#090c12]/90 hover:border-[#00E5FF] hover:bg-[#0d131f]/90 hover:shadow-[0_0_20px_rgba(0,229,255,0.18)]'
              "
              @click="triggerCsvSelector"
              @keydown.enter.prevent="triggerCsvSelector"
              @keydown.space.prevent="triggerCsvSelector"
              @dragover="onCsvDragOver"
              @dragleave="onCsvDragLeave"
              @drop="onCsvDrop"
            >
              <div class="flex flex-col items-center justify-center gap-1.5">
                <div class="flex h-10 w-10 items-center justify-center rounded-xl border border-[#0090FF]/40 bg-[#0090FF]/10 text-[#00E5FF] group-hover:border-[#BBF900]/60 group-hover:bg-[#BBF900]/15 group-hover:text-[#BBF900] transition-colors">
                  <Upload class="h-5 w-5" />
                </div>
                <p class="text-xs font-bold text-white">
                  Arrastra aquí tu exportación <span class="text-[#BBF900]">.CSV de ClickUp</span> o haz clic para explorar
                </p>
                <p class="text-[11px] text-slate-400 max-w-md leading-relaxed">
                  Detecta automáticamente el nombre desde la columna <span class="font-mono text-[#00E5FF]">'Sprints' (#26)</span> y pre-calcula las métricas con el Worker.
                </p>
              </div>
            </div>
          </div>

          <!-- Nombre del Sprint -->
          <div>
            <label class="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
              Nombre del Sprint <span class="text-[#BBF900]">*</span>
            </label>
            <input
              v-model="formData.name"
              type="text"
              placeholder="Ej. Sprint 10 - Expansión Multimoneda & Lightning"
              required
              class="w-full rounded-xl border bg-[#090b10] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 transition focus:outline-none focus:ring-1"
              :class="
                nameError
                  ? 'border-rose-500/60 focus:border-rose-500 focus:ring-rose-500/30'
                  : 'border-[#0090FF]/45 focus:border-[#0090FF] focus:ring-[#0090FF]/30'
              "
              @input="nameError = ''"
            />
          </div>

          <!-- Estado del Sprint (Pills) -->
          <div>
            <label class="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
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
                        ? 'border-[#BBF900] bg-[#BBF900]/15 text-[#BBF900] shadow-[0_0_15px_rgba(187,249,0,0.25)]'
                        : st.id === 'closed'
                          ? 'border-rose-500 bg-rose-500/15 text-rose-300 shadow-[0_0_15px_rgba(244,63,94,0.3)]'
                          : 'border-amber-400 bg-amber-500/15 text-amber-300 shadow-[0_0_15px_rgba(245,158,11,0.2)]')
                    : 'border-white/10 bg-white/[0.02] text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
                "
                @click="formData.status = st.id"
              >
                <component :is="st.icon" class="h-4 w-4" />
                <span class="text-[11px] leading-tight">{{ st.label }}</span>
              </button>
            </div>
          </div>

          <!-- Selector de Fechas con Datepicker Nativo y Autocompletado desde CSV -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                Fecha Inicio
              </label>
              <div class="relative">
                <input
                  v-model="formData.startDate"
                  type="date"
                  :min="isNew && !hasHydratedCsvReady ? todayIso : undefined"
                  required
                  class="w-full rounded-xl border bg-[#090b10] px-3.5 py-2.5 text-xs placeholder-slate-500 transition focus:outline-none focus:ring-1 [color-scheme:dark] cursor-pointer"
                  :class="
                    hasHydratedCsvReady && parsedSprintHeaderMeta?.startIso
                      ? 'border-[#00E5FF]/60 text-[#00E5FF] font-mono font-bold shadow-[0_0_15px_rgba(0,229,255,0.18)] focus:border-[#00E5FF] focus:ring-[#00E5FF]/30'
                      : 'border-white/10 text-white focus:border-[#BBF900]/60 focus:ring-[#BBF900]/30'
                  "
                />
              </div>
            </div>

            <div>
              <label class="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                Fecha Cierre
              </label>
              <div class="relative">
                <input
                  v-model="formData.endDate"
                  type="date"
                  :min="formData.startDate || (isNew && !hasHydratedCsvReady ? todayIso : undefined)"
                  required
                  class="w-full rounded-xl border bg-[#090b10] px-3.5 py-2.5 text-xs placeholder-slate-500 transition focus:outline-none focus:ring-1 [color-scheme:dark] cursor-pointer"
                  :class="
                    hasHydratedCsvReady && parsedSprintHeaderMeta?.endIso
                      ? 'border-[#00E5FF]/60 text-[#00E5FF] font-mono font-bold shadow-[0_0_15px_rgba(0,229,255,0.18)] focus:border-[#00E5FF] focus:ring-[#00E5FF]/30'
                      : 'border-white/10 text-white focus:border-[#BBF900]/60 focus:ring-[#BBF900]/30'
                  "
                />
              </div>
            </div>
          </div>

          <!-- Meta u Objetivo del Sprint -->
          <div>
            <label class="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
              Meta u Objetivo del Sprint
            </label>
            <textarea
              v-model="formData.goal"
              rows="2"
              placeholder="Describe el alcance y valor que entregará este sprint..."
              class="w-full rounded-xl border border-white/10 bg-[#090b10] p-3 text-xs text-white placeholder-slate-500 transition focus:border-[#BBF900]/60 focus:outline-none focus:ring-1 focus:ring-[#BBF900]/30"
            />
          </div>

          <!-- Botones de Acción Inferiores -->
          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4 mt-5">
            <button
              v-if="!isNew"
              type="button"
              class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-red-400 transition hover:bg-red-500/20"
              @click="handleDelete"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span>Eliminar Sprint</span>
            </button>
            <div v-else />

            <div class="flex items-center gap-2.5 flex-wrap justify-end ml-auto">
              <button
                type="button"
                class="cursor-pointer rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-xs font-semibold text-slate-300 transition hover:bg-white/10 hover:text-white"
                @click="closeModal"
              >
                Cancelar
              </button>

              <!-- Botón Secundario de Guardado si ya hay CSV hidratado -->
              <button
                v-if="hasHydratedCsvReady"
                type="submit"
                :disabled="isSaving || isProcessingCsv || Boolean(pendingPreIngestionReview) || !formData.name.trim()"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#0090FF]/50 bg-[#0090FF]/15 px-4 py-2.5 text-xs font-bold text-[#00E5FF] transition-all hover:bg-[#0090FF]/25 hover:border-[#00E5FF] disabled:opacity-50"
              >
                <span>{{ isSaving ? 'Guardando...' : (isNew ? 'Crear y Quedar Aquí' : 'Guardar Cambios') }}</span>
              </button>

              <!-- Botón Principal: 'Ir al Sprint' cuando el CSV ya fue hidratado por el Worker, o '+ Crear Sprint' estándar -->
              <button
                v-if="hasHydratedCsvReady"
                type="button"
                :disabled="isSaving || isProcessingCsv || Boolean(pendingPreIngestionReview) || !formData.name.trim()"
                class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-transparent bg-[#BBF900] px-5 py-2.5 text-xs font-bold text-black shadow-[0_0_20px_rgba(0,229,255,0.4),0_0_16px_rgba(187,249,0,0.4)] transition-all hover:bg-[#c8ff1a] hover:shadow-[0_0_28px_rgba(0,229,255,0.85)] active:scale-95 disabled:opacity-50"
                @click="handleSaveAndGoToSprint"
              >
                <span>{{ isSaving ? 'Abriendo Sprint...' : 'Ir al Sprint' }}</span>
                <ArrowRight class="h-4 w-4 stroke-[2.5]" />
              </button>

              <button
                v-else
                type="submit"
                :disabled="isSaving || isProcessingCsv || Boolean(pendingPreIngestionReview) || !formData.name.trim()"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#BBF900] px-5 py-2.5 text-xs font-bold text-black shadow-[0_0_18px_rgba(187,249,0,0.35)] transition-all hover:bg-[#a6df00] active:scale-95 disabled:opacity-50"
              >
                <span>{{ isSaving ? 'Guardando...' : (isNew ? '+ Crear Sprint' : 'Guardar Cambios') }}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>
