export const BACKUP_KEEP_COUNT = 6

export interface BackupInfo {
  name: string
  createdAt: string
  sizeBytes: number
}

export interface BackupOutcome {
  at: string
  success: boolean
  path: string | null
  error: string | null
}

export interface BackupStatus {
  folder: string
  isDefaultFolder: boolean
  lastOutcome: BackupOutcome | null
}
