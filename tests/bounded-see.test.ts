import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Chess } from 'chess.js'
import {
  staticExchange,
  sacrificeEvidence,
  lineMaterialChange,
  tacticalMaterialChange
} from '../src/shared/tactics'

const xray = '7k/q5pp/1q1r1b2/2qrb3/1RRprr2/2BRQ3/1B1R1QPP/3R3K w - - 0 1'
const quietOffer = '7k/q5pp/3r1b2/3rbn2/1RR1rr2/2BRQ3/1B1R1QPP/3R3K b - - 0 1'
const capturedQueen = '7k/q5pp/1q1r1b2/2qrbn2/1RRQrr2/2BRQ3/1B1R1QPP/3R3K b - - 0 1'

function assertNeitherKingInCheck(board: Chess): void {
  for (const king of board
    .board()
    .flat()
    .filter((piece) => piece?.type === 'k'))
    assert.equal(board.isAttacked(king!.square, king!.color === 'w' ? 'b' : 'w'), false)
}

test('a completed legal no-capture leaf is zero, including at the depth limit', () => {
  assert.equal(staticExchange(new Chess().fen(), 'e4', { maxNodes: 1, maxDepth: 0 }), 0)
  assert.equal(
    staticExchange('4k3/Q3r3/8/8/8/8/8/4R1K1 b - - 0 1', 'a7'),
    0,
    'Pinned captures are illegal, not an unknown branch.'
  )
})

test('node and depth exhaustion are unknown rather than an unsearched zero reply', () => {
  const fen = '7k/8/8/8/n7/8/8/R6K w - - 0 1'
  assert.equal(staticExchange(fen, 'a4', { maxNodes: 0 }), null)
  assert.equal(staticExchange(fen, 'a4', { maxNodes: 1 }), null)
  assert.equal(staticExchange(fen, 'a4', { maxNodes: 20, maxDepth: 0 }), null)
  assert.equal(
    staticExchange(fen, 'a4', { maxNodes: 2, maxDepth: 1 }),
    320,
    'The reply leaf is explicitly visited and has no recapture.'
  )
})

test('one completed branch cannot hide an unfinished sibling or promotion branch', () => {
  const fen = '1r5k/P7/8/8/8/8/8/7K w - - 0 1'
  const captures = new Chess(fen)
    .moves({ verbose: true })
    .filter((move) => move.to === 'b8' && move.captured)
  assert.equal(captures.length, 4)
  assert.equal(staticExchange(fen, 'b8', { maxNodes: 2, maxDepth: 1 }), null)
  assert.equal(staticExchange(fen, 'b8', { maxNodes: 5, maxDepth: 1 }), 1300)
})

test('ordinary completed legal recapture and promotion results are preserved', () => {
  assert.equal(staticExchange('4k3/Q3r3/8/8/8/8/8/6K1 b - - 0 1', 'a7'), 900)
  assert.equal(staticExchange('rq5k/8/8/8/8/8/8/R6K w - - 0 1', 'a8'), 0)
  assert.equal(staticExchange('1r5k/P7/8/8/8/8/8/7K w - - 0 1', 'b8'), 1300)
})

test('the legal promoted x-ray position is unknown under the real default limits', () => {
  const board = new Chess(xray)
  assertNeitherKingInCheck(board)
  assert.equal(
    board.moves({ verbose: true }).filter((move) => move.to === 'd4' && move.captured).length,
    4
  )
  assert.equal(
    staticExchange(xray, 'd4'),
    null,
    'The old default returned 100 despite required unfinished replies.'
  )
  assert.equal(
    staticExchange(xray, 'd4', { maxNodes: 12000 }),
    null,
    'A larger node allowance does not turn an unresolved depth cutoff into zero.'
  )
})

test('an unknown offered knight is skipped instead of becoming sacrifice evidence', () => {
  const board = new Chess(quietOffer)
  assertNeitherKingInCheck(board)
  const move = board.move({ from: 'f5', to: 'd4' })
  assert.equal(move.captured, undefined)
  assertNeitherKingInCheck(board)
  assert.equal(staticExchange(board.fen(), 'd4'), null)
  assert.equal(
    sacrificeEvidence(quietOffer, board.fen(), 'f5d4'),
    null,
    'The old cutoff reported a 320-material offer without completing the required replies.'
  )
})

test('an unknown pending recapture cannot establish a settled queen loss or gain', () => {
  const board = new Chess(capturedQueen)
  assertNeitherKingInCheck(board)
  assert.equal(board.move({ from: 'f5', to: 'd4' }).captured, 'q')
  assertNeitherKingInCheck(board)
  assert.equal(staticExchange(board.fen(), 'd4'), null)
  assert.equal(
    lineMaterialChange(capturedQueen, ['f5d4'], 'w'),
    0,
    'The old incomplete search reported a settled loss of 580 without completed recapture evidence.'
  )
  assert.equal(lineMaterialChange(capturedQueen, ['f5d4'], 'b'), 0)
  assert.equal(tacticalMaterialChange(capturedQueen, ['f5d4'], 'w'), 0)
})

test('invalid internal test limits are rejected rather than becoming an unbounded search', () => {
  for (const maxNodes of [-1, Infinity, NaN, 1.5])
    assert.throws(() => staticExchange(xray, 'd4', { maxNodes }), /non-negative safe integers/)
  for (const maxDepth of [-1, Infinity, NaN, 1.5])
    assert.throws(() => staticExchange(xray, 'd4', { maxDepth }), /non-negative safe integers/)
})
