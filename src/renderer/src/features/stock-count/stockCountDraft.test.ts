import { describe, it, expect, beforeEach } from 'vitest'
import {
  clearDraft,
  clearDraftIfRestored,
  formatDifference,
  loadDraft,
  saveDraft,
  type StockCountDraft
} from './stockCountDraft'

const KEY = 'pos.stockCountDraft'

const draft: StockCountDraft = {
  startedAt: '2026-12-07T07:05:00.000Z',
  note: 'Cat food shelf',
  rows: {
    'p-1': { systemQuantity: 12, countedQuantity: 10 },
    'p-2': { systemQuantity: 0, countedQuantity: 0 }
  }
}

beforeEach(() => {
  localStorage.clear()
})

describe('stockCountDraft', () => {
  it('loads what was saved', () => {
    saveDraft(draft)

    expect(loadDraft()).toEqual(draft)
  })

  it('loads a row whose Counted field was left wrong, and a draft saved before that was kept', () => {
    const withWrongField: StockCountDraft = {
      ...draft,
      rows: { ...draft.rows, 'p-3': { systemQuantity: 5, countedQuantity: 1, invalidText: '1.5' } }
    }
    saveDraft(withWrongField)
    expect(loadDraft()).toEqual(withWrongField)

    // Saved by the version without invalidText.
    localStorage.setItem(
      KEY,
      '{"startedAt":"2026-12-07T07:05:00.000Z","note":"","rows":{"p-1":{"systemQuantity":12,"countedQuantity":10}}}'
    )
    expect(loadDraft()).toEqual({
      startedAt: '2026-12-07T07:05:00.000Z',
      note: '',
      rows: { 'p-1': { systemQuantity: 12, countedQuantity: 10 } }
    })
  })

  it('has no draft when nothing was saved, or after clearing', () => {
    expect(loadDraft()).toBeNull()

    saveDraft(draft)
    clearDraft()

    expect(loadDraft()).toBeNull()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it.each([
    ['broken JSON', '{"startedAt":'],
    ['not an object', '"draft"'],
    ['null', 'null'],
    ['a missing note', JSON.stringify({ startedAt: draft.startedAt, rows: {} })],
    ['rows that are an array', JSON.stringify({ ...draft, rows: [] })],
    ['a start time that is not an ISO time', JSON.stringify({ ...draft, startedAt: '07/12/2026' })],
    [
      'a negative count',
      JSON.stringify({ ...draft, rows: { 'p-1': { systemQuantity: 1, countedQuantity: -1 } } })
    ],
    [
      'a fractional count',
      JSON.stringify({ ...draft, rows: { 'p-1': { systemQuantity: 1.5, countedQuantity: 1 } } })
    ],
    ['a row that is not an object', JSON.stringify({ ...draft, rows: { 'p-1': 3 } })],
    [
      'a Counted text that is not text',
      JSON.stringify({
        ...draft,
        rows: { 'p-1': { systemQuantity: 1, countedQuantity: 1, invalidText: 100000 } }
      })
    ],
    [
      'a Counted text left wrong that is a count after all',
      JSON.stringify({
        ...draft,
        rows: { 'p-1': { systemQuantity: 1, countedQuantity: 10, invalidText: '5' } }
      })
    ],
    [
      'a null Counted text',
      JSON.stringify({
        ...draft,
        rows: { 'p-1': { systemQuantity: 1, countedQuantity: 1, invalidText: null } }
      })
    ]
  ])('treats %s as no draft', (_case, stored) => {
    localStorage.setItem(KEY, stored)

    expect(loadDraft()).toBeNull()
  })

  describe('clearDraftIfRestored', () => {
    function launch(restoredOnLaunch: boolean): void {
      window.api = { backup: { restoredOnLaunch } } as unknown as Window['api']
    }

    it('clears the draft on the first load after a restore replaced the data', () => {
      saveDraft(draft)
      launch(true)

      clearDraftIfRestored()

      expect(loadDraft()).toBeNull()
    })

    it('keeps the draft on any other launch or reload', () => {
      saveDraft(draft)
      launch(false)

      clearDraftIfRestored()

      expect(loadDraft()).toEqual(draft)
    })
  })

  it('formats a difference with its sign', () => {
    expect(formatDifference(-2)).toBe('−2')
    expect(formatDifference(1)).toBe('+1')
    expect(formatDifference(0)).toBe('0')
  })
})
