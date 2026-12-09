import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SaleDetailModal from './SaleDetailModal'
import type { SaleRecord } from '../../../../shared/sale'
import type { SaleReturnRecord } from '../../../../shared/returns'
import { formatDateTime } from '../../lib/formatDate'

const sale: SaleRecord = {
  id: 'sale-1',
  billNumber: 1,
  totalCents: 6000,
  status: 'COMPLETED',
  paymentMethod: 'CASH',
  discountCents: 0,
  memberId: null,
  memberDiscountCents: 0,
  cashReceivedCents: null,
  createdAt: '2026-09-03T10:00:00.000Z',
  items: [
    {
      id: 'item-1',
      saleId: 'sale-1',
      productId: '1',
      productName: 'Coke',
      priceCents: 2000,
      quantity: 3,
      discountCents: 0,
      totalCents: 6000
    }
  ]
}

describe('SaleDetailModal', () => {
  it('renders the line items and the total', () => {
    render(<SaleDetailModal sale={sale} onClose={vi.fn()} onReturnItems={vi.fn()} />)

    expect(screen.getByText('Coke')).toBeInTheDocument()
    expect(screen.getByText('฿20.00')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getByText('Total: ฿60.00')).toBeInTheDocument()
    expect(screen.queryByText(/Subtotal/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Discount/)).not.toBeInTheDocument()
  })

  it('shows a discounted line at its price before the discount, with the discount under it', () => {
    const withToy: SaleRecord = {
      ...sale,
      totalCents: 11000,
      items: [
        ...sale.items,
        {
          id: 'item-toy',
          saleId: 'sale-1',
          productId: 't',
          productName: 'Toy',
          priceCents: 10000,
          quantity: 1,
          discountCents: 5000,
          totalCents: 5000
        }
      ]
    }
    render(<SaleDetailModal sale={withToy} onClose={vi.fn()} onReturnItems={vi.fn()} />)

    const [cokeRow, toyRow] = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    const toyCells = within(toyRow).getAllByRole('cell')
    expect(toyCells[0]).toHaveTextContent('Discount −฿50.00')
    expect(toyCells[3]).toHaveTextContent(/^฿100\.00$/)
    expect(within(cokeRow).getAllByRole('cell')[3]).toHaveTextContent(/^฿60\.00$/)
    expect(within(cokeRow).queryByText(/Discount/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/^Discount −/)).toHaveLength(1)
    expect(screen.getByText('Total: ฿110.00')).toBeInTheDocument()
    expect(screen.queryByText(/Subtotal/)).not.toBeInTheDocument()
  })

  it('shows Subtotal, Discount and Total for a discounted sale', () => {
    // Lines sum to ฿60.00; ฿7.50 off leaves ฿52.50 paid.
    render(
      <SaleDetailModal
        sale={{ ...sale, discountCents: 750, totalCents: 5250 }}
        onClose={vi.fn()}
        onReturnItems={vi.fn()}
      />
    )

    expect(screen.getByText('Subtotal: ฿60.00')).toBeInTheDocument()
    expect(screen.getByText('Discount: −฿7.50')).toBeInTheDocument()
    expect(screen.getByText('Total: ฿52.50')).toBeInTheDocument()
  })

  it('shows the member, both discount lines, and a subtotal that adds both back', () => {
    // ฿60.00 − ฿10.00 manual = ฿50.00; 5% of that is ฿2.50; ฿47.50 paid.
    render(
      <SaleDetailModal
        sale={{
          ...sale,
          discountCents: 1000,
          memberId: 'm-1',
          memberDiscountCents: 250,
          memberName: 'Somchai',
          memberPhone: '0812345678',
          totalCents: 4750
        }}
        onClose={vi.fn()}
        onReturnItems={vi.fn()}
      />
    )

    expect(screen.getByText('Member: Somchai (0812345678)')).toBeInTheDocument()
    expect(screen.getByText('Subtotal: ฿60.00')).toBeInTheDocument()
    expect(screen.getByText('Discount: −฿10.00')).toBeInTheDocument()
    expect(screen.getByText('Member discount (5%): −฿2.50')).toBeInTheDocument()
    expect(screen.getByText('Total: ฿47.50')).toBeInTheDocument()
  })

  it('shows the subtotal and member discount for a member sale with no manual discount', () => {
    render(
      <SaleDetailModal
        sale={{
          ...sale,
          memberId: 'm-1',
          memberDiscountCents: 300,
          memberName: 'Somchai',
          memberPhone: '0812345678',
          totalCents: 5700
        }}
        onClose={vi.fn()}
        onReturnItems={vi.fn()}
      />
    )

    expect(screen.getByText('Subtotal: ฿60.00')).toBeInTheDocument()
    expect(screen.getByText('Member discount (5%): −฿3.00')).toBeInTheDocument()
    expect(screen.queryByText(/^Discount:/)).not.toBeInTheDocument()
    expect(screen.getByText('Total: ฿57.00')).toBeInTheDocument()
  })

  it('shows no member line for a sale without a member', () => {
    render(
      <SaleDetailModal
        sale={{ ...sale, memberName: null, memberPhone: null }}
        onClose={vi.fn()}
        onReturnItems={vi.fn()}
      />
    )

    expect(screen.queryByText(/Member/)).not.toBeInTheDocument()
  })

  it('calls onClose when the Close button is clicked', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SaleDetailModal sale={sale} onClose={onClose} onReturnItems={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('calls onClose when Escape is pressed', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SaleDetailModal sale={sale} onClose={onClose} onReturnItems={vi.fn()} />)

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('calls onClose when the backdrop (outside the dialog panel) is clicked', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SaleDetailModal sale={sale} onClose={onClose} onReturnItems={vi.fn()} />)

    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not call onClose when clicking inside the dialog panel', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SaleDetailModal sale={sale} onClose={onClose} onReturnItems={vi.fn()} />)

    await user.click(screen.getByRole('dialog'))

    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows the void reason and timestamp for a voided sale', () => {
    const voidedSale: SaleRecord = {
      ...sale,
      status: 'VOID',
      voidReason: 'Customer changed their mind',
      voidedAt: '2026-09-06T12:00:00.000Z'
    }
    render(<SaleDetailModal sale={voidedSale} onClose={vi.fn()} onReturnItems={vi.fn()} />)

    expect(screen.getByText(/Customer changed their mind/)).toBeInTheDocument()
  })

  it('shows no void information for a completed sale', () => {
    render(<SaleDetailModal sale={sale} onClose={vi.fn()} onReturnItems={vi.fn()} />)

    expect(screen.queryByText(/Voided/)).not.toBeInTheDocument()
  })

  describe('returns', () => {
    const twoLineSale: SaleRecord = {
      ...sale,
      totalCents: 7000,
      items: [
        ...sale.items,
        {
          id: 'item-2',
          saleId: 'sale-1',
          productId: '2',
          productName: 'Water',
          priceCents: 1000,
          quantity: 1,
          discountCents: 0,
          totalCents: 1000
        }
      ]
    }
    const firstReturn: SaleReturnRecord = {
      id: 'ret-1',
      saleId: 'sale-1',
      reason: 'Wrong flavour',
      refundMethod: 'CASH',
      refundCents: 2000,
      createdAt: '2026-09-04T09:00:00.000Z',
      items: [
        { id: 'ri-1', saleItemId: 'item-1', productName: 'Coke', quantity: 1, restocked: true }
      ]
    }
    const secondReturn: SaleReturnRecord = {
      id: 'ret-2',
      saleId: 'sale-1',
      reason: 'Bottle leaking',
      refundMethod: 'QR',
      refundCents: 3000,
      createdAt: '2026-09-05T09:00:00.000Z',
      items: [
        { id: 'ri-2', saleItemId: 'item-1', productName: 'Coke', quantity: 2, restocked: false },
        { id: 'ri-3', saleItemId: 'item-2', productName: 'Water', quantity: 1, restocked: true }
      ]
    }

    it('offers Return items on a completed bill with items left, and calls onReturnItems', async () => {
      const user = userEvent.setup()
      const onReturnItems = vi.fn()
      render(
        <SaleDetailModal
          sale={{ ...twoLineSale, returns: [firstReturn] }}
          onClose={vi.fn()}
          onReturnItems={onReturnItems}
        />
      )

      await user.click(screen.getByRole('button', { name: 'Return items' }))

      expect(onReturnItems).toHaveBeenCalledTimes(1)
    })

    it('has no Return items once every item has been returned', () => {
      render(
        <SaleDetailModal
          sale={{ ...twoLineSale, returns: [firstReturn, secondReturn] }}
          onClose={vi.fn()}
          onReturnItems={vi.fn()}
        />
      )

      expect(screen.queryByRole('button', { name: 'Return items' })).not.toBeInTheDocument()
    })

    it('has no Return items on a void bill', () => {
      render(
        <SaleDetailModal
          sale={{ ...sale, status: 'VOID', voidReason: 'Wrong item', voidedAt: sale.createdAt }}
          onClose={vi.fn()}
          onReturnItems={vi.fn()}
        />
      )

      expect(screen.queryByRole('button', { name: 'Return items' })).not.toBeInTheDocument()
    })

    it('lists each return with its reason, refund method and amount, marks lines not restocked, and totals the refunds', () => {
      render(
        <SaleDetailModal
          sale={{ ...twoLineSale, returns: [firstReturn, secondReturn] }}
          onClose={vi.fn()}
          onReturnItems={vi.fn()}
        />
      )

      const [first, second] = within(screen.getByRole('list', { name: 'Returns' }))
        .getAllByRole('listitem')
        .filter((item) => item.parentElement?.getAttribute('aria-label') === 'Returns')
      expect(first).toHaveTextContent(
        `${formatDateTime(firstReturn.createdAt)} — Refund ฿20.00 by Cash`
      )
      expect(first).toHaveTextContent('Reason: Wrong flavour')
      expect(first).toHaveTextContent('Coke × 1')
      expect(within(first).queryByText('Not restocked')).not.toBeInTheDocument()

      expect(second).toHaveTextContent('Refund ฿30.00 by QR')
      expect(second).toHaveTextContent('Reason: Bottle leaking')
      const [cokeLine, waterLine] = within(second).getAllByRole('listitem')
      expect(cokeLine).toHaveTextContent(/^Coke × 2 Not restocked$/)
      expect(waterLine).toHaveTextContent(/^Water × 1$/)

      expect(screen.getByText('Refunded: ฿50.00')).toBeInTheDocument()
    })

    it('shows no return history or Refunded line for a bill with no returns', () => {
      render(
        <SaleDetailModal
          sale={{ ...sale, returns: [] }}
          onClose={vi.fn()}
          onReturnItems={vi.fn()}
        />
      )

      expect(screen.queryByRole('list', { name: 'Returns' })).not.toBeInTheDocument()
      expect(screen.queryByText(/Refunded/)).not.toBeInTheDocument()
    })
  })

  describe('Print Copy', () => {
    let print: ReturnType<typeof vi.fn>

    beforeEach(() => {
      print = vi.fn().mockResolvedValue({ status: 'PRINTED' })
      window.api = { receipt: { print } } as unknown as Window['api']
    })

    it('prints a copy of this sale', async () => {
      const user = userEvent.setup()
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} onReturnItems={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))

      expect(print).toHaveBeenCalledWith('sale-1', true)
    })

    it('prints a voided sale too', async () => {
      const user = userEvent.setup()
      render(
        <SaleDetailModal
          sale={{ ...sale, status: 'VOID', voidReason: 'Wrong item', voidedAt: sale.createdAt }}
          onClose={vi.fn()}
          onReturnItems={vi.fn()}
        />
      )

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))

      expect(print).toHaveBeenCalledWith('sale-1', true)
    })

    it.each([
      [
        { status: 'FAILED', message: 'Printer is out of paper' },
        'Could not print the receipt: Printer is out of paper'
      ],
      [{ status: 'NOT_CONFIGURED' }, 'Set up the shop name and address in the Receipt tab first']
    ])('shows %o as an error inside the modal', async (result, message) => {
      print.mockResolvedValue(result)
      const user = userEvent.setup()
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} onReturnItems={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))

      expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
        message
      )
    })

    it('a cancelled print dialog shows no error', async () => {
      print.mockResolvedValue({ status: 'CANCELLED' })
      const user = userEvent.setup()
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} onReturnItems={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))

      await waitFor(() => expect(screen.getByRole('button', { name: 'Print Copy' })).toBeEnabled())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('is disabled while printing, and focus leaves the button so a scan cannot press it', async () => {
      print.mockReturnValue(new Promise(() => {}))
      const user = userEvent.setup()
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} onReturnItems={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))

      expect(screen.getByRole('button', { name: 'Print Copy' })).toBeDisabled()
      expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Print Copy' }))
      await user.keyboard('8850999320014{Enter}')
      expect(print).toHaveBeenCalledTimes(1)
    })

    it('a scan after the print has finished does not print again', async () => {
      const user = userEvent.setup()
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} onReturnItems={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Print Copy' })).toBeEnabled())
      await user.keyboard('8850999320014{Enter}')

      expect(print).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
  })
})
