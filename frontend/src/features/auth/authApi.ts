import { baseApi, ensureCsrfCookie } from '../../api/baseApi'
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
      queryFn: async (credentials, _api, _extra, baseQuery) => {
        await ensureCsrfCookie()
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
