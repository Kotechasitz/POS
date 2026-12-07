import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ReceiptDetailsFields from './ReceiptDetailsFields'
import {
  EMPTY_RECEIPT_TEXT,
  parseReceiptDetails,
  toReceiptDetailsText,
  type ReceiptDetailsText
} from './receiptDetails'
import { toLocalDateString } from '../../../../shared/receiving'

function Harness({
  initial = EMPTY_RECEIPT_TEXT,
  onChange
}: {
  initial?: ReceiptDetailsText
  onChange: (value: ReceiptDetailsText) => void
}): React.JSX.Element {
  const [value, setValue] = useState(initial)
  return (
    <ReceiptDetailsFields
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
      disabled={false}
    />
  )
}

const pastWarning = 'This date has already passed'

describe('ReceiptDetailsFields', () => {
  it('reports each field as typed', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    await user.type(screen.getByLabelText('Expiry date'), '2099-12-31')
    await user.type(screen.getByLabelText('Lot number'), ' L-1 ')
    await user.type(screen.getByLabelText('Unit cost (Baht)'), '12.50')

    expect(onChange).toHaveBeenLastCalledWith({
      expiryDate: '2099-12-31',
      lotNumber: ' L-1 ',
      unitCost: '12.50'
    })
    expect(screen.getByLabelText('Lot number')).toHaveAttribute('maxLength', '50')
  })

  it('warns, without blocking, when the expiry date has already passed', async () => {
    const user = userEvent.setup()
    render(<Harness onChange={vi.fn()} />)

    await user.type(screen.getByLabelText('Expiry date'), '2020-01-01')

    expect(screen.getByText(pastWarning)).toBeInTheDocument()
    expect(screen.getByLabelText('Expiry date')).toHaveAccessibleDescription(pastWarning)
  })

  it('does not warn for today, a future date or no date', () => {
    const today = toLocalDateString(new Date())
    const { rerender } = render(
      <ReceiptDetailsFields
        value={{ ...EMPTY_RECEIPT_TEXT, expiryDate: today }}
        onChange={vi.fn()}
        disabled={false}
      />
    )
    expect(screen.queryByText(pastWarning)).not.toBeInTheDocument()

    rerender(
      <ReceiptDetailsFields
        value={{ ...EMPTY_RECEIPT_TEXT, expiryDate: '2099-12-31' }}
        onChange={vi.fn()}
        disabled={false}
      />
    )
    expect(screen.queryByText(pastWarning)).not.toBeInTheDocument()

    rerender(
      <ReceiptDetailsFields value={EMPTY_RECEIPT_TEXT} onChange={vi.fn()} disabled={false} />
    )
    expect(screen.queryByText(pastWarning)).not.toBeInTheDocument()
  })

  it('marks an invalid unit cost', () => {
    render(
      <ReceiptDetailsFields
        value={{ ...EMPTY_RECEIPT_TEXT, unitCost: '12.345' }}
        onChange={vi.fn()}
        disabled={false}
      />
    )
    expect(screen.getByLabelText('Unit cost (Baht)')).toHaveAttribute('aria-invalid', 'true')
  })

  it('disables every field while saving', () => {
    render(<ReceiptDetailsFields value={EMPTY_RECEIPT_TEXT} onChange={vi.fn()} disabled={true} />)
    expect(screen.getByLabelText('Expiry date')).toBeDisabled()
    expect(screen.getByLabelText('Lot number')).toBeDisabled()
    expect(screen.getByLabelText('Unit cost (Baht)')).toBeDisabled()
  })
})

describe('parseReceiptDetails', () => {
  it('turns blank fields into null', () => {
    expect(parseReceiptDetails({ expiryDate: '', lotNumber: '   ', unitCost: ' ' })).toEqual({
      expiryDate: null,
      lotNumber: null,
      unitCostCents: null
    })
  })

  it('trims the lot number and converts baht to satang', () => {
    expect(
      parseReceiptDetails({ expiryDate: '2027-01-31', lotNumber: ' L-1 ', unitCost: '12.50' })
    ).toEqual({ expiryDate: '2027-01-31', lotNumber: 'L-1', unitCostCents: 1250 })
    expect(parseReceiptDetails({ ...EMPTY_RECEIPT_TEXT, unitCost: '0' })?.unitCostCents).toBe(0)
    expect(parseReceiptDetails({ ...EMPTY_RECEIPT_TEXT, unitCost: '0.1' })?.unitCostCents).toBe(10)
  })

  it.each(['-1', '12.345', 'abc', '1e3', '12.5.0'])('rejects a unit cost of "%s"', (unitCost) => {
    expect(parseReceiptDetails({ ...EMPTY_RECEIPT_TEXT, unitCost })).toBeNull()
  })

  it('turns saved details back into the text the fields show', () => {
    expect(
      toReceiptDetailsText({ expiryDate: '2027-01-31', lotNumber: 'L-1', unitCostCents: 1250 })
    ).toEqual({ expiryDate: '2027-01-31', lotNumber: 'L-1', unitCost: '12.50' })
    expect(
      toReceiptDetailsText({ expiryDate: null, lotNumber: null, unitCostCents: null })
    ).toEqual(EMPTY_RECEIPT_TEXT)
  })
})
