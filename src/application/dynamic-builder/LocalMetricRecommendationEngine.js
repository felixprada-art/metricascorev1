/**
 * ============================================================================
 * Motor Inteligente de Recomendaciones: LocalMetricRecommendationEngine.js
 * Capa: Application / Dynamic Builder
 * Descripción:
 *   Asistente analítico determinista de Fase 1 que inspecciona en tiempo real el
 *   catálogo dinámico de columnas (`schemaCatalog`), las filas sanitizadas del CSV
 *   (`prunedRows`), la densidad de fechas, la concentración de estados/desarrolladores
 *   y la aparición de Campos Nuevos (`isNewCustomColumn: true`) para responder en
 *   lenguaje natural técnico y proponer recetas accionables (`suggestedRecipes`).
 *
 *   Diseño Arquitectónico Preparado para Fase 2 (Open/Closed Principle):
 *   - En Fase 1 opera 100% local en memoria sin llamadas externas ni latencia de red.
 *   - Expone la interfaz asíncrona unificada `askAdvisor(userPrompt, sprintContext)`
 *     para que en la Fase 2 se inyecte un proveedor LLM/Agente IA real mediante
 *     `sprintContext.externalAiProvider` sin modificar ni una sola línea de los
 *     componentes Vue del Chat Modal.
 *   - Cada elemento de `suggestedRecipes` incluye un objeto `recipe` validado y
 *     compatible directamente con `CustomMetricRecipe` y `DynamicMetricPipeline`,
 *     listo para cargarse con un clic en los selectores del constructor o renderizarse
 *     al instante en el tablero del Sprint.
 * ============================================================================
 */

import { countBy, orderBy, round } from 'lodash-es'
import {
  AGGREGATION_TYPES,
  CHART_TYPES,
  FILTER_OPERATORS,
  createCustomMetricRecipe,
} from '../../domain/recipes/CustomMetricRecipe.js'
import {
  CLICKUP_ACTIVE_COLUMNS,
  CLICKUP_BASE_COLUMNS,
  EXCLUDED_DOMAIN_COLUMNS,
} from '../../domain/schema/clickupSchemaConstants.js'
import {
  isExcludedDomainColumn,
  parseClickUpDate,
} from '../../domain/schema/dateResolutionPolicy.js'

/**
 * Propiedades sintéticas internas que no deben reportarse como "Campos Nuevos" de ClickUp.
 */
const SYNTHETIC_INTERNAL_KEYS = new Set([
  'clickupUrl',
  'previousStatus',
  'statusChangedOnUpdate',
  'lastReconciledAt',
])

/**
 * Conjuntos en minúsculas del esquema oficial de ClickUp para perfilado rápido de respaldo
 * cuando el invocador no suministra un `schemaCatalog` pre-calculado.
 */
const BASE_COLUMNS_LOWER = new Set(
  CLICKUP_BASE_COLUMNS.map((col) => col.toLowerCase())
)
const ACTIVE_COLUMNS_LOWER = new Set(
  CLICKUP_ACTIVE_COLUMNS.map((col) => col.toLowerCase())
)

/**
 * Categorías semánticas de intención detectadas en la consulta del usuario dentro del Chat.
 */
export const ADVISOR_INTENTS = Object.freeze({
  GENERAL: 'GENERAL',
  STATUS_FLOW: 'STATUS_FLOW',
  DATES_AND_SPEED: 'DATES_AND_SPEED',
  DEVELOPERS_AND_BOTTLENECKS: 'DEVELOPERS_AND_BOTTLENECKS',
  NEW_CUSTOM_FIELDS: 'NEW_CUSTOM_FIELDS',
})

/**
 * Sugerencias rápidas iniciales (chips de prompt) recomendadas para mostrar en el Chat Modal.
 */
export const DEFAULT_ADVISOR_QUICK_PROMPTS = Object.freeze([
  'Recomiéndame qué métricas puedo utilizar',
  '¿Cómo está el flujo de estados y WIP activo?',
  '¿Qué métricas de tiempos y fechas puedo cruzar?',
  '¿Detectaste campos nuevos o cuellos de botella en el equipo?',
])

/**
 * Construye un catálogo liviano de columnas al vuelo a partir de `prunedRows` únicamente
 * cuando `schemaCatalog` no fue suministrado o viene vacío.
 *
 * @param {Array<Object>} prunedRows - Filas sanitizadas del Sprint
 * @returns {Object} Catálogo compatible con la estructura de `DynamicSchemaProfiler`
 */
