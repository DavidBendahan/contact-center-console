/**
 * Demo mode only (VITE_DEMO=1): a stand-in for the Laravel API that runs in the browser, so
 * the real screens can be clicked through on a static host. It follows the API's contract
 * (envelopes, status codes, error codes, version checks, idempotency keys) closely enough for
 * every screen to behave as it does against the server. It is NOT the server: the real rules
 * live and are tested in the backend. Data is the seed data, kept in this browser only.
 */
import { http, HttpResponse, type JsonBodyType } from 'msw'
import type { Contact, ContactStatus, Interaction, InteractionType, User } from '../api/types'

type Row = Omit<Contact, 'assigned_agent'>
interface Saved {
  key: string
  fingerprint: string
  interactionId: number
}
interface Overlay {
  contacts: Record<string, Row>
  interactions: Interaction[]
  keys: Record<string, Saved>
  nextContactId: number
  nextInteractionId: number
}
interface Seed {
  exportedAt: string
  users: [number, string, string, User['role']][]
  contacts: [number, string, string | null, string | null, string | null, number | null, ContactStatus, number, string | null, string, string][]
  interactions: [number, number, InteractionType, string, string, number | null, string][]
}

const DATA_KEY = 'ccc-demo-data-v1'
const SESSION_KEY = 'ccc-demo-session-v1'
const PASSWORD = 'password'

let users: User[] = []
let baseContacts = new Map<number, Row>()
let baseInteractions: Interaction[] = []
let memoryOverlay: Overlay | null = null
let memorySession: number | null = null

/** Seed times are shifted so the newest activity is recent, whenever the demo is opened. */
export function loadSeed(seed: Seed) {
  const shift = Date.now() - 10 * 60_000 - Date.parse(seed.exportedAt)
  const t = (iso: string | null) => (iso ? new Date(Date.parse(iso) + shift).toISOString().replace(/\.\d{3}Z$/, 'Z') : null)
  users = seed.users.map(([id, name, email, role]) => ({ id, name, email, role }))
  baseContacts = new Map(
    seed.contacts.map(([id, name, email, phone, company, agent, status, version, last, created, updated]) => [
      id,
      { id, name, email, phone, company, assigned_agent_id: agent, status, version, last_interaction_at: t(last), archived_at: null, created_at: t(created)!, updated_at: t(updated)! },
    ]),
  )
  baseInteractions = seed.interactions.map(([id, contactId, type, at, note, by, created]) => ({
    id,
    contact_id: contactId,
    type,
    timestamp: t(at)!,
    note,
    created_by: by ? { id: by, name: users.find((u) => u.id === by)?.name ?? 'Unknown' } : null,
    created_at: t(created)!,
  }))
}

function emptyOverlay(): Overlay {
  return {
    contacts: {},
    interactions: [],
    keys: {},
    nextContactId: Math.max(0, ...baseContacts.keys()) + 1,
    nextInteractionId: Math.max(0, ...baseInteractions.map((i) => i.id)) + 1,
  }
}

// Browser storage can be missing or refuse writes (private modes): fall back to memory.
function readOverlay(): Overlay {
  try {
    const raw = localStorage.getItem(DATA_KEY)
    if (raw) return JSON.parse(raw) as Overlay
  } catch {
    /* memory fallback */
  }
  return memoryOverlay ?? emptyOverlay()
}
function writeOverlay(o: Overlay) {
  memoryOverlay = o
  try {
    localStorage.setItem(DATA_KEY, JSON.stringify(o))
  } catch {
    /* memory only */
  }
}
function sessionUser(): User | null {
  let id = memorySession
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    id = raw ? Number(raw) : null
  } catch {
    /* memory fallback */
  }
  return users.find((u) => u.id === id) ?? null
}
function setSession(id: number | null) {
  memorySession = id
  try {
    if (id === null) localStorage.removeItem(SESSION_KEY)
    else localStorage.setItem(SESSION_KEY, String(id))
  } catch {
    /* memory only */
  }
}

export function resetDemoData() {
  memoryOverlay = null
  try {
    localStorage.removeItem(DATA_KEY)
  } catch {
    /* nothing stored */
  }
}

const allRows = (o: Overlay): Row[] => {
  const merged = new Map(baseContacts)
  for (const r of Object.values(o.contacts)) merged.set(r.id, r)
  return [...merged.values()]
}
const getRow = (o: Overlay, id: number): Row | undefined => o.contacts[id] ?? baseContacts.get(id)
const putRow = (o: Overlay, r: Row) => {
  o.contacts[r.id] = r
}
const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
const resource = (r: Row): Contact => {
  const agent = users.find((u) => u.id === r.assigned_agent_id)
  return { ...r, assigned_agent: agent ? { id: agent.id, name: agent.name } : null }
}

