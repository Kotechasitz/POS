import { ipcMain, dialog } from 'electron'
import type Database from 'better-sqlite3'
import {
  getBackupFolder,
  getBackupStatus,
  assertUsableBackupFolder,
  replaceLastOutcome,
  writeBackupSettings
} from '../backup/backup-settings'
import {
  listBackups,
  needsStartupBackup,
  restoreBackup,
  startBackup,
  RestoreSwapError,
  QUIT_BACKUP_TIMEOUT_MS,
  type BackupJob
} from '../backup/backup-service'
import type { BackupInfo, BackupOutcome, BackupStatus } from '../../shared/backup'

// Unlike the other register*Handlers functions this takes plain paths and callbacks instead of
// reading them from the Electron app: the backup code moves and replaces files, so tests must be
// able to point it at temp folders and never at the real dev.db / dev-product-images.
export interface BackupHandlerDeps {
  sqlite: Database.Database
  closeDb: () => void
  dbPath: string
  imagesDir: string
  settingsPath: string
  defaultFolder: string
  relaunch: () => void
  timeoutMs?: number
}

export function registerBackupHandlers(deps: BackupHandlerDeps): {
  backupOnQuit: () => Promise<void>
  backupOnStartup: (lastDataWrite: number | null, isAfterRestore: boolean) => Promise<void>
  isRestoring: () => boolean
} {
  const { sqlite, closeDb, dbPath, imagesDir, settingsPath, defaultFolder, relaunch } = deps
  const timeoutMs = deps.timeoutMs ?? QUIT_BACKUP_TIMEOUT_MS
  const backupFolder = (): string => getBackupFolder(settingsPath, defaultFolder)
  // One backup or restore at a time; stays 'restore' once a restore has closed the database.
  let busy: 'backup' | 'restore' | null = null
  // True from the restore call until the process ends; only a failure before the swap clears it.
  // The quit, window-close and reload guards read this through isRestoring().
  let restoring = false
  // The startup backup, settling only when its copy has really stopped (after a timeout too).
  let startupBackup: Promise<void> | null = null

  // Records the outcome as soon as it is known; `busy` stays set until the copy really stops, so
  // a restore or another backup can never run alongside a timed-out one. A copy that finishes
  // after its timeout was recorded replaces that outcome with what really happened: the backup
  // it made, or the real error.
  function recordBackup(backupRoot: string): BackupJob {
    busy = 'backup'
    const job = startBackup({ sqlite, imagesDir, backupRoot, timeoutMs })
    const outcome = job.outcome.then((first) => {
      writeBackupSettings(settingsPath, { lastOutcome: first })
      return first
    })
    const finished = Promise.all([outcome.catch(() => null), job.finished]).then(
      ([first, final]) => {
        busy = null
        if (first !== null && first !== final) {
          try {
            replaceLastOutcome(settingsPath, first, final)
          } catch {
            // The settings file can't be written; the timeout outcome stays recorded.
          }
        }
        return final
      }
    )
    return { outcome, finished }
  }

  // Waits at most one timeout in all. While the startup backup still runs it is the quit's backup;
  // anything written after its snapshot makes the next launch back up.
  async function backupOnQuit(): Promise<void> {
    if (startupBackup) {
      let timer: NodeJS.Timeout | undefined
      await Promise.race([
        startupBackup,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
        })
      ])
      clearTimeout(timer)
      return
    }
    if (busy) {
      return
    }
    await recordBackup(backupFolder()).outcome
  }

  // Windows sends no before-quit on shutdown, restart or logout, so the quit backup alone can miss
  // a whole day. Never rejects: a failure is recorded as lastOutcome, or dropped if even that
  // write fails. The restore that caused a relaunch already took a safety backup.
  function backupOnStartup(lastDataWrite: number | null, isAfterRestore: boolean): Promise<void> {
    if (busy || isAfterRestore) {
      return Promise.resolve()
    }
    busy = 'backup'
    startupBackup = (async () => {
      const backupRoot = backupFolder()
      if (await needsStartupBackup(backupRoot, lastDataWrite).catch(() => true)) {
        await recordBackup(backupRoot).finished
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        busy = null
        startupBackup = null
      })
    return startupBackup
  }

  ipcMain.handle('backup:getStatus', (): BackupStatus =>
    getBackupStatus(settingsPath, defaultFolder)
  )

  ipcMain.handle('backup:chooseFolder', async (): Promise<BackupStatus | null> => {
    const result = await dialog.showOpenDialog({
      title: 'Select backup folder',
      defaultPath: backupFolder(),
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    assertUsableBackupFolder(result.filePaths[0], imagesDir)
    writeBackupSettings(settingsPath, { folder: result.filePaths[0] })
    return getBackupStatus(settingsPath, defaultFolder)
  })

  ipcMain.handle('backup:list', (): Promise<BackupInfo[]> => listBackups(backupFolder()))

  ipcMain.handle('backup:restore', async (_event, name: unknown): Promise<void> => {
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new Error(`Invalid backup name: ${String(name)}`)
    }
    if (busy === 'backup') {
      throw new Error(
        'A backup is still being copied to the backup folder. Try again in a few minutes.'
      )
    }
    if (busy === 'restore') {
      throw new Error('A restore is already running. Wait for it to finish.')
    }
    busy = 'restore'
    restoring = true
    let safetyOutcome: BackupOutcome
    try {
      safetyOutcome = await restoreBackup({
        name,
        backupRoot: backupFolder(),
        dbPath,
        imagesDir,
        sqlite,
        closeDb
      })
    } catch (err) {
      if (err instanceof RestoreSwapError) {
        // The database is already closed, so nothing else can work: record why and restart.
        try {
          writeBackupSettings(settingsPath, {
            lastOutcome: {
              at: new Date().toISOString(),
              success: false,
              path: null,
              error: err.message
            }
          })
        } finally {
          relaunch()
        }
      } else {
        busy = null
        restoring = false
      }
      throw err
    }
    // The data is already replaced: a settings write error must not stop the restart.
    try {
      writeBackupSettings(settingsPath, { lastOutcome: safetyOutcome })
    } finally {
      relaunch()
    }
  })

  return { backupOnQuit, backupOnStartup, isRestoring: () => restoring }
}
