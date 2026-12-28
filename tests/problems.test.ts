import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importProblem } from '../src/renderer/src/lib/problems'
import { messageOf } from '../src/renderer/src/lib/requests'
import { importGame } from '../src/shared/import-game'
import { setupPosition } from '../src/shared/game'

const failure = (run: () => unknown): unknown => {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error('It worked.')
}
const problemWith = (text: string): [title: string, text?: string] => {
  const { title, text: reason } = importProblem(failure(() => importGame(text)))
  return [title, reason]
}

test('text without a game is told apart from a game with a mistake', () => {
  const help = 'Paste moves, PGN, PDN, FEN or a picture of a board.'
  for (const text of ['', 'hello there', 'Meeting at 10.30', '{only a comment}'])
    assert.deepEqual(problemWith(text), ['No game found', help], text)
  assert.deepEqual(problemWith('https://lichess.org/abcd1234'), [
    'No game found',
    'Plyhouse doesn’t open links. Copy the game’s PGN instead.'
  ])
  const wrong = {
    '1. e5': 'e5 can’t be played as the first move.',
    'e4 e5 Ke3': 'Ke3 can’t be played after 1… e5.',
    '1. e4 e5 2. Nf3 (2. f4 d5 3. O-O) *': 'O-O can’t be played after 2… d5.',
    '[White "Ann"]\n\nhello': 'hello can’t be played as the first move.',
    '1. 11-15 23-19 2. 8-11 22-14': '22-14 can’t be played after 2. 8-11.',
    '1. e4 (1. d4': 'A bracket around a variation is missing.',
    '1. e4 1-0 1. d4': 'There is more than one game in it. Paste one at a time.'
  }
  for (const [text, reason] of Object.entries(wrong))
    assert.deepEqual(problemWith(text), ['This game can’t be opened', reason])
})

test('errors of the system are said in plain words', () => {
  const words = {
    "Error invoking remote method 'plyhouse:save-game': Error: ENOSPC: no space left on device, write":
      'The disk is full. Make some room, then try again.',
    "EACCES: permission denied, open '/x/game.json'":
      'Plyhouse isn’t allowed to use this file or folder.',
    'My Engine could not start: spawn /x/engine ENOENT':
      'My Engine could not start. The file or folder isn’t there any more.',
    'strange may not start. To allow it, add the engine again.':
      'strange may not start. To allow it, add the engine again.'
  }
  for (const [raw, plain] of Object.entries(words)) assert.equal(messageOf(new Error(raw)), plain)
})

test('a position that breaks the rules says what is wrong with it', () => {
  const reason = (fen: string): string => messageOf(failure(() => setupPosition(fen)))
  assert.equal(reason('8/8/8/8/8/8/8/4k3 w - - 0 1'), 'White has no king.')
  assert.equal(
    reason('4k2P/8/8/8/8/8/8/4K3 w - - 0 1'),
    'Pawns can’t stand on the first or the last row.'
  )
  assert.equal(
    reason('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1'),
    'Black is in check but it is not their move.'
  )
  assert.equal(
    reason('4k3/8/8/8 w - - 0 1'),
    "This FEN has a mistake: piece data does not contain 8 '/'-delimited rows."
  )
  assert.equal(
    messageOf(failure(() => importGame('B:W2:B9'))),
    'A white man on square 2 would have been crowned.'
  )
  // What the screenshot reader passes on.
  assert.equal(messageOf('missing black king'), 'Black has no king.')
})
