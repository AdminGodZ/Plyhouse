import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Chess } from 'chess.js'
import { lineMaterialChange, tacticalMaterialChange } from '../src/shared/tactics'

function assertLegalPv(fen: string, pv: string[]): void {
  const chess = new Chess(fen)
  for (const uci of pv)
    assert.ok(chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }))
}

test('either endpoint of an ordinary exchange is not free material', () => {
  const fen = 'rq5k/8/8/8/8/8/8/R6K w - - 0 1'
  for (const pv of [['a1a8'], ['a1a8', 'b8a8']]) {
    assertLegalPv(fen, pv)
    assert.equal(lineMaterialChange(fen, pv, 'w'), 0)
    assert.equal(tacticalMaterialChange(fen, pv, 'w'), 0)
  }
})

test('an unrecapturable final opponent capture is counted', () => {
  const fen = '7k/8/8/8/n7/8/1b6/R6K w - - 0 1'
  const pv = ['h1h2', 'b2a1']
  assertLegalPv(fen, pv)
  assert.equal(lineMaterialChange(fen, pv, 'w'), -500)
  assert.equal(tacticalMaterialChange(fen, pv, 'w'), -500)
})

test('a legal SEE recapture cannot fabricate a material win when it allows off-square mate', () => {
  const fen = '1q2r1k1/1B6/8/8/8/8/P4PPP/1R4K1 w - - 0 1'
  const pv = ['a2a3', 'b8b7']
  assertLegalPv(fen, [...pv, 'b1b7', 'e8e1'])
  const mate = new Chess(fen)
  for (const uci of [...pv, 'b1b7', 'e8e1'])
    mate.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) })
  assert.equal(mate.isCheckmate(), true)
  assert.equal(lineMaterialChange(fen, pv, 'w'), 0)
  assert.equal(tacticalMaterialChange(fen, pv, 'w'), 0)
})

test('a truncated checking intermezzo and its still-pending recapture do not prove a gain', () => {
  const fen = 'r2qkb1r/ppp2ppp/2n1pn2/2Pp1b2/3P4/1QN2N2/PP2PPPP/R1B1KB1R b KQkq - 0 6'
  const pv = [
    'f8e7',
    'b3b7',
    'c6a5',
    'b7a6',
    'c7c6',
    'c1d2',
    'a5c4',
    'e2e3',
    'c4d2',
    'a6c6',
    'e8f8',
    'f3d2'
  ]
  assertLegalPv(fen, pv)
  assert.equal(lineMaterialChange(fen, pv.slice(0, 10), 'b'), 0)
  assert.equal(lineMaterialChange(fen, pv.slice(0, 11), 'b'), 0)
  assert.equal(lineMaterialChange(fen, pv, 'b'), -190)
})

test('a supplied recapture beyond sixteen plies invalidates an earlier material gain', () => {
  const fen = 'r6k/p7/8/8/8/8/8/R6K w - - 0 1'
  const pv = [
    'a1a7',
    'h8g8',
    'h1h2',
    'g8f8',
    'h2h3',
    'f8e8',
    'h3h4',
    'e8d8',
    'h4h5',
    'd8c8',
    'h5h6',
    'c8b8',
    'h6h5',
    'b8c8',
    'h5h4',
    'c8d8',
    'h4h3',
    'a8a7'
  ]
  assertLegalPv(fen, pv)
  assert.equal(lineMaterialChange(fen, pv, 'w'), -400)
  assert.equal(tacticalMaterialChange(fen, pv, 'w'), 0)
})

test('invalid continuations cannot turn a valid capture prefix into evidence', () => {
  const fen = '7k/8/8/8/n7/8/8/R6K w - - 0 1'
  const pv = ['a1a4', 'h8h6']
  assert.equal(lineMaterialChange(fen, pv, 'w'), 0)
  assert.equal(tacticalMaterialChange(fen, pv, 'w'), 0)
})

test('tactical evidence can continue beyond its onset window through checks and evasions', () => {
  const fen = '7k/6r1/5K2/8/8/8/8/6Q1 w - - 0 1'
  const pv = ['g1h2', 'h8g8', 'h2b8', 'g8h7', 'b8g8', 'h7h6', 'g8g7', 'h6h5']
  assertLegalPv(fen, pv)
  assert.equal(tacticalMaterialChange(fen, pv, 'w'), 500)
})

test('unrelated late material losses do not discount an earlier completed capture', () => {
  const fen = '2r4k/8/8/8/n1P5/8/8/R6K w - - 0 1'
  const pv = ['a1a4', 'h8g8', 'h1h2', 'c8c4']
  assertLegalPv(fen, pv)
  assert.equal(lineMaterialChange(fen, pv, 'w'), 220)
  assert.equal(tacticalMaterialChange(fen, pv, 'w'), 320)
})

test('equal bishop recaptures stay equal despite unrelated exchanges later in their PVs', () => {
  const fen = 'r1bqkb1r/ppp3p1/2np1B1p/4p3/2BPPp2/2N2N2/PPP2PPP/R2QK2R b KQkq - 0 8'
  const pawnCapture = [
    'g7f6',
    'd4d5',
    'c6e7',
    'c4b5',
    'c7c6',
    'b5a4',
    'd8c7',
    'd5c6',
    'b7c6',
    'f3h4',
    'h6h5',
    'd1d3',
    'c8g4'
  ]
  const queenCapture = [
    'd8f6',
    'c3d5',
    'f6d8',
    'f3e5',
    'c6e5',
    'd4e5',
    'h6h5',
    'd1d4',
    'c7c6',
    'e1c1',
    'c8e6',
    'd5f4',
    'd8g5',
    'c4e6',
    'g5f4',
    'c1b1',
    'h8h6',
    'e6f5',
    'f4e5',
    'd4b4',
    'e5e7'
  ]
  for (const pv of [pawnCapture, queenCapture]) {
    assertLegalPv(fen, pv)
    assert.equal(tacticalMaterialChange(fen, pv, 'b'), 330)
  }
  assert.equal(lineMaterialChange(fen, queenCapture, 'b'), 220)
})
