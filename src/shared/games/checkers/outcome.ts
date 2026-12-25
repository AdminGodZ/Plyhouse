/**
 * Game end, as Regicide's referee decides it (src/search.cpp `rule_draw`, and the match runner in
 * tools/match/main.cpp, which applies the same rules with its own code):
 * 1. A side with no legal move (no pieces left, or every piece blocked) loses. This is checked
 *    first: a move that leaves the opponent without a move wins, whatever the draw counts say.
 * 2. Threefold repetition: the position (pieces and side to move) occurs for the third time since
 *    the last capture or man move.
 * 3. No progress: NO_PROGRESS_PLIES plies in a row without a capture or a man move (only king
 *    moves that capture nothing count), CheckerBoard's rule of 40 moves by one side and 39 by
 *    the other.
 */
import { opponent, toFen, type CheckersColor, type CheckersPosition } from './board'
import { legalMoves } from './moves'

/** Regicide's `NO_PROGRESS_PLIES` (src/search.hpp): the game is drawn after 79 such plies. */
export const NO_PROGRESS_PLIES = 79

export type CheckersOutcome =
  | {
      readonly kind: 'win'
      readonly winner: CheckersColor
      /** The loser has no pieces left, or has pieces but none can move. */
      readonly reason: 'no-pieces' | 'blocked'
    }
  | { readonly kind: 'draw'; readonly reason: 'repetition' | 'no-progress' }

/**
 * Plies since the last capture or man move that led to `position`, counted back through
 * `previous` (the game's earlier positions, oldest first) as Regicide's Engine::set_position
 * does: a ply is reversible when both sides' men stand where they stood and no piece was taken.
 */
export function reversiblePlies(
  position: CheckersPosition,
  previous: readonly CheckersPosition[]
): number {
  // The men of both sides and the number of pieces: a ply that keeps both is a king move.
  const signature = (p: CheckersPosition): string =>
    p.squares.map((s) => (!s || s.king ? '.' : s.color[0])).join('') +
    p.squares.filter(Boolean).length
  const current = signature(position)
  let count = 0
  while (count < previous.length && signature(previous[previous.length - 1 - count]) === current)
    count++
  return count
}

/**
 * The result of the game at `position`, or null while it goes on. `previous` holds the game's
 * positions before this one, oldest first (the start or setup position first); without it only
 * the no-moves rule can apply.
 */
export function gameOutcome(
  position: CheckersPosition,
  previous: readonly CheckersPosition[] = []
): CheckersOutcome | null {
  if (!legalMoves(position).length) {
    const reason = position.squares.some((s) => s?.color === position.turn)
      ? 'blocked'
      : 'no-pieces'
    return { kind: 'win', winner: opponent(position.turn), reason }
  }
  const rev = reversiblePlies(position, previous)
  const key = toFen(position)
  const window = previous.slice(previous.length - Math.min(previous.length, rev))
  if (window.filter((p) => toFen(p) === key).length >= 2)
    return { kind: 'draw', reason: 'repetition' }
  if (rev >= NO_PROGRESS_PLIES) return { kind: 'draw', reason: 'no-progress' }
  return null
}
