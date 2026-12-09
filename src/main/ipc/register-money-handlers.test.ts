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
  app: { getPath: vi.fn() }
}))

import { registerMoneyHandlers } from './register-money-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { listExpenses } from '../database/repositories/expense-repository'
import { toLocalDateString } from '../../shared/receiving'
import type { ExpenseInput, ExpenseRecord } from '../../shared/moneyReport'

describe('registerMoneyHandlers', () => {
  let dir: string
  let client: DbClient
  let input: ExpenseInput
  let month: string

  beforeEach(() => {
    handlers.clear()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ipc-money-'))
    client = createDbClient(path.join(dir, 'pos.db'), path.resolve(__dirname, '../../../drizzle'))
    registerMoneyHandlers(client.db)
    const today = toLocalDateString(new Date())
    input = { expenseDate: today, category: 'Rent', amountCents: 1200000, note: null }
    month = today.slice(0, 7)
  })

  afterEach(() => {
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('registers every money channel', () => {
    expect([...handlers.keys()].sort()).toEqual([
      'money:addExpense',
      'money:deleteExpense',
      'money:month',
      'money:stockValue',
      'money:updateExpense'
    ])
  })

  it('returns the stock value and the month summary from the repositories', () => {
    expect(handlers.get('money:stockValue')!({})).toEqual({ valueCents: 0, unknownCostQuantity: 0 })

    const added = handlers.get('money:addExpense')!({}, input) as ExpenseRecord
    expect(handlers.get('money:month')!({}, month)).toEqual({
      month,
      salesCents: 0,
      refundCents: 0,
      goodsCents: 0,
      goodsNoCostQuantity: 0,
      otherExpenseCents: 1200000,
      expenses: [added]
    })
  })

  it('reports a month that is not text as badly written', () => {
    for (const invalid of [undefined, null, 202612, {}]) {
      expect(() => handlers.get('money:month')!({}, invalid)).toThrow(
        'Month must be written YYYY-MM'
      )
    }
  })

  it('adds, updates and deletes an expense through the repository', () => {
    const added = handlers.get('money:addExpense')!({}, input) as ExpenseRecord
    expect(added).toMatchObject(input)
    expect(listExpenses(client.db, month)).toEqual([added])

    const updated = handlers.get('money:updateExpense')!({}, added.id, {
      ...input,
      category: 'Wages',
      note: ' Staff '
    }) as ExpenseRecord
    expect(updated).toMatchObject({ id: added.id, category: 'Wages', note: 'Staff' })
    expect(listExpenses(client.db, month)).toEqual([updated])

    expect(handlers.get('money:deleteExpense')!({}, added.id)).toBeUndefined()
    expect(listExpenses(client.db, month)).toEqual([])
  })

  it('passes the repository checks through', () => {
    expect(() => handlers.get('money:addExpense')!({}, undefined)).toThrow(
      'Expense details are missing'
    )
    expect(() => handlers.get('money:addExpense')!({}, { ...input, amountCents: 0 })).toThrow(
      'Amount must be more than 0'
    )
    expect(listExpenses(client.db, month)).toEqual([])
  })

  it('reports an id that is not text as a missing expense', () => {
    handlers.get('money:addExpense')!({}, input)
    const before = listExpenses(client.db, month)

    for (const id of [undefined, null, 5, {}]) {
      expect(() => handlers.get('money:updateExpense')!({}, id, input)).toThrow(
        'The expense no longer exists'
      )
      expect(() => handlers.get('money:deleteExpense')!({}, id)).toThrow(
        'The expense no longer exists'
      )
    }
    expect(listExpenses(client.db, month)).toEqual(before)
  })
})
