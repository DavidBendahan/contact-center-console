import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { toAppError } from '../../api/errors'
import { useAppSelector } from '../../app/hooks'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Icon, type IconName } from '../../components/Icon'
import { SquaretalkLogo } from '../../components/Brand'
import { ThemeToggle } from '../../components/ThemeToggle'
import { TooltipLayer } from '../../components/TooltipLayer'
import { useLoginMutation } from './authApi'
import { selectAuthStatus } from './authSlice'
import { SWITCH_TO_KEY } from '../../lib/demoUsers'

const POINTS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'shield', title: 'Only your customers', text: 'Each agent sees and edits only the customers assigned to them.' },
  { icon: 'check', title: 'No lost edits', text: 'When two people change a customer, nothing is silently overwritten.' },
  { icon: 'bolt', title: 'Never logged twice', text: 'A call saved during a network drop is recorded once.' },
]

const DEMO = import.meta.env.VITE_DEMO === '1'

function readSwitchTo(): string | null {
  try {
    return sessionStorage.getItem(SWITCH_TO_KEY)
  } catch {
    return null
  }
}

const ROLES = [
  { key: 'agent', email: 'agent@example.com', name: 'Noa Cohen', initials: 'NC', role: 'Agent', line: 'Works her own customers' },
  { key: 'lead', email: 'lead@example.com', name: 'Tamar Levi', initials: 'TL', role: 'Team lead', line: 'Sees the whole team, reassigns, archives' },
] as const

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [missing, setMissing] = useState(false)
  const [login, { isLoading, error }] = useLoginMutation()
  const status = useAppSelector(selectAuthStatus)
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/contacts'

  const appError = error ? toAppError(error) : null
  // Field errors (bad credentials) are shown inline; anything else as a banner.
  const fieldError = missing ? 'Enter your email and password.' : (appError?.fieldErrors.email?.[0] ?? appError?.fieldErrors.password?.[0])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!email.trim() || !password) {
      setMissing(true)
      return
    }
    setMissing(false)
    try {
      await login({ email, password }).unwrap()
      navigate(from, { replace: true })
    } catch {
      // Rendered from `error` above.
    }
  }

  // Demo: one click signs in as a role. /login?as=lead (the in-app "Switch role") does it on arrival.
  async function signInAs(address: string) {
    setEmail(address)
    setPassword('password')
    setMissing(false)
    try {
      await login({ email: address, password: 'password' }).unwrap()
      navigate(from, { replace: true })
    } catch {
      // Rendered from `error` above.
    }
  }
  const asParam = DEMO ? (new URLSearchParams(location.search).get('as') ?? readSwitchTo()) : null
  const autoDone = useRef(false)
  useEffect(() => {
    // Wait until the previous session is gone, then sign in as the chosen user once.
    if (!asParam || autoDone.current || status !== 'anonymous') return
    const address = ROLES.find((r) => r.key === asParam)?.email ?? (asParam.includes('@') ? asParam : null)
    if (!address) return
    autoDone.current = true
    try {
      sessionStorage.removeItem(SWITCH_TO_KEY)
    } catch {
      // ignore
    }
    // Signing in is safe to repeat. If the previous session's last answers moved the identity
    // epoch while this was out (baseApi drops such answers), try once more.
    const attempt = (left: number): Promise<unknown> =>
      login({ email: address, password: 'password' })
        .unwrap()
        .catch((e: unknown) => {
          if (left > 0 && toAppError(e).code === 'identity_changed') return new Promise((r) => setTimeout(r, 300)).then(() => attempt(left - 1))
          throw e
        })
    attempt(1)
      .then(() => navigate('/contacts', { replace: true }))
      .catch(() => undefined) // shown from `error`
  }, [asParam, status, login, navigate])

  if (status === 'authenticated') return <Navigate to={from} replace />

  return (
    <main className="login">
      <section className="login-art on-dark">
        <div className="brand brand-row">
          <SquaretalkLogo height={26} />
          <span className="brand-product">Contact Center</span>
        </div>
        <div className="login-pitch">
          <h2>Customer data that stays correct when several people work on it at once.</h2>
          <p>Agents work their own customers. Team leads see the whole floor, reassign and archive.</p>
        </div>
        <ul className="login-points">
          {POINTS.map((p) => (
            <li key={p.title}>
              <Icon name={p.icon} size={18} />
              <b>{p.title}</b>
              <span>{p.text}</span>
            </li>
          ))}
        </ul>
      </section>
      <div className="login-side">
        <div className="login-theme">
          <ThemeToggle compact />
        </div>
        <form className="login-card" onSubmit={onSubmit} noValidate>
          <div className="stack-sm" style={{ gap: 4 }}>
            <h1>{DEMO ? 'Try the live demo' : 'Welcome back'}</h1>
            <p className="muted">{DEMO ? 'Pick a role. One click, no password.' : 'Sign in to manage your contacts.'}</p>
          </div>

          {DEMO && (
            <div className="role-picker" role="group" aria-label="Demo roles">
              {ROLES.map((r) => (
                <button key={r.key} type="button" className={`role-card role-${r.key}`} disabled={isLoading} onClick={() => void signInAs(r.email)}>
                  <span className="role-avatar" aria-hidden="true">
                    {r.initials}
                  </span>
                  <span className="role-text">
                    <span className="role-name">
                      {r.name} <span className="role-tag">{r.role}</span>
                    </span>
                    <span className="role-line">{r.line}</span>
                  </span>
                  <Icon name="arrow" size={16} className="role-go" />
                </button>
              ))}
              <p className="role-note">Sample data, kept in this browser. No server.</p>
              <div className="role-or">
                <span>or sign in with email</span>
              </div>
            </div>
          )}

          {appError && !fieldError && <ErrorBanner error={appError} />}

          <label>
            Work email
            <input
              type="email"
              placeholder="name@company.com"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={missing && !email.trim() ? true : undefined}
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={missing && !password ? true : undefined}
              required
            />
          </label>
          {fieldError && (
            <p className="field-error" role="alert">
              {fieldError}
            </p>
          )}

          <button type="submit" className="btn" disabled={isLoading}>
            {isLoading ? 'Signing in…' : 'Sign in'}
          </button>

        </form>
        <p className="login-context">Technical assessment by David Bendahan. Not an official Squaretalk product.</p>
      </div>
      <TooltipLayer />
    </main>
  )
}
