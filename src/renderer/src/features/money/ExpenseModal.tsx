import { useEffect, useRef, useState } from 'react'
import { Money, TWO_DECIMAL_AMOUNT_PATTERN } from '../../../../shared/money'
import {
  EXPENSE_CATEGORIES,
  EXPENSE_NOTE_MAX_LENGTH,
  type ExpenseCategory,
  type ExpenseInput,
  type ExpenseRecord
} from '../../../../shared/moneyReport'
import { toLocalDateString } from '../../../../shared/receiving'
import { toUserMessage } from '../../lib/ipcError'

export interface ExpenseModalProps {
  // null adds a new expense.
  expense: ExpenseRecord | null
  onSave: (input: ExpenseInput) => Promise<void>
  onClose: () => void
}

// More than 0 with at most 2 decimals (Money.parseBaht alone would round 12.345).
function parseAmountCents(text: string): number | null {
  const trimmed = text.trim()
  const cents = TWO_DECIMAL_AMOUNT_PATTERN.test(trimmed) ? Money.parseBaht(trimmed)?.cents : null
  return cents && cents > 0 ? cents : null
}

function ExpenseModal({ expense, onSave, onClose }: ExpenseModalProps): React.JSX.Element {
  const today = toLocalDateString(new Date())
  const [expenseDate, setExpenseDate] = useState(expense?.expenseDate ?? today)
  const [category, setCategory] = useState<ExpenseCategory | ''>(expense?.category ?? '')
  const [amount, setAmount] = useState(
    expense ? Money.fromCents(expense.amountCents).toBaht().toFixed(2) : ''
  )
  const [note, setNote] = useState(expense?.note ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // State alone can lag behind a second click in the same tick.
  const submittingRef = useRef(false)

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !saving) {
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose, saving])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget && !saving) {
      onClose()
    }
  }

  const amountCents = parseAmountCents(amount)
  const input: ExpenseInput | null =
    expenseDate !== '' && expenseDate <= today && category !== '' && amountCents !== null
      ? { expenseDate, category, amountCents, note: note.trim() || null }
      : null

  async function handleSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (submittingRef.current || input === null) {
      return
    }
    submittingRef.current = true
    setSaving(true)
    setError(null)
    try {
      await onSave(input)
      onClose()
    } catch (err) {
      setError(toUserMessage(err))
      submittingRef.current = false
      setSaving(false)
    }
  }

  const title = expense ? 'Edit expense' : 'Add expense'

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="expense-title">
        <form onSubmit={handleSubmit} noValidate>
          <h2 id="expense-title">{title}</h2>

          <div className="field">
            <label htmlFor="expense-date">Date</label>
            <input
              id="expense-date"
              type="date"
              max={today}
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
              disabled={saving}
              autoFocus
            />
          </div>

          <div className="field">
            <label htmlFor="expense-category">Category</label>
            <select
              id="expense-category"
              value={category}
              onChange={(e) =>
                setCategory(EXPENSE_CATEGORIES.find((option) => option === e.target.value) ?? '')
              }
              disabled={saving}
            >
              <option value="" disabled>
                Select category
              </option>
              {EXPENSE_CATEGORIES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="expense-amount">Amount (Baht)</label>
            <input
              id="expense-amount"
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={saving}
            />
          </div>

          <div className="field">
            <label htmlFor="expense-note">Note</label>
            <input
              id="expense-note"
              type="text"
              maxLength={EXPENSE_NOTE_MAX_LENGTH}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={saving}
            />
          </div>

          <p className="sale-detail-meta">Goods added with Receive are already counted.</p>

          {error && (
            <p role="alert" className="alert alert-danger">
              {error}
            </p>
          )}

          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || input === null}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default ExpenseModal
