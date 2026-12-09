import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SalesHistoryPage from './SalesHistoryPage'
import type { SaleListItem } from '../../../../shared/salesHistory'
import type { SaleRecord } from '../../../../shared/sale'

const list: SaleListItem[] = [
  {
    id: 'sale-1',
    billNumber: 1,
    totalCents: 4000,
    discountCents: 0,
    lineDiscountCents: 0,
    memberDiscountCents: 0,
    memberName: null,
    memberPhone: null,
    createdAt: '2026-09-03T10:00:00.000Z',
    itemCount: 2,
    status: 'COMPLETED',
    paymentMethod: 'CASH',
    returnState: 'NONE',
    refundedCents: 0
  }
]

const voidedList: SaleListItem = {
  id: 'sale-2',
  billNumber: 2,
  totalCents: 1000,
  discountCents: 0,
  lineDiscountCents: 0,
  memberDiscountCents: 0,
  memberName: null,
  memberPhone: null,
  createdAt: '2026-09-04T09:00:00.000Z',
  itemCount: 1,
  status: 'VOID',
  paymentMethod: 'QR',
  returnState: 'NONE',
  refundedCents: 0
}

const detail: SaleRecord = {
  id: 'sale-1',
  billNumber: 1,
  totalCents: 4000,
  status: 'COMPLETED',
  paymentMethod: 'CASH',
  discountCents: 0,
  memberId: null,
  memberDiscountCents: 0,
  cashReceivedCents: null,
  createdAt: '2026-09-03T10:00:00.000Z',
  items: [
    {
      id: 'item-1',
      saleId: 'sale-1',
      productId: '1',
      productName: 'Coke',
      priceCents: 2000,
      quantity: 2,
      discountCents: 0,
      totalCents: 4000
    }
  ]
}

