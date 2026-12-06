import { useRef, useState } from 'react'
import type { CartMember } from '../../../../shared/heldCart'
import {
  MEMBER_DISCOUNT_PERCENT,
  normalizePhone,
  type MemberRecord
} from '../../../../shared/member'
import { toUserMessage } from '../../lib/ipcError'

export interface MemberFieldProps {
  member: CartMember | null
  disabled: boolean
  onAttach: (member: CartMember) => void
  onRemove: () => void
  // Hands focus back to the scan field so the next scan can't land in the name field.
  onNotFound: () => void
}

type LookupStatus = 'idle' | 'invalid' | 'not-found'

// Label column on the left, controls on the right (main.css "POS checkout"),
// so the field takes one control's height in the cart panel.
function MemberField({
  member,
  disabled,
  onAttach,
  onRemove,
  onNotFound
}: MemberFieldProps): React.JSX.Element {
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [status, setStatus] = useState<LookupStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const phoneRef = useRef<HTMLInputElement>(null)

  function attach(found: MemberRecord): void {
    setPhone('')
    setName('')
    setStatus('idle')
    setError(null)
    onAttach({ id: found.id, name: found.name, phone: found.phone })
  }

  async function handleFind(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    const normalized = normalizePhone(phone)
    if (!normalized) {
      setStatus('invalid')
      phoneRef.current?.focus()
      return
    }
    setBusy(true)
    try {
      const found = await window.api.members.findByPhone(normalized)
      if (found) {
        attach(found)
      } else {
        setStatus('not-found')
        onNotFound()
      }
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRegister(): Promise<void> {
    setError(null)
    setBusy(true)
    try {
      attach(await window.api.members.create({ phone, name }))
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (member) {
    const memberLabel = `${member.name} (${member.phone})`
    return (
      <div className="field pos-member-field pos-member-field-attached">
        <div className="pos-discount-label-row">
          <span className="pos-member-label">Member</span>
          <span className="badge badge-active">{`Member −${MEMBER_DISCOUNT_PERCENT}%`}</span>
        </div>
        <div className="pos-member-row">
          <span className="pos-member-name" title={memberLabel}>
            {memberLabel}
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            aria-label="Remove member"
            onClick={onRemove}
            disabled={disabled}
          >
            Remove
          </button>
        </div>
      </div>
    )
  }

  const message =
    error ??
    (status === 'invalid'
      ? 'Invalid phone number'
      : status === 'not-found'
        ? 'No member with this phone'
        : null)

  return (
    <div className="field pos-member-field">
      <div className="pos-discount-label-row">
        <label htmlFor="pos-member-phone">Member phone</label>
      </div>
      <div className="pos-member-row">
        <form className="pos-member-row" onSubmit={handleFind}>
          <input
            id="pos-member-phone"
            ref={phoneRef}
            type="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value)
              setStatus('idle')
              setError(null)
            }}
            autoComplete="off"
            disabled={disabled}
          />
          <button type="submit" className="btn btn-secondary" disabled={disabled || busy}>
            Find
          </button>
        </form>
        {/* Not a form, so Enter (e.g. a scanner's) can't register; only a click does (PDPA). */}
        {status === 'not-found' && (
          <div className="pos-member-row pos-member-register">
            <input
              aria-label="New member name"
              placeholder="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              disabled={disabled}
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleRegister}
              disabled={disabled || busy || name.trim().length === 0}
            >
              Register
            </button>
          </div>
        )}
      </div>
      {message && (
        <span role="alert" className="pos-member-message">
          {message}
        </span>
      )}
    </div>
  )
}

export default MemberField
