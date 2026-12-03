/**
 * ============================================================================
 * Motor Único en Memoria de Horas para App Web: appWebHoursConsolidator.js
 * Capa: Application / Metrics
 * Descripción:
 *   Centraliza en memoria la consolidación de horas (`Time Logged`) EXCLUSIVA
 *   para el Squad App Web (ID 004 / `isAppWebSquad === true`), eliminando todo
 *   doble conteo a nivel de Sprint (Mejora 02) y a nivel Mensual (Mejora 01):
 *
 *   Reglas Base (Cero Doble Conteo):
 *   1. Solo horas propias (sin Rollup):
 *      - Lee exclusivamente la columna `Time Logged` propia de cada fila
 *        (jamás `Time Logged Rolled Up`), sin descontar horas de subtareas a
 *        Épicas o tareas padre ya que ClickUp separa las propias en `Time Logged`
 *        y el acumulado en `Time Logged Rolled Up`.
 *   2. Orden cronológico:
 *      - Ordena los Sprints de App Web de más antiguo a más reciente según su
 *        fecha de cierre/fin (o inicio / fechas del CSV / creación como fallback).
 *   3. Nivel Sprint (Mejora 02):
 *      - Mantiene `prevMaxMsByTaskId` recorriendo los Sprints previos en orden
 *        cronológico.
 *      - Deduplica repetidos dentro del mismo Sprint con `Math.max`.
 *      - Calcula `netMs = Math.max(0, currentSprintMs - previousSprintMs)` y
 *        `carryOverMs = Math.min(currentSprintMs, previousSprintMs)`.
 *   4. Nivel Mensual (Mejora 01):
 *      - Agrupa Sprints por mes calendario (`YYYY-MM`).
 *      - Deduplica estrictamente por `Task ID` dentro del mes (conservando la
 *        entrada del Sprint más reciente del mes y `Math.max` en empates).
 *      - Calcula el delta neto entre meses contra `prevMonthMaxMsByTaskId`.
 * ============================================================================
 */

import { isAppWebSquad } from '../../domain/schema/clickupSchemaConstants.js'
import { normalizeTaskId } from '../../domain/schema/taskHierarchy.js'
import {
  parseClickUpDate,
  stripOrdinalDateSuffixes
} from '../../domain/schema/dateResolutionPolicy.js'
import {
  decompressFromFirestore,
  decompressFromLocalCache
} from '../../infrastructure/compression/PayloadCompressionService.js'
import { normalizePersonName, splitAssignees } from '../../domain/entities/User.js'
import {
  capitalizePersonName,
  evaluateHomologatedStatus,
  parseClickUpTimeLoggedMinutes
} from './bentoSprintAnalytics.js'
import { formatCleanSprintTitle } from '../utils/sprintTitleFormatter.js'

const LOCAL_CACHE_SPRINT_KEY_PREFIX = 'epic_v1_sprint_utf16:'
const MS_PER_MINUTE = 60_000
const MS_PER_HOUR = 60 * MS_PER_MINUTE
const MS_PER_DAY = 24 * MS_PER_HOUR

const SPANISH_MONTH_LABELS = Object.freeze([
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre'
])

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
  'Dic'
])

const MONTH_TOKEN_TO_INDEX = Object.freeze({
  ene: 0,
  enero: 0,
  jan: 0,
  january: 0,
  feb: 1,
  febrero: 1,
  february: 1,
  mar: 2,
  marzo: 2,
  march: 2,
  abr: 3,
  abril: 3,
  apr: 3,
  april: 3,
  may: 4,
  mayo: 4,
  jun: 5,
  junio: 5,
  june: 5,
  jul: 6,
  julio: 6,
  july: 6,
  ago: 7,
  agosto: 7,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  septiembre: 8,
  setiembre: 8,
  september: 8,
  oct: 9,
  octubre: 9,
  october: 9,
  nov: 10,
  noviembre: 10,
  november: 10,
  dic: 11,
  diciembre: 11,
  dec: 11,
  december: 11
})

/**
 * Candado estricto de Squad: habilita el motor de horas ÚNICAMENTE para App Web (ID 004).
 * Backend Core, Blockchain, App Mobile y SAE retornan `false` en todos los casos.
 *
 * @param {string|Object|null|undefined} context
 * @returns {boolean}
 */
export function isAppWebContext(context) {
  if (!context) return false

  const candidates =
    typeof context === 'object'
      ? [
          context.productId,
          context.squadId,
          context.squadName,
          context.projectName,
          context.squad,
          context.name,
          context.code,
          context.id
        ]
      : [context]

  for (const raw of candidates) {
    const token = String(raw ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
    if (!token) continue
    if (
      token.includes('mobile') ||
      token.includes('movil') ||
      token.includes('backend') ||
      token.includes('blockchain') ||
      token === 'sae' ||
      token === 'squad-sae' ||
      /\bsae\b/.test(token)
    ) {
      return false
    }
  }

  if (isAppWebSquad(context)) {
    return true
  }

  if (typeof context === 'object') {
    const code = String(context.code ?? '').trim()
    const id = String(context.productId ?? context.squadId ?? context.id ?? '')
      .trim()
      .toLowerCase()
    if (code === '004' || id === '004' || id === 'squad-app-web' || id === 'squad-web') {
      return true
    }
  } else {
    const str = String(context).trim().toLowerCase()
    if (str === '004' || str === 'squad-app-web' || str === 'squad-web') {
      return true
    }
  }

  return false
}

/**
 * Convierte minutos (>= 0) a formato `'Xh YYm'` con 2 dígitos en minutos (ej. `'42h 02m'`).
 * Retorna `'0h 0m'` cuando el total es menor o igual a cero.
 *
 * @param {number} minutes
 * @returns {string}
 */
export function formatHoursMinutesPadded(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0h 0m'
  const safe = Math.round(minutes)
  if (safe <= 0) return '0h 0m'
  const h = Math.floor(safe / 60)
  const m = String(safe % 60).padStart(2, '0')
  return `${h}h ${m}m`
}

/**
 * Convierte milisegundos (>= 0) al formato legible `'Xh YYm'` (ej. `'124h 52m'`, `'42h 02m'`).
 *
 * @param {number} ms
 * @returns {string}
 */
export function formatMsAsHoursMinutes(ms) {
  const safeMinutes =
    typeof ms === 'number' && Number.isFinite(ms) && ms > 0
      ? Math.round(ms / MS_PER_MINUTE)
      : 0
  return formatHoursMinutesPadded(safeMinutes)
}

/**
 * Formatea una diferencia neta de minutos con signo explícito (`+12h 05m` / `-66h 45m`).
 *
 * @param {number} deltaMinutes
 * @returns {string}
 */
export function formatSignedMinutesAsHoursMinutes(deltaMinutes) {
  const rounded = Number.isFinite(deltaMinutes) ? Math.round(deltaMinutes) : 0
  if (rounded === 0) return '0h 0m'
  const sign = rounded > 0 ? '+' : '-'
  const abs = Math.abs(rounded)
  const h = Math.floor(abs / 60)
  const m = String(abs % 60).padStart(2, '0')
  return `${sign}${h}h ${m}m`
}

/**
 * Formatea un porcentaje con coma decimal al estilo ejecutivo español (`-34,8%`, `+12,5%`, `0%`).
 *
 * @param {number} pctValue
 * @returns {string}
 */
export function formatSignedPctComma(pctValue) {
  if (!Number.isFinite(pctValue) || Math.abs(pctValue) < 0.05) return '0%'
  const rounded = Math.round(pctValue * 10) / 10
  const sign = rounded > 0 ? '+' : ''
  const str = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',')
  return `${sign}${str}%`
}

/**
 * Lee de forma case-insensitive exclusivamente la columna `Time Logged` propia
 * (NUNCA `Time Logged Rolled Up`) y la convierte a milisegundos enteros.
 *
 * @param {Object} row
 * @returns {number}
 */
function parseRawOwnTimeLoggedMs(row) {
  if (!row || typeof row !== 'object') return 0

  let rawVal = row['Time Logged'] ?? row.time_logged ?? row.timeLogged
  if (rawVal === undefined || rawVal === null || rawVal === '') {
    for (const [key, val] of Object.entries(row)) {
      const cleanKey = key.trim().toLowerCase()
      if (
        (cleanKey === 'time logged' || cleanKey === 'time_logged') &&
        val !== undefined &&
        val !== null &&
        val !== ''
      ) {
        rawVal = val
        break
      }
    }
  }

  if (rawVal === undefined || rawVal === null || rawVal === '') {
    return 0
  }

  if (typeof rawVal === 'number') {
    if (!Number.isFinite(rawVal) || rawVal <= 0) return 0
    return rawVal >= 1000 ? Math.round(rawVal) : Math.round(rawVal * MS_PER_HOUR)
  }

  const trimmed = String(rawVal).replace(/[\[\]"']/g, '').trim()
  if (!trimmed) return 0

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed)
    if (!Number.isFinite(num) || num <= 0) return 0
    return num >= 1000 ? Math.round(num) : Math.round(num * MS_PER_HOUR)
  }

  const minutes = parseClickUpTimeLoggedMinutes(trimmed)
  if (!Number.isFinite(minutes) || minutes <= 0) return 0
  return Math.round(minutes * MS_PER_MINUTE)
}

/**
 * Extrae el Task ID normalizado de una fila de ClickUp.
 *
 * @param {Object} row
 * @returns {string}
 */
function resolveRowTaskId(row) {
  if (!row || typeof row !== 'object') return ''
  return normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.taskId ?? row.id)
}

/**
 * Extrae las horas propias en milisegundos de una tarea leyendo exclusivamente
 * `Time Logged` (jamás `Time Logged Rolled Up`) y sin descontar horas de subtareas
 * a Épicas o padres, pues ClickUp ya exporta por separado el tiempo propio directo.
 *
 * @param {Object} row
 * @returns {number} Milisegundos propios (>= 0)
 */
export function extractTaskOwnTimeLoggedMs(row) {
  if (!row || typeof row !== 'object') return 0
  return parseRawOwnTimeLoggedMs(row)
}

/**
 * Resuelve los ejecutores activos de una fila respetando co-asignación y exclusión
 * del Aprobador MR cuando existen múltiples asignados.
 *
 * @param {Object} row
 * @param {((name: string) => boolean)|null} [isDeveloperExcluded]
 * @returns {{ isUnassigned: boolean, executors: Array<{ key: string, name: string, isUnassigned: boolean }> }}
 */
function resolveTaskActiveExecutors(row, isDeveloperExcluded = null) {
  const rawAssigneeSource =
    row?.['Assignee'] ??
    row?.['Assignees'] ??
    row?.assignee ??
    row?.assignees ??
    row?.developer ??
    row?.developers ??
    row?.assignedTo ??
    (Array.isArray(row?.allAssignees) && row.allAssignees.length > 0 ? row.allAssignees : null) ??
    row?.primaryAssignee ??
    row?.['Personas asignadas'] ??
    row?.['Persona asignada'] ??
    row?.['Asignado a'] ??
    row?.['Asignado'] ??
    row?.['Responsable'] ??
    ''

  const rawAssignees = splitAssignees(rawAssigneeSource)
  const rawApproverCell =
    row?.['Aprobador MR (users)'] ??
    row?.['Aprobador MR'] ??
    row?.['Aprobador'] ??
    row?.approver ??
    ''
  const rowApprovers = new Set(
    splitAssignees(rawApproverCell)
      .map((a) => normalizePersonName(a))
      .filter((a) => a && a !== 'sin asignar' && a !== 'sin responsable')
  )

  const namedAssignees = rawAssignees
    .map((rawName) => {
      const cap = capitalizePersonName(rawName)
      const norm = normalizePersonName(cap || rawName)
      return { raw: rawName, name: cap || rawName, norm }
    })
    .filter(
      (entry) =>
        entry.norm &&
        entry.norm !== 'sin asignar' &&
        entry.norm !== 'sin responsable' &&
        entry.norm !== 'admin' &&
        entry.norm !== 'admin@epicapp.io'
    )

  if (namedAssignees.length === 0) {
    if (typeof isDeveloperExcluded === 'function' && isDeveloperExcluded('Sin asignar')) {
      return { isUnassigned: true, executors: [] }
    }
    return {
      isUnassigned: true,
      executors: [{ key: '__unassigned__', name: 'Sin responsable', isUnassigned: true }]
    }
  }

  const nonApprovers =
    namedAssignees.length > 1 && rowApprovers.size > 0
      ? namedAssignees.filter((entry) => !rowApprovers.has(entry.norm))
      : namedAssignees
  const baseExecutors = nonApprovers.length > 0 ? nonApprovers : namedAssignees

  const uniqueByNorm = new Map()
  for (const entry of baseExecutors) {
    if (typeof isDeveloperExcluded === 'function' && isDeveloperExcluded(entry.name)) {
      continue
    }
    if (!uniqueByNorm.has(entry.norm)) {
      uniqueByNorm.set(entry.norm, {
        key: entry.norm,
        name: entry.name,
        isUnassigned: false
      })
    }
  }

  return {
    isUnassigned: false,
    executors: Array.from(uniqueByNorm.values())
  }
}

