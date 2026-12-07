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

import { registerReceivingHandlers } from './register-receiving-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { stockReceipts, stockTransactions } from '../database/schema'
import { createProduct, getProductById } from '../database/repositories/product-repository'
import { remainingByReceipt } from '../database/repositories/receiving-repository'
import { toLocalDateString, type ExpiringStockRow } from '../../shared/receiving'
import type { ProductRecord } from '../../shared/product'

const NO_DETAILS = { expiryDate: null, lotNumber: null, unitCostCents: null }

describe('registerReceivingHandlers', () => {
  let dir: string
  let client: DbClient
  let product: ProductRecord
  const originalTz = process.env.TZ

  beforeEach(() => {
    handlers.clear()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ipc-receiving-'))
    client = createDbClient(path.join(dir, 'pos.db'), path.resolve(__dirname, '../../../drizzle'))
    registerReceivingHandlers(client.db)
    product = createProduct(client.db, {
      barcode: '1',
      name: 'Cat Food',
      priceCents: 100,
      stock: 0
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    if (originalTz === undefined) {
      delete process.env.TZ
    } else {
      process.env.TZ = originalTz
    }
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function snapshot(): unknown {
    return {
      product: getProductById(client.db, product.id),
      ledger: client.db.select().from(stockTransactions).all(),
      receipts: client.db.select().from(stockReceipts).all()
    }
  }

  it('registers every receiving channel', () => {
    expect([...handlers.keys()].sort()).toEqual([
      'receiving:expiring',
      'receiving:receive',
      'receiving:updateDetails'
    ])
  })

  it('receives stock, edits its details and lists it as expiring', () => {
    const received = handlers.get('receiving:receive')!(
      {},
      { ...NO_DETAILS, productId: product.id, quantity: 5, expiryDate: '2026-12-10' }
    )
    expect(received).toMatchObject({ id: product.id, stock: 5 })

    const [{ receipt }] = remainingByReceipt(client.db, product.id)
    const updated = handlers.get('receiving:updateDetails')!({}, receipt.id, {
      expiryDate: '2026-12-09',
      lotNumber: 'L1',
      unitCostCents: 100
    })
    expect(updated).toMatchObject({ id: receipt.id, expiryDate: '2026-12-09', lotNumber: 'L1' })

    expect(handlers.get('receiving:expiring')!({}, 7, '2026-12-07')).toEqual([
      {
        receiptId: receipt.id,
        productId: product.id,
        productName: 'Cat Food',
        lotNumber: 'L1',
        expiryDate: '2026-12-09',
        remaining: 5,
        daysLeft: 2
      }
    ])
  })

  it('rejects input that is not an object or is missing fields, without changing anything', () => {
    handlers.get('receiving:receive')!({}, { ...NO_DETAILS, productId: product.id, quantity: 1 })
    const [{ receipt }] = remainingByReceipt(client.db, product.id)
    const before = snapshot()

    const receiveHandler = handlers.get('receiving:receive')!
    for (const invalid of [undefined, null, 5, 'x', { productId: product.id, quantity: 1 }]) {
      expect(() => receiveHandler({}, invalid)).toThrow()
    }
    const updateHandler = handlers.get('receiving:updateDetails')!
    for (const invalidId of [undefined, null, 5, '', '   ']) {
      expect(() => updateHandler({}, invalidId, NO_DETAILS)).toThrow()
    }
    for (const invalidDetails of [undefined, null, 5, 'x', { expiryDate: null }]) {
      expect(() => updateHandler({}, receipt.id, invalidDetails)).toThrow()
    }
    const expiringHandler = handlers.get('receiving:expiring')!
    for (const [windowDays, today] of [
      [5, '2026-12-07'],
      [undefined, '2026-12-07'],
      [30, 'bad'],
      [30, 5]
    ]) {
      expect(() => expiringHandler({}, windowDays, today)).toThrow()
    }
    expect(snapshot()).toEqual(before)
  })

  it("uses the machine's local calendar day when no today is sent", () => {
    process.env.TZ = 'Asia/Bangkok'
    vi.useFakeTimers({ toFake: ['Date'] })
    // 23:30 UTC on the 6th is 06:30 on the 7th in Bangkok (+07:00).
    vi.setSystemTime(new Date('2026-12-06T23:30:00.000Z'))
    // Fails loudly if the time zone did not apply, instead of passing by accident.
    expect(new Date().getTimezoneOffset()).toBe(-420)
    expect(toLocalDateString(new Date())).toBe('2026-12-07')

    const receive = handlers.get('receiving:receive')!
    receive({}, { ...NO_DETAILS, productId: product.id, quantity: 1, expiryDate: '2026-12-06' })
    receive({}, { ...NO_DETAILS, productId: product.id, quantity: 1, expiryDate: '2026-12-07' })

    const rows = handlers.get('receiving:expiring')!({}, 7) as ExpiringStockRow[]

    // Counted from the 7th: the UTC day (the 6th) would give 0 and 1.
    expect(rows.map((row) => [row.expiryDate, row.daysLeft])).toEqual([
      ['2026-12-06', -1],
      ['2026-12-07', 0]
    ])
  })
})
