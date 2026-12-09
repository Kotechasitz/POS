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
import { saleReturnItems, saleReturns, stockReceipts, stockTransactions } from '../schema'
import { createProduct, getProductById, searchProducts, updateProduct } from './product-repository'
import { completeSale } from './sale-repository'
import { createMember } from './member-repository'
import { getSaleWithItems, listSales, voidSale } from './sales-history-repository'
import { receiveStock } from './receiving-repository'
import { repackProduct } from './repack-repository'
import { createReturn, getReturnsForSale, ReturnValidationError } from './return-repository'
import type { ProductRecord } from '../../../shared/product'
import type { SaleRecord } from '../../../shared/sale'
import { refundForLines } from '../../../shared/returns'
import type { CreateReturnInput, ReturnLineInput } from '../../../shared/returns'

const MIGRATIONS = path.resolve(__dirname, '../../../../drizzle')

describe('return repository', () => {
  let dir: string
  let client: DbClient

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-return-'))
    client = createDbClient(path.join(dir, 'pos.db'), MIGRATIONS)
  })

  afterEach(() => {
    vi.useRealTimers()
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function addProduct(
    barcode: string,
    name: string,
    priceCents: number,
    stock = 50
  ): ProductRecord {
    return createProduct(client.db, { barcode, name, priceCents, stock })
  }

  function sell(
    lines: [ProductRecord, number][],
    discountCents = 0,
    memberId: string | null = null
  ): SaleRecord {
    return completeSale(
      client.db,
      lines.map(([product, quantity]) => ({
        productId: product.id,
        productName: product.name,
        unitPriceCents: product.priceCents,
        quantity
      })),
      'CASH',
      discountCents,
      memberId
    )
  }

  // Today's completeSale writes columns an older schema lacks, so the old app's sale is written in SQL.
  function sellOnOldSchema(product: ProductRecord, quantity: number): string {
    const saleId = randomUUID()
    const now = new Date().toISOString()
    const totalCents = product.priceCents * quantity
    client.sqlite
      .prepare('INSERT INTO sales (id, bill_number, total_cents, created_at) VALUES (?, 1, ?, ?)')
      .run(saleId, totalCents, now)
    client.sqlite
      .prepare(
        'INSERT INTO sale_items (id, sale_id, product_id, product_name, price_cents, quantity, total_cents) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(randomUUID(), saleId, product.id, product.name, product.priceCents, quantity, totalCents)
    client.sqlite
      .prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ?')
      .run(quantity, now, product.id)
    client.sqlite
      .prepare(
        "INSERT INTO stock_transactions (id, product_id, type, quantity, reference_id, created_at) VALUES (?, ?, 'SALE', ?, ?, ?)"
      )
      .run(randomUUID(), product.id, -quantity, saleId, now)
    return saleId
  }

  function returnInput(sale: SaleRecord, lines: ReturnLineInput[]): CreateReturnInput {
    return { saleId: sale.id, reason: 'Customer changed their mind', refundMethod: 'CASH', lines }
  }

  function line(
    sale: SaleRecord,
    index: number,
    quantity: number,
    restock = true
  ): ReturnLineInput {
    return { saleItemId: sale.items[index].id, quantity, restock }
  }

  function snapshot(): unknown {
    return {
      stock: searchProducts(client.db).map(({ id, stock }) => ({ id, stock })),
      ledger: client.db.select().from(stockTransactions).all().length,
      receipts: client.db.select().from(stockReceipts).all().length,
      returns: client.db.select().from(saleReturns).all(),
      returnItems: client.db.select().from(saleReturnItems).all()
    }
  }

  function rejection(action: () => unknown): Error {
    try {
      action()
    } catch (error) {
      return error as Error
    }
    throw new Error('Expected the call to throw')
  }

  it('returns part of a line to stock with a RETURN ledger row and an empty receipt linked to it', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = sell([[food, 3]])

    const record = createReturn(client.db, {
      ...returnInput(sale, [line(sale, 0, 1)]),
      reason: '  Wrong flavour  ',
      refundMethod: 'QR'
    })

    expect(record).toEqual({
      id: expect.any(String),
      saleId: sale.id,
      reason: 'Wrong flavour',
      refundMethod: 'QR',
      refundCents: 10000,
      createdAt: expect.any(String),
      items: [
        {
          id: expect.any(String),
          saleItemId: sale.items[0].id,
          productName: 'Cat Food',
          quantity: 1,
          restocked: true
        }
      ]
    })
    expect(getProductById(client.db, food.id)?.stock).toBe(8)
    const returnRows = client.db
      .select()
      .from(stockTransactions)
      .where(eq(stockTransactions.type, 'RETURN'))
      .all()
    expect(returnRows).toEqual([
      expect.objectContaining({ productId: food.id, quantity: 1, referenceId: sale.id })
    ])
    const receipts = client.db
      .select()
      .from(stockReceipts)
      .where(eq(stockReceipts.source, 'RETURN'))
      .all()
    expect(receipts).toEqual([
      expect.objectContaining({
        productId: food.id,
        stockTransactionId: returnRows[0].id,
        quantity: 1,
        expiryDate: null,
        lotNumber: null,
        unitCostCents: null
      })
    ])
    expect(getReturnsForSale(client.db, sale.id)).toEqual([record])
  })

  it('records a damaged item without touching stock, the ledger or receipts', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = sell([[food, 3]])
    const ledgerBefore = client.db.select().from(stockTransactions).all().length
    const receiptsBefore = client.db.select().from(stockReceipts).all().length

    createReturn(client.db, returnInput(sale, [line(sale, 0, 1, false)]))

    expect(getProductById(client.db, food.id)?.stock).toBe(7)
    expect(client.db.select().from(stockTransactions).all()).toHaveLength(ledgerBefore)
    expect(client.db.select().from(stockReceipts).all()).toHaveLength(receiptsBefore)
    expect(client.db.select().from(saleReturnItems).all()).toEqual([
      expect.objectContaining({ saleItemId: sale.items[0].id, quantity: 1, restocked: false })
    ])
  })

  it('rejects returning more than is left on the line, naming the product, and changes nothing', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = sell([[food, 3]])
    createReturn(client.db, returnInput(sale, [line(sale, 0, 2)]))
    const before = snapshot()

    const error = rejection(() => createReturn(client.db, returnInput(sale, [line(sale, 0, 2)])))

    expect(error).toBeInstanceOf(ReturnValidationError)
    expect(error.message).toBe('Only 1 of "Cat Food" can still be returned')
    expect(snapshot()).toEqual(before)
  })

  it('limits each bill line by its own quantity when the same product is on two lines', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = sell([
      [food, 2],
      [food, 1]
    ])

    // Counted by product, 3 were sold, so 2 would wrongly be allowed on the 1-unit line.
    expect(() => createReturn(client.db, returnInput(sale, [line(sale, 1, 2)]))).toThrow(
      'Only 1 of "Cat Food" can still be returned'
    )
    createReturn(client.db, returnInput(sale, [line(sale, 0, 2), line(sale, 1, 1)]))

    expect(getProductById(client.db, food.id)?.stock).toBe(10)
    expect(() => createReturn(client.db, returnInput(sale, [line(sale, 1, 1)]))).toThrow(
      'Only 0 of "Cat Food" can still be returned'
    )
  })

  it('refunds exactly the bill total over several returns of an odd discount, never below 0', () => {
    const a = addProduct('1', 'A', 3333)
    const b = addProduct('2', 'B', 3333)
    const c = addProduct('3', 'C', 3334)
    const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
    const sale = sell(
      [
        [a, 1],
        [b, 1],
        [c, 1]
      ],
      1000,
      member.id
    )
    expect(sale.totalCents).toBe(8550)

    const refunds = [0, 1, 2].map(
      (index) => createReturn(client.db, returnInput(sale, [line(sale, index, 1)])).refundCents
    )

    expect(refunds).toEqual([2850, 2849, 2851])
    expect(refunds.reduce((sum, cents) => sum + cents, 0)).toBe(sale.totalCents)
  })

  it('records the refund shown in the preview for a discounted line returned in parts', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = completeSale(
      client.db,
      [
        {
          productId: food.id,
          productName: food.name,
          unitPriceCents: food.priceCents,
          quantity: 3,
          discountCents: 2000
        }
      ],
      'CASH',
      1000
    )
    expect(sale.totalCents).toBe(27000)

    const refunds = [1, 2, 3].map(() => {
      // Built the way ReturnItemsModal builds its preview from the bill detail.
      const shown = getSaleWithItems(client.db, sale.id)!
      const earlier = shown.returns ?? []
      const preview = refundForLines(
        {
          totalCents: shown.totalCents,
          items: shown.items,
          returnedBefore: earlier.flatMap((saleReturn) => saleReturn.items),
          refundedBeforeCents: earlier.reduce((sum, saleReturn) => sum + saleReturn.refundCents, 0)
        },
        [{ saleItemId: shown.items[0].id, quantity: 1 }]
      ).refundCents
      const stored = createReturn(client.db, returnInput(sale, [line(sale, 0, 1)])).refundCents
      expect(stored).toBe(preview)
      return stored
    })

    expect(refunds).toEqual([9000, 9000, 9000])
    expect(refunds.reduce((sum, cents) => sum + cents, 0)).toBe(27000)
  })

  it('rejects bad input with ReturnValidationError and changes nothing', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = sell([[food, 3]])
    const other = sell([[food, 1]])
    const good = returnInput(sale, [line(sale, 0, 1)])
    const before = snapshot()

    const cases: [unknown, string | null][] = [
      [{ ...good, reason: '' }, 'A reason is required to return items'],
      [{ ...good, reason: '   ' }, 'A reason is required to return items'],
      [{ ...good, reason: 'x'.repeat(201) }, 'Reason must be 200 characters or fewer'],
      [{ ...good, reason: 42 }, null],
      [{ ...good, refundMethod: 'BTC' }, null],
      [{ ...good, lines: [] }, 'Choose at least one item to return'],
      [{ ...good, lines: 'all' }, null],
      [{ ...good, lines: [line(sale, 0, 0)] }, null],
      [{ ...good, lines: [line(sale, 0, 1.5)] }, null],
      [{ ...good, lines: [{ ...line(sale, 0, 1), restock: 'yes' }] }, null],
      [{ ...good, lines: [line(other, 0, 1)] }, 'An item is not part of bill #1'],
      [{ ...good, lines: [line(sale, 0, 1), line(sale, 0, 1)] }, null],
      [{ ...good, lines: [null] }, null],
      [{ ...good, saleId: 7 }, null],
      [null, null],
      ['return everything', null]
    ]
    for (const [input, message] of cases) {
      const error = rejection(() => createReturn(client.db, input as CreateReturnInput))
      expect(error, JSON.stringify(input)).toBeInstanceOf(ReturnValidationError)
      if (message !== null) {
        expect(error.message).toBe(message)
      }
    }
    expect(snapshot()).toEqual(before)
  })

  it('accepts a reason of exactly 200 characters', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = sell([[food, 1]])

    const record = createReturn(client.db, {
      ...returnInput(sale, [line(sale, 0, 1)]),
      reason: 'x'.repeat(200)
    })

    expect(record.reason).toHaveLength(200)
  })

  it('rejects a return on a void bill or a bill that no longer exists', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = sell([[food, 1]])
    voidSale(client.db, sale.id, 'Wrong item')
    const before = snapshot()

    const onVoid = rejection(() => createReturn(client.db, returnInput(sale, [line(sale, 0, 1)])))
    expect(onVoid).toBeInstanceOf(ReturnValidationError)
    expect(onVoid.message).toBe('Bill #1 is void and cannot take a return')

    const missing = rejection(() =>
      createReturn(client.db, { ...returnInput(sale, [line(sale, 0, 1)]), saleId: 'gone' })
    )
    expect(missing).toBeInstanceOf(ReturnValidationError)
    expect(missing.message).toBe('The bill no longer exists')
    expect(snapshot()).toEqual(before)
  })

  it('takes back an inactive product into stock', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = sell([[food, 2]])
    updateProduct(client.db, food.id, { isActive: false })

    createReturn(client.db, returnInput(sale, [line(sale, 0, 1)]))

    expect(getProductById(client.db, food.id)?.stock).toBe(9)
  })

  it('lists returns oldest first, and none for a bill without returns', () => {
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const sale = sell([[food, 3]])
    const untouched = sell([[food, 1]])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T10:00:00.000Z'))
    const first = createReturn(client.db, returnInput(sale, [line(sale, 0, 1)]))
    const second = createReturn(client.db, returnInput(sale, [line(sale, 0, 1, false)]))

    expect(getReturnsForSale(client.db, sale.id).map((row) => row.id)).toEqual([
      first.id,
      second.id
    ])
    expect(getReturnsForSale(client.db, untouched.id)).toEqual([])
  })

  it('gives a kilo bag repacked after a return the lot of the oldest real receipt still on hand', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-10T00:00:00.000Z'))
    const bulk = addProduct('1', 'Cat Food 10kg', 50000, 0)
    const unit = addProduct('2', 'Cat Food 1kg', 6000, 0)
    receiveStock(client.db, {
      productId: bulk.id,
      quantity: 2,
      expiryDate: '2027-01-31',
      lotNumber: 'A',
      unitCostCents: 40000
    })
    vi.setSystemTime(new Date('2026-02-01T00:00:00.000Z'))
    const sale = sell([[bulk, 1]])
    createReturn(client.db, returnInput(sale, [line(sale, 0, 1)]))

    repackProduct(client.db, {
      bulkProductId: bulk.id,
      unitProductId: unit.id,
      unitsPerBulk: 10,
      bulkQuantity: 1,
      unitQuantity: 10
    })

    const unitReceipt = client.db
      .select()
      .from(stockReceipts)
      .where(eq(stockReceipts.productId, unit.id))
      .get()
    expect(unitReceipt).toMatchObject({
      source: 'REPACK',
      lotNumber: 'A',
      expiryDate: '2027-01-31',
      unitCostCents: 4000
    })
  })

  it('opens a database made before returns existed, with every bill not returned', () => {
    client.sqlite.close()
    const legacyFile = path.join(dir, 'legacy.db')
    const legacyMigrations = path.join(dir, 'drizzle-before')
    fs.cpSync(MIGRATIONS, legacyMigrations, { recursive: true })
    const journalPath = path.join(legacyMigrations, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
      entries: { idx: number }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.idx <= 12)
    fs.writeFileSync(journalPath, JSON.stringify(journal))

    client = createDbClient(legacyFile, legacyMigrations)
    const food = addProduct('1', 'Cat Food', 10000, 10)
    const saleId = sellOnOldSchema(food, 2)
    expect(
      client.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'sale_returns'").get()
    ).toBeUndefined()
    client.sqlite.close()

    client = createDbClient(legacyFile, MIGRATIONS)
    const sale = getSaleWithItems(client.db, saleId)!

    const tables = client.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE name IN ('sale_returns', 'sale_return_items')")
      .all()
    expect(tables).toHaveLength(2)
    expect(listSales(client.db)).toEqual([
      expect.objectContaining({ id: sale.id, itemCount: 1, returnState: 'NONE', refundedCents: 0 })
    ])
    createReturn(client.db, returnInput(sale, [line(sale, 0, 1)]))
    expect(listSales(client.db)[0]).toMatchObject({ returnState: 'PARTIAL', refundedCents: 10000 })
  })
})
