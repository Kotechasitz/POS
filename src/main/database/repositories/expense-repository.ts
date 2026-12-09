import { randomUUID } from 'node:crypto'
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { expenses } from '../schema'
import {
  EXPENSE_CATEGORIES,
  EXPENSE_NOTE_MAX_LENGTH,
  type ExpenseInput,
  type ExpenseRecord
} from '../../../shared/moneyReport'
import { toLocalDateString } from '../../../shared/receiving'
import { dayNumber } from './receiving-repository'

export class ExpenseValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExpenseValidationError'
  }
}

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

export function assertMonth(month: unknown): asserts month is string {
  if (typeof month !== 'string' || !MONTH_PATTERN.test(month)) {
    throw new ExpenseValidationError('Month must be written YYYY-MM')
  }
}

// The input comes straight from the renderer, so every field is checked; a missing field is an error.
function validateExpense(input: ExpenseInput, now: Date): ExpenseInput {
  if (typeof input !== 'object' || input === null) {
    throw new ExpenseValidationError('Expense details are missing')
  }
  const { expenseDate, category, amountCents, note } = input
  if (dayNumber(expenseDate) === null) {
    throw new ExpenseValidationError('Date must be a real date written YYYY-MM-DD')
  }
  if (expenseDate > toLocalDateString(now)) {
    throw new ExpenseValidationError('Date cannot be in the future')
  }
  if (!EXPENSE_CATEGORIES.some((known) => known === category)) {
    throw new ExpenseValidationError('Choose a category from the list')
  }
  if (typeof amountCents === 'number' && amountCents > Number.MAX_SAFE_INTEGER) {
    throw new ExpenseValidationError('Amount is too large')
  }
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new ExpenseValidationError('Amount must be more than 0')
  }
  if (note !== null && typeof note !== 'string') {
    throw new ExpenseValidationError('Note must be text')
  }
  const trimmed = note === null || note.trim().length === 0 ? null : note.trim()
  if (trimmed !== null && trimmed.length > EXPENSE_NOTE_MAX_LENGTH) {
    throw new ExpenseValidationError(`Note must be ${EXPENSE_NOTE_MAX_LENGTH} characters or fewer`)
  }
  return { expenseDate, category, amountCents, note: trimmed }
}

function missingExpense(): ExpenseValidationError {
  return new ExpenseValidationError('The expense no longer exists')
}

export function createExpense(
  db: BetterSQLite3Database,
  input: ExpenseInput,
  now: Date = new Date()
): ExpenseRecord {
  const clean = validateExpense(input, now)
  const at = now.toISOString()
  const record: ExpenseRecord = { id: randomUUID(), ...clean, createdAt: at, updatedAt: at }
  db.insert(expenses).values(record).run()
  return record
}

export function updateExpense(
  db: BetterSQLite3Database,
  id: string,
  input: ExpenseInput,
  now: Date = new Date()
): ExpenseRecord {
  return db.transaction((tx) => {
    const clean = validateExpense(input, now)
    const existing =
      typeof id === 'string'
        ? tx.select().from(expenses).where(eq(expenses.id, id)).get()
        : undefined
    if (!existing) {
      throw missingExpense()
    }
    const updatedAt = now.toISOString()
    tx.update(expenses)
      .set({ ...clean, updatedAt })
      .where(eq(expenses.id, id))
      .run()
    return { ...existing, ...clean, updatedAt }
  })
}

export function deleteExpense(db: BetterSQLite3Database, id: string): void {
  const deleted =
    typeof id === 'string' ? db.delete(expenses).where(eq(expenses.id, id)).run().changes : 0
  if (deleted === 0) {
    throw missingExpense()
  }
}

// `month` is YYYY-MM. Newest date first; on the same date the expense recorded last comes first.
export function listExpenses(db: BetterSQLite3Database, month: string): ExpenseRecord[] {
  assertMonth(month)
  // Stored rows hold validated categories.
  return db
    .select()
    .from(expenses)
    .where(and(gte(expenses.expenseDate, `${month}-01`), lte(expenses.expenseDate, `${month}-31`)))
    .orderBy(desc(expenses.expenseDate), desc(sql`rowid`))
    .all() as ExpenseRecord[]
}
