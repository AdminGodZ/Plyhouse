/** An id for a request to the main process. */
export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** What went wrong, without Electron's own words before an error from the main process. */
export function messageOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']*': (?:\w*Error: )?/,
    ''
  )
}

export function isCancelled(error: unknown): boolean {
  return /cancel/i.test(messageOf(error))
}
