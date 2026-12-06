import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAppSelector } from '../app/hooks'
import { Icon } from '../components/Icon'
import { selectIsTeamLead } from '../features/auth/authSlice'
import { PHONE_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import { resetDemoData, simulateColleagueEdit } from './handlers'

export const DEMO_GUIDE_EVENT = 'demo-guide:open'
const DONE_KEY = 'ccc-tour-done'
const DEMO_CUSTOMER = 583 // Orlo Rice: an agent's customer with a full history

interface Step {
  /** Where the step happens. */
  route?: string
  /** What to light up. Several selectors: the first one on screen wins (desktop, then phone). */
  target?: string
  title: string
  /** Text, or text that depends on who is signed in and on the layout. */
  body: string | ((c: Ctx) => string)
  /** Runs when the step opens: the tour does the clicking, the visitor watches. */
  enter?: () => void | Promise<void>
  /** Runs when the step is left. */
  leave?: () => void
  /** A button inside the card that performs the step's action. */
  action?: { label: string; run: () => void | Promise<void> }
}

interface Ctx {
  lead: boolean
  phone: boolean
}

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms))

async function waitFor(selector: string, ms = 4000): Promise<HTMLElement | null> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const el = firstVisible(selector)
    if (el) return el
    await wait(80)
  }
  return null
}

function firstVisible(selector: string): HTMLElement | null {
  for (const sel of selector.split('|')) {
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) return el
    }
  }
  return null
}

