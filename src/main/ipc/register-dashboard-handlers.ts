import { ipcMain } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  getDashboardStats,
  getSalesChartData,
  getPaymentMethodBreakdown,
  getTopProducts,
  getLowStockProducts
} from '../database/repositories/dashboard-repository'
import type {
  DashboardPeriod,
  DashboardStats,
  ChartBucket,
  LowStockRow,
  PaymentMethodBreakdown,
  TopProduct
} from '../../shared/dashboard'
import { DASHBOARD_PERIODS, LOW_STOCK_WINDOWS } from '../../shared/dashboard'

// The renderer fires stats/chartData/paymentBreakdown together for one
// period load (see useDashboard.ts) and passes the SAME instant to all
// three, so they can't disagree about "now" if a call happens to land on
// either side of local midnight. Each handler still defaults to `new
// Date()` when no instant is supplied, for direct callers/tests.
function resolveReferenceDate(referenceDateIso: unknown): Date | undefined {
  if (referenceDateIso === undefined) return undefined
  const referenceDate =
    typeof referenceDateIso === 'string' ? new Date(referenceDateIso) : undefined
  if (!referenceDate || !Number.isFinite(referenceDate.getTime())) {
    throw new Error(`Invalid dashboard referenceDateIso: ${String(referenceDateIso)}`)
  }
  return referenceDate
}

function parsePeriod(period: unknown): DashboardPeriod {
  const match = DASHBOARD_PERIODS.find((validPeriod) => validPeriod === period)
  if (!match) throw new Error(`Invalid dashboard period: ${String(period)}`)
  return match
}

function parseOptionalInteger(value: unknown, name: string, min: number): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
    throw new Error(`Invalid dashboard ${name}: ${String(value)}`)
  }
  return value
}

function parseOptionalWarnDays(warnDays: unknown): number | undefined {
  if (warnDays === undefined) return undefined
  const match = LOW_STOCK_WINDOWS.find((validDays) => validDays === warnDays)
  if (match === undefined) throw new Error(`Invalid dashboard warnDays: ${String(warnDays)}`)
  return match
}

export function registerDashboardHandlers(db: BetterSQLite3Database): void {
  ipcMain.handle(
    'dashboard:stats',
    (_event, period: unknown, referenceDateIso?: unknown): DashboardStats =>
      getDashboardStats(db, parsePeriod(period), resolveReferenceDate(referenceDateIso))
  )

  ipcMain.handle(
    'dashboard:chartData',
    (_event, period: unknown, referenceDateIso?: unknown): ChartBucket[] =>
      getSalesChartData(db, parsePeriod(period), resolveReferenceDate(referenceDateIso))
  )

  ipcMain.handle(
    'dashboard:paymentBreakdown',
    (_event, period: unknown, referenceDateIso?: unknown): PaymentMethodBreakdown[] =>
      getPaymentMethodBreakdown(db, parsePeriod(period), resolveReferenceDate(referenceDateIso))
  )

  ipcMain.handle('dashboard:topProducts', (_event, limit?: unknown): TopProduct[] =>
    getTopProducts(db, parseOptionalInteger(limit, 'limit', 1))
  )

  ipcMain.handle('dashboard:lowStock', (_event, warnDays?: unknown): LowStockRow[] =>
    getLowStockProducts(db, parseOptionalWarnDays(warnDays))
  )
}
