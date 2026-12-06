import { ASSIGN_SELECT_ID } from '../../lib/domIds'
import { useState } from 'react'
import { toAppError } from '../../api/errors'
import type { Contact } from '../../api/types'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Avatar } from '../../components/Avatar'
import { Icon } from '../../components/Icon'
import { useListAgentsQuery } from '../agents/agentsApi'
import { useAssignContactMutation } from './contactsApi'

/** Team-lead only (the parent decides; the API enforces it regardless). */
export function AssignAgentControl({ contact }: { contact: Contact }) {
  const { data: agents, isLoading, error: agentsError, refetch: retryAgents } = useListAgentsQuery()
  const [assign, { isLoading: saving, error, reset }] = useAssignContactMutation()
  // Everything the confirmation describes is captured when it opens: if a refetch changes
  // the contact while the dialog is open, the save is checked against the version the
  // team lead actually saw (a 409 instead of a reassignment they never confirmed).
  const [pending, setPending] = useState<{ agentId: number | null; version: number; fromName: string; fromId: number | null } | undefined>(undefined)

  const target =
    pending === undefined ? undefined : pending.agentId === null ? 'Unassigned' : agents?.find((a) => a.id === pending.agentId)?.name

  async function confirm() {
    if (pending === undefined) return
    try {
      await assign({ id: contact.id, agent_id: pending.agentId, version: pending.version }).unwrap()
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
          id={ASSIGN_SELECT_ID}
          value={contact.assigned_agent_id ?? ''}
          disabled={isLoading || saving}
          onChange={(e) => {
            reset()
            setPending({
              agentId: e.target.value ? Number(e.target.value) : null,
              version: contact.version,
              fromName: contact.assigned_agent?.name ?? 'Unassigned',
              fromId: contact.assigned_agent?.id ?? null,
            })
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
        title={`Reassign ${contact.name}?`}
        body="The current agent loses access on their next request."
        confirmLabel="Reassign"
        busy={saving}
        onConfirm={confirm}
        onCancel={() => setPending(undefined)}
      >
        <div className="handover" aria-hidden="true">
          <span className="handover-side">
            <Avatar name={pending?.fromName ?? 'Unassigned'} id={pending?.fromId ?? 'unassigned'} size="lg" />
            <span>
              <small>From</small>
              <b>{pending?.fromName ?? 'Unassigned'}</b>
            </span>
          </span>
          <Icon name="back" size={20} className="flip" />
          <span className="handover-side">
            <Avatar name={target ?? '…'} id={pending?.agentId ?? 'unassigned'} size="lg" />
            <span>
              <small>To</small>
              <b>{target ?? '…'}</b>
            </span>
          </span>
        </div>
      </ConfirmDialog>
    </div>
  )
}
