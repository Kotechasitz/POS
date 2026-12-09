import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ReturnItemsModal from './ReturnItemsModal'
import { formatDateTime } from '../../lib/formatDate'
import type { SaleItemRecord, SaleRecord } from '../../../../shared/sale'
import type { SaleReturnRecord } from '../../../../shared/returns'

function line(overrides: Partial<SaleItemRecord>): SaleItemRecord {
  return {
    id: 'item',
    saleId: 'sale-42',
    productId: 'p',
    productName: 'Product',
    priceCents: 1000,
    quantity: 1,
    discountCents: 0,
    totalCents: 1000,
    ...overrides
  }
}

// The spec example: subtotal ฿200, ฿10 off, 5% member = ฿9.50, bill total ฿180.50.
const sale: SaleRecord = {
  id: 'sale-42',
  billNumber: 42,
  totalCents: 18050,
  status: 'COMPLETED',
  paymentMethod: 'CASH',
  discountCents: 1000,
  memberId: 'm-1',
  memberDiscountCents: 950,
  cashReceivedCents: 20000,
  createdAt: '2026-12-05T07:30:00.000Z',
  items: [
    line({
      id: 'item-food',
      productId: 'p-food',
      productName: 'Cat Food A 1kg',
      priceCents: 4000,
      quantity: 3,
      totalCents: 12000
    }),
    line({
      id: 'item-litter',
      productId: 'p-litter',
      productName: 'Cat litter 6L',
      priceCents: 8000,
      quantity: 1,
      totalCents: 8000
    })
  ],
  returns: []
}

let returnItems: ReturnType<typeof vi.fn>

beforeEach(() => {
  returnItems = vi.fn().mockResolvedValue({})
  window.api = { salesHistory: { returnItems } } as unknown as Window['api']
})

function rows(): HTMLElement[] {
  return within(screen.getByRole('table')).getAllByRole('row').slice(1)
}

function returnNow(row: HTMLElement): HTMLElement {
  return within(row).getByRole('spinbutton')
}

async function setReturnNow(
  user: ReturnType<typeof userEvent.setup>,
  row: HTMLElement,
  value: string
): Promise<void> {
  await user.clear(returnNow(row))
  await user.type(returnNow(row), value)
}

function confirmButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Confirm return' })
}

