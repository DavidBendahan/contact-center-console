import type { ContactStatus } from '../api/types'
import { STATUS_LABEL } from '../lib/format'

export function StatusBadge({ status }: { status: ContactStatus }) {
  return <span className={`badge badge-${status}`}>{STATUS_LABEL[status] ?? status}</span>
}
