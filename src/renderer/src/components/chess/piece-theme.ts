import { createContext, use } from 'react'
import {
  BOARD_STYLES,
  CHECKERS_STYLES,
  DEFAULT_BOARD_STYLE,
  DEFAULT_APP_COLOR,
  DEFAULT_CHECKERS_STYLE,
  DEFAULT_PIECE_STYLE,
  plainBoard,
  type BoardStyleId,
  type CheckersStyleId,
  type OwnPiecesId,
  type PieceStyleId
} from '../../../../shared/appearance'
import type { OwnPieces } from '../../../../shared/own-pieces'

export const BoardAppearanceContext = createContext<{
  pieceStyle: PieceStyleId | OwnPiecesId
  checkersStyle: CheckersStyleId
  boardStyle: BoardStyleId
  appColor: string
}>({
  pieceStyle: DEFAULT_PIECE_STYLE,
  checkersStyle: DEFAULT_CHECKERS_STYLE,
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

// The pictures are far too large to hand down to every piece on the board.
let ownPieces: readonly OwnPieces[] = []

/** Before a set of the user's own is shown, it must be among these. */
export function registerOwnPieces(sets: readonly OwnPieces[]): void {
  ownPieces = sets
}

export function pieceImage(
  style: PieceStyleId | OwnPiecesId,
  color: 'w' | 'b',
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
): string {
  if (style === 'blindfold') return BLANK_PIECE
  return (
    pieces[`../../assets/pieces/${style}/${color}${type}.svg`] ??
    ownPieces.find(({ id }) => id === style)?.pictures[`${color}${type}`] ??
    pieces[`../../assets/pieces/${DEFAULT_PIECE_STYLE}/${color}${type}.svg`]
  )
}

const boards = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../../assets/boards/*.{svg,avif}', {
      eager: true,
      query: '?url',
      import: 'default'
    })
  ).map(([path, url]) => [path.replace(/^.*\/|\.\w+$/g, ''), url])
)

// Only the matching board follows the app color, and only the most recently chosen shade is kept.
let matching: { color: string; image: string } | undefined

/** A picture of the whole board, a1 dark, for use as a CSS background. */
export function boardImage(style: BoardStyleId, color: string): string {
  if (style !== DEFAULT_BOARD_STYLE) return boards[style]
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

const checkersSet = (id: CheckersStyleId): (typeof CHECKERS_STYLES)[number] =>
  CHECKERS_STYLES.find((style) => style.id === id)!

/** The colors of the checkers pieces, for the small discs that stand for a side. */
export function checkersColors(id: CheckersStyleId): React.CSSProperties {
  const { white, black } = checkersSet(id)
  return { '--white-piece': white, '--black-piece': black } as React.CSSProperties
}

export function useBoardAppearance(): {
  appColor: string
  pieceStyle: PieceStyleId | OwnPiecesId
  checkersStyle: (typeof CHECKERS_STYLES)[number]
  boardStyle: (typeof BOARD_STYLES)[number]
} {
  const appearance = use(BoardAppearanceContext)
  return {
    pieceStyle: appearance.pieceStyle,
    appColor: appearance.appColor,
    checkersStyle: checkersSet(appearance.checkersStyle),
    boardStyle: BOARD_STYLES.find((style) => style.id === appearance.boardStyle)!
  }
}
