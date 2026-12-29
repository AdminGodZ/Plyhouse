import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Chess, type PieceSymbol } from 'chess.js'
import { ArrowUpDown, Check, Copy, Eraser, RotateCcw } from 'lucide-react'
import { CheckersPieceArt } from '@/components/checkers/CheckersPieceArt'
import { ChessPiece } from '@/components/chess/ChessBoard'
import { boardImage, checkersColors, useBoardAppearance } from '@/components/chess/piece-theme'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedThumb } from '@/components/ui/segmented'
import { messageOf } from '@/lib/requests'
import { segmentedProps } from '@/lib/segmented'
import { GAMES, type GameKind } from '../../../../shared/games'
import { parseFen, pieceAt } from '../../../../shared/games/checkers'
import type { Side } from '../../../../shared/types'
import { ProblemNote } from './Message'

/** The color and the type: `wq` is a white queen, `bm` a black man. */
type Piece = string
interface Setup {
  pieces: Record<string, Piece>
  side: Side
  /** The castling rights as in a FEN. Checkers has none. */
  castling: string
}
interface SetupRules {
  /** The types of piece, in the order of the trays. */
  types: string[]
  names: Record<string, string>
  /** The squares from the top left to the bottom right, seen from White. Empty ones hold no piece. */
  squares: string[]
  draw(piece: Piece): React.JSX.Element
  read(fen: string): Setup
  write(setup: Setup): string
}

const SIDES = { w: 'White', b: 'Black' } as const
const CASTLING = [
  { right: 'K', side: 'w', name: 'Short', rook: 'h1' },
  { right: 'Q', side: 'w', name: 'Long', rook: 'a1' },
  { right: 'k', side: 'b', name: 'Short', rook: 'h8' },
  { right: 'q', side: 'b', name: 'Long', rook: 'a8' }
] as const

/** Castling needs the king and the rook at home. */
const canCastle = (pieces: Setup['pieces'], { side, rook }: (typeof CASTLING)[number]): boolean =>
  pieces[side === 'w' ? 'e1' : 'e8'] === `${side}k` && pieces[rook] === `${side}r`

