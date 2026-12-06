import { Fragment, useEffect, useState } from 'react'
import { toAppError } from '../../api/errors'
import { ErrorBanner } from '../../components/ErrorBanner'
import { TimelineSkeleton } from '../../components/TimelineSkeleton'
import { Icon, type IconName } from '../../components/Icon'
import { formatDateTime } from '../../lib/format'
import { useAppSelector } from '../../app/hooks'
import { selectCurrentUser } from '../auth/authSlice'
import { useListInteractionsQuery } from './interactionsApi'

const ICON: Record<string, IconName> = { phone: 'phone', email: 'mail', sms: 'sms', chat: 'chat' }
const TYPE_LABEL: Record<string, string> = { phone: 'Call', email: 'Email', sms: 'SMS', chat: 'Chat' }

/**
 * Newest first. Each "Load older" click renders one more keyset page, and every page is
 * its own cached query, keyed by the cursor the page before it returned.
 *
 * Pages refetch independently (focus, reconnect, invalidation). If an interaction was
 * added meanwhile, a refetched page ends somewhere else and its old `next_cursor` no longer
 * describes where the following page starts: keeping the following pages would leave a
 * silent gap. So whenever a page's `next_cursor` stops matching the cursor of the page
 * after it, the later pages are dropped and "Load older" continues from the new cursor.
 * (After a locally created interaction the page remounts on its first page.)
 */
export function InteractionTimeline({ contactId, highlightNewest = false }: { contactId: number; highlightNewest?: boolean }) {
  const [cursors, setCursors] = useState<(string | null)[]>([null])

  return (
    <section className="stack-sm" aria-label="Interaction history">
      <h2 style={{ marginBottom: 12 }}>Interaction history</h2>
      <ol className="timeline">
        {cursors.map((cursor, index) => (
          <TimelinePage
            key={cursor ?? 'first'}
            contactId={contactId}
            cursor={cursor}
            highlightFirst={highlightNewest && index === 0}
            isLast={index === cursors.length - 1}
            expectedNext={cursors[index + 1]}
            onLoadOlder={(next) => setCursors((c) => [...c, next])}
            onBoundaryMoved={() => setCursors((c) => c.slice(0, index + 1))}
          />
        ))}
      </ol>
    </section>
  )
}

interface PageProps {
  contactId: number
  cursor: string | null
  isLast: boolean
  /** The cursor the next rendered page was loaded with, if there is a next page. */
  expectedNext: string | null | undefined
  onLoadOlder: (cursor: string) => void
  onBoundaryMoved: () => void
  /** Just logged: the newest item arrives with a short gold wash. */
  highlightFirst: boolean
}

function TimelinePage({ contactId, cursor, isLast, expectedNext, onLoadOlder, onBoundaryMoved, highlightFirst }: PageProps) {
  const me = useAppSelector(selectCurrentUser)
  const { currentData: data, error, isLoading, isFetching, refetch } = useListInteractionsQuery({ contactId, cursor })
  const actualNext = data?.meta.next_cursor ?? null

  useEffect(() => {
    if (data && expectedNext !== undefined && expectedNext !== actualNext) onBoundaryMoved()
  }, [data, expectedNext, actualNext, onBoundaryMoved])
  const appError = error ? toAppError(error) : null
  // Lost access (reassigned, archived, signed out): hide the history, do not keep showing it.
  const accessDenied = appError !== null && [401, 403, 404].includes(appError.status as number)

  if (isLoading)
    return (
      <li aria-busy="true" aria-label="Loading interactions…">
        <TimelineSkeleton />
      </li>
    )
  if (accessDenied) {
    return (
      <li>
        <ErrorBanner error={appError} title="Interaction history is no longer available." />
      </li>
    )
  }
  if (error && !data) {
    return (
      <li>
        <ErrorBanner error={toAppError(error)} onRetry={refetch} title="Could not load interactions." />
      </li>
    )
  }

  const items = data?.data ?? []
  const next = data?.meta.next_cursor ?? null

  return (
    <>
      {appError && data && (
        <li>
          <ErrorBanner error={appError} onRetry={refetch} title="Showing the last loaded history; refreshing it failed." />
        </li>
      )}
      {cursor === null && items.length === 0 && (
        <li className="muted">No interactions yet. The first call you log appears here.</li>
      )}
      {items.map((i, n) => (
        <Fragment key={i.id}>
        {(n === 0 || dayKey(items[n - 1].timestamp) !== dayKey(i.timestamp)) && (
          <li className="timeline-day" aria-hidden={n === 0 && cursor !== null ? true : undefined}>
            <span>{dayLabel(i.timestamp)}</span>
          </li>
        )}
        <li className={highlightFirst && n === 0 ? 'timeline-item arrive' : 'timeline-item'}>
          <span className="timeline-rail" aria-hidden="true">
            <span className={`timeline-icon type-${i.type}`}>
              <Icon name={ICON[i.type] ?? 'chat'} />
            </span>
            <span className="timeline-line" />
          </span>
          <div className="timeline-body">
            <div className="timeline-meta">
              <strong>{TYPE_LABEL[i.type] ?? i.type}</strong>
              <time dateTime={i.timestamp} className="chip chip-plain chip-time" data-tip={formatDateTime(i.timestamp)}>
                {timeOnly.format(new Date(i.timestamp))}
              </time>
              {i.created_by && i.created_by.id === me?.id ? (
                <span className="timeline-by is-me">by you</span>
              ) : (
                <span className="timeline-by">by {i.created_by?.name ?? 'Unknown'}</span>
              )}
            </div>
            <p className="note">{i.note}</p>
          </div>
        </li>
        </Fragment>
      ))}
      {isLast && next && (
        <li>
          <button type="button" className="btn btn-secondary" disabled={isFetching} onClick={() => onLoadOlder(next)}>
            Load older
          </button>
        </li>
      )}
    </>
  )
}

const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

function dayKey(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

/** "Today", "Yesterday", or the weekday and date, in the viewer's time zone. */
function dayLabel(iso: string): string {
  const now = new Date()
  const yesterday = new Date(now.getTime() - 86_400_000)
  if (dayKey(iso) === dayKey(now.toISOString())) return 'Today'
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return 'Yesterday'
  return dayFormat.format(new Date(iso))
}
