import type { EngineProfile, Side } from '../../../shared/types'
import type { MatchPlayer, MatchState } from './controller-types'

/** The player holding `side` in the current game; colours alternate when swapColors is on. */
export function matchPlayer(match: Pick<MatchState, 'settings' | 'game'>, side: Side): MatchPlayer {
  const swapped = match.settings.swapColors && match.game % 2 === 1
  return (side === 'w') !== swapped ? match.settings.a : match.settings.b
}

/** The engine, and its strength when that is limited. */
export function playerLabel(engines: EngineProfile[], player: MatchPlayer): string {
  const name = engines.find((e) => e.id === player.engineId)?.name ?? 'Engine'
  return player.elo === null ? name : `${name} (${player.elo})`
}
