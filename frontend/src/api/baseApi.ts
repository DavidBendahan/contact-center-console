import { createApi, fetchBaseQuery, type BaseQueryFn, type FetchArgs, type FetchBaseQueryError } from '@reduxjs/toolkit/query/react'
import { identityCheckStarted, sessionExpired } from '../features/auth/sessionEvents'

const API_BASE = import.meta.env.VITE_API_URL ?? ''

function readCookie(name: string): string | null {
  const match = document.cookie.split('; ').find((row) => row.startsWith(`${name}=`))
  return match ? decodeURIComponent(match.split('=').slice(1).join('=')) : null
}

const rawBaseQuery = fetchBaseQuery({
  baseUrl: API_BASE,
  // A request that hangs is treated like a failed one (and shown as "could not be confirmed"
  // for writes) instead of leaving a spinner forever.
  timeout: 15_000,
  // Sanctum SPA authentication: the session lives in an HttpOnly cookie, so no token is
  // ever readable by JavaScript. The XSRF-TOKEN cookie is mirrored into a header.
  credentials: 'include',
  prepareHeaders: (headers, { getState, type }) => {
    headers.set('Accept', 'application/json')
    const xsrf = readCookie('XSRF-TOKEN')
    if (xsrf) headers.set('X-XSRF-TOKEN', xsrf)
    // Every tab shares one session cookie. Writes say which user this tab acts for, so a
    // write sent after another tab signed in as someone else is refused (409) instead of
    // being saved under the other person's name (EnsureExpectedUser on the server).
    const userId = (getState() as { auth?: { user: { id: number } | null } }).auth?.user?.id
    if (type === 'mutation' && userId !== undefined) headers.set('X-Expected-User', String(userId))
    return headers
  },
})

let csrfInFlight: Promise<void> | null = null

export const CSRF_TIMEOUT_MS = 10_000

/**
 * Fetch a fresh CSRF cookie (before login, and after a 419). Concurrent callers share one
 * request, a failed refresh rejects instead of pretending to have worked, and a refresh
 * that hangs is aborted after `timeoutMs` so login and retried requests cannot wait forever.
 */
export function ensureCsrfCookie(timeoutMs: number = CSRF_TIMEOUT_MS): Promise<void> {
  csrfInFlight ??= fetch(`${API_BASE}/sanctum/csrf-cookie`, { credentials: 'include', signal: AbortSignal.timeout(timeoutMs) })
    .then((response) => {
      if (!response.ok) throw new Error(`CSRF refresh failed with ${response.status}`)
    })
    .finally(() => {
      csrfInFlight = null
    })
  return csrfInFlight
}

/**
 * Wraps the base query with two behaviours every endpoint needs:
 *  - a 419 (expired CSRF token) is retried once after refreshing the cookie;
 *  - a 401 on anything except the session probe tells the app the session is gone;
 *  - a 409 "session_user_changed" makes the app ask the server who is signed in now.
 */
const baseQueryWithSession: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extraOptions,
) => {
  let result = await rawBaseQuery(args, api, extraOptions)

  if (result.error?.status === 419) {
    try {
      await ensureCsrfCookie()
      result = await rawBaseQuery(args, api, extraOptions)
    } catch {
      // Keep the original 419: the UI shows "session expired, refresh" for it.
    }
  }

  const url = typeof args === 'string' ? args : args.url
  const errorCode = (result.error?.data as { code?: string } | undefined)?.code
  if (result.error?.status === 409 && errorCode === 'session_user_changed') {
    api.dispatch(identityCheckStarted())
  }
  if (result.error?.status === 401 && !url.endsWith('/auth/me') && !url.endsWith('/auth/login')) {
    api.dispatch(sessionExpired())
  }

  return result
}

export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithSession,
  tagTypes: ['Contact', 'ContactList', 'ContactStats', 'Interactions', 'Agents', 'Me'],
  // Revalidate what is on screen when the agent comes back to the tab or the network
  // returns, so a page left open does not keep showing stale contacts indefinitely.
  refetchOnFocus: true,
  refetchOnReconnect: true,
  endpoints: () => ({}),
})
