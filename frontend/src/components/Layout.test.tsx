import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { API, server } from '../test/server'
import { renderWithApp } from '../test/render'
import { useLocation } from 'react-router-dom'
import { Layout } from './Layout'

describe('Layout sign-out', () => {
  it('does not pretend to have signed out when the server did not confirm it', async () => {
    server.use(http.post(`${API}/api/auth/logout`, () => HttpResponse.error()))
    const user = userEvent.setup()
    const { store } = renderWithApp(<Layout />)

    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    expect(await screen.findByText(/Sign-out could not be confirmed/)).toBeInTheDocument()
    expect(store.getState().auth.status).toBe('authenticated')
  })
})

describe('Command palette', () => {
  it('Ctrl+K finds a customer through the server search and opens them', async () => {
    const searches: string[] = []
    server.use(
      http.get(`${API}/api/contacts`, ({ request }) => {
        const q = new URL(request.url).searchParams.get('search') ?? ''
        searches.push(q)
        const data = q.toLowerCase().includes('orlo')
          ? [{ id: 583, name: 'Orlo Rice', email: 'orlo.rice@example.com', phone: null, company: 'Orchard Lane Grocers', status: 'pending', assigned_agent_id: 2, assigned_agent: { id: 2, name: 'Noa Cohen' }, version: 1, last_interaction_at: null, archived_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }]
          : []
        return HttpResponse.json({ data, meta: { next_cursor: null, per_page: 6 } })
      }),
    )
    const user = userEvent.setup()
    renderWithApp(
      <>
        <Layout />
        <Where />
      </>,
      { route: '/contacts' },
    )

    await user.keyboard('{Control>}k{/Control}')
    const box = await screen.findByRole('combobox')
    await user.type(box, 'orlo')
    expect(await screen.findByRole('option', { name: /Orlo Rice/ })).toBeInTheDocument()
    await user.keyboard('{Enter}')

    expect(screen.getByTestId('where').textContent).toBe('/contacts/583')
    expect(searches).toContain('orlo')
  })

  it('offers actions even with no customer match', async () => {
    const user = userEvent.setup()
    renderWithApp(<Layout />, { route: '/contacts' })
    await user.click(screen.getByRole('button', { name: /Jump to/ }))
    await user.type(await screen.findByRole('combobox'), 'dark')
    expect(await screen.findByRole('option', { name: /Dark theme/ })).toBeInTheDocument()
  })
})

describe('New contact', () => {
  it('opens as a dialog over the current page and Cancel closes it', async () => {
    const user = userEvent.setup()
    renderWithApp(
      <>
        <Layout />
        <Where />
      </>,
      { route: '/contacts' },
    )
    await user.keyboard('{Control>}k{/Control}')
    await user.type(await screen.findByRole('combobox'), 'new contact')
    await user.keyboard('{Enter}')

    expect(await screen.findByRole('heading', { name: 'New contact' })).toBeInTheDocument()
    expect(screen.getByLabelText(/Name/)).toBeInTheDocument()
    expect(screen.getByTestId('where').textContent).toBe('/contacts') // no page change
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('heading', { name: 'New contact' })).not.toBeInTheDocument()
  })
})

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>
}
