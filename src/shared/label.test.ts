import { describe, it, expect } from 'vitest'
import JsBarcode from 'jsbarcode'
import {
  DOT_MM,
  LabelError,
  MIN_MODULE_MM,
  buildLabelHtml,
  encodeCode128,
  moduleWidthMm,
  type LabelData
} from './label'

const CAT_FOOD: LabelData = { name: 'Cat Food 1 kg', priceCents: 8500, barcode: '8851234567890' }

function occurrences(text: string, part: string): number {
  return text.split(part).length - 1
}

describe('encodeCode128', () => {
  it('encodeCode128 returns only 1 and 0 and starts with the start-code pattern for a 13-digit barcode', () => {
    const target: { encodings?: { data: string }[] } = {}
    JsBarcode(target, '8851234567890', { format: 'CODE128' })

    const modules = encodeCode128('8851234567890')

    expect(modules).toMatch(/^[01]+$/)
    expect(modules).toHaveLength(123)
    expect(modules).toBe(target.encodings?.map((encoding) => encoding.data).join(''))
    expect(modules.startsWith('11010')).toBe(true)
    expect(modules.endsWith('1100011101011')).toBe(true)
  })

  it('encodeCode128 rejects an empty barcode, Thai text and control characters with a LabelError', () => {
    const tab = String.fromCharCode(9)
    const del = String.fromCharCode(0x7f)
    for (const barcode of ['', 'แมว123', `AB${tab}C`, `AB${del}C`]) {
      expect(() => encodeCode128(barcode)).toThrow(LabelError)
    }
  })
})

describe('moduleWidthMm', () => {
  it('moduleWidthMm fits a 13-digit barcode on 58 mm at 0.25 mm or more, and is wider on 80 mm than on 58 mm', () => {
    const moduleCount = encodeCode128('8851234567890').length

    const on58 = moduleWidthMm(moduleCount, 58)
    const on80 = moduleWidthMm(moduleCount, 80)

    expect(on58).toBeGreaterThanOrEqual(MIN_MODULE_MM)
    expect(on80).toBeGreaterThan(on58)
    expect(Number.isInteger(on58 / DOT_MM)).toBe(true)
    expect(Number.isInteger(on80 / DOT_MM)).toBe(true)
    expect([on58, on80]).toEqual([0.25, 0.5])
  })

  it('moduleWidthMm rejects 20 uppercase letters on 58 mm but accepts them on 80 mm', () => {
    const moduleCount = encodeCode128('ABCDEFGHIJKLMNOPQRST').length

    expect(moduleCount).toBe(255)
    expect(() => moduleWidthMm(moduleCount, 58)).toThrow(LabelError)
    expect(() => moduleWidthMm(moduleCount, 58)).toThrow('try 80 mm paper')
    expect(moduleWidthMm(moduleCount, 80)).toBe(0.25)
  })
})

describe('buildLabelHtml', () => {
  it('buildLabelHtml repeats the label once per copy, separated for cutting', () => {
    const html = buildLabelHtml(CAT_FOOD, 58, 3)

    expect(occurrences(html, '<div class="label">')).toBe(3)
    expect(occurrences(html, '<svg ')).toBe(3)
    expect(html).toContain('.label + .label')
    expect(html).toContain('dashed')
  })

  it('buildLabelHtml escapes the product name', () => {
    const html = buildLabelHtml({ ...CAT_FOOD, name: '<b>Cat & Dog</b>' }, 58, 1)

    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;b&gt;Cat &amp; Dog&lt;/b&gt;')
  })

  it('buildLabelHtml formats the price', () => {
    expect(buildLabelHtml({ ...CAT_FOOD, priceCents: 8500 }, 58, 1)).toContain('>85 บาท<')
    expect(buildLabelHtml({ ...CAT_FOOD, priceCents: 125000 }, 58, 1)).toContain('>1,250 บาท<')
    expect(buildLabelHtml({ ...CAT_FOOD, priceCents: 8550 }, 58, 1)).toContain('>85.50 บาท<')
  })

  it('buildLabelHtml throws LabelError for a barcode that cannot be printed', () => {
    expect(() => buildLabelHtml({ ...CAT_FOOD, barcode: 'แมว' }, 80, 1)).toThrow(LabelError)
    expect(() => buildLabelHtml({ ...CAT_FOOD, barcode: 'ABCDEFGHIJKLMNOPQRST' }, 58, 1)).toThrow(
      LabelError
    )
  })

  it('buildLabelHtml draws one 12 mm bar per run of 1s with the digits below, in the receipt font', () => {
    const modules = encodeCode128(CAT_FOOD.barcode)
    const bars = modules.match(/1+/g) ?? []

    const html = buildLabelHtml(CAT_FOOD, 58, 1)

    expect(occurrences(html, '<rect ')).toBe(bars.length)
    expect(occurrences(html, 'height="12"')).toBe(bars.length)
    expect(html).toContain('height="12mm"')
    expect(html).toContain('<div class="digits">8851234567890</div>')
    expect(html.indexOf('<svg ')).toBeLessThan(html.indexOf('class="digits"'))
    expect(html).toContain("font-family: 'Leelawadee UI', Tahoma, sans-serif")
    expect(html).toContain('-webkit-line-clamp: 2')
  })

  it('buildLabelHtml rejects copies outside 1 to 50', () => {
    for (const copies of [0, 51, 1.5]) {
      expect(() => buildLabelHtml(CAT_FOOD, 58, copies)).toThrow(LabelError)
    }
    expect(() => buildLabelHtml(CAT_FOOD, 58, 50)).not.toThrow()
  })

  it('buildLabelHtml keeps each label on one page when the driver paginates', () => {
    const labelRule = buildLabelHtml(CAT_FOOD, 58, 2).match(/^\.label \{[^}]*\}/m)?.[0] ?? ''

    expect(labelRule).toMatch(/^\s*break-inside: avoid;$/m)
    expect(labelRule).toMatch(/^\s*page-break-inside: avoid;$/m)
  })
})
