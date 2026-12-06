/**
 * What the contacts list last showed, kept in memory (and recent customers in localStorage),
 * so the customer page can offer "previous / next" and the list can put the keyboard cursor
 * back on the customer you just came from. Nothing here is a source of truth: it only helps
 * navigation, and every customer is still loaded from the API when opened.
 */
export interface ListEntry {
  id: number
  name: string
  company: string | null
}

let entries: ListEntry[] = []
let lastOpened: number | null = null

export function rememberList(list: ListEntry[]): void {
  entries = list.map(({ id, name, company }) => ({ id, name, company }))
}

export function rememberOpened(id: number): void {
  lastOpened = id
}

/** The customer opened last from the list: the list puts its cursor there when it comes back. */
export function peekOpened(): number | null {
  return lastOpened
}

export function clearOpened(): void {
  lastOpened = null
}

export function neighbours(id: number): { index: number; total: number; prev: ListEntry | null; next: ListEntry | null } | null {
  const index = entries.findIndex((e) => e.id === id)
  if (index < 0) return null
  return { index, total: entries.length, prev: entries[index - 1] ?? null, next: entries[index + 1] ?? null }
}

// Per user, so someone else signing in on the same browser never sees these names.
const recentKey = (userId: number) => `ccc-recent-${userId}`

export function recentCustomers(userId: number): ListEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(recentKey(userId)) ?? '[]')
    return Array.isArray(parsed) ? (parsed as ListEntry[]).filter((e) => typeof e?.id === 'number' && typeof e?.name === 'string') : []
  } catch {
    return []
  }
}

export function rememberRecent(userId: number, entry: ListEntry): void {
  try {
    const list = [{ id: entry.id, name: entry.name, company: entry.company }, ...recentCustomers(userId).filter((e) => e.id !== entry.id)].slice(0, 6)
    localStorage.setItem(recentKey(userId), JSON.stringify(list))
  } catch {
    // Private mode or storage full: recent customers are a convenience only.
  }
}

/** A customer the user can no longer see (404) leaves the recent list too. */
export function forgetRecent(userId: number, id: number): void {
  try {
    localStorage.setItem(recentKey(userId), JSON.stringify(recentCustomers(userId).filter((e) => e.id !== id)))
  } catch {
    // ignore
  }
}

/** On sign-out: the in-memory list and the recent customers belonged to that session. */
export function forgetList(userId?: number): void {
  if (userId !== undefined) {
    try {
      localStorage.removeItem(recentKey(userId))
    } catch {
      // ignore
    }
  }
  entries = []
  lastOpened = null
}
