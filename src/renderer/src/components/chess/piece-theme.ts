import { createContext, use } from 'react'
import {
  BOARD_STYLES,
  DEFAULT_BOARD_STYLE,
  DEFAULT_APP_COLOR,
  DEFAULT_PIECE_STYLE,
  plainBoard,
  type BoardStyleId,
  type PieceStyleId
} from '../../../../shared/appearance'

export const BoardAppearanceContext = createContext<{
  pieceStyle: PieceStyleId
  boardStyle: BoardStyleId
  appColor: string
}>({
  pieceStyle: DEFAULT_PIECE_STYLE,
  appColor: DEFAULT_APP_COLOR,
  boardStyle: DEFAULT_BOARD_STYLE
})

const pieces = import.meta.glob<string>('../../assets/pieces/*/*.svg', {
  eager: true,
  query: '?url',
  import: 'default'
})

/** Blindfold draws nothing, but keeps the piece in place so it can still be dragged. */
const BLANK_PIECE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>')}`

export function pieceImage(
  style: PieceStyleId,
  color: 'w' | 'b',
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
): string {
  if (style === 'blindfold') return BLANK_PIECE
  return pieces[`../../assets/pieces/${style}/${color}${type}.svg`]
}

const boards = import.meta.glob<string>('../../assets/boards/*.svg', {
  eager: true,
  query: '?url',
  import: 'default'
})

// Only the matching board follows the app color, and only the most recently chosen shade is kept.
let matching: { color: string; image: string } | undefined

/** A picture of the whole board, a1 dark, for use as a CSS background. */
export function boardImage(style: BoardStyleId, color: string): string {
  if (style !== DEFAULT_BOARD_STYLE) return boards[`../../assets/boards/${style}.svg`]
  if (matching?.color !== color) {
    const [{ light, dark }] = BOARD_STYLES
    const shade = (lightness: string, chroma: number): string =>
      `oklch(from ${color} ${lightness} calc(min(c, 0.16) * ${chroma}) h)`
    const image =
      color === DEFAULT_APP_COLOR
        ? plainBoard(light, dark)
        : plainBoard(shade('91%', 0.21), shade('62%', 0.46))
    matching = { color, image }
  }
  return matching.image
}

export function useBoardAppearance(): {
  appColor: string
  pieceStyle: PieceStyleId
  boardStyle: (typeof BOARD_STYLES)[number]
} {
  const appearance = use(BoardAppearanceContext)
  return {
    pieceStyle: appearance.pieceStyle,
    appColor: appearance.appColor,
    boardStyle: BOARD_STYLES.find((style) => style.id === appearance.boardStyle)!
  }
}
