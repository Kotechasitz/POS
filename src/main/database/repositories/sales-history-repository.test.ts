import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { eq } from 'drizzle-orm'
import { sales, saleVoids, products, stockTransactions } from '../schema'
import { createDbClient, type DbClient } from '../client'
import { createProduct, getProductById, ProductNotFoundError } from './product-repository'
import { completeSale, SaleValidationError } from './sale-repository'
import { createMember } from './member-repository'
import {
  listSales,
  getBillNumbers,
  getSaleWithItems,
  voidSale,
  SaleNotFoundError,
  SaleAlreadyVoidError
} from './sales-history-repository'
import { createReturn } from './return-repository'
import type { SaleLineInput, SaleRecord } from '../../../shared/sale'
import type { ReturnLineInput } from '../../../shared/returns'

function returnLines(client: DbClient, sale: SaleRecord, lines: ReturnLineInput[]): number {
  return createReturn(client.db, {
    saleId: sale.id,
    reason: 'Customer changed their mind',
    refundMethod: 'CASH',
    lines
  }).refundCents
}

describe('listSales', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-sales-history-repo-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    vi.useRealTimers()
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('returns an empty array when there are no sales', () => {
    expect(listSales(client.db)).toEqual([])
  })

  it('shows the stored bill number even when the clock went back between sales', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const line = {
      productId: coke.id,
      productName: coke.name,
      unitPriceCents: coke.priceCents,
      quantity: 1
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'))
    const first = completeSale(client.db, [line], 'CASH')
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const second = completeSale(client.db, [line], 'CASH')

    expect([first.billNumber, second.billNumber]).toEqual([1, 2])
    // Display order is still newest createdAt first.
    expect(listSales(client.db).map((row) => [row.id, row.billNumber])).toEqual([
      [first.id, 1],
      [second.id, 2]
    ])
  })

  it('assigns sequential bill numbers in creation order and lists newest first', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const first = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
    ], 'CASH')
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'))
    const second = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 2 }
    ], 'CASH')

    const list = listSales(client.db)
    expect(list).toHaveLength(2)
    // Newest first:
    expect(list[0]).toMatchObject({ id: second.id, billNumber: 2 })
    expect(list[1]).toMatchObject({ id: first.id, billNumber: 1 })
  })

  it('lists sales with the same createdAt by bill number, highest first', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const line = {
      productId: coke.id,
      productName: coke.name,
      unitPriceCents: coke.priceCents,
      quantity: 1
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const created = Array.from({ length: 5 }, () => completeSale(client.db, [line], 'CASH'))

    const list = listSales(client.db)
    expect(list.map((row) => row.billNumber)).toEqual([5, 4, 3, 2, 1])
    expect(list.map((row) => row.id)).toEqual(created.map((sale) => sale.id).reverse())
  })

  it('reports the correct item count per sale', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 50
    })

    const twoLineSale = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 },
      {
        productId: water.id,
        productName: water.name,
        unitPriceCents: water.priceCents,
        quantity: 1
      }
    ], 'CASH')
    const oneLineSale = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
    ], 'CASH')

    const list = listSales(client.db)
    const twoLine = list.find((s) => s.id === twoLineSale.id)
    const oneLine = list.find((s) => s.id === oneLineSale.id)
    expect(twoLine?.itemCount).toBe(2)
    expect(oneLine?.itemCount).toBe(1)
  })

  it("includes each sale's status and payment method", () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
    ], 'QR')

    const [row] = listSales(client.db)
    expect(row.status).toBe('COMPLETED')
    expect(row.paymentMethod).toBe('QR')
  })

  it("includes each sale's discount, 0 when none was given", () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const line = {
      productId: coke.id,
      productName: coke.name,
      unitPriceCents: coke.priceCents,
      quantity: 2
    }
    const full = completeSale(client.db, [line], 'CASH')
    const discounted = completeSale(client.db, [line], 'CASH', 500)

    const list = listSales(client.db)
    expect(list.find((row) => row.id === full.id)).toMatchObject({
      totalCents: 4000,
      discountCents: 0
    })
    expect(list.find((row) => row.id === discounted.id)).toMatchObject({
      totalCents: 3500,
      discountCents: 500
    })
  })

  it("includes each sale's member discount, name and phone, null when there is no member", () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
    const line = {
      productId: coke.id,
      productName: coke.name,
      unitPriceCents: coke.priceCents,
      quantity: 2
    }
    const plain = completeSale(client.db, [line], 'CASH')
    const withMember = completeSale(client.db, [line, line], 'CASH', 0, member.id)

    const list = listSales(client.db)
    expect(list).toHaveLength(2)
    expect(list.find((row) => row.id === plain.id)).toMatchObject({
      memberDiscountCents: 0,
      memberName: null,
      memberPhone: null
    })
    expect(list.find((row) => row.id === withMember.id)).toMatchObject({
      itemCount: 2,
      totalCents: 7600,
      memberDiscountCents: 400,
      memberName: 'Somchai',
      memberPhone: '0812345678'
    })
  })

  it('reports each sale as not, partly or fully returned with its refunds, keeping the order', () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 50 })
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 50 })
    const lineOf = (quantity: number, product = coke): SaleLineInput => ({
      productId: product.id,
      productName: product.name,
      unitPriceCents: product.priceCents,
      quantity
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const none = completeSale(client.db, [lineOf(1)], 'CASH')
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'))
    const partly = completeSale(client.db, [lineOf(3)], 'CASH')
    vi.setSystemTime(new Date('2026-01-03T00:00:00.000Z'))
    const fully = completeSale(client.db, [lineOf(2), lineOf(1, water)], 'CASH', 300)
    const orderBefore = listSales(client.db).map((row) => row.id)
    vi.setSystemTime(new Date('2026-01-04T00:00:00.000Z'))
    returnLines(client, partly, [{ saleItemId: partly.items[0].id, quantity: 1, restock: true }])
    // Two separate returns of the two lines, so a direct join would double the rows.
    const firstRefund = returnLines(client, fully, [
      { saleItemId: fully.items[0].id, quantity: 2, restock: true }
    ])
    const secondRefund = returnLines(client, fully, [
      { saleItemId: fully.items[1].id, quantity: 1, restock: false }
    ])

    const list = listSales(client.db)

    expect(list.map((row) => row.id)).toEqual(orderBefore)
    expect(list.map((row) => [row.id, row.itemCount, row.returnState, row.refundedCents])).toEqual([
      [fully.id, 2, 'FULL', fully.totalCents],
      [partly.id, 1, 'PARTIAL', 2000],
      [none.id, 1, 'NONE', 0]
    ])
    expect(firstRefund + secondRefund).toBe(fully.totalCents)
  })

  it('sums line discounts per bill', () => {
    const food = createProduct(client.db, {
      barcode: '111',
      name: 'Food',
      priceCents: 10000,
      stock: 50
    })
    const toy = createProduct(client.db, {
      barcode: '222',
      name: 'Toy',
      priceCents: 10000,
      stock: 50
    })
    const lineOf = (
      product: typeof food,
      quantity: number,
      discountCents?: number
    ): SaleLineInput => ({
      productId: product.id,
      productName: product.name,
      unitPriceCents: product.priceCents,
      quantity,
      ...(discountCents === undefined ? {} : { discountCents })
    })
    const discounted = completeSale(
      client.db,
      [lineOf(food, 2, 2000), lineOf(toy, 1, 5000)],
      'CASH'
    )
    const plain = completeSale(client.db, [lineOf(food, 1)], 'CASH')
    // Two returns of the same line: a direct join on returns or return lines would count it twice.
    returnLines(client, discounted, [
      { saleItemId: discounted.items[0].id, quantity: 1, restock: true }
    ])
    returnLines(client, discounted, [
      { saleItemId: discounted.items[0].id, quantity: 1, restock: true }
    ])

    const list = listSales(client.db)
    expect(list.find((row) => row.id === discounted.id)).toMatchObject({
      lineDiscountCents: 7000,
      returnState: 'PARTIAL'
    })
    expect(list.find((row) => row.id === plain.id)).toMatchObject({ lineDiscountCents: 0 })
  })
})

