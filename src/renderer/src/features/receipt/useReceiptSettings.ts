import { useCallback, useEffect, useState } from 'react'
import type { ReceiptSettings, ReceiptSettingsInput } from '../../../../shared/receipt'
import { toUserMessage } from '../../lib/ipcError'

export interface UseReceiptSettingsResult {
  settings: ReceiptSettings | null
  logoDataUri: string | null
  printers: string[]
  loading: boolean
  error: string | null
  printersError: string | null
  save: (input: ReceiptSettingsInput) => Promise<ReceiptSettings>
  // Resolves false when the owner cancelled the file dialog.
  chooseLogo: () => Promise<boolean>
  removeLogo: () => Promise<void>
}

export function useReceiptSettings(): UseReceiptSettingsResult {
  const [settings, setSettings] = useState<ReceiptSettings | null>(null)
  const [logoDataUri, setLogoDataUri] = useState<string | null>(null)
  const [printers, setPrinters] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [printersError, setPrintersError] = useState<string | null>(null)

  useEffect(() => {
    let ignore = false
    // A printer-list failure must not block editing the settings.
    void Promise.allSettled([
      window.api.receipt.getSettings(),
      window.api.receipt.listPrinters()
    ]).then(([settingsResult, printersResult]) => {
      if (ignore) {
        return
      }
      if (settingsResult.status === 'fulfilled') {
        setSettings(settingsResult.value.settings)
        setLogoDataUri(settingsResult.value.logoDataUri)
      } else {
        setError(toUserMessage(settingsResult.reason))
      }
      if (printersResult.status === 'fulfilled') {
        setPrinters(printersResult.value)
      } else {
        setPrintersError(toUserMessage(printersResult.reason))
      }
      setLoading(false)
    })
    return () => {
      ignore = true
    }
  }, [])

  const save = useCallback(async (input: ReceiptSettingsInput): Promise<ReceiptSettings> => {
    const stored = await window.api.receipt.saveSettings(input)
    setSettings(stored)
    return stored
  }, [])

  const chooseLogo = useCallback(async (): Promise<boolean> => {
    const result = await window.api.receipt.chooseLogo()
    if (result === null) {
      return false
    }
    setSettings(result.settings)
    setLogoDataUri(result.logoDataUri)
    return true
  }, [])

  const removeLogo = useCallback(async (): Promise<void> => {
    const stored = await window.api.receipt.removeLogo()
    setSettings(stored)
    setLogoDataUri(null)
  }, [])

  return {
    settings,
    logoDataUri,
    printers,
    loading,
    error,
    printersError,
    save,
    chooseLogo,
    removeLogo
  }
}
