/**
 * ============================================================================
 * Política de Dominio: dateResolutionPolicy.js
 * Capa: Domain / Schema
 * Descripción:
 *   Motor determinista en JavaScript puro (cero librerías externas) para el
 *   parseo de fechas de ClickUp, cascada de resolución de cierre técnico,
 *   cálculo validado de diferencias en días y conversión exacta de duraciones
 *   `Time Logged` (`'31h 34m'`) para el Squad `'App Web'`.
 *
 *   Reglas Inquebrantables de Dominio:
 *   1. `parseClickUpDate(rawDate)`:
 *      Limpia sufijos ordinales en inglés (`1st`, `2nd`, `3rd`, `13th`, `22nd`)
 *      y latinos (`º`, `°`), soportando fechas verbales nativas de ClickUp
 *      (ej. `"Friday, November 13th 2026"` o con reloj `am/pm` y offset `-04:00`),
 *      ISO 8601 (`"YYYY-MM-DD"`), formato con barras (`"DD/MM/YYYY"` / `"MM/DD/YYYY"`)
 *      y timestamps epoch numéricos válidos.
 *   2. Cascada de cierre efectivo (`resolveEffectiveEndDate(row)`):
 *      - Prioridad 1: `'Fecha de Fin (DES) (date)'`
 *      - Fallback 2:  `'Date Done'`
 *      - Fallback 3:  `'Date Updated'`
 *      - PROHIBIDO consultar `'Due Date'` en cualquier eslabón de la cascada.
 *   3. Inicio operativo (`resolveStartDate(row)`) y rango válido (`calculateDiffInDays`):
 *      - Prioriza `'Start Date'` (con respaldo en `'Date Started'` / `'Date Created'`).
 *      - Devuelve `null` si alguna fecha es inválida o si `endDate < startDate`
 *        (jamás emite ceros falsos ante datos ausentes o invertidos).
 *   4. Conversión exacta de horas para App Web (`parseClickUpDurationToMinutes`):
 *      - Transforma cadenas como `'31h 34m'`, `'2h 15m 30s'`, `'01:45'` o
 *        milisegundos numéricos de ClickUp en minutos y horas exactas.
 * ============================================================================
 */

import { EXCLUDED_DOMAIN_COLUMNS } from './clickupSchemaConstants.js'

const MS_PER_MINUTE = 60 * 1000
const MS_PER_HOUR = 60 * MS_PER_MINUTE
const MS_PER_DAY = 24 * MS_PER_HOUR

/** Límites válidos para epochs numéricos (2000-01-01 a 2100-01-01) */
const MIN_EPOCH_SECONDS = 946_684_800
const MAX_EPOCH_SECONDS = 4_102_444_800
const MIN_EPOCH_MS = MIN_EPOCH_SECONDS * 1000
const MAX_EPOCH_MS = MAX_EPOCH_SECONDS * 1000

/**
 * Mapa inmutable de nombres y abreviaturas de meses (inglés y español) -> índice `0..11`.
 */
const MONTH_NAME_TO_INDEX = Object.freeze({
  // Inglés
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
  // Español
  enero: 0,
  ene: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  abr: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  ago: 7,
  septiembre: 8,
  setiembre: 8,
  set: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
  dic: 11,
})

/**
 * Día de la semana opcional al inicio de cadenas verbales exportadas por ClickUp.
 * Ejemplo: `"Friday, "` | `"Saturday, "` | `"Thu, "` | `"viernes, "`
 */
const LEADING_WEEKDAY_REGEX =
  /^(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo|lun|mar|mie|mié|jue|vie|sab|sáb|dom)\.?,?\s+)/i

/**
 * Formato verbal Mes-Día-Año nativo de ClickUp:
 * Ej: `"November 13 2026"` | `"October 3 2026, 10:33:59 am -04:00"`
 */
