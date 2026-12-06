import { useCallback, useRef, useState } from 'react'
import type { PrintResult } from '../../../../shared/receipt'
import { toUserMessage } from '../../lib/ipcError'

export interface UsePrintReceiptResult {
  printing: boolean
  error: string | null
  // Resolves null when the call was dropped (already printing) or rejected.
  print: (saleId: string, copy: boolean) => Promise<PrintResult | null>
  clearError: () => void
}

export function usePrintReceipt(): UsePrintReceiptResult {
  const [printing, setPrinting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Blocks a second print in the same tick (a scanner's Enter on a still-focused
  // button); the state only disables the button after the next render.
  const printingRef = useRef(false)

  const print = useCallback(async (saleId: string, copy: boolean): Promise<PrintResult | null> => {
    if (printingRef.current) {
      return null
    }
    printingRef.current = true
    setPrinting(true)
    setError(null)
    try {
      const result = await window.api.receipt.print(saleId, copy)
      if (result.status === 'NOT_CONFIGURED') {
        setError('Set up the shop name and address in the Receipt tab first')
      } else if (result.status === 'FAILED') {
        setError(`Could not print the receipt: ${result.message}`)
      }
      return result
    } catch (err) {
      setError(toUserMessage(err))
      return null
    } finally {
      printingRef.current = false
      setPrinting(false)
    }
  }, [])

  const clearError = useCallback(() => {
    setError(null)
  }, [])

  return { printing, error, print, clearError }
}
