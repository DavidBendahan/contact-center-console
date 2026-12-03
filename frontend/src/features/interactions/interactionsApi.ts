import type { FetchBaseQueryMeta } from '@reduxjs/toolkit/query'
import { baseApi } from '../../api/baseApi'
import { lostAccess } from '../../api/errors'
import type { Envelope, Interaction, InteractionInput, Paginated } from '../../api/types'

export interface CreateInteractionArgs extends InteractionInput {
  contactId: number
  /**
   * One key per logical submission. Retrying the same submission (double click, a
   * network retry, the user pressing "try again" after a timeout) reuses the key, so
   * the server returns the interaction it already created instead of a duplicate.
   */
  idempotencyKey: string
}

export const interactionsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listInteractions: build.query<Paginated<Interaction>, { contactId: number; cursor?: string | null }>({
      query: ({ contactId, cursor }) =>
        `/api/contacts/${contactId}/interactions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
      providesTags: (_result, _error, { contactId }) => [{ type: 'Interactions', id: contactId }],
    }),

    /** `replayed` is true when the server answered a retry with the interaction it already had. */
    createInteraction: build.mutation<Interaction & { replayed: boolean }, CreateInteractionArgs>({
      query: ({ contactId, idempotencyKey, ...body }) => ({
        url: `/api/contacts/${contactId}/interactions`,
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
      transformResponse: (response: Envelope<Interaction>, meta: FetchBaseQueryMeta | undefined) => ({
        ...response.data,
        replayed: meta?.response?.status === 200,
      }),
      // Success: the timeline, the contact (last interaction) and the list order changed.
      // Access lost (403/404): the same tags, so the page drops what it can no longer show.
      // Any other failure changed nothing.
      invalidatesTags: (_result, error, { contactId }) =>
        !error || lostAccess(error) ? [{ type: 'Interactions', id: contactId }, { type: 'Contact', id: contactId }, 'ContactList'] : [],
    }),
  }),
})

export const { useListInteractionsQuery, useCreateInteractionMutation } = interactionsApi
