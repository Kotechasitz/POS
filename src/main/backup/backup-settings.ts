import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { BackupOutcome, BackupStatus } from '../../shared/backup'

interface BackupSettings {
  folder: string | null
  lastOutcome: BackupOutcome | null
}

export class InvalidBackupFolderError extends Error {
  constructor(reason: string) {
    super(`This folder cannot be used for backups: ${reason}`)
    this.name = 'InvalidBackupFolderError'
  }
}

function isOutcome(value: unknown): value is BackupOutcome {
  const outcome = value as BackupOutcome | null
  return (
    typeof outcome === 'object' &&
    outcome !== null &&
    typeof outcome.at === 'string' &&
    typeof outcome.success === 'boolean' &&
    (outcome.path === null || typeof outcome.path === 'string') &&
    (outcome.error === null || typeof outcome.error === 'string')
  )
}

// A missing or corrupt file means defaults: bad settings must never stop the app from starting.
export function readBackupSettings(settingsPath: string): BackupSettings {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')) as Partial<BackupSettings>
    return {
      folder: typeof parsed.folder === 'string' && parsed.folder.length > 0 ? parsed.folder : null,
      lastOutcome: isOutcome(parsed.lastOutcome) ? parsed.lastOutcome : null
    }
  } catch {
    return { folder: null, lastOutcome: null }
  }
}

export function writeBackupSettings(settingsPath: string, patch: Partial<BackupSettings>): void {
  const next = { ...readBackupSettings(settingsPath), ...patch }
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
  const tempPath = `${settingsPath}.${randomUUID()}.tmp`
  fs.writeFileSync(tempPath, JSON.stringify(next, null, 2), 'utf-8')
  fs.renameSync(tempPath, settingsPath)
}

// Records `next` only while `expected` is still the recorded outcome, so an outcome recorded since
// by another backup or a restore is never overwritten.
export function replaceLastOutcome(
  settingsPath: string,
  expected: BackupOutcome,
  next: BackupOutcome
): void {
  const current = readBackupSettings(settingsPath).lastOutcome
  if (
    current?.at === expected.at &&
    current.success === expected.success &&
    current.path === expected.path &&
    current.error === expected.error
  ) {
    writeBackupSettings(settingsPath, { lastOutcome: next })
  }
}

export function getBackupFolder(settingsPath: string, defaultFolder: string): string {
  return readBackupSettings(settingsPath).folder ?? defaultFolder
}

export function getBackupStatus(settingsPath: string, defaultFolder: string): BackupStatus {
  const settings = readBackupSettings(settingsPath)
  return {
    folder: settings.folder ?? defaultFolder,
    isDefaultFolder: settings.folder === null,
    lastOutcome: settings.lastOutcome
  }
}

function isSameOrInside(candidate: string, parent: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

// Writes and deletes a probe file: fs.access(W_OK) ignores folder permissions on Windows.
// A folder equal to or inside the images folder is refused: the backup would copy the images into
// themselves, and a restore moves that folder aside.
export function assertUsableBackupFolder(folder: string, imagesDir: string): void {
  if (isSameOrInside(folder, imagesDir)) {
    throw new InvalidBackupFolderError('it is inside the product images folder')
  }
  try {
    fs.mkdirSync(folder, { recursive: true })
    const probe = path.join(folder, `.pos-write-test-${randomUUID()}`)
    fs.writeFileSync(probe, '')
    fs.rmSync(probe)
  } catch (err) {
    throw new InvalidBackupFolderError(
      `it is not writable (${err instanceof Error ? err.message : String(err)})`
    )
  }
}
