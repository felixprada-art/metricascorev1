/**
 * ============================================================================
 * Catálogo Oficial Dual CSV, Diccionario Español y Validador Exacto de Origen:
 * kpiStudioCatalogAndDemo.js
 * Capa: Application / Dynamic Builder
 * Descripción:
 *   Fuente Única de Verdad conectada directamente a `clickupSchemaConstants.js`
 *   y `bugQualityFieldsDictionary.js`:
 *     1. Homologa visualmente TODOS los nombres de campos a Español ejecutivo
 *        (`shortChipLabel` y `label`), conservando intacta por debajo la clave
 *        exacta del motor de ingesta (`key`) para cero riesgo en cálculos.
 *     2. Aplica VALIDACIÓN EXACTA en campos escritos a mano: solo marca como
 *        existente si coincide exactamente con el nombre oficial de la columna
 *        en ClickUp o su nombre exacto del diccionario en español (ej.
 *        `Aprobador MR` SÍ existe, pero `Aprobador` a secas NO existe y lanza
 *        la alerta de crear campo en origen).
 * ============================================================================
 */

import {
  AGGREGATION_TYPES,
  CHART_TYPES,
  FILTER_OPERATORS,
  KPI_DASHBOARD_SECTION_KEYS,
  UNIT_TYPES,
} from '../../domain/recipes/CustomMetricRecipe.js'
import {
  EXTENDED_CANONICAL_COLUMNS,
  HIERARCHY_AND_AUDIT_COLUMNS,
  VISIBLE_BASE_COLUMNS,
  WEB_EXCLUSIVE_TIME_COLUMNS,
} from '../../domain/schema/clickupSchemaConstants.js'
import {
  BUG_QUALITY_CLICKUP_FIELDS,
  CSV_EXPORT_PROFILE_MODES,
  normalizeFlexibleQualityHeader,
} from '../../domain/schema/bugQualityFieldsDictionary.js'

export const CLICKUP_CSV_SCHEMA_MODES = CSV_EXPORT_PROFILE_MODES

export const FIELD_ORIGIN_STATUS = Object.freeze({
  STANDARD_VISIBLE: 'STANDARD_VISIBLE',
  EXTENDED_ALL_COLUMNS: 'EXTENDED_ALL_COLUMNS',
  MISSING_QA_RECOMMENDED: 'MISSING_QA_RECOMMENDED',
  CUSTOM_MANUAL_MISSING: 'CUSTOM_MANUAL_MISSING',
  WEB_EXCLUSIVE: 'WEB_EXCLUSIVE',
})

export const OFFICIAL_VISIBLE_RAW_COLUMNS = Object.freeze([
  ...VISIBLE_BASE_COLUMNS,
  'Parent ID',
  'Parent Name',
  'Parent URL',
])

export const OFFICIAL_ALL_RAW_COLUMNS = Object.freeze(
  Array.from(
    new Set([
      ...OFFICIAL_VISIBLE_RAW_COLUMNS,
      ...HIERARCHY_AND_AUDIT_COLUMNS,
      ...EXTENDED_CANONICAL_COLUMNS,
    ])
  )
)

/**
 * Diccionario Oficial Homologado en Español (1 a 1 con cada columna del motor ClickUp).
 * - `spanishName`: Nombre limpio en español para botones rápidos, chips de filtro y tarjetas.
 * - `dropdownLabel`: Etiqueta descriptiva en español para selectores desplegables.
 */
export const SPANISH_DATA_DICTIONARY_BY_COLUMN = Object.freeze({
  Status: { spanishName: 'Estado', dropdownLabel: 'Estado (Status)' },
  'Task Type': { spanishName: 'Tipo de Tarea', dropdownLabel: 'Tipo de Tarea (Task Type)' },
  'Complejidad (drop down)': {
    spanishName: 'Complejidad',
    dropdownLabel: 'Complejidad (Alta / Media / Baja)',
  },
  Assignee: { spanishName: 'Responsable', dropdownLabel: 'Responsable (Assignee)' },
  'Parent Name': {
    spanishName: 'Historia Padre / Módulo',
    dropdownLabel: 'Historia Padre / Módulo (Parent Name)',
  },
  Priority: { spanishName: 'Prioridad', dropdownLabel: 'Prioridad (Priority)' },
  'Aprobador MR (users)': {
    spanishName: 'Aprobador MR',
    dropdownLabel: 'Aprobador MR (users)',
  },
  Sprints: { spanishName: 'Sprint Asignado', dropdownLabel: 'Sprint Asignado (Sprints)' },
  'Start Date': {
    spanishName: 'Fecha de Inicio',
    dropdownLabel: 'Fecha de Inicio (Start Date)',
  },
  'Fecha de Fin (DES) (date)': {
    spanishName: 'Fecha de Fin (DES)',
    dropdownLabel: 'Fecha de Fin (DES)',
  },
  tags: { spanishName: 'Etiquetas', dropdownLabel: 'Etiquetas (tags)' },
  'Created By': { spanishName: 'Creado por', dropdownLabel: 'Creado por (Created By)' },
  Space: { spanishName: 'Espacio', dropdownLabel: 'Espacio (Space)' },
  Folder: { spanishName: 'Carpeta', dropdownLabel: 'Carpeta (Folder)' },
  List: { spanishName: 'Lista / Tablero', dropdownLabel: 'Lista / Tablero (List)' },
  'Status Type': {
    spanishName: 'Categoría de Estado',
    dropdownLabel: 'Categoría de Estado (Status Type)',
  },
  'Sprint Points': {
    spanishName: 'Puntos de Sprint',
    dropdownLabel: 'Puntos de Sprint (Sprint Points)',
  },
  Checklists: {
    spanishName: 'Listas de Control',
    dropdownLabel: 'Listas de Control (Checklists)',
  },
  Comments: { spanishName: 'Comentarios', dropdownLabel: 'Comentarios (Comments)' },
  'Assigned Comments': {
    spanishName: 'Comentarios Asignados',
    dropdownLabel: 'Comentarios Asignados (Assigned Comments)',
  },
  Archived: { spanishName: 'Archivado', dropdownLabel: 'Archivado (Archived)' },
  'Time Estimated': {
    spanishName: 'Tiempo Estimado',
    dropdownLabel: 'Tiempo Estimado (Time Estimated)',
  },
  'Time Spent': {
    spanishName: 'Tiempo Invertido',
    dropdownLabel: 'Tiempo Invertido (Time Spent)',
  },
  'Custom ID': {
    spanishName: 'ID Personalizado',
    dropdownLabel: 'ID Personalizado (Custom ID)',
  },
  'Date Created': {
    spanishName: 'Fecha de Creación',
    dropdownLabel: 'Fecha de Creación (Date Created)',
  },
  'Date Updated': {
    spanishName: 'Fecha de Actualización',
    dropdownLabel: 'Fecha de Actualización (Date Updated)',
  },
  'Date Closed': {
    spanishName: 'Fecha de Cierre',
    dropdownLabel: 'Fecha de Cierre (Date Closed)',
  },
  'Date Done': {
    spanishName: 'Fecha de Finalización',
    dropdownLabel: 'Fecha de Finalización (Date Done)',
  },
  'Date Started': {
    spanishName: 'Fecha de Arranque',
    dropdownLabel: 'Fecha de Arranque (Date Started)',
  },
  'Time Logged': {
    spanishName: 'Horas Registradas',
    dropdownLabel: 'Horas Registradas (Time Logged · App Web)',
  },
  'ID de Corrección': {
    spanishName: 'ID de Corrección',
    dropdownLabel: 'ID de Corrección',
  },
  'N° de Intervención': {
    spanishName: 'N° de Intervención',
    dropdownLabel: 'N° de Intervención / Reintervención Dev',
  },
  'Fecha de inicio de QA': {
    spanishName: 'Fecha de Inicio de QA',
    dropdownLabel: 'Fecha de Inicio de QA',
  },
  'Fecha fin de cierre del bug de QA': {
    spanishName: 'Fecha Fin Cierre Bug QA',
    dropdownLabel: 'Fecha Fin de Cierre del Bug QA',
  },
  '¿Bug repetitivo?': {
    spanishName: '¿Bug Repetitivo?',
    dropdownLabel: '¿Bug Repetitivo / Reabierto?',
  },
  'Impacto de bloqueo para salida': {
    spanishName: 'Impacto de Bloqueo Salida',
    dropdownLabel: 'Impacto de Bloqueo para Salida',
  },
})

