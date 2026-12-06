import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { toAppError } from '../../api/errors'
import { useAppSelector } from '../../app/hooks'
import { ErrorBanner } from '../../components/ErrorBanner'
import { Icon, type IconName } from '../../components/Icon'
import { BrandMark } from '../../components/Layout'
import { ThemeToggle } from '../../components/ThemeToggle'
import { TooltipLayer } from '../../components/TooltipLayer'
import { useLoginMutation } from './authApi'
import { selectAuthStatus } from './authSlice'

const POINTS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'shield', title: 'Only your customers', text: 'Each agent sees and edits only the customers assigned to them.' },
  { icon: 'check', title: 'No lost edits', text: 'When two people change a customer, nothing is silently overwritten.' },
  { icon: 'bolt', title: 'Never logged twice', text: 'A call saved during a network drop is recorded once.' },
]

const DEMO = import.meta.env.VITE_DEMO === '1'

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [missing, setMissing] = useState(false)
  const [login, { isLoading, error }] = useLoginMutation()
  const status = useAppSelector(selectAuthStatus)
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/contacts'

  if (status === 'authenticated') return <Navigate to={from} replace />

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

  function fillAccount(address: string) {
    setEmail(address)
    setPassword('password')
    setMissing(false)
  }

  return (
    <main className="login">
      <section className="login-art on-dark">
        <div className="brand">
          <BrandMark size={20} />
          <span className="brand-name" style={{ fontSize: 17 }}>
            Contact Center
          </span>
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
            <h1>Welcome back</h1>
            <p className="muted">Sign in to manage your contacts.</p>
          </div>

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

          {DEMO && (
            <div className="demo-accounts-login">
              <span className="label">Live demo: choose a role, then select Sign in.</span>
              <div className="row">
                <button type="button" className="btn btn-secondary" onClick={() => fillAccount('agent@example.com')}>
                  Agent · Noa
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => fillAccount('lead@example.com')}>
                  Team lead · Tamar
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
      <TooltipLayer />
    </main>
  )
}
