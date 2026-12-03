import { useRef, useState, type FormEvent } from 'react'
import { toAppError } from '../../api/errors'
import { INTERACTION_TYPES, type InteractionType } from '../../api/types'
import { ErrorBanner } from '../../components/ErrorBanner'
import { newIdempotencyKey } from '../../lib/idempotency'
import { useCreateInteractionMutation } from './interactionsApi'

const TYPE_LABEL: Record<InteractionType, string> = { phone: 'Phone call', email: 'Email', sms: 'SMS', chat: 'Chat' }

/**
 * Retry safety, client half (server half: DECISIONS 3).
 *
 * One idempotency key per *draft*. It is created on the first submit and reused for every
 * retry of that same draft, so a timeout followed by "Try again" can never log the call
 * twice. Editing the draft starts a new logical submission and therefore a new key; a
 * successful save clears both.
 */
interface Props {
  contactId: number
  disabled?: boolean
  onSaved?: () => void
}

export function AddInteractionForm({ contactId, disabled, onSaved }: Props) {
  const [type, setType] = useState<InteractionType>('phone')
  const [note, setNote] = useState('')
  const keyRef = useRef<string | null>(null)
  const [createInteraction, { isLoading, error, reset }] = useCreateInteractionMutation()
  const [saved, setSaved] = useState(false)

  function edited() {
    keyRef.current = null
    setSaved(false)
    if (error) reset()
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (isLoading) return // a double click while in flight is ignored outright
    keyRef.current ??= newIdempotencyKey()
    try {
      await createInteraction({ contactId, type, note: note.trim(), idempotencyKey: keyRef.current }).unwrap()
      keyRef.current = null
      setNote('')
      setSaved(true)
      onSaved?.()
    } catch {
      // Keep the key: the next attempt is a retry of the same draft.
    }
  }

  const appError = error ? toAppError(error) : null
  const noteError = appError?.fieldErrors.note?.[0]

  return (
    <form className="card stack-sm" onSubmit={onSubmit} aria-label="Add interaction">
      <h3>Log an interaction</h3>
      {appError && !noteError && <ErrorBanner error={appError} title="Not saved." />}
      <div className="row">
        <select
          aria-label="Interaction type"
          value={type}
          onChange={(e) => {
            setType(e.target.value as InteractionType)
            edited()
          }}
          disabled={disabled}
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
        disabled={disabled}
        onChange={(e) => {
          setNote(e.target.value)
          edited()
        }}
      />
      {noteError && <span className="field-error">{noteError}</span>}
      <div className="row-between">
        <span className="muted small" aria-live="polite">
          {saved ? 'Saved.' : ''}
        </span>
        <button type="submit" className="btn" disabled={disabled || isLoading || note.trim() === ''}>
          {isLoading ? 'Saving…' : appError ? 'Try again' : 'Add interaction'}
        </button>
      </div>
    </form>
  )
}
