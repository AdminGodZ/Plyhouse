import { isEvidenceLine } from '../shared/evidence-line'
import type { SearchResult } from '../shared/types'
import type { UtilityJob } from './mate-evidence-core'
import type { UciTraceEvent } from './uci'
export function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}
export function validTrace(value: unknown): value is UciTraceEvent {
  const x = object(value)
  return (
    !!x &&
    ['in', 'out', 'stderr'].includes(String(x.direction)) &&
    typeof x.text === 'string' &&
    x.text.length <= 16384 &&
    typeof x.elapsedMs === 'number' &&
    Number.isFinite(x.elapsedMs) &&
    x.elapsedMs >= 0 &&
    x.elapsedMs <= 10000 &&
    typeof x.atUTC === 'string' &&
    x.atUTC.length <= 40
  )
}
export function wireResult(
  value: unknown,
  job: UtilityJob
): { result: SearchResult | null; outcome: string | null; identity: unknown } {
  const x = object(value),
    frame = object(x?.frame)
  if (
    !x ||
    !frame ||
    x.nodeId !== job.frame.nodeId ||
    x.ply !== job.frame.ply ||
    x.move !== job.frame.move ||
    x.primaryAfterDepth !== job.frame.primaryAfter.depth ||
    frame.parentFen !== job.frame.parentFen ||
    frame.afterFen !== job.frame.afterFen ||
    frame.initialFen !== job.frame.history.initialFen ||
    frame.historySHA256 !== job.frame.historySHA256 ||
    frame.historyPlies !== job.frame.history.moves.length ||
    typeof x.status !== 'string' ||
    x.status.length > 80
  )
    throw new Error('Utility evidence source frame mismatch')
  const statuses = [
    'engine-reports-winning-mate',
    'unconfirmed-finite-or-incomplete',
    'invalid-or-contradictory-evidence',
    'adverse-evidence'
  ]
  const outcomes = [
    'error',
    'timeout',
    'cancelled',
    'parent-disconnected',
    'skipped-unsupported',
    'adverse-output-limit',
    'timeout-startup'
  ]
  if (!statuses.includes(x.status) && !outcomes.includes(x.status))
    throw new Error('Unknown utility outcome')
  let result: SearchResult | null = null
  if (x.result !== null) {
    const r = object(x.result)
    if (
      !r ||
      typeof r.id !== 'string' ||
      r.id.length > 80 ||
      r.bestMove !== job.frame.move ||
      typeof r.engineName !== 'string' ||
      r.engineName.length > 200 ||
      !Array.isArray(r.lines) ||
      r.lines.length > 5 ||
      !r.lines.every(isEvidenceLine) ||
      (r.searchedNodes !== undefined &&
        (!Number.isSafeInteger(r.searchedNodes) || Number(r.searchedNodes) < 0)) ||
      (r.elapsedMs !== undefined &&
        (!Number.isFinite(r.elapsedMs) || Number(r.elapsedMs) < 0 || Number(r.elapsedMs) > 10000))
    )
      throw new Error('Malformed utility search result')
    result = {
      id: r.id,
      bestMove: job.frame.move,
      engineName: r.engineName,
      lines: r.lines,
      searchedNodes: r.searchedNodes as number | undefined,
      elapsedMs: r.elapsedMs as number | undefined
    }
  }
  if (x.status === 'engine-reports-winning-mate' && !result)
    throw new Error('Positive result missing search evidence')
  const provenance = object(x.provenance),
    identity = object(provenance?.identity)
  return {
    result,
    outcome: outcomes.includes(x.status) ? x.status : null,
    identity:
      identity && typeof identity.name === 'string' && identity.name.length <= 200
        ? { name: identity.name }
        : null
  }
}
