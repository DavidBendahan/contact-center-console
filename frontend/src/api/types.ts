// Shapes returned by the Laravel API. Kept in one file so a backend contract change
// shows up as a single, reviewable diff on the frontend side.

export type Role = 'agent' | 'team_lead'

export interface User {
  id: number
  name: string
  email: string
  role: Role
}

export const CONTACT_STATUSES = ['new', 'active', 'pending', 'resolved'] as const
export type ContactStatus = (typeof CONTACT_STATUSES)[number]

export const INTERACTION_TYPES = ['phone', 'email', 'sms', 'chat'] as const
export type InteractionType = (typeof INTERACTION_TYPES)[number]

export interface AgentSummary {
  id: number
  name: string
}

export interface Contact {
  id: number
  name: string
  email: string | null
  phone: string | null
  company: string | null
  status: ContactStatus
  assigned_agent_id: number | null
  assigned_agent: AgentSummary | null
  /** Optimistic-locking token. Sent back on every update. */
  version: number
  last_interaction_at: string | null
  archived_at: string | null
  created_at: string
  updated_at: string
}

export interface Interaction {
  id: number
  contact_id: number
  type: InteractionType
  timestamp: string
  note: string
  created_by: AgentSummary | null
  created_at: string
}

export interface CursorMeta {
  next_cursor: string | null
  per_page: number
}

export interface Paginated<T> {
  data: T[]
  meta: CursorMeta
}

export interface Envelope<T> {
  data: T
}

export type ContactSort = 'created_at' | 'last_interaction_at' | 'status' | 'name'
/** Last-contact filter: today, within a week, quiet for two weeks or more, never. */
export type ContactedFilter = 'today' | 'week' | 'quiet' | 'never'
export type SortDirection = 'asc' | 'desc'

export interface ContactListParams {
  search?: string
  status?: ContactStatus | ''
  agent_id?: number | 'unassigned' | ''
  sort: ContactSort
  direction: SortDirection
  archived?: boolean
  contacted?: ContactedFilter
  cursor?: string | null
  per_page?: number
}

export type StatusCounts = Record<ContactStatus, number> & { total: number }

export interface ContactInput {
  name: string
  email: string | null
  phone: string | null
  company: string | null
  status: ContactStatus
  assigned_agent_id?: number | null
}

export interface ContactUpdateInput extends Partial<ContactInput> {
  version: number
}

export interface InteractionInput {
  type: InteractionType
  note: string
  timestamp?: string
}

/** Every error the API returns uses this envelope (see bootstrap/app.php). */
export interface ApiErrorBody {
  message: string
  code: string
  errors?: Record<string, string[]>
  request_id?: string
  /** Present on 409 edit conflicts: the record as it is now on the server. */
  current?: Contact
}
