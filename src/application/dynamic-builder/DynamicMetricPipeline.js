/**
 * ============================================================================
 * Pipeline Analítico Dinámico: DynamicMetricPipeline.js
 * Capa: Application / Dynamic Builder
 * Descripción:
 *   Motor declarativo e inmutable de 4 etapas vectorizadas con `lodash-es` para
 *   ejecutar cualquier receta de métrica personalizada (`CustomMetricRecipe`),
 *   cruces multidimensionales (1D y 2D) y comparativas directas de estados o
 *   categorías sobre las filas sanitizadas de un CSV de ClickUp.
 *
 *   Propósito Arquitectónico y Reglas de Negocio (Clean Architecture):
 *   1. Etapa 1 — `FilterResolver`:
 *      - Evalúa criterios condicionales (`filterCriteria`), comparativas directas
 *        acotadas (`compareValues` / `comparisonStates`, ej. `'En Progreso'` vs
 *        `'En Revisión'`) con normalización insensible a mayúsculas y tildes,
 *        homologación de `'Task Type'` (con respaldo en `'Type'`, ej.
 *        `'Historia de usua'` <-> `'Historia de Usuario'`) y bloqueo estricto de
 *        columnas excluidas por dominio (`'Due Date'`).
 *      - Respeta la paridad de unidad de conteo: las `Épicas / Hitos` contenedoras
 *        con subtareas en el mismo CSV (`hasSubtasksInCsv === true`) no duplican
 *        peso operativo salvo que la receta consulte explícitamente épicas.
 *   2. Etapa 2 — `RowDerivation`:
 *      - Deriva de forma pura las cubetas de dimensión primaria (`dimensionField`)
 *        y secundaria (`secondaryDimensionField`), preservando `1 fila = 1 tarea`
 *        en el conteo global aunque existan co-asignados (`Assignee`) o múltiples
 *        etiquetas (`tags`).
 *      - Calcula al vuelo valores cuantitativos (`metricValue`): diferencias en
 *        días entre pares de fechas válidas (`Start Date` -> `Fecha_Fin_Efectiva`),
 *        escala oficial de avance (`PR Aprobado = 70%`), pesos de `Complejidad`,
 *        horas exclusivas de `'App Web'` (`Time Logged` / `Time Logged Rolled Up`)
 *        y Campos Nuevos numéricos (`isNewCustomColumn: true`).
 *      - Genera trazabilidad auditable con enlace homologado
 *        `https://app.clickup.com/t/${taskId}`.
 *   3. Etapa 3 — `MultiDimensionalGrouper`:
 *      - Agrupa en tiempo lineal `O(N)` mediante `lodash-es` en 1D o 2D,
 *        pre-sembrando cubetas explícitas con valor `0` cuando hay comparativas
 *        directas para jamás ocultar estados sin carga.
 *   4. Etapa 4 — `AggregationReducer`:
 *      - Reduce cada partición según `aggregationType` (`count`, `sum`, `average`,
 *        `percentage`), resuelve la unidad canónica (`unit`: `'percentage' | 'days' |
 *        'count' | 'hours'`) y empaqueta `{ summaryValue, unit, comparisonBreakdown,
 *        chartSeries, matchedClickUpTasks }` listo para `Barras | Área | Torta`.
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
  UNIT_TYPES,
  resolveValidEnabledChartTypes,
  resolveValidTargetSection,
} from '../../domain/recipes/CustomMetricRecipe.js'
import {
  extractBugQualityRawCell,
  matchBugQualityFieldDescriptor,
} from '../../domain/schema/bugQualityFieldsDictionary.js'
import {
  DEFAULT_COMPLEXITY_WEIGHTS,
  FIELD_UI_GROUPS,
  WEB_EXCLUSIVE_TIME_COLUMNS,
  isAppWebSquad,
  resolveAgileTaskType,
  resolveOfficialStatusProgress,
} from '../../domain/schema/clickupSchemaConstants.js'
import { resolveClickUpStatusDescriptor } from '../../domain/schema/clickupStatusVocabulary.js'
import {
  calculateDiffInDays,
  calculateExactDiffInDays,
  isExcludedDomainColumn,
  parseClickUpDate,
  parseClickUpDurationToMinutes,
  resolveEffectiveEndDate,
  resolveStartDate,
} from '../../domain/schema/dateResolutionPolicy.js'
import { EPIC_CHART_PALETTE } from '../metrics/CoreAgileMetricsCalculatorPart2.js'

/**
 * Paleta categórica corporativa EPIC para series dinámicas (100% libre de tonos morados).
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
 * URL base directa homologada hacia cada tarea de ClickUp (`https://app.clickup.com/t/{Task ID}`).
 */
const CLICKUP_HOMOLOGATED_BASE_URL = 'https://app.clickup.com/t/'

/**
 * Etiquetas legibles en español para cada unidad canónica de salida.
 */
export const UNIT_DISPLAY_LABELS = Object.freeze({
  [UNIT_TYPES.PERCENTAGE]: '%',
  [UNIT_TYPES.DAYS]: 'días',
  [UNIT_TYPES.COUNT]: 'tareas',
  [UNIT_TYPES.HOURS]: 'h',
})

/**
 * Conjunto en minúsculas de columnas base de fecha conocidas.
 */
const KNOWN_DATE_FIELDS_LOWER = new Set(
  [
    ...FIELD_UI_GROUPS.DATE_FIELDS.fields,
    'Fecha de Fin (DES)',
    'Date Started',
    'Start Date Text',
    'Date Created Text',
    'Date Updated Text',
    'Date Closed Text',
    'Date Done Text',
  ].map((col) => col.toLowerCase())
)

/**
 * Conjunto en minúsculas de columnas exclusivas de registro horario en `App Web`.
 */
const WEB_TIME_COLUMNS_LOWER = new Set(
  [
    ...WEB_EXCLUSIVE_TIME_COLUMNS,
    'time_logged',
    'time_logged_rolled_up',
    'timeloggedminutes',
    'effectivetimeloggedminutes',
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
  'aprobador mr',
  'created by',
  'creado por',
])

/**
 * Conectores en español que se mantienen en minúscula al capitalizar nombres propios.
 */
const SPANISH_NAME_CONNECTORS = new Set(['de', 'del', 'la', 'las', 'los', 'y'])

/**
 * Mapa de visualización canónica para los 9 estados oficiales de ClickUp cuando no
 * existe una etiqueta personalizada en `compareValues`.
 */
const CANONICAL_STATUS_DISPLAY_MAP = Object.freeze({
  aprobado: 'Aprobado',
  'listo para qa': 'Listo para QA',
  'pr aprobado': 'PR Aprobado',
  'en revision': 'En Revisión',
  'en progreso': 'En Progreso',
  'por hacer': 'Por Hacer',
  pausado: 'Pausado',
  bloqueado: 'Bloqueado',
  rechazado: 'Rechazado',
})