function buildFallbackSchemaCatalog(prunedRows = []) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []
  const totalRows = safeRows.length
  if (totalRows === 0) return {}

  const columnsMap = new Map()

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue
    for (const key of Object.keys(row)) {
      const cleanKey = key.trim()
      if (
        !cleanKey ||
        isExcludedDomainColumn(cleanKey) ||
        SYNTHETIC_INTERNAL_KEYS.has(cleanKey)
      ) {
        continue
      }
      if (!columnsMap.has(cleanKey)) {
        columnsMap.set(cleanKey, {
          nonEmptyCount: 0,
          numericCount: 0,
          dateCount: 0,
          uniqueSet: new Set(),
        })
      }
    }

    for (const [colName, acc] of columnsMap.entries()) {
      const val = row[colName]
      if (val === null || val === undefined || val === '') continue
      if (Array.isArray(val) && val.length === 0) continue

      const strVal = Array.isArray(val) ? val.join(', ').trim() : String(val).trim()
      if (!strVal) continue

      acc.nonEmptyCount += 1
      acc.uniqueSet.add(strVal)

      const num = Number(strVal.replace(',', '.'))
      if (Number.isFinite(num)) {
        acc.numericCount += 1
      }
      if (( !Number.isFinite(num) || num >= 946_684_800 ) && parseClickUpDate(val)) {
        acc.dateCount += 1
      }
    }
  }

  const fallbackCatalog = {}
  for (const [colName, acc] of columnsMap.entries()) {
    const lower = colName.toLowerCase()
    const isBaseColumn = BASE_COLUMNS_LOWER.has(lower)
    const isActiveBoardColumn = ACTIVE_COLUMNS_LOWER.has(lower)
    const isNewCustomColumn = !isBaseColumn
    const fillRatePercent = Math.round((acc.nonEmptyCount / totalRows) * 100)

    let analyticalType = 'STATUS_AND_CATEGORY'
    if (acc.dateCount > 0 && acc.dateCount >= acc.nonEmptyCount * 0.6) {
      analyticalType = 'DATE'
    } else if (acc.numericCount > 0 && acc.numericCount >= acc.nonEmptyCount * 0.7) {
      analyticalType = 'NUMERIC'
    }

    fallbackCatalog[colName] = {
      columnName: colName,
      uiFieldGroup: isNewCustomColumn ? 'NEW_CUSTOM' : analyticalType,
      analyticalType,
      isActiveBoardColumn,
      isBaseColumn,
      isNewCustomColumn,
      nonEmptyCount: acc.nonEmptyCount,
      fillRatePercent,
      uniqueValues: Array.from(acc.uniqueSet),
      uniqueCount: acc.uniqueSet.size,
    }
  }

  return fallbackCatalog
}

/**
 * Extrae nombres individuales desde un campo de usuario de ClickUp.
 *
 * @param {unknown} rawVal - Valor de `Assignee` o `Aprobador MR (users)`
 * @returns {Array<string>} Nombres limpios
 */
