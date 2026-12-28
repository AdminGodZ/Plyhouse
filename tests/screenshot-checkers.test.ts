import assert from 'node:assert/strict'
import test from 'node:test'
import { START_FEN, parseFen, pieceAt } from '../src/shared/games/checkers'
import { UnsupportedBoard, toCheckersPosition } from '../src/shared/screenshot/checkers-position'
import type { Reading } from '../src/shared/screenshot/network'
import type { ScreenshotPosition } from '../src/shared/screenshot/position'

interface Seen {
  /** Squares with a color of their own, and squares behind something solid. */
  colored?: number[]
  hidden?: number[]
  bottom?: 'w' | 'b'
  mirrored?: boolean
  labels?: number
}
/** Where square 1 to 32 lies in the picture, counted from the top left. */
function placeOf(square: number, { bottom = 'w', mirrored = false }: Seen): number {
  const seen = bottom === 'w' ? square - 1 : 32 - square
  const row = seen >> 2
  const column = 2 * (seen % 4) + (row % 2 ? 0 : 1)
  return row * 8 + (mirrored ? 7 - column : column)
}
/** What a clear picture of a position reads as. The order: empty, black man, king, white man, king. */
function reading(fen: string, seen: Seen = {}): Reading {
  const position = parseFen(fen)
  const pieces = new Float32Array(64 * 5)
  const moved = new Float32Array(64).fill(-6)
  const hidden = new Float32Array(64).fill(-6)
  for (let place = 0; place < 64; place++) pieces[place * 5] = 8
  for (let square = 1; square <= 32; square++) {
    const piece = pieceAt(position, square)
    const place = placeOf(square, seen) * 5
    if (!piece) continue
    pieces[place] = 0
    pieces[place + (piece.color === 'black' ? 1 : 3) + (piece.king ? 1 : 0)] = 8
  }
  for (const square of seen.colored ?? []) moved[placeOf(square, seen)] = 5
  for (const square of seen.hidden ?? []) hidden[placeOf(square, seen)] = 5
  return { pieces, moved, hidden, blackBelow: seen.labels ?? 0, isCheckers: 6 }
}
function read(from: Reading): ScreenshotPosition {
  const position = toCheckersPosition(from)
  assert.ok(position && !(position instanceof UnsupportedBoard))
  return position
}
/** Black to move after 11-15, 22-18, 15x22, 25x18. */
const GAME = 'B:W18,21,23,24,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8,9,10,12'

test('the start is Black’s move, whichever side is below', () => {
  for (const bottom of ['w', 'b'] as const)
    assert.deepEqual(read(reading(START_FEN, { bottom })), {
      kind: 'checkers',
      fen: START_FEN,
      sideKnown: true,
      bottom,
      unsure: []
    })
})

test('until something is taken, the rows of the men tell whose move it is', () => {
  const moved = 'W:W21,22,23,24,25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8,9,10,12,15'
  const position = read(reading(moved))
  assert.equal(position.fen, moved)
  assert.equal(position.sideKnown, true)
})

test('the colored squares of the last move tell whose turn it is', () => {
  for (const bottom of ['w', 'b'] as const) {
    const white = read(reading(GAME, { bottom, colored: [25, 18] }))
    assert.equal(white.fen, GAME)
    assert.equal(white.sideKnown, true)
    const black = read(reading(GAME, { bottom, colored: [5, 9] }))
    assert.equal(black.sideKnown, false, 'a piece still stands where it would have come from')
  }
  const jumps = 'W:W19,32:B2,3,K26'
  assert.equal(read(reading(jumps, { colored: [10, 26] })).fen, jumps)
})

test('squares ahead of a man show where it can go, so that it is its side’s move', () => {
  const black = read(reading(GAME, { colored: [9, 13, 14] }))
  assert.equal(black.fen[0], 'B')
  assert.equal(black.sideKnown, true)
  const white = read(reading(GAME, { colored: [24, 19, 20] }))
  assert.equal(white.fen[0], 'W')
  assert.equal(white.sideKnown, true)
  // Some sites color every piece that can move.
  assert.equal(read(reading(GAME, { colored: [18, 21, 23, 24, 26] })).fen[0], 'W')
})

test('without colored squares the side is a guess: the one that can take, or else Black', () => {
  const offered = 'W:W22,30:B1,18'
  const taking = read(reading(offered))
  assert.deepEqual([taking.fen, taking.sideKnown], ['B:W22,30:B1,18', false])
  const onlyWhite = read(reading('B:W22,30:B1,K18,25'))
  assert.equal(onlyWhite.sideKnown, false)
  const quiet = read(reading('W:W30,31:B1,2'))
  assert.deepEqual([quiet.fen, quiet.sideKnown], ['B:W30,31:B1,2', false])
})

