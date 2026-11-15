/**
 * ============================================================================
 * Política de Dominio: dateResolutionPolicy.js
 * Capa: Domain / Schema
 * Descripción:
 *   Motor determinista de parseo y resolución cronológica para exportaciones
 *   CSV de ClickUp en EPIC (JavaScript puro, cero librerías externas).
 *
 *    Capacidades y Reglas Inquebrantables de Dominio:
 *   1. Soporta el formato verbal nativo de ClickUp en inglés y español con:
 *      - Día de la semana opcional ("Saturday,", "Thursday,").
 *      - Sufijos ordinales en inglés ("1st", "2nd", "3rd", "22nd", "4th").
 *      - Reloj de 12 horas ("am" / "pm") o 24 horas y offset explícito ("-04:00").
 *      - Fechas de "solo día" ("Thursday, October 22nd 2026", "YYYY-MM-DD",
 *        "DD/MM/YYYY") instanciadas a medianoche local para evitar desfases de -1 día.
 *   2. Cierre técnico efectivo (`resolveEffectiveEndDate`):
 *      - Prioridad 1: 'Fecha de Fin (DES) (date)' (#40).
 *      - Prioridad 2: 'Date Done' (#17) — ratificado como hito automático de
 *        salida de desarrollo hacia revisión/QA.
 *      - PROHIBIDO usar 'Date Updated' (#15) como respaldo de cierre.
 *      - PROHIBIDO usar 'Due Date' (#11) en cualquier cómputo temporal.
 *   3. Política estricta de nulidad (`calculateDiffInDays` / `calculateExactDiffInDays`):
 *      - Si falta alguna fecha, falla el parseo o `endDate < startDate` (cola negativa),
 *        devuelve estrictamente `null` (jamás `0`), distinguiendo "sin dato / anomalía"
 *        de "resuelto el mismo día (`0`)".
 *   4. Ancla reproducible de exportación (`resolveDatasetExportAnchorDate`):
 *      - Determina `max(Date Updated)` del CSV como fecha fija de referencia para
 *        cálculos de antigüedad y espera en cola reproducibles.
 * ============================================================================
 */

import { EXCLUDED_DOMAIN_COLUMNS } from './clickupSchemaConstants.js'

const MS_PER_MINUTE = 60 * 1000
const MS_PER_HOUR = 60 * MS_PER_MINUTE
const MS_PER_DAY = 24 * MS_PER_HOUR

/** Límites razonables para epochs numéricos (2000-01-01 a 2100-01-01) */
const MIN_EPOCH_SECONDS = 946_684_800
const MAX_EPOCH_SECONDS = 4_102_444_800
const MIN_EPOCH_MS = MIN_EPOCH_SECONDS * 1000
const MAX_EPOCH_MS = MAX_EPOCH_SECONDS * 1000

/**
 * Mapa inmutable de meses en inglés y español (nombres completos y abreviaturas) -> índice 0..11.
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
 * Prefijo opcional de día de la semana en inglés o español al inicio de cadenas ClickUp.
 * Ejemplo: "Saturday, " | "Thursday, " | "Thu, " | "viernes, "
 */
const LEADING_WEEKDAY_REGEX =
  /^(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo|lun|mar|mie|mié|jue|vie|sab|sáb|dom)\.?,?\s+)/i

/**
 * Formato verbal Mes-Día-Año típico de ClickUp:
 * Ej: "October 3rd 2026, 10:33:59 am -04:00" | "October 22nd 2026" | "Oct 1st, 2026"
 */
const VERBOSE_MONTH_FIRST_REGEX =
  /^([a-záéíóú]+)\.?\s+(\d{1,2})(?:st|nd|rd|th|º|°)?,?\s+(\d{4})(?:,?\s+(.+))?$/i

/**
 * Formato verbal Día-Mes-Año alternativo:
 * Ej: "22nd October 2026" | "3 de octubre de 2026, 10:33:59 am -04:00"
 */
const VERBOSE_DAY_FIRST_REGEX =
  /^(\d{1,2})(?:st|nd|rd|th|º|°)?\s+(?:de\s+)?([a-záéíóú]+)\.?,?\s+(?:de\s+|del\s+)?(\d{4})(?:,?\s+(.+))?$/i

