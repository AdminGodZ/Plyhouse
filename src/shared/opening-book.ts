import { OPENING_BOOK } from './opening-book-data'

/**
 * The opening positions as they ship, see scripts/build-opening-book.ts. In order, a position shares
 * most of its ranks with the one before, so only the others are stored: a sixth of the size.
 */
export interface PackedOpeningBook {
  /** Every rank that occurs, and everything that follows the ranks, such as `w KQkq -`. */
  parts: string
  /** Two digits for which parts of a position are new, then two for each of them. */
  changes: string
}
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const RANKS = 8

export function packOpeningBook(positions: Iterable<string>): PackedOpeningBook {
  const numbers = new Map<string, number>()
  let changes = ''
  const write = (number: number): void => {
    if (number >= 4096) throw new Error('This book needs another format.')
    changes += DIGITS[number >> 6] + DIGITS[number & 63]
  }
  let before: string[] = []
  for (const position of [...positions].sort()) {
    const parts = position.replace(' ', '/').split('/')
    write(parts.reduce((mask, part, i) => mask + (part === before[i] ? 0 : 1 << i), 0))
    for (const [i, part] of parts.entries()) {
      if (part === before[i]) continue
      if (!numbers.has(part)) numbers.set(part, numbers.size)
      write(numbers.get(part)!)
    }
    before = parts
  }
  return { parts: [...numbers.keys()].join('/'), changes }
}

export function unpackOpeningBook({ parts, changes }: PackedOpeningBook): Set<string> {
  const known = parts.split('/')
  const digits = new Map(Array.from(DIGITS, (digit, value) => [digit, value]))
  let at = 0
  const read = (): number => digits.get(changes[at++])! * 64 + digits.get(changes[at++])!
  const positions = new Set<string>()
  const position: string[] = []
  while (at < changes.length) {
    const mask = read()
    for (let i = 0; i <= RANKS; i++) if (mask & (1 << i)) position[i] = known[read()]
    positions.add(position.slice(0, RANKS).join('/') + ' ' + position[RANKS])
  }
  return positions
}

let positions: Set<string> | undefined
/** Whether opening theory knows this position, given as a FEN without its move counters. */
export function isOpeningPosition(position: string): boolean {
  // Only reviews ask, so a start doesn't unpack the book.
  positions ??= unpackOpeningBook(OPENING_BOOK)
  return positions.has(position)
}
