export const PRODUCT_CSV_HEADERS = [
  'Barcode',
  'Name',
  'Price',
  'Stock',
  'Category',
  'Active',
  'Expiry Date',
  'Lot Number',
  'Unit Cost'
] as const

export const MAX_IMPORT_ROWS = 5000
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024

export type ImportRowAction = 'ADD' | 'UPDATE' | 'UNCHANGED' | 'ERROR'

export interface ImportRowPreview {
  line: number
  barcode: string
  name: string
  action: ImportRowAction
  changes: string[]
  warnings: string[]
  errors: string[]
}

export interface ImportPreviewBody {
  rows: ImportRowPreview[]
  counts: { add: number; update: number; unchanged: number; error: number }
  newCategories: string[]
}

export interface ImportPreview extends ImportPreviewBody {
  importId: string
}

export type ExportProductsResult = { status: 'CANCELLED' } | { status: 'SAVED'; count: number }

export type ImportChooseResult =
  | { status: 'CANCELLED' }
  | { status: 'REJECTED'; message: string }
  | { status: 'PREVIEW'; preview: ImportPreview }

export type ImportConfirmResult =
  | { status: 'IMPORTED'; added: number; updated: number; categoriesCreated: number }
  | { status: 'CHANGED'; preview: ImportPreview }
