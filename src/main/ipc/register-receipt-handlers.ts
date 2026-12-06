import { ipcMain, dialog } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  getReceiptSettings,
  saveReceiptSettings,
  setReceiptLogo,
  storeReceiptLogo,
  readReceiptLogoDataUri
} from '../database/repositories/receipt-settings-repository'
import type {
  PrintResult,
  ReceiptSettings,
  ReceiptSettingsWithLogo,
  SaveTestPdfResult
} from '../../shared/receipt'
import {
  printReceipt,
  printTestReceipt,
  saveTestPdf,
  type ReceiptPrinting
} from '../printing/receipt-printer'

function withLogo(settings: ReceiptSettings): ReceiptSettingsWithLogo {
  return { settings, logoDataUri: readReceiptLogoDataUri(settings.logoFilename) }
}

export function registerReceiptHandlers(
  db: BetterSQLite3Database,
  printing: ReceiptPrinting
): void {
  ipcMain.handle('receipt:getSettings', (): ReceiptSettingsWithLogo => {
    return withLogo(getReceiptSettings(db))
  })

  ipcMain.handle('receipt:saveSettings', (_event, input: unknown): ReceiptSettings => {
    return saveReceiptSettings(db, input)
  })

  ipcMain.handle('receipt:chooseLogo', async (): Promise<ReceiptSettingsWithLogo | null> => {
    const result = await dialog.showOpenDialog({
      title: 'Select receipt logo',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
      properties: ['openFile']
    })
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return withLogo(storeReceiptLogo(db, result.filePaths[0]))
  })

  ipcMain.handle('receipt:removeLogo', (): ReceiptSettings => {
    return setReceiptLogo(db, null)
  })

  // The printers the calling window can print to.
  ipcMain.handle('receipt:listPrinters', async (event): Promise<string[]> => {
    return (await event.sender.getPrintersAsync()).map((printer) => printer.name)
  })

  // Only the sale id and the copy flag come from the renderer; every printed figure is read here.
  ipcMain.handle(
    'receipt:print',
    (_event, saleId: unknown, copy: unknown): Promise<PrintResult> => {
      if (typeof saleId !== 'string' || saleId.trim().length === 0) {
        throw new TypeError(`Invalid sale id: ${String(saleId)}`)
      }
      if (typeof copy !== 'boolean') {
        throw new TypeError(`Invalid copy flag: ${String(copy)}`)
      }
      return printReceipt(db, printing, saleId, copy)
    }
  )

  ipcMain.handle('receipt:printTest', (): Promise<PrintResult> => {
    return printTestReceipt(db, printing)
  })

  ipcMain.handle('receipt:saveTestPdf', (): Promise<SaveTestPdfResult> => {
    return saveTestPdf(db, printing)
  })
}
