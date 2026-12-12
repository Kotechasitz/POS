import { describe, it, expect } from 'vitest'
import { toCsv, parseCsv, CsvParseError } from './csv'

describe('toCsv', () => {
  it('joins headers and rows with commas and CRLF line endings', () => {
    const csv = toCsv(['A', 'B'], [['1', '2'], ['3', '4']])
    expect(csv).toBe('A,B\r\n1,2\r\n3,4')
  })

  it('leaves a plain field unquoted', () => {
    expect(toCsv(['H'], [['plain']])).toBe('H\r\nplain')
  })

  it('quotes a field containing a comma', () => {
    expect(toCsv(['H'], [['a,b']])).toBe('H\r\n"a,b"')
  })

  it('quotes a field containing a double-quote, doubling the internal quote', () => {
    expect(toCsv(['H'], [['say "hi"']])).toBe('H\r\n"say ""hi"""')
  })

  it('quotes a field containing a line break', () => {
    expect(toCsv(['H'], [['line1\nline2']])).toBe('H\r\n"line1\nline2"')
  })

  it('quotes a field containing both a comma and a quote together', () => {
    expect(toCsv(['H'], [['Chips, "BBQ" flavor']])).toBe('H\r\n"Chips, ""BBQ"" flavor"')
  })

  it('handles an empty rows array, producing just the header line', () => {
    expect(toCsv(['A', 'B'], [])).toBe('A,B')
  })

  it('prefixes a field starting with "=" with a leading apostrophe to prevent formula injection', () => {
    expect(toCsv(['H'], [['=SUM(A1:A9)']])).toBe("H\r\n'=SUM(A1:A9)")
  })

  it('prefixes a field starting with "+" with a leading apostrophe to prevent formula injection', () => {
    expect(toCsv(['H'], [['+1234']])).toBe("H\r\n'+1234")
  })

  it('prefixes a field starting with "-" with a leading apostrophe to prevent formula injection', () => {
    expect(toCsv(['H'], [['-1234']])).toBe("H\r\n'-1234")
  })

  it('prefixes a field starting with "@" with a leading apostrophe to prevent formula injection', () => {
    expect(toCsv(['H'], [['@SUM(1)']])).toBe("H\r\n'@SUM(1)")
  })

  it('leaves a normal field with no leading special character untouched', () => {
    expect(toCsv(['H'], [['Coke Zero']])).toBe('H\r\nCoke Zero')
  })
})

describe('parseCsv', () => {
  it('parseCsv reads quoted fields with commas, doubled quotes and line breaks', () => {
    expect(parseCsv('a,"b,1","say ""hi""","x\r\ny"')).toEqual([['a', 'b,1', 'say "hi"', 'x\r\ny']])
  })

  it('parseCsv accepts CRLF, LF and a leading BOM and ignores one final line break', () => {
    const expected = [
      ['A', 'B'],
      ['1', '2']
    ]
    expect(parseCsv('A,B\r\n1,2\r\n')).toEqual(expected)
    expect(parseCsv('A,B\n1,2\n')).toEqual(expected)
    expect(parseCsv('A,B\r1,2\r')).toEqual(expected)
    expect(parseCsv('\uFEFFA,B\r\n1,2')).toEqual(expected)
  })

  it('parseCsv keeps empty fields and rows made only of empty fields', () => {
    expect(parseCsv('a,,c\r\n,,\r\n')).toEqual([
      ['a', '', 'c'],
      ['', '', '']
    ])
  })

  it('parseCsv throws CsvParseError when a quote is left open', () => {
    expect(() => parseCsv('a,"b\r\nc,d')).toThrow(CsvParseError)
  })

  it('parseCsv reads back what toCsv wrote', () => {
    const headers = ['Name', 'Note']
    const rows = [
      ['Dog, "Treats"', 'line1\nline2'],
      ['อาหารแมว 1 กก.', 'say "hi"\r\nbye'],
      ['', 'plain']
    ]
    expect(parseCsv(toCsv(headers, rows))).toEqual([headers, ...rows])
  })
})
