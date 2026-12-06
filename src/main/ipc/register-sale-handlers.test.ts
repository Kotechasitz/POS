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

import { eq } from 'drizzle-orm'
import { registerSaleHandlers } from './register-sale-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { sales } from '../database/schema'
import { createProduct } from '../database/repositories/product-repository'
import { InsufficientStockError } from '../database/repositories/sale-repository'
import { createMember, MemberNotFoundError } from '../database/repositories/member-repository'
import type { SaleLineInput, SaleRecord } from '../../shared/sale'

describe('registerSaleHandlers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    handlers.clear()
    dbFile = path.join(os.tmpdir(), `pos-ipc-sales-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerSaleHandlers(client.db)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('registers sales:complete', () => {
    expect(handlers.has('sales:complete')).toBe(true)
  })

  it('sales:complete completes a sale and decrements stock', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const completeHandler = handlers.get('sales:complete')!

    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 2
    }
    const sale = completeHandler({}, [line], 'CASH', 0) as SaleRecord
    const next = completeHandler({}, [line], 'CASH', 0) as SaleRecord

    expect(sale.totalCents).toBe(2000)
    expect(sale.items).toHaveLength(1)
    expect([sale.billNumber, next.billNumber]).toEqual([1, 2])
  })

  it('sales:complete propagates an error for an insufficient-stock line', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 1
    })
    const completeHandler = handlers.get('sales:complete')!

    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 2
    }
    expect(() => completeHandler({}, [line], 'CASH', 0)).toThrow(InsufficientStockError)
  })

  it('sales:complete records the payment method and applies the discount', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const completeHandler = handlers.get('sales:complete')!

    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 2
    }
    const sale = completeHandler({}, [line], 'QR', 500) as SaleRecord

    expect(sale.paymentMethod).toBe('QR')
    expect(sale.discountCents).toBe(500)
    expect(sale.totalCents).toBe(1500)
    expect(sale.memberId).toBeNull()
    expect(sale.memberDiscountCents).toBe(0)
  })

  it('sales:complete applies the member discount when a memberId is passed', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
    const completeHandler = handlers.get('sales:complete')!
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 2
    }

    const sale = completeHandler({}, [line], 'CASH', 500, member.id) as SaleRecord

    expect(sale.memberId).toBe(member.id)
    expect(sale.memberDiscountCents).toBe(75)
    expect(sale.totalCents).toBe(1425)
    expect(() => completeHandler({}, [line], 'CASH', 0, 'no-such-member')).toThrow(
      MemberNotFoundError
    )
  })

  it('sales:complete forwards the cash received to the sale', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const completeHandler = handlers.get('sales:complete')!
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 2
    }

    const sale = completeHandler({}, [line], 'CASH', 0, null, 10000) as SaleRecord

    expect(sale.cashReceivedCents).toBe(10000)
    const saved = client.db.select().from(sales).where(eq(sales.id, sale.id)).get()
    expect(saved?.cashReceivedCents).toBe(10000)
  })

  it('sales:complete records no cash received when the argument is omitted', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const completeHandler = handlers.get('sales:complete')!
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 2
    }

    const sale = completeHandler({}, [line], 'CASH', 0) as SaleRecord

    expect(sale.cashReceivedCents).toBeNull()
  })
})
