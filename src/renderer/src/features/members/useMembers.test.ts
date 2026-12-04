import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useMembers } from './useMembers'
import type { MemberRecord } from '../../../../shared/member'

const somchai: MemberRecord = {
  id: 'm-1',
  phone: '0812345678',
  name: 'Somchai',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z'
}

const malee: MemberRecord = { ...somchai, id: 'm-2', phone: '021234567', name: 'Malee' }

function listMock(): ReturnType<typeof vi.fn> {
  return window.api.members.list as ReturnType<typeof vi.fn>
}

describe('useMembers', () => {
  beforeEach(() => {
    window.api = {
      members: {
        list: vi.fn().mockResolvedValue([somchai]),
        create: vi.fn(),
        update: vi.fn(),
        findByPhone: vi.fn()
      }
    } as unknown as Window['api']
  })

  it('loads every member on mount', async () => {
    const { result } = renderHook(() => useMembers())

    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.members).toEqual([somchai])
    expect(listMock()).toHaveBeenCalledWith(undefined)
  })

  it('drops an older, slower response that lands after a newer search', async () => {
    let resolveFirst: (members: MemberRecord[]) => void = () => {}
    listMock()
      .mockReturnValueOnce(
        new Promise<MemberRecord[]>((resolve) => {
          resolveFirst = resolve
        })
      )
      .mockResolvedValueOnce([malee])
    const { result } = renderHook(() => useMembers())

    act(() => {
      result.current.setQuery('mal')
    })
    await waitFor(() => expect(result.current.members).toEqual([malee]))

    await act(async () => {
      resolveFirst([somchai])
    })

    expect(result.current.members).toEqual([malee])
  })

  it('createMember rethrows the IPC error without the Electron wrapper', async () => {
    ;(window.api.members.create as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        "Error invoking remote method 'members:create': MemberValidationError: Invalid phone number: 12"
      )
    )
    const { result } = renderHook(() => useMembers())
    await waitFor(() => expect(result.current.loading).toBe(false))

    await expect(result.current.createMember({ phone: '12', name: 'X' })).rejects.toThrow(
      /^Invalid phone number: 12$/
    )
    expect(listMock()).toHaveBeenCalledTimes(1)
  })

  it('updateMember calls the API and reloads the list', async () => {
    ;(window.api.members.update as ReturnType<typeof vi.fn>).mockResolvedValue(somchai)
    const { result } = renderHook(() => useMembers())
    await waitFor(() => expect(result.current.loading).toBe(false))

    await act(async () => {
      await result.current.updateMember('m-1', { phone: '0812345678', name: 'Somchai' })
    })

    expect(window.api.members.update).toHaveBeenCalledWith('m-1', {
      phone: '0812345678',
      name: 'Somchai'
    })
    expect(listMock()).toHaveBeenCalledTimes(2)
  })
})
