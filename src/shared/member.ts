import { Money } from './money'

export interface MemberRecord {
  id: string
  phone: string
  name: string
  createdAt: string
  updatedAt: string
}

export interface MemberInput {
  phone: string
  name: string
}

export const MEMBER_DISCOUNT_PERCENT = 5

// Digits only after dropping spaces and dashes; a Thai number starts with 0 and has 9 (landline)
// or 10 (mobile) digits. Anything else, including a scanned 13-digit barcode, is null.
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/[\s-]/g, '')
  return /^0\d{8,9}$/.test(digits) ? digits : null
}

// Shared by the POS preview and completeSale so both compute the same number.
export function memberDiscountCents(subtotalCents: number, manualDiscountCents: number): number {
  if (manualDiscountCents >= subtotalCents) {
    return 0
  }
  return Money.fromCents(subtotalCents)
    .subtract(Money.fromCents(manualDiscountCents))
    .percentOf(MEMBER_DISCOUNT_PERCENT).cents
}
