import { useId } from 'react'
import { toLocalDateString } from '../../../../shared/receiving'
import { parseReceiptDetails, type ReceiptDetailsText } from './receiptDetails'

export interface ReceiptDetailsFieldsProps {
  value: ReceiptDetailsText
  onChange: (value: ReceiptDetailsText) => void
  disabled: boolean
}

// Expiry date, Lot number and Unit cost; shared by Receive, Add Product and the
// stock history editor. The parent keeps the text and parses it on submit.
function ReceiptDetailsFields({
  value,
  onChange,
  disabled
}: ReceiptDetailsFieldsProps): React.JSX.Element {
  const id = useId()
  // Only Unit cost can make the details invalid.
  const isUnitCostInvalid = parseReceiptDetails(value) === null
  // A past date is allowed (stock found late on the shelf), only flagged.
  const isExpiryPast = value.expiryDate !== '' && value.expiryDate < toLocalDateString(new Date())

  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-expiry`}>Expiry date</label>
        <input
          id={`${id}-expiry`}
          type="date"
          value={value.expiryDate}
          onChange={(e) => onChange({ ...value, expiryDate: e.target.value })}
          disabled={disabled}
          aria-describedby={isExpiryPast ? `${id}-expiry-past` : undefined}
        />
      </div>

      {isExpiryPast && (
        <p id={`${id}-expiry-past`} className="alert alert-warning">
          This date has already passed
        </p>
      )}

      <div className="field-row">
        <div className="field">
          <label htmlFor={`${id}-lot`}>Lot number</label>
          <input
            id={`${id}-lot`}
            maxLength={50}
            value={value.lotNumber}
            onChange={(e) => onChange({ ...value, lotNumber: e.target.value })}
            disabled={disabled}
          />
        </div>

        <div className="field">
          <label htmlFor={`${id}-unit-cost`}>Unit cost (Baht)</label>
          {/* Text, not number: a number input reports "abc" as blank instead of invalid. */}
          <input
            id={`${id}-unit-cost`}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={value.unitCost}
            onChange={(e) => onChange({ ...value, unitCost: e.target.value })}
            disabled={disabled}
            aria-invalid={isUnitCostInvalid}
          />
        </div>
      </div>
    </>
  )
}

export default ReceiptDetailsFields
