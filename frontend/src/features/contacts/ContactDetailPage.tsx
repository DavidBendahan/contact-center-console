import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toAppError } from '../../api/errors'
import { useAppDispatch, useAppSelector } from '../../app/hooks'
import type { InteractionType } from '../../api/types'
import { draftEdited, draftId } from '../interactions/interactionDraftsSlice'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { FormDialog } from '../../components/FormDialog'
import { ErrorBanner } from '../../components/ErrorBanner'
import { UnavailableState } from '../../components/UnavailableState'
import { TimelineSkeleton } from '../../components/TimelineSkeleton'
import { StatusBadge } from '../../components/StatusBadge'
import { StatusMenu } from '../../components/StatusMenu'
import { DateChip, LastContactChip } from '../../components/Chips'
import { toast } from '../../lib/toast'
import { Avatar } from '../../components/Avatar'
import { Icon } from '../../components/Icon'
import { formatDateTime } from '../../lib/format'
import { forgetRecent, neighbours, rememberOpened, rememberRecent } from '../../lib/listMemory'
import { useNow } from '../../lib/useNow'
import { dropDraft } from '../../lib/formDrafts'
import { useTitle } from '../../lib/useTitle'
import { selectCurrentUser, selectIsTeamLead } from '../auth/authSlice'
import { AddInteractionForm } from '../interactions/AddInteractionForm'
import { InteractionTimeline } from '../interactions/InteractionTimeline'
import { ASSIGN_SELECT_ID } from '../../lib/domIds'
import { AssignAgentControl } from './AssignAgentControl'
import { selectAccessRevoked } from './contactAccessSlice'
import { ContactForm } from './ContactForm'
import { useArchiveContactMutation, useGetContactQuery, useRestoreContactMutation, useUpdateContactMutation } from './contactsApi'

/** Typing in a field must never trigger a shortcut. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/**
 * Back to the list, plus previous / next customer from the page the agent came from, so a
 * queue can be worked without going back each time. J and K do the same from the keyboard.
 */
