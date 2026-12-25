/**
 * Game review for American checkers: move labels and accuracy from Regicide's scores.
 *
 * Chess review compares candidate lines from one MultiPV search. Regicide has one line per search
 * and no searchmoves for Plyhouse, so every mainline position is searched once at the review
 * depth: the search of the position before a move gives the best move and its score, and the
 * search of the position after the move gives the played move's score. Each search is the
 * opponent's view of the position after the previous move, so one search serves as the "after" of
 * one move and the "before" of the next. Scores are White's (EngineLine), so `sideScore` turns
 * the child search's score, which Regicide reports for the side to move there, into the mover's.
 *
 * Labels come from the loss of expected score (0 to 1), the same bands as chess:
 *
 *   loss   < 0.02   Excellent
 *   loss   < 0.05   Good
 *   loss   < 0.10   Inaccuracy
 *   loss   < 0.20   Mistake
 *   loss  >= 0.20   Blunder
 *
 * plus Best (the engine's move, or one that loses nothing) and Forced (the only legal move). What
 * differs from chess is the score scale, see CHECKERS_SCORE_SCALE. Chess-only labels need chess
 * evidence and are not used: Book (no checkers opening data), Brilliant (sacrifice detection),
 * Great and Miss (they compare candidate lines, which a single-line engine does not give).
 */
import type { Classification, EngineLine, GameDocument, GameNode, MoveReview, Side } from './types'
import { gameAccuracy, moveAccuracy, sideScore, standardClassification } from './analysis'
import { legalMoves, parseFen } from './games/checkers'

/** The checkers review model; a report keeps the version that graded it. */
export const CHECKERS_REVIEW_MODEL_VERSION = 1 as const

/**
 * Centi-men per unit of the logistic win-probability curve: a side-to-move score `s` is an
 * expected score of 1 / (1 + e^(-s / 110)).
 *
 * Regicide's evaluation is trained so that this curve predicts game results: its trainers fit
 * `sigmoid(search score / K)` to the results of its self-play data, and the fitted K was 98.6 to
 * 118.6 across its training runs (gen1full 98.6, eval-gen1 99.0, nnue5 107.95, gen2 108.7, nnue4
 * 111.8, nnue1 and nnue3 116.6, nnue2 118.6; see experiments/ in the Regicide repository). 110 is
 * the middle of that range.
 *
 * On this scale, from a level position, a loss of about 9 centi-men is the Excellent limit, 22 the
 * Good limit, 44 the Inaccuracy limit and 93 the Mistake limit: giving away a man (100) is a
 * Blunder, half a man is a Mistake, and a quarter of a man an Inaccuracy. In a position that is
 * already won or lost the same score difference costs less expected score, as in chess.
 *
 * Unlike chess, the review rating does not change the scale: the fits are of engine games, and no
 * data on how human checkers players of a given rating convert an advantage is available. Proven
 * wins (`mate`, cp ±(100000 − distance)) saturate the curve at 0 or 1.
 */
export const CHECKERS_SCORE_SCALE = 110

/** The labels a checkers review gives, in the order the move counts list them. */
export const CHECKERS_LABELS: readonly Classification[] = [
  'best',
  'excellent',
  'good',
  'forced',
  'inaccuracy',
  'mistake',
  'blunder'
]

/** Expected score (0 to 1) for the side whose score, in centi-men, is `cm`. */
export function checkersExpectedPoints(cm: number): number {
  const bounded = Math.max(-100000, Math.min(100000, cm))
  return 1 / (1 + Math.exp(-bounded / CHECKERS_SCORE_SCALE))
}

/** Whether a position offers exactly one legal move. */
export function isForcedCheckersPosition(fen: string): boolean {
  return legalMoves(parseFen(fen)).length === 1
}

/**
 * Whether a proven win by search (not the endgame database) is kept with a longer distance, or a
 * proven loss reached sooner. Both scores saturate the curve, so the loss alone cannot see it.
 * Distances are in moves of the winner (see regicideScore): after the mover's own move, a kept win
 * in N is a win in N − 1 for the mover, while a loss in N stays a loss in N for the opponent.
 * A database distance counts moves to the next conversion, not to the end, so it is not compared.
 */
function worsensProvenDistance(before: EngineLine, after: EngineLine, side: Side): boolean {
  if (before.mate === null || after.mate === null || before.mate === 0) return false
  if (before.proof === 'database' || after.proof === 'database') return false
  const winning = sideScore(before, side) > 0
  if (winning !== sideScore(after, side) > 0) return false
  return winning
    ? Math.abs(after.mate) + 1 > Math.abs(before.mate)
    : Math.abs(after.mate) < Math.abs(before.mate)
}

/**
 * Grades one mainline move. `before` is the search of the position before the move (its PV starts
 * with the best move), `after` the search of the position after it at the same depth, or the
 * game's result when the move ends the game. Both are White's scores.
 */
export function classifyCheckersMove(
  node: Pick<GameNode, 'id' | 'uci'>,
  parentFen: string,
  before: EngineLine,
  after: EngineLine
): MoveReview {
  const side: Side = parentFen.trim()[0]?.toUpperCase() === 'W' ? 'w' : 'b'
  const forced = isForcedCheckersPosition(parentFen)
  const bestMove = before.pv[0] ?? ''
  const prior = checkersExpectedPoints(sideScore(before, side))
  const actual = checkersExpectedPoints(sideScore(after, side))
  // The engine's own move cannot lose against itself: a lower score after it is the extra ply of
  // the child search, not a mistake. A sole legal move cannot lose against an alternative.
  const loss = forced || node.uci === bestMove ? 0 : Math.max(0, prior - actual)
  const worse = !forced && node.uci !== bestMove && worsensProvenDistance(before, after, side)
  let classification: Classification = forced
    ? 'forced'
    : standardClassification(loss, node.uci === bestMove || loss === 0)
  // A slower proven win (or a faster proven loss) is good but not the best continuation.
  if (worse) classification = 'excellent'
  return {
    nodeId: node.id,
    classification,
    before,
    after,
    bestMove,
    expectedPointsLoss: loss,
    accuracy: moveAccuracy(loss)
  }
}

/**
 * A side's whole-game accuracy, as in chess: the power mean of its move accuracies, leaving out
 * forced moves. Null when the side made no move with a choice.
 */
export function checkersAverageAccuracy(
  moves: MoveReview[],
  game: GameDocument,
  side: Side
): number | null {
  return gameAccuracy(
    moves
      .filter((move) => {
        const parent = game.nodes[game.nodes[move.nodeId]?.parentId ?? '']
        if (!parent) return false
        const mover: Side = parent.fen.trim()[0]?.toUpperCase() === 'W' ? 'w' : 'b'
        return mover === side && move.classification !== 'forced'
      })
      .map((move) => move.accuracy)
  )
}

/** A line for a game that has ended: a proven result with no moves, from White's view. */
export function checkersResultLine(whiteScore: number, depth: number): EngineLine {
  const decided = whiteScore !== 0.5
  return {
    multipv: 1,
    depth,
    cp: decided ? (whiteScore > 0.5 ? 100000 : -100000) : 0,
    mate: decided ? 0 : null,
    pv: [],
    nodes: 0,
    nps: 0
  }
}
