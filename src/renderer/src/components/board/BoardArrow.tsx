import type { BoardPoint } from './arrow-geometry'

/** How far from the first square's centre the shaft starts: just outside the piece. */
const START = 0.42
const TIP_INSET = 0.1
const HEAD_LENGTH = 0.34
const HEAD_HALF_WIDTH = 0.19
const SHAFT = 0.15

/**
 * An arrow through square centres for any board drawn in square units. It starts at the edge of
 * the moving piece instead of its middle, bends through intermediate squares (a multi-jump, or the
 * corner of a knight's move), and ends in one solid head. Drawn as one group so the shaft and head
 * share their opacity instead of darkening where they overlap.
 */
export function BoardArrow({
  points,
  color,
  opacity = 0.85,
  outline,
  leaving
}: {
  points: BoardPoint[]
  color: string
  opacity?: number
  /** A thin edge around the arrow, so a light arrow stays visible on light squares. */
  outline?: string
  /** It has just gone, and fades. */
  leaving?: boolean
}): React.JSX.Element | null {
  if (points.length < 2) return null
  const [sx, sy] = points[0]
  const [nx, ny] = points[1]
  const first = Math.hypot(nx - sx, ny - sy)
  const [ex, ey] = points[points.length - 1]
  const [px, py] = points[points.length - 2]
  const last = Math.hypot(ex - px, ey - py)
  if (!first || !last) return null
  const start: BoardPoint = [sx + ((nx - sx) / first) * START, sy + ((ny - sy) / first) * START]
  const ux = (ex - px) / last
  const uy = (ey - py) / last
  const tip: BoardPoint = [ex - ux * TIP_INSET, ey - uy * TIP_INSET]
  const base: BoardPoint = [tip[0] - ux * HEAD_LENGTH, tip[1] - uy * HEAD_LENGTH]
  const shaft = [start, ...points.slice(1, -1), base].map((point) => point.join(',')).join(' ')
  const head = [
    tip,
    [base[0] - uy * HEAD_HALF_WIDTH, base[1] + ux * HEAD_HALF_WIDTH],
    [base[0] + uy * HEAD_HALF_WIDTH, base[1] - ux * HEAD_HALF_WIDTH]
  ]
    .map((point) => point.join(','))
    .join(' ')
  return (
    <g opacity={opacity} data-leaving={leaving || undefined}>
      {outline ? (
        <>
          <polyline
            points={shaft}
            fill="none"
            stroke={outline}
            strokeWidth={SHAFT + 0.05}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polygon
            points={head}
            fill={outline}
            stroke={outline}
            strokeWidth={0.05}
            strokeLinejoin="round"
          />
        </>
      ) : null}
      <polyline
        points={shaft}
        fill="none"
        stroke={color}
        strokeWidth={SHAFT}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <polygon points={head} fill={color} />
    </g>
  )
}
