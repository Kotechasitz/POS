import { useEffect, useRef, useState } from 'react'
import { Money } from '../../../../shared/money'
import type { ExpenseRecord } from '../../../../shared/moneyReport'
import { formatLocalDate } from '../../lib/formatDate'
import { toUserMessage } from '../../lib/ipcError'

export interface DeleteExpenseModalProps {
  expense: ExpenseRecord
  onDelete: () => Promise<void>
  onClose: () => void
}

function DeleteExpenseModal({
  expense,
  onDelete,
  onClose
}: DeleteExpenseModalProps): React.JSX.Element {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // State alone can lag behind a second click in the same tick.
  const deletingRef = useRef(false)

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !deleting) {
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose, deleting])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget && !deleting) {
      onClose()
    }
  }

  async function handleDelete(): Promise<void> {
    if (deletingRef.current) {
      return
    }
    deletingRef.current = true
    setDeleting(true)
    setError(null)
    try {
      await onDelete()
      onClose()
    } catch (err) {
      setError(toUserMessage(err))
      deletingRef.current = false
      setDeleting(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-expense-title"
      >
        <h2 id="delete-expense-title">Delete this expense?</h2>
        <p>
          {`${expense.category} · ${formatLocalDate(expense.expenseDate)} · ${Money.fromCents(expense.amountCents).format()}`}
        </p>

        {error && (
          <p role="alert" className="alert alert-danger">
            {error}
          </p>
        )}

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={deleting}
            autoFocus
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={handleDelete}
            disabled={deleting}
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}

export default DeleteExpenseModal
