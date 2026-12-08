import { COUNT_MAX_QUANTITY } from '../../../../shared/stockCount'
import { isCount, isIsoTime, isObject } from '../../../../shared/validation'

// The count in progress, kept on this machine only (not in the database, so not in a backup).
const DRAFT_STORAGE_KEY = 'pos.stockCountDraft'

export interface StockCountDraft {
  startedAt: string
  note: string
  // Keyed by product id; systemQuantity is the stock noted when the row was first counted.
  // invalidText is the Counted field's text while it isn't a count ('' for text the browser
  // can't read), so the error comes back with the page; the row can't be finished while it's set.
  rows: Record<string, { systemQuantity: number; countedQuantity: number; invalidText?: string }>
}

// A Counted field's text. Blank means "not counted"; `isBadInput` is text the browser can't parse
// (`e`), which reads as ''.
export function parseCounted(
  text: string,
  isBadInput: boolean
): number | 'blank' | 'invalid' | 'too-many' {
  if (isBadInput) {
    return 'invalid'
  }
  if (text === '') {
    return 'blank'
  }
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < 0) {
    return 'invalid'
  }
  return value > COUNT_MAX_QUANTITY ? 'too-many' : value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return isObject(value) && !Array.isArray(value)
}

function isDraft(value: unknown): value is StockCountDraft {
  return (
    isRecord(value) &&
    isIsoTime(value.startedAt) &&
    typeof value.note === 'string' &&
    isRecord(value.rows) &&
    Object.values(value.rows).every(
      (row) =>
        isRecord(row) &&
        isCount(row.systemQuantity) &&
        isCount(row.countedQuantity) &&
        // A count here would show without an error while the row's countedQuantity differs.
        (row.invalidText === undefined ||
          (typeof row.invalidText === 'string' &&
            typeof parseCounted(row.invalidText, false) !== 'number'))
    )
  )
}

// A broken or unrecognised draft counts as no draft.
export function loadDraft(): StockCountDraft | null {
  const stored = localStorage.getItem(DRAFT_STORAGE_KEY)
  if (stored === null) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(stored)
    return isDraft(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function saveDraft(draft: StockCountDraft): void {
  localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft))
}

export function clearDraft(): void {
  localStorage.removeItem(DRAFT_STORAGE_KEY)
}

// Run once before the first render. The draft's In system came from the data a restore replaced,
// so finishing it would adjust stock by the wrong differences.
export function clearDraftIfRestored(): void {
  if (window.api.backup.restoredOnLaunch) {
    clearDraft()
  }
}

// Counted minus In system, signed: −2, +1, 0.
export function formatDifference(difference: number): string {
  if (difference > 0) {
    return `+${difference}`
  }
  return difference < 0 ? `−${-difference}` : '0'
}