let requestNo = 0
function fail(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  return HttpResponse.json({ message, code, request_id: `demo-${++requestNo}`, ...extra } as JsonBodyType, { status })
}
const notFound = () => fail(404, 'not_found', 'Not found.')
const forbidden = () => fail(403, 'forbidden', 'You do not have permission to do that.')
const invalid = (errors: Record<string, string[]>) => fail(422, 'validation_failed', Object.values(errors)[0][0], { errors })

/** Who the request acts for, with the same "expected user" check the API makes. */
function actor(request: Request): User | Response {
  const user = sessionUser()
  if (!user) return fail(401, 'unauthenticated', 'You are not signed in.')
  const expected = request.headers.get('X-Expected-User')
  if (expected !== null && Number(expected) !== user.id) {
    return fail(409, 'session_user_changed', 'Someone else signed in on this browser. Reload to continue as them.')
  }
  return user
}
const visible = (u: User, r: Row) => u.role === 'team_lead' || (r.assigned_agent_id === u.id && r.archived_at === null)
const encode = (offset: number) => btoa(JSON.stringify({ o: offset }))
const decode = (c: string | null) => {
  if (!c) return 0
  try {
    return Number(JSON.parse(atob(c)).o) || 0
  } catch {
    return 0
  }
}
const digits = (s: string) => s.replace(/\D/g, '')

function scope(u: User, params: URLSearchParams, o: Overlay): Row[] | Response {
  const archived = params.get('archived') === 'true' || params.get('archived') === '1'
  if (archived && u.role !== 'team_lead') return forbidden()
  const agent = params.get('agent_id') ?? ''
  return allRows(o).filter((r) => {
    if (!visible(u, r)) return false
    if (archived ? r.archived_at === null : r.archived_at !== null) return false
    if (u.role === 'team_lead' && agent === 'unassigned' && r.assigned_agent_id !== null) return false
    if (u.role === 'team_lead' && agent !== '' && agent !== 'unassigned' && r.assigned_agent_id !== Number(agent)) return false
    return true
  })
}