test('squares that are hard to read or hidden are named, whichever side is below', () => {
  for (const bottom of ['w', 'b'] as const) {
    const seen = reading(GAME, { bottom, hidden: [18, 31] })
    // The man on 10 nearly looks like a king.
    seen.pieces[placeOf(10, { bottom }) * 5 + 2] = 7
    const position = read(seen)
    assert.equal(position.fen, GAME)
    assert.deepEqual(position.unsure, ['10', '18', '31'])
  }
})

test('an empty square in a color that no move explains is named, since it may cover a piece', () => {
  for (const bottom of ['w', 'b'] as const) {
    const position = read(reading(GAME, { bottom, colored: [25, 18, 13] }))
    assert.deepEqual(position.unsure, ['13'])
    assert.equal(position.sideKnown, true)
    // Where a piece came from and where it can go are explained.
    assert.deepEqual(read(reading(GAME, { bottom, colored: [25, 18, 24, 19] })).unsure, [])
  }
})

test('a man on the row where it is crowned becomes a king to check', () => {
  const seen = reading(GAME)
  const place = placeOf(19, {}) * 5
  const last = placeOf(4, {}) * 5
  seen.pieces.fill(0, last, last + 5)
  seen.pieces[last + 3] = 8
  seen.pieces[place] = 8
  const position = read(seen)
  assert.match(position.fen, /:WK4,18/)
  assert.deepEqual(position.unsure, ['4'])
})

test('a mirrored board is turned back, and said to be mirrored', () => {
  for (const bottom of ['w', 'b'] as const) {
    const position = read(reading(GAME, { bottom, mirrored: true, colored: [25, 18] }))
    assert.equal(position.fen, GAME)
    assert.equal(position.mirrored, true)
    assert.equal(position.bottom, bottom)
  }
})

test('when nothing shows which way the men move, both ways are on offer', () => {
  const middle = 'B:W15,K22:B14,K11'
  const position = read(reading(middle))
  assert.ok(position.otherWay)
  assert.notEqual(position.otherWay.bottom, position.bottom)
  assert.deepEqual([position.fen, position.otherWay.fen].toSorted(), [
    'B:W15,K22:BK11,14',
    'B:WK11,18:B19,K22'
  ])
  // Numbers or coordinates settle it, and so does the last move.
  assert.equal(read(reading(middle, { labels: -5 })).otherWay, undefined)
  const labelled = read(reading(middle, { labels: 5, bottom: 'b' }))
  assert.deepEqual([labelled.bottom, labelled.otherWay], ['b', undefined])
  const moved = read(reading(middle, { bottom: 'b', colored: [18, 15] }))
  assert.deepEqual([moved.bottom, moved.fen], ['b', 'B:W15,K22:BK11,14'])
  // Kings go both ways, so nobody has to be asked.
  assert.equal(read(reading('B:WK15:BK14')).otherWay, undefined)
})

test('a side without pieces leaves a position to correct', () => {
  assert.equal(read(reading('B:W:B1,5,K14')).problem, 'No white piece was found.')
})

test('boards of other kinds of draughts are turned down with a reason', () => {
  const seen = reading(START_FEN)
  // Turkish draughts fills whole rows.
  for (const place of [9, 11, 13, 15, 48, 50, 52, 54]) {
    seen.pieces[place * 5] = 0
    seen.pieces[place * 5 + (place < 32 ? 1 : 3)] = 8
  }
  const turkish = toCheckersPosition(seen)
  assert.ok(turkish instanceof UnsupportedBoard)
  assert.match(turkish.message, /another kind of draughts/)
  const crowded = reading(START_FEN)
  const extra = placeOf(14, {}) * 5
  crowded.pieces[extra] = 0
  crowded.pieces[extra + 1] = 8
  assert.ok(toCheckersPosition(crowded) instanceof UnsupportedBoard)
})

test('an unclear board or an empty one is no position', () => {
  const blurred = reading(GAME)
  blurred.pieces.fill(0, 0, 40 * 5)
  assert.equal(toCheckersPosition(blurred), null)
  assert.equal(toCheckersPosition(reading('B:W:B')), null)
})

test('a piece above the squares that nobody plays on is being moved, and the position says so', () => {
  const seen = reading(GAME)
  // Below square 18, on a light one.
  const over = 5 * 8 + 3
  seen.pieces[over * 5] = 0
  seen.pieces[over * 5 + 3] = 6
  assert.equal(read(seen).held, true)
  assert.equal(read(seen).fen, GAME)
  assert.equal(read(reading(GAME)).held, undefined)
})
