import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CONTACT_STATUSES, type Contact } from '../api/types'
import { useAppDispatch, useAppSelector } from '../app/hooks'
import { selectCurrentUser, selectIsTeamLead } from '../features/auth/authSlice'
import { agentChanged, sortChanged, statusChanged } from '../features/contacts/contactFiltersSlice'
import { useListContactsQuery } from '../features/contacts/contactsApi'
import { openNewContact } from '../lib/newContact'
import { STATUS_LABEL } from '../lib/format'
import { recentCustomers, rememberOpened, type ListEntry } from '../lib/listMemory'
import { MOD_KEY } from '../lib/platform'
import { setTheme } from '../lib/theme'
import { useDebouncedValue } from '../lib/useDebouncedValue'
import { Avatar } from './Avatar'
import { Icon, type IconName } from './Icon'

interface Item {
  key: string
  group: 'Recent' | 'Customers' | 'Actions'
  label: string
  hint?: string
  icon?: IconName
  customer?: ListEntry
  dot?: string
  run: () => void
}

/**
 * Ctrl+K (Cmd+K): one box to jump to any customer by name, email, phone or company, or to
 * do anything the app can do (new contact, filter, sort, theme, shortcuts). The customer
 * search is the same server search as the list, so it only ever finds customers this user
 * is allowed to see.
 */
