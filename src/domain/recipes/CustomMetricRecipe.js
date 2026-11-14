/**
 * ============================================================================
 * Entidad y Fábrica de Dominio: CustomMetricRecipe.js
 * Capa: Domain / Recipes
 * Descripción:
 *   Modela la receta configurable de métrica personalizada (CustomMetricRecipe)
 *   utilizada por el Constructor Dinámico de Métricas.
 *   Permite a líderes y analistas definir cruces multidimensionales, agregaciones
 *   vectorizadas, filtros y preferencias de visualización gráfica (barras, torta o líneas).
 *
 *   Regla de Dominio: Javascript puro sin dependencias de Vue ni librerías externas.
 * ============================================================================
 */

/**
 * Tipos de gráficos admitidos por el motor de visualización reactivo.
 */
export const CHART_TYPES = Object.freeze({
  BAR: 'bar',
  DOUGHNUT: 'doughnut',
  LINE: 'line',
})

/**
 * Tipos de agregación soportados por las recetas analíticas.
 */
export const AGGREGATION_TYPES = Object.freeze({
  COUNT: 'count',
  SUM: 'sum',
  AVERAGE: 'average',
  PERCENTAGE: 'percentage',
})

/**
 * Operadores de filtrado válidos para las reglas de la receta.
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
 * Genera un identificador único seguro para la receta sin depender de librerías externas.
 *
 * @returns {string} Identificador único en formato alfanumérico
 */
function generateRecipeId() {
  const timestamp = Date.now().toString(36)
  const randomPart = Math.random().toString(36).substring(2, 9)
  return `recipe-${timestamp}-${randomPart}`
}

/**
 * Valida la estructura y coherencia de una receta de métrica personalizada.
 *
 * @param {Object} recipe - Receta a validar
 * @returns {{ isValid: boolean, errors: string[] }} Resultado de la validación
 */
export function validateCustomMetricRecipe(recipe) {
  const errors = []

  if (!recipe || typeof recipe !== 'object') {
    return {
      isValid: false,
      errors: ['La receta debe ser un objeto válido no nulo.'],
    }
  }

  // Validación de nombre
  if (!recipe.name || typeof recipe.name !== 'string' || recipe.name.trim() === '') {
    errors.push('El nombre de la métrica personalizada es obligatorio.')
  }

  // Validación de campo de dimensión (agrupación)
  if (!recipe.dimensionField || typeof recipe.dimensionField !== 'string' || recipe.dimensionField.trim() === '') {
    errors.push('El campo de dimensión para la agrupación es obligatorio.')
  }

  // Validación de tipo de agregación
  const validAggregations = Object.values(AGGREGATION_TYPES)
  if (!validAggregations.includes(recipe.aggregationType)) {
    errors.push(
      `Tipo de agregación inválido: '${recipe.aggregationType}'. Debe ser uno de: ${validAggregations.join(', ')}.`
    )
  }

  // Validación de tipo de gráfico preferido
  const validChartTypes = Object.values(CHART_TYPES)
  if (!validChartTypes.includes(recipe.preferredChartType)) {
    errors.push(
      `Tipo de gráfico preferido inválido: '${recipe.preferredChartType}'. Debe ser uno de: ${validChartTypes.join(', ')}.`
    )
  }

  // Validación del flag de anclaje global
  if (typeof recipe.isPinnedGlobal !== 'boolean') {
    errors.push('La propiedad isPinnedGlobal debe ser un booleano (true o false).')
  }

  // Validación de criterios de filtrado
  if (recipe.filterCriteria !== undefined && !Array.isArray(recipe.filterCriteria)) {
    errors.push('Los criterios de filtrado (filterCriteria) deben ser un arreglo.')
  }

  return {
    isValid: errors.length === 0,
    errors,
  }
}

/**
 * Fábrica pura para construir una entidad inmutable de Receta de Métrica Personalizada (CustomMetricRecipe).
 *
 * @param {Object} params - Parámetros de configuración de la receta
 * @param {string} [params.id] - Identificador único de la receta
 * @param {string} params.name - Nombre descriptivo de la métrica (ej. 'Distribución de Bugs por Squad')
 * @param {string} [params.description=''] - Explicación de la intención analítica
 * @param {string} params.dimensionField - Campo de ClickUp usado como eje o agrupación (ej. 'Status', 'Assignee')
 * @param {'count'|'sum'|'average'|'percentage'} [params.aggregationType='count'] - Tipo de agregación
 * @param {string} [params.metricTargetField=''] - Campo numérico para suma o promedio (ej. 'Time Spent')
 * @param {Array<{field: string, operator: string, value: any}>} [params.filterCriteria=[]] - Filtros condicionales
 * @param {'bar'|'doughnut'|'line'} [params.preferredChartType='bar'] - Gráfico por defecto
 * @param {boolean} [params.isPinnedGlobal=false] - Indica si la métrica se fija en el tablero general
 * @param {string} [params.createdAt] - Fecha ISO de creación
 * @param {string} [params.updatedAt] - Fecha ISO de última modificación
 * @returns {Readonly<Object>} Entidad CustomMetricRecipe inmutable y validada
 * @throws {Error} Si algún parámetro obligatorio viola las reglas de dominio
 */
export function createCustomMetricRecipe(params = {}) {
  const validation = validateCustomMetricRecipe(params)
  if (!validation.isValid) {
    throw new Error(`Error en receta de métrica: ${validation.errors.join(' | ')}`)
  }

  const nowIso = new Date().toISOString()

  const recipe = {
    id: params.id && typeof params.id === 'string' && params.id.trim() !== ''
      ? params.id.trim()
      : generateRecipeId(),
    name: String(params.name).trim(),
    description: String(params.description || '').trim(),
    dimensionField: String(params.dimensionField).trim(),
    aggregationType: params.aggregationType || AGGREGATION_TYPES.COUNT,
    metricTargetField: String(params.metricTargetField || '').trim(),
    filterCriteria: Array.isArray(params.filterCriteria)
      ? Object.freeze(
          params.filterCriteria.map((filter) =>
            Object.freeze({
              field: String(filter.field || '').trim(),
              operator: String(filter.operator || FILTER_OPERATORS.EQUALS).trim(),
              value: filter.value,
            })
          )
        )
      : Object.freeze([]),
    preferredChartType: params.preferredChartType || CHART_TYPES.BAR,
    isPinnedGlobal: Boolean(params.isPinnedGlobal),
    createdAt: params.createdAt || nowIso,
    updatedAt: params.updatedAt || nowIso,
  }

  return Object.freeze(recipe)
}