describe('ReturnItemsModal', () => {
  it('titles the dialog with the bill, its date and payment method, and starts every row at 0, back to stock', () => {
    render(<ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={vi.fn()} />)

    expect(
      screen.getByRole('dialog', {
        name: `Return items — Bill #42 (${formatDateTime(sale.createdAt)}, Cash)`
      })
    ).toBeInTheDocument()
    expect(
      within(rows()[0])
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
    ).toEqual(['Cat Food A 1kg', '3', '0', '', ''])
    for (const row of rows()) {
      expect(returnNow(row)).toHaveValue(0)
      expect(within(row).getByRole('checkbox')).toBeChecked()
    }
    expect(screen.getByLabelText('Refund by')).toHaveValue('CASH')
    expect(screen.getByText('Refund: ฿0.00')).toBeInTheDocument()
  })

  it('moves focus into the dialog when it opens, onto the first Return now field', () => {
    render(<ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={vi.fn()} />)

    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement)
    expect(returnNow(rows()[0])).toHaveFocus()
  })

  it('works out the refund with the discount share taken off (spec example)', async () => {
    const user = userEvent.setup()
    render(<ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={vi.fn()} />)

    await setReturnNow(user, rows()[0], '3')

    expect(screen.getByText('Items value: ฿120.00')).toBeInTheDocument()
    expect(screen.getByText('Discount share: −฿11.70')).toBeInTheDocument()
    expect(screen.getByText('Refund: ฿108.30')).toBeInTheDocument()
  })

  it('shows a line’s own discount and refunds what that line cost', async () => {
    const user = userEvent.setup()
    const discountedSale: SaleRecord = {
      ...sale,
      totalCents: 35000,
      discountCents: 0,
      memberId: null,
      memberDiscountCents: 0,
      items: [
        line({
          id: 'item-food',
          productName: 'Cat Food A 1kg',
          priceCents: 15000,
          quantity: 2,
          totalCents: 30000
        }),
        line({
          id: 'item-toy',
          productName: 'Cat toy',
          priceCents: 10000,
          quantity: 1,
          discountCents: 5000,
          totalCents: 5000
        })
      ]
    }
    render(<ReturnItemsModal sale={discountedSale} onReturned={vi.fn()} onCancel={vi.fn()} />)
    const [foodRow, toyRow] = rows()
    expect(within(toyRow).getByText('Discount −฿50.00')).toBeInTheDocument()
    expect(within(foodRow).queryByText(/Discount/)).not.toBeInTheDocument()

    await setReturnNow(user, toyRow, '1')

    expect(screen.getByText('Items value: ฿50.00')).toBeInTheDocument()
    expect(screen.getByText('Refund: ฿50.00')).toBeInTheDocument()
  })

  it('counts earlier returns, so returning the rest refunds exactly what is left of the bill', async () => {
    const user = userEvent.setup()
    const earlier: SaleReturnRecord = {
      id: 'ret-1',
      saleId: 'sale-42',
      reason: 'Torn bag',
      refundMethod: 'CASH',
      refundCents: 10830,
      createdAt: '2026-12-06T07:30:00.000Z',
      items: [
        {
          id: 'ri-1',
          saleItemId: 'item-food',
          productName: 'Cat Food A 1kg',
          quantity: 3,
          restocked: true
        }
      ]
    }
    render(
      <ReturnItemsModal
        sale={{ ...sale, returns: [earlier] }}
        onReturned={vi.fn()}
        onCancel={vi.fn()}
      />
    )

    await setReturnNow(user, rows()[1], '1')

    expect(screen.getByText('Items value: ฿80.00')).toBeInTheDocument()
    expect(screen.getByText('Discount share: −฿7.80')).toBeInTheDocument()
    expect(screen.getByText('Refund: ฿72.20')).toBeInTheDocument()
  })

  it('sends only the rows being returned, with the trimmed reason, the refund method and the restock choice', async () => {
    const user = userEvent.setup()
    const onReturned = vi.fn()
    render(<ReturnItemsModal sale={sale} onReturned={onReturned} onCancel={vi.fn()} />)

    await setReturnNow(user, rows()[0], '1')
    await user.click(within(rows()[0]).getByRole('checkbox'))
    await user.type(screen.getByLabelText('Reason'), '  Torn bag  ')
    await user.selectOptions(screen.getByLabelText('Refund by'), 'QR')
    await user.click(confirmButton())

    expect(returnItems).toHaveBeenCalledTimes(1)
    expect(returnItems).toHaveBeenCalledWith({
      saleId: 'sale-42',
      reason: 'Torn bag',
      refundMethod: 'QR',
      lines: [{ saleItemId: 'item-food', quantity: 1, restock: false }]
    })
    expect(onReturned).toHaveBeenCalledTimes(1)
  })

  it('sends restock: true for a row left ticked', async () => {
    const user = userEvent.setup()
    render(<ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={vi.fn()} />)

    await setReturnNow(user, rows()[1], '1')
    await user.type(screen.getByLabelText('Reason'), 'Changed mind')
    await user.click(confirmButton())

    expect(returnItems).toHaveBeenCalledWith({
      saleId: 'sale-42',
      reason: 'Changed mind',
      refundMethod: 'CASH',
      lines: [{ saleItemId: 'item-litter', quantity: 1, restock: true }]
    })
  })

  describe('limits', () => {
    // Cat Food sold twice on the bill (3 then 1); one of the first row and the litter came back.
    const limitedSale: SaleRecord = {
      ...sale,
      totalCents: 24000,
      discountCents: 0,
      memberDiscountCents: 0,
      items: [
        line({
          id: 'food-1',
          productName: 'Cat Food',
          priceCents: 4000,
          quantity: 3,
          totalCents: 12000
        }),
        line({
          id: 'food-2',
          productName: 'Cat Food',
          priceCents: 4000,
          quantity: 1,
          totalCents: 4000
        }),
        line({
          id: 'litter',
          productName: 'Cat litter 6L',
          priceCents: 8000,
          quantity: 1,
          totalCents: 8000
        })
      ],
      returns: [
        {
          id: 'ret-1',
          saleId: 'sale-42',
          reason: 'Torn bag',
          refundMethod: 'CASH',
          refundCents: 12000,
          createdAt: '2026-12-06T07:30:00.000Z',
          items: [
            {
              id: 'ri-1',
              saleItemId: 'food-1',
              productName: 'Cat Food',
              quantity: 1,
              restocked: true
            },
            {
              id: 'ri-2',
              saleItemId: 'litter',
              productName: 'Cat litter 6L',
              quantity: 1,
              restocked: false
            }
          ]
        }
      ]
    }

    it('allows up to sold minus returned on each row, separately for the same product on two rows', async () => {
      const user = userEvent.setup()
      render(<ReturnItemsModal sale={limitedSale} onReturned={vi.fn()} onCancel={vi.fn()} />)
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')
      const [food1, food2] = rows()

      expect(within(food1).getAllByRole('cell')[2]).toHaveTextContent('1')
      expect(returnNow(food1)).toHaveAttribute('max', '2')
      expect(returnNow(food2)).toHaveAttribute('max', '1')

      await setReturnNow(user, food1, '3')
      expect(confirmButton()).toBeDisabled()

      await setReturnNow(user, food1, '2')
      expect(confirmButton()).toBeEnabled()

      await setReturnNow(user, food2, '2')
      expect(confirmButton()).toBeDisabled()

      await setReturnNow(user, food2, '1')
      expect(confirmButton()).toBeEnabled()
    })

    it('shows a fully returned row but does not let it be changed', () => {
      render(<ReturnItemsModal sale={limitedSale} onReturned={vi.fn()} onCancel={vi.fn()} />)
      const litter = rows()[2]

      expect(within(litter).getAllByRole('cell')[0]).toHaveTextContent('Cat litter 6L')
      expect(within(litter).getAllByRole('cell')[2]).toHaveTextContent('1')
      expect(returnNow(litter)).toBeDisabled()
      expect(within(litter).getByRole('checkbox')).toBeDisabled()
    })

    it('rejects a fraction', async () => {
      const user = userEvent.setup()
      render(<ReturnItemsModal sale={limitedSale} onReturned={vi.fn()} onCancel={vi.fn()} />)
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')

      await setReturnNow(user, rows()[0], '1.5')

      expect(confirmButton()).toBeDisabled()
    })

    it('says how many can be returned when a row asks for more, and clears it once fixed', async () => {
      const user = userEvent.setup()
      render(<ReturnItemsModal sale={limitedSale} onReturned={vi.fn()} onCancel={vi.fn()} />)
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')
      const [food1, food2] = rows()

      await setReturnNow(user, food1, '3')

      expect(within(food1).getByText('Only 2 can be returned')).toBeInTheDocument()
      expect(returnNow(food1)).toHaveAttribute('aria-invalid', 'true')
      expect(returnNow(food1)).toHaveAccessibleDescription('Only 2 can be returned')
      expect(returnNow(food2)).not.toHaveAttribute('aria-invalid')
      expect(confirmButton()).toBeDisabled()

      await setReturnNow(user, food1, '2')

      expect(screen.queryByText(/can be returned/)).not.toBeInTheDocument()
      expect(returnNow(food1)).not.toHaveAttribute('aria-invalid')
      expect(returnNow(food1)).not.toHaveAttribute('aria-describedby')
      expect(confirmButton()).toBeEnabled()
    })

    it('asks for a whole number when a row has a fraction, and clears it once fixed', async () => {
      const user = userEvent.setup()
      render(<ReturnItemsModal sale={limitedSale} onReturned={vi.fn()} onCancel={vi.fn()} />)
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')
      const [food1] = rows()

      await setReturnNow(user, food1, '1.5')

      expect(returnNow(food1)).toHaveAccessibleDescription('Enter a whole number')
      expect(returnNow(food1)).toHaveAttribute('aria-invalid', 'true')
      expect(confirmButton()).toBeDisabled()

      await setReturnNow(user, food1, '1')

      expect(screen.queryByText('Enter a whole number')).not.toBeInTheDocument()
      expect(confirmButton()).toBeEnabled()
    })

    it('asks for a whole number when the browser cannot read the text, though the field reads as blank', async () => {
      const user = userEvent.setup()
      render(<ReturnItemsModal sale={limitedSale} onReturned={vi.fn()} onCancel={vi.fn()} />)
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')
      const [food1, food2] = rows()
      await setReturnNow(user, food1, '2')
      await user.clear(returnNow(food2))
      expect(confirmButton()).toBeEnabled()

      // jsdom never sets badInput; Chromium does for a lone `e` or `-`, and the value stays ''.
      const input = returnNow(food2)
      Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true })
      fireEvent.input(input, { target: { value: '' } })

      expect(returnNow(food2)).toHaveAccessibleDescription('Enter a whole number')
      expect(returnNow(food2)).toHaveAttribute('aria-invalid', 'true')
      expect(returnNow(food1)).not.toHaveAttribute('aria-invalid')
      expect(confirmButton()).toBeDisabled()

      delete (input as { validity?: unknown }).validity
      await user.type(input, '1')

      expect(screen.queryByText('Enter a whole number')).not.toBeInTheDocument()
      expect(returnNow(food2)).not.toHaveAttribute('aria-invalid')
      expect(confirmButton()).toBeEnabled()
    })

    it('clears the whole-number message when unreadable text is deleted and the field is blank again', async () => {
      const user = userEvent.setup()
      render(<ReturnItemsModal sale={limitedSale} onReturned={vi.fn()} onCancel={vi.fn()} />)
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')
      const [food1, food2] = rows()
      await setReturnNow(user, food1, '2')
      await user.clear(returnNow(food2))
      const input = returnNow(food2)
      Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true })
      fireEvent.input(input, { target: { value: '' } })
      expect(returnNow(food2)).toHaveAttribute('aria-invalid', 'true')

      // Backspace over a lone `e`: the value stays '', only badInput changes.
      Object.defineProperty(input, 'validity', { value: { badInput: false }, configurable: true })
      fireEvent.input(input, { target: { value: '' } })

      expect(screen.queryByText('Enter a whole number')).not.toBeInTheDocument()
      expect(returnNow(food2)).not.toHaveAttribute('aria-invalid')
      expect(confirmButton()).toBeEnabled()
    })

    it('puts focus on the first row that can still be returned when the dialog opens', () => {
      render(
        <ReturnItemsModal
          sale={{
            ...limitedSale,
            returns: [
              {
                id: 'ret-1',
                saleId: 'sale-42',
                reason: 'Torn bag',
                refundMethod: 'CASH',
                refundCents: 12000,
                createdAt: '2026-12-06T07:30:00.000Z',
                items: [
                  {
                    id: 'ri-1',
                    saleItemId: 'food-1',
                    productName: 'Cat Food',
                    quantity: 3,
                    restocked: true
                  }
                ]
              }
            ]
          }}
          onReturned={vi.fn()}
          onCancel={vi.fn()}
        />
      )

      expect(returnNow(rows()[0])).toBeDisabled()
      expect(returnNow(rows()[1])).toHaveFocus()
    })
  })

  describe('Confirm return', () => {
    it('is disabled until a row has a quantity above 0 and a reason is given', async () => {
      const user = userEvent.setup()
      render(<ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={vi.fn()} />)

      expect(confirmButton()).toBeDisabled()

      await user.type(screen.getByLabelText('Reason'), 'Torn bag')
      expect(confirmButton()).toBeDisabled()

      await setReturnNow(user, rows()[0], '1')
      expect(confirmButton()).toBeEnabled()

      await user.clear(screen.getByLabelText('Reason'))
      await user.type(screen.getByLabelText('Reason'), '   ')
      expect(confirmButton()).toBeDisabled()

      await user.type(screen.getByLabelText('Reason'), '{Enter}')
      expect(returnItems).not.toHaveBeenCalled()
    })

    it('limits the reason to 200 characters', () => {
      render(<ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={vi.fn()} />)

      expect(screen.getByLabelText('Reason')).toHaveAttribute('maxLength', '200')
    })

    it('saves once on a double click', async () => {
      const user = userEvent.setup()
      returnItems.mockReturnValue(new Promise(() => {}))
      render(<ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={vi.fn()} />)
      await setReturnNow(user, rows()[0], '1')
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')

      await user.dblClick(confirmButton())

      expect(returnItems).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    })

    it('saves once when Enter is pressed twice', async () => {
      const user = userEvent.setup()
      returnItems.mockReturnValue(new Promise(() => {}))
      render(<ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={vi.fn()} />)
      await setReturnNow(user, rows()[0], '1')
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')

      await user.keyboard('{Enter}{Enter}')

      expect(returnItems).toHaveBeenCalledTimes(1)
    })

    it('does not close on Escape while saving', async () => {
      const user = userEvent.setup()
      const onCancel = vi.fn()
      returnItems.mockReturnValue(new Promise(() => {}))
      render(<ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={onCancel} />)
      await setReturnNow(user, rows()[0], '1')
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')
      await user.click(confirmButton())

      await user.keyboard('{Escape}')

      expect(onCancel).not.toHaveBeenCalled()
    })

    it('shows a clean error from the main process and stays open', async () => {
      const user = userEvent.setup()
      const onReturned = vi.fn()
      returnItems.mockRejectedValue(
        new Error(
          'Error invoking remote method \'salesHistory:return\': ReturnValidationError: Only 2 of "Cat Food A 1kg" can still be returned'
        )
      )
      render(<ReturnItemsModal sale={sale} onReturned={onReturned} onCancel={vi.fn()} />)
      await setReturnNow(user, rows()[0], '3')
      await user.type(screen.getByLabelText('Reason'), 'Torn bag')

      await user.click(confirmButton())

      expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
        /^Only 2 of "Cat Food A 1kg" can still be returned$/
      )
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(onReturned).not.toHaveBeenCalled()
      expect(returnNow(rows()[0])).toHaveValue(3)
      expect(confirmButton()).toBeEnabled()
    })
  })

  it('calls onCancel on Cancel, Escape and a backdrop click, but not on a click inside', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    const { container } = render(
      <ReturnItemsModal sale={sale} onReturned={vi.fn()} onCancel={onCancel} />
    )

    await user.click(screen.getByRole('dialog'))
    expect(onCancel).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.keyboard('{Escape}')
    await user.click(container.querySelector('.modal-backdrop') as HTMLElement)

    expect(onCancel).toHaveBeenCalledTimes(3)
    expect(returnItems).not.toHaveBeenCalled()
  })
})
