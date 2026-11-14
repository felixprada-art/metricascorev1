/**
 * Adaptador ligero de CSV (sin dependencias pesadas).
 */
function splitCsvLine(line, delimiter = ',') {
  const result = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (char === delimiter && !inQuotes) {
      result.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }

  result.push(current.trim())
  return result
}

export const csvAdapter = {
  parse(csvText, delimiter = ',') {
    const lines = String(csvText ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)

    if (lines.length < 2) return []

    const headers = splitCsvLine(lines[0], delimiter).map((h) => h.toLowerCase())

    return lines.slice(1).map((line) => {
      const values = splitCsvLine(line, delimiter)
      return headers.reduce((row, header, index) => {
        row[header] = values[index] ?? ''
        return row
      }, {})
    })
  },

  serialize(rows = [], columns = ['name', 'category', 'value', 'unit', 'recordedAt']) {
    const headerLine = columns.join(',')
    const bodyLines = rows.map((row) =>
      columns
        .map((col) => `"${String(row[col] ?? '').replace(/"/g, '""')}"`)
        .join(',')
    )
    return [headerLine, ...bodyLines].join('\n')
  }
}

