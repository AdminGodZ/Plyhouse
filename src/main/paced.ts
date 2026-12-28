import type { EngineLine } from '../shared/types'

/** The window changes what it shows a few times a second. More messages only keep it busy. */
const EVERY_MS = 50

/**
 * Passes on an engine's first line of each rank at once, and after that only the newest one now and
 * then. `end` passes on what is left.
 */
export function paced(emit: (line: EngineLine) => void): {
  next: (line: EngineLine) => void
  end: () => void
} {
  const started = new Set<number>()
  const waiting = new Map<number, EngineLine>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const end = (): void => {
    clearTimeout(timer)
    timer = undefined
    for (const line of waiting.values()) emit(line)
    waiting.clear()
  }
  const next = (line: EngineLine): void => {
    if (!started.has(line.multipv)) {
      started.add(line.multipv)
      emit(line)
      return
    }
    waiting.set(line.multipv, line)
    timer ??= setTimeout(end, EVERY_MS)
  }
  return { next, end }
}
