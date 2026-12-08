import type { ReceiptDetails } from './receiving'
import type { WriteOffReason } from './writeOffs'

export type StockTransactionType =
  'SALE' | 'VOID' | 'INITIAL' | 'ADJUST' | 'REPACK' | 'RECEIVE' | 'RETURN' | 'COUNT' | 'WRITE_OFF'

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
  // WRITE_OFF rows only; lot and expiry come from the receipt it was tied to, if any.
  writeOff: {
    reason: WriteOffReason
    note: string | null
    lotNumber: string | null
    expiryDate: string | null
  } | null
  // COUNT rows only.
  count: { systemQuantity: number; countedQuantity: number } | null
}
