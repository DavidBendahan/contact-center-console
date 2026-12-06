import { useEffect, useId, useRef, type ReactNode } from 'react'

interface Props {
  open: boolean
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
  busy?: boolean
  /** Optional picture of what is about to happen, shown between the text and the buttons. */
  children?: ReactNode
  onConfirm: () => void
  onCancel: () => void
}

/** Built on <dialog>: focus trapping and Escape-to-close come from the browser. */
export function ConfirmDialog({ open, title, body, confirmLabel, danger, busy, children, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  // One id per dialog: two dialogs on a page must not share a title (screen readers would
  // announce the wrong action).
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    }
    if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
    }
  }, [open])

  return (
    <dialog ref={ref} className="dialog" onCancel={onCancel} aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      <p>{body}</p>
      {children}
      <div className="row-end">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className={danger ? 'btn btn-danger-solid' : 'btn'} onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </dialog>
  )
}
