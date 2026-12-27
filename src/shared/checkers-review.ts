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
 * plus Best (the engine's move, or one that loses nothing) and Forced (the only legal move). A move
 * that costs a man in a game that is lost anyway is still a Mistake, see isCostly. What
 * differs from chess is the score scale, see CHECKERS_SCORE_SCALE. Four more labels say why a move
 * stands out, with the rules of the chess review where checkers has the same idea:
 *
 *   Book        a known opening move, see checkersBookMoves
 *   Brilliant   gives a man away to win more back or to play on without it, and it is right
 *   Great       the only good move, and not an obvious one: the others are clearly worse and no
 *               better than even, which a quick look does not show
 *   Miss        a won game, a man or the opponent's mistake was there for the taking
 */
import type { Classification, EngineLine, GameDocument, GameNode, MoveReview, Side } from './types'
import {
  COSTLY_DROP,
  MISTAKE_LOSS,
  gameAccuracy,
  moveAccuracy,
  sideScore,
  standardClassification
} from './analysis'
import { applyMove, legalMoves, opponent, parseFen, type CheckersPosition } from './games/checkers'

/** The checkers review model; a report keeps the version that graded it. */
export const CHECKERS_REVIEW_MODEL_VERSION = 2 as const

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
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'forced',
  'inaccuracy',
  'mistake',
  'miss',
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

/** Men and kings, in men. A king is worth about a man and a half. */
function materialLead(
  position: CheckersPosition,
  side: CheckersPosition['turn'],
  king = 1.5
): number {
  return position.squares.reduce(
    (sum, piece) => sum + (piece ? (piece.color === side ? 1 : -1) * (piece.king ? king : 1) : 0),
    0
  )
}

const canCapture = (position: CheckersPosition): boolean =>
  legalMoves(position).some((move) => move.captures.length > 0)

/** How far a line is followed to see which pieces come off because of its first move. */
const TACTIC_PLIES = 9

/** What a line has won (or lost) in men, for the side that starts it, whenever the captures settle. */
function settledChanges(
  fen: string,
  line: string[],
  king?: number
): { ply: number; ours: boolean; men: number }[] {
  let position = parseFen(fen)
  const side = position.turn
  const start = materialLead(position, side, king)
  const changes: { ply: number; ours: boolean; men: number }[] = []
  for (const [index, move] of line.entries()) {
    position = applyMove(position, move)
    if (!canCapture(position))
      changes.push({
        ply: index + 1,
        ours: position.turn === side,
        men: materialLead(position, side, king) - start
      })
  }
  return changes
}

/** The men a line wins (or loses) through its first move, for the side that makes it. */
export function checkersMaterialChange(fen: string, line: string[]): number {
  return settledChanges(fen, line.slice(0, TACTIC_PLIES)).at(-1)?.men ?? 0
}

/** The men a line wins and keeps to its end. */
function keptMaterial(fen: string, line: string[]): number {
  return Math.min(checkersMaterialChange(fen, line), settledChanges(fen, line).at(-1)?.men ?? 0)
}

/** How many pieces a move loses right away that the best line keeps for now, men and kings alike. */
export function piecesGivenAway(fen: string, played: string[], best: string[]): number {
  const lost = settledChanges(fen, played.slice(0, TACTIC_PLIES), 1).find(({ men }) => men < 0)
  if (!lost) return 0
  const kept = settledChanges(fen, best.slice(0, lost.ply), 1).at(-1)?.men ?? 0
  return Math.max(0, kept - lost.men)
}

/**
 * Whether a move is a Mistake although the game was hardly any better before it: it costs a man, or
 * it lets the opponent win by force. The search after a move looks one ply farther than the one
 * before it, so a loss that only the later search could see says nothing about the move, unless it
 * also gives something away. Once the loss is certain, giving something away and losing sooner for
 * it is a Mistake.
 */
function isCostly(
  uci: string,
  parentFen: string,
  before: EngineLine,
  after: EngineLine,
  side: Side
): boolean {
  if (sideScore(after, side) >= 0) return false
  if (!provenLoss(after, side))
    return sideScore(before, side) - sideScore(after, side) >= COSTLY_DROP
  const givesAway = (): boolean => piecesGivenAway(parentFen, [uci, ...after.pv], before.pv) > 0
  return provenLoss(before, side)
    ? worsensProvenDistance(before, after, side) && givesAway()
    : 2 * Math.abs(after.mate!) < before.depth || givesAway()
}

/**
 * Whether the first move of a line gives a man away on purpose. The opponent takes it, and then the
 * side either wins more back or plays on without it. Taking one back at once or a move later is an
 * exchange, and a man that was attacked anyway was not given away.
 */
export function isCheckersSacrifice(fen: string, line: string[]): boolean {
  const position = parseFen(fen)
  if (canCapture(position) || canCapture({ ...position, turn: opponent(position.turn) }))
    return false
  const [first, ...later] = settledChanges(fen, line)
  // Settled after the first move: the opponent had nothing to take.
  if (!first || first.ply === 1) return false
  if (first.men >= 1) return true
  if (!first.ours || first.men > -1) return false
  const nextTurn = later.find(({ ours }) => ours)
  return (
    (!!nextTurn && nextTurn.men < 0) ||
    later.some(({ ply, men }) => ply <= TACTIC_PLIES && men >= 1)
  )
}

const provenLoss = (line: EngineLine, side: Side): boolean =>
  line.mate !== null && sideScore(line, side) < 0

/** From this expected score on, a game counts as won. */
const WON = 0.75
/** Below this expected score, a move cannot be called sound. */
const SOUND = 0.45

/** With a score like this, any move of the game wins and giving a man away is no feat. */
const DECIDED = 0.9

const sideToMove = (fen: string): Side => (fen.trim()[0]?.toUpperCase() === 'W' ? 'w' : 'b')

/** The openings are drawn from cards with the first three moves, so the book starts after them. */
export const BALLOT_PLIES = 3

/**
 * How many moves from the start of a game are known opening moves. `lookups` has what the opening
 * book says about the position after each move, White's like all scores, and undefined where it says
 * nothing. The first three moves are drawn, not chosen: they count together, unless they leave one
 * side clearly worse. After them, a move that the book itself finds inferior ends the opening.
 */
export function checkersBookMoves(lookups: readonly (EngineLine | undefined)[]): number {
  const whitePoints = (line: EngineLine): number => checkersExpectedPoints(line.cp)
  const start = lookups.slice(0, BALLOT_PLIES).findIndex((line) => line)
  if (start < 0 || Math.abs(whitePoints(lookups[start]!) - 0.5) >= 0.1) return 0
  let count = start + 1
  for (; count < lookups.length; count++) {
    const line = lookups[count]
    if (!line) break
    // Either way: the side that moved cannot gain, so any change is its loss.
    if (Math.abs(whitePoints(line) - whitePoints(lookups[count - 1]!)) >= 0.05) break
  }
  return count
}

/** What a grade takes from outside the two searches around the move. */
export interface CheckersMoveContext {
  /** A known opening move, see checkersBookMoves. */
  book?: boolean
  /** The move before this one. */
  previous?: Pick<MoveReview, 'classification' | 'expectedPointsLoss'>
  /**
   * The search after the best of the other moves. Only needed where `othersLimit` asks for it, and
   * left out when the played move was the obvious one.
   */
  second?: EngineLine
}

interface MoveScores {
  side: Side
  /** The only legal move. */
  forced: boolean
  /** Expected score before the move, if the best one is played, and after it. */
  prior: number
  actual: number
  loss: number
  /** The engine's move, or one that is as good. */
  best: boolean
  /** Gives a man away for good, and the game is no worse for it. */
  soundSacrifice: boolean
}

function moveScores(
  uci: string,
  parentFen: string,
  before: EngineLine,
  after: EngineLine
): MoveScores {
  const side = sideToMove(parentFen)
  const forced = isForcedCheckersPosition(parentFen)
  const prior = checkersExpectedPoints(sideScore(before, side))
  const actual = checkersExpectedPoints(sideScore(after, side))
  // The engine's own move cannot lose against itself: a lower score after it is the extra ply of
  // the child search, not a mistake. A sole legal move cannot lose against an alternative.
  const choice = !forced && uci !== before.pv[0]
  const lostPoints = choice ? Math.max(0, prior - actual) : 0
  const costly = choice && isCostly(uci, parentFen, before, after, side)
  const loss = costly ? Math.max(lostPoints, MISTAKE_LOSS) : lostPoints
  return {
    side,
    forced,
    prior,
    actual,
    loss,
    best: loss === 0,
    soundSacrifice:
      !forced &&
      loss < 0.02 &&
      actual >= SOUND &&
      isCheckersSacrifice(parentFen, [uci, ...after.pv])
  }
}

/** The most the second choice may be worth for the only good move, or null if there is none. */
function onlyMoveLimit({ forced, best, prior, actual }: MoveScores): number | null {
  const worth = Math.min(prior, actual)
  return !forced && best && worth >= 0.35 ? Math.min(0.5, worth - 0.12) : null
}

/**
 * What the other moves must be like for this one to be Brilliant or Great, or null when its grade
 * does not depend on them: no better than `limit`, and for a Great move not `obvious`ly so.
 */
export function othersLimit(
  uci: string,
  parentFen: string,
  before: EngineLine,
  after: EngineLine
): { limit: number; obvious: boolean } | null {
  const scores = moveScores(uci, parentFen, before, after)
  if (scores.soundSacrifice)
    return scores.prior < DECIDED ? null : { limit: DECIDED, obvious: true }
  const limit = onlyMoveLimit(scores)
  return limit === null ? null : { limit, obvious: false }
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
  after: EngineLine,
  { book, previous, second }: CheckersMoveContext = {}
): MoveReview {
  const scores = moveScores(node.uci, parentFen, before, after)
  const { side, forced, prior, actual, best } = scores
  // The book judges its moves by far longer searches than a review.
  const loss = book ? 0 : scores.loss
  const bestMove = before.pv[0] ?? ''
  const isBest = node.uci === bestMove
  const others = second && checkersExpectedPoints(sideScore(second, side))
  const limit = onlyMoveLimit(scores)
  let classification: Classification = forced ? 'forced' : standardClassification(loss, best)
  if (forced) {
    // There was nothing to find or to miss.
  } else if (book) classification = 'book'
  else if (scores.soundSacrifice && (prior < DECIDED || (others ?? 1) < DECIDED))
    classification = 'brilliant'
  else if (limit !== null && others !== undefined && others <= limit) classification = 'great'
  else if (loss >= 0.05) {
    const played = checkersMaterialChange(parentFen, [node.uci, ...after.pv])
    const possible = keptMaterial(parentFen, before.pv)
    // A move that gives something away is a Blunder, whatever else it passed up.
    const blunders = classification === 'blunder' && (played <= -1 || provenLoss(after, side))
    const lostWin = prior >= WON && actual < WON
    if (
      !blunders &&
      ((lostWin && before.mate !== null) ||
        (possible >= 1 && possible - played >= 1) ||
        (lostWin && loss >= 0.1 && (previous?.expectedPointsLoss ?? 0) >= 0.1))
    )
      classification = 'miss'
  }
  // A slower proven win (or a faster proven loss) is good but not the best continuation.
  if (!forced && !isBest && loss < MISTAKE_LOSS && worsensProvenDistance(before, after, side))
    classification = 'excellent'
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
        return sideToMove(parent.fen) === side && move.classification !== 'forced'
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
