import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Icon } from './Icon'

/**
 * A form in a modal over the current page: Esc, the close button or a click outside closes
 * it, and the page behind is exactly as it was. Built on <dialog> (focus stays inside).
 */
export function FormDialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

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

  return (
    <dialog
      ref={ref}
      className="dialog form-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      // Only a press that starts on the backdrop closes it (not a text selection that ends there).
      onMouseDown={(e) => e.target === ref.current && onClose()}
    >
      <button type="button" className="dialog-x" aria-label="Close" onClick={onClose}>
        <Icon name="close" size={18} />
      </button>
      <h2 id={titleId} className="form-dialog-title">
        {title}
      </h2>
      {open && children}
    </dialog>
  )
}
