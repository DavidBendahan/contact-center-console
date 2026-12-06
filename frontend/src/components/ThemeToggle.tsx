import { setTheme, useIsDark } from '../lib/theme'
import { Icon } from './Icon'

/**
 * One switch: sun on the left, moon on the right. Until it is flipped the app follows the
 * operating system (the switch shows what the system chose); flipping it sets light or dark
 * for this browser. "Theme follows the system" in the Ctrl+K palette goes back to automatic.
 */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const dark = useIsDark()
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark theme"
      className={compact ? 'theme-switch compact' : 'theme-switch'}
      data-tip={dark ? 'Switch to light' : 'Switch to dark'}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
    >
      <span className="theme-switch-track" aria-hidden="true">
        <Icon name="sun" size={13} className="theme-switch-sun" />
        <Icon name="moon" size={13} className="theme-switch-moon" />
        <span className="theme-switch-knob">
          <Icon name={dark ? 'moon' : 'sun'} size={12} />
        </span>
      </span>
      {!compact && <span className="theme-switch-text">{dark ? 'Dark' : 'Light'}</span>}
    </button>
  )
}