/**
 * Devuelve el nombre homologado en español de cualquier clave de columna del motor.
 */
export function formatSpanishFieldLabel(rawColumnKey) {
  const clean = String(rawColumnKey || '').trim()
  if (!clean) return ''
  if (SPANISH_DATA_DICTIONARY_BY_COLUMN[clean]) {
    return SPANISH_DATA_DICTIONARY_BY_COLUMN[clean].spanishName
  }
  const found = Object.entries(SPANISH_DATA_DICTIONARY_BY_COLUMN).find(
    ([k]) => k.toLowerCase() === clean.toLowerCase()
  )
  return found ? found[1].spanishName : clean
}

/**
 * Mapa de coincidencia EXACTA (1 a 1, sin palabras sueltas ni aproximaciones parciales).
 * Solo acepta el nombre exacto de la columna en ClickUp (con o sin sufijo técnico automático
 * `(users)` / `(drop down)` / `(date)`) o su nombre exacto del diccionario en español.
 * Ejemplo: `'aprobador mr'` -> `'Aprobador MR (users)'` (VÁLIDO), pero `'aprobador'` -> NO EXISTE.
 */
const EXACT_NORMALIZED_NAMES_TO_CANONICAL = Object.freeze({
  status: 'Status',
  estado: 'Status',
  'task type': 'Task Type',
  'tipo de tarea': 'Task Type',
  complejidad: 'Complejidad (drop down)',
  assignee: 'Assignee',
  responsable: 'Assignee',
  'parent name': 'Parent Name',
  'historia padre': 'Parent Name',
  'historia padre / modulo': 'Parent Name',
  priority: 'Priority',
  prioridad: 'Priority',
  'aprobador mr': 'Aprobador MR (users)',
  sprints: 'Sprints',
  'sprint asignado': 'Sprints',
  'start date': 'Start Date',
  'fecha de inicio': 'Start Date',
  'fecha de fin (des)': 'Fecha de Fin (DES) (date)',
  tags: 'tags',
  etiquetas: 'tags',
  'created by': 'Created By',
  'creado por': 'Created By',
  space: 'Space',
  espacio: 'Space',
  folder: 'Folder',
  carpeta: 'Folder',
  list: 'List',
  'lista / tablero': 'List',
  'status type': 'Status Type',
  'categoria de estado': 'Status Type',
  'sprint points': 'Sprint Points',
  'puntos de sprint': 'Sprint Points',
  checklists: 'Checklists',
  'listas de control': 'Checklists',
  comments: 'Comments',
  comentarios: 'Comments',
  'assigned comments': 'Assigned Comments',
  'comentarios asignados': 'Assigned Comments',
  archived: 'Archived',
  archivado: 'Archived',
  'time estimated': 'Time Estimated',
  'tiempo estimado': 'Time Estimated',
  'time spent': 'Time Spent',
  'tiempo invertido': 'Time Spent',
  'custom id': 'Custom ID',
  'id personalizado': 'Custom ID',
  'date created': 'Date Created',
  'fecha de creacion': 'Date Created',
  'date updated': 'Date Updated',
  'fecha de actualizacion': 'Date Updated',
  'date closed': 'Date Closed',
  'fecha de cierre': 'Date Closed',
  'date done': 'Date Done',
  'fecha de finalizacion': 'Date Done',
  'date started': 'Date Started',
  'fecha de arranque': 'Date Started',
  'time logged': 'Time Logged',
  'horas registradas': 'Time Logged',
})

const EXACT_QA_MISSING_NAMES_TO_CANONICAL = Object.freeze({
  'id de correccion': 'ID de Corrección',
  'n° de intervencion': 'N° de Intervención',
  'fecha de inicio de qa': 'Fecha de inicio de QA',
  'fecha fin de cierre del bug de qa': 'Fecha fin de cierre del bug de QA',
  'bug repetitivo': '¿Bug repetitivo?',
  'impacto de bloqueo para salida': 'Impacto de bloqueo para salida',
})

const NON_GROUPABLE_COLUMNS_LOWER = new Set([
  'due date',
  'due date text',
  'task id',
  'task name',
  'task description',
  'parent id',
  'parent url',
  "subtask id's",
  'subtask urls',
  'date created text',
  'date updated text',
  'date closed text',
  'date done text',
  'date started text',
  'start date text',
  'time estimated text',
  'time spent text',
  'time logged rolled up',
])

const DATE_COLUMNS_LOWER = new Set([
  'start date',
  'fecha de fin (des) (date)',
  'date created',
  'date updated',
  'date closed',
  'date done',
  'date started',
  'fecha de inicio de qa',
  'fecha fin de cierre del bug de qa',
])

function buildEngineConnectedCatalog() {
  const items = []
  const seenLower = new Set()

  const pushEntry = (rawKey, originStatus, extra = {}) => {
    const cleanKey = String(rawKey || '').trim()
    const lower = cleanKey.toLowerCase()
    if (!cleanKey || seenLower.has(lower) || NON_GROUPABLE_COLUMNS_LOWER.has(lower)) {
      return
    }
    seenLower.add(lower)
    const dict = SPANISH_DATA_DICTIONARY_BY_COLUMN[cleanKey]
    const isDate = Boolean(extra.isDateField ?? DATE_COLUMNS_LOWER.has(lower))
    items.push(
      Object.freeze({
        key: cleanKey,
        shortChipLabel: dict?.spanishName || cleanKey,
        label: dict?.dropdownLabel || cleanKey,
        originStatus,
        csvMode:
          originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS
            ? CLICKUP_CSV_SCHEMA_MODES.ALL_COLUMNS
            : CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY,
        badgeLabel:
          originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS
            ? 'Todas las columnas'
            : originStatus === FIELD_ORIGIN_STATUS.MISSING_QA_RECOMMENDED
              ? 'Falta campo en origen'
              : originStatus === FIELD_ORIGIN_STATUS.WEB_EXCLUSIVE
                ? 'Exclusivo App Web'
                : 'Solo visibles (15)',
        requiresOriginCreation:
          originStatus === FIELD_ORIGIN_STATUS.MISSING_QA_RECOMMENDED,
        isDateField: isDate,
        isNumericField: cleanKey === 'Sprint Points',
        isWebExclusive: originStatus === FIELD_ORIGIN_STATUS.WEB_EXCLUSIVE,
      })
    )
  }

  const orderedVisible = [
    'Status',
    'Task Type',
    'Complejidad (drop down)',
    'Assignee',
    'Parent Name',
    'Priority',
    'Aprobador MR (users)',
    'Sprints',
    'Start Date',
    'Fecha de Fin (DES) (date)',
    ...OFFICIAL_VISIBLE_RAW_COLUMNS,
  ]
  for (const col of orderedVisible) {
    pushEntry(col, FIELD_ORIGIN_STATUS.STANDARD_VISIBLE)
  }

  const orderedExtended = [
    'tags',
    'Created By',
    'List',
    'Folder',
    'Space',
    'Status Type',
    'Sprint Points',
    'Comments',
    'Checklists',
    'Time Estimated',
    'Time Spent',
    'Archived',
    'Date Created',
    'Date Closed',
    'Date Updated',
    'Date Done',
    'Date Started',
    ...HIERARCHY_AND_AUDIT_COLUMNS,
    ...EXTENDED_CANONICAL_COLUMNS,
  ]
  for (const col of orderedExtended) {
    pushEntry(col, FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS)
  }

  for (const qaField of BUG_QUALITY_CLICKUP_FIELDS) {
    pushEntry(qaField.recommendedClickUpName, FIELD_ORIGIN_STATUS.MISSING_QA_RECOMMENDED, {
      isDateField: qaField.fieldType === 'date',
    })
  }

  for (const webCol of WEB_EXCLUSIVE_TIME_COLUMNS) {
    pushEntry(webCol, FIELD_ORIGIN_STATUS.WEB_EXCLUSIVE)
  }

  return Object.freeze(items)
}

