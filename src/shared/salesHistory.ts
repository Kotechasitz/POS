import type { PaymentMethod, SaleStatus } from './sale'

export interface SaleListItem {
  id: string
  billNumber: number
  totalCents: number
  discountCents: number
  memberDiscountCents: number
  memberName: string | null
  memberPhone: string | null
  createdAt: string
  itemCount: number
  status: SaleStatus
  paymentMethod: PaymentMethod
}
