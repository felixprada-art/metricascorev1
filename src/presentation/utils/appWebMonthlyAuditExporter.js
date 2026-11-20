/**
 * ============================================================================
 * Exportador de Auditoría Mensual de Horas (Excel + PDF) — EXCLUSIVO App Web
 * Capa: Presentation / Utils
 * Descripción:
 *   Genera descargas directas en Excel (.xls SpreadsheetML UTF-8) y PDF (.pdf
 *   binario nativo A4 Horizontal) a partir del listado consolidado activo en
 *   el modal "Auditoría Mensual de Horas" de App Web (ID 004).
 * ============================================================================
 */

import { formatMsAsHoursMinutes } from '../../application/metrics/appWebHoursConsolidator.js'
import { formatCleanSprintTitle } from '../../application/utils/sprintTitleFormatter.js'

/**
 * Mapa de caracteres Unicode especiales al código de 1 byte en Windows-1252 (WinAnsiEncoding).
 */
const UNICODE_TO_WIN1252 = Object.freeze({
  0x20ac: 0x80, // €
  0x201a: 0x82, // ‚
  0x0192: 0x83, // ƒ
  0x201e: 0x84, // „
  0x2026: 0x85, // …
  0x2020: 0x86, // †
  0x2021: 0x87, // ‡
  0x02c6: 0x88, // ˆ
  0x2030: 0x89, // ‰
  0x0160: 0x8a, // Š
  0x2039: 0x8b, // ‹
  0x0152: 0x8c, // Œ
  0x017d: 0x8e, // Ž
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x02dc: 0x98, // ˜
  0x2122: 0x99, // ™
  0x0161: 0x9a, // š
  0x203a: 0x9b, // ›
  0x0153: 0x9c, // œ
  0x017e: 0x9e, // ž
  0x0178: 0x9f, // Ÿ
  0x2197: 0x20  // ↗ -> espacio limpio en PDF
})

/**
 * Convierte un texto JS a Hex String de PDF (`<486F6C61>`) codificado en WinAnsiEncoding.
 * Inmune a paréntesis desbalanceados o caracteres especiales en nombres de HU.
 *
 * @param {string} text
 * @returns {string}
 */
function toPdfWinAnsiHex(text) {
  const str = String(text ?? '')
    .replace(/\r?\n|\r/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  let hex = ''
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i)
    let byte = 0x20
    if (code >= 0x20 && code <= 0x7e) {
      byte = code
    } else if (code >= 0xa0 && code <= 0xff) {
      byte = code
    } else if (UNICODE_TO_WIN1252[code] !== undefined) {
      byte = UNICODE_TO_WIN1252[code]
    } else {
      byte = 0x20
    }
    hex += byte.toString(16).toUpperCase().padStart(2, '0')
  }
  return `<${hex}>`
}

/**
 * Estima el ancho en puntos de una cadena usando métricas promedio de Helvetica.
 *
 * @param {string} text
 * @param {number} fontSize
 * @returns {number}
 */
function estimateTextWidthPt(text, fontSize) {
  const str = String(text ?? '')
  let units = 0
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i]
    if ('ilI.,:;!|1\'` '.includes(ch)) units += 0.28
    else if ('mwMW@#%&QOGD'.includes(ch)) units += 0.78
    else if (ch >= 'A' && ch <= 'Z') units += 0.66
    else units += 0.53
  }
  return units * fontSize
}

/**
 * Trunca un texto para que quepa en `maxWidthPt` con puntos suspensivos.
 *
 * @param {string} text
 * @param {number} maxWidthPt
 * @param {number} fontSize
 * @returns {string}
 */
function fitTextToWidth(text, maxWidthPt, fontSize) {
  const clean = String(text ?? '')
    .replace(/\r?\n|\r/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return '—'
  if (estimateTextWidthPt(clean, fontSize) <= maxWidthPt) return clean

  let low = 0
  let high = clean.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    const candidate = `${clean.slice(0, mid).trim()}...`
    if (estimateTextWidthPt(candidate, fontSize) <= maxWidthPt) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return `${clean.slice(0, Math.max(1, low)).trim()}...`
}

/**
 * Divide un texto largo (como el título de una HU) en hasta `maxLines` líneas que caben en `maxWidthPt`.
 *
 * @param {string} text
 * @param {number} maxWidthPt
 * @param {number} fontSize
 * @param {number} [maxLines=2]
 * @returns {Array<string>}
 */
function wrapTextLines(text, maxWidthPt, fontSize, maxLines = 2) {
  const clean = String(text ?? '')
    .replace(/\r?\n|\r/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return ['—']
  if (estimateTextWidthPt(clean, fontSize) <= maxWidthPt) return [clean]

  const words = clean.split(' ')
  const lines = []
  let currentLine = ''

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]
    const candidate = currentLine ? `${currentLine} ${word}` : word

    if (estimateTextWidthPt(candidate, fontSize) <= maxWidthPt) {
      currentLine = candidate
    } else if (!currentLine) {
      lines.push(fitTextToWidth(word, maxWidthPt, fontSize))
      if (lines.length === maxLines) {
        const rest = words.slice(i + 1).join(' ')
        if (rest) {
          lines[maxLines - 1] = fitTextToWidth(`${lines[maxLines - 1]} ${rest}`, maxWidthPt, fontSize)
        }
        return lines
      }
    } else {
      lines.push(currentLine)
      if (lines.length === maxLines - 1) {
        const remainingText = [word, ...words.slice(i + 1)].join(' ')
        lines.push(fitTextToWidth(remainingText, maxWidthPt, fontSize))
        return lines
      }
      currentLine = word
    }
  }

  if (currentLine && lines.length < maxLines) {
    lines.push(fitTextToWidth(currentLine, maxWidthPt, fontSize))
  }
  return lines.length > 0 ? lines : ['—']
}

