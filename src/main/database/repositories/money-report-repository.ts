import { and, eq, gte, lt, sql, type SQL } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'
import { sales, saleReturns, stockReceipts } from '../schema'
import type { MonthSummary } from '../../../shared/moneyReport'
import { listExpenses } from './expense-repository'

// `month` is YYYY-MM; its bounds follow the machine's local calendar, and every total is live.
export function getMonthSummary(db: BetterSQLite3Database, month: string): MonthSummary {
  // Checks the month before anything else reads it.
  const expenses = listExpenses(db, month)
  const [year, monthNumber] = month.split('-').map(Number)
  const start = new Date(year, monthNumber - 1, 1).toISOString()
  const end = new Date(year, monthNumber, 1).toISOString()
  const inMonth = (column: SQLiteColumn): SQL | undefined =>
    and(gte(column, start), lt(column, end))

  const { salesCents } = db
    .select({ salesCents: sql<number>`COALESCE(SUM(${sales.totalCents}), 0)` })
    .from(sales)
    .where(and(eq(sales.status, 'COMPLETED'), inMonth(sales.createdAt)))
    .get()!
  // Filtered on the sale date, so a refund comes off the month its bill was sold.
  const { refundCents } = db
    .select({ refundCents: sql<number>`COALESCE(SUM(${saleReturns.refundCents}), 0)` })
    .from(saleReturns)
    .innerJoin(sales, eq(sales.id, saleReturns.saleId))
    .where(inMonth(sales.createdAt))
    .get()!
  // Quantity received, not less later write-offs: the goods were paid for.
  const { goodsCents, goodsNoCostQuantity } = db
    .select({
      goodsCents: sql<number>`COALESCE(SUM(${stockReceipts.quantity} * ${stockReceipts.unitCostCents}), 0)`,
      goodsNoCostQuantity: sql<number>`COALESCE(SUM(CASE WHEN ${stockReceipts.unitCostCents} IS NULL THEN ${stockReceipts.quantity} ELSE 0 END), 0)`
    })
    .from(stockReceipts)
    .where(and(eq(stockReceipts.source, 'RECEIVE'), inMonth(stockReceipts.receivedAt)))
    .get()!

  return {
    month,
    salesCents,
    refundCents,
    goodsCents,
    goodsNoCostQuantity,
    otherExpenseCents: expenses.reduce((sum, expense) => sum + expense.amountCents, 0),
    expenses
  }
}
