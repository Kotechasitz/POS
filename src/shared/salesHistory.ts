import type { PaymentMethod, SaleStatus } from './sale'
import type { ReturnState } from './returns'

export interface SaleListItem {
  id: string
  billNumber: number
  totalCents: number
  discountCents: number
  // Sum of the bill's line discounts; discountCents is the bill discount only.
  lineDiscountCents: number
  memberDiscountCents: number
  memberName: string | null
  memberPhone: string | null
  createdAt: string
  itemCount: number
  status: SaleStatus
  paymentMethod: PaymentMethod
  returnState: ReturnState
  // Sum of every refund on this bill; totalCents stays the original bill total.
  refundedCents: number
}
