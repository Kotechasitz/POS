import type { MemberRecord } from './member'

export const DISCOUNT_MODES = ['BAHT', 'PERCENT'] as const

export type DiscountMode = (typeof DISCOUNT_MODES)[number]

// What the cashier typed, kept raw so resuming restores the field exactly.
export interface HeldDiscount {
  mode: DiscountMode
  input: string
}

// The member attached to the cart; only what the POS shows and sends.
export type CartMember = Pick<MemberRecord, 'id' | 'name' | 'phone'>

// One cart line as held: the price is the one at hold time.
export interface HeldCartLine {
  productId: string
  quantity: number
  unitPriceCents: number
  // Absent on lines without an item discount and on carts held before item discounts existed.
  discount?: HeldDiscount
}

export interface HoldCartInput {
  label: string
  memberId: string | null
  discount: HeldDiscount
  items: HeldCartLine[]
}

// totalCents is the sum of the held lines at their hold-time prices, before any discount.
export interface HeldCartSummary {
  id: string
  label: string | null
  itemCount: number
  totalCents: number
  heldAt: string
}

export interface ResumedCartItem {
  productId: string
  barcode: string
  name: string
  unitPriceCents: number
  stock: number
  quantity: number
  discount?: HeldDiscount
}

export type HeldCartChange =
  | { type: 'REMOVED'; productName: string; reason: 'INACTIVE' | 'OUT_OF_STOCK' | 'MISSING' }
  | { type: 'REDUCED'; productName: string; from: number; to: number }
  | { type: 'REPRICED'; productName: string; fromCents: number; toCents: number }

export type ResumeHeldCartResult =
  | {
      status: 'RESUMED'
      items: ResumedCartItem[]
      discount: HeldDiscount
      member: CartMember | null
      changes: HeldCartChange[]
    }
  | { status: 'NOTHING_SELLABLE'; changes: HeldCartChange[] }
