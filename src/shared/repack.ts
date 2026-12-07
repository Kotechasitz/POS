import type { ProductRecord } from './product'

export interface RepackLink {
  bulkProductId: string
  unitProductId: string
  unitsPerBulk: number
  updatedAt: string
}

export interface RepackInput {
  bulkProductId: string
  unitProductId: string
  unitsPerBulk: number
  bulkQuantity: number
  unitQuantity: number
}

export interface RepackResult {
  bulk: ProductRecord
  unit: ProductRecord
}
