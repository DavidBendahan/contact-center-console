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

/** Last interaction as a chip: relative time, coloured by how fresh it is; exact time on hover. */
export function LastContactChip({ iso, now }: { iso: string | null; now: Date }) {
  const r = recency(iso, now)
  return (
    <span className={`chip chip-${r}`} data-tip={iso ? `${formatDateTime(iso)} · ${RECENCY_TIP[r]}` : RECENCY_TIP.never}>
      <Icon name="clock" size={13} />
      {formatRelative(iso, now)}
    </span>
  )
}

/** A calendar date as a chip; the full date and time on hover. */
export function DateChip({ iso, label }: { iso: string | null; label: string }) {
  return (
    <span className="chip chip-plain" data-tip={iso ? `${label}: ${formatDateTime(iso)}` : label}>
      <Icon name="calendar" size={13} />
      {formatDate(iso)}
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