/**
 * Segmento horario + zona horaria opcional al final de una fecha verbal de ClickUp:
 * Ej: "10:33:59 am -04:00" | "14:05:00 Z" | "9:15 pm +0200"
 */
const TIME_AND_OFFSET_TAIL_REGEX =
  /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?\s*(a\.?m\.?|p\.?m\.?)?(?:\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2}))?$/i

/** Formato ISO estricto de solo fecha: "YYYY-MM-DD" */
const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/

/** Formato latino de fecha (con hora opcional): "DD/MM/YYYY" o "DD/MM/YYYY HH:mm:ss" */
const LATIN_DATE_REGEX =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/

/** Formato ISO 8601 completo con componente horario: "YYYY-MM-DDTHH:mm..." */
const ISO_DATETIME_REGEX = /^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/

/** Tokens vacíos o nulos textuales habituales en exportaciones CSV */
const NULL_LIKE_STRINGS = new Set(['', '-', '—', 'null', 'none', 'n/a', 'na', 'nan', 'undefined'])

/**
 * Limpia sufijos ordinales en inglés ('st', 'nd', 'rd', 'th') y ordinales latinos ('º', '°')
 * en cadenas de fecha exportadas desde ClickUp ('Start Date', 'Fecha de Fin (DES) (date)', 'Due Date').
 *
 * Ejemplo:
 *   "Thursday, November 19th 2026" -> "Thursday, November 19 2026"
 *   "Oct 1st, 2026" -> "Oct 1, 2026"
 *
 * @param {unknown} rawDateStr
 * @returns {string}
 */
export function stripOrdinalDateSuffixes(rawDateStr) {
  if (rawDateStr === null || rawDateStr === undefined) return ''
  return String(rawDateStr)
    .replace(/\b(\d{1,2})(?:st|nd|rd|th|º|°)\b/gi, '$1')
    .trim()
}

/**
 * Verifica que una tripleta (año, mes 0-11, día 1-31) forme una fecha calendario real
 * (rechazando fechas inexistentes como 30 de febrero o 31 de noviembre).
 *
 * @param {number} year - Año de 4 dígitos
 * @param {number} monthIndex - Índice de mes (0 = Enero .. 11 = Diciembre)
 * @param {number} day - Día del mes (1..31)
 * @returns {boolean} `true` si la fecha existe en el calendario gregoriano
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
 * Construye una fecha local a medianoche (`00:00:00.000`) validando integridad de calendario.
 * Evita que fechas sin hora ("Thursday, October 22nd 2026" o "2026-10-22") retrocedan
 * al día anterior en zonas horarias negativas como `-04:00`.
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
 * Convierte un token de zona horaria (`Z`, `UTC`, `-04:00`, `+0200`) a minutos con signo.
 *
 * @param {string} rawTz - Cadena del offset horario
 * @returns {number|null} Minutos de desplazamiento respecto a UTC o `null` si es inválido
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
 * Resuelve una fecha verbal de ClickUp una vez extraídos año, mes, día y cola horaria opcional.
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

  // Si no trae segmento de hora (ej. "Thursday, October 22nd 2026"), instanciar como día local puro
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

  // Si incluye offset explícito (ej. "-04:00"), calcular el instante UTC exacto e invariante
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
 * Intenta parsear cadenas verbales exportadas por ClickUp (inglés o español),
 * con o sin día de la semana, sufijos ordinales (`st`, `nd`, `rd`, `th`), `am/pm` y offset.
 *
 * @param {string} trimmed - Cadena limpia sin espacios laterales
 * @returns {Date|null}
 */