export const STUDIO_CSV_FIELDS_CATALOG = buildEngineConnectedCatalog()

export function getStudioFieldsBySchemaMode(
  schemaMode = CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY,
  { includeWebHours = false, onlyDimensions = false, onlyDates = false } = {}
) {
  return STUDIO_CSV_FIELDS_CATALOG.filter((field) => {
    if (field.isWebExclusive && !includeWebHours) return false
    if (
      schemaMode === CLICKUP_CSV_SCHEMA_MODES.VISIBLE_ONLY &&
      field.originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS
    ) {
      return false
    }
    if (onlyDates) return field.isDateField === true
    if (onlyDimensions) return !field.isWebExclusive
    return true
  })
}

/**
 * Validación EXACTA de campos escritos a mano:
 *   - Solo marca `existsInStandardOrigin: true` si coincide EXACTAMENTE con el nombre
 *     oficial de la columna en ClickUp (con o sin sufijo `(users)`/`(drop down)`/`(date)`)
 *     o con su nombre exacto del Diccionario de Datos en español.
 *   - Si escribe una palabra incompleta o distinta (ej. `'Aprobador'` en vez de
 *     `'Aprobador MR'`), devuelve `existsInStandardOrigin: false` indicando crear la
 *     columna en ClickUp (y si detecta un nombre parecido en el diccionario, lo sugiere!).
 */
export function inspectFieldOriginStatus(rawFieldName) {
  const clean = String(rawFieldName || '').trim()
  if (!clean) {
    return {
      rawInput: '',
      fieldName: '',
      wasHomologated: false,
      existsInStandardOrigin: true,
      isExcludedForbidden: false,
      originStatus: FIELD_ORIGIN_STATUS.STANDARD_VISIBLE,
      badgeText: '',
      csvSourceHint: '',
      alertMessage: '',
    }
  }

  const flexNorm = normalizeFlexibleQualityHeader(clean)

  if (flexNorm === 'due date' || flexNorm === 'fecha de vencimiento') {
    return {
      rawInput: clean,
      fieldName: clean,
      wasHomologated: false,
      existsInStandardOrigin: false,
      isExcludedForbidden: true,
      originStatus: FIELD_ORIGIN_STATUS.CUSTOM_MANUAL_MISSING,
      badgeText: 'Campo excluido por regla de negocio',
      csvSourceHint: 'Excluido',
      alertMessage:
        '«Due Date» está excluida por regla del negocio. Usa «Fecha de Inicio» o «Fecha de Fin (DES)».',
    }
  }

  // 1. Coincidencia EXACTA contra el diccionario oficial o clave cruda de ClickUp
  const exactCanonicalKey = EXACT_NORMALIZED_NAMES_TO_CANONICAL[flexNorm] || ''
  const exactCatalogMatch = STUDIO_CSV_FIELDS_CATALOG.find(
    (f) =>
      !f.requiresOriginCreation &&
      (f.key.toLowerCase() === clean.toLowerCase() ||
        (exactCanonicalKey && f.key === exactCanonicalKey) ||
        normalizeFlexibleQualityHeader(f.key) === flexNorm)
  )

  if (exactCatalogMatch) {
    const spanishLabel = formatSpanishFieldLabel(exactCatalogMatch.key)
    const wasHomologated = exactCatalogMatch.key.toLowerCase() !== clean.toLowerCase()
    const csvSourceHint =
      exactCatalogMatch.originStatus === FIELD_ORIGIN_STATUS.EXTENDED_ALL_COLUMNS
        ? 'Disponible en CSV: Todas las columnas'
        : exactCatalogMatch.originStatus === FIELD_ORIGIN_STATUS.WEB_EXCLUSIVE
          ? 'Exclusivo de App Web (Time Logged)'
          : 'Disponible en CSV: Solo columnas visibles y Todas las columnas'

    return {
      rawInput: clean,
      fieldName: exactCatalogMatch.key,
      wasHomologated,
      existsInStandardOrigin: true,
      isExcludedForbidden: false,
      originStatus: exactCatalogMatch.originStatus,
      badgeText: '✔ Existe en origen ClickUp',
      csvSourceHint,
      alertMessage: `Coincidencia exacta con el campo oficial «${spanishLabel}» (columna ClickUp: «${exactCatalogMatch.key}» · ${csvSourceHint}).`,
    }
  }

  // 2. Coincidencia EXACTA contra los 6 campos QA recomendados (Falta campo en origen)
  const exactQaKey = EXACT_QA_MISSING_NAMES_TO_CANONICAL[flexNorm] || ''
  const qaCatalogMatch = STUDIO_CSV_FIELDS_CATALOG.find(
    (f) =>
      f.requiresOriginCreation &&
      (f.key.toLowerCase() === clean.toLowerCase() ||
        (exactQaKey && f.key === exactQaKey) ||
        normalizeFlexibleQualityHeader(f.key) === flexNorm)
  )

  if (qaCatalogMatch) {
    return {
      rawInput: clean,
      fieldName: qaCatalogMatch.key,
      wasHomologated: qaCatalogMatch.key.toLowerCase() !== clean.toLowerCase(),
      existsInStandardOrigin: false,
      isExcludedForbidden: false,
      originStatus: FIELD_ORIGIN_STATUS.MISSING_QA_RECOMMENDED,
      badgeText: 'Falta campo en origen',
      csvSourceHint: 'Crear columna en tablero ClickUp',
      alertMessage: `La columna «${qaCatalogMatch.key}» aún no existe por defecto en ClickUp. Debes crearla con ese nombre exacto en el tablero para que venga en el CSV.`,
    }
  }

  // 3. NO existe coincidencia exacta -> Advertir (y si hay un campo parecido como 'Aprobador MR' cuando escribió 'Aprobador', aclararlo!)
  const similarExisting =
    flexNorm.length >= 3
      ? STUDIO_CSV_FIELDS_CATALOG.find(
          (f) =>
            !f.requiresOriginCreation &&
            (normalizeFlexibleQualityHeader(f.key).includes(flexNorm) ||
              normalizeFlexibleQualityHeader(f.shortChipLabel).includes(flexNorm))
        )
      : null

  const suggestionNote = similarExisting
    ? ` (Nota: en ClickUp el campo oficial se llama «${similarExisting.shortChipLabel}» / «${similarExisting.key}»).`
    : '.'

  return {
    rawInput: clean,
    fieldName: clean,
    wasHomologated: false,
    existsInStandardOrigin: false,
    isExcludedForbidden: false,
    originStatus: FIELD_ORIGIN_STATUS.CUSTOM_MANUAL_MISSING,
    badgeText: 'No existe en origen · Crear en CSV',
    csvSourceHint: 'Crear columna nueva en ClickUp',
    alertMessage: `El campo «${clean}» NO existe en el origen ClickUp actual${suggestionNote} Si deseas crear un campo nuevo llamado «${clean}», agrégala en ClickUp; mientras tanto el KPI mostrará «Falta campo en origen».`,
  }
}

