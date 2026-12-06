/**
 * Unsaved contact-form changes, kept per form (edit of one customer, or New contact) for the
 * life of the tab. Leaving a form by any route (Back, Forward, the palette, a link) and
 * coming back restores what was typed. Only the fields the agent changed are kept, with the
 * version they were made against, so a later save is still checked for conflicts.
 */
export interface FormDraft {
  changes: Record<string, string | null>
  version: number | undefined
}

const drafts = new Map<string, FormDraft>()

export const getDraft = (key: string): FormDraft | undefined => drafts.get(key)
export const putDraft = (key: string, draft: FormDraft): void => void drafts.set(key, draft)
export const dropDraft = (key: string): void => void drafts.delete(key)
/** On sign-out: drafts belong to the session. */
export const dropAllDrafts = (): void => drafts.clear()
