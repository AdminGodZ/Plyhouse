import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import {
  discSound,
  mixLayers,
  woodSound,
  type BoardSound
} from '../src/renderer/src/lib/board-impact'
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
})

test('without a running game, new moves and steps forward sound', () => {
  const root = GAMES.chess.createGame()
  const first = GAMES.chess.play(root, 'e4')
  const reply = GAMES.chess.play(first, 'd5')
  const line = GAMES.chess.play(reply, 'exd5')
  const at = (game: GameDocument, currentId = game.currentId): GameDocument => ({
    ...game,
    currentId
  })
  for (const status of ['idle', 'ended'] as const) {
    const cues = (before: GameDocument, after: GameDocument): SoundCue[] =>
      gameSoundCues({ game: before, status }, { game: after, status })
    assert.deepEqual(cues(root, first), ['move'])
    assert.deepEqual(cues(reply, line), ['capture'])
    // Several moves of an engine line at once: the last one lands.
    assert.deepEqual(cues(first, line), ['capture'])
    assert.deepEqual(cues(at(line, first.currentId), at(line, reply.currentId)), ['move'])
    assert.deepEqual(cues(at(line, reply.currentId), line), ['capture'])
    assert.deepEqual(cues(line, at(line, reply.currentId)), [])
    assert.deepEqual(cues(at(line, root.currentId), line), [])
    assert.deepEqual(cues(line, at(line, root.currentId)), [])
    assert.deepEqual(cues(line, removeNode(line, line.currentId)), [])
    assert.deepEqual(cues(line, { ...line, title: 'Renamed' }), [])
    assert.deepEqual(cues(line, GAMES.chess.createGame()), [])
  }
  // Opening a study, or leaving a running game for its analysis, is no move.
  assert.deepEqual(
    gameSoundCues({ game: root, status: 'away' }, { game: first, status: 'idle' }),
    []
  )
  assert.deepEqual(gameSoundCues(live(first), { game: reply, status: 'idle' }), [])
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

// Each packaged take is a mono 16-bit PCM WAV. Inspect the real assets so an
// accidental silent or damaged replacement fails before it ships.
const RATE = 44100
function readClip(name: string): Float32Array {
  const wav = readFileSync(`src/renderer/src/assets/sounds/${name}.wav`)
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(wav.readUInt16LE(20), 1)
  assert.equal(wav.readUInt16LE(22), 1)
  assert.equal(wav.readUInt32LE(24), RATE)
  assert.equal(wav.readUInt16LE(34), 16)
  assert.equal(wav.toString('ascii', 36, 40), 'data')
  assert.equal(wav.readUInt32LE(40), wav.byteLength - 44)
  const pcm = new Float32Array((wav.length - 44) / 2)
  for (let i = 0; i < pcm.length; i++) pcm[i] = wav.readInt16LE(44 + 2 * i) / 32768
  return pcm
}

const takes = (name: string, count: number): Float32Array[] =>
  Array.from({ length: count }, (_, i) => readClip(`${name}-${i + 1}`))
const wood = woodSound(takes('wood', 6), takes('wood-capture', 3))
const discs = discSound(
  takes('disc', 3),
  readClip('disc-capture'),
  readClip('start'),
  readClip('end')
)
const peakOf = (clip: Float32Array): number =>
  clip.reduce((max, v) => Math.max(max, Math.abs(v)), 0)
const play = (sound: BoardSound, cues: SoundCue[], variation = 0): Float32Array =>
  mixLayers(sound.layers(cues, variation), RATE)

test('every take is a different landing that starts at once and fades away', () => {
  const all = [wood, discs].flatMap(({ moves, captures }) => [...moves, ...captures])
  assert.equal(all.length, 13)
  for (const [i, sample] of all.entries()) {
    for (const other of all.slice(i + 1)) assert.notDeepEqual(sample, other)
    const onset = sample.findIndex((v) => Math.abs(v) > 0.05)
    assert.ok(onset >= 0 && onset < RATE * 0.012, 'Missing or delayed impact in a move or capture.')
    assert.ok(sample.length < RATE * 0.33)
    assert.ok(sample.slice(-RATE * 0.01).every((v) => Math.abs(v) < 0.01))
  }
})

test('the wooden pieces are soft: quieter than the discs, without a sharp click', () => {
  const quietest = Math.min(...discs.moves.map(peakOf))
  for (const clip of [...wood.moves, ...wood.captures]) {
    assert.ok(peakOf(clip) < 0.75 * quietest)
    // How much changes from one sample to the next: a click has far more of it than a soft touch.
    const change = clip.map((v, i) => v - (clip[i - 1] ?? 0))
    assert.ok(peakOf(change) < 0.25 * peakOf(clip), String(peakOf(change) / peakOf(clip)))
    assert.ok(peakOf(clip.slice(RATE * 0.1)) < 0.01 * peakOf(clip), 'It rings on.')
  }
  // Every move is equally loud. A capture is 2 dB louder.
  const level = (clip: Float32Array): number =>
    10 * Math.log10(clip.reduce((sum, v) => sum + v * v, 0))
  for (const clip of wood.moves) assert.ok(Math.abs(level(clip) - 8.8) < 0.3, `${level(clip)} dB`)
  for (const clip of wood.captures)
    assert.ok(Math.abs(level(clip) - 10.8) < 0.3, `${level(clip)} dB`)
})

test('wooden pieces touch the board once for each piece that lands', () => {
  const touches = (cues: SoundCue[]): [string, number][] =>
    wood.layers(cues, 5).map(({ clip, at }) => [wood.captures.includes(clip) ? 'firm' : 'soft', at])
  assert.deepEqual(touches(['move']), [['soft', 0]])
  for (const cues of [['capture'], ['en-passant'], ['move', 'check'], ['capture', 'check']])
    assert.deepEqual(touches(cues as SoundCue[]), [['firm', 0]])
  for (const cues of [['castle'], ['castle', 'check']])
    assert.deepEqual(touches(cues as SoundCue[]), [
      ['soft', 0],
      ['soft', 140]
    ])
  assert.deepEqual(touches(['capture', 'promote', 'check']), [
    ['firm', 0],
    ['soft', 150]
  ])
  assert.deepEqual(touches(['move', 'end']), [
    ['soft', 0],
    ['firm', 260],
    ['soft', 470]
  ])
})

test('special moves vary consecutive landings and long jumps stay separated', () => {
  const moves: SoundCue[][] = [
    ['move', 'check'],
    ['move', 'promote'],
    ['en-passant'],
    ['castle'],
    ['start'],
    ['capture', 'jump']
  ]
  for (const sound of [wood, discs])
    for (const cues of moves)
      for (const [variation] of sound.moves.entries()) {
        const clips = sound.layers(cues, variation).map(({ clip }) => clip)
        assert.equal(new Set(clips).size, clips.length)
      }
  for (const sound of [wood, discs])
    for (const count of [1, 2, 3, 8, 11]) {
      const hits = sound.layers(['capture', ...Array<SoundCue>(count).fill('jump')], 0)
      assert.equal(hits.length, 1 + Math.min(count, 3))
      for (let i = 1; i < hits.length; i++) assert.ok(hits[i].at - hits[i - 1].at >= 70)
    }
})

test('layered moves retain the initial impact and stay below clipping', () => {
  const cues: SoundCue[][] = [
    ['start'],
    ['move'],
    ['capture'],
    ['en-passant'],
    ['castle'],
    ['move', 'check'],
    ['capture', 'check'],
    ['castle', 'check'],
    ['move', 'promote'],
    ['capture', 'promote', 'check'],
    ['capture', 'jump', 'jump', 'promote'],
    ['capture', ...Array<SoundCue>(11).fill('jump'), 'promote', 'end'],
    ['end']
  ]
  for (const sound of [wood, discs])
    for (const [variation, take] of sound.moves.entries()) {
      assert.deepEqual(play(sound, ['move'], variation), take)
      for (const cue of cues) {
        const mix = play(sound, cue, variation)
        const peak = peakOf(mix)
        assert.ok(peak > 0.1 && peak < 0.68, String(peak))
        assert.ok(mix.length < 1.2 * RATE)
        assert.equal(Math.abs(mix[0]), 0)
        assert.equal(Math.abs(mix.at(-1)!), 0)
      }
    }
})
