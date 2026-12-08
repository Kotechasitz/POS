import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DashboardPage from './DashboardPage'
import type {
  DashboardStats,
  ChartBucket,
  PaymentMethodBreakdown,
  TopProduct,
  LowStockRow
} from '../../../../shared/dashboard'
import { useLowStockStore } from './useLowStockStore'

const todayStats: DashboardStats = {
  current: { salesCents: 4000, orderCount: 2, unitsSold: 5, avgOrderValueCents: 2000 },
  previous: { salesCents: 2000, orderCount: 1, unitsSold: 2, avgOrderValueCents: 2000 },
  refunds: { refundCents: 1234, returnCount: 2 },
  writeOffs: { quantity: 0, valueCents: 0, unknownCostQuantity: 0 }
}
const sevenDayStats: DashboardStats = {
  current: { salesCents: 9000, orderCount: 5, unitsSold: 12, avgOrderValueCents: 1800 },
  previous: { salesCents: 8000, orderCount: 4, unitsSold: 10, avgOrderValueCents: 2000 },
  refunds: { refundCents: 550, returnCount: 1 },
  writeOffs: { quantity: 0, valueCents: 0, unknownCostQuantity: 0 }
}
const hourlyChart: ChartBucket[] = [{ label: '9 AM', totalCents: 4000 }]
const sevenDayChart: ChartBucket[] = [{ label: 'Mon', totalCents: 9000 }]
const paymentBreakdown: PaymentMethodBreakdown[] = [
  { paymentMethod: 'CASH', totalCents: 4000, count: 2 }
]
const topProducts: TopProduct[] = [
  { productId: '1', productName: 'Coke', totalQuantity: 5, totalRevenueCents: 10000 }
]
const lowStock: LowStockRow[] = [
  { productId: '1', name: 'Water', stock: 1, daysOfStock: null, repackFrom: null }
]

function refundCardOf(): HTMLElement {
  return screen.getByText('Refunds').closest('.stat-card') as HTMLElement
}

function panel(heading: string): HTMLElement {
  return screen.getByRole('heading', { name: heading }).closest('.dashboard-panel') as HTMLElement
}

