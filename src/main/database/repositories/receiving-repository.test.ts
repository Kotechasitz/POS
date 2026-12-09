import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { stockReceipts, stockTransactions } from '../schema'
import { createProduct, getProductById, searchProducts, updateProduct } from './product-repository'
import { completeSale } from './sale-repository'
import { createReturn } from './return-repository'
import { getStockHistory } from './stock-history-repository'
import {
  getExpiringStock,
  getStockValue,
  receiveStock,
  ReceivingValidationError,
  remainingByReceipt,
  updateReceiptDetails
} from './receiving-repository'
import { writeOffStock } from './write-off-repository'
import type { ProductRecord } from '../../../shared/product'
import type { ReceiptDetailsInput, ReceiveStockInput } from '../../../shared/receiving'

const MIGRATIONS = path.resolve(__dirname, '../../../../drizzle')
const NO_DETAILS: ReceiptDetailsInput = { expiryDate: null, lotNumber: null, unitCostCents: null }

describe('receiving repository', () => {
  let dir: string
  let client: DbClient

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-receiving-'))
    client = createDbClient(path.join(dir, 'pos.db'), MIGRATIONS)
  })

  afterEach(() => {
    vi.useRealTimers()
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function addProduct(barcode: string, name: string, stock: number): ProductRecord {
    return createProduct(client.db, { barcode, name, priceCents: 10000, stock })
  }

  function receive(
    product: ProductRecord,
    quantity: number,
    expiryDate: string | null = null,
    details: Partial<ReceiptDetailsInput> = {}
  ): ProductRecord {
    return receiveStock(client.db, {
      ...NO_DETAILS,
      productId: product.id,
      quantity,
      expiryDate,
      ...details
    })
  }

  function sell(product: ProductRecord, quantity: number): void {
    completeSale(
      client.db,
      [{ productId: product.id, productName: product.name, unitPriceCents: 100, quantity }],
      'CASH'
    )
  }

  // Today's completeSale writes columns an older schema lacks, so the old app's sale is written in SQL.
  function sellOnOldSchema(product: ProductRecord, quantity: number): void {
    const saleId = randomUUID()
    const now = new Date().toISOString()
    client.sqlite
      .prepare('INSERT INTO sales (id, bill_number, total_cents, created_at) VALUES (?, 1, ?, ?)')
      .run(saleId, 100 * quantity, now)
    client.sqlite
      .prepare(
        'INSERT INTO sale_items (id, sale_id, product_id, product_name, price_cents, quantity, total_cents) VALUES (?, ?, ?, ?, 100, ?, ?)'
      )
      .run(randomUUID(), saleId, product.id, product.name, quantity, 100 * quantity)
    client.sqlite
      .prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ?')
      .run(quantity, now, product.id)
    client.sqlite
      .prepare(
        "INSERT INTO stock_transactions (id, product_id, type, quantity, reference_id, created_at) VALUES (?, ?, 'SALE', ?, ?, ?)"
      )
      .run(randomUUID(), product.id, -quantity, saleId, now)
  }

  function remaining(product: ProductRecord): [string | null, number][] {
    return remainingByReceipt(client.db, product.id).map(({ receipt, remaining }) => [
      receipt.expiryDate,
      remaining
    ])
  }

  function snapshot(): unknown {
    return {
      products: searchProducts(client.db).map(({ id, stock, updatedAt }) => ({
        id,
        stock,
        updatedAt
      })),
      ledger: client.db.select().from(stockTransactions).all(),
      receipts: client.db.select().from(stockReceipts).all()
    }
  }

  function rejection(action: () => unknown): Error {
    try {
      action()
    } catch (err) {
      return err as Error
    }
    throw new Error('Expected the call to be rejected')
  }

  describe('receiveStock', () => {
    it('adds stock through a RECEIVE ledger row and links a receipt to that row', () => {
      const product = addProduct('1', 'Cat Food', 2)

      const result = receive(product, 10, '2027-01-31', { lotNumber: 'L1', unitCostCents: 12345 })

      expect(result.stock).toBe(12)
      expect(result).toEqual(getProductById(client.db, product.id))
      const [ledgerRow] = getStockHistory(client.db, product.id)
      expect(ledgerRow).toMatchObject({ type: 'RECEIVE', quantity: 10, referenceId: null })
      expect(
        client.db.select().from(stockReceipts).where(eq(stockReceipts.source, 'RECEIVE')).all()
      ).toEqual([
        {
          id: expect.any(String),
          productId: product.id,
          stockTransactionId: ledgerRow.id,
          quantity: 10,
          expiryDate: '2027-01-31',
          lotNumber: 'L1',
          unitCostCents: 12345,
          source: 'RECEIVE',
          receivedAt: ledgerRow.createdAt
        }
      ])
    })

    it('rejects invalid input with a ReceivingValidationError and changes nothing', () => {
      const product = addProduct('1', 'Cat Food', 2)
      const valid = { ...NO_DETAILS, productId: product.id, quantity: 1 }
      const before = snapshot()

      const invalid: Record<string, unknown>[] = [
        { quantity: 0 },
        { quantity: -1 },
        { quantity: 1.5 },
        { quantity: '1' },
        { expiryDate: '2026-02-30' },
        { expiryDate: '2026-13-01' },
        { expiryDate: '26-1-1' },
        { expiryDate: ' ' },
        { expiryDate: '' },
        { lotNumber: 'A'.repeat(51) },
        { lotNumber: 5 },
        { unitCostCents: -1 },
        { unitCostCents: 1.5 },
        { unitCostCents: '100' },
        { expiryDate: undefined },
        { lotNumber: undefined },
        { unitCostCents: undefined },
        { productId: '' },
        { productId: undefined }
      ]
      for (const overrides of invalid) {
        expect(() =>
          receiveStock(client.db, { ...valid, ...overrides } as ReceiveStockInput)
        ).toThrow(ReceivingValidationError)
      }
      expect(snapshot()).toEqual(before)

      // The edges of each rule are accepted.
      receiveStock(client.db, {
        ...valid,
        expiryDate: '2028-02-29',
        lotNumber: 'A'.repeat(50),
        unitCostCents: 0
      })
      expect(getProductById(client.db, product.id)?.stock).toBe(3)
    })

    it('rejects a missing or inactive product by name, never by id, and changes nothing', () => {
      const product = addProduct('1', 'Cat Food', 2)
      const missingId = '9b2f6c1e-0000-4000-8000-000000000000'
      const before = snapshot()

      const missing = rejection(() =>
        receiveStock(client.db, { ...NO_DETAILS, productId: missingId, quantity: 1 })
      )
      expect(missing).toBeInstanceOf(ReceivingValidationError)
      expect(missing.message).toBe('The product no longer exists')
      expect(snapshot()).toEqual(before)

      updateProduct(client.db, product.id, { isActive: false })
      const withInactive = snapshot()
      const inactive = rejection(() => receive(product, 1))
      expect(inactive).toBeInstanceOf(ReceivingValidationError)
      expect(inactive.message).toBe('Cat Food is inactive and cannot be received')
      expect(inactive.message).not.toContain(product.id)
      expect(snapshot()).toEqual(withInactive)
    })

    it('trims the lot number and stores a blank one as null', () => {
      const product = addProduct('1', 'Cat Food', 0)

      receive(product, 1, null, { lotNumber: '  ' })
      receive(product, 1, null, { lotNumber: ' A1 ' })

      expect(
        remainingByReceipt(client.db, product.id).map(({ receipt }) => receipt.lotNumber)
      ).toEqual(['A1', null])
    })
  })

  describe('remainingByReceipt', () => {
    it('hands current stock to the newest receipts first (the spec example)', () => {
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 10, '2027-01-31')
      receive(product, 10, '2027-03-31')
      sell(product, 8)

      expect(remaining(product)).toEqual([
        ['2027-03-31', 10],
        ['2027-01-31', 2]
      ])
    })

    it('lets a receipt with no expiry date take its share of stock', () => {
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 10, '2027-01-31')
      receive(product, 10, null)
      sell(product, 8)

      expect(remaining(product)).toEqual([
        [null, 10],
        ['2027-01-31', 2]
      ])
    })

    it('caps each receipt at its quantity when stock exceeds what was received', () => {
      const product = addProduct('1', 'Cat Food', 0)
      updateProduct(client.db, product.id, { stock: 5 })
      receive(product, 3, '2027-01-31')

      expect(remaining(product)).toEqual([['2027-01-31', 3]])
    })

    it('takes what was written off tied to a receipt from that receipt before handing out stock', () => {
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 10, '2027-03-31', { lotNumber: 'L1' })
      receive(product, 10, '2026-12-01', { lotNumber: 'L2' })
      const [l2] = remainingByReceipt(client.db, product.id)
      writeOffStock(client.db, {
        productId: product.id,
        receiptId: l2.receipt.id,
        quantity: 4,
        reason: 'EXPIRED',
        note: null
      })
      writeOffStock(client.db, {
        productId: product.id,
        receiptId: l2.receipt.id,
        quantity: 1,
        reason: 'DAMAGED',
        note: null
      })

      expect(
        remainingByReceipt(client.db, product.id).map(({ receipt, quantity, remaining }) => [
          receipt.lotNumber,
          receipt.quantity,
          quantity,
          remaining
        ])
      ).toEqual([
        ['L2', 10, 5, 5],
        ['L1', 10, 10, 10]
      ])
    })

    it('treats the receipt written last as the newest when two share a received time', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-07T03:00:00.000Z'))
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 5, '2027-01-31')
      receive(product, 5, '2027-03-31')
      updateProduct(client.db, product.id, { stock: 6 })

      expect(remaining(product)).toEqual([
        ['2027-03-31', 5],
        ['2027-01-31', 1]
      ])
    })
  })

  describe('getExpiringStock', () => {
    const TODAY = '2026-12-07'

    it('lists active stock left on receipts that expire within the window, expired ones included', () => {
      const treats = addProduct('1', 'Banana Treats', 0)
      receive(treats, 1, '2026-12-01')
      receive(treats, 1, '2026-12-07')
      receive(treats, 1, '2027-01-06')
      receive(treats, 1, '2027-01-07')
      receive(treats, 1, null)
      const chews = addProduct('2', 'Apple Chews', 0)
      receive(chews, 3, '2026-12-07', { lotNumber: 'C1' })
      const soldOut = addProduct('3', 'Sold Out', 0)
      receive(soldOut, 2, '2026-12-08')
      updateProduct(client.db, soldOut.id, { stock: 0 })
      const inactive = addProduct('4', 'Inactive', 0)
      receive(inactive, 2, '2026-12-08')
      updateProduct(client.db, inactive.id, { isActive: false })

      const rows = getExpiringStock(client.db, TODAY, 30)

      expect(
        rows.map((row) => [row.productName, row.expiryDate, row.daysLeft, row.remaining])
      ).toEqual([
        ['Banana Treats', '2026-12-01', -6, 1],
        ['Apple Chews', '2026-12-07', 0, 3],
        ['Banana Treats', '2026-12-07', 0, 1],
        ['Banana Treats', '2027-01-06', 30, 1]
      ])
      const [{ receipt: chewsReceipt }] = remainingByReceipt(client.db, chews.id)
      expect(rows[1]).toEqual({
        receiptId: chewsReceipt.id,
        productId: chews.id,
        productName: 'Apple Chews',
        lotNumber: 'C1',
        expiryDate: '2026-12-07',
        remaining: 3,
        daysLeft: 0
      })
      expect(getExpiringStock(client.db, TODAY, 7).map((row) => row.daysLeft)).toEqual([-6, 0, 0])
    })

    it('rejects a window that is not one of the choices, or a bad date', () => {
      for (const windowDays of [5, 0, 31, '30', undefined]) {
        expect(() => getExpiringStock(client.db, TODAY, windowDays as number)).toThrow(
          ReceivingValidationError
        )
      }
      for (const today of ['2026-12-32', '7/12/2026', '', undefined]) {
        expect(() => getExpiringStock(client.db, today as string, 30)).toThrow(
          ReceivingValidationError
        )
      }
    })
  })

  describe('getStockValue', () => {
    const atCost = (unitCostCents: number | null): Partial<ReceiptDetailsInput> => ({
      unitCostCents
    })

    // Sells one unit and takes it back into stock, which adds a RETURN receipt with no cost.
    function sellAndReturnOne(product: ProductRecord): void {
      const sale = completeSale(
        client.db,
        [{ productId: product.id, productName: product.name, unitPriceCents: 100, quantity: 1 }],
        'CASH'
      )
      createReturn(client.db, {
        saleId: sale.id,
        reason: 'Changed mind',
        refundMethod: 'CASH',
        lines: [{ saleItemId: sale.items[0].id, quantity: 1, restock: true }]
      })
    }

    it('is zero with no products', () => {
      expect(getStockValue(client.db)).toEqual({ valueCents: 0, unknownCostQuantity: 0 })
    })

    it('values one receipt at its cost', () => {
      receive(addProduct('1', 'Cat Food', 0), 10, null, atCost(5000))

      expect(getStockValue(client.db)).toEqual({ valueCents: 50000, unknownCostQuantity: 0 })
    })

    it('values the stock left at the newest receipts first', () => {
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 10, null, atCost(4000))
      receive(product, 10, null, atCost(5000))
      sell(product, 8)

      expect(getStockValue(client.db)).toEqual({ valueCents: 58000, unknownCostQuantity: 0 })
    })

    it('counts stock beyond what was received as cost unknown', () => {
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 10, null, atCost(5000))
      updateProduct(client.db, product.id, { stock: 15 })

      expect(getStockValue(client.db)).toEqual({ valueCents: 50000, unknownCostQuantity: 5 })
    })

    it('counts all the stock of a product with no receipts as cost unknown', () => {
      const product = addProduct('1', 'Cat Food', 0)
      updateProduct(client.db, product.id, { stock: 7 })

      expect(getStockValue(client.db)).toEqual({ valueCents: 0, unknownCostQuantity: 7 })

      receive(addProduct('2', 'Dog Food', 0), 10, null, atCost(5000))

      expect(getStockValue(client.db)).toEqual({ valueCents: 50000, unknownCostQuantity: 7 })
    })

    it('counts a receipt with no cost as cost unknown', () => {
      receive(addProduct('1', 'Cat Food', 0), 10)

      expect(getStockValue(client.db)).toEqual({ valueCents: 0, unknownCostQuantity: 10 })
    })

    it('counts a cost of 0 as known', () => {
      receive(addProduct('1', 'Cat Food', 0), 10, null, atCost(0))

      expect(getStockValue(client.db)).toEqual({ valueCents: 0, unknownCostQuantity: 0 })
    })

    it('skips a returned unit with no cost, so it takes the cost of the receipt it came from', () => {
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 10, null, atCost(5000))
      sellAndReturnOne(product)

      expect(getStockValue(client.db)).toEqual({ valueCents: 50000, unknownCostQuantity: 0 })

      const [returned] = remainingByReceipt(client.db, product.id)
      expect(returned.receipt.source).toBe('RETURN')
      updateReceiptDetails(client.db, returned.receipt.id, { ...NO_DETAILS, unitCostCents: 3000 })

      expect(getStockValue(client.db)).toEqual({ valueCents: 48000, unknownCostQuantity: 0 })
    })

    it('takes what was written off tied to a receipt off its value', () => {
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 10, null, atCost(5000))
      const [lot] = remainingByReceipt(client.db, product.id)
      writeOffStock(client.db, {
        productId: product.id,
        receiptId: lot.receipt.id,
        quantity: 4,
        reason: 'DAMAGED',
        note: null
      })

      expect(getStockValue(client.db)).toEqual({ valueCents: 30000, unknownCostQuantity: 0 })
    })

    it('counts inactive products and leaves out products with no stock', () => {
      const inactive = addProduct('1', 'Cat Food', 0)
      receive(inactive, 2, null, atCost(5000))
      updateProduct(client.db, inactive.id, { isActive: false })
      const soldOut = addProduct('2', 'Dog Food', 0)
      receive(soldOut, 10, null, atCost(5000))
      updateProduct(client.db, soldOut.id, { stock: 0 })

      expect(getStockValue(client.db)).toEqual({ valueCents: 10000, unknownCostQuantity: 0 })
    })

    it('leaves out a product sold down to no stock', () => {
      const soldOut = addProduct('1', 'Cat Food', 0)
      receive(soldOut, 10, null, atCost(5000))
      sell(soldOut, 10)
      receive(addProduct('2', 'Dog Food', 0), 4, null, atCost(3000))

      expect(getStockValue(client.db)).toEqual({ valueCents: 12000, unknownCostQuantity: 0 })
    })
  })

  describe('updateReceiptDetails', () => {
    it('overwrites the details without touching stock or the ledger', () => {
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 4, '2027-01-31', { lotNumber: 'OLD', unitCostCents: 100 })
      const [{ receipt }] = remainingByReceipt(client.db, product.id)
      const stockAndLedger = (): unknown => ({
        product: getProductById(client.db, product.id),
        ledger: client.db.select().from(stockTransactions).all()
      })
      const before = stockAndLedger()

      const updated = updateReceiptDetails(client.db, receipt.id, {
        expiryDate: '2027-02-28',
        lotNumber: ' NEW ',
        unitCostCents: 250
      })

      expect(updated).toEqual({
        ...receipt,
        expiryDate: '2027-02-28',
        lotNumber: 'NEW',
        unitCostCents: 250
      })
      expect(remainingByReceipt(client.db, product.id)[0].receipt).toEqual(updated)
      expect(getStockHistory(client.db, product.id)[0].receipt).toEqual(updated)
      expect(stockAndLedger()).toEqual(before)

      updateReceiptDetails(client.db, receipt.id, NO_DETAILS)
      expect(remainingByReceipt(client.db, product.id)[0].receipt).toMatchObject(NO_DETAILS)
    })

    it('rejects invalid details or an unknown receipt and changes nothing', () => {
      const product = addProduct('1', 'Cat Food', 0)
      receive(product, 4, '2027-01-31', { lotNumber: 'L1', unitCostCents: 100 })
      const [{ receipt }] = remainingByReceipt(client.db, product.id)
      const before = snapshot()

      const invalid: unknown[] = [
        { ...NO_DETAILS, expiryDate: '2027-02-30' },
        { ...NO_DETAILS, lotNumber: 'A'.repeat(51) },
        { ...NO_DETAILS, unitCostCents: -1 },
        { expiryDate: '2027-01-01' },
        null
      ]
      for (const details of invalid) {
        expect(() =>
          updateReceiptDetails(client.db, receipt.id, details as ReceiptDetailsInput)
        ).toThrow(ReceivingValidationError)
      }
      const missingId = '9b2f6c1e-0000-4000-8000-000000000000'
      const missing = rejection(() => updateReceiptDetails(client.db, missingId, NO_DETAILS))
      expect(missing).toBeInstanceOf(ReceivingValidationError)
      expect(missing.message).toBe('The receipt no longer exists')
      expect(snapshot()).toEqual(before)
    })
  })

  it('opens a database made before receipts existed, with no receipts and its history intact', () => {
    client.sqlite.close()
    const legacyFile = path.join(dir, 'legacy.db')
    const legacyMigrations = path.join(dir, 'drizzle-before')
    fs.cpSync(MIGRATIONS, legacyMigrations, { recursive: true })
    const journalPath = path.join(legacyMigrations, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
      entries: { idx: number }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.idx <= 11)
    fs.writeFileSync(journalPath, JSON.stringify(journal))

    client = createDbClient(legacyFile, legacyMigrations)
    // Stock via ADJUST: createProduct with stock writes stock_receipts, which this schema lacks.
    const product = addProduct('1', 'Cat Food', 0)
    updateProduct(client.db, product.id, { stock: 5 })
    sellOnOldSchema(product, 2)
    expect(
      client.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'stock_receipts'").get()
    ).toBeUndefined()
    client.sqlite.close()

    client = createDbClient(legacyFile, MIGRATIONS)

    expect(
      client.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'stock_receipts'").get()
    ).toEqual({ name: 'stock_receipts' })
    expect(getExpiringStock(client.db, '2026-12-07', 60)).toEqual([])
    expect(
      getStockHistory(client.db, product.id).map((row) => [row.type, row.quantity, row.receipt])
    ).toEqual([
      ['SALE', -2, null],
      ['ADJUST', 5, null]
    ])
    expect(remainingByReceipt(client.db, product.id)).toEqual([])
    receive(product, 1, '2026-12-10')
    expect(getExpiringStock(client.db, '2026-12-07', 7)).toHaveLength(1)
  })
})
