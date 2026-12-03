import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type { Contact } from '../../api/types'
import { API, server } from '../../test/server'
import { renderWithApp } from '../../test/render'
import { ContactDetailPage } from './ContactDetailPage'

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
  it('shows what another agent changed on a 409 and only overwrites when the agent chooses to', async () => {
    const patches: Record<string, unknown>[] = []
    const theirs = { ...base, company: 'Acme Global', version: 4 }
    useContactHandlers((body) => {
      patches.push(body)
      if (body.version === 3) {
        return HttpResponse.json(
          { message: 'This contact was changed by someone else.', code: 'edit_conflict', current: theirs },
          { status: 409 },
        )
      }
      return HttpResponse.json({ data: { ...theirs, status: 'pending', version: 5 } })
    })
    const user = userEvent.setup()
    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.selectOptions(screen.getByLabelText('Status'), 'pending')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    // The conflict is explained, field by field, instead of a generic error.
    const warning = await screen.findByText('Someone else saved this contact while you were editing.')
    const banner = warning.closest('[role="alert"]') as HTMLElement
    expect(within(banner).getByText('Acme Global')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()

    await user.click(within(banner).getByRole('button', { name: /Keep mine/ }))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    // The retry carries the server's current version: an explicit, informed overwrite.
    expect(await screen.findByRole('heading', { name: 'Dana Levi' })).toBeInTheDocument()
    expect(patches.map((p) => p.version)).toEqual([3, 4])
    expect(patches[1].status).toBe('pending')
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
})
