import type { ShownDrawing } from '../../../../shared/drawings'
import { BoardArrow } from './BoardArrow'
import { BEST_MOVE_ARROW, type BoardPoint } from './arrow-geometry'

/** The arrows over the pieces: the engine's best move and those that someone drew. */
export function BoardOverlay({
  bestMove,
  arrows,
  path
}: {
  /** The best move through the middle of each square, or nothing. */
  bestMove: BoardPoint[]
  arrows: ShownDrawing[]
  /** How an arrow runs from one square to another, in squares from the top left corner. */
  path: (from: string, to: string) => BoardPoint[]
}): React.JSX.Element {
  return (
    <svg viewBox="0 0 8 8" className="ph-board-overlay" aria-hidden="true">
      <BoardArrow
        points={bestMove}
        color={BEST_MOVE_ARROW.color}
        outline={BEST_MOVE_ARROW.outline}
        opacity={0.92}
      />
      {arrows.map(({ from, to, color, leaving }) => (
        <BoardArrow
          key={`${from}-${to}`}
          points={path(from, to)}
          color={color}
          opacity={leaving ? 0.3 : 0.85}
        />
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