/**
 * Resuelve las filas válidas almacenadas de un Sprint desde memoria, `schemaStore`,
 * caché local UTF-16 o payload LZW de Firestore (solo lectura).
 *
 * @param {Object} sprint
 * @param {Object} [options={}]
 * @returns {Array<Object>}
 */
export function resolveSprintRows(sprint, options = {}) {
  if (!sprint || typeof sprint !== 'object') return []
  const { schemaStore = null, activeSprintId = '', activeRows = null } = options

  let rawRows = null

  if (
    activeSprintId &&
    sprint.id === activeSprintId &&
    Array.isArray(activeRows) &&
    activeRows.length > 0
  ) {
    rawRows = activeRows
  }

  if (!rawRows && sprint.id && schemaStore?.sprintsDatasetMap?.[sprint.id]?.prunedRows?.length > 0) {
    rawRows = schemaStore.sprintsDatasetMap[sprint.id].prunedRows
  }

  if (!rawRows && Array.isArray(sprint.prunedRows) && sprint.prunedRows.length > 0) {
    rawRows = sprint.prunedRows
  }

  if (!rawRows && sprint.id && typeof localStorage !== 'undefined') {
    try {
      const cachedUtf16 = localStorage.getItem(`${LOCAL_CACHE_SPRINT_KEY_PREFIX}${sprint.id}`)
      if (cachedUtf16) {
        const unpackedLocal = decompressFromLocalCache(cachedUtf16)
        if (unpackedLocal && Array.isArray(unpackedLocal.prunedRows)) {
          rawRows = unpackedLocal.prunedRows
        }
      }
    } catch {
      // Continuar con fallback de Firestore payload
    }
  }

  if (!rawRows && sprint.compressedDatasetBase64) {
    try {
      const unpackedRemote = decompressFromFirestore(sprint.compressedDatasetBase64)
      if (unpackedRemote && Array.isArray(unpackedRemote.prunedRows)) {
        rawRows = unpackedRemote.prunedRows
      }
    } catch {
      rawRows = []
    }
  }

  if (!Array.isArray(rawRows) || rawRows.length === 0) return []

  const validRows = rawRows.filter(
    (row) =>
      row &&
      typeof row === 'object' &&
      row.isIncongruent !== true &&
      row.isOfficialSprintTask !== false &&
      row.incongruenceType !== 'TAREA_ARCHIVADA'
  )

  return validRows
}

/**
 * Extrae el año de referencia más confiable de un Sprint para resolver rangos
 * textuales sin año (ej. `(09 Nov - 20 Nov)`).
 *
 * @param {Object} sprint
 * @param {Array<Object>} [sprintRows=[]]
 * @returns {number}
 */
function resolveReferenceYearForSprint(sprint, sprintRows = []) {
  for (const row of sprintRows) {
    if (!row || typeof row !== 'object') continue
    const rawDate =
      row['Fecha de Fin (DES) (date)'] ??
      row['Fecha de Fin (DES)'] ??
      row['Start Date'] ??
      row['Date Done'] ??
      row['Date Updated'] ??
      row['Date Created']
    const parsed = parseClickUpDate(stripOrdinalDateSuffixes(rawDate))
    if (parsed) return parsed.getFullYear()
  }

  const metaDate =
    parseClickUpDate(sprint?.endDate) ||
    parseClickUpDate(sprint?.startDate) ||
    parseClickUpDate(sprint?.lastCsvUpdatedAt) ||
    parseClickUpDate(sprint?.createdAt)
  if (metaDate) return metaDate.getFullYear()

  return new Date().getFullYear()
}

/**
 * Normaliza una instancia Date a mediodía local (`12:00:00`) para comparaciones de días calendario sin desfase horario.
 *
 * @param {Date|null} d
 * @returns {Date|null}
 */
function normalizeCalendarDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0)
}

/**
 * Formatea una Date a clave `'YYYY-MM-DD'`.
 *
 * @param {Date|null} d
 * @returns {string}
 */
function toCalendarDayKey(d) {
  const norm = normalizeCalendarDate(d)
  if (!norm) return ''
  return `${norm.getFullYear()}-${String(norm.getMonth() + 1).padStart(2, '0')}-${String(norm.getDate()).padStart(2, '0')}`
}

/**
 * Formatea una Date como `'09 Nov'` (o `'09 Nov 2026'` si `includeYear === true`).
 *
 * @param {Date|null} d
 * @param {boolean} [includeYear=false]
 * @returns {string}
 */
function formatSpanishDayMonth(d, includeYear = false) {
  const norm = normalizeCalendarDate(d)
  if (!norm) return ''
  const dd = String(norm.getDate()).padStart(2, '0')
  const mon = SPANISH_SHORT_MONTH_LABELS[norm.getMonth()] || ''
  return includeYear ? `${dd} ${mon} ${norm.getFullYear()}` : `${dd} ${mon}`
}

/**
 * Extrae el par `{ startDate, endDate }` embebido en el título o columna `Sprints`
 * (ej. `'Sprint 8 (09 Nov - 20 Nov)'`, `'Sprint 8 (09/11/2026 - 20/11/2026)'`,
 * `'Sprint 9 (23/11 - 04/12)'` o `'Sprint 8 (2026-11-09 - 2026-11-20)'`).
 *
 * @param {string} text
 * @param {number} fallbackYear
 * @returns {{ startDate: Date, endDate: Date }|null}
 */
export function parseSprintDateRangeFromText(text, fallbackYear = new Date().getFullYear()) {
  const clean = String(text ?? '')
    .replace(/[\[\]{}]/g, '')
    .trim()
  if (!clean) return null

  // 1. Formato ISO rango: "2026-11-09 - 2026-11-20"
  const isoRangeMatch =
    /\b(\d{4})-(\d{2})-(\d{2})\s*(?:[-–—]|al?|to)\s*(\d{4})-(\d{2})-(\d{2})\b/i.exec(clean)
  if (isoRangeMatch) {
    const start = new Date(
      Number.parseInt(isoRangeMatch[1], 10),
      Number.parseInt(isoRangeMatch[2], 10) - 1,
      Number.parseInt(isoRangeMatch[3], 10),
      12,
      0,
      0,
      0
    )
    const end = new Date(
      Number.parseInt(isoRangeMatch[4], 10),
      Number.parseInt(isoRangeMatch[5], 10) - 1,
      Number.parseInt(isoRangeMatch[6], 10),
      12,
      0,
      0,
      0
    )
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      return start <= end ? { startDate: start, endDate: end } : { startDate: end, endDate: start }
    }
  }

  // 2. Formato textual con mes: "(09 Nov - 20 Nov)" o "(23 Nov 2026 - 04 Dic 2026)"
  const textualMatch =
    /\b(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóú]{3,10})(?:\s+(\d{4}))?\s*(?:[-–—]|al?|to)\s*(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóú]{3,10})(?:\s+(\d{4}))?/i.exec(
      clean
    )
  if (textualMatch) {
    const startDay = Number.parseInt(textualMatch[1], 10)
    const startMonthIdx = MONTH_TOKEN_TO_INDEX[textualMatch[2].toLowerCase()]
    const endDay = Number.parseInt(textualMatch[4], 10)
    const endMonthIdx = MONTH_TOKEN_TO_INDEX[textualMatch[5].toLowerCase()]
    const explicitStartYear = textualMatch[3] ? Number.parseInt(textualMatch[3], 10) : null
    const explicitEndYear = textualMatch[6] ? Number.parseInt(textualMatch[6], 10) : null

    if (
      startMonthIdx !== undefined &&
      endMonthIdx !== undefined &&
      startDay >= 1 &&
      startDay <= 31 &&
      endDay >= 1 &&
      endDay <= 31
    ) {
      let endYear = explicitEndYear ?? explicitStartYear ?? fallbackYear
      let startYear = explicitStartYear ?? endYear
      if (!explicitStartYear && !explicitEndYear && startMonthIdx > endMonthIdx) {
        // Cruce de año (ej. "21 Dic - 02 Ene"): startYear es el año previo al cierre
        startYear = endYear - 1
      }
      const start = new Date(startYear, startMonthIdx, startDay, 12, 0, 0, 0)
      const end = new Date(endYear, endMonthIdx, endDay, 12, 0, 0, 0)
      return start <= end ? { startDate: start, endDate: end } : { startDate: end, endDate: start }
    }
  }

  // 3. Formato con barras o guiones cortos: "(09/11/2026 - 20/11/2026)", "(23/11 - 04/12)" o "(10/5 - 10/16)"
  const slashMatch =
    /\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\s*(?:[-–—]|al?|to)\s*(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/i.exec(
      clean
    )
  if (slashMatch) {
    const a1 = Number.parseInt(slashMatch[1], 10)
    const b1 = Number.parseInt(slashMatch[2], 10)
    const a2 = Number.parseInt(slashMatch[4], 10)
    const b2 = Number.parseInt(slashMatch[5], 10)
    const rawYear1 = slashMatch[3]
    const rawYear2 = slashMatch[6]
    const normalizeY = (y) => {
      const n = Number.parseInt(y, 10)
      return n < 100 ? 2000 + n : n
    }
    const yEnd = rawYear2 ? normalizeY(rawYear2) : rawYear1 ? normalizeY(rawYear1) : fallbackYear
    const yStart = rawYear1 ? normalizeY(rawYear1) : yEnd

    let isMdy = false
    if (a1 > 12 || a2 > 12) isMdy = false
    else if (b1 > 12 || b2 > 12) isMdy = true
    else if (a1 === a2 && b1 !== b2) isMdy = true
    else if (b1 === b2 && a1 !== a2) isMdy = false
    else {
      const dmyStart = new Date(yStart, b1 - 1, a1, 12, 0, 0, 0)
      const dmyEnd = new Date(b2 < b1 && !rawYear1 && !rawYear2 ? yEnd + 1 : yEnd, b2 - 1, a2, 12, 0, 0, 0)
      const mdyStart = new Date(yStart, a1 - 1, b1, 12, 0, 0, 0)
      const mdyEnd = new Date(a2 < a1 && !rawYear1 && !rawYear2 ? yEnd + 1 : yEnd, a2 - 1, b2, 12, 0, 0, 0)
      const dmySpan = (dmyEnd - dmyStart) / MS_PER_DAY
      const mdySpan = (mdyEnd - mdyStart) / MS_PER_DAY
      if (mdySpan >= 1 && mdySpan <= 45 && !(dmySpan >= 1 && dmySpan <= 45)) {
        isMdy = true
      }
    }

    const day1 = isMdy ? b1 : a1
    const month1 = isMdy ? a1 : b1
    const day2 = isMdy ? b2 : a2
    const month2 = isMdy ? a2 : b2
    if (
      month1 >= 1 &&
      month1 <= 12 &&
      month2 >= 1 &&
      month2 <= 12 &&
      day1 >= 1 &&
      day1 <= 31 &&
      day2 >= 1 &&
      day2 <= 31
    ) {
      const adjStartYear = !rawYear1 && !rawYear2 && month1 > month2 ? yEnd - 1 : yStart
      const start = new Date(adjStartYear, month1 - 1, day1, 12, 0, 0, 0)
      const end = new Date(yEnd, month2 - 1, day2, 12, 0, 0, 0)
      return start <= end ? { startDate: start, endDate: end } : { startDate: end, endDate: start }
    }
  }

  return null
}

