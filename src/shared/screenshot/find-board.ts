import { brightness, scaleArea, type BoardArea, type Picture } from './image'

/** The search shrinks the picture until a square is this many to twice as many pixels wide. */
const SQUARE = 10
const LARGEST_SIDE = 800
const SCALES_PER_LEVEL = 24
/**
 * How much of the 7 × 7 corner grid must look like a chessboard. Boards in streams reach 0.5 to 1,
 * and what else is found in them hardly 0.1.
 */
const MIN_SCORE = 0.3
const CANDIDATES = 4
/** How many places of a picture, or of each piece of a long one, get a closer look. */
const PLACES = 16
/** How much better a board with a dark square at the top left has to fit than the usual one. */
const CLEARLY_DARK = 1.06
/** How many squares a grid moves at once while it settles, and how often. */
const FARTHEST_MOVE = 2
const MOVES = 3

/** Brightness, summed up above and left of every pixel. */
interface Sums {
  width: number
  height: number
  sums: Float64Array
}
/** A part of the picture, shrunk. Holds until the next one is made, which may use its memory. */
interface Level extends Sums {
  left: number
  top: number
  /** Picture pixels for each pixel of this level. */
  scale: number
}
/**
 * The loops that take nearly all the time. The ones here are plain JavaScript and work everywhere.
 * `simd.ts` has faster ones that come to exactly the same numbers.
 */
export interface PictureLoops {
  /** Cuts `area` out and scales it to a square: a plane each for red, green and blue, from 0 to 1. */
  cut: (picture: Picture, area: BoardArea, size: number) => Float32Array
  /** Cuts `area` out, scales it and sums it up for a `Level`. */
  sum: (picture: Picture, area: BoardArea, width: number, height: number) => Float64Array
  /**
   * Slides 7 × 7 grids of alternating corners over a level, one for each list of seven distances
   * between them. Finds the first place where each fits best, if its corners add up to over `least`.
   */
  search: (
    level: Sums,
    reaches: number[][],
    least: number
  ) => ({ at: number; score: number } | null)[]
}
interface Found {
  /** The first inner corner, in picture pixels, and the size of a square. */
  x: number
  y: number
  squareX: number
  squareY: number
  score: number
  /** Whether the square at the top left is dark. */
  dark?: boolean
}

function makeLevel(picture: Picture, area: BoardArea, scale: number, loops: PictureLoops): Level {
  const width = Math.max(1, Math.round(area.width / scale))
  const height = Math.max(1, Math.round(area.height / scale))
  const sums = loops.sum(picture, area, width, height)
  return { left: area.left, top: area.top, width, height, scale, sums }
}

function sum(picture: Picture, area: BoardArea, width: number, height: number): Float64Array {
  const values = brightness(picture, area, width, height)
  const sums = new Float64Array((width + 1) * (height + 1))
  for (let y = 0; y < height; y++) {
    let row = 0
    for (let x = 0; x < width; x++) {
      row += values[y * width + x]
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row
    }
  }
  return sums
}

/**
 * How much the point looks like the corner where four squares meet, light at the top left and
 * bottom right: the difference in brightness between the two diagonals, `reach` pixels each way.
 */
function corner({ width, height, sums }: Sums, x: number, y: number, reach: number): number {
  if (x < reach || y < reach || x > width - reach || y > height - reach) return 0
  const stride = width + 1
  const above = (y - reach) * stride + x
  const here = y * stride + x
  const below = (y + reach) * stride + x
  // Both diagonals share the nine corner sums of the 2 × 2 grid of boxes around the point.
  const difference =
    4 * sums[here] +
    sums[above - reach] +
    sums[above + reach] +
    sums[below - reach] +
    sums[below + reach] -
    2 * (sums[above] + sums[here - reach] + sums[here + reach] + sums[below])
  return difference / (2 * reach * reach)
}

/** Strong corners count about the same on a pale board as on a bold one. */
const soften = (value: number): number => value / (Math.abs(value) + 0.03)

/**
 * Like `corner`, but as weak as the weakest of the four edges that meet there. On the outline of a
 * board only the squares inside alternate, so a grid that is off by a square stands out.
 */
