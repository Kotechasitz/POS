import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
// Own userData folder, so product-images.test.ts wiping dev-product-images can't race this file.
const testUserDataDir = path.join(
  os.tmpdir(),
  `pos-receipt-ipc-userdata-${Date.now()}-${process.pid}`
)
const isMock = vi.hoisted(() => ({ dev: false }))

vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    }
  },
  app: { getPath: vi.fn(() => testUserDataDir) },
  dialog: { showOpenDialog: vi.fn() }
}))

import { dialog } from 'electron'
import { registerReceiptHandlers } from './register-receipt-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { getProductImagesPath } from '../database/db-path'
import {
  getReceiptSettings,
  ReceiptSettingsValidationError
} from '../database/repositories/receipt-settings-repository'
import { EMPTY_RECEIPT_SETTINGS, type ReceiptSettings } from '../../shared/receipt'
import { createProduct } from '../database/repositories/product-repository'
import { completeSale } from '../database/repositories/sale-repository'
import type { ReceiptPrinting } from '../printing/receipt-printer'

const VALID_INPUT = {
  shopName: 'Happy Paws',
  address: '1 Main Road',
  phone: '',
  taxId: '',
  footer: '',
  paperWidthMm: 80,
  printerName: null
}

type LogoResult = { settings: ReceiptSettings; logoDataUri: string | null } | null

