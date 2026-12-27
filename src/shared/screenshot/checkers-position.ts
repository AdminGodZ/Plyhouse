import {
  isCrowningSquare,
  legalMoves,
  opponent,
  toFen,
  type CheckersColor,
  type CheckersPiece
} from '../games/checkers'
import type { Side } from '../types'
import type { Reading } from './network'
import { HIDDEN, MAX_UNSURE, SURE, type ScreenshotPosition } from './position'

/** The picture shows a board that Plyhouse has no rules for. The message says why. */
export class UnsupportedBoard extends Error {}

const otherKind = (): UnsupportedBoard =>
  new UnsupportedBoard(
    'This looks like another kind of draughts, which is not supported. Plyhouse reads American checkers, with up to 12 pieces a side on squares of one color.'
  )
export const otherSize = (squares: number): UnsupportedBoard =>
  new UnsupportedBoard(
    `This draughts board has ${squares > 9 ? `${squares} × ${squares}` : 'more than 8 × 8'} squares, which is not supported. Plyhouse reads American checkers, with 8 × 8 squares.`
  )

/** What can stand on a square, in the order of the network's scores. */
const KINDS: (CheckersPiece | null)[] = [
  null,
  { color: 'black', king: false },
  { color: 'black', king: true },
  { color: 'white', king: false },
  { color: 'white', king: true }
]
const COLORS = ['black', 'white'] as const
/** What a side starts with. */
const MOST_PIECES = 12
/**
 * From this score on, a square is named as hard to read. It is stricter than in chess, because a disc
 * that vanishes behind something leaves a position that looks just as likely.
 */
const MAYBE_HIDDEN = -5
/** This many clear pieces on squares of the second color are no mistake. */
const BOTH_COLORS = 4
/** From this score on, a square is colored. */
const COLORED = 0
/** More colored squares than this say nothing about a move. */
const MAX_COLORED = 8
/** How sure it has to be which side is at the bottom, as a natural logarithm. */
const CLEAR_BOTTOM = 1.5
/** How much a last move that fits says about it, on the same scale. */
const LAST_MOVE_FITS = 2.5

/**
 * How much likelier a black piece stands on squares 1 to 16 than on the opposite one, in tenths of a
 * natural logarithm. `scripts/board-reader/checkers_places.py` worked it out from 240,000 positions of
 * games that Regicide played against itself.
 */
// prettier-ignore
const PLACES = {
  middlegame: {
    men: [15, 13, 17, 10, 9, 4, 4, 5, 4, 2, 3, 6, 1, 1, 1, 2],
    kings: [-8, -8, -8, -5, -3, -7, -7, -7, -4, -4, -6, -2, 0, -1, -3, -2]
  },
  endgame: {
    men: [23, 19, 22, 16, 8, -5, -5, -4, -1, -5, -3, 2, 0, -2, -2, 1],
    kings: [-15, -10, -14, -9, -11, -9, -10, -12, -6, -3, -6, -8, -1, -2, -2, -4]
  }
}
const ENDGAME_PIECES = 8

type Board = (CheckersPiece | null)[]

/** The squares of one color from the top left, as numbers 0 to 63. Mirrored boards run backwards. */
function squaresOf(mirrored: boolean): number[] {
  return Array.from({ length: 32 }, (_, i) => {
    const row = i >> 2
    const column = 2 * (i % 4) + (row % 2 ? 0 : 1)
    return row * 8 + (mirrored ? 7 - column : column)
  })
}

/** Above 0 when White sits at the bottom, judged by where the pieces stand. */
function whiteBelow(board: Board): number {
  const few = board.filter(Boolean).length <= ENDGAME_PIECES
  const { men, kings } = PLACES[few ? 'endgame' : 'middlegame']
  let sum = 0
  board.forEach((piece, i) => {
    if (!piece) return
    const place = piece.color === 'black' ? i : 31 - i
    const table = piece.king ? kings : men
    sum += place < 16 ? table[place] : -table[31 - place]
  })
  return sum / 10
}

// Squares 1 to 32 count from 0 here, as they do in a board's list of pieces.
const rowOf = (i: number): number => i >> 2
const columnOf = (i: number): number => 2 * (i % 4) + (rowOf(i) % 2 ? 0 : 1)
const at = (row: number, column: number): number =>
  row < 0 || column < 0 || row > 7 || column > 7 ? -1 : row * 4 + (column >> 1)

