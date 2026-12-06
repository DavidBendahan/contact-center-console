import { avatarVariant, initialsOf, type AvatarNamespace } from '../lib/avatarColor'

interface Props {
  name: string
  /** The record's permanent id: it picks the colour (lib/avatarColor.ts). */
  id: number | string
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** Customers are squares, colleagues circles; each namespace has its own colours. */
  kind?: 'customer' | 'person'
}

/** Decorative: the full name is always next to it, so screen readers skip it and it takes no tab stop. */
export function Avatar({ name, id, size = 'md', kind = 'person' }: Props) {
  const namespace: AvatarNamespace = kind === 'customer' ? 'contact' : 'user'
  const variant = avatarVariant(namespace, id)
  return (
    <span className={`avatar avatar-${size} av-${variant}${kind === 'customer' ? ' avatar-customer' : ''}`} aria-hidden="true">
      {initialsOf(name)}
    </span>
  )
}
