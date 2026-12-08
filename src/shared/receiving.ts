export type ReceiptSource = 'RECEIVE' | 'INITIAL' | 'REPACK' | 'RETURN'

export interface ReceiptDetailsInput {
  expiryDate: string | null
  lotNumber: string | null
  unitCostCents: number | null
}

export interface ReceiptDetails extends ReceiptDetailsInput {
  id: string
  source: ReceiptSource
  quantity: number
  receivedAt: string
}

export interface ReceiveStockInput extends ReceiptDetailsInput {
  productId: string
  quantity: number
}

export interface ExpiringStockRow {
  receiptId: string
  productId: string
  productName: string
  lotNumber: string | null
  expiryDate: string
  remaining: number
  // Negative = already expired, 0 = expires today.
  daysLeft: number
}

export const EXPIRY_WINDOWS = [7, 14, 30, 60] as const

// YYYY-MM-DD of the machine's local calendar day (toISOString would give the UTC day).
export function toLocalDateString(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
