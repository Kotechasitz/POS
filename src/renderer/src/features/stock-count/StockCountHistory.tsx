import { useEffect, useState } from 'react'
import type { StockCountItemRecord, StockCountSummary } from '../../../../shared/stockCount'
import { formatDateTime } from '../../lib/formatDate'
import { toUserMessage } from '../../lib/ipcError'
import { formatPieces } from '../../lib/formatPieces'
import { formatDifference } from './stockCountDraft'

export interface StockCountHistoryProps {
  // Bumped by the page after a count is saved, so the list loads again.
  reloadKey: number
}

type ListResult =
  { status: 'loaded'; counts: StockCountSummary[] } | { status: 'error'; message: string }

// Tagged with its count, so a slow answer for an earlier click is never shown under a later one.
type ItemsResult =
  | { countId: string; status: 'loaded'; items: StockCountItemRecord[] }
  | { countId: string; status: 'error'; message: string }

function StockCountHistory({ reloadKey }: StockCountHistoryProps): React.JSX.Element {
  const [result, setResult] = useState<ListResult | null>(null)
  const [selected, setSelected] = useState<StockCountSummary | null>(null)
  const [itemsResult, setItemsResult] = useState<ItemsResult | null>(null)

  useEffect(() => {
    let ignore = false

    async function load(): Promise<void> {
      try {
        const counts = await window.api.stockCount.list()
        if (!ignore) {
          setResult({ status: 'loaded', counts })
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
    // reloadKey isn't read in the body: bumping it is how the page reloads the list.
  }, [reloadKey])

  const selectedId = selected?.id ?? null

  useEffect(() => {
    if (selectedId === null) {
      return
    }
    const countId = selectedId
    let ignore = false

    async function load(): Promise<void> {
      try {
        const items = await window.api.stockCount.items(countId)
        if (!ignore) {
          setItemsResult({ countId, status: 'loaded', items })
        }
      } catch (err) {
        if (!ignore) {
          setItemsResult({ countId, status: 'error', message: toUserMessage(err) })
        }
      }
    }

    void load()
    return () => {
      ignore = true
    }
  }, [selectedId])

  const currentItems = itemsResult?.countId === selectedId ? itemsResult : null

  return (
    <section className="dashboard-panel" aria-labelledby="stock-count-history-title">
      <h2 id="stock-count-history-title">History</h2>

      {result === null ? (
        <div className="loading-row">
          <span className="spinner" aria-hidden="true" />
          Loading…
        </div>
      ) : result.status === 'error' ? (
        <p role="alert" className="alert alert-danger">
          {result.message}
        </p>
      ) : result.counts.length === 0 ? (
        <p className="empty-hint">No counts saved yet.</p>
      ) : (
        <table className="products-table">
          <thead>
            <tr>
              <th>Date &amp; Time</th>
              <th>Products</th>
              <th>Short</th>
              <th>Over</th>
              <th>Note</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {result.counts.map((count) => (
              <tr key={count.id}>
                <td>{formatDateTime(count.createdAt)}</td>
                <td>{`${count.productCount} ${count.productCount === 1 ? 'product' : 'products'}`}</td>
                <td>{`short ${formatPieces(count.shortQuantity)}`}</td>
                <td>{`over ${formatPieces(count.overQuantity)}`}</td>
                <td>{count.note ?? ''}</td>
                <td className="cell-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setSelected(count)}
                    aria-label={`Details for the count of ${formatDateTime(count.createdAt)}`}
                  >
                    Details
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {selected && (
        <section aria-labelledby="stock-count-details-title">
          <h3 id="stock-count-details-title">{`Count of ${formatDateTime(selected.createdAt)}`}</h3>
          {currentItems === null ? (
            <div className="loading-row">
              <span className="spinner" aria-hidden="true" />
              Loading…
            </div>
          ) : currentItems.status === 'error' ? (
            <p role="alert" className="alert alert-danger">
              {currentItems.message}
            </p>
          ) : (
            <table className="products-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="col-stock">In system</th>
                  <th className="col-stock">Counted</th>
                  <th className="col-stock">Difference</th>
                </tr>
              </thead>
              <tbody>
                {currentItems.items.map((item) => (
                  <tr key={item.productId}>
                    <td>{item.productName}</td>
                    <td className="cell-stock">{item.systemQuantity}</td>
                    <td className="cell-stock">{item.countedQuantity}</td>
                    <td className="cell-stock">{formatDifference(item.difference)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </section>
  )
}

export default StockCountHistory