export const handlers = [
  http.get('*/sanctum/csrf-cookie', () => new HttpResponse(null, { status: 204 })),

  http.post('*/api/auth/login', async ({ request }) => {
    const body = (await request.json()) as { email?: string; password?: string }
    const user = users.find((u) => u.email === body.email?.trim().toLowerCase())
    if (!user || body.password !== PASSWORD) return invalid({ email: ['These credentials do not match our records.'] })
    setSession(user.id)
    return HttpResponse.json({ data: user })
  }),
  http.get('*/api/auth/me', () => {
    const user = sessionUser()
    return user ? HttpResponse.json({ data: user }) : fail(401, 'unauthenticated', 'You are not signed in.')
  }),
  http.post('*/api/auth/logout', () => {
    setSession(null)
    return new HttpResponse(null, { status: 204 })
  }),

  http.get('*/api/agents', ({ request }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    if (u.role !== 'team_lead') return forbidden()
    return HttpResponse.json({ data: users.filter((x) => x.role === 'agent').map(({ id, name }) => ({ id, name })) })
  }),

  // Same contract as CompanyController: distinct names in the user's scope, by name prefix, 8 at most.
  http.get('*/api/companies', ({ request }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const rows = scope(u, new URLSearchParams(), readOverlay())
    if (rows instanceof Response) return rows
    const search = (new URL(request.url).searchParams.get('search') ?? '').trim().toLocaleLowerCase()
    const names = [...new Set(rows.map((r) => r.company).filter((c): c is string => !!c && c.toLocaleLowerCase().startsWith(search)))]
    return HttpResponse.json({ data: names.sort((a, b) => a.localeCompare(b)).slice(0, 8) })
  }),

  http.get('*/api/contacts/stats', ({ request }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const rows = scope(u, new URL(request.url).searchParams, readOverlay())
    if (rows instanceof Response) return rows
    const counts = { new: 0, active: 0, pending: 0, resolved: 0 } as Record<ContactStatus, number>
    for (const r of rows) counts[r.status]++
    return HttpResponse.json({ data: { ...counts, total: rows.length } })
  }),

  http.get('*/api/contacts', ({ request }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const p = new URL(request.url).searchParams
    const rows = scope(u, p, readOverlay())
    if (rows instanceof Response) return rows
    const search = (p.get('search') ?? '').trim().toLowerCase()
    const status = p.get('status') ?? ''
    const sortParam = p.get('sort')
    const sort = sortParam === 'created_at' || sortParam === 'status' || sortParam === 'name' ? sortParam : 'last_interaction_at'
    const contacted = p.get('contacted') ?? ''
    const DAY = 86_400_000
    const age = (r: Row) => (r.last_interaction_at === null ? null : Date.now() - new Date(r.last_interaction_at).getTime())
    const dir = p.get('direction') === 'asc' ? 1 : -1
    const perPage = Math.min(100, Number(p.get('per_page') ?? 25) || 25)
    const filtered = rows.filter((r) => {
      if (status && r.status !== status) return false
      const a = age(r)
      if (contacted === 'today' && (a === null || a > DAY)) return false
      if (contacted === 'week' && (a === null || a > 7 * DAY)) return false
      if (contacted === 'quiet' && (a === null || a <= 14 * DAY || r.status === 'resolved')) return false
      if (contacted === 'never' && a !== null) return false
      if (!search) return true
      return (
        r.name.toLowerCase().includes(search) ||
        (r.email ?? '').toLowerCase().includes(search) ||
        (r.company ?? '').toLowerCase().includes(search) ||
        (digits(search).length > 0 && digits(r.phone ?? '').includes(digits(search)))
      )
    })
    // Never-contacted rows sort last whichever way, as on the server.
    // Status sorts in workflow order (new, active, pending, resolved), as on the server.
    const RANK: Record<ContactStatus, number> = { new: 1, active: 2, pending: 3, resolved: 4 }
    const key = (r: Row): string | number | null => (sort === 'status' ? RANK[r.status] : sort === 'name' ? r.name.toLowerCase() : r[sort])
    filtered.sort((a, b) => {
      const av = key(a)
      const bv = key(b)
      if (av === bv) return (a.id - b.id) * dir
      if (av === null) return 1
      if (bv === null) return -1
      return (av < bv ? -1 : 1) * dir
    })
    const start = decode(p.get('cursor'))
    const page = filtered.slice(start, start + perPage)
    const next = start + perPage < filtered.length ? encode(start + perPage) : null
    return HttpResponse.json({ data: page.map(resource), meta: { next_cursor: next, per_page: perPage } })
  }),

  http.post('*/api/contacts', async ({ request }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const body = (await request.json()) as Partial<Row> & { assigned_agent_id?: number | null }
    if (!body.name?.trim()) return invalid({ name: ['The name field is required.'] })
    if (u.role !== 'team_lead' && 'assigned_agent_id' in body) return invalid({ assigned_agent_id: ['Only team leads can choose who owns a contact.'] })
    const o = readOverlay()
    const t = now()
    const row: Row = {
      id: o.nextContactId++,
      name: body.name.trim(),
      email: body.email || null,
      phone: body.phone || null,
      company: body.company || null,
      status: body.status ?? 'new',
      assigned_agent_id: u.role === 'team_lead' ? (body.assigned_agent_id ?? null) : u.id,
      version: 1,
      last_interaction_at: null,
      archived_at: null,
      created_at: t,
      updated_at: t,
    }
    putRow(o, row)
    writeOverlay(o)
    return HttpResponse.json({ data: resource(row) }, { status: 201 })
  }),

  http.get('*/api/contacts/:id', ({ request, params }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const r = getRow(readOverlay(), Number(params.id))
    if (!r || !visible(u, r)) return notFound()
    return HttpResponse.json({ data: resource(r) })
  }),

  http.patch('*/api/contacts/:id', async ({ request, params }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const o = readOverlay()
    const r = getRow(o, Number(params.id))
    if (!r || !visible(u, r)) return notFound()
    if (r.archived_at !== null) return forbidden()
    const body = (await request.json()) as Partial<Row> & { version?: number }
    if (body.name !== undefined && !body.name.trim()) return invalid({ name: ['The name field is required.'] })
    if (body.version !== r.version) {
      return fail(409, 'edit_conflict', 'Someone else saved this contact after you opened it.', { current: resource(r) })
    }
    const next: Row = { ...r, version: r.version + 1, updated_at: now() }
    for (const k of ['name', 'email', 'phone', 'company', 'status'] as const) {
      if (k in body) (next as Record<string, unknown>)[k] = body[k] === '' ? null : body[k]
    }
    putRow(o, next)
    writeOverlay(o)
    return HttpResponse.json({ data: resource(next) })
  }),

  http.delete('*/api/contacts/:id', ({ request, params }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const o = readOverlay()
    const r = getRow(o, Number(params.id))
    if (!r || !visible(u, r)) return notFound()
    if (u.role !== 'team_lead') return forbidden()
    putRow(o, { ...r, archived_at: now(), version: r.version + 1, updated_at: now() })
    writeOverlay(o)
    return new HttpResponse(null, { status: 204 })
  }),

  http.post('*/api/contacts/:id/restore', ({ request, params }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const o = readOverlay()
    const r = getRow(o, Number(params.id))
    if (!r || !visible(u, r)) return notFound()
    if (u.role !== 'team_lead') return forbidden()
    const next = { ...r, archived_at: null, version: r.version + 1, updated_at: now() }
    putRow(o, next)
    writeOverlay(o)
    return HttpResponse.json({ data: resource(next) })
  }),

  http.put('*/api/contacts/:id/assignment', async ({ request, params }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const o = readOverlay()
    const r = getRow(o, Number(params.id))
    if (!r || !visible(u, r)) return notFound()
    if (u.role !== 'team_lead') return forbidden()
    const body = (await request.json()) as { agent_id: number | null; version: number }
    if (body.version !== r.version) {
      return fail(409, 'edit_conflict', 'Someone else saved this contact after you opened it.', { current: resource(r) })
    }
    const next = { ...r, assigned_agent_id: body.agent_id, version: r.version + 1, updated_at: now() }
    putRow(o, next)
    writeOverlay(o)
    return HttpResponse.json({ data: resource(next) })
  }),

  http.get('*/api/contacts/:id/interactions', ({ request, params }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const o = readOverlay()
    const id = Number(params.id)
    const r = getRow(o, id)
    if (!r || !visible(u, r)) return notFound()
    const p = new URL(request.url).searchParams
    const perPage = Math.min(100, Number(p.get('per_page') ?? 20) || 20)
    const items = [...baseInteractions, ...o.interactions]
      .filter((i) => i.contact_id === id)
      .sort((a, b) => (a.timestamp === b.timestamp ? b.id - a.id : a.timestamp < b.timestamp ? 1 : -1))
    const start = decode(p.get('cursor'))
    const next = start + perPage < items.length ? encode(start + perPage) : null
    return HttpResponse.json({ data: items.slice(start, start + perPage), meta: { next_cursor: next, per_page: perPage } })
  }),

  http.post('*/api/contacts/:id/interactions', async ({ request, params }) => {
    const u = actor(request)
    if (u instanceof Response) return u
    const o = readOverlay()
    const id = Number(params.id)
    const r = getRow(o, id)
    if (!r || !visible(u, r)) return notFound()
    if (r.archived_at !== null) return forbidden()
    const key = request.headers.get('Idempotency-Key')
    if (!key) return invalid({ idempotency_key: ['An Idempotency-Key header is required.'] })
    const body = (await request.json()) as { type?: InteractionType; note?: string }
    const note = (body.note ?? '').trim()
    if (!note) return invalid({ note: ['The note field is required.'] })
    if (!['phone', 'email', 'sms', 'chat'].includes(body.type ?? '')) return invalid({ type: ['The selected type is invalid.'] })
    const fingerprint = JSON.stringify([u.id, body.type, note])
    const saved = o.keys[`${id}:${key}`]
    if (saved) {
      if (saved.fingerprint !== fingerprint) return fail(422, 'idempotency_key_reused', 'This key was already used for a different interaction.')
      const original = o.interactions.find((i) => i.id === saved.interactionId)
      return HttpResponse.json({ data: original }, { status: 200, headers: { 'Idempotent-Replayed': 'true' } })
    }
    const t = now()
    const created: Interaction = { id: o.nextInteractionId++, contact_id: id, type: body.type!, timestamp: t, note, created_by: { id: u.id, name: u.name }, created_at: t }
    o.interactions.push(created)
    o.keys[`${id}:${key}`] = { key, fingerprint, interactionId: created.id }
    putRow(o, { ...r, last_interaction_at: t })
    writeOverlay(o)
    return HttpResponse.json({ data: created }, { status: 201, headers: { 'Idempotent-Replayed': 'false' } })
  }),
]

/** "A colleague" saves a change to this contact, so the next save from this screen meets a newer version. */
export function simulateColleagueEdit(contactId: number): string | null {
  const o = readOverlay()
  const r = getRow(o, contactId)
  if (!r) return null
  const company = r.company && r.company.endsWith(' Ltd') ? r.company.slice(0, -4) : `${r.company ?? 'New Company'} Ltd`
  putRow(o, { ...r, company, version: r.version + 1, updated_at: now() })
  writeOverlay(o)
  return company
}