function CustomerNav({ id }: { id: number }) {
  const navigate = useNavigate()
  const around = neighbours(id)
  useEffect(() => {
    if (!around) return
    function go(to: number) {
      rememberOpened(to)
      navigate(`/contacts/${to}`)
    }
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
      if (document.querySelector('.status-menu, dialog[open]')) return
      if (e.key === 'j' && around?.next) go(around.next.id)
      else if (e.key === 'k' && around?.prev) go(around.prev.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [around, navigate])

  return (
    <nav className="customer-nav" aria-label="Customer navigation">
      <Link to="/contacts" className="back-link" onClick={() => rememberOpened(id)}>
        ← Back to contacts
      </Link>
      {around && around.total > 1 && (
        <span className="pager-mini">
          <span className="muted small tabular">
            {around.index + 1} of {around.total} on this page
          </span>
          {around.prev ? (
            <Link
              to={`/contacts/${around.prev.id}`}
              className="icon-btn"
              aria-label={`Previous customer: ${around.prev.name}`}
              data-tip={`Previous: ${around.prev.name}`}
              data-tip-key="K"
              onClick={() => rememberOpened(around.prev!.id)}
            >
              <Icon name="chevron" size={16} className="rot-90" />
            </Link>
          ) : (
            <span className="icon-btn is-off" aria-hidden="true">
              <Icon name="chevron" size={16} className="rot-90" />
            </span>
          )}
          {around.next ? (
            <Link
              to={`/contacts/${around.next.id}`}
              className="icon-btn"
              aria-label={`Next customer: ${around.next.name}`}
              data-tip={`Next: ${around.next.name}`}
              data-tip-key="J"
              onClick={() => rememberOpened(around.next!.id)}
            >
              <Icon name="chevron" size={16} className="rot-270" />
            </Link>
          ) : (
            <span className="icon-btn is-off" aria-hidden="true">
              <Icon name="chevron" size={16} className="rot-270" />
            </span>
          )}
        </span>
      )}
    </nav>
  )
}

export function ContactDetailPage() {
  const id = Number(useParams().id)
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const isTeamLead = useAppSelector(selectIsTeamLead)
  const me = useAppSelector(selectCurrentUser)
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
  const [editDirty, setEditDirty] = useState(false)
  const closeEdit = () => {
    setEditing(false)
    setEditDirty(false)
  }
  const [confirmArchive, setConfirmArchive] = useState(false)
  const now = useNow()
  // Phone only: secondary facts fold away behind a Details button.
  const [showDetails, setShowDetails] = useState(false)
  // Bumped after each new interaction: remounts the timeline on its first page, because
  // keyset cursors for older pages were computed before the new row shifted the list.
  const [timelineKey, setTimelineKey] = useState(0)

  const loadError = error ? toAppError(error) : null
  // Access lost (or never had) is final: show nothing of the record. Any other failure of a
  // background refresh keeps the last loaded record on screen with a warning, so drafts and
  // forms below it are not torn down by a transient error.
  const accessDenied = loadError !== null && [401, 403, 404].includes(loadError.status as number)

  // Opened customers show up under "Recent" in the command palette (Ctrl+K); one the server
  // refuses leaves that list again.
  const recentEntry = contact && !revoked ? { id: contact.id, name: contact.name, company: contact.company } : null
  const recentKey = recentEntry ? `${recentEntry.id}|${recentEntry.name}|${recentEntry.company}` : ''
  const meId = me?.id
  useTitle(contact && !revoked ? contact.name : 'Customer')
  const gone = revoked || accessDenied
  useEffect(() => {
    if (meId === undefined) return
    if (gone) forgetRecent(meId, id)
    else if (recentEntry) rememberRecent(meId, recentEntry)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meId, id, gone, recentKey])

  if (revoked) {
    return <UnavailableState error={loadError?.status === 404 ? loadError : toAppError({ status: 404, data: { message: 'This contact is no longer available to you.', code: 'not_found' } })} />
  }
  if (isLoading || (isFetching && !contact)) return <DetailSkeleton />
  if (accessDenied || !contact) {
    return <UnavailableState error={loadError ?? toAppError(undefined)} onRetry={accessDenied ? undefined : refetch} />
  }

  const archived = contact.archived_at !== null

  // Calling or writing from here prepares the log: right type selected, cursor in the note.
  function prepareLog(type: InteractionType) {
    if (archived || !contact) return
    dispatch(draftEdited({ id: draftId(me?.id, contact.id), type }))
    window.setTimeout(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note"]')?.focus(), 0)
  }
  const actionError = archiveState.error ?? restoreState.error

  return (
    <div className="stack">
      <CustomerNav id={contact.id} />

      {archived && (
        <div className="banner banner-warning">
          <div className="banner-body">
            <span className="banner-icon" aria-hidden="true">
              <Icon name="archive" />
            </span>
            <span>This contact was archived on {formatDateTime(contact.archived_at)}. It is read-only until restored.</span>
          </div>
        </div>
      )}
      {loadError && <ErrorBanner error={loadError} onRetry={refetch} title="Showing the last loaded version; refreshing it failed." />}
      {actionError && <ErrorBanner error={toAppError(actionError)} />}

      <div className="workspace">
        <aside className="context" aria-label="Customer">
          <section className={archived ? 'card identity' : `card identity has-tone tone-${contact.status}`}>
            <div className="identity-head">
              <Avatar name={contact.name} id={contact.id} size="xl" kind="customer" />
              <div className="identity-title">
                <h1>{contact.name}</h1>
                {archived ? (
                  <StatusBadge status={contact.status} />
                ) : (
                  // While the edit form is open it owns the status too; two editors of one field
                  // would make the form report its own change as someone else's.
                  <StatusMenu contact={contact} disabled={editing} disabledReason="Close the edit form first" />
                )}
              </div>
            </div>
            <div className="identity-sub">
              <span>{contact.company ?? 'No company'}</span>
              <span data-tip={isTeamLead ? undefined : 'Only a team lead can reassign'}>
                {contact.assigned_agent
                  ? contact.assigned_agent.id === me?.id
                    ? 'Assigned to you'
                    : `Assigned to ${contact.assigned_agent.name}`
                  : 'Unassigned'}
                {isTeamLead && !archived && (
                  // Reassigning is a team-lead action (the API refuses it to agents): jump to it.
                  <button
                    type="button"
                    className="assign-jump"
                    data-tip="Reassign"
                    onClick={() => {
                      const select = document.getElementById(ASSIGN_SELECT_ID)
                      select?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
                      select?.focus({ preventScroll: true })
                    }}
                  >
                    Change
                  </button>
                )}
              </span>
            </div>
            <div className="identity-actions">
              {contact.phone && (
                <a className="btn btn-secondary" href={`tel:${contact.phone}`} data-tip={`Call ${contact.phone}`} onClick={() => prepareLog('phone')}>
                  <Icon name="phone" />
                  Call
                </a>
              )}
              {contact.email && (
                <a className="btn btn-secondary" href={`mailto:${contact.email}`} data-tip={`Email ${contact.email}`} onClick={() => prepareLog('email')}>
                  <Icon name="mail" />
                  Email
                </a>
              )}
              {!archived && (
                <button type="button" className="btn btn-secondary" aria-pressed={editing} data-tip="Edit details" onClick={() => setEditing((e) => !e)}>
                  <Icon name="edit" />
                  Edit
                </button>
              )}
            </div>
            <dl className={showDetails ? 'facts show-more' : 'facts'}>
              <div className="fact">
                <dt>Email</dt>
                <dd>
                  {contact.email ? (
                    <span className="fact-value">
                      <a href={`mailto:${contact.email}`} className="fact-link" data-tip="Send an email">
                        {contact.email}
                      </a>
                      <CopyButton value={contact.email} what="Email" />
                    </span>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div className="fact">
                <dt>Phone</dt>
                <dd className="tabular">
                  {contact.phone ? (
                    <span className="fact-value">
                      <a href={`tel:${contact.phone}`} className="fact-link" data-tip="Call">
                        {contact.phone}
                      </a>
                      <CopyButton value={contact.phone} what="Phone number" />
                    </span>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div className="fact more">
                <dt>Last contact</dt>
                <dd>
                  <LastContactChip iso={contact.last_interaction_at} now={now} status={contact.status} focusable />
                </dd>
              </div>
              <div className="fact more">
                <dt>Customer since</dt>
                <dd>
                  <DateChip iso={contact.created_at} label="Customer since" focusable />
                </dd>
              </div>
            </dl>
            <button type="button" className="btn btn-secondary btn-sm details-toggle" aria-expanded={showDetails} onClick={() => setShowDetails((v) => !v)}>
              {showDetails ? 'Fewer details' : 'Details'}
            </button>
          </section>

          {isTeamLead && (
            <section className="card stack-sm" aria-label="Team lead actions">
              <h2>Team lead</h2>
              <p className="side-note">Reassigning takes effect at once.</p>
              {!archived && <AssignAgentControl contact={contact} />}
              {archived ? (
                <button type="button" className="btn" disabled={restoreState.isLoading} onClick={() => restore(contact.id)}>
                  {restoreState.isLoading ? 'Restoring…' : 'Restore'}
                </button>
              ) : (
                <button type="button" className="btn btn-secondary btn-danger-hover" onClick={() => setConfirmArchive(true)}>
                  <Icon name="archive" />
                  Archive
                </button>
              )}
            </section>
          )}
        </aside>

        <div className="activity">
          <FormDialog open={editing} onClose={closeEdit} onDiscard={() => dropDraft(`edit:${me?.id}:${contact.id}`)} title={`Edit ${contact.name}`} dirty={editDirty}>
            <ContactForm
              contact={contact}
              bare
              draftKey={`edit:${me?.id}:${contact.id}`}
              onDirtyChange={setEditDirty}
              submitLabel="Save changes"
              onCancel={closeEdit}
              onSubmit={async (values, version) => {
                await updateContact({ id: contact.id, ...values, version: version ?? contact.version }).unwrap()
                closeEdit()
                toast({ title: 'Changes saved' })
              }}
            />
          </FormDialog>
          <AddInteractionForm contactId={contact.id} disabled={archived} onSaved={() => setTimelineKey((k) => k + 1)} />
          <section className="card">
            <InteractionTimeline key={timelineKey} contactId={contact.id} highlightNewest={timelineKey > 0} />
          </section>
        </div>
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
            // Archiving is reversible: offer the way back right where the eye is.
            const id = contact.id
            toast({
              title: `${contact.name} archived`,
              body: 'Hidden from the lists and read-only.',
              action: { label: 'Undo', onClick: () => void restore(id).unwrap().then(() => toast({ title: `${contact.name} restored` })) },
              duration: 8000,
            })
          } catch {
            setConfirmArchive(false)
          }
        }}
      />
    </div>
  )
}

/** The customer page's shape while it loads: the context card and four history rows. */
function DetailSkeleton() {
  return (
    <div className="workspace" aria-busy="true" aria-label="Loading contact…">
      <div className="context">
        <div className="card identity">
          <div className="identity-head">
            <span className="sk" style={{ width: 56, height: 56, borderRadius: 12 }} />
            <span className="stack-sm" style={{ flex: 1, gap: 10 }}>
              <span className="sk" style={{ width: '70%', height: 14 }} />
              <span className="sk" style={{ width: '40%' }} />
            </span>
          </div>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="stack-sm" style={{ gap: 6 }}>
              <span className="sk" style={{ width: '25%', height: 8 }} />
              <span className="sk" style={{ width: `${70 - i * 8}%` }} />
            </span>
          ))}
        </div>
      </div>
      <div className="activity">
        <div className="card stack-sm">
          <TimelineSkeleton />
        </div>
      </div>
    </div>
  )
}

/** Copies a value and confirms it with a toast. */
function CopyButton({ value, what }: { value: string; what: string }) {
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={`Copy ${what.toLowerCase()}`}
      data-tip={`Copy ${what.toLowerCase()}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          toast({ title: `${what} copied`, body: value, duration: 2500 })
        } catch {
          toast({ tone: 'error', title: 'Could not copy', body: 'Your browser blocked the clipboard.' })
        }
      }}
    >
      <Icon name="copy" size={14} />
    </button>
  )
}