/** Whether `piece` can go from one square to the other, by a step or by jumps, over an empty board. */
function canGo(board: Board, piece: CheckersPiece, from: number, to: number): boolean {
  const ways = piece.king ? [-1, 1] : [piece.color === 'black' ? 1 : -1]
  const free = (square: number): boolean => square >= 0 && (square === to || !board[square])
  for (const down of ways)
    for (const across of [-1, 1])
      if (at(rowOf(from) + down, columnOf(from) + across) === to) return true
  const seen = new Set([from])
  for (const square of seen)
    for (const down of ways)
      for (const across of [-1, 1]) {
        const over = at(rowOf(square) + down, columnOf(square) + across)
        const land = at(rowOf(square) + 2 * down, columnOf(square) + 2 * across)
        // What was jumped over is gone from the board.
        if (over < 0 || !free(land) || board[over]) continue
        if (land === to) return true
        seen.add(land)
      }
  return false
}

/**
 * Whose move the colored squares tell. Sites color the last move, and some also a selected piece,
 * where it can go, or every piece that can move. Behind a man lies where it came from, ahead of it
 * where it can go.
 */
function turnFromColors(
  board: Board,
  colored: number[]
): { turn: CheckersColor; lastMove: boolean } | null {
  if (!colored.length || colored.length > MAX_COLORED) return null
  const empty = colored.filter((square) => !board[square])
  const pieces = colored.filter((square) => board[square])
  const colorOf = (squares: number[]): CheckersColor | null => {
    const [first, ...more] = new Set(squares.map((square) => board[square]!.color))
    return more.length ? null : (first ?? null)
  }
  const cameFrom = pieces.filter((to) => empty.some((from) => canGo(board, board[to]!, from, to)))
  const mover = colorOf(cameFrom)
  if (mover) return { turn: opponent(mover), lastMove: true }
  if (cameFrom.length) return null
  if (!empty.length) {
    const turn = colorOf(pieces)
    if (!turn || pieces.length < 2) return null
    const movable = new Set(legalMoves({ turn, squares: board }).map((move) => move.from - 1))
    return pieces.every((square) => movable.has(square)) ? { turn, lastMove: false } : null
  }
  const canMove = pieces.filter((from) => empty.some((to) => canGo(board, board[from]!, from, to)))
  const side = colorOf(canMove)
  return side && { turn: side, lastMove: false }
}

/**
 * Empty squares with a color that no move explains. One solid color all over a square can just as
 * well be something that covers a piece.
 */
function unexplained(board: Board, colored: number[]): number[] {
  if (colored.length > MAX_COLORED) return []
  const pieces = colored.filter((square) => board[square])
  return colored.filter(
    (square) =>
      !board[square] &&
      !pieces.some(
        (piece) =>
          canGo(board, board[piece]!, square, piece) || canGo(board, board[piece]!, piece, square)
      )
  )
}

/** Until something is taken, every move brings a man one row forward, so the rows tell the turn. */
function turnFromRows(board: Board): CheckersColor | null {
  let moves = 0
  const count = { black: 0, white: 0 }
  board.forEach((piece, i) => {
    if (!piece) return
    count[piece.color]++
    if (piece.king) moves = NaN
    moves += piece.color === 'black' ? rowOf(i) - 1 : 6 - rowOf(i)
  })
  if (count.black !== MOST_PIECES || count.white !== MOST_PIECES || !(moves >= 0)) return null
  return moves % 2 ? 'white' : 'black'
}

function guessTurn(squares: Board): CheckersColor {
  const [black, white] = COLORS.map((turn) => legalMoves({ turn, squares }))
  const takes = (moves: typeof black): boolean => !!moves[0]?.captures.length
  // Taking is compulsory, so a side that can take has mostly just been offered something.
  if (takes(black) !== takes(white)) return takes(black) ? 'black' : 'white'
  return black.length || !white.length ? 'black' : 'white'
}

/** What the picture shows on squares 1 to 32, counted from one of its two ends. */
interface Seen {
  board: Board
  margins: number[]
  /** How likely something covers each square, on the scale of `HIDDEN`. */
  hidden: number[]
  /** The squares that a site has colored. */
  colored: number[]
}

