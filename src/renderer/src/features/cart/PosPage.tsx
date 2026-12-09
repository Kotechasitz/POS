import { useCallback, useEffect, useRef, useState } from 'react'
import {
  useCartStore,
  cartTotalCents,
  lineTotalCents,
  overDiscountedLine,
  parseDiscount,
  parseQuantity
} from './cartStore'
import { useBarcodeScan } from './useBarcodeScan'
import { useCompleteSale } from './useCompleteSale'
import CartTable from './CartTable'
import ProductGrid from './ProductGrid'
import PaymentMethodModal from './PaymentMethodModal'
import { useHeldCarts, describeHeldCartChange } from './useHeldCarts'
import type { CartMember, DiscountMode, HeldDiscount } from '../../../../shared/heldCart'
import { toUserMessage } from '../../lib/ipcError'
import HoldCartModal from './HoldCartModal'
import HeldCartsModal from './HeldCartsModal'
import LineDiscountModal from './LineDiscountModal'
import MemberField from './MemberField'
import { usePrintReceipt } from '../receipt/usePrintReceipt'
import { useProducts } from '../products/useProducts'
import { useCategories } from '../categories/useCategories'
import { useLowStockStore } from '../dashboard/useLowStockStore'
import { Money } from '../../../../shared/money'
import { MEMBER_DISCOUNT_PERCENT, memberDiscountCents } from '../../../../shared/member'
import type { PaymentMethod } from '../../../../shared/sale'
import type { ProductRecord } from '../../../../shared/product'