/**
 * Resuelve los límites reales `{ startDate, endDate, startKey, endKey }` de un Sprint
 * evaluando campos explícitos, rango en el título, columna `Sprints` del CSV y fechas de filas.
 *
 * @param {Object} sprint
 * @param {Array<Object>} [sprintRows=[]]
 * @returns {{ startDate: Date|null, endDate: Date|null, startKey: string, endKey: string, hasExplicitRange: boolean }}
 */
export function resolveSprintDateBounds(sprint, sprintRows = []) {
  const refYear = resolveReferenceYearForSprint(sprint, sprintRows)
  const explicitStart = normalizeCalendarDate(
    parseClickUpDate(stripOrdinalDateSuffixes(sprint?.startDate))
  )
  const explicitEnd = normalizeCalendarDate(
    parseClickUpDate(stripOrdinalDateSuffixes(sprint?.endDate))
  )

  let titleRange = parseSprintDateRangeFromText(
    sprint?.detectedSprintName || sprint?.name,
    refYear
  )
  if (!titleRange) {
    titleRange = parseSprintDateRangeFromText(sprint?.name, refYear)
  }

  let csvRange = null
  if (!titleRange && (!explicitStart || !explicitEnd)) {
    for (const row of sprintRows.slice(0, 25)) {
      if (!row || typeof row !== 'object') continue
      const sprintCell = row['Sprints'] ?? row.sprints ?? row['Sprint'] ?? ''
      if (sprintCell) {
        const parsed = parseSprintDateRangeFromText(String(sprintCell), refYear)
        if (parsed) {
          csvRange = parsed
          break
        }
      }
    }
  }

  const startDate =
    explicitStart || titleRange?.startDate || csvRange?.startDate || null
  const endDate =
    explicitEnd || titleRange?.endDate || csvRange?.endDate || null

  if (startDate && endDate) {
    const orderedStart = startDate <= endDate ? startDate : endDate
    const orderedEnd = startDate <= endDate ? endDate : startDate
    return {
      startDate: orderedStart,
      endDate: orderedEnd,
      startKey: toCalendarDayKey(orderedStart),
      endKey: toCalendarDayKey(orderedEnd),
      hasExplicitRange: true
    }
  }

  // Fallback con fechas mínimas y máximas observadas en las filas del CSV
  let minRowDate = null
  let maxRowDate = null
  for (const row of sprintRows) {
    if (!row || typeof row !== 'object') continue
    const candidates = [
      parseClickUpDate(stripOrdinalDateSuffixes(row['Start Date'] ?? row['Date Started'])),
      parseClickUpDate(
        stripOrdinalDateSuffixes(row['Fecha de Fin (DES) (date)'] ?? row['Fecha de Fin (DES)'])
      ),
      parseClickUpDate(stripOrdinalDateSuffixes(row['Date Done'] ?? row['Date Updated']))
    ]
      .map(normalizeCalendarDate)
      .filter(Boolean)

    for (const d of candidates) {
      if (!minRowDate || d < minRowDate) minRowDate = d
      if (!maxRowDate || d > maxRowDate) maxRowDate = d
    }
  }

  const finalStart = startDate || minRowDate || endDate || null
  const finalEnd = endDate || maxRowDate || startDate || null

  return {
    startDate: finalStart,
    endDate: finalEnd,
    startKey: toCalendarDayKey(finalStart),
    endKey: toCalendarDayKey(finalEnd),
    hasExplicitRange: Boolean(explicitStart || explicitEnd || titleRange || csvRange)
  }
}

/**
 * Normaliza el nombre base de un Sprint eliminando sufijos de tipo de CSV
 * (`Solo Visibles`, `Todas las Columnas`), copias `(1)`, `(2)` y rangos de fecha.
 *
 * @param {string} rawName
 * @returns {string}
 */
function normalizeBaseSprintName(rawName) {
  return String(rawName ?? '')
    .replace(/[\[\]{}]/g, '')
    .replace(/\((?:solo\s+(?:columnas\s+)?visibles|todas\s+las\s+columnas|all\s+columns|visibles|todas|copia|\d+)\)/gi, ' ')
    .replace(/\b(?:solo\s+(?:columnas\s+)?visibles|todas\s+las\s+columnas|all\s+columns)\b/gi, ' ')
    .replace(/\([^)]*\d+[^)]*\)/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*[-–—|•]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Construye una firma de período de Sprint para identificar cortes hermanos del
 * mismo Sprint (`Visibles` + `Todas las Columnas`) y agruparlos como un único período.
 *
 * @param {Object} sprint
 * @param {Array<Object>} [sprintRows=[]]
 * @returns {{
 *   periodKey: string,
 *   bounds: Object,
 *   baseName: string,
 *   ordinal: number,
 *   taskIds: Set<string>,
 *   monthKey: string
 * }}
 */
export function resolveSprintPeriodSignature(sprint, sprintRows = []) {
  const bounds = resolveSprintDateBounds(sprint, sprintRows)
  const rawTitle = sprint?.detectedSprintName || sprint?.name || ''
  const baseName = normalizeBaseSprintName(rawTitle)
  const ordinal = extractSprintOrdinalNumber(sprint)
  const { monthKey } = resolveSprintMonthKey(sprint, sprintRows)

  const taskIds = new Set()
  for (const row of sprintRows) {
    const tid = resolveRowTaskId(row)
    if (tid) taskIds.add(tid)
  }

  let periodKey = ''
  if (bounds.hasExplicitRange && bounds.startKey && bounds.endKey) {
    periodKey = `range:${bounds.startKey}__${bounds.endKey}`
  } else if (ordinal !== Number.MAX_SAFE_INTEGER) {
    periodKey = `ord:${monthKey || 'any'}:sprint-${ordinal}`
  } else if (baseName) {
    periodKey = `name:${monthKey || 'any'}:${baseName}`
  } else {
    periodKey = `id:${sprint?.id || Math.random().toString(36).slice(2)}`
  }

  return {
    periodKey,
    bounds,
    baseName,
    ordinal,
    taskIds,
    monthKey
  }
}

/**
 * Determina si dos Sprints representan el mismo período de Sprint (por ejemplo,
 * carga dual `Visibles` + `Todas las Columnas` del `09/11/2026 – 20/11/2026`),
 * o si `candidatePrev` NO es estrictamente anterior en fecha a `activeSig`.
 *
 * @param {Object} prevSig
 * @param {Object} activeSig
 * @returns {boolean} `true` si `prevSig` pertenece al mismo período o no es estrictamente anterior
 */
function shouldSkipAsSameOrNonPriorPeriod(prevSig, activeSig) {
  if (!prevSig || !activeSig) return false

  // 1. Misma firma explícita de período (rango de fechas idéntico o mismo Sprint en el mes)
  if (prevSig.periodKey && prevSig.periodKey === activeSig.periodKey) {
    return true
  }

  // 2. Regla estricta cronológica: solo períodos anteriores cuyo endDate < active.startDate
  if (
    prevSig.bounds.hasExplicitRange &&
    activeSig.bounds.hasExplicitRange &&
    prevSig.bounds.endDate &&
    activeSig.bounds.startDate
  ) {
    // Si cierra en o después del inicio del Sprint actual, pertenece al mismo ciclo o futuro -> no restar
    if (prevSig.bounds.endDate >= activeSig.bounds.startDate) {
      return true
    }
    // Si cerró estrictamente antes de que iniciara el período activo -> SÍ es período previo (Carry-Over)
    return false
  }

  // 3. Fallback cuando un corte carece de fechas explícitas: mismo nombre base o >= 75% Task IDs en común
  if (prevSig.baseName && activeSig.baseName && prevSig.baseName === activeSig.baseName) {
    return true
  }

  if (
    prevSig.ordinal !== Number.MAX_SAFE_INTEGER &&
    prevSig.ordinal === activeSig.ordinal &&
    prevSig.monthKey === activeSig.monthKey
  ) {
    return true
  }

  if (prevSig.taskIds.size > 0 && activeSig.taskIds.size > 0) {
    let overlap = 0
    for (const tid of activeSig.taskIds) {
      if (prevSig.taskIds.has(tid)) overlap += 1
    }
    const minSize = Math.min(prevSig.taskIds.size, activeSig.taskIds.size)
    if (minSize > 0 && overlap / minSize >= 0.75 && prevSig.monthKey === activeSig.monthKey) {
      return true
    }
  }

  return false
}

/**
 * Resuelve la fecha representativa del Sprint a partir de sus filas CSV cuando
 * no hay `endDate`/`startDate` explícitas.
 *
 * @param {Array<Object>} sprintRows
 * @returns {{ dominantMonthKey: string, latestDate: Date|null }}
 */
function resolveDatesFromSprintRows(sprintRows = []) {
  const monthCounts = new Map()
  let latestMs = -Infinity

  for (const row of sprintRows) {
    if (!row || typeof row !== 'object') continue
    const refDate =
      parseClickUpDate(
        stripOrdinalDateSuffixes(
          row['Fecha de Fin (DES) (date)'] ?? row['Fecha de Fin (DES)']
        )
      ) ||
      parseClickUpDate(
        stripOrdinalDateSuffixes(row['Start Date'] ?? row['Date Started'])
      ) ||
      parseClickUpDate(
        stripOrdinalDateSuffixes(
          row['Date Done'] ?? row['Date Updated'] ?? row['Date Created']
        )
      )

    if (!refDate) continue
    const ms = refDate.getTime()
    if (ms > latestMs) latestMs = ms
    const mKey = `${refDate.getFullYear()}-${String(refDate.getMonth() + 1).padStart(2, '0')}`
    monthCounts.set(mKey, (monthCounts.get(mKey) || 0) + 1)
  }

  let dominantMonthKey = ''
  let maxCount = -1
  for (const [mKey, count] of monthCounts.entries()) {
    if (count > maxCount || (count === maxCount && mKey.localeCompare(dominantMonthKey) > 0)) {
      maxCount = count
      dominantMonthKey = mKey
    }
  }

  return {
    dominantMonthKey,
    latestDate: Number.isFinite(latestMs) ? new Date(latestMs) : null
  }
}

/**
 * Extrae el número de Sprint si viene en el nombre (ej. `'Sprint 8'` -> `8`).
 *
 * @param {Object} sprint
 * @returns {number}
 */
function extractSprintOrdinalNumber(sprint) {
  const label = `${sprint?.name || ''} ${sprint?.detectedSprintName || ''}`
  const match = label.match(/\bsprint[-_\s]*0*(\d+)\b/i)
  return match ? Number.parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER
}

/**
 * Calcula la marca temporal cronológica principal de un Sprint para ordenarlo
 * de más antiguo a más reciente.
 *
 * @param {Object} sprint
 * @param {Array<Object>} [sprintRows=[]]
 * @returns {number}
 */
function resolveSprintChronologicalTimestamp(sprint, sprintRows = []) {
  const endDate = parseClickUpDate(stripOrdinalDateSuffixes(sprint?.endDate))
  if (endDate) return endDate.getTime()

  const startDate = parseClickUpDate(stripOrdinalDateSuffixes(sprint?.startDate))
  if (startDate) return startDate.getTime()

  const refYear = resolveReferenceYearForSprint(sprint, sprintRows)
  const titleRange = parseSprintDateRangeFromText(
    sprint?.detectedSprintName || sprint?.name,
    refYear
  )
  if (titleRange?.endDate) return titleRange.endDate.getTime()

  const { latestDate } = resolveDatesFromSprintRows(sprintRows)
  if (latestDate) return latestDate.getTime()

  const updatedOrCreated =
    parseClickUpDate(sprint?.lastCsvUpdatedAt) || parseClickUpDate(sprint?.createdAt)
  if (updatedOrCreated) return updatedOrCreated.getTime()

  return Number.MAX_SAFE_INTEGER
}

