import assert from 'node:assert/strict'
import test from 'node:test'
import {
  EvalMemory,
  carryOver,
  follow,
  refine,
  whiteShare,
  type Known,
  type Motion
} from '../src/renderer/src/lib/live-eval'
import type { EngineLine } from '../src/shared/types'

function score(depth: number, cp: number, pv = 'e2e4 e7e5', multipv = 1): EngineLine {
  return { depth, cp, mate: null, pv: pv.split(' '), multipv, nodes: 1, nps: 1 }
}
/** A mate in `moves`, positive when White mates. */
function mate(depth: number, moves: number, pv = 'd1d7 e5f4 e1e2', multipv = 1): EngineLine {
  const cp = Math.sign(moves) * (100000 - Math.abs(moves))
  return { ...score(depth, cp, pv, multipv), mate: moves }
}
function searched(...lines: EngineLine[]): Known {
  return { best: lines[0], lines, whole: true }
}

test('a move along the mating line brings the mate closer without a search', () => {
  const before = searched(mate(14, 7), mate(14, 9, 'e1f2 e5f4', 2))
  const after = carryOver(before, 'd1d7', 'w')!
  assert.equal(after.best.mate, 6)
  assert.equal(after.best.cp, 100000 - 6)
  assert.deepEqual(after.best.pv, ['e5f4', 'e1e2'])
  const reply = carryOver(after, 'e5f4', 'b')!
  assert.equal(reply.best.mate, 6, 'the losing side does not bring its own mate closer')
  assert.equal(carryOver(before, 'e1f2', 'w')!.best.mate, 8, 'any listed line counts')
  const black = carryOver(searched(mate(14, -3, 'd8h4 g2g3')), 'd8h4', 'b')!
  assert.equal(black.best.mate, -2)
  assert.equal(black.best.cp, 2 - 100000)
})

test('a side that is being mated is still being mated after any move', () => {
  const lost = searched(mate(14, 5, 'e5f4 e1e2'))
  const after = carryOver(lost, 'e5d5', 'b')!
  assert.equal(after.best.mate, 5)
  assert.deepEqual(after.lines, [], 'no line is known for a move the engine did not look at')
  assert.equal(carryOver(lost, 'a1a2', 'w'), undefined, 'the winning side can still go wrong')
  assert.equal(carryOver(searched(score(14, 900)), 'a2a3', 'w'), undefined)
  assert.equal(carryOver(undefined, 'e2e4', 'w'), undefined)
})

test('a shallow search does not take back what is known', () => {
  const known = carryOver(searched(mate(14, 7)), 'd1d7', 'w')!
  for (const line of [score(9, 595, 'e5f4 a1a2'), mate(9, 12, 'e5f4 a1a2')]) {
    const next = refine(known, [line], false)!
    assert.equal(next.best.mate, 6)
    assert.equal(next.lines[0].mate, 6)
  }
  // Not even a finished one that missed the mate; its other lines are still worth listing.
  const ended = refine(known, [score(14, 990, 'e5f4'), score(14, 1100, 'e5f5', 2)], true)!
  assert.deepEqual(
    ended.lines.map((line) => [line.multipv, line.mate, line.pv[0]]),
    [
      [1, 6, 'e5f4'],
      [2, null, 'e5f5']
    ]
  )
  assert.equal(refine(known, [mate(10, 4, 'e5f4')], false)!.best.mate, 4, 'a shorter mate counts')

  const even = carryOver(searched(score(14, 30)), 'e2e4', 'w')!
  assert.equal(even.best.depth, 13)
  assert.equal(refine(even, [score(12, 80, 'e7e5')], false)!.best.cp, 30)
  assert.equal(refine(even, [score(14, 40, 'e7e5')], false)!.best.cp, 40)
  assert.equal(refine(even, [mate(9, 3, 'e7e5')], false)!.best.mate, 3, 'a mate always counts')
})

