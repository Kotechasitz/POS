import { useEffect, useState } from 'react'

export interface HoldCartModalProps {
  onHold: (label: string) => void
  onCancel: () => void
  // The hold is being saved: nothing may submit or close the modal.
  saving: boolean
  error: string | null
}

function HoldCartModal({ onHold, onCancel, saving, error }: HoldCartModalProps): React.JSX.Element {
  const [label, setLabel] = useState('')

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !saving) {
        onCancel()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onCancel, saving])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget && !saving) {
      onCancel()
    }
  }

  function handleSubmit(event: React.FormEvent): void {
    event.preventDefault()
    if (!saving) {
      onHold(label)
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hold-cart-title"
      >
        <form onSubmit={handleSubmit}>
          <h2 id="hold-cart-title">Hold Cart</h2>
          <div className="field">
            <label htmlFor="hold-cart-label">Label (optional)</label>
            <input
              id="hold-cart-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              autoFocus
            />
          </div>
          {error && (
            <p role="alert" className="alert alert-danger">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onCancel}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              Hold
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default HoldCartModal
