export type Color = 'w' | 'b'
export type PieceType = 'k' | 'q' | 'r' | 'b' | 'n' | 'p'
export type Point = readonly [x: number, y: number]
/** A line to a point, or a curve with its two control points before it. */
type Step = Point | readonly [number, number, number, number, number, number]

/** Draws one piece into a square of 100 × 100. */
export type Draw = (type: PieceType, color: Color) => string
export interface PieceSet {
  viewBox: string
  draw: Draw
}

const MIDDLE = 50
const n = (value: number): number => +value.toFixed(2)

/** A symmetric outline from the top to the bottom of its right half. x counts from the middle. */
export function turned(start: Point, ...steps: Step[]): string {
  const right = (x: number, y: number): string => `${n(MIDDLE + x)} ${n(y)}`
  const left = (x: number, y: number): string => right(-x, y)
  const ends: Point[] = [start, ...steps.map((s): Point => [s.at(-2)!, s.at(-1)!])]
  let d = `M${right(...start)}`
  for (const s of steps)
    d +=
      s.length === 2
        ? `L${right(...s)}`
        : `C${right(s[0], s[1])} ${right(s[2], s[3])} ${right(s[4], s[5])}`
  d += `L${left(...ends.at(-1)!)}`
  for (const [i, s] of [...steps.entries()].reverse())
    d +=
      s.length === 2
        ? `L${left(...ends[i])}`
        : `C${left(s[2], s[3])} ${left(s[0], s[1])} ${left(...ends[i])}`
  return `${d}Z`
}

/** A bar with round corners, as wide to both sides of the middle. */
export function bar(half: number, top: number, bottom: number, radius: number): string {
  const [left, right] = [MIDDLE - half, MIDDLE + half]
  const to = (x: number, y: number): string => `A${radius} ${radius} 0 0 1 ${n(x)} ${n(y)}`
  return (
    `M${n(left + radius)} ${top}H${n(right - radius)}${to(right, top + radius)}` +
    `V${n(bottom - radius)}${to(right - radius, bottom)}H${n(left + radius)}` +
    `${to(left, bottom - radius)}V${n(top + radius)}${to(left + radius, top)}Z`
  )
}

export const ball = (x: number, y: number, r: number): string =>
  `M${n(x - r)} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`

export const polygon = (points: readonly Point[]): string =>
  `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`
