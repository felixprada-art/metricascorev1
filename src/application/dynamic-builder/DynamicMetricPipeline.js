/**
 * ============================================================================
 * Pipeline Analítico Dinámico: DynamicMetricPipeline.js
 * Capa: Application / Dynamic Builder
 * Descripción:
 *   Motor declarativo de 4 etapas vectorizadas con `lodash-es` para ejecutar
 *   cualquier receta de métrica personalizada (`CustomMetricRecipe`), cruces
 *   multidimensionales y comparativas directas de estados sobre filas de ClickUp.
 *
 *   Arquitectura del Pipeline (4 Etapas Puras e Inmutables):
 *   1. `FilterResolver`:
 *      Evalúa criterios condicionales (`filterCriteria`), comparativas acotadas de
 *      estados (`compareValues`, ej. `'EN CURSO'` vs `'EN PROGRESO'`), tolerancia a
 *      nombres truncados de ClickUp (ej. `'Historia de usua'` <-> `'Historia de Usuario'`)
 *      y bloqueo estricto de columnas prohibidas (`'Due Date'` #11).
 *   2. `RowDerivation`:
 *      Deriva al vuelo valores numéricos, pesos de complejidad, diferencias entre
 *      cualquier par de campos de Fecha (respetando `dateResolutionPolicy.js`),
 *      tokens multi-valor (`tags`, multi-usuario) y valores de Campos Nuevos del CSV.
 *   3. `MultiDimensionalGrouper`:
 *      Agrupa en `O(N)` en 1D (`dimensionField`) o 2D (`dimensionField` ×
 *      `secondaryDimensionField`), preservando cubetas explícitas con valor `0` en
 *      comparativas directas para no ocultar estados sin carga.
 *   4. `AggregationReducer`:
 *      Reduce cada partición según `aggregationType` (`count`, `sum`, `average`,
 *      `percentage`) produciendo `{ summaryValue, comparisonBreakdown, chartSeries,
 *      matchedClickUpTasks }` listo para `Chart.js` (`bar`, `doughnut`, `line`) y
 *      trazabilidad directa hacia ClickUp.
 * ============================================================================
 */

import {
  groupBy,
  meanBy,
  orderBy,
  round,
  sumBy,
  uniq,
} from 'lodash-es'
import {
  AGGREGATION_TYPES,
  CHART_TYPES,
  FILTER_OPERATORS,
} from '../../domain/recipes/CustomMetricRecipe.js'
import {
  DEFAULT_COMPLEXITY_WEIGHTS,
  FIELD_UI_GROUPS,
} from '../../domain/schema/clickupSchemaConstants.js'
import {
  calculateDiffInDays,
  isExcludedDomainColumn,
  parseClickUpDate,
  resolveEffectiveEndDate,
  resolveStartDate,
} from '../../domain/schema/dateResolutionPolicy.js'
import { EPIC_CHART_PALETTE } from '../metrics/CoreAgileMetricsCalculatorPart2.js'

/**
 * Paleta categórica corporativa EPIC para series dinámicas (100% libre de morados).
 */
const DYNAMIC_SERIES_COLORS = Object.freeze([
  EPIC_CHART_PALETTE.cyan,
  EPIC_CHART_PALETTE.lime,
  EPIC_CHART_PALETTE.emerald,
  EPIC_CHART_PALETTE.amber,
  EPIC_CHART_PALETTE.rose,
  '#38BDF8',
  '#A3E635',
  EPIC_CHART_PALETTE.slate,
])

/**
 * URL base oficial de ClickUp para garantizar enlaces de trazabilidad aún en filas
 * que no hayan pasado previamente por el inyector sintético del adaptador CSV.
 */
const CLICKUP_BASE_URL = 'https://app.clickup.com/t/90131576816/'

/**
 * Conjunto en minúsculas de columnas base de fecha conocidas.
 */
const KNOWN_DATE_FIELDS_LOWER = new Set(
  [
    ...FIELD_UI_GROUPS.DATE_FIELDS.fields,
    'Fecha de Fin (DES)',
    'Date Started',
  ].map((col) => col.toLowerCase())
)

/**
 * Conjunto en minúsculas de columnas multi-usuario o de etiquetas que admiten
 * desagregación individual de tokens al agrupar o filtrar.
 */
const MULTI_TOKEN_FIELDS_LOWER = new Set([
  'tags',
  'assignee',
  'aprobador mr (users)',
  'created by',
])

/**
 * Construye una URL hacia ClickUp si la fila aún no posee `clickupUrl`.
 *
 * @param {unknown} taskId - Identificador de tarea en ClickUp (#13)
 * @returns {string} Enlace directo a ClickUp o cadena vacía
 */
