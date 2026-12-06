import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { usePrintReceipt } from './usePrintReceipt'
import type { PrintResult } from '../../../../shared/receipt'

let print: ReturnType<typeof vi.fn>

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('usePrintReceipt', () => {
  beforeEach(() => {
    print = vi.fn()
    window.api = { receipt: { print } } as unknown as Window['api']
  })

  it('prints the sale and returns the result, with no error', async () => {
    print.mockResolvedValue({ status: 'PRINTED' })
    const { result } = renderHook(() => usePrintReceipt())

    let returned: PrintResult | null = null
    await act(async () => {
      returned = await result.current.print('sale-1', false)
    })

    expect(print).toHaveBeenCalledWith('sale-1', false)
    expect(returned).toEqual({ status: 'PRINTED' })
    expect(result.current.error).toBeNull()
    expect(result.current.printing).toBe(false)
  })

  it('NOT_CONFIGURED points to the Receipt tab', async () => {
    print.mockResolvedValue({ status: 'NOT_CONFIGURED' })
    const { result } = renderHook(() => usePrintReceipt())

    await act(async () => {
      await result.current.print('sale-1', false)
    })

    expect(result.current.error).toBe('Set up the shop name and address in the Receipt tab first')
  })

  it('FAILED shows the reason', async () => {
    print.mockResolvedValue({ status: 'FAILED', message: 'Printer is out of paper' })
    const { result } = renderHook(() => usePrintReceipt())

    await act(async () => {
      await result.current.print('sale-1', true)
    })

    expect(result.current.error).toBe('Could not print the receipt: Printer is out of paper')
  })

  it('CANCELLED is not an error, and clears an earlier one', async () => {
    print
      .mockResolvedValueOnce({ status: 'FAILED', message: 'Printer is out of paper' })
      .mockResolvedValueOnce({ status: 'CANCELLED' })
    const { result } = renderHook(() => usePrintReceipt())
    await act(async () => {
      await result.current.print('sale-1', false)
    })

    await act(async () => {
      await result.current.print('sale-1', false)
    })

    expect(result.current.error).toBeNull()
  })

  it('a rejected call shows the message without the IPC prefix', async () => {
    print.mockRejectedValue(
      new Error("Error invoking remote method 'receipt:print': TypeError: Invalid sale id: x")
    )
    const { result } = renderHook(() => usePrintReceipt())

    let returned: PrintResult | null = { status: 'PRINTED' }
    await act(async () => {
      returned = await result.current.print('x', false)
    })

    expect(returned).toBeNull()
    expect(result.current.error).toBe('Invalid sale id: x')
    expect(result.current.printing).toBe(false)
  })

  it('a second call while one is printing is dropped', async () => {
    const pending = deferred<PrintResult>()
    print.mockReturnValue(pending.promise)
    const { result } = renderHook(() => usePrintReceipt())

    let first: Promise<PrintResult | null> = Promise.resolve(null)
    let second: PrintResult | null = { status: 'PRINTED' }
    await act(async () => {
      // Same tick, before a re-render could disable any button.
      first = result.current.print('sale-1', false)
      second = await result.current.print('sale-1', false)
    })

    expect(print).toHaveBeenCalledTimes(1)
    expect(second).toBeNull()
    expect(result.current.printing).toBe(true)

    await act(async () => {
      pending.resolve({ status: 'PRINTED' })
      await first
    })
    expect(result.current.printing).toBe(false)
  })

  it('clearError removes the error', async () => {
    print.mockResolvedValue({ status: 'NOT_CONFIGURED' })
    const { result } = renderHook(() => usePrintReceipt())
    await act(async () => {
      await result.current.print('sale-1', false)
    })

    act(() => result.current.clearError())

    expect(result.current.error).toBeNull()
  })
})
