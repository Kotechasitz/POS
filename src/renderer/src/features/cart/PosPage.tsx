import { useCallback, useEffect, useMemo, useState } from 'react'
import { useCartStore, cartTotalCents } from './cartStore'
import { useBarcodeScan } from './useBarcodeScan'
import { useCompleteSale } from './useCompleteSale'
import CartTable from './CartTable'
import ProductGrid from './ProductGrid'
import PaymentMethodModal from './PaymentMethodModal'
import { useHeldCartsStore, type CartMember, type DiscountMode } from './heldCartsStore'
import HoldCartModal from './HoldCartModal'
import HeldCartsModal from './HeldCartsModal'
import MemberField from './MemberField'
import { useProducts } from '../products/useProducts'
import { useCategories } from '../categories/useCategories'
import { Money } from '../../../../shared/money'
import { MEMBER_DISCOUNT_PERCENT, memberDiscountCents } from '../../../../shared/member'
import type { PaymentMethod } from '../../../../shared/sale'
import type { ProductRecord } from '../../../../shared/product'

function PosPage(): React.JSX.Element {
  const items = useCartStore((state) => state.items)
  const incrementItem = useCartStore((state) => state.incrementItem)
  const decrementItem = useCartStore((state) => state.decrementItem)
  const removeItem = useCartStore((state) => state.removeItem)
  const clear = useCartStore((state) => state.clear)
  const { inputRef, value, setValue, error, handleKeyDown, scan, clearError } = useBarcodeScan()
  const { products } = useProducts()
  const { categories } = useCategories()
  const [selectedCategoryId, setSelectedCategoryId] = useState('')
  const {
    completing,
    error: saleError,
    completeSale,
    clearError: clearSaleError
  } = useCompleteSale()
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const heldCarts = useHeldCartsStore((state) => state.heldCarts)
  const holdCart = useHeldCartsStore((state) => state.hold)
  const discardHeldCart = useHeldCartsStore((state) => state.discard)
  const restoreItems = useCartStore((state) => state.restoreItems)
  const [showHoldModal, setShowHoldModal] = useState(false)
  const [showHeldCartsModal, setShowHeldCartsModal] = useState(false)
  const [heldCartsError, setHeldCartsError] = useState<string | null>(null)
  const [discountMode, setDiscountMode] = useState<DiscountMode>('BAHT')
  const [discountInput, setDiscountInput] = useState('')
  const [discountError, setDiscountError] = useState<string | null>(null)
  const [member, setMember] = useState<CartMember | null>(null)
  // Bumped to remount MemberField, dropping a half-typed phone or name.
  const [memberFieldKey, setMemberFieldKey] = useState(0)

  const subtotalCents = cartTotalCents(items)
  const isPercentMode = discountMode === 'PERCENT'
  const discountPercent = isPercentMode ? Money.parsePercent(discountInput) : null
  // A percent is turned into baht here, from the current subtotal; only the
  // resulting cents are sent with the sale.
  const parsedDiscount =
    discountInput.trim().length === 0
      ? Money.fromCents(0)
      : !isPercentMode
        ? Money.parseBaht(discountInput)
        : discountPercent === null
          ? null
          : Money.fromCents(subtotalCents).percentOf(discountPercent)
  // Clamp for display only — the actual reject-if-too-large validation runs
  // on Finish Sale click, below. This just keeps the live Total display
  // from ever showing a negative number while the cashier is still typing.
  const displayDiscountCents = parsedDiscount ? Math.min(parsedDiscount.cents, subtotalCents) : 0
  // Preview only: the main process recomputes it from the member id.
  const displayMemberDiscountCents = member
    ? memberDiscountCents(subtotalCents, displayDiscountCents)
    : 0
  const totalCents = useMemo(
    () =>
      Money.fromCents(subtotalCents)
        .subtract(Money.fromCents(displayDiscountCents))
        .subtract(Money.fromCents(displayMemberDiscountCents)).cents,
    [subtotalCents, displayDiscountCents, displayMemberDiscountCents]
  )

  function handleBarcodeKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Enter' && value.trim().length > 0) {
      if (successMessage) {
        setSuccessMessage(null)
      }
      if (error) {
        clearError()
      }
      if (saleError) {
        clearSaleError()
      }
    }
    handleKeyDown(event)
  }

  function resetDiscount(mode: DiscountMode = 'BAHT', input = ''): void {
    setDiscountMode(mode)
    setDiscountInput(input)
    setDiscountError(null)
  }

  function handleDiscountModeClick(mode: DiscountMode): void {
    if (mode !== discountMode) {
      resetDiscount(mode)
    }
  }

  function resetMember(restored: CartMember | null = null): void {
    setMember(restored)
    setMemberFieldKey((key) => key + 1)
  }

  function handleMemberAttach(attached: CartMember): void {
    setMember(attached)
    inputRef.current?.focus()
  }

  function handleMemberRemove(): void {
    setMember(null)
    inputRef.current?.focus()
  }

  function handleMemberNotFound(): void {
    inputRef.current?.focus()
  }

  function handleClearCart(): void {
    clear()
    clearSaleError()
    resetDiscount()
    resetMember()
  }

  const handleFinishSaleClick = useCallback((): void => {
    if (discountInput.trim().length > 0) {
      if (!parsedDiscount) {
        setDiscountError(
          isPercentMode
            ? 'Discount must be a percentage between 0 and 100'
            : 'Discount must be a non-negative number'
        )
        return
      }
      if (parsedDiscount.cents > subtotalCents) {
        setDiscountError('Discount cannot exceed the subtotal')
        return
      }
    }
    setDiscountError(null)
    setShowPaymentModal(true)
  }, [discountInput, parsedDiscount, subtotalCents, isPercentMode])

  useEffect(() => {
    let cancelled = false

    async function reconcileStock(): Promise<void> {
      const currentItems = useCartStore.getState().items
      for (const item of currentItems) {
        const fresh = await window.api.products.getByBarcode(item.barcode)
        if (!cancelled && fresh) {
          useCartStore.getState().syncStock(item.productId, fresh.stock)
        }
      }
    }

    reconcileStock()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'F12') {
        return
      }
      event.preventDefault()
      if (
        items.length === 0 ||
        completing ||
        showPaymentModal ||
        showHoldModal ||
        showHeldCartsModal
      ) {
        return
      }
      handleFinishSaleClick()
    }
    document.addEventListener('keydown', handleGlobalKeyDown)
    return () => document.removeEventListener('keydown', handleGlobalKeyDown)
  }, [
    items.length,
    completing,
    showPaymentModal,
    showHoldModal,
    showHeldCartsModal,
    handleFinishSaleClick
  ])

  const isAnyModalOpen = showPaymentModal || showHoldModal || showHeldCartsModal

  // The scan input is disabled while the payment modal is open, which blurs
  // it; put focus back once every modal is closed so the next scan lands.
  useEffect(() => {
    if (!isAnyModalOpen) {
      inputRef.current?.focus()
    }
  }, [isAnyModalOpen, inputRef])

  // A barcode scanner types into whatever has focus. Move a printable key to
  // the scan field (unless the cashier is typing elsewhere) so the digits and
  // the trailing Enter don't press a focused button instead.
  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent): void {
      if (
        isAnyModalOpen ||
        event.key.length !== 1 ||
        event.key === ' ' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return
      }
      const active = document.activeElement
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      ) {
        return
      }
      inputRef.current?.focus()
    }
    document.addEventListener('keydown', handleGlobalKeyDown)
    return () => document.removeEventListener('keydown', handleGlobalKeyDown)
  }, [isAnyModalOpen, inputRef])

  async function handleSelectProductTile(product: ProductRecord): Promise<void> {
    await scan(product.barcode)
  }

  async function handleSelectPaymentMethod(method: PaymentMethod): Promise<void> {
    const sale = await completeSale(method, parsedDiscount?.cents ?? 0, member?.id ?? null)
    setShowPaymentModal(false)
    if (sale) {
      setSuccessMessage(`Sale completed — ${Money.fromCents(sale.totalCents).format()}`)
      resetDiscount()
      resetMember()
    }
  }

  function handleCancelPaymentModal(): void {
    setShowPaymentModal(false)
  }

  function handleHoldClick(): void {
    setShowHoldModal(true)
  }

  function handleHoldConfirm(label: string): void {
    holdCart(items, label, { mode: discountMode, input: discountInput }, member)
    clear()
    resetDiscount()
    resetMember()
    setShowHoldModal(false)
  }

  function handleHoldCancel(): void {
    setShowHoldModal(false)
  }

  function handleShowHeldCarts(): void {
    setHeldCartsError(null)
    setShowHeldCartsModal(true)
  }

  function handleResumeHeldCart(id: string): void {
    if (items.length > 0) {
      setHeldCartsError('Finish, clear, or hold your current cart before resuming a held one.')
      return
    }
    const held = heldCarts.find((heldCart) => heldCart.id === id)
    if (!held) {
      return
    }
    restoreItems(held.items)
    resetDiscount(held.discount.mode, held.discount.input)
    resetMember(held.member)
    discardHeldCart(id)
    setShowHeldCartsModal(false)
  }

  function handleDiscardHeldCart(id: string): void {
    discardHeldCart(id)
    setHeldCartsError(null)
  }

  function handleCloseHeldCarts(): void {
    setShowHeldCartsModal(false)
  }

  return (
    <div className="products-page pos-page">
      <h1 className="sr-only">POS</h1>

      <div className="pos-main">
        <div className="scan-field">
          <label htmlFor="barcode-scan">Barcode</label>
          <input
            id="barcode-scan"
            ref={inputRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleBarcodeKeyDown}
            placeholder="Scan or type a barcode, then press Enter"
            autoComplete="off"
            disabled={showPaymentModal}
          />
        </div>

        {(error || saleError || discountError) && !successMessage && (
          <p role="alert" className="alert alert-danger">
            {error ?? saleError ?? discountError}
          </p>
        )}

        {successMessage && (
          <p role="status" className="alert alert-success">
            {successMessage}
          </p>
        )}

        <ProductGrid
          products={products}
          categories={categories}
          selectedCategoryId={selectedCategoryId}
          onSelectCategory={setSelectedCategoryId}
          onSelectProduct={handleSelectProductTile}
          disabled={showPaymentModal}
        />
      </div>

      <aside className="pos-cart-panel" aria-labelledby="pos-cart-title">
        <h2 id="pos-cart-title" className="pos-cart-title">
          Cart
        </h2>

        <div className="products-card pos-cart-body">
          <CartTable
            items={items}
            onIncrement={incrementItem}
            onDecrement={decrementItem}
            onRemove={removeItem}
            disabled={showPaymentModal}
          />
        </div>

        <div className="pos-checkout">
          <MemberField
            key={memberFieldKey}
            member={member}
            disabled={showPaymentModal}
            onAttach={handleMemberAttach}
            onRemove={handleMemberRemove}
            onNotFound={handleMemberNotFound}
          />

          <div className="field pos-discount-field">
            <div className="pos-discount-label-row">
              <label htmlFor="pos-discount">
                {isPercentMode ? 'Discount (%)' : 'Discount (Baht)'}
              </label>
              {isPercentMode && discountPercent !== null && parsedDiscount && (
                <span aria-label="Discount amount">{`−${parsedDiscount.format()}`}</span>
              )}
            </div>
            <div className="pos-discount-row">
              <input
                id="pos-discount"
                type="number"
                step="0.01"
                min="0"
                max={isPercentMode ? '100' : undefined}
                value={discountInput}
                onChange={(e) => {
                  setDiscountInput(e.target.value)
                  setDiscountError(null)
                }}
                disabled={showPaymentModal}
              />
              <div className="qty-stepper" role="group" aria-label="Discount type">
                <button
                  type="button"
                  className={`btn btn-icon ${isPercentMode ? 'btn-secondary' : 'btn-primary'}`}
                  aria-pressed={!isPercentMode}
                  aria-label="Discount in baht"
                  onClick={() => handleDiscountModeClick('BAHT')}
                  disabled={showPaymentModal}
                >
                  ฿
                </button>
                <button
                  type="button"
                  className={`btn btn-icon ${isPercentMode ? 'btn-primary' : 'btn-secondary'}`}
                  aria-pressed={isPercentMode}
                  aria-label="Discount in percent"
                  onClick={() => handleDiscountModeClick('PERCENT')}
                  disabled={showPaymentModal}
                >
                  %
                </button>
              </div>
            </div>
          </div>

          <div className="pos-summary">
            <div className="pos-summary-row">
              <span>Subtotal</span>
              <span aria-label="Subtotal">{Money.fromCents(subtotalCents).format()}</span>
            </div>
            {displayDiscountCents > 0 && (
              <div className="pos-summary-row">
                <span>Discount</span>
                <span>{`−${Money.fromCents(displayDiscountCents).format()}`}</span>
              </div>
            )}
            {member && (
              <div className="pos-summary-row">
                <span>{`Member discount (${MEMBER_DISCOUNT_PERCENT}%)`}</span>
                <span aria-label="Member discount">
                  {`−${Money.fromCents(displayMemberDiscountCents).format()}`}
                </span>
              </div>
            )}
            <div className="pos-summary-row pos-total-row">
              <span>Total</span>
              <span className="pos-total" aria-label="Cart total">
                {Money.fromCents(totalCents).format()}
              </span>
            </div>
          </div>

          <div className="pos-footer">
            {!showHoldModal && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleHoldClick}
                disabled={items.length === 0 || completing || showPaymentModal}
              >
                Hold
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleShowHeldCarts}
              disabled={showPaymentModal}
            >
              {`Held Carts (${heldCarts.length})`}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleClearCart}
              disabled={items.length === 0 || completing || showPaymentModal}
            >
              Clear Cart
            </button>
          </div>
          <button
            type="button"
            className="btn btn-primary pos-finish-btn"
            onClick={handleFinishSaleClick}
            disabled={items.length === 0 || completing}
          >
            {completing ? 'Completing…' : 'Finish Sale'}
          </button>
        </div>
      </aside>

      {showPaymentModal && (
        <PaymentMethodModal
          submitting={completing}
          onSelect={handleSelectPaymentMethod}
          onCancel={handleCancelPaymentModal}
        />
      )}

      {showHoldModal && <HoldCartModal onHold={handleHoldConfirm} onCancel={handleHoldCancel} />}
      {showHeldCartsModal && (
        <HeldCartsModal
          heldCarts={heldCarts}
          error={heldCartsError}
          onResume={handleResumeHeldCart}
          onDiscard={handleDiscardHeldCart}
          onClose={handleCloseHeldCarts}
        />
      )}
    </div>
  )
}

export default PosPage
