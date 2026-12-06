import { useEffect, useState } from 'react'

interface Tip {
  text: string
  /** Keyboard shortcut, shown as a key chip (data-tip-key). */
  keys?: string
  top: number
  left: number
  below: boolean
}

/**
 * One tooltip for the whole app: any element with data-tip="…" shows it on hover and on
 * keyboard focus. It is drawn fixed to the viewport, so table cells cannot clip it.
 * The text is for sighted users; elements also carry an aria-label or visible text.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null)

  useEffect(() => {
    let timer = 0
    const show = (target: EventTarget | null, delay: number) => {
      const el = (target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null
      window.clearTimeout(timer)
      if (!el) return setTip(null)
      timer = window.setTimeout(() => {
        const r = el.getBoundingClientRect()
        const below = r.top < 56
        setTip({ text: el.dataset.tip ?? '', keys: el.dataset.tipKey, left: Math.min(Math.max(r.left + r.width / 2, 150), window.innerWidth - 150), top: below ? r.bottom + 8 : r.top - 8, below })
      }, delay)
    }
    const over = (e: MouseEvent) => show(e.target, 350)
    const focus = (e: FocusEvent) => {
      if ((e.target as HTMLElement).matches?.(':focus-visible')) show(e.target, 0)
    }
    const hide = () => {
      window.clearTimeout(timer)
      setTip(null)
    }
    document.addEventListener('mouseover', over)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', hide)
    document.addEventListener('mousedown', hide)
    window.addEventListener('scroll', hide, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('mouseover', over)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('mousedown', hide)
      window.removeEventListener('scroll', hide, true)
    }
  }, [])

  if (!tip || !tip.text) return null
  return (
    <div className={tip.below ? 'tooltip below' : 'tooltip'} role="tooltip" style={{ top: tip.top, left: tip.left }}>
      <span>{tip.text}</span>
      {tip.keys && (
        <span className="tooltip-keys">
          {tip.keys.split(' ').map((k) => (
            <kbd key={k}>{k}</kbd>
          ))}
        </span>
      )}
    </div>
  )
}
