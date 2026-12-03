import { Link, Outlet, useNavigate } from 'react-router-dom'
import { baseApi } from '../api/baseApi'
import { useAppDispatch, useAppSelector } from '../app/hooks'
import { useLogoutMutation } from '../features/auth/authApi'
import { selectCurrentUser } from '../features/auth/authSlice'
import { sessionExpired } from '../features/auth/sessionEvents'
import { filtersReset } from '../features/contacts/contactFiltersSlice'

export function Layout() {
  const user = useAppSelector(selectCurrentUser)
  const [logout, { isLoading }] = useLogoutMutation()
  const dispatch = useAppDispatch()
  const navigate = useNavigate()

  async function onLogout() {
    try {
      await logout().unwrap()
    } finally {
      // Never leave the previous user's data in memory for the next person at this desk.
      // If the logout request itself failed, the local session is still ended.
      dispatch(sessionExpired())
      dispatch(baseApi.util.resetApiState())
      dispatch(filtersReset())
      navigate('/login', { replace: true })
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
              Sign out
            </button>
          </div>
        )}
      </header>
      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
