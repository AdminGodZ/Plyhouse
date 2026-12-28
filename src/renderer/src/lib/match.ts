import type { Clock, EngineProfile, MatchPlayer, MatchSetup, Side } from '../../../shared/types'
import type { MatchState } from './controller-types'

/** The first match, before you change anything. Empty engines stand for the preferred one. */
export const DEFAULT_MATCH_SETUP: MatchSetup = {
  a: { engineId: '', elo: null, moveTime: 500 },
  b: { engineId: '', elo: null, moveTime: 500 },
  games: 2,
  swapColors: true
}

/** The player holding `side` in the current game; colours alternate when swapColors is on. */
export function matchPlayer(match: Pick<MatchState, 'settings' | 'game'>, side: Side): MatchPlayer {
  const swapped = match.settings.swapColors && match.game % 2 === 1
  return (side === 'w') !== swapped ? match.settings.a : match.settings.b
}

export const secondsText = (ms: number): string => `${ms / 1000}s`

/** A clock as players write it: minutes, and the extra seconds per move. */
export const clockName = ({ minutes, increment }: Clock): string =>
  !minutes ? 'No clock' : increment ? `${minutes} + ${increment}` : `${minutes} min`

/** The time a match player has: a clock for the game, or a time for each move. */
const timeName = ({ clock, moveTime }: MatchPlayer): string =>
  clock ? clockName(clock) : secondsText(moveTime)

/** The time both players have, or null when each has another one. */
export function sharedTime({ a, b }: Pick<MatchSetup, 'a' | 'b'>): string | null {
  if (timeName(a) !== timeName(b)) return null
  return a.clock ? clockName(a.clock) : `${secondsText(a.moveTime)}/move`
}

/** The engine, and its strength when that is limited. */
export function playerLabel(
  engines: EngineProfile[],
  { engineId, elo }: Pick<MatchPlayer, 'engineId' | 'elo'>,
  time?: string
): string {
  const name = engines.find((e) => e.id === engineId)?.name ?? 'Engine'
  const limits = [elo, time].filter(Boolean)
  return limits.length ? `${name} (${limits.join(', ')})` : name
}

/** A match player's label. It names the time when the two have different ones. */
export function matchLabel(
  engines: EngineProfile[],
  setup: Pick<MatchSetup, 'a' | 'b'>,
  player: MatchPlayer
): string {
  return playerLabel(engines, player, sharedTime(setup) ? undefined : timeName(player))
}
