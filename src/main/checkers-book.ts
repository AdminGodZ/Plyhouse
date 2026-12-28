import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { PIECES } from '../shared/games/checkers/board'
import {
  START_FEN,
  legalMoves,
  parseFen,
  playMove,
  toFen,
  type CheckersColor,
  type CheckersPosition
} from '../shared/games/checkers'

/** A move of the book: which of the legal ones it is, and the number of the position after it. */
export interface BookMove {
  move: number
  to: number
}
/**
 * The opening book as it ships, see scripts/build-checkers-book.ts. The start position is 0, and
 * every other has the next number when a move first leads to it, going through them in order.
 */
export interface PackedCheckersBook {
  /** A byte per move, and one for a position without any. */
  moves: string
  /** How far back a position is that was reached before: the high bytes, then the low ones. */
  links: string
}
const LAST = 16
const LINK = 32
const NONE = 15 + LAST

const pack = (bytes: number[]): string => brotliCompressSync(Buffer.from(bytes)).toString('base64')
const unpack = (packed: string): Buffer => brotliDecompressSync(Buffer.from(packed, 'base64'))

export function packCheckersBook(positions: BookMove[][]): PackedCheckersBook {
  const moves: number[] = []
  const links: number[] = []
  let next = 1
  for (const position of positions) {
    if (!position.length) moves.push(NONE)
    for (const [index, { move, to }] of position.entries()) {
      if (move >= 15 || next - to >= 65536) throw new Error('This book needs another format.')
      moves.push(move + (index === position.length - 1 ? LAST : 0) + (to < next ? LINK : 0))
      if (to < next) links.push(next - to)
      else next++
    }
  }
  return {
    moves: pack(moves),
    links: pack([...links.map((link) => link >> 8), ...links.map((link) => link & 255)])
  }
}

export class CheckersBook {
  /** Where the moves of each position start in the lists. */
  private first: number[] = [0]
  private move: number[] = []
  private to: number[] = []

  constructor(packed: PackedCheckersBook) {
    const links = unpack(packed.links)
    let next = 1
    let link = 0
    for (const byte of unpack(packed.moves)) {
      if (byte !== NONE) {
        this.move.push(byte & 15)
        this.to.push(
          byte & LINK ? next - (links[link] * 256 + links[link++ + links.length / 2]) : next++
        )
      }
      if (byte & LAST) this.first.push(this.move.length)
    }
  }
  /** The Book moves of a position. */
  moves(position: number): BookMove[] {
    const found: BookMove[] = []
    for (let i = this.first[position]; i < this.first[position + 1]; i++)
      found.push({ move: this.move[i], to: this.to[i] })
    return found
  }
  /** The number of a position that a game starts from, if the book has it. */
  async find(fen: string): Promise<number | undefined> {
    if (fen === START_FEN) return 0
    const wanted = parseFen(fen)
    const men = (color: CheckersColor): number =>
      wanted.squares.filter((piece) => piece?.color === color).length
    // With so few left, a position that was set up is no opening, and the search isn't worth it.
    if (men('black') < 7 || men('white') < 7) return undefined
    const positions: (CheckersPosition | undefined)[] = [parseFen(START_FEN)]
    for (let number = 0; number < this.first.length - 1; number++) {
      // Another turn for the app now and then: this can take a while.
      if (number % 1000 === 999) await new Promise((done) => setImmediate(done))
      const position = positions[number]
      positions[number] = undefined
      if (!position || !canLeadTo(position, wanted)) continue
      const same = position.squares.every((piece, i) => piece === wanted.squares[i])
      if (same && position.turn === wanted.turn) return number
      const [first, end] = [this.first[number], this.first[number + 1]]
      const legal = first < end ? legalMoves(position) : []
      for (let i = first; i < end; i++)
        if (this.to[i] > number) positions[this.to[i]] ??= playMove(position, legal[this.move[i]])
    }
    return undefined
  }
}

/** Men never go back, so there is no way to a position that has more of them behind a square. */
function canLeadTo(
  { squares: from }: CheckersPosition,
  { squares: to }: CheckersPosition
): boolean {
  const { blackMan, whiteMan } = PIECES
  let black = 0
  let white = 0
  for (let i = 0; i < 32; i++) {
    black += (from[i] === blackMan ? 1 : 0) - (to[i] === blackMan ? 1 : 0)
    white += (from[31 - i] === whiteMan ? 1 : 0) - (to[31 - i] === whiteMan ? 1 : 0)
    if (black < 0 || white < 0) return false
  }
  return true
}

let shipped: Promise<CheckersBook> | undefined

/** How many moves from the start of a game are known opening moves, given its positions. */
export async function checkersBookMoves(fens: string[]): Promise<number> {
  // Only a review needs the book, so the app doesn't load it when it starts.
  shipped ??= import('./checkers-book-data').then((data) => new CheckersBook(data.CHECKERS_BOOK))
  const book = await shipped
  const positions = fens.map((fen) => toFen(parseFen(fen)))
  // A game can start from any position.
  let at = await book.find(positions[0])
  for (let count = 0; at !== undefined; count++) {
    if (count === positions.length - 1) return count
    const before = parseFen(positions[count])
    const legal = legalMoves(before)
    at = book
      .moves(at)
      .find(({ move }) => toFen(playMove(before, legal[move])) === positions[count + 1])?.to
    if (at === undefined) return count
  }
  return 0
}
