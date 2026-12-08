import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { sales } from '../schema'
import { createProduct, updateProduct } from './product-repository'
import { completeSale } from './sale-repository'
import { createReturn } from './return-repository'
import { receiveStock, remainingByReceipt, updateReceiptDetails } from './receiving-repository'
import { writeOffStock } from './write-off-repository'
import {
  getDashboardStats,
  getSalesChartData,
  getPaymentMethodBreakdown,
  getLowStockProducts,
  getTopProducts
} from './dashboard-repository'
import type { SaleLineInput, PaymentMethod, SaleRecord, SaleStatus } from '../../../shared/sale'

function daysAgoIso(days: number, hour = 12): string {
  const date = new Date()
  date.setDate(date.getDate() - days)
  date.setHours(hour, 0, 0, 0)
  return date.toISOString()
}

function returnLine(client: DbClient, sale: SaleRecord, index: number, quantity: number): number {
  return createReturn(client.db, {
    saleId: sale.id,
    reason: 'Customer changed their mind',
    refundMethod: 'CASH',
    lines: [{ saleItemId: sale.items[index].id, quantity, restock: false }]
  }).refundCents
}

function insertRawSale(
  client: DbClient,
  id: string,
  totalCents: number,
  createdAt: string,
  status: SaleStatus = 'COMPLETED',
  paymentMethod: PaymentMethod = 'CASH'
): void {
  client.db.insert(sales).values({ id, totalCents, status, paymentMethod, createdAt }).run()
}

