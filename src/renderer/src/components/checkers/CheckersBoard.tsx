import { memo, useMemo, useState } from 'react'
import { GAMES, type PlayableMove } from '../../../../shared/games'
import { parseFen, pieceAt } from '../../../../shared/games/checkers'
import { CheckersPieceArt } from './CheckersPieceArt'
import type { Arrow, Classification, Side } from '../../../../shared/types'
import { boardImage, useBoardAppearance } from '@/components/chess/piece-theme'
import { BoardOverlay, SquareMark } from '@/components/board/BoardOverlay'
import { MoveBadge } from '@/components/board/MoveBadge'
import type { BoardPoint } from '@/components/board/arrow-geometry'
import { useBoardDrawing } from '@/hooks/use-board-drawing'

export interface CheckersBoardProps {
  fen: string
  /** The position before the last move, to show what it captured. */
  previousFen?: string
  /** The last move in Regicide's text (`11x18x25`). */
  lastMove?: string
  /** The engine's best move, drawn through every landing square. */
  bestMove?: string
  /** What someone drew: arrows, and marks as arrows from a square to itself. */
  arrows?: Arrow[]
  /** The review's grade of the last move. */
  classification?: Classification
  /** 'w' shows White at the bottom (the standard diagram, Black on 1–12 at the top). */
  orientation: Side
  disabled?: boolean
  showNumbers?: boolean
  onMove: (id: string) => void
  /** Left out, nothing can be drawn. */
  onArrowsChange?: (arrows: Arrow[]) => void
}

const SQUARES = Array.from({ length: 32 }, (_, i) => String(i + 1))
const NO_ARROWS: Arrow[] = []

/** Row and column (from Black's side, top-left) of a square numbered 1–32. */
function cellOf(square: number): [number, number] {
  const row = Math.floor((square - 1) / 4)
  const k = (square - 1) % 4
  return [row, row % 2 === 0 ? 2 * k + 1 : 2 * k]
}
function squareAt(row: number, col: number): number | null {
  return (row + col) % 2 === 1 ? row * 4 + Math.floor(col / 2) + 1 : null
}
const pathOf = (move?: string): number[] =>
  move ? move.split(/[-x:]/).map(Number).filter(Number.isFinite) : []

