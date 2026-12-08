import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ProductRecord } from '../../../../shared/product'
import { COUNT_MAX_QUANTITY } from '../../../../shared/stockCount'
import { NOTE_MAX_LENGTH } from '../../../../shared/writeOffs'
import { formatDateTime } from '../../lib/formatDate'
import { toUserMessage } from '../../lib/ipcError'
import { formatPieces } from '../../lib/formatPieces'
import { useCategories } from '../categories/useCategories'
import StockCountHistory from './StockCountHistory'
import {
  clearDraft,
  formatDifference,
  loadDraft,
  parseCounted,
  saveDraft,
  type StockCountDraft
} from './stockCountDraft'

// The saved draft plus the text in each Counted field the user has touched. Kept together so an
// answer from the database can be checked against what is on screen at the moment it lands.
interface CountState {
  draft: StockCountDraft | null
  typed: Record<string, string>
}

type ProductsResult =
  { status: 'loaded'; products: ProductRecord[] } | { status: 'error'; message: string }

type HeldResult =
  | { status: 'loaded'; quantities: Record<string, number>; cartCount: number }
  | { status: 'error'; message: string }

const EMPTY_COUNT: CountState = { draft: null, typed: {} }

const COUNT_MAX_TEXT = COUNT_MAX_QUANTITY.toLocaleString('en-US')

function countedText(state: CountState, productId: string): string {
  const row = state.draft?.rows[productId]
  return state.typed[productId] ?? (row ? String(row.countedQuantity) : '')
}

// In the draft (a field left wrong included) or typed into: an inactive product stays listed then,
// even while its field is emptied, so a product made inactive mid-count can be finished.
function isInCount(state: CountState, productId: string): boolean {
  return state.draft?.rows[productId] !== undefined || state.typed[productId] !== undefined
}

// Whether a scan may count an inactive product: a blank Counted isn't counted (spec), but a field
// still waiting for its In system is.
function isScannable(state: CountState, productId: string): boolean {
  return state.draft?.rows[productId] !== undefined || (state.typed[productId] ?? '') !== ''
}

// The draft ends once nothing is counted and there is no note, so Started goes too.
function keepIfUsed(draft: StockCountDraft): StockCountDraft | null {
  return Object.keys(draft.rows).length === 0 && draft.note.trim() === '' ? null : draft
}

// A row already in the draft follows the field; a new row waits for its In system (withSystemQuantity).
function withCountedText(
  state: CountState,
  productId: string,
  text: string,
  isBadInput: boolean
): CountState {
  const typed = { ...state.typed, [productId]: text }
  const row = state.draft?.rows[productId]
  if (!state.draft || !row) {
    return { ...state, typed }
  }
  const parsed = parseCounted(text, isBadInput)
  const rows = { ...state.draft.rows }
  if (parsed === 'blank') {
    delete rows[productId]
  } else if (typeof parsed === 'number') {
    rows[productId] = { systemQuantity: row.systemQuantity, countedQuantity: parsed }
  } else {
    // Saved with the row so the page opens again showing the error, not the last count.
    rows[productId] = { ...row, invalidText: isBadInput ? '' : text }
  }
  return { typed, draft: keepIfUsed({ ...state.draft, rows }) }
}

// The saved draft, with each field left wrong showing its text again.
function loadCount(): CountState {
  const draft = loadDraft()
  const typed: Record<string, string> = {}
  for (const [productId, row] of Object.entries(draft?.rows ?? {})) {
    if (row.invalidText !== undefined) {
      typed[productId] = row.invalidText
    }
  }
  return { draft, typed }
}

// Only if the field still shows a number and the row isn't in the draft yet: the field may have
// been emptied, changed or discarded while the stock was being read.
function withSystemQuantity(
  state: CountState,
  productId: string,
  systemQuantity: number,
  now: string
): CountState {
  const counted = parseCounted(state.typed[productId] ?? '', false)
  if (typeof counted !== 'number' || state.draft?.rows[productId]) {
    return state
  }
  const draft = state.draft ?? { startedAt: now, note: '', rows: {} }
  // The count starts with its first counted row, even if a note was typed before it.
  const startedAt = Object.keys(draft.rows).length === 0 ? now : draft.startedAt
  return {
    ...state,
    draft: {
      ...draft,
      startedAt,
      rows: { ...draft.rows, [productId]: { systemQuantity, countedQuantity: counted } }
    }
  }
}

