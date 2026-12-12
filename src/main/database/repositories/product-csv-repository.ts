import { asc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { categories, products } from '../schema'
import { CsvParseError, parseCsv, toCsv } from '../../csv'
import { Money, TWO_DECIMAL_AMOUNT_PATTERN } from '../../../shared/money'
import type { ProductRecord } from '../../../shared/product'
import {
  MAX_IMPORT_ROWS,
  PRODUCT_CSV_HEADERS,
  type ImportPreviewBody,
  type ImportRowAction,
  type ImportRowPreview
} from '../../../shared/productCsv'
import type { ReceiptDetailsInput } from '../../../shared/receiving'
import { createProduct, searchProducts, updateProduct } from './product-repository'
import { createCategory, listCategories } from './category-repository'
import {
  EMPTY_RECEIPT_DETAILS,
  ReceivingValidationError,
  dayNumber,
  validateReceiptDetails
} from './receiving-repository'

export class ImportFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportFileError'
  }
}

export type PlannedWrite =
  | {
      kind: 'ADD'
      barcode: string
      name: string
      priceCents: number
      stock: number
      categoryName: string | null
      isActive: boolean
      receipt: ReceiptDetailsInput
    }
  | {
      kind: 'UPDATE'
      productId: string
      name?: string
      priceCents?: number
      categoryName?: string
      isActive?: boolean
    }

export interface PlannedRow extends ImportRowPreview {
  write: PlannedWrite | null
}

export interface ProductImportPlan {
  rows: PlannedRow[]
  newCategories: string[]
}

type Column = (typeof PRODUCT_CSV_HEADERS)[number]

const REQUIRED_COLUMNS: readonly Column[] = ['Barcode', 'Name', 'Price']
const ACTIVE_VALUES = new Map([
  ['yes', true],
  ['no', false]
])
const RECEIPT_COLUMNS_WARNING =
  'Expiry Date, Lot Number and Unit Cost are only used for new products with stock'

function formatBaht(cents: number): string {
  return Money.fromCents(cents).toBaht().toFixed(2)
}

export function buildProductsCsv(db: BetterSQLite3Database): string {
  const rows = db
    .select({
      barcode: products.barcode,
      name: products.name,
      priceCents: products.priceCents,
      stock: products.stock,
      category: categories.name,
      isActive: products.isActive
    })
    .from(products)
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .orderBy(asc(products.name), asc(products.barcode))
    .all()

  return toCsv(
    [...PRODUCT_CSV_HEADERS],
    rows.map((product) => [
      product.barcode,
      product.name,
      formatBaht(product.priceCents),
      String(product.stock),
      product.category ?? '',
      product.isActive ? 'yes' : 'no',
      '',
      '',
      ''
    ])
  )
}

function readRecords(csvText: string): string[][] {
  if (csvText.includes('\uFFFD')) {
    throw new ImportFileError(
      'The file is not saved as UTF-8, so its Thai text cannot be read. In Excel, save it as "CSV UTF-8 (Comma delimited)" and import it again.'
    )
  }
  try {
    return parseCsv(csvText)
  } catch (err) {
    if (err instanceof CsvParseError) {
      throw new ImportFileError(`Could not read the CSV file. ${err.message}.`)
    }
    throw err
  }
}

function columnIndexes(header: string[]): Map<Column, number> {
  const names = header.map((cell) => cell.trim().toLowerCase())
  const indexes = new Map<Column, number>()
  for (const column of PRODUCT_CSV_HEADERS) {
    const index = names.indexOf(column.toLowerCase())
    if (index !== -1) {
      indexes.set(column, index)
    }
  }
  if (REQUIRED_COLUMNS.some((column) => !indexes.has(column))) {
    const optional = PRODUCT_CSV_HEADERS.filter((column) => !REQUIRED_COLUMNS.includes(column))
    throw new ImportFileError(
      `The first row must name the columns ${REQUIRED_COLUMNS.join(', ')}, separated by commas (${optional.join(', ')} are optional).`
    )
  }
  return indexes
}

// toCsv puts an apostrophe before a leading = + - @ so spreadsheets don't run it as a formula.
function withoutFormulaGuard(value: string): string {
  return /^'[=+\-@]/.test(value) ? value.slice(1) : value
}

function parseAmountCents(text: string): number | null {
  return TWO_DECIMAL_AMOUNT_PATTERN.test(text) ? Money.fromBaht(Number(text)).cents : null
}

function parseStock(text: string): number | null {
  if (text === '') {
    return 0
  }
  return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null
}

function statusLabel(isActive: boolean): string {
  return isActive ? 'Active' : 'Inactive'
}

interface PlanContext {
  productsByBarcode: Map<string, ProductRecord>
  zeroPaddedBarcodes: Map<string, string>
  categoryNameById: Map<string, string>
  firstLineByBarcode: Map<string, number>
  currentYear: number
}

