import { Link, useNavigate } from 'react-router-dom'
import { toAppError } from '../../api/errors'
import { useAppDispatch, useAppSelector } from '../../app/hooks'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Spinner } from '../../components/Spinner'
import { StatusBadge } from '../../components/StatusBadge'
import { formatDate, formatRelative } from '../../lib/format'
import { ContactFilters } from './ContactFilters'
import { nextPage, previousPage, selectListParams, selectPageNumber } from './contactFiltersSlice'
import { useContactStatsQuery, useListContactsQuery } from './contactsApi'

export function ContactsListPage() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const params = useAppSelector(selectListParams)
  const pageNumber = useAppSelector(selectPageNumber)

  const { data, error, isLoading, isFetching, refetch } = useListContactsQuery(params)
  // The badge counts are secondary: if they fail, the list still works without them.
  const { data: counts } = useContactStatsQuery({ search: params.search, agent_id: params.agent_id, archived: params.archived })

  const contacts = data?.data ?? []
  const nextCursor = data?.meta.next_cursor ?? null

  return (
    <div className="stack">
      <div className="row-between">
        <h1>Contacts</h1>
        <Link className="btn" to="/contacts/new">
          New contact
        </Link>
      </div>

      <ContactFilters counts={counts} />

      {error && <ErrorBanner error={toAppError(error)} onRetry={refetch} title="Could not load contacts." />}

      {isLoading ? (
        <Spinner label="Loading contacts…" />
      ) : (
        !error && (
          <div className={isFetching ? 'table-wrap is-refreshing' : 'table-wrap'} aria-busy={isFetching}>
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Company</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Status</th>
                  <th>Agent</th>
                  <th>Last interaction</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((c) => (
                  <tr key={c.id} className="clickable" onClick={() => navigate(`/contacts/${c.id}`)}>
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
                    <td>{c.assigned_agent?.name ?? <span className="muted">Unassigned</span>}</td>
                    <td title={c.last_interaction_at ?? undefined}>{formatRelative(c.last_interaction_at)}</td>
                    <td>{formatDate(c.created_at)}</td>
                  </tr>
                ))}
                {contacts.length === 0 && (
                  <tr>
                    <td colSpan={8} className="empty">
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
