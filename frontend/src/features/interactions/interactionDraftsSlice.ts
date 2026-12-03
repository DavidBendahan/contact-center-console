import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { RootState } from '../../app/store'
import type { InteractionType } from '../../api/types'

/**
 * Interaction drafts and their submission state, one per (signed-in user, contact).
 *
 * Kept in the store rather than in the form component, so a draft survives the form
 * unmounting: a failed background refresh of the contact, navigating to another contact
 * and back, a remount of the page, even while its save is still in flight. Cleared whenever
 * the signed-in identity changes (sessionListener). Not persisted across a browser reload,
 * on purpose: notes about customers are not written to browser storage.
 *
 * - `key` is the idempotency key of the current logical submission.
 * - `submitting` is the id of the attempt in flight, or null. While set, the draft cannot
 *   be edited, whichever component instance is showing it.
 * - `uncertain` is sticky: once an attempt might have committed (network error, timeout,
 *   5xx), the draft stays locked to its key until a confirmed answer (201/200) or an
 *   explicit discard. A later attempt that fails differently (429, 419) proves nothing
 *   about the first one, so it does not unlock the draft.
 *
 * Completion actions carry the attempt id and only apply to the draft whose `submitting`
 * still matches. A late answer for a draft that was discarded, or cleared by a logout,
 * finds nothing to update and is ignored: it never recreates or overwrites a draft.
 */
export interface InteractionDraft {
  type: InteractionType
  note: string
  key: string | null
  submitting: string | null
  uncertain: boolean
  lastError: string | null
}

export type DraftsState = Record<string, InteractionDraft>

export const emptyDraft: InteractionDraft = { type: 'phone', note: '', key: null, submitting: null, uncertain: false, lastError: null }

export const draftId = (userId: number | undefined, contactId: number) => `${userId ?? 'anon'}:${contactId}`

interface Completion {
  id: string
  attempt: string
}

/** The draft this completion belongs to, if it is still the attempt in flight. */
const current = (state: DraftsState, { id, attempt }: Completion) => {
  const draft = state[id]
  return draft && draft.submitting === attempt ? draft : undefined
}

const slice = createSlice({
  name: 'interactionDrafts',
  initialState: {} as DraftsState,
  reducers: {
    /** The agent edited the draft. Refused while an attempt is in flight or unconfirmed. */
    draftEdited(state, { payload }: PayloadAction<{ id: string; type?: InteractionType; note?: string }>) {
      const draft = (state[payload.id] ??= { ...emptyDraft })
      if (draft.uncertain || draft.submitting) return
      if (payload.type !== undefined) draft.type = payload.type
      if (payload.note !== undefined) draft.note = payload.note
      draft.key = null // an edited draft is a new request
      draft.lastError = null
    },
    attemptStarted(state, { payload }: PayloadAction<Completion & { key: string }>) {
      const draft = state[payload.id]
      if (!draft || draft.submitting) return
      draft.key ??= payload.key
      draft.submitting = payload.attempt
    },
    /** The outcome of the attempt is unknown: the server may have saved it. */
    attemptUnconfirmed(state, { payload }: PayloadAction<Completion & { message: string }>) {
      const draft = current(state, payload)
      if (!draft) return
      draft.submitting = null
      draft.uncertain = true
      draft.lastError = payload.message
    },
    /** A definite answer that nothing was saved by THIS attempt (validation, throttling, …). */
    attemptRejected(state, { payload }: PayloadAction<Completion & { message: string }>) {
      const draft = current(state, payload)
      if (!draft) return
      draft.submitting = null
      draft.lastError = payload.message
      // `uncertain` is deliberately left as it was: see the comment at the top.
    },
    /** Confirmed saved (created, or the original returned for a retry). */
    attemptConfirmed(state, { payload }: PayloadAction<Completion>) {
      if (current(state, payload)) delete state[payload.id]
    },
    draftDiscarded(state, { payload }: PayloadAction<{ id: string }>) {
      if (!state[payload.id]?.submitting) delete state[payload.id]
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
