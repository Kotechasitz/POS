export type StockTransactionType = 'SALE' | 'VOID' | 'INITIAL' | 'ADJUST' | 'REPACK'

export interface StockHistoryEntry {
  id: string
  productId: string
  type: StockTransactionType
  quantity: number
  createdAt: string
  referenceId: string | null
  billNumber: number | null
}
