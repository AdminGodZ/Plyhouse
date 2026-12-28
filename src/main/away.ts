import type { BrowserWindow } from 'electron'

/** Out of sight for this long, nobody is waiting to look at the window again. */
export const AWAY_MS = 60_000
const CHECK_MS = 20_000

/**
 * Tells once a window has been minimized or hidden for a minute, and as soon as it is back. A window
 * that is only covered by another one still counts as visible. macOS reports both in the same way,
 * so this looks at the window from time to time instead of waiting for the event.
 */
export function watchAway(window: BrowserWindow, tell: (away: boolean) => void): void {
  let since: number | undefined
  let away = false
  const check = (): void => {
    const visible = window.isVisible() && !window.isMinimized()
    since = visible ? undefined : (since ?? Date.now())
    const next = since !== undefined && Date.now() - since >= AWAY_MS
    if (next !== away) tell((away = next))
  }
  const timer = setInterval(check, CHECK_MS)
  window.on('show', check)
  window.on('restore', check)
  window.on('focus', check)
  window.on('closed', () => clearInterval(timer))
}