function parseVerboseClickUpString(trimmed) {
  const withoutWeekday = trimmed.replace(LEADING_WEEKDAY_REGEX, '').trim()

  // Variante 1: Mes primero ("October 3rd 2026, 10:33:59 am -04:00" | "October 22nd 2026")
  const monthFirst = VERBOSE_MONTH_FIRST_REGEX.exec(withoutWeekday)
  if (monthFirst) {
    const monthIndex = MONTH_NAME_TO_INDEX[monthFirst[1].toLowerCase()]
    if (monthIndex !== undefined) {
      const day = Number.parseInt(monthFirst[2], 10)
      const year = Number.parseInt(monthFirst[3], 10)
      return buildDateFromVerboseComponents(year, monthIndex, day, monthFirst[4])
    }
  }

  // Variante 2: Día primero ("22nd October 2026" | "3 de octubre de 2026, 10:33:59 am -04:00")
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
 * Parsea de manera segura y determinista un valor de fecha proveniente de ClickUp
 * en un objeto `Date` válido, o devuelve `null` si está vacío o es inválido.
 *
 * Formatos soportados:
 *   - Instancias `Date` válidas.
 *   - Timestamps epoch numéricos en segundos (10 dígitos) o milisegundos (13 dígitos).
 *   - Cadenas verbales ClickUp con día de semana, sufijos ordinales (`1st`, `2nd`, `3rd`, `22nd`),
 *     formato 12h (`am`/`pm`) y offset (`-04:00`), ej: `"Saturday, October 3rd 2026, 10:33:59 am -04:00"`.
 *   - Fechas verbales sin hora, ej: `"Thursday, October 22nd 2026"` (medianoche local).
 *   - Fechas ISO de solo día `"YYYY-MM-DD"` y formato latino `"DD/MM/YYYY"` (medianoche local).
 *   - Timestamps ISO 8601 completos `"YYYY-MM-DDTHH:mm:ss.sssZ"`.
 *
 * @param {string|number|Date|null|undefined} rawValue - Valor crudo de fecha
 * @returns {Date|null} Objeto `Date` válido o `null` si no es interpretable
 */
export function parseClickUpDate(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return null
  }

  if (rawValue instanceof Date) {
    return Number.isNaN(rawValue.getTime()) ? null : new Date(rawValue.getTime())
  }

  if (typeof rawValue === 'boolean' || typeof rawValue === 'object') {
    return null
  }

  // 1. Timestamps numéricos puros (acotados a rango real 2000..2100 para no confundir enteros sueltos como "75")
  if (
    typeof rawValue === 'number' ||
    (typeof rawValue === 'string' && /^\d+$/.test(rawValue.trim()))
  ) {
    const num = Number(rawValue)
    if (!Number.isFinite(num) || num <= 0) return null

    if (num >= MIN_EPOCH_SECONDS && num <= MAX_EPOCH_SECONDS) {
      return new Date(num * 1000)
    }
    if (num >= MIN_EPOCH_MS && num <= MAX_EPOCH_MS) {
      return new Date(num)
    }
    return null
  }

  if (typeof rawValue !== 'string') {
    return null
  }

  const trimmed = stripOrdinalDateSuffixes(rawValue)
  if (!trimmed || NULL_LIKE_STRINGS.has(trimmed.toLowerCase())) {
    return null
  }

  // 2. Formato verbal nativo de ClickUp ("Saturday, October 3rd 2026, 10:33:59 am -04:00" / "Thursday, October 22nd 2026")
  const verboseParsed = parseVerboseClickUpString(trimmed)
  if (verboseParsed) {
    return verboseParsed
  }

  // 3. Formato ISO de solo día ("YYYY-MM-DD") -> medianoche local sin corrimiento UTC
  const isoDayMatch = ISO_DATE_ONLY_REGEX.exec(trimmed)
  if (isoDayMatch) {
    const year = Number.parseInt(isoDayMatch[1], 10)
    const monthIndex = Number.parseInt(isoDayMatch[2], 10) - 1
    const day = Number.parseInt(isoDayMatch[3], 10)
    return buildLocalCalendarDate(year, monthIndex, day)
  }

  // 4. Formato con barras ("DD/MM/YYYY" o auto-detección "MM/DD/YYYY" si el segundo bloque > 12)
  const latinMatch = LATIN_DATE_REGEX.exec(trimmed)
  if (latinMatch) {
    const firstNum = Number.parseInt(latinMatch[1], 10)
    const secondNum = Number.parseInt(latinMatch[2], 10)
    const year = Number.parseInt(latinMatch[3], 10)
    const isUsMonthDay = firstNum >= 1 && firstNum <= 12 && secondNum > 12
    const day = isUsMonthDay ? secondNum : firstNum
    const monthIndex = (isUsMonthDay ? firstNum : secondNum) - 1
    if (!isValidCalendarTriplet(year, monthIndex, day)) {
      return null
    }
    if (latinMatch[4] !== undefined) {
      const hh = Number.parseInt(latinMatch[4], 10)
      const mm = Number.parseInt(latinMatch[5], 10)
      const ss = latinMatch[6] !== undefined ? Number.parseInt(latinMatch[6], 10) : 0
      if (hh > 23 || mm > 59 || ss > 59) return null
      return new Date(year, monthIndex, day, hh, mm, ss, 0)
    }
    return buildLocalCalendarDate(year, monthIndex, day)
  }

  // 5. Formato ISO 8601 completo con tiempo ("2026-10-03T14:33:59.000Z")
  if (ISO_DATETIME_REGEX.test(trimmed)) {
    const isoParsed = new Date(trimmed)
    return Number.isNaN(isoParsed.getTime()) ? null : isoParsed
  }

  return null
}

