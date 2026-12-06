import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { PrintToPDFOptions, WebContentsPrintOptions } from 'electron'

// Own userData folder, so product-images.test.ts wiping dev-product-images can't race this file.
const testUserDataDir = path.join(
  os.tmpdir(),
  `pos-receipt-printer-userdata-${Date.now()}-${process.pid}`
)
const isMock = vi.hoisted(() => ({ dev: false }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => testUserDataDir) } }))

import { createDbClient, type DbClient } from '../database/client'
import { getProductImagesPath } from '../database/db-path'
import { createProduct } from '../database/repositories/product-repository'
import { completeSale } from '../database/repositories/sale-repository'
import { voidSale } from '../database/repositories/sales-history-repository'
import {
  saveReceiptSettings,
  setReceiptLogo,
  storeReceiptLogo,
  RECEIPT_LOGO_MAX_BYTES
} from '../database/repositories/receipt-settings-repository'
import {
  printReceipt,
  printTestReceipt,
  saveTestPdf,
  PRINTER_GONE_MESSAGE,
  PRINTER_TIMEOUT_MESSAGE,
  RENDER_TIMEOUT_MESSAGE,
  RECEIPT_STEP_TIMEOUT_MS,
  PRINT_DIALOG_TIMEOUT_MS,
  type ReceiptPrinting
} from './receipt-printer'
import { buildReceiptHtml, SAMPLE_RECEIPT_DATA } from '../../shared/receiptHtml'

const SETTINGS_INPUT = {
  shopName: 'Happy Paws',
  address: '1 Main Road',
  phone: '',
  taxId: '',
  footer: '',
  paperWidthMm: 80,
  printerName: null
}

const PDF_BYTES = new Uint8Array([37, 80, 68, 70])

type Failure = 'loadFile' | 'height' | 'print' | 'printToPDF'

type Step = Failure | 'listPrinters'

interface FakeOptions {
  printers?: string[]
  printResult?: { success: boolean; failureReason: string }
  fail?: Failure
  hang?: Step
  heightPx?: number
  savePath?: string | null
}

// The step chosen by `hang` never settles by itself; the test can settle it late.
interface HungStep {
  reached: Promise<void>
  resolve(value: unknown): void
  reject(error: Error): void
}

