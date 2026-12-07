import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ExpiringSoonCard from './ExpiringSoonCard'
import type { ExpiringStockRow } from '../../../../shared/receiving'

function row(overrides: Partial<ExpiringStockRow>): ExpiringStockRow {
  return {
    receiptId: 'r',
    productId: 'p',
    productName: 'Product',
    lotNumber: null,
    expiryDate: '2026-12-07',
    remaining: 1,
    daysLeft: 0,
    ...overrides
  }
}

const note = 'Remaining is estimated, assuming older stock sells first.'

let expiring: ReturnType<typeof vi.fn>

beforeEach(() => {
  localStorage.clear()
  expiring = vi.fn().mockResolvedValue([])
  window.api = { receiving: { expiring } } as unknown as Window['api']
})

function cellsOf(rowElement: HTMLElement): string[] {
  return within(rowElement)
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '')
}

describe('ExpiringSoonCard', () => {
  it('lists the rows in the order given, with lot, date, remaining and status', async () => {
    expiring.mockResolvedValue([
      row({
        receiptId: 'r1',
        productName: 'Cat Food A 10kg',
        lotNumber: 'L-1',
        expiryDate: '2026-12-01',
        remaining: 2,
        daysLeft: -6
      }),
      row({ receiptId: 'r2', productName: 'Dog Treats', expiryDate: '2026-12-07', daysLeft: 0 }),
      row({
        receiptId: 'r3',
        productName: 'Cat Litter',
        lotNumber: 'B7',
        expiryDate: '2026-12-12',
        remaining: 10,
        daysLeft: 5
      }),
      row({ receiptId: 'r4', productName: 'Bird Seed', expiryDate: '2026-12-08', daysLeft: 1 })
    ])
    render(<ExpiringSoonCard />)

    await screen.findByRole('cell', { name: 'Cat Food A 10kg' })
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows.map(cellsOf)).toEqual([
      ['Cat Food A 10kg', 'L-1', '2026-12-01', '2', 'Expired'],
      ['Dog Treats', '—', '2026-12-07', '1', 'Today'],
      ['Cat Litter', 'B7', '2026-12-12', '10', 'in 5 days'],
      ['Bird Seed', '—', '2026-12-08', '1', 'in 1 day']
    ])
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Product',
      'Lot',
      'Expires',
      'Remaining',
      'Status'
    ])
    expect(screen.getByRole('cell', { name: 'Expired' })).toHaveClass('expiry-status-expired')
    expect(screen.getByRole('cell', { name: 'in 5 days' })).not.toHaveClass('expiry-status-expired')
    expect(screen.getByText(note)).toBeInTheDocument()
  })

  it('loads the default 30-day window on mount', async () => {
    render(<ExpiringSoonCard />)

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(await screen.findByText('Nothing expiring in the next 30 days.')).toBeInTheDocument()
    expect(screen.getByLabelText('Show next')).toHaveValue('30')
    expect(expiring).toHaveBeenCalledTimes(1)
    expect(expiring).toHaveBeenCalledWith(30)
    expect(screen.queryByText(note)).not.toBeInTheDocument()
  })

  it('reloads with a new window and remembers it on this machine', async () => {
    const user = userEvent.setup()
    render(<ExpiringSoonCard />)
    await screen.findByText('Nothing expiring in the next 30 days.')

    await user.selectOptions(screen.getByLabelText('Show next'), '7')

    expect(await screen.findByText('Nothing expiring in the next 7 days.')).toBeInTheDocument()
    expect(expiring).toHaveBeenCalledTimes(2)
    expect(expiring).toHaveBeenLastCalledWith(7)
    expect(localStorage.getItem('pos.expiryWindowDays')).toBe('7')
  })

  it('starts from the remembered window', async () => {
    localStorage.setItem('pos.expiryWindowDays', '14')
    render(<ExpiringSoonCard />)

    expect(await screen.findByText('Nothing expiring in the next 14 days.')).toBeInTheDocument()
    expect(screen.getByLabelText('Show next')).toHaveValue('14')
    expect(expiring).toHaveBeenCalledWith(14)
  })

  it.each(['999', 'abc', '0'])(
    'falls back to 30 days when the remembered value is "%s"',
    async (stored) => {
      localStorage.setItem('pos.expiryWindowDays', stored)
      render(<ExpiringSoonCard />)

      expect(await screen.findByText('Nothing expiring in the next 30 days.')).toBeInTheDocument()
      expect(expiring).toHaveBeenCalledWith(30)
    }
  )

  it('never shows an older window’s rows under a newer window', async () => {
    const user = userEvent.setup()
    let resolveFirst: (rows: ExpiringStockRow[]) => void = () => {}
    expiring.mockImplementation((days: number) =>
      days === 30
        ? new Promise<ExpiringStockRow[]>((resolve) => {
            resolveFirst = resolve
          })
        : Promise.resolve([])
    )
    render(<ExpiringSoonCard />)

    await user.selectOptions(screen.getByLabelText('Show next'), '7')
    await screen.findByText('Nothing expiring in the next 7 days.')
    resolveFirst([row({ productName: 'Stale Row' })])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(screen.queryByText('Stale Row')).not.toBeInTheDocument()
    expect(screen.getByText('Nothing expiring in the next 7 days.')).toBeInTheDocument()
  })

  it('shows the error from the main process inside the card', async () => {
    expiring.mockRejectedValue(
      new Error("Error invoking remote method 'receiving:expiring': Error: Database is locked")
    )
    render(<ExpiringSoonCard />)

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Database is locked$/)
    expect(screen.getByRole('heading', { name: 'Expiring soon' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument())
  })
})
