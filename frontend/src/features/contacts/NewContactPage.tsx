import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAppSelector } from '../../app/hooks'
import { selectIsTeamLead } from '../auth/authSlice'
import { useListAgentsQuery } from '../agents/agentsApi'
import { ContactForm } from './ContactForm'
import { useCreateContactMutation } from './contactsApi'

export function NewContactPage() {
  const navigate = useNavigate()
  const isTeamLead = useAppSelector(selectIsTeamLead)
  const { data: agents } = useListAgentsQuery(undefined, { skip: !isTeamLead })
  const [createContact] = useCreateContactMutation()
  const [agentId, setAgentId] = useState<number | null>(null)

  return (
    <div className="stack narrow">
      <h1>New contact</h1>
      {isTeamLead ? (
        <label className="card">
          Assign to
          <select value={agentId ?? ''} onChange={(e) => setAgentId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Leave unassigned</option>
            {agents?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="muted">New contacts you create are assigned to you.</p>
      )}
      <ContactForm
        submitLabel="Create contact"
        onCancel={() => navigate('/contacts')}
        onSubmit={async (values) => {
          const created = await createContact({ ...values, ...(isTeamLead ? { assigned_agent_id: agentId } : {}) }).unwrap()
          navigate(`/contacts/${created.id}`, { replace: true })
        }}
      />
    </div>
  )
}
