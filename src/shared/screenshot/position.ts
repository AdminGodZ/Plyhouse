import { Chess, DEFAULT_POSITION, type Square } from 'chess.js'
import { setupPosition } from '../game'
import type { GameKind, Side } from '../types'
import { PIECES, type Reading } from './network'

export interface ScreenshotPosition {
  /** Missing for chess, as in a study. */
  kind?: GameKind
  /** A full FEN. When `problem` is set, the rules don't allow it and someone has to correct it. */
  fen: string
  problem?: string
  /** Whether the picture shows whose move it is. Otherwise it is a guess, in chess always White. */
  sideKnown: boolean
  /** The side at the bottom of the picture. */
  bottom: Side
  /** The same picture with the other side at the bottom. Only when `bottom` is a guess. */
  otherWay?: ScreenshotPosition
  /** The picture shows left and right swapped, as some checkers sites draw their board. */
  mirrored?: true
  /** Somebody held a checkers piece between the squares, so the position goes without it. */
  held?: true
  /** Squares that were hard to read. */
  unsure: string[]
}

/** A piece's score has to beat an empty or different square's by this much to count as sure. */
export const SURE = 3
/** From this score on, something on top of the board may hide what stands on a square. */
export const HIDDEN = -2
/** With more unsure squares than this, the picture isn't a position that Plyhouse can read. */
export const MAX_UNSURE = 16
/** From these scores on, a square may belong, or does belong, to the last move. */
const FAINTLY_MOVED = -3
const MOVED = -0.5
/** How much surer one side's last move has to be than the other side's. */
const CLEARER = 1.5

/**
 * How much likelier White's pieces stand on a square of ranks 8 to 5 than on the opposite one, in
 * tenths of a natural logarithm. Counted by `scripts/board-reader/positions.py` in 36,000 games of the
 * lichess.org open database.
 */
// prettier-ignore
const PLACES: Record<string, number[]> = {
  P: [0, 0, 0, 0, 0, 0, 0, 0, -60, -60, -60, -45, -48, -60, -60, -60, -37, -39, -28, -34, -34, -36, -35, -33, -12, -9, -10, -14, -13, -18, -14, -14],
  N: [17, -60, -22, -20, -16, -10, -60, 17, -19, -3, 0, -32, -36, -2, -1, -8, -23, -24, -42, -1, -1, -41, -17, -19, -19, 11, -4, -3, 1, -4, 25, -13],
  B: [-2, -1, -60, -10, -18, -60, -21, -9, -10, -38, -8, -41, -32, -15, -35, -13, -8, -23, -15, -26, -30, -9, -21, -3, -18, 15, -23, -1, -1, -28, 22, -4],
  R: [-55, -25, -49, -35, -36, -35, -34, -60, 8, 6, -5, -5, -6, -3, 0, -2, -1, -6, -7, -4, -4, -3, -4, -1, 1, -1, -3, -1, 0, 2, 2, 0],
  Q: [14, 7, -8, -13, -57, -17, -10, 0, 13, 3, -6, -29, -29, -23, -3, 8, -4, -18, -21, -15, -18, -9, -20, 7, -10, -9, -7, -2, -9, -5, 3, -2],
  K: [-59, -60, -50, -60, -46, -59, -48, -33, -42, -40, -37, -37, -34, -29, -25, -19, -24, -23, -23, -21, -20, -14, -12, -8, -11, -10, -10, -9, -5, -3, 2, 2]
}

const isWhite = (piece: string): boolean => piece !== piece.toLowerCase()
const other = (side: Side): Side => (side === 'w' ? 'b' : 'w')
/** Squares count from a8 to h1, as a FEN does. */
const nameOf = (square: number): Square => ('abcdefgh'[square % 8] + (8 - (square >> 3))) as Square

/** The best piece for every square: one king each, and no pawns on the first and last ranks. */
function choosePieces({ pieces, hidden }: Reading): { board: string[]; unsure: number[] } {
  const count = PIECES.length
  const score = (square: number, piece: string): number =>
    pieces[square * count + PIECES.indexOf(piece)]
  const allowed = (square: number): string[] =>
    [...PIECES].filter(
      (piece) => !/k/i.test(piece) && !(/p/i.test(piece) && (square < 8 || square >= 56))
    )
  const board: string[] = []
  const margins: number[] = []
  const rest: number[] = []
  for (let square = 0; square < 64; square++) {
    const ranked = allowed(square).sort((a, b) => score(square, b) - score(square, a))
    board.push(ranked[0])
    rest.push(score(square, ranked[0]))
    const kings = Math.max(score(square, 'K'), score(square, 'k'))
    margins.push(rest[square] - Math.max(score(square, ranked[1]), kings))
  }
  for (const king of ['K', 'k']) {
    let best = -1
    for (let square = 0; square < 64; square++)
      if (
        !/k/i.test(board[square]) &&
        (best < 0 || score(square, king) - rest[square] > score(best, king) - rest[best])
      )
        best = square
    // A king that nothing points to is missing: covered by a hand, or cut off.
    const margin = score(best, king) - rest[best]
    if (margin > -SURE) {
      board[best] = king
      margins[best] = margin
    }
  }
  const unsure = [...margins.keys()]
    .filter((square) => margins[square] < SURE || hidden[square] > HIDDEN)
    .sort((a, b) => margins[a] - margins[b])
  return { board, unsure }
}

/** Checkers discs look like kings, too many of them, and stand on squares of one colour only. */
function looksLikeCheckers(board: string[], unsure: number[], hidden: Float32Array): boolean {
  const squares = [...board.keys()].filter((square) => board[square] !== ' ')
  const colors = new Set(squares.map((square) => ((square >> 3) + square) % 2))
  return unsure.filter((square) => hidden[square] <= HIDDEN).length > 2 && colors.size === 1
}

