import { Chess } from 'chess.js'
import type { Classification, EngineLine, GameDocument, GameNode, MoveReview, Side } from './types'
import { pathTo } from './game'
import { openingPositions } from './opening-book'
import {
  SACRIFICE,
  lineMaterialDeficit,
  sacrificedMaterial,
  sacrificeEvidence,
  tacticalMaterialChange
} from './tactics'

export const ANALYSIS_MODEL_VERSION = 7 as const
// Calibrated on the three public-archive tuning games, never the labeled reviews.
// This power mean reduces the dilution of serious errors by many easy moves.
const ACCURACY_DECAY = 7.1

// Chess.com publishes classification bands, but not its rating model or CAPS2.
// This versioned model is an explicit approximation, not a CAPS2 implementation.
export function expectedPoints(cp: number, rating: number): number {
  const scale = 175 + (2400 - Math.min(2800, Math.max(400, rating))) * 0.07
  return 1 / (1 + Math.exp(-Math.max(-100000, Math.min(100000, cp)) / scale))
}
export function sideScore(line: EngineLine, side: Side): number {
  return line.cp * (side === 'w' ? 1 : -1)
}
/**
 * What a move that costs a pawn (a man in checkers) or lets the opponent win by force loses at least
 * when the side that played it is not ahead. In a lost game the expected points hardly move anymore,
 * so without this every blunder there would be Excellent. Chess.com's formula has the same gap, but
 * its reviews call such moves mistakes.
 */
export const MISTAKE_LOSS = 0.1
/** A pawn, or a man in checkers, in hundredths. */
export const COSTLY_DROP = 100

export function standardClassification(loss: number, isBest: boolean): Classification {
  if (isBest) return 'best'
  if (loss < 0.02) return 'excellent'
  if (loss < 0.05) return 'good'
  if (loss < 0.1) return 'inaccuracy'
  if (loss < 0.2) return 'mistake'
  return 'blunder'
}
export function moveAccuracy(loss: number): number {
  return Math.max(0, Math.min(100, 100 * Math.exp(-ACCURACY_DECAY * Math.max(0, loss))))
}
export function averageAccuracy(
  moves: MoveReview[],
  game: GameDocument,
  side: Side
): number | null {
  const values = moves
    .filter((move) => {
      const position = new Chess(game.nodes[game.nodes[move.nodeId].parentId!].fen)
      return position.turn() === side && position.moves().length > 1
    })
    .map((move) => move.accuracy)
  return gameAccuracy(values)
}
/** Whole-game accuracy from move accuracies (a square-root power mean), or null for none. */
export function gameAccuracy(values: number[]): number | null {
  if (!values.length) return null
  const meanRoot =
    values.reduce((total, accuracy) => total + Math.sqrt(accuracy), 0) / values.length
  return Math.round(meanRoot * meanRoot * 10) / 10
}
function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}
export function isBookMove(game: GameDocument, node: GameNode): boolean {
  const path = pathTo(game, node.id)
  return (
    path.length <= 40 && path.every((position) => openingPositions.has(positionKey(position.fen)))
  )
}
/** Whether a move takes back on the square where the opponent has just captured. */
function takesBack(previous: GameNode, node: GameNode): boolean {
  return previous.san.includes('x') && previous.uci.slice(2, 4) === node.uci.slice(2, 4)
}
export function isSoundSacrifice(beforeFen: string, afterFen: string, uci: string): boolean {
  return sacrificeEvidence(beforeFen, afterFen, uci) !== null
}
function worsensMateDistance(before: EngineLine, after: EngineLine, side: Side): boolean {
  if (
    before.mate === null ||
    after.mate === null ||
    before.depth <= 0 ||
    before.depth !== after.depth ||
    Math.abs(before.mate) === 0
  )
    return false
  const winning = sideScore(before, side) > 0
  if (winning !== sideScore(after, side) > 0) return false
  // A winning mate after our move has one fewer move by the eventual winner.
  // When we are losing, that winner has not moved yet, so its count is unchanged.
  return winning
    ? Math.abs(after.mate) + 1 > Math.abs(before.mate)
    : Math.abs(after.mate) < Math.abs(before.mate)
}
/**
 * The material a move offers, or null if it offers none or the game is as good as won
 * without giving anything away. Another winning sacrifice doesn't make this one needless.
 */
