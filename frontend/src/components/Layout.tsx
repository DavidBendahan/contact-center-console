import { useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { toAppError, type AppError } from '../api/errors'
import { useAppDispatch, useAppSelector } from '../app/hooks'
import { useLogoutMutation } from '../features/auth/authApi'
import { selectCurrentUser } from '../features/auth/authSlice'
import { agentChanged, selectContactFilters } from '../features/contacts/contactFiltersSlice'
import { Avatar } from './Avatar'
import { ErrorBanner } from './ErrorBanner'
import { Icon } from './Icon'

export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <span className="brand-mark" aria-hidden="true">
      <Icon name="layers" size={size} />
    </span>
  )
}

export function Layout() {
  const user = useAppSelector(selectCurrentUser)
  const filters = useAppSelector(selectContactFilters)
  const dispatch = useAppDispatch()
  const [logout, { isLoading }] = useLogoutMutation()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [logoutError, setLogoutError] = useState<AppError | null>(null)
  const isLead = user?.role === 'team_lead'
  const onList = pathname === '/contacts'
  const showingUnassigned = onList && filters.agentId === 'unassigned'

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

  function showAgentFilter(value: '' | 'unassigned') {
    if (filters.agentId !== value) dispatch(agentChanged(value))
    navigate('/contacts')
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <Link to="/contacts" className="brand">
          <BrandMark />
          <span className="brand-text">
            <span className="brand-name">Contact Center</span>
            <span className="brand-sub">Operations console</span>
          </span>
        </Link>

        <nav className="mainnav" aria-label="Main">
          <span className="nav-heading">{isLead ? 'Team' : 'Workspace'}</span>
          {isLead ? (
            <>
              <button type="button" className={onList && !showingUnassigned ? 'navlink active' : 'navlink'} onClick={() => showAgentFilter('')}>
                <Icon name="users" size={18} />
                All contacts
              </button>
              <button type="button" className={showingUnassigned ? 'navlink active' : 'navlink'} onClick={() => showAgentFilter('unassigned')}>
                <Icon name="inbox" size={18} />
                Unassigned
              </button>
            </>
          ) : (
            <Link to="/contacts" className={onList ? 'navlink active' : 'navlink'}>
              <Icon name="users" size={18} />
              My contacts
            </Link>
          )}
          <Link to="/contacts/new" className={pathname === '/contacts/new' ? 'navlink active' : 'navlink'}>
            <Icon name="plus" size={18} />
            New contact
          </Link>
        </nav>

        {user && (
          <div className="userchip">
            <Avatar name={user.name} size="lg" />
            <span className="userchip-text">
              <span className="userchip-name">{user.name}</span>
              <span className={isLead ? 'userchip-role lead' : 'userchip-role'}>{isLead ? 'Team lead' : 'Agent'}</span>
            </span>
            <button
              type="button"
              className="signout"
              onClick={onLogout}
              disabled={isLoading}
              aria-label={isLoading ? 'Signing out…' : 'Sign out'}
              title="Sign out"
            >
              <Icon name="logout" size={18} />
            </button>
          </div>
        )}
      </aside>

      <main className="content">
        {logoutError && (
          <ErrorBanner error={logoutError} onRetry={onLogout} title="Sign-out could not be confirmed. You may still be signed in." />
        )}
        <Outlet />
      </main>
    </div>
  )
}
