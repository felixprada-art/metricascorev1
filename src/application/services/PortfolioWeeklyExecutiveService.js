/**
 * ============================================================================
 * Servicio de Aplicación Puro: PortfolioWeeklyExecutiveService.js
 * Capa: Application / Services
 * Descripción:
 *   Motor determinista, serializable (< 4 KB por Sprint en Firestore) y 100% libre
 *   de jerga técnica para "Resumen Ejecutivo Semanal · Portafolio EPIC"
 *   (Hito #26.1 + #26.2 Unificado):
 *     1. Orden cronológico real regido por fechas del período (`effectiveEndDate` ->
 *        `effectiveStartDate` -> número secuencial del sprint como desempate),
 *        jamás por fecha de subida ni por badge `active` antiguo.
 *     2. Bloqueo estricto anti-inversión temporal: solo permite comparar contra
 *        sprints/cortes cronológicamente previos (`candidateIndex > currentIndex`).
 *     3. Lectura comparativa gerencial (`comparisonInsight`) sin falsas caídas
 *        rojas cuando un sprint recién iniciado se compara contra un cierre previo.
 *     4. Versionado `summaryVersion: 2` con `assigneesSummary` y `unassignedCount`,
 *        exclusión de equipos con `0` sprints, 8 estados oficiales separados y 3
 *        indicadores de Calidad QA en `0` (`"Falta campo en origen"`).
 * ============================================================================
 */

import { round } from 'lodash-es'
import { normalizePersonName, splitAssignees } from '../../domain/entities/User.js'
import {
  resolveExplicitDevEndDate,
  resolveExplicitStartDate,
} from '../../domain/schema/dateResolutionPolicy.js'
import { normalizeTaskId } from '../../domain/schema/taskHierarchy.js'
import { decompressFromFirestore } from '../../infrastructure/compression/PayloadCompressionService.js'
import { reprocessStoredSprintRows } from '../../infrastructure/csv/CsvIngestionAdapter.js'
import {
  calculateKpi03WaitTimesAndComplexity,
  extractIndividualActors,
  normalizeComplexityLevel,
  resolveCanonicalNineStatus,
  resolveDeliverableCountingUniverse,
} from '../metrics/CoreAgileMetricsCalculatorPart1.js'
import { calculateDeepBugQualityIndicators } from '../metrics/BugQualityDeepIndicatorsCalculator.js'
import {
  consolidateAppWebSprintHours,
  isAppWebContext,
} from '../metrics/appWebHoursConsolidator.js'
import {
  formatCleanSprintTitle,
  resolveSprintCsvBadgeData,
} from '../utils/sprintTitleFormatter.js'

export const WEEKLY_COMPARISON_MODES = Object.freeze({
  VS_PREVIOUS_SPRINT: 'vs_previous_sprint',
  VS_PREVIOUS_WEEK: 'vs_previous_week',
})

export const WEEKLY_CUT_SELECTION_MODES = Object.freeze({
  AUTO: 'auto',
  MANUAL: 'manual',
})

export const MAX_WEEKLY_SNAPSHOTS_PER_SPRINT = 6
export const PENDING_QA_FIELD_BADGE = 'Pendiente campo QA'
export const MISSING_ORIGIN_FIELD_BADGE = PENDING_QA_FIELD_BADGE
export const COMPARISON_INFORMATIVE_NOTE =
  'Comparativa informativa entre cortes (incluye alcance nuevo o arrastre en curso; no implica retraso).'
export const EXECUTIVE_SUMMARY_VERSION = 3
export const SUMMARY_SCHEMA_VERSION = EXECUTIVE_SUMMARY_VERSION
const MAX_SERIALIZED_ASSIGNEES = 18

export const OFFICIAL_8_STATUS_SPECS = Object.freeze([
  Object.freeze({ key: 'aprobado', prop: 'approvedTasks', label: 'Aprobado', shortLabel: 'Aprobado', weight: 100 }),
  Object.freeze({ key: 'listo para qa', prop: 'readyForQaTasks', label: 'Listo QA', shortLabel: 'Listo QA', weight: 90 }),
  Object.freeze({ key: 'pr aprobado', prop: 'prApprovedTasks', label: 'PR Aprob.', shortLabel: 'PR Aprob.', weight: 70 }),
  Object.freeze({ key: 'en revision', prop: 'inReviewWithoutPrTasks', label: 'En Revisión', shortLabel: 'En Revisión', weight: 50 }),
  Object.freeze({ key: 'en progreso', prop: 'inProgressOnlyTasks', label: 'En Progreso', shortLabel: 'En Progreso', weight: 25 }),
  Object.freeze({ key: 'por hacer', prop: 'todoTasks', label: 'Por Hacer', shortLabel: 'Por Hacer', weight: 0 }),
  Object.freeze({ key: 'pausado', prop: 'pausedTasks', label: 'Pausado', shortLabel: 'Pausado', weight: 0 }),
  Object.freeze({ key: 'bloqueado', prop: 'blockedTasks', label: 'Bloqueado', shortLabel: 'Bloqueado', weight: 0 }),
])

const STATUS_WEIGHT_BY_KEY = Object.freeze({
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

const OFFICIAL_STATUS_ALIAS_MAP = Object.freeze({
  'por hacer': 'por hacer',
  pendiente: 'por hacer',
  pendientes: 'por hacer',
  'to do': 'por hacer',
  todo: 'por hacer',
  abierto: 'por hacer',
  open: 'por hacer',
  backlog: 'por hacer',
  pausado: 'pausado',
  pausada: 'pausado',
  pausados: 'pausado',
  'en pausa': 'pausado',
  paused: 'pausado',
  'on hold': 'pausado',
  bloqueado: 'bloqueado',
  bloqueada: 'bloqueado',
  bloqueados: 'bloqueado',
  blocked: 'bloqueado',
  impedido: 'bloqueado',
  rechazado: 'rechazado',
  rechazada: 'rechazado',
  rechazados: 'rechazado',
  rejected: 'rechazado',
  cancelado: 'rechazado',
  'en progreso': 'en progreso',
  'en curso': 'en progreso',
  'en desarrollo': 'en progreso',
  'in progress': 'en progreso',
  doing: 'en progreso',
  'en revision': 'en revision',
  revision: 'en revision',
  'in review': 'en revision',
  'code review': 'en revision',
  'en code review': 'en revision',
  'pr aprobado': 'pr aprobado',
  'pr aprobada': 'pr aprobado',
  'mr aprobado': 'pr aprobado',
  'mr aprobada': 'pr aprobado',
  'pr approved': 'pr aprobado',
  'mr approved': 'pr aprobado',
  'listo para qa': 'listo para qa',
  'lista para qa': 'listo para qa',
  'listo qa': 'listo para qa',
  'en qa': 'listo para qa',
  qa: 'listo para qa',
  'in qa': 'listo para qa',
  'ready for qa': 'listo para qa',
  'en pruebas': 'listo para qa',
  testing: 'listo para qa',
  aprobado: 'aprobado',
  aprobada: 'aprobado',
  aprobados: 'aprobado',
  '100% aprobado': 'aprobado',
  approved: 'aprobado',
  done: 'aprobado',
  closed: 'aprobado',
  complete: 'aprobado',
  completed: 'aprobado',
  cerrado: 'aprobado',
  finalizado: 'aprobado',
})

const TASK_TYPE_READ_ALIASES = Object.freeze([
  'tipo de tarea',
  'task type',
  'type',
  'tipo',
  'tipo tarea',
  'tipo de entregable',
  'custom task type',
])

const EMPTY_VALUE_TOKENS = new Set([
  '',
  '[]',
  '{}',
  '-',
  '--',
  '—',
  '–',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'sin asignar',
  'sin responsable',
  'unassigned',
  'sin estimar',
  'sin especificar',
  'nad',
])

const SYNTHETIC_HEADER_EXCLUSIONS = new Set([
  'primaryAssignee',
  'coAssigneesCount',
  'allAssignees',
  'assigneeInherited',
  'sprintInherited',
  'hasSubtasksInCsv',
  'subtaskCountInCsv',
  'parentEpicId',
  'parentTaskId',
  'moduleName',
  'appVersions',
  'platform',
  'isOfficialSprintTask',
  'isForeignSquadTask',
  'foreignSquadFamily',
  'foreignSquadLabel',
  'foreignOriginReason',
  'isIncongruent',
  'incongruenceType',
  'incongruenceLabel',
  'clickupPath',
  'webHuContext',
  'webLatestComment',
  'webCommentCount',
  'rawSprintsCell',
  'sprintsList',
])

const MONTH_NAME_TO_NUM = Object.freeze({
  ene: 1, enero: 1, jan: 1,
  feb: 2, febrero: 2,
  mar: 3, marzo: 3,
  abr: 4, abril: 4, apr: 4,
  may: 5, mayo: 5,
  jun: 6, junio: 6,
  jul: 7, julio: 7,
  ago: 8, agosto: 8, aug: 8,
  sep: 9, set: 9, septiembre: 9,
  oct: 10, octubre: 10,
  nov: 11, noviembre: 11,
  dic: 12, diciembre: 12, dec: 12,
})

export const BOARD_CORE_FIELDS_WHITELIST = Object.freeze([
  Object.freeze({
    key: 'assignee',
    label: 'Responsable',
    headerAliases: Object.freeze(['assignee', 'assignees', 'personas asignadas', 'responsable']),
    stageScope: 'all',
  }),
  Object.freeze({
    key: 'priority',
    label: 'Prioridad',
    headerAliases: Object.freeze(['priority', 'prioridad']),
    stageScope: 'all',
  }),
  Object.freeze({
    key: 'complexity',
    label: 'Complejidad',
    headerAliases: Object.freeze(['complejidad (drop down)', 'complejidad']),
    stageScope: 'all',
  }),
  Object.freeze({
    key: 'startDate',
    label: 'Fecha Inicio',
    headerAliases: Object.freeze(['start date', 'start date text', 'date started', 'fecha inicio']),
    stageScope: 'started',
  }),
  Object.freeze({
    key: 'devEndDate',
    label: 'Fecha Fin',
    headerAliases: Object.freeze([
      'fecha de fin (des) (date)',
      'fecha de fin (des)',
      'due date',
      'due date text',
      'fecha fin',
    ]),
    stageScope: 'post_dev',
  }),
  Object.freeze({
    key: 'mrApprover',
    label: 'Aprobador',
    headerAliases: Object.freeze(['aprobador mr (users)', 'aprobador mr', 'aprobador']),
    stageScope: 'mr_approved',
  }),
])

const QA_CUSTOM_HEADER_ALIASES = Object.freeze({
  fixId: Object.freeze([
    'id de correccion',
    'id correccion',
    'pr / fix',
    'pr/fix',
    'link pr',
    'fix id',
    'pr fix',
    'mr fix',
  ]),
  interventionCount: Object.freeze([
    'n° de intervencion',
    'n de intervencion',
    'nro de intervencion',
    'devoluciones qa',
    'devolucion qa',
    'ciclos qa',
    'ciclo de intervencion',
    'intervenciones',
    'retrabajo',
  ]),
  qaStartDate: Object.freeze([
    'fecha de inicio de qa',
    'fecha inicio qa',
    'inicio qa',
    'inicio de qa',
    'qa start date',
  ]),
  qaCloseDate: Object.freeze([
    'fecha fin de cierre del bug de qa',
    'fecha de fin de cierre del bug de qa',
    'fecha cierre bug qa',
    'aprobado qa',
    'cierre qa',
    'cierre de qa',
    'fin qa',
    'fin de qa',
    'fecha fin qa',
    'qa close date',
  ]),
  isRecurringBug: Object.freeze([
    'bug repetitivo',
    'bug reiterativo',
    'bug reabierto',
    'reabierto',
    'repetitivo',
    'regresion',
    'reincidencia',
    'reincidencia qa',
  ]),
  releaseBlockerType: Object.freeze([
    'impacto de bloqueo para salida',
    'impacto bloqueo para salida',
    'bloquea salida',
    'bloqueo para salida',
    'bloqueo de salida',
    'bloqueante de salida',
  ]),
})

const lazyComputedSummaryCache = new Map()
const decompressedRowsMemoryCache = new Map()

export function isUpToDateExecutiveSummary(summary) {
  return Boolean(
    summary &&
    summary.summaryVersion === EXECUTIVE_SUMMARY_VERSION &&
    summary.hasHydratedRows === true &&
    Array.isArray(summary.assigneesSummary) &&
    summary.qaIndicators?.indicator1?.missingOriginField === false
  )
}

// ============================================================================
// 1. VALIDACIÓN DE ENLACE AL TABLERO (`clickupUrl`)
// ============================================================================

export function validateClickUpAuditUrl(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim()
  if (!trimmed) {
    return { valid: true, normalizedUrl: '', hostLabel: '', error: '' }
  }

  const candidate =
    !trimmed.includes('://') && /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)
      ? `https://${trimmed}`
      : trimmed

  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'https:') {
      return {
        valid: false,
        normalizedUrl: '',
        hostLabel: '',
        error: 'El enlace debe iniciar con https:// (ej. https://app.clickup.com/...).',
      }
    }
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      hostLabel: parsed.hostname.toLowerCase(),
      error: '',
    }
  } catch {
    return {
      valid: false,
      normalizedUrl: '',
      hostLabel: '',
      error: 'Ingresa un enlace válido con formato https://app.clickup.com/...',
    }
  }
}

