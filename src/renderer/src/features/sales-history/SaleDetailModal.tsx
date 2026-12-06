import { useEffect, useRef } from 'react'
import type { SaleRecord } from '../../../../shared/sale'
import { usePrintReceipt } from '../receipt/usePrintReceipt'
import { Money } from '../../../../shared/money'
import { MEMBER_DISCOUNT_PERCENT } from '../../../../shared/member'
import { formatDateTime } from '../../lib/formatDate'

export interface SaleDetailModalProps {
  sale: SaleRecord
  onClose: () => void
}

function SaleDetailModal({ sale, onClose }: SaleDetailModalProps): React.JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null)
  const { printing, error: printError, print } = usePrintReceipt()

  async function handlePrintCopyClick(): Promise<void> {
    // Sales History has no scan field: move focus off the button so a
    // scanner's Enter can't press it again once printing is done.
    panelRef.current?.focus()
    await print(sale.id, true)
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget) {
      onClose()
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        ref={panelRef}
        tabIndex={-1}
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sale-detail-title"
      >
        <h2 id="sale-detail-title">Sale Detail</h2>
        <p className="sale-detail-meta">{formatDateTime(sale.createdAt)}</p>
        {sale.memberName && (
          <p className="sale-detail-meta">{`Member: ${sale.memberName} (${sale.memberPhone})`}</p>
        )}

        {sale.status === 'VOID' && sale.voidReason && (
          <p role="alert" className="alert alert-danger">
            {`Voided ${sale.voidedAt ? formatDateTime(sale.voidedAt) : ''} — ${sale.voidReason}`}
          </p>
        )}

        <table className="products-table">
          <thead>
            <tr>
              <th>Product</th>
              <th className="col-price">Price</th>
              <th className="col-stock">Qty</th>
              <th className="col-price">Total</th>
            </tr>
          </thead>
          <tbody>
            {sale.items.map((item) => (
              <tr key={item.id}>
                <td>{item.productName}</td>
                <td className="cell-price">{Money.fromCents(item.priceCents).format()}</td>
                <td className="cell-stock">{item.quantity}</td>
                <td className="cell-price">{Money.fromCents(item.totalCents).format()}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {(sale.discountCents > 0 || sale.memberDiscountCents > 0) && (
          <p className="sale-detail-total">
            Subtotal:{' '}
            {Money.fromCents(sale.totalCents)
              .add(Money.fromCents(sale.discountCents))
              .add(Money.fromCents(sale.memberDiscountCents))
              .format()}
          </p>
        )}
        {sale.discountCents > 0 && (
          <p className="sale-detail-total">
            Discount: −{Money.fromCents(sale.discountCents).format()}
          </p>
        )}
        {sale.memberDiscountCents > 0 && (
          <p className="sale-detail-total">
            {`Member discount (${MEMBER_DISCOUNT_PERCENT}%): −${Money.fromCents(sale.memberDiscountCents).format()}`}
          </p>
        )}
        <p className="sale-detail-total">Total: {Money.fromCents(sale.totalCents).format()}</p>

        {printError && (
          <p role="alert" className="alert alert-danger">
            {printError}
          </p>
        )}

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void handlePrintCopyClick()}
            disabled={printing}
          >
            Print Copy
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default SaleDetailModal
