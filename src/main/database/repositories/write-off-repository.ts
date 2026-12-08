import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { products, stockWriteOffs } from '../schema'
import { cleanNote, isObject } from '../../../shared/validation'
import {
  WRITE_OFF_REASONS,
  type WriteOffInput,
  type WriteOffLot,
  type WriteOffOptions,
  type WriteOffReason,
  type WriteOffRecord
} from '../../../shared/writeOffs'
import { changeStock } from './stock-ledger'
import { remainingByReceipt } from './receiving-repository'

export class WriteOffValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WriteOffValidationError'
  }
}

// The input comes straight from the renderer: types first, what they mean is checked after.
function checkTypes(input: unknown): WriteOffInput {
  if (!isObject(input)) {
    throw new WriteOffValidationError('Write-off details are missing')
  }
  const { productId, receiptId, note } = input
  if (
    typeof productId !== 'string' ||
    (receiptId !== null && typeof receiptId !== 'string') ||
    (note !== null && typeof note !== 'string')
  ) {
    throw new WriteOffValidationError('Write-off details are missing')
  }
  return input as unknown as WriteOffInput
}

export function writeOffStock(db: BetterSQLite3Database, input: WriteOffInput): WriteOffRecord {
  return db.transaction((tx) => {
    const { productId, receiptId, quantity, reason, note } = checkTypes(input)

    // Inactive products can be written off: they may still sit on the shelf.
    const product = tx.select().from(products).where(eq(products.id, productId)).get()
    if (!product) {
      throw new WriteOffValidationError('The product no longer exists')
    }
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new WriteOffValidationError(
        `Quantity must be a whole number of 1 or more, got ${String(quantity)}`
      )
    }
    if (!WRITE_OFF_REASONS.includes(reason as WriteOffReason)) {
      throw new WriteOffValidationError('Choose a reason: Damaged, Expired or Other')
    }
    const cleanedNote = cleanNote(note, WriteOffValidationError)
    if (reason === 'OTHER' && cleanedNote === null) {
      throw new WriteOffValidationError('A note is required when the reason is Other')
    }
    if (quantity > product.stock) {
      throw new WriteOffValidationError(`Only ${product.stock} of "${product.name}" in stock`)
    }
    if (receiptId !== null) {
      // Read in this transaction: more than the lot has left would make other lots look short.
      const lot = remainingByReceipt(tx, productId).find((row) => row.receipt.id === receiptId)
      if (!lot) {
        throw new WriteOffValidationError(`That lot is not part of ${product.name}`)
      }
      if (quantity > lot.remaining) {
        throw new WriteOffValidationError(
          `Only ${lot.remaining} of "${product.name}" are left in that lot`
        )
      }
    }

    const id = randomUUID()
    const now = new Date().toISOString()
    const stockTransactionId = changeStock(tx, {
      productId,
      quantity: -quantity,
      type: 'WRITE_OFF',
      referenceId: id,
      now
    })
    const record: WriteOffRecord = {
      id,
      productId,
      receiptId,
      quantity,
      reason,
      note: cleanedNote,
      createdAt: now
    }
    tx.insert(stockWriteOffs)
      .values({ ...record, stockTransactionId })
      .run()
    return record
  })
}

// '\uffff' sorts after every YYYY-MM-DD, so lots with no expiry go last.
const expiryKey = (lot: WriteOffLot): string => lot.expiryDate ?? '\uffff'

export function getWriteOffOptions(db: BetterSQLite3Database, productId: string): WriteOffOptions {
  const product = db.select().from(products).where(eq(products.id, productId)).get()
  if (!product) {
    throw new WriteOffValidationError('The product no longer exists')
  }
  // Oldest received first, then a stable sort brings the soonest expiry up.
  const lots: WriteOffLot[] = remainingByReceipt(db, productId)
    .filter((row) => row.remaining > 0)
    .reverse()
    .map(({ receipt, remaining }) => ({
      receiptId: receipt.id,
      lotNumber: receipt.lotNumber,
      expiryDate: receipt.expiryDate,
      receivedAt: receipt.receivedAt,
      remaining,
      unitCostCents: receipt.unitCostCents
    }))
    .sort((a, b) => (expiryKey(a) < expiryKey(b) ? -1 : expiryKey(a) > expiryKey(b) ? 1 : 0))
  return { productName: product.name, stock: product.stock, lots }
}
