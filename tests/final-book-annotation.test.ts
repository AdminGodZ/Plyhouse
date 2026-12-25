import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Chess } from 'chess.js'
import { importPgn, mainline, createGame, addMove, chessAt } from '../src/shared/game'
import { isBookMove } from '../src/shared/analysis'
import type { EngineLine, GameDocument, ReviewReport, Classification } from '../src/shared/types'
import { annotateFinalBookMoves } from '../src/main/annotate-final-book'
function withoutAnnotationFields(report: ReviewReport): unknown {
  const { version, moves, ...rest } = report
  void version
  return {
    ...rest,
    moves: moves.map(({ classification, ...m }) => {
      void classification
      return m
    })
  }
}

const line = (cp = 0, pv: string[] = []): EngineLine => ({
  depth: 17,
  multipv: 1,
  cp,
  mate: null,
  pv,
  nodes: 100,
  nps: 1000
})
function report(game: GameDocument, grades?: Classification[]): ReviewReport {
  return {
    version: 7,
    engineId: 'synthetic',
    engineName: 'Synthetic test only',
    depth: 14,
    rating: 1500,
    whiteRating: 1500,
    blackRating: 1500,
    completedAt: '2026-10-25T00:00:00.000Z',
    whiteAccuracy: 87.3,
    blackAccuracy: 91.2,
    moves: mainline(game).map((n, i) => ({
      nodeId: n.id,
      classification: grades?.[i] ?? 'best',
      before: line(0, [n.uci]),
      after: line(),
      alternatives: [line(0, [n.uci])],
      bestMove: n.uci,
      expectedPointsLoss: 0,
      accuracy: 100,
      verification: {
        initialDepth: 14,
        finalDepth: 17,
        reasons: ['root-instability'],
        unresolved: true,
        remainingReasons: ['root-instability']
      }
    }))
  }
}
function freeze(value: unknown): void {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    for (const v of Object.values(value)) freeze(v)
  }
}
test('known sound moves resume after either color quality failure without changing that failure', () => {
  const game = importPgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *')
  for (const failedPly of [2, 3]) {
    const primary = report(game),
      fail = primary.moves[failedPly - 1]
    fail.classification = 'inaccuracy'
    fail.expectedPointsLoss = 0.06
    fail.accuracy = 65
    primary.moves[0].classification = 'book'
    const original = structuredClone(primary)
    freeze(game)
    freeze(primary)
    const annotated = annotateFinalBookMoves(game, primary)
    assert.equal(annotated.moves[failedPly - 1].classification, 'inaccuracy')
    assert.equal(annotated.moves[failedPly].classification, 'book')
    assert.equal(annotated.moves[0].classification, 'book')
    assert.deepEqual(withoutAnnotationFields(annotated), withoutAnnotationFields(original))
    assert.deepEqual(primary, original)
    assert.equal(annotated.version, 8)
    assert.deepEqual(annotateFinalBookMoves(game, annotated), annotated)
    assert.equal(annotated.moves[failedPly].verification?.unresolved, true)
    assert.deepEqual(annotated.moves[failedPly].verification?.remainingReasons, [
      'root-instability'
    ])
  }
})
test('strict .05 boundary and invalid losses are not annotated; existing Book is preserved', () => {
  const game = importPgn('1. e4 *')
  for (const loss of [0.05, 0.1, -1, 1.1, NaN, Infinity]) {
    const p = report(game)
    p.moves[0].expectedPointsLoss = loss
    assert.equal(annotateFinalBookMoves(game, p).moves[0].classification, 'best')
  }
  const p = report(game)
  p.moves[0].expectedPointsLoss = 0.049999999
  assert.equal(annotateFinalBookMoves(game, p).moves[0].classification, 'book')
  p.moves[0].classification = 'book'
  p.moves[0].expectedPointsLoss = 0.5
  assert.equal(annotateFinalBookMoves(game, p).moves[0].classification, 'book')
})
test('known sole legal move stays Best and the next known nonforced move can resume', () => {
  let game = createGame('r1b1kb1r/ppNpq2p/2nn2p1/3Qpp2/8/1B6/PPPP1PPP/R1B1K1NR b KQkq - 0 1')
  game = addMove(game, 'Kd8')
  game = addMove(game, 'Nxa8')
  const nodes = mainline(game)
  assert.equal(new Chess(game.nodes[game.rootId].fen).moves().length, 1)
  assert(nodes.every((n) => isBookMove(game, n)))
  const out = annotateFinalBookMoves(game, report(game))
  assert.equal(out.moves[0].classification, 'best')
  assert.equal(out.moves[1].classification, 'book')
})
test('known terminal mate and fifty-move terminal after-position are unchanged', () => {
  const game = importPgn('1. f3 e5 2. g4 Qh4# 0-1'),
    nodes = mainline(game)
  assert(isBookMove(game, nodes.at(-1)!))
  assert(chessAt(game, nodes.at(-1)!.id).isCheckmate())
  assert.equal(annotateFinalBookMoves(game, report(game)).moves.at(-1)!.classification, 'best')
  let clock = createGame('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 99 2')
  clock = addMove(clock, 'Nf3')
  assert(isBookMove(clock, mainline(clock)[0]))
  assert(chessAt(clock).isDrawByFiftyMoves())
  assert.equal(annotateFinalBookMoves(clock, report(clock)).moves[0].classification, 'best')
})
test('unknown-prefix transposition, full-history repetition and custom-root boundaries are retained', () => {
  const transposed = importPgn('1. Nf3 e6 2. c4 Be7 3. d4 Nf6 4. Nc3 d5 *')
  assert.equal(isBookMove(transposed, mainline(transposed).at(-1)!), false)
  assert.equal(
    annotateFinalBookMoves(transposed, report(transposed)).moves.at(-1)!.classification,
    'best'
  )
  const repeated = importPgn('1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 *')
  const lastRepeated = mainline(repeated).at(-1)!
  assert(chessAt(repeated, lastRepeated.id).isThreefoldRepetition())
  assert.equal(new Chess(lastRepeated.fen).isThreefoldRepetition(), false)
  assert.equal(
    annotateFinalBookMoves(repeated, report(repeated)).moves.at(-1)!.classification,
    'best'
  )
  let custom = createGame('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 90 95')
  custom = addMove(custom, 'e4')
  assert.equal(annotateFinalBookMoves(custom, report(custom)).moves[0].classification, 'book')
})
test('unfinished, mismatched or pre-bound reports are rejected without mutation', () => {
  const game = importPgn('1. e4 *'),
    p = report(game)
  for (const value of [undefined, null, { binding: 'stale' }]) {
    const bad = { ...p, mateEvidence: value },
      old = structuredClone(bad)
    assert.throws(() => annotateFinalBookMoves(game, bad as ReviewReport), /sidecar/)
    assert.deepEqual(bad, old)
  }
  assert.throws(() => annotateFinalBookMoves(game, { ...p, completedAt: '' }), /completed/)
  assert.throws(() => annotateFinalBookMoves(game, { ...p, moves: [] }), /length/)
  assert.throws(
    () => annotateFinalBookMoves(game, { ...p, moves: [{ ...p.moves[0], nodeId: 'wrong' }] }),
    /node/
  )
})

test('only fresh model7 or idempotent annotation8 may enter; older saved reviews are never silently upgraded', () => {
  const game = importPgn('1. e4 *'),
    p = report(game)
  for (const version of [1, 2, 3, 4, 5, 6])
    assert.throws(() => annotateFinalBookMoves(game, { ...p, version } as ReviewReport), /model 7/)
  assert.equal(annotateFinalBookMoves(game, p).version, 8)
  assert.deepEqual(
    annotateFinalBookMoves(game, annotateFinalBookMoves(game, p)),
    annotateFinalBookMoves(game, p)
  )
})