/**
 * Ordena los Sprints de App Web cronológicamente de más antiguo a más reciente.
 *
 * @param {Array<Object>} sprints
 * @param {Object} [options={}]
 * @returns {Array<Object>}
 */
export function sortAppWebSprintsChronologically(sprints = [], options = {}) {
  const safeList = Array.isArray(sprints) ? sprints.filter(Boolean) : []
  if (safeList.length <= 1) return [...safeList]

  const rowsCache = options.rowsBySprintId || new Map()

  const decorated = safeList.map((sprint) => {
    let sprintRows = rowsCache.get(sprint.id)
    if (!sprintRows) {
      sprintRows = resolveSprintRows(sprint, options)
      if (sprint.id) rowsCache.set(sprint.id, sprintRows)
    }
    return {
      sprint,
      ts: resolveSprintChronologicalTimestamp(sprint, sprintRows),
      ordinal: extractSprintOrdinalNumber(sprint),
      createdTs:
        parseClickUpDate(sprint?.createdAt)?.getTime() ??
        parseClickUpDate(sprint?.lastCsvUpdatedAt)?.getTime() ??
        Number.MAX_SAFE_INTEGER
    }
  })

  decorated.sort((a, b) => {
    if (a.ts !== b.ts) return a.ts - b.ts
    if (a.ordinal !== b.ordinal) return a.ordinal - b.ordinal
    if (a.createdTs !== b.createdTs) return a.createdTs - b.createdTs
    return String(a.sprint?.id || '').localeCompare(String(b.sprint?.id || ''))
  })

  return decorated.map((item) => item.sprint)
}

/**
 * Resuelve el mes calendario (`YYYY-MM`) al que pertenece un Sprint y su etiqueta legible.
 * Si el Sprint cruza cambio de mes (ej. `23 Nov – 04 Dic`), asigna el mes con mayor
 * cantidad de días calendario dentro del ciclo (ej. `Noviembre 2026`).
 *
 * @param {Object} sprint
 * @param {Array<Object>} [sprintRows=[]]
 * @returns {{ monthKey: string, monthLabel: string }}
 */
