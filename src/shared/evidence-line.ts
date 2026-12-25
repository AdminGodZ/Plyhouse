import type { EngineLine } from './types'
export function isEvidenceLine(value: unknown): value is EngineLine {
  if (!value || typeof value !== 'object') return false
  const x = value as EngineLine
  const integer = (n: unknown, max: number): boolean =>
    Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) <= max
  return (
    integer(x.depth, 255) &&
    integer(x.multipv, 5) &&
    x.multipv > 0 &&
    Number.isFinite(x.cp) &&
    Math.abs(x.cp) <= 1000000 &&
    (x.mate === null || (Number.isSafeInteger(x.mate) && Math.abs(x.mate) <= 1000)) &&
    integer(x.nodes, Number.MAX_SAFE_INTEGER) &&
    integer(x.nps, Number.MAX_SAFE_INTEGER) &&
    Array.isArray(x.pv) &&
    x.pv.length <= 512 &&
    x.pv.every((m) => typeof m === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)) &&
    (x.wdl === undefined ||
      (Array.isArray(x.wdl) &&
        x.wdl.length === 3 &&
        x.wdl.every((n) => integer(n, 1000)) &&
        x.wdl.reduce((a, b) => a + b, 0) === 1000))
  )
}
