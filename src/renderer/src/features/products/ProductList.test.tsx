import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProductList from './ProductList'
import type { ProductRecord } from '../../../../shared/product'
import type { CategoryRecord } from '../../../../shared/category'

const products: ProductRecord[] = [
  {
    id: '1',
    barcode: '8850001000012',
    name: 'Coca Cola',
    priceCents: 2000,
    stock: 50,
    isActive: true,
    categoryId: null,
    imagePath: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: '2',
    barcode: '8850002000013',
    name: 'Water',
    priceCents: 1000,
    stock: 0,
    isActive: false,
    categoryId: null,
    imagePath: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
]

const beverages: CategoryRecord = { id: '1', name: 'Beverages', createdAt: '', updatedAt: '' }

const productWithCategory: ProductRecord = {
  id: '1',
  barcode: '111',
  name: 'Coke',
  priceCents: 2000,
  stock: 10,
  isActive: true,
  categoryId: '1',
  imagePath: 'abc123.png',
  createdAt: '',
  updatedAt: ''
}

const noopHandlers = {
  onEdit: vi.fn(),
  onShowHistory: vi.fn(),
  onRepack: vi.fn(),
  onReceive: vi.fn(),
  onWriteOff: vi.fn(),
  onPrintLabel: vi.fn()
}

describe('ProductList', () => {
  it('renders a row per product with formatted price and status', () => {
    render(<ProductList products={products} {...noopHandlers} categories={[]} />)

    expect(screen.getByText('Coca Cola')).toBeInTheDocument()
    expect(screen.getByText('฿20.00')).toBeInTheDocument()
    expect(screen.getByText('Water')).toBeInTheDocument()
    expect(screen.getByText('฿10.00')).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByText('Inactive')).toBeInTheDocument()
  })

  it('shows a friendly empty state when there are no products and no search is active', () => {
    render(<ProductList products={[]} {...noopHandlers} categories={[]} />)
    expect(screen.getByText('No products yet')).toBeInTheDocument()
  })

  it('shows a search-specific empty state when a query returns no matches', () => {
    render(<ProductList products={[]} {...noopHandlers} categories={[]} query="xyz" />)
    expect(screen.getByText('No matching products')).toBeInTheDocument()
    expect(screen.getByText(/Nothing matches "xyz"/)).toBeInTheDocument()
  })

  it('calls onEdit with the product when its Edit button is clicked', async () => {
    const user = userEvent.setup()
    const onEdit = vi.fn()
    render(
      <ProductList
        products={products}
        onEdit={onEdit}
        onShowHistory={vi.fn()}
        onRepack={vi.fn()}
        onReceive={vi.fn()}
        onWriteOff={vi.fn()}
        onPrintLabel={vi.fn()}
        categories={[]}
      />
    )

    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])

    expect(onEdit).toHaveBeenCalledWith(products[0])
  })

  it("calls onShowHistory with that row's product when its History button is clicked", async () => {
    const user = userEvent.setup()
    const onEdit = vi.fn()
    const onShowHistory = vi.fn()
    render(
      <ProductList
        products={products}
        onEdit={onEdit}
        onShowHistory={onShowHistory}
        onRepack={vi.fn()}
        onReceive={vi.fn()}
        onWriteOff={vi.fn()}
        onPrintLabel={vi.fn()}
        categories={[]}
      />
    )

    await user.click(screen.getByRole('button', { name: 'History for Water' }))

    expect(onShowHistory).toHaveBeenCalledWith(products[1])
    expect(onShowHistory).toHaveBeenCalledTimes(1)
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('shows Repack only on active rows and calls onRepack with that product', async () => {
    const user = userEvent.setup()
    const onRepack = vi.fn()
    render(
      <ProductList
        products={products}
        onEdit={vi.fn()}
        onShowHistory={vi.fn()}
        onRepack={onRepack}
        onReceive={vi.fn()}
        onWriteOff={vi.fn()}
        onPrintLabel={vi.fn()}
        categories={[]}
      />
    )

    expect(screen.queryByRole('button', { name: 'Repack Water' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Repack Coca Cola' }))

    expect(onRepack).toHaveBeenCalledWith(products[0])
    expect(onRepack).toHaveBeenCalledTimes(1)
  })

  it('shows Receive only on active rows and calls onReceive with that product', async () => {
    const user = userEvent.setup()
    const onReceive = vi.fn()
    const onRepack = vi.fn()
    render(
      <ProductList
        products={products}
        onEdit={vi.fn()}
        onShowHistory={vi.fn()}
        onRepack={onRepack}
        onReceive={onReceive}
        onWriteOff={vi.fn()}
        onPrintLabel={vi.fn()}
        categories={[]}
      />
    )

    expect(screen.queryByRole('button', { name: 'Receive Water' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Receive Coca Cola' }))

    expect(onReceive).toHaveBeenCalledWith(products[0])
    expect(onReceive).toHaveBeenCalledTimes(1)
    expect(onRepack).not.toHaveBeenCalled()
  })

  it('shows Write off on every row with stock, active or inactive, and calls onWriteOff with that product', async () => {
    const user = userEvent.setup()
    const onWriteOff = vi.fn()
    const inactiveWithStock: ProductRecord = {
      ...products[1],
      id: '3',
      name: 'Old Treats',
      stock: 2
    }
    render(
      <ProductList
        products={[...products, inactiveWithStock]}
        {...noopHandlers}
        onWriteOff={onWriteOff}
        categories={[]}
      />
    )

    expect(screen.queryByRole('button', { name: 'Write off Water' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Write off Coca Cola' })).toHaveTextContent(
      'Write off'
    )
    await user.click(screen.getByRole('button', { name: 'Write off Old Treats' }))

    expect(onWriteOff).toHaveBeenCalledWith(inactiveWithStock)
    expect(onWriteOff).toHaveBeenCalledTimes(1)
  })

  it('shows a Print label button for active and inactive products and calls onPrintLabel', async () => {
    const user = userEvent.setup()
    const onPrintLabel = vi.fn()
    render(
      <ProductList
        products={products}
        {...noopHandlers}
        onPrintLabel={onPrintLabel}
        categories={[]}
      />
    )

    expect(screen.getByRole('button', { name: 'Print label for Coca Cola' })).toHaveTextContent(
      'Print label'
    )
    await user.click(screen.getByRole('button', { name: 'Print label for Water' }))

    expect(onPrintLabel).toHaveBeenCalledWith(products[1])
    expect(onPrintLabel).toHaveBeenCalledTimes(1)
  })

  it('shows the category name for a product with a category assigned', () => {
    render(
      <ProductList products={[productWithCategory]} {...noopHandlers} categories={[beverages]} />
    )
    expect(screen.getByText('Beverages')).toBeInTheDocument()
  })

  it('shows a dash for a product with no category', () => {
    const noCategory = { ...productWithCategory, categoryId: null }
    render(<ProductList products={[noCategory]} {...noopHandlers} categories={[beverages]} />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it("renders a product's image via the app-image:// protocol", () => {
    render(
      <ProductList products={[productWithCategory]} {...noopHandlers} categories={[beverages]} />
    )
    expect(screen.getByAltText('Coke')).toHaveAttribute('src', 'app-image://abc123.png')
  })

  it('renders a placeholder for a product with no image', () => {
    const noImage = { ...productWithCategory, imagePath: null }
    render(<ProductList products={[noImage]} {...noopHandlers} categories={[beverages]} />)
    expect(screen.queryByAltText('Coke')).not.toBeInTheDocument()
  })

  it('shows a category-specific empty state when the category filter matches nothing', () => {
    render(
      <ProductList products={[]} {...noopHandlers} categories={[]} categoryFilterActive={true} />
    )
    expect(screen.getByText('No products in this category')).toBeInTheDocument()
  })

  it('prefers the generic empty state when categoryFilterActive is not set', () => {
    render(<ProductList products={[]} {...noopHandlers} categories={[]} />)
    expect(screen.getByText('No products yet')).toBeInTheDocument()
  })
})