export function resolveSprintMonthKey(sprint, sprintRows = []) {
  const toMonthDescriptor = (dateObj) => {
    const yyyy = dateObj.getFullYear()
    const mmIdx = dateObj.getMonth()
    return {
      monthKey: `${yyyy}-${String(mmIdx + 1).padStart(2, '0')}`,
      monthLabel: `${SPANISH_MONTH_LABELS[mmIdx]} ${yyyy}`
    }
  }

  const refYear = resolveReferenceYearForSprint(sprint, sprintRows)
  const explicitStart = normalizeCalendarDate(
    parseClickUpDate(stripOrdinalDateSuffixes(sprint?.startDate))
  )
  const explicitEnd = normalizeCalendarDate(
    parseClickUpDate(stripOrdinalDateSuffixes(sprint?.endDate))
  )
  const titleRange =
    parseSprintDateRangeFromText(sprint?.detectedSprintName || sprint?.name, refYear) ||
    parseSprintDateRangeFromText(sprint?.name, refYear)

  const rangeStart = explicitStart || titleRange?.startDate || null
  const rangeEnd = explicitEnd || titleRange?.endDate || null

  if (rangeStart && rangeEnd) {
    const sDate = rangeStart <= rangeEnd ? rangeStart : rangeEnd
    const eDate = rangeStart <= rangeEnd ? rangeEnd : rangeStart
    const sKey = `${sDate.getFullYear()}-${String(sDate.getMonth() + 1).padStart(2, '0')}`
    const eKey = `${eDate.getFullYear()}-${String(eDate.getMonth() + 1).padStart(2, '0')}`
    if (sKey === eKey) {
      return toMonthDescriptor(eDate)
    }

    // Contar días calendario por mes dentro del ciclo (ej. 23 Nov..30 Nov = 8d vs 1 Dic..4 Dic = 4d -> Noviembre)
    const daysByMonth = new Map()
    const cursor = new Date(sDate.getFullYear(), sDate.getMonth(), sDate.getDate(), 12, 0, 0, 0)
    let guard = 0
    while (cursor <= eDate && guard < 120) {
      const mKey = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`
      daysByMonth.set(mKey, (daysByMonth.get(mKey) || 0) + 1)
      cursor.setDate(cursor.getDate() + 1)
      guard += 1
    }
    let bestKey = sKey
    let bestDays = -1
    for (const [mKey, days] of daysByMonth.entries()) {
      if (days > bestDays) {
        bestDays = days
        bestKey = mKey
      }
    }
    const [yStr, mStr] = bestKey.split('-')
    const mmIdx = Number.parseInt(mStr, 10) - 1
    if (mmIdx >= 0 && mmIdx <= 11) {
      return {
        monthKey: bestKey,
        monthLabel: `${SPANISH_MONTH_LABELS[mmIdx]} ${yStr}`
      }
    }
  }

  if (rangeEnd) return toMonthDescriptor(rangeEnd)
  if (rangeStart) return toMonthDescriptor(rangeStart)

  const { dominantMonthKey } = resolveDatesFromSprintRows(sprintRows)
  if (dominantMonthKey) {
    const [yStr, mStr] = dominantMonthKey.split('-')
    const mmIdx = Number.parseInt(mStr, 10) - 1
    if (mmIdx >= 0 && mmIdx <= 11) {
      return {
        monthKey: dominantMonthKey,
        monthLabel: `${SPANISH_MONTH_LABELS[mmIdx]} ${yStr}`
      }
    }
  }

  const fallbackDate =
    parseClickUpDate(sprint?.lastCsvUpdatedAt) ||
    parseClickUpDate(sprint?.createdAt) ||
    new Date()
  return toMonthDescriptor(fallbackDate)
}

/**
 * Reconcilia los minutos redondeados por desarrollador usando el método de resto mayor
 * (Hamilton) únicamente cuando el redondeo por persona difiere en ±1m de `totalNetMinutes`,
 * garantizando que la suma visible de desarrolladores cuadre al minuto exacto con el total.
 *
 * @param {Array<Object>} devEntries
 * @param {number} totalNetHoursMs
 * @returns {Array<Object>}
 */
function buildReconciledDeveloperList(devEntries, totalNetHoursMs) {
  const totalNetMinutes =
    totalNetHoursMs > 0 ? Math.round(totalNetHoursMs / MS_PER_MINUTE) : 0

  const rawItems = devEntries.map((entry) => {
    const exactMinutes = entry.netHoursMs / MS_PER_MINUTE
    const floorMinutes = Math.floor(exactMinutes)
    return {
      ...entry,
      exactMinutes,
      floorMinutes,
      roundedMinutes: Math.round(exactMinutes),
      fraction: exactMinutes - floorMinutes
    }
  })

  const sumRounded = rawItems.reduce((acc, item) => acc + item.roundedMinutes, 0)
  const assignedMinutes = rawItems.map((item) => item.roundedMinutes)

  if (totalNetMinutes > 0 && sumRounded !== totalNetMinutes && rawItems.length > 0) {
    const floorSum = rawItems.reduce((acc, item) => acc + item.floorMinutes, 0)
    let remaining = totalNetMinutes - floorSum
    const indicesByFrac = rawItems
      .map((item, idx) => ({ idx, frac: item.fraction, ms: item.netHoursMs }))
      .sort((a, b) => b.frac - a.frac || b.ms - a.ms)

    for (let i = 0; i < rawItems.length; i += 1) {
      assignedMinutes[i] = rawItems[i].floorMinutes
    }
    let ptr = 0
    while (remaining > 0 && indicesByFrac.length > 0) {
      const targetIdx = indicesByFrac[ptr % indicesByFrac.length].idx
      assignedMinutes[targetIdx] += 1
      remaining -= 1
      ptr += 1
    }
  }

  const result = rawItems.map((item, idx) => {
    const finalMinutes = Math.max(0, assignedMinutes[idx] || 0)
    const sharePercent =
      totalNetHoursMs > 0
        ? Math.round((item.netHoursMs / totalNetHoursMs) * 1000) / 10
        : 0
    return {
      key: item.key,
      name: item.name,
      isUnassigned: Boolean(item.isUnassigned),
      netHoursMs: item.netHoursMs,
      netMinutes: finalMinutes,
      formattedHours: formatHoursMinutesPadded(finalMinutes),
      carryOverMs: item.carryOverMs || 0,
      formattedCarryOver: formatMsAsHoursMinutes(item.carryOverMs || 0),
      uniqueTasksCount: item.uniqueTasksCount || 0,
      tasksWithHoursCount: item.tasksWithHoursCount || 0,
      sharePercent,
      formattedSharePercent: sharePercent.toFixed(1).replace('.', ','),
      tasksWithHours: Array.isArray(item.tasksWithHours)
        ? [...item.tasksWithHours].sort(
            (a, b) => b.netMs - a.netMs || String(a.taskName || '').localeCompare(String(b.taskName || ''), 'es')
          )
        : []
    }
  })

  result.sort((a, b) => {
    if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1
    if (b.netHoursMs !== a.netHoursMs) return b.netHoursMs - a.netHoursMs
    return a.name.localeCompare(b.name, 'es')
  })

  return result
}

/**
 * Deduplica las filas de un Sprint por `Task ID` manteniendo la fila con el mayor
 * `Time Logged` propio (`Math.max`), asegurando cero doble conteo en filtros `Corte Web`.
 *
 * @param {Array<Object>} rows
 * @returns {Array<Object>}
 */
export function deduplicateRowsByTaskIdForWebCutoff(rows = []) {
  const safeRows = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : []
  if (safeRows.length <= 1) return safeRows

  const dedupedById = new Map()
  const rowsWithoutId = []

  for (const row of safeRows) {
    const tid = resolveRowTaskId(row)
    if (!tid) {
      rowsWithoutId.push(row)
      continue
    }
    const ownMs = extractTaskOwnTimeLoggedMs(row)
    const prev = dedupedById.get(tid)
    if (!prev || ownMs >= prev.ownMs) {
      dedupedById.set(tid, { row, ownMs })
    }
  }

  return [...Array.from(dedupedById.values()).map((entry) => entry.row), ...rowsWithoutId]
}

/**
 * Fusiona dos filas del mismo `Task ID` preservando campos documentales ricos
 * (`Task Content`, `Task Description`, `Comments`, `Assigned Comments`) cuando
 * en el mismo mes conviven un corte `TODAS_LAS_COLUMNAS` y otro `SOLO_VISIBLES`.
 *
 * @param {Object} prevRow
 * @param {Object} nextRow
 * @param {boolean} [preferNext=true]
 * @returns {Object}
 */
function mergeTaskRowPreservingRichFields(prevRow, nextRow, preferNext = true) {
  if (!prevRow || typeof prevRow !== 'object') return nextRow || {}
  if (!nextRow || typeof nextRow !== 'object') return prevRow || {}

  const primary = preferNext ? nextRow : prevRow
  const secondary = preferNext ? prevRow : nextRow
  const merged = { ...secondary, ...primary }

  for (const [k, secVal] of Object.entries(secondary)) {
    const primVal = primary[k]
    const primEmpty =
      primVal === undefined ||
      primVal === null ||
      String(primVal).replace(/[\[\]{}"'\s]/g, '') === ''
    const secEmpty =
      secVal === undefined ||
      secVal === null ||
      String(secVal).replace(/[\[\]{}"'\s]/g, '') === ''
    if (primEmpty && !secEmpty) {
      merged[k] = secVal
    }
  }

  return merged
}

/**
 * Limpia y organiza el texto de contexto (`Task Content` / `Task Description`)
 * o comentarios (`Comments` / `Assigned Comments`) exportados desde ClickUp.
 *
 * @param {unknown} rawValue
 * @param {'context'|'comments'} [mode='context']
 * @returns {string} Cadena limpia o `''` si no posee contenido real
 */
function sanitizeClickUpRichTextField(rawValue, mode = 'context') {
  if (rawValue === null || rawValue === undefined) return ''

  if (Array.isArray(rawValue)) {
    const items = rawValue
      .map((item) => {
        if (!item) return ''
        if (typeof item === 'object') {
          const text =
            item.comment_text ??
            item.text ??
            item.content ??
            item.comment ??
            item.body ??
            ''
          const author =
            item.user?.username ??
            item.user?.name ??
            item.author ??
            item.by ??
            ''
          const cleanT = String(text ?? '').trim()
          if (!cleanT) return ''
          return author ? `[${author}]: ${cleanT}` : cleanT
        }
        return String(item).trim()
      })
      .filter((s) => s && !/^(?:\[\]|\{\}|null|undefined|n\/a|-|—|0)$/i.test(s))
    return items.length > 0 ? items.map((s) => (items.length > 1 ? `• ${s}` : s)).join('\n') : ''
  }

  let str = String(rawValue).trim()
  if (!str) return ''

  // Descartar marcadores vacíos típicos de ClickUp CSV
  const strippedCheck = str
    .replace(/[\[\]{}"'\s]/g, '')
    .toLowerCase()
  if (
    !strippedCheck ||
    strippedCheck === 'null' ||
    strippedCheck === 'undefined' ||
    strippedCheck === 'n/a' ||
    strippedCheck === 'na' ||
    strippedCheck === 'none' ||
    strippedCheck === 'sincomentarios' ||
    strippedCheck === 'sindescripcion' ||
    (mode === 'comments' && /^\d+$/.test(strippedCheck) && Number(strippedCheck) === 0)
  ) {
    return ''
  }

  // Si viene como JSON array u objeto serializado de ClickUp
  if ((str.startsWith('[') && str.endsWith(']')) || (str.startsWith('{') && str.endsWith('}'))) {
    try {
      const parsed = JSON.parse(str)
      if (Array.isArray(parsed)) {
        return sanitizeClickUpRichTextField(parsed, mode)
      }
      if (parsed && typeof parsed === 'object') {
        return sanitizeClickUpRichTextField([parsed], mode)
      }
    } catch {
      // Si es una lista entre corchetes no-JSON de ClickUp: `[comentario 1, comentario 2]`
      str = str.replace(/^\[+|\]+$/g, '').trim()
    }
  }

  // Normalizar saltos de línea y espacios excesivos conservando párrafos legibles
  const cleaned = str
    .replace(/\r\n|\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim()

  if (!cleaned || /^(?:\[\]|\{\}|null|undefined|n\/a|-|—)$/i.test(cleaned)) {
    return ''
  }

  return cleaned
}

/**
 * Extrae de una fila de ClickUp el contexto completo de la HU (`Task Content` /
 * `Task Description`), sus comentarios (`Comments` / `Assigned Comments`) y el
 * diagnóstico de respaldo documental para exportación a Excel.
 *
 * @param {Object} row
 * @param {number} [netMs=0]
 * @returns {{
 *   hasHuContext: boolean,
 *   huContextText: string,
 *   hasComments: boolean,
 *   commentsText: string,
 *   justificationStatus: 'completo'|'solo_contexto'|'solo_comentarios'|'sin_respaldo_con_horas'|'sin_contexto_sin_horas',
 *   justificationLabel: string
 * }}
 */
export function extractCleanHuContextAndComments(row, netMs = 0) {
  if (!row || typeof row !== 'object') {
    const hasHours = Number(netMs) > 0
    return {
      hasHuContext: false,
      huContextText: 'No posee contexto',
      hasComments: false,
      commentsText: 'No posee comentarios',
      justificationStatus: hasHours ? 'sin_respaldo_con_horas' : 'sin_contexto_sin_horas',
      justificationLabel: hasHours
        ? 'No posee contexto ni comentarios (Horas sin respaldo)'
        : 'No posee contexto ni comentarios (0h)'
    }
  }

  const contextCandidates = []
  const commentCandidates = []
  let totalCommentCount =
    Number(row.webCommentCount) > 0 ? Math.round(Number(row.webCommentCount)) : 0

  if (row.webHuContext) {
    contextCandidates.push(row.webHuContext)
  }
  if (row.webLatestComment) {
    commentCandidates.push(row.webLatestComment)
  }

  for (const [rawKey, val] of Object.entries(row)) {
    if (val === undefined || val === null || val === '') continue
    const low = String(rawKey).trim().toLowerCase()
    if (
      low === 'task content' ||
      low === 'task_content' ||
      low === 'task description' ||
      low === 'task_description' ||
      low === 'description' ||
      low === 'content' ||
      low === 'descripcion' ||
      low === 'descripción' ||
      low === 'contexto'
    ) {
      contextCandidates.push(val)
    } else if (
      low === 'comment count' ||
      low === 'comments count'
    ) {
      const cleanDigits = String(val).replace(/[\[\]"'\s]/g, '')
      if (/^\d+$/.test(cleanDigits)) {
        totalCommentCount = Math.max(totalCommentCount, Number.parseInt(cleanDigits, 10))
      }
    } else if (
      low === 'comments' ||
      low === 'comment' ||
      low === 'latest comment' ||
      low === 'assigned comments' ||
      low === 'comentarios'
    ) {
      const cleanDigits = String(val).replace(/[\[\]"'\s]/g, '')
      if (/^\d+$/.test(cleanDigits)) {
        if (low === 'comments' || low === 'comentarios') {
          totalCommentCount = Math.max(totalCommentCount, Number.parseInt(cleanDigits, 10))
        }
      } else {
        commentCandidates.push(val)
      }
    }
  }

  const cleanedContexts = contextCandidates
    .map((c) => sanitizeClickUpRichTextField(c, 'context'))
    .filter(Boolean)
  const cleanedComments = commentCandidates
    .map((c) => sanitizeClickUpRichTextField(c, 'comments'))
    .filter(Boolean)

  const uniqueContextText = Array.from(new Set(cleanedContexts)).join('\n\n').trim()
  const rawUniqueCommentsText = Array.from(new Set(cleanedComments)).join('\n\n').trim()

  let formattedCommentsOutput = ''
  if (rawUniqueCommentsText && totalCommentCount > 1) {
    formattedCommentsOutput = `[${totalCommentCount} comentarios en ClickUp — Último registrado]:\n${rawUniqueCommentsText}`
  } else if (rawUniqueCommentsText) {
    formattedCommentsOutput = rawUniqueCommentsText
  } else if (totalCommentCount > 0) {
    formattedCommentsOutput = `Posee ${totalCommentCount} comentario(s) en ClickUp (con adjunto/imagen; ver hilo en enlace)`
  }

  const hasHuContext = uniqueContextText.length > 0
  const hasComments = formattedCommentsOutput.length > 0
  const hasHours = Number(netMs) > 0

  let justificationStatus = 'sin_contexto_sin_horas'
  let justificationLabel = 'No posee contexto ni comentarios (0h)'

  if (hasHuContext && hasComments) {
    justificationStatus = 'completo'
    justificationLabel = 'Posee contexto y comentarios'
  } else if (hasHuContext && !hasComments) {
    justificationStatus = 'solo_contexto'
    justificationLabel = 'Posee contexto (Sin comentarios)'
  } else if (!hasHuContext && hasComments) {
    justificationStatus = 'solo_comentarios'
    justificationLabel = 'Posee comentarios (Sin contexto HU)'
  } else if (hasHours) {
    justificationStatus = 'sin_respaldo_con_horas'
    justificationLabel = 'No posee contexto ni comentarios (Horas sin respaldo)'
  }

  return {
    hasHuContext,
    huContextText: hasHuContext ? uniqueContextText : 'No posee contexto',
    hasComments,
    commentsText: hasComments ? formattedCommentsOutput : 'No posee comentarios',
    justificationStatus,
    justificationLabel
  }
}

/**
 * Deduplica internamente las tareas de un Sprint por `Task ID` usando `Math.max`
 * sobre sus horas propias en `Time Logged`.
 *
 * @param {Array<Object>} rows
 * @returns {{
 *   tasksById: Map<string, { taskId: string, ownMs: number, row: Object }>,
 *   orderedEntries: Array<{ taskId: string, ownMs: number, row: Object }>,
 *   omittedIntraSprintDuplicatesCount: number
 * }}
 */
function deduplicateSprintTasksWithMaxOwnMs(rows = []) {
  const safeRows = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : []
  const tasksById = new Map()
  const anonymousEntries = []
  let omittedIntraSprintDuplicatesCount = 0

  for (let idx = 0; idx < safeRows.length; idx += 1) {
    const row = safeRows[idx]
    const tid = resolveRowTaskId(row)
    const ownMs = extractTaskOwnTimeLoggedMs(row)

    if (!tid) {
      anonymousEntries.push({
        taskId: `__anon_${idx}`,
        ownMs,
        row
      })
      continue
    }

    const existing = tasksById.get(tid)
    if (existing) {
      omittedIntraSprintDuplicatesCount += 1
      if (ownMs >= existing.ownMs) {
        existing.ownMs = ownMs
        existing.row = mergeTaskRowPreservingRichFields(existing.row, row, true)
      } else {
        existing.row = mergeTaskRowPreservingRichFields(existing.row, row, false)
      }
    } else {
      tasksById.set(tid, {
        taskId: tid,
        ownMs,
        row
      })
    }
  }

  return {
    tasksById,
    orderedEntries: [...Array.from(tasksById.values()), ...anonymousEntries],
    omittedIntraSprintDuplicatesCount
  }
}

/**
 * Crea la respuesta vacía/inactiva cuando el Squad NO es App Web.
 *
 * @returns {Object}
 */
function createEmptySprintHoursResult() {
  return {
    isAppWeb: false,
    totalNetHoursMs: 0,
    totalNetMinutes: 0,
    formattedNetHours: '0h 0m',
    totalCarryOverMs: 0,
    totalCarryOverMinutes: 0,
    formattedCarryOver: '0h 0m',
    carryOverTasksCount: 0,
    readyNetHoursMs: 0,
    formattedReadyNetHours: '0h 0m',
    formattedReadyNetHoursZeroPadded: '0h 00m',
    readyNetHoursPct: 0,
    qaApprovedTasksCount: 0,
    prApprovedNetHoursMs: 0,
    prApprovedNetMinutes: 0,
    formattedPrApprovedNetHours: '0h 0m',
    prApprovedNetHoursPct: 0,
    prApprovedTasksCount: 0,
    avgNetHoursPerTaskMs: 0,
    formattedAvgNetHoursPerTask: '0h 0m',
    uniqueTasksCount: 0,
    uniqueTasksWithNetHoursCount: 0,
    omittedIntraSprintDuplicatesCount: 0,
    evaluatedTasks: [],
    byDeveloper: [],
    byDeveloperMap: new Map(),
    byTaskIdMap: new Map()
  }
}

/**
 * Nivel Sprint — Deduplicación por `Task ID` y separación de Carry-Over (Mejora 02).
 *
 * @param {Object} params
 * @param {Array<Object>} [params.rows=[]]
 * @param {string} [params.sprintId='']
 * @param {string} [params.sprintName='']
 * @param {string} [params.productId='']
 * @param {string} [params.squadName='']
 * @param {Array<Object>} [params.allProductSprints=[]]
 * @param {Object|null} [params.schemaStore=null]
 * @param {((name: string) => boolean)|null} [params.isDeveloperExcluded=null]
 * @returns {Object}
 */
export function consolidateAppWebSprintHours({
  rows = [],
  sprintId = '',
  sprintName = '',
  productId = '',
  squadName = '',
  allProductSprints = [],
  schemaStore = null,
  isDeveloperExcluded = null
} = {}) {
  if (!isAppWebContext({ productId, squadName, squadId: productId })) {
    return createEmptySprintHoursResult()
  }

  const safeInputRows = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : []
  const officialRows = safeInputRows.filter(
    (r) => r.isIncongruent !== true && r.isOfficialSprintTask !== false
  )
  const activeRows = officialRows.length > 0 ? officialRows : safeInputRows

  const rowsCache = new Map()
  if (sprintId) {
    rowsCache.set(sprintId, activeRows)
  }

  const sortedSprints = sortAppWebSprintsChronologically(allProductSprints, {
    schemaStore,
    activeSprintId: sprintId,
    activeRows,
    rowsBySprintId: rowsCache
  })

  // 1. Identificar el período del Sprint activo para jamás restar cortes hermanos del mismo período
  const cleanActiveId = String(sprintId || '').trim()
  const cleanActiveName = normalizePersonName(sprintName)
  let activeIndex = -1
  if (cleanActiveId) {
    activeIndex = sortedSprints.findIndex((s) => s && s.id === cleanActiveId)
  }
  if (activeIndex === -1 && cleanActiveName) {
    activeIndex = sortedSprints.findIndex(
      (s) =>
        s &&
        (normalizePersonName(s.name) === cleanActiveName ||
          normalizePersonName(s.detectedSprintName) === cleanActiveName)
    )
  }

  const activeSprintObj =
    activeIndex >= 0
      ? sortedSprints[activeIndex]
      : { id: cleanActiveId, name: sprintName, detectedSprintName: sprintName }
  const activePeriodSig = resolveSprintPeriodSignature(activeSprintObj, activeRows)

  // Construir prevMaxMsByTaskId únicamente con Sprints de períodos estrictamente anteriores en fecha
  const prevMaxMsByTaskId = new Map()

  for (let i = 0; i < sortedSprints.length; i += 1) {
    const prevSprint = sortedSprints[i]
    if (!prevSprint || !prevSprint.id) continue
    if (cleanActiveId && prevSprint.id === cleanActiveId) continue
    if (activeIndex >= 0 && i === activeIndex) continue

    const prevRows = rowsCache.get(prevSprint.id) || resolveSprintRows(prevSprint, { schemaStore })
    if (!prevRows || prevRows.length === 0) continue

    const prevSig = resolveSprintPeriodSignature(prevSprint, prevRows)

    // Jamás restar cortes del mismo período ni Sprints futuros / no anteriores
    if (shouldSkipAsSameOrNonPriorPeriod(prevSig, activePeriodSig)) {
      continue
    }
    if (
      (!prevSig.bounds.hasExplicitRange || !activePeriodSig.bounds.hasExplicitRange) &&
      activeIndex >= 0 &&
      i > activeIndex
    ) {
      continue
    }

    const { tasksById } = deduplicateSprintTasksWithMaxOwnMs(prevRows)
    for (const [tid, entry] of tasksById.entries()) {
      const priorMax = prevMaxMsByTaskId.get(tid) || 0
      if (entry.ownMs > priorMax) {
        prevMaxMsByTaskId.set(tid, entry.ownMs)
      }
    }
  }

  // 2. Deduplicar el Sprint activo por Task ID y separar Horas Netas vs Carry-Over
  const {
    orderedEntries,
    omittedIntraSprintDuplicatesCount
  } = deduplicateSprintTasksWithMaxOwnMs(activeRows)

  let totalNetHoursMs = 0
  let totalCarryOverMs = 0
  let carryOverTasksCount = 0
  let readyNetHoursMs = 0
  let qaApprovedTasksCount = 0
  let prApprovedNetHoursMs = 0
  let prApprovedTasksCount = 0
  let uniqueTasksWithNetHoursCount = 0

  const devAccMap = new Map()
  const byTaskIdMap = new Map()
  const evaluatedTasks = []

  const ensureDevBucket = (exec) => {
    if (!devAccMap.has(exec.key)) {
      devAccMap.set(exec.key, {
        key: exec.key,
        name: exec.name,
        isUnassigned: exec.isUnassigned,
        netHoursMs: 0,
        carryOverMs: 0,
        uniqueTasksCount: 0,
        tasksWithHoursCount: 0,
        tasksWithHours: []
      })
    }
    return devAccMap.get(exec.key)
  }

  for (const entry of orderedEntries) {
    const currentSprintMs = entry.ownMs
    const isAnonymous = entry.taskId.startsWith('__anon_')
    const previousSprintMs = isAnonymous ? 0 : prevMaxMsByTaskId.get(entry.taskId) || 0

    const netMs = Math.max(0, currentSprintMs - previousSprintMs)
    const carryOverMs = Math.min(currentSprintMs, previousSprintMs)

    if (carryOverMs > 0) {
      carryOverTasksCount += 1
      totalCarryOverMs += carryOverMs
    }
    if (netMs > 0) {
      uniqueTasksWithNetHoursCount += 1
    }
    totalNetHoursMs += netMs

    const statusDesc = evaluateHomologatedStatus(entry.row['Status'] ?? entry.row.status)
    const isQaOrApproved = Boolean(
      statusDesc.isQaOrApproved ||
        statusDesc.canonical === 'aprobado' ||
        statusDesc.canonical === 'listo para qa' ||
        statusDesc.canonical === 'en qa'
    )
    const isPrApproved = Boolean(statusDesc.isPrApproved || statusDesc.canonical === 'pr aprobado')

    if (isQaOrApproved) {
      qaApprovedTasksCount += 1
      readyNetHoursMs += netMs
    } else if (isPrApproved) {
      prApprovedTasksCount += 1
      prApprovedNetHoursMs += netMs
    }

    const cleanTaskName = String(
      entry.row?.['Task Name'] ??
        entry.row?.task_name ??
        entry.row?.taskName ??
        entry.row?.name ??
        'Tarea sin título'
    ).trim()

    const { executors } = resolveTaskActiveExecutors(entry.row, isDeveloperExcluded)
    if (executors.length > 0) {
      const shareDivisor = executors.length
      for (const exec of executors) {
        const bucket = ensureDevBucket(exec)
        bucket.uniqueTasksCount += 1
        if (netMs > 0) {
          bucket.tasksWithHoursCount += 1
          const sharedNetMs = netMs / shareDivisor
          bucket.netHoursMs += sharedNetMs
          bucket.tasksWithHours.push({
            taskId: isAnonymous ? '—' : entry.taskId,
            taskName: cleanTaskName,
            netMs: sharedNetMs,
            formattedHours: formatMsAsHoursMinutes(sharedNetMs),
            statusLabel: statusDesc.displayLabel
          })
        }
        if (carryOverMs > 0) {
          bucket.carryOverMs += carryOverMs / shareDivisor
        }
      }
    }

    const netMinutes = Math.round(netMs / MS_PER_MINUTE)
    const carryOverMinutes = Math.round(carryOverMs / MS_PER_MINUTE)
    const formattedNetHours = formatMsAsHoursMinutes(netMs)
    const formattedCarryOver = formatMsAsHoursMinutes(carryOverMs)

    evaluatedTasks.push({
      taskId: isAnonymous ? '—' : entry.taskId,
      rawTaskId: entry.taskId,
      isAnonymous,
      row: entry.row,
      taskName: cleanTaskName,
      statusKey: statusDesc.canonical,
      statusLabel: statusDesc.displayLabel,
      progressPercent: statusDesc.progressPct,
      isQaOrApproved,
      isPrApproved,
      isApproved: Boolean(statusDesc.isApproved),
      currentSprintMs,
      previousSprintMs,
      netMs,
      carryOverMs,
      netMinutes,
      carryOverMinutes,
      formattedNetHours,
      formattedCarryOver,
      executors
    })

    if (!isAnonymous) {
      byTaskIdMap.set(entry.taskId, {
        taskId: entry.taskId,
        currentSprintMs,
        previousSprintMs,
        netMs,
        carryOverMs,
        netMinutes,
        carryOverMinutes,
        shareDivisor: Math.max(1, executors.length),
        formattedNetHours,
        formattedCarryOver,
        formattedCurrentHours: formatMsAsHoursMinutes(currentSprintMs)
      })
    }
  }

  const byDeveloper = buildReconciledDeveloperList(
    Array.from(devAccMap.values()),
    totalNetHoursMs
  )

  const byDeveloperMap = new Map()
  for (const dev of byDeveloper) {
    byDeveloperMap.set(dev.key, dev)
    const normDisplay = normalizePersonName(dev.name)
    if (normDisplay) byDeveloperMap.set(normDisplay, dev)
    if (dev.isUnassigned) {
      byDeveloperMap.set('__unassigned__', dev)
      byDeveloperMap.set('sin asignar', dev)
      byDeveloperMap.set('sin responsable', dev)
    }
  }

  const uniqueTasksCount = orderedEntries.length
  const totalNetMinutes = Math.round(totalNetHoursMs / MS_PER_MINUTE)
  const totalCarryOverMinutes = Math.round(totalCarryOverMs / MS_PER_MINUTE)
  const avgNetHoursPerTaskMs = uniqueTasksCount > 0 ? totalNetHoursMs / uniqueTasksCount : 0
  const readyNetHoursPct =
    totalNetHoursMs > 0 ? Math.round((readyNetHoursMs / totalNetHoursMs) * 1000) / 10 : 0
  const prApprovedNetHoursPct =
    totalNetHoursMs > 0 ? Math.round((prApprovedNetHoursMs / totalNetHoursMs) * 1000) / 10 : 0

  return {
    isAppWeb: true,
    totalNetHoursMs,
    totalNetMinutes,
    formattedNetHours: formatMsAsHoursMinutes(totalNetHoursMs),
    totalCarryOverMs,
    totalCarryOverMinutes,
    formattedCarryOver: formatMsAsHoursMinutes(totalCarryOverMs),
    carryOverTasksCount,
    readyNetHoursMs,
    formattedReadyNetHours: formatMsAsHoursMinutes(readyNetHoursMs),
    formattedReadyNetHoursZeroPadded:
      readyNetHoursMs > 0 ? formatMsAsHoursMinutes(readyNetHoursMs) : '0h 00m',
    readyNetHoursPct,
    qaApprovedTasksCount,
    prApprovedNetHoursMs,
    prApprovedNetMinutes: Math.round(prApprovedNetHoursMs / MS_PER_MINUTE),
    formattedPrApprovedNetHours: formatMsAsHoursMinutes(prApprovedNetHoursMs),
    prApprovedNetHoursPct,
    prApprovedTasksCount,
    avgNetHoursPerTaskMs,
    formattedAvgNetHoursPerTask: formatMsAsHoursMinutes(avgNetHoursPerTaskMs),
    uniqueTasksCount,
    uniqueTasksWithNetHoursCount,
    omittedIntraSprintDuplicatesCount,
    evaluatedTasks,
    byDeveloper,
    byDeveloperMap,
    byTaskIdMap
  }
}

/**
 * Nivel Mensual — Consolidación Mensual sin Tareas Repetidas (Mejora 01).
 * Agrupa Sprints de App Web por mes calendario (`YYYY-MM`), deduplica por
 * `Task ID` dentro del mes (conservando el Sprint más reciente y `Math.max` en empate)
 * y descuenta las horas previas registradas en meses anteriores (`prevMonthMaxMs`).
 *
 * @param {Object} params
 * @param {Array<Object>} [params.sprints=[]]
 * @param {Object|null} [params.schemaStore=null]
 * @param {string} [params.activeSprintId='']
 * @param {Array<Object>|null} [params.activeRows=null]
 * @param {string} [params.productId='']
 * @param {string} [params.squadName='']
 * @param {((name: string) => boolean)|null} [params.isDeveloperExcluded=null]
 * @returns {{
 *   isAppWeb: boolean,
 *   months: Array<Object>,
 *   latestMonthKey: string,
 *   byMonthKey: Map<string, Object>
 * }}
 */
export function consolidateAppWebMonthlyHours({
  sprints = [],
  schemaStore = null,
  activeSprintId = '',
  activeRows = null,
  productId = '',
  squadName = '',
  isDeveloperExcluded = null
} = {}) {
  if (!isAppWebContext({ productId, squadName, squadId: productId })) {
    return {
      isAppWeb: false,
      months: [],
      latestMonthKey: '',
      byMonthKey: new Map()
    }
  }

  const rowsBySprintId = new Map()
  if (activeSprintId && Array.isArray(activeRows) && activeRows.length > 0) {
    rowsBySprintId.set(activeSprintId, activeRows)
  }

  const sortedSprints = sortAppWebSprintsChronologically(sprints, {
    schemaStore,
    activeSprintId,
    activeRows,
    rowsBySprintId
  })

  if (sortedSprints.length === 0) {
    return {
      isAppWeb: true,
      months: [],
      latestMonthKey: '',
      byMonthKey: new Map()
    }
  }

  // Agrupar Sprints por mes calendario manteniendo orden cronológico ascendente
  const sprintsByMonthKey = new Map()
  for (const sprint of sortedSprints) {
    const sprintRows =
      rowsBySprintId.get(sprint.id) ||
      resolveSprintRows(sprint, { schemaStore, activeSprintId, activeRows })
    if (sprint.id) rowsBySprintId.set(sprint.id, sprintRows)

    const { monthKey, monthLabel } = resolveSprintMonthKey(sprint, sprintRows)
    if (!sprintsByMonthKey.has(monthKey)) {
      sprintsByMonthKey.set(monthKey, {
        monthKey,
        monthLabel,
        sprints: []
      })
    }
    sprintsByMonthKey.get(monthKey).sprints.push({ sprint, sprintRows })
  }

  const ascendingMonthKeys = Array.from(sprintsByMonthKey.keys()).sort((a, b) =>
    a.localeCompare(b)
  )

  const prevMonthMaxMsByTaskId = new Map()
  const monthResults = []

  for (const monthKey of ascendingMonthKeys) {
    const group = sprintsByMonthKey.get(monthKey)
    const monthTasksById = new Map()
    const anonymousMonthTasks = []
    let omittedDuplicateTaskCount = 0

    // Rango real cubierto y períodos de Sprint únicos en el mes (sin duplicar cortes Visibles/Todas)
    const uniquePeriodKeys = new Set()
    const seenSprintPeriodNames = new Set()
    const sprintNames = []
    let minStartDate = null
    let maxEndDate = null

    for (const { sprint, sprintRows } of group.sprints) {
      const sig = resolveSprintPeriodSignature(sprint, sprintRows)
      if (sig.periodKey) uniquePeriodKeys.add(sig.periodKey)
      const rawSprintTitle = sprint.name || sprint.detectedSprintName || sprint.id || 'Sprint'
      const cleanSprintTitle = formatCleanSprintTitle(rawSprintTitle) || String(rawSprintTitle).trim()
      const dedupSprintKey = sig.periodKey || cleanSprintTitle.toLowerCase()
      if (cleanSprintTitle && !seenSprintPeriodNames.has(dedupSprintKey)) {
        seenSprintPeriodNames.add(dedupSprintKey)
        sprintNames.push(cleanSprintTitle)
      }
      if (sig.bounds.startDate && (!minStartDate || sig.bounds.startDate < minStartDate)) {
        minStartDate = sig.bounds.startDate
      }
      if (sig.bounds.endDate && (!maxEndDate || sig.bounds.endDate > maxEndDate)) {
        maxEndDate = sig.bounds.endDate
      }

      const {
        orderedEntries,
        omittedIntraSprintDuplicatesCount
      } = deduplicateSprintTasksWithMaxOwnMs(sprintRows)
      omittedDuplicateTaskCount += omittedIntraSprintDuplicatesCount

      for (const entry of orderedEntries) {
        if (entry.taskId.startsWith('__anon_')) {
          anonymousMonthTasks.push({
            taskId: `${monthKey}_${anonymousMonthTasks.length}`,
            currentMonthMs: entry.ownMs,
            row: entry.row,
            sprintName: sprint.name || sprint.detectedSprintName || sprint.id || 'Sprint',
            isAnonymous: true
          })
          continue
        }

        const existing = monthTasksById.get(entry.taskId)
        if (existing) {
          omittedDuplicateTaskCount += 1
          existing.currentMonthMs = Math.max(existing.currentMonthMs, entry.ownMs)
          existing.row = mergeTaskRowPreservingRichFields(existing.row, entry.row, true)
          existing.sprintName = sprint.name || sprint.detectedSprintName || existing.sprintName
        } else {
          monthTasksById.set(entry.taskId, {
            taskId: entry.taskId,
            currentMonthMs: entry.ownMs,
            row: entry.row,
            sprintName: sprint.name || sprint.detectedSprintName || sprint.id || 'Sprint',
            isAnonymous: false
          })
        }
      }
    }

    const uniqueSprintPeriodsCount = Math.max(1, uniquePeriodKeys.size || group.sprints.length)
    let coveredWeeksApprox = uniqueSprintPeriodsCount * 2
    if (minStartDate && maxEndDate) {
      const diffDays = Math.max(
        1,
        Math.round((maxEndDate.getTime() - minStartDate.getTime()) / MS_PER_DAY)
      )
      coveredWeeksApprox = Math.max(1, Math.round(diffDays / 7))
    }

    const coveredStartDate = minStartDate ? formatSpanishDayMonth(minStartDate, true) : ''
    const coveredEndDate = maxEndDate ? formatSpanishDayMonth(maxEndDate, true) : ''
    const coveredRangeShort =
      minStartDate && maxEndDate
        ? `${formatSpanishDayMonth(minStartDate, false)} – ${formatSpanishDayMonth(maxEndDate, false)}`
        : ''
    const dropdownRangeShort =
      minStartDate && maxEndDate
        ? `${formatSpanishDayMonth(minStartDate, false)} - ${formatSpanishDayMonth(maxEndDate, false)}`
        : ''
    const sprintCountLabel = `${uniqueSprintPeriodsCount} ${
      uniqueSprintPeriodsCount === 1 ? 'sprint' : 'sprints'
    }`
    const weeksLabel = `${coveredWeeksApprox} ${
      coveredWeeksApprox === 1 ? 'semana' : 'semanas'
    }`
    const periodSummaryLabel = coveredRangeShort
      ? `${coveredRangeShort} (${sprintCountLabel} · ${weeksLabel})`
      : `${sprintCountLabel} · ${weeksLabel}`
    const dropdownPeriodSummaryLabel = dropdownRangeShort
      ? `${dropdownRangeShort} (${sprintCountLabel} · ${weeksLabel})`
      : `${sprintCountLabel} · ${weeksLabel}`
    const sprintNamesJoined = sprintNames.join(' + ')
    const fullMonthHeaderLabel = sprintNamesJoined
      ? `${group.monthLabel} — ${sprintNamesJoined} · ${dropdownPeriodSummaryLabel}`
      : `${group.monthLabel} · ${periodSummaryLabel}`
    const dropdownOptionLabel = fullMonthHeaderLabel

    const consolidatedEntries = [
      ...Array.from(monthTasksById.values()),
      ...anonymousMonthTasks
    ]

    let totalNetHoursMs = 0
    let uniqueTasksWithHours = 0
    const devAccMap = new Map()
    const monthTasksSummary = []

    for (const item of consolidatedEntries) {
      const prevMonthMaxMs = item.isAnonymous
        ? 0
        : prevMonthMaxMsByTaskId.get(item.taskId) || 0
      const netMs = Math.max(0, item.currentMonthMs - prevMonthMaxMs)

      if (!item.isAnonymous) {
        prevMonthMaxMsByTaskId.set(
          item.taskId,
          Math.max(prevMonthMaxMs, item.currentMonthMs)
        )
      }

      totalNetHoursMs += netMs
      if (netMs > 0) {
        uniqueTasksWithHours += 1
      }

      const statusDesc = evaluateHomologatedStatus(item.row?.['Status'] ?? item.row?.status)
      const cleanTid = item.isAnonymous ? '—' : item.taskId
      const cleanTaskName = String(
        item.row?.['Task Name'] ?? item.row?.task_name ?? item.row?.taskName ?? item.row?.name ?? 'Tarea sin título'
      ).trim()

      const { executors } = resolveTaskActiveExecutors(item.row, isDeveloperExcluded)
      if (executors.length > 0) {
        const shareDivisor = executors.length
        for (const exec of executors) {
          if (!devAccMap.has(exec.key)) {
            devAccMap.set(exec.key, {
              key: exec.key,
              name: exec.name,
              isUnassigned: exec.isUnassigned,
              netHoursMs: 0,
              carryOverMs: 0,
              uniqueTasksCount: 0,
              tasksWithHoursCount: 0,
              tasksWithHours: []
            })
          }
          const bucket = devAccMap.get(exec.key)
          bucket.uniqueTasksCount += 1
          if (netMs > 0) {
            const sharedNetMs = netMs / shareDivisor
            bucket.tasksWithHoursCount += 1
            bucket.netHoursMs += sharedNetMs
            bucket.tasksWithHours.push({
              taskId: cleanTid,
              taskName: cleanTaskName,
              netMs: sharedNetMs,
              formattedHours: formatMsAsHoursMinutes(sharedNetMs),
              statusLabel: statusDesc.displayLabel
            })
          }
        }
      }

      const huDocAudit = extractCleanHuContextAndComments(item.row, netMs)

      monthTasksSummary.push({
        taskId: cleanTid,
        taskName: cleanTaskName,
        statusLabel: statusDesc.displayLabel,
        executorKeys: executors.map((e) => e.key),
        executorNames: executors.map((e) => e.name),
        assigneesLabel:
          executors.length > 0 ? executors.map((e) => e.name).join(', ') : 'Sin responsable',
        sprintName: item.sprintName,
        currentMonthMs: item.currentMonthMs,
        prevMonthMaxMs,
        netMs,
        netMinutes: Math.round(netMs / MS_PER_MINUTE),
        formattedNetHours: formatMsAsHoursMinutes(netMs),
        hasHuContext: huDocAudit.hasHuContext,
        huContextText: huDocAudit.huContextText,
        hasComments: huDocAudit.hasComments,
        commentsText: huDocAudit.commentsText,
        justificationStatus: huDocAudit.justificationStatus,
        justificationLabel: huDocAudit.justificationLabel,
        clickupUrl: cleanTid !== '—' ? `https://app.clickup.com/t/${encodeURIComponent(cleanTid)}` : '#'
      })
    }

    monthTasksSummary.sort((a, b) => b.netMs - a.netMs || a.taskName.localeCompare(b.taskName, 'es'))

    const byDeveloper = buildReconciledDeveloperList(
      Array.from(devAccMap.values()),
      totalNetHoursMs
    )
    const byDeveloperMap = new Map()
    for (const dev of byDeveloper) {
      byDeveloperMap.set(dev.key, dev)
      const normName = normalizePersonName(dev.name)
      if (normName) byDeveloperMap.set(normName, dev)
      if (dev.isUnassigned) byDeveloperMap.set('__unassigned__', dev)
    }

    monthResults.push({
      monthKey: group.monthKey,
      monthLabel: group.monthLabel,
      sprintNames,
      sprintNamesJoined,
      dropdownOptionLabel,
      coveredStartDate,
      coveredEndDate,
      coveredRangeShort,
      uniqueSprintPeriodsCount,
      rawSprintsCount: group.sprints.length,
      coveredWeeksApprox,
      periodSummaryLabel,
      fullMonthHeaderLabel,
      totalNetHoursMs,
      totalNetMinutes: Math.round(totalNetHoursMs / MS_PER_MINUTE),
      formattedHours: formatMsAsHoursMinutes(totalNetHoursMs),
      uniqueTasksCount: consolidatedEntries.length,
      uniqueTasksWithHours,
      omittedDuplicateTaskCount,
      sprintsIncludedCount: uniqueSprintPeriodsCount,
      byDeveloper,
      byDeveloperMap,
      tasks: monthTasksSummary
    })
  }

  // Ordenar meses de más reciente a más antiguo para preseleccionar el último mes en la UI
  monthResults.sort((a, b) => b.monthKey.localeCompare(a.monthKey))

  const byMonthKey = new Map(monthResults.map((m) => [m.monthKey, m]))

  return {
    isAppWeb: true,
    months: monthResults,
    latestMonthKey: monthResults[0]?.monthKey || '',
    byMonthKey
  }
}

