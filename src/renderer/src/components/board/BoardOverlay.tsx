import type { ShownDrawing } from '../../../../shared/drawings'
import { BoardArrow } from './BoardArrow'
import type { BoardPoint } from './arrow-geometry'

/** The arrows that someone drew, over the pieces. The engine has its own, see EngineArrows. */
export function BoardOverlay({
  arrows,
  path
}: {
  arrows: ShownDrawing[]
  /** How an arrow runs from one square to another, in squares from the top left corner. */
  path: (from: string, to: string) => BoardPoint[]
}): React.JSX.Element {
  return (
    <svg viewBox="0 0 8 8" className="ph-board-overlay" aria-hidden="true">
      {arrows.map(({ from, to, color, leaving }) => (
        <BoardArrow key={`${from}-${to}`} points={path(from, to)} color={color} leaving={leaving} />
      ))}
    </svg>
  )
}

/** A square that someone marked, below its piece. */
export function SquareMark({ mark }: { mark: ShownDrawing }): React.JSX.Element {
  return (
    <span
      className="ph-square-mark"
      data-leaving={mark.leaving || undefined}
      style={{ background: mark.color }}
    />
  )
}
