import { useId } from 'react'

/** Half a piece's width and depth as seen from the side, how thick it is, and the pile's floor. */
const RX = 40
const RY = 15.5
const THICK = 11
const FLOOR = 82
/** Nobody stacks pieces perfectly straight. */
const NUDGES = [0, 2.2, -1.6, 1.4, -1]

/** White pieces stacked on a table, seen slightly from above. A king lies on top, crown up. */
export function CheckersPile({
  count,
  king = false
}: {
  count: number
  king?: boolean
}): React.JSX.Element {
  const id = `ph-pile-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" x2="1">
          <stop offset="0" stopColor="#c8bca3" />
          <stop offset="0.3" stopColor="#ebe3d4" />
          <stop offset="0.62" stopColor="#d3c8b2" />
          <stop offset="1" stopColor="#a3977d" />
        </linearGradient>
      </defs>
      {NUDGES.slice(0, count).map((nudge, i) => {
        const top = FLOOR - (i + 1) * THICK
        const last = i === count - 1
        return (
          <g key={nudge} transform={`translate(${50 + nudge} ${top})`}>
            <path
              d={`M${-RX} 0V${THICK - 1.2}A${RX} ${RY} 0 0 0 ${RX} ${THICK - 1.2}V0Z`}
              fill={`url(#${id})`}
            />
            {/* The rounded edge where the side meets the face. */}
            <ellipse rx={RX} ry={RY} fill={last ? '#f4eee2' : '#857a62'} />
            {last ? (
              <>
                <ellipse rx={RX - 1.8} ry={RY - 1.3} cy="0.7" fill="#e9e1d1" />
                <ellipse
                  rx={RX * 0.7}
                  ry={RY * 0.7}
                  cy="0.4"
                  fill="#efe8da"
                  stroke="#cfc4ad"
                  strokeWidth="1.6"
                />
                {king ? (
                  <g transform="translate(0 1) scale(0.95 0.46)" fill="#7a6540">
                    <path d="M-18 9 L-21 -8 L-10 0 L0 -15 L10 0 L21 -8 L18 9 Z" />
                    <rect x="-18" y="11.5" width="36" height="4.5" rx="2" />
                  </g>
                ) : null}
              </>
            ) : null}
          </g>
        )
      })}
    </svg>
  )
}
