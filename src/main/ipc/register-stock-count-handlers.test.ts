import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const isMock = vi.hoisted(() => ({ dev: true }))

vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    }
  },
  app: { getPath: vi.fn() }
}))

import { registerStockCountHandlers } from './register-stock-count-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { stockCounts, stockTransactions } from '../database/schema'
import { createProduct, getProductById } from '../database/repositories/product-repository'
import type { StockCountSummary } from '../../shared/stockCount'

describe('registerStockCountHandlers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    handlers.clear()
    dbFile = path.join(os.tmpdir(), `pos-ipc-stock-count-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerStockCountHandlers(client.db)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('registers every stockCount channel', () => {
    expect([...handlers.keys()].sort()).toEqual([
      'stockCount:currentStock',
      'stockCount:finish',
      'stockCount:items',
      'stockCount:list'
    ])
  })

  it('reads the current stock, finishes a count and lists it with its lines', () => {
    const food = createProduct(client.db, {
      barcode: '1',
      name: 'Cat Food',
      priceCents: 100,
      stock: 12
    })

    expect(handlers.get('stockCount:currentStock')!({}, food.id)).toBe(12)
    const summary = handlers.get('stockCount:finish')!(
      {},
      {
        startedAt: '2026-12-08T02:00:00.000Z',
        note: null,
        items: [{ productId: food.id, systemQuantity: 12, countedQuantity: 10 }]
      }
    ) as StockCountSummary

    expect(getProductById(client.db, food.id)?.stock).toBe(10)
    expect(handlers.get('stockCount:list')!({})).toEqual([summary])
    expect(handlers.get('stockCount:items')!({}, summary.id)).toEqual([
      {
        productId: food.id,
        productName: 'Cat Food',
        systemQuantity: 12,
        countedQuantity: 10,
        difference: -2
      }
    ])
  })

  it('rejects input that is not an object or ids that are not text, and changes nothing', () => {
    const food = createProduct(client.db, {
      barcode: '1',
      name: 'Cat Food',
      priceCents: 100,
      stock: 12
    })
    const ledger = client.db.select().from(stockTransactions).all()

    for (const invalid of [undefined, null, 5, 'x']) {
      expect(() => handlers.get('stockCount:finish')!({}, invalid)).toThrow(
        'Count details are missing'
      )
    }
    for (const invalid of [undefined, null, 5, {}, '', '   ']) {
      expect(() => handlers.get('stockCount:currentStock')!({}, invalid)).toThrow('Invalid product')
      expect(() => handlers.get('stockCount:items')!({}, invalid)).toThrow('Invalid stock count')
    }
    expect(getProductById(client.db, food.id)?.stock).toBe(12)
    expect(client.db.select().from(stockTransactions).all()).toEqual(ledger)
    expect(client.db.select().from(stockCounts).all()).toEqual([])
  })
})
