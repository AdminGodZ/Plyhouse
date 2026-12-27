import type {
  Classification,
  EngineLine,
  GameDocument,
  GameKind,
  MoveReview
} from '../../../shared/types'
import { CHECKERS_LABELS, piecesGivenAway } from '../../../shared/checkers-review'
import type { ReviewMateEvidence } from '../../../shared/mate-evidence'

/** The grades each game's review gives, from the best to the worst. */
export const REVIEW_LABELS: Record<GameKind, readonly Classification[]> = {
  chess: [
    'brilliant',
    'great',
    'best',
    'excellent',
    'good',
    'book',
    'inaccuracy',
    'mistake',
    'miss',
    'blunder'
  ],
  checkers: CHECKERS_LABELS
}

/** The moves worth a look: marked in the move list, dots on the graph, steps through a review. */
export const KEY_MOVES: ReadonlySet<Classification> = new Set([
  'brilliant',
  'great',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder'
])

/** Said after a move: "6… Nf6 was a mistake". */
export const VERDICTS: Record<Classification, string> = {
  brilliant: 'was brilliant',
  great: 'was a great move',
  best: 'was the best move',
  excellent: 'was an excellent move',
  good: 'was a good move',
  book: 'is a book move',
  inaccuracy: 'was an inaccuracy',
  mistake: 'was a mistake',
  miss: 'was a missed chance',
  blunder: 'was a blunder',
  forced: 'was the only move'
}

const pawns = (cp: number): string => `${cp < 0 ? '−' : '+'}${Math.abs(cp / 100).toFixed(1)}`
/** A won game rather than a number of pawns. */
const decided = (line: EngineLine): boolean => line.mate !== null || line.proof === 'database'

/** What a move did to the game, in words. Empty when it changed nothing to speak of. */
export function changeText(before: EngineLine, after: EngineLine, kind: GameKind): string {
  const leader = (line: EngineLine): string => (line.cp >= 0 ? 'White' : 'Black')
  const win = (line: EngineLine): string =>
    line.mate ? `${kind === 'chess' ? 'mate' : 'a win'} in ${Math.abs(line.mate)}` : 'a proven win'
  if (after.mate === 0) return ''
  if (decided(after)) {
    const known = decided(before) && leader(before) === leader(after)
    return `${leader(after)} ${known ? 'still' : 'now'} has ${win(after)}.`
  }
  if (decided(before)) return `${leader(before)} had ${win(before)}.`
  const [from, to] = [pawns(before.cp), pawns(after.cp)]
  return from === to ? '' : `White went from ${from} to ${to}.`
}

const COUNTS = ['', 'a piece', 'two pieces', 'three pieces', 'four pieces', 'five pieces']

/** Says so when a bad move in checkers lost pieces for nothing, which the numbers don't show. */
export function givenAwayText(game: GameDocument, move: MoveReview): string {
  const node = game.nodes[move.nodeId]
  const parent = node?.parentId ? game.nodes[node.parentId] : undefined
  if (
    game.kind !== 'checkers' ||
    !parent ||
    !['inaccuracy', 'mistake', 'miss', 'blunder'].includes(move.classification)
  )
    return ''
  const count = piecesGivenAway(parent.fen, [node.uci, ...move.after.pv], move.before.pv)
  return count ? `This gives away ${COUNTS[count] ?? 'many pieces'}.` : ''
}

function mateEvidenceText(evidence: ReviewMateEvidence): string {
  switch (evidence.status) {
    case 'supported': {
      const mate = evidence.projectedChild?.mate
      const claim =
        mate !== null && mate !== undefined && Number.isInteger(mate) && mate !== 0
          ? `mate in ${Math.abs(mate)} for ${mate > 0 ? 'White' : 'Black'}`
          : 'a mating line'
      return `An additional search reports ${claim}. The grade remains provisional because it is unclear whether this preserves the fastest mate.`
    }
    case 'adverse':
      return 'An additional search conflicts with the primary evaluation. The grade remains provisional.'
    case 'unconfirmed':
      return 'Mate was reported before this move, but the additional search did not confirm it afterward. The grade remains provisional.'
    case 'timeout':
      return 'The additional mate check reached its time limit. The grade remains provisional.'
    case 'unsupported':
      return 'The additional mate check is unavailable for this review. The grade remains provisional.'
    case 'cancelled':
      return 'The additional mate check was cancelled. The grade remains provisional.'
    default:
      return 'The additional mate check could not finish. The grade remains provisional.'
  }
}

/** Why the grade of `move` may still change, or null when it is settled. */
export function provisionalText(game: GameDocument, move: MoveReview): string | null {
  if (!move.verification?.unresolved) return null
  const node = game.nodes[move.nodeId]
  const parent = node?.parentId ? game.nodes[node.parentId] : undefined
  const evidence = game.review?.mateEvidence
  const { gameId, engineId, nodeId, move: uci, afterFen, parentFen } = evidence?.binding ?? {}
  if (
    evidence &&
    parent &&
    gameId === game.id &&
    engineId === game.review?.engineId &&
    nodeId === node.id &&
    uci === node.uci &&
    afterFen === node.fen &&
    parentFen === parent.fen
  )
    return mateEvidenceText(evidence)
  return move.verification.remainingReasons?.includes('mate')
    ? 'A forced mate was reported before this move but has not been confirmed afterward. The grade is provisional.'
    : 'Provisional evaluation: the engine has not settled on a consistent result. A deeper review may change this label.'
}

/** Whether to name the best move: it exists, was not played, and the grade is not a top one. */
export const couldBeBetter = (game: GameDocument, move: MoveReview): boolean =>
  !!move.bestMove &&
  move.bestMove !== game.nodes[move.nodeId]?.uci &&
  !['best', 'brilliant', 'great', 'book', 'forced'].includes(move.classification)
