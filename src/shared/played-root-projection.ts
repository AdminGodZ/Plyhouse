import type { EngineLine, Side } from './types'
import { sideScore } from './analysis'
import type { Chess } from 'chess.js'

/** Existing model7 played-root projection, shared by primary and secondary paths. */
export function projectPlayedAfter(played: EngineLine, side: Side, chess: Chess): EngineLine {
  const after = { ...played, pv: played.pv.slice(1) }
  if (after.mate !== null && sideScore(played, side) > 0) {
    after.mate = Math.sign(after.mate) * Math.max(0, Math.abs(after.mate) - 1)
    after.cp = Math.sign(played.cp) * (100000 - Math.abs(after.mate))
  }
  if (chess.isCheckmate()) {
    after.cp = chess.turn() === 'w' ? -100000 : 100000
    after.mate = 0
    after.wdl = chess.turn() === 'w' ? [0, 0, 1000] : [1000, 0, 0]
  } else if (chess.isDraw()) {
    after.cp = 0
    after.mate = null
    after.wdl = [0, 1000, 0]
  }
  return after
}
