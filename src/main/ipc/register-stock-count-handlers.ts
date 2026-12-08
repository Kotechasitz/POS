import { ipcMain } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  finishStockCount,
  getCurrentStock,
  getStockCountItems,
  listStockCounts
} from '../database/repositories/stock-count-repository'
import type {
  FinishStockCountInput,
  StockCountItemRecord,
  StockCountSummary
} from '../../shared/stockCount'

function assertId(id: unknown, label: string): asserts id is string {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error(`Invalid ${label}: ${String(id)}`)
  }
}

export function registerStockCountHandlers(db: BetterSQLite3Database): void {
  // finishStockCount checks every field of the input itself.
  ipcMain.handle('stockCount:finish', (_event, input: unknown): StockCountSummary =>
    finishStockCount(db, input as FinishStockCountInput)
  )

  ipcMain.handle('stockCount:list', (): StockCountSummary[] => listStockCounts(db))

  ipcMain.handle('stockCount:items', (_event, countId: unknown): StockCountItemRecord[] => {
    assertId(countId, 'stock count')
    return getStockCountItems(db, countId)
  })

  ipcMain.handle('stockCount:currentStock', (_event, productId: unknown): number => {
    assertId(productId, 'product')
    return getCurrentStock(db, productId)
  })
}
