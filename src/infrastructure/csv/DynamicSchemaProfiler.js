/**
 * ============================================================================
 * Perfilador de Infraestructura: DynamicSchemaProfiler.js
 * Capa: Infrastructure / CSV
 * Descripción:
 *   Analizador e inspector dinámico en un solo pase `O(N * M)` que construye:
 *     1. `schemaCatalog`: Catálogo semántico completo de columnas detectadas
 *        (cardinalidad, muestras, rangos numéricos/temporales y tasa de ocupación).
 *     2. `groupedFieldsForUi`: Agrupación en las 6 categorías visuales del
 *        Constructor Dinámico de Métricas (`DATE`, `STATUS_AND_CATEGORY`,
 *        `NUMERIC`, `USER`, `TAGS`, `NEW_CUSTOM`), respetando el bloqueo de
 *        `'Due Date'` y el aislamiento horario exclusivo de `'App Web'`.
 *     3. `columnAvailability` (**Candado contra Falsos Ceros / Falsos 100%**):
 *        Audita cada campo operativo crítico (`Complejidad (drop down)`,
 *        `Aprobador MR (users)`, `Fecha de Fin (DES) (date)`, `tags`, `Parent ID`,
 *        `Created By`, `Time Logged`, etc.) calculando `presentInHeader`,
 *        `populatedCount` e `isEmptyInCsv`. Si `populatedCount === 0`, marca
 *        `isEmptyInCsv: true` y `availabilityStatus: 'SIN_DATOS_CSV'` para que
 *        la capa de métricas jamás invente `'MR al 100%'` o `'0% Plataforma'`.
 * ============================================================================
 */

import {
  CLICKUP_ACTIVE_COLUMNS,
  CLICKUP_BASE_COLUMNS,
  EXCLUDED_DOMAIN_COLUMNS,
  FIELD_UI_GROUPS,
  HIERARCHY_AND_AUDIT_COLUMNS,
  VISIBLE_BASE_COLUMNS,
  WEB_EXCLUSIVE_TIME_COLUMNS,
  extractSprintNameFromClickUpRows,
  isAppWebSquad,
} from '../../domain/schema/clickupSchemaConstants.js'
import {
  parseClickUpDate,
  parseClickUpDurationToMinutes,
} from '../../domain/schema/dateResolutionPolicy.js'
import {
  INTERNAL_SYNTHETIC_ROW_FIELDS,
  parseAndPruneCsv,
  sanitizeAndPruneClickUpRow,
} from './CsvIngestionAdapter.js'

/**
 * Identificadores exactos de agrupación visual (`uiFieldGroup`) consumidos
 * por el Constructor Dinámico de Métricas y los Stores de Estado.
 */
export const UI_FIELD_GROUPS = Object.freeze({
  DATE: 'DATE',
  STATUS_AND_CATEGORY: 'STATUS_AND_CATEGORY',
  NUMERIC: 'NUMERIC',
  USER: 'USER',
  TAGS: 'TAGS',
  NEW_CUSTOM: 'NEW_CUSTOM',
})

/**
 * Etiquetas en español para cada categoría visual del Constructor de Métricas.
 */
export const UI_FIELD_GROUP_LABELS = Object.freeze({
  [UI_FIELD_GROUPS.DATE]: FIELD_UI_GROUPS.DATE_FIELDS.label,
  [UI_FIELD_GROUPS.STATUS_AND_CATEGORY]: FIELD_UI_GROUPS.STATUS_CATEGORY_FIELDS.label,
  [UI_FIELD_GROUPS.NUMERIC]: FIELD_UI_GROUPS.NUMERIC_FIELDS.label,
  [UI_FIELD_GROUPS.USER]: FIELD_UI_GROUPS.USER_FIELDS.label,
  [UI_FIELD_GROUPS.TAGS]: FIELD_UI_GROUPS.TAG_FIELDS.label,
  [UI_FIELD_GROUPS.NEW_CUSTOM]: FIELD_UI_GROUPS.NEW_CUSTOM_FIELDS.label,
})

/**
 * Estados canónicos de disponibilidad de columna en el CSV para blindar la capa
 * de métricas contra falsos ceros (`0%`) o falsos cumplimientos (`100%`).
 */
