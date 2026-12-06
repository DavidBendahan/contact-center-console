import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon, type IconName } from './Icon'

import { dismissToast, useToasts, type Toast, type ToastInput } from '../lib/toast'

const ICON: Record<NonNullable<ToastInput['tone']>, IconName> = { success: 'check', info: 'info', warning: 'alert', error: 'alert' }

function ToastItem({ t }: { t: Toast }) {
  // The toast waits while the pointer or the keyboard focus is on it (time to read, or to Undo).
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const held = hovered || focused
  useEffect(() => {
    if (!t.duration || held) return
    const timer = window.setTimeout(() => dismissToast(t.id), t.duration)
    return () => window.clearTimeout(timer)
  }, [t.id, t.duration, held])
  const act = t.action
  return (
    <div
      className={`toast toast-${t.tone}`}
      role={t.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
    >
      <span className="toast-icon" aria-hidden="true">
        <Icon name={ICON[t.tone ?? 'success']} size={16} />
      </span>
      <div className="toast-text">
        <strong>{t.title}</strong>
        {t.body && <span>{t.body}</span>}
      </div>
      {act &&
        (act.to ? (
          <Link className="toast-action" to={act.to} onClick={() => dismissToast(t.id)}>
            {act.label}
          </Link>
        ) : (
          <button
            type="button"
            className="toast-action"
            onClick={() => {
              act.onClick?.()
              dismissToast(t.id)
            }}
          >
            {act.label}
          </button>
        ))}
      <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  )
}

export function Toaster() {
  const list = useToasts()
  return (
    <div className="toaster" aria-live="polite">
      {list.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </div>
  )
}
