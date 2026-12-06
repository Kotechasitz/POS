import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'

// Own userData folder, so product-images.test.ts wiping dev-product-images can't race this file.
const testUserDataDir = path.join(
  os.tmpdir(),
  `pos-receipt-repo-userdata-${Date.now()}-${process.pid}`
)
const isMock = vi.hoisted(() => ({ dev: false }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => testUserDataDir) } }))

import { createDbClient, type DbClient } from '../client'
import { receiptSettings } from '../schema'
import { getProductImagesPath } from '../db-path'
import { createBackup, BACKUP_DB_FILE, BACKUP_IMAGES_DIR } from '../../backup/backup-service'
import {
  getReceiptSettings,
  saveReceiptSettings,
  setReceiptLogo,
  storeReceiptLogo,
  readReceiptLogoDataUri,
  ReceiptSettingsValidationError,
  RECEIPT_LOGO_MAX_BYTES
} from './receipt-settings-repository'
import { EMPTY_RECEIPT_SETTINGS, isReadyToPrint } from '../../../shared/receipt'

const VALID_INPUT = {
  shopName: 'Happy Paws',
  address: '1 Main Road\nBangkok 10110',
  phone: '021234567',
  taxId: '0105555555555',
  footer: 'Thank you',
  paperWidthMm: 58,
  printerName: 'XP-80C'
}

