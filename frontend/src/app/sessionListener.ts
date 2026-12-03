import { createListenerMiddleware, isAnyOf } from '@reduxjs/toolkit'
import { baseApi } from '../api/baseApi'
import { authApi } from '../features/auth/authApi'
import { identityCheckStarted, sessionExpired } from '../features/auth/sessionEvents'
import { contactAccessCleared } from '../features/contacts/contactAccessSlice'
import { filtersRefreshed, filtersReset } from '../features/contacts/contactFiltersSlice'
import { draftsCleared } from '../features/interactions/interactionDraftsSlice'
import { interactionsApi } from '../features/interactions/interactionsApi'
import { advanceIdentityEpoch } from './identityEpoch'
import type { RootState } from './store'

/**
 * Whenever the signed-in identity changes, drop every cached API response, the list
 * filters and any interaction drafts. Otherwise the next person at the same desk (or the
 * same person after switching accounts in another tab) could see the previous identity's
 * contacts while fresh data loads, or submit a draft under the wrong name.
 *
 * "Identity changed" (user id or role) is detected from the auth state itself, not from a list of actions,
 * so every path is covered: session expiry (401), logout, login as someone else, and an
 * /auth/me revalidation (on tab focus, or a message from another tab: identitySync.ts)
 * that answers with a different user or with "signed out".
 *
 * resetApiState also aborts requests still in flight, so a late response for the old
 * identity cannot repopulate the cache.
 */
export const sessionListener = createListenerMiddleware()

/** Who, and with which role: a team lead demoted to agent keeps the id but must lose the data. */
const identity = (state: unknown) => {
  const user = (state as RootState).auth.user
  return user ? `${user.id}:${user.role}` : null
}

sessionListener.startListening({
  predicate: (_action, current, previous) => {
    const before = identity(previous)
    return before !== null && before !== identity(current)
  },
  effect: (_action, api) => {
    advanceIdentityEpoch()
    api.dispatch(baseApi.util.resetApiState())
    api.dispatch(filtersReset())
    api.dispatch(draftsCleared())
    api.dispatch(contactAccessCleared())
  },
})

/**
 * Something says the session may belong to someone else now (another tab logged in or out,
 * or the server refused a write for the user this tab acts for). Ask /auth/me with a NEW
 * request. RTK Query joins a request that is already running, even with forceRefetch, and
 * that request was sent before the change, so wait for it first; baseApi discards its
 * answer because the identity epoch has moved.
 */
export const identityCheckListener = createListenerMiddleware()

identityCheckListener.startListening({
  actionCreator: identityCheckStarted,
  effect: async (_action, api) => {
    const running = api.dispatch(authApi.util.getRunningQueryThunk('me', undefined))
    if (running) await running
    await api.dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true, subscribe: false }))
  },
})

/**
 * Every identity boundary moves the epoch, synchronously, before any response that is
 * still in flight can be processed (app/identityEpoch.ts).
 */
export const epochListener = createListenerMiddleware()

epochListener.startListening({
  matcher: isAnyOf(identityCheckStarted, sessionExpired, authApi.endpoints.login.matchFulfilled, authApi.endpoints.logout.matchFulfilled),
  effect: () => {
    advanceIdentityEpoch()
  },
})

/** Tell other tabs of this app that the identity changed, so they revalidate theirs. */
export const broadcastListener = createListenerMiddleware()

broadcastListener.startListening({
  matcher: isAnyOf(authApi.endpoints.login.matchFulfilled, authApi.endpoints.logout.matchFulfilled, sessionExpired),
  effect: () => {
    announceIdentityChange()
  },
})

export const IDENTITY_CHANNEL = 'contact-center-identity'

function announceIdentityChange() {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(IDENTITY_CHANNEL)
  channel.postMessage('identity-changed')
  channel.close()
}

/**
 * Logging an interaction moves that contact to the top of the default sort, so cursors
 * held for later pages no longer describe the list. Return the list to its first page.
 */
export const orderingListener = createListenerMiddleware()

orderingListener.startListening({
  matcher: interactionsApi.endpoints.createInteraction.matchFulfilled,
  effect: (_action, api) => {
    api.dispatch(filtersRefreshed())
  },
})
