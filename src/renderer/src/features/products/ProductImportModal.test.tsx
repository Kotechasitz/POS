import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProductImportModal from './ProductImportModal'
import type {
  ImportChooseResult,
  ImportConfirmResult,
  ImportPreview
} from '../../../../shared/productCsv'

const goodPreview: ImportPreview = {
  importId: 'import-1',
  rows: [
    {
      line: 2,
      barcode: '8851234567890',
      name: 'Cat Food 1 kg',
      action: 'ADD',
      changes: [],
      warnings: ['Barcode may have lost leading zeros: matches existing "00123"'],
      errors: []
    },
    {
      line: 3,
      barcode: '111',
      name: 'Water',
      action: 'UPDATE',
      changes: ['Price 10.00 → 12.00', 'Category Drinks → Dry food'],
      warnings: ['Stock not changed: system has 12, file has 15'],
      errors: []
    },
    {
      line: 4,
      barcode: '222',
      name: 'Chips',
      action: 'UNCHANGED',
      changes: [],
      warnings: [],
      errors: []
    }
  ],
  counts: { add: 1, update: 1, unchanged: 1, error: 0 },
  newCategories: ['Dry food', 'Treats']
}

const errorPreview: ImportPreview = {
  ...goodPreview,
  importId: 'import-err',
  rows: [
    ...goodPreview.rows,
    {
      line: 5,
      barcode: '333',
      name: '',
      action: 'ERROR',
      changes: [],
      warnings: [],
      errors: ['Name is required', 'Price must be a number with up to 2 decimals']
    }
  ],
  counts: { add: 1, update: 1, unchanged: 1, error: 1 }
}

const unchangedPreview: ImportPreview = {
  importId: 'import-same',
  rows: [goodPreview.rows[2]],
  counts: { add: 0, update: 0, unchanged: 1, error: 0 },
  newCategories: []
}

const changedPreview: ImportPreview = {
  ...goodPreview,
  importId: 'import-2',
  rows: [
    { ...goodPreview.rows[0], action: 'UPDATE', changes: ['Name Cat Food → Cat Food 1 kg'] },
    goodPreview.rows[1],
    goodPreview.rows[2]
  ],
  counts: { add: 0, update: 2, unchanged: 1, error: 0 }
}

const changedMessage = 'The data changed since the preview — review it again'

let importChoose: ReturnType<typeof vi.fn>
let importConfirm: ReturnType<typeof vi.fn>

beforeEach(() => {
  importChoose = vi.fn().mockResolvedValue({ status: 'PREVIEW', preview: goodPreview })
  importConfirm = vi.fn()
  window.api = { products: { importChoose, importConfirm } } as unknown as Window['api']
})

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function renderModal(
  props: Partial<React.ComponentProps<typeof ProductImportModal>> = {}
): ReturnType<typeof render> {
  return render(<ProductImportModal onClose={vi.fn()} onImported={vi.fn()} {...props} />)
}

function chooseButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Choose CSV file…' })
}

function importButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Import' })
}

async function choosePreview(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(chooseButton())
  await screen.findByRole('table')
}

