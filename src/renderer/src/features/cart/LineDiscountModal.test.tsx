import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LineDiscountModal, { type LineDiscountModalProps } from './LineDiscountModal'

function renderModal(props: Partial<LineDiscountModalProps> = {}): {
  onApply: ReturnType<typeof vi.fn>
  onCancel: ReturnType<typeof vi.fn>
} {
  const onApply = vi.fn()
  const onCancel = vi.fn()
  render(
    <LineDiscountModal
      productName="Coke"
      lineTotalCents={30000}
      discount={undefined}
      onApply={onApply}
      onCancel={onCancel}
      {...props}
    />
  )
  return { onApply, onCancel }
}

describe('LineDiscountModal', () => {
  it('names the product and starts in baht with the input focused', () => {
    renderModal()

    expect(screen.getByRole('dialog', { name: 'Item discount — Coke' })).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByLabelText('Item discount (Baht)'))
    expect(screen.getByRole('button', { name: 'Item discount in baht' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('applies a baht discount as typed', async () => {
    const user = userEvent.setup()
    const { onApply } = renderModal()

    await user.type(screen.getByLabelText('Item discount (Baht)'), '20')
    await user.click(screen.getByRole('button', { name: 'Apply' }))

    expect(onApply).toHaveBeenCalledWith({ mode: 'BAHT', input: '20' })
  })

  it('applies a percent discount, and switching mode empties the input', async () => {
    const user = userEvent.setup()
    const { onApply } = renderModal()
    await user.type(screen.getByLabelText('Item discount (Baht)'), '20')

    await user.click(screen.getByRole('button', { name: 'Item discount in percent' }))

    expect(screen.getByLabelText('Item discount (%)')).toHaveValue('')
    await user.type(screen.getByLabelText('Item discount (%)'), '10{Enter}')
    expect(onApply).toHaveBeenCalledWith({ mode: 'PERCENT', input: '10' })
  })

  it('starts from the discount already on the line', () => {
    renderModal({ discount: { mode: 'PERCENT', input: '12.5' } })

    expect(screen.getByLabelText('Item discount (%)')).toHaveValue('12.5')
  })

  it.each([
    ['BAHT', '301', 'Discount cannot exceed the line total'],
    ['PERCENT', '101', 'Discount must be a percentage between 0 and 100'],
    ['PERCENT', '05', 'Discount must be a percentage between 0 and 100'],
    ['BAHT', 'abc', 'Discount must be a non-negative number'],
    ['BAHT', '-5', 'Discount must be a non-negative number']
  ])('rejects %s %s with "%s"', async (mode, input, message) => {
    const user = userEvent.setup()
    const { onApply } = renderModal()
    if (mode === 'PERCENT') {
      await user.click(screen.getByRole('button', { name: 'Item discount in percent' }))
    }

    await user.type(screen.getByRole('textbox'), `${input}{Enter}`)

    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(onApply).not.toHaveBeenCalled()
  })

  it('accepts a discount equal to the line total', async () => {
    const user = userEvent.setup()
    const { onApply } = renderModal()

    await user.type(screen.getByLabelText('Item discount (Baht)'), '300{Enter}')

    expect(onApply).toHaveBeenCalledWith({ mode: 'BAHT', input: '300' })
  })

  it('clears the error once the input is edited', async () => {
    const user = userEvent.setup()
    renderModal()
    await user.type(screen.getByLabelText('Item discount (Baht)'), '301{Enter}')
    expect(screen.getByRole('alert')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Item discount (Baht)'), '{Backspace}')

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('rejects a scanned barcode with a leading zero', async () => {
    const user = userEvent.setup()
    const { onApply } = renderModal()

    await user.keyboard('00000003{Enter}')

    expect(screen.getByRole('alert')).toHaveTextContent('Discount must be a non-negative number')
    expect(onApply).not.toHaveBeenCalled()
  })

  it('sends scanner keys to the input even when a button has focus', async () => {
    const user = userEvent.setup()
    const { onApply, onCancel } = renderModal({ discount: { mode: 'BAHT', input: '' } })
    screen.getByRole('button', { name: 'Remove discount' }).focus()

    await user.keyboard('8850001234567{Enter}')

    expect(onApply).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Item discount (Baht)')).toHaveValue('8850001234567')
    expect(screen.getByRole('alert')).toHaveTextContent('Discount cannot exceed the line total')
  })

  it('an empty input applies no discount', async () => {
    const user = userEvent.setup()
    const { onApply } = renderModal({ discount: { mode: 'BAHT', input: '20' } })

    await user.clear(screen.getByLabelText('Item discount (Baht)'))
    await user.click(screen.getByRole('button', { name: 'Apply' }))

    expect(onApply).toHaveBeenCalledWith(null)
  })

  it('offers Remove discount only when the line has a discount', async () => {
    const user = userEvent.setup()
    const { onApply } = renderModal({ discount: { mode: 'BAHT', input: '20' } })

    await user.click(screen.getByRole('button', { name: 'Remove discount' }))
    expect(onApply).toHaveBeenCalledWith(null)
  })

  it('has no Remove discount button for a line without a discount', () => {
    renderModal()

    expect(screen.queryByRole('button', { name: 'Remove discount' })).not.toBeInTheDocument()
  })

  it('cancels on Cancel, Escape and the backdrop, but not a click inside the panel', async () => {
    const user = userEvent.setup()
    const { onApply, onCancel } = renderModal()

    await user.click(screen.getByRole('dialog'))
    expect(onCancel).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(onCancel).toHaveBeenCalledTimes(3)
    expect(onApply).not.toHaveBeenCalled()
  })
})