describe('getDashboardStats', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-dashboard-stats-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it("'today': returns zeros for both periods when there are no sales at all", () => {
    const result = getDashboardStats(client.db, 'today')
    expect(result).toEqual({
      current: { salesCents: 0, orderCount: 0, unitsSold: 0, avgOrderValueCents: 0 },
      previous: { salesCents: 0, orderCount: 0, unitsSold: 0, avgOrderValueCents: 0 },
      refunds: { refundCents: 0, returnCount: 0 },
      writeOffs: { quantity: 0, valueCents: 0, unknownCostQuantity: 0 }
    })
  })

  it('counts write-offs by the day written off, valued at the tied lot cost as it is now', () => {
    const food = createProduct(client.db, {
      barcode: '1',
      name: 'Cat Food',
      priceCents: 2000,
      stock: 0
    })
    const receiveLot = (lotNumber: string, unitCostCents: number | null): string => {
      receiveStock(client.db, {
        productId: food.id,
        quantity: 10,
        expiryDate: null,
        lotNumber,
        unitCostCents
      })
      return remainingByReceipt(client.db, food.id)[0].receipt.id
    }
    const costed = receiveLot('C', 8000)
    const noCost = receiveLot('N', null)
    const writeOff = (receiptId: string | null, quantity: number): void => {
      writeOffStock(client.db, {
        productId: food.id,
        receiptId,
        quantity,
        reason: 'DAMAGED',
        note: null
      })
    }
    const referenceDate = new Date(2026, 8, 5, 12)
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 8, 5, 8))
      completeSale(
        client.db,
        [{ productId: food.id, productName: food.name, unitPriceCents: 2000, quantity: 1 }],
        'CASH'
      )
      vi.setSystemTime(new Date(2026, 8, 4, 10))
      writeOff(costed, 4) // yesterday
      vi.setSystemTime(new Date(2026, 8, 5, 9))
      writeOff(costed, 2)
      writeOff(null, 3)
    } finally {
      vi.useRealTimers()
    }

    const today = getDashboardStats(client.db, 'today', referenceDate)
    expect(today.writeOffs).toEqual({ quantity: 5, valueCents: 16000, unknownCostQuantity: 3 })
    expect(getDashboardStats(client.db, '7days', referenceDate).writeOffs).toEqual({
      quantity: 9,
      valueCents: 48000,
      unknownCostQuantity: 3
    })

    updateReceiptDetails(client.db, costed, {
      expiryDate: null,
      lotNumber: 'C',
      unitCostCents: 9000
    })
    expect(getDashboardStats(client.db, 'today', referenceDate).writeOffs.valueCents).toBe(18000)

    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 8, 5, 10))
      writeOff(noCost, 1)
    } finally {
      vi.useRealTimers()
    }
    expect(getDashboardStats(client.db, 'today', referenceDate).writeOffs).toEqual({
      quantity: 6,
      valueCents: 18000,
      unknownCostQuantity: 4
    })
    expect(getDashboardStats(client.db, 'today', referenceDate).current).toEqual({
      salesCents: 2000,
      orderCount: 1,
      unitsSold: 1,
      avgOrderValueCents: 2000
    })
  })

  it('counts refunds by the day they were given, leaving the sales figures on the day of sale', () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 50 })
    const line: SaleLineInput = {
      productId: coke.id,
      productName: coke.name,
      unitPriceCents: coke.priceCents,
      quantity: 3
    }
    const referenceDate = new Date(2026, 8, 5, 12)
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 8, 3, 10))
      const older = completeSale(client.db, [line], 'CASH')
      vi.setSystemTime(new Date(2026, 8, 4, 10))
      const sale = completeSale(client.db, [line], 'CASH')
      returnLine(client, older, 0, 1) // yesterday's return
      vi.setSystemTime(new Date(2026, 8, 5, 9))
      returnLine(client, sale, 0, 1)
      returnLine(client, sale, 0, 2)
    } finally {
      vi.useRealTimers()
    }

    const today = getDashboardStats(client.db, 'today', referenceDate)
    expect(today.current).toEqual({
      salesCents: 0,
      orderCount: 0,
      unitsSold: 0,
      avgOrderValueCents: 0
    })
    expect(today.previous.salesCents).toBe(6000)
    expect(today.refunds).toEqual({ refundCents: 6000, returnCount: 2 })
    expect(getDashboardStats(client.db, '7days', referenceDate).refunds).toEqual({
      refundCents: 8000,
      returnCount: 3
    })
  })

  it("'today': current is today's sales, previous is yesterday's, computed correctly with an average", () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 50 })
    const line: SaleLineInput = {
      productId: coke.id,
      productName: coke.name,
      unitPriceCents: coke.priceCents,
      quantity: 2
    }
    completeSale(client.db, [line], 'CASH') // today, 4000 cents, 2 units
    completeSale(client.db, [line], 'CASH') // today, 4000 cents, 2 units
    insertRawSale(client, 'yesterday-sale', 3000, daysAgoIso(1))

    const result = getDashboardStats(client.db, 'today')
    expect(result.current).toEqual({
      salesCents: 8000,
      orderCount: 2,
      unitsSold: 4,
      avgOrderValueCents: 4000
    })
    expect(result.previous).toEqual({
      salesCents: 3000,
      orderCount: 1,
      unitsSold: 0,
      avgOrderValueCents: 3000
    })
  })

  it("'today': avgOrderValueCents is 0 when a period has no orders, not a division error", () => {
    const result = getDashboardStats(client.db, 'today')
    expect(result.current.avgOrderValueCents).toBe(0)
    expect(result.previous.avgOrderValueCents).toBe(0)
  })

  it("'today': excludes sales whose status is not COMPLETED", () => {
    insertRawSale(client, 'void-sale', 5000, new Date().toISOString(), 'VOID')
    const result = getDashboardStats(client.db, 'today')
    expect(result.current.salesCents).toBe(0)
    expect(result.current.orderCount).toBe(0)
  })

  it("'7days': current is the trailing 7 local days, previous is the 7 immediately before", () => {
    insertRawSale(client, 'today-sale', 1000, daysAgoIso(0))
    insertRawSale(client, 'six-days-ago', 2000, daysAgoIso(6))
    insertRawSale(client, 'seven-days-ago', 9999, daysAgoIso(7))
    insertRawSale(client, 'thirteen-days-ago', 3000, daysAgoIso(13))
    insertRawSale(client, 'fourteen-days-ago', 9999, daysAgoIso(14))

    const result = getDashboardStats(client.db, '7days')
    // Current window: days 0-6 ago -> today-sale + six-days-ago = 3000
    expect(result.current.salesCents).toBe(3000)
    expect(result.current.orderCount).toBe(2)
    // Previous window: days 7-13 ago -> seven-days-ago + thirteen-days-ago = 12999
    expect(result.previous.salesCents).toBe(12999)
    expect(result.previous.orderCount).toBe(2)
  })

  it("buckets 'today' by the local calendar day, not the UTC calendar day", () => {
    const referenceDate = new Date()
    const offsetMinutes = referenceDate.getTimezoneOffset()
    if (offsetMinutes === 0) {
      // No local/UTC distinction exists to test on a UTC-clocked machine.
      return
    }

    const localStart = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate()
    )
    const utcStart = new Date(
      Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate())
    )
    if (localStart.getTime() === utcStart.getTime()) {
      return
    }

    const laterBoundary = Math.max(localStart.getTime(), utcStart.getTime())
    const testInstant = new Date(laterBoundary - 1)
    insertRawSale(client, 'tz-boundary-sale', 9999, testInstant.toISOString())

    const expectedIncluded = testInstant.getTime() >= localStart.getTime()
    const result = getDashboardStats(client.db, 'today', referenceDate)
    expect(result.current.salesCents).toBe(expectedIncluded ? 9999 : 0)
  })
})

