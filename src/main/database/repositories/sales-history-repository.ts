import { randomUUID } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { sales, saleItems, saleVoids, saleReturns, products, members } from '../schema'
import type { SaleListItem } from '../../../shared/salesHistory'
import type { SaleRecord, PaymentMethod, SaleStatus } from '../../../shared/sale'
import type { ReturnState } from '../../../shared/returns'
import { SaleValidationError } from './sale-repository'
import { ProductNotFoundError } from './product-repository'
import { changeStock } from './stock-ledger'
import { getReturnsForSale, returnedPerSaleItem } from './return-repository'

// Every row has a number after migration 0009, so a missing one is a broken database, not a value to show.
function requireBillNumber(sale: { id: string; billNumber: number | null }): number {
  if (sale.billNumber === null) {
    throw new Error(`Sale "${sale.id}" has no bill number`)
  }
  return sale.billNumber
}

export function listSales(db: BetterSQLite3Database): SaleListItem[] {
  const returned = returnedPerSaleItem(db)
  const refunds = db
    .select({
      saleId: saleReturns.saleId,
      cents: sql<number>`SUM(${saleReturns.refundCents})`.as('refunded_cents')
    })
    .from(saleReturns)
    .groupBy(saleReturns.saleId)
    .as('refunds_per_sale')
  const rows = db
    .select({
      id: sales.id,
      billNumber: sales.billNumber,
      totalCents: sales.totalCents,
      discountCents: sales.discountCents,
      // One row per bill line: returns and refunds are joined already summed.
      lineDiscountCents: sql<number>`COALESCE(SUM(${saleItems.discountCents}), 0)`,
      memberDiscountCents: sales.memberDiscountCents,
      memberName: members.name,
      memberPhone: members.phone,
      createdAt: sales.createdAt,
      status: sales.status,
      paymentMethod: sales.paymentMethod,
      itemCount: sql<number>`COUNT(${saleItems.id})`,
      unitsSold: sql<number>`COALESCE(SUM(${saleItems.quantity}), 0)`,
      unitsReturned: sql<number>`COALESCE(SUM(${returned.quantity}), 0)`,
      refundedCents: sql<number>`COALESCE(MAX(${refunds.cents}), 0)`
    })
    .from(sales)
    .leftJoin(saleItems, eq(saleItems.saleId, sales.id))
    .leftJoin(returned, eq(returned.saleItemId, saleItems.id))
    .leftJoin(refunds, eq(refunds.saleId, sales.id))
    .leftJoin(members, eq(members.id, sales.memberId))
    .groupBy(sales.id)
    // billNumber pins the tie order of equal createdAt, so the later bill lists first after the reverse.
    .orderBy(sales.createdAt, sales.billNumber)
    .all()

  // Reversed so the returned list is newest-first for display.
  return rows
    .map(({ unitsSold, unitsReturned, ...row }) => ({
      ...row,
      status: row.status as SaleStatus,
      paymentMethod: row.paymentMethod as PaymentMethod,
      billNumber: requireBillNumber(row),
      // No line can return more than it sold, so equal totals mean every line came back in full.
      returnState: (unitsReturned === 0
        ? 'NONE'
        : unitsReturned === unitsSold
          ? 'FULL'
          : 'PARTIAL') as ReturnState
    }))
    .reverse()
}

// Stock history passes every sale a product was ever in, which can pass SQLite's 32766
// bound-variable limit, so the ids are sent in batches.
const BILL_NUMBER_LOOKUP_BATCH = 500

// Stored bill numbers for just the given sales, read from the sales table alone (no item join
// or aggregation).
export function getBillNumbers(
  db: BetterSQLite3Database,
  saleIds: ReadonlySet<string>
): Map<string, number> {
  const billNumbers = new Map<string, number>()
  if (saleIds.size === 0) {
    return billNumbers
  }
  const ids = [...saleIds]
  for (let start = 0; start < ids.length; start += BILL_NUMBER_LOOKUP_BATCH) {
    db.select({ id: sales.id, billNumber: sales.billNumber })
      .from(sales)
      .where(inArray(sales.id, ids.slice(start, start + BILL_NUMBER_LOOKUP_BATCH)))
      .all()
      .forEach(({ id, billNumber }) => {
        if (billNumber !== null) {
          billNumbers.set(id, billNumber)
        }
      })
  }
  return billNumbers
}

