import { describe, it, expect } from 'vitest'
import { MEMBER_DISCOUNT_PERCENT, memberDiscountCents, normalizePhone } from './member'

describe('normalizePhone', () => {
  it('keeps a 10-digit mobile and a 9-digit landline number as digits only', () => {
    expect(normalizePhone('0812345678')).toBe('0812345678')
    expect(normalizePhone('021234567')).toBe('021234567')
  })

  it('strips spaces and dashes', () => {
    expect(normalizePhone(' 081-234 5678 ')).toBe('0812345678')
    expect(normalizePhone('02-123-4567')).toBe('021234567')
  })

  it('rejects numbers that do not start with 0', () => {
    expect(normalizePhone('6681234567')).toBeNull()
  })

  it('rejects too short or too long numbers, including a 13-digit barcode', () => {
    expect(normalizePhone('08123456')).toBeNull()
    expect(normalizePhone('08123456789')).toBeNull()
    expect(normalizePhone('8850999220017')).toBeNull()
    expect(normalizePhone('0850999220017')).toBeNull()
  })

  it('rejects letters, other symbols and an empty input', () => {
    expect(normalizePhone('081234567a')).toBeNull()
    expect(normalizePhone('+66812345678')).toBeNull()
    expect(normalizePhone('(081)2345678')).toBeNull()
    expect(normalizePhone('')).toBeNull()
  })
})

describe('memberDiscountCents', () => {
  it('is a fixed 5%', () => {
    expect(MEMBER_DISCOUNT_PERCENT).toBe(5)
  })

  it('is 5% of the subtotal when there is no manual discount', () => {
    expect(memberDiscountCents(10000, 0)).toBe(500)
  })

  it('is 5% of the subtotal after the manual discount', () => {
    // ฿30.50 with a 12.5% manual discount (381): 5% of 2669 = 133.45 -> 133
    expect(memberDiscountCents(3050, 381)).toBe(133)
  })

  it('rounds an exact half satang up', () => {
    expect(memberDiscountCents(10, 0)).toBe(1)
    expect(memberDiscountCents(9, 0)).toBe(0)
  })

  it('is 0 when the manual discount takes the whole subtotal, never negative', () => {
    expect(memberDiscountCents(1000, 1000)).toBe(0)
    expect(memberDiscountCents(1000, 1500)).toBe(0)
    expect(memberDiscountCents(0, 0)).toBe(0)
  })
})
