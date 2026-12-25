import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addMove, createGame } from '../src/shared/game'
import { classifyMove } from '../src/shared/analysis'
import { reviewVerificationReasons, unresolvedSearchReasons } from '../src/shared/review-search'
import type { EngineLine, SearchResult } from '../src/shared/types'

const fen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1'
function line(cp: number, move: string, depth = 8, mate: number | null = null): EngineLine {
  return { cp, pv: [move], depth, mate, multipv: 1, nodes: 1000, nps: 1000 }
}

function candidate(lines: EngineLine[], recentRoots = [lines[0]]): SearchResult {
  return { id: 'search', bestMove: lines[0].pv[0], lines, recentRoots, engineName: 'Fixture' }
}

test('a move initially labeled good is verified near a loss boundary', () => {
  const game = addMove(createGame(fen), 'e3')
  const node = game.nodes[game.currentId]
  const before = line(47, 'e2e4')
  const after = { ...line(0, 'e2e3'), pv: [] }
  const result = candidate([before, line(0, 'e2e3'), line(-10, 'e1d1')])
  const review = classifyMove(game, node, before, after, result.lines, 1500)
  assert.equal(review.classification, 'good')
  assert.ok(
    reviewVerificationReasons(fen, node.uci, review, result, 8, false).includes(
      'classification-boundary'
    )
  )
})

test('a newly discovered best move triggers verification before it gets an error label', () => {
  const game = addMove(createGame(fen), 'e4')
  const node = game.nodes[game.currentId]
  const before = line(20, 'e2e4')
  const after = { ...before, pv: [] }
  const result = candidate(
    [before, line(19, 'e2e3'), line(18, 'e1d1')],
    [line(19, 'e2e3', 7), before]
  )
  const review = classifyMove(game, node, before, after, result.lines, 1500)
  assert.equal(review.classification, 'best')
  assert.ok(
    reviewVerificationReasons(fen, node.uci, review, result, 8, false).includes('root-instability')
  )
})

test('losing a mate discovery or a large evaluation change triggers verification', () => {
  const game = addMove(createGame(fen), 'e4')
  const node = game.nodes[game.currentId]
  const before = line(20, 'e2e4')
  const result = candidate([before, line(0, 'e2e3'), line(-20, 'e1d1')])
  const review = classifyMove(game, node, before, { ...before, pv: [] }, result.lines, 1500)
  for (const earlier of [line(99998, 'e2e4', 7, 2), line(150, 'e2e4', 7)]) {
    result.recentRoots = [earlier, before]
    assert.ok(unresolvedSearchReasons(fen, review, result, 8).includes('root-instability'))
  }
})

test('small same-move score changes do not spend an extra search', () => {
  const game = addMove(createGame(fen), 'e4')
  const node = game.nodes[game.currentId]
  const before = line(20, 'e2e4')
  const result = candidate(
    [before, line(19, 'e2e3'), line(18, 'e1d1')],
    [line(18, 'e2e4', 6), line(19, 'e2e4', 7), before]
  )
  const review = classifyMove(game, node, before, { ...before, pv: [] }, result.lines, 1500)
  assert.deepEqual(reviewVerificationReasons(fen, node.uci, review, result, 8, false), [])
  assert.deepEqual(unresolvedSearchReasons(fen, review, result, 8), [])
})

test('material opportunity evidence is verified even when the first label is only good', () => {
  const position = '4k3/8/8/8/8/8/q7/R3K3 w - - 0 1'
  const game = addMove(createGame(position), 'Kf1')
  const node = game.nodes[game.currentId]
  const before = line(1000, 'a1a2')
  const after = { ...line(700, 'e1f1'), pv: [] }
  const result = candidate([before, line(700, 'e1f1'), line(600, 'e1d1')])
  const review = classifyMove(game, node, before, after, result.lines, 1500)
  assert.equal(review.classification, 'good')
  assert.ok(
    reviewVerificationReasons(position, node.uci, review, result, 8, false).includes(
      'tactical-opportunity'
    )
  )
})

test('same-root forced scores that overtake the best score remain explicitly unresolved', () => {
  const game = addMove(createGame(fen), 'e3')
  const node = game.nodes[game.currentId]
  const before = line(20, 'e2e4')
  const result = candidate([before, line(10, 'e1d1'), line(0, 'e1f1')])
  const review = classifyMove(
    game,
    node,
    before,
    { ...line(100, 'e2e3'), pv: [] },
    result.lines,
    1500
  )
  const reasons = reviewVerificationReasons(fen, node.uci, review, result, 8, true)
  assert.ok(reasons.includes('played-outside-candidates'))
  assert.ok(reasons.includes('score-disagreement'))
  assert.ok(unresolvedSearchReasons(fen, review, result, 8).includes('score-disagreement'))
})

test('missing candidate data and attained depth below the request remain unresolved', () => {
  const game = addMove(createGame(fen), 'e4')
  const node = game.nodes[game.currentId]
  const before = line(20, 'e2e4', 7)
  const result = candidate([before])
  const review = classifyMove(game, node, before, { ...before, pv: [] }, result.lines, 1500)
  assert.ok(unresolvedSearchReasons(fen, review, result, 8).includes('incomplete-search'))
})

test('complete candidate iteration metadata detects instability without the legacy root-only field', () => {
  const game = addMove(createGame(fen), 'e4')
  const node = game.nodes[game.currentId]
  const before = line(20, 'e2e4')
  const result = candidate([before, line(19, 'e2e3'), line(18, 'e1d1')])
  result.recentRoots = undefined
  result.recentIterations = [
    { depth: 7, lines: [line(19, 'e2e3', 7), line(18, 'e2e4', 7), line(17, 'e1d1', 7)] },
    { depth: 8, lines: result.lines }
  ]
  const review = classifyMove(game, node, before, { ...before, pv: [] }, result.lines, 1500)
  assert.ok(unresolvedSearchReasons(fen, review, result, 8).includes('root-instability'))
})

