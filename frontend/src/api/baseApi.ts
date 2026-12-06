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
  prepareHeaders: (headers) => {
    headers.set('Accept', 'application/json')
    const xsrf = readCookie('XSRF-TOKEN')
    if (xsrf) headers.set('X-XSRF-TOKEN', xsrf)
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
/** The session probe and sign-in ask "who am I"; they cannot say who they act for. */
const IDENTITY_FREE = ['/api/auth/me', '/api/auth/login']

/** What a request that outlived its identity returns instead of its answer. */
export const IDENTITY_CHANGED_ERROR: FetchBaseQueryError = {
  status: 'CUSTOM_ERROR',
  error: 'identity_changed',
  data: { code: 'identity_changed', message: 'The signed-in user changed while this was loading. Nothing from it was kept.' },
}

/**
 * The answer to a request whose identity epoch has passed. Sign-in and sign-out change the
 * session on the server even when their answer is dropped, so after one of those the tab
 * asks the server who is signed in now instead of guessing.
 */
function outlived(api: { endpoint: string; dispatch: (action: unknown) => unknown }) {
  if (api.endpoint === 'login' || api.endpoint === 'logout') api.dispatch(identityCheckStarted())
  return { error: IDENTITY_CHANGED_ERROR }
}

const baseQueryWithSession: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extraOptions,
) => {
  // A request belongs to the identity and epoch it started in (authSlice `epoch`). Both
  // are captured ONCE here, so a 419 retry still acts for the original user, and every
  // request (reads too) tells the server who that is: if the shared session cookie now
  // belongs to someone else, the server answers 409 session_user_changed instead of
  // serving or changing another person's data (EnsureExpectedUser).
  const epochNow = () => (api.getState() as { auth?: { epoch: number } }).auth?.epoch ?? 0
  const epoch = epochNow()
  const fetchArgs: FetchArgs = typeof args === 'string' ? { url: args } : args
  const userId = (api.getState() as { auth?: { user: { id: number } | null } }).auth?.user?.id
  const headers = new Headers(fetchArgs.headers as HeadersInit | undefined)
  if (userId !== undefined && !IDENTITY_FREE.some((path) => fetchArgs.url.startsWith(path))) {
    headers.set('X-Expected-User', String(userId))
  }
  const stamped: FetchArgs = { ...fetchArgs, headers }

  let result = await rawBaseQuery(stamped, api, extraOptions)

  if (result.error?.status === 419 && epochNow() === epoch) {
    try {
      await ensureCsrfCookie()
      if (epochNow() !== epoch) return outlived(api)
      result = await rawBaseQuery(stamped, api, extraOptions)
    } catch {
      // Keep the original 419: the UI shows "session expired, refresh" for it.
    }
  }

  // The identity moved while this request was out: its answer (data, a 401, anything) says
  // nothing about the current user, so it must not reach the cache or end a session.
  if (epochNow() !== epoch) return outlived(api)

  const url = fetchArgs.url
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
  tagTypes: ['Contact', 'ContactList', 'ContactStats', 'Interactions', 'Agents', 'Me', 'Companies'],
  // Revalidate what is on screen when the agent comes back to the tab or the network
  // returns, so a page left open does not keep showing stale contacts indefinitely.
  refetchOnFocus: true,
  refetchOnReconnect: true,
  endpoints: () => ({}),
})
