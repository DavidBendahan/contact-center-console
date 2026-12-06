import { Fragment, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CONTACT_STATUSES, type ContactSort, type ContactStatus } from '../../api/types'
import { toAppError } from '../../api/errors'
import { useAppDispatch, useAppSelector } from '../../app/hooks'
import { Avatar } from '../../components/Avatar'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Icon } from '../../components/Icon'
import { DateChip, LastContactChip } from '../../components/Chips'
import { StatusMenu } from '../../components/StatusMenu'
import { STATUS_LABEL } from '../../lib/format'
import { clearOpened, peekOpened, rememberList, rememberOpened } from '../../lib/listMemory'
import { useNow } from '../../lib/useNow'
import { useTitle } from '../../lib/useTitle'
import { PHONE_QUERY, useMediaQuery } from '../../lib/useMediaQuery'
import { selectCurrentUser, selectIsTeamLead } from '../auth/authSlice'
import { ContactFilters } from './ContactFilters'
import { openNewContact } from '../../lib/newContact'
import { selectRevokedIds } from './contactAccessSlice'
import {
  filtersRefreshed,
  nextPage,
  previousPage,
  searchChanged,
  selectContactFilters,
  SORT_KEY,
  contactedChanged,
  sortChanged,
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

const STATUS_TIP: Record<'' | ContactStatus, string> = {
  '': 'Every customer in this list',
  new: 'New: not contacted yet',
  active: 'Active: conversation in progress',
  pending: 'Pending: waiting on the customer',
  resolved: 'Resolved: nothing left to do',
}

/** How the list is ordered, in words, for the greeting line. */
const ORDER: Record<string, string> = {
  'last_interaction_at:desc': 'most recent conversation first',
  'last_interaction_at:asc': 'longest without contact first',
  'created_at:desc': 'newest customers first',
  'created_at:asc': 'oldest customers first',
  'status:asc': 'by status, new first',
  'status:desc': 'by status, resolved first',
  'name:asc': 'by name, A to Z',
  'name:desc': 'by name, Z to A',
}

/** Marks the part of `text` that matches the search, so it is obvious why a row is here. */
function Match({ text, q }: { text: string; q: string }) {
  const needle = q.trim().toLowerCase()
  if (needle.length < 2) return <>{text}</>
  const parts: { t: string; hit: boolean }[] = []
  const hay = text.toLowerCase()
  let from = 0
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, from)) {
    if (at > from) parts.push({ t: text.slice(from, at), hit: false })
    parts.push({ t: text.slice(at, at + needle.length), hit: true })
    from = at + needle.length
  }
  if (from < text.length) parts.push({ t: text.slice(from), hit: false })
  return (
    <>
      {parts.map((p, i) => (p.hit ? <mark key={i} className="hit">{p.t}</mark> : <Fragment key={i}>{p.t}</Fragment>))}
    </>
  )
}

function share(part: number | undefined, total: number | undefined): string {
  if (part === undefined || !total) return ''
  return `${Math.round((part / total) * 100)}%`
}

/** Typing in a field must never trigger a shortcut. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/** A column header that sorts the list: click once for newest first, again to flip. */
function SortHeader({ column, label, className, firstDirection = 'desc' }: { column: ContactSort; label: string; className?: string; firstDirection?: 'asc' | 'desc' }) {
  const dispatch = useAppDispatch()
  const { sort, direction } = useAppSelector(selectContactFilters)
  const active = sort === column
  const next = active ? (direction === 'desc' ? 'asc' : 'desc') : firstDirection
  const words =
    column === 'name' ? (next === 'asc' ? 'A to Z' : 'Z to A') : column === 'status' ? (next === 'asc' ? 'New to Resolved' : 'Resolved to New') : next === 'desc' ? 'newest first' : 'oldest first'
  return (
    <th className={className} aria-sort={active ? (direction === 'desc' ? 'descending' : 'ascending') : 'none'}>
      <button
        type="button"
        className={active ? 'th-sort is-active' : 'th-sort'}
        data-tip={`Sort by ${label.toLowerCase()}, ${words}`}
        onClick={() => dispatch(sortChanged({ sort: column, direction: next }))}
      >
        {label}
        <Icon name="chevron" size={12} className={active ? (direction === 'asc' ? 'sort-arrow up' : 'sort-arrow') : 'sort-arrow idle'} />
      </button>
    </th>
  )
}

