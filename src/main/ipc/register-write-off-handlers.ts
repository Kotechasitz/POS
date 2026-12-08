import { ipcMain } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { getWriteOffOptions, writeOffStock } from '../database/repositories/write-off-repository'
import type { WriteOffInput, WriteOffOptions, WriteOffRecord } from '../../shared/writeOffs'

export function registerWriteOffHandlers(db: BetterSQLite3Database): void {
  // writeOffStock checks every field of the input itself.
  ipcMain.handle('writeOffs:create', (_event, input: unknown): WriteOffRecord =>
    writeOffStock(db, input as WriteOffInput)
  )

  ipcMain.handle('writeOffs:options', (_event, productId: unknown): WriteOffOptions => {
    if (typeof productId !== 'string' || productId.trim().length === 0) {
      throw new Error(`Invalid product: ${String(productId)}`)
    }
    return getWriteOffOptions(db, productId)
  })
}
