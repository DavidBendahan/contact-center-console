/**
 * Initials avatars get one of AVATAR_VARIANTS tints (CSS tokens --avN-bg / --avN-fg, a light
 * and a dark value each), chosen from the record's permanent id, never from its name, its
 * row, its page or its status: the same customer or colleague keeps the same colour in the
 * list, the details page, the palette and the menus, after a sort, a refresh, a rename or a
 * theme switch. The namespace keeps customer 7 and user 7 apart. Many records share each
 * tint; the point is variety, not uniqueness. No database column: it is a pure function.
 */
export const AVATAR_VARIANTS = 8

export type AvatarNamespace = 'contact' | 'user'

/** FNV-1a (32-bit) of "namespace:key": stable across browsers and sessions. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/**
 * The tint for a record. `key` is its id. Only where a record has no id yet (a placeholder
 * such as "Unassigned") is a fixed text key used instead; it is equally stable.
 */
export function avatarVariant(namespace: AvatarNamespace, key: number | string): number {
  return fnv1a(`${namespace}:${key}`) % AVATAR_VARIANTS
}

/** Up to two initials: first and last word, by Unicode character (not UTF-16 unit). */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean)
  if (words.length === 0) return '?'
  const first = Array.from(words[0])[0] ?? ''
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? '') : ''
  return (first + last).toLocaleUpperCase()
}
