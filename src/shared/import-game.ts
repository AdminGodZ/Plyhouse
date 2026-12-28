import { MAX_GAME_TEXT } from './game-file'
import { detectKind, rulesFor } from './games'
import type { GameDocument } from './types'
import { MAX_TITLE_LENGTH, validateGame } from './validation'

/** Reads a chess or checkers game from text, and refuses one that could not be saved later. */
export function importGame(text: string): GameDocument {
  if (text.length > MAX_GAME_TEXT) throw new Error('A game has at most 2 MB of text.')
  const game = rulesFor(detectKind(text)).importText(text)
  return validateGame({ ...game, title: game.title.slice(0, MAX_TITLE_LENGTH) })
}
