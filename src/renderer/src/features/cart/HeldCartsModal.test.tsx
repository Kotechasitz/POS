import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import HeldCartsModal from './HeldCartsModal'
import type { HeldCartSummary } from '../../../../shared/heldCart'

const held: HeldCartSummary = {
  id: 'held-1',
  label: 'Table 4',
  itemCount: 2,
  totalCents: 4000,
  heldAt: '2026-09-05T10:00:00.000Z'
}

const untitledHeld: HeldCartSummary = {
  id: 'held-2',
  label: null,
  itemCount: 0,
  totalCents: 0,
  heldAt: '2026-09-05T10:05:00.000Z'
}

describe('HeldCartsModal', () => {
  it('shows a message when there are no held carts', () => {
    render(
      <HeldCartsModal
        heldCarts={[]}
        error={null}
        onResume={vi.fn()}
        onDiscard={vi.fn()}
        onClose={vi.fn()}
        busy={false}
      />
    )
    expect(screen.getByText('No held carts.')).toBeInTheDocument()
  })

  it("shows each held cart's label, item count, and total", () => {
    render(
      <HeldCartsModal
        heldCarts={[held]}
        error={null}
        onResume={vi.fn()}
        onDiscard={vi.fn()}
        onClose={vi.fn()}
        busy={false}
      />
    )
    expect(screen.getByText('Table 4')).toBeInTheDocument()
    expect(screen.getByText(/2 item\(s\)/)).toBeInTheDocument()
    expect(screen.getByText(/฿40\.00/)).toBeInTheDocument()
  })

  it('while busy, disables every button and ignores Escape and the backdrop', async () => {
    const user = userEvent.setup()
    const onResume = vi.fn()
    const onClose = vi.fn()
    render(
      <HeldCartsModal
        heldCarts={[held, untitledHeld]}
        error={null}
        onResume={onResume}
        onDiscard={vi.fn()}
        onClose={onClose}
        busy={true}
      />
    )

    for (const button of screen.getAllByRole('button', { name: 'Resume' })) {
      expect(button).toBeDisabled()
    }
    for (const button of screen.getAllByRole('button', { name: 'Discard' })) {
      expect(button).toBeDisabled()
    }
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled()

    await user.click(screen.getAllByRole('button', { name: 'Resume' })[1])
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(onResume).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('can be closed again once it is no longer busy', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const props = {
      heldCarts: [held],
      error: null,
      onResume: vi.fn(),
      onDiscard: vi.fn(),
      onClose
    }
    const { rerender } = render(<HeldCartsModal {...props} busy={true} />)
    rerender(<HeldCartsModal {...props} busy={false} />)

    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('calls onClose when the backdrop is clicked', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <HeldCartsModal
        heldCarts={[]}
        error={null}
        onResume={vi.fn()}
        onDiscard={vi.fn()}
        onClose={onClose}
        busy={false}
      />
    )

    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows "Untitled" for a held cart with no label', () => {
    render(
      <HeldCartsModal
        heldCarts={[untitledHeld]}
        error={null}
        onResume={vi.fn()}
        onDiscard={vi.fn()}
        onClose={vi.fn()}
        busy={false}
      />
    )
    expect(screen.getByText('Untitled')).toBeInTheDocument()
  })

  it('calls onResume with the held cart id when Resume is clicked', async () => {
    const user = userEvent.setup()
    const onResume = vi.fn()
    render(
      <HeldCartsModal
        heldCarts={[held]}
        error={null}
        onResume={onResume}
        onDiscard={vi.fn()}
        onClose={vi.fn()}
        busy={false}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Resume' }))
    expect(onResume).toHaveBeenCalledWith('held-1')
  })

  it('calls onDiscard with the held cart id when Discard is clicked', async () => {
    const user = userEvent.setup()
    const onDiscard = vi.fn()
    render(
      <HeldCartsModal
        heldCarts={[held]}
        error={null}
        onResume={vi.fn()}
        onDiscard={onDiscard}
        onClose={vi.fn()}
        busy={false}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(onDiscard).toHaveBeenCalledWith('held-1')
  })

  it('shows an error message when one is given', () => {
    render(
      <HeldCartsModal
        heldCarts={[held]}
        error="Finish, clear, or hold your current cart before resuming a held one."
        onResume={vi.fn()}
        onDiscard={vi.fn()}
        onClose={vi.fn()}
        busy={false}
      />
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Finish, clear, or hold your current cart before resuming a held one.'
    )
  })

  it('calls onClose when the Close button is clicked', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <HeldCartsModal
        heldCarts={[]}
        error={null}
        onResume={vi.fn()}
        onDiscard={vi.fn()}
        onClose={onClose}
        busy={false}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onClose when Escape is pressed', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <HeldCartsModal
        heldCarts={[]}
        error={null}
        onResume={vi.fn()}
        onDiscard={vi.fn()}
        onClose={onClose}
        busy={false}
      />
    )

    await user.keyboard('{Escape}')

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
