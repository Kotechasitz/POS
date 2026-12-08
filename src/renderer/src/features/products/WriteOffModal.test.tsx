import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import WriteOffModal from './WriteOffModal'
import { toLocalDateString } from '../../../../shared/receiving'
import type { WriteOffLot, WriteOffOptions } from '../../../../shared/writeOffs'

// Expires first, has a cost.
const expiringLot: WriteOffLot = {
  receiptId: 'r-2',
  lotNumber: 'L-2311',
  expiryDate: '2026-12-01',
  receivedAt: '2026-11-20T03:00:00.000Z',
  remaining: 4,
  unitCostCents: 8000
}
// No lot number, no expiry, no cost.
const plainLot: WriteOffLot = {
  receiptId: 'r-1',
  lotNumber: null,
  expiryDate: null,
  receivedAt: '2026-11-01T03:00:00.000Z',
  remaining: 8,
  unitCostCents: null
}
const catFood: WriteOffOptions = {
  productName: 'Cat Food A 1kg',
  stock: 12,
  lots: [expiringLot, plainLot]
}

let options: ReturnType<typeof vi.fn>
let create: ReturnType<typeof vi.fn>

beforeEach(() => {
  options = vi.fn().mockResolvedValue(catFood)
  create = vi.fn().mockResolvedValue({})
  window.api = { writeOffs: { options, create } } as unknown as Window['api']
})

function renderModal(
  props: Partial<React.ComponentProps<typeof WriteOffModal>> = {}
): ReturnType<typeof render> {
  return render(
    <WriteOffModal productId="p-1" onWrittenOff={vi.fn()} onCancel={vi.fn()} {...props} />
  )
}

async function waitForLoad(): Promise<void> {
  await screen.findByRole('dialog', { name: 'Write off — Cat Food A 1kg (in stock 12)' })
}

function lotField(): HTMLElement {
  return screen.getByLabelText('Lot')
}

function quantityField(): HTMLElement {
  return screen.getByLabelText('Quantity')
}

function writeOffButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Write off' })
}

async function setQuantity(user: ReturnType<typeof userEvent.setup>, value: string): Promise<void> {
  await user.clear(quantityField())
  await user.type(quantityField(), value)
}

const holdingMore = 'Holding more? Write the rest off as "Not tied to a lot".'

