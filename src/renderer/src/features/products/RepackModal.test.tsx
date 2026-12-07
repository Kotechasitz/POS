import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RepackModal from './RepackModal'
import type { ProductRecord } from '../../../../shared/product'
import type { RepackLink, RepackResult } from '../../../../shared/repack'

function product(overrides: Partial<ProductRecord>): ProductRecord {
  return {
    id: 'p',
    barcode: '000',
    name: 'Product',
    priceCents: 1000,
    stock: 0,
    isActive: true,
    categoryId: null,
    imagePath: null,
    createdAt: '',
    updatedAt: '',
    ...overrides
  }
}

const bulk = product({ id: 'bulk', name: 'Cat Food A 10kg', stock: 4 })
const unit = product({ id: 'unit', name: 'Cat Food A 1kg', stock: 2 })
const otherUnit = product({ id: 'other', name: 'Dog Food 1kg', stock: 7 })
const inactiveUnit = product({ id: 'old', name: 'Old Food 1kg', isActive: false })
const allProducts = [bulk, unit, otherUnit, inactiveUnit]

const link: RepackLink = {
  bulkProductId: 'bulk',
  unitProductId: 'unit',
  unitsPerBulk: 10,
  updatedAt: '2026-12-01T00:00:00.000Z'
}

const repackResult: RepackResult = {
  bulk: { ...bulk, stock: 3 },
  unit: { ...unit, stock: 12 }
}

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (err: unknown) => void
} {
  let resolve: (value: T) => void = () => {}
  let reject: (err: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let getRepackLink: ReturnType<typeof vi.fn>

beforeEach(() => {
  getRepackLink = vi.fn().mockResolvedValue(link)
  window.api = { products: { getRepackLink } } as unknown as Window['api']
})

function renderModal(overrides: Partial<React.ComponentProps<typeof RepackModal>> = {}): {
  onRepack: ReturnType<typeof vi.fn>
  onClose: ReturnType<typeof vi.fn>
  container: HTMLElement
} {
  const onRepack = vi.fn().mockResolvedValue(repackResult)
  const onClose = vi.fn()
  const { container } = render(
    <RepackModal
      product={bulk}
      products={allProducts}
      onRepack={onRepack}
      onClose={onClose}
      {...overrides}
    />
  )
  return { onRepack, onClose, container }
}

const repackButton = (): HTMLElement => screen.getByRole('button', { name: 'Repack' })

async function waitForLinkLoaded(): Promise<void> {
  await waitFor(() => expect(screen.getByLabelText('Bags opened')).toBeEnabled())
}

describe('RepackModal', () => {
  it('titles the dialog with the product name and its stock', async () => {
    renderModal()

    expect(
      screen.getByRole('dialog', { name: 'Repack — Cat Food A 10kg (stock 4)' })
    ).toBeInTheDocument()
    expect(getRepackLink).toHaveBeenCalledWith('bulk')
    await waitForLinkLoaded()
  })

  it('fills in the remembered pair and units received from it', async () => {
    renderModal()
    await waitForLinkLoaded()

    expect(screen.getByLabelText('Into product')).toHaveValue('unit')
    expect(screen.getByLabelText('Units per bag')).toHaveValue(10)
    expect(screen.getByLabelText('Bags opened')).toHaveValue(1)
    expect(screen.getByLabelText('Units received')).toHaveValue(10)
    expect(screen.getByText('After saving: 4 -> 3 | 2 -> 12')).toBeInTheDocument()
    expect(repackButton()).toBeEnabled()
  })

  it('starts empty when the product has never been repacked', async () => {
    getRepackLink.mockResolvedValue(null)
    renderModal()
    await waitForLinkLoaded()

    expect(screen.getByLabelText('Into product')).toHaveValue('')
    expect(screen.getByLabelText('Units per bag')).toHaveValue(null)
    expect(screen.getByLabelText('Units received')).toHaveValue(null)
    expect(screen.queryByText(/After saving/)).not.toBeInTheDocument()
    expect(repackButton()).toBeDisabled()
  })

  it('leaves Into product empty when the remembered product is now inactive', async () => {
    getRepackLink.mockResolvedValue({ ...link, unitProductId: 'old' })
    renderModal()
    await waitForLinkLoaded()

    expect(screen.getByLabelText('Into product')).toHaveValue('')
    expect(screen.getByLabelText('Units per bag')).toHaveValue(10)
    expect(repackButton()).toBeDisabled()
  })

  it('leaves Into product empty when the remembered product is no longer in the list', async () => {
    getRepackLink.mockResolvedValue({ ...link, unitProductId: 'deleted' })
    renderModal()
    await waitForLinkLoaded()

    expect(screen.getByLabelText('Into product')).toHaveValue('')
    expect(repackButton()).toBeDisabled()
  })

  it('offers only active products other than the one being repacked', async () => {
    renderModal()
    await waitForLinkLoaded()

    const options = within(screen.getByLabelText('Into product'))
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(options).toEqual(['Select a product', 'Cat Food A 1kg', 'Dog Food 1kg'])
  })

  it('recalculates units received from bags opened and units per bag, keeping a manual value until they change', async () => {
    const user = userEvent.setup()
    const { onRepack } = renderModal()
    await waitForLinkLoaded()

    await user.clear(screen.getByLabelText('Bags opened'))
    await user.type(screen.getByLabelText('Bags opened'), '2')
    expect(screen.getByLabelText('Units received')).toHaveValue(20)

    await user.clear(screen.getByLabelText('Units received'))
    await user.type(screen.getByLabelText('Units received'), '19')
    expect(screen.getByText('After saving: 4 -> 2 | 2 -> 21')).toBeInTheDocument()
    await user.click(repackButton())

    await waitFor(() => expect(onRepack).toHaveBeenCalledTimes(1))
    expect(onRepack.mock.calls[0][0]).toMatchObject({ bulkQuantity: 2, unitQuantity: 19 })
  })

  it('overwrites a manual units received when units per bag changes', async () => {
    const user = userEvent.setup()
    renderModal()
    await waitForLinkLoaded()

    await user.clear(screen.getByLabelText('Units received'))
    await user.type(screen.getByLabelText('Units received'), '9')
    await user.clear(screen.getByLabelText('Units per bag'))
    await user.type(screen.getByLabelText('Units per bag'), '20')

    expect(screen.getByLabelText('Units received')).toHaveValue(20)
  })

  it.each([
    ['Units per bag', ''],
    ['Units per bag', '0'],
    ['Units per bag', '1.5'],
    ['Bags opened', ''],
    ['Bags opened', '0'],
    ['Bags opened', '-1'],
    ['Bags opened', '1.5'],
    ['Units received', ''],
    ['Units received', '0'],
    ['Units received', '2.5']
  ])('disables Repack when %s is "%s"', async (label, value) => {
    const user = userEvent.setup()
    const { onRepack } = renderModal()
    await waitForLinkLoaded()
    expect(repackButton()).toBeEnabled()

    await user.clear(screen.getByLabelText(label))
    if (value) {
      await user.type(screen.getByLabelText(label), value)
    }

    expect(repackButton()).toBeDisabled()
    expect(screen.queryByText(/After saving/)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText(label), '{Enter}')
    expect(onRepack).not.toHaveBeenCalled()
  })

  it('disables Repack when Bags opened is more than the stock, and enables it at exactly the stock', async () => {
    const user = userEvent.setup()
    const { onRepack } = renderModal()
    await waitForLinkLoaded()

    await user.clear(screen.getByLabelText('Bags opened'))
    await user.type(screen.getByLabelText('Bags opened'), '5')

    expect(repackButton()).toBeDisabled()
    expect(screen.getByText('Only 4 in stock')).toBeInTheDocument()
    expect(screen.getByLabelText('Bags opened')).toHaveAccessibleDescription('Only 4 in stock')
    expect(screen.queryByText(/After saving/)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Bags opened'), '{Enter}')
    expect(onRepack).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText('Bags opened'))
    await user.type(screen.getByLabelText('Bags opened'), '4')

    expect(repackButton()).toBeEnabled()
    expect(screen.queryByText(/in stock/)).not.toBeInTheDocument()
    expect(screen.getByText('After saving: 4 -> 0 | 2 -> 42')).toBeInTheDocument()
  })

  it('says why Repack is disabled when the bulk product has no stock', async () => {
    renderModal({ product: { ...bulk, stock: 0 } })
    await waitForLinkLoaded()

    expect(screen.getByLabelText('Bags opened')).toHaveValue(1)
    expect(screen.getByText('Only 0 in stock')).toBeInTheDocument()
    expect(repackButton()).toBeDisabled()
  })

  it('shows no stock message for an empty Bags opened', async () => {
    const user = userEvent.setup()
    renderModal()
    await waitForLinkLoaded()

    await user.clear(screen.getByLabelText('Bags opened'))

    expect(screen.queryByText(/in stock/)).not.toBeInTheDocument()
    expect(repackButton()).toBeDisabled()
  })

  it('sends the full input, then closes', async () => {
    const user = userEvent.setup()
    const { onRepack, onClose } = renderModal()
    await waitForLinkLoaded()

    await user.selectOptions(screen.getByLabelText('Into product'), 'Dog Food 1kg')
    await user.click(repackButton())

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(onRepack).toHaveBeenCalledWith({
      bulkProductId: 'bulk',
      unitProductId: 'other',
      unitsPerBulk: 10,
      bulkQuantity: 1,
      unitQuantity: 10
    })
  })

  it('calls onRepack once on a double click and blocks closing while saving', async () => {
    const user = userEvent.setup()
    const pending = deferred<RepackResult>()
    const { onRepack, onClose, container } = renderModal()
    onRepack.mockReturnValue(pending.promise)
    await waitForLinkLoaded()

    const button = repackButton()
    await user.dblClick(button)

    expect(onRepack).toHaveBeenCalledTimes(1)
    expect(button).toBeDisabled()
    await user.keyboard('{Escape}')
    await user.click(container.querySelector('.modal-backdrop') as HTMLElement)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(onClose).not.toHaveBeenCalled()

    pending.resolve(repackResult)
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('calls onRepack once when Enter is pressed twice in a field', async () => {
    const user = userEvent.setup()
    const { onRepack } = renderModal()
    onRepack.mockReturnValue(deferred<RepackResult>().promise)
    await waitForLinkLoaded()

    await user.click(screen.getByLabelText('Units received'))
    await user.keyboard('{Enter}{Enter}')

    expect(onRepack).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  })

  it('shows the error from the main process in the dialog and stays open', async () => {
    const user = userEvent.setup()
    const { onRepack, onClose } = renderModal()
    // Stale stock: the modal saw 4 bags, but they were sold before saving.
    // Already cleaned, as useProducts().repack rethrows it.
    onRepack.mockRejectedValue(
      new Error('Not enough stock for "Cat Food A 10kg": 0 available, 1 requested')
    )
    await waitForLinkLoaded()

    await user.click(repackButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not enough stock for "Cat Food A 10kg": 0 available, 1 requested'
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(repackButton()).toBeEnabled()
  })

  it('shows the error message exactly as onRepack gives it, even when it starts with "Word:"', async () => {
    const user = userEvent.setup()
    const { onRepack } = renderModal()
    onRepack.mockRejectedValue(new Error('Promo: Cat Food 1kg is inactive and cannot be repacked'))
    await waitForLinkLoaded()

    await user.click(repackButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Promo: Cat Food 1kg is inactive and cannot be repacked$/
    )
  })

  it('shows an error when the remembered pair fails to load, and still allows manual entry', async () => {
    const user = userEvent.setup()
    getRepackLink.mockRejectedValue(
      new Error("Error invoking remote method 'products:getRepackLink': Error: Database is locked")
    )
    const { onRepack } = renderModal()

    expect(await screen.findByRole('alert')).toHaveTextContent('Database is locked')
    await waitForLinkLoaded()
    await user.selectOptions(screen.getByLabelText('Into product'), 'Cat Food A 1kg')
    await user.type(screen.getByLabelText('Units per bag'), '5')
    expect(screen.getByLabelText('Units received')).toHaveValue(5)
    await user.click(repackButton())

    await waitFor(() =>
      expect(onRepack).toHaveBeenCalledWith({
        bulkProductId: 'bulk',
        unitProductId: 'unit',
        unitsPerBulk: 5,
        bulkQuantity: 1,
        unitQuantity: 5
      })
    )
  })

  it('calls onClose on Cancel, on Escape and on a backdrop click, but not on a click inside', async () => {
    const user = userEvent.setup()
    const { onClose, container } = renderModal()
    await waitForLinkLoaded()

    await user.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.keyboard('{Escape}')
    await user.click(container.querySelector('.modal-backdrop') as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(3)
  })
})
