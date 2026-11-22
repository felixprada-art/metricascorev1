/**
 * ============================================================================
 * Vocabulario Canónico de Dominio: clickupStatusVocabulary.js
 * Capa: Domain / Schema
 * Descripción:
 *   Fuente Única de Verdad (Single Source of Truth) para la clasificación
 *   semántica de Estados (`Status` #4) y Tipos de Tarea (`Task Type` #1)
 *   provenientes de exportaciones CSV de ClickUp en EPIC.
 *
 *   Decisiones Operativas Ratificadas:
 *   1. 'aprobado' es el ÚNICO estado que acredita entrega final a producción
 *      (`isDeliveredToProduction: true`).
 *   2. 'pr aprobado' representa revisión de código aprobada que aguarda acción
 *      humana manual en ClickUp para pasar a las fases de QA:
 *      - `hasExitedDevelopment: true`
 *      - `isWaitingManualQaMove: true`
 *      - `isDeliveredToProduction: false` (jamás se confunde con 'aprobado' ni cae en Backlog).
 *   3. 'listo para qa' (cola previa a ejecución QA) y 'pausado' (trabajo detenido)
 *      poseen etapas explícitas y jamás caen por defecto en 'por hacer' (Backlog).
 *   4. 'Milestone' actúa estrictamente como Épica / contenedor macro (`EPIC`) y se
 *      separa de las Historias de Usuario (`Historia de usua` -> `USER_STORY`) y
 *      Tareas generales (`Task` -> `TASK`) en todos los conteos y vistas.
 *   5. Paleta cromática corporativa EPIC 100% libre de tonos morados.
 *
 *   Regla de Dominio: JavaScript puro sin dependencias externas.
 * ============================================================================
 */

/**
 * Claves canónicas inmutables para las etapas del flujo operativo en ClickUp.
 */
export const FLOW_STAGE_KEYS = Object.freeze({
  BACKLOG: 'BACKLOG',
  REJECTED: 'REJECTED',
  IN_DEVELOPMENT: 'IN_DEVELOPMENT',
  PAUSED: 'PAUSED',
  BLOCKED: 'BLOCKED',
  CODE_REVIEW: 'CODE_REVIEW',
  PR_APPROVED_WAITING_QA: 'PR_APPROVED_WAITING_QA',
  READY_FOR_QA: 'READY_FOR_QA',
  IN_QA: 'IN_QA',
  APPROVED: 'APPROVED',
  UNMAPPED: 'UNMAPPED',
})

/**
 * Orden secuencial oficial del pipeline de ingeniería para tablas, embudos y gráficos:
 * A. No Iniciado: 'por hacer'
 * B. Activo: 'rechazado', 'en progreso', 'pausado', 'bloqueado'
 * C. Terminado (Pipeline lineal): 'en revision' -> 'pr aprobado' -> 'listo para qa' -> 'en qa' -> 'aprobado'
 */
export const ORDERED_FLOW_STAGE_KEYS = Object.freeze([
  FLOW_STAGE_KEYS.BACKLOG,
  FLOW_STAGE_KEYS.REJECTED,
  FLOW_STAGE_KEYS.IN_DEVELOPMENT,
  FLOW_STAGE_KEYS.PAUSED,
  FLOW_STAGE_KEYS.BLOCKED,
  FLOW_STAGE_KEYS.CODE_REVIEW,
  FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,
  FLOW_STAGE_KEYS.READY_FOR_QA,
  FLOW_STAGE_KEYS.IN_QA,
  FLOW_STAGE_KEYS.APPROVED,
])

/**
 * Catálogo maestro de etapas de flujo con semántica operativa y tokens visuales EPIC
 * (cero tonos morados: Slate, Azul Corporativo, Ámbar, Celeste, Cian, Teal, Rosa y Esmeralda/Lima).
 */
