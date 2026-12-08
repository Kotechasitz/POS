import { randomUUID } from 'node:crypto'
import { asc, eq, sql, type SQL } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { SubqueryWithSelection } from 'drizzle-orm/sqlite-core'
import { sales, saleItems, saleReturnItems, saleReturns } from '../schema'
import { PAYMENT_METHODS, type PaymentMethod } from '../../../shared/sale'
import { Money } from '../../../shared/money'
import {
  RETURN_REASON_MAX_LENGTH,
  refundForLines,
  type CreateReturnInput,
  type SaleReturnRecord
} from '../../../shared/returns'
import { changeStock } from './stock-ledger'
import { EMPTY_RECEIPT_DETAILS, recordReceipt } from './receiving-repository'

export class ReturnValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReturnValidationError'
  }
}

// The input comes straight from the renderer: types first, what they mean is checked against the bill.
function checkTypes(input: unknown): CreateReturnInput {
  if (typeof input !== 'object' || input === null) {
    throw new ReturnValidationError('Return details are missing')
  }
  const { saleId, reason, refundMethod, lines } = input as Record<string, unknown>
  if (typeof saleId !== 'string') {
    throw new ReturnValidationError('The bill is missing')
  }
  if (typeof reason !== 'string') {
    throw new ReturnValidationError('A reason is required to return items')
  }
  if (typeof refundMethod !== 'string') {
    throw new ReturnValidationError(`Invalid refund method: ${String(refundMethod)}`)
  }
  if (!Array.isArray(lines)) {
    throw new ReturnValidationError('Choose at least one item to return')
  }
  for (const line of lines as unknown[]) {
    const { saleItemId, quantity, restock } = (line ?? {}) as Record<string, unknown>
    if (
      typeof saleItemId !== 'string' ||
      typeof quantity !== 'number' ||
      typeof restock !== 'boolean'
    ) {
      throw new ReturnValidationError('A return line is incomplete')
    }
  }
  return input as CreateReturnInput
}

export function createReturn(
  db: BetterSQLite3Database,
  input: CreateReturnInput
): SaleReturnRecord {
  return db.transaction((tx) => {
    const { saleId, reason, refundMethod, lines } = checkTypes(input)

    const sale = tx.select().from(sales).where(eq(sales.id, saleId)).get()
    if (!sale) {
      throw new ReturnValidationError('The bill no longer exists')
    }
    if (sale.status !== 'COMPLETED') {
      throw new ReturnValidationError(`Bill #${sale.billNumber} is void and cannot take a return`)
    }
    const trimmedReason = reason.trim()
    if (trimmedReason.length === 0) {
      throw new ReturnValidationError('A reason is required to return items')
    }
    if (trimmedReason.length > RETURN_REASON_MAX_LENGTH) {
      throw new ReturnValidationError(
        `Reason must be ${RETURN_REASON_MAX_LENGTH} characters or fewer`
      )
    }
    if (!PAYMENT_METHODS.includes(refundMethod)) {
      throw new ReturnValidationError(`Invalid refund method: ${refundMethod}`)
    }
    if (lines.length === 0) {
      throw new ReturnValidationError('Choose at least one item to return')
    }

    const items = tx.select().from(saleItems).where(eq(saleItems.saleId, saleId)).all()
    const returnedBefore = new Map(
      tx
        .select({
          saleItemId: saleReturnItems.saleItemId,
          quantity: sql<number>`SUM(${saleReturnItems.quantity})`
        })
        .from(saleReturnItems)
        .innerJoin(saleItems, eq(saleItems.id, saleReturnItems.saleItemId))
        .where(eq(saleItems.saleId, saleId))
        .groupBy(saleReturnItems.saleItemId)
        .all()
        .map((row) => [row.saleItemId, row.quantity])
    )

    // Limits are per bill line: the same product can sit on two lines of one bill.
    const seen = new Set<string>()
    const returning = lines.map((line) => {
      const item = items.find((candidate) => candidate.id === line.saleItemId)
      if (!item) {
        throw new ReturnValidationError(`An item is not part of bill #${sale.billNumber}`)
      }
      if (seen.has(item.id)) {
        throw new ReturnValidationError(`"${item.productName}" is listed more than once`)
      }
      seen.add(item.id)
      if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) {
        throw new ReturnValidationError(
          `Return quantity must be a whole number of 1 or more, got ${String(line.quantity)}`
        )
      }
      const left = item.quantity - (returnedBefore.get(item.id) ?? 0)
      if (line.quantity > left) {
        throw new ReturnValidationError(
          `Only ${left} of "${item.productName}" can still be returned`
        )
      }
      return { item, quantity: line.quantity, restock: line.restock }
    })

    const refundedBefore = tx
      .select({ cents: sql<number>`COALESCE(SUM(${saleReturns.refundCents}), 0)` })
      .from(saleReturns)
      .where(eq(saleReturns.saleId, saleId))
      .get()!.cents
    // Money.fromCents rejects a negative refund rather than storing one.
    const refundCents = Money.fromCents(
      refundForLines(
        {
          totalCents: sale.totalCents,
          items,
          returnedBefore: [...returnedBefore].map(([saleItemId, quantity]) => ({
            saleItemId,
            quantity
          })),
          refundedBeforeCents: refundedBefore
        },
        lines
      ).refundCents
    ).cents

    const now = new Date().toISOString()
    const returnId = randomUUID()
    tx.insert(saleReturns)
      .values({
        id: returnId,
        saleId,
        reason: trimmedReason,
        refundMethod,
        refundCents,
        createdAt: now
      })
      .run()

    const records = returning.map(({ item, quantity, restock }) => {
      const id = randomUUID()
      tx.insert(saleReturnItems)
        .values({ id, returnId, saleItemId: item.id, quantity, restocked: restock })
        .run()
      if (restock) {
        const stockTransactionId = changeStock(tx, {
          productId: item.productId,
          quantity,
          type: 'RETURN',
          referenceId: saleId,
          now
        })
        // The sale never recorded which lot it came from, so the details stay empty.
        recordReceipt(tx, {
          productId: item.productId,
          stockTransactionId,
          quantity,
          source: 'RETURN',
          details: EMPTY_RECEIPT_DETAILS,
          now
        })
      }
      return {
        id,
        saleItemId: item.id,
        productName: item.productName,
        quantity,
        restocked: restock
      }
    })

    return {
      id: returnId,
      saleId,
      reason: trimmedReason,
      refundMethod,
      refundCents,
      createdAt: now,
      items: records
    }
  })
}

