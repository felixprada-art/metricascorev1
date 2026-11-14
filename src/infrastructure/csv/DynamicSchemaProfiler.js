/**
 * ============================================================================
 * Perfilador de Infraestructura: DynamicSchemaProfiler.js
 * Capa: Infrastructure / CSV
 * Descripción:
 *   Analizador e inspector dinámico en un solo pase O(N * M) para construir
 *   el catálogo semántico de columnas (`schemaCatalog`) de un corte CSV de ClickUp.
 *
 *   Propósito Arquitectónico:
 *   Clasificar de forma determinista tanto las columnas oficiales del esquema base
 *   (42 columnas) como cualquier columna personalizada nueva agregada durante el
 *   Sprint, agrupándolas en 6 categorías visuales (`uiFieldGroup`) listas para
 *   alimentar el Constructor Dinámico de Métricas sin bloquear la UI:
 *     - 'DATE'
 *     - 'STATUS_AND_CATEGORY'
 *     - 'NUMERIC'
 *     - 'USER'
 *     - 'TAGS'
 *     - 'NEW_CUSTOM'
 * ============================================================================
 */

import {
  CLICKUP_ACTIVE_COLUMNS,
  CLICKUP_BASE_COLUMNS,
  EXCLUDED_DOMAIN_COLUMNS,
  FIELD_UI_GROUPS,
  extractSprintNameFromClickUpRows,
} from '../../domain/schema/clickupSchemaConstants.js'
import { parseClickUpDate } from '../../domain/schema/dateResolutionPolicy.js'
import {
  INTERNAL_SYNTHETIC_ROW_FIELDS,
  parseAndPruneCsv,
  sanitizeAndPruneClickUpRow,
} from './CsvIngestionAdapter.js'

/**
 * Identificadores exactos de agrupación visual (`uiFieldGroup`) consumidos
 * por el Constructor Dinámico de Métricas en la capa de Presentación.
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
 * Etiquetas legibles en español para cada grupo visual de campos.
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
 * Columnas base conocidas que representan fechas o marcas de tiempo auxiliares.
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
  'Due Date Text',
])

/**
 * Columnas base que representan métricas numéricas puras, conteos o tiempos en ms.
 * Nota: 'Complejidad (drop down)' se ubica visualmente en 'STATUS_AND_CATEGORY'
 * pero conserva la bandera `supportsComplexityWeighting: true` para cálculos ponderados.
 */
const KNOWN_BASE_NUMERIC_COLUMNS = new Set([
  'Time Estimated',
  'Time Spent',
  'Sprint Points',
  'Checklists',
  'Comments',
  'Assigned Comments',
])

/**
 * Columnas de texto libre extenso donde se acota la recolección de valores únicos
 * para proteger la huella de memoria RAM en Sprints masivos.
 */
const FREE_TEXT_BASE_COLUMNS = new Set([
  'Task Name',
  'Task Description',
  'Task ID',
  'Custom ID',
  'Parent ID',
])

const MAX_FREE_TEXT_UNIQUE_CAP = 250
const MAX_SAMPLE_VALUES = 5

/**
 * Conjunto en minúsculas de las 42 columnas base oficiales para verificación O(1).
 */
const BASE_COLUMNS_LOWER_SET = new Set(
  CLICKUP_BASE_COLUMNS.map((col) => col.toLowerCase())
)

/**
 * Conjunto en minúsculas de las 10 columnas activas principales del tablero.
 */
const ACTIVE_COLUMNS_LOWER_SET = new Set(
  CLICKUP_ACTIVE_COLUMNS.map((col) => col.toLowerCase())
)

/**
 * Evalúa si un valor escalar representa un número finito válido.
 *
 * @param {unknown} val - Valor de celda
 * @returns {number|null} Número parseado o null si no es numérico
 */
function tryParseFiniteNumber(val) {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null
  }
  if (typeof val === 'string') {
    const trimmed = val.trim()
    if (!trimmed) return null
    // Aceptar enteros y decimales opcionalmente negativos
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed)
      return Number.isFinite(parsed) ? parsed : null
    }
  }
  return null
}

