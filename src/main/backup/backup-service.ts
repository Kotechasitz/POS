import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { BACKUP_KEEP_COUNT, type BackupInfo, type BackupOutcome } from '../../shared/backup'

export const BACKUP_DB_FILE = 'pos.db'
export const BACKUP_IMAGES_DIR = 'product-images'
export const QUIT_BACKUP_TIMEOUT_MS = 30_000

const BACKUP_NAME_PATTERN = /^pos-backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/
const STAGING_NAME_PATTERN = /^pos-backup-\d{8}-\d{6}\.tmp$/
const BACKUP_NAME_RESOLUTION_MS = 1000
// Tables from the first migration; later ones are added by the migrations that run when a restored
// database is opened. __drizzle_migrations must exist too: without it the app would try to re-run
// every migration on the restored file and fail to start.
const REQUIRED_TABLES = [
  'categories',
  'products',
  'sales',
  'sale_items',
  'stock_transactions',
  '__drizzle_migrations'
]

export class BackupNotFoundError extends Error {
  constructor(name: string) {
    super(`No backup named "${name}" was found in the backup folder`)
    this.name = 'BackupNotFoundError'
  }
}

export class InvalidBackupError extends Error {
  constructor(reason: string) {
    super(`This backup cannot be restored: ${reason}`)
    this.name = 'InvalidBackupError'
  }
}

