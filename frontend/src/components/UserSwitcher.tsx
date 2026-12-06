import { useEffect, useRef, useState } from 'react'
import type { User } from '../api/types'
import { Avatar } from './Avatar'
import { Icon } from './Icon'
import { DEMO_USERS } from '../lib/demoUsers'


const CAN = {
  team_lead: 'All customers · reassign · archive',
  agent: 'Own customers only',
}

/**
 * Demo builds: the user chip opens a menu of everyone in the demo, grouped by role, so a
 * visitor can see what each role is allowed to do. Choosing someone signs out and in as them
 * (the server, here the in-browser API, decides what they see: nothing is hidden by the UI alone).
 */
export function UserSwitcher({ user, busy, onSwitch, onSignOut }: { user: User; busy: boolean; onSwitch: (email: string) => void; onSignOut: () => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const isLead = user.role === 'team_lead'
  const groups: { label: string; role: 'team_lead' | 'agent' }[] = [
    { label: 'Team lead', role: 'team_lead' },
    { label: 'Agents', role: 'agent' },
  ]

  return (
    <div className="user-switcher" ref={box}>
      {open && (
        <div className="switcher-menu" role="menu" aria-label="Switch user">
          <div className="switcher-head">
            <span>Switch user</span>
            <small>See the app as another role</small>
          </div>
          {groups.map((g) => (
            <div key={g.role} className="switcher-group">
              <div className="switcher-group-label">
                <span className={g.role === 'team_lead' ? 'role-pill lead' : 'role-pill'}>{g.label}</span>
                <small>{CAN[g.role]}</small>
              </div>
              {DEMO_USERS.filter((u) => u.role === g.role).map((u) => {
                const me = u.email === user.email
                return (
                  <button
                    key={u.email}
                    type="button"
                    role="menuitemradio"
                    aria-checked={me}
                    className={me ? 'switcher-item is-me' : 'switcher-item'}
                    disabled={busy}
                    onClick={() => {
                      setOpen(false)
                      if (!me) onSwitch(u.email)
                    }}
                  >
                    <Avatar name={u.name} id={u.id} size="sm" />
                    <span className="switcher-name">{u.name}</span>
                    {me ? <Icon name="check" size={14} /> : <Icon name="arrow" size={13} className="switcher-go" />}
                  </button>
                )
              })}
            </div>
          ))}
          <button type="button" className="switcher-signout" onClick={onSignOut} disabled={busy}>
            <Icon name="logout" size={14} />
            Sign out
          </button>
        </div>
      )}
      <span className="switcher-label">Viewing as</span>
      <div className="role-seg" role="radiogroup" aria-label="Role">
        {(
          [
            { role: 'agent', label: 'Agent', email: 'agent@example.com', tip: 'Own customers only' },
            { role: 'team_lead', label: 'Team lead', email: 'lead@example.com', tip: 'All customers, reassign, archive' },
          ] as const
        ).map((r) => {
          const on = user.role === r.role
          return (
            <button
              key={r.role}
              type="button"
              role="radio"
              aria-checked={on}
              className={`role-seg-btn role-seg-${r.role}${on ? ' is-on' : ''}`}
              disabled={busy}
              data-tip={on ? r.tip : `Switch to ${r.label.toLowerCase()} · ${r.tip.toLowerCase()}`}
              onClick={() => {
                setOpen(false)
                if (!on) onSwitch(r.email)
              }}
            >
              <Icon name={r.role === 'agent' ? 'user' : 'users'} size={14} />
              {r.label}
            </button>
          )
        })}
      </div>
      <button
        type="button"
        className={open ? 'userchip userchip-button is-open' : 'userchip userchip-button'}
        aria-haspopup="menu"
        aria-expanded={open}
        data-tip="Switch user or role"
        onClick={() => setOpen((o) => !o)}
      >
        <Avatar name={user.name} id={user.id} size="lg" />
        <span className="userchip-text">
          <span className="userchip-name">{user.name}</span>
          <span className={isLead ? 'userchip-role lead' : 'userchip-role'}>{isLead ? 'Team lead' : 'Agent'}</span>
        </span>
        <Icon name="chevron" size={14} className={open ? 'switcher-caret up' : 'switcher-caret'} />
      </button>
    </div>
  )
}