function parseActorsList(rawVal) {
  if (!rawVal) return []
  const list = Array.isArray(rawVal)
    ? rawVal
    : String(rawVal).replace(/[\[\]]/g, '').split(',')

  return list
    .map((item) => String(item ?? '').replace(/["']/g, '').trim())
    .filter(Boolean)
}

/**
 * Detecta la intención principal de la consulta escrita por el usuario en el Chat Modal.
 *
 * @param {string} queryText - Mensaje o pregunta del usuario
 * @returns {string} Una de las constantes `ADVISOR_INTENTS`
 */
export function detectAdvisorQueryIntent(queryText = '') {
  const normalized = String(queryText || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

  if (
    !normalized ||
    normalized.includes('recomiendame') ||
    normalized.includes('que metricas puedo') ||
    normalized.includes('sugerencia') ||
    normalized.includes('empezar')
  ) {
    return ADVISOR_INTENTS.GENERAL
  }

  if (
    normalized.includes('campo nuevo') ||
    normalized.includes('campos nuevos') ||
    normalized.includes('columna') ||
    normalized.includes('custom') ||
    normalized.includes('personalizad') ||
    normalized.includes('nuevo') ||
    normalized.includes('tag') ||
    normalized.includes('etiqueta')
  ) {
    return ADVISOR_INTENTS.NEW_CUSTOM_FIELDS
  }

  if (
    normalized.includes('fecha') ||
    normalized.includes('tiempo') ||
    normalized.includes('velocidad') ||
    normalized.includes('lead time') ||
    normalized.includes('ciclo') ||
    normalized.includes('inicio') ||
    normalized.includes('fin') ||
    normalized.includes('cola') ||
    normalized.includes('retraso')
  ) {
    return ADVISOR_INTENTS.DATES_AND_SPEED
  }

  if (
    normalized.includes('desarrollador') ||
    normalized.includes('dev') ||
    normalized.includes('assignee') ||
    normalized.includes('aprobador') ||
    normalized.includes('mr') ||
    normalized.includes('cuello') ||
    normalized.includes('equipo') ||
    normalized.includes('carga') ||
    normalized.includes('bug') ||
    normalized.includes('error')
  ) {
    return ADVISOR_INTENTS.DEVELOPERS_AND_BOTTLENECKS
  }

  if (
    normalized.includes('estado') ||
    normalized.includes('status') ||
    normalized.includes('en curso') ||
    normalized.includes('en progreso') ||
    normalized.includes('wip') ||
    normalized.includes('qa') ||
    normalized.includes('rechazad') ||
    normalized.includes('flujo')
  ) {
    return ADVISOR_INTENTS.STATUS_FLOW
  }

  return ADVISOR_INTENTS.GENERAL
}

/**
 * ============================================================================
 * 1. Analizador Diagnóstico en Tiempo Real del CSV (`analyzeSprintDataDiagnostics`)
 * ============================================================================
 * Examina el `schemaCatalog` y las `prunedRows` activas para cuantificar:
 *   - Distribución exacta de estados en `'Status'` (`'EN CURSO'`, `'EN PROGRESO'`,
 *     `'EN QA'`, `'RECHAZADO'`, `'APROBADO'`, etc.).
 *   - Presencia y densidad de **Campos Nuevos** (`isNewCustomColumn: true`) y
 *     columnas complementarias relevantes.
 *   - Cobertura de fechas clave (`'Start Date'`, `'Fecha de Fin (DES) (date)'`, `'Date Done'`).
 *   - Concentración de carga y posibles cuellos de botella en `'Assignee'` y `'Aprobador MR (users)'`.
 *
 * @param {Object} schemaCatalog - Catálogo generado por `DynamicSchemaProfiler`
 * @param {Array<Object>} prunedRows - Filas sanitizadas del Sprint activo
 * @returns {Object} Radiografía estadística completa del CSV cargado
 */
export function analyzeSprintDataDiagnostics(schemaCatalog = {}, prunedRows = []) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []
  const totalRows = safeRows.length

  const effectiveCatalog =
    schemaCatalog &&
    typeof schemaCatalog === 'object' &&
    Object.keys(schemaCatalog).length > 0
      ? schemaCatalog
      : buildFallbackSchemaCatalog(safeRows)

  // 1. Conteo detallado de Estados ('Status' #4)
  const rawStatusCounts = countBy(safeRows, (row) => {
    const val = String(row?.['Status'] ?? '').trim()
    return val || 'Sin estado'
  })

  const statusDistribution = orderBy(
    Object.entries(rawStatusCounts).map(([status, count]) => ({
      status,
      statusUpper: status.toUpperCase(),
      count,
      percentage: totalRows > 0 ? round((count / totalRows) * 100, 1) : 0,
    })),
    ['count', 'status'],
    ['desc', 'asc']
  )

  // Identificar estados abiertos activos (ej. 'EN CURSO' vs 'EN PROGRESO')
  const openWipCandidates = statusDistribution.filter((item) => {
    const u = item.statusUpper
    return (
      u.includes('CURSO') ||
      u.includes('PROGRESO') ||
      u.includes('PROGRESS') ||
      u.includes('DESARROLLO') ||
      u.includes('QA') ||
      u.includes('REVISION') ||
      u.includes('REVISIÓN') ||
      u.includes('PENDIENTE')
    )
  })

  const hasEnCurso = statusDistribution.find((s) => s.statusUpper === 'EN CURSO')
  const hasEnProgreso = statusDistribution.find((s) => s.statusUpper === 'EN PROGRESO')
  const rejectedEntry = statusDistribution.find(
    (s) => s.statusUpper.includes('RECHAZAD') || s.statusUpper.includes('DEVUELT')
  )
  const approvedEntry = statusDistribution.find(
    (s) =>
      s.statusUpper.includes('APROBAD') ||
      s.statusUpper === 'DONE' ||
      s.statusUpper.includes('CERRAD')
  )

  // Par recomendado para comparativa directa de estados abiertos
  let primaryComparePair = ['EN CURSO', 'EN PROGRESO']
  if (hasEnCurso && hasEnProgreso) {
    primaryComparePair = [hasEnCurso.status, hasEnProgreso.status]
  } else if (openWipCandidates.length >= 2) {
    primaryComparePair = [openWipCandidates[0].status, openWipCandidates[1].status]
  } else if (statusDistribution.length >= 2) {
    primaryComparePair = [statusDistribution[0].status, statusDistribution[1].status]
  }

  // 2. Tipos de Tarea ('Task Type') y detección de Historias / Bugs
  const rawTaskTypes = countBy(safeRows, (row) => {
    const t = String(row?.['Task Type'] ?? '').trim()
    return t || 'Sin tipo'
  })
  const taskTypeDistribution = orderBy(
    Object.entries(rawTaskTypes).map(([taskType, count]) => ({
      taskType,
      count,
      percentage: totalRows > 0 ? round((count / totalRows) * 100, 1) : 0,
    })),
    ['count'],
    ['desc']
  )

  const storyTypeEntry = taskTypeDistribution.find((item) =>
    item.taskType.toLowerCase().startsWith('historia')
  )
  const bugTypeEntry = taskTypeDistribution.find((item) => {
    const lower = item.taskType.toLowerCase()
    return lower === 'error' || lower === 'bug'
  })

  // 3. Detección de Campos Nuevos (isNewCustomColumn) y Complementarios densos
  const catalogEntries = Object.values(effectiveCatalog).filter(
    (entry) =>
      entry &&
      entry.columnName &&
      !EXCLUDED_DOMAIN_COLUMNS.includes(entry.columnName) &&
      !SYNTHETIC_INTERNAL_KEYS.has(entry.columnName)
  )

  const newCustomColumns = orderBy(
    catalogEntries.filter(
      (entry) => entry.isNewCustomColumn && (entry.fillRatePercent ?? 0) > 0
    ),
    ['fillRatePercent', 'uniqueCount'],
    ['desc', 'desc']
  )

  const denseComplementaryColumns = orderBy(
    catalogEntries.filter(
      (entry) =>
        entry.isBaseColumn &&
        !entry.isActiveBoardColumn &&
        !entry.isIdentifierOrFreeText &&
        (entry.fillRatePercent ?? 0) >= 30
    ),
    ['fillRatePercent'],
    ['desc']
  )

  // 4. Cobertura de Fechas para recomendaciones de velocidad/ciclo
  const startDateStats = effectiveCatalog['Start Date']
  const desEndDateStats =
    effectiveCatalog['Fecha de Fin (DES) (date)'] ||
    effectiveCatalog['Fecha de Fin (DES)']
  const dateDoneStats = effectiveCatalog['Date Done']
  const dateCreatedStats = effectiveCatalog['Date Created']

  const dateCoverage = {
    startDateFillPercent: Number(startDateStats?.fillRatePercent ?? 0),
    desEndDateFillPercent: Number(desEndDateStats?.fillRatePercent ?? 0),
    dateDoneFillPercent: Number(dateDoneStats?.fillRatePercent ?? 0),
    dateCreatedFillPercent: Number(dateCreatedStats?.fillRatePercent ?? 0),
    hasStrongDeliveryDates:
      Number(startDateStats?.fillRatePercent ?? 0) > 0 &&
      (Number(desEndDateStats?.fillRatePercent ?? 0) > 0 ||
        Number(dateDoneStats?.fillRatePercent ?? 0) > 0),
  }

  // 5. Concentración de Carga y Cuellos de Botella (Assignee y Aprobador MR)
  const devCounter = {}
  const mrApproverCounter = {}

  for (const row of safeRows) {
    for (const dev of parseActorsList(row?.['Assignee'])) {
      devCounter[dev] = (devCounter[dev] || 0) + 1
    }
    for (const approver of parseActorsList(row?.['Aprobador MR (users)'])) {
      mrApproverCounter[approver] = (mrApproverCounter[approver] || 0) + 1
    }
  }

  const topDevelopers = orderBy(
    Object.entries(devCounter).map(([name, count]) => ({
      name,
      count,
      sharePercent: totalRows > 0 ? round((count / totalRows) * 100, 1) : 0,
    })),
    ['count'],
    ['desc']
  )

  const topMrApprovers = orderBy(
    Object.entries(mrApproverCounter).map(([name, count]) => ({
      name,
      count,
      sharePercent: totalRows > 0 ? round((count / totalRows) * 100, 1) : 0,
    })),
    ['count'],
    ['desc']
  )

  return {
    totalRows,
    distinctStatusCount: statusDistribution.length,
    statusDistribution,
    primaryComparePair,
    hasExplicitEnCursoVsEnProgreso: Boolean(hasEnCurso && hasEnProgreso),
    rejectedTasksCount: rejectedEntry?.count || 0,
    approvedTasksCount: approvedEntry?.count || 0,
    storyTaskTypeLabel: storyTypeEntry?.taskType || 'Historia de usua',
    storyTasksCount: storyTypeEntry?.count || 0,
    bugTasksCount: bugTypeEntry?.count || 0,
    newCustomColumns,
    denseComplementaryColumns,
    dateCoverage,
    topConcentratedDeveloper: topDevelopers[0] || null,
    topConcentratedMrApprover: topMrApprovers[0] || null,
    activeDevelopersCount: topDevelopers.length,
    activeMrApproversCount: topMrApprovers.length,
  }
}

/**
 * Envuelve y valida los parámetros de una receta sugerida asegurando compatibilidad
 * estricta con `CustomMetricRecipe` y añadiendo metadatos opcionales del pipeline
 * dinámico (`secondaryDimensionField`, `compareValues`, `startDateField`, `endDateField`).
 *
 * @param {Object} rawSpec - Especificación de la receta recomendada
 * @returns {Object} Objeto `recipe` listo para el Constructor Dinámico y `DynamicMetricPipeline`
 */
function buildActionableRecipeObject(rawSpec) {
  const baseValidated = createCustomMetricRecipe({
    id: rawSpec.id,
    name: rawSpec.name,
    description: rawSpec.description || '',
    dimensionField: rawSpec.dimensionField,
    aggregationType: rawSpec.aggregationType || AGGREGATION_TYPES.COUNT,
    metricTargetField: rawSpec.metricTargetField || '',
    filterCriteria: rawSpec.filterCriteria || [],
    preferredChartType: rawSpec.preferredChartType || CHART_TYPES.BAR,
    isPinnedGlobal: Boolean(rawSpec.isPinnedGlobal),
  })

  return Object.freeze({
    ...baseValidated,
    secondaryDimensionField: rawSpec.secondaryDimensionField || '',
    compareValues: Array.isArray(rawSpec.compareValues)
      ? Object.freeze([...rawSpec.compareValues])
      : Object.freeze([]),
    startDateField: rawSpec.startDateField || '',
    endDateField: rawSpec.endDateField || '',
  })
}

/**
 * ============================================================================
 * 2. Generador Conversacional Basado en Datos (`generateDataDrivenRecommendation`)
 * ============================================================================
 * Construye una respuesta de analista ágil para el Chat Modal explicando los hallazgos
 * reales detectados en el CSV actual y entregando una lista priorizada de recetas
 * accionables (`suggestedRecipes`) listas para aplicar con un solo clic.
 *
 * @param {string} [queryText=''] - Consulta escrita o botón pulsado por el usuario
 * @param {Object} [schemaCatalog={}] - Catálogo de columnas perfilado del CSV
 * @param {Array<Object>} [prunedRows=[]] - Filas sanitizadas del Sprint activo
 * @returns {{
 *   intent: string,
 *   message: string,
 *   highlights: Array<string>,
 *   diagnostics: Object,
 *   suggestedRecipes: Array<{
 *     id: string,
 *     category: string,
 *     badgeLabel: string,
 *     title: string,
 *     rationale: string,
 *     actionLabel: string,
 *     recipe: Object
 *   }>,
 *   quickFollowUpPrompts: Array<string>
 * }}
 */
export function generateDataDrivenRecommendation(
  queryText = '',
  schemaCatalog = {},
  prunedRows = []
) {
  const safeRows = Array.isArray(prunedRows) ? prunedRows : []

  if (safeRows.length === 0) {
    return {
      intent: ADVISOR_INTENTS.GENERAL,
      message:
        'Aún no hay filas de ClickUp cargadas en el Sprint activo. Importa un archivo CSV para analizar sus estados, fechas, responsables y campos nuevos en tiempo real.',
      highlights: [],
      diagnostics: analyzeSprintDataDiagnostics(schemaCatalog, []),
      suggestedRecipes: [],
      quickFollowUpPrompts: [...DEFAULT_ADVISOR_QUICK_PROMPTS],
    }
  }

  const intent = detectAdvisorQueryIntent(queryText)
  const diag = analyzeSprintDataDiagnostics(schemaCatalog, safeRows)

  const [stateA, stateB] = diag.primaryComparePair
  const statusPreviewList = diag.statusDistribution
    .slice(0, 4)
    .map((s) => `${s.status} (${s.count})`)
    .join(', ')

  const allCandidates = []

  // --------------------------------------------------------------------------
  // A. Recomendación de Flujo de Estados (WIP Activo)
  // --------------------------------------------------------------------------
  const wipFilterCriteria =
    diag.storyTasksCount > 0
      ? [
          {
            field: 'Task Type',
            operator: FILTER_OPERATORS.EQUALS,
            value: diag.storyTaskTypeLabel,
          },
        ]
      : []

  allCandidates.push({
    id: 'rec-wip-status-comparison',
    category: 'STATUS_FLOW',
    badgeLabel: 'Flujo de Estados (WIP)',
    title: `Comparar ${stateA} vs. ${stateB} en ${
      diag.storyTasksCount > 0 ? 'Historias de Usuario' : 'Tareas del Sprint'
    }`,
    rationale: `He analizado las ${diag.totalRows} tareas del CSV (${diag.distinctStatusCount} estados activos: ${statusPreviewList}) y veo actividad entre estados abiertos. Te recomiendo cruzar \`Task Type (${
      diag.storyTasksCount > 0 ? 'Historia de usuario' : ' General'
    })\` comparando \`Status: ${stateA} vs. ${stateB}\` para medir el trabajo activo real (WIP).`,
    actionLabel: 'Cargar comparativa WIP',
    recipe: buildActionableRecipeObject({
      id: 'recipe-advisor-wip-status',
      name: `WIP: ${stateA} vs ${stateB}`,
      description: `Comparativa directa de flujo entre ${stateA} y ${stateB}.`,
      dimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.COUNT,
      filterCriteria: wipFilterCriteria,
      compareValues: [stateA, stateB],
      preferredChartType: CHART_TYPES.BAR,
      isPinnedGlobal: false,
    }),
  })

  // --------------------------------------------------------------------------
  // B. Recomendación por Tiempos / Fechas (Lead Time por Complejidad o Aprobador MR)
  // --------------------------------------------------------------------------
  const bestEndDateCol =
    diag.dateCoverage.desEndDateFillPercent >= diag.dateCoverage.dateDoneFillPercent
      ? 'Fecha de Fin (DES) (date)'
      : 'Date Done'

  const speedGroupDimension =
    diag.activeMrApproversCount > 1 && intent === ADVISOR_INTENTS.DEVELOPERS_AND_BOTTLENECKS
      ? 'Aprobador MR (users)'
      : 'Complejidad (drop down)'

  allCandidates.push({
    id: 'rec-delivery-speed-dates',
    category: 'TIME_AND_DATES',
    badgeLabel: 'Velocidad y Fechas',
    title: `Velocidad de entrega (${bestEndDateCol}) por ${speedGroupDimension}`,
    rationale: diag.dateCoverage.hasStrongDeliveryDates
      ? `Tienes datos poblados en \`Start Date\` (${diag.dateCoverage.startDateFillPercent}%) y \`${bestEndDateCol}\` (${
          bestEndDateCol === 'Date Done'
            ? diag.dateCoverage.dateDoneFillPercent
            : diag.dateCoverage.desEndDateFillPercent
        }%). Puedes medir la velocidad real de entrega en días agrupada por \`Complejidad\` o por \`Aprobador MR\`.`
      : 'Configura el cruce temporal entre `Start Date` y `Fecha de Fin (DES) (date)` agrupado por `Complejidad (drop down)` para monitorear los días promedio de entrega conforme avancen los cierres.',
    actionLabel: 'Medir velocidad en días',
    recipe: buildActionableRecipeObject({
      id: 'recipe-advisor-speed-complexity',
      name: `Días Promedio de Entrega por ${
        speedGroupDimension === 'Complejidad (drop down)' ? 'Complejidad' : 'Aprobador MR'
      }`,
      description: `Promedio de días entre Start Date y ${bestEndDateCol}.`,
      dimensionField: speedGroupDimension,
      aggregationType: AGGREGATION_TYPES.AVERAGE,
      metricTargetField: '__leadTimeDays',
      startDateField: 'Start Date',
      endDateField: bestEndDateCol,
      preferredChartType: CHART_TYPES.LINE,
      isPinnedGlobal: false,
    }),
  })

  // --------------------------------------------------------------------------
  // C. Recomendaciones Automáticas para Campos Nuevos Detectados en el CSV
  // --------------------------------------------------------------------------
  for (const customCol of diag.newCustomColumns.slice(0, 2)) {
    const isNumericCustom = customCol.analyticalType === 'NUMERIC'
    const crossAxis = isNumericCustom ? 'Assignee' : 'Status'

    allCandidates.push({
      id: `rec-new-custom-${customCol.columnName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      category: 'NEW_CUSTOM_FIELDS',
      badgeLabel: 'Campo Nuevo Detectado',
      title: isNumericCustom
        ? `Sumar campo nuevo "${customCol.columnName}" por ${crossAxis}`
        : `Cruzar campo nuevo "${customCol.columnName}" contra Status`,
      rationale: `Detecté el campo nuevo \`${customCol.columnName}\` en este CSV (${customCol.fillRatePercent}% de completitud, ${customCol.uniqueCount} valores distintos). Te sugiero cruzarlo contra \`Status\` o \`Assignee\` para ver su distribución real en el Sprint.`,
      actionLabel: `Explorar ${customCol.columnName}`,
      recipe: buildActionableRecipeObject({
        id: `recipe-advisor-custom-${customCol.columnName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')}`,
        name: isNumericCustom
          ? `${customCol.columnName} por ${crossAxis}`
          : `Distribución de ${customCol.columnName} vs Status`,
        description: `Análisis automático del campo nuevo '${customCol.columnName}' detectado en el CSV.`,
        dimensionField: isNumericCustom ? crossAxis : customCol.columnName,
        secondaryDimensionField: isNumericCustom ? '' : 'Status',
        aggregationType: isNumericCustom
          ? AGGREGATION_TYPES.SUM
          : AGGREGATION_TYPES.COUNT,
        metricTargetField: isNumericCustom ? customCol.columnName : '',
        preferredChartType: isNumericCustom ? CHART_TYPES.BAR : CHART_TYPES.DOUGHNUT,
        isPinnedGlobal: false,
      }),
    })
  }

  // --------------------------------------------------------------------------
  // D. Recomendación de Concentración de Carga / Cuellos de Botella en Equipo
  // --------------------------------------------------------------------------
  const devHighlightText = diag.topConcentratedDeveloper
    ? `La mayor concentración actual recae en \`${diag.topConcentratedDeveloper.name}\` (${diag.topConcentratedDeveloper.count} tareas, ${diag.topConcentratedDeveloper.sharePercent}% del Sprint).`
    : 'Visualiza cómo se reparte el esfuerzo ponderado entre los responsables asignados.'

  allCandidates.push({
    id: 'rec-developer-weighted-workload',
    category: 'TEAM_AND_QUALITY',
    badgeLabel: 'Carga y Cuellos de Botella',
    title: 'Esfuerzo Ponderado por Desarrollador (Assignee × Status)',
    rationale: `${devHighlightText} Cruzar \`Assignee\` contra \`Status\` ponderando por \`Complejidad (drop down)\` te permitirá balancear cuellos de botella de inmediato.`,
    actionLabel: 'Analizar carga por Dev',
    recipe: buildActionableRecipeObject({
      id: 'recipe-advisor-dev-workload',
      name: 'Carga Ponderada por Desarrollador y Estado',
      description: 'Suma de pesos de complejidad por Assignee desglosado por Status.',
      dimensionField: 'Assignee',
      secondaryDimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.SUM,
      metricTargetField: 'Complejidad (drop down)',
      preferredChartType: CHART_TYPES.BAR,
      isPinnedGlobal: false,
    }),
  })

  // Si existen rechazos o bugs significativos, añadir receta focalizada en calidad
  if (diag.rejectedTasksCount > 0 || diag.bugTasksCount > 0) {
    allCandidates.push({
      id: 'rec-quality-hotspots',
      category: 'TEAM_AND_QUALITY',
      badgeLabel: 'Calidad y Fricción QA',
      title:
        diag.bugTasksCount > 0
          ? `Concentración de Errores (${diag.bugTasksCount} Bugs) por Desarrollador`
          : `Focos de Rechazo (${diag.rejectedTasksCount} devueltas) por Aprobador MR`,
      rationale:
        diag.bugTasksCount > 0
          ? `Se registran ${diag.bugTasksCount} tickets de tipo \`Error\` en el CSV. Agruparlos por \`Assignee\` en gráfico de Torta revela quién absorbe mayor carga correctiva.`
          : `Detecté ${diag.rejectedTasksCount} tareas en estado de rechazo. Agruparlas por \`Aprobador MR (users)\` expone dónde ocurre mayor fricción en revisión.`,
      actionLabel: 'Ver foco de calidad',
      recipe: buildActionableRecipeObject({
        id: 'recipe-advisor-quality-focus',
        name:
          diag.bugTasksCount > 0
            ? 'Distribución de Bugs por Desarrollador'
            : 'Rechazos por Aprobador MR',
        description: 'Foco operativo de incidencias y retrabajo en el Sprint.',
        dimensionField:
          diag.bugTasksCount > 0 ? 'Assignee' : 'Aprobador MR (users)',
        aggregationType: AGGREGATION_TYPES.COUNT,
        filterCriteria:
          diag.bugTasksCount > 0
            ? [{ field: 'Task Type', operator: FILTER_OPERATORS.EQUALS, value: 'Error' }]
            : [{ field: 'Status', operator: FILTER_OPERATORS.CONTAINS, value: 'RECHAZAD' }],
        preferredChartType: CHART_TYPES.DOUGHNUT,
        isPinnedGlobal: false,
      }),
    })
  }

  // Reordenar las recetas sugeridas priorizando la intención específica consultada por el usuario
  const priorityMapByIntent = {
    [ADVISOR_INTENTS.GENERAL]: [
      'STATUS_FLOW',
      'NEW_CUSTOM_FIELDS',
      'TIME_AND_DATES',
      'TEAM_AND_QUALITY',
    ],
    [ADVISOR_INTENTS.STATUS_FLOW]: [
      'STATUS_FLOW',
      'TEAM_AND_QUALITY',
      'NEW_CUSTOM_FIELDS',
      'TIME_AND_DATES',
    ],
    [ADVISOR_INTENTS.DATES_AND_SPEED]: [
      'TIME_AND_DATES',
      'STATUS_FLOW',
      'TEAM_AND_QUALITY',
      'NEW_CUSTOM_FIELDS',
    ],
    [ADVISOR_INTENTS.DEVELOPERS_AND_BOTTLENECKS]: [
      'TEAM_AND_QUALITY',
      'STATUS_FLOW',
      'TIME_AND_DATES',
      'NEW_CUSTOM_FIELDS',
    ],
    [ADVISOR_INTENTS.NEW_CUSTOM_FIELDS]: [
      'NEW_CUSTOM_FIELDS',
      'STATUS_FLOW',
      'TIME_AND_DATES',
      'TEAM_AND_QUALITY',
    ],
  }

  const priorityOrder =
    priorityMapByIntent[intent] || priorityMapByIntent[ADVISOR_INTENTS.GENERAL]

  const suggestedRecipes = [...allCandidates].sort((a, b) => {
    const idxA = priorityOrder.indexOf(a.category)
    const idxB = priorityOrder.indexOf(b.category)
    return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB)
  })

  // Construir puntos destacados basados en el CSV actual
  const highlights = [
    `Volumen analizado: ${diag.totalRows} tareas distribuidas en ${diag.distinctStatusCount} estados (${statusPreviewList}).`,
  ]

  if (diag.newCustomColumns.length > 0) {
    const names = diag.newCustomColumns.map((c) => `\`${c.columnName}\``).join(', ')
    highlights.push(
      `Campos Nuevos detectados en este CSV (${diag.newCustomColumns.length}): ${names}.`
    )
  } else if (diag.denseComplementaryColumns.length > 0) {
    const compNames = diag.denseComplementaryColumns
      .slice(0, 3)
      .map((c) => `\`${c.columnName}\` (${c.fillRatePercent}%)`)
      .join(', ')
    highlights.push(`Campos complementarios con alta densidad: ${compNames}.`)
  }

  if (diag.topConcentratedDeveloper) {
    highlights.push(
      `Mayor concentración de asignación: \`${diag.topConcentratedDeveloper.name}\` con ${diag.topConcentratedDeveloper.count} tareas (${diag.topConcentratedDeveloper.sharePercent}%).`
    )
  }

  if (diag.topConcentratedMrApprover) {
    highlights.push(
      `Revisor MR con mayor cola: \`${diag.topConcentratedMrApprover.name}\` (${diag.topConcentratedMrApprover.count} revisiones).`
    )
  }

  // Redactar mensaje conversacional principal adaptado a la pregunta y a los hallazgos reales
  let leadParagraph = ''
  if (intent === ADVISOR_INTENTS.NEW_CUSTOM_FIELDS) {
    leadParagraph =
      diag.newCustomColumns.length > 0
        ? `Detecté ${
            diag.newCustomColumns.length === 1
              ? `el campo nuevo \`${diag.newCustomColumns[0].columnName}\``
              : `los campos nuevos ${diag.newCustomColumns
                  .map((c) => `\`${c.columnName}\``)
                  .join(', ')}`
          } en este CSV. Te sugiero cruzarlo contra \`Status\` o \`Assignee\` para inspeccionar su distribución real en el Sprint.`
        : `Este archivo CSV mantiene las columnas estándar de ClickUp sin columnas personalizadas inéditas, pero cuenta con campos complementarios densos como ${
            diag.denseComplementaryColumns
              .slice(0, 2)
              .map((c) => `\`${c.columnName}\``)
              .join(' y ') || '`Start Date`'
          } listos para cruzar.`
  } else if (intent === ADVISOR_INTENTS.DATES_AND_SPEED) {
    leadParagraph = diag.dateCoverage.hasStrongDeliveryDates
      ? `Tienes datos consistentes en \`Start Date\` (${diag.dateCoverage.startDateFillPercent}%) y \`${bestEndDateCol}\`. Puedes medir la velocidad real de entrega agrupada por \`Complejidad\` o por \`Aprobador MR\`.`
      : `Analicé la cobertura temporal de las ${diag.totalRows} tareas del CSV. Te dejo configurada la receta de velocidad entre \`Start Date\` y \`${bestEndDateCol}\` agrupada por \`Complejidad\`.`
  } else if (intent === ADVISOR_INTENTS.DEVELOPERS_AND_BOTTLENECKS) {
    leadParagraph = `He auditado la distribución del equipo sobre las ${diag.totalRows} tareas del Sprint. ${devHighlightText} Te recomiendo aplicar el cruce \`Assignee × Status\` ponderado por complejidad.`
  } else if (intent === ADVISOR_INTENTS.STATUS_FLOW) {
    leadParagraph = `He analizado las tareas del CSV y veo actividad entre ${diag.distinctStatusCount} estados (${statusPreviewList}). Te recomiendo cruzar \`Task Type (${
      diag.storyTasksCount > 0 ? 'Historia de usuario' : 'General'
    })\` comparando \`Status: ${stateA} vs. ${stateB}\` para medir el trabajo activo real (WIP).`
  } else {
    // Respuesta integral por defecto ("Recomiéndame qué métricas puedo utilizar")
    const customSnippet =
      diag.newCustomColumns.length > 0
        ? ` Además, detecté el campo nuevo \`${diag.newCustomColumns[0].columnName}\` listo para cruzar contra \`Status\` o \`Assignee\`.`
        : ''
    leadParagraph = `He analizado las ${diag.totalRows} tareas del CSV actual (${diag.distinctStatusCount} estados activos: ${statusPreviewList}). Te recomiendo empezar midiendo el WIP real comparando \`Status: ${stateA} vs. ${stateB}\` y evaluando la velocidad de entrega entre \`Start Date\` y \`${bestEndDateCol}\`.${customSnippet}`
  }

  const message = `${leadParagraph}\n\nSelecciona cualquiera de las siguientes recetas accionables para cargarla en el constructor o pintarla directamente en el Sprint:`

  return {
    intent,
    message,
    highlights,
    diagnostics: diag,
    suggestedRecipes,
    quickFollowUpPrompts: [...DEFAULT_ADVISOR_QUICK_PROMPTS],
  }
}

