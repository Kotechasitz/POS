import { useState } from 'react'
import { useReceiptSettings, type UseReceiptSettingsResult } from './useReceiptSettings'
import {
  PAPER_WIDTHS_MM,
  isReadyToPrint,
  type PaperWidthMm,
  type ReceiptSettings,
  type ReceiptSettingsInput
} from '../../../../shared/receipt'
import { buildReceiptHtml, SAMPLE_RECEIPT_DATA } from '../../../../shared/receiptHtml'
import { toUserMessage } from '../../lib/ipcError'

// 80 mm first: it is the default and the common counter printer.
const PAPER_WIDTH_OPTIONS: readonly PaperWidthMm[] = [80, 58]

type TextField = 'shopName' | 'address' | 'phone' | 'taxId' | 'footer'
type FieldErrors = Partial<Record<'shopName' | 'address' | 'taxId', string>>
type Message = { tone: 'success' | 'danger'; text: string }

const TEST_REASON_ID = 'receipt-test-reason'

function toInput(settings: ReceiptSettings): ReceiptSettingsInput {
  return {
    shopName: settings.shopName,
    address: settings.address,
    phone: settings.phone,
    taxId: settings.taxId,
    footer: settings.footer,
    paperWidthMm: settings.paperWidthMm,
    printerName: settings.printerName
  }
}

function trimmed(draft: ReceiptSettingsInput): ReceiptSettingsInput {
  return {
    ...draft,
    shopName: draft.shopName.trim(),
    address: draft.address.trim(),
    phone: draft.phone.trim(),
    taxId: draft.taxId.trim(),
    footer: draft.footer.trim()
  }
}

// The same rules the main process enforces, so the common mistakes show under the field.
function validate(input: ReceiptSettingsInput): FieldErrors {
  const errors: FieldErrors = {}
  if (input.shopName.length === 0) {
    errors.shopName = 'Shop name is required'
  }
  if (input.address.length === 0) {
    errors.address = 'Address is required'
  }
  if (input.taxId.length > 0 && !/^\d{13}$/.test(input.taxId)) {
    errors.taxId = 'Tax ID must be exactly 13 digits'
  }
  return errors
}

function isDirty(draft: ReceiptSettingsInput, settings: ReceiptSettings): boolean {
  const saved = toInput(settings)
  return (Object.keys(saved) as (keyof ReceiptSettingsInput)[]).some(
    (key) => draft[key] !== saved[key]
  )
}

function MessageLine({ message }: { message: Message | null }): React.JSX.Element | null {
  if (!message) {
    return null
  }
  return message.tone === 'danger' ? (
    <p role="alert" className="alert alert-danger">
      {message.text}
    </p>
  ) : (
    <p role="status" className="alert alert-success">
      {message.text}
    </p>
  )
}

type FormProps = Omit<UseReceiptSettingsResult, 'loading' | 'error' | 'settings'> & {
  settings: ReceiptSettings
}