const VERBOSE_MONTH_FIRST_REGEX =
  /^([a-záéíóú]+)\.?\s+(\d{1,2})(?:st|nd|rd|th|º|°)?,?\s+(\d{4})(?:,?\s+(.+))?$/i

/**
 * Formato verbal Día-Mes-Año alternativo:
 * Ej: `"13 November 2026"` | `"3 de octubre de 2026, 10:33:59 am -04:00"`
 */
const VERBOSE_DAY_FIRST_REGEX =
  /^(\d{1,2})(?:st|nd|rd|th|º|°)?\s+(?:de\s+)?([a-záéíóú]+)\.?,?\s+(?:de\s+|del\s+)?(\d{4})(?:,?\s+(.+))?$/i

/**
 * Segmento horario y zona horaria opcional al final de una cadena verbal de ClickUp.
 */
const TIME_AND_OFFSET_TAIL_REGEX =
  /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?\s*(a\.?m\.?|p\.?m\.?)?(?:\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2}))?$/i

/** Formato ISO estricto de solo día: `"YYYY-MM-DD"` */
const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/

/** Formato con barras (con hora opcional): `"DD/MM/YYYY"` o `"MM/DD/YYYY"` */
const SLASH_DATE_REGEX =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/

/** Formato ISO 8601 completo con componente horario: `"YYYY-MM-DDTHH:mm..."` */
const ISO_DATETIME_REGEX = /^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/

/** Tokens textuales vacíos o nulos habituales en exportaciones CSV */
const NULL_LIKE_STRINGS = new Set([
  '',
  '-',
  '—',
  '–',
  '[]',
  '{}',
  'null',
  'none',
  'n/a',
  'na',
  'nan',
  'undefined',
])

/**
 * Limpia sufijos ordinales en inglés (`st`, `nd`, `rd`, `th`) y ordinales latinos (`º`, `°`)
 * en cadenas de fecha exportadas desde ClickUp.
 *
 * Ejemplo:
 *   `"Friday, November 13th 2026"` -> `"Friday, November 13 2026"`
 *   `"Oct 1st, 2026"` -> `"Oct 1, 2026"`
 *
 * @param {unknown} rawDateStr - Valor crudo de fecha
 * @returns {string} Cadena limpia sin sufijos ordinales
 */
export function stripOrdinalDateSuffixes(rawDateStr) {
  if (rawDateStr === null || rawDateStr === undefined) return ''
  return String(rawDateStr)
    .replace(/\b(\d{1,2})(?:st|nd|rd|th|º|°)\b/gi, '$1')
    .trim()
}

/**
 * Verifica que una tripleta `(year, monthIndex, day)` forme una fecha gregoriana real
 * (rechazando fechas inexistentes como 30 de febrero o 31 de noviembre).
 *
 * @param {number} year - Año de 4 dígitos
 * @param {number} monthIndex - Índice de mes (`0 = Enero` .. `11 = Diciembre`)
 * @param {number} day - Día del mes (`1..31`)
 * @returns {boolean} `true` si la fecha existe en el calendario
 */
function isValidCalendarTriplet(year, monthIndex, day) {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(monthIndex) ||
    !Number.isInteger(day) ||
    year < 1970 ||
    year > 2100 ||
    monthIndex < 0 ||
    monthIndex > 11 ||
    day < 1 ||
    day > 31
  ) {
    return false
  }

  const probe = new Date(Date.UTC(year, monthIndex, day))
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === monthIndex &&
    probe.getUTCDate() === day
  )
}

/**
 * Instancia una fecha calendario local a medianoche (`00:00:00.000`) evitando desfases
 * de `-1` día en husos horarios negativos (`-04:00`).
 *
 * @param {number} year
 * @param {number} monthIndex
 * @param {number} day
 * @returns {Date|null}
 */
function buildLocalCalendarDate(year, monthIndex, day) {
  if (!isValidCalendarTriplet(year, monthIndex, day)) {
    return null
  }
  const localDate = new Date(year, monthIndex, day, 0, 0, 0, 0)
  return Number.isNaN(localDate.getTime()) ? null : localDate
}

