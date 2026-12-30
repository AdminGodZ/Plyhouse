import { createHash } from 'node:crypto'
import { Chess, type Move } from 'chess.js'
import { mainline } from '../shared/game'
import { expectedPoints, sideScore } from '../shared/analysis'
import { projectPlayedAfter } from '../shared/played-root-projection'
import { parseInfo, type UciTraceEvent } from './uci'
import type {
  GameDocument,
  ReviewReport,
  EngineLine,
  EngineProfile,
  SearchResult
} from '../shared/types'

export const CONFIRMATION_NODES = 1_000_000
export const ABORT_MS = 4_000
export const HARD_MS = 5_000
export const HARD_KILL_MS = 4_500
export interface ConfirmationFrame {
  reviewId: string
  nodeId: string
  ply: number
  move: string
  parentFen: string
  afterFen: string
  history: { initialFen: string; moves: string[] }
  historySHA256: string
  primaryBefore: EngineLine
  primaryAfter: EngineLine
  rating: number
}
export interface UtilityJob {
  snapshot?: import('./mate-evidence-assets').EvidenceSnapshot
  attemptToken?: string
  frame: ConfirmationFrame
  profile: EngineProfile
  bundledPath: string
  runtime: string
  chargedAtUTC: string
  abortAtEpochMs: number
  hardAtEpochMs: number
}
const play = (b: Chess, uci: string): Move =>
  b.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
