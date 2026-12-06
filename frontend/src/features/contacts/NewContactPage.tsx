import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import type { Contact } from '../../api/types'
import { toAppError } from '../../api/errors'
import { useAppSelector } from '../../app/hooks'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Spinner } from '../../components/Spinner'
import { FormDialog } from '../../components/FormDialog'
import { toast } from '../../lib/toast'
import { NEW_CONTACT_EVENT, openNewContact } from '../../lib/newContact'
import { dropDraft } from '../../lib/formDrafts'
import { selectCurrentUser, selectIsTeamLead } from '../auth/authSlice'
import { useListAgentsQuery } from '../agents/agentsApi'
import { ContactForm, type FormValues } from './ContactForm'
import { useCreateContactMutation } from './contactsApi'

type Owner = { kind: 'unchosen' } | { kind: 'unassigned' } | { kind: 'agent'; id: number }

/** The new-contact form, shown in a dialog over the list (NewContactDialog). */
export function NewContactForm({ onCreated, onCancel, onDirtyChange }: { onCreated: (created: Contact) => void; onCancel: () => void; onDirtyChange?: (dirty: boolean) => void }) {
  const isTeamLead = useAppSelector(selectIsTeamLead)
  const userId = useAppSelector(selectCurrentUser)?.id
  const agents = useListAgentsQuery(undefined, { skip: !isTeamLead })
  const [createContact] = useCreateContactMutation()
  // A team lead chooses the owner on purpose. "Unassigned" is a real choice, never the
  // accidental result of the agent list failing to load.
  const [owner, setOwner] = useState<Owner>({ kind: 'unchosen' })

  const ownerReady = !isTeamLead || owner.kind !== 'unchosen'

  return (
    <div className="stack">
      <div className="page-head-text">
        <p className="page-sub">{isTeamLead ? 'Choose who will own this customer, then fill in the details.' : 'New contacts you create are assigned to you.'}</p>
      </div>

      {isTeamLead ? (
        <div className="card stack-sm">
          {agents.isLoading && <Spinner label="Loading agents…" />}
          {agents.error && <ErrorBanner error={toAppError(agents.error)} onRetry={agents.refetch} title="Could not load the agent list." />}
          {agents.data && (
            <label>
              Assign to *
              <select
                value={owner.kind === 'agent' ? String(owner.id) : owner.kind}
                onChange={(e) => {
                  const v = e.target.value
                  setOwner(v === 'unchosen' ? { kind: 'unchosen' } : v === 'unassigned' ? { kind: 'unassigned' } : { kind: 'agent', id: Number(v) })
                }}
              >
                <option value="unchosen">Choose an owner…</option>
                <option value="unassigned">Leave unassigned (team leads only)</option>
                {agents.data.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      ) : null}

      {ownerReady ? (
        <ContactForm
          bare
          draftKey={`new:${userId}`}
          onDirtyChange={onDirtyChange}
          submitLabel="Create contact"
          onCancel={onCancel}
          onSubmit={async (values) => {
            const assignment = isTeamLead ? { assigned_agent_id: owner.kind === 'agent' ? owner.id : null } : {}
            const created = await createContact({ ...(values as FormValues), ...assignment }).unwrap()
            onCreated(created)
          }}
        />
      ) : (
        <p className="muted">Choose an owner above to continue.</p>
      )}
    </div>
  )
}


/**
 * New contact in a dialog over whatever is on screen: Esc, Cancel or a click outside closes
 * it and you are exactly where you were. After saving, a toast offers to open the customer.
 */
export function NewContactDialog() {
  const me = useAppSelector(selectCurrentUser)
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  // A fresh form every time it opens.
  const [round, setRound] = useState(0)

  useEffect(() => {
    const show = () => {
      setRound((r) => r + 1)
      setOpen(true)
    }
    window.addEventListener(NEW_CONTACT_EVENT, show)
    return () => window.removeEventListener(NEW_CONTACT_EVENT, show)
  }, [])

  const [dirty, setDirty] = useState(false)
  const close = () => {
    setOpen(false)
    setDirty(false)
  }
  return (
    <FormDialog open={open} onClose={close} onDiscard={() => dropDraft(`new:${me?.id}`)} title="New contact" dirty={dirty}>
      <NewContactForm
        key={round}
        onDirtyChange={setDirty}
        onCancel={close}
        onCreated={(created) => {
          close()
          toast({ title: `${created.name} added`, body: 'Saved to your contacts.', action: { label: 'Open', onClick: () => navigate(`/contacts/${created.id}`) }, duration: 8000 })
        }}
      />
    </FormDialog>
  )
}

/** The old /contacts/new address still works: it opens the dialog over the list. */
export function NewContactPage() {
  useEffect(() => {
    const t = window.setTimeout(openNewContact, 0)
    return () => window.clearTimeout(t)
  }, [])
  return <Navigate to="/contacts" replace />
}
