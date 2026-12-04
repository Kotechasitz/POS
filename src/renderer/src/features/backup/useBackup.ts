import { useCallback, useEffect, useRef, useState } from 'react'
import type { BackupInfo, BackupStatus } from '../../../../shared/backup'
import { toUserMessage } from '../../lib/ipcError'

export interface UseBackupResult {
  status: BackupStatus | null
  backups: BackupInfo[]
  loading: boolean
  error: string | null
  reload: () => Promise<void>
}

export function useBackup(): UseBackupResult {
  const [status, setStatus] = useState<BackupStatus | null>(null)
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Only the newest load may write state: a slow mount load must not
  // overwrite the folder/list fetched after the user changed folders.
  const latestRequestRef = useRef(0)

  const load = useCallback(async (requestId: number): Promise<void> => {
    try {
      const [nextStatus, nextBackups] = await Promise.all([
        window.api.backup.getStatus(),
        window.api.backup.list()
      ])
      if (requestId === latestRequestRef.current) {
        setStatus(nextStatus)
        setBackups(nextBackups)
        setError(null)
      }
    } catch (err) {
      if (requestId === latestRequestRef.current) {
        setError(toUserMessage(err))
      }
    } finally {
      if (requestId === latestRequestRef.current) {
        setLoading(false)
      }
    }
  }, [])

  const reload = useCallback(async (): Promise<void> => {
    const requestId = ++latestRequestRef.current
    setLoading(true)
    await load(requestId)
  }, [load])

  useEffect(() => {
    // `loading` already starts true, so the mount load sets no state up front.
    const requests = latestRequestRef
    void load(++requests.current)
    return () => {
      // Invalidate whatever is in flight so it never writes after unmount.
      requests.current++
    }
  }, [load])

  return { status, backups, loading, error, reload }
}