/**
 * Convierte un token de desplazamiento horario (`Z`, `UTC`, `-04:00`, `+0200`) a minutos con signo.
 *
 * @param {string} rawTz - Cadena del offset horario
 * @returns {number|null} Minutos respecto a UTC o `null` si el formato es inválido
 */
function parseTimezoneOffsetMinutes(rawTz) {
  const upper = String(rawTz || '').trim().toUpperCase()
  if (upper === 'Z' || upper === 'UTC' || upper === 'GMT') {
    return 0
  }

  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(upper)
  if (!match) return null

  const sign = match[1] === '-' ? -1 : 1
  const hours = Number.parseInt(match[2], 10)
  const minutes = Number.parseInt(match[3], 10)

  if (hours > 14 || minutes > 59) {
    return null
  }

  return sign * (hours * 60 + minutes)
}

/**
 * Construye el objeto `Date` a partir de componentes verbales extraídos de ClickUp.
 *
 * @param {number} year
 * @param {number} monthIndex
 * @param {number} day
 * @param {string|undefined} timeAndOffsetTail
 * @returns {Date|null}
 */
function buildDateFromVerboseComponents(year, monthIndex, day, timeAndOffsetTail) {
  if (!isValidCalendarTriplet(year, monthIndex, day)) {
    return null
  }

  if (!timeAndOffsetTail || !timeAndOffsetTail.trim()) {
    return buildLocalCalendarDate(year, monthIndex, day)
  }

  const tailMatch = TIME_AND_OFFSET_TAIL_REGEX.exec(timeAndOffsetTail.trim())
  if (!tailMatch) {
    return null
  }

  const rawHour = Number.parseInt(tailMatch[1], 10)
  const minute = Number.parseInt(tailMatch[2], 10)
  const second = tailMatch[3] !== undefined ? Number.parseInt(tailMatch[3], 10) : 0
  const millis =
    tailMatch[4] !== undefined
      ? Number.parseInt(tailMatch[4].padEnd(3, '0'), 10)
      : 0
  const meridiemRaw = tailMatch[5] ? tailMatch[5].replace(/\./g, '').toLowerCase() : null
  const tzRaw = tailMatch[6] || null

  if (minute < 0 || minute > 59 || second < 0 || second > 59 || millis < 0 || millis > 999) {
    return null
  }

  let hour24 = rawHour
  if (meridiemRaw) {
    if (rawHour < 1 || rawHour > 12) return null
    if (meridiemRaw === 'am') {
      hour24 = rawHour === 12 ? 0 : rawHour
    } else if (meridiemRaw === 'pm') {
      hour24 = rawHour === 12 ? 12 : rawHour + 12
    } else {
      return null
    }
  } else if (rawHour < 0 || rawHour > 23) {
    return null
  }

  if (tzRaw) {
    const offsetMinutes = parseTimezoneOffsetMinutes(tzRaw)
    if (offsetMinutes === null) return null

    const utcEpochMs =
      Date.UTC(year, monthIndex, day, hour24, minute, second, millis) -
      offsetMinutes * MS_PER_MINUTE
    const exactDate = new Date(utcEpochMs)
    return Number.isNaN(exactDate.getTime()) ? null : exactDate
  }

  const localDateTime = new Date(year, monthIndex, day, hour24, minute, second, millis)
  return Number.isNaN(localDateTime.getTime()) ? null : localDateTime
}

/**
 * Parsea cadenas verbales exportadas por ClickUp en inglés o español tras limpiar
 * días de semana y sufijos ordinales.
 *
 * @param {string} trimmed - Cadena pre-sanitizada
 * @returns {Date|null}
 */
