import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { eq } from 'drizzle-orm'

// This file's image storage must be isolated from product-images.test.ts's
// dev-mode directory: both would otherwise resolve getProductImagesPath() to
// the SAME physical path (path.resolve(process.cwd(), 'dev-product-images')),
// and product-images.test.ts's afterEach does a full recursive rmSync of that
// directory. Under Vitest's parallel file execution, that wipe can fire while
// this file still has stored images in flight, causing spurious failures.
// Mocking is.dev = false and app.getPath('userData') routes this file's
// image storage through a unique per-test-file temp directory instead.
const testUserDataDir = path.join(
  os.tmpdir(),
  `pos-product-repo-userdata-${Date.now()}-${process.pid}`
)
const isMock = vi.hoisted(() => ({ dev: false }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => testUserDataDir) } }))

import { createDbClient, type DbClient } from '../client'
import {
  createProduct,
  updateProduct,
  getProductById,
  getProductByBarcode,
  searchProducts,
  ProductValidationError,
  DuplicateBarcodeError,
  ProductNotFoundError,
  CategoryNotFoundOnProductError
} from './product-repository'
import { createCategory } from './category-repository'
import { ReceivingValidationError } from './receiving-repository'
import { stockReceipts, stockTransactions } from '../schema'
import { getProductImagesPath } from '../db-path'
import { deleteProductImage } from '../../storage/product-images'

