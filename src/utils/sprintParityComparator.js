/**
 * ============================================================================
 * Laboratorio Temporal QA: sprintParityComparator.js
 * Ruta: src/utils/sprintParityComparator.js
 * Descripción:
 *   Motor 100% modular, aislado y de SOLO LECTURA en memoria para comparar en
 *   Ventana Dividida (50% / 50%) y auditar paridad entre 2 Sprints desde
 *   `ProductSprintsView.vue`, generando exportación Markdown estructurada en
 *   2 Partes completas + Parte 3 de Cruce de Diferencias e Incongruencias.
 *
 *   GARANTÍAS ESTRICTAS DE AISLAMIENTO:
 *   - CERO escrituras en `localStorage` ni Cloud Firestore.
 *   - CERO mutaciones sobre `sprintsStore`, `useSchemaCatalogStore` o `useDynamicMetricsStore`.
 *   - Reutiliza directamente las funciones vigentes del core sin duplicar reglas.
 * ============================================================================
 */

import {
  decompressFromFirestore,
  decompressFromLocalCache,
} from '../infrastructure/compression/PayloadCompressionService.js'
import {
  CSV_EXPORT_MODES,
  COLUMN_AUDIT_STATES,
  resolveStrictCsvExportMode,
} from '../infrastructure/csv/csvIngestionValidator.js'
import {
  buildIngestionAuditFromRows,
  extractTaskPlatform,
  reprocessStoredSprintRows,
} from '../infrastructure/csv/CsvIngestionAdapter.js'
import { runAllAdvancedMetrics } from '../application/metrics/MetricsEngineOrchestrator.js'
import { normalizeComplexityLevel } from '../application/metrics/CoreAgileMetricsCalculatorPart1.js'
import {
  classifyClickUpTaskType,
  resolveClickUpStatusDescriptor,
  summarizeRowsByTaskType,
} from '../domain/schema/clickupStatusVocabulary.js'
import {
  DEFAULT_COMPLEXITY_WEIGHTS,
  extractRawTaskType,
  isAppWebSquad,
  resolveOfficialStatusProgress,
} from '../domain/schema/clickupSchemaConstants.js'
import {
  extractRowTaskId,
  hasMeaningfulValue,
  normalizeTaskId,
} from '../domain/schema/taskHierarchy.js'
import {
  calculateConstructionDays,
  parseClickUpDate,
  resolveCreatedDate,
  resolveExplicitDevEndDate,
  resolveExplicitStartDate,
} from '../domain/schema/dateResolutionPolicy.js'
import { splitAssignees } from '../domain/entities/User.js'

const LOCAL_CACHE_SPRINT_KEY_PREFIX = 'epic_v1_sprint_utf16:'

/**
 * Estados del Semáforo Global de Paridad en Ventana Dividida.
 */
export const PARITY_SEMAPHORE_STATES = Object.freeze({
  FULL_PARITY: 'FULL_PARITY',
  EXPECTED_VARIATION: 'EXPECTED_VARIATION',
  DISCREPANCY: 'DISCREPANCY',
})

export const PARITY_SEMAPHORE_META = Object.freeze({
  [PARITY_SEMAPHORE_STATES.FULL_PARITY]: Object.freeze({
    key: PARITY_SEMAPHORE_STATES.FULL_PARITY,
    label: '🟢 100% Paridad Funcional',
    tone: 'emerald',
  }),
  [PARITY_SEMAPHORE_STATES.EXPECTED_VARIATION]: Object.freeze({
    key: PARITY_SEMAPHORE_STATES.EXPECTED_VARIATION,
    label: '🟡 Variación Esperada (Solo Metadatos Ausentes como Tags)',
    tone: 'amber',
  }),
  [PARITY_SEMAPHORE_STATES.DISCREPANCY]: Object.freeze({
    key: PARITY_SEMAPHORE_STATES.DISCREPANCY,
    label: '🔴 Discrepancia en KPIs / Clasificación',
    tone: 'rose',
  }),
})

/**
 * Lectura estrictamente sin efectos secundarios desde `localStorage`.
 *
 * @param {string} key
 * @returns {string|null}
 */
