// Highest count one product can be saved with; a missed scan can type a whole barcode into the field.
export const COUNT_MAX_QUANTITY = 99_999

// systemQuantity is the stock noted when the row was first counted, not when the count is finished.
export interface StockCountItemInput {
  productId: string
  systemQuantity: number
  countedQuantity: number
}

export interface FinishStockCountInput {
  startedAt: string
  note: string | null
  items: StockCountItemInput[]
}

export interface StockCountSummary {
  id: string
  startedAt: string
  createdAt: string
  note: string | null
  productCount: number
  // Pieces short, as a positive number.
  shortQuantity: number
  overQuantity: number
}

export interface StockCountItemRecord {
  productId: string
  productName: string
  systemQuantity: number
  countedQuantity: number
  difference: number
}
