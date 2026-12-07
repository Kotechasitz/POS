import { useEffect, useState } from 'react'
import type { ProductRecord } from '../../../../shared/product'
import type { RepackInput, RepackResult } from '../../../../shared/repack'
import { toUserMessage } from '../../lib/ipcError'

export interface RepackModalProps {
  product: ProductRecord
  // Every product, not just the ones the page is searching or filtering for.
  products: ProductRecord[]
  onRepack: (input: RepackInput) => Promise<RepackResult>
  onClose: () => void
}

const INITIAL_BAGS_OPENED = '1'

// Whole number of 1 or more (the same rule the main process applies), otherwise null.
function parseCount(value: string): number | null {
  const count = Number(value)
  return Number.isSafeInteger(count) && count >= 1 ? count : null
}

function unitsReceivedFor(bagsOpened: string, unitsPerBag: string): string {
  const bags = parseCount(bagsOpened)
  const perBag = parseCount(unitsPerBag)
  return bags !== null && perBag !== null ? String(bags * perBag) : ''
}

function RepackModal({
  product,
  products,
  onRepack,
  onClose
}: RepackModalProps): React.JSX.Element {
  const [linkLoaded, setLinkLoaded] = useState(false)
  const [unitProductId, setUnitProductId] = useState('')
  const [unitsPerBag, setUnitsPerBag] = useState('')
  const [bagsOpened, setBagsOpened] = useState(INITIAL_BAGS_OPENED)
  const [unitsReceived, setUnitsReceived] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let ignore = false

    async function load(): Promise<void> {
      try {
        const link = await window.api.products.getRepackLink(product.id)
        if (!ignore && link) {
          setUnitProductId(link.unitProductId)
          setUnitsPerBag(String(link.unitsPerBulk))
          setUnitsReceived(unitsReceivedFor(INITIAL_BAGS_OPENED, String(link.unitsPerBulk)))
        }
      } catch (err) {
        if (!ignore) {
          setError(toUserMessage(err))
        }
      } finally {
        if (!ignore) {
          setLinkLoaded(true)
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

  // A remembered pair whose unit product is now inactive or gone leaves the
  // select empty instead of submitting a dead id (same as effectiveCategoryId).
  const options = products.filter((option) => option.isActive && option.id !== product.id)
  const unitProduct = options.find((option) => option.id === unitProductId)

  const perBag = parseCount(unitsPerBag)
  const bags = parseCount(bagsOpened)
  const received = parseCount(unitsReceived)
  // Stock as of opening; the main process re-checks it inside the transaction.
  const exceedsStock = bags !== null && bags > product.stock
  const input: RepackInput | null =
    unitProduct && perBag !== null && bags !== null && !exceedsStock && received !== null
      ? {
          bulkProductId: product.id,
          unitProductId: unitProduct.id,
          unitsPerBulk: perBag,
          bulkQuantity: bags,
          unitQuantity: received
        }
      : null
  const busy = !linkLoaded || saving

  function handleBagsOpenedChange(value: string): void {
    setBagsOpened(value)
    setUnitsReceived(unitsReceivedFor(value, unitsPerBag))
  }

  function handleUnitsPerBagChange(value: string): void {
    setUnitsPerBag(value)
    setUnitsReceived(unitsReceivedFor(bagsOpened, value))
  }

  async function handleSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (busy || input === null) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onRepack(input)
      onClose()
    } catch (err) {
      // onRepack (useProducts().repack) already cleans the IPC message; a second
      // toUserMessage pass would strip a product name like "Promo: ...".
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="repack-title">
        <form onSubmit={handleSubmit} noValidate>
          <h2 id="repack-title">{`Repack — ${product.name} (stock ${product.stock})`}</h2>

          <div className="field">
            <label htmlFor="repack-into">Into product</label>
            <select
              id="repack-into"
              value={unitProduct?.id ?? ''}
              onChange={(e) => setUnitProductId(e.target.value)}
              disabled={busy}
            >
              <option value="">Select a product</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="repack-units-per-bag">Units per bag</label>
            <input
              id="repack-units-per-bag"
              type="number"
              step="1"
              min="1"
              value={unitsPerBag}
              onChange={(e) => handleUnitsPerBagChange(e.target.value)}
              disabled={busy}
            />
          </div>

          <div className="field-row">
            <div className="field">
              <label htmlFor="repack-bags-opened">Bags opened</label>
              <input
                id="repack-bags-opened"
                type="number"
                step="1"
                min="1"
                value={bagsOpened}
                onChange={(e) => handleBagsOpenedChange(e.target.value)}
                disabled={busy}
                aria-describedby={exceedsStock ? 'repack-stock-limit' : undefined}
              />
            </div>

            <div className="field">
              <label htmlFor="repack-units-received">Units received</label>
              <input
                id="repack-units-received"
                type="number"
                step="1"
                min="1"
                value={unitsReceived}
                onChange={(e) => setUnitsReceived(e.target.value)}
                disabled={busy}
              />
            </div>
          </div>

          {exceedsStock && (
            <p id="repack-stock-limit" className="alert alert-danger">
              {`Only ${product.stock} in stock`}
            </p>
          )}

          {unitProduct && input && (
            <p className="sale-detail-meta">
              {`After saving: ${product.stock} -> ${product.stock - input.bulkQuantity} | ${unitProduct.stock} -> ${unitProduct.stock + input.unitQuantity}`}
            </p>
          )}

          {error && (
            <p role="alert" className="alert alert-danger">
              {error}
            </p>
          )}

          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || input === null}>
              {saving ? 'Saving…' : 'Repack'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default RepackModal
