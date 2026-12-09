import { Money } from '../../../../shared/money'
import { lineDiscountCents, lineTotalCents, type CartItem } from './cartStore'
import QuantityCell, { type QuantityCellProps } from './QuantityCell'

export interface CartTableProps {
  items: CartItem[]
  onIncrement: (productId: string) => void
  onDecrement: (productId: string) => void
  onRemove: (productId: string) => void
  onDiscount: (productId: string) => void
  onCommitQuantity: QuantityCellProps['onCommit']
  onQuantityDone: QuantityCellProps['onDone']
  disabled?: boolean
}

function CartIcon(): React.JSX.Element {
  return (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 4h2l2.4 12.2a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L21 8H6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9" cy="21" r="1.4" fill="currentColor" />
      <circle cx="17" cy="21" r="1.4" fill="currentColor" />
    </svg>
  )
}

function RemoveIcon(): React.JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function DiscountIcon(): React.JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="1.6" fill="currentColor" />
    </svg>
  )
}

function CartTable({
  items,
  onIncrement,
  onDecrement,
  onRemove,
  onDiscount,
  onCommitQuantity,
  onQuantityDone,
  disabled
}: CartTableProps): React.JSX.Element {
  if (items.length === 0) {
    return (
      <div className="empty-state">
        <CartIcon />
        <h2>Cart is empty</h2>
        <p>Scan a product&apos;s barcode to add it to the sale.</p>
      </div>
    )
  }

  // CSS grid (main.css "Cart list") lays each row out as one compact line; the
  // table stays so every value keeps its own cell.
  return (
    <table className="products-table cart-table">
      <thead>
        <tr>
          <th>Product</th>
          <th className="col-price">Unit Price</th>
          <th className="col-stock">Qty</th>
          <th className="col-price">Line Total</th>
          <th></th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.productId}>
            <td className="cart-cell-name" title={item.name}>
              {item.name}
            </td>
            <td className="cell-price cart-cell-unit">
              {Money.fromCents(item.unitPriceCents).format()}
            </td>
            <td className="cell-stock cart-cell-qty">
              <div className="qty-stepper">
                <button
                  type="button"
                  className="btn btn-secondary btn-icon"
                  onClick={() => onDecrement(item.productId)}
                  disabled={disabled || item.quantity <= 1}
                  aria-label={`Decrease quantity of ${item.name}`}
                >
                  −
                </button>
                <QuantityCell
                  item={item}
                  disabled={disabled}
                  onCommit={onCommitQuantity}
                  onDone={onQuantityDone}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-icon"
                  onClick={() => onIncrement(item.productId)}
                  disabled={disabled || item.quantity >= item.stock}
                  aria-label={`Increase quantity of ${item.name}`}
                >
                  +
                </button>
              </div>
            </td>
            <td className="cell-price cart-cell-total">
              {Money.fromCents(lineTotalCents(item)).format()}
            </td>
            {lineDiscountCents(item) > 0 && (
              <td className="cart-cell-line-discount">
                {`Discount −${Money.fromCents(lineDiscountCents(item)).format()}`}
              </td>
            )}
            <td className="cell-actions cart-cell-discount">
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                onClick={() => onDiscount(item.productId)}
                disabled={disabled}
                title="Discount"
              >
                <DiscountIcon />
                <span className="sr-only">{`Discount ${item.name}`}</span>
              </button>
            </td>
            <td className="cell-actions cart-cell-remove">
              <button
                type="button"
                className="btn btn-secondary btn-icon btn-danger-text"
                onClick={() => onRemove(item.productId)}
                disabled={disabled}
              >
                <RemoveIcon />
                <span className="sr-only">Remove</span>
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default CartTable
