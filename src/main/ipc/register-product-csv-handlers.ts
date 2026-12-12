import { ipcMain, dialog } from 'electron'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  applyProductImport,
  buildProductsCsv,
  ImportFileError,
  planProductImport,
  toImportPreview
} from '../database/repositories/product-csv-repository'
import { searchProducts } from '../database/repositories/product-repository'
import {
  MAX_IMPORT_FILE_BYTES,
  type ExportProductsResult,
  type ImportChooseResult,
  type ImportConfirmResult
} from '../../shared/productCsv'
import { toLocalDateString } from '../../shared/receiving'

interface PendingImport {
  importId: string
  text: string
  previewJson: string
}

export function registerProductCsvHandlers(db: BetterSQLite3Database): void {
  // Only the file the user chose last can be confirmed; the renderer just holds its id.
  let pending: PendingImport | null = null

  ipcMain.handle('products:exportCsv', async (): Promise<ExportProductsResult> => {
    const result = await dialog.showSaveDialog({
      title: 'Export products',
      defaultPath: `products-${toLocalDateString(new Date())}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    })
    if (result.canceled || !result.filePath) {
      return { status: 'CANCELLED' }
    }
    const csv = buildProductsCsv(db)
    const count = searchProducts(db).length
    // The BOM makes Excel read the file as UTF-8, so Thai names open correctly.
    fs.writeFileSync(result.filePath, '\uFEFF' + csv, 'utf-8')
    return { status: 'SAVED', count }
  })

  ipcMain.handle('products:importChoose', async (): Promise<ImportChooseResult> => {
    const result = await dialog.showOpenDialog({
      title: 'Import products',
      properties: ['openFile'],
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    })
    if (result.canceled || result.filePaths.length === 0) {
      return { status: 'CANCELLED' }
    }
    pending = null
    const [filePath] = result.filePaths
    if (fs.statSync(filePath).size > MAX_IMPORT_FILE_BYTES) {
      throw new Error(`File is larger than ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB`)
    }
    const text = fs.readFileSync(filePath, 'utf-8')
    try {
      const preview = toImportPreview(planProductImport(db, text))
      const importId = randomUUID()
      pending = { importId, text, previewJson: JSON.stringify(preview) }
      return { status: 'PREVIEW', preview: { ...preview, importId } }
    } catch (err) {
      if (err instanceof ImportFileError) {
        return { status: 'REJECTED', message: err.message }
      }
      throw err
    }
  })

  ipcMain.handle('products:importConfirm', (_event, importId: unknown): ImportConfirmResult => {
    if (pending === null || typeof importId !== 'string' || importId !== pending.importId) {
      throw new Error('Import is no longer available — choose the file again')
    }
    const plan = planProductImport(db, pending.text)
    const preview = toImportPreview(plan)
    const previewJson = JSON.stringify(preview)
    if (preview.counts.error > 0 || previewJson !== pending.previewJson) {
      // A new id, so a second click already sent with the old one can't import an unseen preview.
      pending = { importId: randomUUID(), text: pending.text, previewJson }
      return { status: 'CHANGED', preview: { ...preview, importId: pending.importId } }
    }
    const imported = applyProductImport(db, plan)
    pending = null
    return { status: 'IMPORTED', ...imported }
  })
}
