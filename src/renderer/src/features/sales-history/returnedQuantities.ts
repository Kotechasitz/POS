import type { SaleRecord } from '../../../../shared/sale'

// How many of each bill line (sale_items.id) earlier returns already took back.
export function returnedQuantities(sale: SaleRecord): Map<string, number> {
  const returned = new Map<string, number>()
  for (const saleReturn of sale.returns ?? []) {
    for (const item of saleReturn.items) {
      returned.set(item.saleItemId, (returned.get(item.saleItemId) ?? 0) + item.quantity)
    }
  }
  return returned
}

// Completed bills only: a void bill cannot take a return.
export function canReturnItems(sale: SaleRecord): boolean {
  const returned = returnedQuantities(sale)
  return (
    sale.status === 'COMPLETED' &&
    sale.items.some((item) => item.quantity > (returned.get(item.id) ?? 0))
  )
}
