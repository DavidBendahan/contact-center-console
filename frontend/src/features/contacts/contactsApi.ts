import { baseApi } from '../../api/baseApi'
import type {
  Contact,
  ContactInput,
  ContactListParams,
  ContactUpdateInput,
  Envelope,
  Paginated,
  StatusCounts,
} from '../../api/types'

/** Drops empty filters so the URL (and the RTK Query cache key) only carries what is set. */
export function toQueryString(params: Partial<ContactListParams>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === false) continue
    query.set(key, value === true ? '1' : String(value))
  }
  const qs = query.toString()
  return qs ? `?${qs}` : ''
}

export const contactsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listContacts: build.query<Paginated<Contact>, ContactListParams>({
      query: (params) => `/api/contacts${toQueryString(params)}`,
      providesTags: (result) => [
        'ContactList',
        ...(result?.data.map((contact) => ({ type: 'Contact' as const, id: contact.id })) ?? []),
      ],
    }),

    contactStats: build.query<StatusCounts, Omit<ContactListParams, 'sort' | 'direction' | 'cursor' | 'status'>>({
      query: (params) => `/api/contacts/stats${toQueryString(params)}`,
      transformResponse: (response: Envelope<StatusCounts>) => response.data,
      providesTags: ['ContactStats'],
    }),

    getContact: build.query<Contact, number>({
      query: (id) => `/api/contacts/${id}`,
      transformResponse: (response: Envelope<Contact>) => response.data,
      providesTags: (_result, _error, id) => [{ type: 'Contact', id }],
    }),

    createContact: build.mutation<Contact, ContactInput>({
      query: (body) => ({ url: '/api/contacts', method: 'POST', body }),
      transformResponse: (response: Envelope<Contact>) => response.data,
      invalidatesTags: ['ContactList', 'ContactStats'],
    }),

    updateContact: build.mutation<Contact, { id: number } & ContactUpdateInput>({
      query: ({ id, ...body }) => ({ url: `/api/contacts/${id}`, method: 'PATCH', body }),
      transformResponse: (response: Envelope<Contact>) => response.data,
      // Write the server's answer straight into the detail cache: the new version number
      // must be what the next save sends, without waiting for a refetch.
      async onQueryStarted({ id }, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled
          dispatch(contactsApi.util.upsertQueryData('getContact', id, data))
        } catch {
          // Errors (including 409 conflicts) are handled by the form that triggered the save.
        }
      },
      invalidatesTags: ['ContactList', 'ContactStats'],
    }),

    archiveContact: build.mutation<void, number>({
      query: (id) => ({ url: `/api/contacts/${id}`, method: 'DELETE' }),
      invalidatesTags: (_result, _error, id) => [{ type: 'Contact', id }, 'ContactList', 'ContactStats'],
    }),

    restoreContact: build.mutation<Contact, number>({
      query: (id) => ({ url: `/api/contacts/${id}/restore`, method: 'POST' }),
      transformResponse: (response: Envelope<Contact>) => response.data,
      invalidatesTags: (_result, _error, id) => [{ type: 'Contact', id }, 'ContactList', 'ContactStats'],
    }),

    assignContact: build.mutation<Contact, { id: number; agent_id: number | null; version: number }>({
      query: ({ id, agent_id, version }) => ({ url: `/api/contacts/${id}/assignment`, method: 'PUT', body: { agent_id, version } }),
      transformResponse: (response: Envelope<Contact>) => response.data,
      async onQueryStarted({ id }, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled
          dispatch(contactsApi.util.upsertQueryData('getContact', id, data))
        } catch {
          // Surfaced by the assignment control.
        }
      },
      // On a 409 the record changed under us: refetch it so the control shows the truth.
      invalidatesTags: (_result, error, { id }) =>
        error && 'status' in error && error.status === 409 ? [{ type: 'Contact', id }] : ['ContactList', 'ContactStats'],
    }),
  }),
})

export const {
  useListContactsQuery,
  useContactStatsQuery,
  useGetContactQuery,
  useCreateContactMutation,
  useUpdateContactMutation,
  useArchiveContactMutation,
  useRestoreContactMutation,
  useAssignContactMutation,
} = contactsApi
