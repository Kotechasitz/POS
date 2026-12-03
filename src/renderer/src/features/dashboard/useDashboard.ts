import { useCallback, useEffect, useState } from 'react'
import type {
  DashboardPeriod,
  DashboardStats,
  ChartBucket,
  PaymentMethodBreakdown,
  TopProduct
} from '../../../../shared/dashboard'
import type { ProductRecord } from '../../../../shared/product'
import { toUserMessage } from '../../lib/ipcError'

// One period-independent source (Top Products or Low Stock). Each has its
// own data/loading/error, so one source failing never hides the other's
// data, and `retry` refetches only that source.
export interface StaticSourceState<T> {
  data: T[]
  loading: boolean
  error: string | null
  retry: () => void
}

export interface UseDashboardResult {
  period: DashboardPeriod
  setPeriod: (period: DashboardPeriod) => void
  // `stats`/`chartData`/`paymentBreakdown` reflect whatever period
  // `statsPeriod` says — NOT necessarily the currently-selected `period`.
  // A consumer must compare `statsPeriod === period` before trusting them;
  // otherwise a failed period-switch fetch would silently render the
  // PREVIOUS period's numbers under the NEW period's label. `statsPeriod`
  // is `null` until the very first period fetch ever succeeds.
  stats: DashboardStats | null
  statsPeriod: DashboardPeriod | null
  chartData: ChartBucket[]
  paymentBreakdown: PaymentMethodBreakdown[]
  // Loading and error state are tracked separately per data source
  // (period-scoped, top products, low stock) and never combined — combining
  // them let one source's success/failure silently mask another's. A
  // consumer renders each region from its own source's state.
  topProducts: StaticSourceState<TopProduct>
  lowStock: StaticSourceState<ProductRecord>
  periodLoading: boolean
  periodError: string | null
  // Re-runs the period fetch through the same ignore-guarded effect as a
  // period switch, so a slow retry can't overwrite a newer period's data.
  retryPeriod: () => void
}

// Module-level so their identity is stable — they're deps of the loader.
const fetchTopProducts = (): Promise<TopProduct[]> => window.api.dashboard.topProducts()
const fetchLowStock = (): Promise<ProductRecord[]> => window.api.dashboard.lowStock()

function useStaticSource<T>(fetchData: () => Promise<T[]>): StaticSourceState<T> {
  const [data, setData] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // The single loader for this source: the mount effect passes its own
  // ignore flag, Retry passes one that never flips.
  const load = useCallback(
    async (ignore: { current: boolean }): Promise<void> => {
      setLoading(true)
      try {
        const result = await fetchData()
        if (!ignore.current) {
          setData(result)
          setError(null)
        }
      } catch (err) {
        if (!ignore.current) {
          setError(toUserMessage(err))
        }
      } finally {
        if (!ignore.current) {
          setLoading(false)
        }
      }
    },
    [fetchData]
  )

  // Period-independent: loaded once on mount, not when `period` changes;
  // `retry` is the only other way it reloads.
  useEffect(() => {
    const ignore = { current: false }
    // load() sets `loading` synchronously before its first await — the
    // same deliberate ignore-flag pattern as useProducts.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(ignore)
    return () => {
      ignore.current = true
    }
  }, [load])

  // load() catches every failure into `error`, so nothing is left to await.
  const retry = useCallback(() => {
    void load({ current: false })
  }, [load])

  return { data, loading, error, retry }
}

export function useDashboard(): UseDashboardResult {
  const [period, setPeriod] = useState<DashboardPeriod>('today')
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [statsPeriod, setStatsPeriod] = useState<DashboardPeriod | null>(null)
  const [chartData, setChartData] = useState<ChartBucket[]>([])
  const [paymentBreakdown, setPaymentBreakdown] = useState<PaymentMethodBreakdown[]>([])
  const [periodLoading, setPeriodLoading] = useState(true)
  const [periodError, setPeriodError] = useState<string | null>(null)
  const [periodReloadKey, setPeriodReloadKey] = useState(0)

  const topProducts = useStaticSource(fetchTopProducts)
  const lowStock = useStaticSource(fetchLowStock)

  const retryPeriod = useCallback(() => setPeriodReloadKey((key) => key + 1), [])

  useEffect(() => {
    let ignore = false

    async function loadPeriod(): Promise<void> {
      setPeriodLoading(true)
      try {
        // One shared instant for all three calls, so they can't disagree
        // about "now" if the parallel calls happen to straddle local
        // midnight.
        const referenceDateIso = new Date().toISOString()
        const [statsResult, chartDataResult, paymentBreakdownResult] = await Promise.all([
          window.api.dashboard.stats(period, referenceDateIso),
          window.api.dashboard.chartData(period, referenceDateIso),
          window.api.dashboard.paymentBreakdown(period, referenceDateIso)
        ])
        if (!ignore) {
          setStats(statsResult)
          setStatsPeriod(period)
          setChartData(chartDataResult)
          setPaymentBreakdown(paymentBreakdownResult)
          setPeriodError(null)
        }
      } catch (err) {
        if (!ignore) {
          // Deliberately do NOT touch stats/chartData/paymentBreakdown or
          // statsPeriod here — a consumer compares statsPeriod to the
          // current `period` and must see a mismatch (or null) rather than
          // stale data that would otherwise render under the new period's
          // label with no visible sign it's wrong.
          setPeriodError(toUserMessage(err))
        }
      } finally {
        if (!ignore) {
          setPeriodLoading(false)
        }
      }
    }

    loadPeriod()
    return () => {
      ignore = true
    }
    // periodReloadKey isn't read in the body: bumping it is how retryPeriod
    // re-runs this effect.
  }, [period, periodReloadKey])

  return {
    period,
    setPeriod,
    stats,
    statsPeriod,
    chartData,
    paymentBreakdown,
    topProducts,
    lowStock,
    periodLoading,
    periodError,
    retryPeriod
  }
}