function parseVerboseClickUpString(trimmed) {
  const withoutWeekday = trimmed.replace(LEADING_WEEKDAY_REGEX, '').trim()

  const monthFirst = VERBOSE_MONTH_FIRST_REGEX.exec(withoutWeekday)
  if (monthFirst) {
    const monthIndex = MONTH_NAME_TO_INDEX[monthFirst[1].toLowerCase()]
    if (monthIndex !== undefined) {
      const day = Number.parseInt(monthFirst[2], 10)
      const year = Number.parseInt(monthFirst[3], 10)
      return buildDateFromVerboseComponents(year, monthIndex, day, monthFirst[4])
    }
  }

  const dayFirst = VERBOSE_DAY_FIRST_REGEX.exec(withoutWeekday)
  if (dayFirst) {
    const monthIndex = MONTH_NAME_TO_INDEX[dayFirst[2].toLowerCase()]
    if (monthIndex !== undefined) {
      const day = Number.parseInt(dayFirst[1], 10)
      const year = Number.parseInt(dayFirst[3], 10)
      return buildDateFromVerboseComponents(year, monthIndex, day, dayFirst[4])
    }
  }

  return null
}

/**
 * Parsea de manera determinista cualquier formato de fecha exportado por ClickUp,
 * limpiando automáticamente sufijos ordinales en inglés (`st`, `nd`, `rd`, `th`,
 * ej. `"Friday, November 13th 2026"`).
 *
 * @param {string|number|Date|null|undefined} rawDate - Valor crudo de fecha
 * @returns {Date|null} Instancia `Date` válida o `null` si está vacío o es inválido
 */
export function parseClickUpDate(rawDate) {
  if (rawDate === null || rawDate === undefined || rawDate === '') {
    return null
  }

  if (rawDate instanceof Date) {
    return Number.isNaN(rawDate.getTime()) ? null : new Date(rawDate.getTime())
  }

  if (typeof rawDate === 'boolean' || typeof rawDate === 'object') {
    return null
  }

  // 1. Timestamps epoch numéricos en segundos (10 dígitos) o milisegundos (13 dígitos)
  if (
    typeof rawDate === 'number' ||
    (typeof rawDate === 'string' && /^\d+$/.test(rawDate.trim()))
  ) {
    const num = Number(rawDate)
    if (!Number.isFinite(num) || num <= 0) return null

    if (num >= MIN_EPOCH_SECONDS && num <= MAX_EPOCH_SECONDS) {
      return new Date(num * 1000)
    }
    if (num >= MIN_EPOCH_MS && num <= MAX_EPOCH_MS) {
      return new Date(num)
    }
    return null
  }

  if (typeof rawDate !== 'string') {
    return null
  }

  const trimmed = stripOrdinalDateSuffixes(rawDate)
  if (!trimmed || NULL_LIKE_STRINGS.has(trimmed.toLowerCase())) {
    return null
  }

  // 2. Formato verbal nativo de ClickUp ("Friday, November 13th 2026", etc.)
  const verboseParsed = parseVerboseClickUpString(trimmed)
  if (verboseParsed) {
    return verboseParsed
  }

  // 3. Formato ISO de solo fecha ("YYYY-MM-DD")
  const isoDayMatch = ISO_DATE_ONLY_REGEX.exec(trimmed)
  if (isoDayMatch) {
    const year = Number.parseInt(isoDayMatch[1], 10)
    const monthIndex = Number.parseInt(isoDayMatch[2], 10) - 1
    const day = Number.parseInt(isoDayMatch[3], 10)
    return buildLocalCalendarDate(year, monthIndex, day)
  }

  // 4. Formato con barras ("DD/MM/YYYY" o autodetección "MM/DD/YYYY" si el segundo bloque > 12)
  const slashMatch = SLASH_DATE_REGEX.exec(trimmed)
  if (slashMatch) {
    const firstNum = Number.parseInt(slashMatch[1], 10)
    const secondNum = Number.parseInt(slashMatch[2], 10)
    const year = Number.parseInt(slashMatch[3], 10)
    const isUsMonthDay = firstNum >= 1 && firstNum <= 12 && secondNum > 12
    const day = isUsMonthDay ? secondNum : firstNum
    const monthIndex = (isUsMonthDay ? firstNum : secondNum) - 1

    if (!isValidCalendarTriplet(year, monthIndex, day)) {
      return null
    }
    if (slashMatch[4] !== undefined) {
      const hh = Number.parseInt(slashMatch[4], 10)
      const mm = Number.parseInt(slashMatch[5], 10)
      const ss = slashMatch[6] !== undefined ? Number.parseInt(slashMatch[6], 10) : 0
      if (hh > 23 || mm > 59 || ss > 59) return null
      return new Date(year, monthIndex, day, hh, mm, ss, 0)
    }
    return buildLocalCalendarDate(year, monthIndex, day)
  }

  // 5. Formato ISO 8601 completo con componente horario ("2026-11-13T14:33:59.000Z")
  if (ISO_DATETIME_REGEX.test(trimmed)) {
    const isoParsed = new Date(trimmed)
    return Number.isNaN(isoParsed.getTime()) ? null : isoParsed
  }

  return null
}

