import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { products, sales, saleItems, saleReturns, stockReceipts, stockWriteOffs } from '../schema'
import { returnedPerSaleItem } from './return-repository'
import type {
  DashboardPeriod,
  DashboardStats,
  PeriodStats,
  ChartBucket,
  PaymentMethodBreakdown,
  TopProduct
} from '../../../shared/dashboard'
import type { ProductRecord } from '../../../shared/product'
import type { PaymentMethod } from '../../../shared/sale'
import { Money } from '../../../shared/money'

// Computed with the local (OS) timezone deliberately — created_at is stored
// as UTC, but every period boundary below must mean the shop's local
// calendar day, not a UTC day.
function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

interface PeriodWindow {
  currentStart: Date
  currentEnd: Date
  previousStart: Date
  previousEnd: Date
}

function getPeriodWindow(period: DashboardPeriod, referenceDate: Date): PeriodWindow {
  const todayStart = startOfDay(referenceDate)

  if (period === 'today') {
    return {
      currentStart: todayStart,
      currentEnd: addDays(todayStart, 1),
      previousStart: addDays(todayStart, -1),
      previousEnd: todayStart
    }
  }

  // '7days': the 7 local calendar days ending today (inclusive), vs. the 7
  // immediately before that window.
  const currentStart = addDays(todayStart, -6)
  return {
    currentStart,
    currentEnd: addDays(todayStart, 1),
    previousStart: addDays(currentStart, -7),
    previousEnd: currentStart
  }
}

// The one query every period-window read needs: COMPLETED sales in
// [start, end). Split out from getPeriodStats so a chart bucket — which
// only ever needs totalCents — doesn't also pay for the saleItems query
// getPeriodStats does to compute unitsSold.
function sumCompletedSales(
  db: BetterSQLite3Database,
  start: Date,
  end: Date
): { salesCents: number; saleIds: string[] } {
  const windowSales = db
    .select()
    .from(sales)
    .where(
      and(
        eq(sales.status, 'COMPLETED'),
        gte(sales.createdAt, start.toISOString()),
        lt(sales.createdAt, end.toISOString())
      )
    )
    .all()

  const salesCents = windowSales
    .reduce((total, sale) => total.add(Money.fromCents(sale.totalCents)), Money.fromCents(0))
    .cents

  return { salesCents, saleIds: windowSales.map((sale) => sale.id) }
}

function getPeriodStats(db: BetterSQLite3Database, start: Date, end: Date): PeriodStats {
  const { salesCents, saleIds } = sumCompletedSales(db, start, end)

  let unitsSold = 0
  if (saleIds.length > 0) {
    const items = db.select().from(saleItems).where(inArray(saleItems.saleId, saleIds)).all()
    unitsSold = items.reduce((sum, item) => sum + item.quantity, 0)
  }

  const orderCount = saleIds.length
  const avgOrderValueCents = orderCount > 0 ? Math.round(salesCents / orderCount) : 0

  return { salesCents, orderCount, unitsSold, avgOrderValueCents }
}

export function getDashboardStats(
  db: BetterSQLite3Database,
  period: DashboardPeriod,
  referenceDate: Date = new Date()
): DashboardStats {
  const window = getPeriodWindow(period, referenceDate)
  // By the day of the refund: the sale it belongs to may be in an earlier period.
  const refunds = db
    .select({
      refundCents: sql<number>`COALESCE(SUM(${saleReturns.refundCents}), 0)`,
      returnCount: sql<number>`COUNT(*)`
    })
    .from(saleReturns)
    .where(
      and(
        gte(saleReturns.createdAt, window.currentStart.toISOString()),
        lt(saleReturns.createdAt, window.currentEnd.toISOString())
      )
    )
    .get()!
  // Valued at the tied lot's cost as it is now, so fixing a mistyped cost fixes this figure too.
  // receipt_id is the lot's primary key, so the join never repeats a write-off.
  const writeOffs = db
    .select({
      quantity: sql<number>`COALESCE(SUM(${stockWriteOffs.quantity}), 0)`,
      valueCents: sql<number>`COALESCE(SUM(${stockWriteOffs.quantity} * ${stockReceipts.unitCostCents}), 0)`,
      unknownCostQuantity: sql<number>`COALESCE(SUM(CASE WHEN ${stockReceipts.unitCostCents} IS NULL THEN ${stockWriteOffs.quantity} END), 0)`
    })
    .from(stockWriteOffs)
    .leftJoin(stockReceipts, eq(stockReceipts.id, stockWriteOffs.receiptId))
    .where(
      and(
        gte(stockWriteOffs.createdAt, window.currentStart.toISOString()),
        lt(stockWriteOffs.createdAt, window.currentEnd.toISOString())
      )
    )
    .get()!
  return {
    current: getPeriodStats(db, window.currentStart, window.currentEnd),
    previous: getPeriodStats(db, window.previousStart, window.previousEnd),
    refunds,
    writeOffs
  }
}

