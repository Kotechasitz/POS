import { randomUUID } from 'node:crypto'
import { desc, eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { products, stockCountItems, stockCounts } from '../schema'
import {
  COUNT_MAX_QUANTITY,
  type FinishStockCountInput,
  type StockCountItemRecord,
  type StockCountSummary
} from '../../../shared/stockCount'
import { cleanNote, isCount, isIsoTime, isObject } from '../../../shared/validation'
import { changeStock } from './stock-ledger'

export class StockCountValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StockCountValidationError'
  }
}

// The input comes straight from the renderer: types first, what they mean is checked after.
function checkTypes(input: unknown): FinishStockCountInput {
  if (
    !isObject(input) ||
    (input.note !== null && typeof input.note !== 'string') ||
    !Array.isArray(input.items) ||
    !input.items.every((item) => isObject(item) && typeof item.productId === 'string')
  ) {
    throw new StockCountValidationError('Count details are missing')
  }
  return input as unknown as FinishStockCountInput
}

const countDifference = sql<number>`${stockCountItems.countedQuantity} - ${stockCountItems.systemQuantity}`

// The stock is adjusted by the difference, not set to the count, so a sale made while counting stays.
export function finishStockCount(
  db: BetterSQLite3Database,
  input: FinishStockCountInput
): StockCountSummary {
  return db.transaction((tx) => {
    const { startedAt, note, items } = checkTypes(input)
    if (!isIsoTime(startedAt)) {
      throw new StockCountValidationError(
        `Count start time must be an ISO date and time, got ${String(startedAt)}`
      )
    }
    const cleanedNote = cleanNote(note, StockCountValidationError)
    if (items.length === 0) {
      throw new StockCountValidationError('Count at least one product')
    }

    const seen = new Set<string>()
    const lines = items.map(({ productId, systemQuantity, countedQuantity }) => {
      // Inactive products are still saved: they were made inactive while counting.
      const product = tx.select().from(products).where(eq(products.id, productId)).get()
      if (!product) {
        throw new StockCountValidationError('A counted product no longer exists')
      }
      if (seen.has(productId)) {
        throw new StockCountValidationError(`${product.name} is counted twice`)
      }
      seen.add(productId)
      if (!isCount(systemQuantity) || !isCount(countedQuantity)) {
        throw new StockCountValidationError(
          `Counted quantity of "${product.name}" must be a whole number of 0 or more`
        )
      }
      if (countedQuantity > COUNT_MAX_QUANTITY) {
        throw new StockCountValidationError(
          `Counted quantity of "${product.name}" must be ${COUNT_MAX_QUANTITY.toLocaleString('en-US')} or less`
        )
      }
      return {
        product,
        systemQuantity,
        countedQuantity,
        difference: countedQuantity - systemQuantity
      }
    })
    // After every line is valid, so an input error is reported before a stock change.
    for (const { product, difference } of lines) {
      if (product.stock + difference < 0) {
        throw new StockCountValidationError(
          `Stock of ${product.name} changed while counting — count it again`
        )
      }
    }

    const id = randomUUID()
    const now = new Date().toISOString()
    tx.insert(stockCounts).values({ id, note: cleanedNote, startedAt, createdAt: now }).run()
    for (const { product, systemQuantity, countedQuantity, difference } of lines) {
      const productId = product.id
      // Stock counted over gets no receipt: its lot is unknown, and a new receipt would hide older lots.
      const stockTransactionId =
        difference === 0
          ? null
          : changeStock(tx, {
              productId,
              quantity: difference,
              type: 'COUNT',
              referenceId: id,
              now
            })
      tx.insert(stockCountItems)
        .values({
          id: randomUUID(),
          countId: id,
          productId,
          systemQuantity,
          countedQuantity,
          stockTransactionId
        })
        .run()
    }

    return {
      id,
      startedAt,
      createdAt: now,
      note: cleanedNote,
      productCount: lines.length,
      shortQuantity: lines.reduce((sum, line) => sum + Math.max(-line.difference, 0), 0),
      overQuantity: lines.reduce((sum, line) => sum + Math.max(line.difference, 0), 0)
    }
  })
}

export function listStockCounts(db: BetterSQLite3Database): StockCountSummary[] {
  return (
    db
      .select({
        id: stockCounts.id,
        startedAt: stockCounts.startedAt,
        createdAt: stockCounts.createdAt,
        note: stockCounts.note,
        productCount: sql<number>`COUNT(${stockCountItems.id})`,
        shortQuantity: sql<number>`COALESCE(SUM(MAX(-(${countDifference}), 0)), 0)`,
        overQuantity: sql<number>`COALESCE(SUM(MAX(${countDifference}, 0)), 0)`
      })
      .from(stockCounts)
      .leftJoin(stockCountItems, eq(stockCountItems.countId, stockCounts.id))
      .groupBy(stockCounts.id)
      // rowid breaks createdAt ties by insertion order; the UUID id would be random.
      .orderBy(desc(stockCounts.createdAt), desc(sql`${stockCounts}.rowid`))
      .all()
  )
}

export function getStockCountItems(
  db: BetterSQLite3Database,
  countId: string
): StockCountItemRecord[] {
  return db
    .select({
      productId: stockCountItems.productId,
      productName: products.name,
      systemQuantity: stockCountItems.systemQuantity,
      countedQuantity: stockCountItems.countedQuantity,
      difference: countDifference
    })
    .from(stockCountItems)
    .innerJoin(products, eq(products.id, stockCountItems.productId))
    .where(eq(stockCountItems.countId, countId))
    .all()
    .sort((a, b) => a.productName.localeCompare(b.productName))
}

// Read when a row is first counted, so In system is the stock at that moment, not when the tab opened.
export function getCurrentStock(db: BetterSQLite3Database, productId: string): number {
  const product = db
    .select({ stock: products.stock })
    .from(products)
    .where(eq(products.id, productId))
    .get()
  if (!product) {
    throw new StockCountValidationError('The product no longer exists')
  }
  return product.stock
}