/**
 * Resuelve la fecha explícita de inicio técnico ('Start Date' #12 o 'Date Started')
 * SIN recurrir a 'Date Created' (#14). Útil para medir cobertura real de inicio y
 * tiempo de espera en backlog sin imputaciones artificiales.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {Date|null} Fecha de inicio explícita o `null`
 */
export function resolveExplicitStartDate(row) {
  if (!row || typeof row !== 'object') {
    return null
  }

  const startDate =
    row['Start Date'] || row['start_date'] || row['Start Date Text']
  const parsedStartDate = parseClickUpDate(startDate)
  if (parsedStartDate) {
    return parsedStartDate
  }

  const dateStarted =
    row['Date Started'] || row['date_started'] || row['Date Started Text']
  return parseClickUpDate(dateStarted)
}

/**
 * Resuelve la fecha de creación del ticket ('Date Created' #14).
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {Date|null} Fecha de creación válida o `null`
 */
export function resolveCreatedDate(row) {
  if (!row || typeof row !== 'object') {
    return null
  }

  const dateCreated =
    row['Date Created'] || row['date_created'] || row['Date Created Text']
  return parseClickUpDate(dateCreated)
}

/**
 * Resuelve la fecha de inicio operativa de una tarea según la política de dominio:
 *   1. Prioridad: 'Start Date' (#12) / 'Date Started'.
 *   2. Respaldo: 'Date Created' (#14).
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {Date|null} Fecha de inicio válida o `null`
 */
export function resolveStartDate(row) {
  const explicitStart = resolveExplicitStartDate(row)
  if (explicitStart) {
    return explicitStart
  }
  return resolveCreatedDate(row)
}

/**
 * Resuelve la fecha efectiva de salida de desarrollo / cierre técnico según la política ratificada:
 *   1. Prioridad 1: 'Fecha de Fin (DES) (date)' (#40) (si algún equipo la diligencia).
 *   2. Prioridad 2: 'Date Done' (#17) (registrada automáticamente por ClickUp al salir de desarrollo
 *      hacia revisión/QA y limpiada si el ticket pasa a 'rechazado').
 *
 *   Reglas Críticas:
 *   - 'Due Date' (#11) está estrictamente prohibida y jamás se consulta.
 *   - 'Date Updated' (#15) NO se usa como respaldo de cierre para no inflar ciclos con comentarios
 *     o movimientos posteriores. Si no existe #40 ni #17, devuelve `null`.
 *
 * @param {Object} row - Fila de tarea de ClickUp
 * @returns {Date|null} Fecha efectiva de fin técnico o `null`
 */
