import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { PrintToPDFOptions, WebContentsPrintOptions } from 'electron'
import {
  isReadyToPrint,
  type PrintResult,
  type ReceiptSettings,
  type SaveTestPdfResult
} from '../../shared/receipt'
import {
  buildReceiptHtml,
  toReceiptData,
  SAMPLE_RECEIPT_DATA,
  type ReceiptData
} from '../../shared/receiptHtml'
import {
  getReceiptSettings,
  readReceiptLogoDataUri
} from '../database/repositories/receipt-settings-repository'
import { getSaleWithItems } from '../database/repositories/sales-history-repository'

export const PRINTER_GONE_MESSAGE =
  'The selected printer is no longer available — choose it again in the Receipt tab'

export const PRINTER_TIMEOUT_MESSAGE = 'The printer did not respond'

export const RENDER_TIMEOUT_MESSAGE = 'The receipt took too long to prepare'

// Load, measure, list printers, make the PDF and silent printing need no person, so they get a short limit.
export const RECEIPT_STEP_TIMEOUT_MS = 30_000

// The system print dialog waits on the cashier; this only bounds a driver that never answers after it.
export const PRINT_DIALOG_TIMEOUT_MS = 10 * 60_000

export interface ReceiptWindow {
  loadFile(filePath: string): Promise<void>
  contentHeightPx(): Promise<number>
  listPrinters(): Promise<string[]>
  print(options: WebContentsPrintOptions): Promise<{ success: boolean; failureReason: string }>
  printToPDF(options: PrintToPDFOptions): Promise<Uint8Array>
  close(): void
}

// The Electron parts, injected so tests can use a fake window.
export interface ReceiptPrinting {
  tempDir: string
  createWindow(): ReceiptWindow
  chooseSavePath(defaultName: string): Promise<string | null>
}

// Exact words, not /cancel/: a driver error that mentions cancelling is still a failure.
// Electron reports 'cancelled'; on Windows it reports 'Print job canceled'.
const CANCELLED_PRINT_REASONS = new Set(['cancelled', 'print job canceled'])

const MM_PER_INCH = 25.4
const CSS_PX_PER_INCH = 96
const MICRONS_PER_INCH = 25400

function failed(err: unknown): { status: 'FAILED'; message: string } {
  return { status: 'FAILED', message: err instanceof Error ? err.message : String(err) }
}

