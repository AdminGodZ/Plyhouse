export type ShortcutAction = 'import' | 'new' | 'first' | 'previous' | 'next' | 'last' | 'flip'

/** The parts of a KeyboardEvent the global shortcuts read. */
export interface ShortcutKey {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  defaultPrevented: boolean
  target: { isContentEditable?: boolean; tagName?: string } | null
}

const NAVIGATION: Record<string, ShortcutAction> = {
  arrowleft: 'previous',
  arrowright: 'next',
  arrowup: 'first',
  home: 'first',
  arrowdown: 'last',
  end: 'last',
  f: 'flip'
}

/**
 * The window-level shortcut a key press triggers, if any. Keys a focused control
 * already handled (a slider stepping, tabs moving focus, a select opening) mark
 * the event defaultPrevented and must not also move through the game.
 */
export function shortcutFor(event: ShortcutKey, page: 'home' | 'workspace'): ShortcutAction | null {
  if (event.defaultPrevented) return null
  const target = event.target
  if (
    target &&
    (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName ?? ''))
  )
    return null
  const mod = event.metaKey || event.ctrlKey
  const key = event.key.toLowerCase()
  if (mod && !event.altKey && !event.shiftKey)
    return key === 'o' ? 'import' : key === 'n' ? 'new' : null
  if (page === 'home' || mod || event.altKey || event.shiftKey) return null
  return NAVIGATION[key] ?? null
}