/** The position when `bottom` sits at the bottom, or null when too much of it is unclear. */
function settle(seen: Seen, bottom: Side): ScreenshotPosition | null {
  const board = [...seen.board]
  const margins = [...seen.margins]
  board.forEach((piece, i) => {
    if (!piece || piece.king || !isCrowningSquare(piece.color, i + 1)) return
    // A man would have been crowned there.
    board[i] = { ...piece, king: true }
    margins[i] = 0
  })
  for (const color of COLORS) {
    const own = [...board.keys()].filter((i) => board[i]?.color === color)
    own.sort((a, b) => margins[a] - margins[b])
    for (const i of own.slice(0, Math.max(0, own.length - MOST_PIECES))) {
      board[i] = null
      margins[i] = 0
    }
  }
  const strange = unexplained(board, seen.colored)
  const unsure = (hidden: number): number[] =>
    [...board.keys()].filter(
      (i) => margins[i] < SURE || seen.hidden[i] > hidden || strange.includes(i)
    )
  if (unsure(HIDDEN).length > MAX_UNSURE || !board.some(Boolean)) return null

  const known = turnFromRows(board) ?? turnFromColors(board, seen.colored)?.turn
  const missing = COLORS.find((color) => !board.some((piece) => piece?.color === color))
  return {
    kind: 'checkers',
    fen: toFen({ turn: known ?? guessTurn(board), squares: board }),
    ...(missing && { problem: `No ${missing} piece was found.` }),
    sideKnown: !!known,
    bottom,
    unsure: unsure(MAYBE_HIDDEN).map((i) => String(i + 1))
  }
}

/**
 * The checkers position in a reading, or null when it isn't one. A board of another kind of draughts
 * comes back as the error that says so.
 */
export function toCheckersPosition(reading: Reading): ScreenshotPosition | UnsupportedBoard | null {
  const count = KINDS.length
  const scores = (square: number): number[] => [
    ...reading.pieces.subarray(square * count, (square + 1) * count)
  ]
  const best = Array.from({ length: 64 }, (_, square) => {
    const ranked = scores(square)
      .map((score, kind) => ({ score, kind }))
      .sort((a, b) => b.score - a.score)
    return { kind: ranked[0].kind, margin: ranked[0].score - ranked[1].score }
  })
  const clear = best.map(
    ({ kind, margin }, square) => kind > 0 && margin >= SURE && reading.hidden[square] <= HIDDEN
  )
  const [usual, mirroredSquares] = [squaresOf(false), squaresOf(true)]
  const clearOn = (squares: number[]): number => squares.filter((square) => clear[square]).length
  const onUsual = clearOn(usual)
  const onMirrored = clearOn(mirroredSquares)
  if (Math.min(onUsual, onMirrored) >= BOTH_COLORS) return otherKind()
  const mirrored = onMirrored > onUsual
  const squares = mirrored ? mirroredSquares : usual
  for (const color of COLORS)
    if (
      squares.filter((i) => clear[i] && KINDS[best[i].kind]!.color === color).length > MOST_PIECES
    )
      return otherKind()

  // Nothing stands on the other squares, but a piece can be held above them.
  const held = (mirrored ? usual : mirroredSquares).some(
    (square) => best[square].kind > 0 && best[square].margin > 0
  )

  const board: Board = squares.map((square) => KINDS[best[square].kind])
  const margins = squares.map((square) => best[square].margin)
  const hidden = squares.map((square) => reading.hidden[square])
  const colored = [...squares.keys()].filter((i) => reading.moved[squares[i]] > COLORED)
  const seen: Seen = { board, margins, hidden, colored }
  const turned: Seen = {
    board: board.toReversed(),
    margins: margins.toReversed(),
    hidden: hidden.toReversed(),
    colored: colored.map((i) => 31 - i)
  }
  const lastMoveFits = ({ board, colored }: Seen): number =>
    turnFromColors(board, colored)?.lastMove ? LAST_MOVE_FITS : 0
  const sure = board.map((piece, i) => (margins[i] >= SURE && hidden[i] <= HIDDEN ? piece : null))
  const below = whiteBelow(sure) - reading.blackBelow + lastMoveFits(seen) - lastMoveFits(turned)
  const white = settle(seen, 'w')
  const black = settle(turned, 'b')
  const position = below >= 0 ? white : black
  if (!position) return null
  const otherWay = below >= 0 ? black : white
  // Kings move both ways, so without men it makes no difference.
  const matters = board.some((piece) => piece && !piece.king)
  return {
    ...position,
    ...(mirrored && { mirrored }),
    ...(held && { held }),
    ...(matters && otherWay && Math.abs(below) < CLEAR_BOTTOM && { otherWay })
  }
}
