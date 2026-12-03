import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { RootState } from '../../app/store'
import type { InteractionType } from '../../api/types'

/**
 * Interaction drafts and their submission state, one per (signed-in user, contact).
 *
 * Kept in the store rather than in the form component, so a draft whose save is
 * unconfirmed survives the form unmounting: a failed background refresh of the contact,
 * navigating to another contact and back, a remount of the page. Cleared whenever the
 * signed-in identity changes (sessionListener). Not persisted across a browser reload, on
 * purpose: notes about customers are not written to browser storage.
 *
 * `key` is the idempotency key of the current logical submission. `uncertain` is sticky:
 * once a save attempt might have committed (network error, timeout, 5xx), the draft stays
 * locked to its key until a confirmed answer (201/200) or an explicit discard. A later
 * attempt that fails differently (429, 419, a 4xx before the server reached the key)
 * proves nothing about the first attempt, so it does not unlock the draft.
 */
export interface InteractionDraft {
  type: InteractionType
  note: string
  key: string | null
  uncertain: boolean
  lastError: string | null
}

export type DraftsState = Record<string, InteractionDraft>

export const emptyDraft: InteractionDraft = { type: 'phone', note: '', key: null, uncertain: false, lastError: null }

export const draftId = (userId: number | undefined, contactId: number) => `${userId ?? 'anon'}:${contactId}`

const ensure = (state: DraftsState, id: string) => (state[id] ??= { ...emptyDraft })

const slice = createSlice({
  name: 'interactionDrafts',
  initialState: {} as DraftsState,
  reducers: {
    /** The agent edited the draft. Refused while a previous attempt is unconfirmed. */
    draftEdited(state, { payload }: PayloadAction<{ id: string; type?: InteractionType; note?: string }>) {
      const draft = ensure(state, payload.id)
      if (draft.uncertain) return
      if (payload.type !== undefined) draft.type = payload.type
      if (payload.note !== undefined) draft.note = payload.note
      draft.key = null // an edited draft is a new request
      draft.lastError = null
    },
    attemptStarted(state, { payload }: PayloadAction<{ id: string; key: string }>) {
      ensure(state, payload.id).key ??= payload.key
    },
    /** The outcome of the attempt is unknown: the server may have saved it. */
    attemptUnconfirmed(state, { payload }: PayloadAction<{ id: string; message: string }>) {
      const draft = ensure(state, payload.id)
      draft.uncertain = true
      draft.lastError = payload.message
    },
    /** A definite answer that nothing was saved by THIS attempt (validation, throttling, …). */
    attemptRejected(state, { payload }: PayloadAction<{ id: string; message: string }>) {
      ensure(state, payload.id).lastError = payload.message
      // `uncertain` is deliberately left as it was: see the comment at the top.
    },
    /** Confirmed saved (created, or the original returned for a retry). */
    attemptConfirmed(state, { payload }: PayloadAction<{ id: string }>) {
      delete state[payload.id]
    },
    draftDiscarded(state, { payload }: PayloadAction<{ id: string }>) {
      delete state[payload.id]
    },
    draftsCleared() {
      return {}
    },
  },
})

export const { draftEdited, attemptStarted, attemptUnconfirmed, attemptRejected, attemptConfirmed, draftDiscarded, draftsCleared } =
  slice.actions

export default slice.reducer

export const selectDraft = (state: RootState, id: string): InteractionDraft => state.interactionDrafts[id] ?? emptyDraft
