import { useEffect, useState } from 'react'
import { CONTACT_STATUSES, type ContactSort, type SortDirection, type StatusCounts } from '../../api/types'
import { useAppDispatch, useAppSelector } from '../../app/hooks'
import { STATUS_LABEL } from '../../lib/format'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { selectIsTeamLead } from '../auth/authSlice'
import { useListAgentsQuery } from '../agents/agentsApi'
import {
  agentChanged,
  archivedToggled,
  searchChanged,
  selectContactFilters,
  sortChanged,
  statusChanged,
} from './contactFiltersSlice'

const SORT_OPTIONS: { value: `${ContactSort}:${SortDirection}`; label: string }[] = [
  { value: 'last_interaction_at:desc', label: 'Most recent interaction' },
  { value: 'last_interaction_at:asc', label: 'Least recently contacted' },
  { value: 'created_at:desc', label: 'Newest first' },
  { value: 'created_at:asc', label: 'Oldest first' },
]

export function ContactFilters({ counts }: { counts?: StatusCounts }) {
  const dispatch = useAppDispatch()
  const filters = useAppSelector(selectContactFilters)
  const isTeamLead = useAppSelector(selectIsTeamLead)
  const { data: agents, isError: agentsFailed, refetch: retryAgents } = useListAgentsQuery(undefined, { skip: !isTeamLead })

  // Local input state, debounced into Redux so typing does not fire a request per key.
  const [search, setSearch] = useState(filters.search)
  const debouncedSearch = useDebouncedValue(search)
  useEffect(() => {
    if (debouncedSearch !== filters.search) dispatch(searchChanged(debouncedSearch))
  }, [debouncedSearch, filters.search, dispatch])

  return (
    <section className="filters" aria-label="Filters">
      <input
        type="search"
        placeholder="Search name, email, phone or company"
        aria-label="Search contacts"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        maxLength={100}
      />

      <select aria-label="Status" value={filters.status} onChange={(e) => dispatch(statusChanged(e.target.value as typeof filters.status))}>
        <option value="">All statuses{counts ? ` (${counts.total})` : ''}</option>
        {CONTACT_STATUSES.map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]}
            {counts ? ` (${counts[s]})` : ''}
          </option>
        ))}
      </select>

      {isTeamLead && (
        <select
          aria-label="Assigned agent"
          value={String(filters.agentId)}
          disabled={agentsFailed}
          onChange={(e) => {
            const v = e.target.value
            dispatch(agentChanged(v === '' || v === 'unassigned' ? v : Number(v)))
          }}
        >
          <option value="">All agents</option>
          <option value="unassigned">Unassigned</option>
          {agents?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      )}

      <select
        aria-label="Sort"
        value={`${filters.sort}:${filters.direction}`}
        onChange={(e) => {
          const [sort, direction] = e.target.value.split(':') as [ContactSort, SortDirection]
          dispatch(sortChanged({ sort, direction }))
        }}
      >
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>

      {isTeamLead && agentsFailed && (
        <span className="field-error">
          Agent list unavailable.{' '}
          <button type="button" className="btn-link" onClick={() => void retryAgents()}>
            Retry
          </button>
        </span>
      )}

      {isTeamLead && (
        <label className="checkbox">
          <input type="checkbox" checked={filters.archived} onChange={(e) => dispatch(archivedToggled(e.target.checked))} />
          Archived
        </label>
      )}
    </section>
  )
}
