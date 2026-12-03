import { useState } from 'react'
import { toAppError } from '../../api/errors'
import type { Contact } from '../../api/types'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ErrorBanner } from '../../components/ErrorBanner'
import { useListAgentsQuery } from '../agents/agentsApi'
import { useAssignContactMutation } from './contactsApi'

/** Team-lead only (the parent decides; the API enforces it regardless). */
export function AssignAgentControl({ contact }: { contact: Contact }) {
  const { data: agents, isLoading, error: agentsError, refetch: retryAgents } = useListAgentsQuery()
  const [assign, { isLoading: saving, error, reset }] = useAssignContactMutation()
  const [pending, setPending] = useState<number | null | undefined>(undefined)

  const target = pending === undefined ? undefined : pending === null ? 'Unassigned' : agents?.find((a) => a.id === pending)?.name

  async function confirm() {
    if (pending === undefined) return
    try {
      await assign({ id: contact.id, agent_id: pending, version: contact.version }).unwrap()
      setPending(undefined)
    } catch {
      setPending(undefined) // error shown below
    }
  }

  if (agentsError) return <ErrorBanner error={toAppError(agentsError)} onRetry={retryAgents} title="Could not load agents." />

  return (
    <div className="stack-sm">
      <label>
        Assigned agent
        <select
          value={contact.assigned_agent_id ?? ''}
          disabled={isLoading || saving}
          onChange={(e) => {
            reset()
            setPending(e.target.value ? Number(e.target.value) : null)
          }}
        >
          <option value="">Unassigned</option>
          {agents?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      {error && <ErrorBanner error={toAppError(error)} title="Reassignment failed." />}
      <ConfirmDialog
        open={pending !== undefined}
        title="Reassign contact?"
        body={`Move ${contact.name} from ${contact.assigned_agent?.name ?? 'Unassigned'} to ${target ?? '…'}? The current agent will lose access.`}
        confirmLabel="Reassign"
        busy={saving}
        onConfirm={confirm}
        onCancel={() => setPending(undefined)}
      />
    </div>
  )
}
