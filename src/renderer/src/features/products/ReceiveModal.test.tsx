import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ReceiveModal from './ReceiveModal'
import type { ProductRecord } from '../../../../shared/product'

const catFood: ProductRecord = {
  id: 'p1',
  barcode: '111',
  name: 'Cat Food A 1kg',
  priceCents: 15000,
  stock: 4,
  isActive: true,
  categoryId: null,
  imagePath: null,
  createdAt: '',
  updatedAt: ''
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function renderModal(): {
  onReceive: ReturnType<typeof vi.fn>
  onClose: ReturnType<typeof vi.fn>
  container: HTMLElement
} {
  const onReceive = vi.fn().mockResolvedValue({ ...catFood, stock: 14 })
  const onClose = vi.fn()
  const { container } = render(
    <ReceiveModal product={catFood} onReceive={onReceive} onClose={onClose} />
  )
  return { onReceive, onClose, container }
}

const receiveButton = (): HTMLElement => screen.getByRole('button', { name: 'Receive' })

describe('ReceiveModal', () => {
  it('titles the dialog with the product name and its stock', () => {
    renderModal()

    expect(
      screen.getByRole('dialog', { name: 'Receive — Cat Food A 1kg (stock 4)' })
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Quantity')).toHaveFocus()
    expect(receiveButton()).toBeDisabled()
  })

  it('sends the quantity with every detail, then closes', async () => {
    const user = userEvent.setup()
    const { onReceive, onClose } = renderModal()

    await user.type(screen.getByLabelText('Quantity'), '10')
    await user.type(screen.getByLabelText('Expiry date'), '2099-03-31')
    await user.type(screen.getByLabelText('Lot number'), '  LOT-42 ')
    await user.type(screen.getByLabelText('Unit cost (Baht)'), '12.50')
    await user.click(receiveButton())

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(onReceive).toHaveBeenCalledTimes(1)
    expect(onReceive).toHaveBeenCalledWith({
      productId: 'p1',
      quantity: 10,
      expiryDate: '2099-03-31',
      lotNumber: 'LOT-42',
      unitCostCents: 1250
    })
  })

  it('sends null for a blank expiry date, lot number and unit cost', async () => {
    const user = userEvent.setup()
    const { onReceive } = renderModal()

    await user.type(screen.getByLabelText('Quantity'), '3')
    await user.click(receiveButton())

    await waitFor(() =>
      expect(onReceive).toHaveBeenCalledWith({
        productId: 'p1',
        quantity: 3,
        expiryDate: null,
        lotNumber: null,
        unitCostCents: null
      })
    )
  })

  it.each([
    ['Quantity', ''],
    ['Quantity', '0'],
    ['Quantity', '-2'],
    ['Quantity', '1.5'],
    ['Unit cost (Baht)', '-1'],
    ['Unit cost (Baht)', '12.345'],
    ['Unit cost (Baht)', 'abc']
  ])('disables Receive when %s is "%s"', async (label, value) => {
    const user = userEvent.setup()
    const { onReceive } = renderModal()
    await user.type(screen.getByLabelText('Quantity'), '5')
    expect(receiveButton()).toBeEnabled()

    await user.clear(screen.getByLabelText(label))
    if (value) {
      await user.type(screen.getByLabelText(label), value)
    }

    expect(receiveButton()).toBeDisabled()
    await user.type(screen.getByLabelText(label), '{Enter}')
    expect(onReceive).not.toHaveBeenCalled()
  })

  it('warns about a past expiry date but still receives', async () => {
    const user = userEvent.setup()
    const { onReceive } = renderModal()

    await user.type(screen.getByLabelText('Quantity'), '2')
    await user.type(screen.getByLabelText('Expiry date'), '2020-01-01')

    expect(screen.getByText('This date has already passed')).toBeInTheDocument()
    expect(receiveButton()).toBeEnabled()
    await user.click(receiveButton())
    await waitFor(() =>
      expect(onReceive).toHaveBeenCalledWith(expect.objectContaining({ expiryDate: '2020-01-01' }))
    )
  })

  it('calls onReceive once on a double click and blocks closing while saving', async () => {
    const user = userEvent.setup()
    const pending = deferred<ProductRecord>()
    const { onReceive, onClose, container } = renderModal()
    onReceive.mockReturnValue(pending.promise)
    await user.type(screen.getByLabelText('Quantity'), '5')

    const button = receiveButton()
    await user.dblClick(button)

    expect(onReceive).toHaveBeenCalledTimes(1)
    expect(button).toBeDisabled()
    await user.keyboard('{Escape}')
    await user.click(container.querySelector('.modal-backdrop') as HTMLElement)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(onClose).not.toHaveBeenCalled()

    pending.resolve({ ...catFood, stock: 9 })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('calls onReceive once when Enter is pressed twice in a field', async () => {
    const user = userEvent.setup()
    const { onReceive } = renderModal()
    onReceive.mockReturnValue(deferred<ProductRecord>().promise)

    await user.type(screen.getByLabelText('Quantity'), '5')
    await user.keyboard('{Enter}{Enter}')

    expect(onReceive).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  })

  it('shows the error from the main process in the dialog and stays open', async () => {
    const user = userEvent.setup()
    const { onReceive, onClose } = renderModal()
    // Already cleaned, as useProducts().receive rethrows it.
    onReceive.mockRejectedValue(new Error('Cat Food A 1kg is inactive and cannot be received'))

    await user.type(screen.getByLabelText('Quantity'), '5')
    await user.click(receiveButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Cat Food A 1kg is inactive and cannot be received'
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(receiveButton()).toBeEnabled()
  })

  it('shows the error message exactly as onReceive gives it, even when it starts with "Word:"', async () => {
    const user = userEvent.setup()
    const { onReceive } = renderModal()
    onReceive.mockRejectedValue(new Error('Promo: Cat Food is inactive and cannot be received'))

    await user.type(screen.getByLabelText('Quantity'), '5')
    await user.click(receiveButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Promo: Cat Food is inactive and cannot be received$/
    )
  })

  it('calls onClose on Cancel, on Escape and on a backdrop click, but not on a click inside', async () => {
    const user = userEvent.setup()
    const { onClose, container } = renderModal()

    await user.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.keyboard('{Escape}')
    await user.click(container.querySelector('.modal-backdrop') as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(3)
  })
})
