import { useEffect, useRef } from 'react'

const KEYS: [string[], string][] = [
  [['/'], 'Search contacts'],
  [['N'], 'New contact'],
  [['J', '↓'], 'Next customer in the list'],
  [['K', '↑'], 'Previous customer'],
  [['Enter'], 'Open the selected customer'],
  [['Ctrl', 'Enter'], 'Save the note you are writing'],
  [['Esc'], 'Close a menu or dialog'],
  [['?'], 'Show this list'],
]

/** Every keyboard shortcut on one card. Opened with "?" or from the sidebar. */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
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
                  {i > 0 && <span className="shortcut-or">{keys.length === 2 && keys[0] === 'Ctrl' ? '+' : 'or'}</span>}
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
