import { baseApi, ensureCsrfCookie, IDENTITY_CHANGED_ERROR } from '../../api/baseApi'
import type { Envelope, User } from '../../api/types'

export const authApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    me: build.query<User, void>({
      query: () => '/api/auth/me',
      transformResponse: (response: Envelope<User>) => response.data,
      providesTags: ['Me'],
    }),
    login: build.mutation<User, { email: string; password: string }>({
      // Sanctum needs the CSRF cookie before the first state-changing request.
      queryFn: async (credentials, api, _extra, baseQuery) => {
        const epoch = (api.getState() as { auth: { epoch: number } }).auth.epoch
        try {
          await ensureCsrfCookie()
        } catch {
          return { error: { status: 'FETCH_ERROR', error: 'Could not reach the server to start a session.' } }
        }
        // Another tab changed the session while the CSRF cookie was fetched: do not sign in on
        // top of it; the identity check (started by that change) shows who is signed in.
        if ((api.getState() as { auth: { epoch: number } }).auth.epoch !== epoch) return { error: IDENTITY_CHANGED_ERROR }
        const result = await baseQuery({ url: '/api/auth/login', method: 'POST', body: credentials })
        if (result.error) return { error: result.error }
        return { data: (result.data as Envelope<User>).data }
      },
    }),
    logout: build.mutation<void, void>({
      query: () => ({ url: '/api/auth/logout', method: 'POST' }),
    }),
  }),
})

export const { useMeQuery, useLoginMutation, useLogoutMutation } = authApi