export function selectFirstEligible(
  game: GameDocument,
  report: ReviewReport,
  deadline = Infinity
): ConfirmationFrame | null {
  if (performance.now() >= deadline) throw new Error('Confirmation selection deadline exceeded')
  const nodes = mainline(game),
    history: string[] = [],
    board = new Chess(game.nodes[game.rootId].fen)
  if (nodes.length !== report.moves.length)
    throw new Error('Primary report/mainline length mismatch')
  for (const [i, node] of nodes.entries()) {
    if (performance.now() >= deadline) throw new Error('Confirmation selection deadline exceeded')
    const review = report.moves[i],
      parent = game.nodes[node.parentId!],
      side = board.turn(),
      legalCount = board.moves().length
    if (board.fen() !== parent.fen) throw new Error('Parent history provenance mismatch')
    play(board, node.uci)
    if (board.fen() !== node.fen) throw new Error('Played history provenance mismatch')
    const after = board
    if (review.nodeId !== node.id) throw new Error('Primary node provenance mismatch')
    const rating =
      side === 'w' ? (report.whiteRating ?? report.rating) : (report.blackRating ?? report.rating)
    const before = review.before,
      played = review.after
    const actual = expectedPoints(sideScore(played, side), rating)
    const boundary = 0.75 + Math.max(0, rating - 1200) / 10000
    const eligible =
      Number.isFinite(rating) &&
      rating >= 400 &&
      rating <= 2800 &&
      before.mate !== null &&
      Number.isFinite(before.mate) &&
      before.mate * (side === 'w' ? 1 : -1) > 0 &&
      Number.isFinite(before.cp) &&
      sideScore(before, side) > 0 &&
      played.mate === null &&
      Number.isFinite(played.cp) &&
      Number.isFinite(actual) &&
      actual > boundary &&
      !after.isGameOver() &&
      legalCount > 1
    if (eligible) {
      const initialFen = game.nodes[game.rootId].fen
      return {
        reviewId: game.id,
        nodeId: node.id,
        ply: i + 1,
        move: node.uci,
        parentFen: parent.fen,
        afterFen: node.fen,
        history: { initialFen, moves: [...history] },
        historySHA256: createHash('sha256')
          .update(`${initialFen}\n${history.join(' ')}`)
          .digest('hex'),
        primaryBefore: structuredClone(before),
        primaryAfter: structuredClone(played),
        rating
      }
    }
    history.push(node.uci)
  }
  return null
}
/** Plays a game and counts its positions on the way, so that no move needs the whole game again. */
export class Replay {
  readonly board: Chess
  private seen = new Map<string, number>()
  private fen = ''
  private repeated = 0
  constructor(initialFen: string, moves: string[]) {
    this.board = new Chess(initialFen)
    this.count(this.board.fen())
    for (const uci of moves) this.play(uci)
  }
  play(uci: string): void {
    this.count(play(this.board, uci).after)
  }
  private count(fen: string): void {
    // The same position with other move counters is a repetition.
    const key = fen.split(' ').slice(0, 4).join(' ')
    this.fen = fen
    this.repeated = (this.seen.get(key) ?? 0) + 1
    this.seen.set(key, this.repeated)
  }
  /** Whether the game is over here, or a draw can be claimed. */
  rules(): { automatic: string | null; claimable: boolean } {
    const { board, repeated } = this,
      halfmove = Number(this.fen.split(' ')[4]),
      mate = board.isCheckmate()
    return {
      automatic: mate
        ? 'checkmate'
        : board.isStalemate()
          ? 'stalemate'
          : board.isInsufficientMaterial()
            ? 'insufficient-material'
            : repeated >= 5
              ? 'fivefold'
              : halfmove >= 150
                ? 'seventy-five-move'
                : null,
      claimable: !mate && (repeated >= 3 || halfmove >= 100)
    }
  }
}
export function summarizeConfirmation(
  job: UtilityJob,
  result: SearchResult | null,
  trace: UciTraceEvent[],
  outcome: string | null,
  metadata: Record<string, unknown> = {}
): Record<string, unknown> {
  const frame = job.frame,
    side = new Chess(frame.parentFen).turn(),
    adverse: Record<string, unknown>[] = []
  const exact = new Map<number, { line: EngineLine; raw: string; index: number }>(),
    observations: Record<string, unknown>[] = []
  let maxDepth = 0,
    reportedNodes = 0,
    reportedTimeMs = 0,
    positiveSeen = false,
    laterContradiction = false
  for (const [index, event] of trace.entries()) {
    if (event.direction !== 'out' || !event.text.startsWith('info ')) continue
    const raw = event.text,
      depth = Number(raw.match(/\bdepth (\d+)/)?.[1] || 0)
    maxDepth = Math.max(maxDepth, depth)
    reportedNodes = Math.max(reportedNodes, Number(raw.match(/\bnodes (\d+)/)?.[1] || 0))
    reportedTimeMs = Math.max(reportedTimeMs, Number(raw.match(/\btime (\d+)/)?.[1] || 0))
    const score = raw.match(/\bscore (cp|mate) (-?\d+)/),
      wdl = raw
        .match(/\bwdl (\d+) (\d+) (\d+)/)
        ?.slice(1)
        .map(Number)
    if (score) {
      const value = Number(score[2]),
        bound = /\b(?:lowerbound|upperbound)\b/.test(raw)
      observations.push({
        raw,
        depth,
        unit: score[1],
        rootRelative: value,
        rawWdlRoot: wdl || null,
        bound,
        elapsedMs: event.elapsedMs
      })
      if ((score[1] === 'mate' && value <= 0) || (score[1] === 'cp' && value <= 0))
        adverse.push({
          kind:
            score[1] === 'mate'
              ? 'negative-or-zero-mover-mate'
              : value === 0 && wdl?.[1] === 1000
                ? 'engine-draw-estimate'
                : 'non-winning-finite-score',
          raw
        })
      if (positiveSeen && (score[1] !== 'mate' || value <= 0)) {
        laterContradiction = true
        adverse.push({ kind: 'positive-mate-subsequently-contradicted', raw })
      }
      if (score[1] === 'mate' && value > 0) positiveSeen = true
    }
    const line = parseInfo(raw, frame.parentFen)
    if (line && line.pv[0] !== frame.move) adverse.push({ kind: 'wrong-forced-root-info', raw })
    if (line && line.pv[0] === frame.move && depth > 0) exact.set(depth, { line, raw, index })
  }
  const chosen =
    [...exact.entries()]
      .filter(([depth]) => depth < maxDepth)
      .sort(([a], [b]) => a - b)
      .at(-1)?.[1] || null
  const parent = new Chess(frame.history.initialFen)
  let frameValid: boolean
  try {
    for (const uci of frame.history.moves) play(parent, uci)
    frameValid = parent.fen() === frame.parentFen
    play(parent, frame.move)
    frameValid &&= parent.fen() === frame.afterFen
  } catch {
    frameValid = false
  }
  if (!frameValid) adverse.push({ kind: 'history-or-after-frame-mismatch' })
  const sent = trace.filter((x) => x.direction === 'in').map((x) => x.text)
  const go = `go nodes ${CONFIRMATION_NODES} searchmoves ${frame.move}`
  const position = `position fen ${frame.history.initialFen}${frame.history.moves.length ? ` moves ${frame.history.moves.join(' ')}` : ''}`
  if (
    result &&
    (result.bestMove !== frame.move ||
      !sent.includes(go) ||
      !sent.includes(position) ||
      sent.indexOf(position) > sent.indexOf(go) ||
      sent.filter((x) => x.startsWith('go ')).length !== 1)
  )
    adverse.push({ kind: 'result-or-node-root-command-mismatch' })
  let child: EngineLine | null = null,
    legalCompleteMate = false
  if (chosen && frameValid) {
    try {
      const replay = new Replay(frame.history.initialFen, frame.history.moves),
        b = replay.board
      for (const [i, uci] of chosen.line.pv.entries()) {
        const before = replay.rules(),
          defender = b.turn() !== side
        if (before.automatic) throw new Error('PV continues past automatic ending')
        if (defender && before.claimable)
          adverse.push({
            kind: 'defensive-draw-claim-before-move',
            pvPly: i + 1
          })
        replay.play(uci)
        if (i === 0 && b.fen() !== frame.afterFen) throw new Error('Wrong child frame')
        const after = replay.rules()
        if (defender && after.claimable)
          adverse.push({
            kind: 'defensive-draw-claim-by-intended-move',
            pvPly: i + 1
          })
        if (after.automatic && after.automatic !== 'checkmate')
          adverse.push({ kind: 'automatic-draw-in-PV', pvPly: i + 1 })
      }
      legalCompleteMate =
        chosen.line.mate !== null &&
        sideScore(chosen.line, side) > 0 &&
        b.isCheckmate() &&
        b.turn() !== side &&
        chosen.line.pv.length === 2 * Math.abs(chosen.line.mate) - 1
      if (chosen.line.mate !== null && sideScore(chosen.line, side) > 0 && !legalCompleteMate)
        adverse.push({ kind: 'incomplete-or-mate-distance-inconsistent-PV' })
      const after = new Chess(frame.history.initialFen)
      for (const uci of [...frame.history.moves, frame.move]) play(after, uci)
      child = projectPlayedAfter(chosen.line, side, after)
    } catch (error) {
      adverse.push({ kind: 'invalid-PV', message: String(error) })
    }
  }
  const structural = adverse.some((x) =>
    /claim|frame|mismatch|wrong|invalid|incomplete|automatic/.test(String(x.kind))
  )
  const support =
    !outcome && !!result && legalCompleteMate && frameValid && !structural && !laterContradiction
  const status =
    outcome ||
    (support
      ? 'engine-reports-winning-mate'
      : structural
        ? 'invalid-or-contradictory-evidence'
        : adverse.length
          ? 'adverse-evidence'
          : 'unconfirmed-finite-or-incomplete')
  return {
    status,
    message: support
      ? 'Engine reports a winning mate after this move. Primary grade and evaluation are unchanged.'
      : 'Confirmation is unconfirmed or adverse. Primary review is unchanged.',
    nodeId: frame.nodeId,
    ply: frame.ply,
    move: frame.move,
    frame: {
      parentFen: frame.parentFen,
      afterFen: frame.afterFen,
      initialFen: frame.history.initialFen,
      historySHA256: frame.historySHA256,
      historyPlies: frame.history.moves.length,
      rootSideToMove: side,
      childSideToMove: parent.turn()
    },
    rootEvidence: chosen
      ? {
          line: chosen.line,
          raw: chosen.raw,
          attainedDepth: chosen.line.depth,
          source: 'completed-unbounded-root-iteration-with-later-depth-witness'
        }
      : null,
    childEvidence: child
      ? {
          line: child,
          source: 'same shared existing root-to-child projection; not a separate child search',
          sourceRootAttainedDepth: chosen!.line.depth
        }
      : null,
    primaryAfterDepth: frame.primaryAfter.depth,
    primaryAfterUnchanged: true,
    primaryGradeUnchanged: true,
    primaryScoreUnchanged: true,
    matingEfficiency:
      chosen?.line.depth !== frame.primaryAfter.depth
        ? 'unresolved-unequal-attained-depths'
        : 'not-certified',
    optimalityProven: false,
    universalMateCertificate: false,
    uncertainty: true,
    queryCoherentPositiveMate: support,
    actualReportedNodes: reportedNodes,
    engineReportedTimeMs: reportedTimeMs,
    rawScoreObservations: observations,
    adverseSignals: adverse,
    result,
    trace,
    provenance: metadata
  }
}
