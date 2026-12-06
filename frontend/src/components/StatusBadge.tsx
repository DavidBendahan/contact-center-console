import type { ContactStatus } from '../api/types'
import { STATUS_LABEL } from '../lib/format'

export function StatusBadge({ status }: { status: ContactStatus }) {
  return (
    <span className={`badge badge-${status}`}>
      <span className="badge-dot" aria-hidden="true" />
      {STATUS_LABEL[status] ?? status}
    </span>
  )
}
