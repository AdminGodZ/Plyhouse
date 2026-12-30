import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { WEIGHTS as CHECKERS_WEIGHTS } from '../src/shared/screenshot/checkers-weights'
import { PLAIN, boardSize, findBoards } from '../src/shared/screenshot/find-board'
import { scaleArea, type BoardArea, type Picture } from '../src/shared/screenshot/image'
import { SOURCE } from '../src/shared/screenshot/kernels'
import { CHECKERS, CHESS, readBoard, readNetwork } from '../src/shared/screenshot/network'
import { startSimd } from '../src/shared/screenshot/simd'
import { WEIGHTS } from '../src/shared/screenshot/weights'

const started = startSimd()
assert.ok(started, 'Every computer that runs the tests can run the fast loops.')
const simd = started

/** Numbers that look random and are the same every time. */
function random(seed: number): () => number {
  return () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff
}
/** A board with discs on it, on a noisy page. No two squares look quite the same. */
function draw(width: number, height: number, { left, top, width: size }: BoardArea): Picture {
  const next = random(width * height)
  const data = new Uint8ClampedArray(width * height * 4)
  const square = size / 8
  const discs = Array.from({ length: 64 }, () => (next() < 0.4 ? next() * 255 : -1))
  for (let y = 0, at = 0; y < height; y++)
    for (let x = 0; x < width; x++, at += 4) {
      const column = Math.floor((x - left) / square)
      const row = Math.floor((y - top) / square)
      const noise = next() * 12
      let color = [70 + noise, 90, 60 + noise * 3]
      if (column >= 0 && row >= 0 && column < 8 && row < 8) {
        color = (column + row) % 2 ? [150 + noise, 110, 80] : [230, 220 + noise, 190]
        const disc = discs[row * 8 + column]
        const far = Math.hypot(x - left - (column + 0.5) * square, y - top - (row + 0.5) * square)
        if (disc >= 0 && far < square * 0.4) color = [disc, 255 - disc, disc / 2]
      }
      data.set([...color, 255], at)
    }
  return { width, height, data }
}
const place = (left: number, top: number, size: number): BoardArea => ({
  left,
  top,
  width: size,
  height: size
})

function close(actual: ArrayLike<number>, expected: ArrayLike<number>, most: number): void {
  assert.equal(actual.length, expected.length)
  let worst = 0
  for (let i = 0; i < expected.length; i++) {
    const difference = Math.abs(actual[i] - expected[i])
    // Written like this, it also notices what is no number.
    if (!(difference <= worst)) worst = difference
  }
  assert.ok(worst <= most, `${worst} instead of at most ${most}`)
}

test('the module comes from the source beside its build script', () => {
  const source = readFileSync(join(__dirname, '../scripts/board-reader/kernels.rs'), 'utf8')
  const hash = createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex')
  assert.equal(SOURCE, hash, 'Run scripts/board-reader/build-kernels.ts after changing kernels.rs.')
})

test('cuts and scales to exactly the same colors, also beyond the picture’s edges', () => {
  const picture = draw(211, 157, place(30.3, 20.6, 120.7))
  for (const area of [
    place(30.3, 20.6, 120.7),
    place(-20.2, -31.7, 190.1),
    place(150, 100, 90.5),
    // Nothing of these is in the picture.
    place(-90, -90, 40),
    place(400, 300, 40)
  ])
    for (const size of [256, 61, 40, 7, 1])
      close(simd.cut(picture, area, size), scaleArea(picture, area, size), 0)
  const wide = draw(5000, 3, place(0, 0, 3))
  const all = { left: 0, top: 0, width: 5000, height: 3 }
  close(simd.cut(wide, all, 2), scaleArea(wide, all, 2), 0)
})

test('finds exactly the same boards, whatever their size and place', () => {
  let found = 0
  for (const [width, height, area] of [
    [700, 420, place(101.5, 33.3, 333)],
    [421, 777, place(12, 300.4, 397.7)],
    [900, 900, place(640, 20, 150)],
    // The edges of these are cut off.
    [300, 300, place(-4, -3, 308)],
    [61, 64, place(-1, 1, 62)]
  ] as [number, number, BoardArea][]) {
    const picture = draw(width, height, area)
    const boards = findBoards(picture)
    found += boards.length
    assert.deepEqual(findBoards(picture, simd), boards)
    for (const board of boards)
      assert.deepEqual(boardSize(picture, board, simd), boardSize(picture, board))
  }
  assert.ok(found >= 4, `${found} boards`)
  for (const [width, height] of [
    [300, 2100],
    [2100, 300]
  ]) {
    // Too small for the usual look at such a long picture.
    const long = draw(width, height, place(width / 2.3, height / 2.3, 120))
    const boards = findBoards(long, PLAIN, true)
    assert.equal(boards.length, 1)
    assert.deepEqual(findBoards(long, simd, true), boards)
  }
})

test('sums up and searches levels of every size to the same numbers', () => {
  const picture = draw(830, 830, place(15, 15, 800))
  const whole = place(0, 0, 830)
  // The largest level there is, and tiny ones.
  for (const [width, height] of [
    [800, 800],
    [103, 67],
    [5, 4],
    [1, 1]
  ]) {
    const plain = { width, height, sums: PLAIN.sum(picture, whole, width, height) }
    const fast = { width, height, sums: simd.sum(picture, whole, width, height) }
    close(fast.sums, plain.sums, 0)
    const reaches = [10, 10.4, 12.3, 19.6]
      .map((square) => Array.from({ length: 7 }, (_, i) => Math.round(i * square)))
      .filter((reach) => reach[6] < Math.min(width, height))
    for (const least of [0, 5, 48])
      assert.deepEqual(simd.search(fast, reaches, least), PLAIN.search(plain, reaches, least))
  }
})

test('the networks come to the same scores, but for rounding', () => {
  const pictures = [draw(256, 256, place(0, 0, 256)), draw(300, 280, place(20, 10, 250))]
  const boards = pictures.map((picture) => scaleArea(picture, place(0, 0, 256), 256))
  for (const [weights, shape] of [
    [WEIGHTS, CHESS],
    [CHECKERS_WEIGHTS, CHECKERS]
  ] as const) {
    const plain = readNetwork(weights, shape)
    const fast = readNetwork(weights, shape, simd)
    // The first board again at the end: nothing of the others is left over.
    for (const colors of [...boards, boards[0]]) {
      const [one, two] = [readBoard(plain, colors), readBoard(fast, colors)]
      const flat = ({
        pieces,
        moved,
        hidden,
        blackBelow,
        isCheckers = 0
      }: typeof one): number[] => [...[...pieces, ...moved, ...hidden], ...[blackBelow, isCheckers]]
      const [expected, actual] = [flat(one), flat(two)]
      close(actual, expected, 0.0001)
      assert.ok(expected.some((score) => Math.abs(score) > 1))
    }
  }
})
