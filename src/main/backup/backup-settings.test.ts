import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {
  readBackupSettings,
  writeBackupSettings,
  getBackupFolder,
  getBackupStatus,
  assertUsableBackupFolder,
  replaceLastOutcome,
  InvalidBackupFolderError
} from './backup-settings'
import type { BackupOutcome } from '../../shared/backup'

const outcome: BackupOutcome = {
  at: '2026-01-15T10:00:00.000Z',
  success: false,
  path: null,
  error: 'Backup folder is unreachable'
}

describe('backup settings', () => {
  let root: string
  let settingsPath: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-backup-settings-'))
    settingsPath = path.join(root, 'settings', 'backup-settings.json')
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  describe('replaceLastOutcome', () => {
    const lateSuccess: BackupOutcome = {
      at: outcome.at,
      success: true,
      path: 'D:\\backups\\pos-backup-20260115-170000',
      error: null
    }

    it('replaces the stored outcome when it is still the expected one, keeping the folder', () => {
      writeBackupSettings(settingsPath, { folder: 'E:\\usb', lastOutcome: outcome })

      replaceLastOutcome(settingsPath, { ...outcome }, lateSuccess)

      expect(readBackupSettings(settingsPath)).toEqual({
        folder: 'E:\\usb',
        lastOutcome: lateSuccess
      })
    })

    it('leaves the file unchanged when a different outcome was recorded since', () => {
      const newer: BackupOutcome = { ...outcome, at: '2026-01-15T11:00:00.000Z' }
      writeBackupSettings(settingsPath, { folder: 'E:\\usb', lastOutcome: newer })
      const before = fs.readFileSync(settingsPath, 'utf-8')

      replaceLastOutcome(settingsPath, outcome, lateSuccess)

      expect(fs.readFileSync(settingsPath, 'utf-8')).toBe(before)
    })

    it('writes nothing when there is no settings file or no recorded outcome', () => {
      replaceLastOutcome(settingsPath, outcome, lateSuccess)
      expect(fs.existsSync(settingsPath)).toBe(false)

      writeBackupSettings(settingsPath, { folder: 'E:\\usb' })
      replaceLastOutcome(settingsPath, outcome, lateSuccess)
      expect(readBackupSettings(settingsPath).lastOutcome).toBeNull()
    })
  })

  it('falls back to defaults when the file is missing', () => {
    expect(readBackupSettings(settingsPath)).toEqual({ folder: null, lastOutcome: null })
    expect(getBackupStatus(settingsPath, 'C:\\default')).toEqual({
      folder: 'C:\\default',
      isDefaultFolder: true,
      lastOutcome: null
    })
  })

  it('falls back to defaults when the file is corrupt or has the wrong shape', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })

    fs.writeFileSync(settingsPath, '{ not json')
    expect(readBackupSettings(settingsPath)).toEqual({ folder: null, lastOutcome: null })

    fs.writeFileSync(settingsPath, JSON.stringify({ folder: 5, lastOutcome: { at: 1 } }))
    expect(readBackupSettings(settingsPath)).toEqual({ folder: null, lastOutcome: null })

    fs.writeFileSync(settingsPath, 'null')
    expect(readBackupSettings(settingsPath)).toEqual({ folder: null, lastOutcome: null })
  })

  it('stores the chosen folder and the last outcome, and a patch keeps the other field', () => {
    writeBackupSettings(settingsPath, { folder: 'D:\\Drive' })
    writeBackupSettings(settingsPath, { lastOutcome: outcome })

    expect(readBackupSettings(settingsPath)).toEqual({ folder: 'D:\\Drive', lastOutcome: outcome })
    expect(getBackupFolder(settingsPath, 'C:\\default')).toBe('D:\\Drive')
    expect(getBackupStatus(settingsPath, 'C:\\default')).toEqual({
      folder: 'D:\\Drive',
      isDefaultFolder: false,
      lastOutcome: outcome
    })
  })

  it('writes atomically, leaving no temp file behind', () => {
    writeBackupSettings(settingsPath, { folder: 'D:\\Drive' })
    writeBackupSettings(settingsPath, { lastOutcome: outcome })

    expect(fs.readdirSync(path.dirname(settingsPath))).toEqual(['backup-settings.json'])
  })
})

describe('assertUsableBackupFolder', () => {
  let root: string
  let imagesDir: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-backup-folder-'))
    imagesDir = path.join(root, 'product-images')
    fs.mkdirSync(imagesDir)
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('accepts a writable folder, creating it if needed, and leaves no probe file behind', () => {
    const folder = path.join(root, 'drive', 'backups')

    expect(() => assertUsableBackupFolder(folder, imagesDir)).not.toThrow()

    expect(fs.readdirSync(folder)).toEqual([])
  })

  it('rejects the images folder and anything inside it', () => {
    expect(() => assertUsableBackupFolder(imagesDir, imagesDir)).toThrow(InvalidBackupFolderError)
    expect(() => assertUsableBackupFolder(path.join(imagesDir, 'sub'), imagesDir)).toThrow(
      InvalidBackupFolderError
    )
    expect(() =>
      assertUsableBackupFolder(path.join(imagesDir, '..', 'product-images', 'x'), imagesDir)
    ).toThrow(InvalidBackupFolderError)
  })

  it('accepts a sibling whose name merely starts with the images folder name', () => {
    expect(() => assertUsableBackupFolder(`${imagesDir}-backups`, imagesDir)).not.toThrow()
  })

  it('rejects a folder that cannot be written to', () => {
    const blocker = path.join(root, 'a-file')
    fs.writeFileSync(blocker, 'x')

    expect(() => assertUsableBackupFolder(path.join(blocker, 'sub'), imagesDir)).toThrow(
      InvalidBackupFolderError
    )
  })
})
