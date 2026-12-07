import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { products, stockTransactions } from '../schema'
import type { StockTransactionType } from '../../../shared/stockHistory'

export interface StockChange {
  productId: string
  // Signed: negative takes stock away. The ledger row gets the same number, so SUM(quantity) = stock.
  quantity: number
  type: StockTransactionType
  referenceId: string | null
  now: string
}

// Every stock change in the app goes through here; call it inside the caller's transaction.
// Returns the id of the ledger row it wrote.
export function changeStock(
  tx: Pick<BetterSQLite3Database, 'update' | 'insert'>,
  { productId, quantity, type, referenceId, now }: StockChange
): string {
  const id = randomUUID()
  tx.update(products)
    .set({ stock: sql`${products.stock} + ${quantity}`, updatedAt: now })
    .where(eq(products.id, productId))
    .run()
  tx.insert(stockTransactions)
    .values({ id, productId, type, quantity, referenceId, createdAt: now })
    .run()
  return id
}
