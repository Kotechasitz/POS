import { ipcMain } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  createProduct,
  updateProduct,
  searchProducts,
  getProductByBarcode
} from '../database/repositories/product-repository'
import { getStockHistory } from '../database/repositories/stock-history-repository'
import { getRepackLink, repackProduct } from '../database/repositories/repack-repository'
import type { CreateProductInput, ProductRecord, UpdateProductInput } from '../../shared/product'
import type { StockHistoryEntry } from '../../shared/stockHistory'
import type { RepackInput, RepackLink, RepackResult } from '../../shared/repack'

export function registerProductHandlers(db: BetterSQLite3Database): void {
  ipcMain.handle('products:list', (_event, query?: string): ProductRecord[] => {
    return searchProducts(db, query)
  })

  ipcMain.handle('products:create', (_event, input: CreateProductInput): ProductRecord => {
    return createProduct(db, input)
  })

  ipcMain.handle('products:update', (_event, id: string, input: UpdateProductInput): ProductRecord => {
    return updateProduct(db, id, input)
  })

  ipcMain.handle('products:getByBarcode', (_event, barcode: string): ProductRecord | null => {
    return getProductByBarcode(db, barcode) ?? null
  })

  ipcMain.handle('products:stockHistory', (_event, productId: unknown): StockHistoryEntry[] => {
    if (typeof productId !== 'string' || productId.trim().length === 0) {
      throw new Error(`Invalid product id: ${String(productId)}`)
    }
    return getStockHistory(db, productId)
  })

  ipcMain.handle('products:getRepackLink', (_event, bulkProductId: unknown): RepackLink | null => {
    if (typeof bulkProductId !== 'string' || bulkProductId.trim().length === 0) {
      throw new Error(`Invalid product id: ${String(bulkProductId)}`)
    }
    return getRepackLink(db, bulkProductId)
  })

  // repackProduct checks every field itself; only the object shape is checked here.
  ipcMain.handle('products:repack', (_event, input: unknown): RepackResult => {
    if (typeof input !== 'object' || input === null) {
      throw new Error('Invalid repack input')
    }
    return repackProduct(db, input as RepackInput)
  })
}
