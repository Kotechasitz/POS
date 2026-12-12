import { useEffect, useState } from 'react'
import type { ImportPreview, ImportRowAction } from '../../../../shared/productCsv'
import { toUserMessage } from '../../lib/ipcError'

export interface ProductImportModalProps {
  onClose: () => void
  onImported: () => void
}

interface Notice {
  tone: 'danger' | 'warning'
  text: string
}

const ACTION_LABELS: Record<ImportRowAction, string> = {
  ADD: 'Add',
  UPDATE: 'Update',
  UNCHANGED: 'Unchanged',
  ERROR: 'Error'
}

const CHANGED_MESSAGE = 'The data changed since the preview — review it again'

function MessageList({ items }: { items: string[] }): React.JSX.Element | null {
  if (items.length === 0) {
    return null
  }
  return (
    <ul>
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  )
}

function Instructions(): React.JSX.Element {
  return (
    <>
      <p>
        Choose a CSV file with the columns Barcode, Name, Price, Stock, Category, Active, Expiry
        Date, Lot Number and Unit Cost. Barcode, Name and Price are required. A row whose barcode
        already exists updates that product; any other row adds a new product.
      </p>
      <ul>
        <li>
          In Excel, save the file as &quot;CSV UTF-8 (Comma delimited)&quot;. Plain &quot;CSV&quot;
          loses Thai text.
        </li>
        <li>
          To edit the file in Excel, open it with Data → From Text/CSV and set the Barcode column to
          Text. Opening the file directly makes Excel drop leading zeros and turn long barcodes into
          numbers like 8.85123E+12.
        </li>
        <li>
          Stock of existing products is not changed. Use Receive, Stock count or Write off for that.
        </li>
      </ul>
    </>
  )
}

function ProductImportModal({ onClose, onImported }: ProductImportModalProps): React.JSX.Element {
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [imported, setImported] = useState<{ added: number; updated: number } | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const busy = choosing || confirming

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !busy) {
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose, busy])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget && !busy) {
      onClose()
    }
  }

  // The main process drops the pending import once a file is picked, so a rejected or failed
  // file also clears the old preview; only a cancelled dialog keeps it.
  async function handleChooseClick(): Promise<void> {
    if (busy) {
      return
    }
    setChoosing(true)
    try {
      const result = await window.api.products.importChoose()
      if (result.status === 'PREVIEW') {
        setPreview(result.preview)
        setNotice(null)
      } else if (result.status === 'REJECTED') {
        setPreview(null)
        setNotice({ tone: 'danger', text: result.message })
      }
    } catch (err) {
      setPreview(null)
      setNotice({ tone: 'danger', text: toUserMessage(err) })
    } finally {
      setChoosing(false)
    }
  }

  async function handleImportClick(): Promise<void> {
    if (busy || preview === null) {
      return
    }
    setConfirming(true)
    setNotice(null)
    try {
      const result = await window.api.products.importConfirm(preview.importId)
      if (result.status === 'IMPORTED') {
        setImported({ added: result.added, updated: result.updated })
        onImported()
      } else {
        // The old importId is no longer valid; the new preview carries the one to confirm.
        setPreview(result.preview)
        setNotice({ tone: 'warning', text: CHANGED_MESSAGE })
      }
    } catch (err) {
      setNotice({ tone: 'danger', text: toUserMessage(err) })
    } finally {
      setConfirming(false)
    }
  }

  const canImport =
    preview !== null && preview.counts.error === 0 && preview.counts.add + preview.counts.update > 0

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel modal-panel-import"
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-import-title"
      >
        <h2 id="product-import-title">Import products</h2>

        {imported && (
          <p role="status" className="alert alert-success">
            {`Imported ${imported.added} added, ${imported.updated} updated`}
          </p>
        )}

        {!imported && !preview && <Instructions />}

        {!imported && preview && (
          <>
            <p>
              {`Add ${preview.counts.add} · Update ${preview.counts.update} · Unchanged ${preview.counts.unchanged} · Error ${preview.counts.error}`}
            </p>
            {preview.newCategories.length > 0 && (
              <p>{`New categories: ${preview.newCategories.join(', ')}`}</p>
            )}
            <table className="products-table">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Barcode</th>
                  <th className="col-name">Name</th>
                  <th>Action</th>
                  <th className="col-messages">Changes</th>
                  <th className="col-messages">Warnings</th>
                  <th className="col-messages">Errors</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.line}>
                    <td className="cell-nowrap">{row.line}</td>
                    <td className="cell-barcode cell-nowrap">{row.barcode}</td>
                    <td>{row.name}</td>
                    <td className="cell-nowrap">{ACTION_LABELS[row.action]}</td>
                    <td>
                      <MessageList items={row.changes} />
                    </td>
                    <td>
                      <MessageList items={row.warnings} />
                    </td>
                    <td>
                      <MessageList items={row.errors} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {notice && (
          <p role="alert" className={`alert alert-${notice.tone}`}>
            {notice.text}
          </p>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
          {!imported && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleChooseClick}
              disabled={busy}
            >
              Choose CSV file…
            </button>
          )}
          {!imported && preview && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleImportClick}
              disabled={busy || !canImport}
            >
              {confirming ? 'Importing…' : 'Import'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default ProductImportModal
