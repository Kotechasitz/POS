import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { eq, sql } from 'drizzle-orm'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { stockTransactions } from '../schema'
import { createProduct, getProductById, updateProduct } from './product-repository'
import { completeSale } from './sale-repository'
import { listSales, voidSale } from './sales-history-repository'
import { getStockHistory } from './stock-history-repository'
import { receiveStock } from './receiving-repository'
import { repackProduct } from './repack-repository'
import { createReturn } from './return-repository'
import { writeOffStock } from './write-off-repository'
import { finishStockCount } from './stock-count-repository'
import type { ProductRecord } from '../../../shared/product'
import type { SaleRecord } from '../../../shared/sale'

describe('getStockHistory', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-stock-history-repo-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    vi.useRealTimers()
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  function sell(product: ProductRecord, quantity: number): SaleRecord {
    return completeSale(
      client.db,
      [{ productId: product.id, productName: product.name, unitPriceCents: 100, quantity }],
      'CASH'
    )
  }

  function ledgerSum(productId: string): number {
    const row = client.db
      .select({ total: sql<number>`COALESCE(SUM(${stockTransactions.quantity}), 0)` })
      .from(stockTransactions)
      .where(eq(stockTransactions.productId, productId))
      .get()
    return row!.total
  }

  it('returns an empty array for a product with no stock changes', () => {
    const product = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 0 })

    expect(getStockHistory(client.db, product.id)).toEqual([])
  })

  it('keeps the ledger sum equal to product stock across create, sell, adjust and void', () => {
    const product = createProduct(client.db, {
      barcode: '1',
      name: 'A',
      priceCents: 100,
      stock: 10
    })
    const expectLedgerToMatch = (stock: number): void => {
      expect(getProductById(client.db, product.id)?.stock).toBe(stock)
      expect(ledgerSum(product.id)).toBe(stock)
    }

    expectLedgerToMatch(10)
    const sale = sell(product, 3)
    expectLedgerToMatch(7)
    updateProduct(client.db, product.id, { stock: 20 })
    expectLedgerToMatch(20)
    voidSale(client.db, sale.id, 'Wrong item')
    expectLedgerToMatch(23)
  })

  it('lists newest first by createdAt', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'))
    const product = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 1 })
    // Written later but stamped earlier, so insertion order alone would get this wrong.
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    updateProduct(client.db, product.id, { stock: 5 })

    expect(getStockHistory(client.db, product.id).map((row) => row.type)).toEqual([
      'INITIAL',
      'ADJUST'
    ])
  })

  it('orders rows sharing a createdAt by most recently written first', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const product = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 1 })
    for (let stock = 2; stock <= 9; stock++) {
      updateProduct(client.db, product.id, { stock: stock * stock })
    }

    const rows = getStockHistory(client.db, product.id)

    expect(rows.map((row) => row.quantity)).toEqual([17, 15, 13, 11, 9, 7, 5, 3, 1])
    expect(rows.at(-1)?.type).toBe('INITIAL')
  })

  it("gives SALE and VOID rows the sales history bill number, and only this product's rows", () => {
    const product = createProduct(client.db, {
      barcode: '1',
      name: 'A',
      priceCents: 100,
      stock: 10
    })
    const other = createProduct(client.db, { barcode: '2', name: 'B', priceCents: 100, stock: 10 })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'))
    sell(other, 1)
    vi.setSystemTime(new Date('2030-01-02T00:00:00.000Z'))
    const sale = sell(product, 2)
    vi.setSystemTime(new Date('2030-01-03T00:00:00.000Z'))
    voidSale(client.db, sale.id, 'Wrong item')

    const rows = getStockHistory(client.db, product.id)
    const billNumber = listSales(client.db).find((row) => row.id === sale.id)?.billNumber

    expect(billNumber).toBe(2)
    expect(rows.map((row) => [row.type, row.quantity, row.referenceId, row.billNumber])).toEqual([
      ['VOID', 2, sale.id, billNumber],
      ['SALE', -2, sale.id, billNumber],
      ['INITIAL', 10, null, null]
    ])
    expect(rows.every((row) => row.productId === product.id)).toBe(true)
  })

  it('gives sale rows the stored bill number even when the clock went back between sales', () => {
    const product = createProduct(client.db, {
      barcode: '1',
      name: 'A',
      priceCents: 100,
      stock: 10
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2030-01-02T00:00:00.000Z'))
    const first = sell(product, 1)
    vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'))
    const second = sell(product, 1)

    const numbers = new Map(
      getStockHistory(client.db, product.id)
        .filter((row) => row.type === 'SALE')
        .map((row) => [row.referenceId, row.billNumber])
    )

    expect(numbers).toEqual(
      new Map([
        [first.id, 1],
        [second.id, 2]
      ])
    )
  })

  it('does not look up bill numbers when no row references a sale', () => {
    const product = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 3 })
    updateProduct(client.db, product.id, { stock: 8 })
    const selectSpy = vi.spyOn(client.db, 'select')

    const rows = getStockHistory(client.db, product.id)

    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.billNumber === null)).toBe(true)
    // Only the ledger read itself; the bill-number ranking query is skipped.
    expect(selectSpy).toHaveBeenCalledTimes(1)
  })

  it('attaches the linked receipt to Received, Initial and unit-side Repack rows only', () => {
    const bulk = createProduct(client.db, {
      barcode: '1',
      name: 'Bulk',
      priceCents: 100,
      stock: 3,
      receipt: { expiryDate: '2027-01-31', lotNumber: 'B1', unitCostCents: 1000 }
    })
    const unit = createProduct(client.db, { barcode: '2', name: 'Unit', priceCents: 100, stock: 0 })
    receiveStock(client.db, {
      productId: unit.id,
      quantity: 4,
      expiryDate: '2027-02-28',
      lotNumber: 'U1',
      unitCostCents: 50
    })
    repackProduct(client.db, {
      bulkProductId: bulk.id,
      unitProductId: unit.id,
      unitsPerBulk: 10,
      bulkQuantity: 1,
      unitQuantity: 10
    })
    sell(unit, 2)

    const unitRows = getStockHistory(client.db, unit.id)
    expect(
      unitRows.map((row) => [row.type, row.receipt?.source ?? null, row.receipt?.lotNumber ?? null])
    ).toEqual([
      ['SALE', null, null],
      ['REPACK', 'REPACK', 'B1'],
      ['RECEIVE', 'RECEIVE', 'U1']
    ])
    expect(getStockHistory(client.db, bulk.id).map((row) => [row.type, row.receipt])).toEqual([
      ['REPACK', null],
      [
        'INITIAL',
        {
          id: expect.any(String),
          source: 'INITIAL',
          quantity: 3,
          receivedAt: bulk.createdAt,
          expiryDate: '2027-01-31',
          lotNumber: 'B1',
          unitCostCents: 1000
        }
      ]
    ])
  })

  it('gives a RETURN row the bill number of the original sale and its empty RETURN receipt', () => {
    const product = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 10 })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'))
    sell(product, 1)
    const sale = sell(product, 3)
    vi.setSystemTime(new Date('2030-01-02T00:00:00.000Z'))
    createReturn(client.db, {
      saleId: sale.id,
      reason: 'Wrong flavour',
      refundMethod: 'CASH',
      lines: [{ saleItemId: sale.items[0].id, quantity: 2, restock: true }]
    })

    const [row] = getStockHistory(client.db, product.id)

    expect(row).toMatchObject({ type: 'RETURN', quantity: 2, referenceId: sale.id, billNumber: 2 })
    expect(row.receipt).toEqual({
      id: expect.any(String),
      source: 'RETURN',
      quantity: 2,
      receivedAt: '2030-01-02T00:00:00.000Z',
      expiryDate: null,
      lotNumber: null,
      unitCostCents: null
    })
    expect(ledgerSum(product.id)).toBe(getProductById(client.db, product.id)?.stock)
  })

  it('gives WRITE_OFF rows their reason, note and lot, COUNT rows their figures, and others neither', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'))
    const product = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 0 })
    receiveStock(client.db, {
      productId: product.id,
      quantity: 10,
      expiryDate: '2030-02-01',
      lotNumber: 'L1',
      unitCostCents: null
    })
    const [{ receipt }] = getStockHistory(client.db, product.id)
    vi.setSystemTime(new Date('2030-01-02T00:00:00.000Z'))
    writeOffStock(client.db, {
      productId: product.id,
      receiptId: receipt!.id,
      quantity: 2,
      reason: 'EXPIRED',
      note: 'Past date'
    })
    vi.setSystemTime(new Date('2030-01-03T00:00:00.000Z'))
    writeOffStock(client.db, {
      productId: product.id,
      receiptId: null,
      quantity: 1,
      reason: 'DAMAGED',
      note: null
    })
    vi.setSystemTime(new Date('2030-01-04T00:00:00.000Z'))
    finishStockCount(client.db, {
      startedAt: '2030-01-04T00:00:00.000Z',
      note: null,
      items: [{ productId: product.id, systemQuantity: 7, countedQuantity: 6 }]
    })

    expect(
      getStockHistory(client.db, product.id).map((row) => [
        row.type,
        row.quantity,
        row.writeOff,
        row.count
      ])
    ).toEqual([
      ['COUNT', -1, null, { systemQuantity: 7, countedQuantity: 6 }],
      ['WRITE_OFF', -1, { reason: 'DAMAGED', note: null, lotNumber: null, expiryDate: null }, null],
      [
        'WRITE_OFF',
        -2,
        { reason: 'EXPIRED', note: 'Past date', lotNumber: 'L1', expiryDate: '2030-02-01' },
        null
      ],
      ['RECEIVE', 10, null, null]
    ])
    expect(getStockHistory(client.db, product.id)[1].receipt).toBeNull()
  })

  it('numbers sales that share a createdAt the way Sales History does', () => {
    const product = createProduct(client.db, {
      barcode: '1',
      name: 'A',
      priceCents: 100,
      stock: 50
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'))
    const saleIds = [1, 2, 3, 4, 5].map(() => sell(product, 1).id)
    const expected = new Map(listSales(client.db).map((sale) => [sale.id, sale.billNumber]))

    const rows = getStockHistory(client.db, product.id).filter((row) => row.type === 'SALE')

    expect(rows).toHaveLength(saleIds.length)
    rows.forEach((row) => expect(row.billNumber).toBe(expected.get(row.referenceId!)))
    expect(rows.map((row) => row.billNumber).sort()).toEqual([1, 2, 3, 4, 5])
  })
})
