import { ArrowLeftRight, SquarePen, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Screenshots } from '@/hooks/use-screenshot'

const NAMES = { w: 'White', b: 'Black' }
const list = new Intl.ListFormat('en')

function advice(unsure: string[]): string {
  if (!unsure.length) return ''
  if (unsure.length > 4) return ` Check the pieces: ${unsure.length} squares were hard to read.`
  return ` Check ${list.format(unsure)}, which ${unsure.length > 1 ? 'were' : 'was'} hard to read.`
}

/** What came of a pasted screenshot, with the two things a picture can get wrong. */
export function ScreenshotMessage({
  screenshots: { notice, otherSide, setFen, correct, dismiss }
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
  const side = otherSide?.side === 'w' ? 'Black' : 'White'
  return (
    <div className="ph-update" role="status">
      <p>
        {notice.sideKnown || !otherSide ? (
          <strong>Position from your screenshot.</strong>
        ) : (
          <>
            <strong>Is it {side}’s move?</strong> The screenshot doesn’t show it.
          </>
        )}
        {advice(notice.unsure)}
      </p>
      <div className="ph-update-actions">
        {otherSide && (
          <Button
            size="sm"
            variant={notice.sideKnown ? 'ghost' : 'default'}
            onClick={() => setFen(otherSide.fen)}
          >
            <ArrowLeftRight /> {NAMES[otherSide.side]} to move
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
