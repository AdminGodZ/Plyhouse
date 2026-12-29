import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ENGINE_ARROWS,
  arrowOutline,
  arrowsEndingOn,
  chessArrowPoints,
  engineArrowPoints
} from '../src/renderer/src/components/board/arrow-geometry'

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

test('every engine line has its own arrow, up to three, seen from either side', () => {
  const moves = 'd2d4 f1b5 f1c4 b1c3 a2a3'
  const white = engineArrowPoints(moves, 'chess', 'w')
  assert.equal(white.length, ENGINE_ARROWS.length)
  assert.deepEqual(white[0], [
    [3.5, 6.5],
    [3.5, 4.5]
  ])
  assert.deepEqual(engineArrowPoints(moves, 'chess', 'b')[0], [
    [4.5, 1.5],
    [4.5, 3.5]
  ])
  assert.deepEqual(engineArrowPoints('', 'chess', 'w'), [])
  // Which piece a pawn becomes makes no other arrow.
  assert.equal(engineArrowPoints('e7e8q e7e8n a2a3', 'chess', 'w').length, 2)
})

test('a jump in checkers runs through every square it lands on', () => {
  assert.deepEqual(engineArrowPoints('11x18x25', 'checkers', 'w'), [
    [
      [5.5, 2.5],
      [3.5, 4.5],
      [1.5, 6.5]
    ]
  ])
})

test('an engine arrow is one shape with sharp corners that ends in its square', () => {
  const corners = (points: [number, number][]): number[][] =>
    arrowOutline(points, { shaft: 0.1, head: 0.4 }).map((corner) =>
      corner.map((value) => Number(value.toFixed(3)))
    )
  // Up the board: two corners at the piece, two below the head, two beside it, and the tip.
  assert.deepEqual(
    corners([
      [4.5, 6.5],
      [4.5, 4.5]
    ]),
    [
      [4.55, 6.08],
      [4.55, 4.9],
      [4.7, 4.9],
      [4.5, 4.55],
      [4.3, 4.9],
      [4.45, 4.9],
      [4.45, 6.08]
    ]
  )
  // A knight's move turns once, and both edges of the shaft turn with it.
  const knight = corners([
    [5.5, 5.5],
    [5.5, 3.5],
    [4.5, 3.5]
  ])
  assert.equal(knight.length, 9)
  assert.deepEqual(
    [knight[1], knight[7]],
    [
      [5.55, 3.45],
      [5.45, 3.55]
    ]
  )
})

test('an arrow leaves room for those that end on its way', () => {
  const ending = (moves: string): number[][] => {
    const arrows = engineArrowPoints(moves, 'chess', 'w')
    return arrows.map((points) => arrowsEndingOn(points, arrows))
  }
  assert.deepEqual(ending('f1b5 f1c4 b1c3'), [[1], [], []])
  assert.deepEqual(ending('e2e3 d2d4 e2e4'), [[], [], [0]])
  // Two moves to the same square, and arrows that only cross.
  assert.deepEqual(ending('b1d2 f3d2 e1e2'), [[], [], []])
  assert.deepEqual(ending('f1b5 d2d4'), [[], []])
})

test('the arrows get thinner from line to line', () => {
  for (const [line, { shaft, head }] of ENGINE_ARROWS.entries())
    if (line) {
      assert.ok(shaft < ENGINE_ARROWS[line - 1].shaft * 0.7)
      assert.ok(head < ENGINE_ARROWS[line - 1].head * 0.8)
    }
})
