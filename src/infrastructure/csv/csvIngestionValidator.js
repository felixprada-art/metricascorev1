/**
 * ============================================================================
 * Motor de Auditoría y Validación Pre-Ingesta CSV: csvIngestionValidator.js
 * Capa: Infrastructure / CSV
 * Descripción:
 *   Reutiliza directamente el diccionario oficial de Dominio (`clickupSchemaConstants.js`
 *   y `clickupStatusVocabulary.js`) y las rutinas de sanitización de `CsvIngestionAdapter.js`
 *   sin duplicar reglas para:
 *     1. Identificar automáticamente el modo de exportación del CSV de ClickUp:
 *        - `"TODAS LAS COLUMNAS"` vs. `"SOLO COLUMNAS VISIBLES"`.
 *     2. Auditar la presencia y llenado de las columnas clave que alimentan los KPIs
 *        (`Presente con datos`, `Presente pero 100% vacía`, `Ausente en el CSV`).
 *     3. Comparar contra un dataset previamente hidratado del Sprint para alertar
 *        regresiones de columnas críticas y deltas de volumen/bugs antes de guardar.
 *     4. Construir un registro compacto y liviano de inconsistencias por tarea
 *        (`ingestionAudit`) apto para caché local y Firestore sin inflar memoria.
 * ============================================================================
 */

import Papa from 'papaparse'
import {
  CLICKUP_ACTIVE_COLUMNS,
  EXCLUDED_DOMAIN_COLUMNS,
  validateCsvIntegrity,
  extractSprintNameFromClickUpRows,
  normalizeClickUpVocabularyKey,
  extractRawTaskType,
  resolveClickUpStatusDescriptor,
  classifyClickUpTaskType,
  isContainerEpicTask,
  summarizeRowsByTaskType,
} from '../../domain/schema/clickupSchemaConstants.js'
import { enrichRowsWithHierarchy } from '../../domain/schema/taskHierarchy.js'
import {
  INTERNAL_SYNTHETIC_ROW_FIELDS,
  sanitizeAndPruneClickUpRow,
  isTaskTypeColumnHeader,
  isSprintValueEmpty,
  injectSprintIntoEmptyRows,
  buildClickUpTaskUrl,
} from './CsvIngestionAdapter.js'

/**
 * Modos de exportación reconocidos en archivos CSV provenientes de ClickUp.
 */
export const CSV_EXPORT_MODES = Object.freeze({
  ALL_COLUMNS: 'TODAS LAS COLUMNAS',
  VISIBLE_COLUMNS: 'SOLO COLUMNAS VISIBLES',
})

/**
 * Estados canónicos de auditoría por columna clave.
 */
export const COLUMN_AUDIT_STATES = Object.freeze({
  WITH_DATA: 'WITH_DATA',
  EMPTY: 'EMPTY',
  MISSING: 'MISSING',
})

export const COLUMN_AUDIT_STATE_LABELS = Object.freeze({
  [COLUMN_AUDIT_STATES.WITH_DATA]: 'Presente con datos',
  [COLUMN_AUDIT_STATES.EMPTY]: 'Presente pero 100% vacía',
  [COLUMN_AUDIT_STATES.MISSING]: 'Ausente en el CSV',
})

/**
 * Estados del semáforo de salud en la Revisión Pre-Ingesta.
 */
export const INGESTION_HEALTH_STATUS = Object.freeze({
  OPTIMAL: 'OPTIMAL',
  WARNING: 'WARNING',
  RISK: 'RISK',
})

export const INGESTION_HEALTH_LABELS = Object.freeze({
  [INGESTION_HEALTH_STATUS.OPTIMAL]: 'Óptimo',
  [INGESTION_HEALTH_STATUS.WARNING]: 'Con Advertencias de Proyección',
  [INGESTION_HEALTH_STATUS.RISK]: 'Riesgo de Pérdida de Campos',
})

/**
 * Códigos canónicos de anomalías individuales por tarea para filtrado rápido en UI.
 */
export const TASK_ANOMALY_CODES = Object.freeze({
  HEURISTIC_TYPE: 'HEURISTIC_TYPE',
  UNASSIGNED: 'UNASSIGNED',
  UNMAPPED_STATUS: 'UNMAPPED_STATUS',
  MISSING_VERSION: 'MISSING_VERSION',
  MISSING_CYCLE_DATES: 'MISSING_CYCLE_DATES',
  IDENTITY_MISSING: 'IDENTITY_MISSING',
})

/**
 * Límite defensivo de anomalías individuales serializadas para mantener persistencia ligera.
 */
const MAX_PERSISTED_TASK_ANOMALIES = 250

/**
 * Sanitiza el nombre de una cabecera CSV removiendo BOM UTF-8 y comillas envolventes.
 *
 * @param {unknown} rawHeader
 * @returns {string}
 */
function cleanHeaderName(rawHeader) {
  return String(rawHeader ?? '')
    .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
    .trim()
}

/**
 * Normaliza un nombre de cabecera a minúsculas sin tildes para comparaciones flexibles.
 *
 * @param {unknown} rawHeader
 * @returns {string}
 */
