import { boardImage, pieceImage, useBoardAppearance } from '@/components/chess/piece-theme'
import { CheckersPieceArt } from '@/components/checkers/CheckersPieceArt'
import { parseFen, pieceAt } from '../../../../shared/games/checkers'
import type { GameKind } from '../../../../shared/types'

type ChessType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k'

/** From this size a checkers thumbnail has room for the real pieces, crowns included. */
const FULL_PIECES_SIZE = 160

/** A small, static board for lists: no buttons, no coordinates, the user's board and pieces. */
export function BoardThumbnail({
  kind,
  fen,
  size = 44
}: {
  kind: GameKind
  fen?: string
  size?: number
}): React.JSX.Element {
  const { pieceStyle, boardStyle, appColor } = useBoardAppearance()
  const cells: React.JSX.Element[] = []
  if (fen && kind === 'checkers') {
    let position: ReturnType<typeof parseFen> | null = null
    try {
      position = parseFen(fen)
    } catch {
      /* An unreadable position shows an empty board. */
    }
    for (let row = 0; row < 8; row++)
      for (let col = 0; col < 8; col++) {
        const square = (row + col) % 2 === 1 ? row * 4 + Math.floor(col / 2) + 1 : null
        const piece = position && square ? pieceAt(position, square) : null
        cells.push(
          <span key={row * 8 + col} className="relative">
            {piece && size >= FULL_PIECES_SIZE ? (
              <CheckersPieceArt piece={piece} className="absolute inset-[6%] size-[88%]" />
            ) : piece ? (
              <span
                className="absolute inset-[14%] rounded-full"
                style={{
                  background: piece.color === 'black' ? '#2b2b2b' : '#efe8da',
                  // Too small for a crown: a king gets a contrasting inner ring.
                  boxShadow: piece.king
                    ? `inset 0 0 0 1.5px ${piece.color === 'black' ? 'rgb(255 255 255 / 0.55)' : 'rgb(0 0 0 / 0.45)'}`
                    : '0 1px 1px rgb(0 0 0 / 0.35)'
                }}
              />
            ) : null}
          </span>
        )
      }
  } else if (fen) {
    for (const [row, rank] of fen.split(' ')[0].split('/').entries()) {
      let col = 0
      for (const symbol of rank) {
        if (/\d/.test(symbol)) {
          for (let i = 0; i < Number(symbol); i++) cells.push(<span key={row * 8 + col++} />)
          continue
        }
        const color = symbol === symbol.toUpperCase() ? 'w' : 'b'
        cells.push(
          <span key={row * 8 + col++} className="relative">
            <img
              src={pieceImage(pieceStyle, color, symbol.toLowerCase() as ChessType)}
              alt=""
              draggable={false}
              className="absolute inset-0 size-full"
            />
          </span>
        )
      }
    }
  }
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 grid-cols-8 grid-rows-8 overflow-hidden rounded-[4px]"
      style={{
        width: size,
        height: size,
        backgroundImage: `url("${boardImage(boardStyle.id, appColor)}")`,
        backgroundSize: '100% 100%'
      }}
    >
      {cells}
    </span>
  )
}
