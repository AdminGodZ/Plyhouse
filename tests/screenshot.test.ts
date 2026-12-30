import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { UnsupportedBoard, looksAt, readScreenshot, type Picture } from '../src/shared/screenshot'
import { boardSize, findBoards } from '../src/shared/screenshot/find-board'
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

/** Lays pictures on an empty page. */
function lay(
  width: number,
  height: number,
  ...pictures: [picture: Picture, left: number, top: number][]
): Picture {
  const data = new Uint8ClampedArray(width * height * 4).fill(240)
  for (const [picture, left, top] of pictures)
    for (let y = 0; y < picture.height; y++) {
      const from = y * picture.width * 4
      const row = picture.data.subarray(from, from + picture.width * 4)
      data.set(row, ((top + y) * width + left) * 4)
    }
  return { width, height, data }
}

test('reads a board anywhere on a long page, also where the search cuts it', async () => {
  // Their boards are 380 and 460 pixels wide. The usual look at these pages finds them from 500 on.
  const [stream, own] = [openPng('stream.png'), openPng('own-board.png')]
  for (const [picture, width, height, left, top] of [
    [stream, 1500, 5000, 300, 5000 - stream.height],
    [stream, 5000, 1500, 5000 - stream.width, 0],
    // For squares of this size, a piece ends at 3000, in the middle of the board. Without the overlap
    // of the pieces it is lost.
    [own, 1500, 5000, 40, 2736]
  ] as const) {
    const { fen } = (await readScreenshot(picture))!
    const position = await readScreenshot(lay(width, height, [picture, left, top]), true)
    assert.equal(position?.fen, fen, `at ${left}, ${top}`)
  }
})

test('chooses the same of two boards on a long page as in a usual picture', async () => {
  const [one, other] = [openPng('stream.png'), openPng('own-board.png')]
  const near = await readScreenshot(lay(1000, 1200, [one, 0, 0], [other, 50, 580]))
  for (const [first, second] of [
    [100, 3900],
    [3900, 100]
  ]) {
    const far = await readScreenshot(lay(1000, 4600, [one, 0, first], [other, 50, second]), true)
    assert.equal(far?.fen, near!.fen)
  }
})

test('looks closer only at long pictures, and never at more pixels than before', () => {
  const usual = [
    [960, 540, 960, 540],
    [5120, 2880, 5120, 2880],
    [7680, 4320, 5200, 2925],
    [1290, 2796, 1290, 2796],
    [3440, 1440, 3440, 1440]
  ]
  for (const [width, height, ...first] of usual)
    assert.deepEqual(looksAt(width, height), [
      { width: first[0], height: first[1], closely: false }
    ])
  for (const [width, height] of [
    [1440, 20000],
    [20000, 1440],
    [2880, 40000],
    [5120, 1440],
    [300, 100000],
    [1, 1000000]
  ]) {
    const [first, closer] = looksAt(width, height)
    assert.equal(Math.max(first.width, first.height), Math.min(5200, Math.max(width, height)))
    assert.ok(closer.closely)
    assert.ok(closer.width * closer.height < 5201 ** 2)
    assert.ok(Math.max(closer.width, closer.height) <= 65535)
    assert.ok(Math.min(closer.width, closer.height) >= 1)
  }
  // A page of a usual width keeps nearly all its pixels, so that its boards stay readable.
  assert.ok(looksAt(1440, 20000)[1].width > 1390)
})

test('reads a board seen from Black’s side, right after castling', async () => {
  assert.deepEqual(await readScreenshot(openPng('black-side.png')), {
    fen: 'rnbq1rk1/pp3ppp/4pn2/2pp4/1bPP4/2NBPN2/PP3PPP/R1BQ1RK1 b - - 0 1',
    sideKnown: true,
    bottom: 'b',
    unsure: []
  })
})

