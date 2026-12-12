import { useState } from 'react'
import { useProducts } from './useProducts'
import ProductList from './ProductList'
import ProductForm from './ProductForm'
import { useCategories } from '../categories/useCategories'
import CategoryManager from '../categories/CategoryManager'
import StockHistoryModal from './StockHistoryModal'
import RepackModal from './RepackModal'
import ReceiveModal from './ReceiveModal'
import WriteOffModal from './WriteOffModal'
import ProductImportModal from './ProductImportModal'
import LabelModal from './LabelModal'
import { toUserMessage } from '../../lib/ipcError'
import type {
  CreateProductInput,
  ProductRecord,
  UpdateProductInput
} from '../../../../shared/product'

function SearchIcon(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.35-4.35"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ProductsPage(): React.JSX.Element {
  const {
    products,
    loading,
    error,
    query,
    setQuery,
    createProduct,
    updateProduct,
    repack,
    receive,
    refresh
  } = useProducts()
  const {
    categories,
    loading: categoriesLoading,
    error: categoriesError,
    createCategory,
    updateCategory,
    deleteCategory,
    refresh: refreshCategories
  } = useCategories()
  const [categoryFilter, setCategoryFilter] = useState('')
  const [showCategoryManager, setShowCategoryManager] = useState(false)
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [historyProduct, setHistoryProduct] = useState<ProductRecord | null>(null)
  const [repackTarget, setRepackTarget] = useState<{
    product: ProductRecord
    allProducts: ProductRecord[]
  } | null>(null)
  const [repackError, setRepackError] = useState<string | null>(null)
  const [receiveProduct, setReceiveProduct] = useState<ProductRecord | null>(null)
  const [writeOffProduct, setWriteOffProduct] = useState<ProductRecord | null>(null)
  const [labelProduct, setLabelProduct] = useState<ProductRecord | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportMessage, setExportMessage] = useState<{
    tone: 'success' | 'danger'
    text: string
  } | null>(null)

  // If the category currently selected in the filter gets deleted (from the
  // Category Manager modal, which shares this same categories list), treat
  // the filter as cleared instead of leaving the dropdown pointed at an id
  // that no longer has a matching <option> — a dead-end filter that would
  // otherwise silently show "no products" with no visible cause. Derived at
  // render time rather than synced via an effect, so a deleted category's
  // id never needs to be written back into state.
  const effectiveCategoryFilter = categories.some((category) => category.id === categoryFilter)
    ? categoryFilter
    : ''

  const filteredProducts = effectiveCategoryFilter
    ? products.filter((product) => product.categoryId === effectiveCategoryFilter)
    : products
  const categoryFilterActive = effectiveCategoryFilter !== '' && products.length > 0

  // "Ready" rather than "not loading": categoriesLoading also flips true on
  // every reload triggered by a Category Manager mutation (add/rename/
  // delete), not just the initial fetch. Gating the table on that flag
  // unconditionally would hide the whole product list during every such
  // mutation, not just the first load. Once categories has data, a
  // background reload no longer counts as "not ready."
  const categoriesReady = !categoriesLoading || categories.length > 0

  function handleAddClick(): void {
    setEditingProduct(null)
    setFormError(null)
    setShowForm(true)
  }

  function handleEdit(product: ProductRecord): void {
    setEditingProduct(product)
    setFormError(null)
    setShowForm(true)
  }

  function handleCancel(): void {
    setShowForm(false)
  }

  // The page's list follows the search box; Into product must offer every product.
  async function handleRepackClick(product: ProductRecord): Promise<void> {
    setRepackError(null)
    try {
      const allProducts = await window.api.products.list()
      setRepackTarget({ product, allProducts })
    } catch (err) {
      setRepackError(toUserMessage(err))
    }
  }

  // refresh() shows its own failure as the page error, so nothing is left to await.
  function handleWrittenOff(): void {
    setWriteOffProduct(null)
    void refresh()
  }

  async function handleExportClick(): Promise<void> {
    setExporting(true)
    setExportMessage(null)
    try {
      const result = await window.api.products.exportCsv()
      if (result.status === 'SAVED') {
        setExportMessage({ tone: 'success', text: `Exported ${result.count} products` })
      }
    } catch (err) {
      // EBUSY: Excel (or another app) has the file open. EPERM: a protected folder or read-only file.
      const message = err instanceof Error ? err.message : ''
      let text = toUserMessage(err)
      if (/\bEBUSY\b/.test(message)) {
        text = 'Close the file in Excel (or any app using it) and try again'
      } else if (/\bEPERM\b/.test(message)) {
        text =
          "Can't save there: the folder is protected or the file is read-only. Choose another folder."
      }
      setExportMessage({ tone: 'danger', text })
    } finally {
      setExporting(false)
    }
  }

  // An import can add categories as well as products. Both refreshes show their own errors.
  function handleImported(): void {
    void Promise.all([refresh(), refreshCategories()])
  }

  async function handleSubmit(input: CreateProductInput | UpdateProductInput): Promise<void> {
    setSubmitting(true)
    setFormError(null)
    try {
      if (editingProduct) {
        await updateProduct(editingProduct.id, input as UpdateProductInput)
      } else {
        await createProduct(input as CreateProductInput)
      }
      setShowForm(false)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="products-page">
      <div className="products-header">
        <h1>Products</h1>
        <div className="products-toolbar">
          <div className="search-field">
            <SearchIcon />
            <input
              aria-label="Search products"
              placeholder="Search by barcode or name"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button type="button" className="btn btn-primary" onClick={handleAddClick}>
            Add Product
          </button>
          <select
            aria-label="Filter by category"
            value={effectiveCategoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="">All Categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowCategoryManager(true)}
          >
            Manage Categories
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleExportClick}
            disabled={exporting}
          >
            Export CSV
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setShowImport(true)}>
            Import CSV
          </button>
        </div>
      </div>

      <div className="products-card">
        {loading && (
          <div className="loading-row">
            <span className="spinner" />
            Loading products…
          </div>
        )}
        {error && (
          <p role="alert" className="alert alert-danger alert-inline">
            {error}
          </p>
        )}
        {repackError && (
          <p role="alert" className="alert alert-danger alert-inline">
            {repackError}
          </p>
        )}
        {exportMessage?.tone === 'success' && (
          <p role="status" className="alert alert-success alert-inline">
            {exportMessage.text}
          </p>
        )}
        {exportMessage?.tone === 'danger' && (
          <p role="alert" className="alert alert-danger alert-inline">
            {exportMessage.text}
          </p>
        )}
        {/* Wait on both loads before rendering rows: mounting as soon as
            products arrive (without waiting on categories) would render
            every categorized product's category cell blank — not the
            intentional "—" for "no category" — until categories catch up. */}
        {!loading && categoriesReady && !error && (
          <ProductList
            products={filteredProducts}
            onEdit={handleEdit}
            onShowHistory={setHistoryProduct}
            onRepack={handleRepackClick}
            onReceive={setReceiveProduct}
            onWriteOff={setWriteOffProduct}
            onPrintLabel={setLabelProduct}
            categories={categories}
            query={query}
            categoryFilterActive={categoryFilterActive}
          />
        )}
      </div>

      {showForm && (
        <ProductForm
          key={editingProduct?.id ?? 'new'}
          initialValues={editingProduct ?? undefined}
          submitting={submitting}
          error={formError}
          categories={categories}
          onSubmit={handleSubmit}
          onCancel={handleCancel}
        />
      )}

      {showCategoryManager && (
        <CategoryManager
          categories={categories}
          loading={categoriesLoading}
          error={categoriesError}
          onCreate={createCategory}
          onUpdate={updateCategory}
          onDelete={deleteCategory}
          onClose={() => setShowCategoryManager(false)}
        />
      )}

      {historyProduct && (
        <StockHistoryModal
          key={historyProduct.id}
          product={historyProduct}
          onClose={() => setHistoryProduct(null)}
        />
      )}

      {repackTarget && (
        <RepackModal
          key={repackTarget.product.id}
          product={repackTarget.product}
          products={repackTarget.allProducts}
          onRepack={repack}
          onClose={() => setRepackTarget(null)}
        />
      )}

      {receiveProduct && (
        <ReceiveModal
          key={receiveProduct.id}
          product={receiveProduct}
          onReceive={receive}
          onClose={() => setReceiveProduct(null)}
        />
      )}

      {writeOffProduct && (
        <WriteOffModal
          key={writeOffProduct.id}
          productId={writeOffProduct.id}
          onWrittenOff={handleWrittenOff}
          onCancel={() => setWriteOffProduct(null)}
        />
      )}

      {labelProduct && (
        <LabelModal
          key={labelProduct.id}
          product={labelProduct}
          onClose={() => setLabelProduct(null)}
        />
      )}

      {showImport && (
        <ProductImportModal onClose={() => setShowImport(false)} onImported={handleImported} />
      )}
    </div>
  )
}

export default ProductsPage
