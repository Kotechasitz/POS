import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import StockHistoryModal from './StockHistoryModal'
import { formatDateTime } from '../../lib/formatDate'
import type { ProductRecord } from '../../../../shared/product'
import type { StockHistoryEntry } from '../../../../shared/stockHistory'
import type { ReceiptDetails } from '../../../../shared/receiving'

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
    receipt: null,
    writeOff: null,
    count: null,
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

  it('labels a receive row as Received', async () => {
    stockHistory.mockResolvedValue([entry({ id: 'h1', type: 'RECEIVE', quantity: 10 })])
    render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

    expect(await screen.findByRole('cell', { name: 'Received' })).toBeInTheDocument()
  })

  describe('write-offs and stock counts', () => {
    function rowOf(label: string): Promise<HTMLElement> {
      return screen
        .findByRole('cell', { name: label })
        .then((cell) => cell.closest('tr') as HTMLElement)
    }

    it('labels a write-off Written off and shows its reason, note, lot and expiry, with no Edit', async () => {
      stockHistory.mockResolvedValue([
        entry({
          id: 'h1',
          type: 'WRITE_OFF',
          quantity: -4,
          writeOff: {
            reason: 'EXPIRED',
            note: 'Found on the back shelf',
            lotNumber: 'L-2311',
            expiryDate: '2026-12-01'
          }
        })
      ])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      const row = await rowOf('Written off')
      expect(
        within(row)
          .getAllByRole('cell')
          .slice(1)
          .map((cell) => cell.textContent)
      ).toEqual(['Written off', '-4', '—'])
      expect(
        screen.getByText(
          'Reason: Expired · Note: Found on the back shelf · Lot number: L-2311 · Expiry date: 2026-12-01'
        )
      ).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument()
    })

    it('shows only the reason for a write-off with no note that was not tied to a lot', async () => {
      stockHistory.mockResolvedValue([
        entry({
          id: 'h1',
          type: 'WRITE_OFF',
          quantity: -1,
          writeOff: { reason: 'DAMAGED', note: null, lotNumber: null, expiryDate: null }
        })
      ])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      await rowOf('Written off')
      expect(screen.getByText('Reason: Damaged')).toBeInTheDocument()
    })

    it('labels a count Stock count and shows what was counted against the system, with no Edit', async () => {
      stockHistory.mockResolvedValue([
        entry({
          id: 'h1',
          type: 'COUNT',
          quantity: -2,
          count: { systemQuantity: 12, countedQuantity: 10 }
        })
      ])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      const row = await rowOf('Stock count')
      expect(within(row).getAllByRole('cell')[2]).toHaveTextContent('-2')
      expect(screen.getByText('Counted 10 · system 12')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument()
    })
  })

  describe('receipt details', () => {
    const receipt: ReceiptDetails = {
      id: 'r1',
      source: 'RECEIVE',
      quantity: 10,
      receivedAt: '2026-12-01T09:00:00.000Z',
      expiryDate: '2027-01-31',
      lotNumber: 'L-1',
      unitCostCents: 1250
    }
    const received = entry({ id: 'h2', type: 'RECEIVE', quantity: 10, receipt })
    const sale = entry({ id: 'h3', type: 'SALE', quantity: -2, billNumber: 7 })
    const detailsText = 'Expiry date: 2027-01-31 · Lot number: L-1 · Unit cost: ฿12.50'
    const editReceived = `Edit receipt details for Received ${formatDateTime(received.createdAt)}`

    let updateDetails: ReturnType<typeof vi.fn>

    beforeEach(() => {
      updateDetails = vi.fn()
      window.api = {
        products: { stockHistory },
        receiving: { updateDetails }
      } as unknown as Window['api']
    })

    it('shows expiry date, lot and unit cost under a row with a receipt, and no Edit on a sale', async () => {
      stockHistory.mockResolvedValue([sale, received])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      expect(await screen.findByText(detailsText)).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: /^Edit/ })).toHaveLength(1)
      expect(screen.getByRole('button', { name: editReceived })).toHaveTextContent('Edit')
      const saleRow = screen.getByRole('cell', { name: '#7' }).closest('tr') as HTMLElement
      expect(within(saleRow).queryByRole('button')).not.toBeInTheDocument()
    })

    it('labels a return row as Returned with its bill, blank details and an Edit button', async () => {
      const returned = entry({
        id: 'h4',
        type: 'RETURN',
        quantity: 1,
        billNumber: 42,
        receipt: {
          ...receipt,
          id: 'r4',
          source: 'RETURN',
          quantity: 1,
          expiryDate: null,
          lotNumber: null,
          unitCostCents: null
        }
      })
      stockHistory.mockResolvedValue([returned])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      const row = (await screen.findByRole('cell', { name: 'Returned' })).closest(
        'tr'
      ) as HTMLElement
      expect(
        within(row)
          .getAllByRole('cell')
          .slice(1)
          .map((cell) => cell.textContent)
      ).toEqual(['Returned', '+1', '#42'])
      expect(screen.getByText('Expiry date: — · Lot number: — · Unit cost: —')).toBeInTheDocument()
      expect(
        screen.getByRole('button', {
          name: `Edit receipt details for Returned ${formatDateTime(returned.createdAt)}`
        })
      ).toBeInTheDocument()
    })

    it('names each Edit button after its own row', async () => {
      const initial = entry({
        id: 'h1',
        type: 'INITIAL',
        quantity: 4,
        createdAt: '2026-08-01T08:15:00.000Z',
        receipt: { ...receipt, id: 'r0', source: 'INITIAL' }
      })
      stockHistory.mockResolvedValue([received, initial])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      expect(await screen.findByRole('button', { name: editReceived })).toBeInTheDocument()
      expect(
        screen.getByRole('button', {
          name: `Edit receipt details for Initial stock ${formatDateTime('2026-08-01T08:15:00.000Z')}`
        })
      ).toBeInTheDocument()
    })

    it('shows a dash for blank details, on an Initial stock row too', async () => {
      stockHistory.mockResolvedValue([
        entry({
          id: 'h1',
          type: 'INITIAL',
          quantity: 14,
          receipt: {
            ...receipt,
            source: 'INITIAL',
            expiryDate: null,
            lotNumber: null,
            unitCostCents: null
          }
        })
      ])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      expect(
        await screen.findByText('Expiry date: — · Lot number: — · Unit cost: —')
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', {
          name: `Edit receipt details for Initial stock ${formatDateTime('2026-09-03T10:00:00.000Z')}`
        })
      ).toBeInTheDocument()
    })

    it('edits the details once, then shows the reloaded values', async () => {
      const user = userEvent.setup()
      const pending = deferred<ReceiptDetails>()
      updateDetails.mockReturnValue(pending.promise)
      stockHistory.mockResolvedValue([received])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      await user.click(await screen.findByRole('button', { name: editReceived }))
      expect(screen.getByLabelText('Expiry date')).toHaveValue('2027-01-31')
      expect(screen.getByLabelText('Lot number')).toHaveValue('L-1')
      expect(screen.getByLabelText('Unit cost (Baht)')).toHaveValue('12.50')

      await user.clear(screen.getByLabelText('Lot number'))
      await user.type(screen.getByLabelText('Lot number'), 'L-2')
      await user.clear(screen.getByLabelText('Unit cost (Baht)'))
      const updated = { ...receipt, lotNumber: 'L-2', unitCostCents: null }
      stockHistory.mockResolvedValue([{ ...received, receipt: updated }])
      await user.dblClick(screen.getByRole('button', { name: 'Save' }))

      expect(updateDetails).toHaveBeenCalledTimes(1)
      expect(updateDetails).toHaveBeenCalledWith('r1', {
        expiryDate: '2027-01-31',
        lotNumber: 'L-2',
        unitCostCents: null
      })
      expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled()

      pending.resolve(updated)
      expect(
        await screen.findByText('Expiry date: 2027-01-31 · Lot number: L-2 · Unit cost: —')
      ).toBeInTheDocument()
      expect(stockHistory).toHaveBeenCalledTimes(2)
      expect(screen.queryByLabelText('Lot number')).not.toBeInTheDocument()
    })

    it('disables Save for an invalid unit cost', async () => {
      const user = userEvent.setup()
      stockHistory.mockResolvedValue([received])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      await user.click(await screen.findByRole('button', { name: editReceived }))
      await user.clear(screen.getByLabelText('Unit cost (Baht)'))
      await user.type(screen.getByLabelText('Unit cost (Baht)'), '1.234{Enter}')

      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
      expect(updateDetails).not.toHaveBeenCalled()
    })

    it('shows a clean error from the main process and keeps the editor open', async () => {
      const user = userEvent.setup()
      updateDetails.mockRejectedValue(
        new Error(
          "Error invoking remote method 'receiving:updateDetails': ReceivingValidationError: The receipt no longer exists"
        )
      )
      stockHistory.mockResolvedValue([received])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      await user.click(await screen.findByRole('button', { name: editReceived }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(/^The receipt no longer exists$/)
      expect(screen.getByLabelText('Lot number')).toHaveValue('L-1')
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
      expect(stockHistory).toHaveBeenCalledTimes(1)
    })

    it('puts the details back on Cancel without saving', async () => {
      const user = userEvent.setup()
      stockHistory.mockResolvedValue([received])
      render(<StockHistoryModal product={coke} onClose={vi.fn()} />)

      await user.click(await screen.findByRole('button', { name: editReceived }))
      await user.type(screen.getByLabelText('Lot number'), 'X')
      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(screen.getByText(detailsText)).toBeInTheDocument()
      expect(updateDetails).not.toHaveBeenCalled()
    })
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
