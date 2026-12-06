import { useEffect } from 'react'
import type { HeldCartSummary } from '../../../../shared/heldCart'
import { Money } from '../../../../shared/money'

export interface HeldCartsModalProps {
  heldCarts: HeldCartSummary[]
  error: string | null
  // A resume or discard is in flight.
  busy: boolean
  onResume: (id: string) => void
  onDiscard: (id: string) => void
  onClose: () => void
}

function HeldCartsModal({
  heldCarts,
  error,
  busy,
  onResume,
  onDiscard,
  onClose
}: HeldCartsModalProps): React.JSX.Element {
  // Not closable while busy: a resume that lands after the modal closed could
  // replace a cart the cashier has started scanning into.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !busy) {
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose, busy])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget && !busy) {
      onClose()
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="held-carts-title"
      >
        <h2 id="held-carts-title">Held Carts</h2>

        {error && (
          <p role="alert" className="alert alert-danger">
            {error}
          </p>
        )}

        {heldCarts.length === 0 ? (
          <p>No held carts.</p>
        ) : (
          <ul className="held-carts-list">
            {heldCarts.map((held) => (
              <li key={held.id}>
                <div className="held-cart-info">
                  <span className="held-cart-label">{held.label ?? 'Untitled'}</span>
                  <span className="held-cart-meta">
                    {held.itemCount} item(s) — {Money.fromCents(held.totalCents).format()}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onResume(held.id)}
                  disabled={busy}
                >
                  Resume
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onDiscard(held.id)}
                  disabled={busy}
                >
                  Discard
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default HeldCartsModal