export const CSV_DATA_AVAILABILITY_STATUS = Object.freeze({
  NO_DATA: 'SIN_DATOS_CSV',
  AVAILABLE: 'DISPONIBLE',
})

/**
 * Campos operativos auditados de forma obligatoria en `columnAvailability`
 * para activar el candado `'SIN_DATOS_CSV'` cuando `populatedCount === 0`.
 */
export const OPERATIONAL_GUARDED_COLUMNS = Object.freeze([
  'Complejidad (drop down)',
  'Aprobador MR (users)',
  'Fecha de Fin (DES) (date)',
  'tags',
  'Parent ID',
  'Created By',
  'Time Logged',
  'Time Logged Rolled Up',
  'Start Date',
  'Priority',
  'Sprints',
  'Task Type',
])

/**
 * Columnas base conocidas que representan fechas válidas para análisis temporal.
 */
const KNOWN_BASE_DATE_COLUMNS = new Set([
  ...FIELD_UI_GROUPS.DATE_FIELDS.fields,
  'Fecha de Fin (DES)',
  'Date Started',
  'Date Created Text',
  'Date Updated Text',
  'Date Closed Text',
  'Date Done Text',
  'Date Started Text',
  'Start Date Text',
])

/**
 * Columnas base numéricas y de registro horario.
 */
const KNOWN_BASE_NUMERIC_COLUMNS = new Set([
  'Time Estimated',
  'Time Spent',
  'Time Logged',
  'Time Logged Rolled Up',
  'Sprint Points',
  'Checklists',
  'Comments',
  'Assigned Comments',
])

/**
 * Columnas de texto libre o identificadores de alta cardinalidad donde se limita
 * el tamaño de `uniqueValuesSet` para proteger la memoria RAM.
 */
const FREE_TEXT_BASE_COLUMNS = new Set([
  'Task Name',
  'Task Description',
  'Task ID',
  'Custom ID',
  'Parent ID',
  'Parent URL',
])

const MAX_FREE_TEXT_UNIQUE_CAP = 250
const MAX_SAMPLE_VALUES = 5

/**
 * Conjunto en minúsculas de todas las columnas canónicas conocidas de ClickUp
 * (42 base + 12 homologadas + jerarquía + horas de App Web) para distinguirlas
 * de columnas personalizadas nuevas (`NEW_CUSTOM`).
 */
const KNOWN_CANONICAL_LOWER_SET = new Set(
  [
    ...CLICKUP_BASE_COLUMNS,
    ...VISIBLE_BASE_COLUMNS,
    ...HIERARCHY_AND_AUDIT_COLUMNS,
    ...WEB_EXCLUSIVE_TIME_COLUMNS,
    'Type',
    'Creado por',
  ].map((col) => col.toLowerCase())
)

const ACTIVE_COLUMNS_LOWER_SET = new Set(
  [...CLICKUP_ACTIVE_COLUMNS, ...VISIBLE_BASE_COLUMNS].map((col) =>
    col.toLowerCase()
  )
)

/**
 * Marcadores textuales que equivalen a celda vacía o sin estimación/asignación real.
 */
const EMPTY_PLACEHOLDER_TOKENS = new Set([
  '',
  '-',
  '—',
  '–',
  '[]',
  '{}',
  'null',
  'none',
  'n/a',
  'na',
  'nan',
  'undefined',
  'unassigned',
  'sin asignar',
  'sin responsable',
  'sin aprobador',
  'sin estimar',
  'sin especificar',
])

/**
 * Determina si una celda contiene un dato operativo real y significativo
 * (descartando cadenas vacías, `'[]'`, guiones y marcadores `'Sin estimar'`).
 *
 * @param {string} columnName - Nombre de la columna evaluada
 * @param {unknown} cellValue - Valor almacenado en la fila
 * @returns {boolean} `true` si la celda aporta un dato real poblado
 */
