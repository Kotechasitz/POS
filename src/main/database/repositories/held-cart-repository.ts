import { randomUUID } from 'node:crypto'
import { asc, eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { heldCarts, members, products } from '../schema'
import {
  DISCOUNT_MODES,
  type DiscountMode,
  type HeldCartChange,
  type HeldCartLine,
  type HeldDiscount,
  type HeldCartSummary,
  type HoldCartInput,
  type ResumeHeldCartResult,
  type ResumedCartItem
} from '../../../shared/heldCart'
import { Money } from '../../../shared/money'
import { isObject } from '../../../shared/validation'
import { ProductNotFoundError } from './product-repository'
import { MemberNotFoundError } from './member-repository'

// items_json keeps only ids, so a product that has since gone has no name to show.
const MISSING_PRODUCT_NAME = 'Unknown product'

type HeldCartRow = typeof heldCarts.$inferSelect

export class HeldCartValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HeldCartValidationError'
  }
}

export class HeldCartNotFoundError extends Error {
  constructor() {
    super('This held cart no longer exists')
    this.name = 'HeldCartNotFoundError'
  }
}

function isHeldDiscount(value: unknown): value is HeldDiscount {
  return (
    isObject(value) &&
    DISCOUNT_MODES.includes(value.mode as DiscountMode) &&
    typeof value.input === 'string'
  )
}

// The input comes straight from the renderer, so every field is checked before it is used.
function validateInput(input: unknown): HoldCartInput {
  if (!isObject(input)) {
    throw new HeldCartValidationError('Held cart input is missing')
  }
  const { label, memberId, discount, items } = input
  if (typeof label !== 'string') {
    throw new HeldCartValidationError('Held cart label must be text')
  }
  if (memberId !== null && (typeof memberId !== 'string' || memberId.trim().length === 0)) {
    throw new HeldCartValidationError(`Invalid member id: ${String(memberId)}`)
  }
  if (!isHeldDiscount(discount)) {
    throw new HeldCartValidationError('Invalid held cart discount')
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new HeldCartValidationError('Cannot hold an empty cart')
  }
  const seen = new Set<string>()
  const lines: HeldCartLine[] = items.map((line: unknown) => {
    if (!isObject(line) || typeof line.productId !== 'string' || line.productId.trim() === '') {
      throw new HeldCartValidationError('Held cart line is missing a product id')
    }
    const { productId, quantity, unitPriceCents } = line
    if (!Number.isSafeInteger(quantity) || (quantity as number) < 1) {
      throw new HeldCartValidationError(
        `Held cart quantity must be a positive integer, got ${String(quantity)}`
      )
    }
    if (!Number.isSafeInteger(unitPriceCents) || (unitPriceCents as number) < 0) {
      throw new HeldCartValidationError(
        `Held cart price must be a non-negative integer, got ${String(unitPriceCents)}`
      )
    }
    if (seen.has(productId)) {
      throw new HeldCartValidationError(`Product ${productId} appears twice in the held cart`)
    }
    seen.add(productId)
    const { discount: lineDiscount } = line
    if (lineDiscount !== undefined && !isHeldDiscount(lineDiscount)) {
      throw new HeldCartValidationError('Invalid held cart line discount')
    }
    return {
      productId,
      quantity: quantity as number,
      unitPriceCents: unitPriceCents as number,
      ...(lineDiscount && { discount: { mode: lineDiscount.mode, input: lineDiscount.input } })
    }
  })
  return {
    label: label.trim(),
    memberId,
    discount: { mode: discount.mode, input: discount.input },
    items: lines
  }
}

function toSummary(row: HeldCartRow): HeldCartSummary {
  const lines = JSON.parse(row.itemsJson) as HeldCartLine[]
  return {
    id: row.id,
    label: row.label,
    itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
    totalCents: lines.reduce(
      (sum, line) => sum.add(Money.fromCents(line.unitPriceCents).multiply(line.quantity)),
      Money.fromCents(0)
    ).cents,
    heldAt: row.heldAt
  }
}

// Oldest first; rowid breaks ties between carts held in the same millisecond.
export function listHeldCarts(db: BetterSQLite3Database): HeldCartSummary[] {
  return db
    .select()
    .from(heldCarts)
    .orderBy(asc(heldCarts.heldAt), asc(sql`rowid`))
    .all()
    .map(toSummary)
}

