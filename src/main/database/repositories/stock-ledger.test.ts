import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { eq } from 'drizzle-orm'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { stockTransactions } from '../schema'
import { createProduct, getProductById } from './product-repository'
import { changeStock } from './stock-ledger'
import type { ProductRecord } from '../../../shared/product'

describe('changeStock', () => {
  let dir: string
  let client: DbClient
  let product: ProductRecord

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-stock-ledger-'))
    client = createDbClient(
      path.join(dir, 'pos.db'),
      path.resolve(__dirname, '../../../../drizzle')
    )
    product = createProduct(client.db, { barcode: '1', name: 'A', priceCents: 100, stock: 0 })
  })

  afterEach(() => {
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function ledger(): (typeof stockTransactions.$inferSelect)[] {
    return client.db
      .select()
      .from(stockTransactions)
      .where(eq(stockTransactions.productId, product.id))
      .all()
  }

  it('adds to stock and writes a ledger row with the same quantity', () => {
    const now = '2030-01-01T00:00:00.000Z'

    client.db.transaction((tx) => {
      changeStock(tx, {
        productId: product.id,
        quantity: 5,
        type: 'ADJUST',
        referenceId: null,
        now
      })
    })

    expect(getProductById(client.db, product.id)).toMatchObject({ stock: 5, updatedAt: now })
    expect(ledger()).toEqual([
      {
        id: expect.any(String),
        productId: product.id,
        type: 'ADJUST',
        quantity: 5,
        referenceId: null,
        createdAt: now
      }
    ])
  })

  it('takes from stock with a negative quantity and keeps the reference id', () => {
    client.db.transaction((tx) => {
      changeStock(tx, {
        productId: product.id,
        quantity: 7,
        type: 'ADJUST',
        referenceId: null,
        now: '2030-01-01T00:00:00.000Z'
      })
      changeStock(tx, {
        productId: product.id,
        quantity: -3,
        type: 'SALE',
        referenceId: 'sale-1',
        now: '2030-01-02T00:00:00.000Z'
      })
    })

    expect(getProductById(client.db, product.id)).toMatchObject({
      stock: 4,
      updatedAt: '2030-01-02T00:00:00.000Z'
    })
    expect(ledger().map((row) => [row.type, row.quantity, row.referenceId, row.createdAt])).toEqual(
      [
        ['ADJUST', 7, null, '2030-01-01T00:00:00.000Z'],
        ['SALE', -3, 'sale-1', '2030-01-02T00:00:00.000Z']
      ]
    )
  })

  it('returns the id of the ledger row it wrote', () => {
    const id = client.db.transaction((tx) =>
      changeStock(tx, {
        productId: product.id,
        quantity: 2,
        type: 'RECEIVE',
        referenceId: null,
        now: '2030-01-01T00:00:00.000Z'
      })
    )

    expect(ledger().map((row) => row.id)).toEqual([id])
  })

  it("rolls back with the caller's transaction", () => {
    expect(() =>
      client.db.transaction((tx) => {
        changeStock(tx, {
          productId: product.id,
          quantity: 5,
          type: 'ADJUST',
          referenceId: null,
          now: '2030-01-01T00:00:00.000Z'
        })
        throw new Error('caller failed')
      })
    ).toThrow('caller failed')

    expect(getProductById(client.db, product.id)).toEqual(product)
    expect(ledger()).toEqual([])
  })
})
