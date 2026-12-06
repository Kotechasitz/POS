import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Money } from '../../../../shared/money'
import { evaluateCash } from './cashTender'

export interface CashPaymentStepProps {
  totalCents: number
  submitting: boolean
  onConfirm: (receivedCents: number) => void
  onBack: () => void
}

const QUICK_AMOUNTS_BAHT = [100, 500, 1000]

function CashPaymentStep({
  totalCents,
  submitting,
  onConfirm,
  onBack
}: CashPaymentStepProps): React.JSX.Element {
  const [input, setInput] = useState('')
  const [warning, setWarning] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const tender = evaluateCash(totalCents, input)

  // A barcode scanner types into whatever has focus. Send a printable key to
  // the cash field so a scan's trailing Enter can't press a focused button.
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

  function fillAmount(value: string): void {
    // Commit the value first, then select it, so a following scan or typed
    // amount replaces it instead of appending.
    flushSync(() => {
      setInput(value)
      setWarning(null)
    })
    inputRef.current?.focus()
    inputRef.current?.select()
  }

  function handleSubmit(event: React.FormEvent): void {
    event.preventDefault()
    if (submitting) {
      return
    }
    switch (tender.status) {
      case 'ok':
        onConfirm(tender.receivedCents)
        return
      case 'short':
        setWarning('Cash received is less than the total')
        return
      case 'invalid':
        setWarning('Enter the cash received as a number')
        return
      case 'suspicious':
        setInput('')
        setWarning(
          'Cash received looks wrong (change over ฿10,000 or a leading zero) — enter it again'
        )
        inputRef.current?.focus()
        return
    }
  }

  return (
    <form className="cash-payment" onSubmit={handleSubmit}>
      <div className="pos-summary">
        <div className="pos-summary-row">
          <span>Total</span>
          <span aria-label="Total">{Money.fromCents(totalCents).format()}</span>
        </div>
      </div>

      <div className="field">
        <label htmlFor="cash-received">Cash received</label>
        <input
          id="cash-received"
          ref={inputRef}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={input}
          onChange={(e) => {
            setInput(e.target.value)
            setWarning(null)
          }}
          autoFocus
        />
      </div>

      <div className="cash-quick-amounts">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => fillAmount(Money.fromCents(totalCents).toBaht().toFixed(2))}
          disabled={submitting}
        >
          Exact
        </button>
        {QUICK_AMOUNTS_BAHT.map((baht) => (
          <button
            key={baht}
            type="button"
            className="btn btn-secondary"
            onClick={() => fillAmount(String(baht))}
            disabled={submitting || Money.fromBaht(baht).cents < totalCents}
          >
            {`฿${baht.toLocaleString('en-US')}`}
          </button>
        ))}
      </div>

      <div className="pos-summary">
        <div className="pos-summary-row pos-total-row">
          <span>Change</span>
          <span className="pos-total" aria-label="Change">
            {tender.status === 'ok' ? Money.fromCents(tender.changeCents).format() : '—'}
          </span>
        </div>
      </div>

      {warning && (
        <p role="alert" className="alert alert-danger">
          {warning}
        </p>
      )}

      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={onBack} disabled={submitting}>
          Back
        </button>
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          Confirm
        </button>
      </div>
    </form>
  )
}

export default CashPaymentStep
