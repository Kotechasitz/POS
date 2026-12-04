import { ipcMain } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  createMember,
  findMemberByPhone,
  listMembers,
  updateMember
} from '../database/repositories/member-repository'
import type { MemberInput, MemberRecord } from '../../shared/member'

function assertMemberInput(input: unknown): asserts input is MemberInput {
  const candidate = input as Partial<MemberInput> | null
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    typeof candidate.phone !== 'string' ||
    typeof candidate.name !== 'string'
  ) {
    throw new Error('Invalid member input: phone and name must be strings')
  }
}

export function registerMemberHandlers(db: BetterSQLite3Database): void {
  ipcMain.handle('members:findByPhone', (_event, phone: unknown): MemberRecord | null => {
    if (typeof phone !== 'string') {
      throw new Error(`Invalid phone number: ${String(phone)}`)
    }
    return findMemberByPhone(db, phone)
  })

  ipcMain.handle('members:create', (_event, input: unknown): MemberRecord => {
    assertMemberInput(input)
    return createMember(db, input)
  })

  ipcMain.handle('members:update', (_event, id: unknown, input: unknown): MemberRecord => {
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new Error(`Invalid member id: ${String(id)}`)
    }
    assertMemberInput(input)
    return updateMember(db, id, input)
  })

  ipcMain.handle('members:list', (_event, search?: unknown): MemberRecord[] => {
    if (search !== undefined && typeof search !== 'string') {
      throw new Error(`Invalid member search: ${String(search)}`)
    }
    return listMembers(db, search)
  })
}
