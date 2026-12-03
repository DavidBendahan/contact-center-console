import { delay, http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import type { RootState } from './store'
import { makeStore } from './store'
import { ensureCsrfCookie } from '../api/baseApi'
import { authApi } from '../features/auth/authApi'
import { identityCheckStarted } from '../features/auth/sessionEvents'
import { contactsApi, upsertContactIfNewer } from '../features/contacts/contactsApi'
import { attemptStarted, attemptUnconfirmed, draftEdited, draftsCleared } from '../features/interactions/interactionDraftsSlice'
import { agentUser, teamLeadUser } from '../test/render'
import authReducer from '../features/auth/authSlice'
import type { Contact } from '../api/types'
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
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)
    const params = { sort: 'created_at', direction: 'desc' } as const

    await store.dispatch(contactsApi.endpoints.listContacts.initiate(params))
    expect(JSON.stringify(store.getState().api.queries)).toContain('Secret Customer')

    expired = true
    await store.dispatch(contactsApi.endpoints.listContacts.initiate({ ...params, search: 'x' }))

    expect(store.getState().auth.status).toBe('anonymous')
    expect(JSON.stringify(store.getState().api.queries)).not.toContain('Secret Customer')
  })

  it('clears the previous identity when /auth/me now answers with someone else (another tab switched accounts)', async () => {
    let me = agentUser
    server.use(
      http.get(`${API}/api/auth/me`, () => HttpResponse.json({ data: me })),
      http.get(`${API}/api/contacts`, () =>
        HttpResponse.json({ data: [{ id: 1, name: 'Agent Only Customer' }], meta: { next_cursor: null, per_page: 25 } }),
      ),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)
    await store.dispatch(contactsApi.endpoints.listContacts.initiate({ sort: 'created_at', direction: 'desc' }))
    store.dispatch(draftEdited({ id: `${agentUser.id}:1`, note: 'agent draft' }))
    store.dispatch(attemptStarted({ id: `${agentUser.id}:1`, key: 'k1', attempt: 'a1' }))
    store.dispatch(attemptUnconfirmed({ id: `${agentUser.id}:1`, attempt: 'a1', message: 'lost' }))

    me = teamLeadUser // the shared session cookie now belongs to the team lead
    await store.dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true, subscribe: false }))

    expect(store.getState().auth.user?.id).toBe(teamLeadUser.id)
    expect(JSON.stringify(store.getState().api.queries)).not.toContain('Agent Only Customer')
    expect(store.getState().interactionDrafts).toEqual({})
  })

  it('a background /auth/me that fails for network reasons does not sign the user out', async () => {
    server.use(http.get(`${API}/api/auth/me`, () => HttpResponse.error()))
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)

    await store.dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true, subscribe: false }))

    expect(store.getState().auth).toEqual({ user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} })
  })
})