// A step that answers after this rejects is ignored: the race has already settled.
async function withTimeout<T>(step: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      step,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

// Loaded from a temp file, not a data: URL: a base64 logo can pass Chromium's URL length limit.
async function withHiddenWindow<T>(
  printing: ReceiptPrinting,
  html: string,
  action: (window: ReceiptWindow, heightPx: number) => Promise<T>
): Promise<T> {
  const htmlFile = path.join(printing.tempDir, `pos-receipt-${randomUUID()}.html`)
  let window: ReceiptWindow | null = null
  try {
    await fs.promises.writeFile(htmlFile, html, 'utf-8')
    window = printing.createWindow()
    await withTimeout(window.loadFile(htmlFile), RECEIPT_STEP_TIMEOUT_MS, RENDER_TIMEOUT_MESSAGE)
    const heightPx = await withTimeout(
      window.contentHeightPx(),
      RECEIPT_STEP_TIMEOUT_MS,
      RENDER_TIMEOUT_MESSAGE
    )
    return await action(window, Math.ceil(heightPx))
  } finally {
    try {
      window?.close()
    } finally {
      await fs.promises.rm(htmlFile, { force: true })
    }
  }
}

function receiptHtml(settings: ReceiptSettings, data: ReceiptData): string {
  return buildReceiptHtml(settings, data, readReceiptLogoDataUri(settings.logoFilename))
}

// Prints any page sized to the paper width: silently to the named printer, else through the dialog.
export async function printHtmlDocument(
  printing: ReceiptPrinting,
  target: { printerName: string | null; paperWidthMm: number },
  html: string
): Promise<PrintResult> {
  const { printerName, paperWidthMm } = target
  try {
    return await withHiddenWindow(
      printing,
      html,
      async (window, heightPx): Promise<PrintResult> => {
        const silent = printerName !== null
        if (
          silent &&
          !(
            await withTimeout(
              window.listPrinters(),
              RECEIPT_STEP_TIMEOUT_MS,
              PRINTER_TIMEOUT_MESSAGE
            )
          ).includes(printerName)
        ) {
          return { status: 'FAILED', message: PRINTER_GONE_MESSAGE }
        }
        const { success, failureReason } = await withTimeout(
          window.print({
            silent,
            ...(silent ? { deviceName: printerName } : {}),
            margins: { marginType: 'none' },
            pageSize: {
              width: paperWidthMm * 1000,
              height: Math.ceil((heightPx * MICRONS_PER_INCH) / CSS_PX_PER_INCH)
            }
          }),
          silent ? RECEIPT_STEP_TIMEOUT_MS : PRINT_DIALOG_TIMEOUT_MS,
          PRINTER_TIMEOUT_MESSAGE
        )
        if (success) {
          return { status: 'PRINTED' }
        }
        if (CANCELLED_PRINT_REASONS.has(failureReason.toLowerCase())) {
          return { status: 'CANCELLED' }
        }
        return { status: 'FAILED', message: failureReason || 'Printing failed' }
      }
    )
  } catch (err) {
    return failed(err)
  }
}

async function printHtml(
  printing: ReceiptPrinting,
  settings: ReceiptSettings,
  data: ReceiptData
): Promise<PrintResult> {
  try {
    return await printHtmlDocument(printing, settings, receiptHtml(settings, data))
  } catch (err) {
    return failed(err)
  }
}

// Reads the sale itself, so a reprint shows exactly what was recorded, whatever the renderer has.
export async function printReceipt(
  db: BetterSQLite3Database,
  printing: ReceiptPrinting,
  saleId: string,
  copy: boolean
): Promise<PrintResult> {
  const settings = getReceiptSettings(db)
  if (!isReadyToPrint(settings)) {
    return { status: 'NOT_CONFIGURED' }
  }
  const sale = getSaleWithItems(db, saleId)
  if (!sale) {
    return { status: 'FAILED', message: `No sale found with id "${saleId}"` }
  }
  return printHtml(printing, settings, toReceiptData(sale, copy))
}

export async function printTestReceipt(
  db: BetterSQLite3Database,
  printing: ReceiptPrinting
): Promise<PrintResult> {
  const settings = getReceiptSettings(db)
  if (!isReadyToPrint(settings)) {
    return { status: 'NOT_CONFIGURED' }
  }
  return printHtml(printing, settings, SAMPLE_RECEIPT_DATA)
}

// Saves any page as a PDF sized to the paper width, to a path the user picks.
export async function savePdfDocument(
  printing: ReceiptPrinting,
  paperWidthMm: number,
  html: string,
  defaultName: string
): Promise<SaveTestPdfResult> {
  try {
    const pdf = await withHiddenWindow(printing, html, (window, heightPx) =>
      withTimeout(
        window.printToPDF({
          pageSize: {
            width: paperWidthMm / MM_PER_INCH,
            height: heightPx / CSS_PX_PER_INCH
          },
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
          printBackground: true
        }),
        RECEIPT_STEP_TIMEOUT_MS,
        RENDER_TIMEOUT_MESSAGE
      )
    )
    const target = await printing.chooseSavePath(defaultName)
    if (target === null) {
      return { status: 'CANCELLED' }
    }
    await fs.promises.writeFile(target, pdf)
    return { status: 'SAVED', path: target }
  } catch (err) {
    return failed(err)
  }
}

export async function saveTestPdf(
  db: BetterSQLite3Database,
  printing: ReceiptPrinting
): Promise<SaveTestPdfResult> {
  const settings = getReceiptSettings(db)
  if (!isReadyToPrint(settings)) {
    return { status: 'NOT_CONFIGURED' }
  }
  try {
    return await savePdfDocument(
      printing,
      settings.paperWidthMm,
      receiptHtml(settings, SAMPLE_RECEIPT_DATA),
      `receipt-test-${settings.paperWidthMm}mm.pdf`
    )
  } catch (err) {
    return failed(err)
  }
}
