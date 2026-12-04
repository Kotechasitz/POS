import { useState } from 'react'
import { useMembers } from './useMembers'
import MemberForm from './MemberForm'
import type { MemberInput, MemberRecord } from '../../../../shared/member'

function MembersPage(): React.JSX.Element {
  const { members, loading, error, query, setQuery, createMember, updateMember } = useMembers()
  const [editingMember, setEditingMember] = useState<MemberRecord | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  function handleAddClick(): void {
    setEditingMember(null)
    setFormError(null)
    setShowForm(true)
  }

  function handleEdit(member: MemberRecord): void {
    setEditingMember(member)
    setFormError(null)
    setShowForm(true)
  }

  function handleCancel(): void {
    setShowForm(false)
  }

  async function handleSubmit(input: MemberInput): Promise<void> {
    setSubmitting(true)
    setFormError(null)
    try {
      if (editingMember) {
        await updateMember(editingMember.id, input)
      } else {
        await createMember(input)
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
        <h1>Members</h1>
        <div className="sales-history-toolbar">
          <div className="field">
            <label htmlFor="members-search">Search by phone or name</label>
            <input id="members-search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <button type="button" className="btn btn-primary" onClick={handleAddClick}>
            Add Member
          </button>
        </div>
      </div>

      <div className="products-card">
        {error && (
          <p role="alert" className="alert alert-danger alert-inline">
            {error}
          </p>
        )}
        {loading ? (
          <div className="loading-row">
            <span className="spinner" aria-hidden="true" />
            Loading members…
          </div>
        ) : error ? null : members.length === 0 ? (
          <div className="empty-state">
            <h2>{query ? 'No matching members' : 'No members yet'}</h2>
            <p>
              {query
                ? `Nothing matches "${query}". Try a different phone or name.`
                : 'Add a member here, or register one from the POS screen.'}
            </p>
          </div>
        ) : (
          <table className="products-table">
            <thead>
              <tr>
                <th>Phone</th>
                <th>Name</th>
                <th>Joined</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id}>
                  <td className="cell-barcode">{member.phone}</td>
                  <td>{member.name}</td>
                  <td>{new Date(member.createdAt).toLocaleDateString()}</td>
                  <td className="cell-actions">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleEdit(member)}
                      aria-label={`Edit ${member.name}`}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showForm && (
        <MemberForm
          key={editingMember?.id ?? 'new'}
          initialValues={editingMember ?? undefined}
          submitting={submitting}
          error={formError}
          onSubmit={handleSubmit}
          onCancel={handleCancel}
        />
      )}
    </div>
  )
}

export default MembersPage