describe('getSaleWithItems', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(
      os.tmpdir(),
      `pos-sales-history-repo-detail-${Date.now()}-${Math.random()}.db`
    )
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('returns the full sale record with its line items', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const sale = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 3 }
    ], 'CASH')

    const detail = getSaleWithItems(client.db, sale.id)
    expect(detail?.totalCents).toBe(6000)
    expect(detail?.status).toBe('COMPLETED')
    expect(detail?.paymentMethod).toBe('CASH')
    expect(detail?.discountCents).toBe(0)
    expect(detail).toMatchObject({
      billNumber: 1,
      memberId: null,
      memberDiscountCents: 0,
      memberName: null,
      memberPhone: null
    })
    expect(detail?.items).toHaveLength(1)
    expect(detail?.items[0]).toMatchObject({ productName: 'Coke', quantity: 3, totalCents: 6000 })
  })

  it("includes the member's id, discount, name and phone for a member sale", () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
    const sale = completeSale(
      client.db,
      [
        { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
      ],
      'CASH',
      0,
      member.id
    )

    expect(getSaleWithItems(client.db, sale.id)).toMatchObject({
      totalCents: 1900,
      memberId: member.id,
      memberDiscountCents: 100,
      memberName: 'Somchai',
      memberPhone: '0812345678'
    })
  })

  it('includes the cash received, null when none was recorded', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const line = {
      productId: coke.id,
      productName: coke.name,
      unitPriceCents: coke.priceCents,
      quantity: 2
    }
    const cash = completeSale(client.db, [line], 'CASH', 0, null, 5000)
    const qr = completeSale(client.db, [line], 'QR')

    expect(getSaleWithItems(client.db, cash.id)?.cashReceivedCents).toBe(5000)
    expect(getSaleWithItems(client.db, qr.id)?.cashReceivedCents).toBeNull()
  })

  it('returns undefined for a sale id that does not exist', () => {
    expect(getSaleWithItems(client.db, 'does-not-exist')).toBeUndefined()
  })

  it('includes every return oldest first with product names, and none for a sale without returns', () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 50 })
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 50 })
    const sale = completeSale(
      client.db,
      [
        { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 2 },
        { productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 1 }
      ],
      'CASH'
    )
    const plain = completeSale(
      client.db,
      [{ productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }],
      'CASH'
    )
    returnLines(client, sale, [{ saleItemId: sale.items[0].id, quantity: 1, restock: true }])
    returnLines(client, sale, [
      { saleItemId: sale.items[0].id, quantity: 1, restock: true },
      { saleItemId: sale.items[1].id, quantity: 1, restock: false }
    ])

    const detail = getSaleWithItems(client.db, sale.id)

    expect(detail?.returns).toEqual([
      expect.objectContaining({
        refundCents: 2000,
        reason: 'Customer changed their mind',
        refundMethod: 'CASH',
        items: [expect.objectContaining({ productName: 'Coke', quantity: 1, restocked: true })]
      }),
      expect.objectContaining({
        refundCents: 3000,
        items: [
          expect.objectContaining({ productName: 'Coke', quantity: 1, restocked: true }),
          expect.objectContaining({ productName: 'Water', quantity: 1, restocked: false })
        ]
      })
    ])
    expect(getSaleWithItems(client.db, plain.id)?.returns).toEqual([])
  })

  it('omits voidReason/voidedAt for a sale that was never voided', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const sale = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
    ], 'CASH')

    const detail = getSaleWithItems(client.db, sale.id)
    expect(detail?.voidReason).toBeUndefined()
    expect(detail?.voidedAt).toBeUndefined()
  })

  it('includes voidReason/voidedAt once a sale_voids row exists for it', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const sale = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
    ], 'CASH')
    client.db
      .insert(saleVoids)
      .values({ id: 'void-1', saleId: sale.id, reason: 'Customer changed their mind', voidedAt: '2026-09-06T10:00:00.000Z' })
      .run()
    client.db.update(sales).set({ status: 'VOID' }).where(eq(sales.id, sale.id)).run()

    const detail = getSaleWithItems(client.db, sale.id)
    expect(detail?.status).toBe('VOID')
    expect(detail?.voidReason).toBe('Customer changed their mind')
    expect(detail?.voidedAt).toBe('2026-09-06T10:00:00.000Z')
  })
})