describe('receipt printer', () => {
  let dbFile: string
  let client: DbClient
  let tempDir: string
  let sourceDir: string

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-receipt-printer-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-receipt-print-temp-'))
    sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-receipt-print-source-'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
    fs.rmSync(tempDir, { recursive: true, force: true })
    fs.rmSync(sourceDir, { recursive: true, force: true })
    fs.rmSync(getProductImagesPath(), { recursive: true, force: true })
  })

  afterAll(() => {
    fs.rmSync(testUserDataDir, { recursive: true, force: true })
  })

  function fake(options: FakeOptions = {}): {
    printing: ReceiptPrinting
    hung: HungStep
    calls: {
      windows: number
      closed: number
      html: string[]
      printOptions: WebContentsPrintOptions[]
      pdfOptions: PrintToPDFOptions[]
      savePrompts: string[]
    }
  } {
    let markReached = (): void => undefined
    const hung: HungStep = {
      reached: new Promise<void>((resolve) => {
        markReached = resolve
      }),
      resolve: () => undefined,
      reject: () => undefined
    }
    const hangOr = <T>(step: Step, answer: () => T): Promise<T> => {
      if (options.hang !== step) {
        return Promise.resolve().then(answer)
      }
      markReached()
      return new Promise<T>((resolve, reject) => {
        hung.resolve = (value) => resolve(value as T)
        hung.reject = reject
      })
    }
    const calls = {
      windows: 0,
      closed: 0,
      html: [] as string[],
      printOptions: [] as WebContentsPrintOptions[],
      pdfOptions: [] as PrintToPDFOptions[],
      savePrompts: [] as string[]
    }
    const failIf = (step: Failure): void => {
      if (options.fail === step) {
        throw new Error(`${step} broke`)
      }
    }
    const printing: ReceiptPrinting = {
      tempDir,
      createWindow: () => {
        calls.windows++
        return {
          loadFile: (file) => {
            failIf('loadFile')
            calls.html.push(fs.readFileSync(file, 'utf-8'))
            return hangOr('loadFile', () => undefined)
          },
          contentHeightPx: () => {
            failIf('height')
            return hangOr('height', () => options.heightPx ?? 378)
          },
          listPrinters: () =>
            hangOr('listPrinters', () => options.printers ?? ['XP-80C', 'Microsoft Print to PDF']),
          print: (printOptions) => {
            calls.printOptions.push(printOptions)
            failIf('print')
            return hangOr(
              'print',
              () => options.printResult ?? { success: true, failureReason: '' }
            )
          },
          printToPDF: (pdfOptions) => {
            calls.pdfOptions.push(pdfOptions)
            failIf('printToPDF')
            return hangOr('printToPDF', () => PDF_BYTES)
          },
          close: () => {
            calls.closed++
          }
        }
      },
      chooseSavePath: async (defaultName) => {
        calls.savePrompts.push(defaultName)
        return options.savePath === undefined ? path.join(sourceDir, 'test.pdf') : options.savePath
      }
    }
    return { printing, calls, hung }
  }

  function expectCleanedUp(calls: { windows: number; closed: number }): void {
    expect(fs.readdirSync(tempDir)).toEqual([])
    expect(calls.closed).toBe(calls.windows)
  }

  function sellWater(cashReceivedCents: number | null = 10000): string {
    const water = createProduct(client.db, {
      barcode: `w-${Math.random()}`,
      name: 'น้ำดื่ม',
      priceCents: 2000,
      stock: 10
    })
    return completeSale(
      client.db,
      [{ productId: water.id, productName: water.name, unitPriceCents: 2000, quantity: 3 }],
      'CASH',
      500,
      null,
      cashReceivedCents
    ).id
  }

  describe('not configured', () => {
    it('returns NOT_CONFIGURED without creating a window when the shop name or address is missing', async () => {
      const saleId = sellWater()
      const { printing, calls } = fake()

      expect(await printReceipt(client.db, printing, saleId, false)).toEqual({
        status: 'NOT_CONFIGURED'
      })
      expect(await printTestReceipt(client.db, printing)).toEqual({ status: 'NOT_CONFIGURED' })
      expect(await saveTestPdf(client.db, printing)).toEqual({ status: 'NOT_CONFIGURED' })
      expect(calls.windows).toBe(0)
      expect(fs.readdirSync(tempDir)).toEqual([])
    })
  })

  describe('printReceipt', () => {
    beforeEach(() => {
      saveReceiptSettings(client.db, SETTINGS_INPUT)
    })

    it('prints the HTML built from the database, not from anything the renderer sends', async () => {
      const saleId = sellWater()
      const { printing, calls } = fake()

      expect(await printReceipt(client.db, printing, saleId, true)).toEqual({ status: 'PRINTED' })

      expect(calls.html).toHaveLength(1)
      const html = calls.html[0]
      expect(html).toContain('เลขที่ #1')
      expect(html).toContain('น้ำดื่ม')
      expect(html).toContain('฿60.00')
      expect(html).toContain('฿55.00')
      expect(html).toContain('฿45.00')
      expect(html).toContain('สำเนา')
      expectCleanedUp(calls)
    })

    it('prints a voided bill marked as voided', async () => {
      const saleId = sellWater()
      voidSale(client.db, saleId, 'Wrong item')
      const { printing, calls } = fake()

      expect(await printReceipt(client.db, printing, saleId, true)).toEqual({ status: 'PRINTED' })
      expect(calls.html[0]).toContain('ยกเลิก')
    })

    it('opens the system dialog with no printer chosen, at the paper width and measured height with no margins', async () => {
      const { printing, calls } = fake({ heightPx: 378 })

      await printReceipt(client.db, printing, sellWater(), false)

      expect(calls.printOptions).toEqual([
        {
          silent: false,
          margins: { marginType: 'none' },
          pageSize: { width: 80000, height: Math.ceil((378 * 25400) / 96) }
        }
      ])
    })

    it('prints silently to the chosen printer', async () => {
      saveReceiptSettings(client.db, { ...SETTINGS_INPUT, paperWidthMm: 58, printerName: 'XP-80C' })
      const { printing, calls } = fake()

      expect(await printReceipt(client.db, printing, sellWater(), false)).toEqual({
        status: 'PRINTED'
      })
      expect(calls.printOptions[0]).toMatchObject({
        silent: true,
        deviceName: 'XP-80C',
        pageSize: { width: 58000 }
      })
    })

    it('returns FAILED with a message to choose again when the chosen printer is gone, without printing', async () => {
      saveReceiptSettings(client.db, { ...SETTINGS_INPUT, printerName: 'Unplugged Printer' })
      const { printing, calls } = fake()

      expect(await printReceipt(client.db, printing, sellWater(), false)).toEqual({
        status: 'FAILED',
        message: PRINTER_GONE_MESSAGE
      })
      expect(calls.printOptions).toEqual([])
      expectCleanedUp(calls)
    })

    it('returns FAILED for a bill that does not exist', async () => {
      const { printing, calls } = fake()

      expect(await printReceipt(client.db, printing, 'missing-sale', false)).toEqual({
        status: 'FAILED',
        message: expect.stringContaining('missing-sale')
      })
      expectCleanedUp(calls)
    })

    it.each(
      [null, 'XP-80C'].flatMap((printerName) =>
        ['cancelled', 'Print job canceled', 'PRINT JOB CANCELED'].map(
          (failureReason) =>
            [printerName ?? 'the system dialog', failureReason, printerName] as const
        )
      )
    )(
      'returns CANCELLED when printing to %s reports "%s"',
      async (_, failureReason, printerName) => {
        saveReceiptSettings(client.db, { ...SETTINGS_INPUT, printerName })
        const { printing, calls } = fake({ printResult: { success: false, failureReason } })

        expect(await printReceipt(client.db, printing, sellWater(), false)).toEqual({
          status: 'CANCELLED'
        })
        expectCleanedUp(calls)
      }
    )

    it('returns FAILED for a driver error that only mentions cancelling', async () => {
      const { printing } = fake({
        printResult: { success: false, failureReason: 'Print job canceled: printer offline' }
      })

      expect(await printReceipt(client.db, printing, sellWater(), false)).toEqual({
        status: 'FAILED',
        message: 'Print job canceled: printer offline'
      })
    })

    it('returns FAILED with the driver message when printing fails', async () => {
      const { printing } = fake({
        printResult: { success: false, failureReason: 'Print job failed' }
      })

      expect(await printReceipt(client.db, printing, sellWater(), false)).toEqual({
        status: 'FAILED',
        message: 'Print job failed'
      })
    })

    it('prints without a logo when the saved logo file is missing, for example after restoring an older backup', async () => {
      setReceiptLogo(client.db, 'gone.png')
      const { printing, calls } = fake()

      expect(await printReceipt(client.db, printing, sellWater(), false)).toEqual({
        status: 'PRINTED'
      })
      expect(calls.html[0]).not.toContain('<img')
      expectCleanedUp(calls)
    })

    it('prints with a logo of exactly the largest allowed size', async () => {
      const logoFile = path.join(sourceDir, 'logo.png')
      fs.writeFileSync(logoFile, Buffer.alloc(RECEIPT_LOGO_MAX_BYTES, 9))
      storeReceiptLogo(client.db, logoFile)
      const { printing, calls } = fake()

      expect(await printReceipt(client.db, printing, sellWater(), false)).toEqual({
        status: 'PRINTED'
      })
      expect(calls.html[0]).toContain(
        `data:image/png;base64,${Buffer.alloc(RECEIPT_LOGO_MAX_BYTES, 9).toString('base64')}`
      )
      expectCleanedUp(calls)
    })

    it.each<Failure>(['loadFile', 'height', 'print'])(
      'returns FAILED and still closes the window and deletes the temp file when %s throws',
      async (failure) => {
        const { printing, calls } = fake({ fail: failure })

        expect(await printReceipt(client.db, printing, sellWater(), false)).toEqual({
          status: 'FAILED',
          message: `${failure} broke`
        })
        expect(calls.windows).toBe(1)
        expectCleanedUp(calls)
      }
    )
  })

  describe('printTestReceipt', () => {
    it('prints the sample bill with the saved settings', async () => {
      const settings = saveReceiptSettings(client.db, SETTINGS_INPUT)
      const { printing, calls } = fake()

      expect(await printTestReceipt(client.db, printing)).toEqual({ status: 'PRINTED' })
      expect(calls.html).toEqual([buildReceiptHtml(settings, SAMPLE_RECEIPT_DATA, null)])
      expectCleanedUp(calls)
    })
  })

  describe('saveTestPdf', () => {
    it.each([
      [58, 58 / 25.4],
      [80, 80 / 25.4]
    ])(
      'renders the sample bill %i mm wide with no margins and saves it where the user chose',
      async (paperWidthMm, widthInches) => {
        const settings = saveReceiptSettings(client.db, { ...SETTINGS_INPUT, paperWidthMm })
        const target = path.join(sourceDir, `receipt-${paperWidthMm}.pdf`)
        const { printing, calls } = fake({ heightPx: 377.2, savePath: target })

        expect(await saveTestPdf(client.db, printing)).toEqual({ status: 'SAVED', path: target })

        expect(calls.html).toEqual([buildReceiptHtml(settings, SAMPLE_RECEIPT_DATA, null)])
        expect(calls.pdfOptions).toEqual([
          {
            pageSize: { width: widthInches, height: 378 / 96 },
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            printBackground: true
          }
        ])
        expect(new Uint8Array(fs.readFileSync(target))).toEqual(PDF_BYTES)
        expectCleanedUp(calls)
      }
    )

    it('uses about 2.28 in for 58 mm and 3.15 in for 80 mm', async () => {
      for (const [paperWidthMm, inches] of [
        [58, 2.28],
        [80, 3.15]
      ]) {
        saveReceiptSettings(client.db, { ...SETTINGS_INPUT, paperWidthMm })
        const { printing, calls } = fake()
        await saveTestPdf(client.db, printing)
        const pageSize = calls.pdfOptions[0].pageSize as { width: number }
        expect(pageSize.width).toBeCloseTo(inches, 2)
      }
    })

    it('returns CANCELLED and writes nothing when the user cancels the save dialog', async () => {
      saveReceiptSettings(client.db, SETTINGS_INPUT)
      const { printing, calls } = fake({ savePath: null })

      expect(await saveTestPdf(client.db, printing)).toEqual({ status: 'CANCELLED' })
      expect(fs.readdirSync(sourceDir)).toEqual([])
      expectCleanedUp(calls)
    })

    it('returns FAILED and cleans up when rendering the PDF throws', async () => {
      saveReceiptSettings(client.db, SETTINGS_INPUT)
      const { printing, calls } = fake({ fail: 'printToPDF' })

      expect(await saveTestPdf(client.db, printing)).toEqual({
        status: 'FAILED',
        message: 'printToPDF broke'
      })
      expectCleanedUp(calls)
    })
  })

  describe('when a step never answers', () => {
    const CHOSEN_PRINTER = { ...SETTINGS_INPUT, printerName: 'XP-80C' }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    function track<T>(pending: Promise<T>): { pending: Promise<T>; settled: () => boolean } {
      let settled = false
      return {
        pending: pending.finally(() => {
          settled = true
        }),
        settled: () => settled
      }
    }

    it.each([
      ['loadFile', RENDER_TIMEOUT_MESSAGE],
      ['height', RENDER_TIMEOUT_MESSAGE],
      ['listPrinters', PRINTER_TIMEOUT_MESSAGE],
      ['print', PRINTER_TIMEOUT_MESSAGE]
    ] as const)(
      'returns FAILED and cleans up once %s has waited the step limit',
      async (step, message) => {
        saveReceiptSettings(client.db, CHOSEN_PRINTER)
        const { printing, calls, hung } = fake({ hang: step })
        const run = track(printTestReceipt(client.db, printing))

        await hung.reached
        await vi.advanceTimersByTimeAsync(RECEIPT_STEP_TIMEOUT_MS - 1)
        expect(run.settled()).toBe(false)
        await vi.advanceTimersByTimeAsync(1)

        expect(await run.pending).toEqual({ status: 'FAILED', message })
        expectCleanedUp(calls)
      }
    )

    it('returns FAILED and saves nothing when making the PDF hangs', async () => {
      saveReceiptSettings(client.db, SETTINGS_INPUT)
      const { printing, calls, hung } = fake({ hang: 'printToPDF' })
      const pending = saveTestPdf(client.db, printing)

      await hung.reached
      await vi.advanceTimersByTimeAsync(RECEIPT_STEP_TIMEOUT_MS)

      expect(await pending).toEqual({ status: 'FAILED', message: RENDER_TIMEOUT_MESSAGE })
      expect(calls.savePrompts).toEqual([])
      expectCleanedUp(calls)
    })

    it('keeps waiting on the system print dialog past the step limit', async () => {
      saveReceiptSettings(client.db, SETTINGS_INPUT)
      const { printing, calls, hung } = fake({ hang: 'print' })
      const run = track(printTestReceipt(client.db, printing))

      await hung.reached
      await vi.advanceTimersByTimeAsync(RECEIPT_STEP_TIMEOUT_MS * 4)
      expect(run.settled()).toBe(false)
      hung.resolve({ success: true, failureReason: '' })

      expect(await run.pending).toEqual({ status: 'PRINTED' })
      expectCleanedUp(calls)
    })

    it('gives up on the system print dialog after the dialog limit', async () => {
      saveReceiptSettings(client.db, SETTINGS_INPUT)
      const { printing, calls, hung } = fake({ hang: 'print' })
      const pending = printTestReceipt(client.db, printing)

      await hung.reached
      await vi.advanceTimersByTimeAsync(PRINT_DIALOG_TIMEOUT_MS)

      expect(await pending).toEqual({ status: 'FAILED', message: PRINTER_TIMEOUT_MESSAGE })
      expectCleanedUp(calls)
    })

    it.each(['resolves', 'rejects'] as const)(
      'ignores a printer that %s after the timeout',
      async (late) => {
        saveReceiptSettings(client.db, CHOSEN_PRINTER)
        const { printing, calls, hung } = fake({ hang: 'print' })
        const pending = printTestReceipt(client.db, printing)

        await hung.reached
        await vi.advanceTimersByTimeAsync(RECEIPT_STEP_TIMEOUT_MS)
        expect(await pending).toEqual({ status: 'FAILED', message: PRINTER_TIMEOUT_MESSAGE })

        if (late === 'resolves') {
          hung.resolve({ success: true, failureReason: '' })
        } else {
          hung.reject(new Error('late printer error'))
        }
        await new Promise((resolve) => setImmediate(resolve))

        expect(calls.closed).toBe(1)
        expectCleanedUp(calls)
      }
    )
  })
})
