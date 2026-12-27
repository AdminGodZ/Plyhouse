import { useState } from 'react'
import { colorFor, shownDrawings, toggleDrawing, type ShownDrawing } from '../../../shared/drawings'
import type { Arrow } from '../../../shared/types'

interface BoardDrawing {
  /** Whether the button is down. */
  active: boolean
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

/**
 * Drawing with the right mouse button, as on chess sites: a click marks a square and a drag draws
 * an arrow, which already follows the pointer. A click with the left button wipes the board, unless
 * it is about a move.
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
  const [started, setStarted] = useState<{
    fen: string
    buttons: number
    from: string
    /** What letting go of the button now would draw. */
    current: Arrow | null
  } | null>(null)
  // A drawing belongs to the position it was begun in.
  const active = onChange && started?.fen === fen ? started : null

  /** The square under the pointer, or the nearest one where no piece can stand. */
  const squareAt = (event: React.PointerEvent): { square: string; inside: boolean } | null => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - box.left) / box.width) * 8
    const y = ((event.clientY - box.top) / box.height) * 8
    if (x < 0 || y < 0 || x >= 8 || y >= 8) return null
    const away = squares.map((square) => {
      const { col, row } = pos(square)
      return [Math.abs(x - col - 0.5), Math.abs(y - row - 0.5)]
    })
    const distances = away.map(([across, down]) => Math.hypot(across, down))
    const nearest = distances.indexOf(Math.min(...distances))
    return { square: squares[nearest], inside: Math.max(...away[nearest]) <= 0.5 }
  }
  const drawingTo = (event: React.PointerEvent, from: string): Arrow | null => {
    const to = squareAt(event)?.square
    return to ? { from, to, color: colorFor(event, from === to) } : null
  }
  const stop = (): void => setStarted(null)
  const shown = shownDrawings(drawings, active?.current ?? null)

  return {
    active: !!active,
    marks: new Map(shown.filter(({ from, to }) => from === to).map((mark) => [mark.from, mark])),
    arrows: shown.filter(({ from, to }) => from !== to),
    handlers: {
      onContextMenu: (event) => event.preventDefault(),
      onPointerDown: (event) => {
        if (!onChange) return
        const at = squareAt(event)
        const square = at?.inside ? at.square : null
        // On a Mac, Control turns a click into a right click.
        const mac = window.api?.platform === 'darwin'
        if (event.button === 2 || (mac && event.button === 0 && event.ctrlKey)) {
          if (!square) return
          event.currentTarget.setPointerCapture(event.pointerId)
          setStarted({
            fen,
            buttons: event.buttons,
            from: square,
            current: drawingTo(event, square)
          })
        } else if (event.button === 0 && drawings.length && !(square && isForMove(square)))
          onChange([])
      },
      onPointerMove: (event) => {
        if (!active) return
        // Pressing another button takes it back.
        if (event.buttons !== active.buttons) return stop()
        const current = drawingTo(event, active.from)
        if (current?.to !== active.current?.to || current?.color !== active.current?.color)
          setStarted({ ...active, current })
      },
      onPointerUp: (event) => {
        if (!active) return
        const drawn = drawingTo(event, active.from)
        if (drawn) onChange?.(toggleDrawing(drawings, drawn))
        stop()
      },
      onPointerCancel: stop,
      onLostPointerCapture: stop
    }
  }
}