/**
 * Elimina tildes, corchetes, comillas envolventes y espacios redundantes para
 * comparaciones deterministas insensibles a mayúsculas y acentos.
 *
 * @param {unknown} value - Texto crudo a limpiar
 * @returns {string} Texto normalizado en minúsculas sin acentos
 */
function stripAccentsAndClean(value) {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/[\[\]"']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Capitaliza de forma legible nombres de responsables o etiquetas de usuario.
 *
 * @param {unknown} rawName - Nombre crudo
 * @returns {string} Nombre capitalizado
 */
function capitalizeDisplayActor(rawName) {
  const clean = String(rawName ?? '')
    .replace(/[\[\]"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return ''

  return clean
    .split(' ')
    .map((word, index) => {
      const lower = word.toLowerCase()
      if (index > 0 && SPANISH_NAME_CONNECTORS.has(lower)) {
        return lower
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1)
    })
    .join(' ')
}

/**
 * Construye el enlace directo homologado `https://app.clickup.com/t/${taskId}`
 * respetando un `clickupUrl` válido ya calculado por el adaptador de ingesta.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {string} Enlace directo homologado o cadena vacía
 */
function resolveTaskClickUpUrl(row) {
  const rawId = row?.['Task ID'] ?? row?.taskId ?? row?.task_id ?? row?.id ?? ''
  const cleanId = String(rawId).trim().replace(/^#+/, '')
  if (cleanId) {
    return `${CLICKUP_HOMOLOGATED_BASE_URL}${encodeURIComponent(cleanId)}`
  }
  if (row?.clickupUrl && typeof row.clickupUrl === 'string') {
    return row.clickupUrl
  }
  return ''
}

/**
 * Resuelve el valor de una columna en `row` tolerando diferencias de capitalización
 * en el encabezado y aplicando los respaldos oficiales del dominio (ej. `'Task Type'` -> `'Type'`).
 *
 * @param {Object} row - Fila del CSV
 * @param {string} fieldName - Nombre del campo solicitado
 * @returns {unknown} Valor encontrado en la fila o `undefined`
 */
function resolveRowFieldValue(row, fieldName) {
  if (!row || typeof row !== 'object' || !fieldName) return undefined
  const cleanField = String(fieldName).trim()
  if (Object.prototype.hasOwnProperty.call(row, cleanField)) {
    return row[cleanField]
  }

  const lowerTarget = cleanField.toLowerCase()

  // Alias oficial de respaldo para Task Type -> Type / agileTaskType (paridad SOLO_VISIBLES y TODAS_LAS_COLUMNAS)
  if (lowerTarget === 'task type' || lowerTarget === 'type' || lowerTarget === 'tipo de tarea') {
    if (row.agileTaskType !== undefined && row.agileTaskType !== '') return row.agileTaskType
    if (row['Task Type'] !== undefined && row['Task Type'] !== '') return row['Task Type']
    if (row['Type'] !== undefined && row['Type'] !== '') return row['Type']
    return resolveAgileTaskType(row)
  }

  // Alias comunes de respaldo en exportaciones ClickUp (visibles y todas las columnas)
  if (
    lowerTarget === 'complejidad (drop down)' ||
    lowerTarget === 'complejidad' ||
    lowerTarget === 'complexity'
  ) {
    const rawComp = row['Complejidad (drop down)'] ?? row['Complejidad'] ?? row.complexity
    return rawComp !== undefined && String(rawComp).trim() !== '' ? rawComp : 'Sin estimar'
  }
  if (lowerTarget === 'parent name' || lowerTarget === 'historia / modulo' || lowerTarget === 'modulo') {
    return row['Parent Name'] || row.moduleName || 'General'
  }
  if (lowerTarget === 'fecha de fin (des) (date)' && row['Fecha de Fin (DES)'] !== undefined) {
    return row['Fecha de Fin (DES)']
  }
  if (lowerTarget === 'aprobador mr (users)' && row['Aprobador MR'] !== undefined) {
    return row['Aprobador MR']
  }
  if (lowerTarget === 'created by' && row['Creado por'] !== undefined) {
    return row['Creado por']
  }

  // Soporte homologado para cualquiera de los 6 campos de Calidad / Bugs
  const matchedQualityField = matchBugQualityFieldDescriptor(cleanField)
  if (matchedQualityField) {
    const rawQ = extractBugQualityRawCell(row, matchedQualityField.key)
    if (rawQ !== undefined && rawQ !== null && String(rawQ).trim() !== '') {
      return rawQ
    }
    return 'Falta campo en origen'
  }

  for (const key of Object.keys(row)) {
    if (key.trim().toLowerCase() === lowerTarget) {
      return row[key]
    }
  }

  return undefined
}

/**
 * Normaliza texto para comparaciones insensibles a mayúsculas, tildes y truncamientos
 * nativos de ClickUp (ej. `'Historia de usua'` <-> `'Historia de Usuario'`,
 * `'En Revisión'` <-> `'en revision'`, `'Error'` <-> `'Bug / Error'`).
 *
 * @param {unknown} value - Valor a normalizar
 * @param {string} [fieldName=''] - Nombre opcional del campo evaluado
 * @returns {string} Cadena canónica normalizada en minúsculas sin tildes
 */
function normalizeComparableString(value, fieldName = '') {
  const cleaned = stripAccentsAndClean(value)
  if (!cleaned) return ''

  const lowerField = String(fieldName || '').trim().toLowerCase()

  // Homologación semántica de las 4 categorías Agile oficiales en Task Type / Type
  if (lowerField === 'task type' || lowerField === 'type') {
    if (
      cleaned.startsWith('historia de usu') ||
      cleaned === 'user story' ||
      cleaned === 'story' ||
      cleaned === 'hu'
    ) {
      return 'historia de usuario'
    }
    if (
      cleaned === 'milestone' ||
      cleaned === 'epica' ||
      cleaned === 'hito' ||
      cleaned === 'epica / hito' ||
      cleaned === 'epic'
    ) {
      return 'epica / hito'
    }
    if (
      cleaned === 'task' ||
      cleaned === 'tarea' ||
      cleaned === 'tarea tecnica' ||
      cleaned === 'subtask'
    ) {
      return 'tarea tecnica'
    }
    if (
      cleaned === 'error' ||
      cleaned === 'bug' ||
      cleaned === 'bug / error' ||
      cleaned === 'incidencia' ||
      cleaned === 'defecto'
    ) {
      return 'bug / error'
    }
  }

  // Homologación de Complejidad cuando viene vacía / sin estimar
  if (lowerField === 'complejidad (drop down)' || lowerField === 'complejidad') {
    if (
      cleaned === 'sin estimar' ||
      cleaned === 'sin especificar' ||
      cleaned === 'none' ||
      cleaned === 'null' ||
      cleaned === '-'
    ) {
      return 'sin estimar'
    }
  }

  // Homologación de sinónimos de usuario vacío ('Sin responsable' <-> 'Sin asignar')
  if (
    lowerField === 'assignee' &&
    (cleaned === 'sin responsable' || cleaned === 'sin asignar' || cleaned === 'unassigned')
  ) {
    return 'sin responsable'
  }

  return cleaned
}

/**
 * Extrae los tokens individuales de una celda cuando el campo es multi-valor
 * (`tags`, `Assignee`, `Aprobador MR (users)`, `Created By`), o devuelve un único valor limpio.
 *
 * @param {unknown} rawValue - Valor crudo de la celda
 * @param {string} [fieldName=''] - Nombre de la columna
 * @returns {Array<string>} Tokens legibles no vacíos
 */
function extractFieldTokens(rawValue, fieldName = '') {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return []
  }

  const lowerField = String(fieldName || '').trim().toLowerCase()
  const isUserField =
    lowerField === 'assignee' ||
    lowerField === 'aprobador mr (users)' ||
    lowerField === 'aprobador mr' ||
    lowerField === 'created by' ||
    lowerField === 'creado por'

  if (Array.isArray(rawValue)) {
    return uniq(
      rawValue
        .map((item) => {
          const clean = String(item ?? '').replace(/[\[\]"']/g, '').trim()
          if (!clean) return ''
          return isUserField ? capitalizeDisplayActor(clean) : clean
        })
        .filter(Boolean)
    )
  }

  const rawStr = String(rawValue).trim()
  if (!rawStr || rawStr === '[]' || rawStr === '-' || rawStr === '—') {
    return []
  }

  if (MULTI_TOKEN_FIELDS_LOWER.has(lowerField)) {
    return uniq(
      rawStr
        .replace(/[\[\]]/g, '')
        .split(/[,;|]+/)
        .map((part) => {
          const clean = part.trim().replace(/^["']+|["']+$/g, '').trim()
          if (!clean) return ''
          if (lowerField === 'tags') return clean.replace(/^#+/, '').toLowerCase()
          return isUserField ? capitalizeDisplayActor(clean) : clean
        })
        .filter(Boolean)
    )
  }

  return [rawStr]
}

/**
 * Determina si una columna debe tratarse semánticamente como campo de Fecha,
 * abarcando tanto las columnas canónicas como Campos Nuevos agregados en el Sprint.
 *
 * @param {string} fieldName - Nombre de la columna
 * @param {unknown} sampleValue - Valor de muestra de la fila
 * @returns {boolean} `true` si representa una fecha válida no bloqueada
 */
function isDateSemanticField(fieldName, sampleValue) {
  if (!fieldName || isExcludedDomainColumn(fieldName)) return false
  const lower = String(fieldName).trim().toLowerCase()

  if (WEB_TIME_COLUMNS_LOWER.has(lower)) return false

  if (
    KNOWN_DATE_FIELDS_LOWER.has(lower) ||
    lower.includes('(date)') ||
    lower.startsWith('fecha') ||
    lower.startsWith('date ')
  ) {
    return true
  }

  if (typeof sampleValue === 'string') {
    const trimmed = sampleValue.trim()
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed) || /^\d{1,2}\/\d{1,2}\/\d{4}/.test(trimmed)) {
      return parseClickUpDate(trimmed) !== null
    }
  }

  return false
}

/**
 * Determina si el campo corresponde a registro horario exclusivo de `'App Web'`.
 *
 * @param {string} fieldName - Nombre del campo
 * @returns {boolean} `true` si es `Time Logged` o equivalente
 */
function isWebHoursSemanticField(fieldName) {
  if (!fieldName) return false
  return WEB_TIME_COLUMNS_LOWER.has(String(fieldName).trim().toLowerCase())
}

/**
 * Verifica si las opciones de ejecución restringen explícitamente el cálculo de horas
 * por tratarse de un Squad distinto de `'App Web'` (`Backend`, `Blockchain`, `App Mobile`).
 *
 * @param {Object} [options={}] - Opciones de contexto del Sprint/Squad
 * @returns {boolean} `true` cuando las horas están prohibidas por aislamiento de Squad
 */
function isWebHoursBlockedByContext(options = {}) {
  if (!options || typeof options !== 'object') return false
  if (options.isWebSquad === true) return false
  if (options.isWebSquad === false) return true

  const hasExplicitSquadContext = Boolean(
    options.squadId || options.squadName || options.productId || options.squad
  )
  if (hasExplicitSquadContext) {
    return !isAppWebSquad(options)
  }

  return false
}

/**
 * Formatea un objeto `Date` según la granularidad temporal solicitada en la receta
 * (`day` -> `YYYY-MM-DD`, `month` -> `YYYY-MM`, `week` -> `YYYY-Sxx`).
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
 * Infiere y homologa la unidad canónica de salida (`'percentage' | 'days' | 'count' | 'hours'`)
 * de una receta personalizada en función de su `unitType`, `aggregationType` y campos objetivo.
 *
 * @param {Object} [recipe={}] - Receta personalizada evaluada
 * @param {Object} [options={}] - Contexto opcional de Squad
 * @returns {'percentage'|'days'|'count'|'hours'} Unidad canónica de la métrica
 */
export function inferRecipeResultUnit(recipe = {}, options = {}) {
  const explicitUnit = String(recipe?.unitType || recipe?.unit || '').trim().toLowerCase()
  if (
    explicitUnit === UNIT_TYPES.PERCENTAGE ||
    explicitUnit === UNIT_TYPES.DAYS ||
    explicitUnit === UNIT_TYPES.COUNT ||
    explicitUnit === UNIT_TYPES.HOURS
  ) {
    if (explicitUnit === UNIT_TYPES.HOURS && isWebHoursBlockedByContext(options)) {
      return UNIT_TYPES.COUNT
    }
    return explicitUnit
  }

  const agg = String(recipe?.aggregationType || AGGREGATION_TYPES.COUNT)
    .trim()
    .toLowerCase()
  if (agg === AGGREGATION_TYPES.PERCENTAGE) {
    return UNIT_TYPES.PERCENTAGE
  }

  const metricTarget = String(recipe?.metricTargetField || '').trim()
  const lowerTarget = metricTarget.toLowerCase()

  if (lowerTarget === '__statusprogress') {
    return UNIT_TYPES.PERCENTAGE
  }

  if (
    recipe?.unitConversion === 'ms_to_hours' ||
    isWebHoursSemanticField(metricTarget)
  ) {
    return isWebHoursBlockedByContext(options) ? UNIT_TYPES.COUNT : UNIT_TYPES.HOURS
  }

  if (
    (recipe?.startDateField && recipe?.endDateField) ||
    lowerTarget === '__leadtimedays' ||
    (metricTarget && isDateSemanticField(metricTarget, ''))
  ) {
    return UNIT_TYPES.DAYS
  }

  if (agg === AGGREGATION_TYPES.AVERAGE && lowerTarget === 'status') {
    return UNIT_TYPES.PERCENTAGE
  }

  return UNIT_TYPES.COUNT
}

/**
 * Parsea de forma resiliente valores numéricos provenientes de columnas nativas,
 * duraciones horarias de ClickUp (`'31h 34m'`), pesos de Complejidad o Campos Nuevos
 * numéricos (soportando decimales con coma `"4,5"`, porcentajes y monedas).
 *
 * @param {unknown} rawValue - Valor de la celda objetivo
 * @param {Object} [options={}] - Opciones de conversión y pesos de complejidad
 * @returns {number} Número finito válido (`0` si no es numérico)
 */
export function parseDynamicNumericValue(rawValue, options = {}) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return 0

  if (options.isWebHoursField) {
    if (isWebHoursBlockedByContext(options)) return 0
    const minutes = parseClickUpDurationToMinutes(rawValue)
    return minutes > 0 ? round(minutes / 60, 2) : 0
  }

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
    const lower = stripAccentsAndClean(rawText)
    if (lower.includes('alta') || lower === 'high' || lower.includes('critica')) {
      return Number(weights.Alta ?? 3)
    }
    if (lower.includes('media') || lower === 'medium' || lower.includes('normal')) {
      return Number(weights.Media ?? 2)
    }
    if (lower.includes('baja') || lower === 'low') {
      return Number(weights.Baja ?? 1)
    }
    return Number(weights['Sin especificar'] ?? 1)
  }

  // Si un Campo Nuevo trae formato horario explícito tipo "4h 30m", convertir a horas decimales
  if (/\d+\s*(?:h|hr|hrs|m|min)\b/i.test(rawText)) {
    const durationMins = parseClickUpDurationToMinutes(rawText)
    if (durationMins > 0) {
      return round(durationMins / 60, 2)
    }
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
 * Determina si una receta consulta o agrupa explícitamente por `Épica / Hito` (`Milestone`),
 * en cuyo caso no se excluyen las épicas contenedoras con subtareas (`hasSubtasksInCsv`).
 *
 * @param {Object} [recipe={}] - Receta personalizada
 * @returns {boolean} `true` si el usuario solicitó auditar épicas de forma explícita
 */
function doesRecipeExplicitlyTargetEpics(recipe = {}) {
  const criteria = Array.isArray(recipe?.filterCriteria) ? recipe.filterCriteria : []
  for (const crit of criteria) {
    const fieldLower = String(crit?.field || '').trim().toLowerCase()
    if (fieldLower === 'task type' || fieldLower === 'type') {
      const valText = Array.isArray(crit?.value)
        ? crit.value.join(' ')
        : String(crit?.value ?? '')
      const norm = stripAccentsAndClean(valText)
      if (norm.includes('milestone') || norm.includes('epica') || norm.includes('hito')) {
        return true
      }
    }
  }

  const compareList = Array.isArray(recipe?.compareValues)
    ? recipe.compareValues
    : Array.isArray(recipe?.comparisonStates)
      ? recipe.comparisonStates
      : []

  return compareList.some((v) => {
    const norm = stripAccentsAndClean(v)
    return norm.includes('milestone') || norm.includes('epica') || norm.includes('hito')
  })
}

/**
 * Evalúa un criterio individual de filtro sobre una fila sanitizada de ClickUp.
 * Soporta operadores numéricos, textuales, conjuntos (`in` / `not_in`), fechas y
 * homologación inteligente de estados (`En Revisión` <-> `en revision`) y tipos Agile
 * (`Historia de usua` <-> `Historia de Usuario`, `Error` <-> `Bug / Error`).
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @param {Object} criterion - Regla `{ field, operator, value }`
 * @returns {boolean} `true` si la fila cumple la condición
 */
function evaluateSingleFilterCriterion(row, criterion) {
  if (!criterion || typeof criterion !== 'object') return true

  const field = String(criterion.field || '').trim()
  if (!field || isExcludedDomainColumn(field)) {
    // Regla de Dominio: 'Due Date' está bloqueada administrativamente
    return true
  }

  const operator = String(criterion.operator || FILTER_OPERATORS.EQUALS)
    .trim()
    .toLowerCase()
  const rawCell = resolveRowFieldValue(row, field)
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

  const lowerField = field.toLowerCase()
  let tokens = extractFieldTokens(rawCell, field)

  // En Assignee vacío ('[]' o ''), permitir filtrar explícitamente por 'Sin responsable'
  if (tokens.length === 0 && lowerField === 'assignee') {
    tokens = ['Sin responsable']
  }
  if (
    tokens.length === 0 &&
    (lowerField === 'complejidad (drop down)' || lowerField === 'complejidad')
  ) {
    tokens = ['Sin estimar']
  }

  const normalizedTokens = tokens.map((t) => normalizeComparableString(t, field))
  const joinedCellNormalized = normalizeComparableString(
    Array.isArray(rawCell) ? rawCell.join(', ') : rawCell ?? tokens[0] ?? '',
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
      const rawTargetNorm = stripAccentsAndClean(targetValue)
      const rawCellNorm = stripAccentsAndClean(
        Array.isArray(rawCell) ? rawCell.join(', ') : rawCell ?? ''
      )
      return (
        (rawTargetNorm !== '' && rawCellNorm.includes(rawTargetNorm)) ||
        (normalizedTarget !== '' && joinedCellNormalized.includes(normalizedTarget))
      )
    }

    case 'starts_with': {
      const prefix = stripAccentsAndClean(targetValue)
      return stripAccentsAndClean(rawCell).startsWith(prefix)
    }

    case FILTER_OPERATORS.GREATER_THAN: {
      const cellNum = parseDynamicNumericValue(rawCell, {
        isComplexityField:
          lowerField === 'complejidad (drop down)' || lowerField === 'complejidad',
        isWebHoursField: isWebHoursSemanticField(field),
      })
      const targetNum = parseDynamicNumericValue(targetValue)
      return cellNum > targetNum
    }

    case FILTER_OPERATORS.LESS_THAN: {
      const cellNum = parseDynamicNumericValue(rawCell, {
        isComplexityField:
          lowerField === 'complejidad (drop down)' || lowerField === 'complejidad',
        isWebHoursField: isWebHoursSemanticField(field),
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
 * Filtra las filas del Sprint aplicando todas las reglas declaradas en
 * `recipe.filterCriteria` más cualquier acotamiento de comparativa directa
 * (`recipe.compareValues` / `recipe.comparisonStates`, por ejemplo comparar
 * `'En Progreso'` vs `'En Revisión'` o `'EN CURSO'` vs `'EN PROGRESO'`).
 *
 * Respeta la regla de unidad de conteo: si una fila es una Épica contenedora con
 * subtareas presentes en el CSV (`hasSubtasksInCsv === true`), se excluye del
 * universo operativo salvo que la receta consulte épicas explícitamente o se
 * indique `options.includeContainerEpics === true`.
 *
 * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint
 * @param {Object} [recipe={}] - Receta de métrica personalizada
 * @param {Object} [options={}] - Opciones adicionales de universo operativo
 * @returns {{
 *   matchedRows: Array<Object>,
 *   deliverableUniverseCount: number,
 *   activeCompareValues: Array<string>,
 *   compareTargetField: string,
 *   warnings: Array<string>
 * }}
 */
export function FilterResolver(prunedRows = [], recipe = {}, options = {}) {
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

  // Universo operativo entregable (evita duplicar peso de Épicas con subtareas hijas en el CSV)
  const keepContainerEpics =
    options?.includeContainerEpics === true || doesRecipeExplicitlyTargetEpics(recipe)

  const deliverableUniverseRows = safeRows.filter((row) => {
    if (!row || typeof row !== 'object') return false
    if (options?.excludeIncongruentRows === true && row.isOfficialSprintTask === false) {
      return false
    }
    if (!keepContainerEpics && row.hasSubtasksInCsv === true) {
      return false
    }
    return true
  })

  // Soporte explícito para comparativas directas de estados o categorías (ej. ['En Progreso', 'En Revisión'])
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

  const matchedRows = deliverableUniverseRows.filter((row) => {
    // 1. Verificar todos los criterios declarativos en filterCriteria (AND lógico)
    const passesCriteria = rawCriteria.every((criterion) =>
      evaluateSingleFilterCriterion(row, criterion)
    )
    if (!passesCriteria) return false

    // 2. Si existe una comparativa directa activa, acotar el conjunto a los valores comparados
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
    deliverableUniverseCount: deliverableUniverseRows.length,
    activeCompareValues,
    compareTargetField,
    warnings,
  }
}

/**
 * Formatea de manera homologada una etiqueta de dimensión cuando no hay sobrescritura
 * explícita en `compareValues`.
 *
 * @param {string} rawToken - Token extraído de la celda
 * @param {string} lowerField - Nombre del campo en minúsculas
 * @param {Object} row - Fila completa para resolución contextual de tipo Agile
 * @returns {string} Etiqueta legible para gráficas y tablas
 */
function humanizeDimensionToken(rawToken, lowerField, row) {
  if (lowerField === 'status') {
    const clean = stripAccentsAndClean(rawToken)
    if (CANONICAL_STATUS_DISPLAY_MAP[clean]) {
      return CANONICAL_STATUS_DISPLAY_MAP[clean]
    }
    const desc = resolveClickUpStatusDescriptor(rawToken)
    if (desc?.canonicalLabel && desc.canonicalKey !== 'unknown') {
      return desc.canonicalLabel
    }
    return capitalizeDisplayActor(rawToken) || rawToken
  }

  if (lowerField === 'task type' || lowerField === 'type') {
    return resolveAgileTaskType(rawToken, row?.['Task Name'] ?? '')
  }

  if (lowerField === 'complejidad (drop down)' || lowerField === 'complejidad') {
    const clean = stripAccentsAndClean(rawToken)
    if (clean.includes('alta') || clean === 'high' || clean.includes('critica')) return 'Alta'
    if (clean.includes('media') || clean === 'medium') return 'Media'
    if (clean.includes('baja') || clean === 'low') return 'Baja'
    return 'Sin estimar'
  }

  return rawToken
}

/**
 * Extrae las etiquetas de agrupación para una dimensión dada (Fecha, Estado,
 * Complejidad, Tipo Agile, Usuario, Tags, Numérico o Campo Nuevo).
 *
 * @param {Object} row - Fila de ClickUp
 * @param {string} fieldName - Columna de agrupación
 * @param {Object} [recipe={}] - Configuración de la receta
 * @param {Object} [options={}] - Contexto opcional de Squad
 * @returns {Array<string>} Una o más claves de dimensión para la fila
 */
function resolveDimensionBucketsForRow(row, fieldName, recipe = {}, options = {}) {
  const cleanField = String(fieldName || '').trim()
  if (!cleanField || isExcludedDomainColumn(cleanField)) {
    return ['Campo bloqueado (Due Date)']
  }

  if (isWebHoursSemanticField(cleanField) && isWebHoursBlockedByContext(options)) {
    return ['No habilitado fuera de App Web']
  }

  const lowerField = cleanField.toLowerCase()
  const rawValue = resolveRowFieldValue(row, cleanField)

  // Agrupación inteligente si la dimensión es un campo de Fecha
  if (isDateSemanticField(cleanField, rawValue)) {
    const parsedDate = parseClickUpDate(rawValue)
    return [formatDateBucketLabel(parsedDate, recipe?.dateGranularity || 'day')]
  }

  const tokens = extractFieldTokens(rawValue, cleanField)
  if (tokens.length === 0) {
    if (lowerField === 'assignee') return ['Sin responsable']
    if (lowerField === 'aprobador mr (users)' || lowerField === 'aprobador mr') {
      return ['Sin aprobador MR']
    }
    if (lowerField === 'complejidad (drop down)' || lowerField === 'complejidad') {
      return ['Sin estimar']
    }
    if (lowerField === 'task type' || lowerField === 'type') {
      return [resolveAgileTaskType(row)]
    }
    return ['Sin especificar']
  }

  const compareList = Array.isArray(recipe?.compareValues)
    ? recipe.compareValues
    : Array.isArray(recipe?.comparisonStates)
      ? recipe.comparisonStates
      : []

  return uniq(
    tokens.map((tok) => {
      // Si existen valores explícitos en compareValues (ej. ['En Progreso', 'En Revisión'] o ['EN CURSO', 'EN PROGRESO']),
      // preservar la etiqueta exacta declarada por el usuario o por la receta cuando coincida semánticamente
      if (compareList.length > 0) {
        const matchedCandidate = compareList.find(
          (candidate) =>
            normalizeComparableString(candidate, cleanField) ===
            normalizeComparableString(tok, cleanField)
        )
        if (matchedCandidate) {
          return String(matchedCandidate).trim()
        }
      }
      return humanizeDimensionToken(tok, lowerField, row)
    })
  )
}

/**
 * Resuelve los minutos de registro horario consolidados de una fila en `'App Web'`,
 * respetando la consolidación sin doble conteo cuando ya fue calculada por el adaptador.
 *
 * @param {Object} row - Fila del CSV
 * @param {string} targetField - Columna horaria solicitada
 * @returns {number} Minutos efectivos registrados
 */
function resolveRowWebHoursMinutes(row, targetField = 'Time Logged') {
  const lower = String(targetField || '').trim().toLowerCase()
  if (
    lower === 'time logged' &&
    typeof row?.effectiveTimeLoggedMinutes === 'number' &&
    Number.isFinite(row.effectiveTimeLoggedMinutes)
  ) {
    return Math.max(0, row.effectiveTimeLoggedMinutes)
  }

  const rawVal = resolveRowFieldValue(row, targetField)
  const parsedDirect = parseClickUpDurationToMinutes(rawVal)
  if (parsedDirect > 0) return parsedDirect

  if (lower === 'time logged') {
    const fallbackRolled = resolveRowFieldValue(row, 'Time Logged Rolled Up')
    return Math.max(0, parseClickUpDurationToMinutes(fallbackRolled))
  }

  return 0
}

/**
 * ============================================================================
 * ETAPA 2: `RowDerivation`
 * ============================================================================
 * Enriquece de forma inmutable cada fila filtrada resolviendo:
 *   - Sus claves en la dimensión primaria (`dimensionField`) y dimensión secundaria
 *     opcional (`secondaryDimensionField` / `crossByField`).
 *   - El valor numérico derivado (`metricValue`) para agregaciones `sum` o `average`,
 *     soportando columnas numéricas nativas, escala oficial de avance por `Status`
 *     (`PR Aprobado = 70%`), pesos de `Complejidad (drop down)`, diferencias en días
 *     entre cualquier par de columnas de Fecha válidas (`startDateField` -> `endDateField`
 *     o `Start Date` -> `Fecha_Fin_Efectiva`), horas exclusivas de `App Web` y
 *     Campos Nuevos personalizados.
 *
 * @param {Array<Object>} [matchedRows=[]] - Filas aprobadas por `FilterResolver`
 * @param {Object} [recipe={}] - Receta de métrica personalizada
 * @param {Object} [options={}] - Pesos personalizados de complejidad y contexto de Squad
 * @returns {{
 *   derivedRecords: Array<Object>,
 *   dimensionField: string,
 *   secondaryDimensionField: string,
 *   metricTargetField: string,
 *   resolvedUnit: 'percentage'|'days'|'count'|'hours',
 *   warnings: Array<string>
 * }}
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
  const aggregationType = String(recipe?.aggregationType || AGGREGATION_TYPES.COUNT)
    .trim()
    .toLowerCase()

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
  if (
    (isWebHoursSemanticField(dimensionField) ||
      isWebHoursSemanticField(secondaryDimensionField) ||
      isWebHoursSemanticField(metricTargetField)) &&
    isWebHoursBlockedByContext(options)
  ) {
    warnings.push(
      "Las columnas 'Time Logged' y 'Time Logged Rolled Up' están restringidas exclusivamente al Squad 'App Web'."
    )
  }

  const resolvedUnit = inferRecipeResultUnit(recipe, options)

  const derivedRecords = safeRows.map((row, rowIndex) => {
    const primaryKeys = resolveDimensionBucketsForRow(row, dimensionField, recipe, options)
    const secondaryKeys = secondaryDimensionField
      ? resolveDimensionBucketsForRow(row, secondaryDimensionField, recipe, options)
      : []

    let metricValue = 1
    const lowerTarget = metricTargetField.toLowerCase()

    // Caso A: Diferencia explícita entre dos campos de Fecha configurados en la receta
    if (
      startDateField &&
      endDateField &&
      !isExcludedDomainColumn(startDateField) &&
      !isExcludedDomainColumn(endDateField)
    ) {
      const start = parseClickUpDate(resolveRowFieldValue(row, startDateField))
      const end =
        parseClickUpDate(resolveRowFieldValue(row, endDateField)) ||
        (endDateField.toLowerCase().includes('fin (des)') ? resolveEffectiveEndDate(row) : null)
      metricValue =
        start && end
          ? calculateExactDiffInDays(start, end, 2) ?? calculateDiffInDays(start, end)
          : null
    } else if (
      lowerTarget === '__leadtimedays' ||
      (metricTargetField &&
        !isExcludedDomainColumn(metricTargetField) &&
        isDateSemanticField(metricTargetField, resolveRowFieldValue(row, metricTargetField)))
    ) {
      // Caso B: Días transcurridos desde 'Start Date' hasta la fecha objetivo o Fecha_Fin_Efectiva
      const baseStart = resolveStartDate(row)
      const targetEnd =
        lowerTarget === '__leadtimedays'
          ? resolveEffectiveEndDate(row)
          : parseClickUpDate(resolveRowFieldValue(row, metricTargetField)) ||
            resolveEffectiveEndDate(row)
      metricValue =
        baseStart && targetEnd
          ? calculateExactDiffInDays(baseStart, targetEnd, 2) ??
            calculateDiffInDays(baseStart, targetEnd)
          : null
    } else if (
      lowerTarget === '__statusprogress' ||
      (lowerTarget === 'status' && aggregationType === AGGREGATION_TYPES.AVERAGE)
    ) {
      // Caso C: Porcentaje de avance según la Escala Oficial de ClickUp (PR Aprobado = 70%)
      metricValue = resolveOfficialStatusProgress(resolveRowFieldValue(row, 'Status'))
    } else if (isWebHoursSemanticField(metricTargetField)) {
      // Caso D: Horas invertidas (exclusivo App Web)
      if (isWebHoursBlockedByContext(options)) {
        metricValue = 0
      } else {
        const mins = resolveRowWebHoursMinutes(row, metricTargetField)
        metricValue = mins > 0 ? round(mins / 60, 2) : 0
      }
    } else if (metricTargetField && !isExcludedDomainColumn(metricTargetField)) {
      // Caso E: Campo numérico nativo, peso de Complejidad o Campo Nuevo numérico
      metricValue = parseDynamicNumericValue(resolveRowFieldValue(row, metricTargetField), {
        isComplexityField:
          lowerTarget === 'complejidad (drop down)' ||
          lowerTarget === 'complejidad' ||
          lowerTarget === '__complexityweight',
        complexityWeights: options?.complexityWeights,
        unitConversion: recipe?.unitConversion,
      })
    }

    const effectiveEnd = resolveEffectiveEndDate(row)
    const assigneeTokens = extractFieldTokens(resolveRowFieldValue(row, 'Assignee'), 'Assignee')
    const primaryAssignee =
      row?.primaryAssignee && row.primaryAssignee !== 'Sin asignar'
        ? String(row.primaryAssignee)
        : assigneeTokens[0] || 'Sin responsable'
    const coAssigneesCount =
      typeof row?.coAssigneesCount === 'number'
        ? row.coAssigneesCount
        : Math.max(0, assigneeTokens.length - 1)

    const rawStatus = String(resolveRowFieldValue(row, 'Status') ?? '')
    const agileTaskType = resolveAgileTaskType(row)
    const statusProgressPct = resolveOfficialStatusProgress(rawStatus)

    return {
      rowIndex,
      rawRow: row,
      primaryKeys,
      secondaryKeys,
      metricValue,
      traceableTask: {
        taskId: String(row?.['Task ID'] ?? row?.taskId ?? ''),
        taskName: String(row?.['Task Name'] ?? row?.taskName ?? 'Sin nombre'),
        taskType: String(resolveRowFieldValue(row, 'Task Type') ?? agileTaskType),
        agileTaskType,
        status: rawStatus,
        statusLabel: humanizeDimensionToken(rawStatus, 'status', row),
        statusProgressPct,
        assignee:
          assigneeTokens.length > 0 ? assigneeTokens.join(', ') : 'Sin responsable',
        primaryAssignee,
        coAssigneesCount,
        allAssignees: assigneeTokens,
        complexity: humanizeDimensionToken(
          String(resolveRowFieldValue(row, 'Complejidad (drop down)') ?? ''),
          'complejidad (drop down)',
          row
        ),
        priority: String(resolveRowFieldValue(row, 'Priority') ?? ''),
        sprint: String(resolveRowFieldValue(row, 'Sprints') ?? ''),
        parentId: String(resolveRowFieldValue(row, 'Parent ID') ?? row?.parentTaskId ?? ''),
        parentName: String(
          resolveRowFieldValue(row, 'Parent Name') ?? row?.parentEpicName ?? ''
        ),
        startDate: String(resolveRowFieldValue(row, 'Start Date') ?? ''),
        effectiveEndDate: effectiveEnd ? effectiveEnd.toISOString() : '',
        clickupUrl: resolveTaskClickUpUrl(row),
        primaryDimension: primaryKeys.join(', '),
        secondaryDimension: secondaryKeys.join(', '),
        metricValue,
        unit: resolvedUnit,
      },
    }
  })

  return {
    derivedRecords,
    dimensionField,
    secondaryDimensionField,
    metricTargetField,
    resolvedUnit,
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
 *   - Deduplica filas por `rowIndex` dentro de cada cubeta para que co-asignaciones
 *     o múltiples etiquetas jamás inflen artificialmente una misma partición.
 *   - Si la receta define `compareValues` / `comparisonStates` (ej.
 *     `['En Progreso', 'En Revisión']`), pre-siembra y preserva dichas claves con
 *     arreglo vacío `[]` cuando no existan filas para mantener simetría visual.
 *
 * @param {Array<Object>} [derivedRecords=[]] - Salida de `RowDerivation`
 * @param {Object} [recipe={}] - Receta de métrica personalizada
 * @param {Array<string>} [activeCompareValues=[]] - Estados o valores en comparación directa
 * @returns {{
 *   primaryBucketsMap: Object,
 *   orderedPrimaryKeys: Array<string>,
 *   orderedSecondaryKeys: Array<string>,
 *   isTwoDimensional: boolean
 * }}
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

  // Si compareValues aplica sobre la dimensión secundaria (ej. Task Type × Status['En Progreso', 'En Revisión'])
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

  // Garantizar matriz rectangular completa en cruces 2D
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
 *   1. `summaryValue`: Indicador escalar titular de la receta (sin duplicar tareas co-asignadas).
 *   2. `unit`: Unidad canónica (`'percentage' | 'days' | 'count' | 'hours'`) + `unitLabel`.
 *   3. `comparisonBreakdown`: Desglose ordenado, mapa `byKey` y diferencial directo
 *      (`directComparisonDelta`) cuando se contrastan exactamente 2 estados o categorías.
 *   4. `chartSeries`: Series listas para `Barras | Área | Torta` (`bar`, `area`, `doughnut`,
 *      más alias retrocompatibles `line` y `pie`).
 *   5. `matchedClickUpTasks`: Lista limpia de tareas coincidentes con link directo homologado.
 *
 * @param {Object} groupedStructure - Salida de `MultiDimensionalGrouper`
 * @param {Object} [context={}] - Contexto de reducción
 * @returns {{
 *   summaryValue: number,
 *   unit: 'percentage'|'days'|'count'|'hours',
 *   unitLabel: string,
 *   comparisonBreakdown: Object,
 *   chartSeries: Object,
 *   matchedClickUpTasks: Array<Object>
 * }}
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
  const unit = context.resolvedUnit || inferRecipeResultUnit(recipe, context.options)
  const unitLabel = UNIT_DISPLAY_LABELS[unit] || 'tareas'

  const preferredChartType = Object.values(CHART_TYPES).includes(
    recipe?.preferredChartType
  )
    ? recipe.preferredChartType
    : CHART_TYPES.BAR

  const matchedCount = derivedRecords.length
  const percentageDenominator =
    recipe?.percentageBase === 'matched' ? matchedCount : totalSprintRowsCount

  // 1. Valor resumen titular (calculado sobre registros únicos, jamás duplicando co-asignados)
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
          unit,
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
      unit,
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

  // Orden cronológico para ejes de fecha, explícito para compareValues o descendente por magnitud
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
    sortedItems = orderBy(
      rawItems,
      ['value', 'taskCount', 'label'],
      ['desc', 'desc', 'asc']
    )
  }

  // Asegurar que cubetas "Sin responsable" / "Sin estimar" / "Sin especificar" queden al final cuando no es comparación fija
  if (!preserveExplicitCompareOrder && !isChronologicalAxis && sortedItems.length > 1) {
    const emptyBucketRegex = /^(?:sin\s+(?:responsable|asignar|aprobador.*|estimar|especificar|fecha))$/i
    const regularBuckets = sortedItems.filter((item) => !emptyBucketRegex.test(item.label))
    const unassignedBuckets = sortedItems.filter((item) => emptyBucketRegex.test(item.label))
    if (regularBuckets.length > 0 && unassignedBuckets.length > 0) {
      sortedItems = [...regularBuckets, ...unassignedBuckets]
    }
  }

  const byKey = {}
  for (const item of sortedItems) {
    byKey[item.key] = item
  }

  // Diferencial directo automático cuando se contrastan 2 estados (ej. 'En Progreso' vs 'En Revisión')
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
      unit,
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
    unit,
    unitLabel,
    isTwoDimensional,
    totalMatchedTasks: matchedCount,
    totalSprintTasks: totalSprintRowsCount,
    items: sortedItems,
    byKey,
    directComparisonDelta,
  }

  // 3. Construcción de Series Gráficas listas para Barras | Área | Torta (+ alias line/pie)
  const labels = sortedItems.map((item) => item.label)
  const metricSeriesLabel =
    recipe?.name ||
    `${aggregationType.toUpperCase()} (${recipe?.dimensionField || 'Status'})`

  let barDatasets = []
  let areaDatasets = []
  let lineDatasets = []

  if (isTwoDimensional && orderedSecondaryKeys.length > 0) {
    barDatasets = orderedSecondaryKeys.map((sKey, idx) => ({
      label: sKey,
      data: sortedItems.map((item) => item.subBreakdown?.[sKey]?.value ?? 0),
      backgroundColor: DYNAMIC_SERIES_COLORS[idx % DYNAMIC_SERIES_COLORS.length],
      borderRadius: 6,
    }))

    areaDatasets = orderedSecondaryKeys.map((sKey, idx) => {
      const color = DYNAMIC_SERIES_COLORS[idx % DYNAMIC_SERIES_COLORS.length]
      return {
        label: sKey,
        data: sortedItems.map((item) => item.subBreakdown?.[sKey]?.value ?? 0),
        borderColor: color,
        backgroundColor: `${color}28`,
        borderWidth: 2.5,
        pointRadius: 3,
        fill: true,
        tension: 0.35,
      }
    })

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

    areaDatasets = [
      {
        label: metricSeriesLabel,
        data: primaryValues,
        borderColor: EPIC_CHART_PALETTE.cyan,
        backgroundColor: EPIC_CHART_PALETTE.cyanSoft,
        borderWidth: 2.5,
        pointRadius: 3,
        fill: true,
        tension: 0.35,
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
    area: {
      chartType: CHART_TYPES.AREA,
      labels,
      datasets: areaDatasets,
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
    pie: {
      chartType: CHART_TYPES.DOUGHNUT,
      labels,
      datasets: doughnutDatasets,
    },
  }

  const activeModality = modalities[preferredChartType] || modalities.bar
  const chartSeries = {
    preferredChartType,
    chartType: activeModality.chartType,
    unit,
    unitLabel,
    labels: activeModality.labels,
    datasets: activeModality.datasets,
    modalities,
  }

  // 4. Listado de tareas coincidentes de ClickUp listas para drill-down y clic directo
  const matchedClickUpTasks = derivedRecords.map((rec) => rec.traceableTask)

  return {
    summaryValue,
    unit,
    unitLabel,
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
 * estados (ej. `'En Progreso'` vs `'En Revisión'`) y cruces libres entre Fechas,
 * Estados, Complejidad, Usuarios, Tags y Campos Nuevos.
 *
 * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint
 * @param {Object} [recipe={}] - Definición de la receta analítica a ejecutar
 * @param {Object} [options={}] - Opciones adicionales (`complexityWeights`, `isWebSquad`, `squadId`)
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
 *   unit: 'percentage'|'days'|'count'|'hours',
 *   unitType: 'percentage'|'days'|'count'|'hours',
 *   unitLabel: string,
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
  const safeOptions = options && typeof options === 'object' ? options : {}

  // Etapa 1: Resolución de filtros, universo entregable y alcance de comparativa directa
  const stage1 = FilterResolver(safeRows, safeRecipe, safeOptions)

  // Etapa 2: Derivación de métricas por fila, fechas, horas App Web y Campos Nuevos
  const stage2 = RowDerivation(stage1.matchedRows, safeRecipe, safeOptions)

  // Etapa 3: Agrupación vectorial 1D / 2D con preservación de cubetas en comparación
  const stage3 = MultiDimensionalGrouper(
    stage2.derivedRecords,
    safeRecipe,
    stage1.activeCompareValues
  )

  // Etapa 4: Reducción estadística, unidad canónica, series gráficas y trazabilidad ClickUp
  const stage4 = AggregationReducer(stage3, {
    derivedRecords: stage2.derivedRecords,
    totalSprintRowsCount: stage1.deliverableUniverseCount,
    recipe: safeRecipe,
    activeCompareValues: stage1.activeCompareValues,
    resolvedUnit: stage2.resolvedUnit,
    options: safeOptions,
  })

  const warnings = [...stage1.warnings, ...stage2.warnings]

  const normDimLower = String(stage2.dimensionField || '')
    .trim()
    .toLowerCase()
  const alwaysResolvableFields = new Set([
    '',
    'status',
    'task type',
    'type',
    'assignee',
    'complejidad (drop down)',
    'complejidad',
    'parent name',
    'priority',
    'aprobador mr (users)',
    'sprints',
    'start date',
    'fecha de fin (des) (date)',
    'fecha de fin (des)',
    'date created',
    'date updated',
    'date closed',
    'date done',
    'time logged',
    'time logged rolled up',
  ])

  let isOriginColumnMissing = false
  if (safeRows.length > 0 && normDimLower && !alwaysResolvableFields.has(normDimLower)) {
    const bugDesc = matchBugQualityFieldDescriptor(stage2.dimensionField)
    const hasKeyInAnyRow = safeRows.some((row) => {
      if (!row || typeof row !== 'object') return false
      if (bugDesc) {
        for (const k of Object.keys(row)) {
          if (matchBugQualityFieldDescriptor(k)?.key === bugDesc.key) return true
        }
      }
      return Object.keys(row).some((k) => k.trim().toLowerCase() === normDimLower)
    })
    if (!hasKeyInAnyRow) {
      isOriginColumnMissing = true
    }
  }

  return {
    recipeId: String(safeRecipe.id || 'adhoc-recipe'),
    name: String(safeRecipe.name || 'Métrica Personalizada'),
    description: String(safeRecipe.description || ''),
    targetSection: resolveValidTargetSection(safeRecipe.targetSection),
    dimensionField: stage2.dimensionField,
    secondaryDimensionField: stage2.secondaryDimensionField,
    operation: String(safeRecipe.operation || ''),
    startDateField: String(
      safeRecipe.startDateField ||
        (stage4.unit === UNIT_TYPES.DAYS ? safeRecipe.metricTargetField || '' : '')
    ),
    endDateField: String(safeRecipe.endDateField || ''),
    aggregationType: safeRecipe.aggregationType || AGGREGATION_TYPES.COUNT,
    preferredChartType: stage4.chartSeries.preferredChartType,
    enabledChartTypes: resolveValidEnabledChartTypes(
      safeRecipe.enabledChartTypes,
      stage4.chartSeries.preferredChartType
    ),
    filterCriteria: Array.isArray(safeRecipe.filterCriteria)
      ? safeRecipe.filterCriteria
      : [],
    isPinnedGlobal: Boolean(safeRecipe.isPinnedGlobal),
    isEvaluated: !isOriginColumnMissing,
    missingReason: isOriginColumnMissing
      ? `La columna «${stage2.dimensionField}» aún no existe en el CSV de este Sprint.`
      : '',
    summaryValue: stage4.summaryValue,
    headlineValue: stage4.summaryValue,
    unit: stage4.unit,
    unitType: stage4.unit,
    unitLabel: stage4.unitLabel,
    matchedCount: stage4.matchedClickUpTasks.length,
    matchedRowsCount: stage4.matchedClickUpTasks.length,
    totalUniverseRows: stage1.deliverableUniverseCount,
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
  UNIT_DISPLAY_LABELS,
  FilterResolver,
  RowDerivation,
  MultiDimensionalGrouper,
  AggregationReducer,
  executeCustomMetricRecipe,
  parseDynamicNumericValue,
  inferRecipeResultUnit,
})

export default DynamicMetricPipeline
