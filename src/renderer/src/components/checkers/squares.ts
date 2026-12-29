/** Row and column (from Black's side, top-left) of a square numbered 1–32. */
export function cellOf(square: number): [number, number] {
  const row = Math.floor((square - 1) / 4)
  const k = (square - 1) % 4
  return [row, row % 2 === 0 ? 2 * k + 1 : 2 * k]
}
export function squareAt(row: number, col: number): number | null {
  return (row + col) % 2 === 1 ? row * 4 + Math.floor(col / 2) + 1 : null
}
/** Every square that a move in Regicide's text (`11x18x25`) touches. */
export const pathOf = (move?: string): number[] =>
  move ? move.split(/[-x:]/).map(Number).filter(Number.isFinite) : []