export function getSalesChartData(
  db: BetterSQLite3Database,
  period: DashboardPeriod,
  referenceDate: Date = new Date()
): ChartBucket[] {
  // Both branches derive their bucket boundaries from the SAME window
  // getDashboardStats uses (via getPeriodWindow), rather than re-deriving
  // their own "-6 days" / "today" arithmetic — so the chart's buckets are
  // guaranteed to sum to the stat cards' current-period total, not just
  // coincidentally agree with it today.
  const window = getPeriodWindow(period, referenceDate)

  if (period === 'today') {
    const buckets: ChartBucket[] = []
    for (let hour = 0; hour < 24; hour++) {
      const start = new Date(
        window.currentStart.getFullYear(),
        window.currentStart.getMonth(),
        window.currentStart.getDate(),
        hour
      )
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), hour + 1)
      // Only totalCents is displayed on the chart — sumCompletedSales
      // (one query) rather than getPeriodStats (which would also compute,
      // then discard, unitsSold/avgOrderValueCents via a second query).
      const { salesCents } = sumCompletedSales(db, start, end)
      buckets.push({
        label: start.toLocaleTimeString(undefined, { hour: 'numeric' }),
        totalCents: salesCents
      })
    }
    return buckets
  }

  // '7days'
  const buckets: ChartBucket[] = []
  for (let start = window.currentStart; start < window.currentEnd; start = addDays(start, 1)) {
    const end = addDays(start, 1)
    const { salesCents } = sumCompletedSales(db, start, end)
    buckets.push({
      label: start.toLocaleDateString(undefined, { weekday: 'short' }),
      totalCents: salesCents
    })
  }
  return buckets
}

export function getPaymentMethodBreakdown(
  db: BetterSQLite3Database,
  period: DashboardPeriod,
  referenceDate: Date = new Date()
): PaymentMethodBreakdown[] {
  const window = getPeriodWindow(period, referenceDate)

  const rows = db
    .select({
      paymentMethod: sales.paymentMethod,
      totalCents: sql<number>`SUM(${sales.totalCents})`,
      count: sql<number>`COUNT(*)`
    })
    .from(sales)
    .where(
      and(
        eq(sales.status, 'COMPLETED'),
        gte(sales.createdAt, window.currentStart.toISOString()),
        lt(sales.createdAt, window.currentEnd.toISOString())
      )
    )
    .groupBy(sales.paymentMethod)
    .orderBy(desc(sql`SUM(${sales.totalCents})`))
    .all()

  return rows.map((row) => ({
    paymentMethod: row.paymentMethod as PaymentMethod,
    totalCents: row.totalCents,
    count: row.count
  }))
}

export function getLowStockProducts(
  db: BetterSQLite3Database,
  threshold: number = 5
): ProductRecord[] {
  return db
    .select()
    .from(products)
    .where(and(eq(products.isActive, true), sql`${products.stock} <= ${threshold}`))
    .orderBy(asc(products.stock))
    .all() as ProductRecord[]
}

export function getTopProducts(db: BetterSQLite3Database, limit: number = 5): TopProduct[] {
  const returned = returnedPerSaleItem(db)
  const returnedQuantity = sql`COALESCE(${returned.quantity}, 0)`
  const keptQuantity = sql<number>`SUM(${saleItems.quantity} - ${returnedQuantity})`
  return db
    .select({
      productId: saleItems.productId,
      productName: products.name,
      totalQuantity: keptQuantity,
      totalRevenueCents: sql<number>`SUM(${saleItems.totalCents} - ${returnedQuantity} * ${saleItems.priceCents})`
    })
    .from(saleItems)
    .innerJoin(sales, eq(saleItems.saleId, sales.id))
    .innerJoin(products, eq(saleItems.productId, products.id))
    .leftJoin(returned, eq(returned.saleItemId, saleItems.id))
    .where(eq(sales.status, 'COMPLETED'))
    .groupBy(saleItems.productId, products.name)
    .having(sql`${keptQuantity} > 0`)
    .orderBy(desc(keptQuantity))
    .limit(limit)
    .all()
}
