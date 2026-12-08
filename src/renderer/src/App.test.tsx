import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'

describe('App', () => {
  beforeEach(() => {
    window.api = {
      dbHealth: vi.fn(),
      products: {
        list: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn(),
        getByBarcode: vi.fn()
      },
      sales: {
        complete: vi.fn()
      },
      heldCarts: {
        list: vi.fn().mockResolvedValue([]),
        heldQuantities: vi.fn().mockResolvedValue({})
      },
      categories: {
        list: vi.fn().mockResolvedValue([])
      },
      stockCount: {
        list: vi.fn().mockResolvedValue([]),
        currentStock: vi.fn()
      },
      dashboard: {
        stats: vi.fn().mockResolvedValue({
          current: { salesCents: 0, orderCount: 0, unitsSold: 0, avgOrderValueCents: 0 },
          previous: { salesCents: 0, orderCount: 0, unitsSold: 0, avgOrderValueCents: 0 },
          refunds: { refundCents: 0, returnCount: 0 },
          writeOffs: { quantity: 0, valueCents: 0, unknownCostQuantity: 0 }
        }),
        chartData: vi.fn().mockResolvedValue([]),
        paymentBreakdown: vi.fn().mockResolvedValue([]),
        topProducts: vi.fn().mockResolvedValue([]),
        lowStock: vi.fn().mockResolvedValue([])
      },
      receiving: {
        expiring: vi.fn().mockResolvedValue([])
      },
      salesHistory: {
        list: vi.fn().mockResolvedValue([]),
        detail: vi.fn()
      },
      members: {
        list: vi.fn().mockResolvedValue([])
      },
      backup: {
        getStatus: vi.fn().mockResolvedValue({
          folder: 'D:\\Backups',
          isDefaultFolder: false,
          lastOutcome: null
        }),
        chooseFolder: vi.fn(),
        list: vi
          .fn()
          .mockResolvedValue([
            { name: 'pos-1.db', createdAt: '2026-12-01T10:00:00.000Z', sizeBytes: 2048 }
          ]),
        // Never settles, like a successful restore (the app exits instead).
        restore: vi.fn(() => new Promise<void>(() => {}))
      },
      receipt: {
        getSettings: vi.fn().mockResolvedValue({
          settings: {
            shopName: 'Happy Paws',
            address: '1 Main Road',
            phone: '',
            taxId: '',
            footer: '',
            paperWidthMm: 80,
            printerName: null,
            logoFilename: null
          },
          logoDataUri: null
        }),
        listPrinters: vi.fn().mockResolvedValue([])
      }
    } as unknown as Window['api']
  })

  it('the last tab is Receipt, and it opens the Receipt Settings screen', async () => {
    const user = userEvent.setup()
    render(<App />)
    const tabs = within(screen.getByRole('navigation')).getAllByRole('button')

    expect(tabs[tabs.length - 1]).toHaveTextContent('Receipt')

    await user.click(screen.getByRole('button', { name: 'Receipt' }))

    expect(screen.getByRole('heading', { name: 'Receipt Settings' })).toBeInTheDocument()
    expect(await screen.findByLabelText('Shop name')).toHaveValue('Happy Paws')
  })

  it('switches to the Backup screen when its tab is clicked', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: 'Backup' }))

    expect(await screen.findByText('D:\\Backups')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Backup' })).toBeInTheDocument()
  })

  it('while a restore is running, the keyboard cannot reach the nav tabs behind the modal', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Backup' }))
    await user.click(await screen.findByRole('button', { name: /^Restore backup from/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore' }))
    await screen.findByText('Restoring… the app will restart')

    for (let i = 0; i < 10; i++) {
      await user.tab()
    }
    await user.keyboard('{Enter}')

    expect(
      screen.getAllByRole('button', { name: /^(POS|Products|Dashboard|Sales History|Receipt)$/ })
    ).not.toContain(document.activeElement)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByLabelText('Barcode')).not.toBeInTheDocument()
  })

  it('shows the POS screen by default', async () => {
    render(<App />)
    expect(screen.getByLabelText('Barcode')).toBeInTheDocument()
    await waitFor(() => expect(window.api.heldCarts.list).toHaveBeenCalled())
  })

  it('switches to the Products screen when its tab is clicked', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: 'Products' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Add Product' })).toBeInTheDocument()
    )
  })

  it('has a Stock Count tab right after Products, which opens the Stock Count screen', async () => {
    const user = userEvent.setup()
    render(<App />)
    const tabs = within(screen.getByRole('navigation'))
      .getAllByRole('button')
      .map((tab) => tab.textContent)

    expect(tabs.indexOf('Stock Count')).toBe(tabs.indexOf('Products') + 1)

    await user.click(screen.getByRole('button', { name: 'Stock Count' }))

    expect(screen.getByRole('heading', { name: 'Stock Count' })).toBeInTheDocument()
    expect(await screen.findByText('No counts saved yet.')).toBeInTheDocument()
    expect(window.api.stockCount.list).toHaveBeenCalled()
  })

  it('switches to the Dashboard screen when its tab is clicked', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: 'Dashboard' }))

    await waitFor(() => expect(screen.getByText('Total Sales')).toBeInTheDocument())
  })

  it('switches to the Sales History screen when its tab is clicked', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: 'Sales History' }))

    await waitFor(() => expect(screen.getByText('No sales yet')).toBeInTheDocument())
  })

  it('switches to the Members screen when its tab is clicked', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: 'Members' }))

    await waitFor(() => expect(screen.getByText('No members yet')).toBeInTheDocument())
    expect(window.api.members.list).toHaveBeenCalled()
  })

  it('re-fetches dashboard data each time the tab is re-entered', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Dashboard' }))
    await waitFor(() => expect(window.api.dashboard.stats).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('button', { name: 'POS' }))
    await user.click(screen.getByRole('button', { name: 'Dashboard' }))
    await waitFor(() => expect(window.api.dashboard.stats).toHaveBeenCalledTimes(2))
  })

  it('switches back to the POS screen', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: 'Products' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Add Product' })).toBeInTheDocument()
    )

    await user.click(screen.getByRole('button', { name: 'POS' }))

    await waitFor(() => expect(screen.getByLabelText('Barcode')).toBeInTheDocument())
  })
})
