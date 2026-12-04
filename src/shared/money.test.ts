import { describe, it, expect } from 'vitest'
import { Money } from './money'

describe('Money', () => {
  it('converts baht to integer satang cents', () => {
    expect(Money.fromBaht(20.5).cents).toBe(2050)
  })

  it('rejects negative amounts', () => {
    expect(() => Money.fromBaht(-1)).toThrow('cannot be negative')
  })

  it('rejects non-integer cents', () => {
    expect(() => Money.fromCents(10.5)).toThrow('integer number of satang')
  })

  it('adds two amounts without floating-point drift', () => {
    const a = Money.fromBaht(0.1)
    const b = Money.fromBaht(0.2)
    expect(a.add(b).cents).toBe(30)
  })

  it('subtracts one amount from another', () => {
    const total = Money.fromBaht(40)
    const discount = Money.fromBaht(5)
    expect(total.subtract(discount).cents).toBe(3500)
  })

  it('rejects a subtraction that would go negative', () => {
    const total = Money.fromBaht(10)
    const discount = Money.fromBaht(15)
    expect(() => total.subtract(discount)).toThrow('cannot be negative')
  })

  it('computes a line total as unit price times quantity', () => {
    const unitPrice = Money.fromBaht(20)
    expect(unitPrice.multiply(3).cents).toBe(6000)
  })

  it('rejects a negative or fractional quantity', () => {
    const unitPrice = Money.fromBaht(20)
    expect(() => unitPrice.multiply(-1)).toThrow('non-negative integer')
    expect(() => unitPrice.multiply(1.5)).toThrow('non-negative integer')
  })

  it('formats as Thai baht with a currency symbol', () => {
    expect(Money.fromCents(124000).format()).toBe('฿1240.00')
  })

  it('compares equality by cents', () => {
    expect(Money.fromBaht(10).equals(Money.fromCents(1000))).toBe(true)
    expect(Money.fromBaht(10).equals(Money.fromCents(1001))).toBe(false)
  })

  it('parses a valid baht string from user input', () => {
    expect(Money.parseBaht('20.50')?.cents).toBe(2050)
  })

  it('returns null for empty, non-numeric, or negative baht input', () => {
    expect(Money.parseBaht('')).toBeNull()
    expect(Money.parseBaht('   ')).toBeNull()
    expect(Money.parseBaht('abc')).toBeNull()
    expect(Money.parseBaht('-5')).toBeNull()
  })

  describe('percentOf', () => {
    it('takes 100% as exactly the whole amount', () => {
      expect(Money.fromCents(12345).percentOf(100).cents).toBe(12345)
      expect(Money.fromCents(1).percentOf(100).cents).toBe(1)
      expect(Money.fromCents(0).percentOf(100).cents).toBe(0)
    })

    it('takes 0% as nothing', () => {
      expect(Money.fromCents(12345).percentOf(0).cents).toBe(0)
    })

    it('rounds an exact half satang up', () => {
      expect(Money.fromBaht(0.05).percentOf(10).cents).toBe(1)
      expect(Money.fromCents(1).percentOf(50).cents).toBe(1)
      expect(Money.fromCents(3).percentOf(50).cents).toBe(2)
      expect(Money.fromCents(1000).percentOf(1.15).cents).toBe(12)
    })

    it('rounds anything below a half satang down', () => {
      expect(Money.fromCents(4).percentOf(10).cents).toBe(0)
      expect(Money.fromCents(1).percentOf(49.99).cents).toBe(0)
    })

    it('handles two-decimal percentages', () => {
      expect(Money.fromBaht(100).percentOf(33.33).cents).toBe(3333)
      expect(Money.fromBaht(100).percentOf(0.01).cents).toBe(1)
      expect(Money.fromCents(9999).percentOf(12.5).cents).toBe(1250)
    })

    it('never exceeds the amount for any allowed percent', () => {
      for (const cents of [0, 1, 2, 3, 5, 99, 101, 9999]) {
        for (const percent of [0, 0.01, 33.33, 50, 99.99, 100]) {
          expect(Money.fromCents(cents).percentOf(percent).cents).toBeLessThanOrEqual(cents)
        }
      }
    })

    it('rejects a percent that is negative, over 100, not finite or has more than 2 decimals', () => {
      const amount = Money.fromBaht(100)
      for (const invalid of [-1, 100.01, 101, Number.NaN, Number.POSITIVE_INFINITY, 10.005]) {
        expect(() => amount.percentOf(invalid)).toThrow('Percent must be between 0 and 100')
      }
    })
  })

  describe('parsePercent', () => {
    it('parses valid percentages up to 100 with at most 2 decimals', () => {
      expect(Money.parsePercent('10')).toBe(10)
      expect(Money.parsePercent(' 12.5 ')).toBe(12.5)
      expect(Money.parsePercent('33.33')).toBe(33.33)
      expect(Money.parsePercent('0.01')).toBe(0.01)
      expect(Money.parsePercent('.5')).toBe(0.5)
      expect(Money.parsePercent('100')).toBe(100)
      expect(Money.parsePercent('100.00')).toBe(100)
    })

    it('returns null for empty or non-numeric input', () => {
      for (const invalid of ['', '   ', 'abc', '10%', '1e1', '0x10', '1,5', '--5', '5 5']) {
        expect(Money.parsePercent(invalid)).toBeNull()
      }
    })

    it('returns null for zero, negative, or over 100', () => {
      for (const invalid of ['0', '0.00', '-5', '-0.5', '+5', '100.01', '101', '1000']) {
        expect(Money.parsePercent(invalid)).toBeNull()
      }
    })

    it('returns null for more than 2 decimals', () => {
      expect(Money.parsePercent('10.005')).toBeNull()
      expect(Money.parsePercent('0.001')).toBeNull()
    })
  })
})