/**
 * Infiere el subtipo analítico de una columna nueva personalizada ('NEW_CUSTOM')
 * combinando convenciones de sufijos de ClickUp y evidencia empírica recolectada.
 *
 * @param {string} columnName - Nombre de la columna personalizada
 * @param {Object} stats - Estadísticas acumuladas en el pase O(N*M)
 * @returns {'DATE'|'NUMERIC'|'USER'|'TAGS'|'STATUS_AND_CATEGORY'} Subtipo funcional inferido
 */
function inferAnalyticalSubType(columnName, stats) {
  const lower = columnName.toLowerCase()

  // 1. Heurística por sufijos explícitos de ClickUp Custom Fields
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

  // 2. Inferencia empírica basada en las celdas no vacías observadas
  if (stats.nonEmptyCount > 0) {
    const numericRatio = stats.numericCount / stats.nonEmptyCount
    const dateRatio = stats.dateValidCount / stats.nonEmptyCount

    // Si >= 85% son números (y no son timestamps de 13 dígitos de fecha)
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
 * Determina el grupo visual (`uiFieldGroup`) oficial de una columna para la UI.
 *
 * Reglas:
 *   - Si NO pertenece a las 42 columnas base canónicas -> 'NEW_CUSTOM' (`isNewCustomColumn: true`).
 *   - Si pertenece a las 42 columnas base -> Se clasifica estrictamente en:
 *     'TAGS', 'USER', 'DATE', 'NUMERIC' o 'STATUS_AND_CATEGORY'.
 *
 * @param {string} columnName - Nombre limpio de la columna
 * @param {boolean} isBaseColumn - Indica si forma parte de las 42 columnas base
 * @returns {string} Clave exacta de `UI_FIELD_GROUPS`
 */
function classifyColumnUiGroup(columnName, isBaseColumn) {
  if (!isBaseColumn) {
    return UI_FIELD_GROUPS.NEW_CUSTOM
  }

  if (columnName.toLowerCase() === 'tags' || FIELD_UI_GROUPS.TAG_FIELDS.fields.includes(columnName)) {
    return UI_FIELD_GROUPS.TAGS
  }

  if (FIELD_UI_GROUPS.USER_FIELDS.fields.includes(columnName)) {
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
 * Normaliza cualquier variante de entrada (texto CSV crudo, objeto resultado de
 * `parseAndPruneCsv` o arreglo directo de filas) para obtener filas podadas.
 *
 * @param {string|Array<Object>|Object} input - Fuente de datos a perfilar
 * @returns {{ prunedRows: Array<Object>, detectedSprintName: string, seedColumns: Array<string> }}
 */
function resolveNormalizedInput(input) {
  // Variante A: Cadena CSV cruda -> delega en CsvIngestionAdapter
  if (typeof input === 'string') {
    const parsed = parseAndPruneCsv(input)
    return {
      prunedRows: parsed.prunedRows,
      detectedSprintName: parsed.detectedSprintName,
      seedColumns: parsed.columns || [],
    }
  }

  // Variante B: Payload estructurado { prunedRows, detectedSprintName, columns }
  if (input && typeof input === 'object' && !Array.isArray(input) && Array.isArray(input.prunedRows)) {
    const cleanRows = input.prunedRows.map((row) => sanitizeAndPruneClickUpRow(row))
    const sprintName =
      input.detectedSprintName || extractSprintNameFromClickUpRows(cleanRows)
    return {
      prunedRows: cleanRows,
      detectedSprintName: sprintName,
      seedColumns: Array.isArray(input.columns) ? input.columns : [],
    }
  }

  // Variante C: Arreglo directo de objetos fila (ej. salida de reconcileAndMergeWeeklyCsvRows)
  if (Array.isArray(input)) {
    const cleanRows = input.map((row) => sanitizeAndPruneClickUpRow(row))
    const sprintName = extractSprintNameFromClickUpRows(cleanRows)
    return {
      prunedRows: cleanRows,
      detectedSprintName: sprintName,
      seedColumns: [],
    }
  }

  throw new Error(
    'Entrada inválida para DynamicSchemaProfiler: se esperaba texto CSV, payload podado o arreglo de filas.'
  )
}

/**
 * Crea un acumulador estadístico vacío para una columna descubierta.
 *
 * @param {string} columnName - Nombre de la columna
 * @returns {Object} Estructura acumuladora mutable durante el pase único
 */
function createColumnStatsAccumulator(columnName) {
  return {
    columnName,
    nonEmptyCount: 0,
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
 * Ejecuta el perfilado dinámico en un solo pase O(N * M) sobre las tareas del Sprint,
 * generando el catálogo completo de metadatos y la estructura agrupada para la UI.
 *
 * @param {string|Array<Object>|Object} input - CSV en texto, salida de `parseAndPruneCsv` o arreglo de filas
 * @returns {{
 *   prunedRows: Array<Object>,
 *   detectedSprintName: string,
 *   schemaCatalog: Object<string, Object>,
 *   groupedFieldsForUi: {
 *     DATE: Array<Object>,
 *     STATUS_AND_CATEGORY: Array<Object>,
 *     NUMERIC: Array<Object>,
 *     USER: Array<Object>,
 *     TAGS: Array<Object>,
 *     NEW_CUSTOM: Array<Object>
 *   },
 *   newlyDetectedColumns: Array<string>
 * }} Resultado integral del perfilado dinámico
 */
export function profileDynamicSchema(input) {
  const { prunedRows, detectedSprintName, seedColumns } = resolveNormalizedInput(input)
  const totalRows = prunedRows.length

  /** @type {Map<string, Object>} */
  const statsByColumn = new Map()

  // Pre-registrar cabeceras semilla válidas (excluyendo columnas prohibidas y sintéticas)
  for (const rawCol of seedColumns) {
    const col = String(rawCol ?? '').trim()
    if (
      !col ||
      EXCLUDED_DOMAIN_COLUMNS.includes(col) ||
      INTERNAL_SYNTHETIC_ROW_FIELDS.includes(col)
    ) {
      continue
    }
    if (!statsByColumn.has(col)) {
      statsByColumn.set(col, createColumnStatsAccumulator(col))
    }
  }

  // ==========================================================================
  // PASE ÚNICO O(N * M): Recolección simultánea de cardinalidad, tipos y rangos
  // ==========================================================================
  for (let rowIndex = 0; rowIndex < totalRows; rowIndex++) {
    const row = prunedRows[rowIndex]
    if (!row || typeof row !== 'object') continue

    // Descubrir eventuales columnas nuevas presentes en esta fila que no estaban antes
    for (const key of Object.keys(row)) {
      if (
        !key ||
        EXCLUDED_DOMAIN_COLUMNS.includes(key) ||
        INTERNAL_SYNTHETIC_ROW_FIELDS.includes(key)
      ) {
        continue
      }
      if (!statsByColumn.has(key)) {
        statsByColumn.set(key, createColumnStatsAccumulator(key))
      }
    }

    // Evaluar cada columna registrada en la fila actual
    for (const [colName, acc] of statsByColumn.entries()) {
      const cellValue = row[colName]

      // Caso A: Arreglo de tokens (ej. 'tags' normalizado)
      if (Array.isArray(cellValue)) {
        if (cellValue.length === 0) {
          acc.emptyCount++
        } else {
          acc.nonEmptyCount++
          for (const token of cellValue) {
            const cleanToken = String(token ?? '').trim()
            if (cleanToken) {
              acc.uniqueValuesSet.add(cleanToken)
              if (acc.sampleValues.length < MAX_SAMPLE_VALUES && !acc.sampleValues.includes(cleanToken)) {
                acc.sampleValues.push(cleanToken)
              }
            }
          }
        }
        continue
      }

      // Caso B: Celda vacía o nula
      if (cellValue === null || cellValue === undefined || cellValue === '') {
        acc.emptyCount++
        continue
      }

      const strValue = String(cellValue).trim()
      if (!strValue) {
        acc.emptyCount++
        continue
      }

      acc.nonEmptyCount++

      // Recolectar muestra representativa
      if (acc.sampleValues.length < MAX_SAMPLE_VALUES && !acc.sampleValues.includes(strValue)) {
        acc.sampleValues.push(strValue)
      }

      // Recolectar valores / estados únicos
      const isFreeTextCol = FREE_TEXT_BASE_COLUMNS.has(colName)
      if (!isFreeTextCol || acc.uniqueValuesSet.size < MAX_FREE_TEXT_UNIQUE_CAP) {
        // En campos de usuarios con múltiples asignados separados por coma, desglosar actores individuales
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

      // Evaluar naturaleza numérica
      const numericVal = tryParseFiniteNumber(cellValue)
      if (numericVal !== null) {
        acc.numericCount++
        if (numericVal < acc.minNumeric) acc.minNumeric = numericVal
        if (numericVal > acc.maxNumeric) acc.maxNumeric = numericVal

        // Detectar si el número parece un epoch timestamp en ms (13 dígitos >= año 2001)
        if (numericVal >= 1_000_000_000_000 && numericVal <= 4_102_444_800_000) {
          acc.looksLikeEpochTimestamp = true
        }
      }

      // Evaluar validez temporal usando la política pura de Dominio
      // Evitar falsos positivos de números pequeños como '1', '2', '3' que new Date() podría malinterpretar
      const canCheckDate =
        numericVal === null || numericVal >= 946_684_800 // >= año 2000 en seg o ms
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
  // CONSTRUCCIÓN DEL CATÁLOGO SEMÁNTICO Y AGRUPACIÓN PARA LA INTERFAZ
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
    const isBaseColumn = BASE_COLUMNS_LOWER_SET.has(lowerName)
    const isActiveBoardColumn = ACTIVE_COLUMNS_LOWER_SET.has(lowerName)
    const isNewCustomColumn = !isBaseColumn

    const uiFieldGroup = classifyColumnUiGroup(colName, isBaseColumn)
    const analyticalType = isNewCustomColumn
      ? inferAnalyticalSubType(colName, acc)
      : uiFieldGroup

    const fillRatePercent =
      totalRows > 0 ? Math.round((acc.nonEmptyCount / totalRows) * 100) : 0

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
      nonEmptyCount: acc.nonEmptyCount,
      emptyCount: acc.emptyCount,
      fillRatePercent,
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

    if (isNewCustomColumn) {
      newlyDetectedColumns.push(colName)
    }
  }

  // Ordenar cada grupo visual priorizando las 10 columnas activas del tablero primero,
  // seguido de mayor tasa de completitud (fillRatePercent) y orden alfabético en español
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
    schemaCatalog,
    groupedFieldsForUi,
    newlyDetectedColumns,
  }
}

/**
 * Variante asíncrona de `profileDynamicSchema` que soporta directamente instancias
 * `File` o `Blob` del navegador además de cadenas CSV o arreglos de filas.
 *
 * @param {string|File|Blob|Array<Object>|Object} input - Fuente de datos CSV
 * @returns {Promise<Object>} Resultado completo del perfilado dinámico
 */
export async function profileDynamicSchemaAsync(input) {
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    const parsedPayload = await parseAndPruneCsv(input)
    return profileDynamicSchema(parsedPayload)
  }
  return profileDynamicSchema(input)
}

/**
 * Objeto fachada exportado para consumo modular en Casos de Uso y Web Workers.
 */
export const DynamicSchemaProfiler = Object.freeze({
  UI_FIELD_GROUPS,
  UI_FIELD_GROUP_LABELS,
  profileDynamicSchema,
  profileDynamicSchemaAsync,
})

