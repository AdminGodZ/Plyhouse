import { SquarePen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SegmentedThumb } from '@/components/ui/segmented'
import { segmentedProps } from '@/lib/segmented'
import type { OpenedScreenshot } from '@/hooks/use-screenshot'
import type { ScreenshotPosition } from '../../../../shared/screenshot'
import type { Side } from '../../../../shared/types'

const SIDES: [Side, string][] = [
  ['w', 'White'],
  ['b', 'Black']
]
const list = new Intl.ListFormat('en')

/** What the picture doesn't show, or shows badly. */
function doubts({ kind, unsure, mirrored, held }: ScreenshotPosition, unseen: string[]): string[] {
  // Checkers squares are only numbers.
  const squares = kind !== 'checkers' ? '' : unsure.length > 1 ? 'squares ' : 'square '
  return [
    unseen.length ? `The picture doesn’t show ${unseen.join(' or ')}.` : '',
    mirrored ? 'The picture is mirrored, so left and right are swapped here.' : '',
    held ? 'A piece was being moved and is missing here.' : '',
    unsure.length > 4
      ? `Check the pieces: ${unsure.length} squares were hard to read.`
      : unsure.length
        ? `Check ${squares}${list.format(unsure)}, which ${unsure.length > 1 ? 'were' : 'was'} hard to read.`
        : ''
  ].filter(Boolean)
}

function SideChoice({
  label,
  side,
  onChange
}: {
  label: string
  side: Side
  onChange: (side: Side) => void
}): React.JSX.Element {
  return (
    <div className="ph-screenshot-choice">
      <span>{label}</span>
      <div
        className="ph-segmented"
        role="group"
        aria-label={label}
        {...segmentedProps(2, side === 'w' ? 0 : 1, 'sm')}
      >
        <SegmentedThumb />
        {SIDES.map(([value, name]) => (
          <button
            key={value}
            type="button"
            aria-pressed={side === value}
            onClick={() => onChange(value)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  )
}

/** What a picture can get wrong, where the moves come later. The first move replaces it. */
export function ScreenshotCard({
  position,
  turn,
  turnKnown,
  bottomKnown,
  setTurn,
  setBottom,
  correct
}: OpenedScreenshot): React.JSX.Element {
  const unseen = [
    ...(setTurn && !turnKnown ? ['whose turn it is'] : []),
    ...(setBottom && !bottomKnown ? ['which side is at the bottom'] : [])
  ]
  return (
    <div className="ph-screenshot" role="group" aria-label="Your screenshot">
      {setTurn && <SideChoice label="To move" side={turn} onChange={setTurn} />}
      {setBottom && (
        <SideChoice label="At the bottom" side={position.bottom} onChange={setBottom} />
      )}
      <Button size="sm" variant="outline" onClick={correct}>
        <SquarePen /> Correct the pieces
      </Button>
      <p role="status">{doubts(position, unseen).join(' ')}</p>
    </div>
  )
}