function resolveTaskClickUpUrl(row) {
  if (row?.clickupUrl && typeof row.clickupUrl === 'string') {
    return row.clickupUrl
  }
  const rawId = row?.['Task ID'] ?? row?.taskId ?? ''
  const cleanId = String(rawId).trim().replace(/^#+/, '')
  return cleanId ? `${CLICKUP_BASE_URL}${encodeURIComponent(cleanId)}` : ''
}

/**
 * Normaliza texto para comparaciones insensibles a mayúsculas, tildes redundantes
 * de borde y truncamientos típicos de exportación CSV en ClickUp (como
 * `'Historia de usua'` frente a `'Historia de Usuario'`).
 *
 * @param {unknown} value - Valor a normalizar
 * @param {string} [fieldName=''] - Nombre opcional del campo evaluado
 * @returns {string} Cadena normalizada en minúsculas
 */
function normalizeComparableString(value, fieldName = '') {
  if (value === null || value === undefined) return ''
  const cleaned = String(value)
    .replace(/[\[\]"']/g, '')
    .trim()
    .toLowerCase()

  // Homologación explícita para el truncamiento nativo de ClickUp en Task Type
  if (
    fieldName.trim().toLowerCase() === 'task type' &&
    cleaned.startsWith('historia de usua')
  ) {
    return 'historia de usuario'
  }

  return cleaned
}

/**
 * Extrae los tokens individuales de una celda cuando el campo es multi-valor
 * (`tags`, `Assignee`, `Aprobador MR (users)`), o devuelve un único valor limpio.
 *
 * @param {unknown} rawValue - Valor crudo de la celda
 * @param {string} fieldName - Nombre de la columna
 * @returns {Array<string>} Tokens legibles no vacíos
 */
function extractFieldTokens(rawValue, fieldName = '') {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return []
  }

  const lowerField = fieldName.trim().toLowerCase()

  if (Array.isArray(rawValue)) {
    return uniq(
      rawValue
        .map((item) => String(item ?? '').replace(/[\[\]"']/g, '').trim())
        .filter(Boolean)
    )
  }

  if (MULTI_TOKEN_FIELDS_LOWER.has(lowerField)) {
    return uniq(
      String(rawValue)
        .replace(/[\[\]]/g, '')
        .split(',')
        .map((part) => part.trim().replace(/^["']+|["']+$/g, '').trim())
        .filter(Boolean)
    )
  }

  const singleText = String(rawValue).trim()
  return singleText ? [singleText] : []
}

/**
 * Determina si una columna debe tratarse semánticamente como campo de Fecha,
 * abarcando tanto las 42 columnas base como Campos Nuevos agregados en el Sprint.
 *
 * @param {string} fieldName - Nombre de la columna
 * @param {unknown} sampleValue - Valor de muestra de la fila
 * @returns {boolean} `true` si representa una fecha válida no numérica simple
 */
function isDateSemanticField(fieldName, sampleValue) {
  if (!fieldName || isExcludedDomainColumn(fieldName)) return false
  const lower = fieldName.trim().toLowerCase()

  if (
    KNOWN_DATE_FIELDS_LOWER.has(lower) ||
    lower.includes('(date)') ||
    lower.startsWith('fecha') ||
    lower.startsWith('date ')
  ) {
    return true
  }

  // Detección para Campos Nuevos tipo ISO fecha (evitando confundir números cortos como '3' o '42')
  if (typeof sampleValue === 'string') {
    const trimmed = sampleValue.trim()
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed) || /^\d{1,2}\/\d{1,2}\/\d{4}/.test(trimmed)) {
      return parseClickUpDate(trimmed) !== null
    }
  }

  return false
}

/**
 * Formatea un objeto `Date` según la granularidad temporal solicitada en la receta
 * (`day` -> `YYYY-MM-DD`, `month` -> `YYYY-MM`, `week` -> `YYYY-Wxx`).
 *
 * @param {Date|null} dateObj - Fecha parseada
 * @param {'day'|'month'|'week'} [granularity='day'] - Nivel de agrupación temporal
 * @returns {string} Etiqueta formateada o `'Sin fecha'`
 */
function formatDateBucketLabel(dateObj, granularity = 'day') {
  if (!dateObj || isNaN(dateObj.getTime())) return 'Sin fecha'

  const year = dateObj.getUTCFullYear()
  const month = String(dateObj.getUTCMonth() + 1).padStart(2, '0')
  const day = String(dateObj.getUTCDate()).padStart(2, '0')

  if (granularity === 'month') {
    return `${year}-${month}`
  }

  if (granularity === 'week') {
    const firstDayOfYear = new Date(Date.UTC(year, 0, 1))
    const pastDaysOfYear = Math.floor(
      (dateObj.getTime() - firstDayOfYear.getTime()) / (1000 * 60 * 60 * 24)
    )
    const weekNumber = String(
      Math.ceil((pastDaysOfYear + firstDayOfYear.getUTCDay() + 1) / 7)
    ).padStart(2, '0')
    return `${year}-S${weekNumber}`
  }

  return `${year}-${month}-${day}`
}

/**
 * Parsea de forma resiliente valores numéricos provenientes de columnas nativas o
 * Campos Nuevos en ClickUp (soportando decimales con coma `"4,5"`, porcentajes,
 * monedas y conversión opcional de milisegundos a horas).
 *
 * @param {unknown} rawValue - Valor de la celda objetivo
 * @param {Object} [options={}] - Opciones de conversión y pesos de complejidad
 * @returns {number} Número finito válido (`0` si no es numérico)
 */
export function parseDynamicNumericValue(rawValue, options = {}) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return 0

  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) return 0
    return options.unitConversion === 'ms_to_hours'
      ? round(rawValue / (1000 * 60 * 60), 2)
      : rawValue
  }

  const rawText = String(rawValue).trim()
  if (!rawText) return 0

  // Si el campo evaluado es Complejidad, mapear a su peso configurado (Alta=3, Media=2, Baja=1)
  if (options.isComplexityField) {
    const weights = {
      ...DEFAULT_COMPLEXITY_WEIGHTS,
      ...(options.complexityWeights || {}),
    }
    const lower = rawText.toLowerCase()
    if (lower.includes('alta') || lower === 'high' || lower.includes('crítica') || lower.includes('critica')) {
      return Number(weights.Alta ?? 3)
    }
    if (lower.includes('media') || lower === 'medium') {
      return Number(weights.Media ?? 2)
    }
    if (lower.includes('baja') || lower === 'low') {
      return Number(weights.Baja ?? 1)
    }
    return Number(weights['Sin especificar'] ?? 1)
  }

  // Limpiar símbolos de moneda/porcentaje y normalizar coma decimal cuando aplique
  const normalizedNumericStr = rawText
    .replace(/[$%€\s]/g, '')
    .replace(/,(\d{1,4})$/, '.$1')
    .replace(/,/g, '')

  const parsed = Number(normalizedNumericStr)
  if (!Number.isFinite(parsed)) return 0

  return options.unitConversion === 'ms_to_hours'
    ? round(parsed / (1000 * 60 * 60), 2)
    : parsed
}

/**
 * Evalúa un criterio individual de filtro sobre una fila sanitizada de ClickUp.
 * Soporta operadores numéricos, textuales, conjuntos (`in` / `not_in`), fechas y
 * homologación inteligente de `'Historia de usua'`.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @param {Object} criterion - Regla `{ field, operator, value }`
 * @returns {boolean} `true` si la fila cumple la condición
 */
function evaluateSingleFilterCriterion(row, criterion) {
  if (!criterion || typeof criterion !== 'object') return true

  const field = String(criterion.field || '').trim()
  if (!field || isExcludedDomainColumn(field)) {
    // Regla de Dominio: 'Due Date' (#11) está bloqueada administrativamente
    return true
  }

  const operator = String(criterion.operator || FILTER_OPERATORS.EQUALS)
    .trim()
    .toLowerCase()
  const rawCell = row?.[field]
  const targetValue = criterion.value

  if (operator === 'is_empty') {
    return extractFieldTokens(rawCell, field).length === 0
  }
  if (operator === 'is_not_empty') {
    return extractFieldTokens(rawCell, field).length > 0
  }

  // Comparación cronológica cuando tanto celda como criterio son fechas válidas
  if (
    (operator === FILTER_OPERATORS.GREATER_THAN ||
      operator === FILTER_OPERATORS.LESS_THAN ||
      operator === 'between_dates') &&
    isDateSemanticField(field, rawCell)
  ) {
    const cellDate = parseClickUpDate(rawCell)
    if (!cellDate) return false

    if (operator === 'between_dates' && Array.isArray(targetValue)) {
      const fromDate = parseClickUpDate(targetValue[0])
      const toDate = parseClickUpDate(targetValue[1])
      if (fromDate && cellDate.getTime() < fromDate.getTime()) return false
      if (toDate && cellDate.getTime() > toDate.getTime()) return false
      return true
    }

    const compareDate = parseClickUpDate(targetValue)
    if (!compareDate) return false
    return operator === FILTER_OPERATORS.GREATER_THAN
      ? cellDate.getTime() > compareDate.getTime()
      : cellDate.getTime() < compareDate.getTime()
  }

  const tokens = extractFieldTokens(rawCell, field)
  const normalizedTokens = tokens.map((t) => normalizeComparableString(t, field))
  const joinedCellNormalized = normalizeComparableString(
    Array.isArray(rawCell) ? rawCell.join(', ') : rawCell,
    field
  )
  const normalizedTarget = normalizeComparableString(targetValue, field)

  switch (operator) {
    case FILTER_OPERATORS.EQUALS: {
      if (normalizedTokens.length > 0) {
        return (
          normalizedTokens.includes(normalizedTarget) ||
          joinedCellNormalized === normalizedTarget
        )
      }
      return joinedCellNormalized === normalizedTarget
    }

    case FILTER_OPERATORS.NOT_EQUALS: {
      if (normalizedTokens.length > 0) {
        return (
          !normalizedTokens.includes(normalizedTarget) &&
          joinedCellNormalized !== normalizedTarget
        )
      }
      return joinedCellNormalized !== normalizedTarget
    }

    case FILTER_OPERATORS.CONTAINS: {
      const rawTargetLower = String(targetValue ?? '').trim().toLowerCase()
      const rawCellLower = String(
        Array.isArray(rawCell) ? rawCell.join(', ') : rawCell ?? ''
      )
        .trim()
        .toLowerCase()
      return (
        rawCellLower.includes(rawTargetLower) ||
        joinedCellNormalized.includes(normalizedTarget)
      )
    }

    case 'starts_with': {
      const prefix = String(targetValue ?? '').trim().toLowerCase()
      return String(rawCell ?? '').trim().toLowerCase().startsWith(prefix)
    }

    case FILTER_OPERATORS.GREATER_THAN: {
      const cellNum = parseDynamicNumericValue(rawCell, {
        isComplexityField: field === 'Complejidad (drop down)',
      })
      const targetNum = parseDynamicNumericValue(targetValue)
      return cellNum > targetNum
    }

    case FILTER_OPERATORS.LESS_THAN: {
      const cellNum = parseDynamicNumericValue(rawCell, {
        isComplexityField: field === 'Complejidad (drop down)',
      })
      const targetNum = parseDynamicNumericValue(targetValue)
      return cellNum < targetNum
    }

    case FILTER_OPERATORS.IN: {
      const candidateList = Array.isArray(targetValue)
        ? targetValue.map((item) => normalizeComparableString(item, field))
        : String(targetValue ?? '')
            .split(',')
            .map((item) => normalizeComparableString(item, field))
            .filter(Boolean)

      if (normalizedTokens.length > 0) {
        return normalizedTokens.some((tok) => candidateList.includes(tok))
      }
      return candidateList.includes(joinedCellNormalized)
    }

    case FILTER_OPERATORS.NOT_IN: {
      const excludedList = Array.isArray(targetValue)
        ? targetValue.map((item) => normalizeComparableString(item, field))
        : String(targetValue ?? '')
            .split(',')
            .map((item) => normalizeComparableString(item, field))
            .filter(Boolean)

      if (normalizedTokens.length > 0) {
        return normalizedTokens.every((tok) => !excludedList.includes(tok))
      }
      return !excludedList.includes(joinedCellNormalized)
    }

    default:
      return true
  }
}

/**
 * ============================================================================
 * ETAPA 1: `FilterResolver`
 * ============================================================================
 * Filtra las filas del Sprint aplicando todas las reglas declaradas en `recipe.filterCriteria`
 * más cualquier acotamiento de comparativa directa (`recipe.compareValues` /
 * `recipe.comparisonStates`, por ejemplo comparar `'EN CURSO'` vs `'EN PROGRESO'`
 * exclusivamente sobre `'Historia de usua'`).
 *
 * @param {Array<Object>} prunedRows - Filas sanitizadas del Sprint
 * @param {Object} [recipe={}] - Receta de métrica personalizada
 * @returns {{ matchedRows: Array<Object>, activeCompareValues: Array<string>, compareTargetField: string, warnings: Array<string> }}
 */
export function FilterResolver(prunedRows = [], recipe = {}) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []
  const warnings = []

  const rawCriteria = Array.isArray(recipe?.filterCriteria)
    ? recipe.filterCriteria
    : []

  for (const criterion of rawCriteria) {
    if (criterion?.field && isExcludedDomainColumn(criterion.field)) {
      warnings.push(
        `El campo '${criterion.field}' está bloqueado por política de Dominio y fue ignorado en el filtro.`
      )
    }
  }

  // Soporte explícito para comparativas directas de estados o categorías (ej. ['EN CURSO', 'EN PROGRESO'])
  const rawCompareList = Array.isArray(recipe?.compareValues)
    ? recipe.compareValues
    : Array.isArray(recipe?.comparisonStates)
      ? recipe.comparisonStates
      : []

  const activeCompareValues = uniq(
    rawCompareList.map((val) => String(val ?? '').trim()).filter(Boolean)
  )

  const compareTargetField = String(
    recipe?.compareField || recipe?.dimensionField || 'Status'
  ).trim()

  const matchedRows = safeRows.filter((row) => {
    if (!row || typeof row !== 'object') return false

    // 1. Verificar todos los criterios declarativos en filterCriteria (AND lógico)
    const passesCriteria = rawCriteria.every((criterion) =>
      evaluateSingleFilterCriterion(row, criterion)
    )
    if (!passesCriteria) return false

    // 2. Si existe una comparativa directa activa (ej. 'EN CURSO' vs 'EN PROGRESO'), acotar a esos valores
    if (
      activeCompareValues.length > 0 &&
      !recipe?.includeUnmatchedInTotal &&
      !isExcludedDomainColumn(compareTargetField)
    ) {
      return evaluateSingleFilterCriterion(row, {
        field: compareTargetField,
        operator: FILTER_OPERATORS.IN,
        value: activeCompareValues,
      })
    }

    return true
  })

  return {
    matchedRows,
    activeCompareValues,
    compareTargetField,
    warnings,
  }
}

/**
 * Extrae las etiquetas de agrupación para una dimensión dada (Fecha, Estado,
 * Usuario, Tags, Numérico o Campo Nuevo).
 *
 * @param {Object} row - Fila de ClickUp
 * @param {string} fieldName - Columna de agrupación
 * @param {Object} recipe - Configuración de la receta
 * @returns {Array<string>} Una o más claves de dimensión para la fila
 */
function resolveDimensionBucketsForRow(row, fieldName, recipe = {}) {
  const cleanField = String(fieldName || '').trim()
  if (!cleanField || isExcludedDomainColumn(cleanField)) {
    return ['Campo bloqueado (Due Date)']
  }

  const rawValue = row?.[cleanField]

  // Agrupación inteligente si la dimensión es un campo de Fecha
  if (isDateSemanticField(cleanField, rawValue)) {
    const parsedDate = parseClickUpDate(rawValue)
    return [formatDateBucketLabel(parsedDate, recipe?.dateGranularity || 'day')]
  }

  const tokens = extractFieldTokens(rawValue, cleanField)
  if (tokens.length === 0) {
    return ['Sin especificar']
  }

  // Si existen valores canónicos de comparativa directa (ej. 'EN CURSO' vs 'EN PROGRESO'),
  // preservar la capitalización declarada en compareValues cuando coincida
  const compareList = Array.isArray(recipe?.compareValues)
    ? recipe.compareValues
    : Array.isArray(recipe?.comparisonStates)
      ? recipe.comparisonStates
      : []

  if (compareList.length > 0) {
    return tokens.map((tok) => {
      const match = compareList.find(
        (candidate) =>
          normalizeComparableString(candidate, cleanField) ===
          normalizeComparableString(tok, cleanField)
      )
      return match ? String(match).trim() : tok
    })
  }

  return tokens
}

/**
 * ============================================================================
 * ETAPA 2: `RowDerivation`
 * ============================================================================
 * Enriquece de forma inmutable cada fila filtrada resolviendo:
 *   - Sus claves en la dimensión primaria (`dimensionField`) y dimensión secundaria
 *     opcional (`secondaryDimensionField` / `crossByField`).
 *   - El valor numérico derivado (`metricValue`) para agregaciones `sum` o `average`,
 *     soportando columnas numéricas nativas, pesos de `Complejidad (drop down)`,
 *     diferencias en días entre cualquier par de columnas de Fecha válidas
 *     (`startDateField` -> `endDateField` o Lead Time efectivo), y Campos Nuevos.
 *
 * @param {Array<Object>} matchedRows - Filas aprobadas por `FilterResolver`
 * @param {Object} [recipe={}] - Receta de métrica personalizada
 * @param {Object} [options={}] - Pesos personalizados de complejidad y opciones
 * @returns {{ derivedRecords: Array<Object>, warnings: Array<string> }}
 */
export function RowDerivation(matchedRows = [], recipe = {}, options = {}) {
  const safeRows = Array.isArray(matchedRows) ? matchedRows : []
  const warnings = []

  const dimensionField = String(recipe?.dimensionField || 'Status').trim()
  const secondaryDimensionField = String(
    recipe?.secondaryDimensionField || recipe?.crossByField || ''
  ).trim()
  const metricTargetField = String(recipe?.metricTargetField || '').trim()
  const startDateField = String(recipe?.startDateField || '').trim()
  const endDateField = String(recipe?.endDateField || '').trim()

  if (isExcludedDomainColumn(dimensionField)) {
    warnings.push(`Dimensión primaria '${dimensionField}' bloqueada administrativamente.`)
  }
  if (secondaryDimensionField && isExcludedDomainColumn(secondaryDimensionField)) {
    warnings.push(
      `Dimensión secundaria '${secondaryDimensionField}' bloqueada administrativamente.`
    )
  }
  if (metricTargetField && isExcludedDomainColumn(metricTargetField)) {
    warnings.push(`Campo métrico '${metricTargetField}' bloqueado administrativamente.`)
  }

  const derivedRecords = safeRows.map((row, rowIndex) => {
    const primaryKeys = resolveDimensionBucketsForRow(row, dimensionField, recipe)
    const secondaryKeys = secondaryDimensionField
      ? resolveDimensionBucketsForRow(row, secondaryDimensionField, recipe)
      : []

    let metricValue = 1

    // Caso A: Diferencia explícita entre dos campos de Fecha configurados en la receta
    if (
      startDateField &&
      endDateField &&
      !isExcludedDomainColumn(startDateField) &&
      !isExcludedDomainColumn(endDateField)
    ) {
      const start = parseClickUpDate(row?.[startDateField])
      const end = parseClickUpDate(row?.[endDateField])
      metricValue = start && end ? calculateDiffInDays(start, end) : null
    } else if (
      metricTargetField === '__leadTimeDays' ||
      (metricTargetField &&
        !isExcludedDomainColumn(metricTargetField) &&
        isDateSemanticField(metricTargetField, row?.[metricTargetField]))
    ) {
      // Caso B: Si metricTargetField apunta a una columna de Fecha (ej. 'Fecha de Fin (DES) (date)'),
      // calcula automáticamente los días transcurridos desde 'Start Date' (#12) hasta dicha fecha
      const baseStart = resolveStartDate(row)
      const targetEnd =
        metricTargetField === '__leadTimeDays'
          ? resolveEffectiveEndDate(row)
          : parseClickUpDate(row?.[metricTargetField]) || resolveEffectiveEndDate(row)
      metricValue = baseStart && targetEnd ? calculateDiffInDays(baseStart, targetEnd) : null
    } else if (metricTargetField && !isExcludedDomainColumn(metricTargetField)) {
      // Caso C: Campo numérico, peso de Complejidad o Campo Nuevo numérico
      metricValue = parseDynamicNumericValue(row?.[metricTargetField], {
        isComplexityField:
          metricTargetField === 'Complejidad (drop down)' ||
          metricTargetField === '__complexityWeight',
        complexityWeights: options?.complexityWeights,
        unitConversion: recipe?.unitConversion,
      })
    }

    const effectiveEnd = resolveEffectiveEndDate(row)

    return {
      rowIndex,
      rawRow: row,
      primaryKeys,
      secondaryKeys,
      metricValue,
      traceableTask: {
        taskId: String(row?.['Task ID'] ?? ''),
        taskName: String(row?.['Task Name'] ?? 'Sin nombre'),
        taskType: String(row?.['Task Type'] ?? ''),
        status: String(row?.['Status'] ?? ''),
        assignee: String(row?.['Assignee'] ?? 'Sin asignar'),
        complexity: String(row?.['Complejidad (drop down)'] ?? 'Sin especificar'),
        sprint: String(row?.['Sprints'] ?? ''),
        startDate: String(row?.['Start Date'] ?? ''),
        effectiveEndDate: effectiveEnd ? effectiveEnd.toISOString() : '',
        clickupUrl: resolveTaskClickUpUrl(row),
        primaryDimension: primaryKeys.join(', '),
        secondaryDimension: secondaryKeys.join(', '),
        metricValue,
      },
    }
  })

  return {
    derivedRecords,
    dimensionField,
    secondaryDimensionField,
    metricTargetField,
    warnings,
  }
}

/**
 * ============================================================================
 * ETAPA 3: `MultiDimensionalGrouper`
 * ============================================================================
 * Agrupa vectorialmente en `O(N)` los registros enriquecidos utilizando `lodash-es`:
 *   - Soporta agrupación unidimensional (`dimensionField`) y cruce bidimensional
 *     (`dimensionField` × `secondaryDimensionField`).
 *   - Si la receta define `compareValues` / `comparisonStates` (ej. `['EN CURSO', 'EN PROGRESO']`),
 *     inyecta y preserva dichas claves con arreglo vacío `[]` cuando no existan filas
 *     para garantizar comparativas simétricas en tablas y gráficos.
 *
 * @param {Array<Object>} derivedRecords - Salida de `RowDerivation`
 * @param {Object} [recipe={}] - Receta de métrica personalizada
 * @param {Array<string>} [activeCompareValues=[]] - Estados o valores en comparación directa
 * @returns {{ primaryBucketsMap: Object, orderedPrimaryKeys: Array<string>, orderedSecondaryKeys: Array<string>, isTwoDimensional: boolean }}
 */
export function MultiDimensionalGrouper(
  derivedRecords = [],
  recipe = {},
  activeCompareValues = []
) {
  const safeRecords = Array.isArray(derivedRecords) ? derivedRecords : []
  const secondaryField = String(
    recipe?.secondaryDimensionField || recipe?.crossByField || ''
  ).trim()
  const isTwoDimensional =
    secondaryField !== '' && !isExcludedDomainColumn(secondaryField)

  const compareField = String(
    recipe?.compareField || recipe?.dimensionField || 'Status'
  ).trim()
  const dimensionField = String(recipe?.dimensionField || 'Status').trim()

  // Expandir registros multi-token sin duplicar una misma fila dentro de la misma cubeta
  const expandedEntries = []
  for (const record of safeRecords) {
    for (const pKey of record.primaryKeys) {
      if (isTwoDimensional && record.secondaryKeys.length > 0) {
        for (const sKey of record.secondaryKeys) {
          expandedEntries.push({
            primaryKey: pKey,
            secondaryKey: sKey,
            record,
          })
        }
      } else {
        expandedEntries.push({
          primaryKey: pKey,
          secondaryKey: isTwoDimensional ? 'Sin especificar' : '',
          record,
        })
      }
    }
  }

  const groupedByPrimary = groupBy(expandedEntries, 'primaryKey')
  const primaryBucketsMap = {}
  const secondaryKeySet = new Set()

  // Si compareValues aplica sobre la dimensión primaria, pre-sembrar cubetas en orden
  if (
    activeCompareValues.length > 0 &&
    compareField.toLowerCase() === dimensionField.toLowerCase()
  ) {
    for (const expectedKey of activeCompareValues) {
      primaryBucketsMap[expectedKey] = {
        primaryKey: expectedKey,
        records: [],
        subGroups: {},
      }
    }
  }

  // Si compareValues aplica sobre la dimensión secundaria (ej. Task Type × Status['EN CURSO', 'EN PROGRESO'])
  if (
    isTwoDimensional &&
    activeCompareValues.length > 0 &&
    compareField.toLowerCase() === secondaryField.toLowerCase()
  ) {
    for (const expectedSecKey of activeCompareValues) {
      secondaryKeySet.add(expectedSecKey)
    }
  }

  for (const [pKey, entries] of Object.entries(groupedByPrimary)) {
    // Deduplicar filas por índice dentro de la cubeta primaria
    const uniquePrimaryRecordsMap = new Map()
    for (const item of entries) {
      uniquePrimaryRecordsMap.set(item.record.rowIndex, item.record)
    }

    const subGroups = {}
    if (isTwoDimensional) {
      const groupedBySec = groupBy(entries, 'secondaryKey')
      for (const [sKey, secEntries] of Object.entries(groupedBySec)) {
        secondaryKeySet.add(sKey)
        const uniqueSecMap = new Map()
        for (const secItem of secEntries) {
          uniqueSecMap.set(secItem.record.rowIndex, secItem.record)
        }
        subGroups[sKey] = Array.from(uniqueSecMap.values())
      }
    }

    primaryBucketsMap[pKey] = {
      primaryKey: pKey,
      records: Array.from(uniquePrimaryRecordsMap.values()),
      subGroups,
    }
  }

  const orderedPrimaryKeys = Object.keys(primaryBucketsMap)
  const orderedSecondaryKeys = Array.from(secondaryKeySet)

  // Asegurar que cada cubeta primaria contenga todas las claves secundarias (con [] si es 0)
  if (isTwoDimensional) {
    for (const pKey of orderedPrimaryKeys) {
      for (const sKey of orderedSecondaryKeys) {
        if (!primaryBucketsMap[pKey].subGroups[sKey]) {
          primaryBucketsMap[pKey].subGroups[sKey] = []
        }
      }
    }
  }

  return {
    primaryBucketsMap,
    orderedPrimaryKeys,
    orderedSecondaryKeys,
    isTwoDimensional,
  }
}

/**
 * Calcula el valor reducido de una colección de registros derivados según `aggregationType`.
 *
 * @param {Array<Object>} records - Registros derivados en la cubeta
 * @param {string} aggregationType - `'count' | 'sum' | 'average' | 'percentage'`
 * @param {number} denominatorCount - Total de referencia para porcentaje
 * @returns {number} Valor agregado redondeado
 */
function computeBucketAggregation(records, aggregationType, denominatorCount) {
  const count = Array.isArray(records) ? records.length : 0
  if (count === 0) return 0

  switch (aggregationType) {
    case AGGREGATION_TYPES.SUM: {
      const validNumeric = records.filter(
        (r) => typeof r?.metricValue === 'number' && Number.isFinite(r.metricValue)
      )
      return validNumeric.length > 0 ? round(sumBy(validNumeric, 'metricValue'), 2) : 0
    }
    case AGGREGATION_TYPES.AVERAGE: {
      const validNumeric = records.filter(
        (r) => typeof r?.metricValue === 'number' && Number.isFinite(r.metricValue)
      )
      return validNumeric.length > 0 ? round(meanBy(validNumeric, 'metricValue'), 2) : 0
    }
    case AGGREGATION_TYPES.PERCENTAGE:
      return denominatorCount > 0
        ? round((count / denominatorCount) * 100, 1)
        : 0
    case AGGREGATION_TYPES.COUNT:
    default:
      return count
  }
}

/**
 * ============================================================================
 * ETAPA 4: `AggregationReducer`
 * ============================================================================
 * Reduce la estructura agrupada generando:
 *   1. `summaryValue`: Indicador escalar titular de la receta.
 *   2. `comparisonBreakdown`: Desglose ordenado, mapa por clave y comparador directo
 *      automático (`directComparisonDelta`) cuando se contrastan 2 estados/categorías.
 *   3. `chartSeries`: Datasets listos para `Chart.js` en las 3 modalidades
 *      (`bar`, `doughnut`, `line`) respetando `preferredChartType`.
 *   4. `matchedClickUpTasks`: Lista limpia de tareas coincidentes con link directo a ClickUp.
 *
 * @param {Object} groupedStructure - Salida de `MultiDimensionalGrouper`
 * @param {Object} context - Contexto de ejecución (`derivedRecords`, `totalSprintRowsCount`, `recipe`, `activeCompareValues`)
 * @returns {{ summaryValue: number, comparisonBreakdown: Object, chartSeries: Object, matchedClickUpTasks: Array<Object> }}
 */
export function AggregationReducer(groupedStructure, context = {}) {
  const {
    primaryBucketsMap = {},
    orderedPrimaryKeys = [],
    orderedSecondaryKeys = [],
    isTwoDimensional = false,
  } = groupedStructure || {}

  const derivedRecords = Array.isArray(context.derivedRecords)
    ? context.derivedRecords
    : []
  const totalSprintRowsCount = Number(context.totalSprintRowsCount || 0)
  const recipe = context.recipe || {}
  const activeCompareValues = Array.isArray(context.activeCompareValues)
    ? context.activeCompareValues
    : []

  const aggregationType = recipe?.aggregationType || AGGREGATION_TYPES.COUNT
  const preferredChartType = Object.values(CHART_TYPES).includes(
    recipe?.preferredChartType
  )
    ? recipe.preferredChartType
    : CHART_TYPES.BAR

  const matchedCount = derivedRecords.length
  const percentageDenominator =
    recipe?.percentageBase === 'matched' ? matchedCount : totalSprintRowsCount

  // 1. Valor resumen titular (summaryValue)
  const summaryValue = computeBucketAggregation(
    derivedRecords,
    aggregationType,
    totalSprintRowsCount
  )

  // 2. Reducción de cubetas primarias y sub-cubetas 2D
  const rawItems = orderedPrimaryKeys.map((pKey) => {
    const bucket = primaryBucketsMap[pKey]
    const records = bucket?.records || []
    const value = computeBucketAggregation(
      records,
      aggregationType,
      percentageDenominator
    )

    const subBreakdown = {}
    const subBreakdownList = []

    if (isTwoDimensional) {
      for (const sKey of orderedSecondaryKeys) {
        const subRecords = bucket.subGroups?.[sKey] || []
        const subVal = computeBucketAggregation(
          subRecords,
          aggregationType,
          percentageDenominator
        )
        const subEntry = {
          key: sKey,
          label: sKey,
          value: subVal,
          taskCount: subRecords.length,
        }
        subBreakdown[sKey] = subEntry
        subBreakdownList.push(subEntry)
      }
    }

    return {
      key: pKey,
      label: pKey,
      value,
      taskCount: records.length,
      percentageOfMatched:
        matchedCount > 0 ? round((records.length / matchedCount) * 100, 1) : 0,
      percentageOfSprint:
        totalSprintRowsCount > 0
          ? round((records.length / totalSprintRowsCount) * 100, 1)
          : 0,
      subBreakdown: isTwoDimensional ? subBreakdown : null,
      subBreakdownList: isTwoDimensional ? subBreakdownList : [],
    }
  })

  // Preservar orden cronológico si la dimensión primaria son fechas YYYY-MM-DD,
  // orden explícito si proviene de compareValues, o descendente por magnitud
  const isChronologicalAxis =
    rawItems.length > 0 &&
    rawItems.every(
      (item) => /^\d{4}-\d{2}/.test(item.label) || item.label === 'Sin fecha'
    )

  const preserveExplicitCompareOrder =
    activeCompareValues.length > 0 &&
    orderedPrimaryKeys.length === activeCompareValues.length

  let sortedItems = rawItems
  if (isChronologicalAxis) {
    sortedItems = [...rawItems].sort((a, b) => {
      if (a.label === 'Sin fecha') return 1
      if (b.label === 'Sin fecha') return -1
      return a.label.localeCompare(b.label)
    })
  } else if (!preserveExplicitCompareOrder) {
    sortedItems = orderBy(rawItems, ['value', 'taskCount', 'label'], ['desc', 'desc', 'asc'])
  }

  const byKey = {}
  for (const item of sortedItems) {
    byKey[item.key] = item
  }

  // Cálculo automático de diferencial directo cuando se contrastan 2 estados (ej. 'EN CURSO' vs 'EN PROGRESO')
  let directComparisonDelta = null
  if (sortedItems.length === 2) {
    const [left, right] = sortedItems
    const diff = round(left.value - right.value, 2)
    const ratioPercent =
      right.value !== 0
        ? round(((left.value - right.value) / Math.abs(right.value)) * 100, 1)
        : left.value > 0
          ? 100
          : 0

    directComparisonDelta = {
      leftLabel: left.label,
      leftValue: left.value,
      leftTaskCount: left.taskCount,
      rightLabel: right.label,
      rightValue: right.value,
      rightTaskCount: right.taskCount,
      difference: diff,
      percentageDelta: ratioPercent,
      dominantLabel:
        left.value === right.value
          ? 'EMPATE'
          : left.value > right.value
            ? left.label
            : right.label,
    }
  }

  const comparisonBreakdown = {
    aggregationType,
    isTwoDimensional,
    totalMatchedTasks: matchedCount,
    totalSprintTasks: totalSprintRowsCount,
    items: sortedItems,
    byKey,
    directComparisonDelta,
  }

  // 3. Construcción de Series Gráficas listas para Chart.js (Bar, Doughnut, Line)
  const labels = sortedItems.map((item) => item.label)
  const metricSeriesLabel = recipe?.name || `${aggregationType.toUpperCase()} (${recipe?.dimensionField || 'Status'})`

  let barDatasets = []
  let lineDatasets = []

  if (isTwoDimensional && orderedSecondaryKeys.length > 0) {
    barDatasets = orderedSecondaryKeys.map((sKey, idx) => ({
      label: sKey,
      data: sortedItems.map((item) => item.subBreakdown?.[sKey]?.value ?? 0),
      backgroundColor: DYNAMIC_SERIES_COLORS[idx % DYNAMIC_SERIES_COLORS.length],
      borderRadius: 6,
    }))

    lineDatasets = orderedSecondaryKeys.map((sKey, idx) => {
      const color = DYNAMIC_SERIES_COLORS[idx % DYNAMIC_SERIES_COLORS.length]
      return {
        label: sKey,
        data: sortedItems.map((item) => item.subBreakdown?.[sKey]?.value ?? 0),
        borderColor: color,
        backgroundColor: 'transparent',
        borderWidth: 2.5,
        pointRadius: 3,
        tension: 0.3,
      }
    })
  } else {
    const primaryValues = sortedItems.map((item) => item.value)
    const sliceColors = sortedItems.map(
      (_, idx) => DYNAMIC_SERIES_COLORS[idx % DYNAMIC_SERIES_COLORS.length]
    )

    barDatasets = [
      {
        label: metricSeriesLabel,
        data: primaryValues,
        backgroundColor: sliceColors,
        borderRadius: 6,
      },
    ]

    lineDatasets = [
      {
        label: metricSeriesLabel,
        data: primaryValues,
        borderColor: EPIC_CHART_PALETTE.cyan,
        backgroundColor: EPIC_CHART_PALETTE.cyanSoft,
        borderWidth: 2.5,
        pointRadius: 3,
        fill: true,
        tension: 0.3,
      },
    ]
  }

  const doughnutDatasets = [
    {
      label: metricSeriesLabel,
      data: sortedItems.map((item) => item.value),
      backgroundColor: sortedItems.map(
        (_, idx) => DYNAMIC_SERIES_COLORS[idx % DYNAMIC_SERIES_COLORS.length]
      ),
      borderColor: EPIC_CHART_PALETTE.darkBorder,
      borderWidth: 2,
    },
  ]

  const modalities = {
    bar: {
      chartType: CHART_TYPES.BAR,
      labels,
      datasets: barDatasets,
    },
    doughnut: {
      chartType: CHART_TYPES.DOUGHNUT,
      labels,
      datasets: doughnutDatasets,
    },
    line: {
      chartType: CHART_TYPES.LINE,
      labels,
      datasets: lineDatasets,
    },
  }

  const activeModality = modalities[preferredChartType] || modalities.bar
  const chartSeries = {
    preferredChartType,
    chartType: activeModality.chartType,
    labels: activeModality.labels,
    datasets: activeModality.datasets,
    modalities,
  }

  // 4. Listado de tareas coincidentes de ClickUp listas para drill-down y clic directo
  const matchedClickUpTasks = derivedRecords.map((rec) => rec.traceableTask)

  return {
    summaryValue,
    comparisonBreakdown,
    chartSeries,
    matchedClickUpTasks,
  }
}

/**
 * ============================================================================
 * Punto de Entrada Principal: `executeCustomMetricRecipe(prunedRows, recipe, options)`
 * ============================================================================
 * Ejecuta secuencialmente las 4 etapas del pipeline dinámico (`FilterResolver` ->
 * `RowDerivation` -> `MultiDimensionalGrouper` -> `AggregationReducer`) sobre las
 * filas sanitizadas de un Sprint.
 *
 * Permite tanto recetas persistidas (`CustomMetricRecipe`) como previsualizaciones
 * interactivas del Constructor de Métricas, incluyendo comparativas directas de
 * estados (ej. `'Historia de usua'` en `'EN CURSO'` vs `'EN PROGRESO'`) y cruces
 * libres entre campos de Fecha, Estado, Numéricos, Usuarios, Tags y Campos Nuevos.
 *
 * @param {Array<Object>} prunedRows - Filas sanitizadas del Sprint
 * @param {Object} recipe - Definición de la receta analítica a ejecutar
 * @param {Object} [options={}] - Opciones adicionales (`complexityWeights`)
 * @returns {{
 *   recipeId: string,
 *   name: string,
 *   dimensionField: string,
 *   secondaryDimensionField: string,
 *   aggregationType: string,
 *   preferredChartType: string,
 *   isPinnedGlobal: boolean,
 *   summaryValue: number,
 *   headlineValue: number,
 *   matchedCount: number,
 *   comparisonBreakdown: Object,
 *   chartSeries: Object,
 *   matchedClickUpTasks: Array<Object>,
 *   warnings: Array<string>
 * }}
 */
export function executeCustomMetricRecipe(
  prunedRows = [],
  recipe = {},
  options = {}
) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []
  const safeRecipe = recipe && typeof recipe === 'object' ? recipe : {}

  // Etapa 1: Resolución de filtros y alcance de comparativa directa
  const stage1 = FilterResolver(safeRows, safeRecipe)

  // Etapa 2: Derivación de métricas por fila, fechas y Campos Nuevos
  const stage2 = RowDerivation(stage1.matchedRows, safeRecipe, options)

  // Etapa 3: Agrupación vectorial 1D / 2D con preservación de cubetas en comparación
  const stage3 = MultiDimensionalGrouper(
    stage2.derivedRecords,
    safeRecipe,
    stage1.activeCompareValues
  )

  // Etapa 4: Reducción estadística, series Chart.js y trazabilidad ClickUp
  const stage4 = AggregationReducer(stage3, {
    derivedRecords: stage2.derivedRecords,
    totalSprintRowsCount: safeRows.length,
    recipe: safeRecipe,
    activeCompareValues: stage1.activeCompareValues,
  })

  const warnings = [...stage1.warnings, ...stage2.warnings]

  return {
    recipeId: String(safeRecipe.id || 'adhoc-recipe'),
    name: String(safeRecipe.name || 'Métrica Personalizada'),
    dimensionField: stage2.dimensionField,
    secondaryDimensionField: stage2.secondaryDimensionField,
    aggregationType: safeRecipe.aggregationType || AGGREGATION_TYPES.COUNT,
    preferredChartType: stage4.chartSeries.preferredChartType,
    isPinnedGlobal: Boolean(safeRecipe.isPinnedGlobal),
    summaryValue: stage4.summaryValue,
    headlineValue: stage4.summaryValue,
    matchedCount: stage4.matchedClickUpTasks.length,
    comparisonBreakdown: stage4.comparisonBreakdown,
    chartSeries: stage4.chartSeries,
    matchedClickUpTasks: stage4.matchedClickUpTasks,
    warnings,
  }
}

/**
 * Fachada inmutable del Pipeline de Métricas Dinámicas EPIC.
 */
export const DynamicMetricPipeline = Object.freeze({
  FilterResolver,
  RowDerivation,
  MultiDimensionalGrouper,
  AggregationReducer,
  executeCustomMetricRecipe,
  parseDynamicNumericValue,
})

export default DynamicMetricPipeline

