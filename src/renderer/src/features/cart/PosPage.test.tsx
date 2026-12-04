import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PosPage from './PosPage'
import { useCartStore } from './cartStore'
import { useHeldCartsStore } from './heldCartsStore'
import type { ProductRecord } from '../../../../shared/product'
import type { SaleRecord } from '../../../../shared/sale'
import type { MemberRecord } from '../../../../shared/member'
import { Money } from '../../../../shared/money'

const coke: ProductRecord = {
  id: '1',
  barcode: '111',
  name: 'Coke',
  priceCents: 2000,
  stock: 5,
  isActive: true,
  categoryId: null,
  imagePath: null,
  createdAt: '',
  updatedAt: ''
}

describe('PosPage', () => {
  beforeEach(() => {
    useCartStore.setState({ items: [] })
    useHeldCartsStore.setState({ heldCarts: [] })
    window.api = {
      dbHealth: vi.fn(),
      products: {
        list: vi.fn().mockResolvedValue([coke]),
        create: vi.fn(),
        update: vi.fn(),
        getByBarcode: vi.fn().mockResolvedValue(coke)
      },
      categories: {
        list: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      },
      sales: {
        complete: vi.fn()
      }
    } as unknown as Window['api']
  })

  it('adds a scanned product to the cart and updates the total', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')

    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿20.00')
  })

  it('increments the total when scanning the same barcode twice', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')

    await waitFor(() => expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿40.00'))
  })

  it('shows an alert for an unknown barcode', async () => {
    const user = userEvent.setup()
    ;(window.api.products.getByBarcode as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '999{Enter}')

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Barcode not found: 999')
    )
  })

  it('clears the cart when Clear Cart is clicked', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Clear Cart' }))

    expect(screen.getByText('Cart is empty')).toBeInTheDocument()
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿0.00')
  })

  it('disables Clear Cart and Finish Sale when the cart is empty', () => {
    render(<PosPage />)
    expect(screen.getByRole('button', { name: 'Clear Cart' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Finish Sale' })).toBeDisabled()
  })

  it("reconciles a cart line's stock on mount, closing the stale-ceiling gap from switching tabs", async () => {
    const user = userEvent.setup()
    const { unmount } = render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    expect(useCartStore.getState().items[0].stock).toBe(5)

    // Simulate the product's real stock having been edited down elsewhere (e.g. the
    // Products tab) while this cart line still caches the old, higher value.
    ;(window.api.products.getByBarcode as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...coke,
      stock: 1
    })

    // Simulate switching tabs away and back: App.tsx fully unmounts/remounts PosPage.
    unmount()
    render(<PosPage />)

    await waitFor(() => expect(useCartStore.getState().items[0].stock).toBe(1))
    expect(useCartStore.getState().items[0].quantity).toBe(1)
  })

  it('opens the payment method modal, then completes the sale, clears the cart, and shows a success message', async () => {
    const user = userEvent.setup()
    const sale: SaleRecord = {
      id: 'sale-1',
      totalCents: 4000,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      discountCents: 0,
      memberId: null,
      memberDiscountCents: 0,
      createdAt: '2026-09-03T00:00:00.000Z',
      items: [
        {
          id: 'item-1',
          saleId: 'sale-1',
          productId: '1',
          productName: 'Coke',
          priceCents: 2000,
          quantity: 2,
          totalCents: 4000
        }
      ]
    }
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(sale)

    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿40.00'))

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Cash' }))

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [{ productId: '1', productName: 'Coke', unitPriceCents: 2000, quantity: 2 }],
      'CASH',
      0,
      null
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())
    expect(screen.getByRole('status')).toHaveTextContent('฿40.00')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿0.00')
  })

  it('disables the barcode field while the payment method modal is open, so a scan cannot change the total mid-pick', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    expect(screen.getByLabelText('Barcode')).toBeDisabled()
  })

  it('closes the payment method modal without completing the sale when Cancel is clicked', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.api.sales.complete).not.toHaveBeenCalled()
    expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument()
  })

  it('shows an error and keeps the cart when the sale is rejected', async () => {
    const user = userEvent.setup()
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        'Error invoking remote method \'sales:complete\': InsufficientStockError: Not enough stock for "Coke": 1 available, 2 requested'
      )
    )

    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Cash' }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Not enough stock for "Coke": 1 available, 2 requested'
      )
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument()
  })

  it('clears a stale sale-rejection banner once a new item is scanned', async () => {
    const user = userEvent.setup()
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        'Error invoking remote method \'sales:complete\': InsufficientStockError: Not enough stock for "Coke": 1 available, 2 requested'
      )
    )

    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Cash' }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Not enough stock for "Coke": 1 available, 2 requested'
      )
    )

    // Scan a new, valid item — the stale sale-rejection banner must not linger
    // over this fresh cart state.
    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')

    await waitFor(() =>
      expect(
        screen.queryByText('Not enough stock for "Coke": 1 available, 2 requested')
      ).not.toBeInTheDocument()
    )
  })

  it('hides a previous success message once a new item is scanned into a fresh sale', async () => {
    const user = userEvent.setup()
    const sale: SaleRecord = {
      id: 'sale-1',
      totalCents: 2000,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      discountCents: 0,
      memberId: null,
      memberDiscountCents: 0,
      createdAt: '2026-09-03T00:00:00.000Z',
      items: []
    }
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(sale)

    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Cash' }))
    await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument())

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')

    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
  })

  it('renders a clickable product grid populated from the products list', async () => {
    render(<PosPage />)

    await waitFor(() => expect(screen.getByRole('button', { name: /Coke/ })).toBeInTheDocument())
  })

  it('clicking a product tile adds it to the cart, exactly like scanning its barcode', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await waitFor(() => expect(screen.getByRole('button', { name: /Coke/ })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /Coke/ }))

    await waitFor(() => expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿20.00'))
  })

  it('holds the current cart and clears it, via the Hold Cart modal', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.type(screen.getByLabelText('Label (optional)'), 'Table 4')
    await user.click(screen.getByRole('button', { name: 'Hold' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Cart is empty')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Held Carts (1)' })).toBeInTheDocument()
  })

  it('resumes a held cart into the (empty) active cart', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Held Carts (1)' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Held Carts (0)' })).toBeInTheDocument()
  })

  it('rejects resuming a held cart while the active cart is not empty', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    // Hold one cart with Coke in it.
    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())

    // Start a new active cart.
    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Held Carts (1)' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(
      screen.getByText('Finish, clear, or hold your current cart before resuming a held one.')
    ).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Held Carts (1)' })).toBeInTheDocument()
  })

  it('carries a discount into a held cart and restores it when the cart is resumed', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.type(screen.getByLabelText('Discount (Baht)'), '5')

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())

    expect(screen.getByLabelText('Discount (Baht)')).toHaveValue(null)

    await user.click(screen.getByRole('button', { name: 'Held Carts (1)' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(screen.getByLabelText('Discount (Baht)')).toHaveValue(5)
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿15.00')
  })

  it('discards a held cart', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Held Carts (1)' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Discard' }))

    expect(screen.getByText('No held carts.')).toBeInTheDocument()
  })

  it('shows a Subtotal row and reduces the Total by the entered discount', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    expect(screen.getByLabelText('Subtotal')).toHaveTextContent('฿20.00')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿20.00')

    await user.type(screen.getByLabelText('Discount (Baht)'), '5')

    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿15.00')
  })

  it('shows a Discount row in the totals only while a discount applies', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    expect(screen.queryByText('Discount')).not.toBeInTheDocument()

    await user.type(screen.getByLabelText('Discount (Baht)'), '5')

    const discountRow = screen.getByText('Discount').parentElement as HTMLElement
    expect(within(discountRow).getByText('−฿5.00')).toBeInTheDocument()
  })

  it('rejects a discount larger than the subtotal without opening the payment method modal', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.type(screen.getByLabelText('Discount (Baht)'), '999')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Discount cannot exceed the subtotal')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('allows a discount exactly equal to the subtotal, opening the payment method modal', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.type(screen.getByLabelText('Discount (Baht)'), '20')

    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿0.00')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('rejects a discount one satang over the subtotal', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.type(screen.getByLabelText('Discount (Baht)'), '20.01')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Discount cannot exceed the subtotal')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('sends the entered discount to completeSale when a payment method is picked', async () => {
    const user = userEvent.setup()
    const sale: SaleRecord = {
      id: 'sale-1',
      totalCents: 1500,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      discountCents: 500,
      memberId: null,
      memberDiscountCents: 0,
      createdAt: '2026-09-03T00:00:00.000Z',
      items: []
    }
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(sale)

    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.type(screen.getByLabelText('Discount (Baht)'), '5')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Cash' }))

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [{ productId: '1', productName: 'Coke', unitPriceCents: 2000, quantity: 1 }],
      'CASH',
      500,
      null
    )
  })

  it('disables the discount field and every cart-editing control while the payment method modal is open', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    expect(screen.getByLabelText('Discount (Baht)')).toBeDisabled()
    // Anchored regex — plain /Coke/ would also match the stepper buttons'
    // "Increase/Decrease quantity of Coke" labels below, once the cart has
    // that item; the grid tile's accessible name is the only one that
    // starts with "Coke" (name span renders before the price span).
    expect(screen.getByRole('button', { name: /^Coke/ })).toBeDisabled()
    expect(screen.getByLabelText('Increase quantity of Coke')).toBeDisabled()
    expect(screen.getByLabelText('Decrease quantity of Coke')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Clear Cart' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Hold' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Held Carts (0)' })).toBeDisabled()
  })

  it('closes the Hold Cart modal without holding when Cancel is clicked', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument()
  })

  it('pressing F12 opens the payment method modal, same as clicking Finish Sale', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())

    await user.keyboard('{F12}')

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
  })

  it('pressing F12 does nothing when the cart is empty', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.keyboard('{F12}')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('pressing F12 while the payment method modal is already open does not reopen or duplicate it', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    await user.keyboard('{F12}')

    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('pressing F12 while the Hold Cart modal is open does not open the payment method modal', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    await user.keyboard('{F12}')

    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Cash' })).not.toBeInTheDocument()
  })

  it('pressing F12 while the Held Carts modal is open does not open the payment method modal', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Held Carts (0)' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    await user.keyboard('{F12}')

    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Cash' })).not.toBeInTheDocument()
  })
})

