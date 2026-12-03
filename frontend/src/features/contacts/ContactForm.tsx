import { useState, type FormEvent } from 'react'
import { toAppError, type AppError } from '../../api/errors'
import { CONTACT_STATUSES, type Contact, type ContactInput, type ContactStatus } from '../../api/types'
import { ErrorBanner } from '../../components/ErrorBanner'
import { STATUS_LABEL } from '../../lib/format'

type FormValues = Pick<ContactInput, 'name' | 'email' | 'phone' | 'company' | 'status'>
const FIELDS: { key: keyof FormValues; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'company', label: 'Company' },
  { key: 'status', label: 'Status' },
]

function valuesOf(contact?: Contact): FormValues {
  return {
    name: contact?.name ?? '',
    email: contact?.email ?? '',
    phone: contact?.phone ?? '',
    company: contact?.company ?? '',
    status: contact?.status ?? 'new',
  }
}

/** Empty inputs are sent as null so "clear the phone number" is expressible. */
function toPayload(values: FormValues): FormValues {
  const blankToNull = (v: string | null) => (v && v.trim() !== '' ? v.trim() : null)
  return { ...values, name: values.name.trim(), email: blankToNull(values.email), phone: blankToNull(values.phone), company: blankToNull(values.company) }
}

interface Props {
  /** Present when editing. Its `version` is what makes the save conflict-safe. */
  contact?: Contact
  submitLabel: string
  onSubmit: (values: FormValues, version: number | undefined) => Promise<unknown>
  onCancel: () => void
}

/**
 * Create and edit share this form. The edit path handles the 409 conflict properly:
 * instead of "error, try again", the agent sees exactly which fields someone else
 * changed and chooses what happens. Nothing is overwritten without a human deciding.
 */
export function ContactForm({ contact, submitLabel, onSubmit, onCancel }: Props) {
  const [values, setValues] = useState<FormValues>(() => valuesOf(contact))
  const [version, setVersion] = useState<number | undefined>(contact?.version)
  const [error, setError] = useState<AppError | null>(null)
  const [conflict, setConflict] = useState<Contact | null>(null)
  const [saving, setSaving] = useState(false)

  const set = (key: keyof FormValues) => (value: string) => setValues((v) => ({ ...v, [key]: value }))

  async function save(event?: FormEvent) {
    event?.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await onSubmit(toPayload(values), version)
      setConflict(null)
    } catch (e) {
      const appError = toAppError(e)
      if (appError.status === 409 && appError.body?.current) {
        setConflict(appError.body.current)
      } else {
        setError(appError)
      }
    } finally {
      setSaving(false)
    }
  }

  function takeTheirs() {
    if (!conflict) return
    setValues(valuesOf(conflict))
    setVersion(conflict.version)
    setConflict(null)
  }

  function keepMine() {
    if (!conflict) return
    // The agent has seen the other changes and explicitly chosen to overwrite them.
    setVersion(conflict.version)
    setConflict(null)
  }

  const changedByOthers = conflict
    ? FIELDS.filter(({ key }) => (conflict[key] ?? '') !== (contact?.[key] ?? ''))
    : []

  const fieldError = (key: string) => error?.fieldErrors[key]?.[0]

  return (
    <form className="card stack" onSubmit={save} noValidate>
      {conflict && (
        <div className="banner banner-warning" role="alert">
          <div className="stack-sm">
            <strong>Someone else saved this contact while you were editing.</strong>
            {changedByOthers.length > 0 ? (
              <table className="diff">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>Their saved value</th>
                    <th>Your value</th>
                  </tr>
                </thead>
                <tbody>
                  {changedByOthers.map(({ key, label }) => (
                    <tr key={key}>
                      <td>{label}</td>
                      <td>{String(conflict[key] ?? '—')}</td>
                      <td>{String(values[key] ?? '—') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <span>They changed something else on the record (for example its owner).</span>
            )}
            <div className="row">
              <button type="button" className="btn btn-secondary" onClick={takeTheirs}>
                Discard mine, load theirs
              </button>
              <button type="button" className="btn" onClick={keepMine}>
                Keep mine (save again to overwrite)
              </button>
            </div>
          </div>
        </div>
      )}

      {error && Object.keys(error.fieldErrors).length === 0 && <ErrorBanner error={error} />}

      <label>
        Name *
        <input value={values.name} onChange={(e) => set('name')(e.target.value)} required maxLength={255} aria-invalid={!!fieldError('name')} />
        {fieldError('name') && <span className="field-error">{fieldError('name')}</span>}
      </label>
      <div className="grid-2">
        <label>
          Email
          <input type="email" value={values.email ?? ''} onChange={(e) => set('email')(e.target.value)} maxLength={255} aria-invalid={!!fieldError('email')} />
          {fieldError('email') && <span className="field-error">{fieldError('email')}</span>}
        </label>
        <label>
          Phone
          <input value={values.phone ?? ''} onChange={(e) => set('phone')(e.target.value)} maxLength={40} aria-invalid={!!fieldError('phone')} />
          {fieldError('phone') && <span className="field-error">{fieldError('phone')}</span>}
        </label>
        <label>
          Company
          <input value={values.company ?? ''} onChange={(e) => set('company')(e.target.value)} maxLength={255} />
          {fieldError('company') && <span className="field-error">{fieldError('company')}</span>}
        </label>
        <label>
          Status
          <select value={values.status} onChange={(e) => set('status')(e.target.value as ContactStatus)}>
            {CONTACT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="row-end">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="btn" disabled={saving || !!conflict || values.name.trim() === ''}>
          {saving ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  )
}
