import { ElectronAPI } from '@electron-toolkit/preload'
import type { CreateProductInput, ProductRecord, UpdateProductInput } from '../shared/product'
import type { CategoryRecord } from '../shared/category'
import type { SaleLineInput, SaleRecord, PaymentMethod } from '../shared/sale'
import type {
  DashboardPeriod,
  DashboardStats,
  ChartBucket,
  LowStockRow,
  PaymentMethodBreakdown,
  TopProduct
} from '../shared/dashboard'
import type { SaleListItem } from '../shared/salesHistory'
import type { CreateReturnInput, SaleReturnRecord } from '../shared/returns'
import type { StockHistoryEntry } from '../shared/stockHistory'
import type { RepackInput, RepackLink, RepackResult } from '../shared/repack'
import type {
  ExportProductsResult,
  ImportChooseResult,
  ImportConfirmResult
} from '../shared/productCsv'
import type {
  ExpiringStockRow,
  ReceiptDetails,
  ReceiptDetailsInput,
  ReceiveStockInput
} from '../shared/receiving'
import type { WriteOffInput, WriteOffOptions, WriteOffRecord } from '../shared/writeOffs'
import type {
  FinishStockCountInput,
  StockCountItemRecord,
  StockCountSummary
} from '../shared/stockCount'
import type { ExpenseInput, ExpenseRecord, MonthSummary, StockValue } from '../shared/moneyReport'
import type { BackupInfo, BackupStatus } from '../shared/backup'
import type { MemberInput, MemberRecord } from '../shared/member'
import type { HeldCartSummary, HoldCartInput, ResumeHeldCartResult } from '../shared/heldCart'
import type {
  PrintResult,
  ReceiptSettings,
  ReceiptSettingsInput,
  ReceiptSettingsWithLogo,
  SaveTestPdfResult
} from '../shared/receipt'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      dbHealth: () => Promise<{ productCount: number }>
      products: {
        list: (query?: string) => Promise<ProductRecord[]>
        create: (input: CreateProductInput) => Promise<ProductRecord>
        update: (id: string, input: UpdateProductInput) => Promise<ProductRecord>
        getByBarcode: (barcode: string) => Promise<ProductRecord | null>
        stockHistory: (productId: string) => Promise<StockHistoryEntry[]>
        getRepackLink: (bulkProductId: string) => Promise<RepackLink | null>
        repack: (input: RepackInput) => Promise<RepackResult>
        exportCsv: () => Promise<ExportProductsResult>
        importChoose: () => Promise<ImportChooseResult>
        importConfirm: (importId: string) => Promise<ImportConfirmResult>
      }
      receiving: {
        receive: (input: ReceiveStockInput) => Promise<ProductRecord>
        updateDetails: (receiptId: string, details: ReceiptDetailsInput) => Promise<ReceiptDetails>
        expiring: (windowDays: number, today?: string) => Promise<ExpiringStockRow[]>
      }
      writeOffs: {
        create: (input: WriteOffInput) => Promise<WriteOffRecord>
        options: (productId: string) => Promise<WriteOffOptions>
      }
      stockCount: {
        finish: (input: FinishStockCountInput) => Promise<StockCountSummary>
        list: () => Promise<StockCountSummary[]>
        items: (countId: string) => Promise<StockCountItemRecord[]>
        currentStock: (productId: string) => Promise<number>
      }
      categories: {
        list: () => Promise<CategoryRecord[]>
        create: (name: string) => Promise<CategoryRecord>
        update: (id: string, name: string) => Promise<CategoryRecord>
        delete: (id: string) => Promise<void>
      }
      sales: {
        complete: (
          items: SaleLineInput[],
          paymentMethod: PaymentMethod,
          discountCents: number,
          memberId?: string | null,
          cashReceivedCents?: number | null
        ) => Promise<SaleRecord>
      }
      members: {
        findByPhone: (phone: string) => Promise<MemberRecord | null>
        create: (input: MemberInput) => Promise<MemberRecord>
        update: (id: string, input: MemberInput) => Promise<MemberRecord>
        list: (search?: string) => Promise<MemberRecord[]>
      }
      heldCarts: {
        list: () => Promise<HeldCartSummary[]>
        heldQuantities: () => Promise<Record<string, number>>
        hold: (input: HoldCartInput) => Promise<HeldCartSummary>
        resume: (id: string) => Promise<ResumeHeldCartResult>
        discard: (id: string) => Promise<void>
      }
      dashboard: {
        stats: (period: DashboardPeriod, referenceDateIso?: string) => Promise<DashboardStats>
        chartData: (period: DashboardPeriod, referenceDateIso?: string) => Promise<ChartBucket[]>
        paymentBreakdown: (
          period: DashboardPeriod,
          referenceDateIso?: string
        ) => Promise<PaymentMethodBreakdown[]>
        topProducts: (limit?: number) => Promise<TopProduct[]>
        lowStock: (warnDays?: number) => Promise<LowStockRow[]>
      }
      money: {
        addExpense: (input: ExpenseInput) => Promise<ExpenseRecord>
        updateExpense: (id: string, input: ExpenseInput) => Promise<ExpenseRecord>
        deleteExpense: (id: string) => Promise<void>
        stockValue: () => Promise<StockValue>
        month: (month: string) => Promise<MonthSummary>
      }
      salesHistory: {
        list: () => Promise<SaleListItem[]>
        detail: (saleId: string) => Promise<SaleRecord | null>
        void: (saleId: string, reason: string) => Promise<SaleRecord>
        exportCsv: (sales: SaleListItem[]) => Promise<{ canceled: boolean }>
        returnItems: (input: CreateReturnInput) => Promise<SaleReturnRecord>
      }
      images: {
        pickProductImage: () => Promise<{ path: string; previewDataUrl: string } | null>
      }
      backup: {
        getStatus: () => Promise<BackupStatus>
        chooseFolder: () => Promise<BackupStatus | null>
        list: () => Promise<BackupInfo[]>
        restore: (name: string) => Promise<void>
        restoredOnLaunch: boolean
      }
      receipt: {
        getSettings: () => Promise<ReceiptSettingsWithLogo>
        saveSettings: (input: ReceiptSettingsInput) => Promise<ReceiptSettings>
        chooseLogo: () => Promise<ReceiptSettingsWithLogo | null>
        removeLogo: () => Promise<ReceiptSettings>
        listPrinters: () => Promise<string[]>
        print: (saleId: string, copy: boolean) => Promise<PrintResult>
        printTest: () => Promise<PrintResult>
        saveTestPdf: () => Promise<SaveTestPdfResult>
      }
      labels: {
        print: (productId: string, copies: number) => Promise<PrintResult>
        savePdf: (productId: string) => Promise<SaveTestPdfResult>
      }
    }
  }
}