export function getSaleWithItems(
  db: BetterSQLite3Database,
  saleId: string
): SaleRecord | undefined {
  const row = db
    .select({ sale: sales, memberName: members.name, memberPhone: members.phone })
    .from(sales)
    .leftJoin(members, eq(members.id, sales.memberId))
    .where(eq(sales.id, saleId))
    .get()
  if (!row) {
    return undefined
  }
  const { sale, memberName, memberPhone } = row
  const items = db.select().from(saleItems).where(eq(saleItems.saleId, saleId)).all()
  // A sale can only ever be voided once, so at most one row exists here.
  const voidRecord = db.select().from(saleVoids).where(eq(saleVoids.saleId, saleId)).get()
  return {
    id: sale.id,
    billNumber: requireBillNumber(sale),
    totalCents: sale.totalCents,
    status: sale.status as SaleStatus,
    paymentMethod: sale.paymentMethod as PaymentMethod,
    discountCents: sale.discountCents,
    memberId: sale.memberId,
    memberDiscountCents: sale.memberDiscountCents,
    memberName,
    memberPhone,
    cashReceivedCents: sale.cashReceivedCents,
    createdAt: sale.createdAt,
    items,
    ...(voidRecord ? { voidReason: voidRecord.reason, voidedAt: voidRecord.voidedAt } : {}),
    returns: getReturnsForSale(db, saleId)
  }
}

export class SaleNotFoundError extends Error {
  constructor(id: string) {
    super(`No sale found with id "${id}"`)
    this.name = 'SaleNotFoundError'
  }
}

export class SaleAlreadyVoidError extends Error {
  constructor(id: string) {
    super(`Sale "${id}" has already been voided`)
    this.name = 'SaleAlreadyVoidError'
  }
}

export function voidSale(db: BetterSQLite3Database, saleId: string, reason: string): SaleRecord {
  if (!reason || reason.trim().length === 0) {
    throw new SaleValidationError('A reason is required to void a sale')
  }
  const trimmedReason = reason.trim()

  // Same atomicity mechanism completeSale relies on: this whole callback
  // runs inside one BEGIN/COMMIT, and throwing anywhere in it — including
  // partway through returning stock for a multi-line sale — rolls
  // everything in this callback back together.
  return db.transaction((tx) => {
    const sale = tx.select().from(sales).where(eq(sales.id, saleId)).get()
    if (!sale) {
      throw new SaleNotFoundError(saleId)
    }
    if (sale.status !== 'COMPLETED') {
      throw new SaleAlreadyVoidError(saleId)
    }
    // Voiding would put the returned items back in stock a second time.
    const hasReturns = tx
      .select({ id: saleReturns.id })
      .from(saleReturns)
      .where(eq(saleReturns.saleId, saleId))
      .get()
    if (hasReturns) {
      throw new SaleValidationError(
        `Bill #${requireBillNumber(sale)} has returns and cannot be voided`
      )
    }

    const now = new Date().toISOString()
    const items = tx.select().from(saleItems).where(eq(saleItems.saleId, saleId)).all()

    items.forEach((item) => {
      const product = tx.select().from(products).where(eq(products.id, item.productId)).get()
      if (!product) {
        throw new ProductNotFoundError(item.productId)
      }

      changeStock(tx, {
        productId: item.productId,
        quantity: item.quantity,
        type: 'VOID',
        referenceId: saleId,
        now
      })
    })

    tx.update(sales).set({ status: 'VOID' }).where(eq(sales.id, saleId)).run()

    tx.insert(saleVoids)
      .values({ id: randomUUID(), saleId, reason: trimmedReason, voidedAt: now })
      .run()

    return {
      id: sale.id,
      billNumber: requireBillNumber(sale),
      totalCents: sale.totalCents,
      status: 'VOID',
      paymentMethod: sale.paymentMethod as PaymentMethod,
      discountCents: sale.discountCents,
      memberId: sale.memberId,
      memberDiscountCents: sale.memberDiscountCents,
      cashReceivedCents: sale.cashReceivedCents,
      createdAt: sale.createdAt,
      items: items as SaleRecord['items'],
      voidReason: trimmedReason,
      voidedAt: now
    }
  })
}
