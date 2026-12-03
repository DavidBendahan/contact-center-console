import { Link, useNavigate } from 'react-router-dom'
import { toAppError } from '../../api/errors'
import { useAppDispatch, useAppSelector } from '../../app/hooks'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Spinner } from '../../components/Spinner'
import { StatusBadge } from '../../components/StatusBadge'
import { formatDate, formatRelative } from '../../lib/format'
import { ContactFilters } from './ContactFilters'
import { filtersRefreshed, nextPage, previousPage, selectListParams, selectPageNumber } from './contactFiltersSlice'
import { contactsApi, useContactStatsQuery, useListContactsQuery } from './contactsApi'
import { selectRevokedIds } from './contactAccessSlice'
import { selectIsTeamLead } from '../auth/authSlice'

export function ContactsListPage() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const params = useAppSelector(selectListParams)
  const pageNumber = useAppSelector(selectPageNumber)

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

  return (
    <div className="stack">
      <div className="row-between">
        <h1>Contacts</h1>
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
            Refresh
          </button>
          <Link className="btn" to="/contacts/new">
            New contact
          </Link>
        </div>
      </div>

      <ContactFilters counts={counts} />

      {error && <ErrorBanner error={toAppError(error)} onRetry={refetch} title="Could not load contacts." />}

      {isLoading ? (
        <Spinner label="Loading contacts…" />
      ) : (
        !error && (
          <div className={isFetching ? 'table-wrap is-refreshing' : 'table-wrap'} aria-busy={isFetching} inert={stale ? true : undefined}>
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Company</th>
                  <th>Email</th>
                  <th>Phone</th>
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
                      <Link to={`/contacts/${c.id}`} onClick={(e) => e.stopPropagation()}>
                        {c.name}
                      </Link>
                    </td>
                    <td>{c.company ?? '—'}</td>
                    <td>{c.email ?? '—'}</td>
                    <td>{c.phone ?? '—'}</td>
                    <td>
                      <StatusBadge status={c.status} />
                    </td>
                    {isTeamLead && <td>{c.assigned_agent?.name ?? <span className="muted">Unassigned</span>}</td>}
                    <td title={c.last_interaction_at ?? undefined}>{formatRelative(c.last_interaction_at)}</td>
                    <td>{formatDate(c.created_at)}</td>
                  </tr>
                ))}
                {contacts.length === 0 && (
                  <tr>
                    <td colSpan={isTeamLead ? 8 : 7} className="empty">
                      No contacts match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )
      )}

      <nav className="pager" aria-label="Pagination">
        <button type="button" className="btn btn-secondary" disabled={pageNumber <= 1 || isFetching} onClick={() => dispatch(previousPage())}>
          ← Previous
        </button>
        <span className="muted">Page {pageNumber}</span>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={!nextCursor || isFetching}
          onClick={() => nextCursor && dispatch(nextPage(nextCursor))}
        >
          Next →
        </button>
      </nav>
    </div>
  )
}
