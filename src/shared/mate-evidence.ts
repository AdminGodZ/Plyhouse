import { mainline } from './game'
import type { EngineLine, GameDocument } from './types'

export interface ReviewMateEvidence {
  schemaVersion: 1
  status:
    'supported' | 'unconfirmed' | 'adverse' | 'timeout' | 'cancelled' | 'unsupported' | 'failed'
  reason: string | null
  binding: {
    gameId: string
    engineId: string
    nodeId: string
    ply: number
    move: string
    initialFen: string
    parentFen: string
    afterFen: string
    historyPlies: number
    historySHA256: string
    reviewContextSHA256: string
    primaryReportSHA256: string
    profileSHA256: string
  }
  backend: {
    kind: 'native' | 'full' | 'lite'
    engineId: string
    reportedName: string | null
    transportObserved: boolean
    assetsMatchedPrimary: boolean
    executable: string | null
    args: string[] | null
    hashMiB: number
    threads: number
    fullStrength: true
    nodeVersion: string
    assets: { path: string; sha256: string }[]
  }
  root: EngineLine | null
  projectedChild: EngineLine | null
  primaryAfterDepth: number
  work: {
    attempts: 0 | 1
    requestedNodes: 0 | 1000000
    reportedNodes: number
    engineTimeMs: number
    wallMs: number
    abortMs: 4000
    hardKillMs: 4500
    cleanupDeadlineMs: 5000
    retries: 0
  }
  cleanup: {
    notStarted: boolean
    verified: boolean
    groupEmpty: boolean
    engineCloseAcknowledged: boolean
  }
  observations: { depth: number; unit: 'cp' | 'mate'; rootRelative: number; bound: boolean }[]
  adverse: string[]
  observationsTruncated: boolean
  matingEfficiency: 'unresolved-unequal-depths' | 'not-certified'
  optimalityProven: false
  universalMateCertificate: false
  capturedAt: string
}

/** Includes all mainline node identities and positions, and rating inputs. Annotation/navigation changes are independent. */
export function reviewContextSignature(game: GameDocument): string {
  return JSON.stringify([
    game.id,
    game.nodes[game.rootId]?.fen,
    game.headers.WhiteElo || '',
    game.headers.BlackElo || '',
    mainline(game).map((node) => [node.id, node.parentId, node.uci, node.fen])
  ])
}
export function sameReviewContext(before: GameDocument, after: GameDocument): boolean {
  return reviewContextSignature(before) === reviewContextSignature(after)
}