// Thrown when the swap failed after the live database was already closed. rolledBack is false
// when the previous data may not be fully back in place.
export class RestoreSwapError extends Error {
  constructor(
    cause: unknown,
    readonly rolledBack: boolean
  ) {
    super(`Restore failed while replacing the data: ${errorMessage(cause)}`)
    this.name = 'RestoreSwapError'
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0')
}

function backupName(date: Date): string {
  return (
    `pos-backup-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  )
}

function createdAtFromName(name: string): string {
  const [, year, month, day, hour, minute, second] = BACKUP_NAME_PATTERN.exec(name)!.map(Number)
  return new Date(year, month - 1, day, hour, minute, second).toISOString()
}

async function directorySize(dir: string): Promise<number> {
  let total = 0
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      total += await directorySize(entryPath)
    } else if (entry.isFile()) {
      total += (await fs.promises.stat(entryPath)).size
    }
  }
  return total
}

// Only real directories with the exact backup name: a file, a symlink, a .tmp folder or any
// other lookalike in a user-chosen folder is never listed, restored or pruned.
async function backupNames(backupRoot: string): Promise<string[]> {
  try {
    return (await fs.promises.readdir(backupRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && BACKUP_NAME_PATTERN.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .reverse()
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw err
  }
}

export async function listBackups(backupRoot: string): Promise<BackupInfo[]> {
  return Promise.all(
    (await backupNames(backupRoot)).map(async (name) => ({
      name,
      createdAt: createdAtFromName(name),
      sizeBytes: await directorySize(path.join(backupRoot, name))
    }))
  )
}

// The .tmp folders of createBackup calls still running in this process. Another process can't be
// writing one: the app holds the single-instance lock.
const stagingInProgress = new Set<string>()

// A backup cut off by quitting (runBackupSafely's timeout) leaves its .tmp folder behind, and
// nothing else ever lists or prunes it. A folder that can't be removed (locked by a sync client)
// must not fail the new backup.
async function removeStaleStaging(backupRoot: string): Promise<void> {
  const entries = await fs.promises.readdir(backupRoot, { withFileTypes: true })
  for (const entry of entries) {
    const entryPath = path.join(backupRoot, entry.name)
    if (
      entry.isDirectory() &&
      STAGING_NAME_PATTERN.test(entry.name) &&
      !stagingInProgress.has(entryPath)
    ) {
      await fs.promises.rm(entryPath, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

// The last time the data was written: the newer mtime of pos.db and its WAL. Read it before the
// app opens the database, since opening and migrating write to these files. Null when neither
// exists (a fresh install).
export async function readLastDataWrite(dbPath: string): Promise<number | null> {
  const times = await Promise.all(
    [dbPath, `${dbPath}-wal`].map((file) =>
      fs.promises.stat(file).then(
        (stats) => stats.mtimeMs,
        () => null
      )
    )
  )
  const known = times.filter((time): time is number => time !== null)
  return known.length > 0 ? Math.max(...known) : null
}

// True when data was written after the newest backup was taken. Backup names round down to the
// second, so a write less than a second after a backup's time counts as already in it. A newest
// backup dated in the future means the clock went back: its date can't be trusted, so back up.
export async function needsStartupBackup(
  backupRoot: string,
  lastDataWrite: number | null,
  now: Date = new Date()
): Promise<boolean> {
  if (lastDataWrite === null) {
    return false
  }
  const [newest] = await backupNames(backupRoot)
  if (!newest) {
    return true
  }
  const newestAt = Date.parse(createdAtFromName(newest))
  return newestAt > now.getTime() || lastDataWrite >= newestAt + BACKUP_NAME_RESOLUTION_MS
}

// Creates <backupRoot>/pos-backup-YYYYMMDD-HHmmss with a consistent copy of the database and the
// product images. Everything is built under a .tmp name and renamed last, so a crash never leaves
// a half-written folder that counts as a backup. The database snapshot is taken into a local temp
// folder first, so the only work done against the (possibly slow or unplugged) target is async.
export async function createBackup(
  sqlite: Database.Database,
  imagesDir: string,
  backupRoot: string,
  at?: Date
): Promise<BackupInfo> {
  // Empties the WAL into pos.db before the backup's time is taken, so closing the database later
  // leaves pos.db's mtime alone and needsStartupBackup sees no change after this backup.
  sqlite.pragma('wal_checkpoint(TRUNCATE)')
  const now = at ?? new Date()
  await fs.promises.mkdir(backupRoot, { recursive: true })
  await removeStaleStaging(backupRoot)

  const snapshotDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pos-snapshot-'))
  let stagingDir: string | null = null
  try {
    const snapshotFile = path.join(snapshotDir, BACKUP_DB_FILE)
    await sqlite.backup(snapshotFile)

    let name = backupName(now)
    for (let next = now; fs.existsSync(path.join(backupRoot, name));) {
      next = new Date(next.getTime() + 1000)
      name = backupName(next)
    }

    stagingDir = path.join(backupRoot, `${name}.tmp`)
    stagingInProgress.add(stagingDir)
    await fs.promises.rm(stagingDir, { recursive: true, force: true })
    await fs.promises.mkdir(path.join(stagingDir, BACKUP_IMAGES_DIR), { recursive: true })
    await fs.promises.copyFile(snapshotFile, path.join(stagingDir, BACKUP_DB_FILE))
    if (fs.existsSync(imagesDir)) {
      await fs.promises.cp(imagesDir, path.join(stagingDir, BACKUP_IMAGES_DIR), { recursive: true })
    }

    const finalDir = path.join(backupRoot, name)
    await fs.promises.rename(stagingDir, finalDir)
    stagingInProgress.delete(stagingDir)
    stagingDir = null
    return {
      name,
      createdAt: createdAtFromName(name),
      sizeBytes: await directorySize(finalDir)
    }
  } catch (err) {
    if (stagingDir) {
      await fs.promises.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
      stagingInProgress.delete(stagingDir)
    }
    throw err
  } finally {
    await fs.promises.rm(snapshotDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

// Keeps `keep` backups: every protected one, then the newest of the rest. Names follow the clock,
// so a backup just made with the clock behind sorts oldest; protecting it stops it being pruned at
// once. Returns the names that could not be deleted (for example locked by a sync client) instead
// of throwing.
export async function pruneBackups(
  backupRoot: string,
  { keep = BACKUP_KEEP_COUNT, protect = [] }: { keep?: number; protect?: readonly string[] } = {}
): Promise<string[]> {
  const names = await backupNames(backupRoot)
  const kept = new Set(names.filter((name) => protect.includes(name)))
  for (const name of names) {
    if (kept.size >= keep) {
      break
    }
    kept.add(name)
  }
  const failed: string[] = []
  for (const name of names.filter((candidate) => !kept.has(candidate))) {
    try {
      await fs.promises.rm(path.join(backupRoot, name), { recursive: true, force: true })
    } catch {
      failed.push(name)
    }
  }
  return failed
}

export interface RunBackupOptions {
  sqlite: Database.Database
  imagesDir: string
  backupRoot: string
  keep?: number
  timeoutMs?: number
  now?: Date
  create?: typeof createBackup
}

export interface BackupJob {
  outcome: Promise<BackupOutcome>
  finished: Promise<BackupOutcome>
}

// `outcome` never rejects and settles within timeoutMs: a failed, unreachable or hung backup comes
// back as an outcome to record, so quitting the app is never blocked by it. Nothing can cancel a
// copy in flight, so after a timeout the work goes on; `finished` settles, also without
// rejecting, when it really stops, with what actually happened.
export function startBackup(options: RunBackupOptions): BackupJob {
  const { sqlite, imagesDir, backupRoot, keep, timeoutMs = QUIT_BACKUP_TIMEOUT_MS } = options
  const create = options.create ?? createBackup
  const at = (options.now ?? new Date()).toISOString()

  const work = (async () => {
    const info = await create(sqlite, imagesDir, backupRoot, options.now)
    await pruneBackups(backupRoot, { keep, protect: [info.name] })
    return info
  })()
  let timer: NodeJS.Timeout | undefined
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(new Error(`Backup did not finish within ${Math.round(timeoutMs / 1000)} seconds`)),
      timeoutMs
    )
  })
  const failure = (err: unknown): BackupOutcome => ({
    at,
    success: false,
    path: null,
    error: errorMessage(err)
  })
  const finished = work.then(
    (info): BackupOutcome => ({
      at,
      success: true,
      path: path.join(backupRoot, info.name),
      error: null
    }),
    failure
  )
  const outcome = Promise.race([finished, timedOut])
    .catch(failure)
    .finally(() => clearTimeout(timer))
  return { outcome, finished }
}

export function runBackupSafely(options: RunBackupOptions): Promise<BackupOutcome> {
  return startBackup(options).outcome
}

function pathExists(target: string): Promise<boolean> {
  return fs.promises.access(target).then(
    () => true,
    () => false
  )
}

async function stageRestore(
  backupDir: string,
  stagedDb: string,
  stagedImages: string
): Promise<void> {
  if (!(await pathExists(path.join(backupDir, BACKUP_DB_FILE)))) {
    throw new InvalidBackupError('the database file is missing')
  }
  await fs.promises.rm(stagedDb, { force: true })
  await fs.promises.rm(stagedImages, { recursive: true, force: true })
  await fs.promises.copyFile(path.join(backupDir, BACKUP_DB_FILE), stagedDb)
  const backupImages = path.join(backupDir, BACKUP_IMAGES_DIR)
  if (await pathExists(backupImages)) {
    await fs.promises.cp(backupImages, stagedImages, { recursive: true })
  } else {
    await fs.promises.mkdir(stagedImages, { recursive: true })
  }
}

function discardStaged(stagedDb: string, stagedImages: string): void {
  for (const file of [stagedDb, `${stagedDb}-wal`, `${stagedDb}-shm`]) {
    fs.rmSync(file, { force: true })
  }
  fs.rmSync(stagedImages, { recursive: true, force: true })
}

// Opens the staged copy (not the user's folder, which may be read-only) and checks it is a
// healthy database with the core tables.
function validateStagedDatabase(stagedDb: string): void {
  let db: Database.Database
  try {
    db = new Database(stagedDb, { fileMustExist: true })
  } catch (err) {
    throw new InvalidBackupError(`the database file could not be opened (${errorMessage(err)})`)
  }
  try {
    const check = db.pragma('quick_check', { simple: true })
    if (check !== 'ok') {
      throw new InvalidBackupError(`the database failed its integrity check (${String(check)})`)
    }
    const tables = new Set(
      (
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
          name: string
        }[]
      ).map((row) => row.name)
    )
    const missing = REQUIRED_TABLES.filter((table) => !tables.has(table))
    if (missing.length > 0) {
      throw new InvalidBackupError(`the database is missing tables: ${missing.join(', ')}`)
    }
  } catch (err) {
    if (err instanceof InvalidBackupError) {
      throw err
    }
    throw new InvalidBackupError(`the database could not be read (${errorMessage(err)})`)
  } finally {
    db.close()
  }
}

// Moves the live data aside, moves the staged copy in, and puts the live data back if anything
// fails. Renaming over an existing directory fails on Windows, hence the aside step.
function swapIn(dbPath: string, imagesDir: string, stagedDb: string, stagedImages: string): void {
  const dbAside = `${dbPath}.pre-restore`
  const imagesAside = `${imagesDir}.pre-restore`
  const moved: [string, string][] = []
  const move = (from: string, to: string): void => {
    fs.renameSync(from, to)
    moved.push([from, to])
  }

  try {
    fs.rmSync(dbAside, { force: true })
    fs.rmSync(imagesAside, { recursive: true, force: true })
    for (const stale of [`${dbPath}-wal`, `${dbPath}-shm`]) {
      fs.rmSync(stale, { force: true })
    }
    if (fs.existsSync(dbPath)) move(dbPath, dbAside)
    if (fs.existsSync(imagesDir)) move(imagesDir, imagesAside)
    move(stagedDb, dbPath)
    move(stagedImages, imagesDir)
  } catch (err) {
    let rolledBack = true
    for (const [from, to] of moved.reverse()) {
      try {
        fs.renameSync(to, from)
      } catch {
        // best effort: the safety backup still holds the previous data
        rolledBack = false
      }
    }
    throw new RestoreSwapError(err, rolledBack)
  }
}

// The restore is already done: a copy left behind only takes disk space until the next restore.
function removeAsideCopies(dbPath: string, imagesDir: string): string | null {
  try {
    fs.rmSync(`${dbPath}.pre-restore`, { force: true })
    fs.rmSync(`${imagesDir}.pre-restore`, { recursive: true, force: true })
    return null
  } catch (err) {
    return errorMessage(err)
  }
}

// A restore whose rollback failed, or a crash mid-swap, can leave the live data only in its
// .pre-restore copy. Puts it back before the database is opened, so the app never starts on a new
// empty database while the real data sits aside. A crash after the restored database moved in but
// before its images did finishes the swap instead, so that database never runs with the old images.
export function recoverInterruptedRestore(dbPath: string, imagesDir: string): void {
  const stagedImages = stagedPath(imagesDir)
  const imagesAside = `${imagesDir}.pre-restore`
  const restoredDbIsLive =
    fs.existsSync(dbPath) && fs.existsSync(`${dbPath}.pre-restore`) && fs.existsSync(stagedImages)
  putBack(dbPath, `${dbPath}.pre-restore`)
  if (restoredDbIsLive && !fs.existsSync(imagesDir)) {
    try {
      fs.renameSync(stagedImages, imagesDir)
      return
    } catch (err) {
      if (!fs.existsSync(imagesAside)) {
        throw notPutBack('The images of a restore that did not finish are', stagedImages, err)
      }
      // Out-of-date pictures beat a shop that can't open: the previous images go back instead.
      console.error('Could not move the restored images in; putting the previous ones back', err)
    }
  }
  putBack(imagesDir, imagesAside)
}

function putBack(live: string, aside: string): void {
  if (fs.existsSync(live) || !fs.existsSync(aside)) {
    return
  }
  try {
    fs.renameSync(aside, live)
  } catch (err) {
    throw notPutBack('The data from before a failed restore is', aside, err)
  }
}

function notPutBack(what: string, source: string, err: unknown): Error {
  return new Error(
    `${what} in ${source} and could not be put back ` +
      `(${errorMessage(err)}). Close any program that may be using it and open the POS again.`
  )
}

function stagedPath(live: string): string {
  return `${live}.restore-tmp`
}

export interface RestoreOptions {
  name: unknown
  backupRoot: string
  dbPath: string
  imagesDir: string
  sqlite: Database.Database
  closeDb: () => void
  // Runs once the backup is staged, checked and the safety backup taken, before the database is
  // closed or any live file moves; throwing from it cancels the restore with the data untouched.
  beforeSwap: () => void
  keep?: number
  now?: Date
}

// Restores a listed backup over the live data. Every step before closeDb() leaves the current data
// untouched when it throws. A failure after closeDb() is rolled back and reported as a
// RestoreSwapError, so the caller knows the database is closed and the app must restart.
// Returns the outcome of the safety backup that was taken first.
export async function restoreBackup(options: RestoreOptions): Promise<BackupOutcome> {
  const { name, backupRoot, dbPath, imagesDir, sqlite, closeDb } = options
  if (typeof name !== 'string' || !(await backupNames(backupRoot)).includes(name)) {
    throw new BackupNotFoundError(String(name))
  }

  const stagedDb = stagedPath(dbPath)
  const stagedImages = stagedPath(imagesDir)
  try {
    await stageRestore(path.join(backupRoot, name), stagedDb, stagedImages)
    validateStagedDatabase(stagedDb)

    const safety = await createBackup(sqlite, imagesDir, backupRoot, options.now)
    const outcome: BackupOutcome = {
      at: (options.now ?? new Date()).toISOString(),
      success: true,
      path: path.join(backupRoot, safety.name),
      error: null
    }
    // The backup being restored stays listed for the shop to go back to, and the safety backup is
    // kept even when the clock is behind and it sorts oldest.
    await pruneBackups(backupRoot, { keep: options.keep, protect: [safety.name, name] })

    options.beforeSwap()
    closeDb()
    swapIn(dbPath, imagesDir, stagedDb, stagedImages)
    const cleanupError = removeAsideCopies(dbPath, imagesDir)
    return cleanupError === null
      ? outcome
      : {
          ...outcome,
          error: `Restored, but the copy of the previous data could not be deleted: ${cleanupError}`
        }
  } catch (err) {
    // After an incomplete rollback a staged copy may be the only live-ready copy of some data;
    // the next restore's staging removes what is left.
    if (!(err instanceof RestoreSwapError && !err.rolledBack)) {
      discardStaged(stagedDb, stagedImages)
    }
    throw err
  }
}
