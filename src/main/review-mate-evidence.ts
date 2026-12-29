import { createHash } from 'node:crypto'
import { basename, isAbsolute } from 'node:path'
import { Chess } from 'chess.js'
import { mainline } from '../shared/game'
import { isEvidenceLine } from '../shared/evidence-line'
import { reviewContextSignature, type ReviewMateEvidence } from '../shared/mate-evidence'
import { projectPlayedAfter } from '../shared/played-root-projection'
import type { GameDocument, ReviewReport, EngineProfile, EngineLine } from '../shared/types'
import { bundledEngines } from './bundled-engines'
import type { EvidenceSnapshot } from './mate-evidence-assets'
import { rules, type ConfirmationFrame } from './mate-evidence-core'
import { object } from './mate-evidence-wire'

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
export function primaryReportSHA256(report: ReviewReport): string {
  const { mateEvidence, ...primary } = report
  void mateEvidence
  return sha(JSON.stringify(primary))
}
const hash = (x: unknown): boolean => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
const integer = (n: unknown, max: number): boolean =>
  Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) <= max
const text = (s: unknown, max: number): boolean =>
  typeof s === 'string' && s.length <= max && !/[\0\r\n]/.test(s)
const statuses = [
  'supported',
  'unconfirmed',
  'adverse',
  'timeout',
  'cancelled',
  'unsupported',
  'failed'
]

