import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MembersPage from './MembersPage'
import type { MemberRecord } from '../../../../shared/member'

const somchai: MemberRecord = {
  id: 'm-1',
  phone: '0812345678',
  name: 'Somchai',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z'
}

const malee: MemberRecord = {
  id: 'm-2',
  phone: '021234567',
  name: 'Malee',
  createdAt: '2026-12-02T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z'
}

function listMock(): ReturnType<typeof vi.fn> {
  return window.api.members.list as ReturnType<typeof vi.fn>
}

describe('MembersPage', () => {
  beforeEach(() => {
    window.api = {
      members: {
        list: vi.fn().mockResolvedValue([somchai, malee]),
        create: vi.fn(),
        update: vi.fn(),
        findByPhone: vi.fn()
      }
    } as unknown as Window['api']
  })

  it('lists members with phone, name and joined date, and no delete action', async () => {
    render(<MembersPage />)

    const row = (await screen.findByRole('cell', { name: 'Somchai' })).closest('tr') as HTMLElement
    expect(within(row).getByRole('cell', { name: '0812345678' })).toBeInTheDocument()
    expect(
      within(row).getByRole('cell', {
        name: new Date(somchai.createdAt).toLocaleDateString()
      })
    ).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Malee' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
  })

  it('shows an empty state when there are no members', async () => {
    listMock().mockResolvedValue([])
    render(<MembersPage />)

    expect(await screen.findByText('No members yet')).toBeInTheDocument()
  })

  it('searches by what is typed and shows a no-match state', async () => {
    const user = userEvent.setup()
    render(<MembersPage />)
    await screen.findByRole('cell', { name: 'Somchai' })

    listMock().mockResolvedValue([])
    await user.type(screen.getByLabelText('Search by phone or name'), 'xyz')

    await waitFor(() => expect(listMock()).toHaveBeenLastCalledWith('xyz'))
    expect(await screen.findByText('No matching members')).toBeInTheDocument()
  })

  it('keeps the current rows on screen while a search reloads, instead of a spinner', async () => {
    const user = userEvent.setup()
    render(<MembersPage />)
    await screen.findByRole('cell', { name: 'Somchai' })
    let resolveSearch: (members: MemberRecord[]) => void = () => {}
    listMock().mockReturnValue(
      new Promise<MemberRecord[]>((resolve) => {
        resolveSearch = resolve
      })
    )

    await user.type(screen.getByLabelText('Search by phone or name'), 'm')

    expect(listMock()).toHaveBeenLastCalledWith('m')
    expect(screen.getByRole('cell', { name: 'Somchai' })).toBeInTheDocument()
    expect(screen.queryByText('Loading members…')).not.toBeInTheDocument()

    resolveSearch([malee])
    await waitFor(() =>
      expect(screen.queryByRole('cell', { name: 'Somchai' })).not.toBeInTheDocument()
    )
    expect(screen.getByRole('cell', { name: 'Malee' })).toBeInTheDocument()
  })

  it('shows an error when the list fails to load', async () => {
    listMock().mockRejectedValue(
      new Error("Error invoking remote method 'members:list': Error: Database is locked")
    )
    render(<MembersPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Database is locked')
    expect(screen.queryByText('No members yet')).not.toBeInTheDocument()
  })

  it('adds a member and reloads the list', async () => {
    const user = userEvent.setup()
    const added: MemberRecord = { ...somchai, id: 'm-3', phone: '0899999999', name: 'Nok' }
    ;(window.api.members.create as ReturnType<typeof vi.fn>).mockResolvedValue(added)
    render(<MembersPage />)
    await screen.findByRole('cell', { name: 'Somchai' })

    await user.click(screen.getByRole('button', { name: 'Add Member' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Member' })
    listMock().mockResolvedValue([somchai, malee, added])
    await user.type(within(dialog).getByLabelText('Phone'), '089-999-9999')
    await user.type(within(dialog).getByLabelText('Name'), 'Nok')
    await user.click(within(dialog).getByRole('button', { name: 'Add' }))

    expect(window.api.members.create).toHaveBeenCalledWith({ phone: '089-999-9999', name: 'Nok' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('cell', { name: 'Nok' })).toBeInTheDocument()
  })

  it('keeps the form open and shows the main-process message when adding fails', async () => {
    const user = userEvent.setup()
    ;(window.api.members.create as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        "Error invoking remote method 'members:create': MemberPhoneTakenError: Phone 0812345678 is already registered"
      )
    )
    render(<MembersPage />)
    await screen.findByRole('cell', { name: 'Somchai' })

    await user.click(screen.getByRole('button', { name: 'Add Member' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Phone'), '0812345678')
    await user.type(within(dialog).getByLabelText('Name'), 'Someone')
    await user.click(within(dialog).getByRole('button', { name: 'Add' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Phone 0812345678 is already registered'
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Someone')
  })

  it('edits a member with the current values filled in', async () => {
    const user = userEvent.setup()
    ;(window.api.members.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...somchai,
      name: 'Somchai K.'
    })
    render(<MembersPage />)
    await screen.findByRole('cell', { name: 'Somchai' })

    await user.click(screen.getByRole('button', { name: 'Edit Somchai' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit Member' })
    expect(within(dialog).getByLabelText('Phone')).toHaveValue('0812345678')
    const nameInput = within(dialog).getByLabelText('Name')
    expect(nameInput).toHaveValue('Somchai')

    await user.clear(nameInput)
    await user.type(nameInput, 'Somchai K.')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    expect(window.api.members.update).toHaveBeenCalledWith('m-1', {
      phone: '0812345678',
      name: 'Somchai K.'
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('shows the message when an edit is rejected', async () => {
    const user = userEvent.setup()
    ;(window.api.members.update as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        "Error invoking remote method 'members:update': MemberValidationError: Member name is required"
      )
    )
    render(<MembersPage />)
    await screen.findByRole('cell', { name: 'Somchai' })

    await user.click(screen.getByRole('button', { name: 'Edit Somchai' }))
    const dialog = await screen.findByRole('dialog')
    await user.clear(within(dialog).getByLabelText('Name'))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Member name is required')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('closes the form with Escape without saving', async () => {
    const user = userEvent.setup()
    render(<MembersPage />)
    await screen.findByRole('cell', { name: 'Somchai' })

    await user.click(screen.getByRole('button', { name: 'Add Member' }))
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.api.members.create).not.toHaveBeenCalled()
  })

  it('disables Add while a save is in flight', async () => {
    const user = userEvent.setup()
    ;(window.api.members.create as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise<MemberRecord>(() => {})
    )
    render(<MembersPage />)
    await screen.findByRole('cell', { name: 'Somchai' })

    await user.click(screen.getByRole('button', { name: 'Add Member' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Phone'), '0899999999')
    await user.type(within(dialog).getByLabelText('Name'), 'Nok')
    await user.click(within(dialog).getByRole('button', { name: 'Add' }))

    expect(await within(dialog).findByRole('button', { name: 'Saving…' })).toBeDisabled()
  })
})
