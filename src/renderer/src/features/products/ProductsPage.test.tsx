import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProductsPage from './ProductsPage'
import type { ProductRecord } from '../../../../shared/product'
import type { CategoryRecord } from '../../../../shared/category'
import type { StockHistoryEntry } from '../../../../shared/stockHistory'

const beverages: CategoryRecord = { id: '1', name: 'Beverages', createdAt: '', updatedAt: '' }

const existing: ProductRecord = {
  id: '1',
  barcode: '111',
  name: 'Water',
  priceCents: 1000,
  stock: 5,
  isActive: true,
  categoryId: null,
  imagePath: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

const secondExisting: ProductRecord = {
  id: '2',
  barcode: '222',
  name: 'Chips',
  priceCents: 3500,
  stock: 20,
  isActive: true,
  categoryId: null,
  imagePath: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

describe('ProductsPage', () => {
  beforeEach(() => {
    window.api = {
      dbHealth: vi.fn(),
      products: {
        list: vi.fn().mockResolvedValue([existing]),
        create: vi.fn(),
        update: vi.fn(),
        exportCsv: vi.fn(),
        importChoose: vi.fn(),
        importConfirm: vi.fn()
      },
      categories: {
        list: vi.fn().mockResolvedValue([beverages]),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn()
      },
      images: { pickProductImage: vi.fn() }
    } as unknown as Window['api']
  })

  it('shows the product list once loaded', async () => {
    render(<ProductsPage />)

    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())
  })

  it('creates a new product through the Add Product form', async () => {
    const user = userEvent.setup()
    const created: ProductRecord = { ...existing, id: '2', barcode: '222', name: 'Chips' }
    ;(window.api.products.create as ReturnType<typeof vi.fn>).mockResolvedValue(created)

    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Add Product' }))
    await user.type(screen.getByLabelText('Barcode'), '222')
    await user.type(screen.getByLabelText('Name'), 'Chips')
    await user.type(screen.getByLabelText('Price (Baht)'), '35')
    await user.type(screen.getByLabelText('Stock'), '20')
    await user.click(screen.getByRole('button', { name: 'Add' }))

    await waitFor(() =>
      expect(window.api.products.create).toHaveBeenCalledWith({
        barcode: '222',
        name: 'Chips',
        priceCents: 3500,
        stock: 20,
        receipt: { expiryDate: null, lotNumber: null, unitCostCents: null }
      })
    )
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
  })

  it('shows a clean error message when create is rejected with a duplicate barcode, stripping Electron IPC wrapping', async () => {
    const user = userEvent.setup()
    // Mirrors the real message shape produced when a listener registered via
    // ipcMain.handle throws: Electron's ipcRenderer.invoke wraps it as
    // `Error invoking remote method '<channel>': <ErrorName>: <message>`.
    ;(window.api.products.create as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        `Error invoking remote method 'products:create': DuplicateBarcodeError: A product with barcode "999" already exists`
      )
    )

    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Add Product' }))
    await user.type(screen.getByLabelText('Barcode'), '999')
    await user.type(screen.getByLabelText('Name'), 'Dup')
    await user.type(screen.getByLabelText('Price (Baht)'), '10')
    await user.type(screen.getByLabelText('Stock'), '1')
    await user.click(screen.getByRole('button', { name: 'Add' }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'A product with barcode "999" already exists'
      )
    )
    const alertText = screen.getByRole('alert').textContent ?? ''
    expect(alertText).not.toContain('Error invoking remote method')
    expect(alertText).not.toContain('DuplicateBarcodeError')
  })

  it('edits an existing product by clicking Edit and saving changes', async () => {
    const user = userEvent.setup()
    ;(window.api.products.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...existing,
      stock: 99
    })

    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const stockInput = screen.getByLabelText('Stock')
    await user.clear(stockInput)
    await user.type(stockInput, '99')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(window.api.products.update).toHaveBeenCalledWith('1', {
        barcode: '111',
        name: 'Water',
        priceCents: 1000,
        stock: 99,
        isActive: true,
        categoryId: null
      })
    )
  })

  it('resets the form fields when switching from Add mode to editing a different product', async () => {
    const user = userEvent.setup()
    ;(window.api.products.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      existing,
      secondExisting
    ])

    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Chips')).toBeInTheDocument())

    // Open the Add form and type some half-finished values into it.
    await user.click(screen.getByRole('button', { name: 'Add Product' }))
    await user.type(screen.getByLabelText('Barcode'), '999999')
    await user.type(screen.getByLabelText('Name'), 'Half Typed Junk')

    // Without cancelling, click Edit on the "Chips" row.
    const editButtons = screen.getAllByRole('button', { name: 'Edit' })
    await user.click(editButtons[1])

    // The form must now show Chips' actual values, not the stale typed-in ones.
    await waitFor(() => expect(screen.getByLabelText('Barcode')).toHaveValue('222'))
    expect(screen.getByLabelText('Name')).toHaveValue('Chips')

    // Saving must update the correct record (Chips' id), not overwrite it with junk.
    ;(window.api.products.update as ReturnType<typeof vi.fn>).mockResolvedValue(secondExisting)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(window.api.products.update).toHaveBeenCalledWith('2', {
        barcode: '222',
        name: 'Chips',
        priceCents: 3500,
        stock: 20,
        isActive: true,
        categoryId: null
      })
    )
  })

  it('filters via the search box, which re-queries window.api.products.list', async () => {
    const user = userEvent.setup()
    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    await user.type(screen.getByLabelText('Search products'), 'wat')

    await waitFor(() => expect(window.api.products.list).toHaveBeenLastCalledWith('wat'))
  })

  it('shows a category filter dropdown populated from the categories list', async () => {
    render(<ProductsPage />)
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Beverages' })).toBeInTheDocument()
    )
  })

  it('opens the Category Manager modal', async () => {
    const user = userEvent.setup()
    render(<ProductsPage />)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Manage Categories' })).toBeInTheDocument()
    )

    await user.click(screen.getByRole('button', { name: 'Manage Categories' }))

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Manage Categories' })).toBeInTheDocument()
  })

  it('closes the Category Manager modal', async () => {
    const user = userEvent.setup()
    render(<ProductsPage />)
    await user.click(screen.getByRole('button', { name: 'Manage Categories' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('reflects a newly created category in the filter dropdown immediately after adding it via Category Manager', async () => {
    const user = userEvent.setup()
    const snacks: CategoryRecord = { id: '2', name: 'Snacks', createdAt: '', updatedAt: '' }
    ;(window.api.categories.create as ReturnType<typeof vi.fn>).mockResolvedValue(snacks)
    ;(window.api.categories.list as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([beverages])
      .mockResolvedValue([beverages, snacks])

    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Manage Categories' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    await user.type(screen.getByLabelText('New category name'), 'Snacks')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(window.api.categories.create).toHaveBeenCalledWith('Snacks'))

    await user.click(screen.getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(screen.getByRole('option', { name: 'Snacks' })).toBeInTheDocument())
  })

  it('filters the product list by category', async () => {
    const user = userEvent.setup()
    const productWithCategory: ProductRecord = { ...secondExisting, categoryId: '1' }
    ;(window.api.products.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      existing,
      productWithCategory
    ])

    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())
    expect(screen.getByText('Chips')).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Filter by category'), 'Beverages')

    expect(screen.queryByText('Water')).not.toBeInTheDocument()
    expect(screen.getByText('Chips')).toBeInTheDocument()
  })

  it('shows a category-specific empty state when the selected category has no products', async () => {
    const user = userEvent.setup()
    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    await user.selectOptions(screen.getByLabelText('Filter by category'), 'Beverages')

    await waitFor(() =>
      expect(screen.getByText('No products in this category')).toBeInTheDocument()
    )
  })

  it('resets the category filter to "All Categories" if the filtered category is deleted', async () => {
    const user = userEvent.setup()
    ;(window.api.categories.list as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([beverages])
      .mockResolvedValue([])
    ;(window.api.categories.delete as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)

    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    const filterSelect = screen.getByLabelText('Filter by category') as HTMLSelectElement
    await user.selectOptions(filterSelect, 'Beverages')
    expect(filterSelect).toHaveValue('1')

    await user.click(screen.getByRole('button', { name: 'Manage Categories' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Delete Beverages' }))
    await waitFor(() => expect(window.api.categories.delete).toHaveBeenCalledWith('1'))
    await user.click(screen.getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(filterSelect).toHaveValue(''))
    expect(screen.getByText('Water')).toBeInTheDocument()
  })

  it('does not render the product table until categories have loaded too, even if products resolve first', async () => {
    const categorized: ProductRecord = { ...existing, categoryId: '1' }
    ;(window.api.products.list as ReturnType<typeof vi.fn>).mockResolvedValue([categorized])
    let resolveCategories: (categories: CategoryRecord[]) => void = () => {}
    ;(window.api.categories.list as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((resolve) => {
        resolveCategories = resolve
      })
    )

    render(<ProductsPage />)

    // Products have resolved, but categories haven't yet — the table must
    // not be showing (which would render this product's category cell
    // blank instead of "Beverages").
    await waitFor(() => expect(window.api.products.list).toHaveBeenCalled())
    expect(screen.queryByText('Water')).not.toBeInTheDocument()

    resolveCategories([beverages])

    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())
    // "Beverages" also appears as a filter-dropdown <option> — target the
    // table cell specifically so this doesn't collide with it.
    expect(screen.getByRole('cell', { name: 'Beverages' })).toBeInTheDocument()
  })

  it("opens a product's stock history from its History button and closes it again", async () => {
    const user = userEvent.setup()
    const stockHistory = vi.fn().mockResolvedValue([
      {
        id: 'h1',
        productId: '1',
        type: 'INITIAL',
        quantity: 5,
        createdAt: '2026-01-01T00:00:00.000Z',
        referenceId: null,
        billNumber: null
      }
    ])
    window.api.products.stockHistory = stockHistory
    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'History for Water' }))

    const dialog = await screen.findByRole('dialog', { name: 'Stock History — Water' })
    expect(stockHistory).toHaveBeenCalledWith('1')
    expect(await within(dialog).findByRole('cell', { name: 'Initial stock' })).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  describe('Repack', () => {
    const stockCellOf = (name: string): string | null | undefined =>
      screen.getByRole('cell', { name }).closest('tr')?.querySelector('.cell-stock')?.textContent

    it('offers every active product as Into product, even while the search narrows the table', async () => {
      const user = userEvent.setup()
      ;(window.api.products.list as ReturnType<typeof vi.fn>).mockImplementation((query?: string) =>
        Promise.resolve(query ? [existing] : [existing, secondExisting])
      )
      window.api.products.getRepackLink = vi.fn().mockResolvedValue(null)
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Chips')).toBeInTheDocument())

      await user.type(screen.getByLabelText('Search products'), 'wat')
      await waitFor(() => expect(screen.queryByText('Chips')).not.toBeInTheDocument())
      await user.click(await screen.findByRole('button', { name: 'Repack Water' }))

      const dialog = await screen.findByRole('dialog', { name: 'Repack — Water (stock 5)' })
      expect(window.api.products.list).toHaveBeenLastCalledWith()
      expect(within(dialog).getByRole('option', { name: 'Chips' })).toBeInTheDocument()
      expect(within(dialog).queryByRole('option', { name: 'Water' })).not.toBeInTheDocument()
    })

    it('repacks, closes the dialog and shows the new stock in the table', async () => {
      const user = userEvent.setup()
      let rows = [existing, secondExisting]
      ;(window.api.products.list as ReturnType<typeof vi.fn>).mockImplementation(() =>
        Promise.resolve(rows)
      )
      window.api.products.getRepackLink = vi.fn().mockResolvedValue({
        bulkProductId: '1',
        unitProductId: '2',
        unitsPerBulk: 10,
        updatedAt: ''
      })
      const repack = vi.fn(() => {
        rows = [
          { ...existing, stock: 4 },
          { ...secondExisting, stock: 30 }
        ]
        return Promise.resolve({ bulk: rows[0], unit: rows[1] })
      })
      window.api.products.repack = repack
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Chips')).toBeInTheDocument())
      expect(stockCellOf('Water')).toBe('5')

      await user.click(screen.getByRole('button', { name: 'Repack Water' }))
      const dialog = await screen.findByRole('dialog', { name: 'Repack — Water (stock 5)' })
      await waitFor(() => expect(within(dialog).getByLabelText('Into product')).toHaveValue('2'))
      await user.click(within(dialog).getByRole('button', { name: 'Repack' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(repack).toHaveBeenCalledWith({
        bulkProductId: '1',
        unitProductId: '2',
        unitsPerBulk: 10,
        bulkQuantity: 1,
        unitQuantity: 10
      })
      await waitFor(() => expect(stockCellOf('Water')).toBe('4'))
      expect(stockCellOf('Chips')).toBe('30')
    })

    it('shows an error and opens no dialog when the product list fails to load', async () => {
      const user = userEvent.setup()
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())
      ;(window.api.products.list as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new Error("Error invoking remote method 'products:list': Error: Database is locked")
      )

      await user.click(screen.getByRole('button', { name: 'Repack Water' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Database is locked')
      expect(screen.getByRole('alert')).not.toHaveTextContent('invoking remote method')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  describe('Receive', () => {
    const stockCellOf = (name: string): string | null | undefined =>
      screen.getByRole('cell', { name }).closest('tr')?.querySelector('.cell-stock')?.textContent

    it('receives, closes the dialog and shows the new stock in the table', async () => {
      const user = userEvent.setup()
      let rows = [existing, secondExisting]
      ;(window.api.products.list as ReturnType<typeof vi.fn>).mockImplementation(() =>
        Promise.resolve(rows)
      )
      const receive = vi.fn(() => {
        rows = [{ ...existing, stock: 17 }, secondExisting]
        return Promise.resolve(rows[0])
      })
      window.api.receiving = { receive } as unknown as Window['api']['receiving']
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Chips')).toBeInTheDocument())
      expect(stockCellOf('Water')).toBe('5')

      await user.click(screen.getByRole('button', { name: 'Receive Water' }))
      const dialog = await screen.findByRole('dialog', { name: 'Receive — Water (stock 5)' })
      await user.type(within(dialog).getByLabelText('Quantity'), '12')
      await user.type(within(dialog).getByLabelText('Expiry date'), '2099-01-31')
      await user.type(within(dialog).getByLabelText('Lot number'), 'W-1')
      await user.type(within(dialog).getByLabelText('Unit cost (Baht)'), '12.50')
      await user.click(within(dialog).getByRole('button', { name: 'Receive' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(receive).toHaveBeenCalledWith({
        productId: '1',
        quantity: 12,
        expiryDate: '2099-01-31',
        lotNumber: 'W-1',
        unitCostCents: 1250
      })
      await waitFor(() => expect(stockCellOf('Water')).toBe('17'))
    })

    it('shows a clean error from the main process in the dialog and keeps it open', async () => {
      const user = userEvent.setup()
      window.api.receiving = {
        receive: vi
          .fn()
          .mockRejectedValue(
            new Error(
              "Error invoking remote method 'receiving:receive': ReceivingValidationError: Water is inactive and cannot be received"
            )
          )
      } as unknown as Window['api']['receiving']
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

      await user.click(screen.getByRole('button', { name: 'Receive Water' }))
      const dialog = await screen.findByRole('dialog', { name: 'Receive — Water (stock 5)' })
      await user.type(within(dialog).getByLabelText('Quantity'), '1')
      await user.click(within(dialog).getByRole('button', { name: 'Receive' }))

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        /^Water is inactive and cannot be received$/
      )
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
  })

  describe('Write off', () => {
    const stockCellOf = (name: string): string | null | undefined =>
      screen.getByRole('cell', { name }).closest('tr')?.querySelector('.cell-stock')?.textContent

    it('writes off, closes the dialog and shows the new stock in the table', async () => {
      const user = userEvent.setup()
      let rows = [existing, secondExisting]
      ;(window.api.products.list as ReturnType<typeof vi.fn>).mockImplementation(() =>
        Promise.resolve(rows)
      )
      const create = vi.fn(() => {
        rows = [{ ...existing, stock: 3 }, secondExisting]
        return Promise.resolve({})
      })
      window.api.writeOffs = {
        options: vi.fn().mockResolvedValue({ productName: 'Water', stock: 5, lots: [] }),
        create
      } as unknown as Window['api']['writeOffs']
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Chips')).toBeInTheDocument())
      expect(stockCellOf('Water')).toBe('5')

      await user.click(screen.getByRole('button', { name: 'Write off Water' }))
      const dialog = await screen.findByRole('dialog', { name: 'Write off — Water (in stock 5)' })
      expect(window.api.writeOffs.options).toHaveBeenCalledWith('1')
      await user.type(within(dialog).getByLabelText('Quantity'), '2')
      await user.selectOptions(within(dialog).getByLabelText('Reason'), 'Damaged')
      await user.click(within(dialog).getByRole('button', { name: 'Write off' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(create).toHaveBeenCalledWith({
        productId: '1',
        receiptId: null,
        quantity: 2,
        reason: 'DAMAGED',
        note: null
      })
      await waitFor(() => expect(stockCellOf('Water')).toBe('3'))
    })

    it('closes on Cancel without writing anything off', async () => {
      const user = userEvent.setup()
      const create = vi.fn()
      window.api.writeOffs = {
        options: vi.fn().mockResolvedValue({ productName: 'Water', stock: 5, lots: [] }),
        create
      } as unknown as Window['api']['writeOffs']
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

      await user.click(screen.getByRole('button', { name: 'Write off Water' }))
      const dialog = await screen.findByRole('dialog', { name: 'Write off — Water (in stock 5)' })
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(create).not.toHaveBeenCalled()
    })
  })

  it('has Export CSV and Import CSV buttons; Export CSV calls products.exportCsv and shows how many products were saved', async () => {
    const user = userEvent.setup()
    ;(window.api.products.exportCsv as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: 'SAVED',
      count: 12
    })
    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    expect(screen.getByRole('button', { name: 'Import CSV' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Exported 12 products')
    expect(window.api.products.exportCsv).toHaveBeenCalledTimes(1)
  })

  it('opens the label dialog from Print label and prints that product', async () => {
    const user = userEvent.setup()
    const print = vi.fn().mockResolvedValue({ status: 'PRINTED' })
    window.api.labels = { print, savePdf: vi.fn() } as unknown as Window['api']['labels']
    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Print label for Water' }))
    const dialog = await screen.findByRole('dialog', { name: 'Print label — Water' })
    await user.click(within(dialog).getByRole('button', { name: 'Print' }))

    expect(await within(dialog).findByRole('status')).toHaveTextContent(
      'Sent 1 label(s) to the printer'
    )
    expect(print).toHaveBeenCalledWith('1', 1)
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  describe('CSV export and import', () => {
    const lockedMessage = 'Close the file in Excel (or any app using it) and try again'

    it('disables Export CSV while exporting', async () => {
      const user = userEvent.setup()
      let resolveExport: (value: { status: 'SAVED'; count: number }) => void = () => {}
      ;(window.api.products.exportCsv as ReturnType<typeof vi.fn>).mockReturnValue(
        new Promise((resolve) => {
          resolveExport = resolve
        })
      )
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

      await user.click(screen.getByRole('button', { name: 'Export CSV' }))

      expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
      await user.click(screen.getByRole('button', { name: 'Export CSV' }))
      expect(window.api.products.exportCsv).toHaveBeenCalledTimes(1)

      resolveExport({ status: 'SAVED', count: 1 })
      expect(await screen.findByRole('status')).toHaveTextContent('Exported 1 products')
      expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
    })

    it('tells the user to close the file in Excel when the export file is locked (EBUSY)', async () => {
      const user = userEvent.setup()
      ;(window.api.products.exportCsv as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error(
          "Error invoking remote method 'products:exportCsv': Error: EBUSY: resource busy or locked, open 'C:\\Users\\Shop\\products-2026-12-09.csv'"
        )
      )
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

      await user.click(screen.getByRole('button', { name: 'Export CSV' }))

      expect((await screen.findByRole('alert')).textContent).toBe(lockedMessage)
    })

    it('tells the user to choose another folder when the export is not permitted (EPERM)', async () => {
      const user = userEvent.setup()
      ;(window.api.products.exportCsv as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error(
          "Error invoking remote method 'products:exportCsv': Error: EPERM: operation not permitted, open 'C:\\Windows\\System32\\products-2026-12-09.csv'"
        )
      )
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

      await user.click(screen.getByRole('button', { name: 'Export CSV' }))

      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toBe(
        "Can't save there: the folder is protected or the file is read-only. Choose another folder."
      )
      expect(alert).not.toHaveTextContent(lockedMessage)
    })

    it('shows any other export failure without the IPC wrapping', async () => {
      const user = userEvent.setup()
      ;(window.api.products.exportCsv as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("Error invoking remote method 'products:exportCsv': Error: Disk is full")
      )
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())

      await user.click(screen.getByRole('button', { name: 'Export CSV' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(/^Disk is full$/)
    })

    it('shows no message when the save dialog is cancelled', async () => {
      const user = userEvent.setup()
      ;(window.api.products.exportCsv as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ status: 'SAVED', count: 3 })
        .mockResolvedValueOnce({ status: 'CANCELLED' })
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: 'Export CSV' }))
      await screen.findByRole('status')

      await user.click(screen.getByRole('button', { name: 'Export CSV' }))

      await waitFor(() => expect(window.api.products.exportCsv).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled())
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('reloads products and categories after an import so new categories show in the filter', async () => {
      const user = userEvent.setup()
      const treats: CategoryRecord = { id: '3', name: 'Treats', createdAt: '', updatedAt: '' }
      const catFood: ProductRecord = {
        ...secondExisting,
        id: '3',
        barcode: '333',
        name: 'Cat Food'
      }
      ;(window.api.categories.list as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([beverages])
        .mockResolvedValue([beverages, treats])
      ;(window.api.products.list as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([existing])
        .mockResolvedValue([existing, catFood])
      ;(window.api.products.importChoose as ReturnType<typeof vi.fn>).mockResolvedValue({
        status: 'PREVIEW',
        preview: {
          importId: 'import-1',
          rows: [
            {
              line: 2,
              barcode: '333',
              name: 'Cat Food',
              action: 'ADD',
              changes: [],
              warnings: [],
              errors: []
            }
          ],
          counts: { add: 1, update: 0, unchanged: 0, error: 0 },
          newCategories: ['Treats']
        }
      })
      ;(window.api.products.importConfirm as ReturnType<typeof vi.fn>).mockResolvedValue({
        status: 'IMPORTED',
        added: 1,
        updated: 0,
        categoriesCreated: 1
      })
      render(<ProductsPage />)
      await waitFor(() => expect(screen.getByText('Water')).toBeInTheDocument())
      expect(screen.queryByRole('option', { name: 'Treats' })).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Import CSV' }))
      const dialog = await screen.findByRole('dialog', { name: 'Import products' })
      await user.click(within(dialog).getByRole('button', { name: 'Choose CSV file…' }))
      await within(dialog).findByRole('table')
      await user.click(within(dialog).getByRole('button', { name: 'Import' }))
      expect(await within(dialog).findByRole('status')).toHaveTextContent(
        'Imported 1 added, 0 updated'
      )

      expect(window.api.products.importConfirm).toHaveBeenCalledWith('import-1')
      expect(await screen.findByRole('option', { name: 'Treats' })).toBeInTheDocument()
      expect(window.api.categories.list).toHaveBeenCalledTimes(2)
      expect(window.api.products.list).toHaveBeenCalledTimes(2)

      await user.click(within(dialog).getByRole('button', { name: 'Close' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(await screen.findByRole('cell', { name: 'Cat Food' })).toBeInTheDocument()
    })
  })

  it("never shows one product's slow history under another product's History", async () => {
    const user = userEvent.setup()
    ;(window.api.products.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      existing,
      secondExisting
    ])
    let resolveWater: (entries: StockHistoryEntry[]) => void = () => {}
    const waterHistory = new Promise<StockHistoryEntry[]>((resolve) => {
      resolveWater = resolve
    })
    const chipsEntry: StockHistoryEntry = {
      id: 'c1',
      productId: '2',
      type: 'INITIAL',
      quantity: 20,
      createdAt: '2026-01-01T00:00:00.000Z',
      referenceId: null,
      billNumber: null,
      receipt: null,
      writeOff: null,
      count: null
    }
    window.api.products.stockHistory = vi.fn((productId: string) =>
      productId === '1' ? waterHistory : Promise.resolve([chipsEntry])
    )
    render(<ProductsPage />)
    await waitFor(() => expect(screen.getByText('Chips')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'History for Water' }))
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'History for Chips' }))
    const dialog = await screen.findByRole('dialog', { name: 'Stock History — Chips' })
    await within(dialog).findByRole('cell', { name: '+20' })

    resolveWater([{ ...chipsEntry, id: 'w1', productId: '1', type: 'SALE', quantity: -9 }])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(within(dialog).queryByRole('cell', { name: '-9' })).not.toBeInTheDocument()
    expect(within(dialog).getAllByRole('row')).toHaveLength(2)
  })
})
