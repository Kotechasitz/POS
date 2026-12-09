import { ipcMain } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  createExpense,
  deleteExpense,
  updateExpense
} from '../database/repositories/expense-repository'
import { getMonthSummary } from '../database/repositories/money-report-repository'
import { getStockValue } from '../database/repositories/receiving-repository'
import type {
  ExpenseInput,
  ExpenseRecord,
  MonthSummary,
  StockValue
} from '../../shared/moneyReport'

// The repository checks every argument itself, including an id that is not text.
export function registerMoneyHandlers(db: BetterSQLite3Database): void {
  ipcMain.handle('money:addExpense', (_event, input: unknown): ExpenseRecord =>
    createExpense(db, input as ExpenseInput)
  )

  ipcMain.handle('money:updateExpense', (_event, id: unknown, input: unknown): ExpenseRecord =>
    updateExpense(db, id as string, input as ExpenseInput)
  )

  ipcMain.handle('money:deleteExpense', (_event, id: unknown): void =>
    deleteExpense(db, id as string)
  )

  ipcMain.handle('money:stockValue', (): StockValue => getStockValue(db))

  ipcMain.handle('money:month', (_event, month: unknown): MonthSummary =>
    getMonthSummary(db, month as string)
  )
}
