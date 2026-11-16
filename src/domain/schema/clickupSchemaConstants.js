/**
 * ============================================================================
 * Constantes y Reglas Puras de Esquema de Dominio: clickupSchemaConstants.js
 * Capa: Domain / Schema
 * Descripción:
 *   Define las reglas de negocio inquebrantables del proyecto EPIC para el
 *   soporte dual de exportaciones CSV de ClickUp:
 *     1. `SOLO_VISIBLES`: Basado en las 12 columnas base homologadas
 *        (`VISIBLE_BASE_COLUMNS`), columnas jerárquicas/auditoría opcionales
 *        (`HIERARCHY_AND_AUDIT_COLUMNS`) y columnas exclusivas de horas para
 *        App Web (`WEB_EXCLUSIVE_TIME_COLUMNS`).
 *     2. `TODAS_LAS_COLUMNAS`: Extiende el modelo con los 42+ campos canónicos
 *        nativos de ClickUp (`EXTENDED_CANONICAL_COLUMNS` / `CLICKUP_BASE_COLUMNS`).
 *
 *   Incluye además:
 *     - Bloqueo administrativo estricto de `'Due Date'` en cómputos temporales
 *       (`EXCLUDED_DOMAIN_COLUMNS`).
 *     - Escala Oficial Unificada de Avance porcentual por estado
 *       (`OFFICIAL_STATUS_PROGRESS_SCALE`).
 *     - Nomenclatura Agile Estándar libre de términos ambiguos como
 *       "Proyectos Grandes" (`AGILE_TASK_TYPE_MAP` y `resolveAgileTaskType`).
 *     - Ponderación estándar de complejidad (`DEFAULT_COMPLEXITY_WEIGHTS`).
 *     - Categorías visuales para el Constructor Dinámico de Métricas
 *       (`FIELD_UI_GROUPS`), aislando los campos de horas fuera de `'App Web'`.
 *     - Extractor determinista de nombre y rango de Sprint (`extractSprintNameAndRange`)
 *       con soporte de rollovers, limpieza de corchetes/llaves y autodetección
 *       `DD/MM` vs `MM/DD` hacia `'DD Mes - DD Mes'`.
 *     - Validador estructural tolerante de CSV (`validateCsvIntegrity`).
 *
 *   Regla Arquitectónica: JavaScript puro (ES Modules), cero librerías externas.
 * ============================================================================
 */

// ============================================================================
// 1. SOPORTE DUAL DE EXPORTACIÓN CLICKUP (SOLO VISIBLES Y TODAS LAS COLUMNAS)
// ============================================================================

/**
 * Variantes oficiales de exportación soportadas al ingerir un CSV desde ClickUp.
 */
export const CLICKUP_EXPORT_VARIANTS = Object.freeze({
  SOLO_VISIBLES: 'SOLO_VISIBLES',
  TODAS_LAS_COLUMNAS: 'TODAS_LAS_COLUMNAS',
})

/**
 * Alias admitidos para la columna de Tipo de Tarea en exportaciones de ClickUp.
 * Prioriza `'Task Type'` y soporta `'Type'` como respaldo directo en CSVs antiguos o vistas personalizadas.
 */
export const TASK_TYPE_COLUMN_ALIASES = Object.freeze(['Task Type', 'Type'])

/**
 * a) 12 Columnas Base Homologadas (`VISIBLE_BASE_COLUMNS`) presentes en vistas
 *    operativas estándar de ClickUp (`SOLO_VISIBLES`).
 */
export const VISIBLE_BASE_COLUMNS = Object.freeze([
  'Task ID',
  'Task Name',
  'Assignee',
  'Start Date',
  'Fecha de Fin (DES) (date)',
  'Due Date',
  'Complejidad (drop down)',
  'Aprobador MR (users)',
  'Priority',
  'Sprints',
  'Status',
  'Task Type',
])

/**
 * b) Columnas opcionales de Jerarquía Padre/Hija y Auditoría de Creación.
 */
export const HIERARCHY_AND_AUDIT_COLUMNS = Object.freeze([
  'Parent ID',
  'Parent Name',
  'Parent URL',
  'Created By',
])

/**
 * c) Columnas exclusivas de registro horario (`Time Logged`).
 * REGLA ESTRICTA DE NEGOCIO:
 *   Únicamente habilitadas cuando el Squad / Portafolio activo corresponde a `'App Web'`.
 *   Prohibido mostrarlas en selectores o calcular métricas de horas en `'Backend'`,
 *   `'Blockchain'` y `'App Mobile'`.
 */
export const WEB_EXCLUSIVE_TIME_COLUMNS = Object.freeze([
  'Time Logged',
  'Time Logged Rolled Up',
])

/**
 * d) Columnas canónicas extendidas presentes en exportaciones completas
 *    `TODAS_LAS_COLUMNAS` (42+ campos nativos de ClickUp).
 */