export function neededSacrifice(
  parentFen: string,
  node: GameNode,
  before: EngineLine,
  alternatives: EngineLine[],
  rating: number
): ReturnType<typeof sacrificeEvidence> {
  const side = new Chess(parentFen).turn()
  const wins = (line: EngineLine): boolean => expectedPoints(sideScore(line, side), rating) >= 0.9
  const others = alternatives.filter((line) => line.pv[0] !== node.uci)
  // No move left out by the search is better than the last candidate.
  if (wins(others.at(-1) ?? before)) return null
  const offer = sacrificeEvidence(parentFen, node.fen, node.uci)
  if (!offer) return null
  const needless = others.some((line) => {
    if (!wins(line)) return false
    const uci = line.pv[0]
    if (!uci) return true
    const position = new Chess(parentFen)
    position.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    return !sacrificeEvidence(parentFen, position.fen(), uci)
  })
  return needless ? null : offer
}
/** The parts of the move before that a grade takes into account. */
export type PreviousMove = Pick<MoveReview, 'classification' | 'expectedPointsLoss'>
export function classifyMove(
  game: GameDocument,
  node: GameNode,
  before: EngineLine,
  after: EngineLine,
  alternatives: EngineLine[],
  rating: number,
  previous?: PreviousMove,
  sacrificeLine?: EngineLine
): MoveReview {
  const parent = game.nodes[node.parentId!]
  const position = new Chess(parent.fen)
  const side = position.turn()
  const forced = position.moves().length === 1
  const prior = expectedPoints(sideScore(before, side), rating)
  const actual = expectedPoints(sideScore(after, side), rating)
  // A forced legal move cannot lose points relative to a legal alternative.
  // Search instability must not penalize a player who has no choice.
  const lostPoints = forced ? 0 : Math.max(0, prior - actual)
  const bestMove = before.pv[0] || ''
  const worseMate = !forced && node.uci !== bestMove && worsensMateDistance(before, after, side)
  const isBest = node.uci === bestMove || (lostPoints === 0 && !worseMate)
  const second = alternatives.find((line) => line.pv[0] !== node.uci)
  const secondPoints = second ? expectedPoints(sideScore(second, side), rating) : prior
  const priorSide = sideScore(before, side)
  const afterSide = sideScore(after, side)
  const mateBefore = before.mate !== null && priorSide > 0
  const mateAfter = after.mate !== null && afterSide > 0
  const allowsMate =
    after.mate !== null && afterSide < 0 && !(before.mate !== null && priorSide < 0)
  const costly =
    !forced &&
    node.uci !== bestMove &&
    actual < 0.5 &&
    (allowsMate || priorSide - afterSide >= COSTLY_DROP)
  const loss = costly ? Math.max(lostPoints, MISTAKE_LOSS) : lostPoints
  let classification = standardClassification(loss, isBest)
  const playedLine = [node.uci, ...after.pv]
  const playedMaterial = tacticalMaterialChange(parent.fen, playedLine, side)
  const bestMaterial = tacticalMaterialChange(parent.fen, before.pv, side)
  // A settled loss later in the PV can be unrelated to this move. Require
  // the direct loss to belong to its early tactical episode as well.
  const concreteLoss =
    playedMaterial <= -100 && lineMaterialDeficit(parent.fen, playedLine, side, true) >= 100
  // Tactical recovery matters in equal or losing positions as well as winning
  // ones. Only the early forcing episode can establish this material chance.
  const missedTactic = bestMaterial - playedMaterial >= 100 && bestMaterial >= 100
  const winBoundary = 0.75 + Math.max(0, rating - 1200) / 10000
  const soundBoundary = rating < 1200 ? 0.4 : 0.45
  // Taking back is often the only good move, but nobody has to find it.
  const onlyGood =
    second &&
    prior >= 0.35 &&
    secondPoints <= 0.5 &&
    prior - secondPoints >= 0.12 &&
    !takesBack(parent, node)
  // Established opening theory need not be the engine's first choice, but a
  // named trap that loses substantial expected points must still be graded.
  // Chess.com keeps dubious known moves such as 1. f4 as Book, so only a
  // Mistake-sized loss removes a move from the book.
  const book =
    !forced &&
    isBookMove(game, node) &&
    loss < 0.1 &&
    (!previous || previous.classification === 'book')
  let brilliant = false
  if (!book && loss < 0.02 && actual >= soundBoundary && !forced) {
    const offer = neededSacrifice(parent.fen, node, before, alternatives, rating)
    if (offer && sacrificeLine) {
      const capture = new Chess(node.fen)
        .moves({ verbose: true })
        .find(
          (move) =>
            move.captured &&
            move.to === offer.square &&
            move.from + move.to + (move.promotion || '') === sacrificeLine.pv[0]
        )
      const acceptanceScore = sideScore(sacrificeLine, side)
      // The best reply may decline a genuine sacrifice. Evaluate accepting it.
      brilliant =
        !!capture &&
        expectedPoints(acceptanceScore, rating) >= soundBoundary &&
        ((sacrificeLine.mate !== null && acceptanceScore > 0) ||
          sacrificedMaterial(parent.fen, [node.uci, ...sacrificeLine.pv], side, offer.square) >=
            SACRIFICE)
    } else if (offer) {
      // Older saved reviews have no acceptance search. Preserve their
      // conservative best-line witness when replaying those snapshots.
      brilliant = lineMaterialDeficit(parent.fen, playedLine, side) >= SACRIFICE
    }
  }
  const concreteBlunder = classification === 'blunder' && (allowsMate || concreteLoss)
  if (classification === 'blunder' && !concreteBlunder) classification = 'mistake'
  if (book) classification = 'book'
  else if (brilliant) classification = 'brilliant'
  else if (isBest && onlyGood && !forced) classification = 'great'
  else if (
    !forced &&
    node.uci !== bestMove &&
    !allowsMate &&
    !concreteBlunder &&
    // A bounded search can omit a retained mate while still finding a strong
    // win. Missing mate output alone does not establish a lost opportunity.
    ((mateBefore && !mateAfter && actual < winBoundary) ||
      (loss >= 0.05 && missedTactic) ||
      (previous &&
        previous.expectedPointsLoss >= 0.1 &&
        prior >= winBoundary &&
        actual < winBoundary &&
        loss >= 0.1))
  )
    classification = 'miss'
  // Mate scores saturate the outcome model at 0 or 1. A reported slower win
  // or faster loss is still not a tied best continuation at this depth.
  if (worseMate) classification = 'excellent'
  return {
    nodeId: node.id,
    classification,
    before,
    after,
    alternatives,
    sacrificeLine,
    bestMove,
    expectedPointsLoss: loss,
    accuracy: moveAccuracy(loss)
  }
}
