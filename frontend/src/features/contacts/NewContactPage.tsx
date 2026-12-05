import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toAppError } from '../../api/errors'
import { useAppSelector } from '../../app/hooks'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Spinner } from '../../components/Spinner'
import { selectIsTeamLead } from '../auth/authSlice'
import { useListAgentsQuery } from '../agents/agentsApi'
import { ContactForm, type FormValues } from './ContactForm'
import { useCreateContactMutation } from './contactsApi'

type Owner = { kind: 'unchosen' } | { kind: 'unassigned' } | { kind: 'agent'; id: number }

export function NewContactPage() {
  const navigate = useNavigate()
  const isTeamLead = useAppSelector(selectIsTeamLead)
  const agents = useListAgentsQuery(undefined, { skip: !isTeamLead })
  const [createContact] = useCreateContactMutation()
  // A team lead chooses the owner on purpose. "Unassigned" is a real choice, never the
  // accidental result of the agent list failing to load.
  const [owner, setOwner] = useState<Owner>({ kind: 'unchosen' })

  const ownerReady = !isTeamLead || owner.kind !== 'unchosen'

  return (
    <div className="stack narrow">
      <div className="page-head-text">
        <span className="eyebrow">Contacts</span>
        <h1>New contact</h1>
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
          submitLabel="Create contact"
          onCancel={() => navigate('/contacts')}
          onSubmit={async (values) => {
            const assignment = isTeamLead ? { assigned_agent_id: owner.kind === 'agent' ? owner.id : null } : {}
            const created = await createContact({ ...(values as FormValues), ...assignment }).unwrap()
            navigate(`/contacts/${created.id}`, { replace: true })
          }}
        />
      ) : (
        <p className="muted">Choose an owner above to continue.</p>
      )}
    </div>
  )
}
