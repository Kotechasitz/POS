import { ipcMain, dialog } from 'electron'
import fs from 'node:fs'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  listSales,
  getSaleWithItems,
  voidSale
} from '../database/repositories/sales-history-repository'
import { createReturn } from '../database/repositories/return-repository'
import { toCsv } from '../csv'
import { Money } from '../../shared/money'
import type { SaleListItem } from '../../shared/salesHistory'
import type { SaleRecord } from '../../shared/sale'
import type { CreateReturnInput, SaleReturnRecord } from '../../shared/returns'

export function registerSalesHistoryHandlers(db: BetterSQLite3Database): void {
  ipcMain.handle('salesHistory:list', (): SaleListItem[] => {
    return listSales(db)
  })

  ipcMain.handle('salesHistory:detail', (_event, saleId: string): SaleRecord | null => {
    return getSaleWithItems(db, saleId) ?? null
  })

  ipcMain.handle('salesHistory:void', (_event, saleId: string, reason: string): SaleRecord => {
    return voidSale(db, saleId, reason)
  })

  // createReturn checks every field itself; the refund is worked out again in main.
  ipcMain.handle('salesHistory:return', (_event, input: unknown): SaleReturnRecord => {
    return createReturn(db, input as CreateReturnInput)
  })

  ipcMain.handle(
    'salesHistory:exportCsv',
    async (_event, salesList: unknown): Promise<{ canceled: boolean }> => {
      if (!Array.isArray(salesList)) {
        throw new TypeError('Sales export expects a list of sales')
      }
      // Only the ids come from the renderer; every exported value is read from the database.
      const saleIds = salesList.flatMap((item) => (typeof item?.id === 'string' ? [item.id] : []))
      const result = await dialog.showSaveDialog({
        title: 'Export sales history',
        defaultPath: `sales-history-${new Date().toISOString().slice(0, 10)}.csv`,
        filters: [{ name: 'CSV', extensions: ['csv'] }]
      })
      if (result.canceled || !result.filePath) {
        return { canceled: true }
      }

      // A sale that no longer exists has nothing true to export, so it gets no row.
      const exported = saleIds
        .map((id) => getSaleWithItems(db, id))
        .filter((sale): sale is SaleRecord => sale !== undefined)
      const rows = exported.map((sale) => {
        const date = new Date(sale.createdAt)
        return [
          `#${sale.billNumber}`,
          date.toLocaleDateString(),
          date.toLocaleTimeString(),
          sale.paymentMethod,
          sale.items
            .map(
              (line) =>
                `${line.quantity}x ${line.productName}` +
                (line.discountCents > 0
                  ? ` (-${Money.fromCents(line.discountCents).format()})`
                  : '')
            )
            .join('; '),
          sale.items
            .reduce((sum, line) => sum.add(Money.fromCents(line.discountCents)), Money.fromCents(0))
            .format(),
          Money.fromCents(sale.totalCents)
            .add(Money.fromCents(sale.discountCents))
            .add(Money.fromCents(sale.memberDiscountCents))
            .format(),
          Money.fromCents(sale.discountCents).format(),
          Money.fromCents(sale.memberDiscountCents).format(),
          // Phone only, never the member's name: exported CSV files get passed around (PDPA).
          sale.memberPhone ?? '',
          Money.fromCents(sale.totalCents).format(),
          (sale.returns ?? [])
            .reduce((sum, row) => sum.add(Money.fromCents(row.refundCents)), Money.fromCents(0))
            .format(),
          sale.status
        ]
      })

      const csv = toCsv(
        [
          'Bill #',
          'Date',
          'Time',
          'Payment Method',
          'Items',
          'Item Discount',
          'Subtotal',
          'Discount',
          'Member Discount',
          'Member Phone',
          'Total',
          'Refunded',
          'Status'
        ],
        rows
      )
      // Prepend a UTF-8 BOM so Excel on a non-UTF-8-default Windows locale
      // decodes non-ASCII content (Thai product names, the ฿ symbol from
      // Money.format()) correctly when the file is double-click-opened.
      fs.writeFileSync(result.filePath, '\uFEFF' + csv, 'utf-8')

      return { canceled: false }
    }
  )
}
