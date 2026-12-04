import { useEffect } from 'react'
import type { BackupInfo } from '../../../../shared/backup'
import { formatDateTime } from '../../lib/formatDate'

export interface RestoreBackupModalProps {
  backup: BackupInfo
  restoring: boolean
  error: string | null
  onConfirm: () => void
  onCancel: () => void
}

function RestoreBackupModal({
  backup,
  restoring,
  error,
  onConfirm,
  onCancel
}: RestoreBackupModalProps): React.JSX.Element {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !restoring) {
        onCancel()
      }
      // The backdrop only blocks the mouse. While restoring, Tab must not reach
      // the nav behind it: a sale made before the app restarts would be lost.
      if (event.key === 'Tab' && restoring) {
        event.preventDefault()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onCancel, restoring])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget && !restoring) {
      onCancel()
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="restore-backup-title"
      >
        <h2 id="restore-backup-title">Restore Backup</h2>
        <p className="sale-detail-meta">{`Backup from ${formatDateTime(backup.createdAt)}`}</p>

        {error && (
          <p role="alert" className="alert alert-danger">
            {error}
          </p>
        )}

        {restoring ? (
          <div className="loading-row" role="status">
            <span className="spinner" aria-hidden="true" />
            Restoring… the app will restart
          </div>
        ) : (
          <p>
            Current data will be replaced by this backup. A backup of the current data is made
            first. The app will restart.
          </p>
        )}

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onCancel}
            disabled={restoring}
          >
            Cancel
          </button>
          <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={restoring}>
            {restoring ? 'Restoring…' : 'Restore'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default RestoreBackupModal
