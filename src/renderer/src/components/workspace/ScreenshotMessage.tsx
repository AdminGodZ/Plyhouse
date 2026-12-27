import { ArrowLeftRight, ArrowUpDown, SquarePen, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Screenshots } from '@/hooks/use-screenshot'
import type { ScreenshotPosition } from '../../../../shared/screenshot'

const NAMES = { w: 'White', b: 'Black' }
const list = new Intl.ListFormat('en')

function advice({ kind, unsure, mirrored, held }: ScreenshotPosition): string {
  const notes =
    (mirrored ? ' The picture is mirrored, so left and right are swapped here.' : '') +
    (held ? ' A piece was being moved and is missing here.' : '')
  if (!unsure.length) return notes
  if (unsure.length > 4)
    return `${notes} Check the pieces: ${unsure.length} squares were hard to read.`
  // Checkers squares are only numbers.
  const squares = kind !== 'checkers' ? '' : unsure.length > 1 ? 'squares ' : 'square '
  const were = unsure.length > 1 ? 'were' : 'was'
  return `${notes} Check ${squares}${list.format(unsure)}, which ${were} hard to read.`
}

/** What came of a pasted screenshot, with the things a picture can get wrong. */
export function ScreenshotMessage({
  screenshots: { notice, otherSide, switchSide, turnRound, correct, dismiss }
}: {
  screenshots: Screenshots
}): React.JSX.Element | null {
  if (!notice) return null
  if (notice.state !== 'opened')
    return (
      <div className="ph-update" role={notice.state === 'failed' ? 'alert' : 'status'}>
        <p>{notice.state === 'reading' ? 'Reading the screenshot…' : notice.message}</p>
        {notice.state === 'failed' && (
          <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={dismiss}>
            <X />
          </Button>
        )}
      </div>
    )
  const { position, turned } = notice
  const { sideKnown, bottom, otherWay } = position
  const asksSide = !sideKnown && !!otherSide
  const asksWay = !!otherWay && !turned
  const side = otherSide?.side === 'w' ? 'Black' : 'White'
  return (
    <div className="ph-update" role="status">
      <p>
        {asksSide || asksWay ? (
          <>
            <strong>
              {asksSide
                ? `Is it ${side}’s move${asksWay ? `, with ${NAMES[bottom]} at the bottom` : ''}?`
                : `Is ${NAMES[bottom]} at the bottom?`}
            </strong>{' '}
            The screenshot doesn’t show it.
          </>
        ) : (
          <strong>Position from your screenshot.</strong>
        )}
        {advice(position)}
      </p>
      <div className="ph-update-actions">
        {otherSide && (
          <Button size="sm" variant={asksSide ? 'default' : 'ghost'} onClick={switchSide}>
            <ArrowLeftRight /> {NAMES[otherSide.side]} to move
          </Button>
        )}
        {otherWay && (
          <Button size="sm" variant={asksWay ? 'default' : 'ghost'} onClick={turnRound}>
            <ArrowUpDown /> {NAMES[otherWay.bottom]} at the bottom
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={correct}>
          <SquarePen /> Correct the pieces
        </Button>
      </div>
      <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={dismiss}>
        <X />
      </Button>
    </div>
  )
}
