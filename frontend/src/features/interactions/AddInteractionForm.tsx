import { useEffect, useRef, useState, type FormEvent } from 'react'
import { toAppError, type AppError } from '../../api/errors'
import { INTERACTION_TYPES, type InteractionType } from '../../api/types'
import { useAppDispatch, useAppSelector } from '../../app/hooks'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Icon, type IconName } from '../../components/Icon'
import { newIdempotencyKey } from '../../lib/idempotency'
import { MOD_KEY } from '../../lib/platform'
import { selectCurrentUser } from '../auth/authSlice'
import {
  attemptConfirmed,
  attemptRejected,
  attemptStarted,
  attemptUnconfirmed,
  draftDiscarded,
  draftEdited,
  draftId,
  selectDraft,
} from './interactionDraftsSlice'
import { useCreateInteractionMutation } from './interactionsApi'

const TYPE_LABEL: Record<InteractionType, string> = { phone: 'Call', email: 'Email', sms: 'SMS', chat: 'Chat' }
const TYPE_ICON: Record<InteractionType, IconName> = { phone: 'phone', email: 'mail', sms: 'sms', chat: 'chat' }

/**
 * A failure is "unconfirmed" when the server may have saved the interaction and only the
 * answer was lost: a dropped connection, a timeout, a 5xx. A 4xx is a definite "no" for
 * that attempt (and only that attempt).
 */
function isUnconfirmed(error: AppError): boolean {
  return error.status === 'NETWORK' || error.status === 'UNKNOWN' || (typeof error.status === 'number' && error.status >= 500)
}

interface Props {
  contactId: number
  disabled?: boolean
  onSaved?: () => void
}

/**
 * Retry safety, client half (server half: DECISIONS 3).
 *
 * The draft, its idempotency key and whether a save is unconfirmed live in the store
 * (interactionDraftsSlice), so they survive this component unmounting.
 *
 * - One key per logical submission: created on the first submit, reused by every retry.
 * - While a save is in flight, the draft is frozen, even if this component is unmounted and
 *   shown again; the answer is applied only to the attempt it belongs to.
 * - Once any attempt is unconfirmed, the draft stays locked to its key until a save is
 *   confirmed or the agent explicitly discards it, whatever later attempts answer. Editing
 *   it into a new note with a new key could log the same call twice.
 * - After a definite rejection with nothing unconfirmed (validation), the agent edits and
 *   resubmits; that is a new request, so it gets a new key.
 */
export function AddInteractionForm({ contactId, disabled, onSaved }: Props) {
  const dispatch = useAppDispatch()
  const user = useAppSelector(selectCurrentUser)
  const id = draftId(user?.id, contactId)
  const draft = useAppSelector((state) => selectDraft(state, id))
  const [createInteraction, { error }] = useCreateInteractionMutation()
  const [saved, setSaved] = useState<'created' | 'replayed' | null>(null)

  // From the store, not from this component's mutation hook: if the form is unmounted and
  // shown again while a save is in flight, it is still locked.
  const inFlight = draft.submitting !== null
  const locked = inFlight || draft.uncertain
  const appError = error ? toAppError(error) : null

  // After a keyboard save the box is briefly disabled (which drops focus); put the cursor
  // back so the agent can type the next note straight away.
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (!locked && refocus.current) {
      refocus.current = false
      noteRef.current?.focus()
    }
  }, [locked])

  async function submit() {
    if (inFlight) return // a double click while in flight is ignored outright
    const key = draft.key ?? newIdempotencyKey()
    const attempt = newIdempotencyKey() // identifies this attempt's completion
    dispatch(attemptStarted({ id, key, attempt }))
    setSaved(null)
    try {
      const result = await createInteraction({ contactId, type: draft.type, note: draft.note.trim(), idempotencyKey: key }).unwrap()
      dispatch(attemptConfirmed({ id, attempt }))
      setSaved(result.replayed ? 'replayed' : 'created')
      onSaved?.()
    } catch (e) {
      const failure = toAppError(e)
      dispatch(
        isUnconfirmed(failure)
          ? attemptUnconfirmed({ id, attempt, message: failure.message })
          : attemptRejected({ id, attempt, message: failure.message }),
      )
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    void submit()
  }

  function edit(change: { type?: InteractionType; note?: string }) {
    setSaved(null)
    dispatch(draftEdited({ id, ...change }))
  }

  const noteError = appError?.fieldErrors.note?.[0]

  return (
    <form className="card stack-sm" onSubmit={onSubmit} aria-label="Add interaction">
      <h2>Log an interaction</h2>

      {draft.uncertain && (
        <div className="banner banner-warning" role="alert">
          <div className="stack-sm">
            <strong>We could not confirm this was saved.</strong>
            <span>
              {draft.lastError} Retrying is safe: if it was saved, it will not be logged twice. Your note is kept until you retry
              or discard it.
            </span>
            <div className="row">
              <button type="button" className="btn" onClick={() => void submit()} disabled={inFlight}>
                {inFlight ? 'Retrying…' : 'Retry'}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => dispatch(draftDiscarded({ id }))} disabled={inFlight}>
                Discard draft
              </button>
            </div>
          </div>
        </div>
      )}
      {!draft.uncertain && draft.lastError && !noteError && (
        <ErrorBanner error={appError ?? { status: 'UNKNOWN', code: 'unknown', message: draft.lastError, fieldErrors: {} }} title="Not saved." />
      )}

      <div className="type-track" role="radiogroup" aria-label="Interaction type">
        {INTERACTION_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={draft.type === t}
            className="segment"
            onClick={() => edit({ type: t })}
            disabled={disabled || locked}
          >
            <Icon name={TYPE_ICON[t]} size={15} />
            {TYPE_LABEL[t]}
          </button>
        ))}
      </div>
      <textarea
        ref={noteRef}
        aria-label="Note"
        placeholder="What happened? A line or two is enough."
        rows={3}
        maxLength={5000}
        value={draft.note}
        disabled={disabled || locked}
        onChange={(e) => edit({ note: e.target.value })}
        onKeyDown={(e) => {
          // Ctrl + Enter (Cmd + Enter on a Mac) saves without reaching for the mouse.
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !inFlight && !draft.uncertain && draft.note.trim() !== '') {
            e.preventDefault()
            refocus.current = true
            void submit()
          }
        }}
      />
      {noteError && <span className="field-error">{noteError}</span>}
      <div className="row-between">
        <span className={saved ? 'saved-note' : 'muted small'} aria-live="polite">
          {saved && <Icon name="check" size={15} />}
          {saved === 'created' && 'Saved.'}
          {saved === 'replayed' && 'Saved (it had already been recorded; no duplicate was created).'}
          {!saved && !disabled && (
            <span className="key-hint" data-tip="Save without the mouse">
              <kbd>{MOD_KEY}</kbd> + <kbd>Enter</kbd>
            </span>
          )}
        </span>
        {!draft.uncertain && (
          <button type="submit" className="btn" disabled={disabled || inFlight || draft.note.trim() === ''}>
            {inFlight ? 'Saving…' : 'Add interaction'}
          </button>
        )}
      </div>
    </form>
  )
}
