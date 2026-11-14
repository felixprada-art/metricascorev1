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
  Check
} from 'lucide-vue-next'
import { useSchemaCatalogStore } from '../../state/useSchemaCatalogStore.js'
import {
  analyzeCsvPreIngestion,
  resetGlobalIngestionState
} from '../../infrastructure/csv/CsvIngestionAdapter.js'
import {
  CSV_EXPORT_MODES,
  COLUMN_AUDIT_STATES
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
  const cleanBase = String(baseCandidate || '').trim()
  if (!cleanBase) return ''

  const existingLowerSet = new Set(
    (Array.isArray(existingSprints) ? existingSprints : [])
      .filter((s) => s && (isNew || s.id !== currentSprintId) && s.name)
      .map((s) => String(s.name).trim().toLowerCase())
  )

  if (!existingLowerSet.has(cleanBase.toLowerCase())) {
    return cleanBase
  }

  if (exportModeSuffix) {
    const withMode = `${cleanBase} — ${exportModeSuffix}`
    if (!existingLowerSet.has(withMode.toLowerCase())) {
      return withMode
    }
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

  return ensureUniqueSprintCandidate(
    baseCandidate,
    existingSprints,
    currentSprintId,
    isNew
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
  const rawDetected = stripSprintBrackets(hydratedCsvBundle.value?.detectedSprintName)
  if (rawDetected) return rawDetected
  if (parsedSprintHeaderMeta.value?.formattedName) {
    return stripSprintBrackets(parsedSprintHeaderMeta.value.formattedName)
  }
  return ''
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
 * Modelo de vista estructurado para el Modal Widescreen Pre-Ingesta (16:9, Zero-Scroll, 4 Categorías).
 * Conserva 100% intacto `ingestionAudit` y solo proyecta su presentación visual.
 */
const preIngestionWidescreenModel = computed(() => {
  const audit = pendingPreIngestionReview.value?.audit
  if (!audit) return null

  const isAllColumns = audit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
  const validRows = Number(audit.validRowCount || 0)
  const rawRows = Number(audit.rawRowCount || 0)
  const canonicalTotalCount = Number(audit.canonicalTotalCount || 42)
  const canonicalMatchedCount = Number(
    audit.canonicalMatchedCount ?? audit.rawColumnCount ?? 0
  )

  const fieldMap = new Map()
  for (const item of Array.isArray(audit.fieldInventory) ? audit.fieldInventory : []) {
    if (item?.key) fieldMap.set(item.key, item)
  }

  const buildRow = (key, fallbackLabel, pills = [], customOverride = null) => {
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
        pills
      }
    }

    if (state === COLUMN_AUDIT_STATES.WITH_DATA) {
      return {
        key,
        label: f?.label || fallbackLabel,
        dotClass: 'bg-emerald-400',
        badgeText: `${filled}/${total}`,
        badgeClass: 'text-slate-100 font-semibold',
        pills
      }
    }

    if (state === COLUMN_AUDIT_STATES.EMPTY) {
      return {
        key,
        label: f?.label || fallbackLabel,
        dotClass: 'bg-amber-400',
        badgeText: `Vacía 0/${total}`,
        badgeClass: 'text-amber-300/95 font-medium',
        pills
      }
    }

    return {
      key,
      label: f?.label || fallbackLabel,
      dotClass: 'bg-rose-500',
      badgeText: 'No incluida',
      badgeClass: 'text-rose-400/95 font-medium',
      pills
    }
  }

  // Pills Columna 1: Task Type / Type & Priority
  const explicitCount = Number(audit.breakdown?.explicitTypeCount || 0)
  const heuristicCount = Number(audit.breakdown?.heuristicTypeCount || 0)
  const taskTypePills = [
    {
      label: `${explicitCount} explícitos · ${heuristicCount} heurística`,
      cls:
        explicitCount > 0 && heuristicCount === 0
          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
          : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
    }
  ]

  const rawPriorities = Array.isArray(audit.prioritySummary)
    ? audit.prioritySummary
    : (fieldMap.get('priority')?.chips || []).map((c) => ({
        code: String(c.label || '')
          .replace(/\s*\(\d+\)\s*$/, '')
          .trim()
          .toUpperCase(),
        count: null
      }))

  const priorityPills = rawPriorities.slice(0, 4).map((p) => {
    const code = String(p.code || '').toUpperCase()
    const isUrgent = /URGENT|URGENTE|CRITIC/.test(code)
    const isHigh = /HIGH|ALTA/.test(code)
    return {
      label: p.count ? `${code} · ${p.count}` : code,
      cls: isUrgent
        ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
        : isHigh
          ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
          : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
    }
  })

  // Pills Columna 2: Parent ID (nunca rojo si el árbol se resolvió por estructura) & Tags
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
      badgeClass: hasLinks ? 'text-cyan-300 font-medium' : 'text-amber-300 font-medium'
    }
  }

  const parentIdPills = [
    {
      label: `${epicsCount} Épicas`,
      cls:
        epicsCount > 0
          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
          : 'border-slate-700 bg-slate-800/80 text-slate-400'
    },
    {
      label: `${parentsCount} Padres`,
      cls:
        parentsCount > 0
          ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
          : 'border-slate-700 bg-slate-800/80 text-slate-400'
    },
    {
      label: `${subtasksCount} Subtareas`,
      cls:
        subtasksCount > 0
          ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
          : 'border-slate-700 bg-slate-800/80 text-slate-400'
    }
  ]

  const versionsList = Array.isArray(audit.extractedTagsSummary?.versions)
    ? audit.extractedTagsSummary.versions
    : []
  const platformsList = Array.isArray(audit.extractedTagsSummary?.platforms)
    ? audit.extractedTagsSummary.platforms
    : []

  const tagsPills = [
    ...versionsList.slice(0, 3).map((v) => ({
      label: v,
      cls: 'border-[#A3E635]/40 bg-[#A3E635]/10 text-[#A3E635]'
    })),
    ...(versionsList.length > 3
      ? [
          {
            label: `+${versionsList.length - 3} vers.`,
            cls: 'border-slate-700 bg-slate-800 text-slate-300'
          }
        ]
      : []),
    ...platformsList.map((plat) => ({
      label: plat,
      cls: 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
    }))
  ]

  // Pills Columna 3: Status & Assignee & Aprobador MR
  const uniqueStatuses = Number(
    audit.statusSummary?.uniqueCount ||
      (Number(fieldMap.get('status')?.filledCount || 0) > 0 ? 1 : 0)
  )
  const unmappedStatuses = Number(audit.statusSummary?.unmappedCount || 0)
  const statusPills = [
    ...(uniqueStatuses > 0
      ? [
          {
            label: `${uniqueStatuses} ${uniqueStatuses === 1 ? 'estado' : 'estados'}`,
            cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
          }
        ]
      : []),
    ...(unmappedStatuses > 0
      ? [
          {
            label: `${unmappedStatuses} no estándar`,
            cls: 'border-rose-500/40 bg-rose-500/15 text-rose-300'
          }
        ]
      : [])
  ]

  const devNames = Array.isArray(audit.developersSummary?.names)
    ? audit.developersSummary.names
    : []
  const unassignedCount = Number(
    audit.developersSummary?.unassignedDeliverableCount || 0
  )
  const assigneePills = [
    ...devNames.slice(0, 4).map((name) => ({
      label: formatCompactDevChip(name),
      cls: 'border-slate-700 bg-slate-800/90 text-slate-200'
    })),
    ...(devNames.length > 4
      ? [
          {
            label: `+${devNames.length - 4}`,
            cls: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
          }
        ]
      : []),
    ...(unassignedCount > 0
      ? [
          {
            label: `${unassignedCount} sin asignar`,
            cls: 'border-amber-400/35 bg-amber-400/10 text-amber-300'
          }
        ]
      : [])
  ]

  const mrChipsRaw = fieldMap.get('mrApprover')?.chips || []
  const mrPills = mrChipsRaw.map((c) => ({
    label: c.label,
    cls: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
  }))

  return {
    isAllColumns,
    formatBadgeLabel: isAllColumns ? 'TODAS LAS COLUMNAS' : 'SOLO VISIBLES',
    canonicalMatchedCount,
    canonicalTotalCount,
    kpis: [
      {
        label: 'Filas Leídas',
        value: `${validRows}/${rawRows}`,
        accentClass: 'text-white'
      },
      {
        label: 'Bugs Detectados',
        value: String(audit.breakdown?.bugsCount ?? 0),
        accentClass: 'text-[#FF2E54]'
      },
      {
        label: 'HUs / Tareas',
        value: String(audit.breakdown?.husAndTasksCount ?? 0),
        accentClass: 'text-[#22D3EE]'
      },
      {
        label: 'Épicas / Hitos',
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
          buildRow('taskType', 'Task Type / Type', taskTypePills),
          buildRow('priority', 'Priority', priorityPills)
        ]
      },
      {
        id: 'agile-structure',
        title: 'Estructura y Contexto Ágil',
        rows: [
          buildRow('sprints', 'Sprints'),
          buildRow('parentId', 'Parent ID', parentIdPills, parentCustomOverride),
          buildRow('tags', 'Tags / Etiquetas', tagsPills)
        ]
      },
      {
        id: 'governance',
        title: 'Ejecución y Gobernanza',
        rows: [
          buildRow('status', 'Status', statusPills),
          buildRow('assignee', 'Assignee', assigneePills),
          buildRow('complexity', 'Complejidad'),
          buildRow('mrApprover', 'Aprobador MR', mrPills)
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
    warnings: Array.isArray(audit.preIngestionBullets) ? audit.preIngestionBullets : [],
    previousComparison: audit.previousComparison || null,
    detectedHeaders: Array.isArray(audit.detectedHeaders) ? audit.detectedHeaders : [],
    missingCanonicalHeaders: Array.isArray(audit.missingCanonicalHeaders)
      ? audit.missingCanonicalHeaders
      : []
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

    // Autodetectar Nombre del Sprint y fechas desde columna 'Sprints' (#26) o archivo CSV
    const exactSprintsColumnString = extractExactSprintsColumnString(
      rawCsvText,
      audit.detectedSprintName
    )
    const parsedMeta = parseClickUpSprintMetadata(exactSprintsColumnString)
    const exportShortSuffix =
      audit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
        ? 'Todas las columnas'
        : 'Solo visibles'

    const currentTypedName = formData.value.name.trim()
    let resolvedModalName = ''
    let originLabel = ''

    if (currentTypedName && (!fallbackCsvSprintName.value || currentTypedName !== fallbackCsvSprintName.value)) {
      resolvedModalName = stripSprintBrackets(currentTypedName)
      originLabel = 'Definido en el formulario'
    } else if (exactSprintsColumnString || parsedMeta?.formattedName || audit.detectedSprintName) {
      const candidateFromSprintCol = stripSprintBrackets(
        exactSprintsColumnString || parsedMeta?.formattedName || audit.detectedSprintName
      )
      resolvedModalName = ensureUniqueSprintCandidate(
        candidateFromSprintCol,
        props.existingSprints,
        props.modelValue?.id,
        props.isNew,
        exportShortSuffix
      )
      originLabel = "Autodetectado desde columna 'Sprints'"
    } else {
      resolvedModalName = buildFallbackSprintName(
        file.name,
        props.projectName,
        props.existingSprints,
        props.modelValue?.id,
        props.isNew
      )
      originLabel = 'Autodetectado desde el nombre del archivo CSV'
    }

    stagedSprintName.value = resolvedModalName
    stagedNameOrigin.value = originLabel

    pendingPreIngestionReview.value = {
      fileName: file.name,
      rawCsvText,
      previousRows,
      audit,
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
 *   1. Valida el nombre editable dentro del propio modal de pre-ingesta.
 *   2. Procesa e hidrata el CSV mediante el Web Worker (`ingestCsvForSprintCreation`).
 *   3. Guarda el Sprint inmediatamente con su `ingestionAudit` completo y cierra ambos modales en 1 paso.
 */
async function acceptPreIngestionAndSaveSprint() {
  const staged = pendingPreIngestionReview.value
  if (!staged || !staged.rawCsvText || isProcessingCsv.value || props.isSaving) return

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
  isProcessingCsv.value = true

  resetGlobalIngestionState()

  try {
    const targetId = draftSprintId.value || `sprint-${Date.now().toString(36)}`
    draftSprintId.value = targetId

    const workerResult = await schemaStore.ingestCsvForSprintCreation(rawCsvText, {
      sprintId: targetId,
      sprintName: cleanChosenName,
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

    // Guardar el Sprint inmediatamente y cerrar ambos modales en un solo paso
    submitSprintForm(false)
  } catch (err) {
    isProcessingCsv.value = false
    stagedNameError.value =
      err?.message || 'Error al procesar el archivo CSV de ClickUp en el Worker.'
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
    if (pendingPreIngestionReview.value) {
      cancelStagedCsv()
      return
    }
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
  if (isProcessingCsv.value) return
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
                  Arrastra aquí tu exportación <span class="text-[#A3E635]">.CSV de ClickUp</span> o haz clic para explorar
                </p>
                <p class="text-[11px] text-slate-200 max-w-md leading-relaxed">
                  Abre el <span class="font-mono font-bold text-[#22D3EE]">Validador Pre-Ingesta</span> con inventario completo de campos y creación directa en 1 paso.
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
                v-if="hasHydratedCsvReady"
                type="submit"
                :disabled="isSaving || isProcessingCsv || Boolean(pendingPreIngestionReview) || !formData.name.trim()"
                class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#22D3EE]/55 bg-[#22D3EE]/15 px-4 py-2.5 text-xs font-bold text-[#22D3EE] transition-all hover:bg-[#22D3EE]/25 disabled:opacity-50"
              >
                <span>{{ isSaving ? 'Guardando...' : (isNew ? 'Crear y Quedar Aquí' : 'Guardar Cambios') }}</span>
              </button>

              <button
                v-if="hasHydratedCsvReady"
                type="button"
                :disabled="isSaving || isProcessingCsv || Boolean(pendingPreIngestionReview) || !formData.name.trim()"
                class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-transparent bg-[#BBF900] px-5 py-2.5 text-xs font-extrabold text-black shadow-[0_0_20px_rgba(34,211,238,0.35),0_0_16px_rgba(187,249,0,0.4)] transition-all hover:bg-[#c8ff1a] active:scale-95 disabled:opacity-50"
                @click="handleSaveAndGoToSprint"
              >
                <span>{{ isSaving ? 'Abriendo Sprint...' : 'Ir al Sprint' }}</span>
                <ArrowRight class="h-4 w-4 stroke-[2.5]" />
              </button>

              <button
                v-else
                type="submit"
                :disabled="isSaving || isProcessingCsv || Boolean(pendingPreIngestionReview) || !formData.name.trim()"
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
  <!-- MODAL PRE-INGESTA WIDESCREEN 16:9 ZERO-SCROLL (`max-w-[1480px]`)       -->
  <!-- ====================================================================== -->
  <Teleport to="body">
    <div
      v-if="open && pendingPreIngestionReview?.audit && preIngestionWidescreenModel"
      class="fixed inset-0 z-[65] flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md animate-fade-in"
      @mousedown.self="cancelStagedCsv"
    >
      <div
        class="relative w-[96vw] max-w-[1480px] max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#090d16] shadow-[0_0_70px_rgba(0,0,0,0.95)] text-white"
        role="dialog"
        aria-modal="true"
      >
        <!-- ================================================================ -->
        <!-- 1. BANDA SUPERIOR COMPACTA: CONTEXTO + KPIs EN 1 SOLA FRANJA     -->
        <!-- ================================================================ -->
        <div class="grid grid-cols-12 items-center gap-4 border-b border-slate-800 bg-[#0b101b] px-4 py-2.5 shrink-0">
          <!-- Izquierda (col-span-5): Título, Portafolio, Formato, X/42, Fechas + Input Editable Sprint -->
          <div class="col-span-12 lg:col-span-5 space-y-1.5 min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="inline-flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-white tracking-tight">
                <ShieldCheck class="h-4 w-4 shrink-0 text-[#22D3EE]" />
                <span>Validador Pre-Ingesta</span>
              </span>

              <span class="rounded-md border border-[#A3E635]/45 bg-[#A3E635]/10 px-2 py-0.5 text-[10px] font-mono font-bold text-[#A3E635]">
                {{ projectName }}
              </span>

              <span
                class="rounded-md border px-2 py-0.5 text-[10px] font-mono font-extrabold uppercase tracking-wide"
                :class="
                  preIngestionWidescreenModel.isAllColumns
                    ? 'border-[#A3E635]/50 bg-[#A3E635]/15 text-[#A3E635]'
                    : 'border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE]'
                "
              >
                {{ preIngestionWidescreenModel.formatBadgeLabel }}
              </span>

              <span class="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-mono font-bold text-slate-200">
                {{ preIngestionWidescreenModel.canonicalMatchedCount }}/{{ preIngestionWidescreenModel.canonicalTotalCount }} canónicas
              </span>

              <span
                v-if="pendingPreIngestionReview.stagedStartIso || pendingPreIngestionReview.stagedEndIso"
                class="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/80 px-2 py-0.5 text-[10px] font-mono text-slate-300"
              >
                <Calendar class="h-3 w-3 text-[#A3E635]" />
                <span>
                  {{ formatToDisplay(pendingPreIngestionReview.stagedStartIso) }} — {{ formatToDisplay(pendingPreIngestionReview.stagedEndIso) }}
                </span>
              </span>
            </div>

            <!-- Input editable de Nombre del Sprint (sin corchetes [ ]) -->
            <div class="flex items-center gap-2">
              <label class="text-[10px] font-mono font-extrabold uppercase tracking-wider text-slate-300 shrink-0">
                Sprint <span class="text-[#A3E635]">*</span>
              </label>
              <input
                v-model="stagedSprintName"
                type="text"
                :disabled="isProcessingCsv"
                placeholder="Nombre del Sprint..."
                class="flex-1 min-w-0 rounded-lg border bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-white placeholder-slate-500 transition focus:outline-none focus:ring-1"
                :class="
                  stagedNameError
                    ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/35'
                    : 'border-slate-700 focus:border-[#22D3EE] focus:ring-[#22D3EE]/30'
                "
                @input="stagedNameError = ''"
                @keydown.enter.prevent="acceptPreIngestionAndSaveSprint"
              />
            </div>

            <p
              v-if="stagedNameError"
              class="text-[11px] font-semibold text-rose-400 flex items-center gap-1.5 leading-tight"
            >
              <AlertCircle class="h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span>{{ stagedNameError }}</span>
            </p>
          </div>

          <!-- Derecha (col-span-7): 4 Métricas Principales Ultra-Compactas + Cerrar -->
          <div class="col-span-12 lg:col-span-7 flex items-center gap-2.5">
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1">
              <div
                v-for="kpi in preIngestionWidescreenModel.kpis"
                :key="kpi.label"
                class="py-2 px-3 bg-slate-900 border border-slate-800 rounded-xl flex items-center justify-between gap-2"
              >
                <span class="text-[11px] font-semibold text-slate-300 leading-tight">
                  {{ kpi.label }}
                </span>
                <strong
                  class="text-base sm:text-lg font-mono font-extrabold shrink-0"
                  :class="kpi.accentClass"
                >
                  {{ kpi.value }}
                </strong>
              </div>
            </div>

            <button
              type="button"
              :disabled="isProcessingCsv"
              class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
              title="Cerrar revisión pre-ingesta"
              @click="cancelStagedCsv"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- CUERPO CENTRAL + BANDA INFERIOR (ZERO-SCROLL EN ESCRITORIO 16:9) -->
        <!-- ================================================================ -->
        <div class="flex-1 min-h-0 flex flex-col justify-between gap-3 px-4 py-3 overflow-y-auto lg:overflow-hidden bg-[#090d16]">
          <!-- 2. BANDA CENTRAL: 4 COLUMNAS AGRUPADAS POR CATEGORÍA FUNCIONAL -->
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div
              v-for="(category, cIdx) in preIngestionWidescreenModel.categories"
              :key="category.id"
              class="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 flex flex-col"
            >
              <div class="flex items-center justify-between gap-2 pb-2 mb-0.5 border-b border-slate-800">
                <h4 class="text-[11px] font-mono font-extrabold uppercase tracking-wider text-slate-200">
                  {{ cIdx + 1 }}. {{ category.title }}
                </h4>
              </div>

              <div class="flex flex-col">
                <div
                  v-for="row in category.rows"
                  :key="row.key"
                  class="py-2 border-b border-slate-800/60 last:border-0"
                >
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2 min-w-0">
                      <span class="w-2 h-2 rounded-full shrink-0" :class="row.dotClass" />
                      <span class="text-xs font-semibold text-slate-100 truncate">
                        {{ row.label }}
                      </span>
                    </div>

                    <span class="shrink-0 font-mono text-[11px]" :class="row.badgeClass">
                      {{ row.badgeText }}
                    </span>
                  </div>

                  <!-- Pills compactos por campo (sin barras ni textos de relleno) -->
                  <div
                    v-if="row.pills && row.pills.length > 0"
                    class="mt-1.5 pl-4 flex flex-wrap gap-1"
                  >
                    <span
                      v-for="(pill, pIdx) in row.pills"
                      :key="`${row.key}-pill-${pIdx}`"
                      class="inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-mono font-semibold leading-none"
                      :class="pill.cls"
                    >
                      {{ pill.label }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 3. BANDA INFERIOR DIVIDIDA EN 2 BLOQUES ABIERTOS (CERO DROPDOWNS) -->
          <div class="grid grid-cols-12 gap-4 shrink-0">
            <!-- Izquierda (col-span-5): Impacto en Proyección de KPIs -->
            <div class="col-span-12 lg:col-span-5 rounded-r-xl rounded-l-sm border-y border-r border-y-slate-800 border-r-slate-800 border-l-2 border-l-amber-400 bg-slate-900/70 p-3 flex flex-col justify-center gap-1.5">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <span class="inline-flex items-center gap-1.5 text-[11px] font-mono font-extrabold uppercase tracking-wider text-amber-300">
                  <AlertTriangle class="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>Impacto en Proyección de KPIs ({{ preIngestionWidescreenModel.warnings.length }})</span>
                </span>

                <span
                  v-if="preIngestionWidescreenModel.previousComparison?.hasPrevious"
                  class="rounded border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-cyan-200"
                >
                  {{ preIngestionWidescreenModel.previousComparison.summaryText }}
                </span>
              </div>

              <ul
                v-if="preIngestionWidescreenModel.warnings.length > 0"
                class="space-y-1 max-h-[82px] overflow-y-auto pr-1 text-[11px] leading-snug"
              >
                <li
                  v-for="(bullet, bIdx) in preIngestionWidescreenModel.warnings"
                  :key="`warn-${bIdx}`"
                  class="flex items-start gap-1.5"
                  :class="bullet.startsWith('⚠️') ? 'text-rose-300 font-semibold' : 'text-slate-200'"
                >
                  <span class="text-amber-400 font-bold shrink-0">•</span>
                  <span>{{ bullet }}</span>
                </li>
              </ul>
              <p
                v-else
                class="text-[11px] text-emerald-300 font-medium flex items-center gap-1.5"
              >
                <CheckCircle2 class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>Cobertura óptima: todas las columnas clave contienen datos para proyectar KPIs sin advertencias.</span>
              </p>
            </div>

            <!-- Derecha (col-span-7): Cobertura de Encabezados CSV (Comparativa A/B) -->
            <div class="col-span-12 lg:col-span-7 rounded-xl border border-slate-800 bg-slate-900/60 p-3 flex flex-col justify-center gap-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[11px] font-mono font-extrabold uppercase tracking-wider text-slate-200">
                  Cobertura de Encabezados CSV (Comparativa A/B)
                </span>
                <span class="text-[10px] font-mono text-slate-400 truncate max-w-[260px]" :title="pendingPreIngestionReview.fileName">
                  {{ pendingPreIngestionReview.fileName }}
                </span>
              </div>

              <!-- Línea 1: Detectadas (X) -->
              <div class="flex items-start gap-2">
                <span class="shrink-0 pt-0.5 text-[10px] font-mono font-bold text-emerald-400 min-w-[110px]">
                  Detectadas ({{ preIngestionWidescreenModel.detectedHeaders.length }})
                </span>
                <div class="flex flex-wrap gap-1 max-h-[42px] overflow-y-auto pr-1">
                  <span
                    v-for="(hdr, hIdx) in preIngestionWidescreenModel.detectedHeaders"
                    :key="`det-hdr-${hIdx}`"
                    class="inline-flex items-center rounded border border-emerald-500/25 bg-slate-950/90 px-1.5 py-0.5 text-[10px] font-mono text-slate-200 leading-none"
                  >
                    {{ hdr }}
                  </span>
                </div>
              </div>

              <!-- Línea 2: Faltantes del diccionario (Y) -->
              <div class="flex items-start gap-2">
                <span class="shrink-0 pt-0.5 text-[10px] font-mono font-bold text-rose-400 min-w-[170px]">
                  Faltantes del diccionario ({{ preIngestionWidescreenModel.missingCanonicalHeaders.length }})
                </span>
                <div
                  v-if="preIngestionWidescreenModel.missingCanonicalHeaders.length > 0"
                  class="flex flex-wrap gap-1 max-h-[42px] overflow-y-auto pr-1"
                >
                  <span
                    v-for="(missHdr, mIdx) in preIngestionWidescreenModel.missingCanonicalHeaders"
                    :key="`miss-hdr-${mIdx}`"
                    class="inline-flex items-center rounded border border-rose-500/25 bg-slate-950/90 px-1.5 py-0.5 text-[10px] font-mono text-rose-300/90 leading-none"
                  >
                    {{ missHdr }}
                  </span>
                </div>
                <span
                  v-else
                  class="inline-flex items-center rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-emerald-300 leading-none"
                >
                  0 faltantes ({{ preIngestionWidescreenModel.canonicalTotalCount }}/{{ preIngestionWidescreenModel.canonicalTotalCount }} cubiertas)
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- 4. PIE DE MODAL COMPACTO CON ACCIÓN PRIMARIA SIN DOBLE CHECK     -->
        <!-- ================================================================ -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-t border-slate-800 bg-[#0b101b] px-4 py-2.5 shrink-0">
          <p class="text-[11px] font-mono text-slate-300">
            El inventario completo de campos quedará persistido en el Sprint para comparativas A/B.
          </p>

          <div class="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              :disabled="isProcessingCsv || isSaving"
              class="cursor-pointer rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-200 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-white transition disabled:opacity-40"
              @click="cancelAndChooseAnotherCsv"
            >
              ✕ Cancelar / Elegir otro CSV
            </button>

            <button
              type="button"
              :disabled="isProcessingCsv || isSaving"
              class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#A3E635] px-5 py-2 text-xs sm:text-sm font-extrabold text-black shadow-[0_0_20px_rgba(163,230,53,0.35)] hover:bg-[#bef264] active:scale-95 transition disabled:opacity-50"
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
</template>
