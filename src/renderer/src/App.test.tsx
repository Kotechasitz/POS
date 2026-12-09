import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { useLowStockStore } from './features/dashboard/useLowStockStore'
import type { LowStockRow } from '../../shared/dashboard'

function lowStockRow(productId: string, name: string): LowStockRow {
  return { productId, name, stock: 2, daysOfStock: null, repackFrom: null }
}

function lowStockMock(): ReturnType<typeof vi.fn> {
  return window.api.dashboard.lowStock as unknown as ReturnType<typeof vi.fn>
}

// The startup reload has answered, so later call counts start from here.
async function waitForLowStockLoad(): Promise<void> {
  await waitFor(() => expect(useLowStockStore.getState().loading).toBe(false))
}

describe('App', () => {
  beforeEach(() => {
    useLowStockStore.setState(useLowStockStore.getInitialState(), true)
    localStorage.clear()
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
      money: {
        stockValue: vi.fn().mockResolvedValue({ valueCents: 0, unknownCostQuantity: 0 }),
        month: vi.fn().mockImplementation((month: string) =>
          Promise.resolve({
            month,
            salesCents: 0,
            refundCents: 0,
            goodsCents: 0,
            goodsNoCostQuantity: 0,
            otherExpenseCents: 0,
            expenses: []
          })
        )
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

  it('has a Money tab right after Dashboard, which opens the Money screen', async () => {
    const user = userEvent.setup()
    render(<App />)
    const tabs = within(screen.getByRole('navigation'))
      .getAllByRole('button')
      .map((tab) => tab.textContent)

    expect(tabs.indexOf('Money')).toBe(tabs.indexOf('Dashboard') + 1)

    await user.click(screen.getByRole('button', { name: 'Money' }))

    expect(screen.getByRole('heading', { name: 'Money' })).toBeInTheDocument()
    expect(await screen.findByText('No expenses this month')).toBeInTheDocument()
    expect(window.api.money.month).toHaveBeenCalled()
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

  describe('low stock count on the Dashboard tab', () => {
    it('shows the number of low stock rows on the Dashboard tab while the POS screen is open', async () => {
      lowStockMock().mockResolvedValue([
        lowStockRow('1', 'Water'),
        lowStockRow('2', 'Cat Food'),
        lowStockRow('3', 'Dog Food')
      ])
      render(<App />)

      const tab = await screen.findByRole('button', { name: 'Dashboard 3 low on stock' })
      // The badge shows just the number; the words are only in the screen-reader text.
      const badge = tab.querySelector('.nav-badge') as HTMLElement
      const [shown, spoken] = Array.from(badge.children)
      expect(badge.children).toHaveLength(2)
      expect(shown).toHaveTextContent(/^3$/)
      expect(shown).toHaveAttribute('aria-hidden', 'true')
      expect(spoken).toHaveTextContent(/^3 low on stock$/)
      expect(spoken).toHaveClass('sr-only')
      expect(screen.getByLabelText('Barcode')).toBeInTheDocument()
      expect(lowStockMock()).toHaveBeenCalledTimes(1)
      expect(lowStockMock()).toHaveBeenCalledWith(7)
    })

    it('shows no number when nothing is low on stock', async () => {
      render(<App />)
      await waitForLowStockLoad()

      expect(lowStockMock()).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: 'Dashboard' })).toBeInTheDocument()
    })

    it('shows no number when the low stock load fails, and the POS screen still works', async () => {
      lowStockMock().mockRejectedValue(new Error('low down'))
      render(<App />)
      await waitForLowStockLoad()

      expect(useLowStockStore.getState().error).toBe('low down')
      expect(screen.getByRole('button', { name: 'Dashboard' })).toBeInTheDocument()
      expect(screen.getByLabelText('Barcode')).toBeEnabled()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('reloads the count once when switching from POS to Products', async () => {
      const user = userEvent.setup()
      render(<App />)
      await waitForLowStockLoad()
      const callsBefore = lowStockMock().mock.calls.length

      await user.click(screen.getByRole('button', { name: 'Products' }))
      await waitForLowStockLoad()

      expect(lowStockMock().mock.calls.length - callsBefore).toBe(1)
    })

    it('loads Low Stock only once when entering the Dashboard', async () => {
      const user = userEvent.setup()
      render(<App />)
      await waitForLowStockLoad()
      const callsBefore = lowStockMock().mock.calls.length

      await user.click(screen.getByRole('button', { name: 'Dashboard' }))
      await within(
        screen
          .getByRole('heading', { name: 'Low Stock' })
          .closest('.dashboard-panel') as HTMLElement
      ).findByText('Nothing low on stock')

      expect(lowStockMock().mock.calls.length - callsBefore).toBe(1)
    })

    it('matches the rows in the Low Stock card after changing Warn within', async () => {
      const user = userEvent.setup()
      lowStockMock().mockImplementation((days: number) =>
        Promise.resolve(
          days === 30
            ? [lowStockRow('1', 'Water'), lowStockRow('2', 'Cat Food')]
            : [
                lowStockRow('1', 'Water'),
                lowStockRow('2', 'Cat Food'),
                lowStockRow('3', 'Dog Food')
              ]
        )
      )
      render(<App />)
      await user.click(await screen.findByRole('button', { name: 'Dashboard 3 low on stock' }))
      const card = screen
        .getByRole('heading', { name: 'Low Stock' })
        .closest('.dashboard-panel') as HTMLElement
      await within(card).findByText('Dog Food')

      await user.selectOptions(within(card).getByLabelText('Warn within'), '30 days')

      await waitFor(() => expect(within(card).queryByText('Dog Food')).not.toBeInTheDocument())
      expect(within(card).getAllByRole('listitem')).toHaveLength(2)
      expect(screen.getByRole('button', { name: 'Dashboard 2 low on stock' })).toBeInTheDocument()
      expect(lowStockMock()).toHaveBeenLastCalledWith(30)
    })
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
