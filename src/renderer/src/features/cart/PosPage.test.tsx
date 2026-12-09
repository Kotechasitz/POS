import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PosPage from './PosPage'
import { useCartStore } from './cartStore'
import type { CartItem } from './cartStore'
import { useLowStockStore } from '../dashboard/useLowStockStore'
import type {
  CartMember,
  HeldCartSummary,
  HoldCartInput,
  ResumeHeldCartResult
} from '../../../../shared/heldCart'
import type { ProductRecord } from '../../../../shared/product'
import type { SaleRecord } from '../../../../shared/sale'
import type { PrintResult } from '../../../../shared/receipt'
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

interface FakeHeldCart {
  summary: HeldCartSummary
  input: HoldCartInput
  items: CartItem[]
}

function fakeHeldCart(id: string, label: string | null, items: CartItem[]): FakeHeldCart {
  return {
    summary: {
      id,
      label,
      itemCount: items.reduce((total, item) => total + item.quantity, 0),
      totalCents: items.reduce((total, item) => total + item.unitPriceCents * item.quantity, 0),
      heldAt: '2026-12-05T10:00:00.000Z'
    },
    input: {
      label: label ?? '',
      memberId: null,
      discount: { mode: 'BAHT', input: '' },
      items: items.map(({ productId, quantity, unitPriceCents }) => ({
        productId,
        quantity,
        unitPriceCents
      }))
    },
    items
  }
}

// Stands in for the main process: keeps its own held carts, and resumes a
// cart with the cart lines as they were when it was held.
function fakeHeldCarts(
  members: CartMember[] = [],
  initial: FakeHeldCart[] = []
): Window['api']['heldCarts'] {
  const carts = [...initial]
  let nextId = initial.length
  return {
    list: vi.fn(async () => carts.map((cart) => cart.summary)),
    heldQuantities: vi.fn(async () => ({})),
    hold: vi.fn(async (input: HoldCartInput) => {
      nextId += 1
      const cart = fakeHeldCart(
        `held-${nextId}`,
        input.label.trim() || null,
        useCartStore.getState().items
      )
      carts.push({ ...cart, input })
      return cart.summary
    }),
    resume: vi.fn(async (id: string): Promise<ResumeHeldCartResult> => {
      const index = carts.findIndex((cart) => cart.summary.id === id)
      if (index < 0) {
        throw new Error(
          "Error invoking remote method 'heldCarts:resume': HeldCartNotFoundError: This held cart no longer exists"
        )
      }
      const [cart] = carts.splice(index, 1)
      return {
        status: 'RESUMED',
        items: cart.items,
        discount: cart.input.discount,
        member: members.find((member) => member.id === cart.input.memberId) ?? null,
        changes: []
      }
    }),
    discard: vi.fn(async (id: string) => {
      const index = carts.findIndex((cart) => cart.summary.id === id)
      if (index >= 0) {
        carts.splice(index, 1)
      }
    })
  }
}

function heldCartsApi(): { [K in keyof Window['api']['heldCarts']]: ReturnType<typeof vi.fn> } {
  return window.api.heldCarts as unknown as {
    [K in keyof Window['api']['heldCarts']]: ReturnType<typeof vi.fn>
  }
}

const cokeLine: CartItem = {
  productId: '1',
  barcode: '111',
  name: 'Coke',
  unitPriceCents: 2000,
  stock: 5,
  quantity: 2
}

// Cash now opens a cash step; pay the exact total to complete the sale.
async function payCashExact(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole('button', { name: 'Cash' }))
  await user.click(screen.getByRole('button', { name: 'Exact' }))
  await user.click(screen.getByRole('button', { name: 'Confirm' }))
}

