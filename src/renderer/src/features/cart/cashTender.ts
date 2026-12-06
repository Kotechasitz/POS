import { Money } from '../../../../shared/money'

// ฿10,000: more change than this almost always means a barcode was scanned
// into the cash field, not that the customer handed over that much.
export const MAX_CHANGE_CENTS = 1_000_000

export type CashTender =
  | { status: 'short' }
  | { status: 'invalid' }
  | { status: 'suspicious' }
  | { status: 'ok'; receivedCents: number; changeCents: number }

export function evaluateCash(totalCents: number, input: string): CashTender {
  const trimmed = input.trim()
  if (trimmed.length === 0) {
    return { status: 'short' }
  }
  // Cash is never typed with a leading zero; a scanned EAN-8 like 00001234 is.
  if (/^0\d/.test(trimmed)) {
    return { status: 'suspicious' }
  }
  if (!/^\d+(\.\d{0,2})?$/.test(trimmed)) {
    return { status: 'invalid' }
  }
  const received = Money.parseBaht(trimmed)
  if (!received || !Number.isSafeInteger(received.cents)) {
    return { status: 'suspicious' }
  }
  if (received.cents < totalCents) {
    return { status: 'short' }
  }
  const change = received.subtract(Money.fromCents(totalCents))
  if (change.cents > MAX_CHANGE_CENTS) {
    return { status: 'suspicious' }
  }
  return { status: 'ok', receivedCents: received.cents, changeCents: change.cents }
}
