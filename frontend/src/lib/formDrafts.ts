/**
 * Unsaved contact-form changes, kept per form (edit of one customer, or New contact) for the
 * life of the tab, a page refresh included (sessionStorage; cleared on sign-out). Leaving a
 * form by any route (Back, Forward, the palette, a link, a reload) and coming back restores
 * what was typed. Only the fields the agent changed are kept, with the version they were
 * made against, so a later save is still checked for conflicts.
 */
export interface FormDraft {
  changes: Record<string, string | null>
  version: number | undefined
  /** The values the changes were made against, so a later conflict shows what really changed. */
  base?: Record<string, string | null>
}

const KEY = 'ccc-form-drafts'
const memory = new Map<string, FormDraft>() // used when sessionStorage is unavailable

function readAll(): Record<string, FormDraft> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, FormDraft>) : {}
  } catch {
    return Object.fromEntries(memory)
  }
}

function writeAll(all: Record<string, FormDraft>): void {
  try {
    if (Object.keys(all).length === 0) sessionStorage.removeItem(KEY)
    else sessionStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    memory.clear()
    for (const [k, v] of Object.entries(all)) memory.set(k, v)
  }
}

export const getDraft = (key: string): FormDraft | undefined => readAll()[key]

export function putDraft(key: string, draft: FormDraft): void {
  writeAll({ ...readAll(), [key]: draft })
}

export function dropDraft(key: string): void {
  const all = readAll()
  if (!(key in all)) return
  delete all[key]
  writeAll(all)
}

/** On sign-out: drafts belong to the session. */
export function dropAllDrafts(): void {
  memory.clear()
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}
