import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const isMock = vi.hoisted(() => ({ dev: true }))

vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    }
  },
  app: { getPath: vi.fn() },
  dialog: { showSaveDialog: vi.fn() }
}))

import { dialog } from 'electron'
import { registerSalesHistoryHandlers } from './register-sales-history-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { createProduct, getProductById } from '../database/repositories/product-repository'
import { completeSale } from '../database/repositories/sale-repository'
import { createMember } from '../database/repositories/member-repository'
import { SaleAlreadyVoidError, listSales } from '../database/repositories/sales-history-repository'
import { ReturnValidationError } from '../database/repositories/return-repository'
import type { SaleLineInput, SaleRecord } from '../../shared/sale'
import type { SaleReturnRecord } from '../../shared/returns'

describe('registerSalesHistoryHandlers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    handlers.clear()
    dbFile = path.join(os.tmpdir(), `pos-ipc-sales-history-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerSalesHistoryHandlers(client.db)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('registers salesHistory:list and salesHistory:detail', () => {
    expect(handlers.has('salesHistory:list')).toBe(true)
    expect(handlers.has('salesHistory:detail')).toBe(true)
  })

  it('salesHistory:list returns completed sales', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
    ], 'CASH')

    const listHandler = handlers.get('salesHistory:list')!
    const list = listHandler({}) as unknown[]
    expect(list).toHaveLength(1)
  })

  it('salesHistory:detail returns the sale, or null when there is no match', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 50
    })
    const sale = completeSale(client.db, [
      { productId: coke.id, productName: coke.name, unitPriceCents: coke.priceCents, quantity: 1 }
    ], 'CASH')

    const detailHandler = handlers.get('salesHistory:detail')!
    const found = detailHandler({}, sale.id) as { id: string } | null
    expect(found?.id).toBe(sale.id)
    expect(detailHandler({}, 'nope')).toBeNull()
  })

  it('registers salesHistory:void and salesHistory:exportCsv', () => {
    expect(handlers.has('salesHistory:void')).toBe(true)
    expect(handlers.has('salesHistory:exportCsv')).toBe(true)
  })

  it('registers salesHistory:return', () => {
    expect(handlers.has('salesHistory:return')).toBe(true)
  })

  it('salesHistory:void voids a sale and returns stock', () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 5 })
    const sale = completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 2 }],
      'CASH'
    )
    const stockAfterSale = getProductById(client.db, water.id)?.stock
    expect(stockAfterSale).toBe(3)

    const voidHandler = handlers.get('salesHistory:void')!
    const voided = voidHandler({}, sale.id, 'Customer changed their mind') as SaleRecord

    expect(voided.status).toBe('VOID')
    expect(voided.voidReason).toBe('Customer changed their mind')
    expect(getProductById(client.db, water.id)?.stock).toBe(5)
  })

  it('salesHistory:void propagates SaleAlreadyVoidError on a second void', () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 5 })
    const sale = completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 1 }],
      'CASH'
    )
    const voidHandler = handlers.get('salesHistory:void')!
    voidHandler({}, sale.id, 'First void')

    expect(() => voidHandler({}, sale.id, 'Second attempt')).toThrow(SaleAlreadyVoidError)
  })

  it('salesHistory:exportCsv writes a CSV file to the path the save dialog returns', async () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 5 })
    const line = {
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity: 2
    }
    const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
    completeSale(client.db, [line], 'CASH', 250)
    // 5% of (2000 - 250) = 87.5 -> 88; total 2000 - 250 - 88 = 1662
    completeSale(client.db, [line], 'CASH', 250, member.id)
    const tmpPath = path.join(os.tmpdir(), `pos-export-${Date.now()}.csv`)
    ;(dialog.showSaveDialog as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: false,
      filePath: tmpPath
    })

    const exportHandler = handlers.get('salesHistory:exportCsv')!
    const result = await exportHandler({}, listSales(client.db))

    expect(result).toEqual({ canceled: false })
    const written = fs.readFileSync(tmpPath, 'utf-8')
    expect(written.startsWith('\uFEFF')).toBe(true)
    const [header, ...rows] = written.replace('\uFEFF', '').split(/\r?\n/)
    expect(header).toBe(
      'Bill #,Date,Time,Payment Method,Items,Item Discount,Subtotal,Discount,Member Discount,Member Phone,Total,Refunded,Status'
    )
    // Both sales can share a createdAt millisecond, so their order in the file isn't fixed.
    const cells = rows.filter((row) => row.length > 0).map((row) => row.split(',').slice(4))
    expect(cells).toHaveLength(2)
    expect(cells).toContainEqual([
      '2x Water',
      '฿0.00',
      '฿20.00',
      '฿2.50',
      '฿0.88',
      '0812345678',
      '฿16.62',
      '฿0.00',
      'COMPLETED'
    ])
    expect(cells).toContainEqual([
      '2x Water',
      '฿0.00',
      '฿20.00',
      '฿2.50',
      '฿0.00',
      '',
      '฿17.50',
      '฿0.00',
      'COMPLETED'
    ])
    expect(written).not.toContain('Somchai')
    fs.rmSync(tmpPath)
  })

  it('salesHistory:exportCsv exports database values for a tampered or incomplete list, and skips sales that no longer exist', async () => {
    const water = createProduct(client.db, {
      barcode: '222',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    const waterLine = (quantity: number): SaleLineInput => ({
      productId: water.id,
      productName: water.name,
      unitPriceCents: water.priceCents,
      quantity
    })
    const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
    const first = completeSale(client.db, [waterLine(1)], 'QR')
    const second = completeSale(client.db, [waterLine(2)], 'CASH', 250, member.id)
    const listed = listSales(client.db)
    const billOf = (id: string): string => `#${listed.find((item) => item.id === id)!.billNumber}`
    const secondListed = listed.find((item) => item.id === second.id)!
    const tampered = {
      ...secondListed,
      billNumber: 999,
      totalCents: 1,
      discountCents: 0,
      memberDiscountCents: 0,
      memberPhone: '0999999999',
      paymentMethod: 'CARD',
      status: 'VOID',
      createdAt: '2000-01-01T00:00:00.000Z'
    }
    const tmpPath = path.join(os.tmpdir(), `pos-export-${Date.now()}-tampered.csv`)
    ;(dialog.showSaveDialog as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: false,
      filePath: tmpPath
    })

    const exportHandler = handlers.get('salesHistory:exportCsv')!
    const result = await exportHandler({}, [tampered, { id: first.id }, { id: 'vanished-sale' }])

    expect(result).toEqual({ canceled: false })
    const rows = fs
      .readFileSync(tmpPath, 'utf-8')
      .replace('﻿', '')
      .split(/\r?\n/)
      .slice(1)
      .filter((row) => row.length > 0)
      .map((row) => row.split(','))
    expect(rows).toHaveLength(2)
    const [secondRow, firstRow] = rows
    const secondDate = new Date(second.createdAt)
    expect(secondRow).toEqual([
      billOf(second.id),
      secondDate.toLocaleDateString(),
      secondDate.toLocaleTimeString(),
      'CASH',
      '2x Water',
      '฿0.00',
      '฿20.00',
      '฿2.50',
      '฿0.88',
      '0812345678',
      '฿16.62',
      '฿0.00',
      'COMPLETED'
    ])
    expect(firstRow[0]).toBe(billOf(first.id))
    expect(firstRow.slice(3)).toEqual([
      'QR',
      '1x Water',
      '฿0.00',
      '฿10.00',
      '฿0.00',
      '฿0.00',
      '',
      '฿10.00',
      '฿0.00',
      'COMPLETED'
    ])
    fs.rmSync(tmpPath)
  })

  it('salesHistory:exportCsv writes the stored bill numbers even when the clock went back between sales', async () => {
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
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'))
      const first = completeSale(client.db, [line], 'CASH')
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
      const second = completeSale(client.db, [line], 'QR')
      const tmpPath = path.join(os.tmpdir(), `pos-export-${Math.random()}-clock.csv`)
      ;(dialog.showSaveDialog as ReturnType<typeof vi.fn>).mockResolvedValue({
        canceled: false,
        filePath: tmpPath
      })

      await handlers.get('salesHistory:exportCsv')!({}, [{ id: first.id }, { id: second.id }])

      const billCells = fs
        .readFileSync(tmpPath, 'utf-8')
        .replace('﻿', '')
        .split(/\r?\n/)
        .slice(1)
        .filter((row) => row.length > 0)
        .map((row) => [row.split(',')[0], row.split(',')[3]])
      expect(billCells).toEqual([
        ['#1', 'CASH'],
        ['#2', 'QR']
      ])
      fs.rmSync(tmpPath)
    } finally {
      vi.useRealTimers()
    }
  })

  it('salesHistory:exportCsv writes the refunded total after Total', async () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 5 })
    const sale = completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 3 }],
      'CASH'
    )
    const returnHandler = handlers.get('salesHistory:return')!
    for (const quantity of [1, 1]) {
      returnHandler({}, {
        saleId: sale.id,
        reason: 'Torn bag',
        refundMethod: 'CASH',
        lines: [{ saleItemId: sale.items[0].id, quantity, restock: true }]
      })
    }
    const tmpPath = path.join(os.tmpdir(), `pos-export-${Math.random()}-refunded.csv`)
    ;(dialog.showSaveDialog as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: false,
      filePath: tmpPath
    })

    await handlers.get('salesHistory:exportCsv')!({}, [{ id: sale.id }])

    const [header, row] = fs.readFileSync(tmpPath, 'utf-8').replace('﻿', '').split(/\r?\n/)
    expect(header.split(',').slice(-3)).toEqual(['Total', 'Refunded', 'Status'])
    expect(row.split(',').slice(-3)).toEqual(['฿30.00', '฿20.00', 'COMPLETED'])
    fs.rmSync(tmpPath)
  })

  it('salesHistory:exportCsv shows line discounts in Items and in an Item Discount column before Subtotal', async () => {
    const toy = createProduct(client.db, {
      barcode: '333',
      name: 'Toy',
      priceCents: 10000,
      stock: 5
    })
    const toyLine: SaleLineInput = {
      productId: toy.id,
      productName: toy.name,
      unitPriceCents: toy.priceCents,
      quantity: 1
    }
    const discounted = completeSale(client.db, [{ ...toyLine, discountCents: 5000 }], 'CASH')
    const plain = completeSale(client.db, [toyLine], 'CASH')
    const tmpPath = path.join(os.tmpdir(), `pos-export-${Math.random()}-line-discount.csv`)
    ;(dialog.showSaveDialog as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: false,
      filePath: tmpPath
    })

    await handlers.get('salesHistory:exportCsv')!({}, [{ id: discounted.id }, { id: plain.id }])

    const [header, ...rows] = fs.readFileSync(tmpPath, 'utf-8').replace('﻿', '').split(/\r?\n/)
    const columns = header.split(',')
    expect(columns.indexOf('Item Discount')).toBe(columns.indexOf('Subtotal') - 1)
    const items = columns.indexOf('Items')
    expect(
      rows.filter((row) => row.length > 0).map((row) => row.split(',').slice(items, items + 3))
    ).toEqual([
      ['1x Toy (-฿50.00)', '฿50.00', '฿50.00'],
      ['1x Toy', '฿0.00', '฿100.00']
    ])
    fs.rmSync(tmpPath)
  })

  it('salesHistory:return records a return and puts the item back in stock', () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 5 })
    const sale = completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 2 }],
      'CASH'
    )

    const record = handlers.get('salesHistory:return')!({}, {
      saleId: sale.id,
      reason: 'Torn bag',
      refundMethod: 'QR',
      lines: [{ saleItemId: sale.items[0].id, quantity: 1, restock: true }]
    }) as SaleReturnRecord

    expect(record).toMatchObject({ saleId: sale.id, refundMethod: 'QR', refundCents: 1000 })
    expect(getProductById(client.db, water.id)?.stock).toBe(4)
  })

  it('salesHistory:return rejects input that is not an object, changing nothing', () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 5 })
    completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 2 }],
      'CASH'
    )
    const returnHandler = handlers.get('salesHistory:return')!

    for (const input of [undefined, null, 'sale-1', 42]) {
      expect(() => returnHandler({}, input)).toThrow(ReturnValidationError)
    }
    expect(getProductById(client.db, water.id)?.stock).toBe(3)
    expect(listSales(client.db)[0]).toMatchObject({ returnState: 'NONE', refundedCents: 0 })
  })

  it('salesHistory:void refuses a bill that has returns, leaving stock and status alone', () => {
    const water = createProduct(client.db, { barcode: '222', name: 'Water', priceCents: 1000, stock: 5 })
    const sale = completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: water.priceCents, quantity: 2 }],
      'CASH'
    )
    handlers.get('salesHistory:return')!({}, {
      saleId: sale.id,
      reason: 'Torn bag',
      refundMethod: 'CASH',
      lines: [{ saleItemId: sale.items[0].id, quantity: 1, restock: true }]
    })

    expect(() => handlers.get('salesHistory:void')!({}, sale.id, 'Wrong item')).toThrow(
      `Bill #${sale.billNumber} has returns and cannot be voided`
    )
    expect(getProductById(client.db, water.id)?.stock).toBe(4)
    expect(listSales(client.db)[0].status).toBe('COMPLETED')
  })

  it('salesHistory:exportCsv rejects a payload that is not a list, without opening the save dialog', async () => {
    const showSaveDialog = dialog.showSaveDialog as ReturnType<typeof vi.fn>
    showSaveDialog.mockClear()

    const exportHandler = handlers.get('salesHistory:exportCsv')!

    await expect(exportHandler({}, { id: 'x' })).rejects.toThrow('expects a list of sales')
    expect(showSaveDialog).not.toHaveBeenCalled()
  })

  it('salesHistory:exportCsv returns canceled: true and writes nothing when the save dialog is dismissed', async () => {
    ;(dialog.showSaveDialog as ReturnType<typeof vi.fn>).mockResolvedValue({ canceled: true })

    const exportHandler = handlers.get('salesHistory:exportCsv')!
    const result = await exportHandler({}, [])

    expect(result).toEqual({ canceled: true })
  })
})
