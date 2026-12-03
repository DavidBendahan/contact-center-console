import { createSlice } from '@reduxjs/toolkit'
import type { RootState } from '../../app/store'
import type { User } from '../../api/types'
import { authApi } from './authApi'
import { identityCheckStarted, sessionExpired } from './sessionEvents'

/**
 * Who is signed in. The server is the source of truth (an HttpOnly session cookie);
 * this slice only mirrors the answer so components can read the role synchronously.
 *
 * status:
 *  - 'unknown'        we have not asked the server yet (first paint)
 *  - 'authenticated'  /auth/me or /auth/login returned a user
 *  - 'anonymous'      the server said there is no session (401), or it expired
 *  - 'unavailable'    we could not get an answer (network or server error): NOT the same
 *                     as signed out, so the app offers a retry instead of a login form
 *  - 'checking'       another tab logged in or out; protected screens are hidden until
 *                     /auth/me says who owns the shared session cookie now
 */
interface AuthState {
  user: User | null
  status: 'unknown' | 'authenticated' | 'anonymous' | 'unavailable' | 'checking'
}

const initialState: AuthState = { user: null, status: 'unknown' }

/**
 * An /auth/me request that outlived an identity boundary: baseApi replaced its answer with
 * this error (app/identityEpoch.ts). It says nothing about who is signed in now; the
 * identity check sends a fresh request.
 */
const outlivedItsIdentity = (payload: unknown) =>
  typeof payload === 'object' && payload !== null && 'error' in payload && payload.error === 'identity_changed'

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(sessionExpired, (state) => {
        state.user = null
        state.status = 'anonymous'
      })
      .addCase(identityCheckStarted, (state) => {
        if (state.status === 'authenticated') state.status = 'checking'
      })
      .addMatcher(authApi.endpoints.me.matchFulfilled, (state, { payload }) => {
        state.user = payload
        state.status = 'authenticated'
      })
      .addMatcher(authApi.endpoints.me.matchPending, (state) => {
        if (state.status === 'unavailable') state.status = 'unknown'
      })
      .addMatcher(authApi.endpoints.me.matchRejected, (state, action) => {
        // A cancelled, aborted or condition-skipped request is not an answer from the server,
        // and neither is one that outlived an identity boundary.
        if (action.meta.condition || action.meta.aborted || outlivedItsIdentity(action.payload)) return
        if (action.payload?.status === 401) {
          state.user = null
          state.status = 'anonymous'
        } else if (state.status !== 'authenticated') {
          // A background revalidation (focus, another tab) that fails for network reasons
          // keeps the current session; only a first check that fails shows "unavailable".
          state.user = null
          state.status = 'unavailable'
        }
      })
      .addMatcher(authApi.endpoints.login.matchFulfilled, (state, { payload }) => {
        state.user = payload
        state.status = 'authenticated'
      })
      .addMatcher(authApi.endpoints.logout.matchFulfilled, (state) => {
        state.user = null
        state.status = 'anonymous'
      })
  },
})

export default authSlice.reducer

export const selectCurrentUser = (state: RootState) => state.auth.user
export const selectAuthStatus = (state: RootState) => state.auth.status
export const selectIsTeamLead = (state: RootState) => state.auth.user?.role === 'team_lead'
