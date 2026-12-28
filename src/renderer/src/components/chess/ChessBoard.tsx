import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Chess, type Square } from 'chess.js'
import type { Side, Arrow, Classification } from '../../../../shared/types'
import { BoardOverlay, SquareMark } from '@/components/board/BoardOverlay'
import { MoveBadge } from '@/components/board/MoveBadge'
import { chessArrowPoints, type BoardPoint } from '@/components/board/arrow-geometry'
import { useBoardDrawing } from '@/hooks/use-board-drawing'
import { slideId } from '@/lib/board-slide'
import { X } from 'lucide-react'

export interface ChessBoardProps {
  fen: string
  orientation: Side
  lastMove?: string
  /** What someone drew: arrows, and marks as arrows from a square to itself. */
  arrows?: Arrow[]
  bestMove?: string
  classification?: Classification
  disabled?: boolean
  onMove: (from: string, to: string, promotion?: string) => void
  /** Left out, nothing can be drawn. */
  onArrowsChange?: (arrows: Arrow[]) => void
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
import { boardImage, pieceImage, useBoardAppearance } from './piece-theme'
const SQUARES = FILES.flatMap((file) => [1, 2, 3, 4, 5, 6, 7, 8].map((rank) => `${file}${rank}`))
const NO_ARROWS: Arrow[] = []
const NAMES: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king'
}

type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
type PieceMap = Record<string, { type: PieceType; color: Side }>

const SLIDE_MS = 200
const MAX_SLIDES = 4

function squarePos(sq: string, orientation: Side): { col: number; row: number } {
  const f = FILES.indexOf(sq[0])
  const r = Number(sq[1])
  return { col: orientation === 'w' ? f : 7 - f, row: orientation === 'w' ? 8 - r : r - 1 }
}

/** Pairs each piece that appeared on a square with the nearest identical piece that left one. */
function pieceSlides(prev: PieceMap, next: PieceMap): { from: string; to: string }[] {
  const same = (a?: PieceMap[string], b?: PieceMap[string]): boolean =>
    !!a && !!b && a.type === b.type && a.color === b.color
  const left = Object.keys(prev).filter((sq) => !same(prev[sq], next[sq]))
  const slides: { from: string; to: string }[] = []
  for (const to of Object.keys(next)) {
    if (same(prev[to], next[to])) continue
    let best = -1
    let bestDist = Infinity
    left.forEach((from, i) => {
      if (!same(prev[from], next[to])) return
      const a = squarePos(from, 'w')
      const b = squarePos(to, 'w')
      const dist = Math.hypot(a.col - b.col, a.row - b.row)
      if (dist < bestDist) [best, bestDist] = [i, dist]
    })
    if (best >= 0) slides.push({ from: left.splice(best, 1)[0], to })
  }
  return slides
}

function PieceImage({
  type,
  color,
  size = '100%'
}: {
  type: PieceType
  color: Side
  size?: string
}): React.JSX.Element {
  const { pieceStyle } = useBoardAppearance()
  return (
    <img
      src={pieceImage(pieceStyle, color, type)}
      alt=""
      aria-hidden="true"
      draggable={false}
      data-chess-piece
      data-piece-style={pieceStyle}
      style={{
        width: size,
        height: size,
        display: 'block',
        objectFit: 'contain',
        pointerEvents: 'none',
        // A layer of its own: while dragged, the piece would otherwise take a copy of its square's
        // highlight and of the arrows above it along.
        isolation: 'isolate'
      }}
    />
  )
}

/**
 * The pieces a pawn can become, in a column from the square it reaches towards the middle of the
 * board. It counts as a dialog: until it closes, the keys for the moves of the game rest.
 */