export const EXTENDED_CANONICAL_COLUMNS = Object.freeze([
  'tags',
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
  'Space',
  'Folder',
  'List',
  'Task Description',
  'Due Date Text',
  'Start Date Text',
  'Time Estimated',
  'Time Estimated Text',
  'Time Spent',
  'Time Spent Text',
  'Checklists',
  'Comments',
  'Assigned Comments',
  'Archived',
  'Sprint Points',
  'Status Type',
  'Custom ID',
  "Subtask ID's",
  'Subtask URLs',
])

/**
 * 10 Columnas activas principales del tablero ClickUp (preservada por compatibilidad
 * con perfiladores y validadores de ingesta existentes).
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
 * 32 Columnas complementarias de auditoría, trazabilidad y reconciliación para
 * completar el catálogo base histórico de 42 columnas canónicas.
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
  'Due Date',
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
 * Columnas bloqueadas administrativamente en cualquier cálculo de tiempos de ciclo,
 * Lead Time, espera en cola o SLA.
 * `'Due Date'` jamás debe intervenir en cómputos cronológicos del motor.
 */
export const EXCLUDED_DOMAIN_COLUMNS = Object.freeze(['Due Date'])

// ============================================================================
// 2. ESCALA OFICIAL DE AVANCE Y NOMENCLATURA AGILE ESTÁNDAR
// ============================================================================

/**
 * Escala Oficial Unificada de Avance porcentual por estado de ClickUp (case-insensitive).
 * Regla inquebrantable:
 *   - `'aprobado'`       -> 100%
 *   - `'listo para qa'`  -> 90%
 *   - `'pr aprobado'`    -> 70% (jamás 100%)
 *   - `'en revision'`    -> 50%
 *   - `'en progreso'`    -> 25%
 *   - `'por hacer'`, `'pausado'`, `'bloqueado'`, `'rechazado'` -> 0%
 */
export const OFFICIAL_STATUS_PROGRESS_SCALE = Object.freeze({
  aprobado: 100,
  'listo para qa': 90,
  'pr aprobado': 70,
  'en revision': 50,
  'en progreso': 25,
  'por hacer': 0,
  pausado: 0,
  bloqueado: 0,
  rechazado: 0,
})

/**
 * Normaliza una cadena eliminando tildes, corchetes, comillas y espacios múltiples
 * para comparaciones case-insensitive deterministas.
 *
 * @param {unknown} value - Valor textual a normalizar
 * @returns {string} Texto limpio en minúsculas
 */
