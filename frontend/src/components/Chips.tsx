import type { ContactStatus } from '../api/types'
import { formatDate, formatDateTime, formatRelative } from '../lib/format'
import { Icon } from './Icon'

const DAY = 86_400_000

/** How fresh the last contact is: today, this week, a while ago, or quiet (needs a follow-up). */
function recency(iso: string | null, now: Date): 'today' | 'week' | 'old' | 'quiet' | 'never' {
  if (!iso) return 'never'
  const age = now.getTime() - new Date(iso).getTime()
  if (age < DAY) return 'today'
  if (age < 7 * DAY) return 'week'
  if (age < 14 * DAY) return 'old'
  return 'quiet'
}

const RECENCY_TIP = {
  today: 'Last contact in the past 24 hours',
  week: 'Last contact this week',
  old: 'Last contact more than a week ago',
  quiet: 'No contact for two weeks or more: worth a follow-up',
  never: 'No interaction logged yet',
}

interface ChipProps {
  /** On the customer page the chips take keyboard focus, so the exact time is reachable without a mouse. */
  focusable?: boolean
}

/**
 * Last interaction as a chip: relative time, coloured by how fresh it is; exact time on hover
 * or focus. A resolved customer needs nothing, so its age stays neutral (no follow-up nudge).
 */
export function LastContactChip({ iso, now, status, focusable }: ChipProps & { iso: string | null; now: Date; status?: ContactStatus }) {
  let r = recency(iso, now)
  let meaning = RECENCY_TIP[r]
  if (status === 'resolved' && (r === 'quiet' || r === 'old')) {
    r = 'old'
    meaning = 'Resolved, so no follow-up needed'
  }
  const tip = iso ? `${formatDateTime(iso)} · ${meaning}` : RECENCY_TIP.never
  return (
    <span className={`chip chip-${r}`} data-tip={tip} aria-label={`Last interaction ${formatRelative(iso, now)}. ${tip}`} tabIndex={focusable ? 0 : undefined} role="img">
      <Icon name="clock" size={13} />
      <span aria-hidden="true">{formatRelative(iso, now)}</span>
    </span>
  )
}

/** A calendar date as a chip; the full date and time on hover or focus. */
export function DateChip({ iso, label, focusable }: ChipProps & { iso: string | null; label: string }) {
  const tip = iso ? `${label}: ${formatDateTime(iso)}` : label
  return (
    <span className="chip chip-plain" data-tip={tip} aria-label={tip} tabIndex={focusable ? 0 : undefined} role="img">
      <Icon name="calendar" size={13} />
      <span aria-hidden="true">{formatDate(iso)}</span>
    </span>
  )
}

/** A clock time as a chip (timeline entries). */
export function TimeChip({ iso }: { iso: string }) {
  const d = new Date(iso)
  return (
    <span className="chip chip-plain chip-time" data-tip={formatDateTime(iso)}>
      {d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
    </span>
  )
}