function normalizeHeaderLower(rawHeader) {
  return cleanHeaderName(rawHeader)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Verifica si un valor de celda representa contenido real no vacío en ClickUp
 * (descartando marcadores vacíos como `""`, `"[]"`, `"-"`, `"—"`, `"n/a"`, `"null"`).
 *
 * @param {unknown} val
 * @returns {boolean}
 */
function hasCellData(val) {
  if (val === null || val === undefined) return false
  if (Array.isArray(val)) {
    return val.some((item) => hasCellData(item))
  }
  const clean = String(val).replace(/[\[\]"']/g, '').trim()
  if (!clean) return false
  const lower = clean.toLowerCase()
  if (lower === 'n/a' || lower === 'none' || lower === 'null') return false
  return clean.replace(/[-—–_.\s]/g, '') !== ''
}

/**
 * Extrae el valor efectivo de Complejidad de una fila sanitizada.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowComplexity(row) {
  if (!row || typeof row !== 'object') return ''
  const raw =
    row['Complejidad (drop down)'] ??
    row['Complejidad'] ??
    row.complexity ??
    ''
  return hasCellData(raw) ? String(raw).trim() : ''
}

/**
 * Extrae el valor efectivo de Fecha de Inicio (`Start Date`) de una fila sanitizada.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowStartDate(row) {
  if (!row || typeof row !== 'object') return ''
  const raw =
    row['Start Date'] ??
    row['Start Date Text'] ??
    row['Date Started'] ??
    row['Date Started Text'] ??
    ''
  return hasCellData(raw) ? String(raw).trim() : ''
}

/**
 * Extrae el valor efectivo de Fecha de Fin de Desarrollo (`Fecha de Fin (DES) (date)`).
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowDevEndDate(row) {
  if (!row || typeof row !== 'object') return ''
  for (const [k, v] of Object.entries(row)) {
    const norm = normalizeHeaderLower(k)
    if (
      norm === 'fecha de fin (des) (date)' ||
      norm === 'fecha de fin (des)' ||
      norm.startsWith('fecha de fin (des)')
    ) {
      return hasCellData(v) ? String(v).trim() : ''
    }
  }
  return ''
}

/**
 * Extrae el valor de cierre general de respaldo (`Date Done` / `Date Closed`) cuando existe.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowFallbackCloseDate(row) {
  if (!row || typeof row !== 'object') return ''
  const raw =
    row['Date Done'] ??
    row['Date Done Text'] ??
    row['Date Closed'] ??
    row['Date Closed Text'] ??
    ''
  return hasCellData(raw) ? String(raw).trim() : ''
}

/**
 * Extrae el Assignee directo de ClickUp (ignorando herencia sintética cuando se audita higiene).
 *
 * @param {Object} row
 * @param {boolean} [ignoreInherited=false]
 * @returns {string}
 */
function extractRowAssignee(row, ignoreInherited = false) {
  if (!row || typeof row !== 'object') return ''
  if (ignoreInherited && row.assigneeInherited === true) return ''
  const raw =
    row['Assignee'] ??
    row['Assignees'] ??
    row['Personas asignadas'] ??
    row.assignee ??
    ''
  if (isSprintValueEmpty(raw)) return ''
  return String(raw).trim()
}

/**
 * Extrae el Aprobador MR de una fila sanitizada.
 *
 * @param {Object} row
 * @returns {string}
 */
function extractRowMrApprover(row) {
  if (!row || typeof row !== 'object') return ''
  const raw = row['Aprobador MR (users)'] ?? row['Aprobador MR'] ?? ''
  return isSprintValueEmpty(raw) ? '' : String(raw).trim()
}

/**
 * Detecta la presencia de cabeceras clave y clasifica el tipo de exportación del CSV:
 *   - `"TODAS LAS COLUMNAS"`: presencia de `Task Type`, `Task Content`, `Latest Comment`,
 *     `Date Created` o `>= 25` cabeceras.
 *   - `"SOLO COLUMNAS VISIBLES"`: cabecera recortada con `Type` o `< 25` columnas.
 *
 * Soporta tanto cabeceras crudas de PapaParse como reconstrucción desde filas almacenadas.
 *
 * @param {Array<string>} rawHeaders - Lista de cabeceras crudas o inferidas
 * @param {Object} [savedHeaderMeta=null] - Metadatos previos persistidos si existen
 * @returns {{
 *   exportType: string,
 *   rawColumnCount: number,
 *   presentKeys: {
 *     taskType: boolean,
 *     sprints: boolean,
 *     tags: boolean,
 *     complexity: boolean,
 *     startDate: boolean,
 *     devEndDate: boolean,
 *     assignee: boolean,
 *     status: boolean,
 *     mrApprover: boolean
 *   }
 * }}
 */
export function inspectCsvHeaderMetadata(rawHeaders = [], savedHeaderMeta = null) {
  if (
    savedHeaderMeta &&
    typeof savedHeaderMeta === 'object' &&
    savedHeaderMeta.presentKeys &&
    savedHeaderMeta.exportType
  ) {
    return {
      exportType: savedHeaderMeta.exportType,
      rawColumnCount: Number(savedHeaderMeta.rawColumnCount || rawHeaders.length || 0),
      presentKeys: { ...savedHeaderMeta.presentKeys },
    }
  }

  const cleanedHeaders = (Array.isArray(rawHeaders) ? rawHeaders : [])
    .map(cleanHeaderName)
    .filter((h) => h && !INTERNAL_SYNTHETIC_ROW_FIELDS.includes(h))

  const normalizedSet = new Set(cleanedHeaders.map(normalizeHeaderLower))

  const hasExactTaskType = normalizedSet.has('task type')
  const hasShortType = normalizedSet.has('type') || normalizedSet.has('tipo')
  const hasFullExportSignature =
    cleanedHeaders.length >= 25 ||
    normalizedSet.has('task content') ||
    normalizedSet.has('latest comment') ||
    normalizedSet.has('date created') ||
    (hasExactTaskType && !hasShortType)

  const exportType = hasFullExportSignature
    ? CSV_EXPORT_MODES.ALL_COLUMNS
    : CSV_EXPORT_MODES.VISIBLE_COLUMNS

  const presentKeys = {
    taskType: cleanedHeaders.some((h) => isTaskTypeColumnHeader(h)),
    sprints:
      normalizedSet.has('sprints') ||
      normalizedSet.has('sprint'),
    tags: normalizedSet.has('tags'),
    complexity: cleanedHeaders.some((h) => {
      const n = normalizeHeaderLower(h)
      return n === 'complejidad (drop down)' || n.startsWith('complejidad')
    }),
    startDate:
      normalizedSet.has('start date') ||
      normalizedSet.has('start date text') ||
      normalizedSet.has('date started'),
    devEndDate: cleanedHeaders.some((h) => {
      const n = normalizeHeaderLower(h)
      return n === 'fecha de fin (des) (date)' || n.startsWith('fecha de fin (des)')
    }),
    assignee:
      normalizedSet.has('assignee') ||
      normalizedSet.has('assignees') ||
      normalizedSet.has('personas asignadas'),
    status: normalizedSet.has('status') || normalizedSet.has('estado'),
    mrApprover:
      normalizedSet.has('aprobador mr (users)') ||
      normalizedSet.has('aprobador mr'),
  }

  return {
    exportType,
    rawColumnCount: cleanedHeaders.length,
    presentKeys,
  }
}

/**
 * Resume las capacidades y conteos de un conjunto de filas ya hidratadas de un Sprint
 * para contrastar regresiones contra un nuevo archivo CSV.
 *
 * @param {Array<Object>} previousRows
 * @returns {Object|null}
 */
function summarizePreviousSprintRows(previousRows = []) {
  if (!Array.isArray(previousRows) || previousRows.length === 0) return null

  const typeSummary = summarizeRowsByTaskType(previousRows)

  let explicitTypeCount = 0
  let explicitSprintCount = 0
  let tagsDataCount = 0
  let appVersionsCount = 0
  let complexityCount = 0
  let startDateCount = 0
  let devEndDateCount = 0
  let mrApproverCount = 0

  for (const row of previousRows) {
    if (!row || typeof row !== 'object') continue
    if (normalizeClickUpVocabularyKey(extractRawTaskType(row))) {
      explicitTypeCount += 1
    }
    const rawSprint = row['Sprints'] ?? row['Sprint'] ?? row['sprints']
    if (!row.sprintInherited && !isSprintValueEmpty(rawSprint)) {
      explicitSprintCount += 1
    }
    if (Array.isArray(row.tags) && row.tags.length > 0) {
      tagsDataCount += 1
    }
    if (
      row.versionLabel ||
      (Array.isArray(row.appVersions) && row.appVersions.length > 0)
    ) {
      appVersionsCount += 1
    }
    if (extractRowComplexity(row)) complexityCount += 1
    if (extractRowStartDate(row)) startDateCount += 1
    if (extractRowDevEndDate(row)) devEndDateCount += 1
    if (extractRowMrApprover(row)) mrApproverCount += 1
  }

  return {
    tasksCount: previousRows.length,
    bugsCount: typeSummary.bugsCount,
    husAndTasksCount: typeSummary.userStoriesCount + typeSummary.tasksCount,
    epicsCount: typeSummary.epicsCount,
    explicitTypeCount,
    explicitSprintCount,
    tagsDataCount,
    appVersionsCount,
    complexityCount,
    startDateCount,
    devEndDateCount,
    mrApproverCount,
  }
}

/**
 * Construye el objeto ligero `ingestionAudit` a partir de un arreglo de filas sanitizadas
 * y enriquecidas con jerarquía (`prunedRows`).
 *
 * Se utiliza tanto en la pre-ingesta / carga fresca como en `reprocessStoredSprintRows`
 * al rehidratar Sprints previamente almacenados en `localStorage` o Firestore.
 *
 * @param {Array<Object>} rows - Filas sanitizadas y con jerarquía resuelta
 * @param {Object} [options={}]
 * @param {Array<string>} [options.rawColumns] - Cabeceras originales detectadas en el CSV
 * @param {number} [options.rawRowCount] - Total de filas brutas leídas antes de descartar vacías
 * @param {number} [options.missingTaskIdCount] - Filas sin Task ID
 * @param {number} [options.missingTaskNameCount] - Filas sin Task Name
 * @param {Array<Object>} [options.previousRows] - Filas existentes del Sprint antes de reemplazar/conciliar
 * @param {Object} [options.savedHeaderMeta] - Metadatos de cabecera preservados en caché
 * @param {string} [options.fileName] - Nombre del archivo CSV
 * @param {string} [options.auditedAt] - Timestamp ISO opcional
 * @returns {Object} Objeto serializable liviano `ingestionAudit`
 */
export function buildIngestionAuditFromRows(rows = [], options = {}) {
  const safeRows = Array.isArray(rows) ? rows : []
  const validRowCount = safeRows.length
  const rawRowCount =
    typeof options.rawRowCount === 'number' && options.rawRowCount >= validRowCount
      ? options.rawRowCount
      : validRowCount
  const discardedRowCount = Math.max(0, rawRowCount - validRowCount)

  // Inferir cabeceras si venimos desde filas almacenadas sin `rawColumns`
  let inferredHeaders = Array.isArray(options.rawColumns) ? options.rawColumns : null
  let isInferredFromStoredRows = false

  if (!inferredHeaders) {
    isInferredFromStoredRows = true
    const keySet = new Set()
    for (const r of safeRows) {
      if (!r || typeof r !== 'object') continue
      for (const k of Object.keys(r)) {
        if (!INTERNAL_SYNTHETIC_ROW_FIELDS.includes(k)) {
          keySet.add(k)
        }
      }
    }
    inferredHeaders = Array.from(keySet)
  }

  const headerMeta = inspectCsvHeaderMetadata(
    inferredHeaders,
    options.savedHeaderMeta || null
  )

  // Si inferimos desde filas ya guardadas donde `sanitizeAndPruneClickUpRow` siempre inyecta `tags: []`
  // y `'Task Type': ''`, ajustar presencia real en modo "SOLO COLUMNAS VISIBLES" sin datos
  if (isInferredFromStoredRows && !options.savedHeaderMeta) {
    const anyTags = safeRows.some((r) => Array.isArray(r?.tags) && r.tags.length > 0)
    if (!anyTags && headerMeta.exportType === CSV_EXPORT_MODES.VISIBLE_COLUMNS) {
      headerMeta.presentKeys.tags = false
    }
  }

  // Conteos de tipos y campos por fila usando el diccionario oficial de Dominio
  const typeSummary = summarizeRowsByTaskType(safeRows)
  const deliverableRowsCount = Math.max(0, typeSummary.nonEpicRowsCount)

  let missingTaskIdCount = 0
  let missingTaskNameCount = 0
  let explicitTypeCount = 0
  let heuristicTypeCount = 0
  let explicitSprintCount = 0
  let rowsWithTagsCount = 0
  let bugsWithVersionCount = 0
  let rowsWithComplexityCount = 0
  let rowsWithStartDateCount = 0
  let rowsWithDevEndDateCount = 0
  let rowsWithMrApproverCount = 0
  let assignedDeliverableCount = 0
  let unassignedDeliverableCount = 0
  let mappedStatusCount = 0
  let unmappedStatusCount = 0

  const anomalyCounts = {
    totalTasksWithAnomalies: 0,
    [TASK_ANOMALY_CODES.HEURISTIC_TYPE]: 0,
    [TASK_ANOMALY_CODES.UNASSIGNED]: 0,
    [TASK_ANOMALY_CODES.UNMAPPED_STATUS]: 0,
    [TASK_ANOMALY_CODES.MISSING_VERSION]: 0,
    [TASK_ANOMALY_CODES.MISSING_CYCLE_DATES]: 0,
    [TASK_ANOMALY_CODES.IDENTITY_MISSING]: 0,
  }

  const taskAnomalies = []

  for (let idx = 0; idx < safeRows.length; idx++) {
    const row = safeRows[idx]
    if (!row || typeof row !== 'object') continue

    const taskId = String(
      row['Task ID'] ?? row.task_id ?? row['Custom ID'] ?? ''
    ).trim()
    const taskName = String(
      row['Task Name'] ?? row.task_name ?? row.name ?? ''
    ).trim()

    const lacksId = !taskId
    const lacksName = !taskName
    if (lacksId) missingTaskIdCount += 1
    if (lacksName) missingTaskNameCount += 1

    const typeDesc = classifyClickUpTaskType(row)
    const isContainerEpic = isContainerEpicTask(row)
    const rawType = extractRawTaskType(row)
    const hasExplicitType = Boolean(normalizeClickUpVocabularyKey(rawType))

    if (hasExplicitType) {
      explicitTypeCount += 1
    } else {
      heuristicTypeCount += 1
    }

    const rawSprint = row['Sprints'] ?? row['Sprint'] ?? row['sprints']
    if (!row.sprintInherited && !isSprintValueEmpty(rawSprint)) {
      explicitSprintCount += 1
    }

    const hasTags = Array.isArray(row.tags)
      ? row.tags.length > 0
      : hasCellData(row.tags)
    if (hasTags) rowsWithTagsCount += 1

    const hasVersion = Boolean(
      row.versionLabel ||
        (Array.isArray(row.appVersions) && row.appVersions.length > 0)
    )
    if (typeDesc.isBug && hasVersion) {
      bugsWithVersionCount += 1
    }

    const complexityVal = extractRowComplexity(row)
    if (complexityVal) rowsWithComplexityCount += 1

    const startDateVal = extractRowStartDate(row)
    if (startDateVal) rowsWithStartDateCount += 1

    const devEndDateVal = extractRowDevEndDate(row)
    if (devEndDateVal) rowsWithDevEndDateCount += 1

    if (extractRowMrApprover(row)) rowsWithMrApproverCount += 1

    // Assignee sobre entregables medibles (excluyendo Épicas contenedoras)
    const effectiveAssignee = extractRowAssignee(row, false)
    if (!isContainerEpic) {
      if (effectiveAssignee) {
        assignedDeliverableCount += 1
      } else {
        unassignedDeliverableCount += 1
      }
    }

    // Estado oficial según clickupStatusVocabulary.js
    const rawStatusStr = String(row['Status'] ?? row.status ?? '').trim()
    const statusDesc = resolveClickUpStatusDescriptor(row)
    if (statusDesc.isUnmapped) {
      unmappedStatusCount += 1
    } else {
      mappedStatusCount += 1
    }

    // Registro compacto de anomalías por tarea para el Log inferior del Dashboard
    const rowCodes = []
    const rowIssues = []

    if (lacksId || lacksName) {
      rowCodes.push(TASK_ANOMALY_CODES.IDENTITY_MISSING)
      rowIssues.push(
        lacksId && lacksName
          ? 'Sin Task ID ni Task Name'
          : lacksId
            ? 'Sin Task ID'
            : 'Sin Task Name'
      )
      anomalyCounts[TASK_ANOMALY_CODES.IDENTITY_MISSING] += 1
    }

    if (!hasExplicitType) {
      rowCodes.push(TASK_ANOMALY_CODES.HEURISTIC_TYPE)
      rowIssues.push(`Tipo vacío resuelto por heurística (${typeDesc.shortLabel})`)
      anomalyCounts[TASK_ANOMALY_CODES.HEURISTIC_TYPE] += 1
    }

    if (!isContainerEpic && !effectiveAssignee) {
      rowCodes.push(TASK_ANOMALY_CODES.UNASSIGNED)
      rowIssues.push('Sin Assignee')
      anomalyCounts[TASK_ANOMALY_CODES.UNASSIGNED] += 1
    }

    if (statusDesc.isUnmapped) {
      rowCodes.push(TASK_ANOMALY_CODES.UNMAPPED_STATUS)
      rowIssues.push(
        rawStatusStr
          ? `Estado no estándar ("${rawStatusStr}")`
          : 'Estado vacío'
      )
      anomalyCounts[TASK_ANOMALY_CODES.UNMAPPED_STATUS] += 1
    }

    if (typeDesc.isBug && !hasVersion) {
      rowCodes.push(TASK_ANOMALY_CODES.MISSING_VERSION)
      rowIssues.push('Sin etiquetas de versión')
      anomalyCounts[TASK_ANOMALY_CODES.MISSING_VERSION] += 1
    }

    // Fechas de ciclo: exigibles cuando el entregable ya inició o salió de desarrollo
    if (!isContainerEpic && !statusDesc.isBacklog && !statusDesc.isUnmapped) {
      const missingStart = !startDateVal
      const missingEnd =
        statusDesc.hasExitedDevelopment &&
        !devEndDateVal &&
        !extractRowFallbackCloseDate(row)

      if (missingStart || missingEnd) {
        rowCodes.push(TASK_ANOMALY_CODES.MISSING_CYCLE_DATES)
        if (missingStart && missingEnd) {
          rowIssues.push('Sin fechas de ciclo (Start Date y Fin DES)')
        } else if (missingStart) {
          rowIssues.push('Sin fechas de ciclo (falta Start Date)')
        } else {
          rowIssues.push('Sin fechas de ciclo (falta Fecha de Fin DES)')
        }
        anomalyCounts[TASK_ANOMALY_CODES.MISSING_CYCLE_DATES] += 1
      }
    }

    if (rowCodes.length > 0) {
      anomalyCounts.totalTasksWithAnomalies += 1
      if (taskAnomalies.length < MAX_PERSISTED_TASK_ANOMALIES) {
        taskAnomalies.push({
          id: taskId || `fila-${idx + 1}`,
          title: (taskName || 'Tarea sin título').slice(0, 140),
          status: rawStatusStr || 'Sin estado',
          statusLabel: statusDesc.displayLabel || rawStatusStr || 'Sin clasificar',
          statusHex: statusDesc.colorHex || '#94A3B8',
          url: row.clickupUrl || buildClickUpTaskUrl(taskId),
          codes: rowCodes,
          issues: rowIssues,
        })
      }
    }
  }

  // Sobrescribir conteos de identidad si se detectaron antes de descartar filas
  if (
    typeof options.missingTaskIdCount === 'number' &&
    options.missingTaskIdCount > missingTaskIdCount
  ) {
    missingTaskIdCount = options.missingTaskIdCount
  }
  if (
    typeof options.missingTaskNameCount === 'number' &&
    options.missingTaskNameCount > missingTaskNameCount
  ) {
    missingTaskNameCount = options.missingTaskNameCount
  }

  // Evaluador uniforme del estado de cada columna clave contra el diccionario del sistema
  const resolveColState = (isPresentInCsv, filledCount) => {
    if (!isPresentInCsv) return COLUMN_AUDIT_STATES.MISSING
    if (filledCount <= 0) return COLUMN_AUDIT_STATES.EMPTY
    return COLUMN_AUDIT_STATES.WITH_DATA
  }

  const usedFallbackSprintName = explicitSprintCount === 0
  const effectiveDeliverableDenom = deliverableRowsCount || validRowCount

  const taskTypeState = resolveColState(
    headerMeta.presentKeys.taskType,
    explicitTypeCount
  )
  const sprintsState = resolveColState(
    headerMeta.presentKeys.sprints,
    explicitSprintCount
  )
  const tagsState = resolveColState(headerMeta.presentKeys.tags, rowsWithTagsCount)
  const complexityState = resolveColState(
    headerMeta.presentKeys.complexity,
    rowsWithComplexityCount
  )
  const startDateState = resolveColState(
    headerMeta.presentKeys.startDate,
    rowsWithStartDateCount
  )
  const devEndDateState = resolveColState(
    headerMeta.presentKeys.devEndDate,
    rowsWithDevEndDateCount
  )
  const assigneeState = resolveColState(
    headerMeta.presentKeys.assignee,
    assignedDeliverableCount || (validRowCount > 0 && deliverableRowsCount === 0 ? 1 : 0)
  )
  const statusState = resolveColState(
    headerMeta.presentKeys.status,
    mappedStatusCount + unmappedStatusCount
  )

  const columnChecks = [
    {
      key: 'taskType',
      columnName: `${CLICKUP_ACTIVE_COLUMNS[0]} / Type`,
      state: taskTypeState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[taskTypeState],
      filledCount: explicitTypeCount,
      targetCount: validRowCount,
      explicitTypeCount,
      heuristicTypeCount,
      detailText:
        taskTypeState === COLUMN_AUDIT_STATES.MISSING
          ? `Ausente · ${heuristicTypeCount} resueltas por heurística`
          : `${explicitTypeCount} explícitas · ${heuristicTypeCount} por heurística`,
      kpiImpact: 'Clasificación oficial de Bugs, HUs y Épicas en KPI 02 y KPI 03',
      bulletAlert:
        taskTypeState === COLUMN_AUDIT_STATES.MISSING
          ? `Task Type / Type ausente en CSV → ${validRowCount}/${validRowCount} tareas clasificadas por heurística de respaldo (KPI 02 y KPI 03)`
          : taskTypeState === COLUMN_AUDIT_STATES.EMPTY
            ? `Task Type / Type vacía en ${validRowCount}/${validRowCount} filas → Clasificación resuelta por heurística de respaldo (KPI 02 y KPI 03)`
            : null,
    },
    {
      key: 'sprints',
      columnName: CLICKUP_ACTIVE_COLUMNS[6],
      state: sprintsState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[sprintsState],
      filledCount: explicitSprintCount,
      targetCount: validRowCount,
      usedFallbackSprintName,
      detailText:
        sprintsState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `Explícita en ${explicitSprintCount}/${validRowCount} filas`
          : 'Usó nombre de respaldo (sin Sprints explícito)',
      kpiImpact: 'Detección oficial del ciclo y validación de alcance en KPI 09',
      bulletAlert:
        sprintsState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Sprints ausente (usará nombre de respaldo) → Impacta validación de alcance oficial en KPI 09'
          : sprintsState === COLUMN_AUDIT_STATES.EMPTY
            ? `Columna Sprints vacía en ${validRowCount}/${validRowCount} filas (usará nombre de respaldo) → Impacta alcance en KPI 09`
            : null,
    },
    {
      key: 'tags',
      columnName: `${CLICKUP_ACTIVE_COLUMNS[5]} / Tags`,
      state: tagsState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[tagsState],
      filledCount: rowsWithTagsCount,
      targetCount: validRowCount,
      bugsWithVersionCount,
      detailText:
        tagsState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `${rowsWithTagsCount}/${validRowCount} tareas con tags (${bugsWithVersionCount}/${typeSummary.bugsCount} Bugs con versión)`
          : 'Sin etiquetas de versión ni plataforma',
      kpiImpact: 'Desglose de versiones de App y plataforma Android/iOS en KPI 02 y KPI 05',
      bulletAlert:
        tagsState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna tags ausente en el CSV → Sin versiones de App ni plataforma Android/iOS en KPI 02 y KPI 05'
          : tagsState === COLUMN_AUDIT_STATES.EMPTY
            ? `Columna tags vacía en ${validRowCount}/${validRowCount} filas → KPI 02 y KPI 05 sin versiones ni Android/iOS`
            : null,
    },
    {
      key: 'complexity',
      columnName: CLICKUP_ACTIVE_COLUMNS[8],
      state: complexityState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[complexityState],
      filledCount: rowsWithComplexityCount,
      targetCount: effectiveDeliverableDenom,
      detailText:
        complexityState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `${rowsWithComplexityCount}/${effectiveDeliverableDenom} entregables con complejidad`
          : `Vacía en ${validRowCount}/${validRowCount} filas`,
      kpiImpact: 'Valor Limpio (pts) y Tiempo de Ciclo por Complejidad en KPI 01 / KPI 03',
      bulletAlert:
        complexityState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Complejidad (drop down) ausente → Valor Limpio proyectará 0 pts y KPI 01 sin dificultad'
          : complexityState === COLUMN_AUDIT_STATES.EMPTY
            ? `Complejidad vacía en ${validRowCount}/${validRowCount} filas → Valor Limpio proyectará 0 pts`
            : null,
    },
    {
      key: 'startDate',
      columnName: CLICKUP_ACTIVE_COLUMNS[4],
      state: startDateState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[startDateState],
      filledCount: rowsWithStartDateCount,
      targetCount: effectiveDeliverableDenom,
      detailText:
        startDateState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `${rowsWithStartDateCount}/${effectiveDeliverableDenom} entregables con inicio`
          : `Sin fecha de inicio en ${validRowCount}/${validRowCount} filas`,
      kpiImpact: 'Tiempo Real de Construcción (KPI 01), Velocidad MTTR (KPI 02) y Espera (KPI 08)',
      bulletAlert:
        startDateState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Start Date ausente → Tiempo Real de Construcción (KPI 01) y Velocidad de Resolución (KPI 02) en 0h'
          : startDateState === COLUMN_AUDIT_STATES.EMPTY
            ? `Start Date vacía en ${validRowCount}/${validRowCount} filas → Tiempo de Construcción (KPI 01) y Velocidad (KPI 02) en 0h`
            : null,
    },
    {
      key: 'devEndDate',
      columnName: CLICKUP_ACTIVE_COLUMNS[9],
      state: devEndDateState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[devEndDateState],
      filledCount: rowsWithDevEndDateCount,
      targetCount: effectiveDeliverableDenom,
      detailText:
        devEndDateState === COLUMN_AUDIT_STATES.WITH_DATA
          ? `${rowsWithDevEndDateCount}/${effectiveDeliverableDenom} entregables con fin DES`
          : `Sin Fecha de Fin (DES) en ${validRowCount}/${validRowCount} filas`,
      kpiImpact: 'Marca exacta de cierre técnico en Tiempo Real de Construcción (KPI 01) y Velocidad (KPI 02)',
      bulletAlert:
        devEndDateState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Fecha de Fin (DES) ausente → KPI 01 y KPI 02 dependerán de Date Done / Date Closed si existen'
          : devEndDateState === COLUMN_AUDIT_STATES.EMPTY
            ? `Fecha de Fin (DES) vacía en ${validRowCount}/${validRowCount} filas → Sin marca de fin técnico en KPI 01`
            : null,
    },
    {
      key: 'assignee',
      columnName: CLICKUP_ACTIVE_COLUMNS[3],
      state: assigneeState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[assigneeState],
      filledCount: assignedDeliverableCount,
      targetCount: effectiveDeliverableDenom,
      unassignedCount: unassignedDeliverableCount,
      detailText:
        assigneeState === COLUMN_AUDIT_STATES.WITH_DATA
          ? unassignedDeliverableCount > 0
            ? `${assignedDeliverableCount} asignadas · ${unassignedDeliverableCount} Sin asignar`
            : `${assignedDeliverableCount}/${effectiveDeliverableDenom} entregables asignados`
          : '100% Sin asignar',
      kpiImpact: 'Tarjetas de Carga por Desarrollador y distribución en KPI 02 / KPI 07',
      bulletAlert:
        assigneeState === COLUMN_AUDIT_STATES.MISSING
          ? 'Columna Assignee ausente → Todas las tareas quedarán agrupadas como "Sin asignar"'
          : assigneeState === COLUMN_AUDIT_STATES.EMPTY
            ? `Assignee vacía en ${validRowCount}/${validRowCount} filas → Todas las tareas quedarán "Sin asignar"`
            : null,
    },
    {
      key: 'status',
      columnName: CLICKUP_ACTIVE_COLUMNS[2],
      state: statusState,
      stateLabel: COLUMN_AUDIT_STATE_LABELS[statusState],
      filledCount: mappedStatusCount,
      targetCount: validRowCount,
      unmappedStatusCount,
      detailText:
        unmappedStatusCount > 0
          ? `${mappedStatusCount} oficiales · ${unmappedStatusCount} fuera del vocabulario`
          : `${mappedStatusCount}/${validRowCount} en vocabulario oficial`,
      kpiImpact: 'Pipeline de estados en KPI 02, KPI 03, KPI 04 y tarjetas de desarrollador',
      bulletAlert:
        statusState === COLUMN_AUDIT_STATES.MISSING ||
        statusState === COLUMN_AUDIT_STATES.EMPTY
          ? 'Columna Status ausente o vacía → No es posible proyectar estados del Sprint'
          : null,
    },
  ]

  const missingOrEmptyColumns = columnChecks
    .filter(
      (col) =>
        col.state === COLUMN_AUDIT_STATES.MISSING ||
        col.state === COLUMN_AUDIT_STATES.EMPTY
    )
    .map((col) => ({
      key: col.key,
      columnName: col.columnName,
      state: col.state,
      stateLabel: col.stateLabel,
      detailText: col.detailText,
      kpiImpact: col.kpiImpact,
      bulletAlert: col.bulletAlert,
    }))

  // 3. Comparación contra el estado YA EXISTENTE del Sprint (si aplica)
  const prevSummary = summarizePreviousSprintRows(options.previousRows)
  let previousComparison = null
  const regressionAlerts = []

  if (prevSummary) {
    if (
      (prevSummary.appVersionsCount > 0 || prevSummary.tagsDataCount > 0) &&
      tagsState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        prevSummary.appVersionsCount > 0
          ? '⚠️ El Sprint actual tiene columna tags con versiones de App y el nuevo CSV no la incluye o viene vacía'
          : '⚠️ El Sprint actual tiene etiquetas en tags y el nuevo CSV no las incluye'
      )
    }

    if (
      prevSummary.complexityCount > 0 &&
      complexityState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene Complejidad estimada y el nuevo CSV la perdería (Valor Limpio caería a 0 pts)'
      )
    }

    if (
      prevSummary.explicitTypeCount > 0 &&
      taskTypeState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene Task Type oficial explícito y el nuevo CSV pasaría a heurística de respaldo'
      )
    }

    if (
      prevSummary.explicitSprintCount > 0 &&
      sprintsState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene columna Sprints explícita y el nuevo CSV no la incluye'
      )
    }

    if (
      prevSummary.startDateCount > 0 &&
      startDateState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene fechas de inicio (Start Date) y el nuevo CSV no las incluye'
      )
    }

    if (
      prevSummary.devEndDateCount > 0 &&
      devEndDateState !== COLUMN_AUDIT_STATES.WITH_DATA
    ) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene Fecha de Fin (DES) registrada y el nuevo CSV no la incluye'
      )
    }

    if (prevSummary.mrApproverCount > 0 && rowsWithMrApproverCount === 0) {
      regressionAlerts.push(
        '⚠️ El Sprint actual tiene Aprobador MR registrado y el nuevo CSV viene sin aprobadores'
      )
    }

    previousComparison = {
      hasPrevious: true,
      prevTasksCount: prevSummary.tasksCount,
      prevBugsCount: prevSummary.bugsCount,
      prevHusAndTasksCount: prevSummary.husAndTasksCount,
      prevEpicsCount: prevSummary.epicsCount,
      newTasksCount: validRowCount,
      newBugsCount: typeSummary.bugsCount,
      tasksDelta: validRowCount - prevSummary.tasksCount,
      bugsDelta: typeSummary.bugsCount - prevSummary.bugsCount,
      summaryText: `Antes: ${prevSummary.tasksCount} tareas (${prevSummary.bugsCount} Bugs) → Nuevo CSV: ${validRowCount} tareas (${typeSummary.bugsCount} Bugs)`,
      regressionAlerts,
    }
  }

  // Construir lista concisa de viñetas para el Modal Revisor Pre-Ingesta
  const preIngestionBullets = []

  if (discardedRowCount > 0) {
    preIngestionBullets.push(
      `${discardedRowCount} fila(s) en blanco o sin datos útiles fueron descartadas (${validRowCount}/${rawRowCount} válidas)`
    )
  }
  if (missingTaskIdCount > 0 || missingTaskNameCount > 0) {
    preIngestionBullets.push(
      `Identidad incompleta: ${missingTaskIdCount} sin Task ID y ${missingTaskNameCount} sin Task Name`
    )
  }

  for (const regAlert of regressionAlerts) {
    preIngestionBullets.push(regAlert)
  }

  for (const col of missingOrEmptyColumns) {
    if (col.bulletAlert) {
      preIngestionBullets.push(col.bulletAlert)
    }
  }

  // Avisos parciales concisos cuando la columna existe con datos pero tiene huecos relevantes
  if (
    taskTypeState === COLUMN_AUDIT_STATES.WITH_DATA &&
    heuristicTypeCount > 0
  ) {
    preIngestionBullets.push(
      `Task Type vacío en ${heuristicTypeCount}/${validRowCount} filas → Resueltas por heurística de respaldo (${explicitTypeCount} explícitas)`
    )
  }
  if (
    assigneeState === COLUMN_AUDIT_STATES.WITH_DATA &&
    unassignedDeliverableCount > 0
  ) {
    preIngestionBullets.push(
      `${unassignedDeliverableCount} entregable(s) en estado "Sin asignar" → Agrupados fuera de desarrolladores individuales`
    )
  }
  if (unmappedStatusCount > 0) {
    preIngestionBullets.push(
      `${unmappedStatusCount} tarea(s) con Status fuera del vocabulario oficial de ClickUp`
    )
  }

  // Determinación del Semáforo de Salud
  let healthStatus = INGESTION_HEALTH_STATUS.OPTIMAL
  if (
    regressionAlerts.length > 0 ||
    discardedRowCount > 0 ||
    missingTaskIdCount > 0 ||
    missingTaskNameCount > 0 ||
    statusState !== COLUMN_AUDIT_STATES.WITH_DATA
  ) {
    healthStatus = INGESTION_HEALTH_STATUS.RISK
  } else if (
    missingOrEmptyColumns.length > 0 ||
    heuristicTypeCount > 0 ||
    unmappedStatusCount > 0 ||
    unassignedDeliverableCount > 0
  ) {
    healthStatus = INGESTION_HEALTH_STATUS.WARNING
  }

  return {
    auditedAt: options.auditedAt || new Date().toISOString(),
    fileName: String(options.fileName || '').trim(),
    exportType: headerMeta.exportType,
    exportBadgeLabel:
      headerMeta.exportType === CSV_EXPORT_MODES.ALL_COLUMNS
        ? 'Todas las columnas'
        : 'Solo visibles',
    rawColumnCount: headerMeta.rawColumnCount,
    rawRowCount,
    validRowCount,
    discardedRowCount,
    missingTaskIdCount,
    missingTaskNameCount,
    healthStatus,
    healthLabel: INGESTION_HEALTH_LABELS[healthStatus],
    headerMeta,
    breakdown: {
      totalRows: validRowCount,
      bugsCount: typeSummary.bugsCount,
      husAndTasksCount: typeSummary.userStoriesCount + typeSummary.tasksCount,
      userStoriesCount: typeSummary.userStoriesCount,
      tasksCount: typeSummary.tasksCount,
      epicsCount: typeSummary.epicsCount,
      explicitTypeCount,
      heuristicTypeCount,
    },
    columnChecks,
    missingOrEmptyColumns,
    columnAlertsCount: missingOrEmptyColumns.length + regressionAlerts.length,
    previousComparison,
    preIngestionBullets,
    anomalyCounts,
    taskAnomalies,
  }
}

