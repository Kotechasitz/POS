import { useEffect, useState } from 'react'
import { Money } from '../../../../shared/money'
import type {
  ExpenseInput,
  ExpenseRecord,
  MonthSummary,
  StockValue
} from '../../../../shared/moneyReport'
import { toLocalDateString } from '../../../../shared/receiving'
import { formatLocalDate } from '../../lib/formatDate'
import { formatPieces } from '../../lib/formatPieces'
import { toUserMessage } from '../../lib/ipcError'
import { ErrorNotice, LoadingRow } from '../dashboard/DashboardNotices'
import DeleteExpenseModal from './DeleteExpenseModal'
import ExpenseModal from './ExpenseModal'

// Tagged with the request that produced it: anything whose key isn't the current one is from an
// earlier month or load and is never shown.
type LoadResult<T> =
  { key: string; status: 'loaded'; data: T } | { key: string; status: 'error'; message: string }

type Dialog =
  | { kind: 'add' }
  | { kind: 'edit'; expense: ExpenseRecord }
  | { kind: 'delete'; expense: ExpenseRecord }
  | null

// Money.fromCents throws on a negative amount, so the sign is written here.
function formatSignedCents(cents: number): string {
  return cents < 0 ? `-${Money.fromCents(-cents).format()}` : Money.fromCents(cents).format()
}

function currentMonthOf(date: Date): string {
  return toLocalDateString(date).slice(0, 7)
}

function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return currentMonthOf(new Date(year, monthNumber - 1 + delta, 1))
}

function monthName(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return new Date(year, monthNumber - 1, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric'
  })
}

interface MoneyLineProps {
  label: string
  value: string
  isTotal?: boolean
}

