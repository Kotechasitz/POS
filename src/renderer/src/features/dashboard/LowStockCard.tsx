import { useEffect } from 'react'
import { LOW_STOCK_WINDOWS, type LowStockRow } from '../../../../shared/dashboard'
import { LoadingRow, ErrorNotice } from './DashboardNotices'
import { useLowStockStore } from './useLowStockStore'

function formatReason(row: LowStockRow): string {
  if (row.stock <= 0) {
    return 'Out of stock'
  }
  if (row.daysOfStock === null) {
    return '5 or fewer'
  }
  if (row.daysOfStock === 0) {
    return 'Less than 1 day'
  }
  return row.daysOfStock === 1 ? '~1 day of stock' : `~${row.daysOfStock} days of stock`
}

function LowStockCard(): React.JSX.Element {
  const rows = useLowStockStore((state) => state.rows)
  const loading = useLowStockStore((state) => state.loading)
  const error = useLowStockStore((state) => state.error)
  const warnDays = useLowStockStore((state) => state.warnDays)
  const reload = useLowStockStore((state) => state.reload)
  const setWarnDays = useLowStockStore((state) => state.setWarnDays)

  // The rows may be from before the last sale or stock change made elsewhere.
  useEffect(() => {
    void reload()
  }, [reload])

  return (
    <div className="dashboard-panel dashboard-panel-low">
      <div className="products-header">
        <h2>Low Stock</h2>
        <div className="field">
          <label htmlFor="low-stock-window">Warn within</label>
          <select
            id="low-stock-window"
            value={warnDays}
            onChange={(e) => setWarnDays(Number(e.target.value))}
          >
            {LOW_STOCK_WINDOWS.map((days) => (
              <option key={days} value={days}>
                {`${days} days`}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <LoadingRow label="Loading…" />
      ) : error ? (
        <ErrorNotice message={error} retryLabel="Retry Low Stock" onRetry={() => void reload()} />
      ) : rows.length === 0 ? (
        <p className="empty-hint">Nothing low on stock</p>
      ) : (
        <ul className="low-stock-list">
          {rows.map((row) => (
            <li key={row.productId}>
              <span className="low-stock-item">
                <span>{row.name}</span>
                <span className="low-stock-reason">{formatReason(row)}</span>
                {row.repackFrom && (
                  <span className="low-stock-reason">{`Repack from ${row.repackFrom}`}</span>
                )}
              </span>
              <span className="badge badge-inactive">{`${row.stock} left`}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default LowStockCard
