import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

// Own userData folder, so product-images.test.ts wiping dev-product-images can't race this file.
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ipc-labels-'))
const handlers = new Map<string, (...args: unknown[]) => unknown>()
const isMock = vi.hoisted(() => ({ dev: false }))

vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    }
  },
  app: { getPath: vi.fn(() => testDir) }
}))

import { registerLabelHandlers } from './register-label-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { createProduct } from '../database/repositories/product-repository'
import type { ReceiptPrinting } from '../printing/receipt-printer'

describe('registerLabelHandlers', () => {
  let dbFile: string
  let client: DbClient
  let windows: number

  const printing: ReceiptPrinting = {
    tempDir: testDir,
    createWindow: () => {
      windows++
      return {
        loadFile: async () => undefined,
        contentHeightPx: async () => 300,
        listPrinters: async () => [],
        print: async () => ({ success: true, failureReason: '' }),
        printToPDF: async () => new Uint8Array([37, 80, 68, 70]),
        close: () => undefined
      }
    },
    chooseSavePath: async () => null
  }

  beforeEach(() => {
    handlers.clear()
    windows = 0
    dbFile = path.join(os.tmpdir(), `pos-ipc-labels-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerLabelHandlers(client.db, printing)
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

  it('registers labels:print and labels:savePdf', () => {
    expect([...handlers.keys()].sort()).toEqual(['labels:print', 'labels:savePdf'])
  })

  it('labels:print rejects copies of 0, 51, 1.5 and "3" and a non-string productId', () => {
    const productId = createProduct(client.db, {
      barcode: '8851234567890',
      name: 'Cat Food',
      priceCents: 8500,
      stock: 0
    }).id

    for (const copies of [0, 51, 1.5, '3']) {
      expect(() => invoke('labels:print', productId, copies)).toThrow(TypeError)
    }
    expect(() => invoke('labels:print', 42, 1)).toThrow(TypeError)
    expect(() => invoke('labels:print', undefined, 1)).toThrow(TypeError)
    expect(() => invoke('labels:savePdf', 42)).toThrow(TypeError)
    expect(windows).toBe(0)
  })

  it('labels:print and labels:savePdf pass the product id through to the printer', async () => {
    const productId = createProduct(client.db, {
      barcode: '8851234567890',
      name: 'Cat Food',
      priceCents: 8500,
      stock: 0
    }).id

    expect(await invoke('labels:print', productId, 50)).toEqual({ status: 'PRINTED' })
    expect(await invoke('labels:savePdf', productId)).toEqual({ status: 'CANCELLED' })
    expect(windows).toBe(2)
  })
})
