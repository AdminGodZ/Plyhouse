// The side you view the boards from. White has the light page and Black the dark one, so the side is
// the color scheme: the system's, or the one chosen in the header. global.css turns the boards with it.
import { isCalm } from './motion'

export const SIDE_CHANGED = 'plyhouse:side'

const root = document.documentElement

export const isFlipped = (): boolean =>
  getComputedStyle(root).getPropertyValue('--flip').trim() === '1'

const announce = (): boolean => document.dispatchEvent(new Event(SIDE_CHANGED))

export function chooseSide(side: 'w' | 'b'): void {
  const change = (): void => {
    root.dataset.theme = side === 'b' ? 'dark' : 'light'
    announce()
  }
  if ('startViewTransition' in document && !isCalm()) document.startViewTransition(change)
  else change()
  try {
    localStorage.setItem('plyhouse-side', side)
  } catch {
    // Private windows can refuse storage. The side then lasts until the page closes.
  }
}

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', announce)