describe('request robustness', () => {
  it('a CSRF refresh that never answers is aborted instead of hanging login', async () => {
    server.use(
      http.get(`${API}/sanctum/csrf-cookie`, async () => {
        await delay('infinite')
        return new HttpResponse(null, { status: 204 })
      }),
    )
    await expect(ensureCsrfCookie(50)).rejects.toThrow()
  })

  it('an older contact version arriving late never replaces a newer one in the cache', async () => {
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)
    const contact = { id: 7, name: 'Dana Levi', version: 5 } as Contact

    await store.dispatch(upsertContactIfNewer(7, contact))
    await store.dispatch(upsertContactIfNewer(7, { ...contact, name: 'Stale', version: 4 }))
    expect(contactsApi.endpoints.getContact.select(7)(store.getState()).data?.name).toBe('Dana Levi')

    await store.dispatch(upsertContactIfNewer(7, { ...contact, name: 'Newer', version: 6 }))
    expect(contactsApi.endpoints.getContact.select(7)(store.getState()).data?.name).toBe('Newer')
  })

  it('a late answer for a draft that was cleared (logout) is ignored and does not recreate it', () => {
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)
    const id = `${agentUser.id}:7`
    store.dispatch(draftEdited({ id, note: 'about to be sent' }))
    store.dispatch(attemptStarted({ id, key: 'k1', attempt: 'a1' }))

    store.dispatch(draftsCleared()) // signed out while the request was in flight
    store.dispatch(attemptUnconfirmed({ id, attempt: 'a1', message: 'lost' }))

    expect(store.getState().interactionDrafts).toEqual({})
  })

  it('an /auth/me answer sent before an identity check cannot end that check', async () => {
    // The tab is revalidating (focus) when another tab signs in as the team lead. The
    // running request still answers "agent"; that answer predates the change.
    let calls = 0
    server.use(
      http.get(`${API}/api/auth/me`, async () => {
        calls += 1
        if (calls === 1) {
          await delay(80)
          return HttpResponse.json({ data: agentUser })
        }
        return HttpResponse.json({ data: teamLeadUser })
      }),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)
    const seen: string[] = []
    store.subscribe(() => {
      const { status, user } = store.getState().auth
      seen.push(`${status}:${user?.id ?? '-'}`)
    })

    const background = store.dispatch(authApi.endpoints.me.initiate(undefined, { subscribe: false }))
    store.dispatch(identityCheckStarted())
    await background
    expect(store.getState().auth.status).toBe('checking') // the old answer did not unlock the screens

    await vi.waitFor(() => expect(store.getState().auth.user?.id).toBe(teamLeadUser.id))
    const afterCheck = seen.slice(seen.indexOf(`checking:${agentUser.id}`))
    expect(afterCheck).not.toContain(`authenticated:${agentUser.id}`)
    expect(calls).toBe(2)
  })

  it('writes carry the signed-in user, and a "session changed" refusal starts an identity check', async () => {
    let expectedHeader: string | null = null
    server.use(
      http.patch(`${API}/api/contacts/7`, ({ request }) => {
        expectedHeader = request.headers.get('X-Expected-User')
        return HttpResponse.json({ message: 'Signed in as someone else.', code: 'session_user_changed' }, { status: 409 })
      }),
      http.get(`${API}/api/auth/me`, () => HttpResponse.json({ data: teamLeadUser })),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)

    await store.dispatch(contactsApi.endpoints.updateContact.initiate({ id: 7, status: 'pending', version: 3 }))

    expect(expectedHeader).toBe(String(agentUser.id))
    await vi.waitFor(() => expect(store.getState().auth.user?.id).toBe(teamLeadUser.id))
  })

  it('a contact revoked by a 404 is not restored by an older request or a late mutation, only by a newer load', async () => {
    let getCalls = 0
    server.use(
      http.get(`${API}/api/contacts/7`, async () => {
        getCalls += 1
        if (getCalls === 1) await delay(80) // started before the revocation, answers after it
        return HttpResponse.json({ data: { id: 7, name: 'Dana', version: 3 } })
      }),
      http.patch(`${API}/api/contacts/7`, () => HttpResponse.json({ message: 'Not found.', code: 'not_found' }, { status: 404 })),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)

    const olderGet = store.dispatch(contactsApi.endpoints.getContact.initiate(7, { subscribe: false }))
    await store.dispatch(contactsApi.endpoints.updateContact.initiate({ id: 7, status: 'pending', version: 3 }))
    expect(store.getState().contactAccess.revoked[7]).toBeDefined()

    await olderGet
    await store.dispatch(upsertContactIfNewer(7, { id: 7, name: 'Dana', version: 9 } as Contact))
    expect(store.getState().contactAccess.revoked[7]).toBeDefined()

    await store.dispatch(contactsApi.endpoints.getContact.initiate(7, { subscribe: false, forceRefetch: true }))
    expect(store.getState().contactAccess.revoked[7]).toBeUndefined()
  })

  it('successive identity changes: protected screens stay hidden until the LAST identity is verified', async () => {
    const userC = { id: 9, name: 'Omer Katz', email: 'agent4@example.com', role: 'agent' as const }
    let calls = 0
    let releaseSecond: (() => void) | null = null
    server.use(
      http.get(`${API}/api/auth/me`, async () => {
        calls += 1
        if (calls === 1) return HttpResponse.json({ data: teamLeadUser })
        if (calls === 2) {
          await new Promise<void>((resolve) => (releaseSecond = resolve))
          return HttpResponse.json({ data: teamLeadUser }) // B: already outdated when it lands
        }
        return HttpResponse.json({ data: userC }) // C: the final identity
      }),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)
    const seen: string[] = []
    store.subscribe(() => {
      const { status, user } = store.getState().auth
      seen.push(`${status}:${user?.id ?? '-'}`)
    })

    const background = store.dispatch(authApi.endpoints.me.initiate(undefined, { subscribe: false })) // call 1, before any change
    store.dispatch(identityCheckStarted()) // another tab: B
    await background
    await vi.waitFor(() => expect(releaseSecond).not.toBeNull()) // the check's own /auth/me (call 2) is out
    store.dispatch(identityCheckStarted()) // another tab again: C, while B's check is pending
    releaseSecond!()

    await vi.waitFor(() => expect(store.getState().auth.user?.id).toBe(userC.id))
    const afterFirstChange = seen.slice(seen.findIndex((s) => s.startsWith('checking')))
    expect(new Set(afterFirstChange.filter((s) => s.startsWith('authenticated:')))).toEqual(new Set([`authenticated:${userC.id}`]))
  })

  it('a 401 from a request sent before an identity check does not sign the new identity out', async () => {
    let release: (() => void) | null = null
    server.use(
      http.get(`${API}/api/contacts`, async () => {
        await new Promise<void>((resolve) => (release = resolve))
        return HttpResponse.json({ message: 'You are not signed in.', code: 'unauthenticated' }, { status: 401 })
      }),
      http.get(`${API}/api/auth/me`, () => HttpResponse.json({ data: teamLeadUser })),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)

    const list = store.dispatch(contactsApi.endpoints.listContacts.initiate({ sort: 'created_at', direction: 'desc' }, { subscribe: false }))
    await vi.waitFor(() => expect(release).not.toBeNull())
    store.dispatch(identityCheckStarted())
    await vi.waitFor(() => expect(store.getState().auth.user?.id).toBe(teamLeadUser.id))
    release!()
    await list

    expect(store.getState().auth.status).toBe('authenticated')
    expect(store.getState().auth.user?.id).toBe(teamLeadUser.id)
  })

  it('a 419 retry keeps acting for the original user, and its answer is dropped if the identity moved', async () => {
    const seenHeaders: (string | null)[] = []
    let store!: ReturnType<typeof makeStore>
    server.use(
      http.get(`${API}/api/contacts/7`, ({ request }) => {
        seenHeaders.push(request.headers.get('X-Expected-User'))
        if (seenHeaders.length === 1) return HttpResponse.json({ message: 'CSRF token mismatch.', code: 'csrf_mismatch' }, { status: 419 })
        return HttpResponse.json({ data: { id: 7, name: 'Someone else’s view', version: 1 } })
      }),
      http.get(`${API}/sanctum/csrf-cookie`, () => {
        store.dispatch(identityCheckStarted()) // another tab signed in while we refreshed CSRF
        return new HttpResponse(null, { status: 204 })
      }),
      http.get(`${API}/api/auth/me`, () => HttpResponse.json({ data: agentUser })),
    )
    store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)

    const result = await store.dispatch(contactsApi.endpoints.getContact.initiate(7, { subscribe: false }))

    expect(seenHeaders).toEqual([String(agentUser.id)]) // reads say who they are for, too
    expect(result.data).toBeUndefined() // the identity moved during the CSRF refresh: no retry at all
    expect(JSON.stringify(store.getState().api.queries)).not.toContain('Someone else')
  })

  it('a revocation is not undone by a load that was already running when the 404 arrived', async () => {
    let releasePatch: (() => void) | null = null
    let getCalls = 0
    server.use(
      http.patch(`${API}/api/contacts/7`, async () => {
        await new Promise<void>((resolve) => (releasePatch = resolve))
        return HttpResponse.json({ message: 'Not found.', code: 'not_found' }, { status: 404 })
      }),
      http.get(`${API}/api/contacts/7`, async () => {
        getCalls += 1
        if (getCalls === 1) await delay(60) // started AFTER the PATCH, answers after its 404
        return HttpResponse.json({ data: { id: 7, name: 'Dana', version: 3 } })
      }),
      http.get(`${API}/api/contacts`, () =>
        HttpResponse.json({ data: [{ id: 7, name: 'Dana', version: 4 }], meta: { next_cursor: null, per_page: 25 } }),
      ),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)

    const patch = store.dispatch(contactsApi.endpoints.updateContact.initiate({ id: 7, status: 'pending', version: 3 }))
    await vi.waitFor(() => expect(releasePatch).not.toBeNull())
    const runningGet = store.dispatch(contactsApi.endpoints.getContact.initiate(7, { subscribe: false }))
    releasePatch!()
    await patch
    expect(store.getState().contactAccess.revoked[7]).toBeDefined()
    await runningGet
    expect(store.getState().contactAccess.revoked[7]).toBeDefined() // it may predate the change

    // Reassigned back: a list sent after the 404 returns it, so it becomes reachable again.
    await store.dispatch(contactsApi.endpoints.listContacts.initiate({ sort: 'created_at', direction: 'desc' }, { subscribe: false }))
    expect(store.getState().contactAccess.revoked[7]).toBeUndefined()
  })

  it('a sign-out whose answer is dropped still ends in the real session state', async () => {
    let release: (() => void) | null = null
    let signedOut = false
    server.use(
      http.post(`${API}/api/auth/logout`, async () => {
        await new Promise<void>((resolve) => (release = resolve))
        signedOut = true
        return new HttpResponse(null, { status: 204 })
      }),
      http.get(`${API}/api/auth/me`, () =>
        signedOut ? HttpResponse.json({ message: 'You are not signed in.', code: 'unauthenticated' }, { status: 401 }) : HttpResponse.json({ data: agentUser }),
      ),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)

    const logout = store.dispatch(authApi.endpoints.logout.initiate())
    await vi.waitFor(() => expect(release).not.toBeNull())
    store.dispatch(identityCheckStarted()) // another tab, while the sign-out is in flight
    await vi.waitFor(() => expect(store.getState().auth.status).toBe('authenticated')) // still signed in, so far
    release!()
    await logout

    // The sign-out's answer belonged to an older epoch, but it did end the session on the
    // server: the tab asks again instead of staying "signed in".
    await vi.waitFor(() => expect(store.getState().auth.status).toBe('anonymous'))
  })

  it('a failed identity check keeps the user and their unconfirmed drafts until the server answers', async () => {
    let fail = true
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        fail ? HttpResponse.json({ message: 'Server error.', code: 'server_error' }, { status: 500 }) : HttpResponse.json({ data: agentUser }),
      ),
    )
    const store = makeStore({ auth: { user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)
    const id = `${agentUser.id}:7`
    store.dispatch(draftEdited({ id, note: 'committed, answer lost' }))
    store.dispatch(attemptStarted({ id, key: 'key-1', attempt: 'a1' }))
    store.dispatch(attemptUnconfirmed({ id, attempt: 'a1', message: 'lost' }))

    store.dispatch(identityCheckStarted())
    await vi.waitFor(() => expect(store.getState().auth.status).toBe('unavailable'))
    expect(store.getState().auth.user?.id).toBe(agentUser.id) // not "signed out"
    expect(JSON.stringify(store.getState().interactionDrafts)).toContain('key-1') // the key survives

    fail = false
    await store.dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true, subscribe: false }))
    expect(store.getState().auth.status).toBe('authenticated')
    expect(JSON.stringify(store.getState().interactionDrafts)).toContain('key-1')
  })

  it('an /auth/me answer that reaches the store after the epoch moved is ignored (reducer level)', () => {
    const meta = (requestStatus: string) => ({
      arg: { type: 'query', endpointName: 'me', originalArgs: undefined, queryCacheKey: 'me(undefined)' },
      requestId: 'old', requestStatus, startedTimeStamp: 1, seq: 1,
    })
    let state = authReducer({ user: agentUser, status: 'authenticated', epoch: 0, meEpochs: {} }, { type: 'api/executeQuery/pending', meta: meta('pending') })
    state = authReducer(state, identityCheckStarted()) // the boundary is crossed between check and dispatch
    state = authReducer(state, { type: 'api/executeQuery/fulfilled', payload: teamLeadUser, meta: { ...meta('fulfilled'), fulfilledTimeStamp: 2 } })

    expect(state.status).toBe('checking')
    expect(state.user?.id).toBe(agentUser.id)
  })
})