describe('product repository', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-product-repo-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  afterAll(() => {
    if (fs.existsSync(testUserDataDir)) {
      fs.rmSync(testUserDataDir, { recursive: true, force: true })
    }
  })

  it('creates a product with the given fields, defaulting to active', () => {
    const product = createProduct(client.db, {
      barcode: '8850001000012',
      name: 'Coca Cola',
      priceCents: 2000,
      stock: 50
    })

    expect(product.id).toBeDefined()
    expect(product.barcode).toBe('8850001000012')
    expect(product.name).toBe('Coca Cola')
    expect(product.priceCents).toBe(2000)
    expect(product.stock).toBe(50)
    expect(product.isActive).toBe(true)
  })

  it('rejects creating a product with a duplicate barcode', () => {
    createProduct(client.db, { barcode: '111', name: 'A', priceCents: 100, stock: 1 })
    expect(() =>
      createProduct(client.db, { barcode: '111', name: 'B', priceCents: 200, stock: 2 })
    ).toThrow(DuplicateBarcodeError)
  })

  it('rejects a product with an empty name', () => {
    expect(() =>
      createProduct(client.db, { barcode: '222', name: '   ', priceCents: 100, stock: 1 })
    ).toThrow(ProductValidationError)
  })

  it('rejects a negative price', () => {
    expect(() =>
      createProduct(client.db, { barcode: '333', name: 'A', priceCents: -100, stock: 1 })
    ).toThrow(ProductValidationError)
  })

  it('rejects a non-integer stock', () => {
    expect(() =>
      createProduct(client.db, { barcode: '444', name: 'A', priceCents: 100, stock: 1.5 })
    ).toThrow(ProductValidationError)
  })

  it('updates a product and changes only the given fields', () => {
    const created = createProduct(client.db, {
      barcode: '555',
      name: 'A',
      priceCents: 100,
      stock: 1
    })
    const updated = updateProduct(client.db, created.id, { priceCents: 150, stock: 10 })

    expect(updated.priceCents).toBe(150)
    expect(updated.stock).toBe(10)
    expect(updated.name).toBe('A')
    expect(updated.barcode).toBe('555')
  })

  it('rejects updating a product to a barcode that already exists on another product', () => {
    createProduct(client.db, { barcode: '666', name: 'A', priceCents: 100, stock: 1 })
    const second = createProduct(client.db, {
      barcode: '777',
      name: 'B',
      priceCents: 100,
      stock: 1
    })

    expect(() => updateProduct(client.db, second.id, { barcode: '666' })).toThrow(
      DuplicateBarcodeError
    )
  })

  it('throws ProductNotFoundError when updating a nonexistent product', () => {
    expect(() => updateProduct(client.db, 'does-not-exist', { name: 'X' })).toThrow(
      ProductNotFoundError
    )
  })

  it('can deactivate a product without deleting it', () => {
    const created = createProduct(client.db, {
      barcode: '888',
      name: 'A',
      priceCents: 100,
      stock: 1
    })
    const updated = updateProduct(client.db, created.id, { isActive: false })

    expect(updated.isActive).toBe(false)
    expect(getProductById(client.db, created.id)).toBeDefined()
  })

  it('searches products by barcode or name substring', () => {
    createProduct(client.db, {
      barcode: '8850001000012',
      name: 'Coca Cola',
      priceCents: 2000,
      stock: 50
    })
    createProduct(client.db, {
      barcode: '8850002000013',
      name: 'Water',
      priceCents: 1000,
      stock: 50
    })

    const byName = searchProducts(client.db, 'coca')
    expect(byName).toHaveLength(1)
    expect(byName[0].name).toBe('Coca Cola')

    const byBarcode = searchProducts(client.db, '8850002')
    expect(byBarcode).toHaveLength(1)
    expect(byBarcode[0].name).toBe('Water')

    expect(searchProducts(client.db)).toHaveLength(2)
    expect(searchProducts(client.db, 'nonexistent')).toHaveLength(0)
  })

  it('finds a product by its exact barcode', () => {
    createProduct(client.db, {
      barcode: '8850001000012',
      name: 'Coca Cola',
      priceCents: 2000,
      stock: 50
    })

    const found = getProductByBarcode(client.db, '8850001000012')
    expect(found?.name).toBe('Coca Cola')
  })

  it('does not match a barcode substring, only an exact match', () => {
    createProduct(client.db, {
      barcode: '8850001000012',
      name: 'Coca Cola',
      priceCents: 2000,
      stock: 50
    })

    expect(getProductByBarcode(client.db, '885000100001')).toBeUndefined()
    expect(getProductByBarcode(client.db, '88500010000123')).toBeUndefined()
  })

  it('returns undefined for a barcode that does not exist', () => {
    expect(getProductByBarcode(client.db, 'does-not-exist')).toBeUndefined()
  })

  it('still returns an inactive product by barcode — callers decide whether inactive is sellable', () => {
    const created = createProduct(client.db, {
      barcode: '999',
      name: 'A',
      priceCents: 100,
      stock: 1
    })
    updateProduct(client.db, created.id, { isActive: false })

    const found = getProductByBarcode(client.db, '999')
    expect(found?.isActive).toBe(false)
  })

  it('creates a product with a category assigned', () => {
    const category = createCategory(client.db, 'Beverages')
    const product = createProduct(client.db, {
      barcode: '8850003000014',
      name: 'Water',
      priceCents: 1000,
      stock: 50,
      categoryId: category.id
    })
    expect(product.categoryId).toBe(category.id)
  })

  it('creates a product with no category when categoryId is omitted', () => {
    const product = createProduct(client.db, {
      barcode: '8850004000015',
      name: 'No Category Item',
      priceCents: 500,
      stock: 5
    })
    expect(product.categoryId).toBeNull()
  })

  it('rejects creating a product with a categoryId that does not exist', () => {
    expect(() =>
      createProduct(client.db, {
        barcode: '8850005000016',
        name: 'Bad Category',
        priceCents: 500,
        stock: 5,
        categoryId: 'does-not-exist'
      })
    ).toThrow(CategoryNotFoundOnProductError)
  })

  it('creates a product with an image, storing it under a new filename', () => {
    const sourceFile = path.join(os.tmpdir(), `pos-product-image-${Date.now()}.png`)
    fs.writeFileSync(sourceFile, 'fake-png-bytes')

    const product = createProduct(client.db, {
      barcode: '8850006000017',
      name: 'Has Image',
      priceCents: 1500,
      stock: 20,
      imageSourcePath: sourceFile
    })

    fs.rmSync(sourceFile)
    expect(product.imagePath).toMatch(/\.png$/)
    if (product.imagePath) deleteProductImage(product.imagePath)
  })

  it('does not leave an orphaned image file when create fails validation (e.g. duplicate barcode)', () => {
    createProduct(client.db, { barcode: '999', name: 'Existing', priceCents: 100, stock: 1 })

    const sourceFile = path.join(os.tmpdir(), `pos-product-image-create-fail-${Date.now()}.png`)
    fs.writeFileSync(sourceFile, 'image-bytes')

    const imagesDir = getProductImagesPath()
    const before = fs.existsSync(imagesDir) ? fs.readdirSync(imagesDir) : []

    expect(() =>
      createProduct(client.db, {
        barcode: '999',
        name: 'Duplicate',
        priceCents: 200,
        stock: 2,
        imageSourcePath: sourceFile
      })
    ).toThrow(DuplicateBarcodeError)

    fs.rmSync(sourceFile)

    // The insert never committed, so the image this call stored on the way
    // in must not be left behind — nothing in the database ever referenced
    // it. Comparing directory contents (rather than a specific filename)
    // works regardless of storeProductImage's random UUID naming.
    const after = fs.existsSync(imagesDir) ? fs.readdirSync(imagesDir) : []
    expect(after).toEqual(before)
  })

  it('does not re-validate categoryId when an update leaves it untouched', () => {
    const category = createCategory(client.db, 'Snacks')
    const created = createProduct(client.db, {
      barcode: 'aaa',
      name: 'A',
      priceCents: 100,
      stock: 1,
      categoryId: category.id
    })

    const selectSpy = vi.spyOn(client.db, 'select')
    updateProduct(client.db, created.id, { stock: 5 })
    const selectCallsWithoutCategoryChange = selectSpy.mock.calls.length
    selectSpy.mockClear()

    updateProduct(client.db, created.id, { categoryId: category.id })
    const selectCallsWithCategoryChange = selectSpy.mock.calls.length
    selectSpy.mockRestore()

    // An update that doesn't touch categoryId at all should issue fewer
    // SELECTs than one that does (validateCategoryId's extra existence
    // check), since the field's validity is already guaranteed by the
    // categories<->products foreign key plus deleteCategory's in-use guard.
    expect(selectCallsWithoutCategoryChange).toBeLessThan(selectCallsWithCategoryChange)
  })

  it('updates a product to add a category', () => {
    const category = createCategory(client.db, 'Snacks')
    const created = createProduct(client.db, {
      barcode: '222',
      name: 'A',
      priceCents: 100,
      stock: 1
    })

    const updated = updateProduct(client.db, created.id, { categoryId: category.id })

    expect(updated.categoryId).toBe(category.id)
  })

  it('updates a product to clear its category by passing categoryId: null', () => {
    const category = createCategory(client.db, 'Snacks')
    const created = createProduct(client.db, {
      barcode: '333',
      name: 'A',
      priceCents: 100,
      stock: 1,
      categoryId: category.id
    })

    const updated = updateProduct(client.db, created.id, { categoryId: null })

    expect(updated.categoryId).toBeNull()
  })

  it('updates a product to replace its image, deleting the old stored file', () => {
    const firstSource = path.join(os.tmpdir(), `pos-product-image-a-${Date.now()}.png`)
    fs.writeFileSync(firstSource, 'first-image')
    const created = createProduct(client.db, {
      barcode: '444',
      name: 'A',
      priceCents: 100,
      stock: 1,
      imageSourcePath: firstSource
    })
    fs.rmSync(firstSource)
    const firstStoredPath = path.join(getProductImagesPath(), created.imagePath as string)
    expect(fs.existsSync(firstStoredPath)).toBe(true)

    const secondSource = path.join(os.tmpdir(), `pos-product-image-b-${Date.now()}.png`)
    fs.writeFileSync(secondSource, 'second-image')
    const updated = updateProduct(client.db, created.id, { imageSourcePath: secondSource })
    fs.rmSync(secondSource)

    expect(updated.imagePath).not.toBe(created.imagePath)
    expect(fs.existsSync(firstStoredPath)).toBe(false)
    if (updated.imagePath) deleteProductImage(updated.imagePath)
  })

  it('updates a product to clear its image with clearImage: true, deleting the stored file', () => {
    const sourceFile = path.join(os.tmpdir(), `pos-product-image-c-${Date.now()}.png`)
    fs.writeFileSync(sourceFile, 'image-bytes')
    const created = createProduct(client.db, {
      barcode: '555',
      name: 'A',
      priceCents: 100,
      stock: 1,
      imageSourcePath: sourceFile
    })
    fs.rmSync(sourceFile)
    const storedPath = path.join(getProductImagesPath(), created.imagePath as string)

    const updated = updateProduct(client.db, created.id, { clearImage: true })

    expect(updated.imagePath).toBeNull()
    expect(fs.existsSync(storedPath)).toBe(false)
  })

  it('does not delete the old image file when the update fails validation (e.g. duplicate barcode)', () => {
    const sourceFile = path.join(os.tmpdir(), `pos-product-image-fail-${Date.now()}.png`)
    fs.writeFileSync(sourceFile, 'image-bytes')
    const first = createProduct(client.db, {
      barcode: '666',
      name: 'A',
      priceCents: 100,
      stock: 1,
      imageSourcePath: sourceFile
    })
    fs.rmSync(sourceFile)
    createProduct(client.db, { barcode: '777', name: 'B', priceCents: 100, stock: 1 })
    const storedPath = path.join(getProductImagesPath(), first.imagePath as string)

    const otherSourceFile = path.join(os.tmpdir(), `pos-product-image-fail-2-${Date.now()}.png`)
    fs.writeFileSync(otherSourceFile, 'other-image-bytes')
    expect(() =>
      updateProduct(client.db, first.id, { barcode: '777', imageSourcePath: otherSourceFile })
    ).toThrow(DuplicateBarcodeError)
    fs.rmSync(otherSourceFile)

    const unchanged = getProductById(client.db, first.id)
    expect(unchanged?.imagePath).toBe(first.imagePath)
    expect(fs.existsSync(storedPath)).toBe(true)

    deleteProductImage(first.imagePath as string)
  })

  it('leaves an existing image untouched when updating an unrelated field', () => {
    const sourceFile = path.join(os.tmpdir(), `pos-product-image-untouched-${Date.now()}.png`)
    fs.writeFileSync(sourceFile, 'image-bytes')
    const created = createProduct(client.db, {
      barcode: '888',
      name: 'A',
      priceCents: 100,
      stock: 1,
      imageSourcePath: sourceFile
    })
    fs.rmSync(sourceFile)

    const updated = updateProduct(client.db, created.id, { stock: 99 })

    expect(updated.imagePath).toBe(created.imagePath)
    expect(fs.existsSync(path.join(getProductImagesPath(), created.imagePath as string))).toBe(true)

    deleteProductImage(created.imagePath as string)
  })

  function ledgerFor(productId: string): (typeof stockTransactions.$inferSelect)[] {
    return client.db
      .select()
      .from(stockTransactions)
      .where(eq(stockTransactions.productId, productId))
      .all()
  }

  function failEveryLedgerInsert(): void {
    client.sqlite.exec(
      "CREATE TRIGGER fail_ledger BEFORE INSERT ON stock_transactions BEGIN SELECT RAISE(ABORT, 'ledger failure'); END"
    )
  }

  it('records an INITIAL stock transaction when a product is created with stock', () => {
    const created = createProduct(client.db, {
      barcode: 'i1',
      name: 'A',
      priceCents: 100,
      stock: 7
    })

    const rows = ledgerFor(created.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      type: 'INITIAL',
      quantity: 7,
      referenceId: null,
      createdAt: created.createdAt
    })
  })

  it('records no stock transaction when a product is created with zero stock', () => {
    const created = createProduct(client.db, {
      barcode: 'i0',
      name: 'A',
      priceCents: 100,
      stock: 0
    })

    expect(ledgerFor(created.id)).toHaveLength(0)
  })

  it('records an ADJUST stock transaction with the signed delta when stock changes', () => {
    const created = createProduct(client.db, {
      barcode: 'a1',
      name: 'A',
      priceCents: 100,
      stock: 0
    })

    const raised = updateProduct(client.db, created.id, { stock: 10 })
    updateProduct(client.db, created.id, { stock: 4 })

    const rows = ledgerFor(created.id)
    expect(rows.map((row) => [row.type, row.quantity, row.referenceId])).toEqual([
      ['ADJUST', 10, null],
      ['ADJUST', -6, null]
    ])
    expect(rows[0].createdAt).toBe(raised.updatedAt)
  })

  it('records no stock transaction for an edit that does not change stock', () => {
    const created = createProduct(client.db, {
      barcode: 'a0',
      name: 'A',
      priceCents: 100,
      stock: 0
    })

    updateProduct(client.db, created.id, { isActive: false })
    updateProduct(client.db, created.id, { name: 'Renamed', stock: 0 })

    expect(ledgerFor(created.id)).toHaveLength(0)
  })

  it('leaves stock and ledger unchanged when an update that changes stock hits a duplicate barcode', () => {
    createProduct(client.db, { barcode: 'dup', name: 'A', priceCents: 100, stock: 0 })
    const second = createProduct(client.db, { barcode: 'r1', name: 'B', priceCents: 100, stock: 3 })

    expect(() => updateProduct(client.db, second.id, { barcode: 'dup', stock: 50 })).toThrow(
      DuplicateBarcodeError
    )

    expect(getProductById(client.db, second.id)?.stock).toBe(3)
    expect(ledgerFor(second.id).map((row) => row.type)).toEqual(['INITIAL'])
  })

  it('does not change stock when the ledger insert fails during an update', () => {
    const created = createProduct(client.db, {
      barcode: 'r2',
      name: 'A',
      priceCents: 100,
      stock: 3
    })
    failEveryLedgerInsert()

    expect(() => updateProduct(client.db, created.id, { name: 'Changed', stock: 9 })).toThrow(
      'ledger failure'
    )

    expect(getProductById(client.db, created.id)).toMatchObject({ name: 'A', stock: 3 })
  })

  it('creates neither the product nor its stored image when the INITIAL ledger insert fails', () => {
    const sourceFile = path.join(os.tmpdir(), `pos-product-image-ledger-fail-${Date.now()}.png`)
    fs.writeFileSync(sourceFile, 'image-bytes')
    const imagesDir = getProductImagesPath()
    const before = fs.existsSync(imagesDir) ? fs.readdirSync(imagesDir) : []
    failEveryLedgerInsert()

    expect(() =>
      createProduct(client.db, {
        barcode: 'r3',
        name: 'A',
        priceCents: 100,
        stock: 3,
        imageSourcePath: sourceFile
      })
    ).toThrow('ledger failure')

    fs.rmSync(sourceFile)
    expect(getProductByBarcode(client.db, 'r3')).toBeUndefined()
    const after = fs.existsSync(imagesDir) ? fs.readdirSync(imagesDir) : []
    expect(after).toEqual(before)
  })

  function receiptsFor(productId: string): (typeof stockReceipts.$inferSelect)[] {
    return client.db
      .select()
      .from(stockReceipts)
      .where(eq(stockReceipts.productId, productId))
      .all()
  }

  it('records an INITIAL receipt with the given details, linked to the INITIAL ledger row', () => {
    const created = createProduct(client.db, {
      barcode: 'rc1',
      name: 'A',
      priceCents: 100,
      stock: 5,
      receipt: { expiryDate: '2027-01-31', lotNumber: ' L1 ', unitCostCents: 5000 }
    })

    const [ledgerRow] = ledgerFor(created.id)
    expect(ledgerRow).toMatchObject({ type: 'INITIAL', quantity: 5, referenceId: null })
    expect(receiptsFor(created.id)).toEqual([
      {
        id: expect.any(String),
        productId: created.id,
        stockTransactionId: ledgerRow.id,
        quantity: 5,
        expiryDate: '2027-01-31',
        lotNumber: 'L1',
        unitCostCents: 5000,
        source: 'INITIAL',
        receivedAt: created.createdAt
      }
    ])
  })

  it('records an INITIAL receipt with empty details when none are given', () => {
    const created = createProduct(client.db, {
      barcode: 'rc2',
      name: 'A',
      priceCents: 100,
      stock: 5
    })

    expect(receiptsFor(created.id)).toMatchObject([
      { quantity: 5, source: 'INITIAL', expiryDate: null, lotNumber: null, unitCostCents: null }
    ])
  })

  it('records no receipt when a product is created with zero stock', () => {
    const created = createProduct(client.db, {
      barcode: 'rc3',
      name: 'A',
      priceCents: 100,
      stock: 0,
      receipt: { expiryDate: '2027-01-31', lotNumber: 'L1', unitCostCents: 5000 }
    })

    expect(receiptsFor(created.id)).toEqual([])
  })

  it('creates neither the product nor its stored image when the receipt details are invalid, at any stock', () => {
    const sourceFile = path.join(os.tmpdir(), `pos-product-image-receipt-fail-${Date.now()}.png`)
    fs.writeFileSync(sourceFile, 'image-bytes')
    const imagesDir = getProductImagesPath()
    const before = fs.existsSync(imagesDir) ? fs.readdirSync(imagesDir) : []

    for (const stock of [3, 0]) {
      expect(() =>
        createProduct(client.db, {
          barcode: `rc4-${stock}`,
          name: 'A',
          priceCents: 100,
          stock,
          imageSourcePath: sourceFile,
          receipt: { expiryDate: '2027-02-30', lotNumber: null, unitCostCents: null }
        })
      ).toThrow(ReceivingValidationError)
      expect(getProductByBarcode(client.db, `rc4-${stock}`)).toBeUndefined()
    }

    fs.rmSync(sourceFile)
    expect(client.db.select().from(stockReceipts).all()).toEqual([])
    const after = fs.existsSync(imagesDir) ? fs.readdirSync(imagesDir) : []
    expect(after).toEqual(before)
  })
})
