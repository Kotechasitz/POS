import { useEffect, useRef, useState } from 'react'
import type { PaymentMethod, SaleRecord } from '../../../../shared/sale'
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from '../../../../shared/sale'
import {
  RETURN_REASON_MAX_LENGTH,
  refundForLines,
  type ReturnLineInput
} from '../../../../shared/returns'
import { Money } from '../../../../shared/money'
import { formatDateTime } from '../../lib/formatDate'
import { toUserMessage } from '../../lib/ipcError'
import { returnedQuantities } from './returnedQuantities'

export interface ReturnItemsModalProps {
  sale: SaleRecord
  onReturned: () => void
  onCancel: () => void
}

// Whole number from 0 to `remaining` (blank counts as 0), otherwise the message to show.
// `isBadInput`: the field holds text the browser can't parse (`e`, `-`), which reads as ''.
function parseReturnQuantity(
  value: string,
  remaining: number,
  isBadInput: boolean
): { quantity: number; error: null } | { quantity: null; error: string } {
  const quantity = Number(value)
  if (isBadInput || !Number.isSafeInteger(quantity) || quantity < 0) {
    return { quantity: null, error: 'Enter a whole number' }
  }
  if (quantity > remaining) {
    return { quantity: null, error: `Only ${remaining} can be returned` }
  }
  return { quantity, error: null }
}

function ReturnItemsModal({
  sale,
  onReturned,
  onCancel
}: ReturnItemsModalProps): React.JSX.Element {
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [badInputs, setBadInputs] = useState<Record<string, boolean>>({})
  const [notRestocked, setNotRestocked] = useState<Record<string, boolean>>({})
  const [reason, setReason] = useState('')
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>(sale.paymentMethod)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // State alone can lag behind a second click or Enter in the same tick.
  const submittingRef = useRef(false)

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

  const returned = returnedQuantities(sale)
  const rows = sale.items.map((item) => {
    const alreadyReturned = returned.get(item.id) ?? 0
    const remaining = item.quantity - alreadyReturned
    return {
      item,
      alreadyReturned,
      remaining,
      ...parseReturnQuantity(quantities[item.id] ?? '0', remaining, !!badInputs[item.id])
    }
  })
  // A fully returned row's input is disabled, so autoFocus goes on the first open one.
  const firstOpenItemId = rows.find((row) => row.remaining > 0)?.item.id
  // Rows left at 0 are not sent.
  const lines: ReturnLineInput[] = rows.flatMap(({ item, quantity }) =>
    quantity !== null && quantity > 0
      ? [{ saleItemId: item.id, quantity, restock: !notRestocked[item.id] }]
      : []
  )

  const earlierReturns = sale.returns ?? []
  const { grossThisReturnCents, refundCents } = refundForLines(
    {
      totalCents: sale.totalCents,
      items: sale.items,
      returnedBefore: earlierReturns.flatMap((saleReturn) => saleReturn.items),
      refundedBeforeCents: earlierReturns.reduce(
        (sum, saleReturn) => sum + saleReturn.refundCents,
        0
      )
    },
    lines
  )
  const discountShareCents = grossThisReturnCents - refundCents

  const trimmedReason = reason.trim()
  const canConfirm =
    !saving &&
    rows.every((row) => row.error === null) &&
    lines.length > 0 &&
    trimmedReason.length > 0 &&
    trimmedReason.length <= RETURN_REASON_MAX_LENGTH

  async function handleSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (submittingRef.current || !canConfirm) {
      return
    }
    submittingRef.current = true
    setSaving(true)
    setError(null)
    try {
      await window.api.salesHistory.returnItems({
        saleId: sale.id,
        reason: trimmedReason,
        refundMethod,
        lines
      })
      onReturned()
    } catch (err) {
      setError(toUserMessage(err))
      submittingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel modal-panel-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="return-items-title"
      >
        <form onSubmit={handleSubmit} noValidate>
          <h2 id="return-items-title">
            {`Return items — Bill #${sale.billNumber} (${formatDateTime(sale.createdAt)}, ${PAYMENT_METHOD_LABELS[sale.paymentMethod]})`}
          </h2>

          <table className="products-table return-items-table">
            <thead>
              <tr>
                <th>Product</th>
                <th className="col-stock">Sold</th>
                <th className="col-stock">Returned</th>
                <th className="col-stock">Return now</th>
                <th>Back to stock</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ item, alreadyReturned, remaining, error: rowError }) => (
                <tr key={item.id}>
                  <td>
                    {item.productName}
                    {item.discountCents > 0 && (
                      <div className="sale-detail-meta">
                        {`Discount −${Money.fromCents(item.discountCents).format()}`}
                      </div>
                    )}
                  </td>
                  <td className="cell-stock">{item.quantity}</td>
                  <td className="cell-stock">{alreadyReturned}</td>
                  <td className="cell-stock">
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max={remaining}
                      value={quantities[item.id] ?? '0'}
                      onChange={(e) => setQuantities({ ...quantities, [item.id]: e.target.value })}
                      // onInput, not onChange: React skips onChange when the value stays ''.
                      onInput={(e) =>
                        setBadInputs({
                          ...badInputs,
                          [item.id]: e.currentTarget.validity.badInput
                        })
                      }
                      disabled={saving || remaining === 0}
                      autoFocus={item.id === firstOpenItemId}
                      aria-label={`Return now: ${item.productName}`}
                      aria-invalid={rowError ? true : undefined}
                      aria-describedby={rowError ? `return-now-error-${item.id}` : undefined}
                    />
                    {rowError && (
                      <p id={`return-now-error-${item.id}`} className="field-error">
                        {rowError}
                      </p>
                    )}
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={!notRestocked[item.id]}
                      onChange={(e) =>
                        setNotRestocked({ ...notRestocked, [item.id]: !e.target.checked })
                      }
                      disabled={saving || remaining === 0}
                      aria-label={`Back to stock: ${item.productName}`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="field">
            <label htmlFor="return-reason">Reason</label>
            <input
              id="return-reason"
              type="text"
              value={reason}
              maxLength={RETURN_REASON_MAX_LENGTH}
              onChange={(e) => setReason(e.target.value)}
              disabled={saving}
            />
          </div>

          <div className="field">
            <label htmlFor="return-refund-method">Refund by</label>
            <select
              id="return-refund-method"
              value={refundMethod}
              onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
              disabled={saving}
            >
              {PAYMENT_METHODS.map((method) => (
                <option key={method} value={method}>
                  {PAYMENT_METHOD_LABELS[method]}
                </option>
              ))}
            </select>
          </div>

          <p className="sale-detail-meta">
            {`Items value: ${Money.fromCents(grossThisReturnCents).format()}`}
          </p>
          <p className="sale-detail-meta">
            {`Discount share: ${discountShareCents > 0 ? '−' : ''}${Money.fromCents(discountShareCents).format()}`}
          </p>
          <p className="sale-detail-total">{`Refund: ${Money.fromCents(refundCents).format()}`}</p>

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
            <button type="submit" className="btn btn-primary" disabled={!canConfirm}>
              {saving ? 'Saving…' : 'Confirm return'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default ReturnItemsModal