/**
 * Resuelve exclusivamente la fecha explícita de inicio de construcción (`'Start Date'`).
 * REGLA ESTRICTA DE PARIDAD:
 *   Jamás usa `'Date Created'` ni `'Date Started'` como reemplazo cuando `'Start Date'` viene vacía.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {Date|null} Fecha explícita de inicio o `null`
 */
export function resolveExplicitStartDate(row) {
  if (!row || typeof row !== 'object') {
    return null
  }

  const startDate =
    row['Start Date'] ?? row['start_date'] ?? row['Start Date Text']
  return parseClickUpDate(startDate)
}

/**
 * Resuelve exclusivamente la fecha explícita de cierre técnico de desarrollo (`'Fecha de Fin (DES)'`).
 * REGLA ESTRICTA DE PARIDAD:
 *   Jamás usa `'Date Done'`, `'Date Closed'`, `'Date Updated'` ni `'Due Date'` como reemplazo.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {Date|null} Fecha explícita de `'Fecha de Fin (DES)'` o `null`
 */
export function resolveExplicitDevEndDate(row) {
  if (!row || typeof row !== 'object') {
    return null
  }

  const desEndDate =
    row['Fecha de Fin (DES) (date)'] ??
    row['Fecha de Fin (DES)'] ??
    row['fecha_de_fin_des']
  return parseClickUpDate(desEndDate)
}

/**
 * Calcula los días reales de construcción usando EXCLUSIVAMENTE `'Start Date'` explícita
 * + `'Fecha de Fin (DES)'` explícita, normalizados a día calendario para garantizar
 * paridad exacta (`Δ 0`) entre `'SOLO COLUMNAS VISIBLES'` y `'TODAS LAS COLUMNAS'`.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {number|null} Días de construcción (`>= 0`) o `null` si falta alguna de las dos fechas o `devEnd < start`
 */
export function calculateConstructionDays(row) {
  const start = resolveExplicitStartDate(row)
  const devEnd = resolveExplicitDevEndDate(row)
  if (!start || !devEnd) {
    return null
  }

  const startUtcDayMs = Date.UTC(
    start.getFullYear(),
    start.getMonth(),
    start.getDate()
  )
  const endUtcDayMs = Date.UTC(
    devEnd.getFullYear(),
    devEnd.getMonth(),
    devEnd.getDate()
  )

  if (endUtcDayMs < startUtcDayMs) {
    return null
  }

  return Math.round((endUtcDayMs - startUtcDayMs) / MS_PER_DAY)
}

/**
 * Resuelve la fecha de creación del registro en ClickUp (`'Date Created'`).
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {Date|null} Fecha de creación válida o `null`
 */
export function resolveCreatedDate(row) {
  if (!row || typeof row !== 'object') {
    return null
  }

  const dateCreated =
    row['Date Created'] ?? row['date_created'] ?? row['Date Created Text']
  return parseClickUpDate(dateCreated)
}

