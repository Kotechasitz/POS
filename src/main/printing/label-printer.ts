import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { buildLabelHtml, LabelError } from '../../shared/label'
import type { PaperWidthMm, PrintResult, SaveTestPdfResult } from '../../shared/receipt'
import type { ProductRecord } from '../../shared/product'
import { getProductById } from '../database/repositories/product-repository'
import { getReceiptSettings } from '../database/repositories/receipt-settings-repository'
import { printHtmlDocument, savePdfDocument, type ReceiptPrinting } from './receipt-printer'

type LabelFailure = { status: 'FAILED'; message: string }

function notFound(productId: string): LabelFailure {
  return { status: 'FAILED', message: `No product found with id "${productId}"` }
}

// Name, price and barcode come from the database; a barcode the label can't carry prints nothing.
function labelHtml(
  product: ProductRecord,
  paperWidthMm: PaperWidthMm,
  copies: number
): string | LabelFailure {
  try {
    return buildLabelHtml(
      { name: product.name, priceCents: product.priceCents, barcode: product.barcode },
      paperWidthMm,
      copies
    )
  } catch (err) {
    if (err instanceof LabelError) {
      return { status: 'FAILED', message: err.message }
    }
    throw err
  }
}

// No isReadyToPrint check: a label shows no shop name or address.
export async function printLabels(
  db: BetterSQLite3Database,
  printing: ReceiptPrinting,
  input: { productId: string; copies: number }
): Promise<PrintResult> {
  const product = getProductById(db, input.productId)
  if (!product) {
    return notFound(input.productId)
  }
  const { printerName, paperWidthMm } = getReceiptSettings(db)
  const html = labelHtml(product, paperWidthMm, input.copies)
  if (typeof html !== 'string') {
    return html
  }
  return printHtmlDocument(printing, { printerName, paperWidthMm }, html)
}

export async function saveLabelPdf(
  db: BetterSQLite3Database,
  printing: ReceiptPrinting,
  productId: string
): Promise<SaveTestPdfResult> {
  const product = getProductById(db, productId)
  if (!product) {
    return notFound(productId)
  }
  const { paperWidthMm } = getReceiptSettings(db)
  const html = labelHtml(product, paperWidthMm, 1)
  if (typeof html !== 'string') {
    return html
  }
  const safeBarcode = product.barcode.replace(/[^A-Za-z0-9_-]/g, '')
  return savePdfDocument(printing, paperWidthMm, html, `label-${safeBarcode}.pdf`)
}
