import { randomUUID } from 'node:crypto'
import { eq, max } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { members, products, sales, saleItems } from '../schema'
import type { SaleLineInput, SaleItemRecord, SaleRecord, PaymentMethod } from '../../../shared/sale'
import { PAYMENT_METHODS } from '../../../shared/sale'
import { Money } from '../../../shared/money'
import { memberDiscountCents } from '../../../shared/member'
import { ProductNotFoundError } from './product-repository'
import { MemberNotFoundError } from './member-repository'
import { changeStock } from './stock-ledger'

export class SaleValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SaleValidationError'
  }
}

export class EmptyCartError extends Error {
  constructor() {
    super('Cannot complete a sale with an empty cart')
    this.name = 'EmptyCartError'
  }
}

export class InsufficientStockError extends Error {
  constructor(productName: string, available: number, requested: number) {
    super(`Not enough stock for "${productName}": ${available} available, ${requested} requested`)
    this.name = 'InsufficientStockError'
  }
}

export class ProductNotAvailableError extends Error {
  constructor(productName: string) {
    super(`${productName} is not available for sale`)
    this.name = 'ProductNotAvailableError'
  }
}

function validateLine(line: SaleLineInput): void {
  if (!line.productId || line.productId.trim().length === 0) {
    throw new SaleValidationError('Sale line is missing a product id')
  }
  if (!Number.isInteger(line.quantity) || line.quantity < 1) {
    throw new SaleValidationError(
      `Sale line quantity must be a positive integer, got ${line.quantity}`
    )
  }
  if (!Number.isInteger(line.unitPriceCents) || line.unitPriceCents < 0) {
    throw new SaleValidationError(
      `Sale line price must be a non-negative integer, got ${line.unitPriceCents}`
    )
  }
  const discountCents = line.discountCents ?? 0
  if (
    !Number.isInteger(discountCents) ||
    discountCents < 0 ||
    discountCents > Money.fromCents(line.unitPriceCents).multiply(line.quantity).cents
  ) {
    throw new SaleValidationError(
      `Item discount must be between 0 and the line total, got ${discountCents}`
    )
  }
}

function validatePaymentMethod(paymentMethod: PaymentMethod): void {
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    throw new SaleValidationError(`Invalid payment method: ${String(paymentMethod)}`)
  }
}

function validateDiscountCents(discountCents: number): void {
  if (!Number.isInteger(discountCents) || discountCents < 0) {
    throw new SaleValidationError(
      `Discount must be a non-negative integer number of satang, got ${discountCents}`
    )
  }
}

function validateMemberId(memberId: string | null): void {
  if (memberId !== null && (typeof memberId !== 'string' || memberId.trim().length === 0)) {
    throw new SaleValidationError(`Invalid member id: ${String(memberId)}`)
  }
}

function validateCashReceivedCents(
  cashReceivedCents: number | null,
  paymentMethod: PaymentMethod
): void {
  if (cashReceivedCents === null) {
    return
  }
  if (paymentMethod !== 'CASH') {
    throw new SaleValidationError('Cash received can only be recorded on a cash sale')
  }
  if (!Number.isSafeInteger(cashReceivedCents) || cashReceivedCents < 0) {
    throw new SaleValidationError(
      `Cash received must be a non-negative integer number of satang, got ${String(cashReceivedCents)}`
    )
  }
}