export const CLICKUP_FLOW_STAGE_CATALOG = Object.freeze({
  [FLOW_STAGE_KEYS.BACKLOG]: Object.freeze({
    key: FLOW_STAGE_KEYS.BACKLOG,
    order: 1,
    canonicalStatus: 'por hacer',
    displayLabel: 'Por hacer',
    flowGroupLabel: 'Backlog',
    macroBucket: 'backlog',
    isBacklog: true,
    isInDevelopment: false,
    isPaused: false,
    isInPrPipeline: false,
    isWaitingManualQaMove: false,
    isQaQueue: false,
    isActiveQa: false,
    isQaStage: false,
    isRejected: false,
    hasExitedDevelopment: false,
    isDeliveredToProduction: false,
    isUnmapped: false,
    colorHex: '#64748B',
    tone: 'slate',
  }),

  [FLOW_STAGE_KEYS.IN_DEVELOPMENT]: Object.freeze({
    key: FLOW_STAGE_KEYS.IN_DEVELOPMENT,
    order: 2,
    canonicalStatus: 'en progreso',
    displayLabel: 'En progreso',
    flowGroupLabel: 'Desarrollo',
    macroBucket: 'inDevelopment',
    isBacklog: false,
    isInDevelopment: true,
    isPaused: false,
    isInPrPipeline: false,
    isWaitingManualQaMove: false,
    isQaQueue: false,
    isActiveQa: false,
    isQaStage: false,
    isRejected: false,
    hasExitedDevelopment: false,
    isDeliveredToProduction: false,
    isUnmapped: false,
    colorHex: '#EAB308',
    tone: 'yellow',
  }),

  [FLOW_STAGE_KEYS.PAUSED]: Object.freeze({
    key: FLOW_STAGE_KEYS.PAUSED,
    order: 3,
    canonicalStatus: 'pausado',
    displayLabel: 'Pausado',
    flowGroupLabel: 'Pausado',
    macroBucket: 'paused',
    isBacklog: false,
    isInDevelopment: false,
    isPaused: true,
    isInPrPipeline: false,
    isWaitingManualQaMove: false,
    isQaQueue: false,
    isActiveQa: false,
    isQaStage: false,
    isRejected: false,
    hasExitedDevelopment: false,
    isDeliveredToProduction: false,
    isUnmapped: false,
    colorHex: '#A855F7',
    tone: 'purple',
  }),

  [FLOW_STAGE_KEYS.BLOCKED]: Object.freeze({
    key: FLOW_STAGE_KEYS.BLOCKED,
    order: 5,
    canonicalStatus: 'bloqueado',
    displayLabel: 'Bloqueado',
    flowGroupLabel: 'Bloqueado',
    macroBucket: 'blocked',
    isBacklog: false,
    isInDevelopment: false,
    isPaused: false,
    isBlocked: true,
    isInPrPipeline: false,
    isWaitingManualQaMove: false,
    isQaQueue: false,
    isActiveQa: false,
    isQaStage: false,
    isRejected: false,
    hasExitedDevelopment: false,
    isDeliveredToProduction: false,
    isUnmapped: false,
    colorHex: '#EC4899',
    tone: 'pink',
  }),

  [FLOW_STAGE_KEYS.CODE_REVIEW]: Object.freeze({
    key: FLOW_STAGE_KEYS.CODE_REVIEW,
    order: 4,
    canonicalStatus: 'en revision',
    displayLabel: 'En revisión',
    flowGroupLabel: 'Revisión de código',
    macroBucket: 'inReviewOrQa',
    isBacklog: false,
    isInDevelopment: false,
    isPaused: false,
    isInPrPipeline: true,
    isWaitingManualQaMove: false,
    isQaQueue: false,
    isActiveQa: false,
    isQaStage: false,
    isRejected: false,
    hasExitedDevelopment: true,
    isDeliveredToProduction: false,
    isUnmapped: false,
    colorHex: '#D97706',
    tone: 'amber',
  }),

  [FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA]: Object.freeze({
    key: FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,
    order: 5,
    canonicalStatus: 'pr aprobado',
    displayLabel: 'PR aprobado',
    flowGroupLabel: 'Revisión OK / esperando QA',
    macroBucket: 'inReviewOrQa',
    isBacklog: false,
    isInDevelopment: false,
    isPaused: false,
    isInPrPipeline: true,
    isWaitingManualQaMove: true,
    isQaQueue: false,
    isActiveQa: false,
    isQaStage: false,
    isRejected: false,
    hasExitedDevelopment: true,
    isDeliveredToProduction: false,
    isUnmapped: false,
    colorHex: '#22C55E',
    tone: 'green',
  }),

  [FLOW_STAGE_KEYS.READY_FOR_QA]: Object.freeze({
    key: FLOW_STAGE_KEYS.READY_FOR_QA,
    order: 6,
    canonicalStatus: 'listo para qa',
    displayLabel: 'Listo para QA',
    flowGroupLabel: 'Cola QA',
    macroBucket: 'inReviewOrQa',
    isBacklog: false,
    isInDevelopment: false,
    isPaused: false,
    isInPrPipeline: false,
    isWaitingManualQaMove: false,
    isQaQueue: true,
    isActiveQa: false,
    isQaStage: true,
    isRejected: false,
    hasExitedDevelopment: true,
    isDeliveredToProduction: false,
    isUnmapped: false,
    colorHex: '#14B8A6',
    tone: 'teal',
  }),

  [FLOW_STAGE_KEYS.IN_QA]: Object.freeze({
    key: FLOW_STAGE_KEYS.IN_QA,
    order: 7,
    canonicalStatus: 'en qa',
    displayLabel: 'En QA',
    flowGroupLabel: 'QA',
    macroBucket: 'inReviewOrQa',
    isBacklog: false,
    isInDevelopment: false,
    isPaused: false,
    isInPrPipeline: false,
    isWaitingManualQaMove: false,
    isQaQueue: false,
    isActiveQa: true,
    isQaStage: true,
    isRejected: false,
    hasExitedDevelopment: true,
    isDeliveredToProduction: false,
    isUnmapped: false,
    colorHex: '#14B8A6',
    tone: 'teal',
  }),

  [FLOW_STAGE_KEYS.REJECTED]: Object.freeze({
    key: FLOW_STAGE_KEYS.REJECTED,
    order: 8,
    canonicalStatus: 'rechazado',
    displayLabel: 'Rechazado',
    flowGroupLabel: 'Retrabajo',
    macroBucket: 'rejected',
    isBacklog: false,
    isInDevelopment: false,
    isPaused: false,
    isInPrPipeline: false,
    isWaitingManualQaMove: false,
    isQaQueue: false,
    isActiveQa: false,
    isQaStage: false,
    isRejected: true,
    hasExitedDevelopment: false,
    isDeliveredToProduction: false,
    isUnmapped: false,
    colorHex: '#F97316',
    tone: 'orange',
  }),

  [FLOW_STAGE_KEYS.APPROVED]: Object.freeze({
    key: FLOW_STAGE_KEYS.APPROVED,
    order: 9,
    canonicalStatus: 'aprobado',
    displayLabel: 'Aprobado',
    flowGroupLabel: 'Aprobado',
    macroBucket: 'approved',
    isBacklog: false,
    isInDevelopment: false,
    isPaused: false,
    isInPrPipeline: false,
    isWaitingManualQaMove: false,
    isQaQueue: false,
    isActiveQa: false,
    isQaStage: false,
    isRejected: false,
    hasExitedDevelopment: true,
    isDeliveredToProduction: true,
    isUnmapped: false,
    colorHex: '#10B981',
    tone: 'emerald',
  }),

  [FLOW_STAGE_KEYS.UNMAPPED]: Object.freeze({
    key: FLOW_STAGE_KEYS.UNMAPPED,
    order: 99,
    canonicalStatus: 'sin clasificar',
    displayLabel: 'Estado no mapeado',
    flowGroupLabel: 'Sin clasificar',
    macroBucket: 'unmapped',
    isBacklog: false,
    isInDevelopment: false,
    isPaused: false,
    isInPrPipeline: false,
    isWaitingManualQaMove: false,
    isQaQueue: false,
    isActiveQa: false,
    isQaStage: false,
    isRejected: false,
    hasExitedDevelopment: false,
    isDeliveredToProduction: false,
    isUnmapped: true,
    colorHex: '#94A3B8',
    tone: 'slate',
  }),
})

