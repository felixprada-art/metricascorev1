/**
 * ============================================================================
 * Motor Analítico Homologado de Sprint (Bento 2 en 1): bentoSprintAnalytics.js
 * Capa: Application / Metrics
 * Descripción:
 *   Calcula en O(N) los 7 KPIs Reales del Dashboard Ejecutivo Bento Grid "2 en 1"
 *   alimentado 100% desde las 12 columnas base homologadas de ClickUp y sus
 *   columnas opcionales ('Parent ID', 'Parent Name', 'Parent URL', 'Created By',
 *   'Time Logged' y 'Time Logged Rolled Up').
 *
 *   Reglas Oficiales Implementadas:
 *   1. Escala Oficial de Avance por 'Status' (case/accent-insensitive):
 *      - aprobado = 100%
 *      - listo para qa (y en qa) = 90%
 *      - pr aprobado = 70%
 *      - en revision = 50%
 *      - en progreso = 25%
 *      - por hacer, pausado, bloqueado, rechazado = 0%
 *   2. Nomenclatura Agile Estándar de 'Task Type' (con fallback a 'Type'):
 *      - Historia de usua -> Historia de Usuario
 *      - Milestone        -> Épica / Hito
 *      - Task             -> Tarea Técnica
 *      - Error            -> Bug / Error
 *   3. Co-asignación y Tareas Huérfanas ('Assignee'):
 *      - Capitaliza nombres.
 *      - Jamás duplica tareas co-asignadas en el conteo total del Sprint
 *        (el total siempre cuadra 1:1 con las filas activas del CSV).
 *      - Primer responsable + badge '+N'. Vacío o '[]' -> 'Sin responsable'.
 *   4. Regla Exclusiva de Horas ('Time Logged'):
 *      - Activa métricas en horas ('h / m') y filtro de fechas/corte mensual
 *        EXCLUSIVAMENTE cuando el frente es 'App Web' o el CSV trae datos
 *        positivos válidos en 'Time Logged' / 'Time Logged Rolled Up'.
 *      - En 'Backend', 'Blockchain' y 'App Mobile', oculta toda referencia a horas.
 *   5. Normalización de Fechas y Nombre de Sprint:
 *      - Limpia sufijos ordinales en inglés ('st', 'nd', 'rd', 'th').
 *      - Formatea el rango del Sprint una sola vez como 'DD Mes - DD Mes'
 *        detectando automáticamente 'DD/MM' vs 'MM/DD', tolerando '{' y
 *        múltiples Sprints separados por coma.
 * ============================================================================
 */

import {
  isAppWebSquad,
} from '../../domain/schema/clickupSchemaConstants.js'
import {
  classifyClickUpTaskType,
  normalizeClickUpVocabularyKey,
} from '../../domain/schema/clickupStatusVocabulary.js'
import {
  calculateConstructionDays,
  parseClickUpDate,
  resolveDatasetExportAnchorDate,
  resolveExplicitDevEndDate,
  resolveExplicitStartDate,
  stripOrdinalDateSuffixes,
} from '../../domain/schema/dateResolutionPolicy.js'
import { normalizeTaskId } from '../../domain/schema/taskHierarchy.js'
import { summarizeDeliverableFlow } from './CoreAgileMetricsCalculatorPart1.js'

const MS_PER_DAY = 24 * 60 * 60 * 1000