/**
 * Formatea la etiqueta legible del rango oficial de fechas de un Sprint
 * (ej. `'09 Nov – 20 Nov 2026'` o `'21 Sep – 23 Oct 2026'`).
 *
 * @param {Object} sprint
 * @param {Array<Object>} [sprintRows=[]]
 * @returns {string}
 */
export function formatSprintPeriodBadgeLabel(sprint, sprintRows = []) {
  const bounds = resolveSprintDateBounds(sprint, sprintRows)
  if (!bounds) return ''
  if (bounds.startDate && bounds.endDate) {
    const sameYear = bounds.startDate.getFullYear() === bounds.endDate.getFullYear()
    return `${formatSpanishDayMonth(bounds.startDate, !sameYear)} – ${formatSpanishDayMonth(bounds.endDate, true)}`
  }
  const single = bounds.endDate || bounds.startDate
  return single ? formatSpanishDayMonth(single, true) : ''
}

/**
 * Consolida horas netas, Carry-Over, variaciones y desglose por desarrollador
 * para la Comparativa Multi-Sprint (exclusivo App Web ID 004).
 * Deduplica períodos duplicados (e.g. Visibles + Todas las Columnas) al sumar
 * el total consolidado y mantiene sincronización exacta con `consolidateAppWebSprintHours`.
 *
 * @param {Object} params
 * @param {Array<Object>} [params.selectedSprintsMeta=[]]
 * @param {Array<Object>} [params.allProductSprints=[]]
 * @param {Object|null} [params.schemaStore=null]
 * @param {string} [params.productId='']
 * @param {string} [params.squadName='']
 * @param {((name: string) => boolean)|null} [params.isDeveloperExcluded=null]
 * @returns {Object}
 */
