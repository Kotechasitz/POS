import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useDashboard } from './useDashboard'
import type {
  DashboardStats,
  ChartBucket,
  PaymentMethodBreakdown,
  TopProduct
} from '../../../../shared/dashboard'
import type { ProductRecord } from '../../../../shared/product'

const todayStats: DashboardStats = {
  current: { salesCents: 4000, orderCount: 2, unitsSold: 5, avgOrderValueCents: 2000 },
  previous: { salesCents: 2000, orderCount: 1, unitsSold: 2, avgOrderValueCents: 2000 },
  refunds: { refundCents: 0, returnCount: 0 },
  writeOffs: { quantity: 0, valueCents: 0, unknownCostQuantity: 0 }
}
const sevenDayStats: DashboardStats = {
  current: { salesCents: 9000, orderCount: 5, unitsSold: 12, avgOrderValueCents: 1800 },
  previous: { salesCents: 8000, orderCount: 4, unitsSold: 10, avgOrderValueCents: 2000 },
  refunds: { refundCents: 0, returnCount: 0 },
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
const lowStock: ProductRecord[] = [
  {
    id: '1',
    barcode: '111',
    name: 'Coke',
    priceCents: 2000,
    stock: 1,
    isActive: true,
    categoryId: null,
    imagePath: null,
    createdAt: '',
    updatedAt: ''
  }
]

function mockOf(fn: unknown): ReturnType<typeof vi.fn> {
  return fn as ReturnType<typeof vi.fn>
}

describe('useDashboard', () => {
  beforeEach(() => {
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
      salesHistory: { list: vi.fn(), detail: vi.fn(), void: vi.fn(), exportCsv: vi.fn() }
    } as unknown as Window['api']
  })

  it("defaults to period 'today' and loads all five data sources", async () => {
    const { result } = renderHook(() => useDashboard())
    expect(result.current.periodLoading).toBe(true)
    expect(result.current.topProducts.loading).toBe(true)
    expect(result.current.lowStock.loading).toBe(true)
    expect(result.current.period).toBe('today')

    await waitFor(() => expect(result.current.periodLoading).toBe(false))
    await waitFor(() => expect(result.current.topProducts.loading).toBe(false))
    await waitFor(() => expect(result.current.lowStock.loading).toBe(false))
    expect(result.current.stats).toEqual(todayStats)
    expect(result.current.statsPeriod).toBe('today')
    expect(result.current.chartData).toEqual(hourlyChart)
    expect(result.current.paymentBreakdown).toEqual(paymentBreakdown)
    expect(result.current.topProducts.data).toEqual(topProducts)
    expect(result.current.lowStock.data).toEqual(lowStock)
    expect(result.current.periodError).toBeNull()
    expect(result.current.topProducts.error).toBeNull()
    expect(result.current.lowStock.error).toBeNull()
    // Called with the period AND a shared referenceDateIso string, so all
    // three period-scoped calls agree on "now".
    expect(window.api.dashboard.stats).toHaveBeenCalledWith('today', expect.any(String))
    expect(window.api.dashboard.chartData).toHaveBeenCalledWith('today', expect.any(String))
    expect(window.api.dashboard.paymentBreakdown).toHaveBeenCalledWith('today', expect.any(String))
    const [statsPeriodArg, statsDateArg] = mockOf(window.api.dashboard.stats).mock.calls[0]
    const [, chartDateArg] = mockOf(window.api.dashboard.chartData).mock.calls[0]
    const [, breakdownDateArg] = mockOf(window.api.dashboard.paymentBreakdown).mock.calls[0]
    expect(statsPeriodArg).toBe('today')
    expect(chartDateArg).toBe(statsDateArg)
    expect(breakdownDateArg).toBe(statsDateArg)
  })

  it('re-fetches stats, chart data, and payment breakdown when the period changes, without re-fetching top products or low stock', async () => {
    const { result } = renderHook(() => useDashboard())
    await waitFor(() => expect(result.current.periodLoading).toBe(false))

    act(() => {
      result.current.setPeriod('7days')
    })
    await waitFor(() => expect(result.current.stats).toEqual(sevenDayStats))

    expect(result.current.period).toBe('7days')
    expect(result.current.statsPeriod).toBe('7days')
    expect(result.current.chartData).toEqual(sevenDayChart)
    expect(window.api.dashboard.stats).toHaveBeenCalledWith('7days', expect.any(String))
    expect(window.api.dashboard.topProducts).toHaveBeenCalledTimes(1)
    expect(window.api.dashboard.lowStock).toHaveBeenCalledTimes(1)
  })

  it('surfaces a clean period-error message when a period-scoped source fails', async () => {
    mockOf(window.api.dashboard.stats).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:stats': Something broke")
    )
    const { result } = renderHook(() => useDashboard())

    await waitFor(() => expect(result.current.periodLoading).toBe(false))
    expect(result.current.periodError).toBe('Something broke')
  })

  it('does not let a successful period fetch clobber a static-source error', async () => {
    mockOf(window.api.dashboard.topProducts).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:topProducts': Static source broke")
    )
    const { result } = renderHook(() => useDashboard())

    await waitFor(() => expect(result.current.periodLoading).toBe(false))
    await waitFor(() => expect(result.current.topProducts.loading).toBe(false))
    // The period effect (stats/chartData/paymentBreakdown) resolved successfully,
    // but the static source's failure must still be reflected, not silently
    // cleared or masked by the period effect's own success.
    expect(result.current.topProducts.error).toBe('Static source broke')
    expect(result.current.periodError).toBeNull()
    expect(result.current.topProducts.data).toEqual([])
    // The period side's success is untouched by the static side's failure.
    expect(result.current.stats).toEqual(todayStats)
  })

  it('does not let a static-source success clobber a period-effect error, and vice versa (both errors surface independently)', async () => {
    mockOf(window.api.dashboard.stats).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:stats': Period source broke")
    )
    mockOf(window.api.dashboard.topProducts).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:topProducts': Static source broke")
    )
    const { result } = renderHook(() => useDashboard())

    await waitFor(() => expect(result.current.periodLoading).toBe(false))
    await waitFor(() => expect(result.current.topProducts.loading).toBe(false))
    expect(result.current.periodError).toBe('Period source broke')
    expect(result.current.topProducts.error).toBe('Static source broke')
  })

  it('keeps the low-stock data when only top products fails, and vice versa (each static source has its own data and error)', async () => {
    mockOf(window.api.dashboard.topProducts).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:topProducts': top broke")
    )
    const { result } = renderHook(() => useDashboard())

    await waitFor(() => expect(result.current.topProducts.loading).toBe(false))
    await waitFor(() => expect(result.current.lowStock.loading).toBe(false))
    expect(result.current.topProducts.error).toBe('top broke')
    expect(result.current.lowStock.error).toBeNull()
    expect(result.current.lowStock.data).toEqual(lowStock)
  })

  it('keeps the top-products data when only low stock fails', async () => {
    mockOf(window.api.dashboard.lowStock).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:lowStock': low broke")
    )
    const { result } = renderHook(() => useDashboard())

    await waitFor(() => expect(result.current.topProducts.loading).toBe(false))
    await waitFor(() => expect(result.current.lowStock.loading).toBe(false))
    expect(result.current.lowStock.error).toBe('low broke')
    expect(result.current.topProducts.error).toBeNull()
    expect(result.current.topProducts.data).toEqual(topProducts)
  })

  it('does not overwrite stats/chartData/paymentBreakdown/statsPeriod when a period-switch fetch fails, so a consumer can detect the mismatch instead of showing stale data under the new label', async () => {
    const { result } = renderHook(() => useDashboard())
    await waitFor(() => expect(result.current.stats).toEqual(todayStats))
    expect(result.current.statsPeriod).toBe('today')

    mockOf(window.api.dashboard.stats).mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:stats': switch failed")
    )
    act(() => {
      result.current.setPeriod('7days')
    })

    await waitFor(() => expect(result.current.periodError).toBe('switch failed'))
    // `period` has moved on to '7days', but the data/statsPeriod are left
    // exactly as they were — still 'today' — so a consumer comparing
    // statsPeriod to period can tell the data is stale rather than render
    // it under the new "Last 7 Days" heading.
    expect(result.current.period).toBe('7days')
    expect(result.current.statsPeriod).toBe('today')
    expect(result.current.stats).toEqual(todayStats)
  })

  it('topProducts.retry() re-fetches only top products and clears its error on success, leaving low stock and the period data alone', async () => {
    mockOf(window.api.dashboard.topProducts).mockRejectedValueOnce(
      new Error("Error invoking remote method 'dashboard:topProducts': Static source broke")
    )
    const { result } = renderHook(() => useDashboard())

    await waitFor(() => expect(result.current.topProducts.error).toBe('Static source broke'))
    await waitFor(() => expect(result.current.periodLoading).toBe(false))
    await waitFor(() => expect(result.current.lowStock.loading).toBe(false))
    expect(result.current.topProducts.data).toEqual([])

    act(() => {
      result.current.topProducts.retry()
    })

    await waitFor(() => expect(result.current.topProducts.data).toEqual(topProducts))
    expect(result.current.topProducts.error).toBeNull()
    expect(result.current.topProducts.loading).toBe(false)
    // The one-off rejection only fires once (mockRejectedValueOnce) — the
    // retry's second call succeeds against the default mock.
    expect(window.api.dashboard.topProducts).toHaveBeenCalledTimes(2)
    // The source that didn't fail isn't refetched and keeps its data.
    expect(window.api.dashboard.lowStock).toHaveBeenCalledTimes(1)
    expect(result.current.lowStock.data).toEqual(lowStock)
    // Retry doesn't touch the period-scoped sources either.
    expect(window.api.dashboard.stats).toHaveBeenCalledTimes(1)
    expect(window.api.dashboard.chartData).toHaveBeenCalledTimes(1)
    expect(window.api.dashboard.paymentBreakdown).toHaveBeenCalledTimes(1)
    expect(result.current.stats).toEqual(todayStats)
  })

  it('lowStock.retry() re-fetches only low stock', async () => {
    mockOf(window.api.dashboard.lowStock).mockRejectedValueOnce(
      new Error("Error invoking remote method 'dashboard:lowStock': low broke")
    )
    const { result } = renderHook(() => useDashboard())
    await waitFor(() => expect(result.current.lowStock.error).toBe('low broke'))
    await waitFor(() => expect(result.current.topProducts.loading).toBe(false))

    act(() => {
      result.current.lowStock.retry()
    })

    await waitFor(() => expect(result.current.lowStock.data).toEqual(lowStock))
    expect(result.current.lowStock.error).toBeNull()
    expect(window.api.dashboard.lowStock).toHaveBeenCalledTimes(2)
    expect(window.api.dashboard.topProducts).toHaveBeenCalledTimes(1)
    expect(result.current.topProducts.data).toEqual(topProducts)
  })

  it('a retry that fails again sets the new error and returns loading to false', async () => {
    mockOf(window.api.dashboard.topProducts)
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'dashboard:topProducts': first broke")
      )
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'dashboard:topProducts': second broke")
      )
    const { result } = renderHook(() => useDashboard())
    await waitFor(() => expect(result.current.topProducts.error).toBe('first broke'))

    act(() => {
      result.current.topProducts.retry()
    })

    await waitFor(() => expect(result.current.topProducts.error).toBe('second broke'))
    expect(window.api.dashboard.topProducts).toHaveBeenCalledTimes(2)
    expect(result.current.topProducts.loading).toBe(false)
    expect(result.current.topProducts.data).toEqual([])
  })

  it('topProducts.retry() sets its loading flag true for the duration of the retry', async () => {
    const { result } = renderHook(() => useDashboard())
    await waitFor(() => expect(result.current.topProducts.loading).toBe(false))

    let resolveTopProducts!: (value: TopProduct[]) => void
    mockOf(window.api.dashboard.topProducts).mockImplementation(
      () =>
        new Promise<TopProduct[]>((resolve) => {
          resolveTopProducts = resolve
        })
    )

    act(() => {
      result.current.topProducts.retry()
    })
    expect(result.current.topProducts.loading).toBe(true)
    expect(result.current.lowStock.loading).toBe(false)

    await act(async () => {
      resolveTopProducts(topProducts)
    })
    await waitFor(() => expect(result.current.topProducts.loading).toBe(false))
  })

  it('keeps topProducts.loading true until the slower top-products fetch finishes, independently of periodLoading and lowStock.loading', async () => {
    let resolveTopProducts!: (value: TopProduct[]) => void
    mockOf(window.api.dashboard.topProducts).mockImplementation(
      () =>
        new Promise<TopProduct[]>((resolve) => {
          resolveTopProducts = resolve
        })
    )

    const { result } = renderHook(() => useDashboard())

    // The period effect's data lands, but the top-products fetch is still in flight.
    await waitFor(() => expect(result.current.stats).toEqual(todayStats))
    await waitFor(() => expect(result.current.lowStock.loading).toBe(false))
    expect(result.current.periodLoading).toBe(false)
    expect(result.current.topProducts.loading).toBe(true)

    await act(async () => {
      resolveTopProducts(topProducts)
    })

    await waitFor(() => expect(result.current.topProducts.loading).toBe(false))
    expect(result.current.topProducts.data).toEqual(topProducts)
  })

  it('ignores a static response from an effect run that was already cleaned up (StrictMode double mount)', async () => {
    const resolvers: ((value: TopProduct[]) => void)[] = []
    mockOf(window.api.dashboard.topProducts).mockImplementation(
      () =>
        new Promise<TopProduct[]>((resolve) => {
          resolvers.push(resolve)
        })
    )
    const fresh: TopProduct[] = [{ ...topProducts[0], productName: 'Fresh' }]
    const stale: TopProduct[] = [{ ...topProducts[0], productName: 'Stale' }]

    const { result } = renderHook(() => useDashboard(), { reactStrictMode: true })
    // StrictMode mounts, cleans up and re-mounts: the first run is stale.
    expect(resolvers).toHaveLength(2)

    await act(async () => {
      resolvers[1](fresh)
    })
    await act(async () => {
      resolvers[0](stale)
    })

    expect(result.current.topProducts.data).toEqual(fresh)
    expect(result.current.topProducts.loading).toBe(false)
  })

  it('retryPeriod() re-fetches the current period and clears periodError on success', async () => {
    mockOf(window.api.dashboard.stats).mockRejectedValueOnce(
      new Error("Error invoking remote method 'dashboard:stats': first broke")
    )
    const { result } = renderHook(() => useDashboard())
    await waitFor(() => expect(result.current.periodError).toBe('first broke'))
    await waitFor(() => expect(result.current.periodLoading).toBe(false))
    expect(result.current.stats).toBeNull()

    act(() => {
      result.current.retryPeriod()
    })
    expect(result.current.periodLoading).toBe(true)

    await waitFor(() => expect(result.current.stats).toEqual(todayStats))
    expect(result.current.statsPeriod).toBe('today')
    expect(result.current.periodError).toBeNull()
    expect(result.current.periodLoading).toBe(false)
    expect(window.api.dashboard.stats).toHaveBeenCalledTimes(2)
    expect(window.api.dashboard.stats).toHaveBeenLastCalledWith('today', expect.any(String))
    // The static sources aren't refetched by a period retry.
    expect(window.api.dashboard.topProducts).toHaveBeenCalledTimes(1)
    expect(window.api.dashboard.lowStock).toHaveBeenCalledTimes(1)
  })

  it('retryPeriod() that fails again sets the new periodError and returns periodLoading to false', async () => {
    mockOf(window.api.dashboard.stats)
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'dashboard:stats': first broke")
      )
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'dashboard:stats': second broke")
      )
    const { result } = renderHook(() => useDashboard())
    await waitFor(() => expect(result.current.periodError).toBe('first broke'))
    await waitFor(() => expect(result.current.periodLoading).toBe(false))

    act(() => {
      result.current.retryPeriod()
    })

    await waitFor(() => expect(result.current.periodError).toBe('second broke'))
    expect(result.current.periodLoading).toBe(false)
    expect(result.current.stats).toBeNull()
    expect(window.api.dashboard.stats).toHaveBeenCalledTimes(2)
  })

  it('ignores a slow earlier period response that lands after a newer period has loaded', async () => {
    const pendingStats: Record<string, (value: DashboardStats) => void> = {}
    mockOf(window.api.dashboard.stats).mockImplementation(
      (period: string) =>
        new Promise<DashboardStats>((resolve) => {
          pendingStats[period] = resolve
        })
    )
    const { result } = renderHook(() => useDashboard())
    expect(pendingStats.today).toBeDefined()

    act(() => {
      result.current.setPeriod('7days')
    })
    // 7 Days finishes first...
    await act(async () => {
      pendingStats['7days'](sevenDayStats)
    })
    await waitFor(() => expect(result.current.statsPeriod).toBe('7days'))

    // ...then the superseded Today request lands late.
    await act(async () => {
      pendingStats.today(todayStats)
    })

    expect(result.current.period).toBe('7days')
    expect(result.current.statsPeriod).toBe('7days')
    expect(result.current.stats).toEqual(sevenDayStats)
    expect(result.current.chartData).toEqual(sevenDayChart)
    expect(result.current.periodLoading).toBe(false)
  })
})
