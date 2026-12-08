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
    render(<ExpiringSoonCard onWrittenOff={vi.fn()} />)

    await screen.findByRole('cell', { name: 'Cat Food A 10kg' })
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows.map(cellsOf)).toEqual([
      ['Cat Food A 10kg', 'L-1', '2026-12-01', '2', 'Expired', 'Write off'],
      ['Dog Treats', '—', '2026-12-07', '1', 'Today', 'Write off'],
      ['Cat Litter', 'B7', '2026-12-12', '10', 'in 5 days', 'Write off'],
      ['Bird Seed', '—', '2026-12-08', '1', 'in 1 day', 'Write off']
    ])
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Product',
      'Lot',
      'Expires',
      'Remaining',
      'Status',
      ''
    ])
    expect(screen.getByRole('cell', { name: 'Expired' })).toHaveClass('expiry-status-expired')
    expect(screen.getByRole('cell', { name: 'in 5 days' })).not.toHaveClass('expiry-status-expired')
    expect(screen.getByText(note)).toBeInTheDocument()
  })

  it('loads the default 30-day window on mount', async () => {
    render(<ExpiringSoonCard onWrittenOff={vi.fn()} />)

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(await screen.findByText('Nothing expiring in the next 30 days.')).toBeInTheDocument()
    expect(screen.getByLabelText('Show next')).toHaveValue('30')
    expect(expiring).toHaveBeenCalledTimes(1)
    expect(expiring).toHaveBeenCalledWith(30)
    expect(screen.queryByText(note)).not.toBeInTheDocument()
  })

  it('reloads with a new window and remembers it on this machine', async () => {
    const user = userEvent.setup()
    render(<ExpiringSoonCard onWrittenOff={vi.fn()} />)
    await screen.findByText('Nothing expiring in the next 30 days.')

    await user.selectOptions(screen.getByLabelText('Show next'), '7')

    expect(await screen.findByText('Nothing expiring in the next 7 days.')).toBeInTheDocument()
    expect(expiring).toHaveBeenCalledTimes(2)
    expect(expiring).toHaveBeenLastCalledWith(7)
    expect(localStorage.getItem('pos.expiryWindowDays')).toBe('7')
  })

  it('starts from the remembered window', async () => {
    localStorage.setItem('pos.expiryWindowDays', '14')
    render(<ExpiringSoonCard onWrittenOff={vi.fn()} />)

    expect(await screen.findByText('Nothing expiring in the next 14 days.')).toBeInTheDocument()
    expect(screen.getByLabelText('Show next')).toHaveValue('14')
    expect(expiring).toHaveBeenCalledWith(14)
  })

  it.each(['999', 'abc', '0'])(
    'falls back to 30 days when the remembered value is "%s"',
    async (stored) => {
      localStorage.setItem('pos.expiryWindowDays', stored)
      render(<ExpiringSoonCard onWrittenOff={vi.fn()} />)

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
    render(<ExpiringSoonCard onWrittenOff={vi.fn()} />)

    await user.selectOptions(screen.getByLabelText('Show next'), '7')
    await screen.findByText('Nothing expiring in the next 7 days.')
    resolveFirst([row({ productName: 'Stale Row' })])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(screen.queryByText('Stale Row')).not.toBeInTheDocument()
    expect(screen.getByText('Nothing expiring in the next 7 days.')).toBeInTheDocument()
  })

  describe('Write off', () => {
    const catFoodRow = row({
      receiptId: 'r1',
      productId: 'p-cat',
      productName: 'Cat Food A 1kg',
      lotNumber: 'L-2311',
      expiryDate: '2026-12-01',
      remaining: 4,
      daysLeft: -7
    })
    let create: ReturnType<typeof vi.fn>

    beforeEach(() => {
      create = vi.fn().mockResolvedValue({})
      window.api = {
        receiving: { expiring },
        writeOffs: {
          options: vi.fn().mockResolvedValue({
            productName: 'Cat Food A 1kg',
            stock: 12,
            lots: [
              {
                receiptId: 'r1',
                lotNumber: 'L-2311',
                expiryDate: '2026-12-01',
                receivedAt: '2026-11-20T03:00:00.000Z',
                remaining: 4,
                unitCostCents: 8000
              }
            ]
          }),
          create
        }
      } as unknown as Window['api']
    })

    it("opens on the row's lot, writes it off, then reloads the card and tells the page", async () => {
      const user = userEvent.setup()
      const onWrittenOff = vi.fn()
      expiring.mockResolvedValueOnce([
        catFoodRow,
        row({ receiptId: 'r9', productName: 'Bird Seed' })
      ])
      expiring.mockResolvedValue([row({ receiptId: 'r9', productName: 'Bird Seed' })])
      render(<ExpiringSoonCard onWrittenOff={onWrittenOff} />)

      await user.click(
        await screen.findByRole('button', {
          name: 'Write off Cat Food A 1kg, lot L-2311, expires 2026-12-01'
        })
      )
      const dialog = await screen.findByRole('dialog', {
        name: 'Write off — Cat Food A 1kg (in stock 12)'
      })
      expect(within(dialog).getByLabelText('Lot')).toHaveValue('r1')
      expect(within(dialog).getByLabelText('Quantity')).toHaveValue(4)
      await user.click(within(dialog).getByRole('button', { name: 'Write off' }))

      expect(create).toHaveBeenCalledWith({
        productId: 'p-cat',
        receiptId: 'r1',
        quantity: 4,
        reason: 'EXPIRED',
        note: null
      })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await waitFor(() =>
        expect(screen.queryByRole('cell', { name: 'Cat Food A 1kg' })).not.toBeInTheDocument()
      )
      expect(screen.getByRole('cell', { name: 'Bird Seed' })).toBeInTheDocument()
      expect(expiring).toHaveBeenCalledTimes(2)
      expect(expiring).toHaveBeenLastCalledWith(30)
      expect(onWrittenOff).toHaveBeenCalledTimes(1)
    })

    it('closes on Cancel without reloading', async () => {
      const user = userEvent.setup()
      const onWrittenOff = vi.fn()
      expiring.mockResolvedValue([catFoodRow])
      render(<ExpiringSoonCard onWrittenOff={onWrittenOff} />)

      await user.click(
        await screen.findByRole('button', {
          name: 'Write off Cat Food A 1kg, lot L-2311, expires 2026-12-01'
        })
      )
      await screen.findByRole('dialog')
      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(expiring).toHaveBeenCalledTimes(1)
      expect(onWrittenOff).not.toHaveBeenCalled()
    })

    it('names the button for a row with no lot number', async () => {
      expiring.mockResolvedValue([row({ productName: 'Dog Treats', expiryDate: '2026-12-07' })])
      render(<ExpiringSoonCard onWrittenOff={vi.fn()} />)

      expect(
        await screen.findByRole('button', {
          name: 'Write off Dog Treats, no lot, expires 2026-12-07'
        })
      ).toBeInTheDocument()
    })
  })

  it('shows the error from the main process inside the card', async () => {
    expiring.mockRejectedValue(
      new Error("Error invoking remote method 'receiving:expiring': Error: Database is locked")
    )
    render(<ExpiringSoonCard onWrittenOff={vi.fn()} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Database is locked$/)
    expect(screen.getByRole('heading', { name: 'Expiring soon' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument())
  })
})
