import { createSlice } from '@reduxjs/toolkit'
import type { RootState } from '../../app/store'
import type { User } from '../../api/types'
import { authApi } from './authApi'
import { sessionExpired } from './sessionEvents'

/**
 * Who is signed in. The server is the source of truth (an HttpOnly session cookie);
 * this slice only mirrors the answer so components can read the role synchronously.
 *
 * status:
 *  - 'unknown'        we have not asked the server yet (first paint)
 *  - 'authenticated'  /auth/me or /auth/login returned a user
 *  - 'anonymous'      no session, or it expired
 */
interface AuthState {
  user: User | null
  status: 'unknown' | 'authenticated' | 'anonymous'
}

const initialState: AuthState = { user: null, status: 'unknown' }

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
      .addMatcher(authApi.endpoints.me.matchFulfilled, (state, { payload }) => {
        state.user = payload
        state.status = 'authenticated'
      })
      .addMatcher(authApi.endpoints.me.matchRejected, (state, action) => {
        // A cancelled/condition-skipped request is not an answer from the server.
        if (action.meta.condition) return
        state.user = null
        state.status = 'anonymous'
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