/**
 * Ejecuta la auditoría pre-ingesta en memoria temporal sobre el texto crudo de un CSV
 * ANTES de confirmar su hidratación en `useSchemaCatalogStore` o guardar el Sprint.
 * No muta ningún store, caché global ni estado persistido.
 *
 * @param {string} rawCsvText - Contenido de texto crudo del archivo CSV
 * @param {Object} [options={}]
 * @param {Array<Object>} [options.previousRows=[]] - Filas actuales del Sprint si ya existía
 * @param {string} [options.targetSprintName=''] - Nombre de sprint objetivo opcional
 * @param {string} [options.fileName=''] - Nombre original del archivo CSV
 * @returns {Object} Objeto `ingestionAudit` listo para renderizar en `SprintModal.vue`
 * @throws {Error} Si el archivo CSV está vacío o corrupto según `validateCsvIntegrity`
 */
export function analyzeCsvPreIngestion(rawCsvText, options = {}) {
  const trimmedInput = String(rawCsvText ?? '').replace(/^\uFEFF/, '').trim()
  if (!trimmedInput) {
    throw new Error('El archivo CSV está vacío o no contiene registros válidos.')
  }

  const parsedResult = Papa.parse(trimmedInput, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => cleanHeaderName(header),
  })

  const integrity = validateCsvIntegrity(parsedResult)
  if (!integrity.isValid) {
    throw new Error(
      integrity.error || 'El archivo CSV proporcionado es inválido o corrupto.'
    )
  }

  const rawData = Array.isArray(parsedResult.data) ? parsedResult.data : []
  const tempRows = []

  for (let i = 0; i < rawData.length; i++) {
    const rawRow = rawData[i]
    if (!rawRow || typeof rawRow !== 'object') continue

    const cleanRow = sanitizeAndPruneClickUpRow(rawRow)
    const hasMeaningfulContent = Object.entries(cleanRow).some(
      ([key, val]) =>
        !INTERNAL_SYNTHETIC_ROW_FIELDS.includes(key) &&
        !EXCLUDED_DOMAIN_COLUMNS.includes(key) &&
        (Array.isArray(val)
          ? val.length > 0
          : val !== '' && val !== null && val !== undefined)
    )

    if (hasMeaningfulContent) {
      tempRows.push(cleanRow)
    }
  }

  if (tempRows.length === 0) {
    throw new Error(
      'El archivo CSV no contiene tareas con datos legibles tras la sanitización.'
    )
  }

  const injectionResult = injectSprintIntoEmptyRows(tempRows, {
    targetSprintName: options.targetSprintName || options.sprintName,
  })
  const detectedSprintName =
    options.targetSprintName ||
    options.sprintName ||
    injectionResult.dominantSprintName ||
    extractSprintNameFromClickUpRows(tempRows)

  const hierarchyRows = enrichRowsWithHierarchy(tempRows, {
    targetSprintName: detectedSprintName,
  })

  return buildIngestionAuditFromRows(hierarchyRows, {
    rawColumns: integrity.columns,
    rawRowCount: rawData.length,
    previousRows: options.previousRows,
    fileName: options.fileName,
  })
}