test('final played confidence is symmetric while the initial scheduling API stays unchanged', () => {
  const game = addMove(createGame(fen), 'e3'),
    node = game.nodes[game.currentId]
  const before = line(100, 'e2e4'),
    played = line(-10, 'e2e3')
  const result = candidate([before, played, line(-20, 'e1d1')])
  result.recentIterations = [
    { depth: 6, lines: [line(100, 'e2e4', 6), line(50, 'e2e3', 6), line(-20, 'e1d1', 6)] },
    { depth: 7, lines: [line(100, 'e2e4', 7), line(-20, 'e1d1', 7), line(0, 'e2e3', 7)] },
    { depth: 8, lines: result.lines }
  ]
  const review = classifyMove(game, node, before, { ...played, pv: [] }, result.lines, 1500)
  assert.deepEqual(unresolvedSearchReasons(fen, review, result, 8), [])
  assert(
    !reviewVerificationReasons(fen, node.uci, review, result, 8, false).includes('root-instability')
  )
  assert.deepEqual(unresolvedSearchReasons(fen, review, result, 8, { move: node.uci }), [
    'root-instability'
  ])
})

test('final forced played evidence uses its own complete snapshots and fixed UCI', () => {
  const game = addMove(createGame(fen), 'e3'),
    node = game.nodes[game.currentId]
  const before = line(100, 'e2e4'),
    played = line(-10, 'e2e3')
  const result = candidate([before, line(80, 'e1d1'), line(70, 'e1f1')])
  const forced = candidate([played])
  forced.recentIterations = [
    { depth: 6, lines: [line(50, node.uci, 6)] },
    { depth: 7, lines: [line(0, node.uci, 7)] },
    { depth: 8, lines: [played] }
  ]
  const review = classifyMove(game, node, before, { ...played, pv: [] }, result.lines, 1500)
  assert.deepEqual(unresolvedSearchReasons(fen, review, result, 8), [])
  assert.deepEqual(
    unresolvedSearchReasons(fen, review, result, 8, { move: node.uci, forcedResult: forced }),
    ['root-instability']
  )
  assert.deepEqual(
    unresolvedSearchReasons(fen, review, result, 8, { move: 'e7e5', forcedResult: forced }),
    []
  )
})

test('known played outcomes suppress only played instability, preserving parent uncertainty', () => {
  const game = addMove(createGame(fen), 'e3'),
    node = game.nodes[game.currentId]
  const before = line(100, 'e2e4'),
    played = line(-10, node.uci)
  const result = candidate([before, played, line(-20, 'e1d1')])
  const forced = candidate([played], [line(70, node.uci, 7), played])
  const review = classifyMove(game, node, before, { ...played, pv: [] }, result.lines, 1500)
  const context = { move: node.uci, forcedResult: forced, outcomeKnown: true }
  assert.deepEqual(unresolvedSearchReasons(fen, review, result, 8, context), [])
  result.recentRoots = [line(180, 'e2e4', 7), before]
  assert.deepEqual(unresolvedSearchReasons(fen, review, result, 8, context), ['root-instability'])
})

test('a missing second played sample does not invent evidence of instability', () => {
  const game = addMove(createGame(fen), 'e3'),
    node = game.nodes[game.currentId]
  const before = line(100, 'e2e4'),
    played = line(-10, node.uci)
  const result = candidate([before, played, line(-20, 'e1d1')])
  const review = classifyMove(game, node, before, { ...played, pv: [] }, result.lines, 1500)
  assert.deepEqual(unresolvedSearchReasons(fen, review, result, 8, { move: node.uci }), [])
})

test('final played-score instability uses the same White-relative magnitude for Black', () => {
  const blackFen = '4k3/4p3/8/8/8/8/8/4K3 b - - 0 1'
  const game = addMove(createGame(blackFen), 'e6'),
    node = game.nodes[game.currentId]
  const before = line(-100, 'e7e5'),
    played = line(10, 'e7e6')
  const result = candidate([before, played, line(20, 'e8d8')])
  const forced = candidate([played], [line(-50, node.uci, 6), line(0, node.uci, 7), played])
  const review = classifyMove(game, node, before, { ...played, pv: [] }, result.lines, 1500)
  assert.deepEqual(unresolvedSearchReasons(blackFen, review, result, 8), [])
  assert.deepEqual(
    unresolvedSearchReasons(blackFen, review, result, 8, { move: node.uci, forcedResult: forced }),
    ['root-instability']
  )
})

test('played mate confidence tracks winner/finite changes, not same-winner mate efficiency', () => {
  const game = addMove(createGame(fen), 'e3'),
    node = game.nodes[game.currentId]
  const before = line(99996, 'e2e4', 8, 4)
  for (const [earlier, latest, unstable] of [
    [line(99998, node.uci, 6, 2), line(99995, node.uci, 8, 5), false],
    [line(99998, node.uci, 6, 2), line(-99995, node.uci, 8, -5), true],
    [line(900, node.uci, 6), line(99995, node.uci, 8, 5), true]
  ] as const) {
    const result = candidate([before, latest, line(-20, 'e1d1')])
    const forced = candidate([latest], [earlier, latest])
    const review = classifyMove(game, node, before, { ...latest, pv: [] }, result.lines, 1500)
    assert.equal(
      unresolvedSearchReasons(fen, review, result, 8, {
        move: node.uci,
        forcedResult: forced
      }).includes('root-instability'),
      unstable
    )
  }
})
