import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type { Contact } from '../api/types'
import { ContactDetailPage } from '../features/contacts/ContactDetailPage'
import { API, server } from '../test/server'
import { renderWithApp } from '../test/render'

const contact: Contact = {
  id: 7, name: 'Dana Levi', email: 'dana@example.com', phone: '050-1234567', company: 'Acme', status: 'active',
  assigned_agent_id: 2, assigned_agent: { id: 2, name: 'Noa Cohen' }, version: 3, last_interaction_at: null,
  archived_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
}
const KNOWN = ['Acme', 'Acme Global', 'Bluebird Florist', 'Orchard Lane Grocers']

function setup() {
  const patches: Record<string, unknown>[] = []
  const searches: string[] = []
  server.use(
    http.get(`${API}/api/contacts/7`, () => HttpResponse.json({ data: contact })),
    http.get(`${API}/api/contacts/7/interactions`, () => HttpResponse.json({ data: [], meta: { next_cursor: null, per_page: 20 } })),
    http.get(`${API}/api/companies`, ({ request }) => {
      const search = new URL(request.url).searchParams.get('search') ?? ''
      searches.push(search)
      return HttpResponse.json({ data: KNOWN.filter((n) => n.toLowerCase().startsWith(search.toLowerCase())) })
    }),
    http.patch(`${API}/api/contacts/7`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>
      patches.push(body)
      return HttpResponse.json({ data: { ...contact, ...body, version: 4 } })
    }),
  )
  return { patches, searches }
}

describe('Company picker in the contact form', () => {
  it('finds an existing company from what is typed and picks it with the keyboard', async () => {
    const { patches, searches } = setup()
    const user = userEvent.setup()
    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })
    await user.click(await screen.findByRole('button', { name: 'Edit' }))

    const field = screen.getByRole('combobox', { name: 'Company' })
    await user.clear(field)
    await user.type(field, 'acm')
    await waitFor(() => expect(searches).toContain('acm')) // searched on the server, not filtered from a full list
    expect(await screen.findByRole('option', { name: /New company/ })).toHaveTextContent('acm')
    expect(screen.getByRole('option', { name: /Acme Global/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Bluebird/ })).not.toBeInTheDocument()

    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}') // Enter picks; it does not submit
    expect(field).toHaveValue('Acme Global')
    expect(patches).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(patches).toEqual([{ company: 'Acme Global', version: 3 }]))
  })

  it('offers a typed name that does not exist yet as a new company, and Esc closes only the list', async () => {
    const { patches } = setup()
    const user = userEvent.setup()
    renderWithApp(<ContactDetailPage />, { route: '/contacts/7', path: '/contacts/:id' })
    await user.click(await screen.findByRole('button', { name: 'Edit' }))

    const field = screen.getByRole('combobox', { name: 'Company' })
    await user.clear(field)
    await user.type(field, 'Zeta Robotics')
    const option = await screen.findByRole('option', { name: /New company/ })
    expect(option).toHaveTextContent('Zeta Robotics')

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument() // the form is still open
    expect(field).toHaveValue('Zeta Robotics')

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(patches).toEqual([{ company: 'Zeta Robotics', version: 3 }]))
  })
})
