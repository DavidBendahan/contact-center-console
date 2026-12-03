import type { AppError } from '../api/errors'

interface Props {
  error: AppError
  onRetry?: () => void
  title?: string
}

/** The one way errors are shown, so every failed request looks and behaves the same. */
export function ErrorBanner({ error, onRetry, title }: Props) {
  return (
    <div className="banner banner-error" role="alert">
      <div>
        {title && <strong>{title} </strong>}
        <span>{error.message}</span>
        {error.requestId && <div className="muted small">Reference: {error.requestId}</div>}
      </div>
      {onRetry && (
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}
