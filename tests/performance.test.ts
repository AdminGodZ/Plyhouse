import { test } from 'node:test'
import assert from 'node:assert/strict'
import { median, table, worse } from '../scripts/performance-metrics'

test('only a difference that people could notice counts as worse', () => {
  const reference = { start: [300, 310, 900], check: [0.1], step: [10, 10, 10] }
  assert.deepEqual(worse(reference, { start: [320, 330, 340] }), [], 'Within the noise.')
  assert.deepEqual(worse(reference, { check: [0.3] }), [], 'Three times as much of nothing.')
  assert.deepEqual(worse(reference, { step: [12, 12, 12] }), ['step'])
  assert.deepEqual(worse(reference, { step: [2, 2, 40] }), [], 'One slow run is chance.')
  assert.deepEqual(worse({ hiddenEngines: [0] }, { hiddenEngines: [1] }), ['hiddenEngines'])
})

test('what the reference cannot measure is new, not worse', () => {
  assert.deepEqual(worse({}, { review: [9000] }), [])
  assert.match(table({}, { review: [9000] }), /Review.*\| not measured \| 9,000 ms \| new \|/)
})

test('the middle value of an even number of runs lies between two of them', () => {
  assert.equal(median([4, 1, 3, 2]), 2.5)
})
