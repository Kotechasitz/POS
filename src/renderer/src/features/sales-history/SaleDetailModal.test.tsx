import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SaleDetailModal from './SaleDetailModal'
import type { SaleRecord } from '../../../../shared/sale'

const sale: SaleRecord = {
  id: 'sale-1',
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
})