/**
 * Escapa caracteres especiales para XML (SpreadsheetML) preservando saltos de línea
 * (`&#10;`) para que Excel renderice múltiples párrafos dentro de celdas con `WrapText`.
 *
 * @param {string|number} value
 * @returns {string}
 */
function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\r\n|\r|\n/g, '&#10;')
}

/**
 * Calcula un alto de fila cómodo en puntos para Excel según la longitud y saltos
 * de línea del nombre de la HU, su contexto y sus comentarios.
 *
 * @param {string} taskName
 * @param {string} contextText
 * @param {string} commentsText
 * @returns {number}
 */
function estimateExcelRowHeight(taskName, contextText, commentsText) {
  const estimateLines = (str, charsPerLine) => {
    const clean = String(str ?? '').trim()
    if (!clean) return 1
    return clean
      .split(/\r\n|\r|\n/)
      .reduce((acc, line) => acc + Math.max(1, Math.ceil(line.length / charsPerLine)), 0)
  }

  const nameLines = estimateLines(taskName, 42)
  const contextLines = estimateLines(contextText, 58)
  const commentLines = estimateLines(commentsText, 52)
  const maxLines = Math.max(1, nameLines, contextLines, commentLines)

  if (maxLines <= 1) return 22
  return Math.min(220, Math.max(28, maxLines * 14 + 10))
}

/**
 * Construye un nombre de archivo seguro a partir del período y filtro activo.
 *
 * @param {Object} summary
 * @param {Object|null} lockedDev
 * @param {string} extension
 * @returns {string}
 */
