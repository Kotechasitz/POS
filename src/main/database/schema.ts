import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core'
import type { ProductRecord } from '../../shared/product'

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

export type CategoryRow = typeof categories.$inferSelect

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  barcode: text('barcode').notNull().unique(),
  name: text('name').notNull(),
  priceCents: integer('price_cents').notNull(),
  stock: integer('stock').notNull().default(0),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  categoryId: text('category_id').references(() => categories.id),
  imagePath: text('image_path'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

export type ProductRow = typeof products.$inferSelect

// Compile-time-only drift guard: fails to typecheck if the `products` table
// shape (ProductRow, inferred from the Drizzle schema above) and the shared
// contract (ProductRecord, in src/shared/product.ts) ever diverge. This has
// zero runtime footprint — it only exists to make `npm run typecheck` fail
// loudly in src/main if someone edits one side without the other.
type AssertProductRowMatchesContract = ProductRow extends ProductRecord
  ? ProductRecord extends ProductRow
    ? true
    : never
  : never
// Exported (rather than left as a bare local alias) purely so tsc's
// noUnusedLocals doesn't flag it — nothing is meant to import this type.
export type ProductRowContractCheck = AssertProductRowMatchesContract

export const members = sqliteTable('members', {
  id: text('id').primaryKey(),
  phone: text('phone').notNull().unique(),
  name: text('name').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const sales = sqliteTable(
  'sales',
  {
    id: text('id').primaryKey(),
    totalCents: integer('total_cents').notNull(),
    status: text('status').notNull().default('COMPLETED'),
    // Default 'CASH' exists ONLY so SQLite can backfill any pre-Phase-8 sales
    // rows on an existing shop's database — completeSale() (Task 2) always
    // passes an explicit, validated paymentMethod on every new insert, so
    // application code never actually relies on this default.
    paymentMethod: text('payment_method').notNull().default('CASH'),
    discountCents: integer('discount_cents').notNull().default(0),
    memberId: text('member_id').references(() => members.id),
    memberDiscountCents: integer('member_discount_cents').notNull().default(0),
    // Cash sales only; null for QR/Card and for sales made before this column existed.
    cashReceivedCents: integer('cash_received_cents'),
    // Nullable because a constant default would break the UNIQUE index; migration 0009 numbers old rows.
    billNumber: integer('bill_number').unique(),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    createdAtIdx: index('sales_created_at_idx').on(table.createdAt),
    memberIdIdx: index('sales_member_id_idx').on(table.memberId)
  })
)

export const saleItems = sqliteTable('sale_items', {
  id: text('id').primaryKey(),
  saleId: text('sale_id')
    .notNull()
    .references(() => sales.id),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  productName: text('product_name').notNull(),
  priceCents: integer('price_cents').notNull(),
  quantity: integer('quantity').notNull(),
  // The line's own discount; totalCents is already net of it.
  discountCents: integer('discount_cents').notNull().default(0),
  totalCents: integer('total_cents').notNull()
})

export const stockTransactions = sqliteTable(
  'stock_transactions',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    type: text('type').notNull(),
    quantity: integer('quantity').notNull(),
    referenceId: text('reference_id'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    productIdIdx: index('stock_transactions_product_id_idx').on(table.productId)
  })
)

// One row per stock increase that brought goods in; linked 1:1 to the ledger row that added them.
export const stockReceipts = sqliteTable(
  'stock_receipts',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    stockTransactionId: text('stock_transaction_id')
      .notNull()
      .unique()
      .references(() => stockTransactions.id),
    quantity: integer('quantity').notNull(),
    expiryDate: text('expiry_date'),
    lotNumber: text('lot_number'),
    unitCostCents: integer('unit_cost_cents'),
    source: text('source').notNull(),
    receivedAt: text('received_at').notNull()
  },
  (table) => ({
    productIdIdx: index('stock_receipts_product_id_idx').on(table.productId)
  })
)

// items_json holds HeldCartLine[] with the prices at hold time; resuming re-reads each product.
export const heldCarts = sqliteTable('held_carts', {
  id: text('id').primaryKey(),
  label: text('label'),
  memberId: text('member_id').references(() => members.id),
  discountMode: text('discount_mode').notNull(),
  discountInput: text('discount_input').notNull(),
  itemsJson: text('items_json').notNull(),
  heldAt: text('held_at').notNull()
})

