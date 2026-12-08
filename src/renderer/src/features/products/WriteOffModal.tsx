import { useEffect, useRef, useState } from 'react'
import {
  NOTE_MAX_LENGTH,
  WRITE_OFF_REASONS,
  type WriteOffLot,
  type WriteOffOptions,
  type WriteOffReason
} from '../../../../shared/writeOffs'
import { toLocalDateString } from '../../../../shared/receiving'
import { Money } from '../../../../shared/money'
import { toUserMessage } from '../../lib/ipcError'
import { WRITE_OFF_REASON_LABELS } from './writeOffReasons'

export interface WriteOffModalProps {
  productId: string
  // Opened from an Expiring soon row: that lot and its remaining quantity, reason Expired.
  initialLot?: { receiptId: string; quantity: number }
  onWrittenOff: () => void
  onCancel: () => void
}

type OptionsResult =
  { status: 'loaded'; options: WriteOffOptions } | { status: 'error'; message: string }

// Lot select values: '' is "Choose a lot", NOT_TIED is "Not tied to a lot", anything else a receipt id.
const NOT_TIED = 'none'

function formatLot(lot: WriteOffLot): string {
  const received = toLocalDateString(new Date(lot.receivedAt))
  return `${lot.lotNumber ?? 'No lot'} · exp ${lot.expiryDate ?? 'No expiry'} · received ${received} · ${lot.remaining} left`
}

// Whole number from 1 to `max`, otherwise the message to show. Blank shows no message but can't be sent.
// `isBadInput`: the field holds text the browser can't parse (`e`, `-`), which reads as ''.
function parseQuantity(
  value: string,
  max: number,
  isBadInput: boolean
): { quantity: number | null; error: string | null } {
  if (isBadInput) {
    return { quantity: null, error: 'Enter a whole number' }
  }
  if (value === '') {
    return { quantity: null, error: null }
  }
  const quantity = Number(value)
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    return { quantity: null, error: 'Enter a whole number' }
  }
  if (quantity === 0) {
    return { quantity: null, error: 'Enter 1 or more' }
  }
  if (quantity > max) {
    return { quantity: null, error: `Only ${max} can be written off` }
  }
  return { quantity, error: null }
}