function hasMeaningfulOperationalCellValue(columnName, cellValue) {
  if (cellValue === null || cellValue === undefined) return false

  if (Array.isArray(cellValue)) {
    return cellValue.some((item) => hasMeaningfulOperationalCellValue(columnName, item))
  }

  const str = String(cellValue).replace(/[\[\]{}"']/g, '').trim()
  if (!str) return false

  const lower = str.toLowerCase()
  if (EMPTY_PLACEHOLDER_TOKENS.has(lower)) return false
  if (str.replace(/[-—–_.\s]/g, '') === '') return false

  // En columnas de horas ('Time Logged'), '0', '0m' o '0h 0m' indican ausencia de horas registradas
  const colLower = String(columnName || '').toLowerCase()
  if (colLower === 'time logged' || colLower === 'time logged rolled up') {
    return parseClickUpDurationToMinutes(cellValue) > 0
  }

  return true
}

/**
 * Intenta convertir un escalar a número finito válido.
 *
 * @param {unknown} val
 * @returns {number|null}
 */
function tryParseFiniteNumber(val) {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null
  }
  if (typeof val === 'string') {
    const trimmed = val.trim()
    if (!trimmed) return null
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed)
      return Number.isFinite(parsed) ? parsed : null
    }
  }
  return null
}

/**
 * Infiere el subtipo funcional de una columna personalizada nueva (`NEW_CUSTOM`).
 *
 * @param {string} columnName
 * @param {Object} stats
 * @returns {'DATE'|'NUMERIC'|'USER'|'TAGS'|'STATUS_AND_CATEGORY'}
 */
function inferAnalyticalSubType(columnName, stats) {
  const lower = columnName.toLowerCase()

  if (lower.includes('(date)') || lower.startsWith('fecha')) {
    return UI_FIELD_GROUPS.DATE
  }
  if (lower.includes('(users)') || lower.includes('responsable') || lower.includes('aprobador')) {
    return UI_FIELD_GROUPS.USER
  }
  if (lower.includes('(labels)')) {
    return UI_FIELD_GROUPS.TAGS
  }
  if (
    lower.includes('(number)') ||
    lower.includes('(currency)') ||
    lower.includes('(formula)') ||
    lower.includes('(progress')
  ) {
    return UI_FIELD_GROUPS.NUMERIC
  }
  if (lower.includes('(drop down)')) {
    return UI_FIELD_GROUPS.STATUS_AND_CATEGORY
  }

  if (stats.nonEmptyCount > 0) {
    const numericRatio = stats.numericCount / stats.nonEmptyCount
    const dateRatio = stats.dateValidCount / stats.nonEmptyCount

    if (numericRatio >= 0.85 && !stats.looksLikeEpochTimestamp) {
      return UI_FIELD_GROUPS.NUMERIC
    }
    if (dateRatio >= 0.85) {
      return UI_FIELD_GROUPS.DATE
    }
  }

  return UI_FIELD_GROUPS.STATUS_AND_CATEGORY
}

/**
 * Clasifica una columna dentro de las 6 categorías visuales (`UI_FIELD_GROUPS`).
 *
 * @param {string} columnName
 * @param {boolean} isCanonicalColumn
 * @returns {string}
 */
function classifyColumnUiGroup(columnName, isCanonicalColumn) {
  if (!isCanonicalColumn) {
    return UI_FIELD_GROUPS.NEW_CUSTOM
  }

  const lower = columnName.toLowerCase()
  if (lower === 'tags' || FIELD_UI_GROUPS.TAG_FIELDS.fields.includes(columnName)) {
    return UI_FIELD_GROUPS.TAGS
  }

  if (
    FIELD_UI_GROUPS.USER_FIELDS.fields.includes(columnName) ||
    lower === 'created by' ||
    lower === 'creado por' ||
    /\(users\)$/i.test(columnName)
  ) {
    return UI_FIELD_GROUPS.USER
  }

  if (KNOWN_BASE_DATE_COLUMNS.has(columnName)) {
    return UI_FIELD_GROUPS.DATE
  }

  if (KNOWN_BASE_NUMERIC_COLUMNS.has(columnName)) {
    return UI_FIELD_GROUPS.NUMERIC
  }

  return UI_FIELD_GROUPS.STATUS_AND_CATEGORY
}

