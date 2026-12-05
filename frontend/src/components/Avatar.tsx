const HUES = [214, 162, 28, 262, 340, 190, 12, 132]

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const first = parts[0][0] ?? ''
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : ''
  return (first + last).toUpperCase()
}

interface Props {
  name: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** Customers are neutral squares; colleagues get a colour of their own, so the same agent always looks the same. */
  kind?: 'customer' | 'person'
}

export function Avatar({ name, size = 'md', kind = 'person' }: Props) {
  if (kind === 'customer') {
    return (
      <span className={`avatar avatar-${size} avatar-customer`} aria-hidden="true">
        {initials(name)}
      </span>
    )
  }
  let hash = 0
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  const hue = HUES[hash % HUES.length]
  return (
    <span className={`avatar avatar-${size}`} style={{ background: `hsl(${hue} 70% 94%)`, color: `hsl(${hue} 55% 32%)` }} aria-hidden="true">
      {initials(name)}
    </span>
  )
}