function ReceiptSettingsForm({
  settings,
  logoDataUri,
  printers,
  printersError,
  save,
  chooseLogo,
  removeLogo
}: FormProps): React.JSX.Element {
  // Seeded once from the loaded settings; reset from what the main process stored after a save.
  const [draft, setDraft] = useState<ReceiptSettingsInput>(() => toInput(settings))
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<Message | null>(null)
  const [logoBusy, setLogoBusy] = useState(false)
  const [logoError, setLogoError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testMessage, setTestMessage] = useState<Message | null>(null)

  const dirty = isDirty(draft, settings)
  const testBlockedReason = !isReadyToPrint(settings)
    ? 'Save a shop name and address before printing a test'
    : dirty
      ? 'Save your changes before printing a test'
      : null
  const testDisabled = testBlockedReason !== null || saving || testing

  // A saved printer that is not connected right now stays selectable instead of silently changing.
  const printerOptions =
    settings.printerName !== null && !printers.includes(settings.printerName)
      ? [settings.printerName, ...printers]
      : printers

  const previewHtml = buildReceiptHtml(
    { ...draft, logoFilename: settings.logoFilename },
    SAMPLE_RECEIPT_DATA,
    logoDataUri
  )

  function update<K extends keyof ReceiptSettingsInput>(
    key: K,
    value: ReceiptSettingsInput[K]
  ): void {
    setDraft((current) => ({ ...current, [key]: value }))
    setSaveMessage(null)
    if (key in fieldErrors) {
      setFieldErrors((current) => {
        const next = { ...current }
        delete next[key as keyof FieldErrors]
        return next
      })
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (saving) {
      return
    }
    const input = trimmed(draft)
    const errors = validate(input)
    setFieldErrors(errors)
    setSaveMessage(null)
    if (Object.keys(errors).length > 0) {
      return
    }
    setSaving(true)
    try {
      const stored = await save(input)
      setDraft(toInput(stored))
      setSaveMessage({ tone: 'success', text: 'Saved' })
    } catch (err) {
      setSaveMessage({ tone: 'danger', text: toUserMessage(err) })
    } finally {
      setSaving(false)
    }
  }

  async function runLogoAction(action: () => Promise<unknown>): Promise<void> {
    setLogoBusy(true)
    setLogoError(null)
    try {
      await action()
    } catch (err) {
      setLogoError(toUserMessage(err))
    } finally {
      setLogoBusy(false)
    }
  }

  async function handlePrintTest(): Promise<void> {
    setTesting(true)
    setTestMessage(null)
    try {
      const result = await window.api.receipt.printTest()
      if (result.status === 'PRINTED') {
        setTestMessage({ tone: 'success', text: 'Test receipt sent to the printer' })
      } else if (result.status === 'FAILED') {
        setTestMessage({ tone: 'danger', text: result.message })
      } else if (result.status === 'NOT_CONFIGURED') {
        setTestMessage({
          tone: 'danger',
          text: 'Save a shop name and address before printing a test'
        })
      }
    } catch (err) {
      setTestMessage({ tone: 'danger', text: toUserMessage(err) })
    } finally {
      setTesting(false)
    }
  }

  async function handleSaveTestPdf(): Promise<void> {
    setTesting(true)
    setTestMessage(null)
    try {
      const result = await window.api.receipt.saveTestPdf()
      if (result.status === 'SAVED') {
        setTestMessage({ tone: 'success', text: `Saved to ${result.path}` })
      } else if (result.status === 'FAILED') {
        setTestMessage({ tone: 'danger', text: result.message })
      } else if (result.status === 'NOT_CONFIGURED') {
        setTestMessage({
          tone: 'danger',
          text: 'Save a shop name and address before printing a test'
        })
      }
    } catch (err) {
      setTestMessage({ tone: 'danger', text: toUserMessage(err) })
    } finally {
      setTesting(false)
    }
  }

  function textField(
    key: TextField,
    label: string,
    options: { multiline?: boolean; inputMode?: 'numeric' | 'tel' } = {}
  ): React.JSX.Element {
    const id = `receipt-${key}`
    const error = fieldErrors[key as keyof FieldErrors]
    const errorId = `${id}-error`
    const common = {
      id,
      value: draft[key],
      'aria-invalid': error ? true : undefined,
      'aria-describedby': error ? errorId : undefined
    }
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        {options.multiline ? (
          <textarea {...common} rows={3} onChange={(e) => update(key, e.target.value)} />
        ) : (
          <input
            {...common}
            type="text"
            inputMode={options.inputMode}
            onChange={(e) => update(key, e.target.value)}
          />
        )}
        {error && (
          <p id={errorId} className="field-error">
            {error}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="receipt-settings">
      <form className="dashboard-panel receipt-settings-form" onSubmit={handleSubmit} noValidate>
        <h2>Shop details</h2>
        <fieldset className="receipt-settings-fields" disabled={saving}>
          {textField('shopName', 'Shop name')}
          {textField('address', 'Address', { multiline: true })}
          <div className="field-row">
            {textField('phone', 'Phone', { inputMode: 'tel' })}
            {textField('taxId', 'Tax ID', { inputMode: 'numeric' })}
          </div>
          {textField('footer', 'Footer', { multiline: true })}
          <div className="field-row">
            <div className="field">
              <label htmlFor="receipt-paperWidthMm">Paper width</label>
              <select
                id="receipt-paperWidthMm"
                value={String(draft.paperWidthMm)}
                onChange={(e) => {
                  const width = PAPER_WIDTHS_MM.find((w) => String(w) === e.target.value)
                  if (width !== undefined) {
                    update('paperWidthMm', width)
                  }
                }}
              >
                {PAPER_WIDTH_OPTIONS.map((width) => (
                  <option key={width} value={String(width)}>
                    {`${width} mm`}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="receipt-printerName">Printer</label>
              <select
                id="receipt-printerName"
                value={draft.printerName ?? ''}
                onChange={(e) =>
                  update('printerName', e.target.value === '' ? null : e.target.value)
                }
              >
                <option value="">System dialog</option>
                {printerOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              {printersError && (
                <p role="alert" className="field-error">
                  {`Could not list printers: ${printersError}`}
                </p>
              )}
            </div>
          </div>
        </fieldset>

        <MessageLine message={saveMessage} />

        <div>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            Save
          </button>
        </div>

        <h2>Logo</h2>
        {logoDataUri && <img className="receipt-logo" src={logoDataUri} alt="Receipt logo" />}
        {logoError && (
          <p role="alert" className="alert alert-danger">
            {logoError}
          </p>
        )}
        <div className="receipt-settings-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={logoBusy}
            onClick={() => void runLogoAction(chooseLogo)}
          >
            Choose logo
          </button>
          {logoDataUri && (
            <button
              type="button"
              className="btn btn-danger-text"
              disabled={logoBusy}
              onClick={() => void runLogoAction(removeLogo)}
            >
              Remove logo
            </button>
          )}
        </div>
      </form>

      <section className="dashboard-panel receipt-preview" aria-labelledby="receipt-preview-title">
        <h2 id="receipt-preview-title">Preview</h2>
        <iframe
          className="receipt-preview-frame"
          title="Receipt preview"
          sandbox=""
          srcDoc={previewHtml}
        />
        <div className="receipt-settings-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={testDisabled}
            aria-describedby={testBlockedReason ? TEST_REASON_ID : undefined}
            onClick={() => void handlePrintTest()}
          >
            Print test
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={testDisabled}
            aria-describedby={testBlockedReason ? TEST_REASON_ID : undefined}
            onClick={() => void handleSaveTestPdf()}
          >
            Save test PDF
          </button>
        </div>
        {testBlockedReason && (
          <p id={TEST_REASON_ID} className="sale-detail-meta">
            {testBlockedReason}
          </p>
        )}
        <MessageLine message={testMessage} />
      </section>
    </div>
  )
}

function ReceiptSettingsPage(): React.JSX.Element {
  const { settings, loading, error, ...rest } = useReceiptSettings()

  return (
    <div className="products-page">
      <div className="products-header">
        <h1>Receipt Settings</h1>
      </div>

      {error && (
        <p role="alert" className="alert alert-danger">
          {error}
        </p>
      )}

      {loading ? (
        <div className="loading-row">
          <span className="spinner" aria-hidden="true" />
          Loading receipt settings…
        </div>
      ) : (
        settings && <ReceiptSettingsForm settings={settings} {...rest} />
      )}
    </div>
  )
}

export default ReceiptSettingsPage
