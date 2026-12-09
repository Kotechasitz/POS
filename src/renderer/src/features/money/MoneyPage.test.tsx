import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MoneyPage from './MoneyPage'
import type { ExpenseRecord, MonthSummary, StockValue } from '../../../../shared/moneyReport'

function summary(overrides: Partial<MonthSummary> = {}): MonthSummary {
  return {
    month: '2026-12',
    salesCents: 0,
    refundCents: 0,
    goodsCents: 0,
    goodsNoCostQuantity: 0,
    otherExpenseCents: 0,
    expenses: [],
    ...overrides
  }
}

const rent: ExpenseRecord = {
  id: 'e1',
  expenseDate: '2026-12-05',
  category: 'Rent',
  amountCents: 1200000,
  note: null,
  createdAt: '',
  updatedAt: ''
}
const power: ExpenseRecord = {
  id: 'e2',
  expenseDate: '2026-12-07',
  category: 'Electricity & water',
  amountCents: 230000,
  note: 'Nov bill',
  createdAt: '',
  updatedAt: ''
}

const stock: StockValue = { valueCents: 4820000, unknownCostQuantity: 0 }

// Built the way the page builds them, so the test passes in any locale.
const dateLabel = (y: number, m: number, d: number): string =>
  new Date(y, m - 1, d).toLocaleDateString()
