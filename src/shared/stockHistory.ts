import type { ReceiptDetails } from './receiving'

export type StockTransactionType = 'SALE' | 'VOID' | 'INITIAL' | 'ADJUST' | 'REPACK' | 'RECEIVE'

export interface StockHistoryEntry {
  id: string
  productId: string
  type: StockTransactionType
  quantity: number
  createdAt: string
  referenceId: string | null
  billNumber: number | null
  // The receipt linked to this ledger row by stock_receipts.stock_transaction_id, if any.
  receipt: ReceiptDetails | null
}
