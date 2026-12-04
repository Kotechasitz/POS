import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
  type MockInstance
} from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const { showOpenDialog } = vi.hoisted(() => ({ showOpenDialog: vi.fn() }))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    }
  },
  dialog: { showOpenDialog }
}))

import { registerBackupHandlers } from './register-backup-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { createBackup, listBackups } from '../backup/backup-service'
import { getBackupStatus, readBackupSettings, writeBackupSettings } from '../backup/backup-settings'
import type { BackupInfo, BackupOutcome, BackupStatus } from '../../shared/backup'

const BACKUP_STILL_COPYING =
  'A backup is still being copied to the backup folder. Try again in a few minutes.'

describe('registerBackupHandlers', () => {
  let root: string
  let dbPath: string
  let imagesDir: string
  let defaultFolder: string
  let settingsPath: string
  let client: DbClient
  let relaunch: Mock<() => void>
  let closeDb: Mock<() => void>
  let backupOnQuit: () => Promise<void>
  let backupOnStartup: (lastDataWrite: number | null, isAfterRestore: boolean) => Promise<void>
  let isRestoring: () => boolean

  beforeEach(() => {
    handlers.clear()
    showOpenDialog.mockReset()
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ipc-backup-'))
    dbPath = path.join(root, 'live', 'pos.db')
    imagesDir = path.join(root, 'live', 'product-images')
    defaultFolder = path.join(root, 'default-backups')
    settingsPath = path.join(root, 'live', 'backup-settings.json')
    fs.mkdirSync(imagesDir, { recursive: true })
    client = createDbClient(dbPath, path.resolve(__dirname, '../../../drizzle'))
    relaunch = vi.fn<() => void>()
    closeDb = vi.fn<() => void>(() => {
      client.sqlite.close()
    })
    ;({ backupOnQuit, backupOnStartup, isRestoring } = registerBackupHandlers({
      sqlite: client.sqlite,
      closeDb,
      dbPath,
      imagesDir,
      settingsPath,
      defaultFolder,
      relaunch
    }))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    client.sqlite.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  function addProduct(name: string): void {
    const now = new Date().toISOString()
    client.sqlite
      .prepare(
        'INSERT INTO products (id, barcode, name, price_cents, stock, created_at, updated_at) VALUES (?, ?, ?, 100, 1, ?, ?)'
      )
      .run(`id-${name}`, `bc-${name}`, name, now, now)
  }

  function productNames(file: string): string[] {
    const db = new Database(file, { readonly: true })
    try {
      return (
        db.prepare('SELECT name FROM products ORDER BY name').all() as { name: string }[]
      ).map((row) => row.name)
    } finally {
      db.close()
    }
  }

  const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> =>
    Promise.resolve(handlers.get(channel)!({}, ...args)) as Promise<T>

  it('registers every backup channel', () => {
    for (const channel of [
      'backup:getStatus',
      'backup:chooseFolder',
      'backup:list',
      'backup:restore'
    ]) {
      expect(handlers.has(channel)).toBe(true)
    }
  })

  it('backup:getStatus reports the default folder until one is chosen', async () => {
    expect(await invoke<BackupStatus>('backup:getStatus')).toEqual({
      folder: defaultFolder,
      isDefaultFolder: true,
      lastOutcome: null
    })
  })

  describe('backup:chooseFolder', () => {
    it('returns null and changes nothing when the dialog is cancelled', async () => {
      showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })

      expect(await invoke('backup:chooseFolder')).toBeNull()
      expect(fs.existsSync(settingsPath)).toBe(false)
    })

    it('saves the chosen folder and returns the new status', async () => {
      const chosen = path.join(root, 'usb-drive')
      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [chosen] })

      const status = await invoke<BackupStatus>('backup:chooseFolder')

      expect(status).toEqual({ folder: chosen, isDefaultFolder: false, lastOutcome: null })
      expect(getBackupStatus(settingsPath, defaultFolder).folder).toBe(chosen)
      expect(showOpenDialog).toHaveBeenCalledWith(
        expect.objectContaining({ properties: expect.arrayContaining(['openDirectory']) })
      )
    })

    it('rejects a folder inside the product images and keeps the previous choice', async () => {
      showOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: [path.join(imagesDir, 'sub')]
      })

      await expect(invoke('backup:chooseFolder')).rejects.toThrow('cannot be used for backups')
      expect(readBackupSettings(settingsPath).folder).toBeNull()
    })
  })

  it('backup:list returns the backups in the chosen folder, newest first', async () => {
    await createBackup(client.sqlite, imagesDir, defaultFolder, new Date(2026, 0, 15, 10, 0, 0))
    await createBackup(client.sqlite, imagesDir, defaultFolder, new Date(2026, 0, 15, 10, 0, 30))

    const list = await invoke<BackupInfo[]>('backup:list')

    expect(list.map((info) => info.name)).toEqual([
      'pos-backup-20260115-100030',
      'pos-backup-20260115-100000'
    ])
  })

  it('backup:list returns an empty list before the first backup exists', async () => {
    expect(await invoke<BackupInfo[]>('backup:list')).toEqual([])
  })

  describe('backupOnQuit', () => {
    it('backs up into the default folder and records the successful outcome', async () => {
      addProduct('Coke')

      await backupOnQuit()

      const [info] = await listBackups(defaultFolder)
      const { lastOutcome } = getBackupStatus(settingsPath, defaultFolder)
      expect(lastOutcome).toMatchObject({
        success: true,
        error: null,
        path: path.join(defaultFolder, info.name)
      })
      expect(productNames(path.join(defaultFolder, info.name, 'pos.db'))).toEqual(['Coke'])
    })

    it('records the failure, without throwing, when the chosen folder is unreachable', async () => {
      const blocker = path.join(root, 'blocker')
      fs.writeFileSync(blocker, 'a file, not a folder')
      // Choosing it would fail the writability check, so store it the way an unplugged drive looks later.
      fs.writeFileSync(
        settingsPath,
        JSON.stringify({ folder: path.join(blocker, 'usb'), lastOutcome: null })
      )

      await expect(backupOnQuit()).resolves.toBeUndefined()

      const { lastOutcome } = getBackupStatus(settingsPath, defaultFolder)
      expect(lastOutcome?.success).toBe(false)
      expect(lastOutcome?.error).toEqual(expect.any(String))
      expect(lastOutcome?.path).toBeNull()
    })
  })

  describe('backupOnStartup', () => {
    const oldBackupTime = new Date(2026, 0, 15, 10, 0, 0)

    it('backs up when data was written after the newest backup, and records the outcome', async () => {
      addProduct('Coke')
      await createBackup(client.sqlite, imagesDir, defaultFolder, oldBackupTime)

      await backupOnStartup(Date.now(), false)

      const list = await listBackups(defaultFolder)
      expect(list).toHaveLength(2)
      const { lastOutcome } = getBackupStatus(settingsPath, defaultFolder)
      expect(lastOutcome).toMatchObject({
        success: true,
        error: null,
        path: path.join(defaultFolder, list[0].name)
      })
      expect(productNames(path.join(defaultFolder, list[0].name, 'pos.db'))).toEqual(['Coke'])
    })

    it('skips, leaving lastOutcome alone, when nothing was written since the newest backup', async () => {
      await createBackup(client.sqlite, imagesDir, defaultFolder, oldBackupTime)

      await backupOnStartup(oldBackupTime.getTime() - 60_000, false)

      expect(await listBackups(defaultFolder)).toHaveLength(1)
      expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome).toBeNull()
    })

    it('skips right after a restore relaunch, which already took a safety backup', async () => {
      await backupOnStartup(Date.now(), true)

      expect(await listBackups(defaultFolder)).toEqual([])
    })

    it('records a failed outcome, without rejecting, when the backup folder is unreachable', async () => {
      const blocker = path.join(root, 'blocker')
      fs.writeFileSync(blocker, 'a file, not a folder')
      fs.writeFileSync(
        settingsPath,
        JSON.stringify({ folder: path.join(blocker, 'usb'), lastOutcome: null })
      )

      await expect(backupOnStartup(Date.now(), false)).resolves.toBeUndefined()

      const { lastOutcome } = getBackupStatus(settingsPath, defaultFolder)
      expect(lastOutcome).toMatchObject({ success: false, path: null })
    })

    it('resolves even when the outcome cannot be saved', async () => {
      const blocker = path.join(root, 'blocker')
      fs.writeFileSync(blocker, 'a file, not a folder')
      const unsaved = registerBackupHandlers({
        sqlite: client.sqlite,
        closeDb,
        dbPath,
        imagesDir,
        settingsPath: path.join(blocker, 'backup-settings.json'),
        defaultFolder,
        relaunch
      })

      await expect(unsaved.backupOnStartup(Date.now(), false)).resolves.toBeUndefined()
      expect(await listBackups(defaultFolder)).toHaveLength(1)
    })

    it('refuses a restore while it runs, and a quit waits for it and makes no second backup', async () => {
      addProduct('Old')
      const backup = await createBackup(client.sqlite, imagesDir, defaultFolder, oldBackupTime)
      addProduct('New')

      const startup = backupOnStartup(Date.now(), false)
      await expect(invoke('backup:restore', backup.name)).rejects.toThrow(BACKUP_STILL_COPYING)
      let startupDone = false
      void startup.then(() => {
        startupDone = true
      })
      let quitSawStartupDone = false
      const quit = backupOnQuit().then(() => {
        quitSawStartupDone = startupDone
      })
      await Promise.all([startup, quit])

      expect(quitSawStartupDone).toBe(true)
      expect(closeDb).not.toHaveBeenCalled()
      expect(relaunch).not.toHaveBeenCalled()
      expect(productNames(dbPath)).toEqual(['New', 'Old'])
      expect(fs.readdirSync(defaultFolder).filter((name) => name.endsWith('.tmp'))).toEqual([])
      const list = await listBackups(defaultFolder)
      expect(list).toHaveLength(2)
      expect(productNames(path.join(defaultFolder, list[0].name, 'pos.db'))).toEqual(['New', 'Old'])
      expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome?.success).toBe(true)
    })

    function registerWithTimeout(timeoutMs: number): ReturnType<typeof registerBackupHandlers> {
      return registerBackupHandlers({
        sqlite: client.sqlite,
        closeDb,
        dbPath,
        imagesDir,
        settingsPath,
        defaultFolder,
        relaunch,
        timeoutMs
      })
    }

    function holdNextImageCopy(): {
      cp: MockInstance
      release: () => void
      fail: (error: Error) => void
    } {
      let release!: () => void
      let fail!: (error: Error) => void
      const cp = vi.spyOn(fs.promises, 'cp').mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            release = resolve
            fail = reject
          })
      )
      return { cp, release: () => release(), fail: (error) => fail(error) }
    }

    async function waitForTimeoutOutcome(): Promise<BackupOutcome> {
      await vi.waitFor(() =>
        expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome?.error).toContain(
          'did not finish'
        )
      )
      return getBackupStatus(settingsPath, defaultFolder).lastOutcome!
    }

    it('refuses a restore, saying a backup is still copying, until a timed-out startup backup has really stopped', async () => {
      addProduct('Old')
      const backup = await createBackup(client.sqlite, imagesDir, defaultFolder, oldBackupTime)
      addProduct('New')
      const quick = registerWithTimeout(20)
      const copy = holdNextImageCopy()

      const startup = quick.backupOnStartup(Date.now(), false)
      await vi.waitFor(() =>
        expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome?.error).toContain(
          'did not finish'
        )
      )
      await vi.waitFor(() => expect(copy.cp).toHaveBeenCalled())

      await expect(invoke('backup:restore', backup.name)).rejects.toThrow(BACKUP_STILL_COPYING)
      expect(closeDb).not.toHaveBeenCalled()
      expect(quick.isRestoring()).toBe(false)

      copy.release()
      await startup
      await invoke('backup:restore', backup.name)
      expect(relaunch).toHaveBeenCalledTimes(1)
      expect(productNames(dbPath)).toEqual(['Old'])
    })

    it('lets a quit wait at most one timeout for a running startup backup, and makes no second backup', async () => {
      const quick = registerWithTimeout(50)
      const copy = holdNextImageCopy()
      const startup = quick.backupOnStartup(Date.now(), false)
      await vi.waitFor(() => expect(copy.cp).toHaveBeenCalled())

      const quitStarted = Date.now()
      await quick.backupOnQuit()
      const waited = Date.now() - quitStarted

      expect(waited).toBeGreaterThanOrEqual(40)
      expect(waited).toBeLessThan(1000)
      copy.release()
      await startup
      expect(copy.cp).toHaveBeenCalledTimes(1)
      expect(await listBackups(defaultFolder)).toHaveLength(1)
    })

    it('replaces the timeout outcome with a success once the timed-out copy finishes', async () => {
      const quick = registerWithTimeout(20)
      const copy = holdNextImageCopy()
      const startup = quick.backupOnStartup(Date.now(), false)
      await vi.waitFor(() => expect(copy.cp).toHaveBeenCalled())
      await vi.waitFor(() =>
        expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome?.error).toContain(
          'did not finish'
        )
      )
      const timedOut = getBackupStatus(settingsPath, defaultFolder).lastOutcome!

      copy.release()
      await startup

      const [info] = await listBackups(defaultFolder)
      expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome).toEqual({
        at: timedOut.at,
        success: true,
        path: path.join(defaultFolder, info.name),
        error: null
      })
    })

    it('replaces the timeout outcome with the real error once the timed-out copy fails', async () => {
      const quick = registerWithTimeout(20)
      const copy = holdNextImageCopy()
      const startup = quick.backupOnStartup(Date.now(), false)
      await vi.waitFor(() => expect(copy.cp).toHaveBeenCalled())
      const timedOut = await waitForTimeoutOutcome()

      copy.fail(new Error('EIO: the backup folder was disconnected'))
      await startup

      expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome).toEqual({
        at: timedOut.at,
        success: false,
        path: null,
        error: 'EIO: the backup folder was disconnected'
      })
      expect(await listBackups(defaultFolder)).toEqual([])
    })

    it('neither rejects nor throws when the late outcome cannot be saved', async () => {
      const unhandled = vi.fn()
      process.on('unhandledRejection', unhandled)
      try {
        const quick = registerWithTimeout(20)
        const copy = holdNextImageCopy()
        await expect(quick.backupOnQuit()).resolves.toBeUndefined()
        await vi.waitFor(() => expect(copy.cp).toHaveBeenCalled())
        const timedOut = await waitForTimeoutOutcome()
        const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
          throw new Error('EPERM: the settings file is locked')
        })

        copy.release()
        await vi.waitFor(() => expect(rename).toHaveBeenCalled())
        await new Promise((resolve) => setImmediate(resolve))

        expect(unhandled).not.toHaveBeenCalled()
        expect(await listBackups(defaultFolder)).toHaveLength(1)
        expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome).toEqual(timedOut)
      } finally {
        process.off('unhandledRejection', unhandled)
      }
    })

    it('leaves a newer outcome alone when a timed-out copy finishes later', async () => {
      const quick = registerWithTimeout(20)
      const copy = holdNextImageCopy()
      const startup = quick.backupOnStartup(Date.now(), false)
      await vi.waitFor(() => expect(copy.cp).toHaveBeenCalled())
      await vi.waitFor(() =>
        expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome?.error).toContain(
          'did not finish'
        )
      )
      const newer = {
        at: new Date(Date.now() + 1000).toISOString(),
        success: false,
        path: null,
        error: 'recorded later by another backup'
      }
      writeBackupSettings(settingsPath, { lastOutcome: newer })

      copy.release()
      await startup

      expect(await listBackups(defaultFolder)).toHaveLength(1)
      expect(getBackupStatus(settingsPath, defaultFolder).lastOutcome).toEqual(newer)
    })
  })

  describe('backup:restore', () => {
    it('refuses a second restore while one is running, saying so', async () => {
      addProduct('Old')
      const backup = await createBackup(
        client.sqlite,
        imagesDir,
        defaultFolder,
        new Date(2026, 0, 15, 10, 0, 0)
      )

      const first = invoke('backup:restore', backup.name)
      await expect(invoke('backup:restore', backup.name)).rejects.toThrow(
        'A restore is already running. Wait for it to finish.'
      )
      await first

      expect(closeDb).toHaveBeenCalledTimes(1)
      expect(relaunch).toHaveBeenCalledTimes(1)
    })

    it('rejects a name that is not a non-blank string without restarting', async () => {
      for (const invalid of [undefined, null, 5, {}, '', '   ']) {
        await expect(invoke('backup:restore', invalid)).rejects.toThrow('Invalid backup name')
      }
      expect(relaunch).not.toHaveBeenCalled()
      expect(closeDb).not.toHaveBeenCalled()
    })

    it('rejects an unknown backup or a path without restarting or closing the database', async () => {
      addProduct('Current')
      await createBackup(client.sqlite, imagesDir, defaultFolder, new Date(2026, 0, 15, 10, 0, 0))

      for (const name of ['pos-backup-20991231-235959', '../live', 'nope']) {
        await expect(invoke('backup:restore', name)).rejects.toThrow('No backup named')
      }

      expect(relaunch).not.toHaveBeenCalled()
      expect(closeDb).not.toHaveBeenCalled()
      expect(
        (client.sqlite.prepare('SELECT name FROM products').all() as { name: string }[]).map(
          (r) => r.name
        )
      ).toEqual(['Current'])
    })

    it('restores the chosen backup, records the safety backup, and restarts exactly once', async () => {
      addProduct('Old')
      fs.writeFileSync(path.join(imagesDir, 'old.png'), 'old-image')
      const backup = await createBackup(
        client.sqlite,
        imagesDir,
        defaultFolder,
        new Date(2026, 0, 15, 10, 0, 0)
      )
      addProduct('New')
      fs.writeFileSync(path.join(imagesDir, 'new.png'), 'new-image')

      await invoke('backup:restore', backup.name)

      expect(closeDb).toHaveBeenCalledTimes(1)
      expect(relaunch).toHaveBeenCalledTimes(1)
      expect(productNames(dbPath)).toEqual(['Old'])
      expect(fs.readdirSync(imagesDir)).toEqual(['old.png'])
      const { lastOutcome } = getBackupStatus(settingsPath, defaultFolder)
      expect(lastOutcome?.success).toBe(true)
      const safety = path.basename(lastOutcome!.path!)
      expect(safety).not.toBe(backup.name)
      expect(productNames(path.join(defaultFolder, safety, 'pos.db'))).toEqual(['New', 'Old'])
    })

    it('rolls back, records the failure and still restarts when the swap fails after the close', async () => {
      addProduct('Old')
      const backup = await createBackup(
        client.sqlite,
        imagesDir,
        defaultFolder,
        new Date(2026, 0, 15, 10, 0, 0)
      )
      addProduct('New')
      fs.mkdirSync(`${dbPath}.pre-restore`)
      fs.writeFileSync(path.join(`${dbPath}.pre-restore`, 'blocker.txt'), 'x')

      await expect(invoke('backup:restore', backup.name)).rejects.toThrow('Restore failed')

      expect(relaunch).toHaveBeenCalledTimes(1)
      expect(productNames(dbPath)).toEqual(['New', 'Old'])
      const { lastOutcome } = getBackupStatus(settingsPath, defaultFolder)
      expect(lastOutcome).toMatchObject({ success: false, path: null })
      expect(lastOutcome?.error).toContain('Restore failed')
    })

    it('does not run the quit backup once a restore has closed the database', async () => {
      addProduct('Old')
      const backup = await createBackup(
        client.sqlite,
        imagesDir,
        defaultFolder,
        new Date(2026, 0, 15, 10, 0, 0)
      )
      await invoke('backup:restore', backup.name)
      const before = (await listBackups(defaultFolder)).length

      await backupOnQuit()

      expect((await listBackups(defaultFolder)).length).toBe(before)
    })

    it('reports restoring from the start of the restore, so quit and close guards can hold', async () => {
      addProduct('Old')
      const backup = await createBackup(
        client.sqlite,
        imagesDir,
        defaultFolder,
        new Date(2026, 0, 15, 10, 0, 0)
      )
      expect(isRestoring()).toBe(false)
      const seen: boolean[] = []
      closeDb.mockImplementation(() => {
        seen.push(isRestoring())
        client.sqlite.close()
      })
      relaunch.mockImplementation(() => {
        seen.push(isRestoring())
      })

      const pending = invoke('backup:restore', backup.name)
      expect(isRestoring()).toBe(true)
      await pending

      expect(seen).toEqual([true, true])
      expect(isRestoring()).toBe(true)
    })

    it('stays restoring after a swap failure, because the database is closed and the app restarts', async () => {
      addProduct('Old')
      const backup = await createBackup(
        client.sqlite,
        imagesDir,
        defaultFolder,
        new Date(2026, 0, 15, 10, 0, 0)
      )
      fs.mkdirSync(`${dbPath}.pre-restore`)
      fs.writeFileSync(path.join(`${dbPath}.pre-restore`, 'blocker.txt'), 'x')

      await expect(invoke('backup:restore', backup.name)).rejects.toThrow('Restore failed')

      expect(isRestoring()).toBe(true)
    })

    it('clears restoring when the restore is rejected before the swap', async () => {
      addProduct('Current')
      const backup = await createBackup(
        client.sqlite,
        imagesDir,
        defaultFolder,
        new Date(2026, 0, 15, 10, 0, 0)
      )
      fs.writeFileSync(
        path.join(defaultFolder, backup.name, 'pos.db'),
        'not a database '.repeat(300)
      )

      await expect(invoke('backup:restore', backup.name)).rejects.toThrow('cannot be restored')
      expect(isRestoring()).toBe(false)
      await expect(invoke('backup:restore', 'nope')).rejects.toThrow('No backup named')
      expect(isRestoring()).toBe(false)
    })

    it('is not restoring when the restore request is rejected as invalid', async () => {
      await expect(invoke('backup:restore', 5)).rejects.toThrow('Invalid backup name')

      expect(isRestoring()).toBe(false)
    })

    it('stays usable after a restore that was rejected before the swap', async () => {
      await expect(invoke('backup:restore', 'nope')).rejects.toThrow('No backup named')

      await backupOnQuit()

      expect((await listBackups(defaultFolder)).length).toBe(1)
    })
  })
})
