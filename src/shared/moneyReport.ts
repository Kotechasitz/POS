export const EXPENSE_CATEGORIES = [
  'Rent',
  'Electricity & water',
  'Wages',
  'Supplies',
  'Transport',
  'Other'
] as const

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]

export const EXPENSE_NOTE_MAX_LENGTH = 200

export interface ExpenseInput {
  // YYYY-MM-DD on the machine's local calendar.
  expenseDate: string
  category: ExpenseCategory
  amountCents: number
  note: string | null
}

export interface ExpenseRecord extends ExpenseInput {
  id: string
  createdAt: string
  updatedAt: string
}

export interface StockValue {
  valueCents: number
  // Pieces in stock with no cost to value them by; they are not in valueCents.
  unknownCostQuantity: number
}

export interface MonthSummary {
  // YYYY-MM
  month: string
  salesCents: number
  // Refunds of bills sold this month, whenever they were refunded.
  refundCents: number
  goodsCents: number
  goodsNoCostQuantity: number
  otherExpenseCents: number
  expenses: ExpenseRecord[]
}
