import { useEffect } from 'react'

/** The text field that had the cursor last. */
let latest: Element | null = null
document.addEventListener('focusin', ({ target }) => {
  if (target instanceof Element && target.matches('input, textarea')) latest = target
})

/**
 * For text fields. When a field goes, its text cursor stays behind and slows down every frame, the
 * more there is on the page.
 */
export function useDropCursor(): void {
  useEffect(
    () => () => {
      // Clearing makes the browser lay out the page, so only when there is something to clear.
      if (!latest || latest.isConnected) return
      latest = null
      window.getSelection()?.removeAllRanges()
    },
    []
  )
}
