import { useDashboard } from './useDashboard'
import BarChart from './BarChart'
import DonutChart from './DonutChart'
import ExpiringSoonCard from './ExpiringSoonCard'
import LowStockCard from './LowStockCard'
import { LoadingRow, ErrorNotice } from './DashboardNotices'
import { useLowStockStore } from './useLowStockStore'
import { Money } from '../../../../shared/money'
import { formatPieces } from '../../lib/formatPieces'
import type { DashboardPeriod, DashboardStats, PeriodStats } from '../../../../shared/dashboard'

interface StatCardProps {
  label: string
  value: string
  current: number
  previous: number
}

function formatGrowth(current: number, previous: number): { text: string; className: string } {
  if (previous === 0) {
    return { text: '—', className: 'stat-growth-neutral' }
  }
  const percent = Math.round(((current - previous) / previous) * 100)
  if (percent > 0) {
    return { text: `+${percent}%`, className: 'stat-growth-positive' }
  }
  if (percent < 0) {
    return { text: `${percent}%`, className: 'stat-growth-negative' }
  }
  return { text: '0%', className: 'stat-growth-neutral' }
}

function StatCard({ label, value, current, previous }: StatCardProps): React.JSX.Element {
  const growth = formatGrowth(current, previous)
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      <span className={`stat-growth ${growth.className}`}>{growth.text} vs previous period</span>
    </div>
  )
}

// No growth line: refunds are counted by the day they were given and have no previous-period figure.
function RefundsCard({ refunds }: { refunds: DashboardStats['refunds'] }): React.JSX.Element {
  return (
    <div className="stat-card">
      <span className="stat-label">Refunds</span>
      <span className="stat-value">{Money.fromCents(refunds.refundCents).format()}</span>
      <span className="stat-growth stat-growth-neutral">
        {`${refunds.returnCount} ${refunds.returnCount === 1 ? 'return' : 'returns'}`}
      </span>
    </div>
  )
}

// No growth line either: written off by the day it happened, current period only.
function WriteOffsCard({
  writeOffs
}: {
  writeOffs: DashboardStats['writeOffs']
}): React.JSX.Element {
  return (
    <div className="stat-card">
      <span className="stat-label">Write-offs</span>
      <span className="stat-value">{formatPieces(writeOffs.quantity)}</span>
      <span className="stat-growth stat-growth-neutral">
        {Money.fromCents(writeOffs.valueCents).format()}
      </span>
      {writeOffs.unknownCostQuantity > 0 && (
        <span className="stat-growth stat-growth-neutral">
          {`+ ${formatPieces(writeOffs.unknownCostQuantity)} cost unknown`}
        </span>
      )}
    </div>
  )
}

// One definition of the four cards, mapped over rather than hand-copied —
// adding a fifth stat means adding one entry here, not a fifth JSX block
// that could drift from the others (e.g. a pasted card left pointing at
// the wrong PeriodStats field).
const STAT_CARD_CONFIG: {
  key: string
  label: string
  field: keyof PeriodStats
  format: (value: number) => string
}[] = [
  {
    key: 'sales',
    label: 'Total Sales',
    field: 'salesCents',
    format: (value) => Money.fromCents(value).format()
  },
  { key: 'orders', label: 'Total Orders', field: 'orderCount', format: (value) => String(value) },
  {
    key: 'avgOrder',
    label: 'Avg Order Value',
    field: 'avgOrderValueCents',
    format: (value) => Money.fromCents(value).format()
  },
  { key: 'units', label: 'Units Sold', field: 'unitsSold', format: (value) => String(value) }
]

