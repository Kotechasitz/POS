import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const isMock = vi.hoisted(() => ({ dev: true }))

vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    }
  },
  app: { getPath: vi.fn() }
}))

import { registerDashboardHandlers } from './register-dashboard-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { products, sales, stockTransactions } from '../database/schema'
import { createProduct } from '../database/repositories/product-repository'
import { completeSale } from '../database/repositories/sale-repository'
import type { DashboardStats, ChartBucket, PaymentMethodBreakdown } from '../../shared/dashboard'

describe('registerDashboardHandlers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    handlers.clear()
    dbFile = path.join(os.tmpdir(), `pos-ipc-dashboard-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerDashboardHandlers(client.db)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('registers all five dashboard channels', () => {
    expect(handlers.has('dashboard:stats')).toBe(true)
    expect(handlers.has('dashboard:chartData')).toBe(true)
    expect(handlers.has('dashboard:paymentBreakdown')).toBe(true)
    expect(handlers.has('dashboard:topProducts')).toBe(true)
    expect(handlers.has('dashboard:lowStock')).toBe(true)
  })

  it("dashboard:stats reflects a completed sale for period 'today'", () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 50 })
    completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 2 }
    ], 'CASH')

    const statsHandler = handlers.get('dashboard:stats')!
    const stats = statsHandler({}, 'today') as DashboardStats
    expect(stats.current).toEqual({
      salesCents: 4000,
      orderCount: 1,
      unitsSold: 2,
      avgOrderValueCents: 4000
    })
  })

  it("dashboard:chartData returns 24 buckets for 'today' and 7 for '7days'", () => {
    const chartDataHandler = handlers.get('dashboard:chartData')!
    expect((chartDataHandler({}, 'today') as ChartBucket[])).toHaveLength(24)
    expect((chartDataHandler({}, '7days') as ChartBucket[])).toHaveLength(7)
  })

  it('dashboard:paymentBreakdown reflects a completed sale', () => {
    const coke = createProduct(client.db, { barcode: '111', name: 'Coke', priceCents: 2000, stock: 50 })
    completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
    ], 'QR')

    const breakdownHandler = handlers.get('dashboard:paymentBreakdown')!
    const result = breakdownHandler({}, 'today') as PaymentMethodBreakdown[]
    expect(result).toEqual([{ paymentMethod: 'QR', totalCents: 2000, count: 1 }])
  })

  it('dashboard:stats and dashboard:chartData both honor an explicit referenceDateIso, so a caller can pin every period-scoped call to the same instant', () => {
    // A sale placed on a fixed, arbitrary past date — only visible to a
    // handler call that actually used that date as "today", not the real
    // current date.
    const pinnedDate = new Date(2020, 0, 15, 10, 0, 0)
    client.db
      .insert(sales)
      .values({
        id: 'pinned-sale',
        totalCents: 4000,
        status: 'COMPLETED',
        paymentMethod: 'CASH',
        createdAt: pinnedDate.toISOString()
      })
      .run()

    const referenceDateIso = pinnedDate.toISOString()
    const statsHandler = handlers.get('dashboard:stats')!
    const chartDataHandler = handlers.get('dashboard:chartData')!

    const statsForPinnedDate = statsHandler({}, 'today', referenceDateIso) as DashboardStats
    expect(statsForPinnedDate.current.salesCents).toBe(4000)

    const chartForPinnedDate = chartDataHandler({}, 'today', referenceDateIso) as ChartBucket[]
    expect(chartForPinnedDate.reduce((sum, bucket) => sum + bucket.totalCents, 0)).toBe(4000)

    // Without a referenceDateIso, both fall back to the real "now" and
    // don't see the pinned-past sale.
    const statsForNow = statsHandler({}, 'today') as DashboardStats
    expect(statsForNow.current.salesCents).toBe(0)
  })

  it('dashboard:paymentBreakdown honors an explicit referenceDateIso', () => {
    const pinnedDate = new Date(2020, 0, 15, 10, 0, 0)
    client.db
      .insert(sales)
      .values({
        id: 'pinned-sale',
        totalCents: 4000,
        status: 'COMPLETED',
        paymentMethod: 'CARD',
        createdAt: pinnedDate.toISOString()
      })
      .run()

    const breakdownHandler = handlers.get('dashboard:paymentBreakdown')!
    expect(breakdownHandler({}, 'today', pinnedDate.toISOString())).toEqual([
      { paymentMethod: 'CARD', totalCents: 4000, count: 1 }
    ])
    expect(breakdownHandler({}, 'today')).toEqual([])
  })

  const periodScopedChannels = [
    'dashboard:stats',
    'dashboard:chartData',
    'dashboard:paymentBreakdown'
  ]

  it.each(periodScopedChannels)('%s rejects a period other than today/7days', (channel) => {
    const handler = handlers.get(channel)!
    expect(() => handler({}, 'month')).toThrow(/Invalid dashboard period/)
    expect(() => handler({}, undefined)).toThrow(/Invalid dashboard period/)
  })

  it.each(periodScopedChannels)(
    '%s rejects a referenceDateIso that is not a valid date',
    (channel) => {
      const handler = handlers.get(channel)!
      for (const period of ['today', '7days']) {
        expect(() => handler({}, period, 'not-a-date')).toThrow(
          /Invalid dashboard referenceDateIso/
        )
        expect(() => handler({}, period, '')).toThrow(/Invalid dashboard referenceDateIso/)
        expect(() => handler({}, period, 1234)).toThrow(/Invalid dashboard referenceDateIso/)
      }
    }
  )

  it.each(periodScopedChannels)(
    '%s accepts both valid periods with and without referenceDateIso',
    (channel) => {
      const handler = handlers.get(channel)!
      const referenceDateIso = new Date(2020, 0, 15, 10).toISOString()
      for (const period of ['today', '7days']) {
        expect(() => handler({}, period, referenceDateIso)).not.toThrow()
        expect(() => handler({}, period)).not.toThrow()
      }
    }
  )

  it('dashboard:topProducts passes a given limit through', () => {
    const a = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 50 })
    const b = createProduct(client.db, { barcode: '2', name: 'B', priceCents: 100, stock: 50 })
    completeSale(client.db, [{ productId: a.id, productName: a.name, unitPriceCents: 100, quantity: 2 }], 'CASH')
    completeSale(client.db, [{ productId: b.id, productName: b.name, unitPriceCents: 100, quantity: 1 }], 'CASH')

    const topProductsHandler = handlers.get('dashboard:topProducts')!
    const result = topProductsHandler({}, 1) as unknown[]
    expect(result).toHaveLength(1)
  })

  it('dashboard:lowStock warns within 7 days by default and passes a given warnDays through', () => {
    const daysAgoIso = (days: number): string => {
      const date = new Date()
      date.setDate(date.getDate() - days)
      date.setHours(12, 0, 0, 0)
      return date.toISOString()
    }
    const product = createProduct(client.db, {
      barcode: '1',
      name: 'Eight days',
      priceCents: 100,
      stock: 0
    })
    client.db.update(products).set({ stock: 16 }).where(eq(products.id, product.id)).run()
    for (const [type, quantity, createdAt] of [
      ['INITIAL', 100, daysAgoIso(27)],
      ['SALE', -56, daysAgoIso(1)]
    ] as const) {
      client.db
        .insert(stockTransactions)
        .values({ id: randomUUID(), productId: product.id, type, quantity, createdAt })
        .run()
    }

    const lowStockHandler = handlers.get('dashboard:lowStock')!
    expect(lowStockHandler({})).toEqual([])
    expect(lowStockHandler({}, 14)).toEqual([
      { productId: product.id, name: 'Eight days', stock: 16, daysOfStock: 8, repackFrom: null }
    ])
  })

  it('dashboard:topProducts rejects a limit that is not a positive integer', () => {
    const topProductsHandler = handlers.get('dashboard:topProducts')!
    for (const limit of [0, -1, 1.5, NaN, Infinity, '3', null]) {
      expect(() => topProductsHandler({}, limit)).toThrow(/Invalid dashboard limit/)
    }
  })

  it('dashboard:topProducts falls back to the default limit of 5 when none is given', () => {
    for (let i = 1; i <= 6; i++) {
      const product = createProduct(client.db, {
        barcode: `${i}`,
        name: `P${i}`,
        priceCents: 100,
        stock: 50
      })
      completeSale(
        client.db,
        [{ productId: product.id, productName: product.name, unitPriceCents: 100, quantity: i }],
        'CASH'
      )
    }

    const topProductsHandler = handlers.get('dashboard:topProducts')!
    expect(topProductsHandler({}) as unknown[]).toHaveLength(5)
  })

  it('dashboard:lowStock rejects a warnDays that is not one of the warn windows', () => {
    const lowStockHandler = handlers.get('dashboard:lowStock')!
    for (const warnDays of [0, 5, 7.5, '7', null]) {
      expect(() => lowStockHandler({}, warnDays)).toThrow(/Invalid dashboard warnDays/)
    }
  })

  it.each([3, 7, 14, 30])('dashboard:lowStock accepts a warnDays of %i', (warnDays) => {
    expect(() => handlers.get('dashboard:lowStock')!({}, warnDays)).not.toThrow()
  })
})