/**
 * Resuelve la fecha de inicio operativa de una tarea usando exclusivamente `'Start Date'` explícita.
 * Nunca usa `'Date Created'` como reemplazo cuando `'Start Date'` venga vacía.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {Date|null} Fecha de inicio válida o `null`
 */
export function resolveStartDate(row) {
  return resolveExplicitStartDate(row)
}

/**
 * Cascada oficial de resolución de fecha efectiva de cierre técnico (`resolveEffectiveEndDate`):
 *   1. Prioridad 1: `'Fecha de Fin (DES) (date)'` (cierre explícito de desarrollo).
 *   2. Fallback 2:  `'Date Done'` (marca automática de ClickUp en exportaciones completas).
 *   3. Fallback 3:  `'Date Updated'` (último respaldo cuando faltan las dos anteriores).
 *
 * REGLA ADMINISTRATIVA INQUEBRANTABLE:
 *   Jamás consulta `'Due Date'` (`EXCLUDED_DOMAIN_COLUMNS`).
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {Date|null} Fecha efectiva de cierre o `null` si ninguna está disponible
 */
export function resolveEffectiveEndDate(row) {
  if (!row || typeof row !== 'object') {
    return null
  }

  // 1. Prioridad máxima: 'Fecha de Fin (DES) (date)'
  const desEndDate =
    row['Fecha de Fin (DES) (date)'] ??
    row['Fecha de Fin (DES)'] ??
    row['fecha_de_fin_des']
  const parsedDesDate = parseClickUpDate(desEndDate)
  if (parsedDesDate) {
    return parsedDesDate
  }

  // 2. Fallback 1: 'Date Done'
  const dateDone = row['Date Done'] ?? row['date_done'] ?? row['Date Done Text']
  const parsedDateDone = parseClickUpDate(dateDone)
  if (parsedDateDone) {
    return parsedDateDone
  }

  // 3. Fallback 2: 'Date Updated' (NUNCA 'Due Date')
  const dateUpdated =
    row['Date Updated'] ?? row['date_updated'] ?? row['Date Updated Text']
  const parsedDateUpdated = parseClickUpDate(dateUpdated)
  if (parsedDateUpdated) {
    return parsedDateUpdated
  }

  return null
}

/**
 * Determina el ancla temporal reproducible de exportación del CSV (`max` sobre fechas
 * observadas en el lote, sin consultar jamás `'Due Date'`).
 *
 * @param {Array<Object>} rows - Conjunto de filas del CSV del Sprint
 * @returns {Date|null} Fecha ancla de exportación o `null`
 */
export function resolveDatasetExportAnchorDate(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return null
  }

  let maxUpdatedMs = -Infinity
  let maxFallbackMs = -Infinity

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue

    const updated = parseClickUpDate(
      row['Date Updated'] ?? row['date_updated'] ?? row['Date Updated Text']
    )
    if (updated) {
      const ms = updated.getTime()
      if (ms > maxUpdatedMs) maxUpdatedMs = ms
    }

    const desEnd = parseClickUpDate(
      row['Fecha de Fin (DES) (date)'] ?? row['Fecha de Fin (DES)']
    )
    if (desEnd && desEnd.getTime() > maxFallbackMs) {
      maxFallbackMs = desEnd.getTime()
    }

    const done = parseClickUpDate(
      row['Date Done'] ?? row['date_done'] ?? row['Date Done Text']
    )
    if (done && done.getTime() > maxFallbackMs) {
      maxFallbackMs = done.getTime()
    }

    const created = resolveCreatedDate(row)
    if (created && created.getTime() > maxFallbackMs) {
      maxFallbackMs = created.getTime()
    }
  }

  if (Number.isFinite(maxUpdatedMs)) {
    return new Date(maxUpdatedMs)
  }
  if (Number.isFinite(maxFallbackMs)) {
    return new Date(maxFallbackMs)
  }
  return null
}

