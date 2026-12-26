import { parseFen, parseMove } from '../../../shared/games/checkers'
import type { GameDocument } from '../../../shared/types'
import type { MatchState } from './controller-types'

export interface SoundPosition {
  game: GameDocument
  status: MatchState['status']
}

export type SoundCue =
  'start' | 'move' | 'capture' | 'en-passant' | 'jump' | 'castle' | 'promote' | 'check' | 'end'

function moveCues(game: GameDocument): SoundCue[] {
  const { san, uci, parentId } = game.nodes[game.currentId]
  const before = game.nodes[parentId!].fen
  const cues: SoundCue[] = []
  if (game.kind === 'checkers') {
    const move = parseMove(parseFen(before), uci)
    if (!move) return []
    cues.push(move.captures.length ? 'capture' : 'move')
    for (let i = 1; i < move.captures.length; i++) cues.push('jump')
    if (move.crowns) cues.push('promote')
  } else {
    // The move tree already has canonical SAN, including checks on castles and promotions.
    if (san.startsWith('O-O')) cues.push('castle')
    else if (/^[a-h]x/.test(san) && uci.slice(2, 4) === before.split(' ')[3])
      cues.push('en-passant')
    else cues.push(san.includes('x') ? 'capture' : 'move')
    if (san.includes('=')) cues.push('promote')
    if (san.endsWith('+')) cues.push('check')
  }
  return cues
}

/** Only a newly appended child of the last live position is a move. Visiting an existing
 * node, removing a branch, updating clocks and loading a saved position stay silent. */
export function gameSoundCues(
  previous: SoundPosition | null,
  { game, status }: SoundPosition
): SoundCue[] {
  if (!previous) return []
  if (game.id !== previous.game.id)
    return status === 'running' && game.currentId === game.rootId ? ['start'] : []
  const ending = status === 'ended' || status === 'between'
  const moved =
    previous.status === 'running' &&
    (status === 'running' || ending) &&
    !previous.game.nodes[game.currentId] &&
    game.nodes[game.currentId]?.parentId === previous.game.currentId
  const cues = moved ? moveCues(game) : []
  if (ending && (previous.status === 'running' || previous.status === 'paused')) cues.push('end')
  return cues
}
