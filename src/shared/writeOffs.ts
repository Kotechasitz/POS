// Shared by write-off and stock count notes, in main and on screen.
export const NOTE_MAX_LENGTH = 200

export const WRITE_OFF_REASONS = ['DAMAGED', 'EXPIRED', 'OTHER'] as const

export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number]

export interface WriteOffInput {
  productId: string
  // null = not tied to a lot.
  receiptId: string | null
  quantity: number
  reason: WriteOffReason
  note: string | null
}

export interface WriteOffRecord {
  id: string
  productId: string
  receiptId: string | null
  quantity: number
  reason: WriteOffReason
  note: string | null
  createdAt: string
}

// A lot that can be written off: a receipt with stock left, soonest expiry first (no expiry last),
// then oldest received first.
export interface WriteOffLot {
  receiptId: string
  lotNumber: string | null
  expiryDate: string | null
  receivedAt: string
  remaining: number
  unitCostCents: number | null
}

// Everything the Write off window needs, in one call.
export interface WriteOffOptions {
  productName: string
  stock: number
  lots: WriteOffLot[]
}
