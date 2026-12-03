import { createApi, fetchBaseQuery, type BaseQueryFn, type FetchArgs, type FetchBaseQueryError } from '@reduxjs/toolkit/query/react'
import { sessionExpired } from '../features/auth/sessionEvents'

const API_BASE = import.meta.env.VITE_API_URL ?? ''

function readCookie(name: string): string | null {
  const match = document.cookie.split('; ').find((row) => row.startsWith(`${name}=`))
  return match ? decodeURIComponent(match.split('=').slice(1).join('=')) : null
}

const rawBaseQuery = fetchBaseQuery({
  baseUrl: API_BASE,
  // Sanctum SPA authentication: the session lives in an HttpOnly cookie, so no token is
  // ever readable by JavaScript. The XSRF-TOKEN cookie is mirrored into a header.
  credentials: 'include',
  prepareHeaders: (headers) => {
    headers.set('Accept', 'application/json')
    const xsrf = readCookie('XSRF-TOKEN')
    if (xsrf) headers.set('X-XSRF-TOKEN', xsrf)
    return headers
  },
})

/** Fetch a fresh CSRF cookie. Needed before login, and after a 419. */
export async function ensureCsrfCookie(): Promise<void> {
  await fetch(`${API_BASE}/sanctum/csrf-cookie`, { credentials: 'include' })
}

/**
 * Wraps the base query with two behaviours every endpoint needs:
 *  - a 419 (expired CSRF token) is retried once after refreshing the cookie;
 *  - a 401 on anything except the session probe tells the app the session is gone.
 */
const baseQueryWithSession: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extraOptions,
) => {
  let result = await rawBaseQuery(args, api, extraOptions)

  if (result.error?.status === 419) {
    await ensureCsrfCookie()
    result = await rawBaseQuery(args, api, extraOptions)
  }

  const url = typeof args === 'string' ? args : args.url
  if (result.error?.status === 401 && !url.endsWith('/auth/me') && !url.endsWith('/auth/login')) {
    api.dispatch(sessionExpired())
  }

  return result
}

export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithSession,
  tagTypes: ['Contact', 'ContactList', 'ContactStats', 'Interactions', 'Agents', 'Me'],
  endpoints: () => ({}),
})