export function completeSale(
  db: BetterSQLite3Database,
  items: SaleLineInput[],
  paymentMethod: PaymentMethod,
  discountCents: number = 0,
  memberId: string | null = null,
  cashReceivedCents: number | null = null
): SaleRecord {
  if (items.length === 0) {
    throw new EmptyCartError()
  }
  items.forEach(validateLine)
  validatePaymentMethod(paymentMethod)
  validateDiscountCents(discountCents)
  validateMemberId(memberId)
  validateCashReceivedCents(cashReceivedCents, paymentMethod)

  // better-sqlite3 transactions are synchronous: this whole callback runs
  // inside one BEGIN/COMMIT, and throwing anywhere in it rolls everything
  // back, including writes made earlier in the same callback (spec §6.3 /
  // §11: never create a Sale successfully while failing to cut stock, and
  // never leave stock half-changed after a mid-transaction failure). The
  // discount-exceeds-subtotal check below relies on this: it can only run
  // once every line's stock has already been (tentatively) deducted inside
  // this same transaction, and throwing there rolls all of that back too —
  // the same mechanism InsufficientStockError already relies on.
  return db.transaction((tx) => {
    const now = new Date().toISOString()
    const saleId = randomUUID()
    let subtotal = Money.fromCents(0)

    const itemRecords: SaleItemRecord[] = items.map((line) => {
      const product = tx.select().from(products).where(eq(products.id, line.productId)).get()
      if (!product) {
        throw new ProductNotFoundError(line.productId)
      }
      if (!product.isActive) {
        throw new ProductNotAvailableError(product.name)
      }
      if (product.stock < line.quantity) {
        throw new InsufficientStockError(product.name, product.stock, line.quantity)
      }

      // Global Constraints: money math always goes through Money, never raw
      // +/* on cents.
      const lineDiscountCents = line.discountCents ?? 0
      const lineTotal = Money.fromCents(line.unitPriceCents)
        .multiply(line.quantity)
        .subtract(Money.fromCents(lineDiscountCents))
      const lineTotalCents = lineTotal.cents
      subtotal = subtotal.add(lineTotal)

      changeStock(tx, {
        productId: line.productId,
        quantity: -line.quantity,
        type: 'SALE',
        referenceId: saleId,
        now
      })

      return {
        id: randomUUID(),
        saleId,
        productId: line.productId,
        productName: line.productName,
        priceCents: line.unitPriceCents,
        quantity: line.quantity,
        discountCents: lineDiscountCents,
        totalCents: lineTotalCents
      }
    })

    if (discountCents > subtotal.cents) {
      throw new SaleValidationError(
        `Discount (${discountCents}) cannot exceed the subtotal (${subtotal.cents})`
      )
    }
    // The member discount is always recomputed here from memberId; the renderer's figure is
    // only a preview. An unknown member throws and rolls the whole sale back.
    if (memberId !== null && !tx.select().from(members).where(eq(members.id, memberId)).get()) {
      throw new MemberNotFoundError(memberId)
    }
    const memberDiscount =
      memberId === null ? 0 : memberDiscountCents(subtotal.cents, discountCents)
    const total = subtotal
      .subtract(Money.fromCents(discountCents))
      .subtract(Money.fromCents(memberDiscount))
    // Like the discount check: throwing here rolls back the stock already deducted above.
    if (cashReceivedCents !== null && cashReceivedCents < total.cents) {
      throw new SaleValidationError(
        `Cash received (${cashReceivedCents}) is less than the total (${total.cents})`
      )
    }

    const lastBillNumber = tx
      .select({ value: max(sales.billNumber) })
      .from(sales)
      .get()?.value
    const billNumber = (lastBillNumber ?? 0) + 1

    tx.insert(sales)
      .values({
        id: saleId,
        billNumber,
        totalCents: total.cents,
        status: 'COMPLETED',
        paymentMethod,
        discountCents,
        memberId,
        memberDiscountCents: memberDiscount,
        cashReceivedCents,
        createdAt: now
      })
      .run()

    itemRecords.forEach((item) => {
      tx.insert(saleItems).values(item).run()
    })

    return {
      id: saleId,
      billNumber,
      totalCents: total.cents,
      status: 'COMPLETED',
      paymentMethod,
      discountCents,
      memberId,
      memberDiscountCents: memberDiscount,
      cashReceivedCents,
      createdAt: now,
      items: itemRecords
    }
  })
}
