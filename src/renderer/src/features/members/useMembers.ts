import { useCallback, useEffect, useState } from 'react'
import type { MemberInput, MemberRecord } from '../../../../shared/member'
import { toUserMessage } from '../../lib/ipcError'

export interface UseMembersResult {
  members: MemberRecord[]
  loading: boolean
  error: string | null
  query: string
  setQuery: (query: string) => void
  createMember: (input: MemberInput) => Promise<MemberRecord>
  updateMember: (id: string, input: MemberInput) => Promise<MemberRecord>
}

// `loading` is first load only, so a search keeps old rows instead of flashing a spinner.
export function useMembers(): UseMembersResult {
  const [members, setMembers] = useState<MemberRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  const reload = useCallback(async (currentQuery: string, ignore: { current: boolean }) => {
    try {
      const result = await window.api.members.list(currentQuery || undefined)
      if (!ignore.current) {
        setMembers(result)
        setError(null)
      }
    } catch (err) {
      if (!ignore.current) {
        setError(toUserMessage(err))
      }
    } finally {
      if (!ignore.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    const ignore = { current: false }
    // reload() only sets state after its first await; the rule can't see that.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload(query, ignore)
    return () => {
      ignore.current = true
    }
  }, [query, reload])

  const createMember = useCallback(
    async (input: MemberInput): Promise<MemberRecord> => {
      let created: MemberRecord
      try {
        created = await window.api.members.create(input)
      } catch (err) {
        throw new Error(toUserMessage(err))
      }
      await reload(query, { current: false })
      return created
    },
    [query, reload]
  )

  const updateMember = useCallback(
    async (id: string, input: MemberInput): Promise<MemberRecord> => {
      let updated: MemberRecord
      try {
        updated = await window.api.members.update(id, input)
      } catch (err) {
        throw new Error(toUserMessage(err))
      }
      await reload(query, { current: false })
      return updated
    },
    [query, reload]
  )

  return { members, loading, error, query, setQuery, createMember, updateMember }
}
