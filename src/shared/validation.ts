import { NOTE_MAX_LENGTH } from './writeOffs'

// Any non-null object, arrays included; callers check the fields they read.
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

// A whole number of 0 or more.
export function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

// Only what toISOString writes, so a stored time always reads back the same.
export function isIsoTime(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false
  }
  const time = new Date(value)
  return !Number.isNaN(time.getTime()) && time.toISOString() === value
}

// Trimmed, blank as null; too long throws the caller's own error type.
export function cleanNote(
  note: string | null,
  ErrorType: new (message: string) => Error
): string | null {
  const trimmed = note === null ? '' : note.trim()
  if (trimmed.length > NOTE_MAX_LENGTH) {
    throw new ErrorType(`Note must be ${NOTE_MAX_LENGTH} characters or fewer`)
  }
  return trimmed.length === 0 ? null : trimmed
}
