import { desc, eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { alias } from 'drizzle-orm/sqlite-core'
import { stockCountItems, stockReceipts, stockTransactions, stockWriteOffs } from '../schema'
import type { StockHistoryEntry, StockTransactionType } from '../../../shared/stockHistory'
import type { WriteOffReason } from '../../../shared/writeOffs'
import { getBillNumbers } from './sales-history-repository'
import { toReceiptDetails } from './receiving-repository'

// The lot a write-off was tied to; stock_receipts is already joined for the row's own receipt.
const writeOffLot = alias(stockReceipts, 'write_off_lot')

export function getStockHistory(db: BetterSQLite3Database, productId: string): StockHistoryEntry[] {
  const rows = db
    .select({
      row: stockTransactions,
      receipt: stockReceipts,
      writeOff: stockWriteOffs,
      lot: { lotNumber: writeOffLot.lotNumber, expiryDate: writeOffLot.expiryDate },
      countItem: stockCountItems
    })
    .from(stockTransactions)
    // Linked by stock_transaction_id only: both sides of a repack share one reference_id.
    // It is unique on each joined table, so no join repeats a ledger row.
    .leftJoin(stockReceipts, eq(stockReceipts.stockTransactionId, stockTransactions.id))
    .leftJoin(stockWriteOffs, eq(stockWriteOffs.stockTransactionId, stockTransactions.id))
    .leftJoin(writeOffLot, eq(writeOffLot.id, stockWriteOffs.receiptId))
    .leftJoin(stockCountItems, eq(stockCountItems.stockTransactionId, stockTransactions.id))
    .where(eq(stockTransactions.productId, productId))
    // rowid breaks createdAt ties by insertion order; the UUID id would be random.
    .orderBy(desc(stockTransactions.createdAt), desc(sql`${stockTransactions}.rowid`))
    .all()

  const billNumbers = getBillNumbers(
    db,
    new Set(rows.flatMap(({ row }) => (row.referenceId ? [row.referenceId] : [])))
  )

  return rows.map(({ row, receipt, writeOff, lot, countItem }) => ({
    ...row,
    type: row.type as StockTransactionType,
    billNumber: row.referenceId ? (billNumbers.get(row.referenceId) ?? null) : null,
    receipt: receipt ? toReceiptDetails(receipt) : null,
    writeOff: writeOff
      ? {
          reason: writeOff.reason as WriteOffReason,
          note: writeOff.note,
          lotNumber: lot?.lotNumber ?? null,
          expiryDate: lot?.expiryDate ?? null
        }
      : null,
    count: countItem
      ? { systemQuantity: countItem.systemQuantity, countedQuantity: countItem.countedQuantity }
      : null
  }))
}
