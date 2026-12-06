import { useEffect, useRef, useState } from 'react'
import { CONTACT_STATUSES, type ContactedFilter, type ContactSort, type ContactStatus, type SortDirection } from '../../api/types'
import { useAppDispatch, useAppSelector } from '../../app/hooks'
import { Icon } from '../../components/Icon'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { PHONE_QUERY, useMediaQuery } from '../../lib/useMediaQuery'
import { selectIsTeamLead } from '../auth/authSlice'
import { useListAgentsQuery } from '../agents/agentsApi'
import { STATUS_LABEL } from '../../lib/format'
import {
  agentChanged,
  archivedToggled,
  contactedChanged,
  statusChanged,
  searchChanged,
  selectContactFilters,
  sortChanged,
} from './contactFiltersSlice'

const SORT_OPTIONS: { value: `${ContactSort}:${SortDirection}`; label: string; short: string }[] = [
  { value: 'last_interaction_at:desc', label: 'Last contact, most recent first', short: 'Recent' },
  { value: 'last_interaction_at:asc', label: 'Last contact, longest ago first', short: 'Quiet first' },
  { value: 'status:asc', label: 'Status, New to Resolved', short: 'Status' },
  { value: 'status:desc', label: 'Status, Resolved to New', short: 'Status ↓' },
  { value: 'name:asc', label: 'Name, A to Z', short: 'A to Z' },
  { value: 'name:desc', label: 'Name, Z to A', short: 'Z to A' },
  { value: 'created_at:desc', label: 'Customer since, newest first', short: 'Newest' },
  { value: 'created_at:asc', label: 'Customer since, oldest first', short: 'Oldest' },
]

const CONTACTED_OPTIONS: { value: ContactedFilter | ''; label: string; short: string }[] = [
  { value: '', label: 'Any time', short: 'Any time' },
  { value: 'today', label: 'Today', short: 'Today' },
  { value: 'week', label: 'This week', short: 'This week' },
  { value: 'quiet', label: 'Quiet 2+ weeks', short: 'Quiet' },
  { value: 'never', label: 'Never contacted', short: 'Never' },
]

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
      <label className="searchbox" data-tip="Name, email, phone or company" data-tip-key="/">
        <Icon name="search" size={18} />
        <input
          id="contact-search"
          type="search"
          placeholder="Search contacts"
          aria-label="Search contacts"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          maxLength={100}
        />
        {!isPhone && search === '' && <kbd title="Press / to search">/</kbd>}
      </label>

      {isTeamLead && (
        <label className={filters.agentId !== '' ? 'tool is-set' : 'tool'}>
        <span className="tool-label">Agent</span>
        <select
          aria-label="Assigned agent"
          value={String(filters.agentId)}
          disabled={agentsFailed}
          onChange={(e) => {
            const v = e.target.value
            dispatch(agentChanged(v === '' || v === 'unassigned' ? v : Number(v)))
          }}
        >
          <option value="">All</option>
          <option value="unassigned">Unassigned</option>
          {agents?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        </label>
      )}

      {!isPhone && (
      <label className={filters.status ? 'tool is-set' : 'tool'} data-tip="Filter by status">
        <span className="tool-label">Status</span>
        <select aria-label="Filter by status" value={filters.status} onChange={(e) => dispatch(statusChanged(e.target.value as ContactStatus | ''))}>
          <option value="">All</option>
          {CONTACT_STATUSES.map((st) => (
            <option key={st} value={st}>
              {STATUS_LABEL[st]}
            </option>
          ))}
        </select>
      </label>
      )}

      <label className={filters.contacted ? 'tool is-set' : 'tool'} data-tip="Filter by last contact">
        <Icon name="clock" size={15} />
        <span className="tool-label">Last contact</span>
        <select aria-label="Filter by last contact" value={filters.contacted} onChange={(e) => dispatch(contactedChanged(e.target.value as ContactedFilter | ''))}>
          {CONTACTED_OPTIONS.map((o) => (
            <option key={o.value || 'any'} value={o.value}>
              {isPhone ? o.short : o.label}
            </option>
          ))}
        </select>
      </label>

      <label className="tool tool-sort" data-tip="Sort the list">
        <Icon name="sort" size={15} />
        <span className="tool-label">Sort</span>
        <select
          aria-label="Sort by"
          value={`${filters.sort}:${filters.direction}`}
          onChange={(e) => {
            const [sort, direction] = e.target.value.split(':') as [ContactSort, SortDirection]
            dispatch(sortChanged({ sort, direction }))
          }}
        >
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {isPhone ? o.short : o.label}
            </option>
          ))}
        </select>
      </label>

      {/* Always in the row (hidden when there is nothing to clear), so the table never jumps. */}
      {(
        <button
          type="button"
          className="btn-link clear-filters"
          data-tip="Search, status and last contact. The agent stays."
          style={filters.status || filters.contacted || filters.search ? undefined : { visibility: 'hidden' }}
          tabIndex={filters.status || filters.contacted || filters.search ? undefined : -1}
          onClick={() => {
            dispatch(statusChanged(''))
            dispatch(contactedChanged(''))
            dispatch(searchChanged(''))
          }}
        >
          <Icon name="close" size={14} />
          Clear filters
        </button>
      )}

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
