import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAppSelector } from '../../app/hooks'
import { Spinner } from '../../components/Spinner'
import { useMeQuery } from './authApi'
import { selectAuthStatus } from './authSlice'

/**
 * Asks the server once who is signed in (the session cookie is HttpOnly, so the client
 * cannot know on its own), then gates the app on the answer.
 *
 * This is a UX guard only. Every permission is enforced again by the API.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useAppSelector(selectAuthStatus)
  const location = useLocation()
  useMeQuery(undefined, { skip: status !== 'unknown' })

  if (status === 'unknown') return <Spinner label="Checking your session…" />
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname }} />
  return <>{children}</>
}
