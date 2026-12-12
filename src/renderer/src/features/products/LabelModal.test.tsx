import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LabelModal from './LabelModal'
import type { ProductRecord } from '../../../../shared/product'
import type { PrintResult } from '../../../../shared/receipt'

const catFood: ProductRecord = {
  id: 'p1',
  barcode: '8851234567890',
  name: 'Cat Food 1 kg',
  priceCents: 8500,
  stock: 4,
  isActive: true,
  categoryId: null,
  imagePath: null,
  createdAt: '',
  updatedAt: ''
}

const rangeMessage = 'Enter a whole number from 1 to 50'

let print: ReturnType<typeof vi.fn>
let savePdf: ReturnType<typeof vi.fn>

beforeEach(() => {
  print = vi.fn().mockResolvedValue({ status: 'PRINTED' })
  savePdf = vi
    .fn()
    .mockResolvedValue({ status: 'SAVED', path: 'C:\\Labels\\label-8851234567890.pdf' })
  window.api = { labels: { print, savePdf } } as unknown as Window['api']
})

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function renderModal(onClose = vi.fn()): ReturnType<typeof render> {
  return render(<LabelModal product={catFood} onClose={onClose} />)
}

const copiesField = (): HTMLElement => screen.getByLabelText('Copies')
const printButton = (): HTMLElement => screen.getByRole('button', { name: 'Print' })
const savePdfButton = (): HTMLElement => screen.getByRole('button', { name: 'Save PDF' })

async function setCopies(user: ReturnType<typeof userEvent.setup>, value: string): Promise<void> {
  await user.clear(copiesField())
  if (value !== '') {
    await user.type(copiesField(), value)
  }
}

describe('LabelModal', () => {
  it('prints with the product id and the copies and reports how many labels were sent', async () => {
    const user = userEvent.setup()
    renderModal()

    const dialog = screen.getByRole('dialog', { name: 'Print label — Cat Food 1 kg' })
    expect(dialog).toHaveTextContent('8851234567890')
    expect(copiesField()).toHaveValue(1)
    await setCopies(user, '3')
    await user.click(printButton())

    expect(await screen.findByRole('status')).toHaveTextContent(
      /^Sent 3 label\(s\) to the printer$/
    )
    expect(print).toHaveBeenCalledWith('p1', 3)
    expect(savePdf).not.toHaveBeenCalled()
  })

  it('disables Print for 0, 51, 1.5 and an empty field', async () => {
    const user = userEvent.setup()
    renderModal()

    for (const value of ['0', '51', '1.5', '']) {
      await setCopies(user, value)
      expect(printButton()).toBeDisabled()
      expect(screen.getByText(rangeMessage)).toBeInTheDocument()
      // Save PDF writes one label, so the copies field doesn't hold it back.
      expect(savePdfButton()).toBeEnabled()
    }

    await setCopies(user, '50')
    expect(printButton()).toBeEnabled()
    expect(screen.queryByText(rangeMessage)).not.toBeInTheDocument()
    await setCopies(user, '0')
    await user.type(copiesField(), '{Enter}')
    expect(print).not.toHaveBeenCalled()
  })

  it('shows the failure message when the barcode cannot be printed', async () => {
    const user = userEvent.setup()
    print.mockResolvedValue({
      status: 'FAILED',
      message: 'This barcode is too long to print on 58 mm paper; try 80 mm paper'
    })
    renderModal()

    await user.click(printButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^This barcode is too long to print on 58 mm paper; try 80 mm paper$/
    )
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('does not show an error when the print dialog is cancelled', async () => {
    const user = userEvent.setup()
    print.mockResolvedValue({ status: 'CANCELLED' })
    renderModal()

    await user.click(printButton())

    await vi.waitFor(() => expect(printButton()).toBeEnabled())
    expect(print).toHaveBeenCalledWith('p1', 1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('saves a PDF and shows the saved path', async () => {
    const user = userEvent.setup()
    renderModal()

    await user.click(savePdfButton())

    expect(await screen.findByRole('status')).toHaveTextContent(
      /^Saved to C:\\Labels\\label-8851234567890\.pdf$/
    )
    expect(savePdf).toHaveBeenCalledWith('p1')
    expect(print).not.toHaveBeenCalled()
  })

  it('shows a clean message when labels.print rejects', async () => {
    const user = userEvent.setup()
    print.mockRejectedValue(
      new Error(
        "Error invoking remote method 'labels:print': TypeError: Copies must be a whole number from 1 to 50, got 51"
      )
    )
    renderModal()

    await user.click(printButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Copies must be a whole number from 1 to 50, got 51$/
    )
  })

  it('shows an error when the printer is reported as not configured', async () => {
    const user = userEvent.setup()
    savePdf.mockResolvedValue({ status: 'NOT_CONFIGURED' })
    renderModal()

    await user.click(savePdfButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Label printing is not set up. Check the receipt settings.'
    )
  })

  it('disables every button and ignores Escape while printing', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const pending = deferred<PrintResult>()
    print.mockReturnValue(pending.promise)
    renderModal(onClose)

    await user.click(printButton())

    expect(screen.getByRole('button', { name: 'Printing…' })).toBeDisabled()
    expect(savePdfButton()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled()
    expect(copiesField()).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Printing…' }))
    expect(print).toHaveBeenCalledTimes(1)

    pending.resolve({ status: 'PRINTED' })
    await screen.findByRole('status')
    expect(printButton()).toBeEnabled()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onClose from the Close button', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderModal(onClose)

    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
