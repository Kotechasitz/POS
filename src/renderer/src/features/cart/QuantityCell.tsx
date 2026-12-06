import { useRef, useState } from 'react'
import type { CartItem } from './cartStore'

export interface QuantityCellProps {
  item: CartItem
  disabled?: boolean
  // Returns false when the value was rejected.
  onCommit: (productId: string, input: string) => boolean
  // Called after Enter or Escape, not on blur.
  onDone: () => void
}

function QuantityCell({ item, disabled, onCommit, onDone }: QuantityCellProps): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  // Enter/Escape move focus away, which blurs the field; the ref keeps that
  // blur from committing the same edit a second time.
  const finishedRef = useRef(false)

  function open(): void {
    finishedRef.current = false
    setDraft(String(item.quantity))
  }

  function finish(commit: boolean): void {
    if (finishedRef.current || draft === null) {
      return
    }
    finishedRef.current = true
    if (commit && draft.trim() !== String(item.quantity)) {
      onCommit(item.productId, draft)
    }
    setDraft(null)
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault()
      finish(event.key === 'Enter')
      onDone()
    }
  }

  if (draft === null) {
    return (
      <button
        type="button"
        className="qty-value"
        onClick={open}
        disabled={disabled}
        aria-label={`Edit quantity of ${item.name}`}
      >
        {item.quantity}
      </button>
    )
  }

  return (
    <input
      className="qty-input"
      type="text"
      inputMode="numeric"
      autoComplete="off"
      data-quantity-input
      aria-label={`Quantity of ${item.name}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onKeyDown={handleKeyDown}
      onBlur={() => finish(true)}
      autoFocus
    />
  )
}

export default QuantityCell
