import { describe, it, expect, beforeEach } from 'vitest'
import {
  useCartStore,
  lineTotalCents,
  lineDiscountCents,
  lineNetCents,
  cartTotalCents,
  overDiscountedLine,
  parseDiscount,
  parseQuantity
} from './cartStore'

const coke = { id: '1', barcode: '111', name: 'Coke', priceCents: 2000, stock: 5 }
const water = { id: '2', barcode: '222', name: 'Water', priceCents: 1000, stock: 1 }

describe('useCartStore', () => {
  beforeEach(() => {
    useCartStore.setState({ items: [] })
  })

  it('adds a newly scanned product as a quantity-1 line', () => {
    const result = useCartStore.getState().addScannedProduct(coke)
    expect(result).toEqual({ ok: true })
    expect(useCartStore.getState().items).toEqual([
      { productId: '1', barcode: '111', name: 'Coke', unitPriceCents: 2000, stock: 5, quantity: 1 }
    ])
  })

  it('increments quantity when the same product is scanned again', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().addScannedProduct(coke)
    expect(useCartStore.getState().items[0].quantity).toBe(2)
    expect(useCartStore.getState().items).toHaveLength(1)
  })

  it("rejects adding beyond the product's available stock", () => {
    for (let i = 0; i < water.stock; i++) {
      useCartStore.getState().addScannedProduct(water)
    }
    const result = useCartStore.getState().addScannedProduct(water)
    expect(result).toEqual({ ok: false, reason: 'out-of-stock' })
    expect(useCartStore.getState().items[0].quantity).toBe(1)
  })

  it('rejects scanning a product that is already out of stock', () => {
    const result = useCartStore.getState().addScannedProduct({ ...water, stock: 0 })
    expect(result).toEqual({ ok: false, reason: 'out-of-stock' })
    expect(useCartStore.getState().items).toHaveLength(0)
  })

  it('snapshots the price at add time and keeps it on repeat scans even if price changes', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().addScannedProduct({ ...coke, priceCents: 9999 })
    expect(useCartStore.getState().items[0].unitPriceCents).toBe(2000)
  })

  it('incrementItem respects the stored stock ceiling', () => {
    useCartStore.getState().addScannedProduct(water)
    const result = useCartStore.getState().incrementItem('2')
    expect(result).toEqual({ ok: false, reason: 'out-of-stock' })
    expect(useCartStore.getState().items[0].quantity).toBe(1)
  })

  it('incrementItem reports not-found for a product not in the cart', () => {
    const result = useCartStore.getState().incrementItem('does-not-exist')
    expect(result).toEqual({ ok: false, reason: 'not-found' })
  })

  it('decrementItem never goes below quantity 1', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().decrementItem('1')
    expect(useCartStore.getState().items[0].quantity).toBe(1)
  })

  it('setQuantity sets a quantity within stock and rejects, without clamping, anything else', () => {
    useCartStore.getState().addScannedProduct(coke)
    expect(useCartStore.getState().setQuantity('1', 3)).toEqual({ ok: true })
    expect(useCartStore.getState().setQuantity('1', 999)).toEqual({
      ok: false,
      reason: 'out-of-stock'
    })
    expect(useCartStore.getState().setQuantity('1', 0)).toEqual({ ok: false, reason: 'invalid' })
    expect(useCartStore.getState().setQuantity('1', 1.5)).toEqual({ ok: false, reason: 'invalid' })
    expect(useCartStore.getState().items[0].quantity).toBe(3)
  })

  it('setQuantity accepts exactly the stock and reports a product not in the cart', () => {
    useCartStore.getState().addScannedProduct(coke)
    expect(useCartStore.getState().setQuantity('1', 5)).toEqual({ ok: true })
    expect(useCartStore.getState().items[0].quantity).toBe(5)
    expect(useCartStore.getState().setQuantity('nope', 1)).toEqual({
      ok: false,
      reason: 'not-found'
    })
  })

  it('parseQuantity accepts only a plain positive whole number', () => {
    expect(parseQuantity('12')).toBe(12)
    expect(parseQuantity(' 3 ')).toBe(3)
    for (const bad of ['', '0', '012', '00000012', '1.5', '-1', '1e2', 'abc']) {
      expect(parseQuantity(bad)).toBeNull()
    }
    expect(parseQuantity('8850999320014885099932001488509993')).toBeNull()
  })

  it('removeItem deletes the line entirely', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().removeItem('1')
    expect(useCartStore.getState().items).toHaveLength(0)
  })

  it('clear empties the cart', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().addScannedProduct(water)
    useCartStore.getState().clear()
    expect(useCartStore.getState().items).toHaveLength(0)
  })

  it('restoreItems replaces the entire cart with the given items', () => {
    useCartStore.setState({
      items: [
        { productId: '1', barcode: '111', name: 'Coke', unitPriceCents: 2000, stock: 5, quantity: 1 }
      ]
    })

    const restored = [
      { productId: '2', barcode: '222', name: 'Water', unitPriceCents: 1000, stock: 3, quantity: 2 }
    ]
    useCartStore.getState().restoreItems(restored)

    expect(useCartStore.getState().items).toEqual(restored)
  })

  it('computes line and cart totals using integer-cents money math', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().incrementItem('1')
    useCartStore.getState().addScannedProduct(water)

    const items = useCartStore.getState().items
    expect(lineTotalCents(items[0])).toBe(4000)
    expect(cartTotalCents(items)).toBe(5000)
  })

  it('syncStock updates the cached stock and clamps quantity down if it now exceeds the new stock', () => {
    useCartStore.getState().addScannedProduct(coke) // stock 5, quantity 1
    useCartStore.getState().incrementItem('1')
    useCartStore.getState().incrementItem('1')
    useCartStore.getState().incrementItem('1') // quantity 4, stock still cached as 5

    useCartStore.getState().syncStock('1', 2)

    expect(useCartStore.getState().items[0].stock).toBe(2)
    expect(useCartStore.getState().items[0].quantity).toBe(2)
  })

  it('addScannedProduct refreshes cached stock on a rejected rescan, not just an accepted one', () => {
    useCartStore.getState().addScannedProduct(water) // stock 1, quantity 1
    const result = useCartStore.getState().addScannedProduct(water) // still stock 1 -> rejected

    expect(result).toEqual({ ok: false, reason: 'out-of-stock' })
    expect(useCartStore.getState().items[0].stock).toBe(1)

    // Now simulate stock having increased in the DB since the last scan/reject —
    // rescanning should refresh the cached stock even though this attempt also rejects.
    const rescanResult = useCartStore.getState().addScannedProduct({ ...water, stock: 1 })
    expect(rescanResult).toEqual({ ok: false, reason: 'out-of-stock' })
    expect(useCartStore.getState().items[0].stock).toBe(1)
  })

  it('nets line discounts into the cart total', () => {
    useCartStore.getState().addScannedProduct(coke) // 2000
    useCartStore.getState().setQuantity('1', 3) // 6000
    useCartStore.getState().setLineDiscount('1', { mode: 'PERCENT', input: '10' })
    const [item] = useCartStore.getState().items
    expect(lineTotalCents(item)).toBe(6000)
    expect(lineDiscountCents(item)).toBe(600)
    expect(lineNetCents(item)).toBe(5400)
    expect(cartTotalCents([item])).toBe(5400)
  })

  it('clamps a baht discount that no longer fits the line and reports it', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().setQuantity('1', 3)
    useCartStore.getState().setLineDiscount('1', { mode: 'BAHT', input: '50' })
    expect(overDiscountedLine(useCartStore.getState().items)).toBeUndefined()

    useCartStore.getState().setQuantity('1', 1) // line 2000, discount 5000
    const items = useCartStore.getState().items
    expect(lineDiscountCents(items[0])).toBe(2000)
    expect(cartTotalCents(items)).toBe(0)
    expect(overDiscountedLine(items)?.productId).toBe('1')
  })

  it('recomputes a percent discount when the quantity changes', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().setLineDiscount('1', { mode: 'PERCENT', input: '50' })
    useCartStore.getState().setQuantity('1', 3)
    const items = useCartStore.getState().items
    expect(lineDiscountCents(items[0])).toBe(3000)
    expect(overDiscountedLine(items)).toBeUndefined()
  })

  it('counts an unreadable discount as no discount', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().setLineDiscount('1', { mode: 'BAHT', input: 'abc' })
    const items = useCartStore.getState().items
    expect(lineDiscountCents(items[0])).toBe(0)
    expect(cartTotalCents(items)).toBe(2000)
    expect(overDiscountedLine(items)).toBeUndefined()
  })

  it('removes the discount with setLineDiscount(null)', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().addScannedProduct(water)
    useCartStore.getState().setLineDiscount('1', { mode: 'BAHT', input: '5' })
    useCartStore.getState().setLineDiscount('1', null)
    const items = useCartStore.getState().items
    expect(items[0]).not.toHaveProperty('discount')
    expect(items[1]).not.toHaveProperty('discount')
    expect(cartTotalCents(items)).toBe(3000)
  })

  it('keeps the discount when the same product is scanned again', () => {
    useCartStore.getState().addScannedProduct(coke)
    useCartStore.getState().setLineDiscount('1', { mode: 'BAHT', input: '5' })
    useCartStore.getState().addScannedProduct(coke)
    const [item] = useCartStore.getState().items
    expect(item.discount).toEqual({ mode: 'BAHT', input: '5' })
    expect(lineNetCents(item)).toBe(3500)
  })

  it('parseDiscount reads baht as is and a percent of the given base', () => {
    expect(parseDiscount('BAHT', '', 6000)?.cents).toBe(0)
    expect(parseDiscount('BAHT', '12.5', 6000)?.cents).toBe(1250)
    expect(parseDiscount('PERCENT', '12.5', 1999)?.cents).toBe(250)
    expect(parseDiscount('PERCENT', '101', 6000)).toBeNull()
    expect(parseDiscount('BAHT', '-1', 6000)).toBeNull()
  })
})
