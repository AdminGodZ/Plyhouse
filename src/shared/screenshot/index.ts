import { findBoards } from './find-board'
import { scaleArea, type Picture } from './image'
import { BOARD_PIXELS, readBoard, readNetwork, type Network } from './network'
import { toPosition, type ScreenshotPosition } from './position'

export type { Picture, ScreenshotPosition }

let network: Promise<Network> | undefined

/**
 * Finds the chessboard in a screenshot and reads its position, on this computer. Null when the
 * picture shows no chessboard, or none that can be read.
 */
export async function readScreenshot(picture: Picture): Promise<ScreenshotPosition | null> {
  const boards = findBoards(picture)
  if (!boards.length) return null
  // The weights are only loaded for the first screenshot.
  network ??= import('./weights').then(({ WEIGHTS }) => readNetwork(WEIGHTS))
  const reader = await network
  let incomplete: ScreenshotPosition | null = null
  for (const board of boards) {
    const position = toPosition(readBoard(reader, scaleArea(picture, board, BOARD_PIXELS)))
    if (position && !position.problem) return position
    incomplete ??= position
  }
  return incomplete
}