/** Invalid/stale secondary data is dropped; the primary report is preserved. */
export function validateMateEvidence(
  value: unknown,
  game: GameDocument,
  report: ReviewReport
): ReviewMateEvidence | null {
  try {
    if (!value || typeof value !== 'object' || JSON.stringify(value).length > 131072) return null
    const x = value as ReviewMateEvidence,
      b = x.binding,
      w = x.work,
      backend = x.backend
    if (
      x.schemaVersion !== 1 ||
      (x.reason !== null && !text(x.reason, 300)) ||
      !statuses.includes(x.status) ||
      !b ||
      !w ||
      !backend ||
      !x.cleanup ||
      !integer(b.ply, 10000) ||
      b.ply < 1 ||
      !integer(b.historyPlies, 9999) ||
      !hash(b.historySHA256) ||
      !hash(b.reviewContextSHA256) ||
      !hash(b.primaryReportSHA256) ||
      !hash(b.profileSHA256) ||
      b.gameId !== game.id ||
      b.engineId !== report.engineId ||
      b.primaryReportSHA256 !== primaryReportSHA256(report) ||
      b.reviewContextSHA256 !== sha(reviewContextSignature(game))
    )
      return null
    const nodes = mainline(game),
      node = nodes[b.ply - 1]
    if (
      !node ||
      report.moves.length !== nodes.length ||
      report.moves[b.ply - 1].nodeId !== b.nodeId ||
      node.id !== b.nodeId ||
      node.uci !== b.move ||
      node.fen !== b.afterFen ||
      game.nodes[node.parentId!].fen !== b.parentFen ||
      game.nodes[game.rootId].fen !== b.initialFen ||
      b.historyPlies !== b.ply - 1
    )
      return null
    const history = nodes.slice(0, b.ply - 1).map((m) => m.uci)
    if (
      sha(`${b.initialFen}\n${history.join(' ')}`) !== b.historySHA256 ||
      !['native', 'full', 'lite'].includes(backend.kind) ||
      backend.engineId !== b.engineId ||
      (backend.reportedName !== null && !text(backend.reportedName, 200)) ||
      typeof backend.transportObserved !== 'boolean' ||
      typeof backend.assetsMatchedPrimary !== 'boolean' ||
      (backend.transportObserved
        ? !text(backend.executable, 4096) ||
          !Array.isArray(backend.args) ||
          backend.args.length > 4 ||
          !backend.args.every((a) => text(a, 4096))
        : backend.executable !== null || backend.args !== null) ||
      !integer(backend.hashMiB, 4096) ||
      backend.hashMiB < 1 ||
      !integer(backend.threads, 16) ||
      backend.threads < 1 ||
      backend.fullStrength !== true ||
      !text(backend.nodeVersion, 40) ||
      !Array.isArray(backend.assets) ||
      backend.assets.length > 4 ||
      !backend.assets.every((a) => text(a.path, 4096) && hash(a.sha256))
    )
      return null
    if (
      !integer(w.attempts, 1) ||
      ![0, 1000000].includes(w.requestedNodes) ||
      w.requestedNodes !== w.attempts * 1000000 ||
      !integer(w.reportedNodes, 1000000000) ||
      !Number.isFinite(w.engineTimeMs) ||
      w.engineTimeMs < 0 ||
      w.engineTimeMs > 10000 ||
      !Number.isFinite(w.wallMs) ||
      w.wallMs < 0 ||
      w.wallMs > 10000 ||
      w.abortMs !== 4000 ||
      w.hardKillMs !== 4500 ||
      w.cleanupDeadlineMs !== 5000 ||
      w.retries !== 0 ||
      !integer(x.primaryAfterDepth, 255) ||
      x.primaryAfterDepth !== report.moves[b.ply - 1].after.depth ||
      typeof x.cleanup.notStarted !== 'boolean' ||
      x.cleanup.notStarted !== (w.attempts === 0) ||
      typeof x.cleanup.verified !== 'boolean' ||
      typeof x.cleanup.groupEmpty !== 'boolean' ||
      typeof x.cleanup.engineCloseAcknowledged !== 'boolean'
    )
      return null
    if (
      !Array.isArray(x.observations) ||
      x.observations.length > 128 ||
      !x.observations.every(
        (o) =>
          integer(o.depth, 255) &&
          ['cp', 'mate'].includes(o.unit) &&
          Number.isFinite(o.rootRelative) &&
          Math.abs(o.rootRelative) <= 1000000 &&
          typeof o.bound === 'boolean'
      ) ||
      !Array.isArray(x.adverse) ||
      x.adverse.length > 32 ||
      !x.adverse.every((s) => text(s, 100)) ||
      typeof x.observationsTruncated !== 'boolean' ||
      !['unresolved-unequal-depths', 'not-certified'].includes(x.matingEfficiency) ||
      x.optimalityProven !== false ||
      x.universalMateCertificate !== false ||
      !text(x.capturedAt, 40) ||
      !Number.isFinite(Date.parse(x.capturedAt))
    )
      return null
    const board = new Chess(b.initialFen)
    for (const m of history) board.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
    if (board.fen() !== b.parentFen) return null
    const mover = board.turn()
    board.move({ from: b.move.slice(0, 2), to: b.move.slice(2, 4), promotion: b.move[4] })
    if (board.fen() !== b.afterFen) return null
    if (x.root !== null) {
      if (!isEvidenceLine(x.root) || x.root.pv[0] !== b.move || !isEvidenceLine(x.projectedChild))
        return null
      if (
        JSON.stringify(projectPlayedAfter(x.root, mover, board)) !==
        JSON.stringify(x.projectedChild)
      )
        return null
      const pv = new Chess(b.initialFen)
      for (const m of history) pv.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
      for (const m of x.root.pv) {
        const actor = pv.turn()
        const r = rules(pv)
        if (
          x.status === 'supported' &&
          ((r.automatic && r.automatic !== 'checkmate') || (r.claimable && pv.turn() !== mover))
        )
          return null
        pv.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
        const after = rules(pv)
        if (
          x.status === 'supported' &&
          ((after.automatic && after.automatic !== 'checkmate') ||
            (actor !== mover && after.claimable))
        )
          return null
      }
      if (
        x.status === 'supported' &&
        (!pv.isCheckmate() ||
          pv.turn() === mover ||
          x.root.mate === null ||
          x.root.mate * (mover === 'w' ? 1 : -1) <= 0 ||
          x.root.pv.length !== 2 * Math.abs(x.root.mate) - 1)
      )
        return null
      if (
        x.root.depth !== x.primaryAfterDepth &&
        x.matingEfficiency !== 'unresolved-unequal-depths'
      )
        return null
    } else if (x.projectedChild !== null || x.status === 'supported') return null
    if (x.status === 'supported') {
      if (
        !x.root ||
        !x.observations.some(
          (o) =>
            !o.bound &&
            o.unit === 'mate' &&
            o.depth === x.root!.depth &&
            o.rootRelative === x.root!.mate! * (mover === 'w' ? 1 : -1)
        )
      )
        return null
      if (
        x.root.cp !== Math.sign(x.root.mate!) * (100000 - Math.abs(x.root.mate!)) ||
        x.root.nodes <= 0 ||
        w.reportedNodes < x.root.nodes
      )
        return null
      if (
        !backend.reportedName ||
        !/^Stockfish\s+(?:19|[2-9]\d)\b/i.test(backend.reportedName) ||
        !backend.executable ||
        !isAbsolute(backend.executable) ||
        !backend.assets.length ||
        !backend.assets.some((a) => a.path === backend.executable) ||
        new Set(backend.assets.map((a) => a.path)).size !== backend.assets.length
      )
        return null
      let positive = false
      for (const observation of x.observations) {
        if (observation.rootRelative <= 0 || (positive && observation.unit !== 'mate')) return null
        if (observation.unit === 'mate' && observation.rootRelative > 0) positive = true
      }
    }
    if (
      (backend.kind === 'full' && b.engineId !== 'stockfish') ||
      (backend.kind === 'lite' && b.engineId !== 'stockfish-lite') ||
      (backend.kind === 'native' && ['stockfish', 'stockfish-lite'].includes(b.engineId))
    )
      return null
    if (backend.transportObserved) {
      if (!backend.args || backend.args.length > (backend.kind === 'native' ? 0 : 1)) return null
      // Lite is a script. So was the full Stockfish of Plyhouse 1.6 and older.
      const [script] = backend.args
      if (
        script === undefined
          ? backend.kind === 'lite'
          : // Plyhouse 1.4 and older came with builds without threads.
            basename(script).replace('-single', '') !==
            (backend.kind === 'full' ? 'stockfish-19.js' : bundledEngines[1].file)
      )
        return null
      if (
        x.status === 'supported' &&
        script !== undefined &&
        (!backend.assets.some((a) => a.path === script) ||
          !backend.assets.some((a) => a.path === script.replace(/\.js$/, '.wasm')))
      )
        return null
    }
    if (
      x.status === 'supported' &&
      (w.attempts !== 1 ||
        w.requestedNodes !== 1000000 ||
        backend.threads !== 1 ||
        !backend.transportObserved ||
        !backend.assetsMatchedPrimary ||
        backend.reportedName === null ||
        !x.cleanup.verified ||
        !x.cleanup.groupEmpty ||
        !x.cleanup.engineCloseAcknowledged ||
        x.adverse.length ||
        x.observationsTruncated ||
        w.wallMs > 5000)
    )
      return null
    return structuredClone(x)
  } catch {
    return null
  }
}
export function validateStoredMateEvidence(game: GameDocument): GameDocument {
  if (game.review?.mateEvidence !== undefined) {
    const evidence = validateMateEvidence(game.review.mateEvidence, game, game.review)
    if (evidence) game.review.mateEvidence = evidence
    else delete game.review.mateEvidence
  }
  return game
}

