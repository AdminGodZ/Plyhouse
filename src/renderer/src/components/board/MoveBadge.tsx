import { QualityMark } from '@/components/workspace/MoveQuality'
import type { Classification } from '../../../../shared/types'

/** The review's grade of the last move, on the corner of the square where it ended. */
export function MoveBadge({
  quality,
  col,
  row
}: {
  quality: Classification
  /** Counted from the top left of the board as it is shown. */
  col: number
  row: number
}): React.JSX.Element {
  return (
    <span
      className="ph-board-badge"
      style={{
        left: `${Math.min(col + 0.86, 7.78) * 12.5}%`,
        top: `${Math.max(row + 0.14, 0.22) * 12.5}%`
      }}
      aria-hidden="true"
    >
      <QualityMark quality={quality} badge />
    </span>
  )
}
