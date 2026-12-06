import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SaleDetailModal from './SaleDetailModal'
import type { SaleRecord } from '../../../../shared/sale'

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
      totalCents: 6000
    }
  ]
}

describe('SaleDetailModal', () => {
  it('renders the line items and the total', () => {
    render(<SaleDetailModal sale={sale} onClose={vi.fn()} />)

    expect(screen.getByText('Coke')).toBeInTheDocument()
    expect(screen.getByText('฿20.00')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getByText('Total: ฿60.00')).toBeInTheDocument()
    expect(screen.queryByText(/Subtotal/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Discount/)).not.toBeInTheDocument()
  })

  it('shows Subtotal, Discount and Total for a discounted sale', () => {
    // Lines sum to ฿60.00; ฿7.50 off leaves ฿52.50 paid.
    render(
      <SaleDetailModal sale={{ ...sale, discountCents: 750, totalCents: 5250 }} onClose={vi.fn()} />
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
      />
    )

    expect(screen.getByText('Subtotal: ฿60.00')).toBeInTheDocument()
    expect(screen.getByText('Member discount (5%): −฿3.00')).toBeInTheDocument()
    expect(screen.queryByText(/^Discount:/)).not.toBeInTheDocument()
    expect(screen.getByText('Total: ฿57.00')).toBeInTheDocument()
  })

  it('shows no member line for a sale without a member', () => {
    render(
      <SaleDetailModal sale={{ ...sale, memberName: null, memberPhone: null }} onClose={vi.fn()} />
    )

    expect(screen.queryByText(/Member/)).not.toBeInTheDocument()
  })

  it('calls onClose when the Close button is clicked', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SaleDetailModal sale={sale} onClose={onClose} />)

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('calls onClose when Escape is pressed', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SaleDetailModal sale={sale} onClose={onClose} />)

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('calls onClose when the backdrop (outside the dialog panel) is clicked', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SaleDetailModal sale={sale} onClose={onClose} />)

    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not call onClose when clicking inside the dialog panel', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SaleDetailModal sale={sale} onClose={onClose} />)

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
    render(<SaleDetailModal sale={voidedSale} onClose={vi.fn()} />)

    expect(screen.getByText(/Customer changed their mind/)).toBeInTheDocument()
  })

  it('shows no void information for a completed sale', () => {
    render(<SaleDetailModal sale={sale} onClose={vi.fn()} />)

    expect(screen.queryByText(/Voided/)).not.toBeInTheDocument()
  })

  describe('Print Copy', () => {
    let print: ReturnType<typeof vi.fn>

    beforeEach(() => {
      print = vi.fn().mockResolvedValue({ status: 'PRINTED' })
      window.api = { receipt: { print } } as unknown as Window['api']
    })

    it('prints a copy of this sale', async () => {
      const user = userEvent.setup()
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))

      expect(print).toHaveBeenCalledWith('sale-1', true)
    })

    it('prints a voided sale too', async () => {
      const user = userEvent.setup()
      render(
        <SaleDetailModal
          sale={{ ...sale, status: 'VOID', voidReason: 'Wrong item', voidedAt: sale.createdAt }}
          onClose={vi.fn()}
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
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))

      expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
        message
      )
    })

    it('a cancelled print dialog shows no error', async () => {
      print.mockResolvedValue({ status: 'CANCELLED' })
      const user = userEvent.setup()
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))

      await waitFor(() => expect(screen.getByRole('button', { name: 'Print Copy' })).toBeEnabled())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('is disabled while printing, and focus leaves the button so a scan cannot press it', async () => {
      print.mockReturnValue(new Promise(() => {}))
      const user = userEvent.setup()
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))

      expect(screen.getByRole('button', { name: 'Print Copy' })).toBeDisabled()
      expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Print Copy' }))
      await user.keyboard('8850999320014{Enter}')
      expect(print).toHaveBeenCalledTimes(1)
    })

    it('a scan after the print has finished does not print again', async () => {
      const user = userEvent.setup()
      render(<SaleDetailModal sale={sale} onClose={vi.fn()} />)

      await user.click(screen.getByRole('button', { name: 'Print Copy' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Print Copy' })).toBeEnabled())
      await user.keyboard('8850999320014{Enter}')

      expect(print).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
  })
})