/**
 * Normaliza la fuente de entrada de `profileDynamicSchema` extrayendo `prunedRows`,
 * `detectedSprintName`, `seedColumns`, `rawHeaders` y `exportFormat`.
 *
 * @param {string|Array<Object>|Object} input
 * @param {Object} [options={}]
 * @returns {{
 *   prunedRows: Array<Object>,
 *   detectedSprintName: string,
 *   seedColumns: Array<string>,
 *   rawHeaders: Array<string>,
 *   hasExplicitHeaderList: boolean,
 *   exportFormat: string|null
 * }}
 */
function resolveNormalizedInput(input, options = {}) {
  if (typeof input === 'string') {
    const parsed = parseAndPruneCsv(input, options)
    return {
      prunedRows: parsed.prunedRows,
      detectedSprintName: parsed.detectedSprintName,
      seedColumns: parsed.columns || [],
      rawHeaders: parsed.rawHeaders || parsed.columns || [],
      hasExplicitHeaderList: true,
      exportFormat: parsed.exportFormat || null,
    }
  }

  if (
    input &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    Array.isArray(input.prunedRows)
  ) {
    const cleanRows = input.prunedRows.map((row) =>
      row && row.agileTaskType ? row : sanitizeAndPruneClickUpRow(row, options)
    )
    const sprintName =
      input.detectedSprintName || extractSprintNameFromClickUpRows(cleanRows)
    const attachedRawHeaders = Array.isArray(input.rawHeaders)
      ? input.rawHeaders
      : Array.isArray(input.prunedRows?.__csvRawHeaders)
        ? input.prunedRows.__csvRawHeaders
        : Array.isArray(input.columns)
          ? input.columns
          : []

    return {
      prunedRows: cleanRows,
      detectedSprintName: sprintName,
      seedColumns: Array.isArray(input.columns) ? input.columns : [],
      rawHeaders: attachedRawHeaders,
      hasExplicitHeaderList: attachedRawHeaders.length > 0,
      exportFormat:
        input.exportFormat || input.prunedRows?.__exportFormat || null,
    }
  }

  if (Array.isArray(input)) {
    const attachedRawHeaders = Array.isArray(input.__csvRawHeaders)
      ? input.__csvRawHeaders
      : []
    const cleanRows = input.map((row) =>
      row && row.agileTaskType ? row : sanitizeAndPruneClickUpRow(row, options)
    )
    const sprintName = extractSprintNameFromClickUpRows(cleanRows)
    return {
      prunedRows: cleanRows,
      detectedSprintName: sprintName,
      seedColumns: [],
      rawHeaders: attachedRawHeaders,
      hasExplicitHeaderList: attachedRawHeaders.length > 0,
      exportFormat: input.__exportFormat || null,
    }
  }

  throw new Error(
    'Entrada inválida para DynamicSchemaProfiler: se esperaba texto CSV, payload podado o arreglo de filas.'
  )
}

/**
 * Crea un acumulador estadístico vacío para una columna descubierta en el CSV.
 *
 * @param {string} columnName
 * @returns {Object}
 */
function createColumnStatsAccumulator(columnName) {
  return {
    columnName,
    nonEmptyCount: 0,
    populatedOperationalCount: 0,
    emptyCount: 0,
    numericCount: 0,
    dateValidCount: 0,
    looksLikeEpochTimestamp: false,
    minNumeric: Infinity,
    maxNumeric: -Infinity,
    minDateMs: Infinity,
    maxDateMs: -Infinity,
    uniqueValuesSet: new Set(),
    sampleValues: [],
  }
}

/**
 * Consulta de forma segura el estado de disponibilidad de una columna en el objeto
 * `columnAvailability` producido por `profileDynamicSchema`.
 *
 * @param {Object|null|undefined} columnAvailability - Mapa `columnAvailability`
 * @param {string} columnName - Columna operativa a verificar
 * @returns {{
 *   columnName: string,
 *   presentInHeader: boolean,
 *   populatedCount: number,
 *   isEmptyInCsv: boolean,
 *   availabilityStatus: 'SIN_DATOS_CSV'|'DISPONIBLE'
 * }}
 */
