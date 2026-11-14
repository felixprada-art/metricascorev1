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
} from '../domain/schema/clickupSchemaConstants.js'
import {
  extractRowTaskId,
  hasMeaningfulValue,
  normalizeTaskId,
} from '../domain/schema/taskHierarchy.js'
import {
  parseClickUpDate,
  resolveCreatedDate,
  resolveEffectiveEndDate,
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
 * Convierte el modo de exportación canónico a etiqueta corta legible.
 *
 * @param {string} exportType
 * @returns {string}
 */
export function formatShortExportMode(exportType) {
  if (!exportType) return 'SIN FORMATO'
  if (exportType === CSV_EXPORT_MODES.ALL_COLUMNS) return 'TODAS LAS COLUMNAS'
  if (exportType === CSV_EXPORT_MODES.VISIBLE_COLUMNS) return 'SOLO VISIBLES'
  return String(exportType).toUpperCase()
}

/**
 * Detecta en modo lectura pura el tipo de exportación de una entidad Sprint.
 *
 * @param {Object} sprint
 * @param {Object} [options={}]
 * @returns {string}
 */
export function detectSprintExportModeReadOnly(sprint, { schemaStore = null } = {}) {
  if (!sprint) return ''
  const direct =
    sprint.csvExportType || sprint.ingestionAuditSummary?.exportType || ''
  if (direct) return direct

  const cleanId = String(sprint.id || '').trim()
  if (
    schemaStore?.activeSprintId === cleanId &&
    schemaStore?.ingestionAudit?.exportType
  ) {
    return schemaStore.ingestionAudit.exportType
  }
  const mapAudit = schemaStore?.sprintsDatasetMap?.[cleanId]?.ingestionAudit
  if (mapAudit?.exportType) return mapAudit.exportType

  const cachedUtf16 = readLocalStorageReadOnly(
    `${LOCAL_CACHE_SPRINT_KEY_PREFIX}${cleanId}`
  )
  if (cachedUtf16) {
    const unpacked = decompressFromLocalCache(cachedUtf16)
    if (unpacked?.ingestionAudit?.exportType) {
      return unpacked.ingestionAudit.exportType
    }
  }
  return ''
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
  const devEndRaw =
    row?.['Fecha de Fin (DES) (date)'] ??
    row?.['Fecha de Fin (DES)'] ??
    ''
  const devEndDt = hasMeaningfulValue(devEndRaw) ? parseClickUpDate(devEndRaw) : null
  const createdDt = resolveCreatedDate(row)
  const closedRaw =
    row?.['Date Closed'] ??
    row?.['Date Closed Text'] ??
    row?.['Date Done'] ??
    row?.['Date Done Text'] ??
    ''
  const closedDt = hasMeaningfulValue(closedRaw)
    ? parseClickUpDate(closedRaw)
    : resolveEffectiveEndDate(row)

  const start = toComparableDateKey(startDt)
  const devEnd = toComparableDateKey(devEndDt)
  const created = toComparableDateKey(createdDt)
  const closed = toComparableDateKey(closedDt)

  const parts = []
  if (start) parts.push(`Ini: ${start}`)
  if (devEnd) parts.push(`Fin DES: ${devEnd}`)
  if (closed && closed !== devEnd) parts.push(`Cierre: ${closed}`)
  if (!start && !devEnd && !closed && created) parts.push(`Creada: ${created}`)

  return {
    start,
    devEnd,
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
  const rawExplicit = String(extractRawTaskType(row) ?? '').trim()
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
    assigneeKey: assigneeInfo.key,
    assigneeInherited: assigneeInfo.inherited,
    assigneeSummary: assigneeInfo.summary,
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
 * @returns {Object|null} Instantánea analítica completa del Sprint
 */
export function loadSprintParitySnapshotReadOnly(
  sprint,
  { schemaStore = null, portfolioName = 'Portafolio' } = {}
) {
  if (!sprint || !sprint.id) return null

  const cleanId = String(sprint.id).trim()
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

  if (!Array.isArray(sourceRows) || sourceRows.length === 0) {
    return null
  }

  // Reprocesamiento puro sobre clones en memoria
  const freshRows = reprocessStoredSprintRows(sourceRows, {
    targetSprintName: sprintLabel,
    previousAudit: savedAudit,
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
  })

  const typeSummary = summarizeRowsByTaskType(freshRows)
  const exec = advanced?.executiveSummary || {}
  const kpis = advanced?.kpis || {}

  const exportType =
    audit?.exportType ||
    sprint.csvExportType ||
    sprint.ingestionAuditSummary?.exportType ||
    ''
  const shortFormat = formatShortExportMode(exportType)
  const rawColumnCount = Number(
    audit?.rawColumnCount ||
      sprint.csvColumnCount ||
      sprint.ingestionAuditSummary?.rawColumnCount ||
      0
  )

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

  const leadObj = kpis.adv01LeadTime || {}
  const leadDays =
    leadObj.evaluatedTasksCount > 0
      ? Number(leadObj.globalMedianDays ?? leadObj.globalAverageDays ?? 0)
      : 0

  const bugsObj = kpis.adv02Bugs || {}
  const impactObj = kpis.adv03WeightedImpact || {}
  const mrObj = kpis.adv04MrBottlenecks || {}
  const depObj = kpis.adv05Dependencies || {}
  const reworkObj = kpis.adv06Rework || {}

  const husTasksCount =
    Number(typeSummary.userStoriesCount || 0) + Number(typeSummary.tasksCount || 0)
  const totalBugsCount = Number(exec.totalBugsCount ?? typeSummary.bugsCount ?? 0)

  const versionsDetected = audit?.extractedTagsSummary?.versions || []
  const platformsDetected = audit?.extractedTagsSummary?.platforms || []

  const kpiCatalog = [
    {
      key: 'totalTasks',
      label: 'Total Tareas',
      numeric: freshRows.length,
      display: `${freshRows.length}`,
      sub: `${exec.totalTasksCount ?? typeSummary.nonEpicRowsCount} entregables activos`,
      unit: '',
      decimals: 0,
      expectedMetaCols: [],
    },
    {
      key: 'totalBugs',
      label: 'Total Bugs',
      numeric: totalBugsCount,
      display: `${totalBugsCount}`,
      sub: `${bugsObj.resolvedBugsCount || 0} resueltos · ${bugsObj.openBugsCount || 0} abiertos`,
      unit: '',
      decimals: 0,
      expectedMetaCols: [],
    },
    {
      key: 'husAndTasks',
      label: 'HUs / Tareas',
      numeric: husTasksCount,
      display: `${husTasksCount}`,
      sub: `${typeSummary.userStoriesCount} HUs · ${typeSummary.tasksCount} Tasks`,
      unit: '',
      decimals: 0,
      expectedMetaCols: [],
    },
    {
      key: 'epics',
      label: 'Épicas',
      numeric: Number(typeSummary.epicsCount || 0),
      display: `${Number(typeSummary.epicsCount || 0)}`,
      sub: 'Hitos / Contenedores',
      unit: '',
      decimals: 0,
      expectedMetaCols: [],
    },
    {
      key: 'completionRate',
      label: '% Avance General',
      numeric: Number(exec.completionRatePercent || 0),
      display: `${Number(exec.completionRatePercent || 0)}%`,
      sub: `${exec.completedTasksCount || 0}/${exec.totalTasksCount || 0} aprobadas en prod.`,
      unit: '%',
      decimals: 1,
      expectedMetaCols: [],
    },
    {
      key: 'cleanValuePoints',
      label: 'Valor Limpio (pts)',
      numeric: Number(exec.netCleanWeightedPoints || 0),
      display: `${Number(exec.netCleanWeightedPoints || 0)} pts`,
      sub: `Aprob: ${exec.approvedWeightedPoints || 0} pts · Bugs: ${exec.bugsWeightedPoints || 0} pts (${exec.weightedEffectivenessPercent || 0}% efect.)`,
      unit: 'pts',
      decimals: 1,
      expectedMetaCols: ['complexity'],
    },
    {
      key: 'constructionLeadTime',
      label: 'Tiempo Real de Construcción',
      numeric: Number(leadDays.toFixed(1)),
      display: `${Number(leadDays.toFixed(1))} días`,
      sub: `${leadObj.evaluatedTasksCount || 0} tareas medidas con fechas`,
      unit: 'días',
      decimals: 1,
      expectedMetaCols: ['startDate', 'devEndDate', 'dateClosed'],
    },
    {
      key: 'platformTagsShare',
      label: '% Plataforma / Tags',
      numeric: Number(depObj.transversalEffortPercent || 0),
      display: `${Number(depObj.transversalEffortPercent || 0)}%`,
      sub: `${depObj.tasksWithPlatformDependencyCount || 0} con plataforma · ${versionsDetected.length} versión(es) [${platformsDetected.join(', ') || 'Sin tags'}]`,
      unit: '%',
      decimals: 1,
      expectedMetaCols: ['tags'],
    },
    {
      key: 'qaRejectionsRework',
      label: 'Devueltas / Rechazos QA',
      numeric: Number(reworkObj.globalReworkRatePercent || 0),
      display: `${Number(reworkObj.globalReworkRatePercent || 0)}% (${reworkObj.rejectedInQaCount || 0})`,
      sub: `${reworkObj.rejectedInQaCount || 0}/${reworkObj.totalQaEvaluatedTasks || 0} en QA · Rechazo MR: ${mrObj.globalRejectionRatePercent || 0}%`,
      unit: '%',
      decimals: 1,
      expectedMetaCols: ['mrApprover'],
    },
  ]

  const developerRows = (Array.isArray(impactObj.byDeveloper) ? impactObj.byDeveloper : []).map(
    (dev) => {
      const stories = Number(dev.totalAssignedStoriesCount || 0)
      const bugs = Number(dev.bugsCount || 0)
      return {
        developer: dev.developer || 'Sin asignar',
        totalTasks: stories + bugs,
        storiesCount: stories,
        bugsCount: bugs,
        approvedStoriesCount: Number(dev.approvedStoriesCount || 0),
        netCleanPoints: Number(dev.netCleanPoints || 0),
        effectivenessPercent: Number(dev.effectivenessPercent || 0),
      }
    }
  )

  const tasks = freshRows.map((row) => buildTaskBreakdownItem(row))

  return {
    id: cleanId,
    name: sprint.name || sprintLabel,
    portfolioName,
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
    executiveSummary: exec,
    kpis,
  }
}

function isFieldMissingOrEmptyAsymmetric(auditLeft, auditRight, fieldKey) {
  const findState = (audit) => {
    if (!audit || !Array.isArray(audit.fieldInventory)) return ''
    return audit.fieldInventory.find((f) => f.key === fieldKey)?.state || ''
  }
  const stL = findState(auditLeft)
  const stR = findState(auditRight)
  if (!stL || !stR) return false
  const missingL = stL === COLUMN_AUDIT_STATES.MISSING
  const missingR = stR === COLUMN_AUDIT_STATES.MISSING
  if (missingL !== missingR) return true
  // Para Task Type / Type: ClickUp exporta `Type` presente pero 100% vacía en Solo Visibles
  if (fieldKey === 'taskType' && stL !== stR) return true
  return false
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
    netCleanPoints: 0,
    effectivenessPercent: 0,
  })

  const alignedDeveloperRows = devOrder.map(({ norm, displayName }) => {
    const dL = leftDevMap.get(norm) || emptyDev(displayName)
    const dR = rightDevMap.get(norm) || emptyDev(displayName)
    const deltaTasks = dR.totalTasks - dL.totalTasks
    const deltaBugs = dR.bugsCount - dL.bugsCount
    const deltaPts = Number((dR.netCleanPoints - dL.netCleanPoints).toFixed(1))
    const hasDiff =
      deltaTasks !== 0 ||
      deltaBugs !== 0 ||
      Math.abs(deltaPts) >= 0.01 ||
      dL.approvedStoriesCount !== dR.approvedStoriesCount

    const onlyPointsOrParentDiff =
      hasDiff &&
      ((deltaTasks === 0 && deltaBugs === 0 && isAsym('complexity')) ||
        (deltaTasks !== 0 && isAsym('parentId')))

    const deltaChips = []
    if (deltaTasks !== 0) deltaChips.push(`Δ ${formatSignedDelta(deltaTasks)} tareas`)
    if (deltaBugs !== 0) deltaChips.push(`Δ ${formatSignedDelta(deltaBugs)} bugs`)
    if (Math.abs(deltaPts) >= 0.01) {
      deltaChips.push(`Δ ${formatSignedDelta(deltaPts, 'pts', 1)}`)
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

  let macroTypeDiscrepancyCount = 0
  let subtypeEquivalenceCount = 0
  let unexpectedFieldDiffTasksCount = 0
  let expectedMetaFieldDiffTasksCount = 0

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

    // Clasificación de Tipo (Task, Bug, HU, Épica)
    const macroDiff = tL.macroKey !== tR.macroKey
    const granularDiff = tL.granularKey !== tR.granularKey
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

    // Status homologado
    if (tL.statusKey !== tR.statusKey) {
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

    // Fechas
    if (tL.datesSignature !== tR.datesSignature) {
      const startDiff = tL.datesObj.start !== tR.datesObj.start
      const devEndDiff = tL.datesObj.devEnd !== tR.datesObj.devEnd
      const closedDiff = tL.datesObj.closed !== tR.datesObj.closed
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

    // Tags / Versiones
    if (tL.tagsSignature !== tR.tagsSignature) {
      const expectedTags = isAsym('tags')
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
    const hasCriticalDiscrepancy = macroDiff || hasUnexpectedFieldDiff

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

  // 5. Semáforo Global
  const hasKpiDiscrepancy = alignedKpiRows.some((k) => k.deltaTone === 'rose')
  const hasAnyDiff =
    alignedKpiRows.some((k) => k.hasDiff) ||
    alignedFieldStates.some((f) => f.hasDiff) ||
    enrichedTaskRows.some((t) => t.hasDiff)

  let semaphoreState = PARITY_SEMAPHORE_STATES.FULL_PARITY
  let semaphoreReason =
    '100% de coincidencia en filas, clasificación de tipos, estados, KPIs y metadatos operativos.'

  if (
    presenceMismatches.length > 0 ||
    macroTypeDiscrepancyCount > 0 ||
    hasKpiDiscrepancy ||
    unexpectedFieldDiffTasksCount > 0
  ) {
    semaphoreState = PARITY_SEMAPHORE_STATES.DISCREPANCY
    const parts = []
    if (presenceMismatches.length > 0) {
      parts.push(`${presenceMismatches.length} tarea(s) sin paridad de presencia`)
    }
    if (macroTypeDiscrepancyCount > 0) {
      parts.push(
        `${macroTypeDiscrepancyCount} incongruencia(s) de clasificación (Bug ↔ Task/HU/Épica)`
      )
    }
    if (hasKpiDiscrepancy) {
      const kpiNames = alignedKpiRows
        .filter((k) => k.deltaTone === 'rose')
        .map((k) => k.label)
      parts.push(`diferencia en KPI(s): ${kpiNames.join(', ')}`)
    }
    if (unexpectedFieldDiffTasksCount > 0) {
      parts.push(`${unexpectedFieldDiffTasksCount} tarea(s) con discrepancias directas de campos`)
    }
    semaphoreReason = `Se detectó: ${parts.join(' · ')}.`
  } else if (hasAnyDiff || subtypeEquivalenceCount > 0 || expectedMetaFieldDiffTasksCount > 0) {
    semaphoreState = PARITY_SEMAPHORE_STATES.EXPECTED_VARIATION
    const asymLabels = alignedFieldStates
      .filter((f) => f.hasDiff)
      .map((f) => f.label)
    semaphoreReason = `Conteos funcionales (Tareas, Bugs, HUs/Tareas, Épicas y % Avance) cuadran al 100%. Las variaciones responden únicamente a columnas asimétricas entre exportaciones (${asymLabels.join(', ') || 'metadatos opcionales'}).`
  }

  return {
    generatedAt: new Date().toISOString(),
    left: leftSnap,
    right: rightSnap,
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
    `| Desarrollador | Total Tareas | HUs / Tasks | Bugs | Aprobadas | Valor Limpio (pts) | % Efectividad |`,
    `| :--- | :---: | :---: | :---: | :---: | :---: | :---: |`
  )

  if (snap.developerRows.length === 0) {
    lines.push(`| _Sin desarrolladores detectados_ | 0 | 0 | 0 | 0 | 0 pts | 0% |`)
  } else {
    for (const d of snap.developerRows) {
      lines.push(
        `| **${sanitizeMdCell(d.developer)}** | ${d.totalTasks} | ${d.storiesCount} | ${d.bugsCount} | ${d.approvedStoriesCount} | ${d.netCleanPoints} pts | ${d.effectivenessPercent}% |`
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
      `| \`#${sanitizeMdCell(t.taskId)}\` | ${sanitizeMdCell(t.title)} | **${sanitizeMdCell(t.shortType)}** | ${sanitizeMdCell(t.classificationSource)} | ${sanitizeMdCell(t.statusLabel)} | ${sanitizeMdCell(t.assigneeSummary)} | ${sanitizeMdCell(t.parentSummary)} | ${t.points} pts (${sanitizeMdCell(t.complexity)}) | ${sanitizeMdCell(t.datesSummary)} | ${sanitizeMdCell(t.tagsSummary)} |`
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
