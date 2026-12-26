import { useState } from 'react'
import { Eraser } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { boardImage, useBoardAppearance } from '@/components/chess/piece-theme'
import { CheckersPieceArt } from './CheckersPieceArt'
import { GAMES } from '../../../../shared/games'
import {
  START_FEN,
  parseFen,
  pieceAt,
  type CheckersColor,
  type CheckersPiece
} from '../../../../shared/games/checkers'

type Board = Record<number, CheckersPiece>

function read(fen: string): { board: Board; turn: CheckersColor } {
  const position = parseFen(fen)
  const board: Board = {}
  for (let square = 1; square <= 32; square++) {
    const piece = pieceAt(position, square)
    if (piece) board[square] = piece
  }
  return { board, turn: position.turn }
}

/** PDN FEN in Regicide's form: side to move, then White's and Black's squares, kings prefixed K. */
function compose(board: Board, turn: CheckersColor): string {
  const list = (color: CheckersColor): string =>
    Object.entries(board)
      .filter(([, piece]) => piece.color === color)
      .map(([square, piece]) => `${piece.king ? 'K' : ''}${square}`)
      .join(',')
  return `${turn === 'black' ? 'B' : 'W'}:W${list('white')}:B${list('black')}`
}

const PALETTE: CheckersPiece[] = [
  { color: 'black', king: false },
  { color: 'black', king: true },
  { color: 'white', king: false },
  { color: 'white', king: true }
]

export function CheckersPositionEditor({
  initial,
  onApply
}: {
  initial: string
  onApply: (fen: string) => void
}): React.JSX.Element {
  const { boardStyle, appColor } = useBoardAppearance()
  const [start] = useState(() => {
    try {
      return read(initial)
    } catch {
      return read(START_FEN)
    }
  })
  const [board, setBoard] = useState<Board>(start.board)
  const [turn, setTurn] = useState<CheckersColor>(start.turn)
  const [fen, setFen] = useState(() => compose(start.board, start.turn))
  const [selected, setSelected] = useState<CheckersPiece | null>(PALETTE[0])
  const [error, setError] = useState('')

  const update = (next: Board, side: CheckersColor): void => {
    setBoard(next)
    setTurn(side)
    setFen(compose(next, side))
    setError('')
  }
  const place = (square: number): void => {
    const next = { ...board }
    const current = next[square]
    if (
      !selected ||
      (current && current.color === selected.color && current.king === selected.king)
    )
      delete next[square]
    else next[square] = selected
    update(next, turn)
  }

  const cells: React.JSX.Element[] = []
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++) {
      const square = (row + col) % 2 === 1 ? row * 4 + Math.floor(col / 2) + 1 : null
      if (!square) {
        cells.push(<span key={`${row}-${col}`} />)
        continue
      }
      const piece = board[square]
      cells.push(
        <button
          type="button"
          key={square}
          className="relative flex aspect-square items-center justify-center"
          aria-label={`Square ${square}${piece ? `, ${piece.color} ${piece.king ? 'king' : 'man'}` : ''}`}
          onClick={() => place(square)}
        >
          <span className="ph-ck-number">{square}</span>
          {piece ? <CheckersPieceArt piece={piece} size={28} /> : null}
        </button>
      )
    }

  return (
    <div className="ph-position-editor">
      <div className="ph-palette">
        {PALETTE.map((piece) => (
          <Button
            key={`${piece.color}-${piece.king}`}
            variant={
              selected?.color === piece.color && selected.king === piece.king
                ? 'secondary'
                : 'ghost'
            }
            size="icon"
            aria-pressed={selected?.color === piece.color && selected.king === piece.king}
            aria-label={`Place ${piece.color} ${piece.king ? 'king' : 'man'}`}
            onClick={() => setSelected(piece)}
          >
            <CheckersPieceArt piece={piece} className="size-7" />
          </Button>
        ))}
        <Button
          variant={selected === null ? 'secondary' : 'ghost'}
          size="icon"
          aria-pressed={selected === null}
          aria-label="Erase piece"
          onClick={() => setSelected(null)}
        >
          <Eraser size={17} />
        </Button>
      </div>
      <div
        className="ph-position-board grid grid-cols-8 overflow-hidden rounded-sm"
        aria-label="Position editor board"
        style={{
          backgroundImage: `url("${boardImage(boardStyle.id, appColor)}")`,
          backgroundSize: '100% 100%'
        }}
      >
        {cells}
      </div>
      <div className="ph-dialog-grid">
        <Label>Side to move</Label>
        <div className="flex gap-2">
          {(['black', 'white'] as const).map((side) => (
            <Button
              key={side}
              size="sm"
              variant={turn === side ? 'default' : 'outline'}
              aria-pressed={turn === side}
              onClick={() => update(board, side)}
            >
              {side === 'black' ? 'Black' : 'White'}
            </Button>
          ))}
        </div>
      </div>
      <Label htmlFor="setup-pdn-fen">PDN FEN</Label>
      <Textarea
        id="setup-pdn-fen"
        // A PDN FEN has no spaces: let it wrap instead of widening the dialog.
        className="font-mono text-xs break-all"
        value={fen}
        onChange={(event) => {
          const value = event.target.value
          setFen(value)
          try {
            const next = read(value)
            setBoard(next.board)
            setTurn(next.turn)
            setError('')
          } catch {
            /* Allow an incomplete position while editing. */
          }
        }}
        rows={2}
      />
      {error ? (
        <p className="ph-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ph-tool-row justify-between">
        <Button variant="outline" size="sm" onClick={() => update(read(START_FEN).board, 'black')}>
          Starting position
        </Button>
        <Button variant="outline" size="sm" onClick={() => update({}, turn)}>
          Clear board
        </Button>
      </div>
      <DialogFooter>
        <Button
          onClick={() => {
            try {
              onApply(GAMES.checkers.setupPosition(fen))
            } catch (problem) {
              setError(problem instanceof Error ? problem.message : String(problem))
            }
          }}
        >
          Open position
        </Button>
      </DialogFooter>
    </div>
  )
}
