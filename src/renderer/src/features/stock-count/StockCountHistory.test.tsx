import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import StockCountHistory from './StockCountHistory'
import { formatDateTime } from '../../lib/formatDate'
import type { StockCountItemRecord, StockCountSummary } from '../../../../shared/stockCount'

const newest: StockCountSummary = {
  id: 'c-2',
  startedAt: '2026-12-07T07:05:00.000Z',
  createdAt: '2026-12-07T07:40:00.000Z',
  note: 'Cat food shelf',
  productCount: 18,
  shortQuantity: 5,
  overQuantity: 1
}
const older: StockCountSummary = {
  id: 'c-1',
  startedAt: '2026-12-01T02:00:00.000Z',
  createdAt: '2026-12-01T02:30:00.000Z',
  note: null,
  productCount: 3,
  shortQuantity: 1,
  overQuantity: 0
}
const newestItems: StockCountItemRecord[] = [
  {
    productId: 'p-1',
    productName: 'Cat Food A 1kg',
    systemQuantity: 12,
    countedQuantity: 10,
    difference: -2
  },
  {
    productId: 'p-2',
    productName: 'Cat litter 6L',
    systemQuantity: 5,
    countedQuantity: 6,
    difference: 1
  },
  {
    productId: 'p-3',
    productName: 'Dog chew S',
    systemQuantity: 4,
    countedQuantity: 4,
    difference: 0
  }
]

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

let list: ReturnType<typeof vi.fn>
let items: ReturnType<typeof vi.fn>

beforeEach(() => {
  list = vi.fn().mockResolvedValue([newest, older])
  items = vi.fn().mockResolvedValue(newestItems)
  window.api = { stockCount: { list, items } } as unknown as Window['api']
})

function cellsOf(row: HTMLElement): string[] {
  return within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '')
}

function detailsButton(summary: StockCountSummary): HTMLElement {
  return screen.getByRole('button', {
    name: `Details for the count of ${formatDateTime(summary.createdAt)}`
  })
}

describe('StockCountHistory', () => {
  it('lists the saved counts newest first, with products, short, over and note', async () => {
    render(<StockCountHistory reloadKey={0} />)

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    await screen.findByRole('cell', { name: 'Cat food shelf' })
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows.map((row) => cellsOf(row).slice(0, 5))).toEqual([
      [
        formatDateTime(newest.createdAt),
        '18 products',
        'short 5 pcs',
        'over 1 pc',
        'Cat food shelf'
      ],
      [formatDateTime(older.createdAt), '3 products', 'short 1 pc', 'over 0 pcs', '']
    ])
  })

  it('says product for a count of one product', async () => {
    list.mockResolvedValue([{ ...older, productCount: 1 }])
    render(<StockCountHistory reloadKey={0} />)

    expect(await screen.findByRole('cell', { name: '1 product' })).toBeInTheDocument()
  })

  it('shows the items of a count when it is clicked', async () => {
    const user = userEvent.setup()
    render(<StockCountHistory reloadKey={0} />)
    await screen.findByRole('cell', { name: 'Cat food shelf' })

    await user.click(detailsButton(newest))

    const details = await screen.findByRole('region', {
      name: `Count of ${formatDateTime(newest.createdAt)}`
    })
    expect(items).toHaveBeenCalledWith('c-2')
    await within(details).findByRole('cell', { name: 'Cat Food A 1kg' })
    expect(within(details).getAllByRole('row').slice(1).map(cellsOf)).toEqual([
      ['Cat Food A 1kg', '12', '10', '−2'],
      ['Cat litter 6L', '5', '6', '+1'],
      ['Dog chew S', '4', '4', '0']
    ])
  })

  it("never shows an earlier click's slow items under a later count", async () => {
    const user = userEvent.setup()
    const slow = deferred<StockCountItemRecord[]>()
    items.mockImplementation((countId: string) =>
      countId === 'c-2'
        ? slow.promise
        : Promise.resolve([{ ...newestItems[0], productName: 'Bird Seed' }])
    )
    render(<StockCountHistory reloadKey={0} />)
    await screen.findByRole('cell', { name: 'Cat food shelf' })

    await user.click(detailsButton(newest))
    await user.click(detailsButton(older))
    const details = await screen.findByRole('region', {
      name: `Count of ${formatDateTime(older.createdAt)}`
    })
    await within(details).findByRole('cell', { name: 'Bird Seed' })
    slow.resolve(newestItems)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(screen.queryByRole('cell', { name: 'Cat Food A 1kg' })).not.toBeInTheDocument()
  })

  it('loads the list again when reloadKey changes', async () => {
    const { rerender } = render(<StockCountHistory reloadKey={0} />)
    await screen.findByRole('cell', { name: 'Cat food shelf' })
    list.mockResolvedValue([older])

    rerender(<StockCountHistory reloadKey={1} />)

    await screen.findByText('3 products')
    expect(screen.queryByRole('cell', { name: 'Cat food shelf' })).not.toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('says when no count has been saved yet', async () => {
    list.mockResolvedValue([])
    render(<StockCountHistory reloadKey={0} />)

    expect(await screen.findByText('No counts saved yet.')).toBeInTheDocument()
  })

  it('shows a clean error when the list cannot be loaded', async () => {
    list.mockRejectedValue(
      new Error("Error invoking remote method 'stockCount:list': Error: Database is locked")
    )
    render(<StockCountHistory reloadKey={0} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Database is locked$/)
  })

  it('shows a clean error when the items cannot be loaded', async () => {
    const user = userEvent.setup()
    items.mockRejectedValue(
      new Error("Error invoking remote method 'stockCount:items': Error: Database is locked")
    )
    render(<StockCountHistory reloadKey={0} />)
    await screen.findByRole('cell', { name: 'Cat food shelf' })

    await user.click(detailsButton(newest))

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Database is locked$/)
  })
})
