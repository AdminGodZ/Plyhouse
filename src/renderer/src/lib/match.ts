import type { EngineProfile, MatchPlayer, MatchSetup, Side } from '../../../shared/types'
import type { MatchState } from './controller-types'

/** The first match, before you change anything. Empty engines stand for the preferred one. */
export const DEFAULT_MATCH_SETUP: MatchSetup = {
  a: { engineId: '', elo: null, moveTime: 500 },
  b: { engineId: '', elo: 2200, moveTime: 500 },
  games: 2,
  swapColors: true
}

/** The player holding `side` in the current game; colours alternate when swapColors is on. */
export function matchPlayer(match: Pick<MatchState, 'settings' | 'game'>, side: Side): MatchPlayer {
  const swapped = match.settings.swapColors && match.game % 2 === 1
  return (side === 'w') !== swapped ? match.settings.a : match.settings.b
}

export const secondsText = (ms: number): string => `${ms / 1000}s`

/** The engine, and its strength when that is limited. */
export function playerLabel(
  engines: EngineProfile[],
  { engineId, elo }: Pick<MatchPlayer, 'engineId' | 'elo'>,
  moveTime?: number
): string {
  const name = engines.find((e) => e.id === engineId)?.name ?? 'Engine'
  const limits = [elo, moveTime && secondsText(moveTime)].filter(Boolean)
  return limits.length ? `${name} (${limits.join(', ')})` : name
}

/** A match player's label. It names the time per move when the two have different ones. */
export function matchLabel(
  engines: EngineProfile[],
  { a, b }: Pick<MatchSetup, 'a' | 'b'>,
  player: MatchPlayer
): string {
  return playerLabel(engines, player, a.moveTime === b.moveTime ? undefined : player.moveTime)
}
