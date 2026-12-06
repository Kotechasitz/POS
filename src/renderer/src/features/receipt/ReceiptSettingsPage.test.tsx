import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ReceiptSettingsPage from './ReceiptSettingsPage'
import type { PrintResult, ReceiptSettings, SaveTestPdfResult } from '../../../../shared/receipt'
import { EMPTY_RECEIPT_SETTINGS } from '../../../../shared/receipt'
import { buildReceiptHtml, SAMPLE_RECEIPT_DATA } from '../../../../shared/receiptHtml'

const saved: ReceiptSettings = {
  shopName: 'Happy Paws',
  address: '1 Main Road',
  phone: '02-123-4567',
  taxId: '1234567890123',
  footer: 'Thank you',
  paperWidthMm: 80,
  printerName: 'XP-58',
  logoFilename: null
}
const LOGO = 'data:image/png;base64,AAAA'

type ReceiptApi = { [K in keyof Window['api']['receipt']]: ReturnType<typeof vi.fn> }
let api: ReceiptApi

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

async function renderPage(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  render(<ReceiptSettingsPage />)
  await screen.findByLabelText('Shop name')
  return user
}

function preview(): HTMLIFrameElement {
  return screen.getByTitle('Receipt preview') as HTMLIFrameElement
}

describe('ReceiptSettingsPage', () => {
  beforeEach(() => {
    api = {
      getSettings: vi.fn().mockResolvedValue({ settings: saved, logoDataUri: null }),
      saveSettings: vi.fn(async (input) => ({ ...input, logoFilename: null })),
      chooseLogo: vi.fn(),
      removeLogo: vi.fn(),
      listPrinters: vi.fn().mockResolvedValue(['XP-58', 'EPSON TM-T82']),
      print: vi.fn(),
      printTest: vi.fn(),
      saveTestPdf: vi.fn()
    }
    window.api = { receipt: api } as unknown as Window['api']
  })

  describe('loading', () => {
    it('shows the saved values and the printers', async () => {
      await renderPage()

      expect(screen.getByRole('heading', { name: 'Receipt Settings' })).toBeInTheDocument()
      expect(screen.getByLabelText('Shop name')).toHaveValue('Happy Paws')
      expect(screen.getByLabelText('Address')).toHaveValue('1 Main Road')
      expect(screen.getByLabelText('Phone')).toHaveValue('02-123-4567')
      expect(screen.getByLabelText('Tax ID')).toHaveValue('1234567890123')
      expect(screen.getByLabelText('Footer')).toHaveValue('Thank you')
      expect(screen.getByLabelText('Paper width')).toHaveValue('80')
      expect(
        Array.from((screen.getByLabelText('Paper width') as HTMLSelectElement).options).map(
          (option) => option.textContent
        )
      ).toEqual(['80 mm', '58 mm'])
      expect(screen.getByLabelText('Printer')).toHaveValue('XP-58')
      expect(
        Array.from((screen.getByLabelText('Printer') as HTMLSelectElement).options).map(
          (option) => option.textContent
        )
      ).toEqual(['System dialog', 'XP-58', 'EPSON TM-T82'])
    })

    it('keeps a saved printer that is no longer connected selectable', async () => {
      api.listPrinters.mockResolvedValue(['EPSON TM-T82'])
      await renderPage()

      expect(screen.getByLabelText('Printer')).toHaveValue('XP-58')
    })

    it('shows a printer-list error but still offers the system dialog', async () => {
      api.listPrinters.mockRejectedValue(new Error('Spooler stopped'))
      await renderPage()

      expect(screen.getByRole('alert')).toHaveTextContent('Spooler stopped')
      expect(screen.getByRole('option', { name: 'System dialog' })).toBeInTheDocument()
    })

    it('shows an error when the settings cannot be loaded', async () => {
      api.getSettings.mockRejectedValue(new Error('Database is locked'))
      render(<ReceiptSettingsPage />)

      expect(await screen.findByRole('alert')).toHaveTextContent('Database is locked')
      expect(screen.queryByLabelText('Shop name')).not.toBeInTheDocument()
    })
  })

  describe('saving', () => {
    it('sends the typed values, disables Save while saving, then shows Saved', async () => {
      const pending = deferred<ReceiptSettings>()
      api.saveSettings.mockReturnValue(pending.promise)
      const user = await renderPage()

      await user.clear(screen.getByLabelText('Shop name'))
      await user.type(screen.getByLabelText('Shop name'), 'Happy Paws Pet Shop')
      await user.selectOptions(screen.getByLabelText('Paper width'), '58')
      await user.selectOptions(screen.getByLabelText('Printer'), 'System dialog')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(api.saveSettings).toHaveBeenCalledWith({
        shopName: 'Happy Paws Pet Shop',
        address: '1 Main Road',
        phone: '02-123-4567',
        taxId: '1234567890123',
        footer: 'Thank you',
        paperWidthMm: 58,
        printerName: null
      })
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
      await user.keyboard('{Enter}')
      expect(api.saveSettings).toHaveBeenCalledTimes(1)

      pending.resolve({
        ...saved,
        shopName: 'Happy Paws Pet Shop',
        paperWidthMm: 58,
        printerName: null
      })

      expect(await screen.findByRole('status')).toHaveTextContent('Saved')
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    })

    it('the next edit hides Saved', async () => {
      const user = await renderPage()
      await user.type(screen.getByLabelText('Footer'), '!')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await screen.findByText('Saved')

      await user.type(screen.getByLabelText('Footer'), '!')

      expect(screen.queryByText('Saved')).not.toBeInTheDocument()
    })
  })

  describe('invalid input', () => {
    it('a blank shop name shows a message under the field and saves nothing', async () => {
      const user = await renderPage()

      await user.clear(screen.getByLabelText('Shop name'))
      await user.type(screen.getByLabelText('Shop name'), '   ')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(screen.getByLabelText('Shop name')).toHaveAccessibleDescription(
        'Shop name is required'
      )
      expect(screen.getByLabelText('Shop name')).toHaveAttribute('aria-invalid', 'true')
      expect(api.saveSettings).not.toHaveBeenCalled()
    })

    it('a blank address shows a message under the field and saves nothing', async () => {
      const user = await renderPage()

      await user.clear(screen.getByLabelText('Address'))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(screen.getByLabelText('Address')).toHaveAccessibleDescription('Address is required')
      expect(api.saveSettings).not.toHaveBeenCalled()
    })

    it.each(['123', '12345678901234', '123456789012a'])(
      'a Tax ID of %s shows a message under the field and saves nothing',
      async (taxId) => {
        const user = await renderPage()

        await user.clear(screen.getByLabelText('Tax ID'))
        await user.type(screen.getByLabelText('Tax ID'), taxId)
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(screen.getByLabelText('Tax ID')).toHaveAccessibleDescription(
          'Tax ID must be exactly 13 digits'
        )
        expect(api.saveSettings).not.toHaveBeenCalled()
      }
    )

    it('an empty Tax ID is allowed', async () => {
      const user = await renderPage()

      await user.clear(screen.getByLabelText('Tax ID'))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ taxId: '' }))
    })

    it('an error from the main process shows as an alert', async () => {
      api.saveSettings.mockRejectedValue(
        new Error(
          "Error invoking remote method 'receipt:saveSettings': ReceiptSettingsValidationError: Footer must be at most 200 characters"
        )
      )
      const user = await renderPage()

      await user.type(screen.getByLabelText('Footer'), '!')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Footer must be at most 200 characters'
      )
      expect(screen.queryByText('Saved')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    })
  })

  describe('logo', () => {
    it('Choose logo shows the logo; a cancelled dialog changes nothing', async () => {
      const user = await renderPage()
      expect(screen.queryByRole('img', { name: 'Receipt logo' })).not.toBeInTheDocument()

      api.chooseLogo.mockResolvedValueOnce(null)
      await user.click(screen.getByRole('button', { name: 'Choose logo' }))
      await waitFor(() => expect(api.chooseLogo).toHaveBeenCalledTimes(1))
      expect(screen.queryByRole('img', { name: 'Receipt logo' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Remove logo' })).not.toBeInTheDocument()

      api.chooseLogo.mockResolvedValueOnce({
        settings: { ...saved, logoFilename: 'logo.png' },
        logoDataUri: LOGO
      })
      await user.click(screen.getByRole('button', { name: 'Choose logo' }))

      expect(await screen.findByRole('img', { name: 'Receipt logo' })).toHaveAttribute('src', LOGO)
      expect(preview().getAttribute('srcdoc')).toContain(LOGO)
    })

    it('choosing a logo keeps unsaved edits in the form', async () => {
      api.chooseLogo.mockResolvedValue({
        settings: { ...saved, logoFilename: 'logo.png' },
        logoDataUri: LOGO
      })
      const user = await renderPage()
      await user.type(screen.getByLabelText('Footer'), '!')

      await user.click(screen.getByRole('button', { name: 'Choose logo' }))
      await screen.findByRole('img', { name: 'Receipt logo' })

      expect(screen.getByLabelText('Footer')).toHaveValue('Thank you!')
    })

    it('Remove logo takes the logo away', async () => {
      api.getSettings.mockResolvedValue({
        settings: { ...saved, logoFilename: 'logo.png' },
        logoDataUri: LOGO
      })
      api.removeLogo.mockResolvedValue(saved)
      const user = await renderPage()
      expect(screen.getByRole('img', { name: 'Receipt logo' })).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Remove logo' }))

      await waitFor(() =>
        expect(screen.queryByRole('img', { name: 'Receipt logo' })).not.toBeInTheDocument()
      )
      expect(preview().getAttribute('srcdoc')).not.toContain(LOGO)
    })

    it('a logo error shows as an alert', async () => {
      api.chooseLogo.mockRejectedValue(
        new Error(
          "Error invoking remote method 'receipt:chooseLogo': ReceiptSettingsValidationError: Logo must be at most 300 KB"
        )
      )
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Choose logo' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Logo must be at most 300 KB')
    })
  })

  describe('preview', () => {
    it('renders the sample receipt from the values being typed, in a sandboxed frame', async () => {
      const user = await renderPage()

      expect(preview()).toHaveAttribute('sandbox', '')
      expect(preview().getAttribute('srcdoc')).toBe(
        buildReceiptHtml(saved, SAMPLE_RECEIPT_DATA, null)
      )

      await user.type(screen.getByLabelText('Footer'), '!')

      expect(preview().getAttribute('srcdoc')).toBe(
        buildReceiptHtml({ ...saved, footer: 'Thank you!' }, SAMPLE_RECEIPT_DATA, null)
      )
    })

    it('changes when the paper width changes', async () => {
      const user = await renderPage()
      const before = preview().getAttribute('srcdoc')

      await user.selectOptions(screen.getByLabelText('Paper width'), '58')

      const after = preview().getAttribute('srcdoc')
      expect(after).not.toBe(before)
      expect(after).toBe(
        buildReceiptHtml({ ...saved, paperWidthMm: 58 }, SAMPLE_RECEIPT_DATA, null)
      )
    })

    it('escapes markup typed into the shop name', async () => {
      const user = await renderPage()

      await user.clear(screen.getByLabelText('Shop name'))
      await user.type(screen.getByLabelText('Shop name'), '<b>A</b>')

      const html = preview().getAttribute('srcdoc') ?? ''
      expect(html).toContain('&lt;b&gt;A&lt;/b&gt;')
      expect(html).not.toContain('<b>A</b>')
    })
  })

  describe('Print test', () => {
    it('prints a test receipt, and is disabled while printing', async () => {
      const pending = deferred<PrintResult>()
      api.printTest.mockReturnValue(pending.promise)
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Print test' }))

      expect(api.printTest).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: 'Print test' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Save test PDF' })).toBeDisabled()

      pending.resolve({ status: 'PRINTED' })
      await waitFor(() => expect(screen.getByRole('button', { name: 'Print test' })).toBeEnabled())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent('Test receipt sent to the printer')
    })

    it('NOT_CONFIGURED shows what to save first', async () => {
      api.printTest.mockResolvedValue({ status: 'NOT_CONFIGURED' })
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Print test' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Save a shop name and address before printing a test'
      )
    })

    it('unsaved changes disable it, with the reason, until they are saved', async () => {
      const user = await renderPage()

      await user.type(screen.getByLabelText('Footer'), '!')

      expect(screen.getByRole('button', { name: 'Print test' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Print test' })).toHaveAccessibleDescription(
        'Save your changes before printing a test'
      )

      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(screen.getByRole('button', { name: 'Print test' })).toBeEnabled())
      expect(screen.queryByText('Save your changes before printing a test')).not.toBeInTheDocument()
    })

    it('is disabled, with the reason, while the shop name or address is not saved yet', async () => {
      api.getSettings.mockResolvedValue({ settings: EMPTY_RECEIPT_SETTINGS, logoDataUri: null })
      await renderPage()

      expect(screen.getByRole('button', { name: 'Print test' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Save test PDF' })).toHaveAccessibleDescription(
        'Save a shop name and address before printing a test'
      )
    })

    it('FAILED shows the error', async () => {
      api.printTest.mockResolvedValue({ status: 'FAILED', message: 'Printer is out of paper' })
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Print test' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Printer is out of paper')
    })

    it('CANCELLED shows nothing, and clears an earlier error', async () => {
      api.printTest
        .mockResolvedValueOnce({ status: 'FAILED', message: 'Printer is out of paper' })
        .mockResolvedValueOnce({ status: 'CANCELLED' })
      const user = await renderPage()
      await user.click(screen.getByRole('button', { name: 'Print test' }))
      await screen.findByRole('alert')

      await user.click(screen.getByRole('button', { name: 'Print test' }))

      await waitFor(() => expect(api.printTest).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('a rejected call shows the error', async () => {
      api.printTest.mockRejectedValue(
        new Error("Error invoking remote method 'receipt:printTest': Error: No printers")
      )
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Print test' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('No printers')
    })
  })

  describe('Save test PDF', () => {
    it('SAVED shows where the PDF was saved', async () => {
      api.saveTestPdf.mockResolvedValue({
        status: 'SAVED',
        path: 'C:\\Users\\Shop\\receipt-test.pdf'
      } satisfies SaveTestPdfResult)
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Save test PDF' }))

      expect(await screen.findByRole('status')).toHaveTextContent(
        'Saved to C:\\Users\\Shop\\receipt-test.pdf'
      )
      expect(api.saveTestPdf).toHaveBeenCalledTimes(1)
    })

    it('unsaved changes disable it, with the reason', async () => {
      const user = await renderPage()

      await user.selectOptions(screen.getByLabelText('Paper width'), '58')

      expect(screen.getByRole('button', { name: 'Save test PDF' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Save test PDF' })).toHaveAccessibleDescription(
        'Save your changes before printing a test'
      )
    })

    it('CANCELLED shows nothing', async () => {
      api.saveTestPdf.mockResolvedValue({ status: 'CANCELLED' })
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Save test PDF' }))

      await waitFor(() => expect(api.saveTestPdf).toHaveBeenCalledTimes(1))
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Save test PDF' })).toBeEnabled()
      )
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('FAILED shows the error', async () => {
      api.saveTestPdf.mockResolvedValue({ status: 'FAILED', message: 'Disk full' })
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Save test PDF' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Disk full')
    })

    it('NOT_CONFIGURED shows what to save first', async () => {
      api.saveTestPdf.mockResolvedValue({ status: 'NOT_CONFIGURED' })
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Save test PDF' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Save a shop name and address before printing a test'
      )
    })

    it('a rejected call shows the error', async () => {
      api.saveTestPdf.mockRejectedValue(
        new Error("Error invoking remote method 'receipt:saveTestPdf': Error: Window closed")
      )
      const user = await renderPage()

      await user.click(screen.getByRole('button', { name: 'Save test PDF' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Window closed')
      expect(screen.getByRole('button', { name: 'Save test PDF' })).toBeEnabled()
    })
  })
})
