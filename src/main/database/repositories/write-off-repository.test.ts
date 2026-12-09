import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { stockReceipts, stockTransactions, stockWriteOffs } from '../schema'
import { createProduct, getProductById, searchProducts, updateProduct } from './product-repository'
import { completeSale } from './sale-repository'
import { getStockHistory } from './stock-history-repository'
import { getExpiringStock, receiveStock, remainingByReceipt } from './receiving-repository'
import { getWriteOffOptions, writeOffStock, WriteOffValidationError } from './write-off-repository'
import type { ProductRecord } from '../../../shared/product'
import type { WriteOffInput } from '../../../shared/writeOffs'

const MIGRATIONS = path.resolve(__dirname, '../../../../drizzle')
const MISSING_ID = '9b2f6c1e-0000-4000-8000-000000000000'

describe('write-off repository', () => {
  let dir: string
  let client: DbClient

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-write-offs-'))
    client = createDbClient(path.join(dir, 'pos.db'), MIGRATIONS)
  })

  afterEach(() => {
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function addProduct(barcode: string, name: string): ProductRecord {
    return createProduct(client.db, { barcode, name, priceCents: 10000, stock: 0 })
  }

  // Returns the id of the receipt just written (the newest one).
  function receive(
    product: ProductRecord,
    quantity: number,
    expiryDate: string | null,
    lotNumber: string | null = null,
    unitCostCents: number | null = null
  ): string {
    receiveStock(client.db, {
      productId: product.id,
      quantity,
      expiryDate,
      lotNumber,
      unitCostCents
    })
    return remainingByReceipt(client.db, product.id)[0].receipt.id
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

  function writeOff(
    product: ProductRecord,
    overrides: Partial<WriteOffInput> = {}
  ): ReturnType<typeof writeOffStock> {
    return writeOffStock(client.db, {
      productId: product.id,
      receiptId: null,
      quantity: 1,
      reason: 'DAMAGED',
      note: null,
      ...overrides
    })
  }

  function stockOf(product: ProductRecord): number | undefined {
    return getProductById(client.db, product.id)?.stock
  }

  function remainingByLot(product: ProductRecord): [string | null, number][] {
    return remainingByReceipt(client.db, product.id).map(({ receipt, remaining }) => [
      receipt.lotNumber,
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
      receipts: client.db.select().from(stockReceipts).all(),
      writeOffs: client.db.select().from(stockWriteOffs).all()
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

  // L1 arrives first and expires in March; L2 arrives later but expires on 1 Dec.
  function twoLots(): { food: ProductRecord; l1: string; l2: string } {
    const food = addProduct('1', 'Cat Food')
    const l1 = receive(food, 10, '2027-03-31', 'L1', 5000)
    const l2 = receive(food, 10, '2026-12-01', 'L2', 8000)
    return { food, l1, l2 }
  }

  // Both lots fall in the window: L2 has already expired, L1 expires in 44 days.
  function expiringLots(): [string | null, number][] {
    return getExpiringStock(client.db, '2027-02-15', 60).map((row) => [
      row.lotNumber,
      row.remaining
    ])
  }

  describe('writeOffStock', () => {
    it('writing off a lot that is not the oldest takes it off that lot only', () => {
      const { food, l2 } = twoLots()
      expect(expiringLots()).toEqual([
        ['L2', 10],
        ['L1', 10]
      ])

      const record = writeOff(food, { receiptId: l2, quantity: 10, reason: 'EXPIRED' })

      expect(stockOf(food)).toBe(10)
      expect(expiringLots()).toEqual([['L1', 10]])
      const [ledgerRow] = getStockHistory(client.db, food.id)
      expect(ledgerRow).toMatchObject({ type: 'WRITE_OFF', quantity: -10, referenceId: record.id })
      expect(record).toEqual({
        id: expect.any(String),
        productId: food.id,
        receiptId: l2,
        quantity: 10,
        reason: 'EXPIRED',
        note: null,
        createdAt: ledgerRow.createdAt
      })
      expect(client.db.select().from(stockWriteOffs).all()).toEqual([
        {
          id: record.id,
          productId: food.id,
          stockTransactionId: ledgerRow.id,
          receiptId: l2,
          quantity: 10,
          reason: 'EXPIRED',
          note: null,
          createdAt: record.createdAt
        }
      ])
    })

    it('writing off part of a lot leaves the rest of it', () => {
      const { food, l2 } = twoLots()

      writeOff(food, { receiptId: l2, quantity: 4 })

      expect(stockOf(food)).toBe(16)
      expect(remainingByLot(food)).toEqual([
        ['L2', 6],
        ['L1', 10]
      ])
      expect(expiringLots()).toEqual([
        ['L2', 6],
        ['L1', 10]
      ])
    })

    it('writing off without a lot takes the oldest stock first, as a sale does', () => {
      const { food } = twoLots()

      const record = writeOff(food, { quantity: 3 })

      expect(stockOf(food)).toBe(17)
      expect(remainingByLot(food)).toEqual([
        ['L2', 10],
        ['L1', 7]
      ])
      expect(record.receiptId).toBeNull()
      expect(client.db.select().from(stockWriteOffs).get()?.receiptId).toBeNull()
    })

    it('rejects more than is left in the lot, even with enough stock, and changes nothing', () => {
      const { food, l2 } = twoLots()
      writeOff(food, { receiptId: l2, quantity: 4 })
      const before = snapshot()

      const err = rejection(() => writeOff(food, { receiptId: l2, quantity: 7 }))

      expect(err).toBeInstanceOf(WriteOffValidationError)
      expect(err.message).toBe('Only 6 of "Cat Food" are left in that lot')
      expect(snapshot()).toEqual(before)
      // Exactly what is left is accepted.
      writeOff(food, { receiptId: l2, quantity: 6 })
      expect(remainingByLot(food)).toEqual([
        ['L2', 0],
        ['L1', 10]
      ])
    })

    it('rejects more than the stock, or a lot of another product, and changes nothing', () => {
      const { food } = twoLots()
      const treats = addProduct('2', 'Dog Treats')
      const treatsLot = receive(treats, 5, null, 'T1')
      const before = snapshot()

      const tooMany = rejection(() => writeOff(food, { quantity: 21 }))
      expect(tooMany).toBeInstanceOf(WriteOffValidationError)
      expect(tooMany.message).toBe('Only 20 of "Cat Food" in stock')

      for (const receiptId of [treatsLot, MISSING_ID]) {
        const otherLot = rejection(() => writeOff(food, { receiptId }))
        expect(otherLot).toBeInstanceOf(WriteOffValidationError)
        expect(otherLot.message).toBe('That lot is not part of Cat Food')
      }

      const missing = rejection(() => writeOff(food, { productId: MISSING_ID }))
      expect(missing).toBeInstanceOf(WriteOffValidationError)
      expect(missing.message).toBe('The product no longer exists')
      expect(snapshot()).toEqual(before)
    })

    it('rejects invalid input with a WriteOffValidationError and changes nothing', () => {
      const { food } = twoLots()
      const before = snapshot()

      const invalid: [Record<string, unknown>, string][] = [
        [{ quantity: 0 }, 'Quantity must be a whole number of 1 or more, got 0'],
        [{ quantity: 1.5 }, 'Quantity must be a whole number of 1 or more, got 1.5'],
        [{ quantity: '2' }, 'Quantity must be a whole number of 1 or more, got 2'],
        [{ reason: 'LOST' }, 'Choose a reason: Damaged, Expired or Other'],
        [{ reason: undefined }, 'Choose a reason: Damaged, Expired or Other'],
        [{ note: 'A'.repeat(201) }, 'Note must be 200 characters or fewer'],
        [{ reason: 'OTHER', note: null }, 'A note is required when the reason is Other'],
        [{ reason: 'OTHER', note: '   ' }, 'A note is required when the reason is Other'],
        [{ note: 5 }, 'Write-off details are missing'],
        [{ productId: 5 }, 'Write-off details are missing'],
        [{ receiptId: 5 }, 'Write-off details are missing']
      ]
      for (const [overrides, message] of invalid) {
        const err = rejection(() => writeOff(food, overrides as Partial<WriteOffInput>))
        expect(err).toBeInstanceOf(WriteOffValidationError)
        expect(err.message).toBe(message)
      }
      for (const input of [null, undefined, 'x', 5]) {
        const err = rejection(() => writeOffStock(client.db, input as unknown as WriteOffInput))
        expect(err).toBeInstanceOf(WriteOffValidationError)
        expect(err.message).toBe('Write-off details are missing')
      }
      expect(snapshot()).toEqual(before)
    })

    it('trims the note, stores a blank one as null and accepts 200 characters', () => {
      const { food } = twoLots()

      expect(writeOff(food, { reason: 'OTHER', note: '  Chewed by mice ' }).note).toBe(
        'Chewed by mice'
      )
      expect(writeOff(food, { note: '   ' }).note).toBeNull()
      expect(writeOff(food, { note: 'A'.repeat(200) }).note).toHaveLength(200)
      expect(
        client.db
          .select()
          .from(stockWriteOffs)
          .all()
          .map((row) => row.note)
      ).toEqual(['Chewed by mice', null, 'A'.repeat(200)])
    })

    it('writes off an inactive product whose stock is beyond what was received', () => {
      const food = addProduct('1', 'Cat Food')
      updateProduct(client.db, food.id, { stock: 5 })
      updateProduct(client.db, food.id, { isActive: false })

      writeOff(food, { quantity: 2 })

      expect(stockOf(food)).toBe(3)
    })
  })

  describe('getWriteOffOptions', () => {
    it('gives the name, the stock and the lots with stock left, soonest expiry first', () => {
      const food = addProduct('1', 'Cat Food')
      receive(food, 5, '2027-05-01', 'SOLD')
      const noExpiry = receive(food, 5, null)
      const february = receive(food, 5, '2027-02-01', 'FEB', 4000)
      const march = receive(food, 5, '2027-03-01', 'MAR')
      const februaryLater = receive(food, 1, '2027-02-01', 'FEB2')
      sell(food, 5)
      writeOff(food, { receiptId: february, quantity: 2 })

      const options = getWriteOffOptions(client.db, food.id)

      expect(options.productName).toBe('Cat Food')
      expect(options.stock).toBe(14)
      const [first] = remainingByReceipt(client.db, food.id).filter(
        ({ receipt }) => receipt.id === february
      )
      expect(options.lots).toEqual([
        {
          receiptId: february,
          lotNumber: 'FEB',
          expiryDate: '2027-02-01',
          receivedAt: first.receipt.receivedAt,
          remaining: 3,
          unitCostCents: 4000
        },
        expect.objectContaining({ receiptId: februaryLater, remaining: 1 }),
        expect.objectContaining({ receiptId: march, remaining: 5 }),
        expect.objectContaining({ receiptId: noExpiry, expiryDate: null, remaining: 5 })
      ])
    })

    it('works for an inactive product and rejects one that does not exist', () => {
      const food = addProduct('1', 'Cat Food')
      updateProduct(client.db, food.id, { stock: 2, isActive: false })

      expect(getWriteOffOptions(client.db, food.id)).toEqual({
        productName: 'Cat Food',
        stock: 2,
        lots: []
      })
      const err = rejection(() => getWriteOffOptions(client.db, MISSING_ID))
      expect(err).toBeInstanceOf(WriteOffValidationError)
      expect(err.message).toBe('The product no longer exists')
    })
  })

  it('opens a database made before write-offs and counts existed, with its lots unchanged', () => {
    client.sqlite.close()
    const legacyFile = path.join(dir, 'legacy.db')
    const legacyMigrations = path.join(dir, 'drizzle-before')
    fs.cpSync(MIGRATIONS, legacyMigrations, { recursive: true })
    const journalPath = path.join(legacyMigrations, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
      entries: { idx: number }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.idx <= 13)
    fs.writeFileSync(journalPath, JSON.stringify(journal))

    client = createDbClient(legacyFile, legacyMigrations)
    // Only writes here: every lot read now also reads stock_write_offs, which this schema lacks.
    const food = addProduct('1', 'Cat Food')
    receiveStock(client.db, {
      productId: food.id,
      quantity: 10,
      expiryDate: '2026-12-20',
      lotNumber: 'L1',
      unitCostCents: null
    })
    sellOnOldSchema(food, 3)
    const newTables = (): unknown[] =>
      client.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('stock_write_offs', 'stock_counts', 'stock_count_items') ORDER BY name"
        )
        .all()
    expect(newTables()).toEqual([])
    client.sqlite.close()

    client = createDbClient(legacyFile, MIGRATIONS)

    expect(newTables()).toEqual([
      { name: 'stock_count_items' },
      { name: 'stock_counts' },
      { name: 'stock_write_offs' }
    ])
    expect(
      getExpiringStock(client.db, '2026-12-07', 30).map((row) => [
        row.productName,
        row.lotNumber,
        row.remaining
      ])
    ).toEqual([['Cat Food', 'L1', 7]])
    expect(stockOf(food)).toBe(7)
  })
})
