import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { resetDemoData, simulateColleagueEdit } from './handlers'

const ACCOUNTS = [
  { role: 'Agent', name: 'Noa Cohen', email: 'agent@example.com' },
  { role: 'Team lead', name: 'Tamar Levi', email: 'lead@example.com' },
]

/** Demo builds only: how to use the demo, and the one thing a single person cannot do alone. */
export function DemoPanel() {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const contactId = /^\/contacts\/(\d+)$/.exec(pathname)?.[1]

  if (pathname === '/login') return null
  if (!open) {
    return (
      <button type="button" className="demo-pill" onClick={() => setOpen(true)} aria-label="Live demo guide">
        <span className="demo-dot" aria-hidden="true" />
        <span className="demo-pill-long">Live demo guide</span>
        <span className="demo-pill-short" aria-hidden="true">Demo</span>
      </button>
    )
  }

  return (
    <section className="demo-panel" aria-label="Demo guide">
      <div className="row-between">
        <strong>Live demo</strong>
        <button type="button" className="demo-close" aria-label="Close demo guide" onClick={() => setOpen(false)}>
          <Icon name="plus" size={18} className="rot45" />
        </button>
      </div>
      <p>These are the real screens. The API is answered inside your browser with the demo data, so nothing you do leaves this device.</p>
      <div className="demo-accounts">
        {ACCOUNTS.map((a) => (
          <div key={a.email}>
            <span className="demo-role">{a.role}</span>
            <b>{a.name}</b>
            <code>{a.email}</code>
          </div>
        ))}
        <div>
          <span className="demo-role">Password for both</span>
          <code>password</code>
        </div>
      </div>
      {contactId && (
        <div className="stack-sm" style={{ gap: 8 }}>
          <span className="small">To see two people edit one customer: click Edit, change the status, press the button below, then save.</span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              const company = simulateColleagueEdit(Number(contactId))
              setNotice(company ? `A colleague just saved the company as "${company}". Now save your edit.` : 'This customer is not in the demo data.')
            }}
          >
            <Icon name="users" />
            Simulate a colleague saving first
          </button>
          {notice && <span className="small demo-notice">{notice}</span>}
        </div>
      )}
      <button
        type="button"
        className="btn-link small"
        onClick={() => {
          resetDemoData()
          window.location.reload()
        }}
      >
        Reset the demo data
      </button>
    </section>
  )
}
