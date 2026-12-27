import { parseFen, parseMove } from '../../../shared/games/checkers'
import type { GameDocument } from '../../../shared/types'
import type { MatchState } from './controller-types'

export interface SoundPosition {
  game: GameDocument
  /** `away`: no board is open. `idle`: a board without a running game, such as in Analyze. */
  status: MatchState['status'] | 'away'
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

const isFree = (status: SoundPosition['status']): boolean => status === 'idle' || status === 'ended'

/**
 * In a live game, only a newly appended child of the last position is a move. Outside of one, new
 * moves sound too, and so does stepping forward to the next one. Going back, jumping to another
 * move, removing a branch, updating clocks and loading a saved position stay silent.
 */
export function gameSoundCues(
  previous: SoundPosition | null,
  { game, status }: SoundPosition
): SoundCue[] {
  if (!previous) return []
  if (game.id !== previous.game.id)
    return status === 'running' && game.currentId === game.rootId ? ['start'] : []
  const ending = status === 'ended' || status === 'between'
  const parent = game.nodes[game.currentId]?.parentId
  const added = !previous.game.nodes[game.currentId]
  const next = parent === previous.game.currentId
  const moved =
    previous.status === 'running'
      ? (status === 'running' || ending) && added && next
      : isFree(previous.status) && isFree(status) && (added || next)
  const cues = moved && parent ? moveCues(game) : []
  if (ending && (previous.status === 'running' || previous.status === 'paused')) cues.push('end')
  return cues
}
