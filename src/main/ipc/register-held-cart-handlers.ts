import { ipcMain } from 'electron'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  discardHeldCart,
  getHeldQuantities,
  holdCart,
  listHeldCarts,
  resumeHeldCart
} from '../database/repositories/held-cart-repository'
import type { HeldCartSummary, ResumeHeldCartResult } from '../../shared/heldCart'

function assertHeldCartId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error(`Invalid held cart id: ${String(id)}`)
  }
}

export function registerHeldCartHandlers(db: BetterSQLite3Database): void {
  ipcMain.handle('heldCarts:list', (): HeldCartSummary[] => listHeldCarts(db))

  ipcMain.handle('heldCarts:heldQuantities', (): Record<string, number> => getHeldQuantities(db))

  // holdCart checks every field of the input itself.
  ipcMain.handle('heldCarts:hold', (_event, input: unknown): HeldCartSummary => holdCart(db, input))

  ipcMain.handle('heldCarts:resume', (_event, id: unknown): ResumeHeldCartResult => {
    assertHeldCartId(id)
    return resumeHeldCart(db, id)
  })

  ipcMain.handle('heldCarts:discard', (_event, id: unknown): void => {
    assertHeldCartId(id)
    discardHeldCart(db, id)
  })
}
