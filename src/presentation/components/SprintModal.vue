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
import { ExternalLink, Link2 } from 'lucide-vue-next'
import {
  computeSprintExecutiveWeeklySummary,
  validateClickUpAuditUrl
} from '../../application/services/PortfolioWeeklyExecutiveService.js'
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
  ShieldAlert,
  Lock,
  ChevronDown,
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
  decompressFromFirestore
} from '../../infrastructure/compression/PayloadCompressionService.js'
import CsvSchemaBadge from './CsvSchemaBadge.vue'
import {
  formatCleanSprintTitle,
  resolveSprintIdentifierBadgeData,
  buildSprintIdentitySignature
} from '../../application/utils/sprintTitleFormatter.js'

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
  elevatedStack: {
    type: Boolean,
    default: false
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
  clickupUrl: '',
  name: '',
  status: 'planned',
  startDate: '',
  endDate: '',
  goal: ''
})

const dateError = ref('')
const nameError = ref('')
const clickupUrlError = ref('')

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
/** Indica si el permiso de carga cruzada fue precargado desde memoria/metadatos de este Sprint */
const isCrossSquadPermissionRemembered = ref(false)
/** Indica si el usuario desmarcó manualmente el permiso recordado para revocarlo */
const wasCrossSquadPermissionRevoked = ref(false)
/** Metadatos retenidos de carga cruzada en modo prueba para no contaminar áreas en usersStore */
const confirmedCrossSquadMeta = ref(null)

const CROSS_SQUAD_AUTH_STORAGE_KEY = 'epic_v1_cross_squad_permissions'

function buildCrossSquadAuthKey(projectId, sprintId) {
  const cleanProj = String(projectId || '').trim()
  const cleanSprint = String(sprintId || '').trim()
  if (!cleanProj || !cleanSprint) return ''
  return `${cleanProj}::${cleanSprint}`
}

