import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useReceiptSettings } from './useReceiptSettings'
import type { ReceiptSettings, ReceiptSettingsInput } from '../../../../shared/receipt'

const saved: ReceiptSettings = {
  shopName: 'Happy Paws',
  address: '1 Main Road',
  phone: '02-123-4567',
  taxId: '1234567890123',
  footer: 'Thank you',
  paperWidthMm: 58,
  printerName: 'XP-58',
  logoFilename: null
}

const savedInput: ReceiptSettingsInput = {
  shopName: saved.shopName,
  address: saved.address,
  phone: saved.phone,
  taxId: saved.taxId,
  footer: saved.footer,
  paperWidthMm: saved.paperWidthMm,
  printerName: saved.printerName
}

type ReceiptApi = { [K in keyof Window['api']['receipt']]: ReturnType<typeof vi.fn> }

function mockApi(): ReceiptApi {
  const receipt: ReceiptApi = {
    getSettings: vi.fn().mockResolvedValue({ settings: saved, logoDataUri: null }),
    saveSettings: vi.fn(),
    chooseLogo: vi.fn(),
    removeLogo: vi.fn(),
    listPrinters: vi.fn().mockResolvedValue(['XP-58', 'EPSON TM-T82']),
    print: vi.fn(),
    printTest: vi.fn(),
    saveTestPdf: vi.fn()
  }
  window.api = { receipt } as unknown as Window['api']
  return receipt
}

async function renderLoaded(): Promise<
  ReturnType<typeof renderHook<ReturnType<typeof useReceiptSettings>, unknown>>
> {
  const hook = renderHook(() => useReceiptSettings())
  await waitFor(() => expect(hook.result.current.loading).toBe(false))
  return hook
}

describe('useReceiptSettings', () => {
  let api: ReceiptApi

  beforeEach(() => {
    api = mockApi()
  })

  it('loads the settings, the logo and the printers on mount', async () => {
    api.getSettings.mockResolvedValue({
      settings: { ...saved, logoFilename: 'logo.png' },
      logoDataUri: 'data:image/png;base64,AAAA'
    })

    const { result } = await renderLoaded()

    expect(result.current.settings).toEqual({ ...saved, logoFilename: 'logo.png' })
    expect(result.current.logoDataUri).toBe('data:image/png;base64,AAAA')
    expect(result.current.printers).toEqual(['XP-58', 'EPSON TM-T82'])
    expect(result.current.error).toBeNull()
    expect(result.current.printersError).toBeNull()
  })

  it('keeps the settings when only the printer list fails', async () => {
    api.listPrinters.mockRejectedValue(
      new Error("Error invoking remote method 'receipt:listPrinters': Error: Spooler stopped")
    )

    const { result } = await renderLoaded()

    expect(result.current.settings).toEqual(saved)
    expect(result.current.printers).toEqual([])
    expect(result.current.printersError).toBe('Spooler stopped')
    expect(result.current.error).toBeNull()
  })

  it('sets error when the settings cannot be loaded', async () => {
    api.getSettings.mockRejectedValue(new Error('Database is locked'))

    const { result } = await renderLoaded()

    expect(result.current.settings).toBeNull()
    expect(result.current.error).toBe('Database is locked')
  })

  it('save stores and returns what the main process saved', async () => {
    const stored = { ...saved, shopName: 'Happy Paws 2' }
    api.saveSettings.mockResolvedValue(stored)
    const { result } = await renderLoaded()
    const input = { ...savedInput, shopName: 'Happy Paws 2' }

    let returned: ReceiptSettings | undefined
    await act(async () => {
      returned = await result.current.save(input)
    })

    expect(api.saveSettings).toHaveBeenCalledWith(input)
    expect(returned).toEqual(stored)
    expect(result.current.settings).toEqual(stored)
  })

  it('a rejected save rejects and keeps the saved settings', async () => {
    api.saveSettings.mockRejectedValue(new Error('Tax ID must be exactly 13 digits'))
    const { result } = await renderLoaded()
    const input = savedInput

    await act(async () => {
      await expect(result.current.save(input)).rejects.toThrow('Tax ID must be exactly 13 digits')
    })

    expect(result.current.settings).toEqual(saved)
  })

  it('chooseLogo takes the stored logo, and a cancelled dialog changes nothing', async () => {
    const { result } = await renderLoaded()

    api.chooseLogo.mockResolvedValueOnce(null)
    let chosen: boolean | undefined
    await act(async () => {
      chosen = await result.current.chooseLogo()
    })
    expect(chosen).toBe(false)
    expect(result.current.logoDataUri).toBeNull()
    expect(result.current.settings).toEqual(saved)

    api.chooseLogo.mockResolvedValueOnce({
      settings: { ...saved, logoFilename: 'logo.png' },
      logoDataUri: 'data:image/png;base64,AAAA'
    })
    await act(async () => {
      chosen = await result.current.chooseLogo()
    })
    expect(chosen).toBe(true)
    expect(result.current.logoDataUri).toBe('data:image/png;base64,AAAA')
    expect(result.current.settings?.logoFilename).toBe('logo.png')
  })

  it('removeLogo clears the logo', async () => {
    api.getSettings.mockResolvedValue({
      settings: { ...saved, logoFilename: 'logo.png' },
      logoDataUri: 'data:image/png;base64,AAAA'
    })
    api.removeLogo.mockResolvedValue(saved)
    const { result } = await renderLoaded()

    await act(async () => {
      await result.current.removeLogo()
    })

    expect(result.current.logoDataUri).toBeNull()
    expect(result.current.settings).toEqual(saved)
  })
})