function Promotion({
  color,
  col,
  row,
  onPick,
  onCancel
}: {
  color: Side
  col: number
  row: number
  onPick: (type: PieceType) => void
  onCancel: () => void
}): React.JSX.Element {
  // Folds up again before it goes. A picked piece is already on the board and needs no goodbye.
  const [leaving, setLeaving] = useState(false)
  const cancel = (): void => setLeaving(true)
  return (
    <div
      className="ph-promotion"
      data-leaving={leaving || undefined}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) cancel()
      }}
      onAnimationEnd={(event) => {
        if (leaving && event.target === event.currentTarget) onCancel()
      }}
    >
      <div
        role="dialog"
        aria-label="Promote to"
        data-from={row === 0 ? 'top' : 'bottom'}
        style={{ left: `${col * 12.5}%` }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) cancel()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') cancel()
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          const down = (event.key === 'ArrowDown') === (row === 0)
          const from = document.activeElement
          const to = down ? from?.nextElementSibling : from?.previousElementSibling
          if (to instanceof HTMLElement) to.focus()
        }}
      >
        {(['q', 'n', 'r', 'b'] as const).map((type) => (
          <button
            key={type}
            type="button"
            autoFocus={type === 'q'}
            aria-label={`Promote to ${NAMES[type]}`}
            onClick={() => onPick(type)}
          >
            <PieceImage type={type} color={color} />
          </button>
        ))}
        <button type="button" aria-label="Cancel" onClick={cancel}>
          <X />
        </button>
      </div>
    </div>
  )
}

