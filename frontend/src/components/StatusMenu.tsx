import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CONTACT_STATUSES, type Contact, type ContactStatus } from '../api/types'
import { toAppError } from '../api/errors'
import { useUpdateContactMutation } from '../features/contacts/contactsApi'
import { STATUS_LABEL } from '../lib/format'
import { Icon } from './Icon'
import { toast } from '../lib/toast'

const HINT: Record<ContactStatus, string> = {
  new: 'Not contacted yet',
  active: 'Conversation in progress',
  pending: 'Waiting on the customer',
  resolved: 'Nothing left to do',
}

interface Props {
  contact: Pick<Contact, 'id' | 'name' | 'status' | 'version'>
  disabled?: boolean
  /** Shown as a tooltip while disabled, so it is clear why the pill cannot be changed now. */
  disabledReason?: string
}

/**
 * The status pill doubles as a menu: pick a new status and it is saved at once,
 * with the version the page loaded, so a colleague's newer save is never overwritten.
 */
export function StatusMenu({ contact, disabled = false, disabledReason }: Props) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const [pending, setPending] = useState<ContactStatus | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLUListElement>(null)
  const [update] = useUpdateContactMutation()
  const shown = pending ?? contact.status

  // The menu is fixed to the viewport (table cells clip overflow), placed under the pill.
  useLayoutEffect(() => {
    if (!open || !button.current) return
    const r = button.current.getBoundingClientRect()
    const width = 248
    const height = 4 * 52 + 12
    const below = r.bottom + 6 + height < window.innerHeight
    setPos({ top: below ? r.bottom + 6 : r.top - 6 - height, left: Math.min(r.left, window.innerWidth - width - 12) })
  }, [open])

  useEffect(() => {
    if (!open) return
    const items = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])
    const current = items().find((b) => b.getAttribute('aria-checked') === 'true') ?? items()[0]
    current?.focus()
    const close = () => setOpen(false)
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close()
        button.current?.focus()
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const list = items()
        const i = list.indexOf(document.activeElement as HTMLButtonElement)
        list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  async function choose(status: ContactStatus) {
    setOpen(false)
    button.current?.focus()
    if (status === contact.status) return
    setPending(status)
    try {
      const saved = await update({ id: contact.id, status, version: contact.version }).unwrap()
      const before = contact.status
      toast({
        title: `${contact.name} is now ${STATUS_LABEL[status].toLowerCase()}`,
        action: {
          label: 'Undo',
          // Undo is an ordinary edit with the version we just got back, so it cannot
          // overwrite a change someone else made in the meantime.
          onClick: () => void undo(saved.version, before, status),
        },
        duration: 7000,
      })
    } catch (e) {
      const err = toAppError(e)
      if (err.code === 'edit_conflict') {
        toast({
          tone: 'warning',
          title: `Someone else changed ${contact.name} first`,
          body: 'Nothing was overwritten. Their version is shown now; choose again if you still want to change it.',
          action: { label: 'Open', to: `/contacts/${contact.id}` },
          duration: 8000,
        })
      } else {
        toast({ tone: 'error', title: 'Status not changed', body: err.message, duration: 8000 })
      }
    } finally {
      setPending(null)
    }
  }

  async function undo(version: number, back: ContactStatus, from: ContactStatus) {
    try {
      await update({ id: contact.id, status: back, version }).unwrap()
      toast({ tone: 'info', title: `${contact.name} is back to ${STATUS_LABEL[back].toLowerCase()}` })
    } catch (e) {
      const err = toAppError(e)
      toast({
        tone: err.code === 'edit_conflict' ? 'warning' : 'error',
        title: 'Could not undo',
        body: err.code === 'edit_conflict' ? `Someone changed ${contact.name} after you set it to ${STATUS_LABEL[from].toLowerCase()}. Nothing was overwritten.` : err.message,
        action: { label: 'Open', to: `/contacts/${contact.id}` },
        duration: 8000,
      })
    }
  }

  return (
    <>
      <span className="status-wrap" data-tip={disabled && disabledReason ? disabledReason : undefined}>
      <button
        ref={button}
        type="button"
        className={`badge badge-${shown} status-trigger`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Status: ${STATUS_LABEL[shown]}. Change status`}
        disabled={disabled || pending !== null}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((o) => !o)
        }}
      >
        <span className={pending ? 'badge-dot pulse' : 'badge-dot'} aria-hidden="true" />
        {STATUS_LABEL[shown]}
        {!disabled && <Icon name="chevron" size={12} className="status-chevron" />}
      </button>
      </span>
      {open &&
        pos &&
        createPortal(
          <ul
            ref={menu}
            className="status-menu"
            role="menu"
            aria-label={`Status of ${contact.name}`}
            style={{ top: pos.top, left: pos.left }}
            // The menu is portaled, but React still bubbles its events to the row underneath.
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {CONTACT_STATUSES.map((s) => (
              <li key={s} role="none">
                <button type="button" role="menuitemradio" aria-checked={s === contact.status} className="status-option" onClick={() => choose(s)}>
                  <span className={`badge-dot dot-${s}`} aria-hidden="true" />
                  <span className="status-option-text">
                    <b>{STATUS_LABEL[s]}</b>
                    <small>{HINT[s]}</small>
                  </span>
                  {s === contact.status && <Icon name="check" size={16} className="status-check" />}
                </button>
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </>
  )
}
