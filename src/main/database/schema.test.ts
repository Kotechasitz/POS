import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { products } from './schema'

describe('database schema', () => {
  it('creates every table', () => {
    const sqlite = new Database(':memory:')
    const db = drizzle(sqlite)
    migrate(db, { migrationsFolder: './drizzle' })

    const tables = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'"
      )
      .all()
      .map((row) => (row as { name: string }).name)
      .sort()

    expect(tables).toEqual([
      'categories',
      'expenses',
      'held_carts',
      'members',
      'product_repacks',
      'products',
      'receipt_settings',
      'sale_items',
      'sale_return_items',
      'sale_returns',
      'sale_voids',
      'sales',
      'stock_count_items',
      'stock_counts',
      'stock_receipts',
      'stock_transactions',
      'stock_write_offs'
    ])
    sqlite.close()
  })

  it('indexes write-offs by lot, product and date, count lines by count, and links each to one ledger row', () => {
    const sqlite = new Database(':memory:')
    migrate(drizzle(sqlite), { migrationsFolder: './drizzle' })
    const planOf = (query: string): string =>
      sqlite
        .prepare(`EXPLAIN QUERY PLAN ${query}`)
        .all('x')
        .map((row) => (row as { detail: string }).detail)
        .join(' ')

    expect(planOf('SELECT * FROM stock_write_offs WHERE receipt_id = ?')).toContain(
      'USING INDEX stock_write_offs_receipt_id_idx'
    )
    expect(planOf('SELECT * FROM stock_write_offs WHERE product_id = ?')).toContain(
      'USING INDEX stock_write_offs_product_id_idx'
    )
    expect(planOf('SELECT * FROM stock_write_offs WHERE created_at >= ?')).toContain(
      'USING INDEX stock_write_offs_created_at_idx'
    )
    expect(planOf('SELECT * FROM stock_count_items WHERE count_id = ?')).toContain(
      'USING INDEX stock_count_items_count_id_idx'
    )

    sqlite.exec(
      "INSERT INTO products (id, barcode, name, price_cents, created_at, updated_at) VALUES ('p1', '1', 'A', 100, 'x', 'x');" +
        "INSERT INTO stock_transactions (id, product_id, type, quantity, created_at) VALUES ('t1', 'p1', 'WRITE_OFF', -1, 'x');" +
        "INSERT INTO stock_counts (id, started_at, created_at) VALUES ('c1', 'x', 'x')"
    )
    const writeOff = sqlite.prepare(
      "INSERT INTO stock_write_offs (id, product_id, stock_transaction_id, quantity, reason, created_at) VALUES (?, 'p1', 't1', 1, 'DAMAGED', 'x')"
    )
    writeOff.run('w1')
    expect(() => writeOff.run('w2')).toThrow(
      /UNIQUE constraint failed: stock_write_offs.stock_transaction_id/
    )
    const countItem = sqlite.prepare(
      "INSERT INTO stock_count_items (id, count_id, product_id, system_quantity, counted_quantity, stock_transaction_id) VALUES (?, 'c1', 'p1', 1, 0, ?)"
    )
    countItem.run('i1', 't1')
    expect(() => countItem.run('i2', 't1')).toThrow(
      /UNIQUE constraint failed: stock_count_items.stock_transaction_id/
    )
    // Lines with no difference have no ledger row; several of them are allowed.
    countItem.run('i3', null)
    countItem.run('i4', null)
    sqlite.close()
  })

  it('indexes stock_transactions by product_id for the per-product history read', () => {
    const sqlite = new Database(':memory:')
    migrate(drizzle(sqlite), { migrationsFolder: './drizzle' })

    const plan = sqlite
      .prepare('EXPLAIN QUERY PLAN SELECT * FROM stock_transactions WHERE product_id = ?')
      .all('p1')
      .map((row) => (row as { detail: string }).detail)

    expect(plan.join(' ')).toContain('USING INDEX stock_transactions_product_id_idx')
    sqlite.close()
  })

  it('indexes stock_receipts by product_id and allows one receipt per ledger row', () => {
    const sqlite = new Database(':memory:')
    migrate(drizzle(sqlite), { migrationsFolder: './drizzle' })

    const plan = sqlite
      .prepare('EXPLAIN QUERY PLAN SELECT * FROM stock_receipts WHERE product_id = ?')
      .all('p1')
      .map((row) => (row as { detail: string }).detail)
    expect(plan.join(' ')).toContain('USING INDEX stock_receipts_product_id_idx')

    sqlite.exec(
      "INSERT INTO products (id, barcode, name, price_cents, created_at, updated_at) VALUES ('p1', '1', 'A', 100, 'x', 'x');" +
        "INSERT INTO stock_transactions (id, product_id, type, quantity, created_at) VALUES ('t1', 'p1', 'RECEIVE', 1, 'x')"
    )
    const insert = sqlite.prepare(
      "INSERT INTO stock_receipts (id, product_id, stock_transaction_id, quantity, source, received_at) VALUES (?, 'p1', 't1', 1, 'RECEIVE', 'x')"
    )
    insert.run('r1')
    expect(() => insert.run('r2')).toThrow(
      /UNIQUE constraint failed: stock_receipts.stock_transaction_id/
    )
    sqlite.close()
  })

  it('indexes expenses by expense_date', () => {
    const sqlite = new Database(':memory:')
    migrate(drizzle(sqlite), { migrationsFolder: './drizzle' })

    const plan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT * FROM expenses WHERE expense_date >= ? AND expense_date <= ?'
      )
      .all('2026-12-01', '2026-12-31')
      .map((row) => (row as { detail: string }).detail)

    expect(plan.join(' ')).toContain('USING INDEX expenses_expense_date_idx')
    sqlite.close()
  })

  it('indexes sales by member_id', () => {
    const sqlite = new Database(':memory:')
    migrate(drizzle(sqlite), { migrationsFolder: './drizzle' })

    const plan = sqlite
      .prepare('EXPLAIN QUERY PLAN SELECT * FROM sales WHERE member_id = ?')
      .all('m1')
      .map((row) => (row as { detail: string }).detail)

    expect(plan.join(' ')).toContain('USING INDEX sales_member_id_idx')
    sqlite.close()
  })

  it('indexes returns by sale and by date, and return lines by bill line', () => {
    const sqlite = new Database(':memory:')
    migrate(drizzle(sqlite), { migrationsFolder: './drizzle' })
    const planOf = (query: string): string =>
      sqlite
        .prepare(`EXPLAIN QUERY PLAN ${query}`)
        .all('x')
        .map((row) => (row as { detail: string }).detail)
        .join(' ')

    expect(planOf('SELECT * FROM sale_returns WHERE sale_id = ?')).toContain(
      'USING INDEX sale_returns_sale_id_idx'
    )
    expect(planOf('SELECT * FROM sale_returns WHERE created_at >= ?')).toContain(
      'USING INDEX sale_returns_created_at_idx'
    )
    expect(planOf('SELECT * FROM sale_return_items WHERE sale_item_id = ?')).toContain(
      'USING INDEX sale_return_items_sale_item_id_idx'
    )
    sqlite.close()
  })

  it('rejects a duplicate bill number', () => {
    const sqlite = new Database(':memory:')
    migrate(drizzle(sqlite), { migrationsFolder: './drizzle' })
    const insert = sqlite.prepare(
      "INSERT INTO sales (id, total_cents, bill_number, created_at) VALUES (?, 100, ?, '2026-01-01')"
    )
    insert.run('s1', 1)

    expect(() => insert.run('s2', 1)).toThrow(/UNIQUE constraint failed: sales.bill_number/)

    sqlite.close()
  })

  it('adds a line discount to sale_items that defaults to 0', () => {
    const sqlite = new Database(':memory:')
    migrate(drizzle(sqlite), { migrationsFolder: './drizzle' })
    const column = (
      sqlite.prepare('PRAGMA table_info(sale_items)').all() as {
        name: string
        notnull: number
        dflt_value: string
      }[]
    ).find((c) => c.name === 'discount_cents')
    expect(column).toMatchObject({ notnull: 1, dflt_value: '0' })
    sqlite.close()
  })

  it('rejects a duplicate barcode', () => {
    const sqlite = new Database(':memory:')
    const db = drizzle(sqlite)
    migrate(db, { migrationsFolder: './drizzle' })

    const now = new Date().toISOString()
    db.insert(products)
      .values({
        id: 'p1',
        barcode: '8850001',
        name: 'Water',
        priceCents: 1000,
        stock: 10,
        isActive: true,
        createdAt: now,
        updatedAt: now
      })
      .run()

    expect(() =>
      db
        .insert(products)
        .values({
          id: 'p2',
          barcode: '8850001',
          name: 'Water 2',
          priceCents: 1200,
          stock: 5,
          isActive: true,
          createdAt: now,
          updatedAt: now
        })
        .run()
    ).toThrow(/UNIQUE constraint failed/)

    sqlite.close()
  })
})