describe('voidSale', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-sales-history-repo-void-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('keeps the member and member discount recorded on a voided sale', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
    const sale = completeSale(
      client.db,
      [
        {
          productId: water.id,
          productName: water.name,
          unitPriceCents: water.priceCents,
          quantity: 1
        }
      ],
      'CASH',
      0,
      member.id
    )

    const voided = voidSale(client.db, sale.id, 'Wrong item')

    expect(voided).toMatchObject({ status: 'VOID', memberId: member.id, memberDiscountCents: 50 })
    expect(getSaleWithItems(client.db, sale.id)).toMatchObject({
      status: 'VOID',
      memberDiscountCents: 50,
      memberName: 'Somchai'
    })
  })

  it('keeps the bill number of a voided sale', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const line = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 1
    }
    const first = completeSale(client.db, [line], 'CASH')
    const second = completeSale(client.db, [line], 'CASH')

    const voided = voidSale(client.db, first.id, 'Wrong item')

    expect(voided.billNumber).toBe(1)
    expect(getSaleWithItems(client.db, first.id)?.billNumber).toBe(1)
    const listed = new Map(listSales(client.db).map((row) => [row.id, row.billNumber]))
    expect(listed).toEqual(
      new Map([
        [first.id, 1],
        [second.id, 2]
      ])
    )
  })

  it('voids a completed sale: sets status, records the reason, and returns stock', () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 10
    })
    const sale = completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 3 }],
      'CASH'
    )
    const stockAfterSale = getProductById(client.db, water.id)?.stock
    expect(stockAfterSale).toBe(7)

    const voided = voidSale(client.db, sale.id, 'Customer changed their mind')

    expect(voided.status).toBe('VOID')
    expect(voided.voidReason).toBe('Customer changed their mind')
    expect(voided.voidedAt).toBeDefined()

    const stockAfterVoid = getProductById(client.db, water.id)?.stock
    expect(stockAfterVoid).toBe(10)

    const voidRows = client.db.select().from(saleVoids).where(eq(saleVoids.saleId, sale.id)).all()
    expect(voidRows).toHaveLength(1)
    expect(voidRows[0].reason).toBe('Customer changed their mind')

    const returnTxns = client.db
      .select()
      .from(stockTransactions)
      .where(eq(stockTransactions.referenceId, sale.id))
      .all()
      .filter((txn) => txn.type === 'VOID')
    expect(returnTxns).toHaveLength(1)
    expect(returnTxns[0]).toMatchObject({ productId: water.id, quantity: 3, type: 'VOID' })
  })

  it('voids a multi-line sale, returning stock for every line', () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 10 })
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 10 })
    const sale = completeSale(
      client.db,
      [
        { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 2 },
        { productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 4 }
      ],
      'CASH'
    )

    voidSale(client.db, sale.id, 'Wrong order')

    expect(getProductById(client.db, coke.id)?.stock).toBe(10)
    expect(getProductById(client.db, water.id)?.stock).toBe(10)
    const returnTxns = client.db
      .select()
      .from(stockTransactions)
      .where(eq(stockTransactions.referenceId, sale.id))
      .all()
      .filter((txn) => txn.type === 'VOID')
    expect(returnTxns).toHaveLength(2)
  })

  it('rejects voiding with an empty reason, writing nothing', () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 5 })
    const sale = completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 1 }],
      'CASH'
    )
    const stockBeforeVoid = getProductById(client.db, water.id)?.stock

    expect(() => voidSale(client.db, sale.id, '   ')).toThrow(SaleValidationError)

    const unchanged = getSaleWithItems(client.db, sale.id)
    expect(unchanged?.status).toBe('COMPLETED')
    expect(client.db.select().from(saleVoids).where(eq(saleVoids.saleId, sale.id)).all()).toHaveLength(0)
    expect(getProductById(client.db, water.id)?.stock).toBe(stockBeforeVoid)
  })

  it('refuses to void a bill that has returns, leaving stock and status alone', () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 10 })
    const sale = completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 3 }],
      'CASH'
    )
    returnLines(client, sale, [{ saleItemId: sale.items[0].id, quantity: 1, restock: true }])

    expect(() => voidSale(client.db, sale.id, 'Wrong item')).toThrow(
      new SaleValidationError('Bill #1 has returns and cannot be voided')
    )

    expect(getProductById(client.db, water.id)?.stock).toBe(8)
    expect(getSaleWithItems(client.db, sale.id)?.status).toBe('COMPLETED')
    expect(client.db.select().from(saleVoids).where(eq(saleVoids.saleId, sale.id)).all()).toHaveLength(0)
  })

  it('throws SaleNotFoundError for a sale id that does not exist', () => {
    expect(() => voidSale(client.db, 'does-not-exist', 'Some reason')).toThrow(SaleNotFoundError)
  })

  it('rejects voiding an already-void sale, and does not double-return stock', () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 10 })
    const sale = completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 3 }],
      'CASH'
    )
    voidSale(client.db, sale.id, 'First void')

    expect(() => voidSale(client.db, sale.id, 'Trying again')).toThrow(SaleAlreadyVoidError)

    expect(getProductById(client.db, water.id)?.stock).toBe(10)
    expect(client.db.select().from(saleVoids).where(eq(saleVoids.saleId, sale.id)).all()).toHaveLength(1)
  })

  it('rolls back the entire void when a line references a product that no longer exists, leaving earlier lines\' stock untouched', () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 10 })
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 10 })
    const sale = completeSale(
      client.db,
      [
        { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 2 },
        { productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 4 }
      ],
      'CASH'
    )
    // Simulate a corrupted/inconsistent database (products are never
    // hard-deleted by any normal app code path) to force a genuine
    // mid-transaction failure on the second line, after the first
    // line's stock update has already run inside the same transaction —
    // proving the whole thing rolls back together, not just the failing
    // line. FK enforcement (client.ts sets PRAGMA foreign_keys = ON) would
    // otherwise block this hard-delete since sale_items.product_id still
    // references it — toggle it off for just this one deliberately-illegal
    // setup statement, then back on before exercising voidSale itself.
    client.sqlite.pragma('foreign_keys = OFF')
    client.db.delete(products).where(eq(products.id, water.id)).run()
    client.sqlite.pragma('foreign_keys = ON')

    expect(() => voidSale(client.db, sale.id, 'Testing rollback')).toThrow(ProductNotFoundError)

    expect(getProductById(client.db, coke.id)?.stock).toBe(8)
    const unchanged = getSaleWithItems(client.db, sale.id)
    expect(unchanged?.status).toBe('COMPLETED')
    expect(client.db.select().from(saleVoids).where(eq(saleVoids.saleId, sale.id)).all()).toHaveLength(0)
    expect(
      client.db
        .select()
        .from(stockTransactions)
        .where(eq(stockTransactions.referenceId, sale.id))
        .all()
        .filter((txn) => txn.type === 'VOID')
    ).toHaveLength(0)
  })
})

