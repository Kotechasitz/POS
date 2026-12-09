import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useCompleteSale } from './useCompleteSale'
import { useCartStore } from './cartStore'
import type { SaleRecord } from '../../../../shared/sale'

const coke = {
  productId: '1',
  barcode: '111',
  name: 'Coke',
  unitPriceCents: 2000,
  stock: 5,
  quantity: 2
}

describe('useCompleteSale', () => {
  beforeEach(() => {
    useCartStore.setState({ items: [] })
    window.api = {
      dbHealth: vi.fn(),
      products: { list: vi.fn(), create: vi.fn(), update: vi.fn(), getByBarcode: vi.fn() },
      sales: { complete: vi.fn() }
    } as unknown as Window['api']
  })

  it('maps the cart to sale lines, completes the sale, and clears the cart', async () => {
    useCartStore.setState({ items: [coke] })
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

    const { result } = renderHook(() => useCompleteSale())

    let returned: SaleRecord | null = null
    await act(async () => {
      returned = await result.current.completeSale('CASH', 0)
    })

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        { productId: '1', productName: 'Coke', unitPriceCents: 2000, quantity: 2, discountCents: 0 }
      ],
      'CASH',
      0,
      null,
      null
    )
    expect(returned).toEqual(sale)
    expect(useCartStore.getState().items).toHaveLength(0)
    expect(result.current.error).toBeNull()
  })

  it('sends a nonzero discount through to window.api.sales.complete', async () => {
    useCartStore.setState({ items: [coke] })
    const sale: SaleRecord = {
      id: 'sale-1',
      billNumber: 1,
      totalCents: 3500,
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

    const { result } = renderHook(() => useCompleteSale())

    await act(async () => {
      await result.current.completeSale('CASH', 500)
    })

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        { productId: '1', productName: 'Coke', unitPriceCents: 2000, quantity: 2, discountCents: 0 }
      ],
      'CASH',
      500,
      null,
      null
    )
  })

  it('sends each line’s discount in satang, clamped to the line', async () => {
    const water = { ...coke, productId: '2', barcode: '222', name: 'Water', unitPriceCents: 1000 }
    useCartStore.setState({
      items: [
        { ...coke, discount: { mode: 'PERCENT', input: '10' } },
        { ...water, quantity: 1, discount: { mode: 'BAHT', input: '50' } }
      ]
    })
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(null)

    const { result } = renderHook(() => useCompleteSale())

    await act(async () => {
      await result.current.completeSale('QR', 0)
    })

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        {
          productId: '1',
          productName: 'Coke',
          unitPriceCents: 2000,
          quantity: 2,
          discountCents: 400
        },
        {
          productId: '2',
          productName: 'Water',
          unitPriceCents: 1000,
          quantity: 1,
          discountCents: 1000
        }
      ],
      'QR',
      0,
      null,
      null
    )
  })

  it('sends the member id through to window.api.sales.complete', async () => {
    useCartStore.setState({ items: [coke] })
    const sale: SaleRecord = {
      id: 'sale-1',
      billNumber: 1,
      totalCents: 3800,
      status: 'COMPLETED',
      paymentMethod: 'QR',
      discountCents: 0,
      memberId: 'm-1',
      memberDiscountCents: 200,
      cashReceivedCents: null,
      createdAt: '2026-09-03T00:00:00.000Z',
      items: []
    }
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(sale)

    const { result } = renderHook(() => useCompleteSale())

    await act(async () => {
      await result.current.completeSale('QR', 0, 'm-1')
    })

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        { productId: '1', productName: 'Coke', unitPriceCents: 2000, quantity: 2, discountCents: 0 }
      ],
      'QR',
      0,
      'm-1',
      null
    )
  })

  it('sends the cash received through to window.api.sales.complete', async () => {
    useCartStore.setState({ items: [coke] })
    const sale: SaleRecord = {
      id: 'sale-1',
      billNumber: 1,
      totalCents: 4000,
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      discountCents: 0,
      memberId: null,
      memberDiscountCents: 0,
      cashReceivedCents: 10000,
      createdAt: '2026-09-03T00:00:00.000Z',
      items: []
    }
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockResolvedValue(sale)

    const { result } = renderHook(() => useCompleteSale())

    let returned: SaleRecord | null = null
    await act(async () => {
      returned = await result.current.completeSale('CASH', 0, null, 10000)
    })

    expect(window.api.sales.complete).toHaveBeenCalledWith(
      [
        { productId: '1', productName: 'Coke', unitPriceCents: 2000, quantity: 2, discountCents: 0 }
      ],
      'CASH',
      0,
      null,
      10000
    )
    expect(returned).toEqual(sale)
  })

  it('does nothing and returns null when the cart is empty', async () => {
    const { result } = renderHook(() => useCompleteSale())

    let returned: SaleRecord | null = null
    await act(async () => {
      returned = await result.current.completeSale('CASH', 0)
    })

    expect(returned).toBeNull()
    expect(window.api.sales.complete).not.toHaveBeenCalled()
  })

  it('surfaces a clean error message and keeps the cart when the sale is rejected', async () => {
    useCartStore.setState({ items: [coke] })
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        'Error invoking remote method \'sales:complete\': InsufficientStockError: Not enough stock for "Coke": 1 available, 2 requested'
      )
    )

    const { result } = renderHook(() => useCompleteSale())

    await act(async () => {
      await result.current.completeSale('CASH', 0)
    })

    await waitFor(() =>
      expect(result.current.error).toBe('Not enough stock for "Coke": 1 available, 2 requested')
    )
    expect(useCartStore.getState().items).toHaveLength(1)
  })

  it('sets completing to true while the call is in flight', async () => {
    useCartStore.setState({ items: [coke] })
    let resolveCall: (value: SaleRecord) => void = () => {}
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((resolve) => {
        resolveCall = resolve
      })
    )

    const { result } = renderHook(() => useCompleteSale())

    let callPromise!: Promise<SaleRecord | null>
    act(() => {
      callPromise = result.current.completeSale('CASH', 0)
    })

    await waitFor(() => expect(result.current.completing).toBe(true))

    resolveCall({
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
    })
    await act(async () => {
      await callPromise
    })

    expect(result.current.completing).toBe(false)
  })

  it('clears the error via clearError', async () => {
    useCartStore.setState({ items: [coke] })
    ;(window.api.sales.complete as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        'Error invoking remote method \'sales:complete\': InsufficientStockError: Not enough stock for "Coke": 1 available, 2 requested'
      )
    )

    const { result } = renderHook(() => useCompleteSale())

    await act(async () => {
      await result.current.completeSale('CASH', 0)
    })

    await waitFor(() => expect(result.current.error).not.toBeNull())

    act(() => {
      result.current.clearError()
    })

    expect(result.current.error).toBeNull()
  })
})
