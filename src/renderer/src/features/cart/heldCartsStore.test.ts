import { describe, it, expect, beforeEach } from 'vitest'
import { useHeldCartsStore, type HeldDiscount } from './heldCartsStore'
import type { CartItem } from './cartStore'

const noDiscount: HeldDiscount = { mode: 'BAHT', input: '' }

const coke: CartItem = {
  productId: '1',
  barcode: '111',
  name: 'Coke',
  unitPriceCents: 2000,
  stock: 5,
  quantity: 2
}

describe('heldCartsStore', () => {
  beforeEach(() => {
    useHeldCartsStore.setState({ heldCarts: [] })
  })

  it('holds a cart with a trimmed label', () => {
    useHeldCartsStore.getState().hold([coke], '  Table 4  ', noDiscount)

    const held = useHeldCartsStore.getState().heldCarts
    expect(held).toHaveLength(1)
    expect(held[0].label).toBe('Table 4')
    expect(held[0].items).toEqual([coke])
    expect(held[0].id).toBeDefined()
    expect(held[0].heldAt).toBeDefined()
  })

  it('holds a cart with a null label when no label is given', () => {
    useHeldCartsStore.getState().hold([coke], '', noDiscount)

    expect(useHeldCartsStore.getState().heldCarts[0].label).toBeNull()
  })

  it('holds a cart with a null label when the label is only whitespace', () => {
    useHeldCartsStore.getState().hold([coke], '   ', noDiscount)

    expect(useHeldCartsStore.getState().heldCarts[0].label).toBeNull()
  })

  it('holds multiple carts independently', () => {
    useHeldCartsStore.getState().hold([coke], 'First', noDiscount)
    useHeldCartsStore.getState().hold([coke], 'Second', noDiscount)

    expect(useHeldCartsStore.getState().heldCarts).toHaveLength(2)
    expect(useHeldCartsStore.getState().heldCarts.map((h) => h.label)).toEqual(['First', 'Second'])
  })

  it('discards a held cart by id', () => {
    useHeldCartsStore.getState().hold([coke], 'First', noDiscount)
    const id = useHeldCartsStore.getState().heldCarts[0].id

    useHeldCartsStore.getState().discard(id)

    expect(useHeldCartsStore.getState().heldCarts).toHaveLength(0)
  })

  it('does nothing when discarding an id that does not exist', () => {
    useHeldCartsStore.getState().hold([coke], 'First', noDiscount)

    useHeldCartsStore.getState().discard('does-not-exist')

    expect(useHeldCartsStore.getState().heldCarts).toHaveLength(1)
  })

  it('holds a cart with its fixed-baht discount exactly as typed', () => {
    useHeldCartsStore.getState().hold([coke], 'Table 4', { mode: 'BAHT', input: '5.50' })

    expect(useHeldCartsStore.getState().heldCarts[0].discount).toEqual({
      mode: 'BAHT',
      input: '5.50'
    })
  })

  it('holds a cart with its percent discount mode and raw input', () => {
    useHeldCartsStore.getState().hold([coke], 'Table 4', { mode: 'PERCENT', input: '12.5' })

    expect(useHeldCartsStore.getState().heldCarts[0].discount).toEqual({
      mode: 'PERCENT',
      input: '12.5'
    })
  })

  it('holds a cart with no discount typed', () => {
    useHeldCartsStore.getState().hold([coke], 'Table 4', noDiscount)

    expect(useHeldCartsStore.getState().heldCarts[0].discount).toEqual(noDiscount)
  })

  it('holds a cart with its member', () => {
    const member = { id: 'm-1', name: 'Somchai', phone: '0812345678' }
    useHeldCartsStore.getState().hold([coke], 'Table 4', noDiscount, member)

    expect(useHeldCartsStore.getState().heldCarts[0].member).toEqual(member)
  })

  it('holds a cart with no member as null', () => {
    useHeldCartsStore.getState().hold([coke], 'Table 4', noDiscount)

    expect(useHeldCartsStore.getState().heldCarts[0].member).toBeNull()
  })
})