export const ChessBoard = memo(function ChessBoard(props: ChessBoardProps): React.JSX.Element {
  const { boardStyle, appColor } = useBoardAppearance()
  const {
    fen,
    orientation,
    lastMove,
    arrows = NO_ARROWS,
    bestMove,
    classification,
    disabled,
    onMove,
    onArrowsChange
  } = props
  const chess = useMemo(() => {
    try {
      return new Chess(fen)
    } catch {
      return new Chess()
    }
  }, [fen])
  const [selection, setSelection] = useState<{ fen: string; value: string | null }>({
    fen,
    value: null
  })
  const selected = selection.fen === fen ? selection.value : null
  const setSelected = (value: string | null): void => setSelection({ fen, value })
  const [promotion, setPromotion] = useState<{
    fen: string
    value: { from: string; to: string } | null
  }>({ fen, value: null })
  const pending = promotion.fen === fen ? promotion.value : null
  const setPending = (value: { from: string; to: string } | null): void =>
    setPromotion({ fen, value })
  const draggingRef = useRef(false)
  const suppressClickRef = useRef(false)

  const turn = chess.turn() as Side
  const pieces = useMemo(() => {
    const map: PieceMap = {}
    chess.board().forEach((row) =>
      row.forEach((p) => {
        if (p) map[p.square] = { type: p.type as PieceType, color: p.color as Side }
      })
    )
    return map
  }, [chess])

  const legal = useMemo(() => {
    if (!selected) return [] as { to: string; promotion?: string }[]
    try {
      return chess.moves({ square: selected as Square, verbose: true }) as {
        to: string
        promotion?: string
      }[]
    } catch {
      return []
    }
  }, [chess, selected])
  const targets = useMemo(() => new Set(legal.map((m) => m.to)), [legal])

  const checkSquare = useMemo(() => {
    if (!chess.inCheck()) return null
    return (
      Object.keys(pieces).find((sq) => pieces[sq].type === 'k' && pieces[sq].color === turn) ?? null
    )
  }, [chess, pieces, turn])

  const lmFrom = lastMove?.slice(0, 2)
  const lmTo = lastMove?.slice(2, 4)

  const files = orientation === 'w' ? FILES : [...FILES].reverse()
  const ranks = orientation === 'w' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8]

  const pos = (sq: string): { col: number; row: number } => squarePos(sq, orientation)

  // Slide moved pieces from their old square instead of jumping. Runs before paint so the
  // piece never flashes at its destination; drag-and-drop moves are already in place.
  const boardRef = useRef<HTMLDivElement>(null)
  const previousRef = useRef<{ pieces: PieceMap; orientation: Side } | null>(null)
  const skipSlideRef = useRef(false)
  useLayoutEffect(() => {
    const prev = previousRef.current
    previousRef.current = { pieces, orientation }
    const skip = skipSlideRef.current
    skipSlideRef.current = false
    if (!prev || skip || prev.orientation !== orientation) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const slides = pieceSlides(prev.pieces, pieces)
    if (slides.length > MAX_SLIDES) return
    for (const { from, to } of slides) {
      const el = boardRef.current?.querySelector<HTMLElement>(
        `[data-square="${to}"] [data-piece-slot]`
      )
      if (!el) continue
      const a = squarePos(from, orientation)
      const b = squarePos(to, orientation)
      el.style.zIndex = '2'
      const anim = el.animate(
        [
          { transform: `translate(${(a.col - b.col) * 100}%, ${(a.row - b.row) * 100}%)` },
          { transform: 'translate(0, 0)' }
        ],
        { id: slideId(to), duration: SLIDE_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
      )
      const reset = (): void => {
        el.style.zIndex = ''
      }
      anim.onfinish = reset
      anim.oncancel = reset
    }
  }, [pieces, orientation])

  const tryMove = (from: string, to: string): boolean => {
    if (disabled || from === to) return false
    let moves: { to: string; promotion?: string }[] = []
    try {
      moves = chess.moves({ square: from as Square, verbose: true }) as typeof moves
    } catch {
      return false
    }
    const matches = moves.filter((m) => m.to === to)
    if (!matches.length) return false
    setSelected(null)
    if (matches.some((m) => m.promotion)) setPending({ from, to })
    else onMove(from, to)
    return true
  }

  const handleClick = (sq: string): void => {
    if (suppressClickRef.current) return
    if (disabled) {
      setSelected(null)
      return
    }
    if (selected && targets.has(sq)) {
      tryMove(selected, sq)
      return
    }
    const p = pieces[sq]
    if (p && p.color === turn) setSelected(selected === sq ? null : sq)
    else setSelected(null)
  }

  const center = (sq: string): BoardPoint => {
    const { col, row } = pos(sq)
    return [col + 0.5, row + 0.5]
  }
  const path = (from: string, to: string): BoardPoint[] =>
    chessArrowPoints(center(from), center(to))
  const isMovable = (sq: string): boolean => !disabled && pieces[sq]?.color === turn
  const drawing = useBoardDrawing({
    fen,
    drawings: arrows,
    onChange: pending ? undefined : onArrowsChange,
    squares: SQUARES,
    pos,
    isForMove: (sq) => isMovable(sq) || targets.has(sq)
  })

  return (
    <div
      className="relative select-none"
      style={{
        width: '100%',
        aspectRatio: '1',
        borderRadius: 'var(--r-sm)',
        overflow: 'hidden',
        boxShadow: '0 0 0 1px var(--border)'
      }}
      {...drawing.handlers}
    >
      <div
        ref={boardRef}
        role="group"
        aria-label="Chess board"
        data-board-style={boardStyle.id}
        style={{
          backgroundImage: `url("${boardImage(boardStyle.id, appColor)}")`,
          backgroundSize: '100% 100%',
          display: 'grid',
          gridTemplateColumns: 'repeat(8, 1fr)',
          gridTemplateRows: 'repeat(8, 1fr)',
          width: '100%',
          height: '100%'
        }}
      >
        {ranks.map((rank, ri) =>
          files.map((file, fi) => {
            const sq = `${file}${rank}`
            const isLight = (FILES.indexOf(file) + rank) % 2 === 0
            const p = pieces[sq]
            const movable = isMovable(sq)
            const mark = sq === selected ? undefined : drawing.marks.get(sq)
            let overlay: string | undefined
            if (sq === selected) overlay = 'var(--square-selected)'
            else if (mark && !mark.leaving) overlay = undefined
            else if (sq === lmFrom || sq === lmTo) overlay = 'var(--square-last)'
            // A highlight lightens the square, so it takes the light squares' label colour.
            const coordColor =
              isLight || overlay ? boardStyle.coordinateOnLight : boardStyle.coordinateOnDark
            return (
              <button
                key={sq}
                type="button"
                data-square={sq}
                aria-pressed={selected === sq}
                aria-label={`${sq} ${p ? (p.color === 'w' ? 'white' : 'black') : 'empty'} ${p ? NAMES[p.type] : ''}`.trim()}
                className="relative flex items-center justify-center outline-none"
                style={{
                  background: 'transparent',
                  cursor: movable || targets.has(sq) ? 'pointer' : 'default',
                  padding: 0,
                  border: 'none'
                }}
                draggable={movable}
                onClick={() => handleClick(sq)}
                onDragStart={(e) => {
                  if (!movable || drawing.isDrawing()) {
                    e.preventDefault()
                    return
                  }
                  draggingRef.current = true
                  setSelected(sq)
                  e.dataTransfer.setData('text/plain', sq)
                  e.dataTransfer.effectAllowed = 'move'
                  const img = e.currentTarget.querySelector('[data-chess-piece]')
                  if (img) {
                    const r = img.getBoundingClientRect()
                    e.dataTransfer.setDragImage(img, r.width / 2, r.height / 2)
                  }
                }}
                onDragOver={(e) => {
                  if (draggingRef.current) {
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  const from = e.dataTransfer.getData('text/plain')
                  if (!from) return
                  if (tryMove(from, sq)) skipSlideRef.current = true
                  else if (from !== sq) setSelected(null)
                }}
                onDragEnd={() => {
                  draggingRef.current = false
                  suppressClickRef.current = true
                  setTimeout(() => {
                    suppressClickRef.current = false
                  }, 60)
                }}
              >
                {overlay && (
                  <span
                    style={{
                      position: 'absolute',
                      inset: 0,
                      background: overlay,
                      pointerEvents: 'none'
                    }}
                  />
                )}
                {mark && <SquareMark mark={mark} />}
                {sq === checkSquare && (
                  <span
                    style={{
                      position: 'absolute',
                      inset: 0,
                      pointerEvents: 'none',
                      background:
                        'radial-gradient(circle, rgba(214,60,48,0.9) 0%, rgba(214,60,48,0.45) 40%, transparent 72%)'
                    }}
                  />
                )}
                {fi === 0 && (
                  <span
                    style={{
                      position: 'absolute',
                      top: '3%',
                      left: '5%',
                      fontSize: 'clamp(8px, 1.6cqw, 12px)',
                      fontWeight: 600,
                      color: coordColor,
                      pointerEvents: 'none'
                    }}
                  >
                    {rank}
                  </span>
                )}
                {ri === 7 && (
                  <span
                    style={{
                      position: 'absolute',
                      bottom: '2%',
                      right: '6%',
                      fontSize: 'clamp(8px, 1.6cqw, 12px)',
                      fontWeight: 600,
                      color: coordColor,
                      pointerEvents: 'none'
                    }}
                  >
                    {file}
                  </span>
                )}
                {p && (
                  <span
                    data-piece-slot
                    style={{
                      position: 'relative',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '100%',
                      height: '100%',
                      pointerEvents: 'none'
                    }}
                  >
                    <PieceImage type={p.type} color={p.color} />
                  </span>
                )}
                {targets.has(sq) &&
                  (p ? (
                    <span
                      style={{
                        position: 'absolute',
                        inset: '4%',
                        borderRadius: '50%',
                        border: '0.45rem solid rgba(16,40,58,0.45)',
                        pointerEvents: 'none'
                      }}
                    />
                  ) : (
                    <span
                      style={{
                        position: 'absolute',
                        width: '28%',
                        height: '28%',
                        borderRadius: '50%',
                        background: 'rgba(16,40,58,0.42)',
                        pointerEvents: 'none'
                      }}
                    />
                  ))}
              </button>
            )
          })
        )}
      </div>
      <BoardOverlay
        bestMove={bestMove ? path(bestMove.slice(0, 2), bestMove.slice(2, 4)) : []}
        arrows={drawing.arrows}
        path={path}
      />
      {classification && lmTo && <MoveBadge quality={classification} {...pos(lmTo)} />}
      {pending && (
        <Promotion
          color={turn}
          {...pos(pending.to)}
          onPick={(type) => {
            setPending(null)
            onMove(pending.from, pending.to, type)
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  )
})

export { PieceImage as ChessPiece }
