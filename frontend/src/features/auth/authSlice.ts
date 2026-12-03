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
  /**
   * The identity epoch: moves at every identity boundary (sign-in, sign-out, expiry, an
   * identity check, a confirmed change of user or role), in the SAME reducer step as the
   * change itself. A request belongs to the epoch it started in: baseApi stamps it, drops
   * its answer if the epoch moved, and an /auth/me answer is accepted below only if it
   * belongs to the current epoch.
   */
  epoch: number
  /** /auth/me request id -> the epoch it started in. */
  meEpochs: Record<string, number>
}

const initialState: AuthState = { user: null, status: 'unknown', epoch: 0, meEpochs: {} }

const identityOf = (user: User | null) => (user ? `${user.id}:${user.role}` : null)

/** True when this /auth/me answer started in an earlier epoch: it says nothing about now. */
const outdated = (state: AuthState, requestId: string) => {
  const started = state.meEpochs[requestId]
  delete state.meEpochs[requestId]
  return started !== undefined && started !== state.epoch
}

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(sessionExpired, (state) => {
        state.user = null
        state.status = 'anonymous'
        state.epoch += 1
      })
      .addCase(identityCheckStarted, (state) => {
        if (state.status === 'authenticated') state.status = 'checking'
        state.epoch += 1
      })
      .addMatcher(authApi.endpoints.me.matchPending, (state, { meta }) => {
        state.meEpochs[meta.requestId] = state.epoch
        if (state.status === 'unavailable') state.status = 'unknown'
      })
      .addMatcher(authApi.endpoints.me.matchFulfilled, (state, { payload, meta }) => {
        if (outdated(state, meta.requestId)) return
        if (identityOf(state.user) !== identityOf(payload)) state.epoch += 1
        state.user = payload
        state.status = 'authenticated'
      })
      .addMatcher(authApi.endpoints.me.matchRejected, (state, action) => {
        // A cancelled, aborted or condition-skipped request is not an answer from the server,
        // and neither is one from an earlier epoch.
        if (outdated(state, action.meta.requestId) || action.meta.condition || action.meta.aborted) return
        if (action.payload?.status === 401) {
          if (state.user !== null) state.epoch += 1
          state.user = null
          state.status = 'anonymous'
        } else if (state.status !== 'authenticated') {
          // No answer (network or server error). A first check shows "could not check your
          // session". During an identity check the screens stay hidden, but the previous
          // user is KEPT: nothing confirmed a change, so their unconfirmed drafts (and the
          // idempotency keys that protect them) must survive until the server says who it is.
          state.status = 'unavailable'
        }
        // A failed focus or reconnect revalidation keeps the current session.
      })
      .addMatcher(authApi.endpoints.login.matchFulfilled, (state, { payload }) => {
        state.user = payload
        state.status = 'authenticated'
        state.epoch += 1
      })
      .addMatcher(authApi.endpoints.logout.matchFulfilled, (state) => {
        state.user = null
        state.status = 'anonymous'
        state.epoch += 1
      })
  },
})

export default authSlice.reducer

export const selectCurrentUser = (state: RootState) => state.auth.user
export const selectAuthStatus = (state: RootState) => state.auth.status
export const selectIdentityEpoch = (state: RootState) => state.auth.epoch
export const selectIsTeamLead = (state: RootState) => state.auth.user?.role === 'team_lead'
