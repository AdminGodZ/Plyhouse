/**
 * Legal moves of American checkers, mirroring Regicide's src/movegen.cpp:
 * - men move and capture one square diagonally forward, kings one square in any direction;
 * - captures are compulsory, any capture sequence may be chosen, and a sequence must be
 *   completed (a piece keeps jumping while it can; captured pieces stay on the board until the
 *   move ends, so they block and cannot be jumped twice);
 * - a man that reaches the far row is crowned and its move ends there.
 *
 * A move is identified by its origin, destination and set of captured pieces, as in Regicide:
 * two king captures that take the same pieces to the same square along different routes are one
 * move (written with the route Regicide finds first), while two captures sharing only their end
 * squares are different moves and differ in their text (`27x18x11x4` and `27x20x11x4`).
 */
import {
  ENGINE_ORDER,
  NEIGHBOR,
  isCrowningSquare,
  opponent,
  piece,
  type CheckersColor,
  type CheckersPiece,
  type CheckersPosition
} from './board'

export interface CheckersMove {
  readonly from: number
  readonly to: number
  /** Every square the piece stands on, origin first: `[11, 15]`, or `[11, 18, 25]` for a double jump. */
  readonly path: readonly number[]
  /** Captured squares in the order they are jumped; empty for a plain move. */
  readonly captures: readonly number[]
  /** A man reaches the far row and becomes a king. */
  readonly crowns: boolean
  /** Regicide's move text: `11-15`, or a capture with every landing square, `11x18x25`. */
  readonly text: string
}

const bit = (square: number): number => 2 ** (square - 1)

function directions(color: CheckersColor, king: boolean): readonly number[] {
  if (king) return [0, 1, 2, 3]
  return color === 'white' ? [0, 1] : [2, 3]
}

function makeMove(path: number[], captures: number[], crowns: boolean): CheckersMove {
  return {
    from: path[0],
    to: path[path.length - 1],
    path,
    captures,
    crowns,
    text: path.join(captures.length ? 'x' : '-')
  }
}

function generateCaptures(position: CheckersPosition): CheckersMove[] {
  const { squares, turn } = position
  const moves: CheckersMove[] = []
  const masks: number[] = []
  for (const from of ENGINE_ORDER) {
    const mover = squares[from - 1]
    if (mover?.color !== turn) continue
    const dirs = directions(turn, mover.king)
    const extend = (cur: number, path: number[], captures: number[], mask: number): void => {
      let extended = false
      for (const d of dirs) {
        const over = NEIGHBOR[cur][d]
        const victim = over ? squares[over - 1] : null
        if (!victim || victim.color === turn || mask & bit(over)) continue
        const land = NEIGHBOR[over][d]
        // The origin square is empty once the piece has left it (a king may come back to it).
        if (!land || (land !== from && squares[land - 1])) continue
        extended = true
        const nextPath = [...path, land]
        const nextCaptures = [...captures, over]
        const nextMask = mask + bit(over)
        if (!mover.king && isCrowningSquare(turn, land)) {
          moves.push(makeMove(nextPath, nextCaptures, true))
          masks.push(nextMask)
        } else extend(land, nextPath, nextCaptures, nextMask)
      }
      if (extended || !captures.length) return
      // Only kings can reach the same square with the same captures along different routes.
      if (mover.king && moves.some((m, i) => m.from === from && m.to === cur && masks[i] === mask))
        return
      moves.push(makeMove(path, captures, false))
      masks.push(mask)
    }
    extend(from, [from], [], 0)
  }
  return moves
}

/** All legal moves of the side to move, in the order Regicide's `moves` command lists them. */
export function legalMoves(position: CheckersPosition): CheckersMove[] {
  const captures = generateCaptures(position)
  if (captures.length) return captures
  const { squares, turn } = position
  const moves: CheckersMove[] = []
  for (let d = 0; d < 4; d++) {
    const forward = turn === 'white' ? d < 2 : d >= 2
    for (const to of ENGINE_ORDER) {
      if (squares[to - 1]) continue
      const from = NEIGHBOR[to][d ^ 3]
      const mover = from ? squares[from - 1] : null
      if (mover?.color !== turn || !(forward || mover.king)) continue
      moves.push(makeMove([from, to], [], !mover.king && isCrowningSquare(turn, to)))
    }
  }
  return moves
}

