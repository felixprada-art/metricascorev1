/**
 * ============================================================================
 * Constantes de Esquema de Dominio: clickupSchemaConstants.js
 * Capa: Domain / Schema
 * Descripción:
 *   Define las reglas de negocio inquebrantables y el esquema oficial de 42 columnas
 *   base para exportaciones de ClickUp (10 activas del tablero, 32 complementarias
 *   de auditoría y trazabilidad, y soporte dinámico abierto para columnas personalizadas).
 *   Implementa políticas de exclusión administrativa de campos y categorización visual.
 *
 *   Regla de Dominio: Javascript puro sin dependencias externas.
 * ============================================================================
 */

/**
 * 10 Columnas activas principales del tablero ClickUp.
 * Campos prioritarios para el control del sprint, asignaciones y calidad.
 */
export const CLICKUP_ACTIVE_COLUMNS = Object.freeze([
  'Task Type',
  'Task Name',
  'Status',
  'Assignee',
  'Start Date',
  'tags',
  'Sprints',
  'Aprobador MR (users)',
  'Complejidad (drop down)',
  'Fecha de Fin (DES) (date)',
])

/**
 * 32 Columnas complementarias críticas para auditoría, trazabilidad y reconciliación.
 */
export const CLICKUP_COMPLEMENTARY_COLUMNS = Object.freeze([
  'Task ID',
  'Date Created',
  'Date Created Text',
  'Date Updated',
  'Date Updated Text',
  'Date Closed',
  'Date Closed Text',
  'Date Done',
  'Date Done Text',
  'Date Started',
  'Date Started Text',
  'Created By',
  'Space',
  'Folder',
  'List',
  'Task Description',
  'Priority',
  'Due Date', // Columna #11: excluida administrativamente de cómputos
  'Due Date Text',
  'Start Date Text',
  'Time Estimated',
  'Time Estimated Text',
  'Time Spent',
  'Time Spent Text',
  'Checklists',
  'Comments',
  'Assigned Comments',
  'Parent ID',
  'Archived',
  'Sprint Points',
  'Status Type',
  'Custom ID',
])

/**
 * Esquema base completo oficial de 42 columnas canónicas de ClickUp.
 */
export const CLICKUP_BASE_COLUMNS = Object.freeze([
  ...CLICKUP_ACTIVE_COLUMNS,
  ...CLICKUP_COMPLEMENTARY_COLUMNS,
])

/**
 * Columnas excluidas administrativamente del dominio.
 * Homologación CSV ClickUp: 'Due Date' forma parte de las 12 columnas base homologadas
 * y se conserva íntegramente durante la ingesta y auditoría (aunque 'resolveEffectiveEndDate'
 * prioriza estrictamente 'Fecha de Fin (DES) (date)' y 'Date Done' para ciclos de construcción).
 */
export const EXCLUDED_DOMAIN_COLUMNS = Object.freeze([])

/**
 * Ponderación numérica oficial por defecto para el campo 'Complejidad (drop down)' (#39).
 * Permite cuantificar el esfuerzo y carga técnica cuando no existen Story Points explícitos.
 */
export const DEFAULT_COMPLEXITY_WEIGHTS = Object.freeze({
  Alta: 3,
  Media: 2,
  Baja: 1,
  'Sin especificar': 1,
})

/**
 * Categorías visuales de campos para el Constructor Dinámico de Métricas (FIELD_UI_GROUPS).
 * Agrupa los campos según su semántica para organizar selectores y filtros en la UI.
 */
