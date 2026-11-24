/**
 * ============================================================================
 * Entidad y Fábrica de Dominio: CustomMetricRecipe.js
 * Capa: Domain / Recipes
 * Descripción:
 *   Modela, valida y construye de forma inmutable la entidad `CustomMetricRecipe`
 *   utilizada por el Constructor Dinámico de Métricas y los KPIs fijados del
 *   proyecto EPIC.
 *
 *   Soporta:
 *     - `isPinnedGlobal: boolean` (anclaje global persistente entre Sprints).
 *     - `preferredChartType: 'bar' | 'area' | 'doughnut'` (más compatibilidad
 *       transparente con `'line'` para curvas heredadas).
 *     - `unitType: 'percentage' | 'days' | 'count' | 'hours'` (restringiendo
 *       `'hours'` a métricas horarias en `'App Web'`).
 *     - Agrupación 1D/2D (`dimensionField`, `secondaryDimensionField`),
 *       comparativas directas (`compareValues`) y filtros (`filterCriteria`).
 *
 *   Regla Arquitectónica: JavaScript puro (ES Modules), sin dependencias de Vue
 *   ni librerías externas.
 * ============================================================================
 */

import { WEB_EXCLUSIVE_TIME_COLUMNS, isAppWebSquad } from '../schema/clickupSchemaConstants.js'

/**
 * Tipos de visualización gráfica admitidos en recetas personalizadas del Bento Grid y Constructor.
 */
export const CHART_TYPES = Object.freeze({
  BAR: 'bar',
  AREA: 'area',
  DOUGHNUT: 'doughnut',
  LINE: 'line', // Alias preservado por retrocompatibilidad con series lineales Chart.js
})

/**
 * Conjunto canónico de vistas gráficas seleccionables en tarjetas de KPI (uno, varios o todos).
 */
export const ALL_SELECTABLE_CHART_TYPES = Object.freeze([
  CHART_TYPES.DOUGHNUT,
  CHART_TYPES.BAR,
  CHART_TYPES.AREA,
])

/**
 * Normaliza la selección múltiple de gráficos habilitados para un KPI (`1`, `2` o `3` gráficos).
 * Si no se especifica (`undefined`), habilita los 3 por retrocompatibilidad.
 *
 * @param {unknown} rawEnabled
 * @param {string} [fallbackPreferred='doughnut']
 * @returns {Array<'doughnut'|'bar'|'area'>}
 */
export function resolveValidEnabledChartTypes(
  rawEnabled,
  fallbackPreferred = CHART_TYPES.DOUGHNUT
) {
  if (rawEnabled === 'ALL' || rawEnabled === undefined || rawEnabled === null) {
    return [...ALL_SELECTABLE_CHART_TYPES]
  }
  if (Array.isArray(rawEnabled)) {
    const normalizedSet = new Set()
    for (const item of rawEnabled) {
      const clean = String(item || '').trim().toLowerCase()
      const mapped = clean === 'line' ? 'area' : clean === 'pie' ? 'doughnut' : clean
      if (ALL_SELECTABLE_CHART_TYPES.includes(mapped)) {
        normalizedSet.add(mapped)
      }
    }
    if (normalizedSet.size > 0) {
      return ALL_SELECTABLE_CHART_TYPES.filter((t) => normalizedSet.has(t))
    }
  }
  const cleanFallback = String(fallbackPreferred || '').trim().toLowerCase()
  const mappedFallback =
    cleanFallback === 'line'
      ? CHART_TYPES.AREA
      : ALL_SELECTABLE_CHART_TYPES.includes(cleanFallback)
        ? cleanFallback
        : CHART_TYPES.DOUGHNUT
  return [mappedFallback]
}

/**
 * Clave PIN administrativa requerida para eliminar KPIs existentes.
 */
export const KPI_ADMIN_DELETE_PIN = '123456'

/**
 * Claves canónicas de las 4 secciones del Dashboard Bento de KPIs donde se puede pintar un KPI.
 */
export const KPI_DASHBOARD_SECTION_KEYS = Object.freeze({
  SECTION_1: 'section_1',
  SECTION_2: 'section_2',
  SECTION_3: 'section_3',
  SECTION_4: 'section_4',
})

/**
 * Catálogo descriptivo oficial de las 4 secciones del Dashboard de KPIs.
 */
