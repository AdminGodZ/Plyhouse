import type { GameKind, Side } from '../../../../shared/types'
import { cellOf, pathOf } from '../checkers/squares'

/** Board coordinates in squares: [column + 0.5, row + 0.5] is a square's centre. */
export type BoardPoint = [number, number]

/**
 * The arrows of the engine's lines, best first. Their width tells them apart: a see-through color
 * looks stronger or weaker with every square it crosses.
 */
export const ENGINE_ARROWS = [
  { shaft: 0.13, head: 0.38, opacity: 0.88 },
  { shaft: 0.084, head: 0.29, opacity: 0.64 },
  { shaft: 0.044, head: 0.21, opacity: 0.62 }
]

/** A knight's move as an L: the long leg first, then the short one. Other moves go straight. */
export function chessArrowPoints(from: BoardPoint, to: BoardPoint): BoardPoint[] {
  const dx = Math.abs(to[0] - from[0])
  const dy = Math.abs(to[1] - from[1])
  if ((dx === 1 && dy === 2) || (dx === 2 && dy === 1))
    return [from, dx === 2 ? [to[0], from[1]] : [from[0], to[1]], to]
  return [from, to]
}

/** Where the engine's arrows run, for as many of its moves as there are arrows. */
export function engineArrowPoints(
  moves: string,
  kind: GameKind,
  orientation: Side
): BoardPoint[][] {
  const flip = orientation === 'b'
  const point = (row: number, col: number): BoardPoint =>
    flip ? [7.5 - col, 7.5 - row] : [col + 0.5, row + 0.5]
  const chessPoint = (square: string): BoardPoint =>
    point(8 - Number(square[1]), square.charCodeAt(0) - 97)
  const list = moves.split(' ').filter(Boolean)
  const paths =
    kind === 'checkers'
      ? list.map((move) => pathOf(move).map((square) => point(...cellOf(square))))
      : // Promotions to different pieces are one arrow.
        [...new Set(list.map((move) => move.slice(0, 4)))].map((move) =>
          chessArrowPoints(chessPoint(move.slice(0, 2)), chessPoint(move.slice(2)))
        )
  return paths.filter((path) => path.length > 1).slice(0, ENGINE_ARROWS.length)
}

/**
 * Which of the arrows end on the way of this one, as a pawn's single step does on its double step.
 * This one leaves a gap around their heads, which would be lost in it otherwise.
 */
export function arrowsEndingOn(points: BoardPoint[], arrows: BoardPoint[][]): number[] {
  const distance = (a: BoardPoint, b: BoardPoint): number => Math.hypot(b[0] - a[0], b[1] - a[1])
  return arrows.flatMap((other, index) => {
    const target = other.at(-1)!
    const passed =
      distance(target, points.at(-1)!) > 0 &&
      points.some((point, i) => {
        const last = points[i - 1]
        return (
          i > 0 && distance(last, target) + distance(target, point) - distance(last, point) < 1e-6
        )
      })
    return passed ? index : []
  })
}

/** How far from the first square's centre an outlined arrow starts: just outside the piece. */
const START = 0.42
const TIP_INSET = 0.05
/** How long a head is for its width. */
const HEAD_LENGTH = 0.875
/** How much room there is around a head that lies on another arrow. */
const GAP = 0.05

function direction([ax, ay]: BoardPoint, [bx, by]: BoardPoint): BoardPoint {
  const length = Math.hypot(bx - ax, by - ay)
  return [(bx - ax) / length, (by - ay) / length]
}
const toward = ([x, y]: BoardPoint, [dx, dy]: BoardPoint, by: number): BoardPoint => [
  x + dx * by,
  y + dy * by
]

export const svgPath = (corners: BoardPoint[]): string =>
  `M${corners.map((corner) => corner.map((value) => value.toFixed(3)).join(' ')).join('L')}Z`

/** The three corners of an arrow's head: left, tip and right. */
export function arrowHead(
  points: BoardPoint[],
  { head }: { head: number }
): [BoardPoint, BoardPoint, BoardPoint] {
  const end = direction(points.at(-2)!, points.at(-1)!)
  const tip = toward(points.at(-1)!, end, -TIP_INSET)
  const base = toward(tip, end, -head * HEAD_LENGTH)
  const across: BoardPoint = [-end[1], end[0]]
  return [toward(base, across, head / 2), tip, toward(base, across, -head / 2)]
}

/** What another arrow leaves out around a head: a straight cut on every side of it. */
export function gapForHead(points: BoardPoint[], size: { head: number }): BoardPoint[] {
  const [left, tip, right] = arrowHead(points, size)
  const end = direction(points.at(-2)!, points.at(-1)!)
  const across = direction(right, left)
  const half = size.head / 2 + GAP
  const front = toward(tip, end, GAP)
  const back = toward(front, end, -size.head * HEAD_LENGTH - 2 * GAP)
  return [
    toward(front, across, half),
    toward(front, across, -half),
    toward(back, across, -half),
    toward(back, across, half)
  ]
}

/** The corners of an arrow as one shape. */
export function arrowOutline(
  points: BoardPoint[],
  size: { shaft: number; head: number }
): BoardPoint[] {
  const head = arrowHead(points, size)
  const base: BoardPoint = [(head[0][0] + head[2][0]) / 2, (head[0][1] + head[2][1]) / 2]
  const middle = [
    toward(points[0], direction(points[0], points[1]), START),
    ...points.slice(1, -1),
    base
  ]
  const left: BoardPoint[] = []
  const right: BoardPoint[] = []
  for (const [index, point] of middle.entries()) {
    const before = direction(middle[Math.max(0, index - 1)], middle[Math.max(1, index)])
    const after = direction(point, middle[index + 1] ?? head[1])
    // Where the edges of two legs meet, which is half a shaft beside the line itself.
    const meet = size.shaft / 2 / (1 + before[0] * after[0] + before[1] * after[1])
    const side: BoardPoint = [-(before[1] + after[1]), before[0] + after[0]]
    left.push(toward(point, side, meet))
    right.unshift(toward(point, side, -meet))
  }
  return [...left, ...head, ...right]
}
