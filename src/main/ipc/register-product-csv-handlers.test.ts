import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

// Keep image storage out of the shared dev-product-images folder (see product-repository.test.ts).
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ipc-product-csv-'))
const handlers = new Map<string, (...args: unknown[]) => unknown>()
const isMock = vi.hoisted(() => ({ dev: false }))
const { showSaveDialog, showOpenDialog } = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn()
}))

vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    }
  },
  app: { getPath: vi.fn(() => testDir) },
  dialog: { showSaveDialog, showOpenDialog }
}))

import { registerProductCsvHandlers } from './register-product-csv-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { products } from '../database/schema'
import { createProduct, getProductByBarcode } from '../database/repositories/product-repository'
import {
  PRODUCT_CSV_HEADERS,
  type ExportProductsResult,
  type ImportChooseResult,
  type ImportConfirmResult,
  type ImportPreview
} from '../../shared/productCsv'

const NO_LONGER_AVAILABLE = 'Import is no longer available — choose the file again'

describe('registerProductCsvHandlers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    handlers.clear()
    showSaveDialog.mockReset()
    showOpenDialog.mockReset()
    dbFile = path.join(os.tmpdir(), `pos-ipc-product-csv-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerProductCsvHandlers(client.db)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  afterAll(() => {
    fs.rmSync(testDir, { recursive: true, force: true })
  })

  function invoke(channel: string, ...args: unknown[]): unknown {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`No handler registered for ${channel}`)
    return handler({}, ...args)
  }

  function writeCsv(...lines: string[]): string {
    const filePath = path.join(testDir, `import-${Date.now()}-${Math.random()}.csv`)
    fs.writeFileSync(filePath, lines.join('\r\n'), 'utf-8')
    return filePath
  }

  const HEADER = PRODUCT_CSV_HEADERS.join(',')

  async function choose(filePath: string): Promise<ImportChooseResult> {
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [filePath] })
    return (await invoke('products:importChoose')) as ImportChooseResult
  }

  async function choosePreview(filePath: string): Promise<ImportPreview> {
    const result = await choose(filePath)
    if (result.status !== 'PREVIEW') throw new Error(`expected PREVIEW, got ${result.status}`)
    return result.preview
  }

  function productCount(): number {
    return client.db.select().from(products).all().length
  }

  it('registers the three products CSV channels', () => {
    expect([...handlers.keys()].sort()).toEqual([
      'products:exportCsv',
      'products:importChoose',
      'products:importConfirm'
    ])
  })

  it('exportCsv writes a UTF-8 BOM, the header and one line per product, and returns the count', async () => {
    createProduct(client.db, { barcode: '111', name: 'Bone', priceCents: 1000, stock: 2 })
    createProduct(client.db, { barcode: '222', name: 'อาหารแมว', priceCents: 8500, stock: 0 })
    const target = path.join(testDir, `export-${Date.now()}.csv`)
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: target })

    const result = (await invoke('products:exportCsv')) as ExportProductsResult

    expect(result).toEqual({ status: 'SAVED', count: 2 })
    const bytes = fs.readFileSync(target)
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(bytes.subarray(3).toString('utf-8').split('\r\n')).toEqual([
      HEADER,
      '111,Bone,10.00,2,,yes,,,',
      '222,อาหารแมว,85.00,0,,yes,,,'
    ])
  })

  it('exportCsv suggests a file name with the local date, not the UTC date', async () => {
    showSaveDialog.mockResolvedValue({ canceled: true })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 10, 0, 30))
    try {
      await invoke('products:exportCsv')
    } finally {
      vi.useRealTimers()
    }

    expect(showSaveDialog).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: 'products-2026-12-10.csv' })
    )
  })

  it('exportCsv returns CANCELLED when the save dialog is cancelled and writes nothing', async () => {
    const target = path.join(testDir, `cancelled-${Date.now()}.csv`)
    showSaveDialog.mockResolvedValue({ canceled: true, filePath: target })

    expect(await invoke('products:exportCsv')).toEqual({ status: 'CANCELLED' })
    expect(fs.existsSync(target)).toBe(false)
  })

  it('importChoose returns REJECTED with the message for an unrecognised file and PREVIEW for a good one', async () => {
    const rejected = await choose(writeCsv('Barcode;Name;Price', '1;Bone;10'))
    expect(rejected.status).toBe('REJECTED')
    expect(rejected.status === 'REJECTED' && rejected.message).toContain('Barcode, Name, Price')

    const preview = await choosePreview(writeCsv(HEADER, '1,Bone,10,,Treats,,,,'))
    expect(typeof preview.importId).toBe('string')
    expect(preview.counts).toEqual({ add: 1, update: 0, unchanged: 0, error: 0 })
    expect(preview.newCategories).toEqual(['Treats'])
    expect(preview.rows).toMatchObject([{ line: 2, barcode: '1', name: 'Bone', action: 'ADD' }])
  })

  it('importChoose returns CANCELLED when no file is picked and throws for a file over 5 MB', async () => {
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    expect(await invoke('products:importChoose')).toEqual({ status: 'CANCELLED' })

    const first = await choosePreview(writeCsv(HEADER, '1,Bone,10,,,,,,'))
    const big = path.join(testDir, `big-${Date.now()}.csv`)
    fs.writeFileSync(big, Buffer.alloc(5 * 1024 * 1024 + 1, 'a'))
    await expect(choose(big)).rejects.toThrow('File is larger than 5 MB')

    expect(() => invoke('products:importConfirm', first.importId)).toThrow(NO_LONGER_AVAILABLE)
    expect(productCount()).toBe(0)
  })

  it('importConfirm imports what the preview showed', async () => {
    const preview = await choosePreview(writeCsv(HEADER, '1,Bone,10,3,Treats,,,,'))

    const result = (await invoke('products:importConfirm', preview.importId)) as ImportConfirmResult

    expect(result).toEqual({ status: 'IMPORTED', added: 1, updated: 0, categoriesCreated: 1 })
    expect(getProductByBarcode(client.db, '1')).toMatchObject({ name: 'Bone', stock: 3 })
  })

  it('importConfirm returns CHANGED and imports nothing when the database changed after the preview', async () => {
    const preview = await choosePreview(writeCsv(HEADER, '8850000000011,Bone,10,3,,,,,'))
    expect(preview.rows[0].action).toBe('ADD')
    createProduct(client.db, {
      barcode: '8850000000011',
      name: 'Old Bone',
      priceCents: 500,
      stock: 0
    })

    const changed = (await invoke(
      'products:importConfirm',
      preview.importId
    )) as ImportConfirmResult

    expect(changed.status).toBe('CHANGED')
    if (changed.status !== 'CHANGED') return
    expect(changed.preview.importId).not.toBe(preview.importId)
    expect(changed.preview.rows[0].action).toBe('UPDATE')
    expect(productCount()).toBe(1)
    expect(getProductByBarcode(client.db, '8850000000011')?.name).toBe('Old Bone')

    expect(() => invoke('products:importConfirm', preview.importId)).toThrow(NO_LONGER_AVAILABLE)
    expect(productCount()).toBe(1)
    expect(getProductByBarcode(client.db, '8850000000011')?.name).toBe('Old Bone')

    const imported = (await invoke(
      'products:importConfirm',
      changed.preview.importId
    )) as ImportConfirmResult

    expect(imported).toEqual({ status: 'IMPORTED', added: 0, updated: 1, categoriesCreated: 0 })
    expect(getProductByBarcode(client.db, '8850000000011')).toMatchObject({
      name: 'Bone',
      priceCents: 1000,
      stock: 0
    })
  })

  it('importConfirm returns CHANGED and imports nothing while the file has error rows', async () => {
    const preview = await choosePreview(writeCsv(HEADER, '1,Bone,10,,,,,,', '2,,10,,,,,,'))
    expect(preview.counts.error).toBe(1)

    const result = (await invoke('products:importConfirm', preview.importId)) as ImportConfirmResult

    expect(result.status).toBe('CHANGED')
    expect(productCount()).toBe(0)
    if (result.status !== 'CHANGED') return

    const again = (await invoke(
      'products:importConfirm',
      result.preview.importId
    )) as ImportConfirmResult

    expect(again.status).toBe('CHANGED')
    expect(again.status === 'CHANGED' && again.preview.importId).not.toBe(result.preview.importId)
    expect(productCount()).toBe(0)
  })

  it('a REJECTED file makes the earlier preview impossible to confirm', async () => {
    const first = await choosePreview(writeCsv(HEADER, '1,Bone,10,,,,,,'))

    const rejected = await choose(writeCsv('Barcode;Name;Price', '2;Ball;20'))

    expect(rejected.status).toBe('REJECTED')
    expect(() => invoke('products:importConfirm', first.importId)).toThrow(NO_LONGER_AVAILABLE)
    expect(productCount()).toBe(0)
  })

  it('importConfirm rejects an unknown or missing importId', async () => {
    expect(() => invoke('products:importConfirm', 'anything')).toThrow(NO_LONGER_AVAILABLE)

    const first = await choosePreview(writeCsv(HEADER, '1,Bone,10,,,,,,'))
    expect(() => invoke('products:importConfirm')).toThrow(NO_LONGER_AVAILABLE)
    expect(() => invoke('products:importConfirm', 42)).toThrow(NO_LONGER_AVAILABLE)
    expect(() => invoke('products:importConfirm', 'not-the-id')).toThrow(NO_LONGER_AVAILABLE)

    const second = await choosePreview(writeCsv(HEADER, '2,Ball,20,,,,,,'))
    expect(() => invoke('products:importConfirm', first.importId)).toThrow(NO_LONGER_AVAILABLE)

    expect(invoke('products:importConfirm', second.importId)).toMatchObject({ status: 'IMPORTED' })
    expect(() => invoke('products:importConfirm', second.importId)).toThrow(NO_LONGER_AVAILABLE)
    expect(productCount()).toBe(1)
  })
})
