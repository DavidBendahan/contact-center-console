import { createSlice, isAnyOf, type PayloadAction } from '@reduxjs/toolkit'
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
  revoked: number[]
}

const notFound = (action: { payload?: unknown }) =>
  typeof action.payload === 'object' && action.payload !== null && 'status' in action.payload && action.payload.status === 404

const slice = createSlice({
  name: 'contactAccess',
  initialState: { revoked: [] } as ContactAccessState,
  reducers: {
    contactAccessLost(state, { payload }: PayloadAction<number>) {
      if (!state.revoked.includes(payload)) state.revoked.push(payload)
    },
    contactAccessCleared() {
      return { revoked: [] }
    },
  },
  extraReducers: (builder) => {
    builder
      .addMatcher(contactsApi.endpoints.getContact.matchFulfilled, (state, action) => {
        state.revoked = state.revoked.filter((id) => id !== action.meta.arg.originalArgs)
      })
      .addMatcher(
        isAnyOf(
          contactsApi.endpoints.getContact.matchRejected,
          contactsApi.endpoints.archiveContact.matchRejected,
          contactsApi.endpoints.restoreContact.matchRejected,
        ),
        (state, action) => {
          const id = action.meta.arg.originalArgs
          if (notFound(action) && !state.revoked.includes(id)) state.revoked.push(id)
        },
      )
      .addMatcher(
        isAnyOf(contactsApi.endpoints.updateContact.matchRejected, contactsApi.endpoints.assignContact.matchRejected),
        (state, action) => {
          const id = action.meta.arg.originalArgs.id
          if (notFound(action) && !state.revoked.includes(id)) state.revoked.push(id)
        },
      )
      .addMatcher(
        isAnyOf(interactionsApi.endpoints.createInteraction.matchRejected, interactionsApi.endpoints.listInteractions.matchRejected),
        (state, action) => {
          const id = action.meta.arg.originalArgs.contactId
          if (notFound(action) && !state.revoked.includes(id)) state.revoked.push(id)
        },
      )
  },
})

export const { contactAccessLost, contactAccessCleared } = slice.actions
export default slice.reducer

export const selectAccessRevoked = (state: RootState, contactId: number) => state.contactAccess.revoked.includes(contactId)
