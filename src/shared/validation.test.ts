import { describe, it, expect } from 'vitest'
import { cleanNote, isCount, isIsoTime, isObject } from './validation'

class TestError extends Error {}

describe('validation helpers', () => {
  it('isObject accepts any non-null object, arrays included', () => {
    for (const value of [{}, { a: 1 }, []]) {
      expect(isObject(value)).toBe(true)
    }
    for (const value of [null, undefined, 'x', 5, true]) {
      expect(isObject(value)).toBe(false)
    }
  })

  it('isCount accepts whole numbers of 0 or more only', () => {
    for (const value of [0, 1, 99_999]) {
      expect(isCount(value)).toBe(true)
    }
    for (const value of [-1, 1.5, NaN, Infinity, '1', null, undefined]) {
      expect(isCount(value)).toBe(false)
    }
  })

  it('isIsoTime accepts only what toISOString writes', () => {
    expect(isIsoTime('2026-12-08T02:00:00.000Z')).toBe(true)
    for (const value of ['', 'yesterday', '2026-12-08', '2026-12-08T02:00:00Z', 5, undefined]) {
      expect(isIsoTime(value)).toBe(false)
    }
  })

  it('cleanNote trims, stores blank as null and throws the given error over 200 characters', () => {
    expect(cleanNote('  Shelf A ', TestError)).toBe('Shelf A')
    expect(cleanNote('   ', TestError)).toBeNull()
    expect(cleanNote(null, TestError)).toBeNull()
    expect(cleanNote('A'.repeat(200), TestError)).toHaveLength(200)
    expect(() => cleanNote('A'.repeat(201), TestError)).toThrow(TestError)
    expect(() => cleanNote('A'.repeat(201), TestError)).toThrow(
      'Note must be 200 characters or fewer'
    )
  })
})
