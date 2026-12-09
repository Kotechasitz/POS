import { Money } from './money'
import type { PaymentMethod } from './sale'

export const RETURN_REASON_MAX_LENGTH = 200

export type ReturnState = 'NONE' | 'PARTIAL' | 'FULL'

export interface ReturnLineInput {
  saleItemId: string
  quantity: number
  restock: boolean
}

export interface CreateReturnInput {
  saleId: string
  reason: string
  refundMethod: PaymentMethod
  lines: ReturnLineInput[]
}

export interface SaleReturnItemRecord {
  id: string
  saleItemId: string
  productName: string
  quantity: number
  restocked: boolean
}

export interface SaleReturnRecord {
  id: string
  saleId: string
  reason: string
  refundMethod: PaymentMethod
  refundCents: number
  createdAt: string
  items: SaleReturnItemRecord[]
}

// Cumulative over the whole bill, so every refund is >= 0 and returning everything refunds
// exactly the bill total. Shared by the Return items preview and createReturn.
export function refundForReturn(args: {
  billTotalCents: number
  subtotalCents: number
  grossReturnedBeforeCents: number
  grossThisReturnCents: number
  refundedBeforeCents: number
}): number {
  const { billTotalCents, subtotalCents, refundedBeforeCents } = args
  if (subtotalCents === 0) {
    return 0
  }
  const grossSoFar = args.grossReturnedBeforeCents + args.grossThisReturnCents
  // Rounds billTotal × grossSoFar ÷ subtotal half up, in whole numbers only.
  const numerator = 2 * billTotalCents * grossSoFar + subtotalCents
  if (!Number.isSafeInteger(numerator)) {
    throw new Error('The bill is too large to work out a refund')
  }
  const refundSoFar = Math.floor(numerator / (2 * subtotalCents))
  return refundSoFar - refundedBeforeCents
}

type ReturnedRow = { saleItemId: string; quantity: number }

function quantitiesById(rows: ReturnedRow[]): Map<string, number> {
  const totals = new Map<string, number>()
  rows.forEach((row) =>
    totals.set(row.saleItemId, (totals.get(row.saleItemId) ?? 0) + row.quantity)
  )
  return totals
}

// Builds refundForReturn's inputs from a bill and the lines being returned. A line's totalCents
// is after its own discount, so n of its units are worth totalCents × n ÷ quantity, rounded half
// up. It is always worked out on the running count, so returning every unit adds up to
// totalCents exactly. A saleItemId that is not on the bill counts as 0.
export function refundForLines(
  bill: {
    totalCents: number
    items: { id: string; quantity: number; totalCents: number }[]
    returnedBefore: ReturnedRow[]
    refundedBeforeCents: number
  },
  lines: ReturnedRow[]
): { grossThisReturnCents: number; refundCents: number } {
  const before = quantitiesById(bill.returnedBefore)
  const now = quantitiesById(lines)
  const worth = (item: { quantity: number; totalCents: number }, units: number): number =>
    Math.floor((2 * item.totalCents * units + item.quantity) / (2 * item.quantity))
  let grossReturnedBeforeCents = 0
  let grossThisReturnCents = 0
  for (const item of bill.items) {
    const returnedBefore = before.get(item.id) ?? 0
    const valueBefore = worth(item, returnedBefore)
    grossReturnedBeforeCents += valueBefore
    grossThisReturnCents += worth(item, returnedBefore + (now.get(item.id) ?? 0)) - valueBefore
  }
  const refundCents = refundForReturn({
    billTotalCents: bill.totalCents,
    subtotalCents: bill.items.reduce(
      (sum, item) => sum.add(Money.fromCents(item.totalCents)),
      Money.fromCents(0)
    ).cents,
    grossReturnedBeforeCents,
    grossThisReturnCents,
    refundedBeforeCents: bill.refundedBeforeCents
  })
  return { grossThisReturnCents, refundCents }
}
