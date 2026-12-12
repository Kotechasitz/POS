import { ipcMain } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { LABEL_MAX_COPIES } from '../../shared/labelLimits'
import type { PrintResult, SaveTestPdfResult } from '../../shared/receipt'
import { printLabels, saveLabelPdf } from '../printing/label-printer'
import type { ReceiptPrinting } from '../printing/receipt-printer'

function checkProductId(productId: unknown): string {
  if (typeof productId !== 'string' || productId.trim().length === 0) {
    throw new TypeError(`Invalid product id: ${String(productId)}`)
  }
  return productId
}

// Only the product id and the copy count come from the renderer; the label is read from the database.
export function registerLabelHandlers(db: BetterSQLite3Database, printing: ReceiptPrinting): void {
  ipcMain.handle(
    'labels:print',
    (_event, productId: unknown, copies: unknown): Promise<PrintResult> => {
      const id = checkProductId(productId)
      if (
        typeof copies !== 'number' ||
        !Number.isInteger(copies) ||
        copies < 1 ||
        copies > LABEL_MAX_COPIES
      ) {
        throw new TypeError(
          `Copies must be a whole number from 1 to ${LABEL_MAX_COPIES}, got ${String(copies)}`
        )
      }
      return printLabels(db, printing, { productId: id, copies })
    }
  )

  ipcMain.handle('labels:savePdf', (_event, productId: unknown): Promise<SaveTestPdfResult> => {
    return saveLabelPdf(db, printing, checkProductId(productId))
  })
}
