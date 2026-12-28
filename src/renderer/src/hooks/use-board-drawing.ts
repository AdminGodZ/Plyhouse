import { useLayoutEffect, useRef, useState } from 'react'
import {
  colorFor,
  goneDrawings,
  shownDrawings,
  toggleDrawing,
  type ShownDrawing
} from '../../../shared/drawings'
import type { Arrow } from '../../../shared/types'

interface BoardDrawing {
  /** Whether the button is down. */
  isDrawing: () => boolean
  marks: Map<string, ShownDrawing>
  arrows: ShownDrawing[]
  /** For the element that is exactly as large as the board. */
  handlers: Pick<
    React.DOMAttributes<HTMLElement>,
    | 'onPointerDown'
    | 'onPointerMove'
    | 'onPointerUp'
    | 'onPointerCancel'
    | 'onLostPointerCapture'
    | 'onContextMenu'
  >
}

/** From the button going down to it coming up. */
interface Stroke {
  fen: string
  buttons: number
  from: string
  /** Where the button went down, in squares. */
  x: number
  y: number
  /** Whether it has left its square. Until then it is a click. */
  isArrow: boolean
}
/** A click may slip this far, in squares, also over the edge of its square. */
const SLIP = 0.25
/** A little longer than drawings take to fade (`main.css`). */
const FADE_MS = 200

/**
 * Drawing with the right mouse button, as on chess sites: a click marks a square and a drag draws
 * an arrow. Both show once the button is up. A click with the left button wipes the board, unless it
 * is about a move.
 */
export function useBoardDrawing({
  fen,
  drawings,
  onChange,
  squares,
  pos,
  isForMove
}: {
  fen: string
  drawings: Arrow[]
  /** Left out where nothing can be drawn. */
  onChange?: (drawings: Arrow[]) => void
  /** The squares that pieces can stand on. */
  squares: string[]
  /** A square's place on the board as it is shown, from the top left. */
  pos: (square: string) => { col: number; row: number }
  isForMove: (square: string) => boolean
}): BoardDrawing {
  const strokeRef = useRef<Stroke | null>(null)
  // A drawing belongs to the position it was begun in.
  const strokeNow = (): Stroke | null =>
    onChange && strokeRef.current?.fen === fen ? strokeRef.current : null
  const stop = (): void => {
    strokeRef.current = null
  }

  // What was taken away fades. Another position shows its own drawings at once, like its pieces.
  const beforeRef = useRef({ fen, drawings })
  const [gone, setGone] = useState<{ fen: string; drawings: Arrow[] } | null>(null)
  useLayoutEffect(() => {
    const before = beforeRef.current
    beforeRef.current = { fen, drawings }
    if (before.fen !== fen || before.drawings === drawings) return
    const left = goneDrawings(before.drawings, drawings)
    if (left.length) setGone({ fen, drawings: left })
  }, [fen, drawings])
  useLayoutEffect(() => {
    if (!gone) return
    const timer = setTimeout(() => setGone(null), FADE_MS)
    return () => clearTimeout(timer)
  }, [gone])
  const shown = shownDrawings(drawings, gone?.fen === fen ? gone.drawings : [])

  /** Where the pointer is, and the square there, or the nearest one where no piece can stand. */
  const locate = (
    event: React.PointerEvent
  ): { x: number; y: number; square: string | null; inside: boolean } => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - box.left) / box.width) * 8
    const y = ((event.clientY - box.top) / box.height) * 8
    if (x < 0 || y < 0 || x >= 8 || y >= 8) return { x, y, square: null, inside: false }
    const away = squares.map((square) => {
      const { col, row } = pos(square)
      return [Math.abs(x - col - 0.5), Math.abs(y - row - 0.5)]
    })
    const distances = away.map(([across, down]) => Math.hypot(across, down))
    const nearest = distances.indexOf(Math.min(...distances))
    return { x, y, square: squares[nearest], inside: Math.max(...away[nearest]) <= 0.5 }
  }
  /** The square that the stroke has reached, or null beside the board. */
  const follow = (event: React.PointerEvent, stroke: Stroke): string | null => {
    const { x, y, square } = locate(event)
    stroke.isArrow ||= square !== stroke.from && Math.hypot(x - stroke.x, y - stroke.y) > SLIP
    return stroke.isArrow ? square : stroke.from
  }

  return {
    isDrawing: () => !!strokeNow(),
    marks: new Map(shown.filter(({ from, to }) => from === to).map((mark) => [mark.from, mark])),
    arrows: shown.filter(({ from, to }) => from !== to),
    handlers: {
      onContextMenu: (event) => event.preventDefault(),
      onPointerDown: (event) => {
        if (!onChange) return
        const { x, y, square, inside } = locate(event)
        // On a Mac, Control turns a click into a right click.
        const mac = window.api?.platform === 'darwin'
        if (event.button === 2 || (mac && event.button === 0 && event.ctrlKey)) {
          if (!square || !inside) return
          event.currentTarget.setPointerCapture(event.pointerId)
          strokeRef.current = { fen, buttons: event.buttons, from: square, x, y, isArrow: false }
        } else if (
          event.button === 0 &&
          drawings.length &&
          !(square && inside && isForMove(square))
        )
          onChange([])
      },
      onPointerMove: (event) => {
        const stroke = strokeNow()
        if (!stroke) return
        // Pressing another button takes it back.
        if (event.buttons !== stroke.buttons) stop()
        else if (!stroke.isArrow) follow(event, stroke)
      },
      onPointerUp: (event) => {
        const stroke = strokeNow()
        if (!stroke) return
        stop()
        const { from } = stroke
        const to = follow(event, stroke)
        // An arrow that ends in its first square, or beside the board, is taken back.
        if (to && !(stroke.isArrow && to === from))
          onChange?.(toggleDrawing(drawings, { from, to, color: colorFor(event, !stroke.isArrow) }))
      },
      onPointerCancel: stop,
      onLostPointerCapture: stop
    }
  }
}
