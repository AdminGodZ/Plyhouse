import assert from 'node:assert/strict'
import test from 'node:test'
import { PIECES, type Reading } from '../src/shared/screenshot/network'
import { toPosition } from '../src/shared/screenshot/position'

/** What a clear picture of `placement` reads as; `moved` and `hidden` name squares. */
function reading(
  placement: string,
  {
    moved = [],
    hidden = [],
    below = 'w',
    labels = 0
  }: { moved?: string[]; hidden?: string[]; below?: string; labels?: number } = {}
): Reading {
  const board = [...placement.replace(/\d/g, (gap) => ' '.repeat(Number(gap))).replace(/\//g, '')]
  const pieces = new Float32Array(64 * PIECES.length)
  const colors = new Float32Array(64).fill(-6)
  const covers = new Float32Array(64).fill(-6)
  const seen = (square: number): number => (below === 'w' ? square : 63 - square)
  board.forEach((piece, square) => {
    pieces[seen(square) * PIECES.length + PIECES.indexOf(piece)] = 8
  })
  const at = (name: string): number => seen((8 - Number(name[1])) * 8 + 'abcdefgh'.indexOf(name[0]))
  for (const name of moved) colors[at(name)] = 5
  for (const name of hidden) covers[at(name)] = 5
  return { pieces, moved: colors, hidden: covers, blackBelow: labels }
}
const GAME = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R'

test('the coloured squares of the last move tell whose turn it is', () => {
  assert.deepEqual(toPosition(reading(GAME, { moved: ['b8', 'c6'] })), {
    fen: `${GAME} w KQkq - 0 1`,
    sideKnown: true,
    bottom: 'w',
    unsure: []
  })
  const white = toPosition(reading(GAME, { moved: ['g1', 'f3'] }))
  assert.equal(white?.fen, `${GAME} b KQkq - 0 1`)
  assert.equal(white?.sideKnown, true)
})

test('without coloured squares White is assumed, and marked as a guess', () => {
  const position = toPosition(reading(GAME))
  assert.equal(position?.fen, `${GAME} w KQkq - 0 1`)
  assert.equal(position?.sideKnown, false)
})

test('coloured squares that no piece can have moved between say nothing', () => {
  for (const moved of [['b8', 'f3'], ['d5'], ['b8', 'c6', 'g1', 'f3'], ['a3', 'h6']])
    assert.equal(toPosition(reading(GAME, { moved }))?.sideKnown, false, moved.join(' '))
})

test('squares that are hard to read are named, whichever side is below', () => {
  for (const below of ['w', 'b']) {
    const seen = reading(GAME, { below })
    // The knight on c6 nearly looks like a bishop, and e4 a little like an empty square.
    const doubt = (square: number, piece: string, score: number): void => {
      seen.pieces[(below === 'w' ? square : 63 - square) * PIECES.length + PIECES.indexOf(piece)] =
        score
    }
    doubt(18, 'b', 7.5)
    doubt(36, ' ', 6.5)
    assert.deepEqual(toPosition(seen)?.unsure, ['c6', 'e4'])
    assert.equal(toPosition(seen)?.fen.split(' ')[0], GAME)
  }
})

test('hidden squares are named, however sure the piece on them seems', () => {
  for (const below of ['w', 'b']) {
    const position = toPosition(reading(GAME, { below, hidden: ['c3', 'g8'] }))
    assert.deepEqual(position?.unsure.toSorted(), ['c3', 'g8'])
    assert.equal(position?.fen, `${GAME} w KQkq - 0 1`)
  }
  // Pieces on squares of one colour are no checkers discs just because a camera hides the rest.
  const endgame = reading('8/8/4k3/8/2P5/8/4K3/8', { hidden: ['a1', 'b1', 'c1', 'd1'] })
  assert.equal(toPosition(endgame)?.unsure.length, 4)
})

test('the starting position is known to be White’s move', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR'
  assert.deepEqual(toPosition(reading(start)), {
    fen: `${start} w KQkq - 0 1`,
    sideKnown: true,
    bottom: 'w',
    unsure: []
  })
})

test('a board seen from Black’s side is turned round', () => {
  const position = toPosition(reading(GAME, { below: 'b', moved: ['g1', 'f3'] }))
  assert.equal(position?.fen, `${GAME} b KQkq - 0 1`)
  assert.equal(position?.bottom, 'b')
})

test('the coordinates decide the direction of a bare endgame', () => {
  const rooks = '8/8/3k4/8/8/3K4/8/R6r'
  assert.equal(toPosition(reading(rooks, { labels: -9 }))?.bottom, 'w')
  const turned = toPosition(reading(rooks, { labels: 9, below: 'b' }))
  assert.equal(turned?.bottom, 'b')
  assert.equal(turned?.fen.split(' ')[0], rooks)
})

test('castling is recognised however a site colours it', () => {
  const castled = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1'
  for (const moved of [
    ['e1', 'g1'],
    ['e1', 'h1']
  ]) {
    const position = toPosition(reading(castled, { moved }))
    assert.equal(position?.fen, `${castled} b kq - 0 1`)
    assert.equal(position?.sideKnown, true)
  }
})

test('a pawn’s double step can be taken in passing', () => {
  const pawns = 'rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR'
  assert.equal(toPosition(reading(pawns, { moved: ['f7', 'f5'] }))?.fen, `${pawns} w KQkq f6 0 1`)
  assert.equal(toPosition(reading(pawns, { moved: ['d7', 'd5'] }))?.fen, `${pawns} w KQkq d6 0 1`)
})

test('a side in check has to move, whatever is coloured', () => {
  const check = 'rnbqkbnr/ppp2ppp/3p4/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R'
  const position = toPosition(reading(check))
  assert.equal(position?.fen, `${check} b KQkq - 0 1`)
  assert.equal(position?.sideKnown, true)
})

test('a covered king leaves a position to correct', () => {
  const position = toPosition(reading(GAME.replace('kb', '1b')))
  assert.match(position?.problem ?? '', /missing black king/)
  assert.equal(position?.fen.split(' ')[0], GAME.replace('kb', '1b'))
})

test('an unclear board or one without kings is no position', () => {
  const blurred = reading(GAME)
  blurred.pieces.fill(0, 0, 17 * PIECES.length)
  assert.equal(toPosition(blurred), null)
  assert.equal(toPosition(reading('8/1p1p4/8/8/8/8/P1P5/8')), null)
})

test('a checkers board, whose discs look like kings, is no position', () => {
  for (const discs of ['1k1k1k1k/k1k1k1k1/8/8/8/8/1K1K1K1K/K1K1K1K1', '8/k7/3k4/2k5/8/2K5/1K6/K7'])
    assert.equal(toPosition(reading(discs)), null, discs)
})