/**
 * Calcula la diferencia en días calendario entre `startDate` y `endDate` validando
 * estrictamente que ambas fechas existan y conformen un rango cronológico válido (`endDate >= startDate`).
 *
 * Política contra ceros falsos:
 *   - Si falta alguna fecha o falla el parseo -> `null`.
 *   - Si `endDate < startDate` (rango invertido) -> `null`.
 *   - Devuelve `0` únicamente cuando ambas fechas son válidas y ocurren el mismo día.
 *
 * @param {Date|string|number|null|undefined} startDate - Fecha inicial
 * @param {Date|string|number|null|undefined} endDate - Fecha final
 * @param {Object} [options={}] - Configuración opcional de redondeo
 * @param {number|null} [options.precision=null] - Decimales (`null` = entero redondeado, `1` o `2` = decimales exactos)
 * @returns {number|null} Días transcurridos (`>= 0`) o `null` si el rango no es válido
 */
export function calculateDiffInDays(startDate, endDate, options = {}) {
  const start = parseClickUpDate(startDate)
  const end = parseClickUpDate(endDate)

  if (!start || !end) {
    return null
  }

  const startMs = start.getTime()
  const endMs = end.getTime()

  if (endMs < startMs) {
    return null
  }

  const rawDays = (endMs - startMs) / MS_PER_DAY
  const precision = options?.precision

  if (typeof precision === 'number' && Number.isInteger(precision) && precision >= 0) {
    const factor = 10 ** precision
    return Math.round(rawDays * factor) / factor
  }

  return Math.round(rawDays)
}

/**
 * Calcula la diferencia exacta en días con precisión decimal (por defecto 2 decimales).
 *
 * @param {Date|string|number|null|undefined} startDate - Fecha inicial
 * @param {Date|string|number|null|undefined} endDate - Fecha final
 * @param {number} [decimals=2] - Cantidad de decimales
 * @returns {number|null} Días fraccionarios (`>= 0`) o `null`
 */
export function calculateExactDiffInDays(startDate, endDate, decimals = 2) {
  return calculateDiffInDays(startDate, endDate, { precision: decimals })
}

/**
 * Convierte cadenas de duración de ClickUp (`'Time Logged'` / `'Time Logged Rolled Up'`)
 * como `'31h 34m'`, `'2h 15m 30s'`, `'45m'`, `'1d 3h'`, `'02:30'` o milisegundos
 * numéricos nativos de ClickUp en el total exacto de minutos (`>= 0`).
 *
 * Uso exclusivo para métricas horarias del Squad `'App Web'`.
 *
 * Ejemplos:
 *   - `parseClickUpDurationToMinutes('31h 34m')` -> `1894`
 *   - `parseClickUpDurationToMinutes('1h 30m')`  -> `90`
 *   - `parseClickUpDurationToMinutes(3600000)`   -> `60`
 *   - `parseClickUpDurationToMinutes('')`        -> `0`
 *
 * @param {unknown} rawTimeLogged - Valor crudo de `'Time Logged'` o `'Time Logged Rolled Up'`
 * @returns {number} Total de minutos exactos (`>= 0`)
 */