describe('getSalesChartData', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-dashboard-chart-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it("'today': returns exactly 24 hourly buckets, all zero when there are no sales", () => {
    const result = getSalesChartData(client.db, 'today')
    expect(result).toHaveLength(24)
    expect(result.every((bucket) => bucket.totalCents === 0)).toBe(true)
  })

  it("'today': places a sale in the bucket matching its local hour", () => {
    const referenceDate = new Date()
    const nineAm = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate(),
      9,
      30
    )
    insertRawSale(client, 'nine-am-sale', 1500, nineAm.toISOString())

    const result = getSalesChartData(client.db, 'today', referenceDate)
    expect(result[9].totalCents).toBe(1500)
    expect(result.filter((b) => b.totalCents > 0)).toHaveLength(1)
  })

  it("'today': labels each hourly bucket using the local hour, not UTC", () => {
    const referenceDate = new Date(2026, 8, 5)
    const expectedHour3Label = new Date(2026, 8, 5, 3).toLocaleTimeString(undefined, {
      hour: 'numeric'
    })
    const result = getSalesChartData(client.db, 'today', referenceDate)
    expect(result[3].label).toBe(expectedHour3Label)
  })

  it("'7days': returns exactly 7 daily buckets, oldest first, matching getDashboardStats' current window", () => {
    insertRawSale(client, 'today-sale', 1500, daysAgoIso(0))
    insertRawSale(client, 'six-days-ago', 2500, daysAgoIso(6))
    insertRawSale(client, 'seven-days-ago', 9999, daysAgoIso(7))

    const result = getSalesChartData(client.db, '7days')
    expect(result).toHaveLength(7)
    expect(result[6].totalCents).toBe(1500) // today is the last bucket
    expect(result[0].totalCents).toBe(2500) // 6 days ago is the first bucket
    expect(result.reduce((sum, b) => sum + b.totalCents, 0)).toBe(4000) // 7-days-ago excluded
  })

  it("'7days': labels each bucket with its local weekday, not UTC", () => {
    const referenceDate = new Date(2026, 8, 5) // a Saturday
    const expectedLastLabel = new Date(2026, 8, 5).toLocaleDateString(undefined, {
      weekday: 'short'
    })
    const result = getSalesChartData(client.db, '7days', referenceDate)
    expect(result[6].label).toBe(expectedLastLabel)
  })

  it("'7days': bucket totals sum to exactly getDashboardStats' current-period total, proving both share one window definition (not two independently-hardcoded '6's that could drift apart)", () => {
    insertRawSale(client, 'today-sale', 1500, daysAgoIso(0))
    insertRawSale(client, 'six-days-ago', 2500, daysAgoIso(6))
    insertRawSale(client, 'seven-days-ago', 9999, daysAgoIso(7)) // outside the window on both sides

    const referenceDate = new Date()
    const chart = getSalesChartData(client.db, '7days', referenceDate)
    const stats = getDashboardStats(client.db, '7days', referenceDate)

    const chartTotal = chart.reduce((sum, bucket) => sum + bucket.totalCents, 0)
    expect(chartTotal).toBe(stats.current.salesCents)
  })

  it("'today': a sale exactly at HH:00:00.000 lands in bucket HH, not HH-1", () => {
    const referenceDate = new Date(2026, 8, 5, 12)
    insertRawSale(client, 'ten-sharp', 1500, new Date(2026, 8, 5, 10, 0, 0, 0).toISOString())

    const result = getSalesChartData(client.db, 'today', referenceDate)
    expect(result[10].totalCents).toBe(1500)
    expect(result[9].totalCents).toBe(0)
  })

  it("'7days': a sale exactly at the window start (00:00 six days ago) is in the current period", () => {
    const referenceDate = new Date(2026, 8, 5, 12)
    insertRawSale(client, 'window-start', 2500, new Date(2026, 7, 30, 0, 0, 0, 0).toISOString())

    const stats = getDashboardStats(client.db, '7days', referenceDate)
    expect(stats.current.salesCents).toBe(2500)
    expect(stats.previous.salesCents).toBe(0)
    const chart = getSalesChartData(client.db, '7days', referenceDate)
    expect(chart[0].totalCents).toBe(2500)
  })

  it("'7days': a sale exactly at the window end (tomorrow 00:00) is excluded", () => {
    const referenceDate = new Date(2026, 8, 5, 12)
    insertRawSale(client, 'window-end', 9999, new Date(2026, 8, 6, 0, 0, 0, 0).toISOString())

    expect(getDashboardStats(client.db, '7days', referenceDate).current.salesCents).toBe(0)
    const chart = getSalesChartData(client.db, '7days', referenceDate)
    expect(chart.reduce((sum, bucket) => sum + bucket.totalCents, 0)).toBe(0)
  })

  it("'7days': returns 7 buckets, all zero, when there are no sales", () => {
    const result = getSalesChartData(client.db, '7days', new Date(2026, 8, 5, 12))
    expect(result).toHaveLength(7)
    expect(result.every((bucket) => bucket.totalCents === 0)).toBe(true)
  })

  it("'today': bucket totals sum to exactly getDashboardStats' current-period total", () => {
    const referenceDate = new Date(2026, 8, 5, 12)
    insertRawSale(client, 'morning', 1500, new Date(2026, 8, 5, 9, 30).toISOString())
    insertRawSale(client, 'evening', 2500, new Date(2026, 8, 5, 18, 15).toISOString())
    insertRawSale(client, 'yesterday', 9999, new Date(2026, 8, 4, 23, 59).toISOString())
    insertRawSale(client, 'tomorrow', 9999, new Date(2026, 8, 6, 0, 30).toISOString())

    const chart = getSalesChartData(client.db, 'today', referenceDate)
    const stats = getDashboardStats(client.db, 'today', referenceDate)

    const chartTotal = chart.reduce((sum, bucket) => sum + bucket.totalCents, 0)
    expect(chartTotal).toBe(4000)
    expect(chartTotal).toBe(stats.current.salesCents)
  })

  it('excludes VOID sales from chart buckets', () => {
    const referenceDate = new Date(2026, 8, 5, 12)
    insertRawSale(client, 'void-sale', 5000, new Date(2026, 8, 5, 9, 30).toISOString(), 'VOID')
    insertRawSale(client, 'completed-sale', 1500, new Date(2026, 8, 5, 14, 30).toISOString())

    const today = getSalesChartData(client.db, 'today', referenceDate)
    expect(today[9].totalCents).toBe(0)
    expect(today[14].totalCents).toBe(1500)

    const sevenDays = getSalesChartData(client.db, '7days', referenceDate)
    expect(sevenDays[6].totalCents).toBe(1500)
  })
})

