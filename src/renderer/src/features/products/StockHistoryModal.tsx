import { Fragment, useEffect, useState } from 'react'
import type { ProductRecord } from '../../../../shared/product'
import type { ReceiptDetails } from '../../../../shared/receiving'
import type { StockHistoryEntry, StockTransactionType } from '../../../../shared/stockHistory'
import { Money } from '../../../../shared/money'
import { formatDateTime } from '../../lib/formatDate'
import { toUserMessage } from '../../lib/ipcError'
import ReceiptDetailsFields from './ReceiptDetailsFields'
import { WRITE_OFF_REASON_LABELS } from './writeOffReasons'
import {
  parseReceiptDetails,
  toReceiptDetailsText,
  type ReceiptDetailsText
} from './receiptDetails'

export interface StockHistoryModalProps {
  product: ProductRecord
  onClose: () => void
}

const TYPE_LABELS: Record<StockTransactionType, string> = {
  SALE: 'Sale',
  VOID: 'Void',
  INITIAL: 'Initial stock',
  ADJUST: 'Adjustment',
  REPACK: 'Repack',
  RECEIVE: 'Received',
  RETURN: 'Returned',
  COUNT: 'Stock count',
  WRITE_OFF: 'Written off'
}

type HistoryResult =
  { status: 'loaded'; entries: StockHistoryEntry[] } | { status: 'error'; message: string }

interface EditingReceipt {
  receiptId: string
  text: ReceiptDetailsText
}

function formatChange(quantity: number): string {
  return quantity > 0 ? `+${quantity}` : String(quantity)
}

function formatReceipt(receipt: ReceiptDetails): string {
  const unitCost =
    receipt.unitCostCents === null ? '—' : Money.fromCents(receipt.unitCostCents).format()
  return `Expiry date: ${receipt.expiryDate ?? '—'} · Lot number: ${receipt.lotNumber ?? '—'} · Unit cost: ${unitCost}`
}

// Lot and expiry are blank when the write-off wasn't tied to a lot.
function formatWriteOff(writeOff: NonNullable<StockHistoryEntry['writeOff']>): string {
  return [
    `Reason: ${WRITE_OFF_REASON_LABELS[writeOff.reason]}`,
    writeOff.note && `Note: ${writeOff.note}`,
    writeOff.lotNumber && `Lot number: ${writeOff.lotNumber}`,
    writeOff.expiryDate && `Expiry date: ${writeOff.expiryDate}`
  ]
    .filter(Boolean)
    .join(' · ')
}

function StockHistoryModal({ product, onClose }: StockHistoryModalProps): React.JSX.Element {
  const [result, setResult] = useState<HistoryResult | null>(null)
  // Bumped after saving receipt details, so the history loads again.
  const [version, setVersion] = useState(0)
  const [editing, setEditing] = useState<EditingReceipt | null>(null)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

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
  }, [product.id, version])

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

  function handleEditClick(receipt: ReceiptDetails): void {
    setEditError(null)
    setEditing({ receiptId: receipt.id, text: toReceiptDetailsText(receipt) })
  }

  const editedDetails = editing ? parseReceiptDetails(editing.text) : null

  async function handleSaveDetails(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (saving || editing === null || editedDetails === null) {
      return
    }
    setSaving(true)
    setEditError(null)
    try {
      await window.api.receiving.updateDetails(editing.receiptId, editedDetails)
      setEditing(null)
      setVersion((current) => current + 1)
    } catch (err) {
      setEditError(toUserMessage(err))
    } finally {
      setSaving(false)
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
              {result.entries.map(({ receipt, ...entry }) => (
                <Fragment key={entry.id}>
                  <tr>
                    <td>{formatDateTime(entry.createdAt)}</td>
                    <td>{TYPE_LABELS[entry.type]}</td>
                    <td className="cell-stock">{formatChange(entry.quantity)}</td>
                    <td>{entry.billNumber !== null ? `#${entry.billNumber}` : '—'}</td>
                  </tr>
                  {/* Written off and Stock count rows carry their own details and can't be edited. */}
                  {entry.writeOff && (
                    <tr>
                      <td colSpan={4} className="sale-detail-meta">
                        {formatWriteOff(entry.writeOff)}
                      </td>
                    </tr>
                  )}
                  {entry.count && (
                    <tr>
                      <td colSpan={4} className="sale-detail-meta">
                        {`Counted ${entry.count.countedQuantity} · system ${entry.count.systemQuantity}`}
                      </td>
                    </tr>
                  )}
                  {/* Received, Returned, Initial stock and the kg-bag side of a Repack carry details. */}
                  {receipt && (
                    <tr>
                      <td colSpan={4}>
                        {editing?.receiptId === receipt.id ? (
                          <form onSubmit={handleSaveDetails} noValidate>
                            <ReceiptDetailsFields
                              value={editing.text}
                              onChange={(text) => setEditing({ ...editing, text })}
                              disabled={saving}
                            />
                            {editError && (
                              <p role="alert" className="alert alert-danger">
                                {editError}
                              </p>
                            )}
                            <div className="modal-actions">
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setEditing(null)}
                                disabled={saving}
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="btn btn-primary"
                                disabled={saving || editedDetails === null}
                              >
                                {saving ? 'Saving…' : 'Save'}
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="stock-history-receipt">
                            <span className="sale-detail-meta">{formatReceipt(receipt)}</span>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => handleEditClick(receipt)}
                              disabled={saving}
                              aria-label={`Edit receipt details for ${TYPE_LABELS[entry.type]} ${formatDateTime(entry.createdAt)}`}
                            >
                              Edit
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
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
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default StockHistoryModal