/** The position after a legal move of `position` (not checked; see applyMove). */
export function playMove(position: CheckersPosition, move: CheckersMove): CheckersPosition {
  const squares: (CheckersPiece | null)[] = position.squares.slice()
  const mover = squares[move.from - 1]!
  for (const square of move.captures) squares[square - 1] = null
  squares[move.from - 1] = null
  squares[move.to - 1] = move.crowns ? piece(mover.color, true) : mover
  return { turn: opponent(position.turn), squares }
}

/**
 * Reads move text into a legal move of `position`, or returns null when it is illegal or
 * ambiguous. Accepts what Regicide's parse_move accepts: squares separated by `-`, `x`, `X` or
 * `:` (the separator is not checked), and either a capture's full path (`9x18x27`; every step
 * must be a jump, and the move is matched by its ends and captured pieces) or just its two ends
 * (`9x27`). Where Regicide takes the first of several captures sharing both ends, this returns
 * null unless the ends are one jump apart and that single jump is legal (Regicide's "exact
 * reading").
 */
export function parseMove(position: CheckersPosition, text: string): CheckersMove | null {
  const trimmed = text.trim()
  if (!/^\d{1,2}(?:[-xX:]\d{1,2})+$/.test(trimmed)) return null
  const path = trimmed.split(/[-xX:]/).map(Number)
  if (path.some((square) => square < 1 || square > 32)) return null
  const jumpedOver = (a: number, b: number): number => {
    for (let d = 0; d < 4; d++) {
      const over = NEIGHBOR[a][d]
      if (over && NEIGHBOR[over][d] === b) return over
    }
    return 0
  }
  const candidates = legalMoves(position).filter(
    (m) => m.from === path[0] && m.to === path[path.length - 1]
  )
  if (path.length > 2) {
    const jumped = new Set<number>()
    for (let i = 0; i + 1 < path.length; i++) {
      const over = jumpedOver(path[i], path[i + 1])
      if (!over || jumped.has(over)) return null
      jumped.add(over)
    }
    return (
      candidates.find(
        (m) => m.captures.length === jumped.size && m.captures.every((s) => jumped.has(s))
      ) ?? null
    )
  }
  if (candidates.length <= 1) return candidates[0] ?? null
  const single = jumpedOver(path[0], path[1])
  return (
    candidates.find((m) => single && m.captures.length === 1 && m.captures[0] === single) ?? null
  )
}

/**
 * The position after `move`: a move returned by legalMoves, any move with the same origin,
 * destination and captured squares, or move text for parseMove. Throws if the move is not legal
 * here (or the text is ambiguous). Never changes `position`.
 */
export function applyMove(
  position: CheckersPosition,
  move: CheckersMove | string
): CheckersPosition {
  const legal = findMove(position, move)
  if (!legal)
    throw new Error(
      `Illegal or ambiguous move: ${typeof move === 'string' ? move : move.text || `${move.from}-${move.to}`}`
    )
  return playMove(position, legal)
}

/** The legal move that `move` names in `position`, or null (see applyMove). */
export function findMove(
  position: CheckersPosition,
  move: CheckersMove | string
): CheckersMove | null {
  if (typeof move === 'string') return parseMove(position, move)
  const captured = new Set(move.captures)
  return (
    legalMoves(position).find(
      (m) =>
        m.from === move.from &&
        m.to === move.to &&
        m.captures.length === captured.size &&
        m.captures.every((s) => captured.has(s))
    ) ?? null
  )
}

/** Number of move sequences of the given length (leaf nodes), as Regicide's `perft` counts them. */
export function perft(position: CheckersPosition, depth: number): number {
  if (depth <= 0) return 1
  const moves = legalMoves(position)
  if (depth === 1) return moves.length
  let nodes = 0
  for (const move of moves) nodes += perft(playMove(position, move), depth - 1)
  return nodes
}