function pressEscape() {
  if (!document.querySelector('.status-menu')) return
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

/** Set a React-controlled <select> the way a person would, so React sees the change. */
function choose(select: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, value)
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Close the edit dialog the conflict left open (discarding the staged edit). */
function closeEditDialog() {
  document.querySelector<HTMLButtonElement>('dialog[open] .dialog-x')?.click()
  window.setTimeout(() => [...document.querySelectorAll<HTMLButtonElement>('dialog[open] .discard-bar button')].find((x) => /Discard/.test(x.textContent ?? ''))?.click(), 50)
}

let conflictPlayed = false

/** The edit conflict, played out: Noa edits, a colleague saves first, Noa saves. */
async function playConflict() {
  const edit = await waitFor('.identity-actions button[aria-pressed]')
  if (edit && edit.getAttribute('aria-pressed') !== 'true') edit.click()
  await waitFor('form label select')
  const select = [...document.querySelectorAll<HTMLLabelElement>('form label')].find((l) => l.textContent?.trim().startsWith('Status'))?.querySelector('select') ?? null
  if (select) {
    // A contacted customer moves to Active (or Resolved if already Active), never back to New.
    const next = select.value === 'active' ? 'resolved' : 'active'
    choose(select, next)
  }
  await wait(500)
  simulateColleagueEdit(DEMO_CUSTOMER)
  conflictPlayed = true
  await wait(400)
  const save = [...document.querySelectorAll<HTMLButtonElement>('form button[type="submit"]')].find((b) => /save/i.test(b.textContent ?? ''))
  save?.click()
  await waitFor('.conflict')
}

const STEPS: Step[] = [
  {
    route: '/contacts',
    title: 'Welcome to the live demo',
    body: (c) =>
      `${c.lead ? 'You are Tamar, the team lead: you see the whole team.' : 'You are Noa, an agent: you see your own customers.'} These are the real screens; the data lives in your browser, so nothing you do leaves this device. The tour clicks for you: press ${c.phone ? 'Next' : 'Next or the → key'}.`,
  },
  {
    route: '/contacts',
    target: '.status-strip',
    title: 'Your queue at a glance',
    body: (c) => `${c.lead ? 'Every customer on the team' : 'Every customer you own'}, counted by status. ${c.phone ? 'Tap' : 'Click'} a tile to see only those customers.`,
  },
  {
    route: '/contacts',
    target: '.filters',
    title: 'Find anyone, sort any way',
    body: (c) =>
      `Search by name, email, phone or company. Filter by ${c.lead ? 'agent, ' : ''}status or last contact, and sort by last contact, status, name or date${c.phone ? '' : ' (column headers sort too)'}. Here: customers quiet for two weeks, the ones worth a follow-up.`,
    enter: async () => {
      const contacted = (await waitFor('select[aria-label="Filter by last contact"]')) as HTMLSelectElement | null
      if (contacted) choose(contacted, 'quiet')
    },
    leave: () => {
      const contacted = document.querySelector<HTMLSelectElement>('select[aria-label="Filter by last contact"]')
      if (contacted) choose(contacted, '')
    },
  },
  {
    route: '/contacts',
    target: '.status-menu',
    title: 'Change a status in one click',
    body: (c) => `Each status says what it means. The change saves at once, and the confirmation has Undo. Every date is a label too: ${c.phone ? 'press' : 'hover'} one for the exact time.`,
    enter: async () => {
      // Wait for the list to settle (the previous step changed a filter), then open the menu.
      await wait(300)
      await waitFor('.table-wrap:not([inert]):not(.is-refreshing)')
      await wait(200)
      const pill = await waitFor('.table tbody tr:first-child .status-trigger|.rows li:first-child .status-trigger')
      if (!pill) return
      // The menu closes on scroll, so bring the row into view first, then open it.
      pill.scrollIntoView({ block: 'center' })
      await wait(250)
      pill.click()
    },
    leave: pressEscape,
  },
  {
    route: `/contacts/${DEMO_CUSTOMER}`,
    target: '.identity',
    title: 'Everything about the customer',
    body: (c) =>
      `Status, owner and contact details in one card. Call and Email open your phone or mail app and get the log ready. The arrows at the top move to the previous or next customer${c.phone ? '' : ' (J and K)'}.`,
  },
  {
    route: `/contacts/${DEMO_CUSTOMER}`,
    target: '.identity',
    title: 'Two people, one customer',
    body: 'The hard part of a shared console. Watch: you change the status while a colleague renames the company and saves first. Press Play.',
    action: { label: 'Play', run: playConflict },
  },
  {
    route: `/contacts/${DEMO_CUSTOMER}`,
    target: '.conflict',
    title: 'Nothing is lost',
    body: 'The save is stopped instead of overwriting the colleague. The panel shows exactly what changed on each side; "Keep mine" merges both, then Save.',
    enter: async () => {
      if (!document.querySelector('.conflict')) await playConflict()
    },
    leave: closeEditDialog,
  },
  {
    route: `/contacts/${DEMO_CUSTOMER}`,
    target: 'form[aria-label="Add interaction"]',
    title: 'Log what happened',
    body: (c) =>
      `Pick the type, write a line, ${c.phone ? 'tap Add interaction' : 'press Ctrl+Enter'}. A retry after a network drop can never log the same call twice. Below it, the whole history, grouped by day.`,
  },
  {
    route: '/contacts',
    target: '.jump|.menu-toggle',
    title: 'Jump anywhere',
    body: (c) =>
      `${c.phone ? 'Open the menu and tap Jump to' : 'Press Ctrl+K (⌘K on a Mac) on any screen'} to open any customer by name, email or phone, or to run any action: new contact, filters, theme.`,
  },
  {
    route: '/contacts',
    target: '.theme-switch|.menu-toggle',
    title: 'That is the tour',
    body: (c) =>
      `Light or dark: the switch follows your system until you flip it. ${c.lead ? 'Sign in as Noa, an agent, to see a personal queue.' : 'Sign in as Tamar, the team lead, for the whole team: unassigned customers, reassigning, archiving.'}${c.phone ? '' : ' Press ? for the keyboard shortcuts.'}`,
  },
]

interface Box {
  top: number
  left: number
  width: number
  height: number
}

/** Demo builds only: a guided tour that drives the real app, step by step. */
export function DemoPanel() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [step, setStep] = useState<number | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  const [busy, setBusy] = useState(false)
  // A modal dialog (the edit form) sits above the page; the tour card then goes inside it so
  // it stays visible and clickable.
  const [host, setHost] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (step === null) return
    let frame = 0
    const watch = () => {
      const open = document.querySelector<HTMLElement>('dialog[open]')
      setHost((h) => (h === open ? h : open))
      frame = window.requestAnimationFrame(watch)
    }
    frame = window.requestAnimationFrame(watch)
    return () => window.cancelAnimationFrame(frame)
  }, [step])
  const signedIn = pathname !== '/login'
  const isLead = useAppSelector(selectIsTeamLead)
  const isPhone = useMediaQuery(PHONE_QUERY)

  const start = useCallback(() => setStep(0), [])
  useEffect(() => {
    window.addEventListener(DEMO_GUIDE_EVENT, start)
    return () => window.removeEventListener(DEMO_GUIDE_EVENT, start)
  }, [start])

  // The first visit after signing in starts the tour once.
  useEffect(() => {
    if (!signedIn) return
    try {
      if (localStorage.getItem(DONE_KEY)) return
      localStorage.setItem(DONE_KEY, '1')
    } catch {
      return
    }
    const t = window.setTimeout(start, 600)
    return () => window.clearTimeout(t)
  }, [signedIn, start])

  const current = step === null ? null : STEPS[step]
  const closing = useRef(false)

  // Enter a step: go to its page, run its action, find its target. (navigate changes on every
  // location change; through a ref, a visitor's own click is never undone by the tour.)
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  useEffect(() => {
    if (!current) return
    let alive = true
    void (async () => {
      setBox(null)
      if (current.route && window.location.pathname !== current.route) navigateRef.current(current.route)
      if (current.enter) {
        setBusy(true)
        await current.enter()
        if (alive) setBusy(false)
      }
      if (current.target) {
        const el = await waitFor(current.target)
        if (alive && el) {
          const r = el.getBoundingClientRect()
          if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        }
      }
    })()
    return () => {
      alive = false
      // Closing the tour leaves the screen as it is (the visitor may want to look around).
      if (!closing.current) current.leave?.()
      closing.current = false
    }
  }, [current])

  // Follow the target while the page moves.
  useLayoutEffect(() => {
    if (!current?.target) return
    let frame = 0
    const track = () => {
      const el = firstVisible(current.target!)
      if (el) {
        const r = el.getBoundingClientRect()
        setBox((b) => (b && b.top === r.top && b.left === r.left && b.width === r.width && b.height === r.height ? b : { top: r.top, left: r.left, width: r.width, height: r.height }))
      }
      frame = window.requestAnimationFrame(track)
    }
    frame = window.requestAnimationFrame(track)
    return () => window.cancelAnimationFrame(frame)
  }, [current])

  const close = useCallback(() => {
    closing.current = true
    setStep(null)
    // Leave the demo as it was: no edit dialog left open, Orlo Rice's company back as before.
    if (conflictPlayed) {
      closeEditDialog()
      simulateColleagueEdit(DEMO_CUSTOMER)
      conflictPlayed = false
    }
  }, [])
  const next = useCallback(() => {
    if (step !== null && step + 1 >= STEPS.length) close()
    else setStep((s) => (s === null ? null : s + 1))
  }, [step, close])
  const back = useCallback(() => setStep((s) => (s === null || s === 0 ? s : s - 1)), [])

  useEffect(() => {
    if (step === null) return
    const onKey = (e: KeyboardEvent) => {
      if (!e.isTrusted) return // the tour's own key presses (closing a menu) must not move it
      // Keys meant for the app (typing, a menu, the palette or a dialog) are not the tour's.
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (document.querySelector('.status-menu, dialog[open]')) return
      if (e.key === 'ArrowRight' && !busy) next()
      else if (e.key === 'ArrowLeft' && !busy) back()
      else if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, busy, next, back, close])

  if (!signedIn || step === null || !current) return null

  const pad = 8
  // The spotlight, clipped to the window (a long history can be taller than the screen).
  const hole = current.target && box
    ? (() => {
        const top = Math.max(box.top - pad, 4)
        const bottom = Math.min(box.top + box.height + pad, window.innerHeight - 4)
        return { top, left: box.left - pad, width: box.width + pad * 2, height: Math.max(bottom - top, 0) }
      })()
    : null
  // The card goes below the spotlight, else above it, else in the bottom corner; centred without one.
  const cardW = Math.min(380, window.innerWidth - 24)
  const cardH = 250
  let cardStyle: React.CSSProperties = { width: cardW }
  if (hole) {
    const left = Math.min(Math.max(hole.left, 12), window.innerWidth - cardW - 12)
    const below = hole.top + hole.height + 12
    if (window.innerHeight - below >= cardH) cardStyle = { ...cardStyle, top: below, left }
    else if (hole.top - 12 >= cardH) cardStyle = { ...cardStyle, bottom: window.innerHeight - hole.top + 12, left }
    else cardStyle = { ...cardStyle, bottom: 16, right: 16 }
  } else {
    cardStyle = { ...cardStyle, top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }
  }

  return createPortal(
    <div className="tour" aria-live="polite">
      {hole ? <div className="tour-hole" style={hole} /> : <div className="tour-dim" />}
      <section className="tour-card" style={cardStyle} role="dialog" aria-label="Demo tour">
        <div className="tour-top">
          <span className="tour-count">
            Step {step + 1} of {STEPS.length}
          </span>
          <button type="button" className="demo-close" aria-label="Close the tour" onClick={close}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="tour-progress" aria-hidden="true">
          <span style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
        </div>
        <h2>{current.title}</h2>
        <p>{typeof current.body === 'string' ? current.body : current.body({ lead: isLead, phone: isPhone })}</p>
        {step === STEPS.length - 1 && (
          <button
            type="button"
            className="btn-link small tour-reset"
            onClick={() => {
              resetDemoData()
              window.location.reload()
            }}
          >
            Reset the demo data
          </button>
        )}
        <div className="tour-actions">
          {step > 0 ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={back} disabled={busy}>
              Back
            </button>
          ) : (
            <span />
          )}
          {current.action ? (
            <button
              type="button"
              className="btn btn-sm tour-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                await current.action!.run()
                setBusy(false)
                next()
              }}
            >
              <Icon name="arrow" size={14} />
              {busy ? 'Playing…' : current.action.label}
            </button>
          ) : (
            <button type="button" className="btn btn-sm tour-primary" onClick={step === STEPS.length - 1 ? close : next} disabled={busy}>
              {step === 0 ? 'Start the tour' : step === STEPS.length - 1 ? 'Done' : 'Next'}
            </button>
          )}
        </div>
      </section>
    </div>,
    host ?? document.body,
  )
}
