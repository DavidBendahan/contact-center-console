import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import type { Contact } from '../../api/types'
import { API, server } from '../../test/server'
import { renderWithApp, teamLeadUser } from '../../test/render'
import { ContactDetailPage } from './ContactDetailPage'
import { contactsApi } from './contactsApi'

const base: Contact = {
  id: 7,
  name: 'Dana Levi',
  email: 'dana@example.com',
  phone: '050-1234567',
  company: 'Acme',
  status: 'active',
  assigned_agent_id: 2,
  assigned_agent: { id: 2, name: 'Noa Cohen' },
  version: 3,
  last_interaction_at: null,
  archived_at: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

function useContactHandlers(onPatch: (body: Record<string, unknown>) => Response) {
  server.use(
    http.get(`${API}/api/contacts/7`, () => HttpResponse.json({ data: base })),
    http.get(`${API}/api/contacts/7/interactions`, () => HttpResponse.json({ data: [], meta: { next_cursor: null, per_page: 20 } })),
    http.patch(`${API}/api/contacts/7`, async ({ request }) => onPatch((await request.json()) as Record<string, unknown>)),
  )
}

describe('ContactDetailPage editing', () => {
  it("on a 409, shows what changed and saving again keeps the other agent's edit", async () => {
    // A tiny server: applies each PATCH body to its record, with real optimistic locking.
    let server_record: Contact = { ...base }
    const patches: Record<string, unknown>[] = []
    useContactHandlers((body) => {
      patches.push(body)
      if (patches.length === 1) {
        // Before our first save lands, another agent changes the company (version 3 -> 4).
        server_record = { ...server_record, company: 'Acme Global', version: 4 }
      }
      if (body.version !== server_record.version) {
        return HttpResponse.json({ message: 'Changed by someone else.', code: 'edit_conflict', current: server_record }, { status: 409 })
      }
      const { version: _v, ...fields } = body
      server_record = { ...server_record, ...(fields as Partial<Contact>), version: server_record.version + 1 }
      return HttpResponse.json({ data: server_record })
    })
    const user = userEvent.setup()
    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.selectOptions(screen.getByLabelText('Status'), 'pending')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    // Only the field this agent changed is sent: never a stale copy of the whole form.
    expect(patches[0]).toEqual({ status: 'pending', version: 3 })

    // The conflict is explained field by field instead of a generic error.
    const warning = await screen.findByText('Someone else saved this contact while you were editing.')
    const banner = warning.closest('[role="alert"]') as HTMLElement
    expect(within(banner).getByText('Acme Global')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()

    await user.click(within(banner).getByRole('button', { name: /Keep mine/ }))
    // The form now shows their company and still carries my status change.
    expect(screen.getByLabelText('Company')).toHaveValue('Acme Global')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByRole('heading', { name: 'Dana Levi' })).toBeInTheDocument()
    expect(patches[1]).toEqual({ status: 'pending', version: 4 })
    expect(server_record.company).toBe('Acme Global') // the other agent's edit survived
    expect(server_record.status).toBe('pending') // and so did mine
    expect(screen.getByText('Acme Global')).toBeInTheDocument()
  })

  it('a conflict on the same field waits for an explicit choice, keeps my draft, and a save that is stale again conflicts again', async () => {
    let record: Contact = { ...base }
    const patches: Record<string, unknown>[] = []
    useContactHandlers((body) => {
      patches.push(body)
      // Before each of my saves lands, someone else saves the same field (version moves on).
      record = { ...record, company: `Their Co ${patches.length}`, version: record.version + 1 }
      if (body.version !== record.version) {
        return HttpResponse.json({ message: 'Changed by someone else.', code: 'edit_conflict', current: record }, { status: 409 })
      }
      const { version: _v, ...fields } = body
      record = { ...record, ...(fields as Partial<Contact>), version: record.version + 1 }
      return HttpResponse.json({ data: record })
    })
    const user = userEvent.setup()
    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    const company = screen.getByLabelText('Company')
    await user.clear(company)
    await user.type(company, 'My Co')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    // Same field changed on both sides: nothing is saved until I choose, and my draft stays.
    expect(await screen.findByText('Someone else saved this contact while you were editing.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    expect(screen.getByLabelText('Company')).toHaveValue('My Co')
    expect(record.company).toBe('Their Co 1')

    await user.click(screen.getByRole('button', { name: /Keep mine/ }))
    expect(screen.getByLabelText('Company')).toHaveValue('My Co')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    // Someone saved again in between: the version I adopted is stale, so it conflicts again,
    // with my draft still there. No silent overwrite.
    expect(await screen.findByText('Someone else saved this contact while you were editing.')).toBeInTheDocument()
    expect(patches).toEqual([
      { company: 'My Co', version: 3 },
      { company: 'My Co', version: 4 },
    ])
    expect(record.company).toBe('Their Co 2')
    expect(screen.getByLabelText('Company')).toHaveValue('My Co')

    // Choosing theirs is explicit, and drops my change.
    await user.click(screen.getByRole('button', { name: /Use theirs/ }))
    expect(screen.getByLabelText('Company')).toHaveValue('Their Co 2')
    expect(patches).toHaveLength(2)
  })

  it('shows a not-found message without a retry button for a contact the agent cannot see', async () => {
    server.use(
      http.get(`${API}/api/contacts/7`, () => HttpResponse.json({ message: 'Not found.', code: 'not_found', request_id: 'req-123' }, { status: 404 })),
    )
    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Not found.')
    expect(alert).toHaveTextContent('req-123')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('when a save says the contact is gone (reassigned meanwhile), the page stops showing it', async () => {
    let reassigned = false
    server.use(
      http.get(`${API}/api/contacts/7`, () =>
        reassigned ? HttpResponse.json({ message: 'Not found.', code: 'not_found' }, { status: 404 }) : HttpResponse.json({ data: base }),
      ),
      http.get(`${API}/api/contacts/7/interactions`, () =>
        reassigned
          ? HttpResponse.json({ message: 'Not found.', code: 'not_found' }, { status: 404 })
          : HttpResponse.json({ data: [], meta: { next_cursor: null, per_page: 20 } }),
      ),
      http.patch(`${API}/api/contacts/7`, () => {
        reassigned = true
        return HttpResponse.json({ message: 'Not found.', code: 'not_found' }, { status: 404 })
      }),
    )
    const user = userEvent.setup()
    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.selectOptions(screen.getByLabelText('Status'), 'pending')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    // The 404 travels save → refetch → unavailable state; give it time on a busy test machine.
    await screen.findByText('Not found.', undefined, { timeout: 4000 })
    expect(screen.getByRole('link', { name: '← Back to contacts' })).toBeInTheDocument()
    expect(screen.queryByText('dana@example.com')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Note')).not.toBeInTheDocument()
  })

  it('a transient failure refreshing the contact keeps it, and the interaction form, on screen', async () => {
    let failing = false
    server.use(
      http.get(`${API}/api/contacts/7`, () =>
        failing ? HttpResponse.json({ message: 'Server error.', code: 'server_error' }, { status: 500 }) : HttpResponse.json({ data: base }),
      ),
      http.get(`${API}/api/contacts/7/interactions`, () => HttpResponse.json({ data: [], meta: { next_cursor: null, per_page: 20 } })),
    )
    const user = userEvent.setup()
    const { store } = renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })
    await user.type(await screen.findByLabelText('Note'), 'Half-written note')

    failing = true
    store.dispatch(contactsApi.util.invalidateTags([{ type: 'Contact', id: 7 }])) // e.g. refetch on window focus

    expect(await screen.findByText(/refreshing it failed/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Dana Levi' })).toBeInTheDocument()
    expect(screen.getByLabelText('Note')).toHaveValue('Half-written note')
  })

  it('after a save says the contact is gone, a refetch that fails (500) does not bring the record back', async () => {
    let gone = false
    server.use(
      http.get(`${API}/api/contacts/7`, () =>
        gone ? HttpResponse.json({ message: 'Server error.', code: 'server_error' }, { status: 500 }) : HttpResponse.json({ data: base }),
      ),
      http.get(`${API}/api/contacts/7/interactions`, () => HttpResponse.json({ data: [], meta: { next_cursor: null, per_page: 20 } })),
      http.patch(`${API}/api/contacts/7`, () => {
        gone = true
        return HttpResponse.json({ message: 'Not found.', code: 'not_found' }, { status: 404 })
      }),
    )
    const user = userEvent.setup()
    const { store } = renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.selectOptions(screen.getByLabelText('Status'), 'pending')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await screen.findByText('This contact is no longer available to you.')
    expect(screen.queryByText('dana@example.com')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Note')).not.toBeInTheDocument()
    expect(store.getState().contactAccess.revoked[7]).toBeDefined()
  })

  it('a reassignment is checked against the version shown when the confirmation opened', async () => {
    let current: Contact = { ...base }
    let sentVersion: unknown = null
    server.use(
      http.get(`${API}/api/contacts/7`, () => HttpResponse.json({ data: current })),
      http.get(`${API}/api/contacts/7/interactions`, () => HttpResponse.json({ data: [], meta: { next_cursor: null, per_page: 20 } })),
      http.get(`${API}/api/agents`, () => HttpResponse.json({ data: [{ id: 2, name: 'Noa Cohen' }, { id: 3, name: 'Yossi Mizrahi' }] })),
      http.put(`${API}/api/contacts/7/assignment`, async ({ request }) => {
        sentVersion = ((await request.json()) as { version: number }).version
        return HttpResponse.json({ message: 'Changed.', code: 'edit_conflict', current }, { status: 409 })
      }),
    )
    const user = userEvent.setup()
    const { store } = renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id', user: teamLeadUser })

    await screen.findByRole('option', { name: 'Yossi Mizrahi' })
    await user.selectOptions(screen.getByLabelText('Assigned agent'), '3')
    await screen.findByRole('dialog')

    // While the dialog is open, a background refresh brings version 4 (someone else saved).
    current = { ...base, version: 4, company: 'Changed Elsewhere' }
    await store.dispatch(contactsApi.endpoints.getContact.initiate(7, { forceRefetch: true, subscribe: false }))
    expect(await screen.findByText('Changed Elsewhere')).toBeInTheDocument()

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reassign' }))
    await vi.waitFor(() => expect(sentVersion).toBe(3))
  })

  it('closing the edit form with unsaved changes asks first instead of throwing them away', async () => {
    server.use(
      http.get(`${API}/api/contacts/7`, () => HttpResponse.json({ data: base })),
      http.get(`${API}/api/contacts/7/interactions`, () => HttpResponse.json({ data: [], meta: { next_cursor: null, per_page: 20 } })),
    )
    const user = userEvent.setup()
    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    const company = screen.getByLabelText('Company')
    await user.clear(company)
    await user.type(company, 'New Name Ltd')

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByText('You have unsaved changes.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByLabelText('Company')).toHaveValue('New Name Ltd')

    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(screen.queryByLabelText('Company')).not.toBeInTheDocument()
  })

  it('unsaved edits survive leaving the page (Back, palette) and come back with the form', async () => {
    server.use(
      http.get(`${API}/api/contacts/7`, () => HttpResponse.json({ data: base })),
      http.get(`${API}/api/contacts/7/interactions`, () => HttpResponse.json({ data: [], meta: { next_cursor: null, per_page: 20 } })),
    )
    const user = userEvent.setup()
    const first = renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.clear(screen.getByLabelText('Company'))
    await user.type(screen.getByLabelText('Company'), 'Kept Ltd')
    first.unmount() // the page goes away without Cancel or Discard (Back, a link, the palette)

    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText('Company')).toHaveValue('Kept Ltd')
    expect(screen.getByText('Your unsaved changes are back.')).toBeInTheDocument()
  })

  it('Esc while asking about unsaved changes goes back to editing', async () => {
    server.use(
      http.get(`${API}/api/contacts/7`, () => HttpResponse.json({ data: base })),
      http.get(`${API}/api/contacts/7/interactions`, () => HttpResponse.json({ data: [], meta: { next_cursor: null, per_page: 20 } })),
    )
    const user = userEvent.setup()
    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.type(screen.getByLabelText('Company'), ' X')
    const dialog = screen.getByLabelText('Company').closest('dialog')!
    fireEvent(dialog, new Event('cancel', { cancelable: true })) // Esc
    expect(screen.getByText('You have unsaved changes.')).toBeInTheDocument()
    fireEvent(dialog, new Event('cancel', { cancelable: true })) // Esc again
    expect(screen.queryByText('You have unsaved changes.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Company')).toHaveValue(`${base.company} X`)
  })
})
