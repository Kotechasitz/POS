import { useEffect, useState } from 'react'
import type {
  CreateProductInput,
  ProductRecord,
  UpdateProductInput
} from '../../../../shared/product'
import type { CategoryRecord } from '../../../../shared/category'
import { Money } from '../../../../shared/money'
import { toUserMessage } from '../../lib/ipcError'
import ReceiptDetailsFields from './ReceiptDetailsFields'
import { EMPTY_RECEIPT_TEXT, parseReceiptDetails } from './receiptDetails'

export interface ProductFormProps {
  initialValues?: ProductRecord
  submitting: boolean
  error: string | null
  categories: CategoryRecord[]
  onSubmit: (input: CreateProductInput | UpdateProductInput) => void
  onCancel: () => void
}

function ProductForm({
  initialValues,
  submitting,
  error,
  categories,
  onSubmit,
  onCancel
}: ProductFormProps): React.JSX.Element {
  const [barcode, setBarcode] = useState(initialValues?.barcode ?? '')
  const [name, setName] = useState(initialValues?.name ?? '')
  const [priceBaht, setPriceBaht] = useState(
    initialValues ? Money.fromCents(initialValues.priceCents).toBaht().toString() : ''
  )
  const [stock, setStock] = useState(initialValues ? initialValues.stock.toString() : '')
  const [isActive, setIsActive] = useState(initialValues?.isActive ?? true)
  const [formError, setFormError] = useState<string | null>(null)
  const [categoryId, setCategoryId] = useState(initialValues?.categoryId ?? '')
  const [imageSourcePath, setImageSourcePath] = useState<string | null>(null)
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(
    initialValues?.imagePath ? `app-image://${initialValues.imagePath}` : null
  )
  const [imageCleared, setImageCleared] = useState(false)
  const [receiptText, setReceiptText] = useState(EMPTY_RECEIPT_TEXT)

  const isEditing = initialValues !== undefined
  // Details of the initial stock; the Edit form changes stock as an Adjustment instead.
  const stockCount = Number(stock)
  const showsReceiptFields = !isEditing && Number.isInteger(stockCount) && stockCount > 0

  // Self-heal against a category that's since been deleted (e.g. via
  // Category Manager while this form stays open) instead of silently
  // submitting a dead id — the same effectiveCategoryFilter pattern
  // ProductsPage already uses for its filter dropdown.
  const effectiveCategoryId = categories.some((category) => category.id === categoryId)
    ? categoryId
    : ''

  // Let the shop owner dismiss the dialog with Escape, matching how every
  // other dialog on their desktop behaves — but not mid-save, so an
  // in-flight create/update can't be abandoned by an accidental keypress.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !submitting) {
        onCancel()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onCancel, submitting])

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget && !submitting) {
      onCancel()
    }
  }

  async function handlePickImage(): Promise<void> {
    try {
      const picked = await window.api.images.pickProductImage()
      if (picked) {
        setImageSourcePath(picked.path)
        setImagePreviewUrl(picked.previewDataUrl)
        setImageCleared(false)
        setFormError(null)
      }
    } catch (err) {
      setFormError(toUserMessage(err))
    }
  }

  function handleRemoveImage(): void {
    setImageSourcePath(null)
    setImagePreviewUrl(null)
    setImageCleared(true)
  }

  function handleSubmit(event: React.FormEvent): void {
    event.preventDefault()

    if (barcode.trim().length === 0) {
      setFormError('Barcode is required')
      return
    }
    if (name.trim().length === 0) {
      setFormError('Product name is required')
      return
    }
    if (priceBaht.trim().length === 0) {
      setFormError('Price is required')
      return
    }
    const price = Money.parseBaht(priceBaht)
    if (!price) {
      setFormError('Price must be a non-negative number')
      return
    }
    const priceCents = price.cents
    const stockValue = Number(stock)
    if (!Number.isInteger(stockValue) || stockValue < 0) {
      setFormError('Stock must be a non-negative whole number')
      return
    }

    setFormError(null)
    if (isEditing) {
      onSubmit({
        barcode: barcode.trim(),
        name: name.trim(),
        priceCents,
        stock: stockValue,
        isActive,
        categoryId: effectiveCategoryId || null,
        ...(imageSourcePath ? { imageSourcePath } : {}),
        ...(imageCleared ? { clearImage: true } : {})
      })
    } else {
      // Only with stock: createProduct rejects an invalid receipt even at stock 0.
      const receipt = stockValue > 0 ? parseReceiptDetails(receiptText) : undefined
      if (receipt === null) {
        setFormError('Enter a cost of 0 or more, up to 2 decimals')
        return
      }
      onSubmit({
        barcode: barcode.trim(),
        name: name.trim(),
        priceCents,
        stock: stockValue,
        categoryId: effectiveCategoryId || undefined,
        ...(imageSourcePath ? { imageSourcePath } : {}),
        ...(receipt ? { receipt } : {})
      })
    }
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-form-title"
      >
        <form onSubmit={handleSubmit} noValidate>
          <h2 id="product-form-title">{isEditing ? 'Edit Product' : 'Add Product'}</h2>

          <div className="field">
            <label htmlFor="product-barcode">Barcode</label>
            <input
              id="product-barcode"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              disabled={submitting}
              autoFocus
            />
          </div>

          <div className="field">
            <label htmlFor="product-name">Name</label>
            <input
              id="product-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div className="field-row">
            <div className="field">
              <label htmlFor="product-price">Price (Baht)</label>
              <input
                id="product-price"
                type="number"
                step="0.01"
                min="0"
                value={priceBaht}
                onChange={(e) => setPriceBaht(e.target.value)}
                disabled={submitting}
              />
            </div>

            <div className="field">
              <label htmlFor="product-stock">Stock</label>
              <input
                id="product-stock"
                type="number"
                step="1"
                min="0"
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                disabled={submitting}
              />
            </div>
          </div>

          {showsReceiptFields && (
            <ReceiptDetailsFields
              value={receiptText}
              onChange={setReceiptText}
              disabled={submitting}
            />
          )}

          <div className="field">
            <label htmlFor="product-category">Category</label>
            <select
              id="product-category"
              value={effectiveCategoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              disabled={submitting}
            >
              <option value="">No category</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Product Image</label>
            <div className="image-picker">
              {imagePreviewUrl && (
                <img src={imagePreviewUrl} alt="Product preview" className="image-picker-preview" />
              )}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handlePickImage}
                disabled={submitting}
              >
                Choose Image
              </button>
              {imagePreviewUrl && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleRemoveImage}
                  disabled={submitting}
                >
                  Remove Image
                </button>
              )}
            </div>
          </div>

          {isEditing && (
            <label className="checkbox-field" htmlFor="product-active">
              <input
                id="product-active"
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                disabled={submitting}
              />
              Active
            </label>
          )}

          {(formError || error) && (
            <p role="alert" className="alert alert-danger">
              {formError ?? error}
            </p>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onCancel}
              disabled={submitting}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Saving…' : isEditing ? 'Save' : 'Add'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default ProductForm
