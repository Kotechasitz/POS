import { describe, it, expect, vi, type Mock } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import QuantityCell, { type QuantityCellProps } from './QuantityCell'
import type { CartItem } from './cartStore'

const coke: CartItem = {
  productId: '1',
  barcode: '111',
  name: 'Coke',
  unitPriceCents: 2000,
  stock: 5,
  quantity: 2
}

function renderCell(disabled = false): {
  user: ReturnType<typeof userEvent.setup>
  onCommit: Mock<QuantityCellProps['onCommit']>
  onDone: Mock<QuantityCellProps['onDone']>
} {
  const user = userEvent.setup()
  const onCommit = vi.fn<QuantityCellProps['onCommit']>().mockReturnValue(true)
  const onDone = vi.fn<QuantityCellProps['onDone']>()
  render(
    <>
      <QuantityCell item={coke} disabled={disabled} onCommit={onCommit} onDone={onDone} />
      <button type="button">Elsewhere</button>
    </>
  )
  return { user, onCommit, onDone }
}

describe('QuantityCell', () => {
  it('opens a field with the quantity selected when pressed', async () => {
    const { user } = renderCell()

    expect(screen.getByRole('button', { name: 'Edit quantity of Coke' })).toHaveTextContent('2')
    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))

    const field = screen.getByLabelText('Quantity of Coke') as HTMLInputElement
    expect(field).toHaveFocus()
    expect(field).toHaveValue('2')
    expect(field.selectionStart).toBe(0)
    expect(field.selectionEnd).toBe(1)
  })

  it('Enter commits once and reports done once', async () => {
    const { user, onCommit, onDone } = renderCell()
    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))

    await user.keyboard('4{Enter}')

    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith('1', '4')
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(screen.queryByLabelText('Quantity of Coke')).not.toBeInTheDocument()
  })

  it('Escape cancels without committing', async () => {
    const { user, onCommit, onDone } = renderCell()
    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))

    await user.keyboard('4{Escape}')

    expect(onCommit).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(screen.queryByLabelText('Quantity of Coke')).not.toBeInTheDocument()
  })

  it('leaving the field commits without taking focus back', async () => {
    const { user, onCommit, onDone } = renderCell()
    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))

    await user.keyboard('4')
    await user.tab()

    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith('1', '4')
    expect(onDone).not.toHaveBeenCalled()
  })

  it('does not commit an unchanged value', async () => {
    const { user, onCommit, onDone } = renderCell()
    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))

    await user.keyboard('{Enter}')

    expect(onCommit).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('does not commit an unchanged value on blur either', async () => {
    const { user, onCommit } = renderCell()
    await user.click(screen.getByRole('button', { name: 'Edit quantity of Coke' }))

    await user.tab()

    expect(onCommit).not.toHaveBeenCalled()
  })

  it('cannot be opened while disabled', () => {
    renderCell(true)

    expect(screen.getByRole('button', { name: 'Edit quantity of Coke' })).toBeDisabled()
  })
})
