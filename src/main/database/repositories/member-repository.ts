import { randomUUID } from 'node:crypto'
import { desc, eq, or, sql, type Column, type SQL } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { members } from '../schema'
import { normalizePhone, type MemberInput, type MemberRecord } from '../../../shared/member'
import { isUniqueConstraintError } from '../db-errors'

export const MEMBER_NAME_MAX_LENGTH = 100

export class MemberValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MemberValidationError'
  }
}

export class MemberPhoneTakenError extends Error {
  constructor(phone: string) {
    super(`A member with phone number ${phone} already exists`)
    this.name = 'MemberPhoneTakenError'
  }
}

export class MemberNotFoundError extends Error {
  constructor(id: string) {
    super(`No member found with id "${id}"`)
    this.name = 'MemberNotFoundError'
  }
}

function validateInput(input: MemberInput): MemberInput {
  const phone = normalizePhone(input.phone)
  if (!phone) {
    throw new MemberValidationError(
      'Phone number must be 9 or 10 digits and start with 0 (spaces and dashes are ignored)'
    )
  }
  const name = input.name.trim()
  if (name.length === 0) {
    throw new MemberValidationError('Member name is required')
  }
  if (name.length > MEMBER_NAME_MAX_LENGTH) {
    throw new MemberValidationError(
      `Member name must be at most ${MEMBER_NAME_MAX_LENGTH} characters`
    )
  }
  return { phone, name }
}

// A malformed phone can't belong to anyone, so it is "not found" rather than an error.
export function findMemberByPhone(db: BetterSQLite3Database, phone: string): MemberRecord | null {
  const normalized = normalizePhone(phone)
  if (!normalized) {
    return null
  }
  return db.select().from(members).where(eq(members.phone, normalized)).get() ?? null
}

export function createMember(db: BetterSQLite3Database, input: MemberInput): MemberRecord {
  const { phone, name } = validateInput(input)
  const now = new Date().toISOString()
  const record: MemberRecord = { id: randomUUID(), phone, name, createdAt: now, updatedAt: now }
  try {
    db.insert(members).values(record).run()
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new MemberPhoneTakenError(phone)
    }
    throw err
  }
  return record
}

export function updateMember(
  db: BetterSQLite3Database,
  id: string,
  input: MemberInput
): MemberRecord {
  const existing = db.select().from(members).where(eq(members.id, id)).get()
  if (!existing) {
    throw new MemberNotFoundError(id)
  }
  const { phone, name } = validateInput(input)
  const updatedAt = new Date().toISOString()
  try {
    db.update(members).set({ phone, name, updatedAt }).where(eq(members.id, id)).run()
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new MemberPhoneTakenError(phone)
    }
    throw err
  }
  return { ...existing, phone, name, updatedAt }
}

// Newest first. Phones are stored as digits only, so the phone side ignores spaces and dashes
// in the search ("081-234" finds 0812345678).
// "%" and "_" in the search are literal characters, not LIKE wildcards.
function contains(column: Column, text: string): SQL {
  return sql`${column} LIKE ${`%${text.replace(/[\\%_]/g, '\\$&')}%`} ESCAPE '\\'`
}

export function listMembers(db: BetterSQLite3Database, search?: string): MemberRecord[] {
  const trimmed = search?.trim() ?? ''
  const digits = trimmed.replace(/[\s-]/g, '')
  return db
    .select()
    .from(members)
    .where(
      trimmed.length === 0
        ? undefined
        : or(
            contains(members.name, trimmed),
            digits.length === 0 ? undefined : contains(members.phone, digits)
          )
    )
    .orderBy(desc(members.createdAt), desc(sql`rowid`))
    .all()
}