function normalizeCaseInsensitiveToken(value) {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/[\[\]{}"']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Resuelve el porcentaje oficial de avance (`0` a `100`) correspondiente a un estado
 * de ClickUp aplicando `OFFICIAL_STATUS_PROGRESS_SCALE` de forma case/accent-insensitive.
 *
 * @param {unknown} rawStatus - Estado crudo proveniente de la columna `'Status'`
 * @returns {number} Porcentaje oficial (`100`, `90`, `70`, `50`, `25` o `0`)
 */
export function resolveOfficialStatusProgress(rawStatus) {
  const norm = normalizeCaseInsensitiveToken(rawStatus)
  if (!norm) return 0

  if (Object.prototype.hasOwnProperty.call(OFFICIAL_STATUS_PROGRESS_SCALE, norm)) {
    return OFFICIAL_STATUS_PROGRESS_SCALE[norm]
  }

  // Sinónimos operativos directos en tableros de ClickUp
  if (norm === 'approved' || norm === 'completado' || norm === 'cerrado' || norm === 'closed') {
    return OFFICIAL_STATUS_PROGRESS_SCALE.aprobado
  }
  if (norm === 'ready for qa' || norm === 'en qa' || norm === 'in qa' || norm.includes('listo para qa')) {
    return OFFICIAL_STATUS_PROGRESS_SCALE['listo para qa']
  }
  if (norm === 'mr aprobado' || norm === 'pr approved' || norm.includes('pr aprobado')) {
    return OFFICIAL_STATUS_PROGRESS_SCALE['pr aprobado']
  }
  if (norm === 'in review' || norm === 'code review' || norm.includes('en revision')) {
    return OFFICIAL_STATUS_PROGRESS_SCALE['en revision']
  }
  if (norm === 'en curso' || norm === 'in progress' || norm === 'desarrollo' || norm.includes('en progreso')) {
    return OFFICIAL_STATUS_PROGRESS_SCALE['en progreso']
  }

  return 0
}

/**
 * Mapa oficial hacia la Nomenclatura Agile Estándar en todo el sistema.
 * Elimina por completo etiquetas ambiguas como "Proyectos Grandes" o prefijos "ClickUp: ...".
 */
export const AGILE_TASK_TYPE_MAP = Object.freeze({
  'Historia de usua': 'Historia de Usuario',
  Milestone: 'Épica / Hito',
  Task: 'Tarea Técnica',
  Error: 'Bug / Error',
})

/**
 * Expresiones deterministas limpias para inferir el Tipo Agile únicamente cuando
 * un CSV `SOLO_VISIBLES` carece de dato explícito en `'Task Type'` / `'Type'`.
 */
const HEURISTIC_EPIC_TITLE_RE =
  /^(?:\[?(?:epic|epica|épica|milestone|hito)\]?\s*[-–—:]|\b(?:epica|épica|milestone|hito)\b)/i

const HEURISTIC_USER_STORY_TITLE_RE =
  /^(?:\[?(?:hu|us|historia)\]?(?:[-\s#:\d])|historia\s+de\s+usuario\b|como\s+(?:usuario|cliente|administrador|operador)\b)/i

const HEURISTIC_BUG_KEYWORDS_RE =
  /\b(?:bug|error|hotfix|crash|fallo|falla|excepci[oó]n|desbordad[oa]|desborde|truncad[oa]|duplicad[oa]|permite\s+duplicar|no\s+(?:funciona|carga|permite|muestra|responde|redirecciona|actualiza|guarda|valida|se\s+visualiza|se\s+muestra)|pantalla\s+en\s+(?:negro|blanco))\b/i

const HEURISTIC_QA_MODULE_SYMPTOM_RE =
  /^(?:perfil(?:\s+de\s+usuario)?|mi\s+perfil|trade|retiros?|seguridad|registro(?:\s+(?:de\s+)?usuario)?|notificaciones|env[ií]os(?:\s+de\s+epic)?|historial|dashboard|m[eé]todos?\s+de\s+pago|autenticaci[oó]n|login|home|billetera|wallet|kyc|transferencias?|recargas?)\s*[-–—:]+\s*(?!implementar\b|crear\b|desarrollar\b|agregar\b|añadir\b|integrar\b|diseñar\b|construir\b|habilitar\b|migrar\b|refactorizar\b|configurar\b)(.+)$/i

/**
 * Resuelve el Tipo de Tarea en la Nomenclatura Agile Estándar (`'Historia de Usuario'`,
 * `'Épica / Hito'`, `'Tarea Técnica'` o `'Bug / Error'`).
 *
 * Orden estricto de resolución:
 *   1. Columna explícita (`'Task Type'` o alias `'Type'`), aceptando tanto el valor
 *      directo `(rawType, taskName)` como un objeto fila `(rowObject)`.
 *   2. Solo cuando la columna explícita viene vacía (ej. exportación `SOLO_VISIBLES`
 *      sin columna de tipo), aplica heurística determinista limpia sobre `'Task Name'`.
 *
 * @param {unknown} rawTypeOrRow - Valor crudo de `'Task Type'`/`'Type'` o fila completa del CSV
 * @param {unknown} [taskName=''] - Título de la tarea (`'Task Name'`) cuando el primer argumento es texto
 * @returns {'Historia de Usuario'|'Épica / Hito'|'Tarea Técnica'|'Bug / Error'} Etiqueta Agile homologada
 */
export function resolveAgileTaskType(rawTypeOrRow, taskName = '') {
  let explicitType = rawTypeOrRow
  let resolvedTaskName = taskName

  if (rawTypeOrRow && typeof rawTypeOrRow === 'object' && !Array.isArray(rawTypeOrRow)) {
    explicitType =
      rawTypeOrRow['Task Type'] ??
      rawTypeOrRow['Type'] ??
      rawTypeOrRow.task_type ??
      rawTypeOrRow.type ??
      ''
    resolvedTaskName =
      resolvedTaskName ||
      rawTypeOrRow['Task Name'] ||
      rawTypeOrRow.task_name ||
      rawTypeOrRow.name ||
      ''
  }

  // Limpiar prefijos residuales como "ClickUp: Task" si provinieran de cachés antiguas
  const cleanedRawType = String(explicitType ?? '')
    .replace(/^clickup\s*:\s*/i, '')
    .replace(/[\[\]{}"']/g, '')
    .trim()

  if (
    cleanedRawType &&
    cleanedRawType !== '-' &&
    cleanedRawType !== '—' &&
    cleanedRawType.toLowerCase() !== 'null' &&
    cleanedRawType.toLowerCase() !== 'none'
  ) {
    if (Object.prototype.hasOwnProperty.call(AGILE_TASK_TYPE_MAP, cleanedRawType)) {
      return AGILE_TASK_TYPE_MAP[cleanedRawType]
    }

    const normType = normalizeCaseInsensitiveToken(cleanedRawType)

    if (
      normType.startsWith('historia de usu') ||
      normType === 'historia' ||
      normType === 'user story' ||
      normType === 'story' ||
      normType === 'hu' ||
      normType === 'feature'
    ) {
      return AGILE_TASK_TYPE_MAP['Historia de usua']
    }

    if (
      normType === 'milestone' ||
      normType === 'hito' ||
      normType === 'epic' ||
      normType === 'epica' ||
      normType === 'epica / hito'
    ) {
      return AGILE_TASK_TYPE_MAP.Milestone
    }

    if (
      normType === 'error' ||
      normType === 'bug' ||
      normType === 'bug / error' ||
      normType === 'defecto' ||
      normType === 'defect' ||
      normType === 'incidencia' ||
      normType === 'hotfix'
    ) {
      return AGILE_TASK_TYPE_MAP.Error
    }

    if (
      normType === 'task' ||
      normType === 'tarea' ||
      normType === 'tarea tecnica' ||
      normType === 'subtask' ||
      normType === 'subtarea'
    ) {
      return AGILE_TASK_TYPE_MAP.Task
    }
  }

  // Fallback determinista limpio sobre Task Name únicamente cuando Task Type/Type está vacío
  const cleanTitle = String(resolvedTaskName ?? '').trim()
  if (cleanTitle) {
    if (HEURISTIC_EPIC_TITLE_RE.test(cleanTitle)) {
      return AGILE_TASK_TYPE_MAP.Milestone
    }
    if (
      HEURISTIC_BUG_KEYWORDS_RE.test(cleanTitle) ||
      HEURISTIC_QA_MODULE_SYMPTOM_RE.test(cleanTitle)
    ) {
      return AGILE_TASK_TYPE_MAP.Error
    }
    if (HEURISTIC_USER_STORY_TITLE_RE.test(cleanTitle)) {
      return AGILE_TASK_TYPE_MAP['Historia de usua']
    }
  }

  return AGILE_TASK_TYPE_MAP.Task
}

// ============================================================================
// 3. PESOS DE COMPLEJIDAD Y REGLA DE AISLAMIENTO DE HORAS (SOLO APP WEB)
// ============================================================================

/**
 * Ponderación numérica oficial por defecto para `'Complejidad (drop down)'`.
 * Cuantifica el impacto técnico cuando el tablero opera sin Story Points explícitos.
 */
export const DEFAULT_COMPLEXITY_WEIGHTS = Object.freeze({
  Alta: 3,
  Media: 2,
  Baja: 1,
  'Sin estimar': 1,
  'Sin especificar': 1,
})

/**
 * Determina de forma estricta si el contexto o identificador de Squad/Portafolio
 * corresponde a `'App Web'` (único frente autorizado para mostrar y calcular horas
 * desde `'Time Logged'` y `'Time Logged Rolled Up'`).
 *
 * @param {string|Object|null|undefined} squadOrContext - Nombre/ID del Squad o contexto `{ squadName, productId }`
 * @returns {boolean} `true` únicamente cuando el Squad es `'App Web'`
 */
export function isAppWebSquad(squadOrContext) {
  if (!squadOrContext) return false

  const rawCandidates =
    typeof squadOrContext === 'object'
      ? [
          squadOrContext.squadId,
          squadOrContext.squadName,
          squadOrContext.productId,
          squadOrContext.projectName,
          squadOrContext.squad,
          squadOrContext.name,
        ]
      : [squadOrContext]

  for (const candidate of rawCandidates) {
    const norm = normalizeCaseInsensitiveToken(candidate)
    if (!norm) continue
    // Excluir explícitamente App Mobile, Backend y Blockchain
    if (
      norm.includes('mobile') ||
      norm.includes('movil') ||
      norm.includes('backend') ||
      norm.includes('blockchain')
    ) {
      return false
    }
    if (
      norm === 'app web' ||
      norm === 'web' ||
      norm === 'squad-app-web' ||
      norm.includes('app web') ||
      norm.includes('app-web') ||
      norm.includes('frontend web')
    ) {
      return true
    }
  }

  return false
}

/**
 * Verifica si una columna de tiempo exclusiva de Web (`'Time Logged'`, `'Time Logged Rolled Up'`)
 * está permitida para el Squad indicado.
 *
 * @param {string} columnName - Nombre de la columna a consultar
 * @param {string|Object|null|undefined} squadOrContext - Squad o contexto activo
 * @returns {boolean} `false` si es columna exclusiva de horas y el Squad NO es `'App Web'`
 */
export function isWebTimeColumnAllowed(columnName, squadOrContext) {
  const clean = String(columnName ?? '').trim().toLowerCase()
  const isWebExclusive = WEB_EXCLUSIVE_TIME_COLUMNS.some(
    (col) => col.toLowerCase() === clean
  )
  if (!isWebExclusive) return true
  return isAppWebSquad(squadOrContext)
}

// ============================================================================
// 4. CATEGORÍAS VISUALES PARA EL CONSTRUCTOR DINÁMICO (`FIELD_UI_GROUPS`)
// ============================================================================

/**
 * Campos numéricos universales disponibles para todos los Squads (sin campos de horas de App Web).
 */
const UNIVERSAL_NUMERIC_FIELDS = Object.freeze([
  'Time Estimated',
  'Time Spent',
  'Sprint Points',
  'Complejidad (drop down)',
])

/**
 * Categorías visuales oficiales de campos para el Constructor Dinámico de Métricas.
 * Nota arquitectónica:
 *   - `'Due Date'` se excluye de `DATE_FIELDS` al estar bloqueada administrativamente
 *     por `EXCLUDED_DOMAIN_COLUMNS`.
 *   - `NUMERIC_FIELDS.fields` oculta por defecto `'Time Logged'` y `'Time Logged Rolled Up'`
 *     fuera de `'App Web'`; utilice `getFieldUiGroupsForSquad('App Web')` para habilitarlos
 *     exclusivamente en ese portafolio.
 */
export const FIELD_UI_GROUPS = Object.freeze({
  DATE_FIELDS: Object.freeze({
    id: 'DATE_FIELDS',
    label: 'Campos de Fecha',
    fields: Object.freeze([
      'Start Date',
      'Fecha de Fin (DES) (date)',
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
      'Type',
      'Priority',
      'Complejidad (drop down)',
      'Sprints',
      'Parent Name',
      'Folder',
      'List',
      'Space',
    ]),
  }),
  NUMERIC_FIELDS: Object.freeze({
    id: 'NUMERIC_FIELDS',
    label: 'Campos Numéricos y Tiempo',
    fields: UNIVERSAL_NUMERIC_FIELDS,
    webExclusiveFields: WEB_EXCLUSIVE_TIME_COLUMNS,
  }),
  USER_FIELDS: Object.freeze({
    id: 'USER_FIELDS',
    label: 'Campos de Usuarios / Responsables',
    fields: Object.freeze([
      'Assignee',
      'Aprobador MR (users)',
      'Created By',
      'Creado por',
    ]),
  }),
  TAG_FIELDS: Object.freeze({
    id: 'TAG_FIELDS',
    label: 'Etiquetas / Squads',
    fields: Object.freeze(['tags']),
  }),
  NEW_CUSTOM_FIELDS: Object.freeze({
    id: 'NEW_CUSTOM_FIELDS',
    label: 'Campos Nuevos Detectados en CSV',
    fields: Object.freeze([]),
  }),
})

/**
 * Devuelve la definición inmutable de `FIELD_UI_GROUPS` adaptada al Squad activo:
 * incluye `'Time Logged'` y `'Time Logged Rolled Up'` en `NUMERIC_FIELDS` SOLO cuando
 * el frente es `'App Web'`, ocultándolos estrictamente en Backend, Blockchain y App Mobile.
 *
 * @param {string|Object|null|undefined} squadOrContext - Squad o contexto activo
 * @returns {Readonly<Object>} Mapa `FIELD_UI_GROUPS` contextualizado
 */
export function getFieldUiGroupsForSquad(squadOrContext) {
  if (!isAppWebSquad(squadOrContext)) {
    return FIELD_UI_GROUPS
  }

  return Object.freeze({
    ...FIELD_UI_GROUPS,
    NUMERIC_FIELDS: Object.freeze({
      ...FIELD_UI_GROUPS.NUMERIC_FIELDS,
      fields: Object.freeze([
        ...UNIVERSAL_NUMERIC_FIELDS,
        ...WEB_EXCLUSIVE_TIME_COLUMNS,
      ]),
    }),
  })
}

/**
 * Clasifica una columna del CSV dentro de las 6 categorías visuales (`FIELD_UI_GROUPS`).
 * Si se informa un `squadOrContext` distinto de `'App Web'` y la columna pertenece a
 * `WEB_EXCLUSIVE_TIME_COLUMNS` o a `EXCLUDED_DOMAIN_COLUMNS`, retorna `null` para
 * impedir su exposición en selectores analíticos.
 *
 * @param {string} columnName - Nombre de la columna a evaluar
 * @param {Object|string} [options={}] - Contexto opcional (`{ squadName, productId }` o nombre de Squad)
 * @returns {string|null} Identificador del grupo UI (`DATE_FIELDS`, `NUMERIC_FIELDS`, etc.) o `null` si está bloqueada
 */
export function categorizeColumn(columnName, options = {}) {
  if (!columnName || typeof columnName !== 'string') {
    return FIELD_UI_GROUPS.NEW_CUSTOM_FIELDS.id
  }

  const cleanName = columnName.trim()
  if (EXCLUDED_DOMAIN_COLUMNS.includes(cleanName)) {
    return null
  }

  const isWebExclusiveCol = WEB_EXCLUSIVE_TIME_COLUMNS.some(
    (col) => col.toLowerCase() === cleanName.toLowerCase()
  )
  if (isWebExclusiveCol) {
    const hasExplicitSquad =
      typeof options === 'string'
        ? options.trim().length > 0
        : Boolean(
            options &&
              typeof options === 'object' &&
              (options.squadName || options.productId || options.squad)
          )

    if (hasExplicitSquad && !isAppWebSquad(options)) {
      return null
    }
    return FIELD_UI_GROUPS.NUMERIC_FIELDS.id
  }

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

  return FIELD_UI_GROUPS.NEW_CUSTOM_FIELDS.id
}

// ============================================================================
// 5. EXTRACCIÓN HOMOLOGADA DE NOMBRE Y RANGO DE SPRINT (`DD Mes - DD Mes`)
// ============================================================================

const SPANISH_SHORT_MONTH_LABELS = Object.freeze([
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
])

const MS_IN_ONE_DAY = 24 * 60 * 60 * 1000

/**
 * Detecta automáticamente si un rango numérico corto `a1/b1 - a2/b2` está escrito
 * en orden `DD/MM` o `MM/DD` y lo formatea como `'DD Mes - DD Mes'`.
 *
 * Reglas de inferencia:
 *   1. Si `a1 > 12` o `a2 > 12` -> inequívocamente `'DMY'` (`DD/MM`).
 *   2. Si `b1 > 12` o `b2 > 12` -> inequívocamente `'MDY'` (`MM/DD`).
 *   3. Si `a1 === a2` y `b1 !== b2` (ej. `11/02 - 11/13`) -> `'MDY'` (mismo mes, día avanza).
 *   4. Si `b1 === b2` y `a1 !== a2` (ej. `02/11 - 13/11`) -> `'DMY'` (día avanza, mismo mes).
 *   5. Si ambos cambian y son `<= 12`, evalúa cuál interpretación produce una ventana
 *      plausible de Sprint (`1..45` días).
 *
 * @param {number} a1
 * @param {number} b1
 * @param {number} a2
 * @param {number} b2
 * @returns {{ rangeLabel: string, detectedOrder: 'DD/MM'|'MM/DD' }|null}
 */
function resolveShortSlashDateRange(a1, b1, a2, b2) {
  if (
    !Number.isInteger(a1) ||
    !Number.isInteger(b1) ||
    !Number.isInteger(a2) ||
    !Number.isInteger(b2)
  ) {
    return null
  }

  let detectedOrder = 'DD/MM'

  if (a1 > 12 || a2 > 12) {
    detectedOrder = 'DD/MM'
  } else if (b1 > 12 || b2 > 12) {
    detectedOrder = 'MM/DD'
  } else if (a1 === a2 && b1 !== b2) {
    detectedOrder = 'MM/DD'
  } else if (b1 === b2 && a1 !== a2) {
    detectedOrder = 'DD/MM'
  } else {
    const refYear = 2026
    const dmyStart = new Date(refYear, b1 - 1, a1)
    const dmyEnd = new Date(b2 < b1 ? refYear + 1 : refYear, b2 - 1, a2)
    const dmySpan = Math.round((dmyEnd.getTime() - dmyStart.getTime()) / MS_IN_ONE_DAY)

    const mdyStart = new Date(refYear, a1 - 1, b1)
    const mdyEnd = new Date(a2 < a1 ? refYear + 1 : refYear, a2 - 1, b2)
    const mdySpan = Math.round((mdyEnd.getTime() - mdyStart.getTime()) / MS_IN_ONE_DAY)

    const dmyValid = dmySpan >= 1 && dmySpan <= 45
    const mdyValid = mdySpan >= 1 && mdySpan <= 45
    if (mdyValid && !dmyValid) {
      detectedOrder = 'MM/DD'
    }
  }

  const day1 = detectedOrder === 'MM/DD' ? b1 : a1
  const month1 = detectedOrder === 'MM/DD' ? a1 : b1
  const day2 = detectedOrder === 'MM/DD' ? b2 : a2
  const month2 = detectedOrder === 'MM/DD' ? a2 : b2

  if (
    month1 < 1 ||
    month1 > 12 ||
    month2 < 1 ||
    month2 > 12 ||
    day1 < 1 ||
    day1 > 31 ||
    day2 < 1 ||
    day2 > 31
  ) {
    return null
  }

  const d1 = String(day1).padStart(2, '0')
  const m1 = SPANISH_SHORT_MONTH_LABELS[month1 - 1]
  const d2 = String(day2).padStart(2, '0')
  const m2 = SPANISH_SHORT_MONTH_LABELS[month2 - 1]

  return {
    rangeLabel: `${d1} ${m1} - ${d2} ${m2}`,
    detectedOrder,
  }
}

/**
 * Extrae y normaliza el nombre activo del Sprint y su rango calendario a partir de
 * las filas del CSV de ClickUp:
 *   - Limpia corchetes `[` `]`, comillas y tolera llaves `{` `}` (balanceadas o truncadas).
 *   - Soporta tareas con múltiples Sprints separados por coma (rollovers como
 *     `"Sprint 9 (19/10 - 30/10), Sprint 10 (02/11 - 13/11)"`), seleccionando el
 *     Sprint activo por moda/frecuencia y desempate a favor del número de Sprint mayor.
 *   - Evita duplicar paréntesis de fechas si el título original traía rangos repetidos.
 *   - Detecta automáticamente formato `DD/MM` vs `MM/DD` para emitir `'DD Mes - DD Mes'`.
 *
 * @param {Array<Object>} rows - Filas parseadas o sanitizadas del CSV
 * @param {Object} [options={}] - Opciones adicionales (`activeSprintHint`)
 * @returns {Readonly<{
 *   sprintName: string,
 *   baseName: string,
 *   rangeLabel: string,
 *   formattedName: string,
 *   sprintNumber: number|null,
 *   detectedDateOrder: 'DD/MM'|'MM/DD'|null
 * }>} Objeto inmutable con el desglose del Sprint (coercible también a string vía `toString()`)
 */
export function extractSprintNameAndRange(rows, options = {}) {
  const emptyResult = {
    sprintName: '',
    baseName: '',
    rangeLabel: '',
    formattedName: '',
    sprintNumber: null,
    detectedDateOrder: null,
  }
  Object.defineProperty(emptyResult, 'toString', {
    value: () => '',
    enumerable: false,
  })

  if (!Array.isArray(rows) || rows.length === 0) {
    return Object.freeze(emptyResult)
  }

  // 1. Contabilizar tokens candidatos en 'Sprints' -> fallback 'List' -> fallback 'Folder'
  const tokenCounts = new Map()
  const tokenSprintNums = new Map()

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const rawVal = row['Sprints'] ?? row['sprints'] ?? row['Sprint']
    if (!rawVal) continue

    const cleanedCell = String(rawVal)
      .replace(/[\[\]{}]/g, '')
      .trim()
    if (!cleanedCell) continue

    const parts = cleanedCell
      .split(/[,;|]/)
      .map((part) => part.trim().replace(/^["']+|["']+$/g, '').trim())
      .filter((part) => Boolean(part) && part.replace(/[-—–_.\s]/g, '') !== '')

    // En filas con rollover ("Sprint 8, Sprint 9"), si el último o mayor tiene número superior,
    // todos se registran pero se prioriza frecuencia global y en empate el mayor número de Sprint.
    for (const part of parts) {
      const m = part.match(/\bsprint[-_\s]*0*(\d+)\b/i)
      const num = m ? Number.parseInt(m[1], 10) : -1
      tokenCounts.set(part, (tokenCounts.get(part) || 0) + 1)
      if (num !== -1 && !tokenSprintNums.has(part)) {
        tokenSprintNums.set(part, num)
      }
    }
  }

  let rawWinner = ''
  const hintMatch = String(options?.activeSprintHint || '').match(/\bsprint[-_\s]*0*(\d+)\b/i)
  const hintNum = hintMatch ? Number.parseInt(hintMatch[1], 10) : null

  if (tokenCounts.size > 0) {
    if (hintNum !== null) {
      for (const [candidate, num] of tokenSprintNums.entries()) {
        if (num === hintNum) {
          rawWinner = candidate
          break
        }
      }
    }

    if (!rawWinner) {
      const sorted = Array.from(tokenCounts.entries()).sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1]
        const numA = tokenSprintNums.get(a[0]) ?? -1
        const numB = tokenSprintNums.get(b[0]) ?? -1
        return numB - numA
      })
      rawWinner = sorted[0][0]
    }
  } else {
    // Fallback hacia 'List' y luego 'Folder'
    for (const colKey of ['List', 'list', 'Folder', 'folder']) {
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue
        const candidate = String(row[colKey] ?? '')
          .replace(/[\[\]{}]/g, '')
          .trim()
        if (candidate && candidate.replace(/[-—–_.\s]/g, '') !== '') {
          rawWinner = candidate
          break
        }
      }
      if (rawWinner) break
    }
  }

  if (!rawWinner) {
    return Object.freeze(emptyResult)
  }

  const sprintMatch = rawWinner.match(/\bsprint[-_\s]*0*(\d+)\b/i)
  const sprintNumber = sprintMatch ? Number.parseInt(sprintMatch[1], 10) : null

  // 2. Detectar rangos numéricos tipo (2/11 - 13/11), (11/02-11/13) o con año opcional
  const slashRangeRe =
    /\(*\s*(\d{1,2})[\/\-](\d{1,2})(?:[\/\-]\d{2,4})?\s*(?:[-–—]|al?|to)\s*(\d{1,2})[\/\-](\d{1,2})(?:[\/\-]\d{2,4})?\s*\)*/gi

  const slashMatches = Array.from(rawWinner.matchAll(slashRangeRe))
  let rangeLabel = ''
  let detectedDateOrder = null
  let baseName = rawWinner

  if (slashMatches.length > 0) {
    const first = slashMatches[0]
    const resolved = resolveShortSlashDateRange(
      Number.parseInt(first[1], 10),
      Number.parseInt(first[2], 10),
      Number.parseInt(first[3], 10),
      Number.parseInt(first[4], 10)
    )
    if (resolved) {
      rangeLabel = resolved.rangeLabel
      detectedDateOrder = resolved.detectedOrder
    }

    // Limpiar todas las apariciones de rangos numéricos para evitar paréntesis duplicados
    baseName = rawWinner.replace(slashRangeRe, ' ').replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').trim()
  } else {
    // Verificar si ya contiene un rango verbal formateado (ej. "(02 Nov - 13 Nov)")
    const verbalRangeRe =
      /\(*\s*(\d{1,2}\s+[A-Za-zÁÉÍÓÚáéíóú]{3,4}\s*[-–—]\s*\d{1,2}\s+[A-Za-zÁÉÍÓÚáéíóú]{3,4})\s*\)*/g
    const verbalMatches = Array.from(rawWinner.matchAll(verbalRangeRe))
    if (verbalMatches.length > 0) {
      rangeLabel = verbalMatches[0][1].replace(/\s+/g, ' ').trim()
      baseName = rawWinner
        .replace(verbalRangeRe, ' ')
        .replace(/\(\s*\)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    }
  }

  // Limpiar guiones colgantes al final del nombre base si el rango venía precedido por " - "
  baseName = baseName.replace(/\s*[-–—:]\s*$/, '').trim() || rawWinner.trim()

  const formattedName = rangeLabel ? `${baseName} (${rangeLabel})` : baseName

  const result = {
    sprintName: rawWinner,
    baseName,
    rangeLabel,
    formattedName,
    sprintNumber,
    detectedDateOrder,
  }

  Object.defineProperty(result, 'toString', {
    value: () => formattedName,
    enumerable: false,
  })

  return Object.freeze(result)
}

/**
 * Extrae el nombre canónico del Sprint desde las filas procesadas del CSV de ClickUp.
 * Mantiene compatibilidad 100% con los adaptadores, validadores y orquestadores existentes,
 * limpiando corchetes `[` `]`, llaves `{` `}` y soportando múltiples Sprints separados por coma.
 *
 * @param {Array<Object>} rows - Filas parseadas del archivo CSV
 * @returns {string} Nombre detectado del Sprint o cadena vacía si no fue hallado
 */
export function extractSprintNameFromClickUpRows(rows) {
  const extracted = extractSprintNameAndRange(rows)
  return extracted.sprintName || ''
}

// ============================================================================
// 6. VALIDACIÓN ESTRUCTURAL DE INTEGRIDAD CSV
// ============================================================================

/**
 * Valida la integridad estructural de un resultado de parseo CSV.
 * Regla de Dominio:
 *   - Rechaza únicamente entradas nulas, corruptas, sin cabeceras o con 0 filas de datos.
 *   - Tolera al 100% celdas vacías, exportaciones parciales (`SOLO_VISIBLES`) y
 *     columnas personalizadas nuevas agregadas durante el Sprint.
 *
 * @param {Object} parsedResult - Objeto devuelto por el motor de parseo CSV (ej. PapaParse)
 * @param {Array<Object>} [parsedResult.data] - Filas parseadas
 * @param {Object} [parsedResult.meta] - Metadatos del archivo y campos detectados
 * @param {Array<Object>} [parsedResult.errors] - Errores reportados por el parser
 * @returns {{
 *   isValid: boolean,
 *   rowCount: number,
 *   columns: string[],
 *   exportVariant: 'SOLO_VISIBLES'|'TODAS_LAS_COLUMNAS'|null,
 *   error: string | null
 * }}
 */
export function validateCsvIntegrity(parsedResult) {
  if (!parsedResult || typeof parsedResult !== 'object') {
    return {
      isValid: false,
      rowCount: 0,
      columns: [],
      exportVariant: null,
      error: 'Estructura CSV inválida o nula.',
    }
  }

  const rows = Array.isArray(parsedResult.data)
    ? parsedResult.data.filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    : []

  if (rows.length === 0) {
    return {
      isValid: false,
      rowCount: 0,
      columns: [],
      exportVariant: null,
      error: 'El archivo CSV está vacío o no contiene registros válidos.',
    }
  }

  // Verificar si el archivo está corrupto a nivel de delimitadores/comillas sin cerrar que impidan leer claves
  const rawColumns = Array.isArray(parsedResult.meta?.fields)
    ? parsedResult.meta.fields
    : Object.keys(rows[0] || {})

  const columns = rawColumns
    .map((col) => String(col ?? '').replace(/^\uFEFF/, '').trim())
    .filter(Boolean)

  if (columns.length === 0) {
    return {
      isValid: false,
      rowCount: 0,
      columns: [],
      exportVariant: null,
      error: 'No se detectaron cabeceras válidas en el archivo CSV.',
    }
  }

  const fatalQuoteError = Array.isArray(parsedResult.errors)
    ? parsedResult.errors.find(
        (err) => err?.type === 'Quotes' && err?.code === 'MissingQuotes' && rows.length <= 1
      )
    : null

  if (fatalQuoteError) {
    return {
      isValid: false,
      rowCount: 0,
      columns,
      exportVariant: null,
      error: `Archivo CSV corrupto (comillas sin cerrar): ${fatalQuoteError.message || 'formato inválido'}.`,
    }
  }

  const lowerSet = new Set(columns.map((c) => c.toLowerCase()))
  const extendedMatches = EXTENDED_CANONICAL_COLUMNS.filter((col) =>
    lowerSet.has(col.toLowerCase())
  ).length

  const exportVariant =
    columns.length >= 25 || extendedMatches >= 5
      ? CLICKUP_EXPORT_VARIANTS.TODAS_LAS_COLUMNAS
      : CLICKUP_EXPORT_VARIANTS.SOLO_VISIBLES

  return {
    isValid: true,
    rowCount: rows.length,
    columns,
    exportVariant,
    error: null,
  }
}

// ============================================================================
// 7. RE-EXPORTACIÓN COMPATIBLE DEL VOCABULARIO CANÓNICO DE ESTADOS Y TIPOS
// ============================================================================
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
