import { useRef, useState, type FormEvent } from 'react'
import { toAppError, type AppError } from '../../api/errors'
import { INTERACTION_TYPES, type InteractionType } from '../../api/types'
import { ErrorBanner } from '../../components/ErrorBanner'
import { newIdempotencyKey } from '../../lib/idempotency'
import { useCreateInteractionMutation } from './interactionsApi'

const TYPE_LABEL: Record<InteractionType, string> = { phone: 'Phone call', email: 'Email', sms: 'SMS', chat: 'Chat' }

/**
 * A failure is "unconfirmed" when the server may have saved the interaction and only the
 * answer was lost: a dropped connection, a timeout, a 5xx. A 4xx is a definite "no".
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
 * One idempotency key per draft. It is created on the first submit and reused for every
 * retry of that same draft, so "Try again" after a timeout can never log the call twice.
 *
 * - While a save is in flight, the draft is frozen: nothing typed can be lost or change
 *   what the retry would send.
 * - After an *unconfirmed* failure the draft stays locked to its key. The agent can retry
 *   (safe: the server answers with the original if it had saved it) or explicitly discard.
 *   Editing it into a new note with a new key could log the same call twice.
 * - After a *definite* rejection (validation), the agent edits and resubmits; that is a
 *   new request, so it gets a new key.
 */
export function AddInteractionForm({ contactId, disabled, onSaved }: Props) {
  const [type, setType] = useState<InteractionType>('phone')
  const [note, setNote] = useState('')
  const keyRef = useRef<string | null>(null)
  const [createInteraction, { isLoading, error, reset }] = useCreateInteractionMutation()
  const [saved, setSaved] = useState<'created' | 'replayed' | null>(null)

  const appError = error ? toAppError(error) : null
  const unconfirmed = appError !== null && isUnconfirmed(appError)
  const locked = isLoading || unconfirmed

  function edited() {
    keyRef.current = null
    setSaved(null)
    if (error) reset()
  }

  async function submit() {
    if (isLoading) return // a double click while in flight is ignored outright
    keyRef.current ??= newIdempotencyKey()
    try {
      const result = await createInteraction({ contactId, type, note: note.trim(), idempotencyKey: keyRef.current }).unwrap()
      keyRef.current = null
      setNote('')
      setSaved(result.replayed ? 'replayed' : 'created')
      onSaved?.()
    } catch {
      // Keep the key: the next attempt is a retry of the same draft.
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    void submit()
  }

  function discard() {
    keyRef.current = null
    setNote('')
    setSaved(null)
    reset()
  }

  const noteError = appError?.fieldErrors.note?.[0]

  return (
    <form className="card stack-sm" onSubmit={onSubmit} aria-label="Add interaction">
      <h3>Log an interaction</h3>

      {appError && unconfirmed && (
        <div className="banner banner-warning" role="alert">
          <div className="stack-sm">
            <strong>We could not confirm this was saved.</strong>
            <span>
              {appError.message} Retrying is safe: if it was saved, it will not be logged twice. Your note is kept until you
              retry or discard it.
            </span>
            <div className="row">
              <button type="button" className="btn" onClick={() => void submit()} disabled={isLoading}>
                {isLoading ? 'Retrying…' : 'Retry'}
              </button>
              <button type="button" className="btn btn-secondary" onClick={discard} disabled={isLoading}>
                Discard draft
              </button>
            </div>
          </div>
        </div>
      )}
      {appError && !unconfirmed && !noteError && <ErrorBanner error={appError} title="Not saved." />}

      <div className="row">
        <select
          aria-label="Interaction type"
          value={type}
          onChange={(e) => {
            setType(e.target.value as InteractionType)
            edited()
          }}
          disabled={disabled || locked}
        >
          {INTERACTION_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      <textarea
        aria-label="Note"
        placeholder="What happened?"
        rows={3}
        maxLength={5000}
        value={note}
        disabled={disabled || locked}
        onChange={(e) => {
          setNote(e.target.value)
          edited()
        }}
      />
      {noteError && <span className="field-error">{noteError}</span>}
      <div className="row-between">
        <span className="muted small" aria-live="polite">
          {saved === 'created' && 'Saved.'}
          {saved === 'replayed' && 'Saved (it had already been recorded; no duplicate was created).'}
        </span>
        {!unconfirmed && (
          <button type="submit" className="btn" disabled={disabled || isLoading || note.trim() === ''}>
            {isLoading ? 'Saving…' : 'Add interaction'}
          </button>
        )}
      </div>
    </form>
  )
}
