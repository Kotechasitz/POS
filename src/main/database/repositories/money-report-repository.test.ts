import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { getMonthSummary } from './money-report-repository'
import { createExpense, ExpenseValidationError } from './expense-repository'
import { writeOffStock } from './write-off-repository'
import type { ReceiptSource } from '../../../shared/receiving'

// Months are 0-based, as in new Date(): at(2026, 11, 5) is 5 December 2026, local time.
const at = (year: number, month: number, day: number, hour = 12, minute = 0): string =>
  new Date(year, month, day, hour, minute).toISOString()

describe('money report repository', () => {
  let dir: string
  let client: DbClient
  const originalTz = process.env.TZ

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-money-report-'))
    client = createDbClient(
      path.join(dir, 'pos.db'),
      path.resolve(__dirname, '../../../../drizzle')
    )
  })

  afterEach(() => {
    if (originalTz === undefined) {
      delete process.env.TZ
    } else {
      process.env.TZ = originalTz
    }
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function addProduct(id: string): void {
    client.sqlite
      .prepare(
        "INSERT INTO products (id, barcode, name, price_cents, stock, created_at, updated_at) VALUES (?, ?, ?, 100, 0, 'x', 'x')"
      )
      .run(id, id, id)
  }

  function addSale(totalCents: number, createdAt: string, status = 'COMPLETED'): string {
    const id = randomUUID()
    client.sqlite
      .prepare('INSERT INTO sales (id, total_cents, status, created_at) VALUES (?, ?, ?, ?)')
      .run(id, totalCents, status, createdAt)
    return id
  }

  function addRefund(saleId: string, refundCents: number, createdAt: string): void {
    client.sqlite
      .prepare(
        "INSERT INTO sale_returns (id, sale_id, reason, refund_method, refund_cents, created_at) VALUES (?, ?, 'x', 'CASH', ?, ?)"
      )
      .run(randomUUID(), saleId, refundCents, createdAt)
  }

  // A receipt with its own ledger row, adding its quantity to the product's stock.
  function addReceipt(
    productId: string,
    source: ReceiptSource,
    quantity: number,
    unitCostCents: number | null,
    receivedAt: string
  ): string {
    const transactionId = randomUUID()
    const receiptId = randomUUID()
    client.sqlite
      .prepare(
        'INSERT INTO stock_transactions (id, product_id, type, quantity, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(transactionId, productId, source, quantity, receivedAt)
    client.sqlite
      .prepare(
        'INSERT INTO stock_receipts (id, product_id, stock_transaction_id, quantity, unit_cost_cents, source, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(receiptId, productId, transactionId, quantity, unitCostCents, source, receivedAt)
    client.sqlite
      .prepare('UPDATE products SET stock = stock + ? WHERE id = ?')
      .run(quantity, productId)
    return receiptId
  }

  it('is all zero for an empty month', () => {
    expect(getMonthSummary(client.db, '2026-12')).toEqual({
      month: '2026-12',
      salesCents: 0,
      refundCents: 0,
      goodsCents: 0,
      goodsNoCostQuantity: 0,
      otherExpenseCents: 0,
      expenses: []
    })
  })

  it('counts completed bills only', () => {
    addSale(10000, at(2026, 11, 5))
    addSale(5000, at(2026, 11, 5), 'VOID')

    expect(getMonthSummary(client.db, '2026-12').salesCents).toBe(10000)
  })

  it('takes a refund off the month the bill was sold, not the month it was refunded', () => {
    const november = addSale(10000, at(2026, 10, 20))
    addRefund(november, 4000, at(2026, 11, 3))

    expect(getMonthSummary(client.db, '2026-11')).toMatchObject({
      salesCents: 10000,
      refundCents: 4000
    })
    expect(getMonthSummary(client.db, '2026-12')).toMatchObject({ salesCents: 0, refundCents: 0 })
  })

  it("splits months on the machine's local time, not UTC", () => {
    process.env.TZ = 'Asia/Bangkok'
    // Fails loudly if the time zone did not apply, instead of passing by accident.
    expect(new Date(2026, 11, 1).getTimezoneOffset()).toBe(-420)
    // 00:30 on 1 December in Bangkok is still 30 November in UTC.
    addSale(100, at(2026, 11, 1, 0, 30))
    addSale(200, at(2026, 10, 30, 23, 30))

    expect(getMonthSummary(client.db, '2026-12').salesCents).toBe(100)
    expect(getMonthSummary(client.db, '2026-11').salesCents).toBe(200)
  })

  it('counts goods received with Receive only, and the pieces received without cost', () => {
    addProduct('p1')
    addReceipt('p1', 'RECEIVE', 10, 5000, at(2026, 11, 2))
    addReceipt('p1', 'RECEIVE', 4, null, at(2026, 11, 3))
    addReceipt('p1', 'INITIAL', 5, 100, at(2026, 11, 4))
    addReceipt('p1', 'REPACK', 5, 100, at(2026, 11, 5))
    addReceipt('p1', 'RETURN', 1, null, at(2026, 11, 6))
    addReceipt('p1', 'RECEIVE', 3, 7000, at(2026, 10, 30))

    expect(getMonthSummary(client.db, '2026-12')).toMatchObject({
      goodsCents: 50000,
      goodsNoCostQuantity: 4
    })
  })

  it('does not take later write-offs off the goods received', () => {
    addProduct('p1')
    const receiptId = addReceipt('p1', 'RECEIVE', 10, 5000, at(2026, 11, 2))
    writeOffStock(client.db, {
      productId: 'p1',
      receiptId,
      quantity: 4,
      reason: 'DAMAGED',
      note: null
    })

    expect(getMonthSummary(client.db, '2026-12').goodsCents).toBe(50000)
  })

  it("adds up the month's expenses and lists them", () => {
    const now = new Date(2026, 11, 9, 12)
    const rent = createExpense(
      client.db,
      { expenseDate: '2026-11-05', category: 'Rent', amountCents: 1200000, note: null },
      now
    )
    const power = createExpense(
      client.db,
      {
        expenseDate: '2026-11-20',
        category: 'Electricity & water',
        amountCents: 230000,
        note: null
      },
      now
    )
    createExpense(
      client.db,
      { expenseDate: '2026-10-31', category: 'Other', amountCents: 100, note: null },
      now
    )

    expect(getMonthSummary(client.db, '2026-11')).toMatchObject({
      otherExpenseCents: 1430000,
      expenses: [power, rent]
    })
  })

  it('rejects a month that is not written YYYY-MM', () => {
    for (const month of ['2026-13', '2026-1', 202612, undefined]) {
      expect(() => getMonthSummary(client.db, month as string)).toThrow(
        new ExpenseValidationError('Month must be written YYYY-MM')
      )
    }
  })
})
