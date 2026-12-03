import { useState, type FormEvent } from 'react'
import { toAppError, type AppError } from '../../api/errors'
import { CONTACT_STATUSES, type Contact, type ContactInput, type ContactStatus } from '../../api/types'
import { ErrorBanner } from '../../components/ErrorBanner'
import { STATUS_LABEL } from '../../lib/format'

export type FormValues = Pick<ContactInput, 'name' | 'email' | 'phone' | 'company' | 'status'>
type Field = keyof FormValues

const FIELDS: { key: Field; label: string }[] = [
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

/** Trimmed, with empty optional inputs as null, so "clear the phone number" is expressible. */
function normalise(values: FormValues): FormValues {
  const blankToNull = (v: string | null) => (v && v.trim() !== '' ? v.trim() : null)
  return { ...values, name: values.name.trim(), email: blankToNull(values.email), phone: blankToNull(values.phone), company: blankToNull(values.company) }
}

/** The fields whose normalised value differs from the baseline. */
function changedFields(values: FormValues, baseline: FormValues): Partial<FormValues> {
  const now = normalise(values)
  const before = normalise(baseline)
  const changes: Partial<FormValues> = {}
  for (const { key } of FIELDS) {
    if (now[key] !== before[key]) Object.assign(changes, { [key]: now[key] })
  }
  return changes
}

interface Props {
  /** Present when editing. Its `version` is what makes the save conflict-safe. */
  contact?: Contact
  submitLabel: string
  /** Create receives every field; edit receives only the fields the agent changed. */
  onSubmit: (values: Partial<FormValues>, version: number | undefined) => Promise<unknown>
  onCancel: () => void
}

/**
 * Create and edit share this form.
 *
 * Editing is conflict-safe in three ways:
 *  - only the fields the agent actually changed are sent, so saving never rewrites a field
 *    the agent did not touch (someone else's edit to "company" survives my edit to "status");
 *  - the "before" values are a baseline captured when the form opened, not the live cached
 *    record, so a background refetch cannot hide what someone else changed;
 *  - on a 409, the agent sees exactly which fields the other person changed, and
 *    which of those their own save would overwrite, and decides. Nothing is overwritten
 *    without a person choosing it.
 */
export function ContactForm({ contact, submitLabel, onSubmit, onCancel }: Props) {
  const isEdit = contact !== undefined
  const [baseline, setBaseline] = useState<FormValues>(() => valuesOf(contact))
  const [values, setValues] = useState<FormValues>(() => valuesOf(contact))
  const [version, setVersion] = useState<number | undefined>(contact?.version)
  const [error, setError] = useState<AppError | null>(null)
  const [conflict, setConflict] = useState<Contact | null>(null)
  const [saving, setSaving] = useState(false)

  const set = (key: Field) => (value: string) => setValues((v) => ({ ...v, [key]: value }))
  const changes = isEdit ? changedFields(values, baseline) : normalise(values)
  const nothingToSave = isEdit && Object.keys(changes).length === 0

  async function save(event?: FormEvent) {
    event?.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await onSubmit(changes, version)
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

  /** Throw my edits away and continue from what is saved now. */
  function takeTheirs() {
    if (!conflict) return
    const current = valuesOf(conflict)
    setValues(current)
    setBaseline(current)
    setVersion(conflict.version)
    setConflict(null)
  }

  /**
   * Keep my edits on top of what is saved now. The baseline becomes their saved state, so
   * the next save sends only my changed fields and their other edits survive.
   */
  function keepMine() {
    if (!conflict) return
    const theirsNow = valuesOf(conflict)
    // Their saved values, with only my own edits applied on top. Fields I never touched take
    // their new value, so the next save cannot quietly revert them.
    setValues({ ...theirsNow, ...changedFields(values, baseline) } as FormValues)
    setBaseline(theirsNow)
    setVersion(conflict.version)
    setConflict(null)
  }

  const theirs = conflict ? valuesOf(conflict) : null
  const changedByThem = theirs ? FIELDS.filter(({ key }) => normalise(theirs)[key] !== normalise(baseline)[key]) : []
  const overlapping = new Set(Object.keys(changes))

  const inlineFields = new Set<string>(['name', 'email', 'phone', 'company', 'status'])
  const otherFieldErrors = error
    ? Object.entries(error.fieldErrors).filter(([key]) => !inlineFields.has(key)).flatMap(([, messages]) => messages)
    : []
  const fieldError = (key: string) => error?.fieldErrors[key]?.[0]

  return (
    <form className="card stack" onSubmit={save} noValidate aria-busy={saving}>
      {conflict && theirs && (
        <div className="banner banner-warning" role="alert">
          <div className="stack-sm">
            <strong>Someone else saved this contact while you were editing.</strong>
            {changedByThem.length > 0 ? (
              <table className="diff">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>When you opened it</th>
                    <th>Their saved value</th>
                    <th>Your value</th>
                  </tr>
                </thead>
                <tbody>
                  {changedByThem.map(({ key, label }) => (
                    <tr key={key} className={overlapping.has(key) ? 'diff-overlap' : undefined}>
                      <td>{label}</td>
                      <td>{String(normalise(baseline)[key] ?? '—')}</td>
                      <td>{String(normalise(theirs)[key] ?? '—')}</td>
                      <td>
                        {String(normalise(values)[key] ?? '—')}
                        {overlapping.has(key) && <strong> · you also changed this</strong>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <span>They changed something else on the record (for example its owner or archive state).</span>
            )}
            <span className="small">
              Keeping yours saves only the fields you changed
              {[...overlapping].length > 0 ? `: ${[...overlapping].join(', ')}` : ''}. Their other changes are kept.
            </span>
            <div className="row">
              <button type="button" className="btn btn-secondary" onClick={takeTheirs}>
                Discard mine, load theirs
              </button>
              <button type="button" className="btn" onClick={keepMine}>
                Keep mine (then save again)
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (Object.keys(error.fieldErrors).length === 0 || otherFieldErrors.length > 0) && (
        <ErrorBanner error={otherFieldErrors.length > 0 ? { ...error, message: otherFieldErrors.join(' ') } : error} />
      )}

      {/* Inputs are frozen while a save is in flight, so nothing typed now can be lost. */}
      <fieldset disabled={saving} className="stack plain-fieldset">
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
            {fieldError('status') && <span className="field-error">{fieldError('status')}</span>}
          </label>
        </div>
      </fieldset>

      <div className="row-end">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="btn" disabled={saving || !!conflict || values.name.trim() === '' || nothingToSave}>
          {saving ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  )
}
