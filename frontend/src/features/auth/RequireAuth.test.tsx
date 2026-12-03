import { act, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { API, server } from '../../test/server'
import { agentUser, renderWithApp, teamLeadUser } from '../../test/render'
import { agentsApi } from '../agents/agentsApi'
import { authApi } from './authApi'
import { RequireAuth } from './RequireAuth'
import { identityCheckStarted } from './sessionEvents'

describe('RequireAuth', () => {
  it('hides protected screens while another tab’s identity change is verified, then shows the new identity', async () => {
    let me = agentUser
    let answer: (() => void) | null = null
    server.use(
      http.get(`${API}/api/auth/me`, async () => {
        if (me.id !== agentUser.id) await new Promise<void>((resolve) => (answer = resolve))
        return HttpResponse.json({ data: me })
      }),
    )
    const { store } = renderWithApp(
      <RequireAuth>
        <p>Protected screen</p>
      </RequireAuth>,
    )
    expect(await screen.findByText('Protected screen')).toBeInTheDocument()

    // Another tab signed in as the team lead; this tab is told over the BroadcastChannel.
    me = teamLeadUser
    act(() => {
      store.dispatch(identityCheckStarted())
      void store.dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true, subscribe: false }))
    })

    expect(screen.queryByText('Protected screen')).not.toBeInTheDocument()
    expect(screen.getByText('Checking your session…')).toBeInTheDocument()

    await waitFor(() => expect(answer).not.toBeNull())
    act(() => answer!())
    expect(await screen.findByText('Protected screen')).toBeInTheDocument()
    expect(store.getState().auth.user?.id).toBe(teamLeadUser.id)
  })

  it('a role change on the same user also clears the cached data', async () => {
    server.use(
      http.get(`${API}/api/auth/me`, () => HttpResponse.json({ data: { ...teamLeadUser, role: 'agent' } })),
      http.get(`${API}/api/agents`, () => HttpResponse.json({ data: [{ id: 2, name: 'Lead-only list' }] })),
    )
    const { store } = renderWithApp(<p>page</p>, { user: teamLeadUser })
    await store.dispatch(agentsApi.endpoints.listAgents.initiate(undefined))
    expect(JSON.stringify(store.getState().api.queries)).toContain('Lead-only list')

    await store.dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true, subscribe: false }))

    expect(store.getState().auth.user?.role).toBe('agent')
    expect(JSON.stringify(store.getState().api.queries)).not.toContain('Lead-only list')
  })
})