describe('getPaymentMethodBreakdown', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-dashboard-paymentbreakdown-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('returns an empty array when there are no sales in the period', () => {
    expect(getPaymentMethodBreakdown(client.db, 'today')).toEqual([])
  })

  it('groups by payment method, summing totals and counting orders, ordered by total descending', () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 50 })
    const line: SaleLineInput = {
      productId: coke.id,
      productName: coke.name,
      unitPriceCents: coke.priceCents,
      quantity: 1
    }
    completeSale(client.db, [line], 'CASH') // 2000
    completeSale(client.db, [line], 'CASH') // 2000
    completeSale(client.db, [line], 'QR') // 2000
    completeSale(client.db, [{ ...line, quantity: 5 }], 'CARD') // 10000

    const result = getPaymentMethodBreakdown(client.db, 'today')
    expect(result).toEqual([
      { paymentMethod: 'CARD', totalCents: 10000, count: 1 },
      { paymentMethod: 'CASH', totalCents: 4000, count: 2 },
      { paymentMethod: 'QR', totalCents: 2000, count: 1 }
    ])
  })

  it('excludes VOID sales from the breakdown', () => {
    insertRawSale(client, 'void-sale', 5000, new Date().toISOString(), 'VOID', 'QR')
    expect(getPaymentMethodBreakdown(client.db, 'today')).toEqual([])
  })

  it("is scoped to the current period only, matching getDashboardStats' current window", () => {
    insertRawSale(client, 'yesterday-sale', 5000, daysAgoIso(1), 'COMPLETED', 'QR')
    expect(getPaymentMethodBreakdown(client.db, 'today')).toEqual([])
    const sevenDayResult = getPaymentMethodBreakdown(client.db, '7days')
    expect(sevenDayResult).toEqual([{ paymentMethod: 'QR', totalCents: 5000, count: 1 }])
  })

  it("'7days': includes a sale exactly at the window start (00:00 six days ago)", () => {
    const referenceDate = new Date(2026, 8, 5, 12)
    const windowStart = new Date(2026, 7, 30, 0, 0, 0, 0).toISOString()
    insertRawSale(client, 'window-start', 2500, windowStart, 'COMPLETED', 'QR')

    expect(getPaymentMethodBreakdown(client.db, '7days', referenceDate)).toEqual([
      { paymentMethod: 'QR', totalCents: 2500, count: 1 }
    ])
  })

  it("'7days': excludes a sale exactly at the window end (tomorrow 00:00)", () => {
    const referenceDate = new Date(2026, 8, 5, 12)
    const windowEnd = new Date(2026, 8, 6, 0, 0, 0, 0).toISOString()
    insertRawSale(client, 'window-end', 9999, windowEnd, 'COMPLETED', 'QR')

    expect(getPaymentMethodBreakdown(client.db, '7days', referenceDate)).toEqual([])
  })
})

