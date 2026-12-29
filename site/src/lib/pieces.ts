// The app's own piece sets and boards, read from its source, so the page always shows what ships.
import { BOARD_STYLES, PIECE_STYLES, plainBoard } from '../../../src/shared/appearance'

const files = import.meta.glob<string>('../../../src/renderer/src/assets/pieces/*/*.svg', {
  eager: true,
  query: '?url',
  import: 'default'
})
const boards = import.meta.glob<string>('../../../src/renderer/src/assets/boards/*.{svg,avif}', {
  eager: true,
  query: '?url',
  import: 'default'
})

/** Every set you can see. Blindfold draws nothing. */
export const SETS = PIECE_STYLES.filter((style) => style.id !== 'blindfold')
export const BOARDS = BOARD_STYLES
export const DEFAULT_SET = 'cburnett'
/** The colors and the picture in styles/global.css match it. */
export const DEFAULT_BOARD = 'linen'

/** The picture of a whole board. The app tints the one that isn't a file. */
export const boardUrl = ({ id, light, dark }: (typeof BOARDS)[number]): string =>
  Object.entries(boards).find(([path]) => path.includes(`/${id}.`))?.[1] ?? plainBoard(light, dark)

/** The drawing of a FEN letter, uppercase for White. */
export function pieceUrl(set: string, piece: string): string {
  const color = piece === piece.toUpperCase() ? 'w' : 'b'
  return files[`../../../src/renderer/src/assets/pieces/${set}/${color}${piece.toLowerCase()}.svg`]
}

export const chessPiece = (piece: string, set: string = DEFAULT_SET): string =>
  `<img src="${pieceUrl(set, piece)}" alt="" draggable="false" data-piece="${piece}">`

const CROWN = 'M-18 9 L-21 -8 L-10 0 L0 -15 L10 0 L21 -8 L18 9 Z'

/** The app's own drawing, from CheckersPieceArt.tsx. Only White is crowned on this page. */
export function checkersPiece(piece: string): string {
  const black = piece === 'b'
  const crown =
    piece === 'W'
      ? `<g transform="translate(50 48)" fill="rgb(120 98 58 / 0.75)"><path d="${CROWN}"/><rect x="-18" y="11" width="36" height="4" rx="2"/></g>`
      : ''
  return (
    `<svg viewBox="0 0 100 100"><circle cx="50" cy="54" r="42" fill="${black ? '#0d0d0d' : '#b9ae98'}"/>` +
    `<circle cx="50" cy="48" r="42" fill="${black ? '#2b2b2b' : '#efe8da'}"/>` +
    `<circle cx="50" cy="48" r="30" fill="none" stroke="${black ? '#454545' : '#d9cfbb'}" stroke-width="3"/>` +
    `<ellipse cx="38" cy="31" rx="17" ry="8" fill="rgb(255 255 255 / ${black ? 0.14 : 0.7})"/>${crown}</svg>`
  )
}

/** Draws a chess piece from the set the visitor picked. */
export const currentPiece = (piece: string): string =>
  chessPiece(piece, document.documentElement.dataset.pieces)
