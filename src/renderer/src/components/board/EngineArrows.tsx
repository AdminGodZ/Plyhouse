import { memo, useId } from 'react'
import type { GameKind, Side } from '../../../../shared/types'
import {
  ENGINE_ARROWS,
  arrowOutline,
  arrowsEndingOn,
  engineArrowPoints,
  gapForHead,
  svgPath
} from './arrow-geometry'

/**
 * The moves the engine suggests, one arrow for each of its lines. They lie beside the board instead
 * of inside it, so that a new move from the engine does not draw all the squares again.
 */
export const EngineArrows = memo(function EngineArrows({
  moves,
  kind,
  orientation
}: {
  /** The moves, best first, separated by spaces. */
  moves: string
  kind: GameKind
  orientation: Side
}): React.JSX.Element | null {
  const id = useId()
  if (!moves) return null
  const paths = engineArrowPoints(moves, kind, orientation)
  return (
    <svg viewBox="0 0 8 8" className="ph-board-overlay" aria-hidden="true">
      {paths.map((points, line) => {
        const ending = arrowsEndingOn(points, paths)
        const gaps = ending.length ? `${id}${line}` : undefined
        return (
          <g key={points.join(' ')}>
            {gaps ? (
              <mask id={gaps} maskUnits="userSpaceOnUse" x="0" y="0" width="8" height="8">
                <rect width="8" height="8" fill="#fff" />
                {ending.map((other) => (
                  <path key={other} d={svgPath(gapForHead(paths[other], ENGINE_ARROWS[other]))} />
                ))}
              </mask>
            ) : null}
            <path
              d={svgPath(arrowOutline(points, ENGINE_ARROWS[line]))}
              fill="var(--engine-arrow)"
              fillOpacity={ENGINE_ARROWS[line].opacity}
              mask={gaps && `url(#${gaps})`}
            />
          </g>
        )
      })}
    </svg>
  )
})