export const FIELD_UI_GROUPS = Object.freeze({
  DATE_FIELDS: Object.freeze({
    id: 'DATE_FIELDS',
    label: 'Campos de Fecha',
    fields: Object.freeze([
      'Start Date',
      'Fecha de Fin (DES) (date)',
      'Due Date',
      'Date Created',
      'Date Updated',
      'Date Closed',
      'Date Done',
    ]),
  }),
  STATUS_CATEGORY_FIELDS: Object.freeze({
    id: 'STATUS_CATEGORY_FIELDS',
    label: 'Campos de Estado y Categoría',
    fields: Object.freeze([
      'Status',
      'Task Type',
      'Complejidad (drop down)',
      'Sprints',
      'Folder',
      'List',
      'Space',
    ]),
  }),
  NUMERIC_FIELDS: Object.freeze({
    id: 'NUMERIC_FIELDS',
    label: 'Campos Numéricos y Tiempo',
    fields: Object.freeze([
      'Time Estimated',
      'Time Spent',
      'Time Logged',
      'Time Logged Rolled Up',
      'Sprint Points',
      'Complejidad (drop down)',
    ]),
  }),
  USER_FIELDS: Object.freeze({
    id: 'USER_FIELDS',
    label: 'Campos de Usuarios / Responsables',
    fields: Object.freeze(['Assignee', 'Aprobador MR (users)', 'Created By', 'Creado por']),
  }),
  TAG_FIELDS: Object.freeze({
    id: 'TAG_FIELDS',
    label: 'Etiquetas / Squads',
    fields: Object.freeze(['tags']),
  }),
  NEW_CUSTOM_FIELDS: Object.freeze({
    id: 'NEW_CUSTOM_FIELDS',
    label: 'Campos Nuevos Detectados en CSV',
    fields: Object.freeze([]), // Poblado dinámicamente según el CSV procesado
  }),
})

/**
 * Clasifica una columna de ClickUp dentro de los grupos visuales definidos.
 * Si no pertenece a las 42 fijas originales, se clasifica como campo nuevo detectado.
 *
 * @param {string} columnName - Nombre de la columna a evaluar
 * @returns {string} Identificador del grupo UI (DATE_FIELDS, USER_FIELDS, NEW_CUSTOM_FIELDS, etc.)
 */
export function categorizeColumn(columnName) {
  if (!columnName || typeof columnName !== 'string') {
    return FIELD_UI_GROUPS.NEW_CUSTOM_FIELDS.id
  }

  const cleanName = columnName.trim()

  if (FIELD_UI_GROUPS.DATE_FIELDS.fields.includes(cleanName)) {
    return FIELD_UI_GROUPS.DATE_FIELDS.id
  }
  if (FIELD_UI_GROUPS.STATUS_CATEGORY_FIELDS.fields.includes(cleanName)) {
    return FIELD_UI_GROUPS.STATUS_CATEGORY_FIELDS.id
  }
  if (FIELD_UI_GROUPS.NUMERIC_FIELDS.fields.includes(cleanName)) {
    return FIELD_UI_GROUPS.NUMERIC_FIELDS.id
  }
  if (FIELD_UI_GROUPS.USER_FIELDS.fields.includes(cleanName)) {
    return FIELD_UI_GROUPS.USER_FIELDS.id
  }
  if (FIELD_UI_GROUPS.TAG_FIELDS.fields.includes(cleanName)) {
    return FIELD_UI_GROUPS.TAG_FIELDS.id
  }

  // Si no está en las 42 columnas base o es una columna añadida durante el sprint:
  return FIELD_UI_GROUPS.NEW_CUSTOM_FIELDS.id
}

/**
 * Extrae el nombre del Sprint a partir de las filas crudas procesadas desde ClickUp CSV.
 * Estrategia de resolución de dominio:
 *   1. Analiza todas las filas del CSV separando la columna 'Sprints' (#26) por comas y corchetes
 *      para soportar rollovers (ej. "Sprint 7, Sprint 8") y detecta el Sprint objetivo por moda (mayoría).
 *   2. En caso de empate en frecuencia, prioriza el número de sprint más alto.
 *   3. Fallback: Columna 'List' (#21).
 *   4. Fallback: Columna 'Folder' (#20).
 *
 * @param {Array<Object>} rows - Filas parseadas del archivo CSV
 * @returns {string} Nombre detectado del sprint o cadena vacía si no fue hallado
 */
export function extractSprintNameFromClickUpRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return ''
  }

  // 1. Prioridad: Buscar en la columna 'Sprints' analizando frecuencia (moda) y rollovers
  const sprintCounts = new Map()
  const sprintNumbers = new Map()

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const rawVal = row['Sprints'] || row['sprints'] || row['Sprint']
    if (!rawVal) continue

    const cleanStr = String(rawVal).replace(/[\[\]{}]/g, '').trim()
    if (!cleanStr) continue

    const tokens = cleanStr
      .split(/[,;|]/)
      .map((t) => t.trim().replace(/^["']+|["']+$/g, '').trim())
      .filter((t) => Boolean(t) && t.replace(/[-—–_.\s]/g, '') !== '')

    for (const token of tokens) {
      if (!token) continue
      // Extraer número de sprint si existe para desempate (ej. "Sprint 8" -> 8)
      const match = token.match(/\bsprint[-_\s]*0*(\d+)\b/i)
      const num = match ? parseInt(match[1], 10) : -1

      const count = (sprintCounts.get(token) || 0) + 1
      sprintCounts.set(token, count)
      if (num !== -1 && !sprintNumbers.has(token)) {
        sprintNumbers.set(token, num)
      }
    }
  }

  if (sprintCounts.size > 0) {
    // Ordenar por frecuencia descendente; en caso de empate, por número de sprint más alto
    const sorted = Array.from(sprintCounts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) {
        return b[1] - a[1] // Mayor frecuencia primero
      }
      const numA = sprintNumbers.get(a[0]) ?? -1
      const numB = sprintNumbers.get(b[0]) ?? -1
      return numB - numA // En empate, el número de sprint mayor
    })
    return sorted[0][0]
  }

  // 2. Fallback: Buscar en 'List'
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue

    const listVal = row['List'] || row['list']
    if (
      listVal &&
      typeof listVal === 'string' &&
      listVal.trim() !== '' &&
      listVal.replace(/[-—–_.\s]/g, '') !== ''
    ) {
      return listVal.trim()
    }
  }

  // 3. Fallback: Buscar en 'Folder'
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue

    const folderVal = row['Folder'] || row['folder']
    if (
      folderVal &&
      typeof folderVal === 'string' &&
      folderVal.trim() !== '' &&
      folderVal.replace(/[-—–_.\s]/g, '') !== ''
    ) {
      return folderVal.trim()
    }
  }

  return ''
}

/**
 * Valida la integridad estructural de un resultado de parseo CSV.
 * Regla de Dominio: Tolera celdas vacías, datos heterogéneos y columnas nuevas añadidas.
 * Solo rechaza archivos nulos, corruptos o con 0 filas de datos.
 *
 * @param {Object} parsedResult - Objeto devuelto por el motor de parseo CSV
 * @param {Array<Object>} [parsedResult.data] - Filas parseadas
 * @param {Object} [parsedResult.meta] - Metadatos del archivo y campos
 * @returns {{ isValid: boolean, rowCount: number, columns: string[], error: string | null }}
 */
export function validateCsvIntegrity(parsedResult) {
  if (!parsedResult || typeof parsedResult !== 'object') {
    return {
      isValid: false,
      rowCount: 0,
      columns: [],
      error: 'Estructura CSV inválida o nula.',
    }
  }

  const rows = Array.isArray(parsedResult.data) ? parsedResult.data : []
  if (rows.length === 0) {
    return {
      isValid: false,
      rowCount: 0,
      columns: [],
      error: 'El archivo CSV está vacío o no contiene registros válidos.',
    }
  }

  // Extraer las cabeceras detectadas (meta.fields o claves del primer registro)
  const columns = Array.isArray(parsedResult.meta?.fields)
    ? parsedResult.meta.fields.map((col) => String(col).trim())
    : Object.keys(rows[0] || {}).map((col) => String(col).trim())

  if (columns.length === 0) {
    return {
      isValid: false,
      rowCount: rows.length,
      columns: [],
      error: 'No se detectaron cabeceras válidas en el archivo CSV.',
    }
  }

  return {
    isValid: true,
    rowCount: rows.length,
    columns,
    error: null,
  }
}

export {
  FLOW_STAGE_KEYS,
  ORDERED_FLOW_STAGE_KEYS,
  CLICKUP_FLOW_STAGE_CATALOG,
  CLICKUP_STATUS_ALIAS_TO_STAGE,
  TASK_TYPE_KEYS,
  CLICKUP_TASK_TYPE_CATALOG,
  normalizeClickUpVocabularyKey,
  extractRawTaskType,
  resolveClickUpStatusDescriptor,
  isProductionDeliveredStatus,
  hasExitedDevelopmentStatus,
  isWaitingManualQaMoveStatus,
  isQaStageStatus,
  isRejectedStatus,
  isPausedStatus,
  isBacklogStatus,
  isInDevelopmentStatus,
  classifyClickUpTaskType,
  isBugTask,
  isEpicMilestoneTask,
  isContainerEpicTask,
  isUserStoryTask,
  isGeneralTask,
  summarizeRowsByFlowStage,
  summarizeRowsByTaskType,
} from './clickupStatusVocabulary.js'


