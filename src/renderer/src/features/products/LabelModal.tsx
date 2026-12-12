import { useEffect, useState } from 'react'
import type { ProductRecord } from '../../../../shared/product'
import type { PrintResult, SaveTestPdfResult } from '../../../../shared/receipt'
import { LABEL_MAX_COPIES } from '../../../../shared/labelLimits'
import { toUserMessage } from '../../lib/ipcError'

export interface LabelModalProps {
  product: ProductRecord
  onClose: () => void
}

interface Message {
  tone: 'success' | 'danger'
  text: string
}

// Labels never ask for a shop name, so NOT_CONFIGURED is only here to keep the switch complete.
function toMessage(result: PrintResult | SaveTestPdfResult, copies: number): Message | null {
  switch (result.status) {
    case 'PRINTED':
      return { tone: 'success', text: `Sent ${copies} label(s) to the printer` }
    case 'SAVED':
      return { tone: 'success', text: `Saved to ${result.path}` }
    case 'CANCELLED':
      return null
    case 'FAILED':
      return { tone: 'danger', text: result.message }
    case 'NOT_CONFIGURED':
      return { tone: 'danger', text: 'Label printing is not set up. Check the receipt settings.' }
  }
}

function LabelModal({ product, onClose }: LabelModalProps): React.JSX.Element {
  const [copies, setCopies] = useState('1')
  const [working, setWorking] = useState<'print' | 'pdf' | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const busy = working !== null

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

  const count = Number(copies)
  const copiesValid =
    copies.trim() !== '' && Number.isInteger(count) && count >= 1 && count <= LABEL_MAX_COPIES

  async function run(
    action: 'print' | 'pdf',
    request: () => Promise<PrintResult | SaveTestPdfResult>,
    labels: number
  ): Promise<void> {
    setWorking(action)
    setMessage(null)
    try {
      setMessage(toMessage(await request(), labels))
    } catch (err) {
      setMessage({ tone: 'danger', text: toUserMessage(err) })
    } finally {
      setWorking(null)
    }
  }

  async function handlePrint(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (busy || !copiesValid) {
      return
    }
    await run('print', () => window.api.labels.print(product.id, count), count)
  }

  // Save PDF writes a single label to preview, whatever the copies field says.
  async function handleSavePdf(): Promise<void> {
    if (busy) {
      return
    }
    await run('pdf', () => window.api.labels.savePdf(product.id), 1)
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="label-title">
        <form onSubmit={handlePrint} noValidate>
          <h2 id="label-title">{`Print label — ${product.name}`}</h2>
          <p className="sale-detail-meta">{`Barcode ${product.barcode}`}</p>

          <div className="field">
            <label htmlFor="label-copies">Copies</label>
            <input
              id="label-copies"
              type="number"
              step="1"
              min="1"
              max={LABEL_MAX_COPIES}
              value={copies}
              onChange={(e) => setCopies(e.target.value)}
              disabled={busy}
              autoFocus
              aria-invalid={copiesValid ? undefined : true}
              aria-describedby={copiesValid ? undefined : 'label-copies-error'}
            />
            {!copiesValid && (
              <p id="label-copies-error" className="field-error">
                {`Enter a whole number from 1 to ${LABEL_MAX_COPIES}`}
              </p>
            )}
          </div>

          {message?.tone === 'success' && (
            <p role="status" className="alert alert-success">
              {message.text}
            </p>
          )}
          {message?.tone === 'danger' && (
            <p role="alert" className="alert alert-danger">
              {message.text}
            </p>
          )}

          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
              Close
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleSavePdf}
              disabled={busy}
            >
              {working === 'pdf' ? 'Saving…' : 'Save PDF'}
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !copiesValid}>
              {working === 'print' ? 'Printing…' : 'Print'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default LabelModal