describe('WriteOffModal', () => {
  it('loads the product and titles the dialog with its name and stock', async () => {
    renderModal()

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    await waitForLoad()
    expect(options).toHaveBeenCalledWith('p-1')
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument()
  })

  it('lists Not tied to a lot, then each lot with its lot, expiry, received date and what is left', async () => {
    renderModal()
    await waitForLoad()

    const labels = Array.from((lotField() as HTMLSelectElement).options).map(
      (option) => option.textContent
    )
    expect(labels).toEqual([
      'Choose a lot',
      'Not tied to a lot',
      `L-2311 · exp 2026-12-01 · received ${toLocalDateString(new Date(expiringLot.receivedAt))} · 4 left`,
      `No lot · exp No expiry · received ${toLocalDateString(new Date(plainLot.receivedAt))} · 8 left`
    ])
  })

  describe('Lot to start with', () => {
    it('makes the user choose when a lot has an expiry date, and Write off waits for it', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()

      expect(lotField()).toHaveValue('')
      expect(lotField()).toHaveFocus()
      await setQuantity(user, '1')
      await user.selectOptions(screen.getByLabelText('Reason'), 'Damaged')
      expect(writeOffButton()).toBeDisabled()

      await user.selectOptions(lotField(), 'Not tied to a lot')
      expect(writeOffButton()).toBeEnabled()
    })

    it('starts at Not tied to a lot when no lot has an expiry date', async () => {
      options.mockResolvedValue({ ...catFood, lots: [plainLot] })
      renderModal()
      await waitForLoad()

      expect(lotField()).toHaveDisplayValue('Not tied to a lot')
      expect(screen.queryByRole('option', { name: 'Choose a lot' })).not.toBeInTheDocument()
      expect(quantityField()).toHaveFocus()
    })

    it('starts at Not tied to a lot when nothing is left in any lot', async () => {
      options.mockResolvedValue({ ...catFood, lots: [] })
      renderModal()
      await waitForLoad()

      expect(lotField()).toHaveDisplayValue('Not tied to a lot')
    })
  })

  describe('opened from an Expiring soon row', () => {
    it('picks that lot, its remaining quantity and Expired, and writes it off as is', async () => {
      const user = userEvent.setup()
      const onWrittenOff = vi.fn()
      renderModal({ initialLot: { receiptId: 'r-2', quantity: 4 }, onWrittenOff })
      await waitForLoad()

      expect(lotField()).toHaveValue('r-2')
      expect(quantityField()).toHaveValue(4)
      expect(screen.getByLabelText('Reason')).toHaveDisplayValue('Expired')

      await user.click(writeOffButton())

      expect(create).toHaveBeenCalledTimes(1)
      expect(create).toHaveBeenCalledWith({
        productId: 'p-1',
        receiptId: 'r-2',
        quantity: 4,
        reason: 'EXPIRED',
        note: null
      })
      expect(onWrittenOff).toHaveBeenCalledTimes(1)
    })

    it('makes the user choose again when that lot has nothing left any more', async () => {
      renderModal({ initialLot: { receiptId: 'r-gone', quantity: 2 } })
      await waitForLoad()

      expect(lotField()).toHaveValue('')
      expect(writeOffButton()).toBeDisabled()
    })
  })

  describe('Quantity', () => {
    it('allows up to what is left in the chosen lot', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'r-2')
      await user.selectOptions(screen.getByLabelText('Reason'), 'Expired')

      expect(quantityField()).toHaveAttribute('max', '4')
      await setQuantity(user, '5')

      expect(screen.getByText('Only 4 can be written off')).toBeInTheDocument()
      expect(quantityField()).toHaveAttribute('aria-invalid', 'true')
      expect(quantityField()).toHaveAccessibleDescription('Only 4 can be written off')
      expect(writeOffButton()).toBeDisabled()

      await setQuantity(user, '4')

      expect(screen.queryByText(/can be written off/)).not.toBeInTheDocument()
      expect(quantityField()).not.toHaveAttribute('aria-invalid')
      expect(writeOffButton()).toBeEnabled()
    })

    it('allows up to the stock when not tied to a lot', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'Not tied to a lot')
      await user.selectOptions(screen.getByLabelText('Reason'), 'Damaged')

      await setQuantity(user, '13')
      expect(quantityField()).toHaveAccessibleDescription('Only 12 can be written off')
      expect(writeOffButton()).toBeDisabled()

      await setQuantity(user, '12')
      expect(writeOffButton()).toBeEnabled()
    })

    it('asks for a whole number for a fraction', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()

      await setQuantity(user, '1.5')

      expect(quantityField()).toHaveAccessibleDescription('Enter a whole number')
      expect(writeOffButton()).toBeDisabled()
    })

    it('asks for 1 or more for 0', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()

      await setQuantity(user, '0')

      expect(quantityField()).toHaveAccessibleDescription('Enter 1 or more')
      expect(writeOffButton()).toBeDisabled()
    })

    it('asks for a whole number when the browser cannot read the text, though the field reads as blank', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'Not tied to a lot')
      await user.selectOptions(screen.getByLabelText('Reason'), 'Damaged')
      await setQuantity(user, '2')
      expect(writeOffButton()).toBeEnabled()
      await user.clear(quantityField())

      // jsdom never sets badInput; Chromium does for a lone `e`, and the value stays ''.
      const input = quantityField()
      Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true })
      fireEvent.input(input, { target: { value: '' } })

      expect(input).toHaveAccessibleDescription('Enter a whole number')
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(writeOffButton()).toBeDisabled()

      delete (input as { validity?: unknown }).validity
      await user.type(input, '1')

      expect(screen.queryByText('Enter a whole number')).not.toBeInTheDocument()
      expect(writeOffButton()).toBeEnabled()
    })

    it('shows no message while blank, but Write off waits for a quantity', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'Not tied to a lot')
      await user.selectOptions(screen.getByLabelText('Reason'), 'Damaged')

      expect(quantityField()).toHaveValue(null)
      expect(quantityField()).not.toHaveAttribute('aria-invalid')
      expect(writeOffButton()).toBeDisabled()
    })
  })

  it('suggests writing the rest off untied only while a lot is chosen', async () => {
    const user = userEvent.setup()
    renderModal()
    await waitForLoad()
    expect(screen.queryByText(holdingMore)).not.toBeInTheDocument()

    await user.selectOptions(lotField(), 'r-1')
    expect(screen.getByText(holdingMore)).toBeInTheDocument()

    await user.selectOptions(lotField(), 'Not tied to a lot')
    expect(screen.queryByText(holdingMore)).not.toBeInTheDocument()
  })

  describe('Reason and Note', () => {
    it('starts with no reason and waits for one', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'Not tied to a lot')
      await setQuantity(user, '1')

      expect(screen.getByLabelText('Reason')).toHaveValue('')
      expect(writeOffButton()).toBeDisabled()

      await user.selectOptions(screen.getByLabelText('Reason'), 'Damaged')
      expect(writeOffButton()).toBeEnabled()
    })

    it('needs a note for Other, and sends it trimmed', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'Not tied to a lot')
      await setQuantity(user, '2')
      await user.selectOptions(screen.getByLabelText('Reason'), 'Other')
      expect(writeOffButton()).toBeDisabled()

      await user.type(screen.getByLabelText('Note'), '   ')
      expect(writeOffButton()).toBeDisabled()

      await user.type(screen.getByLabelText('Note'), 'Chewed by the cat  ')
      await user.click(writeOffButton())

      expect(create).toHaveBeenCalledWith({
        productId: 'p-1',
        receiptId: null,
        quantity: 2,
        reason: 'OTHER',
        note: 'Chewed by the cat'
      })
    })

    it('sends a blank note as null for the other reasons', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'r-1')
      await setQuantity(user, '3')
      await user.selectOptions(screen.getByLabelText('Reason'), 'Damaged')
      await user.type(screen.getByLabelText('Note'), '   ')
      await user.click(writeOffButton())

      expect(create).toHaveBeenCalledWith({
        productId: 'p-1',
        receiptId: 'r-1',
        quantity: 3,
        reason: 'DAMAGED',
        note: null
      })
    })

    it('limits the note to 200 characters', async () => {
      renderModal()
      await waitForLoad()

      expect(screen.getByLabelText('Note')).toHaveAttribute('maxLength', '200')
    })
  })

  describe('Value at cost', () => {
    it("is the quantity times the chosen lot's unit cost", async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'r-2')
      await setQuantity(user, '4')

      expect(screen.getByText('Value at cost: ฿320.00')).toBeInTheDocument()
    })

    it('is a dash while the quantity is blank or not valid', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'r-2')

      expect(screen.getByText('Value at cost: —')).toBeInTheDocument()
      await setQuantity(user, '1.5')
      expect(screen.getByText('Value at cost: —')).toBeInTheDocument()
      await setQuantity(user, '0')
      expect(screen.getByText('Value at cost: —')).toBeInTheDocument()
    })

    it('is unknown when not tied to a lot', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'Not tied to a lot')
      await setQuantity(user, '4')

      expect(screen.getByText('Value at cost: Cost unknown')).toBeInTheDocument()
    })

    it('is unknown for a lot with no unit cost', async () => {
      const user = userEvent.setup()
      renderModal()
      await waitForLoad()
      await user.selectOptions(lotField(), 'r-1')
      await setQuantity(user, '4')

      expect(screen.getByText('Value at cost: Cost unknown')).toBeInTheDocument()
    })
  })

  describe('Write off', () => {
    it('writes off once on a double click', async () => {
      const user = userEvent.setup()
      create.mockReturnValue(new Promise(() => {}))
      renderModal({ initialLot: { receiptId: 'r-2', quantity: 4 } })
      await waitForLoad()

      await user.dblClick(writeOffButton())

      expect(create).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    })

    it('writes off once when Enter is pressed twice', async () => {
      const user = userEvent.setup()
      create.mockReturnValue(new Promise(() => {}))
      renderModal({ initialLot: { receiptId: 'r-2', quantity: 4 } })
      await waitForLoad()
      await user.click(quantityField())

      await user.keyboard('{Enter}{Enter}')

      expect(create).toHaveBeenCalledTimes(1)
    })

    it('shows a clean error from the main process and stays open', async () => {
      const user = userEvent.setup()
      const onWrittenOff = vi.fn()
      create.mockRejectedValue(
        new Error(
          'Error invoking remote method \'writeOffs:create\': WriteOffValidationError: Only 3 of "Cat Food A 1kg" are left in that lot'
        )
      )
      renderModal({ initialLot: { receiptId: 'r-2', quantity: 4 }, onWrittenOff })
      await waitForLoad()

      await user.click(writeOffButton())

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /^Only 3 of "Cat Food A 1kg" are left in that lot$/
      )
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(onWrittenOff).not.toHaveBeenCalled()
      expect(quantityField()).toHaveValue(4)
      expect(writeOffButton()).toBeEnabled()
    })
  })

  it('shows a clean error when the product cannot be loaded, with Write off unavailable', async () => {
    options.mockRejectedValue(
      new Error(
        "Error invoking remote method 'writeOffs:options': WriteOffValidationError: The product no longer exists"
      )
    )
    renderModal()

    expect(await screen.findByRole('alert')).toHaveTextContent(/^The product no longer exists$/)
    expect(writeOffButton()).toBeDisabled()
    expect(screen.queryByLabelText('Quantity')).not.toBeInTheDocument()
  })

  it('calls onCancel on Cancel, Escape and a backdrop click, but not on a click inside', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    const { container } = renderModal({ onCancel })
    await waitForLoad()

    await user.click(screen.getByRole('dialog'))
    expect(onCancel).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.keyboard('{Escape}')
    await user.click(container.querySelector('.modal-backdrop') as HTMLElement)

    expect(onCancel).toHaveBeenCalledTimes(3)
    expect(create).not.toHaveBeenCalled()
  })
})
