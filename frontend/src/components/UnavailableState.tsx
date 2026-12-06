import { Link } from 'react-router-dom'
import type { AppError } from '../api/errors'
import { Icon } from './Icon'

/** A whole-page "you cannot see this" state: calm, centred, one way back. */
export function UnavailableState({ error, onRetry }: { error: AppError; onRetry?: () => void }) {
  return (
    <div className="state-block" role="alert">
      <span className="state-icon" aria-hidden="true">
        <Icon name="shield" size={20} />
      </span>
      <p className="state-title">{error.message}</p>
      {error.requestId && <p className="muted small">Reference: {error.requestId}</p>}
      <div className="row" style={{ justifyContent: 'center' }}>
        {onRetry && (
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            Try again
          </button>
        )}
        <Link to="/contacts" className="btn btn-secondary">
          ← Back to contacts
        </Link>
      </div>
    </div>
  )
}
