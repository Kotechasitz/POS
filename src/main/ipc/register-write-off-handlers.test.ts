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

import { registerWriteOffHandlers } from './register-write-off-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { stockTransactions, stockWriteOffs } from '../database/schema'
import { createProduct, getProductById } from '../database/repositories/product-repository'
import type { WriteOffOptions, WriteOffRecord } from '../../shared/writeOffs'

describe('registerWriteOffHandlers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    handlers.clear()
    dbFile = path.join(os.tmpdir(), `pos-ipc-write-offs-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerWriteOffHandlers(client.db)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('registers every writeOffs channel', () => {
    expect([...handlers.keys()].sort()).toEqual(['writeOffs:create', 'writeOffs:options'])
  })

  it('gives the options and writes off', () => {
    const food = createProduct(client.db, {
      barcode: '1',
      name: 'Cat Food',
      priceCents: 100,
      stock: 5
    })

    const options = handlers.get('writeOffs:options')!({}, food.id) as WriteOffOptions
    expect(options).toMatchObject({ productName: 'Cat Food', stock: 5 })
    expect(options.lots).toHaveLength(1)

    const record = handlers.get('writeOffs:create')!(
      {},
      {
        productId: food.id,
        receiptId: options.lots[0].receiptId,
        quantity: 2,
        reason: 'DAMAGED',
        note: null
      }
    ) as WriteOffRecord
    expect(record).toMatchObject({ productId: food.id, quantity: 2, reason: 'DAMAGED' })
    expect(getProductById(client.db, food.id)?.stock).toBe(3)
  })

  it('rejects input that is not an object or a product id that is not text, and changes nothing', () => {
    const food = createProduct(client.db, {
      barcode: '1',
      name: 'Cat Food',
      priceCents: 100,
      stock: 5
    })
    const ledger = client.db.select().from(stockTransactions).all()

    for (const invalid of [undefined, null, 5, 'x']) {
      expect(() => handlers.get('writeOffs:create')!({}, invalid)).toThrow(
        'Write-off details are missing'
      )
    }
    for (const invalid of [undefined, null, 5, {}, '', '   ']) {
      expect(() => handlers.get('writeOffs:options')!({}, invalid)).toThrow('Invalid product')
    }
    expect(getProductById(client.db, food.id)?.stock).toBe(5)
    expect(client.db.select().from(stockTransactions).all()).toEqual(ledger)
    expect(client.db.select().from(stockWriteOffs).all()).toEqual([])
  })
})
