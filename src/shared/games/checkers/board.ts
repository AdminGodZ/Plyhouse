/**
 * Board, position and PDN FEN for American (English) checkers, 8×8 draughts.
 *
 * The 32 dark squares are numbered 1–32 as in standard notation: square 1 is b8, square 4 is
 * h8, square 5 is a7 and square 32 is g1. Black starts on 1–12, moves first and moves down the
 * board (towards 29–32); White starts on 21–32 and moves up (towards 1–4).
 *
 * The FEN text matches Regicide (src/position.cpp) exactly: `B:W21,22,…:B1,2,…`, side to move
 * first, then White's pieces and then Black's, each in square order, kings prefixed with `K`.
 */

import { quoted } from '../../game-file'

export type CheckersColor = 'black' | 'white'

export interface CheckersPiece {
  readonly color: CheckersColor
  readonly king: boolean
}

export interface CheckersPosition {
  /** The side to move. */
  readonly turn: CheckersColor
  /** 32 entries: `squares[n - 1]` holds the piece on square n, or null. */
  readonly squares: readonly (CheckersPiece | null)[]
}

export const START_FEN = 'B:W21,22,23,24,25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8,9,10,11,12'

/** Shared piece values, so positions can compare pieces by identity. */
export const PIECES = {
  blackMan: Object.freeze({ color: 'black', king: false }),
  blackKing: Object.freeze({ color: 'black', king: true }),
  whiteMan: Object.freeze({ color: 'white', king: false }),
  whiteKing: Object.freeze({ color: 'white', king: true })
} as const satisfies Record<string, CheckersPiece>

export function piece(color: CheckersColor, king: boolean): CheckersPiece {
  if (color === 'black') return king ? PIECES.blackKing : PIECES.blackMan
  return king ? PIECES.whiteKing : PIECES.whiteMan
}

export const opponent = (color: CheckersColor): CheckersColor =>
  color === 'black' ? 'white' : 'black'

/** The piece on square n (1–32), or null. */
export function pieceAt(position: CheckersPosition, square: number): CheckersPiece | null {
  return position.squares[square - 1] ?? null
}

/** The row a man of this colour is crowned on: 1–4 for White, 29–32 for Black. */
export function isCrowningSquare(color: CheckersColor, square: number): boolean {
  return color === 'white' ? square <= 4 : square >= 29
}

// Directions in Regicide's order (src/types.hpp): 0 up-left, 1 up-right, 2 down-left,
// 3 down-right, where "up" is towards rank 8 (squares 1–4) and "left" towards the a-file.
// White men move in directions 0 and 1, Black men in 2 and 3, kings in all four.
const STEPS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1]
] as const

/** NEIGHBOR[n][d]: the square next to square n in direction d, or 0 off the board. */
export const NEIGHBOR: readonly (readonly number[])[] = Array.from({ length: 33 }, (_, n) => {
  if (n === 0) return [0, 0, 0, 0]
  // Row 0 is rank 8 (squares 1–4, on files b, d, f, h); row 7 is rank 1.
  const row = (n - 1) >> 2
  const col = 2 * ((n - 1) & 3) + (row % 2 === 0 ? 1 : 0)
  return STEPS.map(([dr, dc]) => {
    const r = row + dr
    const c = col + dc
    return r >= 0 && r < 8 && c >= 0 && c < 8 ? r * 4 + (c >> 1) + 1 : 0
  })
})

/**
 * Squares in Regicide's internal bit order (a1 first, rank by rank up the board). Iterating in
 * this order makes the move lists come out in the same order as Regicide's `moves` command.
 */
export const ENGINE_ORDER: readonly number[] = Array.from({ length: 32 }, (_, i) => {
  const row = 7 - (i >> 2)
  return row * 4 + (i & 3) + 1
})

export function startPosition(): CheckersPosition {
  return parseFen(START_FEN)
}

interface Listed {
  king: boolean
  first: number
  last: number
}

function readListed(token: string): Listed | null {
  const match = /^([Kk]?)(\d{1,2})(?:-(\d{1,2}))?$/.exec(token)
  if (!match) return null
  const first = Number(match[2])
  return { king: match[1] !== '', first, last: match[3] === undefined ? first : Number(match[3]) }
}

/** Every single piece as toFen writes it. Studies hold thousands of them. */
const PIECE_TEXTS = new Map(
  Array.from({ length: 32 }, (_, i) => [`${i + 1}`, `K${i + 1}`])
    .flat()
    .map((text) => [text, readListed(text)!])
)

/**
 * Parses a PDN FEN such as `B:W21,22:B1,K30`. Accepts what Regicide accepts (either letter case,
 * spaces around squares, ranges like `21-32` or `K1-3`, fields in any order) plus a trailing
 * period, and additionally rejects positions Regicide would take but that cannot occur: a square
 * listed twice, more than 12 pieces of a side, or a man on the row it would have been crowned on.
 * Throws an Error describing the problem.
 */
export function parseFen(fen: string): CheckersPosition {
  const fields = fen.trim().replace(/\.$/, '').split(':')
  const turnField = fields[0].trim().toUpperCase()
  if (turnField !== 'B' && turnField !== 'W')
    throw new Error(`Invalid FEN "${quoted(fen)}": it must start with the side to move, B or W.`)
  const squares: (CheckersPiece | null)[] = Array(32).fill(null)
  const counts = { black: 0, white: 0 }
  for (const raw of fields.slice(1)) {
    const field = raw.trim()
    if (!field) continue
    const letter = field[0].toUpperCase()
    if (letter !== 'B' && letter !== 'W')
      throw new Error(`Invalid FEN "${quoted(fen)}": a piece list must start with B or W.`)
    const color: CheckersColor = letter === 'B' ? 'black' : 'white'
    for (const rawToken of field.slice(1).split(',')) {
      const token = rawToken.trim()
      if (!token) continue
      const listed = PIECE_TEXTS.get(token) ?? readListed(token)
      if (!listed) throw new Error(`Invalid FEN "${quoted(fen)}": cannot read "${quoted(token)}".`)
      const { king, first, last } = listed
      if (first < 1 || last > 32 || first > last)
        throw new Error(
          `Invalid FEN "${quoted(fen)}": squares run from 1 to 32 ("${quoted(token)}").`
        )
      for (let square = first; square <= last; square++) {
        if (squares[square - 1])
          throw new Error(`Invalid FEN "${quoted(fen)}": square ${square} is listed twice.`)
        if (!king && isCrowningSquare(color, square))
          throw new Error(
            `Invalid FEN "${quoted(fen)}": a ${color} man on square ${square} would have been crowned.`
          )
        squares[square - 1] = piece(color, king)
        counts[color]++
      }
    }
  }
  for (const color of ['black', 'white'] as const)
    if (counts[color] > 12)
      throw new Error(
        `Invalid FEN "${quoted(fen)}": ${color} has ${counts[color]} pieces (at most 12).`
      )
  return { turn: turnField === 'B' ? 'black' : 'white', squares }
}

/** The PDN FEN of a position, exactly as Regicide's `Position::fen()` writes it. */
export function toFen(position: CheckersPosition): string {
  const list = (color: CheckersColor): string =>
    position.squares
      .map((p, i) => (p?.color === color ? (p.king ? 'K' : '') + (i + 1) : ''))
      .filter(Boolean)
      .join(',')
  return `${position.turn === 'black' ? 'B' : 'W'}:W${list('white')}:B${list('black')}`
}
