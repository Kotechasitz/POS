import { desc, eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { stockReceipts, stockTransactions } from '../schema'
import type { StockHistoryEntry, StockTransactionType } from '../../../shared/stockHistory'
import { getBillNumbers } from './sales-history-repository'
import { toReceiptDetails } from './receiving-repository'

export function getStockHistory(db: BetterSQLite3Database, productId: string): StockHistoryEntry[] {
  const rows = db
    .select({ row: stockTransactions, receipt: stockReceipts })
    .from(stockTransactions)
    // Linked by stock_transaction_id only: both sides of a repack share one reference_id.
    .leftJoin(stockReceipts, eq(stockReceipts.stockTransactionId, stockTransactions.id))
    .where(eq(stockTransactions.productId, productId))
    // rowid breaks createdAt ties by insertion order; the UUID id would be random.
    .orderBy(desc(stockTransactions.createdAt), desc(sql`${stockTransactions}.rowid`))
    .all()

  const billNumbers = getBillNumbers(
    db,
    new Set(rows.flatMap(({ row }) => (row.referenceId ? [row.referenceId] : [])))
  )

  return rows.map(({ row, receipt }) => ({
    ...row,
    type: row.type as StockTransactionType,
    billNumber: row.referenceId ? (billNumbers.get(row.referenceId) ?? null) : null,
    receipt: receipt ? toReceiptDetails(receipt) : null
  }))
}
