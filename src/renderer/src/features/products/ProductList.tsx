import type { ProductRecord } from '../../../../shared/product'
import type { CategoryRecord } from '../../../../shared/category'
import { Money } from '../../../../shared/money'

export interface ProductListProps {
  products: ProductRecord[]
  onEdit: (product: ProductRecord) => void
  onShowHistory: (product: ProductRecord) => void
  onRepack: (product: ProductRecord) => void
  onReceive: (product: ProductRecord) => void
  onWriteOff: (product: ProductRecord) => void
  onPrintLabel: (product: ProductRecord) => void
  categories: CategoryRecord[]
  query?: string
  categoryFilterActive?: boolean
}

function EmptyIcon(): React.JSX.Element {
  return (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 7l1.5-3.5A1 1 0 0 1 5.4 3h13.2a1 1 0 0 1 .9.6L21 7M3 7v12a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V7M3 7h18M9 11a3 3 0 0 0 6 0"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ProductList({
  products,
  onEdit,
  onShowHistory,
  onRepack,
  onReceive,
  onWriteOff,
  onPrintLabel,
  categories,
  query,
  categoryFilterActive
}: ProductListProps): React.JSX.Element {
  if (products.length === 0) {
    if (categoryFilterActive) {
      return (
        <div className="empty-state">
          <EmptyIcon />
          <h2>No products in this category</h2>
          <p>Try a different category, or edit a product to assign it here.</p>
        </div>
      )
    }
    return (
      <div className="empty-state">
        <EmptyIcon />
        <h2>{query ? 'No matching products' : 'No products yet'}</h2>
        <p>
          {query
            ? `Nothing matches "${query}". Try a different barcode or name.`
            : 'Add your first product using the button above to get started.'}
        </p>
      </div>
    )
  }

  const categoryNameById = new Map(categories.map((category) => [category.id, category.name]))

  return (
    <table className="products-table">
      <thead>
        <tr>
          <th>Barcode</th>
          <th>Image</th>
          <th>Category</th>
          <th>Name</th>
          <th className="col-price">Price</th>
          <th className="col-stock">Stock</th>
          <th>Status</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {products.map((product) => (
          <tr key={product.id} className={product.isActive ? undefined : 'is-inactive'}>
            <td className="cell-barcode">{product.barcode}</td>
            <td>
              {product.imagePath ? (
                <img
                  src={`app-image://${product.imagePath}`}
                  alt={product.name}
                  className="cell-thumbnail"
                />
              ) : (
                <span className="cell-thumbnail-placeholder" aria-hidden="true" />
              )}
            </td>
            <td>{product.categoryId ? categoryNameById.get(product.categoryId) : '—'}</td>
            <td>{product.name}</td>
            <td className="cell-price">{Money.fromCents(product.priceCents).format()}</td>
            <td className="cell-stock">{product.stock}</td>
            <td>
              <span className={`badge ${product.isActive ? 'badge-active' : 'badge-inactive'}`}>
                {product.isActive ? 'Active' : 'Inactive'}
              </span>
            </td>
            <td className="cell-actions">
              <button type="button" className="btn btn-secondary" onClick={() => onEdit(product)}>
                Edit
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onShowHistory(product)}
                aria-label={`History for ${product.name}`}
              >
                History
              </button>
              {product.isActive && (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => onReceive(product)}
                    aria-label={`Receive ${product.name}`}
                  >
                    Receive
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => onRepack(product)}
                    aria-label={`Repack ${product.name}`}
                  >
                    Repack
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onPrintLabel(product)}
                aria-label={`Print label for ${product.name}`}
              >
                Print label
              </button>
              {/* Inactive products too: stock left on the shelf can still go off. */}
              {product.stock > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onWriteOff(product)}
                  aria-label={`Write off ${product.name}`}
                >
                  Write off
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default ProductList
