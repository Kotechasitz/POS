import { create } from 'zustand'
import {
  DEFAULT_LOW_STOCK_WINDOW_DAYS,
  LOW_STOCK_WINDOWS,
  type LowStockRow
} from '../../../../shared/dashboard'
import { toUserMessage } from '../../lib/ipcError'

// Kept on this machine only (not in the database, so not in a backup).
export const LOW_STOCK_WINDOW_STORAGE_KEY = 'pos.lowStockWindowDays'

function readWarnDays(): number {
  const stored = Number(localStorage.getItem(LOW_STOCK_WINDOW_STORAGE_KEY))
  return LOW_STOCK_WINDOWS.some((days) => days === stored) ? stored : DEFAULT_LOW_STOCK_WINDOW_DAYS
}

interface LowStockState {
  rows: LowStockRow[]
  loading: boolean
  error: string | null
  warnDays: number
  // Never rejects: a failure only sets `error`, so a caller after a sale can't be broken by it.
  reload: () => Promise<void>
  setWarnDays: (days: number) => void
}

// Shared by the Low Stock card and the count on the Dashboard tab, so both show the same rows.
export const useLowStockStore = create<LowStockState>((set, get) => {
  // Only the latest reload may write its result; an earlier, slower one is dropped.
  let latestRequest = 0

  return {
    rows: [],
    loading: true,
    error: null,
    warnDays: readWarnDays(),

    reload: async () => {
      latestRequest += 1
      const request = latestRequest
      const warnDays = readWarnDays()
      set({ loading: true, warnDays })
      try {
        const rows = await window.api.dashboard.lowStock(warnDays)
        if (request === latestRequest) {
          set({ rows, error: null, loading: false })
        }
      } catch (err) {
        if (request === latestRequest) {
          set({ error: toUserMessage(err), loading: false })
        }
      }
    },

    setWarnDays: (days) => {
      localStorage.setItem(LOW_STOCK_WINDOW_STORAGE_KEY, String(days))
      void get().reload()
    }
  }
})