function fullCorner({ width, height, sums }: Level, x: number, y: number, reach: number): number {
  if (x < reach || y < reach || x > width - reach || y > height - reach) return 0
  const stride = width + 1
  const box = (left: number, top: number): number => {
    const above = top * stride + left
    const below = above + reach * stride
    return (sums[below + reach] - sums[below] - sums[above + reach] + sums[above]) / (reach * reach)
  }
  const topLeft = box(x - reach, y - reach)
  const topRight = box(x, y - reach)
  const bottomLeft = box(x - reach, y)
  const bottomRight = box(x, y)
  const lightest = Math.min(topLeft, bottomRight) - Math.max(topRight, bottomLeft)
  const darkest = Math.min(topRight, bottomLeft) - Math.max(topLeft, bottomRight)
  return lightest > 0 ? lightest : darkest > 0 ? -darkest : 0
}

function search(
  level: Sums,
  reaches: number[][],
  least: number
): ReturnType<PictureLoops['search']> {
  const { width, height } = level
  const corners = new Float32Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) corners[y * width + x] = soften(corner(level, x, y, 3))
  const rows = new Float32Array(width * height)
  return reaches.map((reach) => {
    const lastX = width - reach[6]
    const lastY = height - reach[6]
    for (let y = 0; y < height; y++) {
      const start = y * width
      for (let at = start; at < start + lastX; at++)
        rows[at] =
          corners[at] -
          corners[at + reach[1]] +
          corners[at + reach[2]] -
          corners[at + reach[3]] +
          corners[at + reach[4]] -
          corners[at + reach[5]] +
          corners[at + reach[6]]
    }
    const down = reach.map((offset) => offset * width)
    let best = least
    let bestAt = -1
    for (let y = 0; y < lastY; y++)
      for (let at = y * width; at < y * width + lastX; at++) {
        const score =
          rows[at] -
          rows[at + down[1]] +
          rows[at + down[2]] -
          rows[at + down[3]] +
          rows[at + down[4]] -
          rows[at + down[5]] +
          rows[at + down[6]]
        if (score > best) {
          best = score
          bestAt = at
        }
      }
    return bestAt < 0 ? null : { at: bestAt, score: best }
  })
}

export const PLAIN: PictureLoops = { cut: scaleArea, sum, search }

/** Looks for boards on one level, for every square size in its range. */
function searchLevel(level: Level, loops: PictureLoops): Found[] {
  const { width, height, scale } = level
  const squares = Array.from(
    { length: SCALES_PER_LEVEL },
    (_, index) => SQUARE * 2 ** (index / SCALES_PER_LEVEL)
  )
  const reaches = squares
    .map((square) => Array.from({ length: 7 }, (_, i) => Math.round(i * square)))
    .filter((reach) => reach[6] < Math.min(width, height))
  // A little less than needed, so that rounding can't lose a board.
  const found = loops.search(level, reaches, 49 * MIN_SCORE - 0.01)
  return found.flatMap((place, index) => {
    if (!place) return []
    const square = squares[index] * scale
    return {
      x: level.left + (place.at % width) * scale,
      y: level.top + Math.floor(place.at / width) * scale,
      squareX: square,
      squareY: square,
      score: place.score / 49
    }
  })
}

/** How far to look from a corner for the colors of its squares. */
const reachOf = (level: Level, square: number): number =>
  Math.max(2, Math.round((square * 0.16) / level.scale))

function gridScore(level: Level, grid: Omit<Found, 'score'>): number {
  const reach = reachOf(level, grid.squareX)
  let sum = 0
  for (let row = 0; row < 7; row++)
    for (let column = 0; column < 7; column++) {
      const x = Math.round((grid.x + column * grid.squareX - level.left) / level.scale)
      const y = Math.round((grid.y + row * grid.squareY - level.top) / level.scale)
      const value = soften(corner(level, x, y, reach))
      sum += (row + column) % 2 ? -value : value
    }
  return sum / 49
}

/** Nudges the grid's place and size until its corners fit best, in ever smaller steps. */
function refine(level: Level, start: Found): Found {
  let best = { ...start, score: gridScore(level, start) }
  for (let step = start.squareX * 0.12; step > level.scale * 0.4; step /= 1.7)
    for (let improved = true, tries = 0; improved && tries < 12; tries++) {
      improved = false
      for (const [x, y, squareX, squareY] of [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [-3, 0, 1, 0],
        [0, -3, 0, 1],
        [-3, -3, 1, 1]
      ])
        for (const direction of [step, -step]) {
          // A change in size turns around the board's middle, so it moves the first corner too.
          const size = squareX || squareY ? direction / 3 : direction
          const next = {
            x: best.x + x * size,
            y: best.y + y * size,
            squareX: best.squareX + squareX * size,
            squareY: best.squareY + squareY * size
          }
          const score = gridScore(level, next)
          if (score > best.score + 1e-6) {
            best = { ...next, score }
            improved = true
          }
        }
    }
  return best
}

