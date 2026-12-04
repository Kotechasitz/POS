import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const isMock = vi.hoisted(() => ({ dev: true }))
vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({ app: { getPath: vi.fn() } }))

import { createDbClient, type DbClient } from '../client'
import { members } from '../schema'
import {
  createMember,
  findMemberByPhone,
  listMembers,
  updateMember,
  MemberNotFoundError,
  MemberPhoneTakenError,
  MemberValidationError
} from './member-repository'

describe('member repository', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    dbFile = path.join(os.tmpdir(), `pos-member-repo-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../../drizzle'))
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  describe('createMember', () => {
    it('stores the phone as digits only and the name trimmed', () => {
      const member = createMember(client.db, { phone: '081-234 5678', name: '  Somchai  ' })

      expect(member).toMatchObject({ phone: '0812345678', name: 'Somchai' })
      expect(member.createdAt).toBe(member.updatedAt)
      expect(client.db.select().from(members).all()).toEqual([member])
    })

    it('rejects a malformed phone, a blank name and a name over 100 characters, writing nothing', () => {
      expect(() => createMember(client.db, { phone: '8850999220017', name: 'A' })).toThrow(
        MemberValidationError
      )
      expect(() => createMember(client.db, { phone: '0812345678', name: '   ' })).toThrow(
        MemberValidationError
      )
      expect(() => createMember(client.db, { phone: '0812345678', name: 'x'.repeat(101) })).toThrow(
        MemberValidationError
      )
      expect(client.db.select().from(members).all()).toEqual([])
    })

    it('accepts a name of exactly 100 characters after trimming', () => {
      const member = createMember(client.db, {
        phone: '0812345678',
        name: ` ${'x'.repeat(100)} `
      })
      expect(member.name).toHaveLength(100)
    })

    it('rejects a phone that is already registered, even typed differently', () => {
      createMember(client.db, { phone: '0812345678', name: 'Somchai' })

      expect(() => createMember(client.db, { phone: '081 234 5678', name: 'Other' })).toThrow(
        MemberPhoneTakenError
      )
      expect(client.db.select().from(members).all()).toHaveLength(1)
    })
  })

  describe('findMemberByPhone', () => {
    it('finds a member however the phone is typed', () => {
      const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })

      expect(findMemberByPhone(client.db, '081-234-5678')).toEqual(member)
    })

    it('returns null for an unknown phone and for a malformed one', () => {
      createMember(client.db, { phone: '0812345678', name: 'Somchai' })

      expect(findMemberByPhone(client.db, '0899999999')).toBeNull()
      expect(findMemberByPhone(client.db, '8850999220017')).toBeNull()
      expect(findMemberByPhone(client.db, '')).toBeNull()
    })
  })

  describe('updateMember', () => {
    it('changes the phone and name, keeping the id and createdAt', () => {
      const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })

      const updated = updateMember(client.db, member.id, {
        phone: '02-123-4567',
        name: ' Somchai J. '
      })

      expect(updated).toMatchObject({
        id: member.id,
        phone: '021234567',
        name: 'Somchai J.',
        createdAt: member.createdAt
      })
      expect(client.db.select().from(members).all()).toEqual([updated])
    })

    it('throws MemberNotFoundError for an unknown id', () => {
      expect(() =>
        updateMember(client.db, 'nope', { phone: '0812345678', name: 'Somchai' })
      ).toThrow(MemberNotFoundError)
    })

    it("rejects taking another member's phone, but allows keeping its own", () => {
      createMember(client.db, { phone: '0811111111', name: 'First' })
      const second = createMember(client.db, { phone: '0822222222', name: 'Second' })

      expect(() =>
        updateMember(client.db, second.id, { phone: '0811111111', name: 'Second' })
      ).toThrow(MemberPhoneTakenError)
      expect(
        updateMember(client.db, second.id, { phone: '0822222222', name: 'Renamed' }).name
      ).toBe('Renamed')
    })

    it('rejects invalid input without changing the member', () => {
      const member = createMember(client.db, { phone: '0812345678', name: 'Somchai' })

      expect(() => updateMember(client.db, member.id, { phone: '123', name: 'X' })).toThrow(
        MemberValidationError
      )
      expect(() => updateMember(client.db, member.id, { phone: '0812345678', name: '' })).toThrow(
        MemberValidationError
      )
      expect(client.db.select().from(members).all()).toEqual([member])
    })
  })

  describe('listMembers', () => {
    it('lists every member newest first', () => {
      const a = createMember(client.db, { phone: '0811111111', name: 'Anong' })
      const b = createMember(client.db, { phone: '0822222222', name: 'Boon' })
      const c = createMember(client.db, { phone: '0833333333', name: 'Chai' })

      expect(listMembers(client.db).map((m) => m.id)).toEqual([c.id, b.id, a.id])
      expect(listMembers(client.db, '   ').map((m) => m.id)).toEqual([c.id, b.id, a.id])
    })

    it('matches on part of the name or the phone, ignoring dashes in a phone search', () => {
      const anong = createMember(client.db, { phone: '0811111111', name: 'Anong' })
      const boon = createMember(client.db, { phone: '0822222222', name: 'Boonmee' })

      expect(listMembers(client.db, 'boon').map((m) => m.id)).toEqual([boon.id])
      expect(listMembers(client.db, '081-111').map((m) => m.id)).toEqual([anong.id])
      expect(listMembers(client.db, '08').map((m) => m.id)).toEqual([boon.id, anong.id])
      expect(listMembers(client.db, 'zzz')).toEqual([])
    })

    it('treats % and _ in a search as literal characters, not wildcards', () => {
      const anong = createMember(client.db, { phone: '0811111111', name: 'Anong' })
      const promo = createMember(client.db, { phone: '0822222222', name: 'Promo 50% off' })
      const under = createMember(client.db, { phone: '0833333333', name: 'snake_case' })

      expect(listMembers(client.db, '%').map((m) => m.id)).toEqual([promo.id])
      expect(listMembers(client.db, '_').map((m) => m.id)).toEqual([under.id])
      expect(listMembers(client.db, '\\')).toEqual([])
      expect(listMembers(client.db, 'nong').map((m) => m.id)).toEqual([anong.id])
    })

    it('does not match every phone when the search has no phone characters left', () => {
      createMember(client.db, { phone: '0811111111', name: 'Anong' })
      const dash = createMember(client.db, { phone: '0822222222', name: 'Mae-Ploy' })

      expect(listMembers(client.db, '-').map((m) => m.id)).toEqual([dash.id])
      expect(listMembers(client.db, ' - ').map((m) => m.id)).toEqual([dash.id])
    })
  })
})
