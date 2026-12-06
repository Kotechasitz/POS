import fs from 'node:fs'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { receiptSettings } from '../schema'
import { getProductImagesPath } from '../db-path'
import { storeProductImage, deleteProductImage } from '../../storage/product-images'
import {
  EMPTY_RECEIPT_SETTINGS,
  PAPER_WIDTHS_MM,
  type PaperWidthMm,
  type ReceiptSettings,
  type ReceiptSettingsInput
} from '../../../shared/receipt'

const SETTINGS_ID = 1

export const RECEIPT_LOGO_MAX_BYTES = 300 * 1024

const LOGO_MIME_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg']
])

type TextField = 'shopName' | 'address' | 'phone' | 'taxId' | 'footer'

const TEXT_LABELS: Record<TextField, string> = {
  shopName: 'Shop name',
  address: 'Address',
  phone: 'Phone',
  taxId: 'Tax ID',
  footer: 'Footer'
}

const TEXT_MAX_LENGTHS = { shopName: 100, address: 300, phone: 30, footer: 300 } as const

export class ReceiptSettingsValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReceiptSettingsValidationError'
  }
}

function isPaperWidthMm(value: unknown): value is PaperWidthMm {
  return PAPER_WIDTHS_MM.some((width) => width === value)
}

function readText(fields: Record<string, unknown>, field: TextField): string {
  const value = fields[field]
  if (typeof value !== 'string') {
    throw new ReceiptSettingsValidationError(`${TEXT_LABELS[field]} must be text`)
  }
  return value.trim()
}

function readPrinterName(value: unknown): string | null {
  if (value === null) {
    return null
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ReceiptSettingsValidationError('Printer must be a printer name or none')
  }
  return value.trim()
}

function validateSettings(input: unknown): ReceiptSettingsInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ReceiptSettingsValidationError('Receipt settings must be an object')
  }
  const fields = input as Record<string, unknown>
  const text = {
    shopName: readText(fields, 'shopName'),
    address: readText(fields, 'address'),
    phone: readText(fields, 'phone'),
    taxId: readText(fields, 'taxId'),
    footer: readText(fields, 'footer')
  }
  if (text.shopName.length === 0) {
    throw new ReceiptSettingsValidationError('Shop name is required')
  }
  if (text.address.length === 0) {
    throw new ReceiptSettingsValidationError('Address is required')
  }
  for (const field of ['shopName', 'address', 'phone', 'footer'] as const) {
    if (text[field].length > TEXT_MAX_LENGTHS[field]) {
      throw new ReceiptSettingsValidationError(
        `${TEXT_LABELS[field]} must be at most ${TEXT_MAX_LENGTHS[field]} characters`
      )
    }
  }
  if (text.taxId.length > 0 && !/^\d{13}$/.test(text.taxId)) {
    throw new ReceiptSettingsValidationError('Tax ID must be exactly 13 digits')
  }
  if (!isPaperWidthMm(fields.paperWidthMm)) {
    throw new ReceiptSettingsValidationError('Paper width must be 58 or 80 mm')
  }
  return {
    ...text,
    paperWidthMm: fields.paperWidthMm,
    printerName: readPrinterName(fields.printerName)
  }
}

export function getReceiptSettings(db: BetterSQLite3Database): ReceiptSettings {
  const row = db
    .select({
      shopName: receiptSettings.shopName,
      address: receiptSettings.address,
      phone: receiptSettings.phone,
      taxId: receiptSettings.taxId,
      footer: receiptSettings.footer,
      paperWidthMm: receiptSettings.paperWidthMm,
      printerName: receiptSettings.printerName,
      logoFilename: receiptSettings.logoFilename
    })
    .from(receiptSettings)
    .where(eq(receiptSettings.id, SETTINGS_ID))
    .get()
  if (!row) {
    return { ...EMPTY_RECEIPT_SETTINGS }
  }
  return { ...row, paperWidthMm: row.paperWidthMm as PaperWidthMm }
}

// The logo is never taken from the input: only storeReceiptLogo and setReceiptLogo change it.
export function saveReceiptSettings(db: BetterSQLite3Database, input: unknown): ReceiptSettings {
  const settings = validateSettings(input)
  const updatedAt = new Date().toISOString()
  db.insert(receiptSettings)
    .values({ id: SETTINGS_ID, ...settings, logoFilename: null, updatedAt })
    .onConflictDoUpdate({ target: receiptSettings.id, set: { ...settings, updatedAt } })
    .run()
  return getReceiptSettings(db)
}

function writeLogoFilename(db: BetterSQLite3Database, filename: string | null): void {
  const updatedAt = new Date().toISOString()
  db.insert(receiptSettings)
    .values({ ...EMPTY_RECEIPT_SETTINGS, id: SETTINGS_ID, logoFilename: filename, updatedAt })
    .onConflictDoUpdate({ target: receiptSettings.id, set: { logoFilename: filename, updatedAt } })
    .run()
}

export function setReceiptLogo(
  db: BetterSQLite3Database,
  filename: string | null
): ReceiptSettings {
  const previous = getReceiptSettings(db).logoFilename
  writeLogoFilename(db, filename)
  if (previous !== null && previous !== filename) {
    deleteProductImage(previous)
  }
  return getReceiptSettings(db)
}

// Stored in the product-images folder so the logo goes into every backup with the product images.
export function storeReceiptLogo(db: BetterSQLite3Database, sourcePath: string): ReceiptSettings {
  if (!LOGO_MIME_TYPES.has(path.extname(sourcePath).toLowerCase())) {
    throw new ReceiptSettingsValidationError('Logo must be a PNG or JPG image')
  }
  if (fs.statSync(sourcePath).size > RECEIPT_LOGO_MAX_BYTES) {
    throw new ReceiptSettingsValidationError(
      `Logo must be at most ${RECEIPT_LOGO_MAX_BYTES / 1024} KB`
    )
  }
  const previous = getReceiptSettings(db).logoFilename
  const filename = storeProductImage(sourcePath)
  try {
    writeLogoFilename(db, filename)
  } catch (err) {
    deleteProductImage(filename)
    throw err
  }
  if (previous !== null) {
    deleteProductImage(previous)
  }
  return getReceiptSettings(db)
}

// A logo file that went missing (for example after restoring an older backup) means no logo.
export function readReceiptLogoDataUri(filename: string | null): string | null {
  if (filename === null) {
    return null
  }
  const safeName = path.basename(filename)
  const mimeType = LOGO_MIME_TYPES.get(path.extname(safeName).toLowerCase())
  if (!mimeType) {
    return null
  }
  try {
    const bytes = fs.readFileSync(path.join(getProductImagesPath(), safeName))
    return `data:${mimeType};base64,${bytes.toString('base64')}`
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw err
  }
}