const SPANISH_SHORT_MONTHS = Object.freeze([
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

const SPANISH_FULL_MONTHS = Object.freeze([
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
  'Diciembre',
])

const LOWERCASE_NAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y'])

/**
 * Capitaliza nombres propios de forma limpia y consistente ("santiago recuero" -> "Santiago Recuero").
 *
 * @param {unknown} rawName
 * @returns {string}
 */
export function capitalizePersonName(rawName) {
  if (rawName === null || rawName === undefined) return ''
  const cleaned = String(rawName)
    .replace(/[\[\]{}"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''

  const lower = cleaned.toLowerCase()
  if (
    lower === 'unassigned' ||
    lower === 'sin asignar' ||
    lower === 'sin responsable' ||
    lower === 'n/a' ||
    lower === 'none' ||
    lower === 'null' ||
    cleaned.replace(/[-—–_.\s]/g, '') === ''
  ) {
    return ''
  }

  const words = cleaned.split(' ')
  return words
    .map((word, idx) => {
      const wLow = word.toLowerCase()
      if (idx > 0 && LOWERCASE_NAME_PARTICLES.has(wLow)) {
        return wLow
      }
      return wLow.charAt(0).toUpperCase() + wLow.slice(1)
    })
    .join(' ')
}

/**
 * Extrae y normaliza los responsables de una fila sin duplicar la tarea en totales del Sprint.
 * Si viene vacío o `[]`, retorna `'Sin responsable'`.
 *
 * @param {Object} row
 * @returns {{
 *   isUnassigned: boolean,
 *   primary: string,
 *   extraCount: number,
 *   all: Array<string>,
 *   fullLabel: string
 * }}
 */
export function parseHomologatedAssignees(row) {
  const raw =
    row?.assigneeInherited === true
      ? ''
      : row?.['Assignee'] ??
        row?.['Assignees'] ??
        row?.['Personas asignadas'] ??
        row?.assignee ??
        ''

  const rawTokens = Array.isArray(raw)
    ? raw
    : String(raw ?? '')
        .replace(/[\[\]{}]/g, '')
        .split(',')

  const seen = new Set()
  const uniqueNames = []

  for (const token of rawTokens) {
    const cap = capitalizePersonName(token)
    if (!cap) continue
    const normKey = cap
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
    if (!seen.has(normKey)) {
      seen.add(normKey)
      uniqueNames.push(cap)
    }
  }

  let effectiveNames = uniqueNames
  if (uniqueNames.length > 1) {
    const rawApprovers =
      row?.['Aprobador MR (users)'] ??
      row?.['Aprobador MR'] ??
      row?.['Aprobador'] ??
      row?.approver ??
      ''
    const approverTokens = Array.isArray(rawApprovers)
      ? rawApprovers
      : String(rawApprovers ?? '')
          .replace(/[\[\]{}]/g, '')
          .split(',')
    const approverNorms = new Set()
    for (const ap of approverTokens) {
      const capAp = capitalizePersonName(ap)
      if (!capAp) continue
      approverNorms.add(
        capAp
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
      )
    }
    if (approverNorms.size > 0) {
      const filtered = uniqueNames.filter((name) => {
        const nk = name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
        return !approverNorms.has(nk)
      })
      if (filtered.length > 0) {
        effectiveNames = filtered
      }
    }
  }

  if (effectiveNames.length === 0) {
    return {
      isUnassigned: true,
      primary: 'Sin asignar',
      extraCount: 0,
      all: [],
      fullLabel: 'Sin asignar',
    }
  }

  const primary = effectiveNames[0]
  const extraCount = Math.max(0, effectiveNames.length - 1)
  return {
    isUnassigned: false,
    primary,
    extraCount,
    all: effectiveNames,
    fullLabel: effectiveNames.join(', '),
  }
}

/**
 * Extrae y capitaliza una lista de usuarios genérica (ej. 'Aprobador MR (users)' o 'Created By').
 *
 * @param {unknown} rawUsers
 * @param {string} [emptyFallback='—']
 * @returns {{ primary: string, extraCount: number, all: Array<string>, hasUser: boolean, fullLabel: string }}
 */
export function parseGenericUserField(rawUsers, emptyFallback = '—') {
  const tokens = Array.isArray(rawUsers)
    ? rawUsers
    : String(rawUsers ?? '')
        .replace(/[\[\]{}]/g, '')
        .split(',')

  const seen = new Set()
  const names = []
  for (const t of tokens) {
    const cap = capitalizePersonName(t)
    if (!cap) continue
    const k = cap.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    if (!seen.has(k)) {
      seen.add(k)
      names.push(cap)
    }
  }

  if (names.length === 0) {
    return {
      primary: emptyFallback,
      extraCount: 0,
      all: [],
      hasUser: false,
      fullLabel: emptyFallback,
    }
  }

  return {
    primary: names[0],
    extraCount: Math.max(0, names.length - 1),
    all: names,
    hasUser: true,
    fullLabel: names.join(', '),
  }
}

/**
 * Construye el enlace directo oficial hacia ClickUp `https://app.clickup.com/t/{Task ID}`.
 *
 * @param {unknown} taskId
 * @returns {string}
 */
export function buildDirectClickUpUrl(taskId) {
  const cleanId = normalizeTaskId(taskId)
  if (!cleanId) return 'https://app.clickup.com'
  return `https://app.clickup.com/t/${encodeURIComponent(cleanId)}`
}

/**
 * Resuelve automáticamente si un par de fechas cortas `a1/b1 - a2/b2` está en formato
 * `DD/MM` o `MM/DD` y devuelve `'DD Mes - DD Mes'` (ej. `'09 Nov - 20 Nov'`).
 *
 * @param {number} a1
 * @param {number} b1
 * @param {number} a2
 * @param {number} b2
 * @returns {string|null}
 */
function formatDetectedDayMonthPair(a1, b1, a2, b2) {
  if (
    !Number.isInteger(a1) ||
    !Number.isInteger(b1) ||
    !Number.isInteger(a2) ||
    !Number.isInteger(b2)
  ) {
    return null
  }

  let mode = null // 'DMY' | 'MDY'

  if (a1 > 12 || a2 > 12) {
    mode = 'DMY'
  } else if (b1 > 12 || b2 > 12) {
    mode = 'MDY'
  } else if (a1 === a2 && b1 !== b2) {
    // Mismo primer número y segundo creciente (ej. 10/5 - 10/16 o 11/1 - 11/12) -> MM/DD
    mode = 'MDY'
  } else if (b1 === b2 && a1 !== a2) {
    // Primer número creciente y mismo segundo número (ej. 5/10 - 12/10) -> DD/MM
    mode = 'DMY'
  } else {
    // Ambos cambian y <= 12: evaluar distancia calendario razonable de un Sprint (1..45 días)
    const refYear = 2026
    const dmyStart = new Date(refYear, b1 - 1, a1)
    const dmyEnd = new Date(b2 < b1 ? refYear + 1 : refYear, b2 - 1, a2)
    const dmySpan = Math.round((dmyEnd.getTime() - dmyStart.getTime()) / MS_PER_DAY)

    const mdyStart = new Date(refYear, a1 - 1, b1)
    const mdyEnd = new Date(a2 < a1 ? refYear + 1 : refYear, a2 - 1, b2)
    const mdySpan = Math.round((mdyEnd.getTime() - mdyStart.getTime()) / MS_PER_DAY)

    const dmyPlausible = dmySpan >= 1 && dmySpan <= 45
    const mdyPlausible = mdySpan >= 1 && mdySpan <= 45

    if (mdyPlausible && !dmyPlausible) mode = 'MDY'
    else mode = 'DMY'
  }

  const day1 = mode === 'MDY' ? b1 : a1
  const month1 = mode === 'MDY' ? a1 : b1
  const day2 = mode === 'MDY' ? b2 : a2
  const month2 = mode === 'MDY' ? a2 : b2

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

  const d1Str = String(day1).padStart(2, '0')
  const m1Str = SPANISH_SHORT_MONTHS[month1 - 1]
  const d2Str = String(day2).padStart(2, '0')
  const m2Str = SPANISH_SHORT_MONTHS[month2 - 1]

  return `${d1Str} ${m1Str} - ${d2Str} ${m2Str}`
}

/**
 * Formatea una instancia Date como `'DD Mes'` (ej. `'09 Nov'`).
 *
 * @param {Date|null} dateObj
 * @returns {string}
 */
export function formatShortSpanishDayMonth(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return ''
  const dd = String(dateObj.getDate()).padStart(2, '0')
  const mon = SPANISH_SHORT_MONTHS[dateObj.getMonth()] || ''
  return `${dd} ${mon}`
}

/**
 * Normaliza el nombre del Sprint tolerando corchetes `[...]`, llaves `{...}` y múltiples
 * Sprints separados por coma (rollovers), y formatea su rango de fechas UNA SOLA VEZ
 * como `'DD Mes - DD Mes'` (ej. `'Sprint 8 - App Mobile (05 Oct - 16 Oct)'`).
 *
 * @param {unknown} rawSprintTitle
 * @param {Object} [options={}]
 * @param {string} [options.activeSprintHint]
 * @param {unknown} [options.fallbackStartDate]
 * @param {unknown} [options.fallbackEndDate]
 * @returns {string}
 */
export function formatHomologatedSprintTitle(rawSprintTitle, options = {}) {
  const rawStr = String(rawSprintTitle ?? '')
    .replace(/[\[\]{}]/g, '')
    .replace(/^["']+|["']+$/g, '')
    .trim()

  if (!rawStr) {
    return 'Sprint'
  }

  // 1. Si trae múltiples Sprints separados por coma (ej. "Sprint 7 (..), Sprint 8 (..)"),
  //    seleccionar el Sprint activo o el de numeración más alta sin duplicar.
  const commaParts = rawStr
    .split(/\s*[,;|]\s*/)
    .map((p) => p.trim())
    .filter(Boolean)

  let chosen = rawStr
  if (commaParts.length > 1) {
    const hintKey = String(options.activeSprintHint || '')
      .toLowerCase()
      .match(/\bsprint[-_\s]*0*(\d+)\b/i)?.[1]

    if (hintKey) {
      const matched = commaParts.find((p) => {
        const m = p.match(/\bsprint[-_\s]*0*(\d+)\b/i)
        return m && m[1] === hintKey
      })
      if (matched) chosen = matched
    }

    if (chosen === rawStr) {
      let bestPart = commaParts[commaParts.length - 1]
      let bestNum = -1
      for (const p of commaParts) {
        const m = p.match(/\bsprint[-_\s]*0*(\d+)\b/i)
        const num = m ? Number.parseInt(m[1], 10) : -1
        if (num >= bestNum) {
          bestNum = num
          bestPart = p
        }
      }
      chosen = bestPart
    }
  }

  // 2. Detectar rangos numéricos tipo (10/5-10/16), (09/11/2026 - 20/11/2026) o sueltos
  const slashRangeRegex =
    /\(?\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-]\d{2,4})?\s*(?:[-–—]|al?|to)\s*(\d{1,2})[\/\-](\d{1,2})(?:[\/\-]\d{2,4})?\b\)?/gi

  const matches = Array.from(chosen.matchAll(slashRangeRegex))
  if (matches.length > 0) {
    const first = matches[0]
    const formattedRange = formatDetectedDayMonthPair(
      Number.parseInt(first[1], 10),
      Number.parseInt(first[2], 10),
      Number.parseInt(first[3], 10),
      Number.parseInt(first[4], 10)
    )

    // Eliminar rangos duplicados adicionales si venían dos veces en el título
    let baseWithoutRanges = chosen
    for (let i = matches.length - 1; i >= 1; i--) {
      const m = matches[i]
      baseWithoutRanges =
        baseWithoutRanges.slice(0, m.index) +
        baseWithoutRanges.slice(m.index + m[0].length)
    }

    if (formattedRange) {
      baseWithoutRanges =
        baseWithoutRanges.slice(0, first.index) +
        `(${formattedRange})` +
        baseWithoutRanges.slice(first.index + first[0].length)
    }

    return baseWithoutRanges.replace(/\s+/g, ' ').trim()
  }

  // 3. Si ya incluye un rango textual en español ("09 Nov - 20 Nov"), conservar una sola vez
  const alreadyFormattedRegex =
    /\(\s*\d{1,2}\s+[A-Za-zÁÉÍÓÚáéíóú]{3,4}\s*[-–—]\s*\d{1,2}\s+[A-Za-zÁÉÍÓÚáéíóú]{3,4}\s*\)/
  if (alreadyFormattedRegex.test(chosen)) {
    return chosen.replace(/\s+/g, ' ').trim()
  }

  // 4. Fallback opcional desde fechas de metadatos del Sprint (solo una vez)
  const fbStart = parseClickUpDate(options.fallbackStartDate)
  const fbEnd = parseClickUpDate(options.fallbackEndDate)
  if (fbStart && fbEnd) {
    return `${chosen} (${formatShortSpanishDayMonth(fbStart)} - ${formatShortSpanishDayMonth(fbEnd)})`
  }

  return chosen.replace(/\s+/g, ' ').trim()
}

/**
 * Parsea valores de duración exportados por ClickUp en `Time Logged` o `Time Logged Rolled Up`
 * devolviendo el total de minutos (>= 0).
 *
 * Soporta:
 *   - Milisegundos numéricos nativos de ClickUp (ej. `3600000` -> 60 min).
 *   - Expresiones textuales (`"92h 12m"`, `"2h 30m 15s"`, `"45m"`, `"1d 3h"`, `"2.5h"`).
 *   - Reloj `"HH:MM:SS"` o `"HH:MM"`.
 *
 * @param {unknown} rawDuration
 * @returns {number} Minutos totales
 */
export function parseClickUpTimeLoggedMinutes(rawDuration) {
  if (rawDuration === null || rawDuration === undefined || rawDuration === '') {
    return 0
  }

  if (typeof rawDuration === 'number') {
    if (!Number.isFinite(rawDuration) || rawDuration <= 0) return 0
    // En exportaciones numéricas de ClickUp, Time Logged viene en milisegundos (>= 1000)
    if (rawDuration >= 1000) {
      return rawDuration / 60000
    }
    return rawDuration * 60
  }

  const str = String(rawDuration).replace(/[\[\]"']/g, '').trim()
  if (!str) return 0
  const low = str.toLowerCase()
  if (
    low === '0' ||
    low === '0m' ||
    low === '0h' ||
    low === '0h 0m' ||
    low === '-' ||
    low === '—' ||
    low === 'none' ||
    low === 'null' ||
    low === 'n/a'
  ) {
    return 0
  }

  // Caso 1: Cadena puramente numérica
  if (/^\d+(?:\.\d+)?$/.test(low)) {
    const num = Number(low)
    if (!Number.isFinite(num) || num <= 0) return 0
    if (num >= 1000) return num / 60000
    return num * 60
  }

  // Caso 2: Formato reloj HH:MM(:SS)
  const clockMatch = /^(\d{1,4}):(\d{2})(?::(\d{2}))?$/.exec(low)
  if (clockMatch) {
    const hh = Number.parseInt(clockMatch[1], 10)
    const mm = Number.parseInt(clockMatch[2], 10)
    const ss = clockMatch[3] ? Number.parseInt(clockMatch[3], 10) : 0
    return hh * 60 + mm + ss / 60
  }

  // Caso 3: Tokens con unidades ("92h 12m", "1d 4h 20m", "45 mins", "1.5 hrs")
  let totalMinutes = 0
  let matchedAnyUnit = false

  const unitRegex =
    /(\d+(?:[.,]\d+)?)\s*(d(?:ays?|ias?|ías?)?|h(?:ours?|rs?|oras?)?|m(?:in(?:utes?|utos?|s)?)?|s(?:ec(?:onds?|s)?|eg(?:undos?)?)?)\b/gi
  let m
  while ((m = unitRegex.exec(low)) !== null) {
    const val = Number.parseFloat(m[1].replace(',', '.'))
    if (!Number.isFinite(val) || val <= 0) continue
    matchedAnyUnit = true
    const unitChar = m[2].charAt(0).toLowerCase()
    if (unitChar === 'd') totalMinutes += val * 24 * 60
    else if (unitChar === 'h') totalMinutes += val * 60
    else if (unitChar === 'm') totalMinutes += val
    else if (unitChar === 's') totalMinutes += val / 60
  }

  return matchedAnyUnit ? totalMinutes : 0
}

/**
 * Formatea minutos en formato legible `'Xh Ym'` (ej. `'92h 12m'`, `'0h 45m'`, `'0h 0m'`).
 *
 * @param {number} minutes
 * @returns {string}
 */
export function formatMinutesAsHoursMinutes(minutes) {
  const safe = Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : 0
  const h = Math.floor(safe / 60)
  const m = safe % 60
  return `${h}h ${m}m`
}

/**
 * Extrae el valor crudo de una columna buscando de forma case-insensitive.
 *
 * @param {Object} row
 * @param {Array<string>} candidateNames
 * @returns {unknown}
 */
function pickColumnInsensitive(row, candidateNames) {
  if (!row || typeof row !== 'object') return undefined
  for (const name of candidateNames) {
    if (row[name] !== undefined && row[name] !== null && row[name] !== '') {
      return row[name]
    }
  }
  const lowerCandidates = new Set(candidateNames.map((n) => n.toLowerCase()))
  for (const [k, v] of Object.entries(row)) {
    if (lowerCandidates.has(k.trim().toLowerCase()) && v !== undefined && v !== null && v !== '') {
      return v
    }
  }
  return undefined
}

/**
 * Determina si el modo exclusivo de Horas (`Time Logged`) debe activarse.
 * Regla Oficial Estricta:
 *   - En `Backend`, `Blockchain` y `App Mobile`: estrictamente `false` (oculta por completo cualquier referencia a horas).
 *   - En `App Web`: estrictamente `true` para TODOS sus desarrolladores y tareas.
 *   - Fallback genérico (si el nombre de squad no coincide con ninguno): evalúa si el CSV trae `Time Logged` > 0.
 *
 * @param {Object} params
 * @param {string} [params.squadName]
 * @param {string} [params.productId]
 * @param {string} [params.sprintName]
 * @param {Array<Object>} [params.rows]
 * @returns {boolean}
 */
export function isTimeLoggedActiveForContext({
  squadId = '',
  squadName = '',
  productId = '',
} = {}) {
  // Regla estricta de dominio: Horas invertidas SOLO activas para el Squad App Web
  // (jamás contaminada por palabras en sprintName en Backend, Blockchain o App Mobile)
  return isAppWebSquad({
    squadId,
    squadName,
    productId,
  })
}

/**
 * Construye un índice de horas padre/hijas para consolidar `Time Logged` y
 * `Time Logged Rolled Up` sin pérdida de datos ni doble conteo.
 *
 * Regla Oficial:
 *   - Si una Épica/Tarea padre tiene horas registradas en `Time Logged` (o `Time Logged Rolled Up`)
 *     y sus subtareas hijas tienen `0h` (o vacío), las horas del padre se conservan íntegras
 *     y se acreditan en cian brillante activo.
 *   - Solo se evita sumar el acumulado del padre cuando las subtareas hijas ya traen ese mismo
 *     tiempo desglosado en sus propias filas.
 *
 * @param {Array<Object>} universeRows
 * @returns {{
 *   rowByTaskId: Map<string, Object>,
 *   parentMinutesById: Map<string, number>,
 *   childrenMinutesByParentId: Map<string, number>,
 *   childMinutesSumByParent: Map<string, number>,
 *   childrenRowsByParentId: Map<string, Array<Object>>
 * }}
 */
export function buildParentChildHoursIndex(universeRows = []) {
  const safeRows = Array.isArray(universeRows)
    ? universeRows.filter((r) => r && typeof r === 'object')
    : []
  const rowByTaskId = new Map()
  const parentMinutesById = new Map()
  const parentIdByChildId = new Map()
  const childrenRowsByParentId = new Map()
  const childrenMinutesByParentId = new Map()

  for (const r of safeRows) {
    const tid = normalizeTaskId(r['Task ID'] ?? r.task_id ?? r.taskId ?? r.id)
    if (tid) {
      rowByTaskId.set(tid, r)
      const ownDirect = parseClickUpTimeLoggedMinutes(
        pickColumnInsensitive(r, ['Time Logged', 'time_logged'])
      )
      const ownRolled = parseClickUpTimeLoggedMinutes(
        pickColumnInsensitive(r, ['Time Logged Rolled Up', 'time_logged_rolled_up'])
      )
      parentMinutesById.set(tid, ownDirect > 0 ? ownDirect : ownRolled)
    }
  }

  // Relación explícita por Parent ID
  for (const r of safeRows) {
    const cid = normalizeTaskId(r['Task ID'] ?? r.task_id ?? r.taskId ?? r.id)
    const pid = normalizeTaskId(r['Parent ID'] ?? r.parent_id ?? r.parentTaskId)
    if (pid && pid !== cid) {
      if (cid) parentIdByChildId.set(cid, pid)
      if (!childrenRowsByParentId.has(pid)) childrenRowsByParentId.set(pid, [])
      childrenRowsByParentId.get(pid).push(r)
    }
  }

  // Relación complementaria por Subtask ID's
  for (const r of safeRows) {
    const pid = normalizeTaskId(r['Task ID'] ?? r.task_id ?? r.taskId ?? r.id)
    if (!pid) continue
    const rawSubs = String(
      pickColumnInsensitive(r, ["Subtask ID's", 'subtask_ids', 'Subtasks']) ?? ''
    ).trim()
    if (!rawSubs || rawSubs === '[]') continue
    const subIds = rawSubs
      .replace(/[\[\]{}"'#]/g, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const cid of subIds) {
      if (cid === pid || parentIdByChildId.has(cid)) continue
      const childRow = rowByTaskId.get(cid)
      if (childRow) {
        parentIdByChildId.set(cid, pid)
        if (!childrenRowsByParentId.has(pid)) childrenRowsByParentId.set(pid, [])
        childrenRowsByParentId.get(pid).push(childRow)
      }
    }
  }

  // Sumar horas directas de hijas por cada padre
  for (const [pid, children] of childrenRowsByParentId.entries()) {
    let sum = 0
    for (const child of children) {
      const childDirect = parseClickUpTimeLoggedMinutes(
        pickColumnInsensitive(child, ['Time Logged', 'time_logged'])
      )
      const childRolled = parseClickUpTimeLoggedMinutes(
        pickColumnInsensitive(child, ['Time Logged Rolled Up', 'time_logged_rolled_up'])
      )
      sum += childDirect > 0 ? childDirect : childRolled
    }
    childrenMinutesByParentId.set(pid, sum)
  }

  return {
    rowByTaskId,
    parentMinutesById,
    childrenMinutesByParentId,
    childMinutesSumByParent: childrenMinutesByParentId,
    childrenRowsByParentId,
  }
}

/**
 * Calcula los minutos efectivos consolidados de una fila evitando tanto la pérdida de horas
 * de Épicas/Padres (cuando sus hijas tienen 0h) como el doble conteo (cuando las hijas ya traen el desglose).
 *
 * @param {Object} row
 * @param {{ childrenMinutesByParentId?: Map<string, number> }} [hoursIndex]
 * @returns {number}
 */
export function resolveConsolidatedTaskMinutes(row, hoursIndex = null) {
  if (!row || typeof row !== 'object') return 0
  const taskId = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.taskId ?? row.id)
  const ownDirect = parseClickUpTimeLoggedMinutes(
    pickColumnInsensitive(row, ['Time Logged', 'time_logged'])
  )
  const ownRolled = parseClickUpTimeLoggedMinutes(
    pickColumnInsensitive(row, ['Time Logged Rolled Up', 'time_logged_rolled_up'])
  )
  const childrenSum =
    taskId && hoursIndex?.childrenMinutesByParentId
      ? hoursIndex.childrenMinutesByParentId.get(taskId) || 0
      : 0

  // Caso 1: Tarea hoja o Padre cuyas subtareas hijas tienen 0h -> conservar el 100% de las horas del padre
  if (childrenSum <= 0) {
    return ownDirect > 0 ? ownDirect : ownRolled
  }

  // Caso 2: Las subtareas hijas YA traen tiempo registrado (> 0)
  // Si existe Time Logged Rolled Up >= suma de hijas, la diferencia exacta son las horas propias del padre (0 si todo está en hijas)
  if (ownRolled >= childrenSum) {
    const parentOwnRemainder = ownRolled - childrenSum
    return parentOwnRemainder > 1 ? parentOwnRemainder : 0
  }

  // Si Time Logged del padre coincide con la suma de las hijas, era un rollup exportado en Time Logged -> evitar doble conteo
  if (ownDirect > 0) {
    if (Math.abs(ownDirect - childrenSum) <= 1) {
      return 0
    }
    return ownDirect
  }

  return 0
}

/**
 * Catálogo en orden oficial de los 9 Estados Reales de ClickUp para gráficas, tablas y filtros.
 */
export const OFFICIAL_CLICKUP_STATUS_DEFS = Object.freeze([
  {
    key: 'aprobado',
    label: 'Aprobado',
    shortLabel: 'Aprobado',
    progressPct: 100,
    workGroupKey: 'ready',
    colorSlot: 'approved',
    fallbackHex: '#10B981',
  },
  {
    key: 'listo para qa',
    label: 'Listo para QA',
    shortLabel: 'Listo QA',
    progressPct: 90,
    workGroupKey: 'ready',
    colorSlot: 'readyQa',
    fallbackHex: '#14B8A6',
  },
  {
    key: 'pr aprobado',
    label: 'PR Aprobado',
    shortLabel: 'PR Aprob.',
    progressPct: 70,
    workGroupKey: 'ready',
    colorSlot: 'prApproved',
    fallbackHex: '#22C55E',
  },
  {
    key: 'en revision',
    label: 'En Revisión',
    shortLabel: 'En Rev.',
    progressPct: 50,
    workGroupKey: 'working',
    colorSlot: 'inReview',
    fallbackHex: '#D97706',
  },
  {
    key: 'en progreso',
    label: 'En Progreso',
    shortLabel: 'En Prog.',
    progressPct: 25,
    workGroupKey: 'working',
    colorSlot: 'inProgress',
    fallbackHex: '#EAB308',
  },
  {
    key: 'por hacer',
    label: 'Por Hacer',
    shortLabel: 'Por Hacer',
    progressPct: 0,
    workGroupKey: 'todo',
    colorSlot: 'todo',
    fallbackHex: '#64748B',
  },
  {
    key: 'pausado',
    label: 'Pausado',
    shortLabel: 'Pausado',
    progressPct: 0,
    workGroupKey: 'stopped',
    colorSlot: 'paused',
    fallbackHex: '#A855F7',
  },
  {
    key: 'bloqueado',
    label: 'Bloqueado',
    shortLabel: 'Bloqueado',
    progressPct: 0,
    workGroupKey: 'stopped',
    colorSlot: 'blocked',
    fallbackHex: '#EC4899',
  },
  {
    key: 'rechazado',
    label: 'Rechazado',
    shortLabel: 'Rechazado',
    progressPct: 0,
    workGroupKey: 'stopped',
    colorSlot: 'rejected',
    fallbackHex: '#F97316',
  },
])

/**
 * Opciones oficiales de Tipo Agile Estándar para todos los selectores `<select>` y píldoras del sistema.
 */
export const AGILE_TASK_TYPE_OPTIONS = Object.freeze([
  'Historia de Usuario',
  'Épica / Hito',
  'Tarea Técnica',
  'Bug / Error',
])

/**
 * Escala Oficial de Avance Unificada por `Status` (case-insensitive, sin tildes):
 *   - aprobado = 100%
 *   - listo para qa = 90%
 *   - pr aprobado = 70% (NUNCA 100%)
 *   - en revision = 50%
 *   - en progreso = 25%
 *   - por hacer, pausado, bloqueado, rechazado = 0%
 *
 * @param {unknown} rawStatus
 * @returns {{
 *   canonical: string,
 *   displayLabel: string,
 *   progressPct: number,
 *   workGroupKey: 'ready'|'working'|'todo'|'stopped',
 *   isFinalStretch: boolean,
 *   isApproved: boolean,
 *   isStopped: boolean,
 *   isBlockedOrRejected: boolean,
 *   bottleneckStage: 'en_revision'|'pr_aprobado'|'listo_para_qa'|null
 * }}
 */
export function evaluateHomologatedStatus(rawStatus) {
  const norm = normalizeClickUpVocabularyKey(rawStatus)

  // 70% — PR Aprobado (código mergeado pendiente de pasar formalmente a QA; NUNCA es QA ni 100%)
  if (
    norm === 'pr aprobado' ||
    norm === 'pr aprobada' ||
    norm === 'mr aprobado' ||
    norm === 'mr aprobada' ||
    norm === 'pr approved' ||
    norm === 'mr approved' ||
    /^(?:pr|mr)\s+aprob/.test(norm)
  ) {
    return {
      canonical: 'pr aprobado',
      displayLabel: 'PR Aprobado',
      progressPct: 70,
      workGroupKey: 'working',
      isFinalStretch: false,
      isQaOrApproved: false,
      isPrApproved: true,
      isApproved: false,
      isStopped: false,
      isBlockedOrRejected: false,
      bottleneckStage: 'pr_aprobado',
    }
  }

  // 90% — Listo para QA / En QA (fase real de QA / certificación previa a Aprobado)
  if (
    norm === 'listo para qa' ||
    norm === 'lista para qa' ||
    norm === 'ready for qa' ||
    norm === 'cola qa' ||
    norm === 'pendiente qa' ||
    norm === 'en qa' ||
    norm === 'qa' ||
    norm === 'in qa' ||
    norm === 'pruebas' ||
    norm === 'en pruebas' ||
    norm === 'testing' ||
    norm === 'validacion' ||
    norm === 'certificacion'
  ) {
    const isActiveQaLabel =
      norm === 'en qa' ||
      norm === 'qa' ||
      norm === 'in qa' ||
      norm === 'pruebas' ||
      norm === 'en pruebas' ||
      norm === 'testing' ||
      norm === 'validacion' ||
      norm === 'certificacion'
    return {
      canonical: 'listo para qa',
      displayLabel: isActiveQaLabel ? 'En QA' : 'Listo para QA',
      progressPct: 90,
      workGroupKey: 'ready',
      isFinalStretch: true,
      isQaOrApproved: true,
      isPrApproved: false,
      isApproved: false,
      isStopped: false,
      isBlockedOrRejected: false,
      bottleneckStage: 'listo_para_qa',
    }
  }

  // 100% — Aprobado
  if (
    norm === 'aprobado' ||
    norm === 'aprobada' ||
    norm === 'approved' ||
    norm === 'completado' ||
    norm === 'completada' ||
    norm === 'cerrado' ||
    norm === 'closed' ||
    norm === 'done'
  ) {
    return {
      canonical: 'aprobado',
      displayLabel: 'Aprobado',
      progressPct: 100,
      workGroupKey: 'ready',
      isFinalStretch: true,
      isQaOrApproved: true,
      isPrApproved: false,
      isApproved: true,
      isStopped: false,
      isBlockedOrRejected: false,
      bottleneckStage: null,
    }
  }

  // 50% — En Revisión
  if (
    norm === 'en revision' ||
    norm === 'in review' ||
    norm === 'code review' ||
    norm === 'revision de codigo' ||
    norm === 'revision mr' ||
    norm === 'revision pr' ||
    norm.includes('revision')
  ) {
    return {
      canonical: 'en revision',
      displayLabel: 'En Revisión',
      progressPct: 50,
      workGroupKey: 'working',
      isFinalStretch: false,
      isQaOrApproved: false,
      isPrApproved: false,
      isApproved: false,
      isStopped: false,
      isBlockedOrRejected: false,
      bottleneckStage: 'en_revision',
    }
  }

  // 25% — En Progreso
  if (
    norm === 'en progreso' ||
    norm === 'en curso' ||
    norm === 'in progress' ||
    norm === 'desarrollo' ||
    norm === 'en desarrollo' ||
    norm === 'coding' ||
    norm.includes('progreso')
  ) {
    return {
      canonical: 'en progreso',
      displayLabel: 'En Progreso',
      progressPct: 25,
      workGroupKey: 'working',
      isFinalStretch: false,
      isQaOrApproved: false,
      isPrApproved: false,
      isApproved: false,
      isStopped: false,
      isBlockedOrRejected: false,
      bottleneckStage: null,
    }
  }

  // 0% — Bloqueado
  if (norm === 'bloqueado' || norm === 'bloqueada' || norm === 'blocked' || norm.includes('bloquead')) {
    return {
      canonical: 'bloqueado',
      displayLabel: 'Bloqueado',
      progressPct: 0,
      workGroupKey: 'stopped',
      isFinalStretch: false,
      isQaOrApproved: false,
      isPrApproved: false,
      isApproved: false,
      isStopped: true,
      isBlockedOrRejected: true,
      bottleneckStage: null,
    }
  }

  // 0% — Rechazado
  if (
    norm === 'rechazado' ||
    norm === 'rechazada' ||
    norm === 'rejected' ||
    norm === 'devuelto' ||
    norm === 'devuelta' ||
    norm === 'cambios solicitados' ||
    norm === 'changes requested' ||
    norm.includes('rechazad')
  ) {
    return {
      canonical: 'rechazado',
      displayLabel: 'Rechazado',
      progressPct: 0,
      workGroupKey: 'stopped',
      isFinalStretch: false,
      isQaOrApproved: false,
      isPrApproved: false,
      isApproved: false,
      isStopped: true,
      isBlockedOrRejected: true,
      bottleneckStage: null,
    }
  }

  // 0% — Pausado
  if (
    norm === 'pausado' ||
    norm === 'pausada' ||
    norm === 'paused' ||
    norm === 'en pausa' ||
    norm === 'on hold' ||
    norm.includes('pausad')
  ) {
    return {
      canonical: 'pausado',
      displayLabel: 'Pausado',
      progressPct: 0,
      workGroupKey: 'stopped',
      isFinalStretch: false,
      isQaOrApproved: false,
      isPrApproved: false,
      isApproved: false,
      isStopped: true,
      isBlockedOrRejected: false,
      bottleneckStage: null,
    }
  }

  // 0% — Por Hacer (y estados iniciales por empezar)
  return {
    canonical: 'por hacer',
    displayLabel: 'Por Hacer',
    progressPct: 0,
    workGroupKey: 'todo',
    isFinalStretch: false,
    isQaOrApproved: false,
    isPrApproved: false,
    isApproved: false,
    isStopped: false,
    isBlockedOrRejected: false,
    bottleneckStage: null,
  }
}

/**
 * Clasifica el Tipo de Tarea (`Task Type` con fallback a `Type`) en la Nomenclatura Agile Estándar:
 *   - Historia de usua -> Historia de Usuario
 *   - Milestone        -> Épica / Hito
 *   - Task             -> Tarea Técnica
 *   - Error            -> Bug / Error
 *
 * @param {Object} row
 * @returns {{
 *   key: 'features'|'milestones'|'bugs'|'tasks',
 *   label: string,
 *   colorSlot: 'primary'|'success'|'danger'|'secondary',
 *   borderColor: string
 * }}
 */
export function classifyHumanizedTaskType(row) {
  const meta = classifyClickUpTaskType(row)
  if (meta.isUserStory) {
    return {
      key: 'features',
      label: 'Historia de Usuario',
      colorSlot: 'primary',
      borderColor: '#00E5FF',
    }
  }
  if (meta.isEpic) {
    return {
      key: 'milestones',
      label: 'Épica / Hito',
      colorSlot: 'success',
      borderColor: '#A3E635',
    }
  }
  if (meta.isBug) {
    return {
      key: 'bugs',
      label: 'Bug / Error',
      colorSlot: 'danger',
      borderColor: '#FF4D6D',
    }
  }
  return {
    key: 'tasks',
    label: 'Tarea Técnica',
    colorSlot: 'secondary',
    borderColor: '#38BDF8',
  }
}

/**
 * Normaliza el nivel de `Complejidad (drop down)` en las 4 etiquetas oficiales:
 * `'Alta'`, `'Media'`, `'Baja'`, `'Sin estimar'`.
 *
 * @param {Object} row
 * @returns {'Alta'|'Media'|'Baja'|'Sin estimar'}
 */
export function normalizeHomologatedComplexity(row) {
  const raw = String(
    pickColumnInsensitive(row, ['Complejidad (drop down)', 'Complejidad', 'complexity']) ?? ''
  )
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

  if (!raw || raw === '-' || raw === '—' || raw === '[]') return 'Sin estimar'
  if (raw.includes('alta') || raw.includes('critica') || raw.includes('high')) return 'Alta'
  if (raw.includes('media') || raw.includes('medium') || raw.includes('normal')) return 'Media'
  if (raw.includes('baja') || raw.includes('low')) return 'Baja'
  return 'Sin estimar'
}

/**
 * Normaliza la columna `Priority` de ClickUp e identifica urgencias (`URGENT` + `HIGH`).
 *
 * @param {Object} row
 * @returns {{ label: string, isCritical: boolean, key: 'urgent'|'high'|'normal'|'low'|'none' }}
 */
export function normalizeHomologatedPriority(row) {
  const raw = String(
    pickColumnInsensitive(row, ['Priority', 'Prioridad', 'priority']) ?? ''
  )
    .replace(/[\[\]"']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

  if (!raw || raw === '-' || raw === '—' || raw === 'none' || raw === 'null') {
    return { label: 'Sin prioridad', isCritical: false, key: 'none' }
  }
  if (raw.includes('urgent') || raw.includes('urgente') || raw === '1') {
    return { label: 'Urgent', isCritical: true, key: 'urgent' }
  }
  if (raw.includes('high') || raw.includes('alta') || raw === '2') {
    return { label: 'High', isCritical: true, key: 'high' }
  }
  if (raw.includes('normal') || raw.includes('media') || raw === '3') {
    return { label: 'Normal', isCritical: false, key: 'normal' }
  }
  if (raw.includes('low') || raw.includes('baja') || raw === '4') {
    return { label: 'Low', isCritical: false, key: 'low' }
  }
  return { label: capitalizePersonName(raw) || 'Normal', isCritical: false, key: 'normal' }
}

/**
 * Extrae automáticamente el Módulo afectado desde el prefijo de `Task Name`
 * (texto antes de `' - '` o `':'`).
 *
 * @param {string} taskName
 * @returns {string}
 */
export function extractModuleFromTaskTitle(taskName) {
  const clean = String(taskName ?? '').trim()
  if (!clean) return 'General'

  // Limpiar etiquetas iniciales tipo "[BUG]" o "BUG -" si preceden al módulo real
  const strippedLeadTag = clean.replace(/^\[?(?:bug|error|fix|hotfix)\]?\s*[-–—:]\s*/i, '').trim()
  const target = strippedLeadTag || clean

  // 1. Separador explícito " - ", " – ", " — " o ":"
  const dashSplit = target.split(/\s+[-–—]\s+/)
  if (dashSplit.length > 1 && dashSplit[0].trim().length >= 2 && dashSplit[0].trim().length <= 42) {
    return capitalizePersonName(dashSplit[0].trim()) || dashSplit[0].trim()
  }

  const colonIdx = target.indexOf(':')
  if (colonIdx >= 2 && colonIdx <= 42) {
    const prefix = target.slice(0, colonIdx).trim()
    if (prefix) {
      return capitalizePersonName(prefix) || prefix
    }
  }

  return 'General'
}

/**
 * Formatea un objeto Date en `'DD/MM/YYYY'` o `'—'` si es nulo.
 *
 * @param {Date|null} d
 * @returns {string}
 */
function formatDisplayDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '—'
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

/**
 * Calcula la mediana numérica sobre un arreglo de números finitos.
 *
 * @param {Array<number>} values
 * @returns {number}
 */
function computeMedian(values) {
  if (!Array.isArray(values) || values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]
  return (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Redondea a 1 decimal limpio.
 *
 * @param {number} num
 * @returns {number}
 */
function round1(num) {
  if (!Number.isFinite(num)) return 0
  return Math.round(num * 10) / 10
}

/**
 * Resuelve la fecha de corte efectiva del CSV para calcular cuántos días llevan
 * esperando las tareas en Revisión, PR Aprobado y Listo para QA.
 *
 * @param {Array<Object>} allRows
 * @param {string} [lastCsvUpdatedAt]
 * @returns {Date}
 */
export function resolveCsvCutoffDate(allRows = [], lastCsvUpdatedAt = '') {
  const exportAnchor = resolveDatasetExportAnchorDate(allRows)
  if (exportAnchor) {
    return exportAnchor
  }

  let maxCsvDateMs = -Infinity
  for (const row of allRows) {
    if (!row || typeof row !== 'object') continue
    const desDate = parseClickUpDate(
      stripOrdinalDateSuffixes(
        pickColumnInsensitive(row, ['Fecha de Fin (DES) (date)', 'Fecha de Fin (DES)'])
      )
    )
    if (desDate && desDate.getTime() > maxCsvDateMs) {
      maxCsvDateMs = desDate.getTime()
    }
    const startDate = parseClickUpDate(
      stripOrdinalDateSuffixes(pickColumnInsensitive(row, ['Start Date', 'Date Started']))
    )
    if (startDate && startDate.getTime() > maxCsvDateMs) {
      maxCsvDateMs = startDate.getTime()
    }
  }

  const syncDate = parseClickUpDate(lastCsvUpdatedAt)
  if (syncDate && Number.isFinite(maxCsvDateMs)) {
    const diffDays = (syncDate.getTime() - maxCsvDateMs) / MS_PER_DAY
    if (diffDays >= 0 && diffDays <= 30) {
      return syncDate
    }
    return new Date(maxCsvDateMs)
  }

  if (Number.isFinite(maxCsvDateMs)) {
    return new Date(maxCsvDateMs)
  }
  if (syncDate) {
    return syncDate
  }
  return new Date()
}

/**
 * Descubre los meses calendario disponibles (`YYYY-MM`) en las filas del CSV
 * para poblar el selector de corte mensual exclusivo de App Web (`Time Logged`).
 *
 * @param {Array<Object>} rows
 * @returns {Array<{ key: string, label: string, count: number }>}
 */
export function extractAvailableMonthsFromRows(rows = []) {
  const monthMap = new Map()
  const safeRows = Array.isArray(rows) ? rows : []

  for (const row of safeRows) {
    if (!row || typeof row !== 'object') continue
    const refDate =
      parseClickUpDate(
        stripOrdinalDateSuffixes(
          pickColumnInsensitive(row, ['Fecha de Fin (DES) (date)', 'Fecha de Fin (DES)'])
        )
      ) ||
      parseClickUpDate(
        stripOrdinalDateSuffixes(pickColumnInsensitive(row, ['Start Date', 'Date Started']))
      ) ||
      parseClickUpDate(
        stripOrdinalDateSuffixes(
          pickColumnInsensitive(row, ['Date Done', 'Date Updated', 'Date Created'])
        )
      )

    if (!refDate) continue
    const yyyy = refDate.getFullYear()
    const mmIdx = refDate.getMonth()
    const key = `${yyyy}-${String(mmIdx + 1).padStart(2, '0')}`
    if (!monthMap.has(key)) {
      monthMap.set(key, {
        key,
        label: `${SPANISH_FULL_MONTHS[mmIdx]} ${yyyy}`,
        count: 1,
      })
    } else {
      monthMap.get(key).count += 1
    }
  }

  return Array.from(monthMap.values()).sort((a, b) => b.key.localeCompare(a.key))
}

/**
 * Filtra las filas por ventana de fechas o corte mensual cuando `Time Logged` está activo.
 *
 * @param {Array<Object>} rows
 * @param {Object} filter
 * @param {string} [filter.monthKey='ALL'] - `'ALL'` o `'YYYY-MM'`
 * @param {string} [filter.dateFrom=''] - `'YYYY-MM-DD'`
 * @param {string} [filter.dateTo=''] - `'YYYY-MM-DD'`
 * @returns {Array<Object>}
 */
export function filterRowsByTimeWindow(rows = [], filter = {}) {
  const safeRows = Array.isArray(rows) ? rows : []
  const monthKey = filter?.monthKey && filter.monthKey !== 'ALL' ? filter.monthKey : ''
  const fromDate = filter?.dateFrom ? parseClickUpDate(filter.dateFrom) : null
  const toDateRaw = filter?.dateTo ? parseClickUpDate(filter.dateTo) : null
  const toDateEndMs = toDateRaw
    ? new Date(
        toDateRaw.getFullYear(),
        toDateRaw.getMonth(),
        toDateRaw.getDate(),
        23,
        59,
        59,
        999
      ).getTime()
    : null

  if (!monthKey && !fromDate && !toDateEndMs) {
    return safeRows
  }

  return safeRows.filter((row) => {
    if (!row || typeof row !== 'object') return false
    const candidateDates = [
      parseClickUpDate(
        stripOrdinalDateSuffixes(
          pickColumnInsensitive(row, ['Start Date', 'Date Started'])
        )
      ),
      parseClickUpDate(
        stripOrdinalDateSuffixes(
          pickColumnInsensitive(row, ['Fecha de Fin (DES) (date)', 'Fecha de Fin (DES)'])
        )
      ),
      parseClickUpDate(
        stripOrdinalDateSuffixes(
          pickColumnInsensitive(row, ['Date Done', 'Date Updated', 'Date Created'])
        )
      ),
    ].filter(Boolean)

    if (candidateDates.length === 0) return false

    if (monthKey) {
      const matchesMonth = candidateDates.some((d) => {
        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
        return k === monthKey
      })
      if (!matchesMonth) return false
    }

    if (fromDate || toDateEndMs) {
      const inRange = candidateDates.some((d) => {
        const ms = d.getTime()
        if (fromDate && ms < fromDate.getTime()) return false
        if (toDateEndMs && ms > toDateEndMs) return false
        return true
      })
      if (!inRange) return false
    }

    return true
  })
}

/**
 * Construye el modelo analítico integral de los 7 KPIs Reales del Bento Grid.
 *
 * @param {Array<Object>} rawRows - Filas activas del Sprint
 * @param {Object} [context={}]
 * @param {Array<Object>} [context.allUnfilteredRows] - Todas las filas del CSV (para cruce Parent ID)
 * @param {string} [context.squadName]
 * @param {string} [context.productId]
 * @param {string} [context.sprintName]
 * @param {string} [context.lastCsvUpdatedAt]
 * @returns {Object} Modelo completo listo para renderizar KPIs, gráficas y Modal Ejecutivo
 */
export function computeBentoSprintDashboardModel(rawRows = [], context = {}) {
  const isEligibleSprintRow = (r) =>
    r &&
    typeof r === 'object' &&
    r.isForeignSquadTask !== true &&
    r.isOfficialSprintTask !== false &&
    r.incongruenceType !== 'INFILTRACION_SQUAD_EXTERNO' &&
    r.incongruenceType !== 'TAREA_ARCHIVADA'

  // Hito #26.9-A: universo único sin Épicas/Hitos (el índice de horas padre-hija conserva todas las filas)
  const safeRows = Array.isArray(rawRows)
    ? rawRows.filter(isEligibleSprintRow).filter((r) => !classifyClickUpTaskType(r).isEpic)
    : []
  const universeRows =
    Array.isArray(context.allUnfilteredRows) && context.allUnfilteredRows.length > 0
      ? context.allUnfilteredRows.filter(isEligibleSprintRow)
      : safeRows

  const isTimeLoggedMode = isTimeLoggedActiveForContext({
    squadName: context.squadName,
    productId: context.productId,
    sprintName: context.sprintName,
    rows: universeRows,
  })

  const cutoffDate = resolveCsvCutoffDate(universeRows, context.lastCsvUpdatedAt)
  const cutoffFormatted = formatDisplayDate(cutoffDate)

  // 1. Indexar el 100% de las tareas por Task ID y consolidar relación padre/hijas sin pérdida ni doble conteo
  const hoursIndex = buildParentChildHoursIndex(universeRows)
  const { rowByTaskId, childrenMinutesByParentId } = hoursIndex

  // 2. Normalizar cada fila del Sprint en un registro enriquecido auditable (1 fila CSV = 1 tarea exacta)
  const normalizedTasks = safeRows.map((row, idx) => {
    const taskId = normalizeTaskId(row['Task ID'] ?? row.task_id ?? row.id)
    const taskName = String(row['Task Name'] ?? row.task_name ?? row.name ?? 'Tarea sin título').trim()
    const statusInfo = evaluateHomologatedStatus(row['Status'] ?? row.status)
    const typeInfo = classifyHumanizedTaskType(row)
    const assignees = parseHomologatedAssignees(row)
    const complexity = normalizeHomologatedComplexity(row)
    const priority = normalizeHomologatedPriority(row)

    const mrApprover = parseGenericUserField(
      pickColumnInsensitive(row, ['Aprobador MR (users)', 'Aprobador MR']),
      'Sin aprobador'
    )
    const createdBy = parseGenericUserField(
      pickColumnInsensitive(row, ['Created By', 'Creado por', 'created_by']),
      '—'
    )

    const dueDateRaw = stripOrdinalDateSuffixes(
      pickColumnInsensitive(row, ['Due Date', 'Due Date Text'])
    )

    // Paridad exacta (Δ 0): exclusivamente 'Start Date' explícita + 'Fecha de Fin (DES)' explícita
    const startDateObj = resolveExplicitStartDate(row)
    const desEndDateObj = resolveExplicitDevEndDate(row)
    const dueDateObj = parseClickUpDate(dueDateRaw)

    // Días de construcción: Start Date explícita -> Fecha de Fin (DES) explícita
    const buildDays = calculateConstructionDays(row)

    // Días de espera post-desarrollo: Fecha de Fin (DES) -> Fecha de corte CSV (en los 3 tramos críticos)
    let waitDays = null
    if (statusInfo.bottleneckStage) {
      const waitAnchorStart = desEndDateObj || startDateObj
      if (waitAnchorStart) {
        const rawDiff = (cutoffDate.getTime() - waitAnchorStart.getTime()) / MS_PER_DAY
        waitDays = rawDiff >= 0 ? round1(rawDiff) : 0
      }
    }

    // Horas invertidas consolidadas (Exclusivo App Web)
    let timeLoggedMinutes = 0
    if (isTimeLoggedMode) {
      timeLoggedMinutes = resolveConsolidatedTaskMinutes(row, hoursIndex)
    }

    // Cruce de Parent ID y Módulo afectado
    const parentId = normalizeTaskId(
      pickColumnInsensitive(row, ['Parent ID', 'parent_id']) ?? row.parentTaskId
    )
    const explicitParentName = String(
      pickColumnInsensitive(row, ['Parent Name', 'parent_name']) ?? row.parentEpicName ?? ''
    ).trim()
    const parentUrl = String(
      pickColumnInsensitive(row, ['Parent URL', 'parent_url']) ??
        (parentId ? buildDirectClickUpUrl(parentId) : '')
    ).trim()

    const parentRow = parentId ? rowByTaskId.get(parentId) || null : null
    const parentStoryName = parentRow
      ? String(parentRow['Task Name'] ?? parentRow.name ?? '').trim()
      : explicitParentName || (parentId ? `Tarea Padre #${parentId}` : '')
    const parentAssignees = parentRow
      ? parseHomologatedAssignees(parentRow)
      : { isUnassigned: true, primary: '—', extraCount: 0, all: [], fullLabel: '—' }

    const isCrossSupport = Boolean(
      typeInfo.key === 'bugs' &&
        parentRow &&
        !assignees.isUnassigned &&
        !parentAssignees.isUnassigned &&
        assignees.primary.toLowerCase() !== parentAssignees.primary.toLowerCase() &&
        !parentAssignees.all.some((pa) => pa.toLowerCase() === assignees.primary.toLowerCase())
    )

    const affectedModule = parentId && parentStoryName
      ? extractModuleFromTaskTitle(parentStoryName)
      : extractModuleFromTaskTitle(taskName)

    const bugOriginSummary = parentId
      ? `${parentStoryName}${!parentAssignees.isUnassigned ? ` (Autor: ${parentAssignees.primary})` : ''}`
      : `Módulo: ${affectedModule}`

    return {
      uid: taskId || `row-${idx + 1}`,
      taskId: taskId || '—',
      taskName,
      statusInfo,
      statusLabel: statusInfo.displayLabel,
      progressPct: statusInfo.progressPct,
      typeKey: typeInfo.key,
      typeLabel: typeInfo.label,
      typeColorSlot: typeInfo.colorSlot,
      typeBorderColor: typeInfo.borderColor,
      assignees,
      primaryAssignee: assignees.primary,
      extraAssigneesCount: assignees.extraCount,
      allAssigneesLabel: assignees.fullLabel,
      mrApprover,
      hasMrApprover: mrApprover.hasUser,
      createdBy,
      complexity,
      priority,
      startDateFormatted: formatDisplayDate(startDateObj),
      desEndDateFormatted: formatDisplayDate(desEndDateObj),
      dueDateFormatted: formatDisplayDate(dueDateObj),
      hasDesEndDate: Boolean(desEndDateObj),
      buildDays,
      waitDays,
      timeLoggedMinutes,
      hasActiveHours: timeLoggedMinutes > 0,
      timeLoggedFormatted: formatMinutesAsHoursMinutes(timeLoggedMinutes),
      parentId: parentId || '',
      parentName: parentStoryName,
      parentStoryName,
      parentUrl,
      parentPrimaryAssignee: parentAssignees.primary,
      isCrossSupport,
      affectedModule,
      bugOriginSummary,
      clickupUrl: buildDirectClickUpUrl(taskId),
      rawRow: row,
    }
  })

  const totalTasks = normalizedTasks.length

  // ==========================================================================
  // KPI 1 — AVANCE GENERAL (%) · neto sobre flujo activo (Pausado/Bloqueado fuera del denominador)
  // ==========================================================================
  const flowSummary = summarizeDeliverableFlow(safeRows)
  const activeFlowTasks = normalizedTasks.filter(
    (t) => t.statusInfo.canonical !== 'pausado' && t.statusInfo.canonical !== 'bloqueado'
  )
  const progressValues = activeFlowTasks.map((t) => t.progressPct)
  const avgProgressPct = flowSummary.netProgressPercent
  const medianProgressPct =
    progressValues.length > 0 ? round1(computeMedian(progressValues)) : 0
  const activeMovingTasks = normalizedTasks.filter(
    (t) => t.progressPct > 0 && t.progressPct < 100
  )
  const approvedTasks = normalizedTasks.filter((t) => t.statusInfo.isApproved)
  const startedOrDoneTasks = normalizedTasks.filter((t) => t.progressPct > 0)

  const kpi1GeneralProgress = {
    avgPct: avgProgressPct,
    roundedPct: Math.round(avgProgressPct),
    medianPct: Math.round(medianProgressPct),
    activeInFlightCount: activeMovingTasks.length,
    progressedCount: startedOrDoneTasks.length,
    approvedCount: approvedTasks.length,
    totalCount: totalTasks,
    activeDeliverablesCount: flowSummary.activeDeliverablesCount,
    totalDeliverablesCount: flowSummary.totalDeliverablesCount,
    pausedCount: flowSummary.pausedCount,
    blockedCount: flowSummary.blockedCount,
    operationalBrakeCount: flowSummary.operationalBrakeCount,
    overdueBlockedCount: flowSummary.overdueBlockedCount,
    tasks: normalizedTasks,
  }

  // ==========================================================================
  // KPI 2 — LISTO PARA ENTREGAR Y ESTADO DEL TRABAJO (9 ESTADOS CLICKUP REALES)
  // ==========================================================================
  const readyBucketTasks = normalizedTasks.filter((t) => t.statusInfo.workGroupKey === 'ready')
  const workingBucketTasks = normalizedTasks.filter((t) => t.statusInfo.workGroupKey === 'working')
  const todoBucketTasks = normalizedTasks.filter((t) => t.statusInfo.workGroupKey === 'todo')
  const stoppedBucketTasks = normalizedTasks.filter((t) => t.statusInfo.workGroupKey === 'stopped')

  const pctOfTotal = (count) => (totalTasks > 0 ? round1((count / totalTasks) * 100) : 0)

  // Desglose completo de los 9 Estados Reales de ClickUp
  const statusItems = OFFICIAL_CLICKUP_STATUS_DEFS.map((def) => {
    const matchingTasks = normalizedTasks.filter((t) => t.statusInfo.canonical === def.key)
    return {
      ...def,
      count: matchingTasks.length,
      pct: pctOfTotal(matchingTasks.length),
      tasks: matchingTasks,
    }
  })

  const prApprovedBucketTasks = normalizedTasks.filter((t) => t.statusInfo.isPrApproved)

  const statusGroups = [
    {
      key: 'ready',
      label: 'QA / Aprobado',
      shortLabel: 'QA / Aprob.',
      detailHint: 'Aprobado · Listo para QA · En QA',
      colorHex: '#A3E635',
      count: readyBucketTasks.length,
      pct: pctOfTotal(readyBucketTasks.length),
      tasks: readyBucketTasks,
    },
    {
      key: 'working',
      label: 'En Desarrollo / PR',
      shortLabel: 'Des. / Rev. / PR',
      detailHint: 'En Progreso · En Revisión · PR Aprob.',
      colorHex: '#00E5FF',
      count: workingBucketTasks.length,
      pct: pctOfTotal(workingBucketTasks.length),
      tasks: workingBucketTasks,
    },
    {
      key: 'todo',
      label: 'Por empezar',
      shortLabel: 'Por empezar',
      detailHint: 'Por Hacer',
      colorHex: '#94A3B8',
      count: todoBucketTasks.length,
      pct: pctOfTotal(todoBucketTasks.length),
      tasks: todoBucketTasks,
    },
    {
      key: 'stopped',
      label: 'Frenado / Devuelto',
      shortLabel: 'Frenado/Dev.',
      detailHint: 'Bloqueado · Pausado · Rechazado',
      colorHex: '#FF4D6D',
      count: stoppedBucketTasks.length,
      pct: pctOfTotal(stoppedBucketTasks.length),
      tasks: stoppedBucketTasks,
    },
  ]

  const kpi2ReadyAndWorkState = {
    readyCount: readyBucketTasks.length,
    readyPct: pctOfTotal(readyBucketTasks.length),
    approvedOnlyCount: approvedTasks.length,
    qaOnlyCount: readyBucketTasks.length - approvedTasks.length,
    prApprovedCount: prApprovedBucketTasks.length,
    qaAndPrReadyCount: readyBucketTasks.length - approvedTasks.length,
    totalCount: totalTasks,
    statuses: statusItems,
    groups: statusGroups,
    readyTasks: readyBucketTasks,
    qaOnlyTasks: readyBucketTasks.filter((t) => !t.statusInfo.isApproved),
    prApprovedTasks: prApprovedBucketTasks,
    qaAndPrTasks: readyBucketTasks.filter((t) => !t.statusInfo.isApproved),
    allTasks: normalizedTasks,
  }

  // ==========================================================================
  // KPI 3 — ¿EN QUÉ SE TRABAJA? (Nomenclatura Agile Estándar — Cantidad y %)
  // ==========================================================================
  const featuresTasks = normalizedTasks.filter((t) => t.typeKey === 'features')
  const milestonesTasks = normalizedTasks.filter((t) => t.typeKey === 'milestones')
  const techTasks = normalizedTasks.filter((t) => t.typeKey === 'tasks')
  const bugsTasks = normalizedTasks.filter((t) => t.typeKey === 'bugs')

  const kpi3WorkTypes = {
    totalCount: totalTasks,
    pills: [
      {
        key: 'features',
        label: 'Historia de Usuario',
        colorSlot: 'primary',
        borderHex: '#00E5FF',
        glowRgba: 'rgba(0, 229, 255, 0.24)',
        count: featuresTasks.length,
        pct: pctOfTotal(featuresTasks.length),
        tasks: featuresTasks,
      },
      {
        key: 'milestones',
        label: 'Épica / Hito',
        colorSlot: 'success',
        borderHex: '#A3E635',
        glowRgba: 'rgba(163, 230, 53, 0.24)',
        count: milestonesTasks.length,
        pct: pctOfTotal(milestonesTasks.length),
        tasks: milestonesTasks,
      },
      {
        key: 'tasks',
        label: 'Tarea Técnica',
        colorSlot: 'secondary',
        borderHex: '#38BDF8',
        glowRgba: 'rgba(56, 189, 248, 0.24)',
        count: techTasks.length,
        pct: pctOfTotal(techTasks.length),
        tasks: techTasks,
      },
      {
        key: 'bugs',
        label: 'Bug / Error',
        colorSlot: 'danger',
        borderHex: '#FF4D6D',
        glowRgba: 'rgba(255, 77, 109, 0.24)',
        count: bugsTasks.length,
        pct: pctOfTotal(bugsTasks.length),
        tasks: bugsTasks,
      },
    ],
  }

  // ==========================================================================
  // KPI 4 — FRENOS Y URGENCIAS (% y Cantidad | En App Web: Horas Invertidas)
  // ==========================================================================
  const blockedOrRejectedTasks = normalizedTasks.filter((t) => t.statusInfo.isBlockedOrRejected)
  const pausedOnlyTasks = normalizedTasks.filter((t) => t.statusInfo.canonical === 'pausado')
  const criticalPriorityTasks = normalizedTasks.filter((t) => t.priority.isCritical)

  const totalMinutesLogged = normalizedTasks.reduce((acc, t) => acc + t.timeLoggedMinutes, 0)
  const readyMinutesLogged = readyBucketTasks.reduce((acc, t) => acc + t.timeLoggedMinutes, 0)
  const avgMinutesPerTask = totalTasks > 0 ? totalMinutesLogged / totalTasks : 0
  const readyHoursPct =
    totalMinutesLogged > 0 ? round1((readyMinutesLogged / totalMinutesLogged) * 100) : 0

  const frictionAndUrgentSet = new Set([
    ...stoppedBucketTasks,
    ...criticalPriorityTasks,
  ])

  const kpi4BrakesAndHours = {
    isTimeLoggedMode,
    stoppedCount: stoppedBucketTasks.length,
    stoppedPct: pctOfTotal(stoppedBucketTasks.length),
    blockedOrRejectedCount: blockedOrRejectedTasks.length,
    pausedCount: pausedOnlyTasks.length,
    blockedCount: flowSummary.blockedCount,
    operationalBrakeCount: flowSummary.operationalBrakeCount,
    overdueBlockedCount: flowSummary.overdueBlockedCount,
    criticalPriorityCount: criticalPriorityTasks.length,
    stoppedTasks: stoppedBucketTasks,
    criticalTasks: criticalPriorityTasks,
    combinedAlertTasks: Array.from(frictionAndUrgentSet),
    // Modo App Web (Time Logged)
    totalMinutesLogged,
    totalHoursFormatted: formatMinutesAsHoursMinutes(totalMinutesLogged),
    avgHoursPerTaskFormatted: formatMinutesAsHoursMinutes(avgMinutesPerTask),
    readyHoursFormatted: formatMinutesAsHoursMinutes(readyMinutesLogged),
    readyHoursPct,
    tasksWithHours: normalizedTasks.filter((t) => t.timeLoggedMinutes > 0),
  }

  // ==========================================================================
  // KPI 5 — TIEMPOS DE ESPERA Y DIFICULTAD (Días, Cantidad y %)
  // ==========================================================================
  const COMPLEXITY_LEVELS = ['Alta', 'Media', 'Baja', 'Sin estimar']

  const stageDefs = [
    { key: 'en_revision', label: 'En Revisión', shortLabel: 'En Revisión' },
    { key: 'pr_aprobado', label: 'PR Aprobado', shortLabel: 'PR Aprobado' },
    { key: 'listo_para_qa', label: 'Listo para QA', shortLabel: 'Listo QA' },
  ]

  const allBottleneckTasks = normalizedTasks.filter((t) => Boolean(t.statusInfo.bottleneckStage))
  const allValidWaitDays = allBottleneckTasks
    .map((t) => t.waitDays)
    .filter((d) => d !== null && Number.isFinite(d))

  const avgBottleneckWaitDays =
    allValidWaitDays.length > 0
      ? round1(allValidWaitDays.reduce((a, b) => a + b, 0) / allValidWaitDays.length)
      : 0

  const inReviewTasks = normalizedTasks.filter(
    (t) => t.statusInfo.bottleneckStage === 'en_revision'
  )
  const inReviewWithoutApprover = inReviewTasks.filter((t) => !t.hasMrApprover)
  const allTasksWithMrApprover = normalizedTasks.filter((t) => t.hasMrApprover)
  const mrApproverCoveredTasks = allBottleneckTasks.filter((t) => t.hasMrApprover)
  const isMrColumnEmptyInCsv = allTasksWithMrApprover.length === 0
  const mrCoverageStatus = isMrColumnEmptyInCsv ? 'SIN_DATOS_CSV' : 'DISPONIBLE'
  const mrApproverCoveragePct = isMrColumnEmptyInCsv
    ? null
    : allBottleneckTasks.length > 0
      ? round1((mrApproverCoveredTasks.length / allBottleneckTasks.length) * 100)
      : round1((allTasksWithMrApprover.length / normalizedTasks.length) * 100)

  const bottleneckStages = stageDefs.map((sd) => {
    const stageTasks = normalizedTasks.filter((t) => t.statusInfo.bottleneckStage === sd.key)
    const stageWaitNums = stageTasks
      .map((t) => t.waitDays)
      .filter((d) => d !== null && Number.isFinite(d))
    const avgDays =
      stageWaitNums.length > 0
        ? round1(stageWaitNums.reduce((a, b) => a + b, 0) / stageWaitNums.length)
        : 0

    const byComplexity = {}
    for (const comp of COMPLEXITY_LEVELS) {
      const cellTasks = stageTasks.filter((t) => t.complexity === comp)
      const cellDays = cellTasks
        .map((t) => t.waitDays)
        .filter((d) => d !== null && Number.isFinite(d))
      byComplexity[comp] = {
        count: cellTasks.length,
        pctOfBottleneck:
          allBottleneckTasks.length > 0
            ? round1((cellTasks.length / allBottleneckTasks.length) * 100)
            : 0,
        avgDays:
          cellDays.length > 0
            ? round1(cellDays.reduce((a, b) => a + b, 0) / cellDays.length)
            : 0,
        tasks: cellTasks,
      }
    }

    return {
      ...sd,
      count: stageTasks.length,
      pctOfSprint: pctOfTotal(stageTasks.length),
      pctOfBottleneck:
        allBottleneckTasks.length > 0
          ? round1((stageTasks.length / allBottleneckTasks.length) * 100)
          : 0,
      avgDays,
      withoutApproverCount: sd.key === 'en_revision' ? inReviewWithoutApprover.length : 0,
      byComplexity,
      tasks: stageTasks,
    }
  })

  const sprintByComplexity = COMPLEXITY_LEVELS.map((comp) => {
    const compTasks = normalizedTasks.filter((t) => t.complexity === comp)
    const waitSubset = compTasks.filter((t) => Boolean(t.statusInfo.bottleneckStage))
    const waitNums = waitSubset
      .map((t) => t.waitDays)
      .filter((d) => d !== null && Number.isFinite(d))
    return {
      complexity: comp,
      totalCount: compTasks.length,
      pctOfSprint: pctOfTotal(compTasks.length),
      waitingCount: waitSubset.length,
      avgWaitDays:
        waitNums.length > 0
          ? round1(waitNums.reduce((a, b) => a + b, 0) / waitNums.length)
          : 0,
      tasks: compTasks,
    }
  })

  const complexityDataMissing = normalizedTasks.every((t) => t.complexity === 'Sin estimar')

  const kpi5WaitingAndDifficulty = {
    cutoffFormatted,
    avgWaitDays: avgBottleneckWaitDays,
    totalWaitingCount: allBottleneckTasks.length,
    waitingPctOfSprint: pctOfTotal(allBottleneckTasks.length),
    inReviewWithoutApproverCount: inReviewWithoutApprover.length,
    mrCoverageStatus,
    mrCoveragePercent: mrApproverCoveragePct,
    missingMrCount: isMrColumnEmptyInCsv
      ? normalizedTasks.length
      : normalizedTasks.length - allTasksWithMrApprover.length,
    mrApproverCoveragePct,
    complexityDataMissing,
    stages: bottleneckStages,
    complexityLevels: COMPLEXITY_LEVELS,
    sprintByComplexity,
    waitingTasks: allBottleneckTasks,
    allTasks: normalizedTasks,
  }

  // ==========================================================================
  // KPI 6 — RITMO POR PERSONA (%, Cantidad, Días y Horas en App Web)
  // ==========================================================================
  const devMap = new Map()
  const unassignedTasks = []

  for (const task of normalizedTasks) {
    if (task.assignees.isUnassigned) {
      unassignedTasks.push(task)
      continue
    }

    // Si hay co-asignación, se acredita la participación a cada dev sin alterar totales del Sprint
    const shareDivisor = Math.max(1, task.assignees.all.length)
    for (const devName of task.assignees.all) {
      const normKey = devName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
      if (!devMap.has(normKey)) {
        devMap.set(normKey, {
          key: normKey,
          name: devName,
          initials: devName
            .split(' ')
            .filter(Boolean)
            .slice(0, 2)
            .map((w) => w[0].toUpperCase())
            .join(''),
          tasks: [],
          totalMinutes: 0,
        })
      }
      const bucket = devMap.get(normKey)
      bucket.tasks.push(task)
      bucket.totalMinutes += task.timeLoggedMinutes / shareDivisor
    }
  }

  // Si una Épica/Tarea padre sin asignar tiene horas en App Web y sus subtareas hijas asignadas tienen 0h,
  // consolidar esas horas hacia los responsables de sus subtareas hijas sin doble conteo.
  if (isTimeLoggedMode) {
    for (const parentTask of unassignedTasks) {
      if (parentTask.timeLoggedMinutes > 0 && parentTask.taskId && parentTask.taskId !== '—') {
        const assignedChildren = normalizedTasks.filter(
          (t) => t.parentId === parentTask.taskId && !t.assignees.isUnassigned
        )
        const childrenOwnMinutes = assignedChildren.reduce((acc, c) => acc + c.timeLoggedMinutes, 0)
        if (assignedChildren.length > 0 && childrenOwnMinutes === 0) {
          const perChildMinutes = parentTask.timeLoggedMinutes / assignedChildren.length
          for (const child of assignedChildren) {
            const shareDiv = Math.max(1, child.assignees.all.length)
            for (const devName of child.assignees.all) {
              const normKey = devName
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLowerCase()
              const bucket = devMap.get(normKey)
              if (bucket) {
                bucket.totalMinutes += perChildMinutes / shareDiv
              }
            }
          }
        }
      }
    }
  }

  const developers = Array.from(devMap.values())
    .map((dev) => {
      const count = dev.tasks.length
      const progressSum = dev.tasks.reduce((acc, t) => acc + t.progressPct, 0)
      const avgPct = count > 0 ? Math.round(progressSum / count) : 0
      const approvedCnt = dev.tasks.filter((t) => t.statusInfo.isApproved).length
      const readyCnt = dev.tasks.filter((t) => t.statusInfo.isFinalStretch).length
      const inCourseCnt = count - approvedCnt

      const buildNums = dev.tasks
        .map((t) => t.buildDays)
        .filter((d) => d !== null && Number.isFinite(d))
      const avgBuildDays =
        buildNums.length > 0
          ? round1(buildNums.reduce((a, b) => a + b, 0) / buildNums.length)
          : null

      return {
        key: dev.key,
        name: dev.name,
        initials: dev.initials || 'DV',
        totalTasks: count,
        progressPct: avgPct,
        approvedCount: approvedCnt,
        readyCount: readyCnt,
        inCourseCount: inCourseCnt,
        avgBuildDays,
        totalMinutes: dev.totalMinutes,
        formattedHours: formatMinutesAsHoursMinutes(dev.totalMinutes),
        tasks: dev.tasks,
      }
    })
    .sort((a, b) => b.totalTasks - a.totalTasks || b.progressPct - a.progressPct || a.name.localeCompare(b.name, 'es'))

  const kpi6DeveloperPace = {
    developers,
    unassignedCount: unassignedTasks.length,
    unassignedPct: pctOfTotal(unassignedTasks.length),
    unassignedTasks,
    isTimeLoggedMode,
  }

  // ==========================================================================
  // KPI 7 — ERRORES Y QUIÉN LOS RESUELVE (Task Type = Error — Cantidad y %)
  // ==========================================================================
  const totalBugs = bugsTasks.length
  const resolvedBugs = bugsTasks.filter((b) => b.statusInfo.isFinalStretch)
  const openBugs = bugsTasks.filter((b) => !b.statusInfo.isFinalStretch)
  const crossSupportBugs = bugsTasks.filter((b) => b.isCrossSupport)
  const unassignedBugs = bugsTasks.filter((b) => b.assignees.isUnassigned)

  // Agrupación de bugs por Desarrollador (quién los tomó)
  const bugByDevMap = new Map()
  for (const bug of bugsTasks) {
    const owners = bug.assignees.isUnassigned ? ['Sin responsable'] : bug.assignees.all
    for (const owner of owners) {
      if (!bugByDevMap.has(owner)) {
        bugByDevMap.set(owner, {
          name: owner,
          isUnassigned: bug.assignees.isUnassigned,
          total: 0,
          resolved: 0,
          open: 0,
          crossSupport: 0,
          tasks: [],
        })
      }
      const entry = bugByDevMap.get(owner)
      entry.total += 1
      if (bug.statusInfo.isFinalStretch) {
        entry.resolved += 1
      } else {
        entry.open += 1
      }
      if (bug.isCrossSupport) entry.crossSupport += 1
      entry.tasks.push(bug)
    }
  }

  const bugsByDeveloper = Array.from(bugByDevMap.values())
    .map((entry) => ({
      ...entry,
      pctOfBugs: totalBugs > 0 ? round1((entry.total / totalBugs) * 100) : 0,
      resolvedPctOfBugs: totalBugs > 0 ? round1((entry.resolved / totalBugs) * 100) : 0,
      openPctOfBugs: totalBugs > 0 ? round1((entry.open / totalBugs) * 100) : 0,
    }))
    .sort((a, b) => {
      if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1
      return b.total - a.total || a.name.localeCompare(b.name, 'es')
    })

  // Agrupación de bugs por Módulo / Origen
  const bugByModuleMap = new Map()
  for (const bug of bugsTasks) {
    const mod = bug.affectedModule || 'General'
    if (!bugByModuleMap.has(mod)) {
      bugByModuleMap.set(mod, { module: mod, count: 0, tasks: [] })
    }
    const mEntry = bugByModuleMap.get(mod)
    mEntry.count += 1
    mEntry.tasks.push(bug)
  }

  const bugsByModule = Array.from(bugByModuleMap.values())
    .map((m) => ({
      ...m,
      pct: totalBugs > 0 ? round1((m.count / totalBugs) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count || a.module.localeCompare(b.module, 'es'))

  // Agrupación por Creador / Reportador ('Created By' si existe)
  const bugReportersMap = new Map()
  for (const bug of bugsTasks) {
    if (bug.createdBy.hasUser) {
      const rep = bug.createdBy.primary
      bugReportersMap.set(rep, (bugReportersMap.get(rep) || 0) + 1)
    }
  }
  const bugsByReporter = Array.from(bugReportersMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)

  const kpi7BugsAndResolution = {
    totalBugs,
    bugsPctOfSprint: pctOfTotal(totalBugs),
    resolvedCount: resolvedBugs.length,
    resolvedPct: totalBugs > 0 ? round1((resolvedBugs.length / totalBugs) * 100) : 0,
    openCount: openBugs.length,
    openPct: totalBugs > 0 ? round1((openBugs.length / totalBugs) * 100) : 0,
    crossSupportCount: crossSupportBugs.length,
    unassignedBugsCount: unassignedBugs.length,
    byDeveloper: bugsByDeveloper,
    byModule: bugsByModule,
    byReporter: bugsByReporter,
    bugsTasks,
    crossSupportTasks: crossSupportBugs,
  }

  return {
    totalTasks,
    isTimeLoggedMode,
    cutoffFormatted,
    normalizedTasks,
    kpi1GeneralProgress,
    kpi2ReadyAndWorkState,
    kpi3WorkTypes,
    kpi4BrakesAndHours,
    kpi5WaitingAndDifficulty,
    kpi6DeveloperPace,
    kpi7BugsAndResolution,
  }
}
