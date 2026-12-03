import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type { RootState } from './store'
import { makeStore } from './store'
import { contactsApi } from '../features/contacts/contactsApi'
import { agentUser } from '../test/render'
import { API, server } from '../test/server'

describe('session changes', () => {
  it("drops the previous user's cached contacts when the session expires", async () => {
    let expired = false
    server.use(
      http.get(`${API}/api/contacts`, () =>
        expired
          ? HttpResponse.json({ message: 'You are not signed in.', code: 'unauthenticated' }, { status: 401 })
          : HttpResponse.json({ data: [{ id: 1, name: 'Secret Customer' }], meta: { next_cursor: null, per_page: 25 } }),
      ),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated' } } as Partial<RootState>)
    const params = { sort: 'created_at', direction: 'desc' } as const

    await store.dispatch(contactsApi.endpoints.listContacts.initiate(params))
    expect(JSON.stringify(store.getState().api.queries)).toContain('Secret Customer')

    expired = true
    await store.dispatch(contactsApi.endpoints.listContacts.initiate({ ...params, search: 'x' }))

    expect(store.getState().auth.status).toBe('anonymous')
    expect(JSON.stringify(store.getState().api.queries)).not.toContain('Secret Customer')
  })
})