/**
 * Mapa exacto de alias normalizados (minúsculas, sin tildes, espacios simples) -> `FLOW_STAGE_KEYS`.
 * Garantiza búsqueda en O(1) sin colisiones de subcadenas (ej. 'pr aprobado' jamás colisiona con 'aprobado').
 */
export const CLICKUP_STATUS_ALIAS_TO_STAGE = Object.freeze({
  // 1. Backlog
  'por hacer': FLOW_STAGE_KEYS.BACKLOG,
  'to do': FLOW_STAGE_KEYS.BACKLOG,
  todo: FLOW_STAGE_KEYS.BACKLOG,
  pendiente: FLOW_STAGE_KEYS.BACKLOG,
  pendientes: FLOW_STAGE_KEYS.BACKLOG,
  open: FLOW_STAGE_KEYS.BACKLOG,
  abierto: FLOW_STAGE_KEYS.BACKLOG,
  abierta: FLOW_STAGE_KEYS.BACKLOG,
  backlog: FLOW_STAGE_KEYS.BACKLOG,
  'en cola': FLOW_STAGE_KEYS.BACKLOG,

  // 2. Desarrollo activo
  'en progreso': FLOW_STAGE_KEYS.IN_DEVELOPMENT,
  'en curso': FLOW_STAGE_KEYS.IN_DEVELOPMENT,
  'in progress': FLOW_STAGE_KEYS.IN_DEVELOPMENT,
  desarrollo: FLOW_STAGE_KEYS.IN_DEVELOPMENT,
  'en desarrollo': FLOW_STAGE_KEYS.IN_DEVELOPMENT,
  coding: FLOW_STAGE_KEYS.IN_DEVELOPMENT,

  // 3. Pausado / Detenido (según comentario del dev)
  pausado: FLOW_STAGE_KEYS.PAUSED,
  pausada: FLOW_STAGE_KEYS.PAUSED,
  paused: FLOW_STAGE_KEYS.PAUSED,
  'en pausa': FLOW_STAGE_KEYS.PAUSED,
  'on hold': FLOW_STAGE_KEYS.PAUSED,

  // 3.B Bloqueado (según comentario del dev)
  bloqueado: FLOW_STAGE_KEYS.BLOCKED,
  bloqueada: FLOW_STAGE_KEYS.BLOCKED,
  blocked: FLOW_STAGE_KEYS.BLOCKED,

  // 4. Revisión de código (Code Review en curso)
  'en revision': FLOW_STAGE_KEYS.CODE_REVIEW,
  'in review': FLOW_STAGE_KEYS.CODE_REVIEW,
  'code review': FLOW_STAGE_KEYS.CODE_REVIEW,
  'revision de codigo': FLOW_STAGE_KEYS.CODE_REVIEW,
  'revision mr': FLOW_STAGE_KEYS.CODE_REVIEW,
  'revision pr': FLOW_STAGE_KEYS.CODE_REVIEW,

  // 5. PR Aprobado (Code review OK, esperando movimiento manual humano hacia QA)
  'pr aprobado': FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,
  'pr aprobada': FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,
  'mr aprobado': FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,
  'mr aprobada': FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,
  'pr approved': FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,
  'mr approved': FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA,

  // 6. Listo para QA (Cola de entrada a QA)
  'listo para qa': FLOW_STAGE_KEYS.READY_FOR_QA,
  'lista para qa': FLOW_STAGE_KEYS.READY_FOR_QA,
  'ready for qa': FLOW_STAGE_KEYS.READY_FOR_QA,
  'cola qa': FLOW_STAGE_KEYS.READY_FOR_QA,
  'pendiente qa': FLOW_STAGE_KEYS.READY_FOR_QA,

  // 7. En QA (Ejecución activa de pruebas / certificación)
  'en qa': FLOW_STAGE_KEYS.IN_QA,
  qa: FLOW_STAGE_KEYS.IN_QA,
  'in qa': FLOW_STAGE_KEYS.IN_QA,
  pruebas: FLOW_STAGE_KEYS.IN_QA,
  'en pruebas': FLOW_STAGE_KEYS.IN_QA,
  testing: FLOW_STAGE_KEYS.IN_QA,
  validacion: FLOW_STAGE_KEYS.IN_QA,
  uat: FLOW_STAGE_KEYS.IN_QA,
  certificacion: FLOW_STAGE_KEYS.IN_QA,

  // 8. Rechazado / Retrabajo
  rechazado: FLOW_STAGE_KEYS.REJECTED,
  rechazada: FLOW_STAGE_KEYS.REJECTED,
  rejected: FLOW_STAGE_KEYS.REJECTED,
  devuelto: FLOW_STAGE_KEYS.REJECTED,
  devuelta: FLOW_STAGE_KEYS.REJECTED,
  'cambios solicitados': FLOW_STAGE_KEYS.REJECTED,
  'changes requested': FLOW_STAGE_KEYS.REJECTED,

  // 9. Aprobado (ÚNICO estado oficial de entrega final a producción en EPIC)
  aprobado: FLOW_STAGE_KEYS.APPROVED,
  aprobada: FLOW_STAGE_KEYS.APPROVED,
  approved: FLOW_STAGE_KEYS.APPROVED,
})

