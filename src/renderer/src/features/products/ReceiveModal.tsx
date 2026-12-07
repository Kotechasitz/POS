import { useEffect, useState } from 'react'
import type { ProductRecord } from '../../../../shared/product'
import type { ReceiveStockInput } from '../../../../shared/receiving'
import ReceiptDetailsFields from './ReceiptDetailsFields'
import { EMPTY_RECEIPT_TEXT, parseReceiptDetails } from './receiptDetails'

export interface ReceiveModalProps {
  product: ProductRecord
  onReceive: (input: ReceiveStockInput) => Promise<ProductRecord>
  onClose: () => void
}

function ReceiveModal({ product, onReceive, onClose }: ReceiveModalProps): React.JSX.Element {
  const [quantity, setQuantity] = useState('')
  const [details, setDetails] = useState(EMPTY_RECEIPT_TEXT)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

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

  // Whole number of 1 or more, the same rule the main process applies.
  const count = Number(quantity)
  const parsedDetails = parseReceiptDetails(details)
  const input: ReceiveStockInput | null =
    quantity.trim() !== '' && Number.isSafeInteger(count) && count >= 1 && parsedDetails
      ? { productId: product.id, quantity: count, ...parsedDetails }
      : null

  async function handleSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (saving || input === null) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onReceive(input)
      onClose()
    } catch (err) {
      // onReceive (useProducts().receive) already cleans the IPC message; a second
      // toUserMessage pass would strip a product name like "Promo: ...".
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="receive-title">
        <form onSubmit={handleSubmit} noValidate>
          <h2 id="receive-title">{`Receive — ${product.name} (stock ${product.stock})`}</h2>

          <div className="field">
            <label htmlFor="receive-quantity">Quantity</label>
            <input
              id="receive-quantity"
              type="number"
              step="1"
              min="1"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              disabled={saving}
              autoFocus
            />
          </div>

          <ReceiptDetailsFields value={details} onChange={setDetails} disabled={saving} />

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
              {saving ? 'Saving…' : 'Receive'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default ReceiveModal
