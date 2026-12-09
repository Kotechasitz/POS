import { randomUUID } from 'node:crypto'
import { and, desc, eq, gt, isNotNull, sql, type SQL } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { SubqueryWithSelection } from 'drizzle-orm/sqlite-core'
import { products, stockReceipts, stockWriteOffs } from '../schema'
import type { ProductRecord } from '../../../shared/product'
import type { StockValue } from '../../../shared/moneyReport'
import {
  EXPIRY_WINDOWS,
  type ExpiringStockRow,
  type ReceiptDetails,
  type ReceiptDetailsInput,
  type ReceiptSource,
  type ReceiveStockInput
} from '../../../shared/receiving'
import { changeStock } from './stock-ledger'

export class ReceivingValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReceivingValidationError'
  }
}

export const EMPTY_RECEIPT_DETAILS: ReceiptDetailsInput = {
  expiryDate: null,
  lotNumber: null,
  unitCostCents: null
}

const LOT_NUMBER_MAX_LENGTH = 50
const DAY_MS = 86_400_000

type ReceiptRow = typeof stockReceipts.$inferSelect

// Ties on received_at go to the row written last; the UUID id would be random.
const NEWEST_FIRST = [desc(stockReceipts.receivedAt), desc(sql`${stockReceipts}.rowid`)]

// Day count since 1970-01-01 for a real YYYY-MM-DD date, else null. UTC keeps every day 24 hours.
export function dayNumber(value: unknown): number | null {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
  if (!match) {
    return null
  }
  const [year, month, day] = match.slice(1).map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  const isRealDate =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return isRealDate ? date.getTime() / DAY_MS : null
}

// The details come straight from the renderer, so every field is checked; a missing field is an error.
export function validateReceiptDetails(details: ReceiptDetailsInput): ReceiptDetailsInput {
  if (typeof details !== 'object' || details === null) {
    throw new ReceivingValidationError('Receipt details are missing')
  }
  const { expiryDate, lotNumber, unitCostCents } = details
  if (expiryDate !== null && dayNumber(expiryDate) === null) {
    throw new ReceivingValidationError(
      `Expiry date must be a real date written YYYY-MM-DD, got ${String(expiryDate)}`
    )
  }
  if (lotNumber !== null && typeof lotNumber !== 'string') {
    throw new ReceivingValidationError('Lot number must be text')
  }
  const lot = lotNumber === null || lotNumber.trim().length === 0 ? null : lotNumber.trim()
  if (lot !== null && lot.length > LOT_NUMBER_MAX_LENGTH) {
    throw new ReceivingValidationError(
      `Lot number must be ${LOT_NUMBER_MAX_LENGTH} characters or fewer`
    )
  }
  if (unitCostCents !== null && (!Number.isSafeInteger(unitCostCents) || unitCostCents < 0)) {
    throw new ReceivingValidationError(
      `Unit cost must be a whole number of satang of 0 or more, got ${String(unitCostCents)}`
    )
  }
  return { expiryDate, lotNumber: lot, unitCostCents }
}

export function toReceiptDetails(row: ReceiptRow): ReceiptDetails {
  return {
    id: row.id,
    source: row.source as ReceiptSource,
    quantity: row.quantity,
    receivedAt: row.receivedAt,
    expiryDate: row.expiryDate,
    lotNumber: row.lotNumber,
    unitCostCents: row.unitCostCents
  }
}

export interface ReceiptToRecord {
  productId: string
  stockTransactionId: string
  quantity: number
  source: ReceiptSource
  // Already validated (validateReceiptDetails) or derived from a stored receipt.
  details: ReceiptDetailsInput
  now: string
}

// Call inside the same transaction as the changeStock that added the stock.
export function recordReceipt(
  tx: Pick<BetterSQLite3Database, 'insert'>,
  { productId, stockTransactionId, quantity, source, details, now }: ReceiptToRecord
): void {
  tx.insert(stockReceipts)
    .values({
      id: randomUUID(),
      productId,
      stockTransactionId,
      quantity,
      expiryDate: details.expiryDate,
      lotNumber: details.lotNumber,
      unitCostCents: details.unitCostCents,
      source,
      receivedAt: now
    })
    .run()
}

