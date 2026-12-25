import { Chess } from 'chess.js'
import { sideScore } from './analysis'
import { lineMaterialChange } from './tactics'
import type { EngineLine, MoveReview, ReviewVerificationReason, SearchResult, Side } from './types'

// These are Plyhouse search-budget heuristics, not Chess.com's private rules.
const CLASSIFICATION_BOUNDARIES = [0.02, 0.05, 0.1, 0.2]
const BOUNDARY_MARGIN = 0.005
const SCORE_INSTABILITY_CP = 50
const SCORE_DISAGREEMENT_CP = 10

function unstableRoots(roots: EngineLine[]): boolean {
  if (roots.length < 2) return false
  const latest = roots.at(-1)!
  return roots.slice(0, -1).some((root) => {
    const mateChanged =
      (root.mate === null) !== (latest.mate === null) ||
      (root.mate !== null && latest.mate !== null && Math.sign(root.cp) !== Math.sign(latest.cp))
    return (
      root.pv[0] !== latest.pv[0] ||
      mateChanged ||
      (root.mate === null &&
        latest.mate === null &&
        Math.abs(root.cp - latest.cp) >= SCORE_INSTABILITY_CP)
    )
  })
}

/** Evidence that still prevents treating the last search as settled. */
export function unresolvedSearchReasons(
  fen: string,
  review: MoveReview,
  result: SearchResult,
  requestedDepth: number,
  played?: { move: string; forcedResult?: SearchResult | null; outcomeKnown?: boolean }
): ReviewVerificationReason[] {
  const side = new Chess(fen).turn()
  const reasons: ReviewVerificationReason[] = []
  if (sideScore(review.after, side) > sideScore(review.before, side) + SCORE_DISAGREEMENT_CP)
    reasons.push('score-disagreement')
  if (
    review.before.depth < requestedDepth ||
    review.after.depth < review.before.depth ||
    result.lines.length < Math.min(3, new Chess(fen).moves().length)
  )
    reasons.push('incomplete-search')
  // An interrupted iteration can publish a bestmove that differs from the
  // last complete MultiPV snapshot. Keep its scores consistent and verify it.
  const roots =
    result.recentIterations?.flatMap((iteration) =>
      iteration.lines[0] ? [iteration.lines[0]] : []
    ) ??
    result.recentRoots ??
    []
  // Final confidence can also inspect the fixed played root. Keep a forced
  // search's iterations separate from unrestricted candidate estimates.
  const playedResult = played?.forcedResult ?? result
  const playedRoots =
    played && !played.outcomeKnown
      ? (playedResult.recentIterations?.flatMap((iteration) => {
          const line = iteration.lines.find((line) => line.pv[0] === played.move)
          return line ? [line] : []
        }) ??
        playedResult.recentRoots?.filter((line) => line.pv[0] === played.move) ??
        [])
      : []
  if (result.bestMove !== review.before.pv[0] || unstableRoots(roots) || unstableRoots(playedRoots))
    reasons.push('root-instability')
  // Only the final assessment has explicit played-outcome evidence. A finite
  // score does not confirm whether the previously reported mate is retained.
  if (
    played?.outcomeKnown === false &&
    review.before.mate !== null &&
    Number.isFinite(review.before.mate) &&
    review.before.mate * (side === 'w' ? 1 : -1) > 0 &&
    Number.isFinite(review.before.cp) &&
    sideScore(review.before, side) > 0 &&
    review.after.mate === null &&
    Number.isFinite(review.after.cp)
  )
    reasons.push('mate')
  return reasons
}

/** Decide where to spend more search without relying on a missed-tactic label. */
export function reviewVerificationReasons(
  fen: string,
  playedMove: string,
  review: MoveReview,
  result: SearchResult,
  requestedDepth: number,
  playedOutsideCandidates: boolean
): ReviewVerificationReason[] {
  const reasons = unresolvedSearchReasons(fen, review, result, requestedDepth)
  // Known theory with negligible loss does not need a second search just
  // because the engine's preferred opening move changed at a recent depth.
  if (review.classification === 'book')
    return reasons.filter((reason) => reason !== 'root-instability')
  if (['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(review.classification))
    reasons.push('critical-label')
  if (review.before.mate !== null || review.after.mate !== null) reasons.push('mate')
  if (playedOutsideCandidates) reasons.push('played-outside-candidates')
  if (
    playedMove !== review.bestMove &&
    CLASSIFICATION_BOUNDARIES.some(
      (boundary) => Math.abs(review.expectedPointsLoss - boundary) <= BOUNDARY_MARGIN
    )
  )
    reasons.push('classification-boundary')
  if (playedMove !== review.bestMove) {
    const side = new Chess(fen).turn() as Side
    const bestMaterial = lineMaterialChange(fen, review.before.pv, side)
    const playedMaterial = lineMaterialChange(fen, [playedMove, ...review.after.pv], side)
    if (bestMaterial >= 100 && bestMaterial - playedMaterial >= 100)
      reasons.push('tactical-opportunity')
  }
  return [...new Set(reasons)]
}
