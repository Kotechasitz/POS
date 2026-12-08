import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import StockCountPage from './StockCountPage'
import { loadDraft, saveDraft } from './stockCountDraft'
import { formatDateTime } from '../../lib/formatDate'
import type { ProductRecord } from '../../../../shared/product'
import type { CategoryRecord } from '../../../../shared/category'

function product(overrides: Partial<ProductRecord>): ProductRecord {
  return {
    id: 'p',
    barcode: '0',
    name: 'Product',
    priceCents: 1000,
    stock: 0,
    isActive: true,
    categoryId: null,
    imagePath: null,
    createdAt: '',
    updatedAt: '',
    ...overrides
  }
}

const catFood = product({
  id: 'p-a',
  barcode: '885000111',
  name: 'Cat Food A 1kg',
  categoryId: 'c-cat'
})
const litter = product({ id: 'p-b', barcode: '885000222', name: 'Cat litter 6L' })
const chew = product({ id: 'p-c', barcode: '885000333', name: 'Dog chew S' })
const oldTreats = product({ id: 'p-d', barcode: '885000444', name: 'Old Treats', isActive: false })
const catCategory: CategoryRecord = { id: 'c-cat', name: 'Cat', createdAt: '', updatedAt: '' }

// Stock in the database, read when a row is first counted.
let stock: Record<string, number>

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function api(): {
  currentStock: ReturnType<typeof vi.fn>
  finish: ReturnType<typeof vi.fn>
  list: ReturnType<typeof vi.fn>
  getByBarcode: ReturnType<typeof vi.fn>
  heldQuantities: ReturnType<typeof vi.fn>
  heldList: ReturnType<typeof vi.fn>
} {
  return {
    currentStock: window.api.stockCount.currentStock as ReturnType<typeof vi.fn>,
    finish: window.api.stockCount.finish as ReturnType<typeof vi.fn>,
    list: window.api.stockCount.list as ReturnType<typeof vi.fn>,
    getByBarcode: window.api.products.getByBarcode as ReturnType<typeof vi.fn>,
    heldQuantities: window.api.heldCarts.heldQuantities as ReturnType<typeof vi.fn>,
    heldList: window.api.heldCarts.list as ReturnType<typeof vi.fn>
  }
}

beforeEach(() => {
  localStorage.clear()
  stock = { 'p-a': 12, 'p-b': 5, 'p-c': 4 }
  const all = [catFood, litter, chew, oldTreats]
  window.api = {
    products: {
      list: vi.fn().mockResolvedValue(all),
      getByBarcode: vi.fn(async (barcode: string) => all.find((p) => p.barcode === barcode) ?? null)
    },
    categories: { list: vi.fn().mockResolvedValue([catCategory]) },
    stockCount: {
      currentStock: vi.fn(async (productId: string) => stock[productId]),
      finish: vi.fn().mockResolvedValue({}),
      list: vi.fn().mockResolvedValue([]),
      items: vi.fn().mockResolvedValue([])
    },
    heldCarts: {
      heldQuantities: vi.fn().mockResolvedValue({}),
      list: vi.fn().mockResolvedValue([])
    }
  } as unknown as Window['api']
})

async function renderPage(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  render(<StockCountPage />)
  await screen.findByRole('cell', { name: 'Cat Food A 1kg' })
  return user
}

function rowOf(name: string): HTMLElement {
  return screen.getByRole('cell', { name }).closest('tr') as HTMLElement
}

function cellsOf(name: string): string[] {
  return within(rowOf(name))
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '')
}

function counted(name: string): HTMLElement {
  return screen.getByRole('spinbutton', { name: `Counted: ${name}` })
}

// In system, Difference (the Counted cell holds the input).
function systemAndDifference(name: string): [string, string] {
  const cells = cellsOf(name)
  return [cells[2], cells[4]]
}

async function countRow(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  value: string
): Promise<void> {
  await user.type(counted(name), value)
  await waitFor(() => expect(systemAndDifference(name)[0]).not.toBe('—'))
}

function finishButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Finish count' })
}

async function openFinish(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(finishButton())
  return screen.getByRole('dialog', { name: 'Finish count' })
}