export function getColumnAvailabilityStatus(columnAvailability, columnName) {
  const clean = String(columnName ?? '').trim()
  if (columnAvailability && typeof columnAvailability === 'object') {
    if (columnAvailability[clean]) {
      return columnAvailability[clean]
    }
    const lowerTarget = clean.toLowerCase()
    const matchedKey = Object.keys(columnAvailability).find(
      (k) => k.toLowerCase() === lowerTarget
    )
    if (matchedKey) {
      return columnAvailability[matchedKey]
    }
  }

  return Object.freeze({
    columnName: clean,
    presentInHeader: false,
    populatedCount: 0,
    totalRows: 0,
    fillRatePercent: 0,
    isEmptyInCsv: true,
    availabilityStatus: CSV_DATA_AVAILABILITY_STATUS.NO_DATA,
  })
}

/**
 * Ejecuta el perfilado dinámico en un único pase `O(N * M)` construyendo `schemaCatalog`,
 * `groupedFieldsForUi` y el candado `columnAvailability` contra falsos ceros / falsos 100%.
 *
 * @param {string|Array<Object>|Object} input - CSV crudo, payload de `parseAndPruneCsv` o arreglo de filas
 * @param {Object} [options={}] - Contexto opcional (`{ squadId, squadName, productId }`)
 * @returns {{
 *   prunedRows: Array<Object>,
 *   detectedSprintName: string,
 *   exportFormat: string|null,
 *   schemaCatalog: Object<string, Object>,
 *   groupedFieldsForUi: {
 *     DATE: Array<Object>,
 *     STATUS_AND_CATEGORY: Array<Object>,
 *     NUMERIC: Array<Object>,
 *     USER: Array<Object>,
 *     TAGS: Array<Object>,
 *     NEW_CUSTOM: Array<Object>
 *   },
 *   columnAvailability: Object<string, {
 *     columnName: string,
 *     presentInHeader: boolean,
 *     populatedCount: number,
 *     totalRows: number,
 *     fillRatePercent: number,
 *     isEmptyInCsv: boolean,
 *     availabilityStatus: 'SIN_DATOS_CSV'|'DISPONIBLE'
 *   }>,
 *   newlyDetectedColumns: Array<string>
 * }}
 */
