import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unresolvedSearchReasons, reviewVerificationReasons } from '../src/shared/review-search'
import type { EngineLine, MoveReview, SearchResult } from '../src/shared/types'

function evidence(side: 'w' | 'b'): {
  fen: string
  move: string
  review: MoveReview
  result: SearchResult
} {
  const sign = side === 'w' ? 1 : -1
  const best = side === 'w' ? 'a1b1' : 'a8b8'
  const move = side === 'w' ? 'a1a2' : 'a8a7'
  const line = (cp: number, pv: string[], mate: number | null = null): EngineLine => ({
    cp,
    pv,
    mate,
    depth: 17,
    multipv: 1,
    nodes: 100,
    nps: 1000
  })
  const before = line(sign * 99995, [best], sign * 5)
  const played = line(sign * 1500, [move])
  const result: SearchResult = {
    id: 'mate-confidence',
    bestMove: best,
    engineName: 'Stockfish 19',
    lines: [before, played, line(sign * 1000, [side === 'w' ? 'a1c1' : 'a8c8'])],
    recentIterations: [15, 16, 17].map((depth) => ({
      depth,
      lines: [
        { ...before, depth },
        { ...played, depth }
      ]
    }))
  }
  return {
    fen: side === 'w' ? '7k/8/8/8/8/8/8/R6K w - - 0 1' : 'r6k/8/8/8/8/8/8/7K b - - 0 1',
    move,
    result,
    review: {
      nodeId: 'node',
      classification: 'excellent',
      before,
      after: { ...played, pv: [] },
      alternatives: result.lines,
      bestMove: best,
      expectedPointsLoss: 0.01,
      accuracy: 93
    }
  }
}

test('final confidence flags winning-mate-to-finite ambiguity for White and Black without changing the review', () => {
  for (const side of ['w', 'b'] as const) {
    const { fen, move, review, result } = evidence(side),
      original = structuredClone(review)
    assert.deepEqual(unresolvedSearchReasons(fen, review, result, 17), [])
    assert.deepEqual(
      unresolvedSearchReasons(fen, review, result, 17, { move, outcomeKnown: false }),
      ['mate']
    )
    assert.deepEqual(review, original)
    // Even the unchanged saturated zero-loss Best alias must remain provisional.
    const finite = side === 'w' ? 10000 : -10000
    review.classification = 'best'
    review.after.cp = finite
    review.expectedPointsLoss = 0
    review.accuracy = 100
    result.lines[1].cp = finite
    for (const iteration of result.recentIterations!) iteration.lines[1].cp = finite
    const bestOriginal = structuredClone(review)
    assert.deepEqual(
      unresolvedSearchReasons(fen, review, result, 17, { move, outcomeKnown: false }),
      ['mate']
    )
    assert.deepEqual(review, bestOriginal)
  }
})

test('initial scheduling and callers without explicit final outcome evidence stay unchanged', () => {
  const { fen, move, review, result } = evidence('w')
  assert.deepEqual(reviewVerificationReasons(fen, move, review, result, 17, false), ['mate'])
  assert.deepEqual(unresolvedSearchReasons(fen, review, result, 17, { move }), [])
})

test('known terminal or draw outcomes suppress only the new mate ambiguity', () => {
  const { fen, move, review, result } = evidence('w')
  review.after = { ...review.after, cp: 0 }
  assert.deepEqual(
    unresolvedSearchReasons(fen, review, result, 17, { move, outcomeKnown: true }),
    []
  )
  assert.deepEqual(
    unresolvedSearchReasons(fen, review, result, 17, { move, outcomeKnown: false }),
    ['mate']
  )
  review.after = { ...review.after, cp: 100000, mate: 0 }
  assert(
    !unresolvedSearchReasons(fen, review, result, 17, { move, outcomeKnown: true }).includes('mate')
  )
})

test('negative-before mates, terminal mate-zero and nonfinite scores do not claim this ambiguity', () => {
  for (const side of ['w', 'b'] as const) {
    const { fen, move, review, result } = evidence(side),
      sign = side === 'w' ? 1 : -1
    review.before = { ...review.before, cp: -sign * 99995, mate: -sign * 5 }
    assert(
      !unresolvedSearchReasons(fen, review, result, 17, { move, outcomeKnown: false }).includes(
        'mate'
      )
    )
    review.before = { ...review.before, cp: sign * 99995, mate: -sign * 5 }
    assert(
      !unresolvedSearchReasons(fen, review, result, 17, { move, outcomeKnown: false }).includes(
        'mate'
      ),
      'A contradictory CP sign must not turn a losing mate into a winning-mate warning.'
    )
    review.before = { ...review.before, cp: sign * 100000, mate: 0 }
    assert(
      !unresolvedSearchReasons(fen, review, result, 17, { move, outcomeKnown: false }).includes(
        'mate'
      )
    )
    review.before = { ...review.before, cp: sign * 99995, mate: sign * 5 }
    review.after = { ...review.after, cp: Number.NaN }
    assert(
      !unresolvedSearchReasons(fen, review, result, 17, { move, outcomeKnown: false }).includes(
        'mate'
      )
    )
  }
})
