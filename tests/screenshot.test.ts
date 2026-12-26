import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { readScreenshot, type Picture } from '../src/shared/screenshot'
import { findBoards } from '../src/shared/screenshot/find-board'
import { scaleArea } from '../src/shared/screenshot/image'

/** Opens an 8-bit color PNG without transparency, which is what `tests/screenshots` holds. */
function openPng(name: string): Picture {
  const file = readFileSync(join(__dirname, 'screenshots', name))
  const width = file.readUInt32BE(16)
  const height = file.readUInt32BE(20)
  const parts: Buffer[] = []
  for (let at = 8; at < file.length; at += file.readUInt32BE(at) + 12)
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT')
      parts.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)))
  const packed = inflateSync(Buffer.concat(parts))
  const stride = width * 3
  const rows = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x
      const left = x > 2 ? rows[at - 3] : 0
      const above = y ? rows[at - stride] : 0
      const corner = x > 2 && y ? rows[at - stride - 3] : 0
      const guess = left + above - corner
      const [a, b, c] = [left, above, corner].map((value) => Math.abs(guess - value))
      const paeth = a <= b && a <= c ? left : b <= c ? above : corner
      const known = [0, left, above, (left + above) >> 1, paeth][filter]
      rows[at] = packed[y * (stride + 1) + 1 + x] + known
    }
  }
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let pixel = 0; pixel < width * height; pixel++)
    for (let color = 0; color < 3; color++) data[pixel * 4 + color] = rows[pixel * 3 + color]
  return { width, height, data }
}

const paint = (width: number, height: number, color: (x: number, y: number) => number): Picture => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      data.fill(color(x, y), (y * width + x) * 4, (y * width + x) * 4 + 3)
  return { width, height, data }
}

test('reads the position from a whole stream frame', async () => {
  assert.deepEqual(await readScreenshot(openPng('stream.png')), {
    fen: 'rn2kb1r/pp2qppp/2p2n2/4p1B1/2B1P3/1QN5/PPP2PPP/R3K2R b KQkq - 0 1',
    sideKnown: true,
    bottom: 'w',
    unsure: []
  })
})

test('reads a board seen from Black’s side, right after castling', async () => {
  assert.deepEqual(await readScreenshot(openPng('black-side.png')), {
    fen: 'rnbq1rk1/pp3ppp/4pn2/2pp4/1bPP4/2NBPN2/PP3PPP/R1BQ1RK1 b - - 0 1',
    sideKnown: true,
    bottom: 'b',
    unsure: []
  })
})

test('reads a board whose edges are cut off, and says that the side to move is a guess', async () => {
  assert.deepEqual(await readScreenshot(openPng('cut-close.png')), {
    fen: 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 1',
    sideKnown: false,
    bottom: 'w',
    unsure: []
  })
})

test('finds a board to within a few hundredths of a square, wherever it is', () => {
  for (const [left, top, square] of [
    [40, 60, 31],
    [333, 21, 58.5],
    [700, 402, 12]
  ]) {
    const [board] = findBoards(
      paint(1000, 520, (x, y) => {
        const column = Math.floor((x - left) / square)
        const row = Math.floor((y - top) / square)
        if (column < 0 || row < 0 || column > 7 || row > 7) return 90
        return (column + row) % 2 ? 110 : 215
      })
    )
    for (const [found, real] of [
      [board.left, left],
      [board.top, top],
      [board.left + board.width, left + square * 8],
      [board.top + board.height, top + square * 8]
    ])
      assert.ok(Math.abs(found - real) < square * 0.06, `${found} instead of ${real}`)
  }
})

/** Hides part of a picture behind one colour. */
function cover(
  { width, data }: Picture,
  color: number[],
  hides: (x: number, y: number) => boolean
): void {
  for (let at = 0; at < data.length; at += 4)
    if (hides((at / 4) % width, Math.floor(at / 4 / width))) data.set(color, at)
}

test('a piece behind something solid is named as hard to read', async () => {
  const picture = openPng('stream.png')
  // The white knight on c3, somewhat as an emote would hide it.
  cover(picture, [230, 160, 60], (x, y) => Math.hypot(x - 160, y - 324) < 20)
  const position = await readScreenshot(picture)
  assert.ok(position?.unsure.includes('c3'), `${position?.fen} ${position?.unsure}`)
})

test('a king behind something solid is worked out, and named as hard to read', async () => {
  const picture = openPng('stream.png')
  // The black king on e8, somewhat as the picture of a webcam would hide it.
  cover(picture, [110, 110, 110], (x, y) => x >= 230 && x < 290 && y >= 58 && y < 112)
  const position = await readScreenshot(picture)
  assert.equal(position?.fen, 'rn2kb1r/pp2qppp/2p2n2/4p1B1/2B1P3/1QN5/PPP2PPP/R3K2R b KQkq - 0 1')
  assert.deepEqual(position?.unsure, ['e8'])
})

test('a missing king leaves a position to correct, not one from a shifted board', async () => {
  const picture = openPng('stream.png')
  // An empty square in place of the black king.
  const at = (70 * picture.width + 150) * 4
  const empty = [...picture.data.slice(at, at + 3)]
  cover(picture, empty, (x, y) => x >= 233 && x < 279 && y >= 61 && y < 107)
  const position = await readScreenshot(picture)
  assert.equal(position?.problem, 'missing black king')
  assert.match(position?.fen ?? '', /pp2qppp\/2p2n2\/4p1B1\/2B1P3\/1QN5\/PPP2PPP\/R3K2R/)
})

test('finds no position where there is none', async () => {
  const checkered = (x: number, y: number): number => (((x >> 5) + (y >> 5)) % 2 ? 110 : 215)
  for (const [name, picture] of Object.entries({
    'one color': paint(640, 400, () => 128),
    stripes: paint(640, 400, (x) => (x % 40 < 20 ? 60 : 200)),
    noise: paint(640, 400, (x, y) => (x * 7919 + y * 104729) % 251),
    'an empty board': paint(256, 256, checkered),
    'a tiny picture': paint(20, 20, checkered)
  }))
    assert.equal(await readScreenshot(picture), null, name)
})

test('scaling keeps colors, and repeats the edge beyond the picture', () => {
  const picture = paint(4, 4, (x) => (x < 2 ? 0 : 255))
  const planes = scaleArea(picture, { left: 0, top: 0, width: 4, height: 4 }, 2)
  assert.deepEqual([...planes], [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1])
  const beyond = scaleArea(picture, { left: 4, top: 0, width: 4, height: 4 }, 2)
  assert.ok([...beyond].every((value) => Math.abs(value - 1) < 1e-6))
})
