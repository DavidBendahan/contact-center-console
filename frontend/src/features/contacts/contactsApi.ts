import { baseApi } from '../../api/baseApi'
import { lostAccess } from '../../api/errors'
import type { AppDispatch, RootState } from '../../app/store'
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

/** A 409's body carries the record as it is now. */
function conflictCurrent(error: unknown): Contact | null {
  if (typeof error !== 'object' || error === null || !('error' in error)) return null
  const inner = (error as { error: { status?: unknown; data?: { current?: Contact } } }).error
  return inner?.status === 409 && inner.data?.current ? inner.data.current : null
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

    contactStats: build.query<StatusCounts, Pick<ContactListParams, 'agent_id' | 'archived'>>({
      query: (params) => `/api/contacts/stats${toQueryString(params)}`,
      transformResponse: (response: Envelope<StatusCounts>) => response.data,
      providesTags: ['ContactStats'],
    }),

    /** Company names already in use (within the user's scope), for the company picker. */
    companySuggestions: build.query<string[], string>({
      query: (search) => `/api/companies${search ? `?search=${encodeURIComponent(search)}` : ''}`,
      transformResponse: (response: Envelope<string[]>) => response.data,
      providesTags: ['Companies'],
      keepUnusedDataFor: 60,
    }),

    getContact: build.query<Contact, number>({
      query: (id) => `/api/contacts/${id}`,
      transformResponse: (response: Envelope<Contact>) => response.data,
      providesTags: (_result, _error, id) => [{ type: 'Contact', id }],
    }),

    createContact: build.mutation<Contact, ContactInput>({
      query: (body) => ({ url: '/api/contacts', method: 'POST', body }),
      transformResponse: (response: Envelope<Contact>) => response.data,
      invalidatesTags: ['ContactList', 'ContactStats', 'Companies'],
    }),

    updateContact: build.mutation<Contact, { id: number } & ContactUpdateInput>({
      query: ({ id, ...body }) => ({ url: `/api/contacts/${id}`, method: 'PATCH', body }),
      transformResponse: (response: Envelope<Contact>) => response.data,
      // Write the server's answer straight into the detail cache: the new version number
      // must be what the next save sends, without waiting for a refetch. On a 409 the body
      // carries the record as it is now, so the cache learns it too ("Use theirs" then
      // shows the same record the page shows).
      async onQueryStarted({ id }, { dispatch, getState, queryFulfilled }) {
        const epoch = (getState() as RootState).auth.epoch // the identity this mutation was started for
        try {
          const { data } = await queryFulfilled
          dispatch(upsertContactIfNewer(id, data, epoch))
        } catch (e) {
          const current = conflictCurrent(e)
          if (current) dispatch(upsertContactIfNewer(id, current, epoch))
        }
      },
      // Access lost (reassigned, archived): drop the cached record and history, so the page
      // stops showing what the server just refused to let this user change.
      invalidatesTags: (_result, error, { id }) =>
        lostAccess(error) ? [{ type: 'Contact', id }, { type: 'Interactions', id }, 'ContactList', 'ContactStats'] : ['ContactList', 'ContactStats', 'Companies'],
    }),

    archiveContact: build.mutation<void, number>({
      query: (id) => ({ url: `/api/contacts/${id}`, method: 'DELETE' }),
      invalidatesTags: (_result, _error, id) => [{ type: 'Contact', id }, { type: 'Interactions', id }, 'ContactList', 'ContactStats'],
    }),

    restoreContact: build.mutation<Contact, number>({
      query: (id) => ({ url: `/api/contacts/${id}/restore`, method: 'POST' }),
      transformResponse: (response: Envelope<Contact>) => response.data,
      invalidatesTags: (_result, _error, id) => [{ type: 'Contact', id }, { type: 'Interactions', id }, 'ContactList', 'ContactStats'],
    }),

    assignContact: build.mutation<Contact, { id: number; agent_id: number | null; version: number }>({
      query: ({ id, agent_id, version }) => ({ url: `/api/contacts/${id}/assignment`, method: 'PUT', body: { agent_id, version } }),
      transformResponse: (response: Envelope<Contact>) => response.data,
      async onQueryStarted({ id }, { dispatch, getState, queryFulfilled }) {
        const epoch = (getState() as RootState).auth.epoch // the identity this mutation was started for
        try {
          const { data } = await queryFulfilled
          dispatch(upsertContactIfNewer(id, data, epoch))
        } catch (e) {
          const current = conflictCurrent(e)
          if (current) dispatch(upsertContactIfNewer(id, current, epoch))
        }
      },
      invalidatesTags: (_result, error, { id }) =>
        lostAccess(error) ? [{ type: 'Contact', id }, { type: 'Interactions', id }, 'ContactList', 'ContactStats'] : ['ContactList', 'ContactStats'],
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
  useCompanySuggestionsQuery,
} = contactsApi

/**
 * Put a contact into the detail cache unless the cache already holds a newer version.
 * Two mutations (an edit and a reassignment) can answer out of order; without this check
 * the older answer, arriving last, would overwrite the newer record.
 *
 * It is a plain cache write (upsertQueryEntries), not a simulated request, so it can never
 * count as the server re-authorizing a revoked contact. It is skipped when the contact is
 * revoked, or when the identity epoch moved since the mutation started (`epoch`).
 */
export function upsertContactIfNewer(id: number, contact: Contact, epoch?: number) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    if (epoch !== undefined && epoch !== getState().auth.epoch) return
    if (getState().contactAccess.revoked[id] !== undefined) return
    const cached = contactsApi.endpoints.getContact.select(id)(getState()).data
    if (cached && cached.version > contact.version) return
    dispatch(contactsApi.util.upsertQueryEntries([{ endpointName: 'getContact', arg: id, value: contact }]))
  }
}