export const KPI_DASHBOARD_SECTIONS = Object.freeze([
  Object.freeze({
    key: KPI_DASHBOARD_SECTION_KEYS.SECTION_1,
    shortLabel: 'Sección 1 · Ejecutivos Generales',
    fullTitle: 'SECCIÓN 1 · INDICADORES EJECUTIVOS GENERALES',
    subtitle: 'Avance general, entregas listas, esperas y salud global del Sprint',
    accentKey: 'cyan',
  }),
  Object.freeze({
    key: KPI_DASHBOARD_SECTION_KEYS.SECTION_2,
    shortLabel: 'Sección 2 · Calidad e Incidencias',
    fullTitle: 'SECCIÓN 2 · CALIDAD, INCIDENCIAS Y BALANCE DE CONSTRUCCIÓN',
    subtitle: 'Resolución de bugs, dificultad, ciclos QA y balance de construcción',
    accentKey: 'lime',
  }),
  Object.freeze({
    key: KPI_DASHBOARD_SECTION_KEYS.SECTION_3,
    shortLabel: 'Sección 3 · Flujo de Etapas',
    fullTitle: 'SECCIÓN 3 · FLUJO DE ETAPAS Y REPARTO DEL SPRINT',
    subtitle: 'Pipeline por estados, cuellos de botella y reparto operativo',
    accentKey: 'sky',
  }),
  Object.freeze({
    key: KPI_DASHBOARD_SECTION_KEYS.SECTION_4,
    shortLabel: 'Sección 4 · Carga por Persona',
    fullTitle: 'SECCIÓN 4 · AVANCE Y CARGA DE TRABAJO POR PERSONA',
    subtitle: 'Rendimiento individual, ritmo del equipo y carga asignada',
    accentKey: 'emerald',
  }),
])

const VALID_SECTION_KEYS_SET = new Set(Object.values(KPI_DASHBOARD_SECTION_KEYS))

/**
 * Normaliza y garantiza una clave de sección válida del Dashboard Bento.
 *
 * @param {unknown} rawSection
 * @returns {'section_1'|'section_2'|'section_3'|'section_4'}
 */
export function resolveValidTargetSection(rawSection) {
  const clean = String(rawSection || '').trim().toLowerCase()
  return VALID_SECTION_KEYS_SET.has(clean)
    ? clean
    : KPI_DASHBOARD_SECTION_KEYS.SECTION_1
}

/**
 * Unidades de medida admitidas para formatear y conmutar el resultado de una receta.
 */
export const UNIT_TYPES = Object.freeze({
  PERCENTAGE: 'percentage',
  DAYS: 'days',
  COUNT: 'count',
  HOURS: 'hours',
})

/**
 * Tipos de agregación matemática soportados por las recetas analíticas.
 */
export const AGGREGATION_TYPES = Object.freeze({
  COUNT: 'count',
  SUM: 'sum',
  AVERAGE: 'average',
  PERCENTAGE: 'percentage',
})

/**
 * Operadores relacionales válidos para criterios de filtrado (`filterCriteria`).
 */
export const FILTER_OPERATORS = Object.freeze({
  EQUALS: 'equals',
  NOT_EQUALS: 'not_equals',
  CONTAINS: 'contains',
  GREATER_THAN: 'greater_than',
  LESS_THAN: 'less_than',
  IN: 'in',
  NOT_IN: 'not_in',
})

/**
 * Genera un identificador único determinista en formato alfanumérico sin librerías externas.
 *
 * @returns {string} Identificador con prefijo `'recipe-'`
 */
function generateRecipeId() {
  const timestamp = Date.now().toString(36)
  const randomPart = Math.random().toString(36).substring(2, 9)
  return `recipe-${timestamp}-${randomPart}`
}

/**
 * Infiere la unidad de medida (`unitType`) adecuada cuando un llamador heredado
 * no la especifica explícitamente al construir la receta.
 *
 * @param {Object} params - Parámetros crudos de la receta
 * @returns {'percentage'|'days'|'count'|'hours'} Unidad inferida
 */
function inferDefaultUnitType(params = {}) {
  if (params.aggregationType === AGGREGATION_TYPES.PERCENTAGE) {
    return UNIT_TYPES.PERCENTAGE
  }

  const targetLower = String(params.metricTargetField || '').trim().toLowerCase()
  if (
    WEB_EXCLUSIVE_TIME_COLUMNS.some((col) => col.toLowerCase() === targetLower) ||
    targetLower.includes('time logged') ||
    targetLower.includes('hours') ||
    targetLower.includes('horas')
  ) {
    return UNIT_TYPES.HOURS
  }

  if (
    targetLower.includes('date') ||
    targetLower.includes('fecha') ||
    targetLower.includes('days') ||
    targetLower.includes('dias') ||
    targetLower.includes('lead time')
  ) {
    return UNIT_TYPES.DAYS
  }

  return UNIT_TYPES.COUNT
}

