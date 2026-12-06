import { useEffect, useRef } from 'react'
import { MOD_KEY } from '../lib/platform'

const KEYS: [string[], string][] = [
  [[MOD_KEY, 'K'], 'Jump to any customer or action'],
  [['/'], 'Search the list'],
  [['N'], 'New contact'],
  [['J', '↓'], 'Next customer in the list'],
  [['K', '↑'], 'Previous customer'],
  [['Enter'], 'Open the selected customer'],
  [['J', 'K'], 'On a customer: next / previous from your list'],
  [[MOD_KEY, 'Enter'], 'Save the note you are writing'],
  [['Esc'], 'Close a menu or dialog'],
  [['?'], 'Show this list'],
]

/** Every keyboard shortcut on one card. Opened with "?" or from the sidebar. */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal()
      else d.setAttribute('open', '')
    }
    if (!open && d.open) {
      if (typeof d.close === 'function') d.close()
      else d.removeAttribute('open')
    }
  }, [open])
  return (
    <dialog ref={ref} className="dialog shortcuts" aria-labelledby="shortcuts-title" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <h2 id="shortcuts-title">Keyboard shortcuts</h2>
      <p>Work the list without the mouse.</p>
      <dl className="shortcut-list">
        {KEYS.map(([keys, what]) => (
          <div key={what} className="shortcut-row">
            <dt>
              {keys.map((k, i) => (
                <span key={k}>
                  {i > 0 && <span className="shortcut-or">{keys[0] === MOD_KEY ? '+' : keys[0] === 'J' && keys[1] === 'K' ? '/' : 'or'}</span>}
                  <kbd>{k}</kbd>
                </span>
              ))}
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
      <div className="row-end">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  )
}