describe('PosPage', () => {
  beforeEach(() => {
    useCartStore.setState({ items: [] })
    useLowStockStore.setState(useLowStockStore.getInitialState(), true)
    localStorage.clear()
    window.api = {
      dbHealth: vi.fn(),
      dashboard: { lowStock: vi.fn().mockResolvedValue([]) },
      heldCarts: fakeHeldCarts(),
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
      billNumber: 1,
      totalCents: 4000,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      discountCents: 0,
      memberId: null,
      memberDiscountCents: 0,
      cashReceivedCents: null,
      createdAt: '2026-09-03T00:00:00.000Z',
      items: [
        {
          id: 'item-1',
          saleId: 'sale-1',
          productId: '1',
          productName: 'Coke',
          priceCents: 2000,
          quantity: 2,
          discountCents: 0,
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

    await payCashExact(user)

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        { productId: '1', productName: 'Coke', unitPriceCents: 2000, quantity: 2, discountCents: 0 }
      ],
      'CASH',
      0,
      null,
      4000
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
    await payCashExact(user)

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
    await payCashExact(user)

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
      billNumber: 1,
      totalCents: 2000,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      discountCents: 0,
      memberId: null,
      memberDiscountCents: 0,
      cashReceivedCents: null,
      createdAt: '2026-09-03T00:00:00.000Z',
      items: []
    }
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(sale)

    render(<PosPage />)

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await payCashExact(user)
    await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument())

    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')

    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
  })

  describe('low stock after a sale', () => {
    const sale: SaleRecord = {
      id: 'sale-1',
      billNumber: 1,
      totalCents: 2000,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      discountCents: 0,
      memberId: null,
      memberDiscountCents: 0,
      cashReceivedCents: null,
      createdAt: '2026-09-03T00:00:00.000Z',
      items: []
    }

    async function sellOneCoke(user: ReturnType<typeof userEvent.setup>): Promise<void> {
      await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
      await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
      await screen.findByRole('dialog')
      await payCashExact(user)
    }

    it('reloads the low stock list after a completed sale', async () => {
      const user = userEvent.setup()
      ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(sale)
      ;(window.api.dashboard.lowStock as ReturnType<typeof vi.fn>).mockResolvedValue([
        { productId: '1', name: 'Coke', stock: 4, daysOfStock: null, repackFrom: null }
      ])
      render(<PosPage />)
      expect(window.api.dashboard.lowStock).not.toHaveBeenCalled()

      await sellOneCoke(user)

      expect(await screen.findByRole('status')).toHaveTextContent('Sale completed — ฿20.00')
      expect(window.api.dashboard.lowStock).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(useLowStockStore.getState().rows).toHaveLength(1))
    })

    it('still shows the sale as completed when the low stock reload fails', async () => {
      const user = userEvent.setup()
      ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(sale)
      ;(window.api.dashboard.lowStock as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("Error invoking remote method 'dashboard:lowStock': low down")
      )
      render(<PosPage />)

      await sellOneCoke(user)

      expect(await screen.findByRole('status')).toHaveTextContent('Sale completed — ฿20.00')
      await waitFor(() => expect(useLowStockStore.getState().error).toBe('low down'))
      expect(screen.getByRole('status')).toHaveTextContent('Sale completed — ฿20.00')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByText('Cart is empty')).toBeInTheDocument()
    })

    it('does not reload the low stock list when the sale is rejected', async () => {
      const user = userEvent.setup()
      ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error('sale broke')
      )
      render(<PosPage />)

      await sellOneCoke(user)

      expect(await screen.findByRole('alert')).toHaveTextContent('sale broke')
      expect(window.api.dashboard.lowStock).not.toHaveBeenCalled()
    })
  })

  describe('cash received and change', () => {
    const sale40: SaleRecord = {
      id: 'sale-1',
      billNumber: 1,
      totalCents: 4000,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      discountCents: 0,
      memberId: null,
      memberDiscountCents: 0,
      cashReceivedCents: null,
      createdAt: '2026-09-03T00:00:00.000Z',
      items: []
    }

    async function openPaymentWithTwoCokes(
      user: ReturnType<typeof userEvent.setup>
    ): Promise<void> {
      await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
      await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
      await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
      await waitFor(() => expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿40.00'))
      await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
      await screen.findByRole('dialog')
    }

    it('a cash sale shows the change and sends the cash received', async () => {
      const user = userEvent.setup()
      ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...sale40,
        cashReceivedCents: 10000
      })
      render(<PosPage />)
      await openPaymentWithTwoCokes(user)

      await user.click(screen.getByRole('button', { name: 'Cash' }))
      await user.type(screen.getByLabelText('Cash received'), '100{Enter}')

      expect(await screen.findByRole('status')).toHaveTextContent(
        'Sale completed — ฿40.00 · Change ฿60.00'
      )
      const call = (window.api.sales.complete as ReturnType<typeof vi.fn>).mock.calls[0]
      expect(call[1]).toBe('CASH')
      expect(call[4]).toBe(10000)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
    })

    it('a QR sale shows no change and sends no cash received', async () => {
      const user = userEvent.setup()
      ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...sale40,
        paymentMethod: 'QR'
      })
      render(<PosPage />)
      await openPaymentWithTwoCokes(user)

      await user.click(screen.getByRole('button', { name: 'QR' }))

      const status = await screen.findByRole('status')
      expect(status).toHaveTextContent(/^Sale completed — ฿40\.00$/)
      expect(status).not.toHaveTextContent('Change')
      const call = (window.api.sales.complete as ReturnType<typeof vi.fn>).mock.calls[0]
      expect(call[1]).toBe('QR')
      expect(call).toHaveLength(5)
      expect(call[4]).toBeNull()
    })

    it('a scanned barcode in the cash field does not complete the sale', async () => {
      const user = userEvent.setup()
      render(<PosPage />)
      await openPaymentWithTwoCokes(user)

      await user.click(screen.getByRole('button', { name: 'Cash' }))
      await user.keyboard('8850999320014{Enter}')

      expect(window.api.sales.complete).not.toHaveBeenCalled()
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿40.00')
    })

    it('keeps the success message until a product tile is pressed', async () => {
      const user = userEvent.setup()
      ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(sale40)
      render(<PosPage />)
      await openPaymentWithTwoCokes(user)
      await payCashExact(user)
      await screen.findByRole('status')

      await user.click(screen.getByLabelText('Member phone'))
      expect(screen.getByRole('status')).toHaveTextContent('Sale completed — ฿40.00')

      await user.click(screen.getByRole('button', { name: /^Coke/ }))

      await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
      await waitFor(() => expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿20.00'))
    })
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

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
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

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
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

    await waitFor(() => expect(screen.getByLabelText('Discount (Baht)')).toHaveValue(5))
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

    expect(await screen.findByText('No held carts.')).toBeInTheDocument()
    expect(window.api.heldCarts.discard).toHaveBeenCalledWith('held-1')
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
      billNumber: 1,
      totalCents: 1500,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      discountCents: 500,
      memberId: null,
      memberDiscountCents: 0,
      cashReceivedCents: null,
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
    await payCashExact(user)

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        { productId: '1', productName: 'Coke', unitPriceCents: 2000, quantity: 1, discountCents: 0 }
      ],
      'CASH',
      500,
      null,
      1500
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
    expect(screen.getByRole('button', { name: 'Discount Coke' })).toBeDisabled()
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