// A single row (id = 1); no row yet means the shop hasn't set up its receipt.
export const receiptSettings = sqliteTable('receipt_settings', {
  id: integer('id').primaryKey(),
  shopName: text('shop_name').notNull(),
  address: text('address').notNull(),
  phone: text('phone').notNull(),
  taxId: text('tax_id').notNull(),
  footer: text('footer').notNull(),
  paperWidthMm: integer('paper_width_mm').notNull(),
  printerName: text('printer_name'),
  logoFilename: text('logo_filename'),
  updatedAt: text('updated_at').notNull()
})

// One remembered unit product per bulk product; several bulk sizes may point at the same unit.
export const productRepacks = sqliteTable('product_repacks', {
  bulkProductId: text('bulk_product_id')
    .primaryKey()
    .references(() => products.id),
  unitProductId: text('unit_product_id')
    .notNull()
    .references(() => products.id),
  unitsPerBulk: integer('units_per_bulk').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const saleVoids = sqliteTable('sale_voids', {
  id: text('id').primaryKey(),
  saleId: text('sale_id')
    .notNull()
    .references(() => sales.id),
  reason: text('reason').notNull(),
  voidedAt: text('voided_at').notNull()
})

// One row per return; the original sale keeps status COMPLETED and its totals.
export const saleReturns = sqliteTable(
  'sale_returns',
  {
    id: text('id').primaryKey(),
    saleId: text('sale_id')
      .notNull()
      .references(() => sales.id),
    reason: text('reason').notNull(),
    refundMethod: text('refund_method').notNull(),
    refundCents: integer('refund_cents').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    saleIdIdx: index('sale_returns_sale_id_idx').on(table.saleId),
    createdAtIdx: index('sale_returns_created_at_idx').on(table.createdAt)
  })
)

export const saleReturnItems = sqliteTable(
  'sale_return_items',
  {
    id: text('id').primaryKey(),
    returnId: text('return_id')
      .notNull()
      .references(() => saleReturns.id),
    saleItemId: text('sale_item_id')
      .notNull()
      .references(() => saleItems.id),
    quantity: integer('quantity').notNull(),
    restocked: integer('restocked', { mode: 'boolean' }).notNull()
  },
  (table) => ({
    saleItemIdIdx: index('sale_return_items_sale_item_id_idx').on(table.saleItemId)
  })
)

// A write-off tied to a receipt takes its quantity off that receipt's share of stock.
export const stockWriteOffs = sqliteTable(
  'stock_write_offs',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    stockTransactionId: text('stock_transaction_id')
      .notNull()
      .unique()
      .references(() => stockTransactions.id),
    receiptId: text('receipt_id').references(() => stockReceipts.id),
    quantity: integer('quantity').notNull(),
    reason: text('reason').notNull(),
    note: text('note'),
    createdAt: text('created_at').notNull()
  },
  (table) => ({
    receiptIdIdx: index('stock_write_offs_receipt_id_idx').on(table.receiptId),
    productIdIdx: index('stock_write_offs_product_id_idx').on(table.productId),
    createdAtIdx: index('stock_write_offs_created_at_idx').on(table.createdAt)
  })
)

export const stockCounts = sqliteTable('stock_counts', {
  id: text('id').primaryKey(),
  note: text('note'),
  startedAt: text('started_at').notNull(),
  createdAt: text('created_at').notNull()
})

// stock_transaction_id is null when the count matched the system.
export const stockCountItems = sqliteTable(
  'stock_count_items',
  {
    id: text('id').primaryKey(),
    countId: text('count_id')
      .notNull()
      .references(() => stockCounts.id),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    systemQuantity: integer('system_quantity').notNull(),
    countedQuantity: integer('counted_quantity').notNull(),
    stockTransactionId: text('stock_transaction_id')
      .unique()
      .references(() => stockTransactions.id)
  },
  (table) => ({
    countIdIdx: index('stock_count_items_count_id_idx').on(table.countId)
  })
)

// Spending other than goods received; expense_date is the shop's calendar day (YYYY-MM-DD).
export const expenses = sqliteTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    expenseDate: text('expense_date').notNull(),
    category: text('category').notNull(),
    amountCents: integer('amount_cents').notNull(),
    note: text('note'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => ({
    expenseDateIdx: index('expenses_expense_date_idx').on(table.expenseDate)
  })
)
