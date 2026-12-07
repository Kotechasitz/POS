import { useEffect, useState } from 'react'
import { EXPIRY_WINDOWS, type ExpiringStockRow } from '../../../../shared/receiving'
import { toUserMessage } from '../../lib/ipcError'

// Kept on this machine only (not in the database, so not in a backup).
const WINDOW_STORAGE_KEY = 'pos.expiryWindowDays'
const DEFAULT_WINDOW_DAYS = 30

type ExpiringResult =
  | { windowDays: number; status: 'loaded'; rows: ExpiringStockRow[] }
  | { windowDays: number; status: 'error'; message: string }

function readWindowDays(): number {
  const stored = Number(localStorage.getItem(WINDOW_STORAGE_KEY))
  return EXPIRY_WINDOWS.some((days) => days === stored) ? stored : DEFAULT_WINDOW_DAYS
}

function formatDaysLeft(daysLeft: number): string {
  if (daysLeft < 0) {
    return 'Expired'
  }
  if (daysLeft === 0) {
    return 'Today'
  }
  return daysLeft === 1 ? 'in 1 day' : `in ${daysLeft} days`
}

function ExpiringSoonCard(): React.JSX.Element {
  const [windowDays, setWindowDays] = useState(readWindowDays)
  const [result, setResult] = useState<ExpiringResult | null>(null)

  useEffect(() => {
    let ignore = false

    async function load(): Promise<void> {
      try {
        const rows = await window.api.receiving.expiring(windowDays)
        if (!ignore) {
          setResult({ windowDays, status: 'loaded', rows })
        }
      } catch (err) {
        if (!ignore) {
          setResult({ windowDays, status: 'error', message: toUserMessage(err) })
        }
      }
    }

    void load()
    return () => {
      ignore = true
    }
  }, [windowDays])

  function handleWindowChange(value: string): void {
    const days = Number(value)
    setWindowDays(days)
    localStorage.setItem(WINDOW_STORAGE_KEY, String(days))
  }

  // A result for another window is stale while the new one loads.
  const current = result?.windowDays === windowDays ? result : null

  return (
    <div className="dashboard-panel dashboard-panel-expiring">
      <div className="products-header">
        <h2>Expiring soon</h2>
        <div className="field">
          <label htmlFor="expiry-window">Show next</label>
          <select
            id="expiry-window"
            value={windowDays}
            onChange={(e) => handleWindowChange(e.target.value)}
          >
            {EXPIRY_WINDOWS.map((days) => (
              <option key={days} value={days}>
                {`${days} days`}
              </option>
            ))}
          </select>
        </div>
      </div>

      {current === null ? (
        <div className="loading-row">
          <span className="spinner" aria-hidden="true" />
          Loading…
        </div>
      ) : current.status === 'error' ? (
        <p role="alert" className="alert alert-danger alert-inline">
          {current.message}
        </p>
      ) : current.rows.length === 0 ? (
        <p className="empty-hint">{`Nothing expiring in the next ${windowDays} days.`}</p>
      ) : (
        <>
          <table className="products-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Lot</th>
                <th>Expires</th>
                <th className="col-stock">Remaining</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {current.rows.map((row) => (
                <tr key={row.receiptId}>
                  <td>{row.productName}</td>
                  <td>{row.lotNumber ?? '—'}</td>
                  <td>{row.expiryDate}</td>
                  <td className="cell-stock">{row.remaining}</td>
                  <td className={row.daysLeft < 0 ? 'expiry-status-expired' : undefined}>
                    {formatDaysLeft(row.daysLeft)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="sale-detail-meta">
            Remaining is estimated, assuming older stock sells first.
          </p>
        </>
      )}
    </div>
  )
}

export default ExpiringSoonCard
