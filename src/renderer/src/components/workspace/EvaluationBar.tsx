import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { compactEvaluation, compactScore, formatEvaluation, isScore } from '@/lib/evaluation'
import { follow, whiteShare, type Motion } from '@/lib/live-eval'
import type { EngineLine, GameKind, Side } from '../../../../shared/types'

/**
 * Calls `show` with a value that follows `target` smoothly (see `follow`), frame by frame. Shows it
 * at once when there was nothing to follow before (null) or the system asks for reduced motion.
 */
function useFollowed(target: number | null, show: (value: number | null) => void): void {
  const motionRef = useRef<Motion | null>(target === null ? null : { value: target, velocity: 0 })
  useLayoutEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    if (motionRef.current) show(motionRef.current.value)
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
      show(motionRef.current?.value ?? null)
      if (moving) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [target, show])
}

/** Whether two scores read the same on the bar. */
const looksSame = (one: number, other: number): boolean =>
  one >= 0 === other >= 0 && compactScore(one) === compactScore(other)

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
  // The fill moves with every frame, so it does not go through React.
  const fillRef = useRef<HTMLDivElement>(null)
  const moveFill = useCallback(
    (value: number | null) => {
      const shown = Math.max(0, Math.min(100, value ?? 50))
      fillRef.current!.style.transform = `translateY(${(orientation === 'w' ? 100 - shown : shown - 100).toFixed(3)}%)`
    },
    [orientation]
  )
  useFollowed(share, moveFill)
  // A score counts along with the bar. A mate or a result has no number to count through.
  const score = line && !finished && isScore(line) ? line.cp : null
  const [counted, setCounted] = useState(score)
  const count = useCallback(
    (value: number | null) =>
      setCounted((last) =>
        last !== null && value !== null && looksSame(last, value) ? last : value
      ),
    []
  )
  useFollowed(score, count)
  const cp = counted ?? score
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
      <div className="ph-eval-fill" ref={fillRef} />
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
