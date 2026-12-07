import type { ReceiptDetailsInput } from '../../../../shared/receiving'
import { Money, TWO_DECIMAL_AMOUNT_PATTERN } from '../../../../shared/money'

// What the three ReceiptDetailsFields inputs hold, as typed.
export interface ReceiptDetailsText {
  expiryDate: string
  lotNumber: string
  unitCost: string
}

export const EMPTY_RECEIPT_TEXT: ReceiptDetailsText = {
  expiryDate: '',
  lotNumber: '',
  unitCost: ''
}

export function toReceiptDetailsText(details: ReceiptDetailsInput): ReceiptDetailsText {
  return {
    expiryDate: details.expiryDate ?? '',
    lotNumber: details.lotNumber ?? '',
    unitCost:
      details.unitCostCents === null
        ? ''
        : Money.fromCents(details.unitCostCents).toBaht().toFixed(2)
  }
}

// Blank fields become null. Returns null when Unit cost is not a 0+ amount with at most
// 2 decimals (Money.parseBaht alone would round 12.345 instead of rejecting it).
export function parseReceiptDetails(text: ReceiptDetailsText): ReceiptDetailsInput | null {
  const unitCost = text.unitCost.trim()
  if (unitCost !== '' && !TWO_DECIMAL_AMOUNT_PATTERN.test(unitCost)) {
    return null
  }
  return {
    expiryDate: text.expiryDate || null,
    lotNumber: text.lotNumber.trim() || null,
    unitCostCents: unitCost === '' ? null : (Money.parseBaht(unitCost)?.cents ?? null)
  }
}