describe('getLowStockProducts', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-dashboard-repo-lowstock-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('returns only products at or below the threshold, ordered by stock ascending', () => {
    createProduct(client.db, { barcode: '111', name: 'Plenty', priceCents: 100, stock: 50 })
    createProduct(client.db, { barcode: '222', name: 'Exactly at threshold', priceCents: 100, stock: 5 })
    createProduct(client.db, { barcode: '333', name: 'Very low', priceCents: 100, stock: 1 })

    const result = getLowStockProducts(client.db, 5)
    expect(result.map((p) => p.name)).toEqual(['Very low', 'Exactly at threshold'])
  })

  it('excludes inactive products even if their stock is low', () => {
    const inactive = createProduct(client.db, { barcode: '444', name: 'Discontinued', priceCents: 100, stock: 0 })
    updateProduct(client.db, inactive.id, { isActive: false })

    const result = getLowStockProducts(client.db, 5)
    expect(result).toHaveLength(0)
  })

  it('defaults to a threshold of 5 when none is given', () => {
    createProduct(client.db, { barcode: '555', name: 'Right at default', priceCents: 100, stock: 5 })
    createProduct(client.db, { barcode: '666', name: 'Above default', priceCents: 100, stock: 6 })

    const result = getLowStockProducts(client.db)
    expect(result.map((p) => p.name)).toEqual(['Right at default'])
  })
})

