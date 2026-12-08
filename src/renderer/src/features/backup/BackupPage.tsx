import { useState } from 'react'
import { useBackup } from './useBackup'
import RestoreBackupModal from './RestoreBackupModal'
import { BACKUP_KEEP_COUNT, type BackupInfo, type BackupOutcome } from '../../../../shared/backup'
import { formatDateTime } from '../../lib/formatDate'
import { toUserMessage } from '../../lib/ipcError'

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(1)} ${units[unit]}`
}

function LastBackup({ outcome }: { outcome: BackupOutcome | null }): React.JSX.Element {
  if (!outcome) {
    return <p>No backup yet. A backup is made automatically when the app opens and closes.</p>
  }
  // Close, startup or a restore can set it: no trigger claim, and the error text as given.
  if (!outcome.success) {
    return (
      <p role="alert" className="alert alert-danger">
        {`${formatDateTime(outcome.at)}: ${outcome.error ?? 'Backup failed'}`}
      </p>
    )
  }
  return <p className="alert alert-success">{formatDateTime(outcome.at)}</p>
}

function BackupPage(): React.JSX.Element {
  const { status, backups, loading, error, reload } = useBackup()
  const [choosingFolder, setChoosingFolder] = useState(false)
  const [folderError, setFolderError] = useState<string | null>(null)
  const [restoreTarget, setRestoreTarget] = useState<BackupInfo | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [restoreError, setRestoreError] = useState<string | null>(null)

  async function handleChangeFolder(): Promise<void> {
    setChoosingFolder(true)
    setFolderError(null)
    try {
      const chosen = await window.api.backup.chooseFolder()
      if (chosen) {
        await reload()
      }
    } catch (err) {
      setFolderError(toUserMessage(err))
    } finally {
      setChoosingFolder(false)
    }
  }

  function handleRestoreClick(backup: BackupInfo): void {
    setRestoreError(null)
    setRestoreTarget(backup)
  }

  function handleRestoreCancel(): void {
    setRestoreTarget(null)
  }

  async function handleRestoreConfirm(): Promise<void> {
    if (!restoreTarget) {
      return
    }
    setRestoring(true)
    setRestoreError(null)
    try {
      // On success this never resolves: the app exits and relaunches, so the
      // busy state is deliberately never cleared on that path. The Stock Count draft is
      // cleared on that relaunch (main.tsx), only if the data was actually replaced.
      await window.api.backup.restore(restoreTarget.name)
    } catch (err) {
      setRestoreError(toUserMessage(err))
      setRestoring(false)
    }
  }

  return (
    <div className="products-page">
      <div className="products-header">
        <h1>Backup</h1>
      </div>

      {error && (
        <p role="alert" className="alert alert-danger">
          {error}
        </p>
      )}

      {loading && !status ? (
        <div className="loading-row">
          <span className="spinner" aria-hidden="true" />
          Loading backups…
        </div>
      ) : (
        status && (
          <>
            <section className="dashboard-panel" aria-labelledby="backup-folder-title">
              <h2 id="backup-folder-title">Backup folder</h2>
              <p className="cell-barcode">{status.folder}</p>
              {status.isDefaultFolder && (
                <p className="sale-detail-meta">
                  Default folder on this computer. Choose a folder on another drive or a synced
                  cloud folder (Google Drive / OneDrive) to protect against computer failure.
                </p>
              )}
              {folderError && (
                <p role="alert" className="alert alert-danger">
                  {folderError}
                </p>
              )}
              <div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleChangeFolder}
                  disabled={choosingFolder || restoring}
                >
                  Change folder
                </button>
              </div>
            </section>

            <section className="dashboard-panel" aria-labelledby="last-backup-title">
              <h2 id="last-backup-title">Last backup</h2>
              <LastBackup outcome={status.lastOutcome} />
              <p className="sale-detail-meta">{`Only the ${BACKUP_KEEP_COUNT} newest backups are kept.`}</p>
            </section>

            <div className="products-card">
              {backups.length === 0 ? (
                <div className="empty-state">
                  <h2>No backups in this folder.</h2>
                </div>
              ) : (
                <table className="products-table">
                  <thead>
                    <tr>
                      <th>Date &amp; Time</th>
                      <th className="col-stock">Size</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {backups.map((backup) => (
                      <tr key={backup.name}>
                        <td>{formatDateTime(backup.createdAt)}</td>
                        <td className="cell-stock">{formatSize(backup.sizeBytes)}</td>
                        <td className="cell-actions">
                          <button
                            type="button"
                            className="btn btn-secondary"
                            aria-label={`Restore backup from ${formatDateTime(backup.createdAt)}`}
                            onClick={() => handleRestoreClick(backup)}
                            disabled={restoring}
                          >
                            Restore
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )
      )}

      {restoreTarget && (
        <RestoreBackupModal
          backup={restoreTarget}
          restoring={restoring}
          error={restoreError}
          onConfirm={handleRestoreConfirm}
          onCancel={handleRestoreCancel}
        />
      )}
    </div>
  )
}

export default BackupPage