/**
 * Moves a grid that fits by whole squares, to where its outer squares are part of the board too.
 * That can be a board with a dark square at the top left, as some checkers sites draw it.
 */
function settle(level: Level, start: Found): Found {
  // All the grids it may move to share their corners.
  const across = 7 + 2 * FARTHEST_MOVE
  const reach = reachOf(level, start.squareX)
  const corners = Array.from({ length: across * across }, (_, i) => {
    const [column, row] = [(i % across) - FARTHEST_MOVE, Math.floor(i / across) - FARTHEST_MOVE]
    const x = Math.round((start.x + column * start.squareX - level.left) / level.scale)
    const y = Math.round((start.y + row * start.squareY - level.top) / level.scale)
    const value = soften(fullCorner(level, x, y, reach))
    return (row + column) % 2 ? -value : value
  })
  const best: { light?: Found; dark?: Found } = {}
  for (let rows = 0; rows <= 2 * FARTHEST_MOVE; rows++)
    for (let columns = 0; columns <= 2 * FARTHEST_MOVE; columns++) {
      let sum = 0
      for (let row = rows; row < rows + 7; row++)
        for (let column = columns; column < columns + 7; column++)
          sum += corners[row * across + column]
      const score = (start.dark ? -sum : sum) / 49
      const dark = !!start.dark !== ((rows + columns) % 2 !== 0)
      const shade = dark ? 'dark' : 'light'
      if (score > (best[shade]?.score ?? -Infinity))
        best[shade] = {
          ...start,
          x: start.x + (columns - FARTHEST_MOVE) * start.squareX,
          y: start.y + (rows - FARTHEST_MOVE) * start.squareY,
          score,
          dark
        }
    }
  const { light, dark } = best as Required<typeof best>
  return dark.score > light.score * CLEARLY_DARK ? dark : light
}

/** The board that a grid from the search belongs to. The grid may be off by a few squares. */
function findPlace(picture: Picture, candidate: Found, loops: PictureLoops): Found {
  // About 64 pixels a square place an edge to within a hundredth of a square. The grid can move by
  // two squares and a bit.
  const around = ({ x, y, squareX }: Found): Level => {
    const near = { left: x - 2.2 * squareX, top: y - 2.2 * squareX, width: 0, height: 0 }
    near.width = near.height = 10.4 * squareX
    return makeLevel(picture, near, Math.max(1, squareX / 64), loops)
  }
  let level = around(candidate)
  let place = refine(level, candidate)
  for (let move = 1; ; move++) {
    const from = place
    place = settle(level, from)
    if (move === MOVES || place.score < MIN_SCORE) return place
    // After its longest move, the side it came from may still lie beyond the board.
    const beyond = (moved: number, across: boolean): boolean =>
      Math.abs(moved) > FARTHEST_MOVE - 0.5 &&
      Math.abs(lineScore(level, area(place), moved < 0 ? 7 : 1, across)) < place.score / 2
    const isShort =
      beyond((place.x - from.x) / from.squareX, false) ||
      beyond((place.y - from.y) / from.squareY, true)
    if (!isShort) return place
    level = around(place)
  }
}

/**
 * How well the seven corners on one line go on with the board's pattern. Lines 1 to 7 lie inside the
 * board. Negative when the square at the top left is dark.
 */
function lineScore(
  level: Level,
  { left, top, width, height }: BoardArea,
  line: number,
  across: boolean
): number {
  const [squareX, squareY] = [width / 8, height / 8]
  const reach = reachOf(level, squareX)
  let sum = 0
  for (let i = 1; i < 8; i++) {
    const [column, row] = across ? [i, line] : [line, i]
    const x = Math.round((left + column * squareX - level.left) / level.scale)
    const y = Math.round((top + row * squareY - level.top) / level.scale)
    const value = soften(fullCorner(level, x, y, reach))
    sum += (row + column) % 2 ? -value : value
  }
  return sum / 7
}

const area = ({ x, y, squareX, squareY }: Found): BoardArea => ({
  left: x - squareX,
  top: y - squareY,
  width: squareX * 8,
  height: squareY * 8
})

