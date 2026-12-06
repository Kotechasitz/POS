export const PAPER_WIDTHS_MM = [58, 80] as const

export type PaperWidthMm = (typeof PAPER_WIDTHS_MM)[number]

export interface ReceiptSettings {
  shopName: string
  address: string
  phone: string
  taxId: string
  footer: string
  paperWidthMm: PaperWidthMm
  printerName: string | null
  logoFilename: string | null
}

export type ReceiptSettingsInput = Omit<ReceiptSettings, 'logoFilename'>

export interface ReceiptSettingsWithLogo {
  settings: ReceiptSettings
  logoDataUri: string | null
}

export type PrintResult =
  | { status: 'PRINTED' }
  | { status: 'CANCELLED' }
  | { status: 'NOT_CONFIGURED' }
  | { status: 'FAILED'; message: string }

export type SaveTestPdfResult =
  | { status: 'SAVED'; path: string }
  | { status: 'CANCELLED' }
  | { status: 'NOT_CONFIGURED' }
  | { status: 'FAILED'; message: string }

export const EMPTY_RECEIPT_SETTINGS: ReceiptSettings = {
  shopName: '',
  address: '',
  phone: '',
  taxId: '',
  footer: '',
  paperWidthMm: 80,
  printerName: null,
  logoFilename: null
}

export function isReadyToPrint(settings: ReceiptSettings): boolean {
  return settings.shopName.trim().length > 0 && settings.address.trim().length > 0
}
