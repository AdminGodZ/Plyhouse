import { createHash } from 'node:crypto'
import { parseFen, toFen } from '../shared/games/checkers'

/** Stands for a text in the book. It's long enough to take no position for another by chance. */
export function bookNumber(text: string): number {
  return createHash('sha256').update(text).digest().readUIntBE(0, 5)
}

/** Numbers in ascending order, each as its distance to the one before, 7 bits per byte. */
export function packNumbers(numbers: Iterable<number>): string {
  const bytes: number[] = []
  let last = 0
  for (const number of [...new Set(numbers)].sort((a, b) => a - b)) {
    let distance = number - last
    for (; distance > 127; distance = Math.floor(distance / 128)) bytes.push((distance % 128) + 128)
    bytes.push(distance)
    last = number
  }
  return Buffer.from(bytes).toString('base64')
}

function unpackNumbers(packed: string): Set<number> {
  const numbers = new Set<number>()
  let last = 0
  let distance = 0
  let scale = 1
  for (const byte of Buffer.from(packed, 'base64')) {
    distance += (byte % 128) * scale
    scale *= 128
    if (byte > 127) continue
    numbers.add((last += distance))
    distance = 0
    scale = 1
  }
  return numbers
}

/** The opening book as it ships, see scripts/build-checkers-book.ts. */
export interface PackedCheckersBook {
  /** The positions of the book, the start and those that its moves lead to. */
  positions: string
  /** Moves that lead from one of them to another and are not Book. */
  exceptions: string
}
interface CheckersBook {
  /** Whether the book has a position, as `toFen` writes it. */
  has: (fen: string) => boolean
  /** Whether a move from a position of the book stays in it. */
  isBook: (before: string, after: string) => boolean
}
export function openCheckersBook(packed: PackedCheckersBook): CheckersBook {
  const positions = unpackNumbers(packed.positions)
  const exceptions = unpackNumbers(packed.exceptions)
  const has = (fen: string): boolean => positions.has(bookNumber(fen))
  return {
    has,
    isBook: (before, after) => has(after) && !exceptions.has(bookNumber(`${before} ${after}`))
  }
}

let shipped: Promise<CheckersBook> | undefined

/** How many moves from the start of a game are known opening moves, given its positions. */
export async function checkersBookMoves(fens: string[]): Promise<number> {
  // Only a review needs the book, so the app doesn't load it when it starts.
  shipped ??= import('./checkers-book-data').then((data) => openCheckersBook(data.CHECKERS_BOOK))
  const { has, isBook } = await shipped
  const positions = fens.map((fen) => toFen(parseFen(fen)))
  // A game can start from any position.
  if (!has(positions[0])) return 0
  const end = positions.findIndex((fen, i) => i > 0 && !isBook(positions[i - 1], fen))
  return (end < 0 ? positions.length : end) - 1
}
