/** Board coordinates in squares: [column + 0.5, row + 0.5] is a square's centre. */
export type BoardPoint = [number, number]

/** The engine's best move: near-white with a soft dark edge, readable on any square. */
export const BEST_MOVE_ARROW = { color: '#f6f6f4', outline: 'rgb(0 0 0 / 0.45)' }

/** A knight's move as an L: the long leg first, then the short one. Other moves go straight. */
export function chessArrowPoints(from: BoardPoint, to: BoardPoint): BoardPoint[] {
  const dx = Math.abs(to[0] - from[0])
  const dy = Math.abs(to[1] - from[1])
  if ((dx === 1 && dy === 2) || (dx === 2 && dy === 1))
    return [from, dx === 2 ? [to[0], from[1]] : [from[0], to[1]], to]
  return [from, to]
}