export function ContactsListPage() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const params = useAppSelector(selectListParams)
  const pageNumber = useAppSelector(selectPageNumber)
  const filters = useAppSelector(selectContactFilters)
  const user = useAppSelector(selectCurrentUser)
  const isPhone = useMediaQuery(PHONE_QUERY)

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
  const unassignedView = filters.agentId === 'unassigned'
  const showAgent = isTeamLead && !unassignedView
  // A contact the server has refused since this page was cached is not shown again from
  // the cache; it comes back only if a fresh load returns it (contactAccessSlice).
  const contacts = ((currentData ?? data)?.data ?? []).filter((c) => revoked[c.id] === undefined)
  const nextCursor = data?.meta.next_cursor ?? null

  // Keyboard: "/" jumps to search, "n" starts a new contact.
  // Keyboard row cursor: J / K or the arrow keys move it, Enter opens the customer.
  // Coming back from a customer puts the cursor on them, so the agent keeps their place.
  const [back] = useState(peekOpened)
  const ids = contacts.map((c) => c.id).join(',')
  const [cursor, setCursor] = useState(() => contacts.findIndex((c) => c.id === back))
  const [seenIds, setSeenIds] = useState(ids)
  if (ids !== seenIds) {
    setSeenIds(ids)
    setCursor(contacts.findIndex((c) => c.id === back))
  }
  // A new page starts at its top, not where the previous one was scrolled to.
  const lastPage = useRef(pageNumber)
  useEffect(() => {
    if (pageNumber === lastPage.current) return
    lastPage.current = pageNumber
    document.querySelector('.panel')?.scrollIntoView?.({ block: 'start' })
  }, [pageNumber])
  // Remember this page for the customer page's previous / next buttons.
  useEffect(() => {
    rememberList(contacts)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids])
  useEffect(() => clearOpened(), [])
  function open(id: number) {
    rememberOpened(id)
    navigate(`/contacts/${id}`)
  }

  useEffect(() => {
    if (cursor < 0) return
    document.querySelector(`[data-row="${cursor}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [cursor])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      // Down arrow in the search box steps into the results.
      if (e.key === 'ArrowDown' && e.target instanceof HTMLInputElement && e.target.id === 'contact-search') {
        e.preventDefault()
        e.target.blur()
        setCursor(0)
        return
      }
      if (isTyping(e.target)) return
      if (document.querySelector('.status-menu, dialog[open]')) return
      const count = document.querySelectorAll('[data-row]').length
      if ((e.key === 'j' || e.key === 'ArrowDown') && count) {
        e.preventDefault()
        setCursor((c) => Math.min(c + 1, count - 1))
        return
      }
      if ((e.key === 'k' || e.key === 'ArrowUp') && count) {
        e.preventDefault()
        setCursor((c) => Math.max(c - 1, 0))
        return
      }
      if (e.key === 'Enter') {
        // Enter on a focused button or link does that control's job, not "open the cursor row".
        if (e.target instanceof HTMLElement && e.target.closest('button, a, [role="menuitemradio"]')) return
        const row = document.querySelector<HTMLElement>('[data-row].is-cursor')
        const id = row?.dataset.id
        if (id) {
          rememberOpened(Number(id))
          navigate(`/contacts/${id}`)
        }
        return
      }
      if (e.key === '/') {
        e.preventDefault()
        document.getElementById('contact-search')?.focus()
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        openNewContact()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  const firstName = user?.name.split(' ')[0] ?? ''
  const now = useNow()
  const title = isTeamLead ? (unassignedView ? 'Unassigned contacts' : filters.archived ? 'Archived contacts' : 'All contacts') : 'My contacts'
  const total = counts?.total
  useTitle(title)
  // "Showing 26–50 of 125" when the count of this view is known (status counts ignore search
  // and the last-contact filter, so then only the page number is shown).
  const viewTotal = filters.search || filters.contacted ? undefined : filters.status ? counts?.[filters.status] : total
  const firstRow = (pageNumber - 1) * 25 + 1
  // With a search or the last-contact filter on, the status counts do not apply: say what is
  // shown instead (exact on the last page, "more than" while pages remain).
  const narrowed = filters.search !== '' || filters.contacted !== ''
  const onePage = pageNumber === 1 && !nextCursor
  const matchCount = !nextCursor ? (pageNumber - 1) * 25 + contacts.length : null
  const matches = narrowed
    ? matchCount !== null
      ? `${matchCount} ${matchCount === 1 ? 'customer matches' : 'customers match'}.`
      : `More than ${pageNumber * 25} customers match.`
    : null
  const shown =
    contacts.length === 0
      ? 'No customers'
      : viewTotal !== undefined
        ? `Showing ${firstRow}–${firstRow + contacts.length - 1} of ${viewTotal}`
        : `Showing ${firstRow}–${firstRow + contacts.length - 1}${matchCount !== null ? ` of ${matchCount}` : ''}`
  const of = filters.status !== '' && counts ? `${counts[filters.status] ?? 0} ${STATUS_LABEL[filters.status].toLowerCase()} of ${total}` : null
  const subtitle = matches
    ? matches
    : isTeamLead
    ? unassignedView
      ? of
        ? `${of} unassigned.`
        : `${total ?? 'These'} customers are waiting for an owner. Open one to assign it.`
      : of
        ? `${of}.`
        : `${total ?? 'All'} customers across the team. Open one to reassign or archive it.`
    : `${greeting(now.getHours())}, ${firstName}. ${of ? `${of}.` : `${total ?? 'Your'} customers, ${ORDER[`${filters.sort}:${filters.direction}`] ?? 'most recent first'}.`}`

  const segments: { key: '' | ContactStatus; label: string; value: number | undefined }[] = [
    { key: '', label: unassignedView ? 'All unassigned' : 'All', value: total },
    ...CONTACT_STATUSES.map((s) => ({ key: s, label: STATUS_LABEL[s], value: counts?.[s] })),
  ]
  const columns = showAgent ? ['col-customer', 'col-contact', 'col-status', 'col-agent', 'col-last', 'col-created'] : ['col-customer', 'col-contact', 'col-status', 'col-last', 'col-created']
  useEffect(() => {
    try {
      localStorage.setItem(SORT_KEY, `${filters.sort}:${filters.direction}`)
    } catch {
      // storage unavailable: the order just is not remembered
    }
  }, [filters.sort, filters.direction])
  const hasFilters = filters.search !== '' || filters.status !== '' || filters.contacted !== ''

  function clearFilters() {
    dispatch(searchChanged(''))
    dispatch(statusChanged(''))
    dispatch(contactedChanged(''))
  }

  const empty = (
    <div className="empty-state">
      <Icon name="inbox" size={28} />
      <p>{hasFilters ? 'No contacts match these filters.' : 'No contacts here yet.'}</p>
      {hasFilters && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>
          Clear filters
        </button>
      )}
    </div>
  )

  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-head-text">
          <span className="eyebrow">{today.format(now)}</span>
          <h1>{title}</h1>
          <p className="page-sub">{subtitle}</p>
        </div>
        <div className="row">
          {/* Keyset pages follow the live order (DECISIONS 1): refresh restarts from the top
              and really asks the server again (invalidation), even when already on page one. */}
          <button
            type="button"
            className="btn btn-secondary desktop-only"
            disabled={isFetching}
            onClick={() => {
              dispatch(filtersRefreshed())
              dispatch(contactsApi.util.invalidateTags(['ContactList', 'ContactStats']))
            }}
          >
            <Icon name="refresh" />
            Refresh
          </button>
          <button type="button" className="btn" onClick={openNewContact} data-tip="New contact (N)">
            <Icon name="plus" />
            New contact
            <kbd className="btn-kbd" aria-hidden="true">N</kbd>
          </button>
        </div>
      </div>

      <div className="status-strip" role="group" aria-label="Filter by status">
        {segments.map((t) => {
          const active = filters.status === t.key
          return (
            <button
              key={t.key || 'all'}
              type="button"
              className={active ? 'status-seg is-active' : 'status-seg'}
              aria-pressed={active}
              data-tip={`${STATUS_TIP[t.key]}. Click to show only these.`}
              onClick={() => dispatch(statusChanged(t.key))}
            >
              <span className="seg-label">
                {t.key && <span className={`badge-dot dot-${t.key}`} aria-hidden="true" />}
                {t.label}
              </span>
              <span className="seg-figure">
                <span className="seg-value">{t.value ?? '–'}</span>
                {t.key && <span className="seg-share">{share(t.value, total)}</span>}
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
          <div aria-busy="true" aria-label="Loading contacts…">
            <ul className="rows">
              {Array.from({ length: 6 }, (_, i) => (
                <li key={i} className="row-link">
                  <span className="sk sk-av" />
                  <span className="row-main" style={{ gap: 8 }}>
                    <span className="sk" style={{ width: `${40 - i * 3}%` }} />
                    <span className="sk" style={{ width: `${26 + i * 2}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          !error && (
            <div className={isFetching ? 'table-wrap is-refreshing' : 'table-wrap'} aria-busy={isFetching} inert={stale ? true : undefined}>
              {isPhone ? (
                contacts.length === 0 ? (
                  empty
                ) : (
                  <ul className="rows" aria-label="Contacts">
                    {contacts.map((c, n) => (
                      <li key={c.id} data-row={n} data-id={c.id} className={n === cursor ? 'row-item is-cursor' : 'row-item'}>
                        <Link to={`/contacts/${c.id}`} className="row-link" onClick={() => rememberOpened(c.id)}>
                          <Avatar name={c.name} kind="customer" />
                          <span className="row-main">
                            <b>
                              <Match text={c.name} q={filters.search} />
                            </b>
                            <span>{c.company ? <Match text={c.company} q={filters.search} /> : 'No company'}</span>
                          </span>
                        </Link>
                        <span className="row-side">
                          <StatusMenu contact={c} disabled={filters.archived} />
                          <LastContactChip iso={c.last_interaction_at} now={now} status={c.status} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              ) : (
                <table className={showAgent ? 'table table-lead' : 'table'}>
                  <colgroup>
                    {columns.map((c) => (
                      <col key={c} className={c} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr>
                      <SortHeader column="name" label="Customer" firstDirection="asc" />
                      <th>Contact</th>
                      <SortHeader column="status" label="Status" firstDirection="asc" />
                      {showAgent && <th>Agent</th>}
                      <SortHeader column="last_interaction_at" label="Last contact" />
                      <SortHeader column="created_at" label="Customer since" className="cell-created" />
                    </tr>
                  </thead>
                  <tbody>
                    {contacts.map((c, n) => (
                      <tr
                        key={c.id}
                        data-row={n}
                        data-id={c.id}
                        className={n === cursor ? 'clickable is-cursor' : 'clickable'}
                        onClick={() => !stale && open(c.id)}
                      >
                        <td>
                          <div className="person">
                            <Avatar name={c.name} kind="customer" />
                            <div className="person-text">
                              <Link
                                to={`/contacts/${c.id}`}
                                className="person-name"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  rememberOpened(c.id)
                                }}
                              >
                                <Match text={c.name} q={filters.search} />
                              </Link>
                              <span className="person-sub">{c.company ? <Match text={c.company} q={filters.search} /> : 'No company'}</span>
                            </div>
                          </div>
                        </td>
                        <td className="cell-muted">
                          <span className="reach">
                            {c.email ? (
                              <a href={`mailto:${c.email}`} className="reach-link" data-tip={`Write to ${c.name}`} onClick={(e) => e.stopPropagation()}>
                                <Icon name="mail" size={13} />
                                <span>
                                  <Match text={c.email} q={filters.search} />
                                </span>
                              </a>
                            ) : (
                              <span className="reach-none">No email</span>
                            )}
                            {c.phone ? (
                              <a href={`tel:${c.phone}`} className="reach-link tabular" data-tip={`Call ${c.name}`} onClick={(e) => e.stopPropagation()}>
                                <Icon name="phone" size={13} />
                                <span>
                                  <Match text={c.phone} q={filters.search} />
                                </span>
                              </a>
                            ) : (
                              <span className="reach-none">No phone</span>
                            )}
                          </span>
                        </td>
                        <td>
                          <StatusMenu contact={c} disabled={filters.archived} />
                        </td>
                        {showAgent && (
                          <td>
                            {c.assigned_agent ? (
                              <span className="agent-cell">
                                <Avatar name={c.assigned_agent.name} size="sm" />
                                <span>{c.assigned_agent.name}</span>
                              </span>
                            ) : (
                              <span className="tag-unassigned" data-tip="No agent owns this customer yet. Open it to assign one.">
                                Unassigned
                              </span>
                            )}
                          </td>
                        )}
                        <td>
                          <LastContactChip iso={c.last_interaction_at} now={now} status={c.status} />
                        </td>
                        <td className="cell-created">
                          <DateChip iso={c.created_at} label="Customer since" />
                        </td>
                      </tr>
                    ))}
                    {contacts.length === 0 && (
                      <tr>
                        <td colSpan={columns.length} style={{ height: 'auto', whiteSpace: 'normal' }}>
                          {empty}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          )
        )}

        <nav className={onePage ? 'pager pager-single' : 'pager'} aria-label="Pagination">
          <span className="muted small tabular">{shown}</span>
          <div className="pager-buttons" hidden={onePage}>
            <button type="button" className="btn btn-secondary" disabled={pageNumber <= 1 || isFetching} onClick={() => dispatch(previousPage())}>
              Previous
            </button>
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