describe('receipt settings repository', () => {
  let dbFile: string
  let client: DbClient
  let sourceDir: string

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-receipt-repo-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
    sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-receipt-logo-source-'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
    fs.rmSync(sourceDir, { recursive: true, force: true })
    fs.rmSync(getProductImagesPath(), { recursive: true, force: true })
  })

  afterAll(() => {
    fs.rmSync(testUserDataDir, { recursive: true, force: true })
  })

  function sourceImage(name: string, bytes: number): string {
    const file = path.join(sourceDir, name)
    fs.writeFileSync(file, Buffer.alloc(bytes, 7))
    return file
  }

  function storedImages(): string[] {
    const dir = getProductImagesPath()
    return fs.existsSync(dir) ? fs.readdirSync(dir) : []
  }

  function rawRows(): (typeof receiptSettings.$inferSelect)[] {
    return client.db.select().from(receiptSettings).all()
  }

  describe('settings', () => {
    it('starts empty, 80 mm, with no printer, and is not ready to print', () => {
      const settings = getReceiptSettings(client.db)

      expect(settings).toEqual(EMPTY_RECEIPT_SETTINGS)
      expect(settings.paperWidthMm).toBe(80)
      expect(isReadyToPrint(settings)).toBe(false)
    })

    it('saves trimmed values, drops unknown keys, never takes a logo from the input, and keeps one row', () => {
      const saved = saveReceiptSettings(client.db, {
        ...VALID_INPUT,
        shopName: '  Happy Paws  ',
        address: '  1 Main Road\nBangkok 10110 \n',
        phone: ' 021234567 ',
        taxId: ' 0105555555555 ',
        footer: ' Thank you ',
        printerName: '  XP-80C ',
        logoFilename: '../../pos.db',
        id: 7,
        extra: 'ignored'
      })

      const expected = { ...VALID_INPUT, logoFilename: null }
      expect(saved).toEqual(expected)
      expect(getReceiptSettings(client.db)).toEqual(expected)
      expect(isReadyToPrint(saved)).toBe(true)

      saveReceiptSettings(client.db, { ...VALID_INPUT, shopName: 'Second Name' })

      const rows = rawRows()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: 1, shopName: 'Second Name', logoFilename: null })
    })

    it('accepts an empty phone, tax id and footer, no printer, and text at exactly each length limit', () => {
      const saved = saveReceiptSettings(client.db, {
        shopName: 'S'.repeat(100),
        address: 'A'.repeat(300),
        phone: '',
        taxId: '',
        footer: 'F'.repeat(300),
        paperWidthMm: 80,
        printerName: null
      })

      expect(saved).toMatchObject({ phone: '', taxId: '', paperWidthMm: 80, printerName: null })
      expect(saved.shopName).toHaveLength(100)

      expect(
        saveReceiptSettings(client.db, { ...VALID_INPUT, phone: '0'.repeat(30) }).phone
      ).toHaveLength(30)
    })

    it('rejects invalid input and changes nothing, before and after a first save', () => {
      const invalidInputs: unknown[] = [
        null,
        'Happy Paws',
        [],
        { ...VALID_INPUT, shopName: '   ' },
        { ...VALID_INPUT, address: '' },
        { ...VALID_INPUT, taxId: '010555555555' },
        { ...VALID_INPUT, taxId: '010555555555A' },
        { ...VALID_INPUT, paperWidthMm: 70 },
        { ...VALID_INPUT, paperWidthMm: '80' },
        { ...VALID_INPUT, printerName: '   ' },
        { ...VALID_INPUT, printerName: 5 },
        { ...VALID_INPUT, phone: 21234567 },
        { ...VALID_INPUT, footer: undefined },
        { ...VALID_INPUT, shopName: 'S'.repeat(101) },
        { ...VALID_INPUT, address: 'A'.repeat(301) },
        { ...VALID_INPUT, phone: '0'.repeat(31) },
        { ...VALID_INPUT, footer: 'F'.repeat(301) }
      ]

      for (const input of invalidInputs) {
        expect(() => saveReceiptSettings(client.db, input)).toThrow(ReceiptSettingsValidationError)
      }
      expect(rawRows()).toEqual([])

      saveReceiptSettings(client.db, VALID_INPUT)
      const before = rawRows()

      for (const input of invalidInputs) {
        expect(() => saveReceiptSettings(client.db, input)).toThrow(ReceiptSettingsValidationError)
      }
      expect(rawRows()).toEqual(before)
    })

    it('isReadyToPrint needs both a shop name and an address', () => {
      const ready = { ...EMPTY_RECEIPT_SETTINGS, shopName: 'Shop', address: 'Road' }

      expect(isReadyToPrint(ready)).toBe(true)
      expect(isReadyToPrint({ ...ready, shopName: '  ' })).toBe(false)
      expect(isReadyToPrint({ ...ready, address: '' })).toBe(false)
    })
  })

  describe('logo', () => {
    it('stores a logo in the product-images folder, keeps it across a settings save, and deletes the old file when replaced', () => {
      const first = storeReceiptLogo(client.db, sourceImage('logo.png', 10)).logoFilename
      expect(first).toMatch(/\.png$/)
      expect(storedImages()).toEqual([first])

      expect(saveReceiptSettings(client.db, VALID_INPUT).logoFilename).toBe(first)

      const second = storeReceiptLogo(client.db, sourceImage('logo.JPEG', 10))

      expect(second).toMatchObject({ shopName: 'Happy Paws', paperWidthMm: 58 })
      expect(second.logoFilename).toMatch(/\.jpeg$/)
      expect(storedImages()).toEqual([second.logoFilename])
      expect(storeReceiptLogo(client.db, sourceImage('logo.jpg', 10)).logoFilename).toMatch(
        /\.jpg$/
      )
      expect(storedImages()).toHaveLength(1)
    })

    it('removing the logo deletes its file and clears the filename', () => {
      storeReceiptLogo(client.db, sourceImage('logo.png', 10))

      const settings = setReceiptLogo(client.db, null)

      expect(settings.logoFilename).toBeNull()
      expect(getReceiptSettings(client.db).logoFilename).toBeNull()
      expect(storedImages()).toEqual([])
    })

    it('rejects a GIF or a file over 300 KB without copying it, and accepts exactly 300 KB', () => {
      saveReceiptSettings(client.db, VALID_INPUT)

      expect(() => storeReceiptLogo(client.db, sourceImage('logo.gif', 10))).toThrow(
        ReceiptSettingsValidationError
      )
      expect(() =>
        storeReceiptLogo(client.db, sourceImage('big.png', RECEIPT_LOGO_MAX_BYTES + 1))
      ).toThrow(ReceiptSettingsValidationError)
      expect(storedImages()).toEqual([])
      expect(getReceiptSettings(client.db).logoFilename).toBeNull()

      const exact = storeReceiptLogo(client.db, sourceImage('exact.png', RECEIPT_LOGO_MAX_BYTES))

      expect(exact.logoFilename).toMatch(/\.png$/)
      expect(fs.statSync(path.join(getProductImagesPath(), exact.logoFilename!)).size).toBe(
        RECEIPT_LOGO_MAX_BYTES
      )
    })

    it('reads a stored logo as a data URI with the right image type', () => {
      const png = storeReceiptLogo(client.db, sourceImage('logo.png', 12)).logoFilename
      expect(readReceiptLogoDataUri(png)).toBe(
        `data:image/png;base64,${Buffer.alloc(12, 7).toString('base64')}`
      )

      const jpg = storeReceiptLogo(client.db, sourceImage('logo.jpg', 5)).logoFilename
      expect(readReceiptLogoDataUri(jpg)).toBe(
        `data:image/jpeg;base64,${Buffer.alloc(5, 7).toString('base64')}`
      )
      expect(readReceiptLogoDataUri(null)).toBeNull()
    })

    it('treats a saved logo whose file is missing as no logo, without throwing', () => {
      saveReceiptSettings(client.db, VALID_INPUT)
      setReceiptLogo(client.db, 'gone.png')

      const settings = getReceiptSettings(client.db)

      expect(settings.logoFilename).toBe('gone.png')
      expect(readReceiptLogoDataUri(settings.logoFilename)).toBeNull()
    })

    it('reads only from the product-images folder, whatever the filename says', () => {
      fs.mkdirSync(getProductImagesPath(), { recursive: true })
      fs.writeFileSync(path.join(testUserDataDir, 'outside.png'), 'secret')

      expect(readReceiptLogoDataUri('../outside.png')).toBeNull()
    })
  })

  it('goes into a backup: pos.db has the settings row and the images folder has the logo', async () => {
    saveReceiptSettings(client.db, VALID_INPUT)
    const { logoFilename } = storeReceiptLogo(client.db, sourceImage('logo.png', 10))
    const backupRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-receipt-backup-'))

    try {
      const info = await createBackup(client.sqlite, getProductImagesPath(), backupRoot)

      const backupDb = new Database(path.join(backupRoot, info.name, BACKUP_DB_FILE), {
        readonly: true
      })
      try {
        expect(
          backupDb.prepare('SELECT shop_name, logo_filename FROM receipt_settings').all()
        ).toEqual([{ shop_name: 'Happy Paws', logo_filename: logoFilename }])
      } finally {
        backupDb.close()
      }
      expect(
        fs.existsSync(path.join(backupRoot, info.name, BACKUP_IMAGES_DIR, logoFilename!))
      ).toBe(true)
    } finally {
      fs.rmSync(backupRoot, { recursive: true, force: true })
    }
  })

  it('reads empty settings from a database made before the table existed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-receipt-legacy-'))
    const migrations = path.resolve(__dirname, '../../../../drizzle')
    const legacyMigrations = path.join(dir, 'drizzle-before')
    fs.cpSync(migrations, legacyMigrations, { recursive: true })
    const journalPath = path.join(legacyMigrations, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
      entries: { idx: number }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.idx <= 9)
    fs.writeFileSync(journalPath, JSON.stringify(journal))
    const legacyFile = path.join(dir, 'legacy.db')

    let legacy = createDbClient(legacyFile, legacyMigrations)
    try {
      expect(
        legacy.sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='receipt_settings'")
          .all()
      ).toEqual([])
      legacy.sqlite.close()

      legacy = createDbClient(legacyFile, migrations)

      expect(getReceiptSettings(legacy.db)).toEqual(EMPTY_RECEIPT_SETTINGS)
    } finally {
      legacy.sqlite.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
