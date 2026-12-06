import { useEffect, useRef, useState } from 'react'
import type { ContactSort, SortDirection } from '../../api/types'
import { useAppDispatch, useAppSelector } from '../../app/hooks'
import { Icon } from '../../components/Icon'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { PHONE_QUERY, useMediaQuery } from '../../lib/useMediaQuery'
import { selectIsTeamLead } from '../auth/authSlice'
import { useListAgentsQuery } from '../agents/agentsApi'
import {
  agentChanged,
  archivedToggled,
  searchChanged,
  selectContactFilters,
  sortChanged,
} from './contactFiltersSlice'

const SORT_OPTIONS: { value: `${ContactSort}:${SortDirection}`; label: string }[] = [
  { value: 'last_interaction_at:desc', label: 'Most recent interaction' },
  { value: 'last_interaction_at:asc', label: 'Least recently contacted' },
  { value: 'created_at:desc', label: 'Newest first' },
  { value: 'created_at:asc', label: 'Oldest first' },
]

/** On a phone the sort control is small, so it says the current order in a word or two. */
const SHORT_SORT: Record<string, string> = {
  'last_interaction_at:desc': 'Recent',
  'last_interaction_at:asc': 'Quiet first',
  'created_at:desc': 'Newest',
  'created_at:asc': 'Oldest',
}

/** Status is chosen with the tiles above the table (ContactsListPage). */
export function ContactFilters() {
  const dispatch = useAppDispatch()
  const filters = useAppSelector(selectContactFilters)
  const isTeamLead = useAppSelector(selectIsTeamLead)
  const isPhone = useMediaQuery(PHONE_QUERY)
  const { data: agents, isError: agentsFailed, refetch: retryAgents } = useListAgentsQuery(undefined, { skip: !isTeamLead })

  // Local input state, debounced into Redux so typing does not fire a request per key.
  const [search, setSearch] = useState(filters.search)
  // "Clear filters" empties the search from outside: follow it.
  const [lastSeen, setLastSeen] = useState(filters.search)
  if (filters.search !== lastSeen) {
    setLastSeen(filters.search)
    if (filters.search === '') setSearch('')
  }
  const debouncedSearch = useDebouncedValue(search)
  // Dispatch only when the typed value settles on something new, so an outside reset is not
  // undone by the previous debounced value.
  const settled = useRef(debouncedSearch)
  useEffect(() => {
    if (debouncedSearch === settled.current) return
    settled.current = debouncedSearch
    if (debouncedSearch !== filters.search) dispatch(searchChanged(debouncedSearch))
  }, [debouncedSearch, filters.search, dispatch])

  return (
    <section className="filters" aria-label="Filters">
      <label className="searchbox">
        <Icon name="search" size={18} />
        <input
          id="contact-search"
          type="search"
          placeholder={isPhone ? 'Search contacts' : 'Search by name, email, phone or company'}
          aria-label="Search contacts"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          maxLength={100}
        />
        {!isPhone && search === '' && <kbd title="Press / to search">/</kbd>}
      </label>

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

      <label className={isPhone ? 'sort-icon' : 'sort-plain'} title="Sort order">
        {isPhone && <Icon name="sort" size={18} />}
        {isPhone && <span className="sort-label">{SHORT_SORT[`${filters.sort}:${filters.direction}`]}</span>}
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
      </label>

      {isTeamLead && agentsFailed && (
        <span className="field-error">
          Agent list unavailable.{' '}
          <button type="button" className="btn-link" onClick={() => void retryAgents()}>
            Retry
          </button>
        </span>
      )}

      {isTeamLead && (
        <label className="check">
          <input type="checkbox" checked={filters.archived} onChange={(e) => dispatch(archivedToggled(e.target.checked))} />
          Archived
        </label>
      )}
    </section>
  )
}
