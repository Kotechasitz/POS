import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const isMock = vi.hoisted(() => ({ dev: true }))

vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    }
  },
  app: { getPath: vi.fn() }
}))

import { registerHeldCartHandlers } from './register-held-cart-handlers'
import { createDbClient, type DbClient } from '../database/client'
import { createProduct } from '../database/repositories/product-repository'
import { HeldCartValidationError } from '../database/repositories/held-cart-repository'
import type { HeldCartSummary, ResumeHeldCartResult } from '../../shared/heldCart'

describe('registerHeldCartHandlers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    handlers.clear()
    dbFile = path.join(os.tmpdir(), `pos-ipc-held-carts-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerHeldCartHandlers(client.db)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('registers every heldCarts channel', () => {
    expect([...handlers.keys()].sort()).toEqual([
      'heldCarts:discard',
      'heldCarts:heldQuantities',
      'heldCarts:hold',
      'heldCarts:list',
      'heldCarts:resume'
    ])
  })

  it('sums the held quantity of each product', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 5
    })
    for (const quantity of [2, 1]) {
      handlers.get('heldCarts:hold')!(
        {},
        {
          label: '',
          memberId: null,
          discount: { mode: 'BAHT', input: '' },
          items: [{ productId: coke.id, quantity, unitPriceCents: 2000 }]
        }
      )
    }

    expect(handlers.get('heldCarts:heldQuantities')!({})).toEqual({ [coke.id]: 3 })
  })

  it('holds, lists, resumes and discards a cart', () => {
    const coke = createProduct(client.db, {
      barcode: '111',
      name: 'Coke',
      priceCents: 2000,
      stock: 5
    })
    const hold = (label: string): HeldCartSummary =>
      handlers.get('heldCarts:hold')!(
        {},
        {
          label,
          memberId: null,
          discount: { mode: 'BAHT', input: '5' },
          items: [{ productId: coke.id, quantity: 2, unitPriceCents: 2000 }]
        }
      ) as HeldCartSummary

    const first = hold('Table 1')
    const second = hold('Table 2')
    expect(first).toMatchObject({ label: 'Table 1', itemCount: 2, totalCents: 4000 })
    expect(handlers.get('heldCarts:list')!({})).toEqual([first, second])

    const resumed = handlers.get('heldCarts:resume')!({}, first.id) as ResumeHeldCartResult
    expect(resumed).toMatchObject({
      status: 'RESUMED',
      items: [{ productId: coke.id, quantity: 2 }],
      discount: { mode: 'BAHT', input: '5' }
    })
    handlers.get('heldCarts:discard')!({}, second.id)
    expect(handlers.get('heldCarts:list')!({})).toEqual([])
  })

  it('rejects invalid input', () => {
    expect(() => handlers.get('heldCarts:hold')!({}, null)).toThrow(HeldCartValidationError)
    for (const invalid of [undefined, null, 5, {}, '', '   ']) {
      expect(() => handlers.get('heldCarts:resume')!({}, invalid)).toThrow('Invalid held cart id')
      expect(() => handlers.get('heldCarts:discard')!({}, invalid)).toThrow('Invalid held cart id')
    }
  })
})
