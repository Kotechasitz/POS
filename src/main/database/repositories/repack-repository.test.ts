import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { productRepacks, stockTransactions } from '../schema'
import { createProduct, getProductById, searchProducts, updateProduct } from './product-repository'
import { InsufficientStockError } from './sale-repository'
import { getStockHistory } from './stock-history-repository'
import { getRepackLink, repackProduct, RepackValidationError } from './repack-repository'
import type { ProductRecord } from '../../../shared/product'
import type { RepackInput } from '../../../shared/repack'

const MIGRATIONS = path.resolve(__dirname, '../../../../drizzle')

describe('repack repository', () => {
  let dir: string
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-repack-'))
    dbFile = path.join(dir, 'pos.db')
    client = createDbClient(dbFile, MIGRATIONS)
  })

  afterEach(() => {
    client.sqlite.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function addProduct(barcode: string, name: string, stock: number): ProductRecord {
    return createProduct(client.db, { barcode, name, priceCents: 10000, stock })
  }

  function repack(
    bulk: ProductRecord,
    unit: ProductRecord,
    overrides: Partial<RepackInput> = {}
  ): ReturnType<typeof repackProduct> {
    return repackProduct(client.db, {
      bulkProductId: bulk.id,
      unitProductId: unit.id,
      unitsPerBulk: 10,
      bulkQuantity: 1,
      unitQuantity: 10,
      ...overrides
    })
  }

  function snapshot(): unknown {
    return {
      products: searchProducts(client.db).map(({ id, stock, updatedAt }) => ({
        id,
        stock,
        updatedAt
      })),
      ledger: client.db.select().from(stockTransactions).all().length,
      links: client.db.select().from(productRepacks).all()
    }
  }

  it('moves stock from the bulk bag to the unit bags and returns both products', () => {
    const bulk = addProduct('1', 'Cat Food A 10kg', 4)
    const unit = addProduct('2', 'Cat Food A 1kg', 2)

    const result = repack(bulk, unit)

    expect(result.bulk.stock).toBe(3)
    expect(result.unit.stock).toBe(12)
    expect(result.bulk.updatedAt).toBe(result.unit.updatedAt)
    expect(result.bulk).toEqual(getProductById(client.db, bulk.id))
    expect(result.unit).toEqual(getProductById(client.db, unit.id))
  })

  it('writes one REPACK row on each side sharing a reference id, with no bill number', () => {
    const bulk = addProduct('1', 'Cat Food A 10kg', 4)
    const unit = addProduct('2', 'Cat Food A 1kg', 2)

    repack(bulk, unit)

    const [bulkRow] = getStockHistory(client.db, bulk.id)
    const [unitRow] = getStockHistory(client.db, unit.id)
    expect(bulkRow).toMatchObject({ type: 'REPACK', quantity: -1, billNumber: null })
    expect(unitRow).toMatchObject({ type: 'REPACK', quantity: 10, billNumber: null })
    expect(bulkRow.referenceId).toEqual(expect.any(String))
    expect(unitRow.referenceId).toBe(bulkRow.referenceId)
    expect(bulkRow.createdAt).toBe(unitRow.createdAt)
  })

  it('remembers the pair, and replaces it when repacking into another product', () => {
    const bulk = addProduct('1', 'Cat Food A 10kg', 4)
    const unit = addProduct('2', 'Cat Food A 1kg', 0)
    const otherUnit = addProduct('3', 'Cat Food A 500g', 0)

    expect(getRepackLink(client.db, bulk.id)).toBeNull()

    repack(bulk, unit)
    expect(getRepackLink(client.db, bulk.id)).toMatchObject({
      bulkProductId: bulk.id,
      unitProductId: unit.id,
      unitsPerBulk: 10
    })

    repack(bulk, otherUnit, { unitsPerBulk: 20, unitQuantity: 20 })
    expect(getRepackLink(client.db, bulk.id)).toMatchObject({
      bulkProductId: bulk.id,
      unitProductId: otherUnit.id,
      unitsPerBulk: 20
    })
    expect(client.db.select().from(productRepacks).all()).toHaveLength(1)
  })

  it('accepts a received count that differs from the ratio', () => {
    const bulk = addProduct('1', 'Cat Food A 10kg', 4)
    const unit = addProduct('2', 'Cat Food A 1kg', 2)

    const result = repack(bulk, unit, { unitsPerBulk: 10, bulkQuantity: 1, unitQuantity: 9 })

    expect(result.unit.stock).toBe(11)
  })

  it('rejects opening more bags than are in stock and changes nothing', () => {
    const bulk = addProduct('1', 'Cat Food A 10kg', 2)
    const unit = addProduct('2', 'Cat Food A 1kg', 0)
    const otherUnit = addProduct('3', 'Cat Food A 500g', 0)
    repack(bulk, unit)
    const before = snapshot()

    expect(() => repack(bulk, otherUnit, { bulkQuantity: 2, unitQuantity: 20 })).toThrow(
      InsufficientStockError
    )
    expect(snapshot()).toEqual(before)
  })

  it('rejects invalid input and changes nothing', () => {
    const bulk = addProduct('1', 'Cat Food A 10kg', 4)
    const unit = addProduct('2', 'Cat Food A 1kg', 0)
    const otherUnit = addProduct('3', 'Cat Food A 500g', 0)
    repack(bulk, unit)
    const before = snapshot()

    const badCounts: unknown[] = [0, -1, 1.5, NaN, '1', undefined]
    for (const field of ['unitsPerBulk', 'bulkQuantity', 'unitQuantity'] as const) {
      for (const bad of badCounts) {
        expect(() => repack(bulk, otherUnit, { [field]: bad as number })).toThrow(
          RepackValidationError
        )
      }
    }
    for (const bad of ['', '   ', undefined, 5]) {
      expect(() => repack(bulk, otherUnit, { bulkProductId: bad as string })).toThrow(
        RepackValidationError
      )
      expect(() => repack(bulk, otherUnit, { unitProductId: bad as string })).toThrow(
        RepackValidationError
      )
    }
    expect(() => repack(bulk, bulk)).toThrow(RepackValidationError)
    expect(snapshot()).toEqual(before)
  })

  it('rejects a missing or inactive product and changes nothing', () => {
    const bulk = addProduct('1', 'Cat Food A 10kg', 4)
    const unit = addProduct('2', 'Cat Food A 1kg', 0)
    const otherUnit = addProduct('3', 'Cat Food A 500g', 0)
    repack(bulk, unit)

    const rejection = (overrides: Partial<RepackInput> = {}): Error => {
      try {
        repack(bulk, otherUnit, overrides)
      } catch (err) {
        return err as Error
      }
      throw new Error('Expected the repack to be rejected')
    }
    const missingId = '9b2f6c1e-0000-4000-8000-000000000000'

    const before = snapshot()
    const missingUnit = rejection({ unitProductId: missingId })
    expect(missingUnit).toBeInstanceOf(RepackValidationError)
    expect(missingUnit.message).toBe('The Into product no longer exists')
    const missingBulk = rejection({ bulkProductId: missingId })
    expect(missingBulk).toBeInstanceOf(RepackValidationError)
    expect(missingBulk.message).toBe('The product to repack no longer exists')
    for (const err of [missingUnit, missingBulk]) {
      expect(err.message).not.toContain(missingId)
    }
    expect(snapshot()).toEqual(before)

    updateProduct(client.db, otherUnit.id, { isActive: false })
    const withInactiveUnit = snapshot()
    const inactiveUnit = rejection()
    expect(inactiveUnit).toBeInstanceOf(RepackValidationError)
    expect(inactiveUnit.message).toBe('Cat Food A 500g is inactive and cannot be repacked')
    expect(snapshot()).toEqual(withInactiveUnit)

    updateProduct(client.db, otherUnit.id, { isActive: true })
    updateProduct(client.db, bulk.id, { isActive: false })
    const withInactiveBulk = snapshot()
    const inactiveBulk = rejection()
    expect(inactiveBulk).toBeInstanceOf(RepackValidationError)
    expect(inactiveBulk.message).toBe('Cat Food A 10kg is inactive and cannot be repacked')
    expect(snapshot()).toEqual(withInactiveBulk)
  })

  it('lets two bulk sizes repack into the same unit product', () => {
    const small = addProduct('1', 'Cat Food A 10kg', 2)
    const large = addProduct('2', 'Cat Food A 20kg', 2)
    const unit = addProduct('3', 'Cat Food A 1kg', 0)

    repack(small, unit, { unitsPerBulk: 10, unitQuantity: 10 })
    const result = repack(large, unit, { unitsPerBulk: 20, unitQuantity: 20 })

    expect(result.unit.stock).toBe(30)
    expect(getRepackLink(client.db, small.id)?.unitProductId).toBe(unit.id)
    expect(getRepackLink(client.db, large.id)?.unitProductId).toBe(unit.id)
  })

  it('opens a database made before repack pairs existed, with no pairs and its data intact', () => {
    client.sqlite.close()
    const legacyFile = path.join(dir, 'legacy.db')
    const legacyMigrations = path.join(dir, 'drizzle-before')
    fs.cpSync(MIGRATIONS, legacyMigrations, { recursive: true })
    const journalPath = path.join(legacyMigrations, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
      entries: { idx: number }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.idx <= 10)
    fs.writeFileSync(journalPath, JSON.stringify(journal))

    client = createDbClient(legacyFile, legacyMigrations)
    const bulk = addProduct('1', 'Cat Food A 10kg', 4)
    expect(
      client.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'product_repacks'").get()
    ).toBeUndefined()
    client.sqlite.close()

    client = createDbClient(legacyFile, MIGRATIONS)

    expect(getRepackLink(client.db, bulk.id)).toBeNull()
    expect(getProductById(client.db, bulk.id)?.stock).toBe(4)
  })
})