describe('ProductImportModal', () => {
  it('shows the instructions including CSV UTF-8 and the Text column advice before a file is chosen', () => {
    renderModal()

    const dialog = screen.getByRole('dialog', { name: 'Import products' })
    expect(dialog).toHaveTextContent('CSV UTF-8')
    expect(dialog).toHaveTextContent('Data → From Text/CSV')
    expect(dialog).toHaveTextContent('set the Barcode column to Text')
    expect(dialog).toHaveTextContent('8.85123E+12')
    expect(dialog).toHaveTextContent('Stock of existing products is not changed')
    expect(chooseButton()).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('shows counts, new categories, warnings and errors after choosing a file', async () => {
    const user = userEvent.setup()
    importChoose.mockResolvedValue({ status: 'PREVIEW', preview: errorPreview })
    renderModal()

    await choosePreview(user)

    const dialog = screen.getByRole('dialog', { name: 'Import products' })
    expect(dialog).toHaveTextContent('Add 1 · Update 1 · Unchanged 1 · Error 1')
    expect(dialog).toHaveTextContent('New categories: Dry food, Treats')
    const headers = within(screen.getByRole('table'))
      .getAllByRole('columnheader')
      .map((th) => th.textContent)
    expect(headers).toEqual(['Line', 'Barcode', 'Name', 'Action', 'Changes', 'Warnings', 'Errors'])

    const waterRow = screen.getByRole('cell', { name: 'Water' }).closest('tr') as HTMLElement
    expect(within(waterRow).getByRole('cell', { name: '3' })).toBeInTheDocument()
    expect(within(waterRow).getByRole('cell', { name: 'Update' })).toBeInTheDocument()
    expect(within(waterRow).getByText('Price 10.00 → 12.00')).toBeInTheDocument()
    expect(within(waterRow).getByText('Category Drinks → Dry food')).toBeInTheDocument()
    expect(
      within(waterRow).getByText('Stock not changed: system has 12, file has 15')
    ).toBeInTheDocument()

    expect(
      screen.getByText('Barcode may have lost leading zeros: matches existing "00123"')
    ).toBeInTheDocument()

    const errorRow = screen.getByRole('cell', { name: '333' }).closest('tr') as HTMLElement
    expect(within(errorRow).getByRole('cell', { name: '5' })).toBeInTheDocument()
    expect(within(errorRow).getByRole('cell', { name: 'Error' })).toBeInTheDocument()
    expect(within(errorRow).getByText('Name is required')).toBeInTheDocument()
    expect(
      within(errorRow).getByText('Price must be a number with up to 2 decimals')
    ).toBeInTheDocument()
  })

  it('disables Import while any row has an error', async () => {
    const user = userEvent.setup()
    importChoose.mockResolvedValue({ status: 'PREVIEW', preview: errorPreview })
    renderModal()

    await choosePreview(user)

    expect(importButton()).toBeDisabled()
    await user.click(importButton())
    expect(importConfirm).not.toHaveBeenCalled()
  })

  it('disables Import when no row adds or updates a product', async () => {
    const user = userEvent.setup()
    importChoose.mockResolvedValue({ status: 'PREVIEW', preview: unchangedPreview })
    renderModal()

    await choosePreview(user)

    expect(screen.getByRole('dialog')).toHaveTextContent('Add 0 · Update 0 · Unchanged 1 · Error 0')
    expect(importButton()).toBeDisabled()
  })

  it('calls importConfirm with the importId and then onImported', async () => {
    const user = userEvent.setup()
    const onImported = vi.fn()
    importConfirm.mockResolvedValue({
      status: 'IMPORTED',
      added: 1,
      updated: 1,
      categoriesCreated: 2
    })
    renderModal({ onImported })

    await choosePreview(user)
    await user.click(importButton())

    expect(await screen.findByRole('status')).toHaveTextContent('Imported 1 added, 1 updated')
    expect(importConfirm).toHaveBeenCalledWith('import-1')
    expect(onImported).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument()
  })

  it('shows the new preview and the changed message when importConfirm returns CHANGED', async () => {
    const user = userEvent.setup()
    const onImported = vi.fn()
    importConfirm.mockResolvedValueOnce({ status: 'CHANGED', preview: changedPreview })
    renderModal({ onImported })

    await choosePreview(user)
    await user.click(importButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(changedMessage)
    expect(screen.getByRole('dialog')).toHaveTextContent('Add 0 · Update 2 · Unchanged 1 · Error 0')
    expect(screen.getByText('Name Cat Food → Cat Food 1 kg')).toBeInTheDocument()
    // Never confirmed again on its own: the user has to look and click Import.
    expect(importConfirm).toHaveBeenCalledTimes(1)
    expect(onImported).not.toHaveBeenCalled()
    expect(importButton()).toBeEnabled()
  })

  it('confirms the new importId after CHANGED when Import is clicked again', async () => {
    const user = userEvent.setup()
    const onImported = vi.fn()
    importConfirm
      .mockResolvedValueOnce({ status: 'CHANGED', preview: changedPreview })
      .mockResolvedValueOnce({ status: 'IMPORTED', added: 0, updated: 2, categoriesCreated: 2 })
    renderModal({ onImported })

    await choosePreview(user)
    await user.click(importButton())
    await screen.findByText(changedMessage)
    expect(importConfirm).toHaveBeenCalledTimes(1)

    await user.click(importButton())

    expect(await screen.findByRole('status')).toHaveTextContent('Imported 0 added, 2 updated')
    expect(importConfirm).toHaveBeenNthCalledWith(1, 'import-1')
    expect(importConfirm).toHaveBeenNthCalledWith(2, 'import-2')
    expect(onImported).toHaveBeenCalledTimes(1)
  })

  it('shows the rejection message when the file is rejected', async () => {
    const user = userEvent.setup()
    importChoose.mockResolvedValue({
      status: 'REJECTED',
      message: 'The header row must contain Barcode, Name, Price'
    })
    renderModal()

    await user.click(chooseButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^The header row must contain Barcode, Name, Price$/
    )
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(chooseButton()).toBeEnabled()
  })

  it('disables Choose CSV file… while the file dialog is open', async () => {
    const user = userEvent.setup()
    const pending = deferred<ImportChooseResult>()
    importChoose.mockReturnValue(pending.promise)
    renderModal()

    await user.click(chooseButton())

    expect(chooseButton()).toBeDisabled()
    await user.click(chooseButton())
    expect(importChoose).toHaveBeenCalledTimes(1)

    pending.resolve({ status: 'PREVIEW', preview: goodPreview })
    await screen.findByRole('table')
    expect(chooseButton()).toBeEnabled()
  })

  it('disables Import while choosing another file', async () => {
    const user = userEvent.setup()
    renderModal()
    await choosePreview(user)
    const pending = deferred<ImportChooseResult>()
    importChoose.mockReturnValue(pending.promise)

    await user.click(chooseButton())

    expect(importButton()).toBeDisabled()
    pending.resolve({ status: 'CANCELLED' })
    await vi.waitFor(() => expect(importButton()).toBeEnabled())
  })

  it('disables Import while the import is in flight', async () => {
    const user = userEvent.setup()
    const pending = deferred<ImportConfirmResult>()
    importConfirm.mockReturnValue(pending.promise)
    renderModal()
    await choosePreview(user)

    await user.click(importButton())

    const busyButton = screen.getByRole('button', { name: 'Importing…' })
    expect(busyButton).toBeDisabled()
    expect(chooseButton()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled()
    await user.click(busyButton)
    expect(importConfirm).toHaveBeenCalledTimes(1)

    pending.resolve({ status: 'CHANGED', preview: changedPreview })
    await screen.findByText(changedMessage)
    expect(importButton()).toBeEnabled()
  })

  it('keeps the preview and shows a clean message when importConfirm rejects', async () => {
    const user = userEvent.setup()
    const onImported = vi.fn()
    importConfirm.mockRejectedValue(
      new Error(
        "Error invoking remote method 'products:importConfirm': Error: Import is no longer available — choose the file again"
      )
    )
    renderModal({ onImported })
    await choosePreview(user)

    await user.click(importButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Import is no longer available — choose the file again$/
    )
    expect(screen.getByRole('cell', { name: 'Water' })).toBeInTheDocument()
    expect(onImported).not.toHaveBeenCalled()
  })

  it('removes the old preview and shows a clean message when the next file is larger than 5 MB', async () => {
    const user = userEvent.setup()
    renderModal()
    await choosePreview(user)
    importChoose.mockRejectedValue(
      new Error(
        "Error invoking remote method 'products:importChoose': Error: File is larger than 5 MB"
      )
    )

    await user.click(chooseButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(/^File is larger than 5 MB$/)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument()
    expect(chooseButton()).toBeEnabled()
  })

  it('removes the old preview and shows the rejection message when the next file is rejected', async () => {
    const user = userEvent.setup()
    renderModal()
    await choosePreview(user)
    importChoose.mockResolvedValue({
      status: 'REJECTED',
      message: 'The file is not UTF-8 — save it as CSV UTF-8 and try again'
    })

    await user.click(chooseButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^The file is not UTF-8 — save it as CSV UTF-8 and try again$/
    )
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument()
    expect(chooseButton()).toBeEnabled()
  })

  it('keeps the preview when the file dialog is cancelled after a preview', async () => {
    const user = userEvent.setup()
    renderModal()
    await choosePreview(user)
    importChoose.mockResolvedValue({ status: 'CANCELLED' })

    await user.click(chooseButton())

    await vi.waitFor(() => expect(chooseButton()).toBeEnabled())
    expect(screen.getByRole('cell', { name: 'Water' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(importButton()).toBeEnabled()
  })

  it('changes nothing when the file dialog is cancelled before a file was chosen', async () => {
    const user = userEvent.setup()
    importChoose.mockResolvedValue({ status: 'CANCELLED' })
    renderModal()

    await user.click(chooseButton())

    await vi.waitFor(() => expect(chooseButton()).toBeEnabled())
    expect(screen.getByRole('dialog')).toHaveTextContent('CSV UTF-8')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the preview and its message when the file dialog is cancelled', async () => {
    const user = userEvent.setup()
    importConfirm.mockResolvedValueOnce({ status: 'CHANGED', preview: changedPreview })
    renderModal()
    await choosePreview(user)
    await user.click(importButton())
    await screen.findByText(changedMessage)
    importChoose.mockResolvedValue({ status: 'CANCELLED' })

    await user.click(chooseButton())

    await vi.waitFor(() => expect(chooseButton()).toBeEnabled())
    expect(screen.getByRole('alert')).toHaveTextContent(changedMessage)
    expect(screen.getByText('Name Cat Food → Cat Food 1 kg')).toBeInTheDocument()
    importConfirm.mockResolvedValueOnce({
      status: 'IMPORTED',
      added: 0,
      updated: 2,
      categoriesCreated: 0
    })
    await user.click(importButton())
    expect(importConfirm).toHaveBeenLastCalledWith('import-2')
  })

  it('calls onClose from the Close button', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderModal({ onClose })

    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
