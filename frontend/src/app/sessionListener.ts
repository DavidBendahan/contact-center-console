import { createListenerMiddleware, isAnyOf } from '@reduxjs/toolkit'
import { baseApi } from '../api/baseApi'
import { authApi } from '../features/auth/authApi'
import { sessionExpired } from '../features/auth/sessionEvents'
import { filtersRefreshed, filtersReset } from '../features/contacts/contactFiltersSlice'
import { interactionsApi } from '../features/interactions/interactionsApi'

/**
 * Whenever the signed-in identity changes (session expired, logout, a new login), drop
 * every cached API response and the list filters. Otherwise the next person to sign in
 * at the same desk could briefly see the previous agent's contacts while fresh data loads.
 */
export const sessionListener = createListenerMiddleware()

sessionListener.startListening({
  matcher: isAnyOf(sessionExpired, authApi.endpoints.logout.matchFulfilled, authApi.endpoints.login.matchFulfilled),
  effect: (_action, api) => {
    api.dispatch(baseApi.util.resetApiState())
    api.dispatch(filtersReset())
  },
})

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