export const CheckersBoard = memo(function CheckersBoard(
  props: CheckersBoardProps
): React.JSX.Element {
  const {
    fen,
    previousFen,
    lastMove,
    bestMove,
    arrows = NO_ARROWS,
    classification,
    orientation,
    disabled,
    onMove,
    onArrowsChange
  } = props
  const { boardStyle, appColor } = useBoardAppearance()
  const position = useMemo(() => parseFen(fen), [fen])
  const previous = useMemo(() => (previousFen ? parseFen(previousFen) : null), [previousFen])
  const legal = useMemo(() => GAMES.checkers.legalMoves(fen), [fen])
  const [selection, setSelection] = useState<{ fen: string; from: string; steps: string[] } | null>(
    null
  )
  const [hint, setHint] = useState<{ fen: string; text: string } | null>(null)
  const active = selection?.fen === fen ? selection : null
  const shownHint = hint?.fen === fen ? hint.text : null

  // Moves still possible from the selected piece after the landing squares chosen so far.
  const candidates = active
    ? legal.filter(
        (move) =>
          move.from === active.from && active.steps.every((step, i) => move.path[i] === step)
      )
    : []
  // Mark where each move ends. Only when two routes end on the same square does the board
  // ask for the landing squares one at a time.
  const routes = new Map<string, PlayableMove[]>()
  for (const move of candidates) routes.set(move.to, [...(routes.get(move.to) ?? []), move])
  const finals = new Map<string, PlayableMove>()
  const nextSteps = new Set<string>()
  for (const [to, moves] of routes)
    if (moves.length === 1) finals.set(to, moves[0])
    else for (const move of moves) nextSteps.add(move.path[active!.steps.length])
  const movable = new Set(legal.map((move) => move.from))
  const flip = orientation === 'b'
  const turnColor = position.turn

  const choose = (square: string): void => {
    if (disabled) return
    const final = finals.get(square)
    if (active && final) {
      setSelection(null)
      onMove(final.id)
      return
    }
    if (active && nextSteps.has(square)) {
      const steps = [...active.steps, square]
      const done = candidates.filter(
        (move) => move.path.length === steps.length && move.to === square
      )
      if (done.length === 1) {
        setSelection(null)
        onMove(done[0].id)
        return
      }
      setSelection({ ...active, steps })
      return
    }
    const piece = pieceAt(position, Number(square))
    if (piece && piece.color === turnColor) {
      if (movable.has(square)) {
        setHint(null)
        setSelection(active?.from === square ? null : { fen, from: square, steps: [] })
      } else if (legal.length) {
        setSelection(null)
        setHint({
          fen,
          text: legal.some((move: PlayableMove) => move.captures.length)
            ? 'A capture is required. Highlighted pieces can take.'
            : 'That piece is blocked. Highlighted pieces can move.'
        })
      }
      return
    }
    setSelection(null)
  }

  const lastPath = pathOf(lastMove)
  const captured = new Set<number>()
  for (let i = 0; i + 1 < lastPath.length; i++) {
    const [r1, c1] = cellOf(lastPath[i])
    const [r2, c2] = cellOf(lastPath[i + 1])
    if (Math.abs(r1 - r2) === 2) {
      const middle = squareAt((r1 + r2) / 2, (c1 + c2) / 2)
      if (middle) captured.add(middle)
    }
  }
  const pos = (square: number): { col: number; row: number } => {
    const [row, col] = cellOf(square)
    return flip ? { col: 7 - col, row: 7 - row } : { col, row }
  }
  const point = (square: number): BoardPoint => {
    const { col, row } = pos(square)
    return [col + 0.5, row + 0.5]
  }
  const landed = lastPath.at(-1)
  const isMovable = (id: string): boolean => !disabled && movable.has(id)
  const isTarget = (id: string): boolean => finals.has(id) || nextSteps.has(id)
  const drawing = useBoardDrawing({
    fen,
    drawings: arrows,
    onChange: onArrowsChange,
    squares: SQUARES,
    pos: (id) => pos(Number(id)),
    isForMove: (id) => isMovable(id) || isTarget(id)
  })

  const cells: React.JSX.Element[] = []
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++) {
      const row = flip ? 7 - r : r
      const col = flip ? 7 - c : c
      const square = squareAt(row, col)
      if (!square) {
        cells.push(<span key={`${r}-${c}`} />)
        continue
      }
      const id = String(square)
      const piece = pieceAt(position, square)
      const onPath = lastPath.includes(square)
      const ends = square === lastPath[0] || square === lastPath.at(-1)
      const ghost = !piece && captured.has(square) ? previous && pieceAt(previous, square) : null
      const target = isTarget(id)
      const selected = !!active && (active.from === id || active.steps.includes(id))
      const mark = selected ? undefined : drawing.marks.get(id)
      cells.push(
        <button
          key={id}
          type="button"
          data-square={id}
          className="ph-ck-square"
          data-last={mark && !mark.leaving ? undefined : ends ? 'end' : onPath ? 'path' : undefined}
          data-selected={selected || undefined}
          data-hint={shownHint && movable.has(id) ? true : undefined}
          aria-label={`Square ${id}${piece ? `, ${piece.color} ${piece.king ? 'king' : 'man'}` : ''}${target ? ', move here' : ''}`}
          style={{ cursor: isMovable(id) || (!disabled && target) ? 'pointer' : 'default' }}
          onClick={() => choose(id)}
          draggable={isMovable(id)}
          onDragStart={(event) => {
            if (!isMovable(id) || drawing.isDrawing()) return event.preventDefault()
            setHint(null)
            setSelection({ fen, from: id, steps: [] })
            event.dataTransfer.setData('text/plain', id)
            event.dataTransfer.effectAllowed = 'move'
            const disc = event.currentTarget.querySelector('.ph-ck-piece')
            if (disc) {
              const box = disc.getBoundingClientRect()
              event.dataTransfer.setDragImage(disc, box.width / 2, box.height / 2)
            }
          }}
          onDragOver={(event) => {
            if (active) event.preventDefault()
          }}
          onDrop={(event) => {
            event.preventDefault()
            if (active && active.from !== id) choose(id)
          }}
        >
          {mark ? <SquareMark mark={mark} /> : null}
          {props.showNumbers !== false ? <span className="ph-ck-number">{id}</span> : null}
          {piece ? <CheckersPieceArt piece={piece} className="ph-ck-piece" /> : null}
          {ghost ? <span className="ph-ck-ghost" title={`Captured on ${id}`} /> : null}
          {target ? <span className={piece ? 'ph-ck-ring' : 'ph-ck-dot'} /> : null}
        </button>
      )
    }

  return (
    <div className="ph-ck-board" {...drawing.handlers}>
      <div
        role="group"
        aria-label="Checkers board"
        className="ph-ck-grid"
        style={{ backgroundImage: `url("${boardImage(boardStyle.id, appColor)}")` }}
      >
        {cells}
      </div>
      <BoardOverlay
        bestMove={pathOf(bestMove).map(point)}
        arrows={drawing.arrows}
        path={(from, to) => [point(Number(from)), point(Number(to))]}
      />
      {classification && landed ? <MoveBadge quality={classification} {...pos(landed)} /> : null}
      {shownHint ? (
        <p role="status" className="ph-ck-hint">
          {shownHint}
        </p>
      ) : null}
    </div>
  )
})