describe('PosPage held carts', () => {
  const completedSale: SaleRecord = {
    id: 'sale-1',
    billNumber: 1,
    totalCents: 2000,
    status: 'COMPLETED',
    paymentMethod: 'QR',
    discountCents: 0,
    memberId: null,
    memberDiscountCents: 0,
    cashReceivedCents: null,
    createdAt: '2026-12-05T00:00:00.000Z',
    items: []
  }

  beforeEach(() => {
    useCartStore.setState({ items: [] })
    window.api = {
      dbHealth: vi.fn(),
      heldCarts: fakeHeldCarts(),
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
        complete: vi.fn().mockResolvedValue(completedSale)
      }
    } as unknown as Window['api']
  })

  function seed(...carts: FakeHeldCart[]): void {
    window.api.heldCarts = fakeHeldCarts([], carts)
  }

  async function openHeldCarts(
    user: ReturnType<typeof userEvent.setup>,
    count: number
  ): Promise<HTMLElement> {
    await user.click(await screen.findByRole('button', { name: `Held Carts (${count})` }))
    return screen.findByRole('dialog')
  }

  const repricedResume: ResumeHeldCartResult = {
    status: 'RESUMED',
    items: [{ ...cokeLine, unitPriceCents: 2500, quantity: 1 }],
    discount: { mode: 'BAHT', input: '' },
    member: null,
    changes: [
      { type: 'REPRICED', productName: 'Coke', fromCents: 2000, toCents: 2500 },
      { type: 'REDUCED', productName: 'Coke', from: 2, to: 1 }
    ]
  }

  it('shows the held cart count from the first load', async () => {
    seed(fakeHeldCart('held-a', 'Table 1', [cokeLine]), fakeHeldCart('held-b', null, [cokeLine]))
    render(<PosPage />)

    expect(await screen.findByRole('button', { name: 'Held Carts (2)' })).toBeInTheDocument()
  })

  it('pressing Enter twice while the hold is saving holds once', async () => {
    const user = userEvent.setup()
    heldCartsApi().hold.mockReturnValue(new Promise(() => {}))
    render(<PosPage />)
    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await screen.findByRole('dialog')

    await user.keyboard('{Enter}')
    await user.keyboard('{Enter}')

    expect(window.api.heldCarts.hold).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Hold' })).toBeDisabled()
    expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument()
  })

  it('a resumed cart lists what changed under the scan field', async () => {
    const user = userEvent.setup()
    seed(fakeHeldCart('held-a', 'Table 1', [cokeLine]))
    heldCartsApi().resume.mockResolvedValueOnce(repricedResume)
    render(<PosPage />)

    await openHeldCarts(user, 1)
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    const changes = await screen.findByRole('status', { name: 'Held cart changes' })
    const lines = within(changes)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(lines).toEqual([
      'Coke price changed from ฿20.00 to ฿25.00',
      'Coke quantity reduced from 2 to 1'
    ])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿25.00')
    expect(window.api.heldCarts.resume).toHaveBeenCalledWith('held-a')
  })

  it('pressing Resume on two carts before the first replies resumes only one', async () => {
    const user = userEvent.setup()
    seed(
      fakeHeldCart('held-a', 'Table 1', [cokeLine]),
      fakeHeldCart('held-b', 'Table 2', [cokeLine])
    )
    heldCartsApi().resume.mockReturnValue(new Promise(() => {}))
    render(<PosPage />)

    await openHeldCarts(user, 2)
    const [first, second] = screen.getAllByRole('button', { name: 'Resume' })
    await user.click(first)
    await user.click(second)

    expect(window.api.heldCarts.resume).toHaveBeenCalledTimes(1)
    expect(window.api.heldCarts.resume).toHaveBeenCalledWith('held-a')
    expect(screen.getByText('Table 2')).toBeInTheDocument()
    expect(second).toBeDisabled()
  })

  it('Held Carts cannot be closed while a resume is in flight, then restores into the empty cart', async () => {
    const user = userEvent.setup()
    seed(fakeHeldCart('held-a', 'Table 1', [cokeLine]))
    let resolveResume: (result: ResumeHeldCartResult) => void = () => {}
    heldCartsApi().resume.mockReturnValueOnce(
      new Promise<ResumeHeldCartResult>((resolve) => {
        resolveResume = resolve
      })
    )
    render(<PosPage />)
    const dialog = await openHeldCarts(user, 1)
    await user.click(within(dialog).getByRole('button', { name: 'Resume' }))

    await user.keyboard('{Escape}')
    await user.click(dialog.parentElement as HTMLElement)
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeDisabled()
    expect(screen.getByText('Cart is empty')).toBeInTheDocument()

    resolveResume({
      status: 'RESUMED',
      items: [cokeLine],
      discount: { mode: 'BAHT', input: '' },
      member: null,
      changes: []
    })

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(useCartStore.getState().items).toEqual([cokeLine])
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿40.00')
  })

  it('a cart with nothing sellable stays held, with a message in the modal', async () => {
    const user = userEvent.setup()
    seed(fakeHeldCart('held-a', 'Table 1', [cokeLine]))
    heldCartsApi().resume.mockResolvedValueOnce({
      status: 'NOTHING_SELLABLE',
      changes: [{ type: 'REMOVED', productName: 'Coke', reason: 'OUT_OF_STOCK' }]
    })
    render(<PosPage />)

    const dialog = await openHeldCarts(user, 1)
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Nothing in this cart can be sold now (Coke). Discard it if you no longer need it.'
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(dialog).getByText('Table 1')).toBeInTheDocument()
    expect(screen.getByText('Cart is empty')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('a failed resume shows the message in the modal and reloads the list', async () => {
    const user = userEvent.setup()
    seed(fakeHeldCart('held-a', 'Table 1', [cokeLine]))
    heldCartsApi().resume.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'heldCarts:resume': HeldCartNotFoundError: This held cart no longer exists"
      )
    )
    render(<PosPage />)

    const dialog = await openHeldCarts(user, 1)
    await waitFor(() => expect(window.api.heldCarts.list).toHaveBeenCalledTimes(2))
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This held cart no longer exists'
    )
    await waitFor(() => expect(window.api.heldCarts.list).toHaveBeenCalledTimes(3))
    expect(screen.getByText('Cart is empty')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows a list error in the Held Carts modal', async () => {
    const user = userEvent.setup()
    heldCartsApi().list.mockRejectedValue(new Error('Database is locked'))
    render(<PosPage />)

    const dialog = await openHeldCarts(user, 0)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Database is locked')
  })

  it('Clear Cart hides the list of held-cart changes', async () => {
    const user = userEvent.setup()
    seed(fakeHeldCart('held-a', 'Table 1', [cokeLine]))
    heldCartsApi().resume.mockResolvedValueOnce(repricedResume)
    render(<PosPage />)
    await openHeldCarts(user, 1)
    await user.click(screen.getByRole('button', { name: 'Resume' }))
    await screen.findByRole('status', { name: 'Held cart changes' })

    await user.click(screen.getByRole('button', { name: 'Clear Cart' }))

    expect(screen.queryByRole('status', { name: 'Held cart changes' })).not.toBeInTheDocument()
  })

  it('the next resume replaces the list of held-cart changes, even if it fails', async () => {
    const user = userEvent.setup()
    seed(
      fakeHeldCart('held-a', 'Table 1', [cokeLine]),
      fakeHeldCart('held-b', 'Table 2', [cokeLine])
    )
    heldCartsApi()
      .resume.mockResolvedValueOnce(repricedResume)
      .mockResolvedValueOnce({ status: 'NOTHING_SELLABLE', changes: [] })
    render(<PosPage />)
    await openHeldCarts(user, 2)
    await user.click(screen.getAllByRole('button', { name: 'Resume' })[0])
    await screen.findByRole('status', { name: 'Held cart changes' })
    await user.click(screen.getByRole('button', { name: 'Remove' }))

    // The overridden resume left the fake's list untouched, so reopening lists both again.
    const dialog = await openHeldCarts(user, 1)
    await user.click(within(dialog).getAllByRole('button', { name: 'Resume' })[0])

    await within(dialog).findByRole('alert')
    expect(screen.queryByRole('status', { name: 'Held cart changes' })).not.toBeInTheDocument()
  })

  it('a completed sale hides the list of held-cart changes', async () => {
    const user = userEvent.setup()
    seed(fakeHeldCart('held-a', 'Table 1', [cokeLine]))
    heldCartsApi().resume.mockResolvedValueOnce(repricedResume)
    render(<PosPage />)
    await openHeldCarts(user, 1)
    await user.click(screen.getByRole('button', { name: 'Resume' }))
    await screen.findByRole('status', { name: 'Held cart changes' })

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'QR' }))

    await screen.findByText(/^Sale completed/)
    expect(screen.queryByRole('status', { name: 'Held cart changes' })).not.toBeInTheDocument()
  })

  it('resuming right after a sale clears the success message, so later warnings show', async () => {
    const user = userEvent.setup()
    seed(fakeHeldCart('held-a', 'Table 1', [cokeLine]))
    render(<PosPage />)
    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'QR' }))
    await screen.findByText(/^Sale completed/)

    await openHeldCarts(user, 1)
    await user.click(screen.getByRole('button', { name: 'Resume' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    expect(screen.queryByText(/^Sale completed/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))
    await user.keyboard('9{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Only 5 of Coke in stock')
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
    billNumber: 1,
    totalCents: 2000,
    status: 'COMPLETED',
    paymentMethod: 'CASH',
    discountCents: 0,
    memberId: null,
    memberDiscountCents: 0,
    cashReceivedCents: null,
    createdAt: '2026-09-03T00:00:00.000Z',
    items: []
  }

  function quantityOf(name: string): number | undefined {
    return useCartStore.getState().items.find((item) => item.name === name)?.quantity
  }

  beforeEach(() => {
    useCartStore.setState({ items: [] })
    window.api = {
      dbHealth: vi.fn(),
      heldCarts: fakeHeldCarts(),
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
    await payCashExact(user)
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
    await payCashExact(user)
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

    // Press Finish Sale from the keyboard so focus leaves the scan field: jsdom
    // keeps focus on an input that becomes disabled, Chromium does not. (A
    // mouse click no longer moves focus; Finish Sale prevents it on mousedown.)
    screen.getByRole('button', { name: 'Finish Sale' }).focus()
    await user.keyboard('{Enter}')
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

describe('PosPage typed quantity', () => {
  beforeEach(() => {
    useCartStore.setState({ items: [] })
    window.api = {
      dbHealth: vi.fn(),
      heldCarts: fakeHeldCarts(),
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

  function cokeQuantity(): number | undefined {
    return useCartStore.getState().items[0]?.quantity
  }

  // One Coke (stock 5) in the cart, with its quantity field open.
  async function openCokeQuantity(): Promise<ReturnType<typeof userEvent.setup>> {
    const user = userEvent.setup()
    render(<PosPage />)
    await user.type(screen.getByLabelText('Barcode'), '111{Enter}')
    await waitFor(() => expect(screen.getByRole('cell', { name: 'Coke' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))
    return user
  }

  it('a typed quantity updates the total and returns focus to the scan field', async () => {
    const user = await openCokeQuantity()

    await user.keyboard('3{Enter}')

    expect(cokeQuantity()).toBe(3)
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿60.00')
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('more than the stock keeps the quantity and names the maximum', async () => {
    const user = await openCokeQuantity()

    await user.keyboard('9{Enter}')

    expect(cokeQuantity()).toBe(1)
    expect(screen.getByRole('alert')).toHaveTextContent('Only 5 of Coke in stock')
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it.each(['8850999320014', '00000003', '88509993200148850999320014'])(
    'a barcode %s scanned into the quantity field does not change the quantity',
    async (barcode) => {
      const user = await openCokeQuantity()

      await user.keyboard(`${barcode}{Enter}`)

      expect(cokeQuantity()).toBe(1)
      expect(screen.getByRole('alert')).toBeInTheDocument()
      expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿20.00')
    }
  )

  it('an invalid quantity says what is allowed', async () => {
    const user = await openCokeQuantity()

    await user.keyboard('0{Enter}')

    expect(cokeQuantity()).toBe(1)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Quantity of Coke must be a whole number from 1 to 5'
    )
  })

  it('opening the field and leaving it unchanged neither warns nor changes anything', async () => {
    const user = await openCokeQuantity()

    await user.keyboard('{Enter}')

    expect(cokeQuantity()).toBe(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))
    await user.keyboard('{F12}')

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('F12 while the typed quantity is rejected does not open payment', async () => {
    const user = await openCokeQuantity()

    await user.keyboard('9')
    await user.keyboard('{F12}')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Only 5 of Coke in stock')
    expect(cokeQuantity()).toBe(1)
  })

  it('clicking Finish Sale while the typed quantity is rejected does not open payment', async () => {
    const user = await openCokeQuantity()

    await user.keyboard('9')
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Only 5 of Coke in stock')
  })

  it('F12 while a valid quantity is typed saves it and opens payment', async () => {
    const user = await openCokeQuantity()

    await user.keyboard('3')
    await user.keyboard('{F12}')

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(cokeQuantity()).toBe(3)
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿60.00')

    await user.click(screen.getByRole('button', { name: 'Cash' }))
    expect(screen.getByLabelText('Total')).toHaveTextContent('฿60.00')
  })

  it('checks the discount against the new quantity when F12 is pressed mid-edit', async () => {
    const user = await openCokeQuantity()
    await user.keyboard('3{Enter}')
    await user.type(screen.getByLabelText('Discount (Baht)'), '50')

    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))
    await user.keyboard('1')
    await user.keyboard('{F12}')

    expect(cokeQuantity()).toBe(1)
    expect(screen.getByRole('alert')).toHaveTextContent('Discount cannot exceed the subtotal')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('in percent mode, F12 mid-edit takes the discount from the new quantity', async () => {
    const user = await openCokeQuantity()
    await user.keyboard('3{Enter}')
    await user.click(screen.getByRole('button', { name: 'Discount in percent' }))
    await user.type(screen.getByLabelText('Discount (%)'), '50')

    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))
    await user.keyboard('1')
    await user.keyboard('{F12}')

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(cokeQuantity()).toBe(1)

    await user.click(screen.getByRole('button', { name: 'QR' }))

    // 50% of the new ฿20.00 subtotal, not of the ฿60.00 before the edit.
    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        { productId: '1', productName: 'Coke', unitPriceCents: 2000, quantity: 1, discountCents: 0 }
      ],
      'QR',
      1000,
      null,
      null
    )
  })

  it('in percent mode, F12 while the typed quantity is rejected does not open payment', async () => {
    const user = await openCokeQuantity()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Discount in percent' }))
    await user.type(screen.getByLabelText('Discount (%)'), '50')

    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))
    await user.keyboard('9')
    await user.keyboard('{F12}')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Only 5 of Coke in stock')
    expect(cokeQuantity()).toBe(1)
  })

  it('the warning clears on the next scan', async () => {
    const user = await openCokeQuantity()
    await user.keyboard('9{Enter}')
    expect(screen.getByRole('alert')).toBeInTheDocument()

    await user.keyboard('111{Enter}')

    await waitFor(() => expect(cokeQuantity()).toBe(2))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('the warning clears after a quantity is saved', async () => {
    const user = await openCokeQuantity()
    await user.keyboard('9{Enter}')

    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))
    await user.keyboard('2{Enter}')

    expect(cokeQuantity()).toBe(2)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('the warning clears on Clear Cart', async () => {
    const user = await openCokeQuantity()
    await user.keyboard('9{Enter}')

    await user.click(screen.getByRole('button', { name: 'Clear Cart' }))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('disables the quantity button while the payment modal is open', async () => {
    const user = await openCokeQuantity()
    await user.keyboard('{Enter}')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await screen.findByRole('dialog')

    expect(
      screen.getByRole('button', { name: 'Edit quantity of Coke', hidden: true })
    ).toBeDisabled()
  })
})

describe('PosPage percent discount', () => {
  // ฿19.99 so 12.5% (249.875 satang) exercises percentOf's half-up rounding.
  const odd: ProductRecord = { ...coke, id: 'o', barcode: '444', name: 'Odd', priceCents: 1999 }
  const completedSale: SaleRecord = {
    id: 'sale-1',
    billNumber: 1,
    totalCents: 0,
    status: 'COMPLETED',
    paymentMethod: 'CASH',
    discountCents: 0,
    memberId: null,
    memberDiscountCents: 0,
    cashReceivedCents: null,
    createdAt: '2026-09-03T00:00:00.000Z',
    items: []
  }

  beforeEach(() => {
    useCartStore.setState({ items: [] })
    window.api = {
      dbHealth: vi.fn(),
      heldCarts: fakeHeldCarts(),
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
    await payCashExact(user)

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [{ productId: 'o', productName: 'Odd', unitPriceCents: 1999, quantity: 1, discountCents: 0 }],
      'CASH',
      Money.fromCents(1999).percentOf(12.5).cents,
      null,
      1749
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

    expect(await screen.findByLabelText('Discount (%)')).toHaveValue(12.5)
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
    await payCashExact(user)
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
    billNumber: 1,
    totalCents: 9500,
    status: 'COMPLETED',
    paymentMethod: 'CASH',
    discountCents: 0,
    memberId: 'm-1',
    memberDiscountCents: 500,
    cashReceivedCents: null,
    createdAt: '2026-12-03T00:00:00.000Z',
    items: []
  }

  beforeEach(() => {
    useCartStore.setState({ items: [] })
    window.api = {
      dbHealth: vi.fn(),
      heldCarts: fakeHeldCarts([{ id: somchai.id, name: somchai.name, phone: somchai.phone }]),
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
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...completedSale,
      discountCents: 1000,
      memberDiscountCents: 450,
      totalCents: 8550
    })
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')
    await user.type(screen.getByLabelText('Discount (Baht)'), '10')

    // 5% of (฿100.00 − ฿10.00) = ฿4.50
    expect(screen.getByLabelText('Member discount')).toHaveTextContent('−฿4.50')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿85.50')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await payCashExact(user)

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        {
          productId: 'r',
          productName: 'Rice',
          unitPriceCents: 10000,
          quantity: 1,
          discountCents: 0
        }
      ],
      'CASH',
      1000,
      'm-1',
      8550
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
    await payCashExact(user)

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
    await payCashExact(user)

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

  it('holds the label, member, discount and cart lines', async () => {
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')
    await user.type(screen.getByLabelText('Discount (Baht)'), '10')

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await user.type(await screen.findByLabelText('Label (optional)'), 'Table 4')
    await user.click(screen.getByRole('button', { name: 'Hold' }))

    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())
    expect(window.api.heldCarts.hold).toHaveBeenCalledWith({
      label: 'Table 4',
      memberId: 'm-1',
      discount: { mode: 'BAHT', input: '10' },
      items: [{ productId: 'r', quantity: 1, unitPriceCents: 10000 }]
    })
  })

  it('a failed hold keeps the modal open with the message, and keeps the cart, discount and member', async () => {
    ;(window.api.heldCarts.hold as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("Error invoking remote method 'heldCarts:hold': Error: Disk full")
    )
    const user = await renderWithRice()
    await findMember(user)
    await screen.findByText('Somchai (0812345678)')
    await user.type(screen.getByLabelText('Discount (Baht)'), '10')

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Hold' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Disk full')
    expect(within(dialog).getByRole('button', { name: 'Hold' })).toBeEnabled()
    expect(screen.getByRole('cell', { name: 'Rice' })).toBeInTheDocument()
    expect(screen.getByLabelText('Discount (Baht)')).toHaveValue(10)
    expect(screen.getByText('Somchai (0812345678)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Held Carts (0)', hidden: true })).toBeInTheDocument()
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
    expect(window.api.heldCarts.hold).toHaveBeenCalledWith(
      expect.objectContaining({ memberId: 'm-1' })
    )

    await user.click(screen.getByRole('button', { name: 'Held Carts (1)' }))
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(await screen.findByText('Somchai (0812345678)')).toBeInTheDocument()
    expect(screen.getByLabelText('Member discount')).toHaveTextContent('−฿5.00')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿95.00')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await payCashExact(user)
    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        {
          productId: 'r',
          productName: 'Rice',
          unitPriceCents: 10000,
          quantity: 1,
          discountCents: 0
        }
      ],
      'CASH',
      0,
      'm-1',
      9500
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

describe('PosPage receipt printing', () => {
  const kibble: ProductRecord = {
    ...coke,
    id: 'k',
    barcode: '8850999320014',
    name: 'Kibble'
  }
  const soldSale: SaleRecord = {
    id: 'sale-42',
    billNumber: 42,
    totalCents: 2000,
    status: 'COMPLETED',
    paymentMethod: 'CASH',
    discountCents: 0,
    memberId: null,
    memberDiscountCents: 0,
    cashReceivedCents: 2000,
    createdAt: '2026-12-06T10:00:00.000Z',
    items: []
  }
  let print: ReturnType<typeof vi.fn>
  let complete: ReturnType<typeof vi.fn>
  let getByBarcode: ReturnType<typeof vi.fn>

  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => {}
    const promise = new Promise<T>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }

  beforeEach(() => {
    useCartStore.setState({ items: [] })
    print = vi.fn().mockResolvedValue({ status: 'PRINTED' })
    complete = vi.fn().mockResolvedValue(soldSale)
    getByBarcode = vi.fn((barcode: string) =>
      Promise.resolve(barcode === kibble.barcode ? kibble : null)
    )
    window.api = {
      dbHealth: vi.fn(),
      heldCarts: fakeHeldCarts(),
      products: {
        list: vi.fn().mockResolvedValue([kibble]),
        create: vi.fn(),
        update: vi.fn(),
        getByBarcode
      },
      categories: {
        list: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      },
      sales: { complete },
      receipt: { print }
    } as unknown as Window['api']
  })

  async function sellOne(): Promise<ReturnType<typeof userEvent.setup>> {
    const user = userEvent.setup()
    render(<PosPage />)
    await user.keyboard('8850999320014{Enter}')
    await waitFor(() => expect(useCartStore.getState().items).toHaveLength(1))
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await payCashExact(user)
    await screen.findByRole('status')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    getByBarcode.mockClear()
    return user
  }

  it('shows Print Receipt next to the success message; it prints the sale just made and puts focus back on the scan field', async () => {
    const user = await sellOne()

    expect(screen.getByRole('status')).toHaveTextContent('Sale completed — ฿20.00')
    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))

    expect(print).toHaveBeenCalledWith('sale-42', false)
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it('focus is on the scan field before the print answers', async () => {
    print.mockReturnValue(new Promise(() => {}))
    const user = await sellOne()

    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))

    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it('a scan right after clicking print goes to the product lookup and prints only once', async () => {
    print.mockReturnValue(new Promise(() => {}))
    const user = await sellOne()

    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))
    await user.keyboard('8850999320014{Enter}')

    await waitFor(() => expect(getByBarcode).toHaveBeenCalledWith('8850999320014'))
    await waitFor(() => expect(useCartStore.getState().items).toHaveLength(1))
    expect(print).toHaveBeenCalledTimes(1)
  })

  it('is disabled while printing, and a second click prints nothing more', async () => {
    const pending = deferred<{ status: 'PRINTED' }>()
    print.mockReturnValue(pending.promise)
    const user = await sellOne()

    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))

    expect(screen.getByRole('button', { name: 'Print Receipt' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))
    expect(print).toHaveBeenCalledTimes(1)

    pending.resolve({ status: 'PRINTED' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Print Copy' })).toBeEnabled())
  })

  it('after PRINTED the button becomes Print Copy and prints a copy', async () => {
    const user = await sellOne()

    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))
    await user.click(await screen.findByRole('button', { name: 'Print Copy' }))

    expect(print).toHaveBeenNthCalledWith(2, 'sale-42', true)
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it.each([[{ status: 'CANCELLED' }], [{ status: 'FAILED', message: 'Printer is out of paper' }]])(
    'after %o it stays Print Receipt',
    async (result) => {
      print.mockResolvedValue(result)
      const user = await sellOne()

      await user.click(screen.getByRole('button', { name: 'Print Receipt' }))
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Print Receipt' })).toBeEnabled()
      )
      await user.click(screen.getByRole('button', { name: 'Print Receipt' }))

      expect(print).toHaveBeenNthCalledWith(2, 'sale-42', false)
      expect(screen.queryByRole('button', { name: 'Print Copy' })).not.toBeInTheDocument()
    }
  )

  it('a failed print shows an alert, keeps the success message and never completes the sale again', async () => {
    print.mockResolvedValue({ status: 'FAILED', message: 'Printer is out of paper' })
    const user = await sellOne()

    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not print the receipt: Printer is out of paper'
    )
    expect(screen.getByRole('status')).toHaveTextContent('Sale completed — ฿20.00')
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('a cancelled print dialog shows no error', async () => {
    print.mockResolvedValue({ status: 'CANCELLED' })
    const user = await sellOne()

    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Print Receipt' })).toBeEnabled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('NOT_CONFIGURED shows an alert pointing to the Receipt tab', async () => {
    print.mockResolvedValue({ status: 'NOT_CONFIGURED' })
    const user = await sellOne()

    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Set up the shop name and address in the Receipt tab first'
    )
  })

  it('scanning the next item removes the button and the success message', async () => {
    const user = await sellOne()
    expect(screen.getByRole('button', { name: 'Print Receipt' })).toBeInTheDocument()

    await user.keyboard('8850999320014{Enter}')

    expect(screen.queryByRole('button', { name: 'Print Receipt' })).not.toBeInTheDocument()
    expect(screen.queryByText(/^Sale completed/)).not.toBeInTheDocument()
  })

  it('clicking a product tile removes the button and the success message, but keeps a print error', async () => {
    print.mockResolvedValue({ status: 'FAILED', message: 'Printer is out of paper' })
    const user = await sellOne()
    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))
    await screen.findByRole('alert')

    await user.click(screen.getByRole('button', { name: /^Kibble/ }))

    await waitFor(() => expect(useCartStore.getState().items).toHaveLength(1))
    expect(screen.queryByRole('button', { name: 'Print Receipt' })).not.toBeInTheDocument()
    expect(screen.queryByText(/^Sale completed/)).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Bill #42 — Could not print the receipt: Printer is out of paper'
    )
  })

  it.each([
    [
      { status: 'FAILED', message: 'Printer is out of paper' },
      'Bill #42 — Could not print the receipt: Printer is out of paper'
    ],
    [
      { status: 'NOT_CONFIGURED' },
      'Bill #42 — Set up the shop name and address in the Receipt tab first'
    ]
  ])(
    'a print answering %o after the next bill started still shows its error, without taking focus',
    async (result, message) => {
      const pending = deferred<PrintResult>()
      print.mockReturnValue(pending.promise)
      const user = await sellOne()
      await user.click(screen.getByRole('button', { name: 'Print Receipt' }))
      await user.keyboard('8850999320014{Enter}')
      await waitFor(() => expect(useCartStore.getState().items).toHaveLength(1))
      expect(screen.queryByText(/^Sale completed/)).not.toBeInTheDocument()

      await act(async () => {
        pending.resolve(result as PrintResult)
      })

      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
    }
  )

  it('the next completed sale clears an earlier print error', async () => {
    print.mockResolvedValue({ status: 'FAILED', message: 'Printer is out of paper' })
    const user = await sellOne()
    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))
    await screen.findByRole('alert')
    complete.mockResolvedValue({ ...soldSale, id: 'sale-43', billNumber: 43 })

    await user.keyboard('8850999320014{Enter}')
    await waitFor(() => expect(useCartStore.getState().items).toHaveLength(1))
    expect(screen.getByRole('alert')).toHaveTextContent('Bill #42')
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await payCashExact(user)
    await screen.findByRole('button', { name: 'Print Receipt' })

    expect(screen.queryByText(/Could not print the receipt/)).not.toBeInTheDocument()
  })

  it('the next print click clears an earlier print error', async () => {
    print
      .mockResolvedValueOnce({ status: 'FAILED', message: 'Printer is out of paper' })
      .mockReturnValueOnce(new Promise(() => {}))
    const user = await sellOne()
    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))
    await screen.findByRole('alert')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Print Receipt' })).toBeEnabled())

    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('the next sale starts again at Print Receipt, for the new sale', async () => {
    const user = await sellOne()
    await user.click(screen.getByRole('button', { name: 'Print Receipt' }))
    await screen.findByRole('button', { name: 'Print Copy' })
    complete.mockResolvedValue({ ...soldSale, id: 'sale-43', billNumber: 43 })

    await user.keyboard('8850999320014{Enter}')
    await waitFor(() => expect(useCartStore.getState().items).toHaveLength(1))
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await payCashExact(user)
    await user.click(await screen.findByRole('button', { name: 'Print Receipt' }))

    expect(print).toHaveBeenLastCalledWith('sale-43', false)
  })
})

describe('PosPage line discount', () => {
  const rice: ProductRecord = { ...coke, id: 'r', barcode: '555', name: 'Rice', priceCents: 10000 }
  const byBarcode: Record<string, ProductRecord> = { '111': coke, '555': rice }
  const somchai: MemberRecord = {
    id: 'm-1',
    phone: '0812345678',
    name: 'Somchai',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z'
  }
  const completedSale: SaleRecord = {
    id: 'sale-1',
    billNumber: 1,
    totalCents: 0,
    status: 'COMPLETED',
    paymentMethod: 'QR',
    discountCents: 0,
    memberId: null,
    memberDiscountCents: 0,
    cashReceivedCents: null,
    createdAt: '2026-12-08T00:00:00.000Z',
    items: []
  }

  beforeEach(() => {
    useCartStore.setState({ items: [] })
    window.api = {
      dbHealth: vi.fn(),
      heldCarts: fakeHeldCarts([{ id: somchai.id, name: somchai.name, phone: somchai.phone }]),
      products: {
        list: vi.fn().mockResolvedValue([coke, rice]),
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
      },
      members: {
        findByPhone: vi.fn().mockResolvedValue(somchai),
        create: vi.fn(),
        update: vi.fn(),
        list: vi.fn()
      }
    } as unknown as Window['api']
  })

  async function renderAndScan(...barcodes: string[]): Promise<ReturnType<typeof userEvent.setup>> {
    const user = userEvent.setup()
    render(<PosPage />)
    for (const [index, barcode] of barcodes.entries()) {
      await user.keyboard(`${barcode}{Enter}`)
      await waitFor(() => expect(useCartStore.getState().items).toHaveLength(index + 1))
    }
    return user
  }

  async function setLineDiscount(
    user: ReturnType<typeof userEvent.setup>,
    name: string,
    input: string,
    mode: 'BAHT' | 'PERCENT' = 'BAHT'
  ): Promise<void> {
    await user.click(screen.getByRole('button', { name: `Discount ${name}` }))
    const dialog = await screen.findByRole('dialog', { name: `Item discount — ${name}` })
    if (mode === 'PERCENT') {
      await user.click(within(dialog).getByRole('button', { name: 'Item discount in percent' }))
    }
    const field = within(dialog).getByRole('textbox')
    await user.clear(field)
    await user.type(field, input)
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }

  async function setQuantity(
    user: ReturnType<typeof userEvent.setup>,
    name: string,
    quantity: string
  ): Promise<void> {
    await user.click(screen.getByRole('button', { name: `Edit quantity of ${name}` }))
    await user.keyboard(`${quantity}{Enter}`)
  }

  it('applies a line discount to the subtotal, bill percent and member preview', async () => {
    const user = await renderAndScan('555')
    await user.type(screen.getByLabelText('Member phone'), '081-234-5678{Enter}')
    await screen.findByText('Somchai (0812345678)')
    await user.click(screen.getByRole('button', { name: 'Discount in percent' }))
    await user.type(screen.getByLabelText('Discount (%)'), '10')
    // 10% of ฿100.00, then 5% of ฿90.00
    expect(screen.getByLabelText('Discount amount')).toHaveTextContent('−฿10.00')
    expect(screen.getByLabelText('Member discount')).toHaveTextContent('−฿4.50')

    await setLineDiscount(user, 'Rice', '20')

    // ฿100.00 − ฿20.00 = ฿80.00; 10% = ฿8.00; 5% of ฿72.00 = ฿3.60
    expect(screen.getByText('Discount −฿20.00')).toBeInTheDocument()
    expect(screen.getByLabelText('Subtotal')).toHaveTextContent('฿80.00')
    expect(screen.getByLabelText('Discount amount')).toHaveTextContent('−฿8.00')
    expect(screen.getByLabelText('Member discount')).toHaveTextContent('−฿3.60')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿68.40')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    await user.click(await screen.findByRole('button', { name: 'QR' }))

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        {
          productId: 'r',
          productName: 'Rice',
          unitPriceCents: 10000,
          quantity: 1,
          discountCents: 2000
        }
      ],
      'QR',
      800,
      'm-1',
      null
    )
  })

  it('caps the bill discount at the subtotal after line discounts', async () => {
    const user = await renderAndScan('555')
    await setLineDiscount(user, 'Rice', '20')
    await user.type(screen.getByLabelText('Discount (Baht)'), '90')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Discount cannot exceed the subtotal')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.clear(screen.getByLabelText('Discount (Baht)'))
    await user.type(screen.getByLabelText('Discount (Baht)'), '80')
    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿0.00')
  })

  it('removes a line discount from the dialog', async () => {
    const user = await renderAndScan('111')
    await setLineDiscount(user, 'Coke', '5')
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿15.00')

    await user.click(screen.getByRole('button', { name: 'Discount Coke' }))
    await user.click(await screen.findByRole('button', { name: 'Remove discount' }))

    expect(screen.queryByText(/^Discount −/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿20.00')
    expect(useCartStore.getState().items[0]).not.toHaveProperty('discount')
  })

  it('blocks finishing while a line discount exceeds its line and clears the error once fixed', async () => {
    const user = await renderAndScan('111')
    await setQuantity(user, 'Coke', '3')
    await setLineDiscount(user, 'Coke', '50')
    await setQuantity(user, 'Coke', '1')

    // The ฿50.00 discount is shown as no more than the ฿20.00 line.
    expect(screen.getByText('Discount −฿20.00')).toBeInTheDocument()
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿0.00')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Discount on Coke cannot exceed its line total'
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.keyboard('{F12}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Discount on Coke cannot exceed its line total'
    )

    await setLineDiscount(user, 'Coke', '20')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.keyboard('{F12}')
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('checks the line discount against a quantity typed but not yet saved', async () => {
    const user = await renderAndScan('111')
    await setQuantity(user, 'Coke', '3')
    await setLineDiscount(user, 'Coke', '50')

    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))
    await user.keyboard('1')
    await user.keyboard('{F12}')

    expect(useCartStore.getState().items[0].quantity).toBe(1)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Discount on Coke cannot exceed its line total'
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('ignores F12 while the item discount dialog is open', async () => {
    const user = await renderAndScan('111')
    await user.click(screen.getByRole('button', { name: 'Discount Coke' }))
    await screen.findByRole('dialog')

    await user.keyboard('{F12}')

    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Cash' })).not.toBeInTheDocument()
  })

  it('keeps typed keys in the dialog and returns focus to the scan field when it closes', async () => {
    const user = await renderAndScan('111')
    await user.click(screen.getByRole('button', { name: 'Discount Coke' }))
    const dialog = await screen.findByRole('dialog')

    await user.keyboard('5')
    expect(within(dialog).getByRole('textbox')).toHaveValue('5')
    expect(screen.getByLabelText('Barcode')).toHaveValue('')

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
    expect(screen.queryByText(/^Discount −/)).not.toBeInTheDocument()

    await setLineDiscount(user, 'Coke', '5')
    expect(document.activeElement).toBe(screen.getByLabelText('Barcode'))
  })

  it('holds each line’s discount and restores it on resume', async () => {
    const user = await renderAndScan('111', '555')
    await setLineDiscount(user, 'Coke', '10', 'PERCENT')

    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: 'Hold' }))
    await waitFor(() => expect(screen.getByText('Cart is empty')).toBeInTheDocument())

    const [input] = (window.api.heldCarts.hold as ReturnType<typeof vi.fn>).mock.calls[0] as [
      HoldCartInput
    ]
    expect(input.items).toEqual([
      {
        productId: '1',
        quantity: 1,
        unitPriceCents: 2000,
        discount: { mode: 'PERCENT', input: '10' }
      },
      { productId: 'r', quantity: 1, unitPriceCents: 10000 }
    ])
    expect(input.items[1]).not.toHaveProperty('discount')

    await user.click(screen.getByRole('button', { name: 'Held Carts (1)' }))
    await user.click(await screen.findByRole('button', { name: 'Resume' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    expect(screen.getByText('Discount −฿2.00')).toBeInTheDocument()
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿118.00')
  })

  it('blocks finishing a resumed cart whose price fell below its baht discount', async () => {
    window.api.heldCarts = fakeHeldCarts([], [fakeHeldCart('held-a', 'Table 1', [cokeLine])])
    heldCartsApi().resume.mockResolvedValueOnce({
      status: 'RESUMED',
      items: [
        { ...cokeLine, unitPriceCents: 1000, quantity: 1, discount: { mode: 'BAHT', input: '15' } }
      ],
      discount: { mode: 'BAHT', input: '' },
      member: null,
      changes: [{ type: 'REPRICED', productName: 'Coke', fromCents: 2000, toCents: 1000 }]
    })
    const user = userEvent.setup()
    render(<PosPage />)

    await user.click(await screen.findByRole('button', { name: 'Held Carts (1)' }))
    await user.click(await screen.findByRole('button', { name: 'Resume' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByLabelText('Cart total')).toHaveTextContent('฿0.00')

    await user.click(screen.getByRole('button', { name: 'Finish Sale' }))

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Discount on Coke cannot exceed its line total'
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.api.sales.complete).not.toHaveBeenCalled()
  })
})
