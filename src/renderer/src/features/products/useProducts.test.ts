import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useProducts } from './useProducts'
import type { ProductRecord } from '../../../../shared/product'

const sampleProduct: ProductRecord = {
  id: '1',
  barcode: '123',
  name: 'Water',
  priceCents: 1000,
  stock: 5,
  isActive: true,
  categoryId: null,
  imagePath: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

describe('useProducts', () => {
  beforeEach(() => {
    window.api = {
      dbHealth: vi.fn(),
      products: {
        list: vi.fn().mockResolvedValue([sampleProduct]),
        create: vi.fn(),
        update: vi.fn()
      }
    } as unknown as Window['api']
  })

  it('loads products on mount', async () => {
    const { result } = renderHook(() => useProducts())

    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.products).toEqual([sampleProduct])
    expect(window.api.products.list).toHaveBeenCalledWith(undefined)
  })

  it('re-fetches with the query when setQuery is called', async () => {
    const { result } = renderHook(() => useProducts())
    await waitFor(() => expect(result.current.loading).toBe(false))

    act(() => {
      result.current.setQuery('water')
    })

    await waitFor(() => expect(window.api.products.list).toHaveBeenLastCalledWith('water'))
  })

  it('surfaces an error message when the list call rejects', async () => {
    ;(window.api.products.list as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('boom'))
    const { result } = renderHook(() => useProducts())

    await waitFor(() => expect(result.current.error).toBe('boom'))
  })

  it('createProduct calls the API and reloads the list', async () => {
    const { result } = renderHook(() => useProducts())
    await waitFor(() => expect(result.current.loading).toBe(false))
    ;(window.api.products.create as ReturnType<typeof vi.fn>).mockResolvedValue(sampleProduct)

    await act(async () => {
      await result.current.createProduct({
        barcode: '123',
        name: 'Water',
        priceCents: 1000,
        stock: 5
      })
    })

    expect(window.api.products.create).toHaveBeenCalledWith({
      barcode: '123',
      name: 'Water',
      priceCents: 1000,
      stock: 5
    })
    expect(window.api.products.list).toHaveBeenCalledTimes(2)
  })

  it('refresh reloads the list with the current query and shows the new rows', async () => {
    const { result } = renderHook(() => useProducts())
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => {
      result.current.setQuery('wat')
    })
    await waitFor(() => expect(window.api.products.list).toHaveBeenLastCalledWith('wat'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    const updated = { ...sampleProduct, stock: 2 }
    ;(window.api.products.list as ReturnType<typeof vi.fn>).mockResolvedValue([updated])

    await act(async () => {
      await result.current.refresh()
    })

    expect(window.api.products.list).toHaveBeenCalledTimes(3)
    expect(window.api.products.list).toHaveBeenLastCalledWith('wat')
    expect(result.current.products).toEqual([updated])
  })

  describe('receive', () => {
    const input = {
      productId: '1',
      quantity: 10,
      expiryDate: '2027-01-31',
      lotNumber: 'L-1',
      unitCostCents: 1250
    }

    it('calls the API, reloads with the current query and shows the new stock', async () => {
      const received = { ...sampleProduct, stock: 15 }
      const receiveApi = vi.fn().mockResolvedValue(received)
      window.api.receiving = { receive: receiveApi } as unknown as Window['api']['receiving']
      const { result } = renderHook(() => useProducts())
      await waitFor(() => expect(result.current.loading).toBe(false))
      act(() => {
        result.current.setQuery('wat')
      })
      await waitFor(() => expect(window.api.products.list).toHaveBeenLastCalledWith('wat'))
      await waitFor(() => expect(result.current.loading).toBe(false))
      ;(window.api.products.list as ReturnType<typeof vi.fn>).mockResolvedValue([received])

      let returned: unknown
      await act(async () => {
        returned = await result.current.receive(input)
      })

      expect(receiveApi).toHaveBeenCalledWith(input)
      expect(returned).toEqual(received)
      expect(window.api.products.list).toHaveBeenCalledTimes(3)
      expect(window.api.products.list).toHaveBeenLastCalledWith('wat')
      expect(result.current.products).toEqual([received])
    })

    it('rethrows a clean message and does not reload when the API rejects', async () => {
      window.api.receiving = {
        receive: vi
          .fn()
          .mockRejectedValue(
            new Error(
              "Error invoking remote method 'receiving:receive': ReceivingValidationError: Promo: Cat Food is inactive and cannot be received"
            )
          )
      } as unknown as Window['api']['receiving']
      const { result } = renderHook(() => useProducts())
      await waitFor(() => expect(result.current.loading).toBe(false))

      await act(async () => {
        await expect(result.current.receive(input)).rejects.toThrow(
          /^Promo: Cat Food is inactive and cannot be received$/
        )
      })
      expect(window.api.products.list).toHaveBeenCalledTimes(1)
    })
  })

  describe('repack', () => {
    const input = {
      bulkProductId: '1',
      unitProductId: '2',
      unitsPerBulk: 10,
      bulkQuantity: 1,
      unitQuantity: 10
    }

    it('calls the API, reloads with the current query and shows the new stock', async () => {
      const repacked = { ...sampleProduct, stock: 4 }
      const repackApi = vi.fn().mockResolvedValue({ bulk: repacked, unit: sampleProduct })
      window.api.products.repack = repackApi
      const { result } = renderHook(() => useProducts())
      await waitFor(() => expect(result.current.loading).toBe(false))
      act(() => {
        result.current.setQuery('wat')
      })
      await waitFor(() => expect(window.api.products.list).toHaveBeenLastCalledWith('wat'))
      await waitFor(() => expect(result.current.loading).toBe(false))
      ;(window.api.products.list as ReturnType<typeof vi.fn>).mockResolvedValue([repacked])

      let returned: unknown
      await act(async () => {
        returned = await result.current.repack(input)
      })

      expect(repackApi).toHaveBeenCalledWith(input)
      expect(returned).toEqual({ bulk: repacked, unit: sampleProduct })
      expect(window.api.products.list).toHaveBeenCalledTimes(3)
      expect(window.api.products.list).toHaveBeenLastCalledWith('wat')
      expect(result.current.products).toEqual([repacked])
    })

    it('rethrows a clean message and does not reload when the API rejects', async () => {
      window.api.products.repack = vi
        .fn()
        .mockRejectedValue(
          new Error(
            "Error invoking remote method 'products:repack': RepackValidationError: Bags opened must be a whole number of 1 or more, got 0"
          )
        )
      const { result } = renderHook(() => useProducts())
      await waitFor(() => expect(result.current.loading).toBe(false))

      await act(async () => {
        await expect(result.current.repack(input)).rejects.toThrow(
          /^Bags opened must be a whole number of 1 or more, got 0$/
        )
      })
      expect(window.api.products.list).toHaveBeenCalledTimes(1)
    })
  })
})