// Thai spreadsheets often write the Buddhist Era year, 543 years ahead of A.D.
const BUDDHIST_ERA_OFFSET = 543
const MAX_EXPIRY_YEARS_AHEAD = 50

function planRow(context: PlanContext, line: number, cell: (column: Column) => string): PlannedRow {
  const barcode = cell('Barcode')
  const name = cell('Name')
  const priceText = cell('Price')
  const stockText = cell('Stock')
  const categoryName = cell('Category')
  const activeText = cell('Active').toLowerCase()
  const expiryDate = cell('Expiry Date')
  const lotNumber = cell('Lot Number')
  const unitCostText = cell('Unit Cost')
  const errors: string[] = []
  const warnings: string[] = []

  if (barcode === '') {
    errors.push('Barcode is required')
  } else {
    const firstLine = context.firstLineByBarcode.get(barcode)
    if (firstLine === undefined) {
      context.firstLineByBarcode.set(barcode, line)
    } else {
      errors.push(`Barcode ${barcode} is already on line ${firstLine} of this file`)
    }
  }
  if (name === '') {
    errors.push('Name is required')
  }
  const priceCents = parseAmountCents(priceText)
  if (priceText === '') {
    errors.push('Price is required')
  } else if (priceCents === null) {
    errors.push(`Price must be an amount like 85 or 85.50, got "${priceText}"`)
  }
  const stock = parseStock(stockText)
  if (stock === null) {
    errors.push(`Stock must be a whole number of 0 or more, got "${stockText}"`)
  }
  const isActive = ACTIVE_VALUES.get(activeText) ?? null
  if (activeText !== '' && isActive === null) {
    errors.push(`Active must be yes or no, got "${cell('Active')}"`)
  }
  if (expiryDate !== '' && dayNumber(expiryDate) === null) {
    errors.push(`Expiry Date must be a real date written YYYY-MM-DD, got "${expiryDate}"`)
  } else if (expiryDate !== '') {
    const year = Number(expiryDate.slice(0, 4))
    if (year > context.currentYear + MAX_EXPIRY_YEARS_AHEAD) {
      errors.push(
        `Expiry Date year ${year} looks like a Buddhist Era year; write the year in A.D., e.g. ${year - BUDDHIST_ERA_OFFSET}${expiryDate.slice(4)}`
      )
    }
  }
  const unitCostCents = parseAmountCents(unitCostText)
  if (unitCostText !== '' && unitCostCents === null) {
    errors.push(`Unit Cost must be an amount like 40 or 40.50, got "${unitCostText}"`)
  }

  const existing = context.productsByBarcode.get(barcode)
  const takesReceipt = existing === undefined && stock !== null && stock > 0
  if ((expiryDate || lotNumber || unitCostText) && stock !== null && !takesReceipt) {
    warnings.push(RECEIPT_COLUMNS_WARNING)
  }
  if (existing && stockText !== '' && stock !== null && stock !== existing.stock) {
    warnings.push(`Stock not changed: system has ${existing.stock}, file has ${stock}`)
  }
  if (!existing && barcode !== '') {
    const padded = context.zeroPaddedBarcodes.get(barcode.replace(/^0+/, ''))
    if (padded !== undefined && padded.length > barcode.length) {
      warnings.push(`Barcode may have lost leading zeros: matches existing "${padded}"`)
    }
  }

  let receipt = EMPTY_RECEIPT_DETAILS
  if (takesReceipt && errors.length === 0) {
    try {
      receipt = validateReceiptDetails({
        expiryDate: expiryDate || null,
        lotNumber: lotNumber || null,
        unitCostCents
      })
    } catch (err) {
      if (!(err instanceof ReceivingValidationError)) throw err
      errors.push(err.message)
    }
  }

  const row = { line, barcode, name, changes: [], warnings, errors }
  if (errors.length > 0 || priceCents === null || stock === null) {
    return { ...row, action: 'ERROR', write: null }
  }
  if (!existing) {
    return {
      ...row,
      action: 'ADD',
      write: {
        kind: 'ADD',
        barcode,
        name,
        priceCents,
        stock,
        categoryName: categoryName || null,
        isActive: isActive ?? true,
        receipt
      }
    }
  }

  const update: PlannedWrite = { kind: 'UPDATE', productId: existing.id }
  const changes: string[] = []
  if (name !== existing.name) {
    update.name = name
    changes.push(`Name ${existing.name} → ${name}`)
  }
  if (priceCents !== existing.priceCents) {
    update.priceCents = priceCents
    changes.push(`Price ${formatBaht(existing.priceCents)} → ${formatBaht(priceCents)}`)
  }
  const currentCategory =
    existing.categoryId === null
      ? null
      : (context.categoryNameById.get(existing.categoryId) ?? null)
  if (categoryName !== '' && categoryName !== currentCategory) {
    update.categoryName = categoryName
    changes.push(`Category ${currentCategory ?? '(none)'} → ${categoryName}`)
  }
  if (isActive !== null && isActive !== existing.isActive) {
    update.isActive = isActive
    changes.push(`Status ${statusLabel(existing.isActive)} → ${statusLabel(isActive)}`)
  }
  return changes.length > 0
    ? { ...row, action: 'UPDATE', changes, write: update }
    : { ...row, action: 'UNCHANGED', write: null }
}

