import { useEffect, useState } from 'react'
import type { PaymentMethod } from '../../../../shared/sale'
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from '../../../../shared/sale'
import CashPaymentStep from './CashPaymentStep'

export interface PaymentMethodModalProps {
  submitting: boolean
  totalCents: number
  onSelect: (method: PaymentMethod, cashReceivedCents?: number) => void
  onCancel: () => void
}

function PaymentMethodModal({
  submitting,
  totalCents,
  onSelect,
  onCancel
}: PaymentMethodModalProps): React.JSX.Element {
  const [step, setStep] = useState<'method' | 'cash'>('method')

  // Escape (and the backdrop) steps back from the cash step, and cancels from
  // the method step. Guarded against an in-flight sale so an accidental
  // keypress can't abandon a completeSale() call that's already been sent.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || submitting) {
        return
      }
      if (step === 'cash') {
        setStep('method')
      } else {
        onCancel()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onCancel, submitting, step])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target !== event.currentTarget || submitting) {
      return
    }
    if (step === 'cash') {
      setStep('method')
    } else {
      onCancel()
    }
  }

  function handleMethodClick(method: PaymentMethod): void {
    if (method === 'CASH') {
      setStep('cash')
    } else {
      onSelect(method)
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-method-title"
      >
        <h2 id="payment-method-title">
          {step === 'cash' ? 'Cash Payment' : 'Select Payment Method'}
        </h2>
        {step === 'cash' ? (
          <CashPaymentStep
            totalCents={totalCents}
            submitting={submitting}
            onConfirm={(receivedCents) => onSelect('CASH', receivedCents)}
            onBack={() => setStep('method')}
          />
        ) : (
          <>
            <div className="payment-method-options">
              {PAYMENT_METHODS.map((method) => (
                <button
                  key={method}
                  type="button"
                  className="btn btn-primary payment-method-btn"
                  onClick={() => handleMethodClick(method)}
                  disabled={submitting}
                >
                  {PAYMENT_METHOD_LABELS[method]}
                </button>
              ))}
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onCancel}
                disabled={submitting}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default PaymentMethodModal
