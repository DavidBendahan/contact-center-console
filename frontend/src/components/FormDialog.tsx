import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Icon } from './Icon'

/**
 * A form in a modal over the current page: Esc, the close button or a click outside closes
 * it, and the page behind is exactly as it was. Built on <dialog> (focus stays inside).
 * With unsaved changes (`dirty`), those three ask first instead of throwing the work away;
 * the form's own Cancel button is an explicit choice and closes at once.
 */
export function FormDialog({ open, onClose, onDiscard, title, dirty = false, children }: { open: boolean; onClose: () => void; onDiscard?: () => void; title: string; dirty?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal()
      else d.setAttribute('open', '')
      // Start in the first field, not on the close button.
      window.requestAnimationFrame(() => d.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea')?.focus())
    }
    if (!open && d.open) {
      if (typeof d.close === 'function') d.close()
      else d.removeAttribute('open')
    }
  }, [open])

  function requestClose() {
    // A second Esc while asking means "never mind": back to editing, nothing lost.
    if (asking) setAsking(false)
    else if (dirty) setAsking(true)
    else close()
  }
  function close() {
    setAsking(false)
    onClose()
  }

  return (
    <dialog
      ref={ref}
      className="dialog form-dialog"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        // Esc is handled here, before the browser turns it into a close request (Chrome
        // stops letting a dialog refuse a second Esc in a row).
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          requestClose()
        }
      }}
      onCancel={(e) => {
        e.preventDefault()
        requestClose()
      }}
      onClose={() => open && close()}
      // Only a press that starts on the backdrop closes it (not a text selection that ends there).
      onMouseDown={(e) => e.target === ref.current && requestClose()}
    >
      <button type="button" className="dialog-x" aria-label="Close" onClick={requestClose}>
        <Icon name="close" size={18} />
      </button>
      <h2 id={titleId} className="form-dialog-title">
        {title}
      </h2>
      {asking && (
        <div className="discard-bar" role="alert">
          <span>You have unsaved changes.</span>
          <div className="row">
            <button type="button" className="btn btn-secondary btn-sm" autoFocus onClick={() => setAsking(false)}>
              Keep editing
            </button>
            <button
              type="button"
              className="btn btn-danger-solid btn-sm"
              onClick={() => {
                onDiscard?.()
                close()
              }}
            >
              Discard changes
            </button>
          </div>
        </div>
      )}
      {open && children}
    </dialog>
  )
}
