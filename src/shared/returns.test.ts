import { describe, it, expect } from 'vitest'
import { refundForLines, refundForReturn } from './returns'

describe('refundForReturn', () => {
  it('takes the discount share off, rounding half up (spec example)', () => {
    expect(
      refundForReturn({
        billTotalCents: 18050,
        subtotalCents: 20000,
        grossReturnedBeforeCents: 0,
        grossThisReturnCents: 12000,
        refundedBeforeCents: 0
      })
    ).toBe(10830)
  })

  it('refunds the whole bill total when everything comes back at once', () => {
    expect(
      refundForReturn({
        billTotalCents: 18050,
        subtotalCents: 20000,
        grossReturnedBeforeCents: 0,
        grossThisReturnCents: 20000,
        refundedBeforeCents: 0
      })
    ).toBe(18050)
  })

  it('refunds the rest of the bill total on the last of several returns', () => {
    expect(
      refundForReturn({
        billTotalCents: 18050,
        subtotalCents: 20000,
        grossReturnedBeforeCents: 12000,
        grossThisReturnCents: 8000,
        refundedBeforeCents: 10830
      })
    ).toBe(7220)
  })

  it('refunds 0 when the bill subtotal is 0', () => {
    expect(
      refundForReturn({
        billTotalCents: 0,
        subtotalCents: 0,
        grossReturnedBeforeCents: 0,
        grossThisReturnCents: 0,
        refundedBeforeCents: 0
      })
    ).toBe(0)
  })

  it('throws instead of rounding wrongly when the numbers pass the safe integer range', () => {
    expect(() =>
      refundForReturn({
        billTotalCents: 100_000_000,
        subtotalCents: 100_000_000,
        grossReturnedBeforeCents: 0,
        grossThisReturnCents: 100_000_000,
        refundedBeforeCents: 0
      })
    ).toThrow()
  })
})

describe('refundForLines', () => {
  // Subtotal 20000, bill total 18050 after the bill discount.
  const items = [
    { id: 'a', quantity: 2, totalCents: 12000 },
    { id: 'b', quantity: 2, totalCents: 8000 }
  ]

  it('works out gross and refund for a first return (spec example)', () => {
    expect(
      refundForLines(
        { totalCents: 18050, items, returnedBefore: [], refundedBeforeCents: 0 },
        [{ saleItemId: 'a', quantity: 2 }]
      )
    ).toEqual({ grossThisReturnCents: 12000, refundCents: 10830 })
  })

  it('refunds the rest of the bill total on the last return after earlier ones', () => {
    const last = refundForLines(
      {
        totalCents: 18050,
        items,
        returnedBefore: [{ saleItemId: 'a', quantity: 2 }],
        refundedBeforeCents: 10830
      },
      [{ saleItemId: 'b', quantity: 2 }]
    )
    expect(last).toEqual({ grossThisReturnCents: 8000, refundCents: 7220 })
    expect(10830 + last.refundCents).toBe(18050)
  })

  it('counts a saleItemId that is not on the bill as 0 gross', () => {
    expect(
      refundForLines(
        { totalCents: 18050, items, returnedBefore: [], refundedBeforeCents: 0 },
        [{ saleItemId: 'unknown', quantity: 3 }]
      )
    ).toEqual({ grossThisReturnCents: 0, refundCents: 0 })
  })

  const bill = (
    returnedBefore: { saleItemId: string; quantity: number }[],
    refunded: number
  ): Parameters<typeof refundForLines>[0] => ({
    totalCents: 28000,
    items: [{ id: 'x', quantity: 3, totalCents: 28000 }],
    returnedBefore,
    refundedBeforeCents: refunded
  })
  const one = [{ saleItemId: 'x', quantity: 1 }]

  it('splits a discounted line across its units without losing a satang', () => {
    expect(refundForLines(bill([], 0), one).refundCents).toBe(9333)
    expect(refundForLines(bill(one, 9333), one).refundCents).toBe(9334)
    // The renderer sends each earlier return as its own row.
    expect(refundForLines(bill([...one, ...one], 18667), one).refundCents).toBe(9333)
  })

  it('refunds what a discounted line cost, then takes the bill discount share', () => {
    const items = [
      { id: 'food', quantity: 2, totalCents: 30000 },
      { id: 'toy', quantity: 1, totalCents: 5000 }
    ]
    const toy = [{ saleItemId: 'toy', quantity: 1 }]
    const base = { items, returnedBefore: [], refundedBeforeCents: 0 }
    expect(refundForLines({ ...base, totalCents: 35000 }, toy).refundCents).toBe(5000)
    expect(refundForLines({ ...base, totalCents: 31500 }, toy).refundCents).toBe(4500)
  })
})