export function planProductImport(db: BetterSQLite3Database, csvText: string): ProductImportPlan {
  const [header = [], ...records] = readRecords(csvText)
  const columns = columnIndexes(header)
  const dataRows = records
    .map((cells, index) => ({ cells, line: index + 2 }))
    .filter(({ cells }) => !cells.every((cell) => cell.trim() === ''))
  if (dataRows.length > MAX_IMPORT_ROWS) {
    throw new ImportFileError(
      `The file has ${dataRows.length} product rows; one import can take at most ${MAX_IMPORT_ROWS}.`
    )
  }

  const existingProducts = searchProducts(db)
  const existingCategories = listCategories(db)
  const zeroPaddedBarcodes = new Map<string, string>()
  for (const product of existingProducts) {
    const withoutZeros = product.barcode.replace(/^0+/, '')
    if (withoutZeros !== product.barcode && !zeroPaddedBarcodes.has(withoutZeros)) {
      zeroPaddedBarcodes.set(withoutZeros, product.barcode)
    }
  }
  const context: PlanContext = {
    productsByBarcode: new Map(existingProducts.map((product) => [product.barcode, product])),
    zeroPaddedBarcodes,
    categoryNameById: new Map(existingCategories.map((category) => [category.id, category.name])),
    firstLineByBarcode: new Map(),
    currentYear: new Date().getFullYear()
  }

  const rows = dataRows.map(({ cells, line }) =>
    planRow(context, line, (column) => {
      const index = columns.get(column)
      return index === undefined ? '' : withoutFormulaGuard((cells[index] ?? '').trim())
    })
  )

  const knownCategories = new Set(existingCategories.map((category) => category.name))
  const newCategories = new Set<string>()
  for (const { write } of rows) {
    const categoryName = write?.categoryName
    if (categoryName && !knownCategories.has(categoryName)) {
      newCategories.add(categoryName)
    }
  }
  return { rows, newCategories: [...newCategories] }
}

export function toImportPreview(plan: ProductImportPlan): ImportPreviewBody {
  const rows = plan.rows.map(
    ({ line, barcode, name, action, changes, warnings, errors }): ImportRowPreview => ({
      line,
      barcode,
      name,
      action,
      changes,
      warnings,
      errors
    })
  )
  const countOf = (action: ImportRowAction): number =>
    rows.filter((row) => row.action === action).length
  return {
    rows,
    counts: {
      add: countOf('ADD'),
      update: countOf('UPDATE'),
      unchanged: countOf('UNCHANGED'),
      error: countOf('ERROR')
    },
    newCategories: [...plan.newCategories]
  }
}

export function applyProductImport(
  db: BetterSQLite3Database,
  plan: ProductImportPlan
): { added: number; updated: number; categoriesCreated: number } {
  if (plan.rows.some((row) => row.action === 'ERROR')) {
    throw new ImportFileError('The import still has rows with errors; fix the file and try again.')
  }
  return db.transaction((tx) => {
    // The product and category functions open their own transactions; on tx they become savepoints.
    const txDb = tx as unknown as BetterSQLite3Database
    const categoryIds = new Map(
      listCategories(txDb).map((category) => [category.name, category.id])
    )
    for (const name of plan.newCategories) {
      categoryIds.set(name, createCategory(txDb, name).id)
    }
    const categoryIdOf = (name: string): string => {
      const id = categoryIds.get(name)
      if (id === undefined) {
        throw new ImportFileError(`Category "${name}" is not part of this import`)
      }
      return id
    }

    let added = 0
    let updated = 0
    for (const { write } of plan.rows) {
      if (write?.kind === 'ADD') {
        const product = createProduct(txDb, {
          barcode: write.barcode,
          name: write.name,
          priceCents: write.priceCents,
          stock: write.stock,
          categoryId: write.categoryName === null ? null : categoryIdOf(write.categoryName),
          receipt: write.receipt
        })
        if (!write.isActive) {
          updateProduct(txDb, product.id, { isActive: false })
        }
        added++
      } else if (write?.kind === 'UPDATE') {
        updateProduct(txDb, write.productId, {
          name: write.name,
          priceCents: write.priceCents,
          isActive: write.isActive,
          categoryId:
            write.categoryName === undefined ? undefined : categoryIdOf(write.categoryName)
        })
        updated++
      }
    }
    return { added, updated, categoriesCreated: plan.newCategories.length }
  })
}
