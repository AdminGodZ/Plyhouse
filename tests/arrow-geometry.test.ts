import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chessArrowPoints } from '../src/renderer/src/components/board/arrow-geometry'

test('knight moves bend at the end of their long leg; other moves go straight', () => {
  assert.deepEqual(chessArrowPoints([1.5, 7.5], [2.5, 5.5]), [
    [1.5, 7.5],
    [1.5, 5.5],
    [2.5, 5.5]
  ])
  assert.deepEqual(chessArrowPoints([6.5, 7.5], [4.5, 6.5]), [
    [6.5, 7.5],
    [4.5, 7.5],
    [4.5, 6.5]
  ])
  assert.deepEqual(chessArrowPoints([4.5, 6.5], [4.5, 4.5]), [
    [4.5, 6.5],
    [4.5, 4.5]
  ])
  assert.deepEqual(chessArrowPoints([2.5, 7.5], [6.5, 3.5]), [
    [2.5, 7.5],
    [6.5, 3.5]
  ])
})