describe('getBillNumbers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(
      os.tmpdir(),
      `pos-sales-history-repo-bills-${Date.now()}-${Math.random()}.db`
    )
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  function insertSale(id: string, createdAt: string, billNumber: number): void {
    client.db
      .insert(sales)
      .values({
        id,
        totalCents: 100,
        status: 'COMPLETED',
        paymentMethod: 'CASH',
        discountCents: 0,
        billNumber,
        createdAt
      })
      .run()
  }

  it('returns the stored bill numbers, matching listSales, even when they disagree with createdAt order', () => {
    insertSale('a', '2026-03-02T10:00:00.000Z', 1)
    insertSale('b', '2026-03-01T10:00:00.000Z', 2)
    insertSale('c', '2026-03-01T10:00:00.000Z', 3)
    const expected = new Map(listSales(client.db).map((sale) => [sale.id, sale.billNumber]))

    const actual = getBillNumbers(client.db, new Set(['a', 'b', 'c']))

    expect(actual).toEqual(
      new Map([
        ['a', 1],
        ['b', 2],
        ['c', 3]
      ])
    )
    expect(actual).toEqual(expected)
  })

  it('returns only the requested sales, ignoring unknown ids', () => {
    insertSale('a', '2026-03-01T10:00:00.000Z', 1)
    insertSale('b', '2026-03-02T10:00:00.000Z', 2)

    expect(getBillNumbers(client.db, new Set(['b', 'missing']))).toEqual(new Map([['b', 2]]))
  })

  it('does not query when no sale ids are requested', () => {
    const selectSpy = vi.spyOn(client.db, 'select')

    expect(getBillNumbers(client.db, new Set())).toEqual(new Map())
    expect(selectSpy).not.toHaveBeenCalled()
  })

  it('handles more ids than SQLite allows in one statement', () => {
    client.db.transaction(() => {
      for (let n = 1; n <= 1200; n++) {
        insertSale(`sale-${n}`, '2026-03-01T10:00:00.000Z', n)
      }
    })
    const unknownIds = Array.from({ length: 32000 }, (_, n) => `missing-${n}`)
    const realIds = Array.from({ length: 1200 }, (_, n) => `sale-${n + 1}`)

    const actual = getBillNumbers(client.db, new Set([...unknownIds, ...realIds]))

    expect(actual.size).toBe(1200)
    expect(actual.get('sale-1')).toBe(1)
    expect(actual.get('sale-501')).toBe(501)
    expect(actual.get('sale-1200')).toBe(1200)
  })
})