export const STUDIO_DEMO_ROWS = Object.freeze([
  {
    'Task ID': 'demo-101',
    'Task Name': 'HU-101 · Liquidación instantánea de billetera',
    Status: 'aprobado',
    'Task Type': 'Historia de Usuario',
    agileTaskType: 'Historia de Usuario',
    'Complejidad (drop down)': 'Alta',
    Assignee: '[Carlos Ruiz]',
    primaryAssignee: 'Carlos Ruiz',
    'Parent Name': 'Módulo Transferencias',
    moduleName: 'Módulo Transferencias',
    Priority: 'High',
    'Aprobador MR (users)': '[Ana Torres]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-01',
    'Fecha de Fin (DES) (date)': '2026-11-06',
    'Date Started': '2026-11-01',
    'Date Created': '2026-10-30',
    'Date Updated': '2026-11-06',
    'Date Closed': '2026-11-06',
    'Date Done': '2026-11-06',
    tags: '[pagos, core]',
    'Created By': 'Product Owner',
    Space: 'EPIC Producto',
    Folder: 'Ingeniería Backend',
    List: 'Backend Core',
    'Status Type': 'closed',
    'Sprint Points': '8',
    Comments: 'Con comentarios (4)',
    Checklists: 'Completa (3/3)',
    'Assigned Comments': 'Sin pendientes (0)',
    'Time Estimated': '16h',
    'Time Spent': '14h',
    Archived: 'Activa',
    'Custom ID': 'EPIC-101',
    'Time Logged': '8h 30m',
    effectiveTimeLoggedMinutes: 510,
  },
  {
    'Task ID': 'demo-102',
    'Task Name': 'HU-102 · Validación biométrica nivel 2',
    Status: 'aprobado',
    'Task Type': 'Historia de Usuario',
    agileTaskType: 'Historia de Usuario',
    'Complejidad (drop down)': 'Alta',
    Assignee: '[María Gómez]',
    primaryAssignee: 'María Gómez',
    'Parent Name': 'Módulo Seguridad KYC',
    moduleName: 'Módulo Seguridad KYC',
    Priority: 'Urgent',
    'Aprobador MR (users)': '[Ana Torres]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-02',
    'Fecha de Fin (DES) (date)': '2026-11-07',
    'Date Started': '2026-11-02',
    'Date Created': '2026-11-01',
    'Date Updated': '2026-11-07',
    'Date Closed': '2026-11-07',
    'Date Done': '2026-11-07',
    tags: '[kyc, seguridad]',
    'Created By': 'Product Owner',
    Space: 'EPIC Producto',
    Folder: 'Canales Digitales',
    List: 'App Móvil',
    'Status Type': 'closed',
    'Sprint Points': '8',
    Comments: 'Con comentarios (2)',
    Checklists: 'Completa (4/4)',
    'Assigned Comments': 'Sin pendientes (0)',
    'Time Estimated': '16h',
    'Time Spent': '15h',
    Archived: 'Activa',
    'Custom ID': 'EPIC-102',
    'Time Logged': '9h 00m',
    effectiveTimeLoggedMinutes: 540,
  },
  {
    'Task ID': 'demo-103',
    'Task Name': 'HU-103 · Notificaciones push de abono recibido',
    Status: 'listo para qa',
    'Task Type': 'Historia de Usuario',
    agileTaskType: 'Historia de Usuario',
    'Complejidad (drop down)': 'Media',
    Assignee: '[Diego Vargas]',
    primaryAssignee: 'Diego Vargas',
    'Parent Name': 'Módulo Notificaciones',
    moduleName: 'Módulo Notificaciones',
    Priority: 'Normal',
    'Aprobador MR (users)': '[Carlos Ruiz]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-03',
    'Fecha de Fin (DES) (date)': '2026-11-06',
    'Date Started': '2026-11-03',
    'Date Created': '2026-11-02',
    'Date Updated': '2026-11-06',
    'Date Closed': '',
    'Date Done': '',
    tags: '[notificaciones, mobile]',
    'Created By': 'Product Owner',
    Space: 'EPIC Producto',
    Folder: 'Canales Digitales',
    List: 'App Móvil',
    'Status Type': 'custom',
    'Sprint Points': '5',
    Comments: 'Sin comentarios',
    Checklists: 'En curso (2/3)',
    'Assigned Comments': 'Con asignados (1)',
    'Time Estimated': '10h',
    'Time Spent': '8h',
    Archived: 'Activa',
    'Custom ID': 'EPIC-103',
    'Time Logged': '5h 30m',
    effectiveTimeLoggedMinutes: 330,
  },
  {
    'Task ID': 'demo-104',
    'Task Name': 'Tarea · Optimización de índices en conciliación',
    Status: 'aprobado',
    'Task Type': 'Tarea Técnica',
    agileTaskType: 'Tarea Técnica',
    'Complejidad (drop down)': 'Media',
    Assignee: '[Carlos Ruiz]',
    primaryAssignee: 'Carlos Ruiz',
    'Parent Name': 'Módulo Transferencias',
    moduleName: 'Módulo Transferencias',
    Priority: 'High',
    'Aprobador MR (users)': '[Ana Torres]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-02',
    'Fecha de Fin (DES) (date)': '2026-11-04',
    'Date Started': '2026-11-02',
    'Date Created': '2026-11-01',
    'Date Updated': '2026-11-04',
    'Date Closed': '2026-11-04',
    'Date Done': '2026-11-04',
    tags: '[performance, db]',
    'Created By': 'Tech Lead',
    Space: 'EPIC Ingeniería',
    Folder: 'Ingeniería Backend',
    List: 'Backend Core',
    'Status Type': 'closed',
    'Sprint Points': '5',
    Comments: 'Con comentarios (1)',
    Checklists: 'Sin checklist',
    'Assigned Comments': 'Sin pendientes (0)',
    'Time Estimated': '8h',
    'Time Spent': '7h',
    Archived: 'Activa',
    'Custom ID': 'EPIC-104',
    'Time Logged': '4h 00m',
    effectiveTimeLoggedMinutes: 240,
  },
  {
    'Task ID': 'demo-105',
    'Task Name': 'Tarea · Integración SDK antifraude v3',
    Status: 'pr aprobado',
    'Task Type': 'Tarea Técnica',
    agileTaskType: 'Tarea Técnica',
    'Complejidad (drop down)': 'Alta',
    Assignee: '[Laura Méndez]',
    primaryAssignee: 'Laura Méndez',
    'Parent Name': 'Módulo Seguridad KYC',
    moduleName: 'Módulo Seguridad KYC',
    Priority: 'High',
    'Aprobador MR (users)': '[Carlos Ruiz]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-04',
    'Fecha de Fin (DES) (date)': '2026-11-08',
    'Date Started': '2026-11-04',
    'Date Created': '2026-11-03',
    'Date Updated': '2026-11-08',
    'Date Closed': '',
    'Date Done': '',
    tags: '[seguridad, api]',
    'Created By': 'Tech Lead',
    Space: 'EPIC Ingeniería',
    Folder: 'Ingeniería Backend',
    List: 'Backend Core',
    'Status Type': 'custom',
    'Sprint Points': '8',
    Comments: 'Con comentarios (3)',
    Checklists: 'En curso (1/2)',
    'Assigned Comments': 'Con asignados (2)',
    'Time Estimated': '12h',
    'Time Spent': '11h',
    Archived: 'Activa',
    'Custom ID': 'EPIC-105',
    'Time Logged': '6h 30m',
    effectiveTimeLoggedMinutes: 390,
  },
  {
    'Task ID': 'demo-106',
    'Task Name': 'Tarea · Refactor de caché de tasas cambiarias',
    Status: 'en progreso',
    'Task Type': 'Tarea Técnica',
    agileTaskType: 'Tarea Técnica',
    'Complejidad (drop down)': 'Baja',
    Assignee: '[Diego Vargas]',
    primaryAssignee: 'Diego Vargas',
    'Parent Name': 'Módulo Divisas',
    moduleName: 'Módulo Divisas',
    Priority: 'Normal',
    'Aprobador MR (users)': '',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-06',
    'Fecha de Fin (DES) (date)': '2026-11-08',
    'Date Started': '2026-11-06',
    'Date Created': '2026-11-05',
    'Date Updated': '2026-11-08',
    'Date Closed': '',
    'Date Done': '',
    tags: '[divisas, cache]',
    'Created By': 'Tech Lead',
    Space: 'EPIC Ingeniería',
    Folder: 'Pagos y Tesorería',
    List: 'Pasarela Pagos',
    'Status Type': 'active',
    'Sprint Points': '3',
    Comments: 'Sin comentarios',
    Checklists: 'Sin checklist',
    'Assigned Comments': 'Sin pendientes (0)',
    'Time Estimated': '6h',
    'Time Spent': '4h',
    Archived: 'Activa',
    'Custom ID': 'EPIC-106',
    'Time Logged': '3h 00m',
    effectiveTimeLoggedMinutes: 180,
  },
  {
    'Task ID': 'demo-107',
    'Task Name': 'HU-104 · Descarga de extracto mensual en PDF',
    Status: 'en revision',
    'Task Type': 'Historia de Usuario',
    agileTaskType: 'Historia de Usuario',
    'Complejidad (drop down)': 'Baja',
    Assignee: '[Laura Méndez]',
    primaryAssignee: 'Laura Méndez',
    'Parent Name': 'Módulo Reportes',
    moduleName: 'Módulo Reportes',
    Priority: 'Low',
    'Aprobador MR (users)': '[Ana Torres]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-05',
    'Fecha de Fin (DES) (date)': '2026-11-07',
    'Date Started': '2026-11-05',
    'Date Created': '2026-11-04',
    'Date Updated': '2026-11-07',
    'Date Closed': '',
    'Date Done': '',
    tags: '[reportes, ui]',
    'Created By': 'Product Owner',
    Space: 'EPIC Producto',
    Folder: 'Canales Digitales',
    List: 'App Web',
    'Status Type': 'custom',
    'Sprint Points': '3',
    Comments: 'Con comentarios (1)',
    Checklists: 'Completa (2/2)',
    'Assigned Comments': 'Sin pendientes (0)',
    'Time Estimated': '6h',
    'Time Spent': '5h',
    Archived: 'Activa',
    'Custom ID': 'EPIC-107',
    'Time Logged': '4h 30m',
    effectiveTimeLoggedMinutes: 270,
  },
  {
    'Task ID': 'demo-108',
    'Task Name': 'HU-105 · Configuración de límites diarios por usuario',
    Status: 'por hacer',
    'Task Type': 'Historia de Usuario',
    agileTaskType: 'Historia de Usuario',
    'Complejidad (drop down)': 'Media',
    Assignee: '[Sofía Paredes]',
    primaryAssignee: 'Sofía Paredes',
    'Parent Name': 'Módulo Seguridad KYC',
    moduleName: 'Módulo Seguridad KYC',
    Priority: 'Normal',
    'Aprobador MR (users)': '',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-08',
    'Fecha de Fin (DES) (date)': '2026-11-11',
    'Date Started': '2026-11-08',
    'Date Created': '2026-11-05',
    'Date Updated': '2026-11-08',
    'Date Closed': '',
    'Date Done': '',
    tags: '[limites, seguridad]',
    'Created By': 'Product Owner',
    Space: 'EPIC Producto',
    Folder: 'Canales Digitales',
    List: 'App Web',
    'Status Type': 'open',
    'Sprint Points': '5',
    Comments: 'Sin comentarios',
    Checklists: 'Pendiente (0/3)',
    'Assigned Comments': 'Con asignados (1)',
    'Time Estimated': '8h',
    'Time Spent': '2h',
    Archived: 'Activa',
    'Custom ID': 'EPIC-108',
    'Time Logged': '1h 30m',
    effectiveTimeLoggedMinutes: 90,
  },
  {
    'Task ID': 'demo-bug-01',
    'Task Name': 'Bug · Redondeo incorrecto en comisión interbancaria ACH',
    Status: 'aprobado',
    'Task Type': 'Bug / Error',
    agileTaskType: 'Bug / Error',
    'Complejidad (drop down)': 'Alta',
    Assignee: '[Carlos Ruiz]',
    primaryAssignee: 'Carlos Ruiz',
    'Parent Name': 'Módulo Transferencias',
    moduleName: 'Módulo Transferencias',
    Priority: 'Urgent',
    'Aprobador MR (users)': '[Ana Torres]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-02',
    'Fecha de Fin (DES) (date)': '2026-11-04',
    'Fecha de inicio de QA': '2026-11-04',
    'Fecha fin de cierre del bug de QA': '2026-11-05',
    'ID de Corrección': 'FIX-401',
    'N° de Intervención': '1ra intervención',
    '¿Bug repetitivo?': 'No',
    'Impacto de bloqueo para salida': 'Regla de negocio bloqueante',
    'Date Started': '2026-11-02',
    'Date Created': '2026-11-02',
    'Date Updated': '2026-11-05',
    'Date Closed': '2026-11-05',
    'Date Done': '2026-11-05',
    tags: '[bug-qa, pagos]',
    'Created By': 'QA Lead',
    Space: 'EPIC Ingeniería',
    Folder: 'Pagos y Tesorería',
    List: 'Pasarela Pagos',
    'Status Type': 'closed',
    'Sprint Points': '5',
    Comments: 'Con comentarios (5)',
    Checklists: 'Completa (2/2)',
    'Assigned Comments': 'Sin pendientes (0)',
    'Time Estimated': '6h',
    'Time Spent': '5h',
    Archived: 'Activa',
    'Custom ID': 'BUG-401',
    'Time Logged': '3h 30m',
    effectiveTimeLoggedMinutes: 210,
  },
  {
    'Task ID': 'demo-bug-02',
    'Task Name': 'Bug · Pantalla en blanco al actualizar correo en Perfil',
    Status: 'listo para qa',
    'Task Type': 'Bug / Error',
    agileTaskType: 'Bug / Error',
    'Complejidad (drop down)': 'Media',
    Assignee: '[María Gómez]',
    primaryAssignee: 'María Gómez',
    'Parent Name': 'Módulo Seguridad KYC',
    moduleName: 'Módulo Seguridad KYC',
    Priority: 'High',
    'Aprobador MR (users)': '[Carlos Ruiz]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-03',
    'Fecha de Fin (DES) (date)': '2026-11-06',
    'Fecha de inicio de QA': '2026-11-06',
    'Fecha fin de cierre del bug de QA': '2026-11-08',
    'ID de Corrección': 'FIX-402',
    'N° de Intervención': '2da reintervención',
    '¿Bug repetitivo?': 'Sí',
    'Impacto de bloqueo para salida': 'Flujo bloqueante',
    'Date Started': '2026-11-03',
    'Date Created': '2026-11-03',
    'Date Updated': '2026-11-08',
    'Date Closed': '',
    'Date Done': '',
    tags: '[bug-qa, kyc]',
    'Created By': 'QA Lead',
    Space: 'EPIC Producto',
    Folder: 'Canales Digitales',
    List: 'App Móvil',
    'Status Type': 'custom',
    'Sprint Points': '3',
    Comments: 'Con comentarios (3)',
    Checklists: 'En curso (1/2)',
    'Assigned Comments': 'Con asignados (1)',
    'Time Estimated': '5h',
    'Time Spent': '6h',
    Archived: 'Activa',
    'Custom ID': 'BUG-402',
    'Time Logged': '4h 00m',
    effectiveTimeLoggedMinutes: 240,
  },
  {
    'Task ID': 'demo-bug-03',
    'Task Name': 'Bug · Timeout en validación de documento extranjero',
    Status: 'en progreso',
    'Task Type': 'Bug / Error',
    agileTaskType: 'Bug / Error',
    'Complejidad (drop down)': 'Alta',
    Assignee: '[Laura Méndez]',
    primaryAssignee: 'Laura Méndez',
    'Parent Name': 'Módulo Seguridad KYC',
    moduleName: 'Módulo Seguridad KYC',
    Priority: 'Urgent',
    'Aprobador MR (users)': '',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-05',
    'Fecha de Fin (DES) (date)': '2026-11-09',
    'Fecha de inicio de QA': '2026-11-09',
    'Fecha fin de cierre del bug de QA': '2026-11-11',
    'ID de Corrección': 'FIX-403',
    'N° de Intervención': '2da reintervención',
    '¿Bug repetitivo?': 'Sí',
    'Impacto de bloqueo para salida': 'Funcionalidad bloqueante',
    'Date Started': '2026-11-05',
    'Date Created': '2026-11-05',
    'Date Updated': '2026-11-09',
    'Date Closed': '',
    'Date Done': '',
    tags: '[bug-qa, seguridad]',
    'Created By': 'Soporte Nivel 2',
    Space: 'EPIC Ingeniería',
    Folder: 'Ingeniería Backend',
    List: 'Backend Core',
    'Status Type': 'active',
    'Sprint Points': '8',
    Comments: 'Con comentarios (6)',
    Checklists: 'Pendiente (0/2)',
    'Assigned Comments': 'Con asignados (3)',
    'Time Estimated': '8h',
    'Time Spent': '9h',
    Archived: 'Activa',
    'Custom ID': 'BUG-403',
    'Time Logged': '5h 00m',
    effectiveTimeLoggedMinutes: 300,
  },
  {
    'Task ID': 'demo-bug-04',
    'Task Name': 'Bug · Desalineación menor de ícono en recibo compartido',
    Status: 'aprobado',
    'Task Type': 'Bug / Error',
    agileTaskType: 'Bug / Error',
    'Complejidad (drop down)': 'Baja',
    Assignee: '[Sofía Paredes]',
    primaryAssignee: 'Sofía Paredes',
    'Parent Name': 'Módulo Reportes',
    moduleName: 'Módulo Reportes',
    Priority: 'Low',
    'Aprobador MR (users)': '[Ana Torres]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-04',
    'Fecha de Fin (DES) (date)': '2026-11-05',
    'Fecha de inicio de QA': '2026-11-05',
    'Fecha fin de cierre del bug de QA': '2026-11-06',
    'ID de Corrección': 'FIX-404',
    'N° de Intervención': '1ra intervención',
    '¿Bug repetitivo?': 'No',
    'Impacto de bloqueo para salida': 'No bloqueante',
    'Date Started': '2026-11-04',
    'Date Created': '2026-11-04',
    'Date Updated': '2026-11-06',
    'Date Closed': '2026-11-06',
    'Date Done': '2026-11-06',
    tags: '[bug-qa, ui]',
    'Created By': 'QA Lead',
    Space: 'EPIC Producto',
    Folder: 'Canales Digitales',
    List: 'App Web',
    'Status Type': 'closed',
    'Sprint Points': '2',
    Comments: 'Sin comentarios',
    Checklists: 'Completa (1/1)',
    'Assigned Comments': 'Sin pendientes (0)',
    'Time Estimated': '2h',
    'Time Spent': '2h',
    Archived: 'Activa',
    'Custom ID': 'BUG-404',
    'Time Logged': '1h 30m',
    effectiveTimeLoggedMinutes: 90,
  },
  {
    'Task ID': 'demo-bug-05',
    'Task Name': 'Bug · Duplicidad de alerta en reintento de pago QR',
    Status: 'bloqueado',
    'Task Type': 'Bug / Error',
    agileTaskType: 'Bug / Error',
    'Complejidad (drop down)': 'Media',
    Assignee: '[Diego Vargas]',
    primaryAssignee: 'Diego Vargas',
    'Parent Name': 'Módulo Transferencias',
    moduleName: 'Módulo Transferencias',
    Priority: 'High',
    'Aprobador MR (users)': '',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-06',
    'Fecha de Fin (DES) (date)': '2026-11-09',
    'Fecha de inicio de QA': '2026-11-09',
    'Fecha fin de cierre del bug de QA': '2026-11-10',
    'ID de Corrección': 'FIX-405',
    'N° de Intervención': '3ra+ reintervención',
    '¿Bug repetitivo?': 'Sí',
    'Impacto de bloqueo para salida': 'Flujo bloqueante',
    'Date Started': '2026-11-06',
    'Date Created': '2026-11-06',
    'Date Updated': '2026-11-10',
    'Date Closed': '',
    'Date Done': '',
    tags: '[bug-qa, pagos, qr]',
    'Created By': 'Soporte Nivel 2',
    Space: 'EPIC Ingeniería',
    Folder: 'Pagos y Tesorería',
    List: 'Pasarela Pagos',
    'Status Type': 'open',
    'Sprint Points': '5',
    Comments: 'Con comentarios (4)',
    Checklists: 'Pendiente (0/2)',
    'Assigned Comments': 'Con asignados (2)',
    'Time Estimated': '4h',
    'Time Spent': '5h',
    Archived: 'Activa',
    'Custom ID': 'BUG-405',
    'Time Logged': '2h 30m',
    effectiveTimeLoggedMinutes: 150,
  },
  {
    'Task ID': 'demo-109',
    'Task Name': 'Épica · Modernización Core Transaccional Q4',
    Status: 'en progreso',
    'Task Type': 'Épica / Hito',
    agileTaskType: 'Épica / Hito',
    'Complejidad (drop down)': 'Alta',
    Assignee: '[Carlos Ruiz]',
    primaryAssignee: 'Carlos Ruiz',
    'Parent Name': 'Módulo Transferencias',
    moduleName: 'Módulo Transferencias',
    Priority: 'High',
    'Aprobador MR (users)': '[Ana Torres]',
    Sprints: 'Sprint Demo',
    'Start Date': '2026-11-01',
    'Fecha de Fin (DES) (date)': '2026-11-12',
    'Date Started': '2026-11-01',
    'Date Created': '2026-10-28',
    'Date Updated': '2026-11-09',
    'Date Closed': '',
    'Date Done': '',
    tags: '[epica, q4]',
    'Created By': 'Product Owner',
    Space: 'EPIC Producto',
    Folder: 'Ingeniería Backend',
    List: 'Backend Core',
    'Status Type': 'active',
    'Sprint Points': '13',
    Comments: 'Con comentarios (7)',
    Checklists: 'En curso (3/5)',
    'Assigned Comments': 'Con asignados (1)',
    'Time Estimated': '24h',
    'Time Spent': '12h',
    Archived: 'Activa',
    'Custom ID': 'EPIC-109',
    'Time Logged': '6h 00m',
    effectiveTimeLoggedMinutes: 360,
  },
])

