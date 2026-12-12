import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

// Keep image storage out of the shared dev-product-images folder (see product-repository.test.ts).
const testUserDataDir = path.join(
  os.tmpdir(),
  `pos-product-csv-repo-userdata-${Date.now()}-${process.pid}`
)
const isMock = vi.hoisted(() => ({ dev: false }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => testUserDataDir) } }))

import { eq } from 'drizzle-orm'
import { createDbClient, type DbClient } from '../client'
import { categories, products, stockReceipts, stockTransactions } from '../schema'
import {
  createProduct,
  getProductByBarcode,
  updateProduct,
  ProductValidationError
} from './product-repository'
import { createCategory, listCategories } from './category-repository'
import {
  applyProductImport,
  buildProductsCsv,
  ImportFileError,
  planProductImport,
  toImportPreview
} from './product-csv-repository'
import { PRODUCT_CSV_HEADERS } from '../../../shared/productCsv'

const RECEIPT_COLUMNS_WARNING =
  'Expiry Date, Lot Number and Unit Cost are only used for new products with stock'

function csvFile(...rows: string[]): string {
  return [PRODUCT_CSV_HEADERS.join(','), ...rows].join('\r\n')
}

describe('product CSV repository', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-product-csv-repo-${Date.now()}-${Math.random()}.db`)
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

  it('buildProductsCsv writes the header and one row per product including inactive ones', () => {
    const dryFood = createCategory(client.db, 'Dry food')
    createProduct(client.db, {
      barcode: '8851234567890',
      name: 'Cat Food 1 kg',
      priceCents: 8500,
      stock: 12,
      categoryId: dryFood.id
    })
    createProduct(client.db, {
      barcode: '2000000000017',
      name: 'Litter Sand',
      priceCents: 4500,
      stock: 0
    })
    const retired = createProduct(client.db, {
      barcode: '3000000000016',
      name: 'Old Collar',
      priceCents: 12000,
      stock: 0,
      categoryId: dryFood.id
    })
    updateProduct(client.db, retired.id, { isActive: false })

    expect(buildProductsCsv(client.db)).toBe(
      [
        'Barcode,Name,Price,Stock,Category,Active,Expiry Date,Lot Number,Unit Cost',
        '8851234567890,Cat Food 1 kg,85.00,12,Dry food,yes,,,',
        '2000000000017,Litter Sand,45.00,0,,yes,,,',
        '3000000000016,Old Collar,120.00,0,Dry food,no,,,'
      ].join('\r\n')
    )
  })

  it('buildProductsCsv orders by name then barcode and quotes names with commas', () => {
    createProduct(client.db, { barcode: '1', name: 'Zebra Toy', priceCents: 100, stock: 0 })
    createProduct(client.db, { barcode: '30', name: 'Apple Treat', priceCents: 100, stock: 0 })
    createProduct(client.db, { barcode: '40', name: 'Dog, "Treats"', priceCents: 100, stock: 0 })
    createProduct(client.db, { barcode: '20', name: 'Apple Treat', priceCents: 100, stock: 0 })

    const [, ...lines] = buildProductsCsv(client.db).split('\r\n')

    expect(lines).toEqual([
      '20,Apple Treat,1.00,0,,yes,,,',
      '30,Apple Treat,1.00,0,,yes,,,',
      '40,"Dog, ""Treats""",1.00,0,,yes,,,',
      '1,Zebra Toy,1.00,0,,yes,,,'
    ])
  })

  function rowCount(
    table: typeof products | typeof categories | typeof stockTransactions | typeof stockReceipts
  ): number {
    return client.db.select().from(table).all().length
  }

  function categoryNameOf(barcode: string): string | null {
    const categoryId = getProductByBarcode(client.db, barcode)?.categoryId
    return listCategories(client.db).find((category) => category.id === categoryId)?.name ?? null
  }

  describe('planProductImport', () => {
    it('rejects a header row it does not recognise', () => {
      const semicolonFile = 'Barcode;Name;Price;Stock\r\n8851234567890;Cat Food;85.00;3'
      expect(() => planProductImport(client.db, semicolonFile)).toThrow(ImportFileError)
      expect(() => planProductImport(client.db, semicolonFile)).toThrow('Barcode, Name, Price')
    })

    it('matches header names in any case, ignores unknown columns and needs only Barcode, Name, Price', () => {
      const plan = planProductImport(client.db, 'barcode,NAME,Price,Notes\r\n1,Bone,10,ignored')

      expect(plan.rows).toHaveLength(1)
      expect(plan.rows[0]).toMatchObject({ action: 'ADD', name: 'Bone', errors: [] })
      expect(plan.rows[0].write).toMatchObject({ priceCents: 1000, stock: 0, categoryName: null })
    })

    it('rejects more than 5000 data rows', () => {
      const rows = Array.from({ length: 5001 }, (_, index) => `${index + 1},Item ${index + 1},1`)
      expect(() => planProductImport(client.db, csvFile(...rows))).toThrow(ImportFileError)
      expect(() => planProductImport(client.db, csvFile(...rows.slice(0, 5000)))).not.toThrow()
    })

    it('rejects a file containing U+FFFD with a message telling to save as CSV UTF-8', () => {
      const mangled = csvFile(`1,${String.fromCharCode(0xfffd)}${String.fromCharCode(0xfffd)},10`)
      expect(() => planProductImport(client.db, mangled)).toThrow(ImportFileError)
      expect(() => planProductImport(client.db, mangled)).toThrow('CSV UTF-8')
    })

    it('rejects a file with a quote left open and says why', () => {
      const broken = csvFile('1,"Cat Food,85.00')
      expect(() => planProductImport(client.db, broken)).toThrow(ImportFileError)
      expect(() => planProductImport(client.db, broken)).toThrow(
        'Could not read the CSV file. A quoted field is never closed.'
      )
    })

    it('ignores rows where every field is empty', () => {
      const text =
        csvFile(
          '1,Bone,10,,,,,,',
          ',,,,,,,,',
          '',
          '2,Ball,20,,,,,,',
          ',,,,,,,,',
          ' , ,',
          ',,,,,,,,'
        ) + '\r\n\r\n'

      const plan = planProductImport(client.db, text)

      expect(plan.rows.map((row) => [row.line, row.action])).toEqual([
        [2, 'ADD'],
        [5, 'ADD']
      ])
    })

    it('numbers lines by CSV record so a multi-line name does not shift later rows', () => {
      const text = csvFile('1,"Line one\r\nLine two",10,,,,,,', '2,,10,,,,,,')

      const plan = planProductImport(client.db, text)

      expect(plan.rows[0]).toMatchObject({ line: 2, name: 'Line one\r\nLine two', action: 'ADD' })
      expect(plan.rows[1]).toMatchObject({ line: 3, action: 'ERROR', errors: ['Name is required'] })
    })

    it('plans a new product with stock, category and receipt details', () => {
      const plan = planProductImport(
        client.db,
        csvFile(
          '8850000000011,Chicken Jerky,59.50,5,Treats,,2027-01-31,LOT-7,40.50',
          '8850000000028,Duck Jerky,65,0,Treats,yes,,,'
        )
      )

      expect(plan.rows.map((row) => row.action)).toEqual(['ADD', 'ADD'])
      expect(plan.rows.flatMap((row) => [...row.warnings, ...row.errors])).toEqual([])
      expect(plan.newCategories).toEqual(['Treats'])
      expect(toImportPreview(plan).counts).toEqual({ add: 2, update: 0, unchanged: 0, error: 0 })
    })

    it('flags a barcode that appears twice in the file', () => {
      const plan = planProductImport(client.db, csvFile('123,Bone,10,,,,,,', '123,Ball,20,,,,,,'))

      expect(plan.rows[0].action).toBe('ADD')
      expect(plan.rows[1].action).toBe('ERROR')
      expect(plan.rows[1].errors).toEqual(['Barcode 123 is already on line 2 of this file'])
    })

    it('lists every error on a row', () => {
      const plan = planProductImport(client.db, csvFile('123,,1e3,1.5,,maybe,01/02/2569,,'))

      expect(plan.rows[0].action).toBe('ERROR')
      expect(plan.rows[0].errors).toEqual([
        'Name is required',
        'Price must be an amount like 85 or 85.50, got "1e3"',
        'Stock must be a whole number of 0 or more, got "1.5"',
        'Active must be yes or no, got "maybe"',
        'Expiry Date must be a real date written YYYY-MM-DD, got "01/02/2569"'
      ])
      expect(toImportPreview(plan).counts.error).toBe(1)
    })

    it('rejects a Lot Number longer than 50 characters on a new product with stock', () => {
      const plan = planProductImport(client.db, csvFile(`N1,Bone,10,3,,,,${'L'.repeat(51)},`))

      expect(plan.rows[0]).toMatchObject({
        action: 'ERROR',
        errors: ['Lot number must be 50 characters or fewer']
      })
    })

    it('rejects a Unit Cost that is not an amount', () => {
      const plan = planProductImport(client.db, csvFile('N2,Ball,10,3,,,,,abc'))

      expect(plan.rows[0]).toMatchObject({
        action: 'ERROR',
        errors: ['Unit Cost must be an amount like 40 or 40.50, got "abc"']
      })
    })

    it('accepts Active in any letter case', () => {
      const plan = planProductImport(
        client.db,
        csvFile('A1,Bone,10,,,YES,,,', 'A2,Ball,10,,,No,,,')
      )

      expect(plan.rows.map((row) => row.action)).toEqual(['ADD', 'ADD'])
      expect(plan.rows.map((row) => row.write)).toMatchObject([
        { isActive: true },
        { isActive: false }
      ])
    })

    it('rejects an Expiry Date with a Buddhist Era year and accepts a normal future date', () => {
      const inTwoYears = `${new Date().getFullYear() + 2}-01-31`

      const plan = planProductImport(
        client.db,
        csvFile('B1,Bone,10,3,,,2569-01-31,,', `B2,Ball,10,3,,,${inTwoYears},,`)
      )

      expect(plan.rows[0]).toMatchObject({
        action: 'ERROR',
        errors: [
          'Expiry Date year 2569 looks like a Buddhist Era year; write the year in A.D., e.g. 2026-01-31'
        ]
      })
      expect(plan.rows[1]).toMatchObject({ action: 'ADD', errors: [] })
    })

    it('leaves Active and Category of an existing product alone when those cells are blank', () => {
      const dryFood = createCategory(client.db, 'Dry food')
      const retired = createProduct(client.db, {
        barcode: 'X1',
        name: 'Old Collar',
        priceCents: 12000,
        stock: 0,
        categoryId: dryFood.id
      })
      updateProduct(client.db, retired.id, { isActive: false })

      const plan = planProductImport(client.db, csvFile('X1,Old Collar,120.00,,,,,,'))

      expect(plan.rows[0]).toMatchObject({ action: 'UNCHANGED', changes: [] })
      expect(plan.newCategories).toEqual([])
    })

    it('plans UPDATE with the changed fields and UNCHANGED when nothing differs', () => {
      const dryFood = createCategory(client.db, 'Dry food')
      createCategory(client.db, 'Wet food')
      createProduct(client.db, {
        barcode: '8851234567890',
        name: 'Cat Food 1 kg',
        priceCents: 8500,
        stock: 12,
        categoryId: dryFood.id
      })
      createProduct(client.db, {
        barcode: '2000000000017',
        name: 'Litter Sand',
        priceCents: 4500,
        stock: 0
      })

      const plan = planProductImport(
        client.db,
        csvFile(
          '8851234567890,Cat Food 2 kg,90.00,,Wet food,no,,,',
          '2000000000017,Litter Sand,45,,,,,,'
        )
      )

      expect(plan.rows[0].action).toBe('UPDATE')
      expect(plan.rows[0].changes).toEqual([
        'Name Cat Food 1 kg → Cat Food 2 kg',
        'Price 85.00 → 90.00',
        'Category Dry food → Wet food',
        'Status Active → Inactive'
      ])
      expect(plan.rows[1].action).toBe('UNCHANGED')
      expect(plan.rows[1].changes).toEqual([])
      expect(plan.newCategories).toEqual([])
      expect(toImportPreview(plan).counts).toEqual({ add: 0, update: 1, unchanged: 1, error: 0 })
    })

    it('never changes stock of an existing product and warns when the file differs', () => {
      createProduct(client.db, { barcode: 'A', name: 'Bone', priceCents: 1000, stock: 12 })
      createProduct(client.db, { barcode: 'B', name: 'Ball', priceCents: 1000, stock: 4 })
      createProduct(client.db, { barcode: 'C', name: 'Rope', priceCents: 1000, stock: 7 })

      const plan = planProductImport(
        client.db,
        csvFile('A,Bone,10,15,,,,,', 'B,Ball,10,4,,,,,', 'C,Rope,10,,,,,,')
      )

      expect(plan.rows.map((row) => row.action)).toEqual(['UNCHANGED', 'UNCHANGED', 'UNCHANGED'])
      expect(plan.rows.map((row) => row.warnings)).toEqual([
        ['Stock not changed: system has 12, file has 15'],
        [],
        []
      ])
    })

    it('warns when receipt columns are given for an existing product or zero stock', () => {
      createProduct(client.db, { barcode: 'OLD', name: 'Bone', priceCents: 1000, stock: 0 })

      const plan = planProductImport(
        client.db,
        csvFile(
          'OLD,Bone,10,,,,,L9,',
          'NEW0,Ball,10,0,,,2027-01-01,,',
          'NEW3,Rope,10,3,,,2027-01-01,,'
        )
      )

      expect(plan.rows.map((row) => row.warnings)).toEqual([
        [RECEIPT_COLUMNS_WARNING],
        [RECEIPT_COLUMNS_WARNING],
        []
      ])
    })

    it('warns when a new barcode equals an existing one without its leading zeros', () => {
      createProduct(client.db, { barcode: '00123', name: 'Bone', priceCents: 1000, stock: 0 })

      const plan = planProductImport(client.db, csvFile('123,Bone,10,,,,,,'))

      expect(plan.rows[0].action).toBe('ADD')
      expect(plan.rows[0].warnings).toEqual([
        'Barcode may have lost leading zeros: matches existing "00123"'
      ])
    })

    it('strips the apostrophe that toCsv adds before a leading = + - @', () => {
      const plan = planProductImport(
        client.db,
        csvFile(
          "'=100,'=Promo,10,,,,,,",
          "2,'-5 kg bag,10,,,,,,",
          "3,'+Plus,10,,'@Toys,,,,",
          "4,'Tis the season,10,,,,,,"
        )
      )

      expect(plan.rows.map((row) => [row.barcode, row.name])).toEqual([
        ['=100', '=Promo'],
        ['2', '-5 kg bag'],
        ['3', '+Plus'],
        ['4', "'Tis the season"]
      ])
      expect(plan.newCategories).toEqual(['@Toys'])
    })

    it('importing the file buildProductsCsv wrote changes nothing', () => {
      const dryFood = createCategory(client.db, 'Dry food')
      createProduct(client.db, {
        barcode: 'D1',
        name: 'Dog, "Treats"',
        priceCents: 12050,
        stock: 3,
        categoryId: dryFood.id
      })
      const bag = createProduct(client.db, {
        barcode: 'D2',
        name: '-5 kg bag',
        priceCents: 100,
        stock: 0
      })
      updateProduct(client.db, bag.id, { isActive: false })
      createProduct(client.db, {
        barcode: 'D3',
        name: 'อาหารแมว 1 กก.',
        priceCents: 8500,
        stock: 12,
        categoryId: dryFood.id
      })
      createProduct(client.db, {
        barcode: '00123',
        name: 'Line one\nLine two',
        priceCents: 100,
        stock: 0
      })

      const plan = planProductImport(client.db, buildProductsCsv(client.db))

      expect(plan.rows).toHaveLength(4)
      expect(plan.rows.map((row) => row.action)).toEqual([
        'UNCHANGED',
        'UNCHANGED',
        'UNCHANGED',
        'UNCHANGED'
      ])
      expect(plan.rows.flatMap((row) => [...row.changes, ...row.warnings, ...row.errors])).toEqual(
        []
      )
      expect(plan.newCategories).toEqual([])
    })
  })

  describe('applyProductImport', () => {
    it('adds new products with stock as an INITIAL receipt carrying expiry, lot and cost', () => {
      const plan = planProductImport(
        client.db,
        csvFile('8850000000011,Chicken Jerky,59.50,5,Treats,,2027-01-31,LOT-7,40.50')
      )

      expect(applyProductImport(client.db, plan)).toEqual({
        added: 1,
        updated: 0,
        categoriesCreated: 1
      })

      const product = getProductByBarcode(client.db, '8850000000011')
      expect(product).toMatchObject({
        name: 'Chicken Jerky',
        priceCents: 5950,
        stock: 5,
        isActive: true
      })
      expect(categoryNameOf('8850000000011')).toBe('Treats')
      const productId = product?.id ?? ''
      expect(
        client.db.select().from(stockReceipts).where(eq(stockReceipts.productId, productId)).all()
      ).toMatchObject([
        {
          source: 'INITIAL',
          quantity: 5,
          expiryDate: '2027-01-31',
          lotNumber: 'LOT-7',
          unitCostCents: 4050
        }
      ])
      expect(
        client.db
          .select()
          .from(stockTransactions)
          .where(eq(stockTransactions.productId, productId))
          .all()
      ).toMatchObject([{ type: 'INITIAL', quantity: 5 }])
    })

    it('updates name, price, category and status of an existing product and leaves stock and stock history alone', () => {
      const dryFood = createCategory(client.db, 'Dry food')
      createCategory(client.db, 'Wet food')
      createProduct(client.db, {
        barcode: '8851234567890',
        name: 'Cat Food 1 kg',
        priceCents: 8500,
        stock: 12,
        categoryId: dryFood.id
      })
      const transactionsBefore = rowCount(stockTransactions)
      const receiptsBefore = rowCount(stockReceipts)

      const plan = planProductImport(
        client.db,
        csvFile('8851234567890,Cat Food 2 kg,90.00,15,Wet food,no,2027-01-31,LOT-1,50')
      )
      expect(applyProductImport(client.db, plan)).toEqual({
        added: 0,
        updated: 1,
        categoriesCreated: 0
      })

      expect(getProductByBarcode(client.db, '8851234567890')).toMatchObject({
        name: 'Cat Food 2 kg',
        priceCents: 9000,
        stock: 12,
        isActive: false
      })
      expect(categoryNameOf('8851234567890')).toBe('Wet food')
      expect(rowCount(stockTransactions)).toBe(transactionsBefore)
      expect(rowCount(stockReceipts)).toBe(receiptsBefore)
    })

    it('creates each new category once and creates a new inactive product when Active is no', () => {
      const plan = planProductImport(
        client.db,
        csvFile('1,Bone,10,,Treats,no,,,', '2,Ball,20,,Treats,yes,,,')
      )

      expect(applyProductImport(client.db, plan)).toEqual({
        added: 2,
        updated: 0,
        categoriesCreated: 1
      })
      expect(listCategories(client.db).map((category) => category.name)).toEqual(['Treats'])
      expect(getProductByBarcode(client.db, '1')?.isActive).toBe(false)
      expect(getProductByBarcode(client.db, '2')?.isActive).toBe(true)
      expect(categoryNameOf('1')).toBe('Treats')
      expect(categoryNameOf('2')).toBe('Treats')
    })

    it('rolls everything back when a row fails halfway', () => {
      createProduct(client.db, { barcode: 'OLD', name: 'Old Bone', priceCents: 1000, stock: 2 })
      const plan = planProductImport(
        client.db,
        csvFile(
          '1,Bone,10,4,Treats,no,2027-01-31,L1,5',
          'OLD,Old Bone Renamed,12,,Toys,,,,',
          '3,Ball,20,6,Treats,,,,'
        )
      )
      const failingWrite = plan.rows[2].write
      if (failingWrite?.kind !== 'ADD') throw new Error('expected row 3 to be planned as ADD')
      failingWrite.priceCents = -100
      const before = [products, categories, stockTransactions, stockReceipts].map(rowCount)

      expect(() => applyProductImport(client.db, plan)).toThrow(ProductValidationError)

      expect([products, categories, stockTransactions, stockReceipts].map(rowCount)).toEqual(before)
      expect(getProductByBarcode(client.db, 'OLD')?.name).toBe('Old Bone')
    })

    it('refuses a plan that still contains error rows', () => {
      const plan = planProductImport(client.db, csvFile('1,Bone,10,,,,,,', '2,,10,,,,,,'))

      expect(() => applyProductImport(client.db, plan)).toThrow(ImportFileError)
      expect(rowCount(products)).toBe(0)
    })

    it('importing the same file twice adds nothing the second time', () => {
      const text = csvFile('1,Bone,10,4,Treats,,2027-01-31,L1,5', '2,Ball,20,0,,no,,,')
      applyProductImport(client.db, planProductImport(client.db, text))
      const before = [products, categories, stockTransactions, stockReceipts].map(rowCount)

      const second = planProductImport(client.db, text)

      expect(second.rows.map((row) => row.action)).toEqual(['UNCHANGED', 'UNCHANGED'])
      expect(second.newCategories).toEqual([])
      expect(applyProductImport(client.db, second)).toEqual({
        added: 0,
        updated: 0,
        categoriesCreated: 0
      })
      expect([products, categories, stockTransactions, stockReceipts].map(rowCount)).toEqual(before)
    })
  })
})
