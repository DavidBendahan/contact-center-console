import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { useCompanySuggestionsQuery } from '../features/contacts/contactsApi'
import { useDebouncedValue } from '../lib/useDebouncedValue'
import { Icon } from './Icon'

interface Props {
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
}

/**
 * The contact form's Company field: pick a company already in use (searched on the server,
 * by the start of its name), or keep what you typed as a new one. Company stays plain text
 * on the contact; this only stops "Acme", "ACME Ltd" and "Acme ltd." from drifting apart.
 * Keyboard: arrows move, Enter picks, Esc closes the list (not the dialog), Tab leaves.
 */
export function CompanyCombobox({ label, value, onChange, error }: Props) {
  const id = useId()
  const listId = `${id}-list`
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const typed = value.trim()
  const search = useDebouncedValue(typed, 200)
  const { data: names = [], isFetching, isError } = useCompanySuggestionsQuery(search, { skip: !open })
  const exact = names.some((n) => n.toLocaleLowerCase() === typed.toLocaleLowerCase())
  const offerNew = typed !== '' && !exact && search === typed && !isFetching
  const options: { kind: 'name' | 'new'; text: string }[] = [
    ...names.map((n) => ({ kind: 'name' as const, text: n })),
    ...(offerNew ? [{ kind: 'new' as const, text: typed }] : []),
  ]
  const fieldRef = useRef<HTMLDivElement>(null)
  // The list is fixed to the viewport, under the field (or above it near the bottom), so the
  // scrolling dialog around the form cannot clip it. It follows scrolling and resizing.
  const [place, setPlace] = useState<CSSProperties>({})
  useEffect(() => {
    if (!open) return
    const update = () => {
      const r = fieldRef.current?.getBoundingClientRect()
      if (!r) return
      const below = window.innerHeight - r.bottom
      setPlace(
        below < 220 && r.top > below
          ? { position: 'fixed', left: r.left, width: r.width, bottom: window.innerHeight - r.top + 4 }
          : { position: 'fixed', left: r.left, width: r.width, top: r.bottom + 4 },
      )
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  function pick(i: number) {
    const option = options[i]
    if (!option) return
    onChange(option.text)
    setOpen(false)
    setActive(-1)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) setOpen(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((a) => (options.length === 0 ? -1 : (a + step + options.length) % options.length))
    } else if (e.key === 'Enter' && open && active >= 0) {
      e.preventDefault() // pick, do not submit the form
      pick(active)
    } else if (e.key === 'Escape' && open) {
      // Close the list only: the dialog around the form must not see this Esc.
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      setActive(-1)
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  const start = (text: string) => {
    const n = typed.length
    return n > 0 && text.toLocaleLowerCase().startsWith(typed.toLocaleLowerCase()) ? (
      <>
        <b>{text.slice(0, n)}</b>
        {text.slice(n)}
      </>
    ) : (
      text
    )
  }

  return (
    <div className="combo">
      <label htmlFor={id}>{label}</label>
      <div className="combo-field" ref={fieldRef}>
        <Icon name="building" size={16} className="combo-icon" />
        <input
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={!!error}
          autoComplete="off"
          placeholder="Search or add a company"
          maxLength={255}
          value={value}
          onChange={(e) => {
            onChange(e.target.value)
            setOpen(true)
            setActive(-1)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
      </div>
      {open && (options.length > 0 || isFetching || isError) && (
        <ul className="combo-list" id={listId} role="listbox" aria-label="Companies" style={place}>
          {options.map((o, i) => (
            <li
              key={`${o.kind}:${o.text}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`combo-option${i === active ? ' is-active' : ''}${o.kind === 'new' ? ' combo-new' : ''}`}
              // Keep focus in the field while choosing with the mouse.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(i)}
              onClick={() => pick(i)}
            >
              {o.kind === 'new' ? (
                <>
                  <Icon name="plus" size={14} />
                  <span>
                    New company <b>“{o.text}”</b>
                  </span>
                </>
              ) : (
                <>
                  <Icon name="building" size={14} />
                  <span>{start(o.text)}</span>
                  {o.text === value && <Icon name="check" size={14} className="combo-check" />}
                </>
              )}
            </li>
          ))}
          {isFetching && options.length === 0 && <li className="combo-note">Searching…</li>}
          {isError && <li className="combo-note">Suggestions unavailable. You can still type a company.</li>}
        </ul>
      )}
      {error && <span className="field-error">{error}</span>}
    </div>
  )
}
