import { useState } from 'react'
import { Link, Outlet, useNavigate } from 'react-router-dom'
import { toAppError, type AppError } from '../api/errors'
import { useAppSelector } from '../app/hooks'
import { useLogoutMutation } from '../features/auth/authApi'
import { selectCurrentUser } from '../features/auth/authSlice'
import { ErrorBanner } from './ErrorBanner'

export function Layout() {
  const user = useAppSelector(selectCurrentUser)
  const [logout, { isLoading }] = useLogoutMutation()
  const navigate = useNavigate()
  const [logoutError, setLogoutError] = useState<AppError | null>(null)

  async function onLogout() {
    setLogoutError(null)
    try {
      await logout().unwrap()
      // The session listener clears every cached response on a successful logout.
      navigate('/login', { replace: true })
    } catch (e) {
      // The server session may still be valid. Say so instead of showing a login screen
      // that a page refresh would silently undo, on what may be a shared workstation.
      setLogoutError(toAppError(e))
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <Link to="/contacts" className="brand">
          Contact Center
        </Link>
        {user && (
          <div className="row">
            <span>
              {user.name} <span className="muted">· {user.role === 'team_lead' ? 'Team lead' : 'Agent'}</span>
            </span>
            <button type="button" className="btn btn-secondary" onClick={onLogout} disabled={isLoading}>
              {isLoading ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        )}
      </header>
      {logoutError && (
        <div className="content">
          <ErrorBanner error={logoutError} onRetry={onLogout} title="Sign-out could not be confirmed. You may still be signed in." />
        </div>
      )}
      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
