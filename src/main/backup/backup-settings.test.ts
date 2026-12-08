import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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
  removeLeftoverSettingsTempFiles,
  InvalidBackupFolderError
} from './backup-settings'
import type { BackupOutcome } from '../../shared/backup'

const outcome: BackupOutcome = {
  at: '2026-01-15T10:00:00.000Z',
  success: false,
  path: null,
  error: 'Backup folder is unreachable'
}

const DEFAULT_SETTINGS = { folder: null, lastOutcome: null, restoredPending: false }

describe('backup settings', () => {
  let root: string
  let settingsPath: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-backup-settings-'))
    settingsPath = path.join(root, 'settings', 'backup-settings.json')
  })

  afterEach(() => {
    vi.restoreAllMocks()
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
        lastOutcome: lateSuccess,
        restoredPending: false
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
    expect(readBackupSettings(settingsPath)).toEqual(DEFAULT_SETTINGS)
    expect(getBackupStatus(settingsPath, 'C:\\default')).toEqual({
      folder: 'C:\\default',
      isDefaultFolder: true,
      lastOutcome: null
    })
  })

  it('falls back to defaults when the file is corrupt or has the wrong shape', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })

    fs.writeFileSync(settingsPath, '{ not json')
    expect(readBackupSettings(settingsPath)).toEqual(DEFAULT_SETTINGS)

    fs.writeFileSync(settingsPath, JSON.stringify({ folder: 5, lastOutcome: { at: 1 } }))
    expect(readBackupSettings(settingsPath)).toEqual(DEFAULT_SETTINGS)

    fs.writeFileSync(settingsPath, 'null')
    expect(readBackupSettings(settingsPath)).toEqual(DEFAULT_SETTINGS)

    fs.writeFileSync(settingsPath, JSON.stringify({ restoredPending: 'yes' }))
    expect(readBackupSettings(settingsPath).restoredPending).toBe(false)
  })

  it('stores the chosen folder and the last outcome, and a patch keeps the other field', () => {
    writeBackupSettings(settingsPath, { folder: 'D:\\Drive' })
    writeBackupSettings(settingsPath, { lastOutcome: outcome })

    expect(readBackupSettings(settingsPath)).toEqual({
      folder: 'D:\\Drive',
      lastOutcome: outcome,
      restoredPending: false
    })
    expect(getBackupFolder(settingsPath, 'C:\\default')).toBe('D:\\Drive')
    expect(getBackupStatus(settingsPath, 'C:\\default')).toEqual({
      folder: 'D:\\Drive',
      isDefaultFolder: false,
      lastOutcome: outcome
    })
  })

  it('keeps a pending restore notice across other writes until it is cleared', () => {
    writeBackupSettings(settingsPath, { restoredPending: true })
    writeBackupSettings(settingsPath, { folder: 'D:\\Drive' })
    expect(readBackupSettings(settingsPath).restoredPending).toBe(true)

    writeBackupSettings(settingsPath, { restoredPending: false })
    expect(readBackupSettings(settingsPath)).toEqual({
      folder: 'D:\\Drive',
      lastOutcome: null,
      restoredPending: false
    })
  })

  it('writes atomically, leaving no temp file behind', () => {
    writeBackupSettings(settingsPath, { folder: 'D:\\Drive' })
    writeBackupSettings(settingsPath, { lastOutcome: outcome })

    expect(fs.readdirSync(path.dirname(settingsPath))).toEqual(['backup-settings.json'])
  })

  it('writes the whole file even when the system takes it in parts', () => {
    const realWrite = fs.writeSync
    vi.spyOn(fs, 'writeSync').mockImplementation((fd, data) =>
      realWrite(fd, String(data).slice(0, 10))
    )

    writeBackupSettings(settingsPath, { folder: 'D:\\Drive', lastOutcome: outcome })

    expect(readBackupSettings(settingsPath)).toEqual({
      folder: 'D:\\Drive',
      lastOutcome: outcome,
      restoredPending: false
    })
  })

  it('refuses to write, leaving the file as it was, when the file exists but cannot be read', () => {
    writeBackupSettings(settingsPath, { folder: 'D:\\Drive', restoredPending: true })
    const realRead = fs.readFileSync
    vi.spyOn(fs, 'readFileSync').mockImplementation((file, options) => {
      if (String(file) === settingsPath) {
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
      }
      return realRead(file, options)
    })

    expect(() => writeBackupSettings(settingsPath, { lastOutcome: outcome })).toThrow('EBUSY')

    vi.restoreAllMocks()
    expect(readBackupSettings(settingsPath)).toEqual({
      folder: 'D:\\Drive',
      lastOutcome: null,
      restoredPending: true
    })
    expect(fs.readdirSync(path.dirname(settingsPath))).toEqual(['backup-settings.json'])
  })

  it('writes the defaults plus the patch when there is no settings file yet', () => {
    writeBackupSettings(settingsPath, { lastOutcome: outcome })

    expect(readBackupSettings(settingsPath)).toEqual({ ...DEFAULT_SETTINGS, lastOutcome: outcome })
  })

  it('writes the defaults plus the patch over a corrupt settings file', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, '{ not json')

    writeBackupSettings(settingsPath, { folder: 'D:\\Drive' })

    expect(readBackupSettings(settingsPath)).toEqual({ ...DEFAULT_SETTINGS, folder: 'D:\\Drive' })
  })

  it('removes its temp file when the settings file cannot be replaced', () => {
    writeBackupSettings(settingsPath, { folder: 'D:\\Drive' })
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('EPERM: operation not permitted')
    })

    expect(() => writeBackupSettings(settingsPath, { lastOutcome: outcome })).toThrow('EPERM')

    expect(fs.readdirSync(path.dirname(settingsPath))).toEqual(['backup-settings.json'])
  })

  describe('removeLeftoverSettingsTempFiles', () => {
    const uuid = '0f8e2b1c-3d4a-4b5c-9d6e-7f8091a2b3c4'

    function createFiles(names: string[]): void {
      fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
      for (const name of names) {
        fs.writeFileSync(path.join(path.dirname(settingsPath), name), 'x')
      }
    }

    it('removes only the temp files a settings write leaves behind', () => {
      createFiles([
        'backup-settings.json',
        `backup-settings.json.${uuid}.tmp`,
        'backup-settings.json.6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.tmp',
        'backup-settings.json.tmp',
        'backup-settings.json.not-a-uuid.tmp',
        `other-settings.json.${uuid}.tmp`,
        `xbackup-settings.json.${uuid}.tmp`,
        'notes.txt'
      ])

      removeLeftoverSettingsTempFiles(settingsPath)

      expect(fs.readdirSync(path.dirname(settingsPath)).sort()).toEqual([
        'backup-settings.json',
        'backup-settings.json.not-a-uuid.tmp',
        'backup-settings.json.tmp',
        'notes.txt',
        `other-settings.json.${uuid}.tmp`,
        `xbackup-settings.json.${uuid}.tmp`
      ])
    })

    it('does nothing, without throwing, when the settings folder does not exist', () => {
      expect(() => removeLeftoverSettingsTempFiles(settingsPath)).not.toThrow()
    })

    it('logs and goes on when a temp file cannot be deleted', () => {
      createFiles([`backup-settings.json.${uuid}.tmp`])
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(fs, 'rmSync').mockImplementation(() => {
        throw new Error('EPERM: operation not permitted')
      })

      expect(() => removeLeftoverSettingsTempFiles(settingsPath)).not.toThrow()
      expect(error).toHaveBeenCalledTimes(1)
    })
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
