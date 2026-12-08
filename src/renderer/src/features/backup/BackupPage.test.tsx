import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BackupPage from './BackupPage'
import { formatDateTime } from '../../lib/formatDate'
import type { BackupInfo, BackupStatus } from '../../../../shared/backup'
import { loadDraft, saveDraft, type StockCountDraft } from '../stock-count/stockCountDraft'

const DEFAULT_NOTE = /Default folder on this computer/

const status: BackupStatus = {
  folder: 'C:\\Users\\shop\\AppData\\Roaming\\pos\\backups',
  isDefaultFolder: true,
  lastOutcome: null
}

const newest: BackupInfo = {
  name: 'pos-2026-12-02.db',
  createdAt: '2026-12-02T18:00:00.000Z',
  sizeBytes: 1258291
}
const older: BackupInfo = {
  name: 'pos-2026-12-01.db',
  createdAt: '2026-12-01T18:00:00.000Z',
  sizeBytes: 512
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function api(): Window['api']['backup'] {
  return window.api.backup
}

beforeEach(() => {
  window.api = {
    backup: {
      getStatus: vi.fn().mockResolvedValue(status),
      chooseFolder: vi.fn(),
      list: vi.fn().mockResolvedValue([newest, older]),
      restore: vi.fn(() => new Promise<void>(() => {}))
    }
  } as unknown as Window['api']
})

async function renderLoaded(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  render(<BackupPage />)
  await screen.findByText(status.folder)
  return user
}

describe('BackupPage', () => {
  it('shows a loading state, then the folder', async () => {
    render(<BackupPage />)

    expect(screen.getByText('Loading backups…')).toBeInTheDocument()
    expect(await screen.findByText(status.folder)).toBeInTheDocument()
    expect(screen.queryByText('Loading backups…')).not.toBeInTheDocument()
  })

  it('shows a load error', async () => {
    vi.mocked(api().getStatus).mockRejectedValue(
      new Error("Error invoking remote method 'backup:getStatus': Error: disk offline")
    )
    render(<BackupPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('disk offline')
    expect(screen.getByRole('alert')).not.toHaveTextContent('invoking remote method')
  })

  describe('backup folder', () => {
    it('shows the default-folder note for the default folder', async () => {
      await renderLoaded()
      expect(screen.getByText(DEFAULT_NOTE)).toBeInTheDocument()
    })

    it('hides the note for a folder the user chose', async () => {
      vi.mocked(api().getStatus).mockResolvedValue({
        ...status,
        folder: 'G:\\My Drive\\pos',
        isDefaultFolder: false
      })
      render(<BackupPage />)

      await screen.findByText('G:\\My Drive\\pos')
      expect(screen.queryByText(DEFAULT_NOTE)).not.toBeInTheDocument()
    })

    it('Change folder: on success, refreshes the status and the list', async () => {
      const user = await renderLoaded()
      const chosen: BackupStatus = {
        ...status,
        folder: 'G:\\My Drive\\pos',
        isDefaultFolder: false
      }
      vi.mocked(api().chooseFolder).mockResolvedValue(chosen)
      vi.mocked(api().getStatus).mockResolvedValue(chosen)
      vi.mocked(api().list).mockResolvedValue([])

      await user.click(screen.getByRole('button', { name: 'Change folder' }))

      expect(await screen.findByText('G:\\My Drive\\pos')).toBeInTheDocument()
      expect(screen.queryByText(DEFAULT_NOTE)).not.toBeInTheDocument()
      expect(screen.getByText('No backups in this folder.')).toBeInTheDocument()
      expect(api().list).toHaveBeenCalledTimes(2)
    })

    it('Change folder: cancelling the picker changes nothing', async () => {
      const user = await renderLoaded()
      vi.mocked(api().chooseFolder).mockResolvedValue(null)

      await user.click(screen.getByRole('button', { name: 'Change folder' }))

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Change folder' })).toBeEnabled()
      )
      expect(screen.getByText(status.folder)).toBeInTheDocument()
      expect(api().getStatus).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('Change folder: shows why a folder was refused and keeps the current one', async () => {
      const user = await renderLoaded()
      vi.mocked(api().chooseFolder).mockRejectedValue(
        new Error(
          "Error invoking remote method 'backup:chooseFolder': Error: This folder cannot be used for backups: read-only"
        )
      )

      await user.click(screen.getByRole('button', { name: 'Change folder' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This folder cannot be used for backups: read-only'
      )
      expect(screen.getByText(status.folder)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Change folder' })).toBeEnabled()
    })

    it('disables Change folder while the picker is open, so it cannot be opened twice', async () => {
      const user = await renderLoaded()
      const picker = deferred<BackupStatus | null>()
      vi.mocked(api().chooseFolder).mockReturnValue(picker.promise)

      await user.click(screen.getByRole('button', { name: 'Change folder' }))

      expect(screen.getByRole('button', { name: 'Change folder' })).toBeDisabled()
      picker.resolve(null)
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Change folder' })).toBeEnabled()
      )
      expect(api().chooseFolder).toHaveBeenCalledTimes(1)
    })
  })

  describe('last backup', () => {
    it('shows a first-run message when there is no backup yet', async () => {
      await renderLoaded()
      expect(
        screen.getByText(
          'No backup yet. A backup is made automatically when the app opens and closes.'
        )
      ).toBeInTheDocument()
      expect(screen.getByText('Only the 6 newest backups are kept.')).toBeInTheDocument()
    })

    it('shows the time of a successful backup without claiming what triggered it', async () => {
      const at = '2026-12-02T18:00:00.000Z'
      vi.mocked(api().getStatus).mockResolvedValue({
        ...status,
        lastOutcome: { at, success: true, path: 'C:\\b\\pos.db', error: null }
      })
      await renderLoaded()

      const section = screen.getByRole('region', { name: 'Last backup' })
      expect(within(section).getByText(formatDateTime(at))).toBeInTheDocument()
      expect(screen.getAllByText(/Last backup/)).toHaveLength(1)
      expect(screen.queryByText(/closed/)).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('shows a failed backup as an alert with its time and error', async () => {
      const at = '2026-12-02T18:00:00.000Z'
      vi.mocked(api().getStatus).mockResolvedValue({
        ...status,
        lastOutcome: { at, success: false, path: null, error: 'Drive G: is not connected' }
      })
      await renderLoaded()

      expect(screen.getByRole('alert')).toHaveTextContent(
        `${formatDateTime(at)}: Drive G: is not connected`
      )
    })

    it('shows a failed restore with its own message, not as "Backup failed"', async () => {
      const at = '2026-12-02T18:00:00.000Z'
      const error = 'Restore failed while replacing the data: EBUSY: resource busy or locked'
      vi.mocked(api().getStatus).mockResolvedValue({
        ...status,
        lastOutcome: { at, success: false, path: null, error }
      })
      await renderLoaded()

      expect(screen.getByRole('alert')).toHaveTextContent(`${formatDateTime(at)}: ${error}`)
      expect(screen.getByRole('alert')).not.toHaveTextContent('Backup failed')
    })

    it('falls back to "Backup failed" when a failure has no error text', async () => {
      const at = '2026-12-02T18:00:00.000Z'
      vi.mocked(api().getStatus).mockResolvedValue({
        ...status,
        lastOutcome: { at, success: false, path: null, error: null }
      })
      await renderLoaded()

      expect(screen.getByRole('alert')).toHaveTextContent(`${formatDateTime(at)}: Backup failed`)
    })
  })

  describe('backups list', () => {
    it('lists each backup newest first with its time and a readable size', async () => {
      await renderLoaded()

      const rows = screen.getAllByRole('row').slice(1)
      expect(rows).toHaveLength(2)
      expect(within(rows[0]).getByText(formatDateTime(newest.createdAt))).toBeInTheDocument()
      expect(within(rows[0]).getByText('1.2 MB')).toBeInTheDocument()
      expect(within(rows[1]).getByText('512 B')).toBeInTheDocument()
      expect(within(rows[0]).getByRole('button', { name: /^Restore backup from/ })).toBeEnabled()
    })

    it('shows an empty state when the folder has no backups', async () => {
      vi.mocked(api().list).mockResolvedValue([])
      await renderLoaded()

      expect(screen.getByText('No backups in this folder.')).toBeInTheDocument()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
    })
  })

  describe('restore', () => {
    async function openRestore(): Promise<ReturnType<typeof userEvent.setup>> {
      const user = await renderLoaded()
      await user.click(
        screen.getByRole('button', {
          name: `Restore backup from ${formatDateTime(older.createdAt)}`
        })
      )
      return user
    }

    it('asks for confirmation with the backup date and the warning, without restoring yet', async () => {
      await openRestore()

      const dialog = screen.getByRole('dialog', { name: 'Restore Backup' })
      expect(
        within(dialog).getByText(`Backup from ${formatDateTime(older.createdAt)}`)
      ).toBeInTheDocument()
      expect(
        within(dialog).getByText(
          'Current data will be replaced by this backup. A backup of the current data is made first. The app will restart.'
        )
      ).toBeInTheDocument()
      expect(api().restore).not.toHaveBeenCalled()
    })

    it('Escape and a backdrop click close the modal when not restoring', async () => {
      const user = await openRestore()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      await user.click(
        screen.getByRole('button', {
          name: `Restore backup from ${formatDateTime(older.createdAt)}`
        })
      )
      await user.click(screen.getByRole('dialog').parentElement as HTMLElement)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(api().restore).not.toHaveBeenCalled()
    })

    it('Cancel closes the modal without restoring', async () => {
      const user = await openRestore()

      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(api().restore).not.toHaveBeenCalled()
    })

    it('Confirm restores that backup by name and blocks the whole UI while it runs', async () => {
      const user = await openRestore()
      const dialog = screen.getByRole('dialog')

      await user.click(within(dialog).getByRole('button', { name: 'Restore' }))

      expect(api().restore).toHaveBeenCalledWith(older.name)
      expect(api().restore).toHaveBeenCalledTimes(1)
      expect(within(dialog).getByRole('status')).toHaveTextContent(
        'Restoring… the app will restart'
      )
      for (const button of screen.getAllByRole('button')) {
        expect(button).toBeDisabled()
      }
    })

    it('ignores Escape and backdrop clicks while restoring', async () => {
      const user = await openRestore()
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore' }))

      await user.keyboard('{Escape}')
      await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent('Restoring… the app will restart')
    })

    // A failed swap rolls back and relaunches before any error gets here, so the draft is left
    // to startup (clearDraftIfRestored), which knows whether the data was actually replaced.
    describe('Stock Count draft', () => {
      const draft: StockCountDraft = {
        startedAt: '2026-12-07T07:05:00.000Z',
        note: 'Cat food shelf',
        rows: { 'p-1': { systemQuantity: 12, countedQuantity: 10 } }
      }

      beforeEach(() => {
        localStorage.clear()
        saveDraft(draft)
      })

      it('is left as it is while the restore runs', async () => {
        let draftWhenRestoring: StockCountDraft | null | undefined
        vi.mocked(api().restore).mockImplementation(() => {
          draftWhenRestoring = loadDraft()
          return new Promise<void>(() => {})
        })
        const user = await openRestore()

        await user.click(
          within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore' })
        )

        expect(api().restore).toHaveBeenCalledTimes(1)
        expect(draftWhenRestoring).toEqual(draft)
        expect(loadDraft()).toEqual(draft)
      })

      it('is left as it is when the restore fails', async () => {
        vi.mocked(api().restore).mockRejectedValue(new Error('Backup file is corrupt'))
        const user = await openRestore()

        await user.click(
          within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore' })
        )

        await within(screen.getByRole('dialog')).findByRole('alert')
        expect(loadDraft()).toEqual(draft)
      })
    })

    it('shows a restore error in the modal and re-enables it', async () => {
      vi.mocked(api().restore).mockRejectedValue(
        new Error("Error invoking remote method 'backup:restore': Error: Backup file is corrupt")
      )
      const user = await openRestore()

      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore' }))

      const dialog = screen.getByRole('dialog')
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Backup file is corrupt')
      expect(within(dialog).getByRole('alert')).not.toHaveTextContent('invoking remote method')
      expect(within(dialog).queryByRole('status')).not.toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: 'Restore' })).toBeEnabled()
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeEnabled()

      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })
})