// What a scan makes the product's Counted: one more than the field, or 1 when the field holds no
// count (blank, or left wrong: the row's earlier count is no longer on screen).
function scannedCount(state: CountState, productId: string): number {
  const current = parseCounted(countedText(state, productId), false)
  return (typeof current === 'number' ? current : 0) + 1
}

function withScan(state: CountState, productId: string): CountState {
  const scanned = scannedCount(state, productId)
  return scanned > COUNT_MAX_QUANTITY
    ? state
    : withCountedText(state, productId, String(scanned), false)
}

function withNote(state: CountState, note: string, now: string): CountState {
  const draft = state.draft ?? (note === '' ? null : { startedAt: now, note: '', rows: {} })
  return draft ? { ...state, draft: keepIfUsed({ ...draft, note }) } : state
}

// A scanner sends a key every few milliseconds; a person typing takes far longer between keys.
const SCAN_KEY_GAP_MS = 50
// Shorter runs ending in Enter are left as typing.
const SCAN_MIN_LENGTH = 4

interface ScanBurst {
  productId: string
  // The Counted text before the burst's first key changed it.
  startText: string
  chars: string
  lastAt: number
}

// Printable keys, as PosPage's scan redirect filters them; a held key repeating isn't a scanner.
function isScannerKey(event: React.KeyboardEvent<HTMLInputElement>): boolean {
  return (
    event.key.length === 1 &&
    event.key !== ' ' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.repeat
  )
}

function rowElementId(productId: string): string {
  return `stock-count-row-${productId}`
}