test('finds the first file in a picture of Plyhouse with its Ply board', async () => {
  const picture = openPng('own-board.png')
  const read = await readScreenshot(picture)
  assert.equal(read?.fen, 'rn2kb1r/p3qppp/2p2n2/1N2p1B1/2B1P3/1Q6/PPP2PPP/R3K2R b KQkq - 0 1')
  assert.deepEqual(read.unsure, [])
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

const CHECKERS_STREAM = 'B:WK4,6,8,12,20,21,24,25:B3,13,14,K26'

test('reads a checkers position from a stream, with its kings and the side to move', async () => {
  assert.deepEqual(await readScreenshot(openPng('checkers-stream.png')), {
    kind: 'checkers',
    fen: CHECKERS_STREAM,
    sideKnown: true,
    bottom: 'w',
    unsure: []
  })
})

test('reads a checkers board from Black’s side, by the numbers on its squares', async () => {
  const position = await readScreenshot(openPng('checkers-black-side.png'))
  assert.match(position?.fen ?? '', /:WK3,14,17,19,20,24,29,31:B1,2,6,11,12,K?28,K32$/)
  assert.equal(position?.bottom, 'b')
  assert.equal(position?.sideKnown, false)
  assert.equal(position?.otherWay, undefined)
  // The crowns are a few pale pixels, so 28 may pass for a man, but not without a word.
  assert.deepEqual(position?.unsure, ['3', '28', '32'])
})

test('reads a mirrored checkers board, with a dark square at the top left', async () => {
  const { width, height, data } = openPng('checkers-stream.png')
  const mirrored = data.slice()
  for (let pixel = 0; pixel < width * height; pixel++) {
    const from = pixel - (pixel % width) + width - 1 - (pixel % width)
    mirrored.set(data.subarray(from * 4, from * 4 + 4), pixel * 4)
  }
  const position = await readScreenshot({ width, height, data: mirrored })
  assert.equal(position?.fen, CHECKERS_STREAM)
  assert.equal(position?.mirrored, true)
})

test('a checkers piece behind something solid is named as hard to read', async () => {
  const picture = openPng('checkers-stream.png')
  // The white man on 24, at the seventh square of the sixth row.
  cover(picture, [230, 160, 60], (x, y) => Math.hypot(x - 352, y - 324) < 22)
  const position = await readScreenshot(picture)
  assert.ok(position?.unsure.includes('24'), `${position?.fen} ${position?.unsure}`)
})

test('a checkers piece in somebody’s hand does not vanish without a word', async () => {
  const picture = openPng('checkers-stream.png')
  const [{ left, top, width }] = findBoards(picture)
  const square = width / 8
  // The white man on 24, on its way to 20: from the seventh square of the sixth row up to the right.
  const [x, y] = [left + 6.5 * square, top + 5.5 * square]
  const empty = picture.data.slice()
  const at = (column: number, row: number): number =>
    (Math.round(row) * picture.width + Math.round(column)) * 4
  const reach = Math.floor(square * 0.45)
  for (const step of [0.3, 0.5]) {
    const moving = { ...picture, data: empty.slice() }
    for (let down = -reach; down <= reach; down++)
      for (let across = -reach; across <= reach; across++) {
        // The square above on the same file of dark squares, 15, is empty.
        const from = at(x + across - 2 * square, y + down - 2 * square)
        moving.data.set(empty.subarray(from, from + 4), at(x + across, y + down))
      }
    for (let down = -reach; down <= reach; down++)
      for (let across = -reach; across <= reach; across++) {
        if (Math.hypot(down, across) > square * 0.41) continue
        const from = at(x + across, y + down)
        const to = at(x + across + step * square, y + down - step * square)
        moving.data.set(empty.subarray(from, from + 4), to)
      }
    const position = await readScreenshot(moving)
    const named = position?.held || position?.unsure.some((name) => ['24', '20'].includes(name))
    assert.ok(named, `${step}: ${position?.fen} ${position?.unsure}`)
  }
})

test('says that a 10 × 10 draughts board is not supported', async () => {
  const square = 40
  const board = paint(10 * square + 60, 10 * square + 40, (x, y) => {
    const column = Math.floor((x - 30) / square)
    const row = Math.floor((y - 20) / square)
    if (column < 0 || row < 0 || column > 9 || row > 9) return 70
    if ((column + row) % 2 === 0) return 225
    const far = Math.hypot(x - 30 - (column + 0.5) * square, y - 20 - (row + 0.5) * square)
    if (far > square * 0.4 || row === 4 || row === 5) return 135
    return row < 4 ? 25 : 250
  })
  await assert.rejects(readScreenshot(board), (error) => {
    assert.ok(error instanceof UnsupportedBoard)
    assert.match(error.message, /has 10 × 10 squares/)
    return true
  })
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

test('counts the squares of larger boards', () => {
  for (const [columns, rows] of [
    [8, 8],
    [10, 10],
    [12, 12]
  ]) {
    const picture = paint(columns * 40 + 90, rows * 40 + 70, (x, y) => {
      const [column, row] = [Math.floor((x - 45) / 40), Math.floor((y - 35) / 40)]
      if (column < 0 || row < 0 || column >= columns || row >= rows) return 90
      return (column + row) % 2 ? 110 : 215
    })
    assert.deepEqual(boardSize(picture, findBoards(picture)[0]), { columns, rows })
  }
})

test('scaling keeps colors, and repeats the edge beyond the picture', () => {
  const picture = paint(4, 4, (x) => (x < 2 ? 0 : 255))
  const planes = scaleArea(picture, { left: 0, top: 0, width: 4, height: 4 }, 2)
  assert.deepEqual([...planes], [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1])
  const beyond = scaleArea(picture, { left: 4, top: 0, width: 4, height: 4 }, 2)
  assert.ok([...beyond].every((value) => Math.abs(value - 1) < 1e-6))
})
