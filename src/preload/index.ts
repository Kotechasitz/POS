import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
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

// Custom APIs for renderer
const api = {
  dbHealth: (): Promise<{ productCount: number }> => ipcRenderer.invoke('db:health'),
  products: {
    list: (query?: string): Promise<ProductRecord[]> => ipcRenderer.invoke('products:list', query),
    create: (input: CreateProductInput): Promise<ProductRecord> =>
      ipcRenderer.invoke('products:create', input),
    update: (id: string, input: UpdateProductInput): Promise<ProductRecord> =>
      ipcRenderer.invoke('products:update', id, input),
    getByBarcode: (barcode: string): Promise<ProductRecord | null> =>
      ipcRenderer.invoke('products:getByBarcode', barcode),
    stockHistory: (productId: string): Promise<StockHistoryEntry[]> =>
      ipcRenderer.invoke('products:stockHistory', productId),
    getRepackLink: (bulkProductId: string): Promise<RepackLink | null> =>
      ipcRenderer.invoke('products:getRepackLink', bulkProductId),
    repack: (input: RepackInput): Promise<RepackResult> =>
      ipcRenderer.invoke('products:repack', input),
    exportCsv: (): Promise<ExportProductsResult> => ipcRenderer.invoke('products:exportCsv'),
    importChoose: (): Promise<ImportChooseResult> => ipcRenderer.invoke('products:importChoose'),
    importConfirm: (importId: string): Promise<ImportConfirmResult> =>
      ipcRenderer.invoke('products:importConfirm', importId)
  },
  receiving: {
    receive: (input: ReceiveStockInput): Promise<ProductRecord> =>
      ipcRenderer.invoke('receiving:receive', input),
    updateDetails: (receiptId: string, details: ReceiptDetailsInput): Promise<ReceiptDetails> =>
      ipcRenderer.invoke('receiving:updateDetails', receiptId, details),
    // `today` (YYYY-MM-DD) defaults to the machine's local calendar day.
    expiring: (windowDays: number, today?: string): Promise<ExpiringStockRow[]> =>
      ipcRenderer.invoke('receiving:expiring', windowDays, today)
  },
  writeOffs: {
    create: (input: WriteOffInput): Promise<WriteOffRecord> =>
      ipcRenderer.invoke('writeOffs:create', input),
    options: (productId: string): Promise<WriteOffOptions> =>
      ipcRenderer.invoke('writeOffs:options', productId)
  },
  stockCount: {
    finish: (input: FinishStockCountInput): Promise<StockCountSummary> =>
      ipcRenderer.invoke('stockCount:finish', input),
    list: (): Promise<StockCountSummary[]> => ipcRenderer.invoke('stockCount:list'),
    items: (countId: string): Promise<StockCountItemRecord[]> =>
      ipcRenderer.invoke('stockCount:items', countId),
    currentStock: (productId: string): Promise<number> =>
      ipcRenderer.invoke('stockCount:currentStock', productId)
  },
  categories: {
    list: (): Promise<CategoryRecord[]> => ipcRenderer.invoke('categories:list'),
    create: (name: string): Promise<CategoryRecord> => ipcRenderer.invoke('categories:create', name),
    update: (id: string, name: string): Promise<CategoryRecord> =>
      ipcRenderer.invoke('categories:update', id, name),
    delete: (id: string): Promise<void> => ipcRenderer.invoke('categories:delete', id)
  },
  sales: {
    complete: (
      items: SaleLineInput[],
      paymentMethod: PaymentMethod,
      discountCents: number,
      memberId?: string | null,
      cashReceivedCents?: number | null
    ): Promise<SaleRecord> =>
      ipcRenderer.invoke(
        'sales:complete',
        items,
        paymentMethod,
        discountCents,
        memberId,
        cashReceivedCents
      )
  },
  members: {
    findByPhone: (phone: string): Promise<MemberRecord | null> =>
      ipcRenderer.invoke('members:findByPhone', phone),
    create: (input: MemberInput): Promise<MemberRecord> =>
      ipcRenderer.invoke('members:create', input),
    update: (id: string, input: MemberInput): Promise<MemberRecord> =>
      ipcRenderer.invoke('members:update', id, input),
    list: (search?: string): Promise<MemberRecord[]> => ipcRenderer.invoke('members:list', search)
  },
  heldCarts: {
    list: (): Promise<HeldCartSummary[]> => ipcRenderer.invoke('heldCarts:list'),
    heldQuantities: (): Promise<Record<string, number>> =>
      ipcRenderer.invoke('heldCarts:heldQuantities'),
    hold: (input: HoldCartInput): Promise<HeldCartSummary> =>
      ipcRenderer.invoke('heldCarts:hold', input),
    resume: (id: string): Promise<ResumeHeldCartResult> =>
      ipcRenderer.invoke('heldCarts:resume', id),
    discard: (id: string): Promise<void> => ipcRenderer.invoke('heldCarts:discard', id)
  },
  dashboard: {
    // `referenceDateIso` lets a caller pin all three period-scoped calls to
    // the SAME instant (see useDashboard.ts), so they can't disagree about
    // "now" if the calls happen to straddle local midnight.
    stats: (period: DashboardPeriod, referenceDateIso?: string): Promise<DashboardStats> =>
      ipcRenderer.invoke('dashboard:stats', period, referenceDateIso),
    chartData: (period: DashboardPeriod, referenceDateIso?: string): Promise<ChartBucket[]> =>
      ipcRenderer.invoke('dashboard:chartData', period, referenceDateIso),
    paymentBreakdown: (
      period: DashboardPeriod,
      referenceDateIso?: string
    ): Promise<PaymentMethodBreakdown[]> =>
      ipcRenderer.invoke('dashboard:paymentBreakdown', period, referenceDateIso),
    topProducts: (limit?: number): Promise<TopProduct[]> =>
      ipcRenderer.invoke('dashboard:topProducts', limit),
    lowStock: (warnDays?: number): Promise<LowStockRow[]> =>
      ipcRenderer.invoke('dashboard:lowStock', warnDays)
  },
  money: {
    addExpense: (input: ExpenseInput): Promise<ExpenseRecord> =>
      ipcRenderer.invoke('money:addExpense', input),
    updateExpense: (id: string, input: ExpenseInput): Promise<ExpenseRecord> =>
      ipcRenderer.invoke('money:updateExpense', id, input),
    deleteExpense: (id: string): Promise<void> => ipcRenderer.invoke('money:deleteExpense', id),
    stockValue: (): Promise<StockValue> => ipcRenderer.invoke('money:stockValue'),
    // `month` is YYYY-MM.
    month: (month: string): Promise<MonthSummary> => ipcRenderer.invoke('money:month', month)
  },
  salesHistory: {
    list: (): Promise<SaleListItem[]> => ipcRenderer.invoke('salesHistory:list'),
    detail: (saleId: string): Promise<SaleRecord | null> =>
      ipcRenderer.invoke('salesHistory:detail', saleId),
    void: (saleId: string, reason: string): Promise<SaleRecord> =>
      ipcRenderer.invoke('salesHistory:void', saleId, reason),
    exportCsv: (sales: SaleListItem[]): Promise<{ canceled: boolean }> =>
      ipcRenderer.invoke('salesHistory:exportCsv', sales),
    returnItems: (input: CreateReturnInput): Promise<SaleReturnRecord> =>
      ipcRenderer.invoke('salesHistory:return', input)
  },
  images: {
    pickProductImage: (): Promise<{ path: string; previewDataUrl: string } | null> =>
      ipcRenderer.invoke('images:pickProductImage')
  },
  backup: {
    getStatus: (): Promise<BackupStatus> => ipcRenderer.invoke('backup:getStatus'),
    chooseFolder: (): Promise<BackupStatus | null> => ipcRenderer.invoke('backup:chooseFolder'),
    list: (): Promise<BackupInfo[]> => ipcRenderer.invoke('backup:list'),
    restore: (name: string): Promise<void> => ipcRenderer.invoke('backup:restore', name),
    restoredOnLaunch: ipcRenderer.sendSync('backup:restoredOnLaunch') === true
  },
  receipt: {
    getSettings: (): Promise<ReceiptSettingsWithLogo> => ipcRenderer.invoke('receipt:getSettings'),
    saveSettings: (input: ReceiptSettingsInput): Promise<ReceiptSettings> =>
      ipcRenderer.invoke('receipt:saveSettings', input),
    chooseLogo: (): Promise<ReceiptSettingsWithLogo | null> =>
      ipcRenderer.invoke('receipt:chooseLogo'),
    removeLogo: (): Promise<ReceiptSettings> => ipcRenderer.invoke('receipt:removeLogo'),
    listPrinters: (): Promise<string[]> => ipcRenderer.invoke('receipt:listPrinters'),
    print: (saleId: string, copy: boolean): Promise<PrintResult> =>
      ipcRenderer.invoke('receipt:print', saleId, copy),
    printTest: (): Promise<PrintResult> => ipcRenderer.invoke('receipt:printTest'),
    saveTestPdf: (): Promise<SaveTestPdfResult> => ipcRenderer.invoke('receipt:saveTestPdf')
  },
  labels: {
    print: (productId: string, copies: number): Promise<PrintResult> =>
      ipcRenderer.invoke('labels:print', productId, copies),
    savePdf: (productId: string): Promise<SaveTestPdfResult> =>
      ipcRenderer.invoke('labels:savePdf', productId)
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
