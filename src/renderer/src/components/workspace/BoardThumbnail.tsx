import { memo } from 'react'
import {
  boardImage,
  checkersColors,
  pieceImage,
  useBoardAppearance
} from '@/components/chess/piece-theme'
import { CheckersPieceArt } from '@/components/checkers/CheckersPieceArt'
import { parseFen, pieceAt, type CheckersPiece } from '../../../../shared/games/checkers'
import type { GameKind, Side } from '../../../../shared/types'

type ChessType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k'

/** Where a piece stands, counted from the top left corner. */
interface Placed<Piece> {
  row: number
  col: number
  piece: Piece
}

function checkersPieces(fen: string): Placed<CheckersPiece>[] {
  try {
    const position = parseFen(fen)
    return Array.from({ length: 32 }, (_, i) => {
      const row = i >> 2
      return { row, col: (i % 4) * 2 + (row % 2 ? 0 : 1), piece: pieceAt(position, i + 1) }
    }).filter((placed): placed is Placed<CheckersPiece> => !!placed.piece)
  } catch {
    // An unreadable position shows an empty board.
    return []
  }
}

function chessPieces(fen: string): Placed<{ color: Side; type: ChessType }>[] {
  return fen
    .split(' ')[0]
    .split('/')
    .flatMap((rank, row) => {
      let col = 0
      return [...rank].flatMap((symbol) => {
        if (/\d/.test(symbol)) {
          col += Number(symbol)
          return []
        }
        const type = symbol.toLowerCase() as ChessType
        return [{ row, col: col++, piece: { color: symbol === type ? 'b' : 'w', type } }]
      })
    })
}

/** A static board: no buttons, no coordinates, the user's board and pieces. */
export const BoardThumbnail = memo(function BoardThumbnail({
  kind,
  fen,
  size
}: {
  kind: GameKind
  fen?: string
  /** In pixels, for a list. Without one, the board fills its place and shows real checkers pieces. */
  size?: number
}): React.JSX.Element {
  const { pieceStyle, checkersStyle, boardStyle, appColor } = useBoardAppearance()
  const at = ({ row, col }: Placed<unknown>): React.CSSProperties => ({
    top: `${row * 12.5}%`,
    left: `${col * 12.5}%`
  })
  return (
    <span
      aria-hidden="true"
      className="ph-thumbnail"
      style={{
        width: size,
        ...(kind === 'checkers' && checkersColors(checkersStyle.id)),
        backgroundImage: `url("${boardImage(boardStyle.id, appColor)}")`
      }}
    >
      {!fen
        ? null
        : kind === 'chess'
          ? chessPieces(fen).map((placed) => (
              <img
                key={placed.row * 8 + placed.col}
                src={pieceImage(pieceStyle, placed.piece.color, placed.piece.type)}
                alt=""
                draggable={false}
                style={at(placed)}
              />
            ))
          : checkersPieces(fen).map((placed) => (
              <span key={placed.row * 8 + placed.col} style={at(placed)}>
                {size ? (
                  // Too small for a crown: a king gets a ring.
                  <i data-color={placed.piece.color} data-king={placed.piece.king} />
                ) : (
                  <CheckersPieceArt piece={placed.piece} />
                )}
              </span>
            ))}
    </span>
  )
})