export function profileDynamicSchema(input, options = {}) {
  const {
    prunedRows,
    detectedSprintName,
    seedColumns,
    rawHeaders,
    hasExplicitHeaderList,
    exportFormat,
  } = resolveNormalizedInput(input, options)

  const totalRows = prunedRows.length
  const effectiveSquadContext = {
    squadName: options?.squadName || input?.squadName || '',
    productId: options?.squadId || options?.productId || input?.squadId || input?.productId || '',
  }
  const hasExplicitSquad = Boolean(
    effectiveSquadContext.squadName || effectiveSquadContext.productId
  )
  const allowWebHours = !hasExplicitSquad || isAppWebSquad(effectiveSquadContext)

  const excludedLowerSet = new Set(
    [...EXCLUDED_DOMAIN_COLUMNS, 'Due Date', 'Due Date Text'].map((c) =>
      c.toLowerCase()
    )
  )

  /** @type {Map<string, Object>} */
  const statsByColumn = new Map()

  for (const rawCol of seedColumns) {
    const col = String(rawCol ?? '').trim()
    if (
      !col ||
      excludedLowerSet.has(col.toLowerCase()) ||
      INTERNAL_SYNTHETIC_ROW_FIELDS.includes(col)
    ) {
      continue
    }
    if (
      !allowWebHours &&
      WEB_EXCLUSIVE_TIME_COLUMNS.some((w) => w.toLowerCase() === col.toLowerCase())
    ) {
      continue
    }
    if (!statsByColumn.has(col)) {
      statsByColumn.set(col, createColumnStatsAccumulator(col))
    }
  }

  // Acumuladores dedicados de disponibilidad operativa real (Candado contra Falsos 0% / 100%)
  const populatedOperationalMap = new Map()
  for (const guardedCol of OPERATIONAL_GUARDED_COLUMNS) {
    populatedOperationalMap.set(guardedCol, 0)
  }

  const observedRowKeysLower = new Set()

  // ==========================================================================
  // PASE ÚNICO O(N * M): Estadísticas de esquema + Conteo de celdas operativas
  // ==========================================================================
  for (let rowIndex = 0; rowIndex < totalRows; rowIndex++) {
    const row = prunedRows[rowIndex]
    if (!row || typeof row !== 'object') continue

    for (const key of Object.keys(row)) {
      if (
        !key ||
        excludedLowerSet.has(key.toLowerCase()) ||
        INTERNAL_SYNTHETIC_ROW_FIELDS.includes(key)
      ) {
        continue
      }
      if (
        !allowWebHours &&
        WEB_EXCLUSIVE_TIME_COLUMNS.some((w) => w.toLowerCase() === key.toLowerCase())
      ) {
        continue
      }
      // Si 'tags' fue inyectado vacío por defecto y no vino en cabecera explícita, no inflar header
      if (
        key === 'tags' &&
        hasExplicitHeaderList &&
        !rawHeaders.some((h) => String(h).trim().toLowerCase() === 'tags') &&
        Array.isArray(row.tags) &&
        row.tags.length === 0
      ) {
        continue
      }

      observedRowKeysLower.add(key.toLowerCase())
      if (!statsByColumn.has(key)) {
        statsByColumn.set(key, createColumnStatsAccumulator(key))
      }
    }

    // Evaluar disponibilidad real en las columnas operativas protegidas
    for (const guardedCol of OPERATIONAL_GUARDED_COLUMNS) {
      let val = row[guardedCol]
      if (val === undefined && guardedCol === 'Created By') {
        val = row['Creado por']
      }
      if (val === undefined && guardedCol === 'Task Type') {
        val = row.rawTaskType !== undefined ? row.rawTaskType : row['Type']
      } else if (guardedCol === 'Task Type' && row.rawTaskType !== undefined) {
        // En Task Type verificar si el CSV traía dato explícito (no solo inferencia heurística)
        val = hasExplicitHeaderList &&
          !rawHeaders.some((h) => {
            const hl = String(h).trim().toLowerCase()
            return hl === 'task type' || hl === 'type' || hl === 'tipo de tarea'
          })
          ? ''
          : row['Task Type']
      }

      if (hasMeaningfulOperationalCellValue(guardedCol, val)) {
        populatedOperationalMap.set(
          guardedCol,
          (populatedOperationalMap.get(guardedCol) || 0) + 1
        )
      }
    }

    // Evaluar cada columna del catálogo semántico
    for (const [colName, acc] of statsByColumn.entries()) {
      const cellValue = row[colName]

      if (Array.isArray(cellValue)) {
        if (cellValue.length === 0) {
          acc.emptyCount++
        } else {
          acc.nonEmptyCount++
          acc.populatedOperationalCount++
          for (const token of cellValue) {
            const cleanToken = String(token ?? '').trim()
            if (cleanToken) {
              acc.uniqueValuesSet.add(cleanToken)
              if (
                acc.sampleValues.length < MAX_SAMPLE_VALUES &&
                !acc.sampleValues.includes(cleanToken)
              ) {
                acc.sampleValues.push(cleanToken)
              }
            }
          }
        }
        continue
      }

      if (!hasMeaningfulOperationalCellValue(colName, cellValue)) {
        acc.emptyCount++
        continue
      }

      const strValue = String(cellValue).trim()
      acc.nonEmptyCount++
      acc.populatedOperationalCount++

      if (
        acc.sampleValues.length < MAX_SAMPLE_VALUES &&
        !acc.sampleValues.includes(strValue)
      ) {
        acc.sampleValues.push(strValue)
      }

      const isFreeTextCol = FREE_TEXT_BASE_COLUMNS.has(colName)
      if (!isFreeTextCol || acc.uniqueValuesSet.size < MAX_FREE_TEXT_UNIQUE_CAP) {
        if (
          FIELD_UI_GROUPS.USER_FIELDS.fields.includes(colName) ||
          /\(users\)$/i.test(colName)
        ) {
          const actors = strValue
            .split(',')
            .map((actor) => actor.trim())
            .filter(Boolean)
          for (const actor of actors) {
            acc.uniqueValuesSet.add(actor)
          }
        } else {
          acc.uniqueValuesSet.add(strValue)
        }
      }

      const numericVal = tryParseFiniteNumber(cellValue)
      if (numericVal !== null) {
        acc.numericCount++
        if (numericVal < acc.minNumeric) acc.minNumeric = numericVal
        if (numericVal > acc.maxNumeric) acc.maxNumeric = numericVal

        if (numericVal >= 1_000_000_000_000 && numericVal <= 4_102_444_800_000) {
          acc.looksLikeEpochTimestamp = true
        }
      }

      const canCheckDate = numericVal === null || numericVal >= 946_684_800
      if (canCheckDate) {
        const parsedDate = parseClickUpDate(cellValue)
        if (parsedDate) {
          acc.dateValidCount++
          const ms = parsedDate.getTime()
          if (ms < acc.minDateMs) acc.minDateMs = ms
          if (ms > acc.maxDateMs) acc.maxDateMs = ms
        }
      }
    }
  }

  // ==========================================================================
  // CONSTRUCCIÓN DE `columnAvailability` (CANDADO CONTRA FALSOS CEROS / 100%)
  // ==========================================================================
  const rawHeadersLowerSet = new Set(
    rawHeaders.map((h) => String(h ?? '').trim().toLowerCase()).filter(Boolean)
  )

  function checkHeaderPresence(colName) {
    const low = colName.toLowerCase()
    if (hasExplicitHeaderList) {
      if (rawHeadersLowerSet.has(low)) return true
      if (low === 'created by' && rawHeadersLowerSet.has('creado por')) return true
      if (
        low === 'task type' &&
        (rawHeadersLowerSet.has('type') || rawHeadersLowerSet.has('tipo de tarea'))
      ) {
        return true
      }
      return false
    }

    // Cuando se perfila sobre filas en memoria sin lista explícita de cabeceras
    if (low === 'tags') {
      return (populatedOperationalMap.get('tags') || 0) > 0
    }
    return observedRowKeysLower.has(low) || statsByColumn.has(colName)
  }

  const columnAvailability = {}

  for (const guardedCol of OPERATIONAL_GUARDED_COLUMNS) {
    const isWebExclusive = WEB_EXCLUSIVE_TIME_COLUMNS.some(
      (w) => w.toLowerCase() === guardedCol.toLowerCase()
    )
    const presentInHeader =
      (!isWebExclusive || allowWebHours) && checkHeaderPresence(guardedCol)
    const populatedCount =
      !isWebExclusive || allowWebHours
        ? populatedOperationalMap.get(guardedCol) || 0
        : 0
    const isEmptyInCsv = populatedCount === 0
    const fillRatePercent =
      totalRows > 0 ? Math.round((populatedCount / totalRows) * 100) : 0

    columnAvailability[guardedCol] = Object.freeze({
      columnName: guardedCol,
      presentInHeader,
      populatedCount,
      totalRows,
      fillRatePercent,
      isEmptyInCsv,
      availabilityStatus: isEmptyInCsv
        ? CSV_DATA_AVAILABILITY_STATUS.NO_DATA
        : CSV_DATA_AVAILABILITY_STATUS.AVAILABLE,
    })
  }

  // ==========================================================================
  // CONSTRUCCIÓN DE `schemaCatalog` Y `groupedFieldsForUi`
  // ==========================================================================
  const schemaCatalog = {}
  const groupedFieldsForUi = {
    [UI_FIELD_GROUPS.DATE]: [],
    [UI_FIELD_GROUPS.STATUS_AND_CATEGORY]: [],
    [UI_FIELD_GROUPS.NUMERIC]: [],
    [UI_FIELD_GROUPS.USER]: [],
    [UI_FIELD_GROUPS.TAGS]: [],
    [UI_FIELD_GROUPS.NEW_CUSTOM]: [],
  }
  const newlyDetectedColumns = []

  for (const [colName, acc] of statsByColumn.entries()) {
    const lowerName = colName.toLowerCase()
    const isBaseColumn = KNOWN_CANONICAL_LOWER_SET.has(lowerName)
    const isActiveBoardColumn = ACTIVE_COLUMNS_LOWER_SET.has(lowerName)
    const isNewCustomColumn = !isBaseColumn

    const uiFieldGroup = classifyColumnUiGroup(colName, isBaseColumn)
    const analyticalType = isNewCustomColumn
      ? inferAnalyticalSubType(colName, acc)
      : uiFieldGroup

    const fillRatePercent =
      totalRows > 0 ? Math.round((acc.nonEmptyCount / totalRows) * 100) : 0

    const presentInHeader = checkHeaderPresence(colName)
    const isEmptyInCsv = acc.populatedOperationalCount === 0
    const availabilityStatus = isEmptyInCsv
      ? CSV_DATA_AVAILABILITY_STATUS.NO_DATA
      : CSV_DATA_AVAILABILITY_STATUS.AVAILABLE

    const uniqueValues = Array.from(acc.uniqueValuesSet).sort((a, b) =>
      a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true })
    )

    const catalogEntry = Object.freeze({
      columnName: colName,
      uiFieldGroup,
      groupLabel: UI_FIELD_GROUP_LABELS[uiFieldGroup],
      analyticalType,
      isActiveBoardColumn,
      isBaseColumn,
      isNewCustomColumn,
      supportsComplexityWeighting: colName === 'Complejidad (drop down)',
      isIdentifierOrFreeText: FREE_TEXT_BASE_COLUMNS.has(colName),
      presentInHeader,
      populatedCount: acc.populatedOperationalCount,
      nonEmptyCount: acc.nonEmptyCount,
      emptyCount: acc.emptyCount,
      fillRatePercent,
      isEmptyInCsv,
      availabilityStatus,
      uniqueValues: Object.freeze(uniqueValues),
      uniqueCount: uniqueValues.length,
      sampleValues: Object.freeze([...acc.sampleValues]),
      numericRange:
        acc.numericCount > 0 && Number.isFinite(acc.minNumeric)
          ? Object.freeze({ min: acc.minNumeric, max: acc.maxNumeric })
          : null,
      dateRange:
        acc.dateValidCount > 0 && Number.isFinite(acc.minDateMs)
          ? Object.freeze({
              minIso: new Date(acc.minDateMs).toISOString(),
              maxIso: new Date(acc.maxDateMs).toISOString(),
            })
          : null,
    })

    schemaCatalog[colName] = catalogEntry
    groupedFieldsForUi[uiFieldGroup].push(catalogEntry)

    if (!columnAvailability[colName]) {
      columnAvailability[colName] = Object.freeze({
        columnName: colName,
        presentInHeader,
        populatedCount: acc.populatedOperationalCount,
        totalRows,
        fillRatePercent,
        isEmptyInCsv,
        availabilityStatus,
      })
    }

    if (isNewCustomColumn) {
      newlyDetectedColumns.push(colName)
    }
  }

  for (const groupKey of Object.keys(groupedFieldsForUi)) {
    groupedFieldsForUi[groupKey].sort((a, b) => {
      if (a.isActiveBoardColumn !== b.isActiveBoardColumn) {
        return a.isActiveBoardColumn ? -1 : 1
      }
      if (a.isIdentifierOrFreeText !== b.isIdentifierOrFreeText) {
        return a.isIdentifierOrFreeText ? 1 : -1
      }
      if (b.fillRatePercent !== a.fillRatePercent) {
        return b.fillRatePercent - a.fillRatePercent
      }
      return a.columnName.localeCompare(b.columnName, 'es', { sensitivity: 'base' })
    })
  }

  return {
    prunedRows,
    detectedSprintName,
    exportFormat,
    schemaCatalog,
    groupedFieldsForUi,
    columnAvailability: Object.freeze(columnAvailability),
    newlyDetectedColumns,
  }
}

/**
 * Variante asíncrona de `profileDynamicSchema` que soporta instancias `File`/`Blob`.
 *
 * @param {string|File|Blob|Array<Object>|Object} input
 * @param {Object} [options={}]
 * @returns {Promise<Object>}
 */
export async function profileDynamicSchemaAsync(input, options = {}) {
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    const parsedPayload = await parseAndPruneCsv(input, options)
    return profileDynamicSchema(parsedPayload, options)
  }
  return profileDynamicSchema(input, options)
}

export const DynamicSchemaProfiler = Object.freeze({
  UI_FIELD_GROUPS,
  UI_FIELD_GROUP_LABELS,
  CSV_DATA_AVAILABILITY_STATUS,
  OPERATIONAL_GUARDED_COLUMNS,
  getColumnAvailabilityStatus,
  profileDynamicSchema,
  profileDynamicSchemaAsync,
})
