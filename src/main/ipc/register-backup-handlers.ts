import { ipcMain, dialog, type Session } from 'electron'
import type Database from 'better-sqlite3'
import {
  getBackupFolder,
  getBackupStatus,
  assertUsableBackupFolder,
  readBackupSettings,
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

// flushStorageData() starts the localStorage write but gives no signal when it is on disk; this
// bounds how long the restore flag waits for it.
const STORAGE_FLUSH_GRACE_MS = 10_000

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
  relaunch: (dataReplaced: boolean) => void
  restoredOnLaunch: boolean
  timeoutMs?: number
}

export function registerBackupHandlers(deps: BackupHandlerDeps): {
  backupOnQuit: () => Promise<void>
  backupOnStartup: (lastDataWrite: number | null, isAfterRestore: boolean) => Promise<void>
  isRestoring: () => boolean
  settleRestoreOnQuit: () => void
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
  // The session of a page told of the restore, once it has finished loading, so a reload after that
  // is not taken for a restore; a reload before it is, since that page may not have cleared its
  // draft yet.
  let settledSession: Session | null = null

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

  // The settings flag outlives a launch that died before any page asked; the argv marker covers a
  // settings file that can't be read (it reads as defaults) when the relaunched page asks.
  ipcMain.on('backup:restoredOnLaunch', (event) => {
    const restored =
      settledSession === null &&
      (deps.restoredOnLaunch || readBackupSettings(settingsPath).restoredPending)
    event.returnValue = restored
    if (!restored) {
      return
    }
    // The renderer removes its draft before the page finishes loading. The flag on disk is cleared
    // only after that removal was flushed, so a power cut can't leave the draft without the flag.
    const { sender } = event
    sender.once('did-finish-load', () => {
      settledSession = sender.session
      if (flushSettledStorage()) {
        setTimeout(clearRestoredPending, STORAGE_FLUSH_GRACE_MS)
      }
    })
  })

  function flushSettledStorage(): boolean {
    try {
      settledSession?.flushStorageData()
      return true
    } catch (err) {
      // The flag stays set: the next launch clears the draft again, a recount at worst.
      console.error('Could not save local storage after a restore', err)
      return false
    }
  }

  // A quit within the grace wait would leave the flag set, so the next launch would clear a draft
  // counted in those seconds. Before the page has loaded the flag must stay.
  function settleRestoreOnQuit(): void {
    if (settledSession !== null && !restoring && flushSettledStorage()) {
      clearRestoredPending()
    }
  }

  function clearRestoredPending(): void {
    // A restore started since has set the flag for its own swap; it must stay set while data moves.
    // It is waited out: one that fails before the swap puts back a flag nothing else would clear.
    if (restoring) {
      setTimeout(clearRestoredPending, STORAGE_FLUSH_GRACE_MS)
      return
    }
    try {
      writeBackupSettings(settingsPath, { restoredPending: false })
    } catch {
      // The next launch reports the restore once more: a recount, never a wrong stock figure.
    }
  }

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
    // Rewritten unchanged before the safety backup, so a refusal can't prune an older backup.
    try {
      writeBackupSettings(settingsPath, {})
    } catch (writeErr) {
      throw settingsNotWritable(writeErr)
    }
    busy = 'restore'
    restoring = true
    // Put back after a failure that left the data as it was, so an earlier restore's flag survives.
    const pendingBefore = readBackupSettings(settingsPath).restoredPending
    let pendingWritten = false
    let safetyOutcome: BackupOutcome
    try {
      safetyOutcome = await restoreBackup({
        name,
        backupRoot: backupFolder(),
        dbPath,
        imagesDir,
        sqlite,
        closeDb,
        // On disk before any live file moves, so even a power cut mid-swap clears the draft.
        beforeSwap: () => {
          try {
            writeBackupSettings(settingsPath, { restoredPending: true })
          } catch (writeErr) {
            throw settingsNotWritable(writeErr)
          }
          pendingWritten = true
        }
      })
    } catch (err) {
      if (err instanceof RestoreSwapError) {
        // The database is already closed, so nothing else can work: record why and restart.
        // Data that may not be fully rolled back counts as replaced.
        const dataReplaced = !err.rolledBack
        try {
          writeBackupSettings(settingsPath, {
            lastOutcome: {
              at: new Date().toISOString(),
              success: false,
              path: null,
              error: err.message
            },
            restoredPending: dataReplaced || pendingBefore
          })
        } catch (writeErr) {
          // A flag left set only costs a recount on the next launch.
          console.error('Could not record the failed restore', writeErr)
        } finally {
          relaunch(dataReplaced)
        }
      } else {
        busy = null
        restoring = false
        if (pendingWritten) {
          try {
            writeBackupSettings(settingsPath, { restoredPending: pendingBefore })
          } catch (writeErr) {
            console.error('Could not reset the restore flag after a failed restore', writeErr)
          }
        }
      }
      throw err
    }
    // The data is already replaced: a settings write error must not stop the restart.
    try {
      writeBackupSettings(settingsPath, { lastOutcome: safetyOutcome, restoredPending: true })
    } finally {
      relaunch(true)
    }
  })

  return { backupOnQuit, backupOnStartup, isRestoring: () => restoring, settleRestoreOnQuit }
}

function settingsNotWritable(writeErr: unknown): Error {
  return new Error(
    `The restore was not started because the backup settings file could not be read or written: ${
      writeErr instanceof Error ? writeErr.message : String(writeErr)
    }`
  )
}