/** Whether two grids lie on the same board, however they are shifted. */
function overlap(one: Found, other: Found): boolean {
  const shared = (from: number, size: number, start: number, length: number): number =>
    Math.max(0, Math.min(from + size, start + length) - Math.max(from, start))
  const [a, b] = [area(one), area(other)]
  const both = shared(a.left, a.width, b.left, b.width) * shared(a.top, a.height, b.top, b.height)
  return both > 0.3 * Math.min(a.width * a.height, b.width * b.height)
}

/**
 * Cuts a long picture into pieces that make levels of the largest size. They overlap by the widest
 * board a level is searched for, so that each board lies whole in one of them.
 */
function cutPieces({ width, height }: Picture, scale: number): BoardArea[] {
  const size = LARGEST_SIDE * scale
  const overlap = 8 * 2 * SQUARE * scale
  const pieces: BoardArea[] = []
  for (let from = 0; from + overlap < Math.max(width, height); from += size - overlap)
    pieces.push(
      width > height
        ? { left: from, top: 0, width: Math.min(size, width - from), height }
        : { left: 0, top: from, width, height: Math.min(size, height - from) }
    )
  return pieces
}

/**
 * Straight-on chessboards in the picture, the most convincing first. A long picture shrinks so much
 * that only large boards are left. `closely` searches it as finely as a square one of its width.
 */
export function findBoards(picture: Picture, loops = PLAIN, closely = false): BoardArea[] {
  const longest = Math.max(picture.width, picture.height)
  const shortest = Math.min(picture.width, picture.height)
  if (shortest < 60) return []
  const whole = { left: 0, top: 0, width: picture.width, height: picture.height }
  const coarse: Found[] = []
  const finest = Math.max(1, (closely ? shortest : longest) / LARGEST_SIDE)
  // Seven corners span six squares, and at least those have to be in the picture.
  for (let scale = finest; shortest / scale > 6 * SQUARE; scale *= 2)
    for (const piece of closely ? cutPieces(picture, scale) : [whole])
      coarse.push(...searchLevel(makeLevel(picture, piece, scale, loops), loops))
  coarse.sort((a, b) => b.score - a.score)
  const places = closely ? PLACES * cutPieces(picture, finest).length : PLACES
  const boards: Found[] = []
  const isNear = (one: Found, other: Found): boolean =>
    Math.abs(one.x - other.x) < other.squareX * 0.6 &&
    Math.abs(one.y - other.y) < other.squareX * 0.6
  const tried: Found[] = []
  for (const candidate of coarse.slice(0, places)) {
    if (candidate.score < MIN_SCORE) break
    if (tried.some((other) => isNear(other, candidate))) continue
    tried.push(candidate)
    const board = findPlace(picture, candidate, loops)
    if (board.score < MIN_SCORE) continue
    const same = boards.findIndex((other) => overlap(other, board))
    if (same < 0) boards.push(board)
    else if (board.score > boards[same].score) boards[same] = board
  }
  // Of two clear boards, the bigger one is what the stream is about.
  const rank = (board: Found): number => board.score + 0.12 * Math.log2(board.squareX)
  return boards
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, CANDIDATES)
    .map(area)
}

/**
 * How many squares the board really has across and down. `findBoards` looks for 8 × 8 squares, and
 * finds them in the larger boards of other kinds of draughts as well.
 */
export function boardSize(
  picture: Picture,
  board: BoardArea,
  loops = PLAIN
): { columns: number; rows: number } {
  const { left, top, width, height } = board
  const [squareX, squareY] = [width / 8, height / 8]
  const more = 5
  const wide = {
    left: left - more * squareX,
    top: top - more * squareY,
    width: width + 2 * more * squareX,
    height: height + 2 * more * squareY
  }
  const level = makeLevel(picture, wide, Math.max(1, squareX / 24), loops)
  const along = (line: number, across: boolean): number => lineScore(level, board, line, across)
  const count = (across: boolean): number => {
    let own = 0
    for (let line = 1; line < 8; line++) own += along(line, across) / 7
    const goesOn = (line: number): boolean => along(line, across) / own > 0.6
    let squares = 8
    for (let line = 0; line > -more && goesOn(line); line--) squares++
    for (let line = 8; line < 8 + more && goesOn(line); line++) squares++
    return squares
  }
  return { columns: count(false), rows: count(true) }
}