// ============================================================================
// 2. FECHAS REALES DEL PERÍODO Y NÚMERO SECUENCIAL DEL SPRINT
// ============================================================================

function normalizeHeaderToken(rawHeader) {
  return String(rawHeader ?? '')
    .replace(/^[\uFEFF\u200B-\u200D"']+|["'\uFEFF\u200B-\u200D]+$/g, '')
    .replace(/[¿?¡!]/g, '')
    .replace(/\bn\s*[°º]\b/gi, 'n°')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*\((?:drop\s*down|dropdown|short\s*text|long\s*text|text|number|date|checkbox|labels?|users?|url)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function resolveExecutiveOfficialStatus(rowOrRawStatus) {
  const raw =
    rowOrRawStatus && typeof rowOrRawStatus === 'object'
      ? rowOrRawStatus['Status'] ??
        rowOrRawStatus['Estado'] ??
        rowOrRawStatus.status ??
        rowOrRawStatus.estado ??
        ''
      : rowOrRawStatus
  const norm = normalizeHeaderToken(String(raw ?? '').replace(/[\[\]{}]/g, ''))
  const mappedKey = OFFICIAL_STATUS_ALIAS_MAP[norm]
  if (mappedKey) {
    return { key: mappedKey, weight: STATUS_WEIGHT_BY_KEY[mappedKey] ?? 0 }
  }
  return resolveCanonicalNineStatus(raw)
}

function isCellPopulatedText(rawValue) {
  if (rawValue === null || rawValue === undefined) return false
  if (Array.isArray(rawValue)) {
    return rawValue.some((entry) => isCellPopulatedText(entry))
  }
  const clean = String(rawValue)
    .replace(/^[\[\]{}"']+|[\[\]{}"']+$/g, '')
    .trim()
  if (!clean) return false
  return !EMPTY_VALUE_TOKENS.has(clean.toLowerCase())
}

export function extractSprintSequentialNumber(sprintName = '') {
  const clean = String(sprintName || '')
  const match = clean.match(/\bsprint[\s#_-]*0*(\d+)\b/i)
  if (!match) return 0
  const parsed = Number.parseInt(match[1], 10)
  return Number.isFinite(parsed) ? parsed : 0
}

export function parseSprintDateToEpochMs(rawDate = '', fallbackYear = 2026) {
  const trimmed = String(rawDate || '').trim()
  if (!trimmed) return 0
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const [y, m, d] = trimmed.slice(0, 10).split('-').map((n) => Number.parseInt(n, 10))
    const dt = new Date(y, m - 1, d, 12, 0, 0)
    return Number.isNaN(dt.getTime()) ? 0 : dt.getTime()
  }
  const dmyMatch = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/)
  if (dmyMatch) {
    const day = Number.parseInt(dmyMatch[1], 10)
    const month = Number.parseInt(dmyMatch[2], 10)
    const rawYear = dmyMatch[3] ? Number.parseInt(dmyMatch[3], 10) : fallbackYear
    const year = rawYear < 100 ? 2000 + rawYear : rawYear
    const dt = new Date(year, month - 1, day, 12, 0, 0)
    return Number.isNaN(dt.getTime()) ? 0 : dt.getTime()
  }
  const textDayMonth = trimmed.match(/^(\d{1,2})\s+([a-zA-Záéíóú]+)(?:\s+(\d{4}))?/)
  if (textDayMonth) {
    const day = Number.parseInt(textDayMonth[1], 10)
    const mKey = textDayMonth[2].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().slice(0, 3)
    const month = MONTH_NAME_TO_NUM[mKey] || 0
    const year = textDayMonth[3] ? Number.parseInt(textDayMonth[3], 10) : fallbackYear
    if (month > 0) {
      const dt = new Date(year, month - 1, day, 12, 0, 0)
      return Number.isNaN(dt.getTime()) ? 0 : dt.getTime()
    }
  }
  const fallback = Date.parse(trimmed)
  return Number.isFinite(fallback) ? fallback : 0
}

function formatEpochMsToDisplayDmy(ms) {
  if (!ms) return ''
  const dt = new Date(ms)
  if (Number.isNaN(dt.getTime())) return ''
  const d = String(dt.getDate()).padStart(2, '0')
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const y = dt.getFullYear()
  return `${d}/${m}/${y}`
}

function formatEpochMsToShortDm(ms) {
  if (!ms) return ''
  const dt = new Date(ms)
  if (Number.isNaN(dt.getTime())) return ''
  const d = String(dt.getDate()).padStart(2, '0')
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  return `${d}/${m}`
}

function inferYearFromSprintMeta(sprint) {
  for (const cand of [sprint?.endDate, sprint?.startDate, sprint?.name, sprint?.detectedSprintName, sprint?.createdAt]) {
    const m = String(cand || '').match(/\b(20\d{2})\b/)
    if (m) return Number.parseInt(m[1], 10)
  }
  return new Date().getFullYear()
}

function parseTwoDateTokensRange(startRaw, endRaw, fallbackYear) {
  const startMs = parseSprintDateToEpochMs(startRaw, fallbackYear)
  let endMs = parseSprintDateToEpochMs(endRaw, fallbackYear)
  if (!startMs || !endMs) return null

  const hasExplicitEndYear = /\b\d{4}\b/.test(endRaw)
  if (endMs < startMs && !hasExplicitEndYear) {
    endMs = parseSprintDateToEpochMs(endRaw, fallbackYear + 1)
  }
  return {
    startMs,
    endMs: endMs >= startMs ? endMs : startMs,
  }
}

function extractDateRangeFromTitleText(rawTitle = '', fallbackYear = 2026) {
  const text = String(rawTitle || '')
  const groupMatches = [
    ...(text.match(/\(([^()]+)\)/g) || []),
    ...(text.match(/\[([^\[\]]+)\]/g) || []),
  ]
  for (const group of groupMatches) {
    const inside = group.slice(1, -1).trim()
    const parts = inside.split(/\s*(?:[-–—~]|\bal\b)\s*/i)
    if (parts.length !== 2) continue
    const parsed = parseTwoDateTokensRange(parts[0], parts[1], fallbackYear)
    if (parsed) return parsed
  }

  const inlineMatch = text.match(
    /(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?|\d{4}-\d{2}-\d{2})\s*(?:[-–—~]|\bal\b)\s*(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?|\d{4}-\d{2}-\d{2})/i
  )
  if (inlineMatch) {
    return parseTwoDateTokensRange(inlineMatch[1], inlineMatch[2], fallbackYear)
  }
  return null
}

/**
 * Extrae las fechas reales efectivas del período del sprint (`effectiveStartDate` y `effectiveEndDate`),
 * respaldándose en el rango escrito en el título cuando falte alguna y jamás usando fecha de carga.
 */
export function resolveRealSprintDateRange(sprint) {
  if (!sprint) {
    return {
      startMs: 0,
      endMs: 0,
      effectiveStartDate: '',
      effectiveEndDate: '',
      startDisplay: '',
      endDisplay: '',
      shortStart: '',
      shortEnd: '',
      rangeLabel: 'Sin fechas definidas',
      shortRangeLabel: '',
    }
  }
  const refYear = inferYearFromSprintMeta(sprint)
  const fromTitle =
    extractDateRangeFromTitleText(sprint.detectedSprintName, refYear) ||
    extractDateRangeFromTitleText(sprint.name, refYear)

  const explicitStartMs = parseSprintDateToEpochMs(sprint.startDate, refYear)
  const explicitEndMs = parseSprintDateToEpochMs(sprint.endDate, refYear)

  const startMs = explicitStartMs || fromTitle?.startMs || 0
  const endMs = explicitEndMs || fromTitle?.endMs || 0
  const startDisplay = startMs ? formatEpochMsToDisplayDmy(startMs) : ''
  const endDisplay = endMs ? formatEpochMsToDisplayDmy(endMs) : ''
  const shortStart = startMs ? formatEpochMsToShortDm(startMs) : ''
  const shortEnd = endMs ? formatEpochMsToShortDm(endMs) : ''

  const rangeLabel =
    startDisplay && endDisplay
      ? `${startDisplay} – ${endDisplay}`
      : startDisplay || endDisplay || 'Sin fechas definidas'
  const shortRangeLabel =
    shortStart && shortEnd ? `${shortStart} – ${shortEnd}` : shortStart || shortEnd || ''

  return {
    startMs,
    endMs,
    effectiveStartDate: startDisplay,
    effectiveEndDate: endDisplay,
    startDisplay,
    endDisplay,
    shortStart,
    shortEnd,
    rangeLabel,
    shortRangeLabel,
  }
}

function findMatchingActualHeader(detectedHeaders, aliases) {
  for (const rawHeader of detectedHeaders) {
    const norm = normalizeHeaderToken(rawHeader)
    if (!norm) continue
    if (aliases.some((alias) => norm === alias)) {
      return rawHeader
    }
  }
  return null
}

function readRowValueByAliases(row, matchedHeader, aliases = []) {
  if (!row || typeof row !== 'object') return undefined
  if (matchedHeader && row[matchedHeader] !== undefined) {
    return row[matchedHeader]
  }
  for (const key of Object.keys(row)) {
    const normKey = normalizeHeaderToken(key)
    if (aliases.some((alias) => normKey === alias)) {
      return row[key]
    }
  }
  return undefined
}

function inferHeadersFromSprintAndRows(sprint, audit, rows) {
  const auditHeaders =
    audit?.detectedHeaders ||
    audit?.headerMeta?.detectedHeaders ||
    sprint?.ingestionAuditSummary?.detectedHeaders
  if (Array.isArray(auditHeaders) && auditHeaders.length > 0) {
    return auditHeaders.filter((h) => h && !SYNTHETIC_HEADER_EXCLUSIONS.has(String(h)))
  }

  const headerSet = new Set()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue
    for (const key of Object.keys(row)) {
      if (!SYNTHETIC_HEADER_EXCLUSIONS.has(key)) {
        headerSet.add(key)
      }
    }
  }
  return Array.from(headerSet)
}

// ============================================================================
// 3. DATOS PENDIENTES Y DESGLOSE POR RESPONSABLE (`assigneesSummary`)
// ============================================================================

function isChildDeliverableRow(row) {
  if (!row || typeof row !== 'object') return false
  const pid = normalizeTaskId(row['Parent ID'] ?? row.parentId ?? row.parentTaskId ?? '')
  return Boolean(pid)
}

function isBoardCoreFieldPopulated(row, binding) {
  const rawVal = readRowValueByAliases(row, binding.matchedHeader, binding.headerAliases)

  if (binding.key === 'assignee') {
    if (row?.assigneeInherited === true) return false
    const actors = extractIndividualActors(rawVal ?? row?.allAssignees, null)
    if (actors.length > 0) return true
    return isCellPopulatedText(row?.primaryAssignee)
  }

  if (binding.key === 'complexity') {
    return normalizeComplexityLevel(rawVal ?? row?.complexity) !== 'Sin especificar'
  }

  if (binding.key === 'startDate') {
    return Boolean(resolveExplicitStartDate(row)) || isCellPopulatedText(rawVal)
  }

  if (binding.key === 'devEndDate') {
    return Boolean(resolveExplicitDevEndDate(row)) || isCellPopulatedText(rawVal)
  }

  if (binding.key === 'mrApprover') {
    return extractIndividualActors(rawVal, null).length > 0
  }

  return isCellPopulatedText(rawVal)
}

function doesStageRequireBoardField(statusKey, stageScope) {
  if (stageScope === 'all') return true
  if (stageScope === 'started') return statusKey !== 'por hacer'
  if (stageScope === 'post_dev') {
    return (
      statusKey === 'en revision' ||
      statusKey === 'pr aprobado' ||
      statusKey === 'listo para qa' ||
      statusKey === 'aprobado'
    )
  }
  if (stageScope === 'mr_approved') {
    return (
      statusKey === 'pr aprobado' ||
      statusKey === 'listo para qa' ||
      statusKey === 'aprobado'
    )
  }
  return true
}

export function computeBoardIncompleteFieldsSummary(deliverableRows = [], detectedHeaders = []) {
  if (!Array.isArray(deliverableRows) || deliverableRows.length === 0 || detectedHeaders.length === 0) {
    return {
      incompleteFieldsCount: 0,
      incompleteTasksCount: 0,
      incompleteTasks: [],
      incompleteByField: [],
      unusedBoardFields: [],
    }
  }

  const principalRows = deliverableRows.filter((row) => !isChildDeliverableRow(row))
  const activeBindings = []
  const unusedBoardFields = []

  for (const spec of BOARD_CORE_FIELDS_WHITELIST) {
    const matchedHeader = findMatchingActualHeader(detectedHeaders, spec.headerAliases)
    if (!matchedHeader) continue

    const hasAdoptedUsage = deliverableRows.some((r) =>
      isBoardCoreFieldPopulated(r, { ...spec, matchedHeader })
    )
    if (!hasAdoptedUsage) {
      unusedBoardFields.push(spec.label)
      continue
    }
    activeBindings.push({ ...spec, matchedHeader, emptyCount: 0 })
  }

  const incompleteTasks = []
  for (const row of principalRows) {
    const statusDesc = resolveExecutiveOfficialStatus(row)
    const missingForTask = []
    for (const binding of activeBindings) {
      if (!doesStageRequireBoardField(statusDesc.key, binding.stageScope)) {
        continue
      }
      if (!isBoardCoreFieldPopulated(row, binding)) {
        binding.emptyCount += 1
        missingForTask.push(binding.label)
      }
    }
    if (missingForTask.length > 0) {
      incompleteTasks.push({
        taskId: String(row['Task ID'] ?? row.taskId ?? '').trim() || '—',
        taskName: String(row['Task Name'] ?? row.taskName ?? 'Entregable').trim().slice(0, 56),
        missingFields: missingForTask,
      })
    }
  }

  let incompleteFieldsCount = 0
  const incompleteByField = []
  for (const binding of activeBindings) {
    if (binding.emptyCount > 0) {
      incompleteFieldsCount += binding.emptyCount
      incompleteByField.push({
        key: binding.key,
        label: binding.label,
        count: binding.emptyCount,
      })
    }
  }
  incompleteByField.sort((a, b) => b.count - a.count)

  return {
    incompleteFieldsCount,
    incompleteTasksCount: incompleteTasks.length,
    incompleteTasks: incompleteTasks.slice(0, 8),
    incompleteByField,
    unusedBoardFields,
  }
}

function resolveRowAssigneeNames(row) {
  if (!row || typeof row !== 'object') return []
  const rawExplicit =
    row['Assignee'] ??
    row['Assignees'] ??
    row['Personas asignadas'] ??
    row.assignee ??
    (row.assigneeInherited ? '' : row.allAssignees ?? row.primaryAssignee ?? '')

  const split = splitAssignees(rawExplicit)
  if (split.length === 1 && split[0] === 'Sin asignar') {
    return []
  }
  return split
}

export function computeSprintAssigneesSummary(deliverableRows = []) {
  if (!Array.isArray(deliverableRows) || deliverableRows.length === 0) {
    return { assigneesSummary: [], unassignedCount: 0 }
  }

  const byPersonKey = new Map()
  let unassignedCount = 0

  for (const row of deliverableRows) {
    const statusDesc = resolveExecutiveOfficialStatus(row)
    const weight = STATUS_WEIGHT_BY_KEY[statusDesc.key] ?? 0
    const names = resolveRowAssigneeNames(row)

    if (names.length === 0) {
      unassignedCount += 1
      continue
    }

    const seenInRow = new Set()
    for (const displayName of names) {
      const personKey = normalizePersonName(displayName)
      if (!personKey || seenInRow.has(personKey)) continue
      seenInRow.add(personKey)

      if (!byPersonKey.has(personKey)) {
        byPersonKey.set(personKey, {
          name: displayName,
          count: 0,
          weightedSum: 0,
          approvedCount: 0,
          inCourseCount: 0,
          blockedCount: 0,
        })
      }

      const acc = byPersonKey.get(personKey)
      acc.count += 1
      acc.weightedSum += weight
      if (statusDesc.key === 'aprobado') acc.approvedCount += 1
      else if (statusDesc.key === 'bloqueado') acc.blockedCount += 1
      else if (weight > 0) acc.inCourseCount += 1
    }
  }

  const assigneesSummary = Array.from(byPersonKey.values())
    .map((entry) => ({
      name: entry.name,
      count: entry.count,
      progressPct: entry.count > 0 ? round(entry.weightedSum / entry.count, 1) : 0,
      approvedCount: entry.approvedCount,
      inCourseCount: entry.inCourseCount,
      blockedCount: entry.blockedCount,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count
      if (b.progressPct !== a.progressPct) return b.progressPct - a.progressPct
      return a.name.localeCompare(b.name)
    })
    .slice(0, MAX_SERIALIZED_ASSIGNEES)

  return {
    assigneesSummary,
    unassignedCount,
  }
}

// ============================================================================
// 4. INDICADORES DE CALIDAD QA (BUGS RESUELTOS EN VIVO + PENDIENTE CAMPO QA)
// ============================================================================

export function isExecutableBugRow(row) {
  if (!row || typeof row !== 'object' || row.isEpic === true) return false
  const explicitType =
    row.rawTaskType ||
    readRowValueByAliases(row, null, TASK_TYPE_READ_ALIASES) ||
    row.agileTaskType ||
    ''
  const normType = normalizeHeaderToken(String(explicitType).replace(/[\[\]{}]/g, ''))
  if (!normType) return false
  return /\b(?:bug|bugs|error|errores|defecto|defectos|defect)\b/.test(normType)
}

export function computeLiveBugsResolvedIndicator(deliverableRows = []) {
  const safeRows = Array.isArray(deliverableRows) ? deliverableRows : []
  const bugRows = safeRows.filter(isExecutableBugRow)
  const totalBugs = bugRows.length

  if (totalBugs === 0) {
    return {
      id: 'qa_1',
      label: 'Bugs Resueltos',
      value: 0,
      resolvedBugs: 0,
      totalBugs: 0,
      resolvedPct: 0,
      isZeroBugs: true,
      displayValue: '0 / 0 · Sin bugs',
      badgeLabel: '',
      missingOriginField: false,
      executiveNote:
        'No se registran entregables de tipo Bug, Error o Defecto en este corte.',
    }
  }

  const resolvedBugs = bugRows.filter(
    (row) => resolveExecutiveOfficialStatus(row).key === 'aprobado'
  ).length
  const resolvedPct = round((resolvedBugs / totalBugs) * 100, 0)

  return {
    id: 'qa_1',
    label: 'Bugs Resueltos',
    value: resolvedBugs,
    resolvedBugs,
    totalBugs,
    resolvedPct,
    isZeroBugs: false,
    displayValue: `${resolvedBugs} / ${totalBugs}`,
    badgeLabel: `${resolvedPct}% Aprobado`,
    missingOriginField: false,
    executiveNote: `${resolvedBugs} de ${totalBugs} bugs ejecutables ('Error', 'Bug' o 'Defecto') en estado 100% Aprobado (${resolvedPct}%).`,
  }
}

function buildDefaultPendingQaSecondaryIndicators() {
  return {
    indicator2: {
      id: 'qa_2',
      label: 'Tiempo Resolución QA',
      value: 0,
      displayValue: '0d',
      missingOriginField: true,
      badgeLabel: PENDING_QA_FIELD_BADGE,
      executiveNote:
        'Pendiente campo QA: se activará al registrar Inicio QA y Fin QA del bug en el tablero.',
    },
    indicator3: {
      id: 'qa_3',
      label: 'Bugs Reabiertos',
      value: 0,
      displayValue: '0',
      missingOriginField: true,
      badgeLabel: PENDING_QA_FIELD_BADGE,
      executiveNote:
        'Pendiente campo QA: se activará al registrar Reincidencia QA e impacto de bloqueo para salida.',
    },
  }
}

function buildDefaultMissingQaIndicators() {
  const secondary = buildDefaultPendingQaSecondaryIndicators()
  return {
    indicator1: computeLiveBugsResolvedIndicator([]),
    indicator2: secondary.indicator2,
    indicator3: secondary.indicator3,
  }
}

export function computeSprintQaIndicatorsSummary(
  rows = [],
  detectedHeaders = [],
  audit = null,
  liveDeliverableRows = null
) {
  const bugUniverse = Array.isArray(liveDeliverableRows)
    ? liveDeliverableRows
    : Array.isArray(rows)
      ? resolveDeliverableCountingUniverse(rows).deliverableRows
      : []
  const ind1 = computeLiveBugsResolvedIndicator(bugUniverse)
  const secondaryDefaults = buildDefaultPendingQaSecondaryIndicators()

  if (!Array.isArray(rows) || rows.length === 0 || detectedHeaders.length === 0) {
    return {
      indicator1: ind1,
      indicator2: secondaryDefaults.indicator2,
      indicator3: secondaryDefaults.indicator3,
    }
  }

  const hasHeader = (key) =>
    Boolean(findMatchingActualHeader(detectedHeaders, QA_CUSTOM_HEADER_ALIASES[key]))
  const hasInd2Headers = hasHeader('qaStartDate') && hasHeader('qaCloseDate')
  const hasInd3Headers = hasHeader('isRecurringBug')

  if (!hasInd2Headers && !hasInd3Headers) {
    return {
      indicator1: ind1,
      indicator2: secondaryDefaults.indicator2,
      indicator3: secondaryDefaults.indicator3,
    }
  }

  const deepPack = calculateDeepBugQualityIndicators(rows, {
    allSprintRows: rows,
    rawHeaders: detectedHeaders,
    ingestionAudit: audit,
  })

  const ind2AvgDays = round(Number(deepPack.indicator2?.avgEndToEndDays || 0), 1)
  const ind2 = hasInd2Headers && deepPack.indicator2?.isFullyActive
    ? {
      id: 'qa_2',
      label: 'Tiempo Resolución QA',
      value: ind2AvgDays,
      displayValue: `${ind2AvgDays}d`,
      missingOriginField: false,
      badgeLabel: `${deepPack.indicator2.measuredQaEndToEndBugsCount || 0} evaluados`,
      executiveNote: 'Promedio de días entre el inicio de validación QA y el cierre certificado del bug.',
    }
    : secondaryDefaults.indicator2

  const ind3Recurring = Number(deepPack.indicator3?.recurringBugsCount || 0)
  const ind3Blockers = Number(deepPack.indicator3?.totalBlockersCount || 0)
  const ind3 = hasInd3Headers && deepPack.indicator3?.isFullyActive
    ? {
      id: 'qa_3',
      label: 'Bugs Reabiertos',
      value: ind3Recurring,
      displayValue: `${ind3Recurring}`,
      missingOriginField: false,
      badgeLabel: `${ind3Blockers} bloq. salida`,
      executiveNote: 'Cantidad de bugs reabiertos o reincidentes e impacto de bloqueo para salida a producción.',
    }
    : secondaryDefaults.indicator3

  return { indicator1: ind1, indicator2: ind2, indicator3: ind3 }
}

// ============================================================================
// 5. LOS 8 ESTADOS OFICIALES SEPARADOS Y RESUMEN LIGERO (< 4 KB)
// ============================================================================

function isHighOrUrgentPriority(rawPriority) {
  const norm = normalizeHeaderToken(rawPriority)
  if (!norm) return false
  return (
    norm.includes('urgent') ||
    norm.includes('alta') ||
    norm.includes('high') ||
    norm.includes('critic') ||
    norm === '1' ||
    norm === '2'
  )
}

function evaluateOfficialEightStatuses(deliverableRows = []) {
  const counts = {
    approvedTasks: 0,
    readyForQaTasks: 0,
    prApprovedTasks: 0,
    inReviewWithoutPrTasks: 0,
    inProgressOnlyTasks: 0,
    todoTasks: 0,
    pausedTasks: 0,
    blockedTasks: 0,
    rejectedTasks: 0,
    urgentBlockedTasks: 0,
  }

  for (const row of deliverableRows) {
    const desc = resolveExecutiveOfficialStatus(row)
    const rawPriority = row['Priority'] ?? row.Prioridad ?? row.priority ?? ''

    if (desc.key === 'aprobado') counts.approvedTasks += 1
    else if (desc.key === 'listo para qa') counts.readyForQaTasks += 1
    else if (desc.key === 'pr aprobado') counts.prApprovedTasks += 1
    else if (desc.key === 'en revision') counts.inReviewWithoutPrTasks += 1
    else if (desc.key === 'en progreso') counts.inProgressOnlyTasks += 1
    else if (desc.key === 'pausado') counts.pausedTasks += 1
    else if (desc.key === 'bloqueado') {
      counts.blockedTasks += 1
      if (isHighOrUrgentPriority(rawPriority)) counts.urgentBlockedTasks += 1
    } else if (desc.key === 'rechazado') counts.rejectedTasks += 1
    else counts.todoTasks += 1
  }

  const totalTasks = deliverableRows.length
  const weightedSum =
    counts.approvedTasks * 100 +
    counts.readyForQaTasks * 90 +
    counts.prApprovedTasks * 70 +
    counts.inReviewWithoutPrTasks * 50 +
    counts.inProgressOnlyTasks * 25

  const progress = totalTasks > 0 ? round(weightedSum / totalTasks, 1) : 0
  const statusBreakdown = OFFICIAL_8_STATUS_SPECS.map((spec) => {
    const count = counts[spec.prop] || 0
    return {
      key: spec.key,
      label: spec.label,
      shortLabel: spec.shortLabel,
      weight: spec.weight,
      count,
      pct: totalTasks > 0 ? round((count / totalTasks) * 100, 1) : 0,
    }
  })

  return {
    ...counts,
    totalTasks,
    progress,
    statusBreakdown,
  }
}

export function computeSprintExecutiveWeeklySummary({
  sprint = {},
  rows = null,
  audit = null,
  qaRows = null,
  qaAudit = null,
} = {}) {
  const badgeInfo = resolveSprintCsvBadgeData({ sprint, audit })
  const isCompleteCut = Boolean(badgeInfo?.isAllColumns)
  const hasRows = Array.isArray(rows) && rows.length > 0

  if (!hasRows) {
    if (isUpToDateExecutiveSummary(sprint?.executiveWeeklySummary)) {
      return sprint.executiveWeeklySummary
    }

    const fallbackTotal = Number(sprint?.metrics?.total || sprint?.rowCount || 0)
    const fallbackDoneMatch = String(sprint?.metrics?.totalSubtitle || '').match(/(\d+)/)
    const fallbackApproved = Math.min(
      fallbackTotal,
      fallbackDoneMatch ? Number.parseInt(fallbackDoneMatch[1], 10) : 0
    )
    const fallbackInProgress = Math.max(0, fallbackTotal - fallbackApproved)
    const fallbackBreakdown = OFFICIAL_8_STATUS_SPECS.map((spec) => {
      const cnt =
        spec.key === 'aprobado'
          ? fallbackApproved
          : spec.key === 'en progreso'
            ? fallbackInProgress
            : 0
      return {
        key: spec.key,
        label: spec.label,
        shortLabel: spec.shortLabel,
        weight: spec.weight,
        count: cnt,
        pct: fallbackTotal > 0 ? round((cnt / fallbackTotal) * 100, 1) : 0,
      }
    })

    return {
      summaryVersion: EXECUTIVE_SUMMARY_VERSION,
      schemaVersion: EXECUTIVE_SUMMARY_VERSION,
      isAllColumns: isCompleteCut,
      hasHydratedRows: false,
      progress: round(Number(sprint?.progress || 0), 1),
      totalTasks: fallbackTotal,
      approvedTasks: fallbackApproved,
      readyForQaTasks: 0,
      prApprovedTasks: 0,
      inReviewWithoutPrTasks: 0,
      inProgressOnlyTasks: fallbackInProgress,
      todoTasks: 0,
      pausedTasks: 0,
      blockedTasks: 0,
      rejectedTasks: 0,
      urgentBlockedTasks: 0,
      avgReviewWaitDays: null,
      incompleteFieldsCount: 0,
      developerNadCount: 0,
      incompleteTasksCount: 0,
      incompleteTasks: [],
      incompleteByField: [],
      unusedBoardFields: [],
      assigneesSummary: [],
      unassignedCount: 0,
      statusBreakdown: fallbackBreakdown,
      qaIndicators: buildDefaultMissingQaIndicators(),
    }
  }

  const { deliverableRows } = resolveDeliverableCountingUniverse(rows)
  const cleanDeliverables = deliverableRows.filter(
    (r) => !(r?.isIncongruent === true && r?.isOfficialSprintTask === false)
  )
  const statusEval = evaluateOfficialEightStatuses(cleanDeliverables)
  const kpi03 = calculateKpi03WaitTimesAndComplexity(
    cleanDeliverables,
    {},
    sprint?.lastCsvUpdatedAt || null
  )
  const detectedHeaders = inferHeadersFromSprintAndRows(sprint, audit, cleanDeliverables)
  const incompleteEval = computeBoardIncompleteFieldsSummary(cleanDeliverables, detectedHeaders)
  const assigneesEval = computeSprintAssigneesSummary(cleanDeliverables)

  const effectiveQaRows = Array.isArray(qaRows) && qaRows.length > 0 ? qaRows : cleanDeliverables
  const effectiveQaHeaders =
    Array.isArray(qaRows) && qaRows.length > 0
      ? inferHeadersFromSprintAndRows(sprint, qaAudit, qaRows)
      : detectedHeaders
  const qaIndicators = computeSprintQaIndicatorsSummary(
    effectiveQaRows,
    effectiveQaHeaders,
    qaAudit || audit,
    cleanDeliverables
  )

  return {
    summaryVersion: EXECUTIVE_SUMMARY_VERSION,
    schemaVersion: EXECUTIVE_SUMMARY_VERSION,
    isAllColumns: isCompleteCut,
    hasHydratedRows: true,
    progress: statusEval.progress,
    totalTasks: statusEval.totalTasks,
    approvedTasks: statusEval.approvedTasks,
    readyForQaTasks: statusEval.readyForQaTasks,
    prApprovedTasks: statusEval.prApprovedTasks,
    inReviewWithoutPrTasks: statusEval.inReviewWithoutPrTasks,
    inProgressOnlyTasks: statusEval.inProgressOnlyTasks,
    todoTasks: statusEval.todoTasks,
    pausedTasks: statusEval.pausedTasks,
    blockedTasks: statusEval.blockedTasks,
    rejectedTasks: statusEval.rejectedTasks,
    urgentBlockedTasks: statusEval.urgentBlockedTasks,
    avgReviewWaitDays: kpi03?.byStage?.['en revision']?.averageWaitDays ?? null,
    incompleteFieldsCount: incompleteEval.incompleteFieldsCount,
    developerNadCount: incompleteEval.incompleteFieldsCount,
    incompleteTasksCount: incompleteEval.incompleteTasksCount,
    incompleteTasks: incompleteEval.incompleteTasks,
    incompleteByField: incompleteEval.incompleteByField,
    unusedBoardFields: incompleteEval.unusedBoardFields,
    assigneesSummary: assigneesEval.assigneesSummary,
    unassignedCount: assigneesEval.unassignedCount,
    statusBreakdown: statusEval.statusBreakdown,
    qaIndicators,
  }
}

export function formatShortCutDateLabel(isoOrDateStr = '') {
  const ms = parseSprintDateToEpochMs(isoOrDateStr)
  if (!ms) return 'Corte previo'
  return formatEpochMsToShortDm(ms)
}

export function buildCompactWeeklySnapshot(sprint, summaryOverride = null) {
  if (!sprint || typeof sprint !== 'object') return null
  const summary =
    summaryOverride ||
    sprint.executiveWeeklySummary ||
    computeSprintExecutiveWeeklySummary({ sprint })
  const capturedAt =
    sprint.lastCsvUpdatedAt || sprint.updatedAt || sprint.createdAt || new Date().toISOString()

  return {
    capturedAt,
    cutLabel: formatShortCutDateLabel(capturedAt),
    rowCount: Number(summary.totalTasks || sprint.rowCount || 0),
    progress: round(Number(summary.progress || 0), 1),
    approvedTasks: Number(summary.approvedTasks || 0),
    readyForQaTasks: Number(summary.readyForQaTasks || 0),
    prApprovedTasks: Number(summary.prApprovedTasks || 0),
    inReviewWithoutPrTasks: Number(summary.inReviewWithoutPrTasks || 0),
    inProgressOnlyTasks: Number(summary.inProgressOnlyTasks || 0),
    todoTasks: Number(summary.todoTasks || 0),
    pausedTasks: Number(summary.pausedTasks || 0),
    blockedTasks: Number(summary.blockedTasks || 0),
    urgentBlockedTasks: Number(summary.urgentBlockedTasks || 0),
    incompleteFieldsCount: Number(summary.incompleteFieldsCount ?? summary.developerNadCount ?? 0),
  }
}

export function appendSprintWeeklySnapshot(existingSnapshots = [], nextSnapshot = null) {
  const safeExisting = Array.isArray(existingSnapshots) ? [...existingSnapshots] : []
  if (!nextSnapshot || typeof nextSnapshot !== 'object') {
    return safeExisting.slice(-MAX_WEEKLY_SNAPSHOTS_PER_SPRINT)
  }
  const deduped = safeExisting.filter(
    (snap) => snap && snap.capturedAt !== nextSnapshot.capturedAt
  )
  deduped.push(nextSnapshot)
  return deduped.slice(-MAX_WEEKLY_SNAPSHOTS_PER_SPRINT)
}

// ============================================================================
// 6. CASCADA ESTRICTA DE ORDENAMIENTO POR FECHAS REALES + ANTI-INVERSIÓN
// ============================================================================

function doesSprintBelongToProject(sprint, project) {
  if (!sprint || !project?.id) return false
  const rawProjId = String(project.id).trim().toLowerCase()
  const rawCode = String(project.code || '').trim().toLowerCase()
  const sPid = String(sprint.productId || '').trim().toLowerCase()
  if (!sPid) return false

  return (
    sPid === rawProjId ||
    sPid === rawProjId.replace(/^squad-/, '') ||
    `squad-${sPid}` === rawProjId ||
    (Boolean(rawCode) && sPid === rawCode)
  )
}

function isSprintCompleteExport(sprint, resolveAudit) {
  const audit = typeof resolveAudit === 'function' ? resolveAudit(sprint) : null
  const badge = resolveSprintCsvBadgeData({ sprint, audit })
  return Boolean(badge?.isAllColumns)
}

function extractRowsFromSprintEntityFallback(sprint, resolveDataset) {
  if (!sprint?.id) return { rows: null, audit: null }

  const ds = typeof resolveDataset === 'function' ? resolveDataset(sprint) : null
  if (Array.isArray(ds?.prunedRows) && ds.prunedRows.length > 0) {
    return {
      rows: ds.prunedRows,
      audit: ds.ingestionAudit || sprint.ingestionAuditSummary || null,
    }
  }

  if (typeof sprint.compressedDatasetBase64 === 'string' && sprint.compressedDatasetBase64.length > 0) {
    const b64Key = `${sprint.id}::${sprint.compressedDatasetBase64.length}::${sprint.lastCsvUpdatedAt || ''}`
    if (decompressedRowsMemoryCache.has(b64Key)) {
      return decompressedRowsMemoryCache.get(b64Key)
    }
    try {
      const unpacked = decompressFromFirestore(sprint.compressedDatasetBase64)
      if (unpacked && Array.isArray(unpacked.prunedRows) && unpacked.prunedRows.length > 0) {
        const freshRows = reprocessStoredSprintRows(unpacked.prunedRows, {
          targetSprintName: sprint.detectedSprintName || sprint.name || unpacked.sprintName || sprint.id,
          previousAudit: unpacked.ingestionAudit || sprint.ingestionAuditSummary || null,
          squadId: sprint.productId,
          productId: sprint.productId,
        })
        const resolved = {
          rows: freshRows,
          audit:
            freshRows.ingestionAudit ||
            unpacked.ingestionAudit ||
            sprint.ingestionAuditSummary ||
            null,
        }
        if (decompressedRowsMemoryCache.size > 120) {
          decompressedRowsMemoryCache.clear()
        }
        decompressedRowsMemoryCache.set(b64Key, resolved)
        return resolved
      }
    } catch {
      // Fallback seguro al resumen persistido
    }
  }

  return { rows: null, audit: sprint.ingestionAuditSummary || null }
}

function hasCandidateUsableData(sprint, resolveDataset) {
  if (!sprint) return false
  if (sprint.executiveWeeklySummary?.hasHydratedRows === true) return true
  if (typeof sprint.compressedDatasetBase64 === 'string' && sprint.compressedDatasetBase64.length > 0) {
    return true
  }
  const ds = typeof resolveDataset === 'function' ? resolveDataset(sprint) : null
  if (Array.isArray(ds?.prunedRows) && ds.prunedRows.length > 0) return true
  return Number(sprint.rowCount || sprint.metrics?.total || 0) > 0
}

function buildSprintCycleBucketKey(sprint, cleanTitle) {
  const seq = extractSprintSequentialNumber(
    sprint.name || sprint.detectedSprintName || cleanTitle
  )
  const normTitle = cleanTitle
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*[—–-]+\s*/g, ' - ')
    .trim()
    .toLowerCase()
  const dates = resolveRealSprintDateRange(sprint)

  if (dates.startDisplay || dates.endDisplay) {
    return `dated:${seq || normTitle}::${dates.startDisplay}_${dates.endDisplay}`
  }
  if (seq > 0) {
    return `seq:${seq}::${normTitle}`
  }
  return normTitle || `id:${sprint.id}`
}

/**
 * Cascada Estricta de Ordenamiento Cronológico (de más reciente `[0]` a más antiguo `[n]`):
 *   1) `effectiveEndDate` (`realEndMs`) más reciente.
 *   2) `effectiveStartDate` (`realStartMs`) más reciente.
 *   3) Número secuencial del sprint (`seqNumber`) como desempate cuando las fechas coincidan o falten.
 *   Jamás utiliza `lastCsvUpdatedAt`, `createdAt` ni `status === 'active'` por encima de las fechas reales.
 */
export function compareUniqueSprintsChronologicalDesc(a, b) {
  const aEnd = typeof a?.realEndMs === 'number' ? a.realEndMs : resolveRealSprintDateRange(a).endMs
  const bEnd = typeof b?.realEndMs === 'number' ? b.realEndMs : resolveRealSprintDateRange(b).endMs
  if (aEnd !== bEnd) {
    return bEnd - aEnd
  }

  const aStart =
    typeof a?.realStartMs === 'number' ? a.realStartMs : resolveRealSprintDateRange(a).startMs
  const bStart =
    typeof b?.realStartMs === 'number' ? b.realStartMs : resolveRealSprintDateRange(b).startMs
  if (aStart !== bStart) {
    return bStart - aStart
  }

  const aSeq =
    typeof a?.seqNumber === 'number'
      ? a.seqNumber
      : extractSprintSequentialNumber(a?.name || a?.detectedSprintName || a?.cleanTitle)
  const bSeq =
    typeof b?.seqNumber === 'number'
      ? b.seqNumber
      : extractSprintSequentialNumber(b?.name || b?.detectedSprintName || b?.cleanTitle)
  if (aSeq !== bSeq) {
    return bSeq - aSeq
  }

  return String(b?.id || '').localeCompare(String(a?.id || ''))
}

function buildFullExecutiveSelectorLabel(cleanTitle, seqNumber, dateRange) {
  const baseName = seqNumber > 0 ? `Sprint ${seqNumber}` : cleanTitle || 'Sprint'
  if (dateRange.startDisplay && dateRange.endDisplay) {
    return `${baseName} · ${dateRange.startDisplay} – ${dateRange.endDisplay}`
  }
  if (dateRange.shortRangeLabel) {
    return `${baseName} · ${dateRange.shortRangeLabel}`
  }
  return baseName
}

function buildCompactExecutiveSelectorLabel(cleanTitle, seqNumber, dateRange) {
  const baseName = seqNumber > 0 ? `Sprint ${seqNumber}` : cleanTitle || 'Sprint'
  if (dateRange.shortRangeLabel) {
    return `${baseName} · ${dateRange.shortRangeLabel}`
  }
  return baseName
}

function mergeSiblingWeeklySnapshots(candidates) {
  const seenDates = new Set()
  const merged = []
  for (const cand of candidates) {
    if (!Array.isArray(cand?.weeklySnapshots)) continue
    for (const snap of cand.weeklySnapshots) {
      if (!snap?.capturedAt || seenDates.has(snap.capturedAt)) continue
      seenDates.add(snap.capturedAt)
      merged.push(snap)
    }
  }
  merged.sort(
    (a, b) => parseSprintDateToEpochMs(a.capturedAt) - parseSprintDateToEpochMs(b.capturedAt)
  )
  return merged.slice(-MAX_WEEKLY_SNAPSHOTS_PER_SPRINT)
}

export function deduplicateAndSortSquadSprints(projectSprints = [], options = {}) {
  if (!Array.isArray(projectSprints) || projectSprints.length === 0) return []
  const resolveAudit = options.resolveAudit || null
  const resolveDataset = options.resolveDataset || null
  const buckets = new Map()

  for (const sprint of projectSprints) {
    if (!sprint?.id) continue
    const cleanTitle = formatCleanSprintTitle(
      sprint.name || sprint.detectedSprintName || 'Sprint',
      true
    )
    const bucketKey = buildSprintCycleBucketKey(sprint, cleanTitle)
    if (!buckets.has(bucketKey)) {
      buckets.set(bucketKey, { cleanTitle: cleanTitle || sprint.name || 'Sprint', candidates: [] })
    }
    buckets.get(bucketKey).candidates.push(sprint)
  }

  const uniqueRepresentatives = []
  for (const { cleanTitle, candidates } of buckets.values()) {
    const sortedCandidates = [...candidates].sort((c1, c2) => {
      const c1Data = hasCandidateUsableData(c1, resolveDataset) ? 1 : 0
      const c2Data = hasCandidateUsableData(c2, resolveDataset) ? 1 : 0
      if (c1Data !== c2Data) return c2Data - c1Data

      const c1BoardView = !isSprintCompleteExport(c1, resolveAudit) ? 1 : 0
      const c2BoardView = !isSprintCompleteExport(c2, resolveAudit) ? 1 : 0
      if (c1BoardView !== c2BoardView) return c2BoardView - c1BoardView

      return (
        parseSprintDateToEpochMs(c2.lastCsvUpdatedAt || c2.createdAt) -
        parseSprintDateToEpochMs(c1.lastCsvUpdatedAt || c1.createdAt)
      )
    })

    const primary = sortedCandidates[0]
    const companionComplete =
      sortedCandidates.find(
        (cand) => cand.id !== primary.id && isSprintCompleteExport(cand, resolveAudit)
      ) || null

    const dateSource =
      primary.startDate && primary.endDate
        ? primary
        : sortedCandidates.find((c) => c.startDate && c.endDate) || primary
    const realDates = resolveRealSprintDateRange(dateSource)
    const seqNumber = extractSprintSequentialNumber(
      primary.name || primary.detectedSprintName || cleanTitle
    )
    const shortCodeLabel = seqNumber > 0 ? `Sprint ${seqNumber}` : cleanTitle
    const fallbackUrl =
      primary.clickupUrl ||
      sortedCandidates.find((c) => Boolean(c.clickupUrl))?.clickupUrl ||
      ''
    const mergedSnapshots = mergeSiblingWeeklySnapshots(sortedCandidates)

    uniqueRepresentatives.push({
      ...primary,
      cleanTitle,
      seqNumber,
      realStartMs: realDates.startMs,
      realEndMs: realDates.endMs,
      effectiveStartDate: realDates.effectiveStartDate,
      effectiveEndDate: realDates.effectiveEndDate,
      realDateRangeLabel: realDates.rangeLabel,
      shortDateRangeLabel: realDates.shortRangeLabel,
      fullSelectorLabel: buildFullExecutiveSelectorLabel(cleanTitle, seqNumber, realDates),
      selectorLabel: buildCompactExecutiveSelectorLabel(cleanTitle, seqNumber, realDates),
      shortCodeLabel,
      titleWithShortDates: realDates.shortRangeLabel
        ? `${shortCodeLabel} (${realDates.shortRangeLabel})`
        : shortCodeLabel,
      clickupUrl: fallbackUrl,
      weeklySnapshots: mergedSnapshots,
      twinSprintIds: sortedCandidates.map((c) => c.id),
      companionCompleteSprint: companionComplete,
      siblingCandidates: sortedCandidates,
    })
  }

  uniqueRepresentatives.sort(compareUniqueSprintsChronologicalDesc)
  return uniqueRepresentatives.map((rep, idx) => ({
    ...rep,
    chronologicalRank: idx,
    isMostRecentByDate: idx === 0,
    selectorOptionLabel:
      idx === 0 ? `${rep.fullSelectorLabel} (Actual)` : rep.fullSelectorLabel,
    leftSelectorLabel:
      idx === 0 ? `${rep.fullSelectorLabel} (Actual)` : rep.fullSelectorLabel,
  }))
}

// ============================================================================
// 7. LECTURA COMPARATIVA GERENCIAL SIN FALSAS CAÍDAS ROJAS
// ============================================================================

function normalizeLegacyQaIndicators(qaIndicators) {
  const defaults = buildDefaultMissingQaIndicators()
  if (!qaIndicators || typeof qaIndicators !== 'object') return defaults
  const ind1 =
    qaIndicators.indicator1 && qaIndicators.indicator1.missingOriginField === false
      ? qaIndicators.indicator1
      : defaults.indicator1
  const ind2 = qaIndicators.indicator2
    ? {
      ...qaIndicators.indicator2,
      badgeLabel: qaIndicators.indicator2.missingOriginField
        ? PENDING_QA_FIELD_BADGE
        : qaIndicators.indicator2.badgeLabel,
    }
    : defaults.indicator2
  const ind3 = qaIndicators.indicator3
    ? {
      ...qaIndicators.indicator3,
      badgeLabel: qaIndicators.indicator3.missingOriginField
        ? PENDING_QA_FIELD_BADGE
        : qaIndicators.indicator3.badgeLabel,
    }
    : defaults.indicator3
  return { indicator1: ind1, indicator2: ind2, indicator3: ind3 }
}

function resolveSprintSummaryLazy(sprint, resolveDataset) {
  if (!sprint) return null
  const companionId = sprint.companionCompleteSprint?.id || ''

  if (isUpToDateExecutiveSummary(sprint.executiveWeeklySummary) && !companionId) {
    return sprint.executiveWeeklySummary
  }

  const b64Len = sprint.compressedDatasetBase64?.length || 0
  const cacheKey = `v${EXECUTIVE_SUMMARY_VERSION}::${sprint.id}::${companionId}::${sprint.lastCsvUpdatedAt || ''}::${b64Len}`
  if (lazyComputedSummaryCache.has(cacheKey)) {
    return lazyComputedSummaryCache.get(cacheKey)
  }

  let primaryResolved = extractRowsFromSprintEntityFallback(sprint, resolveDataset)
  if (
    (!primaryResolved.rows || primaryResolved.rows.length === 0) &&
    Array.isArray(sprint.siblingCandidates)
  ) {
    for (const sib of sprint.siblingCandidates) {
      if (sib.id === sprint.id) continue
      const sibRes = extractRowsFromSprintEntityFallback(sib, resolveDataset)
      if (sibRes.rows && sibRes.rows.length > 0) {
        primaryResolved = sibRes
        break
      }
    }
  }

  if (
    (!primaryResolved.rows || primaryResolved.rows.length === 0) &&
    sprint.executiveWeeklySummary?.hasHydratedRows === true
  ) {
    return {
      ...sprint.executiveWeeklySummary,
      assigneesSummary: Array.isArray(sprint.executiveWeeklySummary.assigneesSummary)
        ? sprint.executiveWeeklySummary.assigneesSummary
        : [],
      unassignedCount: Number(sprint.executiveWeeklySummary.unassignedCount || 0),
      qaIndicators: normalizeLegacyQaIndicators(sprint.executiveWeeklySummary.qaIndicators),
    }
  }

  const companionResolved = sprint.companionCompleteSprint
    ? extractRowsFromSprintEntityFallback(sprint.companionCompleteSprint, resolveDataset)
    : { rows: null, audit: null }

  const summary = computeSprintExecutiveWeeklySummary({
    sprint,
    rows: primaryResolved.rows,
    audit: primaryResolved.audit,
    qaRows: companionResolved.rows,
    qaAudit: companionResolved.audit,
  })

  if (primaryResolved.rows && primaryResolved.rows.length > 0) {
    if (lazyComputedSummaryCache.size > 200) {
      lazyComputedSummaryCache.clear()
    }
    lazyComputedSummaryCache.set(cacheKey, summary)
  }
  return summary
}

function computeDiscreteAppWebHours(project, uniqueSprints, currentSprint, resolveDataset) {
  if (
    !currentSprint ||
    !isAppWebContext({ productId: project?.id, squadName: project?.name, squadId: project?.id })
  ) {
    return null
  }

  const sprintsWithRows = uniqueSprints.map((sp) => {
    const primaryRes = extractRowsFromSprintEntityFallback(sp, resolveDataset)
    const altRes =
      (!primaryRes.rows || primaryRes.rows.length === 0) && sp.companionCompleteSprint
        ? extractRowsFromSprintEntityFallback(sp.companionCompleteSprint, resolveDataset)
        : { rows: null }
    const bestRows = primaryRes.rows?.length ? primaryRes.rows : altRes.rows || null
    return bestRows ? { ...sp, prunedRows: bestRows } : sp
  })

  const activeEntry = sprintsWithRows.find((s) => s.id === currentSprint.id) || currentSprint
  const rows = Array.isArray(activeEntry.prunedRows) ? activeEntry.prunedRows : []
  if (rows.length === 0) return null

  const res = consolidateAppWebSprintHours({
    rows,
    sprintId: currentSprint.id,
    sprintName: currentSprint.name || currentSprint.cleanTitle,
    productId: project.id,
    squadName: project.name,
    allProductSprints: sprintsWithRows,
  })
  if (!(Number(res.totalNetMinutes || 0) > 0)) return null

  return {
    formattedNetHours: res.formattedNetHours,
    readyNetHoursPct: round(Number(res.readyNetHoursPct || 0), 1),
  }
}

export function computeExecutiveDelta(currentValue, baselineValue, options = {}) {
  const hasBaseline =
    typeof baselineValue === 'number' && Number.isFinite(baselineValue)
  if (!hasBaseline) {
    return {
      hasBaseline: false,
      diff: 0,
      direction: 'none',
      tone: 'neutral',
      formatted: '—',
    }
  }

  const inverse = options.inverse === true
  const suffix = options.suffix || ''
  const decimals = typeof options.decimals === 'number' ? options.decimals : 0
  const rawDiff = Number(currentValue || 0) - baselineValue
  const diff = decimals > 0 ? round(rawDiff, decimals) : Math.round(rawDiff)

  if (diff === 0) {
    return {
      hasBaseline: true,
      diff: 0,
      direction: 'flat',
      tone: 'neutral',
      formatted: `= 0${suffix}`,
    }
  }

  const isUp = diff > 0
  const arrow = isUp ? '▲' : '▼'
  const sign = isUp ? '+' : ''
  const isPositiveOutcome = inverse ? !isUp : isUp

  return {
    hasBaseline: true,
    diff,
    direction: isUp ? 'up' : 'down',
    tone: isPositiveOutcome ? 'positive' : 'negative',
    formatted: `${arrow} ${sign}${diff}${suffix}`,
  }
}

const MS_PER_CALENDAR_DAY = 86_400_000

export function evaluateSprintCalendarCycle(sprintOrSummary, referenceDate = new Date()) {
  const dates = resolveRealSprintDateRange(sprintOrSummary)
  if (!dates.endMs) {
    return {
      hasDates: false,
      isOpen: false,
      isClosed: false,
      calendarElapsedPct: 0,
      daysRemaining: 0,
      currentDayIndex: 0,
      totalDays: 0,
      shortStart: dates.shortStart,
      shortEnd: dates.shortEnd,
      shortRangeLabel: dates.shortRangeLabel,
    }
  }

  const refObj = referenceDate instanceof Date ? referenceDate : new Date(referenceDate || Date.now())
  const refMs = Number.isNaN(refObj.getTime()) ? Date.now() : refObj.getTime()
  const refDt = new Date(refMs)

  const endBoundary = new Date(dates.endMs)
  endBoundary.setHours(23, 59, 59, 999)
  const isOpen = refMs <= endBoundary.getTime()

  const refNoonMs = new Date(
    refDt.getFullYear(),
    refDt.getMonth(),
    refDt.getDate(),
    12,
    0,
    0
  ).getTime()
  const endDt = new Date(dates.endMs)
  const endNoonMs = new Date(
    endDt.getFullYear(),
    endDt.getMonth(),
    endDt.getDate(),
    12,
    0,
    0
  ).getTime()
  const startDt = new Date(dates.startMs || dates.endMs)
  const startNoonMs = new Date(
    startDt.getFullYear(),
    startDt.getMonth(),
    startDt.getDate(),
    12,
    0,
    0
  ).getTime()

  const spanDays = Math.max(1, Math.round((endNoonMs - startNoonMs) / MS_PER_CALENDAR_DAY))
  const rawElapsedDays = Math.round((refNoonMs - startNoonMs) / MS_PER_CALENDAR_DAY)
  const clampedElapsedDays = Math.max(0, Math.min(spanDays, rawElapsedDays))
  const calendarElapsedPct = isOpen
    ? Math.max(0, Math.min(100, Math.round((clampedElapsedDays / spanDays) * 100)))
    : 100
  const daysRemaining = isOpen
    ? Math.max(0, Math.round((endNoonMs - refNoonMs) / MS_PER_CALENDAR_DAY))
    : 0

  return {
    hasDates: true,
    isOpen,
    isClosed: !isOpen,
    calendarElapsedPct,
    daysRemaining,
    currentDayIndex: Math.min(spanDays + 1, Math.max(1, rawElapsedDays + 1)),
    totalDays: spanDays + 1,
    shortStart: dates.shortStart,
    shortEnd: dates.shortEnd,
    shortRangeLabel: dates.shortRangeLabel,
  }
}

export function buildRadiographyBuckets(summary) {
  const total = Number(summary?.totalTasks || 0)
  const approved = Number(summary?.approvedTasks || 0)
  const qaAndPr =
    Number(summary?.readyForQaTasks || 0) + Number(summary?.prApprovedTasks || 0)
  const inProgressAndReview =
    Number(summary?.inProgressOnlyTasks || 0) + Number(summary?.inReviewWithoutPrTasks || 0)
  const zeroWeightGroup =
    Number(summary?.todoTasks || 0) +
    Number(summary?.pausedTasks || 0) +
    Number(summary?.blockedTasks || 0) +
    Number(summary?.rejectedTasks || 0)

  const toPct = (cnt) => (total > 0 ? round((cnt / total) * 100, 1) : 0)

  return [
    {
      key: 'approved_100',
      label: 'Aprobadas (100%)',
      count: approved,
      pct: toPct(approved),
    },
    {
      key: 'qa_pr_70_90',
      label: 'En QA / PR Aprob. (70%-90%)',
      count: qaAndPr,
      pct: toPct(qaAndPr),
    },
    {
      key: 'progress_review_25_50',
      label: 'En Progreso / Revisión (25%-50%)',
      count: inProgressAndReview,
      pct: toPct(inProgressAndReview),
    },
    {
      key: 'zero_weight_0',
      label: 'Por Hacer / Pausadas / Bloqueadas (0%)',
      count: zeroWeightGroup,
      pct: toPct(zeroWeightGroup),
    },
  ]
}

/**
 * Construye la radiografía neutra del corte (1 o 2 sprints), sin variaciones `+/-` ni flechas
 * de subida/bajada, detallando entregables reales, volumen entre cortes y nota informativa.
 */
export function buildExecutiveComparisonInsight({
  currentSummary,
  baselineSummary,
  currentSprint = null,
  baselineSprint = null,
  currentLabel = '',
  baselineLabel = '',
  referenceDate = new Date(),
} = {}) {
  const safeCurrentLabel = String(
    currentLabel ||
      currentSprint?.shortCodeLabel ||
      currentSummary?.shortCodeLabel ||
      'Sprint actual'
  ).trim()
  const safeBaselineLabel = String(
    baselineLabel ||
      baselineSprint?.shortCodeLabel ||
      baselineSummary?.shortCodeLabel ||
      'Sprint comparado'
  ).trim()

  const curPct = round(Number(currentSummary?.progress || 0), 1)
  const curTotal = Number(currentSummary?.totalTasks || 0)
  const radiographyBuckets = buildRadiographyBuckets(currentSummary)
  const currentCycle = evaluateSprintCalendarCycle(currentSprint || currentSummary, referenceDate)

  if (!baselineSummary || typeof baselineSummary.progress !== 'number') {
    const noCutMessage = 'Sin corte de comparación'
    return {
      hasBaseline: false,
      tone: 'neutral',
      direction: 'none',
      directionWord: '',
      connectorSymbol: '',
      pillText: 'ⓘ',
      isCurrentOpen: currentCycle.isOpen,
      isComparedClosed: false,
      calendarElapsedPct: currentCycle.calendarElapsedPct,
      daysRemaining: currentCycle.daysRemaining,
      versusText: noCutMessage,
      trendLabel: noCutMessage,
      badgeText: noCutMessage,
      volumeComparisonText: '',
      informativeNote: '',
      radiographyBuckets,
      baselineRadiographyBuckets: [],
      whyTitle: `Radiografía del corte · ${safeCurrentLabel} (${curPct.toFixed(1)}%)`,
      whySummary: `${curTotal} entregables evaluados en ${safeCurrentLabel}.`,
      whyBullets: radiographyBuckets.map((b) => `${b.label}: ${b.count} (${b.pct}%)`),
    }
  }

  const basePct = round(Number(baselineSummary.progress || 0), 1)
  const baseTotal = Number(baselineSummary.totalTasks || 0)
  const baselineCycle = evaluateSprintCalendarCycle(baselineSprint || baselineSummary, referenceDate)
  const baselineRadiographyBuckets = buildRadiographyBuckets(baselineSummary)
  const versusText = `${safeBaselineLabel}: ${basePct.toFixed(1)}% → ${safeCurrentLabel}: ${curPct.toFixed(1)}%`
  const volumeComparisonText = `Corte anterior: ${baseTotal} entregables → Corte actual: ${curTotal} entregables`

  return {
    hasBaseline: true,
    tone: 'neutral',
    direction: 'neutral',
    directionWord: '',
    connectorSymbol: '→',
    pillText: '→',
    isCurrentOpen: currentCycle.isOpen,
    isComparedClosed: baselineCycle.isClosed,
    calendarElapsedPct: currentCycle.calendarElapsedPct,
    daysRemaining: currentCycle.daysRemaining,
    versusText,
    trendLabel: 'Comparativa informativa',
    badgeText: versusText,
    volumeComparisonText,
    informativeNote: COMPARISON_INFORMATIVE_NOTE,
    radiographyBuckets,
    baselineRadiographyBuckets,
    whyTitle: `Radiografía del corte · ${safeBaselineLabel} → ${safeCurrentLabel}`,
    whySummary: volumeComparisonText,
    whyBullets: radiographyBuckets.map(
      (b, idx) =>
        `${b.label}: ${b.count} (${b.pct}%) · Corte anterior: ${baselineRadiographyBuckets[idx]?.count ?? 0}`
    ),
  }
}

function evaluateSquadHealthStatus(summary) {
  if (!summary || summary.totalTasks === 0) {
    return {
      code: 'EN_PLANIFICACION',
      label: 'EN PLANIFICACIÓN',
      tone: 'neutral',
      reason: 'El sprint actual aún no registra entregables evaluables.',
    }
  }

  const total = Math.max(1, summary.totalTasks)
  const blockedRatio = summary.blockedTasks / total
  const reviewRatio = summary.inReviewWithoutPrTasks / total

  if (
    summary.urgentBlockedTasks >= 2 ||
    blockedRatio >= 0.2 ||
    summary.blockedTasks >= 3 ||
    (summary.inReviewWithoutPrTasks >= 6 && reviewRatio >= 0.3)
  ) {
    return {
      code: 'EN_RIESGO',
      label: 'EN RIESGO',
      tone: 'risk',
      reason: `Presenta ${summary.blockedTasks} tarea(s) bloqueada(s) (${summary.urgentBlockedTasks} de alta urgencia) o acumulación alta en revisión sin PR (${summary.inReviewWithoutPrTasks}).`,
    }
  }

  if (
    summary.blockedTasks >= 1 ||
    summary.inReviewWithoutPrTasks >= 4 ||
    (summary.inReviewWithoutPrTasks >= 3 && reviewRatio >= 0.25)
  ) {
    return {
      code: 'EN_ALERTA',
      label: 'EN ALERTA',
      tone: 'warning',
      reason: `Registra ${summary.blockedTasks} tarea(s) bloqueada(s) o ${summary.inReviewWithoutPrTasks} entregables esperando aprobación de PR.`,
    }
  }

  return {
    code: 'SALUDABLE',
    label: 'SALUDABLE',
    tone: 'healthy',
    reason: 'Flujo operativo continuo: 0 tareas bloqueadas y sin cuello de botella crítico en revisión de código.',
  }
}

export function buildSegmentedBarItems(summary) {
  if (!summary || !(Number(summary.totalTasks) > 0)) return []
  const total = Number(summary.totalTasks)
  const palette = [
    { key: 'aprobado', label: 'Aprobado', count: Number(summary.approvedTasks || 0), colorClass: 'bg-emerald-400' },
    { key: 'listo para qa', label: 'Listo QA', count: Number(summary.readyForQaTasks || 0), colorClass: 'bg-[#22d3ee]' },
    { key: 'pr aprobado', label: 'PR Aprob.', count: Number(summary.prApprovedTasks || 0), colorClass: 'bg-indigo-400' },
    { key: 'en revision', label: 'En Revisión', count: Number(summary.inReviewWithoutPrTasks || 0), colorClass: 'bg-amber-400' },
    { key: 'en progreso', label: 'En Progreso', count: Number(summary.inProgressOnlyTasks || 0), colorClass: 'bg-sky-500' },
    { key: 'por hacer', label: 'Por Hacer', count: Number(summary.todoTasks || 0), colorClass: 'bg-slate-600' },
    { key: 'pausado', label: 'Pausado', count: Number(summary.pausedTasks || 0), colorClass: 'bg-slate-400' },
    { key: 'bloqueado', label: 'Bloqueado', count: Number(summary.blockedTasks || 0), colorClass: 'bg-rose-500' },
    { key: 'rechazado', label: 'Rechazado', count: Number(summary.rejectedTasks || 0), colorClass: 'bg-orange-500' },
  ]

  return palette
    .filter((seg) => seg.count > 0)
    .map((seg) => ({
      ...seg,
      widthPct: round((seg.count / total) * 100, 2),
    }))
}

/**
 * Construye los candidatos de comparación con libertad manual total entre todos los
 * sprints cargados del equipo (`uniqueSprints.length >= 2`), excluyendo únicamente el
 * sprint elegido a la izquierda y marcando cada opción con `(Anterior)` o `(Posterior)`.
 */
export function buildPriorComparisonCandidates(
  currentSprint,
  uniqueSprints,
  currentIndex,
  comparisonMode
) {
  if (
    comparisonMode === WEEKLY_COMPARISON_MODES.VS_PREVIOUS_WEEK &&
    currentSprint &&
    Array.isArray(currentSprint.weeklySnapshots) &&
    currentSprint.weeklySnapshots.length > 0
  ) {
    const cutsAsc = [...currentSprint.weeklySnapshots]
    return cutsAsc.map((cut, idx) => ({
      key: `cut:${cut.capturedAt}`,
      type: 'weekly_cut',
      relation: 'anterior',
      label: `Corte semanal · ${cut.cutLabel || `#${idx + 1}`} (Anterior)`,
      shortTitle: `Corte ${cut.cutLabel || `#${idx + 1}`}`,
      isImmediatePrevious: idx === cutsAsc.length - 1,
      isClosestFallback: false,
      cutData: cut,
    }))
  }

  if (!Array.isArray(uniqueSprints) || uniqueSprints.length <= 1) {
    return []
  }

  const currentId = currentSprint?.id
  const candidatesDesc = []
  for (let idx = 0; idx < uniqueSprints.length; idx += 1) {
    const sp = uniqueSprints[idx]
    if (!sp || sp.id === currentId || idx === currentIndex) continue
    const isOlder = idx > currentIndex
    const relationSuffix = isOlder ? '(Anterior)' : '(Posterior)'
    candidatesDesc.push({
      key: `sprint:${sp.id}`,
      type: 'sprint',
      sprintId: sp.id,
      sprintIndex: idx,
      relation: isOlder ? 'anterior' : 'posterior',
      label: `${sp.fullSelectorLabel} ${relationSuffix}`,
      shortTitle: sp.titleWithShortDates,
      isImmediatePrevious: idx === currentIndex + 1,
      isClosestFallback: idx === currentIndex - 1,
      sprint: sp,
    })
  }
  // Orden cronológico ascendente (Menor a Mayor por fechas: más antiguo primero, más reciente al final)
  return candidatesDesc.reverse()
}

const EXPLICIT_NO_BASELINE_KEYS = new Set(['', '__none__', '__NONE__'])

function resolveSelectedPriorCandidate(manualOverride, priorCandidates) {
  if (!Array.isArray(priorCandidates) || priorCandidates.length === 0) {
    return null
  }
  const hasExplicitBaselineKey =
    Boolean(manualOverride) && Object.prototype.hasOwnProperty.call(manualOverride, 'baselineKey')
  const manualBaselineKey = hasExplicitBaselineKey ? manualOverride.baselineKey : undefined

  if (hasExplicitBaselineKey && EXPLICIT_NO_BASELINE_KEYS.has(manualBaselineKey)) {
    return null
  }
  if (manualBaselineKey) {
    const manualFound = priorCandidates.find((opt) => opt.key === manualBaselineKey)
    if (manualFound) return manualFound
  }
  return (
    priorCandidates.find((opt) => opt.isImmediatePrevious) ||
    priorCandidates.find((opt) => opt.isClosestFallback) ||
    priorCandidates[0] ||
    null
  )
}

function buildSingleSquadWeeklyCard({
  project,
  allSprints,
  comparisonMode,
  manualOverride,
  resolveDataset,
  resolveAudit,
  referenceDate,
}) {
  const rawSquadSprints = allSprints.filter((s) => doesSprintBelongToProject(s, project))
  const uniqueSprints = deduplicateAndSortSquadSprints(rawSquadSprints, {
    resolveAudit,
    resolveDataset,
  })
  if (uniqueSprints.length === 0) return null

  let currentIndex = 0
  if (manualOverride?.currentSprintId) {
    const foundIdx = uniqueSprints.findIndex((s) => s.id === manualOverride.currentSprintId)
    if (foundIdx !== -1) currentIndex = foundIdx
  }

  const currentSprint = uniqueSprints[currentIndex]
  const currentSummary = resolveSprintSummaryLazy(currentSprint, resolveDataset)

  const baselineOptions = buildPriorComparisonCandidates(
    currentSprint,
    uniqueSprints,
    currentIndex,
    comparisonMode
  )
  const hasPriorCandidates = baselineOptions.length > 0
  const selectedBaselineOpt = resolveSelectedPriorCandidate(
    manualOverride,
    baselineOptions
  )

  const noPriorRegisteredLabel =
    uniqueSprints.length <= 1
      ? 'Sin corte anterior'
      : comparisonMode === WEEKLY_COMPARISON_MODES.VS_PREVIOUS_WEEK
        ? 'Sin corte semanal anterior'
        : 'Sin corte anterior'

  let baselineSummary = null
  let baselineLabel = 'Sin corte de comparación'
  let baselineTitleWithShortDates = ''
  const baselineRelationLabel =
    selectedBaselineOpt?.relation === 'posterior' ? 'Comparado (Posterior)' : 'Anterior'

  if (selectedBaselineOpt?.type === 'weekly_cut' && selectedBaselineOpt.cutData) {
    const cut = selectedBaselineOpt.cutData
    baselineSummary = {
      progress: Number(cut.progress || 0),
      totalTasks: Number(cut.rowCount || 0),
      approvedTasks: Number(cut.approvedTasks || 0),
      readyForQaTasks: Number(cut.readyForQaTasks || 0),
      prApprovedTasks: Number(cut.prApprovedTasks || 0),
      inReviewWithoutPrTasks: Number(cut.inReviewWithoutPrTasks || 0),
      inProgressOnlyTasks: Number(cut.inProgressOnlyTasks || 0),
      todoTasks: Number(cut.todoTasks || 0),
      pausedTasks: Number(cut.pausedTasks || 0),
      blockedTasks: Number(cut.blockedTasks || 0),
      incompleteFieldsCount: Number(cut.incompleteFieldsCount ?? cut.developerNadCount ?? 0),
    }
    baselineLabel = selectedBaselineOpt.shortTitle
    baselineTitleWithShortDates = selectedBaselineOpt.shortTitle
  } else if (selectedBaselineOpt?.type === 'sprint' && selectedBaselineOpt.sprint) {
    const baseSp = selectedBaselineOpt.sprint
    baselineSummary = resolveSprintSummaryLazy(baseSp, resolveDataset)
    baselineLabel = baseSp.shortCodeLabel || baseSp.cleanTitle
    baselineTitleWithShortDates = baseSp.titleWithShortDates || baselineLabel
  }

  const urlCheck = validateClickUpAuditUrl(currentSprint?.clickupUrl || '')
  const health = evaluateSquadHealthStatus(currentSummary)
  const appWebHours = computeDiscreteAppWebHours(
    project,
    uniqueSprints,
    currentSprint,
    resolveDataset
  )

  const currentShortLabel =
    currentSprint?.shortCodeLabel || currentSprint?.cleanTitle || 'Sprint actual'
  const comparisonInsight = buildExecutiveComparisonInsight({
    comparisonMode,
    currentSummary,
    baselineSummary,
    currentSprint,
    baselineSprint: selectedBaselineOpt?.sprint || null,
    currentLabel: currentShortLabel,
    baselineLabel,
    referenceDate,
  })

  const curIncomplete = Number(
    currentSummary.incompleteFieldsCount ?? currentSummary.developerNadCount ?? 0
  )
  const baseIncomplete = baselineSummary
    ? Number(baselineSummary.incompleteFieldsCount ?? baselineSummary.developerNadCount ?? 0)
    : null

  const deltas = {
    progress: computeExecutiveDelta(
      currentSummary.progress,
      baselineSummary ? baselineSummary.progress : null,
      { inverse: false, suffix: '%', decimals: 1 }
    ),
    inReviewWithoutPr: computeExecutiveDelta(
      currentSummary.inReviewWithoutPrTasks,
      baselineSummary ? baselineSummary.inReviewWithoutPrTasks : null,
      { inverse: true }
    ),
    blocked: computeExecutiveDelta(
      currentSummary.blockedTasks,
      baselineSummary ? baselineSummary.blockedTasks : null,
      { inverse: true }
    ),
    incomplete: computeExecutiveDelta(curIncomplete, baseIncomplete, { inverse: true }),
  }

  return {
    project,
    hasSprints: true,
    uniqueSprints,
    chronologicalSprintsAsc: [...uniqueSprints].reverse(),
    currentSprint,
    currentSummary,
    barSegments: buildSegmentedBarItems(currentSummary),
    currentDatesLabel: currentSprint?.realDateRangeLabel || 'Sin fechas definidas',
    baselineOptions,
    hasPriorCandidates,
    noPriorRegisteredLabel,
    selectedBaselineKey: selectedBaselineOpt?.key || '',
    previousSprint: selectedBaselineOpt?.sprint || null,
    hasBaseline: Boolean(baselineSummary),
    baselineSummary,
    baselineBarSegments: baselineSummary ? buildSegmentedBarItems(baselineSummary) : [],
    baselineLabel,
    baselineRelationLabel,
    baselineTitleWithShortDates,
    comparisonInsight,
    health,
    deltas,
    appWebHours,
    clickupAudit: {
      hasUrl: Boolean(urlCheck.valid && urlCheck.normalizedUrl),
      url: urlCheck.normalizedUrl,
      hostLabel: urlCheck.hostLabel,
    },
  }
}

function aggregatePortfolioGlobalKpis(squadCards, comparisonMode) {
  let weightedProgressNum = 0
  let totalTasks = 0
  let approvedTasks = 0
  let readyForQaTasks = 0
  let prApprovedTasks = 0
  let inProgressOnlyTasks = 0
  let todoTasks = 0
  let inReviewWithoutPrTasks = 0
  let blockedTasks = 0
  let pausedTasks = 0
  let rejectedTasks = 0
  let urgentBlockedTasks = 0
  let incompleteFieldsCount = 0
  let incompleteTasksCount = 0

  let symCurWeightedNum = 0
  let symCurTasks = 0
  let symBaseWeightedNum = 0
  let symBaseTasks = 0
  let symCurInReview = 0
  let symBaseInReview = 0
  let symCurBlocked = 0
  let symBaseBlocked = 0
  let symCurIncomplete = 0
  let symBaseIncomplete = 0
  let squadsWithBaselineCount = 0

  let globalResolvedBugs = 0
  let globalTotalBugs = 0
  const qa2ActiveSamples = []
  let qa3ActiveCount = 0
  let qa3TotalRecurring = 0

  for (const card of squadCards) {
    const cur = card.currentSummary
    const tasks = Number(cur?.totalTasks || 0)
    const curInc = Number(cur?.incompleteFieldsCount ?? cur?.developerNadCount ?? 0)

    totalTasks += tasks
    weightedProgressNum += Number(cur?.progress || 0) * tasks
    approvedTasks += Number(cur?.approvedTasks || 0)
    readyForQaTasks += Number(cur?.readyForQaTasks || 0)
    prApprovedTasks += Number(cur?.prApprovedTasks || 0)
    inProgressOnlyTasks += Number(cur?.inProgressOnlyTasks || 0)
    todoTasks += Number(cur?.todoTasks || 0)
    inReviewWithoutPrTasks += Number(cur?.inReviewWithoutPrTasks || 0)
    blockedTasks += Number(cur?.blockedTasks || 0)
    pausedTasks += Number(cur?.pausedTasks || 0)
    rejectedTasks += Number(cur?.rejectedTasks || 0)
    urgentBlockedTasks += Number(cur?.urgentBlockedTasks || 0)
    incompleteFieldsCount += curInc
    incompleteTasksCount += Number(cur?.incompleteTasksCount ?? 0)

    const qa = cur?.qaIndicators
    if (qa?.indicator1) {
      globalResolvedBugs += Number(qa.indicator1.resolvedBugs ?? qa.indicator1.value ?? 0)
      globalTotalBugs += Number(qa.indicator1.totalBugs ?? 0)
    }
    if (qa?.indicator2 && !qa.indicator2.missingOriginField) {
      qa2ActiveSamples.push(Number(qa.indicator2.value || 0))
    }
    if (qa?.indicator3 && !qa.indicator3.missingOriginField) {
      qa3ActiveCount += 1
      qa3TotalRecurring += Number(qa.indicator3.value || 0)
    }

    if (card.hasBaseline && card.baselineSummary) {
      squadsWithBaselineCount += 1
      const b = card.baselineSummary
      const bTasks = Number(b.totalTasks || 0)
      const bInc = Number(b.incompleteFieldsCount ?? b.developerNadCount ?? 0)

      symCurTasks += tasks
      symCurWeightedNum += Number(cur?.progress || 0) * tasks
      symBaseTasks += bTasks
      symBaseWeightedNum += Number(b.progress || 0) * bTasks

      symCurInReview += Number(cur?.inReviewWithoutPrTasks || 0)
      symBaseInReview += Number(b.inReviewWithoutPrTasks || 0)
      symCurBlocked += Number(cur?.blockedTasks || 0)
      symBaseBlocked += Number(b.blockedTasks || 0)
      symCurIncomplete += curInc
      symBaseIncomplete += bInc
    }
  }

  const activeTeamsCount = squadCards.length
  const globalProgress = totalTasks > 0 ? round(weightedProgressNum / totalTasks, 1) : 0
  const hasSymBaseline = squadsWithBaselineCount > 0
  const symCurrentProgress =
    hasSymBaseline && symCurTasks > 0 ? round(symCurWeightedNum / symCurTasks, 1) : 0
  const symBaseProgress =
    hasSymBaseline && symBaseTasks > 0
      ? round(symBaseWeightedNum / symBaseTasks, 1)
      : hasSymBaseline
        ? 0
        : null

  const qa2Avg =
    qa2ActiveSamples.length > 0
      ? round(qa2ActiveSamples.reduce((a, b) => a + b, 0) / qa2ActiveSamples.length, 1)
      : 0

  const globalTotalsMap = {
    approvedTasks,
    readyForQaTasks,
    prApprovedTasks,
    inReviewWithoutPrTasks,
    inProgressOnlyTasks,
    todoTasks,
    pausedTasks,
    blockedTasks,
  }
  const globalStatusBreakdown = OFFICIAL_8_STATUS_SPECS.map((spec) => {
    const count = globalTotalsMap[spec.prop] || 0
    return {
      key: spec.key,
      label: spec.label,
      shortLabel: spec.shortLabel,
      weight: spec.weight,
      count,
      pct: totalTasks > 0 ? round((count / totalTasks) * 100, 1) : 0,
    }
  })

  const globalResolvedPct =
    globalTotalBugs > 0 ? round((globalResolvedBugs / globalTotalBugs) * 100, 0) : 0
  const allQaMissing = false
  const qa1DisplayValue =
    globalTotalBugs > 0
      ? `${globalResolvedBugs} / ${globalTotalBugs}`
      : '0 / 0 · Sin bugs'
  const qa1BadgeLabel =
    globalTotalBugs > 0 ? `${globalResolvedPct}% Aprobado` : 'Sin bugs'
  const qa1PillText =
    globalTotalBugs > 0
      ? `Calidad QA: ${globalResolvedBugs} / ${globalTotalBugs} (${globalResolvedPct}% Aprobado)`
      : 'Calidad QA: 0 / 0 · Sin bugs'

  return {
    comparisonPrefixLabel:
      comparisonMode === WEEKLY_COMPARISON_MODES.VS_PREVIOUS_WEEK
        ? 'Semana Ant.'
        : 'Sprint Ant.',
    hasReferenceHistory: hasSymBaseline,
    referenceSummaryLabel: hasSymBaseline
      ? `Referencia cortes anteriores: ${symBaseProgress}% (en ${squadsWithBaselineCount} ${squadsWithBaselineCount === 1 ? 'equipo' : 'equipos'} con historial)`
      : 'Sin cortes anteriores registrados para referencia',
    symmetricScopeLabel: hasSymBaseline
      ? `Comparado en ${squadsWithBaselineCount} de ${activeTeamsCount} equipos con historial`
      : 'Sin corte previo disponible',
    activeTeamsCount,
    globalProgress,
    symmetricBaseProgress: symBaseProgress,
    progressDelta: computeExecutiveDelta(
      hasSymBaseline ? symCurrentProgress : globalProgress,
      symBaseProgress,
      { inverse: false, suffix: '%', decimals: 1 }
    ),
    totalTasks,
    approvedTasks,
    readyForQaTasks,
    prApprovedTasks,
    inProgressOnlyTasks,
    todoTasks,
    inReviewWithoutPrTasks,
    inReviewDelta: computeExecutiveDelta(
      symCurInReview,
      hasSymBaseline ? symBaseInReview : null,
      { inverse: true }
    ),
    blockedTasks,
    pausedTasks,
    rejectedTasks,
    urgentBlockedTasks,
    blockedDelta: computeExecutiveDelta(
      symCurBlocked,
      hasSymBaseline ? symBaseBlocked : null,
      { inverse: true }
    ),
    incompleteFieldsCount,
    developerNadCount: incompleteFieldsCount,
    incompleteTasksCount,
    incompleteDelta: computeExecutiveDelta(
      symCurIncomplete,
      hasSymBaseline ? symBaseIncomplete : null,
      { inverse: true }
    ),
    globalStatusBreakdown,
    globalBarSegments: buildSegmentedBarItems({
      totalTasks,
      approvedTasks,
      readyForQaTasks,
      prApprovedTasks,
      inReviewWithoutPrTasks,
      inProgressOnlyTasks,
      todoTasks,
      pausedTasks,
      blockedTasks,
      rejectedTasks,
    }),
    allQaMissing,
    globalQaSummary: {
      indicator1: {
        value: globalResolvedBugs,
        resolvedBugs: globalResolvedBugs,
        totalBugs: globalTotalBugs,
        resolvedPct: globalResolvedPct,
        isZeroBugs: globalTotalBugs === 0,
        displayValue: qa1DisplayValue,
        pillText: qa1PillText,
        missingOriginField: false,
        badgeLabel: qa1BadgeLabel,
      },
      indicator2: {
        value: qa2ActiveSamples.length > 0 ? qa2Avg : 0,
        displayValue: qa2ActiveSamples.length > 0 ? `${qa2Avg}d` : '0d',
        missingOriginField: qa2ActiveSamples.length === 0,
        badgeLabel:
          qa2ActiveSamples.length > 0
            ? `${qa2ActiveSamples.length} equipo(s)`
            : PENDING_QA_FIELD_BADGE,
      },
      indicator3: {
        value: qa3ActiveCount > 0 ? qa3TotalRecurring : 0,
        displayValue: qa3ActiveCount > 0 ? `${qa3TotalRecurring}` : '0',
        missingOriginField: qa3ActiveCount === 0,
        badgeLabel:
          qa3ActiveCount > 0 ? `${qa3ActiveCount} equipo(s)` : PENDING_QA_FIELD_BADGE,
      },
    },
    squadsWithBaselineCount,
    squadsWithSprintCount: activeTeamsCount,
  }
}

export function buildPortfolioWeeklyExecutiveReport({
  projects = [],
  sprints = [],
  comparisonMode = WEEKLY_COMPARISON_MODES.VS_PREVIOUS_SPRINT,
  manualOverrides = {},
  resolveDataset = null,
  resolveAudit = null,
  referenceDate = new Date(),
} = {}) {
  const configuredProjects = (Array.isArray(projects) ? projects : []).filter(
    (proj) => proj && proj.id && proj.active !== false
  )
  const safeSprints = Array.isArray(sprints) ? sprints : []

  const squadCards = configuredProjects
    .map((project) =>
      buildSingleSquadWeeklyCard({
        project,
        allSprints: safeSprints,
        comparisonMode,
        manualOverride: manualOverrides?.[project.id] || null,
        resolveDataset,
        resolveAudit,
        referenceDate,
      })
    )
    .filter(Boolean)

  const globalKpis = aggregatePortfolioGlobalKpis(squadCards, comparisonMode)

  return {
    squadCards,
    globalKpis,
  }
}
