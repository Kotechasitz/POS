import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import {
  createProduct,
  updateProduct,
  getProductById,
  ProductNotFoundError
} from './product-repository'
import { createMember, MemberNotFoundError } from './member-repository'
import { heldCarts } from '../schema'
import {
  discardHeldCart,
  getHeldQuantities,
  holdCart,
  HeldCartNotFoundError,
  HeldCartValidationError,
  listHeldCarts,
  resumeHeldCart
} from './held-cart-repository'
import { createBackup } from '../../backup/backup-service'
import type { HoldCartInput } from '../../../shared/heldCart'
import type { ProductRecord } from '../../../shared/product'

const MIGRATIONS = path.resolve(__dirname, '../../../../drizzle')

describe('held cart repository', () => {
  let dir: string
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-held-carts-'))
    dbFile = path.join(dir, 'pos.db')
    client = createDbClient(dbFile, MIGRATIONS)
  })

  afterEach(() => {
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function addProduct(barcode: string, name: string, priceCents = 2000, stock = 5): ProductRecord {
    return createProduct(client.db, { barcode, name, priceCents, stock })
  }

  function input(overrides: Partial<HoldCartInput> = {}): HoldCartInput {
    return {
      label: '',
      memberId: null,
      discount: { mode: 'BAHT', input: '' },
      items: [],
      ...overrides
    }
  }

  function line(product: ProductRecord, quantity = 1): HoldCartInput['items'][number] {
    return { productId: product.id, quantity, unitPriceCents: product.priceCents }
  }

  it('holds carts and lists them oldest first with the hold-time totals', () => {
    const coke = addProduct('111', 'Coke')
    const water = addProduct('222', 'Water', 1000)

    const first = holdCart(
      client.db,
      input({
        label: '  Table 3 ',
        items: [{ productId: coke.id, quantity: 2, unitPriceCents: 1800 }, line(water, 3)]
      })
    )
    const second = holdCart(client.db, input({ label: '   ', items: [line(coke)] }))

    expect(first).toMatchObject({ label: 'Table 3', itemCount: 5, totalCents: 6600 })
    expect(second).toMatchObject({ label: null, itemCount: 1, totalCents: 2000 })
    expect(listHeldCarts(client.db)).toEqual([first, second])
  })

  it('resumes with the current product data, restores discount and member, and removes the held cart', () => {
    const coke = addProduct('111', 'Coke')
    const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })
    const held = holdCart(
      client.db,
      input({
        memberId: member.id,
        discount: { mode: 'PERCENT', input: '10' },
        items: [line(coke, 2)]
      })
    )
    updateProduct(client.db, coke.id, { name: 'Coke Zero' })

    expect(resumeHeldCart(client.db, held.id)).toEqual({
      status: 'RESUMED',
      items: [
        {
          productId: coke.id,
          barcode: '111',
          name: 'Coke Zero',
          unitPriceCents: 2000,
          stock: 5,
          quantity: 2
        }
      ],
      discount: { mode: 'PERCENT', input: '10' },
      member: { id: member.id, name: 'Somchai', phone: '0812345678' },
      changes: []
    })
    expect(listHeldCarts(client.db)).toEqual([])
  })

  it('keeps a line discount across hold and resume', () => {
    const coke = addProduct('111', 'Coke')
    const water = addProduct('222', 'Water', 1000)
    const held = holdCart(
      client.db,
      input({
        items: [{ ...line(coke, 2), discount: { mode: 'PERCENT', input: '10' } }, line(water)]
      })
    )

    expect(held.totalCents).toBe(5000)
    const result = resumeHeldCart(client.db, held.id)
    expect(result.status).toBe('RESUMED')
    if (result.status !== 'RESUMED') return
    expect(result.items[0].discount).toEqual({ mode: 'PERCENT', input: '10' })
    expect(result.items[1]).not.toHaveProperty('discount')
  })

  it('resumes a cart held without line discounts', () => {
    const held = holdCart(client.db, input({ items: [line(addProduct('111', 'Coke'))] }))

    const result = resumeHeldCart(client.db, held.id)

    expect(result.status).toBe('RESUMED')
    if (result.status !== 'RESUMED') return
    expect(result.items[0]).not.toHaveProperty('discount')
  })

  it('rejects a line discount with an unknown mode or a non-text input', () => {
    const coke = addProduct('111', 'Coke')
    const invalidDiscounts: unknown[] = [
      { mode: 'FREE', input: '10' },
      { mode: 'BAHT', input: 10 },
      { mode: 'PERCENT' },
      null,
      'BAHT'
    ]

    for (const discount of invalidDiscounts) {
      const hold = (): unknown =>
        holdCart(
          client.db,
          input({ items: [{ ...line(coke), discount } as HoldCartInput['items'][number]] })
        )
      expect(hold).toThrow(HeldCartValidationError)
      expect(hold).toThrow('Invalid held cart line discount')
    }
    expect(listHeldCarts(client.db)).toEqual([])
  })

  it('resumes a held cart only once', () => {
    const held = holdCart(client.db, input({ items: [line(addProduct('111', 'Coke'))] }))

    expect(resumeHeldCart(client.db, held.id).status).toBe('RESUMED')
    expect(() => resumeHeldCart(client.db, held.id)).toThrow(HeldCartNotFoundError)
    expect(() => resumeHeldCart(client.db, held.id)).toThrow('This held cart no longer exists')
  })

  it('uses the new price and reports it', () => {
    const coke = addProduct('111', 'Coke', 2000)
    const held = holdCart(client.db, input({ items: [line(coke, 2)] }))
    updateProduct(client.db, coke.id, { priceCents: 2500 })

    const result = resumeHeldCart(client.db, held.id)

    expect(result).toMatchObject({
      status: 'RESUMED',
      items: [{ productId: coke.id, unitPriceCents: 2500, quantity: 2 }],
      changes: [{ type: 'REPRICED', productName: 'Coke', fromCents: 2000, toCents: 2500 }]
    })
  })

  it('cuts the quantity down to the stock and reports it', () => {
    const coke = addProduct('111', 'Coke', 2000, 5)
    const held = holdCart(client.db, input({ items: [line(coke, 4)] }))
    updateProduct(client.db, coke.id, { stock: 3 })

    expect(resumeHeldCart(client.db, held.id)).toMatchObject({
      status: 'RESUMED',
      items: [{ productId: coke.id, quantity: 3, stock: 3 }],
      changes: [{ type: 'REDUCED', productName: 'Coke', from: 4, to: 3 }]
    })
  })

  it('drops inactive and out-of-stock lines and reports why', () => {
    const coke = addProduct('111', 'Coke')
    const water = addProduct('222', 'Water')
    const chips = addProduct('333', 'Chips')
    const held = holdCart(client.db, input({ items: [line(coke), line(water), line(chips)] }))
    updateProduct(client.db, coke.id, { isActive: false })
    updateProduct(client.db, water.id, { stock: 0 })

    const result = resumeHeldCart(client.db, held.id)

    expect(result).toMatchObject({ status: 'RESUMED', items: [{ productId: chips.id }] })
    expect(result.changes).toEqual([
      { type: 'REMOVED', productName: 'Coke', reason: 'INACTIVE' },
      { type: 'REMOVED', productName: 'Water', reason: 'OUT_OF_STOCK' }
    ])
  })

  it('keeps the held cart when nothing in it can be sold', () => {
    const coke = addProduct('111', 'Coke')
    const held = holdCart(client.db, input({ items: [line(coke)] }))
    updateProduct(client.db, coke.id, { isActive: false })

    expect(resumeHeldCart(client.db, held.id)).toEqual({
      status: 'NOTHING_SELLABLE',
      changes: [{ type: 'REMOVED', productName: 'Coke', reason: 'INACTIVE' }]
    })
    expect(listHeldCarts(client.db)).toEqual([held])
  })

  it('rejects invalid input and saves nothing', () => {
    const coke = addProduct('111', 'Coke')
    const valid = input({ items: [line(coke)] })
    const invalidInputs: unknown[] = [
      null,
      'cart',
      { ...valid, items: [] },
      { ...valid, items: 'x' },
      { ...valid, items: [null] },
      { ...valid, items: [{ ...line(coke), quantity: 0 }] },
      { ...valid, items: [{ ...line(coke), quantity: 1.5 }] },
      { ...valid, items: [{ ...line(coke), unitPriceCents: -1 }] },
      { ...valid, items: [{ ...line(coke), productId: '' }] },
      { ...valid, items: [line(coke), line(coke)] },
      { ...valid, discount: { mode: 'FREE', input: '' } },
      { ...valid, discount: { mode: 'BAHT', input: 5 } },
      { ...valid, discount: null },
      { ...valid, label: 5 },
      { ...valid, memberId: '' },
      { ...valid, memberId: 5 }
    ]

    for (const invalid of invalidInputs) {
      expect(() => holdCart(client.db, invalid as HoldCartInput)).toThrow(HeldCartValidationError)
    }
    expect(() =>
      holdCart(client.db, input({ items: [line(coke), { ...line(coke), productId: 'nope' }] }))
    ).toThrow(ProductNotFoundError)
    expect(() => holdCart(client.db, { ...valid, memberId: 'nope' })).toThrow(MemberNotFoundError)
    expect(listHeldCarts(client.db)).toEqual([])
  })

  it('discards only the given held cart and ignores an unknown id', () => {
    const coke = addProduct('111', 'Coke')
    const first = holdCart(client.db, input({ items: [line(coke)] }))
    const second = holdCart(client.db, input({ items: [line(coke, 2)] }))

    discardHeldCart(client.db, first.id)
    expect(() => discardHeldCart(client.db, 'nope')).not.toThrow()

    expect(listHeldCarts(client.db)).toEqual([second])
  })

  it('keeps held carts after the database is closed and opened again', () => {
    const held = holdCart(client.db, input({ items: [line(addProduct('111', 'Coke'))] }))
    client.sqlite.close()

    client = createDbClient(dbFile, MIGRATIONS)

    expect(listHeldCarts(client.db)).toEqual([held])
  })

  it('sums the quantity of each product across every held cart, skipping lines it cannot read', () => {
    const coke = addProduct('111', 'Coke')
    const water = addProduct('222', 'Water', 1000)
    holdCart(client.db, input({ items: [line(coke, 2)] }))
    holdCart(client.db, input({ items: [line(coke, 1), line(water, 4)] }))
    const raw = (itemsJson: string): void => {
      client.db
        .insert(heldCarts)
        .values({
          id: itemsJson,
          label: null,
          memberId: null,
          discountMode: 'BAHT',
          discountInput: '',
          itemsJson,
          heldAt: new Date().toISOString()
        })
        .run()
    }
    raw('not json')
    raw('{"productId":"x","quantity":1}')
    raw('null')
    raw(
      JSON.stringify([
        null,
        { productId: coke.id, quantity: 0 },
        { productId: coke.id, quantity: 1.5 },
        { productId: coke.id, quantity: '1' },
        { productId: 5, quantity: 1 },
        { productId: water.id, quantity: 1 }
      ])
    )

    expect(getHeldQuantities(client.db)).toEqual({ [coke.id]: 3, [water.id]: 5 })
  })

  it('has no held quantities when nothing is held', () => {
    expect(getHeldQuantities(client.db)).toEqual({})
  })

  it('goes into the backup with the rest of the database', async () => {
    holdCart(client.db, input({ items: [line(addProduct('111', 'Coke'))] }))

    const info = await createBackup(
      client.sqlite,
      path.join(dir, 'product-images'),
      path.join(dir, 'backups')
    )

    const backup = new Database(path.join(dir, 'backups', info.name, 'pos.db'), { readonly: true })
    try {
      expect(backup.prepare('SELECT COUNT(*) AS n FROM held_carts').get()).toEqual({ n: 1 })
    } finally {
      backup.close()
    }
  })

  it('opens a database made before held carts existed, with no held carts and its data intact', () => {
    client.sqlite.close()
    const legacyFile = path.join(dir, 'legacy.db')
    const legacyMigrations = path.join(dir, 'drizzle-before')
    fs.cpSync(MIGRATIONS, legacyMigrations, { recursive: true })
    const journalPath = path.join(legacyMigrations, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
      entries: { idx: number }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.idx <= 6)
    fs.writeFileSync(journalPath, JSON.stringify(journal))

    client = createDbClient(legacyFile, legacyMigrations)
    // Stock 0: today's createProduct writes stock_receipts for stock > 0, which this old schema lacks.
    const coke = addProduct('111', 'Coke', 2000, 0)
    expect(
      client.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'held_carts'").get()
    ).toBeUndefined()
    client.sqlite.close()

    client = createDbClient(legacyFile, MIGRATIONS)

    expect(listHeldCarts(client.db)).toEqual([])
    expect(getProductById(client.db, coke.id)?.name).toBe('Coke')
  })
})