function DashboardPage(): React.JSX.Element {
  const {
    period,
    setPeriod,
    stats,
    statsPeriod,
    chartData,
    paymentBreakdown,
    topProducts,
    periodLoading,
    periodError,
    retryPeriod
  } = useDashboard()
  const reloadLowStock = useLowStockStore((state) => state.reload)

  // Write-offs are part of the period stats and lower the stock, so both reload.
  function handleWrittenOff(): void {
    retryPeriod()
    void reloadLowStock()
  }

  // `stats` may still hold a PREVIOUS period's data if the fetch for the
  // currently-selected `period` hasn't landed yet or just failed — only
  // trust it once `statsPeriod` actually matches `period`.
  const periodContentReady = stats !== null && statsPeriod === period

  // One rule for the stats, chart and payment regions. Loading and error
  // come first because `periodContentReady` can still be true for an
  // earlier snapshot of the same period (e.g. switching back after a failed
  // switch), and those numbers must not look current. Only the first region
  // announces the error (role="alert") and offers Retry, so a screen reader
  // hears it once; the others repeat it as plain text.
  function renderPeriodRegion(
    loadingLabel: string,
    renderContent: () => React.ReactNode,
    announceError = false
  ): React.ReactNode {
    if (periodLoading) {
      return <LoadingRow label={loadingLabel} />
    }
    if (periodError) {
      return announceError ? (
        <ErrorNotice
          message={periodError}
          retryLabel="Retry sales data for this period"
          onRetry={retryPeriod}
        />
      ) : (
        <p className="alert alert-danger alert-inline">{periodError}</p>
      )
    }
    return periodContentReady ? renderContent() : null
  }

  return (
    <div className="products-page">
      <div className="products-header">
        <h1>Dashboard</h1>
        <div className="field">
          <label htmlFor="dashboard-period">Period</label>
          <select
            id="dashboard-period"
            value={period}
            onChange={(e) => setPeriod(e.target.value as DashboardPeriod)}
          >
            <option value="today">Today</option>
            <option value="7days">Last 7 Days</option>
          </select>
        </div>
      </div>

      <div className="dashboard-stats">
        {renderPeriodRegion(
          'Loading stats…',
          () =>
            stats && (
              <>
                {STAT_CARD_CONFIG.map((card) => (
                  <StatCard
                    key={card.key}
                    label={card.label}
                    value={card.format(stats.current[card.field])}
                    current={stats.current[card.field]}
                    previous={stats.previous[card.field]}
                  />
                ))}
                <RefundsCard refunds={stats.refunds} />
                <WriteOffsCard writeOffs={stats.writeOffs} />
              </>
            ),
          true
        )}
      </div>

      <div className="dashboard-panels">
        <div className="dashboard-panel dashboard-panel-chart">
          <h2>{period === 'today' ? 'Today by Hour' : 'Last 7 Days'}</h2>
          {renderPeriodRegion('Loading chart…', () => (
            <BarChart
              data={chartData}
              ariaLabel={period === 'today' ? 'Sales by hour, today' : 'Sales for the last 7 days'}
            />
          ))}
        </div>

        <div className="dashboard-panel dashboard-panel-donut">
          <h2>Sales by Payment Method</h2>
          {renderPeriodRegion('Loading…', () => (
            <DonutChart data={paymentBreakdown} />
          ))}
        </div>

        <div className="dashboard-panel dashboard-panel-top">
          <h2>Top Products</h2>
          {topProducts.loading ? (
            <LoadingRow label="Loading…" />
          ) : topProducts.error ? (
            <ErrorNotice
              message={topProducts.error}
              retryLabel="Retry Top Products"
              onRetry={topProducts.retry}
            />
          ) : topProducts.data.length === 0 ? (
            <p className="empty-hint">No sales yet</p>
          ) : (
            <ol className="top-products-list">
              {topProducts.data.map((product, index) => (
                <li key={product.productId}>
                  <span>
                    {index + 1}. {product.productName}
                  </span>
                  <span>
                    {product.totalQuantity} sold ·{' '}
                    {Money.fromCents(product.totalRevenueCents).format()}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <LowStockCard />

        <ExpiringSoonCard onWrittenOff={handleWrittenOff} />
      </div>
    </div>
  )
}

export default DashboardPage
