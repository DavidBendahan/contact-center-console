import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type { Contact } from '../../api/types'
import { API, server } from '../../test/server'
import { useLocation } from 'react-router-dom'
import { renderWithApp } from '../../test/render'
import { Toaster } from '../../components/Toaster'
import { ContactsListPage } from './ContactsListPage'

const row = (id: number, name: string): Contact => ({
  id, name, email: null, phone: null, company: null, status: 'active', assigned_agent_id: 2,
  assigned_agent: { id: 2, name: 'Noa Cohen' }, version: 1, last_interaction_at: null, archived_at: null,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
})

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>
}

describe('ContactsListPage', () => {
  it('changes a status from the row menu without opening the customer', async () => {
    let patched: unknown = null
    server.use(
      http.get(`${API}/api/contacts`, () => HttpResponse.json({ data: [row(1, 'Dana Levi')], meta: { next_cursor: null, per_page: 25 } })),
      http.get(`${API}/api/contacts/stats`, () => HttpResponse.json({ data: { new: 0, active: 1, pending: 0, resolved: 0 } })),
      http.patch(`${API}/api/contacts/1`, async ({ request }) => {
        patched = await request.json()
        return HttpResponse.json({ data: { ...row(1, 'Dana Levi'), status: 'pending', version: 2 } })
      }),
    )
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ContactsListPage />
        <Where />
        <Toaster />
      </>,
      { route: '/contacts' },
    )
    await user.click(await screen.findByRole('button', { name: 'Status: Active. Change status' }))
    await user.click(within(screen.getByRole('menu')).getByRole('menuitemradio', { name: /Pending/ }))

    expect(await screen.findByText('Dana Levi is now pending')).toBeInTheDocument()
    expect(patched).toEqual({ status: 'pending', version: 1 })
    expect(screen.getByTestId('where').textContent).toBe('/contacts')
  })

  it('Refresh on page one asks the server again and shows what changed', async () => {
    let rows = [row(1, 'Dana Levi')]
    let listRequests = 0
    server.use(
      http.get(`${API}/api/contacts`, () => {
        listRequests++
        return HttpResponse.json({ data: rows, meta: { next_cursor: null, per_page: 25 } })
      }),
      http.get(`${API}/api/contacts/stats`, () => HttpResponse.json({ data: { new: 0, active: rows.length, pending: 0, resolved: 0 } })),
    )
    const user = userEvent.setup()
    renderWithApp(<ContactsListPage />)
    expect(await screen.findByText('Dana Levi')).toBeInTheDocument()
    const before = listRequests

    rows = [row(2, 'Omer Katz'), row(1, 'Dana Levi')] // someone else's change, server side
    await user.click(screen.getByRole('button', { name: 'Refresh' }))

    expect(await screen.findByText('Omer Katz')).toBeInTheDocument()
    expect(listRequests).toBe(before + 1)
  })

  it('does not show a contact the server has refused since, even from a cached page', async () => {
    server.use(
      http.get(`${API}/api/contacts`, () => HttpResponse.json({ data: [row(1, 'Dana Levi'), row(5, 'Revoked Person')], meta: { next_cursor: null, per_page: 25 } })),
      http.get(`${API}/api/contacts/stats`, () => HttpResponse.json({ data: { new: 0, active: 2, pending: 0, resolved: 0 } })),
    )
    const { store } = renderWithApp(<ContactsListPage />)
    expect(await screen.findByText('Revoked Person')).toBeInTheDocument()

    // A 404 for contact 5 elsewhere (it was reassigned): the slice records the revocation.
    store.dispatch({ type: 'contactAccess/contactAccessCleared' })
    store.dispatch({
      type: 'api/executeQuery/rejected',
      payload: { status: 404, data: { message: 'Not found.', code: 'not_found' } },
      meta: { arg: { endpointName: 'getContact', originalArgs: 5, type: 'query' }, requestStatus: 'rejected', rejectedWithValue: true, seq: 99 },
      error: { message: 'Rejected' },
    })

    expect(await screen.findByText('Dana Levi')).toBeInTheDocument()
    expect(screen.queryByText('Revoked Person')).not.toBeInTheDocument()
  })
})
