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

export function getDraft(key: string): FormDraft | undefined {
  return isAside(key) ? undefined : readAll()[key]
}

export function putDraft(key: string, draft: FormDraft): void {
  if (isAside(key)) return // a demo is using this form; the visitor's own draft is set aside
  writeAll({ ...readAll(), [key]: draft })
}

/*
 * Setting a draft aside (the demo tour's staged edit uses the same form): the visitor's draft
 * is moved to its own storage slot and the form's writes are ignored until it is given back.
 * Both live in sessionStorage, so a refresh in the middle gives the draft back on start-up.
 */
const ASIDE = 'ccc-drafts-aside'

function readAside(): Record<string, FormDraft | null> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(ASIDE) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, FormDraft | null>) : {}
  } catch {
    return {}
  }
}

function writeAside(all: Record<string, FormDraft | null>): void {
  try {
    if (Object.keys(all).length === 0) sessionStorage.removeItem(ASIDE)
    else sessionStorage.setItem(ASIDE, JSON.stringify(all))
  } catch {
    // without storage the aside slot cannot survive a refresh; nothing else to do
  }
}

const isAside = (key: string) => key in readAside()

export function setAside(key: string): void {
  if (isAside(key)) return
  const all = readAll()
  writeAside({ ...readAside(), [key]: all[key] ?? null })
  delete all[key]
  writeAll(all)
}

export function giveBack(key: string): void {
  const aside = readAside()
  if (!(key in aside)) return
  const draft = aside[key]
  delete aside[key]
  writeAside(aside)
  const all = readAll()
  if (draft) all[key] = draft
  else delete all[key] // the demo's staged edit is not the visitor's
  writeAll(all)
}

/** On start-up: a refresh interrupted a demo, so every set-aside draft goes back. */
export function giveAllBack(): void {
  for (const key of Object.keys(readAside())) giveBack(key)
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
    sessionStorage.removeItem(ASIDE)
  } catch {
    // ignore
  }
}
