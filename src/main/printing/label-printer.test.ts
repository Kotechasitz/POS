import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { PrintToPDFOptions, WebContentsPrintOptions } from 'electron'

// Own userData folder, so product-images.test.ts wiping dev-product-images can't race this file.
const testUserDataDir = path.join(
  os.tmpdir(),
  `pos-label-printer-userdata-${Date.now()}-${process.pid}`
)
const isMock = vi.hoisted(() => ({ dev: false }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => testUserDataDir) } }))

import { createDbClient, type DbClient } from '../database/client'
import { createProduct } from '../database/repositories/product-repository'
import { saveReceiptSettings } from '../database/repositories/receipt-settings-repository'
import { PRINTER_GONE_MESSAGE, type ReceiptPrinting } from './receipt-printer'
import { printLabels, saveLabelPdf } from './label-printer'

const PDF_BYTES = new Uint8Array([37, 80, 68, 70])

interface FakeOptions {
  printers?: string[]
  savePath?: string | null
}

describe('label printer', () => {
  let dbFile: string
  let client: DbClient
  let tempDir: string
  let saveDir: string

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-label-printer-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-label-print-temp-'))
    saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-label-print-save-'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
    fs.rmSync(tempDir, { recursive: true, force: true })
    fs.rmSync(saveDir, { recursive: true, force: true })
  })

  afterAll(() => {
    fs.rmSync(testUserDataDir, { recursive: true, force: true })
  })

  function fake(options: FakeOptions = {}): {
    printing: ReceiptPrinting
    calls: {
      windows: number
      closed: number
      html: string[]
      printOptions: WebContentsPrintOptions[]
      pdfOptions: PrintToPDFOptions[]
      savePrompts: string[]
    }
  } {
    const calls = {
      windows: 0,
      closed: 0,
      html: [] as string[],
      printOptions: [] as WebContentsPrintOptions[],
      pdfOptions: [] as PrintToPDFOptions[],
      savePrompts: [] as string[]
    }
    const printing: ReceiptPrinting = {
      tempDir,
      createWindow: () => {
        calls.windows++
        return {
          loadFile: async (file) => {
            calls.html.push(fs.readFileSync(file, 'utf-8'))
          },
          contentHeightPx: async () => 300,
          listPrinters: async () => options.printers ?? ['XP-58', 'Microsoft Print to PDF'],
          print: async (printOptions) => {
            calls.printOptions.push(printOptions)
            return { success: true, failureReason: '' }
          },
          printToPDF: async (pdfOptions) => {
            calls.pdfOptions.push(pdfOptions)
            return PDF_BYTES
          },
          close: () => {
            calls.closed++
          }
        }
      },
      chooseSavePath: async (defaultName) => {
        calls.savePrompts.push(defaultName)
        return options.savePath === undefined ? path.join(saveDir, defaultName) : options.savePath
      }
    }
    return { printing, calls }
  }

  function useSettings(paperWidthMm: 58 | 80, printerName: string | null): void {
    saveReceiptSettings(client.db, {
      shopName: 'Happy Paws',
      address: '1 Main Road',
      phone: '',
      taxId: '',
      footer: '',
      paperWidthMm,
      printerName
    })
  }

  function addProduct(barcode: string, name = 'Cat Food 1 kg', priceCents = 8500): string {
    return createProduct(client.db, { barcode, name, priceCents, stock: 0 }).id
  }

  function labelCount(html: string): number {
    return html.split('<div class="label">').length - 1
  }

  it('printLabels prints one job with the paper width of the receipt settings and returns PRINTED', async () => {
    useSettings(58, null)
    const productId = addProduct('8851234567890')
    const { printing, calls } = fake()

    expect(await printLabels(client.db, printing, { productId, copies: 3 })).toEqual({
      status: 'PRINTED'
    })

    expect(calls.windows).toBe(1)
    expect(calls.printOptions).toHaveLength(1)
    expect(calls.printOptions[0]).toMatchObject({ silent: false, pageSize: { width: 58000 } })
    expect(labelCount(calls.html[0])).toBe(3)
    expect(calls.closed).toBe(1)
    expect(fs.readdirSync(tempDir)).toEqual([])
  })

  it('printLabels uses the silent printer from the settings and FAILs when that printer is gone', async () => {
    useSettings(80, 'XP-58')
    const productId = addProduct('8851234567890')

    const present = fake()
    expect(await printLabels(client.db, present.printing, { productId, copies: 1 })).toEqual({
      status: 'PRINTED'
    })
    expect(present.calls.printOptions[0]).toMatchObject({
      silent: true,
      deviceName: 'XP-58',
      pageSize: { width: 80000 }
    })

    const gone = fake({ printers: ['Microsoft Print to PDF'] })
    expect(await printLabels(client.db, gone.printing, { productId, copies: 1 })).toEqual({
      status: 'FAILED',
      message: PRINTER_GONE_MESSAGE
    })
    expect(gone.calls.printOptions).toEqual([])
  })

  it('printLabels works when the shop name and address are empty', async () => {
    const productId = addProduct('8851234567890')
    const { printing, calls } = fake()

    expect(await printLabels(client.db, printing, { productId, copies: 1 })).toEqual({
      status: 'PRINTED'
    })
    expect(calls.printOptions).toHaveLength(1)
  })

  it('printLabels returns FAILED and prints nothing for a Thai barcode or one too long for the paper', async () => {
    useSettings(58, null)
    const thai = addProduct('แมว01')
    const long = addProduct('ABCDEFGHIJKLMNOPQRST')
    const { printing, calls } = fake()

    const thaiResult = await printLabels(client.db, printing, { productId: thai, copies: 1 })
    const longResult = await printLabels(client.db, printing, { productId: long, copies: 1 })

    expect(thaiResult).toMatchObject({ status: 'FAILED' })
    expect(longResult).toEqual({
      status: 'FAILED',
      message: 'This barcode is too long to print on 58 mm paper; try 80 mm paper'
    })
    expect(calls.windows).toBe(0)
    expect(calls.printOptions).toEqual([])
  })

  it('printLabels returns FAILED for an unknown product', async () => {
    const { printing, calls } = fake()

    expect(await printLabels(client.db, printing, { productId: 'missing', copies: 1 })).toEqual({
      status: 'FAILED',
      message: 'No product found with id "missing"'
    })
    expect(calls.windows).toBe(0)
  })

  it('printLabels reads the name, price and barcode from the database, not from the caller', async () => {
    useSettings(80, null)
    const productId = addProduct('8851234567890', 'อาหารแมว 1 กก.', 8500)
    const { printing, calls } = fake()
    const callerInput = { productId, copies: 1, name: 'Fake name', priceCents: 1, barcode: '999' }

    await printLabels(client.db, printing, callerInput)

    expect(calls.html[0]).toContain('อาหารแมว 1 กก.')
    expect(calls.html[0]).toContain('85 บาท')
    expect(calls.html[0]).toContain('<div class="digits">8851234567890</div>')
    expect(calls.html[0]).not.toContain('Fake name')
    expect(calls.html[0]).not.toContain('>999<')
  })

  it('saveLabelPdf writes one label PDF to the chosen path and returns SAVED, CANCELLED when no path', async () => {
    useSettings(58, 'XP-58')
    const productId = addProduct('AB 12/x-y_z')

    const saved = fake()
    const result = await saveLabelPdf(client.db, saved.printing, productId)

    const target = path.join(saveDir, 'label-AB12x-y_z.pdf')
    expect(result).toEqual({ status: 'SAVED', path: target })
    expect(saved.calls.savePrompts).toEqual(['label-AB12x-y_z.pdf'])
    expect([...fs.readFileSync(target)]).toEqual([...PDF_BYTES])
    expect(labelCount(saved.calls.html[0])).toBe(1)
    expect(saved.calls.pdfOptions[0]).toMatchObject({ pageSize: { width: 58 / 25.4 } })
    expect(saved.calls.printOptions).toEqual([])

    const cancelled = fake({ savePath: null })
    expect(await saveLabelPdf(client.db, cancelled.printing, productId)).toEqual({
      status: 'CANCELLED'
    })
    expect(fs.readdirSync(tempDir)).toEqual([])
  })
})
