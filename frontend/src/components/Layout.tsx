import { useCallback, useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { toAppError, type AppError } from '../api/errors'
import { useAppDispatch, useAppSelector } from '../app/hooks'
import { useLogoutMutation } from '../features/auth/authApi'
import { selectCurrentUser } from '../features/auth/authSlice'
import { agentChanged, selectContactFilters } from '../features/contacts/contactFiltersSlice'
import { useContactStatsQuery } from '../features/contacts/contactsApi'
import { forgetList } from '../lib/listMemory'
import { dropAllDrafts } from '../lib/formDrafts'
import { MOD_KEY } from '../lib/platform'
import { Avatar } from './Avatar'
import { CommandPalette } from './CommandPalette'
import { NewContactDialog } from '../features/contacts/NewContactPage'
import { ErrorBanner } from './ErrorBanner'
import { Icon } from './Icon'
import { ShortcutsDialog } from './ShortcutsDialog'
import { ThemeToggle } from './ThemeToggle'
import { UserSwitcher } from './UserSwitcher'
import { SWITCH_TO_KEY } from '../lib/demoUsers'
import { Toaster } from './Toaster'
import { TooltipLayer } from './TooltipLayer'

export function BrandMark({ size = 18 }: { size?: number }) {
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
  // Phone only: the navigation folds into a menu under the app bar.
  const [menuOpen, setMenuOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const openShortcuts = useCallback(() => setShortcutsOpen(true), [])

  // Ctrl+K (Cmd+K on a Mac) opens the command palette from anywhere, even from a field.
  // "?" opens the shortcuts sheet (not while typing).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey) {
        e.preventDefault()
        // Not over an open form: finish or close it first (its changes would be left behind).
        if (document.querySelector('dialog.form-dialog[open]')) return
        setShortcutsOpen(false)
        setPaletteOpen((o) => !o)
        return
      }
      const t = e.target as HTMLElement
      if (e.key !== '?' || t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return
      e.preventDefault()
      setShortcutsOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const isLead = user?.role === 'team_lead'
  // Team lead: how many customers wait for an owner, beside "Unassigned".
  const { data: unassigned } = useContactStatsQuery({ agent_id: 'unassigned' }, { skip: !isLead })
  // Every /contacts route (list, a customer, New contact) belongs to the list it came from, so a
  // sidebar item is always marked: the agent's list, or the lead's last list (All by default).
  const inContacts = pathname === '/contacts' || pathname.startsWith('/contacts/')
  const showingUnassigned = inContacts && filters.agentId === 'unassigned'

  async function onLogout(then = '/login') {
    setLogoutError(null)
    if (then === '/login') {
      try {
        sessionStorage.removeItem(SWITCH_TO_KEY) // a plain sign-out never signs anyone in
      } catch {
        // ignore
      }
    }
    try {
      await logout().unwrap()
      forgetList(user?.id)
      dropAllDrafts()
      // The session listener clears every cached response on a successful logout.
      navigate(then, { replace: true })
    } catch (e) {
      // The server session may still be valid. Say so instead of showing a login screen
      // that a page refresh would silently undo, on what may be a shared workstation.
      setLogoutError(toAppError(e))
    }
  }

  function showAgentFilter(value: '' | 'unassigned') {
    setMenuOpen(false)
    if (filters.agentId !== value) dispatch(agentChanged(value))
    navigate('/contacts')
  }

  return (
    <div className={import.meta.env.VITE_DEMO === '1' ? 'app demo-build' : 'app'}>
      <aside className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <div className="sidebar-top">
          <Link to="/contacts" className="brand" onClick={() => setMenuOpen(false)}>
            <BrandMark />
            <span className="brand-text">
              <span className="brand-name">Contact Center</span>
              <span className="brand-sub">Operations console</span>
            </span>
          </Link>
          <button
            type="button"
            className="menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="sidebar-body"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <Icon name={menuOpen ? 'close' : 'menu'} size={20} />
          </button>
        </div>

        <div className="sidebar-body" id="sidebar-body">
          <nav className="mainnav" aria-label="Main">
            <span className="nav-heading">{isLead ? 'Team' : 'Workspace'}</span>
            {isLead ? (
              <>
                <button type="button" className={inContacts && !showingUnassigned ? 'navlink active' : 'navlink'} onClick={() => showAgentFilter('')}>
                  <Icon name="users" size={18} />
                  All contacts
                </button>
                <button type="button" className={showingUnassigned ? 'navlink active' : 'navlink'} onClick={() => showAgentFilter('unassigned')}>
                  <Icon name="inbox" size={18} />
                  Unassigned
                  {unassigned?.total ? (
                    <span className="nav-count" aria-label={`${unassigned.total} waiting`}>
                      {unassigned.total}
                    </span>
                  ) : null}
                </button>
              </>
            ) : (
              <Link to="/contacts" className={inContacts ? 'navlink active' : 'navlink'} onClick={() => setMenuOpen(false)}>
                <Icon name="users" size={18} />
                My contacts
              </Link>
            )}
          </nav>

          <button
            type="button"
            className="jump"
            onClick={() => {
              setMenuOpen(false)
              setPaletteOpen(true)
            }}
            data-tip="Search customers and actions"
            data-tip-key={`${MOD_KEY} K`}
          >
            <Icon name="search" size={16} />
            <span>Search</span>
            <kbd className="nav-kbd">{MOD_KEY} K</kbd>
          </button>

          <div className="sidebar-tools">
            <ThemeToggle />
            <button
              type="button"
              className="icon-tool shortcuts-link"
              aria-label="Keyboard shortcuts"
              data-tip="Keyboard shortcuts"
              data-tip-key="?"
              onClick={() => {
                setMenuOpen(false)
                setShortcutsOpen(true)
              }}
            >
              <Icon name="keyboard" size={18} />
            </button>
          </div>

          {import.meta.env.VITE_DEMO === '1' && (
            <button
              type="button"
              className="navlink demo-guide"
              data-tip="A 60-second guided tour"
              onClick={() => {
                setMenuOpen(false)
                // Same name as DEMO_GUIDE_EVENT in demo/DemoPanel.tsx; kept literal so the demo code stays out of real builds.
                window.dispatchEvent(new Event('demo-guide:open'))
              }}
            >
              <span className="demo-dot" aria-hidden="true" />
              Live demo
            </button>
          )}

          {user && import.meta.env.VITE_DEMO === '1' ? (
            <UserSwitcher
              user={user}
              busy={isLoading}
              onSwitch={(email) => {
                setMenuOpen(false)
                // Kept in sessionStorage, not only the URL: the sign-out redirect to /login can
                // land after ours and drop a query string.
                try {
                  sessionStorage.setItem(SWITCH_TO_KEY, email)
                } catch {
                  // Private mode: the URL below still carries it.
                }
                void onLogout(`/login?as=${encodeURIComponent(email)}`)
              }}
              onSignOut={() => void onLogout()}
            />
          ) : (
            user && (
              <div className="userchip">
                <Avatar name={user.name} size="lg" />
                <span className="userchip-text">
                  <span className="userchip-name">{user.name}</span>
                  <span className={isLead ? 'userchip-role lead' : 'userchip-role'}>{isLead ? 'Team lead' : 'Agent'}</span>
                </span>
                <button
                  type="button"
                  className="signout"
                  onClick={() => void onLogout()}
                  disabled={isLoading}
                  aria-label={isLoading ? 'Signing out…' : 'Sign out'}
                  data-tip="Sign out"
                >
                  <Icon name="logout" size={18} />
                </button>
              </div>
            )
          )}
        </div>
      </aside>

      <main className="content">
        {logoutError && (
          <ErrorBanner error={logoutError} onRetry={onLogout} title="Sign-out could not be confirmed. You may still be signed in." />
        )}
        <Outlet />
      </main>
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <NewContactDialog />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onShortcuts={openShortcuts} />
      <Toaster />
      <TooltipLayer />
    </div>
  )
}
