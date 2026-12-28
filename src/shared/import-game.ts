import { MAX_GAME_TEXT, WrongMove, quoted } from './game-file'
import { detectKind, numberedMove, rulesFor } from './games'
import type { GameDocument } from './types'
import { MAX_TITLE_LENGTH, checkGame } from './validation'

/** Says which move is wrong and where, so that it can be found in a long game. */
function locate({ move, game }: WrongMove<GameDocument>): Error {
  const where =
    game.currentId === game.rootId
      ? 'as the first move'
      : `after ${numberedMove(game, game.currentId)}`
  return new Error(`${quoted(move)} can’t be played ${where}.`)
}

/** Reads a chess or checkers game from text, and refuses one that could not be saved later. */
export function importGame(text: string): GameDocument {
  if (text.length > MAX_GAME_TEXT) throw new Error('A game has at most 2 MB of text.')
  let game: GameDocument
  try {
    game = rulesFor(detectKind(text)).importText(text)
  } catch (error) {
    throw error instanceof WrongMove ? locate(error) : error
  }
  return checkGame({ ...game, title: game.title.slice(0, MAX_TITLE_LENGTH) })
}
