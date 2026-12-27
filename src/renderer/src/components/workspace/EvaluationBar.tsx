import { useEffect, useRef, useState } from 'react'
import { compactEvaluation, formatEvaluation, isScore } from '@/lib/evaluation'
import { follow, whiteShare, type Motion } from '@/lib/live-eval'
import type { EngineLine, GameKind, Side } from '../../../../shared/types'

/**
 * `target`, followed smoothly (see `follow`). Shown at once when there was nothing to follow
 * before (null) or the system asks for reduced motion.
 */
function useFollowed(target: number | null): number | null {
  const [value, setValue] = useState(target)
  const motionRef = useRef<Motion | null>(target === null ? null : { value: target, velocity: 0 })
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    let last: number | undefined
    let frame = requestAnimationFrame(function step(now) {
      const from = motionRef.current
      const next =
        target === null || !from || reduced
          ? null
          : follow(from, target, last === undefined ? 1 / 60 : (now - last) / 1000)
      last = now
      const moving =
        next !== null &&
        target !== null &&
        (Math.abs(next.value - target) > 0.05 || Math.abs(next.velocity) > 0.5)
      motionRef.current = moving ? next : target === null ? null : { value: target, velocity: 0 }
      setValue(motionRef.current?.value ?? null)
      if (moving) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [target])
  return value
}

export function EvaluationBar({
  line,
  kind,
  orientation,
  finished
}: {
  line?: EngineLine
  kind: GameKind
  orientation: Side
  /** The game is over here: the bar shows the result rather than an evaluation. */
  finished?: { result: string; whiteScore: number }
}): React.JSX.Element {
  const share = finished ? finished.whiteScore * 100 : whiteShare(line, kind)
  const shown = Math.max(0, Math.min(100, useFollowed(share) ?? share))
  // A score counts along with the bar. A mate or a result has no number to count through.
  const score = line && !finished && isScore(line) ? line.cp : null
  const cp = useFollowed(score) ?? score
  const leads = finished
    ? finished.whiteScore >= 0.5
    : !line || (score === null ? line.cp : cp!) >= 0
  const leader: Side = leads ? 'w' : 'b'
  const text = finished ? finished.result : formatEvaluation(line, kind)
  const label = finished
    ? finished.whiteScore === 0.5
      ? '½'
      : finished.result
    : line
      ? compactEvaluation(line, score === null ? line.cp : cp!)
      : null
  return (
    <div
      className="ph-eval"
      aria-label={`Position evaluation ${text}`}
      title={finished ? `Result: ${text}` : `White evaluation: ${text}`}
    >
      {/* White's part grows from White's edge of the board. */}
      <div
        className="ph-eval-fill"
        style={{
          transform: `translateY(${(orientation === 'w' ? 100 - shown : shown - 100).toFixed(3)}%)`
        }}
      />
      {label ? (
        <span
          // A new kind of label, or one at the other end, fades in; a number just counts.
          key={leader + (score === null ? label : '')}
          className="ph-eval-label"
          data-side={leader}
          data-edge={leader === orientation ? 'bottom' : 'top'}
          aria-hidden="true"
        >
          {label}
        </span>
      ) : null}
    </div>
  )
}