function MoneyLine({ label, value, isTotal = false }: MoneyLineProps): React.JSX.Element {
  return (
    <div className={`money-line${isTotal ? ' money-line-total' : ''}`}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function MonthFigures({ summary }: { summary: MonthSummary }): React.JSX.Element {
  const totalIn = summary.salesCents - summary.refundCents
  const totalOut = summary.goodsCents + summary.otherExpenseCents
  return (
    <>
      <h2>Money in</h2>
      <dl className="money-lines">
        <MoneyLine label="Sales" value={formatSignedCents(summary.salesCents)} />
        <MoneyLine label="Refunds" value={formatSignedCents(-summary.refundCents)} />
        <MoneyLine label="Total in" value={formatSignedCents(totalIn)} isTotal />
      </dl>

      <h2>Money out</h2>
      <dl className="money-lines">
        <MoneyLine label="Goods received" value={formatSignedCents(summary.goodsCents)} />
      </dl>
      {summary.goodsNoCostQuantity > 0 && (
        <p className="money-note">
          {`+ ${formatPieces(summary.goodsNoCostQuantity)} received without cost`}
        </p>
      )}
      <p className="money-note">Counts stock added with Receive. Opening stock is not counted.</p>
      <dl className="money-lines">
        <MoneyLine label="Other expenses" value={formatSignedCents(summary.otherExpenseCents)} />
        <MoneyLine label="Total out" value={formatSignedCents(totalOut)} isTotal />
      </dl>

      <dl className="money-lines money-result">
        <MoneyLine label="In minus out" value={formatSignedCents(totalIn - totalOut)} isTotal />
      </dl>
    </>
  )
}

function MoneyPage(): React.JSX.Element {
  const [month, setMonth] = useState(() => currentMonthOf(new Date()))
  const [monthLoad, setMonthLoad] = useState(0)
  const [monthResult, setMonthResult] = useState<LoadResult<MonthSummary> | null>(null)
  const [stockLoad, setStockLoad] = useState(0)
  const [stockResult, setStockResult] = useState<LoadResult<StockValue> | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)

  const currentMonth = currentMonthOf(new Date())
  const monthKey = `${month}#${monthLoad}`
  const stockKey = String(stockLoad)

  useEffect(() => {
    let ignore = false
    void window.api.money.month(month).then(
      (data) => {
        if (!ignore) {
          setMonthResult({ key: monthKey, status: 'loaded', data })
        }
      },
      (err: unknown) => {
        if (!ignore) {
          setMonthResult({ key: monthKey, status: 'error', message: toUserMessage(err) })
        }
      }
    )
    return () => {
      ignore = true
    }
  }, [month, monthKey])

  useEffect(() => {
    let ignore = false
    void window.api.money.stockValue().then(
      (data) => {
        if (!ignore) {
          setStockResult({ key: stockKey, status: 'loaded', data })
        }
      },
      (err: unknown) => {
        if (!ignore) {
          setStockResult({ key: stockKey, status: 'error', message: toUserMessage(err) })
        }
      }
    )
    return () => {
      ignore = true
    }
  }, [stockKey])

  const monthState = monthResult?.key === monthKey ? monthResult : null
  const stockState = stockResult?.key === stockKey ? stockResult : null

  function reloadMonth(): void {
    setMonthLoad((load) => load + 1)
  }

  async function handleSave(input: ExpenseInput): Promise<void> {
    if (dialog?.kind === 'edit') {
      await window.api.money.updateExpense(dialog.expense.id, input)
    } else {
      await window.api.money.addExpense(input)
    }
    setMonth(input.expenseDate.slice(0, 7))
    reloadMonth()
  }

  async function handleDelete(expense: ExpenseRecord): Promise<void> {
    try {
      await window.api.money.deleteExpense(expense.id)
    } finally {
      // Also after a failure: the expense may already be gone.
      reloadMonth()
    }
  }

  return (
    <div className="products-page">
      <div className="products-header">
        <h1>Money</h1>
      </div>

      <section className="dashboard-panel">
        {stockState === null ? (
          <LoadingRow label="Loading stock value…" />
        ) : stockState.status === 'error' ? (
          <ErrorNotice
            message={stockState.message}
            retryLabel="Retry stock value"
            onRetry={() => setStockLoad((load) => load + 1)}
          />
        ) : (
          <>
            <dl className="money-lines">
              <MoneyLine
                label="Stock value now"
                value={formatSignedCents(stockState.data.valueCents)}
                isTotal
              />
            </dl>
            <p className="money-note">
              {stockState.data.unknownCostQuantity > 0 && (
                <>
                  <span>{`+ ${formatPieces(stockState.data.unknownCostQuantity)} cost unknown`}</span>
                  {' · '}
                </>
              )}
              <span>Estimated, assuming older stock sells first.</span>
            </p>
          </>
        )}
      </section>

      <section className="dashboard-panel">
        <div className="money-month-nav">
          <span className="money-month-caption">Month</span>
          <button
            type="button"
            className="btn btn-secondary btn-icon"
            aria-label="Previous month"
            onClick={() => setMonth((current) => shiftMonth(current, -1))}
          >
            ‹
          </button>
          <span className="money-month-name" aria-live="polite">
            {monthName(month)}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-icon"
            aria-label="Next month"
            onClick={() => setMonth((current) => shiftMonth(current, 1))}
            disabled={month >= currentMonth}
          >
            ›
          </button>
        </div>
        {monthState === null ? (
          <LoadingRow label="Loading month…" />
        ) : monthState.status === 'error' ? (
          <ErrorNotice
            message={monthState.message}
            retryLabel="Retry month"
            onRetry={reloadMonth}
          />
        ) : (
          <MonthFigures summary={monthState.data} />
        )}
      </section>

      <section className="dashboard-panel">
        <div className="money-expenses-header">
          <h2>Expenses</h2>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setDialog({ kind: 'add' })}
          >
            Add expense
          </button>
        </div>
        {monthState?.status === 'loaded' &&
          (monthState.data.expenses.length === 0 ? (
            <p className="empty-hint">No expenses this month</p>
          ) : (
            <table className="products-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Category</th>
                  <th>Note</th>
                  <th className="col-price">Amount</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {monthState.data.expenses.map((expense) => {
                  const date = formatLocalDate(expense.expenseDate)
                  return (
                    <tr key={expense.id}>
                      <td>{date}</td>
                      <td>{expense.category}</td>
                      <td>{expense.note ?? '—'}</td>
                      <td className="cell-price">
                        {Money.fromCents(expense.amountCents).format()}
                      </td>
                      <td className="cell-actions">
                        <button
                          type="button"
                          className="btn btn-secondary"
                          aria-label={`Edit ${expense.category} ${date}`}
                          onClick={() => setDialog({ kind: 'edit', expense })}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger-text"
                          aria-label={`Delete ${expense.category} ${date}`}
                          onClick={() => setDialog({ kind: 'delete', expense })}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ))}
      </section>

      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && (
        <ExpenseModal
          expense={dialog.kind === 'edit' ? dialog.expense : null}
          onSave={handleSave}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteExpenseModal
          expense={dialog.expense}
          onDelete={() => handleDelete(dialog.expense)}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}

export default MoneyPage
