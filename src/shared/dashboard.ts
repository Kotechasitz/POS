import type { PaymentMethod } from './sale'

export const DASHBOARD_PERIODS = ['today', '7days'] as const

export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number]

export interface PeriodStats {
  salesCents: number
  orderCount: number
  unitsSold: number
  avgOrderValueCents: number
}

export interface DashboardStats {
  current: PeriodStats
  previous: PeriodStats
  // Current period only, by the day the refund was given.
  refunds: { refundCents: number; returnCount: number }
  // Current period only, by the day written off. Value is at the tied lot's cost as it is now;
  // pieces not tied to a lot, or tied to a lot with no cost, count as unknown.
  writeOffs: { quantity: number; valueCents: number; unknownCostQuantity: number }
}

export interface ChartBucket {
  label: string
  totalCents: number
}

export interface PaymentMethodBreakdown {
  paymentMethod: PaymentMethod
  totalCents: number
  count: number
}

export interface TopProduct {
  productId: string
  productName: string
  totalQuantity: number
  totalRevenueCents: number
}

export const LOW_STOCK_WINDOWS = [3, 7, 14, 30] as const
export const DEFAULT_LOW_STOCK_WINDOW_DAYS = 7
export const LOW_STOCK_FLOOR = 5

export interface LowStockRow {
  productId: string
  name: string
  stock: number
  // Set only when the product is listed because of its days of stock.
  daysOfStock: number | null
  // The first active bulk bag by name that still has stock.
  repackFrom: string | null
}
