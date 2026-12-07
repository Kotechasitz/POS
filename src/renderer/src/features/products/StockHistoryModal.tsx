import { useEffect, useState } from 'react'
import type { ProductRecord } from '../../../../shared/product'
import type { StockHistoryEntry, StockTransactionType } from '../../../../shared/stockHistory'
import { formatDateTime } from '../../lib/formatDate'
import { toUserMessage } from '../../lib/ipcError'

export interface StockHistoryModalProps {
  product: ProductRecord
  onClose: () => void
}

const TYPE_LABELS: Record<StockTransactionType, string> = {
  SALE: 'Sale',
  VOID: 'Void',
  INITIAL: 'Initial stock',
  ADJUST: 'Adjustment',
  REPACK: 'Repack'
}

type HistoryResult =
  { status: 'loaded'; entries: StockHistoryEntry[] } | { status: 'error'; message: string }

function formatChange(quantity: number): string {
  return quantity > 0 ? `+${quantity}` : String(quantity)
}

function StockHistoryModal({ product, onClose }: StockHistoryModalProps): React.JSX.Element {
  const [result, setResult] = useState<HistoryResult | null>(null)

  useEffect(() => {
    let ignore = false

    async function load(): Promise<void> {
      try {
        const entries = await window.api.products.stockHistory(product.id)
        if (!ignore) {
          setResult({ status: 'loaded', entries })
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
  }, [product.id])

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

  // Products that existed before stock history was recorded have changes the
  // ledger never saw; their rows then don't add up to the current stock.
  const isHistoryIncomplete =
    result?.status === 'loaded' &&
    result.entries.reduce((sum, entry) => sum + entry.quantity, 0) !== product.stock

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="stock-history-title"
      >
        <h2 id="stock-history-title">{`Stock History — ${product.name}`}</h2>
        <p className="sale-detail-meta">{`Current stock: ${product.stock}`}</p>

        {!result && (
          <div className="loading-row">
            <span className="spinner" />
            Loading stock history…
          </div>
        )}

        {result?.status === 'error' && (
          <p role="alert" className="alert alert-danger alert-inline">
            {result.message}
          </p>
        )}

        {result?.status === 'loaded' && result.entries.length === 0 && (
          <p>No stock changes have been recorded yet.</p>
        )}

        {result?.status === 'loaded' && result.entries.length > 0 && (
          <table className="products-table">
            <thead>
              <tr>
                <th>Date &amp; Time</th>
                <th>Type</th>
                <th className="col-stock">Change</th>
                <th>Bill</th>
              </tr>
            </thead>
            <tbody>
              {result.entries.map((entry) => (
                <tr key={entry.id}>
                  <td>{formatDateTime(entry.createdAt)}</td>
                  <td>{TYPE_LABELS[entry.type]}</td>
                  <td className="cell-stock">{formatChange(entry.quantity)}</td>
                  <td>{entry.billNumber !== null ? `#${entry.billNumber}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {isHistoryIncomplete && (
          <p className="sale-detail-meta">
            Changes made before history tracking started are not listed.
          </p>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default StockHistoryModal
