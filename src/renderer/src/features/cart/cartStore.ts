import { create } from 'zustand'
import { Money } from '../../../../shared/money'
import type { DiscountMode, HeldDiscount } from '../../../../shared/heldCart'

export interface CartItem {
  productId: string
  barcode: string
  name: string
  unitPriceCents: number
  stock: number
  quantity: number
  // Off the whole line, kept as typed so a percent follows quantity changes.
  discount?: HeldDiscount
}

export interface ScannedProduct {
  id: string
  barcode: string
  name: string
  priceCents: number
  stock: number
}

export type CartActionResult =
  { ok: true } | { ok: false; reason: 'out-of-stock' | 'not-found' | 'invalid' }

// A leading zero is rejected too: a scanned EAN-8 like 00000003 is not a quantity.
export function parseQuantity(input: string): number | null {
  const trimmed = input.trim()
  if (!/^[1-9]\d*$/.test(trimmed)) {
    return null
  }
  const quantity = Number(trimmed)
  return Number.isSafeInteger(quantity) ? quantity : null
}

interface CartState {
  items: CartItem[]
  addScannedProduct: (product: ScannedProduct) => CartActionResult
  incrementItem: (productId: string) => CartActionResult
  decrementItem: (productId: string) => void
  setQuantity: (productId: string, quantity: number) => CartActionResult
  removeItem: (productId: string) => void
  setLineDiscount: (productId: string, discount: HeldDiscount | null) => void
  clear: () => void
  restoreItems: (items: CartItem[]) => void
  syncStock: (productId: string, stock: number) => void
}

export const useCartStore = create<CartState>((set, get) => ({
  items: [],

  addScannedProduct: (product) => {
    const existing = get().items.find((item) => item.productId === product.id)

    if (existing) {
      if (existing.quantity + 1 > product.stock) {
        set({
          items: get().items.map((item) =>
            item.productId === product.id ? { ...item, stock: product.stock } : item
          )
        })
        return { ok: false, reason: 'out-of-stock' }
      }
      set({
        items: get().items.map((item) =>
          item.productId === product.id
            ? { ...item, quantity: item.quantity + 1, stock: product.stock }
            : item
        )
      })
      return { ok: true }
    }

    if (product.stock < 1) {
      return { ok: false, reason: 'out-of-stock' }
    }

    set({
      items: [
        ...get().items,
        {
          productId: product.id,
          barcode: product.barcode,
          name: product.name,
          unitPriceCents: product.priceCents,
          stock: product.stock,
          quantity: 1
        }
      ]
    })
    return { ok: true }
  },

  incrementItem: (productId) => {
    const item = get().items.find((i) => i.productId === productId)
    if (!item) {
      return { ok: false, reason: 'not-found' }
    }
    if (item.quantity + 1 > item.stock) {
      return { ok: false, reason: 'out-of-stock' }
    }
    set({
      items: get().items.map((i) =>
        i.productId === productId ? { ...i, quantity: i.quantity + 1 } : i
      )
    })
    return { ok: true }
  },

  decrementItem: (productId) => {
    set({
      items: get().items.map((item) =>
        item.productId === productId && item.quantity > 1
          ? { ...item, quantity: item.quantity - 1 }
          : item
      )
    })
  },

  setQuantity: (productId, quantity) => {
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      return { ok: false, reason: 'invalid' }
    }
    const item = get().items.find((i) => i.productId === productId)
    if (!item) {
      return { ok: false, reason: 'not-found' }
    }
    if (quantity > item.stock) {
      return { ok: false, reason: 'out-of-stock' }
    }
    set({
      items: get().items.map((i) => (i.productId === productId ? { ...i, quantity } : i))
    })
    return { ok: true }
  },

  removeItem: (productId) => {
    set({ items: get().items.filter((item) => item.productId !== productId) })
  },

  setLineDiscount: (productId, discount) => {
    set({
      items: get().items.map((item) => {
        if (item.productId !== productId) {
          return item
        }
        if (discount) {
          return { ...item, discount }
        }
        const withoutDiscount = { ...item }
        delete withoutDiscount.discount
        return withoutDiscount
      })
    })
  },

  clear: () => set({ items: [] }),

  restoreItems: (items) => set({ items }),

  syncStock: (productId, stock) => {
    set({
      items: get().items.map((item) =>
        item.productId === productId
          ? { ...item, stock, quantity: Math.min(item.quantity, stock) }
          : item
      )
    })
  }
}))

// A percent is turned into baht from the given base; only the resulting
// cents are sent with the sale. Null means the input is not a valid discount.
export function parseDiscount(mode: DiscountMode, input: string, baseCents: number): Money | null {
  if (input.trim().length === 0) {
    return Money.fromCents(0)
  }
  if (mode === 'BAHT') {
    return Money.parseBaht(input)
  }
  const percent = Money.parsePercent(input)
  return percent === null ? null : Money.fromCents(baseCents).percentOf(percent)
}

// Before any discount.
export function lineTotalCents(item: CartItem): number {
  return Money.fromCents(item.unitPriceCents).multiply(item.quantity).cents
}

// Never more than the line, so a baht discount left over from a larger
// quantity can't make a total negative; an unreadable input counts as none.
export function lineDiscountCents(item: CartItem): number {
  if (!item.discount) {
    return 0
  }
  const lineCents = lineTotalCents(item)
  const discount = parseDiscount(item.discount.mode, item.discount.input, lineCents)
  return discount ? Math.min(discount.cents, lineCents) : 0
}

export function lineNetCents(item: CartItem): number {
  const discount = Money.fromCents(lineDiscountCents(item))
  return Money.fromCents(lineTotalCents(item)).subtract(discount).cents
}

// After line discounts: the base for the bill discount and the member discount.
export function cartTotalCents(items: CartItem[]): number {
  return items.reduce(
    (total, item) => total.add(Money.fromCents(lineNetCents(item))),
    Money.fromCents(0)
  ).cents
}

// The first line whose typed discount is more than the line now costs.
export function overDiscountedLine(items: CartItem[]): CartItem | undefined {
  return items.find((item) => {
    if (!item.discount) {
      return false
    }
    const lineCents = lineTotalCents(item)
    const discount = parseDiscount(item.discount.mode, item.discount.input, lineCents)
    return discount !== null && discount.cents > lineCents
  })
}
