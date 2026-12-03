import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { toAppError } from '../../api/errors'
import { useAppSelector } from '../../app/hooks'
import { ErrorBanner } from '../../components/ErrorBanner'
import { useLoginMutation } from './authApi'
import { selectAuthStatus } from './authSlice'

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [login, { isLoading, error }] = useLoginMutation()
  const status = useAppSelector(selectAuthStatus)
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/contacts'

  if (status === 'authenticated') return <Navigate to={from} replace />

  const appError = error ? toAppError(error) : null
  // Field errors (bad credentials) are shown inline; anything else as a banner.
  const fieldError = appError?.fieldErrors.email?.[0] ?? appError?.fieldErrors.password?.[0]

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    try {
      await login({ email, password }).unwrap()
      navigate(from, { replace: true })
    } catch {
      // Rendered from `error` above.
    }
  }

  return (
    <main className="login">
      <form className="card login-card" onSubmit={onSubmit} noValidate>
        <h1>Contact Center</h1>
        <p className="muted">Sign in to manage your contacts.</p>

        {appError && !fieldError && <ErrorBanner error={appError} />}

        <label>
          Email
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {fieldError && (
          <p className="field-error" role="alert">
            {fieldError}
          </p>
        )}

        <button type="submit" className="btn" disabled={isLoading || !email || !password}>
          {isLoading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  )
}
