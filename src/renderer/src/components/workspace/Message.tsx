import { useEffect, useState } from 'react'
import { CircleAlert, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Problem } from '@/lib/problems'

/** Long enough to read the longest of the messages that go on their own. */
const PASSES_MS = 9000

/**
 * What went wrong, on a small card above the page, which stays as it is below. The same trouble
 * again doesn't move the card, only its icon.
 */
export function Message({
  problem,
  reading,
  onClose
}: {
  problem: Problem | null
  /** A screenshot takes longer than usual. */
  reading: boolean
  onClose: () => void
}): React.JSX.Element | null {
  const now: Problem | 'reading' | null = reading ? 'reading' : problem
  // The last message stays while it fades out.
  const [last, setLast] = useState<{ message: typeof now; times: number }>({
    message: null,
    times: 0
  })
  if (now && now !== last.message) setLast({ message: now, times: last.times + 1 })
  const [held, setHeld] = useState(false)
  const passing = !reading && !held && !!problem?.passing
  useEffect(() => {
    if (!passing) return
    const timer = setTimeout(onClose, PASSES_MS)
    return () => clearTimeout(timer)
  }, [passing, problem, onClose])

  const { message, times } = last
  if (!message) return null
  return (
    <div className="ph-message-place">
      <div
        className="ph-message"
        role={message === 'reading' ? 'status' : 'alert'}
        data-leaving={!now || undefined}
        inert={!now}
        onAnimationEnd={(event) => {
          if (!now && event.target === event.currentTarget) setLast({ message: null, times: 0 })
        }}
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
      >
        {message === 'reading' ? (
          <p className="ph-shimmer">Reading the screenshot…</p>
        ) : (
          <>
            <CircleAlert key={times} data-again={times > 1 || undefined} aria-hidden="true" />
            <p>
              <strong>{message.title}</strong>
              {message.text && <span>{message.text}</span>}
            </p>
            {message.action && (
              <Button size="sm" variant="outline" onClick={message.action.run}>
                {message.action.name}
              </Button>
            )}
            <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={() => onClose()}>
              <X />
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

/** What went wrong in a dialog, in a place that the dialog keeps for its words. */
export function ProblemNote({ problem }: { problem: Problem | string }): React.JSX.Element {
  const { title, text } = typeof problem === 'string' ? { title: '', text: problem } : problem
  return (
    <p className="ph-problem" role="alert">
      <CircleAlert aria-hidden="true" />
      <span>
        {title && <strong>{title}.</strong>} {text}
      </span>
    </p>
  )
}
