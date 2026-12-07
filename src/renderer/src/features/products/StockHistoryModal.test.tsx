import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import StockHistoryModal from './StockHistoryModal'
import { formatDateTime } from '../../lib/formatDate'
import type { ProductRecord } from '../../../../shared/product'
import type { StockHistoryEntry } from '../../../../shared/stockHistory'

const coke: ProductRecord = {
  id: 'p1',
  barcode: '111',
  name: 'Coke',
  priceCents: 2000,
  stock: 14,
  isActive: true,
  categoryId: null,
  imagePath: null,
  createdAt: '',
  updatedAt: ''
}

function entry(overrides: Partial<StockHistoryEntry>): StockHistoryEntry {
  return {
    id: 'h',
    productId: 'p1',
    type: 'SALE',
    quantity: -1,
    createdAt: '2026-09-03T10:00:00.000Z',
    referenceId: null,
    billNumber: null,
    ...overrides
  }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

let stockHistory: ReturnType<typeof vi.fn>

beforeEach(() => {
  stockHistory = vi.fn().mockResolvedValue([])
  window.api = { products: { stockHistory } } as unknown as Window['api']
})

describe('StockHistoryModal', () => {
  it('titles the dialog with the product name and shows its current stock', async () => {
    render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

    expect(screen.getByRole('dialog', { name: 'Stock History — Coke' })).toBeInTheDocument()
    expect(screen.getByText('Current stock: 14')).toBeInTheDocument()
    await screen.findByText('No stock changes have been recorded yet.')
  })

  it('shows a loading state until the history arrives', async () => {
    const pending = deferred<StockHistoryEntry[]>()
    stockHistory.mockReturnValue(pending.promise)
    render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

    expect(screen.getByText('Loading stock history…')).toBeInTheDocument()
    expect(stockHistory).toHaveBeenCalledWith('p1')

    pending.resolve([])
    await screen.findByText('No stock changes have been recorded yet.')
    expect(screen.queryByText('Loading stock history…')).not.toBeInTheDocument()
  })

  it('lists each entry newest first with type label, signed change and bill number', async () => {
    stockHistory.mockResolvedValue([
      entry({ id: 'h4', type: 'VOID', quantity: 2, billNumber: 41 }),
      entry({ id: 'h3', type: 'SALE', quantity: -5, billNumber: 40 }),
      entry({ id: 'h2', type: 'ADJUST', quantity: -1 }),
      entry({ id: 'h1', type: 'INITIAL', quantity: 20, createdAt: '2026-09-01T08:30:00.000Z' })
    ])
    render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

    await screen.findByRole('cell', { name: 'Initial stock' })
    const rows = screen.getAllByRole('row').slice(1)
    const cellsOf = (row: HTMLElement): string[] =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent ?? '')

    expect(rows).toHaveLength(4)
    expect(cellsOf(rows[0]).slice(1)).toEqual(['Void', '+2', '#41'])
    expect(cellsOf(rows[1]).slice(1)).toEqual(['Sale', '-5', '#40'])
    expect(cellsOf(rows[2]).slice(1)).toEqual(['Adjustment', '-1', '—'])
    expect(cellsOf(rows[3])).toEqual([
      formatDateTime('2026-09-01T08:30:00.000Z'),
      'Initial stock',
      '+20',
      '—'
    ])
  })

  it('labels a repack row as Repack with no bill number', async () => {
    stockHistory.mockResolvedValue([entry({ id: 'h1', type: 'REPACK', quantity: -1 })])
    render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

    const row = (await screen.findByRole('cell', { name: 'Repack' })).closest('tr') as HTMLElement
    expect(
      within(row)
        .getAllByRole('cell')
        .slice(1)
        .map((cell) => cell.textContent)
    ).toEqual(['Repack', '-1', '—'])
  })

  it('shows a user-facing error when loading fails', async () => {
    stockHistory.mockRejectedValue(
      new Error("Error invoking remote method 'products:stockHistory': Error: Database is locked")
    )
    render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Database is locked')
    expect(screen.getByRole('alert')).not.toHaveTextContent('invoking remote method')
    expect(screen.queryByText('Loading stock history…')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  describe('note about changes made before history tracking', () => {
    const note = 'Changes made before history tracking started are not listed.'

    it('shows it with the empty text when a product has stock but no recorded changes', async () => {
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      await screen.findByText('No stock changes have been recorded yet.')
      expect(screen.getByText(note)).toBeInTheDocument()
    })

    it('omits it when a product has no stock and no recorded changes', async () => {
      render(<StockHistoryModal product={{ ...coke, stock: 0 }} onClose={vi.fn()} />)

      await screen.findByText('No stock changes have been recorded yet.')
      expect(screen.queryByText(note)).not.toBeInTheDocument()
    })

    it('shows it under the rows when they do not add up to the current stock', async () => {
      stockHistory.mockResolvedValue([entry({ id: 'h1', type: 'SALE', quantity: -2 })])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      await screen.findByRole('cell', { name: '-2' })
      expect(screen.getByText(note)).toBeInTheDocument()
    })

    it('omits it when the rows add up to the current stock', async () => {
      stockHistory.mockResolvedValue([
        entry({ id: 'h2', type: 'SALE', quantity: -6 }),
        entry({ id: 'h1', type: 'INITIAL', quantity: 20 })
      ])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      await screen.findByRole('cell', { name: '-6' })
      expect(screen.queryByText(note)).not.toBeInTheDocument()
    })

    it('omits it when loading fails', async () => {
      stockHistory.mockRejectedValue(new Error('Database is locked'))
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      await screen.findByRole('alert')
      expect(screen.queryByText(note)).not.toBeInTheDocument()
    })
  })

  it('calls onClose on the Close button, on Escape and on a backdrop click, but not on a click inside', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const { container } = render(<StockHistoryModal product={coke} onClose={onClose} />)
    await screen.findByText('No stock changes have been recorded yet.')

    await user.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.keyboard('{Escape}')
    await user.click(container.querySelector('.modal-backdrop') as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(3)
  })
})
