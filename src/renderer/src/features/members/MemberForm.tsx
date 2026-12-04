import { useEffect, useState } from 'react'
import type { MemberInput, MemberRecord } from '../../../../shared/member'

export interface MemberFormProps {
  initialValues?: MemberRecord
  submitting: boolean
  error: string | null
  onSubmit: (input: MemberInput) => void
  onCancel: () => void
}

// Phone format, blank name, name length and a taken phone are all checked by
// the main process; its message comes back through `error`.
function MemberForm({
  initialValues,
  submitting,
  error,
  onSubmit,
  onCancel
}: MemberFormProps): React.JSX.Element {
  const [phone, setPhone] = useState(initialValues?.phone ?? '')
  const [name, setName] = useState(initialValues?.name ?? '')
  const isEditing = initialValues !== undefined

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

  function handleSubmit(event: React.FormEvent): void {
    event.preventDefault()
    onSubmit({ phone, name })
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-form-title"
      >
        <form onSubmit={handleSubmit} noValidate>
          <h2 id="member-form-title">{isEditing ? 'Edit Member' : 'Add Member'}</h2>

          <div className="field">
            <label htmlFor="member-phone">Phone</label>
            <input
              id="member-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              disabled={submitting}
              autoFocus
            />
          </div>

          <div className="field">
            <label htmlFor="member-name">Name</label>
            <input
              id="member-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
            />
          </div>

          {error && (
            <p role="alert" className="alert alert-danger">
              {error}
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

export default MemberForm
