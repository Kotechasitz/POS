import { desc, eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { stockTransactions } from '../schema'
import type { StockHistoryEntry, StockTransactionType } from '../../../shared/stockHistory'
import { getBillNumbers } from './sales-history-repository'

export function getStockHistory(db: BetterSQLite3Database, productId: string): StockHistoryEntry[] {
  const rows = db
    .select()
    .from(stockTransactions)
    .where(eq(stockTransactions.productId, productId))
    // rowid breaks createdAt ties by insertion order; the UUID id would be random.
    .orderBy(desc(stockTransactions.createdAt), desc(sql`rowid`))
    .all()

  const billNumbers = getBillNumbers(
    db,
    new Set(rows.flatMap((row) => (row.referenceId ? [row.referenceId] : [])))
  )

  return rows.map((row) => ({
    ...row,
    type: row.type as StockTransactionType,
    billNumber: row.referenceId ? (billNumbers.get(row.referenceId) ?? null) : null
  }))
}
