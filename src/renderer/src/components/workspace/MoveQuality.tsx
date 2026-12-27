import { ArrowRight, BookOpen, Check, Star, X } from 'lucide-react'
import type { ComponentType, SVGProps } from 'react'
import type { Classification } from '../../../../shared/types'

/**
 * Every mark is drawn around the point 0, 0 of its picture, in the same picture as the round spot
 * behind it. As separate boxes, the two would be rounded to pixels separately and drift apart.
 */

/** Places an icon from a 24 × 24 grid. `x` and `y` are its middle, which few icons have at 12, 12. */
function Icon({
  shape: Shape,
  x = 12,
  y = 12,
  ...props
}: SVGProps<SVGSVGElement> & {
  shape: ComponentType<SVGProps<SVGSVGElement>>
  x?: number
  y?: number
}): React.JSX.Element {
  const size = 11.6
  return <Shape {...props} width={size} height={size} x={(-x * size) / 24} y={(-y * size) / 24} />
}

/** A filled thumbs-up: the hand and its cuff, separated by a gap so it reads at a small size. */
function ThumbsUp(props: SVGProps<SVGSVGElement>): React.JSX.Element {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="currentColor">
      <rect x="1.5" y="10" width="4.5" height="12" rx="1.2" />
      <path d="M8 10.6 11.7 2.7a2.7 2.7 0 0 1 4.9 2L15.7 9.6h5a2.2 2.2 0 0 1 2.1 2.8l-2.3 8A2.2 2.2 0 0 1 18.4 22H8Z" />
    </svg>
  )
}

/** Bold punctuation of the Geist font as outlines, so that it can be centered exactly. */
function Exclamation({ x = 0 }: { x?: number }): React.JSX.Element {
  return (
    <path
      transform={`translate(${x})`}
      fill="currentColor"
      d="M-.53 1.4Q-.58 1.03-.65.51Q-.71-.02-.76-.56Q-.81-1.11-.81-1.55V-3.9H.86V-1.55Q.86-1.11.81-.56Q.77-.02.71.51Q.65 1.03.59 1.4ZM-.89 3.9V2.22H.89V3.9Z"
    />
  )
}
function Question({ x = 0 }: { x?: number }): React.JSX.Element {
  return (
    <path
      transform={`translate(${x})`}
      fill="currentColor"
      d="M-.86 1.52Q-.86.64-.62.17Q-.37-.29.22-.59Q.62-.79.82-.95Q1.02-1.11 1.09-1.28Q1.16-1.46 1.16-1.71Q1.16-2.11.89-2.37Q.62-2.63.12-2.63Q-.44-2.63-.75-2.33Q-1.06-2.03-1.13-1.43L-2.84-1.51Q-2.78-2.23-2.42-2.79Q-2.06-3.35-1.42-3.67Q-.78-3.99.12-3.99Q1.01-3.99 1.62-3.69Q2.22-3.39 2.53-2.88Q2.84-2.36 2.84-1.71Q2.84-1.23 2.71-.9Q2.57-.57 2.28-.31Q1.98-.05 1.49.24Q1.09.47.93.73Q.77 1 .77 1.52ZM-.96 3.99V2.3H.83V3.99Z"
    />
  )
}

const MARKS: Record<Classification, React.ReactNode> = {
  brilliant: (
    <>
      <Exclamation x={-1.3} />
      <Exclamation x={1.3} />
    </>
  ),
  great: <Exclamation />,
  best: <Icon shape={Star} y={12.3} fill="currentColor" strokeWidth={0} />,
  excellent: <Icon shape={ThumbsUp} x={12.2} y={12.4} />,
  good: <Icon shape={Check} y={11.5} strokeWidth={3} />,
  book: <Icon shape={BookOpen} />,
  inaccuracy: (
    <>
      <Question x={-1.13} />
      <Exclamation x={3.09} />
    </>
  ),
  mistake: <Question />,
  miss: <Icon shape={X} strokeWidth={3} />,
  blunder: (
    <>
      <Question x={-3.03} />
      <Question x={3.03} />
    </>
  ),
  forced: <Icon shape={ArrowRight} strokeWidth={3} />
}

/** The mark of a grade. `badge` puts it on a round spot in the grade's color. */
export function QualityMark({
  quality,
  badge = false
}: {
  quality: Classification
  badge?: boolean
}): React.JSX.Element {
  if (badge) return <Spot quality={quality}>{MARKS[quality]}</Spot>
  return (
    <svg className="ph-glyph" viewBox="-7.5 -6.67 15 13.34" aria-hidden="true">
      {MARKS[quality]}
    </svg>
  )
}

/** An icon on a gray spot, for a position without a grade. */
export function IconSpot({
  shape
}: {
  shape: ComponentType<SVGProps<SVGSVGElement>>
}): React.JSX.Element {
  return (
    <Spot>
      <Icon shape={shape} />
    </Spot>
  )
}

function Spot({
  quality,
  children
}: {
  quality?: Classification
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <svg className="ph-badge" viewBox="-10 -10 20 20" data-c={quality} aria-hidden="true">
      <circle r="10" />
      {children}
    </svg>
  )
}