function buildExportFilename(summary, lockedDev, extension) {
  const rawLabel =
    summary?.sprintNamesJoined ||
    summary?.monthLabel ||
    summary?.monthKey ||
    'Consolidado_AppWeb'
  const monthPart = String(summary?.monthLabel || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  const sprintPart = String(rawLabel)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  const devPart = lockedDev?.name
    ? `_${String(lockedDev.name)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')}`
    : ''

  const base = [monthPart, sprintPart !== monthPart ? sprintPart : '']
    .filter(Boolean)
    .join('_')
  return `Consolidado_Horas_AppWeb_${base || 'Mes'}${devPart}.${extension}`
}

/**
 * Dispara la descarga en el navegador de un Blob.
 *
 * @param {Blob} blob
 * @param {string} filename
 */
function triggerBrowserDownload(blob, filename) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/**
 * Exporta el listado activo del Consolidado Mensual de Horas de App Web a un
 * archivo Excel (.xls SpreadsheetML con formato de tabla, estilos, totales y
 * auditoría completa de Contexto de HU y Comentarios).
 *
 * @param {Object} params
 * @param {Object} params.summary - Objeto `activeMonthlySummary`
 * @param {Array<Object>} params.tasks - Lista `filteredMonthlyAuditTasks`
 * @param {Object|null} [params.lockedDeveloper=null] - `resolvedLockedDevSummary` si está filtrado por dev
 * @param {Array<Object>} [params.developers=[]] - `activeMonthlyDevelopersWithHours`
 * @param {string} [params.searchQuery=''] - Filtro de búsqueda activo
 */
export function exportAppWebMonthlyAuditToExcel({
  summary,
  tasks = [],
  lockedDeveloper = null,
  developers = [],
  searchQuery = ''
} = {}) {
  if (!summary) return

  const safeTasks = Array.isArray(tasks) ? tasks : []
  const totalExportNetMs = safeTasks.reduce((acc, t) => acc + (Number(t?.netMs) || 0), 0)
  const totalExportMinutes = safeTasks.reduce(
    (acc, t) => acc + (Number(t?.netMinutes) || Math.round((Number(t?.netMs) || 0) / 60000)),
    0
  )
  const totalExportFormatted = formatMsAsHoursMinutes(totalExportNetMs)
  const tasksWithHoursCount = safeTasks.filter((t) => (Number(t?.netMs) || 0) > 0).length
  const tasksWithContextCount = safeTasks.filter((t) => Boolean(t?.hasHuContext)).length
  const tasksWithCommentsCount = safeTasks.filter((t) => Boolean(t?.hasComments)).length
  const hoursWithoutBackingCount = safeTasks.filter(
    (t) => (Number(t?.netMs) || 0) > 0 && !t?.hasHuContext && !t?.hasComments
  ).length

  const headerTitle = lockedDeveloper
    ? `App Web · Auditoría Individual de Horas y Contexto HU — ${lockedDeveloper.name}`
    : 'App Web · Auditoría Mensual de Horas y Contexto de HUs (Sin Tareas Repetidas)'
  const periodTitle =
    summary.dropdownOptionLabel || summary.fullMonthHeaderLabel || summary.monthLabel || 'Consolidado Mensual'

  const devSummaryLine =
    !lockedDeveloper && Array.isArray(developers) && developers.length > 0
      ? developers
          .map(
            (d) =>
              `${d.name}: ${d.formattedHours} (${d.formattedSharePercent || String(d.sharePercent || 0).replace('.', ',')}%)`
          )
          .join('   |   ')
      : lockedDeveloper
        ? `${lockedDeveloper.name}: ${lockedDeveloper.formattedHours} (${lockedDeveloper.formattedSharePercent || '0,0'}% del mes)`
        : 'Sin horas registradas'

  const docAuditSummaryLine = `${tasksWithContextCount} de ${safeTasks.length} HUs poseen contexto   |   ${tasksWithCommentsCount} poseen comentarios   |   ${
    hoursWithoutBackingCount > 0
      ? `${hoursWithoutBackingCount} tarea(s) con horas NO poseen contexto ni comentarios`
      : '100% de las tareas con horas poseen respaldo documental'
  }`

  const rowsXml = []

  // Bloque Superior de Resumen Ejecutivo (12 columnas: índice 0..11 -> MergeAcross="11")
  rowsXml.push(`
    <Row ss:Height="25">
      <Cell ss:MergeAcross="11" ss:StyleID="sTitle"><Data ss:Type="String">${escapeXml(headerTitle)}</Data></Cell>
    </Row>
    <Row ss:Height="20">
      <Cell ss:MergeAcross="11" ss:StyleID="sSubtitle"><Data ss:Type="String">${escapeXml(periodTitle)}</Data></Cell>
    </Row>
    <Row ss:Height="20">
      <Cell ss:StyleID="sMetaLabel"><Data ss:Type="String">Horas Netas Listadas:</Data></Cell>
      <Cell ss:StyleID="sMetaValue"><Data ss:Type="String">${escapeXml(totalExportFormatted)}</Data></Cell>
      <Cell ss:StyleID="sMetaLabel"><Data ss:Type="String">Tareas Únicas Listadas:</Data></Cell>
      <Cell ss:StyleID="sMetaValue"><Data ss:Type="String">${escapeXml(`${safeTasks.length} (${tasksWithHoursCount} con horas)`)}</Data></Cell>
      <Cell ss:StyleID="sMetaLabel"><Data ss:Type="String">Duplicadas Omitidas:</Data></Cell>
      <Cell ss:StyleID="sMetaValue"><Data ss:Type="String">${escapeXml(String(summary.omittedDuplicateTaskCount || 0))}</Data></Cell>
      <Cell ss:StyleID="sMetaLabel"><Data ss:Type="String">Auditoría de Contexto HU:</Data></Cell>
      <Cell ss:MergeAcross="4" ss:StyleID="sMetaText"><Data ss:Type="String">${escapeXml(docAuditSummaryLine)}</Data></Cell>
    </Row>
    <Row ss:Height="20">
      <Cell ss:StyleID="sMetaLabel"><Data ss:Type="String">Resumen por Integrante:</Data></Cell>
      <Cell ss:MergeAcross="10" ss:StyleID="sMetaText"><Data ss:Type="String">${escapeXml(devSummaryLine)}</Data></Cell>
    </Row>
  `)

  if (searchQuery && searchQuery.trim()) {
    rowsXml.push(`
      <Row ss:Height="19">
        <Cell ss:StyleID="sMetaLabel"><Data ss:Type="String">Filtro Aplicado:</Data></Cell>
        <Cell ss:MergeAcross="10" ss:StyleID="sMetaText"><Data ss:Type="String">${escapeXml(searchQuery.trim())}</Data></Cell>
      </Row>
    `)
  }

  // Fila en blanco separadora
  rowsXml.push('<Row ss:Height="10"/>')

  // Encabezados de la Tabla de Validación de HUs y Respaldo de Horas
  rowsXml.push(`
    <Row ss:Height="24">
      <Cell ss:StyleID="sThCenter"><Data ss:Type="String">#</Data></Cell>
      <Cell ss:StyleID="sTh"><Data ss:Type="String">TASK ID</Data></Cell>
      <Cell ss:StyleID="sTh"><Data ss:Type="String">TAREA / HISTORIA DE USUARIO (HU)</Data></Cell>
      <Cell ss:StyleID="sTh"><Data ss:Type="String">SPRINT</Data></Cell>
      <Cell ss:StyleID="sTh"><Data ss:Type="String">RESPONSABLE</Data></Cell>
      <Cell ss:StyleID="sTh"><Data ss:Type="String">ESTADO</Data></Cell>
      <Cell ss:StyleID="sThRight"><Data ss:Type="String">HORAS NETAS</Data></Cell>
      <Cell ss:StyleID="sThRight"><Data ss:Type="String">MINUTOS NETOS</Data></Cell>
      <Cell ss:StyleID="sTh"><Data ss:Type="String">JUSTIFICACIÓN / RESPALDO DE HORAS</Data></Cell>
      <Cell ss:StyleID="sTh"><Data ss:Type="String">CONTEXTO / DESCRIPCIÓN DE LA HU</Data></Cell>
      <Cell ss:StyleID="sTh"><Data ss:Type="String">COMENTARIOS EN CLICKUP</Data></Cell>
      <Cell ss:StyleID="sTh"><Data ss:Type="String">ENLACE CLICKUP</Data></Cell>
    </Row>
  `)

  // Filas de HUs / Tareas con Contexto completo y Comentarios organizados
  safeTasks.forEach((task, idx) => {
    const cleanTid = task?.taskId && task.taskId !== '—' ? `#${task.taskId}` : '—'
    const cleanName = String(task?.taskName || 'Tarea sin título').trim()
    const cleanSprint = formatCleanSprintTitle(task?.sprintName || '') || String(task?.sprintName || '—')
    const cleanAssignee = String(task?.assigneesLabel || 'Sin responsable').trim()
    const cleanStatus = String(task?.statusLabel || '—').trim()
    const formattedHours = String(task?.formattedNetHours || '0h 0m').trim()
    const netMinutes = Number(task?.netMinutes) || Math.round((Number(task?.netMs) || 0) / 60000)
    const clickupUrl = task?.taskId && task.taskId !== '—' ? String(task.clickupUrl || '') : ''
    const hasHours = (Number(task?.netMs) || 0) > 0

    const hasHuContext = Boolean(task?.hasHuContext)
    const huContextText = hasHuContext
      ? String(task.huContextText || '').trim()
      : 'No posee contexto'

    const hasComments = Boolean(task?.hasComments)
    const commentsText = hasComments
      ? String(task.commentsText || '').trim()
      : 'No posee comentarios'

    const justificationStatus =
      task?.justificationStatus ||
      (hasHuContext && hasComments
        ? 'completo'
        : hasHuContext
          ? 'solo_contexto'
          : hasComments
            ? 'solo_comentarios'
            : hasHours
              ? 'sin_respaldo_con_horas'
              : 'sin_contexto_sin_horas')

    const justificationLabel =
      task?.justificationLabel ||
      (justificationStatus === 'completo'
        ? 'Posee contexto y comentarios'
        : justificationStatus === 'solo_contexto'
          ? 'Posee contexto (Sin comentarios)'
          : justificationStatus === 'solo_comentarios'
            ? 'Posee comentarios (Sin contexto HU)'
            : justificationStatus === 'sin_respaldo_con_horas'
              ? 'No posee contexto ni comentarios (Horas sin respaldo)'
              : 'No posee contexto ni comentarios (0h)')

    let justificationStyleId = 'sTdJustNeutral'
    if (justificationStatus === 'completo') {
      justificationStyleId = 'sTdJustComplete'
    } else if (justificationStatus === 'solo_contexto' || justificationStatus === 'solo_comentarios') {
      justificationStyleId = 'sTdJustPartial'
    } else if (justificationStatus === 'sin_respaldo_con_horas') {
      justificationStyleId = 'sTdJustAlert'
    }

    const rowHeight = estimateExcelRowHeight(cleanName, huContextText, commentsText)

    rowsXml.push(`
      <Row ss:Height="${rowHeight}">
        <Cell ss:StyleID="sTdCenter"><Data ss:Type="Number">${idx + 1}</Data></Cell>
        <Cell ss:StyleID="sTdCode"><Data ss:Type="String">${escapeXml(cleanTid)}</Data></Cell>
        <Cell ss:StyleID="sTdTextWrap"><Data ss:Type="String">${escapeXml(cleanName)}</Data></Cell>
        <Cell ss:StyleID="sTdText"><Data ss:Type="String">${escapeXml(cleanSprint)}</Data></Cell>
        <Cell ss:StyleID="sTdText"><Data ss:Type="String">${escapeXml(cleanAssignee)}</Data></Cell>
        <Cell ss:StyleID="sTdText"><Data ss:Type="String">${escapeXml(cleanStatus)}</Data></Cell>
        <Cell ss:StyleID="${hasHours ? 'sTdHours' : 'sTdMuted'}"><Data ss:Type="String">${escapeXml(formattedHours)}</Data></Cell>
        <Cell ss:StyleID="sTdNum"><Data ss:Type="Number">${netMinutes}</Data></Cell>
        <Cell ss:StyleID="${justificationStyleId}"><Data ss:Type="String">${escapeXml(justificationLabel)}</Data></Cell>
        <Cell ss:StyleID="${hasHuContext ? 'sTdRichContent' : 'sTdNoContext'}"><Data ss:Type="String">${escapeXml(huContextText)}</Data></Cell>
        <Cell ss:StyleID="${hasComments ? 'sTdRichContent' : 'sTdNoContext'}"><Data ss:Type="String">${escapeXml(commentsText)}</Data></Cell>
        <Cell ss:StyleID="sTdLink"><Data ss:Type="String">${escapeXml(clickupUrl)}</Data></Cell>
      </Row>
    `)
  })

  // Fila Total
  rowsXml.push(`
    <Row ss:Height="24">
      <Cell ss:MergeAcross="5" ss:StyleID="sTotalLabel"><Data ss:Type="String">TOTAL CONSOLIDADO (${safeTasks.length} tareas únicas)</Data></Cell>
      <Cell ss:StyleID="sTotalValue"><Data ss:Type="String">${escapeXml(totalExportFormatted)}</Data></Cell>
      <Cell ss:StyleID="sTotalNum"><Data ss:Type="Number">${totalExportMinutes}</Data></Cell>
      <Cell ss:MergeAcross="3" ss:StyleID="sTotalSummary"><Data ss:Type="String">${escapeXml(
        `Con contexto HU: ${tasksWithContextCount}/${safeTasks.length}  ·  Con comentarios: ${tasksWithCommentsCount}/${safeTasks.length}  ·  Horas sin respaldo: ${hoursWithoutBackingCount}`
      )}</Data></Cell>
    </Row>
  `)

  const workbookXml = `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Segoe UI" ss:Size="10" ss:Color="#0F172A"/>
    </Style>
    <Style ss:ID="sTitle">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Segoe UI" ss:Size="13" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#0B0F19" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="sSubtitle">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#A3E635"/>
      <Interior ss:Color="#111827" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="sMetaLabel">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#334155"/>
      <Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
    </Style>
    <Style ss:ID="sMetaValue">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Consolas" ss:Size="10" ss:Bold="1" ss:Color="#0284C7"/>
      <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
    </Style>
    <Style ss:ID="sMetaText">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
    </Style>
    <Style ss:ID="sTh">
      <Alignment ss:Vertical="Center" ss:Horizontal="Left"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#334155"/>
      </Borders>
    </Style>
    <Style ss:ID="sThCenter">
      <Alignment ss:Vertical="Center" ss:Horizontal="Center"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="sThRight">
      <Alignment ss:Vertical="Center" ss:Horizontal="Right"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="sTdCenter">
      <Alignment ss:Vertical="Top" ss:Horizontal="Center"/>
      <Font ss:FontName="Consolas" ss:Size="9" ss:Color="#475569"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdCode">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left"/>
      <Font ss:FontName="Consolas" ss:Size="9" ss:Bold="1" ss:Color="#0284C7"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdText">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left"/>
      <Font ss:FontName="Segoe UI" ss:Size="9.5" ss:Color="#0F172A"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdTextWrap">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left" ss:WrapText="1"/>
      <Font ss:FontName="Segoe UI" ss:Size="9.5" ss:Bold="1" ss:Color="#0F172A"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdHours">
      <Alignment ss:Vertical="Top" ss:Horizontal="Right"/>
      <Font ss:FontName="Consolas" ss:Size="10" ss:Bold="1" ss:Color="#0284C7"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdMuted">
      <Alignment ss:Vertical="Top" ss:Horizontal="Right"/>
      <Font ss:FontName="Consolas" ss:Size="9.5" ss:Color="#94A3B8"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdNum">
      <Alignment ss:Vertical="Top" ss:Horizontal="Right"/>
      <Font ss:FontName="Consolas" ss:Size="9.5" ss:Color="#334155"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdJustComplete">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left" ss:WrapText="1"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#166534"/>
      <Interior ss:Color="#DCFCE7" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#BBF7D0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdJustPartial">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left" ss:WrapText="1"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#854D0E"/>
      <Interior ss:Color="#FEF9C3" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#FEF08A"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdJustAlert">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left" ss:WrapText="1"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#991B1B"/>
      <Interior ss:Color="#FEE2E2" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#FECACA"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdJustNeutral">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left" ss:WrapText="1"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Color="#64748B"/>
      <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdRichContent">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left" ss:WrapText="1"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Color="#0F172A"/>
      <Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#F1F5F9"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#F1F5F9"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdNoContext">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left" ss:WrapText="1"/>
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Italic="1" ss:Color="#94A3B8"/>
      <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTdLink">
      <Alignment ss:Vertical="Top" ss:Horizontal="Left"/>
      <Font ss:FontName="Consolas" ss:Size="8.5" ss:Color="#64748B"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="sTotalLabel">
      <Alignment ss:Vertical="Center" ss:Horizontal="Right"/>
      <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="sTotalValue">
      <Alignment ss:Vertical="Center" ss:Horizontal="Right"/>
      <Font ss:FontName="Consolas" ss:Size="10.5" ss:Bold="1" ss:Color="#38BDF8"/>
      <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="sTotalNum">
      <Alignment ss:Vertical="Center" ss:Horizontal="Right"/>
      <Font ss:FontName="Consolas" ss:Size="10" ss:Bold="1" ss:Color="#A3E635"/>
      <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="sTotalSummary">
      <Alignment ss:Vertical="Center" ss:Horizontal="Left"/>
      <Font ss:FontName="Segoe UI" ss:Size="9.5" ss:Bold="1" ss:Color="#E2E8F0"/>
      <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  <Worksheet ss:Name="Consolidado Horas Web">
    <Table>
      <Column ss:Width="34"/>
      <Column ss:Width="86"/>
      <Column ss:Width="265"/>
      <Column ss:Width="128"/>
      <Column ss:Width="138"/>
      <Column ss:Width="98"/>
      <Column ss:Width="90"/>
      <Column ss:Width="98"/>
      <Column ss:Width="225"/>
      <Column ss:Width="370"/>
      <Column ss:Width="330"/>
      <Column ss:Width="195"/>
      ${rowsXml.join('\n')}
    </Table>
  </Worksheet>
</Workbook>`

  const blob = new Blob([workbookXml], {
    type: 'application/vnd.ms-excel;charset=utf-8'
  })
  const filename = buildExportFilename(summary, lockedDeveloper, 'xls')
  triggerBrowserDownload(blob, filename)
}

/**
 * Compila un arreglo de flujos de contenido de páginas (`Array<string>`) en un
 * archivo binario PDF 1.4 válido (`Uint8Array`) en formato A4 Horizontal.
 *
 * @param {Array<string>} pageStreams
 * @returns {Uint8Array}
 */
function compileLandscapeA4PdfBinary(pageStreams = []) {
  const PAGE_W = 841.89
  const PAGE_H = 595.28
  const objects = []

  // 1: Catalog, 2: Pages, 3: Font Regular (Helvetica), 4: Font Bold (Helvetica-Bold)
  const firstPageObjId = 5
  const pageObjIds = []

  for (let idx = 0; idx < pageStreams.length; idx += 1) {
    const pageObjId = firstPageObjId + idx * 2
    const contentObjId = pageObjId + 1
    pageObjIds.push(pageObjId)

    const streamContent = pageStreams[idx]
    objects.push({
      id: pageObjId,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>`
    })
    objects.push({
      id: contentObjId,
      body: `<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream`
    })
  }

  const headerObjects = [
    {
      id: 1,
      body: '<< /Type /Catalog /Pages 2 0 R >>'
    },
    {
      id: 2,
      body: `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>`
    },
    {
      id: 3,
      body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
    },
    {
      id: 4,
      body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
    }
  ]

  const allObjects = [...headerObjects, ...objects].sort((a, b) => a.id - b.id)
  const chunks = []
  const offsets = [0]
  let currentOffset = 0

  const pushAscii = (str) => {
    const bytes = new Uint8Array(str.length)
    for (let i = 0; i < str.length; i += 1) {
      bytes[i] = str.charCodeAt(i) & 0xff
    }
    chunks.push(bytes)
    currentOffset += bytes.length
  }

  pushAscii('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')

  for (const obj of allObjects) {
    offsets[obj.id] = currentOffset
    pushAscii(`${obj.id} 0 obj\n${obj.body}\nendobj\n`)
  }

  const xrefOffset = currentOffset
  const totalObjCount = allObjects.length + 1
  pushAscii(`xref\n0 ${totalObjCount}\n`)
  pushAscii('0000000000 65535 f \n')
  for (let id = 1; id < totalObjCount; id += 1) {
    const off = String(offsets[id] || 0).padStart(10, '0')
    pushAscii(`${off} 00000 n \n`)
  }

  pushAscii(
    `trailer\n<< /Size ${totalObjCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  )

  const output = new Uint8Array(currentOffset)
  let ptr = 0
  for (const chunk of chunks) {
    output.set(chunk, ptr)
    ptr += chunk.length
  }
  return output
}

/**
 * Exporta el listado activo del Consolidado Mensual de Horas de App Web a un
 * archivo PDF (.pdf) descargado directamente en el navegador.
 *
 * @param {Object} params
 * @param {Object} params.summary - Objeto `activeMonthlySummary`
 * @param {Array<Object>} params.tasks - Lista `filteredMonthlyAuditTasks`
 * @param {Object|null} [params.lockedDeveloper=null] - `resolvedLockedDevSummary`
 * @param {Array<Object>} [params.developers=[]] - `activeMonthlyDevelopersWithHours`
 * @param {string} [params.searchQuery=''] - Filtro de búsqueda activo
 */
export function exportAppWebMonthlyAuditToPdf({
  summary,
  tasks = [],
  lockedDeveloper = null,
  developers = [],
  searchQuery = ''
} = {}) {
  if (!summary) return

  const safeTasks = Array.isArray(tasks) ? tasks : []
  const totalExportNetMs = safeTasks.reduce((acc, t) => acc + (Number(t?.netMs) || 0), 0)
  const totalExportFormatted = formatMsAsHoursMinutes(totalExportNetMs)
  const tasksWithHoursCount = safeTasks.filter((t) => (Number(t?.netMs) || 0) > 0).length

  const PAGE_W = 841.89
  const PAGE_H = 595.28
  const MARGIN_X = 28
  const CONTENT_W = PAGE_W - MARGIN_X * 2 // 785.89pt

  // Columnas de la tabla (suman 785.89pt)
  const COLS = [
    { key: 'idx', label: '#', x: MARGIN_X, w: 28, align: 'center' },
    { key: 'taskId', label: 'TASK ID', x: MARGIN_X + 28, w: 74, align: 'left' },
    { key: 'taskName', label: 'TAREA / HISTORIA DE USUARIO (HU)', x: MARGIN_X + 102, w: 312, align: 'left' },
    { key: 'sprint', label: 'SPRINT', x: MARGIN_X + 414, w: 108, align: 'left' },
    { key: 'assignee', label: 'RESPONSABLE', x: MARGIN_X + 522, w: 118, align: 'left' },
    { key: 'status', label: 'ESTADO', x: MARGIN_X + 640, w: 78, align: 'left' },
    { key: 'hours', label: 'HORAS NETAS', x: MARGIN_X + 718, w: 67.89, align: 'right' }
  ]

  // Pre-calcular filas con wrap de hasta 2 líneas en el título de la HU
  const preparedRows = safeTasks.map((t, index) => {
    const cleanTid = t?.taskId && t.taskId !== '—' ? `#${t.taskId}` : '—'
    const nameLines = wrapTextLines(t?.taskName || 'Tarea sin título', COLS[2].w - 12, 8.5, 2)
    const cleanSprint = fitTextToWidth(
      formatCleanSprintTitle(t?.sprintName || '') || String(t?.sprintName || '—'),
      COLS[3].w - 10,
      8.2
    )
    const cleanAssignee = fitTextToWidth(
      t?.assigneesLabel || 'Sin responsable',
      COLS[4].w - 10,
      8.2
    )
    const cleanStatus = fitTextToWidth(t?.statusLabel || '—', COLS[5].w - 10, 8.2)
    const formattedHours = String(t?.formattedNetHours || '0h 0m')
    const hasHours = (Number(t?.netMs) || 0) > 0
    const rowHeight = nameLines.length > 1 ? 26 : 18.5

    return {
      idxLabel: String(index + 1),
      cleanTid,
      nameLines,
      cleanSprint,
      cleanAssignee,
      cleanStatus,
      formattedHours,
      hasHours,
      rowHeight
    }
  })

  // Paginar dinámicamente según el alto real de cada fila
  const pages = []
  let cursor = 0
  let pageIndex = 0

  while (cursor < preparedRows.length || pageIndex === 0) {
    const isFirstPage = pageIndex === 0
    const tableTopY = isFirstPage ? PAGE_H - 134 : PAGE_H - 76
    const minBottomY = 56
    let availableHeight = tableTopY - 22 - minBottomY

    const pageRows = []
    while (cursor < preparedRows.length) {
      const candidate = preparedRows[cursor]
      if (pageRows.length > 0 && availableHeight < candidate.rowHeight) {
        break
      }
      pageRows.push(candidate)
      availableHeight -= candidate.rowHeight
      cursor += 1
    }

    pages.push({
      isFirstPage,
      tableTopY,
      rows: pageRows
    })
    pageIndex += 1
    if (cursor >= preparedRows.length) break
  }

  const totalPages = pages.length
  const badgeText = lockedDeveloper
    ? `APP WEB · AUDITORÍA INDIVIDUAL DE HORAS — ${lockedDeveloper.name.toUpperCase()}`
    : 'APP WEB · AUDITORÍA MENSUAL DE HORAS (SIN TAREAS REPETIDAS)'
  const periodTitle =
    summary.dropdownOptionLabel || summary.fullMonthHeaderLabel || summary.monthLabel || 'Consolidado Mensual'
  const devBreakdownText =
    !lockedDeveloper && Array.isArray(developers) && developers.length > 0
      ? `RESUMEN POR INTEGRANTE:   ${developers
          .map(
            (d) =>
              `${d.name} ${d.formattedHours} (${d.formattedSharePercent || String(d.sharePercent || 0).replace('.', ',')}%)`
          )
          .join('   ·   ')}`
      : lockedDeveloper
        ? `INTEGRANTE AUDITADO:   ${lockedDeveloper.name} · ${lockedDeveloper.formattedHours} (${lockedDeveloper.formattedSharePercent || '0,0'}% del total mensual)`
        : 'RESUMEN POR INTEGRANTE:   Sin horas registradas en este período'

  const pageStreams = pages.map((page, pIdx) => {
    const cmds = []

    const drawRect = (x, y, w, h, fillRgb, strokeRgb = null) => {
      cmds.push('q')
      if (fillRgb) cmds.push(`${fillRgb[0]} ${fillRgb[1]} ${fillRgb[2]} rg`)
      if (strokeRgb) {
        cmds.push(`${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG`)
        cmds.push('0.6 w')
      }
      const op = fillRgb && strokeRgb ? 'B' : fillRgb ? 'f' : 'S'
      cmds.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${op}`)
      cmds.push('Q')
    }

    const drawText = (text, x, y, fontKey, fontSize, rgb = [0.06, 0.09, 0.16], align = 'left', boxW = 0) => {
      const raw = String(text ?? '')
      let drawX = x
      if (align === 'right' && boxW > 0) {
        const w = estimateTextWidthPt(raw, fontSize)
        drawX = x + Math.max(0, boxW - w)
      } else if (align === 'center' && boxW > 0) {
        const w = estimateTextWidthPt(raw, fontSize)
        drawX = x + Math.max(0, (boxW - w) / 2)
      }
      cmds.push('BT')
      cmds.push(`/${fontKey} ${fontSize} Tf`)
      cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg`)
      cmds.push(`1 0 0 1 ${drawX.toFixed(2)} ${y.toFixed(2)} Tm`)
      cmds.push(`${toPdfWinAnsiHex(raw)} Tj`)
      cmds.push('ET')
    }

    if (page.isFirstPage) {
      // Banner principal oscuro (#0B0F19)
      const headerBoxY = PAGE_H - 96
      drawRect(MARGIN_X, headerBoxY, CONTENT_W, 72, [0.043, 0.059, 0.098], [0.12, 0.16, 0.23])
      // Franja lateral cyan (#00D4FF)
      drawRect(MARGIN_X, headerBoxY, 4.5, 72, [0.0, 0.831, 1.0])

      drawText(badgeText, MARGIN_X + 14, PAGE_H - 42, 'F2', 8.5, [0.0, 0.831, 1.0])
      drawText(
        fitTextToWidth(periodTitle, CONTENT_W - 220, 13),
        MARGIN_X + 14,
        PAGE_H - 61,
        'F2',
        13,
        [1, 1, 1]
      )

      const statsLine = `${safeTasks.length} tareas únicas (${tasksWithHoursCount} con horas)   ·   ${summary.omittedDuplicateTaskCount || 0} duplicadas omitidas${
        searchQuery && searchQuery.trim() ? `   ·   Filtro: "${searchQuery.trim()}"` : ''
      }`
      drawText(
        fitTextToWidth(statsLine, CONTENT_W - 220, 8.5),
        MARGIN_X + 14,
        PAGE_H - 78,
        'F1',
        8.5,
        [0.639, 0.902, 0.208]
      )

      // Caja derecha con Horas Netas Totales
      const kpiBoxW = 165
      const kpiBoxX = MARGIN_X + CONTENT_W - kpiBoxW - 12
      drawRect(kpiBoxX, headerBoxY + 11, kpiBoxW, 50, [0.067, 0.094, 0.153], [0.0, 0.831, 1.0])
      drawText('HORAS NETAS DEL MES', kpiBoxX + 10, headerBoxY + 44, 'F2', 7.5, [0.75, 0.82, 0.9], 'right', kpiBoxW - 20)
      drawText(totalExportFormatted, kpiBoxX + 10, headerBoxY + 21, 'F2', 16, [0.0, 0.831, 1.0], 'right', kpiBoxW - 20)

      // Barra de Resumen por Integrante
      const devBarY = PAGE_H - 122
      drawRect(MARGIN_X, devBarY, CONTENT_W, 20, [0.067, 0.094, 0.153], [0.15, 0.2, 0.3])
      drawText(
        fitTextToWidth(devBreakdownText, CONTENT_W - 20, 8.2),
        MARGIN_X + 10,
        devBarY + 6.5,
        'F2',
        8.2,
        [0.91, 0.94, 0.98]
      )
    } else {
      // Cabecera compacta en páginas siguientes
      const compactY = PAGE_H - 58
      drawRect(MARGIN_X, compactY, CONTENT_W, 34, [0.043, 0.059, 0.098], [0.12, 0.16, 0.23])
      drawRect(MARGIN_X, compactY, 4, 34, [0.0, 0.831, 1.0])
      drawText(
        fitTextToWidth(`${badgeText}  —  ${periodTitle}`, CONTENT_W - 160, 9.5),
        MARGIN_X + 12,
        compactY + 13,
        'F2',
        9.5,
        [1, 1, 1]
      )
      drawText(
        `Total: ${totalExportFormatted}`,
        MARGIN_X + CONTENT_W - 140,
        compactY + 13,
        'F2',
        9.5,
        [0.0, 0.831, 1.0],
        'right',
        128
      )
    }

    // Cabecera de Tabla
    const thY = page.tableTopY - 20
    drawRect(MARGIN_X, thY, CONTENT_W, 20, [0.067, 0.094, 0.153], [0.18, 0.23, 0.33])
    for (const col of COLS) {
      drawText(
        col.label,
        col.x + 5,
        thY + 6.5,
        'F2',
        7.8,
        [0.72, 0.79, 0.88],
        col.align,
        col.w - 10
      )
    }

    // Filas de la tabla
    let currentY = thY
    page.rows.forEach((row, rIdx) => {
      currentY -= row.rowHeight
      const isEven = rIdx % 2 === 0
      const bgRgb = isEven ? [0.98, 0.988, 0.996] : [0.945, 0.961, 0.976]
      drawRect(MARGIN_X, currentY, CONTENT_W, row.rowHeight, bgRgb, [0.86, 0.89, 0.93])

      const textBaseY =
        row.nameLines.length > 1
          ? currentY + row.rowHeight - 10.5
          : currentY + 5.8

      // #
      drawText(
        row.idxLabel,
        COLS[0].x + 3,
        textBaseY,
        'F1',
        8,
        [0.35, 0.42, 0.52],
        'center',
        COLS[0].w - 6
      )
      // Task ID
      drawText(
        fitTextToWidth(row.cleanTid, COLS[1].w - 10, 8.2),
        COLS[1].x + 5,
        textBaseY,
        'F2',
        8.2,
        [0.01, 0.45, 0.72]
      )
      // Tarea / HU (1 o 2 líneas)
      row.nameLines.forEach((lineStr, lIdx) => {
        drawText(
          lineStr,
          COLS[2].x + 5,
          textBaseY - lIdx * 10,
          lIdx === 0 ? 'F2' : 'F1',
          8.3,
          [0.06, 0.09, 0.16]
        )
      })
      // Sprint
      drawText(row.cleanSprint, COLS[3].x + 5, textBaseY, 'F1', 8.1, [0.22, 0.28, 0.37])
      // Responsable
      drawText(row.cleanAssignee, COLS[4].x + 5, textBaseY, 'F1', 8.1, [0.12, 0.16, 0.23])
      // Estado
      drawText(row.cleanStatus, COLS[5].x + 5, textBaseY, 'F2', 8, [0.2, 0.27, 0.36])
      // Horas Netas
      drawText(
        row.formattedHours,
        COLS[6].x + 5,
        textBaseY,
        'F2',
        8.5,
        row.hasHours ? [0.01, 0.45, 0.72] : [0.55, 0.62, 0.7],
        'right',
        COLS[6].w - 10
      )
    })

    // Si es la última página, dibujar fila de TOTAL CONSOLIDADO
    if (pIdx === totalPages - 1) {
      currentY -= 21
      drawRect(MARGIN_X, currentY, CONTENT_W, 21, [0.043, 0.059, 0.098], [0.12, 0.16, 0.23])
      drawText(
        `TOTAL CONSOLIDADO (${safeTasks.length} HUs / tareas únicas validadas)`,
        MARGIN_X + 10,
        currentY + 6.8,
        'F2',
        8.8,
        [1, 1, 1]
      )
      drawText(
        totalExportFormatted,
        COLS[6].x + 5,
        currentY + 6.5,
        'F2',
        9.8,
        [0.0, 0.831, 1.0],
        'right',
        COLS[6].w - 10
      )
    }

    // Pie de página
    drawText(
      'EPIC Technology Developers · Auditoría de Horas App Web (Regla Cero Doble Conteo por Task ID)',
      MARGIN_X,
      18,
      'F1',
      7.5,
      [0.45, 0.52, 0.6]
    )
    drawText(
      `Página ${pIdx + 1} de ${totalPages}`,
      MARGIN_X + CONTENT_W - 90,
      18,
      'F2',
      7.8,
      [0.35, 0.42, 0.52],
      'right',
      90
    )

    return cmds.join('\n')
  })

  const pdfBytes = compileLandscapeA4PdfBinary(pageStreams)
  const blob = new Blob([pdfBytes], { type: 'application/pdf' })
  const filename = buildExportFilename(summary, lockedDeveloper, 'pdf')
  triggerBrowserDownload(blob, filename)
}