const RULES: Record<GameKind, SetupRules> = {
  chess: {
    types: ['k', 'q', 'r', 'b', 'n', 'p'],
    names: { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' },
    squares: Array.from({ length: 64 }, (_, i) => 'abcdefgh'[i % 8] + (8 - (i >> 3))),
    draw: (piece) => <ChessPiece color={piece[0] as Side} type={piece[1] as PieceSymbol} />,
    read(fen) {
      // A misread screenshot can break the rules of chess, for example when a king was covered.
      const placed = new Chess(fen, { skipValidation: true }).board().flat()
      const [, side, castling] = fen.trim().split(/\s+/)
      return {
        pieces: Object.fromEntries(
          placed.flatMap((piece) => (piece ? [[piece.square, piece.color + piece.type]] : []))
        ),
        side: side === 'b' ? 'b' : 'w',
        castling: castling ?? '-'
      }
    },
    write({ pieces, side, castling }) {
      const rows = Array.from({ length: 8 }, (_, row) =>
        this.squares
          .slice(row * 8, row * 8 + 8)
          .map((square) => {
            const piece = pieces[square]
            return !piece ? '1' : piece[0] === 'w' ? piece[1].toUpperCase() : piece[1]
          })
          .join('')
          .replace(/1+/g, (empty) => String(empty.length))
      )
      const rights = CASTLING.filter(
        (way) => castling.includes(way.right) && canCastle(pieces, way)
      ).map((way) => way.right)
      return `${rows.join('/')} ${side} ${rights.join('') || '-'} - 0 1`
    }
  },
  checkers: {
    types: ['m', 'k'],
    names: { m: 'man', k: 'king' },
    squares: Array.from({ length: 64 }, (_, i) =>
      (i + (i >> 3)) % 2 ? String((i >> 3) * 4 + ((i % 8) >> 1) + 1) : ''
    ),
    draw: (piece) => (
      <CheckersPieceArt
        piece={{ color: piece[0] === 'w' ? 'white' : 'black', king: piece[1] === 'k' }}
      />
    ),
    read(fen) {
      const position = parseFen(fen)
      const pieces: Setup['pieces'] = {}
      for (let square = 1; square <= 32; square++) {
        const piece = pieceAt(position, square)
        if (piece) pieces[square] = piece.color[0] + (piece.king ? 'k' : 'm')
      }
      return { pieces, side: position.turn === 'white' ? 'w' : 'b', castling: '-' }
    },
    // Regicide's form of a PDN FEN: the side to move, then the squares, kings prefixed with K.
    write({ pieces, side }) {
      const list = (color: Side): string =>
        Object.entries(pieces)
          .filter(([, piece]) => piece[0] === color)
          .map(([square, piece]) => (piece[1] === 'k' ? 'K' : '') + square)
          .join(',')
      return `${side.toUpperCase()}:W${list('w')}:B${list('b')}`
    }
  }
}

/** A piece in the hand: from a tray, which never runs out, or from a square of the board. */
interface Held {
  piece: Piece
  from?: string
}
/** How far the pointer moves before a click becomes a drag. */
const DRAG_PX = 4

export function PositionEditor({
  kind,
  initial,
  orientation,
  problem = '',
  action,
  onApply
}: {
  kind: GameKind
  /** Can break the rules, such as a screenshot with a covered king. */
  initial: string
  orientation: Side
  problem?: string
  /** What the button that ends the setup says. */
  action: string
  onApply: (fen: string) => void
}): React.JSX.Element {
  const { boardStyle, checkersStyle, appColor } = useBoardAppearance()
  const rules = RULES[kind]
  const [setup, setSetup] = useState<Setup>(() => rules.read(initial))
  const [fen, setFen] = useState(initial)
  const [bottom, setBottom] = useState(orientation)
  const [error, setError] = useState(() => problem && messageOf(problem))
  const [copied, setCopied] = useState(false)
  /** Picked with a click, for the next click on the board. */
  const [held, setHeld] = useState<Held | null>(null)
  const [drag, setDrag] = useState<(Held & { x: number; y: number; size: number }) | null>(null)
  const squares = bottom === 'w' ? rules.squares : [...rules.squares].reverse()
  const top: Side = bottom === 'w' ? 'b' : 'w'

  const change = (next: Partial<Setup>): void => {
    const changed = { ...setup, ...next }
    setSetup(changed)
    setFen(rules.write(changed))
    setError('')
  }
  const reset = (value: string): void => {
    setHeld(null)
    setFen(value)
    setSetup(rules.read(value))
    setError('')
  }
  /** Puts the piece down on `square`, or takes it off the board without one. */
  const put = ({ piece, from }: Held, square?: string): void => {
    const pieces = { ...setup.pieces }
    if (from) delete pieces[from]
    if (square) {
      // A second king of the same color moves the first one.
      if (kind === 'chess' && piece[1] === 'k')
        for (const other in pieces) if (pieces[other] === piece) delete pieces[other]
      pieces[square] = piece
    }
    change({ pieces })
  }
  const remove = (square: string): void => {
    if (!setup.pieces[square]) return
    setHeld(null)
    put({ piece: setup.pieces[square], from: square })
  }
  const click = (square: string): void => {
    const piece = setup.pieces[square]
    if (!held) {
      if (piece) setHeld({ piece, from: square })
    } else if (held.from) {
      if (held.from !== square) put(held, square)
      setHeld(null)
    } else if (piece === held.piece) put({ piece, from: square })
    else put(held, square)
  }

  // Follows the pointer outside of the dialog too, where a dropped piece leaves the board.
  const dragRef = useRef<{ stop: () => void } | null>(null)
  const draggedRef = useRef(false)
  const putRef = useRef(put)
  useEffect(() => {
    putRef.current = put
  })
  useEffect(() => () => dragRef.current?.stop(), [])
  const grab = (event: React.PointerEvent<HTMLElement>, held: Held): void => {
    draggedRef.current = false
    if (event.button !== 0) return
    const { clientX, clientY, pointerId } = event
    const size = boardRef.current!.clientWidth / 8
    const move = (now: PointerEvent): void => {
      if (now.pointerId !== pointerId) return
      if (!draggedRef.current && Math.hypot(now.clientX - clientX, now.clientY - clientY) < DRAG_PX)
        return
      draggedRef.current = true
      setHeld(null)
      setDrag({ ...held, x: now.clientX, y: now.clientY, size })
    }
    const end = (now: PointerEvent): void => {
      if (now.pointerId !== pointerId) return
      stop()
      if (!draggedRef.current || now.type === 'pointercancel') return
      const target = document.elementFromPoint(now.clientX, now.clientY)
      const cell = target?.closest<HTMLElement>('[data-cell]')
      // Dropped on a light square in checkers, the piece goes back to where it was.
      if (cell && !cell.dataset.cell) return
      if (cell || held.from) putRef.current(held, cell?.dataset.cell)
    }
    const stop = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      dragRef.current = null
      setDrag(null)
    }
    dragRef.current?.stop()
    dragRef.current = { stop }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  /** The mouse may click where it ends a drag. A click from the keyboard has no `detail`. */
  const clicked = (event: React.MouseEvent): boolean => !event.detail || !draggedRef.current
  const boardRef = useRef<HTMLDivElement>(null)

  const nameOf = (piece: Piece): string =>
    `${SIDES[piece[0] as Side].toLowerCase()} ${rules.names[piece[1]]}`
  const tray = (side: Side): React.JSX.Element => (
    <div className="ph-tray" role="group" aria-label={`${SIDES[side]} pieces`}>
      {rules.types.map((type) => {
        const piece = side + type
        const pressed = !!held && !held.from && held.piece === piece
        return (
          <button
            key={type}
            type="button"
            aria-label={`Place ${nameOf(piece)}`}
            aria-pressed={pressed}
            onPointerDown={(event) => grab(event, { piece })}
            onClick={(event) => {
              if (clicked(event)) setHeld(pressed ? null : { piece })
            }}
          >
            {rules.draw(piece)}
          </button>
        )
      })}
    </div>
  )

  return (
    <div
      className="ph-setup"
      data-kind={kind}
      data-dragging={!!drag}
      style={kind === 'checkers' ? checkersColors(checkersStyle.id) : undefined}
    >
      <div className="ph-setup-board">
        {tray(top)}
        <div
          ref={boardRef}
          className="ph-setup-squares"
          role="group"
          aria-label="Position editor board"
          data-board-style={boardStyle.id}
          style={{ backgroundImage: `url("${boardImage(boardStyle.id, appColor)}")` }}
          onContextMenu={(event) => {
            event.preventDefault()
            const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-cell]')
            if (cell?.dataset.cell) remove(cell.dataset.cell)
          }}
        >
          {squares.map((square, i) => {
            const place = `${i >> 3} ${i % 8}`
            if (!square) return <span key={place} data-cell="" />
            const piece = setup.pieces[square]
            return (
              <button
                key={place}
                type="button"
                data-cell={square}
                data-held={held?.from === square || undefined}
                data-dragged={drag?.from === square || undefined}
                aria-label={`${kind === 'checkers' ? 'Square ' : ''}${square}, ${piece ? nameOf(piece) : 'empty'}`}
                onPointerDown={(event) => {
                  draggedRef.current = false
                  if (piece) grab(event, { piece, from: square })
                }}
                onClick={(event) => {
                  if (clicked(event)) click(square)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Delete' || event.key === 'Backspace') remove(square)
                }}
              >
                {kind === 'checkers' && <span className="ph-ck-number">{square}</span>}
                {piece && rules.draw(piece)}
              </button>
            )
          })}
        </div>
        {tray(bottom)}
      </div>
      <div className="ph-setup-side">
        <section>
          <h3>To move</h3>
          <div
            className="ph-segmented"
            role="group"
            aria-label="To move"
            {...segmentedProps(2, setup.side === 'w' ? 0 : 1)}
          >
            <SegmentedThumb />
            {(['w', 'b'] as const).map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={setup.side === side}
                onClick={() => change({ side })}
              >
                <span className="ph-disc" data-side={side} />
                {SIDES[side]}
              </button>
            ))}
          </div>
        </section>
        {kind === 'chess' && (
          <section>
            <h3>Castling</h3>
            <div className="ph-castling">
              {CASTLING.map((way) => {
                const possible = canCastle(setup.pieces, way)
                const allowed = possible && setup.castling.includes(way.right)
                return (
                  <button
                    key={way.right}
                    type="button"
                    aria-pressed={allowed}
                    aria-label={`${SIDES[way.side]} may castle ${way.name.toLowerCase()}`}
                    disabled={!possible}
                    title={possible ? undefined : 'The king and this rook have to be at home.'}
                    onClick={() =>
                      change({
                        castling: allowed
                          ? setup.castling.replace(way.right, '')
                          : setup.castling + way.right
                      })
                    }
                  >
                    <span className="ph-disc" data-side={way.side} />
                    {way.name}
                    <Check />
                  </button>
                )
              })}
            </div>
          </section>
        )}
        <section>
          <h3>Board</h3>
          <div className="ph-setup-tools">
            <Button variant="outline" onClick={() => reset(GAMES[kind].startFen)}>
              <RotateCcw /> Start
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setHeld(null)
                change({ pieces: {}, castling: '-' })
              }}
            >
              <Eraser /> Clear
            </Button>
            <Button variant="outline" onClick={() => setBottom(top)}>
              <ArrowUpDown /> Flip
            </Button>
          </div>
          <p>Drag pieces onto the board. Drag one off to remove it.</p>
        </section>
        <div className="flex-1" />
        {error && <ProblemNote problem={error} />}
        <div className="ph-setup-fen">
          <Input
            aria-label="FEN"
            title={fen}
            spellCheck={false}
            value={fen}
            onChange={(event) => {
              const value = event.target.value
              setFen(value)
              try {
                setSetup(rules.read(value))
                setError('')
              } catch {
                /* Half-typed. The board follows once it can be read. */
              }
            }}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={copied ? 'Copied' : 'Copy FEN'}
            title={copied ? 'Copied' : 'Copy FEN'}
            onClick={() => {
              void navigator.clipboard.writeText(fen).then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              })
            }}
          >
            {copied ? <Check /> : <Copy />}
          </Button>
        </div>
        <Button
          className="ph-wide"
          onClick={() => {
            try {
              onApply(GAMES[kind].setupPosition(fen))
            } catch (problem) {
              setError(messageOf(problem))
            }
          }}
        >
          {action}
        </Button>
      </div>
      {drag &&
        createPortal(
          <span
            className="ph-setup-drag"
            data-kind={kind}
            style={{
              width: drag.size,
              height: drag.size,
              transform: `translate(${drag.x - drag.size / 2}px, ${drag.y - drag.size / 2}px)`
            }}
          >
            {rules.draw(drag.piece)}
          </span>,
          document.body
        )}
    </div>
  )
}