export function CommandPalette({ open, onClose, onShortcuts }: { open: boolean; onClose: () => void; onShortcuts: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const me = useAppSelector(selectCurrentUser)
  const isLead = useAppSelector(selectIsTeamLead)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal()
      else d.setAttribute('open', '')
      input.current?.focus()
    }
    if (!open && d.open) {
      if (typeof d.close === 'function') d.close()
      else d.removeAttribute('open')
    }
  }, [open])

  const q = useDebouncedValue(query.trim(), 200)
  const searching = q.length >= 2
  const { currentData, isFetching } = useListContactsQuery(
    { search: q, sort: 'last_interaction_at', direction: 'desc', per_page: 6 },
    { skip: !open || !searching },
  )
  const found: Contact[] = searching ? (currentData?.data ?? []) : []

  function close() {
    setQuery('')
    setActive(0)
    onClose()
  }

  function openCustomer(c: ListEntry) {
    rememberOpened(c.id)
    navigate(`/contacts/${c.id}`)
  }

  function showList(change: () => void) {
    if (isLead) dispatch(agentChanged(''))
    change()
    navigate('/contacts')
  }

  const actions: Item[] = useMemo(
    () => [
      { key: 'new', group: 'Actions', label: 'New contact', hint: 'N', icon: 'plus', run: openNewContact },
      ...CONTACT_STATUSES.map(
        (s): Item => ({ key: `status-${s}`, group: 'Actions', label: `Show ${STATUS_LABEL[s].toLowerCase()} customers`, dot: s, run: () => showList(() => dispatch(statusChanged(s))) }),
      ),
      { key: 'all', group: 'Actions', label: 'Show all customers', icon: 'users', run: () => showList(() => dispatch(statusChanged(''))) },
      {
        key: 'quiet',
        group: 'Actions',
        label: 'Longest without contact first',
        hint: 'Find who needs a follow-up',
        icon: 'clock',
        run: () => showList(() => dispatch(sortChanged({ sort: 'last_interaction_at', direction: 'asc' }))),
      },
      ...(isLead
        ? [{ key: 'unassigned', group: 'Actions' as const, label: 'Show unassigned customers', icon: 'inbox' as IconName, run: () => {
              dispatch(agentChanged('unassigned'))
              navigate('/contacts')
            } }]
        : []),
      { key: 'dark', group: 'Actions', label: 'Dark theme', icon: 'moon', run: () => setTheme('dark') },
      { key: 'light', group: 'Actions', label: 'Light theme', icon: 'sun', run: () => setTheme('light') },
      { key: 'system', group: 'Actions', label: 'Theme follows the system', icon: 'monitor', run: () => setTheme('system') },
      { key: 'keys', group: 'Actions', label: 'Keyboard shortcuts', hint: '?', icon: 'keyboard', run: onShortcuts },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isLead, navigate, dispatch, onShortcuts],
  )

  const lower = query.trim().toLowerCase()
  const items: Item[] = [
    ...(lower === '' && me
      ? recentCustomers(me.id).map((c): Item => ({ key: `r${c.id}`, group: 'Recent', label: c.name, hint: c.company ?? undefined, customer: c, run: () => openCustomer(c) }))
      : []),
    ...found.map((c): Item => ({ key: `c${c.id}`, group: 'Customers', label: c.name, hint: c.company ?? c.email ?? undefined, customer: c, dot: c.status, run: () => openCustomer(c) })),
    ...actions.filter((a) => lower === '' || a.label.toLowerCase().includes(lower)),
  ]
  const current = Math.min(active, Math.max(items.length - 1, 0))

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((current + 1) % Math.max(items.length, 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((current - 1 + items.length) % Math.max(items.length, 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const item = items[current]
      if (item) {
        close()
        item.run()
      }
    }
  }

  useEffect(() => {
    document.getElementById(`${listId}-${current}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [current, listId])

  let lastGroup = ''
  return (
    <dialog
      ref={ref}
      className="dialog palette"
      aria-label="Search customers and actions"
      onClose={close}
      onClick={(e) => e.target === ref.current && close()}
    >
      <div className="palette-input">
        <Icon name="search" size={18} />
        <input
          ref={input}
          role="combobox"
          aria-label="Search customers and actions"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={items.length ? `${listId}-${current}` : undefined}
          aria-autocomplete="list"
          placeholder="Jump to a customer, or type an action…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
        />
        {searching && isFetching && <span className="palette-busy" aria-hidden="true" />}
        <kbd>Esc</kbd>
      </div>
      <ul className="palette-list" id={listId} role="listbox" aria-label="Results">
        {items.map((item, n) => {
          const header = item.group !== lastGroup ? item.group : null
          lastGroup = item.group
          return (
            <li key={item.key} role="presentation">
              {header && (
                <span className="palette-group" role="presentation">
                  {header}
                </span>
              )}
              <div
                id={`${listId}-${n}`}
                role="option"
                aria-selected={n === current}
                className={n === current ? 'palette-item is-active' : 'palette-item'}
                onMouseMove={() => n !== current && setActive(n)}
                onClick={() => {
                  close()
                  item.run()
                }}
              >
                {item.customer ? (
                  <Avatar name={item.customer.name} id={item.customer.id} kind="customer" size="sm" />
                ) : item.dot ? (
                  <span className="palette-icon">
                    <span className={`badge-dot dot-${item.dot}`} />
                  </span>
                ) : (
                  <span className="palette-icon">{item.icon && <Icon name={item.icon} size={16} />}</span>
                )}
                <span className="palette-label">{item.label}</span>
                {item.customer && item.dot && <span className={`badge badge-${item.dot} palette-badge`}>{STATUS_LABEL[item.dot as Contact['status']]}</span>}
                {item.hint && (item.hint.length <= 2 ? <kbd>{item.hint}</kbd> : <span className="palette-hint">{item.hint}</span>)}
              </div>
            </li>
          )
        })}
        {items.length === 0 && (
          <li className="palette-empty" role="presentation">
            {searching && isFetching ? 'Searching…' : `Nothing matches “${query.trim()}”.`}
          </li>
        )}
      </ul>
      <div className="palette-foot" aria-hidden="true">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> to move
        </span>
        <span>
          <kbd>Enter</kbd> to open
        </span>
        <span>
          <kbd>{MOD_KEY}</kbd> + <kbd>K</kbd> anywhere
        </span>
      </div>
    </dialog>
  )
}