export function resolveEffectiveEndDate(row) {
  if (!row || typeof row !== 'object') {
    return null
  }

  // 1. Prioridad 1: 'Fecha de Fin (DES) (date)' (#40)
  const desEndDate =
    row['Fecha de Fin (DES) (date)'] ||
    row['Fecha de Fin (DES)'] ||
    row['fecha_de_fin_des']
  const parsedDesDate = parseClickUpDate(desEndDate)
  if (parsedDesDate) {
    return parsedDesDate
  }

  // 2. Prioridad 2 (Pivote Oficial Ratificado): 'Date Done' (#17)
  const dateDone = row['Date Done'] || row['date_done'] || row['Date Done Text']
  const parsedDateDone = parseClickUpDate(dateDone)
  if (parsedDateDone) {
    return parsedDateDone
  }

  return null
}

/**
 * Determina el ancla temporal fija de exportación del CSV (`max(Date Updated)` sobre el lote),
 * garantizando que las métricas de antigüedad en backlog y días esperando QA sean 100%
 * estables y reproducibles sin depender del reloj del navegador (`new Date()`).
 *
 * Orden de búsqueda del máximo timestamp observado en el archivo:
 *   1. 'Date Updated' (#15)
 *   2. Respaldo: 'Date Done' (#17) o 'Date Created' (#14)
 *
 * @param {Array<Object>} rows - Conjunto de filas del CSV del Sprint
 * @returns {Date|null} Fecha ancla de exportación o `null` si el dataset no contiene fechas válidas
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
      row['Date Updated'] || row['date_updated'] || row['Date Updated Text']
    )
    if (updated) {
      const ms = updated.getTime()
      if (ms > maxUpdatedMs) maxUpdatedMs = ms
    }

    const done = parseClickUpDate(
      row['Date Done'] || row['date_done'] || row['Date Done Text']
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
 * Calcula la diferencia en días calendario entre dos fechas validadas.
 *
 * Política Estricta contra Ceros Falsos:
 *   - Si `startDate` o `endDate` es nula, vacía o imposible de parsear -> devuelve `null` (NUNCA `0`).
 *   - Si `endDate < startDate` (anomalía cronológica, ej. Start Date anterior a Date Created) -> devuelve `null` (NUNCA `0`).
 *   - Únicamente devuelve `0` cuando AMBAS fechas son válidas y ocurren dentro del mismo día (`endDate >= startDate`).
 *
 * @param {Date|string|number|null|undefined} startDate - Fecha inicial
 * @param {Date|string|number|null|undefined} endDate - Fecha final
 * @param {Object} [options={}] - Opciones de redondeo
 * @param {number|null} [options.precision=null] - Decimales de precisión (`null` = entero redondeado, `1` o `2` = decimales exactos)
 * @returns {number|null} Días transcurridos (`>= 0`) o `null` si el cálculo no es válido
 */
export function calculateDiffInDays(startDate, endDate, options = {}) {
  const start = parseClickUpDate(startDate)
  const end = parseClickUpDate(endDate)

  if (!start || !end) {
    return null
  }

  const startMs = start.getTime()
  const endMs = end.getTime()

  // Anomalía cronológica (ej. colas negativas donde Start Date < Date Created): excluir con null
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
 * Calcula la diferencia exacta en días con precisión decimal (por defecto 2 decimales, ej. `2.93` d),
 * devolviendo `null` ante fechas faltantes o cronología invertida (`endDate < startDate`).
 * Ideal para medianas reales de ciclo y espera en cola sin pérdida por redondeo entero.
 *
 * @param {Date|string|number|null|undefined} startDate - Fecha inicial
 * @param {Date|string|number|null|undefined} endDate - Fecha final
 * @param {number} [decimals=2] - Cantidad de decimales (por defecto 2)
 * @returns {number|null} Días fraccionarios (`>= 0`) o `null`
 */
export function calculateExactDiffInDays(startDate, endDate, decimals = 2) {
  return calculateDiffInDays(startDate, endDate, { precision: decimals })
}

/**
 * Verifica si un nombre de campo corresponde a una columna administrativamente bloqueada ('Due Date').
 *
 * @param {string} fieldName - Nombre del campo a evaluar
 * @returns {boolean} `true` si está en la lista de exclusiones de dominio
 */
export function isExcludedDomainColumn(fieldName) {
  if (!fieldName || typeof fieldName !== 'string') return false
  return EXCLUDED_DOMAIN_COLUMNS.includes(fieldName.trim())
}