const monthLabel = (y: number, m: number): string =>
  new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (err: Error) => void
} {
  let resolve: (value: T) => void = () => {}
  let reject: (err: Error) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

type Mock = ReturnType<typeof vi.fn>

function api(): {
  stockValue: Mock
  month: Mock
  addExpense: Mock
  updateExpense: Mock
  deleteExpense: Mock
} {
  return window.api.money as unknown as ReturnType<typeof api>
}

// The amount shown next to a label in the summary.
function lineValue(label: string): string | null | undefined {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent
}

async function renderPage(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  render(<MoneyPage />)
  await screen.findByText('Total in')
  return user
}

describe('MoneyPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 9, 12))
    window.api = {
      money: {
        stockValue: vi.fn().mockResolvedValue(stock),
        month: vi.fn().mockImplementation((month: string) => Promise.resolve(summary({ month }))),
        addExpense: vi.fn().mockResolvedValue(rent),
        updateExpense: vi.fn().mockResolvedValue(rent),
        deleteExpense: vi.fn().mockResolvedValue(undefined)
      }
    } as unknown as Window['api']
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens on the current month with Next month disabled, and shows the stock value', async () => {
    await renderPage()

    expect(screen.getByRole('heading', { name: 'Money' })).toBeInTheDocument()
    expect(api().month).toHaveBeenCalledWith('2026-12')
    expect(api().month).toHaveBeenCalledTimes(1)
    expect(screen.getByText(monthLabel(2026, 12))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled()
    await waitFor(() => expect(lineValue('Stock value now')).toBe('฿48200.00'))
    expect(screen.getByText('Estimated, assuming older stock sells first.')).toBeInTheDocument()
    expect(screen.getByText('No expenses this month')).toBeInTheDocument()
  })

  it('works out the totals, with refunds shown as money taken off', async () => {
    api().month.mockResolvedValue(
      summary({
        salesCents: 6300000,
        refundCents: 100000,
        goodsCents: 3150000,
        otherExpenseCents: 1430000
      })
    )
    await renderPage()

    expect(lineValue('Sales')).toBe('฿63000.00')
    expect(lineValue('Refunds')).toBe('-฿1000.00')
    expect(lineValue('Total in')).toBe('฿62000.00')
    expect(lineValue('Goods received')).toBe('฿31500.00')
    expect(lineValue('Other expenses')).toBe('฿14300.00')
    expect(lineValue('Total out')).toBe('฿45800.00')
    expect(lineValue('In minus out')).toBe('฿16200.00')
    expect(
      screen.getByText('Counts stock added with Receive. Opening stock is not counted.')
    ).toBeInTheDocument()
  })

  it('shows In minus out with a minus sign when more went out than came in', async () => {
    api().month.mockResolvedValue(summary({ salesCents: 100000, goodsCents: 300000 }))
    await renderPage()

    expect(lineValue('In minus out')).toBe('-฿2000.00')
  })

  it('shows Refunds as ฿0.00, not -฿0.00, when there are none', async () => {
    api().month.mockResolvedValue(summary({ salesCents: 100000 }))
    await renderPage()

    expect(lineValue('Refunds')).toBe('฿0.00')
  })

  it('shows the cost unknown and received without cost lines when there are such pieces', async () => {
    api().stockValue.mockResolvedValue({ valueCents: 4820000, unknownCostQuantity: 35 })
    api().month.mockResolvedValue(summary({ goodsNoCostQuantity: 4 }))
    await renderPage()

    expect(await screen.findByText('+ 35 pcs cost unknown')).toBeInTheDocument()
    expect(screen.getByText('+ 4 pcs received without cost')).toBeInTheDocument()
  })

  it('hides the cost unknown and received without cost lines when they are 0', async () => {
    await renderPage()
    await waitFor(() => expect(lineValue('Stock value now')).toBe('฿48200.00'))

    expect(screen.queryByText(/cost unknown/)).not.toBeInTheDocument()
    expect(screen.queryByText(/received without cost/)).not.toBeInTheDocument()
  })

  it('lists the month expenses with date, category, note and amount', async () => {
    api().month.mockResolvedValue(summary({ expenses: [power, rent] }))
    await renderPage()

    const rows = within(screen.getByRole('table')).getAllByRole('row')
    expect(rows[0]).toHaveTextContent('DateCategoryNoteAmount')
    expect(
      within(rows[1])
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
    ).toEqual([dateLabel(2026, 12, 7), 'Electricity & water', 'Nov bill', '฿2300.00', 'EditDelete'])
    expect(within(rows[2]).getAllByRole('cell')[2]).toHaveTextContent(/^—$/)
    expect(
      screen.getByRole('button', { name: `Edit Rent ${dateLabel(2026, 12, 5)}` })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: `Delete Rent ${dateLabel(2026, 12, 5)}` })
    ).toBeInTheDocument()
    expect(screen.queryByText('No expenses this month')).not.toBeInTheDocument()
  })

  it('keeps the latest month on screen when an earlier month answers last', async () => {
    const november = deferred<MonthSummary>()
    const october = deferred<MonthSummary>()
    api().month.mockImplementation((month: string) =>
      month === '2026-11'
        ? november.promise
        : month === '2026-10'
          ? october.promise
          : Promise.resolve(summary({ month }))
    )
    const user = await renderPage()

    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByText(monthLabel(2026, 10))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next month' })).toBeEnabled()

    await act(async () => october.resolve(summary({ month: '2026-10', salesCents: 300000 })))
    await waitFor(() => expect(lineValue('Sales')).toBe('฿3000.00'))

    await act(async () => november.resolve(summary({ month: '2026-11', salesCents: 9900000 })))
    expect(lineValue('Sales')).toBe('฿3000.00')
    expect(screen.queryByText('฿99000.00')).not.toBeInTheDocument()
    expect(screen.getByText(monthLabel(2026, 10))).toBeInTheDocument()
  })

  it('shows no figures while a month is loading', async () => {
    const november = deferred<MonthSummary>()
    api().month.mockImplementation((month: string) =>
      month === '2026-11' ? november.promise : Promise.resolve(summary({ salesCents: 6300000 }))
    )
    const user = await renderPage()

    await user.click(screen.getByRole('button', { name: 'Previous month' }))

    expect(screen.queryByText('Total in')).not.toBeInTheDocument()
    expect(screen.queryByText('฿63000.00')).not.toBeInTheDocument()
  })

  it('shows an error and Retry month, not the previous month figures, when a month fails to load', async () => {
    api().month.mockResolvedValue(summary({ salesCents: 6300000 }))
    const user = await renderPage()
    expect(lineValue('Sales')).toBe('฿63000.00')
    api().month.mockRejectedValueOnce(
      new Error("Error invoking remote method 'money:month': Error: disk unavailable")
    )

    await user.click(screen.getByRole('button', { name: 'Previous month' }))

    const retry = await screen.findByRole('button', { name: 'Retry month' })
    expect(retry.closest('[role="alert"]')).toHaveTextContent('disk unavailable')
    expect(screen.queryByText('฿63000.00')).not.toBeInTheDocument()
    expect(screen.queryByText('Total in')).not.toBeInTheDocument()

    api().month.mockResolvedValue(summary({ month: '2026-11', salesCents: 500 }))
    await user.click(retry)

    await waitFor(() => expect(lineValue('Sales')).toBe('฿5.00'))
    expect(api().month).toHaveBeenLastCalledWith('2026-11')
  })

  it('still shows the month when the stock value fails, with its own Retry', async () => {
    api().stockValue.mockRejectedValueOnce(new Error('stock unavailable'))
    api().month.mockResolvedValue(summary({ salesCents: 6300000 }))
    const user = await renderPage()

    const retry = await screen.findByRole('button', { name: 'Retry stock value' })
    expect(retry.closest('[role="alert"]')).toHaveTextContent('stock unavailable')
    expect(lineValue('Sales')).toBe('฿63000.00')
    expect(screen.queryByRole('button', { name: 'Retry month' })).not.toBeInTheDocument()

    await user.click(retry)

    await waitFor(() => expect(lineValue('Stock value now')).toBe('฿48200.00'))
    expect(api().stockValue).toHaveBeenCalledTimes(2)
  })

  it('goes to the month of a saved expense and loads it', async () => {
    const user = await renderPage()

    await user.click(screen.getByRole('button', { name: 'Add expense' }))
    const dialog = screen.getByRole('dialog', { name: 'Add expense' })
    await user.clear(within(dialog).getByLabelText('Date'))
    await user.type(within(dialog).getByLabelText('Date'), '2026-11-20')
    await user.selectOptions(within(dialog).getByLabelText('Category'), 'Rent')
    await user.type(within(dialog).getByLabelText('Amount (Baht)'), '500')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(api().month).toHaveBeenLastCalledWith('2026-11'))
    expect(api().addExpense).toHaveBeenCalledWith({
      expenseDate: '2026-11-20',
      category: 'Rent',
      amountCents: 50000,
      note: null
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText(monthLabel(2026, 11))).toBeInTheDocument()
  })

  it('reloads the month after saving an expense into the month on screen', async () => {
    api().month.mockResolvedValue(summary({ expenses: [rent] }))
    const user = await renderPage()

    await user.click(screen.getByRole('button', { name: `Edit Rent ${dateLabel(2026, 12, 5)}` }))
    const dialog = screen.getByRole('dialog', { name: 'Edit expense' })
    await user.clear(within(dialog).getByLabelText('Amount (Baht)'))
    await user.type(within(dialog).getByLabelText('Amount (Baht)'), '13000')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(api().month).toHaveBeenCalledTimes(2))
    expect(api().updateExpense).toHaveBeenCalledWith('e1', {
      expenseDate: '2026-12-05',
      category: 'Rent',
      amountCents: 1300000,
      note: null
    })
    expect(api().addExpense).not.toHaveBeenCalled()
    expect(api().month).toHaveBeenLastCalledWith('2026-12')
  })

  it('does not delete when the delete dialog is cancelled', async () => {
    api().month.mockResolvedValue(summary({ expenses: [rent] }))
    const user = await renderPage()

    await user.click(screen.getByRole('button', { name: `Delete Rent ${dateLabel(2026, 12, 5)}` }))
    const dialog = screen.getByRole('dialog', { name: 'Delete this expense?' })
    expect(dialog).toHaveTextContent(`Rent · ${dateLabel(2026, 12, 5)} · ฿12000.00`)
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(api().deleteExpense).not.toHaveBeenCalled()
  })

  it('deletes by id, closes the dialog and reloads the month', async () => {
    api().month.mockResolvedValue(summary({ expenses: [rent] }))
    const user = await renderPage()

    await user.click(screen.getByRole('button', { name: `Delete Rent ${dateLabel(2026, 12, 5)}` }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api().deleteExpense).toHaveBeenCalledWith('e1')
    expect(api().deleteExpense).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(api().month).toHaveBeenCalledTimes(2))
  })

  it('shows a failed delete in the dialog and reloads the month', async () => {
    api().month.mockResolvedValue(summary({ expenses: [rent] }))
    api().deleteExpense.mockRejectedValue(
      new Error(
        "Error invoking remote method 'money:deleteExpense': ExpenseValidationError: The expense no longer exists"
      )
    )
    const user = await renderPage()

    await user.click(screen.getByRole('button', { name: `Delete Rent ${dateLabel(2026, 12, 5)}` }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /^The expense no longer exists$/
    )
    expect(screen.getByRole('dialog')).toBe(dialog)
    await waitFor(() => expect(api().month).toHaveBeenCalledTimes(2))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('The expense no longer exists')
  })
})
