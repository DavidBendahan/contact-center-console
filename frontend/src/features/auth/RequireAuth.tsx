import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAppSelector } from '../../app/hooks'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Spinner } from '../../components/Spinner'
import { toAppError } from '../../api/errors'
import { useMeQuery } from './authApi'
import { selectAuthStatus } from './authSlice'

/**
 * Asks the server who is signed in (the session cookie is HttpOnly, so the client cannot
 * know on its own), then gates the app on the answer.
 *
 * The /auth/me subscription stays active while signed in, so it is revalidated on window
 * focus and reconnect: if the shared session cookie now belongs to someone else (another
 * tab switched accounts) or to no one, sessionListener clears the old identity's data.
 *
 * This is a UX guard only. Every permission is enforced again by the API.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useAppSelector(selectAuthStatus)
  const location = useLocation()
  const { error, refetch } = useMeQuery(undefined, { skip: status === 'anonymous' })

  // 'checking': another tab changed who is signed in. Nothing protected is rendered (and
  // nothing protected is fetched) until /auth/me answers.
  if (status === 'unknown' || status === 'checking') return <Spinner label="Checking your session…" />
  if (status === 'unavailable') {
    return (
      <main className="content">
        <ErrorBanner error={toAppError(error)} onRetry={refetch} title="Could not check your session." />
      </main>
    )
  }
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname }} />
  return <>{children}</>
}
