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

import { registerProductHandlers } from './register-product-handlers'
import { createDbClient, type DbClient } from '../database/client'

describe('registerProductHandlers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    handlers.clear()
    dbFile = path.join(os.tmpdir(), `pos-ipc-products-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerProductHandlers(client.db)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('registers every products channel', () => {
    expect(handlers.has('products:list')).toBe(true)
    expect(handlers.has('products:create')).toBe(true)
    expect(handlers.has('products:update')).toBe(true)
    expect(handlers.has('products:getByBarcode')).toBe(true)
    expect(handlers.has('products:stockHistory')).toBe(true)
  })

  it("products:stockHistory returns a product's stock changes, newest first", () => {
    const createHandler = handlers.get('products:create')!
    const updateHandler = handlers.get('products:update')!
    const historyHandler = handlers.get('products:stockHistory')!

    const created = createHandler({}, { barcode: '777', name: 'A', priceCents: 100, stock: 2 }) as {
      id: string
    }
    updateHandler({}, created.id, { stock: 5 })

    expect(historyHandler({}, created.id)).toMatchObject([
      { productId: created.id, type: 'ADJUST', quantity: 3, referenceId: null, billNumber: null },
      { productId: created.id, type: 'INITIAL', quantity: 2, referenceId: null, billNumber: null }
    ])
    expect(historyHandler({}, 'unknown-id')).toEqual([])
  })

  it('products:stockHistory rejects a product id that is not a non-blank string', () => {
    const historyHandler = handlers.get('products:stockHistory')!

    for (const invalid of [undefined, null, 5, {}, '', '   ']) {
      expect(() => historyHandler({}, invalid)).toThrow('Invalid product id')
    }
  })

  it('products:create creates a product and products:list returns it', () => {
    const createHandler = handlers.get('products:create')!
    const listHandler = handlers.get('products:list')!

    const created = createHandler(
      {},
      { barcode: '999', name: 'Test', priceCents: 100, stock: 5 }
    ) as {
      barcode: string
    }
    expect(created.barcode).toBe('999')

    const list = listHandler({}, undefined) as unknown[]
    expect(list).toHaveLength(1)
  })

  it('products:update updates a product', () => {
    const createHandler = handlers.get('products:create')!
    const updateHandler = handlers.get('products:update')!

    const created = createHandler({}, { barcode: '111', name: 'A', priceCents: 100, stock: 1 }) as {
      id: string
    }
    const updated = updateHandler({}, created.id, { stock: 99 }) as { stock: number }

    expect(updated.stock).toBe(99)
  })

  it('products:getByBarcode returns the matching product, or null when there is no match', () => {
    const createHandler = handlers.get('products:create')!
    const getByBarcodeHandler = handlers.get('products:getByBarcode')!

    createHandler({}, { barcode: '555', name: 'A', priceCents: 100, stock: 1 })

    const found = getByBarcodeHandler({}, '555') as { name: string } | null
    expect(found?.name).toBe('A')

    expect(getByBarcodeHandler({}, 'nope')).toBeNull()
  })
})