/**
 * Alias secundarios de cierre heredados únicamente para plantillas externas que no usen 'aprobado'.
 * Nunca activan `isStrictProductionApproved`, permitiendo distinguir entrega estricta EPIC vs. genérica.
 */
const LEGACY_EXTERNAL_CLOSED_ALIASES = new Set([
  'cerrado',
  'cerrada',
  'closed',
  'done',
  'completado',
  'completada',
  'finalizado',
  'finalizada',
  'resuelto',
  'resuelta',
  'produccion',
  'desplegado',
])

/**
 * Claves canónicas para Tipos de Tarea (`Task Type` #1) en ClickUp.
 */
export const TASK_TYPE_KEYS = Object.freeze({
  BUG: 'BUG',
  EPIC: 'EPIC',
  USER_STORY: 'USER_STORY',
  TASK: 'TASK',
})

/**
 * Catálogo maestro de Tipos de Tarea con separación estricta entre Épicas (`Milestone`),
 * Historias de Usuario (`Historia de usua`), Bugs (`Error`) y Tareas generales (`Task`).
 */
export const CLICKUP_TASK_TYPE_CATALOG = Object.freeze({
  [TASK_TYPE_KEYS.BUG]: Object.freeze({
    key: TASK_TYPE_KEYS.BUG,
    displayLabel: 'Bug',
    shortLabel: 'Bug',
    pluralLabel: 'Bugs',
    isBug: true,
    isEpic: false,
    isUserStory: false,
    isGeneralTask: false,
    isMacroContainer: false,
    colorHex: '#F43F5E',
  }),
  [TASK_TYPE_KEYS.EPIC]: Object.freeze({
    key: TASK_TYPE_KEYS.EPIC,
    displayLabel: 'Épica',
    shortLabel: 'Épica',
    pluralLabel: 'Épicas',
    isBug: false,
    isEpic: true,
    isUserStory: false,
    isGeneralTask: false,
    isMacroContainer: true,
    colorHex: '#0090FF',
  }),
  [TASK_TYPE_KEYS.USER_STORY]: Object.freeze({
    key: TASK_TYPE_KEYS.USER_STORY,
    displayLabel: 'Historia de Usuario',
    shortLabel: 'HU',
    pluralLabel: 'Historias',
    isBug: false,
    isEpic: false,
    isUserStory: true,
    isGeneralTask: false,
    isMacroContainer: false,
    colorHex: '#00E5FF',
  }),
  [TASK_TYPE_KEYS.TASK]: Object.freeze({
    key: TASK_TYPE_KEYS.TASK,
    displayLabel: 'Tarea',
    shortLabel: 'Tarea',
    pluralLabel: 'Tareas',
    isBug: false,
    isEpic: false,
    isUserStory: false,
    isGeneralTask: true,
    isMacroContainer: false,
    colorHex: '#BBF900',
  }),
})

/**
 * Normaliza cualquier texto de estado o tipo eliminando corchetes, comillas,
 * marcas BOM, tildes/diacríticos, convirtiendo a minúsculas y colapsando espacios múltiples.
 *
 * Ejemplo: `"  En Revisión  "` -> `"en revision"`, `"[Error]"` -> `"error"`.
 *
 * @param {unknown} rawValue - Valor crudo proveniente del CSV
 * @returns {string} Clave normalizada en minúsculas sin acentos ni envoltorios
 */
