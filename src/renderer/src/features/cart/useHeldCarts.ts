import { useCallback, useEffect, useState } from 'react'
import type {
  HeldCartChange,
  HeldCartSummary,
  HoldCartInput,
  ResumeHeldCartResult
} from '../../../../shared/heldCart'
import { Money } from '../../../../shared/money'
import { toUserMessage } from '../../lib/ipcError'

export interface UseHeldCartsResult {
  heldCarts: HeldCartSummary[]
  loadError: string | null
  reload: () => Promise<void>
  hold: (input: HoldCartInput) => Promise<void>
  resume: (id: string) => Promise<ResumeHeldCartResult>
  discard: (id: string) => Promise<void>
}

type LoadResult = { ok: true; list: HeldCartSummary[] } | { ok: false; error: string }

async function fetchHeldCarts(): Promise<LoadResult> {
  try {
    return { ok: true, list: await window.api.heldCarts.list() }
  } catch (err) {
    return { ok: false, error: toUserMessage(err) }
  }
}

// hold/resume/discard update the list from their own result instead of
// listing again: a list call can fail after the write already succeeded.
export function useHeldCarts(): UseHeldCartsResult {
  const [heldCarts, setHeldCarts] = useState<HeldCartSummary[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)

  const applyLoad = useCallback((result: LoadResult): void => {
    if (result.ok) {
      setHeldCarts(result.list)
      setLoadError(null)
    } else {
      setLoadError(result.error)
    }
  }, [])

  useEffect(() => {
    let ignore = false
    void fetchHeldCarts().then((result) => {
      if (!ignore) {
        applyLoad(result)
      }
    })
    return () => {
      ignore = true
    }
  }, [applyLoad])

  const reload = useCallback(async (): Promise<void> => {
    applyLoad(await fetchHeldCarts())
  }, [applyLoad])

  const hold = useCallback(async (input: HoldCartInput): Promise<void> => {
    const created = await window.api.heldCarts.hold(input)
    setHeldCarts((current) => [...current, created])
  }, [])

  const resume = useCallback(async (id: string): Promise<ResumeHeldCartResult> => {
    const result = await window.api.heldCarts.resume(id)
    if (result.status === 'RESUMED') {
      setHeldCarts((current) => current.filter((held) => held.id !== id))
    }
    return result
  }, [])

  const discard = useCallback(async (id: string): Promise<void> => {
    await window.api.heldCarts.discard(id)
    setHeldCarts((current) => current.filter((held) => held.id !== id))
  }, [])

  return { heldCarts, loadError, reload, hold, resume, discard }
}

export function describeHeldCartChange(change: HeldCartChange): string {
  switch (change.type) {
    case 'REMOVED':
      if (change.reason === 'MISSING') {
        return 'A product removed — it no longer exists'
      }
      return change.reason === 'INACTIVE'
        ? `${change.productName} removed — no longer for sale`
        : `${change.productName} removed — out of stock`
    case 'REDUCED':
      return `${change.productName} quantity reduced from ${change.from} to ${change.to}`
    case 'REPRICED':
      return `${change.productName} price changed from ${Money.fromCents(change.fromCents).format()} to ${Money.fromCents(change.toCents).format()}`
  }
}
