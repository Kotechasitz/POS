import { useEffect, useRef, useState } from 'react'
import { TWO_DECIMAL_AMOUNT_PATTERN } from '../../../../shared/money'
import type { DiscountMode, HeldDiscount } from '../../../../shared/heldCart'
import { parseDiscount } from './cartStore'

export interface LineDiscountModalProps {
  productName: string
  lineTotalCents: number
  discount: HeldDiscount | undefined
  // Null removes the line's discount.
  onApply: (discount: HeldDiscount | null) => void
  onCancel: () => void
}

function validate(mode: DiscountMode, input: string, lineTotalCents: number): string | null {
  const invalid =
    mode === 'PERCENT'
      ? 'Discount must be a percentage between 0 and 100'
      : 'Discount must be a non-negative number'
  // A leading zero is a scanned barcode like 00000003, not an amount.
  if (!TWO_DECIMAL_AMOUNT_PATTERN.test(input) || /^0\d/.test(input)) {
    return invalid
  }
  const discount = parseDiscount(mode, input, lineTotalCents)
  if (!discount) {
    return invalid
  }
  return discount.cents > lineTotalCents ? 'Discount cannot exceed the line total' : null
}

function LineDiscountModal({
  productName,
  lineTotalCents,
  discount,
  onApply,
  onCancel
}: LineDiscountModalProps): React.JSX.Element {
  const [mode, setMode] = useState<DiscountMode>(discount?.mode ?? 'BAHT')
  const [input, setInput] = useState(discount?.input ?? '')
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const isPercentMode = mode === 'PERCENT'

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        onCancel()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onCancel])

  // A barcode scanner types into whatever has focus. Send a printable key to
  // the input so a scan's trailing Enter can't press a focused button.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (
        event.key.length !== 1 ||
        event.key === ' ' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        document.activeElement === inputRef.current
      ) {
        return
      }
      inputRef.current?.focus()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget) {
      onCancel()
    }
  }

  function handleModeClick(next: DiscountMode): void {
    if (next !== mode) {
      setMode(next)
      setInput('')
      setError(null)
    }
  }

  function handleSubmit(event: React.FormEvent): void {
    event.preventDefault()
    const trimmed = input.trim()
    if (trimmed.length === 0) {
      onApply(null)
      return
    }
    const message = validate(mode, trimmed, lineTotalCents)
    if (message) {
      setError(message)
      return
    }
    onApply({ mode, input: trimmed })
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="line-discount-title"
      >
        <form onSubmit={handleSubmit}>
          <h2 id="line-discount-title">{`Item discount — ${productName}`}</h2>
          <div className="field">
            <label htmlFor="line-discount-input">
              {isPercentMode ? 'Item discount (%)' : 'Item discount (Baht)'}
            </label>
            <div className="pos-discount-row">
              <input
                id="line-discount-input"
                ref={inputRef}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value)
                  setError(null)
                }}
                autoFocus
              />
              <div className="qty-stepper" role="group" aria-label="Item discount type">
                <button
                  type="button"
                  className={`btn btn-icon ${isPercentMode ? 'btn-secondary' : 'btn-primary'}`}
                  aria-pressed={!isPercentMode}
                  aria-label="Item discount in baht"
                  onClick={() => handleModeClick('BAHT')}
                >
                  ฿
                </button>
                <button
                  type="button"
                  className={`btn btn-icon ${isPercentMode ? 'btn-primary' : 'btn-secondary'}`}
                  aria-pressed={isPercentMode}
                  aria-label="Item discount in percent"
                  onClick={() => handleModeClick('PERCENT')}
                >
                  %
                </button>
              </div>
            </div>
          </div>
          {error && (
            <p role="alert" className="alert alert-danger">
              {error}
            </p>
          )}
          <div className="modal-actions">
            {discount && (
              <button
                type="button"
                className="btn btn-secondary btn-danger-text"
                onClick={() => onApply(null)}
              >
                Remove discount
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Apply
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default LineDiscountModal