function StockCountPage(): React.JSX.Element {
  const [count, setCount] = useState(loadCount)
  // A field saved as '' while wrong held text the browser couldn't read.
  const [badInputs, setBadInputs] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      Object.entries(count.typed)
        .filter(([, text]) => text === '')
        .map(([productId]) => [productId, true])
    )
  )
  const [productsResult, setProductsResult] = useState<ProductsResult | null>(null)
  const [held, setHeld] = useState<HeldResult | null>(null)
  const { categories } = useCategories()
  const [query, setQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [scanText, setScanText] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [scanStatus, setScanStatus] = useState<string | null>(null)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'finish' | 'discard' | null>(null)
  const [historyKey, setHistoryKey] = useState(0)
  // Products whose In system is being read, so a second keystroke doesn't read it again.
  const readingRef = useRef(new Set<string>())
  // Keys arriving fast in a Counted field, which may turn out to be a scan (handleCountedKeyDown).
  const burstRef = useRef<ScanBurst | null>(null)
  // The count as last shown, for code that runs after an await: `count` there is from the render
  // the event started in, and a scan's own Enter may have changed it since.
  const countRef = useRef(count)

  useLayoutEffect(() => {
    countRef.current = count
  }, [count])

  useEffect(() => {
    if (count.draft) {
      saveDraft(count.draft)
    } else {
      clearDraft()
    }
  }, [count.draft])

  useEffect(() => {
    let ignore = false

    async function load(): Promise<void> {
      try {
        const products = await window.api.products.list()
        if (!ignore) {
          setProductsResult({ status: 'loaded', products })
        }
      } catch (err) {
        if (!ignore) {
          setProductsResult({ status: 'error', message: toUserMessage(err) })
        }
      }
    }

    void load()
    return () => {
      ignore = true
    }
  }, [])

  useEffect(() => {
    let ignore = false

    async function load(): Promise<void> {
      try {
        const [quantities, carts] = await Promise.all([
          window.api.heldCarts.heldQuantities(),
          window.api.heldCarts.list()
        ])
        if (!ignore) {
          setHeld({ status: 'loaded', quantities, cartCount: carts.length })
        }
      } catch (err) {
        if (!ignore) {
          setHeld({ status: 'error', message: toUserMessage(err) })
        }
      }
    }

    void load()
    return () => {
      ignore = true
    }
  }, [])

  // In system is the stock when the row is first counted, read now rather than from the list
  // loaded when the tab opened, and never read again for that row.
  async function noteSystemQuantity(productId: string): Promise<void> {
    if (readingRef.current.has(productId) || countRef.current.draft?.rows[productId]) {
      return
    }
    readingRef.current.add(productId)
    try {
      const systemQuantity = await window.api.stockCount.currentStock(productId)
      const now = new Date().toISOString()
      setCount((state) => withSystemQuantity(state, productId, systemQuantity, now))
    } catch (err) {
      setMessage(toUserMessage(err))
    } finally {
      readingRef.current.delete(productId)
    }
  }

  function handleCountedChange(productId: string, text: string, isBadInput: boolean): void {
    setCount((state) => withCountedText(state, productId, text, isBadInput))
    if (typeof parseCounted(text, isBadInput) === 'number') {
      void noteSystemQuantity(productId)
    }
  }

  async function handleScanKeyDown(event: React.KeyboardEvent<HTMLInputElement>): Promise<void> {
    if (event.key !== 'Enter') {
      return
    }
    event.preventDefault()
    const barcode = scanText.trim()
    setScanText('')
    await scanBarcode(barcode)
  }

  // A scanner types into whatever has focus. In a Counted field its keys arrive a few
  // milliseconds apart and end with Enter, which a person typing a count can't do; on that Enter
  // the field goes back to what it held before the burst and the burst is scanned instead.
  function handleCountedKeyDown(
    productId: string,
    event: React.KeyboardEvent<HTMLInputElement>
  ): void {
    // When the key was pressed; only the gaps between keys matter.
    const now = event.timeStamp
    const burst = burstRef.current
    const continuesBurst =
      burst !== null && burst.productId === productId && now - burst.lastAt <= SCAN_KEY_GAP_MS
    if (event.key === 'Enter') {
      burstRef.current = null
      if (burst !== null && continuesBurst && burst.chars.length >= SCAN_MIN_LENGTH) {
        event.preventDefault()
        setBadInputs((current) => ({ ...current, [productId]: false }))
        handleCountedChange(productId, burst.startText, false)
        void scanBarcode(burst.chars)
      }
      return
    }
    if (!isScannerKey(event)) {
      burstRef.current = null
      return
    }
    burstRef.current =
      burst !== null && continuesBurst
        ? { ...burst, chars: burst.chars + event.key, lastAt: now }
        : { productId, startText: countedText(count, productId), chars: event.key, lastAt: now }
  }

  async function scanBarcode(barcode: string): Promise<void> {
    if (barcode === '') {
      return
    }
    try {
      const product = await window.api.products.getByBarcode(barcode)
      if (!product) {
        setScanStatus(null)
        setMessage(`Barcode not found: ${barcode}`)
        return
      }
      if (!product.isActive && !isScannable(countRef.current, product.id)) {
        setScanStatus(null)
        setMessage(`${product.name} is inactive and isn't counted`)
        return
      }
      // Rendered at once so the next scan's reply sees this count; the message says what the
      // updater stored, or that it refused.
      let stored = countRef.current
      let refused = false
      flushSync(() => {
        // Only a field holding 99,999 is refused, and that field has no unreadable text.
        setBadInputs((current) => ({ ...current, [product.id]: false }))
        setCount((state) => {
          stored = withScan(state, product.id)
          refused = stored === state
          return stored
        })
      })
      if (refused) {
        setScanStatus(null)
        setMessage(`${product.name} can't be counted past ${COUNT_MAX_TEXT}`)
        return
      }
      setMessage(null)
      // Skipped when the row is already in the draft.
      void noteSystemQuantity(product.id)
      // The row may be hidden by the search or category, so say what was counted.
      setScanStatus(`Counted ${product.name}: ${countedText(stored, product.id)}`)
      setHighlightedId(product.id)
      // Not there when the search or category hides it; jsdom has no scrollIntoView.
      document.getElementById(rowElementId(product.id))?.scrollIntoView?.({ block: 'nearest' })
    } catch (err) {
      setScanStatus(null)
      setMessage(toUserMessage(err))
    }
  }

  function handleNoteChange(note: string): void {
    const now = new Date().toISOString()
    setCount((state) => withNote(state, note, now))
  }

  function resetCount(): void {
    setCount(EMPTY_COUNT)
    setBadInputs({})
    setScanStatus(null)
    setHighlightedId(null)
    setDialog(null)
  }

  function handleFinished(): void {
    resetCount()
    setHistoryKey((key) => key + 1)
  }

  const rows = count.draft?.rows ?? {}
  const countedIds = Object.keys(rows)
  function fieldError(productId: string): string | null {
    const parsed = parseCounted(countedText(count, productId), !!badInputs[productId])
    if (parsed === 'invalid') {
      return 'Enter a whole number'
    }
    return parsed === 'too-many' ? `Enter ${COUNT_MAX_TEXT} or less` : null
  }
  // Every field showing a number must be in the draft (its In system read), and none may be wrong,
  // or what is saved would differ from what is on screen.
  const touchedIds = new Set([...Object.keys(count.typed), ...Object.keys(badInputs)])
  const fieldsMatchDraft = [...touchedIds].every((productId) => {
    const parsed = parseCounted(countedText(count, productId), !!badInputs[productId])
    return parsed === 'blank' || (typeof parsed === 'number' && rows[productId] !== undefined)
  })
  const canFinish =
    countedIds.length > 0 &&
    fieldsMatchDraft &&
    Object.values(rows).every((row) => row.invalidText === undefined)
  const hasAnything = count.draft !== null || Object.values(count.typed).some((text) => text !== '')

  const heldQuantities = held?.status === 'loaded' ? held.quantities : {}
  const showHeld = Object.keys(heldQuantities).length > 0

  // Active products, and an inactive one already counted (made inactive during the count, or
  // kept in a draft), so it can still be changed, scanned or emptied.
  const products = (productsResult?.status === 'loaded' ? productsResult.products : []).filter(
    (product) => product.isActive || isInCount(count, product.id)
  )
  const search = query.trim().toLowerCase()
  const visibleProducts = products.filter(
    (product) =>
      (categoryFilter === '' || product.categoryId === categoryFilter) &&
      (search === '' ||
        product.name.toLowerCase().includes(search) ||
        product.barcode.toLowerCase().includes(search))
  )

  return (
    <div className="products-page">
      <div className="products-header">
        <h1>Stock Count</h1>
        {count.draft && countedIds.length > 0 && (
          <p className="sale-detail-meta">{`Started ${formatDateTime(count.draft.startedAt)}`}</p>
        )}
      </div>

      {held?.status === 'error' && (
        <p role="alert" className="alert alert-danger">
          {held.message}
        </p>
      )}
      {held?.status === 'loaded' && showHeld && (
        <p className="alert alert-warning">
          {`${held.cartCount} held ${held.cartCount === 1 ? 'cart' : 'carts'} — count the goods in held baskets too`}
        </p>
      )}

      <div className="products-toolbar">
        <div className="field">
          <label htmlFor="stock-count-scan">Scan barcode</label>
          <input
            id="stock-count-scan"
            value={scanText}
            onChange={(e) => setScanText(e.target.value)}
            onKeyDown={handleScanKeyDown}
            autoFocus
          />
        </div>
        <div className="field">
          <label htmlFor="stock-count-search">Search</label>
          <input
            id="stock-count-search"
            value={query}
            placeholder="Name or barcode"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="stock-count-category">Category</label>
          <select
            id="stock-count-category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="">All</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {message && (
        <p role="alert" className="alert alert-danger">
          {message}
        </p>
      )}
      {scanStatus && (
        <p role="status" className="alert alert-success">
          {scanStatus}
        </p>
      )}
      <p className="sale-detail-meta">
        Count one product to the end before starting the next: a sale of a product while it is being
        counted can put it off by a piece or two.
      </p>

      <div className="products-card">
        {productsResult === null ? (
          <div className="loading-row">
            <span className="spinner" aria-hidden="true" />
            Loading products…
          </div>
        ) : productsResult.status === 'error' ? (
          <p role="alert" className="alert alert-danger alert-inline">
            {productsResult.message}
          </p>
        ) : (
          <table className="products-table stock-count-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Barcode</th>
                <th className="col-stock">In system</th>
                <th className="col-stock">Counted</th>
                <th className="col-stock">Difference</th>
                {showHeld && <th className="col-stock">Held</th>}
              </tr>
            </thead>
            <tbody>
              {visibleProducts.map((product) => {
                const row = rows[product.id]
                const error = fieldError(product.id)
                return (
                  <tr
                    key={product.id}
                    id={rowElementId(product.id)}
                    className={product.id === highlightedId ? 'is-highlighted' : undefined}
                  >
                    <td>
                      {product.name}
                      {!product.isActive && (
                        <>
                          {' '}
                          <span className="badge badge-inactive">Inactive</span>
                        </>
                      )}
                    </td>
                    <td className="cell-barcode">{product.barcode}</td>
                    <td className="cell-stock">{row ? row.systemQuantity : '—'}</td>
                    <td className="cell-stock">
                      <input
                        type="number"
                        step="1"
                        min="0"
                        value={countedText(count, product.id)}
                        onChange={(e) =>
                          handleCountedChange(
                            product.id,
                            e.target.value,
                            e.target.validity.badInput
                          )
                        }
                        // onInput too: React skips onChange when the value stays '', as when
                        // unreadable text is typed into a blank field or deleted.
                        onInput={(e) => {
                          const isBadInput = e.currentTarget.validity.badInput
                          setBadInputs((current) => ({ ...current, [product.id]: isBadInput }))
                          if (e.currentTarget.value === '') {
                            setCount((state) => withCountedText(state, product.id, '', isBadInput))
                          }
                        }}
                        onKeyDown={(e) => handleCountedKeyDown(product.id, e)}
                        aria-label={`Counted: ${product.name}`}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `counted-error-${product.id}` : undefined}
                      />
                      {error && (
                        <p id={`counted-error-${product.id}`} className="field-error">
                          {error}
                        </p>
                      )}
                    </td>
                    <td className="cell-stock">
                      {row && !error
                        ? formatDifference(row.countedQuantity - row.systemQuantity)
                        : '—'}
                    </td>
                    {showHeld && (
                      <td className="cell-stock">
                        {heldQuantities[product.id] > 0 ? heldQuantities[product.id] : ''}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="field">
        <label htmlFor="stock-count-note">Note</label>
        <input
          id="stock-count-note"
          type="text"
          value={count.draft?.note ?? ''}
          maxLength={NOTE_MAX_LENGTH}
          onChange={(e) => handleNoteChange(e.target.value)}
        />
      </div>
      <div className="modal-actions">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setDialog('discard')}
          disabled={!hasAnything}
        >
          Discard
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setDialog('finish')}
          disabled={!canFinish}
        >
          Finish count
        </button>
      </div>

      <StockCountHistory reloadKey={historyKey} />

      {dialog === 'discard' && (
        <DiscardCountModal onDiscard={resetCount} onCancel={() => setDialog(null)} />
      )}
      {dialog === 'finish' && count.draft && (
        <FinishCountModal
          draft={count.draft}
          heldQuantities={heldQuantities}
          onFinished={handleFinished}
          onCancel={() => setDialog(null)}
        />
      )}
    </div>
  )
}

interface DiscardCountModalProps {
  onDiscard: () => void
  onCancel: () => void
}

function DiscardCountModal({ onDiscard, onCancel }: DiscardCountModalProps): React.JSX.Element {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        onCancel()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onCancel])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget) {
      onCancel()
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="discard-count-title"
      >
        <h2 id="discard-count-title">Discard this count?</h2>
        <p>Every Counted value and the note are cleared. Stock does not change.</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel} autoFocus>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" onClick={onDiscard}>
            Discard
          </button>
        </div>
      </div>
    </div>
  )
}

