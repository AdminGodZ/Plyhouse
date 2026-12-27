import { ArrowRight, Check, Star, X } from 'lucide-react'
import { BookMoveIcon } from '@/components/chess/BookMoveIcon'
import { ExcellentMoveIcon } from '@/components/chess/ExcellentMoveIcon'
import type { Classification } from '../../../../shared/types'

const SYMBOLS: Record<Classification, React.ReactNode> = {
  brilliant: '!!',
  great: '!',
  best: <Star fill="currentColor" strokeWidth={0} />,
  excellent: <ExcellentMoveIcon className="" />,
  good: <Check strokeWidth={3} />,
  book: <BookMoveIcon className="" />,
  inaccuracy: '?!',
  mistake: '?',
  miss: <X strokeWidth={3} />,
  blunder: '??',
  forced: <ArrowRight strokeWidth={3} />
}

/** The mark of a grade. `badge` puts it on a round spot in the grade's color. */
export function QualityMark({
  quality,
  badge = false
}: {
  quality: Classification
  badge?: boolean
}): React.JSX.Element {
  return (
    <span className={badge ? 'ph-glyph ph-badge' : 'ph-glyph'} data-c={quality}>
      {SYMBOLS[quality]}
    </span>
  )
}