export function consolidateAppWebMultiSprintComparison({
  selectedSprintsMeta = [],
  allProductSprints = [],
  schemaStore = null,
  productId = '',
  squadName = '',
  isDeveloperExcluded = null
} = {}) {
  const emptyResult = {
    isAppWeb: false,
    sprints: [],
    bySprintId: new Map(),
    developers: [],
    totalConsolidatedNetMinutes: 0,
    totalConsolidatedNetMs: 0,
    formattedTotalNetHours: '0h 0m',
    averageCycleMinutes: 0,
    formattedAverageNetHours: '0h 0m',
    deltaMinutes: 0,
    formattedDeltaHours: '0h 0m',
    deltaPct: 0,
    formattedDeltaPctComma: '0%',
    hasCarryOver: false,
    totalCarryOverMinutes: 0,
    formattedTotalCarryOver: '0h 0m'
  }

  if (
    !isAppWebContext({ productId, squadName, squadId: productId }) ||
    !Array.isArray(selectedSprintsMeta) ||
    selectedSprintsMeta.length === 0
  ) {
    return emptyResult
  }

  const allSprintsPool = Array.isArray(allProductSprints) ? allProductSprints.filter(Boolean) : []
  const sprintById = new Map(allSprintsPool.filter((s) => s.id).map((s) => [s.id, s]))

  const evaluatedSprints = []
  const bySprintId = new Map()
  const uniquePeriodEntriesByKey = new Map()

  for (let idx = 0; idx < selectedSprintsMeta.length; idx += 1) {
    const spMeta = selectedSprintsMeta[idx]
    if (!spMeta) continue
    const sprintId = spMeta.sprintId || spMeta.id || ''
    const matchedRecord = sprintId ? sprintById.get(sprintId) : null
    const sprintRecord = matchedRecord || {
      id: sprintId,
      name: spMeta.sprintName || `Sprint ${idx + 1}`,
      detectedSprintName: spMeta.sprintName || ''
    }
    const rows = resolveSprintRows(sprintRecord, { schemaStore })
    const sig = resolveSprintPeriodSignature(sprintRecord, rows)
    const periodKey = sig.periodKey || sprintId || `idx:${idx}`

    const sprintHours = consolidateAppWebSprintHours({
      rows,
      sprintId,
      sprintName: spMeta.sprintName || sprintRecord.name || '',
      productId,
      squadName,
      allProductSprints: allSprintsPool.length > 0 ? allSprintsPool : [sprintRecord],
      schemaStore,
      isDeveloperExcluded:
        typeof isDeveloperExcluded === 'function'
          ? (devName) => isDeveloperExcluded(devName, sprintRecord)
          : null
    })

    const netMinutes = Number(sprintHours.totalNetMinutes || 0)
    const carryOverMinutes = Number(sprintHours.totalCarryOverMinutes || 0)
    const prevEvaluated = idx > 0 ? evaluatedSprints[idx - 1] : null
    const stepDeltaMinutes = prevEvaluated ? netMinutes - prevEvaluated.netMinutes : 0
    const stepDeltaPct =
      prevEvaluated && prevEvaluated.netMinutes > 0
        ? Math.round(((netMinutes - prevEvaluated.netMinutes) / prevEvaluated.netMinutes) * 1000) /
          10
        : null

    const spEntry = {
      sprintId,
      sprintName: spMeta.sprintName || sprintRecord.name || `Sprint ${idx + 1}`,
      periodKey,
      periodLabel: formatSprintPeriodBadgeLabel(sprintRecord, rows),
      netHoursMs: sprintHours.totalNetHoursMs,
      netMinutes,
      formattedNetHours: sprintHours.formattedNetHours,
      carryOverMs: sprintHours.totalCarryOverMs,
      carryOverMinutes,
      formattedCarryOver: sprintHours.formattedCarryOver,
      readyNetHoursPct: sprintHours.readyNetHoursPct,
      formattedReadyNetHours: sprintHours.formattedReadyNetHours,
      byDeveloper: sprintHours.byDeveloper,
      byDeveloperMap: sprintHours.byDeveloperMap,
      stepDeltaMinutes,
      stepDeltaFormatted: prevEvaluated ? formatSignedMinutesAsHoursMinutes(stepDeltaMinutes) : '',
      stepDeltaPct,
      stepDeltaPctComma: stepDeltaPct !== null ? formatSignedPctComma(stepDeltaPct) : ''
    }

    evaluatedSprints.push(spEntry)
    if (sprintId) {
      bySprintId.set(sprintId, spEntry)
    }

    const existingPeriod = uniquePeriodEntriesByKey.get(periodKey)
    if (!existingPeriod || spEntry.netMinutes >= existingPeriod.netMinutes) {
      uniquePeriodEntriesByKey.set(periodKey, spEntry)
    }
  }

  if (evaluatedSprints.length === 0) {
    return emptyResult
  }

  const uniquePeriods = Array.from(uniquePeriodEntriesByKey.values())
  const cyclesCount = uniquePeriods.length
  const totalConsolidatedNetMinutes = uniquePeriods.reduce(
    (acc, sp) => acc + sp.netMinutes,
    0
  )
  const totalConsolidatedNetMs = totalConsolidatedNetMinutes * MS_PER_MINUTE
  const averageCycleMinutes =
    cyclesCount > 0 ? Math.floor(totalConsolidatedNetMinutes / cyclesCount) : 0

  const firstSp = evaluatedSprints[0]
  const lastSp = evaluatedSprints[evaluatedSprints.length - 1]
  const deltaMinutes =
    evaluatedSprints.length >= 2 ? lastSp.netMinutes - firstSp.netMinutes : 0
  const deltaPct =
    evaluatedSprints.length >= 2 && firstSp.netMinutes > 0
      ? Math.round(((lastSp.netMinutes - firstSp.netMinutes) / firstSp.netMinutes) * 1000) / 10
      : 0

  const totalCarryOverMinutes = uniquePeriods.reduce(
    (acc, sp) => acc + sp.carryOverMinutes,
    0
  )

  // Consolidar desarrolladores lado a lado sobre períodos únicos
  const devMetaMap = new Map()
  for (const sp of evaluatedSprints) {
    for (const dev of sp.byDeveloper || []) {
      if (!devMetaMap.has(dev.key)) {
        devMetaMap.set(dev.key, {
          key: dev.key,
          name: dev.name,
          isUnassigned: Boolean(dev.isUnassigned)
        })
      }
    }
  }

  const developers = []
  for (const devMeta of devMetaMap.values()) {
    const valuesBySprint = evaluatedSprints.map((sp) => {
      const matched = sp.byDeveloperMap.get(devMeta.key)
      const mins = matched ? Number(matched.netMinutes || 0) : 0
      return {
        sprintId: sp.sprintId,
        netMinutes: mins,
        formattedHours: formatHoursMinutesPadded(mins)
      }
    })

    let totalDevMinutes = 0
    for (const uniqueSp of uniquePeriods) {
      const matched = uniqueSp.byDeveloperMap.get(devMeta.key)
      totalDevMinutes += matched ? Number(matched.netMinutes || 0) : 0
    }

    if (totalDevMinutes <= 0) continue

    const firstDevMin = valuesBySprint[0]?.netMinutes || 0
    const lastDevMin = valuesBySprint[valuesBySprint.length - 1]?.netMinutes || 0
    const devDeltaMin =
      valuesBySprint.length >= 2 ? lastDevMin - firstDevMin : 0
    const devDeltaPct =
      valuesBySprint.length >= 2 && firstDevMin > 0
        ? Math.round(((lastDevMin - firstDevMin) / firstDevMin) * 1000) / 10
        : null
    const sharePct =
      totalConsolidatedNetMinutes > 0
        ? Math.round((totalDevMinutes / totalConsolidatedNetMinutes) * 1000) / 10
        : 0

    developers.push({
      key: devMeta.key,
      name: devMeta.name,
      isUnassigned: devMeta.isUnassigned,
      valuesBySprint,
      totalNetMinutes: totalDevMinutes,
      totalNetHoursMs: totalDevMinutes * MS_PER_MINUTE,
      formattedTotalHours: formatHoursMinutesPadded(totalDevMinutes),
      sharePct,
      deltaMinutes: devDeltaMin,
      formattedDeltaHours: formatSignedMinutesAsHoursMinutes(devDeltaMin),
      deltaPct: devDeltaPct,
      formattedDeltaPctComma:
        devDeltaPct !== null ? formatSignedPctComma(devDeltaPct) : 'Nuevo'
    })
  }

  developers.sort((a, b) => {
    if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1
    if (b.totalNetMinutes !== a.totalNetMinutes) return b.totalNetMinutes - a.totalNetMinutes
    return a.name.localeCompare(b.name, 'es')
  })

  return {
    isAppWeb: true,
    sprints: evaluatedSprints,
    bySprintId,
    developers,
    totalConsolidatedNetMinutes,
    totalConsolidatedNetMs,
    formattedTotalNetHours: formatHoursMinutesPadded(totalConsolidatedNetMinutes),
    averageCycleMinutes,
    formattedAverageNetHours: formatHoursMinutesPadded(averageCycleMinutes),
    deltaMinutes,
    formattedDeltaHours: formatSignedMinutesAsHoursMinutes(deltaMinutes),
    deltaPct,
    formattedDeltaPctComma: formatSignedPctComma(deltaPct),
    hasCarryOver: totalCarryOverMinutes > 0,
    totalCarryOverMinutes,
    formattedTotalCarryOver: formatHoursMinutesPadded(totalCarryOverMinutes)
  }
}
