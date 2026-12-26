import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderBoardSound } from '../src/renderer/src/lib/board-impact'
import {
  gameSoundCues,
  type SoundCue,
  type SoundPosition
} from '../src/renderer/src/lib/game-sounds'
import { removeNode } from '../src/shared/game'
import { GAMES, type GameKind } from '../src/shared/games'
import type { GameDocument } from '../src/shared/types'

const live = (game: GameDocument): SoundPosition => ({ game, status: 'running' })

function move(kind: GameKind, fen: string, id: string): SoundCue[] {
  const rules = GAMES[kind]
  const game = rules.createGame(fen)
  return gameSoundCues(live(game), live(rules.play(game, id)))
}

test('only newly played moves sound, including a move played again after a takeback', () => {
  const root = GAMES.chess.createGame()
  const first = GAMES.chess.play(root, 'e4')
  const reply = GAMES.chess.play(first, 'd5')
  const capture = GAMES.chess.play(reply, 'exd5')
  const before = { ...capture, currentId: reply.currentId }
  const undone = removeNode(capture, capture.currentId)
  assert.deepEqual(gameSoundCues(null, live(first)), [])
  assert.deepEqual(gameSoundCues(live(root), live(first)), ['move'])
  assert.deepEqual(gameSoundCues(live(first), live(reply)), ['move'])
  assert.deepEqual(gameSoundCues(live(reply), live(capture)), ['capture'])
  assert.deepEqual(gameSoundCues(live(capture), live({ ...capture })), [])
  assert.deepEqual(gameSoundCues(live(capture), live(before)), [])
  assert.deepEqual(gameSoundCues(live(before), live(capture)), [])
  assert.deepEqual(gameSoundCues(live(capture), live(undone)), [])
  assert.deepEqual(gameSoundCues(live(undone), live(GAMES.chess.play(undone, 'exd5'))), ['capture'])
  assert.deepEqual(
    gameSoundCues({ game: root, status: 'idle' }, { game: first, status: 'idle' }),
    []
  )
})

test('new games and results sound once across pauses and engine match rounds', () => {
  const game = GAMES.chess.createGame()
  const next = GAMES.chess.createGame()
  const between: SoundPosition = { game, status: 'between' }
  const paused: SoundPosition = { game, status: 'paused' }
  const ended: SoundPosition = { game, status: 'ended' }
  assert.deepEqual(gameSoundCues({ game: next, status: 'idle' }, live(game)), ['start'])
  assert.deepEqual(gameSoundCues(live(game), paused), [])
  assert.deepEqual(gameSoundCues(paused, live(game)), [])
  assert.deepEqual(gameSoundCues(paused, ended), ['end'])
  assert.deepEqual(gameSoundCues(ended, ended), [])
  assert.deepEqual(gameSoundCues(live(game), { game, status: 'idle' }), [])
  assert.deepEqual(gameSoundCues(live(game), between), ['end'])
  assert.deepEqual(gameSoundCues(between, live(next)), ['start'])
})

test('chess sounds preserve captures, castling, promotions and checks in combination', () => {
  assert.deepEqual(move('chess', '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2', 'e5d6'), ['en-passant'])
  assert.deepEqual(move('chess', '5k2/8/8/8/8/8/8/4K2R w K - 0 1', 'e1g1'), ['castle', 'check'])
  assert.deepEqual(move('chess', '4k3/8/8/8/8/8/8/R3K3 w Q - 0 1', 'e1c1'), ['castle'])
  assert.deepEqual(move('chess', 'k6r/6P1/8/8/8/8/8/4K3 w - - 0 1', 'g7h8q'), [
    'capture',
    'promote',
    'check'
  ])
  assert.deepEqual(move('chess', 'k7/7P/8/8/8/8/8/4K3 w - - 0 1', 'h7h8n'), ['move', 'promote'])
})

test('checkers counts each jump, including king circuits, and only crowns a man', () => {
  assert.deepEqual(move('checkers', 'B:W22:B14,18', '18x25'), ['capture'])
  assert.deepEqual(move('checkers', 'W:W6,22:B3', '6-1'), ['move', 'promote'])
  assert.deepEqual(move('checkers', 'W:WK6,22:B3', '6-1'), ['move'])
  assert.deepEqual(move('checkers', 'W:W27,K32:B8,15,16,23,24', '27x18x11x4'), [
    'capture',
    'jump',
    'jump',
    'promote'
  ])
  const game = GAMES.checkers.createGame('B:W6,7,14,15:BK18')
  const last = GAMES.checkers.play(game, '18x9x2x11x18')
  assert.deepEqual(gameSoundCues(live(game), { game: last, status: 'ended' }), [
    'capture',
    'jump',
    'jump',
    'jump',
    'end'
  ])
})

test('board sounds are short, distinct, non-silent and leave headroom for a fast reply', () => {
  const cues: SoundCue[][] = [
    ['start'],
    ['move'],
    ['capture'],
    ['en-passant'],
    ['castle'],
    ['move', 'check'],
    ['capture', 'promote', 'check'],
    ['capture', 'jump', 'jump', 'promote'],
    ['end']
  ]
  for (const rate of [44100, 48000, 96000]) {
    for (const cue of cues) {
      const chess = renderBoardSound('chess', cue, rate)
      const checkers = renderBoardSound('checkers', cue, rate)
      assert.notDeepEqual(chess, checkers)
      for (const sound of [chess, checkers]) {
        const peak = sound.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
        assert.ok(peak > 0.1 && peak < 0.5, String(peak))
        assert.ok(sound.length < rate * 0.4)
        assert.equal(Math.abs(sound[0]), 0)
        assert.equal(Math.abs(sound.at(-1)!), 0)
      }
    }
  }
})
