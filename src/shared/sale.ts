import type { SaleReturnRecord } from './returns'

export interface SaleLineInput {
  productId: string
  productName: string
  unitPriceCents: number
  quantity: number
  // Satang off the whole line, not per unit; missing means 0.
  discountCents?: number
}

export interface SaleItemRecord {
  id: string
  saleId: string
  productId: string
  productName: string
  priceCents: number
  quantity: number
  discountCents: number
  // priceCents × quantity − discountCents
  totalCents: number
}

export const PAYMENT_METHODS = ['CASH', 'QR', 'CARD'] as const

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

// The one human-readable label per payment method — every UI surface that
// displays a PaymentMethod to a user (the checkout modal, the Dashboard's
// payment-method chart, ...) reads from this, not a locally re-hardcoded
// copy that could drift from it.
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  QR: 'QR',
  CARD: 'Card'
}

export const SALE_STATUSES = ['COMPLETED', 'VOID'] as const

export type SaleStatus = (typeof SALE_STATUSES)[number]

export interface SaleRecord {
  id: string
  billNumber: number
  totalCents: number
  status: SaleStatus
  paymentMethod: PaymentMethod
  discountCents: number
  memberId: string | null
  memberDiscountCents: number
  // Cash sales only; null for QR/Card and for sales made before it was recorded.
  cashReceivedCents: number | null
  createdAt: string
  items: SaleItemRecord[]
  // Detail only (getSaleWithItems): null when the sale has no member.
  memberName?: string | null
  memberPhone?: string | null
  voidReason?: string
  voidedAt?: string
  // Detail only (getSaleWithItems): oldest first, [] when nothing was returned.
  returns?: SaleReturnRecord[]
}
