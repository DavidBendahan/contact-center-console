import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CONTACT_STATUSES, type ContactStatus } from '../../api/types'
import { toAppError } from '../../api/errors'
import { useAppDispatch, useAppSelector } from '../../app/hooks'
import { Avatar } from '../../components/Avatar'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Icon } from '../../components/Icon'
import { Spinner } from '../../components/Spinner'
import { StatusBadge } from '../../components/StatusBadge'
import { formatDate, formatRelative, STATUS_LABEL } from '../../lib/format'
import { selectCurrentUser, selectIsTeamLead } from '../auth/authSlice'
import { ContactFilters } from './ContactFilters'
import { selectRevokedIds } from './contactAccessSlice'
import {
  filtersRefreshed,
  nextPage,
  previousPage,
  selectContactFilters,
  selectListParams,
  selectPageNumber,
  statusChanged,
} from './contactFiltersSlice'
import { contactsApi, useContactStatsQuery, useListContactsQuery } from './contactsApi'

const today = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

function greeting(hour: number): string {
  if (hour < 5) return 'Good evening'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

function share(part: number | undefined, total: number | undefined): string {
  if (part === undefined || !total) return ''
  return `${Math.round((part / total) * 100)}%`
}

export function ContactsListPage() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const params = useAppSelector(selectListParams)
  const pageNumber = useAppSelector(selectPageNumber)
  const filters = useAppSelector(selectContactFilters)
  const user = useAppSelector(selectCurrentUser)

  const { data, currentData, error, isLoading, isFetching, refetch } = useListContactsQuery(params)
  // Badge counts are per scope and agent only (not per search term, which would make every
  // keystroke its own uncacheable aggregation). If they fail, the list still works.
  const { data: counts } = useContactStatsQuery({ agent_id: params.agent_id, archived: params.archived })

  // While new filters load, the previous rows stay visible but dimmed and inert, so nothing
  // from the old result can be opened by mistake.
  const stale = currentData === undefined && data !== undefined
  const revoked = useAppSelector(selectRevokedIds)
  // An agent's list holds only their own contacts, so an "Agent" column would repeat their name.
  const isTeamLead = useAppSelector(selectIsTeamLead)
  // A contact the server has refused since this page was cached is not shown again from
  // the cache; it comes back only if a fresh load returns it (contactAccessSlice).
  const contacts = ((currentData ?? data)?.data ?? []).filter((c) => revoked[c.id] === undefined)
  const nextCursor = data?.meta.next_cursor ?? null

  const firstName = user?.name.split(' ')[0] ?? ''
  const [now] = useState(() => new Date())
  const title = isTeamLead
    ? filters.agentId === 'unassigned'
      ? 'Unassigned contacts'
      : filters.archived
        ? 'Archived contacts'
        : 'All contacts'
    : `${greeting(now.getHours())}, ${firstName}`
  const total = counts?.total
  const subtitle = isTeamLead
    ? filters.agentId === 'unassigned'
      ? `${total ?? 'These'} customers are waiting for an owner. Open one to assign it.`
      : `${total ?? 'Every'} customers across the team. Open one to reassign or archive it.`
    : `${total ?? 'Your'} customers are assigned to you. The most recent conversation is at the top.`

  const tiles: { key: '' | ContactStatus; label: string; value: number | undefined }[] = [
    { key: '', label: 'All contacts', value: total },
    ...CONTACT_STATUSES.map((s) => ({ key: s, label: STATUS_LABEL[s], value: counts?.[s] })),
  ]

  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-head-text">
          <span className="eyebrow">{isTeamLead ? 'Team overview' : today.format(now)}</span>
          <h1>{title}</h1>
          <p className="page-sub">{subtitle}</p>
        </div>
        <div className="row">
          {/* Keyset pages follow the live order (DECISIONS 1): refresh restarts from the top
              and really asks the server again (invalidation), even when already on page one. */}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isFetching}
            onClick={() => {
              dispatch(filtersRefreshed())
              dispatch(contactsApi.util.invalidateTags(['ContactList', 'ContactStats']))
            }}
          >
            <Icon name="refresh" />
            Refresh
          </button>
          <Link className="btn btn-primary-lift" to="/contacts/new">
            <Icon name="plus" />
            New contact
          </Link>
        </div>
      </div>

      <div className="stat-row" role="group" aria-label="Filter by status">
        {tiles.map((t) => {
          const active = filters.status === t.key
          return (
            <button
              key={t.key || 'all'}
              type="button"
              className={active ? 'stat-tile is-active' : 'stat-tile'}
              aria-pressed={active}
              onClick={() => dispatch(statusChanged(t.key))}
            >
              <span className="stat-label">
                {t.key && <span className={`badge-dot dot-${t.key}`} aria-hidden="true" />}
                {t.label}
              </span>
              <span className="stat-figure">
                <span className="stat-value">{t.value ?? '–'}</span>
                {t.key && <span className="stat-share">{share(t.value, total)}</span>}
              </span>
            </button>
          )
        })}
      </div>

      <section className="panel">
        <ContactFilters />

        {error && (
          <div className="filters">
            <ErrorBanner error={toAppError(error)} onRetry={refetch} title="Could not load contacts." />
          </div>
        )}

        {isLoading ? (
          <div className="filters">
            <Spinner label="Loading contacts…" />
          </div>
        ) : (
          !error && (
            <div className={isFetching ? 'table-wrap is-refreshing' : 'table-wrap'} aria-busy={isFetching} inert={stale ? true : undefined}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Contact</th>
                    <th>Status</th>
                    {isTeamLead && <th>Agent</th>}
                    <th>Last interaction</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((c) => (
                    <tr key={c.id} className="clickable" onClick={() => !stale && navigate(`/contacts/${c.id}`)}>
                      <td>
                        <div className="person">
                          <Avatar name={c.name} />
                          <div className="person-text">
                            <Link to={`/contacts/${c.id}`} className="person-name" onClick={(e) => e.stopPropagation()}>
                              {c.name}
                            </Link>
                            <span className="person-sub">{c.company ?? 'No company'}</span>
                          </div>
                        </div>
                      </td>
                      <td className="cell-muted">
                        <span className="reach">
                          <span>{c.email ?? 'No email'}</span>
                          <span className="tabular">{c.phone ?? 'No phone'}</span>
                        </span>
                      </td>
                      <td>
                        <StatusBadge status={c.status} />
                      </td>
                      {isTeamLead && (
                        <td>
                          {c.assigned_agent ? (
                            <span className="agent-cell">
                              <Avatar name={c.assigned_agent.name} size="sm" />
                              {c.assigned_agent.name}
                            </span>
                          ) : (
                            <span className="tag-unassigned">Unassigned</span>
                          )}
                        </td>
                      )}
                      <td title={c.last_interaction_at ?? undefined}>
                        <span className="when">
                          <Icon name="clock" size={14} />
                          {formatRelative(c.last_interaction_at)}
                        </span>
                      </td>
                      <td className="cell-muted">{formatDate(c.created_at)}</td>
                    </tr>
                  ))}
                  {contacts.length === 0 && (
                    <tr>
                      <td colSpan={isTeamLead ? 6 : 5} className="empty">
                        <Icon name="inbox" size={28} />
                        <div>No contacts match these filters.</div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )
        )}

        <nav className="pager" aria-label="Pagination">
          <span className="muted small">25 per page</span>
          <div className="pager-buttons">
            <button type="button" className="btn btn-secondary" disabled={pageNumber <= 1 || isFetching} onClick={() => dispatch(previousPage())}>
              Previous
            </button>
            <span className="pager-page">Page {pageNumber}</span>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!nextCursor || isFetching}
              onClick={() => nextCursor && dispatch(nextPage(nextCursor))}
            >
              Next
            </button>
          </div>
        </nav>
      </section>
    </div>
  )
}