describe('registerReceiptHandlers', () => {
  let dbFile: string
  let client: DbClient
  let sourceDir: string
  let tempDir: string
  let printedHtml: string[]
  let windowsCreated: number
  const showOpenDialog = dialog.showOpenDialog as ReturnType<typeof vi.fn>

  beforeEach(() => {
    handlers.clear()
    showOpenDialog.mockReset()
    dbFile = path.join(os.tmpdir(), `pos-ipc-receipt-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ipc-receipt-source-'))
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ipc-receipt-temp-'))
    printedHtml = []
    windowsCreated = 0
    const printing: ReceiptPrinting = {
      tempDir,
      createWindow: () => {
        windowsCreated++
        return {
          loadFile: async (file) => {
            printedHtml.push(fs.readFileSync(file, 'utf-8'))
          },
          contentHeightPx: async () => 300,
          listPrinters: async () => [],
          print: async () => ({ success: true, failureReason: '' }),
          printToPDF: async () => new Uint8Array([1]),
          close: () => undefined
        }
      },
      chooseSavePath: async () => path.join(sourceDir, 'test.pdf')
    }
    registerReceiptHandlers(client.db, printing)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
    fs.rmSync(sourceDir, { recursive: true, force: true })
    fs.rmSync(tempDir, { recursive: true, force: true })
    fs.rmSync(getProductImagesPath(), { recursive: true, force: true })
  })

  afterAll(() => {
    fs.rmSync(testUserDataDir, { recursive: true, force: true })
  })

  function handler(channel: string): (...args: unknown[]) => unknown {
    const found = handlers.get(channel)
    if (!found) {
      throw new Error(`${channel} is not registered`)
    }
    return found
  }

  function pickFile(name: string): string {
    const file = path.join(sourceDir, name)
    fs.writeFileSync(file, 'logo-bytes')
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] })
    return file
  }

  it('registers every receipt channel', () => {
    const receiptChannels = [...handlers.keys()].filter((channel) => channel.startsWith('receipt:'))

    expect(receiptChannels.sort()).toEqual([
      'receipt:chooseLogo',
      'receipt:getSettings',
      'receipt:listPrinters',
      'receipt:print',
      'receipt:printTest',
      'receipt:removeLogo',
      'receipt:saveSettings',
      'receipt:saveTestPdf'
    ])
  })

  it('receipt:getSettings returns empty settings and no logo before anything is saved', () => {
    expect(handler('receipt:getSettings')({})).toEqual({
      settings: EMPTY_RECEIPT_SETTINGS,
      logoDataUri: null
    })
  })

  it('receipt:saveSettings saves valid input and throws the validation message for invalid input', () => {
    expect(handler('receipt:saveSettings')({}, VALID_INPUT)).toEqual({
      ...VALID_INPUT,
      logoFilename: null
    })

    expect(() => handler('receipt:saveSettings')({}, { ...VALID_INPUT, shopName: ' ' })).toThrow(
      ReceiptSettingsValidationError
    )
    expect(() => handler('receipt:saveSettings')({}, { ...VALID_INPUT, shopName: ' ' })).toThrow(
      /shop name/i
    )
    expect(getReceiptSettings(client.db).shopName).toBe('Happy Paws')
  })

  it('receipt:chooseLogo returns null and changes nothing when the user cancels', async () => {
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })

    expect(await handler('receipt:chooseLogo')({})).toBeNull()
    expect(getReceiptSettings(client.db).logoFilename).toBeNull()
  })

  it('receipt:chooseLogo offers PNG/JPG only, stores the pick and returns it as a data URI', async () => {
    pickFile('logo.png')

    const result = (await handler('receipt:chooseLogo')({})) as LogoResult

    expect(showOpenDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
        properties: ['openFile']
      })
    )
    expect(result?.settings.logoFilename).toMatch(/\.png$/)
    expect(result?.logoDataUri).toBe(
      `data:image/png;base64,${Buffer.from('logo-bytes').toString('base64')}`
    )
    expect(handler('receipt:getSettings')({})).toEqual(result)
  })

  it('receipt:chooseLogo rejects a GIF picked anyway', async () => {
    pickFile('logo.gif')

    await expect(handler('receipt:chooseLogo')({})).rejects.toThrow(ReceiptSettingsValidationError)
    expect(getReceiptSettings(client.db).logoFilename).toBeNull()
  })

  it('receipt:removeLogo clears the logo and deletes its file', async () => {
    pickFile('logo.png')
    const chosen = (await handler('receipt:chooseLogo')({})) as LogoResult

    const settings = handler('receipt:removeLogo')({}) as ReceiptSettings

    expect(settings.logoFilename).toBeNull()
    expect(fs.existsSync(path.join(getProductImagesPath(), chosen!.settings.logoFilename!))).toBe(
      false
    )
  })

  it("receipt:listPrinters returns the names of the calling window's printers", async () => {
    const event = {
      sender: {
        getPrintersAsync: async () => [{ name: 'XP-80C' }, { name: 'Microsoft Print to PDF' }]
      }
    }

    expect(await handler('receipt:listPrinters')(event)).toEqual([
      'XP-80C',
      'Microsoft Print to PDF'
    ])
  })

  describe('printing', () => {
    function sellWater(): string {
      const water = createProduct(client.db, {
        barcode: '222',
        name: 'Water',
        priceCents: 1000,
        stock: 5
      })
      return completeSale(
        client.db,
        [{ productId: water.id, productName: water.name, unitPriceCents: 1000, quantity: 2 }],
        'QR'
      ).id
    }

    beforeEach(() => {
      handler('receipt:saveSettings')({}, VALID_INPUT)
    })

    it('receipt:print rejects a sale id that is not a non-blank string, or a copy flag that is not a boolean', () => {
      const saleId = sellWater()

      for (const [badId, badCopy] of [
        [undefined, false],
        [42, false],
        ['   ', false],
        [saleId, 'true'],
        [saleId, undefined]
      ]) {
        expect(() => handler('receipt:print')({}, badId, badCopy)).toThrow(TypeError)
      }
      expect(windowsCreated).toBe(0)
    })

    it('receipt:print prints the bill from the database and ignores anything extra the renderer sends', async () => {
      const saleId = sellWater()

      const result = await handler('receipt:print')({}, saleId, true, { totalCents: 1 })

      expect(result).toEqual({ status: 'PRINTED' })
      expect(printedHtml).toHaveLength(1)
      expect(printedHtml[0]).toContain('เลขที่ #1')
      expect(printedHtml[0]).toContain('฿20.00')
      expect(printedHtml[0]).toContain('สำเนา')
    })

    it('receipt:printTest prints the sample bill and receipt:saveTestPdf saves it', async () => {
      expect(await handler('receipt:printTest')({})).toEqual({ status: 'PRINTED' })
      expect(await handler('receipt:saveTestPdf')({})).toEqual({
        status: 'SAVED',
        path: path.join(sourceDir, 'test.pdf')
      })
      expect(printedHtml).toHaveLength(2)
    })
  })
})
