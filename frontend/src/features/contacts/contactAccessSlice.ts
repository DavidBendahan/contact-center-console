import { createSlice, isAnyOf } from '@reduxjs/toolkit'
import { baseApi } from '../../api/baseApi'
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
   * Contact id -> the newest request sequence number (RTK Query's per-store counter) that
   * had been STARTED when the server's 404 arrived. A request started at or before that
   * point may have been authorized before the change, so only a network load started
   * later can bring the contact back.
   */
  revoked: Record<number, number>
  /** The highest request sequence number started so far. */
  latestSeq: number
}

const notFound = (action: { payload?: unknown }) =>
  typeof action.payload === 'object' && action.payload !== null && 'status' in action.payload && action.payload.status === 404

/** Any RTK Query request starting (queries and mutations both carry a sequence number). */
const isRequestStart = (action: unknown): action is { type: string; meta: { seq: number } } =>
  typeof action === 'object' &&
  action !== null &&
  'type' in action &&
  typeof action.type === 'string' &&
  action.type.startsWith(`${baseApi.reducerPath}/execute`) &&
  action.type.endsWith('/pending') &&
  typeof (action as { meta?: { seq?: unknown } }).meta?.seq === 'number'

const revoke = (state: ContactAccessState, id: number) => {
  state.revoked[id] = state.latestSeq
}

/** A load started after the revocation, answered by the server: a fresh authorization. */
const restoreIfNewer = (state: ContactAccessState, id: number, seq: number) => {
  const since = state.revoked[id]
  if (since !== undefined && seq > since) delete state.revoked[id]
}

const slice = createSlice({
  name: 'contactAccess',
  initialState: { revoked: {}, latestSeq: 0 } as ContactAccessState,
  reducers: {
    contactAccessCleared(state) {
      state.revoked = {}
    },
  },
  extraReducers: (builder) => {
    builder
      .addMatcher(contactsApi.endpoints.getContact.matchFulfilled, (state, action) => {
        restoreIfNewer(state, action.meta.arg.originalArgs, action.meta.seq)
      })
      // A list answered after the revocation that contains the contact again (it was
      // reassigned back) restores it too; otherwise it could never be opened again.
      .addMatcher(contactsApi.endpoints.listContacts.matchFulfilled, (state, action) => {
        for (const contact of action.payload.data) restoreIfNewer(state, contact.id, action.meta.seq)
      })
      .addMatcher(
        isAnyOf(
          contactsApi.endpoints.getContact.matchRejected,
          contactsApi.endpoints.archiveContact.matchRejected,
          contactsApi.endpoints.restoreContact.matchRejected,
        ),
        (state, action) => {
          if (notFound(action)) revoke(state, action.meta.arg.originalArgs)
        },
      )
      .addMatcher(
        isAnyOf(contactsApi.endpoints.updateContact.matchRejected, contactsApi.endpoints.assignContact.matchRejected),
        (state, action) => {
          if (notFound(action)) revoke(state, action.meta.arg.originalArgs.id)
        },
      )
      .addMatcher(
        isAnyOf(interactionsApi.endpoints.createInteraction.matchRejected, interactionsApi.endpoints.listInteractions.matchRejected),
        (state, action) => {
          if (notFound(action)) revoke(state, action.meta.arg.originalArgs.contactId)
        },
      )
      // Last, so a 404 handled above uses the counter as it was when that answer arrived.
      .addMatcher(isRequestStart, (state, action) => {
        state.latestSeq = Math.max(state.latestSeq, action.meta.seq)
      })
  },
})

export const { contactAccessCleared } = slice.actions
export default slice.reducer

export const selectAccessRevoked = (state: RootState, contactId: number) => state.contactAccess.revoked[contactId] !== undefined
export const selectRevokedIds = (state: RootState) => state.contactAccess.revoked