describe('SalesHistoryPage', () => {
  beforeEach(() => {
    window.api = {
      dbHealth: vi.fn(),
      products: { list: vi.fn(), create: vi.fn(), update: vi.fn(), getByBarcode: vi.fn() },
      sales: { complete: vi.fn() },
      dashboard: {
        summary: vi.fn(),
        topProducts: vi.fn(),
        sevenDaySales: vi.fn(),
        lowStock: vi.fn()
      },
      salesHistory: {
        list: vi.fn().mockResolvedValue(list),
        detail: vi.fn().mockResolvedValue(detail),
        void: vi.fn(),
        exportCsv: vi.fn()
      }
    } as unknown as Window['api']
  })

  it('renders the bill number, total, and item count for each sale', async () => {
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())
    expect(screen.getByText('฿40.00')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('shows an empty state when there are no sales', async () => {
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('No sales yet')).toBeInTheDocument())
  })

  it('opens the detail modal with the line items when View is clicked', async () => {
    const user = userEvent.setup()
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'View' }))

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    expect(screen.getByText('Coke')).toBeInTheDocument()
  })

  it('shows an error if the detail fetch fails', async () => {
    const user = userEvent.setup()
    ;(window.api.salesHistory.detail as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('boom')
    )
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'View' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('boom'))
  })

  it('strips the Electron IPC wrapper text from a detail-fetch failure', async () => {
    const user = userEvent.setup()
    ;(window.api.salesHistory.detail as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'salesHistory:detail': Something broke")
    )
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'View' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Something broke'))
    expect(screen.getByRole('alert')).not.toHaveTextContent('Error invoking remote method')
  })

  it('shows Payment Method and Status columns', async () => {
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    expect(screen.getByRole('cell', { name: 'CASH' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Completed' })).toBeInTheDocument()
  })

  it('filters by payment method', async () => {
    const user = userEvent.setup()
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      list[0],
      voidedList
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())
    expect(screen.getByText('#2')).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Filter by payment method'), 'QR')

    expect(screen.queryByText('#1')).not.toBeInTheDocument()
    expect(screen.getByText('#2')).toBeInTheDocument()
  })

  it('filters by status', async () => {
    const user = userEvent.setup()
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      list[0],
      voidedList
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'VOID')

    expect(screen.queryByText('#1')).not.toBeInTheDocument()
    expect(screen.getByText('#2')).toBeInTheDocument()
  })

  it('filters by date range', async () => {
    const user = userEvent.setup()
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      list[0],
      voidedList
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())
    // list[0].createdAt is 2026-09-03; voidedList.createdAt is 2026-09-04.
    // A From date of 2026-09-04 must exclude the earlier sale and include
    // the one exactly on the boundary (the filter is inclusive).
    await user.type(screen.getByLabelText('From date'), '2026-09-04')

    expect(screen.queryByText('#1')).not.toBeInTheDocument()
    expect(screen.getByText('#2')).toBeInTheDocument()
  })

  it('filters by local calendar day, not UTC day, for a sale near midnight', async () => {
    const user = userEvent.setup()
    // Construct the fixture and the filter value from the same local Date
    // object, so this test is correct regardless of the machine's actual
    // timezone offset — it never needs to know or mock what that offset is.
    // Local Sept 5, 1:00 AM: in any timezone ahead of UTC this serializes
    // to a UTC ISO string dated Sept 4, which is exactly the case a naive
    // UTC-slice comparison gets wrong.
    const localSept5 = new Date(2026, 8, 5, 1, 0, 0)
    const nearMidnightSale: SaleListItem = {
      id: 'sale-3',
      billNumber: 3,
      totalCents: 500,
      discountCents: 0,
      lineDiscountCents: 0,
      memberDiscountCents: 0,
      memberName: null,
      memberPhone: null,
      createdAt: localSept5.toISOString(),
      itemCount: 1,
      status: 'COMPLETED',
      paymentMethod: 'CARD',
      returnState: 'NONE',
      refundedCents: 0
    }
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      nearMidnightSale
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#3')).toBeInTheDocument())

    // Filtering for its own local day (2026-09-05) must include it.
    await user.type(screen.getByLabelText('From date'), '2026-09-05')
    await user.type(screen.getByLabelText('To date'), '2026-09-05')
    expect(screen.getByText('#3')).toBeInTheDocument()

    // Filtering for the adjacent local day (2026-09-06) must exclude it.
    await user.clear(screen.getByLabelText('From date'))
    await user.type(screen.getByLabelText('From date'), '2026-09-06')
    await user.clear(screen.getByLabelText('To date'))
    await user.type(screen.getByLabelText('To date'), '2026-09-06')
    expect(screen.queryByText('#3')).not.toBeInTheDocument()
  })

  it('filters by "To date" boundary: includes the exact day, excludes the day before', async () => {
    const user = userEvent.setup()
    // Same local-Date-based construction as the "From date" local-day test
    // above, so this is correct regardless of the machine's timezone offset.
    const localSept5 = new Date(2026, 8, 5, 14, 0, 0)
    const toDateSale: SaleListItem = {
      id: 'sale-4',
      billNumber: 4,
      totalCents: 700,
      discountCents: 0,
      lineDiscountCents: 0,
      memberDiscountCents: 0,
      memberName: null,
      memberPhone: null,
      createdAt: localSept5.toISOString(),
      itemCount: 1,
      status: 'COMPLETED',
      paymentMethod: 'CARD',
      returnState: 'NONE',
      refundedCents: 0
    }
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([toDateSale])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#4')).toBeInTheDocument())

    // A To date of its own local day (2026-09-05) must include it.
    await user.type(screen.getByLabelText('To date'), '2026-09-05')
    expect(screen.getByText('#4')).toBeInTheDocument()

    // A To date of the day before (2026-09-04) must exclude it.
    await user.clear(screen.getByLabelText('To date'))
    await user.type(screen.getByLabelText('To date'), '2026-09-04')
    expect(screen.queryByText('#4')).not.toBeInTheDocument()
  })

  it('shows a Void button only on Completed rows', async () => {
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      list[0],
      voidedList
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    expect(screen.getAllByRole('button', { name: 'Void' })).toHaveLength(1)
  })

  it('voids a sale through the reason-then-confirm flow and reloads the list', async () => {
    const user = userEvent.setup()
    const voided = {
      ...detail,
      status: 'VOID',
      voidReason: 'Wrong order',
      voidedAt: '2026-09-06T12:00:00.000Z'
    }
    ;(window.api.salesHistory.void as ReturnType<typeof vi.fn>).mockResolvedValue(voided)
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Void' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.type(screen.getByLabelText('Reason'), 'Wrong order')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByRole('button', { name: 'Void Sale' }))

    await waitFor(() =>
      expect(window.api.salesHistory.void).toHaveBeenCalledWith('sale-1', 'Wrong order')
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(window.api.salesHistory.list).toHaveBeenCalledTimes(2)
  })

  it('shows a clean error in the void modal when voiding fails, without closing it', async () => {
    const user = userEvent.setup()
    ;(window.api.salesHistory.void as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(
        'Error invoking remote method \'salesHistory:void\': SaleAlreadyVoidError: Sale "sale-1" has already been voided'
      )
    )
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Void' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.type(screen.getByLabelText('Reason'), 'Wrong order')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByRole('button', { name: 'Void Sale' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('already been voided'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('closes the void modal without voiding when Cancel is clicked', async () => {
    const user = userEvent.setup()
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Void' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.api.salesHistory.void).not.toHaveBeenCalled()
  })

  it('exports the currently-filtered list as CSV', async () => {
    const user = userEvent.setup()
    ;(window.api.salesHistory.exportCsv as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: false
    })
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      list[0],
      voidedList
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'VOID')
    await user.click(screen.getByRole('button', { name: 'Export' }))

    await waitFor(() =>
      expect(window.api.salesHistory.exportCsv).toHaveBeenCalledWith([voidedList])
    )
  })

  it('shows a Discount column: the amount for a discounted sale, a dash when there is none', async () => {
    const discounted: SaleListItem = { ...voidedList, status: 'COMPLETED', discountCents: 250 }
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      list[0],
      discounted
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#2')).toBeInTheDocument())

    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent)
    expect(headers.indexOf('Discount')).toBe(headers.indexOf('Total') + 1)
    const discountIndex = headers.indexOf('Discount')
    const [firstRow, secondRow] = screen.getAllByRole('row').slice(1)
    expect(within(firstRow).getAllByRole('cell')[discountIndex]).toHaveTextContent('—')
    expect(within(secondRow).getAllByRole('cell')[discountIndex]).toHaveTextContent('−฿2.50')
  })

  it('shows a Member column (name and phone, or a dash) and sums manual and member discount', async () => {
    const memberSale: SaleListItem = {
      ...voidedList,
      status: 'COMPLETED',
      discountCents: 250,
      memberDiscountCents: 125,
      memberName: 'Somchai',
      memberPhone: '0812345678'
    }
    const memberOnly: SaleListItem = {
      ...memberSale,
      id: 'sale-3',
      billNumber: 3,
      discountCents: 0,
      memberDiscountCents: 50
    }
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      list[0],
      memberSale,
      memberOnly
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#3')).toBeInTheDocument())

    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent)
    const memberIndex = headers.indexOf('Member')
    const discountIndex = headers.indexOf('Discount')
    expect(memberIndex).toBeGreaterThan(-1)
    const [plainRow, memberRow, memberOnlyRow] = screen.getAllByRole('row').slice(1)
    expect(within(plainRow).getAllByRole('cell')[memberIndex]).toHaveTextContent('—')
    expect(within(memberRow).getAllByRole('cell')[memberIndex]).toHaveTextContent(
      'Somchai (0812345678)'
    )
    expect(within(memberRow).getAllByRole('cell')[discountIndex]).toHaveTextContent('−฿3.75')
    expect(within(memberOnlyRow).getAllByRole('cell')[discountIndex]).toHaveTextContent('−฿0.50')
  })

  it('adds line discounts into the Discount column', async () => {
    const allThree: SaleListItem = {
      ...voidedList,
      status: 'COMPLETED',
      lineDiscountCents: 5000,
      discountCents: 1000,
      memberDiscountCents: 500
    }
    const lineOnly: SaleListItem = {
      ...voidedList,
      id: 'sale-3',
      billNumber: 3,
      status: 'COMPLETED',
      lineDiscountCents: 5000
    }
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      list[0],
      allThree,
      lineOnly
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#3')).toBeInTheDocument())

    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent)
    const discountIndex = headers.indexOf('Discount')
    const [plainRow, allThreeRow, lineOnlyRow] = screen.getAllByRole('row').slice(1)
    expect(within(plainRow).getAllByRole('cell')[discountIndex]).toHaveTextContent('—')
    expect(within(allThreeRow).getAllByRole('cell')[discountIndex]).toHaveTextContent('−฿65.00')
    expect(within(lineOnlyRow).getAllByRole('cell')[discountIndex]).toHaveTextContent('−฿50.00')
  })

  it('passes each sale’s discountCents through to the CSV export', async () => {
    const user = userEvent.setup()
    const discounted: SaleListItem = { ...list[0], discountCents: 500 }
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([discounted])
    ;(window.api.salesHistory.exportCsv as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: false
    })
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Export' }))

    await waitFor(() =>
      expect(window.api.salesHistory.exportCsv).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'sale-1', discountCents: 500 })
      ])
    )
  })

  it('shows an error if the export fails', async () => {
    const user = userEvent.setup()
    ;(window.api.salesHistory.exportCsv as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'salesHistory:exportCsv': Disk is full")
    )
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Export' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Disk is full'))
    expect(screen.getByRole('alert')).not.toHaveTextContent('Error invoking remote method')
  })

  it('filters by exact bill number, together with the other filters, and shows every bill again once cleared', async () => {
    const user = userEvent.setup()
    const bill42: SaleListItem = { ...list[0], id: 'sale-42', billNumber: 42 }
    const bill142: SaleListItem = { ...list[0], id: 'sale-142', billNumber: 142 }
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      bill42,
      bill142,
      voidedList
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#142')).toBeInTheDocument())

    await user.type(screen.getByLabelText('Bill #'), '42')

    expect(screen.getByText('#42')).toBeInTheDocument()
    expect(screen.queryByText('#142')).not.toBeInTheDocument()
    expect(screen.queryByText('#2')).not.toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'VOID')
    expect(screen.getByText('No matching sales')).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Filter by status'), '')
    await user.clear(screen.getByLabelText('Bill #'))

    expect(screen.getByText('#42')).toBeInTheDocument()
    expect(screen.getByText('#142')).toBeInTheDocument()
    expect(screen.getByText('#2')).toBeInTheDocument()
  })

  it('marks partly and fully returned bills and hides Void on them', async () => {
    const partly: SaleListItem = {
      ...list[0],
      id: 'sale-5',
      billNumber: 5,
      returnState: 'PARTIAL',
      refundedCents: 1000
    }
    const full: SaleListItem = {
      ...list[0],
      id: 'sale-6',
      billNumber: 6,
      returnState: 'FULL',
      refundedCents: 4000
    }
    ;(window.api.salesHistory.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      list[0],
      partly,
      full
    ])
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#6')).toBeInTheDocument())

    const rowOf = (bill: string): HTMLElement =>
      screen.getByRole('cell', { name: bill }).closest('tr') as HTMLElement
    expect(within(rowOf('#1')).getByRole('cell', { name: 'Completed' })).toBeInTheDocument()
    expect(within(rowOf('#1')).getByRole('button', { name: 'Void' })).toBeInTheDocument()
    expect(
      within(rowOf('#5')).getByRole('cell', { name: 'Completed Partly returned' })
    ).toBeInTheDocument()
    expect(within(rowOf('#5')).queryByRole('button', { name: 'Void' })).not.toBeInTheDocument()
    expect(
      within(rowOf('#6')).getByRole('cell', { name: 'Completed Returned' })
    ).toBeInTheDocument()
    expect(within(rowOf('#6')).queryByRole('button', { name: 'Void' })).not.toBeInTheDocument()
    // The Total column keeps the original bill total.
    expect(within(rowOf('#6')).getByText('฿40.00')).toBeInTheDocument()
  })

  it('opens Return items from the bill detail, then reloads the detail and the list after saving', async () => {
    const user = userEvent.setup()
    const returnItems = vi.fn().mockResolvedValue({})
    window.api.salesHistory.returnItems = returnItems
    const afterReturn: SaleRecord = {
      ...detail,
      returns: [
        {
          id: 'ret-1',
          saleId: 'sale-1',
          reason: 'Flat',
          refundMethod: 'CASH',
          refundCents: 2000,
          createdAt: '2026-09-04T09:00:00.000Z',
          items: [
            { id: 'ri-1', saleItemId: 'item-1', productName: 'Coke', quantity: 1, restocked: true }
          ]
        }
      ]
    }
    ;(window.api.salesHistory.detail as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ...detail, returns: [] })
      .mockResolvedValueOnce(afterReturn)
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'View' }))
    await user.click(await screen.findByRole('button', { name: 'Return items' }))

    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    const returnDialog = screen.getByRole('dialog', { name: /^Return items — Bill #1/ })
    await user.clear(within(returnDialog).getByRole('spinbutton'))
    await user.type(within(returnDialog).getByRole('spinbutton'), '1')
    await user.type(within(returnDialog).getByLabelText('Reason'), 'Flat')
    await user.click(within(returnDialog).getByRole('button', { name: 'Confirm return' }))

    expect(await screen.findByText('Refunded: ฿20.00')).toBeInTheDocument()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByRole('dialog', { name: 'Sale Detail' })).toBeInTheDocument()
    expect(returnItems).toHaveBeenCalledTimes(1)
    expect(window.api.salesHistory.detail).toHaveBeenCalledTimes(2)
    expect(window.api.salesHistory.list).toHaveBeenCalledTimes(2)
  })

  it('goes back to the bill detail when Return items is cancelled', async () => {
    const user = userEvent.setup()
    window.api.salesHistory.returnItems = vi.fn()
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'View' }))
    await user.click(await screen.findByRole('button', { name: 'Return items' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.getByRole('dialog', { name: 'Sale Detail' })).toBeInTheDocument()
    expect(window.api.salesHistory.returnItems).not.toHaveBeenCalled()
    expect(window.api.salesHistory.detail).toHaveBeenCalledTimes(1)
  })

  it('shows "No matching sales" instead of "No sales yet" when filters exclude every sale', async () => {
    const user = userEvent.setup()
    render(<SalesHistoryPage />)
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument())
    // list[0].createdAt is 2026-09-03 — filtering From date to a later day
    // excludes it while sales still has data.
    await user.type(screen.getByLabelText('From date'), '2026-09-10')

    await waitFor(() => expect(screen.getByText('No matching sales')).toBeInTheDocument())
    expect(screen.getByText('Try widening the filters above.')).toBeInTheDocument()
    expect(screen.queryByText('No sales yet')).not.toBeInTheDocument()
  })
})