describe('DashboardPage', () => {
  beforeEach(() => {
    useLowStockStore.setState(useLowStockStore.getInitialState(), true)
    window.api = {
      dbHealth: vi.fn(),
      products: { list: vi.fn(), create: vi.fn(), update: vi.fn(), getByBarcode: vi.fn() },
      sales: { complete: vi.fn() },
      dashboard: {
        stats: vi
          .fn()
          .mockImplementation((period: string) =>
            Promise.resolve(period === 'today' ? todayStats : sevenDayStats)
          ),
        chartData: vi
          .fn()
          .mockImplementation((period: string) =>
            Promise.resolve(period === 'today' ? hourlyChart : sevenDayChart)
          ),
        paymentBreakdown: vi.fn().mockResolvedValue(paymentBreakdown),
        topProducts: vi.fn().mockResolvedValue(topProducts),
        lowStock: vi.fn().mockResolvedValue(lowStock)
      },
      receiving: { expiring: vi.fn().mockResolvedValue([]) },
      salesHistory: { list: vi.fn(), detail: vi.fn(), void: vi.fn(), exportCsv: vi.fn() }
    } as unknown as Window['api']
    localStorage.clear()
  })

  it('shows the Expiring soon card under the other panels, loaded for the default 30 days', async () => {
    ;(window.api.receiving.expiring as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        receiptId: 'r1',
        productId: '2',
        productName: 'Cat Food 1kg',
        lotNumber: 'L-7',
        expiryDate: '2026-12-01',
        remaining: 3,
        daysLeft: -6
      }
    ])
    render(<DashboardPage />)

    const card = panel('Expiring soon')
    expect(await within(card).findByRole('cell', { name: 'Cat Food 1kg' })).toBeInTheDocument()
    expect(within(card).getByRole('cell', { name: 'Expired' })).toBeInTheDocument()
    expect(window.api.receiving.expiring).toHaveBeenCalledWith(30)
    expect(card.previousElementSibling).toBe(panel('Low Stock'))
  })

  it('renders all four stat cards, formatted as money where applicable, with a growth indicator', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())

    const salesCard = screen.getByText('Total Sales').closest('.stat-card') as HTMLElement
    expect(within(salesCard).getByText('฿40.00')).toBeInTheDocument()
    // current 4000 vs previous 2000 -> +100%
    expect(within(salesCard).getByText('+100% vs previous period')).toBeInTheDocument()

    const ordersCard = screen.getByText('Total Orders').closest('.stat-card') as HTMLElement
    expect(within(ordersCard).getByText('2')).toBeInTheDocument()

    const avgCard = screen.getByText('Avg Order Value').closest('.stat-card') as HTMLElement
    expect(within(avgCard).getByText('฿20.00')).toBeInTheDocument()

    const unitsCard = screen.getByText('Units Sold').closest('.stat-card') as HTMLElement
    expect(within(unitsCard).getByText('5')).toBeInTheDocument()
  })

  it('shows a Refunds card with the amount and the number of returns, without a growth line', async () => {
    render(<DashboardPage />)
    const refundsCard = (await screen.findByText('Refunds')).closest('.stat-card') as HTMLElement

    expect(within(refundsCard).getByText('฿12.34')).toBeInTheDocument()
    expect(within(refundsCard).getByText('2 returns')).toBeInTheDocument()
    expect(within(refundsCard).queryByText(/vs previous period/)).not.toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText('Period'), '7days')

    await waitFor(() => expect(within(refundCardOf()).getByText('฿5.50')).toBeInTheDocument())
    expect(within(refundCardOf()).getByText('1 return')).toBeInTheDocument()
  })

  it('shows the Refunds card as ฿0.00 and 0 returns when nothing was returned', async () => {
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...todayStats,
      refunds: { refundCents: 0, returnCount: 0 }
    })
    render(<DashboardPage />)

    await screen.findByText('Refunds')
    expect(within(refundCardOf()).getByText('฿0.00')).toBeInTheDocument()
    expect(within(refundCardOf()).getByText('0 returns')).toBeInTheDocument()
  })

  it('hides the Refunds card with the other stat cards while the period fails to load', async () => {
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'))
    render(<DashboardPage />)

    await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent('boom'))
    expect(screen.queryByText('Refunds')).not.toBeInTheDocument()
  })

  describe('Write-offs card', () => {
    function writeOffsCardOf(): HTMLElement {
      return screen.getByText('Write-offs').closest('.stat-card') as HTMLElement
    }

    it('shows the pieces written off, their value at cost and the pieces of unknown cost, without a growth line', async () => {
      ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...todayStats,
        writeOffs: { quantity: 5, valueCents: 16000, unknownCostQuantity: 3 }
      })
      render(<DashboardPage />)
      await screen.findByText('Write-offs')

      expect(within(writeOffsCardOf()).getByText('5 pcs')).toBeInTheDocument()
      expect(within(writeOffsCardOf()).getByText('฿160.00')).toBeInTheDocument()
      expect(within(writeOffsCardOf()).getByText('+ 3 pcs cost unknown')).toBeInTheDocument()
      expect(within(writeOffsCardOf()).queryByText(/vs previous period/)).not.toBeInTheDocument()
    })

    it('leaves out the unknown-cost line when every piece has a cost', async () => {
      ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...todayStats,
        writeOffs: { quantity: 1, valueCents: 8000, unknownCostQuantity: 0 }
      })
      render(<DashboardPage />)
      await screen.findByText('Write-offs')

      expect(within(writeOffsCardOf()).getByText('1 pc')).toBeInTheDocument()
      expect(within(writeOffsCardOf()).getByText('฿80.00')).toBeInTheDocument()
      expect(within(writeOffsCardOf()).queryByText(/cost unknown/)).not.toBeInTheDocument()
    })

    it('hides with the other stat cards while the period loads or fails', async () => {
      ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'))
      render(<DashboardPage />)

      expect(screen.getByText('Loading stats…')).toBeInTheDocument()
      expect(screen.queryByText('Write-offs')).not.toBeInTheDocument()
      await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent('boom'))
      expect(screen.queryByText('Write-offs')).not.toBeInTheDocument()
    })

    it('reloads with the Expiring soon card and the Low Stock card after a write-off from it', async () => {
      const user = userEvent.setup()
      ;(window.api.dashboard.lowStock as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([])
        .mockResolvedValue([
          { productId: '2', name: 'Cat Food 1kg', stock: 0, daysOfStock: 0, repackFrom: null }
        ])
      const expiringRow = {
        receiptId: 'r1',
        productId: '2',
        productName: 'Cat Food 1kg',
        lotNumber: 'L-7',
        expiryDate: '2026-12-01',
        remaining: 3,
        daysLeft: -6
      }
      ;(window.api.receiving.expiring as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([expiringRow])
        .mockResolvedValue([])
      ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce(todayStats)
        .mockResolvedValue({
          ...todayStats,
          writeOffs: { quantity: 3, valueCents: 0, unknownCostQuantity: 3 }
        })
      window.api.writeOffs = {
        options: vi.fn().mockResolvedValue({
          productName: 'Cat Food 1kg',
          stock: 3,
          lots: [
            {
              receiptId: 'r1',
              lotNumber: 'L-7',
              expiryDate: '2026-12-01',
              receivedAt: '2026-11-01T03:00:00.000Z',
              remaining: 3,
              unitCostCents: null
            }
          ]
        }),
        create: vi.fn().mockResolvedValue({})
      } as unknown as Window['api']['writeOffs']
      render(<DashboardPage />)
      await screen.findByText('Write-offs')
      expect(within(writeOffsCardOf()).getByText('0 pcs')).toBeInTheDocument()
      expect(
        await within(panel('Low Stock')).findByText('Nothing low on stock')
      ).toBeInTheDocument()

      await user.click(
        await screen.findByRole('button', {
          name: 'Write off Cat Food 1kg, lot L-7, expires 2026-12-01'
        })
      )
      const dialog = await screen.findByRole('dialog', {
        name: 'Write off — Cat Food 1kg (in stock 3)'
      })
      await user.click(within(dialog).getByRole('button', { name: 'Write off' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      // The period region shows its loading row while it reloads, so the card is found again.
      await waitFor(() => expect(within(writeOffsCardOf()).getByText('3 pcs')).toBeInTheDocument())
      expect(within(writeOffsCardOf()).getByText('+ 3 pcs cost unknown')).toBeInTheDocument()
      expect(
        await within(panel('Expiring soon')).findByText('Nothing expiring in the next 30 days.')
      ).toBeInTheDocument()
      expect(window.api.dashboard.stats).toHaveBeenCalledTimes(2)
      expect(window.api.receiving.expiring).toHaveBeenCalledTimes(2)
      expect(await within(panel('Low Stock')).findByText('Out of stock')).toBeInTheDocument()
      expect(window.api.dashboard.lowStock).toHaveBeenCalledTimes(2)
    })
  })

  it("shows a neutral '—' growth indicator when the previous period has no data", async () => {
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockResolvedValue({
      current: { salesCents: 5000, orderCount: 1, unitsSold: 1, avgOrderValueCents: 5000 },
      previous: { salesCents: 0, orderCount: 0, unitsSold: 0, avgOrderValueCents: 0 },
      refunds: { refundCents: 0, returnCount: 0 },
      writeOffs: { quantity: 0, valueCents: 0, unknownCostQuantity: 0 }
    })
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())
    const salesCard = screen.getByText('Total Sales').closest('.stat-card') as HTMLElement
    expect(within(salesCard).getByText('— vs previous period')).toBeInTheDocument()
  })

  it('shows a negative growth indicator with a leading minus sign when the previous period was higher', async () => {
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockResolvedValue({
      current: { salesCents: 4000, orderCount: 2, unitsSold: 4, avgOrderValueCents: 2000 },
      previous: { salesCents: 5000, orderCount: 2, unitsSold: 5, avgOrderValueCents: 2500 },
      refunds: { refundCents: 0, returnCount: 0 },
      writeOffs: { quantity: 0, valueCents: 0, unknownCostQuantity: 0 }
    })
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())
    const salesCard = screen.getByText('Total Sales').closest('.stat-card') as HTMLElement
    // current 4000 vs previous 5000 -> -20%
    const growthEl = within(salesCard).getByText('-20% vs previous period')
    expect(growthEl).toBeInTheDocument()
    expect(growthEl).toHaveClass('stat-growth-negative')
  })

  it('defaults to the Today period and switching to 7 Days re-fetches stats, chart, and breakdown', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())
    expect(screen.getByLabelText('Period')).toHaveValue('today')
    expect(screen.getByText('Today by Hour')).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText('Period'), '7days')

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Last 7 Days' })).toBeInTheDocument()
    )
    const salesCard = screen.getByText('Total Sales').closest('.stat-card') as HTMLElement
    // current 9000 vs previous 8000 -> +13%
    await waitFor(() => expect(within(salesCard).getByText('฿90.00')).toBeInTheDocument())
    expect(within(salesCard).getByText('+13% vs previous period')).toBeInTheDocument()
  })

  it('renders the header and period control immediately, even before the very first load resolves', async () => {
    let resolveStats!: (value: DashboardStats) => void
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise<DashboardStats>((resolve) => {
          resolveStats = resolve
        })
    )

    render(<DashboardPage />)

    // No full-page gate at all: the header/select render on the very first
    // paint, with only the stat-card/chart/donut region showing a loading
    // state while the first fetch is in flight.
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(screen.getByLabelText('Period')).toBeInTheDocument()
    expect(screen.getAllByText(/Loading/).length).toBeGreaterThan(0)
    expect(screen.queryByText('Total Sales')).not.toBeInTheDocument()

    await act(async () => {
      resolveStats(todayStats)
    })

    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())
  })

  it('keeps the header, period select, Top Products, and Low Stock untouched while a period switch reloads the stats/chart/donut', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('1. Coke')).toBeInTheDocument())

    let resolveStats!: (value: DashboardStats) => void
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise<DashboardStats>((resolve) => {
          resolveStats = resolve
        })
    )

    await userEvent.selectOptions(screen.getByLabelText('Period'), '7days')

    // The period effect's promise is still pending here — the select the
    // user just used must not have been unmounted out from under them,
    // and the period-INDEPENDENT panels (Top Products/Low Stock) must
    // still show their data, not a spinner, since nothing about them
    // actually needs to reload on a period switch.
    expect(screen.getByLabelText('Period')).toBeInTheDocument()
    expect(screen.getByLabelText('Period')).toHaveValue('7days')
    expect(screen.getByText('1. Coke')).toBeInTheDocument()
    expect(screen.getByText('Water')).toBeInTheDocument()
    // Top products/low stock were fetched exactly once — not re-fetched by
    // the period switch.
    expect(window.api.dashboard.topProducts).toHaveBeenCalledTimes(1)
    expect(window.api.dashboard.lowStock).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveStats(sevenDayStats)
    })

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Last 7 Days' })).toBeInTheDocument()
    )
  })

  it("shows an error in place of the stats/chart/donut region — never the stale prior period's numbers — when a period switch fails, while Top Products/Low Stock stay untouched", async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())
    expect(screen.getByText('฿40.00')).toBeInTheDocument() // today's total, for later comparison

    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:stats': switch failed")
    )

    await userEvent.selectOptions(screen.getByLabelText('Period'), '7days')

    // Every period-gated region (stat cards, chart, donut) shows the error
    // rather than any of them silently falling back to stale numbers, but
    // only one of them is a live alert, so a screen reader hears it once.
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent('switch failed')
    expect(screen.getAllByText('switch failed')).toHaveLength(3)
    // The old "Today" numbers must NOT still be on screen under the new
    // "Last 7 Days" heading/select value — this is the core bug: stale
    // data rendered as if it were the newly-selected period's data.
    expect(screen.queryByText('฿40.00')).not.toBeInTheDocument()
    expect(screen.queryByText('Total Sales')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Period')).toHaveValue('7days')
    // Top Products/Low Stock are unrelated to the failed period fetch and
    // must still be showing their data.
    expect(screen.getByText('1. Coke')).toBeInTheDocument()
    expect(screen.getByText('Water')).toBeInTheDocument()
  })

  it('after a failed switch to 7 Days, switching back to Today and failing again shows the error in all three period regions, not the earlier Today numbers', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('฿40.00')).toBeInTheDocument())

    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:stats': stats down")
    )
    await userEvent.selectOptions(screen.getByLabelText('Period'), '7days')
    await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent('stats down'))

    // A different message, so the Today refetch's own failure can't be
    // confused with the leftover 7 Days error.
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:stats': today down")
    )
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'today')
    await waitFor(() => expect(window.api.dashboard.stats).toHaveBeenCalledTimes(3))

    await waitFor(() => expect(screen.getAllByText('today down')).toHaveLength(3))
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent('today down')
    expect(screen.queryByText(/stats down/)).not.toBeInTheDocument()
    expect(screen.queryByText('฿40.00')).not.toBeInTheDocument()
    expect(screen.queryByText('Total Sales')).not.toBeInTheDocument()
    expect(screen.queryByText('฿40.00 (100%)')).not.toBeInTheDocument()
  })

  it('after a failed switch to 7 Days, switching back to Today shows a loading row while it refetches, not the earlier Today numbers', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('฿40.00')).toBeInTheDocument())

    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:stats': stats down")
    )
    await userEvent.selectOptions(screen.getByLabelText('Period'), '7days')
    await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent('stats down'))

    let resolveToday!: (value: DashboardStats) => void
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise<DashboardStats>((resolve) => {
          resolveToday = resolve
        })
    )
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'today')

    expect(screen.getByText('Loading stats…')).toBeInTheDocument()
    expect(screen.queryByText('฿40.00')).not.toBeInTheDocument()

    await act(async () => {
      resolveToday(todayStats)
    })
    await waitFor(() => expect(screen.getByText('฿40.00')).toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('clicking Retry on a period error re-fetches the period and, on success, shows the data', async () => {
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("Error invoking remote method 'dashboard:stats': stats down")
    )
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent('stats down'))
    await waitFor(() => expect(screen.getByText('1. Coke')).toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'Retry sales data for this period' }))

    await waitFor(() => expect(screen.getByText('฿40.00')).toBeInTheDocument())
    expect(screen.getByText('฿40.00 (100%)')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(window.api.dashboard.stats).toHaveBeenCalledTimes(2)
    expect(window.api.dashboard.topProducts).toHaveBeenCalledTimes(1)
  })

  it('when a period Retry fails again, the new error stays on screen with Retry offered again', async () => {
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'dashboard:stats': first broke")
      )
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'dashboard:stats': second broke")
      )
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent('first broke'))

    await userEvent.click(screen.getByRole('button', { name: 'Retry sales data for this period' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('second broke'))
    expect(screen.queryByText(/first broke/)).not.toBeInTheDocument()
    expect(screen.queryByText('Total Sales')).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Retry sales data for this period' })
    ).toBeInTheDocument()
    expect(window.api.dashboard.stats).toHaveBeenCalledTimes(2)
  })

  it('when every source fails, the period error is announced once and each Retry button has its own accessible name', async () => {
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:stats': stats down")
    )
    ;(window.api.dashboard.topProducts as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:topProducts': top down")
    )
    ;(window.api.dashboard.lowStock as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:lowStock': low down")
    )
    render(<DashboardPage />)

    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(3))
    const alerts = screen.getAllByRole('alert')
    expect(alerts.filter((el) => el.textContent?.includes('stats down'))).toHaveLength(1)
    expect(alerts.filter((el) => el.textContent?.includes('top down'))).toHaveLength(1)
    expect(alerts.filter((el) => el.textContent?.includes('low down'))).toHaveLength(1)

    const retryNames = screen
      .getAllByRole('button', { name: /^Retry/ })
      .map((button) => button.getAttribute('aria-label'))
    expect(retryNames).toEqual([
      'Retry sales data for this period',
      'Retry Top Products',
      'Retry Low Stock'
    ])
  })

  it('a static-effect failure on first load does not hide already-loaded period stats, and vice versa', async () => {
    ;(window.api.dashboard.topProducts as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:topProducts': static broke")
    )
    render(<DashboardPage />)

    // The period-scoped stats load fine and must be visible even though
    // the static (topProducts/lowStock) source failed.
    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())
    expect(screen.getByText('฿40.00')).toBeInTheDocument()
    // The static failure surfaces in its own region, not swallowed.
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
    const staticAlert = screen
      .getAllByRole('alert')
      .find((el) => el.textContent?.includes('static broke'))
    expect(staticAlert).toBeTruthy()
  })

  it('when only Top Products fails, Low Stock still shows its data with no error or Retry', async () => {
    ;(window.api.dashboard.topProducts as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:topProducts': static broke")
    )
    render(<DashboardPage />)

    await waitFor(() =>
      expect(within(panel('Top Products')).getByRole('alert')).toHaveTextContent('static broke')
    )
    await waitFor(() => expect(within(panel('Low Stock')).getByText('Water')).toBeInTheDocument())
    expect(within(panel('Low Stock')).queryByRole('alert')).not.toBeInTheDocument()
    expect(within(panel('Low Stock')).queryByRole('button')).toBeNull()
  })

  it('clicking Retry on the Top Products error re-fetches only Top Products and, on success, replaces the error with the real data', async () => {
    ;(window.api.dashboard.topProducts as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("Error invoking remote method 'dashboard:topProducts': static broke")
    )
    render(<DashboardPage />)

    await waitFor(() => expect(screen.getAllByText(/static broke/).length).toBeGreaterThan(0))
    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())
    expect(screen.queryByText('1. Coke')).not.toBeInTheDocument()

    // Only the failed panel offers a Retry.
    expect(screen.getAllByRole('button', { name: /^Retry/ })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Retry Top Products' }))

    await waitFor(() => expect(screen.getByText('1. Coke')).toBeInTheDocument())
    expect(screen.queryAllByText(/static broke/)).toHaveLength(0)
    expect(screen.getByText('Water')).toBeInTheDocument()
    expect(window.api.dashboard.topProducts).toHaveBeenCalledTimes(2)
    // The other static source and the period sources aren't refetched.
    expect(window.api.dashboard.lowStock).toHaveBeenCalledTimes(1)
    expect(window.api.dashboard.stats).toHaveBeenCalledTimes(1)
    expect(window.api.dashboard.chartData).toHaveBeenCalledTimes(1)
    expect(window.api.dashboard.paymentBreakdown).toHaveBeenCalledTimes(1)
  })

  it('when a static Retry fails again, the panel shows the new error and offers Retry again', async () => {
    ;(window.api.dashboard.lowStock as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'dashboard:lowStock': first broke")
      )
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'dashboard:lowStock': second broke")
      )
    render(<DashboardPage />)

    await waitFor(() =>
      expect(within(panel('Low Stock')).getByRole('alert')).toHaveTextContent('first broke')
    )
    await userEvent.click(screen.getByRole('button', { name: 'Retry Low Stock' }))

    await waitFor(() =>
      expect(within(panel('Low Stock')).getByRole('alert')).toHaveTextContent('second broke')
    )
    expect(
      within(panel('Low Stock')).getByRole('button', { name: 'Retry Low Stock' })
    ).toBeInTheDocument()
    expect(within(panel('Low Stock')).queryByText(/Loading/)).not.toBeInTheDocument()
    expect(window.api.dashboard.lowStock).toHaveBeenCalledTimes(2)
    // Top Products was never affected.
    expect(within(panel('Top Products')).getByText('1. Coke')).toBeInTheDocument()
  })

  it('renders the payment method donut chart', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Sales by Payment Method')).toBeInTheDocument())
    expect(screen.getByText('฿40.00 (100%)')).toBeInTheDocument()
  })

  it('renders the top products list', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('1. Coke')).toBeInTheDocument())
    expect(screen.getByText('5 sold · ฿100.00')).toBeInTheDocument()
  })

  it('renders the low stock list', async () => {
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())
    expect(screen.getByText('1 left')).toBeInTheDocument()
    expect(within(panel('Low Stock')).getByText('5 or fewer')).toBeInTheDocument()
    expect(window.api.dashboard.lowStock).toHaveBeenCalledWith(7)
  })

  it('shows an empty hint when there are no top products yet', async () => {
    ;(window.api.dashboard.topProducts as ReturnType<typeof vi.fn>).mockResolvedValue([])
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getAllByText('No sales yet').length).toBeGreaterThan(0))
  })

  it('shows an error message in the stats region when the period-scoped load fails', async () => {
    ;(window.api.dashboard.stats as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'))
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent('boom'))
  })
})