export function buildDemoRowsForStudio(customManualFields = []) {
  const cleanCustom = Array.from(
    new Set(
      (customManualFields || [])
        .map((f) => inspectFieldOriginStatus(f))
        .filter(
          (info) =>
            info.fieldName &&
            !info.existsInStandardOrigin &&
            !Object.prototype.hasOwnProperty.call(STUDIO_DEMO_ROWS[0], info.fieldName)
        )
        .map((info) => info.fieldName)
    )
  )
  if (cleanCustom.length === 0) return STUDIO_DEMO_ROWS

  return STUDIO_DEMO_ROWS.map((row, idx) => {
    const clone = { ...row }
    for (const colName of cleanCustom) {
      const sampleBuckets = [
        `${colName} · Nivel 1`,
        `${colName} · Nivel 2`,
        `${colName} · Nivel 3`,
      ]
      clone[colName] = sampleBuckets[idx % sampleBuckets.length]
    }
    return clone
  })
}

export const NATIVE_DASHBOARD_KPIS_CATALOG = Object.freeze([
  Object.freeze({
    id: 'native-kpi-01',
    code: 'KPI 01',
    name: 'Avance General Ponderado',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_1,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Mide el porcentaje real de cumplimiento ponderado del Sprint asignando el peso oficial de avance a cada estado de ClickUp.',
    formulaSummary: 'Promedio ponderado oficial por estado sobre el total de entregables activos del Sprint.',
    fieldsUsed: ['Status', 'Task Type', 'Complejidad (drop down)'],
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR, CHART_TYPES.AREA],
    demoRecipe: {
      name: 'KPI 01 · Avance General Ponderado (Vista Demo)',
      dimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.PERCENTAGE,
      unitType: UNIT_TYPES.PERCENTAGE,
      preferredChartType: CHART_TYPES.DOUGHNUT,
    },
  }),
  Object.freeze({
    id: 'native-kpi-02',
    code: 'KPI 02',
    name: 'Trabajo Terminado y Listo para Entregar',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_1,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Cuantifica cuántos entregables ya están cerrados (Aprobado) o listos en recta final (Listo para QA / PR Aprobado).',
    formulaSummary: '(Tareas en Aprobado + Listo para QA + PR Aprobado) / Total del Sprint × 100.',
    fieldsUsed: ['Status', 'Task Type'],
    enabledChartTypes: [CHART_TYPES.BAR, CHART_TYPES.DOUGHNUT],
    demoRecipe: {
      name: 'KPI 02 · Listo para Entregar (Vista Demo)',
      dimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.BAR,
    },
  }),
  Object.freeze({
    id: 'native-kpi-03',
    code: 'KPI 03',
    name: 'Tiempos de Espera en Revisión Post-Dev',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_1,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Evalúa cuántos días promedio permanecen retenidas las tareas esperando revisión MR o validación QA.',
    formulaSummary: 'Promedio de días entre Fecha de Inicio y Fecha de Fin DES + cobertura de Aprobador MR.',
    fieldsUsed: ['Start Date', 'Fecha de Fin (DES) (date)', 'Aprobador MR (users)', 'Status'],
    enabledChartTypes: [CHART_TYPES.BAR, CHART_TYPES.AREA],
    demoRecipe: {
      name: 'KPI 03 · Tiempos por Estado (Vista Demo)',
      dimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.AVERAGE,
      metricTargetField: 'Start Date',
      startDateField: 'Start Date',
      endDateField: 'Fecha de Fin (DES) (date)',
      unitType: UNIT_TYPES.DAYS,
      preferredChartType: CHART_TYPES.BAR,
    },
  }),
  Object.freeze({
    id: 'native-kpi-04',
    code: 'KPI 04',
    name: 'Frenos Operativos / Horas Invertidas (App Web)',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_1,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Monitorea tareas bloqueadas/pausadas y urgencias críticas (o el consolidado neto de Horas Invertidas en App Web).',
    formulaSummary: 'Conteo de tareas Bloqueadas/Pausadas y Prioridad Urgente (o suma neta de Time Logged en App Web).',
    fieldsUsed: ['Status', 'Priority', 'Time Logged'],
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR],
    demoRecipe: {
      name: 'KPI 04 · Distribución por Prioridad (Vista Demo)',
      dimensionField: 'Priority',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.DOUGHNUT,
    },
  }),
  Object.freeze({
    id: 'native-kpi-07',
    code: 'KPI 07',
    name: 'Estado de Errores (Bugs) y Quién los Resuelve',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_2,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Contrasta bugs abiertos frente a resueltos, identificando qué integrante los atiende y de qué módulo provienen.',
    formulaSummary: 'Bugs Resueltos vs Abiertos agrupados por Estado, Responsable y Módulo Padre.',
    fieldsUsed: ['Task Type', 'Status', 'Assignee', 'Parent Name'],
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR, CHART_TYPES.AREA],
    demoRecipe: {
      name: 'KPI 07 · Estado de Bugs (Vista Demo)',
      dimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.DOUGHNUT,
      filterCriteria: [{ field: 'Task Type', operator: FILTER_OPERATORS.EQUALS, value: 'Bug / Error' }],
    },
  }),
  Object.freeze({
    id: 'native-kpi-05',
    code: 'KPI 05',
    name: 'Balance de Construcción: Nuevas Funciones vs. Fallas',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_2,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Mide la proporción de esfuerzo dedicada a crear valor nuevo frente a corregir incidencias (Bugs).',
    formulaSummary: 'Participación porcentual y conteo por Tipo de Tarea homologado.',
    fieldsUsed: ['Task Type', 'Status'],
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR, CHART_TYPES.AREA],
    demoRecipe: {
      name: 'KPI 05 · Balance por Tipo de Tarea (Vista Demo)',
      dimensionField: 'Task Type',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.DOUGHNUT,
    },
  }),
  Object.freeze({
    id: 'native-qa-01',
    code: 'QA 01',
    name: 'Efectividad de Corrección y Ciclos QA',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_2,
    isNative: true,
    hasMissingOriginFields: true,
    originStatusBadge: 'Falta campo en origen',
    whatItMeasures:
      'Evalúa cuántos bugs quedan resueltos en la primera entrega frente a los que requieren 2da o 3ra+ reintervención de desarrollo.',
    formulaSummary: 'Efectividad = (Bugs Resueltos / Reportados) × 100 · Ratio por ID de Corrección y N° de Intervención.',
    fieldsUsed: ['ID de Corrección', 'N° de Intervención', 'Status', 'Task Type'],
    enabledChartTypes: [CHART_TYPES.BAR, CHART_TYPES.DOUGHNUT],
    demoRecipe: {
      name: 'QA 01 · Bugs por Ciclo de Reintervención (Vista Demo)',
      dimensionField: 'N° de Intervención',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.BAR,
      filterCriteria: [{ field: 'Task Type', operator: FILTER_OPERATORS.EQUALS, value: 'Bug / Error' }],
    },
  }),
  Object.freeze({
    id: 'native-qa-02',
    code: 'QA 02',
    name: 'Tiempos de Saneamiento por Dificultad',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_2,
    isNative: true,
    hasMissingOriginFields: true,
    originStatusBadge: 'Falta campo en origen',
    whatItMeasures:
      'Calcula cuánto tarda en cerrarse un bug desde el inicio hasta la aprobación de QA desglosado por complejidad.',
    formulaSummary: 'Promedio de días entre Fecha de inicio de QA y Fecha fin de cierre del bug de QA por Complejidad.',
    fieldsUsed: ['Complejidad (drop down)', 'Fecha de inicio de QA', 'Fecha fin de cierre del bug de QA'],
    enabledChartTypes: [CHART_TYPES.BAR, CHART_TYPES.AREA],
    demoRecipe: {
      name: 'QA 02 · Días QA por Complejidad (Vista Demo)',
      dimensionField: 'Complejidad (drop down)',
      aggregationType: AGGREGATION_TYPES.AVERAGE,
      metricTargetField: 'Fecha de inicio de QA',
      startDateField: 'Fecha de inicio de QA',
      endDateField: 'Fecha fin de cierre del bug de QA',
      unitType: UNIT_TYPES.DAYS,
      preferredChartType: CHART_TYPES.BAR,
      filterCriteria: [{ field: 'Task Type', operator: FILTER_OPERATORS.EQUALS, value: 'Bug / Error' }],
    },
  }),
  Object.freeze({
    id: 'native-qa-03',
    code: 'QA 03',
    name: 'Reincidencia e Impacto para Salida',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_2,
    isNative: true,
    hasMissingOriginFields: true,
    originStatusBadge: 'Falta campo en origen',
    whatItMeasures:
      'Detecta bugs reabiertos/reincidentes y clasifica cuántos bloquean funcionalidad, flujo crítico o regla de negocio.',
    formulaSummary: 'Conteo de ¿Bug repetitivo? (Sí/No) y desglose por Impacto de bloqueo para salida.',
    fieldsUsed: ['¿Bug repetitivo?', 'Impacto de bloqueo para salida', 'Task Type'],
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR],
    demoRecipe: {
      name: 'QA 03 · Impacto de Bloqueo para Salida (Vista Demo)',
      dimensionField: 'Impacto de bloqueo para salida',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.DOUGHNUT,
      filterCriteria: [{ field: 'Task Type', operator: FILTER_OPERATORS.EQUALS, value: 'Bug / Error' }],
    },
  }),
  Object.freeze({
    id: 'native-kpi-06',
    code: 'KPI 06',
    name: 'Trabajo por Etapa del Tablero',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_3,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Muestra cómo se distribuye toda la carga del Sprint a través de las etapas del flujo operativo y por tipo de entregable.',
    formulaSummary: 'Cruce multidimensional Estado × Tipo de Tarea en conteo o porcentaje.',
    fieldsUsed: ['Status', 'Task Type'],
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR, CHART_TYPES.AREA],
    demoRecipe: {
      name: 'KPI 06 · Trabajo por Etapa y Tipo (Vista Demo)',
      dimensionField: 'Status',
      secondaryDimensionField: 'Task Type',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.BAR,
    },
  }),
  Object.freeze({
    id: 'native-sec3-bottleneck',
    code: 'FLUJO 02',
    name: 'Cuellos de Botella por Dificultad y Colas',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_3,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Identifica en qué etapa se están reteniendo los entregables de complejidad Alta, Media, Baja o Sin estimar.',
    formulaSummary: 'Cruce Complejidad × Estado Operativo sobre tareas en cola o ejecución.',
    fieldsUsed: ['Complejidad (drop down)', 'Status'],
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR, CHART_TYPES.AREA],
    demoRecipe: {
      name: 'FLUJO 02 · Cuellos de Botella por Dificultad (Vista Demo)',
      dimensionField: 'Complejidad (drop down)',
      secondaryDimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.BAR,
    },
  }),
  Object.freeze({
    id: 'native-sec3-anexo',
    code: 'FLUJO 03',
    name: 'Reparto del Sprint por Tipo y Etapa',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_3,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Vista panorámica de cómo avanza cada categoría estratégica fase por fase.',
    formulaSummary: 'Distribución porcentual acumulada de Tipos de Tarea en cada fase del Sprint.',
    fieldsUsed: ['Task Type', 'Status', 'Complejidad (drop down)'],
    enabledChartTypes: [CHART_TYPES.AREA, CHART_TYPES.BAR],
    demoRecipe: {
      name: 'FLUJO 03 · Reparto por Tipo y Etapa (Vista Demo)',
      dimensionField: 'Status',
      secondaryDimensionField: 'Task Type',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.AREA,
    },
  }),
  Object.freeze({
    id: 'native-kpi-08',
    code: 'KPI 08',
    name: 'Avance Individual por Persona',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_4,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Mide el volumen efectivo y cumplimiento ponderado atendido por cada integrante del equipo durante el Sprint.',
    formulaSummary: 'Agrupación por Responsable (Assignee) en %, cantidad de tareas o días.',
    fieldsUsed: ['Assignee', 'Status', 'Complejidad (drop down)'],
    enabledChartTypes: [CHART_TYPES.DOUGHNUT, CHART_TYPES.BAR],
    demoRecipe: {
      name: 'KPI 08 · Carga Atendida por Persona (Vista Demo)',
      dimensionField: 'Assignee',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.DOUGHNUT,
    },
  }),
  Object.freeze({
    id: 'native-sec4-workload',
    code: 'EQUIPO 02',
    name: 'Carrera de Avance por Persona',
    targetSection: KPI_DASHBOARD_SECTION_KEYS.SECTION_4,
    isNative: true,
    hasMissingOriginFields: false,
    whatItMeasures:
      'Compara cómo se reparte la carga de cada miembro del equipo desde tareas por iniciar hasta entregables aprobados.',
    formulaSummary: 'Semáforo apilado Responsable × Etapa de Avance.',
    fieldsUsed: ['Assignee', 'Status'],
    enabledChartTypes: [CHART_TYPES.BAR, CHART_TYPES.AREA],
    demoRecipe: {
      name: 'EQUIPO 02 · Carrera de Avance por Persona (Vista Demo)',
      dimensionField: 'Assignee',
      secondaryDimensionField: 'Status',
      aggregationType: AGGREGATION_TYPES.COUNT,
      preferredChartType: CHART_TYPES.BAR,
    },
  }),
])