function PosPage(): React.JSX.Element {
  const items = useCartStore((state) => state.items)
  const incrementItem = useCartStore((state) => state.incrementItem)
  const decrementItem = useCartStore((state) => state.decrementItem)
  const removeItem = useCartStore((state) => state.removeItem)
  const setQuantity = useCartStore((state) => state.setQuantity)
  const setLineDiscount = useCartStore((state) => state.setLineDiscount)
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
  // The sale the success message is about, and the sale whose original receipt was printed.
  const [completedSaleId, setCompletedSaleId] = useState<string | null>(null)
  const [completedBillNumber, setCompletedBillNumber] = useState<number | null>(null)
  const [printedSaleId, setPrintedSaleId] = useState<string | null>(null)
  // The bill the last print was for: its error can arrive after the next bill has started.
  const [printBillNumber, setPrintBillNumber] = useState<number | null>(null)
  const {
    printing,
    error: printError,
    print: printReceipt,
    clearError: clearPrintError
  } = usePrintReceipt()
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const {
    heldCarts,
    loadError: heldCartsLoadError,
    reload: reloadHeldCarts,
    hold: holdCart,
    resume: resumeHeldCart,
    discard: discardHeldCart
  } = useHeldCarts()
  const restoreItems = useCartStore((state) => state.restoreItems)
  const [showHoldModal, setShowHoldModal] = useState(false)
  const [showHeldCartsModal, setShowHeldCartsModal] = useState(false)
  const [heldCartsError, setHeldCartsError] = useState<string | null>(null)
  const [holdError, setHoldError] = useState<string | null>(null)
  // The ref blocks a second hold/resume/discard in the same tick (two Enters,
  // two Resume clicks); the state disables the buttons.
  const heldCartBusyRef = useRef(false)
  const [heldCartBusy, setHeldCartBusy] = useState(false)
  const [heldCartChanges, setHeldCartChanges] = useState<string[]>([])
  const [discountMode, setDiscountMode] = useState<DiscountMode>('BAHT')
  const [discountInput, setDiscountInput] = useState('')
  const [discountError, setDiscountError] = useState<string | null>(null)
  // The cart line whose item discount dialog is open.
  const [discountProductId, setDiscountProductId] = useState<string | null>(null)
  const discountItem = items.find((item) => item.productId === discountProductId)
  const showDiscountModal = discountItem !== undefined
  const [member, setMember] = useState<CartMember | null>(null)
  // Bumped to remount MemberField, dropping a half-typed phone or name.
  const [memberFieldKey, setMemberFieldKey] = useState(0)
  const [quantityError, setQuantityError] = useState<string | null>(null)
  // Set synchronously by a rejected quantity commit, so Finish Sale/F12 can
  // tell that the blur it just caused was refused.
  const quantityRejectedRef = useRef(false)

  const subtotalCents = cartTotalCents(items)
  const isPercentMode = discountMode === 'PERCENT'
  const discountPercent = isPercentMode ? Money.parsePercent(discountInput) : null
  const parsedDiscount = parseDiscount(discountMode, discountInput, subtotalCents)
  // Clamp for display only — the actual reject-if-too-large validation runs
  // on Finish Sale click, below. This just keeps the live Total display
  // from ever showing a negative number while the cashier is still typing.
  const displayDiscountCents = parsedDiscount ? Math.min(parsedDiscount.cents, subtotalCents) : 0
  // Preview only: the main process recomputes it from the member id.
  const displayMemberDiscountCents = member
    ? memberDiscountCents(subtotalCents, displayDiscountCents)
    : 0
  const totalCents = Money.fromCents(subtotalCents)
    .subtract(Money.fromCents(displayDiscountCents))
    .subtract(Money.fromCents(displayMemberDiscountCents)).cents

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
      setQuantityError(null)
    }
    handleKeyDown(event)
  }

  function handleCommitQuantity(productId: string, input: string): boolean {
    const item = useCartStore.getState().items.find((i) => i.productId === productId)
    if (!item) {
      return false
    }
    const quantity = parseQuantity(input)
    const result = quantity === null ? null : setQuantity(productId, quantity)
    if (result?.ok) {
      setQuantityError(null)
      return true
    }
    quantityRejectedRef.current = true
    setQuantityError(
      result?.reason === 'out-of-stock'
        ? `Only ${item.stock} of ${item.name} in stock`
        : `Quantity of ${item.name} must be a whole number from 1 to ${item.stock}`
    )
    return false
  }

  function handleQuantityDone(): void {
    inputRef.current?.focus()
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
    setQuantityError(null)
    setHeldCartChanges([])
    resetDiscount()
    resetMember()
  }

  const handleFinishSaleClick = useCallback((): void => {
    // Blurring an open quantity field commits it (synchronously); stop here
    // if that commit was refused, and check the discount against the saved cart.
    quantityRejectedRef.current = false
    const active = document.activeElement
    if (active instanceof HTMLElement && active.hasAttribute('data-quantity-input')) {
      active.blur()
    }
    if (quantityRejectedRef.current) {
      return
    }
    // The blur above may have just changed the cart, so both sides of the
    // comparison come from the store, not from this render.
    const freshItems = useCartStore.getState().items
    const overDiscounted = overDiscountedLine(freshItems)
    if (overDiscounted) {
      setDiscountError(`Discount on ${overDiscounted.name} cannot exceed its line total`)
      return
    }
    const freshSubtotalCents = cartTotalCents(freshItems)
    const freshDiscount = parseDiscount(discountMode, discountInput, freshSubtotalCents)
    if (discountInput.trim().length > 0) {
      if (!freshDiscount) {
        setDiscountError(
          isPercentMode
            ? 'Discount must be a percentage between 0 and 100'
            : 'Discount must be a non-negative number'
        )
        return
      }
      if (freshDiscount.cents > freshSubtotalCents) {
        setDiscountError('Discount cannot exceed the subtotal')
        return
      }
    }
    setDiscountError(null)
    setShowPaymentModal(true)
  }, [discountInput, discountMode, isPercentMode])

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
        showHeldCartsModal ||
        showDiscountModal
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
    showDiscountModal,
    handleFinishSaleClick
  ])

  const isAnyModalOpen =
    showPaymentModal || showHoldModal || showHeldCartsModal || showDiscountModal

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
    setSuccessMessage(null)
    clearSaleError()
    setQuantityError(null)
    await scan(product.barcode)
  }

  async function handleSelectPaymentMethod(
    method: PaymentMethod,
    cashReceivedCents?: number
  ): Promise<void> {
    const sale = await completeSale(
      method,
      parsedDiscount?.cents ?? 0,
      member?.id ?? null,
      cashReceivedCents ?? null
    )
    setShowPaymentModal(false)
    if (sale) {
      const saleTotal = Money.fromCents(sale.totalCents)
      // The main process rejects cash below the sale total, so this can't go negative.
      const change =
        cashReceivedCents === undefined
          ? ''
          : ` · Change ${Money.fromCents(cashReceivedCents).subtract(saleTotal).format()}`
      setSuccessMessage(`Sale completed — ${saleTotal.format()}${change}`)
      setCompletedSaleId(sale.id)
      setCompletedBillNumber(sale.billNumber)
      clearPrintError()
      setQuantityError(null)
      setHeldCartChanges([])
      resetDiscount()
      resetMember()
      // Updates the count on the Dashboard tab; reload never rejects, so the sale is unaffected.
      void useLowStockStore.getState().reload()
    }
  }

  // The sale is already saved; printing never touches it, so a failure only shows an error.
  async function handlePrintReceiptClick(): Promise<void> {
    if (!completedSaleId) {
      return
    }
    const saleId = completedSaleId
    // Back to the scan field before the print answers, so a scanner's Enter
    // lands in the scan field instead of pressing this button again.
    inputRef.current?.focus()
    setPrintBillNumber(completedBillNumber)
    const result = await printReceipt(saleId, printedSaleId === saleId)
    if (result?.status === 'PRINTED') {
      setPrintedSaleId(saleId)
    }
  }

  function handleCancelPaymentModal(): void {
    setShowPaymentModal(false)
  }

  // Runs one hold/resume/discard at a time; a second call while one is in
  // flight is dropped.
  async function runHeldCartAction(action: () => Promise<void>): Promise<void> {
    if (heldCartBusyRef.current) {
      return
    }
    heldCartBusyRef.current = true
    setHeldCartBusy(true)
    try {
      await action()
    } finally {
      heldCartBusyRef.current = false
      setHeldCartBusy(false)
    }
  }

  function handleHoldClick(): void {
    setHoldError(null)
    setShowHoldModal(true)
  }

  // Save first; only a successful hold empties the cart.
  async function handleHoldConfirm(label: string): Promise<void> {
    await runHeldCartAction(async () => {
      setHoldError(null)
      try {
        await holdCart({
          label,
          memberId: member?.id ?? null,
          discount: { mode: discountMode, input: discountInput },
          items: items.map(({ productId, quantity, unitPriceCents, discount }) => ({
            productId,
            quantity,
            unitPriceCents,
            ...(discount && { discount })
          }))
        })
      } catch (err) {
        setHoldError(toUserMessage(err))
        return
      }
      clear()
      setQuantityError(null)
      setHeldCartChanges([])
      resetDiscount()
      resetMember()
      setShowHoldModal(false)
    })
  }

  function handleHoldCancel(): void {
    setShowHoldModal(false)
  }

  function handleLineDiscountClick(productId: string): void {
    setDiscountProductId(productId)
  }

  function handleLineDiscountApply(discount: HeldDiscount | null): void {
    if (discountProductId) {
      setLineDiscount(discountProductId, discount)
    }
    setDiscountError(null)
    setDiscountProductId(null)
  }

  function handleLineDiscountCancel(): void {
    setDiscountProductId(null)
  }

  function handleShowHeldCarts(): void {
    setHeldCartsError(null)
    setShowHeldCartsModal(true)
    void reloadHeldCarts()
  }

  async function handleResumeHeldCart(id: string): Promise<void> {
    if (items.length > 0) {
      setHeldCartsError('Finish, clear, or hold your current cart before resuming a held one.')
      return
    }
    await runHeldCartAction(async () => {
      setHeldCartsError(null)
      setHeldCartChanges([])
      try {
        const result = await resumeHeldCart(id)
        if (result.status === 'NOTHING_SELLABLE') {
          const names = result.changes.map((change) => change.productName).join(', ')
          setHeldCartsError(
            `Nothing in this cart can be sold now (${names}). Discard it if you no longer need it.`
          )
          return
        }
        restoreItems(result.items)
        resetDiscount(result.discount.mode, result.discount.input)
        resetMember(result.member)
        setHeldCartChanges(result.changes.map(describeHeldCartChange))
        setSuccessMessage(null)
        clearError()
        clearSaleError()
        setQuantityError(null)
        setShowHeldCartsModal(false)
      } catch (err) {
        setHeldCartsError(toUserMessage(err))
        void reloadHeldCarts()
      }
    })
  }

  async function handleDiscardHeldCart(id: string): Promise<void> {
    await runHeldCartAction(async () => {
      setHeldCartsError(null)
      try {
        await discardHeldCart(id)
      } catch (err) {
        setHeldCartsError(toUserMessage(err))
      }
    })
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

        {(quantityError || error || saleError || discountError) && !successMessage && (
          <p role="alert" className="alert alert-danger">
            {quantityError ?? error ?? saleError ?? discountError}
          </p>
        )}

        {successMessage && (
          <div className="alert alert-success alert-with-action">
            <span role="status">{successMessage}</span>
            {completedSaleId && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handlePrintReceiptClick()}
                disabled={printing}
              >
                {printedSaleId === completedSaleId ? 'Print Copy' : 'Print Receipt'}
              </button>
            )}
          </div>
        )}

        {/* Not tied to the success message: the next bill may have started before the print answered. */}
        {printError && (
          <p role="alert" className="alert alert-danger">
            {`Bill #${printBillNumber} — ${printError}`}
          </p>
        )}

        {heldCartChanges.length > 0 && (
          <ul role="status" aria-label="Held cart changes" className="alert alert-warning">
            {/* Replaced as a whole on each resume, never reordered; texts can repeat. */}
            {heldCartChanges.map((change, index) => (
              <li key={index}>{change}</li>
            ))}
          </ul>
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
            onDiscount={handleLineDiscountClick}
            onCommitQuantity={handleCommitQuantity}
            onQuantityDone={handleQuantityDone}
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
            // Keep focus where it is so a click commits an open quantity field
            // inside handleFinishSaleClick, the same way F12 does.
            onMouseDown={(e) => e.preventDefault()}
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
          totalCents={totalCents}
          onSelect={handleSelectPaymentMethod}
          onCancel={handleCancelPaymentModal}
        />
      )}

      {showHoldModal && (
        <HoldCartModal
          onHold={handleHoldConfirm}
          onCancel={handleHoldCancel}
          saving={heldCartBusy}
          error={holdError}
        />
      )}
      {showHeldCartsModal && (
        <HeldCartsModal
          heldCarts={heldCarts}
          error={heldCartsError ?? heldCartsLoadError}
          busy={heldCartBusy}
          onResume={handleResumeHeldCart}
          onDiscard={handleDiscardHeldCart}
          onClose={handleCloseHeldCarts}
        />
      )}
      {discountItem && (
        <LineDiscountModal
          productName={discountItem.name}
          lineTotalCents={lineTotalCents(discountItem)}
          discount={discountItem.discount}
          onApply={handleLineDiscountApply}
          onCancel={handleLineDiscountCancel}
        />
      )}
    </div>
  )
}

export default PosPage