/**
 * Valida la estructura, tipos y reglas de negocio de una entidad `CustomMetricRecipe`.
 *
 * Reglas validadas:
 *   - `name` y `dimensionField` obligatorios y no vacíos.
 *   - `aggregationType` dentro de `AGGREGATION_TYPES`.
 *   - `preferredChartType` dentro de `'bar' | 'area' | 'doughnut'` (o `'line'` retrocompatible).
 *   - `unitType` (cuando se informa) dentro de `'percentage' | 'days' | 'count' | 'hours'`.
 *   - `isPinnedGlobal` estrictamente booleano (`true` o `false`).
 *   - Bloqueo de `unitType === 'hours'` o campos `Time Logged` si se indica un Squad distinto de `'App Web'`.
 *
 * @param {Object} recipe - Objeto de receta a validar
 * @param {Object} [context={}] - Contexto opcional de validación (`{ squadName, productId }`)
 * @returns {{ isValid: boolean, errors: string[] }} Resultado detallado de la validación
 */
export function validateCustomMetricRecipe(recipe, context = {}) {
  const errors = []

  if (!recipe || typeof recipe !== 'object') {
    return {
      isValid: false,
      errors: ['La receta debe ser un objeto válido no nulo.'],
    }
  }

  if (!recipe.name || typeof recipe.name !== 'string' || recipe.name.trim() === '') {
    errors.push('El nombre de la métrica personalizada es obligatorio.')
  }

  if (
    !recipe.dimensionField ||
    typeof recipe.dimensionField !== 'string' ||
    recipe.dimensionField.trim() === ''
  ) {
    errors.push('El campo de dimensión para la agrupación es obligatorio.')
  }

  const validAggregations = Object.values(AGGREGATION_TYPES)
  if (!validAggregations.includes(recipe.aggregationType)) {
    errors.push(
      `Tipo de agregación inválido: '${recipe.aggregationType}'. Debe ser uno de: ${validAggregations.join(', ')}.`
    )
  }

  const validChartTypes = Object.values(CHART_TYPES)
  if (!validChartTypes.includes(recipe.preferredChartType)) {
    errors.push(
      `Tipo de gráfico preferido inválido: '${recipe.preferredChartType}'. Debe ser uno de: bar, area, doughnut.`
    )
  }

  if (recipe.unitType !== undefined) {
    const validUnits = Object.values(UNIT_TYPES)
    if (!validUnits.includes(recipe.unitType)) {
      errors.push(
        `Tipo de unidad inválido: '${recipe.unitType}'. Debe ser uno de: ${validUnits.join(', ')}.`
      )
    }
  }

  if (typeof recipe.isPinnedGlobal !== 'boolean') {
    errors.push('La propiedad isPinnedGlobal debe ser un booleano (true o false).')
  }

  if (recipe.filterCriteria !== undefined && !Array.isArray(recipe.filterCriteria)) {
    errors.push('Los criterios de filtrado (filterCriteria) deben ser un arreglo.')
  }

  // Regla de aislamiento de horas: prohibido usar 'hours' o 'Time Logged' fuera de App Web
  const hasExplicitSquad = Boolean(
    context && (context.squadName || context.productId || context.squad)
  )
  if (hasExplicitSquad && !isAppWebSquad(context)) {
    const targetField = String(recipe.metricTargetField || '').trim().toLowerCase()
    const usesWebHoursCol = WEB_EXCLUSIVE_TIME_COLUMNS.some(
      (col) => col.toLowerCase() === targetField
    )
    if (recipe.unitType === UNIT_TYPES.HOURS || usesWebHoursCol) {
      errors.push(
        "Las métricas en horas ('hours' / 'Time Logged') están permitidas únicamente en el Squad 'App Web'."
      )
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
  }
}

/**
 * Fábrica pura para construir una entidad inmutable y validada `CustomMetricRecipe`.
 *
 * @param {Object} params - Parámetros de configuración de la receta
 * @param {string} [params.id] - Identificador único opcional
 * @param {string} params.name - Nombre descriptivo de la métrica
 * @param {string} [params.description=''] - Explicación de la intención analítica
 * @param {string} params.dimensionField - Campo principal de agrupación (ej. `'Status'`, `'Assignee'`)
 * @param {string} [params.secondaryDimensionField=''] - Segunda dimensión opcional para cruces 2D
 * @param {'count'|'sum'|'average'|'percentage'} [params.aggregationType='count'] - Función de agregación
 * @param {string} [params.metricTargetField=''] - Campo objetivo numérico o de tiempo
 * @param {string} [params.endDateField=''] - Campo final opcional para deltas entre dos fechas
 * @param {Array<string>} [params.compareValues=[]] - Valores específicos para comparativas directas
 * @param {Array<{field: string, operator: string, value: any}>} [params.filterCriteria=[]] - Reglas de filtro
 * @param {'bar'|'area'|'doughnut'|'line'} [params.preferredChartType='bar'] - Tipo de gráfico preferido
 * @param {'percentage'|'days'|'count'|'hours'} [params.unitType] - Unidad de visualización de la métrica
 * @param {boolean} [params.isPinnedGlobal=false] - Si `true`, fija la métrica globalmente entre Sprints
 * @param {string} [params.createdAt] - Timestamp ISO de creación
 * @param {string} [params.updatedAt] - Timestamp ISO de actualización
 * @param {Object} [context={}] - Contexto opcional de Squad para validar restricción de horas
 * @returns {Readonly<Object>} Entidad `CustomMetricRecipe` congelada (`Object.freeze`)
 * @throws {Error} Si algún parámetro incumple las reglas del validador de Dominio
 */
export function createCustomMetricRecipe(params = {}, context = {}) {
  if (!params || typeof params !== 'object') {
    throw new Error('Error en receta de métrica: La receta debe ser un objeto válido no nulo.')
  }

  const normalizedCandidate = {
    ...params,
    aggregationType: params.aggregationType ?? AGGREGATION_TYPES.COUNT,
    preferredChartType: params.preferredChartType ?? CHART_TYPES.BAR,
    unitType: params.unitType !== undefined ? params.unitType : inferDefaultUnitType(params),
    isPinnedGlobal:
      params.isPinnedGlobal !== undefined ? params.isPinnedGlobal : false,
  }

  const validation = validateCustomMetricRecipe(normalizedCandidate, context)
  if (!validation.isValid) {
    throw new Error(`Error en receta de métrica: ${validation.errors.join(' | ')}`)
  }

  const nowIso = new Date().toISOString()
  const resolvedEnabledCharts = resolveValidEnabledChartTypes(
    params.enabledChartTypes,
    normalizedCandidate.preferredChartType
  )
  const resolvedPreferredChart =
    normalizedCandidate.preferredChartType === CHART_TYPES.LINE ||
    resolvedEnabledCharts.includes(normalizedCandidate.preferredChartType)
      ? normalizedCandidate.preferredChartType
      : resolvedEnabledCharts[0]

  const recipe = {
    id:
      params.id && typeof params.id === 'string' && params.id.trim() !== ''
        ? params.id.trim()
        : generateRecipeId(),
    name: String(params.name).trim(),
    description: String(params.description || '').trim(),
    dimensionField: String(params.dimensionField).trim(),
    secondaryDimensionField: String(params.secondaryDimensionField || '').trim(),
    aggregationType: normalizedCandidate.aggregationType,
    metricTargetField: String(params.metricTargetField || '').trim(),
    startDateField: String(params.startDateField || '').trim(),
    endDateField: String(params.endDateField || '').trim(),
    compareValues: Array.isArray(params.compareValues)
      ? Object.freeze(params.compareValues.map((v) => String(v ?? '').trim()).filter(Boolean))
      : Object.freeze([]),
    filterCriteria: Array.isArray(params.filterCriteria)
      ? Object.freeze(
          params.filterCriteria.map((filter) =>
            Object.freeze({
              field: String(filter?.field || '').trim(),
              operator: String(filter?.operator || FILTER_OPERATORS.EQUALS).trim(),
              value: filter?.value,
            })
          )
        )
      : Object.freeze([]),
    preferredChartType: resolvedPreferredChart,
    enabledChartTypes: Object.freeze(resolvedEnabledCharts),
    unitType: normalizedCandidate.unitType,
    targetSection: resolveValidTargetSection(params.targetSection),
    isPinnedGlobal: normalizedCandidate.isPinnedGlobal,
    createdAt: params.createdAt || nowIso,
    updatedAt: params.updatedAt || nowIso,
  }

  return Object.freeze(recipe)
}
