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

function sumCents(amounts: [priceCents: number, quantity: number][]): number {
  return amounts.reduce(
    (sum, [priceCents, quantity]) => sum.add(Money.fromCents(priceCents).multiply(quantity)),
    Money.fromCents(0)
  ).cents
}

// Builds refundForReturn's inputs from a bill and the lines being returned. A saleItemId
// that is not on the bill counts as 0.
export function refundForLines(
  bill: {
    totalCents: number
    items: { id: string; priceCents: number; totalCents: number }[]
    returnedBefore: { saleItemId: string; quantity: number }[]
    refundedBeforeCents: number
  },
  lines: { saleItemId: string; quantity: number }[]
): { grossThisReturnCents: number; refundCents: number } {
  const priceCentsById = new Map(bill.items.map((item) => [item.id, item.priceCents]))
  const grossOf = (rows: { saleItemId: string; quantity: number }[]): number =>
    sumCents(rows.map((row) => [priceCentsById.get(row.saleItemId) ?? 0, row.quantity]))
  const grossThisReturnCents = grossOf(lines)
  const refundCents = refundForReturn({
    billTotalCents: bill.totalCents,
    subtotalCents: sumCents(bill.items.map((item) => [item.totalCents, 1])),
    grossReturnedBeforeCents: grossOf(bill.returnedBefore),
    grossThisReturnCents,
    refundedBeforeCents: bill.refundedBeforeCents
  })
  return { grossThisReturnCents, refundCents }
}
