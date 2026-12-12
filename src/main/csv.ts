function escapeCsvField(value: string): string {
  // Neutralize spreadsheet formula injection: a field a spreadsheet would
  // evaluate gets a leading apostrophe, which Excel/LibreOffice treat as
  // "this is text".
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

export function toCsv(headers: string[], rows: string[][]): string {
  return [headers, ...rows].map((row) => row.map(escapeCsvField).join(',')).join('\r\n')
}

export class CsvParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CsvParseError'
  }
}

export function parseCsv(text: string): string[][] {
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let rowHasContent = false

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (inQuotes) {
      if (ch !== '"') {
        field += ch
      } else if (input[i + 1] === '"') {
        field += '"'
        i++
      } else {
        inQuotes = false
      }
      continue
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      rowHasContent = false
      continue
    }
    rowHasContent = true
    if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '"' && field === '') {
      inQuotes = true
    } else {
      field += ch
    }
  }

  if (inQuotes) {
    throw new CsvParseError('A quoted field is never closed')
  }
  if (rowHasContent) {
    row.push(field)
    rows.push(row)
  }
  return rows
}
