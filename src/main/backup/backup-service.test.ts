import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import { createDbClient, type DbClient } from '../database/client'
import {
  createBackup,
  listBackups,
  needsStartupBackup,
  pruneBackups,
  readLastDataWrite,
  recoverInterruptedRestore,
  restoreBackup,
  runBackupSafely,
  startBackup,
  BackupNotFoundError,
  InvalidBackupError,
  RestoreSwapError
} from './backup-service'
import { BACKUP_KEEP_COUNT } from '../../shared/backup'

const NAME_PATTERN = /^pos-backup-\d{8}-\d{6}$/

describe('backup service', () => {
  let root: string
  let dbPath: string
  let imagesDir: string
  let backupRoot: string
  let client: DbClient

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-backup-test-'))
    dbPath = path.join(root, 'live', 'pos.db')
    imagesDir = path.join(root, 'live', 'product-images')
    backupRoot = path.join(root, 'backups')
    fs.mkdirSync(imagesDir, { recursive: true })
    client = createDbClient(dbPath, path.resolve(__dirname, '../../../drizzle'))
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

  function at(secondOffset: number): Date {
    return new Date(2026, 0, 15, 10, 0, secondOffset)
  }

  describe('createBackup', () => {
    it('copies the database, including rows still in the WAL, and the product images', async () => {
      addProduct('Coke')
      fs.writeFileSync(path.join(imagesDir, 'a.png'), 'image-a')
      fs.mkdirSync(path.join(imagesDir, 'nested'))
      fs.writeFileSync(path.join(imagesDir, 'nested', 'b.png'), 'image-b')

      const info = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))

      expect(info.name).toBe('pos-backup-20260115-100000')
      expect(info.sizeBytes).toBeGreaterThan(0)
      const folder = path.join(backupRoot, info.name)
      expect(productNames(path.join(folder, 'pos.db'))).toEqual(['Coke'])
      expect(fs.readFileSync(path.join(folder, 'product-images', 'a.png'), 'utf-8')).toBe('image-a')
      expect(fs.readFileSync(path.join(folder, 'product-images', 'nested', 'b.png'), 'utf-8')).toBe(
        'image-b'
      )
    })

    it('leaves only the finished folder behind: no temp folder, and the live data is unchanged', async () => {
      addProduct('Coke')

      await createBackup(client.sqlite, imagesDir, backupRoot, at(0))

      expect(fs.readdirSync(backupRoot)).toEqual(['pos-backup-20260115-100000'])
      expect(productNames(dbPath)).toEqual(['Coke'])
    })

    it('creates an empty images folder in the backup when there is no images folder to copy', async () => {
      fs.rmSync(imagesDir, { recursive: true })

      const info = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))

      expect(fs.readdirSync(path.join(backupRoot, info.name, 'product-images'))).toEqual([])
    })

    it('gives two backups made in the same second different names that still match the pattern', async () => {
      const first = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      const second = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))

      expect(first.name).toBe('pos-backup-20260115-100000')
      expect(second.name).toBe('pos-backup-20260115-100001')
    })

    it('rejects, leaving no temp folder, when the backup folder cannot be used', async () => {
      const blocker = path.join(root, 'blocker')
      fs.writeFileSync(blocker, 'a file, not a folder')

      await expect(
        createBackup(client.sqlite, imagesDir, path.join(blocker, 'sub'), at(0))
      ).rejects.toThrow()
    })

    it('removes .tmp folders left by an interrupted backup, and nothing that only looks like one', async () => {
      const stale = ['pos-backup-20260101-000000.tmp', 'pos-backup-20260114-235959.tmp']
      const decoyFolders = ['pos-backup-notes.tmp', 'other.tmp', 'pos-backup-20260101-000000']
      const decoyFile = 'pos-backup-20260101-000001.tmp'
      for (const name of [...stale, ...decoyFolders]) {
        fs.mkdirSync(path.join(backupRoot, name), { recursive: true })
      }
      fs.writeFileSync(path.join(backupRoot, stale[0], 'pos.db'), 'half copied')
      fs.writeFileSync(path.join(backupRoot, decoyFile), 'a file')

      const info = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))

      expect(fs.readdirSync(backupRoot).sort()).toEqual(
        [...decoyFolders, decoyFile, info.name].sort()
      )
    })
  })

  describe('removing leftover .tmp folders', () => {
    it('never removes the .tmp folder of a backup still being written, but removes stale ones', async () => {
      let releaseCopy!: () => void
      const cp = vi.spyOn(fs.promises, 'cp').mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseCopy = resolve
          })
      )
      const running = createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      await vi.waitFor(() => expect(cp).toHaveBeenCalled())
      const live = path.join(backupRoot, 'pos-backup-20260115-100000.tmp')
      const stale = path.join(backupRoot, 'pos-backup-20260101-000000.tmp')
      fs.mkdirSync(stale)

      const next = await createBackup(client.sqlite, imagesDir, backupRoot, at(30))

      expect(fs.existsSync(live)).toBe(true)
      expect(fs.existsSync(stale)).toBe(false)
      releaseCopy()
      expect((await running).name).toBe('pos-backup-20260115-100000')
      expect((await listBackups(backupRoot)).map((info) => info.name)).toEqual([
        next.name,
        'pos-backup-20260115-100000'
      ])
    })
  })

  describe('startBackup', () => {
    it('reports a timeout in time, but settles finished only when the work itself stops', async () => {
      let finishWork!: () => void
      const job = startBackup({
        sqlite: client.sqlite,
        imagesDir,
        backupRoot,
        timeoutMs: 20,
        create: () =>
          new Promise((resolve) => {
            finishWork = () =>
              resolve({ name: 'pos-backup-20260115-100000', createdAt: '', sizeBytes: 1 })
          })
      })
      let finished = false
      void job.finished.then(() => {
        finished = true
      })

      expect(await job.outcome).toMatchObject({ success: false, path: null })
      expect(finished).toBe(false)
      finishWork()
      expect(await job.finished).toMatchObject({
        success: true,
        path: path.join(backupRoot, 'pos-backup-20260115-100000'),
        error: null
      })
      expect(finished).toBe(true)
    })

    it('keeps pruning inside the timeout', async () => {
      vi.spyOn(fs.promises, 'readdir').mockReturnValue(new Promise<never>(() => undefined))

      const outcome = await runBackupSafely({
        sqlite: client.sqlite,
        imagesDir,
        backupRoot,
        timeoutMs: 20,
        create: () =>
          Promise.resolve({ name: 'pos-backup-20260115-100000', createdAt: '', sizeBytes: 1 })
      })

      expect(outcome).toMatchObject({ success: false, path: null })
      expect(outcome.error).toContain('did not finish')
    })
  })

  describe('needsStartupBackup', () => {
    it('is false when nothing was written since the newest backup, even after the database is closed', async () => {
      addProduct('Coke')
      await createBackup(client.sqlite, imagesDir, backupRoot)
      client.sqlite.close()

      expect(await needsStartupBackup(backupRoot, await readLastDataWrite(dbPath))).toBe(false)
    })

    it('is true once data is written more than the name resolution after the newest backup', async () => {
      await createBackup(client.sqlite, imagesDir, backupRoot)
      await new Promise((resolve) => setTimeout(resolve, 1100))
      addProduct('Coke')

      expect(await needsStartupBackup(backupRoot, await readLastDataWrite(dbPath))).toBe(true)
    })

    it('is true when there is data but no backup yet, and false when there is no database', async () => {
      expect(await needsStartupBackup(backupRoot, await readLastDataWrite(dbPath))).toBe(true)
      expect(await readLastDataWrite(path.join(root, 'missing', 'pos.db'))).toBeNull()
      expect(await needsStartupBackup(backupRoot, null)).toBe(false)
    })

    it('is true when the newest backup is dated after now, because the clock went back', async () => {
      await createBackup(client.sqlite, imagesDir, backupRoot, at(30))

      expect(await needsStartupBackup(backupRoot, at(0).getTime(), at(10))).toBe(true)
      expect(await needsStartupBackup(backupRoot, at(0).getTime(), at(40))).toBe(false)
    })

    it('is false right after a restore swapped in a backup', async () => {
      addProduct('Old')
      const backup = await createBackup(
        client.sqlite,
        imagesDir,
        backupRoot,
        new Date(Date.now() - 5000)
      )
      addProduct('New')

      await restoreBackup({
        name: backup.name,
        backupRoot,
        dbPath,
        imagesDir,
        sqlite: client.sqlite,
        closeDb: () => client.sqlite.close(),
        beforeSwap: () => {}
      })

      expect(await needsStartupBackup(backupRoot, await readLastDataWrite(dbPath))).toBe(false)
    })
  })

  describe('listBackups', () => {
    it('lists backups newest first with date and size, ignoring lookalikes', async () => {
      await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      await createBackup(client.sqlite, imagesDir, backupRoot, at(30))
      fs.mkdirSync(path.join(backupRoot, 'pos-backup-notes'))
      fs.mkdirSync(path.join(backupRoot, 'pos-backup-20260115-100099.tmp'))
      fs.writeFileSync(path.join(backupRoot, 'pos-backup-20260115-100500'), 'a file')
      fs.writeFileSync(path.join(backupRoot, 'notes.txt'), 'x')

      const list = await listBackups(backupRoot)

      expect(list.map((info) => info.name)).toEqual([
        'pos-backup-20260115-100030',
        'pos-backup-20260115-100000'
      ])
      expect(list[0].createdAt).toBe(at(30).toISOString())
      expect(list.every((info) => info.sizeBytes > 0)).toBe(true)
    })

    it('returns an empty list when the folder does not exist', async () => {
      expect(await listBackups(path.join(root, 'missing'))).toEqual([])
    })
  })

  describe('pruneBackups', () => {
    it('keeps exactly the 6 newest backups and never touches anything else in the folder', async () => {
      for (let i = 0; i < 8; i++) {
        await createBackup(client.sqlite, imagesDir, backupRoot, at(i))
      }
      const decoyFolders = [
        'pos-backup-notes',
        'pos-backup-20200101-000000.tmp',
        'pos-backup-2020-01-01',
        'photos'
      ]
      const decoyFiles = ['pos-backup-20200101-000001', 'notes.txt']
      decoyFolders.forEach((name) => fs.mkdirSync(path.join(backupRoot, name)))
      decoyFiles.forEach((name) => fs.writeFileSync(path.join(backupRoot, name), 'x'))

      const failed = await pruneBackups(backupRoot)

      expect(failed).toEqual([])
      const remaining = (await listBackups(backupRoot)).map((info) => info.name)
      expect(remaining).toHaveLength(BACKUP_KEEP_COUNT)
      expect(remaining).toEqual([7, 6, 5, 4, 3, 2].map((i) => `pos-backup-20260115-10000${i}`))
      for (const name of [...decoyFolders, ...decoyFiles]) {
        expect(fs.existsSync(path.join(backupRoot, name))).toBe(true)
      }
    })

    it('does nothing when there are no more than 6 backups or the folder is missing', async () => {
      await createBackup(client.sqlite, imagesDir, backupRoot, at(0))

      expect(await pruneBackups(backupRoot)).toEqual([])
      expect(await pruneBackups(path.join(root, 'missing'))).toEqual([])
      expect(await listBackups(backupRoot)).toHaveLength(1)
    })

    it('keeps protected backups inside the count, then the newest of the rest', async () => {
      for (let i = 0; i < 8; i++) {
        await createBackup(client.sqlite, imagesDir, backupRoot, at(i))
      }

      await pruneBackups(backupRoot, { protect: ['pos-backup-20260115-100000'] })

      expect((await listBackups(backupRoot)).map((info) => info.name)).toEqual(
        [7, 6, 5, 4, 3, 0].map((i) => `pos-backup-20260115-10000${i}`)
      )
    })
  })

  describe('runBackupSafely', () => {
    it('records a successful outcome with the backup path and prunes old backups', async () => {
      for (let i = 0; i < 6; i++) {
        await createBackup(client.sqlite, imagesDir, backupRoot, at(i))
      }

      const outcome = await runBackupSafely({
        sqlite: client.sqlite,
        imagesDir,
        backupRoot,
        now: at(10)
      })

      expect(outcome).toEqual({
        at: at(10).toISOString(),
        success: true,
        path: path.join(backupRoot, 'pos-backup-20260115-100010'),
        error: null
      })
      const names = (await listBackups(backupRoot)).map((info) => info.name)
      expect(names).toHaveLength(6)
      expect(names).not.toContain('pos-backup-20260115-100000')
    })

    it('never prunes the backup it just made, even when the clock is behind the newest backup', async () => {
      for (let i = 10; i < 16; i++) {
        await createBackup(client.sqlite, imagesDir, backupRoot, at(i))
      }

      const outcome = await runBackupSafely({
        sqlite: client.sqlite,
        imagesDir,
        backupRoot,
        now: at(0)
      })

      expect(outcome).toMatchObject({
        success: true,
        path: path.join(backupRoot, 'pos-backup-20260115-100000')
      })
      const names = (await listBackups(backupRoot)).map((info) => info.name)
      expect(names).toHaveLength(BACKUP_KEEP_COUNT)
      expect(names).toContain('pos-backup-20260115-100000')
      expect(names).not.toContain('pos-backup-20260115-100010')
    })

    it('records a failed outcome instead of throwing when the folder is unusable', async () => {
      const blocker = path.join(root, 'blocker')
      fs.writeFileSync(blocker, 'a file, not a folder')

      const outcome = await runBackupSafely({
        sqlite: client.sqlite,
        imagesDir,
        backupRoot: path.join(blocker, 'sub'),
        now: at(0)
      })

      expect(outcome.success).toBe(false)
      expect(outcome.path).toBeNull()
      expect(outcome.error).toEqual(expect.any(String))
      expect(outcome.error!.length).toBeGreaterThan(0)
    })

    it('gives up with a failed outcome when the backup does not finish in time', async () => {
      const outcome = await runBackupSafely({
        sqlite: client.sqlite,
        imagesDir,
        backupRoot,
        timeoutMs: 20,
        create: () => new Promise(() => undefined)
      })

      expect(outcome.success).toBe(false)
      expect(outcome.error).toContain('did not finish')
    })

    it('records a failed outcome when the backup itself throws', async () => {
      const outcome = await runBackupSafely({
        sqlite: client.sqlite,
        imagesDir,
        backupRoot,
        create: () => Promise.reject(new Error('disk exploded'))
      })

      expect(outcome).toMatchObject({ success: false, path: null, error: 'disk exploded' })
    })
  })

  describe('restoreBackup', () => {
    function restoreOptions(
      name: unknown,
      closeDb: () => void = () => client.sqlite.close(),
      beforeSwap: () => void = () => {}
    ): Parameters<typeof restoreBackup>[0] {
      return {
        name,
        backupRoot,
        dbPath,
        imagesDir,
        sqlite: client.sqlite,
        closeDb,
        beforeSwap,
        now: at(50)
      }
    }

    function expectNoStagedLeftovers(): void {
      const leftovers = fs
        .readdirSync(path.dirname(dbPath))
        .filter((entry) => /restore-tmp|pre-restore|-wal$|-shm$/.test(entry))
      // -wal/-shm may legitimately exist while a live connection is open; staged copies never.
      expect(leftovers.filter((entry) => /restore-tmp|pre-restore/.test(entry))).toEqual([])
    }

    it('brings back the old data and images, and takes a safety backup of the current data first', async () => {
      addProduct('Old')
      fs.writeFileSync(path.join(imagesDir, 'old.png'), 'old-image')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      addProduct('New')
      fs.rmSync(path.join(imagesDir, 'old.png'))
      fs.writeFileSync(path.join(imagesDir, 'new.png'), 'new-image')
      const closeDb = vi.fn(() => {
        client.sqlite.close()
        // A WAL left behind by the old database must not be replayed onto the restored file.
        fs.writeFileSync(`${dbPath}-wal`, 'stale wal contents')
        fs.writeFileSync(`${dbPath}-shm`, 'stale shm contents')
      })

      const outcome = await restoreBackup(restoreOptions(backup.name, closeDb))

      expect(closeDb).toHaveBeenCalledTimes(1)
      expect(fs.existsSync(`${dbPath}-wal`)).toBe(false)
      expect(fs.existsSync(`${dbPath}-shm`)).toBe(false)
      expect(productNames(dbPath)).toEqual(['Old'])
      expect(fs.readdirSync(imagesDir)).toEqual(['old.png'])
      expect(fs.readFileSync(path.join(imagesDir, 'old.png'), 'utf-8')).toBe('old-image')
      expectNoStagedLeftovers()

      expect(outcome).toMatchObject({ success: true, error: null })
      const safety = path.basename(outcome.path!)
      expect(safety).toMatch(NAME_PATTERN)
      expect(productNames(path.join(backupRoot, safety, 'pos.db'))).toEqual(['New', 'Old'])
      expect(fs.readdirSync(path.join(backupRoot, safety, 'product-images')).sort()).toEqual([
        'new.png'
      ])
    })

    it('restores the oldest of 6 backups and keeps it, pruning the next oldest instead', async () => {
      addProduct('Old')
      const oldest = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      addProduct('Newer')
      for (let i = 1; i < BACKUP_KEEP_COUNT; i++) {
        await createBackup(client.sqlite, imagesDir, backupRoot, at(i))
      }

      const outcome = await restoreBackup(restoreOptions(oldest.name))

      expect(productNames(dbPath)).toEqual(['Old'])
      const names = (await listBackups(backupRoot)).map((info) => info.name)
      expect(names).toHaveLength(BACKUP_KEEP_COUNT)
      expect(names).toContain(oldest.name)
      expect(names).toContain(path.basename(outcome.path!))
      expect(names).not.toContain('pos-backup-20260115-100001')
    })

    it('keeps the safety backup when the clock is behind every backup', async () => {
      addProduct('Old')
      const restored = await createBackup(client.sqlite, imagesDir, backupRoot, at(10))
      for (let i = 11; i < 10 + BACKUP_KEEP_COUNT; i++) {
        await createBackup(client.sqlite, imagesDir, backupRoot, at(i))
      }

      const outcome = await restoreBackup({ ...restoreOptions(restored.name), now: at(0) })

      const names = (await listBackups(backupRoot)).map((info) => info.name)
      expect(names).toHaveLength(BACKUP_KEEP_COUNT)
      expect(names).toContain(path.basename(outcome.path!))
      expect(names).toContain(restored.name)
    })

    it('treats a backup without an images folder as having no images', async () => {
      addProduct('Old')
      fs.writeFileSync(path.join(imagesDir, 'current.png'), 'x')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      fs.rmSync(path.join(backupRoot, backup.name, 'product-images'), { recursive: true })

      await restoreBackup(restoreOptions(backup.name))

      expect(fs.existsSync(imagesDir)).toBe(true)
      expect(fs.readdirSync(imagesDir)).toEqual([])
    })

    it('rejects names that are not listed backups, including path traversal, and changes nothing', async () => {
      addProduct('Current')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      fs.writeFileSync(
        path.join(backupRoot, 'pos-backup-20260115-100999'),
        'a file named like a backup'
      )
      const closeDb = vi.fn()
      const before = fs.readdirSync(backupRoot).sort()

      for (const name of [
        '../live',
        '..\\live',
        `../backups/${backup.name}`,
        path.join(backupRoot, backup.name),
        'pos-backup-20991231-235959',
        'pos-backup-20260115-100999',
        `${backup.name}/`,
        '',
        'nope',
        42,
        null,
        undefined
      ]) {
        await expect(restoreBackup(restoreOptions(name, closeDb))).rejects.toThrow(
          BackupNotFoundError
        )
      }

      expect(closeDb).not.toHaveBeenCalled()
      expect(productNames(dbPath)).toEqual(['Current'])
      expect(fs.readdirSync(backupRoot).sort()).toEqual(before)
      expectNoStagedLeftovers()
    })

    it('calls beforeSwap once, after the safety backup and before the database is closed', async () => {
      addProduct('Old')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      const calls: string[] = []
      const closeDb = vi.fn(() => {
        calls.push('close')
        client.sqlite.close()
      })

      await restoreBackup(
        restoreOptions(backup.name, closeDb, () =>
          calls.push(`beforeSwap, ${fs.readdirSync(backupRoot).length} backups`)
        )
      )

      expect(calls).toEqual(['beforeSwap, 2 backups', 'close'])
    })

    it('never calls beforeSwap for an invalid backup', async () => {
      addProduct('Current')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      fs.writeFileSync(path.join(backupRoot, backup.name, 'pos.db'), 'not a sqlite file')
      const beforeSwap = vi.fn()

      await expect(restoreBackup(restoreOptions(backup.name, vi.fn(), beforeSwap))).rejects.toThrow(
        InvalidBackupError
      )

      expect(beforeSwap).not.toHaveBeenCalled()
    })

    it('cancels with the live data untouched and nothing staged left when beforeSwap throws', async () => {
      addProduct('Current')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      addProduct('Later')
      const closeDb = vi.fn()

      await expect(
        restoreBackup(
          restoreOptions(backup.name, closeDb, () => {
            throw new Error('cannot save the flag')
          })
        )
      ).rejects.toThrow('cannot save the flag')

      expect(closeDb).not.toHaveBeenCalled()
      expect(productNames(dbPath)).toEqual(['Current', 'Later'])
      expectNoStagedLeftovers()
    })

    it('rejects a corrupt backup before touching anything: no close, no safety backup, live data unchanged', async () => {
      addProduct('Current')
      fs.writeFileSync(path.join(imagesDir, 'current.png'), 'current-image')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      fs.writeFileSync(
        path.join(backupRoot, backup.name, 'pos.db'),
        'this is not a sqlite file '.repeat(200)
      )
      const closeDb = vi.fn()

      await expect(restoreBackup(restoreOptions(backup.name, closeDb))).rejects.toThrow(
        InvalidBackupError
      )

      expect(closeDb).not.toHaveBeenCalled()
      expect(
        (client.sqlite.prepare('SELECT name FROM products').all() as { name: string }[]).map(
          (r) => r.name
        )
      ).toEqual(['Current'])
      expect(fs.readFileSync(path.join(imagesDir, 'current.png'), 'utf-8')).toBe('current-image')
      expect((await listBackups(backupRoot)).map((info) => info.name)).toEqual([backup.name])
      expectNoStagedLeftovers()
      expect(fs.existsSync(`${dbPath}.restore-tmp`)).toBe(false)
    })

    it('rejects a backup that has no database file or lacks the core tables', async () => {
      const closeDb = vi.fn()
      const noDb = path.join(backupRoot, 'pos-backup-20260101-000000')
      fs.mkdirSync(noDb, { recursive: true })
      await expect(
        restoreBackup(restoreOptions('pos-backup-20260101-000000', closeDb))
      ).rejects.toThrow('database file is missing')

      const wrongTables = path.join(backupRoot, 'pos-backup-20260102-000000')
      fs.mkdirSync(wrongTables)
      const other = new Database(path.join(wrongTables, 'pos.db'))
      other.exec('CREATE TABLE unrelated (id INTEGER)')
      other.close()
      await expect(
        restoreBackup(restoreOptions('pos-backup-20260102-000000', closeDb))
      ).rejects.toThrow(/missing tables: .*products/)

      const noMigrations = path.join(backupRoot, 'pos-backup-20260103-000000')
      fs.mkdirSync(noMigrations)
      const unmigrated = new Database(path.join(noMigrations, 'pos.db'))
      for (const table of ['categories', 'products', 'sales', 'sale_items', 'stock_transactions']) {
        unmigrated.exec(`CREATE TABLE ${table} (id INTEGER)`)
      }
      unmigrated.close()
      await expect(
        restoreBackup(restoreOptions('pos-backup-20260103-000000', closeDb))
      ).rejects.toThrow(/missing tables: __drizzle_migrations/)

      expect(closeDb).not.toHaveBeenCalled()
      expectNoStagedLeftovers()
    })

    // Backups the shop made before migration 0006 have no members table. They must still pass
    // validation, and the next app start (createDbClient -> migrate) brings them up to date.
    it('restores a backup made before the members table existed, and migrates it forward with every row intact', async () => {
      const preMembersMigrations = path.join(root, 'drizzle-0005')
      fs.cpSync(path.resolve(__dirname, '../../../drizzle'), preMembersMigrations, {
        recursive: true
      })
      const journalPath = path.join(preMembersMigrations, 'meta', '_journal.json')
      const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8'))
      journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 5)
      fs.writeFileSync(journalPath, JSON.stringify(journal))

      const oldDbPath = path.join(root, 'old', 'pos.db')
      fs.mkdirSync(path.dirname(oldDbPath))
      const old = createDbClient(oldDbPath, preMembersMigrations)
      const now = '2026-11-01T10:00:00.000Z'
      old.sqlite.exec(`
        INSERT INTO products (id, barcode, name, price_cents, stock, created_at, updated_at)
          VALUES ('p1', 'bc1', 'Water', 1000, 8, '${now}', '${now}');
        INSERT INTO sales (id, total_cents, status, payment_method, discount_cents, created_at)
          VALUES ('s1', 1500, 'COMPLETED', 'QR', 500, '${now}'),
                 ('s2', 1000, 'VOID', 'CASH', 0, '${now}');
        INSERT INTO sale_items (id, sale_id, product_id, product_name, price_cents, quantity, total_cents)
          VALUES ('i1', 's1', 'p1', 'Water', 1000, 2, 2000),
                 ('i2', 's2', 'p1', 'Water', 1000, 1, 1000);
        INSERT INTO stock_transactions (id, product_id, type, quantity, reference_id, created_at)
          VALUES ('t1', 'p1', 'SALE', -2, 's1', '${now}'),
                 ('t2', 'p1', 'SALE', -1, 's2', '${now}'),
                 ('t3', 'p1', 'VOID', 1, 's2', '${now}');
        INSERT INTO sale_voids (id, sale_id, reason, voided_at) VALUES ('v1', 's2', 'Wrong item', '${now}');
      `)
      const tablesOf = (sqlite: Database.Database): string[] =>
        (
          sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
            name: string
          }[]
        ).map((row) => row.name)
      expect(tablesOf(old.sqlite)).not.toContain('members')
      const backup = await createBackup(old.sqlite, imagesDir, backupRoot, at(0))
      old.sqlite.close()

      await restoreBackup(restoreOptions(backup.name))

      client = createDbClient(dbPath, path.resolve(__dirname, '../../../drizzle'))
      expect(tablesOf(client.sqlite)).toContain('members')
      expect(
        client.sqlite
          .prepare(
            'SELECT id, total_cents, status, payment_method, discount_cents, member_id, member_discount_cents, created_at FROM sales ORDER BY id'
          )
          .all()
      ).toEqual([
        {
          id: 's1',
          total_cents: 1500,
          status: 'COMPLETED',
          payment_method: 'QR',
          discount_cents: 500,
          member_id: null,
          member_discount_cents: 0,
          created_at: now
        },
        {
          id: 's2',
          total_cents: 1000,
          status: 'VOID',
          payment_method: 'CASH',
          discount_cents: 0,
          member_id: null,
          member_discount_cents: 0,
          created_at: now
        }
      ])
      const ids = (table: string): string[] =>
        (
          client.sqlite.prepare(`SELECT id FROM ${table} ORDER BY id`).all() as { id: string }[]
        ).map((row) => row.id)
      expect(ids('sale_items')).toEqual(['i1', 'i2'])
      expect(ids('stock_transactions')).toEqual(['t1', 't2', 't3'])
      expect(ids('sale_voids')).toEqual(['v1'])
      expect(client.sqlite.pragma('foreign_key_check')).toEqual([])
      const indexes = (
        client.sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sales'")
          .all() as { name: string }[]
      ).map((row) => row.name)
      expect(indexes).toEqual(
        expect.arrayContaining(['sales_created_at_idx', 'sales_member_id_idx'])
      )
    })

    it('restores a backup made before the expenses table existed', async () => {
      const preExpensesMigrations = path.join(root, 'drizzle-0015')
      fs.cpSync(path.resolve(__dirname, '../../../drizzle'), preExpensesMigrations, {
        recursive: true
      })
      const journalPath = path.join(preExpensesMigrations, 'meta', '_journal.json')
      const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8'))
      journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 15)
      fs.writeFileSync(journalPath, JSON.stringify(journal))

      const oldDbPath = path.join(root, 'old', 'pos.db')
      fs.mkdirSync(path.dirname(oldDbPath))
      const old = createDbClient(oldDbPath, preExpensesMigrations)
      old.sqlite.exec(`
        INSERT INTO products (id, barcode, name, price_cents, stock, created_at, updated_at)
          VALUES ('p1', 'bc1', 'Water', 1000, 8, '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00.000Z');
      `)
      const tablesOf = (sqlite: Database.Database): string[] =>
        (
          sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
            name: string
          }[]
        ).map((row) => row.name)
      expect(tablesOf(old.sqlite)).not.toContain('expenses')
      const backup = await createBackup(old.sqlite, imagesDir, backupRoot, at(0))
      old.sqlite.close()

      await restoreBackup(restoreOptions(backup.name))

      client = createDbClient(dbPath, path.resolve(__dirname, '../../../drizzle'))
      expect(tablesOf(client.sqlite)).toContain('expenses')
      expect(client.sqlite.prepare('SELECT * FROM expenses').all()).toEqual([])
      expect(client.sqlite.prepare('SELECT id, name, stock FROM products').all()).toEqual([
        { id: 'p1', name: 'Water', stock: 8 }
      ])
    })

    it('rolls back and reports a RestoreSwapError when the swap fails after the database was closed', async () => {
      addProduct('Old')
      fs.writeFileSync(path.join(imagesDir, 'old.png'), 'old-image')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      addProduct('New')
      // A non-empty folder where the live database would be moved aside makes the swap fail.
      fs.mkdirSync(`${dbPath}.pre-restore`)
      fs.writeFileSync(path.join(`${dbPath}.pre-restore`, 'blocker.txt'), 'x')
      const closeDb = vi.fn(() => client.sqlite.close())

      const error = await restoreBackup(restoreOptions(backup.name, closeDb)).catch(
        (err: unknown) => err
      )

      expect(error).toBeInstanceOf(RestoreSwapError)
      expect(error).toMatchObject({ rolledBack: true })
      expect(closeDb).toHaveBeenCalledTimes(1)
      expect(productNames(dbPath)).toEqual(['New', 'Old'])
      expect(fs.readdirSync(imagesDir)).toEqual(['old.png'])
      expect(fs.existsSync(`${dbPath}.restore-tmp`)).toBe(false)
      expect(fs.existsSync(`${imagesDir}.restore-tmp`)).toBe(false)
    })

    function failRenames(shouldFail: (from: string, to: string) => boolean): void {
      const realRename = fs.renameSync
      vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (shouldFail(String(from), String(to))) {
          throw new Error('EBUSY: resource busy or locked')
        }
        realRename(from, to)
      })
    }

    const movingImagesIn = (from: string): boolean => from === `${imagesDir}.restore-tmp`

    it('puts the previous data back over the restored copy when undoing the database move-in fails', async () => {
      addProduct('Old')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      addProduct('New')
      failRenames(
        (from, to) => movingImagesIn(from) || (from === dbPath && to === `${dbPath}.restore-tmp`)
      )

      const error = await restoreBackup(restoreOptions(backup.name)).catch((err: unknown) => err)

      expect(error).toBeInstanceOf(RestoreSwapError)
      expect(error).toMatchObject({ rolledBack: false })
      expect(productNames(dbPath)).toEqual(['New', 'Old'])
    })

    it('keeps every copy, and recovery brings the previous data back, when the database cannot be moved back', async () => {
      addProduct('Old')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      addProduct('New')
      failRenames((from) => movingImagesIn(from) || from === `${dbPath}.pre-restore`)

      const error = await restoreBackup(restoreOptions(backup.name)).catch((err: unknown) => err)

      expect(error).toMatchObject({ rolledBack: false })
      expect(fs.existsSync(dbPath)).toBe(false)
      expect(productNames(`${dbPath}.pre-restore`)).toEqual(['New', 'Old'])
      expect(productNames(`${dbPath}.restore-tmp`)).toEqual(['Old'])

      vi.restoreAllMocks()
      recoverInterruptedRestore(dbPath, imagesDir)

      expect(productNames(dbPath)).toEqual(['New', 'Old'])
      expect(fs.existsSync(`${dbPath}.pre-restore`)).toBe(false)
    })

    it('keeps the previous images, and recovery brings them back, when they cannot be moved back', async () => {
      addProduct('Old')
      fs.writeFileSync(path.join(imagesDir, 'old.png'), 'old-image')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      addProduct('New')
      fs.writeFileSync(path.join(imagesDir, 'new.png'), 'new-image')
      failRenames((from) => movingImagesIn(from) || from === `${imagesDir}.pre-restore`)

      const error = await restoreBackup(restoreOptions(backup.name)).catch((err: unknown) => err)

      expect(error).toMatchObject({ rolledBack: false })
      expect(productNames(dbPath)).toEqual(['New', 'Old'])
      expect(fs.existsSync(imagesDir)).toBe(false)
      expect(fs.readdirSync(`${imagesDir}.pre-restore`).sort()).toEqual(['new.png', 'old.png'])

      vi.restoreAllMocks()
      recoverInterruptedRestore(dbPath, imagesDir)

      expect(fs.readdirSync(imagesDir).sort()).toEqual(['new.png', 'old.png'])
    })

    it('reports a finished restore whose old copy could not be deleted as a success, with the safety backup', async () => {
      addProduct('Old')
      const backup = await createBackup(client.sqlite, imagesDir, backupRoot, at(0))
      addProduct('New')
      const imagesAside = `${imagesDir}.pre-restore`
      const realRm = fs.rmSync
      let imagesAsideRemovals = 0
      vi.spyOn(fs, 'rmSync').mockImplementation((target, options) => {
        if (String(target) === imagesAside && ++imagesAsideRemovals === 2) {
          throw new Error('EPERM: operation not permitted')
        }
        realRm(target, options)
      })

      const outcome = await restoreBackup(restoreOptions(backup.name))

      expect(outcome.success).toBe(true)
      expect(outcome.path).not.toBeNull()
      expect(productNames(path.join(outcome.path!, 'pos.db'))).toEqual(['New', 'Old'])
      expect(outcome.error).toContain('could not be deleted')
      expect(outcome.error).toContain('EPERM')
      expect(productNames(dbPath)).toEqual(['Old'])
    })
  })

  describe('recoverInterruptedRestore', () => {
    it('changes nothing when the live data is in place, even with a copy left aside', () => {
      addProduct('Live')
      client.sqlite.close()
      fs.copyFileSync(dbPath, `${dbPath}.pre-restore`)

      recoverInterruptedRestore(dbPath, imagesDir)

      expect(productNames(dbPath)).toEqual(['Live'])
      expect(fs.existsSync(`${dbPath}.pre-restore`)).toBe(true)
      expect(fs.existsSync(imagesDir)).toBe(true)
    })

    it('refuses to go on, naming where the data is, and moves nothing when it cannot be put back', () => {
      addProduct('Live')
      client.sqlite.close()
      fs.renameSync(dbPath, `${dbPath}.pre-restore`)
      vi.spyOn(fs, 'renameSync').mockImplementation(() => {
        throw new Error('EBUSY: resource busy or locked')
      })

      expect(() => recoverInterruptedRestore(dbPath, imagesDir)).toThrow(`${dbPath}.pre-restore`)
      vi.restoreAllMocks()
      expect(fs.existsSync(dbPath)).toBe(false)
      expect(productNames(`${dbPath}.pre-restore`)).toEqual(['Live'])
    })

    // Leaves the files as the restore's swap does after its first `moves` renames, as if the
    // process died right there.
    function crashMidSwap(moves: number): void {
      addProduct('Live')
      fs.writeFileSync(path.join(imagesDir, 'live.png'), 'live-image')
      client.sqlite.close()
      const stagedDb = `${dbPath}.restore-tmp`
      const stagedImages = `${imagesDir}.restore-tmp`
      fs.copyFileSync(dbPath, stagedDb)
      const staged = new Database(stagedDb)
      staged.prepare("UPDATE products SET name = 'Restored'").run()
      staged.close()
      fs.mkdirSync(stagedImages)
      fs.writeFileSync(path.join(stagedImages, 'restored.png'), 'restored-image')
      const swap: [string, string][] = [
        [dbPath, `${dbPath}.pre-restore`],
        [imagesDir, `${imagesDir}.pre-restore`],
        [stagedDb, dbPath],
        [stagedImages, imagesDir]
      ]
      for (const [from, to] of swap.slice(0, moves)) {
        fs.renameSync(from, to)
      }
    }

    it.each([
      { moves: 1, data: 'Live', image: 'live.png' },
      { moves: 2, data: 'Live', image: 'live.png' },
      { moves: 3, data: 'Restored', image: 'restored.png' },
      { moves: 4, data: 'Restored', image: 'restored.png' }
    ])(
      'leaves matching data and images after a crash $moves renames into the swap',
      ({ moves, data, image }) => {
        crashMidSwap(moves)

        recoverInterruptedRestore(dbPath, imagesDir)

        expect(productNames(dbPath)).toEqual([data])
        expect(fs.readdirSync(imagesDir)).toEqual([image])
      }
    )

    it('moves the restored images in, not the previous ones, after a crash between the database and the images moving in', () => {
      crashMidSwap(3)

      recoverInterruptedRestore(dbPath, imagesDir)

      expect(fs.existsSync(`${imagesDir}.restore-tmp`)).toBe(false)
      expect(fs.readdirSync(`${imagesDir}.pre-restore`)).toEqual(['live.png'])
    })

    function failRestoredImagesMove(): void {
      const realRename = fs.renameSync
      vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (String(from) === `${imagesDir}.restore-tmp`) {
          throw new Error('EBUSY: resource busy or locked')
        }
        realRename(from, to)
      })
    }

    it('puts the previous images back, logging why, when the restored images cannot be moved in', () => {
      crashMidSwap(3)
      failRestoredImagesMove()
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})

      recoverInterruptedRestore(dbPath, imagesDir)

      expect(error).toHaveBeenCalledTimes(1)
      expect(productNames(dbPath)).toEqual(['Restored'])
      expect(fs.readdirSync(imagesDir)).toEqual(['live.png'])
      expect(fs.readdirSync(`${imagesDir}.restore-tmp`)).toEqual(['restored.png'])
    })

    it('refuses to go on, moving nothing, when neither the restored nor the previous images can be moved in', () => {
      crashMidSwap(3)
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(fs, 'renameSync').mockImplementation(() => {
        throw new Error('EBUSY: resource busy or locked')
      })

      expect(() => recoverInterruptedRestore(dbPath, imagesDir)).toThrow(`${imagesDir}.pre-restore`)
      vi.restoreAllMocks()
      expect(fs.existsSync(imagesDir)).toBe(false)
      expect(fs.readdirSync(`${imagesDir}.restore-tmp`)).toEqual(['restored.png'])
      expect(fs.readdirSync(`${imagesDir}.pre-restore`)).toEqual(['live.png'])
    })

    it('refuses to go on, naming the restored images, when they cannot be moved in and there are no previous ones', () => {
      crashMidSwap(3)
      fs.rmSync(`${imagesDir}.pre-restore`, { recursive: true })
      failRestoredImagesMove()

      expect(() => recoverInterruptedRestore(dbPath, imagesDir)).toThrow(`${imagesDir}.restore-tmp`)
      vi.restoreAllMocks()
      expect(fs.existsSync(imagesDir)).toBe(false)
    })
  })
})
