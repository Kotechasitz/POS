import { describe, it, expect } from 'vitest'
import { evaluateCash } from './cashTender'

describe('evaluateCash', () => {
  it('returns the received amount and the change when the cash covers the total', () => {
    expect(evaluateCash(4000, '100')).toEqual({
      status: 'ok',
      receivedCents: 10000,
      changeCents: 6000
    })
    expect(evaluateCash(4000, '40.00')).toEqual({
      status: 'ok',
      receivedCents: 4000,
      changeCents: 0
    })
    expect(evaluateCash(4000, ' 40.5 ')).toEqual({
      status: 'ok',
      receivedCents: 4050,
      changeCents: 50
    })
    expect(evaluateCash(0, '0.00')).toEqual({ status: 'ok', receivedCents: 0, changeCents: 0 })
  })

  it('is short when the cash is empty or below the total', () => {
    expect(evaluateCash(4000, '39.99').status).toBe('short')
    expect(evaluateCash(4000, '').status).toBe('short')
    expect(evaluateCash(4000, '   ').status).toBe('short')
  })

  it('accepts change of exactly ฿10,000 and flags anything above it', () => {
    expect(evaluateCash(4000, '10040').status).toBe('ok')
    expect(evaluateCash(4000, '10040.01').status).toBe('suspicious')
  })

  it('flags scanned barcodes: EAN-13, two in a row, and a leading zero', () => {
    expect(evaluateCash(4000, '8850999320014').status).toBe('suspicious')
    expect(evaluateCash(4000, '88509993200148850999320014').status).toBe('suspicious')
    expect(evaluateCash(4000, '9'.repeat(400)).status).toBe('suspicious')
    expect(evaluateCash(100, '00001234').status).toBe('suspicious')
    expect(evaluateCash(100, '05').status).toBe('suspicious')
  })

  it('rejects anything that is not a plain amount with at most two decimals', () => {
    for (const bad of ['1e5', '0x10', '-5', '40.001', 'abc', '.5']) {
      expect(evaluateCash(4000, bad).status).toBe('invalid')
    }
  })
})
