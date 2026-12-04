import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useBackup } from './useBackup'
import type { BackupInfo, BackupStatus } from '../../../../shared/backup'

const oldStatus: BackupStatus = { folder: 'C:\\old', isDefaultFolder: true, lastOutcome: null }
const newStatus: BackupStatus = { folder: 'G:\\new', isDefaultFolder: false, lastOutcome: null }
const oldBackup: BackupInfo = {
  name: 'old.db',
  createdAt: '2026-12-01T00:00:00.000Z',
  sizeBytes: 1
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

beforeEach(() => {
  window.api = {
    backup: {
      getStatus: vi.fn().mockResolvedValue(oldStatus),
      chooseFolder: vi.fn(),
      list: vi.fn().mockResolvedValue([oldBackup]),
      restore: vi.fn()
    }
  } as unknown as Window['api']
})

describe('useBackup', () => {
  it('loads the status and the list on mount', async () => {
    const { result } = renderHook(() => useBackup())

    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.status).toEqual(oldStatus)
    expect(result.current.backups).toEqual([oldBackup])
    expect(result.current.error).toBeNull()
  })

  it('a slower, older load never overwrites a newer one', async () => {
    const slowStatus = deferred<BackupStatus>()
    vi.mocked(window.api.backup.getStatus)
      .mockReturnValueOnce(slowStatus.promise)
      .mockResolvedValue(newStatus)
    vi.mocked(window.api.backup.list).mockResolvedValueOnce([oldBackup]).mockResolvedValue([])
    const { result } = renderHook(() => useBackup())

    await act(() => result.current.reload())
    expect(result.current.status).toEqual(newStatus)

    await act(async () => {
      slowStatus.resolve(oldStatus)
      await slowStatus.promise
    })

    expect(result.current.status).toEqual(newStatus)
    expect(result.current.backups).toEqual([])
    expect(result.current.loading).toBe(false)
  })

  it('sets a user-facing error when loading fails', async () => {
    vi.mocked(window.api.backup.list).mockRejectedValue(
      new Error("Error invoking remote method 'backup:list': Error: boom")
    )
    const { result } = renderHook(() => useBackup())

    await waitFor(() => expect(result.current.error).toBe('boom'))
    expect(result.current.loading).toBe(false)
  })
})
