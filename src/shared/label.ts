import JsBarcode from 'jsbarcode'
import { Money } from './money'
import type { PaperWidthMm } from './receipt'
import { escapeHtml } from './receiptHtml'
import { LABEL_MAX_COPIES } from './labelLimits'
// Thinnest bar a common 203 dpi thermal printer prints cleanly; confirm on the real printer.
export const MIN_MODULE_MM = 0.25
// One dot at 203 dpi; bars are whole dots wide so every bar of a width prints the same.
export const DOT_MM = 0.125
export const PRINTABLE_WIDTH_MM: Record<PaperWidthMm, number> = { 58: 48, 80: 72 }

const QUIET_ZONE_MODULES = 10
const BAR_HEIGHT_MM = 12

export interface LabelData {
  name: string
  priceCents: number
  barcode: string
}

export class LabelError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LabelError'
  }
}

export function encodeCode128(barcode: string): string {
  if (barcode === '') {
    throw new LabelError('This product has no barcode to print')
  }
  // Space to tilde is printable ASCII, the only text a Code 128 label should carry.
  if (!/^[ -~]+$/.test(barcode)) {
    throw new LabelError(
      `Barcode "${barcode}" can't be printed: only English letters, digits and symbols fit a barcode label`
    )
  }
  const target: { encodings?: { data: string }[] } = {}
  let isValid = true
  JsBarcode(target, barcode, {
    format: 'CODE128',
    valid: (valid) => {
      isValid = valid
    }
  })
  if (!isValid || !target.encodings) {
    throw new LabelError(`Barcode "${barcode}" can't be encoded as Code 128`)
  }
  return target.encodings.map((encoding) => encoding.data).join('')
}

export function moduleWidthMm(moduleCount: number, paperWidthMm: PaperWidthMm): number {
  const totalModules = moduleCount + 2 * QUIET_ZONE_MODULES
  const width = Math.floor(PRINTABLE_WIDTH_MM[paperWidthMm] / DOT_MM / totalModules) * DOT_MM
  if (width < MIN_MODULE_MM) {
    const hint = paperWidthMm === 58 ? '; try 80 mm paper' : ''
    throw new LabelError(`This barcode is too long to print on ${paperWidthMm} mm paper${hint}`)
  }
  return width
}

function formatLabelPrice(priceCents: number): string {
  const isWholeBaht = priceCents % 100 === 0
  const amount = Money.fromCents(priceCents)
    .toBaht()
    .toLocaleString('en-US', {
      minimumFractionDigits: isWholeBaht ? 0 : 2,
      maximumFractionDigits: 2
    })
  return `${amount} บาท`
}

function barcodeSvg(modules: string, moduleMm: number): string {
  const widthMm = (modules.length + 2 * QUIET_ZONE_MODULES) * moduleMm
  const bars = [...modules.matchAll(/1+/g)].map(
    (bar) =>
      `<rect x="${(QUIET_ZONE_MODULES + bar.index) * moduleMm}" y="0" width="${bar[0].length * moduleMm}" height="${BAR_HEIGHT_MM}"/>`
  )
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${BAR_HEIGHT_MM}mm" viewBox="0 0 ${widthMm} ${BAR_HEIGHT_MM}" shape-rendering="crispEdges">${bars.join('')}</svg>`
}

export function buildLabelHtml(
  data: LabelData,
  paperWidthMm: PaperWidthMm,
  copies: number
): string {
  if (!Number.isInteger(copies) || copies < 1 || copies > LABEL_MAX_COPIES) {
    throw new LabelError(`Copies must be a whole number from 1 to ${LABEL_MAX_COPIES}`)
  }
  const modules = encodeCode128(data.barcode)
  const svg = barcodeSvg(modules, moduleWidthMm(modules.length, paperWidthMm))
  const label = `<div class="label">
<div class="name">${escapeHtml(data.name)}</div>
<div class="price">${formatLabelPrice(data.priceCents)}</div>
${svg}
<div class="digits">${escapeHtml(data.barcode)}</div>
</div>`

  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8">
<style>
@page { margin: 0; }
html, body { margin: 0; padding: 0; }
body {
  width: ${paperWidthMm}mm;
  box-sizing: border-box;
  padding: 2mm;
  font-family: 'Leelawadee UI', Tahoma, sans-serif;
  font-size: 12px;
  line-height: 1.4;
  color: #000;
  text-align: center;
}
.label {
  break-inside: avoid;
  page-break-inside: avoid;
}
.label + .label { margin-top: 3mm; padding-top: 3mm; border-top: 1px dashed #000; }
.name {
  font-size: 14px;
  font-weight: bold;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.price { font-size: 14px; }
svg { display: block; margin: 1mm auto 0; }
.digits { font-size: 12px; letter-spacing: 1px; }
</style>
</head>
<body>
${Array.from({ length: copies }, () => label).join('\n')}
</body>
</html>`
}