describe('getTopProducts', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-dashboard-repo-top-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('ranks products by total quantity sold, descending', () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 50 })
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 50 })

    completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 2 }
    ], 'CASH')
    completeSale(client.db, [
      { productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 5 }
    ], 'CASH')

    const top = getTopProducts(client.db)
    expect(top[0]).toMatchObject({ productId: water.id, productName: 'Water', totalQuantity: 5, totalRevenueCents: 5000 })
    expect(top[1]).toMatchObject({ productId: coke.id, productName: 'Coke', totalQuantity: 2, totalRevenueCents: 4000 })
  })

  it('sums quantity across multiple sales of the same product', () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 50 })
    completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 2 }
    ], 'CASH')
    completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 3 }
    ], 'CASH')

    const top = getTopProducts(client.db)
    expect(top).toHaveLength(1)
    expect(top[0].totalQuantity).toBe(5)
  })

  it('respects the limit', () => {
    const a = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 50 })
    const b = createProduct(client.db, { barcode: '2', name: 'B', priceCents: 100, stock: 50 })
    const c = createProduct(client.db, { barcode: '3', name: 'C', priceCents: 100, stock: 50 })
    completeSale(client.db, [{ productId: a.id, productName: a.name, unitPriceCents: 100, quantity: 3 }], 'CASH')
    completeSale(client.db, [{ productId: b.id, productName: b.name, unitPriceCents: 100, quantity: 2 }], 'CASH')
    completeSale(client.db, [{ productId: c.id, productName: c.name, unitPriceCents: 100, quantity: 1 }], 'CASH')

    const top = getTopProducts(client.db, 2)
    expect(top).toHaveLength(2)
    expect(top.map((p) => p.productId)).toEqual([a.id, b.id])
  })

  it('returns an empty array when there are no sales', () => {
    expect(getTopProducts(client.db)).toEqual([])
  })

  it('takes returned units off, ranks by what was kept and drops products returned in full before the limit', () => {
    const a = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 50 })
    const b = createProduct(client.db, { barcode: '2', name: 'B', priceCents: 300, stock: 50 })
    const c = createProduct(client.db, { barcode: '3', name: 'C', priceCents: 200, stock: 50 })
    const lineOf = (product: typeof a, quantity: number): SaleLineInput => ({
      productId: product.id,
      productName: product.name,
      unitPriceCents: product.priceCents,
      quantity
    })
    const saleA = completeSale(client.db, [lineOf(a, 5), lineOf(c, 4)], 'CASH')
    const saleB = completeSale(client.db, [lineOf(b, 9)], 'CASH')
    // One line returned in two rounds: a direct join would count the 5 sold twice.
    returnLine(client, saleA, 0, 1)
    returnLine(client, saleA, 0, 1)
    returnLine(client, saleB, 0, 9)

    expect(getTopProducts(client.db, 3)).toEqual([
      { productId: c.id, productName: 'C', totalQuantity: 4, totalRevenueCents: 800 },
      { productId: a.id, productName: 'A', totalQuantity: 3, totalRevenueCents: 300 }
    ])
  })
})