function WriteOffModal({
  productId,
  initialLot,
  onWrittenOff,
  onCancel
}: WriteOffModalProps): React.JSX.Element {
  const [result, setResult] = useState<OptionsResult | null>(null)
  // null until the user picks one: the default depends on the lots loaded.
  const [lotChoice, setLotChoice] = useState<string | null>(initialLot?.receiptId ?? null)
  const [quantity, setQuantity] = useState(initialLot ? String(initialLot.quantity) : '')
  const [isBadInput, setIsBadInput] = useState(false)
  const [reason, setReason] = useState<WriteOffReason | ''>(initialLot ? 'EXPIRED' : '')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // State alone can lag behind a second click or Enter in the same tick.
  const submittingRef = useRef(false)

  useEffect(() => {
    let ignore = false

    async function load(): Promise<void> {
      try {
        const options = await window.api.writeOffs.options(productId)
        if (!ignore) {
          setResult({ status: 'loaded', options })
        }
      } catch (err) {
        if (!ignore) {
          setResult({ status: 'error', message: toUserMessage(err) })
        }
      }
    }

    void load()
    return () => {
      ignore = true
    }
  }, [productId])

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

  const options = result?.status === 'loaded' ? result.options : null
  const lots = options?.lots ?? []
  // With a lot that expires, the user must choose, so expired stock isn't written off untied by accident.
  const chosen = lotChoice ?? (lots.some((lot) => lot.expiryDate !== null) ? '' : NOT_TIED)
  const lot = lots.find((candidate) => candidate.receiptId === chosen) ?? null
  // A lot that has nothing left any more (written off elsewhere) has to be chosen again.
  const lotValue = lot || chosen === NOT_TIED ? chosen : ''

  const stock = options?.stock ?? 0
  const max = lot ? Math.min(lot.remaining, stock) : stock
  const parsed = parseQuantity(quantity, max, isBadInput)
  const trimmedNote = note.trim()
  const canWriteOff =
    !saving &&
    options !== null &&
    lotValue !== '' &&
    parsed.quantity !== null &&
    reason !== '' &&
    (reason !== 'OTHER' || trimmedNote.length > 0) &&
    trimmedNote.length <= NOTE_MAX_LENGTH

  let valueAtCost = 'Cost unknown'
  if (lot && lot.unitCostCents !== null) {
    valueAtCost =
      parsed.quantity === null ? '—' : Money.fromCents(parsed.quantity * lot.unitCostCents).format()
  }

  async function handleSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (submittingRef.current || !canWriteOff || parsed.quantity === null) {
      return
    }
    submittingRef.current = true
    setSaving(true)
    setError(null)
    try {
      await window.api.writeOffs.create({
        productId,
        receiptId: lot ? lot.receiptId : null,
        quantity: parsed.quantity,
        reason,
        note: trimmedNote || null
      })
      onWrittenOff()
    } catch (err) {
      setError(toUserMessage(err))
      submittingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="write-off-title"
      >
        <form onSubmit={handleSubmit} noValidate>
          <h2 id="write-off-title">
            {options
              ? `Write off — ${options.productName} (in stock ${options.stock})`
              : 'Write off'}
          </h2>

          {result === null && (
            <div className="loading-row">
              <span className="spinner" aria-hidden="true" />
              Loading…
            </div>
          )}

          {result?.status === 'error' && (
            <p role="alert" className="alert alert-danger">
              {result.message}
            </p>
          )}

          {options && (
            <>
              <div className="field">
                <label htmlFor="write-off-lot">Lot</label>
                <select
                  id="write-off-lot"
                  value={lotValue}
                  onChange={(e) => setLotChoice(e.target.value)}
                  disabled={saving}
                  autoFocus={lotValue === ''}
                >
                  {lotValue === '' && (
                    <option value="" disabled>
                      Choose a lot
                    </option>
                  )}
                  <option value={NOT_TIED}>Not tied to a lot</option>
                  {lots.map((candidate) => (
                    <option key={candidate.receiptId} value={candidate.receiptId}>
                      {formatLot(candidate)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="write-off-quantity">Quantity</label>
                <input
                  id="write-off-quantity"
                  type="number"
                  step="1"
                  min="1"
                  max={max}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  // onInput, not onChange: React skips onChange when the value stays ''.
                  onInput={(e) => setIsBadInput(e.currentTarget.validity.badInput)}
                  disabled={saving}
                  autoFocus={lotValue !== ''}
                  aria-invalid={parsed.error ? true : undefined}
                  aria-describedby={parsed.error ? 'write-off-quantity-error' : undefined}
                />
                {parsed.error && (
                  <p id="write-off-quantity-error" className="field-error">
                    {parsed.error}
                  </p>
                )}
                {lot && (
                  <p className="sale-detail-meta">
                    Holding more? Write the rest off as &quot;Not tied to a lot&quot;.
                  </p>
                )}
              </div>

              <div className="field">
                <label htmlFor="write-off-reason">Reason</label>
                <select
                  id="write-off-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value as WriteOffReason)}
                  disabled={saving}
                >
                  {reason === '' && (
                    <option value="" disabled>
                      Choose a reason
                    </option>
                  )}
                  {WRITE_OFF_REASONS.map((value) => (
                    <option key={value} value={value}>
                      {WRITE_OFF_REASON_LABELS[value]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="write-off-note">Note</label>
                <input
                  id="write-off-note"
                  type="text"
                  value={note}
                  maxLength={NOTE_MAX_LENGTH}
                  onChange={(e) => setNote(e.target.value)}
                  disabled={saving}
                  required={reason === 'OTHER'}
                />
              </div>

              <p className="sale-detail-total">{`Value at cost: ${valueAtCost}`}</p>
            </>
          )}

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
            <button type="submit" className="btn btn-primary" disabled={!canWriteOff}>
              {saving ? 'Saving…' : 'Write off'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default WriteOffModal
