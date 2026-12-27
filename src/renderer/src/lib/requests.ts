/** An id for a request to the main process. */
export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isCancelled(error: unknown): boolean {
  return /cancel/i.test(messageOf(error))
}