// Units written off tied to each receipt, for joining onto stock_receipts without multiplying its rows.
type WrittenOffPerReceipt = SubqueryWithSelection<
  { receiptId: typeof stockWriteOffs.receiptId; quantity: SQL.Aliased<number> },
  'written_off_per_receipt'
>

function writtenOffPerReceipt(db: Pick<BetterSQLite3Database, 'select'>): WrittenOffPerReceipt {
  return db
    .select({
      receiptId: stockWriteOffs.receiptId,
      quantity: sql<number>`SUM(${stockWriteOffs.quantity})`.as('written_off_quantity')
    })
    .from(stockWriteOffs)
    .where(isNotNull(stockWriteOffs.receiptId))
    .groupBy(stockWriteOffs.receiptId)
    .as('written_off_per_receipt')
}

// What a receipt still accounts for: its quantity less what was written off tied to it.
function quantityAfterWriteOffs(written: WrittenOffPerReceipt): SQL<number> {
  return sql<number>`${stockReceipts.quantity} - COALESCE(${written.quantity}, 0)`
}

// Assumes older stock left first: current stock is handed to the newest receipts first.
function allocateStock<T extends { quantity: number }>(
  newestFirst: T[],
  stock: number
): (T & { remaining: number })[] {
  let left = Math.max(stock, 0)
  return newestFirst.map((row) => {
    const remaining = Math.min(row.quantity, left)
    left -= remaining
    return { ...row, remaining }
  })
}

// `quantity` is the receipt's quantity less what was written off tied to it.
export function remainingByReceipt(
  tx: Pick<BetterSQLite3Database, 'select'>,
  productId: string
): { receipt: ReceiptDetails; quantity: number; remaining: number }[] {
  const product = tx
    .select({ stock: products.stock })
    .from(products)
    .where(eq(products.id, productId))
    .get()
  const written = writtenOffPerReceipt(tx)
  const rows = tx
    .select({ receipt: stockReceipts, quantity: quantityAfterWriteOffs(written) })
    .from(stockReceipts)
    .leftJoin(written, eq(written.receiptId, stockReceipts.id))
    .where(eq(stockReceipts.productId, productId))
    .orderBy(...NEWEST_FIRST)
    .all()
  return allocateStock(rows, product?.stock ?? 0).map(({ receipt, quantity, remaining }) => ({
    receipt: toReceiptDetails(receipt),
    quantity,
    remaining
  }))
}

export function receiveStock(db: BetterSQLite3Database, input: ReceiveStockInput): ProductRecord {
  return db.transaction((tx) => {
    if (typeof input !== 'object' || input === null) {
      throw new ReceivingValidationError('Receive details are missing')
    }
    const { productId, quantity } = input
    if (typeof productId !== 'string' || productId.trim().length === 0) {
      throw new ReceivingValidationError('Product is missing')
    }
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new ReceivingValidationError(
        `Quantity must be a whole number of 1 or more, got ${String(quantity)}`
      )
    }
    const details = validateReceiptDetails(input)

    const product = tx.select().from(products).where(eq(products.id, productId)).get()
    if (!product) {
      throw new ReceivingValidationError('The product no longer exists')
    }
    if (!product.isActive) {
      throw new ReceivingValidationError(`${product.name} is inactive and cannot be received`)
    }

    const now = new Date().toISOString()
    const stockTransactionId = changeStock(tx, {
      productId,
      quantity,
      type: 'RECEIVE',
      referenceId: null,
      now
    })
    recordReceipt(tx, { productId, stockTransactionId, quantity, source: 'RECEIVE', details, now })
    return { ...product, stock: product.stock + quantity, updatedAt: now }
  })
}

// Overwrites the three details only; stock and the ledger are left alone.
export function updateReceiptDetails(
  db: BetterSQLite3Database,
  receiptId: string,
  details: ReceiptDetailsInput
): ReceiptDetails {
  return db.transaction((tx) => {
    const clean = validateReceiptDetails(details)
    const existing =
      typeof receiptId === 'string'
        ? tx.select().from(stockReceipts).where(eq(stockReceipts.id, receiptId)).get()
        : undefined
    if (!existing) {
      throw new ReceivingValidationError('The receipt no longer exists')
    }
    tx.update(stockReceipts).set(clean).where(eq(stockReceipts.id, receiptId)).run()
    return toReceiptDetails({ ...existing, ...clean })
  })
}