test('a position without anything known waits for a useful depth or the end of the search', () => {
  assert.equal(refine(undefined, [score(5, 200)], false), undefined)
  assert.equal(refine(undefined, [score(5, 200)], true)!.best.cp, 200)
  assert.equal(refine(undefined, [score(8, 50)], false)!.best.cp, 50)
  assert.equal(refine(undefined, [], true), undefined)
  const known = searched(score(14, 30))
  assert.equal(refine(known, [score(14, 45)], true), known, 'seen again, nothing changes')
})

test('an endgame-database win gives way to an exact distance but not to a plain score', () => {
  const won = searched({ ...mate(14, 4), proof: 'database' })
  assert.equal(refine(won, [mate(9, 11)], false)!.best.mate, 11)
  assert.equal(refine(won, [score(20, 300)], true)!.best.proof, 'database')
  const exact = searched(mate(14, 11))
  const database: EngineLine = { ...mate(20, 4), proof: 'database' }
  assert.equal(refine(exact, [database], true)!.best.mate, 11)
})

test('positions seen before are remembered, per engine and start position', () => {
  const memory = new EvalMemory()
  memory.set('sf', '', searched(mate(14, 7)))
  const child = memory.recall('sf', 'd1d7', 'w')!
  assert.equal(child.best.mate, 6)
  memory.set('sf', 'd1d7', child)
  assert.equal(memory.recall('sf', 'd1d7 e5f4', 'b')!.best.mate, 6)
  assert.equal(memory.recall('sf', '', 'b')!.best.mate, 7)
  assert.equal(memory.recall('other', 'd1d7', 'w'), undefined)
  assert.equal(memory.recall('sf', 'd1d2', 'w', score(14, 700))!.best.cp, 700, 'the review helps')
  for (let i = 0; i < 2000; i++) memory.set('sf', `x${i}`, child)
  assert.equal(memory.recall('sf', '', 'b'), undefined, 'the oldest are forgotten')
})

test('the bar leaves room for better positions and fills up only for a forced win', () => {
  const chess = (cp: number): number => whiteShare(score(14, cp), 'chess')
  assert.equal(chess(0), 50)
  assert.ok(chess(100) > 60 && chess(100) < 63)
  assert.ok(chess(300) > 77 && chess(300) < 82)
  for (const cp of [200, 400, 600, 800]) assert.ok(chess(cp + 200) - chess(cp) > 1)
  assert.ok(chess(5000) <= 96)
  assert.ok(Math.abs(chess(250) + chess(-250) - 100) < 1e-9)
  assert.ok(whiteShare(score(14, 100), 'checkers') > chess(100))
  assert.equal(whiteShare(mate(14, 9), 'chess'), 100)
  assert.equal(whiteShare(mate(14, -9), 'checkers'), 0)
})

test('the bar starts and stops gently and keeps its speed when the target changes', () => {
  const run = (from: Motion, target: number, seconds: number, step = 1 / 60): Motion[] => {
    const path = [from]
    for (let t = 0; t < seconds; t += step) path.push(follow(path.at(-1)!, target, step))
    return path
  }
  const path = run({ value: 50, velocity: 0 }, 90, 1.2)
  const steps = path.slice(1).map((at, i) => at.value - path[i].value)
  assert.ok(steps.every((step) => step >= 0) && path.at(-1)!.value <= 90)
  assert.ok(Math.abs(path.at(-1)!.value - 90) < 0.1)
  const fastest = Math.max(...steps)
  assert.ok(steps[0] < fastest / 2 && steps.at(-1)! < fastest / 50)
  // The same after a second however many frames it took.
  const slow = run({ value: 50, velocity: 0 }, 90, 0.5, 0.1).at(-1)!
  assert.ok(
    Math.abs(slow.value - run({ value: 50, velocity: 0 }, 90, 0.5, 0.005).at(-1)!.value) < 0.5
  )
  const half = path[10]
  const turned = follow(half, 95, 1 / 60)
  assert.ok(Math.abs(turned.velocity - half.velocity) < half.velocity * 0.2)
})