/** Above 0 when White sits at the bottom. */
function whiteBelow(board: string[]): number {
  let sum = 0
  board.forEach((piece, square) => {
    if (piece === ' ') return
    const seen = isWhite(piece) ? square : square ^ 56
    const table = PLACES[piece.toUpperCase()]
    sum += seen < 32 ? table[seen] : -table[63 - seen]
  })
  return sum / 10
}

/** Whether the piece now on `to` could have come from the empty square `from`. */
function couldMove(board: string[], from: number, to: number): boolean {
  const piece = board[to]
  const across = (to % 8) - (from % 8)
  const down = (to >> 3) - (from >> 3)
  const [width, height] = [Math.abs(across), Math.abs(down)]
  const forward = isWhite(piece) ? -1 : 1
  const home = isWhite(piece) ? 6 : 1
  const pawn =
    down * forward > 0 &&
    (height === 1 ? width <= 1 : height === 2 && width === 0 && from >> 3 === home)
  const kind = piece.toUpperCase()
  const straight = width === 0 || height === 0
  const promoted = pawn && height === 1 && (to < 8 || to >= 56) && 'NBRQ'.includes(kind)
  if (kind === 'N') return promoted || width * height === 2
  if (kind === 'P' ? !pawn : !straight && width !== height) return false
  if (kind === 'K') return (width <= 1 && height <= 1) || (height === 0 && width === 2)
  if (!promoted && kind === 'B' && straight) return false
  if (!promoted && kind === 'R' && !straight) return false
  const step = Math.sign(across) + 8 * Math.sign(down)
  for (let square = from + step; square !== to; square += step)
    if (board[square] !== ' ') return false
  return true
}

interface Move {
  side: Side
  from: number
  to: number
  /** How surely both squares are coloured. */
  sure: number
}

/**
 * The last move, from the squares that sites colour for it. Null when nothing is coloured, or when
 * marks and selected pieces make it unclear which side moved.
 */
function lastMove(board: string[], moved: Float32Array): Move | null {
  const colored = [...moved.keys()].filter((square) => moved[square] > FAINTLY_MOVED)
  if (colored.length > 8) return null
  const best: Partial<Record<Side, Move>> = {}
  const consider = (side: Side, from: number, to: number): void => {
    const sure = Math.min(moved[from], moved[to])
    if (sure > (best[side]?.sure ?? -Infinity)) best[side] = { side, from, to, sure }
  }
  for (const from of colored) {
    if (board[from] !== ' ') continue
    for (const to of colored) {
      if (to === from) continue
      if (board[to] !== ' ') {
        if (couldMove(board, from, to)) consider(isWhite(board[to]) ? 'w' : 'b', from, to)
        continue
      }
      // Some sites colour the king's and the rook's old squares after castling.
      const row = from & 56
      const king = row === 56 ? 'K' : 'k'
      const castled =
        (row === 0 || row === 56) &&
        from % 8 === 4 &&
        ((to === row + 7 && board[row + 6] === king) || (to === row && board[row + 2] === king))
      if (castled) consider(row === 56 ? 'w' : 'b', from, to)
    }
  }
  const [first, second] = [best.w, best.b]
    .filter((move) => move !== undefined)
    .sort((one, two) => two.sure - one.sure)
  if (!first || first.sure < MOVED) return null
  return second && first.sure - second.sure < CLEARER ? null : first
}

function placement(board: string[]): string {
  const rows: string[] = []
  for (let row = 0; row < 8; row++)
    rows.push(
      board
        .slice(row * 8, row * 8 + 8)
        .join('')
        .replace(/ +/g, (gap) => String(gap.length))
    )
  return rows.join('/')
}

/** The chess position in a reading, or null when it isn't one. */
export function toPosition(reading: Reading): ScreenshotPosition | null {
  const { board, unsure: unclear } = choosePieces(reading)
  if (unclear.length > MAX_UNSURE || !/k/i.test(board.join(''))) return null
  if (looksLikeCheckers(board, unclear, reading.hidden)) return null
  const bottom: Side = whiteBelow(board) - reading.blackBelow >= 0 ? 'w' : 'b'
  if (bottom === 'b') board.reverse()
  const unsure = unclear.map((square) => nameOf(bottom === 'b' ? 63 - square : square))
  const moved = bottom === 'b' ? Float32Array.from(reading.moved).reverse() : reading.moved
  const pieces = placement(board)
  const move = lastMove(board, moved)
  const start = pieces === DEFAULT_POSITION.split(' ')[0]
  const attempt = (side: Side): string | Error => {
    // A pawn's double step can be taken in passing; chess.js drops the square when nothing can.
    const doubleStep =
      move?.side === other(side) &&
      board[move.to].toUpperCase() === 'P' &&
      Math.abs(move.from - move.to) === 16
    const passed = doubleStep ? nameOf((move.from + move.to) / 2) : '-'
    try {
      // Castling can't be seen, so it stays possible wherever king and rook are at home.
      return setupPosition(`${pieces} ${side} KQkq ${passed} 0 1`)
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error))
    }
  }
  const guess = !start && move ? other(move.side) : 'w'
  const first = attempt(guess)
  if (typeof first === 'string') {
    // Only one side can be in check, and it has to be that side's move.
    const sideKnown = start || !!move || new Chess(first).inCheck()
    return { fen: first, sideKnown, bottom, unsure }
  }
  const second = attempt(other(guess))
  if (typeof second === 'string') return { fen: second, sideKnown: true, bottom, unsure }
  return {
    fen: `${pieces} ${guess} - - 0 1`,
    problem: first.message.replace(/^Invalid FEN: /, ''),
    sideKnown: false,
    bottom,
    unsure
  }
}
