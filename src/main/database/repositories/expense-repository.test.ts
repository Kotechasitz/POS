import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import {
  createExpense,
  deleteExpense,
  listExpenses,
  updateExpense,
  ExpenseValidationError
} from './expense-repository'
import type { ExpenseInput } from '../../../shared/moneyReport'

const NOW = new Date(2026, 11, 9, 12)
const RENT: ExpenseInput = {
  expenseDate: '2026-12-05',
  category: 'Rent',
  amountCents: 1200000,
  note: null
}

describe('expense repository', () => {
  let dir: string
  let client: DbClient

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-expense-repo-'))
    client = createDbClient(
      path.join(dir, 'pos.db'),
      path.resolve(__dirname, '../../../../drizzle')
    )
  })

  afterEach(() => {
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('stores an expense and trims the note', () => {
    const stored = createExpense(client.db, { ...RENT, note: '  Nov bill ' }, NOW)
    const blank = createExpense(client.db, { ...RENT, note: '   ' }, NOW)

    expect(stored).toMatchObject({ ...RENT, note: 'Nov bill' })
    expect(stored.id).toEqual(expect.any(String))
    expect(stored.createdAt).toBe(NOW.toISOString())
    expect(stored.updatedAt).toBe(NOW.toISOString())
    expect(blank.note).toBeNull()
    expect(listExpenses(client.db, '2026-12')).toEqual([blank, stored])
  })

  it('rejects each invalid field', () => {
    const cases: [unknown, string][] = [
      [null, 'Expense details are missing'],
      ['x', 'Expense details are missing'],
      [{ ...RENT, expenseDate: '2026-02-30' }, 'Date must be a real date written YYYY-MM-DD'],
      [{ ...RENT, expenseDate: '5/12/2026' }, 'Date must be a real date written YYYY-MM-DD'],
      [{ ...RENT, expenseDate: undefined }, 'Date must be a real date written YYYY-MM-DD'],
      [{ ...RENT, expenseDate: '2027-01-01' }, 'Date cannot be in the future'],
      [{ ...RENT, category: 'Food' }, 'Choose a category from the list'],
      [{ ...RENT, category: 'rent' }, 'Choose a category from the list'],
      [{ ...RENT, amountCents: 0 }, 'Amount must be more than 0'],
      [{ ...RENT, amountCents: -5 }, 'Amount must be more than 0'],
      [{ ...RENT, amountCents: 12.5 }, 'Amount must be more than 0'],
      [{ ...RENT, amountCents: '100' }, 'Amount must be more than 0'],
      [{ ...RENT, amountCents: Number.MAX_SAFE_INTEGER + 1 }, 'Amount is too large'],
      [{ ...RENT, amountCents: Infinity }, 'Amount is too large'],
      [{ ...RENT, note: 5 }, 'Note must be text'],
      [{ ...RENT, note: undefined }, 'Note must be text'],
      [{ ...RENT, note: 'x'.repeat(201) }, 'Note must be 200 characters or fewer']
    ]
    for (const [input, message] of cases) {
      expect(() => createExpense(client.db, input as ExpenseInput, NOW)).toThrow(
        new ExpenseValidationError(message)
      )
    }
    expect(() => updateExpense(client.db, 'missing', RENT, NOW)).toThrow(
      new ExpenseValidationError('The expense no longer exists')
    )
    expect(() => deleteExpense(client.db, 'missing')).toThrow(
      new ExpenseValidationError('The expense no longer exists')
    )
    for (const month of ['2026-13', '2026-00', '2026-1', '2026-12-01', 202612]) {
      expect(() => listExpenses(client.db, month as string)).toThrow(
        new ExpenseValidationError('Month must be written YYYY-MM')
      )
    }
    expect(listExpenses(client.db, '2026-12')).toEqual([])
  })

  it('accepts a note of exactly 200 characters after trimming', () => {
    const note = 'x'.repeat(200)
    expect(createExpense(client.db, { ...RENT, note: ` ${note} ` }, NOW).note).toBe(note)
  })

  it('accepts today and rejects tomorrow', () => {
    expect(createExpense(client.db, { ...RENT, expenseDate: '2026-12-09' }, NOW)).toMatchObject({
      expenseDate: '2026-12-09'
    })
    expect(() => createExpense(client.db, { ...RENT, expenseDate: '2026-12-10' }, NOW)).toThrow(
      new ExpenseValidationError('Date cannot be in the future')
    )
  })

  it('lists only the asked month, newest date first', () => {
    const add = (expenseDate: string): string =>
      createExpense(client.db, { ...RENT, expenseDate }, NOW).id
    add('2026-11-30')
    const first = add('2026-12-01')
    const fifthEarlier = add('2026-12-05')
    const fifthLater = add('2026-12-05')
    const ninth = add('2026-12-09')

    expect(listExpenses(client.db, '2026-12').map((expense) => expense.id)).toEqual([
      ninth,
      fifthLater,
      fifthEarlier,
      first
    ])
    expect(listExpenses(client.db, '2026-11').map((expense) => expense.expenseDate)).toEqual([
      '2026-11-30'
    ])
    expect(listExpenses(client.db, '2026-10')).toEqual([])
  })

  it('updates and deletes by id', () => {
    const created = createExpense(client.db, RENT, new Date(2026, 11, 5, 9))
    const later = new Date(2026, 11, 9, 12)

    const updated = updateExpense(
      client.db,
      created.id,
      { expenseDate: '2026-11-20', category: 'Wages', amountCents: 500000, note: ' Nov ' },
      later
    )

    expect(updated).toEqual({
      id: created.id,
      expenseDate: '2026-11-20',
      category: 'Wages',
      amountCents: 500000,
      note: 'Nov',
      createdAt: created.createdAt,
      updatedAt: later.toISOString()
    })
    expect(listExpenses(client.db, '2026-12')).toEqual([])
    expect(listExpenses(client.db, '2026-11')).toEqual([updated])

    deleteExpense(client.db, created.id)

    expect(listExpenses(client.db, '2026-11')).toEqual([])
  })

  it('reports a missing expense on update and delete', () => {
    const created = createExpense(client.db, RENT, NOW)
    deleteExpense(client.db, created.id)

    expect(() => updateExpense(client.db, created.id, RENT, NOW)).toThrow(
      new ExpenseValidationError('The expense no longer exists')
    )
    expect(() => deleteExpense(client.db, created.id)).toThrow(
      new ExpenseValidationError('The expense no longer exists')
    )
    for (const id of [undefined, null, 5]) {
      expect(() => updateExpense(client.db, id as unknown as string, RENT, NOW)).toThrow(
        'The expense no longer exists'
      )
      expect(() => deleteExpense(client.db, id as unknown as string)).toThrow(
        'The expense no longer exists'
      )
    }
  })
})