export function parseClickUpDurationToMinutes(rawTimeLogged) {
  if (rawTimeLogged === null || rawTimeLogged === undefined || rawTimeLogged === '') {
    return 0
  }

  // Exportación numérica nativa de ClickUp: valores >= 1000 vienen expresados en milisegundos
  if (typeof rawTimeLogged === 'number') {
    if (!Number.isFinite(rawTimeLogged) || rawTimeLogged <= 0) return 0
    return rawTimeLogged >= 1000 ? rawTimeLogged / 60000 : rawTimeLogged * 60
  }

  const cleaned = String(rawTimeLogged).replace(/[\[\]{}"']/g, '').trim()
  if (!cleaned) return 0

  const lower = cleaned.toLowerCase()
  if (
    NULL_LIKE_STRINGS.has(lower) ||
    lower === '0' ||
    lower === '0m' ||
    lower === '0h' ||
    lower === '0h 0m'
  ) {
    return 0
  }

  // 1. Cadena estrictamente numérica (milisegundos de ClickUp o horas decimales)
  if (/^\d+(?:\.\d+)?$/.test(lower)) {
    const num = Number(lower)
    if (!Number.isFinite(num) || num <= 0) return 0
    return num >= 1000 ? num / 60000 : num * 60
  }

  // 2. Formato reloj "HH:MM" o "HH:MM:SS"
  const clockMatch = /^(\d{1,4}):(\d{2})(?::(\d{2}))?$/.exec(lower)
  if (clockMatch) {
    const hours = Number.parseInt(clockMatch[1], 10)
    const minutes = Number.parseInt(clockMatch[2], 10)
    const seconds = clockMatch[3] ? Number.parseInt(clockMatch[3], 10) : 0
    return hours * 60 + minutes + seconds / 60
  }

  // 3. Expresiones con unidades de ClickUp ("31h 34m", "1d 4h 20m", "45 mins", "1,5h")
  let totalMinutes = 0
  let matchedAnyUnit = false
  const unitRegex =
    /(\d+(?:[.,]\d+)?)\s*(d(?:ays?|ias?|ías?)?|h(?:ours?|rs?|oras?)?|m(?:in(?:utes?|utos?|s)?)?|s(?:ec(?:onds?|s)?|eg(?:undos?)?)?)\b/gi

  let match
  while ((match = unitRegex.exec(lower)) !== null) {
    const value = Number.parseFloat(match[1].replace(',', '.'))
    if (!Number.isFinite(value) || value <= 0) continue
    matchedAnyUnit = true

    const unitInitial = match[2].charAt(0).toLowerCase()
    if (unitInitial === 'd') totalMinutes += value * 24 * 60
    else if (unitInitial === 'h') totalMinutes += value * 60
    else if (unitInitial === 'm') totalMinutes += value
    else if (unitInitial === 's') totalMinutes += value / 60
  }

  return matchedAnyUnit ? Math.round(totalMinutes * 100) / 100 : 0
}

/**
 * Convierte un valor de `'Time Logged'` a horas decimales exactas (ej. `'31h 30m'` -> `31.5`),
 * acompañado de su desglose entero `{ minutes, hoursDecimal, wholeHours, remainingMinutes, formatted }`.
 *
 * @param {unknown} rawTimeLogged - Valor crudo de `'Time Logged'`
 * @returns {Readonly<{
 *   minutes: number,
 *   hoursDecimal: number,
 *   wholeHours: number,
 *   remainingMinutes: number,
 *   formatted: string
 * }>}
 */
export function parseClickUpDurationBreakdown(rawTimeLogged) {
  const minutes = parseClickUpDurationToMinutes(rawTimeLogged)
  const roundedTotalMinutes = Math.round(minutes)
  const wholeHours = Math.floor(roundedTotalMinutes / 60)
  const remainingMinutes = roundedTotalMinutes % 60
  const hoursDecimal = Math.round((minutes / 60) * 100) / 100

  return Object.freeze({
    minutes,
    hoursDecimal,
    wholeHours,
    remainingMinutes,
    formatted: `${wholeHours}h ${remainingMinutes}m`,
  })
}

/**
 * Verifica si un nombre de campo pertenece a la lista de columnas administrativamente
 * bloqueadas en cálculos temporales (`EXCLUDED_DOMAIN_COLUMNS`, ej. `'Due Date'`).
 *
 * @param {string} fieldName - Nombre del campo a evaluar
 * @returns {boolean} `true` si la columna está bloqueada para cómputos de tiempos
 */
export function isExcludedDomainColumn(fieldName) {
  if (!fieldName || typeof fieldName !== 'string') return false
  const clean = fieldName.trim().toLowerCase()
  return EXCLUDED_DOMAIN_COLUMNS.some((col) => col.toLowerCase() === clean)
}