interface FinishCountModalProps {
  draft: StockCountDraft
  heldQuantities: Record<string, number>
  onFinished: () => void
  onCancel: () => void
}

function FinishCountModal({
  draft,
  heldQuantities,
  onFinished,
  onCancel
}: FinishCountModalProps): React.JSX.Element {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // State alone can lag behind a second click in the same tick.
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

  const items = Object.entries(draft.rows).map(([productId, row]) => ({
    productId,
    systemQuantity: row.systemQuantity,
    countedQuantity: row.countedQuantity
  }))
  const differences = items.map((item) => item.countedQuantity - item.systemQuantity)
  const short = differences.filter((difference) => difference < 0)
  const over = differences.filter((difference) => difference > 0)
  const shortPieces = -short.reduce((sum, difference) => sum + difference, 0)
  const overPieces = over.reduce((sum, difference) => sum + difference, 0)
  const matches = differences.length - short.length - over.length
  const summary = `${items.length} ${items.length === 1 ? 'product' : 'products'} counted · ${short.length} short (−${formatPieces(shortPieces)}) · ${over.length} over (+${formatPieces(overPieces)}) · ${matches} match`
  const isAnyHeld = items.some((item) => (heldQuantities[item.productId] ?? 0) > 0)

  async function handleConfirm(): Promise<void> {
    if (submittingRef.current) {
      return
    }
    submittingRef.current = true
    setSaving(true)
    setError(null)
    try {
      await window.api.stockCount.finish({
        startedAt: draft.startedAt,
        note: draft.note.trim() || null,
        items
      })
      onFinished()
    } catch (err) {
      setError(toUserMessage(err))
      submittingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="finish-count-title"
      >
        <h2 id="finish-count-title">Finish count</h2>
        <p>{summary}</p>
        {isAnyHeld && (
          <p className="alert alert-warning">Some counted products are in held carts</p>
        )}
        <p className="sale-detail-meta">Stock is adjusted by each difference.</p>

        {error && (
          <p role="alert" className="alert alert-danger">
            {error}
          </p>
        )}

        <div className="modal-actions">
          {/* Focus on Cancel: a scanner's Enter must not save a count that can't be undone. */}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onCancel}
            disabled={saving}
            autoFocus
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleConfirm}
            disabled={saving}
          >
            {saving ? 'Saving…' : 'Finish count'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default StockCountPage
