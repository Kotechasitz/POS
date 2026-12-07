import { ipcMain } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  getExpiringStock,
  receiveStock,
  updateReceiptDetails
} from '../database/repositories/receiving-repository'
import type { ProductRecord } from '../../shared/product'
import {
  toLocalDateString,
  type ExpiringStockRow,
  type ReceiptDetails,
  type ReceiptDetailsInput,
  type ReceiveStockInput
} from '../../shared/receiving'

// The repository checks every field itself; only the argument shapes are checked here.
export function registerReceivingHandlers(db: BetterSQLite3Database): void {
  ipcMain.handle('receiving:receive', (_event, input: unknown): ProductRecord => {
    if (typeof input !== 'object' || input === null) {
      throw new Error('Invalid receive input')
    }
    return receiveStock(db, input as ReceiveStockInput)
  })

  ipcMain.handle(
    'receiving:updateDetails',
    (_event, receiptId: unknown, details: unknown): ReceiptDetails => {
      if (typeof receiptId !== 'string' || receiptId.trim().length === 0) {
        throw new Error('Invalid receipt')
      }
      if (typeof details !== 'object' || details === null) {
        throw new Error('Invalid receipt details')
      }
      return updateReceiptDetails(db, receiptId, details as ReceiptDetailsInput)
    }
  )

  // With no `today`, the machine's local calendar day is used.
  ipcMain.handle(
    'receiving:expiring',
    (_event, windowDays: unknown, today?: unknown): ExpiringStockRow[] =>
      getExpiringStock(
        db,
        today === undefined ? toLocalDateString(new Date()) : (today as string),
        windowDays as number
      )
  )
}
