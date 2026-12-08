import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LowStockCard from './LowStockCard'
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

function itemOf(name: string): HTMLElement {
  return screen.getByText(name).closest('li') as HTMLElement
}

describe('LowStockCard', () => {
  it('shows each row with how many are left and why it is listed', async () => {
    lowStock.mockResolvedValue([
      row({ productId: '1', name: 'Cat Food', stock: 0, daysOfStock: 0 }),
      row({ productId: '2', name: 'Dog Treats', stock: 1, daysOfStock: 0 }),
      row({ productId: '3', name: 'Bird Seed', stock: 4, daysOfStock: 1 }),
      row({ productId: '4', name: 'Cat Litter', stock: 12, daysOfStock: 6 }),
      row({ productId: '5', name: 'Dog Food 1kg', stock: 2, repackFrom: 'Dog 10kg' })
    ])
    render(<LowStockCard />)

    await screen.findByText('Cat Food')
    // Shown in the order given; the main process sorts them.
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toEqual(
      ['Cat Food', 'Dog Treats', 'Bird Seed', 'Cat Litter', 'Dog Food 1kg'].map(itemOf)
    )

    expect(within(itemOf('Cat Food')).getByText('0 left')).toBeInTheDocument()
    expect(within(itemOf('Cat Food')).getByText('Out of stock')).toBeInTheDocument()
    expect(within(itemOf('Dog Treats')).getByText('1 left')).toBeInTheDocument()
    expect(within(itemOf('Dog Treats')).getByText('Less than 1 day')).toBeInTheDocument()
    expect(within(itemOf('Bird Seed')).getByText('~1 day of stock')).toBeInTheDocument()
    expect(within(itemOf('Cat Litter')).getByText('12 left')).toBeInTheDocument()
    expect(within(itemOf('Cat Litter')).getByText('~6 days of stock')).toBeInTheDocument()
    expect(within(itemOf('Dog Food 1kg')).getByText('5 or fewer')).toBeInTheDocument()
    expect(within(itemOf('Dog Food 1kg')).getByText('Repack from Dog 10kg')).toBeInTheDocument()
    expect(screen.getAllByText(/^Repack from/)).toHaveLength(1)
  })

  it('shows Out of stock for a negative stock even without days of stock', async () => {
    lowStock.mockResolvedValue([row({ productId: '1', name: 'Water', stock: -2 })])
    render(<LowStockCard />)

    await screen.findByText('Water')
    expect(within(itemOf('Water')).getByText('-2 left')).toBeInTheDocument()
    expect(within(itemOf('Water')).getByText('Out of stock')).toBeInTheDocument()
    expect(screen.queryByText('5 or fewer')).not.toBeInTheDocument()
  })

  it('loads for the default 7 days and offers the four warning windows', async () => {
    render(<LowStockCard />)

    expect(await screen.findByText('Nothing low on stock')).toBeInTheDocument()
    expect(lowStock).toHaveBeenCalledTimes(1)
    expect(lowStock).toHaveBeenCalledWith(7)
    const select = screen.getByLabelText('Warn within')
    expect(select).toHaveValue('7')
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['3 days', '7 days', '14 days', '30 days'])
  })

  it('reloads for the chosen window and keeps it selected', async () => {
    const user = userEvent.setup()
    lowStock.mockImplementation((days: number) =>
      Promise.resolve(
        days === 30 ? [row({ productId: '1', name: 'Slow Mover', daysOfStock: 25 })] : []
      )
    )
    render(<LowStockCard />)
    await screen.findByText('Nothing low on stock')

    await user.selectOptions(screen.getByLabelText('Warn within'), '30 days')

    expect(await screen.findByText('~25 days of stock')).toBeInTheDocument()
    expect(lowStock).toHaveBeenLastCalledWith(30)
    expect(screen.getByLabelText('Warn within')).toHaveValue('30')
    expect(localStorage.getItem(LOW_STOCK_WINDOW_STORAGE_KEY)).toBe('30')
  })

  it('opens with the window saved on this machine', async () => {
    localStorage.setItem(LOW_STOCK_WINDOW_STORAGE_KEY, '14')
    render(<LowStockCard />)

    await screen.findByText('Nothing low on stock')
    expect(lowStock).toHaveBeenCalledWith(14)
    expect(screen.getByLabelText('Warn within')).toHaveValue('14')
  })

  it('shows Nothing low on stock when no rows come back', async () => {
    render(<LowStockCard />)

    expect(await screen.findByText('Nothing low on stock')).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows a loading row until the rows arrive', async () => {
    let resolve!: (value: LowStockRow[]) => void
    lowStock.mockImplementation(
      () =>
        new Promise<LowStockRow[]>((r) => {
          resolve = r
        })
    )
    render(<LowStockCard />)

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    resolve([row({ productId: '1', name: 'Water', stock: 1 })])

    expect(await screen.findByText('Water')).toBeInTheDocument()
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument()
  })

  it('shows the error with a Retry that reloads, and shows the rows once Retry succeeds', async () => {
    const user = userEvent.setup()
    lowStock
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'dashboard:lowStock': low down")
      )
      .mockResolvedValueOnce([row({ productId: '1', name: 'Water', stock: 1 })])
    render(<LowStockCard />)

    expect(await screen.findByRole('alert')).toHaveTextContent('low down')
    await user.click(screen.getByRole('button', { name: 'Retry Low Stock' }))

    expect(await screen.findByText('Water')).toBeInTheDocument()
    expect(screen.getByText('1 left')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(lowStock).toHaveBeenCalledTimes(2)
  })

  it('when Retry fails again, shows the new error and offers Retry again', async () => {
    const user = userEvent.setup()
    lowStock
      .mockRejectedValueOnce(new Error('first broke'))
      .mockRejectedValueOnce(new Error('second broke'))
    render(<LowStockCard />)

    expect(await screen.findByRole('alert')).toHaveTextContent('first broke')
    await user.click(screen.getByRole('button', { name: 'Retry Low Stock' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('second broke'))
    expect(screen.getByRole('button', { name: 'Retry Low Stock' })).toBeInTheDocument()
    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument()
    expect(lowStock).toHaveBeenCalledTimes(2)
  })
})