// A USB barcode scanner is a keyboard: it sends one keydown per digit, then
// Enter, to whatever has focus. These tests type through user.keyboard (not
// into the input element) so they fail when focus is not on the scan field.
describe('PosPage scan focus', () => {
  const alpha: ProductRecord = { ...coke, id: 'a', barcode: '222', name: 'Alpha' }
  const charlie: ProductRecord = { ...coke, id: 'c', barcode: '333', name: 'Charlie' }
  const byBarcode: Record<string, ProductRecord> = { '222': alpha, '333': charlie }
  const completedSale: SaleRecord = {
    id: 'sale-1',
    totalCents: 2000,
    status: 'COMPLETED',
    paymentMethod: 'CASH',
    discountCents: 0,
    memberId: null,
    memberDiscountCents: 0,
    createdAt: '2026-09-03T00:00:00.000Z',
    items: []
  }

  function quantityOf(name: string): number | undefined {
    return useCartStore.getState().items.find((item) => item.name === name)?.quantity
  }

  beforeEach(() => {
    useCartStore.setState({ items: [] })
    useHeldCartsStore.setState({ heldCarts: [] })
    window.api = {
      dbHealth: vi.fn(),
      products: {
        list: vi.fn().mockResolvedValue([alpha, charlie]),
        create: vi.fn(),
        update: vi.fn(),
        getByBarcode: vi.fn((barcode: string) => Promise.resolve(byBarcode[barcode] ?? null))
      },
      categories: {
        list: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      },
      sales: {
        complete: vi.fn().mockResolvedValue(completedSale)
      }
    } as unknown as Window['api']
  })

  async function scanCharlie(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.keyboard('333{Enter}')
    await waitFor(() => expect(quantityOf('Charlie')).toBe(1))
  }

  it('focuses the scan field on mount, so the first scan lands without a click', async () => {
    const user = userEvent.setup()
    render(<PosPage />)

    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
    await scanCharlie(user)
  })

  it('returns focus to the scan field after a completed sale, so the next customer’s first scan is added', async () => {
    const user = userEvent.setup()
    render(<PosPage />)
    await scanCharlie(user)

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'Cash' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())

    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
    await user.keyboard('222{Enter}')
    await waitFor(() => expect(quantityOf('Alpha')).toBe(1))
    expect(useCartStore.getState().items).toHaveLength(1)
  })

  it('returns focus to the scan field after a rejected sale', async () => {
    const user = userEvent.setup()
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('Not enough stock')
    )
    render(<PosPage />)
    await scanCharlie(user)

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'Cash' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
    await user.keyboard('222{Enter}')
    await waitFor(() => expect(quantityOf('Alpha')).toBe(1))
    expect(quantityOf('Charlie')).toBe(1)
  })

  it('returns focus to the scan field after the payment modal is cancelled with Escape', async () => {
    const user = userEvent.setup()
    render(<PosPage />)
    await scanCharlie(user)

    // Click (not F12) so focus leaves the scan field: jsdom keeps focus on an
    // input that becomes disabled, Chromium does not.
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it('returns focus to the scan field after holding a cart and after closing Held Carts', async () => {
    const user = userEvent.setup()
    render(<PosPage />)
    await scanCharlie(user)

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))

    await user.click(screen.getByRole('button', { name: 'Held Carts (1)' }))
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it('after clicking a cart line’s + button, a scan adds the scanned product instead of pressing +', async () => {
    const user = userEvent.setup()
    render(<PosPage />)
    await scanCharlie(user)

    await user.click(screen.getByLabelText('Increase quantity of Charlie'))
    expect(quantityOf('Charlie')).toBe(2)

    await user.keyboard('222{Enter}')

    await waitFor(() => expect(quantityOf('Alpha')).toBe(1))
    expect(quantityOf('Charlie')).toBe(2)
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it('a plain Enter on a focused + button with nothing typed still presses it', async () => {
    const user = userEvent.setup()
    render(<PosPage />)
    await scanCharlie(user)

    await user.click(screen.getByLabelText('Increase quantity of Charlie'))
    await user.keyboard('{Enter}')

    expect(quantityOf('Charlie')).toBe(3)
    expect(document.activeElement).toBe(screen.getByLabelText('Increase quantity of Charlie'))
  })

  it('does not steal focus from the discount field while the cashier types a discount', async () => {
    const user = userEvent.setup()
    render(<PosPage />)
    await scanCharlie(user)

    await user.click(screen.getByLabelText('Discount (Baht)'))
    await user.keyboard('5')

    expect(screen.getByLabelText('Discount (Baht)')).toHaveValue(5)
    expect(document.activeElement).toBe(screen.getByLabelText('Discount (Baht)'))
    expect(screen.getByLabelText('Barcode')).toHaveValue('')
  })

  it('does not steal focus from the Hold label field while it is being typed', async () => {
    const user = userEvent.setup()
    render(<PosPage />)
    await scanCharlie(user)

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await screen.findByRole('dialog')
    await user.keyboard('T4')

    expect(screen.getByLabelText('Label (optional)')).toHaveValue('T4')
    expect(screen.getByLabelText('Barcode')).toHaveValue('')
  })
})

describe('PosPage percent discount', () => {
  // ฿19.99 so 12.5% (249.875 satang) exercises percentOf's half-up rounding.
  const odd: ProductRecord = { ...coke, id: 'o', barcode: '444', name: 'Odd', priceCents: 1999 }
  const completedSale: SaleRecord = {
    id: 'sale-1',
    totalCents: 0,
    status: 'COMPLETED',
    paymentMethod: 'CASH',
    discountCents: 0,
    memberId: null,
    memberDiscountCents: 0,
    createdAt: '2026-09-03T00:00:00.000Z',
    items: []
  }

  beforeEach(() => {
    useCartStore.setState({ items: [] })
    useHeldCartsStore.setState({ heldCarts: [] })
    window.api = {
      dbHealth: vi.fn(),
      products: {
        list: vi.fn().mockResolvedValue([odd]),
        create: vi.fn(),
        update: vi.fn(),
        getByBarcode: vi.fn().mockResolvedValue(odd)
      },
      categories: {
        list: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      },
      sales: {
        complete: vi.fn().mockResolvedValue(completedSale)
      }
    } as unknown as Window['api']
  })

  async function renderWithOdd(): Promise<ReturnType<typeof userEvent.setup>> {
    const user = userEvent.setup()
    render(<PosPage />)
    await user.type(screen.getByLabelText('Barcode'), '444{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Odd' })).toBeInTheDocument())
    return user
  }

  async function switchToPercent(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.click(screen.getByRole('button', { name: 'Discount in percent' }))
  }

  it('starts in baht mode, with the ฿ toggle pressed', async () => {
    await renderWithOdd()

    expect(screen.getByLabelText('Discount (Baht)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Discount in baht' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Discount in percent' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('in % mode, updates the Total and shows the computed baht amount', async () => {
    const user = await renderWithOdd()
    await switchToPercent(user)

    await user.type(screen.getByLabelText('Discount (%)'), '12.5')

    const expected = Money.fromCents(1999).percentOf(12.5)
    expect(expected.cents).toBe(250)
    expect(screen.getByLabelText('Discount amount')).toHaveTextContent('−฿2.50')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿17.49')
  })

  it('sends the cents percentOf computes to completeSale', async () => {
    const user = await renderWithOdd()
    await switchToPercent(user)
    await user.type(screen.getByLabelText('Discount (%)'), '12.5')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'Cash' }))

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [{ productId: 'o', productName: 'Odd', unitPriceCents: 1999, quantity: 1 }],
      'CASH',
      Money.fromCents(1999).percentOf(12.5).cents,
      null
    )
  })

  it('100% makes the total ฿0.00 and still opens the payment modal', async () => {
    const user = await renderWithOdd()
    await switchToPercent(user)
    await user.type(screen.getByLabelText('Discount (%)'), '100')

    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿0.00')
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each(['150', '0', '12.345'])(
    'rejects %s%% without opening the payment modal',
    async (input) => {
      const user = await renderWithOdd()
      await switchToPercent(user)
      await user.type(screen.getByLabelText('Discount (%)'), input)

      await user.click(screen.getByRole('button', { name: 'Finish Sale' }))

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Discount must be a percentage between 0 and 100'
      )
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByLabelText('Discount amount')).not.toBeInTheDocument()
      expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿19.99')
    }
  )

  it('switching mode clears the input and any discount error, and does not move focus to it', async () => {
    const user = await renderWithOdd()
    await user.type(screen.getByLabelText('Discount (Baht)'), '999')
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Discount cannot exceed the subtotal')

    await switchToPercent(user)

    expect(screen.getByLabelText('Discount (%)')).toHaveValue(null)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(document.activeElement).not.toBe(screen.getByLabelText('Discount (%)'))
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿19.99')

    await user.type(screen.getByLabelText('Discount (%)'), '10')
    await user.click(screen.getByRole('button', { name: 'Discount in baht' }))
    expect(screen.getByLabelText('Discount (Baht)')).toHaveValue(null)
  })

  it('a scan typed while a mode toggle has focus lands in the scan field, not the discount', async () => {
    const user = await renderWithOdd()
    await switchToPercent(user)

    await user.keyboard('444{Enter}')

    await waitFor(() => expect(useCartStore.getState().items[0].quantity).toBe(2))
    expect(screen.getByLabelText('Discount (%)')).toHaveValue(null)
  })

  it('holds and resumes a cart in % mode with the raw input', async () => {
    const user = await renderWithOdd()
    await switchToPercent(user)
    await user.type(screen.getByLabelText('Discount (%)'), '12.5')

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())
    expect(screen.getByLabelText('Discount (Baht)')).toHaveValue(null)

    await user.click(screen.getByRole('button', { name: 'Held Carts (1)' }))
    await user.click(await screen.findByRole('button', { name: 'Resume' }))

    expect(screen.getByLabelText('Discount (%)')).toHaveValue(12.5)
    expect(screen.getByRole('button', { name: 'Discount in percent' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿17.49')
  })

  it('a completed sale resets the discount to baht mode', async () => {
    const user = await renderWithOdd()
    await switchToPercent(user)
    await user.type(screen.getByLabelText('Discount (%)'), '10')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'Cash' }))
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())

    expect(screen.getByLabelText('Discount (Baht)')).toHaveValue(null)
    expect(screen.getByRole('button', { name: 'Discount in baht' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('Clear Cart resets the discount to baht mode', async () => {
    const user = await renderWithOdd()
    await switchToPercent(user)
    await user.type(screen.getByLabelText('Discount (%)'), '10')

    await user.click(screen.getByRole('button', { name: 'Clear Cart' }))

    expect(screen.getByLabelText('Discount (Baht)')).toHaveValue(null)
  })

  it('disables both mode toggles while the payment modal is open', async () => {
    const user = await renderWithOdd()

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await screen.findByRole('dialog')

    expect(screen.getByRole('button', { name: 'Discount in baht' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Discount in percent' })).toBeDisabled()
  })
})

describe('PosPage member', () => {
  // ฿100.00 keeps the 5% numbers readable: ฿5.00 off, or ฿4.50 after ฿10 manual.
  const rice: ProductRecord = { ...coke, id: 'r', barcode: '555', name: 'Rice', priceCents: 10000 }
  const somchai: MemberRecord = {
    id: 'm-1',
    phone: '0812345678',
    name: 'Somchai',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z'
  }
  const completedSale: SaleRecord = {
    id: 'sale-1',
    totalCents: 9500,
    status: 'COMPLETED',
    paymentMethod: 'CASH',
    discountCents: 0,
    memberId: 'm-1',
    memberDiscountCents: 500,
    createdAt: '2026-12-03T00:00:00.000Z',
    items: []
  }

  beforeEach(() => {
    useCartStore.setState({ items: [] })
    useHeldCartsStore.setState({ heldCarts: [] })
    window.api = {
      dbHealth: vi.fn(),
      products: {
        list: vi.fn().mockResolvedValue([rice]),
        create: vi.fn(),
        update: vi.fn(),
        getByBarcode: vi.fn().mockResolvedValue(rice)
      },
      categories: {
        list: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      },
      sales: {
        complete: vi.fn().mockResolvedValue(completedSale)
      },
      members: {
        findByPhone: vi.fn().mockResolvedValue(somchai),
        create: vi.fn().mockResolvedValue(somchai),
        update: vi.fn(),
        list: vi.fn()
      }
    } as unknown as Window['api']
  })

  async function renderWithRice(): Promise<ReturnType<typeof userEvent.setup>> {
    const user = userEvent.setup()
    render(<PosPage />)
    await user.keyboard('555{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Rice' })).toBeInTheDocument())
    return user
  }

  async function findMember(
    user: ReturnType<typeof userEvent.setup>,
    phone = '081-234-5678'
  ): Promise<void> {
    await user.type(screen.getByLabelText('Member phone'), `${phone}{Enter}`)
  }

  it('finds a member by phone, shows them with the 5% badge, and applies the member discount', async () => {
    const user = await renderWithRice()

    await findMember(user)

    expect(await screen.findByText('Somchai (0812345678)')).toBeInTheDocument()
    expect(screen.getByText('Member −5%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove member' })).toBeInTheDocument()
    expect(window.api.members.findByPhone).toHaveBeenCalledWith('0812345678')
    expect(screen.getByText('Member discount (5%)')).toBeInTheDocument()
    expect(screen.getByLabelText('Member discount')).toHaveTextContent('−฿5.00')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿95.00')
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it('shows "Invalid phone number" for a malformed phone without calling findByPhone', async () => {
    const user = await renderWithRice()

    await findMember(user, '12345')

    expect(screen.getByRole('alert')).toHaveTextContent('Invalid phone number')
    expect(window.api.members.findByPhone).not.toHaveBeenCalled()
    expect(screen.queryByText('Member discount (5%)')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿100.00')
  })

  it('offers to register an unknown phone, then creates and attaches the member', async () => {
    ;(window.api.members.findByPhone as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const user = await renderWithRice()

    await findMember(user)

    expect(await screen.findByRole('alert')).toHaveTextContent('No member with this phone')
    await user.type(screen.getByLabelText('New member name'), 'Somchai')
    await user.click(screen.getByRole('button', { name: 'Register' }))

    expect(window.api.members.create).toHaveBeenCalledWith({
      phone: '081-234-5678',
      name: 'Somchai'
    })
    expect(await screen.findByText('Somchai (0812345678)')).toBeInTheDocument()
    expect(screen.getByLabelText('Member discount')).toHaveTextContent('−฿5.00')
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it('keeps Register disabled until a name is typed', async () => {
    ;(window.api.members.findByPhone as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const user = await renderWithRice()

    await findMember(user)

    expect(await screen.findByRole('button', { name: 'Register' })).toBeDisabled()
    await user.type(screen.getByLabelText('New member name'), '   ')
    expect(screen.getByLabelText('New member name')).toHaveValue('   ')
    expect(screen.getByRole('button', { name: 'Register' })).toBeDisabled()
  })

  it('returns focus to the scan field after "No member with this phone", keeping the register form', async () => {
    ;(window.api.members.findByPhone as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const user = await renderWithRice()

    await findMember(user)

    expect(await screen.findByRole('alert')).toHaveTextContent('No member with this phone')
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
    expect(screen.getByLabelText('New member name')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Register' })).toBeInTheDocument()
  })

  it('a scan after "No member with this phone" adds the product and registers nobody', async () => {
    ;(window.api.members.findByPhone as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('No member with this phone')

    // The scanner types into whatever has focus, then sends Enter.
    await user.keyboard('555{Enter}')

    await waitFor(() => expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿200.00'))
    expect(screen.getByLabelText('New member name')).toHaveValue('')
    expect(window.api.members.create).not.toHaveBeenCalled()
    expect(screen.queryByText('Member discount (5%)')).not.toBeInTheDocument()
  })

  it('Enter in the new member name field does not register the member', async () => {
    ;(window.api.members.findByPhone as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('No member with this phone')

    await user.type(screen.getByLabelText('New member name'), 'Somchai{Enter}')

    expect(window.api.members.create).not.toHaveBeenCalled()
    expect(screen.getByLabelText('New member name')).toHaveValue('Somchai')
    expect(screen.queryByText('Member discount (5%)')).not.toBeInTheDocument()
  })

  it('shows the main-process message when registering fails, and attaches nobody', async () => {
    ;(window.api.members.findByPhone as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    ;(window.api.members.create as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        "Error invoking remote method 'members:create': MemberPhoneTakenError: Phone 0812345678 is already registered"
      )
    )
    const user = await renderWithRice()

    await findMember(user)
    await user.type(await screen.findByLabelText('New member name'), 'Somchai')
    await user.click(screen.getByRole('button', { name: 'Register' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Phone 0812345678 is already registered'
    )
    expect(screen.queryByText('Member discount (5%)')).not.toBeInTheDocument()
  })

  it('shows the message when the member lookup itself fails', async () => {
    ;(window.api.members.findByPhone as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'members:findByPhone': Error: Database is locked")
    )
    const user = await renderWithRice()

    await findMember(user)

    expect(await screen.findByRole('alert')).toHaveTextContent('Database is locked')
    expect(screen.queryByLabelText('New member name')).not.toBeInTheDocument()
  })

  it('hides the register form once the phone is edited again', async () => {
    ;(window.api.members.findByPhone as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const user = await renderWithRice()

    await findMember(user)
    await screen.findByLabelText('New member name')
    await user.type(screen.getByLabelText('Member phone'), '9')

    expect(screen.queryByLabelText('New member name')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('removes the member, restoring the total and returning focus to the scan field', async () => {
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')

    await user.click(screen.getByRole('button', { name: 'Remove member' }))

    expect(screen.queryByText('Somchai (0812345678)')).not.toBeInTheDocument()
    expect(screen.queryByText('Member discount (5%)')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿100.00')
    expect(screen.getByLabelText('Member phone')).toHaveValue('')
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it('computes the member discount after the manual discount and sends the member id with the sale', async () => {
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')
    await user.type(screen.getByLabelText('Discount (Baht)'), '10')

    // 5% of (฿100.00 − ฿10.00) = ฿4.50
    expect(screen.getByLabelText('Member discount')).toHaveTextContent('−฿4.50')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿85.50')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'Cash' }))

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [{ productId: 'r', productName: 'Rice', unitPriceCents: 10000, quantity: 1 }],
      'CASH',
      1000,
      'm-1'
    )
  })

  it('a 100% manual discount leaves no member discount and a ฿0.00 total', async () => {
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')
    await user.type(screen.getByLabelText('Discount (Baht)'), '100')

    expect(screen.getByLabelText('Member discount')).toHaveTextContent('−฿0.00')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿0.00')
  })

  it('clears the member after a completed sale', async () => {
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'Cash' }))

    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())
    expect(screen.queryByText('Somchai (0812345678)')).not.toBeInTheDocument()
    expect(screen.queryByText('Member discount (5%)')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Member phone')).toHaveValue('')
  })

  it('keeps the member when the sale is rejected', async () => {
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('Insufficient stock for Rice')
    )
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'Cash' }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Insufficient stock for Rice')
    )
    expect(screen.getByText('Somchai (0812345678)')).toBeInTheDocument()
  })

  it('Clear Cart clears the member and a half-typed phone', async () => {
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')

    await user.click(screen.getByRole('button', { name: 'Clear Cart' }))

    expect(screen.queryByText('Somchai (0812345678)')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Member phone')).toHaveValue('')

    await user.keyboard('555{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Rice' })).toBeInTheDocument())
    await user.type(screen.getByLabelText('Member phone'), '08')
    await user.click(screen.getByRole('button', { name: 'Clear Cart' }))

    expect(screen.getByLabelText('Member phone')).toHaveValue('')
  })

  it('holds a cart with its member and restores the member on resume', async () => {
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())

    expect(screen.queryByText('Somchai (0812345678)')).not.toBeInTheDocument()
    expect(useHeldCartsStore.getState().heldCarts[0].member).toEqual({
      id: 'm-1',
      name: 'Somchai',
      phone: '0812345678'
    })

    await user.click(screen.getByRole('button', { name: 'Held Carts (1)' }))
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(screen.getByText('Somchai (0812345678)')).toBeInTheDocument()
    expect(screen.getByLabelText('Member discount')).toHaveTextContent('−฿5.00')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿95.00')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'Cash' }))
    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [{ productId: 'r', productName: 'Rice', unitPriceCents: 10000, quantity: 1 }],
      'CASH',
      0,
      'm-1'
    )
  })

  it('keys typed in the member phone field stay there instead of going to the scan field', async () => {
    const user = await renderWithRice()

    await user.click(screen.getByLabelText('Member phone'))
    await user.keyboard('0812')

    expect(screen.getByLabelText('Member phone')).toHaveValue('0812')
    expect(document.activeElement).toBe(screen.getByLabelText('Member phone'))
    expect(screen.getByLabelText('Barcode')).toHaveValue('')
  })

  it('keys typed in the new member name field stay there instead of going to the scan field', async () => {
    ;(window.api.members.findByPhone as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const user = await renderWithRice()
    await findMember(user)
    await user.click(await screen.findByLabelText('New member name'))

    await user.keyboard('Som')

    expect(screen.getByLabelText('New member name')).toHaveValue('Som')
    expect(screen.getByLabelText('Barcode')).toHaveValue('')
  })

  it('disables the member controls while the payment method modal is open', async () => {
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await screen.findByRole('dialog')

    expect(screen.getByRole('button', { name: 'Remove member', hidden: true })).toBeDisabled()
  })

  it('disables the member phone and Find while the payment method modal is open', async () => {
    const user = await renderWithRice()

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await screen.findByRole('dialog')

    expect(screen.getByLabelText('Member phone')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Find', hidden: true })).toBeDisabled()
  })
})
