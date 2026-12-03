import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toAppError } from '../../api/errors'
import { useAppSelector } from '../../app/hooks'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Spinner } from '../../components/Spinner'
import { StatusBadge } from '../../components/StatusBadge'
import { formatDateTime } from '../../lib/format'
import { selectIsTeamLead } from '../auth/authSlice'
import { AddInteractionForm } from '../interactions/AddInteractionForm'
import { InteractionTimeline } from '../interactions/InteractionTimeline'
import { AssignAgentControl } from './AssignAgentControl'
import { selectAccessRevoked } from './contactAccessSlice'
import { ContactForm } from './ContactForm'
import { useArchiveContactMutation, useGetContactQuery, useRestoreContactMutation, useUpdateContactMutation } from './contactsApi'

export function ContactDetailPage() {
  const id = Number(useParams().id)
  const navigate = useNavigate()
  const isTeamLead = useAppSelector(selectIsTeamLead)
  // currentData, not data: never show (and never act on) a previous contact's record while
  // this one loads, or after the server stopped letting this user see it.
  const { currentData: contact, error, isLoading, isFetching, refetch } = useGetContactQuery(id, { skip: !Number.isInteger(id) })
  // The server said (404) this user can no longer see this contact: hide everything about it
  // at once, whatever the cache still holds, until a fresh successful load (contactAccessSlice).
  const revoked = useAppSelector((state) => selectAccessRevoked(state, id))
  const [updateContact] = useUpdateContactMutation()
  const [archive, archiveState] = useArchiveContactMutation()
  const [restore, restoreState] = useRestoreContactMutation()
  const [editing, setEditing] = useState(false)
  const [confirmArchive, setConfirmArchive] = useState(false)
  // Bumped after each new interaction: remounts the timeline on its first page, because
  // keyset cursors for older pages were computed before the new row shifted the list.
  const [timelineKey, setTimelineKey] = useState(0)

  const loadError = error ? toAppError(error) : null
  // Access lost (or never had) is final: show nothing of the record. Any other failure of a
  // background refresh keeps the last loaded record on screen with a warning, so drafts and
  // forms below it are not torn down by a transient error.
  const accessDenied = loadError !== null && [401, 403, 404].includes(loadError.status as number)

  if (revoked) {
    return (
      <div className="stack">
        <Link to="/contacts">← Back to contacts</Link>
        <ErrorBanner error={loadError?.status === 404 ? loadError : toAppError({ status: 404, data: { message: 'This contact is no longer available to you.', code: 'not_found' } })} />
      </div>
    )
  }
  if (isLoading || (isFetching && !contact)) return <Spinner label="Loading contact…" />
  if (accessDenied || !contact) {
    return (
      <div className="stack">
        <Link to="/contacts">← Back to contacts</Link>
        <ErrorBanner error={loadError ?? toAppError(undefined)} onRetry={accessDenied ? undefined : refetch} />
      </div>
    )
  }

  const archived = contact.archived_at !== null
  const actionError = archiveState.error ?? restoreState.error

  return (
    <div className="stack">
      <Link to="/contacts">← Back to contacts</Link>

      {archived && (
        <div className="banner banner-warning">This contact was archived on {formatDateTime(contact.archived_at)}. It is read-only until restored.</div>
      )}
      {loadError && <ErrorBanner error={loadError} onRetry={refetch} title="Showing the last loaded version; refreshing it failed." />}
      {actionError && <ErrorBanner error={toAppError(actionError)} />}

      <div className="detail-grid">
        <div className="stack">
          {editing ? (
            <ContactForm
              contact={contact}
              submitLabel="Save changes"
              onCancel={() => setEditing(false)}
              onSubmit={async (values, version) => {
                await updateContact({ id: contact.id, ...values, version: version ?? contact.version }).unwrap()
                setEditing(false)
              }}
            />
          ) : (
            <section className="card stack-sm">
              <div className="row-between">
                <h1>{contact.name}</h1>
                <StatusBadge status={contact.status} />
              </div>
              <dl className="facts">
                <dt>Email</dt>
                <dd>{contact.email ? <a href={`mailto:${contact.email}`}>{contact.email}</a> : '—'}</dd>
                <dt>Phone</dt>
                <dd>{contact.phone ? <a href={`tel:${contact.phone}`}>{contact.phone}</a> : '—'}</dd>
                <dt>Company</dt>
                <dd>{contact.company ?? '—'}</dd>
                <dt>Assigned agent</dt>
                <dd>{contact.assigned_agent?.name ?? 'Unassigned'}</dd>
                <dt>Last interaction</dt>
                <dd>{formatDateTime(contact.last_interaction_at)}</dd>
                <dt>Created</dt>
                <dd>{formatDateTime(contact.created_at)}</dd>
              </dl>
              {!archived && (
                <div className="row">
                  <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>
                    Edit
                  </button>
                </div>
              )}
            </section>
          )}

          <AddInteractionForm contactId={contact.id} disabled={archived} onSaved={() => setTimelineKey((k) => k + 1)} />
          <InteractionTimeline key={timelineKey} contactId={contact.id} />
        </div>

        {isTeamLead && (
          <aside className="card stack-sm" aria-label="Team lead actions">
            <h3>Team lead</h3>
            {!archived && <AssignAgentControl contact={contact} />}
            {archived ? (
              <button type="button" className="btn" disabled={restoreState.isLoading} onClick={() => restore(contact.id)}>
                {restoreState.isLoading ? 'Restoring…' : 'Restore contact'}
              </button>
            ) : (
              <button type="button" className="btn btn-danger" onClick={() => setConfirmArchive(true)}>
                Archive contact
              </button>
            )}
          </aside>
        )}
      </div>

      <ConfirmDialog
        open={confirmArchive}
        title="Archive contact?"
        body={`${contact.name} will disappear from contact lists. Interaction history is kept and the contact can be restored.`}
        confirmLabel="Archive"
        danger
        busy={archiveState.isLoading}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={async () => {
          try {
            await archive(contact.id).unwrap()
            setConfirmArchive(false)
            navigate('/contacts')
          } catch {
            setConfirmArchive(false)
          }
        }}
      />
    </div>
  )
}