function readLocalStorageReadOnly(key) {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * Convierte el modo de exportación canónico a etiqueta legible estricta.
 *
 * @param {string} exportType
 * @returns {string}
 */
export function formatShortExportMode(exportType) {
  if (!exportType) return 'SIN FORMATO'
  if (exportType === CSV_EXPORT_MODES.ALL_COLUMNS) return 'TODAS LAS COLUMNAS'
  if (exportType === CSV_EXPORT_MODES.VISIBLE_COLUMNS) return 'SOLO COLUMNAS VISIBLES'
  return String(exportType).toUpperCase()
}

function evaluateStrictExportModeFromSummary(auditLike, fallbackColCount = 0, fallbackMode = '') {
  const headers = Array.isArray(auditLike?.detectedHeaders) ? auditLike.detectedHeaders : []
  const totalCols = Number(auditLike?.rawColumnCount || headers.length || fallbackColCount || 0)
  if (headers.length > 0 || totalCols > 0) {
    const normSet = new Set(headers.map((h) => String(h || '').trim().toLowerCase()))
    return resolveStrictCsvExportMode(totalCols, normSet, auditLike?.headerMeta?.presentKeys || null)
  }
  return fallbackMode || auditLike?.exportType || ''
}

/**
 * Detecta en modo lectura pura el tipo de exportación de una entidad Sprint
 * exigiendo `totalColumns >= 28` (o presencia simultánea de `Date Created` + `Date Closed`)
 * para clasificar como `TODAS LAS COLUMNAS`.
 *
 * @param {Object} sprint
 * @param {Object} [options={}]
 * @returns {string}
 */
export function detectSprintExportModeReadOnly(sprint, { schemaStore = null } = {}) {
  if (!sprint) return ''

  const cleanId = String(sprint.id || '').trim()
  if (
    schemaStore?.activeSprintId === cleanId &&
    schemaStore?.ingestionAudit
  ) {
    const evaluated = evaluateStrictExportModeFromSummary(
      schemaStore.ingestionAudit,
      sprint.csvColumnCount
    )
    if (evaluated) return evaluated
  }

  const mapAudit = schemaStore?.sprintsDatasetMap?.[cleanId]?.ingestionAudit
  if (mapAudit) {
    const evaluated = evaluateStrictExportModeFromSummary(mapAudit, sprint.csvColumnCount)
    if (evaluated) return evaluated
  }

  if (sprint.ingestionAuditSummary || Number(sprint.csvColumnCount || 0) > 0) {
    const evaluated = evaluateStrictExportModeFromSummary(
      sprint.ingestionAuditSummary,
      sprint.csvColumnCount,
      sprint.csvExportType
    )
    if (evaluated) return evaluated
  }

  const cachedUtf16 = readLocalStorageReadOnly(
    `${LOCAL_CACHE_SPRINT_KEY_PREFIX}${cleanId}`
  )
  if (cachedUtf16) {
    const unpacked = decompressFromLocalCache(cachedUtf16)
    if (unpacked?.ingestionAudit) {
      const evaluated = evaluateStrictExportModeFromSummary(
        unpacked.ingestionAudit,
        sprint.csvColumnCount
      )
      if (evaluated) return evaluated
    }
  }

  return sprint.csvExportType || sprint.ingestionAuditSummary?.exportType || ''
}

/**
 * Ordena un par de Sprints colocando primero `SOLO VISIBLES` en el Lado Izquierdo
 * (Parte 1) y `TODAS LAS COLUMNAS` en el Lado Derecho (Parte 2) cuando aplica.
 *
 * @param {Object} sprintA
 * @param {Object} sprintB
 * @param {Object} [options={}]
 * @returns {[Object, Object]} Par ordenado `[leftSprint, rightSprint]`
 */
export function orderPairSoloVisiblesFirst(sprintA, sprintB, options = {}) {
  if (!sprintA || !sprintB) return [sprintA, sprintB]
  const modeA = detectSprintExportModeReadOnly(sprintA, options)
  const modeB = detectSprintExportModeReadOnly(sprintB, options)

  const aIsVisible = modeA === CSV_EXPORT_MODES.VISIBLE_COLUMNS
  const bIsVisible = modeB === CSV_EXPORT_MODES.VISIBLE_COLUMNS
  const aIsAll = modeA === CSV_EXPORT_MODES.ALL_COLUMNS
  const bIsAll = modeB === CSV_EXPORT_MODES.ALL_COLUMNS

  if (!aIsVisible && bIsVisible) {
    return [sprintB, sprintA]
  }
  if (aIsAll && !bIsAll) {
    return [sprintB, sprintA]
  }
  return [sprintA, sprintB]
}

/**
 * Normaliza el título de una tarea para cruce de respaldo cuando difiere algún Task ID.
 *
 * @param {unknown} rawTitle
 * @returns {string}
 */
export function normalizeTaskTitleForMatch(rawTitle) {
  return String(rawTitle ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function extractTaskTitle(row) {
  if (!row || typeof row !== 'object') return 'Sin título'
  const raw =
    row['Task Name'] ??
    row.task_name ??
    row.name ??
    row.title ??
    ''
  return String(raw).trim() || 'Sin título'
}

function toComparableDateKey(rawOrDate) {
  if (!rawOrDate) return ''
  const dt = rawOrDate instanceof Date ? rawOrDate : parseClickUpDate(rawOrDate)
  if (!dt || Number.isNaN(dt.getTime())) return ''
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function extractComparableDates(row) {
  const startDt = resolveExplicitStartDate(row)
  const devEndDt = resolveExplicitDevEndDate(row)
  const buildDays = calculateConstructionDays(row)
  const createdDt = resolveCreatedDate(row)
  const closedRaw =
    row?.['Date Closed'] ??
    row?.['Date Closed Text'] ??
    row?.['Date Done'] ??
    row?.['Date Done Text'] ??
    ''
  const closedDt = hasMeaningfulValue(closedRaw)
    ? parseClickUpDate(closedRaw)
    : null

  const start = toComparableDateKey(startDt)
  const devEnd = toComparableDateKey(devEndDt)
  const created = toComparableDateKey(createdDt)
  const closed = toComparableDateKey(closedDt)

  const parts = []
  if (start) parts.push(`Ini: ${start}`)
  if (devEnd) parts.push(`Fin DES: ${devEnd}`)
  if (buildDays !== null) parts.push(`${buildDays}d`)
  if (closed && closed !== devEnd) parts.push(`Cierre: ${closed}`)
  if (!start && !devEnd && !closed && created) parts.push(`Creada: ${created}`)

  return {
    start,
    devEnd,
    buildDays,
    created,
    closed,
    signature: `s:${start}|d:${devEnd}|c:${closed}`,
    summary: parts.length > 0 ? parts.join(' · ') : 'Sin fechas',
  }
}

function extractComparableTags(row) {
  const rawTags = Array.isArray(row?.tags)
    ? row.tags
    : typeof row?.tags === 'string' && row.tags.trim()
      ? row.tags.split(',')
      : []
  const cleanTags = Array.from(
    new Set(
      rawTags
        .map((t) => String(t ?? '').replace(/[\[\]"']/g, '').trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort()

  const versions = Array.from(
    new Set(
      (Array.isArray(row?.appVersions) ? row.appVersions : [])
        .map((v) => String(v ?? '').trim())
        .filter(Boolean)
    )
  ).sort()

  const platform = String(row?.platform || extractTaskPlatform(row) || '').trim()

  const display = []
  if (versions.length > 0) display.push(versions.join(', '))
  if (platform) display.push(platform)
  if (cleanTags.length > 0 && versions.length === 0) {
    display.push(cleanTags.slice(0, 4).join(', '))
  }

  const hasAny = cleanTags.length > 0 || versions.length > 0 || Boolean(platform)
  return {
    signature: `t:${cleanTags.join('|')};v:${versions.map((v) => v.toLowerCase()).join('|')};p:${platform.toLowerCase()}`,
    summary: hasAny ? display.join(' · ') : 'Sin tags',
  }
}

function extractComparableHierarchy(row) {
  const parentId = normalizeTaskId(row?.['Parent ID'] ?? row?.parentTaskId ?? '')
  const parentEpicId = normalizeTaskId(row?.parentEpicId ?? '')
  const isOrphanSubtask = row?.incongruenceType === 'SUBTAREA_HUERFANA'

  const parts = []
  if (parentId) parts.push(`#${parentId}`)
  else parts.push('Raíz')
  if (parentEpicId && parentEpicId !== parentId) parts.push(`Épica #${parentEpicId}`)
  if (isOrphanSubtask) parts.push('Huérfana')

  return {
    parentId,
    parentEpicId,
    isOrphanSubtask,
    signature: `p:${parentId}|e:${parentEpicId}|o:${isOrphanSubtask ? '1' : '0'}`,
    summary: parts.join(' · '),
  }
}

function extractComparableAssignees(row) {
  const raw = row?.['Assignee'] ?? row?.assignee ?? row?.['Personas asignadas'] ?? ''
  const list = splitAssignees(raw)
    .map((a) => String(a ?? '').trim())
    .filter(Boolean)
  const key = (list.length > 0 ? list : ['Sin asignar'])
    .map((n) => n.toLowerCase())
    .sort()
    .join('|')
  const inherited = Boolean(row?.assigneeInherited)
  const baseLabel = list.length > 0 ? list.join(', ') : 'Sin asignar'
  return {
    key,
    inherited,
    summary: inherited ? `${baseLabel} (heredado)` : baseLabel,
  }
}

function extractComparableMrApprovers(row) {
  const raw =
    row?.['Aprobador MR'] ??
    row?.['MR Approver'] ??
    row?.mrApprover ??
    row?.aprobadorMr ??
    ''
  const list = splitAssignees(raw)
    .map((a) => String(a ?? '').trim())
    .filter(Boolean)
  return {
    key: list.map((n) => n.toLowerCase()).sort().join('|'),
    summary: list.length > 0 ? list.join(', ') : 'Sin aprobador',
  }
}

/**
 * Construye el descriptor completo de una fila individual lista para la tabla
 * dividida y la exportación Markdown.
 *
 * @param {Object} row
 * @returns {Object}
 */
function buildTaskBreakdownItem(row) {
  const taskId = extractRowTaskId(row) || 'SIN-ID'
  const title = extractTaskTitle(row)
  const typeDesc = classifyClickUpTaskType(row)
  const rawExplicit = String(
    row && Object.prototype.hasOwnProperty.call(row, 'rawTaskType')
      ? row.rawTaskType
      : (extractRawTaskType(row) ?? '')
  ).trim()
  const isExplicitType = hasMeaningfulValue(rawExplicit)

  let shortType = 'Task'
  let macroKey = 'HU_TASK'
  if (typeDesc.isBug) {
    shortType = 'Bug'
    macroKey = 'BUG'
  } else if (typeDesc.isEpic) {
    shortType = 'Épica'
    macroKey = 'EPIC'
  } else if (typeDesc.isUserStory) {
    shortType = 'HU'
    macroKey = 'HU_TASK'
  }

  const statusDesc = resolveClickUpStatusDescriptor(row)
  const progressPercent = resolveOfficialStatusProgress(row?.['Status'] ?? row?.status)
  const assigneeInfo = extractComparableAssignees(row)
  const hierInfo = extractComparableHierarchy(row)
  const complexity = normalizeComplexityLevel(
    row?.['Complejidad (drop down)'] ?? row?.['Complejidad'] ?? row?.complexity
  )
  const points = typeDesc.isEpic
    ? 0
    : Number(
        DEFAULT_COMPLEXITY_WEIGHTS[complexity] ??
          (complexity === 'Crítica' ? 4 : 1)
      )
  const datesInfo = extractComparableDates(row)
  const tagsInfo = extractComparableTags(row)
  const mrApproverInfo = extractComparableMrApprovers(row)

  return {
    taskId,
    title,
    clickupUrl: row?.clickupUrl || '',
    shortType,
    granularKey: typeDesc.key,
    granularLabel: typeDesc.displayLabel || shortType,
    macroKey,
    isExplicitType,
    rawExplicitType: isExplicitType ? rawExplicit : '',
    classificationSource: isExplicitType
      ? `Columna Explícita (${rawExplicit})`
      : 'Heurística',
    statusKey: statusDesc.key,
    statusLabel: statusDesc.displayLabel,
    progressPercent,
    assigneeKey: assigneeInfo.key,
    assigneeInherited: assigneeInfo.inherited,
    assigneeSummary: assigneeInfo.summary,
    mrApproverKey: mrApproverInfo.key,
    mrApproverSummary: mrApproverInfo.summary,
    parentId: hierInfo.parentId,
    parentSignature: hierInfo.signature,
    parentSummary: hierInfo.summary,
    isOrphanSubtask: hierInfo.isOrphanSubtask,
    complexity,
    points,
    datesSignature: datesInfo.signature,
    datesObj: datesInfo,
    datesSummary: datesInfo.summary,
    tagsSignature: tagsInfo.signature,
    tagsSummary: tagsInfo.summary,
  }
}

/**
 * Carga y evalúa en MODO LECTURA PURA EN MEMORIA la radiografía completa de un Sprint
 * sin escribir en `localStorage`, Firestore ni mutar stores globales.
 *
 * @param {Object} sprint - Entidad Sprint de `sprintsStore`
 * @param {Object} [options={}]
 * @param {Object} [options.schemaStore=null]
 * @param {string} [options.portfolioName='Portafolio']
 * @param {string} [options.productId='']
 * @param {Array<Object>|null} [options.fallbackRows=null]
 * @param {Object|null} [options.fallbackAudit=null]
 * @returns {Object|null} Instantánea analítica completa del Sprint
 */
export function loadSprintParitySnapshotReadOnly(
  sprint,
  {
    schemaStore = null,
    portfolioName = 'Portafolio',
    productId = '',
    fallbackRows = null,
    fallbackAudit = null,
  } = {}
) {
  if (!sprint || !sprint.id) return null

  const cleanId = String(sprint.id).trim()
  const resolvedProductId = String(productId || sprint.productId || '').trim()
  const isWebSquad = isAppWebSquad({
    squadId: resolvedProductId,
    squadName: portfolioName,
    productId: resolvedProductId,
  })
  let sourceRows = null
  let savedAudit = null
  let sprintLabel = sprint.detectedSprintName || sprint.name || cleanId

  // 1. RAM activa
  if (
    schemaStore?.activeSprintId === cleanId &&
    Array.isArray(schemaStore?.prunedRows) &&
    schemaStore.prunedRows.length > 0
  ) {
    sourceRows = schemaStore.prunedRows
    savedAudit = schemaStore.ingestionAudit || null
    sprintLabel = schemaStore.detectedSprintName || sprintLabel
  }

  // 2. Mapa en memoria
  if (!sourceRows && schemaStore?.sprintsDatasetMap?.[cleanId]) {
    const entry = schemaStore.sprintsDatasetMap[cleanId]
    if (Array.isArray(entry.prunedRows) && entry.prunedRows.length > 0) {
      sourceRows = entry.prunedRows
      savedAudit = entry.ingestionAudit || null
      sprintLabel = entry.detectedSprintName || entry.sprintName || sprintLabel
    }
  }

  // 3. Caché UTF-16 en localStorage (SOLO getItem, CERO setItem)
  if (!sourceRows) {
    const cachedUtf16 = readLocalStorageReadOnly(
      `${LOCAL_CACHE_SPRINT_KEY_PREFIX}${cleanId}`
    )
    if (cachedUtf16) {
      const unpacked = decompressFromLocalCache(cachedUtf16)
      if (unpacked && Array.isArray(unpacked.prunedRows) && unpacked.prunedRows.length > 0) {
        sourceRows = unpacked.prunedRows
        savedAudit = unpacked.ingestionAudit || null
        sprintLabel = unpacked.sprintName || sprintLabel
      }
    }
  }

  // 4. Payload Base64 en memoria de la entidad Sprint
  if (!sourceRows && sprint.compressedDatasetBase64) {
    const unpacked = decompressFromFirestore(sprint.compressedDatasetBase64)
    if (unpacked && Array.isArray(unpacked.prunedRows) && unpacked.prunedRows.length > 0) {
      sourceRows = unpacked.prunedRows
      savedAudit = unpacked.ingestionAudit || null
      sprintLabel = unpacked.sprintName || sprintLabel
    }
  }

  // 5. Respaldo directo en memoria cuando se evalúa inmediatamente tras subir el CSV
  if (!sourceRows && Array.isArray(fallbackRows) && fallbackRows.length > 0) {
    sourceRows = fallbackRows
    savedAudit = fallbackAudit || sprint.ingestionAuditSummary || null
  }

  if (!Array.isArray(sourceRows) || sourceRows.length === 0) {
    return null
  }

  // Reprocesamiento puro sobre clones en memoria conectado al contexto real del Squad
  const freshRows = reprocessStoredSprintRows(sourceRows, {
    targetSprintName: sprintLabel,
    previousAudit: savedAudit,
    squadId: resolvedProductId,
    squadName: portfolioName,
    productId: resolvedProductId,
  })

  const audit =
    freshRows.ingestionAudit ||
    savedAudit ||
    buildIngestionAuditFromRows(freshRows, {
      detectedSprintName: sprintLabel,
    })

  const advanced = runAllAdvancedMetrics(freshRows, {
    sprintId: cleanId,
    sprintName: sprintLabel,
    squadId: resolvedProductId,
    squadName: portfolioName,
    productId: resolvedProductId,
    isWebSquad,
  })

  const typeSummary = summarizeRowsByTaskType(freshRows)
  const coreKpis = advanced?.coreKpis || {}
  const coreSummary = advanced?.coreSummary || {}
  const exec = advanced?.executiveSummary || {}
  const kpis = advanced?.kpis || {}

  const rawColumnCount = Number(
    audit?.rawColumnCount ||
      sprint.csvColumnCount ||
      sprint.ingestionAuditSummary?.rawColumnCount ||
      0
  )
  const exportType = evaluateStrictExportModeFromSummary(
    audit,
    rawColumnCount,
    audit?.exportType ||
      sprint.csvExportType ||
      sprint.ingestionAuditSummary?.exportType ||
      ''
  )
  const shortFormat = formatShortExportMode(exportType)

  const inventory = Array.isArray(audit?.fieldInventory) ? audit.fieldInventory : []
  const presentFields = inventory
    .filter((f) => f.state === COLUMN_AUDIT_STATES.WITH_DATA)
    .map((f) => {
      const totalRows = Number(f.totalRows ?? f.totalCount ?? freshRows.length)
      return {
        key: f.key,
        label: f.label,
        state: f.state,
        detail: `${f.filledCount}/${totalRows}`,
      }
    })
  const emptyFields = inventory
    .filter((f) => f.state === COLUMN_AUDIT_STATES.EMPTY)
    .map((f) => ({
      key: f.key,
      label: f.label,
      state: f.state,
      detail: 'Presente vacía',
    }))
  const missingFields = inventory
    .filter((f) => f.state === COLUMN_AUDIT_STATES.MISSING)
    .map((f) => ({
      key: f.key,
      label: f.label,
      state: f.state,
      detail: 'Ausente',
    }))

  const kpi01 = coreKpis.kpi01 || {}
  const kpi02 = coreKpis.kpi02 || {}
  const kpi03 = coreKpis.kpi03 || {}
  const kpi04 = coreKpis.kpi04 || {}
  const kpi05 = coreKpis.kpi05 || {}
  const kpi06 = coreKpis.kpi06 || {}
  const kpi07 = coreKpis.kpi07 || {}

  const leadObj = kpis.adv01LeadTime || {}
  const leadDays =
    leadObj.evaluatedTasksCount > 0
      ? Number(leadObj.globalMedianDays ?? leadObj.globalAverageDays ?? 0)
      : 0

  const impactObj = kpis.adv03WeightedImpact || {}
  const depObj = kpis.adv05Dependencies || {}

  const officialTotalCount = Number(kpi05.totalTasksCount ?? freshRows.length)
  const deliverableTotalCount = Number(
    kpi01.totalTasksCount ?? exec.totalTasksCount ?? typeSummary.nonEpicRowsCount ?? 0
  )
  const huCategoryCount = Number(
    kpi05.byCategory?.['Historia de Usuario']?.count ?? typeSummary.userStoriesCount ?? 0
  )
  const techTaskCategoryCount = Number(
    kpi05.byCategory?.['Tarea Técnica']?.count ?? typeSummary.tasksCount ?? 0
  )
  const husTasksCount = huCategoryCount + techTaskCategoryCount
  const epicsCount = Number(
    kpi05.byCategory?.['Épica / Hito']?.count ?? typeSummary.epicsCount ?? 0
  )
  const totalBugsCount = Number(
    kpi07.totalReportedBugs ?? exec.totalBugsCount ?? typeSummary.bugsCount ?? 0
  )
  const unifiedGeneralProgress = Number(
    kpi01.weightedProgressPercent ??
      coreSummary.kpi01GeneralProgressPercent ??
      exec.generalProgressPercent ??
      0
  )
  const unifiedReadyToDeliver = Number(
    kpi02.readyToDeliverPercent ?? coreSummary.kpi02ReadyToDeliverPercent ?? 0
  )
  const stoppedPercent = Number(kpi04.stoppedPercent ?? 0)
  const stoppedCount = Number(kpi04.stoppedTasksCount ?? 0)
  const isMrMissing = (kpi03.mrCoverageStatus || 'SIN_DATOS_CSV') === 'SIN_DATOS_CSV'
  const mrSubLabel = isMrMissing
    ? 'MR sin datos (SIN_DATOS_CSV)'
    : `Cobertura MR: ${Number(kpi03.mrCoveragePercent ?? 0)}%`

  const versionsDetected = audit?.extractedTagsSummary?.versions || []
  const platformsDetected = audit?.extractedTagsSummary?.platforms || []

  const kpiCatalog = [
    {
      key: 'totalTasks',
      label: 'Total Tareas',
      numeric: officialTotalCount,
      display: `${officialTotalCount}`,
      sub: `${deliverableTotalCount} entregables evaluables · ${freshRows.length} filas CSV`,
      unit: '',
      decimals: 0,
      expectedMetaCols: ['sprints'],
    },
    {
      key: 'totalBugs',
      label: 'Total Bugs',
      numeric: totalBugsCount,
      display: `${totalBugsCount}`,
      sub: `${kpi07.resolvedBugsCount || 0} resueltos · ${kpi07.openBugsCount || 0} abiertos`,
      unit: '',
      decimals: 0,
      expectedMetaCols: ['taskType', 'sprints'],
    },
    {
      key: 'husAndTasks',
      label: 'HUs / Tareas',
      numeric: husTasksCount,
      display: `${husTasksCount}`,
      sub: `${huCategoryCount} Historias · ${techTaskCategoryCount} Tareas Técnicas`,
      unit: '',
      decimals: 0,
      expectedMetaCols: ['taskType', 'sprints'],
    },
    {
      key: 'epics',
      label: 'Épicas / Hitos',
      numeric: epicsCount,
      display: `${epicsCount}`,
      sub: `${kpi05.containerEpicsWithSubtasksCount || 0} contenedoras · ${kpi05.directDeliverableEpicsCount ?? epicsCount} directas`,
      unit: '',
      decimals: 0,
      expectedMetaCols: ['taskType', 'parentId', 'sprints'],
    },
    {
      key: 'completionRate',
      label: '% Avance General',
      numeric: unifiedGeneralProgress,
      display: `${unifiedGeneralProgress}%`,
      sub: `${kpi01.completedTasksCount || 0}/${deliverableTotalCount} aprobadas (100%) · Escala oficial (PR Aprob.=70%)`,
      unit: '%',
      decimals: 1,
      expectedMetaCols: ['parentId', 'sprints'],
    },
    {
      key: 'readyToDeliver',
      label: '% Listo para Entregar',
      numeric: unifiedReadyToDeliver,
      display: `${unifiedReadyToDeliver}%`,
      sub: `${kpi02.readyToDeliverCount || 0}/${deliverableTotalCount} en QA / Aprobado (Listo para QA + En QA + Aprobado)`,
      unit: '%',
      decimals: 1,
      expectedMetaCols: ['parentId', 'sprints'],
    },
    {
      key: 'cleanValuePoints',
      label: 'Valor Limpio (pts)',
      numeric: Number(exec.netCleanWeightedPoints || 0),
      display: `${Number(exec.netCleanWeightedPoints || 0)} pts`,
      sub: `Aprob: ${exec.approvedWeightedPoints || 0} pts · Bugs: ${exec.bugsWeightedPoints || 0} pts (${exec.weightedEffectivenessPercent || 0}% efect.)`,
      unit: 'pts',
      decimals: 1,
      expectedMetaCols: ['complexity', 'parentId', 'sprints'],
    },
    {
      key: 'constructionLeadTime',
      label: 'Tiempo Real de Construcción',
      numeric: Number(leadDays.toFixed(1)),
      display: `${Number(leadDays.toFixed(1))} días`,
      sub: `${leadObj.evaluatedTasksCount || 0} tareas medidas (Start Date → Fin DES)`,
      unit: 'días',
      decimals: 1,
      expectedMetaCols: ['startDate', 'devEndDate'],
    },
    {
      key: 'platformTagsShare',
      label: '% Plataforma / Tags',
      numeric: Number(depObj.transversalEffortPercent || 0),
      display: `${Number(depObj.transversalEffortPercent || 0)}%`,
      sub: `${depObj.tasksWithPlatformDependencyCount || 0} con plataforma · ${versionsDetected.length} versión(es) [${platformsDetected.join(', ') || 'Sin tags'}]`,
      unit: '%',
      decimals: 1,
      expectedMetaCols: ['tags', 'sprints'],
    },
    {
      key: 'qaRejectionsRework',
      label: 'Impedimentos / Gobernanza MR',
      numeric: stoppedPercent,
      display: `${stoppedPercent}% (${stoppedCount})`,
      sub: `${kpi04.rejectedCount || 0} rechaz. · ${kpi04.blockedCount || 0} bloq. · ${kpi04.pausedCount || 0} paus. · ${mrSubLabel}`,
      unit: '%',
      decimals: 1,
      expectedMetaCols: ['parentId', 'sprints', 'mrApprover'],
    },
  ]

  // Regla de exclusividad absoluta: Horas registradas SOLO visibles cuando el Squad es App Web
  if (isWebSquad) {
    const totalHoursDec = Number(kpi04.totalHoursDecimal || 0)
    kpiCatalog.push({
      key: 'webHoursLogged',
      label: 'Horas Invertidas (App Web)',
      numeric: totalHoursDec,
      display: kpi04.totalHoursFormatted || '0h 0m',
      sub: `Media: ${kpi04.averageHoursFormatted || '0h 0m'} · Recta final: ${kpi04.readyHoursPercent || 0}%`,
      unit: 'h',
      decimals: 2,
      expectedMetaCols: ['timeLogged', 'parentId', 'sprints'],
    })
  }

  const impactDevMap = new Map(
    (Array.isArray(impactObj.byDeveloper) ? impactObj.byDeveloper : []).map((d) => [
      String(d.developer || 'Sin asignar')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim(),
      d,
    ])
  )

  const kpi06Devs = Array.isArray(kpi06.developers) ? kpi06.developers : []
  const developerRows =
    kpi06Devs.length > 0
      ? kpi06Devs.map((d06) => {
          const normKey = String(d06.developer || d06.name || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim()
          const imp = impactDevMap.get(normKey) || {}
          const bugs = Array.isArray(d06.tasks)
            ? d06.tasks.filter((t) => t.agileTaskType === 'Bug / Error').length
            : Number(imp.bugsCount || 0)
          const totalAssigned = Number(d06.totalAssignedCount ?? d06.totalTasks ?? 0)
          const stories = Math.max(0, totalAssigned - bugs)
          return {
            developer: d06.developer || d06.name || 'Sin responsable',
            totalTasks: totalAssigned,
            storiesCount: stories,
            bugsCount: bugs,
            approvedStoriesCount: Number(d06.approvedCount ?? imp.approvedStoriesCount ?? 0),
            progressPercent: Number(d06.progressPercent || 0),
            netCleanPoints: Number(imp.netCleanPoints || 0),
            effectivenessPercent: Number(imp.effectivenessPercent || 0),
            formattedHours: isWebSquad ? d06.formattedHours || '0h 0m' : null,
          }
        })
      : (Array.isArray(impactObj.byDeveloper) ? impactObj.byDeveloper : []).map((dev) => {
          const stories = Number(dev.totalAssignedStoriesCount || 0)
          const bugs = Number(dev.bugsCount || 0)
          return {
            developer: dev.developer || 'Sin asignar',
            totalTasks: stories + bugs,
            storiesCount: stories,
            bugsCount: bugs,
            approvedStoriesCount: Number(dev.approvedStoriesCount || 0),
            progressPercent: 0,
            netCleanPoints: Number(dev.netCleanPoints || 0),
            effectivenessPercent: Number(dev.effectivenessPercent || 0),
            formattedHours: null,
          }
        })

  const tasks = freshRows.map((row) => buildTaskBreakdownItem(row))

  return {
    id: cleanId,
    name: sprint.name || sprintLabel,
    detectedSprintName: sprint.detectedSprintName || audit?.detectedSprintName || '',
    portfolioName,
    productId: resolvedProductId,
    isWebSquad,
    startDate: sprint.startDate || '',
    endDate: sprint.endDate || '',
    exportType,
    shortFormat,
    rawColumnCount,
    canonicalMatchedCount: Number(audit?.canonicalMatchedCount || 0),
    canonicalTotalCount: Number(audit?.canonicalTotalCount || 42),
    detectedHeaders: Array.isArray(audit?.detectedHeaders) ? audit.detectedHeaders : [],
    rowCount: freshRows.length,
    audit,
    inventory,
    presentFields,
    emptyFields,
    missingFields,
    typeSummary,
    kpiCatalog,
    developerRows,
    tasks,
    coreKpis,
    coreSummary,
    executiveSummary: exec,
    kpis,
  }
}

const HEADER_REGEX_BY_FIELD_KEY = Object.freeze({
  status: /^(status|estado)$/i,
  assignee: /^(assignee|assignees|personas?\s+asignadas?)$/i,
  parentId: /^(parent\s*id|id\s*padre)$/i,
  complexity: /complejidad|complexity/i,
  startDate: /^(start\s*date(\s*text)?|fecha\s*(de\s*)?inicio)$/i,
  devEndDate: /fecha\s*de\s*fin\s*\(?des\)?|fin\s*des/i,
  dateCreated: /^(date\s*created(\s*text)?|fecha\s*(de\s*)?creaci[oó]n)$/i,
  dateClosed: /^(date\s*(closed|done)(\s*text)?|fecha\s*(de\s*)?cierre)$/i,
  tags: /^(tags?|etiquetas?)$/i,
  taskType: /^(task\s*type|tipo\s*de\s*tarea|type|tipo)$/i,
  mrApprover: /aprobador\s*mr|mr\s*approver/i,
  timeLogged: /time\s*logged|tiempo\s*registrado|horas\s*invertidas/i,
  sprints: /^sprints?(\s*list)?$/i,
})

function hasPhysicalHeaderInAudit(audit, fieldKey) {
  const rx = HEADER_REGEX_BY_FIELD_KEY[fieldKey]
  if (rx && Array.isArray(audit?.detectedHeaders) && audit.detectedHeaders.length > 0) {
    if (audit.detectedHeaders.some((h) => rx.test(String(h || '').trim()))) {
      return true
    }
  }
  if (Array.isArray(audit?.fieldInventory)) {
    const inv = audit.fieldInventory.find((f) => f.key === fieldKey)
    if (inv) return inv.state !== COLUMN_AUDIT_STATES.MISSING
  }
  return false
}

function isColumnPresentInBothAudits(auditLeft, auditRight, fieldKey) {
  if (fieldKey === 'taskType') {
    const findState = (a) =>
      Array.isArray(a?.fieldInventory)
        ? a.fieldInventory.find((f) => f.key === 'taskType')?.state || ''
        : ''
    const stL = findState(auditLeft)
    const stR = findState(auditRight)
    if (stL && stR) {
      return stL === COLUMN_AUDIT_STATES.WITH_DATA && stR === COLUMN_AUDIT_STATES.WITH_DATA
    }
  }
  return (
    hasPhysicalHeaderInAudit(auditLeft, fieldKey) &&
    hasPhysicalHeaderInAudit(auditRight, fieldKey)
  )
}

function isFieldMissingOrEmptyAsymmetric(auditLeft, auditRight, fieldKey) {
  const findState = (audit) => {
    if (!audit || !Array.isArray(audit.fieldInventory)) return ''
    return audit.fieldInventory.find((f) => f.key === fieldKey)?.state || ''
  }
  const stL = findState(auditLeft)
  const stR = findState(auditRight)
  if (stL && stR) {
    const missingL = stL === COLUMN_AUDIT_STATES.MISSING
    const missingR = stR === COLUMN_AUDIT_STATES.MISSING
    if (missingL !== missingR) return true
    // Para Task Type / Type: ClickUp exporta `Type` presente pero 100% vacía en Solo Visibles
    if (fieldKey === 'taskType' && stL !== stR) return true
    return false
  }
  const hasL = hasPhysicalHeaderInAudit(auditLeft, fieldKey)
  const hasR = hasPhysicalHeaderInAudit(auditRight, fieldKey)
  return hasL !== hasR
}

function collectOmittedShortExportColumns(leftSnap, rightSnap) {
  const auditL = leftSnap?.audit
  const auditR = rightSnap?.audit
  const omittedSet = new Set()

  const auxiliaryChecks = [
    { key: 'tags', label: 'Tags' },
    { key: 'dateCreated', label: 'Date Created' },
    { key: 'dateClosed', label: 'Date Closed' },
    { key: 'taskType', label: 'Task Type' },
    { key: 'mrApprover', label: 'Aprobador MR' },
    { key: 'sprints', label: 'Sprints' },
  ]
  if (leftSnap?.isWebSquad || rightSnap?.isWebSquad) {
    auxiliaryChecks.push({ key: 'timeLogged', label: 'Time Logged' })
  }

  for (const item of auxiliaryChecks) {
    if (isFieldMissingOrEmptyAsymmetric(auditL, auditR, item.key)) {
      omittedSet.add(item.label)
    }
  }

  const invL = Array.isArray(leftSnap?.inventory) ? leftSnap.inventory : []
  const invMapR = new Map((rightSnap?.inventory || []).map((f) => [f.key, f]))
  for (const fL of invL) {
    const fR = invMapR.get(fL.key)
    if (!fR) continue
    const missingL = fL.state === COLUMN_AUDIT_STATES.MISSING
    const missingR = fR.state === COLUMN_AUDIT_STATES.MISSING
    if (missingL !== missingR) {
      omittedSet.add(fL.label)
    }
  }

  return Array.from(omittedSet)
}

function formatSignedDelta(delta, unit = '', decimals = 0) {
  const num = Number(delta || 0)
  if (Math.abs(num) < 0.0001) {
    return '0'
  }
  const rounded = decimals > 0 ? Number(num.toFixed(decimals)) : Math.round(num)
  const sign = rounded > 0 ? '+' : ''
  return unit ? `${sign}${rounded} ${unit}`.trim() : `${sign}${rounded}`
}

/**
 * Cruza en modo Ventana Dividida (50% / 50%) la Parte 1 (Izquierda) frente a la
 * Parte 2 (Derecha), alineando fila por fila columnas, KPIs, desarrolladores y tareas.
 *
 * @param {Object} leftSnap - Instantánea del Sprint 1 (Lado Izquierdo / Parte 1)
 * @param {Object} rightSnap - Instantánea del Sprint 2 (Lado Derecho / Parte 2)
 * @returns {Object|null} Modelo sincronizado para UI dividida y exportación Markdown
 */
export function compareSprintsSplitParity(leftSnap, rightSnap) {
  if (!leftSnap || !rightSnap) return null

  const auditL = leftSnap.audit
  const auditR = rightSnap.audit
  const isAsym = (fieldKey) => isFieldMissingOrEmptyAsymmetric(auditL, auditR, fieldKey)

  // 1. Inventario alineado de los 15 campos operativos clave
  const invMapR = new Map((rightSnap.inventory || []).map((f) => [f.key, f]))
  const alignedFieldStates = (leftSnap.inventory || []).map((fL) => {
    const fR = invMapR.get(fL.key) || {
      key: fL.key,
      label: fL.label,
      state: COLUMN_AUDIT_STATES.MISSING,
      filledCount: 0,
      totalRows: rightSnap.rowCount,
    }
    const formatStateText = (f, fallbackRowCount) => {
      if (f.state === COLUMN_AUDIT_STATES.WITH_DATA) {
        const totalRows = Number(f.totalRows ?? f.totalCount ?? fallbackRowCount ?? 0)
        return `Presente (${f.filledCount}/${totalRows})`
      }
      if (f.state === COLUMN_AUDIT_STATES.EMPTY) return 'Vacía (0 datos)'
      return 'Ausente en CSV'
    }
    return {
      key: fL.key,
      label: fL.label,
      leftState: fL.state,
      leftText: formatStateText(fL, leftSnap.rowCount),
      rightState: fR.state,
      rightText: formatStateText(fR, rightSnap.rowCount),
      hasDiff: fL.state !== fR.state,
    }
  })

  // 2. KPIs alineados fila por fila (Parte 1 vs Parte 2 + Delta Δ)
  const rightKpiMap = new Map(rightSnap.kpiCatalog.map((k) => [k.key, k]))
  const alignedKpiRows = leftSnap.kpiCatalog.map((kL) => {
    const kR = rightKpiMap.get(kL.key) || kL
    const rawDelta = Number(
      (kR.numeric - kL.numeric).toFixed(kL.decimals > 0 ? kL.decimals : 2)
    )
    const hasDiff = Math.abs(rawDelta) >= 0.001 || kL.display !== kR.display
    const isExpectedMeta =
      hasDiff &&
      kL.expectedMetaCols.length > 0 &&
      kL.expectedMetaCols.some((colKey) => isAsym(colKey))

    let causeNote = 'Sin variación (Paridad exacta)'
    if (hasDiff) {
      if (isExpectedMeta) {
        const colNames = kL.expectedMetaCols.join(', ')
        causeNote = `Variación esperada por disponibilidad asimétrica de columna (${colNames})`
      } else {
        causeNote = 'Discrepancia directa entre ambos cortes'
      }
    }

    return {
      key: kL.key,
      label: kL.label,
      leftDisplay: kL.display,
      leftSub: kL.sub,
      rightDisplay: kR.display,
      rightSub: kR.sub,
      hasDiff,
      isExpectedMeta,
      deltaNumeric: rawDelta,
      deltaText: hasDiff
        ? `Δ ${formatSignedDelta(rawDelta, kL.unit, kL.decimals)}`
        : 'Δ 0',
      deltaTone: !hasDiff ? 'emerald' : isExpectedMeta ? 'amber' : 'rose',
      causeNote,
    }
  })

  // 3. Distribución por Desarrollador alineada fila por fila
  const devOrder = []
  const devSeen = new Set()
  for (const d of [...leftSnap.developerRows, ...rightSnap.developerRows]) {
    const norm = d.developer.toLowerCase()
    if (!devSeen.has(norm)) {
      devSeen.add(norm)
      devOrder.push({ norm, displayName: d.developer })
    }
  }
  const leftDevMap = new Map(
    leftSnap.developerRows.map((d) => [d.developer.toLowerCase(), d])
  )
  const rightDevMap = new Map(
    rightSnap.developerRows.map((d) => [d.developer.toLowerCase(), d])
  )
  const emptyDev = (name) => ({
    developer: name,
    totalTasks: 0,
    storiesCount: 0,
    bugsCount: 0,
    approvedStoriesCount: 0,
    progressPercent: 0,
    netCleanPoints: 0,
    effectivenessPercent: 0,
    formattedHours: null,
  })

  const alignedDeveloperRows = devOrder.map(({ norm, displayName }) => {
    const dL = leftDevMap.get(norm) || emptyDev(displayName)
    const dR = rightDevMap.get(norm) || emptyDev(displayName)
    const deltaTasks = dR.totalTasks - dL.totalTasks
    const deltaBugs = dR.bugsCount - dL.bugsCount
    const deltaProg = Number((dR.progressPercent - dL.progressPercent).toFixed(1))
    const deltaPts = Number((dR.netCleanPoints - dL.netCleanPoints).toFixed(1))
    const hoursDiff =
      Boolean(leftSnap.isWebSquad || rightSnap.isWebSquad) &&
      (dL.formattedHours || '0h 0m') !== (dR.formattedHours || '0h 0m')
    const hasDiff =
      deltaTasks !== 0 ||
      deltaBugs !== 0 ||
      Math.abs(deltaProg) >= 0.01 ||
      Math.abs(deltaPts) >= 0.01 ||
      dL.approvedStoriesCount !== dR.approvedStoriesCount ||
      hoursDiff

    const onlyPointsOrParentDiff =
      hasDiff &&
      !hoursDiff &&
      ((deltaTasks === 0 && deltaBugs === 0 && Math.abs(deltaProg) < 0.01 && isAsym('complexity')) ||
        ((deltaTasks !== 0 || Math.abs(deltaProg) >= 0.01) && (isAsym('parentId') || isAsym('sprints') || isAsym('mrApprover'))))

    const deltaChips = []
    if (deltaTasks !== 0) deltaChips.push(`Δ ${formatSignedDelta(deltaTasks)} tareas`)
    if (deltaBugs !== 0) deltaChips.push(`Δ ${formatSignedDelta(deltaBugs)} bugs`)
    if (Math.abs(deltaProg) >= 0.01) {
      deltaChips.push(`Δ ${formatSignedDelta(deltaProg, '%', 1)}`)
    }
    if (Math.abs(deltaPts) >= 0.01) {
      deltaChips.push(`Δ ${formatSignedDelta(deltaPts, 'pts', 1)}`)
    }
    if (hoursDiff) {
      deltaChips.push(`Δ Horas (${dL.formattedHours || '0h 0m'} → ${dR.formattedHours || '0h 0m'})`)
    }

    return {
      key: norm,
      developer: displayName,
      left: dL,
      right: dR,
      hasDiff,
      isExpectedMeta: onlyPointsOrParentDiff,
      deltaTone: !hasDiff
        ? 'emerald'
        : onlyPointsOrParentDiff
          ? 'amber'
          : 'rose',
      deltaSummary: deltaChips.join(' · ') || 'Δ 0',
    }
  })

  // 4. Cruce de Tareas por `Task ID` + Respaldo por Título Normalizado
  const leftTasks = leftSnap.tasks
  const rightTasks = rightSnap.tasks
  const unmatchedRightIdx = new Set(rightTasks.map((_, idx) => idx))
  const rightIdMap = new Map()
  rightTasks.forEach((t, idx) => {
    if (t.taskId && t.taskId !== 'SIN-ID' && !rightIdMap.has(t.taskId)) {
      rightIdMap.set(t.taskId, idx)
    }
  })

  const alignedTaskRows = []
  const pendingLeftIdx = []

  leftTasks.forEach((tL, idxL) => {
    if (tL.taskId && tL.taskId !== 'SIN-ID' && rightIdMap.has(tL.taskId)) {
      const idxR = rightIdMap.get(tL.taskId)
      if (unmatchedRightIdx.has(idxR)) {
        unmatchedRightIdx.delete(idxR)
        alignedTaskRows.push({
          matchMode: 'TASK_ID',
          left: tL,
          right: rightTasks[idxR],
        })
        return
      }
    }
    pendingLeftIdx.push(idxL)
  })

  for (const idxL of pendingLeftIdx) {
    const tL = leftTasks[idxL]
    const normTitleL = normalizeTaskTitleForMatch(tL.title)
    let foundIdxR = -1
    if (normTitleL) {
      for (const candIdxR of unmatchedRightIdx) {
        if (normalizeTaskTitleForMatch(rightTasks[candIdxR].title) === normTitleL) {
          foundIdxR = candIdxR
          break
        }
      }
    }
    if (foundIdxR !== -1) {
      unmatchedRightIdx.delete(foundIdxR)
      alignedTaskRows.push({
        matchMode: 'NORMALIZED_TITLE',
        left: tL,
        right: rightTasks[foundIdxR],
      })
    } else {
      alignedTaskRows.push({
        matchMode: 'ONLY_LEFT',
        left: tL,
        right: null,
      })
    }
  }

  for (const idxR of unmatchedRightIdx) {
    alignedTaskRows.push({
      matchMode: 'ONLY_RIGHT',
      left: null,
      right: rightTasks[idxR],
    })
  }

  // Enriquecer cada fila alineada con diagnósticos y badges Δ
  const classificationMismatches = []
  const fieldMismatches = []
  const presenceMismatches = []
  const sharedColumnDiffMap = new Map()
  const addSharedColDiff = (label) => {
    sharedColumnDiffMap.set(label, (sharedColumnDiffMap.get(label) || 0) + 1)
  }
  const isColInBoth = (fieldKey) => isColumnPresentInBothAudits(auditL, auditR, fieldKey)

  let macroTypeDiscrepancyCount = 0
  let subtypeEquivalenceCount = 0
  let unexpectedFieldDiffTasksCount = 0
  let expectedMetaFieldDiffTasksCount = 0
  let sharedColumnDiffCellsCount = 0

  const enrichedTaskRows = alignedTaskRows.map((entry, idx) => {
    const { matchMode, left: tL, right: tR } = entry
    const rowKey = `${matchMode}-${tL?.taskId || 'none'}-${tR?.taskId || 'none'}-${idx}`

    if (matchMode === 'ONLY_LEFT' || matchMode === 'ONLY_RIGHT') {
      const refTask = tL || tR
      presenceMismatches.push({
        side: matchMode,
        taskId: refTask.taskId,
        title: refTask.title,
        shortType: refTask.shortType,
        statusLabel: refTask.statusLabel,
      })
      return {
        rowKey,
        matchMode,
        taskId: refTask.taskId,
        title: refTask.title,
        left: tL,
        right: tR,
        hasDiff: true,
        hasCriticalDiscrepancy: true,
        diffBadges: [
          {
            field: 'Presencia',
            label:
              matchMode === 'ONLY_LEFT'
                ? 'Δ Ausente en Parte 2'
                : 'Δ Ausente en Parte 1',
            tone: 'rose',
          },
        ],
      }
    }

    const diffBadges = []
    const fieldDiffDetails = []

    // ID distinto (emparejada por título)
    if (matchMode === 'NORMALIZED_TITLE' && tL.taskId !== tR.taskId) {
      sharedColumnDiffCellsCount += 1
      addSharedColDiff('Task ID')
      diffBadges.push({
        field: 'Task ID',
        label: `Δ ID: #${tL.taskId} → #${tR.taskId}`,
        tone: 'rose',
      })
      fieldDiffDetails.push({
        field: 'Task ID',
        leftVal: tL.taskId,
        rightVal: tR.taskId,
        isExpectedMeta: false,
      })
    }

    // Clasificación de Tipo (HU vs Bug vs Task vs Épica)
    const macroDiff = tL.macroKey !== tR.macroKey
    const shortTypeDiff = tL.shortType !== tR.shortType
    const granularDiff = shortTypeDiff || tL.granularKey !== tR.granularKey
    if (granularDiff) {
      const expectedSubtype = !macroDiff && isAsym('taskType')
      if (macroDiff) {
        macroTypeDiscrepancyCount += 1
      } else {
        subtypeEquivalenceCount += 1
      }
      diffBadges.push({
        field: 'Tipo',
        label: `Δ Tipo: ${tL.shortType} → ${tR.shortType}`,
        tone: macroDiff ? 'rose' : expectedSubtype ? 'amber' : 'rose',
      })
      if (shortTypeDiff || macroDiff) {
        classificationMismatches.push({
          taskId: tL.taskId,
          title: tR.title || tL.title,
          leftType: tL.shortType,
          leftGranular: tL.granularLabel,
          leftSource: tL.classificationSource,
          rightType: tR.shortType,
          rightGranular: tR.granularLabel,
          rightSource: tR.classificationSource,
          isMacroDiscrepancy: macroDiff,
        })
      }
    }

    // Status homologado (presente en ambos CSV)
    if (tL.statusKey !== tR.statusKey) {
      if (!isAsym('status')) {
        sharedColumnDiffCellsCount += 1
        addSharedColDiff('Status')
      }
      diffBadges.push({
        field: 'Status',
        label: `Δ Status: ${tL.statusLabel} → ${tR.statusLabel}`,
        tone: 'rose',
      })
      fieldDiffDetails.push({
        field: 'Status Homologado',
        leftVal: tL.statusLabel,
        rightVal: tR.statusLabel,
        isExpectedMeta: false,
      })
    }

    // Assignee
    if (tL.assigneeKey !== tR.assigneeKey) {
      const inheritedParentAsym =
        isAsym('parentId') &&
        ((tL.assigneeInherited && tR.assigneeKey === 'sin asignar') ||
          (tR.assigneeInherited && tL.assigneeKey === 'sin asignar'))
      const expectedAssig = inheritedParentAsym || isAsym('assignee')
      if (isColInBoth('assignee') && !inheritedParentAsym) {
        sharedColumnDiffCellsCount += 1
        addSharedColDiff('Assignee')
      }
      diffBadges.push({
        field: 'Assignee',
        label: `Δ Assignee: ${tL.assigneeSummary} → ${tR.assigneeSummary}`,
        tone: expectedAssig ? 'amber' : 'rose',
      })
      fieldDiffDetails.push({
        field: 'Assignee',
        leftVal: tL.assigneeSummary,
        rightVal: tR.assigneeSummary,
        isExpectedMeta: expectedAssig,
        cause: inheritedParentAsym ? 'Herencia de subtarea vía Parent ID' : '',
      })
    }

    // Parent ID / Jerarquía
    if (tL.parentSignature !== tR.parentSignature) {
      const expectedParent = isAsym('parentId')
      if (isColInBoth('parentId') && tL.parentId !== tR.parentId) {
        sharedColumnDiffCellsCount += 1
        addSharedColDiff('Parent ID')
      }
      diffBadges.push({
        field: 'Parent ID',
        label: `Δ Jerarquía: ${tL.parentSummary} → ${tR.parentSummary}`,
        tone: expectedParent ? 'amber' : 'rose',
      })
      fieldDiffDetails.push({
        field: 'Parent ID / Jerarquía',
        leftVal: tL.parentSummary,
        rightVal: tR.parentSummary,
        isExpectedMeta: expectedParent,
      })
    }

    // Complejidad
    if (tL.complexity !== tR.complexity) {
      const expectedComp = isAsym('complexity')
      if (isColInBoth('complexity')) {
        sharedColumnDiffCellsCount += 1
        addSharedColDiff('Complejidad')
      }
      diffBadges.push({
        field: 'Complejidad',
        label: `Δ Complejidad: ${tL.complexity} (${tL.points}p) → ${tR.complexity} (${tR.points}p)`,
        tone: expectedComp ? 'amber' : 'rose',
      })
      fieldDiffDetails.push({
        field: 'Complejidad',
        leftVal: `${tL.complexity} (${tL.points} pts)`,
        rightVal: `${tR.complexity} (${tR.points} pts)`,
        isExpectedMeta: expectedComp,
      })
    }

    // Fechas (Start Date, Fecha de Fin DES y Date Closed opcional)
    if (tL.datesSignature !== tR.datesSignature) {
      const startDiff = tL.datesObj.start !== tR.datesObj.start
      const devEndDiff = tL.datesObj.devEnd !== tR.datesObj.devEnd
      const closedDiff = tL.datesObj.closed !== tR.datesObj.closed

      if (startDiff && isColInBoth('startDate')) {
        sharedColumnDiffCellsCount += 1
        addSharedColDiff('Start Date')
      }
      if (devEndDiff && isColInBoth('devEndDate')) {
        sharedColumnDiffCellsCount += 1
        addSharedColDiff('Fecha de Fin (DES)')
      }
      if (closedDiff && isColInBoth('dateClosed')) {
        sharedColumnDiffCellsCount += 1
        addSharedColDiff('Date Closed')
      }

      const expectedDates =
        (!startDiff || isAsym('startDate')) &&
        (!devEndDiff || isAsym('devEndDate')) &&
        (!closedDiff || isAsym('dateClosed') || isAsym('devEndDate'))
      diffBadges.push({
        field: 'Fechas',
        label: 'Δ Fechas',
        tone: expectedDates ? 'amber' : 'rose',
      })
      fieldDiffDetails.push({
        field: 'Fechas',
        leftVal: tL.datesSummary,
        rightVal: tR.datesSummary,
        isExpectedMeta: expectedDates,
      })
    }

    // Aprobador MR (cuando está presente en ambos CSV)
    if (tL.mrApproverKey !== tR.mrApproverKey) {
      const expectedMr = isAsym('mrApprover')
      if (isColInBoth('mrApprover')) {
        sharedColumnDiffCellsCount += 1
        addSharedColDiff('Aprobador MR')
      }
      diffBadges.push({
        field: 'Aprobador MR',
        label: `Δ MR: ${tL.mrApproverSummary} → ${tR.mrApproverSummary}`,
        tone: expectedMr ? 'amber' : 'rose',
      })
      fieldDiffDetails.push({
        field: 'Aprobador MR',
        leftVal: tL.mrApproverSummary,
        rightVal: tR.mrApproverSummary,
        isExpectedMeta: expectedMr,
      })
    }

    // Tags / Versiones (salvaguarda crítica: omitido en vista corta NO rompe paridad)
    if (tL.tagsSignature !== tR.tagsSignature) {
      const expectedTags = isAsym('tags')
      if (isColInBoth('tags')) {
        sharedColumnDiffCellsCount += 1
        addSharedColDiff('Tags')
      }
      diffBadges.push({
        field: 'Tags',
        label: 'Δ Tags / Versión',
        tone: expectedTags ? 'amber' : 'rose',
      })
      fieldDiffDetails.push({
        field: 'Tags / Versiones',
        leftVal: tL.tagsSummary,
        rightVal: tR.tagsSummary,
        isExpectedMeta: expectedTags,
      })
    }

    const hasUnexpectedFieldDiff = fieldDiffDetails.some((d) => !d.isExpectedMeta)
    if (fieldDiffDetails.length > 0) {
      if (hasUnexpectedFieldDiff) unexpectedFieldDiffTasksCount += 1
      else expectedMetaFieldDiffTasksCount += 1

      fieldMismatches.push({
        taskId: tL.taskId,
        title: tR.title || tL.title,
        hasUnexpectedFieldDiff,
        diffs: fieldDiffDetails,
      })
    }

    const hasDiff = diffBadges.length > 0
    const hasCriticalDiscrepancy = shortTypeDiff || macroDiff || hasUnexpectedFieldDiff

    return {
      rowKey,
      matchMode,
      taskId: tL.taskId,
      title: tR.title || tL.title,
      left: tL,
      right: tR,
      hasDiff,
      hasCriticalDiscrepancy,
      diffBadges,
    }
  })

  // 5. Resumen Estructurado de Veredicto Estricto (`verdictSummary`: PARIDAD OK vs SIN PARIDAD)
  const CORE_VERDICT_KPI_KEYS = new Set([
    'totalTasks',
    'totalBugs',
    'husAndTasks',
    'epics',
    'completionRate',
    'readyToDeliver',
    'cleanValuePoints',
    'constructionLeadTime',
    'qaRejectionsRework',
    'webHoursLogged',
  ])

  const failedCoreKpiRows = alignedKpiRows.filter((k) => {
    if (!k.hasDiff) return false
    if (CORE_VERDICT_KPI_KEYS.has(k.key)) return true
    if (k.key === 'platformTagsShare' && isColInBoth('tags')) return true
    return false
  })

  const diffDeveloperRows = alignedDeveloperRows.filter((d) => d.hasDiff)
  const failedKpisCount =
    failedCoreKpiRows.length + (diffDeveloperRows.length > 0 ? 1 : 0)

  const rowCountDiff = Math.abs(leftSnap.rowCount - rightSnap.rowCount)
  const presenceDiscrepancyCount = Math.max(presenceMismatches.length, rowCountDiff)
  const inconsistentFieldsCount =
    sharedColumnDiffCellsCount +
    presenceDiscrepancyCount +
    classificationMismatches.length

  const omittedColumns = collectOmittedShortExportColumns(leftSnap, rightSnap)

  const isParityOk =
    failedKpisCount === 0 &&
    leftSnap.rowCount === rightSnap.rowCount &&
    presenceMismatches.length === 0 &&
    classificationMismatches.length === 0 &&
    sharedColumnDiffCellsCount === 0

  const verdictReasons = []
  if (!isParityOk) {
    // 1) Hasta 2 KPIs troncales prioritarios primero para visibilidad ejecutiva inmediata
    const priorityOrder = [
      'completionRate',
      'totalTasks',
      'totalBugs',
      'husAndTasks',
      'epics',
      'readyToDeliver',
      'cleanValuePoints',
      'constructionLeadTime',
      'qaRejectionsRework',
      'webHoursLogged',
      'platformTagsShare',
    ]
    const sortedFailedKpis = [...failedCoreKpiRows].sort(
      (a, b) => priorityOrder.indexOf(a.key) - priorityOrder.indexOf(b.key)
    )
    const headlineKpis = sortedFailedKpis.slice(0, 2)
    const remainingKpis = sortedFailedKpis.slice(2)

    for (const k of headlineKpis) {
      verdictReasons.push(
        `${k.label} varía de ${k.leftDisplay} a ${k.rightDisplay} (${k.deltaText})`
      )
    }

    // 2) Filas faltantes / sobrantes
    if (rowCountDiff > 0) {
      verdictReasons.push(
        `${rowCountDiff} ${rowCountDiff === 1 ? 'fila adicional' : 'filas adicionales'} en uno de los archivos (${leftSnap.rowCount} vs ${rightSnap.rowCount} tareas)`
      )
    } else if (presenceMismatches.length > 0) {
      verdictReasons.push(
        `${presenceMismatches.length} ${presenceMismatches.length === 1 ? 'tarea no coincide' : 'tareas no coinciden'} en Task ID ni título entre ambos archivos`
      )
    }

    // 3) Incongruencias de clasificación (HU vs Bug vs Task vs Épica)
    if (classificationMismatches.length > 0) {
      const uniquePairs = Array.from(
        new Set(classificationMismatches.map((c) => `${c.leftType} vs ${c.rightType}`))
      )
      const pairSample = uniquePairs.slice(0, 2).join(', ')
      const taskTypeCause = isAsym('taskType') ? ' por falta de columna Task Type' : ''
      verdictReasons.push(
        classificationMismatches.length === 1
          ? `1 tarea cambió de clasificación (${pairSample})${taskTypeCause}`
          : `${classificationMismatches.length} tareas cambiaron de clasificación (${pairSample})${taskTypeCause}`
      )
    }

    // 4) Diferencias reales en columnas presentes en ambos CSVs
    for (const [colLabel, count] of sharedColumnDiffMap.entries()) {
      if (count <= 0) continue
      verdictReasons.push(
        count === 1
          ? `1 tarea tiene diferente ${colLabel} entre ambos CSV`
          : `${count} tareas tienen diferente ${colLabel} entre ambos CSV`
      )
    }

    // 5) Resto de KPIs con variación + distribución por desarrollador
    for (const k of remainingKpis) {
      verdictReasons.push(
        `${k.label} varía de ${k.leftDisplay} a ${k.rightDisplay} (${k.deltaText})`
      )
    }

    if (diffDeveloperRows.length > 0) {
      verdictReasons.push(
        diffDeveloperRows.length === 1
          ? `1 desarrollador presenta variación en carga o % de avance (${diffDeveloperRows[0].developer})`
          : `${diffDeveloperRows.length} desarrolladores presentan variación en carga o % de avance`
      )
    }
  }

  const completionKpiRow = alignedKpiRows.find((k) => k.key === 'completionRate')
  const verdictSummary = {
    isParityOk,
    statusCode: isParityOk ? 'PARITY_OK' : 'NO_PARITY',
    title: isParityOk ? 'PARIDAD VERIFICADA · Δ 0' : 'SIN PARIDAD DETECTADA',
    badgeLabel: isParityOk ? 'Δ 0 EN INDICADORES CLAVE' : 'SIN PARIDAD',
    failedKpisCount,
    inconsistentFieldsCount,
    reasons: verdictReasons,
    omittedColumns,
    meta: {
      rowCount: leftSnap.rowCount,
      rightRowCount: rightSnap.rowCount,
      progressDisplay: completionKpiRow?.leftDisplay || '0%',
      developersCount: alignedDeveloperRows.length,
      leftName: leftSnap.name,
      rightName: rightSnap.name,
      leftFormat: leftSnap.shortFormat,
      rightFormat: rightSnap.shortFormat,
      isFormatPair:
        leftSnap.exportType &&
        rightSnap.exportType &&
        leftSnap.exportType !== rightSnap.exportType,
      leftExportProfile: leftSnap.audit?.csvExportProfile || null,
      rightExportProfile: rightSnap.audit?.csvExportProfile || null,
    },
    qualityKpiFieldsAudit:
      leftSnap.audit?.qualityKpiFieldsAudit ||
      rightSnap.audit?.qualityKpiFieldsAudit ||
      null,
  }

  // 6. Semáforo Global (sincronizado con verdictSummary)
  const hasAnyDiff =
    alignedKpiRows.some((k) => k.hasDiff) ||
    alignedFieldStates.some((f) => f.hasDiff) ||
    enrichedTaskRows.some((t) => t.hasDiff)

  let semaphoreState = PARITY_SEMAPHORE_STATES.FULL_PARITY
  let semaphoreReason =
    '100% de coincidencia en filas, clasificación de tipos, estados, KPIs y metadatos operativos.'

  if (!isParityOk) {
    semaphoreState = PARITY_SEMAPHORE_STATES.DISCREPANCY
    semaphoreReason =
      verdictReasons.length > 0
        ? `Se detectó: ${verdictReasons.slice(0, 4).join(' · ')}.`
        : 'Se detectaron discrepancias en KPIs troncales, clasificación o campos compartidos.'
  } else if (hasAnyDiff || omittedColumns.length > 0 || expectedMetaFieldDiffTasksCount > 0) {
    semaphoreState = PARITY_SEMAPHORE_STATES.EXPECTED_VARIATION
    semaphoreReason = `Conteos funcionales (Tareas, Bugs, HUs/Tareas, Épicas, % Avance y carga por desarrollador) cuadran al 100% (Δ 0). Las únicas diferencias provienen de columnas no incluidas en la vista corta (${omittedColumns.join(', ') || 'metadatos opcionales'}).`
  }

  return {
    generatedAt: new Date().toISOString(),
    left: leftSnap,
    right: rightSnap,
    verdictSummary,
    semaphore: {
      ...PARITY_SEMAPHORE_META[semaphoreState],
      reason: semaphoreReason,
    },
    alignedFieldStates,
    alignedKpiRows,
    alignedDeveloperRows,
    alignedTaskRows: enrichedTaskRows,
    onlyDiffTaskRows: enrichedTaskRows.filter((r) => r.hasDiff),
    classificationMismatches,
    fieldMismatches,
    presenceMismatches,
    counts: {
      totalAlignedTasks: enrichedTaskRows.length,
      diffTasksCount: enrichedTaskRows.filter((r) => r.hasDiff).length,
      diffKpisCount: alignedKpiRows.filter((k) => k.hasDiff).length,
      diffDevsCount: alignedDeveloperRows.filter((d) => d.hasDiff).length,
      diffFieldsCount: alignedFieldStates.filter((f) => f.hasDiff).length,
      failedCoreKpisCount: failedKpisCount,
      inconsistentFieldsCount,
    },
  }
}

function sanitizeMdCell(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim()
}

function renderSingleSprintMarkdownSection(partNumber, snap) {
  const presentNames = snap.presentFields.map((f) => `${f.label} (${f.detail})`).join(', ') || 'Ninguna'
  const missingNames = [
    ...snap.missingFields.map((f) => `${f.label} (Ausente)`),
    ...snap.emptyFields.map((f) => `${f.label} (Vacía)`),
  ].join(', ') || 'Ninguna (15/15 con datos)'

  const lines = [
    `# PARTE ${partNumber}: REPORTE SPRINT ${partNumber} — ${snap.name} (${snap.shortFormat})`,
    ``,
    `## ${partNumber}.1 Metadatos del CSV`,
    `- **Portafolio:** ${snap.portfolioName}`,
    `- **Formato Detectado:** \`${snap.shortFormat}\``,
    `- **Columnas Leídas:** ${snap.rawColumnCount} columnas brutas (${snap.canonicalMatchedCount}/${snap.canonicalTotalCount} canónicas del diccionario)`,
    `- **Total de Filas Hidratadas:** ${snap.rowCount} tareas`,
    `- **Campos Operativos con Datos (${snap.presentFields.length}/15):** ${presentNames}`,
    `- **Campos Operativos Ausentes o Vacíos (${snap.missingFields.length + snap.emptyFields.length}/15):** ${missingNames}`,
    ``,
    `## ${partNumber}.2 KPIs Calculados y Conteos por Tipo`,
    `| KPI / Indicador | Valor Calculado | Detalle Operativo |`,
    `| :--- | :---: | :--- |`,
  ]

  for (const kpi of snap.kpiCatalog) {
    lines.push(
      `| **${sanitizeMdCell(kpi.label)}** | \`${sanitizeMdCell(kpi.display)}\` | ${sanitizeMdCell(kpi.sub)} |`
    )
  }

  lines.push(
    ``,
    `### Distribución de Carga por Desarrollador (Sprint ${partNumber})`,
    snap.isWebSquad
      ? `| Desarrollador | Total Tareas | HUs / Tasks | Bugs | Aprobadas | % Avance Oficial | Horas (App Web) | Valor Limpio (pts) |`
      : `| Desarrollador | Total Tareas | HUs / Tasks | Bugs | Aprobadas | % Avance Oficial | Valor Limpio (pts) | % Efectividad |`,
    `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`
  )

  if (snap.developerRows.length === 0) {
    lines.push(`| _Sin desarrolladores detectados_ | 0 | 0 | 0 | 0 | 0% | ${snap.isWebSquad ? '0h 0m' : '0 pts'} | ${snap.isWebSquad ? '0 pts' : '0%'} |`)
  } else {
    for (const d of snap.developerRows) {
      lines.push(
        snap.isWebSquad
          ? `| **${sanitizeMdCell(d.developer)}** | ${d.totalTasks} | ${d.storiesCount} | ${d.bugsCount} | ${d.approvedStoriesCount} | ${d.progressPercent}% | ${sanitizeMdCell(d.formattedHours || '0h 0m')} | ${d.netCleanPoints} pts |`
          : `| **${sanitizeMdCell(d.developer)}** | ${d.totalTasks} | ${d.storiesCount} | ${d.bugsCount} | ${d.approvedStoriesCount} | ${d.progressPercent}% | ${d.netCleanPoints} pts | ${d.effectivenessPercent}% |`
      )
    }
  }

  lines.push(
    ``,
    `## ${partNumber}.3 Desglose Completo de Tareas (${snap.tasks.length} filas)`,
    `| Task ID | Título | Tipo Calculado | Fuente Clasificación | Status Homologado | Assignee | Parent ID | Puntos | Fechas | Tags |`,
    `| :--- | :--- | :---: | :--- | :---: | :--- | :--- | :---: | :--- | :--- |`
  )

  for (const t of snap.tasks) {
    lines.push(
      `| \`#${sanitizeMdCell(t.taskId)}\` | ${sanitizeMdCell(t.title)} | **${sanitizeMdCell(t.shortType)}** | ${sanitizeMdCell(t.classificationSource)} | ${sanitizeMdCell(t.statusLabel)} (${t.progressPercent ?? 0}%) | ${sanitizeMdCell(t.assigneeSummary)} | ${sanitizeMdCell(t.parentSummary)} | ${t.points} pts (${sanitizeMdCell(t.complexity)}) | ${sanitizeMdCell(t.datesSummary)} | ${sanitizeMdCell(t.tagsSummary)} |`
    )
  }

  return lines.join('\n')
}

/**
 * Construye el informe completo de auditoría en Markdown dividido en 3 bloques exactos:
 *   - `# PARTE 1: REPORTE SPRINT 1 — ...`
 *   - `# PARTE 2: REPORTE SPRINT 2 — ...`
 *   - `# PARTE 3: CRUCE DE DIFERENCIAS E INCONGRUENCIAS (PARTE 1 vs. PARTE 2)`
 *
 * @param {Object} comparison - Resultado de `compareSprintsSplitParity`
 * @returns {string} Documento Markdown completo
 */
export function buildTwoPartSplitMarkdownReport(comparison) {
  if (!comparison) return ''

  const part1 = renderSingleSprintMarkdownSection(1, comparison.left)
  const part2 = renderSingleSprintMarkdownSection(2, comparison.right)

  const part3Lines = [
    `# PARTE 3: CRUCE DE DIFERENCIAS E INCONGRUENCIAS (PARTE 1 vs. PARTE 2)`,
    ``,
    `- **Semáforo Global:** ${comparison.semaphore.label}`,
    `- **Diagnóstico:** ${comparison.semaphore.reason}`,
    `- **Parte 1 (Izquierda):** ${comparison.left.name} (\`${comparison.left.shortFormat}\` · ${comparison.left.rawColumnCount} cols · ${comparison.left.rowCount} filas)`,
    `- **Parte 2 (Derecha):** ${comparison.right.name} (\`${comparison.right.shortFormat}\` · ${comparison.right.rawColumnCount} cols · ${comparison.right.rowCount} filas)`,
    ``,
    `## 3.1 Tabla Comparativa de KPIs (Parte 1 vs. Parte 2)`,
    `| KPI | Valor Parte 1 | Valor Parte 2 | Delta Δ | Causa Detectada |`,
    `| :--- | :---: | :---: | :---: | :--- |`,
  ]

  for (const kpi of comparison.alignedKpiRows) {
    part3Lines.push(
      `| **${sanitizeMdCell(kpi.label)}** | \`${sanitizeMdCell(kpi.leftDisplay)}\` | \`${sanitizeMdCell(kpi.rightDisplay)}\` | \`${sanitizeMdCell(kpi.deltaText)}\` | ${sanitizeMdCell(kpi.causeNote)} |`
    )
  }

  if (comparison.presenceMismatches.length > 0) {
    part3Lines.push(
      ``,
      `## 3.2 Diferencias de Presencia de Filas (${comparison.presenceMismatches.length})`
    )
    for (const p of comparison.presenceMismatches) {
      const where =
        p.side === 'ONLY_LEFT'
          ? 'Presente solo en Parte 1 (Ausente en Parte 2)'
          : 'Presente solo en Parte 2 (Ausente en Parte 1)'
      part3Lines.push(
        `- \`#${p.taskId}\` **${p.title}** — ${where} [${p.shortType} · ${p.statusLabel}]`
      )
    }
  }

  part3Lines.push(
    ``,
    `## 3.3 Tareas con Incongruencia de Clasificación (${comparison.classificationMismatches.length})`
  )
  if (comparison.classificationMismatches.length === 0) {
    part3Lines.push(`- ✓ 0 incongruencias de clasificación entre Parte 1 y Parte 2.`)
  } else {
    for (const c of comparison.classificationMismatches) {
      const impact = c.isMacroDiscrepancy
        ? '🔴 Discrepancia Funcional (Altera KPI)'
        : '🟡 Subtipo Equivalente (Ambos cuentan en HUs/Tareas)'
      part3Lines.push(
        `- \`#${c.taskId}\` **${c.title}**: Parte 1 = **${c.leftType}** _(${c.leftSource})_ ↔ Parte 2 = **${c.rightType}** _(${c.rightSource})_ — ${impact}`
      )
    }
  }

  part3Lines.push(
    ``,
    `## 3.4 Tareas con Diferencias en Status, Assignee, Parent ID, Complejidad, Fechas o Tags (${comparison.fieldMismatches.length})`
  )
  if (comparison.fieldMismatches.length === 0) {
    part3Lines.push(`- ✓ 0 diferencias de campos o jerarquía en las tareas cruzadas.`)
  } else {
    for (const fm of comparison.fieldMismatches) {
      const detail = fm.diffs
        .map((d) => {
          const extra = d.cause
            ? ` [${d.cause}]`
            : d.isExpectedMeta
              ? ' [Columna omitida en CSV]'
              : ''
          return `**${d.field}**: "${d.leftVal}" → "${d.rightVal}"${extra}`
        })
        .join(' | ')
      part3Lines.push(`- \`#${fm.taskId}\` **${fm.title}**: ${detail}`)
    }
  }

  return [part1, `---`, part2, `---`, part3Lines.join('\n')].join('\n\n')
}

const TWIN_SHORT_MONTHS = Object.freeze([
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
])

function normalizeInlineDateRangeForTwin(rawParenContent) {
  const clean = String(rawParenContent || '').trim()
  if (!clean) return ''

  const slashMatch = clean.match(
    /^(\d{1,2})[/.-](\d{1,2})(?:[/.-]\d{2,4})?\s*(?:[-–—]|al?)\s*(\d{1,2})[/.-](\d{1,2})(?:[/.-]\d{2,4})?$/i
  )
  if (slashMatch) {
    const a0 = Number.parseInt(slashMatch[1], 10)
    const a1 = Number.parseInt(slashMatch[2], 10)
    const b0 = Number.parseInt(slashMatch[3], 10)
    const b1 = Number.parseInt(slashMatch[4], 10)
    const isAmerican =
      a1 > 12 || b1 > 12 || (a0 <= 12 && b0 <= 12 && a0 === b0 && a1 !== b1)
    const d1 = isAmerican ? a1 : a0
    const m1 = isAmerican ? a0 : a1
    const d2 = isAmerican ? b1 : b0
    const m2 = isAmerican ? b0 : b1
    if (m1 >= 1 && m1 <= 12 && m2 >= 1 && m2 <= 12) {
      return `${d1} ${TWIN_SHORT_MONTHS[m1 - 1]} ${d2} ${TWIN_SHORT_MONTHS[m2 - 1]}`
    }
  }

  return clean.replace(/\bal?\b/gi, ' ')
}

/**
 * Normaliza el nombre base de un Sprint ignorando el segmento `- {Área}` y el sufijo
 * `— SOLO COLUMNAS VISIBLES` (además de `TODAS LAS COLUMNAS`, copias y tildes) para
 * detectar con precisión Sprints gemelos dentro del mismo Portafolio.
 *
 * @param {unknown} rawName
 * @returns {string}
 */
export function normalizeSprintBaseNameForTwinMatch(rawName) {
  let clean = String(rawName ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\[\]]/g, '')
    .toLowerCase()
    .trim()

  if (!clean) return ''

  // 1. Remover sufijos de modo de exportación (`— SOLO COLUMNAS VISIBLES`, `— TODAS LAS COLUMNAS`) y desambiguadores `(2)`
  clean = clean
    .replace(
      /\s*[—–-]+\s*(?:solo\s+columnas\s+visibles|solo\s+visibles|columnas\s+visibles|vista\s+corta|todas\s+las\s+columnas|todas\s+columnas|all\s+columns|visible\s+columns).*$/i,
      ''
    )
    .replace(/\s*\(\d+\)\s*$/, '')
    .trim()

  // 2. Separar paréntesis de fechas al final si existe y remover el segmento `- {Área}` tras `Sprint {N}`
  let normalizedDates = ''
  const parenMatch = clean.match(/^(.*?)\s*[({]\s*([^(){}]+?)\s*[)}]\s*$/)
  if (parenMatch) {
    clean = parenMatch[1].trim()
    normalizedDates = normalizeInlineDateRangeForTwin(parenMatch[2])
  }

  // Ignorar el segmento `- {Área}` en `Sprint {N} - {Área}`
  const sprintPrefixMatch = clean.match(/^(sprint\s*#?0*\d+)(?:\s*[-–—:]+\s*.+)?$/i)
  if (sprintPrefixMatch) {
    clean = sprintPrefixMatch[1]
  } else {
    clean = clean.replace(
      /\b(backend(?:\s*core)?|back\s*end|app\s*web|web\s*app|frontend(?:\s*web)?|web|app\s*mobile|mobile\s*app|app\s*movil|mobile|movil|blockchain|dinacode|dina\s*code|sae|qa(?:\s*&\s*testing)?|devops|infraestructura)\b/g,
      ' '
    )
  }

  const combined = normalizedDates ? `${clean} ${normalizedDates}` : clean

  return combined
    .replace(
      /\b(solo\s+columnas\s+visibles|solo\s+visibles|columnas\s+visibles|vista\s+corta|todas\s+las\s+columnas|todas\s+columnas|all\s+columns|visible\s+columns|visibles|todas|completo|completa)\b/g,
      ' '
    )
    .replace(/\b\d+\s*(campos?|cols?|columnas?)\b/g, ' ')
    .replace(/\b(copia|copy|paridad|comparativa)\b/g, ' ')
    .replace(/\b0+(\d+)\b/g, '$1')
    .replace(/[\s—–\-_•·()\[\]:/|#]+/g, ' ')
    .trim()
}

function normalizeSprintBoundDateKey(rawDate) {
  const raw = String(rawDate ?? '').trim()
  if (!raw) return ''
  const parsedKey = toComparableDateKey(raw)
  return parsedKey || raw.toLowerCase()
}

function hasSameSprintDateRange(sprintA, sprintB) {
  const startA = normalizeSprintBoundDateKey(sprintA?.startDate)
  const endA = normalizeSprintBoundDateKey(sprintA?.endDate)
  const startB = normalizeSprintBoundDateKey(sprintB?.startDate)
  const endB = normalizeSprintBoundDateKey(sprintB?.endDate)
  return Boolean(startA && endA && startB && endB && startA === startB && endA === endB)
}

function computeTaskIdOverlapStats(targetSnap, candidateSnap) {
  const extractIds = (snap) =>
    new Set(
      (Array.isArray(snap?.tasks) ? snap.tasks : [])
        .map((t) => String(t?.taskId || '').trim())
        .filter((id) => id && id !== 'SIN-ID')
    )

  const targetIds = extractIds(targetSnap)
  const candIds = extractIds(candidateSnap)
  if (targetIds.size === 0 || candIds.size === 0) {
    return { sharedCount: 0, ratioVsTarget: 0, effectiveRatio: 0 }
  }

  let sharedCount = 0
  for (const id of targetIds) {
    if (candIds.has(id)) sharedCount += 1
  }

  const ratioVsTarget = sharedCount / targetIds.size
  const ratioVsCandidate = sharedCount / candIds.size
  const effectiveRatio =
    sharedCount >= 2 ? Math.max(ratioVsTarget, ratioVsCandidate) : ratioVsTarget

  return {
    sharedCount,
    ratioVsTarget,
    effectiveRatio,
  }
}

/**
 * Busca automáticamente en memoria si el Sprint recién creado/actualizado con CSV tiene
 * un Sprint gemelo en el mismo Portafolio (>= 50% de Task IDs compartidos, mismo nombre
 * base normalizado o mismo rango de fechas) y ejecuta la comparativa estricta de paridad.
 *
 * @param {Object} uploadedSprint - Entidad Sprint recién guardada
 * @param {Array<Object>} portfolioSprints - Lista de Sprints del mismo Portafolio
 * @param {Object} [options={}]
 * @returns {Object|null} Resultado `{ leftSprint, rightSprint, comparison, verdictSummary }` o `null`
 */
export function findAndCompareTwinSprintReadOnly(
  uploadedSprint,
  portfolioSprints,
  options = {}
) {
  if (!uploadedSprint?.id || !Array.isArray(portfolioSprints)) return null

  const uploadedId = String(uploadedSprint.id).trim()
  const otherSprints = portfolioSprints.filter(
    (s) => s && String(s.id || '').trim() && String(s.id).trim() !== uploadedId
  )
  if (otherSprints.length === 0) return null

  const targetSnap = loadSprintParitySnapshotReadOnly(uploadedSprint, {
    schemaStore: options.schemaStore || null,
    portfolioName: options.portfolioName || 'Portafolio',
    productId: options.productId || uploadedSprint.productId || '',
    fallbackRows: options.targetFallbackRows || null,
    fallbackAudit: options.targetFallbackAudit || null,
  })
  if (!targetSnap) return null

  const targetBaseName = normalizeSprintBaseNameForTwinMatch(
    uploadedSprint.name || targetSnap.name
  )
  const targetDetectedBase = normalizeSprintBaseNameForTwinMatch(
    uploadedSprint.detectedSprintName || targetSnap.detectedSprintName
  )

  let bestMatch = null

  for (const cand of otherSprints) {
    const candSnap = loadSprintParitySnapshotReadOnly(cand, {
      schemaStore: options.schemaStore || null,
      portfolioName: options.portfolioName || 'Portafolio',
      productId: options.productId || cand.productId || '',
    })
    if (!candSnap) continue

    const overlap = computeTaskIdOverlapStats(targetSnap, candSnap)
    const hasTaskOverlap50 = overlap.effectiveRatio >= 0.5

    const candBaseName = normalizeSprintBaseNameForTwinMatch(cand.name || candSnap.name)
    const candDetectedBase = normalizeSprintBaseNameForTwinMatch(
      cand.detectedSprintName || candSnap.detectedSprintName
    )
    const hasBaseNameMatch =
      (targetBaseName.length >= 3 &&
        targetBaseName !== 'sprint' &&
        targetBaseName === candBaseName) ||
      (targetDetectedBase.length >= 3 &&
        targetDetectedBase !== 'sprint' &&
        targetDetectedBase === candDetectedBase)

    const hasDateRangeMatch = hasSameSprintDateRange(uploadedSprint, cand)

    if (!hasTaskOverlap50 && !hasBaseNameMatch && !hasDateRangeMatch) {
      continue
    }

    const matchedBy = []
    if (hasTaskOverlap50) matchedBy.push('TASK_IDS_OVERLAP')
    if (hasBaseNameMatch) matchedBy.push('NORMALIZED_NAME')
    if (hasDateRangeMatch) matchedBy.push('DATE_RANGE')

    const isComplementaryFormat =
      Boolean(targetSnap.exportType && candSnap.exportType) &&
      targetSnap.exportType !== candSnap.exportType
    const recencyTs = cand.updatedAt
      ? new Date(cand.updatedAt).getTime()
      : cand.createdAt
        ? new Date(cand.createdAt).getTime()
        : 0

    const score =
      overlap.effectiveRatio * 100 +
      (hasBaseNameMatch ? 35 : 0) +
      (hasDateRangeMatch ? 25 : 0) +
      (isComplementaryFormat ? 15 : 0)

    if (
      !bestMatch ||
      score > bestMatch.score ||
      (score === bestMatch.score && recencyTs > bestMatch.recencyTs)
    ) {
      bestMatch = {
        sprint: cand,
        snap: candSnap,
        overlap,
        matchedBy,
        score,
        recencyTs,
      }
    }
  }

  if (!bestMatch) return null

  const [orderedLeftSprint, orderedRightSprint] = orderPairSoloVisiblesFirst(
    bestMatch.sprint,
    uploadedSprint,
    { schemaStore: options.schemaStore || null }
  )

  const leftIsExisting = String(orderedLeftSprint.id) === String(bestMatch.sprint.id)
  const leftSnap = leftIsExisting ? bestMatch.snap : targetSnap
  const rightSnap = leftIsExisting ? targetSnap : bestMatch.snap

  const comparison = compareSprintsSplitParity(leftSnap, rightSnap)
  if (!comparison) return null

  return {
    leftSprint: orderedLeftSprint,
    rightSprint: orderedRightSprint,
    existingSprint: bestMatch.sprint,
    uploadedSprint,
    matchedBy: bestMatch.matchedBy,
    overlapPercent: Math.round(bestMatch.overlap.effectiveRatio * 100),
    comparison,
    verdictSummary: comparison.verdictSummary,
  }
}