// Every product with stock, inactive ones too: stock with no receipt, or a receipt with no cost,
// is counted in unknownCostQuantity instead of the value.
export function getStockValue(db: BetterSQLite3Database): StockValue {
  const stocked = db
    .select({ id: products.id, stock: products.stock })
    .from(products)
    .where(gt(products.stock, 0))
    .all()
  const written = writtenOffPerReceipt(db)
  // A returned unit with no cost is left out, so the receipt it came from keeps its share.
  const receipts = db
    .select({
      productId: stockReceipts.productId,
      unitCostCents: stockReceipts.unitCostCents,
      quantity: quantityAfterWriteOffs(written)
    })
    .from(stockReceipts)
    .innerJoin(products, eq(products.id, stockReceipts.productId))
    .leftJoin(written, eq(written.receiptId, stockReceipts.id))
    .where(
      and(
        gt(products.stock, 0),
        sql`NOT (${stockReceipts.source} = 'RETURN' AND ${stockReceipts.unitCostCents} IS NULL)`
      )
    )
    .orderBy(...NEWEST_FIRST)
    .all()
  const byProduct = Map.groupBy(receipts, (row) => row.productId)

  let valueCents = 0
  let unknownCostQuantity = 0
  for (const { id, stock } of stocked) {
    let costed = 0
    for (const { unitCostCents, remaining } of allocateStock(byProduct.get(id) ?? [], stock)) {
      if (unitCostCents !== null) {
        valueCents += remaining * unitCostCents
        costed += remaining
      }
    }
    unknownCostQuantity += stock - costed
  }
  return { valueCents, unknownCostQuantity }
}

// `today` is the caller's local calendar day (YYYY-MM-DD). Already-expired rows are included.
export function getExpiringStock(
  db: BetterSQLite3Database,
  today: string,
  windowDays: number
): ExpiringStockRow[] {
  if (!EXPIRY_WINDOWS.some((window) => window === windowDays)) {
    throw new ReceivingValidationError(
      `The expiry window must be ${EXPIRY_WINDOWS.join(', ')} days, got ${String(windowDays)}`
    )
  }
  const todayNumber = dayNumber(today)
  if (todayNumber === null) {
    throw new ReceivingValidationError(
      `Today must be a real date written YYYY-MM-DD, got ${String(today)}`
    )
  }

  // Every receipt takes its share of stock, with or without an expiry date, so all are read.
  const written = writtenOffPerReceipt(db)
  const rows = db
    .select({
      receipt: stockReceipts,
      quantity: quantityAfterWriteOffs(written),
      productName: products.name,
      stock: products.stock
    })
    .from(stockReceipts)
    .innerJoin(products, eq(products.id, stockReceipts.productId))
    .leftJoin(written, eq(written.receiptId, stockReceipts.id))
    .where(eq(products.isActive, true))
    .orderBy(...NEWEST_FIRST)
    .all()
  const byProduct = new Map<string, typeof rows>()
  for (const row of rows) {
    const group = byProduct.get(row.receipt.productId)
    if (group) {
      group.push(row)
    } else {
      byProduct.set(row.receipt.productId, [row])
    }
  }

  const expiring: ExpiringStockRow[] = []
  for (const group of byProduct.values()) {
    const { productName, stock } = group[0]
    for (const { receipt, remaining } of allocateStock(group, stock)) {
      const expiryNumber = dayNumber(receipt.expiryDate)
      if (receipt.expiryDate === null || expiryNumber === null || remaining === 0) {
        continue
      }
      const daysLeft = expiryNumber - todayNumber
      if (daysLeft <= windowDays) {
        expiring.push({
          receiptId: receipt.id,
          productId: receipt.productId,
          productName,
          lotNumber: receipt.lotNumber,
          expiryDate: receipt.expiryDate,
          remaining,
          daysLeft
        })
      }
    }
  }
  return expiring.sort(
    (a, b) =>
      (a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : 0) ||
      a.productName.localeCompare(b.productName)
  )
}
