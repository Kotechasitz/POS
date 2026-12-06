import { describe, it, expect, vi, type Mock } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PaymentMethodModal, { type PaymentMethodModalProps } from './PaymentMethodModal'

const SUSPICIOUS_MESSAGE =
  'Cash received looks wrong (change over ฿10,000 or a leading zero) — enter it again'

describe('PaymentMethodModal', () => {
  it('renders a button for each payment method', () => {
    render(
      <PaymentMethodModal
        submitting={false}
        totalCents={4000}
        onSelect={vi.fn()}
        onCancel={vi.fn()}
      />
    )

    expect(screen.getByRole('button', { name: 'Cash' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'QR' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Card' })).toBeInTheDocument()
  })

  it('calls onSelect with the chosen method', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(
      <PaymentMethodModal
        submitting={false}
        totalCents={4000}
        onSelect={onSelect}
        onCancel={vi.fn()}
      />
    )

    await user.click(screen.getByRole('button', { name: 'QR' }))

    expect(onSelect).toHaveBeenCalledWith('QR')
  })

  it('calls onCancel when the Cancel button is clicked', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    render(
      <PaymentMethodModal
        submitting={false}
        totalCents={4000}
        onSelect={vi.fn()}
        onCancel={onCancel}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('calls onCancel when Escape is pressed', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    render(
      <PaymentMethodModal
        submitting={false}
        totalCents={4000}
        onSelect={vi.fn()}
        onCancel={onCancel}
      />
    )

    await user.keyboard('{Escape}')

    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('disables every button and ignores Escape while submitting', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    render(
      <PaymentMethodModal
        submitting={true}
        totalCents={4000}
        onSelect={vi.fn()}
        onCancel={onCancel}
      />
    )

    expect(screen.getByRole('button', { name: 'Cash' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'QR' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Card' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()

    await user.keyboard('{Escape}')
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('does not call onCancel when clicking inside the dialog panel', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    render(
      <PaymentMethodModal
        submitting={false}
        totalCents={4000}
        onSelect={vi.fn()}
        onCancel={onCancel}
      />
    )

    await user.click(screen.getByRole('dialog'))

    expect(onCancel).not.toHaveBeenCalled()
  })

  it('calls onCancel when the backdrop is clicked', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    render(
      <PaymentMethodModal
        submitting={false}
        totalCents={4000}
        onSelect={vi.fn()}
        onCancel={onCancel}
      />
    )

    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('PaymentMethodModal cash step', () => {
  async function openCashStep(totalCents = 4000): Promise<{
    user: ReturnType<typeof userEvent.setup>
    onSelect: Mock<PaymentMethodModalProps['onSelect']>
    onCancel: Mock<PaymentMethodModalProps['onCancel']>
    rerender: ReturnType<typeof render>['rerender']
  }> {
    const user = userEvent.setup()
    const onSelect = vi.fn<PaymentMethodModalProps['onSelect']>()
    const onCancel = vi.fn<PaymentMethodModalProps['onCancel']>()
    const { rerender } = render(
      <PaymentMethodModal
        submitting={false}
        totalCents={totalCents}
        onSelect={onSelect}
        onCancel={onCancel}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Cash' }))
    return { user, onSelect, onCancel, rerender }
  }

  it('opens the cash step without completing the sale', async () => {
    const { onSelect } = await openCashStep()

    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Cash Payment' })).toBeInTheDocument()
    expect(screen.getByLabelText('Cash received')).toHaveFocus()
    expect(screen.getByLabelText('Change')).toHaveTextContent('—')
    expect(screen.getByLabelText('Total')).toHaveTextContent('฿40.00')
  })

  it('shows the change and confirms with Enter', async () => {
    const { user, onSelect } = await openCashStep()

    await user.type(screen.getByLabelText('Cash received'), '100')
    expect(screen.getByLabelText('Change')).toHaveTextContent('฿60.00')

    await user.keyboard('{Enter}')

    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith('CASH', 10000)
  })

  it('quick amounts fill the field and keep focus on it', async () => {
    const { user, onSelect } = await openCashStep(15000)
    const field = screen.getByLabelText('Cash received')

    expect(screen.getByRole('button', { name: '฿100' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: '฿500' }))
    expect(field).toHaveValue('500')
    expect(field).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Exact' }))
    expect(field).toHaveValue('150.00')
    expect(field).toHaveFocus()
    expect(onSelect).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onSelect).toHaveBeenCalledWith('CASH', 15000)
  })

  it('does not complete the sale when the cash is short', async () => {
    const { user, onSelect } = await openCashStep()

    await user.type(screen.getByLabelText('Cash received'), '10')
    await user.click(screen.getByRole('button', { name: 'Confirm' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Cash received is less than the total')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('clears a scanned barcode and warns', async () => {
    const { user, onSelect } = await openCashStep()

    await user.type(screen.getByLabelText('Cash received'), '8850999320014{Enter}')

    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Cash received')).toHaveValue('')
    expect(screen.getByRole('alert')).toHaveTextContent(SUSPICIOUS_MESSAGE)
  })

  it('clears a scanned EAN-8 with leading zeros and warns', async () => {
    const { user, onSelect } = await openCashStep(100)

    await user.type(screen.getByLabelText('Cash received'), '00001234{Enter}')

    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Cash received')).toHaveValue('')
    expect(screen.getByRole('alert')).toHaveTextContent(SUSPICIOUS_MESSAGE)
  })

  it('two barcodes scanned back to back do not complete the sale', async () => {
    const { user, onSelect } = await openCashStep()

    await user.type(screen.getByLabelText('Cash received'), '88509993200148850999320014{Enter}')

    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(SUSPICIOUS_MESSAGE)
  })

  it('a scan while the Confirm button has focus does not complete the sale', async () => {
    const { user, onSelect } = await openCashStep()

    screen.getByRole('button', { name: 'Confirm' }).focus()
    await user.keyboard('8850999320014{Enter}')

    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(SUSPICIOUS_MESSAGE)
  })

  it('a scan after pressing a quick amount does not complete the sale', async () => {
    const { user, onSelect } = await openCashStep()

    await user.click(screen.getByRole('button', { name: 'Exact' }))
    await user.keyboard('8850999320014{Enter}')

    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Cash received')).toHaveValue('')
    expect(screen.getByRole('alert')).toHaveTextContent(SUSPICIOUS_MESSAGE)
  })

  it('typing after a quick amount replaces it', async () => {
    const { user, onSelect } = await openCashStep()

    await user.click(screen.getByRole('button', { name: '฿500' }))
    await user.keyboard('200{Enter}')

    expect(onSelect).toHaveBeenCalledWith('CASH', 20000)
  })

  it('warns when the text is not a number', async () => {
    const { user, onSelect } = await openCashStep()

    await user.type(screen.getByLabelText('Cash received'), 'abc{Enter}')

    expect(screen.getByRole('alert')).toHaveTextContent('Enter the cash received as a number')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('clears the warning once the field is edited', async () => {
    const { user } = await openCashStep()

    await user.type(screen.getByLabelText('Cash received'), 'abc{Enter}')
    await user.clear(screen.getByLabelText('Cash received'))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('Escape goes back to the method choice without cancelling', async () => {
    const { user, onCancel } = await openCashStep()

    await user.keyboard('{Escape}')

    expect(screen.getByRole('button', { name: 'Cash' })).toBeInTheDocument()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('Back goes back to the method choice without cancelling', async () => {
    const { user, onCancel } = await openCashStep()

    await user.click(screen.getByRole('button', { name: 'Back' }))

    expect(screen.getByRole('button', { name: 'Cash' })).toBeInTheDocument()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('a backdrop click goes back to the method choice without cancelling', async () => {
    const { user, onCancel } = await openCashStep()

    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(screen.getByRole('button', { name: 'Cash' })).toBeInTheDocument()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('while the sale is saving, disables the buttons and ignores Enter and Escape', async () => {
    const { user, onSelect, onCancel, rerender } = await openCashStep()
    await user.type(screen.getByLabelText('Cash received'), '100')

    rerender(
      <PaymentMethodModal
        submitting={true}
        totalCents={4000}
        onSelect={onSelect}
        onCancel={onCancel}
      />
    )

    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled()
    for (const name of ['Exact', '฿100', '฿500', '฿1,000']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }

    screen.getByLabelText('Cash received').focus()
    await user.keyboard('{Enter}')
    await user.keyboard('{Escape}')

    expect(onSelect).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Cash Payment' })).toBeInTheDocument()
  })
})
