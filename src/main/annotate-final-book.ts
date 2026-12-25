import assert from 'node:assert/strict'
import { Chess } from 'chess.js'
import { isBookMove } from '../shared/analysis'
import { mainline, chessAt } from '../shared/game'
import type { GameDocument, ReviewReport } from '../shared/types'

export const FINAL_REVIEW_REPORT_VERSION = 8 as const

export type BookAnnotatedReview = Omit<ReviewReport, 'version'> & {
  version: typeof FINAL_REVIEW_REPORT_VERSION
}

/** Completed-primary annotation only. No grading, search, confidence or score calls. */
export function annotateFinalBookMoves(
  game: Readonly<GameDocument>,
  primary: Readonly<ReviewReport | BookAnnotatedReview>
): BookAnnotatedReview {
  assert(
    primary.version === 7 || primary.version === FINAL_REVIEW_REPORT_VERSION,
    'Book annotation requires fresh primary model 7 or idempotent annotation 8'
  )
  assert(!('mateEvidence' in primary), 'Book annotation must precede mate-sidecar binding')
  assert(
    typeof primary.completedAt === 'string' && Number.isFinite(Date.parse(primary.completedAt)),
    'Book annotation requires a completed primary report'
  )
  const nodes = mainline(game)
  assert.equal(primary.moves.length, nodes.length, 'Complete primary/mainline length mismatch')
  for (const [i, node] of nodes.entries())
    assert.equal(primary.moves[i].nodeId, node.id, 'Primary/mainline node mismatch')
  const copy = structuredClone(primary)
  return {
    ...copy,
    version: FINAL_REVIEW_REPORT_VERSION,
    moves: copy.moves.map((move, i) => {
      if (move.classification === 'book') return move
      const loss = move.expectedPointsLoss
      if (
        typeof loss !== 'number' ||
        !Number.isFinite(loss) ||
        loss < 0 ||
        loss > 1 ||
        loss >= 0.05
      )
        return move
      const node = nodes[i]
      if (!isBookMove(game, node)) return move
      if (new Chess(game.nodes[node.parentId!].fen).moves().length <= 1) return move
      if (chessAt(game, node.id).isGameOver()) return move
      return { ...move, classification: 'book' }
    })
  }
}
