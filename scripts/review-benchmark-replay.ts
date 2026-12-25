import { Chess } from 'chess.js'
import { ANALYSIS_MODEL_VERSION, averageAccuracy, classifyMove } from '../src/shared/analysis'
import { mainline } from '../src/shared/game'
import {
  annotateFinalBookMoves,
  FINAL_REVIEW_REPORT_VERSION
} from '../src/main/annotate-final-book'
import type { GameDocument, ReviewReport, MoveReview } from '../src/shared/types'

export interface RecordedReviewPosition {
  beforeFen: string
  afterFen: string
  playedMove: string
}
export interface ReviewReplayProvenance {
  sourceReportVersion: number | null
  sourceCompletedAt: string | null
  replayedAt: string
  primaryModelVersion: typeof ANALYSIS_MODEL_VERSION
  finalReportVersion: typeof FINAL_REVIEW_REPORT_VERSION
  annotationStage: 'final-book-v1-after-complete-primary'
  sourceConfidence: 'retained-source-metadata-not-recomputed'
  preboundMateEvidenceDiscarded: boolean
  recordedPositionsVerified: boolean
}
export function currentReviewBenchmarkIdentity(report?: ReviewReport): {
  modelVersion: typeof FINAL_REVIEW_REPORT_VERSION
  primaryModelVersion: typeof ANALYSIS_MODEL_VERSION
  finalReportVersion: typeof FINAL_REVIEW_REPORT_VERSION
  annotationStage: 'final-book-v1-after-complete-primary'
} {
  if (report && report.version !== FINAL_REVIEW_REPORT_VERSION)
    throw new Error('Current benchmark expected final annotated report version 8.')
  return {
    modelVersion: FINAL_REVIEW_REPORT_VERSION,
    primaryModelVersion: ANALYSIS_MODEL_VERSION,
    finalReportVersion: FINAL_REVIEW_REPORT_VERSION,
    annotationStage: 'final-book-v1-after-complete-primary'
  }
}

/** Pure current replay over recorded evaluations. No engine, confidence reconstruction or sidecar rebinding. */
export function replayCurrentReviewSnapshot(
  game: GameDocument,
  saved: { report: ReviewReport; positions?: RecordedReviewPosition[] },
  fallbackRating: number,
  name = 'snapshot',
  replayedAt?: string
): { report: ReviewReport; primary7: ReviewReport; provenance: ReviewReplayProvenance } {
  const nodes = mainline(game),
    original = JSON.stringify(saved)
  if (saved.report.moves.length !== nodes.length)
    throw new Error(`Snapshot does not match ${name}.`)
  if (saved.report.moves.some((move) => !move.alternatives))
    throw new Error('Snapshot lacks candidate evaluations. Run a live benchmark first.')
  const moves: MoveReview[] = []
  for (const [ply, node] of nodes.entries()) {
    const raw = saved.report.moves[ply],
      position = {
        beforeFen: game.nodes[node.parentId!].fen,
        afterFen: node.fen,
        playedMove: node.uci
      },
      recorded = saved.positions?.[ply]
    if (
      saved.positions &&
      (saved.positions.length !== nodes.length ||
        !recorded ||
        recorded.beforeFen !== position.beforeFen ||
        recorded.afterFen !== position.afterFen ||
        recorded.playedMove !== position.playedMove)
    )
      throw new Error(`Snapshot position does not match ${name} at ply ${ply + 1}.`)
    try {
      for (const [fen, line] of [
        [position.beforeFen, raw.before],
        [position.afterFen, raw.after],
        ...(raw.sacrificeLine ? [[position.afterFen, raw.sacrificeLine] as const] : []),
        ...raw.alternatives!.map((line) => [position.beforeFen, line] as const)
      ] as const) {
        const board = new Chess(fen)
        for (const move of line.pv)
          board.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })
      }
      if (raw.bestMove !== raw.before.pv[0]) throw new Error('Best root does not match its PV.')
      const played = raw.alternatives!.find((line) => line.pv[0] === node.uci)
      if (played && JSON.stringify(played.pv.slice(1)) !== JSON.stringify(raw.after.pv))
        throw new Error('Played root does not match the resulting PV.')
    } catch (error) {
      throw new Error(`Snapshot PV does not match ${name} at ply ${ply + 1}.`, { cause: error })
    }
    const side = game.nodes[node.parentId!].fen.split(' ')[1],
      rating =
        (side === 'w' ? saved.report.whiteRating : saved.report.blackRating) ?? fallbackRating
    moves.push({
      ...classifyMove(
        game,
        node,
        raw.before,
        raw.after,
        raw.alternatives!,
        rating,
        moves.at(-1),
        raw.sacrificeLine
      ),
      verification: raw.verification
    })
  }
  const { mateEvidence, ...unboundSource } = saved.report
  void mateEvidence
  const primary7: ReviewReport = {
    ...unboundSource,
    version: ANALYSIS_MODEL_VERSION,
    moves,
    whiteAccuracy: averageAccuracy(moves, game, 'w'),
    blackAccuracy: averageAccuracy(moves, game, 'b'),
    completedAt: replayedAt ?? new Date().toISOString()
  }
  const report = annotateFinalBookMoves(game, primary7)
  if (JSON.stringify(saved) !== original) throw new Error('Snapshot mutated during replay.')
  currentReviewBenchmarkIdentity(report)
  return {
    report,
    primary7,
    provenance: {
      sourceReportVersion: typeof saved.report.version === 'number' ? saved.report.version : null,
      sourceCompletedAt:
        typeof saved.report.completedAt === 'string' ? saved.report.completedAt : null,
      replayedAt: primary7.completedAt,
      primaryModelVersion: ANALYSIS_MODEL_VERSION,
      finalReportVersion: FINAL_REVIEW_REPORT_VERSION,
      annotationStage: 'final-book-v1-after-complete-primary',
      sourceConfidence: 'retained-source-metadata-not-recomputed',
      preboundMateEvidenceDiscarded: 'mateEvidence' in saved.report,
      recordedPositionsVerified: !!saved.positions
    }
  }
}
