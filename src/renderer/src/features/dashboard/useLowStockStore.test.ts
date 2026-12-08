import { describe, it, expect, vi, beforeEach } from 'vitest'
import { LOW_STOCK_WINDOW_STORAGE_KEY, useLowStockStore } from './useLowStockStore'
import type { LowStockRow } from '../../../../shared/dashboard'

function row(overrides: Partial<LowStockRow>): LowStockRow {
  return {
    productId: 'p',
    name: 'Product',
    stock: 3,
    daysOfStock: null,
    repackFrom: null,
    ...overrides
  }
}

let lowStock: ReturnType<typeof vi.fn>

beforeEach(() => {
  useLowStockStore.setState(useLowStockStore.getInitialState(), true)
  localStorage.clear()
  lowStock = vi.fn().mockResolvedValue([])
  window.api = { dashboard: { lowStock } } as unknown as Window['api']
})

describe('useLowStockStore', () => {
  it('starts loading with no rows, no error and the default 7-day window', () => {
    const state = useLowStockStore.getState()
    expect(state.loading).toBe(true)
    expect(state.rows).toEqual([])
    expect(state.error).toBeNull()
    expect(state.warnDays).toBe(7)
  })

  it('asks for 7 days when nothing is stored', async () => {
    const rows = [row({ productId: '1', name: 'Water' })]
    lowStock.mockResolvedValue(rows)

    await useLowStockStore.getState().reload()

    expect(lowStock).toHaveBeenCalledWith(7)
    expect(useLowStockStore.getState()).toMatchObject({ rows, loading: false, error: null })
  })

  it('asks for 7 days when the stored window is not one of the choices', async () => {
    localStorage.setItem(LOW_STOCK_WINDOW_STORAGE_KEY, '99')

    await useLowStockStore.getState().reload()

    expect(lowStock).toHaveBeenCalledWith(7)
    expect(useLowStockStore.getState().warnDays).toBe(7)
  })

  it('uses a stored window that is one of the choices', async () => {
    localStorage.setItem(LOW_STOCK_WINDOW_STORAGE_KEY, '30')

    await useLowStockStore.getState().reload()

    expect(lowStock).toHaveBeenCalledWith(30)
    expect(useLowStockStore.getState().warnDays).toBe(30)
  })

  it('setWarnDays stores the window and reloads with it', async () => {
    const rows = [row({ productId: '2', name: 'Dog Food', daysOfStock: 10 })]
    lowStock.mockResolvedValue(rows)

    useLowStockStore.getState().setWarnDays(14)

    expect(localStorage.getItem(LOW_STOCK_WINDOW_STORAGE_KEY)).toBe('14')
    expect(useLowStockStore.getState().warnDays).toBe(14)
    expect(lowStock).toHaveBeenCalledWith(14)
    await vi.waitFor(() => expect(useLowStockStore.getState().rows).toEqual(rows))
  })

  it('keeps the rows of the latest reload when an earlier one answers later', async () => {
    const resolvers: ((value: LowStockRow[]) => void)[] = []
    lowStock.mockImplementation(
      () =>
        new Promise<LowStockRow[]>((resolve) => {
          resolvers.push(resolve)
        })
    )
    const first = useLowStockStore.getState().reload()
    const second = useLowStockStore.getState().reload()
    const newer = [row({ productId: 'new', name: 'Newer' })]
    const older = [row({ productId: 'old', name: 'Older' })]

    resolvers[1](newer)
    await second
    resolvers[0](older)
    await first

    expect(useLowStockStore.getState()).toMatchObject({ rows: newer, loading: false, error: null })
  })

  it('a late failure of an earlier reload does not show an error over the latest rows', async () => {
    const rejecters: ((reason: Error) => void)[] = []
    const newer = [row({ productId: 'new', name: 'Newer' })]
    lowStock
      .mockImplementationOnce(
        () =>
          new Promise<LowStockRow[]>((_resolve, reject) => {
            rejecters.push(reject)
          })
      )
      .mockResolvedValueOnce(newer)
    const first = useLowStockStore.getState().reload()
    await useLowStockStore.getState().reload()

    rejecters[0](new Error('late'))
    await first

    expect(useLowStockStore.getState()).toMatchObject({ rows: newer, loading: false, error: null })
  })

  it('resolves with a clean error message when the load fails', async () => {
    lowStock.mockRejectedValue(
      new Error("Error invoking remote method 'dashboard:lowStock': Error: low broke")
    )

    await expect(useLowStockStore.getState().reload()).resolves.toBeUndefined()

    expect(useLowStockStore.getState()).toMatchObject({ loading: false, error: 'low broke' })
  })

  it('resolves with an error when the dashboard API is missing', async () => {
    window.api = {} as unknown as Window['api']

    await expect(useLowStockStore.getState().reload()).resolves.toBeUndefined()

    expect(useLowStockStore.getState().loading).toBe(false)
    expect(useLowStockStore.getState().error).not.toBeNull()
  })

  it('clears the error once a later reload succeeds', async () => {
    const rows = [row({ productId: '1', name: 'Water' })]
    lowStock.mockRejectedValueOnce(new Error('low broke')).mockResolvedValueOnce(rows)

    await useLowStockStore.getState().reload()
    expect(useLowStockStore.getState().error).toBe('low broke')
    await useLowStockStore.getState().reload()

    expect(useLowStockStore.getState()).toMatchObject({ rows, loading: false, error: null })
  })

  it('shows loading again while a reload is in flight', async () => {
    await useLowStockStore.getState().reload()
    expect(useLowStockStore.getState().loading).toBe(false)
    let resolve!: (value: LowStockRow[]) => void
    lowStock.mockImplementation(
      () =>
        new Promise<LowStockRow[]>((r) => {
          resolve = r
        })
    )

    const pending = useLowStockStore.getState().reload()
    expect(useLowStockStore.getState().loading).toBe(true)
    resolve([])
    await pending

    expect(useLowStockStore.getState().loading).toBe(false)
  })
})