export function normalizeClickUpVocabularyKey(rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return ''
  }

  return String(rawValue)
    .replace(/[\[\]"'\uFEFF\u200B-\u200D]/g, '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

/**
 * Variantes directas prioritarias y conjunto normalizado de alias para localizar
 * la columna de Tipo de Tarea en cualquier exportación CSV de ClickUp.
 */
const DIRECT_TASK_TYPE_COLUMN_KEYS = Object.freeze([
  'Task Type',
  'task_type',
  'Task type',
  'Type',
  'type',
  'Tipo',
  'tipo',
  'Tipo de tarea',
  'Tipo de Tarea',
])

const NORMALIZED_TASK_TYPE_HEADER_ALIASES = new Set([
  'task type',
  'task_type',
  'tasktype',
  'type',
  'tipo',
  'tipo de tarea',
  'tipo tarea',
  'tipo de entregable',
  'custom task type',
])

function isFlexibleTaskTypeHeaderKey(rawKey) {
  if (!rawKey) return false
  const cleaned = String(rawKey)
    .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*\((?:drop\s*down|dropdown|custom|short\s*text|text|labels?)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()

  return NORMALIZED_TASK_TYPE_HEADER_ALIASES.has(cleaned)
}

/**
 * Extrae el valor crudo de `Status` permitiendo recibir tanto una cadena como una fila completa.
 *
 * @param {unknown} statusOrRow - Cadena del estado o fila de ClickUp (`row['Status']`)
 * @returns {string}
 */
function extractRawStatus(statusOrRow) {
  if (statusOrRow && typeof statusOrRow === 'object') {
    return String(statusOrRow['Status'] ?? statusOrRow['status'] ?? '').trim()
  }
  return String(statusOrRow ?? '').trim()
}

/**
 * Extrae el valor crudo de `Task Type` permitiendo recibir tanto una cadena como una fila completa,
 * soportando variantes de cabecera en inglés/español y exportaciones de "Columnas Visibles".
 *
 * @param {unknown} typeOrRow - Cadena del tipo o fila de ClickUp (`row['Task Type']`, `row['Tipo']`, etc.)
 * @returns {string}
 */
export function extractRawTaskType(typeOrRow) {
  if (typeOrRow && typeof typeOrRow === 'object') {
    for (const candidateKey of DIRECT_TASK_TYPE_COLUMN_KEYS) {
      const candidateVal = typeOrRow[candidateKey]
      if (candidateVal !== undefined && candidateVal !== null) {
        const trimmed = String(candidateVal).trim()
        if (trimmed) return trimmed
      }
    }

    for (const key of Object.keys(typeOrRow)) {
      if (isFlexibleTaskTypeHeaderKey(key)) {
        const val = typeOrRow[key]
        if (val !== undefined && val !== null) {
          const trimmed = String(val).trim()
          if (trimmed) return trimmed
        }
      }
    }

    return ''
  }
  return String(typeOrRow ?? '').trim()
}

/**
 * Resuelve el descriptor canónico completo para cualquier estado de ClickUp.
 *
 * Reglas:
 *   - Mapea de forma exacta `'por hacer'`, `'en progreso'`, `'pausado'`, `'en revision'`,
 *     `'pr aprobado'`, `'listo para qa'`, `'en qa'`, `'rechazado'` y `'aprobado'`.
 *   - Si recibe un estado desconocido, devuelve un descriptor `UNMAPPED` conservando
 *     su etiqueta original en `rawStatus`, evitando inflar falsamente el Backlog.
 *
 * @param {unknown} statusOrRow - Valor de la columna `Status` (#4) o fila completa
 * @param {Object} [options={}] - Opciones avanzadas
 * @param {boolean} [options.allowLegacyClosedAliases=false] - Si `true`, homologa 'done'/'cerrado' a `APPROVED`
 * @returns {Object} Descriptor inmutable de etapa de flujo
 */
export function resolveClickUpStatusDescriptor(statusOrRow, options = {}) {
  const rawStatus = extractRawStatus(statusOrRow)
  const normalizedKey = normalizeClickUpVocabularyKey(rawStatus)

  if (!normalizedKey) {
    return CLICKUP_FLOW_STAGE_CATALOG[FLOW_STAGE_KEYS.UNMAPPED]
  }

  const stageKey = CLICKUP_STATUS_ALIAS_TO_STAGE[normalizedKey]
  if (stageKey) {
    return CLICKUP_FLOW_STAGE_CATALOG[stageKey]
  }

  if (options?.allowLegacyClosedAliases === true && LEGACY_EXTERNAL_CLOSED_ALIASES.has(normalizedKey)) {
    return CLICKUP_FLOW_STAGE_CATALOG[FLOW_STAGE_KEYS.APPROVED]
  }

  return Object.freeze({
    ...CLICKUP_FLOW_STAGE_CATALOG[FLOW_STAGE_KEYS.UNMAPPED],
    canonicalStatus: normalizedKey,
    displayLabel: rawStatus,
  })
}

/**
 * Determina si el estado acredita entrega final a producción (`aprobado`).
 * Regla Ratificada: `'pr aprobado'` devuelve `false`; únicamente `'aprobado'` devuelve `true`.
 *
 * @param {unknown} statusOrRow - Estado o fila de ClickUp
 * @param {Object} [options={}] - `{ allowLegacyClosedAliases: false }`
 * @returns {boolean} `true` exclusivamente cuando está entregado a producción
 */
export function isProductionDeliveredStatus(statusOrRow, options = {}) {
  return resolveClickUpStatusDescriptor(statusOrRow, options).isDeliveredToProduction
}

/**
 * Determina si la tarea ya salió técnicamente de la fase de desarrollo
 * (`en revision`, `pr aprobado`, `listo para qa`, `en qa` o `aprobado`).
 *
 * @param {unknown} statusOrRow - Estado o fila de ClickUp
 * @returns {boolean}
 */
export function hasExitedDevelopmentStatus(statusOrRow) {
  return resolveClickUpStatusDescriptor(statusOrRow).hasExitedDevelopment
}

/**
 * Determina si la tarea está en `'pr aprobado'` (revisión de código superada,
 * esperando acción manual en ClickUp para pasar a QA).
 *
 * @param {unknown} statusOrRow - Estado o fila de ClickUp
 * @returns {boolean}
 */
export function isWaitingManualQaMoveStatus(statusOrRow) {
  return resolveClickUpStatusDescriptor(statusOrRow).isWaitingManualQaMove
}

/**
 * Determina si la tarea se encuentra en cola de QA (`listo para qa`) o en prueba activa (`en qa`).
 *
 * @param {unknown} statusOrRow - Estado o fila de ClickUp
 * @returns {boolean}
 */
export function isQaStageStatus(statusOrRow) {
  return resolveClickUpStatusDescriptor(statusOrRow).isQaStage
}

/**
 * Determina si el estado corresponde a rechazo / retrabajo (`rechazado`).
 *
 * @param {unknown} statusOrRow - Estado o fila de ClickUp
 * @returns {boolean}
 */
export function isRejectedStatus(statusOrRow) {
  return resolveClickUpStatusDescriptor(statusOrRow).isRejected
}

/**
 * Determina si el estado corresponde a trabajo detenido (`pausado`).
 *
 * @param {unknown} statusOrRow - Estado o fila de ClickUp
 * @returns {boolean}
 */
export function isPausedStatus(statusOrRow) {
  return resolveClickUpStatusDescriptor(statusOrRow).isPaused
}

/**
 * Determina si el estado corresponde a trabajo bloqueado (`bloqueado`).
 *
 * @param {unknown} statusOrRow - Estado o fila de ClickUp
 * @returns {boolean}
 */
export function isBlockedStatus(statusOrRow) {
  return resolveClickUpStatusDescriptor(statusOrRow).isBlocked
}

/**
 * Determina si el estado corresponde estrictamente a Backlog (`por hacer`).
 *
 * @param {unknown} statusOrRow - Estado o fila de ClickUp
 * @returns {boolean}
 */
export function isBacklogStatus(statusOrRow) {
  return resolveClickUpStatusDescriptor(statusOrRow).isBacklog
}

/**
 * Determina si el estado corresponde a construcción activa (`en progreso`).
 *
 * @param {unknown} statusOrRow - Estado o fila de ClickUp
 * @returns {boolean}
 */
export function isInDevelopmentStatus(statusOrRow) {
  return resolveClickUpStatusDescriptor(statusOrRow).isInDevelopment
}

/**
 * Clasifica el Tipo de Tarea (`Task Type` #1) resolviendo:
 *   - `'Error'` / `'Bug'` -> `BUG`
 *   - `'Milestone'` / `'Epic'` / `'Épica'` -> `EPIC` (contenedor macro, separado de HU)
 *   - `'Historia de usua'` (truncado de 16 caracteres de ClickUp) / `'Historia de usuario'` / `'HU'` -> `USER_STORY`
 *   - `'Task'` / `'Tarea'` (o valor genérico) -> `TASK`
 *
 * @param {unknown} typeOrRow - Cadena `Task Type` o fila de ClickUp
 * @returns {Object} Descriptor inmutable de `CLICKUP_TASK_TYPE_CATALOG`
 */
const EPIC_TASK_TYPE_VALUES = new Set([
  'hito',
  'hitos',
  'milestone',
  'milestones',
  'epic',
  'epics',
  'epica',
  'epicas',
  'epica / hito',
  'goal',
  'goals',
  'initiative',
  'initiatives',
])
const BUG_TASK_TYPE_VALUES = new Set([
  'error',
  'errores',
  'bug',
  'bugs',
  'bug / error',
  'defecto',
  'defectos',
  'fallo',
  'fallos',
  'incidencia',
  'incidencias',
])
const USER_STORY_TASK_TYPE_VALUES = new Set([
  'historia de usua',
  'historia de usuario',
  'historias de usuario',
  'user story',
  'user stories',
  'hu',
])
const GENERAL_TASK_TYPE_VALUES = new Set([
  'task',
  'tasks',
  'tarea',
  'tareas',
  'tarea tecnica',
  'subtask',
  'subtarea',
])

/**
 * Salvaguarda de NO-Bug (Nivel 2):
 * Verbos y sustantivos iniciales de análisis o desarrollo que jamás deben clasificarse
 * como Bug por heurística de título cuando `Task Type` / `Type` viene vacío.
 * Admite prefijo numérico opcional (ej. "05 - Revisión de ...").
 */
const NON_DEFECT_LEADING_VERB_RE =
  /^(?:\[?\d+\]?\s*[-–—:.]\s*)?(revisi[oó]n|revisar|an[aá]lisis|analizar|definici[oó]n|definir|documentaci[oó]n|documentar|investigaci[oó]n|investigar|diagn[oó]stico|auditor[ií]a|estandarizaci[oó]n|evaluaci[oó]n|agregar|a[nñ]adir|crear|implementar|actualizar|desarrollar|integrar|configurar|dise[nñ]ar|construir|migrar|habilitar|incluir|incorporar|optimizar|refactorizar|mejorar|maquetar)\b/i

/**
 * Prefijos compuestos de módulos funcionales reportados por QA seguidos de `-` o `:`.
 */
const QA_MODULE_PREFIX_RE =
  /^(perfil(?:\s+de\s+usuario)?|mi\s+perfil|trade|retiros?|seguridad|registro(?:\s+(?:de\s+)?usuario)?|notificaciones|env[ií]os(?:\s+de\s+epic)?|historial|dashboard|m[eé]todos?\s+de\s+pago|autenticaci[oó]n|ingreso(?:\s+cripto)?|login|home|billetera|wallet|kyc|transferencias?|recargas?)\s*[-–—:]+\s*(.+)$/i

/**
 * Síntomas negativos característicos de incidencias reportadas por QA cuando `Type` viene vacío.
 */
const NEGATIVE_BUG_SYMPTOM_RE =
  /\b(?:desbord(?:e|ad[oa]s?)\b|incomplet[oa]s?\b|duplicad[oa]s?\b|permite\s+duplicar\b|bloqueo\b|bloquead[oa]s?\b|no\s+(?:se\s+)?(?:visualiza\w*|muestra\w*|indica\w*|permite\w*|env[ií]a\w*|llega\w*|carga\w*|funciona\w*)|solo\s+(?:visualiza|muestra)\b|se\s+refleja\s+pendiente\b|queda\s+pre\s*registrad[oa]s?\b|url\s+inactiva\b)/i

export function classifyClickUpTaskType(typeOrRow) {
  let rowObj = null
  let rawType = ''
  if (typeOrRow && typeof typeOrRow === 'object') {
    rowObj = typeOrRow
    rawType = extractRawTaskType(typeOrRow)
  } else {
    rawType = String(typeOrRow ?? '').trim()
  }

  const normalized = normalizeClickUpVocabularyKey(rawType)

  // ==========================================================================
  // NIVEL 1: Columna explícita de Tipo de Tarea (`Task Type` / `Type` no vacía)
  // Respeta estrictamente el valor oficial de ClickUp (`Error`, `Bug`, `Milestone`,
  // `Historia de Usuario`, `Task`).
  // ==========================================================================
  if (normalized) {
    // 1.1 Bugs / Errores explícitos
    if (
      BUG_TASK_TYPE_VALUES.has(normalized) ||
      /\b(?:error|errores|bug|bugs|defecto|defectos|fallo|fallos|incidencia|incidencias)\b/i.test(
        normalized
      )
    ) {
      return CLICKUP_TASK_TYPE_CATALOG[TASK_TYPE_KEYS.BUG]
    }

    // 1.2 Épicas / Milestones estructurales
    if (EPIC_TASK_TYPE_VALUES.has(normalized)) {
      return CLICKUP_TASK_TYPE_CATALOG[TASK_TYPE_KEYS.EPIC]
    }

    // 1.3 Historias de Usuario (HUs)
    if (USER_STORY_TASK_TYPE_VALUES.has(normalized) || normalized.startsWith('historia de usu')) {
      return CLICKUP_TASK_TYPE_CATALOG[TASK_TYPE_KEYS.USER_STORY]
    }

    // 1.4 Tarea general explícita (`Task` / `Tarea`)
    if (GENERAL_TASK_TYPE_VALUES.has(normalized)) {
      return CLICKUP_TASK_TYPE_CATALOG[TASK_TYPE_KEYS.TASK]
    }
  }

  // ==========================================================================
  // NIVEL 2: Heurísticas de respaldo por `Task Name` y `tags`
  // (cuando `Type` viene vacío en exportaciones de "Solo columnas visibles")
  // Orden estricto: 1° Épica -> 2° Historia de Usuario -> 3° Bug (con salvaguarda NO-Bug)
  // ==========================================================================
  if (rowObj) {
    const taskTitle = String(
      rowObj['Task Name'] ?? rowObj.task_name ?? rowObj.name ?? rowObj.title ?? ''
    ).trim()

    // 2.1 Primero Épica por título
    if (/^(?:épica|epica|fase\s*\d+)\b/i.test(taskTitle)) {
      return CLICKUP_TASK_TYPE_CATALOG[TASK_TYPE_KEYS.EPIC]
    }

    // 2.2 Segundo Historia de Usuario por título (protege HUs que mencionen errores)
    if (/^(?:hu[-:\s\d]|\[hu\]|historia\b)/i.test(taskTitle)) {
      return CLICKUP_TASK_TYPE_CATALOG[TASK_TYPE_KEYS.USER_STORY]
    }

    // 2.3 Tercero Heurística de Bug con Salvaguarda de NO-Bug:
    // Ninguna tarea que inicie con verbos de análisis o desarrollo (ni directamente ni
    // inmediatamente después de un prefijo de módulo) se clasifica como Bug por título.
    const qaModuleMatch = taskTitle.match(QA_MODULE_PREFIX_RE)
    let unwrappedAfterModule = qaModuleMatch ? qaModuleMatch[2].trim() : ''
    while (unwrappedAfterModule) {
      const nestedMatch = unwrappedAfterModule.match(QA_MODULE_PREFIX_RE)
      if (!nestedMatch) break
      unwrappedAfterModule = nestedMatch[2].trim()
    }

    const startsWithNonDefectVerb = NON_DEFECT_LEADING_VERB_RE.test(taskTitle)
    const afterModuleStartsWithNonDefectVerb = Boolean(
      qaModuleMatch &&
        (NON_DEFECT_LEADING_VERB_RE.test(qaModuleMatch[2].trim()) ||
          (unwrappedAfterModule && NON_DEFECT_LEADING_VERB_RE.test(unwrappedAfterModule)))
    )
    const isNonDefectWorkTitle = startsWithNonDefectVerb || afterModuleStartsWithNonDefectVerb

    const hasExplicitDefectWord =
      !isNonDefectWorkTitle &&
      /\b(?:bug|bugs|error|errores|defecto|defectos|falla|fallas|fallo|fallos|incidencia|incidencias|hotfix)\b/i.test(
        taskTitle
      )
    const hasQaModulePrefix = Boolean(qaModuleMatch) && !isNonDefectWorkTitle
    const hasNegativeBugSymptom =
      !isNonDefectWorkTitle && NEGATIVE_BUG_SYMPTOM_RE.test(taskTitle)

    if (hasExplicitDefectWord || hasQaModulePrefix || hasNegativeBugSymptom) {
      return CLICKUP_TASK_TYPE_CATALOG[TASK_TYPE_KEYS.BUG]
    }

    const rawTags = rowObj['tags'] ?? rowObj['Tags'] ?? rowObj.tags ?? []
    const tagsArr = Array.isArray(rawTags) ? rawTags : String(rawTags).split(',')
    const hasDefectTag = tagsArr.some((t) =>
      /\b(?:bug|error|defecto|incidencia|hotfix)\b/i.test(String(t).trim())
    )
    if (hasDefectTag) {
      return CLICKUP_TASK_TYPE_CATALOG[TASK_TYPE_KEYS.BUG]
    }
  }

  // ==========================================================================
  // NIVEL 3: Fallback por defecto -> Tarea General
  // ==========================================================================
  return CLICKUP_TASK_TYPE_CATALOG[TASK_TYPE_KEYS.TASK]
}

/**
 * Predicados directos de Tipo de Tarea para calculadoras y componentes UI.
 */
export function isBugTask(typeOrRow) {
  return classifyClickUpTaskType(typeOrRow).isBug
}

export function isEpicMilestoneTask(typeOrRow) {
  return classifyClickUpTaskType(typeOrRow).isEpic
}

/**
 * Determina si una tarea es una Épica contenedora (con subtareas hijas registradas en el corte del CSV).
 * Si la épica no posee subtareas hijas en el corte actual, actúa como entregable ejecutable directo.
 *
 * @param {unknown} row - Fila de tarea
 * @returns {boolean} Verdadero si es una épica con descendientes en el CSV
 */
export function isContainerEpicTask(row) {
  if (!isEpicMilestoneTask(row)) return false
  if (row && typeof row === 'object') {
    return Number.isFinite(row.descendantCount) && row.descendantCount > 0
  }
  return true
}

export function isUserStoryTask(typeOrRow) {
  return classifyClickUpTaskType(typeOrRow).isUserStory
}

export function isGeneralTask(typeOrRow) {
  return classifyClickUpTaskType(typeOrRow).isGeneralTask
}

/**
 * Resume en una sola pasada O(N) la distribución exacta de estados del Sprint
 * sobre las 9 etapas oficiales del flujo + indicadores agregados auditables.
 *
 * @param {Array<Object>} rows - Filas del Sprint
 * @returns {Object} Conteo por etapa, lista ordenada para UI y subtotales operativos
 */
export function summarizeRowsByFlowStage(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  const countsByStage = {}

  for (const stageKey of ORDERED_FLOW_STAGE_KEYS) {
    countsByStage[stageKey] = 0
  }
  countsByStage[FLOW_STAGE_KEYS.UNMAPPED] = 0

  let deliveredCount = 0
  let exitedDevelopmentCount = 0
  let waitingManualQaMoveCount = 0
  let qaQueueAndActiveCount = 0

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue
    const descriptor = resolveClickUpStatusDescriptor(row)
    countsByStage[descriptor.key] = (countsByStage[descriptor.key] || 0) + 1

    if (descriptor.isDeliveredToProduction) deliveredCount += 1
    if (descriptor.hasExitedDevelopment) exitedDevelopmentCount += 1
    if (descriptor.isWaitingManualQaMove) waitingManualQaMoveCount += 1
    if (descriptor.isQaStage) qaQueueAndActiveCount += 1
  }

  const orderedBreakdown = ORDERED_FLOW_STAGE_KEYS.map((stageKey) => {
    const meta = CLICKUP_FLOW_STAGE_CATALOG[stageKey]
    const count = countsByStage[stageKey] || 0
    return {
      ...meta,
      count,
      percent: safeRows.length > 0 ? Math.round((count / safeRows.length) * 1000) / 10 : 0,
    }
  })

  return {
    totalRows: safeRows.length,
    countsByStage,
    orderedBreakdown,
    deliveredCount,
    exitedDevelopmentCount,
    waitingManualQaMoveCount,
    qaQueueAndActiveCount,
    backlogCount: countsByStage[FLOW_STAGE_KEYS.BACKLOG] || 0,
    inDevelopmentCount: countsByStage[FLOW_STAGE_KEYS.IN_DEVELOPMENT] || 0,
    pausedCount: countsByStage[FLOW_STAGE_KEYS.PAUSED] || 0,
    codeReviewCount: countsByStage[FLOW_STAGE_KEYS.CODE_REVIEW] || 0,
    prApprovedWaitingQaCount: countsByStage[FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA] || 0,
    readyForQaCount: countsByStage[FLOW_STAGE_KEYS.READY_FOR_QA] || 0,
    inQaCount: countsByStage[FLOW_STAGE_KEYS.IN_QA] || 0,
    rejectedCount: countsByStage[FLOW_STAGE_KEYS.REJECTED] || 0,
    approvedCount: countsByStage[FLOW_STAGE_KEYS.APPROVED] || 0,
    unmappedCount: countsByStage[FLOW_STAGE_KEYS.UNMAPPED] || 0,
  }
}

/**
 * Resume en una sola pasada O(N) el inventario exacto por Tipo de Tarea (`Task Type` #1),
 * separando estrictamente Épicas (`Milestone`) de Historias (`Historia de usua`),
 * Bugs (`Error`) y Tareas generales (`Task`).
 *
 * @param {Array<Object>} rows - Filas del Sprint
 * @returns {{ totalRows: number, bugsCount: number, epicsCount: number, userStoriesCount: number, tasksCount: number, nonEpicRowsCount: number }}
 */
export function summarizeRowsByTaskType(rows = []) {
  const safeRows = Array.isArray(rows) ? rows : []
  let bugsCount = 0
  let epicsCount = 0
  let userStoriesCount = 0
  let tasksCount = 0

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue
    const typeMeta = classifyClickUpTaskType(row)
    if (typeMeta.isBug) bugsCount += 1
    else if (typeMeta.isEpic) epicsCount += 1
    else if (typeMeta.isUserStory) userStoriesCount += 1
    else tasksCount += 1
  }

  return {
    totalRows: safeRows.length,
    bugsCount,
    epicsCount,
    userStoriesCount,
    tasksCount,
    nonEpicRowsCount: safeRows.length - epicsCount,
  }
}

/**
 * Nota canónica de gobernanza sobre `PR Aprobado` para tooltips y modales en todos los squads.
 */
export const PR_APPROVED_GOVERNANCE_NOTE =
  'PR Aprobado = rama mergeada pendiente de traspaso formal a Listo para QA; no cuenta como carga recibida ni certificación de QA.'

/**
 * Determina si una tarea o cadena de estado pertenece estrictamente a la fase
 * de certificación QA o entrega final (`Listo para QA`, `En QA` o `Aprobado`).
 * Excluye explícitamente `PR Aprobado` (`70%`).
 *
 * @param {unknown} statusOrRow
 * @returns {boolean}
 */
export function isQaOrApprovedStatus(statusOrRow) {
  const desc = resolveClickUpStatusDescriptor(statusOrRow)
  return Boolean(desc.isQaStage || desc.isDeliveredToProduction)
}

/**
 * Determina si una tarea o cadena de estado se encuentra detenida en `PR Aprobado`
 * pendiente de movimiento manual hacia `Listo para QA`.
 *
 * @param {unknown} statusOrRow
 * @returns {boolean}
 */
export function isPrApprovedWaitingQaStatus(statusOrRow) {
  const desc = resolveClickUpStatusDescriptor(statusOrRow)
  return Boolean(desc.isWaitingManualQaMove || desc.key === FLOW_STAGE_KEYS.PR_APPROVED_WAITING_QA)
}


