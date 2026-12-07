import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { productRepacks, products } from '../schema'
import type { RepackInput, RepackLink, RepackResult } from '../../../shared/repack'
import { InsufficientStockError } from './sale-repository'
import { changeStock } from './stock-ledger'

export class RepackValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RepackValidationError'
  }
}

function validateProductId(value: unknown, label: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RepackValidationError(`${label} is missing`)
  }
}

function validateCount(value: unknown, label: string): void {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new RepackValidationError(
      `${label} must be a whole number of 1 or more, got ${String(value)}`
    )
  }
}

// The input comes straight from the renderer, so every field is checked before it is used.
function validateInput(input: RepackInput): void {
  validateProductId(input.bulkProductId, 'Bulk product')
  validateProductId(input.unitProductId, 'Into product')
  if (input.bulkProductId === input.unitProductId) {
    throw new RepackValidationError('A product cannot be repacked into itself')
  }
  validateCount(input.unitsPerBulk, 'Units per bag')
  validateCount(input.bulkQuantity, 'Bags opened')
  validateCount(input.unitQuantity, 'Units received')
}

export function getRepackLink(db: BetterSQLite3Database, bulkProductId: string): RepackLink | null {
  return (
    db.select().from(productRepacks).where(eq(productRepacks.bulkProductId, bulkProductId)).get() ??
    null
  )
}

export function repackProduct(db: BetterSQLite3Database, input: RepackInput): RepackResult {
  return db.transaction((tx) => {
    validateInput(input)
    const { bulkProductId, unitProductId, unitsPerBulk, bulkQuantity, unitQuantity } = input

    const bulk = tx.select().from(products).where(eq(products.id, bulkProductId)).get()
    if (!bulk) {
      throw new RepackValidationError('The product to repack no longer exists')
    }
    const unit = tx.select().from(products).where(eq(products.id, unitProductId)).get()
    if (!unit) {
      throw new RepackValidationError('The Into product no longer exists')
    }
    for (const product of [bulk, unit]) {
      if (!product.isActive) {
        throw new RepackValidationError(`${product.name} is inactive and cannot be repacked`)
      }
    }
    if (bulk.stock < bulkQuantity) {
      throw new InsufficientStockError(bulk.name, bulk.stock, bulkQuantity)
    }

    const now = new Date().toISOString()
    tx.insert(productRepacks)
      .values({ bulkProductId, unitProductId, unitsPerBulk, updatedAt: now })
      .onConflictDoUpdate({
        target: productRepacks.bulkProductId,
        set: { unitProductId, unitsPerBulk, updatedAt: now }
      })
      .run()

    const result: RepackResult = {
      bulk: { ...bulk, stock: bulk.stock - bulkQuantity, updatedAt: now },
      unit: { ...unit, stock: unit.stock + unitQuantity, updatedAt: now }
    }
    const referenceId = randomUUID()
    changeStock(tx, {
      productId: bulkProductId,
      quantity: -bulkQuantity,
      type: 'REPACK',
      referenceId,
      now
    })
    changeStock(tx, {
      productId: unitProductId,
      quantity: unitQuantity,
      type: 'REPACK',
      referenceId,
      now
    })
    return result
  })
}
