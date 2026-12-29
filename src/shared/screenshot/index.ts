import { UnsupportedBoard, otherSize, toCheckersPosition } from './checkers-position'
import { boardSize, findBoards } from './find-board'
import { scaleArea, type BoardArea, type Picture } from './image'
import { BOARD_PIXELS, CHECKERS, CHESS, readBoard, readNetwork, type Network } from './network'
import { toPosition, type ScreenshotPosition } from './position'
import { startSimd } from './simd'

export { UnsupportedBoard }
export type { Picture, ScreenshotPosition }

/** Without it, the reader takes several times as long. */
const simd = startSimd()

// The weights are only loaded for the first screenshot that needs them.
let chessNetwork: Promise<Network> | undefined
let checkersNetwork: Promise<Network> | undefined
const loadChess = (): Promise<Network> =>
  (chessNetwork ??= import('./weights').then(({ WEIGHTS }) => readNetwork(WEIGHTS, CHESS, simd)))
const loadCheckers = (): Promise<Network> =>
  (checkersNetwork ??= import('./checkers-weights').then(({ WEIGHTS }) =>
    readNetwork(WEIGHTS, CHECKERS, simd)
  ))

/** From this score on, the board certainly shows checkers. Chess boards stay below 0. */
const CLEARLY_CHECKERS = 3

/** Whether the pieces of a chess FEN stand on squares of both colors, as checkers pieces never do. */
function onBothColors(fen: string): boolean {
  const colors = new Set<number>()
  fen
    .split(' ')[0]
    .split('/')
    .forEach((rank, row) => {
      let column = 0
      for (const character of rank)
        if (/\d/.test(character)) column += Number(character)
        else colors.add((row + column++) % 2)
    })
  return colors.size > 1
}

/** Reads the board in one part of the picture, whichever game it shows. */
async function readArea(
  picture: Picture,
  area: BoardArea
): Promise<ScreenshotPosition | UnsupportedBoard | null> {
  const colors = (simd?.cut ?? scaleArea)(picture, area, BOARD_PIXELS)
  const chess = toPosition(readBoard(await loadChess(), colors))
  // A clear chess position needs no second look.
  if (chess && !chess.problem && !chess.unsure.length && onBothColors(chess.fen)) return chess
  const seen = readBoard(await loadCheckers(), colors)
  const { isCheckers = 0 } = seen
  if (isCheckers <= 0) return chess
  const { columns, rows } = boardSize(picture, area, simd)
  const size = Math.min(columns, rows)
  if (size > 8) return otherSize(size)
  return toCheckersPosition(seen) ?? (isCheckers < CLEARLY_CHECKERS ? chess : null)
}

/**
 * Finds the board in a screenshot and reads its position, chess or checkers, on this computer. Null
 * when the picture shows no board, or none that can be read. Throws an `UnsupportedBoard` for other
 * kinds of draughts.
 */
export async function readScreenshot(picture: Picture): Promise<ScreenshotPosition | null> {
  let incomplete: ScreenshotPosition | null = null
  let unsupported: UnsupportedBoard | null = null
  for (const area of findBoards(picture, simd)) {
    const found = await readArea(picture, area)
    if (!found) continue
    if (found instanceof UnsupportedBoard) unsupported ??= found
    else if (!found.problem) return found
    else incomplete ??= found
  }
  if (unsupported && !incomplete) throw unsupported
  return incomplete
}