export function createMateEvidence(
  game: GameDocument,
  report: ReviewReport,
  profile: EngineProfile,
  snapshot: EvidenceSnapshot,
  envelope: Record<string, unknown>
): ReviewMateEvidence | undefined {
  const frame = envelope.sourceFrame as ConfirmationFrame | null
  const e = object(envelope.confirmation),
    budget = object(envelope.budget)
  if (!frame || !e || !budget) return undefined
  const supervision = object(e.supervision) || {},
    provenance = object(e.provenance) || {},
    transport = object(supervision.transport) || object(provenance.transport) || {}
  const rawRoot = object(e.rootEvidence)?.line,
    rawChild = object(e.childEvidence)?.line
  let root = isEvidenceLine(rawRoot) ? rawRoot : null,
    projectedChild = isEvidenceLine(rawChild) ? rawChild : null
  const rawAdverseCount = Array.isArray(e.adverseSignals) ? e.adverseSignals.length : 0
  const adverse = Array.isArray(e.adverseSignals)
    ? e.adverseSignals.map((a) => String(object(a)?.kind || 'unknown-adverse')).slice(0, 32)
    : []
  // An invalid PV is uncertainty rather than a board preview containing illegal moves.
  if (root && projectedChild) {
    try {
      const b = new Chess(frame.history.initialFen)
      for (const m of [...frame.history.moves, ...root.pv])
        b.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
    } catch {
      root = null
      projectedChild = null
      adverse.push('invalid-pv-rejected')
    }
  } else {
    root = null
    projectedChild = null
  }
  const observations = Array.isArray(e.rawScoreObservations)
    ? (e.rawScoreObservations as {
        depth: number
        unit: 'cp' | 'mate'
        rootRelative: number
        bound: boolean
      }[])
    : []
  const rawStatus = String(e.status),
    truncated = observations.length > 128 || adverse.length > 32 || rawAdverseCount > 32
  const status: ReviewMateEvidence['status'] =
    rawStatus === 'engine-reports-winning-mate' && !truncated && root && !adverse.length
      ? 'supported'
      : /invalid|adverse|contradict/.test(rawStatus) || truncated || adverse.length > 0
        ? 'adverse'
        : /timeout|deadline/.test(rawStatus)
          ? 'timeout'
          : /cancel/.test(rawStatus)
            ? 'cancelled'
            : /unsupported/.test(rawStatus)
              ? 'unsupported'
              : /unconfirmed/.test(rawStatus)
                ? 'unconfirmed'
                : 'failed'
  const value: ReviewMateEvidence = {
    schemaVersion: 1,
    status,
    reason:
      typeof e.reason === 'string'
        ? e.reason.slice(0, 300)
        : status === 'failed' || status === 'unsupported' || status === 'timeout'
          ? rawStatus
          : null,
    binding: {
      gameId: game.id,
      engineId: profile.id,
      nodeId: frame.nodeId,
      ply: frame.ply,
      move: frame.move,
      initialFen: frame.history.initialFen,
      parentFen: frame.parentFen,
      afterFen: frame.afterFen,
      historyPlies: frame.history.moves.length,
      historySHA256: frame.historySHA256,
      reviewContextSHA256: sha(reviewContextSignature(game)),
      primaryReportSHA256: primaryReportSHA256(report),
      profileSHA256: snapshot.profileSHA256
    },
    backend: {
      kind: profile.bundled ? (profile.id === 'stockfish-lite' ? 'lite' : 'full') : 'native',
      engineId: profile.id,
      reportedName:
        typeof object(provenance.identity)?.name === 'string'
          ? String(object(provenance.identity)!.name)
          : null,
      transportObserved: typeof transport.executable === 'string',
      assetsMatchedPrimary: snapshot.assets.length > 0 && !!supervision.engineSpawnReceipt,
      executable: typeof transport.executable === 'string' ? transport.executable : null,
      args: Array.isArray(transport.args) ? (transport.args as string[]) : null,
      hashMiB: Number(profile.options.Hash),
      threads: Number(profile.options.Threads),
      fullStrength: true,
      nodeVersion: process.version,
      assets: snapshot.assets
    },
    root: root as EngineLine | null,
    projectedChild,
    primaryAfterDepth: frame.primaryAfter.depth,
    work: {
      attempts: Number(budget.attempts) as 0 | 1,
      requestedNodes: Number(budget.requestedNodesCharged) as 0 | 1000000,
      reportedNodes: Number(e.actualReportedNodes || 0),
      engineTimeMs: Number(e.engineReportedTimeMs || 0),
      wallMs: Number(budget.wallMs || 0),
      abortMs: 4000,
      hardKillMs: 4500,
      cleanupDeadlineMs: 5000,
      retries: 0
    },
    cleanup: {
      notStarted: budget.attempts === 0,
      verified: budget.attempts === 0 || supervision.cleanupVerified === true,
      groupEmpty: budget.attempts === 0 || supervision.groupEmptyVerified === true,
      engineCloseAcknowledged: supervision.engineCloseAcknowledged === true
    },
    observations: observations
      .slice(0, 128)
      .map((o) => ({ depth: o.depth, unit: o.unit, rootRelative: o.rootRelative, bound: o.bound })),
    adverse: adverse.slice(0, 32),
    observationsTruncated: truncated,
    matingEfficiency:
      root && root.depth !== frame.primaryAfter.depth
        ? 'unresolved-unequal-depths'
        : 'not-certified',
    optimalityProven: false,
    universalMateCertificate: false,
    capturedAt: new Date().toISOString()
  }
  return validateMateEvidence(value, game, report) || undefined
}