describe('StockCountPage', () => {
  it('lists the active products, with In system and Difference blank until counted', async () => {
    await renderPage()

    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Product',
      'Barcode',
      'In system',
      'Counted',
      'Difference'
    ])
    expect(cellsOf('Cat Food A 1kg')).toEqual(['Cat Food A 1kg', '885000111', '—', '', '—'])
    expect(screen.queryByRole('cell', { name: /^Old Treats/ })).not.toBeInTheDocument()
    expect(counted('Cat Food A 1kg')).toHaveValue(null)
    expect(screen.queryByText(/^Started /)).not.toBeInTheDocument()
    expect(finishButton()).toBeDisabled()
    expect(api().currentStock).not.toHaveBeenCalled()
  })

  it('lists an inactive product that is in the draft, marked Inactive, and lets it be changed', async () => {
    saveDraft({
      startedAt: '2026-12-07T07:00:00.000Z',
      note: '',
      rows: { 'p-d': { systemQuantity: 3, countedQuantity: 2 } }
    })
    const user = await renderPage()

    const name = screen.getByRole('cell', { name: 'Old Treats Inactive' })
    expect(within(name).getByText('Inactive')).toBeInTheDocument()
    expect(counted('Old Treats')).toHaveValue(2)

    await user.type(counted('Old Treats'), '0')

    expect(loadDraft()?.rows['p-d']).toEqual({ systemQuantity: 3, countedQuantity: 20 })
    expect(finishButton()).toBeEnabled()
    expect(api().currentStock).not.toHaveBeenCalled()
  })

  it('filters by name or barcode and by category', async () => {
    const user = await renderPage()

    await user.type(screen.getByLabelText('Search'), '885000222')
    expect(screen.queryByRole('cell', { name: 'Cat Food A 1kg' })).not.toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Cat litter 6L' })).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Search'))
    await user.type(screen.getByLabelText('Search'), 'dog')
    expect(screen.getByRole('cell', { name: 'Dog chew S' })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: 'Cat litter 6L' })).not.toBeInTheDocument()

    await user.clear(screen.getByLabelText('Search'))
    await user.selectOptions(screen.getByLabelText('Category'), 'Cat')
    expect(screen.getByRole('cell', { name: 'Cat Food A 1kg' })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: 'Dog chew S' })).not.toBeInTheDocument()
  })

  describe('In system', () => {
    it('is read from the database when a row is first counted, and never again for that row', async () => {
      const user = await renderPage()

      await countRow(user, 'Cat Food A 1kg', '1')
      expect(api().currentStock).toHaveBeenCalledTimes(1)
      expect(api().currentStock).toHaveBeenCalledWith('p-a')
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '−11'])
      expect(screen.getByText(/^Started /)).toBeInTheDocument()

      stock['p-a'] = 99
      await user.type(counted('Cat Food A 1kg'), '0')

      expect(counted('Cat Food A 1kg')).toHaveValue(10)
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '−2'])
      expect(api().currentStock).toHaveBeenCalledTimes(1)
      expect(loadDraft()?.rows).toEqual({ 'p-a': { systemQuantity: 12, countedQuantity: 10 } })
    })

    it('keeps the latest Counted typed while the stock was being read', async () => {
      const user = await renderPage()
      const pending = deferred<number>()
      api().currentStock.mockReturnValueOnce(pending.promise)

      await user.type(counted('Cat Food A 1kg'), '10')
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['—', '—'])
      expect(finishButton()).toBeDisabled()
      pending.resolve(12)

      await waitFor(() => expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '−2']))
      expect(api().currentStock).toHaveBeenCalledTimes(1)
      expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 10 })
    })

    it('adds nothing when the field was emptied while the stock was being read', async () => {
      const user = await renderPage()
      const pending = deferred<number>()
      api().currentStock.mockReturnValueOnce(pending.promise)

      await user.type(counted('Cat Food A 1kg'), '3')
      await user.clear(counted('Cat Food A 1kg'))
      pending.resolve(12)
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['—', '—'])
      expect(loadDraft()).toBeNull()
    })

    it('brings no draft back when the count was discarded while the stock was being read', async () => {
      const user = await renderPage()
      const pending = deferred<number>()
      api().currentStock.mockReturnValueOnce(pending.promise)

      await user.type(counted('Cat Food A 1kg'), '3')
      await user.click(screen.getByRole('button', { name: 'Discard' }))
      await user.click(
        within(screen.getByRole('dialog', { name: 'Discard this count?' })).getByRole('button', {
          name: 'Discard'
        })
      )
      pending.resolve(12)
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(loadDraft()).toBeNull()
      expect(screen.queryByText(/^Started /)).not.toBeInTheDocument()
      expect(counted('Cat Food A 1kg')).toHaveValue(null)
    })

    it('shows a clean error when the stock cannot be read, and Finish waits for the row', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat litter 6L', '5')
      api().currentStock.mockRejectedValueOnce(
        new Error(
          "Error invoking remote method 'stockCount:currentStock': Error: Database is locked"
        )
      )

      await user.type(counted('Cat Food A 1kg'), '3')

      expect(await screen.findByRole('alert')).toHaveTextContent(/^Database is locked$/)
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['—', '—'])
      expect(finishButton()).toBeDisabled()
    })
  })

  describe('Counted', () => {
    it('asks for a whole number and holds Finish back', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')
      expect(finishButton()).toBeEnabled()

      await user.clear(counted('Cat litter 6L'))
      await user.type(counted('Cat litter 6L'), '1.5')

      expect(counted('Cat litter 6L')).toHaveAccessibleDescription('Enter a whole number')
      expect(counted('Cat litter 6L')).toHaveAttribute('aria-invalid', 'true')
      expect(finishButton()).toBeDisabled()
    })

    it('asks for 99,999 or less and holds Finish back', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')

      await user.type(counted('Cat litter 6L'), '100000')

      expect(counted('Cat litter 6L')).toHaveAccessibleDescription('Enter 99,999 or less')
      expect(counted('Cat litter 6L')).toHaveAttribute('aria-invalid', 'true')
      expect(finishButton()).toBeDisabled()

      await user.type(counted('Cat litter 6L'), '{Backspace}')

      expect(counted('Cat litter 6L')).not.toHaveAttribute('aria-invalid')
      expect(finishButton()).toBeEnabled()
      expect(loadDraft()?.rows['p-b']).toEqual({ systemQuantity: 5, countedQuantity: 10000 })
    })

    it('takes 99,999', async () => {
      const user = await renderPage()

      await countRow(user, 'Cat Food A 1kg', '99999')

      expect(counted('Cat Food A 1kg')).not.toHaveAttribute('aria-invalid')
      expect(finishButton()).toBeEnabled()
      expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 99999 })
    })

    it('asks for a whole number when the browser cannot read the text, and keeps the row', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')

      // jsdom never sets badInput; Chromium does for a lone `e`, and the value reads as ''.
      const input = counted('Cat Food A 1kg')
      Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true })
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.input(input, { target: { value: '' } })

      expect(input).toHaveAccessibleDescription('Enter a whole number')
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '—'])
      expect(finishButton()).toBeDisabled()
      // Its In system stays; the unreadable text is kept as '' so the error comes back too.
      expect(loadDraft()?.rows['p-a']).toEqual({
        systemQuantity: 12,
        countedQuantity: 10,
        invalidText: ''
      })
    })

    it('takes the row out when the unreadable text is deleted, so the earlier count is not saved', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')
      await countRow(user, 'Cat litter 6L', '6')
      const input = counted('Cat Food A 1kg')
      Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true })
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.input(input, { target: { value: '' } })

      // Deleting the `e`: the value stays '', so only input fires.
      Object.defineProperty(input, 'validity', { value: { badInput: false }, configurable: true })
      fireEvent.input(input, { target: { value: '' } })

      expect(input).not.toHaveAttribute('aria-invalid')
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['—', '—'])
      expect(Object.keys(loadDraft()?.rows ?? {})).toEqual(['p-b'])
      await user.click(within(await openFinish(user)).getByRole('button', { name: 'Finish count' }))
      expect(api().finish).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [{ productId: 'p-b', systemQuantity: 5, countedQuantity: 6 }]
        })
      )
    })

    it('takes the row out of the draft when emptied, and does not send it', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')
      await countRow(user, 'Cat litter 6L', '6')

      await user.clear(counted('Cat Food A 1kg'))

      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['—', '—'])
      expect(Object.keys(loadDraft()?.rows ?? {})).toEqual(['p-b'])
      const dialog = await openFinish(user)
      await user.click(within(dialog).getByRole('button', { name: 'Finish count' }))
      expect(api().finish).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [{ productId: 'p-b', systemQuantity: 5, countedQuantity: 6 }]
        })
      )
    })

    it('drops the draft once the last row is emptied', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')

      await user.clear(counted('Cat Food A 1kg'))

      expect(loadDraft()).toBeNull()
      expect(screen.queryByText(/^Started /)).not.toBeInTheDocument()
    })
  })

  describe('Scan barcode', () => {
    async function scan(user: ReturnType<typeof userEvent.setup>, barcode: string): Promise<void> {
      await user.type(screen.getByLabelText('Scan barcode'), `${barcode}{Enter}`)
    }

    it('adds one per scan, starting from blank, clears the box and highlights the row', async () => {
      const user = await renderPage()

      await scan(user, '885000111')
      await waitFor(() => expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '−11']))
      await scan(user, '885000111')

      await waitFor(() => expect(counted('Cat Food A 1kg')).toHaveValue(2))
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '−10'])
      expect(api().currentStock).toHaveBeenCalledTimes(1)
      expect(screen.getByLabelText('Scan barcode')).toHaveValue('')
      expect(rowOf('Cat Food A 1kg')).toHaveClass('is-highlighted')
      expect(rowOf('Cat litter 6L')).not.toHaveClass('is-highlighted')
      expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 2 })
    })

    it('adds to a typed Counted', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat litter 6L', '4')

      await scan(user, '885000222')

      await waitFor(() => expect(counted('Cat litter 6L')).toHaveValue(5))
    })

    it('says what was counted, even when the category hides the row', async () => {
      const user = await renderPage()
      await user.selectOptions(screen.getByLabelText('Category'), 'Cat')
      expect(screen.queryByRole('cell', { name: 'Cat litter 6L' })).not.toBeInTheDocument()

      await scan(user, '885000222')
      expect(await screen.findByRole('status')).toHaveTextContent(/^Counted Cat litter 6L: 1$/)
      await scan(user, '885000222')

      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/^Counted Cat litter 6L: 2$/)
      )
      await waitFor(() =>
        expect(loadDraft()?.rows['p-b']).toEqual({ systemQuantity: 5, countedQuantity: 2 })
      )
    })

    it('does not count past 99,999', async () => {
      saveDraft({
        startedAt: '2026-12-07T07:00:00.000Z',
        note: '',
        rows: { 'p-a': { systemQuantity: 12, countedQuantity: 99999 } }
      })
      const user = await renderPage()

      await scan(user, '885000111')

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /^Cat Food A 1kg can't be counted past 99,999$/
      )
      expect(counted('Cat Food A 1kg')).toHaveValue(99999)
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 99999 })
    })

    describe('when two scans come back before the page shows the first', () => {
      async function scanTwiceTogether(
        user: ReturnType<typeof userEvent.setup>,
        found: ProductRecord
      ): Promise<void> {
        const first = deferred<ProductRecord | null>()
        const second = deferred<ProductRecord | null>()
        api().getByBarcode.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
        await scan(user, found.barcode)
        await scan(user, found.barcode)
        await act(async () => {
          first.resolve(found)
          second.resolve(found)
        })
      }

      it('says the count that was stored', async () => {
        const user = await renderPage()

        await scanTwiceTogether(user, litter)

        expect(screen.getByRole('status')).toHaveTextContent(/^Counted Cat litter 6L: 2$/)
        expect(counted('Cat litter 6L')).toHaveValue(2)
        await waitFor(() =>
          expect(loadDraft()?.rows['p-b']).toEqual({ systemQuantity: 5, countedQuantity: 2 })
        )
      })

      it('says the second could not be counted past 99,999, with no success message for it', async () => {
        saveDraft({
          startedAt: '2026-12-07T07:00:00.000Z',
          note: '',
          rows: { 'p-a': { systemQuantity: 12, countedQuantity: 99998 } }
        })
        const user = await renderPage()

        await scanTwiceTogether(user, catFood)

        expect(screen.getByRole('alert')).toHaveTextContent(
          /^Cat Food A 1kg can't be counted past 99,999$/
        )
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        expect(counted('Cat Food A 1kg')).toHaveValue(99999)
        expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 99999 })
      })
    })

    // Spec: a scan makes a blank Counted 1. A field left wrong holds no count either, so the
    // earlier 10 the field no longer shows is not added to.
    describe('into a row whose Counted field was left wrong', () => {
      function makeWrong(text: string): void {
        const input = counted('Cat Food A 1kg')
        if (text === '5e') {
          // jsdom never sets badInput; Chromium does for `5e`, and the value reads as ''.
          Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true })
          fireEvent.change(input, { target: { value: '' } })
          fireEvent.input(input, { target: { value: '' } })
        } else {
          fireEvent.change(input, { target: { value: text } })
        }
      }

      it.each([
        ['5e', 'on the same page'],
        ['1.5', 'on the same page'],
        ['100000', 'on the same page'],
        ['5e', 'after the page opens again'],
        ['1.5', 'after the page opens again'],
        ['100000', 'after the page opens again']
      ])('counts %s as 1, %s, keeping In system', async (text, when) => {
        const user = userEvent.setup()
        const { unmount } = render(<StockCountPage />)
        await screen.findByRole('cell', { name: 'Cat Food A 1kg' })
        await countRow(user, 'Cat Food A 1kg', '10')
        makeWrong(text)
        expect(counted('Cat Food A 1kg')).toHaveAttribute('aria-invalid', 'true')
        if (when === 'after the page opens again') {
          unmount()
          render(<StockCountPage />)
          await screen.findByRole('cell', { name: 'Cat Food A 1kg' })
          expect(counted('Cat Food A 1kg')).toHaveAttribute('aria-invalid', 'true')
        }
        stock['p-a'] = 99

        await scan(user, '885000111')

        expect(await screen.findByRole('status')).toHaveTextContent(/^Counted Cat Food A 1kg: 1$/)
        expect(counted('Cat Food A 1kg')).toHaveValue(1)
        expect(counted('Cat Food A 1kg')).not.toHaveAttribute('aria-invalid')
        expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '−11'])
        expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 1 })
        expect(finishButton()).toBeEnabled()
        expect(api().currentStock).toHaveBeenCalledTimes(1)
      })
    })

    it('says when a barcode is not found, and changes nothing', async () => {
      const user = await renderPage()

      await scan(user, '999')

      expect(await screen.findByRole('alert')).toHaveTextContent(/^Barcode not found: 999$/)
      expect(api().currentStock).not.toHaveBeenCalled()
      expect(loadDraft()).toBeNull()
    })

    it("says an inactive product isn't counted, and changes nothing", async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')

      await scan(user, '885000444')

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /^Old Treats is inactive and isn't counted$/
      )
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(screen.queryByRole('cell', { name: /^Old Treats/ })).not.toBeInTheDocument()
      expect(api().currentStock).toHaveBeenCalledTimes(1)
      expect(Object.keys(loadDraft()?.rows ?? {})).toEqual(['p-a'])
    })

    // Spec: a product made inactive during the count can still have its difference saved.
    describe('an inactive product already in the count', () => {
      it('adds one, like an active product', async () => {
        saveDraft({
          startedAt: '2026-12-07T07:00:00.000Z',
          note: '',
          rows: { 'p-d': { systemQuantity: 3, countedQuantity: 2 } }
        })
        const user = await renderPage()

        await scan(user, '885000444')

        expect(await screen.findByRole('status')).toHaveTextContent(/^Counted Old Treats: 3$/)
        expect(counted('Old Treats')).toHaveValue(3)
        expect(rowOf('Old Treats Inactive')).toHaveClass('is-highlighted')
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        expect(loadDraft()?.rows['p-d']).toEqual({ systemQuantity: 3, countedQuantity: 3 })
        expect(api().currentStock).not.toHaveBeenCalled()
      })

      // '' is text the browser couldn't read (badInput): the field reads blank but holds a count.
      it.each(['1.5', ''])('counts 1 when its field was left wrong (%j)', async (invalidText) => {
        saveDraft({
          startedAt: '2026-12-07T07:00:00.000Z',
          note: '',
          rows: { 'p-d': { systemQuantity: 3, countedQuantity: 2, invalidText } }
        })
        const user = await renderPage()
        expect(counted('Old Treats')).toHaveAttribute('aria-invalid', 'true')

        await scan(user, '885000444')

        expect(await screen.findByRole('status')).toHaveTextContent(/^Counted Old Treats: 1$/)
        expect(counted('Old Treats')).toHaveValue(1)
        expect(counted('Old Treats')).not.toHaveAttribute('aria-invalid')
        expect(loadDraft()?.rows['p-d']).toEqual({ systemQuantity: 3, countedQuantity: 1 })
        expect(finishButton()).toBeEnabled()
      })

      it('is refused once its field is emptied, and stays listed and blank', async () => {
        saveDraft({
          startedAt: '2026-12-07T07:00:00.000Z',
          note: '',
          rows: { 'p-d': { systemQuantity: 3, countedQuantity: 2 } }
        })
        const user = await renderPage()
        await user.clear(counted('Old Treats'))
        expect(counted('Old Treats')).toHaveValue(null)
        expect(rowOf('Old Treats Inactive')).toBeInTheDocument()

        await scan(user, '885000444')

        expect(await screen.findByRole('alert')).toHaveTextContent(
          /^Old Treats is inactive and isn't counted$/
        )
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        expect(counted('Old Treats')).toHaveValue(null)
        expect(rowOf('Old Treats Inactive')).toBeInTheDocument()
        expect(loadDraft()).toBeNull()
        expect(api().currentStock).not.toHaveBeenCalled()
      })

      it('does not count past 99,999', async () => {
        saveDraft({
          startedAt: '2026-12-07T07:00:00.000Z',
          note: '',
          rows: { 'p-d': { systemQuantity: 3, countedQuantity: 99999 } }
        })
        const user = await renderPage()

        await scan(user, '885000444')

        expect(await screen.findByRole('alert')).toHaveTextContent(
          /^Old Treats can't be counted past 99,999$/
        )
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        expect(counted('Old Treats')).toHaveValue(99999)
        expect(loadDraft()?.rows['p-d']).toEqual({ systemQuantity: 3, countedQuantity: 99999 })
      })
    })

    describe('while a Counted field has focus', () => {
      // A scanner types the whole barcode and Enter within a few milliseconds; the frozen clock
      // makes every key arrive at the same moment.
      const scanTime = new Date('2026-12-07T07:00:00.000Z')

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(scanTime)
      })

      afterEach(() => {
        vi.useRealTimers()
      })

      it("counts the scanned product and leaves the focused field's value as it was", async () => {
        const user = await renderPage()
        await countRow(user, 'Cat litter 6L', '4')
        await user.click(counted('Cat litter 6L'))
        // The typed count was a while ago, so it is not part of the scan.
        vi.setSystemTime(Date.now() + 1000)

        await user.keyboard('885000111{Enter}')

        await waitFor(() => expect(counted('Cat Food A 1kg')).toHaveValue(1))
        await waitFor(() => expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '−11']))
        expect(counted('Cat litter 6L')).toHaveValue(4)
        expect(counted('Cat litter 6L')).toHaveFocus()
        expect(loadDraft()?.rows['p-b']).toEqual({ systemQuantity: 5, countedQuantity: 4 })
        expect(rowOf('Cat Food A 1kg')).toHaveClass('is-highlighted')
      })

      it('adds one to the focused product when its own barcode is scanned', async () => {
        const user = await renderPage()
        await countRow(user, 'Cat Food A 1kg', '4')
        await user.click(counted('Cat Food A 1kg'))
        // The typed count was a while ago, so it is not part of the scan.
        vi.setSystemTime(Date.now() + 1000)

        await user.keyboard('885000111{Enter}')

        await waitFor(() => expect(counted('Cat Food A 1kg')).toHaveValue(5))
        expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 5 })
      })

      describe('an inactive product', () => {
        beforeEach(() => {
          saveDraft({
            startedAt: '2026-12-07T07:00:00.000Z',
            note: '',
            rows: {
              'p-b': { systemQuantity: 5, countedQuantity: 4 },
              'p-d': { systemQuantity: 3, countedQuantity: 2 }
            }
          })
        })

        it('already in the count adds one when scanned into another field', async () => {
          const user = await renderPage()
          await user.click(counted('Cat litter 6L'))

          await user.keyboard('885000444{Enter}')

          await waitFor(() => expect(counted('Old Treats')).toHaveValue(3))
          expect(screen.getByRole('status')).toHaveTextContent(/^Counted Old Treats: 3$/)
          expect(counted('Cat litter 6L')).toHaveValue(4)
          expect(loadDraft()?.rows).toEqual({
            'p-b': { systemQuantity: 5, countedQuantity: 4 },
            'p-d': { systemQuantity: 3, countedQuantity: 3 }
          })
        })

        it('already in the count adds one when scanned into its own field', async () => {
          const user = await renderPage()
          await user.click(counted('Old Treats'))

          await user.keyboard('885000444{Enter}')

          await waitFor(() => expect(counted('Old Treats')).toHaveValue(3))
          expect(loadDraft()?.rows['p-d']).toEqual({ systemQuantity: 3, countedQuantity: 3 })
        })

        it('not in the count is refused, and the focused field keeps its value', async () => {
          localStorage.clear()
          const user = await renderPage()
          await countRow(user, 'Cat litter 6L', '4')
          await user.click(counted('Cat litter 6L'))
          // The typed count was a while ago, so it is not part of the scan.
          vi.setSystemTime(Date.now() + 1000)

          await user.keyboard('885000444{Enter}')

          expect(await screen.findByRole('alert')).toHaveTextContent(
            /^Old Treats is inactive and isn't counted$/
          )
          expect(counted('Cat litter 6L')).toHaveValue(4)
          expect(loadDraft()?.rows).toEqual({ 'p-b': { systemQuantity: 5, countedQuantity: 4 } })
        })
      })

      it('leaves a blank focused field blank and out of the draft', async () => {
        const user = await renderPage()
        await user.click(counted('Dog chew S'))

        await user.keyboard('885000222{Enter}')

        await waitFor(() => expect(counted('Cat litter 6L')).toHaveValue(1))
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(counted('Dog chew S')).toHaveValue(null)
        expect(systemAndDifference('Dog chew S')).toEqual(['—', '—'])
        expect(loadDraft()?.rows['p-c']).toBeUndefined()
      })

      it('counts one when its own barcode is scanned into its blank field', async () => {
        const user = await renderPage()
        await user.click(counted('Cat Food A 1kg'))
        // The scan's first digit puts the row in the draft before the scan is over.
        await user.keyboard('8')
        await waitFor(() => expect(loadDraft()?.rows['p-a']).toBeDefined())

        await user.keyboard('85000111{Enter}')

        await waitFor(() => expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '−11']))
        expect(counted('Cat Food A 1kg')).toHaveValue(1)
        expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 1 })
        expect(finishButton()).toBeEnabled()
      })

      it('shows the scan message for an unknown barcode, and the field keeps its value', async () => {
        const user = await renderPage()
        await countRow(user, 'Cat litter 6L', '4')
        await user.click(counted('Cat litter 6L'))
        // The typed count was a while ago, so it is not part of the scan.
        vi.setSystemTime(Date.now() + 1000)

        await user.keyboard('99999{Enter}')

        expect(await screen.findByRole('alert')).toHaveTextContent(/^Barcode not found: 99999$/)
        expect(counted('Cat litter 6L')).toHaveValue(4)
      })

      it('still lets a person type a count and press Enter', async () => {
        const user = await renderPage()
        await user.click(counted('Cat Food A 1kg'))

        for (const key of ['1', '2', '3', '4', '{Enter}']) {
          vi.setSystemTime(Date.now() + 200)
          await user.keyboard(key)
        }

        await waitFor(() => expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '+1222']))
        expect(counted('Cat Food A 1kg')).toHaveValue(1234)
        expect(api().getByBarcode).not.toHaveBeenCalled()
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      })
    })
  })

  it('starts the count when the first row is counted, even if the note was typed earlier', async () => {
    const noteTime = new Date('2026-12-07T07:00:00.000Z')
    const firstCountTime = new Date('2026-12-07T07:05:00.000Z')
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(noteTime)
      const user = await renderPage()
      await user.type(screen.getByLabelText('Note'), 'Cat food shelf')
      expect(screen.queryByText(/^Started /)).not.toBeInTheDocument()

      vi.setSystemTime(firstCountTime)
      await countRow(user, 'Cat Food A 1kg', '10')

      expect(loadDraft()?.startedAt).toBe(firstCountTime.toISOString())
      expect(screen.getByText(/^Started /)).toHaveTextContent(
        `Started ${formatDateTime(firstCountTime.toISOString())}`
      )
      expect(loadDraft()?.note).toBe('Cat food shelf')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the draft with Counted, In system and Started when the page opens again', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<StockCountPage />)
    await screen.findByRole('cell', { name: 'Cat Food A 1kg' })
    await countRow(user, 'Cat Food A 1kg', '10')
    const started = screen.getByText(/^Started /).textContent
    expect(started).toBe(`Started ${formatDateTime(loadDraft()?.startedAt ?? '')}`)
    unmount()

    stock['p-a'] = 99
    render(<StockCountPage />)
    await screen.findByRole('cell', { name: 'Cat Food A 1kg' })

    expect(counted('Cat Food A 1kg')).toHaveValue(10)
    expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '−2'])
    expect(screen.getByText(/^Started /)).toHaveTextContent(started ?? '')
    expect(api().currentStock).toHaveBeenCalledTimes(1)
  })

  // Switching to the POS tab and back, a reload or an app restart all open the page again.
  describe('a Counted field left wrong when the page opens again', () => {
    async function openAgain(unmount: () => void): Promise<void> {
      unmount()
      render(<StockCountPage />)
      await screen.findByRole('cell', { name: 'Cat Food A 1kg' })
    }

    async function renderForReopen(): Promise<{
      user: ReturnType<typeof userEvent.setup>
      unmount: () => void
    }> {
      const user = userEvent.setup()
      const { unmount } = render(<StockCountPage />)
      await screen.findByRole('cell', { name: 'Cat Food A 1kg' })
      await countRow(user, 'Cat Food A 1kg', '10')
      return { user, unmount }
    }

    it('comes back over 99,999 with its error, and the earlier 10,000 is never saved', async () => {
      const { user, unmount } = await renderForReopen()
      await countRow(user, 'Cat litter 6L', '1')
      await user.type(counted('Cat litter 6L'), '0000')
      expect(loadDraft()?.rows['p-b']?.countedQuantity).toBe(10000)
      await user.type(counted('Cat litter 6L'), '0')
      expect(counted('Cat litter 6L')).toHaveAccessibleDescription('Enter 99,999 or less')
      // Not +9995, worked out from the 10,000 the field no longer shows.
      expect(systemAndDifference('Cat litter 6L')).toEqual(['5', '—'])

      await openAgain(unmount)

      expect(counted('Cat litter 6L')).toHaveValue(100000)
      expect(counted('Cat litter 6L')).toHaveAccessibleDescription('Enter 99,999 or less')
      expect(systemAndDifference('Cat litter 6L')).toEqual(['5', '—'])
      expect(finishButton()).toBeDisabled()
      await user.click(finishButton())
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      // Typing over the text brings Finish back with the new count, against the In system noted
      // first (emptying the field would take the row out instead).
      stock['p-b'] = 99
      fireEvent.change(counted('Cat litter 6L'), { target: { value: '7' } })
      await user.click(within(await openFinish(user)).getByRole('button', { name: 'Finish count' }))

      expect(api().finish).toHaveBeenCalledTimes(1)
      expect(api().finish).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [
            { productId: 'p-a', systemQuantity: 12, countedQuantity: 10 },
            { productId: 'p-b', systemQuantity: 5, countedQuantity: 7 }
          ]
        })
      )
    })

    it('comes back as 1.5 with its error, not as the earlier 1', async () => {
      const { user, unmount } = await renderForReopen()
      await countRow(user, 'Cat litter 6L', '1')
      expect(loadDraft()?.rows['p-b']?.countedQuantity).toBe(1)
      await user.type(counted('Cat litter 6L'), '.5')
      expect(counted('Cat litter 6L')).toHaveAccessibleDescription('Enter a whole number')
      expect(loadDraft()?.rows['p-b']).toEqual({
        systemQuantity: 5,
        countedQuantity: 1,
        invalidText: '1.5'
      })

      await openAgain(unmount)

      expect(counted('Cat litter 6L')).toHaveValue(1.5)
      expect(counted('Cat litter 6L')).toHaveAccessibleDescription('Enter a whole number')
      expect(systemAndDifference('Cat litter 6L')).toEqual(['5', '—'])
      expect(finishButton()).toBeDisabled()
      expect(api().finish).not.toHaveBeenCalled()
      expect(api().currentStock).toHaveBeenCalledTimes(2)
    })

    it('comes back blank with its error when the browser could not read the text', async () => {
      const { unmount } = await renderForReopen()

      // jsdom never sets badInput; Chromium does for `5e`, and the value reads as ''.
      const input = counted('Cat Food A 1kg')
      Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true })
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.input(input, { target: { value: '' } })

      await openAgain(unmount)

      expect(counted('Cat Food A 1kg')).toHaveValue(null)
      expect(counted('Cat Food A 1kg')).toHaveAccessibleDescription('Enter a whole number')
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '—'])
      expect(finishButton()).toBeDisabled()
    })

    it('comes back with no error and still counted when the field was put right first', async () => {
      const { user, unmount } = await renderForReopen()
      await user.type(counted('Cat Food A 1kg'), '0000')
      await user.type(counted('Cat Food A 1kg'), '{Backspace}')

      await openAgain(unmount)

      expect(counted('Cat Food A 1kg')).toHaveValue(10000)
      expect(counted('Cat Food A 1kg')).not.toHaveAttribute('aria-invalid')
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['12', '+9988'])
      expect(finishButton()).toBeEnabled()
    })
  })

  describe('Discard', () => {
    it('asks first: Cancel keeps the draft, Discard clears it', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')

      await user.click(screen.getByRole('button', { name: 'Discard' }))
      const dialog = screen.getByRole('dialog', { name: 'Discard this count?' })
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 10 })
      expect(counted('Cat Food A 1kg')).toHaveValue(10)

      await user.click(screen.getByRole('button', { name: 'Discard' }))
      await user.click(
        within(screen.getByRole('dialog', { name: 'Discard this count?' })).getByRole('button', {
          name: 'Discard'
        })
      )

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(loadDraft()).toBeNull()
      expect(counted('Cat Food A 1kg')).toHaveValue(null)
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['—', '—'])
      expect(screen.queryByText(/^Started /)).not.toBeInTheDocument()
    })

    it('clears a field left wrong too, and nothing comes back when the page opens again', async () => {
      const user = userEvent.setup()
      const { unmount } = render(<StockCountPage />)
      await screen.findByRole('cell', { name: 'Cat Food A 1kg' })
      await countRow(user, 'Cat Food A 1kg', '10')
      fireEvent.change(counted('Cat Food A 1kg'), { target: { value: '100000' } })
      expect(loadDraft()?.rows['p-a']?.invalidText).toBe('100000')

      await user.click(screen.getByRole('button', { name: 'Discard' }))
      await user.click(
        within(screen.getByRole('dialog', { name: 'Discard this count?' })).getByRole('button', {
          name: 'Discard'
        })
      )

      expect(loadDraft()).toBeNull()
      expect(counted('Cat Food A 1kg')).toHaveValue(null)
      expect(counted('Cat Food A 1kg')).not.toHaveAttribute('aria-invalid')

      unmount()
      render(<StockCountPage />)
      await screen.findByRole('cell', { name: 'Cat Food A 1kg' })

      expect(counted('Cat Food A 1kg')).toHaveValue(null)
      expect(counted('Cat Food A 1kg')).not.toHaveAttribute('aria-invalid')
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['—', '—'])
      expect(finishButton()).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled()
    })

    it('is unavailable when nothing has been counted', async () => {
      await renderPage()

      expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled()
    })
  })

  describe('Finish count', () => {
    it('sums up the count before saving', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')
      await countRow(user, 'Cat litter 6L', '6')
      await countRow(user, 'Dog chew S', '4')

      const dialog = await openFinish(user)

      expect(
        within(dialog).getByText('3 products counted · 1 short (−2 pcs) · 1 over (+1 pc) · 1 match')
      ).toBeInTheDocument()
      expect(
        within(dialog).queryByText('Some counted products are in held carts')
      ).not.toBeInTheDocument()
      expect(api().finish).not.toHaveBeenCalled()
    })

    it('says pc for a single piece', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '11')
      await countRow(user, 'Cat litter 6L', '6')

      const dialog = await openFinish(user)

      expect(
        within(dialog).getByText('2 products counted · 1 short (−1 pc) · 1 over (+1 pc) · 0 match')
      ).toBeInTheDocument()
    })

    it('sends the In system noted when each row was first counted, the start time and the trimmed note', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')
      stock['p-a'] = 11
      await user.type(screen.getByLabelText('Note'), '  Cat food shelf  ')
      const startedAt = loadDraft()?.startedAt ?? ''

      const dialog = await openFinish(user)
      await user.click(within(dialog).getByRole('button', { name: 'Finish count' }))

      expect(api().finish).toHaveBeenCalledWith({
        startedAt,
        note: 'Cat food shelf',
        items: [{ productId: 'p-a', systemQuantity: 12, countedQuantity: 10 }]
      })
      expect(new Date(startedAt).toISOString()).toBe(startedAt)
    })

    it('sends a blank note as null and limits it to 200 characters', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')
      expect(screen.getByLabelText('Note')).toHaveAttribute('maxLength', '200')
      await user.type(screen.getByLabelText('Note'), '   ')

      await user.click(within(await openFinish(user)).getByRole('button', { name: 'Finish count' }))

      expect(api().finish).toHaveBeenCalledWith(expect.objectContaining({ note: null }))
    })

    it('clears the page and reloads History once saved', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')
      expect(api().list).toHaveBeenCalledTimes(1)

      await user.click(within(await openFinish(user)).getByRole('button', { name: 'Finish count' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(loadDraft()).toBeNull()
      expect(counted('Cat Food A 1kg')).toHaveValue(null)
      expect(systemAndDifference('Cat Food A 1kg')).toEqual(['—', '—'])
      expect(screen.queryByText(/^Started /)).not.toBeInTheDocument()
      await waitFor(() => expect(api().list).toHaveBeenCalledTimes(2))
    })

    it('saves once on a double click', async () => {
      const user = await renderPage()
      api().finish.mockReturnValue(new Promise(() => {}))
      await countRow(user, 'Cat Food A 1kg', '10')
      const dialog = await openFinish(user)

      await user.dblClick(within(dialog).getByRole('button', { name: 'Finish count' }))

      expect(api().finish).toHaveBeenCalledTimes(1)
      expect(within(dialog).getByRole('button', { name: 'Saving…' })).toBeDisabled()
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    })

    it('shows a clean error in the dialog and keeps the draft', async () => {
      const user = await renderPage()
      api().finish.mockRejectedValue(
        new Error(
          "Error invoking remote method 'stockCount:finish': StockCountValidationError: Stock of Cat Food A 1kg changed while counting — count it again"
        )
      )
      await countRow(user, 'Cat Food A 1kg', '10')
      const dialog = await openFinish(user)

      await user.click(within(dialog).getByRole('button', { name: 'Finish count' }))

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        /^Stock of Cat Food A 1kg changed while counting — count it again$/
      )
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: 'Finish count' })).toBeEnabled()
      expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 10 })
    })

    it('closes on Cancel without saving', async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')
      const dialog = await openFinish(user)

      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(api().finish).not.toHaveBeenCalled()
    })

    it("does not save on a scanner's Enter while the dialog is open", async () => {
      const user = await renderPage()
      await countRow(user, 'Cat Food A 1kg', '10')
      const dialog = await openFinish(user)
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()

      await user.keyboard('{Enter}')

      expect(api().finish).not.toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(loadDraft()?.rows['p-a']).toEqual({ systemQuantity: 12, countedQuantity: 10 })
    })
  })

  describe('held carts', () => {
    beforeEach(() => {
      api().heldQuantities.mockResolvedValue({ 'p-a': 3 })
      api().heldList.mockResolvedValue([
        { id: 'h-1', label: null, itemCount: 2, totalCents: 1000, heldAt: '' },
        { id: 'h-2', label: 'Khun Somchai', itemCount: 1, totalCents: 500, heldAt: '' }
      ])
    })

    it('warns about the held carts and shows what each product has in them', async () => {
      await renderPage()

      expect(
        await screen.findByText('2 held carts — count the goods in held baskets too')
      ).toBeInTheDocument()
      expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toContain(
        'Held'
      )
      expect(cellsOf('Cat Food A 1kg')[5]).toBe('3')
      expect(cellsOf('Cat litter 6L')[5]).toBe('')
    })

    it('warns again before saving when a counted product is in a held cart, without blocking', async () => {
      const user = await renderPage()
      await screen.findByText(/held carts —/)
      await countRow(user, 'Cat Food A 1kg', '10')

      const dialog = await openFinish(user)

      expect(
        within(dialog).getByText('Some counted products are in held carts')
      ).toBeInTheDocument()
      await user.click(within(dialog).getByRole('button', { name: 'Finish count' }))
      expect(api().finish).toHaveBeenCalledTimes(1)
    })

    it('has no warning or Held column when nothing is held', async () => {
      api().heldQuantities.mockResolvedValue({})
      api().heldList.mockResolvedValue([])
      await renderPage()
      await waitFor(() => expect(api().heldList).toHaveBeenCalled())

      expect(screen.queryByText(/held carts —/)).not.toBeInTheDocument()
      expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).not.toContain(
        'Held'
      )
    })

    it('shows a clean error when held carts cannot be loaded, and still lets products be counted', async () => {
      api().heldQuantities.mockRejectedValue(
        new Error(
          "Error invoking remote method 'heldCarts:heldQuantities': Error: Database is locked"
        )
      )
      const user = await renderPage()

      expect(await screen.findByRole('alert')).toHaveTextContent(/Database is locked$/)
      await countRow(user, 'Cat Food A 1kg', '10')
      expect(finishButton()).toBeEnabled()
    })
  })

  it('shows a clean error when the products cannot be loaded', async () => {
    ;(window.api.products.list as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Error invoking remote method 'products:list': Error: Database is locked")
    )
    render(<StockCountPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Database is locked$/)
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
  })

  it('shows the History of saved counts', async () => {
    api().list.mockResolvedValue([
      {
        id: 'c-1',
        startedAt: '2026-12-07T07:05:00.000Z',
        createdAt: '2026-12-07T07:40:00.000Z',
        note: 'Cat food shelf',
        productCount: 18,
        shortQuantity: 5,
        overQuantity: 1
      }
    ])
    await renderPage()

    expect(await screen.findByRole('cell', { name: 'Cat food shelf' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'History' })).toBeInTheDocument()
  })
})
