import { useEffect, useRef, useState } from 'react'

type Theme = 'light' | 'dark'
type Props = {
  name?: string
  onEdit?: () => void
  onSecurity?: () => void
  onAbout?: () => void
  onCredits?: () => void
  onSignOut?: () => void
  shareOnline?: boolean
  onShareOnline?: (enabled: boolean) => void
}

function Icon({ name }: { name: 'sun' | 'moon' | 'settings' }) {
  return <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'sun' && <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></>}
    {name === 'moon' && <path d="M20.9 13.1A9 9 0 0 1 10.9 3.1a9 9 0 1 0 10 10Z" />}
    {name === 'settings' && <><path d="m9.5 3-.6 2.3-2 .9-2.1-.9-2 3.4 1.8 1.5v2.4l-1.8 1.5 2 3.4 2.1-.9 2 .9.6 2.3h4l.6-2.3 2-.9 2.1.9 2-3.4-1.8-1.5v-2.4l1.8-1.5-2-3.4-2.1.9-2-.9-.6-2.3Z" /><circle cx="11.5" cy="11.4" r="3" /></>}
  </svg>
}

function initialTheme(): Theme {
  const saved = localStorage.getItem('message-me:theme-v2')
  return saved === 'light' || saved === 'dark' ? saved : 'light'
}

export default function TopBar({ name, onEdit, onSecurity, onAbout, onCredits, onSignOut, shareOnline, onShareOnline }: Props) {
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const [menuOpen, setMenuOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
  }, [theme])
  useEffect(() => {
    if (!menuOpen) return
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [menuOpen])
  function changeTheme(value: Theme) {
    setTheme(value)
    localStorage.setItem('message-me:theme-v2', value)
  }
  function action(callback?: () => void) {
    setMenuOpen(false)
    callback?.()
  }
  return <header className="top-bar">
    <div className="brand"><span className="brand-mark" aria-hidden="true">M</span><span>Message Me</span></div>
    <div className="top-actions">
    {name && <div className="profile-chip" title={name}>
      <span className="profile-chip-avatar" aria-hidden="true">{name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?'}</span>
      <span>{name}</span>
    </div>}
    <div className="theme-switch" role="group" aria-label="Color theme">
      <button type="button" aria-label="Light mode" title="Light mode" aria-pressed={theme === 'light'} onClick={() => changeTheme('light')}><Icon name="sun" /></button>
      <button type="button" aria-label="Dark mode" title="Dark mode" aria-pressed={theme === 'dark'} onClick={() => changeTheme('dark')}><Icon name="moon" /></button>
    </div>
    {onSignOut && <div className="settings-wrap" ref={menu}>
      <button type="button" className="settings-trigger" aria-label="Settings" aria-expanded={menuOpen} aria-controls="settings-menu" onClick={() => setMenuOpen(open => !open)}>
        <Icon name="settings" /><span>Settings</span>
      </button>
      {menuOpen && <div className="settings-menu" id="settings-menu">
        {name && <p className="settings-name">{name}</p>}
        {onShareOnline && <label className="settings-presence"><span>Share online status</span>
          <input type="checkbox" role="switch" checked={!!shareOnline} onChange={event => onShareOnline(event.target.checked)} />
        </label>}
        {onEdit && <button onClick={() => action(onEdit)}>Edit profile</button>}
        {onSecurity && <button onClick={() => action(onSecurity)}>Security details</button>}
        <button onClick={() => action(onAbout)}>About Message Me</button>
        {onCredits && <button onClick={() => action(onCredits)}>Developer credits</button>}
        <button className="signout-option" onClick={() => action(onSignOut)}>Sign out</button>
      </div>}
    </div>}
    </div>
  </header>
}
