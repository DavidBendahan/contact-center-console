import { createSlice, isAnyOf } from '@reduxjs/toolkit'
import type { RootState } from '../../app/store'
import { interactionsApi } from '../interactions/interactionsApi'
import { contactsApi } from './contactsApi'

/**
 * Contacts the server has explicitly said this user can no longer see (a 404 from any
 * request about that contact: a reassignment or archive happened since the page loaded).
 *
 * The page hides such a contact, its history and its draft form at once, instead of relying
 * on a refetch: a refetch that fails for unrelated reasons (a 500, a timeout) would
 * otherwise leave the old record on screen. Visibility comes back only after a fresh,
 * successful load of the contact, i.e. a new authorization check by the server.
 *
 * Only 404 counts. A 403 is "you may see this contact but not do that" (an agent trying a
 * team-lead action, an edit on an archived contact): no reason to hide anything.
 * Cleared on any identity change (sessionListener).
 */
interface ContactAccessState {
  /**
   * Contact id -> sequence number (RTK Query's per-store request counter) of the request
   * whose 404 revoked it. Only a GET of that contact SENT AFTER that request can restore
   * it: an older GET still in flight describes the time before the revocation.
   */
  revoked: Record<number, number>
}

const notFound = (action: { payload?: unknown }) =>
  typeof action.payload === 'object' && action.payload !== null && 'status' in action.payload && action.payload.status === 404

const revoke = (state: ContactAccessState, id: number, seq: number | undefined) => {
  state.revoked[id] = Math.max(state.revoked[id] ?? 0, seq ?? 0)
}

const slice = createSlice({
  name: 'contactAccess',
  initialState: { revoked: {} } as ContactAccessState,
  reducers: {
    contactAccessCleared() {
      return { revoked: {} }
    },
  },
  extraReducers: (builder) => {
    builder
      .addMatcher(contactsApi.endpoints.getContact.matchFulfilled, (state, action) => {
        const id = action.meta.arg.originalArgs
        const since = state.revoked[id]
        if (since !== undefined && action.meta.seq > since) delete state.revoked[id]
      })
      .addMatcher(
        isAnyOf(
          contactsApi.endpoints.getContact.matchRejected,
          contactsApi.endpoints.archiveContact.matchRejected,
          contactsApi.endpoints.restoreContact.matchRejected,
        ),
        (state, action) => {
          if (notFound(action)) revoke(state, action.meta.arg.originalArgs, action.meta.seq)
        },
      )
      .addMatcher(
        isAnyOf(contactsApi.endpoints.updateContact.matchRejected, contactsApi.endpoints.assignContact.matchRejected),
        (state, action) => {
          if (notFound(action)) revoke(state, action.meta.arg.originalArgs.id, action.meta.seq)
        },
      )
      .addMatcher(
        isAnyOf(interactionsApi.endpoints.createInteraction.matchRejected, interactionsApi.endpoints.listInteractions.matchRejected),
        (state, action) => {
          if (notFound(action)) revoke(state, action.meta.arg.originalArgs.contactId, action.meta.seq)
        },
      )
  },
})

export const { contactAccessCleared } = slice.actions
export default slice.reducer

export const selectAccessRevoked = (state: RootState, contactId: number) => state.contactAccess.revoked[contactId] !== undefined
export const selectRevokedIds = (state: RootState) => state.contactAccess.revoked