export function holdCart(db: BetterSQLite3Database, input: unknown): HeldCartSummary {
  const valid = validateInput(input)
  return db.transaction((tx) => {
    for (const line of valid.items) {
      if (!tx.select().from(products).where(eq(products.id, line.productId)).get()) {
        throw new ProductNotFoundError(line.productId)
      }
    }
    if (
      valid.memberId !== null &&
      !tx.select().from(members).where(eq(members.id, valid.memberId)).get()
    ) {
      throw new MemberNotFoundError(valid.memberId)
    }
    const row: HeldCartRow = {
      id: randomUUID(),
      label: valid.label.length > 0 ? valid.label : null,
      memberId: valid.memberId,
      discountMode: valid.discount.mode,
      discountInput: valid.discount.input,
      itemsJson: JSON.stringify(valid.items),
      heldAt: new Date().toISOString()
    }
    tx.insert(heldCarts).values(row).run()
    return toSummary(row)
  })
}

// Reading and deleting in one transaction means a second resume of the same cart finds nothing.
// A cart with nothing left to sell stays held so the cashier can decide to discard it.
export function resumeHeldCart(db: BetterSQLite3Database, id: string): ResumeHeldCartResult {
  return db.transaction((tx) => {
    const row = tx.select().from(heldCarts).where(eq(heldCarts.id, id)).get()
    if (!row) {
      throw new HeldCartNotFoundError()
    }

    const items: ResumedCartItem[] = []
    const changes: HeldCartChange[] = []
    for (const line of JSON.parse(row.itemsJson) as HeldCartLine[]) {
      const product = tx.select().from(products).where(eq(products.id, line.productId)).get()
      if (!product) {
        changes.push({ type: 'REMOVED', productName: MISSING_PRODUCT_NAME, reason: 'MISSING' })
        continue
      }
      if (!product.isActive) {
        changes.push({ type: 'REMOVED', productName: product.name, reason: 'INACTIVE' })
        continue
      }
      if (product.stock <= 0) {
        changes.push({ type: 'REMOVED', productName: product.name, reason: 'OUT_OF_STOCK' })
        continue
      }
      const quantity = Math.min(line.quantity, product.stock)
      if (quantity < line.quantity) {
        changes.push({
          type: 'REDUCED',
          productName: product.name,
          from: line.quantity,
          to: quantity
        })
      }
      if (product.priceCents !== line.unitPriceCents) {
        changes.push({
          type: 'REPRICED',
          productName: product.name,
          fromCents: line.unitPriceCents,
          toCents: product.priceCents
        })
      }
      items.push({
        productId: product.id,
        barcode: product.barcode,
        name: product.name,
        unitPriceCents: product.priceCents,
        stock: product.stock,
        quantity,
        ...(line.discount && { discount: line.discount })
      })
    }

    if (items.length === 0) {
      return { status: 'NOTHING_SELLABLE', changes }
    }

    const member =
      row.memberId === null
        ? undefined
        : tx
            .select({ id: members.id, name: members.name, phone: members.phone })
            .from(members)
            .where(eq(members.id, row.memberId))
            .get()
    tx.delete(heldCarts).where(eq(heldCarts.id, id)).run()
    return {
      status: 'RESUMED',
      items,
      discount: { mode: row.discountMode as DiscountMode, input: row.discountInput },
      member: member ?? null,
      changes
    }
  })
}

// productId → units held across every cart. A cart or line that can't be read is skipped, not thrown.
export function getHeldQuantities(db: BetterSQLite3Database): Record<string, number> {
  const held: Record<string, number> = {}
  for (const { itemsJson } of db.select({ itemsJson: heldCarts.itemsJson }).from(heldCarts).all()) {
    let lines: unknown
    try {
      lines = JSON.parse(itemsJson)
    } catch {
      continue
    }
    if (!Array.isArray(lines)) {
      continue
    }
    for (const line of lines as unknown[]) {
      if (
        isObject(line) &&
        typeof line.productId === 'string' &&
        Number.isSafeInteger(line.quantity) &&
        (line.quantity as number) > 0
      ) {
        held[line.productId] = (held[line.productId] ?? 0) + (line.quantity as number)
      }
    }
  }
  return held
}

export function discardHeldCart(db: BetterSQLite3Database, id: string): void {
  db.delete(heldCarts).where(eq(heldCarts.id, id)).run()
}
