import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ExpenseModal from './ExpenseModal'
import type { ExpenseRecord } from '../../../../shared/moneyReport'

const power: ExpenseRecord = {
  id: 'e2',
  expenseDate: '2026-11-20',
  category: 'Electricity & water',
  amountCents: 230000,
  note: 'Nov bill',
  createdAt: '',
  updatedAt: ''
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function renderModal(expense: ExpenseRecord | null = null): {
  onSave: ReturnType<typeof vi.fn>
  onClose: ReturnType<typeof vi.fn>
  container: HTMLElement
  user: ReturnType<typeof userEvent.setup>
} {
  const user = userEvent.setup()
  const onSave = vi.fn().mockResolvedValue(undefined)
  const onClose = vi.fn()
  const { container } = render(<ExpenseModal expense={expense} onSave={onSave} onClose={onClose} />)
  return { onSave, onClose, container, user }
}

const saveButton = (): HTMLElement => screen.getByRole('button', { name: 'Save' })

async function fillValid(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.selectOptions(screen.getByLabelText('Category'), 'Rent')
  await user.type(screen.getByLabelText('Amount (Baht)'), '5')
}

describe('ExpenseModal', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 9, 12))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens empty for a new expense, dated today and with no category chosen', () => {
    renderModal()

    expect(screen.getByRole('dialog', { name: 'Add expense' })).toBeInTheDocument()
    expect(screen.getByLabelText('Date')).toHaveValue('2026-12-09')
    expect(screen.getByLabelText('Date')).toHaveAttribute('max', '2026-12-09')
    expect(screen.getByLabelText('Date')).toHaveAttribute('type', 'date')
    expect(screen.getByLabelText('Category')).toHaveDisplayValue('Select category')
    expect(screen.getByRole('option', { name: 'Select category' })).toBeDisabled()
    expect(screen.getByLabelText('Amount (Baht)')).toHaveAttribute('inputmode', 'decimal')
    expect(screen.getByLabelText('Note')).toHaveAttribute('maxlength', '200')
    expect(screen.getByText('Goods added with Receive are already counted.')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
  })

  it.each(['', '0', '-5', '1,200', '12.345'])(
    'disables Save when the amount is "%s"',
    async (amount) => {
      const { onSave, user } = renderModal()
      await fillValid(user)
      expect(saveButton()).toBeEnabled()

      await user.clear(screen.getByLabelText('Amount (Baht)'))
      if (amount) {
        await user.type(screen.getByLabelText('Amount (Baht)'), amount)
      }

      expect(saveButton()).toBeDisabled()
      await user.type(screen.getByLabelText('Amount (Baht)'), '{Enter}')
      expect(onSave).not.toHaveBeenCalled()
    }
  )

  it('sends the amount in satang with the chosen category, then closes', async () => {
    const { onSave, onClose, user } = renderModal()

    await user.selectOptions(screen.getByLabelText('Category'), 'Rent')
    await user.type(screen.getByLabelText('Amount (Baht)'), '1200.5')
    await user.click(saveButton())

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith({
      expenseDate: '2026-12-09',
      category: 'Rent',
      amountCents: 120050,
      note: null
    })
  })

  it('trims the note', async () => {
    const { onSave, user } = renderModal()

    await fillValid(user)
    await user.type(screen.getByLabelText('Note'), '  Nov bill ')
    await user.click(saveButton())

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ note: 'Nov bill' }))
    )
  })

  it('disables Save until a category is chosen', async () => {
    const { user } = renderModal()

    await user.type(screen.getByLabelText('Amount (Baht)'), '100')

    expect(saveButton()).toBeDisabled()
  })

  it('disables Save when the date is cleared or in the future', async () => {
    const { onSave, user } = renderModal()
    await fillValid(user)

    await user.clear(screen.getByLabelText('Date'))
    expect(saveButton()).toBeDisabled()

    await user.type(screen.getByLabelText('Date'), '2026-12-10')
    expect(saveButton()).toBeDisabled()

    await user.clear(screen.getByLabelText('Date'))
    await user.type(screen.getByLabelText('Date'), '2026-12-08')
    expect(saveButton()).toBeEnabled()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('opens an existing expense with its values filled in', () => {
    renderModal(power)

    expect(screen.getByRole('dialog', { name: 'Edit expense' })).toBeInTheDocument()
    expect(screen.getByLabelText('Date')).toHaveValue('2026-11-20')
    expect(screen.getByLabelText('Category')).toHaveValue('Electricity & water')
    expect(screen.getByLabelText('Amount (Baht)')).toHaveValue('2300.00')
    expect(screen.getByLabelText('Note')).toHaveValue('Nov bill')
    expect(saveButton()).toBeEnabled()
  })

  it('calls onSave once on a double click and blocks closing while saving', async () => {
    const pending = deferred()
    const { onSave, onClose, container, user } = renderModal()
    onSave.mockReturnValue(pending.promise)
    await fillValid(user)

    await user.dblClick(saveButton())

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    await user.keyboard('{Escape}')
    await user.click(container.querySelector('.modal-backdrop') as HTMLElement)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(onClose).not.toHaveBeenCalled()

    pending.resolve()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('shows the error from saving in the dialog and stays open', async () => {
    const { onSave, onClose, user } = renderModal()
    onSave.mockRejectedValue(
      new Error(
        "Error invoking remote method 'money:addExpense': ExpenseValidationError: Date cannot be in the future"
      )
    )
    await fillValid(user)

    await user.click(saveButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Date cannot be in the future$/)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(saveButton()).toBeEnabled()
  })

  it('calls onClose on Cancel, on Escape and on a backdrop click, but not on a click inside', async () => {
    const { onClose, container, user } = renderModal()

    await user.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.keyboard('{Escape}')
    await user.click(container.querySelector('.modal-backdrop') as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(3)
  })
})
