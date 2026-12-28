import { GAMES } from '../../../shared/games'
import type { EngineLine, GameKind } from '../../../shared/types'

export function formatEvaluation(line?: EngineLine, kind: GameKind = 'chess'): string {
  if (!line) return '…'
  // A checkers endgame-database win: proven, but the distance is not moves to the end.
  if (line.proof === 'database') return line.cp >= 0 ? '+Win' : '−Win'
  if (line.mate !== null)
    return line.mate === 0
      ? GAMES[kind].result(line.cp >= 0 ? 'w' : 'b')
      : `${line.cp >= 0 ? '+' : '−'}M${Math.abs(line.mate)}`
  return `${line.cp >= 0 ? '+' : ''}${(line.cp / 100).toFixed(2)}`
}

/** Whether the evaluation is a score in pawns or men, rather than a forced win. */
export function isScore(line: EngineLine): boolean {
  return line.mate === null && line.proof !== 'database'
}

/** A score in pawns or men without its sign, short enough for the eval bar. */
export function compactScore(cp: number): string {
  const pawns = Math.abs(cp) / 100
  return pawns >= 10 ? pawns.toFixed(0) : pawns.toFixed(1)
}

/** Unsigned evaluation for the eval bar; which end it sits at shows the side. */
export function compactEvaluation(line: EngineLine, cp = line.cp): string {
  if (line.proof === 'database') return 'Win'
  if (line.mate !== null)
    return line.mate === 0 ? (line.cp >= 0 ? '1-0' : '0-1') : `M${Math.abs(line.mate)}`
  return compactScore(cp)
}
