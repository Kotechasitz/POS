import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const isMock = vi.hoisted(() => ({ dev: true }))

vi.mock('@electron-toolkit/utils', () => ({ is: isMock }))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    }
  },
  app: { getPath: vi.fn() }
}))

import { registerMemberHandlers } from './register-member-handlers'
import { createDbClient, type DbClient } from '../database/client'
import {
  MemberPhoneTakenError,
  MemberValidationError
} from '../database/repositories/member-repository'
import type { MemberRecord } from '../../shared/member'

describe('registerMemberHandlers', () => {
  let dbFile: string
  let client: DbClient

  beforeEach(() => {
    handlers.clear()
    dbFile = path.join(os.tmpdir(), `pos-ipc-members-${Date.now()}-${Math.random()}.db`)
    client = createDbClient(dbFile, path.resolve(__dirname, '../../../drizzle'))
    registerMemberHandlers(client.db)
  })

  afterEach(() => {
    client.sqlite.close()
    if (fs.existsSync(dbFile)) fs.rmSync(dbFile)
  })

  it('registers every members channel', () => {
    expect([...handlers.keys()].sort()).toEqual([
      'members:create',
      'members:findByPhone',
      'members:list',
      'members:update'
    ])
  })

  it('members:create registers a member that members:findByPhone and members:list return', () => {
    const created = handlers.get('members:create')!(
      {},
      { phone: '081-234-5678', name: ' Somchai ' }
    ) as MemberRecord

    expect(created).toMatchObject({ phone: '0812345678', name: 'Somchai' })
    expect(handlers.get('members:findByPhone')!({}, '0812345678')).toEqual(created)
    expect(handlers.get('members:findByPhone')!({}, '0899999999')).toBeNull()
    expect(handlers.get('members:list')!({})).toEqual([created])
    expect(handlers.get('members:list')!({}, 'som')).toEqual([created])
  })

  it('members:update changes a member', () => {
    const created = handlers.get('members:create')!(
      {},
      { phone: '0812345678', name: 'Somchai' }
    ) as MemberRecord

    const updated = handlers.get('members:update')!({}, created.id, {
      phone: '0899999999',
      name: 'Somchai J.'
    }) as MemberRecord

    expect(updated).toMatchObject({ id: created.id, phone: '0899999999', name: 'Somchai J.' })
  })

  it('propagates repository errors', () => {
    const createHandler = handlers.get('members:create')!
    createHandler({}, { phone: '0812345678', name: 'Somchai' })

    expect(() => createHandler({}, { phone: '0812345678', name: 'Other' })).toThrow(
      MemberPhoneTakenError
    )
    expect(() => createHandler({}, { phone: '12345', name: 'Other' })).toThrow(
      MemberValidationError
    )
  })

  it('rejects arguments of the wrong type', () => {
    const findHandler = handlers.get('members:findByPhone')!
    const createHandler = handlers.get('members:create')!
    const updateHandler = handlers.get('members:update')!
    const listHandler = handlers.get('members:list')!
    const validInput = { phone: '0812345678', name: 'Somchai' }

    for (const invalid of [undefined, null, 812345678, {}]) {
      expect(() => findHandler({}, invalid)).toThrow('Invalid phone number')
    }
    for (const invalid of [
      undefined,
      null,
      'x',
      { phone: '0812345678' },
      { phone: 1, name: 'A' }
    ]) {
      expect(() => createHandler({}, invalid)).toThrow('Invalid member input')
      expect(() => updateHandler({}, 'some-id', invalid)).toThrow('Invalid member input')
    }
    for (const invalid of [undefined, null, 5, '', '   ']) {
      expect(() => updateHandler({}, invalid, validInput)).toThrow('Invalid member id')
    }
    for (const invalid of [null, 5, {}]) {
      expect(() => listHandler({}, invalid)).toThrow('Invalid member search')
    }
  })
})
