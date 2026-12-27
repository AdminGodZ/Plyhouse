import { GAMES, type GameKind } from '../../../shared/games'

/** "White won", "Black won" or "Draw". Empty while the game has no result. */
export function resultText(kind: GameKind, result: string): string {
  const score = GAMES[kind].whiteScore(result)
  return score === null ? '' : score === 1 ? 'White won' : score === 0 ? 'Black won' : 'Draw'
}

/** How long a study is. `plies` counts the moves of both sides. */
export function movesText(plies: number): string {
  const moves = Math.ceil(plies / 2)
  return !plies ? 'Position' : moves === 1 ? '1 move' : `${moves} moves`
}
