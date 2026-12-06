import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useHeldCarts, describeHeldCartChange } from './useHeldCarts'
import type {
  HeldCartSummary,
  HoldCartInput,
  ResumeHeldCartResult
} from '../../../../shared/heldCart'

const tableFour: HeldCartSummary = {
  id: 'held-1',
  label: 'Table 4',
  itemCount: 2,
  totalCents: 4000,
  heldAt: '2026-12-05T10:00:00.000Z'
}
const untitled: HeldCartSummary = {
  id: 'held-2',
  label: null,
  itemCount: 1,
  totalCents: 2000,
  heldAt: '2026-12-05T10:05:00.000Z'
}
const holdInput: HoldCartInput = {
  label: 'Table 5',
  memberId: null,
  discount: { mode: 'BAHT', input: '' },
  items: [{ productId: '1', quantity: 1, unitPriceCents: 2000 }]
}

function mockApi(list: HeldCartSummary[] = [tableFour, untitled]): Window['api']['heldCarts'] {
  const heldCarts = {
    list: vi.fn().mockResolvedValue(list),
    hold: vi.fn(),
    resume: vi.fn(),
    discard: vi.fn().mockResolvedValue(undefined)
  }
  window.api = { heldCarts } as unknown as Window['api']
  return heldCarts as unknown as Window['api']['heldCarts']
}

async function renderLoaded(): Promise<
  ReturnType<typeof renderHook<ReturnType<typeof useHeldCarts>, unknown>>
> {
  const hook = renderHook(() => useHeldCarts())
  await waitFor(() => expect(hook.result.current.heldCarts).toHaveLength(2))
  return hook
}

describe('useHeldCarts', () => {
  beforeEach(() => {
    mockApi()
  })

  it('loads the held carts on mount', async () => {
    const { result } = await renderLoaded()

    expect(result.current.heldCarts).toEqual([tableFour, untitled])
    expect(result.current.loadError).toBeNull()
  })

  it('sets loadError when the list cannot be loaded', async () => {
    const api = mockApi()
    ;(api.list as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'heldCarts:list': Error: Database is locked")
    )

    const { result } = renderHook(() => useHeldCarts())

    await waitFor(() => expect(result.current.loadError).toBe('Database is locked'))
    expect(result.current.heldCarts).toEqual([])
  })

  it('reload clears an earlier load error', async () => {
    const api = mockApi()
    ;(api.list as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('Database is locked'))
    const { result } = renderHook(() => useHeldCarts())
    await waitFor(() => expect(result.current.loadError).toBe('Database is locked'))

    await act(async () => {
      await result.current.reload()
    })

    expect(result.current.loadError).toBeNull()
    expect(result.current.heldCarts).toHaveLength(2)
  })

  it('hold adds the returned summary without listing again', async () => {
    const api = mockApi()
    const created: HeldCartSummary = { ...untitled, id: 'held-3', label: 'Table 5' }
    ;(api.hold as ReturnType<typeof vi.fn>).mockResolvedValue(created)
    const { result } = await renderLoaded()

    await act(async () => {
      await result.current.hold(holdInput)
    })

    expect(api.hold).toHaveBeenCalledWith(holdInput)
    expect(result.current.heldCarts).toEqual([tableFour, untitled, created])
    expect(api.list).toHaveBeenCalledTimes(1)
  })

  it('a rejected hold rejects and leaves the list unchanged', async () => {
    const api = mockApi()
    ;(api.hold as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Disk full'))
    const { result } = await renderLoaded()

    await act(async () => {
      await expect(result.current.hold(holdInput)).rejects.toThrow('Disk full')
    })

    expect(result.current.heldCarts).toEqual([tableFour, untitled])
  })

  it('resume removes the cart when it was resumed', async () => {
    const api = mockApi()
    const resumed: ResumeHeldCartResult = {
      status: 'RESUMED',
      items: [],
      discount: { mode: 'BAHT', input: '' },
      member: null,
      changes: []
    }
    ;(api.resume as ReturnType<typeof vi.fn>).mockResolvedValue(resumed)
    const { result } = await renderLoaded()

    let returned: ResumeHeldCartResult | undefined
    await act(async () => {
      returned = await result.current.resume('held-1')
    })

    expect(returned).toEqual(resumed)
    expect(result.current.heldCarts).toEqual([untitled])
  })

  it('resume keeps the cart when nothing in it is sellable', async () => {
    const api = mockApi()
    ;(api.resume as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: 'NOTHING_SELLABLE',
      changes: []
    })
    const { result } = await renderLoaded()

    await act(async () => {
      await result.current.resume('held-1')
    })

    expect(result.current.heldCarts).toEqual([tableFour, untitled])
  })

  it('a rejected resume rejects and leaves the list unchanged', async () => {
    const api = mockApi()
    ;(api.resume as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('This held cart no longer exists')
    )
    const { result } = await renderLoaded()

    await act(async () => {
      await expect(result.current.resume('held-1')).rejects.toThrow(
        'This held cart no longer exists'
      )
    })

    expect(result.current.heldCarts).toEqual([tableFour, untitled])
  })

  it('discard removes only that cart', async () => {
    const api = mockApi()
    const { result } = await renderLoaded()

    await act(async () => {
      await result.current.discard('held-1')
    })

    expect(api.discard).toHaveBeenCalledWith('held-1')
    expect(result.current.heldCarts).toEqual([untitled])
  })
})

describe('describeHeldCartChange', () => {
  it('describes an inactive product', () => {
    expect(
      describeHeldCartChange({ type: 'REMOVED', productName: 'Coke', reason: 'INACTIVE' })
    ).toBe('Coke removed — no longer for sale')
  })

  it('describes an out-of-stock product', () => {
    expect(
      describeHeldCartChange({ type: 'REMOVED', productName: 'Coke', reason: 'OUT_OF_STOCK' })
    ).toBe('Coke removed — out of stock')
  })

  it('describes a product that no longer exists', () => {
    expect(
      describeHeldCartChange({
        type: 'REMOVED',
        productName: 'Unknown product',
        reason: 'MISSING'
      })
    ).toBe('A product removed — it no longer exists')
  })

  it('describes a reduced quantity', () => {
    expect(describeHeldCartChange({ type: 'REDUCED', productName: 'Coke', from: 3, to: 2 })).toBe(
      'Coke quantity reduced from 3 to 2'
    )
  })

  it('describes a price change', () => {
    expect(
      describeHeldCartChange({
        type: 'REPRICED',
        productName: 'Coke',
        fromCents: 2000,
        toCents: 2500
      })
    ).toBe('Coke price changed from ฿20.00 to ฿25.00')
  })
})
