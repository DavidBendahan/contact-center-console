import { useState } from 'react'
import { toAppError } from '../../api/errors'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Spinner } from '../../components/Spinner'
import { formatDateTime } from '../../lib/format'
import { useListInteractionsQuery } from './interactionsApi'

const ICON: Record<string, string> = { phone: '☎', email: '✉', sms: '✆', chat: '💬' }
const TYPE_LABEL: Record<string, string> = { phone: 'Phone', email: 'Email', sms: 'SMS', chat: 'Chat' }

/**
 * Newest first. Each "Load older" click renders one more keyset page, and every page is
 * its own cached query. When a new interaction is logged, all pages for the contact are
 * invalidated and refetched, so the list can never show a stale head with a fresh tail.
 */
export function InteractionTimeline({ contactId }: { contactId: number }) {
  const [cursors, setCursors] = useState<(string | null)[]>([null])

  return (
    <section className="stack-sm" aria-label="Interaction history">
      <h3>Interaction history</h3>
      <ol className="timeline">
        {cursors.map((cursor, index) => (
          <TimelinePage
            key={cursor ?? 'first'}
            contactId={contactId}
            cursor={cursor}
            isLast={index === cursors.length - 1}
            onLoadOlder={(next) => setCursors((c) => [...c, next])}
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
  onLoadOlder: (cursor: string) => void
}

function TimelinePage({ contactId, cursor, isLast, onLoadOlder }: PageProps) {
  const { currentData: data, error, isLoading, isFetching, refetch } = useListInteractionsQuery({ contactId, cursor })
  const appError = error ? toAppError(error) : null
  // Lost access (reassigned, archived, signed out): hide the history, do not keep showing it.
  const accessDenied = appError !== null && [401, 403, 404].includes(appError.status as number)

  if (isLoading) return <li><Spinner label="Loading interactions…" /></li>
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
        <li className="muted">No interactions yet.</li>
      )}
      {items.map((i) => (
        <li key={i.id} className="timeline-item">
          <span className="timeline-icon" aria-hidden="true">
            {ICON[i.type] ?? '•'}
          </span>
          <div>
            <div className="row small">
              <strong>{TYPE_LABEL[i.type] ?? i.type}</strong>
              <time dateTime={i.timestamp} className="muted">
                {formatDateTime(i.timestamp)}
              </time>
              <span className="muted">· {i.created_by?.name ?? 'Unknown'}</span>
            </div>
            <p className="note">{i.note}</p>
          </div>
        </li>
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