// Returned units summed per bill line, for joining onto sale_items without multiplying its rows.
export function returnedPerSaleItem(
  db: Pick<BetterSQLite3Database, 'select'>
): SubqueryWithSelection<
  { saleItemId: typeof saleReturnItems.saleItemId; quantity: SQL.Aliased<number> },
  'returned_per_item'
> {
  return db
    .select({
      saleItemId: saleReturnItems.saleItemId,
      quantity: sql<number>`SUM(${saleReturnItems.quantity})`.as('returned_quantity')
    })
    .from(saleReturnItems)
    .groupBy(saleReturnItems.saleItemId)
    .as('returned_per_item')
}

export function getReturnsForSale(
  db: Pick<BetterSQLite3Database, 'select'>,
  saleId: string
): SaleReturnRecord[] {
  const returns = db
    .select()
    .from(saleReturns)
    .where(eq(saleReturns.saleId, saleId))
    // rowid breaks createdAt ties by insertion order; the UUID id would be random.
    .orderBy(asc(saleReturns.createdAt), asc(sql`${saleReturns}.rowid`))
    .all()
  if (returns.length === 0) {
    return []
  }
  const items = db
    .select({ item: saleReturnItems, productName: saleItems.productName })
    .from(saleReturnItems)
    .innerJoin(saleItems, eq(saleItems.id, saleReturnItems.saleItemId))
    .where(eq(saleItems.saleId, saleId))
    .orderBy(asc(sql`${saleReturnItems}.rowid`))
    .all()
  return returns.map((row) => ({
    id: row.id,
    saleId: row.saleId,
    reason: row.reason,
    refundMethod: row.refundMethod as PaymentMethod,
    refundCents: row.refundCents,
    createdAt: row.createdAt,
    items: items
      .filter(({ item }) => item.returnId === row.id)
      .map(({ item, productName }) => ({
        id: item.id,
        saleItemId: item.saleItemId,
        productName,
        quantity: item.quantity,
        restocked: item.restocked
      }))
  }))
}