/**
 * ============================================================================
 * 3. Contrato Asíncrono Unificado Fase 1 / Fase 2 (`askAdvisor`)
 * ============================================================================
 * Interfaz asíncrona consumida por la capa de Presentación / Estado para conversar
 * con el asistente de métricas:
 *   - **Fase 1 (Actual)**: Resuelve instantáneamente mediante el motor analítico
 *     determinista local (`generateDataDrivenRecommendation`) sin llamadas de red.
 *   - **Fase 2 (Preparado)**: Si `sprintContext.externalAiProvider` está configurado
 *     como función asíncrona, delega o enriquece la respuesta con el Agente IA externo
 *     enviando únicamente los metadatos diagnósticos y el catálogo de esquema (sin
 *     exponer innecesariamente filas pesadas), manteniendo intacto el contrato hacia Vue.
 *
 * @param {string} userPrompt - Mensaje escrito o seleccionado por el usuario en el Chat
 * @param {Object} [sprintContext={}] - Contexto activo del Sprint
 * @param {Object} [sprintContext.schemaCatalog] - Catálogo dinámico de columnas del CSV
 * @param {Array<Object>} [sprintContext.prunedRows] - Filas sanitizadas del Sprint activo
 * @param {string} [sprintContext.sprintName] - Nombre del Sprint activo
 * @param {Function} [sprintContext.externalAiProvider] - Adaptador opcional LLM para Fase 2
 * @returns {Promise<Object>} Respuesta conversacional estructurada con `suggestedRecipes`
 */
