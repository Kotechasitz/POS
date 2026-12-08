import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { stockCountItems, stockCounts, stockReceipts, stockTransactions } from '../schema'
import { createProduct, getProductById, searchProducts, updateProduct } from './product-repository'
import { completeSale } from './sale-repository'
import { getStockHistory } from './stock-history-repository'
import { getExpiringStock, receiveStock } from './receiving-repository'
import {
  finishStockCount,
  getCurrentStock,
  getStockCountItems,
  listStockCounts,
  StockCountValidationError
} from './stock-count-repository'
import type { ProductRecord } from '../../../shared/product'
import type { FinishStockCountInput, StockCountItemInput } from '../../../shared/stockCount'

const MIGRATIONS = path.resolve(__dirname, '../../../../drizzle')
const MISSING_ID = '9b2f6c1e-0000-4000-8000-000000000000'
const STARTED_AT = '2026-12-08T02:00:00.000Z'

describe('stock count repository', () => {
  let dir: string
  let client: DbClient

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-stock-count-'))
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

  function sell(product: ProductRecord, quantity: number): void {
    completeSale(
      client.db,
      [{ productId: product.id, productName: product.name, unitPriceCents: 100, quantity }],
      'CASH'
    )
  }

  function item(
    product: ProductRecord,
    systemQuantity: number,
    countedQuantity: number
  ): StockCountItemInput {
    return { productId: product.id, systemQuantity, countedQuantity }
  }

  function finish(
    items: StockCountItemInput[],
    overrides: Partial<FinishStockCountInput> = {}
  ): ReturnType<typeof finishStockCount> {
    return finishStockCount(client.db, { startedAt: STARTED_AT, note: null, items, ...overrides })
  }

  function stockOf(product: ProductRecord): number | undefined {
    return getProductById(client.db, product.id)?.stock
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
      counts: client.db.select().from(stockCounts).all(),
      items: client.db.select().from(stockCountItems).all()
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

  describe('finishStockCount', () => {
    it('adjusts stock by the difference with a COUNT row, and writes no row for a match', () => {
      const food = addProduct('1', 'Cat Food', 12)
      const litter = addProduct('2', 'Cat Litter', 5)

      const summary = finish([item(food, 12, 10), item(litter, 5, 5)], { note: '  Shelf A ' })

      expect(stockOf(food)).toBe(10)
      expect(stockOf(litter)).toBe(5)
      const [foodRow] = getStockHistory(client.db, food.id)
      expect(foodRow).toMatchObject({ type: 'COUNT', quantity: -2, referenceId: summary.id })
      expect(getStockHistory(client.db, litter.id).map((row) => row.type)).toEqual(['INITIAL'])
      expect(summary).toEqual({
        id: expect.any(String),
        startedAt: STARTED_AT,
        createdAt: foodRow.createdAt,
        note: 'Shelf A',
        productCount: 2,
        shortQuantity: 2,
        overQuantity: 0
      })
      expect(
        client.db
          .select()
          .from(stockCountItems)
          .all()
          .map((row) => [row.countId, row.productId, row.stockTransactionId])
      ).toEqual([
        [summary.id, food.id, foodRow.id],
        [summary.id, litter.id, null]
      ])
    })

    it('keeps a sale made while counting: noted 12, counted 10, sold 1, ends at 9', () => {
      const food = addProduct('1', 'Cat Food', 12)
      sell(food, 1)

      finish([item(food, 12, 10)])

      expect(stockOf(food)).toBe(9)
    })

    it('rejects the whole count when a difference would take stock below 0, and changes nothing', () => {
      const food = addProduct('1', 'Cat Food', 5)
      const litter = addProduct('2', 'Cat Litter', 4)
      sell(food, 2)
      const before = snapshot()

      const err = rejection(() => finish([item(litter, 4, 6), item(food, 5, 0)]))

      expect(err).toBeInstanceOf(StockCountValidationError)
      expect(err.message).toBe('Stock of Cat Food changed while counting — count it again')
      // An input error on any line is reported before a stock change on another.
      expect(rejection(() => finish([item(food, 5, 0), item(litter, 4, -1)])).message).toBe(
        'Counted quantity of "Cat Litter" must be a whole number of 0 or more'
      )
      expect(snapshot()).toEqual(before)
    })

    it('adds stock counted over without a new receipt, so the lots on the card stay the same', () => {
      const food = addProduct('1', 'Cat Food', 0)
      receiveStock(client.db, {
        productId: food.id,
        quantity: 5,
        expiryDate: '2026-12-10',
        lotNumber: 'L1',
        unitCostCents: null
      })
      const receipts = client.db.select().from(stockReceipts).all()

      finish([item(food, 5, 8)])

      expect(stockOf(food)).toBe(8)
      expect(client.db.select().from(stockReceipts).all()).toEqual(receipts)
      expect(
        getExpiringStock(client.db, '2026-12-08', 7).map((row) => [row.lotNumber, row.remaining])
      ).toEqual([['L1', 5]])
    })

    it('saves a product made inactive while counting', () => {
      const food = addProduct('1', 'Cat Food', 3)
      updateProduct(client.db, food.id, { isActive: false })

      finish([item(food, 3, 1)])

      expect(stockOf(food)).toBe(1)
    })

    it('rejects invalid input with a StockCountValidationError and changes nothing', () => {
      const food = addProduct('1', 'Cat Food', 3)
      const before = snapshot()

      const invalid: [() => unknown, string][] = [
        [() => finish([]), 'Count at least one product'],
        [() => finish([item(food, 3, 2), item(food, 3, 1)]), 'Cat Food is counted twice'],
        [
          () => finish([item(food, 3, -1)]),
          'Counted quantity of "Cat Food" must be a whole number of 0 or more'
        ],
        [
          () => finish([item(food, 3, 2.5)]),
          'Counted quantity of "Cat Food" must be a whole number of 0 or more'
        ],
        [
          () => finish([item(food, -1, 2)]),
          'Counted quantity of "Cat Food" must be a whole number of 0 or more'
        ],
        [
          () => finish([{ productId: food.id, systemQuantity: 3, countedQuantity: '2' as never }]),
          'Counted quantity of "Cat Food" must be a whole number of 0 or more'
        ],
        [
          () => finish([item(food, 3, 100_000)]),
          'Counted quantity of "Cat Food" must be 99,999 or less'
        ],
        [
          () => finish([item(food, 3, 2)], { note: 'A'.repeat(201) }),
          'Note must be 200 characters or fewer'
        ],
        [
          () => finish([{ productId: MISSING_ID, systemQuantity: 1, countedQuantity: 1 }]),
          'A counted product no longer exists'
        ],
        [() => finish([item(food, 3, 2)], { note: 5 as never }), 'Count details are missing'],
        [() => finish([item(food, 3, 2)], { items: 'x' as never }), 'Count details are missing'],
        [() => finish([null as never]), 'Count details are missing'],
        [() => finishStockCount(client.db, null as never), 'Count details are missing']
      ]
      for (const [action, message] of invalid) {
        const err = rejection(action)
        expect(err).toBeInstanceOf(StockCountValidationError)
        expect(err.message).toBe(message)
      }
      for (const startedAt of ['', 'yesterday', '2026-12-08', 5, undefined]) {
        expect(() => finish([item(food, 3, 2)], { startedAt: startedAt as string })).toThrow(
          StockCountValidationError
        )
      }
      expect(snapshot()).toEqual(before)

      // 200 characters and a blank note are accepted; a blank note is stored as null.
      expect(finish([item(food, 3, 3)], { note: 'A'.repeat(200) }).note).toHaveLength(200)
      expect(finish([item(food, 3, 3)], { note: '   ' }).note).toBeNull()
      // The highest count is accepted.
      finish([item(food, 3, 99_999)])
      expect(stockOf(food)).toBe(99_999)
    })
  })

  describe('history', () => {
    it('lists counts newest first with their totals, and each count by product name', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const food = addProduct('1', 'Cat Food', 12)
      const apple = addProduct('2', 'Apple Chews', 5)
      const litter = addProduct('3', 'Cat Litter', 7)
      vi.setSystemTime(new Date('2026-12-07T03:00:00.000Z'))
      const first = finish([item(food, 12, 12)])
      vi.setSystemTime(new Date('2026-12-08T03:00:00.000Z'))
      const second = finish([item(litter, 7, 4), item(food, 12, 10), item(apple, 5, 6)], {
        note: 'Shelf A'
      })

      expect(listStockCounts(client.db)).toEqual([second, first])
      expect(second).toMatchObject({
        createdAt: '2026-12-08T03:00:00.000Z',
        note: 'Shelf A',
        productCount: 3,
        shortQuantity: 5,
        overQuantity: 1
      })
      expect(first).toMatchObject({ productCount: 1, shortQuantity: 0, overQuantity: 0 })
      expect(getStockCountItems(client.db, second.id)).toEqual([
        {
          productId: apple.id,
          productName: 'Apple Chews',
          systemQuantity: 5,
          countedQuantity: 6,
          difference: 1
        },
        {
          productId: food.id,
          productName: 'Cat Food',
          systemQuantity: 12,
          countedQuantity: 10,
          difference: -2
        },
        {
          productId: litter.id,
          productName: 'Cat Litter',
          systemQuantity: 7,
          countedQuantity: 4,
          difference: -3
        }
      ])
      expect(getStockCountItems(client.db, MISSING_ID)).toEqual([])
    })

    it('lists nothing before the first count', () => {
      expect(listStockCounts(client.db)).toEqual([])
    })
  })

  describe('getCurrentStock', () => {
    it('reads the stock from the database, and rejects a product that does not exist', () => {
      const food = addProduct('1', 'Cat Food', 12)
      sell(food, 2)

      expect(getCurrentStock(client.db, food.id)).toBe(10)
      const err = rejection(() => getCurrentStock(client.db, MISSING_ID))
      expect(err).toBeInstanceOf(StockCountValidationError)
      expect(err.message).toBe('The product no longer exists')
    })
  })
})
