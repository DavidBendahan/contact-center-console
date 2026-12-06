import { setTheme, useTheme, type ThemeChoice } from '../lib/theme'
import { Icon, type IconName } from './Icon'

const OPTIONS: { value: ThemeChoice; label: string; icon: IconName }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'system', label: 'System', icon: 'monitor' },
]

/** Light, dark or follow the system. Remembered on this device. */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const theme = useTheme()
  return (
    <div className={compact ? 'theme-toggle compact' : 'theme-toggle'} role="radiogroup" aria-label="Theme">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={theme === o.value}
          aria-label={`${o.label} theme`}
          title={`${o.label} theme`}
          className="theme-option"
          onClick={() => setTheme(o.value)}
        >
          <Icon name={o.icon} size={16} />
          {!compact && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  )
}