export async function askAdvisor(userPrompt = '', sprintContext = {}) {
  const schemaCatalog = sprintContext?.schemaCatalog || {}
  const prunedRows = Array.isArray(sprintContext?.prunedRows)
    ? sprintContext.prunedRows
    : Array.isArray(sprintContext?.rows)
      ? sprintContext.rows
      : []

  const localResponse = generateDataDrivenRecommendation(
    userPrompt,
    schemaCatalog,
    prunedRows
  )

  // Punto de extensión limpio para conectar el Agente IA real en la Fase 2 sin tocar la vista
  if (typeof sprintContext?.externalAiProvider === 'function') {
    const aiPayload = {
      userPrompt,
      sprintName: sprintContext?.sprintName || '',
      diagnostics: localResponse.diagnostics,
      baselineSuggestedRecipes: localResponse.suggestedRecipes,
    }
    const externalResult = await sprintContext.externalAiProvider(aiPayload)
    if (externalResult && typeof externalResult === 'object') {
      return {
        ...localResponse,
        ...externalResult,
        engineMode: 'PHASE_2_EXTERNAL_AI',
        respondedAt: new Date().toISOString(),
      }
    }
  }

  return {
    ...localResponse,
    engineMode: 'PHASE_1_LOCAL_DATA_DRIVEN',
    sprintName: sprintContext?.sprintName || '',
    respondedAt: new Date().toISOString(),
  }
}

/**
 * Fachada inmutable del Motor de Recomendación de Métricas EPIC.
 */
export const LocalMetricRecommendationEngine = Object.freeze({
  ADVISOR_INTENTS,
  DEFAULT_ADVISOR_QUICK_PROMPTS,
  detectAdvisorQueryIntent,
  analyzeSprintDataDiagnostics,
  generateDataDrivenRecommendation,
  askAdvisor,
})

export default LocalMetricRecommendationEngine

