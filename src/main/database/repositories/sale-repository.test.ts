import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { eq, sql } from 'drizzle-orm'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { products, sales, saleItems, stockTransactions } from '../schema'
import { createProduct, updateProduct } from './product-repository'
import {
  completeSale,
  EmptyCartError,
  InsufficientStockError,
  ProductNotAvailableError,
  SaleValidationError
} from './sale-repository'
import { ProductNotFoundError } from './product-repository'
import { createMember, MemberNotFoundError } from './member-repository'
import type { SaleLineInput, PaymentMethod } from '../../../shared/sale'

describe('completeSale', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-sale-repo-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  // Insertion order (rowid), so a snapshot taken before and after a failed sale compares exactly.
  function ledgerSnapshot(): (typeof stockTransactions.$inferSelect)[] {
    return client.db
      .select()
      .from(stockTransactions)
      .orderBy(sql`rowid`)
      .all()
  }

  it('completes a single-line sale: decrements stock, records the sale, item, and stock transaction', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coca Cola',
      priceCents: 2000,
      stock: 5
    })

    const line: SaleLineInput = {
      productId: coke.id,
      productName: coke.name,
      unitPriceCents: coke.priceCents,
      quantity: 2
    }
    const sale = completeSale(client.db, [line], 'CASH')

    expect(sale.status).toBe('COMPLETED')
    expect(sale.totalCents).toBe(4000)
    expect(sale.items).toHaveLength(1)
    expect(sale.items[0]).toMatchObject({
      saleId: sale.id,
      productId: coke.id,
      productName: 'Coca Cola',
      priceCents: 2000,
      quantity: 2,
      totalCents: 4000
    })

    const updatedProduct = client.db.select().from(products).where(eq(products.id, coke.id)).get()
    expect(updatedProduct?.stock).toBe(3)

    const stockTxns = client.db
      .select()
      .from(stockTransactions)
      .where(eq(stockTransactions.productId, coke.id))
      .orderBy(sql`rowid`)
      .all()
    expect(stockTxns.map((txn) => [txn.type, txn.quantity, txn.referenceId])).toEqual([
      ['INITIAL', 5, null],
      ['SALE', -2, sale.id]
    ])
  })

  it('completes a multi-line sale and sums the total across lines', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 10
    })
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 10
    })

    const sale = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 2 },
      {
        productId: water.id,
        productName: water.name,
        unitPriceCents: water.priceCents,
        quantity: 3
      }
    ], 'CASH')

    expect(sale.totalCents).toBe(2000 * 2 + 1000 * 3)
    expect(sale.items).toHaveLength(2)

    const savedItems = client.db.select().from(saleItems).where(eq(saleItems.saleId, sale.id)).all()
    expect(savedItems).toHaveLength(2)
  })

  it('rejects an empty cart without writing anything', () => {
    expect(() => completeSale(client.db, [], 'CASH')).toThrow(EmptyCartError)
    expect(client.db.select().from(sales).all()).toHaveLength(0)
  })

  it('rejects a line that would oversell stock, and rolls back the entire sale', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 5
    })
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 1
    })
    const ledgerBefore = ledgerSnapshot()

    expect(() =>
      completeSale(client.db, [
        {
          productId: coke.id,
          productName: coke.name,
          unitPriceCents: coke.priceCents,
          quantity: 2
        },
        {
          productId: water.id,
          productName: water.name,
          unitPriceCents: water.priceCents,
          quantity: 2
        }
      ], 'CASH')
    ).toThrow(InsufficientStockError)

    // Nothing committed at all — including the first, individually-valid line.
    expect(client.db.select().from(sales).all()).toHaveLength(0)
    expect(client.db.select().from(saleItems).all()).toHaveLength(0)
    expect(ledgerSnapshot()).toEqual(ledgerBefore)

    const cokeAfter = client.db.select().from(products).where(eq(products.id, coke.id)).get()
    expect(cokeAfter?.stock).toBe(5)
  })

  it('rejects selling exactly one more unit than is in stock', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 1
    })

    expect(() =>
      completeSale(client.db, [
        {
          productId: water.id,
          productName: water.name,
          unitPriceCents: water.priceCents,
          quantity: 2
        }
      ], 'CASH')
    ).toThrow(InsufficientStockError)
  })

  it('allows selling exactly the remaining stock down to zero', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 2
    })

    const sale = completeSale(client.db, [
      {
        productId: water.id,
        productName: water.name,
        unitPriceCents: water.priceCents,
        quantity: 2
      }
    ], 'CASH')

    expect(sale.totalCents).toBe(2000)
    const after = client.db.select().from(products).where(eq(products.id, water.id)).get()
    expect(after?.stock).toBe(0)
  })

  it('keeps the sale_items price snapshot unchanged after the product price is edited later (spec §14.1)', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 5
    })

    const sale = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
    ], 'CASH')
    expect(sale.items[0].priceCents).toBe(2000)

    client.db.update(products).set({ priceCents: 3500 }).where(eq(products.id, coke.id)).run()

    const persistedItem = client.db
      .select()
      .from(saleItems)
      .where(eq(saleItems.saleId, sale.id))
      .get()
    expect(persistedItem?.priceCents).toBe(2000)
  })

  it('rejects a line with an empty product id', () => {
    expect(() =>
      completeSale(client.db, [
        { productId: '', productName: 'X', unitPriceCents: 100, quantity: 1 }
      ], 'CASH')
    ).toThrow(SaleValidationError)
  })

  it('rejects a line with a non-positive quantity', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    expect(() =>
      completeSale(client.db, [
        {
          productId: water.id,
          productName: water.name,
          unitPriceCents: water.priceCents,
          quantity: 0
        }
      ], 'CASH')
    ).toThrow(SaleValidationError)
  })

  it('rejects a line with a non-integer quantity', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    expect(() =>
      completeSale(client.db, [
        {
          productId: water.id,
          productName: water.name,
          unitPriceCents: water.priceCents,
          quantity: 1.5
        }
      ], 'CASH')
    ).toThrow(SaleValidationError)
  })

  it('rejects a line with a negative unit price', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    expect(() =>
      completeSale(client.db, [
        { productId: water.id, productName: water.name, unitPriceCents: -100, quantity: 1 }
      ], 'CASH')
    ).toThrow(SaleValidationError)
  })

  it('throws ProductNotFoundError for a product id that does not exist', () => {
    expect(() =>
      completeSale(client.db, [
        { productId: 'does-not-exist', productName: 'Ghost', unitPriceCents: 100, quantity: 1 }
      ], 'CASH')
    ).toThrow(ProductNotFoundError)
  })

  it('builds the insufficient-stock error from the authoritative DB product name, not the stale cart-supplied name', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 1
    })
    const line: SaleLineInput = {
      productId: water.id,
      productName: 'Stale Cart Name',
      unitPriceCents: water.priceCents,
      quantity: 2
    }

    expect.assertions(2)
    try {
      completeSale(client.db, [line], 'CASH')
    } catch (err) {
      expect((err as Error).message).toContain('Water')
      expect((err as Error).message).not.toContain('Stale Cart Name')
    }
  })

  it('rejects a sale line for a product that was deactivated after being added to the cart, and rolls back the entire sale', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    updateProduct(client.db, water.id, { isActive: false })
    const ledgerBefore = ledgerSnapshot()

    expect(() =>
      completeSale(client.db, [
        {
          productId: water.id,
          productName: water.name,
          unitPriceCents: water.priceCents,
          quantity: 1
        }
      ], 'CASH')
    ).toThrow(ProductNotAvailableError)

    expect(client.db.select().from(sales).all()).toHaveLength(0)
    expect(client.db.select().from(saleItems).all()).toHaveLength(0)
    expect(ledgerSnapshot()).toEqual(ledgerBefore)

    const waterAfter = client.db.select().from(products).where(eq(products.id, water.id)).get()
    expect(waterAfter?.stock).toBe(5)
  })

  it('records the payment method on the sale', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 1
    }

    const sale = completeSale(client.db, [line], 'QR')

    expect(sale.paymentMethod).toBe('QR')
    const saved = client.db.select().from(sales).where(eq(sales.id, sale.id)).get()
    expect(saved?.paymentMethod).toBe('QR')
  })

  it('rejects an invalid payment method without writing anything', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 1
    }

    expect(() =>
      completeSale(client.db, [line], 'BITCOIN' as unknown as PaymentMethod)
    ).toThrow(SaleValidationError)
    expect(client.db.select().from(sales).all()).toHaveLength(0)
  })

  it('defaults discountCents to 0 when omitted', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 1
    })
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 1
    }

    const sale = completeSale(client.db, [line], 'CASH')

    expect(sale.discountCents).toBe(0)
    expect(sale.totalCents).toBe(1000)
  })

  it('subtracts the discount from the subtotal to produce the total', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 3
    })
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 3
    }

    const sale = completeSale(client.db, [line], 'CARD', 500)

    expect(sale.discountCents).toBe(500)
    expect(sale.totalCents).toBe(2500)
    const saved = client.db.select().from(sales).where(eq(sales.id, sale.id)).get()
    expect(saved?.discountCents).toBe(500)
    expect(saved?.totalCents).toBe(2500)
  })

  it('allows a discount exactly equal to the subtotal, producing a total of zero', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 1
    })
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 1
    }

    const sale = completeSale(client.db, [line], 'CASH', 1000)

    expect(sale.totalCents).toBe(0)
  })

  it('rejects a discount one satang over the subtotal, rolling back the entire sale', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 1
    })
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 1
    }
    const ledgerBefore = ledgerSnapshot()

    expect(() => completeSale(client.db, [line], 'CASH', 1001)).toThrow(SaleValidationError)

    expect(client.db.select().from(sales).all()).toHaveLength(0)
    expect(client.db.select().from(saleItems).all()).toHaveLength(0)
    expect(ledgerSnapshot()).toEqual(ledgerBefore)
    const after = client.db.select().from(products).where(eq(products.id, water.id)).get()
    expect(after?.stock).toBe(1)
  })

  it('rejects a negative discount', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 1
    }

    expect(() => completeSale(client.db, [line], 'CASH', -100)).toThrow(SaleValidationError)
  })

  it('rejects a non-integer discount', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const line: SaleLineInput = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 1
    }

    expect(() => completeSale(client.db, [line], 'CASH', 10.5)).toThrow(SaleValidationError)
  })

  describe('line discounts', () => {
    function lineFor(priceCents: number, quantity: number, discountCents?: number): SaleLineInput {
      const product = createProduct(client.db, {
        barcode: `d-${Math.random()}`,
        name: `Item ${priceCents}`,
        priceCents,
        stock: 10
      })
      return {
        productId: product.id,
        productName: product.name,
        unitPriceCents: product.priceCents,
        quantity,
        ...(discountCents === undefined ? {} : { discountCents })
      }
    }

    it('stores the line discount and a net line total', () => {
      const sale = completeSale(client.db, [lineFor(15000, 2, 2000)], 'CASH')

      expect(sale.items[0]).toMatchObject({ discountCents: 2000, totalCents: 28000 })
      expect(sale.totalCents).toBe(28000)
      const saved = client.db.select().from(saleItems).where(eq(saleItems.saleId, sale.id)).get()
      expect(saved).toMatchObject({
        priceCents: 15000,
        quantity: 2,
        discountCents: 2000,
        totalCents: 28000
      })
    })

    it('applies line, bill and member discounts in order', () => {
      const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })

      // Net subtotal 30000 + 5000 = 35000; bill 3500 -> 31500; member 5% = 1575 -> 29925
      const sale = completeSale(
        client.db,
        [lineFor(15000, 2), lineFor(10000, 1, 5000)],
        'CASH',
        3500,
        member.id
      )

      expect(sale).toMatchObject({
        discountCents: 3500,
        memberDiscountCents: 1575,
        totalCents: 29925
      })
      expect(sale.items.map((item) => [item.discountCents, item.totalCents])).toEqual([
        [0, 30000],
        [5000, 5000]
      ])
    })

    it('treats a missing line discount as 0', () => {
      const sale = completeSale(client.db, [lineFor(15000, 2)], 'CASH')

      expect(sale.items[0]).toMatchObject({ discountCents: 0, totalCents: 30000 })
      const saved = client.db.select().from(saleItems).where(eq(saleItems.saleId, sale.id)).get()
      expect(saved).toMatchObject({ discountCents: 0, totalCents: 30000 })
    })

    it('rejects a line discount that is negative, fractional or above the line total and writes nothing', () => {
      const base = lineFor(15000, 2)
      const ledgerBefore = ledgerSnapshot()

      for (const invalid of [-1, 0.5, 30001]) {
        const sell = (): unknown =>
          completeSale(client.db, [{ ...base, discountCents: invalid }], 'CASH')
        expect(sell).toThrow(SaleValidationError)
        expect(sell).toThrow(`Item discount must be between 0 and the line total, got ${invalid}`)
      }

      expect(client.db.select().from(sales).all()).toHaveLength(0)
      expect(client.db.select().from(saleItems).all()).toHaveLength(0)
      expect(ledgerSnapshot()).toEqual(ledgerBefore)
      const after = client.db.select().from(products).where(eq(products.id, base.productId)).get()
      expect(after?.stock).toBe(10)
    })

    it('allows a fully discounted line', () => {
      const sale = completeSale(client.db, [lineFor(15000, 2, 30000)], 'CASH', 0, null, 0)

      expect(sale).toMatchObject({ totalCents: 0, cashReceivedCents: 0 })
      expect(sale.items[0]).toMatchObject({ discountCents: 30000, totalCents: 0 })
    })
  })

  describe('with a member', () => {
    function sodaLine(stock = 10): SaleLineInput {
      const soda = createProduct(client.db, {
        barcode: '333',
        name: 'Soda',
        priceCents: 3050,
        stock
      })
      return {
        productId: soda.id,
        productName: soda.name,
        unitPriceCents: soda.priceCents,
        quantity: 1
      }
    }

    it('takes 5% of the subtotal after the manual discount, and stores the member on the sale', () => {
      const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
      const line = sodaLine()

      // ฿30.50 with a 12.5% manual discount (381); 5% of 2669 = 133.45 -> 133; 2669 - 133 = 2536
      const sale = completeSale(client.db, [line], 'CASH', 381, member.id)

      expect(sale).toMatchObject({
        memberId: member.id,
        discountCents: 381,
        memberDiscountCents: 133,
        totalCents: 2536
      })
      const saved = client.db.select().from(sales).where(eq(sales.id, sale.id)).get()
      expect(saved).toMatchObject({
        memberId: member.id,
        discountCents: 381,
        memberDiscountCents: 133,
        totalCents: 2536
      })
    })

    it('records no member and a 0 member discount when no member is given', () => {
      const sale = completeSale(client.db, [sodaLine()], 'CASH', 0)

      expect(sale).toMatchObject({ memberId: null, memberDiscountCents: 0, totalCents: 3050 })
      const saved = client.db.select().from(sales).where(eq(sales.id, sale.id)).get()
      expect(saved).toMatchObject({ memberId: null, memberDiscountCents: 0, totalCents: 3050 })
    })

    it('gives a 0 member discount when the manual discount already takes the whole subtotal', () => {
      const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })

      const sale = completeSale(client.db, [sodaLine()], 'CASH', 3050, member.id)

      expect(sale).toMatchObject({ memberDiscountCents: 0, totalCents: 0 })
    })

    it('rolls the whole sale back, stock and ledger included, for an unknown member', () => {
      const line = sodaLine(4)
      const ledgerBefore = ledgerSnapshot()

      expect(() => completeSale(client.db, [line], 'CASH', 0, 'no-such-member')).toThrow(
        MemberNotFoundError
      )

      expect(client.db.select().from(sales).all()).toHaveLength(0)
      expect(client.db.select().from(saleItems).all()).toHaveLength(0)
      expect(ledgerSnapshot()).toEqual(ledgerBefore)
      const after = client.db.select().from(products).where(eq(products.id, line.productId)).get()
      expect(after?.stock).toBe(4)
    })

    it('rejects a blank or non-string member id before writing anything', () => {
      const line = sodaLine()

      expect(() => completeSale(client.db, [line], 'CASH', 0, '  ')).toThrow(SaleValidationError)
      expect(() => completeSale(client.db, [line], 'CASH', 0, 42 as unknown as string)).toThrow(
        SaleValidationError
      )
      expect(client.db.select().from(sales).all()).toHaveLength(0)
    })
  })

  describe('cash received', () => {
    function waterLine(stock = 5): SaleLineInput {
      const water = createProduct(client.db, {
        barcode: '444',
        name: 'Water',
        priceCents: 4000,
        stock
      })
      return {
        productId: water.id,
        productName: water.name,
        unitPriceCents: water.priceCents,
        quantity: 1
      }
    }

    it('records the cash received on a cash sale', () => {
      const sale = completeSale(client.db, [waterLine()], 'CASH', 0, null, 10000)

      expect(sale).toMatchObject({ totalCents: 4000, cashReceivedCents: 10000 })
      const saved = client.db.select().from(sales).where(eq(sales.id, sale.id)).get()
      expect(saved?.cashReceivedCents).toBe(10000)
    })

    it('records null when no cash received is given', () => {
      const sale = completeSale(client.db, [waterLine()], 'CASH')

      expect(sale.cashReceivedCents).toBeNull()
      const saved = client.db.select().from(sales).where(eq(sales.id, sale.id)).get()
      expect(saved?.cashReceivedCents).toBeNull()
    })

    it('rejects cash below the total after both discounts, rolling back the entire sale', () => {
      const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
      const line = waterLine(4)
      const ledgerBefore = ledgerSnapshot()

      // ฿40.00 - ฿10.00 manual = 3000; 5% member discount = 150; total 2850
      expect(() => completeSale(client.db, [line], 'CASH', 1000, member.id, 2849)).toThrow(
        SaleValidationError
      )

      expect(client.db.select().from(sales).all()).toHaveLength(0)
      expect(client.db.select().from(saleItems).all()).toHaveLength(0)
      expect(ledgerSnapshot()).toEqual(ledgerBefore)
      const after = client.db.select().from(products).where(eq(products.id, line.productId)).get()
      expect(after?.stock).toBe(4)

      const exact = completeSale(client.db, [line], 'CASH', 1000, member.id, 2850)
      expect(exact).toMatchObject({ totalCents: 2850, cashReceivedCents: 2850 })
    })

    it('rejects cash received with a payment method other than cash', () => {
      const line = waterLine()

      expect(() => completeSale(client.db, [line], 'QR', 0, null, 10000)).toThrow(
        SaleValidationError
      )
      expect(() => completeSale(client.db, [line], 'CARD', 0, null, 10000)).toThrow(
        SaleValidationError
      )
      expect(client.db.select().from(sales).all()).toHaveLength(0)
    })

    it('rejects cash received that is not a non-negative whole number of satang', () => {
      const line = waterLine()

      for (const invalid of [-1, 1.5, '100' as unknown as number]) {
        expect(() => completeSale(client.db, [line], 'CASH', 0, null, invalid)).toThrow(
          SaleValidationError
        )
      }
      expect(client.db.select().from(sales).all()).toHaveLength(0)
    })

    it('rejects cash received above the largest safe integer, leaving stock unchanged', () => {
      const line = waterLine()

      expect(() => completeSale(client.db, [line], 'CASH', 0, null, 2 ** 53)).toThrow(
        SaleValidationError
      )

      expect(client.db.select().from(sales).all()).toHaveLength(0)
      const after = client.db.select().from(products).where(eq(products.id, line.productId)).get()
      expect(after?.stock).toBe(5)
    })

    it('leaves cash received empty on a sale made before the column existed', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-sale-legacy-'))
      const migrations = path.resolve(__dirname, '../../../../drizzle')
      const legacyMigrations = path.join(dir, 'drizzle-before')
      fs.cpSync(migrations, legacyMigrations, { recursive: true })
      const journalPath = path.join(legacyMigrations, 'meta', '_journal.json')
      const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
        entries: { idx: number }[]
      }
      journal.entries = journal.entries.filter((entry) => entry.idx <= 7)
      fs.writeFileSync(journalPath, JSON.stringify(journal))
      const legacyFile = path.join(dir, 'legacy.db')

      let legacy = createDbClient(legacyFile, legacyMigrations)
      try {
        // The old schema has no cash_received_cents, so the sale is written the way the old app did.
        legacy.sqlite
          .prepare("INSERT INTO sales (id, total_cents, created_at) VALUES ('old-sale', 4000, ?)")
          .run(new Date().toISOString())
        legacy.sqlite.close()

        legacy = createDbClient(legacyFile, migrations)

        const saved = legacy.db.select().from(sales).where(eq(sales.id, 'old-sale')).get()
        expect(saved).toMatchObject({ totalCents: 4000, cashReceivedCents: null })
      } finally {
        legacy.sqlite.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  })

  describe('bill numbers', () => {
    function waterLine(): SaleLineInput {
      const water = createProduct(client.db, {
        barcode: `w-${Math.random()}`,
        name: 'Water',
        priceCents: 1000,
        stock: 5
      })
      return {
        productId: water.id,
        productName: water.name,
        unitPriceCents: water.priceCents,
        quantity: 1
      }
    }

    function storedBillNumber(saleId: string): number | null | undefined {
      return client.db.select().from(sales).where(eq(sales.id, saleId)).get()?.billNumber
    }

    it('numbers consecutive sales 1, 2 and stores the number on the sale row', () => {
      const first = completeSale(client.db, [waterLine()], 'CASH')
      const second = completeSale(client.db, [waterLine()], 'QR')

      expect(first.billNumber).toBe(1)
      expect(second.billNumber).toBe(2)
      expect(storedBillNumber(first.id)).toBe(1)
      expect(storedBillNumber(second.id)).toBe(2)
    })

    it('does not use up a number on a sale that fails', () => {
      const first = completeSale(client.db, [waterLine()], 'CASH')
      expect(() => completeSale(client.db, [{ ...waterLine(), quantity: 99 }], 'CASH')).toThrow(
        InsufficientStockError
      )

      const next = completeSale(client.db, [waterLine()], 'CASH')

      expect(first.billNumber).toBe(1)
      expect(next.billNumber).toBe(2)
    })

    it('numbers sales made before the column existed in the order Sales History showed them', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-sale-bill-legacy-'))
      const migrations = path.resolve(__dirname, '../../../../drizzle')
      const legacyMigrations = path.join(dir, 'drizzle-before')
      fs.cpSync(migrations, legacyMigrations, { recursive: true })
      const journalPath = path.join(legacyMigrations, 'meta', '_journal.json')
      const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
        entries: { idx: number }[]
      }
      journal.entries = journal.entries.filter((entry) => entry.idx <= 8)
      fs.writeFileSync(journalPath, JSON.stringify(journal))
      const legacyFile = path.join(dir, 'legacy.db')

      let legacy = createDbClient(legacyFile, legacyMigrations)
      try {
        // Inserted out of order, with ids out of order and four sales sharing one createdAt.
        const tied = '2026-03-01T10:00:00.000Z'
        const insert = legacy.sqlite.prepare(
          'INSERT INTO sales (id, total_cents, created_at) VALUES (?, 100, ?)'
        )
        insert.run('c', tied)
        insert.run('a', tied)
        insert.run('late', '2026-03-02T10:00:00.000Z')
        insert.run('b', tied)
        insert.run('early', '2026-02-28T10:00:00.000Z')
        insert.run('d', tied)
        legacy.sqlite.close()

        legacy = createDbClient(legacyFile, migrations)

        const numbers = new Map(
          legacy.db
            .select({ id: sales.id, billNumber: sales.billNumber })
            .from(sales)
            .all()
            .map((row) => [row.id, row.billNumber])
        )
        expect(['early', 'a', 'b', 'c', 'd', 'late'].map((id) => numbers.get(id))).toEqual([
          1, 2, 3, 4, 5, 6
        ])

        const product = createProduct(legacy.db, {
          barcode: '999',
          name: 'Water',
          priceCents: 1000,
          stock: 5
        })
        const next = completeSale(
          legacy.db,
          [
            {
              productId: product.id,
              productName: product.name,
              unitPriceCents: product.priceCents,
              quantity: 1
            }
          ],
          'CASH'
        )
        expect(next.billNumber).toBe(7)
      } finally {
        legacy.sqlite.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})