function readCrossSquadAuthMap() {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(CROSS_SQUAD_AUTH_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeStoredCrossSquadPermission(projectId, sprintId, authorized) {
  const key = buildCrossSquadAuthKey(projectId, sprintId)
  if (!key || typeof localStorage === 'undefined') return
  try {
    const currentMap = readCrossSquadAuthMap()
    const nextMap = { ...currentMap, [key]: Boolean(authorized) }
    localStorage.setItem(CROSS_SQUAD_AUTH_STORAGE_KEY, JSON.stringify(nextMap))
  } catch {}
}

function hasRememberedCrossSquadPermission(projectId, sprintId, sprintMeta = null) {
  const key = buildCrossSquadAuthKey(projectId, sprintId)
  const map = readCrossSquadAuthMap()
  if (key && Object.prototype.hasOwnProperty.call(map, key)) {
    return map[key] === true
  }
  return sprintMeta?.crossSquadAuthorized === true
}

function handleCrossSquadOverrideChange() {
  if (!confirmCrossSquadOverride.value && !props.isNew && props.modelValue?.id) {
    const effectiveProjectId = props.productId || props.modelValue?.productId || ''
    const hadRemembered =
      isCrossSquadPermissionRemembered.value ||
      hasRememberedCrossSquadPermission(
        effectiveProjectId,
        props.modelValue.id,
        props.modelValue
      )
    if (hadRemembered) {
      wasCrossSquadPermissionRevoked.value = true
      isCrossSquadPermissionRemembered.value = false
      writeStoredCrossSquadPermission(effectiveProjectId, props.modelValue.id, false)
    }
  } else if (confirmCrossSquadOverride.value) {
    wasCrossSquadPermissionRevoked.value = false
  }
}
/** Decisión explícita de Regla 7 ante tareas ausentes al actualizar un Sprint existente ('keep_previous' | 'remove_missing') */
const missingTasksDecision = ref('keep_previous')
/** Controla el desplegable de detalle de filas corruptas omitidas (Regla 5) en modal individual */
const showSingleCorruptRowsDetail = ref(false)

const squadMismatchInfo = computed(
  () => pendingPreIngestionReview.value?.audit?.squadDetection || null
)

const preIngestionOrphanEpicsAlert = computed(
  () => pendingPreIngestionReview.value?.audit?.orphanEpicsAlert || null
)

const hydratedOrphanEpicsAlert = computed(
  () => hydratedCsvBundle.value?.ingestionAudit?.orphanEpicsAlert || null
)

const isSingleCsvCorruptBlocked = computed(() =>
  Boolean(pendingPreIngestionReview.value?.audit?.isCorruptBlocked)
)

const isCrossSquadBlocked = computed(() =>
  Boolean(
    !isSingleCsvCorruptBlocked.value &&
      squadMismatchInfo.value?.hasMismatch &&
      !squadMismatchInfo.value?.isCustomPortfolioTarget &&
      squadMismatchInfo.value?.detectedSource === 'LOCATION_COLUMNS' &&
      !confirmCrossSquadOverride.value
  )
)

// Estado reactivo para Carga Múltiple en Lote (2 o más archivos CSV simultáneos)
const pendingBatchPreIngestion = ref([])
const expandedBatchItemUid = ref('')
const batchViewMode = ref('cards') // 'cards' | 'matrix'
const confirmBatchCrossSquadOverride = ref(false)
const isProcessingBatchCsv = ref(false)
const batchProgressIndex = ref(0)
const batchGlobalError = ref('')

const BATCH_COMPARISON_SCHEMA_SECTIONS = Object.freeze([
  {
    id: 'identity',
    title: '1. Identidad y Clasificación',
    fields: [
      { key: 'taskId', label: 'Task ID' },
      { key: 'taskName', label: 'Task Name' },
      { key: 'taskType', label: 'Task Type / Type' },
      { key: 'priority', label: 'Priority' }
    ]
  },
  {
    id: 'agile-structure',
    title: '2. Estructura y Contexto Ágil',
    fields: [
      { key: 'sprints', label: 'Sprints' },
      { key: 'parentId', label: 'Parent ID' },
      { key: 'tags', label: 'Tags / Etiquetas' }
    ]
  },
  {
    id: 'governance',
    title: '3. Ejecución y Gobernanza',
    fields: [
      { key: 'status', label: 'Status' },
      { key: 'assignee', label: 'Assignee (Desarrolladores)' },
      { key: 'complexity', label: 'Complejidad' },
      { key: 'mrApprover', label: 'Aprobador MR' }
    ]
  },
  {
    id: 'timeline',
    title: '4. Cronograma y Trazabilidad',
    fields: [
      { key: 'startDate', label: 'Start Date' },
      { key: 'devEndDate', label: 'Fecha de Fin (DES)' },
      { key: 'dateCreated', label: 'Date Created' },
      { key: 'dateClosed', label: 'Date Closed' }
    ]
  }
])

function getBatchItemFieldCell(item, fieldKey) {
  if (!item?.diagnosticModel?.categories) {
    return {
      dotClass: 'bg-rose-500',
      badgeText: 'No incluida',
      badgeClass: 'text-rose-400 font-semibold',
      subText: '',
      softPills: []
    }
  }
  for (const cat of item.diagnosticModel.categories) {
    const found = (cat.rows || []).find((r) => r.key === fieldKey)
    if (found) return found
  }
  return {
    dotClass: 'bg-rose-500',
    badgeText: 'No incluida',
    badgeClass: 'text-rose-400 font-semibold',
    subText: '',
    softPills: []
  }
}

const batchCorruptItems = computed(() =>
  pendingBatchPreIngestion.value.filter((item) => item.isCorruptBlocked)
)

const batchHealthyItems = computed(() =>
  pendingBatchPreIngestion.value.filter((item) => !item.isCorruptBlocked)
)

const batchMismatchedItems = computed(() =>
  pendingBatchPreIngestion.value.filter((item) => !item.isCorruptBlocked && item.hasSquadMismatch)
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

const isBatchCorruptBlocked = computed(() => batchCorruptItems.value.length > 0)

const isBatchCrossSquadBlocked = computed(() =>
  Boolean(batchMismatchedItems.value.length > 0 && !confirmBatchCrossSquadOverride.value)
)

function toggleBatchItemAccordion(uid) {
  if (!uid) return
  expandedBatchItemUid.value = expandedBatchItemUid.value === uid ? '' : uid
}

/**
 * Elimina en 1 solo clic todos los archivos corruptos del lote dejando listos los archivos sanos en verde.
 */
function removeAllCorruptBatchItems() {
  if (isProcessingBatchCsv.value) return
  closeAllNestedOverlays()
  pendingBatchPreIngestion.value = pendingBatchPreIngestion.value.filter(
    (item) => !item.isCorruptBlocked
  )
  expandedBatchItemUid.value = ''
  batchGlobalError.value = ''
  if (pendingBatchPreIngestion.value.length === 0) {
    cancelBatchCsv()
  }
}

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

    // Respaldo regex directo sobre el texto crudo (incluso si Excel aplastó las columnas en 1 solo campo)
    if (typeof rawCsvText === 'string' && rawCsvText.length > 0) {
      const inlineSprintMatch = rawCsvText.match(
        /\[\s*(Sprint\s*#?\s*\d+[^\[\]\r\n]{0,45}?\(\s*\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\s*(?:[-–—]|al?)\s*\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\s*\))\s*\]/i
      )
      if (inlineSprintMatch && inlineSprintMatch[1]) {
        return `[${inlineSprintMatch[1].trim()}]`
      }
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
 * Mantiene el título limpio del Sprint sin agregar números "(2)" cuando se cargan
 * las dos vistas CSV del mismo Sprint (Todas las Columnas vs Solo Columnas Visibles).
 * Si se cargan múltiples cortes con exactamente el mismo esquema y conteo de campos,
 * desambigua con un código identificador alfanumérico en lugar de números.
 */
function ensureUniqueSprintCandidate(baseCandidate) {
  return formatCleanSprintTitle(baseCandidate, false)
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
  exportType = '',
  audit = null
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
    exportModeSuffix,
    {
      areaName: projectName,
      exportType,
      audit,
      columnCount: audit?.rawColumnCount || 0
    }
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
  expandedBatchItemUid.value = ''
  confirmBatchCrossSquadOverride.value = false
  isProcessingBatchCsv.value = false
  batchProgressIndex.value = 0
  batchGlobalError.value = ''
  confirmCrossSquadOverride.value = false
  isCrossSquadPermissionRemembered.value = false
  wasCrossSquadPermissionRevoked.value = false
  confirmedCrossSquadMeta.value = null
  missingTasksDecision.value = 'keep_previous'
  showSingleCorruptRowsDetail.value = false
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
      expandedBatchItemUid.value = ''
      confirmBatchCrossSquadOverride.value = false
      isProcessingBatchCsv.value = false
      batchProgressIndex.value = 0
      batchGlobalError.value = ''
      confirmCrossSquadOverride.value = false
      isCrossSquadPermissionRemembered.value = false
      wasCrossSquadPermissionRevoked.value = false
      confirmedCrossSquadMeta.value = null
      missingTasksDecision.value = 'keep_previous'
      showSingleCorruptRowsDetail.value = false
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
      clickupUrlError.value = ''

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
        goal: src.goal || src.description || '',
        clickupUrl: src.clickupUrl || ''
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
 * Construye el modelo diagnóstico de 4 categorías y cobertura operativa desde un objeto `ingestionAudit`.
 * Se reutiliza tanto en el Modal Individual Widescreen como dentro del Acordeón Inteligente del Modal de Lote.
 *
 * @param {Object|null} audit
 * @returns {Object|null}
 */
function buildPreIngestionDiagnosticModel(audit) {
  if (!audit) return null

  const isCorruptBlocked = Boolean(audit.isCorruptBlocked)
  const corruptionReport = audit.corruptionReport || null
  const corruptRowsPurged = audit.corruptRowsPurged || {
    count: 0,
    lineNumbers: [],
    items: []
  }
  const duplicateTaskIdsConsolidated = audit.duplicateTaskIdsConsolidated || {
    count: 0,
    taskIds: [],
    items: []
  }

  const isAllColumns = audit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
  const validRows = isCorruptBlocked ? 0 : Number(audit.validRowCount || 0)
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
    } else if (!isCorruptBlocked) {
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
    const filled = isCorruptBlocked ? 0 : Number(f?.filledCount || 0)
    const total = Number(f?.totalRows ?? (isCorruptBlocked ? rawRows : validRows))

    if (isCorruptBlocked) {
      const isMissing = state === COLUMN_AUDIT_STATES.MISSING
      return {
        key,
        label: f?.label || fallbackLabel,
        dotClass: 'bg-rose-500',
        badgeText: isMissing ? 'No incluida' : `0/${rawRows}`,
        badgeClass: 'text-rose-400 font-semibold',
        subText: isMissing ? 'Ausente en estructura CSV' : 'Bloqueado por corrupción CSV',
        softPills: []
      }
    }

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
  const explicitCount = isCorruptBlocked ? 0 : Number(audit.breakdown?.explicitTypeCount || 0)
  const heuristicCount = isCorruptBlocked ? 0 : Number(audit.breakdown?.heuristicTypeCount || 0)
  const taskTypeSubText = isCorruptBlocked
    ? 'Heurística desactivada en archivo corrupto'
    : `${explicitCount} explícitos · ${heuristicCount} heurística`

  const rawPriorities = Array.isArray(audit.prioritySummary)
    ? audit.prioritySummary
    : (fieldMap.get('priority')?.chips || []).map((c) => ({
        code: String(c.label || '')
          .replace(/\s*\(\d+\)\s*$/, '')
          .trim()
          .toUpperCase(),
        count: null
      }))

  const prioritySoftPills = isCorruptBlocked
    ? []
    : rawPriorities.map((p) => {
        const code = String(p.code || '').toUpperCase()
        return p.count ? `${code} (${p.count})` : code
      })

  // Columna 2: Parent ID (línea limpia + nunca rojo si el árbol se resolvió por estructura) & Tags (pastillas suaves máx 3 + +N)
  const epicsCount = isCorruptBlocked ? 0 : Number(audit.hierarchySummary?.epicsCount || 0)
  const parentsCount = isCorruptBlocked ? 0 : Number(audit.hierarchySummary?.parentTasksCount || 0)
  const subtasksCount = isCorruptBlocked ? 0 : Number(audit.hierarchySummary?.subtasksCount || 0)
  const parentField = fieldMap.get('parentId')
  const hasStructuralTree = !isCorruptBlocked && epicsCount + parentsCount + subtasksCount > 0

  let parentCustomOverride = null
  if (!isCorruptBlocked && parentField?.state !== COLUMN_AUDIT_STATES.WITH_DATA && hasStructuralTree) {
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
  const tagsSoftPills = isCorruptBlocked ? [] : [...versionsList, ...platformsList]

  // Columna 3: Status (línea limpia) & Assignee (pastillas suaves máx 3 + +N) & Aprobador MR
  const uniqueStatuses = isCorruptBlocked
    ? 0
    : Number(
        audit.statusSummary?.uniqueCount ||
          (Number(fieldMap.get('status')?.filledCount || 0) > 0 ? 1 : 0)
      )
  const unmappedStatuses = isCorruptBlocked ? 0 : Number(audit.statusSummary?.unmappedCount || 0)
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
  const assigneeSoftPills = isCorruptBlocked
    ? []
    : devNames.map((name) => formatCompactDevChip(name))
  const assigneeSubText =
    !isCorruptBlocked && devNames.length === 0 && unassignedCount > 0
      ? `${unassignedCount} entregables sin asignar`
      : ''

  const mrChipsRaw = fieldMap.get('mrApprover')?.chips || []
  const mrSubText = isCorruptBlocked ? '' : mrChipsRaw[0]?.label || ''

  const allWarnings = Array.isArray(audit.preIngestionBullets)
    ? audit.preIngestionBullets
    : []
  const visibleWarnings = allWarnings.slice(0, 4)
  const hiddenWarningsCount = Math.max(0, allWarnings.length - visibleWarnings.length)

  return {
    isCorruptBlocked,
    corruptionReport,
    corruptRowsPurged,
    duplicateTaskIdsConsolidated,
    orphanEpicsAlert: isCorruptBlocked ? null : audit.orphanEpicsAlert || null,
    isAllColumns,
    formatBadgeLabel: isCorruptBlocked
      ? corruptionReport?.pillLabel || '🔴 Archivo Corrupto'
      : isAllColumns
        ? 'TODAS LAS COLUMNAS'
        : 'SOLO COLUMNAS VISIBLES',
    rawColumnCount,
    includedOperationalCount,
    totalOperationalCount,
    missingOperationalFields,
    kpis: isCorruptBlocked
      ? [
          {
            label: 'Tareas Válidas',
            value: `0/${rawRows}`,
            accentClass: 'text-rose-400'
          },
          {
            label: 'Bugs',
            value: '0',
            accentClass: 'text-slate-600'
          },
          {
            label: 'HUs / Tareas',
            value: '0',
            accentClass: 'text-slate-600'
          },
          {
            label: 'Épicas',
            value: '0',
            accentClass: 'text-slate-600'
          }
        ]
      : [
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
}

const preIngestionWidescreenModel = computed(() =>
  buildPreIngestionDiagnosticModel(pendingPreIngestionReview.value?.audit)
)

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
  isCrossSquadPermissionRemembered.value = false
  confirmedCrossSquadMeta.value = null
  missingTasksDecision.value = 'keep_previous'
  showSingleCorruptRowsDetail.value = false

  try {
    const rawCsvText = await file.text()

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

    const hasOfficialCrossSquadMismatch = Boolean(
      !audit?.isCorruptBlocked &&
        audit?.squadDetection?.hasMismatch &&
        !audit?.squadDetection?.isCustomPortfolioTarget
    )
    const effectiveProjectId = String(
      props.productId || props.modelValue?.productId || ''
    ).trim()
    const existingSprintId = !props.isNew
      ? String(props.modelValue?.id || '').trim()
      : ''

    if (
      hasOfficialCrossSquadMismatch &&
      !props.isNew &&
      existingSprintId &&
      hasRememberedCrossSquadPermission(
        effectiveProjectId,
        existingSprintId,
        props.modelValue
      )
    ) {
      confirmCrossSquadOverride.value = true
      isCrossSquadPermissionRemembered.value = true
      wasCrossSquadPermissionRevoked.value = false
    }

    // Autodetectar Nombre Completo del Sprint y fechas desde columna 'Sprints' (#26) o archivo CSV (incluso si está bloqueado)
    const exactSprintsColumnString = extractExactSprintsColumnString(
      rawCsvText,
      audit?.detectedSprintName
    )
    const parsedMeta = parseClickUpSprintMetadata(exactSprintsColumnString, file.name)
    const exportShortSuffix =
      audit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
        ? 'TODAS LAS COLUMNAS'
        : 'SOLO COLUMNAS VISIBLES'

    // Si el CSV pertenece explícitamente por ruta a otra escuadra fija oficial, usar ese Squad; en proyectos personalizados conservar siempre props.projectName
    const effectiveAreaForNaming =
      audit.squadDetection?.hasMismatch &&
      !audit.squadDetection?.isCustomPortfolioTarget &&
      audit.squadDetection?.detectedSource === 'LOCATION_COLUMNS' &&
      audit.squadDetection?.detectedSquadName
        ? audit.squadDetection.detectedSquadName
        : props.projectName

    const currentTypedName = formData.value.name.trim()
    const hasManualNewName =
      props.isNew &&
      Boolean(currentTypedName) &&
      (!fallbackCsvSprintName.value || currentTypedName !== fallbackCsvSprintName.value)

    let resolvedModalName = ''
    let originLabel = ''

    if (hasManualNewName && !audit.squadDetection?.hasMismatch && !audit?.isCorruptBlocked) {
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
        exportShortSuffix,
        {
          areaName: effectiveAreaForNaming,
          exportType: audit.exportType,
          audit,
          columnCount: audit?.rawColumnCount || 0
        }
      )
      originLabel = audit?.isCorruptBlocked
        ? 'Archivo bloqueado por corrupción estructural'
        : "Homologado desde columna 'Sprints'"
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
        audit.exportType,
        audit
      )
      originLabel = audit?.isCorruptBlocked
        ? 'Archivo bloqueado por corrupción estructural'
        : 'Homologado desde el archivo CSV'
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
  isCrossSquadPermissionRemembered.value = false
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
    staged.audit?.isCorruptBlocked ||
    isSingleCsvCorruptBlocked.value ||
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

  const {
    rawCsvText,
    fileName,
    previousRows,
    audit: preAudit,
    parsedMeta
  } = staged
  const csvTextForWorker = rawCsvText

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

    // REGLA 7: Aplicar decisión explícita del usuario sobre las tareas ausentes en el nuevo CSV
    let effectivePreviousRows = previousRows
    let explicitlyRemovedTasksCount = 0
    if (
      isMidSprintFridayUpdate &&
      missingTasksDecision.value === 'remove_missing' &&
      Array.isArray(preAudit?.previousComparison?.missingPreviousTasks) &&
      preAudit.previousComparison.missingPreviousTasks.length > 0
    ) {
      const missingIdsSet = new Set(
        preAudit.previousComparison.missingPreviousTasks
          .map((t) => String(t?.taskId || '').trim().toLowerCase())
          .filter(Boolean)
      )
      effectivePreviousRows = previousRows.filter((r) => {
        const tid = String(r?.['Task ID'] ?? r?.task_id ?? r?.id ?? '')
          .replace(/^#+/, '')
          .trim()
          .toLowerCase()
        if (tid && missingIdsSet.has(tid)) {
          explicitlyRemovedTasksCount += 1
          return false
        }
        return true
      })
    }

    const workerResult = isMidSprintFridayUpdate
      ? await schemaStore.updateActiveSprintCsvMidSprint(targetId, csvTextForWorker, {
          sprintName: cleanChosenName,
          squadId: props.productId || props.projectName,
          squadName: props.projectName,
          productId: props.productId,
          previousRows: effectivePreviousRows,
          removeMissingPreviousTasks: missingTasksDecision.value === 'remove_missing',
          fileName
        })
      : await schemaStore.ingestCsvForSprintCreation(csvTextForWorker, {
          sprintId: targetId,
          sprintName: cleanChosenName,
          activeSprintHint:
            preAudit?.detectedSprintName ||
            staged.exactSprintsColumnString ||
            cleanChosenName,
          squadId: props.productId || props.projectName,
          squadName: props.projectName,
          productId: props.productId,
          previousRows: effectivePreviousRows,
          fileName
        })

    if (!workerResult || Number(workerResult.rowCount) === 0) {
      schemaStore.clearSchemaContext(targetId)
      throw new Error('No se encontraron filas de tareas válidas en el archivo CSV.')
    }

    const effectiveAudit = workerResult.ingestionAudit || preAudit || null
    const mergedReconciliationAudit = workerResult.reconciliationAudit
      ? {
          ...workerResult.reconciliationAudit,
          removedTasksCount:
            explicitlyRemovedTasksCount ||
            Number(workerResult.reconciliationAudit.removedTasksCount || 0)
        }
      : null
    hydratedCsvBundle.value = {
      ...workerResult,
      reconciliationAudit: mergedReconciliationAudit,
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

      const audit = analyzeCsvPreIngestion(rawCsvText, {
        fileName: file.name,
        previousRows: [],
        existingUsers: existingUsersList,
        knownSquads,
        currentSquadId: props.productId,
        currentSquadName: props.projectName
      })

      const isCorruptBlocked = Boolean(audit?.isCorruptBlocked)
      const diagnosticModel = buildPreIngestionDiagnosticModel(audit)

      // Extraer siempre nombre completo y fechas del Sprint (incluso en archivos corruptos para identificar qué Sprint falló)
      const exactSprintsColumnString = extractExactSprintsColumnString(
        rawCsvText,
        audit.detectedSprintName
      )
      const parsedMeta = parseClickUpSprintMetadata(exactSprintsColumnString, file.name)
      const isAllColumns = audit.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
      const exportShortSuffix = isAllColumns
        ? 'TODAS LAS COLUMNAS'
        : 'SOLO COLUMNAS VISIBLES'

      const hasSquadMismatch = Boolean(
        !isCorruptBlocked &&
          audit.squadDetection?.hasMismatch &&
          !audit.squadDetection?.isCustomPortfolioTarget &&
          audit.squadDetection?.detectedSource === 'LOCATION_COLUMNS'
      )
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
        exportShortSuffix,
        {
          areaName: effectiveAreaForNaming,
          exportType: audit.exportType,
          audit,
          columnCount: audit?.rawColumnCount || 0
        }
      )
      if (!isCorruptBlocked) {
        virtualExistingSprints.push({
          id: `temp-${idx}`,
          name: uniqueBatchName,
          csvExportType: audit.exportType,
          csvColumnCount: Number(audit.rawColumnCount || audit.detectedHeaders?.length || 0)
        })
      }

      const assigneeDiagRow =
        diagnosticModel?.categories?.[2]?.rows?.find((r) => r.key === 'assignee') || null
      const statusDiagRow =
        diagnosticModel?.categories?.[2]?.rows?.find((r) => r.key === 'status') || null
      const parentDiagRow =
        diagnosticModel?.categories?.[1]?.rows?.find((r) => r.key === 'parentId') || null

      batchItems.push({
        uid: `batch-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        draftSprintId: `sprint-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        fileName: file.name,
        rawCsvText,
        audit,
        diagnosticModel,
        isCorruptBlocked,
        corruptionReport: audit?.corruptionReport || null,
        corruptRowsPurged: audit?.corruptRowsPurged || { count: 0, lineNumbers: [], items: [] },
        duplicateTaskIdsConsolidated: audit?.duplicateTaskIdsConsolidated || {
          count: 0,
          taskIds: [],
          items: []
        },
        developerPills: isCorruptBlocked ? [] : assigneeDiagRow?.softPills || [],
        statusSubText: isCorruptBlocked ? '' : statusDiagRow?.subText || '',
        hierarchySubText: isCorruptBlocked ? '' : parentDiagRow?.subText || '',
        missingOperationalFields: isCorruptBlocked
          ? []
          : diagnosticModel?.missingOperationalFields || [],
        parsedMeta,
        nestedLevelAudit: isCorruptBlocked ? null : audit?.nestedLevelAudit || null,
        orphanEpicsAlert: isCorruptBlocked ? null : audit?.orphanEpicsAlert || null,
        exactSprintsColumnString,
        sprintName: uniqueBatchName,
        detectedRawSprintName: canonicalTitle,
        nameError: '',
        isAllColumns,
        formatBadgeLabel: isCorruptBlocked
          ? audit?.corruptionReport?.pillLabel || '🔴 Archivo Corrupto'
          : exportShortSuffix,
        rawColumnCount: Number(audit.rawColumnCount || audit.detectedHeaders?.length || 0),
        validRows: isCorruptBlocked ? 0 : Number(audit.validRowCount || 0),
        rawRows: Number(audit.rawRowCount || 0),
        husAndTasksCount: isCorruptBlocked ? 0 : Number(audit.breakdown?.husAndTasksCount ?? 0),
        bugsCount: isCorruptBlocked ? 0 : Number(audit.breakdown?.bugsCount ?? 0),
        epicsCount: isCorruptBlocked ? 0 : Number(audit.breakdown?.epicsCount ?? 0),
        startIso: parsedMeta?.startIso || formData.value.startDate || todayIso.value,
        endIso: parsedMeta?.endIso || formData.value.endDate || defaultEndIso,
        hasSquadMismatch,
        detectedSquadName: audit.squadDetection?.detectedSquadName || '',
        detectedSquadId: audit.squadDetection?.detectedSquadId || ''
      })
    }

    pendingBatchPreIngestion.value = batchItems
    batchViewMode.value = 'cards'
    expandedBatchItemUid.value = ''
  } catch (err) {
    pendingBatchPreIngestion.value = []
    batchViewMode.value = 'cards'
    expandedBatchItemUid.value = ''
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
  const wasExpanded = expandedBatchItemUid.value === uid
  pendingBatchPreIngestion.value = pendingBatchPreIngestion.value.filter(
    (item) => item.uid !== uid
  )
  batchGlobalError.value = ''
  if (pendingBatchPreIngestion.value.length === 0) {
    cancelBatchCsv()
    return
  }
  if (wasExpanded) {
    const nextCorrupt = pendingBatchPreIngestion.value.find((item) => item.isCorruptBlocked)
    expandedBatchItemUid.value = nextCorrupt ? nextCorrupt.uid : ''
  }
}

function cancelBatchCsv() {
  if (isProcessingBatchCsv.value) return
  closeAllNestedOverlays()
  pendingBatchPreIngestion.value = []
  batchViewMode.value = 'cards'
  expandedBatchItemUid.value = ''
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
    isBatchCorruptBlocked.value ||
    isBatchCrossSquadBlocked.value
  ) {
    return
  }

  batchGlobalError.value = ''
  let hasValidationErr = false

  for (const item of items) {
    item.nameError = ''
    const clean = stripSprintBrackets(item.sprintName)
    item.sprintName = clean
    if (!clean) {
      item.nameError = 'El nombre del Sprint es obligatorio.'
      hasValidationErr = true
    }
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
          activeSprintHint:
            item.audit?.detectedSprintName ||
            item.exactSprintsColumnString ||
            item.sprintName,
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
            exportType: effectiveAudit?.exportType || '',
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

      const batchItemCrossSquadAuthorized = Boolean(
        item.hasSquadMismatch && confirmBatchCrossSquadOverride.value
      )
      if (batchItemCrossSquadAuthorized) {
        writeStoredCrossSquadPermission(
          props.productId || props.modelValue?.productId,
          item.draftSprintId,
          true
        )
      }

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
        clickupUrl: validateClickUpAuditUrl(formData.value.clickupUrl).normalizedUrl || '',
        executiveWeeklySummary: computeSprintExecutiveWeeklySummary({
          sprint: {
            id: item.draftSprintId,
            name: item.sprintName,
            hasCsvDataset: true,
            csvExportType: effectiveAudit?.exportType || '',
            csvColumnCount: Number(effectiveAudit?.rawColumnCount || 0)
          },
          rows: Array.isArray(workerResult.prunedRows) ? workerResult.prunedRows : null,
          audit: effectiveAudit
        }),
        csvExportType: effectiveAudit?.exportType || '',
        exportType: effectiveAudit?.exportType || '',
        csvColumnCount: Number(effectiveAudit?.rawColumnCount || 0),
        ingestionAuditSummary: auditSummaryPayload,
        rowCount: Number(workerResult.rowCount) || 0,
        compressedDatasetBase64: workerResult.compression?.firestorePayloadBase64 || null,
        csvTelemetry: workerResult.compression?.firestoreTelemetry || null,
        lastCsvUpdatedAt: workerResult.processedAt || new Date().toISOString(),
        lastReconciliationSummary: null,
        prunedRows: Array.isArray(workerResult.prunedRows) ? workerResult.prunedRows : null,
        isCrossSquadOverride: Boolean(item.hasSquadMismatch),
        ...(batchItemCrossSquadAuthorized ? { crossSquadAuthorized: true } : {}),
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
  isCrossSquadPermissionRemembered.value = false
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

  const urlValidation = validateClickUpAuditUrl(formData.value.clickupUrl)
  if (!urlValidation.valid) {
    clickupUrlError.value = urlValidation.error
    return
  }
  clickupUrlError.value = ''

  const csvBundleForCheck = hydratedCsvBundle.value
  const hasCsvForCheck = Boolean(
    (csvBundleForCheck && Number(csvBundleForCheck.rowCount) > 0) ||
      props.modelValue?.hasCsvDataset
  )

  if (!hasCsvForCheck) {
    const candidateSig = buildSprintIdentitySignature({
      sprint: props.modelValue,
      name: cleanName
    })
    const isDuplicate = (props.existingSprints || []).some((s) => {
      if (!props.isNew && s.id === props.modelValue?.id) return false
      return !s.hasCsvDataset && buildSprintIdentitySignature({ sprint: s }) === candidateSig
    })

    if (isDuplicate) {
      nameError.value = `Ya existe un sprint manual con el nombre «${cleanName}» en este proyecto.`
      return
    }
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
    : props.modelValue?.hasCsvDataset
      ? Number(props.modelValue?.progress || 0)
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
  }

  const auditSummaryPayload = effectiveAudit
    ? {
        exportType: effectiveAudit?.exportType || '',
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

  const effectiveProjectId = String(
    props.productId || props.modelValue?.productId || ''
  ).trim()
  const isAuthorizedInThisSave = Boolean(
    confirmedCrossSquadMeta.value?.isCrossSquadOverride
  )
  const previouslyAuthorized =
    !props.isNew &&
    Boolean(targetSprintId) &&
    hasRememberedCrossSquadPermission(
      effectiveProjectId,
      targetSprintId,
      props.modelValue
    )

  let resolvedCrossSquadAuthorized
  if (isAuthorizedInThisSave) {
    resolvedCrossSquadAuthorized = true
    writeStoredCrossSquadPermission(effectiveProjectId, targetSprintId, true)
  } else if (wasCrossSquadPermissionRevoked.value) {
    resolvedCrossSquadAuthorized = false
    writeStoredCrossSquadPermission(effectiveProjectId, targetSprintId, false)
  } else if (previouslyAuthorized) {
    resolvedCrossSquadAuthorized = true
    writeStoredCrossSquadPermission(effectiveProjectId, targetSprintId, true)
  } else if (typeof props.modelValue?.crossSquadAuthorized === 'boolean') {
    resolvedCrossSquadAuthorized = props.modelValue.crossSquadAuthorized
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
    clickupUrl: urlValidation.normalizedUrl || '',
    executiveWeeklySummary: hasCsv
      ? computeSprintExecutiveWeeklySummary({
          sprint: {
            ...props.modelValue,
            id: targetSprintId,
            name: cleanName,
            progress: computedProgress,
            hasCsvDataset: true,
            csvExportType: effectiveAudit?.exportType || props.modelValue?.csvExportType || '',
            csvColumnCount: effectiveAudit
              ? Number(effectiveAudit.rawColumnCount || 0)
              : Number(props.modelValue?.csvColumnCount || 0)
          },
          rows: Array.isArray(csvBundle?.prunedRows) ? csvBundle.prunedRows : null,
          audit: effectiveAudit
        })
      : props.modelValue?.executiveWeeklySummary || undefined,
    detectedSprintName: hasCsv
      ? detectedClickUpSprintName.value
      : props.modelValue?.detectedSprintName || '',
    csvExportType: effectiveAudit?.exportType || props.modelValue?.csvExportType || '',
    exportType: effectiveAudit?.exportType || props.modelValue?.csvExportType || '',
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
      ? `Corte actualizado: ${Number(csvBundle.reconciliationAudit.statusChangedCount || 0)} tareas cambiaron de estado, ${Number(csvBundle.reconciliationAudit.newTasksAddedCount || 0)} tareas nuevas agregadas${Number(csvBundle.reconciliationAudit.removedTasksCount || 0) > 0 ? `, ${Number(csvBundle.reconciliationAudit.removedTasksCount)} tareas ausentes eliminadas` : ' (metadatos previos preservados)'}`
      : props.modelValue?.lastReconciliationSummary || null,
    prunedRows: hasCsv && Array.isArray(csvBundle.prunedRows) ? csvBundle.prunedRows : null,
    isCrossSquadOverride: Boolean(confirmedCrossSquadMeta.value?.isCrossSquadOverride),
    ...(typeof resolvedCrossSquadAuthorized === 'boolean'
      ? { crossSquadAuthorized: resolvedCrossSquadAuthorized }
      : {}),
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
      class="fixed inset-0 flex items-center justify-center p-4 sm:p-6 overflow-y-auto bg-black/80 backdrop-blur-md animate-fade-in"
      :class="elevatedStack ? 'z-[160]' : 'z-50'"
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

              <!-- Alerta Amarilla Preventiva (No Bloqueante): Épicas solas sin HU ni tareas hijas -->
              <div
                v-if="hydratedOrphanEpicsAlert?.hasOrphanEpics"
                class="rounded-xl border border-amber-400/60 bg-amber-500/12 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-100"
                role="status"
              >
                <AlertTriangle class="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                <span class="leading-relaxed font-medium">
                  {{ hydratedOrphanEpicsAlert.message }}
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
              id="sprint-config-goal"
              name="sprintGoal"
              v-model="formData.goal"
              rows="2"
              placeholder="Describe el alcance y valor que entregará este sprint..."
              class="w-full rounded-xl border border-white/15 bg-[#090b10] p-3 text-xs text-white placeholder-slate-400 transition focus:border-[#A3E635]/60 focus:outline-none focus:ring-1 focus:ring-[#A3E635]/30"
            />
          </div>

          <!-- Enlace Opcional al Tablero del Sprint -->
          <div>
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <label
                for="sprint-config-clickup-url"
                class="flex items-center gap-1.5 text-xs font-bold text-slate-200 uppercase tracking-wider"
              >
                <Link2 class="h-3.5 w-3.5 text-[#22D3EE]" />
                <span>Enlace al Tablero <span class="text-slate-400 font-normal normal-case">(Opcional)</span></span>
              </label>
              <a
                v-if="validateClickUpAuditUrl(formData.clickupUrl).valid && validateClickUpAuditUrl(formData.clickupUrl).normalizedUrl"
                :href="validateClickUpAuditUrl(formData.clickupUrl).normalizedUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-[11px] font-semibold text-[#22D3EE] hover:underline"
              >
                <span>Abrir tablero</span>
                <ExternalLink class="h-3 w-3" />
              </a>
            </div>
            <input
              id="sprint-config-clickup-url"
              name="clickupUrl"
              v-model="formData.clickupUrl"
              type="url"
              placeholder="https://app.clickup.com/..."
              class="w-full rounded-xl border bg-[#090b10] px-3.5 py-2.5 text-xs text-white placeholder-slate-400 transition focus:outline-none focus:ring-1 font-mono"
              :class="
                clickupUrlError
                  ? 'border-[#FF2E54]/70 focus:border-[#FF2E54] focus:ring-[#FF2E54]/30'
                  : 'border-white/15 focus:border-[#22D3EE]/70 focus:ring-[#22D3EE]/30'
              "
              @input="clickupUrlError = ''"
            />
            <p v-if="clickupUrlError" class="mt-1 text-[11px] font-semibold text-[#FF2E54]">
              {{ clickupUrlError }}
            </p>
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
      class="fixed inset-0 flex items-center justify-center p-3 xl:p-5 bg-black/85 backdrop-blur-md animate-fade-in"
      :class="elevatedStack ? 'z-[175]' : 'z-[65]'"
      @mousedown.self="cancelStagedCsv"
    >
      <div
        class="relative w-[96vw] max-w-[1660px] min-h-[80vh] max-h-[94vh] p-5 xl:p-7 flex flex-col justify-between gap-4 rounded-2xl overflow-y-auto border bg-[#090d16] shadow-[0_0_80px_rgba(0,0,0,0.95)] text-white"
        :class="
          preIngestionWidescreenModel.isCorruptBlocked
            ? 'border-2 border-rose-500/85 shadow-[0_0_80px_rgba(244,63,94,0.28)]'
            : 'border-slate-800'
        "
        role="dialog"
        aria-modal="true"
      >
        <!-- ================================================================ -->
        <!-- 1. CABECERA SUPERIOR AMPLIA Y ORDENADA (`grid-cols-12 gap-6`)    -->
        <!-- ================================================================ -->
        <div class="grid grid-cols-12 items-center gap-6 shrink-0">
          <!-- Izquierda (col-span-6): Título, Badges legibles, Fechas e Input Amplio de Sprint -->
          <div class="col-span-12 lg:col-span-6 space-y-3 min-w-0">
            <div class="flex items-center gap-2.5 flex-wrap">
              <h3 class="inline-flex items-center gap-2.5 text-xl xl:text-2xl font-bold text-white tracking-tight">
                <span
                  v-if="preIngestionWidescreenModel.isCorruptBlocked"
                  class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-500/80 bg-rose-500/20 text-rose-400 font-mono text-sm font-black shadow-[0_0_14px_rgba(244,63,94,0.35)]"
                >
                  ✕
                </span>
                <ShieldCheck v-else class="h-6 w-6 shrink-0 text-[#22D3EE]" />
                <span>Validador Pre-Ingesta CSV</span>
              </h3>

              <span class="rounded-lg border border-[#A3E635]/40 bg-[#A3E635]/15 text-sm px-3 py-1 font-semibold text-[#A3E635]">
                {{ projectName }}
              </span>

              <!-- Pill Rojo Carmesí con la causa exacta cuando el archivo está corrupto -->
              <span
                v-if="preIngestionWidescreenModel.isCorruptBlocked"
                class="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/80 bg-rose-500/20 px-3 py-1 text-xs font-mono font-bold text-rose-200 shadow-[0_0_16px_rgba(244,63,94,0.3)]"
              >
                <span>{{ preIngestionWidescreenModel.corruptionReport?.pillLabel || '🔴 Archivo CSV Corrupto' }}</span>
                <span class="text-rose-300/80">· {{ preIngestionWidescreenModel.rawColumnCount }} campos</span>
              </span>

              <CsvSchemaBadge
                v-else
                :export-type="preIngestionWidescreenModel.isAllColumns ? 'all_columns' : 'visible_columns'"
                :column-count="preIngestionWidescreenModel.rawColumnCount"
              />

              <!-- Pastilla Ámbar Desplegable: Purga Quirúrgica de Filas Corruptas (Regla 5) -->
              <button
                v-if="!preIngestionWidescreenModel.isCorruptBlocked && preIngestionWidescreenModel.corruptRowsPurged?.count > 0"
                type="button"
                class="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-amber-400/55 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1 text-xs font-semibold text-amber-200 transition"
                @click="showSingleCorruptRowsDetail = !showSingleCorruptRowsDetail"
              >
                <span>
                  ⚠ {{ preIngestionWidescreenModel.corruptRowsPurged.count }}
                  {{ preIngestionWidescreenModel.corruptRowsPurged.count === 1 ? 'fila corrupta omitida' : 'filas corruptas omitidas' }}
                  (líneas {{ preIngestionWidescreenModel.corruptRowsPurged.lineNumbers.slice(0, 4).map((n) => `#${n}`).join(', ') }}{{ preIngestionWidescreenModel.corruptRowsPurged.lineNumbers.length > 4 ? '…' : '' }})
                </span>
                <span class="text-[10px]">{{ showSingleCorruptRowsDetail ? '▴' : '▾' }}</span>
              </button>

              <!-- Pastilla Ámbar: Deduplicación de Task ID repetidos (Regla 6) -->
              <span
                v-if="!preIngestionWidescreenModel.isCorruptBlocked && preIngestionWidescreenModel.duplicateTaskIdsConsolidated?.count > 0"
                class="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200"
              >
                ⚠ {{ preIngestionWidescreenModel.duplicateTaskIdsConsolidated.count }} Task ID duplicados consolidados
              </span>

              <!-- Badge Informativo No Bloqueante: Anidado de otro nivel (2 zonas interactivas) -->
              <span
                v-if="!preIngestionWidescreenModel.isCorruptBlocked && pendingPreIngestionReview.nestedLevelAudit?.hasNestedRows"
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
                v-if="!preIngestionWidescreenModel.isCorruptBlocked && (pendingPreIngestionReview.stagedStartIso || pendingPreIngestionReview.stagedEndIso)"
                class="inline-flex items-center gap-1.5 text-sm text-slate-300 font-medium"
              >
                <Calendar class="h-4 w-4 text-[#A3E635]" />
                <span>
                  {{ formatToDisplay(pendingPreIngestionReview.stagedStartIso) }} — {{ formatToDisplay(pendingPreIngestionReview.stagedEndIso) }}
                </span>
              </span>
            </div>

            <!-- Campo de Nombre del Sprint Homologado (Solo Lectura / No Editable) + Badge Identificador -->
            <div class="space-y-1.5">
              <div class="flex items-center gap-3 flex-wrap sm:flex-nowrap">
                <label class="text-xs xl:text-sm font-semibold uppercase tracking-wider text-slate-300 shrink-0">
                  Nombre del Sprint
                </label>
                <div class="flex items-center gap-2 flex-1 min-w-0">
                  <input
                    :value="stagedSprintName"
                    type="text"
                    readonly
                    tabindex="-1"
                    class="flex-1 min-w-0 h-11 rounded-xl border bg-slate-950/90 px-4 text-base font-semibold text-white cursor-default select-all focus:outline-none"
                    :class="
                      preIngestionWidescreenModel.isCorruptBlocked
                        ? 'border-rose-500/60 text-rose-200/90'
                        : stagedNameError
                          ? 'border-rose-500'
                          : 'border-slate-700/90'
                    "
                  />
                  <span
                    v-if="!preIngestionWidescreenModel.isCorruptBlocked && resolveSprintIdentifierBadgeData({ sprintName: stagedSprintName, areaName: projectName, audit: pendingPreIngestionReview?.audit, exportType: preIngestionWidescreenModel.isAllColumns ? 'all_columns' : 'visible_columns', columnCount: preIngestionWidescreenModel.rawColumnCount })"
                    class="inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 font-mono text-xs font-bold tracking-wider uppercase shrink-0 select-none"
                    :class="
                      preIngestionWidescreenModel.isAllColumns
                        ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.15)]'
                        : 'border-indigo-400/50 bg-indigo-500/15 text-indigo-200 shadow-[0_0_12px_rgba(129,140,248,0.15)]'
                    "
                    title="Identificador único del esquema y corte del Sprint"
                  >
                    <span>[{{ resolveSprintIdentifierBadgeData({ sprintName: stagedSprintName, areaName: projectName, audit: pendingPreIngestionReview?.audit, exportType: preIngestionWidescreenModel.isAllColumns ? 'all_columns' : 'visible_columns', columnCount: preIngestionWidescreenModel.rawColumnCount }).label }}]</span>
                  </span>
                </div>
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
                class="p-3.5 rounded-xl bg-slate-900/90 border flex flex-col justify-between gap-1.5"
                :class="
                  preIngestionWidescreenModel.isCorruptBlocked && kpi.label === 'Tareas Válidas'
                    ? 'border-rose-500/60 bg-rose-950/25'
                    : 'border-slate-800'
                "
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
        <!-- 1.A BANNER ROJO DE BLOQUEO ANTE DATA CORRUPTA (REGLAS 1 A 4)     -->
        <!-- ================================================================ -->
        <div
          v-if="preIngestionWidescreenModel.isCorruptBlocked && preIngestionWidescreenModel.corruptionReport"
          class="shrink-0 rounded-xl border-2 border-rose-500/85 bg-rose-950/35 px-4 py-3.5 shadow-[0_0_28px_rgba(244,63,94,0.28)] space-y-2"
        >
          <div class="flex items-start gap-3">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-500/70 bg-rose-500/20 text-rose-300 font-mono font-black">
              ✕
            </div>
            <div class="space-y-1 min-w-0">
              <p class="text-sm sm:text-base font-bold text-rose-200 leading-snug">
                {{ preIngestionWidescreenModel.corruptionReport.title }}
              </p>
              <p class="text-xs sm:text-sm text-rose-100/90 leading-relaxed">
                {{ preIngestionWidescreenModel.corruptionReport.explanation }}
              </p>
              <p class="text-xs text-amber-200/95 font-medium pt-0.5">
                💡 Cómo corregirlo: {{ preIngestionWidescreenModel.corruptionReport.howToFix }}
              </p>
            </div>
          </div>
        </div>

        <!-- Desplegable de Detalle de Filas Corruptas Omitidas Quirúrgicamente (Regla 5) -->
        <div
          v-if="!preIngestionWidescreenModel.isCorruptBlocked && showSingleCorruptRowsDetail && preIngestionWidescreenModel.corruptRowsPurged?.items?.length > 0"
          class="shrink-0 rounded-xl border border-amber-400/50 bg-amber-950/25 px-4 py-3 space-y-2"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold uppercase tracking-wider text-amber-300">
              Purga Quirúrgica: Filas Corruptas o Desplazadas Omitidas ({{ preIngestionWidescreenModel.corruptRowsPurged.count }})
            </span>
            <button
              type="button"
              class="cursor-pointer text-xs text-slate-300 hover:text-white"
              @click="showSingleCorruptRowsDetail = false"
            >
              Ocultar ▴
            </button>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-28 overflow-y-auto pr-1">
            <div
              v-for="cRow in preIngestionWidescreenModel.corruptRowsPurged.items.slice(0, 12)"
              :key="`corrupt-row-${cRow.lineNumber}`"
              class="rounded-lg border border-amber-500/25 bg-slate-950/80 px-3 py-1.5 text-xs font-mono text-slate-200 flex items-center justify-between gap-2"
            >
              <span class="text-amber-300 font-bold shrink-0">Línea #{{ cRow.lineNumber }}</span>
              <span class="truncate text-slate-300" :title="cRow.reason">{{ cRow.reason }}</span>
            </div>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- 1.B BANNER AZUL/CIAN DE DECISIÓN EXPLÍCITA ANTE TAREAS AUSENTES (REGLA 7) -->
        <!-- ================================================================ -->
        <div
          v-if="!preIngestionWidescreenModel.isCorruptBlocked && preIngestionWidescreenModel.previousComparison?.missingPreviousTasksCount > 0"
          class="shrink-0 rounded-xl border border-[#22D3EE]/55 bg-[#0b1626]/95 px-4 py-3 shadow-[0_0_24px_rgba(34,211,238,0.16)] flex flex-col xl:flex-row xl:items-center justify-between gap-3"
        >
          <div class="space-y-1 min-w-0">
            <p class="text-xs sm:text-sm font-bold text-[#22D3EE]">
              🔵 Detectamos {{ preIngestionWidescreenModel.previousComparison.missingPreviousTasksCount }}
              {{ preIngestionWidescreenModel.previousComparison.missingPreviousTasksCount === 1 ? 'tarea anterior que no viene' : 'tareas anteriores que no vienen' }}
              en este nuevo CSV
            </p>
            <p class="text-xs text-slate-300">
              Elige si fue un corte parcial/filtro (conservar tareas previas) o una eliminación intencional (reemplazar lista):
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              class="cursor-pointer rounded-lg border px-3 py-2 text-xs font-semibold transition"
              :class="
                missingTasksDecision === 'keep_previous'
                  ? 'border-[#22D3EE] bg-[#22D3EE]/20 text-white shadow-[0_0_14px_rgba(34,211,238,0.3)]'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
              "
              @click="missingTasksDecision = 'keep_previous'"
            >
              ✓ Mantener {{ preIngestionWidescreenModel.previousComparison.missingPreviousTasksCount }} tareas anteriores (Corte parcial / Seguro)
            </button>

            <button
              type="button"
              class="cursor-pointer rounded-lg border px-3 py-2 text-xs font-semibold transition"
              :class="
                missingTasksDecision === 'remove_missing'
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.28)]'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
              "
              @click="missingTasksDecision = 'remove_missing'"
            >
              🗑 Eliminar las {{ preIngestionWidescreenModel.previousComparison.missingPreviousTasksCount }} tareas ausentes (Reemplazar lista)
            </button>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- 1.C BANNER DE ADVERTENCIA Y CONFIRMACIÓN ANTE CSV DE OTRO SQUAD   -->
        <!-- ================================================================ -->
        <div
          v-if="!preIngestionWidescreenModel.isCorruptBlocked && squadMismatchInfo?.hasMismatch"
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

          <div class="flex flex-col items-start xl:items-end gap-1 shrink-0">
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
                @change="handleCrossSquadOverrideChange"
              />
              <span>Confirmar carga en este portafolio de todos modos (modo prueba)</span>
            </label>
            <span
              v-if="isCrossSquadPermissionRemembered && confirmCrossSquadOverride"
              class="text-[11px] font-medium text-emerald-300/90 px-1"
            >
              Permiso de carga cruzada recordado para este sprint
            </span>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- 1.D ALERTA PREVENTIVA (NO BLOQUEANTE): ÉPICA SOLA SIN HIJAS      -->
        <!-- ================================================================ -->
        <div
          v-if="!preIngestionWidescreenModel.isCorruptBlocked && preIngestionOrphanEpicsAlert?.hasOrphanEpics"
          class="shrink-0 rounded-xl border border-amber-400/70 bg-amber-500/12 px-4 py-3 shadow-[0_0_22px_rgba(245,158,11,0.16)] flex flex-col lg:flex-row lg:items-center justify-between gap-3"
          role="status"
        >
          <div class="flex items-start sm:items-center gap-3 min-w-0">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/60 bg-amber-500/20 text-amber-300">
              <AlertTriangle class="h-4 w-4 stroke-[2.2]" />
            </div>
            <p class="text-xs sm:text-sm font-semibold text-amber-100 leading-snug">
              {{ preIngestionOrphanEpicsAlert.message }}
            </p>
          </div>
          <span class="inline-flex items-center rounded-lg border border-amber-400/45 bg-slate-950/80 px-2.5 py-1 text-[11px] font-mono font-semibold text-amber-200 shrink-0">
            Aviso preventivo · No bloquea guardado
          </span>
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
              :disabled="isProcessingCsv || isSaving || isCrossSquadBlocked || preIngestionWidescreenModel.isCorruptBlocked"
              :title="
                preIngestionWidescreenModel.isCorruptBlocked
                  ? 'El archivo CSV está corrupto o incompleto y no puede ingresarse al sistema'
                  : isCrossSquadBlocked
                    ? 'Marca la casilla de confirmación en el aviso superior para continuar en modo prueba'
                    : undefined
              "
              class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:shadow-none"
              :class="
                preIngestionWidescreenModel.isCorruptBlocked
                  ? 'border border-rose-500/60 bg-rose-950/40 text-rose-200 opacity-90'
                  : 'bg-[#A3E635] text-black shadow-[0_0_22px_rgba(163,230,53,0.35)] hover:bg-[#bef264] active:scale-95 disabled:opacity-40'
              "
              @click="acceptPreIngestionAndSaveSprint"
            >
              <Loader2 v-if="isProcessingCsv || isSaving" class="h-4 w-4 animate-spin text-black" />
              <Lock v-else-if="preIngestionWidescreenModel.isCorruptBlocked" class="h-4 w-4 text-rose-400" />
              <Check v-else class="h-4 w-4 stroke-[2.8] text-black" />
              <span>
                {{
                  preIngestionWidescreenModel.isCorruptBlocked
                    ? '🔒 Archivo inválido — No se puede crear'
                    : isProcessingCsv || isSaving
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
  <!-- MODAL DE VALIDACIÓN DE LOTE CSV (TARJETAS FIJAS SEMÁFORO VERDE / ROJO) -->
  <!-- ====================================================================== -->
  <Teleport to="body">
    <div
      v-if="open && pendingBatchPreIngestion.length > 0"
      class="fixed inset-0 flex items-center justify-center p-3 xl:p-5 bg-black/85 backdrop-blur-md animate-fade-in"
      :class="elevatedStack ? 'z-[180]' : 'z-[70]'"
      @mousedown.self="cancelBatchCsv"
    >
      <div
        class="relative w-[96vw] max-w-[1440px] max-h-[92vh] p-5 sm:p-6 flex flex-col gap-4 rounded-2xl border bg-[#090d16] shadow-[0_0_80px_rgba(0,0,0,0.95)] text-white"
        :class="
          isBatchCorruptBlocked
            ? 'border-rose-500/75 shadow-[0_0_70px_rgba(244,63,94,0.2)]'
            : 'border-emerald-500/45 shadow-[0_0_60px_rgba(16,185,129,0.12)]'
        "
        role="dialog"
        aria-modal="true"
      >
        <!-- 1. Cabecera Fija del Modal de Lote con Semáforo Claro y Switch de Comparativa -->
        <div class="flex items-start justify-between gap-4 border-b border-slate-800 pb-4 shrink-0">
          <div class="space-y-1.5 min-w-0">
            <div class="flex items-center gap-2.5 flex-wrap">
              <h3 class="inline-flex items-center gap-2.5 text-lg sm:text-xl font-bold text-white tracking-tight">
                <span
                  v-if="isBatchCorruptBlocked"
                  class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-500/80 bg-rose-500/20 text-rose-400 font-mono text-sm font-black"
                >
                  !
                </span>
                <ShieldCheck v-else class="h-6 w-6 shrink-0 text-emerald-400" />
                <span>Validación de Lote CSV</span>
              </h3>

              <span class="rounded-lg border border-[#A3E635]/40 bg-[#A3E635]/15 text-xs sm:text-sm px-3 py-0.5 font-semibold text-[#A3E635]">
                {{ projectName }}
              </span>

              <!-- Contador Píldora: Archivos Sanos Listos -->
              <span
                v-if="batchHealthyItems.length > 0"
                class="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-300"
              >
                <span class="h-2 w-2 rounded-full bg-emerald-400" />
                <span>
                  {{ batchHealthyItems.length }}
                  {{ batchHealthyItems.length === 1 ? 'Sprint válido' : 'Sprints válidos' }}
                </span>
              </span>

              <!-- Contador Píldora: Archivos Corruptos Bloqueados -->
              <span
                v-if="batchCorruptItems.length > 0"
                class="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/70 bg-rose-500/20 px-2.5 py-0.5 text-xs font-bold text-rose-200"
              >
                <span class="h-2 w-2 rounded-full bg-rose-500" />
                <span>
                  {{ batchCorruptItems.length }}
                  {{ batchCorruptItems.length === 1 ? 'archivo corrupto' : 'archivos corruptos' }}
                </span>
              </span>
            </div>

            <p class="text-xs text-slate-300">
              {{
                isBatchCorruptBlocked
                  ? 'Se detectaron archivos con corrupción estructural: quítalos para continuar con los Sprints válidos.'
                  : 'Revisa los datos clave, nombres homologados y fechas de cada Sprint antes de crearlos en un solo paso.'
              }}
            </p>
          </div>

          <div class="flex items-center gap-2 shrink-0 flex-wrap justify-end">
            <!-- Conmutador Intuitivo: Tarjetas del Lote <-> Comparar los 15 Campos -->
            <button
              type="button"
              :disabled="isProcessingBatchCsv"
              class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition disabled:opacity-40"
              :class="
                batchViewMode === 'matrix'
                  ? 'border-[#22D3EE] bg-[#22D3EE]/20 text-[#22D3EE] shadow-[0_0_16px_rgba(34,211,238,0.28)]'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-[#22D3EE]/60 hover:text-white'
              "
              @click="batchViewMode = batchViewMode === 'cards' ? 'matrix' : 'cards'"
            >
              <Database class="h-3.5 w-3.5 text-[#22D3EE]" />
              <span>
                {{
                  batchViewMode === 'cards'
                    ? `Comparar los 15 Campos (${pendingBatchPreIngestion.length})`
                    : `← Volver a Tarjetas (${pendingBatchPreIngestion.length})`
                }}
              </span>
            </button>

            <!-- Acción rápida en 1 clic si hay mezcla de archivos sanos y corruptos -->
            <button
              v-if="batchCorruptItems.length > 0 && batchHealthyItems.length > 0"
              type="button"
              :disabled="isProcessingBatchCsv"
              class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-400/70 bg-rose-600/90 hover:bg-rose-500 px-3.5 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(244,63,94,0.35)] transition disabled:opacity-40"
              @click="removeAllCorruptBatchItems"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span>
                Quitar {{ batchCorruptItems.length }}
                {{ batchCorruptItems.length === 1 ? 'corrupto' : 'corruptos' }} en 1 clic
              </span>
            </button>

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
        </div>

        <!-- 2. Banner Rojo de Advertencia si algún archivo sano pertenece a otro Squad -->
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

        <!-- 3.A VISTA TARJETAS FIJAS SEMÁFORO (Con Resumen de Datos en 1 Línea) -->
        <div
          v-if="batchViewMode === 'cards'"
          class="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1"
          @scroll="closeAllNestedOverlays"
        >
          <div
            v-for="(item, idx) in pendingBatchPreIngestion"
            :key="item.uid"
            class="rounded-xl border-l-4 border p-3.5 sm:p-4 transition-all space-y-2.5"
            :class="
              item.isCorruptBlocked
                ? 'border-l-rose-500 border-rose-500/80 bg-rose-950/20 shadow-[0_0_22px_rgba(244,63,94,0.16)]'
                : item.hasSquadMismatch
                  ? 'border-l-amber-400 border-amber-500/50 bg-slate-900/75'
                  : 'border-l-emerald-400 border-emerald-500/45 bg-emerald-950/[0.12] hover:border-emerald-400/70'
            "
          >
            <!-- Fila 1: Semáforo (#1 ✓ LISTO vs #1 ✕ CORRUPTO), Esquema, Campos Clave, Fechas Completas y Conteos -->
            <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
              <div class="flex items-center gap-2 flex-wrap min-w-0">
                <!-- Badge Semáforo -->
                <span
                  v-if="item.isCorruptBlocked"
                  class="inline-flex h-6 items-center gap-1 rounded-md bg-rose-500/25 border border-rose-500 px-2 font-mono text-xs font-extrabold text-rose-200 shrink-0 shadow-[0_0_10px_rgba(244,63,94,0.3)]"
                >
                  <span>#{{ idx + 1 }}</span>
                  <span>✕ CORRUPTO</span>
                </span>
                <span
                  v-else
                  class="inline-flex h-6 items-center gap-1 rounded-md bg-emerald-500/20 border border-emerald-400/60 px-2 font-mono text-xs font-extrabold text-emerald-300 shrink-0 shadow-[0_0_10px_rgba(16,185,129,0.2)]"
                >
                  <span>#{{ idx + 1 }}</span>
                  <span>✓ LISTO</span>
                </span>

                <!-- Pill de Tipo de Esquema (sano) o Pill Rojo con Causa de Corrupción -->
                <span
                  v-if="item.isCorruptBlocked"
                  class="inline-flex items-center gap-1 rounded-md border border-rose-500/80 bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-mono font-bold text-rose-200 shrink-0"
                >
                  <span>{{ item.corruptionReport?.pillLabel || '🔴 Archivo Corrupto' }}</span>
                  <span class="text-rose-300/80">· {{ item.rawColumnCount }} {{ item.rawColumnCount === 1 ? 'campo' : 'campos' }}</span>
                </span>
                <CsvSchemaBadge
                  v-else
                  :audit="item.audit"
                  :export-type="item.audit?.exportType || item.formatBadgeLabel"
                  :column-count="item.rawColumnCount"
                  size="sm"
                />

                <!-- Indicador Clicable de Cobertura de Campos Clave (abre la comparativa de 15 campos) -->
                <button
                  v-if="item.diagnosticModel"
                  type="button"
                  title="Clic para comparar los 15 campos clave de todos los Sprints"
                  class="cursor-pointer inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold shrink-0 transition hover:brightness-125"
                  :class="
                    item.isCorruptBlocked
                      ? 'border-rose-500/50 bg-rose-950/60 text-rose-300'
                      : item.diagnosticModel.missingOperationalFields.length === 0
                        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                        : 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                  "
                  @click="batchViewMode = 'matrix'"
                >
                  <span>{{ item.diagnosticModel.includedOperationalCount }}/{{ item.diagnosticModel.totalOperationalCount }} campos clave</span>
                </button>

                <!-- Píldora de Rango de Fechas Completo del Sprint (DD/MM/YYYY — DD/MM/YYYY) -->
                <span
                  v-if="item.startIso || item.endIso"
                  class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-mono font-semibold shrink-0"
                  :class="
                    item.isCorruptBlocked
                      ? 'border-rose-500/35 bg-rose-950/40 text-rose-200/90'
                      : 'border-emerald-500/35 bg-slate-950/85 text-emerald-200'
                  "
                >
                  <Calendar class="h-3.5 w-3.5 shrink-0" :class="item.isCorruptBlocked ? 'text-rose-400' : 'text-emerald-400'" />
                  <span>{{ formatToDisplay(item.startIso) }} — {{ formatToDisplay(item.endIso) }}</span>
                </span>

                <!-- Pastilla Ámbar: Filas Corruptas Omitidas (Regla 5) -->
                <span
                  v-if="!item.isCorruptBlocked && item.corruptRowsPurged?.count > 0"
                  class="inline-flex items-center rounded-md border border-amber-400/55 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200 shrink-0"
                >
                  ⚠ {{ item.corruptRowsPurged.count }} filas corruptas omitidas (líneas {{ item.corruptRowsPurged.lineNumbers.slice(0, 3).map((n) => `#${n}`).join(', ') }})
                </span>

                <!-- Pastilla Ámbar: Task ID Duplicados Consolidados (Regla 6) -->
                <span
                  v-if="!item.isCorruptBlocked && item.duplicateTaskIdsConsolidated?.count > 0"
                  class="inline-flex items-center rounded-md border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200 shrink-0"
                >
                  ⚠ {{ item.duplicateTaskIdsConsolidated.count }} Task ID duplicados consolidados
                </span>

                <!-- Píldora Compacta No Bloqueante: Anidado con 2 Zonas Interactivas -->
                <span
                  v-if="!item.isCorruptBlocked && item.nestedLevelAudit?.hasNestedRows"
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
                  v-if="!item.isCorruptBlocked && item.hasSquadMismatch"
                  class="inline-flex items-center gap-1 rounded-md border border-rose-500/60 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300 shrink-0"
                >
                  Squad detectado: {{ item.detectedSquadName }}
                </span>

                <!-- Alerta preventiva de Épica sin HU/tareas hijas en lote -->
                <span
                  v-if="!item.isCorruptBlocked && item.orphanEpicsAlert?.hasOrphanEpics"
                  class="inline-flex items-center gap-1 rounded-md border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200"
                  :title="item.orphanEpicsAlert.message"
                >
                  ⚠ {{ item.orphanEpicsAlert.message }}
                </span>
              </div>

              <!-- Pastillas de Métricas Reales + Botón Quitar -->
              <div class="flex items-center gap-1.5 flex-wrap sm:flex-nowrap justify-end shrink-0">
                <span
                  class="rounded-lg border px-2.5 py-1 font-mono text-[11px] whitespace-nowrap"
                  :class="
                    item.isCorruptBlocked
                      ? 'border-rose-500/60 bg-rose-950/60 text-rose-300'
                      : 'border-emerald-500/40 bg-slate-950 text-emerald-200'
                  "
                >
                  Válidas: <strong :class="item.isCorruptBlocked ? 'text-rose-400' : 'text-emerald-300'">{{ item.validRows }}/{{ item.rawRows }}</strong>
                </span>
                <span class="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200 whitespace-nowrap">
                  HUs/Tareas: <strong :class="item.isCorruptBlocked ? 'text-slate-600' : 'text-[#22D3EE]'">{{ item.husAndTasksCount }}</strong>
                </span>
                <span class="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200 whitespace-nowrap">
                  Bugs: <strong :class="item.isCorruptBlocked ? 'text-slate-600' : 'text-[#FF2E54]'">{{ item.bugsCount }}</strong>
                </span>
                <span class="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200 whitespace-nowrap">
                  Épicas: <strong :class="item.isCorruptBlocked ? 'text-slate-600' : 'text-[#A3E635]'">{{ item.epicsCount }}</strong>
                </span>

                <!-- Botón Quitar -->
                <button
                  type="button"
                  :disabled="isProcessingBatchCsv"
                  class="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-40 shrink-0"
                  :class="
                    item.isCorruptBlocked
                      ? 'border-rose-400 bg-rose-600 text-white shadow-[0_0_16px_rgba(244,63,94,0.45)] hover:bg-rose-500'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/25 hover:text-white'
                  "
                  title="Quitar este archivo de la cola"
                  @click="removeBatchCsvItem(item.uid)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                  <span>Quitar</span>
                </button>
              </div>
            </div>

            <!-- Fila 2: Nombre Completo del Sprint (Solo Lectura / No Editable) + Nombre de Archivo Completo Legible -->
            <div class="space-y-1.5">
              <div class="flex flex-col lg:flex-row lg:items-center gap-2">
                <div class="flex items-center gap-2.5 flex-1 min-w-0">
                  <label
                    class="text-[11px] font-bold uppercase tracking-wider shrink-0"
                    :class="item.isCorruptBlocked ? 'text-rose-300' : 'text-emerald-300'"
                  >
                    Nombre Sprint:
                  </label>
                  <input
                    :value="item.sprintName"
                    type="text"
                    readonly
                    tabindex="-1"
                    class="flex-1 min-w-0 h-9 rounded-lg border bg-slate-950/90 px-3 text-xs sm:text-sm font-semibold text-white cursor-default select-all focus:outline-none"
                    :class="
                      item.isCorruptBlocked
                        ? 'border-rose-500/50 text-rose-200/90'
                        : item.nameError
                          ? 'border-rose-500'
                          : 'border-emerald-500/45'
                    "
                  />
                  <span
                    v-if="!item.isCorruptBlocked && resolveSprintIdentifierBadgeData({ sprintName: item.sprintName, areaName: item.detectedSquadName || projectName, audit: item.audit, exportType: item.audit?.exportType || item.formatBadgeLabel, columnCount: item.rawColumnCount })"
                    class="inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 font-mono text-[11px] font-bold tracking-wider uppercase shrink-0 select-none"
                    :class="
                      item.isAllColumns
                        ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-indigo-400/50 bg-indigo-500/15 text-indigo-200'
                    "
                    title="Identificador único del esquema y corte del Sprint"
                  >
                    <span>[{{ resolveSprintIdentifierBadgeData({ sprintName: item.sprintName, areaName: item.detectedSquadName || projectName, audit: item.audit, exportType: item.audit?.exportType || item.formatBadgeLabel, columnCount: item.rawColumnCount }).label }}]</span>
                  </span>
                </div>

                <!-- Nombre del archivo CSV origen completo sin truncado agresivo -->
                <div
                  class="inline-flex items-center gap-1.5 rounded-lg border border-slate-800/90 bg-slate-950/70 px-2.5 py-1.5 text-[11px] font-mono text-slate-300 lg:max-w-[380px] xl:max-w-[460px] truncate shrink-0"
                  :title="item.fileName"
                >
                  <FileSpreadsheet class="h-3.5 w-3.5 shrink-0" :class="item.isCorruptBlocked ? 'text-rose-400' : 'text-emerald-400'" />
                  <span class="truncate">{{ item.fileName }}</span>
                </div>
              </div>

              <p v-if="item.nameError" class="text-[11px] font-semibold text-rose-400 pl-28">
                {{ item.nameError }}
              </p>

              <!-- Fila 3 (Archivos Válidos): Resumen de Datos en 1 sola línea limpia (Desarrolladores, Estados, Jerarquía y Campos) -->
              <div
                v-if="!item.isCorruptBlocked"
                class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/20 bg-slate-950/65 px-3 py-1.5 text-xs"
              >
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                  <!-- Desarrolladores -->
                  <span class="inline-flex items-center gap-1.5 text-slate-300">
                    <strong class="text-emerald-300 font-semibold">Desarrolladores:</strong>
                    <template v-if="item.developerPills && item.developerPills.length > 0">
                      <span
                        v-for="(devPill, dIdx) in item.developerPills"
                        :key="`${item.uid}-dev-${dIdx}`"
                        class="rounded bg-slate-800/90 px-1.5 py-0.5 text-[11px] font-medium text-slate-100"
                      >
                        {{ devPill }}
                      </span>
                    </template>
                    <span v-else class="text-slate-400">Sin asignados explícitos</span>
                  </span>

                  <span v-if="item.statusSubText" class="text-slate-600">·</span>
                  <span v-if="item.statusSubText" class="text-slate-300">
                    {{ item.statusSubText }}
                  </span>

                  <span v-if="item.hierarchySubText" class="text-slate-600">·</span>
                  <span v-if="item.hierarchySubText" class="text-slate-400">
                    {{ item.hierarchySubText }}
                  </span>
                </div>

                <!-- Estado de los 15 campos o campos ausentes + acceso rápido a comparativa -->
                <div class="flex items-center gap-2 shrink-0">
                  <span
                    v-if="!item.missingOperationalFields || item.missingOperationalFields.length === 0"
                    class="text-[11px] font-semibold text-emerald-300"
                  >
                    ✓ 15/15 campos completos
                  </span>
                  <span
                    v-else
                    class="text-[11px] font-medium text-amber-200 truncate max-w-[320px]"
                    :title="`No incluye: ${item.missingOperationalFields.join(', ')}`"
                  >
                    ⚠ Sin: {{ item.missingOperationalFields.slice(0, 3).join(', ') }}{{ item.missingOperationalFields.length > 3 ? ` (+${item.missingOperationalFields.length - 3})` : '' }}
                  </span>

                  <button
                    type="button"
                    class="cursor-pointer text-[11px] font-semibold text-[#22D3EE] hover:underline"
                    @click="batchViewMode = 'matrix'"
                  >
                    Ver campos →
                  </button>
                </div>
              </div>

              <!-- Fila 3 (Archivos Corruptos): Cintilla Fija Compacta de Causa y Solución -->
              <div
                v-else-if="item.corruptionReport"
                class="rounded-lg border border-rose-500/60 bg-rose-950/55 px-3 py-2 text-xs leading-relaxed flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <p class="text-rose-100 font-medium">
                  <strong class="text-rose-300 font-bold">✕ {{ item.corruptionReport.title }}:</strong>
                  {{ item.corruptionReport.explanation }}
                </p>
                <span class="text-[11px] text-amber-200 font-semibold shrink-0">
                  💡 Re-exporta desde ClickUp sin guardar en Excel o pulsa «Quitar»
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- 3.B VISTA TABLA COMPARATIVA DE LOS 15 CAMPOS LADO A LADO -->
        <div
          v-else
          class="flex-1 min-h-0 overflow-auto rounded-xl border border-slate-800 bg-slate-950/80"
        >
          <table class="w-full border-collapse text-left text-xs">
            <thead class="sticky top-0 z-20 bg-[#0b101b] border-b border-slate-800 shadow-md">
              <tr>
                <th class="p-3 font-bold uppercase tracking-wider text-slate-300 w-52 min-w-[190px] border-r border-slate-800/80">
                  Campo Operativo (15)
                </th>
                <th
                  v-for="(item, idx) in pendingBatchPreIngestion"
                  :key="`col-head-${item.uid}`"
                  class="p-3 min-w-[230px] border-r border-slate-800/60 last:border-r-0 align-top"
                  :class="item.isCorruptBlocked ? 'bg-rose-950/30' : 'bg-emerald-950/15'"
                >
                  <div class="space-y-1.5">
                    <div class="flex items-center justify-between gap-2">
                      <span
                        class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold"
                        :class="
                          item.isCorruptBlocked
                            ? 'bg-rose-500/25 border border-rose-500 text-rose-200'
                            : 'bg-emerald-500/20 border border-emerald-400/60 text-emerald-300'
                        "
                      >
                        #{{ idx + 1 }} {{ item.isCorruptBlocked ? '✕ CORRUPTO' : '✓ LISTO' }}
                      </span>

                      <button
                        type="button"
                        :disabled="isProcessingBatchCsv"
                        class="cursor-pointer inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 transition"
                        @click="removeBatchCsvItem(item.uid)"
                      >
                        <Trash2 class="h-3 w-3" />
                        <span>Quitar</span>
                      </button>
                    </div>

                    <p class="text-xs sm:text-sm font-bold text-white leading-snug">
                      {{ item.sprintName }}
                    </p>

                    <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                      <span
                        v-if="item.startIso || item.endIso"
                        class="text-slate-300"
                      >
                        {{ formatToDisplay(item.startIso) }} — {{ formatToDisplay(item.endIso) }}
                      </span>
                      <span class="text-slate-600">·</span>
                      <span :class="item.isCorruptBlocked ? 'text-rose-300 font-bold' : 'text-emerald-300 font-bold'">
                        {{ item.diagnosticModel?.includedOperationalCount || 0 }}/15 campos
                      </span>
                      <span class="text-slate-600">·</span>
                      <span :class="item.isCorruptBlocked ? 'text-rose-400 font-bold' : 'text-white'">
                        Válidas: {{ item.validRows }}/{{ item.rawRows }}
                      </span>
                    </div>
                  </div>
                </th>
              </tr>
            </thead>

            <tbody class="divide-y divide-slate-800/70">
              <template v-for="section in BATCH_COMPARISON_SCHEMA_SECTIONS" :key="section.id">
                <tr class="bg-slate-900/90">
                  <td
                    :colspan="pendingBatchPreIngestion.length + 1"
                    class="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#22D3EE]"
                  >
                    {{ section.title }}
                  </td>
                </tr>

                <tr
                  v-for="field in section.fields"
                  :key="`${section.id}-${field.key}`"
                  class="hover:bg-slate-900/40 transition-colors"
                >
                  <td class="px-3 py-2 font-semibold text-slate-200 border-r border-slate-800/80 whitespace-nowrap">
                    {{ field.label }}
                  </td>

                  <td
                    v-for="item in pendingBatchPreIngestion"
                    :key="`${item.uid}-cell-${field.key}`"
                    class="px-3 py-2 border-r border-slate-800/50 last:border-r-0 align-top"
                    :class="item.isCorruptBlocked ? 'bg-rose-950/10' : ''"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="inline-flex items-center gap-1.5">
                        <span
                          class="h-2 w-2 rounded-full shrink-0"
                          :class="getBatchItemFieldCell(item, field.key).dotClass"
                        />
                        <span
                          class="font-mono text-xs"
                          :class="getBatchItemFieldCell(item, field.key).badgeClass"
                        >
                          {{ getBatchItemFieldCell(item, field.key).badgeText }}
                        </span>
                      </span>

                      <span
                        v-if="!item.isCorruptBlocked && getBatchItemFieldCell(item, field.key).subText"
                        class="text-[11px] text-slate-400 truncate max-w-[160px]"
                      >
                        {{ getBatchItemFieldCell(item, field.key).subText }}
                      </span>
                    </div>

                    <div
                      v-if="!item.isCorruptBlocked && getBatchItemFieldCell(item, field.key).softPills?.length > 0"
                      class="mt-1 flex flex-wrap gap-1"
                    >
                      <span
                        v-for="(pill, pIdx) in getBatchItemFieldCell(item, field.key).softPills"
                        :key="`${item.uid}-${field.key}-p-${pIdx}`"
                        class="rounded bg-slate-800/85 px-1.5 py-0.5 text-[10px] font-medium text-slate-200"
                      >
                        {{ pill }}
                      </span>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>

        <!-- 4. Pie Fijo de Acciones del Lote con Recuperación Inmediata -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-800 pt-4 shrink-0">
          <p class="text-xs text-slate-400">
            Al confirmar, permanecerás en la lista de Sprints de <strong class="text-slate-200">{{ projectName }}</strong> con todos los cortes hidratados.
          </p>

          <div class="flex flex-wrap items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              :disabled="isProcessingBatchCsv || isSaving"
              class="cursor-pointer rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-200 hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-white transition disabled:opacity-40"
              @click="cancelBatchAndChooseAgain"
            >
              ✕ Cancelar / Elegir otros CSV
            </button>

            <button
              v-if="isBatchCorruptBlocked && batchHealthyItems.length > 0"
              type="button"
              :disabled="isProcessingBatchCsv || isSaving"
              class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-rose-400 bg-rose-600 hover:bg-rose-500 px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-[0_0_18px_rgba(244,63,94,0.35)] transition"
              @click="removeAllCorruptBatchItems"
            >
              <Trash2 class="h-4 w-4" />
              <span>
                Quitar {{ batchCorruptItems.length }}
                {{ batchCorruptItems.length === 1 ? 'corrupto' : 'corruptos' }} y dejar {{ batchHealthyItems.length }}
                {{ batchHealthyItems.length === 1 ? 'válido' : 'válidos' }}
              </span>
            </button>

            <button
              type="button"
              :disabled="isProcessingBatchCsv || isSaving || isBatchCorruptBlocked || isBatchCrossSquadBlocked"
              :title="
                isBatchCorruptBlocked
                  ? `Quita ${batchCorruptItems.length} archivo(s) corrupto(s) de la lista para habilitar la creación`
                  : isBatchCrossSquadBlocked
                    ? 'Marca la casilla de confirmación en el aviso superior para continuar'
                    : undefined
              "
              class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs sm:text-sm font-bold transition disabled:cursor-not-allowed disabled:shadow-none"
              :class="
                isBatchCorruptBlocked
                  ? 'border border-rose-500/60 bg-rose-950/40 text-rose-200 opacity-90'
                  : 'bg-[#A3E635] text-black shadow-[0_0_22px_rgba(163,230,53,0.35)] hover:bg-[#bef264] active:scale-95 disabled:opacity-40'
              "
              @click="acceptBatchPreIngestionAndSaveAll"
            >
              <Loader2 v-if="isProcessingBatchCsv || isSaving" class="h-4 w-4 animate-spin text-black" />
              <Lock v-else-if="isBatchCorruptBlocked" class="h-4 w-4 text-rose-400" />
              <Check v-else class="h-4 w-4 stroke-[2.8] text-black" />
              <span>
                {{
                  isBatchCorruptBlocked
                    ? `🔒 Quita ${batchCorruptItems.length} ${batchCorruptItems.length === 1 ? 'archivo corrupto' : 'archivos corruptos'} para continuar`
                    : isProcessingBatchCsv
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
