import { create } from 'zustand'
import type { CartItem } from './cartStore'
import type { MemberRecord } from '../../../../shared/member'

export type DiscountMode = 'BAHT' | 'PERCENT'

// What the cashier typed, kept raw so resuming restores the field exactly.
export interface HeldDiscount {
  mode: DiscountMode
  input: string
}

// The member attached to the cart; only what the POS shows and sends.
export type CartMember = Pick<MemberRecord, 'id' | 'name' | 'phone'>

export interface HeldCart {
  id: string
  label: string | null
  items: CartItem[]
  discount: HeldDiscount
  member: CartMember | null
  heldAt: string
}

interface HeldCartsState {
  heldCarts: HeldCart[]
  hold: (
    items: CartItem[],
    label: string,
    discount: HeldDiscount,
    member?: CartMember | null
  ) => void
  discard: (id: string) => void
}

export const useHeldCartsStore = create<HeldCartsState>((set, get) => ({
  heldCarts: [],

  hold: (items, label, discount, member = null) => {
    const trimmed = label.trim()
    set({
      heldCarts: [
        ...get().heldCarts,
        {
          id: crypto.randomUUID(),
          label: trimmed.length > 0 ? trimmed : null,
          items,
          discount,
          member,
          heldAt: new Date().toISOString()
        }
      ]
    })
  },

  discard: (id) => {
    set({ heldCarts: get().heldCarts.filter((held) => held.id !== id) })
  }
}))
